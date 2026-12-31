# Human intent approval

**Status:** Active

## Context

The agent plan review ends in `**Result:** Approved`, a verdict the review agent writes into the
plan. A person's approval of what a plan intends to change is a different decision: it must stay
short enough to confirm in one look, it must be checkable on a machine other than the one that
confirmed it, and it must survive technical edits that do not change the intent. Work package 1 of
[Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md)
adds it. Any record of it written into the plan would let an agent forge it, and the forge
identity an unattended runner holds is often the maintainer's own credential, which an agent can
use to post text that looks like a confirmation.

## Decision

**A person's approval is a separate state, bound to the approval view and independent of the agent
review result.** `**Result:** Approved` never counts as a person's approval, and an approval never
changes the review result. The approval is never written into the tracked plan. `plan` and
`review <plan>` print one line, `Intent approval: <state> (<source>, <digest prefix>)`, derived from
the verifier's decision; no plan heading or field repeats it.

**The approval view and its digest.** A plan leads with an `## Approval view` of at most 40 lines,
delta summaries included. A longer view blocks the offer with `approval-view-over-budget`; the plan
is narrowed or split, and the full delta stays inspectable. The digest covers one canonical,
versioned serialization of the view and an opaque, versioned normative payload, which is
explicitly empty before work package 8 extends it with scenarios and preconditions. Before hashing,
the serialization normalizes every spelling the repository formatter chooses between without a
change of meaning: line endings, trailing whitespace, rewrapped lines, whitespace runs outside code
spans, table padding and outer pipes, bullet markers, ordered renumbering after the start number,
underscore and asterisk emphasis outside code spans and URLs, thematic breaks, link destination
padding and title quotes, and fence delimiters. What the formatter keeps, such as hard breaks, list
start numbers and code-span spacing, stays meaning. Formatting an unchanged view keeps its digest. Edits outside the view and the payload never change it; a changed view needs a new
approval.

**One decision for every consumer.** `plan-approval.mjs` (operations `view`, `receipt-write`,
`verify`) returns `{ state, kind, repository, artifactId, digest, source, sourceDetail?, blocker? }`
with `state` one of `approved`, `absent`, `stale` (valid evidence for an earlier view), `invalid`
and `blocked`, and `source` one of `receipt`, `native-review` and `approval-comment`, or null when
no single evidence item decides. `sourceDetail` names
weaker evidence, today only Forgejo's `raw-timestamps`. The helper takes
`kind: plan | concept`. Callers verify the underlying evidence; the printed line, agent text and
user-visible approval wording decide nothing. A forge read failure is `blocked` and never falls
back to another machine's receipt, and in hidden mode, which has no pull request, only the receipt
is admitted.

**Two evidence routes.**

- **Local receipt.** Only an interactive run of the top-level session writes it, after an `ask`
  confirmation naming the digest. Any other call fails with `RECEIPT_WRITE_FORBIDDEN`
  (`reason: receipt-write-forbidden`). The receipt
  lives in trusted runtime state and holds only kind, repository, artifact ID, digest,
  serialization version, time and source; it holds no forge token, environment or profile data.
  Deleting it revokes the approval. With a pull request the forge is read as well: a withdrawal of
  the current digest that is not older than the receipt, by a human with write permission on GitHub
  or by the runner's own login on Forgejo, revokes the receipt; one whose author class or
  permission cannot be read blocks it. A forge read failure, and a pull request that is not
  verifiably this plan's (another plan, another repository, an untrusted author, or an author whose
  permission cannot be read), block or invalidate it rather than letting the receipt stand in for
  an unread forge.
- **Forge confirmation on the plan pull request.** A comment whose whole body is
  `approve-intent <64-hex digest> <commit>` confirms, `withdraw-intent <digest>` withdraws, and a
  later withdrawal by the same author revokes. An edit can remove a withdrawal, so a later comment
  of the approval author that was edited or states no edit evidence blocks the approval
  (`approval-withdrawal-unverifiable`), and Effective Flow's own write path refuses to update a
  comment that carries the syntax. The commit must belong to the verified pull
  request and carry the plan with that digest; a commit gone after a force push is `invalid`. The
  read operation `pr-approval-evidence-read` supplies the evidence.
  - **GitHub:** a GraphQL read carries `lastEditedAt`, `includesCreatedEdit` and the author type.
    The approver is a human account with current write permission, and the comment is unedited. An
    approving native review of the commit is admitted likewise.
  - **Forgejo:** its reads show neither edit history nor another user's write permission. The only
    admitted evidence is a self-confirmation comment by the runner's own proven login whose raw
    record shows `updated_at` equal to `created_at`. The decision names this weaker evidence in its
    source detail (`raw-timestamps`). A comment by any other author, and any native review, return
    `forge-approval-unsupported`.
  - Absent author or edit evidence is rejected, never inferred from a creation timestamp.

**Agent-posted approvals are blocked at the write path.** Every remote-tracker write operation
rejects outgoing text that carries the approval or withdrawal syntax, reusing the outbound text
check, and the verifier never admits a comment written through Effective Flow's write path. A run
never asks an agent to post the syntax or offers to post it for the person.

**Concept approval.** A concept leads with the same `## Approval view` (German `## Freigabeansicht`)
under the 40-line budget, and the digest covers only that view. `concept` Phase 6 and the concept
branch of `review <concept>` offer the confirmation in an interactive top-level run; `concept-review`
never does. A concept is confirmed through the local receipt only: there is no concept pull request
marker and no forge evidence, and `verify` refuses `pullRequest` for a concept (`INVALID_INPUT`). It
always binds the local repository ID, the digest of the Git common directory, also when a remote
exists, so a repository without `origin` can approve and a later remote keeps the receipt; another
machine sees `absent`. The approval is independent of the agent's `Elaborated` status and of
`**Result:**`: the offer runs whenever the view is `ready`, a changed view makes the approval
`stale`, and a consumer checks `Elaborated` itself. A legacy concept without the section stays valid
but cannot be approved until `concept-review` adds it. Package 10 (foundation) reads the decision
through `verify` with `kind: "concept"` and admits only `approved`.

### Amendment 2026-12-27: run approval and observer approval

An unattended concept run
([concept](../concept/2026-12-27-unattended-concept-delivery-with-autopilot.md)) implements the work
packages of one approved concept file. It adds two records beside the intent approval.
[`concept-run-rules`](../../src/shared/concept-run-rules.md) is the only full statement of the run
rules.

- **Run approval.** `plan-approval.mjs` gains the kind `run-concept`, a person's approval of a whole
  concept file, work packages included, bound to its raw bytes. It is a local receipt with the same
  guard as every receipt. This narrows two sentences above: "The helper takes
  `kind: plan | concept`", and the formatting rule of the view digest, because a formatter run over
  the file voids a run approval. The concept approval still covers only the view, and neither
  approval satisfies the other.
- **Observer approval.** `concept-run-approval.mjs` records that the observer, the session that
  leads the run, approved one package's plan under its own name. It lives in the run's directory,
  never among the receipts, and is never reported or accepted as a person's approval. In a concept
  run it takes the person's place at autopilot's entry and pre-delivery gates. This narrows
  "Package 2 calls `verify` at autopilot's entry and before delivery and continues only on
  `approved`". "No unattended run writes a receipt" stays true, since an observer approval is no
  receipt.
- **The question for the run approval.** `concept` and `review <concept>` offer it, after the concept
  file is formatted, as a third answer in their existing question: approve the view; approve the view
  and the whole file for an unattended run; or not now. The third answer writes the concept receipt
  and then the run approval. It is offered only when both views are `ready` and never in hidden mode.
  An unattended run never writes it.

### Amendment 2026-12-28: final confirmation of a concept run

In a concept run several plans of one pull request may change recorded requirements. A person accepts
them with one **final confirmation**: one approval of all these plans at one exact pull request head,
bound also to the pull request, its target, the delivery order and each plan's view digest.
[`concept-delivery`](../../src/shared/concept-delivery.md) is the only full statement of its rules.

- **A person's approval, not a receipt.** `concept-delivery.mjs` writes it into the run's directory
  only for a top-level interactive call and only after the person's `Confirm`; the guard is
  cooperative, like the receipt guard. It writes no receipt, and an ordinary receipt never replaces
  it. It counts for this pull request only, and any later commit needs a new one. This narrows
  "**Two evidence routes.**": at the squash merge of such a pull request neither route is accepted.
  It also narrows "**A person's approval is a separate state, bound to the approval view**": this
  approval is bound to the pull request's head as well, so a change outside the views voids it.
- **An observer approval never replaces it.** An observer approval permits a push to the run's pull
  request and never a merge
  ([merge decision](merging-requirement-deltas-in-the-delivery-branch.md)).

### Amendment 2026-12-30: a person approves a follow-up plan

A person may change a decision of a delivered package that affects a recorded requirement. `iterate`
then writes a short follow-up plan with the changed requirement.

- **The person's receipt is the evidence.** The observer cannot approve after its run is closed, and
  the change is not its work. The ordinary local receipt for the plan's digest is the only approval
  that admits such a plan; the offer runs in an interactive top-level `iterate` on the machine of the
  run, before any code is written. This extends the offer sites named above. Package plans still need
  the observer approval, and neither record replaces the other.
- **The delivery order only selects the rule.** Its entry names the changed decision in the optional
  field `revises`. The field proves nothing.
- **Withdrawals are read for a commit that is not pushed yet.** The publication check reads the
  withdrawal comments of the recorded pull request itself and requires only that its head is contained
  in the candidate. The read of the final confirmation requires an equal head, and `verify` refuses a
  pull request without a plan marker, so neither fits. A withdrawal or an unreadable forge refuses the
  push. This does not add a forge route for the approval itself: a follow-up plan has no plan pull
  request.
- **The final confirmation stays required.** At the merge it shows such a plan with the person's
  approval and the decision ID, in place of a missing observer approval.

### Amendment 2026-12-31: one session plans and approves

In a local concept run, led by a native Claude Code or Codex session without threads, the observer
plans each package itself and then records the observer approval of that plan. This narrows the
observer approval above, which on T3 Code comes from a session other than the planning thread.

The separation that remains is the reviewer: a separate read-only reviewer compares the plan with the
concept, and only its verdict, never the session's own judgment, permits the approval. Planning in a
sub-agent to keep two sessions apart was rejected ([hosts](automation-tool-category.md#amendment-2026-12-31-hosts-of-a-concept-run)).
The observer approval stays what it was: no person's approval, no receipt, and no permission to merge.
The residual risk is that the approving session wrote the plan it approves.

## Consequences

- **Documented limit.** An agent that calls a forge CLI directly with the maintainer's credential
  bypasses the write-path block and can post an authenticated, unedited confirmation that every
  check accepts. The protection covers Effective Flow's own write path only; the `plan-approval`
  fragment states the limit.
- **Cooperative receipt guard.** The receipt-write guard reads the run state and invocation the
  caller supplies. It keeps a cooperating workflow from writing a receipt outside an interactive
  top-level run; it is no security boundary, because any process that can run the helper can state
  both values, just as it can call a forge CLI directly.
- **Weaker Forgejo evidence.** Forgejo confirmation proves less than GitHub's, and only the
  solo maintainer's own confirmation verifies there.
- **Outsider bound on GitHub.** Anyone who can comment on the pull request can post approval
  commands naming its commits; past twenty distinct such authors the evidence read stops at its
  permission bound and the decision is `blocked` (`forge-evidence-bound-exceeded`). This denies
  verification, never grants it, and the local receipt and a later run remain.
- **Interface for later packages.** Packages 2, 3, 4 and 8 build on the decision shape. Package 2
  calls `verify` at autopilot's entry and before delivery and continues only on `approved`; its
  pre-delivery call passes the optional `commit` input, which reads the view from
  `<commit>:<file>` and is refused in hidden mode. No unattended run writes a receipt. `stale`
  maps to a voided approval in package 4, and the empty `preOffer` check list is where package 8
  adds its delta-precondition check. Package 8 extends the canonical payload through the same
  serializer and updates the golden vectors before it ships.
- **Cost.** The view is a second statement of intent that the deep plan review keeps in agreement
  with the body; a gap is an Important finding. The rules load lazily from
  `src/shared/plan-approval.md` in `plan` Phase 7 and the plan-file branch of `review`, so the
  eager core of neither tool grows beyond its `contextBudget` headroom.
