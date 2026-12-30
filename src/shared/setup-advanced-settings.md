## Guided advanced settings

This fragment is loaded only when the Guided `Advanced` question of Step 5 was answered `Yes`, or
when a Targeted run (`setup-targeted-change`) touches a block key. Targeted asks only the touched
key's question, never a whole block, and never block 10 through this fragment: Targeted loads
`setup-execution-profiles` directly. Step 5 in `{{SKILL:setup}}` keeps that question, its `No`
branch, and "Collapsing two `mergeGate.bots` spellings of one reviewer", which Express and every
Step 6 write run as well.

Ask for each key block by block, each with a short explanation, the valid values from the config
schema in `{{SKILL:setup}}`, and the current config value or default as the pre-selection:

1. `review`: `review.profile` (full/focused/fast — depth of the review), `review.autoConfirmScope`, `review.designDecisionSources`, `review.validation`
2. `applyReview`: `applyReview.defaultCommitStrategy`, `applyReview.finalValidation`, `applyReview.stashPolicy`, `applyReview.worktree.baseDir`, `applyReview.worktree.setup`
3. `language`: the project language and seven overrides already asked in Step 4 — carry over
4. `plan` (skipped in hidden mode, whose directories are forced): `plan.dir` (free text, default `docs/plan` — directory of the plan files),
   `concept.dir` (free text, default `docs/concept` — directory of the concept files) and
   `system.dir` (free text, default `docs/system` — directory of the compact system state: entry,
   glossary and architecture overview). All three are canonicalized before they are written; reject
   values that resolve to the same directory or nest one inside another, and a `system.dir` that is
   absolute, leaves the checkout, or lies inside `.git/` or `.effective-flow/`, instead of writing
   them.
5. `delivery`: `delivery.baseBranch`, `delivery.completion`, and `delivery.prReview` (already asked in Step 4 — carry over), `delivery.branchPrefix`, `delivery.returnBranch`, `delivery.mergeMethod` (squash/merge/rebase, default `squash` — how a pull request is integrated when the merge gate in block 9 merges it; with `squash` the pull-request title becomes the commit subject and therefore the release signal)
6. `worktree`: `worktree.enabled` (already asked in Step 4 — carry over), `worktree.setup`, `worktree.baseDir` (when asking it or `applyReview.worktree.baseDir`, name the base precedence of `worktree path-resolve` in `shared/worktree-lifecycle.md`, where a machine-level `EFFECTIVE_FLOW_WORKTREE_BASE_DIR` comes first)
7. `tracker` (skipped in hidden mode, whose tracker is forced to `local`): `tracker.mode` (already asked in Step 4 — carry over), `tracker.remoteToolOverride` (auto/github/forgejo, forge only), `tracker.externalTool` and `tracker.externalToolHint` (free text; required identifier plus optional connection hint for `mode: external`, carried over when already asked in Step 4), and the freshly verified nullable `tracker.externalStartedState` and `tracker.externalDoneState` (the latter terminal and writable, read by the merge gate's offered post-merge transition and by its post-merge observation of an already-terminal issue). Re-run state discovery before changing either; never accept arbitrary free text or a display-name-only match. For `remote` and `external`, show every role in the resolved `data.trackerLabels` and ask in one question whether to keep them or map any role to a label the project already uses. A name has at most 50 characters, no comma and no `effective-flow-`, `firmo-` or `sf-` prefix except its own supported legacy spelling; reject collisions with another role or an accepted alias in any letter case. Write a `tracker.labels.<role>` row only for a name that differs from its default. Say that renaming a role moves no label on existing issues: rename the label in the tracker, or keep the old name configured while issues carry it.
8. `skills`: `skills.enabled` (bool), `skills.include`/`skills.exclude` (global lists) as well as – as an advanced option – `skills.agents.<name>` and `skills.tools.<name>` for individual agents/tools. Additionally offer optionally (do not force) to materialize the built-in per-agent and per-tool recommendations visibly into the config as `skills.agents.<name>.include` or `skills.tools.<name>.include`; for a fallback recommendation (`effective-web › impeccable › frontend-design`), write only the **primary** skill (`effective-web`) — the built-in fallback stays active. Flat recommendations (e.g. `effective-delivery`) are carried over unchanged.
9. `mergeGate` – the **merge gate** of `{{SKILL:merge-gate}}`, asked as its own block together with `iterate.reviewFixValidation`: see below.
10. `executionProfiles`: the field-pilot opt-in `executionProfiles.fast.enabled` (strict Boolean) and its confirmed baseline-start and resume actions, owned by the fragment below; activation is automatic in `{{SKILL:build}}`, `{{SKILL:refactor}}`, and `{{SKILL:fix}}`. Profile and Express never ask this block and preserve an existing value.

11. `validation`: `validation.capacityWaitBudgetMinutes` (non-negative integer minutes, default
    `120`, `0` = no automatic retry) — how long a run keeps retrying a validation command that the
    execution environment refused to start for temporary lack of capacity, counted from the first
    refusal. Accept only a non-negative integer; on other input ask again or keep the default and
    report that. Then `validation.candidateMode` (`full`, `quick`, default `full`) — how
    `{{SKILL:build}}`, `{{SKILL:fix}}` and `{{SKILL:refactor}}` validate their candidate. `full` runs
    the local full suite; `quick` runs the affected tests and every other check locally and leaves the
    full suite to the pull request's CI. Name the trade-off: a shorter local run, but a failure outside
    the affected tests shows up only after the push and costs another CI round. Say that it counts only
    once the same row is on the base branch, and only for a pull-request delivery on GitHub whose CI
    test job is a required check of that branch; every other run stays `full`. Where Step 5's
    `validation.candidateMode` proposal holds, show it with this question; otherwise pre-select the
    current value.

```lazy-include
setup-execution-profiles
when: the user chose the advanced settings and block 10 (`executionProfiles`) is being asked
```

Anyone who wants the former "fast solo workflow" sets, for example, `review.profile: fast`,
`review.validation: quick`, and `applyReview.finalValidation: changedScope` here.

Note: `applyReview.worktree.*` (apply-review's own worktree mechanism), the top-level `worktree.*` block (execution location), and the top-level `delivery.*` block (delivery branch/completion) are separate, independent config paths — do not confuse them when asking and merging. The same applies to `delivery.prReview` (publish this run's findings after a delivery) and the `mergeGate.*` block (the merge gate): the rename removed the shared name, but a retired `prReview.*` row may still stand in an ADR, so keep the two apart — `delivery.prReview` belongs to the `delivery` block, is never part of a legacy merge-gate block, and is never migrated.

Ask for free-text values (e.g. `baseBranch`, `branchPrefix`, `returnBranch`, `baseDir`, or an explicit `setup` command) as free text. On invalid input for an enumerated key, ask again or use the default and report that. In hidden mode, `delivery.branchPrefix` defaults to empty (branches then read `<skill>/<slug>`), and a value containing `effective-flow` in any letter case is rejected: ask again, or keep the empty default and report that.

### Block 9: the merge gate (`mergeGate.*`)

Ask this block **separately** from the `delivery.prReview` question of Step 4 and say so, because
this block was itself named `prReview.*` in an earlier generation and the two mean entirely
different things:

- **`delivery.prReview`** (Step 4) decides whether a run posts **its own review findings** onto a
  pull request it just created. It keeps its name and is untouched by the rename.
- **`mergeGate.*`** (this block) configures the tool that takes an **existing** pull request from
  open to merged: it waits for the checks, has failures repaired, evaluates the notes of the
  configured automatic reviewers, refuses to implement or merge while a comment from an account
  that is neither a bot nor the one it runs as is open, and finally merges. If the project still
  carries these keys as `prReview.*`, show the recorded `prReview.*` values as the current ones and say
  that Step 6 migrates the block.

Explain first, then ask. The gate is safe without any of these keys, so "keep the defaults" is a
perfectly good answer.

```ask
when: the user chose the advanced settings and the merge gate block is being asked, or a Targeted run touches `mergeGate.completion`
header: Merge gate
question: When the merge gate has verified a pull request, may it merge, or should it only report?
options:
  - label: Ask each time
    description: mergeGate.completion = ask (default) — a gated run asks once per pull request
  - label: Merge
    description: mergeGate.completion = merge — merge as soon as every precondition holds; with delivery.mergeMethod = squash an unattended run also replaces an invalid pull-request title without asking
  - label: No merge
    description: mergeGate.completion = report — the gate still repairs failing checks, answers bot threads, and resolves a conflict with the base by pushing one merge commit; it only never merges the pull request. mergeGate.conflictResolution = off is the switch for a run that makes no commit and no push at all
```

Then ask for the remaining keys, each with a short explanation, the valid values, and the current
value or default as the pre-selection:

| Key                               | Values                                | Default   |
| --------------------------------- | ------------------------------------- | --------- |
| `mergeGate.completion`            | `ask`, `merge`, `report`              | `ask`     |
| `mergeGate.conflictResolution`    | `off`, `ask`, `auto`                  | `auto`    |
| `mergeGate.conflictValidation`    | `full`, `quick`                       | `full`    |
| `mergeGate.requireAllChecks`      | `true`, `false`                       | `true`    |
| `mergeGate.checkWaitMinutes`      | positive integer                      | `20`      |
| `mergeGate.maxRounds`             | positive integer                      | `10`      |
| `mergeGate.botWaitMinutes`        | positive integer                      | `10`      |
| `mergeGate.bots`                  | comma list of logins                  | `(empty)` |
| `mergeGate.bots.<login>.trigger`  | literal trigger comment text          | unset     |
| `mergeGate.bots.<login>.check`    | commit-status or check-run context    | unset     |
| `mergeGate.botAccounts`           | comma list of logins                  | `(empty)` |
| `mergeGate.noCiPolicy.bases`      | comma list of exact base branch names | unset     |
| `mergeGate.noCiPolicy.unattended` | `true`, `false`                       | `false`   |

- `mergeGate.conflictResolution`: what a gate run does when the head branch conflicts with its base.
  `auto` (the default) has the conflict resolved by the gate's dedicated worker, the result verified
  independently, and one ordinary merge commit pushed — the branch moves forward instead of the run
  ending at the conflict. `off` reports the conflict and makes no commit and no push, which is
  exactly the outcome the gate produced on the branch before this key existed — it still provisions
  and cleans up a local checkout. `ask` asks once **per conflicted round** in a gated run — once per
  conflict, not once per run as `mergeGate.completion` does, because each round's conflict is a new
  one — and behaves as `off` in a non-interactive delegated one. Say when asking that the default
  **changes** behavior for
  a project upgrading from an earlier generation, and that `off` restores the previous behavior
  exactly. No earlier generation wrote a `prReview.conflictResolution` row; one that exists anyway is
  retired like any other `prReview.<key>` row and carried over to this key.
- `mergeGate.conflictValidation`: how the gate validates its own conflict-resolution commit.
  `full` (default) validates it fully locally; `quick` lets the CI test job stand in for the local
  test run of a low-risk conflict commit, and counts only once the same row is on the base branch,
  so a pull request cannot lower its own validation. Where Step 5's conflict-validation proposal
  holds, show it with this question; otherwise pre-select the current value.
- `iterate.reviewFixValidation` (`full`, `quick`, default `full`), asked right after
  `mergeGate.conflictValidation` though it is no `mergeGate.*` row: how the final validator of a
  review-fix round that the gate delegates validates. `full` (default) runs the local full suite;
  `quick` lets the CI test job stand in for the local test run, counts only once the same row is on
  the base branch, and holds only where every detected job is a required check; standalone iterate
  runs and CI-repair rounds stay `full`. Where Step 5's `iterate.reviewFixValidation` proposal
  holds, show it with this question; otherwise pre-select the current value.
- `mergeGate.requireAllChecks`: `true` (default) requires **every** check to be green; `false` falls
  back to the checks the forge itself marks as required — useful for a project with a permanently
  red optional check.
- `mergeGate.checkWaitMinutes`: the overall deadline for a check wait.
- `mergeGate.botWaitMinutes`: the reviewer wait budget. A single foreground bot wait is capped at
  nine minutes by `waiting`. The T3 host-owned PR wait follows `host-pr-watch`.
- `mergeGate.maxRounds`: how many repair rounds one run may spend in total before it ends with a
  report instead of a merge.
- `mergeGate.bots`: the logins of the automatic reviewers this project expects (e.g.
  `greptileai[bot]`), as a comma list. Empty (the default) means no automatic reviewer is expected
  and the bot round is skipped rather than blocking the merge forever. Either spelling of a bot
  login works — `greptileai[bot]` as GitHub's UI shows it, or the bare `greptileai` — because the
  gate resolves a configured login through "Matching a configured login", which tolerates the
  trailing `[bot]` on either side for an account the forge reports as a bot. Listing both spellings
  is therefore redundant rather than a
  workaround, and the gate reports the collapse when it sees one — collapse such entries as Step 5's
  "Collapsing two `mergeGate.bots` spellings of one reviewer" describes **before** asking the two
  follow-up questions.
- `mergeGate.bots.<login>.trigger`: free text, the literal comment that re-triggers exactly that bot
  (e.g. `@greptileai`). Ask for it once per **reviewer** left after that collapse, never once per
  configured login. A login containing brackets is a valid middle segment, because the table encoding
  splits on `.` only. Say when asking that this should be a **distinctive mention** such as
  `@greptileai`, not generic prose such as `please review`, because the literal string does two jobs.
  It has to actually summon that reviewer — generic prose mentions nobody and the round then waits
  for output no one requested. And the gate suppresses a duplicate trigger by comparing this exact
  text, trimmed, against the comments its own account already left on the current head; in manual
  mode that account is the operator's own, so a phrase the operator might type by hand reads as a
  trigger already posted and the reviewer is waited for instead of summoned.
- `mergeGate.bots.<login>.check`: free text, the commit-status context or check-run name that this
  reviewer publishes against a head commit (e.g. `recensor/review`). Ask for it once per **reviewer**
  as well, directly after that reviewer's trigger text, and offer "not set" as the answer —
  it is optional and unset by default. Explain what it buys: with a check context the gate and
  `{{SKILL:iterate}}` can tell a reviewer that is **still running** from one that has **not started**,
  so a running reviewer is waited for instead of triggered a second time. Without it both fall back
  to comparing the reviewer's newest comment against the head commit, which cannot see a reviewer
  that edits one sticky comment in place. Leave it unset only for a reviewer that publishes no check
  context at all, and do not infer that from an emoji acknowledgment: Greptile acknowledges a trigger
  with a reaction **and** publishes a `Greptile Review` check, so it is a reviewer that wants a
  configured `.check` rather than the fallback. Say how to observe it: open a recent pull request the
  reviewer has already reviewed and read its **checks list** – the reviewer's entry stands there
  under exactly the name to configure here. When in doubt, configure it. The two mistakes are not
  symmetric: a wrongly set context is named in the gate's own block and is corrected the moment it
  blocks, while an omitted one leaves the reviewer on the fallback and can never be reported at all.
- `mergeGate.botAccounts`: free text, a comma list asked after `mergeGate.bots` and its per-reviewer
  follow-ups. It is for accounts that post automatic reports – coverage, deployment previews,
  dependency or licence scanners – but are typed as users, so the gate counts their comments as
  human and refuses to merge. Listed, their top-level comments and review-thread items no longer
  block the merge; their changes-requested reviews still do, and the gate never triggers or waits
  for them, unlike a `mergeGate.bots` reviewer. Say to copy each login exactly as the comment shows
  it, because a user-typed login matches only exactly, and never collapse two of its entries.
- **Overlap check, both directions, before writing either list.** When a `mergeGate.bots` entry and
  a `mergeGate.botAccounts` entry are equal after trimming one trailing `[bot]` from each, name the
  pair and ask whether that account is a reviewer or a non-reviewer bot; change the other list only
  with that answer.
- `mergeGate.noCiPolicy.bases` and `mergeGate.noCiPolicy.unattended`, the **declared no-CI
  policy**, offered last as an opt-in: first ask whether the repository intentionally runs no CI,
  and ask `bases` only on a yes. Pre-select the
  recorded value or "not set", and record, change or remove it only on the operator's explicit
  choice. `bases` is a comma list of exact, case-sensitive base branch names: for a pull request
  into a listed base that reports no check list at all, the gate then asks neither its
  pending-checks question nor its no-check-list waiver. Ask `unattended` only once `bases` is set:
  `true` lets a non-interactive gate run merge on the policy too. Explain that the policy applies
  only once the same rows are on the base branch, so a pull request cannot grant it to itself; that
  unattended merging also needs `mergeGate.completion: merge`; that a GitHub repository without CI
  also needs `mergeGate.requireAllChecks: false`, or its check wait fails first; and the residual
  risk that a late-attaching check, or CI a pull request introduces, looks like no CI. Removing
  `bases` also removes `unattended` in the same confirmed write.

`delivery.mergeMethod` (block 5) decides **how** the gate merges; it stays in the `delivery` block
because it is a property of this project's delivery, not of the gate.
