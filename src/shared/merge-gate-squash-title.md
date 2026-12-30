## Squash title repair

`{{SKILL:merge-gate}}` loads this fragment for a squash title that is not **valid** by its Phase 0
step 3. "At entry" runs in the caller or an inline run, "Late repair" from Phase 4 condition 9. A
derived title follows "Pull-request title" below; a title the user supplies only has to be valid.

Each call is exactly one such command, with `<skill-root>` and every JSON value spelled out literally: no shell variable, no pipe, no trailing command, no compound command, and every `'` inside the JSON, untrusted text included, spelled as `'\''`.

### Evidence

1. Take `headSha` and `baseRef` as `<base>` from a `pr-status-read`.
2. Rooted in `RUNTIME_STATE_ROOT`, run
   `git fetch --no-write-fetch-head origin +refs/heads/<base>:refs/remotes/origin/<base>`,
   `git fetch --no-write-fetch-head --refmap= origin refs/pull/<N>/head`,
   `git cat-file -e <headSha>^{commit}` and `git rev-parse --is-shallow-repository`. A failed command
   or a shallow repository means no title is derived.
3. For a draft, apply step 3 of the loaded "Draft ready for review" with this `headSha` as
   `VERIFIED_HEAD_SHA`. An excluded draft or a failed call ends only this title step, without a
   caller limit; condition 9 decides later.
4. Read `git log --format=%H%n%B%x00 origin/<base>..<headSha>` and
   `git diff --stat origin/<base>...<headSha>`, and derive the title with its reason. The title of a
   Gitea draft is derived without the draft prefix.

```lazy-include
merge-gate-draft-ready
when: "Evidence" step 3 classifies a draft
```

```lazy-include
requirement-deltas
when: hidden mode is active, before the publication check below
```

**Hidden mode.** Run `pending-publication-check` per "Hidden delivery" on `texts.title`, with
`delivery` holding `route: "pr"`, `branch` from the `head` of this run's `pr-read`, `target` the
`baseRef` and `head` the `headSha`. Check a derived title before it is shown or written, and rephrase
it once from public evidence, only after `publication-private`. Check a supplied title before the
write and never rephrase it. `delivery-replaced` takes its local handback; a second
`publication-private` and every other error are a failed repair.

### At entry

**Ask in a gated run,** before the completion question:

- Without `pullRequestTitleUpdate` in the probe, name the invalid and the proposed title and ask
  nothing: a failed repair.
- Without a derived title, say why and ask the user to supply one or to continue without renaming.
  Continuing, or no answer, is a failed repair.
- Otherwise pose the question below. For an ambiguous type, propose the best supported one and name
  the ambiguity in the reason. `Keep the title`, or no answer, sets the `no-merge` caller limit.

Use a title the user supplies instead when it is valid. Otherwise say so and ask once more; a second
invalid one is a failed repair.

```ask
when: the run is gated, the probe states `pullRequestTitleUpdate`, and a title was derived for an invalid squash title at entry
header: Squash title
question: The pull-request title "<current title>" is no valid squash commit subject. Rename it to "<new title>" (<reason>)? You can also supply another title.
options:
  - label: Rename and continue
    description: Set exactly this title once this run may merge; without permission to merge the title stays unchanged
  - label: Keep the title
    description: Leave the title unchanged; the run still repairs checks and processes review notes, but does not merge
```

A **non-interactive** run asks nothing and writes the derived title.

**Write** only once the mode is `merge`, before the dispatch; after `No merge` the title stays
unchanged. Inspect the dry run of
`node <skill-root>/scripts/remote-tracker.mjs pr-update-title <<< '{"cwd":"<RUNTIME_STATE_ROOT>","number":<N>,"omitBody":true,"payload":{"title":"<new title>","expectedTitle":"<judged title>"}}'`,
then repeat it with `--apply`. `<judged title>` is the title as the forge returned it, a draft prefix
included. For a Gitea draft add `"keepDraft":true` to `payload`, in hidden mode top-level
`"visibility":"hidden"`.

**Failures,** in this order:

- **Draft lost.** Where `details.draft` is `false` after the edit of a Gitea draft, or the read below
  states `draft: false` for it, report that and end the run.
- **`STALE_WRITE`.** Read the title again. A valid one is kept and the run continues. Otherwise
  repeat this entry repair once with the new title; a gated run asks again. A second `STALE_WRITE` is
  a failed repair.
- **`titleEdited: true` or `mutationMayHaveSucceeded: true`.** Never repeat the write. Make one
  `pr-status-read` and continue where its title is valid and a draft still states `draft: true`;
  otherwise it is a failed repair.
- **Failed repair,** also for a missing `pullRequestTitleUpdate`, no usable title and every other
  error: name the cause and any proposed title and continue in the resolved mode without a caller
  limit. Condition 9 decides.

### Late repair

Record the attempt in the wisdom file first. Collect "Evidence" from this batch's status read and
fetches, derive the title and write it once as above, without a question. Where the `--apply` call was
not made, because no title was derived, `pullRequestTitleUpdate` is missing, or the hidden-mode check
or the dry run refused, condition 9 blocks and names the cause. After that call, whatever its result,
`STALE_WRITE` and a failed precondition read included, start a new Phase 4 batch, which alone decides;
"Failures" does not apply.

### Report

One line with the old title, the new title and the reason, or with the cause and any proposed title
where the title stayed. A dispatching caller adds it beside the relayed report; an inline run, and
every late repair, reports it in Phase 6. Never write it onto the pull request's discussion.

```include
pull-request-title
```
