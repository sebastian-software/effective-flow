# Match router tool names case-insensitively and suggest the closest tool for typos

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #937

## Requirement

The router's dispatch rule (`src/SKILL.md`, "Dispatch rule", rules 1 and 2) accepts only an exact
tool name. Any other first argument falls under rule 1: the router prints the grouped catalog and
stops. Observed: `effective-flow Plan 130` printed the catalog although the user meant `plan`; the
only difference was the capital letter.

Issue #937 (open) asks for three behaviors:

1. **Case-insensitive tool names.** `Plan`, `PLAN` and `plan` select the same tool. This covers
   every exposed tool and every deprecated alias (`PR-Review` reaches `pr-review`).
2. **Typo suggestion with confirmation.** When the first argument is no tool name but close to
   exactly one, the router names that tool and asks for confirmation. It runs the tool only after a
   yes, with the remaining arguments unchanged.
3. **No match.** With no close tool, or several equally close ones, the router keeps today's
   behavior and does not guess.

Rule 1's guarantee "Do not guess which tool might be meant" stays in force for execution: a guess
may be proposed, never run unconfirmed. Decisions taken in this planning run:

- Closeness is deterministic and computed by a runtime helper, never judged by the model:
  Damerau edit distance (optimal string alignment) with a length-dependent threshold, plus a unique
  prefix rule.
- Several equally close tools produce one "Close matches" line before the grouped catalog, with no
  question and nothing run.

Workflow recommendation: Feature, because the router gains a new user-visible behavior and a new
shipped runtime helper.

## Outcome checkpoint

**Primary source:** GitHub issue sebastian-software/effective-flow#937, planned against
`origin/develop` at `d1f9e6d0`.
**Original outcome:** Case-folded tool names dispatch directly; a unique close typo is proposed and
runs only after confirmation; everything else prints the catalog as today. Non-interactive runs
never execute a corrected tool.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Router prose for case folding, a deterministic `tool-name-suggest` helper
for unknown names, and a build-generated tool-name list.
**Continuation decision:** None.

## Architecture decisions

- **Case folding stays in router prose, without a helper call.** Tool names and alias names are
  lowercase kebab-case, so lowercasing the first argument and comparing it exactly is unambiguous.
  A valid name, in any case, therefore costs no extra tool call; the helper runs only on the
  unknown-name path.
- **Closeness is computed by a shipped helper, not by the model.** A new thin CLI
  `src/scripts/tool-name-suggest.mjs` over a pure `src/scripts/tool-name-suggest-core.mjs`
  follows the existing thin-CLI pattern (`triage.mjs` over `triage-core.mjs`): one operation named
  in argv, one JSON object on stdin, one `{ ok, operation, data }` envelope, nonzero exit on
  failure. This makes the issue's acceptance examples testable and identical across harnesses.
- **The candidate list is generated at build time, never hand-written or typed by the model.**
  `build.mjs` writes a small JSON file (working name `router-tool-names.json`) into every target's
  `scripts/` directory, next to the helper. It holds `EXPOSED_TOOLS` and `DEPRECATED_TOOL_ALIASES`
  (alias → replacement). This follows the pattern of `model-selection-contract.json`
  (`build.mjs` around lines 230 and 2184–2200, read by `model-selection-core.mjs:78` via
  `import.meta.url`). Generating it from the same constants as the catalog prevents drift.
- **Closeness rule (deterministic, in this order):**
  1. Normalize the input: trim and lowercase.
  2. Exact match against tools or aliases: outcome `exact`. This is defensive; the router only
     calls the helper after its own case-folded comparison has failed.
  3. Distance match: compute the OSA distance to every tool and alias name. The threshold is 1
     for inputs of up to 4 characters and 2 for longer inputs. An alias candidate resolves to its
     replacement tool, so a typo of `pr-review` suggests `merge-gate`, not the deprecated name.
     Deduplicate by resolved tool. Exactly one resolved tool at the minimum distance gives
     `suggestion`. Several give `ambiguous`, with the tied candidates.
  4. Only when no name is within the threshold, try the prefix rule against exposed tools only
     (an alias is reachable by distance, never by prefix): the input is at least 3 characters and
     a prefix of exactly one exposed tool, so `merge` gives `merge-gate`. Several prefix hits give
     `ambiguous`. Semantically weak prefix hits such as `issue` → `issue-buddy` are acceptable
     because a suggestion never runs without confirmation.
  5. Otherwise the outcome is `none`.
- **Threshold rationale.** At distance 2, short names such as `pr`, `fix` and `docs` would match
  many unrelated words. The issue's examples all stay within the threshold: `paln` → `plan`
  (one transposition), `reveiw` → `review` (one transposition), `merge-gat` → `merge-gate` (one
  deletion).
- **The router question is prose, not an `ask` fence.** The router body is rendered through
  `resolveIncludes` only (`build.mjs:2034`); `ask` fences are transformed in tool files, not in the
  router. The router has no question today. A short prose question keeps the router thin and needs
  no new build transform.
- **No new router budget mechanism.** The router carries no `contextBudget`
  (`test/context-budget.test.mjs` forbids one), but its text is paid on every invocation, including
  catalog-only ones (`docs/developer-guide/architecture.md:87`). The new dispatch text stays a few
  sentences; mechanics live in the helper.

## Affected files

| File                                                                           | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/SKILL.md`                                                                 | Extend "Dispatch rule", keeping the numbering and meaning of rule 1 (catalog) and rule 2 (read exactly one tool file), which the generated alias clause cites by number (`build-lib.mjs:5413`): case-folded exact match; on an unknown name, call the helper; outcome handling (`suggestion` asks for confirmation, `ambiguous` adds a close-matches line before the catalog, `none` prints the catalog); non-interactive stop. Rule 1's no-guess guarantee restated as "never run unconfirmed".                                  |
| `src/scripts/tool-name-suggest-core.mjs`                                       | New pure core: normalization, OSA distance, threshold, alias resolution, prefix rule, outcome object; loads the generated name list via `import.meta.url`, with an injectable list for tests.                                                                                                                                                                                                                                                                                                                                     |
| `src/scripts/tool-name-suggest.mjs`                                            | New thin JSON CLI, operation `suggest`, input `{ "input": "<first argument>" }`; same shape as `triage.mjs`.                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `build.mjs`                                                                    | Add both scripts to `RUNTIME_SCRIPT_FILES`; generate `router-tool-names.json` per target from `EXPOSED_TOOLS` and `DEPRECATED_TOOL_ALIASES`, the same way `model-selection-contract.json` is written (no self-comparing build guard).                                                                                                                                                                                                                                                                                             |
| `test/tool-name-suggest.test.mjs`                                              | New unit tests for the core and for `main()` with injected io.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `test/workflow-contracts.test.mjs`                                             | Contract test on the `src/SKILL.md` dispatch section: it names case-insensitive matching, the helper, and the invariant that a suggested tool never runs without confirmation.                                                                                                                                                                                                                                                                                                                                                    |
| `scripts/distribution-smoke.mjs`                                               | Mandatory: add both scripts to its own hard-coded `RUNTIME_SCRIPT_FILES` list (line 34; `assertSameMembers` at 776–782 fails otherwise) and add an explicit per-target check for `router-tool-names.json` beside the generated-JSON checks (795–800). It compares `tools` with the shipped router's `argument-hint` (built from `EXPOSED_TOOLS`) and `aliases` with `TOOL_ALIASES` in `src/scripts/config-resolve-core.mjs:237` (kept equal to `DEPRECATED_TOOL_ALIASES` by `build.mjs:975-981`); `build.mjs` cannot be imported. |
| `src/scripts/claude-settings-core.mjs`                                         | Add `tool-name-suggest` (operation `suggest`) to the allowlisted helper rules and update its header comment's rule-shape list.                                                                                                                                                                                                                                                                                                                                                                                                    |
| `test/claude-settings*.test.mjs`, `test/effective-flow-state-harness.test.mjs` | Cover the new rule shape in writing (`harness allow-rules`) and in the `setup-status` report.                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/shared/setup-allowlist.md`                                                | Name the new helper rule wherever the allowlisted helpers are listed.                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `docs/developer-guide/configuration.md`                                        | Line 162 area: list the new allow rule.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `test/execution-profile-contract.test.mjs`                                     | Mandatory: add both scripts to `EXPECTED_RUNTIME_SCRIPTS` (line 140, checked at 975–983) and `router-tool-names.json` to the per-target `scripts/` inventory (1111–1126).                                                                                                                                                                                                                                                                                                                                                         |
| `docs/developer-guide/architecture.md`                                         | Line 77 ("With no `<tool>` or an unknown one …"): describe case folding and the confirmed suggestion.                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `docs/user-guide/getting-started.md`                                           | Line 199: same correction for users.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `docs/developer-guide/build-system.md`                                         | Document the generated tool-name list next to the `{{TOOL_LIST}}` and alias guard sections (around lines 860–873), naming the distribution smoke check as its drift guard.                                                                                                                                                                                                                                                                                                                                                        |
| `docs/developer-guide/release-and-installation.md`                             | Add the helper pair and `router-tool-names.json` to the shipped-helper and generated-file list (lines 530–540).                                                                                                                                                                                                                                                                                                                                                                                                                   |

## Implementation details

### Approach

1. **Core.** Implement `tool-name-suggest-core.mjs` as a pure function of the input string and a
   `{ tools, aliases }` list. It returns `outcome` (`exact` | `suggestion` | `ambiguous` | `none`),
   `tool` for `exact`/`suggestion`, `matchedName` (the alias name when an alias matched) and
   `candidates` (sorted, resolved tool names) for `ambiguous`. Bound the input length (for example
   64 characters, beyond which the outcome is `none`) and accept only a string; anything else
   returns a structured `INVALID_INPUT` error.
2. **CLI.** Implement `tool-name-suggest.mjs` with the `triage.mjs` shape: unknown operation
   refused before stdin is read, bounded stdin, `main(argv, io)` export, entry guard. A missing or
   malformed generated list returns a structured error rather than an empty candidate set.
3. **Build.** Add both files to `RUNTIME_SCRIPT_FILES` (an unlisted script is silently never
   shipped). Write `router-tool-names.json` (`schemaVersion`, `tools`, `aliases`) beside the copied
   scripts in every target, the same way the model-selection contract is written. A stale or
   missing file in a target is caught by the distribution smoke check, not by a build-time
   self-comparison.
4. **Router.** Restructure `src/SKILL.md`'s "Dispatch rule" into three numbered rules, keeping
   the numbers and meanings of rules 1 and 2 that the generated alias clause cites
   (`build-lib.mjs:5408-5412`):
   - **Rule 1 (catalog):** no `<tool>`, or rule 3 ends without a confirmed tool: print the grouped
     catalog and run nothing.
   - **Rule 2 (one tool file):** the lowercased first argument equals an exposed tool, or rule 3
     confirmed a tool: read `tools/<name>.md` where `<name>` is always the canonical lowercase
     name (from the fold or the helper's `tool`), never the typed spelling, and pass the remaining
     arguments byte for byte. A lowercased first argument equal to a deprecated alias follows the
     alias clause rendered by `{{DEPRECATED_ALIASES}}` with the lowercase alias name. No question,
     no notice.
   - **Rule 3 (unknown name):** only if the first argument matches `^[A-Za-z0-9._-]{1,64}$`, run
     the helper once with it, as one bare command per the router's "Rules" bullet; any other first
     argument (quote, `$`, backtick, whitespace, newline or longer than 64 characters) never
     enters the shell and goes to rule 1. Act on the outcome:
     - `exact` (defensive, if the fold missed): rule 2 without a question; when `matchedName` is
       an alias, follow the alias clause for that alias so its deprecation notice still appears.
     - `suggestion`: if the arguments carry any `Run state:` line (defined values `gated`,
       `non-interactive`, `relayed`; `delegation-envelope-core.mjs:142`), never run the tool:
       output the suggestion with its rerun invocation, which a caller can relay or re-invoke,
       and stop. Otherwise ask once in prose in the client-surface invocation syntax, for example
       "Did you mean `/effective-flow plan`?" (the portable target takes the syntax from the
       existing invocation guidance), and end the turn; nothing runs without a reply. Only an
       unambiguous yes leads to rule 2 with the original remaining arguments; any other reply,
       including "no, I meant …" or added arguments, leads to rule 1.
     - `ambiguous`: one line "Close matches: …" with the candidates in invocation syntax, then
       rule 1. Ask nothing.
     - `none`, a helper error or a failed call: rule 1. The helper never blocks the catalog.
       Keep "Do not read any further tool files" and the single-tool-file rule unchanged. The confirmed
       tool's file is the only one read, and the helper is not a tool file.
5. **Claude allow rule.** Add `tool-name-suggest` with its single operation `suggest` to
   `RULE_SCRIPTS` / the rule entries in `src/scripts/claude-settings-core.mjs`, so setup's
   `harness allow-rules` writes `Bash(node <skillRoot>/scripts/tool-name-suggest.mjs suggest *)`.
   The helper is read-only and rejects any argv beyond its operation, which keeps the trailing `*`
   safe, as for the existing helpers. Existing projects pick the rule up when they rerun setup's
   allowlist step; the `setup-status` probe reports it as missing until then. Before that, the
   typo path shows a permission prompt in Claude Code; that is accepted.
6. **Tests and guards.** See the validation plan.
7. **Docs.** Update the guide locations in the table above. Edit `README.md.src` only if its
   "Thin router" text (line 51) states the exact-name restriction; if it does, regenerate with
   `mise run readme:write`.

### Edge cases

- `effective-flow Plan 130`: case-folded exact match; runs `plan` with `130`. No question and no
  helper call.
- `effective-flow PR-Review 12`: case-folded alias match; follows the deprecated alias clause.
- `effective-flow pr-reveiw 12`: distance 1 to the alias `pr-review`. Suggests `merge-gate`, the
  resolved replacement.
- `effective-flow re`: 2 characters, threshold 1, no tool within it, and the input is below the
  prefix minimum. Outcome `none`: catalog.
- `effective-flow merge`: no name within distance 2, unique prefix of `merge-gate`. Outcome
  `suggestion`.
- Accepted quirks of distance-before-prefix (harmless, since every suggestion needs a yes, and
  pinned as core test cases): `plan-i` suggests `plan` (distance 2) although it is a unique prefix
  of `plan-issue`; `plan-is` suggests `plan-issue`; `p` suggests `pr` (distance 1).
- A typed `Plan` reads `tools/plan.md`, never `tools/Plan.md`; this matters on case-insensitive
  file systems such as macOS, where the wrong reading would succeed silently.
- A reply such as "no, I meant review" or "yes, but with 131": not an unambiguous yes, so the
  catalog. The user reinvokes.
- `effective-flow 937` (number as first argument): outcome `none`: catalog. No issue is inferred.
- `effective-flow "it's"` or a first argument with `$(`, a backtick or a newline: fails the
  argument pattern, the helper is not called, catalog.
- `effective-flow issue`: unique prefix of `issue-buddy`; suggested, runs only after a yes.
- Equal-distance tie between two tools: `ambiguous`, close-matches line plus catalog.
- The user declines the suggestion: catalog. The declined tool is not loaded.
- Helper missing (for example a stale install) or nonzero exit: catalog, exactly as today.
- An argument after a confirmed suggestion is passed through byte for byte, including its case.

## Acceptance criteria

- [ ] `effective-flow Plan 130` runs `plan` with the argument `130` without a question or a helper
      call. `PLAN`, `plan` and `PR-Review` behave the same for their tools.
- [ ] `effective-flow paln 130` asks "Did you mean `<invocation> plan`?", where `<invocation>` is
      the rendered syntax of the target: `/effective-flow` in native Claude, `$effective-flow` in
      native Codex, and the client-surface syntax in the portable target (`$effective-flow` in
      T3 Code). On yes it runs `plan` with `130`; on no it prints the grouped catalog.
- [ ] The core returns `suggestion` → `plan` for `paln`, `review` for `reveiw`, `merge-gate` for
      `merge-gat`, `merge` and `pr-reveiw`, `none` for `re`, `937` and `xyz`, and `ambiguous` with
      both candidates for a constructed equal-distance tie in a fixture list.
- [ ] An unknown name with no close match prints the catalog exactly as today.
- [ ] A run carrying any `Run state:` line (`gated`, `non-interactive`, `relayed`) never executes a
      corrected tool.
      It outputs the suggestion and stops.
- [ ] A first argument outside `^[A-Za-z0-9._-]{1,64}$` never reaches the helper and prints the
      catalog.
- [ ] After setup's allowlist step, the helper call runs without a Claude Code permission prompt:
      `harness allow-rules` writes the `tool-name-suggest.mjs suggest *` rule and `setup-status`
      reports it.
- [ ] Both helper files and `router-tool-names.json` ship in the Claude, Codex and portable
      targets, and `pnpm test:distribution` fails when the shipped list diverges from
      `EXPOSED_TOOLS` or `DEPRECATED_TOOL_ALIASES`.
- [ ] CI's sequence passes: `pnpm agent:check`, `pnpm test`, `node build.mjs` and
      `pnpm test:distribution`.

## Validation plan

- `test/tool-name-suggest.test.mjs`: the core cases from the acceptance criteria and the accepted
  quirks from Edge cases, against the real generated list. On the injectable fixture list: the
  threshold boundary (a 4-character input at distance 2 gives `none`, a 5-character input at
  distance 2 gives `suggestion`), the equal-distance tie, alias-to-replacement resolution, the prefix minimum length,
  deduplication when an alias and its replacement both match, invalid input, and `main()` with
  injected io for the envelope and the unknown-operation refusal.
- `test/workflow-contracts.test.mjs`: a test named for its invariant ("the router never runs a
  suggested tool without confirmation"). It asserts that the dispatch section names case-folded
  matching, the `tool-name-suggest` helper and the confirmation requirement. The existing
  `{{DEPRECATED_ALIASES}}` placeholder test stays green. It also asserts the argument-pattern
  gate before the helper call, the stop on any `Run state:` line, that rules 1 and 2 keep their
  numbers and meanings (catalog; one tool file), and that dispatch uses the canonical lowercase
  name.
- Core test case `issue` → `suggestion` `issue-buddy`, documenting that weak prefix hits are
  accepted only through confirmation.
- Distribution smoke: both scripts in its runtime list, and `router-tool-names.json` present in
  every target, `tools` equal to the shipped `argument-hint` and `aliases` equal to `TOOL_ALIASES`.
- `test/execution-profile-contract.test.mjs`: updated script and per-target inventories.
- Claude settings tests: the new allow-rule shape is written and reported.
- Eval evidence: `src/SKILL.md` and `scripts/*` are in the load set of all five eval suites, so
  their evidence becomes stale and CI's "Behavioural eval evidence" step reports freshness debt.
  Accepted under `docs/adr/pragmatic-test-release-policy.md`; no new model runs for this change.
- CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`, run
  through `t3-project` per the host runtime instructions.
- Manual check after `./local-link.sh` (native targets): `/effective-flow Plan`,
  `/effective-flow paln` (yes and no) and `/effective-flow zzz` in Claude Code, plus
  `$effective-flow paln` in Codex. The T3 Code surface syntax with a Claude provider needs the
  portable target (`./install-skill.sh local` does not install it; use a portable install).

## Assumptions and open points

- Assumption: a delegated router invocation is recognized only by a `Run state:` line in the
  arguments; the router has no other unattended signal today. A prose question that gets no reply
  runs nothing, so no further detection is needed. Autopilot and delegated runs invoke tool files
  directly with valid names, so they are unaffected.
- Verified: `scripts/shard-tests-core.mjs` needs no change (an unweighted test file defaults to a
  fixed weight).
- Deliberately excluded: fuzzy matching inside tool arguments, configurable thresholds, and a
  question among several tied candidates (decided: list, then catalog).

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    2 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    5 |
| Testability     |        0 |         2 |    4 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         2 |    1 |

### Findings

Gap analysis (Phase 4) findings were incorporated before this review: argument-pattern gate
before the shell call, mandatory distribution-smoke list update, dropped self-comparing build
guard, `Run state:` handling, prefix rule limited to exposed tools, surface-syntax criterion.

- Testability, Important: `test/execution-profile-contract.test.mjs` keeps its own runtime-script
  and per-target inventories and was missing. Incorporated in Affected files and Validation plan.
- Maintainability, Important: the generated alias clause cites dispatch rules 1 and 2 by number.
  Incorporated: the rewrite keeps their numbering and meaning.
- Testability, Important: the smoke check named no independent comparison source. Incorporated:
  shipped `argument-hint` and `TOOL_ALIASES`.
- Error cases, Note: `interactive` is no defined `Run state:` value. Incorporated: any `Run state:`
  line stops with the suggestion.
- Error cases, Note: the router did not handle the helper's `exact` outcome. Incorporated:
  dispatch without a question.
- Maintainability, Note: `release-and-installation.md` was missing and the `build-system.md` row
  named a dropped guard. Incorporated.
- Testability, Note: `local-link.sh` cannot show T3 Code syntax with a Claude provider.
  Incorporated: manual-check scope corrected.

Deep interactive review (Phase 6b), same run:

- Architecture, Important: case folding did not say that the tool file is read under the canonical
  lowercase name. Incorporated in Approach rule 2, Edge cases and the contract test.
- Maintainability, Important: Approach replaced the numbered rules that the alias clause cites.
  Incorporated: three numbered rules, with rules 1 and 2 unchanged in meaning and a contract test.
- Error cases, Important: the helper call would raise a Claude Code permission prompt on every
  unknown name. Decided: add a `tool-name-suggest.mjs suggest *` allow rule (Approach step 5).
- Error cases, Note: replies other than a clear yes or no were undefined. Incorporated: only an
  unambiguous yes runs; anything else prints the catalog.
- Error cases, Note: the "host offers no way to ask" clause was untestable. Removed; a question
  without a reply runs nothing.
- Architecture, Note: `relayed` was described as unable to reach the user. Reworded: the stop
  output is a relayable suggestion.
- Error cases, Note: `exact` for an alias was ambiguous. Incorporated: the alias clause applies.
- Testability, Note: the surface-syntax criterion is now scoped by target.
- Architecture, Note: distance-before-prefix quirks (`plan-i`, `p`) are now accepted and pinned in
  tests.
- Testability, Note: eval freshness debt from editing `src/SKILL.md` is recorded as accepted.
- Testability, Note: the boundary and tie tests now use the fixture list.

## Open points

- No open points.

## Build completion

**Date:** 2026-12-08
**Workflow:** effective-flow build (via effective-flow apply), inline Quality execution

### Requirement

Implemented as planned for issue #937: tool and deprecated-alias names match case-insensitively, a
unique close typo is proposed and runs only after an unambiguous yes, ties print a `Close matches:`
line before the catalog, and anything else prints the catalog. A run carrying any `Run state:` line
outputs the suggestion and runs nothing.

### Architecture decisions

- Case folding stays in router prose; the helper runs only for an unknown first argument that
  passes the `^[A-Za-z0-9._-]{1,64}$` gate.
- `src/scripts/tool-name-suggest.mjs` is a thin CLI (operation `suggest`) over the pure
  `tool-name-suggest-core.mjs`; the candidate list is the build-generated
  `scripts/router-tool-names.json`, with `aliases` as an object (`{"pr-review": "merge-gate"}`) so it
  compares directly with `TOOL_ALIASES`.
- The drift guard for the generated list is the distribution smoke check, not a build-time
  self-comparison.
- Setup's Claude allowlist gains `tool-name-suggest.mjs suggest *` (99 rules).
- `src/shared/helper-call-shape.md` stays unchanged: it is loaded only by tools, none of which call
  the new helper; the router carries its own call-shape rule, now covered by the call-shape contract
  test.

### Affected files

- Product: `src/SKILL.md`, `src/scripts/tool-name-suggest-core.mjs`,
  `src/scripts/tool-name-suggest.mjs`, `build.mjs`, `src/scripts/claude-settings-core.mjs`,
  `src/scripts/effective-flow-state-harness-core.mjs`, `src/scripts/setup-status-core.mjs`,
  `src/shared/setup-allowlist.md`, `scripts/distribution-smoke.mjs`.
- Tests: `test/tool-name-suggest.test.mjs` (new), `test/workflow-contracts.test.mjs`,
  `test/helper-call-shape-contract.test.mjs`, `test/effective-flow-state-harness.test.mjs`,
  `test/execution-profile-contract.test.mjs`, `test/setup-status-core.test.mjs`,
  `test/support/state-helper-fixtures.mjs`.
- Documentation: `docs/developer-guide/architecture.md`, `docs/developer-guide/build-system.md`,
  `docs/developer-guide/configuration.md`, `docs/developer-guide/release-and-installation.md`,
  `docs/user-guide/getting-started.md`, `docs/user-guide/tools-setup.md` (the last two configuration
  pages also corrected an already stale rule count of 96).

### Implementation details

The router's dispatch rule has three numbered rules; rules 1 (catalog) and 2 (one tool file under
the canonical lowercase name) keep their meaning for the generated alias clause, and rule 3 handles
unknown names through the helper. New unit tests read the real tool list from `build.mjs` source and
`TOOL_ALIASES`, never from `dist/`, because CI's unit shards do not build first.

### Test results

- Full `pnpm test` (through `t3-project`): 7922 tests, 7826 passed, 0 failed, 96 skipped.
- Later corrections verified targeted: `pnpm agent:check`, 1273 targeted tests passed, `node build.mjs`,
  `pnpm test:distribution` passed.
- The behavioural eval evidence of all five suites becomes stale because `src/SKILL.md` and
  `scripts/*` changed; accepted under the pragmatic test and release policy.

### Pending post-merge criteria

- None declared.

## Review findings

**Date:** 2026-12-08
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     5 |
| Open / Not implemented |     0 |

Two further notes were closed without a change: the generated alias clause stays correct, and the
test's coupling to the `TOOL_GROUPS` source format is documented in the test.
