# Stop hand-maintaining the Claude Code allow-rule counts in the docs

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Documentation (`effective-flow docs`)
**Doc category:** developer-guide
**Target path:** docs/developer-guide/configuration.md
**Issue:** #867

## Requirement

Setup writes one Claude Code allow rule per entry of `RULE_ENTRIES`
(`src/scripts/claude-settings-core.mjs`, defined at line 248; 86 entries at base `873ab7d8`). Their
total, and the size of each rule family, is typed by hand in several docs. Only
`src/shared/setup-allowlist.md` is bound to `RULE_ENTRIES.length` by a test. Every rule-adding pull
request therefore edits the same numbers in several unchecked docs. Two parallel rule-adding pull
requests conflict on them, and a missed edit drifts silently. The archived plans for #795
and #842 both carried these edits; #842 had to change "49 to 50" in three docs.

Goal: the docs no longer state any rule count that changes when a rule is added. Each place says
where the rules are listed instead. After the change, a pull request that adds an allow rule changes
a count only in `src/shared/setup-allowlist.md`, whose two count sentences stay bound by
`test/setup-allowlist-contract.test.mjs`.

The issue's preferred option 1 is taken (replace the numbers with count-free wording that points to
the list). Option 2 (bind the docs to the count with a test) would keep the merge conflict and is
not taken. Two decisions the issue left open were resolved by score (see "Decided by score"):

- The user guide links the developer-guide Configuration section, which in turn links the fragment.
  The developer guides link `src/shared/setup-allowlist.md` directly.
- The scope covers the total and the per-family counts in the three named docs and in
  `docs/developer-guide/configuration.md`, because the per-family counts drift the same way.

Limit: this removes count drift and count conflicts only. The hand-written operation-name lists for
the runtime-state, `config-resolve` and `conflict-validation` families stay in four docs, so a pull
request that adds a rule to one of those families still edits a list there, and two such pull
requests can still conflict on it. Only remote-tracker rule additions become doc-edit-free, because
the docs do not list those operations by name. Removing the lists is out of scope and can be a
follow-up issue.

Workflow: Documentation. The change touches only Markdown under `docs/`. No product, source, test or
build behaviour changes.

## Outcome checkpoint

**Primary source:** github.com/sebastian-software/effective-flow issue #867.
**Original outcome:** No doc outside `src/shared/setup-allowlist.md` hand-types an allow-rule count
that changes when a rule is added. Each affected place still says where the rules are listed.
`pnpm test:contracts` passes.
**Last evaluated attempt:** None; this is the fresh baseline.
**No-progress count:** 0
**Cumulative approach:** Count-free wording in four docs, pointing to the Configuration section or
to the setup fragment. No new test and no source change.
**Continuation decision:** None.

## Architecture decisions

- **Count-free wording instead of a binding test (issue option 1).** This removes both the drift and
  the merge conflict. A binding test (option 2) would catch drift but keep the conflict, which is the
  cost the issue reports.
- **`src/shared/setup-allowlist.md` keeps its count.** `test/setup-allowlist-contract.test.mjs`
  (lines 76–79) asserts `It writes ${RULE_ENTRIES.length} Claude Code allow rules` and
  ``the ${RULE_ENTRIES.length} `result.rules` ``. That makes it the one checked place for the count,
  and the shipped setup step needs it to describe the preview.
- **Link targets (decided by score).** `docs/user-guide/tools-setup.md` links
  `../developer-guide/configuration.md#claude-code-allow-rules`. Release delivery
  (`scripts/deliver-docs.mjs`, `rewriteDeveloperGuideLinks` in `build-lib.mjs`) rewrites that link
  to an absolute develop URL, so it still resolves on `main`, which carries no source tree. A direct
  `../../src/...` link from the user guide is not rewritten and would break on `main`.
  `docs/user-guide/worktree-and-delivery.md:45` is precedent for this link form. The developer
  guides exist only on `develop`, so they link `../../src/shared/setup-allowlist.md` directly, as
  `docs/developer-guide/configuration.md:159` already does. The fragment names the remote-tracker
  family only as a class, so build-system.md, architecture.md and configuration.md also link
  `../../src/scripts/claude-settings-core.mjs`, which holds `RULE_ENTRIES` and the closed
  `REMOTE_TRACKER_READ_OPERATIONS` list (line 159), and say what each source holds.
- **Scope covers per-family counts too (decided by score).** A rule added to one family (for
  example a new read-only remote-tracker operation) changes that family's number as well as the
  total. Removing only the total would leave the same conflict on "50", "four" and "twenty-eight".
- **Structural and historical numbers stay.** These do not change when a rule is added:
  - "four families" (architecture.md:1179) counts helper scripts, not rules;
  - "an earlier release's six rules" in configuration.md is history;
  - "the then-current 86-line contract" (architecture.md:300) is an unrelated measurement;
  - the measured counts in `docs/developer-guide/claude-code-allowlist-evidence.md` and
    `docs/concept/2026-10-29-runtime-state-cli.md` are history;
  - so are `CHANGELOG.md` and the archived plans.
- **Hand-written operation-name lists stay.** They are a separate maintenance cost. The issue scopes
  only the counts, and removing the lists would take a larger rewrite of four passages.
- **No new regression test.** The issue's option 1 acceptance has no test. A negative guard ("no
  number before 'rules'") would be a fragile prose regex across four large guides. The reviewer of
  a rule-adding pull request will see a reintroduced count, because no other place needs one.

## Affected files

| File                                    | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/user-guide/tools-setup.md`        | Section "Allow rules (Claude Code)", lines 275–286. Drop "86". Replace the family counts "four for `config-resolve`", "50 for the remote tracker's read-only operations" and "four for `conflict-validation`" with count-free wording ("one for each …"). Add one sentence that links `../developer-guide/configuration.md#claude-code-allow-rules` as the place where every rule family is listed.                                                                                                                                                                                       |
| `docs/developer-guide/build-system.md`  | Lines 1397–1398: replace "The twenty-eight allowlisted ones, `lock acquire`, …" with count-free wording ("The allowlisted ones, …"); the count drifted before (#819 changed it from twenty-five). Line 1560: replace "the 86 rules for the absolute `<skill-root>` path" with wording that names every rule of `RULE_ENTRIES`, links `../../src/scripts/claude-settings-core.mjs` for the full list and `../../src/shared/setup-allowlist.md` for the family description. Keep the existing Configuration link at line 1570.                                                              |
| `docs/developer-guide/architecture.md`  | Lines 1179–1181. Drop "86" and "twenty-eight", and replace "the 50 read-only `remote-tracker` operations" with "the read-only `remote-tracker` operations". Keep "four families" and the operation lists, and add links to `../../src/scripts/claude-settings-core.mjs` (full list) and `../../src/shared/setup-allowlist.md` (family description) beside the existing Configuration link at line 1182. Line 300 stays unchanged.                                                                                                                                                         |
| `docs/developer-guide/configuration.md` | Section "Claude Code allow rules", lines 135–136. Replace "the four read-only `conflict-validation.mjs` operations" and "the 50 read-only `remote-tracker.mjs` operations" with count-free wording. Beside the section's existing source link to `src/shared/setup-allowlist.md` (line 159), add a link to `../../src/scripts/claude-settings-core.mjs` that says it holds the full rule list (`RULE_ENTRIES`), so a reader arriving from the user guide can reach the remote-tracker operations. The anchor the anchor `#claude-code-allow-rules` (heading at line 124) must not change. |

## Implementation details

### Approach

1. Re-read the four passages at the current tree, because line numbers can move after the base
   commit. Find each passage by its sentence, not by its line number.
2. `docs/user-guide/tools-setup.md`: rewrite the opening sentence of "Allow rules (Claude Code)" so
   it says, without a total, that setup can write one allow rule for each non-destructive or
   bounded helper operation (the class wording configuration.md:126 already uses; the passage does
   not list the remote-tracker operations by name, so "each operation listed below" would be
   false).
   Rewrite the three family clauses as "one for each" or "one each for" phrases that keep their
   operation names. Add one sentence after the family list (or at the end of the paragraph) that
   links the developer-guide Configuration section as the place where every rule family is listed.
   Keep the rest of the paragraph (bounds, risks, never-allowlisted operations) unchanged.
3. `docs/developer-guide/build-system.md`: in the runtime-state helper paragraph, drop
   "twenty-eight" from "The twenty-eight allowlisted ones". In the `harness allow-rules` bullet, replace the counted
   phrase with wording such as "every rule of `RULE_ENTRIES` in
   [`src/scripts/claude-settings-core.mjs`](../../src/scripts/claude-settings-core.mjs), described
   by family in [`src/shared/setup-allowlist.md`](../../src/shared/setup-allowlist.md), for the
   absolute `<skill-root>` path". This phrase is an illustration; any count-free wording that names
   both sources and what each holds is acceptable.
4. `docs/developer-guide/architecture.md`: in the paragraph starting "Prose no longer replays the
   protocol", rewrite "can write 86 non-destructive or bounded rules, in four families
   (twenty-eight runtime-state helper operations …, the 50 read-only `remote-tracker` operations …)"
   as count-free wording, for example "can write one rule for each non-destructive or bounded
   helper operation, in four families (the runtime-state helper operations …, the read-only
   `remote-tracker` operations …)". Add the same two source links as in step 3 next to the existing
   Configuration link.
5. `docs/developer-guide/configuration.md`: drop "four" and "50" from the two family phrases, and
   add the `claude-settings-core.mjs` link beside the existing source link at the end of the
   section.
6. Run `pnpm format` (oxfmt) on the touched files, or check them with `pnpm agent:check`.
7. Run the search in the validation plan and confirm that no rule count remains outside
   `src/shared/setup-allowlist.md` and the excluded historical files.

### Edge cases

- The user-guide link must resolve on `develop` (relative link) and on `main` (rewritten by
  delivery). Use exactly the `](../developer-guide/configuration.md#claude-code-allow-rules)` form,
  because `rewriteDeveloperGuideLinks` matches `](../developer-guide/`.
- The anchor `#claude-code-allow-rules` comes from the heading "Claude Code allow rules" in
  configuration.md:124. If that heading is renamed, update all three links (the new one in
  tools-setup.md, architecture.md:1182 and build-system.md:1570).
- oxfmt does not rewrap prose here (`.oxfmtrc.json` sets no `proseWrap`); any reflow by hand only
  changes whitespace, and the existing tests that
  read `docs/user-guide/tools-setup.md` (`test/session-contracts.test.mjs`, other sections) compare
  flattened prose of other sections.
- If a rule is added on `develop` before this lands, the numbers to remove may have changed (for
  example 87 or 51). Remove whatever number is present; the change itself needs no number.

## Acceptance criteria

- [ ] `docs/user-guide/tools-setup.md`, `docs/developer-guide/build-system.md`,
      `docs/developer-guide/architecture.md` and `docs/developer-guide/configuration.md` contain no
      hand-typed allow-rule total and no per-family rule or operation count, including
      build-system.md:1397–1398. Check: the joined-line search and the literal checks in the validation
      plan return no count from these files, apart from the excluded structural and
      historical numbers ("four families", "six rules", "86-line contract").
- [ ] Each changed place still says where the rules are listed:
  - tools-setup.md links `../developer-guide/configuration.md#claude-code-allow-rules`;
  - build-system.md and architecture.md link `../../src/scripts/claude-settings-core.mjs` and
    `../../src/shared/setup-allowlist.md`;
  - configuration.md keeps its link to `src/shared/setup-allowlist.md` and adds one to
    `../../src/scripts/claude-settings-core.mjs`.
- [ ] `src/shared/setup-allowlist.md`, `src/scripts/claude-settings-core.mjs` and
      `test/setup-allowlist-contract.test.mjs` are unchanged (`git diff --stat` lists only the four docs
      and the plan).
- [ ] `pnpm agent:check`, `pnpm test:contracts` and `node build.mjs` pass on the final tree.

## Validation plan

- Search the four docs for remaining counts. A line-based grep misses counts whose noun wraps to
  the next line and phrases that name a `.mjs` file, so join each file into one line before
  searching (for example with `tr '\n' ' '`), and review every hit against the excluded structural
  and historical numbers. In addition, search the four docs for the literals `86 `, `50 `,
  `twenty-eight`, `four for` and `four read-only`, and confirm that no remaining hit is a rule or
  operation count (these large guides use some of the literals for unrelated figures). Every one of the ten counts known
  at base `873ab7d8` must be gone:
  - tools-setup.md: 86, "four for `config-resolve`", 50, "four for `conflict-validation`";
  - build-system.md: "twenty-eight allowlisted ones", 86;
  - architecture.md: 86, twenty-eight, 50;
  - configuration.md: "four read-only", 50.
- Confirm that each new link target exists: the heading "Claude Code allow rules" in
  `docs/developer-guide/configuration.md`, and the files `src/shared/setup-allowlist.md` and
  `src/scripts/claude-settings-core.mjs`.
- Run `pnpm agent:check`.
- Run `pnpm test:contracts` (includes `test/setup-allowlist-contract.test.mjs`).
- Run `node build.mjs`. CI runs it, and its guards scan the user-guide files (consumer-docs and
  retired-config guards) and the developer guides (brand guard).
- Run `node --test test/session-contracts.test.mjs test/workflow-contracts.test.mjs
test/focus-contracts.test.mjs test/capture-contract.test.mjs`. These read or name the touched
  docs; none of their pins overlaps the count passages, and the run confirms that.
- Review `git diff` by hand. Only the four docs change, and the rewritten sentences keep every
  non-count statement (bounds, risks, never-allowlisted operations).

## Assumptions and open points

- Assumption (verified): no test reads the count sentences of the four docs. The only count
  assertion is `test/setup-allowlist-contract.test.mjs:76–79`, which reads
  `src/shared/setup-allowlist.md` only.
- Assumption (verified): `rewriteDeveloperGuideLinks` rewrites `](../developer-guide/…)` links in
  `docs/user-guide/**/*.md` to absolute develop URLs and leaves `../../src/…` links untouched.
- Assumption: no docs link checker runs in CI. None was found in `package.json`, `.github/` or
  `mise.toml`, so the new links are checked by hand as in the validation plan.
- Legacy plans: none in old `NNNN-` format were migrated; this unattended run skips migration.

### Decided by score

<!-- effective-flow-scored-decisions:begin v1 -->

```json
[
  {
    "site": "S-CLR",
    "question": "Where should the three docs point instead of stating the allow-rule count?",
    "options": [
      "All three link src/shared/setup-allowlist.md",
      "User guide links the Configuration section, developer guides link the fragment",
      "User guide names the setup preview, developer guides link the fragment"
    ],
    "scores": [
      {
        "label": "All three link src/shared/setup-allowlist.md",
        "score": 4,
        "reason": "The two developer-guide links resolve, but the tools-setup.md link stays a relative src path that delivery does not rewrite, so it is broken on main, the branch user-guide readers see."
      },
      {
        "label": "User guide links the Configuration section, developer guides link the fragment",
        "score": 8,
        "reason": "Every link resolves because delivery rewrites the user-guide link to the Configuration section into an absolute develop URL; its edge over the preview option is that readers can see the rule families and reach the full list before they run setup."
      },
      {
        "label": "User guide names the setup preview, developer guides link the fragment",
        "score": 7,
        "reason": "There is no link to break and it points users to the preview that lists every rule before writing, but a reader cannot see the list without running the setup allowlist step."
      }
    ]
  },
  {
    "site": "S-CLR",
    "question": "Which hand-typed counts does the plan remove from the docs?",
    "options": [
      "Total allow-rule count only",
      "Total plus per-family counts in the three named docs",
      "Total plus per-family counts in the three named docs and configuration.md"
    ],
    "scores": [
      {
        "label": "Total allow-rule count only",
        "score": 3,
        "reason": "This meets the literal first acceptance criterion but leaves the per-family numbers in place, so a PR that adds a rule to one of those families still edits those numbers in several docs and keeps the conflict the issue wants removed."
      },
      {
        "label": "Total plus per-family counts in the three named docs",
        "score": 6,
        "reason": "It removes the drift from the three named passages, but the same family counts in configuration.md still change with every rule added to those families, so a rule-adding PR still edits a count outside src/shared/setup-allowlist.md."
      },
      {
        "label": "Total plus per-family counts in the three named docs and configuration.md",
        "score": 9,
        "reason": "This is the only option under which a rule-adding PR changes a count only in src/shared/setup-allowlist.md, as the #842 plan edits across all four docs show; its edge over option 2 is configuration.md, a small doc-only addition within the issue scope."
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
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         1 |    1 |

### Findings

Deep plan review (2026-11-28, `plan-review`, via `effective-delivery`); every finding is
incorporated:

- Maintainability, Important: the user-guide path (tools-setup → Configuration → fragment) never
  reached the list of remote-tracker operations. configuration.md now also links
  `src/scripts/claude-settings-core.mjs`; affected files, approach step 5, acceptance criterion 2
  and the link check were updated.
- Maintainability, Note: the suggested wording "each operation listed below" / "per listed
  operation" would be false, since the remote-tracker operations are not listed by name. The
  approach now uses the class wording "each non-destructive or bounded helper operation".
- Testability, Note: the validation plan did not run `node build.mjs` (CI's doc guards) or every
  test that reads the touched docs. Both were added, and `node build.mjs` joins the last acceptance
  criterion.

### Review history (2026-11-28, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         1 |    2 |

#### Findings

Internal review (gap analysis and plan review via `effective-delivery`); every finding was
incorporated:

- Scope, Important: the runtime-state family count "twenty-eight allowlisted ones" in
  build-system.md:1397–1398 was missing from the plan. Added to the affected files, the approach and
  the first acceptance criterion.
- Testability, Important: the line-based validation grep missed wrapped counts and phrases naming a
  `.mjs` file. Replaced with a joined-line search plus literal checks, and the ten known counts are
  listed.
- Maintainability, Important: the fragment describes the remote-tracker family only as a class, so
  the developer-guide pointers now also link `src/scripts/claude-settings-core.mjs`, which holds the
  full list.
- Maintainability, Note: the Requirement overstated the conflicts removed. It now states that the
  operation-name lists stay and can still conflict.
- Maintainability, Note: the anchor edge case named three links but said "both". Corrected.

## Open points

- No open points.

## Test results

Run on 2026-11-28 in the delivery worktree through the project runner (`effective-flow-node24`
environment, Node 24, pnpm 12.5.1):

- `pnpm test:contracts`: passed (20 tests).
- `node build.mjs`: passed; all three targets built and every guard passed.
- `node --test test/session-contracts.test.mjs test/workflow-contracts.test.mjs
test/focus-contracts.test.mjs test/capture-contract.test.mjs`: passed (715 tests).
- `pnpm agent:check`: the four changed docs are formatted; the plan file was formatted with
  `pnpm format` before the commit.
- Joined-line count search over the four docs: none of the ten known counts remains. The remaining
  number hits are structural or historical ("an earlier release's six rules") or unrelated.
- Link targets: the heading "Claude Code allow rules" in `docs/developer-guide/configuration.md`,
  `src/shared/setup-allowlist.md` and `src/scripts/claude-settings-core.mjs` all exist.
- `git diff --stat`: only the four docs and this plan change; `src/shared/setup-allowlist.md`,
  `src/scripts/claude-settings-core.mjs` and `test/setup-allowlist-contract.test.mjs` are unchanged.

The full `pnpm test` suite and `pnpm test:distribution` were left to CI: the change touches only
Markdown under `docs/`, which no distribution source loads.

## Review findings

The documentation workflow has no review phase. The orchestrator checked the diff by hand against
the plan: every count is removed, every non-count statement (bounds, risks, never-allowlisted
operations, operation-name lists) is kept, and the new links use the forms the plan prescribes. No
findings.
