# Reassess skill instruction loading after Effective Flow 2.0

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Refactoring (`effective-flow refactor`)

## Approval view

Record the problem and resume detailed planning once Effective Flow 2.0 is available. File boundaries, candidate workflows and implementation scope remain open for the 2.0 review.

## Requirement

Reduce the amount of skill text sessions read unnecessarily while preserving workflow decisions, mandatory checks and safe resumption. Decide after the 2.0 release whether dividing long instructions by workflow phase or optional branch is worthwhile.

The baseline is the local report `.effective-flow/investigation/investigation-2026-12-15-skill-instruction-size-and-phased-loading.md`. In the measured 1.92.0 portable build, 26 of 36 tool files exceeded 32 KiB. Session records showed both reads in ranges and targeted rereads. The report remains private runtime data.

## Outcome checkpoint

**Primary source:** Effective Flow investigation on 2026-12-15 and the follow-up request for a deferred plan.
**Original outcome:** Load only the instructions needed by the current execution path.
**Last evaluated attempt:** Read-only 1.92.0 baseline and independent challenge.
**No-progress count:** 0
**Cumulative approach:** Preserve the evidence and reassess the released 2.0 artifacts.
**Continuation decision:** Resume detailed planning when Effective Flow 2.0 is available.

## Acceptance criteria

- [ ] The detailed plan uses a 2.0 baseline and records an evidence-backed decision on whether and where a split is worthwhile.

## Validation plan

Compare bytes read, repeated reads and the largest single read on representative paths, including optional branches and resumes. Preserve workflow outcomes in the comparison.

## Plan review

Detailed review is deferred until the 2.0 baseline is available.

## Open points

- Once 2.0 is available, remeasure the shipped instructions and decide whether the evidence warrants changes.
