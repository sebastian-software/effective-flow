## Plan offer checkpoint

**Load on demand:** Read `shared/plan-overlap.md`, when the plan offer needs its first or refreshed advisory.

For a plan, set `trackOffer: true` on each `view`; retain the returned `offerCheckpoint` only in
session. Beside `viewText` show the advisory from `plan-overlap` at site `approval`, pinned to the
successful pre-offer delta check's OID when present. Compare displayed matches by file, source
identity, shared IDs and capability keys, disregarding head OIDs and display order. Track asked
digest and match-set pairs for the entire offer. Advisory data stays outside the approval digest,
receipt, publication and verification.

After an affirmative response, refresh the advisory before running the final `view` with its
delta precheck. Also refresh and check before offering a forge hint after `Not now`. Start the
refresh at the last successful delta OID when present, otherwise ask the inventory for the live
target. A failed view or delta check ends the offer without a receipt or forge hint. If the digest
changed, display a fresh eligible view and ask for approval of that digest. If the digest is the
same but the view's `bytesHash`, `baseBranch` or `resolvedBase` changed, end the offer and tell
the person to rerun `review <plan>`. Compare the advisory's `subjectBytesHash` with that view's
`bytesHash` before using its matches, including at the first display. An independent advisory
failure is limited coverage. A successful delta precheck at a different OID than the advisory
requires a repeat of the advisory then final view at that OID. Allow one such repeat across the
whole offer, including after reconfirmation. Further movement ends the offer with the same retry
instruction, even when the retry's inventory was unavailable. An independently unavailable advisory reports its limitations and leaves a
successful delta check authoritative.

If refreshed matches contain any new displayed overlap, show the update before recording the
decision. Explicitly ask again about the pending decision with the same digest, even if the
approval view stayed identical. For a hint after `Not now`, obtain confirmation of the displayed
update before showing the hint. After reconfirmation repeat the final sequence. If a further new
overlap appears for that pending decision, end the offer and tell the person to rerun
`review <plan>`. Never repeat a prompt for an already asked digest and displayed match set.

Pass the current `configuredBase` to each `view` and attach it and the final `offerCheckpoint`
to `receipt-write`. Also pass
`advisoryTarget: { remote, base, oid }` when the advisory pinned a remote branch. A refusal stops
the plan offer and suppresses the forge hint for that invocation. Immediately before printing the
hint, after checking whole-file equality with the PR commit, run `plan-approval.mjs offer-check`
with the same final checkpoint, digest (as `confirmedDigest`), artifact keys and target inputs.
Print the hint only when it returns `current: true`. On `OFFER_STALE`, report its reason and tell
the person to rerun `review <plan>`. A changed intent may be offered again only through a fresh
eligible view. Concept approval keeps its existing offer steps.
