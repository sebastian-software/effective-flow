# One portable build

## Status

Active, December 26, 2026. This decision supersedes
[Native execution-profile representation](./native-execution-profile-representation.md) and carries
the rules for Fast on the portable build forward (see "Fast on the portable build").

## Context

Effective Flow built three variants of one skill: a native Claude Code build, a native Codex build
and a harness-neutral portable build. Users received only the portable one. The delivery branch
publishes nothing else, DALO and Skills CLI discover exactly one candidate, and the maintainer also
runs only this build in production. The two native variants still cost work on every change: the
build rendered and checked three outputs, tests, the distribution suite and local installation
followed all three, and a local install tested an artifact that was never released.

A native build also could not delegate through T3 Code, because only the portable build carries the
model pins that [`delegate_task` transport](./t3-delegate-task-transport.md) needs, and T3 Code is
the maintainer's main environment.

The protected macOS validation existed only for native Codex. Its scripts, workflow, shipped helpers
and tests amounted to more than 10,000 lines, and the maintainer no longer needs it.

## Decision

**One build.** The repository builds, tests, releases and locally installs exactly one skill: the
portable build. `dist/` contains only `portable/`, the release archive and the delivery branch hold
only that skill, and the distribution suite fails when a native directory, sidecar or inventory
appears. Claude Code and Codex stay supported harnesses; both run the portable build and start
workers through their built-in subagents or, where eligible, through T3 Code. What disappears is the
separate package for each harness, not the harness support.

**Worker limits live in the contracts.** The native frontmatter that only fed sidecars (`claude:`
with color and tools, `codex:` with the sandbox mode) is removed, and the build rejects a leftover
block. Each worker contract states its limits in its text: no worker delegates, and a worker
without write rights says so. The tests read one roster of worker rights
(`test/support/worker-capabilities.mjs`) and check each contract against it. The model `tier:` stays
as the one top-level field.

**Protected macOS validation is removed in full.** It has no replacement. Planned builds keep their
ordinary local validation, limited evidence and the existing rules for environment limits. A
planned-build record that requests protected validation is refused with the named error
`REMOTE_VALIDATION_UNSUPPORTED`, in `create`, in stored requests and in stored receipts, instead of
continuing without that validation.

**Local installation installs the portable build.** `./install-skill.sh local` and `./local-link.sh`
install it for Claude Code and Codex as a copy or a link, and remove sidecars that earlier native
installations left behind, limited to the files a valid ownership manifest records or, without one,
the fixed historical names. A local copy carries a marker file that names its own location, so the
default DALO install can recognize and replace it, and only there. The local commands still replace
whatever occupies the skill directory; only agent files of the user are protected.

**Stored pilot records stay readable.** Pilot records with a native installation kind remain valid
input and can be completed. New workflow runs and new merge-gate observations accept only
`portable`. The restriction applies at admission and leaves the pilot protocol, its digest and its
policy wording unchanged, because a new protocol version would suspend open generations.

**Long checks in Claude Code outside T3 Code** are qualified for the portable build by a maintainer
decision without a prior run; see [Top-level gate runs](./top-level-gate-runs.md#portable-claude-code-row-2026-12-26).

**Test removal is an owner exception** recorded in the
[pragmatic test and release policy](./pragmatic-test-release-policy.md).

## Fast on the portable build

These rules were owned by the superseded ADR and remain in force:

- Quality and Fast remain provider-neutral intents in the shared policy. Concrete model names and
  efforts live only in build metadata (`AGENT_PROFILE_MAPPINGS`, `MODEL_TIER_MAPPINGS`), never in
  workflow prose or project configuration. `executionProfiles.fast.enabled` stays a Boolean.
- The build renders a Fast tier line from `AGENT_PROFILE_MAPPINGS.fast` beside the Quality (`deep`)
  line at the first implementation spawn of `build`, `refactor` and `fix`. A portable manager has no
  role file that could override a per-spawn parameter, so the parameter decides. The Fast tier line
  is exempt from the provider-alias guard by name.
- A harness is qualified only when the shipped qualification record
  (`src/scripts/fast-harness-qualification.json`) states a `qualified` probe outcome and a
  Fast-mapping identity equal to the current mapping, and the pilot generation's snapshot records
  the same. The build fails when the identity differs. Anything else, including a missing `model`
  parameter on Claude Code's Agent tool, selects Quality and records `profile-unavailable`.
- Capability is part of eligibility. A missing mapping, an unqualified harness or a missing spawn
  mechanism records `profile-unavailable` before any Fast attempt and selects Quality. On Claude
  Code, the presence of `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` has the same effect. Detection is
  presence-only: the value is never read, relayed, displayed or persisted.
- A host rejection after Fast was actually requested consumes the sole attempt, records
  `spawn-rejected` and continues once with Quality. Exclusions, unavailability, escalation and
  correction use Quality.
- A per-packet `modelCompliance` check reads the child's actual model; a mismatch keeps the work and
  leaves only the Fast metrics. One host's probe qualifies the harness for every install of a
  release, and a provider gateway may map aliases differently, so the per-packet check, not the
  probe, backs each Fast claim.
- The harness family comes from the parameter shape of the spawn tool alone; a client surface such as
  T3 Code is not a signal.
- `build` Phase 2, `refactor` Phase 3 and `fix` Phase 3 stay the three adopting phases, each
  executing the policy's runtime capability gate immediately before selection. Only an eligible
  packet in an active pilot generation requests Fast.

## Alternatives and tradeoffs

- **Keep the native builds.** Rejected: nobody installs them from the archive, which documents them
  as a verification artifact, yet every change paid for three outputs, and a native install was not
  the released artifact.
- **Keep the native builds optional behind a switch, or ship a transition period or a fallback
  build.** Rejected: the maintainer asked for one complete change, and a switch would keep every
  cost of the second build.
- **Keep a native Claude build only, because it enforces worker limits.** Rejected: the production
  path already runs without that enforcement, and the build could not delegate through T3 Code.
- **Keep the protected macOS validation without native Codex.** Rejected: its only consumer was
  native Codex, and the maintainer no longer needs it. Its removal also leaves the receipts and
  state checks of planned builds smaller and without a remote lane.
- **Replace protected validation with another remote lane.** Rejected: no consumer needs one.
- **Rewrite the pilot protocol to forbid native kinds.** Rejected: a new protocol version suspends
  open generations. Admission refuses native kinds and the protocol stays unchanged.
- **Have the local commands protect an unknown copy in the skill directory.** Rejected: the
  maintainer keeps the replacement behavior; only agent files of the user are protected.

## Consequences

- **The harness no longer enforces worker limits.** The withheld `Agent` and `Task` tools of a Claude
  worker, the read-only tool lists of reviewers and the Codex sandbox mode are gone. A worker could
  start its own subagent, and a reviewer could write files or run commands, despite its
  instructions. This is the situation of every portable installation before this change; the
  parent-side checks (Git state snapshots around a worker, the publication scan, the `plan-lint`
  projections) detect a change after the fact. Neither prose nor a roster test prevents it.
  [T3 `delegate_task` transport](./t3-delegate-task-transport.md) had already accepted this for T3
  children.
- **Codex runs without Fast** until its portable qualification probe succeeds (issue #1090). Its
  workers use Quality settings. The maintainer's production use does not change.
- Local testing uses the artifact that is released, and the build, the tests and the distribution
  suite follow one output.
- Existing eval evidence for changed sources becomes visible debt under the pragmatic test and
  release policy. Planned-build delegation stays disabled; its activation bar names one portable
  lifecycle lane each for Claude Code and Codex, without Fast.
- Tests that protected only removed parts were deleted, and the cases and assertions removed from
  the remaining tests are recorded in the policy note.
- The change is non-breaking for users of DALO and Skills CLI. The release changelog names the
  removed builds and the changed long checks.

## Review triggers

Review this decision when a harness gains a way to enforce worker limits that a portable
installation can use, when the Codex Fast qualification (issue #1090) succeeds, or when a consumer
needs a build that differs from the portable one.

## References

- [Native execution-profile representation](./native-execution-profile-representation.md), superseded
- [Per-spawn model tiers](./per-spawn-model-tiers.md)
- [Risk-aware model-tiering pilot policy](./risk-aware-model-tiering-pilot-policy.md)
- [T3 `delegate_task` as a delegation transport](./t3-delegate-task-transport.md)
- [Top-level gate runs](./top-level-gate-runs.md)
- [Pragmatic test and release policy](./pragmatic-test-release-policy.md)
- [Build system](../developer-guide/build-system.md)
- [Switch to one portable build](../plan/archive/2026-12-26-switch-to-one-portable-build.md)
