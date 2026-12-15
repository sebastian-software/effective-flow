---
description: "Internal sub-file of apply-review: issue-tracker integration, the external-target contract, and the complete tracker flow. Loaded by tools/apply-review.md whenever the resolved tracker target is not local."
contextBudget: 415
---

# Effective Flow Apply Review – Remote mode

{{STRUCTURE_GATE}}

This internal sub-file is loaded by `tools/apply-review.md` as soon as the resolved tracker target is the forge or an external tool (the argument is an epic/container or finding issue). It contains the full issue-tracker integration, the external-target contract, and the tracker flow; on the `local` target it is never loaded.

```include
chat-language
```

```lazy-include
runtime-state-safety
when: a remote tracker access is about to write its local migration marker
```

```lazy-include
effective-flow-dir-migration
when: a remote tracker access is about to perform its first runtime-state mutation (the forge contract's one-time `labelMigration.sf` memory marker)
```

```include
issue-tracker
```

```lazy-include
issue-tracker-forge
when: the resolved tracker target is the forge and argument detection is about to detect host and CLI before the first epic or finding-issue read
```

```include
issue-lifecycle
```

```lazy-include
tracker-target
when: the resolved tracker target is `external`
```

## Recommended skills

- `effective-delivery`

## Remote mode (issue tracker)

When the resolved tracker target is the forge or an external tool (see "Issue-tracker integration (remote mode)"), the following adjustments apply **in addition to** or **instead of** the local report flow. Determine the target at the start of Phase 1; the argument type takes precedence over the config.

Everything below is phrased for the forge target and applies unchanged to an external target, with the resolved connection taking the place of the helper: read direct finding issues and any legacy epics, comments, and classification values through it, and perform every mutation under the write discipline and classification mapping of the loaded `tracker-target` contract. Its container mechanism applies only when reconciling a legacy epic. Determine the tracker target — not only the mode — at the start of Phase 1, name it in the summary, and abort fail-closed instead of publishing to a different target than the one resolved.

### Argument detection and mode determination

Classify the passed argument via the "apply-source detection" (stage A and — for issue references — stage B) and derive mode and sub-mode from the source type:

- **`review-report`** (report file under `.effective-flow/review/`) → `local` (existing behavior, unchanged).
- **`review-epic`** (issue with `effective-flow-review-epic` label, legacy `firmo-review-epic` equivalent) → `remote`, **epic mode**: work through all finding issues linked in the epic.
- **`review-finding`** (a single finding issue or a list of finding-issue references) → `remote`, **issue-list mode**: work through exactly these findings only. A corresponding legacy epic is retained from the optional `Epic` field/reference, if present, solely for backward-compatible lifecycle reconciliation.
- **`remote` without argument** → list open direct review-finding issues plus closure-marked direct
  findings across states for the freshness comparison below, suppress those whose receipts remain
  current, and list stale ones for reclassification; also list legacy review epics. Exclude children
  of a listed legacy epic from the direct list so the same finding is not offered twice.
- **`plan`, `container-issue` or `plain-issue`** → does not belong to `{{SKILL:apply-review}}`: point to the responsible skill (`{{SKILL:apply-plan}}` for plan files, `{{SKILL:apply-issues}}` for other issues, or `{{SKILL:apply}}` for automatic routing) and end. When delegating from `{{SKILL:apply}}` this case should not occur; the switch remains as a safeguard.

The argument type takes precedence over the config (see "Determine mode" in the tracker integration): `review-report` forces `local`, and `review-epic`/`review-finding` force the tracker target that reference belongs to — the forge for a forge reference, `external` for a tool-native one. On the forge target, detect host and CLI beforehand and check CLI availability; if the CLI is missing, abort clearly (no silent fallback to `local`). On an external target, establish the single connection and verify its base capabilities beforehand instead; a missing, ambiguous, or under-capable connection aborts just as clearly, again without falling back to `local` or to the forge. Settle a container mechanism only in legacy epic mode: select a native relation only when the connection proves it can write a sub-item's completion state; otherwise select the checklist fallback. Direct issue-list mode uses none. Defer a legacy completion write until after merge. Require state-list and transition capabilities only for implementable findings immediately before their started transition; `wontfix`, container-only, and publication paths do not inherit them.

### Phase 1 remote: Read findings from issues

Replaces reading the report file. Determine the finding issues to work through (parse a legacy epic
task list or use the passed/direct list). Read each finding issue body, comments, and classifications
**fresh from the tracker**, then perform freshness/exact-signature deduplication and validate its
admission record before creating tasks:

Resolve `language.forge` once for newly authored issue comments and checklist prose, while
preserving clearly established existing thread/body language. Resolve `language.git` once for
all commits and Conventional Commit PR titles. Pass both concrete values to delegated workflows;
stable labels, IDs, action values, references, and markers are never translated.

- **Target PR present:** if the body or a non-Effective Flow comment names a target PR
  (`Ziel-PR: #<nr>`, `Target PR: #<nr>` or a PR URL), note the PR number, URL,
  head branch and base branch of the PR. A target PR overrides the
  default strategy "one PR per finding" for this finding.
- **Label `wontfix`** → do not implement, create an ADR (Phase 3 remote).
- **Admission closure receipt:** parse the helper-owned
  `<!-- effective-flow-follow-up-admission:v1 -->` comment payload through the helper with verified
  `RUNTIME_STATE_ROOT` as `cwd`, and read the canonical
  `effective-flow-follow-up-closed` classification. Skip it only while gate version, normalized
  signature, evidence digest, and reachability anchor/digest still match. Perform this comparison
  before any generic checked-off or terminal-state handling; a stale receipt re-enters admission
  even when the issue is closed or its legacy epic entry is checked.
- **already checked off/closed without a stale admission closure receipt** → skip.
- **Missing or stale admission record:** re-evaluate through “Durable derived-work gate”. A credible
  qualifying path with incomplete evidence is `uncertain` and blocks for its one bounded check. A
  candidate with no credible qualifying consequence becomes `closed`: use the helper to build the
  deterministic closure comment, preview and apply the unchanged comment/classification mutations
  with verified `RUNTIME_STATE_ROOT` as `cwd`, fresh reads and stale-write failure. Use a proven
  cancelled/not-planned state only when the target exposes exactly those semantics; otherwise leave
  the issue open but excluded by the receipt. Never call completed `issue-close`, never add
  `wontfix`, and reconcile an optional legacy epic entry.
- **A stale closure re-evaluated to `admitted`:** reverse only the closure owned by the exact stale
  receipt before this finding becomes implementable. Read the issue state fresh. Proceed only when
  it is already non-terminal, and preserve that state unchanged during this reversal; an open issue
  that admission closure never terminalized keeps its normal started transition in Phase 4. Any
  terminal state, including one proven cancelled/not planned, stops before cleanup or task creation,
  leaves the closure comment and classification intact, and reports that manual tracker restoration
  plus a fresh run is required; create no task.

  For the eligible non-terminal issue, read comments fresh and require exactly one comment whose
  helper-parsed active or superseded stale receipt is the closure being reversed. Pass its body and
  the current freshness keys to `follow-up-admission-supersede`; use only its deterministic body. If
  it is not already superseded, use `body-hash`, then call `issue-comment-update` for the exact
  comment ID with the fresh `expectedBodyHash`, previewing and applying the same payload. It must not
  fall back to `issue-comment` or create a competing comment. Only after the guarded update succeeds
  or the helper proves an idempotent prior supersession, read classifications fresh and preview then
  apply `issue-label-remove` for `effective-flow-follow-up-closed`. Re-read the exact comment and
  classifications fresh and prove that the marker is superseded and the classification absent.
  Any missing, ambiguous, stale, failed, or mismatched step stops this finding with no task. Only
  after both mutations succeed may it enter the implementable set.

- **Sub-issue without target action or prompt** (manually altered) → report as not implementable, do not guess.
- **Developer comment (non-Effective Flow) present** → implement **with context**: pass the comment text as additional context to the delegation skill. This is the remote equivalent of the local "developer note" in the "Implement with context" case. Deliberate rejection in remote mode still runs **exclusively** via the label `wontfix`, not via comment text; Effective Flow comments (e.g. `<!-- … -->`-marked status or PR-link comments) do not count as a developer note.
- **otherwise** → implement only with a complete current `admitted` record.

Create the per-finding tasks as in local mode; the finding ID is the `R-XXXXXXX` ID from the issue title.

### Phase 2 remote: Commit and PR strategy

In remote mode the commit/PR strategy is by default **"one PR per finding"** — the local commit-strategy question is omitted. Every implementable finding without a target PR is its **own component** in its own delivery branch, preferably with worktree isolation. Base branch and branch naming rely on the `delivery` config block: branch `<delivery.branchPrefix>/apply-review/<R-ID-or-slug>` off `delivery.baseBranch`. File-overlapping findings run sequentially to avoid working-tree conflicts.

If a finding has a target PR from Phase 1 remote, **"new commit on existing PR"** applies instead:

1. Do not create a new delivery branch and no new PR.
2. Fetch the head branch of the target PR, check it out in an isolated worktree or in the clean
   current checkout, issue and verify the downstream workflow's execution-location receipt, and
   update it via rooted pull/fetch operations without any rebase or force operation.
3. Implement the finding there and commit the change as a new commit on the PR branch. Existing PR commits must not be rewritten via `commit --amend`, rebase, squash or force-push.
4. Push the PR branch normally. If the push is rejected due to diverged remote history, mark the finding as failed and report the conflict instead of overwriting history.
5. Use the URL of the existing PR as the result PR link for the issue comment, optional legacy epic entry and summary.

Findings with the same target PR run sequentially so that new commits are created in order on the same PR branch. Findings without a target PR keep the default strategy "one PR per finding". The stash policy is handled as in local mode.

### Phase 3 remote: Rejected finding → decision candidate

For each explicit `wontfix` finding, the same ownership rule as in Phase 3 (local) applies; this
pre-existing product-decision path is separate from admission closure. The candidate context names
the issue and optional legacy epic. If an epic exists, reconcile its entry after the decision;
direct findings require no container update. Never add `wontfix` merely because admission returned
`closed`. Phase 3 (local)'s lazy `adr-convention` pointer fires for `wontfix` too; its `project-adr-convention`
resolution owns the ADR file name, and an unnumbered name is not a form this workflow assumes.

### Phase 4 remote: Implementation, PR and deferred epic completion

Per implementable finding, in its verified execution root:

1. Immediately before the first implementation delegation, transition the finding at least to
   started under "Issue implementation lifecycle": add the `inProgress` role label on the
   forge, or freshly validate and apply `tracker.externalStartedState` on an external target. A
   terminal finding is skipped and a later-active finding is preserved. Missing, stale, ambiguous,
   or unavailable lifecycle capabilities stop before code. An already-started finding without
   delivery bookkeeping enters the one-search fail-closed recovery and is never reimplemented on
   zero or multiple matches.
2. Pre-analysis and implementation as in Phase 4.1/4.3 via the matching delegation skill
   (`{{SKILL:fix}}`, `{{SKILL:refactor}}`, `{{SKILL:build}}`, `{{SKILL:docs}}`). Pass a
   developer comment detected in Phase 1 remote as additional context, together with the
   delegated workflow's absolute execution root and receipt. Do not rely on inherited CWD or
   nest an Effective Flow worktree around a reused harness-native one.
3. Commit the changes (Conventional Commit message, no internal finding IDs, no `Co-Authored-By`), push the branch.
4. If a target PR is present: **do not create a new PR**, but use the existing PR link and extend its
   body only through a fresh body read plus hash-guarded `pr-update-body`. If no target PR is present:
   create exactly one PR against the base branch via `{{SKILL:pr}}`. Choose the reference form by
   tracker target: `Closes #<sub-issue>` or `Refs #<sub-issue>` on the forge, and a plain non-closing
   reference on external. Both forge keywords are machine tokens the code host parses: write them
   in English whatever `language.forge` resolves to, never translated. Add exactly one
   validated versioned lifecycle receipt carrying the issue and relationship. A direct finding
   uses `container: null` and `containerMechanism: null`; a legacy finding may retain its optional
   epic/mechanism. Reject malformed, duplicate, mismatched, or stale receipt state rather than
   overwriting body prose or dropping the handoff.
   On T3 Code, link the pull request steps 3 and 4 delivered (created, reused or pushed) per
   `host-pr-watch`.

```lazy-include
host-pr-watch
when: the running environment identifies T3 Code and steps 3 and 4 delivered (created, reused or pushed) a finding's pull request, before step 5
```

5. **Immediately after a successful push or PR creation**, optionally write the PR link through the
   helper's comment payload/mutation, or through the external connection's create-comment
   capability; it is required, with the added label named, when step 1 newly added the forge label. Direct findings have no container state. For a legacy finding: Do not set a native
   sub-item to done or tick an epic checklist. `{{SKILL:merge-gate}}` completes any retained relation only
   after merge and freshly observed terminal issue state. Never mix native and checklist mechanisms.
   The pull request stays on the forge behind `origin`.

6. **If transition, push, PR creation, or receipt persistence fails**: mark the finding as failed, do
   not reconcile any legacy epic, preserve any started state, and continue with the next finding.
7. **No epic is expected for a direct finding.** Implement it and create a PR without container reconciliation. If a legacy finding explicitly references an epic that is missing, still implement it, omit reconciliation, and report the broken legacy reference to the user.

This path creates its pull requests without the delivery completion action, so it invokes the
automatic review itself: after step 3 created a pull request, run "PR review publication" with that
pull request, whether the run is gated or a non-interactive delegation, and the residual finding set the
delegated workflow reported — or its explicit declaration that it has none.
Because this path creates one pull request per finding, ask the gated question only for the first
pull request and reuse that answer for every further pull request of this run — deliberately unlike
the security disclosure gate, whose offer is per run and never remembered, because this question
governs comment noise rather than disclosure.

```lazy-include
pr-review-integration
when: the completion action created or reused a pull request and the automatic PR review may run
```

### Phase 5 remote: Tracking surface instead of report

No report file is updated. Ensure comments and classifications reflect delivery. Direct findings
have no container state. Keep an implemented legacy finding's epic checkbox or native sub-item
incomplete until merge reconciliation. `wontfix` findings keep their existing decision path.

### Phase 7/8 remote

Final validation and summary as in local mode; the summary additionally names the resolved tracker
target, direct finding references, created PRs with each one's count of findings its PR review
publication published, any optional legacy container mechanism/epic, and findings retained for
post-merge reconciliation. On T3 Code, each pull-request link that failed, or
was not made because the target PR is not open or not of this repository, is one line of the
summary, never a run failure.

Returning per-finding implementation, PR and review adapters retain the caller's overview. Eligible cross-agent progress uses each hop's own immediate-parent context under `shared/subagent-progress.md`; same-session calls integrate directly. Preserve failed/unassessed outcomes, roots, receipts and terminal joins.
