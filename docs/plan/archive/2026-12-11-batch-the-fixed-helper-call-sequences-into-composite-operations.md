# Batch the fixed helper call sequences into composite operations

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Refactoring (`effective-flow refactor`)

## Requirement

Every bundled helper call is its own bare command (`src/SKILL.md` Rules, `src/shared/helper-call-shape.md`). Each one costs a model round trip of roughly 5 s, however fast the helper itself runs. A ten-day sample of real Effective Flow sessions, analysed on 2026-12-11, recorded about 5,600 helper calls, 18 % of all main-thread tool calls. That is about 8 h of model time spent on flow control, while the helpers themselves ran for about 2 h. The most frequent operations were:

- `remote-tracker pr-read`: 333
- `effective-flow-state worktree`: 316
- `model-selection select`: 302 (301 default selections, 1 tier move)
- `remote-tracker pr-status-read`: 207
- `remote-tracker probe`: 159

Two patterns can be merged without changing any decision or guard. First, several forge reads happen at the same instant and in a fixed set: the merge-gate Phase 1 "one instant" state read, the per-dispatch entry re-read and the `iterate` re-reads. Each set can become one composite read operation, which still keeps the one-bare-command rule. Second, parallel spawns in one wave each call `model-selection select` separately. One multi-site `select` right before the wave can replace them.

The goal is fewer round trips per merge-gate round and per spawn wave, with identical results. This is a Refactoring: what every workflow observably does stays the same, and only the number of round trips drops.

## Outcome checkpoint

**Primary source:** user request in the session analysis of 2026-12-11 (effective-flow repository, `develop`)
**Original outcome:** fewer model round trips per merge-gate round and per spawn wave, with identical decisions and guard results
**Last evaluated attempt:** PR #965 implementation validated by GitHub CI at `51e2c236`.
**No-progress count:** 0
**Cumulative approach:** composite read-only forge operations with caller-chosen parts, plus a multi-site `select` per spawn wave
**Continuation decision:** user decisions of 2026-12-11: select once per ordinary spawn wave without a precompute file. Keep individual selection for each member of `backlog-audit --panel`.

## Architecture decisions

- **Named composite operations, not a generic batch envelope.** A generic "run these N operations" envelope would bypass the per-operation allow rules and the capability gating. Named composite reads already exist as precedent: `pr-acceptance-sources`, `pr-merged-plan-evidence` and `pr-issue-references` (`src/scripts/remote-tracker-core.mjs:368-379`).
- **Registration.** Each composite gets an entry in `REMOTE_OPERATIONS` and in `CAPABILITY_BY_OPERATION`, which ends at about `:404`. The composite entry gates on `pullRequestRead`, and every part checks its own capability inside the composite. An operation missing from the capability table passes unprobed (`:382-386`). `remote-tracker.mjs` needs no change, because it accepts every operation in the core's `REMOTE_TRACKER_OPERATIONS`.
- **Caller-chosen parts.** `pr-round-snapshot` takes a closed, required `parts` list. Merge-gate Phase 1 asks for status, threads, comments, reviews and viewer. `iterate` asks for status, threads and reviews, plus `pr-read` where it needs it, because `iterate` Phase 1 reads no comments (`src/tools/iterate.md:592-606`). No caller receives a read it does not make today.
- **Per-part results; the caller decides what is fatal.** Whether a failed part is fatal depends on the caller, not on the part: `pr-status-read` is fatal in merge-gate (`src/tools/merge-gate.md:212`) but skippable in `iterate` (`iterate.md:602-604`). The snapshot is therefore `ok: false` only for input, repository or probe errors. Each part returns either `{ ok: true, data }` or `{ ok: false, error: { code, message } }`, with `data` in the part's existing normalized shape. Each caller applies its existing rule per part.
- **No new staleness rule.** The parts are read fresh, one after another, exactly as today's separate calls. There is no extra head confirmation and no new `head-moved` outcome.
- **Model selection per spawn wave.** Before a wave of parallel spawns, the orchestrator makes one multi-site `select` call. The call carries each spawn's own inputs (`site` or `role`, `native`, any `fallback`, per `src/shared/model-selection.md:22-33`). The orchestrator uses the returned per-site envelopes verbatim in the same turn and writes no file. This keeps `model-selection.md:6-7` ("never from memory") and step 3 ("retain the selection"). A single spawn, a retry, a tier move or a panel model still calls `select` individually.
- **Presence calls stay unchanged.** Only `register` is followed by `list` (`merge-gate-delegated-run.md:205`). The logs show 91 `register`, 73 `release`, 60 `refresh` and 51 `list` calls, so bundling would save about one call per gate run.
- **The primitives stay** for call sites that need only one part.

## Affected files

| File                                                                                                                                                                                                                                                          | Description                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/remote-tracker-core.mjs`, `remote-tracker-github-core.mjs`, `remote-tracker-forgejo-core.mjs`                                                                                                                                                    | composite read operations `pr-round-snapshot` (with `parts`) and `merge-gate-entry-snapshot`, registered in `REMOTE_OPERATIONS` and `CAPABILITY_BY_OPERATION` |
| `src/scripts/claude-settings-core.mjs`                                                                                                                                                                                                                        | add the composites to the hand-classified read-only allow list (`:7-21`, `:47ff`)                                                                             |
| `src/shared/setup-allowlist.md`                                                                                                                                                                                                                               | rule count (`:3`, currently 105) and coverage text                                                                                                            |
| `src/scripts/model-selection.mjs` (+ core)                                                                                                                                                                                                                    | `select` accepts a list of per-spawn inputs and returns one envelope per entry, each identical to a single `select` with the same input                       |
| `src/shared/model-selection.md`                                                                                                                                                                                                                               | "Before dispatch": the per-wave multi-site rule and its exceptions                                                                                            |
| `src/shared/merge-gate-delegated-run.md`                                                                                                                                                                                                                      | Phase 1 step 1 (`:712`) uses `pr-round-snapshot`; Entry step 4's forge re-read (`:101-108`) uses `merge-gate-entry-snapshot`                                  |
| `src/tools/iterate.md`                                                                                                                                                                                                                                        | the "one instant" re-reads (`:595`, `:717`) use `pr-round-snapshot` with its parts                                                                            |
| tools with ordinary parallel spawn waves (for example the `refactor` baseline and post-validation)                                                                                                                                                            | use the multi-site `select` before the wave                                                                                                                   |
| `src/shared/remote-tracker-operations.md`, `docs/user-guide/remote-tracker.md`                                                                                                                                                                                | operation rows for the composites                                                                                                                             |
| `AGENTS.md`, `docs/developer-guide/build-system.md`                                                                                                                                                                                                           | latency principle handover (see acceptance criteria)                                                                                                          |
| `test/remote-tracker*.test.mjs`, `test/model-selection.test.mjs`, `test/setup-allowlist-contract.test.mjs`, `test/merge-gate-helper-calls-contract.test.mjs`, `test/helper-call-shape-contract.test.mjs`, `test/remote-tracker-operations-reference.test.mjs` | cover the composites, parts, allow rules, the multi-site `select` and the changed call sites                                                                  |

## Implementation details

### Approach

The work ships in three increments. Each can be reviewed and released on its own.

1. **Baseline.** Record helper calls per merge-gate run from the 2026-12-11 session data: the median, the number of runs and the counting filter (Bash calls that invoke a bundled `scripts/*.mjs`). Also record the expected saving per round, about four to five calls.
2. **Increment 1: `pr-round-snapshot`.** Implement the composite with `parts`, per-part results and capability gating, then register it and add its allow rule. Repoint merge-gate Phase 1 step 1 and the two `iterate` re-reads.
3. **Increment 2: `merge-gate-entry-snapshot`.** This composite covers `probe`, `pr-read` and, when the receipt is `absent`, `pr-issue-references`. Repoint the forge re-read of delegated-run Entry step 4. `plan-reference-resolve` in Entry step 2 and the presence calls stay unchanged.
4. **Increment 3: multi-site `select`.** Extend `select` to take a list of inputs, then rewrite `model-selection.md` "Before dispatch" with the per-wave rule. Repoint the wave sites.
5. **Each increment** also updates the operations table, the allow rules and the contract tests, and runs the CI order. Lower `contextBudget` only.
6. **Upgrade note.** `setup-status` already reports a partial allow-rule set as `stale` and lists the gaps in `missing[]`, with the remedy `allowlist` (`src/scripts/setup-status-core.mjs:123-141`, `:527-535`). The release notes of increments 1 and 2 must say to run `effective-flow setup allowlist`.

### Measured baseline

The December 11 Claude Bash sample gave a median of **17 helper calls** over **six** completed
delegated merge-gate runs that reached the Phase 1 reads. The observed counts were 15, 16, 17, 17,
18 and 27. The expected saving is about four to five calls per round. The post-merge target is a
median of at most 11.9 calls for a comparable sample.

The baseline uses the original sample's self-development-session exclusion and cuts off at
09:35 CET on December 11. Start at an explicit merge-gate
invocation and stop at its terminal parent response. Use only a single gate dispatch linked by
its tool-use ID and child transcript with a `DONE` result. In the child trace, require
`pr-status-read`, `review-threads-read` and `viewer-read` before the change, or the corresponding
snapshot parts after it, as evidence of entering Phase 1. Count each Bash call whose first command line
invokes a bundled `scripts/*.mjs` helper once in the parent and the linked gate child. This
comparison excludes inline runs, redispatches and other nested workers.

### Edge cases

- **A part is unsupported on Forgejo** (for example reviews or threads). That part returns `{ ok: false, error: { code: "UNSUPPORTED_CAPABILITY" } }`, and the snapshot as a whole succeeds.
- **`iterate` with `pullRequestStatus: false`.** The snapshot still returns threads and reviews, and `iterate` skips status as it does today.
- **Inline merge-gate runs**, including the T3 `Host: t3-code` path, share Phase 1 with the delegated run and use the same composite.
- **A wave of one spawn.** The orchestrator uses a plain single `select`.
- **An install that has not re-run setup.** The composite is not allow-listed and prompts for every call. Behaviour stays correct but is slower until `setup allowlist` runs.

## Acceptance criteria

- [x] Merge-gate Phase 1 step 1 prescribes one helper call (`pr-round-snapshot`) instead of five or more. A contract test asserts that the listed parts are no longer separate calls there.
- [x] Entry step 4's forge re-read prescribes exactly one helper call (`merge-gate-entry-snapshot`). Entry step 2's `plan-reference-resolve` and the presence calls are unchanged.
- [x] `iterate` requests only the parts it reads today. A test covers `iterate` with `pullRequestStatus: false`.
- [x] Each multi-site `select` envelope equals a single `select` with the same input (unit test). A contract test asserts the per-wave rule and its single-call exceptions.
- [x] Every composite has unit tests for success, an unsupported part, a failed part, and a probe or input error.
- [x] The allow-rule, operations-table and capability-table contract tests pass.
- [x] The AGENTS.md latency principle 6 (round trips) is added in increment 1's PR and principle 7 (run-constant values) in increment 3's PR. Each is marked active in `docs/developer-guide/build-system.md`, or recorded as already landed if that section does not exist yet (per `2026-12-11-latency-principles-for-skill-authoring-in-agents-md.md`).
- [x] GitHub CI passes formatting, all three unit shards, the build and distribution checks.
- [ ] Post-merge (maintainer): across at least three real merge-gate runs, the median number of helper calls per run is at least 30 % below the recorded baseline, counted with the same filter.

## Validation plan

- Unit tests for each composite core with an injected runner, following the pattern of `test/remote-tracker-polling-cli.test.mjs`.
- The contract tests listed under Affected files.
- `pnpm eval merge-gate verify --mode report`. Re-record the merge-gate scenarios whose loaded sources changed, per the pragmatic test and release policy.
- The post-merge comparison using the recorded baseline filter.

## Test results

- All eight GitHub checks passed on implementation head `51e2c236`, including all three unit shards
  and the build and distribution checks.
- The final local focused run passed 890 tests. Both host-driver cases that timed out in the local
  shard also passed in a serial retry covering 47 cases.
- The Merge Gate eval report found no integrity blockers and recorded stale or absent scenario
  evidence. The 30% reduction remains a post-merge measurement.

## Assumptions and open points

- Verified from logs: 301 of 302 `select` calls were default selections. The per-wave saving applies only where spawns come in waves, so most single spawns keep their call.
- `plan-reference-resolve` stays separate, because it belongs to another helper.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        1 |         1 |    1 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    0 |
| Testability     |        0 |         1 |    1 |
| Scope           |        0 |         2 |    1 |
| Maintainability |        0 |         1 |    1 |

### Findings

- Round 1: presence and dispatch-read gains were overstated (dropped). `head-moved` would have changed guards (removed). The allow-rule source and upgrade path were missing (added). The registration point was wrong (fixed). The four changes were split into increments.
- Round 2: the handover line was aligned with the separate increment PRs.
- Deep review, Architecture, Critical: the run-level precompute saved no round trips. Decided by the user: a multi-site `select` per spawn wave, with no file.
- Deep review, Error cases, Important: fatality depends on the caller. Incorporated: per-part results, caller-applied rules, and a capability key for the composite.
- Deep review, Scope, Important: fixed parts would add a comments read to `iterate`. Incorporated: a closed `parts` input.
- Deep review, Testability, Important: the entry criterion was wrong, and the 30 % target had no per-run baseline. Incorporated.
- Deep review, Notes: the `setup-status` upgrade path is settled, the head wording is corrected, and line references are updated.

## Open points

- No open points.
