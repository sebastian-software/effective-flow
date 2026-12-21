# Record attributable plan intent approval

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Requirement

Make human approval short and verifiable on the confirming machine and on a separate runner, while keeping technical edits possible. This is work package 1 of [Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspect 3. The planning source is concept PR #949 at `28eafcd0`. Use the feature workflow because this adds or changes public workflow behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 1.
**Original outcome:** Make human approval short and verifiable on the confirming machine and on a separate runner, while keeping technical edits possible.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline only. Prerequisite packages: [0](archive/2026-12-08-establish-the-2-0-integration-branch-and-migration-gate.md)
**Continuation decision:** None.

## Architecture decisions

- Target `origin/effective-flow/2.0-integration` through the `**Base branch:**` field. Verify the ref descends from `origin/develop` before implementation.
- Reuse the current workflow entry points and dependency-free CLI/core layout. Keep unrelated 1.x behavior outside the package scope.
- The human approval is never written into the tracked plan. `plan` and `plan-review` print one line, `Intent approval: <state> (<source>, <digest prefix>)`, from the verifier's decision. No plan heading or field repeats it, and the agent review-result line keeps its own meaning.
- Agent-posted approvals are blocked at the write path: every remote-tracker write operation rejects outgoing text that carries the approval or withdrawal syntax, reusing the existing outbound text check, and the verifier never admits a comment written through Effective Flow's write path. An agent that calls a forge CLI directly with the maintainer's credential is outside this protection; the plan-approval fragment and the ADR state that limit.
- Forge confirmation is supported on GitHub and Forgejo with provider-specific evidence. GitHub uses a new GraphQL read carrying `lastEditedAt`, `includesCreatedEdit` and `author.__typename`, plus current write authority. Forgejo accepts only a self-confirmation by the runner's own proven login whose raw API record shows `updated_at == created_at`; the decision names this weaker evidence in its `source` detail, and a Forgejo comment by any other author returns `forge-approval-unsupported`.
- Record the decision "a person's approval is a separate state bound to the approval view, independent of the agent review result" as an ADR in this package.
- The view, receipt and forge-approval rules live in a lazily included fragment loaded at the end of `plan` and `plan-review`; each tool's eager core grows only within its `contextBudget` headroom.

## Affected files

| File                                                                                                                               | Description                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/plan-contract.md`, `src/tools/plan.md`                                                                                 | Define the approval view and its budget; show the view and offer interactive confirmation at the end of `plan`.                                                                                                                                                                                   |
| `src/tools/plan-review.md`, `src/shared/plan-publication.md`                                                                       | Deep plan review checks that the view agrees with the body and covers every material step; a gap is an Important finding. Show the view and offer interactive confirmation at the end of `review <plan>`. Bind approval to the published plan.                                                    |
| `src/shared/plan-approval.md` (new, lazily included)                                                                               | View, serialization, receipt and forge-approval rules for the consuming tools.                                                                                                                                                                                                                    |
| `src/scripts/plan-approval.mjs`, `src/scripts/plan-approval-core.mjs` (new)                                                        | Shared approval helper: canonical view serialization, digest, receipt write and the shared decision. Thin JSON CLI over a testable core.                                                                                                                                                          |
| `build.mjs`                                                                                                                        | List the new helper files in `RUNTIME_SCRIPT_FILES`; an unlisted script is never shipped.                                                                                                                                                                                                         |
| `src/scripts/plan-lint-core.mjs`, `src/scripts/plan-publication-core.mjs`                                                          | Reuse trusted path and published plan evidence.                                                                                                                                                                                                                                                   |
| `src/scripts/remote-tracker-github-core.mjs`, `src/scripts/remote-tracker-forgejo-core.mjs`, `src/scripts/remote-tracker-core.mjs` | New capability-checked read `pr-approval-evidence-read` returning attributed native reviews and approval comments with author type, edit evidence and creation/update times (GitHub: GraphQL; Forgejo: raw API comment records). Outbound write operations reject approval and withdrawal syntax. |
| `docs/adr/human-intent-approval.md` (new)                                                                                          | ADR: human approval as a separate state bound to the approval view, independent of the agent review result, including the direct-CLI limit and the weaker Forgejo evidence.                                                                                                                       |
| `test/plan-approval*.test.mjs` (new)                                                                                               | Golden vectors, forged and altered evidence fixtures, receipt and decision tests.                                                                                                                                                                                                                 |

## Implementation details

### Approach

1. Define a short leading view with intent, affected requirement IDs, non-goals, decisions and risks, with a 40-line budget including the delta summaries. A view over the budget blocks the approval offer with the named result `approval-view-over-budget`; the full delta remains inspectable, and the plan must be narrowed or split. Use one canonical versioned serialization for the view and an opaque, versioned normative payload, with an explicit empty payload for the stage before package 8. Before hashing, normalize to LF, strip trailing whitespace, collapse runs of whitespace inside paragraphs and table cells, and drop table alignment padding, so formatting an unchanged view keeps its digest.
2. Bind the digest to repository and artifact identity in the evidence record. Reuse trusted runtime-state storage for an interactive receipt. The receipt CLI writes only with `runState: interactive` from the top-level session after an `ask` confirmation naming the digest; an unattended or delegated call fails with `receipt-write-forbidden`. The receipt holds only the kind, repository, artifact ID, digest, serialization version, time and source; it holds no forge token, environment or user profile data. Callers verify the underlying evidence, never the displayed line. Technical edits outside the view and payload do not change the digest.
3. Recover the publish commit and plan blob from the same verified PR. Admit an approving native review for that commit or an explicit authenticated approval comment naming that commit and digest. Verify current human write authority, exact reference and unchanged, unretracted evidence. Carry provider-backed author type and edit evidence through the neutral read instead of treating a creation timestamp as proof. Reject absent edit or actor evidence. A provider with missing evidence returns a named blocker. Reuse source-trust permission helpers rather than trusting body text or display names.
4. Return one shared decision to plan, review and the dependent packages. The helper takes `kind: plan | concept`; a concept's digest covers only its view. It returns `{ state: approved | absent | stale | invalid | blocked, kind, repository, artifactId, digest, source: receipt | native-review | approval-comment, blocker? }`. `repository` is the normalized forge host/owner/name, or the local repository root ID in hidden mode. `artifactId` is the file name stem, stable across archival. `stale` means valid evidence whose digest no longer matches; package 4 maps it to a voided approval. A `preOffer` check list, empty in this package, lets package 8 add its delta-precondition check. Package 8 extends the canonical payload with complete scenarios and preconditions through this serializer and updates the golden vectors before the feature ships.

### Edge cases

- A forge read failure or rate limit returns `blocked` and never falls back to another machine's receipt.
- A publish commit that is no longer reachable from the PR's commit list or the review's commit, for example after a force push, is `invalid`.
- A later comment from the same author naming the digest with the withdrawal syntax, or deleting the receipt, revokes the approval.
- In hidden mode there is no PR, so only the interactive receipt is admitted.

### Dependencies and handoff

- Prerequisite packages: [0](archive/2026-12-08-establish-the-2-0-integration-branch-and-migration-gate.md)
- Verify prerequisite interfaces on the integration target before starting. Resolve an archived prerequisite by the same filename under `docs/plan/archive/`. The cited PR revision fixes the planning scope. Before implementation, compare it with the accepted concept if that revision changed.
- Preserve the shared decision interface of Approach step 4 for packages 2, 3, 4 and 8.

## Acceptance criteria

- [ ] A trusted local confirmation verifies and user-visible approval text by itself fails.
- [ ] The receipt write from an unattended or delegated run fails with `receipt-write-forbidden`.
- [ ] The solo PR author can explicitly confirm on the forge; a separate runner verifies it without a local receipt. An ordinary, deleted, revoked or unauthorized comment fails. Rewriting an earlier ordinary comment into a valid-looking confirmation also fails.
- [ ] An approval comment written through the runner's credential by an agent does not authorize a run: a remote-tracker write carrying the approval syntax is rejected, and a comment created through that path is never admitted.
- [ ] On Forgejo, an unedited self-confirmation by the runner's own login verifies with its weaker-evidence source; an edited one, or one by another author, fails with `forge-approval-unsupported` or `invalid`.
- [ ] The digest covers the canonical view and an opaque, versioned normative payload. A synthetic payload fixture with `scenarios` and `preconditions` members shows that changing either member changes the digest, and that changing an implementation note or test technique leaves it unchanged.
- [ ] A golden vector shows that the formatter's output of an unchanged view keeps its digest.
- [ ] A 41-line view, delta summaries included, cannot be offered for approval (`approval-view-over-budget`).
- [ ] A body step adding an external interface the view does not name fails the deep plan review.

## Validation plan

- Use digest golden vectors, forged and altered evidence fixtures, and a provider acceptance exercise with a private test repository in the pilot.
- Run the applicable source checks and affected behavioral eval evidence checks through the repository's T3 project runtime. For distribution sources follow CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`. Record manual pilot evidence where this package requires it. Expect behavioural-eval evidence debt for the suites that load `plan` and `plan-review`.

## Assumptions and open points

- The plan covers the agreed 2.0 release scope. Branch names, proposed defaults and candidate module placements here are implementation choices subject to the existing checks. Prerequisites are tracked above.

## Plan review

**Result:** Approved

### Summary

Deep plan review (2026-12-10) checked the plan against the merged concept, package 0 and the sibling plans for packages 2, 3, 4 and 8, and against `origin/develop`. Twelve findings were incorporated directly; the three decision points were decided by the user and incorporated. Human approval and implementation validation are separate.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         6 |    0 |
| Security        |        2 |         1 |    0 |
| Data protection |        0 |         0 |    1 |
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         1 |    1 |

### Findings

- **Security · Critical.** An agent holding the maintainer's forge token can post an authenticated, unedited approval comment that passes every check; the runner-login trust rule and the forge user type cannot tell it from a human. Decided: block approval syntax on Effective Flow's write path and never admit comments written through it; the direct-CLI limit is documented. Criterion added.
- **Security · Critical.** Forgejo cannot provide write authority for another user to a non-admin runner or reliable edit history with today's reads, and GitHub's current comment read lacks edit history. Decided: support both providers; GitHub through a new GraphQL evidence read, Forgejo only for an unedited self-confirmation by the runner's own login, named as weaker evidence. New read operation and criterion added.
- **Architecture · Important.** The `**Base branch:**` field was missing. Added, and Architecture decisions now target the integration branch.
- **Architecture · Important.** "Oversized material invites plan splitting" contradicted the concept's stop. An over-budget view now blocks the offer with `approval-view-over-budget`; criterion added.
- **Architecture · Important.** The shared decision interface for packages 2, 3, 4 and 8 was undefined. Approach step 4 now defines kind, states, identities, `stale` and the `preOffer` extension point.
- **Testability · Important.** The structured-delta criterion depended on the later packages 7 and 8. It now uses a synthetic payload fixture.
- **Architecture · Important.** The place of the human approval line was undefined and risked confusion with the agent review result. It is never written into the plan; tools print one `Intent approval:` line.
- **Architecture · Important.** Review duties from the concept were missing. Deep plan review now checks view coverage, and `plan` and `review <plan>` offer confirmation; criterion added.
- **Security · Important.** The receipt write was not restricted. It now requires an interactive top-level confirmation; `receipt-write-forbidden` otherwise; criterion added.
- **Maintainability · Important.** Hashing Markdown prose lacked normalization. Normalization rules and a formatter golden vector added.
- **Maintainability · Important.** Repository duties were missing: `RUNTIME_SCRIPT_FILES`, CLI/core pair with tests, lazy include, `contextBudget`, eval debt. Added to Affected files, Architecture decisions and Validation plan.
- **Error cases · Important.** Forge failure, force push, withdrawal and hidden mode were undefined. Edge cases added.
- **Data protection · Note.** The receipt contents were unspecified. Approach step 2 now names them and excludes tokens and profile data.
- **Maintainability · Note.** The links to package 0 were broken after its archival. They now point into `archive/`.
- **Scope · Note.** The concept's ADR candidate for the separate approval state has no owner. Decided: this package records the ADR; Affected files row added.

## Open points

- No open points.

## Build completion

### Requirement

Make human approval short and verifiable on the confirming machine and on a separate runner, while keeping technical edits possible (work package 1 of the 2.0 concept). Implemented on `effective-flow/plans-2-0-integration` against `origin/effective-flow/2.0-integration` at `7138ed5e`.

### Architecture decisions

- A new CLI/core pair, `plan-approval.mjs` and `plan-approval-core.mjs`, has three operations:
  - `view`: the 40-line view, its canonical text and its digest.
  - `receipt-write`: writes a receipt, only for `runState: interactive` from the top-level session; any other caller gets `RECEIPT_WRITE_FORBIDDEN` with reason `receipt-write-forbidden`.
  - `verify`: returns the shared decision `{ state, kind, repository, artifactId, digest, source, sourceDetail?, blocker? }`.
- The forge confirmation is a comment whose whole body is one line, `approve-intent <digest> <commit>`, or `withdraw-intent <digest>`. Every remote-tracker write refuses that syntax. The refusal is strictly broader than the parser, covering Unicode whitespace, zero-width characters and every line break. Rewriting a comment that carries the syntax is also refused.
- On GitHub, the new read `pr-approval-evidence-read` carries edit history, the author's account class and current write permission.
- On Forgejo, only an unedited self-confirmation by the runner's own login counts. It is reported as weaker evidence, `sourceDetail: raw-timestamps`, and anything else returns `forge-approval-unsupported`.
- With a pull request the forge is always read:
  - A read failure, an exceeded evidence bound, an unverifiable withdrawal, or a pull request that is not verifiably the plan's blocks or invalidates the result. A local receipt never stands in for the forge.
  - A later edited comment by an approver blocks that approval.
- The canonical serialization absorbs every meaning-preserving rewrite oxfmt makes: emphasis and bullet markers, ordered-list renumbering, task boxes, thematic breaks, fences, pipe-less tables and title quotes. It keeps the meaning-bearing constructs: code spans, URLs, the ordered-list start number, hard breaks and setext heading levels. A view containing the reserved characters U+E000 or U+E001 is refused.
- The approval offer lives in `src/shared/plan-approval.md` (lazy-included) and runs only in an interactive top-level run: in `plan` Phase 7, and in `review <plan>` after a `ready` plan review. `plan-review` itself never offers it. The ADR is `docs/adr/human-intent-approval.md`.

### Affected files

Product: `build.mjs`, `scripts/distribution-smoke.mjs`, and these sources:

- `src/scripts/`: `plan-approval{,-core}.mjs` (new), `remote-tracker-{core,shared-core,github-core,forgejo-core}.mjs`, `plan-lint-core.mjs`, `plan-publication-core.mjs`, `claude-settings-core.mjs`.
- `src/shared/`: `plan-approval.md` (new), `plan-contract.md`, `plan-publication.md`, `remote-tracker-operations.md`, `scored-decisions.md`, `setup-allowlist.md`.
- `src/tools/`: `plan.md`, `plan-review.md`, `review.md`.

Documentation:

- `docs/adr/human-intent-approval.md` (new)
- `docs/developer-guide/`: `build-system.md`, `configuration.md`
- `docs/user-guide/`: `remote-tracker.md`, `tools-setup.md`, `tools-understand.md`, `tools-quality.md`

Tests:

- New: `test/plan-approval-core.test.mjs`, `test/plan-approval.test.mjs`.
- Extended: `remote-tracker`, `plan-lint`, `plan-publication-git`, `build-lib`, `execution-profile-contract`, `remote-tracker-operations-reference` and `unattended-planning-contract`.

### Implementation details

- The view uses the `## Approval view` section of `plan-contract` (local plan files only). Its blockers are `approval-view-missing`, `approval-view-ambiguous`, `approval-view-over-budget` and `approval-view-invalid-character`.
- The receipt lives in trusted runtime state. It holds only kind, repository, artifact ID, digest, serialization version, time and source.
- Evidence reads are bounded:
  - at most 10 pages per list;
  - at most 20 permission-read authors. Only commands naming a pull-request commit, approving reviews and withdrawals count, and Forgejo reads only the runner's login.
  - An overrun returns `forge-evidence-bound-exceeded`.
- The pull-request head is fetched lazily. `verify` resolves the receipt as `receipt-unavailable` when the runtime root cannot be resolved.
- When a plan pull request exists, the interactive offer prints the `approve-intent <digest> <commitOid>` line for the person to post. It never posts the line itself.
- Plan-publication `publish` reports `approvalDigest`.
- New guard rows: scored-decisions site `S-PAP`, and question-inventory entries for the new fragment.
- The Claude Code allowlist grows to 107 rules for the new read.
- The approved pilot provider acceptance exercise (a private test repository) is outside this build and still pending.

### Test results

- Targeted runs after the last product correction: 4,576 passed, 78 environment-gated skips, 0 failed.
- Phase 5 full `pnpm test`: 8,311 passed and 2 new guard failures. Both were repaired (site row and question inventory), so the run was not valid. `pnpm test:distribution` was not reached.
- Phase 7 full gate (`pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`):
  - `pnpm agent:check`, `pnpm test` (8,446 tests, 8,348 passed, 0 failed, 98 skipped) and `node build.mjs` passed.
  - `pnpm test:distribution` failed on the hand-kept runtime-script list in `scripts/distribution-smoke.mjs`. After adding the two new scripts, targeted reruns passed: `pnpm test:distribution`, `pnpm agent:check`, and the three tests that read that list (1,155 passed).
- Behavioural eval evidence for the suites that load `plan`, `review` and `plan-review` now carries freshness debt. Rerun it by hand per the eval suites' READMEs.

## Review findings

**Date:** 2026-12-11
**Reviewer:** effective-flow-nodejs-reviewer (first review, four review-depth full passes)

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    54 |
| Open / Not implemented |     0 |

One informational finding was closed as out of scope: a setext heading inside a list item canonicalizes like other list-continuation blocks. The two Critical findings were both fixed: an outbound check bypass through Unicode whitespace, and `review <plan>` never offering the approval.
