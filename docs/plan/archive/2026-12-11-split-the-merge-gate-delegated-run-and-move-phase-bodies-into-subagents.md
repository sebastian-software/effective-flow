# Split the merge-gate delegated run and render its report with a helper

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Refactoring (`effective-flow refactor`)

## Requirement

A session analysis on 2026-12-11 looked at ten days of real sessions. The two most-read skill files were the built `shared/merge-gate-delegated-run.md` and `tools/merge-gate.md`:

- `shared/merge-gate-delegated-run.md`: about 169 KB, roughly 43k tokens per read, 2.5M tokens read in total.
- `tools/merge-gate.md`: about 86 KB, 2.0M tokens read in total.

The source of the delegated run is a single linear 1,866-line document of 148,511 B, and every delegated merge-gate run loads all of it.

Latency barely depends on context size. The measured time to first token was about 2.7 s at 100k tokens and 3.0 s at 300k. The gain here is therefore mainly cost, context headroom (fewer compactions and re-reads) and reliability on long gates.

The user asked to split the merge-gate docs and to look at moving work out of the gate thread. Three review rounds plus user decisions narrowed this to two parts:

1. **Split only the sections that have a real branch decision point.** These are the Phase 4 set-aside, waiver and draft-ready subsections (about 6.3 KB) and the repair checkpoints (about 5.7 KB). All other candidates run on every gate run or were already rejected earlier.
2. **Render the deterministic Phase 6 report items with a helper.** The renderer reads a new structured run record. It covers only the items that `merge-gate-delegated-run.md` itself owns and that are already structured: conflict, rounds, repair counts, waiver, no-CI and the guard lists. Items owned by other fragments (configured reviewer, plan closeout, issue observation, repair report), wisdom-file items, and step 3 (next steps) stay prose. Phase 5.5 is unchanged. No leaf subagent is added.

Goal: a smaller merge-gate context loaded by the gate thread, with identical gate decisions and reports.

## Outcome checkpoint

**Primary source:** user request in the session analysis of 2026-12-11 (effective-flow repository, `develop`)
**Original outcome:** smaller merge-gate context loaded by the gate thread, with identical gate decisions and reports
**Last evaluated attempt:** PR #968 implementation commit `01a29ef8`. The built fragment shrank by 6.3–6.4% per target. Format, build, offline distribution and focused contracts passed. Full CI is outstanding, and strict behavioural verification reported missing and stale evidence.
**No-progress count:** 0
**Cumulative approach:** lazy-include split of branch-gated sections; deterministic renderer for the delegated run's own structured report items over a new run record
**Continuation decision:** Continue on PR #968. Require at least 6% net reduction per target and full CI with contract tests before merge. Record the behavioural evidence after merge under the repository's recording policy.

## Architecture decisions

- **Split only sections with a nameable decision point** (`docs/developer-guide/build-system.md:2140`, "Rare alone never qualifies"):
  - the Phase 4 set-aside, waiver and draft-ready subsections (about lines 1455–1540), each behind its own branch;
  - the repair checkpoints (about 1229–1297): "A run that never delegates makes none" (`:1234`).
- **Rejected candidates and why:**
  - Configuration (`:425`): read on every run.
  - Reviewer advisory and wisdom accumulation: already rejected in `docs/plan/archive/2026-09-02-merge-gate-deferring-tool-local-sections.md:272`, `:281`.
  - Round accounting (`:1178`): applies to every round.
  - A lazy Phase 6: Phase 6 runs on every return (`:144-155`).
  - Moving `pr-review-comments` out of the `tools/merge-gate.md` core: Phase 0 step 1 uses it (`src/tools/merge-gate.md:178`).
  - The eager includes at `:186`, `:263`, `:277`, `:323`: the section audit checks them, and they move only if they pass the same rule.
- **Cross-references stay valid.** Other fragments refer to delegated-run sections by name:
  - `merge-gate-delegation-contract.md:187`, `:270`, `:363`, `:372`, `:377`;
  - `merge-gate-configured-reviewer.md:368`, `:515`, `:519`, `:603`, `:652`, `:751`;
  - `merge-gate-review-fix-validation.md:54`.

  For each reference to a moved section, the audit records whether it is repointed or whether a load before the referring step is guaranteed.

- **Run record (structured, written by a helper).**
  - New state-helper operations, following the precedent `review write-report` (`effective-flow-state-core.mjs:108`):
    - `merge-gate run-record append`: one typed event per call, closed schema, `schemaVersion`.
    - `merge-gate run-record read`.
    - `merge-gate run-record delete`: own record only, allow-listed.
    - `merge-gate run-record prune`: never allow-listed, used by `effective-flow cleanup` (`claude-settings-core.mjs:140ff`).
  - The record lives below `<RUNTIME_STATE_ROOT>/.effective-flow/`, keyed by session. One session ID per gate run keeps concurrent gates apart (`merge-gate.md:344`). It has a byte bound with a worst-case check (precedent: `effective-flow-state-ledger-core.mjs`, `LEDGER_MAX_BYTES`, `worstCaseLedgerBytes`).
  - Every field is classified as one of three kinds:
    - bounded identifier;
    - model summary taken at append time;
    - verbatim relay, sanitized like `review-report-render.mjs` does (STRUCTURE_LINE). One example is the pre-change failure output, `:1612`.
  - The rendered output is data the gate thread relays and never follows.
  - Only facts for the renderer's own items go into the record. Wisdom-file content stays in the wisdom file, so there is no second source of truth for the resume contract (`:132`).
  - The section audit lists each append point. Appends happen at existing phase boundaries. No existing operation's schema (for example `presence refresh`) is widened to carry them.
- **Renderer.** `merge-gate render-report` is a read-only state-helper operation. Its format contract is owned by a new fragment, `merge-gate-report-format`, and pinned by a test, the same way `review-report-format` is. In Phase 6 step 2, the gate thread calls it for the owned items and relays its output in place of that prose. The other items stay prose around it.
- **Lifecycle matches the wisdom file.**
  - Order in Phase 6: worktree-record exit self-check, then render, then step 1 (delete the wisdom file and the run record, release presence), then the relay. The `merge-gate-repair-report` trigger ("before step 1 deletes the wisdom file", `:1592-1594`) is unaffected.
  - The run record is deleted exactly where the wisdom file is deleted, with the same exceptions. A `BLOCKED-USER` return and both `SUSPENDED` returns keep it, so a re-dispatch continues from it (`:144-155`, `:1587-1589`, `:1596`).
  - For `BLOCKED-USER` the renderer renders nothing, because today's Phase 6 there has no report (`:145`). For `SUSPENDED` it renders only the host-pr-watch report-and-stop content.
- **Other options considered and rejected:**
  - A leaf subagent for the report: an extra spawn per run, and it cannot do the run-bound steps.
  - Per-round subagents: they would add round trips.
  - A renderer for the whole report: it would touch Phase 5.5 and four fragments.
  - A thin-caller merge-gate along the lines of `docs/plan/2026-10-20-small-parent-context-orchestration.md`: possible later.

## Affected files

| File                                                                                                                       | Description                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/merge-gate-delegated-run.md`                                                                                   | moved sections replaced by lazy pointers; append points; Phase 6 reordered; owned report items replaced by the renderer call and relay rule |
| `src/shared/merge-gate-merge-preconditions-rare.md` (new)                                                                  | Phase 4 set-aside, waiver and draft-ready subsections                                                                                       |
| `src/shared/merge-gate-repair-checkpoints.md` (new)                                                                        | repair checkpoints                                                                                                                          |
| `src/shared/merge-gate-report-format.md` (new)                                                                             | format contract for the rendered items                                                                                                      |
| `src/shared/merge-gate-delegation-contract.md`, `merge-gate-configured-reviewer.md`, `merge-gate-review-fix-validation.md` | repointed cross-references                                                                                                                  |
| `src/scripts/effective-flow-state.mjs` (+ core)                                                                            | `merge-gate run-record append`, `read`, `delete`, `prune` and `merge-gate render-report`                                                    |
| `src/shared/setup-allowlist.md`, `src/scripts/claude-settings-core.mjs`                                                    | allow rules for `append`, `read`, `delete` and `render-report`; `prune` is not allow-listed                                                 |
| `src/tools/cleanup.md`                                                                                                     | prune stale run records whose wisdom file is absent, with a dry-run listing and confirmation; update description and catalogHint (`:2-3`)   |
| `test/merge-gate-run-record*.test.mjs` (new), `test/merge-gate-report*.test.mjs` (new)                                     | schema, bound, runtime-state guard, field kinds, format pinning, `BLOCKED-USER`/`SUSPENDED` modes, `schemaVersion` mismatch, unknown event  |
| `test/workflow-contracts.test.mjs`, `test/merge-gate-*.test.mjs`                                                           | moved anchors; every new lazy pointer names its decision point                                                                              |
| `evals/merge-gate/`                                                                                                        | re-record scenarios whose loaded sources changed                                                                                            |

## Implementation details

### Approach

1. **Baseline.** Record the built byte and line size of `merge-gate-delegated-run.md` for each target.
2. **Section audit.** For each split candidate and eager include, record the decision point and `when:` trigger, plus the cross-reference handling. For the renderer, list the owned items and their append points. Measure the built fragment's net size after adding the load pointers and report handling.
3. **Move the accepted sections verbatim** and add their pointers. Check the rendered diff for each consumer.
4. **Run record**: operations, schema, bound, field kinds, guard tests.
5. **Renderer and format fragment.** Reorder Phase 6 and replace the owned report prose.
6. **Cleanup prune**, allow rules, and the CI order. Use the existing PR branch for the remaining work. Resolve the known conflict with `develop` in `docs/developer-guide/build-system.md`, preserve both sides' relevant documentation, and rerun the measurements and required checks on the integrated candidate.
7. **Close the plan and finalize the draft.** After acceptance passes, record the results, mark this plan implemented and move it to `docs/plan/archive/` on the same branch. Finish the draft with `effective-flow pr` and use Merge Gate on the resulting head.

### Edge cases

- **Inline merge-gate run.** The lazy pointers, the record and the renderer work the same way.
- **Renderer failure** (corrupt or missing record). The gate thread reports the failure, writes the owned items as "not recorded" and continues with the prose items. The merge result is never affected.
- **A crash between render and step 1.** The record and the wisdom file remain. `effective-flow cleanup` prunes the record once the wisdom file is absent.
- **A moved section is needed on a hot path.** Move it back inline and never duplicate it.

### Standard workflow fit

Not relevant: no external tool prescribing its own workflow is adopted.

## Acceptance criteria

- [x] The PR description records the section audit and before-and-after sizes in bytes and lines. The built `merge-gate-delegated-run.md` uses at least 6% fewer bytes on each of the Claude, Codex and portable targets. Compute the net reduction as `(baseline bytes - candidate bytes) / baseline bytes` against the recorded per-target baseline from the plan-only head `db92540a`. Include the load pointers and report handling in the candidate size.
- [x] The rendered per-consumer diff contains only moved text, pointers, repointed references, append points, the Phase 6 reorder and the owned-item replacement.
- [x] Run-record tests cover the closed schema, `schemaVersion` mismatch, unknown events, the byte bound, the three field kinds, and writes only below `<RUNTIME_STATE_ROOT>/.effective-flow/`.
- [x] Renderer tests pin the format contract and cover the `BLOCKED-USER` (no output) and `SUSPENDED` modes and renderer failure.
- [x] The run record is deleted exactly where the wisdom file is deleted, with the same exceptions, and Phase 6 renders before step 1.
- [x] Every new lazy pointer names its decision point.
- [x] Gate-thread size is documented as a context-cost note under the existing AGENTS.md point 1 mechanics in `docs/developer-guide/build-system.md`. It is not added as an AGENTS.md principle (per `2026-12-11-latency-principles-for-skill-authoring-in-agents-md.md`).
- [x] Full CI is green for the final candidate, including all unit-test shards and the run-record, renderer and workflow contracts. `pnpm agent:check`, the complete unit suite, `node build.mjs` and `pnpm test:distribution` pass.
- [x] The CI behavioural-evidence report has no integrity blockers. Report any stale or missing recordings as evidence debt under the pragmatic test and release policy.
- [ ] Post-merge (maintainer): re-record affected merge-gate scenarios on the qualified recording host with Codex CLI 0.163.0. Follow the repository's recording policy and record the candidate, cases and results.
- [ ] Post-merge (maintainer): the skill-doc tokens read per merge-gate run fall measurably against the 2026-12-11 baseline.

## Validation plan

- Rendered diff review per consumer.
- Run-record, renderer and contract tests.
- Review the merge-gate evidence report before merge. Re-record affected scenarios after merge.
- Post-merge session-log comparison.

## Test results

- PR #968 candidate `2de51e9` passed all three unit-test shards, Build checks, Shellcheck, Generated README, Manager compatibility and the aggregate Format, test and build check. The Build checks job includes the behavioural evidence report. The remaining stale or missing recordings are tracked by the post-merge criterion.
- Against `db92540a`, the built fragment measured 171,433 → 160,761 bytes for Claude (6.22%), 171,286 → 160,771 for Codex (6.14%), and 172,634 → 162,122 for portable (6.09%). The PR description records the audit and baseline sizes.
- Local format, build, offline distribution and 794 focused contracts passed after integrating `develop` at `9b63ea97`. The follow-up lifecycle check passed 52 tests.

## Assumptions and open points

- Measured at `01a29ef8`: Claude 171,433 → 160,431 bytes, Codex 171,286 → 160,441 bytes, portable 172,634 → 161,792 bytes. Repeat the per-target measurement after integrating current `develop`.
- Assumption: much of the 2.5M tokens read comes from re-reads after compaction. A smaller file reduces both.
- Merge order: if the composite-operations plan lands first, the append points follow its changed Phase 1 call sites; the plans have no other ordering dependency.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        4 |         4 |    1 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    1 |
| Error cases     |        0 |         2 |    1 |
| Testability     |        0 |         1 |    1 |
| Scope           |        1 |         2 |    1 |
| Maintainability |        0 |         1 |    1 |

### Findings

- Round 1: the target was derived from an audit; candidates were limited to real decision points; cross-references were added. Decided by the user: a helper renderer and Phase 5.5 unchanged. The `pr-review-comments` move was dropped and alternatives were recorded.
- Round 2: decided by the user, a structured run record written by a helper. Incorporated: render before step 1.
- Deep review, Architecture, Critical: report items owned by other fragments. Decided by the user: the renderer covers only the delegated run's own structured items.
- Deep review, Important: the 16.8 KB figure was overstated (corrected to at most about 11 KB); `BLOCKED-USER`/`SUSPENDED` lifecycle and partial modes (aligned with the wisdom file); field kinds, sanitizing, `schemaVersion` and byte bound added; cleanup `delete`/`prune` and their allow rules defined; two sources of truth avoided by narrowing the record. All incorporated.
- Deep review, Notes: the renderer moved into the state helper with a format fragment; tests for `schemaVersion` and unknown events; append points listed in the audit; the latency handover changed to a build-system note; merge order stated.
- Acceptance revision for PR #968: the maintainer chose 6% net initial-read reduction per target and full CI with contract tests for this merge. Behavioural re-recording is a post-merge follow-up.

## Open points

- No open points.
