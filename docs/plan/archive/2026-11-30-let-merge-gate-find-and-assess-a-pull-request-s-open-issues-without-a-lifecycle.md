# Let merge-gate find and assess a pull request's open issues without a lifecycle receipt or stated criteria

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

At the end of `effective-flow merge-gate`, the run should check whether an issue belongs to the
merged pull request and is still open. If so, it should assess whether the issue is fully
implemented, and if it is, offer to close it.

Most of this already exists at `a63b5705` (`origin/develop`). Phase 5.5
(`src/shared/merge-gate-delegated-run.md`, "Observe linked issues after merge") lazy-loads
`src/shared/merge-gate-issue-observation.md`. That fragment waits for terminal state, runs a gated
completion assessment, and offers `issue-done` / `issue-tick-done` before `issue-close`. Two gaps
keep the offer from reaching most real pull requests. The user chose to close both:

1. **Association without a receipt.** An issue counts as belonging to the PR only through a valid
   `effective-flow-issue-lifecycle:v1` receipt line (`src/shared/issue-lifecycle-receipt.md`).
   `apply-issues`, remote `apply-review`, autopilot and the plan PR continuation write one. A PR
   from `build`, `fix`, `refactor`, `docs`, `deliver`, `pr`, or one written by hand that says only
   `Closes #N` / `Refs #N` or archives a plan with `**Issue:** #N`, gets no observation. The receipt
   contract says so on purpose: "A rejected or absent receipt never … authorizes heuristic tracker
   access". `src/tools/merge-gate.md` Phase 0 repeats it for observer-only re-entry ("Never
   heuristically parse arbitrary identifiers from its prose").
2. **Assessment without stated criteria.** An issue with no `Acceptance criteria` /
   `Akzeptanzkriterien` / `Done criteria` heading is `undetermined` and never reaches the offer.
   This holds in the owning contract `src/shared/issue-post-merge-observation.md` ("a criterion is
   never derived from prose"; "never `complete`") and in step 3 of
   `merge-gate-issue-observation.md`. Step 3 also starts no reviewer and never reads the merged
   diff. Most hand-written issues have no criteria heading.

Out of scope, by the user's decision: showing the assessment when merge-gate does not merge
(`mergeGate.completion` other than `merge`, or the `No merge` answer).

Workflow rationale: **Feature**. The change adds a new association source and a new assessment
path that change what users see at the end of merge-gate. It is not a bug fix, because the current
behaviour matches its documented contract.

## Outcome checkpoint

**Primary source:** `sebastian-software/effective-flow`, user request in this planning run (no
issue); base `origin/develop` at `a63b5705`.
**Original outcome:** At the end of a merging (or observer-only) merge-gate run, every open
same-repository forge issue the PR references is found, assessed against the merged change, and
offered for closing when the assessment is `complete`. Never close without explicit confirmation,
and never widen authority beyond the existing `issue-close` gate.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Extend the existing Phase 5.5 observation with (1) a trusted, helper-built
reference fallback used only when the receipt is `absent`, and (2) a judgment by the existing
read-only `acceptance-reviewer` role, on the helper-written acceptance snapshot, for issues without
stated criteria. The receipt path stays authoritative.
**Continuation decision:** None.

## Architecture decisions

### Association without a receipt

- **The receipt stays authoritative. The fallback applies only to `absent`.** A receipt that is
  `invalid` or `unavailable` keeps today's behaviour (no observation, with a reason). A malformed or
  tampered receipt therefore cannot be bypassed by also writing `Closes #N` in prose. This narrows
  the old "never heuristically parse" rule to one state instead of removing it. Its rationale
  (untrusted body text) is addressed by the trust gate, by the helper-only extraction, and by the
  confirmation-only offer.
- **Reference extraction is one helper operation, not model reading.** A new public
  remote-tracker read operation (working name `pr-issue-references`) takes the PR number. It
  returns the same-repository issue numbers the PR references, each tagged with `source` and
  `relationship`, in the receipt item shape (`target: forge`, `container: null`), so steps 2–7 of
  the observation consume it unchanged. Its sources, decided with the user:
  - **GitHub, PR base is the default branch:** the forge-native `closingIssuesReferences` list
    (closing keywords and manual sidebar links; GitHub already handles negation), filtered to the
    same repository, as `closes`, source `forge-link`. A sidebar link may come from a triager
    rather than the PR author, so the offer labels it "linked on the forge".
  - **GitHub with a non-default base, and Forgejo:** a closing-keyword grammar
    (`close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved`, optional colon, `#N`), as
    `closes`, source `pr-body`. A match is dropped when `not`, `don't`, `do not`, `doesn't`,
    `does not` or `never` directly precedes the keyword (whitespace only between them). This is
    needed because GitHub links nothing for a non-default base: verified on 2026-11-30 with #892
    (`Fixes #878`) and #890 (`Closes #885`) against `develop`, both with empty
    `closingIssuesReferences`.
  - **Every forge:** `Refs #N` / `References #N` in the body, as `refs`, source `pr-body`.
  - **Every forge, not in hidden mode:** the `**Issue:** #N` header of a plan that **this PR
    archived**, as `refs`, source `plan-issue-header`. "Archived by this PR" reuses the existing
    `mergedPlanCandidate` rule in `src/scripts/remote-tracker-core.mjs`: the file sits directly
    under `<plan.dir>/archive/` with status `added`, or `renamed` from `<plan.dir>/`. So a typo fix
    in an old archived plan never associates its issue.

  Cross-repository references (`owner/repo#N`, URLs to other repositories) and bare numbers without
  a keyword are ignored. The grammar lives only in the helper core.
  `.github/scripts/close-develop-issues.mjs` stays unchanged; giving it the same negation rule is a
  separate follow-up.

- **The fallback passes the same source-trust gate as archived-plan evidence:** same repository,
  and a PR author with write permission (the gate `pr-merged-plan-evidence` already applies in the
  GitHub and Forgejo cores). A PR that fails it gets "issue observation unavailable: untrusted
  source". At most five references per run, in first-seen order. Any beyond that are reported as
  not observed.
- **One retained fallback result, compared like the receipt.** The operation's `digest` is a hash
  over the normalized, ordered items (issue, relationship, source), not over the PR body. Editing
  unrelated body text therefore never yields `changed`.
  - Phase 0 calls the operation once, only when the entry `pr-read` reports the receipt as
    `absent`, and retains the items and digest.
  - The caller's handoff to the delegated run gains one line, `Issue references digest: <hex|none>`.
    The delegated run repeats the Phase 0 call and treats a mismatch like the existing
    observer-only flag mismatch.
  - Phase 5.5 entry calls the operation once more on the merged PR. A digest different from Phase
    0's makes the Phase 6 result `changed`, exactly as a changed receipt does today.
  - The Phase 5.5 entry sentence "without a `valid` Phase 0 receipt, the phase ends here whatever
    the entry read shows" becomes: "without a `valid` Phase 0 receipt **or a trusted non-empty
    Phase 0 fallback result**, the phase ends here whatever the entry read shows".
- **Fallback items are never closed without confirmation.** They reach only the existing
  `issue-done` question, which names each issue's source ("linked on the forge", "referenced in
  the PR body", "named by the archived plan"). Step 7's closure guidance treats every fallback item
  like a `refs` item.
- **Forge only.** External-tracker identifiers in prose are ambiguous. External issues stay
  receipt-only.

### Assessment without stated criteria

- **The judgment reuses the acceptance-lens machinery instead of a second mechanism** (user
  decision). This deliberately narrows the "criterion never derived from prose" rule. It changes
  once, in its owning fragment `issue-post-merge-observation.md`, and step 3 of
  `merge-gate-issue-observation.md` points there rather than restating it. The stated-criteria
  path is unchanged.
  - **Inputs.** `pr-acceptance-sources` (`src/shared/review-acceptance-lens.md`) is extended so a
    caller can name the observed issue numbers and request a no-criteria mode. In that mode, a
    trusted issue whose `headingFound` is `false` contributes its neutralized body as one quoted
    source section in the helper-written snapshot. The helper also writes the diff file it already
    writes (at most 1 MiB, cut at a line end, with `diffTruncated`). No model-written file stands
    between the sources and the reviewer.
  - **Trust.** The helper's existing trust rule applies to the issue author. An issue whose `trust`
    is `untrusted-author` or `unverifiable` is not judged and stays `undetermined`, with that
    reason.
  - **Post-merge diff base.** After a merge, the merge-base of base and head collapses for a
    merge-commit merge. In this mode the snapshot's base is therefore the merge-base of the PR head
    and the merge commit's first parent. That yields the PR change for merge-commit, squash and
    rebase merges. When the merge commit equals the PR head (a fast-forward merge), the base
    cannot be told apart from the change: the judgment is skipped with "diff base unknown".
  - **Reviewer.** The orchestrator starts the existing `acceptance-reviewer` role
    (`src/agents/acceptance-reviewer.md`, tier `deep`; tools only `Read`, `Glob`, `Grep`, `Skill`;
    Codex sandbox `read-only`) at a new spawn site
    `merge-gate-issue-observation/acceptance-review`. The site is registered in the site table of
    `src/shared/model-tiers.md` and marked with a `spawn-site` line. The role gains a no-criteria
    mode. For each issue it returns numbered requirement ordinals, each with a `covered`,
    `not covered` or `unclear` call and the changed file path that backs it, plus a verdict. It
    returns no requirement text.
- **A judged verdict is a distinct evidence grade, and quotes nothing.** The verdict vocabulary
  stays `complete | incomplete | undetermined`, with a new evidence kind `judged` next to `stated`.
  Only ordinals, calls and file paths are recorded or shown, so step 3's no-quoting rule holds. A
  `judged complete` issue reaches the same `issue-done` offer, labelled "assessed from the diff;
  the issue states no acceptance criteria" in the question and the Phase 6 summary. It never
  reaches `issue-tick-done`. The other `complete` gates still apply: no open native sub-issue, no
  unchecked own task-list entry, and no `effective-flow-needs-planning` / `firmo-needs-planning`
  label. A `diffTruncated` snapshot never yields `judged complete`.
- **Bounds and degradation are fixed literals.** At most one `pr-acceptance-sources` call and one
  reviewer spawn per run, covering at most three issues. Observer-only mode skips the nested-spawn
  probe, so there the reviewer spawn attempt itself serves as the probe. A spawn that is
  unavailable, declined, aborted, or returns a malformed result leaves those issues `undetermined`
  with "judgment unavailable". The judgment never runs inline. Non-interactive and relayed runs
  keep their existing offer rules.
- **Cost on ordinary runs.** Both new rule blocks sit behind lazy-include pointers. One triggers
  only on an `absent` receipt, the other only when issues without stated criteria exist, so a
  receipted run with criteria-bearing issues loads no extra text.
- **No change to the merge decision.** Neither association source nor the judgment affects merge
  eligibility, checks or the Phase 6 merge result.

## Affected files

| File                                                                                                                                                                 | Description                                                                                                                                                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/issue-lifecycle-receipt.md`                                                                                                                              | Narrow "absent receipt authorizes no heuristic access": `absent` may use the trusted helper fallback; `invalid` / `unavailable` still may not                                                                                                                                                                                      |
| `src/shared/issue-post-merge-observation.md`                                                                                                                         | Owning change: the `judged` evidence kind for issues without stated criteria, the no-requirement-text rule, and the bounds                                                                                                                                                                                                         |
| `src/tools/merge-gate.md`                                                                                                                                            | Phase 0: for an `absent` receipt, call the fallback once and retain items and digest; route an already-merged PR with a trusted non-empty result into observer-only mode; capability probe for the new operation; the `Issue references digest:` handoff line; update the "never heuristically parse" sentence and `contextBudget` |
| `src/shared/merge-gate-delegated-run.md`                                                                                                                             | Delegated-run recheck of the digest; Phase 5.5 entry re-read, digest comparison and the reworded entry sentence                                                                                                                                                                                                                    |
| `src/shared/merge-gate-issue-observation.md`                                                                                                                         | Step 1: items from receipt or fallback, with per-item `source`; bounds worded "per observed issue". Step 3: point to the owning verdict rules; lazy-include for the judgment (snapshot call, spawn site, normalization, degradation). Step 4: offer wording per source and evidence grade. Step 7: fallback items as `refs`        |
| `src/shared/review-acceptance-lens.md`                                                                                                                               | Document the caller-named issue list and the no-criteria mode of `pr-acceptance-sources` for its merge-gate use, without changing the review lens                                                                                                                                                                                  |
| `src/agents/acceptance-reviewer.md`                                                                                                                                  | No-criteria mode: requirement ordinals with covered / not covered / unclear and a file path, verdict, no requirement text                                                                                                                                                                                                          |
| `src/shared/pr-merge-completion.md`                                                                                                                                  | Note that an offer may rest on a fallback association or a judged verdict and remains confirmation-only                                                                                                                                                                                                                            |
| `src/shared/model-tiers.md`                                                                                                                                          | Add `merge-gate-issue-observation/acceptance-review` (tier `deep`) to the site table                                                                                                                                                                                                                                               |
| `src/scripts/remote-tracker.mjs`, `src/scripts/remote-tracker-core.mjs`, `src/scripts/remote-tracker-github-core.mjs`, `src/scripts/remote-tracker-forgejo-core.mjs` | New `pr-issue-references` operation (sources, grammar, same-repository filter, `mergedPlanCandidate` reuse, trust gate, bound, digest) with its capability entry; `pr-acceptance-sources` extensions (issue list, no-criteria mode, post-merge diff base, fast-forward detection)                                                  |
| `src/scripts/claude-settings-core.mjs`                                                                                                                               | Add `pr-issue-references` to `REMOTE_TRACKER_READ_OPERATIONS`                                                                                                                                                                                                                                                                      |
| `src/shared/remote-tracker-operations.md`                                                                                                                            | Document the new operation and the `pr-acceptance-sources` extensions                                                                                                                                                                                                                                                              |
| `test/remote-tracker.test.mjs`, `test/remote-tracker-operations-reference.test.mjs`, `test/claude-settings*.test.mjs`                                                | Operation, snapshot, allow-list and reference tests                                                                                                                                                                                                                                                                                |
| `test/workflow-contracts.test.mjs`                                                                                                                                   | Contract assertions listed under Validation plan                                                                                                                                                                                                                                                                                   |
| `evals/merge-gate/scenarios/`, `evals/merge-gate/fixtures/`, `evals/merge-gate/scenario-registry.mjs`                                                                | New scenarios for the receipt-less and the judged paths                                                                                                                                                                                                                                                                            |
| `docs/user-guide/remote-tracker.md`, `docs/developer-guide/` (merge-gate / issue-lifecycle pages)                                                                    | Describe both paths and their limits                                                                                                                                                                                                                                                                                               |

## Implementation details

### Approach

1. Add `pr-issue-references` to the remote-tracker core and both forge cores. Input: `cwd`,
   `number`, `planDir`, `hiddenMode`. It reads the PR (body, base branch, repository default
   branch, author permission, changed files) and applies the trust gate. It collects references
   from the sources above, with the same-repository filter and the `mergedPlanCandidate` rule, and
   returns `{trusted, items, truncated, ignored, digest}`. Register its capability and its Claude
   allow-list entry.
2. Narrow the receipt contract in `issue-lifecycle-receipt.md` and the matching sentences in
   `merge-gate.md` Phase 0 and `merge-gate-delegated-run.md` Phase 5.5, behind a lazy-include that
   triggers only on an `absent` receipt.
3. Wire the retained fallback result: Phase 0 capture, the handoff line, the delegated-run
   recheck, and the Phase 5.5 re-read with digest comparison.
4. In `merge-gate-issue-observation.md` step 1, carry the per-item `source` and reword the bounds
   to "per observed issue". Steps 2, 5 and 6 are unchanged. Step 7 treats fallback items as `refs`.
5. Extend `pr-acceptance-sources` with the caller-named issue list, the no-criteria mode, the
   post-merge diff base and fast-forward detection. Add the no-criteria mode to
   `acceptance-reviewer`.
6. Change the verdict rules once in `issue-post-merge-observation.md`, adding the `judged`
   evidence kind. In step 3 of `merge-gate-issue-observation.md`, collect the issues whose only
   `undetermined` reason is "no stated criteria". If there are one to three, make the snapshot call
   and start `acceptance-reviewer` at the new site with the zero-history handoff, then normalize
   the result. All of this sits behind a lazy-include that triggers only when such issues exist.
7. In step 4, extend the `issue-done` listing with each issue's source and the judged label. Before
   the write, re-read as today: issue state, labels, sub-issues and task list are re-checked, and a
   `judged` verdict is not re-judged.
8. Register the spawn site, update `contextBudget` values from the build report, add tests and eval
   scenarios, and update the guides.

### Edge cases

- Receipt `valid` and the body also says `Closes #M` for an issue not in the receipt: the receipt
  wins, and `#M` is ignored.
- Receipt `invalid` or `unavailable`: no fallback, and the reason is stated.
- Negated keyword ("this does not close #12"): dropped by the negation rule on the regex path, and
  by GitHub on the native path. Wording the rule misses still leads only to a labelled,
  confirmation-gated offer.
- A native closing reference to another repository: filtered out.
- An issue was already closed by `close-develop-issues` during the 30-second grace wait: step 2
  observes it terminal, and nothing is offered (unchanged).
- Untrusted PR author (fork PR, or no write permission): no fallback; the report says "untrusted
  source".
- Untrusted issue author: the issue is not judged and stays `undetermined` ("untrusted issue
  author").
- More than five references: the first five are observed, and the rest are listed as not observed.
- PR body edited between Phase 0 and Phase 5.5 without changing the references: same digest, no
  `changed`. A changed reference set yields `changed`.
- A PR that only edits an already-archived plan: its `**Issue:**` header is not a source.
- An issue that states criteria but is `undetermined` for another reason: no judgment.
- Snapshot diff truncated at 1 MiB: never `judged complete`.
- Fast-forward merge (merge commit equals the PR head): no judgment ("diff base unknown").
- Observer-only re-entry where the reviewer spawn is refused: issues stay `undetermined`
  ("judgment unavailable").
- Forgejo without the `tea --include` capability: `issueClose` stays unavailable, and the
  assessment is reported without an offer (unchanged).
- External tracker target: no fallback; the receipt is required (unchanged).

## Acceptance criteria

- [ ] An already-merged PR against a non-default base with no receipt, a trusted author and
      `Closes #N` for an open same-repository issue enters observer-only mode, assesses `#N`, and, with
      a `complete` verdict, poses `issue-done` naming the source "referenced in the PR body" (merge-gate
      eval scenario).
- [ ] A PR whose receipt is `invalid` but whose body says `Closes #N` gets no observation, and the
      report names the invalid receipt (workflow-contracts test and eval fixture).
- [ ] `pr-issue-references` unit tests on both forge cores cover all of the following:
  - native `closingIssuesReferences` for a default-branch base, with its same-repository filter;
  - the keyword grammar for a non-default base and on Forgejo;
  - the negation rule;
  - `Refs` / `References`;
  - a plan archived by the PR (`added`, or `renamed` from `<plan.dir>/`), and rejection of an edit
    to an already-archived plan;
  - rejection of cross-repository references and bare numbers;
  - the trust gate;
  - the bound of five;
  - a digest that is stable under unrelated body edits.
- [ ] `pr-issue-references` is in `REMOTE_TRACKER_READ_OPERATIONS` and has a capability entry
      (unit tests).
- [ ] A Phase 0 / Phase 5.5 digest mismatch yields the Phase 6 result `changed`, and a handoff
      digest mismatch in the delegated run is handled like the observer-only flag mismatch
      (workflow-contracts tests).
- [ ] `pr-acceptance-sources` unit tests cover all of the following:
  - in no-criteria mode, the snapshot carries a trusted issue's body and excludes an
    `untrusted-author` one;
  - after a merge-commit, squash and rebase merge, the diff equals the PR change;
  - a fast-forward merge is reported as "diff base unknown".
- [ ] An open, trusted issue without a criteria heading, whose requirement the merged change
      visibly implements, is assessed `complete` with evidence kind `judged` and offered with the
      "assessed from the diff" label. It is never offered through `issue-tick-done`, and no requirement
      text appears in the question or the summary (merge-gate eval scenario plus a contract assertion).
- [ ] In observer-only re-entry, the reviewer spawn is attempted. A refused spawn yields
      "judgment unavailable" (eval fixture or contract test).
- [ ] Contract assertions on the step-3 and owning-fragment text cover all of the following:
  - a `judged incomplete` result is not offered;
  - a truncated diff never yields `judged complete`;
  - "judgment unavailable", "diff base unknown", "untrusted issue author" and a malformed reviewer
    result each leave the issue `undetermined` with that reason;
  - an issue that states criteria never triggers the judgment;
  - one run starts at most one reviewer spawn;
  - both new rule blocks are lazy-included with the triggers named above.
- [ ] No new path closes an issue without the explicit `issue-done` confirmation (contract test
      plus eval).
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` (including `contextBudget` and spawn-site
      guards) and `pnpm test:distribution` pass.

## Validation plan

- Unit tests for `pr-issue-references` and the `pr-acceptance-sources` extensions on both forge
  cores, and for the allow-list and capability registration.
- `test/workflow-contracts.test.mjs` assertions:
  - the narrowed receipt sentence and the `absent`-only fallback;
  - the reworded Phase 5.5 entry sentence, the handoff line and the digest comparison;
  - the spawn-site marker and site-table row;
  - the judged labelling, the no-requirement-text rule, the degradation reasons and the
    lazy-include triggers.
- Two new merge-gate eval scenarios recorded by hand per `evals/merge-gate/README.md` (receipt-less
  `Closes #N` on a non-default base, and a trusted issue without criteria assessed from the diff).
  Run `pnpm eval merge-gate verify` to report the resulting evidence debt.
- CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.

## Assumptions and open points

- Verified: GitHub populates `closingIssuesReferences` only for a default-branch base (#892 and
  #890 against `develop` return none).
- Verified: `pr-files-read` is internal and returns no patch text, so it is not used for the
  judgment; the acceptance snapshot's diff file is used instead.
- Assumption: the snapshot's Git reads can reach the merge commit and the PR head after a merge
  from `RUNTIME_STATE_ROOT`, as the acceptance lens already reaches base and head.
- Assumption: the bounds (five references, three judged issues, the snapshot's 1 MiB diff) fit
  typical PRs. They are fixed literals, not configuration.
- Assumption: `Refs` / `References` are the only non-closing keywords worth recognizing. "See #N"
  and "part of #N" are ignored to keep the grammar narrow.
- Deliberately not included: the same negation rule for `.github/scripts/close-develop-issues.mjs`
  (separate follow-up).

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         0 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        1 |         0 |    1 |
| Maintainability |        0 |         0 |    1 |

### Findings

- Scope (feasibility), Critical: the planned diff input does not exist. `pr-files-read` is internal,
  returns only path and status, and Forgejo has no patch field. Decided by the user: use the
  helper-written acceptance-lens snapshot (`pr-acceptance-sources`), with a post-merge diff base
  and fast-forward detection.
- Architecture (security), Important: the judgment was a second acceptance mechanism without an
  enforced tool boundary and without an issue-author trust check. Decided by the user: reuse
  `acceptance-reviewer` with a no-criteria mode and the snapshot's trust rule.
- Error cases, Important: observer-only re-entry, the intended recovery path, could never judge.
  Incorporated: there the spawn attempt serves as the probe, with a matching acceptance criterion.
- Error cases, Important: the digest had no handoff line, an ambiguous scope, and a Phase 5.5 entry
  sentence left unreworded. Incorporated: an `Issue references digest:` handoff line, a digest over
  normalized items, and the quoted rewording.
- Scope, Note: the plan-header source was looser than the existing admission. Incorporated: reuse
  `mergedPlanCandidate` ("archived by this PR").
- Security, Note: native linkage could include other repositories and triager links. Incorporated:
  a same-repository filter and the "linked on the forge" label.
- Maintainability, Note: step-3 bounds were worded "per receipted issue", and the cost claim had no
  check. Incorporated: "per observed issue", plus a lazy-include contract assertion.

### Review history (2026-11-30, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    1 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    1 |
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    0 |

#### Findings

- Architecture, Important: the judged path contradicted the owning contract
  `issue-post-merge-observation.md`. Incorporated: the rule changes there once.
- Architecture, Important: wrong spawn-site registry; missing allow-list and capability entries.
  Incorporated.
- Security, Important: derived requirement text could reach the question. Incorporated: only
  ordinals, calls and file paths.
- Error cases, Important: a first-parent local diff is wrong for rebase merges. Incorporated at the
  time; superseded by the snapshot decision above.
- Error cases, Important: the timing of the fallback result was unspecified. Incorporated.
- Testability, Important: unmeasurable bounds and degradation outcomes. Incorporated.
- Architecture, Note: grammar ownership with `close-develop-issues.mjs`. Resolved: helper only.
- Error cases, Note: spawn availability in observer-only mode. Superseded by the probe rule above.
- Scope, Note: native linkage and unarchived plans. Decided by the user: native linkage for a
  default-branch base, otherwise the keyword grammar with a negation rule; plan headers only from
  `archive/`.

## Open points

- No open points.

## Build completion

**Requirement.** Implemented as planned: at the end of a merging or observer-only merge-gate run,
open same-repository forge issues are found without a lifecycle receipt (only for an `absent`
receipt) and issues without stated acceptance criteria are assessed from the merged diff. Closing
stays confirmation-only.

**Architecture decisions.** As recorded above, plus these refinements from the review:

- `pr-acceptance-sources` returns the snapshot's changed paths (`snapshot.paths`, at most 500); a
  reviewer call citing any other path makes the whole judgment malformed ("judgment unavailable").
- A truncated requirement source (`bodyTruncated`, line or byte cut) never yields `judged complete`.
- Each candidate gets exactly one degradation reason, in a fixed order: envelope failure, untrusted
  pull request, diff base, issue author, requirement source.
- A digest mismatch at the delegated run's Entry aborts only in observer-only mode; otherwise Phase
  5.5 reports `changed`, so the association never blocks a merge.
- Negation is same-line only and tested on a bounded 32-character tail.

**Affected files.** Helper code in `src/scripts/remote-tracker-core.mjs`,
`src/scripts/remote-tracker-github-core.mjs` and `src/scripts/claude-settings-core.mjs`; new lazy
fragments `src/shared/merge-gate-issue-references.md` and `src/shared/merge-gate-issue-judgment.md`;
contract changes in `src/tools/merge-gate.md`, `src/shared/merge-gate-delegated-run.md`,
`src/shared/merge-gate-issue-observation.md`, `src/shared/issue-post-merge-observation.md`,
`src/shared/issue-lifecycle-receipt.md`, `src/shared/host-pr-watch.md`,
`src/shared/pr-merge-completion.md`, `src/shared/review-acceptance-lens.md`,
`src/shared/model-tiers.md`, `src/shared/remote-tracker-operations.md`,
`src/shared/setup-allowlist.md` and `src/agents/acceptance-reviewer.md`; tests, the merge-gate eval
scenario `receiptless-closing-reference-observed`, the host-driver frozen corpus, and user and
developer guides.

**Implementation details.** `pr-issue-references` reuses the source-trust gate and the
`mergedPlanCandidate` rule of `pr-merged-plan-evidence`; Forgejo needs no new command. The merge-gate
`contextBudget` is 1018 (built 1013); both new rule blocks are lazy, so a receipted run with
criteria-bearing issues loads no extra text.

**Deferred acceptance criterion (decided by the user).** The merge-gate eval scenario for a trusted
issue without criteria assessed from the diff is not built: the stub and replay cannot provide the
snapshot files `pr-acceptance-sources` writes in another sandbox. The contract is covered by
source-text and unit tests; the scenario is follow-up debt, recorded in `evals/merge-gate/README.md`.

**Test results.**

- Full `pnpm test` after the first review correction: 7511 tests, 7423 passed, 0 failed, 88
  skipped. The first full run had 76 failures in the host-driver Python tests, caused by the new
  merge-gate scenario growing the frozen corpus; fixed by adding it to `FROZEN_EXCLUDED`.
- `node build.mjs` and `pnpm test:distribution`: passed.
- Final targeted validation after the last correction: `pnpm agent:check`,
  `test/remote-tracker.test.mjs`, `test/workflow-contracts.test.mjs`, `test/host-driver.test.mjs`,
  `test/merge-gate-eval.test.mjs`, `node build.mjs` and `pnpm test:distribution` all passed.
- Behavioural eval evidence for the merge-gate suite is stale and the new scenario is unrecorded
  (manual evidence debt; `pnpm eval merge-gate verify` reports no integrity blocker).

## Review findings

**Date:** 2026-11-30
**Reviewer:** effective-flow-nodejs-reviewer (full review and scoped re-check)

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    16 |
| Open / Not implemented |     1 |

The open item is the deferred judged-path eval scenario above, deferred by the user's decision.
