# Living system state and lightweight approval

**Concept status:** Elaborated
**Source:** effective-flow concept

## Approval view

- **Outcome.** Maintain a short entry file, glossary and architecture overview so people and
  agents can find the current system state. Keep capability specs for selected domain rules,
  legal duties and external interfaces. Code and its approved spec changes land together.
- **Human approval.** Approve the intent in a short view. The evidence binds that view and
  the exact requirement changes, including scenarios. An authenticated confirmation in a
  plan PR also works for a solo maintainer running autopilot on another machine.
- **Unattended implementation.** A verified approval permits a deliberately authorized run to
  carry the plan to a draft PR. Existing checks stay in force. A material change of intent
  requires fresh approval even if discovered during implementation or PR iteration.
- **Parallel work.** Published plans are visible across checkouts. Local drafts stay local.
  The plan review reports visible overlaps. Each affected delivery verifies its deltas
  against the current delivery target even when Git can merge the changes cleanly.
- **Issues.** Plans live in files. Issues link to published plans and mirror their progress.
  Human-facing labels have configurable names without a prefix. A final verdict closes the
  issue with a reason. The standalone `open-plans` tool goes away.
- **First project.** Foundation turns an elaborated, human-approved concept into project
  documents and a first plan. Proposed behavior becomes current when it is delivered.
- **Upgrade.** All changes ship in 2.0. Existing projects migrate forward once using
  `flow-upgrade`. The initial specs contain only evidenced or explicitly confirmed
  commitments. Normal repositories activate on confirmed merge. Hidden repositories
  activate on durable local confirmation and installation.
- **Acceptance.** Effective Flow and either relanto or recensor exercise orientation before and
  after migration, approval from the short view, and unattended delivery to the same draft PR.
- **Scope.** Implementation approval remains with the technical checks and any existing forge
  policy. OpenSpec compatibility, a hosted approval UI and stacked PRs are outside 2.0.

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

Approval is a recorded human decision independent of the agent review result. At the end of
`plan` and `review <plan>`, the tool shows the approval view and offers interactive confirmation.
The view lists each normative delta by ID and summarizes its effect in one line. The approval digest
covers the view and the full canonical delta payload, including scenarios and preconditions.
Implementation details and technical review notes can evolve while the approved intent holds.
If the material changes cannot be represented within the view's budget, the approval step stops
until the plan is narrowed or split. The full delta remains available for inspection.

- **Evidence and identity.** Before unattended execution, verify repository identity, plan identity
  and digest against a trusted interactive receipt or an authenticated event on the plan PR. A
  native approving review must identify the reviewed commit. A maintainer can also explicitly
  confirm on their own plan PR through a dedicated approval comment that identifies the digest
  and published commit. The runner reads the event from the forge, verifies current write access
  and checks that the referenced content was published in that PR. Ordinary discussion, agent
  text and the displayed approval line are informational. Edited, deleted or withdrawn evidence
  cannot authorize a new start. Interactive receipts are local to the confirming machine.
- **Coverage through delivery.** Deep plan review checks that the approved material covers every
  material step and delta. The same boundary applies during implementation, review and iteration.
  A changed test strategy can proceed. A new external interface, data transfer or behavioral
  change beyond the approved intent stops before implementation and needs fresh approval.
  Validate scope again before delivery, including when a later commit updates the same PR.
- **Separate forge policy.** Intent approval authorizes work on the plan. Required native reviews
  for merging the implementation still follow the repository's forge policy, including dismissal
  of stale reviews after a push.

Concepts use the same short view and attributable confirmation at the end of `concept` or
deep concept review. The digest covers their approval view. Foundation verifies that the approved
view still covers the founding documents it is about to write. `Elaborated` remains the agent's
assessment of the concept.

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

Each kind of delta carries a precondition. Check it at approval, against the target base at
delivery, and against the actual target base immediately before merge, including when Git reports
a clean merge. If the base changes after that check, validate again before accepting the merge:

- **Added:** the requirement ID is still free.
- **Modified or removed:** the requirement's current text still equals the text the approval was
  based on; the plan records a hash of that base text per requirement.
- **Renamed:** as modified, with the display name included in the base text. The ID stays the same.
  A concurrent change of the same requirement needs reconciliation and renewed approval in 2.0.

A failed precondition blocks delivery with a named repair path: the plan is rebased onto the
current requirement text, which changes its approval view and therefore needs a new approval.
This catches two approved plans that both change the same requirement, such as a retention
period of 30 days that one plan raises to 60 and another to 90, while changes to independent
requirements still run in parallel.

Every delivery that changes specified behavior must contain the complete approved delta result.
A failed archive or delta application blocks that delivery. The same check applies after
`iterate` and in workflows that normally carry no plan. When documentation sync or review finds an
uncovered change, that change needs an approved file plan and delta before delivery. This is the
single write path for normative spec changes after initialization. For hidden plans, keep the
validated delta with its delivery evidence locally. Apply it only on a confirmed merge and
revalidate it against the delivered base. Reconcile a stale pending delta before advancing the
local current state.

### Aspect 5: A foundation phase for new projects (sebastian-account)

Between an elaborated concept and the first plan, a foundation step writes the founding documents
and the first plan.

- **Option 5a – New tool for the foundation (chosen):** a dedicated tool takes an elaborated
  concept and writes the glossary, the ADRs for its ADR candidates, the architecture overview, the
  initial capability specs and one vertical-slice plan. It serves greenfield repositories only;
  an existing repository gets the same layer from `flow-upgrade` (Aspect 10). It replaces the
  one-time initial-state plan. It takes an elaborated concept that a person has approved (Aspect 3),
  which gives the concept approval its first consumer.

  `setup` initializes the current structure directly for an explicitly selected new project with
  no existing product behavior and no prior Effective Flow structure. An existing product that
  installs Effective Flow for the first time uses `flow-upgrade`. When setup cannot establish
  which case applies, it asks. Foundation writes the entry file, glossary, ADRs and overview.
  Proposed requirements stay in the first plan as deltas. The entry file identifies the project
  as pre-implementation until delivery establishes its initial current behavior.

- **Option 5b – Extend the deep concept review:** the review writes the founding documents when it
  sets a concept to elaborated. Fewer tools, but it breaks the concept tools' strict
  one-file write boundary.
- **Option 5c – A foundation plan type:** the foundation is an ordinary plan with its own
  recommended workflow and runs through `build` or autopilot. No new tool, but the founding
  documents are then approved as an appendix of a plan rather than on their own.

### Aspect 6: Autopilot from approved plan to pull request

Once a person has approved a plan, autopilot should carry it to a draft pull request whenever
possible.

- **Option 6a – Person's approval as the start condition (chosen).** Autopilot starts only with
  attributable approval for the plan's current intent. Every existing gate stays in force,
  including deep plan review and zero open points. Naming a plan in an interactive `build`
  continues to authorize its stated intent, with the same boundary for material changes.

  A later autopilot run can take over the exact approved plan PR. Reuse the continuation checks
  for repository, draft state, target base and fetched diff. Verify the approval against the
  published plan and check the current head before updating its branch. Other open PRs covering
  that issue still block. Concurrent starts for the same plan and PR yield one implementation.

  A person can invoke autopilot after approval. An Issue Buddy schedule can start it only in an
  explicitly authorized execution mode for that repository. Dry-run stays read-only. Private
  repositories require explicit authority for unattended publication and implementation in the
  scheduled scope. Approval of a plan and authority to run that automation are separate.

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
  approves. Show the overlap alongside the approval view as a live review note outside its
  digest. If it changes the proposed intent, update the bound view before asking for approval.
  Shared visibility starts at publication. The check considers plans on the target
  branch and open plan PRs, and can include drafts visible in the current checkout. It names
  its search scope, including a local-only fallback. Unpublished plans in other checkouts have
  no shared visibility. A later overlap prompts a fresh check. Approval is renewed if the
  approved intent or a delta precondition changes. The `open-plans` tool is removed in 2.0.0.
  An LLM can find local plans directly in the plan directory.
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
- **Structure version and gate.** The project-setup ADR records the expected structure version.
  Normal workflows require evidence of activation. Before activation, only `flow-upgrade`,
  `setup`, `version` and `cleanup` are available. An unattended run reports `migration-required`.
  Develop the gate with the integration branch's test fixtures. Activate it for ordinary work
  when the complete migration path is available in 2.0.
- **Derivation.** `flow-upgrade` drafts the entry file, glossary and architecture overview from
  existing code and documents and cites its sources. Seed specs only with documented commitments
  that still apply or with individual requirements explicitly confirmed during migration.
  Observed code behavior, draft concepts and open plans can suggest candidates. Keep unconfirmed
  candidates outside the current specs. Empty specs are a valid starting point. Record
  discrepancies between delivered code and commitments for review. Keep the existing ADRs and
  plan archive, and index the ADRs with one-line summaries.
- **Open work and configuration.** For a first installation on an existing product, collect its
  delivery settings with `setup` and stage the initial configuration as part of the migration.
  Rewrite open plans and concepts into the new format and
  import canonical plan comments from open issues as file plans. Keep the forge read-only during
  derivation. Preserve the plan's intent, issue identity and proposed deltas, and leave the
  rewritten plans and concepts awaiting their own approval. Migrate configuration in the
  candidate, including the structure version.
- **Approval and delivery.** Use a migration-only path that can prepare, confirm and deliver the
  proposed change while the general gate stays closed. It reuses the configured delivery checks
  and merge rules. Present a short summary with links to evidence, unresolved discrepancies,
  candidate requirements needing confirmation and every proposed issue closure. Record the
  accepted requirements and closures explicitly. Leave issues open where only a legacy label
  supports closure. A migration PR can use the attributable PR confirmation from Aspect 3.
  A visible local merge uses interactive confirmation before merging.
- **Activation and recovery.** Record the candidate, confirmation, activation and tracker
  reconciliation separately. In standard mode the activation evidence identifies the confirmed
  migration content merged into the configured target and is discoverable from that target
  and, for PR delivery, the forge. A fresh checkout can verify it without the original local
  ledger. Migration artifacts or the version value on an unmerged branch are insufficient.
  In hidden mode, atomically install the confirmed structure in the local runtime and persist
  a verifiable local completion record. That local installation is the activation event.
  A restart after a partial operation resumes from the last verified step. The gate opens once
  activation is proved. Pending tracker work can resume independently.
- **Tracker reconciliation.** After a confirmed merge, publish status for imported plans,
  migrate legacy labels and markers, and apply only the closures explicitly confirmed for that
  migration. Process the remaining changes idempotently after an interruption. Preserve canonical
  plan comments as historical records. Hidden mode keeps all changes local.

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
  plan pull request (Option 3c). A qualifying review or explicit confirmation on that PR records
  plan approval. An authorized autopilot run continues on the same PR (Aspects 3 and 6).
  Issue Buddy and `apply-issues` no longer go from an issue to implementation without an approved
  plan file.

**Issue-state sync** (working name `issue-state-sync`): one shared fragment acts at the points
where the plan status changes anyway.

| Transition in the plan          | Effect on the issue                                     |
| ------------------------------- | ------------------------------------------------------- |
| Plan published, not approved    | "planned" label and a status comment linking the plan   |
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
- **Publication rule.** A local draft stays private until intentionally published. A published
  plan has a verifiable link on the target branch or an open plan PR. Start the shared status
  mirror only after publication. If implementation is the first publication, use the delivered
  PR and its plan link to report progress. Readiness continues to describe the issue itself.
- **Shared labels.** The reconciler removes a label only when the sync record shows Effective Flow
  added it for that issue and transition. A pre-existing shared label is left in place.
- **Active by default** for published plans linked to a forge issue outside hidden mode.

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
  the workflow language even when the specs use another language. The stable ID preserves
  identity through a rename. Aspect 4 defines when concurrent edits require reconciliation.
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
  - **Orient:** ask the same architecture question and current-behavior question in fresh sessions
    before and after the migration on equivalent project snapshots. Check both answers against
    the same evidence. Record the files and sections actually read, including follow-up reads.
    Compare the context read to reach an equally accurate answer.
  - **Approve:** the maintainer reads the approval views of this concept and a real plan, then
    states what will change for users and what is out of scope. Compare with the full texts and
    record material surprises and questions that required opening another section.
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
- **Product decisions.** Variant B, a single forward-only 2.0 release, file plans, short intent
  approval and publication as the boundary for shared visibility define the workflow.
- **Implementation decisions.** The work packages settle paths, canonical serialization,
  line budgets, publication event syntax, locking and how the migration evidence is stored
  and verified. They preserve the behavior and acceptance cases stated here.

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
- **Context cost.** Added approval and delta metadata also costs tokens. The before-and-after
  pilot compares the full orientation reads with equivalent answer quality. Establish the baseline
  before migration. There is no numeric release target.

- **Existing long ADRs:** this repository's 23 ADRs total about 3,300 lines, far from the roughly
  20-line ADRs of sebastian-account. The first version reaches them only through one-line
  summaries in the entry file and exempts them from line budgets. Affects Aspect 1.
- **Hidden delta replay.** Hidden deltas remain pending until the merge is confirmed. Retrying
  must preserve the same validated delta and apply it once. Resolve stale or ambiguous delivery
  evidence before changing the local current state. Affects Aspects 4 and 7.
- **Review effort during migration.** A short summary plus an inspectable list of exceptions and
  confirmations keeps decisions visible even for a large repository. Start with a sparse spec
  set where evidence is weak. Affects Aspect 10.
- **Forge review policies.** A standalone runner needs remotely verifiable intent evidence.
  Native implementation review requirements still apply to the final PR. Affects Aspects 3 and 6.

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
- **Closing old verdicts during migration.** A legacy verdict label can outlive the decision
  that added it. Require individual confirmation for closures proposed during migration and
  leave the other issues open. Affects Aspects 10 and 12.

- **Marker robustness:** state in hidden markers survives label edits but can be removed by anyone
  who edits the issue body or deletes the status comment. A missing marker must be treated as
  unknown state, not as absent work. Measure additional forge reads in the pilot. Use tracker
  readiness to narrow the candidates before retrieving marker records. Affects Aspect 12.
- **Prompt length:** new sections in plans and new surfaces in the sync gate cost tokens on every
  run, against the goal of this concept. The approval view must replace reading, not add to it.

## Roadmap and work packages

0. **Integration branch and structure version (before Stage 1).**
   - Goal: the 2.0 work can grow without leaking into a 1.x release.
   - Scope: the integration branch from `develop`, the structure version and the migration gate
     with an inactive development path and fixtures.
   - Done when: plans can target the integration branch, and the fixture reports
     `migration-required` for an unmigrated checkout. Package 11 activates the production gate
     with the working upgrade route.
   - Dependencies: none.
   - Handoff: `effective-flow plan "Work package 0 of concept docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md: 2.0 integration branch, structure version and hard migration gate; read the concept's Aspect 10"`
1. **Approval view and recorded plan approval (Stage 1).**
   - Goal: a person approves a plan by reading only its approval view.
   - Scope: the short approval view and line budget, the approval digest covering the view
     and canonical normative deltas, and attributable interactive and forge confirmation.
   - Done when: an edited scenario, precondition or material change requires renewed approval.
     A changed test strategy preserves the approval. A fabricated approval line or an ordinary
     PR comment cannot authorize a run.
   - Dependencies: work package 0.
   - Handoff: `effective-flow plan "Work package 1 of concept docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md: approval view and recorded plan approval on the 2.0 integration branch; read the concept's Aspect 3 and its Stage 1 scope"`
2. **Autopilot start condition (Stage 1).**
   - Goal: autopilot carries an approved plan to a draft pull request without further questions.
   - Scope: attributable approval, authorised Issue Buddy execution, takeover of the same draft
     with the existing continuation checks, and intent enforcement through delivery. Retain the
     hidden-mode plan path and existing gates.
   - Done when: a solo maintainer confirms their own plan PR in a private repository and a
     separately authorised runner continues it without a local receipt. A dry run performs no
     implementation, concurrent starts do it once, and a material scope change first found during
     implementation stops before that work. Native merge policies continue to apply.
   - Dependencies: work package 1.
   - Handoff: `effective-flow plan "Work package 2 of concept docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md: autopilot start condition from a recorded plan approval that relaxes no gate; read the concept's Aspect 6"`
3. **Concept approval (Stage 1).**
   - Goal: concepts carry the same short approval view and approval line as plans.
   - Scope: the concept approval view, attributable evidence and confirmation at the end of
     `concept` or deep review. Use this concept's view as an early usability check.
   - Done when: concept approval is independent of `Elaborated`, a view change voids the
     approval, and a later consumer can verify the approval evidence.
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
   - Done when: a local-only plan creates no plan-status mirror, and publication starts a mirror
     with an accessible plan link. Later transitions reconcile once, including voided approval
     and a confirmed merge into a non-default target. Retrying a failed forge update repairs the
     status without duplicating writes.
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
     comment. Reconciliation preserves shared labels it did not set. The pilots compare tracker
     reads before and after the move to markers.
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
     files. Record both pilots' orientation baseline before migration. Package 11 compares
     that baseline with the migrated flow.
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
   - Scope: canonical deltas tied to approval, application during archival, validation against
     the actual target base on every affected delivery and merge, and verification after later
     PR edits including `iterate`. Retain pending deltas and delivery evidence in hidden mode.
   - Done when: the delivered change contains the complete approved delta, a failed archive
     blocks delivery, and a post-review PR edit with uncovered behavior blocks. Of two approved
     plans changing different scenarios of the same requirement, the second is stale even when
     Git can merge it cleanly. A rename and a concurrent edit follow the same precondition.
     For a stale delta, the report names how to repair and seek renewed approval.
   - Dependencies: work packages 1 and 7.
   - Handoff: `effective-flow plan "Work package 8 of concept docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md: requirement deltas in plans merged into the specs at delivery, with stale-delta checks; read the concept's Aspect 4"`
9. **Overlap report (Stage 3).**
   - Goal: parallel plans that touch the same capability or requirement are visible before
     approval.
   - Scope: show overlap in agent plan review and alongside the approval view. Search the target
     branch and open plan PRs and state any local-only fallback. Re-check later overlaps under
     Aspect 7. Remove `open-plans` from the catalog, build and next-step recommendations.
   - Done when: two open plans touching the same requirement, one of them only on a pull request
     branch, are named alongside the approval view. A private draft in another checkout stays
     private, the report states its search scope, and `open-plans` is gone.
   - Dependencies: work package 8.
   - Handoff: `effective-flow plan "Work package 9 of concept docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md: overlap report in the agent plan review and the approval view, and removal of open-plans; read the concept's Aspect 7"`
10. **Greenfield foundation tool (Stage 3).**
    - Goal: a new project gets its founding documents and a first vertical-slice plan from an
      elaborated concept.
    - Scope: explicit Greenfield initialization via `setup`, an elaborated and human-approved
      concept, founding documents and the first proposed deltas. Replace the initial-state plan.
    - Done when: a truly new project can run setup, concept and foundation, with the first
      behavior still described as proposed until delivery. An established product installing
      Effective Flow for the first time enters the existing-project migration path.
    - Dependencies: work packages 3, 6, 7 and 8.
    - Handoff: `effective-flow plan "Work package 10 of concept docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md: greenfield foundation tool; read the concept's Aspect 5"`
11. **Migration tool `flow-upgrade` and the 2.0.0 release (last).**
    - Goal: one resumable upgrade per existing repository and a single 2.0.0 release.
    - Scope: `flow-upgrade` and the migration-only delivery route, including the conservative
      spec baseline, open-plan conversion, configuration, activation evidence and repeatable
      tracker reconciliation. Migrate both pilots with the integration build and deliver the
      breaking change through the agreed release route.
    - Done when: both pilots pass orientation, approval and unattended delivery. A fresh
      checkout verifies the merged visible migration without the original ledger. A hidden
      checkout resumes and activates locally after confirmation, and remains blocked after an
      unconfirmed attempt. Pending tracker work resumes after interruption. Proposed requirements
      and issue closures need the individual confirmation specified in Aspect 10. Activate the
      production gate with the working upgrade route and verify that release-please proposes 2.0.0.
    - Dependencies: work packages 0 to 10.
    - Handoff: `effective-flow plan "Work package 11 of concept docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md: migration tool flow-upgrade, pilot migrations and the 2.0.0 release; read the concept's Aspect 10"`

## Concept review

**Result:** Approved

The result records concept review. The later skeptical reviews and their incorporated revisions
are listed below. The pilot checks remain acceptance criteria for implementation.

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

- **Skeptical review and independent recheck.** The revision binds exact deltas and scenarios to
  intent approval and carries the intent boundary through implementation and delivery. A
  forge-authenticated PR confirmation supports solo maintainers with a separate runner,
  and scheduled execution requires its own authority. Shared visibility begins at publication.
  Delivery checks prevent incomplete or stale deltas from reaching the target, including after
  iteration and without Git conflicts. Migration starts with evidenced commitments and has
  verifiable activation paths for visible and hidden projects. Greenfield distinguishes a new
  product from a first installation on an existing product. The concept exercises the approval
  view and the pilots compare orientation before and after migration.

## Open points

- No open points.
