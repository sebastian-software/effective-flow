## Migration-only delivery

Use this fragment only from effective-flow flow-upgrade for its reviewed migration or re-stamp.
Use the publication, commit and merge contracts below for their applicable mechanics. Keep the
candidate as one commit, with the helper's exact file list and validated deletions. Honor the
existing delivery capabilities, checkout and hook guards. A blocked normal workflow grants no
permission to invoke it, change the gate, or widen the migration scope.

**Load on demand:** Read `shared/deliver-publication-preflight.md`, when selecting and preflighting the authorized PR writer or its publication path.

**Load on demand:** Read `shared/commit-lock-contract.md`, when preparing the single visible migration commit.

**Load on demand:** Read `shared/deliver-local-merge.md`, when delivering into the mapped local branch.

**Load on demand:** Read `shared/remote-helper-contract.md`, when reading or mutating the migration PR through the forge helper.

**Load on demand:** Read `shared/review-bot-state.md`, when interpreting configured reviewer state for the migration PR.

**Load on demand:** Read `shared/pr-merge-completion.md`, when issuing the terminal migration PR merge under this fragment's preconditions.

### Confirm and install

- **PR, local confirmation.** Obtain the top-level interactive `plan-approval receipt-write`
  for the reviewed view and exact digest, after `offer-check`. Verify the receipt before
  `write` with `confirmation: "receipt"`. The writer stamps its approval digest before committing.
- **PR, forge confirmation.** After the user's per-item choices and authorization to publish
  this candidate for review, use `write` with `confirmation: "publish-for-review"`. Create one
  migration commit and publish it for approval. Publish the summary and the hidden marker
  from `buildMigrationPrMarkerLine({recordPath, candidateDigest})` (returned as `marker` by
  `stage`, `write` and `record-verify`). Use that same marker
  for a locally confirmed PR. Keep private details and auto-close keywords out of the PR,
  since issue changes belong to post-activation reconciliation. A forge confirmation is a
  separate merge prerequisite on this route. After publishing, record `publication` with
  the verified PR number and exact head before waiting for approval. On restart, use the
  recovered PR and head from the ledger. If publication might have succeeded before that
  checkpoint, verify the existing PR by its repository, target, head and candidate marker
  before retrying. Read `pr-approval-evidence-read` and use
  `decideForgeEvidence` with the exact marker, approval digest and `migrationDigestAt(commit)`.
  The callback proves the record at the approving commit before recomputing its approval
  digest. Wait for an attributable approval. The reviewed commit is never rewritten to
  insert a confirmation.
- **Local merge.** Require and verify the interactive receipt as above. Write and commit a
  `local-merge` record with the receipt digest. Apply the local host policy from the local-merge
  contract. With the mapped local target branch checked out and clean, run the migration helper's
  `local-merge` with the five pins below, the plain local `sourceBranch`, and the selected
  `target` if it differs from the configured one. The operation reads the receipt again, requires
  the confirmed source commit and its recorded paths, and updates the target against the pinned
  old commit. It uses the guarded checkout and ref update from local delivery.
- **Hidden.** Require and verify the interactive receipt for the hidden activation artifact and
  obtain `receiptSnapshot`. Give the confirmed candidate and canonical view to `write`. The
  hidden writer verifies the receipt and captures the snapshot with `confirmation: "receipt"`. It
  takes the guarded lock, journals the updates and writes the private completion record last.
  On restart use `activation-resume` with the runtime root as `cwd` to replay the journal.
  Use `activation-verify` on the completion record. There is no tracked migration record,
  Git delivery or tracker mutation on this route.

### Verify and merge the visible candidate

1. For a PR, read it via `pr-read` and `pr-status-read` and observe `pr-checks-wait`. Apply the
   check, configured-reviewer and human-comment rules in `shared/merge-gate-delegated-run.md`
   to this head. Honor
   `mergeGate.requireAllChecks`, `mergeGate.bots` and their configured checks, and
   `delivery.mergeMethod`. Missing or pending evidence stays pending under the owning
   policies. Verify the approved digest on the candidate and keep the PR tied to its exact
   repository, marker, head and base.
2. Handle an actionable review finding by rebuilding the candidate and obtaining fresh
   confirmation of the resulting digest. Replace the single commit on the same branch only
   with a scoped `--force-with-lease` against the observed old tip and authority for that
   replacement. Opening a new PR is an option when it is safe to do so. Never merge the
   superseded candidate or delegate a fix through `iterate`.
3. Immediately before either visible merge, pin the current base and head and compute the
   prospective merge tree for the selected route. Use `record-verify` with staged base,
   current base, record commit, head, and prospective tree as full object IDs in `stagedBase`,
   `currentBase`, `recordCommit`, `head` and `mergeTree`. Require the
   `fresh` verdict. For a PR always supply `pullRequest` and require an approved decision
   and `mergeGuard`. The current forge base SHA must match `currentBase`. The helper checks
   the source's staging basis, the target history and the actual prospective merge tree.
   For a promotion to another branch, the target check starts at its last common commit
   with the staged base. A touch to the record or a listed path in either freshness range
   blocks even if reverted. On mismatch, unavailable evidence or merge conflict, stop for a
   rebuild or re-stamp. Reread pins after a wait or drift and repeat the check before merging.
4. For a PR, pass the returned `mergeGuard` fields `expectedHeadSha`, `expectedBaseRef` and
   `expectedBaseSha` to `pr-merge` with the configured method, under the existing mutation
   and capability contract. For local delivery, call `local-merge` as above and require
   `applied`. If it reports `mutationMayHaveSucceeded`, inspect the target and checkout before
   any further action. Re-fetch the PR target after merge and run `record-verify` there.
   For a local merge run `record-verify` on the local target. The proved target record is
   authoritative. For a PR, compare its marker with that record
   and run `decideForgeEvidence` again. A changed marker or a merge without attributable forge
   confirmation is reported without invalidating the target proof. With no proved target,
   leave activation and tracker work pending. Checkpoint each independently verified result
   through the migration ledger.

### Ledger evidence

Use the same run ID throughout the attempt. When it is unknown, `ledger-resume` with
`{cwd, runtimeRoot}` discovers the run in this checkout. Add `restamp: true` for a re-stamp.
After a lost publication response, `next: "publication"` and `publication` identify the existing
PR and exact head. Record that evidence under the returned run ID before waiting for approval.
Stop on ambiguous or stale publication evidence. Each `ledger-record` checkpoint has the
matching phase and evidence below. The helper rechecks evidence against the checkout, target
and forge.

Candidate and confirmation entries each have a 16 MiB file limit because they retain the full
stage input for replay. Other ledger files are capped at 128 KiB.

| Phase          | Evidence                                                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `inventory`    | `{cwd, tracker, inventoryDigest}` plus any selected delivery overrides and `restamp: true` on a re-stamp                                         |
| `candidate`    | `{stage}` with the exact replay input and `candidateDigest`                                                                                      |
| `publication`  | `{candidateDigest, commit, pullRequest}` for forge confirmation, before approval                                                                 |
| `confirmation` | `{stage}` for a receipt, or `{stage, pullRequest}` for forge approval                                                                            |
| `delivery`     | `{candidateDigest, commit, pullRequest}` for a PR, `{candidateDigest, commit}` for a local merge, or `{candidateDigest}` for hidden installation |
| `activation`   | `{candidateDigest}`                                                                                                                              |
| `tracker`      | `{candidateDigest, pullRequest}` with `null` when no PR approval is needed                                                                       |
