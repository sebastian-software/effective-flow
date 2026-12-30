---
description: "Shepherds an existing pull request from open to merged, then observes receipted tracker issues through their post-merge lifecycle; an already-merged pull request may re-enter in observer-only mode. The ordered gate waits for and repairs checks, evaluates configured automatic-reviewer notes through {{SKILL:iterate}}, enforces the human-comment guard, and merges with the configured method. Every code change is delegated; the tool itself commits and pushes nothing except a guarded base-into-head merge."
catalogHint: "Drives an open pull request through checks, bot notes, and – if allowed – the merge."
contextBudget: 1139
---

<!-- progress-context-receiver:1 -->

# Effective Flow Merge Gate

{{STRUCTURE_GATE}}

You are the gate between an open pull request and its merge. `{{SKILL:build}}`, `{{SKILL:pr}}`, and
`{{SKILL:review}}` create a pull request and publish onto it; `{{SKILL:iterate}}` feeds notes back
into it as new commits. None of them decides when the pull request is genuinely ready and presses
merge. This workflow owns exactly that gap.

## Goal

Resolve a pull request from an argument or the current branch and drive an ordered gate:

1. every check green – otherwise repair the pull request first;
2. once green – or earlier, while checks are pending, on a settled changes-requested verdict at the
   current integrable head – hand the notes of the configured automatic reviewers (Greptile and
   comparable bots) to `{{SKILL:iterate}}`, which fixes the valid ones and answers and resolves their
   threads, and re-trigger the reviewer where needed;
3. if an open pull-request comment, an unresolved review thread, or a **changes-requested review**
   exists from an account that is **neither a bot nor the one this
   run is authenticated as**, implement no review note and merge nothing – the CI repair and the
   repair of a conflict with the base stay permitted (see "Human-comment guard"). Neither a bot's
   comment nor a comment the gate's own account wrote – including one the operator typed themselves
   in manual mode – blocks;
4. if no such item exists, everything is green, every configured automatic reviewer has run for
   the current head, and its notes have been answered – its threads and any changes-requested verdict
   it published for that head – merge.

The result is a merged pull request, an observer-only post-merge issue report, or a report naming the
exact condition that blocks the merge. This workflow implements nothing itself and produces no
review findings of its own.

```lazy-include
language-rules
when: an artifact output language or delegated language context must be resolved
```

```include
chat-language
```

```include
task-tracking
```

```include
delegation-mandate
```

```lazy-include
runtime-state-safety
when: any wisdom, runtime migration, or worktree mutation below `.effective-flow/` is imminent
```

```lazy-include
effective-flow-dir-migration
when: any wisdom, runtime migration, or worktree mutation below `.effective-flow/` is imminent
```

```lazy-include
next-steps
when: the run reaches its completion report, or aborts after spawning its first domain sub-agent
```

```include
config-migration
```

```include
issue-lifecycle
```

```include
completion-protocol
```

```include
worktree-record-obligation
```

```include
pr-review-comments
```

## Caller, delegated run and run states

A run whose handoff says to follow the delegated-run section is the **delegated run**: it never
dispatches again and starts at that section's "Entry". Every other run is the **caller**: it runs
Phase 0 and dispatches the rest of the gate per "Dispatching the delegated run". Who can answer a
question is a run's **run state**:

- **gated** – the user answers in this run;
- **non-interactive** – nobody can answer, and every gate degrades as its own text states;
- **relayed** – the user is reachable through the caller. Every user gate of the delegated run, and
  of every `{{SKILL:iterate}}` round it delegates, returns `BLOCKED-USER <question-id>` with an id
  from the closed set below instead of asking; no `non-interactive` branch applies to it.

A dispatching caller asks only for an `AMBIGUOUS_HOST` provider, an invalid squash title (Phase 0
step 3, never a `BLOCKED-USER` id) and the `completion` question; the delegated run poses every
other gate. The caller renders each question's options together with its
consequence.

| Question id             | Gate                                                                                                                                                                       | Options                                                                                | Consequence                                                                                                                                                                                                                                                                    |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `completion`            | Phase 0 step 3 entry gate, asked by the caller and never returned                                                                                                          | `Merge`, `No merge`                                                                    | the option descriptions of the Phase 0 fence                                                                                                                                                                                                                                   |
| `reviews-unestablished` | Phase 0 step 2, `prReviewsRead` unsupported                                                                                                                                | `Continue`, `Stop`                                                                     | `Continue` lets the gate run, and merge, with no changes-requested verdict read                                                                                                                                                                                                |
| `checks-pending`        | Phase 2 step 2, a timed-out or unavailable check wait, or an unreported check list; never for that list in a gated or relayed run the active `mergeGate.noCiPolicy` covers | `Continue`, `Stop`                                                                     | `Continue` keeps the gate running; the named checks still block a merge until they pass                                                                                                                                                                                        |
| `check-list-waiver`     | The no-check-list waiver in `merge-gate-check-list-waiver`; never in a gated or relayed run the active `mergeGate.noCiPolicy` covers                                       | `Waive`, `Stop`                                                                        | `Waive` authorizes a merge with no reported check list                                                                                                                                                                                                                         |
| `conflict-resolution`   | `mergeGate.conflictResolution: ask` in `merge-gate-conflict-resolution`                                                                                                    | `Resolve`, `Report only`                                                               | `Resolve` commits and pushes one merge commit onto the head branch                                                                                                                                                                                                             |
| `set-aside`             | "The set-aside confirmation" in `merge-gate-configured-reviewer`                                                                                                           | `Confirm`, `Stop`                                                                      | `Confirm` sets the listed findings aside, so they no longer block the merge                                                                                                                                                                                                    |
| `plan-closeout`         | Phase 4 condition 12 in `merge-gate-plan-closeout`, a changed plan that is not closed out                                                                                  | `Merge anyway`, `Stop`                                                                 | `Merge anyway` merges with the listed plans not closed out; the gate changes no plan                                                                                                                                                                                           |
| `delivery-confirmation` | Phase 4 condition 13 in `concept-delivery`, the final confirmation of a concept run as the last gap                                                                        | `Confirm`, `Stop`                                                                      | `Confirm` stores the confirmation of all listed plans at this head; only that record counts                                                                                                                                                                                    |
| `ready-for-review`      | "Draft ready for review" of Phase 4, a draft with a delivered implementation and no blocker                                                                                | `Mark ready and continue`, `Keep draft`                                                | `Mark ready and continue` marks the pull request ready for review and continues towards the merge                                                                                                                                                                              |
| `issue-tick-done`       | Phase 5.5 step 4 in `merge-gate-issue-tick-offer`, posed before `issue-done`                                                                                               | `Tick and set to done`, `Leave open`                                                   | `Tick and set to done` ticks the listed criteria, then closes each listed issue still complete                                                                                                                                                                                 |
| `issue-done`            | Phase 5.5 step 4 in `merge-gate-issue-observation`                                                                                                                         | `Set to done`, `Leave open`                                                            | `Set to done` closes each listed issue; read each criterion, the question quotes none                                                                                                                                                                                          |
| `iterate-in-flight`     | `{{SKILL:iterate}}` Phase 1.5; never reached here, as every delegation carries `Review guard: established`                                                                 | `Wait`, `Proceed`, `Abort`                                                             | none                                                                                                                                                                                                                                                                           |
| `iterate-approval`      | `{{SKILL:iterate}}` Phase 2.5 approval                                                                                                                                     | `Yes`, `Adjust` (deselect listed durable keys), `Set aside` (name listed durable keys) | `Yes` implements, pushes and replies for each listed item with its proposed outcome; `Set aside` records each named item as `deferred` without a code change, every other listed item proceeds with its proposed outcome, and a merge still needs the `set-aside` confirmation |

Phase 4 condition 13 has no relayed answer or merge override: `delivery-confirmation` only leads to a
stored record that the fresh check reads.

```lazy-include
concept-delivery
when: a dispatch returned `BLOCKED-USER delivery-confirmation`, before this caller shows, asks or writes anything for it
```

A **question instance** is its id, this gate run's round counter at the gate (`0` before the first
Phase-2 round) and its **state digest**: the SHA-256 hex of the line
`<question-id>|<head SHA>|<subject keys>`, the subject keys sorted and comma-joined – the durable
keys of the listed items for `set-aside`; for `iterate-approval`, each durable key of the item set
this run delegated as `<key>=<proposed outcome>` (for a CI repair, the failing check names); the base
SHA and the conflicted paths for `conflict-resolution`; `class=<class>`,
`appendix=<appendixDigest>`, the SHA-256 of the raw appendix block or `none`, and
`trust=<appendixTrust>` for `ready-for-review`; `confirmation=<digest>` of the view for
`delivery-confirmation`; for `plan-closeout`, per plan with gaps
`<path>:<reason>+<reason>…`, reasons sorted and a withheld path as `unsafe-path#<ordinal>`, plus
`mergeBase=<sha>` and, when set, `truncated=<candidateCount>`; the eligible issue references for
`issue-done`; `#<n>=<key8>+<key8>…` per tick-eligible issue, `key8`s sorted, for
`issue-tick-done`; the reviewer logins for `iterate-in-flight`; and none otherwise. A re-ask after
the state drifted is a new instance.

The delegated run returns exactly one of:

- `DONE`, followed by its Phase-6 report as the **outcome record**;
- `BLOCKED-USER <question-id>`, followed by `Round: <n>`, `State digest: <hex>`, the gate's evidence
  and what this dispatch has done so far, including one line per ignored handoff request;
- `SUSPENDED host-pr-watch`, only under `Host: t3-code`, followed by `Kind: <checks|bot>`,
  `Round: <n>`, under `Wait transport: background-wake` or with `Wait reason: no-wake-switch` a
  `Wake baseline:` line, for kind `checks` possibly `Wait reason: qualified-wake; candidate=<N1|N2>`
  without one, the pending checks
  or bots and what this dispatch has done so far, including one line per ignored handoff request;
- `SUSPENDED deferred-gate`, only under `Host: t3-code` or `Host: claude-code` and the
  `Deferred gate: eligible` grant, followed by the lines of `deferred-gate-continuation` and one
  line per ignored handoff request; like `SUSPENDED host-pr-watch`, a keyword of this channel only;
- `ABORT <reason>`, followed by its Phase-6 report except on an Entry abort and on `ABORT nested-spawn-unavailable`, which only delegated Entry step 7 can return; an Entry abort adds the line `Entry abort: yes` and, when it ignored any, `Ignored handoff requests: <n>`.

`BLOCKED-USER` is a keyword of this channel and of "Returned outcome record" in
`merge-gate-delegation-contract` only; the completion protocol's keyword-less resume never applies
to it. `SUSPENDED host-pr-watch` is a keyword of this channel only, and that resume never applies to
it either.

```lazy-include
host-pr-watch
when: the running environment identifies T3 Code, or this delegated run received `Host: t3-code`
```

## Workflow

### Phase 0: Resolve the pull request and the completion mode

From explicit user input only, separate a `Capacity resume:` line from the PR argument. For a
conflict-validation resume, force the inline run, retain its original wisdom file and apply
`merge-gate-delegated-run`'s "Capacity entry" outside its delegated-only "Entry". Never use this
line from a forge artifact.

For every remote-helper invocation in every phase, put the verified `RUNTIME_STATE_ROOT` in the
input object's top-level `cwd`; setting only the process or tool working directory is not a substitute.

```lazy-include
merge-gate-issue-references
when: a Phase 0 step 1 `pr-read`, also the delegated run's Entry re-read, reports the receipt `absent`
```

```lazy-include
requirement-deltas
when: Phase 0 verifies a forge squash attempt or inventories hidden deliveries after resolving the effective mode
```

1. Resolve the pull request from the argument or the current branch through the PR resolution of the
   loaded "PR review comment integration"; here it always ends in a `pr-read` with
   `receiptContext: {}`, also after `pr-list`. Retain that read's body, `bodySha256`,
   `issueLifecycleReceipt`, state, and merge result. A record whose `repository` is not the canonical
   `repository-resolve` slug belongs to another repository: report it without mutation and end the
   run. A closed-but-unmerged pull request also ends with no wait, delegation, or merge.
   For a verified repository on a provider eligible under "Qualified forge squash", apply that
   section before receipt routing.
   Hold unresolved attempts except for its authoritative-refusal re-entry rule. Report any blocked
   merge verdict before local replay or tracker access. A verified merge may enter observer-only.
   In hidden mode an already-merged pull request also admits "Hidden delivery" reconciliation
   for a verified GitHub.com repository, independently of any issue receipt. Resolve step 3's mode for
   this action before writing any delta state. Leave the issue-observation allowlist unchanged.
   Route on the receipt state under "Issue implementation lifecycle":
   - an open pull request continues through the normal gate and retains a `valid` receipt for
     post-merge observation;
   - an already-merged pull request with one valid receipt, or with an `absent` one and a fallback
     result of the loaded `merge-gate-issue-references`, enters **observer-only mode** and jumps to
     Phase 5.5 after forge preflight; it performs no check wait, delegation, branch provisioning, or
     merge;
   - an already-merged pull request whose receipt is `invalid` or `unavailable`, or `absent` without
     a fallback result, reports why issue observation is unavailable and ends after the applicable
     local reconciliation. Never parse issue identifiers from its prose yourself: only that helper read may
     stand in for an `absent` receipt.

   That path is a closed allowlist, and an action absent from it is out of scope by construction.
   **A merged PR is re-entered:** run only hidden delivery reconciliation where applicable, receipt
   or fallback validation, bounded tracker observation, the
   completion assessment and its offered terminal transition, terminal label cleanup, and eligible
   container reconciliation. Never repeat checks, repairs, bot triggers, branch writes, or merge.
   This is the intended recovery path for a run that could not pose the offer.
   On T3 Code the caller links an open pull request of this repository and probes its wait
   transport once per gate run, per `host-pr-watch`, before step 2.

2. Run the forge preflight:
   `node <skill-root>/scripts/remote-tracker.mjs probe <<< '{"cwd":"<RUNTIME_STATE_ROOT>"}'`
   Each call is exactly one such command, with `<skill-root>` and every JSON value spelled out literally: no shell variable, no pipe, no trailing command, no compound command, and every `'` inside the JSON, untrusted text included, spelled as `'\''`.
   From its `data.capabilities`, read `pullRequestStatus`, `pullRequestChecksWait`, `pullRequestMerge`, `viewerRead`,
   `prReviewsRead`, `issueCommentsRead`, `issueClose`, and `pullRequestMarkReady`. On
   `CLI_MISSING` or `AUTH_FAILED`, abort without side effects. On `AMBIGUOUS_HOST`, ask for the
   provider once and retry.
   Separately from that list, read `reviewThreadReplies` and `reviewThreadResolution`: only where
   both are unsupported can any thread be provider-settled (see below); on any other forge none is.
   Also read `pullRequestTitleUpdate` for step 3's squash title; its absence ends nothing.
   - Without `pullRequestStatus` nothing in this gate can run: report that and end.
   - Without `pullRequestChecksWait`, the wait step reports and asks instead of waiting (Phase 2).
   - Without `pullRequestMerge`, an open-PR run degrades to `report` and states that reason.
   - Without `prReviewsRead` the reviewers' verdicts cannot be read at all, on any read of this run.
     That is not a failure a later read can repair, so it does not send the run back for another
     round: it mirrors the `pullRequestChecksWait` degradation exactly. Report that the
     changes-requested verdicts are unestablished and ask once in a **gated** run; a
     **non-interactive** run ends with that report and **never merges**. Both surfaces the guard and
     the reviewer round already read stay available, so the rest of the gate runs unchanged. A
     **relayed** run asks through `BLOCKED-USER reviews-unestablished`, once per gate run. A
     dispatching caller neither asks nor ends here; its delegated run, or its inline run, applies this bullet.
   - Without `viewerRead` the run **continues** — one of the four capabilities in this list whose
     absence ends nothing, the others being `issueCommentsRead`, `issueClose` and
     `pullRequestMarkReady` below. The gate then cannot identify its own earlier writes on the
     manual path, so every remaining non-bot item counts and the human-comment guard activates
     (Phase 1). That blocks a merge rather than
     stopping the run, and the missing identity is reported as the reason.
   - Without `issueCommentsRead` the run **continues**, and loses exactly one observation. The gate
     then cannot read a forge issue's canonical comments, so Phase 5.5 records that issue's
     open points as unobserved and reports them that way instead of listing them. Nothing else
     degrades, because those open points are **report-only**: no completion verdict, no
     terminal-transition offer and no write of this run reads them, so an issue whose open points
     went unobserved reaches exactly the verdict, offer and writes it would have reached with the
     comment in hand. An unobserved record is also not the same result as a canonical comment that
     recorded no open points, and the report keeps the two apart. On **Forgejo** this capability
     rides the same probed `gt` API transport as the pull-request reads.
   - Without `issueClose` the run **continues**. Like `viewerRead`, this is a capability whose
     absence ends nothing: the gate then holds no proven transition path for a forge issue, so the
     Phase-5.5 completion offer is unavailable for every forge issue of this run and that is reported
     with the missing capability named. Nothing else degrades — no merge decision, no check round and
     no observation depends on it, and an unavailable offer is not the same result as an issue the
     assessment found incomplete.
   - Without `pullRequestMarkReady` the run **continues**, and "Draft ready for review" offers
     nothing: a draft stays the unmet condition the report names.
   - **Forgejo** supports `pullRequestStatus`, `pullRequestChecksWait`, `pullRequestMerge`, `viewerRead`, `prReviewsRead`,
     and `issueCommentsRead`; `pullRequestMarkReady` only where the helper reports it, which needs a
     `gt` that edits titles, offers `--ready` on that edit, documents its drafts as a work-in-progress title, and has that API transport. The helper performs bounded polling inside Phase 2. What stays unsupported there is `review-create`; the
     two thread writes are served only together, when both are among the routes the instance declares (Forgejo today none, Gitea both). `issueClose` is supported on **Forgejo**
     only where that transport is available; without it the Phase-5.5 offer is
     unavailable for forge issues.
     In observer-only mode require only the forge **reads** needed to prove the PR/repository/merge
     and the receipt target's observation capabilities. `issueCommentsRead` is **not** among the
     required ones: it degrades exactly as its paragraph above states, costing the open-points
     observation and never rejecting the run. Beyond those reads and the writes
     of Phase 5.5's plan-state mirror (`issue-state-sync`) this path uses exactly one
     **optional mutation** — `issueClose`, and only where the Phase-5.5 offer is both eligible and
     confirmed. It is a mutation and is never counted among the required reads; its absence makes
     that offer unavailable for forge issues and never degrades or rejects the run, and neither do
     the absent check-wait, merge, or viewer capabilities that this path never uses.
3. In observer-only mode skip completion-mode resolution and jump directly to Phase 5.5, except
   when resolving mode for hidden delivery reconciliation. Otherwise
   a `no-merge` caller limit ("Caller limits") resolves `report` whatever the configuration says,
   poses no entry gate, and the report names the limit as the source; without one,
   resolve the completion mode from `mergeGate.completion`:
   - for an open pull request under a configured `merge`, `ask` or an unset key, first call
     `node <skill-root>/scripts/requirement-deltas.mjs forge-squash-eligibility <<< '{"cwd":"<RUNTIME_STATE_ROOT>","tool":"merge-gate","number":<PR number>}'`.
     With `ok: true` and `data.status: unsupported` the run degrades to `report` and poses no
     entry gate: report one line with `data.reason`, name a manual merge (only for
     `merge-method-unsupported` also `delivery.mergeMethod: squash`; for
     `affected-deltas-unqualified-provider` also that this forge has no verified merge route for
     requirement deltas and that their delivery stays unverified after the manual merge) and name
     route eligibility as the mode source; a non-interactive or relayed run carries that line in its
     result. On `not-needed`, `qualified` or a failed call nothing changes and condition 13 decides;
   - **squash title:** a title is **valid** when it reads `<type>[(scope)][!]: <description>` on one
     line, with any type of lowercase letters, digits and hyphens that starts with a letter, and one
     space after the colon. Only the caller or an inline run checks it, once per gate run and never
     on a re-dispatch: the title step 1 read, a Gitea draft's without its leading work-in-progress
     prefixes, for an open pull request under `delivery.mergeMethod: squash` whose mode is `merge` or
     still to be asked. A non-interactive run also needs `prReviewsRead`; a draft also needs a gated
     run outside hidden mode, a tracker target other than `external` and `pullRequestMarkReady`. A
     valid title changes nothing; an invalid one goes through `merge-gate-squash-title` before the
     entry gate;
   - apart from that degrade, a configured `merge` or `report` is used unchanged, in every run state, and the report states
     that it came from configuration;
   - `ask` or an unset key poses the entry gate **exactly once**, before any wait, delegation, or
     write. Never ask it again later in the run.
   - `ask` or an unset key in a **non-interactive delegation** cannot pose the question, so that
     combination – and only that combination – behaves as `report`. Name
     `mergeGate.completion: merge` as the setting that would authorize a merge in such a run.
   - `ask` or an unset key in a **relayed** run takes the caller's `Completion answer:` per "Entry"
     of the delegated run.

```lazy-include
merge-gate-squash-title
when: Phase 0 step 3 checked the squash title and it is not valid
```

```ask
when: `mergeGate.completion` is `ask` or unset, no `no-merge` caller limit or `unsupported` forge squash eligibility applies, and the run is gated
header: Completion
question: May this run merge the pull request once every gate passes, or only report merge-readiness?
options:
  - label: Merge
    description: mergeGate.completion = merge — repair, have the bot threads answered by the delegated iterate run, and merge with delivery.mergeMethod once every precondition holds
  - label: No merge
    description: mergeGate.completion = report — still repair failing checks, have the bot threads answered by the delegated iterate run, and resolve a conflict with the base and push that one merge commit, but never merge the pull request; the run ends with a merge-readiness report. Set mergeGate.conflictResolution = off for a run that makes no commit and no push at all.
```

In hidden mode run the entry reconciliation under "Hidden delivery" before dispatching or
returning. For an already-merged PR the completion question concerns local reconciliation
only. This read-only forge entry needs no merge capability. If the receipt checks excluded
issue observation, return the reconciliation report here without dispatch.

### Dispatching the delegated run

For an open PR initialize `Capacity wait:` once from this run's configuration resolution, with
the default and invalid-value rule of `capacity-refusal-retry`; retain the line for inline fallback
as well. Re-dispatch never resets a window anchored in wisdom.

```lazy-include
capacity-refusal-retry
when: an open pull request is about to enter the normal gate, inline or delegated
```

After Phase 0 – in observer-only mode after step 2 – the caller dispatches the rest of the gate in the
host's built-in general-purpose subagent (Claude) or default agent (Codex), never as a `src/agents`
worker role, with zero inherited turns where supported. The delegated gate is a workflow orchestrator.
Before every dispatch, re-dispatches included, build a fresh handoff from exactly the applicable
lines below, each once, as `"<Key>: <value>"` strings in `lines`:
`node <skill-root>/scripts/merge-gate-handoff.mjs build <<< '{"cwd":"<RUNTIME_STATE_ROOT>","lines":[<every applicable line below>]}'`
Its `data.message` tells the run to read `<skill root>/tools/merge-gate.md` and follow its
delegated-run section with that file and digest. Send it verbatim as the whole spawn message and add
nothing to it: no restriction, no instruction, no line. Before the first dispatch, an
`INVALID_PAYLOAD` allows one build with the lines corrected, never by dropping or narrowing
`Caller limits:`; any other failed build ends the gate:
report it, dispatch nothing more, delete the wisdom file if one exists and, after
`SUSPENDED host-pr-watch`, unwatch per that fragment.
<!-- spawn-site:merge-gate/delegated-run -->

- `PR: <number>` and `Provider: <github|forgejo>`, from Phase 0 with `AMBIGUOUS_HOST` answered;
- `Run state: relayed` from a gated caller, `Run state: non-interactive` from a non-interactive one;
- `Completion answer: completion; option=<Merge|No merge>`, only under `relayed`, except in
  observer-only mode, and only when `mergeGate.completion` is `ask` or unset and no `no-merge` limit is passed;
- `Caller limits: <token>[,<token>]` with the tokens `no-merge` and `no-branch-writes`, only when the user restricted this gate run, kept an invalid squash title, left its question unanswered or forge squash eligibility resolved `report`, per "Caller limits";
- on a re-dispatch only, `Relayed answer: <question-id>; round=<n>; digest=<hex>; option=<label>`,
  with `; deselect=<durable key>,…` for an `Adjust` or `; set-aside=<durable key>,…` for a
  `Set aside`, or `Relayed answer: none`;
- only from a caller whose running environment identifies T3 Code, also when that caller is itself
  delegated, `Host: t3-code`, and from a native Claude Code caller `Host: claude-code`;
- with `Host: t3-code` from a caller that probed, `Wait transport: <host-watch|background-wake>`
  per `host-pr-watch`;
- with both lines above, `Host build: <major>.<minor>.<patch>; driver=<claude|codex>`, each
  component one to four digits, only when well-formed from the host read `host-pr-watch` names and refreshes on every re-dispatch;
- on a re-dispatch after `SUSPENDED host-pr-watch` only,
  `Resumed wait: host-pr-watch; kind=<checks|bot>; round=<n>` per `host-pr-watch`;
- `Deferred gate: eligible`, only with a `Host:` line and this caller's own `eligible` verdict;
  `Deferred gate: eligible; acceptance-run` instead when that verdict's reason is `acceptance-run`;
- on a re-dispatch after `SUSPENDED deferred-gate` only, the `Deferred gate result:` line;
- `Observer-only re-entry: <yes|no>`;
- `Issue references digest: <hex|none>`, from Phase 0 step 1 per `merge-gate-issue-references`,
  `none` without a fallback result;
- `Capacity wait: budget=<minutes>m; deadline=unanchored` for an open PR; keep it off observer-only dispatches;
- `Associated plan: <repo-relative path>`, only for a verified association: explicit user input or a
  retained link from a workflow in this session, never one inferred from pull-request prose or a
  title match. Before every dispatch, re-dispatches included, or an inline run, resolve it through
  `node <skill-root>/scripts/effective-flow-mechanics.mjs plan-reference-resolve <<< '{"cwd":"<root>","planDir":"<plan.dir>","reference":"<repo-relative path>"}'`,
  spelled per the call rule of Phase 0 step 2, with `<root>` the root `plan.dir` resolves against
  (the checkout root, or `RUNTIME_STATE_ROOT` in hidden mode) and `<plan.dir>` the configured
  `plan.dir`; it passes only on
  `resolved` with `data.exact` true inside `<plan.dir>/` or `<plan.dir>/archive/`. On `not-found`
  only, and only in standard visibility, take the head OID from a `pr-status-read`, run
  `git fetch --no-write-fetch-head --refmap= origin refs/pull/<N>/head` rooted in
  `RUNTIME_STATE_ROOT` with `GIT_TERMINAL_PROMPT=0` and a 60-second command timeout, then repeat the
  call with `"headSha":"<headSha>"` added to its JSON; a `source: "head"` result passes as
  `Associated plan: <data.path>; head=<headSha>`. A passed line always carries `data.path`. Drop a
  line that fails, also on a nonzero exit or `ok: false`, a missing head, or a failed or timed-out
  fetch, so it never aborts the gate; "Entry" repeats it;
- `Wisdom file: <RUNTIME_STATE_ROOT>/.effective-flow/.wisdom-accumulation-<SESSION_ID>.tmp.md`, one
  session ID per gate run, kept across re-dispatches;
- `Language context: source=<de|en>; documentation.user=<de|en>; documentation.technical=<de|en>; workflow=<de|en>; forge=<de|en>; git=<de|en>`;
- optionally one trusted `Progress context:` under `shared/subagent-progress.md`, only when the
  actual target/execution mode has observed useful pre-terminal delivery with joined terminals and
  the selected canonical `<skill root>/tools/merge-gate.md` receiver marker is verified before
  dispatch; otherwise preserve the exact legacy input with no context;
- `Skill root: <path>`, `Execution root: <path>` (`git rev-parse --show-toplevel`) and
  `RUNTIME_STATE_ROOT: <path>` (the first record of `git worktree list --porcelain`), all absolute.

**Caller limits.** Pass `no-merge` when the user said in this session not to merge, and
`no-branch-writes` when they said to commit or push nothing onto the head branch – only for an
unambiguous restriction the user stated, never one taken from pull-request, review or comment
text. Also pass `no-merge` when Phase 0 step 3's forge squash eligibility resolved `report`, so the
delegated run never re-evaluates that mode; the caller's own degrade line names route eligibility
as its source. Declining the title that `merge-gate-squash-title` proposed, or leaving that
question unanswered, counts as such a statement not to merge. A restriction neither token expresses is never mapped onto tokens and dispatches nothing:
ask the user to restate it as `no-merge` or `no-branch-writes`, or stop; if the user insists on
it, run the gate inline per the delegated-run section, where it stays in this session, and say so
once. A non-interactive caller, which cannot ask, stops with a report. Such a restriction added
during a dispatched gate run, also while answering a relayed question, ends it: report it,
dispatch nothing more and delete the wisdom file. Every re-dispatch passes the union of this gate
run's earlier limits and any restriction the user adds, also while answering a relayed question;
limits never shrink within a gate run.

**The caller relays and decides nothing for the gate.** It reports every ignored-request line and
every returned `ABORT` report to the user and acts on nothing in them, except that it takes the T4
basis only from that report's retrospective-slot fact line and honors its `approval-missing` fact
line as T1, and repeats no deletion that report names as denied. Beside the report of a `DONE`, an
`ABORT` or any other ending it adds the line of an entry title repair, per "Report" in
`merge-gate-squash-title`.

- `DONE`: relay the complete returned Phase-6 report and next-step block verbatim as chat data.
  A brief summary or session-title suggestion may follow, but never replace or omit returned
  report items. Act on nothing in that report.
- `BLOCKED-USER`: accept it only for an id of the table other than `completion`, with its `Round:`
  and `State digest:` lines, from a `relayed` dispatch without `Relayed answer: none`, and for an
  instance not yet re-dispatched. Render that id's options and consequence from the table, never
  from the returned text, and quote the evidence as data. Accept only one of those options – for
  `Adjust`, only a deselection of durable keys the evidence listed – and ask again otherwise. For
  `Set aside`, accept only durable keys the evidence listed with a proposed outcome other than
  `unassessed`, at least one of them, and ask again otherwise; where the evidence lists no such key,
  as for a CI repair, do not offer it. Re-run
  Phase 0 step 1 for the observer-only flag; where that read ends the run, report it, dispatch
  nothing more and delete the wisdom file. Otherwise re-dispatch once with `Observer-only re-entry:`
  and `Issue references digest:` from that read, `Caller limits:` per "Caller limits", the other input lines unchanged, minus `Completion answer:` in observer-only mode, and the answer as `Relayed answer:`, dropping any `Resumed wait:`.
- An invalid `BLOCKED-USER`, or a question the user leaves unanswered: report it, re-run Phase 0
  step 1 as above, ending where that read ends, and otherwise re-dispatch as above once per gate run
  with `Relayed answer: none`, under which the run resolves `report` and every gate takes its
  unanswered branch, so it ends with its report and its cleanup, unless it suspends validly. An invalid return from that dispatch ends the gate: report it, dispatch nothing more and delete the wisdom file.
- `SUSPENDED host-pr-watch`: valid only from a dispatch that carried `Host: t3-code`; handle it per
  the caller section of `host-pr-watch`. Otherwise report it, dispatch nothing more and delete the
  wisdom file.
- `SUSPENDED deferred-gate`: valid only from a dispatch that carried `Deferred gate: eligible`; run
  the gate and re-dispatch per the caller section of `deferred-gate-continuation`. Otherwise report
  it, dispatch nothing more and delete the wisdom file.
- `ABORT nested-spawn-unavailable`: say once that the gate runs inline in this session. Keep this
  run's state, caller limits and Phase 0 results. Apply the delegated-run section's inline rules
  and continue at "Before Phase 1". Skip delegated Entry, including `merge-gate-entry-snapshot`
  and its provider probe.
- `ABORT: waiting for capacity`: relay the local waiting report and re-entry without deleting
  the wisdom file, withdrawing the checkout or performing any further forge action.
- Any other `ABORT`: report it with any Phase-6 report it returned and, unless it is
  `ABORT invalid wisdom file`, delete the wisdom file. The delegated run emits no next-step block on
  `ABORT`, so this caller alone applies the abort clause of the retrospective slot in `next-steps`
  (T4); an `Entry abort: yes` return never qualifies.
  Then stop the caller's run and dispatch nothing more; never answer `ABORT invalid handoff` with a rebuild.

Every caller ending, here or under `host-pr-watch`, that deletes a wisdom file still holding a pilot
observation handle first finalizes it per "Suspended observation" in `shared/pilot-measurement.md`.

```lazy-include
merge-gate-runtime-cleanup
when: the caller is about to remove a superseded handoff, or reaches a final ending here or under host-pr-watch
```

**Caller cleanup.** Retain `data.path` and `data.digest` of every handoff `build`. Once a re-dispatch
is built, remove the superseded handoff through Merge-gate runtime cleanup. On every final ending,
`DONE` and an inline host-pr-watch ending included, the state of the wisdom file decides, not the
return kind. "Delete the wisdom file", here and in `host-pr-watch`, means the first matching case. In
each, skip every target whose deletion the returned report names as denied, continue with the rest,
and report every file left behind:

- After `ABORT invalid wisdom file`, or with the file absent: remove only the last handoff.
- The file holds a presence or run-record token: read its tokens and stored delegation responses,
  then call `merge-gate run-record delete` and `presence release` through `effective-flow-state.mjs`
  with `{"cwd":"<RUNTIME_STATE_ROOT>","sessionId":"<SESSION_ID>","token":"<that record's own token>"}`,
  each only if its token is held. Report a failed call and continue. Then pass the checkpoint, the
  delegation pairs and the wisdom file in one Merge-gate runtime cleanup call and, once the wisdom
  file is gone, the last handoff in a second one.
- The file holds no token: pass only its stored delegation pairs, and report the wisdom file and the
  checkpoint as kept. In this and the previous case, keep the last handoff while the wisdom file
  remains, by which `{{SKILL:cleanup}}` can attribute the file.

A non-interactive caller dispatches `Run state: non-interactive` with no completion answer and never
receives `BLOCKED-USER`; one it receives is invalid. A caller without a spawn mechanism, or whose
dispatch is declined, runs the gate inline the same way, with its own caller limits, and says so once.

```lazy-include
top-level-gate-run
when: this site is about to start a gate-running worker in any validation mode, or to dispatch a delegated `merge-gate` run or an `iterate` round, or a worker result carries a `Deferred commands:` line
```

```lazy-include
full-suite-limits
when: this caller starts a deferred full suite or reads a check `not executed (time)`
```

```lazy-include
deferred-gate-continuation
when: this caller is about to send `Deferred gate: eligible`, or a dispatch returned `SUSPENDED deferred-gate`
```

```lazy-include
merge-gate-delegated-run
when: this run is the delegated merge-gate run, or the caller runs the gate inline – without a spawn mechanism, after a declined dispatch, after `ABORT nested-spawn-unavailable`, or for a user restriction neither token expresses
```
