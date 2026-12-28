# Same-worker correction

## Status

Active on T3 Code with the Claude driver; dormant on every other host

The fragment [`src/shared/same-worker-correction.md`](../../src/shared/same-worker-correction.md)
opens with a current-route line. It activates same-worker correction on T3 Code with the Claude
driver, the one host with a recorded acceptance (see "Host acceptance record"). On every other host
every correction goes to a fresh Quality spawn, and no worker is continued.

Status note, December 26, 2026: the native builds are removed ([One portable build](./one-portable-build.md)).
The tool-based edit path is now included by every worker whose rights in the worker roster
(`test/support/worker-capabilities.mjs`) include editing files, because the `claude.tools` frontmatter
that decided it is gone; the native baseline proof named below no longer exists. The correction
rule is unchanged, including its condition that the worker was dispatched through the harness's own
subagent mechanism.

## Context

An analysis of the subagent transcripts of one real `fix` run showed three implementer workers
with 64, 88 and 92 tool calls, against 13 to 23 for readers, the documentation writer and the
validator. Three causes stood out:

- **Re-exploration.** Each implementer began with 30 to 40 read-only calls that rediscovered
  locations the orchestrator or its examination subagent already held. The handoff carried the
  objective, roots and scoped paths, but no locations.
- **Fresh correction workers.** After two gaps in one packet and a failed contract test, a fresh
  worker re-read the work of the packets instead of continuing the workers that wrote the affected
  paths.
- **Shell edits.** Workers read with `sed -n` and changed files through script heredocs. That route
  hides diffs from the host UI, bypasses the harness's stale-file check and skips edit hooks, and a
  `sed -n` read does not satisfy the read-before-edit rule.

The goal is to cut repeated worker work without weakening the leaf-executor contract, Quality-only
corrections, the bounded correction rounds, the tier rules, the pilot measurement, the
model-selection checks or the release policy for new execution paths
([pragmatic test and release policy](pragmatic-test-release-policy.md)).

## Decision

Three parts. Two are active on every host; the third is active only on the accepted host.

**Handoff anchors (active).** The worker handoff field list of
[`delegation-mandate.md`](../../src/shared/delegation-mandate.md) and of the router
[`src/SKILL.md`](../../src/SKILL.md) gains anchors: a repository-relative path plus a symbol,
heading or test title, with a line number as a hint and an optional staleness label that is never a
location. The worker resolves each path against its own execution root and checks the anchor with
its first read; it drops and names an absolute, `..` or symlink-escaping path. Anchors are starting
points, not scope. The orchestrator forwards only anchors it already holds and runs no exploration
to produce them; each writing spawn site names only its anchor source.

**Tool-based edit path (active).** The eager fragment
[`worker-edit-path`](../../src/shared/worker-edit-path.md) is included by every worker whose
`claude.tools` contains `Edit` or `Write`, and by nothing else. Workers read ranges with the
harness's file-read tool and change files with its edit and write tools, even when host or
tool-server guidance permits shell edits. A scripted mechanical change across many files is the one
declared exception, under stated conditions. A newly created private temporary directory removed
before the result is the one exception to the write limits for the worker's own direct writes. The
native baseline proof declares the resulting worker-body deltas
(`delegation-mandate-handoff-anchors`, `worker-edit-path`,
`merge-conflict-resolver-worker-edit-path`).

**Same-worker correction (active on T3 Code with the Claude driver).** A correction continues the Quality worker that owns the
affected paths, with its context intact, where that is safe; otherwise a fresh Quality spawn
follows. It is distinct from the Fast to Quality retained-state continuation,
`scope-growth-continuation`, outcome continuation, the build-run same-agent continuation and a
keyword-recovery resume. The lazy fragment is loaded only at the Quality-only correction rules of
`fix`, `refactor` and `build-delegated-run`.

- **Owner.** The last worker that wrote the item's paths in this run, named by its handoff
  ownership and its returned changed-path list or attributed phase delta. No single match or
  ambiguous evidence leaves the item unowned, and it goes to the fresh spawn.
- **Test-only items.** An item that touches only test paths and is owned by the test writer goes
  back to the test writer, not to the routed implementer, with the test-writer role's tier as its
  floor. Without this rule such an item could never qualify: the test writer runs at `standard`,
  below the implementer's `deep-fast` correction floor, and in a `fix` run the review's
  current-scope items are mostly test gaps.
- **Documentation-only items.** An item whose correction touches only documentation goes back to the
  documentation worker that wrote it, with that role's tier as its floor; an item that also needs
  product logic keeps the routed implementer. Documentation workers run at `standard`, below the
  implementer's `deep-fast` correction floor, and hold the context of the text they wrote, yet the
  test-only rule alone would send such an item to the implementer. The exact roles are in the
  [fragment](../../src/shared/same-worker-correction.md).
- **Conditions, all required, otherwise fail closed to a fresh Quality spawn:** the host offers a
  permitted way to address a finished worker and its handle was kept; the orchestrator can wait for
  the continued worker; the worker was dispatched natively; it returned `DONE`; it ran as Quality;
  its tier selection meets the correction's floor and no tier move is needed; its owned paths
  contain no change the run cannot attribute; the host reported no context exhaustion.
- **Message, ordering and failures.** The orchestrator revalidates the execution receipt first. The
  message carries the correction items with anchors, the failing evidence, the owned paths changed
  since the worker's last turn and the site's mandatory correction-handoff additions. All owner
  deltas come from one unscoped delta render. Owner continuations run in parallel only on disjoint
  paths, and the fresh spawn for unowned or cross-owner items starts after every continuation of the
  pass has returned. A refused or undeliverable continuation goes at once to a fresh Quality spawn
  with no extra round and no retry escalation; a delivered one that returns without a keyword
  follows the resume-once and retry escalation of the completion protocol.
- **Round counting is pass-based.** One correction round is one logical correction pass, however
  many dispatches it uses (continuations plus at most one fresh spawn). It counts once toward the
  bound of goal-driven completion control and once in the pilot's `qualityCorrectionRounds`, which
  now counts dispatched Quality correction passes. Where no worker is continued a pass is one
  spawn, so pilot records stay comparable across hosts and activation.
- **Model selection and progress.** A same-worker correction is the same attempt: no
  `retry: true`, the selection is kept, and the terminal result check covers the continued turns.
  For progress it is a new dispatch with one checkpoint allowance, not a keyword-recovery resume.
  The execution-profile table is unchanged; one sentence states that a continued correction is
  Quality and no new attempt, and that a Fast worker is never continued.
- **The leaf contract is untouched.** Continuation is an orchestrator action. Workers start
  nothing, and progress never authorizes a resume.

**Limits.** Same-worker correction never applies to:

- a Fast worker, which is never continued;
- a T3 delegation-transport child, which starts fresh and cannot be continued;
- a delegated orchestrator whose host mechanism has no blocking form, because it must not end its
  turn while a child is pending (none runs today; the `build` runner is dormant);
- a correction that needs a tier move, or a worker that ran below the role default (for a test-only
  item the floor is the test-writer role tier, for a documentation-only item the documentation
  worker's own role tier);
- an item without a single owner, and an item spanning two owners;
- corrections started by other workflows (`iterate`, `merge-gate`, `apply-review`), which run in
  another orchestrator where the original worker cannot be addressed.

`maintain` is kept out by user decision: it has neither an execution-profile selection nor a diff
baseline, and its group step changes the manifest and lockfile before the adaptation worker runs, so
every continuation there would fail closed. Including it later needs its own evidence definition: a
profile-less worker counting as Quality, and attribution against the group's pre-state with the
version-jump paths counted as the run's own steps.

## Activation procedure

Activation is a separate reviewed change that replaces the current-route line of the fragment. It
requires a recorded host acceptance on T3 Code with the Claude driver that:

1. names the host version;
2. contains at least one correction that met every condition and was continued, whose subagent
   transcript shows the continued worker answering with its context; a run without a qualifying
   correction is recorded as "not exercised", never as passed;
3. confirms that the writing spawn sites keep each worker's handle from the spawn result.

The reference tree for the attribution condition is the post-phase diff-baseline render each site
already takes, so activation adds no capture point. Codex and portable hosts stay on the fresh-spawn
branch until they have their own recorded acceptance.

## Host acceptance record

Recorded 2026-12-08 to 2026-12-09 on T3 Code server 0.1.15 with Claude Code 2.1.339 (orchestrator
model `claude-opus-5-5`). Each run was a top-level `effective-flow fix` on a throwaway local
repository, using the portable build of 1.86.0 (`c0c2c17d`) plus the local activation edit; run 4
also carried the test-only rule.

| Run        | Correction items                                                              | Outcome                                                      |
| ---------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------ |
| 1 (Node)   | none: no correction pass ran                                                  | not exercised                                                |
| 2 (Python) | 1 test gap owned by the test writer                                           | not exercised: tier floor failed (`standard` vs `deep-fast`) |
| 3 (Python) | 1 test gap owned by the test writer                                           | not exercised: the owner returned `ABORT`, tier floor failed |
| 4 (Python) | 1 test gap owned by the test writer, 1 docstring gap owned by the implementer | **passed**: both continued                                   |

Run 4 in detail:

1. **Host version:** named above.
2. **Qualifying corrections, continued with context.** Both items of the Phase 4 incorporation pass
   met all eight conditions. The orchestrator sent both continuations in one turn (disjoint owned
   paths) and waited for the host's completion notifications. Each worker's transcript holds its
   original handoff and the correction request in one session. The test writer answered that its
   edit "leaves the day tests I wrote earlier … unchanged"; the implementer referred to "the
   optional leading `<n>d` part that my earlier change added". No fresh Quality spawn was needed,
   and the pass counted as one correction round.
3. **Handles.** Every writing spawn site kept the worker's agent ID from the spawn result, and the
   continuation tool resumed each worker by that ID.

The same runs also met the anchors and edit-path check of the introducing change: every writing
worker's handoff carried anchors, and no worker changed a file through a shell or script rewrite.
For observation only, implementers made 2 to 4 tool calls before their first write, against the
30–40 reads of the analyzed run; the throwaway repositories were small, so the numbers are not
comparable.

## Alternatives and tradeoffs

- **Activate with the change.** Rejected: it would have switched on a new execution path before
  host acceptance, against the release policy. The specification shipped dormant and was activated
  per host after the recorded acceptance.
- **Route test-only items through the implementer.** Rejected after runs 2 and 3: the test writer's
  tier is below the implementer's correction floor, so the most common `fix` correction item could
  never be continued.
- **Require a blocking wait everywhere.** Rejected: it would disable the mechanism on Claude Code,
  where a top-level orchestrator waits for completion notifications like for any background child.
- **Count every dispatch as a round.** Rejected: per-owner dispatch would multiply rounds, exhaust
  the bound sooner and skew the pilot's correction metric.
- **A new execution-profile table row.** Rejected: the table is frozen by a build guard, and one
  sentence suffices.
- **Put the rules into the eager completion protocol.** Rejected: that fragment is eager in 19 tools
  and the build runner, most of which run no writing correction; a lazy fragment keeps the cost at
  the three adopting workflows.
- **Orchestrator-side anchor verification.** Rejected: the worker checks an anchor with the read it
  makes anyway, so the parent context gains no lookup per anchor.

## Consequences

- Writing workers receive the locations their orchestrator already holds, so the first reads can
  target them instead of rediscovering them. The 30 to 40 read baseline of the analyzed run is
  recorded for observation only, never as a pass criterion.
- Writing workers edit through the harness's edit and write tools; an undeclared script edit is a
  contract violation that review and validation may report.
- Every worker with `Edit` or `Write` carries the extra edit-path paragraphs, and the baseline proof
  declares three more body deltas until the pinned base moves to a release that contains them.
- The delegation mandate and the router change, so the digest-bound built focus tool changes
  (documented in the [focus host acceptance record](../developer-guide/focus-host-acceptance.md)),
  and the behavioural eval suites that load them carry visible freshness debt.
- No behavioral eval scenario covers continuation, because no suite simulates multi-turn worker
  continuation; the activation acceptance covers it.
- Pilot records keep their meaning: the metric counts passes, and a pass is one spawn on every host
  where no worker is continued.
- On T3 Code with the Claude driver, a correction that qualifies costs one continuation instead of
  a fresh worker that re-reads the packet, and a test gap stays with the worker that wrote the
  tests.
- A documentation gap likewise stays with the documentation worker that wrote the text. The
  [host acceptance record](#host-acceptance-record) continued a test writer and an implementer, not
  a documentation worker, so it records no acceptance for this case.

## Review triggers

Review this decision when a harness changes how a finished subagent is addressed or continued, when
a host acceptance is recorded, when `maintain` or another workflow is proposed as an adopter, or when
the correction-round bound or the pilot's `qualityCorrectionRounds` definition changes.

## References

- [Pragmatic test and release policy](pragmatic-test-release-policy.md)
- [Per-spawn model tiers](per-spawn-model-tiers.md)
- [Risk-aware model-tiering pilot policy](risk-aware-model-tiering-pilot-policy.md)
- [Pilot protocol: aggregation](../developer-guide/model-tiering-pilot-protocol.md#aggregation-review-and-removal)
- [Build system: baseline proof](../developer-guide/build-system.md)

This is a living decision. Update this file in place when the current representation changes;
repository history preserves earlier states.
