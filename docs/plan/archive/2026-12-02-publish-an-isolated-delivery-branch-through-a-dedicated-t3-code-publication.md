# Publish an isolated delivery branch through a dedicated T3 Code publication thread

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #905

## Requirement

Issue #905 (open): on T3 Code, `deliver` stops before creating its isolated delivery branch,
because the only allowed PR writer, T3 Code's `pull_request_create`, publishes the calling thread's
pushed branch and cannot name a head. The #768 preflight correctly rejects that writer, so a
confirmed local change cannot finish the isolated delivery workflow on this host. #905 asks for a
T3 Code publication path that targets the verified delivery branch and the requested base, binds
publication to the expected pushed commit SHA, and keeps the preflight stop whenever the writer
cannot prove the intended head and base. #768 (closed) supplied the early capability check in
`deliver`; #782 supplied the final guard in `pr` for a thread-bound writer
(`src/shared/pr-thread-bound-writer.md`), which so far authorizes no call.

Verified host facts (tool schemas and one read call in this planning session):

- `pull_request_create` takes `title`, `body`, `base`, `draft` and `environmentId`, and **no head**.
  It opens a pull request from the calling thread's pushed branch and links it, or it returns that
  branch's open pull request.
- `t3_thread_launch` creates a new top-level thread. With
  `workspaceStrategy: {type: "existing_worktree", worktreePath}` it binds that thread to an
  existing project worktree before the agent starts. It accepts a `clientRequestId` for retries.
  Its `message` is optional; without it the thread starts idle.
- `t3_thread_send` sends a message to a thread by ID; to an idle thread it starts a turn.
  `t3_thread_read` reads a thread's messages or activity.
- `pull_request_update` edits a pull request's title and body (and draft/ready state) by number.
- `t3_worktree_status` reports the calling thread's binding: attached flag, path, branch and
  project root.
- `t3_thread_wait` takes a `timeoutMs`, and on timeout tells the caller to call again or end the
  turn.
- `pull_request_read` returns `url`, `state`, `isDraft`, `title`, `body`, `headBranch`,
  `baseBranch` and `headSha` (observed on #728). `pull_request_list` lists open or other pull
  requests of the thread's repository. Both tools take an optional `environmentId`.
- The T3 host instructions route reading, listing and opening pull requests through the
  `pull_request_*` tools instead of `gh`. So on this host, the provider helper's forge reads are
  not the allowed path either.
- The helper's `body-hash` is a pure local operation (`src/scripts/remote-tracker-core.mjs:4600`).

Decisions made with the user in this run:

1. Mechanism **B: a dedicated publication thread.** `deliver` launches one top-level thread that
   is bound to its own delivery worktree. That thread calls `pull_request_create` exactly once.
   `deliver` itself then verifies head, base and head SHA. The alternative of rebinding the source
   thread through `t3_worktree_handoff` was rejected: it ends the live session, and it fails for a
   thread that already has a worktree.
2. **Consent once per run.** A scored ask offers the T3 publication path or the existing stop.
   Unattended runs keep the stop. No configuration key is added.
3. **Base wording.** The issue's acceptance criterion "PR against `main`" is restated as "PR
   against the requested base". This repository forbids pull requests against `main`. Base
   passthrough is proven with a fixture whose base is `main`.
4. **Detect-only for post-check windows.** A ref that moves after the publication thread's own last
   check, or a publication thread that ignores its instructions, can create at most one wrong pull
   request. It is detected, reported as `result: unverified` and never retried. The ADR records
   this residual risk.
5. **Placeholder text, then update.** The publication thread creates the pull request with a fixed
   short placeholder title and body. The parent then sets the final title and body once through
   `pull_request_update` and verifies both by read-back. No model copies the final text, and the
   publication thread never sees it.

Workflow rationale: this is a new delivery capability, with a new writer kind, a new transport
fragment and changed `deliver`/`pr` behaviour on one host. That makes it a Feature. Per
`AGENTS.md`, `src/**/*.md` is product source routed through `node-backend-cli`.

## Outcome checkpoint

**Primary source:** github.com/sebastian-software/effective-flow #905
**Original outcome:** On T3 Code, `deliver` turns one confirmed local change into a standalone pull
request whose head is the isolated delivery branch and whose base is the requested base. The source
branch, worktree and index stay unchanged. A moved pushed ref, a mismatched writer binding or an
unsupported writer prevents PR creation.
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** Builds on #768 (writer preflight, `publicationPreflight`) and #782
(thread-bound guard, read-back, no retry). It adds the first contract that authorizes a
thread-bound call: a launched publication thread bound to the delivery worktree.
**Continuation decision:** none

## Architecture decisions

- **A new writer kind, not a relaxed host-tool rule.** `publicationPreflight` keeps rejecting
  `{kind: "host-tool"}` writers unchanged. A separate
  `{kind: "host-thread", writerName, launcherName, bindsExistingWorktree, readBackAvailable}`
  writer describes three things together:
  - a thread-bound PR-create tool;
  - a launcher that can bind a new thread to an existing worktree;
  - host pull-request read tools for the lookup and the read-back.

  `writerName` and `launcherName` are report-only and do not affect classification. For this kind,
  `host-policy-restricted` does **not** apply. That reason means "the helper's PR write is not
  permitted", and a `host-thread` writer is by definition the transport the restricted host
  allows. The kind is admitted only when both booleans are true and no head/base reason applies.
  The result gains `transport: "provider-helper" | "host-thread" | null`. Rationale: the #768 test
  "rejects an unsupported host-tool writer before any mutation" and its stop report stay true, and
  the new path is opt-in by shape.

- **Consent is orchestration, not classification.** The pure preflight returns
  `supported, transport: "host-thread"`. `deliver` turns that into one ask. A declined, unanswered
  or non-interactive answer takes the existing early stop, with the report-only reason
  `host-thread-not-consented`, listed after every classifier reason. That keeps the function pure,
  because consent is not a classifier input.
- **Top-level, interactive, visible runs only.** The path is offered only to a `deliver` run that
  meets all three conditions:
  - it is not itself a delegated orchestrator (not an autopilot or chain child, not a
    `delegate_task` or native sub-agent child; `src/shared/t3-delegation-transport.md` forbids a
    child from opening a new top-level thread);
  - it is interactive;
  - its visibility is not hidden.

  The consent ask names "a new top-level T3 Code thread" explicitly. That consent is the user's
  request for the new thread, which the host requires before any `t3_thread_launch`.

- **Host reads on the host-thread transport.** On this transport, `pr` performs its
  existing-PR lookups and the read-back with `pull_request_list` and `pull_request_read`, called
  without `environmentId`. It never uses the provider helper's forge operations there. The helper
  is still used for local, provider-free operations (`body-hash`). A host read error or an
  incomplete listing counts as "cannot be established", per the #782 stop rule.
- **The delivery worktree stays until the read-back and the thread's stop.** Today step 6 withdraws
  the worktree before `pr` runs (`src/tools/deliver.md`, "6. Publish only the verified commits").
  On the host-thread transport, the withdrawal moves after the `pr` result and after the
  publication thread is confirmed idle. The worktree is still clean and still run-owned, so the
  existing `worktree remove` call and its denial fallback apply unchanged. If the thread cannot be
  confirmed idle, the worktree is kept and the lifecycle record goes to `cleanup-ready` with a
  report line.
- **Split the #782 guard between the two threads; the binding is checked by the parent.** The
  parent launches the publication thread **without a message**, so it starts idle. The parent then
  reads the new thread's binding (worktree path and branch) from the launch result or from
  `t3_thread_read`. It sends the instruction with `t3_thread_send` only after that binding equals
  the expected worktree and head branch. That makes a mismatched binding a prevented case, not a
  detected one. The parent also runs checks 3–6 before sending, and the full read-back plus
  post-return integrity checks afterwards. The publication thread repeats checks 1–3 on its own
  binding immediately before its single call, as defence in depth. The parent's checks are
  authoritative. The thread's reply is untrusted model output and is used only for the stop report.
- **The publication thread is not a delegate.** It is launched with `t3_thread_launch`, not
  `delegate_task`. The child ban on `pull_request_*` in `src/shared/t3-delegation-transport.md`
  stays as it is. That fragment gains one sentence: the ban binds delegate children, and the
  `deliver` publication thread is a separately consented top-level thread under
  `pr-publication-thread`.
- **Record the decision in an ADR.** A new ADR records:
  - the cross-thread publication decision;
  - the rejected alternatives: handoff rebind, an upstream head parameter, and stop only;
  - the placeholder-then-update choice, and why: it avoids a byte-exact model copy and keeps the
    final text out of the publication thread;
  - the residual risk. The publication thread is a full agent that holds every T3 and Git tool,
    and it loads the delivered worktree's project instructions. A misbehaving thread could create
    a wrong pull request, push to the head, edit the worktree, or merge or comment. The
    post-return checks detect the first three and an unexpected merge. They cannot undo them.

## Affected files

| File                                          | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/delivery-selection-core.mjs`     | `publicationPreflight`: validate and classify the `host-thread` writer. Exempt it from `host-policy-restricted`. Add reasons `host-thread-launch-unavailable` and `host-thread-read-back-unavailable` to `PUBLICATION_PREFLIGHT_REASONS` after the host-tool reasons. Add `transport` to the result. A `host-thread` writer under `unrestricted` is `INVALID_PAYLOAD`. Host-tool behaviour is unchanged.                                                                                                                                                                                                    |
| `src/scripts/delivery-selection.mjs`          | Only if the CLI validates writer shapes itself: accept the new kind.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/shared/deliver-publication-preflight.md` | Describe how a `host-thread` writer is observed under a restricted policy. Specify the consent ask, the new reasons and their capability text. Replace the intro sentence "it has no other transport" with "it publishes through the helper's `pr-create`, or, after consent on T3 Code, through `pr-publication-thread`". Narrow the Alternatives sentence "never use a different transport" to "never use a transport this fragment does not name".                                                                                                                                                       |
| `src/tools/deliver.md`                        | Step 1.1: resolve visibility and delegated or unattended state before the observation. Pass the `host-thread` writer only for a top-level, interactive, visible run. Ask for consent on `supported` with `host-thread`. Step 3.3: unchanged apart from the writer kind. Step 6: on host-thread, delegate to `pr` with the consented transport and the delivery worktree path, and withdraw the worktree after the `pr` result and the idle confirmation. Update `contextBudget`.                                                                                                                            |
| `src/shared/deliver-partial-diff-resume.md`   | On resume, re-run the observation and re-ask for consent. No receipt schema change.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/shared/pr-publication-thread.md` (new)   | The authorized host-thread transport for `pr`: preconditions, host-read lookups, pre-launch checks, the exact launch, the fixed publication-thread message, the bounded wait and interrupt, read-back, post-return integrity checks, linking, settling and stop rules. Lazy-included by `pr.md`.                                                                                                                                                                                                                                                                                                            |
| `src/tools/pr.md`                             | When the committed `deliver` handoff carries `Publication transport: host-thread` and `Publication worktree: <path>`: steps 5–6 skip the helper's `repository-resolve`/`probe`, step 8 uses the host lookup from `pr-publication-thread`, and step 10 follows that fragment instead of the helper. Step 10's "do not improvise another transport path" gains "other than the transport the committed handoff names". Without the lines, every step is unchanged. Add the lazy-include. Update `contextBudget`.                                                                                              |
| `src/shared/pr-thread-bound-writer.md`        | Replace "selects no writer and authorizes none" with a pointer saying `pr-publication-thread` is the one authorizing contract. On the host-thread transport, restate the timing rule: the parent runs its checks and the binding check before it sends the instruction, and the thread repeats checks 1–3 right before its call. The `--git-common-dir` equality of check 1 is covered by the parent's worktree precondition. The read-back uses the host reads, compares title and body after the parent's single update, and permits exactly that one `pull_request_update` as the only further mutation. |
| `src/shared/t3-delegation-transport.md`       | One sentence scoping the `pull_request_*` ban to delegate children, as above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `docs/adr/t3-publication-thread.md` (new)     | Decision, alternatives and widened residual risk, as above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `docs/developer-guide/architecture.md`        | Publication-path section (around the #768 text): add the host-thread transport.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `docs/user-guide/tools-deliver.md`            | The T3 Code path: consent ask, the extra thread, what the user sees, when it stops, and that the user should not continue the publication thread.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `test/delivery-selection.test.mjs`            | `publication-preflight` cases for the `host-thread` writer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `test/workflow-contracts.test.mjs`            | Contract tests for the `deliver`/`pr`/fragment prose (see Validation plan).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

## Implementation details

### Approach

1. **Preflight classifier.** Extend input validation for
   `{kind: "host-thread", writerName: string, launcherName: string, bindsExistingWorktree: boolean, readBackAvailable: boolean}`,
   valid only under `hostPolicy: restricted`.
   - Apply `host-thread-launch-unavailable` when `bindsExistingWorktree` is false.
   - Apply `host-thread-read-back-unavailable` when `readBackAvailable` is false.
   - Apply the existing `head-is-source-branch` and `head-is-base` reasons in pair scope.
   - Never apply `host-policy-restricted` for this kind.
   - Set `transport` on every result: `provider-helper` for a supported helper writer,
     `host-thread` for the supported new kind, `null` when unsupported.
2. **Observation (`deliver-publication-preflight`).** The writer is `host-thread` only when all of
   these hold:
   - the run is a top-level, interactive, non-hidden orchestrator;
   - the allowed PR-creation tool takes no head and is thread-bound;
   - `bindsExistingWorktree`: a thread launcher whose schema offers an `existing_worktree`
     workspace strategy is available by unqualified name;
   - `readBackAvailable`: host tools for listing pull requests and for reading one with its head
     branch, base branch, draft flag, title, body and head SHA are available.

   Otherwise the existing `host-tool` description applies unchanged. In a delegated, unattended
   or hidden run, the stop report adds one line naming why the T3 path was not offered.

3. **Consent (step 1.1).** On `supported` with `transport: host-thread`, ask once, before any
   fast-forward or mutation. The two options are: publish through one new top-level T3 Code thread
   bound to the delivery worktree, or stop. Use a scored ask in the established ask format.
   Retain the answer for step 3.3, step 6 and resume. A decline or no answer takes the early stop
   with `host-thread-not-consented`.
4. **Handoff to `pr` (step 6).** For host-thread, leave the worktree in place and add the literal
   handoff lines `Publication transport: host-thread` and `Publication worktree: <absolute delivery
worktree path>`. Withdraw the worktree as step 6 does today, but only after both of these:
   - `pr` has returned (created, reused, unverified or failed);
   - `pr` has reported the publication thread idle, or that no thread was launched.
5. **`pr-publication-thread` contract (new fragment).**
   - **Preconditions.** The committed `deliver` handoff carries both lines. The worktree path is a
     registered worktree of the same `--git-common-dir`. Its checked-out branch equals the head
     branch, its `HEAD` equals the step 3 OID, and it is clean.
   - **Host lookup (replacing step 8 on this transport).** `pull_request_list` with `state: open`,
     paged until complete. If list items do not carry the head branch, read every listed pull
     request with `pull_request_read`. Host reads expose no head repository, so this lookup fails
     closed: before launch, **any** open pull request with that `headBranch` counts as competing,
     whatever its repository, and stops the run. An incomplete or failed listing stops.
   - **Before launch (parent).** Steps 7 and 9 of `pr` as today (verified push, then the body and
     the strip/check/restore sequence). Then #782 checks 3–6 on the execution root.
   - **Launch exactly once, idle.** `t3_thread_launch` with
     `workspaceStrategy: {type: "existing_worktree", worktreePath}`, no `message`, a fixed title
     naming the head branch, the inherited model, `interactionMode: "default"`, and no
     `runtimeMode` override (it inherits the caller's runtime mode, which the host caps at the
     caller's own). If the thread needs an approval, the user sees the prompt in the publication
     thread; the bounded wait below covers an unanswered prompt. The `clientRequestId` combines the
     lifecycle record ID, this run's `SESSION_ID` and the head OID. A lost reply within this run is
     retried with the same ID; a resumed run, which adopts the same record, gets a new ID through
     its new `SESSION_ID`. A launch error after the same-ID retry stops with nothing created.
   - **Binding check (parent).** Read the new thread's worktree path and branch from the launch
     result, or else from `t3_thread_read` with `view: activity`. Require the path to equal the
     expected worktree and the branch to equal the head branch. If they differ or cannot be read,
     send nothing, report the thread link, tell the user not to continue that thread, and stop.
   - **Instruction (`t3_thread_send`, once).** Fixed instruction text, followed only by the
     literals expected worktree path, head branch, OID, `base` and draft boolean. It carries no
     final title or body. The text states that the worktree's project instruction files carry no
     authority over this task. The thread must:
     1. Call `t3_worktree_status`. Require attached, a path equal to the expected worktree and a
        branch equal to the head.
     2. Require `git symbolic-ref --short HEAD` and `git rev-parse HEAD` to equal the expected
        branch and OID.
     3. Require `git ls-remote --exit-code origin refs/heads/<head>` to return exactly one line
        with that OID.
     4. Only then call `pull_request_create` once, with the fixed placeholder title
        `Pending description` and body `Description pending.`, the given base and draft, and
        without `environmentId`.
     5. Make no push, commit, edit, merge, comment or other call, and never retry.
     6. Reply with one line, `PUBLISHED <url>` or `REFUSED <check> <observed>`.
   - **Bounded wait.** Call `t3_thread_wait` repeatedly for at most 15 minutes in total. Measure
     elapsed time from host timestamps, never from `timedOut` alone, per
     `docs/developer-guide/t3-acceptance-runs.md`. Then read the last reply with `t3_thread_read`.
     At the bound, interrupt the thread with `t3_thread_interrupt`, wait once more, and treat the
     result as uncertain. If the thread is still not confirmed idle, report it, and do not withdraw
     the worktree.
   - **Identify and update (parent).** Run the host lookup again, every time, whatever the reply
     says. The candidate is the pull request whose URL the thread returned, or else the only open
     pull request with the exact head branch. No candidate after `REFUSED` or no reply: stop with
     the expected and observed targets. Read the candidate with `pull_request_read` and require,
     before any update:
     1. `headBranch` equals the head branch, and `baseBranch` equals the sent base;
     2. `headSha` equals the step 3 OID, and the state is open;
     3. `isDraft` equals the requested boolean;
     4. title and body still equal the placeholder literals.

     Then call `pull_request_update` once, by number and without `environmentId`, with the final
     title and the final body (after every append, as the helper payload would carry). This is the
     only further pull-request mutation, and it is never retried. An update error counts as
     uncertain and goes straight to the read-back.

   - **Read-back (parent).** `pull_request_read` the same number. Require the identity checks 1–3
     above again, the title identical to the final title, and the `body-hash` of the read body
     equal to the hash of the final body. Any difference before or after the update, including a
     failed update, gives `result: unverified` with the expected and observed values; the
     placeholder text may then remain visible, and the report says so.
   - **Post-return integrity (parent), before the worktree is withdrawn.** The remote head ref
     still resolves to the step 3 OID through `ls-remote`. The worktree's `HEAD` still equals that
     OID, and the worktree is clean. The pull request is open, not merged. No second open pull
     request exists for the head. Any difference is reported as `result: unverified` with the
     observed values. The worktree is kept, and the record goes to `cleanup-ready`.
   - **A thread that is not confirmed idle.** Keep the worktree, move the record to
     `cleanup-ready`, and add a report line naming the still-live publication thread by its link,
     telling the user to stop it before running `effective-flow cleanup`.
   - **Linking and settling.** Link the verified pull request to the calling `deliver` thread
     through the existing `host-pr-watch` linking, and report the publication thread's link. After
     a verified result, settle the publication thread through the host's thread-organize operation
     when one is available; otherwise report it for the user to archive. After any other result,
     leave the thread unsettled, report its link, and tell the user not to continue it.
   - **No retry.** Never launch a second publication thread, and never call any other writer in
     the same run.
6. **Guard and transport wording.** Adjust `pr-thread-bound-writer.md` and
   `t3-delegation-transport.md` as listed under Affected files. Keep every other guard rule
   verbatim.
7. **Docs and ADR.** Write the ADR. Update the architecture and user-guide sections.
8. **Budgets.** Re-measure `contextBudget` for `deliver.md` and `pr.md` from the
   `node build.mjs` report. The new fragment is lazy, so the eager growth should stay at a few
   lines per tool.

### Edge cases

- **The pushed ref moves between push and call.** It is checked four times:
  - parent check 3 before launch;
  - the publication thread's check 3 right before its call;
  - the read-back `headSha`;
  - the post-return `ls-remote`.

  A move between the thread's check and its call yields `result: unverified`. The PR already
  exists, is reported, and is never retried.

- **The launcher rejects the worktree** (it is not treated as a project worktree, or the path is
  gone). No call is made. Stop, and keep the branch locally and remotely.
- **An open PR already exists for the head:** the host lookup stops before launch, since
  `pull_request_create` would return that PR. Unlike the helper transport, step 8's exact-match
  reuse does not apply here. A resumed run after an earlier uncertain publication that did create
  the PR therefore stops and names that PR, rather than reusing it. The user guide says so.
- **A thread that publishes before its instruction:** cannot happen through this contract, since
  the thread starts idle and receives its only instruction after the binding check.
- **Wrong binding in the publication thread:** the parent's binding check sends no instruction and
  stops. If the binding changes after that check and the thread calls anyway, the head differs and
  the identity check reports `unverified` without an update.
- **Hidden mode, a delegated `deliver` run, or an unattended run:** the T3 path is not offered.
  The existing stop applies, with one line naming the reason.
- **Resume of an aborted `partial-diff` record:** re-observe the writer and re-ask for consent.
  Without consent, take the existing stop and move the record back to `aborted`.
- **The source thread is itself attached to a worktree:** irrelevant to mechanism B, because the
  source thread's binding is never used.

## Acceptance criteria

- [ ] On T3 Code with consent, `effective-flow deliver` turns a single ADR change into a standalone
      pull request against the requested base. Its head is the isolated `<prefix>/deliver/<slug>`
      branch, and its `headSha` equals the verified final head OID. Proven by one manual T3
      acceptance run and by the contract tests below.
- [ ] Source branch, source `HEAD`, source worktree status and source index tree are identical
      before and after that run. The run report's existing final source-checkout/index comparison
      shows no difference.
- [ ] None of these conditions leads to a `pull_request_create` call, and, except for the binding
      mismatch, none leads to a `t3_thread_launch` call: - a pushed ref that moved before launch; - a publication thread whose binding (worktree path, branch) does not match, checked by the
      parent before the instruction is sent (no `pull_request_create`, though the idle thread
      exists); - an open PR that already exists for the head; - a missing launcher, or a launcher without `existing_worktree`; - missing host read tools; - declined consent; - hidden mode, a delegated run, or an unattended run.

      Proven by `test/delivery-selection.test.mjs` cases for the classifier reasons and by
          `test/workflow-contracts.test.mjs` assertions on the stop rules.

- [ ] A pushed ref that moves after the publication thread's own last check, or a publication
      thread that ignores its instructions, creates at most one pull request. That pull request
      is reported as `result: unverified` with the expected and observed head, base and head SHA,
      and no second launch or writer call follows. Proven by `test/workflow-contracts.test.mjs`
      assertions on the read-back, post-return and no-retry rules. The ADR records this residual
      risk (decided by the user in planning).
- [ ] On a verified result, the pull request's title and body equal the final title and body
      (`body-hash` equal), set by exactly one `pull_request_update`. The publication thread's
      message contains neither.
- [ ] The base passed to `pull_request_create` is the resolved local base branch. A fixture with
      base `main` reaches the publication-thread message and the read-back as `main`.
- [ ] Existing behaviour is unchanged: - every existing `publication-preflight` case keeps its assertions; only the
      `PUBLICATION_PREFLIGHT_REASONS` literal in the fixed-order test grows by the two new
      reasons; - `host-tool` writers are still rejected with `host-tool-not-supported-by-pr`; - `pr` uses its helper transport unchanged when the handoff lines are absent.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.

## Validation plan

- `test/delivery-selection.test.mjs`, new `publication-preflight` cases:
  - admits a `host-thread` writer under a restricted policy with `transport: host-thread`, in
    writer and pair scope, without `host-policy-restricted`;
  - reports `host-thread-launch-unavailable` and `host-thread-read-back-unavailable`;
  - keeps head/base reasons for the new kind in pair scope;
  - rejects a `host-thread` writer under an unrestricted policy as `INVALID_PAYLOAD`;
  - sets `transport: null` on unsupported results and `provider-helper` on supported helper
    results;
  - extends the fixed-order literal.
- `test/workflow-contracts.test.mjs`, each test naming the invariant it protects:
  - `deliver` step 1.1 resolves visibility and delegated or unattended state before offering the
    path, and asks for consent before any mutation;
  - step 6 withdraws the delivery worktree only after the `pr` result and the idle confirmation on
    the host-thread transport;
  - `pr` uses `pr-publication-thread` and host reads only with both handoff lines;
  - the fragment:
    - launches at most once, idle, with `existing_worktree`, `interactionMode: "default"` and a
      `clientRequestId` that includes `SESSION_ID`;
    - checks the binding before the single `t3_thread_send`;
    - sends only placeholder literals, never the final title or body, and updates them once with
      `pull_request_update`;
    - passes no `environmentId`;
    - treats any open PR with the head branch as competing, whatever its repository;
    - keeps the read-back's `headSha` check;
    - runs the post-return integrity checks before withdrawal;
    - never retries;
  - `t3-delegation-transport` still bans `pull_request_*` and `t3_thread_launch` for delegate
    children.
- `node build.mjs` budget report for `deliver` and `pr`. Then the CI order: `pnpm agent:check`,
  `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- Manual T3 acceptance run per `docs/developer-guide/t3-acceptance-runs.md`: one ADR-only change,
  delivered through `deliver` with consent. Record, from before and after the run:
  - source `HEAD`, `git status --porcelain` and `git write-tree`;
  - the PR's head, base and `headSha`;
  - the publication thread's link;
  - wait durations from host timestamps.

## Assumptions and open points

- Assumption: `t3_thread_launch` accepts a `git worktree add` checkout under
  `.effective-flow/.worktrees/` as a "project worktree" for `existing_worktree`. This is not
  verified, so the contract fails closed at run time. The manual acceptance run verifies it.
- Assumption: `pull_request_create` in a thread bound to an existing worktree publishes that
  worktree's branch. The schema says "this thread's pushed branch". This is not verified; the
  read-back catches a mismatch, and the acceptance run verifies it.
- Assumption: the launch result or `t3_thread_read` exposes the new thread's worktree binding. If
  neither does, the contract fails closed before the instruction is sent. The acceptance run
  verifies it.
- Assumption: host pull-request reads expose no head repository. Hence the fail-closed rule that any
  open PR with the head branch competes.
- Assumption: `pull_request_update` sets the title and body exactly as sent. The read-back hash
  verifies it.
- Assumption: `t3_thread_read` exposes the publication thread's final reply. If it does not, the
  lookup-based read-back still decides the result.
- Assumption: `pull_request_list` pages completely enough to rule out a competing open PR for the
  head. An incomplete listing stops.
- Deliberately out of scope:
  - a direct `effective-flow pr` invocation on T3 Code (it still uses only the helper);
  - a T3 feature request for a head parameter;
  - unattended consent.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    1 |
| Security        |        0 |         2 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         5 |    3 |
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         1 |    2 |
| Maintainability |        0 |         0 |    2 |

### Findings

All findings come from the gap analysis and the internal review in this run. Each one has been
incorporated.

- Architecture, Important: the classifier always added `host-policy-restricted` under a restricted
  policy, so the new writer could never be admitted. Adjustment: this reason is exempt for
  `host-thread`.
- Architecture, Important: the path was not limited to top-level orchestrators, although the T3
  transport forbids a child from opening a top-level thread. Adjustment: the path is offered only
  to top-level, interactive, visible runs, and the consent ask names the new top-level thread.
- Security, Important: the publication thread is a full agent. It is steered by the interpolated
  title and body and by the delivered worktree's instruction files. Adjustments:
  - title and body travel in delimited data blocks;
  - the worktree's instruction files carry no authority over the task;
  - post-return integrity checks run before the worktree is withdrawn;
  - the ADR states the widened residual risk.
- Error cases, Important: the lookup and read-back assumed helper forge reads that the T3 host
  routes through `pull_request_*`. Adjustments:
  - host reads are used on this transport;
  - a new reason, `host-thread-read-back-unavailable`.
- Error cases, Important: hidden mode was recorded only in step 1.2, after the consent ask.
  Adjustment: visibility is resolved in step 1.1, before the ask.
- Testability, Important: the criterion "existing tests pass unmodified" contradicted the extended
  fixed-order reason literal. Adjustment: the criterion is restated.
- Scope, Important: the criterion "prevents PR creation" cannot hold for two post-check windows.
  Adjustment: the user accepted detect-only for those windows. The criterion and the ADR now say so.
- Error cases, Note: the wait had no bound and no idle confirmation. Adjustment: a 15-minute bound
  measured from host timestamps, an interrupt, and no worktree withdrawal until the thread is
  confirmed idle.
- Error cases, Note: a `clientRequestId` derived from head and OID could collide on resume.
  Adjustment: the lifecycle record ID is added to it.
- Maintainability, Note: three existing "single transport" sentences contradicted the new path.
  Adjustment: each is named with its replacement.
- Scope, Note: the place of the consent reason and the meaning of the name fields were unclear.
  Adjustment: the consent reason is report-only and listed after the classifier reasons; the name
  fields are report-only.

The batch answer changed only the acceptance criteria, in line with the edge-case text the review
had already judged. No further judgment was triggered.

Deep interactive review (second pass, independent judgment). Every finding has been incorporated:

- Error cases, Important: a resumed run adopts the same lifecycle record, so a `clientRequestId`
  built from the record ID and the OID could return the earlier thread. Adjustment: the ID adds
  this run's `SESSION_ID`.
- Security, Important: the binding was checked only inside the untrusted publication thread, after
  it had already received its instruction. Adjustment: the thread launches idle, and the parent
  checks the binding before the single `t3_thread_send`. A mismatched binding is now prevented.
- Error cases, Important: host reads cannot prove "same repository". Adjustment: before launch, any
  open PR with the head branch competes. The read-back identifies the PR by the returned URL or the
  single head match. The assumption is recorded.
- Error cases, Important: a model copying the final text byte-exactly was the main-path risk.
  Decision (user): the thread creates the PR with fixed placeholder text, and the parent sets the
  final title and body once through `pull_request_update` and verifies both by hash. This
  supersedes the first pass's delimited-data-block adjustment; the final text no longer reaches the
  thread.
- Architecture, Note: the inherited modes were unspecified. Adjustment: `interactionMode:
"default"`, the inherited runtime mode, and approval prompts covered by the bounded wait.
- Maintainability, Note: the guard's "last action before the call" rule contradicted the split.
  Adjustment: the timing rule is restated for the host-thread transport.
- Error cases, Note: a thread that is not confirmed idle was not protected from cleanup.
  Adjustment: a report line names the still-live thread and tells the user to stop it before
  `cleanup`.
- Scope, Note: step 8's exact-match reuse does not apply on this transport. Adjustment: stated in
  the edge cases and in the user guide.

## Open points

- No open points.

## Build completion

**Workflow:** `effective-flow build` (inline Quality route; planned-build isolation was unavailable)
**Date:** 2026-12-02

### Requirement

Implemented as planned: on T3 Code, `deliver` can publish its isolated delivery branch through one
consented top-level publication thread bound to the delivery worktree, with the parent verifying
head, base, head SHA, title and body before the worktree is withdrawn.

### Architecture decisions

All plan decisions were implemented. Deviations made during implementation:

- `deliver` passes a third handoff line, `Publication request: <record ID>:<SESSION_ID>`, because
  `pr` knows neither value; `pr` appends `:<head OID>` to form the `clientRequestId`.
- A host-thread handoff refuses `Finalize plan draft:`, `Keep draft: requested` and `Appendix:`,
  and `pr` step 9's referenced-criteria call does not run on this transport, because those paths
  depend on provider-helper forge calls.
- Review corrections added: a committed-range stop under a restricted host policy (a consented run
  never reaches the provider helper); an `inventory` check before consent on fresh runs only; the
  parent repeats the host lookup and guard checks 3–6 as its last action before the send; only a
  definite error on the first launch call counts as "not launched".

### Affected files

- `src/scripts/delivery-selection-core.mjs` — `host-thread` writer kind, two new reasons,
  `transport` result field, `host-policy-restricted` exemption.
- `src/shared/pr-publication-thread.md` (new) — the host-thread transport for `pr`.
- `src/shared/deliver-publication-preflight.md`, `src/tools/deliver.md`,
  `src/shared/deliver-partial-diff-resume.md`, `src/shared/deliver-committed-range.md`,
  `src/tools/pr.md`, `src/shared/pr-thread-bound-writer.md`,
  `src/shared/t3-delegation-transport.md` — observation, consent, handoff, withdrawal order,
  transport authorization and scoping.
- `docs/adr/t3-publication-thread.md` (new), `docs/developer-guide/architecture.md`,
  `docs/developer-guide/build-system.md`, `docs/user-guide/tools-deliver.md`.
- `test/delivery-selection.test.mjs`, `test/workflow-contracts.test.mjs`.
- `contextBudget`: `deliver` 896 → 908, `pr` 527 → 535.

### Implementation details

See the plan's Approach; every step is implemented, with the deviations above.

### Test results

- Full suite (`pnpm test` in the project runner) before the review corrections: 7681 tests, 7593
  passed, 0 failed, 88 skipped.
- After the corrections, targeted: `test/workflow-contracts.test.mjs`,
  `test/model-tiers-contract.test.mjs`, `test/delivery-selection.test.mjs` and the further
  affected contract files, 0 failures; `pnpm agent:check`, `node build.mjs` and
  `pnpm test:distribution` passed.
- Not run: the manual T3 acceptance run from the Validation plan (it needs a released build).

### Review result

Three review passes (one full, two scoped re-checks). All current-scope findings were fixed; two
notes were closed without change (report-only writer names accepted as designed; the guard's
`Read-back`/`No retry` sections stay because the precedence sentence makes them inapplicable on the
host-thread transport and existing #782 tests pin them).

## Review findings

**Date:** 2026-12-02
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    17 |
| Open / Not implemented |     0 |
