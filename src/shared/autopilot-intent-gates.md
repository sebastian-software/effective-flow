## Autopilot intent gates

A plan is implemented only while a person's intent approval verifies (`shared/plan-approval.md`,
"Decision"). The deep plan review ran before the plan was offered for approval, and its result is
never intent approval. This run never calls `receipt-write` (the helper refuses it with
`RECEIPT_WRITE_FORBIDDEN`), never prints an `approve-intent` line and reads no text as approval.
Only the helper decides; never compute a digest or a state by hand. In a concept run the observer's
approval takes the person's place ("Concept run").

### Gate call

Each gate is one literal `autopilot.mjs intent-gate` call with `{cwd, runId, gate}`
plus the fields its section names. The helper runs `plan-approval verify` itself and takes the kind,
the plan pull request, the commit and hidden mode from the ledger and this input; it accepts no
decision, so never call `verify` beside it. It checks that the decision's `kind`, `repository`,
`artifactId` and, at pre-delivery, `commit` belong to this plan and delivery head. Where the plan is
read:

- **Entry:** the recorded plan path, on a plan pull-request source at its creation OID without
  `checkout`; otherwise `checkout` is the checkout that holds the plan (Phase 3 step 1).
- **Pre-delivery:** no `checkout`; `file` is the archive path the handback reported, else the plan
  path. With `deliveryHeadOid` the helper reads the view from that commit, never a working tree, so
  a withdrawn delivery worktree does not matter. In hidden mode the deferred archival leaves the
  plan in the main checkout, and both gates read it there without `checkout` or `deliveryHeadOid`.

A failed read inside the helper stops as `intent-not-approved` with `approvalBlocker: verify-failed`
and its code in `verifyError`; never retry it without the forge. A failed `intent-gate` call
(nonzero exit or `ok: false`) is a stop as well: record an `intent-not-approved` blocker with
`blocker-record`, its summary naming the error code, and take the gate stop, so nothing reaches the
forge. Two errors differ: `DECISIONS_NOT_RECORDED` ("Concept run"), and `INVALID_INPUT`, which refuses
a malformed call before any write. After the latter read the field rules above and of the gate's
section again, correct the call and repeat it once; a second refusal is a stop as above.

**Re-fetch.** Each gate's and pre-delivery step 4's fetch of `<head-branch>` on a plan
pull-request source repeats the preflight's non-forced fetch and `rev-parse`. A failed one, which a
force-pushed head causes, counts as a moved head: record a `moved-head` blocker with
`blocker-record`, its summary naming the failed step, and take the gate stop.

### Entry gate

After Phase 3's review check and `plan-reviewed`, before `decision-extract`:

1. On a plan pull-request source, fetch `<head-branch>` again with the Restore fetch and read its
   OID; `git -C <RUNTIME_STATE_ROOT> hash-object -- '<DELIVERY_ROOT>/<P>'` must equal
   `git -C <RUNTIME_STATE_ROOT> rev-parse '<fetched head OID>:<P>'`, else record a
   `post-branch-failure` blocker.
2. Make the gate call with `gate: "entry"`, plus `headOid: <fetched head OID>` on a plan
   pull-request source, and on every other source outside hidden mode `checkout` ("Gate call").

`continue` records the approved digest, its source and the creation OID; `run-check` returns them
as `intentApproval`, and the appendix shows the `Intent approval:` line. `stop` is a gate stop.

After the gate's decision, when the plan header names an issue, mirror it once, outside hidden mode:
on `continue` with the `started` event, the plan path, the delivery branch if it exists and the plan
pull request; on `stop` without an event. The routed workflow sends no `started` event of its own,
and `{{SKILL:pr}}` sends the delivery. A failed mirror changes no gate decision; report it.

```lazy-include
issue-state-sync
when: the entry gate returned its decision and the plan header names an issue
```

### Pre-delivery gate

After pre-delivery step 4 returned `rendered`, before the routed workflow's `{{SKILL:pr}}` call:

1. On a plan pull-request source, fetch `<head-branch>` again and pass its OID as `headOid`; a head
   that differs from the recorded creation OID stops as `moved-head`, never re-verified in place.
2. Take the **delivery head OID**, the delivery branch tip after pre-delivery step 1: the merge
   commit after a `resolved` delivery-base merge, else the verified handback head. Never verify
   the handback commit alone; step 1 can merge a base edit of the approval view.
3. Make the gate call with `gate: "pre-delivery"`, plus `headOid` as in step 1 and, outside hidden
   mode, `deliveryHeadOid: <delivery head OID>`, which the helper requires on a forge repository and
   binds to the decision's `commit`; a decision for another commit, repository or plan stops as `intent-not-approved` with `approvalBlocker`
   `decision-binding-mismatch`. The gate continues once per delivery head; a repeat names the same
   head.

`continue` needs `approved` with the recorded digest; a changed digest stops as `material-change`
whatever the state, and implies no renewed approval. Technical edits outside the view and the
archival status change keep the digest. After `continue`, `{{SKILL:pr}}` delivers exactly that
head: when the workflow's verified final head OID differs, record a `material-change` blocker
whose summary says the head to push is not the verified delivery head, before the push, and report
as its remedy the manual `{{SKILL:autopilot}} --plan-pr <N>` rerun, or the plan file without a pull
request, which needs no new approval;
`delivery-confirm` refuses any other pushed head with
`HEAD_NOT_VERIFIED`, and on a gated run delivery without this `continue` with `INVALID_STATE`.

### Concept run

When `run-check` returned `data.conceptRun`, make both gate calls with the same fields. The helper
then verifies the observer approval (`concept-run-rules`) instead of the person's and binds it to
concept run, package, plan and, at pre-delivery, commit:

- `continue` records `observerApproval`, which `run-check` returns; `intentApproval` stays null, and
  the appendix shows the `Observer approval:` line. It is never reported as a person's approval.
- The entry gate also compares the whole plan file, so any edit after the approval stops it.
- The pre-delivery gate follows `delivery-record` directly, on the verified handback head, without a
  delivery-base step, a rendered appendix or a `{{SKILL:pr}}` call. `package-result-record` needs its
  `continue` and refuses any other head with `HEAD_NOT_VERIFIED`.
- Before it fixes the head, the pre-delivery gate checks the decision record of the archived plan. Its
  error `DECISIONS_NOT_RECORDED` is no stop and records no blocker: `concept-run-rules` "Decision record"
  says how to repair it.
- A closed or missing concept run stops as `intent-not-approved` with `approvalBlocker: run-not-open`,
  never as `material-change`.
- Every run with `conceptRun` counts as gated: without a forge repository, a held implementation
  claim and an observer approval it renders no appendix and confirms no delivery.
- The source is a plan file, never an issue or a plan pull request, and hidden mode is refused.
- The remedy of a stop is no person's approval of the plan; `concept-run-rules` "Material change"
  says how the package goes on.

### Reporting

Report the entry gate's returned `line`. `sourceDetail: raw-timestamps` (Forgejo) still
counts as `approved`; name it as the weaker evidence. On a stop name the gate, the blocker kind,
`approvalState` and `approvalBlocker`, and the remedy: a maintainer approves the current view on
the plan pull request (an `approve-intent <digest> <commit>` comment with the current values,
posted by that person; this run never fills them in) or through an
interactive `{{SKILL:plan}}` or `{{SKILL:review}}` run on this machine, then reruns
`{{SKILL:autopilot}} --plan-pr <N>`, or the plan file without a pull request. After a
`material-change` stop that rerun is always manual: scheduled discovery skips the head until it
moves.
`approval-withdrawal-unverifiable` needs a fresh `approve-intent` after the edited comment, and
`forge-approval-unsupported` on Forgejo needs the confirming maintainer's own login as the runner.
