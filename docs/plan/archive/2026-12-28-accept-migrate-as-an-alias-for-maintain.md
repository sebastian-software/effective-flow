# Accept migrate as an alias for maintain

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Approval view

- **Intent:** `effective-flow migrate [arguments]` runs `maintain` with unchanged arguments.
- **Decision:** `migrate` is a permanent synonym, not a deprecated former name. It prints no
  deprecation notice, has no removal horizon and needs no tool file of its own.
- **Decision:** the name is absent from the catalog shown without a tool, from the skill
  description and from the `argument-hint`. Only the router's dispatch section and the user guide
  name it.
- **Non-goals:** no change to what `maintain` does, no change to `pr-review`, no further synonyms.
- **Risk:** `flow-upgrade` migrates a project to Structure 2, so a user may expect `migrate` to
  reach it. In a project that still needs that migration, the structure gate already stops
  `maintain` and names `flow-upgrade`. In a migrated project, `migrate` simply starts `maintain`;
  the user guide entry points to `flow-upgrade` for that case.
- **Risk:** the router text changes, so behavioural eval evidence that covers it becomes stale. That
  debt is visible and is not repaid here.

## Requirement

The user wants the tool name `migrate` accepted as an alias for `maintain`. The output of an
invocation without a tool must not list it, or only in a secondary place. This is new user-facing
behavior, hence a Feature.

## Outcome checkpoint

**Primary source:** the user's request in this session; no issue.
**Original outcome:** `migrate` reaches `maintain`; the catalog stays free of it.
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** none
**Continuation decision:** none

## Architecture decisions

- **A separate synonym list beside `DEPRECATED_TOOL_ALIASES`.** The existing mechanism renders "is
  the deprecated former name of" and requires a forwarding tool file with a notice. Both would be
  false for `migrate`, which was never a tool name.
- **The router resolves a synonym directly to the canonical tool file.** Rule 2 then reads one tool
  file, `tools/maintain.md`. A forwarding file would add an indirection, a context budget and
  exemptions without any behavior.
- **`TOOL_ALIASES` in the resolver covers both kinds.** The structure gate and the configuration
  resolver already map a requested name through it, so a helper call that passes `migrate` behaves
  as `maintain`. The build guard compares it with both build lists together.
- **`router-tool-names.json` keeps its schema.** Its `aliases` map carries both kinds, so typos of
  `migrate` suggest `maintain`.

## Affected files

| File                                     | Description                                                                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `build.mjs`                              | Declare `TOOL_SYNONYMS`; validate it; include it in the alias divergence guard and `router-tool-names.json`; render the router clause |
| `build-lib.mjs`                          | Add the renderer for the synonym clause beside `renderDeprecatedAliasClause`                                                          |
| `src/SKILL.md`                           | Add the `{{TOOL_SYNONYMS}}` placeholder in the dispatch section; let rules 2 and 3 name synonyms                                      |
| `src/scripts/config-resolve-core.mjs`    | Add `migrate` → `maintain` to `TOOL_ALIASES`; correct the comments and the divergence messages                                        |
| `scripts/distribution-smoke.mjs`         | Check that the built router routes `migrate` in the dispatch section and not in the catalog; correct the comment                      |
| `test/build-lib.test.mjs`                | Cover the new renderer                                                                                                                |
| `test/config-resolve.test.mjs`           | Update the pinned map and the four `toolAliasDivergence` assertions; cover `migrate` resolving as `maintain`                          |
| `test/structure-gate.test.mjs`           | Cover `migrate` being gated as `maintain`                                                                                             |
| `test/tool-name-suggest.test.mjs`        | Cover exact, case-folded and mistyped `migrate`; update the build source assertion                                                    |
| `test/workflow-contracts.test.mjs`       | Cover declaration, catalog absence and the router placeholder                                                                         |
| `docs/developer-guide/build-system.md`   | Document the list, its placeholder and its guards                                                                                     |
| `docs/developer-guide/architecture.md`   | Distinguish synonyms from deprecated aliases                                                                                          |
| `docs/user-guide/tools-implement.md`     | Mention the alias in the `maintain` section, with the pointer to `flow-upgrade`                                                       |
| `docs/developer-guide/configuration.md`  | Name `migrate` beside `pr-review` where the resolver's alias mapping is described                                                     |
| `src/scripts/structure-gate-core.mjs`    | Correct the comment on alias gating                                                                                                   |
| `src/scripts/tool-name-suggest-core.mjs` | Correct the header comment on the alias map                                                                                           |

## Implementation details

### Approach

1. Declare `TOOL_SYNONYMS` in `build.mjs` with the single entry `migrate` → `maintain`. Fail the
   build when a tool source of that name exists, which covers exposed tools and deprecated aliases,
   or when the target is not an exposed tool.
2. Add `migrate` to `TOOL_ALIASES` and pass both lists to `toolAliasDivergence`, which also reports
   duplicates.
3. Write both lists into the `aliases` map of `router-tool-names.json`.
4. Render one line per synonym in the router's dispatch section: the synonym invocation, its
   canonical tool, the canonical file to read with unchanged arguments, no notice, and that the run
   is `maintain` throughout.
5. Adjust rule 2 so a first argument that lowercases to a synonym resolves to its canonical tool,
   and rule 3's `exact` case so an alias match follows the clause of its kind.
6. Extend tests, distribution smoke and documentation.

### Edge cases

- `MIGRATE` is accepted, because names are matched case-folded.
- `migrat` leads to the usual confirmation question, which names `maintain`.
- `migrate` with arguments passes them to `maintain` unchanged.
- Typos between `iterate` and `migrate` can now suggest `maintain`: `mitrate` moves from `iterate`
  to `maintain`, `irate` becomes ambiguous. A suggestion never runs unconfirmed.
- The session title and all output of the run use `maintain`.

## Acceptance criteria

- [ ] The built `SKILL.md` names `migrate` in the dispatch section and routes it to `tools/maintain.md`; the distribution smoke suite asserts this.
- [ ] The built catalog has no entry `effective-flow migrate`, and neither the tool list in the skill description nor the `argument-hint` has the member `migrate`; the distribution smoke suite asserts this.
- [ ] `tool-name-suggest` returns `exact` with tool `maintain` for `migrate` and `MIGRATE`, and `suggestion` with tool `maintain` for `migrat`; unit tests assert this.
- [ ] The configuration resolver and the structure gate treat `migrate` as `maintain`; unit tests assert this.
- [ ] The clause and wording for `pr-review` are unchanged; the existing tests pass.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` exit 0.

## Validation plan

- Run the targeted unit files while implementing.
- Run `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` once on the final candidate, through `t3-project`.
- Read the built dispatch section and catalog once.

## Assumptions and open points

- The user's "not, or only secondarily" is met by leaving the name out of the catalog entirely.
- The user guide mention counts as secondary documentation, not as catalog output.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    1 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    2 |
| Testability     |        0 |         1 |    1 |
| Scope           |        0 |         0 |    2 |
| Maintainability |        0 |         0 |    1 |

### Findings

All findings are incorporated.

- **Testability, Important:** the catalog-absence criterion collided with the `flow-upgrade` hint, which contains "Migrate". The criterion now checks entries and list members.
- **Error cases, Note:** nothing told the run to use the canonical name. The router clause now states it.
- **Testability, Note:** the affected divergence assertions in the resolver test were not named.
- **Maintainability, Note:** three places that describe aliases were missing from the affected files.
- **Scope, Note:** the `AGENTS.md` change was unnecessary and is dropped.
- **Architecture, Note:** the build guards overlapped and are reduced to two.
- **Error cases, Note:** changed typo suggestions near `iterate` were not listed.
- **Scope, Note:** the `flow-upgrade` confusion risk was incomplete.

## Open points

- No open points.

## Build completion

**Result:** `effective-flow migrate [arguments]` runs `maintain` with unchanged arguments. The catalog, the skill description and the `argument-hint` do not name it.

**Architecture decisions:** as planned. The new list `TOOL_SYNONYMS` in `build.mjs` keeps permanent second names apart from `DEPRECATED_TOOL_ALIASES`.

**Validation:** On the final state, the format check, the build, the full suite in CI's three shards (9,669 tests: 9,650 passed, 19 skipped, none failed) and the distribution suite passed. An earlier unsharded `pnpm test` run hung in the 4 GB container and was stopped without a result; the sharded run replaces it. After the suite, only this plan file changed.

## Review findings

**Date:** 2026-12-28
**Reviewer:** Node.js reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     4 |
| Open / Not implemented |     0 |

All four findings were notes:

- **Prompt text:** the lead-in of the synonym clause was longer than needed.
- **Build:** the placeholder replacement handled an empty list that cannot occur.
- **Tests:** no test covered the `exact` outcome of rule 3 for a synonym.
- **User guide:** "Structure 2" is now written "structure 2".
