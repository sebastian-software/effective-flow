# Issue 992: read every reference in a pr-issue-references list

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)
**Issue:** #992

## Requirement

The remote-tracker operation `pr-issue-references` takes exactly one reference after each
`Refs`, `References` or closing keyword. In a pull request body line such as `Refs #1, #2, #3`
only `#1` becomes an item; `#2` and `#3` appear nowhere in the result (not in `items`, `ignored` or
`truncated`). The merge gate's receipt-less issue observation therefore misses those issues
without any signal. The same silent drop happens for `Closes #1, #2`.

The fix makes every reference of a same-line list visible in the result:

- After `Refs` / `References`, further references separated by a comma, `and` or `, and` become
  `refs` items from `pr-body`, in order of appearance.
- After a closing keyword, only the keyword-led reference is a closing reference; each further list
  entry becomes a `refs` item from `pr-body`. This matches GitHub's native semantics (the keyword
  must precede every reference it closes) and the repository's own
  `.github/scripts/close-develop-issues.mjs`, which closes only keyword-led references. Decided by
  the user in this planning run.
- The continuation scan after closing keywords runs on every forge path, including a GitHub pull
  request against the default branch whose closing references come from native links, so no list
  entry is dropped silently there either. Decided by the user in this planning run.
- Prose after a reference ends the list and adds nothing.

Cross-repository handling, negation, the five-item bound with `truncated`, and the digest keep
their current behaviour. The classification is Bugfix: the operation's documented intent ("the
same-repository issues a pull request references") is violated for lists; no new capability is
added.

## Outcome checkpoint

**Primary source:** sebastian-software/effective-flow #992 (open, label `bug`), planned at base
`origin/develop` 88e741c6.
**Original outcome:** Every reference in a same-line list after `Refs`/`References` or a closing
keyword is visible in the `pr-issue-references` result; existing cross-repository, negation, bound
and digest rules stay intact; tests cover each case.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Extend the body scan in `src/scripts/remote-tracker-core.mjs` with a
same-line list continuation, plus unit tests and contract prose updates.
**Continuation decision:** None.

## Architecture decisions

- **Continuation lives in the existing body scan.** `bodyReferences` (near `PR_REFERENCE_TAIL`,
  `PR_REFERENCE_CLOSING`, `PR_REFERENCE_REFS` in `src/scripts/remote-tracker-core.mjs`) keeps
  `matchAll` over keyword matches; after each keyword-led token it consumes list continuations
  anchored directly at the end of the previous token (a sticky match from the previous token's end).
  No second parser and no change to `PR_REFERENCE_TAIL` itself, so the keyword grammar, negation
  window and token classification (`referenceToken`) stay shared.
- **List separator grammar.** A continuation is, on the same line, one of: optional spaces/tabs,
  a comma, optional spaces/tabs and an optional `and` followed by spaces/tabs; or spaces/tabs, `and`,
  spaces/tabs. `and` is case-insensitive. Newlines never continue a list. The token after the
  separator uses the same character class as `PR_REFERENCE_TAIL`'s capture.
- **What ends a list.** The list ends where no separator matches directly after the previous token
  (`Refs #1 for context`), or at the first separator-plus-token that is not a reference:
  `referenceToken` returns `null` (`, see`, `, refs`, `and it`, a bare number). A
  keyword-led or continuation token whose raw form carried trailing sentence punctuation
  (`.`, `!`, `?`, `:`, which `referenceToken` strips) also ends the list after that token, so a
  sentence end never chains into the next sentence. A cross-repository entry does not end the list:
  it is `ignored` as `cross-repository` and scanning continues.
- **Which leads start a list.** Today's loop skips to the next keyword match as soon as the lead is
  `null`, cross-repository or negated. The continuation step moves ahead of those early exits for
  the cross-repository and negated cases: a cross-repository or negated lead still starts a list
  (`Refs other/repo#1, #2` yields `#2`). A `null` lead (a bare number such as `Closes 7, #8`, or
  prose) starts no list, consistent with "a bare number is none".
- **Narrowed "no silent drop".** The issue asks that no reference in a list after a closing keyword
  be dropped invisibly. This plan defines a list by the grammar above: nothing after a list-ending
  token (a bare number, prose, a semicolon, a line break, sentence punctuation) is a list entry, so
  `#3` in `Closes #1, 2, #3` and `#2` in `Closes #1; #2` stay unreported by design.
- **Relationship of continuations.** After `Refs`/`References`: `refs`. After a closing keyword:
  the lead stays `closes` (body-scan path) and every continuation is `refs`, source `pr-body`.
- **Negation is inherited.** If the closing keyword is negated (`does not close #1, #2`), the lead
  is `ignored` as `negated` (unchanged) and each same-repository continuation is `ignored` as
  `negated` too, because the negation governs the whole phrase. A cross-repository continuation
  there stays `cross-repository`.
- **Native-link path.** When `closingSource` is `forge-link`, the closing keyword scan still runs
  on the body, but only to collect continuation entries (as `refs`, `pr-body`, with inherited
  negation); keyword-led tokens are not turned into items there, since native links remain the
  closing source. Their cross-repository or negated keyword-led tokens are not newly reported either,
  so the native path's existing `ignored` set changes only by continuation entries. Known
  consequences, accepted and tested: when GitHub links no lead (`Fixes #99, #100` where `#99` has no
  native link, the existing case at `test/remote-tracker.test.mjs` "default-branch base uses GitHub
  closing links"), `#100` becomes a `refs` item while `#99` stays absent; a negated phrase
  `does not close #1, #2` yields whatever GitHub linked for `#1` plus `#2` as `ignored`/`negated`;
  and a cross-repository continuation that GitHub also linked appears in `ignored` twice, once from
  `forge-link` and once from `pr-body`.
- **Order of `ignored`.** Entries keep today's order: forge-link cross-repository entries (native
  path only), then the closing scan in text order (leads and their continuations), then the `Refs`
  scan in text order.
- **Ordering and dedup stay as they are.** `found` keeps its order: closing items, then the `refs`
  group, then archived-plan headers. Within the `refs` group, `Refs`-keyword items and closing-list
  continuations are ordered by their position in the scan text. First sighting wins, and precedence
  follows the group order, not text position: a `closes` item beats any `refs` item for the same
  issue, wherever it stands in the body. The five-item bound, `truncated` and
  `prIssueReferencesDigest` are untouched; list entries beyond five land in `truncated` through the
  existing path. Because lists fill the bound faster and plan headers come last, a body such as
  `Refs #1, #2, #3, #4, #5` now pushes an archived plan's `**Issue:**` item into `truncated`, which
  the merge gate reports as not observed; closing items are never pushed out. This is accepted
  behaviour of the unchanged bound and gets a test.
- **Linear-time scanning.** The continuation pattern is anchored at the previous token's end and
  each match consumes a non-empty token, so a list is scanned in linear time over untrusted body
  text, with no backtracking across entries. A test with a long space/tab run before a comma or
  `and` and a long list guards this, next to the existing bounded-tail negation test.
- **No new result field or `ignored` reason.** Continuations are ordinary items or existing
  `ignored` reasons, so `merge-gate-issue-references.md` needs no behavioural change.

## Affected files

| File                                      | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/remote-tracker-core.mjs`     | Add the continuation regex and list consumption in `bodyReferences`; carry a position for ordering within the `refs` group; add the continuation-only pass for the native-link path in `executePrIssueReferences`; update the `pr-issue-references` header comment (grammar bullets, "a reference is … after a keyword" sentence) to describe lists, continuation relationship and inherited negation.                                                                                                                                            |
| `test/remote-tracker.test.mjs`            | New tests in the `pr-issue-references` block using `pirRun` / `pirItems` for every acceptance criterion and edge case, the plan-header truncation case and the long-input case; keep every existing assertion unchanged, including `'Resolves #4, refs #5\nfix #6'`. Update only the stale comments: the default-branch test's statement that the native path never reads the body's closing keywords, and the block's invariant comment, which names the new invariants (list continuation, closing-list entries as `refs`, inherited negation). |
| `src/shared/remote-tracker-operations.md` | In the `pr-issue-references` prose, state that a same-line list after a keyword is read entry by entry, that closing-list continuations are `refs`, and that negation covers a negated keyword's list.                                                                                                                                                                                                                                                                                                                                            |
| `docs/user-guide/remote-tracker.md`       | In the receipt-less merge-gate paragraph (around "A pull request without a receipt"), mention lists (`Refs #1, #2`) and that only the keyword-led reference of a closing list counts as closing. The operations table row for `pr-issue-references` stays unchanged: it names the sources, which do not change.                                                                                                                                                                                                                                   |

## Implementation details

### Approach

1. In `src/scripts/remote-tracker-core.mjs`, define a continuation pattern next to
   `PR_REFERENCE_TAIL` for the separator grammar above, with a capture of the same token class, used
   as a sticky match from the end of the previous token.
2. Extend `bodyReferences` to accept a continuation relationship and a mode flag ("lead and
   continuations" vs. "continuations only"). For each keyword match: classify the lead as today
   (skip creating its item in continuations-only mode); a `null` lead ends processing of that match,
   while a cross-repository or negated lead is recorded as today and still continues into the
   list; then loop continuation matches from the
   previous token's end, classify each with `referenceToken`, stop on `null` or on a token whose raw
   form ended with stripped sentence punctuation, push foreign entries to `context.ignored`
   (`cross-repository`), push negated-list entries as `negated`, otherwise emit
   `{number, relationship: <continuation relationship>, source: 'pr-body'}` with the scan-text
   position.
3. In `executePrIssueReferences`, build the `refs` group from the `Refs` scan and the closing-list
   continuations (body-scan path: from the same closing scan that yields the leads; native path:
   from a continuations-only closing scan), merged by position, then append plan-header items. Keep
   dedup, the bound, `truncated` and the digest code as is.
4. Update the header comment and the two prose locations named under "Affected files".
5. Add the tests listed in the validation plan.

### Edge cases

- `Refs #1, #2, #3` → `#1`, `#2`, `#3` as `refs`/`pr-body`, in order.
- `Refs #1 and #2`, `Refs #1, #2, and #3`, `REFS #1 AND #2` → all entries.
- `Refs #1 for context, see #2` → only `#1`; `see #2` has no keyword.
- `Refs #1,#2` (no space) → both entries.
- `Refs #1, other/repo#2, #3` → items `#1`, `#3`; `ignored` holds `other/repo#2` as
  `cross-repository`.
- `Refs #1, 2, #3` → only `#1`; a bare number ends the list.
- `Refs other/repo#1, #2` → item `#2`; `other/repo#1` in `ignored` as `cross-repository`.
- `Closes 7, #8` → nothing; a bare-number lead starts no list.
- `Refs #1.` newline `#2` or `Refs #1. And #2` → only `#1`.
- `Refs #1, refs #2` and `Closes #1, fixes #2` → each keyword picks up its own reference as today.
- `Closes #1, #2` on Forgejo or a non-default base → `#1 closes`, `#2 refs`, both `pr-body`.
- `Closes #1, #2` on GitHub with a default-branch base and native link for `#1` → `#1 closes`
  (`forge-link`), `#2 refs` (`pr-body`).
- `Closes #1, #2` where native links also contain `#2` → `#2` stays `closes` (`forge-link`),
  first sighting wins.
- `does not close #1, #2` on Forgejo or a non-default base → both `ignored` as `negated`, no item;
  on a GitHub default-branch base → `#2` `ignored` as `negated`, `#1` per native links.
- `Fixes #99, #100` on a GitHub default-branch base with no native link for `#99` → only `#100`
  as `refs` (`pr-body`).
- `Closes #1, other/x#3` on a GitHub default-branch base where GitHub also links `other/x#3` →
  `ignored` holds `other/x#3` once from `forge-link`, then once from `pr-body`.
- `Refs #1, #2, #3, #4, #5, #6` → five items; `#6` named in `truncated` with `bound: 'items'`.
- A list inside a fenced block, code span or HTML comment → nothing, as the scan text strips them.
- The digest of a body without lists is unchanged; a body with lists gets a different item set and
  therefore a different digest, which is expected and consistent between the Phase 0 and Phase 5.5
  reads of one run.

## Acceptance criteria

- [ ] `Refs #1, #2, #3` returns `#1`, `#2`, `#3` as `refs` items from `pr-body`, in this order.
- [ ] `Refs #1 and #2` and `Refs #1, #2, and #3` return every entry.
- [ ] `Refs #1, other/repo#2, #3` returns `#1` and `#3` as items and `other/repo#2` in `ignored`
      with reason `cross-repository`.
- [ ] `Refs #1 for context, see #2` returns only `#1`.
- [ ] A list with more than five same-repository entries returns five items and names the rest in
      `truncated`.
- [ ] `Closes #1, #2` returns `#1` as `closes` and `#2` as `refs` (`pr-body`) on Forgejo and on a
      GitHub non-default base, and `#2` as `refs` (`pr-body`) next to the native `#1` on a GitHub
      default-branch base.
- [ ] On Forgejo or a GitHub non-default base, `does not close #1, #2` returns no item and both
      references in `ignored` with reason `negated`; on a GitHub default-branch base, `#2` is in
      `ignored` as `negated` and `#1` follows the native links.
- [ ] Every case under "Edge cases" in Implementation details returns the result stated there,
      including the `ignored` order on the native path.
- [ ] All existing `pr-issue-references` test assertions in `test/remote-tracker.test.mjs` pass
      unchanged; only the stale comments named under "Affected files" change.
- [ ] With an archived plan header and `Refs #1, #2, #3, #4, #5` in the body, the header's issue is
      named in `truncated`.
- [ ] A body with a 10,000-character space/tab run before a list separator and a 1,000-entry
      `Refs` list returns the expected items, `truncated` and `ignored`, within the default test
      timeout.
- [ ] Each acceptance criterion and each listed edge case is covered by a test in
      `test/remote-tracker.test.mjs`.
- [ ] The header comment in `src/scripts/remote-tracker-core.mjs`, `src/shared/remote-tracker-operations.md`
      and `docs/user-guide/remote-tracker.md` describe list handling consistently with the code.

## Validation plan

- Targeted rounds: `pnpm test:workflow-contracts src/scripts/remote-tracker-core.mjs
src/shared/remote-tracker-operations.md` is the required targeted run (status 3 with the
  no-mapped-tests marker means no coverage, not a failure); `remote-tracker-core.mjs` already maps
  to `test/remote-tracker.test.mjs` there. A name-filtered run of the `pr-issue-references` tests is
  an optional faster loop, run through the project runner like every other check.
- Full-suite point after editing distribution sources, in CI order: `pnpm agent:check`,
  `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- `pnpm eval <tool> verify` for all five suites (`merge-gate`, `iterate`, `next-steps`,
  `build-context`, `focus`): the shared eval instrument reads `src/scripts/remote-tracker-core.mjs`,
  so the edit may create behavioural-eval evidence debt in each; report it rather than recording
  evidence in this change. The
  fixture `evals/merge-gate/fixtures/receiptless-closing-reference-observed.json` uses a single
  `Closes #17` and needs no change.

## Assumptions and open points

- Assumption: GitHub closes only references directly preceded by a closing keyword
  (`Closes #1, closes #2`); this matches GitHub's documented "preface each issue reference" rule
  and the repository's `close-develop-issues.mjs`. Forgejo's own handling of a list after one
  closing keyword is unverified; the plan does not depend on it, because continuations are reported
  as non-closing `refs` on every forge, and the merge gate already treats every fallback item as
  `refs` in its closing guidance.
- Assumption: inheriting the negation for continuations is the intended reading of
  `does not close #1, #2`; the issue does not decide it, and the alternative (continuations as
  `refs`) would report a reference the author explicitly framed as not closing as a plain reference.
- Not in scope: semicolon-separated or multi-line lists, and any change to
  `.github/scripts/close-develop-issues.mjs`.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    1 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    1 |

### Findings

- Testability, Note: the plan kept existing tests "unchanged" although the default-branch test's
  comment and the block's invariant comment become stale once the native path scans the body for
  list entries. Incorporated: assertions stay unchanged, those comments are updated.
- Error cases, Note: lists fill the five-item bound faster and can push an archived plan's
  `**Issue:**` item into `truncated`. Incorporated as documented, accepted behaviour with a
  criterion and test; the source order stays.
- Security, Note: no linear-time argument or long-input guard for the continuation pattern over
  untrusted body text. Incorporated: "Linear-time scanning" decision and a long-input criterion.
- Maintainability, Note: dedup precedence was worded by text position and "what ends a list" did
  not cover the no-separator case. Incorporated: precedence is by group order; a missing separator
  ends the list.

## Open points

- No open points.
