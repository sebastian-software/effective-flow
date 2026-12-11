## Autopilot intent gates

A plan is implemented only while a person's intent approval verifies (`shared/plan-approval.md`,
"Decision"). The deep plan review ran before the plan was offered for approval, and its result is
never intent approval. This run never calls `receipt-write` (the helper refuses it with
`RECEIPT_WRITE_FORBIDDEN`), never prints an `approve-intent` line and reads no text as approval.
Only the helper decides; never compute a digest or a state by hand.

### Verify call

Each gate makes one literal `plan-approval.mjs verify` call with `kind: "plan"`,
`artifactDir: <plan.dir>` and `runtimeRoot: <RUNTIME_STATE_ROOT>`, plus:

- **Entry:** `cwd` the checkout that holds the plan (Phase 3 step 1), `file` the plan path, and on
  a plan pull-request source `pullRequest: <N>`.
- **Pre-delivery:** `cwd: <RUNTIME_STATE_ROOT>`, `file` the archive path the handback reported,
  else the plan path, `commit` the delivery head OID, and `pullRequest` as at entry. With `commit`
  the helper reads the view from `<commit>:<file>`, never a working tree, so a withdrawn delivery
  worktree does not matter.

In hidden mode add `hiddenMode: true` and pass neither `commit` nor `pullRequest`; the deferred
archival leaves the plan in the main checkout, so both gates read it there with
`cwd: <RUNTIME_STATE_ROOT>`. Pass the returned `data` object unchanged as `decision` to the
literal `autopilot.mjs intent-gate` call; the helper checks that its `kind`, `repository`,
`artifactId` and, at pre-delivery, `commit` belong to this plan and delivery head. A failed `verify`
(nonzero exit, `ok: false`, `COMMIT_NOT_FOUND`, `NOT_FOUND`) is never retried without the forge:
pass `{state: "blocked", digest: <the entry digest at pre-delivery, else null>, source: null, blocker: "verify-failed"}`,
the one decision this run composes, because it can only stop. A forge read failure already arrives
as `blocked`. A failed `intent-gate` call (nonzero exit or `ok: false`) is a stop as well: record
an `intent-not-approved` blocker with `blocker-record`, its summary naming the error code, and
take the gate stop, so nothing reaches the forge.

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
2. Run `verify` and make the `intent-gate` call with `{cwd, runId, gate: "entry", decision}`, plus
   `headOid: <fetched head OID>` on a plan pull-request source.

`continue` records the approved digest, its source and the creation OID; `run-check` returns them
as `intentApproval`, and the appendix shows the `Intent approval:` line. `stop` is a gate stop.

### Pre-delivery gate

After pre-delivery step 4 returned `rendered`, before the routed workflow's `{{SKILL:pr}}` call:

1. On a plan pull-request source, fetch `<head-branch>` again and pass its OID as `headOid`; a head
   that differs from the recorded creation OID stops as `moved-head`, never re-verified in place.
2. Take the **delivery head OID**, the delivery branch tip after pre-delivery step 1: the merge
   commit after a `resolved` delivery-base merge, else the verified handback head. Never verify
   the handback commit alone; step 1 can merge a base edit of the approval view.
3. Run `verify` and make the `intent-gate` call with `{cwd, runId, gate: "pre-delivery", decision}`,
   plus `headOid` as in step 1 and, outside hidden mode, `deliveryHeadOid: <delivery head OID>`,
   which the helper requires on a forge repository and binds to the decision's `commit`; a decision
   for another commit, repository or plan stops as `intent-not-approved` with `approvalBlocker`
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

### Reporting

Report the entry decision's `Intent approval:` line. `sourceDetail: raw-timestamps` (Forgejo) still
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
