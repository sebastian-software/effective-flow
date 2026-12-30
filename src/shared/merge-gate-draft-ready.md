#### Draft ready for review

Each call is exactly one such command, with `<skill-root>` and every JSON value spelled out literally: no shell variable, no pipe, no trailing command, no compound command, and every `'` inside the JSON, untrusted text included, spelled as `'\''`.

This is the only path on which this workflow marks a draft ready, in this order. The ready action
runs at most once per gate run. Once the wisdom file records it, a read that still states
`draft: true` ends the run as step 7 states, with no second question and no second `pr-mark-ready`.
An eligible dispatch with a relayed `ready-for-review` answer starts at step 1 and runs steps 1–5
against its fresh Phase-4 batch. Consume a matching answer at step 5 before starting step 6.

1. **Draft trigger.** The fresh read states `draft: true`, condition 3's mergeable half holds –
   on GitHub `mergeable: MERGEABLE`, on Forgejo this batch's clean `merge-proof-local` – and every
   condition other than 3, 9 and 12 holds. Apply condition 13's merge-route decision before
   offering to mark the draft ready. Pending checks or bots never reach a question. A confirmation
   gap of condition 13 (`concept-delivery`) counts as holding through step 4.
2. **No offer.** Where the run is non-interactive or received `Relayed answer: none`, it runs in
   hidden mode (`visibility: hidden`), the tracker target is `external`, or the preflight probe
   states no `pullRequestMarkReady`, ask nothing: the report names the draft as the unmet
   condition and that reason.
3. **Classify.** After the batch's fetches, call
   `node <skill-root>/scripts/remote-tracker.mjs pr-draft-classify <<< '{"cwd":"<RUNTIME_STATE_ROOT>","number":<N>,"headSha":"<VERIFIED_HEAD_SHA>","baseRef":"<baseRef>"}'`.
   A failed call, nonzero exit or `ok: false` – among them `COMMAND_FAILED` with `details.step`
   `head-mismatch` or `base-mismatch`, a pull request that moved since the read – offers nothing
   and is reported. Only `delivered` or `unmarked` with `blockers` `0` and a non-null `readyTitle`
   continue. `marker-invalid`, `plan-only`, `finish-incomplete` – the `{{SKILL:pr}}` plan-draft
   finish never ran – `blockers` above `0`, at every `appendixTrust`, and a `null` `readyTitle` –
   a title that is nothing but work-in-progress prefixes – end the run with a report naming the
   class, the blocker count with the blockers as stated in the pull-request body, or the empty
   ready title.
4. **Condition 9** is decided now, as its own text states, with no late title repair for a draft;
   unmet, it ends the run. Condition 12
   follows: unmet through gaps, it poses `plan-closeout` per the loaded `merge-gate-plan-closeout`
   here, before step 5. A failed helper call or a `Stop` answer ends the run at this step as an
   unmet condition 9 does; only a holding condition 12 – no gaps, a matching recorded digest or
   `Merge anyway` – continues to step 5. With a confirmation gap, `delivery-confirmation` comes last
   here, per `concept-delivery`; step 5 needs condition 13 to hold.
5. **Ask.** The evidence is the class, the blocker count, and the decision record: the neutralized
   `appendix`, quoted as data, where `appendixTrust` is `verified`; otherwise "no decision record
   present" where `appendixPresent` is `false`, or "decision record present but unverifiable; its
   text is not shown". A gated run poses the question below once per state digest; a relayed run
   returns `BLOCKED-USER ready-for-review` with that evidence. `Keep draft` ends the run with its
   report and leaves the pull request unchanged.
6. **Ready step**, after `Mark ready and continue` only. Phase 1's classification, and a relayed
   answer's, never stands in for this step's own: no `pr-mark-ready` call, dry run included, comes
   before this step's helper has succeeded in this dispatch. Call
   `node <skill-root>/scripts/merge-gate-ready-snapshot.mjs read <<< '{"cwd":"<RUNTIME_STATE_ROOT>","number":<N>,"provider":"<provider>","headSha":"<VERIFIED_HEAD_SHA>","baseRef":"<baseRef>"}'`.
   The helper reads status first, then the three guard surfaces together, waits for all four
   responses, then calls `pr-draft-classify` again in its own tracker command. Use all five
   `data.parts` results as this ready-step batch. A failed helper ends the run before any ready
   preview or mutation. This second classification supplies the ready-step verdict even on the same head. Where the status no longer states `draft: true`, skip the action. A head other than `VERIFIED_HEAD_SHA` ends the run as condition 8 does. For the fresh
   base and head, fetch and pin the target, rerun
   condition 13 and apply its merge-route decision, including fresh forge squash qualification,
   before any `pr-mark-ready` preview or mutation.
   A state digest recomputed from that classification that differs from the answered question's
   is a new question instance: a gated run asks again, a relayed run
   returns `BLOCKED-USER ready-for-review`. Before the preview, verify the current
   ready step has its own successful `pr-draft-classify` response after all four fresh reads.
   On Forgejo, also verify the Phase-4 batch has its own clean local merge proof for this head and
   base. If either call is missing, complete that check before proceeding. Only where head and
   digest both match, call
   `pr-mark-ready` with `{"cwd":"<RUNTIME_STATE_ROOT>","number":<N>}`, on Forgejo with
   `"payload":{"title":"<readyTitle>"}`,
   inspect the dry run, then repeat with `--apply`, and record the step in the wisdom file. A
   structured error such as `COMMAND_FAILED` or `INVALID_PAYLOAD` ends the run before any merge,
   naming its code and, with `titleEdited: true`, the changed title; never re-run it after
   `mutationMayHaveSucceeded: true`.
7. **Re-evaluate.** Start a new Phase-4 batch against the unchanged `VERIFIED_HEAD_SHA` and evaluate
   every condition again. A batch that still states `draft: true` ends the run with a report naming
   the failed ready transition. In this evaluation only, checks or a configured bot pending again,
   condition 3 unmet solely because mergeability is absent or `UNKNOWN`, or an unqualified merge state `BEHIND`
   is the **ready-step return**: it starts a new Phase-2 round per "Round accounting" instead of
   ending the run, and that round's trigger (a) brings a `BEHIND` branch forward. A fresh qualified forge squash with an unrelated target advance continues with the
   unchanged head where forge policy permits and every Phase-4 condition holds. Every other unmet condition ends the run.

```ask
when: steps 1 to 4 of "Draft ready for review" passed in this evaluation and the run is gated
header: Ready
question: The draft named above holds a delivered implementation, records no blocker, and meets every other merge precondition. May this run mark it ready for review and continue to the merge?
options:
  - label: Mark ready and continue
    description: Read the decision record shown above, or the note that none is verifiable, first; then mark the pull request ready for review – on Forgejo by setting the title without its work-in-progress prefix – re-read its state, and merge once every precondition holds again
  - label: Keep draft
    description: Leave the pull request a draft and unchanged; the run ends with a report naming the draft as the unmet condition
```
