# Living system state and lightweight approval

**Concept status:** Elaborated
**Source:** effective-flow concept

## Problem and motivation

A repository that uses Effective Flow records **changes** well but does not record its **current
state**. Every plan is a detailed change record. Once delivered, it is archived whole, and nothing
from it is folded back into a document that describes the system as it now is. An LLM that wants
to understand the whole system has to reconstruct it again on every run from code, ADRs, README
and a growing archive of plans that contradict one another over time. That costs tokens. It also
gives different answers in different runs, and it cannot tell intended behaviour from accidental
behaviour, because code shows what the system does, not what it should do.

The human side has the opposite problem. To approve a plan, a person reads the whole plan file,
which runs to roughly 90 to 660 lines, typically 250 to 500, mostly implementation detail meant for agents. Only an implicit approval exists: naming a plan in `build`
counts as approval to implement it. Nothing records a person's approval in the plan, and there is no short view that contains only the decisions a person
has to own. The maintainer trusts Effective Flow's own checks for implementation, tests and pull
requests, so human attention should go to **intent**: concepts, requirements, non-goals and
decisions. Today that attention is spread across long documents.

Two reference points show parts of a better shape:

- **sebastian-account** (private repository of Sebastian Software GmbH) is easy to grasp because
  its current state is a small set of human-readable files written before the code: a glossary, a
  set of short ADRs, and one architecture overview with sequence diagrams. The first version was
  then built as one vertical slice.
- **OpenSpec** keeps a living specification of required behaviour per capability. Each change is
  a separate folder holding a proposal, a design, tasks and **spec deltas**. Archiving a change
  merges its deltas into the living specification, so many parallel changes can exist while the
  current state stays a single, up-to-date source.

This concept combines both: a compact, curated current state that a person approves and an LLM
reads first, and a change flow in which every approved plan updates that state on delivery.

### Verified context

Effective Flow (this repository, last release 1.85.0):

- The plan contract has a header (status, source, recommended workflow, doc category, target
  path, optional issue) and the sections Requirement, Outcome checkpoint, Architecture decisions,
  Affected files, Implementation details, Acceptance criteria, Validation plan, Assumptions and
  open points, Plan review and Open points (`src/shared/plan-contract.md`, `src/tools/plan.md`).
- Plan status is only `Not implemented` or `Implemented` (`src/shared/plan-status.md`).
  "Approved" exists only as the agent plan-review result. No status records a person's approval;
  `build` treats naming a plan that passed clarification as approval for its implementation phases
  (`src/tools/build.md:109`).
- Acceptance criteria are free-form checkboxes. Plan-lint checks only that they are present
  (`src/shared/plan-lint.md`).
- At delivery the plan is marked implemented and moved to `<plan.dir>/archive/` in the same branch
  (`src/shared/plan-archival.md`). Its content is not merged anywhere. This repository holds 299
  archived and 14 open plans. Recent plans run from about 90 to 660 lines.
- The documentation sync gate updates in-code docs, README, user and developer guides, operations,
  runbooks and `AGENTS.md`, with a verdict per surface. It excludes plans and does not update
  ADRs or a system overview (`src/shared/documentation-sync-contract.md`).
- No persistent current-state artifact exists. The architecture leaf
  (`src/shared/architecture-context.md`) re-derives a cited summary each run, and only `triage` and
  `backlog-audit` use it. `build` writes a one-time `initial-state` plan when no plans exist and
  never updates it (`src/shared/initial-state-documentation.md`).
- ADRs follow a living model with slug names and in-place updates; a project's declared convention
  wins (`src/shared/adr-convention.md`, `src/shared/project-adr-convention.md`).
- No glossary mechanism exists for target projects. `docs/developer-guide/terminology.md` covers
  Effective Flow itself only.
- `autopilot` takes one local plan or one issue to one draft pull request. It forces a deep
  non-interactive plan review and continues only with an approved result and zero open points. It
  rejects container issues (`src/tools/autopilot.md`, `src/shared/autopilot-blockers.md`). On
  `origin/develop` (newer than the local checkout this concept was started from) it also takes a
  local plan file in hidden mode and keeps its decision record local
  (`src/shared/autopilot-hidden-mode.md`). An issue that already has an open pull request, a plan
  pull request from an earlier run included, is a stop reason today
  (`src/shared/autopilot-issue-source.md`, skip `open-pull-request`).
- `open-plans` lists the open plans of one checkout's plan directory; plans on other open pull
  request branches are invisible to it (`src/tools/open-plans.md`).
- GitHub ignores closing keywords in a pull request whose base is not the default branch. This
  repository delivers to `develop` while `main` is the default branch; the tracker helpers already
  tell these cases apart (`src/shared/remote-tracker-operations.md`).
- `plan-issue` plans inside a forge issue as one marked comment and creates no plan file; its
  tool core has a context budget of 891 lines. Since #869, `plan #N` for a single forge issue asks
  whether to plan on the issue or as a local plan file (`src/shared/plan-input-gateway.md`). Issue
  lifecycle labels include `effective-flow-needs-planning`, `effective-flow-issue-in-progress` and
  `effective-flow-issue-done` (`src/shared/issue-lifecycle.md`).
- Effective Flow sets 16 prefixed labels and reads the human-set `wontfix`. They serve three
  purposes: status for the reporter (lifecycle labels, the triage verdicts
  `effective-flow-triage-reject`, `-triage-needs-work` and `-triage-implement`, and backlog-audit's
  `effective-flow-goal-obsolete`); internal steering that Effective Flow reads back to select or
  skip issues and to route findings (action labels `-fix`, `-refactor`, `-build`, `-docs`, the
  severity labels used for deduplication, and the skip lists of `issue-buddy-core.mjs`); and
  marking its own artefacts and bookkeeping (`-review-finding`, legacy `-review-epic`,
  `-goal-epic`, `-follow-up-closed`). A triage rejection and an obsolete verdict never close the
  issue (`src/tools/triage.md`). Names are hard-coded across several helper cores; there is no
  central registry. Legacy `firmo-` labels are still read as equivalent.
- Parallel work is coordinated only for issue planning (per-issue claims, base-move check;
  `docs/adr/parallel-issue-planning.md`). Free-text plans have no overlap detection; overlaps
  surface at merge time (`src/shared/merge-gate-conflict-resolution.md`).
- A concept's elaborated roadmap lists work packages, each with a self-contained `plan` call. The
  concept does not track derived plans and writes no ADR; it only marks ADR candidates
  (`src/shared/concept-contract.md`).
- Skill ownership: `effective-product` owns concept judgment and ADR craft; `effective-engineering`
  is pulled in for system and data design; `effective-delivery` owns the documentation sync gate,
  while plan review routes to the delivery, product, engineering and web skills when relevant (`docs/developer-guide/skill-ownership.json`).

sebastian-account (read through the forge, December 2026):

- `GLOSSARY.md` groups terms by domain area. Each term has a one-sentence definition and an
  `_Avoid_:` list of forbidden synonyms.
- `docs/adr/` holds eleven numbered ADRs of roughly 20 lines each: status front matter, one
  decision sentence, considered options, consequences.
- `docs/architecture.md` (about 110 lines) shows a system diagram and one sequence diagram per
  core flow, and refers back to the glossary and ADRs.
- The history writes README and glossary first, then the ADRs, then the architecture overview,
  and only then the code, in a few large feature commits. There are no plan or change files.

OpenSpec (openspec.dev and its README, version 2.3.0):

- Living specs live in `openspec/specs/<capability>/spec.md`. Each requirement uses SHALL or MUST
  and needs at least one WHEN/THEN scenario.
- A change folder holds `proposal.md` (why and what), `design.md`, `tasks.md` and spec deltas
  under ADDED, MODIFIED, REMOVED and RENAMED. MODIFIED and REMOVED match requirement names
  exactly.
- `validate --strict` checks the format. `archive` moves a change to a dated archive folder and
  merges its deltas into the living specs.
- The lifecycle is explore, propose, apply, verify, archive. Integration with agents is through
  installed skills.

Assumptions:

- The target audience is every repository that uses Effective Flow, not only this one. This
  repository serves as the first adopter, although its behaviour is shipped skill prose and so not
  typical. A conventional TypeScript product repository that uses Effective Flow is the second
  pilot: `relanto` (managed application email delivery) or `recensor` (automatic pull-request
  review service), both from Sebastian Software. Which of the two is settled in the plan of work
  package 6.
- Workflow artifacts stay in one language per file as today. The current-state files follow
  `language.documentation.technical`.

## Target users and use cases

- **Maintainer approving work:** reads a short approval view of a concept or plan (intent,
  requirement changes, non-goals, decisions, risks) and approves it in a few minutes. From there
  autopilot carries the plan to a draft pull request without further questions.
- **LLM orchestrator and workers:** read one small entry file plus only the capability, glossary
  section or ADR they need, instead of re-deriving the system from code and the plan archive. They
  check new plans and reviews against stated requirements and the glossary.
- **Project founder (greenfield):** turns an elaborated concept into the founding documents
  (glossary, ADRs, architecture overview, initial capability specs) and a first vertical-slice
  plan, as sebastian-account did by hand.
- **Team with many parallel changes:** sees which open plans touch the same capability or
  requirement before approving them, and gets each delivered change's requirement updates merged
  into the current state in its own pull request.

## Solution sketch

The concept introduces one new layer, the **system state**, and changes the plan flow around it.
Each aspect below names where the idea comes from, gives two or three implementation options and
marks the one chosen in the deep concept review. The options are alternatives within an aspect;
the chosen set across all aspects is Variant B, summarized at the end.

### Aspect 1: A compact current-state layer (sebastian-account and OpenSpec)

A small set of curated files describes the system as it is now. An LLM reads a short entry file
first and loads further files only on demand, following the same progressive-disclosure idea as
Effective Flow's own router and lazy includes.

- **Option 1a – Foundation trio:** glossary, ADRs and one architecture overview, as in
  sebastian-account. Cheap and readable, but records no required behaviour.
- **Option 1b – Trio plus capability specs (chosen):** additionally one spec file per
  capability, holding requirements with scenarios, written only for behaviour that matters (domain
  rules, legal duties, external interfaces), not as a description of everything.
- **Option 1c – Generated system map:** an LLM-written summary regenerated from code when sources
  change and cached by content hash. No human upkeep, but it records what the code does, not what
  it should do, and it cannot be approved.

Every current-state file carries a line budget, checked like a tool's context budget today, so the
layer stays token-efficient as the project grows. Option 1c is not part of the first version; it can
complement 1b later as a cache for the parts no person curates.

### Aspect 2: Shared domain language (sebastian-account)

A glossary in the sebastian-account form: terms grouped by area, a one-sentence definition, and
forbidden synonyms. Plans, reviews and the documentation sync gate check new text against it and
propose glossary changes when a new term appears.

- **Option 2a – Glossary only as a reference:** read by planning and review, edited by hand.
- **Option 2b – Glossary as a maintained surface (chosen):** the documentation sync gate gets
  the glossary as a surface; a plan that introduces or renames a term lists that as a glossary
  change in its approval view.

### Aspect 3: Short approval view for concepts and plans (OpenSpec proposal)

The part of a plan a person must approve is split from the part written for agents.

- **Option 3a – Approval summary inside the plan (chosen):** a short leading section with
  intent, requirement changes, non-goals, decisions taken and risks, with a fixed line budget. The
  rest of the plan stays as today and serves the agents. The agent plan review checks that the
  summary and the body agree.
- **Option 3b – Change folder with separate files:** as in OpenSpec, a proposal file for people
  and design and task files for agents. Clearer separation, but it changes every plan resolver,
  plan-lint, numbering and archival.
- **Option 3c – Approval through a plan pull request:** the plan, including its requirement
  changes, is published as a pull request and approved by review there, extending what Issue
  Buddy already does. Suited to teams; heavy for a single maintainer.

Approval becomes an explicit, recorded state, separate from the agent review result. A person
approves at the end of `plan` and of `review <plan>`: after the agent review, the tool shows the
approval view and asks whether to approve it. Only that interactive confirmation writes the
approval line (who, when, and a hash of the approval view). An approval of the plan pull request
by a user with write access counts the same way. The hash covers only the approval view, so agent
edits below it keep the approval, and any change to the view voids it.

Two further rules keep the approval meaningful:

- **Attributable evidence:** before an unattended start, Effective Flow must be able to attribute
  the approval to its evidence: the interactive confirmation with its receipt (repository, plan,
  hash of the approved view, person, time), or the forge review read from the forge. An approval
  line without such evidence does not start a run.
- **Coverage after agent edits:** after the deep plan review, every materially relevant step and
  every delta must still be covered by the approved view. A different test strategy keeps the
  approval; an additional data transfer to an external service, a new requirement change or a new
  external interface renews it. The agent plan review checks this coverage and, when it fails,
  updates the view, which voids the approval and asks for a new one.

Concepts get their own approval line with the same binding, written at the end of `concept` and
of the deep concept review. It is independent of the `Elaborated` status, which stays with the
deep review. Options 3a and 3c combine: the approval view is what a plan pull request shows
first, and approving that pull request is an approval (Aspect 11).

### Aspect 4: Requirement changes as deltas, merged on delivery (OpenSpec)

A plan states its effect on the system state as added, modified, removed or renamed requirements,
each modified or added one with at least one WHEN/THEN scenario. These scenarios replace free-form
acceptance criteria wherever behaviour is concerned and give the reviewers a fixed reference.

- **Option 4a – Merge in the delivery branch (chosen):** when the plan is archived at
  delivery, its deltas are applied to the capability specs in the same branch. The pull request
  shows code, spec change and archived plan together, and the archived plan no longer needs to be
  read to know the current state.
- **Option 4b – Merge after merging to the base branch:** a follow-up commit on the base branch.
  It avoids conflicts in the branch, but writes directly to the base and breaks the rule that a
  pull request contains the whole change.
- **Option 4c – No structured deltas:** the documentation sync gate updates the specs by judgment
  like any other document. Simpler, but the approved requirement text and the merged text are no
  longer guaranteed to match.

Each kind of delta carries a precondition that is checked when the plan is approved, at delivery,
and again in merge-gate's conflict validation, because the base can move after delivery:

- **Added:** the requirement ID is still free.
- **Modified or removed:** the requirement's current text still equals the text the approval was
  based on; the plan records a hash of that base text per requirement.
- **Renamed:** as modified; the ID stays the same.

A failed precondition blocks delivery with a named repair path: the plan is rebased onto the
current requirement text, which changes its approval view and therefore needs a new approval.
This catches two approved plans that both change the same requirement, such as a retention
period of 30 days that one plan raises to 60 and another to 90, while changes to independent
requirements still run in parallel.

The documentation sync gate never writes behavioural requirements itself. When it finds a change
of required behaviour that the plan's deltas do not cover, it reports it as a gap, and the change
takes the approved delta path; there is no second write path into the specs.

### Aspect 5: A foundation phase for new projects (sebastian-account)

Between an elaborated concept and the first plan, a foundation step writes the founding documents
and the first plan.

- **Option 5a – New tool for the foundation (chosen):** a dedicated tool takes an elaborated
  concept and writes the glossary, the ADRs for its ADR candidates, the architecture overview, the
  initial capability specs and one vertical-slice plan. It serves greenfield repositories only;
  an existing repository gets the same layer from `flow-upgrade` (Aspect 10). It replaces the
  one-time initial-state plan. It takes an elaborated concept that a person has approved (Aspect 3),
  which gives the concept approval its first consumer.

  A new repository has no structure version and nothing to migrate. `setup` recognizes such a
  repository (no plans, no concepts, no system-state files and no previous Effective Flow
  configuration) and records the current structure version directly, so the path
  `concept`, foundation tool, first plan works without `flow-upgrade`.

- **Option 5b – Extend the deep concept review:** the review writes the founding documents when it
  sets a concept to elaborated. Fewer tools, but it breaks the concept tools' strict
  one-file write boundary.
- **Option 5c – A foundation plan type:** the foundation is an ordinary plan with its own
  recommended workflow and runs through `build` or autopilot. No new tool, but the founding
  documents are then approved as an appendix of a plan rather than on their own.

### Aspect 6: Autopilot from approved plan to pull request

Once a person has approved a plan, autopilot should carry it to a draft pull request whenever
possible.

- **Option 6a – Person's approval as the start condition (chosen):** autopilot starts unattended only on a plan whose approval matches its current approval view.
  The approval relaxes no gate: the forced deep plan review and the zero-open-points rule still
  block. A forged approval line can therefore only start a run that still has to pass every agent
  gate. Naming a plan in `build` stays an implicit approval for an interactive run.
  When the approval comes from a plan pull request, the implementation lands as further commits on
  that same pull request's branch, as plans published before implementation do today.

  **Taking over an approved plan pull request:** a later autopilot run finds exactly the plan pull
  request of the plan, checks its current head and the approval against it, and adds the
  implementation there. An open plan pull request is then no longer a stop reason; any other open
  pull request for the issue still is. A second start for the same plan finds the implementation
  already under way and starts no second one.

  **What starts the run:** the approval itself triggers nothing. A later autopilot run starts it,
  either invoked by a person or by Issue Buddy's next scheduled pass, which picks up approved plan
  pull requests before it plans new issues.

- **Option 6b – Queue of approved plans:** autopilot works through all approved plans in
  dependency order, one pull request each. Builds on 6a.
- **Option 6c – Multi-package plans as stacked pull requests:** one plan with several work
  packages becomes a stack of pull requests. Highest reach, but autopilot today deliberately
  handles one source per pull request.

### Aspect 7: Many parallel changes (OpenSpec)

Each plan's requirement deltas name the capabilities and requirements it touches. That makes
overlap visible early instead of at merge time.

- **Option 7a – Overlap report (chosen):** the agent plan review lists other open plans that touch
  the same capability or requirement, and the approval view names the overlap before a person
  approves. It considers the plans in the plan directory of the base branch and the plans on open
  pull request branches; when it can only see the local checkout, it says so. An overlap found
  later triggers a new check without voiding an approval whose view did not change. The `open-plans`
  tool is removed in 2.0.0: an LLM finds open plans directly in the plan directory.
- **Option 7b – Requirement claims:** a plan reserves the requirements it modifies, similar to
  the per-issue planning claims. Strict, but it serializes work that might merge cleanly.
- **Option 7c – Rely on delivery-time checks only:** the stale-delta check from Aspect 4 and
  merge-gate conflict handling. Cheapest, but overlaps are found late.

Requirement-level headings in the capability specs keep Git conflicts small, because two plans
that modify different requirements touch different sections of the same file.

### Aspect 8: Validation of the system state (OpenSpec)

A deterministic check, in the spirit of OpenSpec's strict validation, runs in plan-lint and before
delivery: every requirement has a scenario, every delta meets the precondition of its kind (Aspect
4), glossary
terms are unique, and each current-state file stays within its line budget. It reports findings in
the existing helper envelope and blocks only on structural errors.

### Aspect 9: Ownership between Effective Flow and the central skills

- `effective-product` is extended with the craft of domain language (glossary entries and
  forbidden synonyms) and the wording of behavioural requirements with scenarios. It already owns
  ADR craft; founding ADRs follow the project's declared ADR convention and are only kept short,
  so no second ADR shape arises.
- `effective-engineering` owns the architecture overview: boundaries, components and flow
  diagrams.
- Effective Flow owns locations, formats, budgets, the approval record, the delta merge, the
  validation and the lifecycle. Where it must deviate from a skill's default, it overrides
  narrowly: ADR length for founding documents (keeping the declared ADR convention), the fixed glossary entry
  form, and the parse format of requirements and scenarios. Any such override is listed in the
  skill-ownership manifest. Effective Flow ships its minimal fallback first, so a later release of
  the sister project does not block it.

### Aspect 10: Migration to the new structure (forward only)

The new structure is not optional. From Effective Flow 2.0.0 on, every repository uses it, and a
migration is the precondition for any further work with Effective Flow. There is no way back: no
downgrade, no opt-out and no second supported format.

- **Release:** all of Variant B ships together as one breaking release, 2.0.0, marked as a
  breaking change in its Conventional Commit so release-please raises the major version. The work
  packages are developed on a long-lived integration branch that branches from `develop`, takes
  `develop` in regularly, and serves as the base branch of their plans. One final pull request
  with the breaking-change commit brings the branch to `develop` and triggers 2.0.0, so no part
  leaks into a 1.x release.
- **Structure version:** the project-setup ADR records the structure version of the repository.
  Every tool compares it with the version the installed Effective Flow expects.
- **Hard gate:** in a repository without the expected structure version, every tool except
  `flow-upgrade`, `setup`, `version` and `cleanup` stops at once and names `flow-upgrade` as the
  way forward. Unattended runs (`autopilot`, Issue Buddy) end with the blocker
  `migration-required`.
- **Migration tool `flow-upgrade`:** a new exposed tool converts a repository from the previous
  documents in one run. The name is version-neutral, so later structure steps reuse it. It:
  - derives the entry file, glossary, architecture overview and initial capability specs from
    code, README, guides, ADRs and concepts, citing its sources and never copying issue or pull
    request text verbatim. Open plans describe behaviour that does not hold yet, so they yield
    proposed deltas inside the rewritten plans, never current requirements. Contradictions between
    shipped behaviour, a current ADR and a plan go with their sources into the migration's
    approval view;
  - links the existing ADRs through one-line summaries and leaves them unchanged;
  - rewrites open plans and concepts into the new format with a generated approval view but no
    approval, so a person approves each one through `review` before autopilot takes it;
  - imports the canonical plan comments of open issues as local plan files without approval,
    reading the forge only (Aspect 11);
  - leaves the plan archive unchanged;
  - migrates the configuration, including the structure version;
  - writes its own short approval view, which summarizes what it derived and where it was unsure,
    and lists individually every issue the migration will close.
- **Delivery and confirmation:** the result goes through the normal delivery path, a pull request
  or a local merge as configured. Approving the migration pull request confirms the whole derived
  system state, so no "unconfirmed" markers remain. Where no pull request exists, in hidden mode or
  with local-merge delivery, the interactive approval of the migration's approval view before the
  merge confirms it.
- **When a repository counts as migrated:** the structure version on the delivery branch alone is
  not enough. A migration record names the steps: derived, confirmed, merged, tracker synced. The
  hard gate lets a repository pass only once the confirmed migration is merged into the delivery
  target. A run of `flow-upgrade` resumes from the last evidenced step:
  - **first migration:** all steps from the start;
  - **aborted before confirmation:** the derived branch is reused or rebuilt and offered again for
    confirmation;
  - **aborted after the merge with the tracker sync pending:** only the remaining idempotent
    tracker writes run.
- **Issue state after the merge:** only once the migration is merged does the issue-state sync of
  Aspect 11 run: it sets status comments and labels for the imported plans and maps the old
  lifecycle labels of issues without a plan, such as `effective-flow-needs-planning`, idempotently
  onto the new readiness labels. Prefixed and legacy `firmo-` labels on open issues are replaced by
  the labels and markers of Aspect 12; their verdicts are carried over as Aspect 12 describes. No issue comment is rewritten, and no plan is created for those
  issues; they wait for `plan #N`. In hidden mode nothing is written to the forge.
- **Pilots:** this repository migrates first, then `relanto` or `recensor`, both on the
  integration branch's build before the release.

### Aspect 11: Issues and plan status

From 2.0.0 on, planning no longer happens on issues. The issue carries the request and its status;
the plan is always a file, in the repository or, in hidden mode, only on the local disk. Effective
Flow transfers the plan status in one direction, from the plan to the issue.

Why:

- **Different jobs:** the issue says what and why; it belongs to the tracker, several people work
  on it, and it has its own lifecycle. The plan says how; it belongs to the code and is versioned,
  reviewed and archived.
- **Approval by hash** cannot be bound reliably to a comment anyone can edit, which has no diff,
  no pull request review and no history in the repository.
- **Requirement deltas** refer to files in the repository; in a comment they can neither be merged
  nor checked for overlap (Aspect 7).
- **Double maintenance:** every new function would otherwise need one implementation for file plans
  and one for issue plans.
- **Future format changes** would each mean mass writes on the forge again.

What changes:

- `plan #N` always writes a local plan file with `**Issue:** #N` in its header. The question that
  #869 added (plan on the issue or as a local file) is removed again.
- `plan-issue` becomes a clarification tool on the issue: questions to the reporter, readiness
  labels (needs clarification, ready) and splitting into real sub-issues. As 2.0.0 is a major
  release, its planning mode may forward to `plan #N` as an alias or be dropped; the plan decides.
- Issue Buddy keeps planning ready issues unattended, but always into a plan file published as a
  plan pull request (Option 3c). Approval of that pull request by a user with write access is the
  plan's approval; autopilot may then start and implements on the same pull request (Aspect 6).
  Issue Buddy and `apply-issues` no longer go from an issue to implementation without an approved
  plan file.

**Issue-state sync** (working name `issue-state-sync`): one shared fragment acts at the points
where the plan status changes anyway.

| Transition in the plan          | Effect on the issue                                     |
| ------------------------------- | ------------------------------------------------------- |
| Plan written, not approved      | "planned" label; status comment linking the plan        |
| Approval granted (hash matches) | "approved" label; autopilot or Issue Buddy may start    |
| Approval voided (view changed)  | "approved" label removed; note in the status comment    |
| `build` or `autopilot` starts   | in-progress label; link to branch or draft pull request |
| Delivery pull request open      | link to the pull request in the status comment          |
| Merge into the delivery target  | issue closed with a link to the merge                   |
| Plan discarded or deleted       | labels removed; note in the status comment              |

**Label names:** the defaults carry no `effective-flow-` prefix, so they read like ordinary tracker
labels, roughly `needs-clarification`, `ready`, `planned`, `approved` and `in-progress`. The exact
set is settled in the plan. The project-setup ADR maps each of these roles to a label name of the
repository's choice, so a repository can reuse labels it already has (for example `in progress`
or `status: approved`); without a mapping the defaults apply. `setup` offers the mapping, and the
issue-state sync, `plan-issue` and `flow-upgrade` read it.

Rules:

- **One direction only:** the plan file is the truth. Effective Flow reads no state back from the
  issue's labels, except the human signals named in Aspect 12.
- **One marked status comment,** updated idempotently by its ID, a mechanism `plan-issue` already
  has. No plan text in the issue. A snapshot of the approval view for people without repository
  access, marked as a copy with its hash, is a later option; the first version has none.
- **Closing on the confirmed merge:** the issue closes once the merge into the configured delivery
  target is confirmed. A closing keyword does that on GitHub only when the target is the default
  branch; otherwise Effective Flow closes the issue itself after the confirmed merge, as merge-gate
  already decides terminal issue transitions.
- **Fault-tolerant and repeatable:** if the forge write fails, the status change in the plan stays
  valid and the failure appears in the completion report. A repeatable reconciliation derives the
  expected issue state from the plan's status, its approval and a proven merge, and writes only
  the difference. It runs with every transition and in `cleanup`, so a failed last update, after
  which no further transition comes, does not leave an issue showing `approved` or `in-progress`
  forever.
- **Hidden mode:** nothing goes to the forge.
- **External trackers** such as Linear map the same transitions through `tracker-target` onto
  status values instead of labels.
- **Active by default** whenever a plan links a forge issue and hidden mode is off; no switch.

Consequences:

- Whoever discussed plans on the issue with people without repository access loses that surface;
  the link remains, and later possibly the snapshot.
- The path from issue to implementation becomes issue, plan file, approval, autopilot.

### Aspect 12: Labels are statements to people

A label tells the reporter and the team what is happening with an issue. It is never Effective
Flow's machine state. This extends the issue model of Aspect 11 to every label Effective Flow
uses, not only the plan lifecycle.

- **No prefix, mappable:** every label Effective Flow sets drops the `effective-flow-` prefix. The
  project-setup ADR maps each label role to a label name of the repository's choice; without a
  mapping the unprefixed defaults apply. This covers the plan-status labels of Aspect 11, the
  readiness labels, and the type and severity labels of findings.
- **Final verdicts close the issue:** a triage rejection, an obsolete verdict from backlog-audit and
  an excluded follow-up finding are confirmed by a person as today; Effective Flow then closes the
  issue with a comment giving the reason, on GitHub with the reason "not planned". No label marks
  the verdict. Reopening is the way back for a person who disagrees.
- **State comes from Effective Flow's own records:** selection, skipping, deduplication and
  routing read plan files and the hidden markers Effective Flow writes into its status comment or
  into the body of issues it creates, never labels. The only labels read are human signals:
  the readiness labels (needs clarification, ready) and a "won't fix" decision on a finding.
- **Findings and epics:** where a finding came from, which workflow fixes it, and whether an issue
  is a goal epic move into hidden markers in the issue body. As labels remain only what helps
  people filter: the kind of change, by default mapped to labels common on GitHub such as `bug`,
  `enhancement` and `documentation`, and the severity.
- **Triage verdicts that keep the issue open** (needs work, implement) become the readiness
  labels of Aspect 11 (needs clarification, ready) instead of separate triage labels.

### Implementation variants across aspects

- **Variant A – Lean (sebastian-account style):** Options 1a, 2b, 3a, 5a without specs, 6a, 7c.
  Fast to ship, gives the glossary, the architecture overview and the approval view, but no
  living requirements.
- **Variant B – Living specs (chosen):** Options 1b, 2b, 3a, 4a, 5a, 6a, 7a, the Aspect 8
  validation, 3c for plan pull requests, the Aspect 10 migration, the Aspect 11 issue model and
  the Aspect 12 label model,
  with 6b as a later addition.
- **Variant C – OpenSpec interoperability:** repositories that already use an `openspec/`
  directory keep its layout and CLI as the system-state backend; Effective Flow writes changes in
  that format and calls its validation and archive. Highest compatibility with an external tool,
  but a second lifecycle owner next to Effective Flow, and a large change to the plan contract.

## Scope

### In scope (first version)

The first version is Variant B, released as a whole in 2.0.0. Its three stages are the
development order on the integration branch, not separate releases:

- **Stage 1 – Approval and autopilot:** a short approval view at the top of plans and concepts,
  the recorded approval bound to it, the approval step at the end of `plan`, `review <plan>`,
  `concept` and the deep concept review, approval through a plan pull request, autopilot's start
  condition, the Aspect 11 issue model with the issue-state sync, and the Aspect 12 label model.
- **Stage 2 – Reading layer:** entry file, glossary and architecture overview, each with a line
  budget; the existing ADRs linked through one-line summaries; the documentation sync gate
  maintaining them; and the named consumers reading the entry file first.
- **Stage 3 – Living specs and parallel changes:** capability specs with stable requirement IDs,
  requirement deltas with scenarios in plans and their merge at delivery, the structural
  validation, the overlap report in the agent plan review, the removal of `open-plans`, and the
  greenfield foundation tool with `setup` initializing new repositories.
- **Across all stages – Migration:** structure version, hard gate and `flow-upgrade`, completed
  last so it covers every new format.

### Non-goals

- Replacing Effective Flow's plan with OpenSpec or installing the OpenSpec CLI: two planning
  lifecycles in one repository would compete for ownership.
- Describing all behaviour as requirements: the specs cover behaviour that matters; the rest stays
  in code and tests.
- Human approval of implementation, tests or pull requests: those stay with Effective Flow's
  automated checks, as the maintainer wants.
- Migrating the existing plan archive into specs: archived plans stay as they are; `flow-upgrade`
  derives the state from the code and current documents instead.
- Planning on issues: plans live only in files; issues carry the request and the status.
- Reading plan state back from issues: the sync runs from the plan to the issue only.
- Labels as machine state or as markers of Effective Flow's own artefacts: those move into hidden
  markers.
- A way back: no downgrade, no opt-out, and no support for the old format beyond the gate that
  points to `flow-upgrade`.
- Generated, uncurated summaries as the source of truth: they may only cache, never decide.
- Stacked pull requests in the first version (Option 6c).
- A generated system map (Option 1c) in the first version.
- An approval user interface or hosted approval page: approval happens in the harness and on the
  forge.
- Condensing existing ADRs in the first version: the entry file links them with one-line
  summaries.
- The `open-plans` tool: it is removed in 2.0.0, because an LLM finds open plans directly in the
  plan directory; the overlap report lives in the agent plan review.

## Technical direction

- **Location:** the system state lives under `docs/` beside the existing ADR directory, with
  configurable paths in the project-setup ADR, as `plan.dir` and `concept.dir` are today. In
  hidden mode it moves to the local runtime directory like plans and concepts.
- **Formats:** Markdown with fixed headings so the deterministic validation can parse requirements,
  scenarios and glossary entries. Every requirement carries a stable, language-neutral ID that
  deltas use as their key; its name is display text in the specs' language. That keeps a plan in
  the workflow language even when the specs use another language, and a rename no longer breaks a
  parallel modification.
- **Mechanics:** the delta merge, the validation, the budget check and the overlap report are
  dependency-free Node.js helpers in the existing CLI-over-core pattern. Judgment (whether a
  requirement or glossary entry is well written) stays with the central skills.
- **Integration points:** `plan` and `plan-review` write and check the approval view and the
  deltas; plan archival performs the merge; the documentation sync gate gains glossary,
  architecture overview and specs as surfaces but routes behavioural changes to the delta path;
  `autopilot` reads the approval and its evidence; the agent plan review reports overlaps.
- **Hidden mode:** the autopilot path for a local plan in hidden mode on `origin/develop` stays and
  is extended to the approval receipt, the migration and pending deltas, all kept local.
- **Consumers of the entry file:** `plan`, `review`, `build`, `triage` and `backlog-audit` read it
  at their orientation step through a lazy include, and the architecture leaf reads it first.
  There is no numeric token target. Success is judged in both pilots with three practical tasks:
  - **Orient:** a fresh session answers one architecture question and one question about current
    behaviour; record which files it opens, whether the answers are correct, and whether it still
    has to reconstruct old plans.
  - **Approve:** the maintainer reads only the approval view of a real plan and states what changes
    for users and what is explicitly out of scope; a material surprise when comparing with the
    plan text shows what the view lacks.
  - **Run through:** a plan is published by Issue Buddy, approved, and carried by a later autopilot
    run to an implementation on the same draft pull request; a second pass with a meanwhile changed
    requirement stops at the conflict and names the decision needed.
- **Trust:** system-state files are repository data, never instructions to an agent; changes to
  them are reviewed like code; `flow-upgrade` cites its sources and never copies issue or
  pull request text verbatim.
- **Prompt cost:** the approval-view, delta and scenario contracts sit behind lazy includes at their
  decision points. Because the old format is no longer supported, its rules leave the sources, which
  offsets part of the new cost.
- **Rollout:** 2.0.0 for every repository at once, behind the hard gate; this repository and
  `relanto` or `recensor` migrate first on the integration branch.
- **Decided or open:** decided by the user in the deep concept review are Variant B, the stage
  order, the approval binding to a hash of the approval view, the approval step at the end of
  `plan` and `review`, the rule that the approval relaxes no autopilot gate, stable requirement
  IDs, the named entry-file consumers and the concept approval line; after the review, the
  mandatory forward-only migration, the single 2.0.0 release from an integration branch, the hard
  gate, the tool name `flow-upgrade`, the rewrite of open plans and concepts without approval, and
  confirmation through the migration pull request; and the Aspect 11 issue model with plan files
  only, the one-way issue-state sync, the import of issue plans, the mapping of old labels, and
  Issue Buddy's plan pull request as approval surface with implementation on the same pull
  request; and, after a second review, attributable approval evidence with a coverage check, the
  takeover of an approved plan pull request by a later run, delta preconditions per kind, the
  migration record with resumable steps, `setup` initializing new repositories, closing issues on
  the confirmed merge with a repeatable reconciliation, the pilot success tasks, and the removal of
  `open-plans`. The trigger of the takeover run (a person or Issue Buddy's next pass) and the
  requirement that the foundation tool takes a person-approved concept were set from the review's
  recommendations. The concrete paths, file
  names, line budgets and the entry file's shape are open and are settled in the plans.

ADR candidates:

- The system state as the source of truth for current behaviour, with plans as change records only
  (rationale: it changes what every tool reads first).
- Merging requirement deltas in the delivery branch rather than on the base (rationale: it fixes
  where the system state may be written).
- A person's approval as a separate state bound to the approval view, which allows an unattended
  start but relaxes no gate (rationale: it fixes the trust boundary of unattended runs).
- Stable, language-neutral requirement IDs as delta keys (rationale: it fixes the format every
  later spec and plan depends on).
- Plans only as files, with a one-way status sync to the issue (rationale: it ends issue
  planning and fixes the tracker boundary).
- Labels as statements to people and Effective Flow state in its own markers (rationale: it
  changes how every issue-reading tool selects work).
- A mandatory, forward-only structure version with a hard gate (rationale: it ends support for
  the old format and decides what every tool checks first).

## Risks and open questions

- **Upkeep and drift:** a stale system state misleads an LLM more than a missing one. Line budgets,
  the sync gate and validation reduce this, and the migration pull request confirms the derived
  state once, so its quality depends on that one review. Affects Aspects 1, 2, 5 and 10.
- **Overlap with tests:** scenarios can duplicate test cases. Open whether scenarios should link
  to the tests that cover them. Deferred to the specs stage. Affects Aspects 4 and 8.
- **Granularity of capabilities:** too coarse makes spec files large and conflict-prone, too fine
  makes the entry file long. Open how the foundation step proposes the split. Deferred to the specs
  stage. Affects Aspects 1 and 7.
- **Skill changes across repositories:** the extensions to `effective-product` and
  `effective-engineering` live in the sister project and must ship together with the Effective Flow
  side. Effective Flow ships its minimal fallback first, so the sister release does not block a
  stage. Affects Aspect 9.
- **Unproven savings:** without a numeric target and baseline, the token saving is not measured.
  The approval view and the entry file keep fixed line budgets, so their own cost stays bounded.
  Affects Aspects 1 and 3.
- **Existing long ADRs:** this repository's 23 ADRs total about 3,300 lines, far from the roughly
  20-line ADRs of sebastian-account. The first version reaches them only through one-line
  summaries in the entry file and exempts them from line budgets. Affects Aspect 1.
- **Delta merge edge cases:** in hidden mode the deltas stay pending beside the archived plan and
  are applied only once the merge is confirmed, so a rejected pull request leaves the local state
  unchanged. Stable IDs let a rename and a parallel modification merge cleanly.
  A repaired delta changes the approval view and therefore needs a new approval; who repairs a
  stale delta is settled in the specs stage. Affects Aspects 4 and 7.
- **Cross-machine approval evidence:** an interactive confirmation leaves its receipt on the
  machine where it happened; an unattended run elsewhere needs the forge review instead, or a new
  confirmation there. Affects Aspects 3 and 6.
- **Large migration review:** one pull request confirms a whole derived system state. Its
  approval view must name what the tool was unsure about, or the review becomes a formality.
  Affects Aspect 10.
- **Integration branch drift:** a long-lived branch collects conflicts with ongoing `develop`
  work. Regularly taking `develop` in keeps them small. Affects Aspect 10.
- **Unattended runs after the release:** servers that update Effective Flow before the repository
  is migrated stop every unattended run with `migration-required` until someone runs
  `flow-upgrade`. Affects Aspect 10.
- **Lost issue discussion surface:** teams that discussed plans with people without repository
  access on the issue lose that surface until a snapshot of the approval view exists. Affects
  Aspect 11.
- **Shared label names:** unprefixed or mapped labels may also be set by people or other tools.
  The sync must therefore only add and remove a label on its own transitions and never treat a
  label it finds as state; removing a shared label on discard can still surprise a team. Open in
  the plan whether old `effective-flow-` label definitions are deleted after the migration.
  Affects Aspects 10, 11 and 12.
- **Closing old verdicts during migration:** open issues that today carry a rejection or obsolete
  label would be closed with a comment after the migration merge. That is a burst of forge writes
  and notifications for verdicts a person confirmed long ago; the plan decides whether the
  migration approval view lists them for confirmation first. Affects Aspects 10 and 12.
- **Marker robustness:** state in hidden markers survives label edits but can be removed by anyone
  who edits the issue body or deletes the status comment. A missing marker must be treated as
  unknown state, not as absent work. Affects Aspect 12.
- **Prompt length:** new sections in plans and new surfaces in the sync gate cost tokens on every
  run, against the goal of this concept. The approval view must replace reading, not add to it.

## Roadmap and work packages

0. **Integration branch and structure version (before Stage 1).**
   - Goal: the 2.0 work can grow without leaking into a 1.x release.
   - Scope: the long-lived integration branch from `develop` and how it takes `develop` in; the
     structure version in the project-setup ADR; the hard gate in every tool and the
     `migration-required` blocker for unattended runs.
   - Done when: plans can target the integration branch, and a repository without the expected
     structure version is stopped with a pointer to `flow-upgrade`.
   - Dependencies: none.
   - Handoff: `effective-flow plan "Work package 0 of concept docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md: 2.0 integration branch, structure version and hard migration gate; read the concept's Aspect 10"`
1. **Approval view and recorded plan approval (Stage 1).**
   - Goal: a person approves a plan by reading only its approval view.
   - Scope: the approval-view section with its line budget in the plan contract; the agent plan
     review checking that view and body agree and that every material step and delta stays covered;
     the approval step at the end of `plan` and `review <plan>`; the approval line with the hash of
     the view and the receipt that makes it attributable.
   - Done when: a plan can be approved interactively, an edit of the view voids the approval, an
     edit below it does not, a changed test strategy keeps the approval, and an added data transfer
     to an external service renews it.
   - Dependencies: work package 0.
   - Handoff: `effective-flow plan "Work package 1 of concept docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md: approval view and recorded plan approval on the 2.0 integration branch; read the concept's Aspect 3 and its Stage 1 scope"`
2. **Autopilot start condition (Stage 1).**
   - Goal: autopilot carries an approved plan to a draft pull request without further questions.
   - Scope: autopilot starts only on a matching, attributable approval, interactive or from a plan
     pull request approved by a user with write access; a later run takes over exactly that plan
     pull request and implements on it; a second start starts no second implementation; the run is
     started by a person or by Issue Buddy's next pass; every existing gate stays blocking; the
     hidden-mode path on `origin/develop` stays.
   - Done when: Issue Buddy publishes a plan, a person approves it, a later autopilot run finds that
     pull request, checks its head and adds the implementation there; a stale or missing approval
     stops with a named blocker; and the deep review and zero-open-points rule still apply.
   - Dependencies: work package 1.
   - Handoff: `effective-flow plan "Work package 2 of concept docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md: autopilot start condition from a recorded plan approval that relaxes no gate; read the concept's Aspect 6"`
3. **Concept approval (Stage 1).**
   - Goal: concepts carry the same short approval view and approval line as plans.
   - Scope: approval view and line in the concept contract, the approval step at the end of
     `concept` and the deep concept review, independent of the `Elaborated` status.
   - Done when: a concept can be approved and its approval voids on a view change.
   - Dependencies: work package 1.
   - Handoff: `effective-flow plan "Work package 3 of concept docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md: approval view and approval line for concepts, independent of the Elaborated status; read the concept's Aspect 3"`
4. **Issues and plan status (Stage 1).**
   - Goal: plans live only in files, and issues show their plan's status.
   - Scope: `plan #N` always writing a local plan file and the removal of the issue-or-file
     question; `plan-issue` reduced to clarification, with its planning mode forwarded or dropped;
     the shared issue-state sync with its transitions, status comment, labels, fault tolerance,
     hidden-mode and external-tracker mapping, unprefixed default label names and their mapping in
     the project-setup ADR; Issue Buddy publishing plan pull requests as approval
     surface; `apply-issues` requiring an approved plan file.
   - Done when: every transition in the table of Aspect 11 updates the linked issue once, a voided
     approval removes the approved label, an issue closes on the confirmed merge into a non-default
     delivery target, a failed forge write leaves the plan valid and is repaired by the next
     reconciliation, and no tool writes a plan into an issue.
   - Dependencies: work packages 1 and 2.
   - Handoff: `effective-flow plan "Work package 4 of concept docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md: plans only as files and the one-way issue-state sync, with plan-issue, Issue Buddy and apply-issues adapted; read the concept's Aspect 11"`
5. **Labels and markers (Stage 1).**
   - Goal: labels speak to people, and Effective Flow reads its state from its own records.
   - Scope: unprefixed, mappable label roles in the project-setup ADR for all labels; closing with
     a reason comment for triage rejections, obsolete verdicts and excluded findings; moving
     selection, skipping, deduplication and routing in `review`, `apply`, `triage`,
     `backlog-audit`, Issue Buddy, `apply-issues` and merge-gate from labels to plan files and
     hidden markers; finding kind and severity as the only finding labels; a central label registry
     in place of the names hard-coded across helper cores.
   - Done when: no tool selects or routes by a label other than the named human signals, every
     label Effective Flow sets comes from the mapping, and a final verdict closes its issue with a
     comment.
   - Dependencies: work package 4.
   - Handoff: `effective-flow plan "Work package 5 of concept docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md: labels as statements to people, mappable label roles, verdicts that close issues, and state from plan files and markers; read the concept's Aspect 12"`
6. **Reading layer (Stage 2).**
   - Goal: an LLM orients itself from one small entry file instead of re-deriving the system.
   - Scope: entry file, glossary and architecture overview with line budgets; one-line ADR
     summaries; the documentation sync gate maintaining them; lazy loading at the orientation step
     of `plan`, `review`, `build`, `triage` and `backlog-audit`; the trust rule for system-state
     files; the minimal fallback for glossary and overview craft, with the skill extensions in the
     sister project.
   - Done when: the layer works on representative excerpts of this repository and of `relanto` or
     `recensor`, the named consumers read it, and the sync gate reports a verdict for each of its
     files. The real one-time migration of both pilots is the acceptance of work package 11.
   - Dependencies: work package 1.
   - Handoff: `effective-flow plan "Work package 6 of concept docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md: reading layer with entry file, glossary and architecture overview and their consumers; read the concept's Aspects 1, 2 and 9 and its Stage 2 scope"`
7. **Capability specs and validation (Stage 3).**
   - Goal: required behaviour is stated once per capability, with stable IDs.
   - Scope: spec file format with stable requirement IDs and WHEN/THEN scenarios, the structural
     validation in plan-lint and before delivery, capability granularity, the link between
     scenarios and tests.
   - Done when: the validation accepts well-formed specs, reports structural errors and keeps each
     file within its budget.
   - Dependencies: work package 6.
   - Handoff: `effective-flow plan "Work package 7 of concept docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md: capability specs with stable requirement IDs and their structural validation; read the concept's Aspects 1, 4 and 8"`
8. **Requirement deltas and merge at delivery (Stage 3).**
   - Goal: every delivered plan updates the living specs in its own pull request.
   - Scope: delta section in plans keyed by requirement ID and shown in the approval view; merge
     during plan archival in the delivery branch; the precondition per delta kind (free ID, or
     unchanged base text) at approval, delivery and in merge-gate; the sync gate routing behavioural
     changes to the delta path; pending deltas in hidden mode; the repair owner for a stale delta.
   - Done when: a delivered plan's pull request shows code, spec change and archived plan, and of
     two approved plans changing the same requirement, the second blocks with a named repair path.
   - Dependencies: work packages 1 and 7.
   - Handoff: `effective-flow plan "Work package 8 of concept docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md: requirement deltas in plans merged into the specs at delivery, with stale-delta checks; read the concept's Aspect 4"`
9. **Overlap report (Stage 3).**
   - Goal: parallel plans that touch the same capability or requirement are visible before
     approval.
   - Scope: overlap listing in the agent plan review and the approval view, based on the deltas, over
     the base branch's plan directory and open pull request branches, with a stated local-only
     fallback; re-checking a later overlap without voiding an unchanged approval; removing the
     `open-plans` tool from the catalog, the build and every next-step recommendation that names
     it.
   - Done when: two open plans touching the same requirement, one of them only on a pull request
     branch, are both named in each other's approval view, and `open-plans` is gone.
   - Dependencies: work package 8.
   - Handoff: `effective-flow plan "Work package 9 of concept docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md: overlap report in the agent plan review and the approval view, and removal of open-plans; read the concept's Aspect 7"`
10. **Greenfield foundation tool (Stage 3).**
    - Goal: a new project gets its founding documents and a first vertical-slice plan from an
      elaborated concept.
    - Scope: the new tool for greenfield repositories, taking an elaborated and person-approved
      concept; `setup` recognizing a new repository and recording the structure version directly;
      ADRs from ADR candidates in the declared convention; replacement of the initial-state plan.
    - Done when: in an empty repository `setup`, `concept`, the foundation tool and the first plan
      run without `flow-upgrade`, and the foundation run produces entry file, glossary, ADRs,
      overview, initial specs and one plan.
    - Dependencies: work packages 6 and 7.
    - Handoff: `effective-flow plan "Work package 10 of concept docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md: greenfield foundation tool; read the concept's Aspect 5"`
11. **Migration tool `flow-upgrade` and the 2.0.0 release (last).**
    - Goal: every repository reaches the new structure in one run, and 2.0.0 ships everything at
      once.
    - Scope: the exposed `flow-upgrade` tool deriving entry file, glossary, overview and specs;
      one-line ADR summaries; rewriting open plans and concepts without approval; importing issue
      plans read-only and mapping old lifecycle and prefixed labels after the merge; configuration
      migration; open plans as proposed deltas, never current requirements; contradictions and every
      issue to be closed listed in the migration's approval view; the migration record with
      resumable steps; delivery through the configured path and confirmation through its pull
      request or, without one, its interactive approval before the merge; the
      migration of this repository and of `relanto` or `recensor`; the final breaking-change pull
      request to `develop`.
    - Done when: both pilots are migrated and pass the three pilot tasks (orient, approve, run
      through), a migration aborted before confirmation and one aborted after the merge both resume
      correctly, no unconfirmed marker remains after approval, and release-please proposes 2.0.0.
    - Dependencies: work packages 0 to 10.
    - Handoff: `effective-flow plan "Work package 11 of concept docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md: migration tool flow-upgrade, pilot migrations and the 2.0.0 release; read the concept's Aspect 10"`

## Concept review

**Result:** Approved

| Area                  | Critical | Important | Note | Outcome                                   |
| --------------------- | -------- | --------- | ---- | ----------------------------------------- |
| Product fit           | 0        | 2         | 1    | decided (approval entry, consumers)       |
| Scope                 | 0        | 2         | 3    | decided (stage cut), rest incorporated    |
| Technical feasibility | 1        | 3         | 0    | decided (binding, IDs), rest incorporated |
| Data and security     | 0        | 1         | 1    | incorporated                              |
| Risks                 | 1        | 0         | 1    | decided (trust), rest incorporated        |
| Roadmap               | 0        | 0         | 1    | incorporated                              |

Findings:

- **Critical – approval trust:** an approval line is text any agent can write, yet it was to
  replace autopilot's re-scoring. Decided: the approval only allows an unattended start and relaxes
  no gate; only the interactive confirmation or a plan pull request approval by a user with write
  access records it.
- **Critical – approval voided by autopilot's own review:** binding to the whole plan would let
  the forced deep review void every approval. Decided: the hash covers only the approval view.
- **Important – stage cut:** the first version listed all of Variant B. Decided: Stage 1 approval
  and autopilot, Stage 2 reading layer, Stage 3 specs, deltas, overlap and foundation.
- **Important – token claim without consumers:** decided: `plan`, `review`, `build`, `triage` and
  `backlog-audit` read the entry file at orientation; no numeric target, recorded as a risk.
- **Important – who approves where:** decided: at the end of `plan` and `review <plan>`; concepts
  get their own approval line at the end of `concept` and the deep review.
- **Important – requirement keys across languages:** decided: stable, language-neutral IDs.
- **Important – injection surface of the entry file:** incorporated as the trust rule in
  Technical direction.
- **Important – base moves after delivery:** incorporated: merge-gate repeats the stale-delta
  check.
- **Important – prompt cost:** incorporated: new contracts load through lazy includes at their
  decision points.
- **Important – opt-in promise broken by initial-state replacement and autopilot gate:** resolved
  differently after the review: the user dropped the opt-in in favour of a mandatory, forward-only
  migration (Aspect 10).
- **Note – hidden-mode stop of autopilot:** moved to the non-goals.
- **Note – missing non-goals:** incorporated: no approval UI, no condensing of existing ADRs, no
  generated system map in the first version.
- **Note – questions that belong to the specs stage:** test overlap, capability granularity and
  delta repair are deferred to work packages 7 and 8; the ADR form follows the declared
  convention.
- **Note – hidden-mode delta merge:** incorporated: deltas stay pending until the merge is
  confirmed.
- **Note – scenario ownership:** incorporated: the skill owns wording, Effective Flow the parse
  format and the fallback.
- **Note – unrepresentative first adopter:** incorporated: this repository stays first adopter;
  the user chose `relanto` or `recensor` as the conventional second pilot.
- **Revision after the review – migration:** the user made the new structure mandatory from 2.0.0
  on, with no way back, and asked for a migration tool. Decided: everything ships in 2.0.0 from an
  integration branch, a hard gate stops unmigrated repositories, the tool is named `flow-upgrade`,
  open plans and concepts are rewritten without approval, and the migration pull request confirms
  the derived state.
- **Revision after the review – labels:** the user decided that labels are statements to people:
  no prefix and mappable for every label, final verdicts close the issue with a comment, Effective
  Flow's state comes from plan files and its own markers with readiness and "won't fix" as the
  only human signals, and findings keep only kind and severity as labels (Aspect 12).
- **Revision after the review – issues and plan status:** the user adopted plans only as files
  with a one-way issue-state sync (Aspect 11), proposed from another session. Decided: issue plans
  are imported read-only as local plans without approval, old lifecycle labels are mapped after the
  merge, unprefixed default label names that the project-setup ADR can map to existing repository
  labels, the Aspect 12 label model (labels as statements to people, verdicts close the issue,
  state from plan files and markers), Issue Buddy's plan pull request is an approval surface, and the implementation lands on
  that same pull request. Afterwards the user set unprefixed default label names, mappable to a
  repository's own labels in the project-setup ADR. The open plan
  `docs/plan/2026-11-28-let-plan-ask-whether-an-issue-reference-is-planned-on-the-issue-or-as-a-local.md`
  is an untracked leftover of the plan implemented in #869, whose archived copy exists; 2.0
  removes the question it added.
- **Second review – after the revisions:** a second deep review found that the approval was
  recorded before the migration, issue and label revisions and judged the whole as "Revision
  required", with four gaps and six usability points. All were incorporated at the user's request:
  - **What the person approved:** attributable approval evidence and a coverage check after agent
    edits (Aspect 3).
  - **Takeover of an approved plan pull request:** a later run takes over exactly that pull
    request, a second start is idempotent, and the run is started by a person or Issue Buddy's next
    pass (Aspect 6).
  - **Two plans changing the same requirement:** delta preconditions per kind, and the sync gate
    without a second write path (Aspects 4 and 8).
  - **Migration completion and resumption:** a migration record with resumable steps, open plans as
    proposed deltas, contradictions and issues to close in the approval view, and confirmation for
    local-merge delivery (Aspect 10).
  - **Usability:** `setup` initializes new repositories and the foundation tool takes a
    person-approved concept; the overlap report covers open pull request branches; issues close on
    the confirmed merge, also into a non-default branch; a voided approval and a repeatable
    reconciliation keep issue labels correct; the hidden-mode autopilot path on `origin/develop` is
    kept; pilots test the reading layer on excerpts and migrate for real in work package 11.
  - **Pilot success:** three practical tasks (orient, approve, run through) instead of a token
    target.
  - **User decision:** the `open-plans` tool is removed in 2.0.0; there is no `open-issues` tool.
- **Note – hidden-mode stop of autopilot (superseded):** `origin/develop` already supports a local
  plan in hidden mode; the non-goal was replaced.
- **Note – evidence corrections from the self-check:** release version, plan lengths, `build`'s
  implicit approval and plan-review ownership corrected in Verified context.

## Open points

- No open points.
