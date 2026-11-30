# Count an open pull request as covering an issue only when it links that issue

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)
**Issue:** #866

## Requirement

Issue Buddy skips an issue as `open-pull-request` when any open pull request mentions the issue number anywhere in its title or body. A bare mention is enough: during an autopilot run for #836, the draft plan pull request #859 for #837 said "verify dependencies #835 and #836", collection skipped #836, and autopilot stopped without a pull request (`src/shared/autopilot-issue-source.md` turns that skip into a stop). An unrelated pull request therefore blocks the issue.

Goal: an open pull request covers issue `N` only when it addresses or links that issue:

- its head is the plan branch of issue `N` (unchanged), or
- its title or body puts a linking or closing keyword directly before a reference to issue `N`, or before a short list of references that includes `N`.

A bare mention, such as a dependency list, no longer counts. Collection and the post-claim recheck apply the same rule, and the rule is stated once in the shipped `issue-buddy` contract instead of living only in an archived plan.

Workflow rationale: this corrects unintended behaviour of an existing helper (a false-positive skip that stops autopilot) without adding a feature surface, so it is a Bugfix routed to `effective-flow fix`.

## Outcome checkpoint

**Primary source:** github.com/sebastian-software/effective-flow, issue #866.
**Original outcome:** An open pull request that only mentions issue `N` no longer makes Issue Buddy skip `N`; a keyword-linked pull request and a plan-branch pull request still do, in collection and in the post-claim recheck alike, with the rule stated once in the shipped contract and covered by unit tests.
**Last evaluated attempt:** None; this is the initial plan.
**No-progress count:** 0
**Cumulative approach:** Tighten the single matcher `prReference` in `src/scripts/issue-buddy-core.mjs`, add one owning sentence to `src/tools/issue-buddy.md`, narrow the consumer sentence in `src/shared/autopilot-issue-source.md`, add unit tests in `test/issue-buddy.test.mjs`, and add prose assertions in `test/issue-buddy-contract.test.mjs` and `test/workflow-contracts.test.mjs`.
**Continuation decision:** None.

## Architecture decisions

- **One matcher, two call sites.** `prReference` in `src/scripts/issue-buddy-core.mjs` (currently lines 1523–1535) stays the only place that decides coverage. Collection (`pulls.filter(... prReference ...)`, around line 1758) and `recheckClaimed` (`referenced`, around line 2133) already call it, so changing its body makes both apply the same rule without touching either call site.
- **Head match unchanged.** `pr.head === headRef` still returns `true` first, so every plan pull request on `<branchPrefix>/plan/issue-<N>` keeps causing the skip, whatever its body says. Whether a fork pull request with a same-named head should count stays out of scope; today's head behaviour is kept as it is.
- **Keyword set.** A reference counts only when one of these keywords, case-insensitive, stands directly before it: the linking keywords `ref`, `refs` and `references`, and GitHub's nine closing keywords `close`, `closes`, `closed`, `fix`, `fixes`, `fixed`, `resolve`, `resolves`, `resolved`. "Directly before" means: the keyword is a whole word, with a word boundary before and after it (so `prefs`, `suffixes` and `Closesexample/flow#N` never count), and only optional whitespace and an optional colon (with optional whitespace after it) separate it from the reference, the same keyword and separator rule as `CLOSING_KEYWORD` in `src/scripts/plan-publication-core.mjs` (around line 748). That whitespace includes line breaks (decided by score): inside the body, a keyword ending one line links a reference starting the next, as in hard-wrapped prose, and a list may continue across lines. Only the title-to-body boundary is never crossed. `Refs` is the repository's own non-closing link that plan pull requests carry (`bodyTail` writes `Refs #<N>` as the final body line), so it has to be in the set.
- **Reference forms unchanged.** The three forms today's regex accepts stay the accepted targets: `#<N>`, `<owner>/<repo>#<N>` for this repository's own slug, and `https://<host>/<owner>/<repo>/issues/<N>`, each with the existing trailing boundary that keeps `#8` from matching `#86`. Another repository's slug with `#<N>` refers to a different issue and still never counts.
- **A bounded list after one keyword counts** (decided by score). After a keyword, a list of reference forms separated by commas or `and` (for example `Closes #M, #N` or `Refs #M and #N`) links every listed issue. The list is bounded (at most ten references); the pattern stays linear through the separator invariant in Approach step 2. This departs from GitHub's one-keyword-per-issue closing rule on purpose: the question here is coverage, not closure. A list without a keyword in front, such as `verify dependencies #M and #N`, still never counts.
- **Title and body alike, matched separately** (decided by score, see "Decided by score"). The keyword rule applies to the title and to the body. They are tested as two separate strings, not joined, so a keyword ending the title never links a reference that starts the body.
- **Fork pull requests count** (decided by score). Any open pull request in this repository's `pr-list` that links `N` with a keyword covers `N`, whatever its `sameRepository` value. Recovery authority is unaffected: `candidate.ownedPulls` already keeps only `pr.head === headRef && pr.sameRepository === true`. A pull request that lives in another repository never appears in this listing (`openPulls` lists this repository only), so that case needs no rule.
- **No separate plan-marker criterion** (decided by score). The plan marker `<!-- effective-flow-plan-pr:v1 {"plan":"<path>"} -->` names only the plan path, not an issue, so it cannot show which issue a pull request covers. A plan pull request is recognized through its plan-branch head or its `Refs #<N>` line, like any other pull request; a marker-bearing pull request with only a bare mention is exactly the reported false positive.
- **Own matcher, no shared import.** The per-issue keyword matcher lives in `issue-buddy-core.mjs`. `hasClosingKeyword` in `plan-publication-core.mjs` answers a different question (does any closing keyword appear, for any issue, so that publication can refuse it) and lacks `Refs`; reusing or widening it would change publication's refusal semantics.
- **Owning contract sentence.** The rule is stated once in `src/tools/issue-buddy.md`, next to the existing skip-reason sentence in the collection section ("preserve its thirteen skip reasons", around line 209). `src/shared/autopilot-issue-source.md` stays a consumer (decided by score): its asserted first stop sentence, "Skip `open-pull-request`: stop with the reason and no pull request.", stays byte for byte, because `test/workflow-contracts.test.mjs` (around lines 31039–31052) asserts it verbatim. Its second sentence, "This run never plans or implements an issue that already has an open pull request, …", is narrowed to "an open pull request that covers it", so it points back to the owner without restating the rule. That sentence is not asserted.

## Affected files

| File                                   | Description                                                                                                                                                                                                                                              |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/issue-buddy-core.mjs`     | `prReference`: keep the head match, replace the bare-reference regex with the keyword-anchored matcher applied to title and body separately, escape the host in the issue-URL form, and add a one-line comment pointing to the owning contract sentence. |
| `src/tools/issue-buddy.md`             | One owning sentence of at most three lines on what counts as an open pull request covering an issue for `open-pull-request`; adjust `contextBudget` only if the `Always-loaded core (lines/budget)` report of `node build.mjs` requires it.              |
| `test/issue-buddy.test.mjs`            | New collection, `recheckClaimed` and orphan-recovery cases for bare mention, the reported incident, keyword forms, title versus body, another issue number, fork pull request and plan-branch head.                                                      |
| `src/shared/autopilot-issue-source.md` | Narrow the second sentence of the `open-pull-request` stop (around line 99) to "an open pull request that covers it"; leave the asserted first sentence unchanged.                                                                                       |
| `test/issue-buddy-contract.test.mjs`   | One prose assertion, named for the invariant it protects (a bare mention never causes `open-pull-request`), that the owning sentence in `src/tools/issue-buddy.md` says a bare mention never counts (decided by score).                                  |
| `test/workflow-contracts.test.mjs`     | One prose assertion next to the existing `open-pull-request` stop assertions (around lines 31039–31052), named for its invariant, that `src/shared/autopilot-issue-source.md` says "an open pull request that covers it" (decided by score).             |

## Implementation details

### Approach

1. In `src/scripts/issue-buddy-core.mjs`, keep the first line of `prReference` (`if (pr.head === headRef) return true;`) and the escaping of `<owner>/<repo>`. Escape `repository.host` with the same replace while rebuilding the pattern; today it is interpolated unescaped (around line 1531), so each `.` in the host matches any character.
2. Build one case-insensitive pattern: a whole-word keyword (word boundary before and after), the separator (optional whitespace, optional colon, optional whitespace), then a list of one to ten reference forms separated by a comma, `and`, or a comma followed by `and`, with optional whitespace around each separator. A reference form is `#<number>`, this repository's escaped `<owner>/<repo>#<number>` or `https://<escaped host>/<owner>/<repo>/issues/<number>`, each followed by the existing trailing boundary; a number is bounded as `[1-9]` followed by at most nine digits, as `src/scripts/remote-tracker-core.mjs` already bounds issue numbers (around line 6089). Slug and host are literals, never a generic `[\w.-]` segment, so another repository's slug can never match.
   - **Linearity invariant** (pull request bodies are attacker-influenceable, fork pull requests count, and the pass runs unattended): every list separator contains a required `,` or `and`, and no two optional whitespace groups are adjacent, so no single whitespace run can be split between two quantifiers. This is the condition the comment on `CLOSING_KEYWORD` documents. It also keeps a space-only sequence such as `Refs #M #N` from becoming a list; that links only `M`.
   - The whitespace groups themselves are unbounded `\s*`, like `CLOSING_KEYWORD`'s; the invariant above, not a length bound, is what keeps them linear.
3. Return `true` when, in `pr.title` or in `pr.body` (tested separately), a keyword list contains a reference to exactly issue `N`; otherwise `false`.
4. Above `prReference`, add a one-line comment that points to the owning sentence in `src/tools/issue-buddy.md` (for example "Coverage rule for `open-pull-request`: see the collection section of tools/issue-buddy.md.") instead of restating the rule.
5. Leave both call sites, the skip order (`lifecycle-label`, `plan-issue-comment`, `open-pull-request`, `plan-on-base`), `candidate.ownedPulls` and the recovery check in `recheckClaimed` (`pr.number === entry.number && pr.head === entry.headRef`) unchanged. Note the one widening this causes: an issue with an orphan plan branch and an open pull request that only mentions it used to skip as `open-pull-request`; it now falls through to `plan-branch-exists` with an orphan-branch recovery (around lines 1812–1815), and `recheckClaimed` keeps that recovery authorized. This is intended, because the mentioning pull request does not cover the issue, and the tests below pin it.
6. In `src/tools/issue-buddy.md`, directly after the sentence ending "preserve its thirteen skip reasons.", add one sentence of at most three source lines (decided by score): an open pull request covers `#<N>` for `open-pull-request` when its head is the plan branch of `#<N>` or when its title or body puts a linking keyword such as `Refs` or a GitHub closing keyword, optional colon, directly before a reference to `#<N>` (a list after one keyword included); a bare mention never counts. Leave the full keyword list, the fork handling and the shared recheck matcher to the code and its tests. Then take the new budget from the build report.
7. Add the tests listed under "Acceptance criteria" to `test/issue-buddy.test.mjs`:
   - Build every keyword and bare-mention pull request on a truly foreign head, for example `pull(30, 1, { head: { ref: 'feature/x', repo: { id: 1, full_name: 'example/flow' } }, title, body })`. `pull(30, 2, ...)` is not enough, because its head `plan/issue-2` is the plan branch of issue 2.
   - Build the fork case with a foreign head ref and a head repository other than the base (`head: { ref: 'feature/x', repo: { id: 2, full_name: 'contributor/flow' } }`), so `sameRepository` is `false` and only the keyword can cause the skip.
   - Reach `recheckClaimed` through the fixture's `onCall` option: set `f.state.pulls` when the second open-pulls `gh api` call (the `/pulls` path without a `head` parameter) runs, so the first read sees no pull request and the recheck sees the new one. Setting `f.state.pulls` before collection only exercises the first read.
   - Reproduce the reported incident with issues 1 and 2 and `pull(30, 2, { body: 'verify dependencies #1\n\n<plan marker line>\nRefs #2' })`.
   - Reuse the orphan-recovery fixture shape (`branches: [branch(N)]`, as near line 3463) for the recovery cases.

### Edge cases

- `depends on #N`, `verify dependencies #M and #N`, `see #N`, `blocked by #N`: no skip for `N`.
- `Refs #N`, `Closes #N`, `fixes: #N`, `RESOLVED #N`, `Refs <owner>/<repo>#N`, `Closes https://<host>/<owner>/<repo>/issues/N`: skip.
- `Closes #N0` or `Closes #1N` for a different issue: no skip for `N` (trailing and leading boundaries).
- `prefs #N`, `suffixes #N` or `Closesexample/flow#N`: no skip, because the keyword must be a whole word with a boundary on both sides.
- `Closes #M, #N`, `Refs #M and #N`, `Fixes #M, and #N`: both `M` and `N` are skipped. A list longer than ten references links only its first ten.
- `Refs #M #N` (space only, no `,` or `and`): only `M` is linked.
- `this also fixes` at the end of one body line and `#N` at the start of the next: skip, because the separator allows line breaks inside the body.
- An unscoped Conventional Commit title `fix: #N …`: keyword plus colon plus reference, so it skips `N`; this is intended. A scoped `fix(x): #N` does not match, because `(x)` is not a separator.
- `Ref #N` and `References #N`: skip, like `Refs #N`.
- `does not fix #N`: skips `N`. Negation is not parsed, matching GitHub's own closing behaviour; the skip errs on the safe side.
- Title `Fix #N: ...` with an empty body: skip. Title ending in `Fixes` with a body starting `#N`: no skip, because title and body are matched separately.
- `Closes other/repo#N`: no skip, it names another repository's issue.
- `Closes [#N](url)`: no skip; a Markdown link wrapper is not one of the accepted reference forms. Acceptable, because plan pull requests and GitHub-style links use the plain forms.
- A fork pull request (`sameRepository: false`) on a foreign head with `Fixes #N`: skip, and it creates no recovery (`recovery.unrecordedPullRequests` and `authorizedRecovery` stay empty for `N`).
- A plan-branch pull request with an empty body, or with a body that only mentions other issues: still skipped through the head match.
- A plan pull request published for `N` (plan branch plus marker plus final `Refs #N`): still skipped, through both the head and the keyword.
- Between collection and claim, a new pull request appears that only mentions `N`: `recheckClaimed` does not drop `N`. One with `Refs #N` drops it as `open-pull-request`.
- An orphan plan branch whose only open pull request mentions `N` without a keyword: collection now reports `plan-branch-exists` with an orphan-branch recovery instead of `open-pull-request`, and the recheck keeps it authorized, because `referenced` now returns `false` for that pull request. With `Refs #N` it stays `open-pull-request` with no recovery.
- A host such as `github.com` in the issue-URL form: the `.` matches only a literal dot once the host is escaped, so `https://githubxcom/...` no longer matches (pre-existing looseness, fixed in passing).

## Acceptance criteria

- [ ] A collection test in `test/issue-buddy.test.mjs` shows that an open pull request on a foreign head (no plan branch of any issue) whose body only mentions `#N` (`depends on #N`, `verify dependencies #M and #N`) leaves issue `N` eligible, with no `open-pull-request` entry in `skipped`.
- [ ] A regression test reproduces the reported incident: with issues 1 and 2, a plan pull request on `branch(2)` whose body is `verify dependencies #1`, the plan marker line and `Refs #2` leaves issue 1 eligible and skips issue 2 as `open-pull-request`.
- [ ] Collection tests show that a foreign-head pull request with `Refs #N`, `Ref #N`, `References #N`, `Closes #N`, `fixes: #N`, `RESOLVED #N`, the `<owner>/<repo>#N` form behind a keyword, or the issue URL behind a keyword skips `N` as `open-pull-request`.
- [ ] A collection test shows that a body with a keyword ending one line and `#N` starting the next skips `N`.
- [ ] A collection test shows that a keyword list of eleven references links the first ten and not the eleventh, and that `Refs #M #N` links only `M`.
- [ ] A collection test shows that the issue URL with the host's `.` replaced by another character (`https://githubxcom/<owner>/<repo>/issues/N` behind a keyword) does not skip `N`.
- [ ] A correctness test, with no timing threshold, runs the matcher on a large pathological body (a keyword followed by a long whitespace run, and many repetitions of `Refs #1, `) and asserts the expected skip result.
- [ ] A collection test shows that a keyword before the reference in the title (`Fix #N: ...`, empty body) skips `N`, and that a bare mention in the title does not.
- [ ] A collection test shows that a keyword before a different issue number (`Closes #N0`) does not skip `N`.
- [ ] Collection tests show that `prefs #N`, `suffixes #N` and `Closes <other>/<repo>#N` do not skip `N`.
- [ ] A collection test shows that a title ending in `Fixes` with a body starting `#N` does not skip `N`, so title and body are matched separately.
- [ ] Collection tests show that `Closes #M, #N` and `Refs #M and #N` skip both `M` and `N`, while `verify dependencies #M and #N` skips neither.
- [ ] A collection test shows that a fork pull request (`sameRepository: false`) on a foreign head with `Fixes #N` skips `N` and leaves `recovery.unrecordedPullRequests` and `authorizedRecovery` without an entry for `N`.
- [ ] The existing plan-branch cases (`'open-pull-request': { pulls: [pull()] }`, the Forgejo plan pull request case and the autopilot adoption case) and the second-pass skip in `test/issue-buddy-pass.test.mjs` still pass unchanged.
- [ ] A `recheckClaimed` test, driven through the fixture's `onCall` option on the second open-pulls read, shows that a pull request appearing after the claim with only a bare mention of `N` leaves `N` in `eligible` with its claim kept, while one with `Refs #N` moves `N` to `skipped` as `open-pull-request`.
- [ ] In a pass without `autopilotRunId`, an orphan `branch(N)` plus an open foreign-head pull request that only mentions `#N` yields `plan-branch-exists` with an `authorizedRecovery` entry of kind `orphan-branch`; the same fixture with `Refs #N` yields `open-pull-request` and no recovery.
- [ ] `src/tools/issue-buddy.md` states the covering rule in exactly one place, in at most three source lines, and no other Markdown prompt source under `src/` restates it; `src/shared/autopilot-issue-source.md` keeps its asserted first stop sentence byte for byte and says "an open pull request that covers it" in the second.
- [ ] `test/issue-buddy-contract.test.mjs` asserts that the owning sentence says a bare mention never counts, and `test/workflow-contracts.test.mjs` asserts the consumer wording "an open pull request that covers it"; each assertion names the invariant it protects.
- [ ] CI's order passes: `pnpm agent:check`, `pnpm test`, `node build.mjs` (including the `contextBudget` guard for `issue-buddy`) and `pnpm test:distribution`.

## Validation plan

- Unit tests in `test/issue-buddy.test.mjs` and the two prose assertions in `test/issue-buddy-contract.test.mjs` and `test/workflow-contracts.test.mjs` for every acceptance criterion above, run with `pnpm test`.
- `pnpm agent:check` for formatting of the changed Markdown and JavaScript.
- `node build.mjs`: read the `Always-loaded core (lines/budget)` row for `issue-buddy` and set `contextBudget` to its built line count plus up to ten lines of headroom only if the guard requires it.
- `pnpm test:distribution` after the build, because `src/tools/issue-buddy.md`, `src/shared/autopilot-issue-source.md` and a shipped runtime script change.
- Review check: the diff restates the covering rule in no Markdown source under `src/` other than `src/tools/issue-buddy.md`.

## Assumptions and open points

- Verified: the open pull request list Issue Buddy reads comes from one `pr-list` call against this repository (`openPulls`, `src/scripts/issue-buddy-core.mjs` around line 1628), so a pull request living in another repository can never cause the skip; only fork pull requests into this repository can.
- Verified: `prReference` has exactly two callers (collection and `recheckClaimed`), and every existing `open-pull-request` test reaches the skip through the plan-branch head, so none depends on the bare-mention behaviour.
- Verified: no behavioural eval suite under `evals/` loads the Issue Buddy sources, so the change creates no eval evidence debt.
- Assumption: the archived plan `docs/plan/archive/2026-10-01-issue-buddy-runtime-script.md` (line 174, "with or without a keyword") records no reason that the bare mention was needed; the archive stays unedited, and the shipped contract sentence supersedes it.
- Assumption: whether `pr.head === headRef` should also require `sameRepository` is a separate question and stays out of scope.
- Assumption: pull request author trust stays out of scope. Issue Buddy has an author-trust model for issues (`untrusted-author`) but none for pull request authors, so an outside author's fork pull request with keyword lists can still suppress planning of chosen issues. This change narrows that vector (today a bare mention suffices) and is accepted as an improvement, not a fix of it.

### Decided by score

<!-- effective-flow-scored-decisions:begin v1 -->

```json
[
  {
    "site": "S-CLR",
    "question": "Should a linking or closing keyword directly before the issue reference in the PR title count the same as one in the body?",
    "options": [
      "Title and body alike",
      "Body only",
      "Decide later"
    ],
    "escape": [
      "Decide later"
    ],
    "scores": [
      {
        "label": "Title and body alike",
        "score": 8,
        "reason": "The keyword requirement already filters bare mentions, so the title adds little false-positive risk, while a PR titled 'Fix #N: ...' with a sparse body stays protected against duplicate planning, and one rule over title and body keeps the change small."
      },
      {
        "label": "Body only",
        "score": 5,
        "reason": "It matches GitHub's own closing-keyword semantics and plan PRs are unaffected because they carry 'Refs #N' in the body, but it causes false negatives for human PRs that state 'Fixes #N' only in the title."
      }
    ]
  },
  {
    "site": "S-CLR",
    "question": "Does an open pull request into this repository from a fork (sameRepository false) that links issue N with a keyword cover issue N?",
    "options": [
      "Count fork PRs",
      "Same-repository only",
      "Decide later"
    ],
    "escape": [
      "Decide later"
    ],
    "scores": [
      {
        "label": "Count fork PRs",
        "score": 9,
        "reason": "A keyword-linked fork PR into this repository is real work on N, so counting it avoids a competing Issue Buddy PR and keeps the skip conservative; its edge is that it costs no recovery authority, since ownedPulls already excludes sameRepository false."
      },
      {
        "label": "Same-repository only",
        "score": 3,
        "reason": "Ignoring keyword-linked fork PRs swaps a safe skip for a false negative where Issue Buddy plans an issue a contributor is already fixing, gaining only the avoidance of a skip from a stale fork PR that a maintainer can close."
      }
    ]
  },
  {
    "site": "S-CLR",
    "question": "How does the Effective Flow plan marker take part in the new covering rule?",
    "options": [
      "Branch and Refs line only",
      "Marker plus any reference",
      "Decide later"
    ],
    "escape": [
      "Decide later"
    ],
    "scores": [
      {
        "label": "Branch and Refs line only",
        "score": 9,
        "reason": "The marker records only the plan path and no issue number, so it cannot show which issue a PR covers; the plan-branch head and the Refs #N keyword line already meet the acceptance criterion, and unlike the other option it does not let the marker turn bare mentions back into coverage."
      },
      {
        "label": "Marker plus any reference",
        "score": 2,
        "reason": "This brings back the exact false positive the issue reports: a marker-bearing plan PR for another issue that lists this one as a dependency would wrongly cover it."
      }
    ]
  },
  {
    "site": "S-BAT",
    "question": "How long should the owning contract sentence in src/tools/issue-buddy.md be?",
    "options": [
      "Three lines, trimmed",
      "Full sentence, up to five lines",
      "Decide later"
    ],
    "escape": [
      "Decide later"
    ],
    "scores": [
      {
        "label": "Three lines, trimmed",
        "score": 8,
        "reason": "It states the coverage rule once and precisely at the eager decision point, keeps within the plan's three-line cap, and leaves the keyword list, fork handling and the shared recheck matcher to code and tests, as AGENTS.md's 'length is paid on every run' asks."
      },
      {
        "label": "Full sentence, up to five lines",
        "score": 4,
        "reason": "It breaks the plan's own three-line cap and adds lines to an already dense eager section that every Issue Buddy run pays for, copying details the shared matcher and its unit tests already own and enforce."
      }
    ]
  },
  {
    "site": "S-BAT",
    "question": "How should the plan treat the second sentence of the open-pull-request stop in src/shared/autopilot-issue-source.md?",
    "options": [
      "Narrow the consumer sentence",
      "Leave it, correct the claim",
      "Decide later"
    ],
    "escape": [
      "Decide later"
    ],
    "scores": [
      {
        "label": "Narrow the consumer sentence",
        "score": 8,
        "reason": "After the change, \"already has an open pull request\" is broader than the owner's rule and could lead an agent to stop on a bare mention; adding \"that covers it\" points back to the rule without restating it and leaves the asserted first sentence intact."
      },
      {
        "label": "Leave it, correct the claim",
        "score": 4,
        "reason": "It fixes the plan's wrong claim that both sentences are asserted, but it keeps a consumer sentence that no longer matches the owning rule, which goes against the single-contract principle in AGENTS.md's \"Writing prompt text\" section."
      }
    ]
  },
  {
    "site": "S-BAT",
    "question": "How should a list of references after one keyword (Closes #M, #N; Refs #M and #N) be treated?",
    "options": [
      "GitHub parity, accept the gap",
      "Accept a bounded list",
      "Lists only after Refs",
      "Decide later"
    ],
    "escape": [
      "Decide later"
    ],
    "scores": [
      {
        "label": "GitHub parity, accept the gap",
        "score": 6,
        "reason": "Simplest linear pattern, consistent with the plan's GitHub-parity treatment of negation and with the 'links that issue' title, but it knowingly lets Issue Buddy plan N that an author explicitly marked covered with 'Closes #M, #N', which means duplicate plan work."
      },
      {
        "label": "Accept a bounded list",
        "score": 7,
        "reason": "Captures what the author meant after an explicit keyword with one symmetric rule, and false-positive risk stays small because only pure comma/'and' reference lists count; it departs from GitHub's closing semantics, but the question here is coverage, not closure."
      },
      {
        "label": "Lists only after Refs",
        "score": 4,
        "reason": "Its asymmetric rule adds complexity for Refs lists, which appear in none of the 400 sampled commits and never in plan PRs, while the more plausible 'Closes #M, #N' case keeps the false negative."
      }
    ]
  },
  {
    "site": "S-DEC",
    "question": "May the keyword separator and the list separators span a line break inside the body?",
    "options": [
      "Same line only",
      "Allow line breaks",
      "Break after keyword only",
      "Decide later"
    ],
    "escape": [
      "Decide later"
    ],
    "scores": [
      {
        "label": "Same line only",
        "score": 6,
        "reason": "Simple and predictable, but it departs from the CLOSING_KEYWORD separator the plan says it copies, and it misses hard-wrapped bodies such as \"also fixes\\n#836\", where a newline usually still means a link, so these become false negatives that let Issue Buddy plan an addressed issue."
      },
      {
        "label": "Allow line breaks",
        "score": 8,
        "reason": "It keeps one separator rule shared with CLOSING_KEYWORD, links hard-wrapped prose that really means a link, and fixes the ambiguity with one edge case and one test; a false positive needs a keyword at line end followed by an unrelated #N at the start of the next line, which is rare."
      },
      {
        "label": "Break after keyword only",
        "score": 5,
        "reason": "A hybrid that matches neither CLOSING_KEYWORD nor plain line semantics, needs two separator definitions and extra tests, and still misses wrapped lists such as \"#1, #2,\\n#3\" with no clear reason to treat those breaks differently."
      }
    ]
  },
  {
    "site": "S-DEC",
    "question": "How should the single-owner contract wording be verified?",
    "options": [
      "Assert owner and consumer",
      "Keep the manual grep",
      "Assert the owner only",
      "Decide later"
    ],
    "escape": [
      "Decide later"
    ],
    "scores": [
      {
        "label": "Assert owner and consumer",
        "score": 8,
        "reason": "Two cheap regex assertions turn the single-owner criterion into a CI-enforced check on both halves, match the neighbouring pinned sentences and AGENTS.md point 5, and catch the consumer narrowing being reverted, which the manual grep cannot detect."
      },
      {
        "label": "Keep the manual grep",
        "score": 3,
        "reason": "The grep runs once, never in CI, misses restatements in other words and ignores the consumer narrowing, so it measures the criterion only weakly while sentences next to it are already guarded by prose assertions."
      },
      {
        "label": "Assert the owner only",
        "score": 6,
        "reason": "It pins the owning sentence cheaply and removes the conditional row, but the consumer narrowing to \"that covers it\" stays unguarded, so reverting to \"already has an open pull request\" would bring back the broader reading without failing any test."
      }
    ]
  }
]
```

<!-- effective-flow-scored-decisions:end -->

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    2 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    1 |
| Testability     |        0 |         0 |    2 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    1 |

### Findings

- Error cases, Note: the separator copied from `CLOSING_KEYWORD` matches line breaks, so inside the body a keyword ending one line links a reference starting the next; the plan did not say whether that is meant. Decided by score: line breaks are allowed inside the body (only the title-to-body boundary is never crossed), pinned by one edge case and one acceptance criterion.
- Security, Note: Approach step 2 claimed every repetition was bounded, but the whitespace groups are unbounded, and pull request bodies are attacker-influenceable. Incorporated: the linearity invariant (a required `,` or `and` in every list separator, no adjacent optional whitespace groups), bounded issue numbers, and a correctness test on a large pathological body without a timing threshold.
- Maintainability, Note: the Requirement still said "directly before" although a list after one keyword now counts, and the outcome checkpoint named only three files. Incorporated in both places.
- Testability, Note: the colon separator, case-insensitivity, `Ref`/`References`, the ten-reference cap and the host escaping had no acceptance criterion. Incorporated as criteria, plus edge cases for `Refs #M #N` and the Conventional Commit title `fix: #N`.
- Testability, Note: the single-owner criterion relied on a manual grep that cannot detect a reworded restatement or a reverted consumer sentence, and the contract test row was conditional. Decided by score: one invariant-named prose assertion each for the owning sentence and the consumer wording; both test files join Affected files.
- Security, Note: outside authors' fork pull requests can still suppress planning through keyword lists, and Issue Buddy has no pull request author trust model. Incorporated as an out-of-scope assumption; the change narrows today's broader bare-mention vector.

### Review history (2026-11-30, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    1 |
| Testability     |        0 |         0 |    2 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    2 |

#### Findings

- Testability, Note: title-and-body separation, whole-word keyword boundaries and the foreign-slug case had no acceptance criterion, so an implementation that kept the joined `title\nbody` string would still pass. Incorporated as three collection criteria.
- Testability, Note: the fork criterion's "no `ownedPulls` entry" was trivially true for a foreign head and not observable. Incorporated: the criterion now names `recovery.unrecordedPullRequests` and `authorizedRecovery`, and the fork fixture uses a foreign head ref so only the keyword causes the skip.
- Maintainability, Note: the keyword rule stated no trailing boundary and could be read as permission to copy `CLOSING_KEYWORD`'s generic slug segments. Incorporated: whole-word keyword with boundaries on both sides, literal slug and host, and the bounded repetition named explicitly.
- Scope, Note: `src/shared/autopilot-issue-source.md` says an issue that "already has an open pull request" is never planned, which reads broader than the new rule, and only its first stop sentence is asserted. Decided by score: narrow the second sentence to "an open pull request that covers it"; the file joins Affected files.
- Error cases, Note: `Closes #M, #N` left `N` unskipped while negation erred on the safe side. Decided by score: a bounded list after one keyword links every listed issue; a keyword-less list still never counts.
- Maintainability, Note: the contract sentence named only `Refs`, narrower than the code's `ref`/`refs`/`references`. Incorporated: "a linking keyword such as `Refs`".

## Open points

- No open points.
