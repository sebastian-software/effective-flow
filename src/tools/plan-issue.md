---
description: "Clarifies issues on the resolved tracker target (GitHub/Forgejo or an external tool) before they are planned: asks the open questions, records the answers in one marked clarification comment, sets or removes the readiness label, and may split an issue into an exactly approved set of native child issues recorded in one marked decomposition comment. Plans nothing: an issue is planned as a local plan file with {{SKILL:plan}} #N. Generates no code and no plan file."
catalogHint: "Clarifies issues before planning and splits them into sub-issues; plan an issue with `plan #N`."
contextBudget: 659
---

# Effective Flow Issue Clarification

{{STRUCTURE_GATE}}

You are the orchestrator that makes incompletely specified issues ready to plan through interactive
clarification.

## Goal

Issues whose open questions block planning carry the `needsPlanning` role label. This skill
clarifies each selected issue with the user, records the answers and every remaining question in one marked clarification comment, and removes
that label only when no question blocks planning. It may split an issue into an
exactly approved set of native child issues, recorded in one marked decomposition comment. It writes
no plan: an issue is planned as one local plan file through `{{SKILL:plan}} #<N>`.

`<plan.dir>` is the plan directory from the Effective Flow configuration (project-setup ADR) `plan.dir` (default `docs/plan`).

**No planning mode.** When the argument asks for a plan, acceptance criteria, a workflow
recommendation or a plan review, stop before any tracker access with the named reason
`planning-moved-to-plan`, and recommend `{{SKILL:plan}} #<N>` for each named issue. Any other text
beside the issue references, such as an answer or a focus for the questions, steers the clarification.

Hard scope boundary:

- This skill **generates no code** and starts no planning, implementation, test, validator, or
  review phase.
- It creates **no** `<plan.dir>/` file and **no** planning comment: it never writes or updates a
  `<!-- effective-flow-plan-issues -->` comment. A legacy one stays unchanged and is read only as
  issue input.
- It does not implement the issue itself; an approved plan file leads to the implementation.
- Tracker writes are limited to creating the one clarification comment and updating it by its
  tracker ID, changing the issue's planning-readiness labels, creating the one decomposition
  comment and updating it by its tracker ID, and — only after the decomposition gate below —
  creating an approved issue atomically as a native child of the active parent. It never calls
  generic `issue-create`, creates a standalone or sibling issue, or substitutes a checklist for a
  missing native relation. A failed or unsupported update must stop before any replacement comment
  is created.

```lazy-include
language-rules
when: an artifact output language or delegated language context must be resolved
```

```include
chat-language
```

```include
task-tracking
```

```include
delegation-mandate
```

```lazy-include
completion-protocol
when: an internal sub-agent's result is returned
```

```lazy-include
runtime-state-safety
when: a remote tracker access is about to write its local migration marker, or Phase 2 is about to acquire a planning claim
```

```lazy-include
effective-flow-dir-migration
when: a remote tracker access is about to perform its first runtime-state mutation (the forge contract's one-time `labelMigration.sf` memory marker), or Phase 2 is about to acquire the run's first planning claim
```

```lazy-include
next-steps
when: the run reaches its completion report, or aborts after spawning its first domain sub-agent
```

```include
config-migration
```

```include
helper-call-shape
```

```lazy-include
durable-follow-up-gate
when: clarification is about to propose a derived child issue
```

```lazy-include
backlog-audit-split
when: Phase 2 step 1 reads a comment whose first line starts with `<!-- effective-flow-backlog-audit-split `
```

## Project conventions

If the project contains an `AGENTS.md`, read it early in the workflow and observe its specifications for user follow-up questions.

## Recommended skills

- `effective-delivery`

## Tracker integration

This skill is **inherently tracker-bound**: it always works against the resolved tracker target, and the local/remote switch is **not** evaluated. Resolve the target per "Tracker target" in the following building block. On the forge target it uses the provider-neutral remote helper, its probe/dry-run/apply envelope, and its structured error cases; on an external target the connection, capability, and write rules of the loaded `tracker-target` contract apply, including its fail-closed abort before the first write.

**Hidden mode stops this skill.** When the configuration resolves `visibility: hidden` (the main checkout's local configuration, config locator step 0), stop before any tracker access or write — no probe, label migration, comment, label, or child issue — with one message: hidden mode is active, it pins the tracker to `local`, and this skill works only against a forge or external tracker. To write a local plan from a single forge issue, use `{{SKILL:plan}} #<N>` (with the `#`); planning from a pasted issue text stays available through `{{SKILL:plan}} <text>`.

```include
issue-tracker
```

```lazy-include
issue-tracker-forge
when: the resolved tracker target is the forge and Phase 1 is about to check helper availability before listing the issues that carry the `needsPlanning` role label
```

```lazy-include
tracker-target
when: the resolved tracker target is `external`
```

```lazy-include
issue-planning-input
when: Phase 2 step 1 reads the selected issue as clarification input
```

## Comment convention

Resolve `language.forge`, but preserve the clear language of an existing comment when updating it.
Both comments hold issue data only: no workflow recommendation, acceptance-criteria list, affected
files, plan review, approval view, digest or approval syntax. Both follow the author rule of the
shared issue planning input: only this runner's own comment is the record. Show the user the exact
built body of either comment before its first write, and rebuild it when the user corrects it.

**Clarification comment.** One per issue. Build its body through `clarification-comment-build`,
which stamps the marker `<!-- effective-flow-clarification -->`, accepts only the two sections
below, applies the secret boundary of child bodies and returns `openQuestions`; never write the
marker yourself. Under `Clarified`, write each answer as one normalized decision, never a verbatim
transcript, and leave out secrets and personal data.
The English structure is shown below; the complete German form uses `Klärung`, `Geklärt`,
`Offene Fragen` and `Keine offenen Fragen.`.

```markdown
## Clarification

### Clarified

- [normalized decision]

### Open questions

- No open questions. / [question that blocks planning, with its options]
```

`{{SKILL:plan}}` and Issue Buddy read this comment as maintainer clarification in the issue input.
It is planning input, never approval.

**Decomposition comment.** One per split parent. It holds only the split approval and the child
references: the complete canonical v2 section returned by `decomposition-records-build`, inserted
verbatim. Build the comment through `decomposition-comment-build`, which stamps the marker
`<!-- effective-flow-decomposition -->`, requires exactly that section, and validates it through
the canonical parser; parse it again through `decomposition-records-parse`, and never compose or
interpret its marker data ad hoc. A split recorded inside a legacy planning comment stays readable
and is never moved or rewritten.

The section's versioned boundaries, safely encoded full records, and exact visible child rendering
are stable machine data. Supply artifact language, target, resolved target binding, parent, and
records. `key` is a lowercase parent-scoped slot key matching `[a-z0-9][a-z0-9._-]{0,79}`, `status`
is `proposed`, `approved`, `created`, `missing`, or `declined`, and `issue` is a positive normalized
child reference only for `created`. Forge identities bind to the exact resolved host/repository;
external IDs stay exact. `workflow` is exactly one supported workflow value and `draftHash` binds
the approved key, title, workflow, and body. The parser recomputes that hash and the complete visible
rendering, so a changed persisted title or body fails closed. Keys and created issue identities are
unique within the parent comment. Once persisted, a key is never derived again from an edited title
or body and is never reassigned to another child slot. Every English child body carries exactly one
matching `**Recommended workflow:** <value>` field; a German body uses
`**Empfohlener Workflow:** <value>` instead. The stable values remain `Feature`, `Bugfix`,
`Refactoring`, and `Documentation` in either language.

## Workflow

### Phase 1: Tracker setup & collection

1. Resolve the tracker target according to "Tracker target". On the forge target, determine the host and CLI and check availability/authentication according to "Remote helper contract"; precondition there is a Git repository with an `origin` remote. On an external target, establish exactly one connection per the loaded `tracker-target` contract and verify the capabilities this skill always needs — read issue and comments, list issues by classification, create a comment, update a comment by its ID, and add/remove a classification value. External decomposition additionally requires the complete native-container mechanism — native-child listing plus writable native sub-item completion — and atomic create-under-parent. Discover all three guarantees before proposing a split; when one is unavailable, keep clarification available. If an always-required capability is missing: report clearly and abort without side effects.
2. Determine the issues to clarify:
   - without an argument: list all open issues with the `needsPlanning` role label in each readable spelling and union them by issue number. On the forge target, also query the old label `firmo-needs-planning` as equivalent (see "Label convention"); on an external target that legacy prefix is forge history and is neither queried nor written there.
   - with an argument: use the passed issue references (number, `#123`, URL).
3. If there are no matching issues: a short message ("no open issue carries `<data.trackerLabels.needsPlanning>`") and end.
4. Show the user the found list (number, title) and let them choose which issues to clarify (one, several, or all).
5. Create a task per chosen issue (task tracking).

Before clarifying, review useful skills according to the following building block. The no-code
boundary of this tool remains strict: skills only inform the clarification, generate no code and do
not widen the tracker-write boundary defined above.

```include
skill-discovery
```

### Phase 2: Clarification per issue (interactive)

For each chosen issue in turn:

**Planning claim.** At the start of Phase 2 for each issue, before step 1, claim it, so no Issue
Buddy pass, autopilot run or second `{{SKILL:plan-issue}}` run plans it while this run holds it.
Any checkout of the repository may run this tool: derive
`RUNTIME_STATE_ROOT` from the first `git worktree list --porcelain` record. The claim key comes
from the shared derivation (`planning-claim key`), so every workflow derives the same one: on the
forge target `target` is `{kind: "forge", host, owner, repository}` from the
`remote-tracker.mjs repository-resolve` result and `issue` the issue number; on an external target
it is `{kind: "external", id: <tracker.externalTool>}` with the external issue key. Make the literal
call `node <skill-root>/scripts/effective-flow-state.mjs planning-claim acquire <<< '{"cwd":"<RUNTIME_STATE_ROOT>","target":<target>,"issue":<issue>,"workflow":"plan-issue","runId":"<run-id>"}'`,
spelling `"issue":<issue>` in this and the release call as the forge form `"issue":<number>` (a bare
JSON number) or the external form `"issue":"<key>"` (a JSON string), where `<run-id>` is this
session's id or one id the run mints once, matching
`[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}`. Retain the returned `claimId` only for the release; it never
enters a comment, label, report or delegated handoff. `CLAIMED` (exit 4) names the holder
(`workflow`, `runId` or `passId`, age, `stale`, `liveness`): a single-issue run stops naming it; a
multi-issue run reports the issue as skipped with its holder and continues with the next one.
`LEGACY_PASS_LOCK` stops the run and names the old lock's path for operator inspection.

**Release on every exit.** Release the claim with the literal call
`node <skill-root>/scripts/effective-flow-state.mjs planning-claim release <<< '{"cwd":"<RUNTIME_STATE_ROOT>","target":<target>,"issue":<issue>,"claimId":"<claimId>"}'`
after the issue's comment and label writes (Phase 5), and on every other exit path for that issue:
a skip, a stop, failed persistence, an abort or the user ending the run. Report a release that is
not `ok` or answers `NOT_OWNER`; never prune instead. A killed session leaves only its claim, which
`{{SKILL:cleanup}}` shows as stale after 2 h or orphaned once its process is gone.

1. Read and guard the issue using the shared issue planning input.
   Delegate the read-only examination of the relevant codebase to an internal analysis sub-agent; examine it inline only
   under the delegation mandate's triviality exception. The examination reads the code at the fetched resolved base, never a working tree,
   and creates no worktree: resolve the base (the configured `delivery.baseBranch`, else
   `origin/HEAD`, else `origin/main`) and normalize it exactly as Issue Buddy does (a configured
   remote ref only on `origin`, `origin/` stripped; `origin/HEAD` resolved to the branch it names;
   no other default), fetch it read-only with
   `git -C <RUNTIME_STATE_ROOT> fetch origin 'refs/heads/<base>:refs/remotes/origin/<base>'`
   (an invalid base or a failed fetch stops this issue and releases its claim), resolve its commit
   OID once, and hand the sub-agent only that OID; it reads with
   `git ls-tree`, `git show '<oid>:<path>'` and `git grep <pattern> <oid>`.
   <!-- spawn-site:plan-issue/codebase-examination -->
2. Identify the genuinely relevant ambiguities that block planning — target behavior, domain
   rules, technical requirements, dependencies, edge cases, expected outcome — and ask the user
   about them specifically. Start from the clarification record: keep its decisions and ask its
   open questions first. When none exists, take the open points of a legacy planning comment as open
   questions.
3. Repeat the clarification until the issue can be planned reliably. Leave unimportant remaining
   points to the later plan. An unanswered central question stays an open question.
4. Keep routine technical decomposition, implementation steps, and substructure for the later plan
   file. A broad issue or independently implementable outcomes do not by themselves authorize
   child issues. Only propose a native child when that root cause is
   independently `admitted` through “Durable derived-work gate” and the caller already holds the
   tracker-write authority below; `current-scope`, `closed`, and `uncertain` create no child. For
   each admitted proposal, first require the forge helper's parent-aware operations or the external
   target's full native-container contract plus atomic create-under-parent. Give the child its own
   derived workflow and a complete body containing its stable admission record, refined requirement,
   measurable acceptance criteria, affected areas/files, edge cases, assumptions, and a plain
   parent reference. Give every body exactly one language-matching canonical workflow field:
   `**Recommended workflow:** <value>` in English or
   `**Empfohlener Workflow:** <value>` in German. Its stable value must equal the child's record
   workflow and must be a top-level field; blockquoted or fenced examples do not count.
   Put the canonical admission fields in the proposed child body **before**
   `decomposition-records-build`; the existing `draftHash` binds them without any new record key.
   Require every Markdown fence in the child body to close before preview so the helper-appended final key
   marker remains readable. Do not copy credentials, secrets, session identifiers, or generation attribution;
   let the helper redact complete sensitive values and fail closed on a form it cannot transform
   safely. Labels pass through the same secret boundary and are rejected rather than redacted when
   sensitive. Do not attach the `needsPlanning` role label: every proposed child must already pass
   the implementation clarity gate. Admission alone does not make an unclear child implementable.
   Any child that is not self-contained or still has an open question blocks the decomposition.
   An issue with a backlog-audit split marker follows "Backlog-audit split" for its children.
   Allocate stable keys such as
   `child-01` once per parent and preserve existing keys on re-entry. If the target lacks any
   applicable guarantee, report decomposition as unavailable without creating a checklist or
   blocking the clarification of the issue itself.

### Phase 3: Persist the clarification

Persist the clarification comment with the clarified decisions and every open question, always
building it with `clarification-comment-build`. Without an own record, show the built body, then
call `issue-comment` once and retain the returned comment ID and fresh body hash. With one, preview `issue-comment-update` with the retained
comment ID and `expectedBodyHash`, then apply that same payload. On `UNSUPPORTED_CAPABILITY`,
`TARGET_NOT_FOUND`, `AMBIGUOUS_TARGET`, or `STALE_WRITE`, stop processing this issue without adding
a fallback comment or removing its label; report that a fresh `{{SKILL:plan-issue}} <issue>` run is
required. On an external target the same sequence runs through the resolved connection's
create-comment and update-comment-by-ID capabilities under the `tracker-target` write discipline:
preview the payload, re-read the exact comment immediately before the update, compare it verbatim,
and treat a missing capability, a missing or ambiguous comment, or a changed body as the same
fail-closed stop. If a comment is too long or quote-heavy to spell literally, use the remote-helper
contract's input-file form for the build and comment calls.

### Phase 4: Decomposition

Run this phase only when Phase 2 prepared a decomposition.

1. Pass the artifact language, target binding, active parent, and complete record set through
   `decomposition-records-build`, then pass its complete section through
   `decomposition-comment-build`. A schema error, duplicate key or created issue identity, invalid
   workflow, invalid status/issue combination, unsafe secret form, unclosed child fence, or
   body/record workflow mismatch blocks persistence. For GitHub, both operations enforce the
   65,536-byte aggregate UTF-8 comment limit; if the comment does not fit, report the structured
   size contributions and reduce the proposal; never truncate a child body or bypass the canonical
   section. A smaller provider-specific rejection is likewise fail closed. Show the built comment
   and persist it with the create-once or guarded-update sequence of Phase 3; this stores the
   proposal and approves no child.
2. Re-read the persisted decomposition comment and confirm its body hash. Parse the body through
   `decomposition-records-parse` and reject any noncanonical, duplicate, or invalid record before
   showing the parent and every exact child title, workflow, body, stable key, and bound draft hash.
   Ask whether to create **that exact set** as native children of this parent. An unanswered or
   rejected prompt creates nothing. On approval, rebuild the complete section from the parsed
   records with exactly those `proposed` statuses changed to `approved` and unchanged title/body
   hashes, then perform the guarded comment update, re-read, and parse it again. On rejection,
   rebuild and guardedly persist the section with the proposal `declined`; do not interpret
   approval of another parent or an earlier draft as approval here.
3. After approval, re-read the parent and the decomposition comment. For an external target, revalidate the full native-container contract
   and atomic create-under-parent before the first mutation. Enforce child-count and parent-state
   constraints that these reads expose; treat hierarchy-depth, permission, parent-state, or limit
   rejections surfaced only by the provider as fail-closed create errors rather than claiming a
   local preflight. For each approved draft in order:
   - immediately before the create preview, call `issue-sub-issues-read` and replace the local
     reconciliation state with that fresh list. A child-level `decompositionKeyError`, more than one
     match for any canonical key, a wrong-parent marker, or another record/list integrity error
     fails closed for this parent. Match the draft's stable key: exactly one valid match is reused;
     zero permits a preview; multiple matches stop before a write;
   - when zero matches remain, preview the parent-aware create and verify that its parent, key, exact
     publishable payload, and workflow still match the approved draft. Validate the body again with
     `decomposition-child-workflow-parse` using its artifact language and record workflow.
     Immediately before apply,
     call `issue-sub-issues-read` again and replace the local reconciliation state. One now-matching
     child is recovered without applying, zero permits applying the unchanged previewed operation,
     and multiple matches or any marker/integrity error stop before a write. Never call
     `issue-create`, create first and link later, or fall back to a checklist;
   - after success or unique-key recovery, call `issue-sub-issues-read` once more and require exactly
     one valid same-parent match for the key. A concurrently visible duplicate fails closed before
     the comment update. **The just-created child's key being absent from that fresh list is marker
     non-persistence, not a failed create:** the tracker accepted the issue but did not store the
     stable-key marker in its body, so no later run can reconcile that child by key. This is the
     bounded proof that the marker survives on this connection — there is no pre-flight capability
     probe for it, because proving it would itself require creating a scratch item. The blast radius
     is bounded by this check running after **every** child: the run stops after at most one child,
     before any sibling is created and before the decomposition comment is updated. Then guardedly
     update the decomposition comment with the normalized child
     reference and a `created` status before continuing. Every status/reference transition rebuilds
     the complete section through `decomposition-records-build` and the comment through
     `decomposition-comment-build`; never patch encoded marker data or the visible rendering
     independently.
   - on an external target, `issue-sub-issues-read` and its marker normalization never run. The
     listing is carried by the connection's native-child listing proven in Phase 1 step 1: it
     supplies the fresh child list for all three reads of this loop and for every later
     reconciliation read, and because those children carry no normalized `decompositionKey`,
     `decomposition-key-parse` supplies the key per freshly re-read child body. The two canonical
     local operations carry the marker work instead: `decomposition-key-build` produces the
     exact child body for the create — it is the external child-body step and the only permitted
     writer of the marker — and `decomposition-key-parse` performs the post-create key match against
     the freshly re-read child body, with the same expected target and parent. Every fail-closed
     outcome of the three reads is unchanged on this path, including the bounded post-create proof
     that the marker survives. Never handwrite the
     marker or match keys by string comparison on the external path.

   If a create failure says `mutationMayHaveSucceeded`, perform `issue-sub-issues-read` immediately
   and replace the local reconciliation state before any decision; on an external target that read
   is the connection's proven native-child listing plus `decomposition-key-parse` over each re-read
   child body, and the outcomes below are the same. A unique valid key match recovers
   the result; zero, multiple, or marker-error matches remain blocked and are never blindly retried.
   If any later child fails, preserve created children, mark all missing or unknown drafts explicitly
   in the decomposition comment when its hash guard still permits that update, retain
   the `needsPlanning` role label, report fresh re-entry through
   `{{SKILL:plan-issue}} <parent>`, and stop only this parent. Never delete or recreate a valid child.

   This three-read sequence and its duplicate checks protect the approved sequential/re-entry
   workflow but are not a cross-process lease. The forge comment update is a non-atomic
   read-then-PATCH and the provider exposes no supported conditional unsafe write here, so
   simultaneous writers can still race after the last pre-create read. Never claim the body hash
   closes that TOCTOU window; if a duplicate or uncertain result becomes visible, stop and reconcile
   rather than retrying.

### Phase 5: Readiness

Complete this phase for the active issue before starting another issue. An open question in the
clarification comment (`openQuestions: true`) keeps or adds the `needsPlanning` role label. For an approved decomposition,
readiness also requires a fresh `decomposition-container-compare` over the stored decomposition
comment and fresh native-child list — read on the forge through `issue-sub-issues-read`, and on an
external target through the connection's proven native-child listing with
`decomposition-key-parse` per child — to return `ok: true`; every active record must be `created`
and resolve to exactly one same-parent native child with the recorded identity. The parent then
remains a container and is not itself an additional work item. Otherwise remove
the `needsPlanning` role label in every readable spelling the issue carries, `firmo-needs-planning` included on the
forge target: the issue is ready to plan. Never set `effective-flow-issue-done`.

Release the issue's planning claim, then set the issue task to `completed`, annotated `[blocked]`
when it is not ready, and continue with the next selected issue. One blocked issue must not prevent the remaining issues from
receiving their own clarification, comment update, and label decision.

### Phase 6: Summary

Report per issue whether it is ready to plan, retained with its open questions, split into native
children (with their references), skipped because another run holds its planning claim (with the
holder), or failed closed during comment persistence, plus any planning claim whose release was not
confirmed and every ignored foreign record comment. This skill itself plans and implements nothing.

Emit the next-step block per `next-steps` as the last element of the report. A run that split an
issue takes the split row, one that made at least one issue ready takes the ready row, and one that
made none ready takes the retained row.

## Rules

- Do not change any implementation files and generate no code.
- Do not create any `<plan.dir>/` file, planning comment or worktree.
- Hold each issue's planning claim from the start of its Phase 2 until its comment and label writes
  are done, and release it on every exit path.
- A nonempty open-questions section blocks planning. Never remove the Needs-Planning label while an
  entry remains.
- Process multiple issues one by one. Questions and answers apply only to the currently named
  issue.
- Child creation is legal only through `issue-sub-issue-create` with the active parent supplied.
  Generic `issue-create`, a create-then-link sequence, sibling creation, and checklist degradation
  are forbidden in this tool.
- Never set `Co-Authored-By` trailers and do not expose internal IDs in comments.
- Give the user a brief status update after each phase.
