# Let ordinary prose pass the hidden publication check

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration
**Issue:** #1052

## Requirement

In hidden mode, `pending-publication-check` refuses a publication text as `publication-private`
when any private requirement token occurs in it as a raw substring after normalization. Short,
generic scenario names therefore block ordinary commit messages and PR bodies. The hidden-mode
acceptance run for #1044 was refused because "empty or whitespace-only name falls back …"
contains the scenario `Whitespace-only name` and "surrounding whitespace is trimmed" contains the
scenario `Surrounding whitespace`. Nothing leaked, but users learn to write meaningless messages.

Decided matching policy (user decision, 2026-12-16, after examples with N = 2, 3, 4 and 6):

- **Prose surfaces** (PR title, PR body, commit messages, comments): a requirement id always
  blocks, matched as a whole word sequence. Every other token (requirement name, requirement
  text and its lines, scenario name, `when`/`then` lines) blocks only when it has **at least
  4 words**, and then only as a whole phrase on word boundaries, never as a raw substring.
- **Branch name**: ids and requirement names always block, whatever their length, because a
  delivery branch is typically generated from a requirement name. Scenario names and all lines
  follow the prose threshold of 4 words. Matching uses whole slug segments instead of raw
  substrings.
- **Refusal detail**: a `publication-private` refusal names the matched token class and the
  surface where it occurred, never the token or any private text.

- **Scripts without spaces** (Han, Hiragana, Katakana, Thai, Lao, Khmer, Myanmar): tokens
  containing them fail closed and keep today's substring match, since words cannot be counted
  (user decision in the deep review, 2026-12-16).

The trade-off is accepted: a private name of 2–3 words may appear verbatim in public prose,
since it says no more than the public diff already shows. Phrases of 4 words or more, the
behaviour descriptions themselves, keep blocking.

Feature, because it changes what the publication guard accepts and adds refusal details that
callers act on. The work targets the 2.0 integration branch: the base for the later PR is
`origin/effective-flow/2.0-integration`, not `develop`.

## Outcome checkpoint

**Primary source:** sebastian-software/effective-flow #1052
**Original outcome:** Hidden-mode publication refuses only texts that carry identifying private
requirement data (ids, phrases of 4 or more words, names in the branch); ordinary prose passes;
a refusal tells the author which class to rephrase where, without echoing private text.
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** word-sequence phrase matching with a 4-word threshold, a branch rule
for ids and requirement names, and class/surface refusal details in core, CLI and contract.
**Continuation decision:** none

## Architecture decisions

- **Word-sequence normalization instead of substring.** A token and a surface are both reduced
  to their sequence of words: NFKC, lowercase, split on every run of characters outside
  `[\p{L}\p{M}\p{N}]`, empty words dropped. This is the only word definition in the plan. A token
  matches when its word sequence occurs contiguously in the surface's word sequence. This yields
  word boundaries and makes the match independent of punctuation and hyphenation
  (`whitespace-only name` equals `whitespace only name`), which strengthens the check against
  trivial punctuation variants. The word count of a token is the length of that sequence; the
  threshold always counts this sequence, on every surface, the branch included.
- **Threshold as one named constant** (minimum phrase words `4`) in
  `requirement-deltas-hidden-core.mjs`; not configurable. The guarantee belongs to the product,
  and a project setting would invite weakening it per project.
- **Scripts written without spaces fail closed** (user decision, 2026-12-16). A token that
  contains a letter of the Han, Hiragana, Katakana, Thai, Lao, Khmer or Myanmar script cannot be
  counted in words, so it keeps today's rule on every surface: a raw substring match of its
  normalized text (`normalizePublication`), at any length. The script list is one named
  constant.
- **Ids are exempt from the threshold.** `REQUIREMENT_ID` (`capability-specs-core.mjs`) gives ids
  a distinctive shape such as `BILL-001`. A false positive is rare but possible for ids such as
  `API-200` in prose; it fails closed, and the refusal names class `id`.
- **Branch rule on slug segments.** The token is slugified with the existing `slugify` from
  `dated-name-allocation.mjs`, which `deliveryBranchName` (`effective-flow-mechanics-core.mjs`)
  uses to build delivery branch names, and split on `-` into segments. The branch goes through
  the same character normalization as `slugify` (NFC, German digraph transliteration, lowercase,
  NFKD, mark stripping), but **without** the 80-character cap, and is then split on any
  non-`[a-z0-9]` run. So `feat/Billing-Export` and a raw-umlaut `delivery/überprüfe-…` are
  segmented like their generated forms. To share this without a second copy, factor the
  normalization part of `slugify` into an exported helper in `dated-name-allocation.mjs`;
  `slugify`'s output stays byte-identical. A token matches as a contiguous segment sequence.
  The branch is checked by **both** rules: slug segments and the word-sequence rule on the
  normalized branch, so a hand-typed non-Latin branch (`feat/оплата`), whose name slugifies to
  nothing, still blocks. Ids and requirement names block in the branch at every length;
  scenario names and lines only from 4 words on (counted by word sequence, not by slug
  segments).
- **The machine-line pre-check stays unchanged** (`Requirement deltas:`, `delta-hidden-*`,
  `<!-- effective-flow-`, `.effective-flow/`). It now also reports its class.
- **Refusal details carry classes and surfaces only.** `details.matches` is a de-duplicated list
  of `{surface, index, class}`. `surface` is one of `branch`, `title`, `body`, `commit`,
  `comment`. `index` is the 0-based position in `texts.commits` or `texts.comments`, and is
  omitted for the other surfaces. `class` is one of `machine-line`, `id`, `requirement-name`,
  `requirement-text`, `scenario-name`, `scenario-step`. No token, requirement id, record key or
  text excerpt appears. The author already holds every publication text, so naming the surface
  reveals nothing new. The contract rule "keep the comparison and its result local" stays: the
  details are for the local run and are never published.
- **Refusal precedence keeps every code that wins today.** Failures come from two levels:
  - **Scan level:** `scan()` reads and verifies every record file before any matching and fails
    with `invalid-record`, `record-changed` or `unsafe-record`.
  - **Record level:** the `publicationTokens` validation and the target check run per record, in
    scan order.

  The rule, in order:
  1. A machine-line hit refuses at once, as today, before `scan()`. It reports only the
     machine-line matches, so no scan-level error can replace it.
  2. Otherwise `scan()` runs as today, and its failures win.
  3. Records are then processed in scan order. Until the first match, record-level failures
     (`invalid-record`, `unexpected-base`) win exactly as today.
  4. Once a record has matched, the remaining records run in "matches only" mode: no target
     check, and a record whose `publicationTokens` validation fails adds none of its tokens and
     does not change the code.
  5. The run refuses with `publication-private` and all collected record matches, so the author
     can fix every match in one round.

  Every path fails closed.

## Affected files

| File                                             | Description                                                                                                                                                                                                                                      |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/scripts/requirement-deltas-hidden-core.mjs` | `publicationTokens` returns tokens with their class; new word-sequence and slug-segment matchers with the threshold constant; `checkHiddenPublication` collects matches and refuses with `details.matches`                                       |
| `src/scripts/dated-name-allocation.mjs`          | Export the uncapped slug normalization used by `slugify`; `slugify` output unchanged                                                                                                                                                             |
| `src/scripts/requirement-deltas.mjs`             | For `pending-publication-check` with code `publication-private`, pass through `details.matches` (only the validated `{surface, index, class}` fields); keep the fixed message and keep details suppressed for every other publication error code |
| `test/requirement-deltas-hidden-core.test.mjs`   | Adjust the three publication-guard tests to the new rule, add pass/block cases and detail assertions (see Validation plan)                                                                                                                       |
| `src/shared/requirement-deltas.md`               | Publication bullet: state the matching rule in one or two sentences and that a refusal's `error.details.matches` names class and surface to rephrase; keep "keep the comparison and its result local"                                            |

`src/tools/pr.md` and `src/tools/iterate.md` only reference the check and its remediation
("rebuild from public delivery evidence and recheck, or stop") and need no change; the contract
stays in `src/shared/requirement-deltas.md`. Do not reword them: `test/system-state-contract.test.mjs`
pins the hidden-mode sentence in `pr.md`. `requirement-deltas-delivery-core.mjs` dispatches to
`checkHiddenPublication` unchanged.

## Implementation details

### Approach

1. In `requirement-deltas-hidden-core.mjs`, add a word-sequence helper (the single word
   definition from Architecture decisions) and a contiguous-subsequence match. Add a slug-segment
   helper based on the imported `slugify` and the new uncapped normalization. Define the
   threshold constant `4` and the no-space script constant.
2. Change `publicationTokens` to return `{text, class}` entries: `id` for `delta.id`,
   `requirement-name` for the name, `requirement-text` for the whole text and each line,
   `scenario-name` for scenario names, `scenario-step` for `when`/`then` lines. Keep every
   existing `invalid-record` validation; its effect after a certain refusal follows the
   refusal-precedence decision.
3. In `checkHiddenPublication`, keep the surface list (branch first). Replace the substring test:
   - prose surfaces (title, body, each commit, each comment): match `id` tokens at any length and
     other tokens only with at least 4 words, by word sequence;
   - branch: match `id` and `requirement-name` tokens at any length and other tokens only with at
     least 4 words, by slug segments **and** by word sequence on the normalized branch;
   - a token containing a no-space script letter: raw substring of its normalized text on every
     surface, at any length, as today;
   - the machine-line pre-check records `{surface, index?, class: 'machine-line'}` for each
     matching surface and refuses before `scan()`, as today.
4. Collect matches per the refusal-precedence decision and refuse with
   `fail('publication-private', <unchanged message>, { matches })`.
5. In the CLI `requirement-deltas.mjs`, emit `error.details = { matches }` only for
   `pending-publication-check` with code `publication-private`, rebuilding each entry from the
   allowed fields and values, so no other detail field can pass through. All other publication
   error codes keep their fixed message and no details.
6. Update `src/shared/requirement-deltas.md` (publication bullet) as listed above.
7. Update and extend the tests.

### Edge cases

- **Token with no words** after normalization (punctuation only, empty line): never matches;
  an empty text line stays skipped as today.
- **Long names over the slug cap** (80 characters): `slugify` cuts at the last `-` at or before
  80 characters, so a name and the branch generated from exactly that name truncate alike and
  still match. A test pins this. The branch itself is never capped before segmenting.
- **Uppercase or raw-umlaut branch** typed by hand (`feat/Billing-Export`,
  `delivery/überprüfe-private-nummern`): normalized like a generated slug and still refused.
- **Known limits, not regressions** (today's substring check misses them as well):
  `deliveryBranchName` strips `effective-flow` segments in hidden mode, so a requirement name
  containing "Effective Flow" no longer appears contiguously in its branch; and when the branch
  is generated from a longer delivery text cut at the cap, only part of the name may land in it.
- **Scripts without spaces** (Chinese, Japanese, Thai, …): such a token keeps today's substring
  match at any length; a mixed token (e.g. Latin words plus Han characters) counts as no-space.
- **Non-Latin space-separated scripts** (Cyrillic, Greek): counted by words like English; in the
  branch, the word-sequence rule catches names that `slugify` reduces to nothing.
- **Letters `slugify` drops** (`ø`, `ł`): may split slug segments differently from words; the
  threshold still counts words, and the word-sequence rule on the branch covers the rest.
- **Single-word requirement name** (e.g. "Billing"): blocks a branch segment `billing`
  (`feat/billing-export`) but no longer `feat/rebilling`. In prose it passes.
- **German names and transliteration**: `Überprüfe private Nummern` still blocks
  `delivery/ueberpruefe-private-nummern`. In prose the word-sequence form uses NFKC without
  transliteration, matching how the text is written.
- **Id variants**: `BILL-001`, `bill 001`, `BILL_001` block in prose; `BILL-0012` and
  `xBILL-001` do not.
- **Remove deltas** contribute only their id, as today.
- **Several pending records**: matches of all records are reported once a record has matched;
  a later record failing `publicationTokens` validation then adds nothing and does not turn the
  code into `invalid-record`. A corrupt record file still fails `scan()` first, as today.
- **Records skipped today** (completed, `noDelta`, attempts for another branch) stay skipped.

## Acceptance criteria

- [ ] With pending tokens `Whitespace-only name` and `Surrounding whitespace` (scenario names),
      `pending-publication-check` returns `clear` for a commit "fix: empty or whitespace-only name
      falls back to default" and a body "surrounding whitespace is trimmed".
- [ ] A text containing a requirement id (`Implements BILL-001`, also `bill 001`) is refused as
      `publication-private` with a match of class `id` on the right surface.
- [ ] A 4-word-or-longer requirement text line, `when`/`then` line, requirement name or
      scenario name, contained as a whole phrase in any prose surface, is refused; the same words
      as part of a longer word (no word boundary) are not.
- [ ] A 2–3 word requirement name or scenario name in prose passes.
- [ ] A branch containing the slug segments of a requirement name of any length or of an id is
      refused with surface `branch`, also when typed in uppercase or with raw umlauts; a branch
      containing a 2–3 word scenario name's slug passes; a branch where the slug occurs only
      inside a longer segment passes.
- [ ] A hand-typed branch with a non-Latin requirement name (`feat/оплата` for `Оплата`) is
      refused.
- [ ] A Han, Japanese or Thai requirement text line or scenario name of any length, contained in
      any surface, is refused as today.
- [ ] A machine line refuses with `publication-private` and a `machine-line` match even when a
      record file is corrupt. Without a machine line, a corrupt record file still yields
      `invalid-record`.
- [ ] With two pending records that both match, one refusal reports the matches of both. A later
      record that passes `scan()` but fails `publicationTokens` validation does not change a
      `publication-private` refusal caused by an earlier record.
- [ ] `slugify` output is unchanged (existing tests in `test/effective-flow-mechanics.test.mjs`,
      `test/effective-flow-mechanics-git.test.mjs`, `test/execution-profile-contract.test.mjs`
      pass), and the new uncapped normalization equals `slugify` for inputs under 80 characters.
- [ ] Every `publication-private` refusal from the CLI carries `error.details.matches` with only
      `surface`, optional `index` and `class` values from the documented sets, and the whole
      envelope contains no private token, requirement id or text.
- [ ] Other publication error codes (`unexpected-base`, `delivery-lineage`, `delivery-mismatch`,
      `invalid-record`) keep their fixed message and carry no details.
- [ ] `src/shared/requirement-deltas.md` states the matching rule and the refusal details.
- [ ] CI's full sequence passes: `pnpm agent:check`, `pnpm test`, `node build.mjs`,
      `pnpm test:distribution`.

## Validation plan

- Targeted during development: `pnpm test:workflow-contracts src/scripts/requirement-deltas-hidden-core.mjs`.
  `src/scripts/requirement-deltas.mjs`, `src/scripts/dated-name-allocation.mjs` and
  `src/shared/requirement-deltas.md` have no mapping there (status 3 means no coverage) and are
  covered at the full-suite point.
- Fixture tokens must not occur in the detail vocabulary (`branch`, `title`, `body`, `commit`,
  `comment`, `machine-line`, `id`, `requirement-name`, `requirement-text`, `scenario-name`,
  `scenario-step`), so the "result does not include the token" assertions stay meaningful.
- In `test/requirement-deltas-hidden-core.test.mjs`:
  - "CLI publication guard checks the final public surfaces …": the fixture name
    `Private sequence protocol` (3 words) would now pass in a commit. Use a name of at least
    4 words for the blocking case, and add a pass case with a 2–3 word name. Keep the
    "result does not include the token" assertion for every case and add assertions on
    `error.details.matches` (surface, index, class).
  - "… retains same-source protection across stale heads and retargets": its blocking title uses
    the 3-word name; switch it to a 4-word name so the `publication-private` versus
    `unexpected-base` precedence is still exercised.
  - "… detects the generated branch slug before any text is supplied": unchanged expectation
    (requirement names always block in the branch); add `details.matches` `[{surface: 'branch',
class: 'requirement-name'}]`.
  - New test with the #1044 shape: scenario names `Whitespace-only name` and
    `Surrounding whitespace` pass in commit and body; a 4-word `then` line blocks; a branch
    `fix/whitespace-only-name` passes; `feat/rebilling` passes with requirement name `Billing`,
    `feat/billing-export` and `feat/Billing-Export` do not; an over-80-character name blocks its
    generated branch.
  - Branch cases use `captured` records with no delivery attempts (as the existing branch test
    does), because a record whose attempts concern another branch is skipped. Each tested branch
    is a real ref at the head, and every "passes" branch is paired with a "blocks" branch on the
    same record setup, so a skipped record cannot make a pass case vacuous.
  - Precedence: a machine line with a corrupt record file; a record failing `publicationTokens`
    after an earlier matching record, built as a consistent fixture that passes `scan()`.
  - No-space scripts and a non-Latin branch, per the acceptance criteria.
- Full-suite point: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- Eval evidence: only `src/shared/requirement-deltas.md` changes among prose sources, and no
  suite config names it (it is only lazy-included). Run `pnpm eval <suite> verify` for all five
  suites (`merge-gate`, `iterate`, `next-steps`, `build-context`, `focus`) and record any reported
  evidence debt per the pragmatic test and release policy.

## Assumptions and open points

- Verified: delivery branches are built by `deliveryBranchName`
  (`src/scripts/effective-flow-mechanics-core.mjs`) from `slugify`, plus hidden-mode
  `stripDisclosure`, an empty-slug fallback, a path prefix and a `-N` suffix. The segment match
  tolerates prefix and suffix; the stripping and truncation gaps are listed as known limits
  under Edge cases.
- Assumption: no ADR records the substring rule; the matching policy is a product contract and
  lives in `src/shared/requirement-deltas.md`, with this plan as decision record.
- Assumption: no project configuration for the threshold; a later need would be a separate
  decision.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    2 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         3 |    2 |
| Error cases     |        0 |         2 |    2 |
| Testability     |        0 |         1 |    3 |
| Scope           |        0 |         0 |    2 |
| Maintainability |        0 |         0 |    1 |

### Findings

- Data protection, Important: the first draft segmented the raw branch without lowercasing or
  transliteration, so hand-named branches (`feat/Billing-Export`, raw umlauts) would have passed
  where they are refused today. Incorporated: the branch gets the uncapped `slugify`
  normalization before segmenting, with tests.
- Error cases, Important: collecting matches across records conflicted with "keep
  `invalid-record` ordering unchanged". Incorporated: an explicit precedence rule
  (`publication-private` wins once certain; later malformed records add nothing), with a test.
- Architecture, Note: branch names come from `deliveryBranchName`, not `slugify` alone.
  Incorporated: assumption corrected; stripping and truncation gaps recorded as known limits.
- Error cases, Note: the machine-line pre-check refused before collecting record matches.
  Incorporated: it now makes the refusal certain and the scan continues in "matches only" mode.
- Testability, Note: the targeted selector maps only the hidden core. Incorporated in the
  validation plan.
- Testability, Note: short fixture tokens could coincide with detail vocabulary. Incorporated:
  fixture-token rule in the validation plan.
- Data protection, Note: the word splitter split words with combining marks and cannot count
  words in scripts without spaces. Incorporated: `\p{M}` joins the word class; the threshold is
  documented as defined for space-separated languages.
- Scope, Note: the eval step named no suite. Incorporated: all five suites' `verify`.

Deep interactive review (second pass, same day):

- Error cases, Important: the precedence rule ignored that `scan()` verifies all record files
  before matching, so the planned post-match scan could have replaced `publication-private` by a
  scan-level error. Incorporated: two failure levels with an explicit order, and two tests.
- Data protection, Important: the slug-only branch rule let hand-typed non-Latin requirement
  names pass. Incorporated: the branch is checked by slug segments and word sequence.
- Testability, Important: branch "passes" tests could be vacuous because records with attempts
  for another branch are skipped. Incorporated: captured records, real refs, paired pass/block
  cases.
- Data protection, Important: text in scripts without spaces never reached the threshold.
  Decided by the user: fail closed, keeping today's substring match for those scripts.
- Architecture, Note: two word definitions. Incorporated: one definition.
- Error cases, Note: the branch threshold's counting was unstated. Incorporated: it counts words.
- Data protection, Note: the id false-positive claim was overstated. Incorporated: reworded.
- Testability, Note: `test/system-state-contract.test.mjs` pins `pr.md` wording. Incorporated
  as a do-not-reword note.
- Scope, Note: the `slugify` tests were unnamed. Incorporated, plus an equality test.
- Maintainability, Note: the reviewer read `## Assumptions and open points` and `## Open points`
  as duplicate sections. Deliberately not incorporated: both are required by the plan contract
  (assumptions versus blocking points).

## Open points

- No open points.

## Build completion

**Date:** 2026-12-16

### Requirement

Hidden-mode `pending-publication-check` refuses only texts that carry identifying private
material: a requirement id anywhere, any other private token as a whole phrase of four or more
words, requirement names in the branch at any length, and private text in a script written
without spaces at any length. Ordinary prose that only shares short common words with private
names passes. A `publication-private` refusal names each surface and token class, never the
private text (#1052).

### Architecture decisions

- Words come from NFKC, lowercase and splitting on runs outside `[\p{L}\p{M}\p{N}]`; a token
  matches only as a contiguous word sequence, so substrings inside longer words never match.
- `MIN_PHRASE_WORDS = 4` for names, text lines and steps; requirement ids always block.
- The branch is checked by its uncapped slug segments (`uncappedSlug`, the `slugify`
  normalization without the 80-character cap) and by its word sequence; ids and requirement
  names block there at any length.
- Tokens containing Han, Hiragana, Katakana, Thai, Lao, Khmer or Myanmar characters keep the
  normalized substring match at any length on every surface (fail closed).
- Refusal precedence: machine lines refuse before `scan()`; then `scan()` failures; then record
  failures in scan order until the first match; after a match remaining records contribute
  matches only; finally `publication-private` with all collected matches.
- `publicationMatches` rebuilds `details.matches` from an allowlist (`surface`, `index` only for
  commits and comments, `class`), so no other field reaches the CLI caller.

### Affected files

- `src/scripts/dated-name-allocation.mjs`: exported `uncappedSlug`; `slugify` output unchanged.
- `src/scripts/requirement-deltas-hidden-core.mjs`: word matching, surfaces, precedence,
  `publicationMatches`.
- `src/scripts/requirement-deltas.mjs`: adds `details.matches` to `publication-private`
  refusals; usage comment.
- `src/shared/requirement-deltas.md`: matching rule, machine-line class and refusal details.
- `test/requirement-deltas-hidden-core.test.mjs`: 59 tests.

### Implementation details

The core builds a word form per surface (branch, title, body, each commit, each comment) and
classifies each private token as `id`, `requirement-name`, `requirement-text`, `scenario-name` or
`scenario-step`. Eligible tokens are matched as whole word sequences; the branch additionally
matches against its slug segments. The refusal is raised before the second `verifyPublication`,
as before. Two existing fixtures with a three-word name were lengthened to four words.

### Test results

- Phase 5 full suite in CI order on the complete change: `pnpm agent:check` passed;
  `pnpm test` 9483 tests, 0 failed, 98 skipped; `node build.mjs` passed;
  `pnpm test:distribution` passed.
- Review corrections afterwards were verified targeted: `pnpm agent:check` and `node build.mjs`
  passed; `test/requirement-deltas-hidden-core.test.mjs` 59/59; the four test files reading
  `requirement-deltas.md` 981/981; `pnpm test:workflow-contracts` has no mapped tests for the
  changed fragment (not covered, targeted).
- Behavioural eval verify for all five suites: no integrity errors; existing evidence debt
  (stale or absent scenarios) remains.

### Review result

One Node.js review with all severities, one incorporation pass, a scoped re-check and two
floor-hit full passes on the contract fragment. All findings were Notes; six were fixed and one
wording nit was closed (it fails closed). No open findings.

## Review findings

**Date:** 2026-12-16
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     6 |
| Open / Not implemented |     0 |
