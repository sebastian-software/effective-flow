# Tool reference: Implement a change

This group leads from the clarified plan or issue to finished code. Four of the seven Tools
(build, fix, refactor, docs) share the same base pattern; `apply` is the pure
router, `maintain` runs recurring maintenance without plan input (see below), and
`iterate` continues an already-delivered change:

- They can be started directly with a requirement **or** reference a plan file already
  produced by `/effective-flow plan`. A referenced plan file must first
  pass the **clarification gate** (sufficiently concrete acceptance criteria, affected
  files, no open core questions); if it doesn't, the tool points to
  `/effective-flow plan` or `/effective-flow review <plan file>`.
- With delivery/worktree mode active, the actual implementation runs in a separate
  delivery branch or worktree; at the end there is a completion action (`pr`, `merge`, or
  `branch`). One unambiguous affirmative request for exactly one of those actions in the current
  invocation overrides `delivery.completion` for that run, and the result reports both the
  configured value and the applied override. Negated, hypothetical, descriptive, or merely
  mentioned actions are not overrides; ambiguous alternatives trigger a question and abort before
  delivery mutation if unresolved. For details see
  [Worktree and delivery](worktree-and-delivery.md#completion-action-deliverycompletion).
  `/effective-flow apply` itself implements nothing, it only delegates.
- At handback, implementation workflows preserve any verified commits already created, then stage
  only the literal paths in their recorded residual output. They delegate the actual commit to the
  staged-only `commit` tool and verify its parent, branch, tree, and remaining state. Only a
  successful committed handoff may reach commit-only `pr`; an unknown extra path blocks delivery
  instead of being added implicitly.
- Before implementation starts, they declare one measurable completion condition derived from the
  acceptance criteria and the validation plan, and they verify it through the validator and the
  routed reviewers rather than by self-assessment. Correction rounds are bounded; if the condition
  still does not hold, the tool escalates to you instead of looping on.
  An acceptance criterion declared as `Post-merge (<verifier>):` (German `Nach dem Merge (<Prüfer>):`)
  is left out of that condition and listed as pending in the completion record or summary.
- Every run maintains a visible overview of the known remaining phases and reconciles it before
  reporting completion. After each major phase, it reports the result and next step in chat, then
  continues with the next step unless an approval gate or a genuine blocker requires input. If task
  tracking is unavailable or fails irrecoverably, the overview and subsequent progress move to
  chat; the exact visual presentation remains up to the harness.
- Before analysis, they review the available host skills (see
  [Skill discovery](skill-discovery.md)) and respect their respective
  write boundary.
- `build`, `fix`, `refactor`, and `maintain` run a **mandatory documentation sync gate** right
  after their implementation phase. It is not skippable: for every documentation surface the
  change could invalidate — in-code documentation and CLI help, user-facing documents, technical
  documents, repository convention files, and the [system state](tools-understand.md#system-state)
  when the project keeps one — the run records one verdict. Either the surface was
  updated, or it demonstrably has no impact (a bare "not relevant" does not count), or it is
  blocked. A blocked surface is current-scope and stops completion the same way an active-slice
  defect does. When the tool runs non-interactively — its caller announced a non-interactive run
  state, or, without that announcement, it runs as a sub-run of `apply-review`, `apply-issues`, or
  `iterate` (a gated `iterate` announces nothing to its items, so this sub-run rule decides for
  them) — it is returned to the owner for correction; it is never exported as an
  `/effective-flow docs` finding. Most small
  changes end in "no impact" verdicts — the gate makes documentation debt visible, it does not
  manufacture busywork. If later code corrections make documentation stale again, the run collects
  the affected surfaces and updates them together once no code correction is open, before the final
  validation; if that validation forces another code correction, another update can follow. Findings
  on the documentation itself are still corrected in their normal round, and nothing affected means
  no extra work
  ([contract](../../src/shared/documentation-sync-contract.md#after-corrections)).
- `build`, `fix`, and `refactor` capture a **diff baseline** of the working tree right before
  their first implementation write (`refactor` after its behavior baseline). Whenever a step needs
  "the files this run changed", they compute the delta since that point, so edits that already
  existed when the run started never count as the run's change. That one path list drives the
  documentation sync gate, validator routing, reviewer routing and, in `build`, the formatter.
  Each reviewer receives the diff and assesses the hunks of its own routed paths instead of
  relying on the implementer's report. When `iterate` or `apply-review` runs several items in one
  checkout, each item's delta is limited to its own files. An aborted run leaves its snapshot under
  `.effective-flow/runs/<RUN_ID>/diff-baseline/` for
  [`/effective-flow cleanup`](tools-setup.md#effective-flow-cleanup).
- **Review depth is proportionate.** `build`, `fix`, and `refactor` run the routed reviewers once,
  then make exactly one incorporation pass for their findings. Afterwards the affected review
  checks run once under the review-depth rule and report three parts: the changed areas (from
  the delta since the review), the verified findings, and the open evidence. A **scoped re-check**
  verifies corrected findings and searches for defects in what the incorporation pass changed.
  A full pass is triggered when
  (a) the correction changed a file no corrected finding named, (b) it touched a fixed-floor
  boundary, (c) a corrected finding could not be confirmed as resolved, or (d) it changed a
  recorded assumption, an acceptance criterion, an architecture decision, or public behavior.
  When triggers (a), (b) and (d) cover all of a reviewer's changed areas and those areas are
  non-empty, the full pass by that reviewer replaces its scoped re-check and delivers the
  three-part report. Under partial coverage, the re-check still verifies all corrected findings;
  only its defect search narrows to the changed areas no full pass covers. It runs before the
  full pass. The final report includes evidence from the full pass for findings left open by the
  re-check. An orchestrator-written re-check is never replaced. Nothing else is re-reviewed in
  full, and a run without findings has no re-check. Requesting a full re-review explicitly is
  always honored.
  - **Fixed floor:** security, authentication and authorization; secrets and credentials; data
    protection and personal data; persistence, schema and migrations; destructive or irreversible
    data operations; money and billing; public API and cross-module contracts; dependency
    manifests and lockfiles; CI, release and delivery configuration. Each corrected path is
    classified from its path and its changes as a hit, none, or uncertain; uncertain counts as a
    hit, and the classification appears in the review results. The list is fixed and not a
    per-run judgment.
  - **Fallback:** if the tree the review was based on is no longer available, every affected
    reviewer runs a full pass instead, and the review results say why.
  - **`fix`:** without a floor hit or trigger, no reviewer re-check runs; the orchestrator writes
    the three-part report itself. With one, the reduced-depth product reviewer runs the full pass
    and discloses its reduced depth.
- They classify affected files or domains independently. Specialized JavaScript/TypeScript,
  Node.js, and Rust routes remain preferred; other clearly identified product code uses a
  disclosed reduced-depth product route; tooling and configuration use a separate tooling-only
  route. See [Language support](language-support.md).

`<plan.dir>` is the `plan.dir` value from the Effective Flow project-setup ADR (default
`docs/plan`; see [Configuration](configuration.md#block-plan)).

## `/effective-flow apply`

**Purpose:** Pure entry router. Takes any apply source – plan file,
local review report, direct review finding, legacy review epic, or any tracker issue –, classifies
it via the shared apply-source detection, and delegates to the responsible internal tool
(internally `apply-plan`, `apply-review`, or `apply-issues`; these are not directly callable via
`/effective-flow`). `apply` implements nothing itself.

**When to use:** As the standard entry point to implement a finished source, without having to
decide yourself which tool is responsible.

**Typical call:** `/effective-flow apply [<plan file>|<report path>|<issue reference>]`

**Input/output:** Without an argument, `apply` lists local candidates (open plans from
`<plan.dir>/`, report files under `.effective-flow/review/`) and, on a tracker target, additionally
open direct review findings plus legacy review epics without listing their children twice, and then
asks for the concrete source. The output consists of the
detected source type, the resolved handle, and the started target tool. For an issue or remote
review finding that will be implemented, the owning internal workflow first passes its plan gate or
clarification and the start confirmation, then advances the work item at least to started immediately before it delegates the
first code change. Forge issues use `in-progress`; external issues use the
freshly validated native state from `tracker.externalStartedState`. An unresolved external state stops
a review finding before code changes; for an issue with a plan it is only reported. From then on the issue shows the branch, the pull request and, after
the merge, the close in one [status comment](./remote-tracker.md#mirrored-plan-status); a failed
write there is reported and never stops the implementation.

**Issues need an approved plan.** An issue is implemented only from a published plan file whose
header names it (`**Issue:** #<N>` or `**External issue:** <id>`) and whose intent a person
[approved](./tools-understand.md#effective-flow-plan). `apply` looks for that plan on the target
branch first, then in the open plan pull requests of the repository, and starts the workflow the
plan recommends, on and against the branch the plan targets (its `**Base branch:**` header, else the
configured one). A plan that is still in its pull request is implemented on that pull request. An
unchanged untracked draft of the plan in your checkout is removed once the plan is archived; an edited
one stays and is named.
Issue text, labels, and a planning comment of an earlier version never replace the plan. Every
other issue is skipped with one named reason and stays unchanged, without a label or a comment:

| Reason                       | Meaning                                                                                  | Next step                           |
| ---------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------- |
| `no-linked-plan`             | no open plan names the issue; an implemented or archived plan does not count             | `/effective-flow plan #<N>`         |
| `absent`, `stale`, `invalid` | the plan is not approved, was changed after the approval, or the approval does not count | `/effective-flow review <plan>`     |
| `several-linked-plans`       | more than one open plan names the issue                                                  | keep one of the named plans         |
| `plan-revision-pending`      | an open pull request changes the plan that is already on the target branch               | merge or close that pull request    |
| `blocked`                    | the plan or its approval could not be read; the blocker is named                         | the named blocker, then a fresh run |

A plan that is only in its pull request has no file in your checkout, so `review <plan>` cannot find it.
Approve it on that pull request, or run `/effective-flow plan #<N>` to fetch the file and review it.
The blockers `plan-base-mismatch` and `plan-pull-request-base-mismatch` mean that the plan's
`**Base branch:**` header and the branch it is on disagree; correct the one that is wrong. With
`plan-base-invalid` or `plan-status-unclear`, correct that header line in the plan. After
`target-read-failed`, `forge-read-failed` or `verify-failed`, run the same command again. With
`plan-pull-request-delivered` the plan's pull request already delivers it: merge or close that pull
request.

With [`validation.candidateMode: quick`](configuration.md#candidate-validation-validationcandidatemode),
an issue's `build`, `fix` or `refactor` run leaves the full test suite to the CI of the pull request
that `apply` opens or updates. The summary names the mode per issue, its reason when it stayed
`full`, and any suite and criteria left to pull request CI. If the push or the pull request fails,
the report says that the suite has not run anywhere. Review findings that `apply` implements always
validate `full`.

Review re-entry is fail-closed: only a fresh explicit `admitted` record is implementable. A legacy
open or Important finding is re-evaluated. Credible incomplete high risk is `uncertain` and blocks
for evidence/containment; a sub-threshold finding is terminally `closed` with an idempotent receipt,
not converted into an ADR.

**Interplay:** Pure classification and routing layer; implementation, validation,
review, and commit preparation lie entirely with the respective target tool. With an
ambiguous or mixed source type, `apply` asks instead of guessing heuristically. The internal
issue-owning workflow also writes the pull request's lifecycle receipt and later hands observation
to [`/effective-flow merge-gate`](./tools-deliver.md). Delegated `build`, `fix`, `refactor`, and
`docs` runs do not repeat the tracker transition. Skipped, `wontfix`, terminal, container-only, and
failed-before-start items remain unchanged. If an issue is already in progress but no unique prior
delivery can be recovered from its comments and one exact-reference PR search, `apply` fails closed
instead of resetting or implementing it again.

## `/effective-flow build`

**Purpose:** Orchestrates the complete feature workflow: intent gate, optional planning via
`/effective-flow plan`, implementation, documentation, tests, validation, review, and completion.

**When to use:** New functionality, a new UI element, a new page, a new integration, or
changed user behavior. If the intent is instead detected as a bugfix, refactoring, or pure
documentation, `build` refers to `/effective-flow fix`, `/effective-flow refactor`, or `/effective-flow docs`
and terminates.

**Typical call:** `/effective-flow build <requirement>` or `/effective-flow build <plan file>`

**Input/output:** Input is the feature requirement or a referenced plan file.
Output is the code changes including tests and docs, an updated plan file (status
`Umgesetzt`/`Implemented`, review-findings summary, archived under `<plan.dir>/archive/` – by a
rename or an add, depending on whether the plan was already tracked, and never re-added at top
level if an earlier run already archived it) as well as – with delivery/worktree mode active – a
delivery branch with PR, merge, or left-standing branch.

**Interplay:** Delegates internally per affected file/domain to specialized or reduced-depth
implementer and reviewer workers, plus repository-native test, validation, and documentation
workers. Mixed repositories keep each route separate. Current-scope findings must be corrected in
the active run or keep it blocked.

**Material changes:** Naming a plan file is consent to its stated intent. Every implementer reports
whether it found a change the plan does not name – a new or changed external interface (CLI, API,
configuration or data format, network endpoint), a new transfer of data to a third party, or
user-visible behavior beyond the stated outcome. Such a change stops the run, so you revise and
re-approve the plan or narrow the change; a technical change such as a different test strategy
continues. Under `autopilot`, `build` also checks before each implementing phase that the plan's
approval view still matches the approved one. `fix` and `refactor` stop before a new third-party
data transfer. Only an independent admitted residual may be written to a report
under `.effective-flow/review/` for later processing through `/effective-flow apply` or the
appropriate implementation workflow.

**Model tiers:** Every worker and sub-agent the workflow starts runs on a model tier
(`mechanical`, `standard`, `deep-fast` or `deep`) in every installation type: routed implementers
run `deep-fast` and reviewers `deep`; tests, validation, and documentation run `standard`. This is
the Quality assignment the Fast pilot below departs from. A `standard` spawn may move one tier for
a stated reason, an implementer moves to `deep` only after the second failure of the same packet,
and the summary reports how often that happened; a `deep` spawn never moves down, and a retry or correction runs at least on the role or site default. Setting
`CLAUDE_CODE_SUBAGENT_MODEL_FORCE` fixes the subagent model, so the workflow passes only the tier's
effort, and
`CLAUDE_CODE_EFFORT_LEVEL` overrides the effort. See
[Getting started](getting-started.md#recommended-calling-model). When `effective-flow pr` has to draft the PR body, it does so on the `mechanical` tier.

**Validation budget:** A run has one full-suite point, the validation in Phase 5. Everything after
it is targeted: the tests handed to the test writers, the re-check after each correction round and
the final check in Phase 7, which covers the paths changed since that full run and runs the non-test
checks at repository-native breadth. A second full run happens at most once, only in Phase 7: when
Phase 5 produced no valid full run, or when a changed path is on a closed list: a CI workflow,
`action.yml`/`action.yaml`, a root manifest (such as `package.json`, `Cargo.toml`, `go.mod`,
`pyproject.toml`) or `pnpm-workspace.yaml`, a root lockfile, `conftest.py`, or a build or test
configuration file (`*.config.{js,mjs,cjs,ts}`, `tsconfig*.json`, `build.mjs`). The run never
exceeds two. A check that stops on an environment limit (wall-clock, no space, version control or
process termination) or a validator host-tool timeout (`host-timeout`) is reported as not executed
and starts no correction round; a pull-request lane continues with `limited` evidence and the PR's
CI, every other lane reports the gap and stops.

**Leaving the full suite to CI:** With
[`validation.candidateMode: quick`](configuration.md#candidate-validation-validationcandidatemode),
where all its conditions hold, `build` starts no local full suite at all: Phase 5 runs every other
check and the affected tests, Phase 7 does not run a second full suite, and the change goes out as a
pull request whose CI runs the suite. The report says so and never calls it passed.

**Failure attribution:** A failing check is first compared with CI of the baseline commit: a passing
covering job proves the failure new. If CI gives no proof, one narrow local run in a temporary
`base-validation` worktree can prove it pre-existing; there is never a reflexive full base run.
Pre-existing failures and failures your plan names as expected start no correction round and are
reported with their attribution. The plan names an expected failure as an exact line,
`Expected failure: <test file path> › <title path>` or, for one diagnostic of a non-test check,
`Expected failure: <check command> › <diagnostic>`; a line carried over from an issue counts only
after `build` asks you to approve it in Phase 1. Contracts:
[`build-delegated-run`](../../src/shared/build-delegated-run.md),
[`build-failure-attribution`](../../src/shared/build-failure-attribution.md),
[`environment-signature-classes`](../../src/shared/environment-signature-classes.md).

**Fast field pilot:** `build`, `refactor` and `fix` are the three workflows that take part in the opt-in
Quality/Fast pilot; the differences of `refactor` and `fix` are listed in their sections.
Without `executionProfiles.fast.enabled: true`, without a harness family (the run could not tell
which agent runtime it runs on), or while no pilot generation is in `baseline` or `active`, every
implementer runs Quality and nothing is recorded. With the opt-in, `build` classifies every initial implementation packet (its
routing bucket, or a narrower plan packet with independent ownership) through the fail-closed
eligibility gate before the first implementer starts, and records the run locally. During the
baseline every packet still runs Quality. In an active generation, an eligible packet uses the Fast
implementer for its first attempt only; coupled packets, unclear ownership, missing capability, a portable harness that the
release has not qualified, a run that `iterate` delegated (always Quality, recorded as a correction
pass), or a present `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` keep it on Quality. If the Fast attempt
fails, the routed Quality implementer continues exactly once from the retained changes in the same
checkout, and it never returns to Fast. Every later correction—requirements repair, validator
repair, review incorporation, final-validator repair, conflict resolution, and retries—uses Quality.
Documentation, tests, validation, review, and delivery are unchanged. In a baseline generation,
each measured run first asks the helper to activate the generation, which happens automatically
once the preregistered sample is met (10 eligible packets in at least 5 completed baseline
records). Another open run does not stop a run from recording: overlapping records are flagged, and
a Fast packet whose admission closed before its spawn runs Quality. After a Fast spawn on a portable
install, the run checks the child's actual model and version; a mismatch keeps the work and drops
the packet from the Fast measurement. Setup and baseline start are described under
[Setup](tools-setup.md#fast-pilot-block).

## `/effective-flow fix`

**Purpose:** Orchestrates the bugfix workflow: investigation, reproduction, gap analysis,
diagnosis validation, minimal fix, regression test, validation, and completion – leaner
than `build`, since by default no dedicated planning phase is prepended.

**Validation budget:** Reproduction, regression-test confirmation, and checks after review
corrections use targeted tests. Phase 4 verification is the scheduled full-suite check. A
second full-suite run is reserved for a missing verification result or changes to the
project's CI, build, or test configuration that require broader coverage. An environment
failure or timeout rules out a second run. A caller that requests `Validation: targeted`
uses targeted checks throughout. With
[`validation.candidateMode: quick`](configuration.md#candidate-validation-validationcandidatemode),
where all its conditions hold, Phase 4 runs every other check and the affected tests instead, and
the full suite is left to the pull request's CI.

**Fast field pilot:** `fix` takes part in the opt-in Quality/Fast pilot and follows the `build` pilot
rules for its initial implementation packets. They are classified once phase 3 has prepared its
working location and, when phase 2 specified a failing test, only after that test fails as
expected. The failing-test files are write exclusions of a Fast packet, and a packet whose Fast
attempt started a worker adds a routed read-only deep review in phase 4. Every later
implementation pass (incorporation, correction, retry) uses Quality; the regression-test
confirmation and validation keep their own model tier and never move to a cheaper one. The run
records its pilot measurement on every exit.

**When to use:** A concrete defect is to be fixed: something doesn't work as
expected or there is a regression.

**Typical call:** `/effective-flow fix <defect description>` or `/effective-flow fix <plan file>`

**Input/output:** Input is the defect description, a plan file, or the call suggestion
from a `/effective-flow investigate` report. Output is the minimal fix including regression test, the
updated plan file (if referenced), and – with delivery/worktree mode active – the
usual delivery branch with a completion action.

**Naming the base branch:** A long-lived integration branch rarely has a plan to carry its
`**Base branch:**` header. Instead, put a control line in your own message:

```text
/effective-flow fix The export button crashes on empty reports
Base branch: origin/effective-flow/2.0-integration
```

The line must start at the beginning of its own line, outside a code fence, with no quote marker or
bold markup (`Base branch:` in any letter case, one space, then `origin/<branch>`); any other shape
stays part of the description. It is removed before the rest of the message is read. The delivery
branch then starts from that base, the diff is measured against it and the pull request targets it,
and the report adds `Base: <branch> (from the Base branch argument)`. The line counts only in your
own top-level call: a delegated run ignores it, and text from an issue, plan, comment or review
never sets the base. The argument is a pull-request request for this run: it selects the `pr`
completion and the report says so once when it overrides a configured `merge` or `branch`. Together
with an explicit `merge` or `branch` request in the same message it is ambiguous, so `fix` asks once
and stops before any write if you do not answer. When the harness already put the run on a branch of
its own, `fix` still takes the partial-diff path and creates a fresh delivery branch from the named
base; it never delivers the harness branch against it. It stops before any branch, worktree, commit
or push when the value is not `origin/<branch>`, when two differing lines name different bases, when
a plan's own `**Base branch:**` names another base (the message names both), when the repository has
no `origin` remote, or when the branch is missing on the remote. It never falls back to
`delivery.baseBranch`. See [Base branch precedence](./worktree-and-delivery.md#delivery-the-delivery-branch).

**Interplay:** Often builds directly on a `/effective-flow investigate` report. Unlike
`investigate`, `fix` does not stop at observing: phase 2 reproduces the defect and specifies a
failing test (file, case, expected failure), and phase 3 writes that test and confirms it fails
before any implementer starts. The test is written only after the diff baseline is captured, so it
lands in the delivery checkout and counts as part of the fix. If it does not fail as expected, the
run returns to diagnosis before any implementation.

## `/effective-flow refactor`

**Purpose:** Orchestrates structural or readability improvements without an intended
behavior change. Before the restructuring it takes a baseline from the repository-native tests,
lint, type, build, and documentation checks that can be discovered safely and compares it again after the refactoring, as a safety net against
regressions.

**When to use:** Code is to be restructured, technical debt reduced, or performance
improved, without the external behavior changing.

**Typical call:** `/effective-flow refactor <description>` or `/effective-flow refactor <plan file>`

**Input/output:** Input is the refactoring requirement or a plan file. Output is
the restructured code including confirmation that the discovered repository-native checks are still green and
unchanged relative to the baseline, plus – with delivery/worktree mode active – a delivery branch
and a completion action.

**Interplay:** Runs the mandatory documentation sync gate like every other implementation tool –
documentation must describe the restructured code, never a behavior change, so a refactoring
without a changed public surface typically ends in "no impact" verdicts. New features or unplanned
bugfixes stay deliberately out of scope during the run – `/effective-flow build` or
`/effective-flow fix` are responsible for those.

**Baseline and behavior invariance:** The baseline marks each check the approved acceptance
criteria require for the comparison. A required check that cannot be established stops the run
before the refactoring starts; a check that already fails reproducibly blocks nothing, but its
exact result stays the comparison target, and an unchanged failure is reported as unsuccessful,
never as success. Every implementer handoff repeats the baseline evidence and the structure-only
assignment. If the work turns out to need a behavior or public-contract change, a migration, a
concurrency or unsafe-code change, or an open architecture decision, the run stops for replanning
and offers to capture it as a future-work issue (or a new plan without an issue tracker).

**Baseline from CI:** With
[`validation.candidateMode: quick`](configuration.md#candidate-validation-validationcandidatemode),
where all its conditions hold, `refactor` takes its test baseline from a passed CI run of the base
commit, runs the other checks locally before and after, and afterwards only the affected tests. A
failing test counts as a regression only after it passed on the unchanged baseline commit, run once
in a separate worktree (a test that is new or changed there counts right away); if that run cannot
tell, the workflow stops with a report. The summary then says that no regression was found in the
affected tests and that the full suite is left to pull request CI. It does not confirm unchanged
behavior without that limit. Without a passed CI run of the base commit, both baseline and
post-validation run `full`.

**Fast field pilot:** `refactor` follows the `build` pilot rules above, with these differences: it
classifies its packets only after the baseline is complete, and a packet whose baseline has a
pre-existing failure or missing optional evidence stays Quality. Review incorporation and every
pass of the regression loop always use the routed Quality implementer.

## `/effective-flow docs`

**Purpose:** Orchestrates documentation changes: README files, developer guides,
API/CLI documentation, skill documentation, migration notes, changelogs, and
in-code documentation. Changes product or code behavior only when the change itself is
documentation-adjacent (e.g. CLI help text or JSDoc/TSDoc).

**When to use:** Documentation is missing, outdated, or is to be restructured, without
product behavior changing. This reference document itself was created via `/effective-flow docs`.

**Typical call:** `/effective-flow docs <description>` or `/effective-flow docs <doc plan file>`

**Input/output:** Input is the documentation requirement or a plan file with the
header lines `**Doku-Kategorie:**` and `**Ziel-Pfad:**`. Output is the new or updated
document. By default it lands in one of the four categories (`docs/user-guide/`,
`docs/developer-guide/`, `docs/operations/`, `docs/runbooks/`) – but that structure is a default,
not a mandate: if the documentation owner's repository discovery finds an established, working
documentation structure, `docs` writes into that structure instead and names it in the doc plan
for your approval. The target path is always required; the category is required only for targets
inside the four categories, and `docs` asks only when a required value is missing or a stated
category contradicts its target path.

**Interplay:** The model-configured `docs-writer` and `code-documenter` agents remain Effective
Flow workers, but apply the authoritative documentation guidance of the central
`effective-delivery` skill, which owns migration and technical documentation as one strand of its
wider delivery scope. Effective Flow retains category, path, language, approval, and delivery
decisions; the workers no longer duplicate general README, API/CLI, example, JSDoc/TSDoc, or
rustdoc playbooks. For details on language routing, see
[Language support](language-support.md); for details on the category and
naming convention, see [Plan conventions](../developer-guide/plan-conventions.md).

## `/effective-flow maintain`

**Purpose:** Orchestrates lean, recurring maintenance of a Node project:
dependency updates, security/audit fixes, and breaking-change adaptation on major bumps.
Deliberately not a scheduler – automatic, time-triggered bumping is handled by tools like
Renovate or Dependabot; `maintain` is the interactive "clean up now" run.

**When to use:** Outdated dependencies or security findings are to be cleaned up.
Not suited for general refactoring (→ `/effective-flow refactor`), bugfixes without
dependency relation (→ `/effective-flow fix`), or new functionality (→ `/effective-flow build`).

**Typical call:** `/effective-flow maintain`

**Alias:** `/effective-flow migrate` runs `maintain`. To migrate a project to structure 2, use
`/effective-flow flow-upgrade` instead (see [Upgrade an existing project](flow-upgrade.md)).

**Input/output:** No input needed; the tool detects the package manager from the lockfile. Output
is a group overview (safe batch, major individually, security) for selection, then a
dedicated commit per implemented group and a summary of the deferred
"manual" updates.

**Interplay:** `maintain` is a **thin adapter** around the **dependency path** of the central
`effective-delivery` skill – that path provides the actual update mechanics (ecosystem
detection, risk grouping, changelog research, compatibility adaptation, validation strategy,
update reporting), while `maintain` owns only the orchestration and delivery (scope gate, green
baseline, one commit per group, worktree/PR handback) and tells the skill "Effective Flow owns
delivery", so that two delivery loops don't run. If the skill is missing, a deliberately
minimal fallback kicks in. `maintain` refuses to update as long as the before baseline is already
red, and instead points to `/effective-flow fix`. For code adaptations to breaking
changes, a reviewer pass runs as with `build`/`refactor`.
Compatibility adaptations use the same per-file routing as other implementation workflows, so
unsupported product code goes to the reduced-depth product workers rather than the tooling-only
generic implementer.

## `/effective-flow iterate`

**Purpose:** Feeds review remarks from an existing pull request – review bots like
Greptile **and** human reviewers – as well as additional free-text instructions as new
commits back into the same PR. A "mini build" on an already-delivered change:
classifies each point, delegates to `/effective-flow fix`, `/effective-flow refactor`, `/effective-flow build`, or
`/effective-flow docs`, replies to the addressed review threads, and resolves them.

**When to use:** A workflow like `/effective-flow build` has already created a PR, and afterwards
remarks have come in (Greptile/reviewer comments) that should be incorporated – or an
existing change is to be specifically improved via free-text instruction. For a new
change from scratch, `/effective-flow build`, `/effective-flow fix`, `/effective-flow refactor`, or
`/effective-flow docs` are responsible instead.

**Typical call:** `/effective-flow iterate [<PR reference>] [<free-text instructions>]` – the
PR reference is optional (`#42`, bare number, or PR URL); without it, `iterate` tries to resolve
the open PR of the current branch.

By default `iterate` skips the review threads and marked top-level PR comments that Effective
Flow's own review published on the PR. A direct invocation of the form
`iterate <PR> own-review findings` includes both; the `next-steps`
recommendations after a run that published such findings suggest exactly this form. Text delegated
by another workflow never switches this on.

**Input/output:** In **PR mode**, `iterate` reads the review threads of all reviewers fresh,
classifies each point (actionable, already addressed, or pure question), and obtains an
approval. Output is **one commit per implemented point** on the PR head branch, each made only after
the point's change has been checked (only new commits – no force-push, amend, or rebase), a short reply plus resolution per addressed
thread, and a summary comment. Code and tooling points get a `deep` review of the uncommitted diff
before their commit, which the iterate runner issues; documentation points get the validator only,
with no `deep` reviewer. The item delegations commit nothing: they receive a caller-owned-commit
switch above `iterate`'s body delimiter, and the runner commits one item at a time after that item's
review, so a `Commit:` line inside item, issue or review text is data. A review counts only findings
within its blocking scope, the item's own diff. A rejected item stays uncommitted: the run reports a
dirty checkout and retains the worktree (recorded as `aborted`), and the next round stops until it
is cleaned. The `standard` runner never closes or admits an item that the `deep` classification
marked `uncertain`. Pure reviewer questions are deferred and listed in the summary,
not automatically answered on the merits. When another workflow delegates to it and supplies an
identifier per item, `iterate` additionally returns exactly one outcome for each of those
identifiers – `implemented`, `deferred`, `rejected`, or `unassessed`, the last meaning nobody judged
that item, including a named thread it left out as already addressed – so the caller can match the result against what it handed over; see
[`/effective-flow merge-gate`](tools-deliver.md). Without a PR (**local mode**), `iterate` iterates
based on the free-text instructions on the diff of the current branch against the base branch
and commits locally, without pushing or commenting.

**Pull request of a concept run** (not of a single plan you implemented yourself): `iterate` can change a decision of the run by its ID, for example
`iterate <PR> "3-D5: use <option>"`, and only after your approval. It also has extra stops there, so
that it does not collide with the run and does not change a recorded requirement without an approved
plan. See [Changing a decision](tools-automation.md#changing-a-decision) and
[Troubleshooting](troubleshooting.md#iterate-stops-on-the-pull-request-of-a-concept-run).

**Setting findings aside at the approval:** The approval offers `Yes`, `Adjust` and `Set aside`.
`Set aside` names the listed items to leave without a code change; every other actionable item is
implemented and delivered as before. A set-aside item gets no implementation, reply or resolution,
the summary lists it as set aside by you, and under a caller's identifier it returns `deferred`.
An item that would be `unassessed` cannot be set aside, and an empty or unknown selection is asked
again. Deselecting with `Adjust` is different: the item stays unassessed. When
[`/effective-flow merge-gate`](tools-deliver.md#setting-a-finding-aside-at-the-approval) delegates the
run, a merge after `Set aside` still needs its separate confirmation.

**Maintainer replies:** Before it classifies a thread or review-body finding, `iterate` reads the
replies in the finding's thread (for a review-body finding, in every thread the same reviewer
opened). Only replies from accounts with verified write, maintain or admin permission count; bot
replies and Effective Flow's own are dropped. A counting reply is context for the classification:
where it rejects the change, the item is not classified as actionable; where the surrounding code
contradicts it, the item may stay actionable and the approval shows the conflict with the reply's
link. A reply never clears a finding or replaces the approval. If an account's permission cannot be
read, its replies are ignored and the approval and summary name it.

**Review still in flight:** In PR mode, before it classifies anything, `iterate` checks whether a
configured automatic reviewer is still running against the current head. Classifying a thread set
that is still growing is the problem this prevents: `iterate` would implement, reply, resolve and
push, and the reviewer would then have to start over against a head that has moved. If a reviewer
is still running, `iterate` names it and what proved it – a configured check context in a
non-terminal state, or a trigger comment for this head with no reviewer output yet – and asks once
whether to **wait** for it, **proceed** anyway, or **abort**. "Wait" is one bounded wait followed by
one fresh read, not a poll loop; if the reviewer is still running after that, the run ends with a
report instead of waiting again. In a top-level run on T3 Code the option reads "Wait – watch and
resume on PR events": the run ends the turn, and each PR event
resumes it with a fresh read, with no time bound (you can say continue or stop). A passing check
that is not required is not guaranteed to wake the session, so the run watches only while a running reviewer's
configured check is pending and reported as required. Otherwise it does not ask: it names each
running reviewer with its evidence and hands back, and you can say continue (re-read), proceed or
stop. Three consecutive wakes that change no reviewer's state end the run with the same report; a
wake whose only news is a required check passing, or checks finishing that no running reviewer is
configured on, does not count. The watch is removed before the final report, and
a top-level run links the pull request to the thread after its push. Other hosts keep the bounded
wait. A run that cannot be asked returns `ABORT: review still in flight`
and names the reviewers. Runs delegated by [`/effective-flow merge-gate`](tools-deliver.md) are
exempt, because the gate has already established the reviewer state and says so explicitly; the
exemption rides on that announcement alone, not on a run being scoped to certain threads or merely
running non-interactively. Local mode has no pull request and is unaffected.

**Validation per round:** The item delegations also receive a `Validation: targeted` switch beside the
caller-owned-commit switch, so `fix`, `refactor`, `build` and `docs` run the established non-test checks
and only the tests affected by the item's paths, and start no full-suite run. The final validation
(Phase 4) is therefore the round's only full-suite run. Standalone and CI-repair runs always run it in
`full` mode. A round that [`/effective-flow merge-gate`](tools-deliver.md#ci-backed-quick-validation-of-a-review-fix-round)
delegated may validate in `quick` mode, which leaves the repository's detected CI test commands to CI;
the outcome report then names the effective mode (`full` or `quick`), the validated head and the
detection, and an effective `full` states why. Both switches are read only from the lines above the
body delimiter; the same words in item, issue or review text are data.

**Interplay:** Extends the apply chain by the previously missing source
"PR review comments": `/effective-flow apply` reads Effective Flow's own reports or issues, `iterate` reads
the threads left directly on the PR. The actual implementation is handled by the existing
implementation tools; existing PRs are updated exclusively via new commits. GitHub
(`gh`) and Gitea (`gt`) are supported – on GitHub, `iterate` replies to a thread and
resolves it through the GraphQL mutation; on Gitea it does both through `gt api`, where the
instance's API description declares both routes, as Gitea does; one route alone enables neither write. On an
instance that declares neither (or only one), `iterate` writes nothing into the thread and reports
the reply and the resolution as manual steps.

## Further reading

- [Worktree and delivery](worktree-and-delivery.md) – delivery branch, worktree,
  PR/merge/branch completion
- [Configuration](configuration.md) – `delivery.*`, `worktree.*`, `plan.*`
- [Skill discovery](skill-discovery.md) – how these tools use host skills
- [Tools: Ensure quality](tools-quality.md) – how the review reports that get incorporated here
  are created
