# Distinguish checks run from checks skipped in T3 acceptance evidence

**Plan status:** Not implemented
**Source:** $effective-flow plan
**Recommended workflow:** Documentation (`$effective-flow docs`)
**Doc category:** developer-guide
**Target path:** docs/developer-guide/t3-acceptance-runs.md
**Issue:** #873

## Requirement

Add one sentence under “Recording evidence” asking authors to distinguish checks they ran from checks they skipped. This acceptance run plans the sample change but does not implement it.

## Outcome checkpoint

**Primary source:** `sebastian-software/effective-flow#873` (GitHub).
**Original outcome:** One guide sentence that makes the distinction explicit, with no code or workflow changes.
**Last evaluated attempt:** None.
**No-progress count:** 0.
**Cumulative approach:** Reuse the existing evidence section; verify the wording and the one-file diff after implementation.
**Continuation decision:** None.

## Architecture decisions

- Keep the guidance in the existing evidence section. It already tells maintainers what to record, so no new section or workflow rule is needed.

## Affected files

| File                                        | Description                                  |
| ------------------------------------------- | -------------------------------------------- |
| `docs/developer-guide/t3-acceptance-runs.md` | Add one sentence under “Recording evidence.” |

## Implementation details

### Approach

1. In `docs/developer-guide/t3-acceptance-runs.md`, insert one sentence after the evidence list under “Recording evidence” and before the paragraph about delegation.
2. State explicitly that the evidence should distinguish checks that ran from checks that were skipped. Leave the existing list and surrounding guidance unchanged.

## Acceptance criteria

- [ ] The “Recording evidence” section contains one new sentence asking authors to distinguish checks they ran from checks they skipped.
- [ ] The implementation diff changes only that guide and adds only that sentence; no code or workflow changes are included.

## Validation plan

- Read the updated evidence section and verify that the sentence distinguishes both cases without implying that skipped checks ran.
- Inspect the implementation diff and run `git diff --check`.

## Assumptions and open points

- Verified on base `3b253895a27c1806022dbff19f65562bf5fb9bac`: the section already has an evidence list followed by a separate paragraph about delegation.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- No findings.

### Review history (2026-11-28, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

#### Findings

- No findings.

## Open points

- No open points.
