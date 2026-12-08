# Group retro findings by where the remedy lands

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

`effective-flow retro` currently returns its retained recommendations as one prioritized list
(`src/tools/retro.md`, "Conversation result"). Each recommendation names "its repository or
central-skill owner" in free prose, but the output has no grouping. A reader therefore cannot see
at a glance which findings belong where:

- the examined repository, where the reader can fix them;
- a skill;
- a tool;
- their own environment;
- how they ran the session.

The user asked for retro to group its findings in the output. The user's list was not exhaustive
and named three groups: a finding about a skill, a finding about a used tool, and a finding in the
repository being examined. The clarification and review rounds settled these decisions:

1. **Grouping principle:** a finding is grouped by **where its smallest useful remedy lands**, not
   by what it is about. A finding about a skill whose source is in the examined repository
   therefore belongs to the examined-repository group.
2. **Group vocabulary:** there are six groups:
   - examined repository;
   - skill;
   - used tool;
   - harness and environment;
   - working practice;
   - other.
3. **Order:** groups follow the rank of their highest-ranked recommendation. Recommendations keep
   their rank within each group. Empty groups are omitted.
4. **Examined repository means every repository the session worked in,** as the evidence shows it.
   This is not necessarily the invoking checkout's repository, which can differ for an export or a
   native session. Each recommendation in that group names its repository.
5. **Current need outside the invoking checkout's repository is stated as unverified.** Retro
   keeps its read scope. It states current need as unverified for a remedy in any of these places:
   - another session repository;
   - a skill sourced elsewhere;
   - harness or environment configuration;
   - a tool program.
6. **Retro's scope widens to working practice:** retro may now recommend changes to how a session
   was requested and steered, not only environmental improvements. Its description and the
   user-facing texts change to match.
7. **The boundary with focus lives in retro.md:** retro looks back at a whole session to improve
   future sessions. Focus judges the live direction toward one goal. `src/tools/focus.md` stays
   unchanged.

The workflow is Feature (`effective-flow build`). The change alters user-visible tool output and
widens what retro recommends. In this repository `src/**/*.md` is shipped product source, not
documentation (AGENTS.md, "Skill Markdown routes as product source").

## Outcome checkpoint

**Primary source:** The user's request in this planning session against
`sebastian-software/effective-flow` on `origin/develop` (`d1f9e6d0`; `src/tools/retro.md` last
changed in `433c0350`). No issue is associated.
**Original outcome:** Retro presents its retained recommendations grouped by remedy location under
the six-group vocabulary, ordered by rank. It stays read-only, chat-only and schema-free.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Not started.
**Continuation decision:** None.

## Architecture decisions

- **Group by remedy location, not by subject.** The user decided this for the self-referential
  case. It also matches retro's existing focus on "the smallest useful remedy": the group tells the
  reader where the work happens.
- **The examined-repository group spans every session repository.**
  - For `retro current` this is normally the invoking checkout's repository.
  - For an export or a native session, the orchestrator identifies the repositories from the
    evidence.
  - Repositories compare by identity (remote or repository name), not by checkout path. A worktree
    of the same repository is the same repository, and current need is checked against the
    invoking checkout's revision.
  - Every recommendation in the group names its repository. The group is not split per repository.
  - If the evidence identifies no repository, the result says so once.
- **One read scope, one disclosure rule.** Retro keeps its read authority: scoped project
  instructions, repository files needed to check a candidate, and the supplied evidence. Current
  need can therefore only be verified for remedies in the invoking checkout's repository. Every
  other remedy states its current need as unverified instead of arguing it. This covers another
  session repository, a skill sourced elsewhere, harness or environment configuration, and a tool
  program. The source states this as one rule, not one rule per group.
- **Working practice is a new recommendation kind, not just a heading.** The texts that say
  "environmental improvements" change to cover the environment and working practice: the
  frontmatter `description`, the intro sentence, and the user-facing texts. The `catalogHint`
  already says "supported improvements" and stays.
- **The focus boundary is stated in retro.md, and focus.md stays unchanged.** One sentence in retro
  separates the two tools. Retro looks back at the whole session to improve future sessions. Focus
  judges one goal's live trajectory. Leaving focus.md alone avoids focus eval debt and a focus
  budget change. Its contrast phrase "environmental improvements" stays slightly narrower than
  retro's new scope, which the user accepted.
- **The group is a presentation rule, not a finding schema.** The existing sentence "These are
  output requirements, not a rigid finding schema" stays. Effective Flow owns the grouping, because
  it owns chat-only output and presentation (`docs/developer-guide/skill-ownership.md`, retro row).
  `effective-delivery` keeps the audit and prioritization method. The ownership manifest stays
  unchanged.
- **The remedy location is stated once, in the "Conversation result" requirements.** The handoff's
  "this candidate return contract" already refers to those requirements. Adding "its remedy
  location" there reaches the leaf without a second copy of the contract. The handoff adds only the
  repository identities the orchestrator derived from the evidence.
- **Uncertain placement goes to Other.** A recommendation whose remedy location the evidence does
  not support goes into Other. There it states that its location is uncertain. This follows the
  spirit of the existing "Do not invent attribution" rule, which itself covers causes and IDs, so
  the plan cites it only as an analogy.
- **Rank is the position in the retained list.** Priority labels from the owner's audit method
  create no ties, because the orchestrator's retained list is strictly ordered. Groups are ordered
  by the position of their first recommendation, so no extra tiebreak rule is needed.
- **Group headings follow the chat language.** The source names the six groups once, in English,
  as concepts. They are rendered as headings in the output language. No second label table is
  shipped.

## Affected files

| File                                             | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/tools/retro.md`                             | Frontmatter `description` and intro sentence: widen "environmental improvements" to cover working practice, and keep the quoted-description form. Add one focus-boundary sentence. "Read-only analysis handoff": supply the session repositories identified from the evidence. "Conversation result": add the six-group vocabulary with short definitions and these rules: the remedy-location rule, the multi-repository rule, the single unverified-current-need rule, ordering by position in the retained list, omission of empty groups, no group headings for zero recommendations, and Other for uncertain placement. Update `contextBudget` to the measured value. |
| `test/retro-contracts.test.mjs`                  | Add a source test named for the grouping invariant. It asserts the six group names, the remedy-location principle, the examined-repository rule for skills sourced there, rank ordering, empty-group omission, the multi-repository rule and the unverified-current-need rule. The fixture-list test gains the new fixture, with surface matches and a guard against an embedded answer key.                                                                                                                                                                                                                                                                               |
| `test/fixtures/retro/mixed-remedy-locations.md`  | New synthetic export-style evidence fixture with no real session data. It states that the session worked in the effective-flow repository. It describes events on concrete surfaces: a retro rule in this checkout's `src/tools/retro.md`, an installed external skill, a misconfigured MCP server entry, a CLI defect, an unclear request in the session, and one event with no attributable location. It names no group and carries no expected result or grouping instruction.                                                                                                                                                                                          |
| `docs/user-guide/tools-quality.md`               | Widen two texts to cover working practice: the group intro (line 5, "environmental recommendations") and the focus section (line 36, "retro, which identifies environmental improvements"). The retro "Result" paragraph describes the grouping, the ordering and the unverified-current-need disclosure. The "Purpose" line already says "repository or workflow improvements" and changes only if its wording needs to name working practice.                                                                                                                                                                                                                            |
| `README.md.src`                                  | Line 34, "environmental improvements", is widened to cover working practice.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `README.md`                                      | Regenerated from `README.md.src` with `mise run readme:write` and committed, as AGENTS.md "README ownership" requires.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `docs/developer-guide/session-retrospectives.md` | "Evidence and ownership" describes the six groups, the remedy-location principle, the multi-repository rule and the unverified-current-need rule. The "Manual behavioral matrix" gains two rows, for the grouped output and for a foreign-repository export, each marked "Unverified until a fresh session records it". The "Documentation-sync verdicts" paragraph mentions the grouping.                                                                                                                                                                                                                                                                                 |

## Implementation details

### Approach

1. In `src/tools/retro.md`, widen the frontmatter `description` and the intro sentence ("supported
   environmental improvements") to cover the environment and working practice. Keep the
   description strictly quoted, as the build guard requires. Add one sentence near the intro: retro
   looks back at the whole session to improve future sessions, while `{{SKILL:focus}}` judges one
   goal's live trajectory.
2. In "Read-only analysis handoff", add the session repositories identified from the evidence to
   the supplied context. Keep the candidate return contract as the existing back-reference.
3. In "Conversation result", add "its remedy location" to the per-recommendation requirements.
   Replace "its repository or central-skill owner" with "its named owner". Add one compact
   paragraph with these points:
   - Group retained recommendations by where the smallest useful remedy lands.
   - The six groups, one short definition each:
     - **Examined repository:** every repository the session worked in, compared by repository
       identity. It covers code, tests, docs, repository instructions and configuration, and the
       source of any skill or tool developed there. Each recommendation names its repository.
     - **Skill:** a skill used in the session whose source lies outside the examined repositories,
       including the skill's own tools or subcommands, such as an Effective Flow tool.
     - **Used tool:** a defect or missing capability in a CLI, MCP server, or harness program
       itself.
     - **Harness and environment:** user- or harness-level instructions, settings, permissions,
       memory, and MCP server configuration outside the repositories.
     - **Working practice:** how the session was requested and steered. Describe the session, not
       the person.
     - **Other:** names the concrete owner, or states that the remedy location is uncertain.
   - Order groups by the position of their first recommendation in the retained list. Keep list
     order within each group.
   - Omit empty groups. Zero recommendations produce no group headings.
   - A remedy that spans two places goes into the group of its primary remedy and names the
     secondary owner inline.
   - Current need is verified only in the invoking checkout's repository. A remedy elsewhere is
     kept, with its current need stated as unverified. If the session's repository cannot be
     identified, say so once.
4. Keep these rules unchanged: "These are output requirements, not a rigid finding schema", the
   consolidation rule, the zero-recommendation rule, and the read-only, read-scope, chat-only and
   no-next-step rules.
5. Run `node build.mjs` and read retro's line in the `Always-loaded core (lines/budget)` report.
   Set `contextBudget` to the measured count plus at most ten lines of headroom.
6. Add `test/fixtures/retro/mixed-remedy-locations.md` as described under Affected files. Extend
   the fixture-list test in three ways:
   - add the file name to the deterministic list;
   - match its event surfaces: the effective-flow repository, an MCP server entry, a CLI and a
     request;
   - add a `doesNotMatch` for the six group names and for "expected", so no answer key enters the
     evidence.
7. Add a source test in `test/retro-contracts.test.mjs`, named for its invariant, for example
   "retro groups retained recommendations by remedy location in rank order". It asserts the points
   of steps 1 and 3. Keep the existing `candidate|consequence|owner|verification` assertion
   satisfiable.
8. Update the user-facing texts:
   - `docs/user-guide/tools-quality.md`: lines 5 and 36, and the retro "Result" paragraph;
   - `README.md.src`: line 34;
   - `docs/developer-guide/session-retrospectives.md`: "Evidence and ownership", "Manual behavioral
     matrix" and "Documentation-sync verdicts".

   Describe each rule once per document, without copying the source wording verbatim. Then run
   `mise install --locked` and `mise run readme:write`, and commit the regenerated `README.md`.

### Edge cases

- **Zero recommendations:** no group headings. Only the existing statement that nothing supported a
  recommendation is shown.
- **Only one non-empty group:** that group's heading is still shown, so the reader sees where the
  remedy lands.
- **Skill developed in an examined repository,** for example retro on an effective-flow session
  with a finding about effective-flow: the finding goes into the examined-repository group.
- **The same skill installed from a release while the session ran in another repository:** the
  finding goes into the skill group. It names the skill as its owner and states its current need as
  unverified.
- **Session in several repositories:** all of them belong to the examined-repository group, and
  each recommendation names its repository. Current need is verified only in the invoking
  checkout's repository.
- **Export or native session from a foreign repository:** the remedy stays in the
  examined-repository group. It names that repository and states its current need as unverified.
- **Worktree of the same repository at another revision:** this counts as the same repository.
  Current need is checked against the invoking checkout's revision, as today.
- **Session repository not identifiable from the evidence:** the result says so once. Repository
  remedies keep their group, and their current need is stated as unverified.
- **A defect in a tool program versus its configuration:** a defect or missing capability in a
  harness, CLI or MCP server program goes into used tool. Its settings, permissions or configuration
  entry go into harness and environment. Both state their current need as unverified.
- **An Effective Flow tool used in a foreign repository:** the finding goes into the skill group,
  because the tool belongs to the Effective Flow skill.
- **The remedy spans two places:** the finding goes into the group of its primary remedy and names
  the second owner inline. It is not duplicated into a second group.
- **Uncertain placement:** the finding goes into Other and states that its location is uncertain. If
  it holds the first position in the retained list, Other is shown first. That is intended.
- **Working-practice finding:** the wording describes how the session was steered, not the person.
  Sensitive values stay minimized as before.
- **Leaf aborts or returns candidates without a location:** the orchestrator places each retained,
  independently supported conclusion where its own evidence supports. Only a conclusion it cannot
  place goes into Other, with the uncertainty stated.

## Acceptance criteria

- [ ] `src/tools/retro.md` defines the six groups with one definition each and groups
      recommendations by where the smallest useful remedy lands. It also states these placements:
  - A skill sourced in an examined repository goes into the examined-repository group.
  - A skill's tools, such as an Effective Flow tool, go into the skill group.
  - A defect in a tool program goes into used tool, and its configuration into harness and
    environment.
- [ ] `src/tools/retro.md` orders groups by the position of their first recommendation in the
      retained list and keeps list order within groups. It omits empty groups and shows no group
      headings for zero recommendations.
- [ ] `src/tools/retro.md` puts uncertain placement into Other with the uncertainty stated. A remedy
      that spans two places stays in one group and names the second owner inline.
- [ ] `src/tools/retro.md` defines the examined repositories as every repository the session worked
      in, compared by repository identity, and each recommendation names its repository. Current need
      is verified only in the invoking checkout's repository and stated as unverified for every other
      remedy location. If the session's repository cannot be identified, the result says so once.
- [ ] The retro frontmatter `description` and intro cover working-practice recommendations, and the
      build's description guard passes. `src/tools/retro.md` carries one sentence separating retro from
      focus. `src/tools/focus.md` is unchanged.
- [ ] The retro "Conversation result" requirements include the remedy location, and the handoff
      supplies the session repositories. The return contract is not stated twice.
- [ ] The read-only, read-scope, chat-only, no-next-step and "not a rigid finding schema" rules of
      `src/tools/retro.md` are unchanged.
- [ ] `test/retro-contracts.test.mjs` contains a test named for the grouping invariant that asserts
      the points above. The fixture-list test includes `mixed-remedy-locations.md`, matches its event
      surfaces, and rejects group names and "expected" in it.
- [ ] `docs/user-guide/tools-quality.md` (lines 5 and 36, retro "Result") and `README.md.src` no
      longer describe retro as environmental-only, and `mise run readme:check` passes.
- [ ] `docs/developer-guide/session-retrospectives.md` describes the grouping, the
      session-repository rule, the unverified-current-need rule and the ordering, and lists the new
      manual matrix rows as unverified.
- [ ] `contextBudget` in `src/tools/retro.md` equals the measured built line count plus at most ten
      lines.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass in this
      order.
- [ ] `pnpm eval build-context verify` reports the expected freshness debt for the edited
      `src/tools/retro.md` and no integrity error. The debt is handled under
      `docs/adr/pragmatic-test-release-policy.md`.

## Validation plan

- Run `pnpm test:preflight`, then CI's order: `pnpm agent:check`, `pnpm test`, `node build.mjs`,
  `pnpm test:distribution`.
- Read the `Always-loaded core (lines/budget)` report of `node build.mjs` for retro's budget line.
- Run `mise run readme:write`, then `mise run readme:check`.
- Run `pnpm eval build-context verify`. Expect freshness debt for `src/tools/retro.md` and no
  integrity error, and record the debt in the delivery report.
- Manual check after `./local-link.sh`, from this checkout: run
  `/effective-flow retro export: test/fixtures/retro/mixed-remedy-locations.md`. The model decides
  which events are retained and how they rank, so the check judges the output against these
  consistency rules rather than a fixed list:
  - each retained recommendation appears in the group its stated remedy location implies;
  - an event that is not retained is dropped with a stated reason, not silently;
  - remedies outside this checkout's repository state their current need as unverified;
  - the effective-flow `src/tools/retro.md` event, if retained, is placed under examined
    repository;
  - no empty group appears;
  - the group order matches the position of each group's first recommendation.
- Optional manual check: copy the fixture outside the repository and change its session repository
  to a foreign one. Confirm that the result names that repository and states current need as
  unverified.
- Run retro on `test/fixtures/retro/zero-findings.md` and confirm that no group headings appear.

## Assumptions and open points

- `evals/build-context/suite.config.mjs` seeds every `src/tools/` file, so editing
  `src/tools/retro.md` creates freshness debt in that suite. This is expected and handled under the
  pragmatic test and release policy. No other suite references `src/tools/retro.md`. The focus
  suite is untouched because `src/tools/focus.md` stays unchanged.
- Assumption: `docs/developer-guide/skill-ownership.json` and `skill-ownership.md` need no change.
  Grouping is presentation, which Effective Flow already retains for retro.
- Assumption: the `standard-workflow-fit` trigger does not apply, because no tool or service with
  its own prescribed workflow is adopted.
- Accepted: `src/tools/focus.md:9` keeps contrasting focus with retro's "environmental
  improvements", now narrower than retro's scope. The boundary is stated in `src/tools/retro.md`
  instead.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         2 |    0 |
| Scope           |        0 |         4 |    1 |
| Maintainability |        0 |         0 |    2 |

### Findings

- Error cases, Important: the plan assumed no eval suite loads `src/tools/retro.md`, but
  `build-context` seeds every `src/tools/` file. Incorporated: the assumption is corrected, and
  validation runs `pnpm eval build-context verify` and expects the debt.
- Scope, Important: several user-facing texts still described retro as environmental-only:
  `docs/user-guide/tools-quality.md` lines 5 and 36, and `README.md.src` line 34. Incorporated:
  they are in Affected files, together with the README regeneration workflow.
- Scope, Important: working practice overlaps the boundary focus states. Incorporated after the
  user's decision: a boundary sentence goes into `src/tools/retro.md`, and `src/tools/focus.md`
  stays unchanged.
- Scope, Important: retro's read scope cannot verify current need where Skill, Harness and
  environment, or Used tool remedies land. Incorporated after the user's decision: the read scope
  stays, and one rule states current need as unverified outside the invoking checkout's repository.
- Scope, Important: a session can span several repositories. Incorporated after the user's
  decision: every session repository belongs to the examined-repository group, repositories are
  compared by identity, and each recommendation names its repository.
- Testability, Important: the planned fixture match named remedy locations, which contradicts "no
  expected result". Incorporated: the test matches event surfaces and rejects group names and
  "expected".
- Testability, Important: the manual check expected one finding per group, which retro's
  current-need and zero-finding rules can legitimately drop. Incorporated: the check judges
  consistency rules instead of a fixed list.
- Scope, Note: "used tool" could be read as an Effective Flow tool. Incorporated: the skill
  definition includes a skill's own tools.
- Maintainability, Note: the return contract would have been stated twice, and rank was undefined.
  Incorporated: the remedy location is added once, to the result requirements, and rank is the
  position in the retained list.
- Maintainability, Note: the developer guide's manual matrix and sync-verdict paragraph were not
  covered. Incorporated: both are in Affected files.

### Review history (2026-12-07, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    1 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    3 |
| Testability     |        0 |         1 |    1 |
| Scope           |        0 |         2 |    0 |
| Maintainability |        0 |         0 |    1 |

#### Findings

- Scope, Important: "examined repository" was undefined for exports and native sessions from
  another repository. Incorporated after the user's decision: it is the session's repository.
- Scope, Important: the working-practice group widened what retro recommends, but the description
  still said "environmental improvements". Incorporated after the user confirmed the wider scope.
- Error cases, Note: Other both named the concrete owner and held uncertain placement.
  Incorporated: Other names the owner or states the uncertainty.
- Error cases, Note: candidates without a location all went to Other. Incorporated: the
  orchestrator places each supported conclusion itself.
- Maintainability, Note: a fixed tiebreak rested on priority classes that retro does not have.
  Incorporated: rank is a total order.
- Architecture, Note: "used tool" and "harness and environment" overlapped. Incorporated: a defect
  in a tool program goes to used tool, and its configuration to harness and environment.
- Testability, Note: the manual check had no reproducible input. Incorporated: a fixture is the
  input.
- Testability, Important (scoped re-check): the fixture carried the expected result. Incorporated:
  the expectation moved to the Validation plan.
- Error cases, Note (scoped re-check): it was unclear whether foreign-repository recommendations
  are retained. Incorporated: they are kept, and their current need is stated as unverified.

## Open points

- No open points.

## Build completion

**Requirement:** Retro groups its retained recommendations by where the smallest useful remedy
lands, covers working-practice recommendations, treats every repository the session worked in as an
examined repository, and states current need outside the invoking checkout's repository as
unverified.

**Architecture decisions:** Implemented as planned. Grouping is a presentation rule in the
Conversation result requirements, not a schema. "Used tool" also excludes programs whose source
lies in an examined repository, mirroring "Skill", so a CLI or MCP server developed there belongs to
the examined repository (review finding F2).

**Affected files:**

- `src/tools/retro.md`: description, intro and focus boundary; session repositories in the
  analysis handoff; remedy location and named owner in the result requirements; the six group
  definitions with ordering, omission, split-remedy and unverified-need rules; `contextBudget: 238`
  (built 236).
- `test/fixtures/retro/mixed-remedy-locations.md`: new synthetic export with one event per remedy
  location.
- `test/retro-contracts.test.mjs`: new test "retro groups retained recommendations by remedy
  location in rank order", matched against whitespace-collapsed source text; fixture-list test
  extended.
- `docs/user-guide/tools-quality.md`, `docs/developer-guide/session-retrospectives.md`,
  `README.md.src`, `README.md`: documentation sync.

**Implementation details:** The README body was edited identically in `README.md.src` and
`README.md`, because mdtheme was not run in this environment; CI's `readme:check` verifies the
generated file. Deviation from the validation plan: review finding F1 replaced the fixture's
examined-repository event, which this change already remedied, with a still-open gap in this
checkout (`effective-flow version` does not say whether the local link or the installed release
answered). The manual check's examined-repository rule therefore applies to that `version` event
instead of the `src/tools/retro.md` event. The developer guide's manual matrix carries both planned
rows, "Mixed remedy locations" and "Foreign-repository export", as unverified.

**Test results:** Full `pnpm test` before the review corrections: 7808 passed, 0 failed, 96
skipped. After the corrections, targeted: `test/retro-contracts.test.mjs` 9/9; `node build.mjs`
passed (retro 236/238); `pnpm test:distribution` passed; `pnpm eval build-context verify` reported
evidence debt only, no integrity blockers. `pnpm agent:check` reported only this plan file's
formatting, which was present since the plan commit and is fixed by the completion formatter.

**Pending post-merge criteria:** none.

## Review findings

**Date:** 2026-12-08
**Reviewer:** `effective-flow-nodejs-reviewer`

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     6 |
| Open / Not implemented |     0 |
