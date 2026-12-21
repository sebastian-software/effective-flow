
# Effective Flow Apply Review – Remote mode

**Structure gate:** before any other step, once per run of this tool, call `node <skill-root>/scripts/structure-gate.mjs preflight <<< '{"cwd":"<checkout>","tool":"apply-review-remote"}'` with `cwd` the absolute checkout this run works in; continue only on `data.decision: proceed`, otherwise, or when the call fails, read `shared/structure-gate.md` and follow it.

This internal sub-file is loaded by `tools/apply-review.md` as soon as the resolved tracker target is the forge or an external tool (the argument is an epic/container or finding issue). It contains the full issue-tracker integration, the external-target contract, and the tracker flow; on the `local` target it is never loaded.

## Interactive output language

**Resolve `language.chat` once, before this run's first interactive output, and hold it for the
whole run.** It is `de` or `en`; there is no `auto`, and a missing row means **mirror the user's
language**, never inherit `language.project`. Precedence: an explicit in-message request, then a
configured value, then the conversation language, then `language.project`, then `en`. An invalid
value is reported and treated as an absent row — mirror, not a jump to `language.project`.

The sole bootstrap exception is `effective-flow setup` in Profile mode. It resolves an entry language
read-only, asks `Chat` in that language as its first substantive question, and then binds the
selected `de`, `en`, or recognizable mirrored conversation language once for its second question
and the remainder of that setup run. Mirror is pending removal of `language.chat`; English and
German are pending `en`/`de`, and none is persisted before setup's common confirmation. Express,
Guided, and every non-setup tool retain the ordinary resolve-once-before-output rule and never
rebind their chat language during a run.

Scope is every interactive output: free prose, status updates, completion reports, an `ask` block's header,
question, option labels and descriptions, the next-steps heading and each option's description (never its
invocation token), and the session-title label, though a reused artifact title keeps its own. Encoded values
stay verbatim inside translated prose — the description `delivery.prReview = always — post the findings
without asking` is posed in German as `delivery.prReview = always — Ergebnisse ohne Rückfrage posten`.

Delegated output is relayed **verbatim**: this key is not handed down, so worker reports and agent
notices arrive as written and only the orchestrator's framing follows it — a run may be visibly
bilingual. The router catalog, `effective-flow version` and the `pr-review` notice precede any config
read and stay on the conversation language.

**Load on demand:** Read `shared/config-migration.md`, when the project setup ADR must be located to read the configured `language.chat` value.

**Load on demand:** Read `shared/typography-rules.md`, when the resolved chat language is `de`.

**Load on demand:** Read `shared/runtime-state-safety.md`, when a remote tracker access is about to write its local migration marker.

**Load on demand:** Read `shared/effective-flow-dir-migration.md`, when a remote tracker access is about to perform its first runtime-state mutation (the forge contract's one-time `labelMigration.sf` memory marker).

## Issue-tracker integration (remote mode)

This shared fragment connects `effective-flow review` and `tools/apply-review.md` with an issue tracker. Its own mechanics describe the **forge** target: the issue tracker of the Git forge behind the `origin` remote (GitHub via `gh`, Forgejo via `gt`). A project may instead resolve the `external` target, whose contract is named under "Tracker target" below. Publication is **opt-in** via the Effective Flow configuration (project setup ADR) and disabled by default (`local`). On the `local` target both skills behave unchanged – findings run through the Markdown report file under `.effective-flow/review/`, no issues are created and no CLI is invoked. On a publishing target a local report is written only for findings withheld by the "Security disclosure gate" in `issue-tracker-forge.md`.

The tracker target (`tracker.mode`) affects exclusively **reviews**. **Investigations** (`effective-flow investigate`) are exempt from it and remain purely local on every target under `.effective-flow/investigation/` (never committed, never as an issue). Of the Effective Flow artifacts, only **plans** are committed.

It encapsulates the **shared** building blocks: this core carries the `tracker` config schema including migration, the mode determination, and the tracker-target handoff, and the sibling fragment "Issue-tracker forge mechanics" (`issue-tracker-forge.md`) carries the provider-neutral remote-helper contract, the label convention, the security disclosure gate, the remote prose language, and the canonical issue and epic body formats. Every source that reaches the forge target loads that sibling as well, eagerly or through its own deferred pointer. The actual orchestration – when issues are **created** (`effective-flow review`) and when they are **read and processed** (`tools/apply-review.md`) – stays in the respective skill.

In addition, `tools/apply-issues.md` and `effective-flow plan-issue` use this fragment for the same provider-neutral helper operations. These two skills process **arbitrary** human issues instead of the finding issues produced by `effective-flow review`; they are **inherently tracker-bound** and do **not** evaluate the local/remote toggle – they resolve the tracker target (see "Tracker target") and work against it. On the forge target they only need a Git repository, an `origin` remote and an authenticated CLI. The finding-/epic-specific sections of `issue-tracker-forge.md` (issue body format, epic body format, `R-XXXXXXX` convention) apply only to `effective-flow review`/`tools/apply-review.md`; the checkbox-ticking mechanics for epic bodies are used by `tools/apply-issues.md` analogously for container issues.

### Configuration

Remote mode works without pinned configuration (then it stays disabled, `local`). If the Effective Flow configuration (project setup ADR) pins corresponding values, they override these defaults (schema shown here for illustration):

```json
{
  "tracker": {
    "mode": "local",
    "remoteToolOverride": "auto",
    "externalTool": null,
    "externalToolHint": null
  }
}
```

Missing values have these defaults:

- `tracker.mode`: `"local"` (feature off)
- `tracker.remoteToolOverride`: `"auto"` (tool automatically from the `origin` URL)
- `tracker.externalTool`: `null` (no external tool named)
- `tracker.externalToolHint`: `null` (no additional connection hint)

Valid values:

- `tracker.mode`: `"local"`, `"remote"`, `"external"`
- `tracker.remoteToolOverride`: `"auto"`, `"github"`, `"forgejo"`
- `tracker.externalTool`: a short, non-empty identifier of the tool that holds the issues. There is
  **no** whitelist; Effective Flow neither rejects an unknown tool nor infers capabilities from the
  name. Required when the mode is `external`.
- `tracker.externalToolHint`: free text that lets the run-time agent pick the right connection —
  e.g. MCP server name, workspace, team or project key, identifier convention, or state names.

`remoteToolOverride` is intended only for ambiguous hosts (e.g. self-hosted GitHub Enterprise whose domain does not contain `github.com`). With `auto` the host detection of the "Remote helper contract" in `issue-tracker-forge.md` decides. It names a **forge** CLI and stays forge-only.

### Config migration

Reading the Effective Flow configuration from the project setup ADR (including the `tracker` keys) and the one-time migration of a legacy config is handled centrally by the fragment "Config migration" (`config-migration.md`); this fragment performs no own per-block migration for `tracker` anymore. The `tracker` config schema above (configuration, valid values, mode determination, first-invocation query) remains unaffected by this.

### Determine mode

At the start of the run, determine the effective mode in this order (the first matching rule wins):

1. **Argument type:** The passed argument type overrides the config mode for this run. A report file (`*.md` under `.effective-flow/review/`) forces `local`; a forge issue reference (issue number, `#123` or a forge issue URL) forces `remote`; a tool-native identifier or URL of the configured external tool forces `external`. In hidden mode (config locator step 0) no argument overrides the forced `local` target: an issue reference stops the run instead. The only exception is `plan`'s local issue source: it may read exactly one caller-named forge issue and the read-only context the local issue source needs (its comments, the runner login, author permission and open pull requests) through a read-only forge source, which is no tracker target and not subject to that stop, runs no probe, label migration or tracker mutation, and leaves the target `local`. Hidden `capture` resolves its own creation destination outside tracker mode selection.
2. **Per-run wish of the user:** A **generic** wish for issue/tracker work ("as issues", "publish to the tracker") activates the **configured** target and never redirects a run to a different one; without a configured target it selects `remote`. Only a wish that explicitly names the forge (GitHub, Forgejo, `origin`) selects `remote`, and only a wish that explicitly names the configured external tool selects `external`. If the user explicitly requests local work ("local", "without issues", "report only"), `local` is active — that stays the escape hatch on every target.
3. **Config:** otherwise `tracker.mode` from the Effective Flow configuration (project setup ADR) applies.
4. **First-invocation query:** If `tracker.mode` is not set in the config and neither argument nor per-run wish delivers a signal, run the first-invocation query below.

### First-invocation query

Only when step 4 above applies (no config value, no argument/per-run signal):

Ask the user: **Should review findings be tracked locally as a Markdown report or remotely as issues (GitHub/Forgejo)?**
Before asking, score each option for this context: start its description with "n/10 – <short reason>; " before the original text (1–2 not recommended, 3–4 weak, 5–6 viable with trade-offs, 7–8 good fit, 9–10 clearly right; a 9–10 names its edge over the next-best option unless the two are tied; equal fit gets equal scores); keep the listed options in order, leave labels unchanged except for chat-language translation, and add neither a "(Recommended)" marker nor a translated equivalent.
- Local -- tracker.mode = local — Markdown report under .effective-flow/review/ (previous behavior)
- Remote -- tracker.mode = remote — findings as issues, tool automatically from origin (gh/gt)

Use the chosen answer as the tracker mode **for this run**. Do **not** write it into the configuration yourself — permanently pinning `tracker.mode` in the project setup ADR is handled exclusively by `effective-flow setup`. Briefly point this out to the user, e.g. "Tracker mode `remote` used for this run; pin permanently via `effective-flow setup`."

The query stays deliberately two-way: it runs only when no configuration pins a mode, and it must not write configuration itself, so it cannot obtain the tool identifier an external target requires. An external target is configured through `effective-flow setup` or named per run in an explicit user wish that supplies the tool.

### Tracker target

The determined mode names the **target** that owns issue identity for this run: `local` (Markdown report), `forge` (`remote` — the issue tracker of the `origin` remote), or `external` (the tool named by `tracker.externalTool`). Everything in the sibling fragment `issue-tracker-forge.md` — the helper contract, the label convention with its `firmo-` compatibility and one-time `sf-` migration, the tracker operations, and the finding and epic body formats — describes the **forge** target.

`external` requires a non-empty `tracker.externalTool`. Without it the configuration is invalid: abort before any tracker access, name the missing key, and point to `effective-flow setup`. Never guess a tool, and never fall back to the forge or to `local`. While the mode is `local` or `remote`, `tracker.externalTool` and `tracker.externalToolHint` are ignored for routing and reported once as ignored. Both issue-carrying flows follow the resolved target: the issue-driven flow (`tools/apply-issues.md`, `effective-flow plan-issue`) and review publication.

The complete external contract — connection discovery with its fail-closed rules, the required capabilities, the write discipline, the classification mapping, the container mechanism, and the reference syntax — lives in the `tracker-target` fragment. Every source that embeds this fragment **must** carry its own deferred pointer to `tracker-target`, so a run loads that contract as soon as the resolved target is `external` and never for a `local` or `forge` run. A run that resolves `external` without that contract available aborts instead of improvising.

**Load on demand:** Read `shared/issue-tracker-forge.md`, when the resolved tracker target is the forge and argument detection is about to detect host and CLI before the first epic or finding-issue read.

## Issue implementation lifecycle

This fragment is the provider-neutral contract for an issue that is the implementation basis of
`tools/apply-issues.md` or remote `tools/apply-review.md`; receipt-only producers load only
`issue-lifecycle-receipt`. It keeps these facts separate:

- the tracker's native workflow state (unstarted, started, later active, or terminal);
- the started and delivery facts that `issue-state-sync` projects for a linked plan, or the
  verified runner's PR-link comment for an issue without a plan; and
- the pull request's versioned lifecycle receipt, which is the durable handoff to
  `effective-flow merge-gate`.

**An issue with a linked plan file has no comment stream here.** Its started, delivery and terminal
transitions and its one status comment belong to `issue-state-sync`. The pull request carries
its lifecycle receipt. A failed mirror write, or an external started state that
does not resolve, is only reported for it: the plan file carries the status, so nothing stops. The
PR-link comment is for an issue without a plan.

### Started transition

After issue clarity and the workflow approval are established, but **immediately before the first
implementation delegation**, advance every implementable work item at least to started:

- on the forge, use the linked plan's `started` transition when a plan exists. Otherwise read the
  issue fresh and add the mapped `inProgress` display label idempotently, retaining ownership
  only for a newly added label;
- on an external target, use the freshly validated native state selected by
  `tracker.externalStartedState` under the loaded `tracker-target` contract.

Never move a terminal issue, reopen it, or move a later active state backwards. Already-started or
later-active issues are idempotent no-ops. Skipped, `wontfix`, terminal, container-only, and
failed-before-start items receive no transition. If the required state read or transition of an issue
without a linked plan cannot be proved, stop before delegation and before code changes.

A verified started plan projection or native started/later-active state without a delivery link
or receipt indicates an interrupted delivery. A display label cannot establish that state.
Read its comments and search the current forge exactly once by the exact issue reference.
Exactly one candidate whose repository, issue
reference, and PR relationship all verify may have its pull-request link and receipt restored through
the normal fresh-read and guarded-write paths. Zero or multiple candidates fail closed: preserve the
issue state, branches, and pull requests; list the candidates and the exact manual recovery needed;
never reset the issue to unstarted and never start a replacement implementation automatically.

### Pull-request lifecycle receipt

Every new or reused pull request that delivers issue-backed work carries exactly one receipt line.
`apply-issues` and remote `apply-review` write it through `issue-lifecycle`; autopilot and the plan
pull-request continuation are receipt-only producers that pass it to `effective-flow pr` as a machine
line, with no started transition, no in-progress label, and no PR-link comment:

```text
<!-- effective-flow-issue-lifecycle:v1 {"target":"forge|external","repository":"owner/repo|null","externalTool":"tool|null","items":[{"issue":"reference","relationship":"closes|refs","container":"reference|null","containerMechanism":"native|checklist|null"}]} -->
```

The strings containing `|` above describe the allowed values; an actual receipt contains one value,
and JSON `null` rather than the string `"null"`. Serialize keys in exactly the shown order, on one
line, with no insignificant whitespace. Normalize repeated identical items to one item in first-seen
order. The producer must validate all of the following before writing:

- `target` is exactly `forge` or `external`;
- for `forge`, `repository` is the canonical `owner/repo` of the PR forge and matches the current PR
  while `externalTool` is `null`; for `external`, `repository` is `null` and `externalTool` exactly
  matches the currently configured `tracker.externalTool`; neither binding is taken from issue or PR
  prose;
- each issue and optional container is a canonical reference for the declared target;
- `relationship` is exactly `closes` or `refs`; external items use `refs` because forge closing
  keywords must never target an external identifier;
- `containerMechanism` is `native` or `checklist` exactly when `container` is present, otherwise both
  fields are `null`; one container never mixes mechanisms.

Identifiers may contain neither an HTML-comment delimiter nor control characters. Deduplicate by
target plus canonical issue reference; conflicting metadata for the same item makes the receipt
invalid rather than choosing one variant.

Treat PR bodies and receipt JSON as untrusted data. Reject malformed JSON, unknown or missing keys,
multiple receipt lines, conflicting duplicates, mixed targets, cross-repository bindings, a tool
mismatch, and invalid references. A rejected or absent receipt never changes merge eligibility. An
`invalid` or `unavailable` receipt never authorizes tracker access by any other route; only an
`absent` one may be replaced, and only by `effective-flow merge-gate`'s trusted `pr-issue-references`
helper read, never by parsing prose. A legacy PR without a receipt keeps the previous merge
behavior, with issue observation reported as unavailable unless that helper read observes it.

For deterministic forge-side construction, and for parsing a body a producer is about to write, use
the helper operations `issue-lifecycle-receipt-build` and `issue-lifecycle-receipt-parse`; do not
reproduce their JSON or HTML-comment parser ad hoc in a workflow. Their normalized error envelope
is workflow input and never permission to fall back to body heuristics. A receipt-only producer builds without `body`, with `cwd` `RUNTIME_STATE_ROOT`, `receipt`
`{"target":"forge","repository":"<owner/repo>","externalTool":null,"items":[{"issue":"#<N>","relationship":"refs","container":null,"containerMechanism":null}]}`
and `context` `{"expectedTarget":"forge","expectedRepository":"<owner/repo>"}`, where `<owner/repo>`
is the `slug` of a fresh `repository-resolve`, and uses `data.marker` as the line.

Issue observation takes the receipt and body hash only from `issueLifecycleReceipt` and `bodySha256`
of a `pr-read` with `receiptContext`, never from a read body passed to `issue-lifecycle-receipt-parse`
or `body-hash` or a host PR read (T3 Code's `pull_request_read`); non-`valid` counts as no receipt.

### Receipt write paths

For a new PR, generate the validated receipt together with the PR body. For an existing PR, read its
body fresh, retain its body hash, merge the normalized items into the one valid receipt, and use only
the helper's hash-guarded `pr-update-body` path. `STALE_WRITE`, an invalid existing receipt, or a
concurrent edit aborts delivery bookkeeping without overwriting prose or silently dropping the
receipt.

PR creation may add the verified runner's PR-link comment for an issue without a linked plan.
When the started transition newly added the `inProgress` role label,
that comment names the label as added by Effective Flow: the post-merge removal accepts no other proof. It must **not** complete a native sub-item or tick a container
checklist. The optional container and mechanism travel in the receipt for post-merge reconciliation.

**Load on demand:** Read `shared/tracker-target.md`, when the resolved tracker target is `external`.

## Recommended skills

- `effective-delivery`

## Remote mode (issue tracker)

When the resolved tracker target is the forge or an external tool (see "Issue-tracker integration (remote mode)"), the following adjustments apply **in addition to** or **instead of** the local report flow. Determine the target at the start of Phase 1; the argument type takes precedence over the config.

Everything below is phrased for the forge target and applies unchanged to an external target, with the resolved connection taking the place of the helper: read direct finding issues and any legacy epics, comments, and classification values through it, and perform every mutation under the write discipline and classification mapping of the loaded `tracker-target` contract. Its container mechanism applies only when reconciling a legacy epic. Determine the tracker target — not only the mode — at the start of Phase 1, name it in the summary, and abort fail-closed instead of publishing to a different target than the one resolved.

### Argument detection and mode determination

Classify the passed argument via the "apply-source detection" (stage A and — for issue references — stage B) and derive mode and sub-mode from the source type:

- **`review-report`** (report file under `.effective-flow/review/`) → `local` (existing behavior, unchanged).
- **`review-epic`** (proven legacy review epic) → `remote`, **epic mode**: work through all finding issues linked in the epic.
- **`review-finding`** (a single finding issue or a list of finding-issue references) → `remote`, **issue-list mode**: work through exactly these findings only. A corresponding legacy epic is retained from the optional `Epic` field/reference, if present, solely for backward-compatible lifecycle reconciliation.
- **`remote` without argument** → list open direct review-finding issues plus closure-marked direct
  findings across states for the freshness comparison below. Use the Stage B record classifier
  with label-free listing; suppress those whose receipts remain current and list stale ones for
  reclassification. Also list proven legacy review epics. Exclude children
  of a listed legacy epic from the direct list so the same finding is not offered twice.
- **`plan`, `container-issue` or `plain-issue`** → does not belong to `tools/apply-review.md`: point to the responsible skill (`tools/apply-plan.md` for plan files, `tools/apply-issues.md` for other issues, or `effective-flow apply` for automatic routing) and end. When delegating from `effective-flow apply` this case should not occur; the switch remains as a safeguard.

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
- **Mapped `wontfix` label or exact `wontfix` alias** → do not implement, create an ADR (Phase 3 remote).
- **Admission closure receipt:** freshly read comments and use only the authenticated runner's
  unique receipt. Parse the exact body with `follow-up-admission-parse` and compare gate version,
  normalized signature, evidence digest, and reachability anchor. A current receipt excludes the
  finding whether it is open or closed. A stale receipt re-enters admission before generic
  terminal or checklist handling. Malformed or ambiguous runner records block the finding.
- **Already checked off or closed without a stale admission receipt** → skip.
- **Missing or stale admission record:** re-evaluate through “Durable derived-work gate”.
  `uncertain` blocks for its one bounded check. For a `closed` result, show the issue and exact
  reason and obtain explicit confirmation before publishing the reason or closing. A non-interactive
  run reports the required decision and leaves the finding alone.
  Reread the issue and comments after confirmation. Stop on changed evidence, a terminal issue,
  or an existing active closure receipt. Build the canonical reason with `follow-up-admission-build`
  and preview its exact comment payload with the same reason as visible text. Before publishing, call
  `follow-up-admission-claim` with `{cwd: RUNTIME_STATE_ROOT, scope, reference, viewer, issue, comments, receipt}`.
  Use the finding classifier's normalized context, fresh comments, and the builder's `data.receipt`.
  Supply the fresh issue with `state: "open"` only when the tracker proves it is open.
  Apply the previewed comment once only if `ok` and `data.claimed` are both `true`. Otherwise report
  the refusal or failure and leave the finding untouched. The claim survives a reopen and a deleted reason.
  Verify the new runner-authored comment ID and full body hash and confirm the issue still matches
  the open snapshot except for that comment. Only this invocation with the acknowledged new
  comment may preview and apply `issue-close-not-planned` on the forge. On an external target use
  a proven cancelled/not-planned state or retain the reason alone if the target offers none.
  A partial or ambiguous result is reported for manual reconciliation. Seeing an existing reason
  on a retry never authorizes another close or another comment, including after a human reopen.
  Observe the actual terminal state before reconciling an optional legacy epic entry.
- **A stale closure re-evaluated to `admitted`:** read the issue and comments fresh. Require an
  already non-terminal issue and exactly one authentic stale or superseded receipt. Run
  `follow-up-admission-supersede` with that exact body and the current freshness keys. Use only its
  deterministic body, with the fresh `expectedBodyHash` for `issue-comment-update`. A fresh
  reread must prove supersession before creating a task. A terminal issue needs manual tracker
  restoration. An absent, changed, or ambiguous receipt stops the finding without a task.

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
   (`effective-flow fix`, `effective-flow refactor`, `effective-flow build`, `effective-flow docs`). Pass a
   developer comment detected in Phase 1 remote as additional context, together with the
   delegated workflow's absolute execution root and receipt. Do not rely on inherited CWD or
   nest an Effective Flow worktree around a reused harness-native one.
3. Commit the changes (Conventional Commit message, no internal finding IDs, no `Co-Authored-By`), push the branch.
4. If a target PR is present: **do not create a new PR**, but use the existing PR link and extend its
   body only through a fresh body read plus hash-guarded `pr-update-body`. If no target PR is present:
   create exactly one PR against the base branch via `effective-flow pr`. Choose the reference form by
   tracker target: `Closes #<sub-issue>` or `Refs #<sub-issue>` on the forge, and a plain non-closing
   reference on external. Both forge keywords are machine tokens the code host parses: write them
   in English whatever `language.forge` resolves to, never translated. Add exactly one
   validated versioned lifecycle receipt carrying the issue and relationship. A direct finding
   uses `container: null` and `containerMechanism: null`; a legacy finding may retain its optional
   epic/mechanism. Reject malformed, duplicate, mismatched, or stale receipt state rather than
   overwriting body prose or dropping the handoff.
   On T3 Code, link the pull request steps 3 and 4 delivered (created, reused or pushed) per
   `host-pr-watch`.

**Load on demand:** Read `shared/host-pr-watch.md`, when the running environment identifies T3 Code and steps 3 and 4 delivered (created, reused or pushed) a finding's pull request, before step 5.

5. **Immediately after a successful push or PR creation**, optionally write the PR link through the
   helper's comment payload/mutation, or through the external connection's create-comment
   capability; it is required, with the added label named, when step 1 newly added the forge label. Direct findings have no container state. For a legacy finding: Do not set a native
   sub-item to done or tick an epic checklist. `effective-flow merge-gate` completes any retained relation only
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

**Load on demand:** Read `shared/pr-review-integration.md`, when the completion action created or reused a pull request and the automatic PR review may run.

### Phase 5 remote: Tracking surface instead of report

No report file is updated. Verify the delivery receipt and PR-link record. Direct findings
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
