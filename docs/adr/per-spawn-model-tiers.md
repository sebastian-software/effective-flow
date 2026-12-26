# Per-spawn model tiers

## Status

Active

Both manual host checks ran on 2026-10-16:

- **Claude Code 2.1.292:** in an `effective-flow review` run following the built portable `review.md`, the subagent transcripts show the rendered tiers taking effect.
  - The design-decision collectors and the `code-validator` ran on `claude-sonnet-5-5` with effort `medium` (`standard`).
  - The `nodejs-reviewer` ran on `claude-opus-5-5` with effort `high` (`deep`).
  - A direct Agent call with `model: haiku`, `effort: low` ran on `claude-haiku-5-5` with effort `low` (`mechanical`).
  - A built-in Explore spawn accepted the `standard` override as well.
  - `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` counter-check: headless `claude -p` runs with `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1` and `CLAUDE_CODE_SUBAGENT_MODEL=sonnet` on CLI 2.1.292 (Sonnet and Opus parents), repeated with the desktop app's bundled 2.1.299 (Opus parent); both versions behaved the same.
    - The host removed the `model` parameter from the Agent tool, and `effort` stayed available.
    - In both runs the child ran on `claude-sonnet-5-5` with the passed effort `high`, including under the Opus parent, so the host enforces the forced model.
    - Found gap: the orchestrator could not check the variable's presence, because the permission layer blocked every environment probe. It read the missing `model` parameter as "host without the parameter, inherits the parent's model". It therefore reported an inherited Opus model that did not run, and it passed `effort` although the rule says to pass no tier parameters. The rule now treats a missing `model` parameter on the Claude Code Agent tool as the host forcing the subagent model, passes only `effort`, and reads no environment variable.
    - Re-check with the revised rule (2.1.299, Opus parent, same variables): the orchestrator used only `Read` and `Agent`, passed only `effort: high`, reported that the host sets the subagent model, and the child ran on `claude-sonnet-5-5` with effort `high`.
- **Codex CLI 0.159.3:** `codex exec` spawned the built-in default agent with `model: gpt-5.6-luna`, `reasoning_effort: low` and with `model: gpt-5.6-sol`, `reasoning_effort: high`. Both overrides were accepted, and the child threads' recorded settings show exactly those values.
  - A child spawned a nested default agent at depth 2. Without its own override, the nested agent inherited the child's `gpt-5.6-sol`/`high`.
  - The parent thread itself ran on the host default `gpt-6.1-sol`, a newer model than the `deep` mapping named then.
- **Codex `deep` mapping change, Codex CLI 0.159.3:** `deep` moved from `gpt-5.6-sol`/`high` to `gpt-6.1-sol`/`high` (see "Review triggers"). A read-only `codex exec` spawned the built-in default agent with `model: gpt-6.1-sol`, `reasoning_effort: high`. The override was accepted: the spawn call carried both values, and the child thread's `turn_context` records `gpt-6.1-sol`/`high`.
  - The earlier check verified the `gpt-5.6-sol`/`high` override for a child and saw `gpt-6.1-sol` only as the parent's configured default. In this check the parent's configured default is also `gpt-6.1-sol`/`high`, so the child's recorded settings alone do not tell the override from inheritance; the accepted spawn call does.

Status note, December 26, 2026: the native Claude Code and Codex builds are removed
([One portable build](./one-portable-build.md)), so every statement below about native sidecars,
native frontmatter as the harness-enforced fallback, generated Codex `-tier-mechanical` and
`-tier-deep` role files, the Fast role of a native target and the native baseline-comparison deltas
describes the state until then. The portable rendering is unchanged: one artifact with harness-keyed
tier values at each spawn, the `deep`-tier Quality mapping, the role default from the top-level
`tier:` and the Fast tier line on a qualified harness. No role file supplies a fallback any more, so a spawn
that loses its tier parameters to a host rejection inherits the host default, and the per-spawn
parameters decide on Codex too. The activation bar for planned-build delegation, which named both
native Fast compatibility lanes, now names one portable lifecycle lane per harness without Fast. The
provider-name guard still lets only the build-generated tier text name a provider.

## Context

Effective Flow orchestrators start many subagents, but only the native worker sidecars carried a
model. A local investigation of usage from 2026-10-11 to 2026-10-16 found that 99.4 % of Claude Code
usage ran on the strongest model at effort `high`. The orchestrator main session carried 68 % of
the cost, 90 % of it cache reads and writes. The subagents carried the other 32 %: portable
`general-purpose` workers and Explore fan-outs inherited the parent model, because
[Native execution-profile representation](./native-execution-profile-representation.md) kept
portable output Quality-only and build guards blocked model metadata there. Sessions dominated by
`merge-gate` carried 68 % of the total. Only aggregates are recorded here; the detailed
measurements stay local.

Host capability moved as well. Claude Code takes a per-invocation `model` (aliases `haiku`,
`sonnet`, `opus`) and `effort` on its Agent tool, and the per-invocation value wins over agent
frontmatter and over `CLAUDE_CODE_SUBAGENT_MODEL`. Codex accepts per-spawn `model` and
`reasoning_effort` parameters, but the native role file's model and reasoning settings win when
both are present. The Codex role files therefore carry the Fast and tier variants, while a base
role remains safe for direct invocation.

## Decision

**Four provider-neutral tiers.** `mechanical`, `standard`, `deep-fast` and `deep` name the class
of model a spawn runs on. Workflow prose names only the tier. `MODEL_TIER_MAPPINGS` in `build.mjs`,
next to `AGENT_PROFILE_MAPPINGS`, is the one place that maps each tier to concrete values:

| Tier         | Claude Code         | Codex                      |
| ------------ | ------------------- | -------------------------- |
| `mechanical` | `haiku` / `low`     | `gpt-6-luna` / `low`       |
| `standard`   | `sonnet` / `medium` | `gpt-6.1-terra` / `medium` |
| `deep-fast`  | `opus` / `medium`   | `gpt-6.2-sol` / `medium`   |
| `deep`       | `opus` / `high`     | `gpt-6.2-sol` / `high`     |

Amended 2026-12-04: a fourth tier, `deep-fast`, sits between `standard` and `deep`, and the Codex
values changed; see the review note of that date.

The build validates the mapping: exactly these tiers, Claude models limited to `haiku`, `sonnet`
and `opus`, and only supported effort and Codex model and reasoning-effort combinations. `deep`
lowers the Claude effort of reviewers and the merge-conflict resolver from `xhigh` to `high`, a
deliberate cost decision; Quality implementers run on `deep-fast` and reach `deep` only through an
eligible escalation. The concrete values are build metadata and may change without superseding
this record, except for the `deep` values, which the pilot protocol binds (below).

**The role default is the single source.** Each `src/agents/*.md` declares one top-level `tier:`.
Quality implementers are `deep-fast`; reviewers and the merge-conflict resolver are `deep`; the
validator, test, end-to-end, documentation and marketing writers are `standard`. The native Claude and Codex frontmatter is
derived from it and remains the harness-enforced fallback for a spawn that passes nothing. The
generated Codex role files are authoritative when a spawn also carries model or reasoning
parameters. A per-agent model or effort field in source fails the build.

For a named Codex role, the base sidecar is the role default. An allowed one-step move of a
standard role selects its generated `-tier-mechanical` or `-tier-deep` sidecar; returning to
`standard` selects the base sidecar again. A tier variant preserves the base role for defaults and
retry rules, and a mechanical variant is never a new retry default. Deep roles have no tier
variants. Built-in/default spawns use the rendered Harness values directly.

**Spawn-site markers.** Every spawn instruction in `src/tools` and `src/shared` carries a marker
line `<!-- spawn-site:<tool>/<id> -->`. The build replaces it with the site's resolved tier and the
tier's values in the target's own form, so the values sit at the decision point and a skipped lazy
load cannot leave a spawn silently inheriting the parent model. The site table in
`src/shared/model-tiers.md` (columns `Site`, `Spawn`, `Tier`, `Down`) assigns each site a tier or
`role:<agent>` (resolving to the role's tier) and flags whether the margin may move down. The
lazily loaded `model-tiers` fragment holds the rules and the table; the mandate's tier sentence
points to it. Sites are:

- worker spawns (implementers, reviewers, validators, test and documentation writers, the conflict
  resolver), resolved through their role;
- read-only exploration and analysis sub-agents: `standard`, unless they meet the `mechanical`
  eligibility criteria ([Build system: Model tiers](../developer-guide/build-system.md#model-tiers));
- fan-outs reviewing a plan or concept, and delegated implementation workflow runs: `deep`
  (amended 2026-11-09: the delegated `merge-gate` and `iterate` orchestration runs are `standard`,
  see the review note below);
- the read-only skeptic that tries to refute the draft diagnosis of `investigate`
  (`investigate/skeptic`): `deep`, never moves down.

The `concept-review` fan-out is `deep` by analogy with the `plan-review` fan-out. The two
delegated implementation runs (`apply-issues`, `apply-review`) are `deep` because each orchestrates
its own `deep` workers, while the `iterate` round that `merge-gate` dispatches is `standard` and
`iterate`'s own per-item delegations (`iterate/item-delegation`) stay `deep`. A site is `mechanical` only under the
eligibility criteria in [Build system: Model tiers](../developer-guide/build-system.md#model-tiers);
`pr/body-draft` is the first such site.

**Every spawn carries a tier, in every target.** Claude passes `model` and `effort` on the Agent
tool, Codex `model` and `reasoning_effort` on the spawn, and native targets pass them as well, so
one rule governs all targets.

**A bounded one-step margin.** A `deep` role or site never moves down; a cheaper implementer exists
only through the gated Fast selector. A `standard` role or site may move one step up or down for a
stated reason that appears in the spawn handoff and in the run summary, except at sites flagged
`Down: no`, such as the validator of a conflict resolution or any validation or correction after a
Fast packet. A move past either end of the scale is a no-op, and a retry or correction after a
failed attempt runs at least on the role or site default. A correction or respawn without a site
line of its own resolves through its role default.

**Portable renders harness-keyed values.** Portable output is one artifact for both harnesses. Its
`model-tiers` fragment carries a generated table with one column per spawn mechanism, and each
spawn site carries a short two-harness form. A host with neither mechanism inherits as before and
says so once. Provider model names may appear in portable output only in this build-generated tier
text; the guard recognizes both shapes, and a native target may name only its own provider.

**Host overrides are respected.**

- On Claude Code, an Agent tool without a `model` parameter means the host forces the subagent
  model, as `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` does: the orchestrator passes only the tier's
  `effort`, never probes the environment, and says once that the host sets the subagent model. The
  force counter-check showed that the host then drops the parameter and honors `effort`. This is
  the opt-out for the model; without it, a
  per-spawn tier now wins over `CLAUDE_CODE_SUBAGENT_MODEL`.
- A spawn rejected because of a tier parameter is retried once without it, or without both when it
  is unclear which one was rejected. The rejected parameter is omitted for the rest of the run and
  reported once.
- `CLAUDE_CODE_EFFORT_LEVEL` overrides the effort. It is documented and not detected.

**The Fast pilot keeps its contract.** `{{AGENT_PROFILE:X:fast}}`, its gate, its first-attempt rule
and its measurement are unchanged. A Fast spawn selects the generated Fast role in native Claude
Code and Codex targets without model or effort overrides. Codex role-file values win over spawn
parameters; Claude invocation values would override its Fast sidecar. The Quality intent token
is unchanged; the configured strongest capability it names is the role's `deep` tier. The
Quality-mapping identity, a SHA-256 digest of the canonical `deep` values per harness, is part of
the pilot protocol, so a change of those values starts a new generation. The digest, rather than the
values, lets the portable copy of the protocol module stay free of provider names; the build checks
it against `MODEL_TIER_MAPPINGS`. Prior protocol digests map to a suspension reason: `1.1.0` to
`quality-mapping-changed` (a generation persisted under it migrates once to a suspended state and
can only be reviewed and discarded) and `1.2.0` to `protocol-parameters-changed` (see the amendment
of 2026-11-21).

**Relation to earlier decisions.** This record supersedes the portable restriction in
[Native execution-profile representation](./native-execution-profile-representation.md), which kept
portable output Quality-only and without model metadata: portable spawns now carry tiers, and
the 2026-11-21 amendment lets a qualified portable harness select Fast. It amends
[Risk-aware model-tiering pilot policy](./risk-aware-model-tiering-pilot-policy.md) in the same
way for portable output, and it sharpens what Quality means there. The Codex host check (see
"Status") satisfies the review trigger of the representation record on per-spawn contracts.

**Lean orchestrator (shipped as the second change).** The heaviest inline orchestrator work moved
out of the main session; the tier rules above are unchanged.

- The delegation mandate carries one sentence: the orchestrator sends other substantive work to a
  sub-agent unless a tool's in-run rule binds it or the triviality exception applies.
- Judgment for `plan`, `plan-review`, `plan-issue`, `concept` and `concept-review` runs in one
  read-only `deep` sub-agent after the artifact is written. `review` and `refactor` keep inline
  judgment. **Superseded in part:** `plan-issue` writes no plan any more and therefore has no
  judgment step ([plans only in files](file-only-plans-issue-state-sync.md)).
- `merge-gate` runs as one delegated run (at `deep` when shipped; `standard` since 2026-11-09). The caller keeps Phase 0 and a closed table of
  user questions; a new run state `relayed` means the user is reachable through the caller, so
  every user gate returns `BLOCKED-USER <question-id>` and the caller re-dispatches with the
  relayed answer. Without nested spawns the caller runs the gate inline and says so once. Each
  `iterate` round the gate delegates runs in its own built-in subagent (same tier change).

Mechanics: [Build system](../developer-guide/build-system.md) (the split core and its budget) and
the shipped fragments `central-reasoning-delegation` and `merge-gate-delegated-run`.

**Current disposition (November 4, 2026).** The [pragmatic test and release policy](pragmatic-test-release-policy.md) disables unqualified planned-build workflow delegation before mutation. `build` uses the existing complete inline Quality phases 2–7 with every specialist and gate; Fast configuration cannot activate the separate delegation route. The design below is dormant pending applicable behavioural/native acceptance and reviewed source activation. Existing post-mutation recovery rules remain binding.

**Planned-build boundary (2026-10-20).** The dormant transport design, after source/status/clarification/configuration and approval checks, starts exactly one initially fresh `deep` built-in workflow orchestrator for phases 2–7; `apply-plan` follows this caller without another child boundary. Existing Quality roles, independent review, validator correction order and Fast selection remain unchanged. The runner's one bounded read-only nesting probe is `standard` with no downward move. This deliberately tests the required leaf depth rather than assuming that a successful first spawn proves nested support. Named workers remain leaves.

User questions pause and continue the same runner by retained opaque handle. Transient pilot capabilities stay in that agent, with no capability persistence or fresh-agent transfer. A lost agent after mutation stops with recoverable artifacts and unproven finalization reported. A host without nesting or same-agent continuation before mutation uses the complete inline phases, marked isolation unavailable. The parent consumes bounded artifact projections and validates durable gate evidence, including after execution-worktree removal; the byte/line limits do not claim host context guarantees. Only an originating interactive build can relay its existing publication ask; merge-gate's separate relay remains unchanged. The terminal continuation projection belongs to a new independent workflow rather than reusing this runner.

Activation of the delegated-default route remains prohibited until behavioural scenarios, paired portable Quality measurements and both native Fast compatibility lanes satisfy the approved plan. Those measurements establish context/cost claims; structural guards alone do not. Acceptance must bind the candidate including its proposed activation edit; a disabled source cannot qualify a later enabled one. The current implementation remains a draft candidate: the Claude host probe is rate-limited, and the Codex nested/same-agent continuation probe has no workload measurements, so no reduction or release-readiness claim follows from the structural work.

**Scoped exception: the panel site.** `backlog-audit/panel` is the one spawn site whose model is
not the tier mapping's. It is marked `Panel: yes` in the spawn-site table, stays `deep`, and never
moves. Each panel member runs on a model from `PANEL_MODEL_ALLOWLIST` in `build.mjs`, per harness,
which the build validates and ships in the model-selection contract; `model-selection select`
accepts `panelModel` only at a panel site and rejects a model outside the allowlist or equal to the
harness's `deep` model. The effort comes from the `deep` mapping. Workflow prose still names only
tiers: the panel line renders "the `model-selection` panel model", and the provider-name guard
covers the allowlist. The Claude list names `fable` and the Codex list `gpt-6.3-astra`; each
differs from its harness's `deep` model.

## Alternatives and tradeoffs

- **Keep portable Quality-only.** Rejected: portable workers were where the unmanaged inheritance
  cost arose, and the two harnesses already take per-spawn parameters.
- **Name models in workflow prose.** Rejected: aliases change faster than workflows, and prose
  would scatter the mapping. Tiers keep one build-owned map.
- **Put tier values only in a lazily loaded fragment.** Rejected: a skipped load would leave a
  spawn on the parent model. Rendering the values at each marker costs a line per site and closes
  that gap.
- **An unbounded or symmetric margin.** Rejected: letting a `deep` role move down would open an
  ungated cheaper implementer beside the Fast pilot.
- **A configuration key for tiers.** Rejected: tiers are build metadata like the Fast mappings; the
  only model-related project key stays `executionProfiles.fast.enabled`.
- **Resume pilot generations across the effort change.** Rejected: Quality evidence from before and
  after the change would mix on every machine without any visible boundary.

## Consequences

- Subagents stop inheriting the caller's strongest model by default in all three targets, trading
  some strength on `standard` roles for lower cost. Re-measuring Claude Code usage after the change
  decides whether further sites are added.
- Native Claude implementers, reviewers and the conflict resolver run at `high` instead of `xhigh`.
  Native Codex implementers, reviewers and the conflict resolver run on `gpt-6.1-sol` instead of
  `gpt-5.6-sol`, at unchanged `high` reasoning. The baseline-comparison script allows exactly these
  two configuration deltas (`claude-deep-tier-effort`, `codex-deep-tier-model`) and the mandate
  sentence delta, and nothing else.
- Every spawn instruction needs a marker and a table row; the build fails on a missing, unknown,
  duplicate or surviving marker. Workflows add context lines per includer of the mandate.
- A user with `CLAUDE_CODE_SUBAGENT_MODEL` set now sees the per-spawn tier win; the opt-out is `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`, which fixes the model while the tier's effort
  still applies.
- Existing pilot generations under protocol `1.1.0` or `1.2.0` are suspended once and must be
  reviewed and discarded before a new baseline starts.
- A host that rejects a tier parameter degrades to a spawn without it, which inherits or takes the
  native fallback; this is reported once and never blocks a run.

## Review triggers

Review this decision when a harness changes its per-spawn parameter or precedence contract, a
fourth tier or a `mechanical` site is added, usage re-measurement shows the targets missed, or the
`deep` mapping changes (which also needs a new pilot protocol generation boundary). Concrete model
aliases outside the `deep` identity are deliberately not review triggers. The Codex host check
showed a host default (`gpt-6.1-sol`) newer than the mapped `deep` model; moving `deep` to it was
such a `deep` mapping change and is recorded under "Status". It landed while protocol `1.2.0` was
unreleased, so the Quality-mapping identity changed within `1.2.0`: no released generation spans
the old and new value, and the `1.1.0` migration stays the only generation boundary.

## Review notes

**2026-10-17: a `mechanical` site is added.** This exercises the review trigger above.

- **Decision:** issue #531 is re-scoped from extending the Fast execution profile to a real
  `mechanical` site, because `commit`, `pr`, `deliver` and `cleanup` carry no spawn site a profile
  could switch. The Fast profile stays untouched.
- **Criteria:** the five eligibility conditions live in
  [Build system: Model tiers](../developer-guide/build-system.md#model-tiers).
- **Site:** `pr/body-draft`, the PR body draft in `pr` step 9.
- **Dropped candidates:** none of them moves work out of the orchestrator.
  - Commit message: `commit` reads the full staged diff and derives the type itself, so a spawn
    would re-read the diff and take over a release-relevant judgment.
  - PR title: its type is the same release-relevant judgment and may need a question to the user.
  - Cleanup inventory: a raw-facts spawn returns roughly what it reads, and parts of `cleanup`
    Phase 1 are safety checks.
- **Host check, Claude Code 2.1.292:** the implementing pull request #569 was created by following
  the branch build's `dist/claude/effective-flow/tools/pr.md`, read from the implementing worktree
  rather than installed, because the installed skill is DALO-managed. The top-level `apply`
  orchestrator ran it inline as a committed handoff, on a branch with two commits.
  - The subagent transcript shows the body draft on `claude-haiku-5-5` with effort `low`; its only
    commands were `git -C <root> diff <base>...<head OID>`.
  - The orchestrator accepted the draft unchanged: nothing was stripped, the supplied `Closes #531`
    was present, and the lifecycle receipt was appended after the check.
  - The orchestrator's own reads stayed at the commit messages, `--stat` and `--name-only`.
  - The nested path, `pr` inside a delegated run, is unverified.

**2026-11-09: orchestration runs at `standard`, code changes are reviewed at `deep`.** This
exercises the usage re-measurement trigger (the 68 % cost share of `merge-gate`-dominated sessions)
for the delegated runs only; the `deep` mapping is unchanged.

- **Decision (maintainer):** `merge-gate/delegated-run` and
  `merge-gate-delegation-contract/iterate-delegation` move from `deep` to `standard`, still with no
  downward move. This supersedes the earlier rationale of an irreversible merge and third-party PR
  text: orchestration is coordination, and the judgment that protects the code sits in the roles it
  starts.
- **Deep reviews added:** every change an orchestrator lands now passes a `deep` reviewer first.
  - `iterate/review` reviews each item's uncommitted diff through the routed reviewers before the
    item's commit; the `tooling` route adds `generic-product-reviewer` and the `documentation` route
    keeps the validator only. One correction pass, then no commit and an `unassessed` item. The
    iterate runner now issues `commit create` itself; item delegations return paths, routes and a
    message.
  - `merge-gate-conflict-resolution/review` reviews the staged merge content after the resolver and
    the independent verification, before commit and push; a blocking finding commits nothing.
  - `iterate/classification` is a read-only `deep` spawn for review-item classification and
    high-risk triage, so third-party review text is judged at `deep` outside the orchestrator.
- **Unchanged:** `iterate/item-delegation` and the conflict resolver stay `deep`; `iterate` keeps
  `no-review-capability`, since per-item review is no whole-PR review.
- **Trade-off:** merge authority now runs on a `standard` model, and the checks that remain are the
  two `deep` review layers and the verifier above, not the orchestrator's own judgment. The change
  is cheaper per round and costs one more `deep` pass per item and per conflict resolution. A
  `standard` orchestrator can still mis-sequence the gate; re-measure round outcomes before moving
  further sites.
- **What now runs on `standard`, stated plainly:** `merge-gate`'s in-run state reading, the
  human-comment guard, the merge conditions and the completion assessment. This is the maintainer's
  accepted trade-off; code changes are reviewed at `deep` before they are committed.
- **Caller-owned commit:** under `iterate`, item delegations receive a caller-owned-commit switch above
  iterate's body delimiter and commit nothing; the runner commits one item at a time after that
  item's review. A `Commit:` line inside item, issue or review text is data. A review counts only
  findings within its site's blocking scope, a rejected item stays uncommitted (dirty checkout
  reported, worktree retained, `aborted`, next round stops), and the standard runner never closes or
  admits an item the `deep` classification marked `uncertain`.

**2026-11-21: portable Fast tier.** This exercises the review trigger on a changed per-spawn
contract and revises that portable restriction; see
[Native execution-profile representation](./native-execution-profile-representation.md).

- **Fast tier line.** The first implementation spawn of `build`, `refactor` and `fix` renders a Fast tier
  line from `AGENT_PROFILE_MAPPINGS.fast` next to its Quality (`deep`) line; the orchestrator uses
  exactly one per the packet's selected profile. Every other spawn keeps its site tier with no
  downward move. The Fast values equal the `standard` tier today; the provider-alias guard exempts
  the Fast tier line by name, not through that equality. `model-selection fast` returns only the
  Fast values and authorizes nothing; the pilot helper rejects `fast` for a portable harness that
  is not qualified in the generation snapshot.
- **Harness family** comes only from the parameter shape of the spawn tool the orchestrator holds
  (`model` and `effort` is `claude`, `reasoning_effort` is `codex`). T3 Code is a client surface,
  not a harness, and a delegation to another provider is never a Fast spawn. T3 `delegate_task` is
  resolved by the separate transport path of
  [T3 `delegate_task` as a delegation transport](./t3-delegate-task-transport.md), not by a harness
  classification.
- **Narrow environment exception.** The `claude-subagent-transcript` adapter of `model-selection
verify` reads `CLAUDE_CODE_SESSION_ID` and `CLAUDE_CONFIG_DIR`, builds exactly
  `<projects>/<project>/<session>/subagents/agent-<id>.jsonl` and rejects traversal and symlinks.
  `<projects>` is `$CLAUDE_CONFIG_DIR/projects` for an absolute value and `~/.claude/projects` when
  the variable is unset, as Claude Code stores it; any other value is `unverified`. `<project>` is
  the working directory's Claude project name; because the helper's working directory may differ
  from the session's, it otherwise accepts the single directory in `<projects>` that holds the
  session, found by listing at most 4096 names without reading any file. It requires each entry's
  `sessionId` and `agentId` to match and extracts only `message.model`, `effort` and the host
  `version` from `type: assistant` entries; it returns no content, working directory, branch or
  task text. These are the only environment values the helper reads; the Codex `codex-rollout`
  adapter additionally reads the session's `cli_version`.
- **Fast compliance on every well-formed request.** `verify` with a Fast selection returns
  `data.modelCompliance` for every well-formed request: missing evidence or missing parent and child
  handles are `unverified`, as is an absent or unreadable installed qualification record, and an
  `INVALID_*` error records `unverified`.
- **Fast mismatch exception to `MODEL_MISMATCH`.** A Fast packet whose observed model or host
  version fails the check is `modelCompliance: mismatch`. The work is kept, because it still passes
  the run's validation and review, and only leaves the Fast metrics. A Quality `MODEL_MISMATCH`
  keeps its stop behaviour.
- **Probes, 2026-11-21.** Claude Code: the portable Agent tool with `model: sonnet`, `effort:
medium` ran the child on `claude-sonnet-5-5` at `medium` (host 2.1, under T3 Code), so the harness
  is `qualified`. Codex: the probe could not run, because the host refused the delegated session, so
  the harness is `unproven` and Codex stays Quality. One host's probe qualifies a harness for every
  install of the release, and a provider gateway may map aliases differently; the per-packet check
  is the safeguard.
- **Protocol `1.3.0`** replaces `1.2.0`, the digest shipped from v1.68.0 to v1.76.0. A generation
  persisted under `1.2.0` is suspended once with `protocol-parameters-changed` and can only be
  inspected, reviewed and discarded.

**2026-12-04: `deep-fast` tier for Quality implementers.** This exercises the review triggers on a
fourth tier and on a changed `deep` identity.

- **Four tiers** in scale order `mechanical < standard < deep-fast < deep`. `deep-fast` is Claude
  `opus`/`medium` and Codex `gpt-6.2-sol`/`medium`. The five Quality implementers declare it as
  their role default; reviewers, `acceptance-reviewer`, `merge-conflict-resolver`, every `deep`
  spawn site, including the delegated implementation workflow runs, and the panel keep `deep`. A
  spawn site never names `deep-fast` literally; it is reachable only through `role:`.
- **Moves are per default.** `standard` moves to `mechanical` or `deep` with a reason, `deep-fast`
  only to `deep`, on the second failure of the same packet, as a fresh spawn with `retry: true`;
  `mechanical` and `deep` never move. Codex escalates through a generated `-tier-deep` variant of
  each `deep-fast` role, because the role file sets the reasoning effort.
- **Bundled Codex mapping update.** `mechanical` is `gpt-6-luna`/`low`, `standard` and the Fast
  profile `gpt-6.1-terra`/`medium`, `deep` `gpt-6.2-sol`/`high`; the Claude values and the panel
  models are unchanged.
- **Pilot protocol `1.4.0`.** The Quality-mapping identity hashes both `deep-fast` and `deep`,
  because a tier-escalated Quality packet runs on `deep`; a generation persisted under `1.3.0`
  (v1.77.0 to v1.85.0) is suspended once with `quality-mapping-changed`. Final packets carry
  `tierEscalation` (record schema 4), and runs report the escalation count.

**2026-12-23: model pins and the Codex panel model move to the current catalog.** No
tier mapping changes, so this triggers no review of this decision; a changed pin is a review trigger
of the [T3 transport decision](./t3-delegate-task-transport.md). This note records the values.

- **Changed:** the T3 pins `opus` to `claude-opus-5-6` and `sonnet` to `claude-sonnet-5-6`, and the
  Codex panel entry to `gpt-6.3-astra`.
- **Checked against the T3 catalog and kept:** the T3 pins `haiku` (`claude-haiku-5-5`) and `fable`
  (`claude-fable-5-2`), and the Codex tier models `gpt-6.2-sol`, `gpt-6.1-terra` and `gpt-6-luna`.
- **Unchanged:** tiers, efforts, the tier mappings and the pilot identity.
- **Configured panel members:** a `gpt-6-astra` panel member or `--panel` value must be changed to
  `gpt-6.3-astra`; until then the member is visibly skipped.

## References

- [Native execution-profile representation](./native-execution-profile-representation.md)
- [Risk-aware model-tiering pilot policy](./risk-aware-model-tiering-pilot-policy.md)
- [Model tiers in the build system](../developer-guide/build-system.md#model-tiers)
- [Model tiers and host variables in configuration ownership](../developer-guide/configuration.md#model-tiers)
- [Pilot protocol: Quality-mapping identity](../developer-guide/model-tiering-pilot-protocol.md#quality-mapping-identity)
- [Getting started: calling model](../user-guide/getting-started.md#recommended-calling-model)

This is a living decision. Update this file in place when the current representation changes;
repository history preserves earlier states.
