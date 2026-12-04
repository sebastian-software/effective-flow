# Add a deep-fast model tier for Quality implementers

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

Introduce a fourth provider-neutral model tier, `deep-fast`, between `standard` and `deep`:

- Claude Code: `opus`, effort `medium`
- Codex: `gpt-6.2-sol`, reasoning effort `medium`

The default (Quality) execution profile runs every implementation on `deep-fast`. Only the five
implementer roles move: `ui-implementer`, `nodejs-implementer`, `rust-implementer`,
`generic-product-implementer` and `generic-implementer`. Reviewers, `acceptance-reviewer`,
`merge-conflict-resolver`, every `deep` spawn site, including the delegated implementation workflow
runs (`build/delegated-run`, `apply-issues/issue-delegation`, `apply-review/component-delegation`,
`iterate/item-delegation`), and the panel keep the `deep` tier.

The same change carries the user's Codex model-mapping update, so the pilot protocol is bumped and
migrated only once:

| Mapping      | Codex today              | Codex after this change   |
| ------------ | ------------------------ | ------------------------- |
| `mechanical` | `gpt-5.6-luna`, `low`    | `gpt-6-luna`, `low`       |
| `standard`   | `gpt-5.6-luna`, `medium` | `gpt-6.1-terra`, `medium` |
| Fast profile | `gpt-5.6-luna`, `medium` | `gpt-6.1-terra`, `medium` |
| `deep-fast`  | —                        | `gpt-6.2-sol`, `medium`   |
| `deep`       | `gpt-6.1-sol`, `high`    | `gpt-6.2-sol`, `high`     |

The Claude mappings (haiku/low, sonnet/medium, opus/medium for `deep-fast`, opus/high, Fast
sonnet/medium) and both panel models (`fable`, `gpt-6-astra`) stay unchanged. `gpt-5.6-luna` is no
longer offered by the T3 catalog (checked 2026-12-04), so the update is required, not cosmetic.

Rationale: implementation is the largest token consumer of a run, and opus at medium effort is
expected to keep implementation quality while cutting cost and latency. Judgment-heavy roles
(review, conflict resolution, orchestration) keep full depth. This is new functionality in the
tier system, so the recommended workflow is Feature.

Decisions taken with the user in this planning run:

1. Scope is the five implementers only.
2. The Fast pilot's Quality baseline moves to `deep-fast` through a new protocol version with a
   migration.
3. `deep-fast` never moves down; a failed implementer may escalate to `deep` (trigger: decision 8).
4. The user's Codex model-mapping update ships in this change (values in the table above).
5. The `build-context` eval instrument is adapted in this change, condition-aware (decision 9).
6. Tier-escalated Quality packets stay in the pilot baseline and are marked.
7. Runs report the `deep-fast` → `deep` escalation count as the quality signal.
8. Escalation happens only on the second failure of the same packet.
9. The `build-context` instrument maps implementers per condition: baseline `deep`, candidate
   `deep-fast`, candidate `deep` only with a recorded tier escalation.
10. The implementing orchestrator checks model availability in the host catalog before
    implementation.
11. The pilot quality identity hashes both the `deep-fast` and the `deep` mapping.
12. One pull request.

## Outcome checkpoint

**Primary source:** user request in this session, repository `effective-flow`, base `origin/develop` (c1ec4787)
**Original outcome:** Quality implementers run on a new `deep-fast` tier (opus/medium, gpt-6.2-sol/medium), bundled with the user's Codex model-mapping update (gpt-6-luna, gpt-6.1-terra, gpt-6.2-sol), with all other roles, the panel, the pilot contract and the build-context instrument kept consistent and build-guarded
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** fresh baseline
**Continuation decision:** none

## Architecture decisions

- **Ordered scale `mechanical < standard < deep-fast < deep`.** `deep-fast` is a real tier in the
  vocabulary, not a profile. It inherits the provider-neutral tier rendering (sidecars, spawn-site
  lines, portable tier text, model-selection contract), so no harness gets special handling.
- **Moves are a per-default table, not scale steps.** `src/shared/model-tiers.md` replaces "one
  step" and the "move past either end is a no-op" line with:

  | Default      | Allowed targets                                             |
  | ------------ | ----------------------------------------------------------- |
  | `mechanical` | none                                                        |
  | `standard`   | `mechanical` or `deep`, with a reason (unchanged behaviour) |
  | `deep-fast`  | `deep`, only on an eligible escalation (below)              |
  | `deep`       | none                                                        |

  `deep-fast` is never a target of another default. The build rejects a literal `deep-fast` in a
  spawn-site Tier cell; it is reachable only through `role:`.

- **Escalation trigger: the second failure of the same packet.** A failure is a failing validation
  or test result on the implementer's packet, or an implementer `ABORT` on it. Review incorporation,
  requirements-mismatch repairs without a failing check, conflict resolution and scope-growth
  continuation are not failures. The first failure is retried on `deep-fast`; the second is retried
  on `deep`. Escalation is always a fresh spawn with `retry: true` and a reason, never a resume
  (a keyword-less resume keeps its selection). `model-tiers.md` lists the eligible correction kinds
  by their `execution-profiles` names (newly spawned retry, correction, validation repair), and the
  sites that carry such loops apply it: `build-delegated-run` Phase 3 and final validation, `fix`,
  `refactor` Phase 3, `maintain` re-adaptation.
- **Fast fallback does not count.** The single Fast→Quality continuation always runs at the site
  default `deep-fast` and is not an escalation; a failed Fast attempt does not count toward the
  `deep-fast` failure count.
- **Codex escalation uses a native variant.** Codex role-file settings take precedence over spawn
  parameters, and `model-selection-core.mjs` rejects moves for non-standard roles (`:500-503`). The
  build generates a `-tier-deep` variant sidecar for each `deep-fast` role, Codex selection picks it
  on escalation, and the rendered `{{MODEL_TIER_ROLE_SELECTION}}` prose says so. Claude passes
  `model`/`effort` on the spawn and needs no variant.
- **Native-agent inventory schema 3.** Both inventories (Claude and Codex) carry an identical
  `deepFastWorkers` field, cross-checked like `standardWorkers`; Claude `tierWorkers` stays empty.
  `expectedTierWorkers` derives the Codex `-tier-deep` variants from it. Only build, installer and
  distribution checks read the inventory of a fresh build, so released or installed skills are not
  affected. `compare-native-agent-baseline` keeps accepting the schema-1 base under `allowLegacy`.
- **Bundled Codex model-mapping update.** `MODEL_TIER_MAPPINGS` and
  `AGENT_PROFILE_MAPPINGS.fast` take the Codex values from the Requirement table. Dependent guards:
  - `CODEX_MODEL_REASONING_EFFORTS` lists exactly the models in use, with the efforts the T3
    catalog offered on 2026-12-04: `gpt-6-luna` low/medium/high/xhigh/max; `gpt-6.1-terra` and
    `gpt-6.2-sol` low/medium/high/xhigh/max/ultra. `gpt-5.6-luna` and `gpt-6.1-sol` leave the list.
  - The panel rule holds: `gpt-6-astra` differs from the `deep` model `gpt-6.2-sol`.
  - `deep-fast` and `deep` share `gpt-6.2-sol` on Codex and differ only in effort, so a Codex
    escalation raises reasoning effort; the `-tier-deep` variant is still required because the
    role file sets the effort.
  - The Fast model differs from the `deep-fast` model on both harnesses (sonnet vs. opus,
    `gpt-6.1-terra` vs. `gpt-6.2-sol`); Fast and `standard` share their values, as today.
  - `src/scripts/fast-harness-qualification.json`: the Codex record's `fastMappingIdentity` is
    recomputed for the new Fast mapping and its outcome stays `unproven`, since no new probe was
    run; the Claude record is unchanged. The pilot's per-harness Fast identity changes with it in
    the same `1.4.0` bump.
  - `T3_MODEL_PINS` is unchanged: no new Claude alias.
- **Pilot identity covers what Quality packets run on.** `PILOT_MEASUREMENT_QUALITY_MAPPING_IDENTITY`
  becomes the hash of `{ "deep-fast": …, "deep": … }` from `MODEL_TIER_MAPPINGS`, because
  tier-escalated baseline packets run on `deep`; any later change of either mapping starts a new
  generation. The protocol goes from `1.3.0` to `1.4.0`. Every guard that today requires
  Fast-capable implementers and Fast sites to resolve to `deep` requires `deep-fast`; `judgeFast`
  and the "Fast model differs from the Quality model" rule compare against `deep-fast`.
- **Tier-escalation marker in the pilot record.** The `finalize` packet outcome and the stored final
  packet gain `tierEscalation: "none" | "deep"`: `"deep"` if any implementer spawn for that packet,
  initial or correction, ran on `deep` after an escalation. It is independent of the existing
  Fast→Quality `escalated` field, which keeps its meaning. The record schema goes to 4. The marker
  is an enum; escalation reasons appear only in spawn handoffs and run summaries, never in pilot
  state or eval evidence.
- **Pilot migration is a mandatory core change.** `1.3.0` is added to `PRIOR_PROTOCOLS`
  (`src/scripts/pilot-measurement-core.mjs:192-206`) with the reason `quality-mapping-changed`. Its
  digest is derived by importing `pilot-measurement-protocol.mjs` at the first and the last release
  tag that shipped `1.3.0`, and the comment records that range. `validatePersistedState`
  (`:1525-1546`) validates prior protocols per version: `1.1.0`/`1.2.0` keep the legacy shapes,
  `1.3.0` uses state 2, record 3, observation 2, timing 2. The migration suspends a `1.3.0`
  generation with that reason (`:2041-2048`); review and discard remain available.
- **Escalation count in run summaries.** `build`, `fix`, `refactor` and `maintain` report the number
  of `deep-fast` → `deep` escalations with their reasons. A delegated runner
  (`build-delegated-run`) reports its count in its terminal result, and every caller that relays a
  delegated run's summary (`build`, `apply-*`, `iterate`, `autopilot`) sums it. The rule lives once
  in `src/shared/model-tiers.md`.
- **Model availability is checked by the orchestrator.** Before implementation, the implementing
  orchestrator queries the host catalog (on T3 Code `orchestrator_capabilities` with a search for
  each new model ID) and records the offered efforts in the PR body. The effort list of each new
  `CODEX_MODEL_REASONING_EFFORTS` entry comes from that evidence. A missing model or effort stops
  the run and asks the user; no model is substituted.
- **Not a breaking change.** No exposed tool, configuration key or invocation changes. Commit type
  `feat`, without `!` or a `BREAKING CHANGE:` footer.
- **Documentation records the decision** in a history entry of `docs/adr/per-spawn-model-tiers.md`.

## Affected files

| File                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Description                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `build-lib.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `MODEL_TIERS` (~395) and its comment (~388); `CODEX_MODEL_REASONING_EFFORTS` (~325); `RENDERED_SPAWN_SITE_LINE_RE` for a hyphenated tier (~815); site rules reject a literal `deep-fast` Tier cell and keep `Down`/`Panel` checks (~700-741); role-selection prose (~974); inventory schema 3 with `deepFastWorkers` and `expectedTierWorkers` (~1068-1156, ~1252-1268) |
| `build.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `MODEL_TIER_MAPPINGS` (`deep-fast` plus the bundled update); `PANEL_MODEL_ALLOWLIST`/`T3_MODEL_PINS` if the update needs it; `-tier-deep` variants and inventory (~2331-2391); pilot identity over `deep-fast` and `deep` (~1242-1251); Fast guards on `deep-fast` (~1743-1751, ~1820-1826)                                                                             |
| `src/agents/{ui,nodejs,rust,generic-product,generic}-implementer.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `tier: deep-fast`                                                                                                                                                                                                                                                                                                                                                       |
| `src/scripts/model-selection-core.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `TIERS` (~21); contract validation (~195-300); per-default move table and escalation rule (~462-471); Codex variant selection (~500-504); Fast resolution and `judgeFast` (~296, ~887-910); `selectTransport` resolves the new mapping (~590-640)                                                                                                                       |
| `src/scripts/pilot-measurement-protocol.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | protocol `1.4.0`; identity constant and comment (~21-27)                                                                                                                                                                                                                                                                                                                |
| `src/scripts/pilot-measurement-core.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `PRIOR_PROTOCOLS` entry; per-version legacy validation; record schema 4 with `tierEscalation` (~2391-2431, ~3880-3887)                                                                                                                                                                                                                                                  |
| `src/scripts/fast-harness-qualification.json`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Codex record: recomputed `fastMappingIdentity`, outcome stays `unproven`                                                                                                                                                                                                                                                                                                |
| `evals/build-context/_scaffold/host-coordinator.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | alternate-model choice keyed on `gpt-6.1-sol`/`gpt-5.6-luna` (~1126) follows the new Codex models                                                                                                                                                                                                                                                                       |
| `src/shared/model-tiers.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | four-tier vocabulary; move table; escalation trigger and eligible correction kinds; run-summary count and relay rule                                                                                                                                                                                                                                                    |
| `src/shared/model-selection.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | move and retry rules (~21-36); Fast verdict against `deep-fast` (~69)                                                                                                                                                                                                                                                                                                   |
| `src/shared/execution-profiles.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Quality implementers on `deep-fast` (~4, ~182); Fast→Quality continuation is not an escalation (~342-349)                                                                                                                                                                                                                                                               |
| `src/shared/pilot-measurement-workflow.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `finalize` payload example and key rules with `tierEscalation` (~208-236)                                                                                                                                                                                                                                                                                               |
| `src/shared/build-delegated-run.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | escalation on second failure in Phase 3 and final validation; count in the terminal result                                                                                                                                                                                                                                                                              |
| `src/tools/fix.md`, `src/tools/refactor.md`, `src/tools/maintain.md`, `src/tools/build.md`, relaying callers (`apply-*`, `iterate`, `autopilot`)                                                                                                                                                                                                                                                                                                                                                                                                                                 | escalation at their correction loops; summary count; `contextBudget` within headroom                                                                                                                                                                                                                                                                                    |
| `src/shared/t3-delegation-transport.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | edge case for a model the T3 catalog does not advertise                                                                                                                                                                                                                                                                                                                 |
| `scripts/compare-native-agent-baseline.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | split `DEEP_TIER_WORKERS` into reviewer/resolver and implementer sets (~107-120); deltas `claude-deep-fast-tier-effort` (`xhigh → medium`), `codex-deep-fast-tier-model` (`gpt-5.6-sol → gpt-6.2-sol`), `codex-deep-fast-tier-reasoning` (`high → medium`) plus the bundled update's deltas (~147-170)                                                                  |
| `scripts/distribution-smoke.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | reads `tierWorkers` and schema 3 (~686-711)                                                                                                                                                                                                                                                                                                                             |
| `evals/build-context/_scaffold/evidence.mjs`, `evals/build-context/profiles.json`, `evals/build-context/_scaffold/native-workers.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                            | condition-aware role→tier mapping (~945-980); Codex profile pins `deepModel` `gpt-6.2-sol`, `standardModel` `gpt-6.1-terra`, new `deepFast` pins (~7-11); inventory schema 3 (~10-19)                                                                                                                                                                                   |
| Tests: `test/build-lib.test.mjs`, `test/model-selection.test.mjs`, `test/model-selection-fast.test.mjs`, `test/model-tiers-contract.test.mjs` (~1130), `test/execution-profile-rendering.test.mjs` (pinned stdout ~534-548), `test/execution-profile-contract.test.mjs`, `test/codex-native-profiles.test.mjs` (~164, ~228), `test/native-agent-inventory.test.mjs`, `test/native-sidecar-config.test.mjs`, `test/build-context-evidence-contract.test.mjs` (~2058, ~2816), `test/compare-native-agent-baseline.test.mjs`, `test/local-common.test.mjs`, pilot-measurement tests | all changes above                                                                                                                                                                                                                                                                                                                                                       |
| `docs/adr/per-spawn-model-tiers.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | mapping table, role defaults, history entry                                                                                                                                                                                                                                                                                                                             |
| `docs/developer-guide/build-system.md` (~581, ~2141, ~2177-2178, ~2301, ~2338-2352), `docs/developer-guide/architecture.md` (~995), `docs/developer-guide/model-tiering-pilot-protocol.md` (~34-45)                                                                                                                                                                                                                                                                                                                                                                              | tier lists, variant counts, baseline proof, pilot identity, migration, `tierEscalation`                                                                                                                                                                                                                                                                                 |
| `docs/user-guide/model-tiering-pilot.md`, `docs/user-guide/tools-implement.md`, `docs/user-guide/configuration.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                               | user-facing tier and model statements                                                                                                                                                                                                                                                                                                                                   |
| `AGENTS.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | tier list (`mechanical`, `standard`, `deep-fast`, `deep`) and the Codex variant sentence                                                                                                                                                                                                                                                                                |

## Implementation details

### Approach

1. **Orchestrator, before implementation:** re-query the host catalog for `gpt-6-luna`,
   `gpt-6.1-terra` and `gpt-6.2-sol`, record offered efforts in the PR body, and stop on a gap. The
   T3 catalog offered all three with the required efforts on 2026-12-04; the re-query guards
   against drift and covers the Codex CLI side.
2. Extend the tier vocabulary in `build-lib.mjs` and in the copy in `model-selection-core.mjs`;
   widen tier-name patterns for the hyphen. Search `src/`, `build*.mjs`, `scripts/`, `evals/` and
   `test/` for three-tier enumerations and `` Tier `[a-z]+` `` patterns.
3. Add `deep-fast` and the bundled values to `MODEL_TIER_MAPPINGS` and the dependent allowlists and
   pins.
4. Encode the move table and the escalation rule in `model-selection-core.mjs` and the build's site
   validation; rewrite the prose once in `model-tiers.md`, then `model-selection.md` and
   `execution-profiles.md`.
5. Switch the five implementers to `tier: deep-fast`; the role-list spawn sites follow through
   `role:`.
6. Generate the Codex `-tier-deep` variants, move both inventories to schema 3, update the
   role-selection prose, `distribution-smoke.mjs` and the eval scaffold reader.
7. Pilot: identity over `deep-fast` and `deep`, protocol `1.4.0`, `PRIOR_PROTOCOLS` entry with
   per-version legacy validation, record schema 4 with `tierEscalation`, Fast guards and `judgeFast`.
8. Apply the escalation rule and the summary count at each correction loop and relaying caller.
9. Native baseline proof: split worker sets, declare deltas, update the pinned stdout.
10. `build-context` instrument: condition-aware mapping and pins.
11. Tests, documentation, `AGENTS.md`; keep every `contextBudget` within the headroom reported by
    `node build.mjs`.
12. `pnpm eval <suite> verify` for all five suites; report the evidence debt in the PR. Recording
    fresh evidence is a manual follow-up.

### Component structure

Not relevant: no new modules.

### State management

Pilot runtime state under `<RUNTIME_STATE_ROOT>/.effective-flow/model-tiering-pilot/` is migrated
only through the `1.3.0` prior-protocol entry: a `1.3.0` generation is suspended with
`quality-mapping-changed`, never rejected as unsafe storage. No tracked configuration changes.

### API integration

Not relevant: model IDs are host-catalog identifiers passed to the harness.

### Styling approach

Not relevant.

### Accessibility

Not relevant.

### Edge cases

- **Host forces the subagent model** (`CLAUDE_CODE_SUBAGENT_MODEL_FORCE`): only the effort is
  passed; the run says once that the host sets the model.
- **Host rejects a model or effort at spawn time:** the existing one-time retry without the
  rejected parameter applies; no silent fallback to `deep`.
- **T3 transport does not advertise `gpt-6.2-sol`/`medium`:** the existing `model-not-advertised`
  search round, then the delegation mandate's no-mechanism path; never substitute `deep`.
- **Fast enabled:** the first eligible attempt runs on the Fast values; the Fast→Quality
  continuation runs on `deep-fast` and starts the failure count at zero.
- **Correction delivered as a resume:** cannot escalate; escalation requires a fresh spawn.
- **Packet escalated only in a correction round:** `tierEscalation: "deep"`.
- **`standard` → `deep-fast` or a first-failure `deep-fast` → `deep`:** rejected by
  `model-selection`.
- **Existing `1.3.0` pilot state:** suspended with `quality-mapping-changed`; `1.1.0`/`1.2.0` state
  still validates against the legacy shapes.

## Acceptance criteria

- [ ] `node build.mjs` succeeds, and all three targets render the five implementers with `opus`/`medium` (Claude) and `gpt-6.2-sol`/`medium` (Codex); reviewers, `acceptance-reviewer` and `merge-conflict-resolver` with `opus`/`high` and `gpt-6.2-sol`/`high`; standard workers with `sonnet`/`medium` and `gpt-6.1-terra`/`medium`; Codex Fast sidecars with `gpt-6.1-terra`/`medium`.
- [ ] The model-tier table in every target lists four tiers in scale order with exactly the Requirement table's values; `git grep -n -E "gpt-5\.6-luna|gpt-6\.1-sol" -- build.mjs build-lib.mjs src/ scripts/ evals/build-context/_scaffold evals/build-context/profiles.json` returns no hit.
- [ ] Both native inventories are schema 3 with identical `deepFastWorkers`; native Codex output contains a `-tier-deep` variant for each implementer; the role-selection prose names it.
- [ ] `model-selection` unit tests: rejected — a downward move from `deep-fast`, `standard` → `deep-fast`, a first-failure `deep-fast` → `deep`, an escalation via resume; accepted — a second-failure `deep-fast` → `deep` with `retry: true` and a reason, selecting the Codex variant; `standard` up-moves land on `deep`; the Fast→Quality continuation selects `deep-fast`.
- [ ] `selectTransport` unit test: an implementer role resolves to `gpt-6.2-sol`/`medium` on Codex and `claude-opus-5-5`/`medium` on Claude.
- [ ] Pilot tests: protocol `1.4.0`; identity equals the hash of the `deep-fast` and `deep` mappings; the build fails if a Fast-capable implementer resolves to another tier; a real `1.3.0` state fixture migrates to a suspended generation with `quality-mapping-changed`; a `1.2.0` fixture still validates; `tierEscalation: "deep"` is accepted on a Quality/baseline packet; `escalated: true` on a Quality packet is still rejected.
- [ ] `node scripts/compare-native-agent-baseline.mjs --base 6055c94` passes with the declared deltas, and its pinned stdout test passes.
- [ ] The `build-context` instrument accepts baseline implementers on `deep`, candidate implementers on `deep-fast`, and candidate `deep` only with a tier escalation; `pnpm eval build-context verify` reports no integrity error.
- [ ] `build-delegated-run`'s terminal result carries the escalation count, and the summaries of `build`, `fix`, `refactor` and `maintain` render the count rule.
- [ ] `git grep -n -i -E "three provider-neutral tiers|three tiers|twelve generated variants|six standard base roles"` and a grep for a `mechanical`/`standard`/`deep` list without `deep-fast` return no hit in `src/`, `build*.mjs`, `scripts/`, `evals/`, `test/`, `docs/developer-guide/` or `AGENTS.md`, except history entries.
- [ ] CI order passes: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.

## Validation plan

- Catalog evidence for every new model ID and effort in the PR body (Approach step 1).
- Unit tests for vocabulary, mappings, allowlists, hyphenated spawn-line regex, move table, escalation rule, variant generation, inventory schema 3, `selectTransport`, pilot migration with real `1.3.0` and `1.2.0` fixtures, and `tierEscalation`.
- Inspect built sidecars of one implementer and one reviewer per target.
- `node scripts/compare-native-agent-baseline.mjs --base 6055c94`.
- CI order above, run through `t3-project`.
- `pnpm eval <suite> verify` for `merge-gate`, `iterate`, `next-steps`, `build-context` and `focus`; report the debt in the PR.

## Assumptions and open points

- The T3 catalog offered `gpt-6-luna`, `gpt-6.1-terra` and `gpt-6.2-sol` with the required efforts on 2026-12-04; the Codex CLI side is assumed to match and is re-checked in Approach step 1.
- The Claude mappings and both panel models stay unchanged, because the user's update named only Codex tier values.
- Eval host pins that name the recording host's own model (`evals/_scaffold/host-qualification.mjs` ~31, `evals/focus/_scaffold/launch-attestation.mjs` ~9, `evals/build-context/profiles.json` `rootModel`) are not tier mappings and stay unchanged; moving them is a separate instrument decision. Historical evidence and acceptance records are never rewritten.
- Behavioural eval evidence goes stale through this change; re-recording is manual and outside this plan.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    2 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    1 |
| Error cases     |        1 |         3 |    0 |
| Testability     |        0 |         2 |    0 |
| Scope           |        0 |         2 |    1 |
| Maintainability |        0 |         0 |    2 |

### Findings

Deep review (this table). Every finding is incorporated. The blocking open point on the model
values was closed afterwards with the user's Codex values; that update was checked against the T3
catalog and the dependent guards, but not re-judged by a separate review pass.

- Error cases, Critical: the escalation marker collided with the existing Fast→Quality `escalated` field. Now a distinct `tierEscalation` enum with record schema 4.
- Architecture, Important: marker scope undefined. Now set on `finalize` for any escalated spawn of the packet, initial or correction.
- Architecture, Important: the identity covered only `deep-fast` while escalated packets run on `deep`. The identity now hashes both mappings, and the model update is bundled (user decisions).
- Error cases, Important: the escalation trigger was imprecise. Now the second failure of the same packet, with eligible correction kinds named and a fresh spawn required (user decision).
- Error cases, Important: Fast fallback vs. the retry rule was circular. The continuation now runs on `deep-fast` and is not counted.
- Testability, Important: the single instrument pin would have invalidated the baseline. Now a condition-aware mapping (user decision).
- Testability, Important: the baseline proof named the wrong base. Now `--base 6055c94` with split worker sets, deltas and pinned stdout.
- Error cases, Important: T3 transport gap. Edge case and `selectTransport` test added.
- Scope, Important: the catalog check was not executable by an implementer. Now owned by the orchestrator (user decision).
- Scope, Important: PR size. Kept as one PR, since the guards couple tier, implementers and pilot.
- Architecture, Note: inventory schema per harness. Both carry `deepFastWorkers`.
- Scope, Note: affected-files gaps filled.
- Architecture, Note: summary count relay across delegated runs specified.
- Data protection, Note: reasons are kept out of pilot state.
- Maintainability, Note: "one step" wording replaced by a move table, and the literal `deep-fast` site tier is forbidden.
- Maintainability, Note: `PRIOR_PROTOCOLS` digest provenance specified.

Earlier internal review in this run: 1 Critical, 5 Important, 6 Notes. All incorporated (pilot migration shape, inventory field, role-selection prose, per-default moves, eval instrument, native baseline proof, mandatory shared edits, catalog stop, grep criterion).

## Open points

- No open points.

## Build completion

**Date:** 2026-12-04

**Delivery:** this pull request (#922), finished from its plan draft.

**Requirement:** delivered as planned. A fourth provider-neutral tier `deep-fast` sits between
`standard` and `deep` (Claude `opus`/`medium`, Codex `gpt-6.2-sol`/`medium`); the five Quality
implementers default to it and escalate to `deep` only on the second failure of the same packet,
through a fresh spawn. The bundled Codex update sets `mechanical` `gpt-6-luna`/`low`, `standard`
`gpt-6.1-terra`/`medium`, `deep` `gpt-6.2-sol`/`high` and Fast `gpt-6.1-terra`/`medium`; Claude
mappings and panels are unchanged.

**Catalog check (Approach step 1):** `orchestrator_capabilities` on 2026-12-04 listed provider
`Codex (T3)` with `gpt-6-luna` low/medium/high/xhigh/max and `gpt-6.1-terra` and `gpt-6.2-sol`
low/medium/high/xhigh/max/ultra.

**Architecture decisions taken during the build:**

- `model-selection select` takes a new integer input `failures` (0–1000); a `deep-fast` → `deep`
  move needs `retry: true`, a reason and `failures >= 2`, and on native Codex selects the role's
  `-tier-deep` sidecar.
- Pilot protocol 1.4.0: the 1.3.0 digest `sha256:63833dd5…` was read from the released protocol
  module at tags `effective-flow-v1.77.0` through `v1.85.0`; `tierEscalation` is a required field
  of every `finalize` packet in record schema 4, `none` for a packet that never started.
- The build-context instrument checks baseline workers against baseline pins taken from
  `de23f9b2` (`baselineDeepModel`, `baselineStandardModel` and efforts) and compares pairs by tier
  under each side's own pin; Codex escalation is inferred per parent and run.
- Relaying callers (`apply-review`, `apply-issues`, `iterate`, `autopilot`) relay the escalation
  count in one line each; `apply-plan` relays no summary and is unchanged.

**Deviations from the plan:**

- The acceptance grep for `gpt-5\.6-luna|gpt-6\.1-sol` keeps three accepted hits:
  `scripts/compare-native-agent-baseline.mjs` names the base build's `gpt-5.6-luna` as the delta
  source; `evals/build-context/profiles.json` keeps `rootModel` unchanged as planned and carries
  the `de23f9b2` baseline pins.
- The focus digest guard flagged the built `focus.md` (rendered Codex `standard` model). It is
  documented as a nonbehavioral difference in `docs/developer-guide/focus-host-acceptance.md`
  (the F record spawned no analysis leaf) and `test/fixtures/focus-digests.sha256` is updated.
- `docs/developer-guide/subagent-progress-coverage.md` and `transcript.mjs` of the build-context
  scaffold were touched beyond the affected-files table to keep their tests and role labels exact.

**Open points:** a Codex build-context baseline run may not launch until a new baseline is
approved, because `gpt-5.6-luna` is no longer in the T3 catalog. Behavioural eval evidence for the
suites that load the edited sources is stale and is re-recorded by hand.

**Validation:** `pnpm agent:check`, `pnpm test` (7783 tests; the single focus digest failure was
resolved as above and `test/focus*.test.mjs` re-ran 132/132), `node build.mjs` and
`pnpm test:distribution` pass. Review: one deep Node.js review, 1 Important and 5 Notes, all
incorporated in one pass.
