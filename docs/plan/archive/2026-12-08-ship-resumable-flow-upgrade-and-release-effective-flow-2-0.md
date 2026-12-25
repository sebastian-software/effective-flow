# Ship resumable flow-upgrade and release Effective Flow 2.0

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Approval view

**Intent:** A new tool `flow-upgrade` moves an existing repository once, forward only, to the 2.0 structure. It derives the reading layer and a conservative spec baseline, rewrites open plans and concepts, imports issue plans and migrates the configuration to `structure.version 2`. It delivers that candidate through a migration-only route with individual confirmations, proves activation, and reconciles the tracker afterwards. The same pull request activates the production gate. Both pilots are migrated with the integration build, and one breaking-change PR brings 2.0.0 to `develop`.

**Decisions:**

- There is one implementation PR against `effective-flow/2.0-integration`. It starts from an integration head that contains the verified 1.93.0 sync baseline (`f26c2ca4`, #1060) and the fixes for #1052 and #1053.
- The gate admits `flow-upgrade` through the allowlist extension (`migration-required`, `evidence-unavailable`) and gains an `activation-record` provider. `STRUCTURE_GATE_ACTIVE = true` is the PR's last change; rollback is a one-line PR.
- Confirmation reuses `plan-approval` with a new kind `migration`. Its digest covers the staged files and every per-item decision. A person confirms through an interactive receipt, through an attributable PR confirmation, or interactively right before a local merge.
- The visible proof is a tracked migration record holding the approval view, the decisions and the blob IDs of the staged files (deletions as `absent`). The gate reads it from the target ref, walks first-parent history to the commit that introduced the record's current version and compares content there, so a squash still proves it. A `restamp` mode refreshes it when recorded files must change later.
  - The target ref is `delivery.baseBranch`, or the optional `structure.activationTarget` row when the migration was confirmed for a non-default base. If that ref is gone (auto-deleted after merge), the provider falls back to `delivery.baseBranch`.
- Hidden mode writes per file under a lock and journal. The `createNoClobber` completion record is the single activation point, and an unconfirmed attempt never writes it. Later hidden edits do not void it.
- A runtime ledger records inventory, candidate, confirmation, delivery, activation and tracker reconciliation as separate steps. A restart re-verifies the last step and resumes from there. The visible proof never needs the ledger.
- Specs take only documented commitments that still apply, or requirements the person confirmed one by one. Empty specs are valid. Security-relevant discrepancies never enter the record or PR, only their count and a salted digest.
- An issue is closed only after the person confirmed that closure individually. A legacy label alone never closes an issue. Hidden mode makes no forge writes.
- The PR fixes three package 10 findings: hidden `../plan` links dropped as `reserved-directory`, `unknown-tool` for `foundation`, and `setupAdr: null` in hidden mode.
- Pilots:
  - This repository: a migration PR into the integration branch. Its tracker reconciliation waits until 2.0.0 is out.
  - `recensor`: a migration PR into a pilot branch, with `activationTarget` pointing there. After 2.0.0 it follows the same re-stamp, merge and removal sequence; until that merge, 2.0.0 checkouts of `recensor` stay gated (accepted).
- Release:
  - A last integration PR re-stamps the record and carries every remaining edit to recorded files.
  - The final PR touches only unrecorded files and is squash-merged with a `feat!:` title and a `BREAKING CHANGE:` footer.
  - A follow-up PR on `develop` removes `activationTarget`.

**Non-goals:** a second fix for #1052 or #1053; any downgrade, opt-out or second format; removing deprecated aliases; hand-edited versions.

**Risks:**

- A single PR means a long review and a long acceptance.
- The record is cooperative evidence, not a security boundary.
- The develop sync is likely to conflict in `build.mjs`, `remote-tracker-core.mjs` and the setup files.
- An active gate blocks unmigrated checkouts that run the integration build.

## Requirement

Deliver one forward-only, resumable upgrade with visible and hidden activation proof, exercise both pilots, and release 2.0 through the repository release process. This is work package 11 of [Living system state and lightweight approval](../../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspect 10, with the tracker parts of Aspects 11 and 12. The planning source is concept PR #949 at `28eafcd0`.

Packages 0–10 are merged on `effective-flow/2.0-integration`. The last of them is package 10 (#1044, `56a02733`), followed by two fixes: #1049 (hidden ADR links) and #1050 (requirement-delta verification across a GitHub squash, which closed the blocker #1046). The package also takes over the hidden-mode system-state writer that package 6 handed to it. Use the feature workflow, because this adds a public tool and the activated gate changes the behavior of every workflow.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 11.
**Original outcome:** Deliver one forward-only upgrade with normal and hidden activation proof, exercise both pilots, and release 2.0 through the repository release process.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline of 2026-12-08, revised on 2026-12-16 against the merged interfaces of packages 0–10. Prerequisite packages: [0](2026-12-08-establish-the-2-0-integration-branch-and-migration-gate.md), [1](2026-12-08-record-attributable-plan-intent-approval.md), [2](2026-12-08-continue-approved-plans-through-autopilot.md), [3](2026-12-08-add-human-approval-to-concepts.md), [4](2026-12-08-move-issue-planning-to-files-and-mirror-published-status.md), [5](2026-12-08-centralize-human-facing-labels-and-workflow-markers.md), [6](2026-12-08-build-the-compact-system-state-reading-layer.md), [7](2026-12-08-define-stable-capability-specs-and-structural-validation.md), [8](2026-12-08-enforce-approved-requirement-deltas-through-merge.md), [9](2026-12-08-report-published-plan-overlaps-and-remove-open-plans.md), [10](2026-12-08-initialize-new-projects-from-approved-concepts.md)
**Continuation decision:** None.

## Architecture decisions

- **Order of delivery.** Only step 3 below is this plan's code change. The other steps are operational work that the plan prescribes and verifies.
  1. The maintainer merges `origin/develop` into the integration branch through a sync PR with a merge commit, as the project-setup ADR prescribes.
  2. The fixes for #1052 and #1053 land through their own plans and PRs.
  3. This package's single implementation PR lands.
  4. The pilot migrations follow.
  5. A second sync from `develop` runs if `develop` moved.
  6. The re-stamp PR lands.
  7. The final PR goes to `develop`, with "Automatically delete head branches" disabled for that merge.
  8. A follow-up PR on `develop` removes `activationTarget`.
- **Tool shape.**
  - `flow-upgrade` is an exposed tool: `src/tools/flow-upgrade.md` over a thin JSON CLI, `flow-upgrade.mjs`, and an importable `flow-upgrade-core.mjs`.
  - Delegated workers write the derivation prose: entry, glossary, overview, ADR summaries and plan rewrites.
  - The helper does inventory, staging, digests, conflict checks, writes, the ledger and verification. It writes nothing the person has not seen.
  - A `restamp` mode is allowed only while the current proof passes. It re-stages the listed files, re-inventories issue-plan comments and labels (new ones become decision items), converts legacy plans a sync brought in, builds a new digest and `migration` confirmation, and delivers through the same route. It serves this repository before the final PR and `recensor` before its pilot branch reaches the default branch.
  - **Before inventory**, `flow-upgrade` checks the record on the resolved target ref, independent of the working tree. If it proves, the run stops with "update this branch from `<target>`" and starts no migration. If the working tree holds a record the target lacks, it stops with "fetch, or merge the migration".
- **Reuse.** The following parts are reused:
  - from foundation: layout resolution, path safety and digest comparison;
  - the `system-state check` and `capability-specs check` validations;
  - `plan-approval` and its PR evidence;
  - the idea behind the squash verification in `requirement-deltas-forge-squash-core.mjs`;
  - `issue-state-sync` and the remote-tracker ledger;
  - the primitives of `runtime-state-guard.mjs`;
  - `TRACKER_LABEL_ROLES`.

  Foundation's admission and its create-only write do not fit a migration. `flow-upgrade` therefore defines its own write, which can create, update and delete. Every file has an expected prior digest from the inventory snapshot. Any mismatch fails the whole write before anything changes. In visible mode, recovery is the branch or worktree. The write is confined to the system directory, specs, ADR index, plan directory, concept directory, setup ADR, legacy configuration and the migration record.

- **Configuration.** `flow-upgrade` joins `RETIRED_EXEMPT_TOOLS` as a configuration repair path, like `setup`, so it receives the raw retired rows it migrates. `foundation` gets a `SUCCESSOR_SETS` entry with `delivery.baseBranch` as its successor, because it reads that key. A new key, `structure.activationTarget`, is accepted only as a remote-tracking `origin/<branch>`. `flow-upgrade` writes it only when the person confirmed delivery to a non-default base.
- **Gate integration.**
  - The `flow-upgrade` entry goes into `STRUCTURE_GATE_ALLOWLIST_EXTENSIONS` for `migration-required` and `evidence-unavailable` only, with no bypass in any tool source. It never runs under `unsupported` (repairing invalid configuration is setup's job), so it keeps its preflight line.
  - Under the active gate, `deliver`, `pr` and `merge-gate` stay closed. The migration-only route therefore runs inside `flow-upgrade`, in a lazily included fragment.
  - That fragment calls the same shared helpers and configured checks (`mergeGate.requireAllChecks`, bots, merge method) and points to their owning fragments instead of restating them. A contract test pins those calls and keys.
  - **Review findings on a migration PR.** `iterate` is gated, so a finding is handled only by rebuilding the candidate, replacing the single commit on the same branch with `--force-with-lease` (or a new PR) and confirming again.
  - **Pre-merge freshness.** Right before the merge, the fragment checks that the base has changed no listed path since the candidate was staged. It also checks that the record commit is the branch head, or that no later branch commit touches a listed path. It then reruns `record-verify` against the merge tree that would result. A failure stops the merge and calls for a rebuild or a re-stamp.
- **Visible proof.** The record is one Markdown file with a fixed machine-readable table, placed in the system directory next to the entry.
  - **Contents.** Schema and structure version; the delivery route (normative for local-merge acceptance) and target (informational only); the approval view and every per-item decision; the path and blob ID of every staged file, with an explicit `absent` for deletions and the repository's SHA-1 or SHA-256 object format; and a confirmation field.
  - **Digest.** The candidate digest covers the record's canonical content without the confirmation field. The field per route: PR route confirmed by a local receipt before the commit → the approval digest; PR route confirmed on the PR → empty, the forge evidence bound through the PR marker carries the confirmation; local merge → the receipt's approval digest. Hidden mode has no visible record. Nothing is written back after review, so the reviewed commit is the merged one.
  - **Withheld discrepancies.** Workers mark discrepancies that are security-relevant (for example a documented protection that is not implemented). Those never enter the record, the PR text or other tracked files; the record holds only their count and a salted digest, the details stay in the local view, receipt and private ledger, and the person is pointed to private reporting. All other discrepancies stay visible.
  - **Limits.** The record has a size limit and an entry limit. Paths must be relative, contain no `..`, and stay inside the confinement.
  - **Provider reads.** The provider runs only read-only git plumbing (`rev-parse`, `cat-file`, `ls-tree`, first-parent `log`) under the existing git base environment with `GIT_NO_LAZY_FETCH=1`, with no fetch, no index refresh and no forge call. Object IDs are compared through tree lookups, so a partial clone never fetches during a gate read. In a shallow repository, a found commit that is a shallow boundary counts as missing.
  - **Proof rule.** Fast path first: if every listed blob matches at the target tip and the record's digest recomputes, the result is `proved` without a history walk. Otherwise walk first-parent history to the commit that introduced the record's current content; every listed blob must match at that commit, and the candidate digest must match the record's own recomputation. Later changes to the listed files do not matter. A synthetic long history stays within the 5 s read budget.
  - **Status table** (one unit test per row; `unreadable` overrides `proved` in `resolveStructureOutcome`, so it is used only where stated):
    - hidden configuration → the visible provider answers `absent`; the hidden rule applies;
    - no record in the working tree and no `activationTarget` → `absent` (greenfield, local-only, remote-less);
    - target ref readable but without a record (unmerged branch, stale fetch) → `absent`, hint "fetch, or merge the migration";
    - record on the target whose blobs or digest do not match → `absent`, hint "re-stamp or rebuild";
    - record route `local-merge` → check the local branch first, then its `origin/<branch>` counterpart when present; `proved` from either; if neither holds it, `absent` with the hint "fast-forward the local `<branch>`";
    - `activationTarget` ref missing → re-check the record on `delivery.baseBranch`; `proved` if it verifies there, otherwise `unreadable`, hint naming the deleted `activationTarget` branch;
    - record present but target ref missing, or the introducing commit missing or a shallow boundary → `unreadable`, hint "fetch, or unshallow", never `absent`.
  - **Forge side.** A hidden digest marker in the PR body makes the migration discoverable on the forge. After the merge, `flow-upgrade` compares it with the record on the target and runs `decideForgeEvidence` for the marker; a mismatch (an edited body) or a merge without attributable confirmation is reported and does not block, because the record on the target is authoritative and the evidence is cooperative.
  - **Delivery shape.** A migration or a re-stamp is one commit. Multi-commit fixtures cover the rejected shape (a later commit touches a listed path) and the accepted one.
- **Local-merge target.** The local-merge route maps the configured remote-tracking name to its local branch and merges there. The provider accepts the local branch only when the record names the route `local-merge` (status table).
- **Hidden proof.**
  - Package 6 handed over the hidden-mode system-state writer: a helper-backed lock, a journal, and per-file guarded writes into the hidden system, ADR and plan directories and into the hidden setup configuration with `structure.version | 2`. Package 11 builds it.
  - `<RUNTIME_STATE_ROOT>/.effective-flow/structure/activation.json` is written last with `createNoClobber`. It holds `{schema, candidateDigest, approvalDigest, view, receipt snapshot, installed [{path, digest}]}`, and writing it is the activation.
  - A restart replays or rolls back from the journal.
  - The provider checks the schema of `activation.json`, that the receipt snapshot's digest equals `approvalDigest` with matching kind and identity, and that `approvalDigest` recomputes from the stored view and `{candidateDigest}`. It never compares current hidden files and never reads the live receipt file, which a later confirmation could overwrite, so editing a hidden plan or spec after activation stays `current`.
- **Approval kind `migration`.**
  - The artifact identity is the record path.
  - The PR marker names that path and the candidate digest, so `decideForgeEvidence` can bind a PR without a plan file.
  - `approvalDigest` includes the payload for `migration` as for `plan`; the payload is a new version carrying `candidateDigest`.
  - The view lists the summary, links to evidence, unresolved (non-withheld) discrepancies, candidate requirements and proposed closures, within the 40-line budget; overflow goes to a detail list that the digest covers. "Confirmed individually" means each requirement or closure has its own explicit `accept`/`reject` or `close`/`keep` line covered by the digest, on every route; an item without an explicit positive line is never applied.
- **Residual findings.**
  - Hidden `plan` and `concept` documents get their own link root with a containment check, like the ADR fix in #1049.
  - The foundation layout summary reports the hidden setup configuration path instead of `null`.

## Affected files

| File                                                                                                                                                                                                              | Description                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/tools/flow-upgrade.md` (new)                                                                                                                                                                                 | Tool phases: inventory, derivation, candidate, confirmation, delivery or hidden installation, activation proof, tracker reconciliation, resume. Carries `contextBudget` and `{{STRUCTURE_GATE}}`.                                                                                                                                                               |
| `src/shared/flow-upgrade-delivery.md`, `src/shared/flow-upgrade-tracker.md` (new, lazy)                                                                                                                           | Migration-only delivery for the PR, local-merge and hidden routes, which references the owning fragments. Post-activation tracker reconciliation.                                                                                                                                                                                                               |
| `src/scripts/flow-upgrade.mjs`, `src/scripts/flow-upgrade-core.mjs` (new)                                                                                                                                         | `inventory`, `stage`, `candidate-digest`, `inspect`, `write` (create, update or delete against prior digests), `restamp`, `ledger-*`, `record-verify`, `activation-verify`.                                                                                                                                                                                     |
| `src/scripts/system-state-writer-core.mjs` (new) or an extension of `system-state-core.mjs`                                                                                                                       | Hidden-mode writer with lock, journal and guarded per-file writes.                                                                                                                                                                                                                                                                                              |
| `src/scripts/structure-gate-core.mjs`                                                                                                                                                                             | Allowlist extension for `flow-upgrade`. `activation-record` provider for visible and hidden mode, with the `absent` and `unreadable` rules.                                                                                                                                                                                                                     |
| `build.mjs`, `build-lib.mjs`                                                                                                                                                                                      | `STRUCTURE_GATE_ACTIVE = true` as the last commit. `RUNTIME_SCRIPT_FILES`, `TOOL_GROUPS`, `EXPOSED_TOOLS`, budgets.                                                                                                                                                                                                                                             |
| `src/SKILL.md`                                                                                                                                                                                                    | Catalog entry through `TOOL_GROUPS`.                                                                                                                                                                                                                                                                                                                            |
| `src/scripts/plan-approval-core.mjs`, `src/shared/plan-approval.md`, `src/scripts/remote-tracker-core.mjs` (`pr-approval-evidence-read`)                                                                          | Approval kind `migration`, its payload version and its PR marker.                                                                                                                                                                                                                                                                                               |
| `src/scripts/config-resolve-core.mjs`                                                                                                                                                                             | `structure.activationTarget`. `RETIRED_EXEMPT_TOOLS` gains `flow-upgrade`. `SUCCESSOR_SETS` entry for `foundation` with `delivery.baseBranch`.                                                                                                                                                                                                                  |
| `src/scripts/system-state-links-core.mjs`, `src/scripts/system-state-core.mjs`                                                                                                                                    | Hidden link roots for plans and concepts.                                                                                                                                                                                                                                                                                                                       |
| `src/scripts/foundation-core.mjs`, `src/shared/setup-new-project.md`, `src/tools/foundation.md`, `src/tools/build.md`                                                                                             | Hidden `setupAdr` in the layout summary. The "not yet available" pointers name `flow-upgrade`.                                                                                                                                                                                                                                                                  |
| `src/scripts/issue-intake-core.mjs` (reused)                                                                                                                                                                      | Author trust for imported issue-plan comments.                                                                                                                                                                                                                                                                                                                  |
| `src/tools/setup.md`                                                                                                                                                                                              | A first installation on an established product collects the delivery settings and hands over to `flow-upgrade` without writing structure rows.                                                                                                                                                                                                                  |
| `src/scripts/claude-settings-core.mjs`, `src/shared/setup-allowlist.md`                                                                                                                                           | Allowlist entries for the new helper operations.                                                                                                                                                                                                                                                                                                                |
| `src/shared/structure-gate.md`                                                                                                                                                                                    | The `migration-required` and `evidence-unavailable` messages name `flow-upgrade` and say "fetch and rerun".                                                                                                                                                                                                                                                     |
| `evals/*/suite.config.mjs`, `evals/_scaffold/`                                                                                                                                                                    | Seed `scripts/structure-gate.mjs`, `structure-gate-core.mjs` and `structure-gate-activation.json` into every suite whose tool carries a preflight line, so the instrument hash changes with the gate, and seed a visible migration record in each sandbox origin (not a greenfield row) so recorded behavior is not a gate stop. Re-record the affected suites. |
| `test/flow-upgrade*.test.mjs`, `test/structure-gate*.test.mjs`, `test/plan-approval*.test.mjs`, `test/config-resolve*.test.mjs`, `test/system-state*.test.mjs`, contract test for the delivery fragment, fixtures | Coverage as in the validation plan.                                                                                                                                                                                                                                                                                                                             |
| `docs/developer-guide/configuration.md`, `build-system.md`, `release-and-installation.md`, `skill-ownership.json`, the user guide for the new tool                                                                | Migration, activation, recovery, the 2.0 upgrade path and owner boundaries.                                                                                                                                                                                                                                                                                     |
| `docs/adr/effective-flow-project-setup.md`                                                                                                                                                                        | Changed by the pilot migration, the re-stamp PR (including its integration section) and the follow-up PR. The implementation PR and the final PR do not touch it.                                                                                                                                                                                               |
| `README.md.src`, `README.md`                                                                                                                                                                                      | 2.0 upgrade notice through `mise run readme:write` in the final PR.                                                                                                                                                                                                                                                                                             |

## Implementation details

### Approach

1. **Verify the integration baseline.** Confirm the integration head contains `f26c2ca4` (the CI-green merge of `develop` in #1060, with manifest version 1.93.0) and the fixes for #1052 (#1054) and #1053 (#1055). Branch from the current integration head and verify the plan base before writing.
2. **Residual fixes and registration.** Fix the three remaining package 10 findings with regression tests. Then register `flow-upgrade` in the build lists, the configuration sets, the gate allowlist and the settings allowlist, and replace the placeholder pointers.
3. **Inventory.** The step is read-only, and the forge is read-only too. Inventory:
   - docs, ADRs and the plan archive;
   - open plans and concepts;
   - configuration: the setup ADR, a legacy JSON file and retired rows;
   - labels in use;
   - canonical `<!-- effective-flow-plan-issues -->` comments on open issues, from admitted authors only (shared author-trust helper).

   Snapshot every input with its digest. Duplicate issue-plan identities become decision items. Comments by non-admitted authors are reported as skipped and never reach the workers.

4. **Derivation and candidate.**
   - Workers draft the entry, glossary, overview and ADR one-liners with sources, within the reading-layer budgets.
   - They draft spec candidates only from documented commitments. Observed behavior, draft concepts and open plans may suggest candidates, nothing more.
   - Open plans and concepts are rewritten into the 2.0 format. Each keeps its intent, its issue identity and its proposed deltas, and carries no old approval.
   - Valid issue plans become file plans with `**Issue:** #N`.
   - The configuration is migrated with `structure.version | 2`.
   - The helper stages everything, validates it with `system-state check`, `capability-specs check` and plan-lint, and computes the candidate digest. Discrepancies between code and commitments are listed for review.
5. **Confirmation.** Build the `migration` view. Ask for a decision on every candidate requirement and every proposed closure. Unconfirmed items stay outside the specs, and their issues stay open.
6. **Delivery and activation.** The ledger records each step only after it is verified. A resume re-verifies the last recorded step first.
   - **PR route.** Create one migration commit and a PR with the summary and the digest marker. Run the configured checks and merge rules. After the merge, verify the record on the target and the marker.
   - **Local merge.** Confirm interactively, merge into the mapped local branch, then verify.
   - **Hidden mode.** Write through the hidden writer, write the completion record last, then verify.
   - **"Already current" check.** It fetches first and then decides from the target ref as described under "Tool shape", so a stale ref or an old branch never starts a second migration.
7. **Tracker reconciliation (visible mode, after proven activation).**
   - Publish the issue status for imported plans through `issue-state-sync`.
   - Rename legacy labels to their mapped names, and keep foreign labels.
   - Translate legacy markers.
   - Apply only confirmed closures, each with a reason comment.
   - Keep canonical plan comments as history.

   Every write is checked against fresh issue state and recorded in the remote-tracker ledger. The reconciliation can stop as "pending" and resume later. A resumed run computes its work from the record on the target (confirmed closures and imports) and fresh issue state, so it does not need the runtime ledger; issue-plan comments newer than the record's inventory are reported as "import through `restamp`". In hidden mode nothing is written to the forge; `flow-upgrade` only reports what a visible migration would change, as information.

8. **Gate activation, as the last change.** Set `STRUCTURE_GATE_ACTIVE = true`. On fixtures, every non-allowlisted tool reports `migration-required` before migration and proceeds after each of the three proofs: greenfield setup proof, visible record and hidden record. A greenfield repository without a remote stays `current`. Because package PRs are squash-merged, rollback after a defect is a one-line PR setting the constant to `false`, made with plain git and the forge CLI since `pr` is gated.
9. **Acceptance on the PR head** (`docs/developer-guide/t3-acceptance-runs.md`). Record the results on the PR.
   - Standard route, end to end, on a forge test repository: interrupt after confirmation, after activation and during tracker reconciliation, then resume each time.
   - Hidden route on a disposable clone of this repository: an unconfirmed attempt stays blocked, a confirmed attempt activates locally after a restart.
   - Local-merge route on a local fixture.
10. **Pilots, after the implementation PR merges.**
    - **This repository.**
      - Run `flow-upgrade` with the integration build and `structure.activationTarget | origin/effective-flow/2.0-integration`. Merge the migration PR after confirmation.
      - Leave the tracker reconciliation pending in the ledger until after 2.0.0.
      - Repeat the package 6 orientation questions against the salted digest and the package 5 tracker-read exercise, noting that it ran before reconciliation.
      - Approve one plan with `**Base branch:** origin/effective-flow/2.0-integration` and continue it through autopilot to the same draft PR.
    - **`recensor`.**
      - Create a pilot branch in `recensor` and point `activationTarget` at it.
      - Merge the migration PR into the pilot branch and run the same exercises there; the approved plan names `**Base branch:** origin/<pilot branch>` and its draft PR targets the pilot branch.
      - After 2.0.0, mirroring step 11: bring the default branch into the pilot branch, re-stamp with the released build as the last change to recorded paths, freeze recorded paths on the default branch, check `record-verify` against the merge tree, merge into the default branch with auto-delete disabled, then remove `activationTarget` in a follow-up. Until that merge, 2.0.0 checkouts of `recensor` run only the allowlisted tools; this is accepted.
      - Publish only counts and salted digests. `recensor` specifics stay on its own PRs.
11. **Release.**
    - Sync `develop` again if it moved. Plans that the sync brings in the legacy format are converted in the re-stamp PR.
    - The re-stamp PR (`flow-upgrade` `restamp`) is the last integration PR that touches recorded files. It also rewrites the setup ADR's integration section to the active-structure state. After it, no further commit on the integration branch or on `develop` touches a recorded path until the squash.
    - The final PR from the integration branch to `develop` adds no change to recorded paths after the re-stamp (its squash diff necessarily contains them); its own commits touch only the README notice, and the PR text lists the issue closures. `record-verify` passes against its merge tree before the merge; if it fails, sync again and re-stamp before retrying. The maintainer disables "Automatically delete head branches" for this merge and re-enables it after the follow-up. It is squash-merged with a `feat!:` title and a `BREAKING CHANGE:` footer naming the forced migration. Check the resulting commit on `develop`.
    - A follow-up PR on `develop` removes `activationTarget`.
    - Release-please proposes 2.0.0, and no version is edited by hand.
    - After the release:
      - this repository's pending tracker reconciliation resumes;
      - `recensor` follows its re-stamp, merge and follow-up sequence.
    - A record that stops matching after a merge is recovered with `restamp`, never with a fresh migration.

### Edge cases

- **Already current.** With a valid setup proof, or an activation record on the target ref, `flow-upgrade` reports that and changes nothing, except in `restamp` mode. A branch created before the migration is told to update from the target instead of migrating again.
- **First installation on an established product.** Setup collects the delivery settings, and `flow-upgrade` stages them. No structure row is written outside the candidate.
- **Unmerged or closed migration PR.** The gate stays closed. A rerun resumes from the ledger, or rebuilds the candidate if the inputs drifted. Drift makes the approval stale.
- **Drift on the target.** A recorded file changed on the target before the merge stops the merge through the pre-merge freshness check; the candidate is rebuilt and confirmed again. Changes to other files do not matter.
- **Multi-commit history.** For merge-commit and rebase merges, first-parent history and the record's own digest rule out an older, unconfirmed record version; the pre-merge check rejects later commits that touch listed paths.
- **Squash.** The squash commit introduces the record's current version, so it is proved by blob comparison there.
- **Fresh clone without a ledger.** Proven from the target ref alone. A missing ref with a record present yields `evidence-unavailable` and a fetch hint. No record and no `activationTarget` yields `absent`. A deleted `activationTarget` branch falls back to `delivery.baseBranch`.
- **Hidden restart.** The journal replays or rolls back. After the completion record, the run reports activated. Without a receipt there is no completion record.
- **Switching visibility after activation.** The proof of the previous mode does not carry over. `flow-upgrade` reports this and offers a fresh migration in the new mode.
- **Second clone of a hidden repository.** The proof is local by design, so the second clone migrates on its own.
- **Tracker failure part-way.** The ledger and fresh issue state limit the next run to what is still missing. An unconfirmed closure is never applied.
- **Duplicate issue plans, or a file plan and an issue plan for the same issue.** This becomes a decision item. Without an answer the item stays out of the candidate and the issue stays open.

## Acceptance criteria

- [x] On fixtures with the production gate active, every non-allowlisted tool reports `migration-required` before migration and `current` after it, for the PR, local-merge and hidden routes.
  - An unmerged migration branch stays `migration-required`, and so does an unconfirmed hidden attempt.
  - A greenfield repository without a remote stays `current`.
- [x] A fresh clone without the ledger proves activation after a squash, a merge-commit and a rebase merge, including a multi-commit branch whose later commits leave listed paths alone, and after a `restamp` followed by a squash into a second target. A branch whose later commit touches a listed path is rejected before the merge.
- [x] Every row of the provider status table yields its stated status and hint, including a shallow clone whose listed files changed after the migration, a partial clone, a stale local branch on the local-merge route and a deleted `activationTarget` branch; a hidden repository stays `current` after a hidden plan is edited.
- [x] Interrupting after confirmation, after activation and in the middle of tracker reconciliation, and then rerunning, finishes without duplicate files, comments, label changes or closures.
- [x] Fixture migrations:
  - keep the ADRs and the plan archive;
  - index the ADRs in one line each;
  - keep the reading layer within budget;
  - keep unconfirmed candidates out of the specs;
  - close only confirmed issues, leaving issues that only a legacy label supports open.
- [x] The three residual findings have regression tests that fail before the fix and pass after it. `config-resolve` reports no `unknown-tool` for `foundation` or `flow-upgrade`.
- [x] The implementation PR passes CI, and its merged tree passes `pnpm agent:check`, `pnpm test`, `node build.mjs`, and `pnpm test:distribution` in order. The recorded Merge Gate and Iterate suites with seeded proof pass strict verification and all suites pass report mode, as specified by the 2.0 [release policy](../../adr/pragmatic-test-release-policy.md).
- [x] Acceptance for the PR, local-merge and hidden routes is recorded and the combined evidence is accepted for the final implementation.
- [x] In both pilots, a fresh checkout of the target (the integration branch or the `recensor` pilot branch) proves activation.
  - The orientation answers pass the salted package 6 checks with no more follow-up file reads per question than package 6 measured with the layer (this repository A ≤ 0, B ≤ 2; second pilot A ≤ 0, B ≤ 1); line counts are recorded as evidence only.
  - The package 5 tracker-read exercise needs no more reads than its baseline.
  - One approved plan reaches a draft PR through autopilot continuation without further questions, which is unattended delivery as package 2 defines it.
- [x] Imported issue-plan comments come only from admitted authors; a forged comment in a fixture is reported as skipped.
- [x] Confidential discrepancies are protected in the migration candidate and on the PR publication path. The maintainer accepted the combined test and workflow evidence for package 11.
- [x] With the runtime ledger deleted, a pending tracker reconciliation resumes from the record and fresh issue state without duplicates.
- [x] Post-merge (Effective Flow maintainer): after the squash into `develop` and the follow-up PR, a fresh checkout of `develop` without `activationTarget` proves activation, and release-please proposes 2.0.0.
- [x] Post-merge (release maintainer): after the release PR merges:
  - [x] The 2.0.0 tag and archive exist, and the recovery release 2.0.1 is delivered on `main`.
  - [x] This repository's tracker reconciliation has completed.
  - [x] After its follow-up PR, a fresh checkout of `recensor`'s default branch without `activationTarget` proves activation.

### Acceptance evidence

- The implementation PR [#1061](https://github.com/sebastian-software/effective-flow/pull/1061) passed [CI](https://github.com/sebastian-software/effective-flow/actions/runs/50782078443), including the report-mode behavioural evidence check. The checked head `0ffceccd` and squash commit `51f233e1` have identical Git trees (`388d85021a9b880c5f7db74755aea1d79e780af8`). The CI unit log confirms merge, squash and rebase proof, local migration, hidden activation, admitted authors, private discrepancy handling, ledger-free tracker recovery and the final re-stamp regression. On release source `7b3aa446`, preflight and 110 targeted tests passed in Node 24.22.2 with pnpm 12.5.1. The tests cover the [gate outcomes](../../../test/structure-gate.test.mjs), [merge history and shallow or partial clones](../../../test/flow-upgrade-record.test.mjs), [local delivery and restart](../../../test/flow-upgrade-resume.test.mjs), [hidden installation](../../../test/flow-upgrade-hidden.test.mjs), [author admission](../../../test/flow-upgrade-inventory.test.mjs), [private discrepancy handling](../../../test/flow-upgrade-candidate.test.mjs), and [tracker restart without a ledger](../../../test/flow-upgrade-tracker.test.mjs).
- The [route acceptance at `c428dd73`](https://github.com/sebastian-software/effective-flow/pull/1061#issuecomment-7797036013) proved the standard route after a real squash and a fresh checkout, the hidden route in a disposable checkout, and local merge and interrupted tracker reconciliation in fixtures. Later [gate-on verification](https://github.com/sebastian-software/effective-flow/pull/1061#issuecomment-7894818604) rechecked the live target and 33 migration tests.
- The [Mac recordings at `8f12643d`](https://github.com/sebastian-software/effective-flow/pull/1061#issuecomment-7897808555) passed the scoped strict checks for Merge Gate (57/57) and Iterate (24/24) with the Structure Gate active. Report mode passed for all suites. On `0ffceccd`, [Build checks](https://github.com/sebastian-software/effective-flow/actions/runs/50782078443/job/156710718627) reported neither evidence debt nor integrity blockers for those two suites. Next Steps, Build Context and Focus still had evidence debt.
- Effective Flow passed fresh-checkout activation after [#1066](https://github.com/sebastian-software/effective-flow/pull/1066). Orientation A and B used 0 and 1 additional file reads. The tracker sample used 5 requests against a baseline of 5. The approved plan continued through Autopilot in the same [draft PR #1069](https://github.com/sebastian-software/effective-flow/pull/1069).
- Recensor passed fresh-checkout activation after [#260](https://github.com/sebastian-software/recensor/pull/260) and again at pilot head `43ec475f` after [#262](https://github.com/sebastian-software/recensor/pull/262). Orientation A and B used 0 and 1 additional file reads. The tracker sample used 5 requests against a baseline of 5. Autopilot delivered the approved plan in [draft PR #261](https://github.com/sebastian-software/recensor/pull/261) without further questions.
- [Recensor #263](https://github.com/sebastian-software/recensor/pull/263) delivered the pilot to `main` and removed the temporary activation target. The fresh checkout of `origin/main` at `a0b35e9` reported `current` with proof `proved` at that same commit. The Recensor PR checks passed. The optional GitHub plan-status mirrors for [#82](https://github.com/sebastian-software/recensor/issues/82) and [#120](https://github.com/sebastian-software/recensor/issues/120) remain follow-up work in Recensor.
- Effective Flow's [re-stamp #1070](https://github.com/sebastian-software/effective-flow/pull/1070), [release squash #1071](https://github.com/sebastian-software/effective-flow/pull/1071), and [target cleanup #1073](https://github.com/sebastian-software/effective-flow/pull/1073) left a valid activation record on `develop`. The shipped 2.0.1 helper reported `current` with history proof on `origin/develop` at `7b3aa446`.
- Tracker reconciliation on that target returned `complete`. It mirrored [#587](https://github.com/sebastian-software/effective-flow/issues/587#issuecomment-7947267653) and [#668](https://github.com/sebastian-software/effective-flow/issues/668#issuecomment-7947290614), migrated four labels, and had no closures or pending re-stamps.
- [2.0.0](https://github.com/sebastian-software/effective-flow/releases/tag/effective-flow-v2.0.0) published its verified archive. The default-branch ruleset rejected that version's delivery. The [2.0.1 release run](https://github.com/sebastian-software/effective-flow/actions/runs/50918735750) verified delivery on `main` at `836ed3ff` and closed [#1074](https://github.com/sebastian-software/effective-flow/issues/1074).

The maintainer accepted the combined evidence for the three-route criterion. It consists of the recorded three-route acceptance at `c428dd73`, the local-merge and hidden fixtures in final-tree CI on `0ffceccd`, and the separately verified production PR activations. These sources identify the commits on which each check ran.

### Criterion-by-criterion verification

Verification ran on `96bfad08` with Node 24.22.2 and pnpm 12.5.1. Preflight and 537 targeted tests passed. The reading-layer and resolver commands used a disposable Git checkout because the runtime projection does not expose a normal main-worktree root.

- **Gate and provider outcomes.** [The gate tests](../../../test/structure-gate.test.mjs) check that every tool entry is wired to the shared gate or is explicitly exempt. The PR, local and hidden fixtures cover the active gate before and after proof, unconfirmed attempts, and greenfield setup. They also cover missing and stale refs, incorrect records, deleted activation targets, and shallow or partial clones. [The hidden installation test](../../../test/flow-upgrade-hidden.test.mjs) verifies that editing a hidden plan after activation preserves the proof.
- **History and restart.** [Record tests](../../../test/flow-upgrade-record.test.mjs) verify merge, squash and rebase history and reject recorded-path changes even if later reverted. [Resume tests](../../../test/flow-upgrade-resume.test.mjs) cover multi-commit migrations and a fresh clone after a re-stamp and squash into a second target. The [candidate](../../../test/flow-upgrade-candidate.test.mjs), [hidden writer](../../../test/flow-upgrade-hidden.test.mjs), and [tracker](../../../test/flow-upgrade-tracker.test.mjs) tests verify retries after installation, interruption and lost acknowledgements without duplicate changes.
- **Migration output.** The [pilot migration](https://github.com/sebastian-software/effective-flow/pull/1066) preserved all 29 ADRs and all 365 archived plans. Its index contains exactly one line for each of the 29 ADRs. `system-state check` passed with zero failures and line counts of 50/60 for the entry, 16/200 for the glossary, and 47/150 for the overview. The [candidate](../../../test/flow-upgrade-candidate.test.mjs) and [tracker](../../../test/flow-upgrade-tracker.test.mjs) tests keep unconfirmed requirements out of the specs, close only explicitly confirmed issues, and leave an issue with a legacy label open.
- **Residual regressions and tool registration.** Reversing the original source changes in an isolated worktree made three selected regression tests fail on the missing hidden plan and concept roots and the missing setup path. Restoring those changes made all three pass. The assertions are in [system-state](../../../test/system-state-core.test.mjs) and [foundation](../../../test/foundation-core.test.mjs). Both `config-resolve` calls for `foundation` and `flow-upgrade` succeeded in the disposable checkout without an `unknown-tool` diagnostic.
- **Implementation CI and scoped evals.** The ordered check sequence passed in a clean worktree on squash commit `51f233e1` (tree identical to PR head `0ffceccd`). The unit run passed 9,683 tests with 32 skipped and zero failures. Build and distribution both passed. On that same tree, `pnpm eval merge-gate verify --mode strict`, `pnpm eval iterate verify --mode strict`, and `pnpm eval all verify --mode report` all exited 0.
- **Author admission.** The [inventory fixture](../../../test/flow-upgrade-inventory.test.mjs) supplies a canonical-looking issue-plan comment whose author claims write access. The resolver checks the actual permission, reports the comment as skipped with `untrusted-author`, and excludes its body from the inventory.
- **Confidential discrepancies.** The [candidate test](../../../test/flow-upgrade-candidate.test.mjs) verifies that the record contains only a count and salted digest, and that public candidate output excludes the detail and salt. The candidate code scans the staged content and public approval view before permitting the write. The [publication workflow](../../../src/shared/flow-upgrade-delivery.md) directs the PR writer to use the vetted summary and omit private details. The publication check verifies the migration marker and head. The maintainer accepted the candidate tests and the workflow rule for package 11. The final PR prose has no automated end-to-end test for this criterion.

### Remaining acceptance

- Strict all-suite behavioural verification on `7b3aa446` exited 1 with evidence debt. The [release policy](../../adr/pragmatic-test-release-policy.md) treats full strict acceptance as capability qualification. Retain the package CI result and track fresh capability recordings separately. Known Merge Gate evidence work includes [#975](https://github.com/sebastian-software/effective-flow/issues/975) and [#954](https://github.com/sebastian-software/effective-flow/issues/954).

## Validation plan

- **Unit tests.**
  - `flow-upgrade-core`: the candidate digest and when it goes stale, the write with prior digests, ledger resume, and record verification across squash, rebase and merge histories.
  - The hidden writer, with crash points.
  - The `activation-record` provider: every status-table row, the fast path, the time budget on a synthetic long history, record limits and path validation.
  - The `migration` approval kind and its PR marker, the configuration keys, and the three residual fixes.
- **Helper pairs on real output.**
  - The output of `stage` feeds `candidate-digest` and `plan-approval view`.
  - The output of `write` feeds `record-verify` and the provider.
  - The output of `inventory` feeds the tracker reconciliation plan.
- **Fixtures.** Visible, local-merge and hidden repositories with a legacy JSON configuration, retired rows, legacy labels and duplicate issue plans. Tests that write to a forge use a test repository or a stub.
- **Check order.** Targeted rounds use `pnpm test:workflow-contracts <paths>`. At the full-suite point, run the CI order through the T3 project runtime, then `pnpm eval <suite> verify` for every affected suite.
- **Acceptance and pilots.** Run them as in steps 9 to 11. Private pilot data stays out of public records. Only counts and salted digests are published.

## Assumptions and open points

- The sync PRs, the re-stamp PR, the final PR and the follow-up PR are maintainer actions under the project-setup ADR. This plan gates on them and verifies their results.
- #1052 and #1053 are planned in their own runs. If either fix is missing from the integration head, step 1 stops. Neither fix is folded into this PR.
- Deprecated aliases stay. Removing them in 2.0 is a separate decision under `AGENTS.md`.
- `recensor` remains the second pilot, as decided in package 6. Missing access reopens that decision and never silently switches to `relanto`.
- The record's file name and the exact operation names are implementation choices, subject to the existing guards.

## Plan review

**Result:** Approved

### Summary

Deep interactive plan review (`plan-review`, 2026-12-16), judged independently with `effective-delivery` and `effective-engineering`, including read-only forge checks of both repositories' merge settings. No Critical findings. Three decisions were settled with the user: a provider fallback to `delivery.baseBranch` plus disabling auto-delete for the final merge, accepting the gated window in `recensor` until its pilot branch is merged, and withholding security-relevant discrepancies from tracked text. All other findings were incorporated directly.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         5 |    1 |
| Security        |        0 |         0 |    2 |
| Data protection |        0 |         1 |    0 |
| Error cases     |        0 |         3 |    1 |
| Testability     |        0 |         3 |    0 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    2 |

### Findings

#### Important

- **Architecture · Important.** Auto-delete removes the `activationTarget` branch at merge. Decided: the provider falls back to `delivery.baseBranch` when that ref is missing, and auto-delete is disabled for the final merge and the `recensor` pilot merge.
- **Error cases · Important.** A shallow boundary looked like the introducing commit and produced a false `absent`. A shallow boundary now counts as missing and yields `unreadable` with an unshallow hint.
- **Error cases · Important.** The history walk had no plan for the 5 s budget. A tip fast path comes first, and a long-history budget test is added.
- **Architecture · Important.** "Already current" was decided from the working tree. It is now decided from the target ref before inventory, so old branches never start a second migration.
- **Architecture · Important.** The local-merge route read only the local branch with a misleading hint. It now checks the local branch, then its remote counterpart, with a fast-forward hint.
- **Testability · Important.** `recensor`'s release sequence lacked this repository's safeguards. It now mirrors step 11; the gated window until the merge is accepted.
- **Testability · Important.** The `recensor` autopilot exercise would stop at the gate. The approved plans name the pilot or integration branch as their base branch.
- **Architecture · Important.** The confirmation field contradicted the routes. It is now mapped per route.
- **Architecture · Important.** The hidden proof compared values that cannot match. `activation.json` now stores the approval digest, view and receipt snapshot, and the provider recomputes the approval digest.
- **Testability · Important.** Eval evidence would not notice the gate. The gate helpers and activation JSON are seeded into every gated suite together with a visible record.
- **Error cases · Important.** Deferred reconciliation depended on an old ledger and missed new issue plans. It now works from the record and fresh issue state, and `restamp` re-inventories.
- **Data protection · Important.** Unresolved discrepancies could disclose a vulnerability publicly. Decided: security-relevant ones are withheld from tracked text, keeping only a count and salted digest.

#### Notes

- **Security · Note.** A merge without approval still proves. The post-merge check now reports it, without blocking.
- **Maintainability · Note.** Review findings on a migration PR had no path. They are handled by rebuilding and replacing the single commit, then confirming again.
- **Maintainability · Note.** "The final PR touches only unrecorded files" was ambiguous. It is reworded, with a retry path.
- **Architecture · Note.** `foundation` reads `delivery.baseBranch`. Its successor set now names that key.
- **Error cases · Note.** Pending hidden tracker work had no consumer. It is now informational only.
- **Security · Note.** A partial clone could fetch during a gate read. Tree lookups with `GIT_NO_LAZY_FETCH=1` prevent that.
- **Scope · Note.** "Confirmed individually" was unclear on the PR route. Each item now needs its own explicit positive line covered by the digest.

### Review history (2026-12-16, plan)

Result at that time: Approved

#### Summary

The plan was reviewed twice in this pass, on 2026-12-16. Each review judged the plan independently, applying `effective-delivery` and `effective-engineering`.

- **First review.** It found 18 points, 3 of them Critical: the proof breaking across the final squash, the greenfield `unreadable` regression, and an impossible `recensor` autopilot check. The batch round settled four decisions: re-stamp plus a follow-up PR, a pilot branch in `recensor`, a reads-based orientation threshold, and tracker reconciliation after the release. All other points were incorporated directly.
- **Second review.** The ladder required it because the answers changed the activation proof. It found the points below, and all of them are incorporated.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        1 |         2 |    1 |
| Security        |        0 |         2 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         4 |    2 |
| Testability     |        0 |         1 |    1 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    1 |

#### Findings

##### Critical

- **Architecture · Critical.** The final PR edited the setup ADR after the re-stamp, which would have broken the proof on `develop` once `activationTarget` was removed. Every edit to recorded files now goes into the re-stamp PR. The final PR touches only unrecorded files, and `record-verify` checks its merge tree before the merge.

##### Important

- **Error cases · Important.** The target could change recorded files between confirmation and merge. A pre-merge freshness check now runs, recorded paths are frozen from the re-stamp to the squash, and `restamp` is the named recovery.
- **Architecture · Important.** The re-stamp had no operation behind it. The plan adds a `restamp` mode, which is allowed only while the proof passes.
- **Error cases · Important.** The provider status table was incomplete. It now covers unmerged branches, a stale fetch, mismatches, local-merge without a remote, shallow clones and hidden configuration.
- **Security · Important.** A rebase could prove content changed after confirmation. The record commit must now be the branch head, or no later commit may touch a listed path.
- **Architecture · Important.** The PR confirmation reference was circular. The record now carries the view and the decisions, its digest excludes the confirmation field, and the PR route relies on the forge marker.
- **Error cases · Important.** The `activationTarget` lifecycle in `recensor` was left open. It now mirrors this repository's sequence and has its own acceptance criterion.
- **Error cases · Important.** The hidden proof rule after activation was unclear. The provider now checks only the integrity of `activation.json` and the receipt snapshot stored in it, so later edits stay `current`.
- **Security · Important.** Imported issue-plan comments had no author check. Only admitted authors are imported now, and others are reported as skipped.
- **Testability · Important.** The orientation threshold had no unit. It is now follow-up file reads per question against package 6, with line counts recorded as evidence only.

##### Notes

- **Maintainability · Note.** A one-line revert cannot survive a squash. Rollback is now a one-line PR made with plain git and the forge CLI.
- **Security · Note.** The allowlist outcomes were unstated. `flow-upgrade` is admitted only for `migration-required` and `evidence-unavailable`.
- **Architecture · Note.** The delivery route in the record is normative; the delivery target is informational only.
- **Error cases · Note.** Deletions are now recorded as `absent`, and the object format is either SHA-1 or SHA-256.
- **Error cases · Note.** A mismatched forge marker after the merge is reported and does not block.
- **Scope · Note.** "Unattended delivery" is mapped to package 2's definition: a draft PR.
- **Testability · Note.** The tracker-read exercise in this repository runs before reconciliation, and the result says so.

### Review history (2026-12-08, plan)

Result at that time: Approved

#### Summary

The internal plan review checked scope, dependencies, reuse, failure paths and acceptance evidence. Human approval and implementation validation are separate steps.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

#### Findings

- **Error cases · Important.** An unmerged candidate must not activate the gate, and a fresh checkout needs visible activation evidence. Hidden installation has its own durable completion record.
- **Error cases (independent review).** Bind activation to verifiable target content across the final merge, and record separate post-merge release checks. The plan incorporated this finding.

## Open points

- No open points.

## Build completion

- **Requirement:** `flow-upgrade`, its activation proof and the production gate shipped in 2.0. Both pilots are migrated.
- **Delivery:** The implementation landed with [#1061](https://github.com/sebastian-software/effective-flow/pull/1061) and reached `develop` through the release squash [#1071](https://github.com/sebastian-software/effective-flow/pull/1071). [#1073](https://github.com/sebastian-software/effective-flow/pull/1073) removed the temporary activation target. Version 2.0.1 is the first release delivered on `main`.
- **Acceptance:** All criteria are met. The evidence is recorded under [Acceptance evidence](#acceptance-evidence) and [Criterion-by-criterion verification](#criterion-by-criterion-verification).
- **Remaining outside this plan:** Fresh capability recordings for the behavioural evals, as listed under [Remaining acceptance](#remaining-acceptance).
