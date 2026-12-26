# Reassess skill instruction loading after Effective Flow 2.0

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Refactoring (`effective-flow refactor`)

## Approval view

**Decision (2026-12-26): no broad split.** Long skill instructions are not divided by workflow phase or optional branch, and the merge gate gets no additional phase subagents. The re-measurement on 2.x found no saving that justifies either change. No product source changes with this plan.

## Requirement

Reduce the amount of skill text sessions read unnecessarily while preserving workflow decisions, mandatory checks and safe resumption. Decide after the 2.0 release whether dividing long instructions by workflow phase or optional branch is worthwhile.

The original baseline is the local report `.effective-flow/investigation/investigation-2026-12-15-skill-instruction-size-and-phased-loading.md`. In the measured 1.92.0 portable build, 26 of 36 tool files exceeded 32 KiB. Session records showed both reads in ranges and targeted rereads.

The re-measurement is the local report `.effective-flow/investigation/investigation-2026-12-26-skill-instruction-loading-remeasured-on-2-1-0.md`. Both reports remain private runtime data; the results the decision rests on are repeated below.

## Outcome checkpoint

**Primary source:** Effective Flow investigation on 2026-12-15 and the follow-up request for a deferred plan.
**Original outcome:** Load only the instructions needed by the current execution path.
**Last evaluated attempt:** Read-only re-measurement of the released 2.x artifacts and local session records on 2026-12-26, with an independent challenge of the size and usage findings.
**No-progress count:** 0
**Cumulative approach:** Preserve the evidence, reassess the released 2.x artifacts and decide.
**Continuation decision:** Closed on 2026-12-26 by user decision: no broad split.

## Re-measurement

Static sizes compare the released portable builds. Usage covers 113 session and subagent contexts from 2026-12-22 to 2026-12-26, almost all on 2.0.1; the instruction files of 2.0.1 and 2.1.0 differ by about 0.1% in total size.

| Portable payload                     |    1.92.0 |     2.1.0 |
| ------------------------------------ | --------: | --------: |
| Tool files over 32 KiB               |  25 of 36 |  26 of 37 |
| Median tool file                     |  43.4 KiB |  42.3 KiB |
| `shared/merge-gate-delegated-run.md` | 161.9 KiB | 165.1 KiB |
| `tools/iterate.md`                   | 158.0 KiB | 160.8 KiB |
| `tools/merge-gate.md`                |  86.0 KiB |  90.1 KiB |

The 1.92.0 release differs slightly from the development build measured on 2026-12-15, hence 25 instead of 26 files.

- **Reading concentrates in the merge gate.** Contexts that load the delegated run account for about 71% of the delivered skill text, about 450 KiB per context at the median.
- **Repeated reads are rare.** They make up about 1% within one context, and about 12% after compaction in main sessions.
- **Re-dispatches carry weight.** 16 of 34 delegated gate contexts resumed an earlier run and loaded about 45% of the skill text of these contexts.

## Decision and rationale

- **Split by phase or branch: rejected.** Moving the identified merge-gate sections behind their decision points would save an estimated 5 to 10% of the gate's skill text. `iterate` Phase 1.5, the narrowest candidate of the baseline, would save at most about 0.4% of all skill text.
- **More merge-gate subagents: rejected.** The gate already runs in its own subagent and delegates its `iterate` rounds, conflict resolution and issue acceptance review. Skill text makes up about 92% of the tool output in a gate context, so there is little project output that a further subagent could keep out. Each phase subagent would load the shared rules again. An estimate from the recorded token use puts two to four phase subagents 19% to 115% above the current cost, in every variant calculated.
- **Resuming the same subagent instead of a new dispatch: not decided.** It conflicts with the current merge-gate contract, and a rough estimate shows no clear cost advantage.

## Acceptance criteria

- [x] The detailed plan uses a 2.0 baseline and records an evidence-backed decision on whether and where a split is worthwhile.

## Validation

Compared: released file sizes, bytes read, repeated reads, largest single read and re-dispatches in recorded sessions. Not run: paired sessions with split and unsplit instructions, because no split is implemented; workflow outcomes are therefore unchanged. Latency was not measured.

The usage sample is small: one user, four days and ten sessions with delegated gate runs, all of them Claude on T3 Code.

## Plan review

The independent challenge confirmed the static sizes, the merge-gate share and the decision against a broad split. It corrected the re-dispatch share and the estimate for a split, both used above in their corrected form. The subagent estimate was made afterwards and was not independently challenged.

## Open points

None for this plan. A possible separate topic: about 18 of 44 turns in a median gate context only load instructions. Reading several ranges in one turn could save more than a split; this is an untested estimate.
