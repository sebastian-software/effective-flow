# Continue approved plans through autopilot

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Approval view

**Intent:** A plan a person approved through package 1 becomes an implementation on the same draft PR, exactly once, from a runner whose login can verify that approval. The approved intent holds through implementation and delivery.

**Decisions:**

- Autopilot implements only when `plan-approval verify` reports `approved`. Every other state stops without a forge write, naming its state and blocker. Agent plan review is never intent approval. No unattended run writes a receipt or prints an approval line to copy.
- Approval is verified at entry and immediately before the `pr` delivery call. A moved plan PR head stops the run instead of being re-verified in place.
- A person approves the reviewed state. The deep plan review runs before the plan is published for approval, and later runs only check the review result read-only.
- Autopilot takes a plan PR only through `--plan-pr <N>` or a PR URL. Direct `autopilot <issue>` plans, publishes, notes "awaiting intent approval" on the plan PR and stops, naming `--plan-pr <N>`. It implements directly only from a plan already approved on the base.
- Runners coordinate through a separate local implementation claim per plan, plus non-forced pushes from the expected head. No new forge state.
- Scheduled Issue Buddy implements only with the per-run line `Scheduled implementation: approved-plan-prs`. Private repositories also need `Scheduled private implementation: approved-plan-prs`. Both lines count only as the operator's own invocation text. They authorize implementation, never plan publication. As its last step, a pass starts `autopilot --plan-pr <N>` for at most one plan-only draft PR it did not publish itself. Autopilot's entry gate decides approval.
- `build` under autopilot checks that the plan's view digest still matches the approved one. It stops before a newly discovered change outside the approved plan: an external interface, a new transfer of data to a third party, or user-visible behavior beyond the outcome. `fix` and `refactor` stop on a new third-party data transfer. Technical changes continue. Interactive `build <plan>` keeps "the named file is consent", with the same stop.

**Non-goals:**

- No forge-side claim or lock, and no new configuration key.
- No scheduled plan publication. It stays deferred to WP6b/WP7.
- No intent check in `iterate`. After delivery, the draft PR's human review and package 8 take over.
- No file-only issue intake or tracker mirrors (package 4), and no requirement deltas or pre-offer checks (package 8).
- No change to package 1's approval evidence, receipt rules or decision vocabulary.

**Risks:**

- Two runners can duplicate local work before one push wins. Delivery stays single.
- Before credential isolation (WP6b/WP7), an agent step holding the runner credential could post an approval that a later scheduled pass implements. On Forgejo, where only the runner's own login verifies, every scheduled approval rests on such evidence. The ADRs record this accepted risk, and a pass never launches a PR it published itself.
- Outside `build`, a material change other than a data transfer relies on the existing scope contracts of `fix`, `refactor` and `docs`. The draft PR's human review and package 8 are the backstops.

## Requirement

Carry an intent-approved plan into its draft PR once, and keep the approved intent through implementation and delivery. This is work package 2 of [Living system state and lightweight approval](../../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspects 3 and 6. The planning source is concept PR #949 at `28eafcd0`. Package 1 is merged into the integration target as `2e5ce10e` (PR #962). This revision binds the plan to the intent-approval interface that package 1 actually delivered. Use the feature workflow because this changes public workflow behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 2.
**Original outcome:** Carry an approved plan into its draft PR once and enforce the approved intent through implementation and delivery.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline, revised on 2026-12-11 against the merged package 1 interface. Prerequisite packages: [1](2026-12-08-record-attributable-plan-intent-approval.md), merged as `2e5ce10e`.
**Continuation decision:** None.

## Architecture decisions

- **Intent approval comes only from package 1's helper.** Each gate calls `plan-approval.mjs verify` with:
  - `cwd`: the execution root at the entry gate, `RUNTIME_STATE_ROOT` at the pre-delivery gate
  - `kind: plan`, `artifactDir: <plan.dir>`, and `file` set to the plan path, or the archive path after archival
  - `commit: <delivery head OID>` at the pre-delivery gate only, outside hidden mode
  - `runtimeRoot: <RUNTIME_STATE_ROOT>`
  - `hiddenMode: true` in hidden mode
  - `pullRequest` only for a verified plan PR outside hidden mode

  Only `state: approved` continues. `absent`, `stale`, `invalid` and `blocked` stop, reporting the state and the `blocker` when the helper returns one; a plain `absent` has none. Agent plan review stays required, but it is never intent approval. No unattended run calls `receipt-write`. The helper refuses it with `RECEIPT_WRITE_FORBIDDEN` (`src/scripts/plan-approval-core.mjs`), and scored row S-PAP already answers `Not now` (`src/shared/scored-decisions.md`). The draft PR appendix carries `verify`'s `Intent approval:` line, so the reviewer sees which evidence admitted the implementation.

- **Body-free PR reads.** No PR body enters an autopilot run or Issue Buddy's authority-holding parent. Plan-PR input, the preflight head classification and scheduled discovery read through `remote-tracker.mjs pr-draft-classify` (`class`, `planPath`, `draft`, no body). Alternatively they read through a new body-free `pr-list` option, `planMarker: true`, which filters on a parsed valid marker and strips `body`.
- **Preflight before `run-init`.** It runs for the plan-PR and plan-file inputs.
  - **Plan-PR input:** classify the PR head.
    - Plan-only: continue.
    - Non-plan paths, or the plan path missing with the archive path present: a no-run stop naming the direct `pr` recovery.
    - Anything else: a no-run stop for intervention.
    - Further usage errors: a foreign repository, not draft, closed or merged, no plan marker, more than one plan, and hidden mode. Continuation check 4 already stops a base other than the resolved base.
  - **Plan-file input:** run `plan-approval`'s single `pr-list` (`planPath`) lookup. If a same-repository plan PR exists, stop and name `--plan-pr <N>`. This prevents a receipt-only verify and an S-PDF republish that bypass the forge.
- **Two gates, two invariants.**
  - **Entry gate.** It runs after the read-only review check. For a plan PR, the tracked plan must equal `<fetched head>:<plan path>`, which is the hash comparison of `plan-pr-continuation` "Plan differs". The run records the approved digest, its source and, for a plan PR, the creation OID in its ledger.
  - **Pre-delivery gate.** It runs after pre-delivery step 4 (Appendix) and before the routed workflow's `pr` call.
    - For a plan PR, the run re-fetches the head, which must still equal the recorded creation OID; otherwise it is a moved-head stop.
    - It then runs `verify` with `file` set to the archive path after `plan-archival`, else the plan path, and continues only on `approved` with the ledger digest.
    - It reads committed objects, never a working tree, because `worktree-integration` handback step 4 has already withdrawn an Effective Flow-owned delivery worktree before the pre-delivery steps run. `verify` therefore runs with `cwd: RUNTIME_STATE_ROOT` and the new `commit` input set to the delivery head OID: the head after pre-delivery step 1, which is the merge commit after a `resolved` delivery-base merge and otherwise the verified handback head. With `commit`, the helper takes the view digest from `<commit>:<file>` through package 1's commit-digest reader, after checking that the commit exists in that repository. In hidden mode, archival is deferred and the plan stays in the main checkout, so `verify` reads it there without `commit`.
    - Pre-delivery step 1 can merge a base edit of the approval view into the plan, on the plan-on-base path as well, so the handback commit alone can be an earlier plan than the one delivered. The gate therefore never verifies the handback commit. It verifies the delivery head after step 1 and continues only on `approved` with the ledger digest. A changed view digest there stops the run with the material-change stop, and no renewed approval is implied.
    - The `pr` call is bound to that same verified head. A branch tip that differs from it at delivery stops the run, so no head is delivered that the gate did not verify.
    - Technical edits outside the view keep the digest, and so does the archival status change.
    - The gate does not depend on the routed workflow.
  - Autopilot makes no implementation push other than the `pr` call, so there is no further push gate.
- **Read-only review check replaces the autopilot file review** (user decision D3, 2026-12-11). On the plan-file and plan-on-base paths, autopilot no longer runs the in-place file review. It checks `publication-metadata` read-only for `reviewResult: approved` and zero open points, then runs the entry gate. `plan-reviewed` records the hash only. `plan-copy-restore` reports `not-applicable` because there is no reviewed copy. On the issue path, Issue Buddy's unattended planning already completes the deep plan review before publication. That stays and is not repeated.
- **Gate stops write nothing to the forge.** Intent-not-approved, moved head and material change close the run with `plan-pull-request-unchanged` on a plan PR, or `no-pull-request` otherwise. They neither update the description nor publish a plan-only draft PR. A gate stop before any implementation write withdraws the delivery worktree (one `worktree remove`; the `retain` policy keeps the branch), so the rerun after approval can provision again. A non-gate blocker on a plan-PR source uses the issue source's appendix-only update, but only while the fetched head equals the recorded creation OID; otherwise it closes with `plan-pull-request-unchanged`.
- **Direct issue intake stops awaiting approval.** After a confirmed plan PR, the issue run skips Restore and the gate. It makes the appendix-only update on its plan PR with "awaiting intent approval", the unreadable-comment count and any unresolved base move (user decision D4, 2026-12-11). It then closes with a dedicated `plan-awaiting-approval` outcome. Its report names the plan PR and the re-entry `autopilot --plan-pr <N>`. The issue run finds that number with its own `pr-list` (`head: <owner>:<plan branch>`, `sameRepository: true`), never from prose. A later implementation run carries these items from the verified, neutralized appendix that `pr-draft-classify` returns. Any other `open-pull-request` skip keeps today's stop.
- **Issue lifecycle receipt survives the split.** The plan-PR ledger source records `issue` only when the verified head branch has the `plan/issue-<N>` shape and the helper-parsed `**Issue:** #<N>` header agrees. "Before `pr`" in `scored-decisions` then builds the receipt for that source too, so merge-gate keeps its issue observation.
- **Coordination needs no new forge state** (user decision, 2026-12-11). A new implementation-claim record family sits beside the planning claims: `implementation-claims/<target key>/<key of repository and plan path>.json`. A plan PR number is stored as a field. Hidden mode keys by the local repository root ID that `plan-approval` already uses. The family reuses the acquire, release, liveness and guard primitives of `effective-flow-state-planning-claim-core.mjs`; issue planning claims and their prune proofs stay untouched. Its lifecycle:
  - **Take:** at `run-init` for the plan-PR and plan-file inputs. On the plan-on-base issue path, a ledger-bound acquire takes it right after the single plan match and before `decision-extract`. A held claim there is a recorded stop that closes with `no-pull-request` and writes nothing to the forge.
  - **Release:** at every `run-close` outcome.
  - **Foreign claim:** any foreign claim, whatever its liveness, stops and names its holder.
  - **Cleanup:** `cleanup` removes a stale claim because the holder's ledger is closed, or through `process-dead`. `confirmStale` is offered only when liveness is `dead` or the holder's ledger is closed, because implementation runs often exceed the planning claims' two-hour threshold.

  Delivery pushes are already non-forced and abort on rejection (`src/tools/pr.md`, `src/shared/plan-pr-continuation.md`). A runner whose expected head moved is therefore rejected and stops with a named outcome.

- **Retry.**
  - **Restore:** applies `plan-pr-continuation` "Provisioning" holder rules, so a retained linked worktree goes to "Resumption by adoption" instead of a stop.
  - **Clean worktree:** a retry after an interruption between the handback commit and the push adopts the predecessor's commits, which requires the record's `creationOid` to equal the untouched fetched head.
  - **Dirty worktree:** a dirty retained worktree stops and names it.
  - **After the push:** a retry stops in preflight and names the direct `pr` recovery.
- **Intent travels in the ledger, to `build` only** (user decisions, 2026-12-11). `run-check` additionally returns the recorded digest. The per-phase rules live in `src/shared/build-delegated-run.md`, behind a `lazy-include` at Phase 2 and before each later implementing phase.
  - Under `Autopilot run:`, before each implementing phase, the orchestrator compares the plan's current `view` digest with the carried digest, without a forge read. A mismatch stops for renewed approval.
  - Every implementing worker report carries one required line, `Material change: none` or `Material change: <class>: <one sentence>`. The orchestrator checks it before accepting the phase. Under scored mode it records the material-change blocker; interactively it stops.
  - `iterate` gains no intent check: autopilot never calls it, and the ledger is closed by then.
- **Material change, defined.** A change that the approved plan does not name, to an external interface (CLI, API, configuration or data format, network endpoint), a new transfer of data to a third party, or user-visible behavior beyond the stated outcome. Everything else within scope is technical and continues.
  - **Other workflows** (user decision D2, 2026-12-11): `fix` and `refactor` get one stop line each for a new transfer of data to a third party. Otherwise they and `docs` keep their own scope contracts (`refactor` stops on behavior or public-contract changes, `fix` stays minimal with its scope-incident path, `docs` changes no product logic). The ADR records this as an accepted risk.
- **Scheduled implementation** (user decisions, 2026-12-11).
  - **Line and launch:** `Scheduled implementation: approved-plan-prs` lets scheduled Issue Buddy start `autopilot --plan-pr <N>` once its `pass-report` and worktree withdrawal are done. The start is a plain tail invocation with that one argument. Issue Buddy's report names the started run, and autopilot's report and next-step block come last. Autopilot stays the only emitter of control lines.
  - **Discovery:** body-free and read-only. It keeps draft PRs whose head is still plan-only. It drops plans with a held implementation claim, and every PR in this pass's `pullRequestsOpened` or `pullRequestsRecovered` or on the plan branch of an issue judged in this pass.
  - **Order:** least-recently-attempted first, from a local attempt record keyed by PR and head OID. A head whose earlier run on this runner closed with a non-gate blocker is skipped until the head moves. The approval decision stays entirely with autopilot's entry gate, whose stop writes nothing.
  - **Bound:** at most one implementation per pass, as the pass's last step, which keeps Issue Buddy's parent isolation while it plans.
  - **Trust class:** both lines are trusted only as top-level operator invocation text. They are never forwarded and never taken from issue, plan or comment text, and they are refused on an autopilot-originated Issue Buddy pass. A source-prose contract test names this invariant.
  - **Publication** (user decision D1, 2026-12-11): the lines authorize implementation only. Planning stays dry-run unless `--publish` is given. On a private repository, `--publish` stays refused without `Private publication: autopilot`. The private repository additionally needs `Scheduled private implementation: approved-plan-prs`.
  - **ADRs:** `docs/adr/plan-only-unattended-publication.md` is amended narrowly next to its "Credential isolation … deferred to WP6b and WP7" sentence and its Consequences sentence. Scheduled implementation of human-approved plans is admitted, while scheduled plan publication stays deferred. `docs/adr/automation-tool-category.md` records the trust class. Both record the accepted credential risk named in the approval view.
  - No configuration key is added.
- **Interactive `build <plan>` keeps "the named file is consent to its stated intent"** (`src/tools/build.md`). It gains the same material-change stop.
- New gate rules sit behind `lazy-include` pointers at their decision points (AGENTS.md "Writing prompt text"). Reuse the dependency-free CLI/core layout. Keep unrelated 1.x behavior out of scope.

## Affected files

| File                                                                                                                                                                                                                                            | Description                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/tools/autopilot.md`, `src/shared/autopilot-issue-source.md`                                                                                                                                                                                | Plan-PR input and preflight, the plan-file preflight, the read-only review check replacing the file review, the gates, and the awaiting-approval close. Update the frontmatter description, argument hint and `contextBudget`.                                                                                                                                                                                                                      |
| `src/shared/autopilot-blockers.md`, `src/scripts/autopilot-core.mjs`, `src/scripts/autopilot.mjs`                                                                                                                                               | New `BLOCKER_KINDS` for intent not approved, moved head and material change, with no-forge-write endings and worktree withdrawal. New plan-PR ledger source kind with its `run-close` and `pr-appendix` gating and optional `issue`. New `plan-awaiting-approval` outcome. Ledger digest, source and creation OID, returned by `run-check`. `plan-reviewed` hash-only mode, `plan-copy-restore` `not-applicable`, and the scheduled attempt record. |
| `src/scripts/plan-approval-core.mjs`, `src/scripts/plan-approval.mjs`, `test/plan-approval*.test.mjs`                                                                                                                                           | Optional `commit` input of `verify`: the view digest from `<commit>:<file>` through the existing commit-digest reader, refused in hidden mode and for a commit absent from the repository. Receipt, forge evidence and decision vocabulary stay unchanged.                                                                                                                                                                                          |
| `src/scripts/effective-flow-state-planning-claim-core.mjs` (or a sibling core)                                                                                                                                                                  | Implementation-claim record family, its ledger-bound acquire and its prune proofs, leaving issue planning claims unchanged.                                                                                                                                                                                                                                                                                                                         |
| `src/tools/cleanup.md`                                                                                                                                                                                                                          | Inventory and prune implementation claims with those proofs.                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/shared/plan-pr-continuation.md`                                                                                                                                                                                                            | Entry and pre-delivery gates, moved-head stop, Restore through the Provisioning holder rules, and the retry rules.                                                                                                                                                                                                                                                                                                                                  |
| `src/scripts/remote-tracker-core.mjs`, `src/shared/remote-tracker-operations.md`                                                                                                                                                                | Only if `pr-draft-classify` is insufficient: the body-free `pr-list` `planMarker` option.                                                                                                                                                                                                                                                                                                                                                           |
| `src/tools/issue-buddy.md`, `src/shared/issue-buddy-autopilot.md`                                                                                                                                                                               | Both scheduled lines with their trust class, discovery, order, the one-per-pass bound and the tail launch. Update the "never implements" description and `contextBudget`.                                                                                                                                                                                                                                                                           |
| `src/tools/build.md`, `src/shared/build-delegated-run.md`                                                                                                                                                                                       | View-digest check under `Autopilot run:`, the `Material change:` worker line and its orchestrator check, interactive stop, `contextBudget`.                                                                                                                                                                                                                                                                                                         |
| `src/tools/fix.md`, `src/tools/refactor.md`                                                                                                                                                                                                     | One stop line each for a new transfer of data to a third party.                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/shared/scored-decisions.md`                                                                                                                                                                                                                | Receipt for the plan-PR source under "Before `pr`". New rows for any new scored question. S-PAP stays unchanged.                                                                                                                                                                                                                                                                                                                                    |
| `docs/adr/automation-tool-category.md`, `docs/adr/plan-only-unattended-publication.md`, `docs/adr/human-intent-approval.md`                                                                                                                     | Scheduled implementation, its trust class and accepted risks, and package 2 under "Interface for later packages".                                                                                                                                                                                                                                                                                                                                   |
| `docs/user-guide/tools-automation.md`, `docs/user-guide/tools-implement.md`, `docs/user-guide/remote-tracker.md`                                                                                                                                | Plan-PR input, named stops, awaiting-approval flow and the scheduled lines.                                                                                                                                                                                                                                                                                                                                                                         |
| `test/autopilot-core.test.mjs`, `test/planning-claim.test.mjs`, `test/issue-buddy*.test.mjs`, `test/scored-decisions-contract.test.mjs`, cleanup prune tests, a new plan-PR continuation test, a source-prose contract test for the trust class | Cover the fixtures of the validation plan.                                                                                                                                                                                                                                                                                                                                                                                                          |
| `evals/build-context/`                                                                                                                                                                                                                          | Material-change scenarios (registry and recorded rounds).                                                                                                                                                                                                                                                                                                                                                                                           |
| `build.mjs`, `scripts/distribution-smoke.mjs`, `src/scripts/claude-settings-core.mjs`                                                                                                                                                           | Only if a new runtime script is added: register and allowlist it.                                                                                                                                                                                                                                                                                                                                                                                   |

## Implementation details

### Approach

1. **Entry.**
   - **Inputs:** autopilot accepts `--plan-pr <N>`, a PR URL, or the existing plan-file input. Preflight classifies a plan PR's head body-free, or for a plan file looks up its plan PR, and stops as described above.
   - **Claim and restore:** at `run-init` the run takes the implementation claim. A plan PR is restored into a run-owned delivery worktree, applying the Provisioning holder rules.
   - **Direct `autopilot <issue>`:** keeps intake and planning. A plan already approved on the base continues after the ledger-bound claim. Otherwise Issue Buddy plans, deep-reviews and publishes the plan draft, and the run closes `plan-awaiting-approval` with its appendix note.
2. **Approval gates.** The read-only review check comes first. The entry gate then runs `verify` in the matching checkout and records digest, source and creation OID. If it stops, it writes nothing to the forge and withdraws the worktree. The pre-delivery gate runs after pre-delivery step 4. For a plan PR it re-fetches the head and stops if the head moved. It then runs `verify` again on the delivery head after step 1 (including a delivery-base merge commit), binds `pr` to that same head, and continues only on `approved` with the recorded digest. A forge read failure is `blocked` and never falls back to a receipt, as package 1 decided.
3. **Claim, push and retry.** A foreign implementation claim stops, naming its holder. The push stays non-forced from the verified expected head. A clean interrupted run is adopted, a dirty one stops naming it, and a run whose head already carries the implementation stops in preflight with the `pr` recovery. Draft status and branch policy are preserved, and the claim is released at `run-close`.
4. **Scheduled Issue Buddy.** Without the scheduled line it implements nothing, and publication behavior is unchanged. With it, after `pass-report`, it discovers eligible plan PRs body-free in least-recently-attempted order and starts `autopilot --plan-pr <N>` for one of them. Private repositories also need the private line. Package 4 finalizes file-only intake and tracker mirrors.
5. **Delegated implementation.** `build` under `Autopilot run:` reads the digest through `run-check`. Before each implementing phase it compares the plan's view digest, and it checks each worker's `Material change:` line. `fix` and `refactor` stop on a new third-party data transfer. Interactive `build <plan>` applies the same material-change stop. Existing deep review, zero-open-point and hidden-mode checks stay as they are.

### Edge cases

- **Hidden mode:** `verify` refuses a `pullRequest` there. Local plans use the receipt or the absent path only, the plan-PR input is a usage error, and claims key by the local repository root ID.
- **Plan on the base branch without a PR:** `verify` reads the receipt alone, so a different runner always gets `absent`. The run stops without publishing a plan-only draft PR.
- **Forgejo:** only the confirming maintainer's own login verifies; another login stops with `forge-approval-unsupported`. A verified confirmation reports `sourceDetail: raw-timestamps`, still counts as `approved`, and the run report and appendix name the weaker evidence.
- **Withdrawal after entry:** the pre-delivery gate reports `state: absent` with `blocker: approval-withdrawn` and stops before the push. If another approver's valid approval of the same digest still stands, `verify` stays `approved`.
- **Edited comment on GitHub:** an approver's later edit can make the forge decision `blocked` (`approval-withdrawal-unverifiable`). It stays blocked until the approver posts a fresh `approve-intent` after the edit, and the run report names that remedy.
- **Delivered draft PR:** it keeps its marker and draft status, but its head is no longer plan-only, so scheduled discovery skips it and a manual `--plan-pr` stops in preflight.
- **Unapproved plan PR found by a scheduled pass:** autopilot's entry gate stops without a forge write. The attempt record moves it behind other candidates, so it cannot starve an approved one.

### Dependencies and handoff

- Prerequisite packages: [1](2026-12-08-record-attributable-plan-intent-approval.md), merged. Its decision shape (`state`, `kind`, `repository`, `artifactId`, `digest`, `source`, `sourceDetail`, `blocker`) is the interface here.
- The cited concept revision fixes the planning scope. Before implementation, compare it with the accepted concept if that revision changed.
- Packages 4 and 8 and the release package depend on this one. Preserve the stop kinds, the implementation-claim family, the ledger digest and the scheduled lines for them. Package 8 fills `PRE_OFFER_CHECKS`; this package does not touch it.

## Acceptance criteria

- [ ] In a private repository, the maintainer confirms the plan PR by comment. A runner without a local receipt then continues it into an implementation on the same draft branch, on GitHub and on Forgejo (same login). A different Forgejo login stops with `forge-approval-unsupported`. A manual T3 acceptance run per `docs/developer-guide/t3-acceptance-runs.md` records this on both forges.
- [ ] `absent`, `stale`, `invalid` and `blocked` each stop before any implementation write and without any forge write, naming the state and, when present, the blocker. The delivery worktree is withdrawn, and a rerun after approval succeeds. A withdrawal during implementation stops before the push. The appendix carries the `Intent approval:` line.
- [ ] Two authorized runners competing for the same plan deliver one implementation. The other is stopped by the held implementation claim or rejected by the expected-head push, and reports a named outcome. An external push stops unsafe continuation. Issue planning claims behave as before. `cleanup` prunes a stale implementation claim only with a closed holder ledger, `process-dead`, or `confirmStale` on a dead holder.
- [ ] Direct issue intake closes `plan-awaiting-approval`. Its plan PR appendix names the comment count, base move and pending approval, and the later implementation's draft PR still states them. A dry run performs no implementation. A clean interrupted run is adopted on retry, a dirty one stops naming its worktree, and a delivered head stops in preflight naming the `pr` recovery.
- [ ] Without `Scheduled implementation: approved-plan-prs`, scheduled Issue Buddy implements nothing, and with it alone a private repository implements nothing and no pass publishes new plans unless `--publish` is given. Neither line is honored from issue, plan or comment text, or on an autopilot-originated pass. A pass starts at most one implementation, after its planning and publication. It never launches a PR it published in the same pass, a delivered draft, or a claimed plan.
- [ ] A bare number given to autopilot keeps its issue meaning. A plan PR is accepted only through `--plan-pr <N>` or a PR URL, and its usage errors are reported. A plan-file input whose plan has a plan PR stops and names `--plan-pr <N>`. No PR body enters an autopilot run or Issue Buddy's parent.
- [ ] A merged implementation from a plan-PR source of an issue plan still carries the issue lifecycle receipt.
- [ ] An external data transfer found during implementation stops before execution, while a test-strategy change proceeds, in autopilot-run and interactive `build`. `fix` and `refactor` stop on a new third-party data transfer. Recorded scenarios in `evals/build-context` show the `build` cases. Hidden local plans still work, and native merge policy still applies.

## Validation plan

- Core fixtures:
  - each `verify` state with no forge write and worktree withdrawal, a rerun after approval, and withdrawal during implementation (no push)
  - a changed view digest in `build`, a moved head at the pre-delivery gate, and the archival path at that gate, both verified from committed objects after the delivery worktree was withdrawn, and a delivery-base merge commit that changes the approval view (plan-PR and plan-on-base paths), which stops instead of delivering, with `pr` bound to the verified head
  - concurrent implementation claims, the held-claim stops at `run-init` and on the plan-on-base path, a rejected expected-head push, prune proofs, and `confirmStale` refused for a live holder with an open ledger
  - adoption of a clean interrupted run, a dirty retained worktree, and a delivered head stopping in preflight
  - plan-PR input parsing and usage errors, the plan-file preflight, and body-free reads
  - the `plan-awaiting-approval` close with its appendix and the carried items, and the issue lifecycle receipt from a plan-PR source
  - each scheduled line missing, no plan publication without `--publish`, the one-per-pass bound, same-pass exclusion, delivered draft and claimed plan skipped, and an unapproved PR not starving an approved one
  - hidden mode, and the Forgejo different-login stop
- A source-prose contract test for the scheduled lines' trust class and the `Material change:` worker line, each naming the invariant it protects.
- Run the existing autopilot, planning-claim, issue-buddy, plan-approval, cleanup and scored-decisions suites.
- Manual T3 acceptance run for the first acceptance criterion on GitHub and Forgejo.
- Record new material-change scenarios in `evals/build-context` per its README. Run `pnpm eval <tool> verify` for all five suites and report their freshness debt.
- Run the source checks through the repository's T3 project runtime in CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.

## Assumptions and open points

- The plan covers the agreed 2.0 release scope. Exact stop-kind and outcome names, the claim and attempt-record layout, the wording of both scheduled lines, and the choice between `pr-draft-classify` and a `planMarker` option are implementation choices, subject to the existing checks.

## Plan review

**Result:** Approved

### Summary

Deep interactive plan review: 12 findings and 6 notes incorporated directly, and 4 decisions answered by the user on 2026-12-11 (D1–D4). No critical findings and no open points remain. Human intent approval and implementation validation are separate.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         7 |    1 |
| Security        |        0 |         3 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         5 |    2 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         1 |    1 |
| Maintainability |        0 |         0 |    1 |

### Findings

- **Architecture · Important.** Scheduled discovery re-picked delivered drafts and had no order. Incorporated: plan-only filter, claim and same-pass exclusions, least-recently-attempted order.
- **Security · Important.** Discovery and the plan-PR input loaded PR bodies. Incorporated: body-free reads through `pr-draft-classify` or a `planMarker` option.
- **Security · Important.** A pass could approve and implement its own plan PR. Incorporated: same-pass exclusion, and the Forgejo implication in Risks and the ADRs.
- **Error cases · Important.** Gate stops kept the delivery worktree, so the rerun failed. Incorporated: withdrawal on gate stops, and Restore through the Provisioning holder rules.
- **Error cases · Important.** A retry after the push never reached check 5, and non-gate blocker endings were undefined. Incorporated: preflight head classification, and appendix-only only at the recorded creation OID.
- **Architecture · Important.** The claim could not be taken at `run-init` on the plan-on-base path. Incorporated: ledger-bound acquire, and hidden-mode keying.
- **Architecture · Important.** Autopilot could not learn the owned plan-PR number. Incorporated: its own `pr-list` by plan branch.
- **Architecture · Important.** The plan-PR source lost the issue lifecycle receipt. Incorporated: optional verified `issue` on the source.
- **Error cases · Important.** The direct issue run's stop was undefined. Incorporated: `plan-awaiting-approval` close and report.
- **Security · Important.** A plan-file input with a plan PR bypassed the forge checks. Incorporated: preflight lookup and stop.
- **Architecture · Important.** The `build` hook was in the wrong file, and detection was unspecified. Incorporated: `build-delegated-run.md` and the `Material change:` worker line.
- **Architecture · Important.** The view claimed the pass picks approved PRs. Incorporated: the gate decides.
- **Scope · Important.** D1 decided: the lines authorize implementation only, and scheduled plan publication stays deferred.
- **Architecture · Important.** D2 decided: the full stop in `build`, a data-transfer stop in `fix` and `refactor`, and the rest an accepted risk.
- **Architecture · Important.** D3 decided: a read-only review check replaces the autopilot file review.
- **Error cases · Important.** D4 decided: the awaiting-approval appendix on the plan PR carries the planning records.
- **Notes.** Incorporated: precise ADR references (no "D4" section exists); `confirmStale` limited for long runs; the tail-launch form; closed or merged usage errors; the `Intent approval:` line in the appendix; the result value tied to the open points.

### Review history (2026-12-11, plan)

Result at that time: Approved

#### Summary

Full re-review after the batch answers: 13 findings, none Critical. Ten were incorporated, and three Important findings became open points.

#### Findings

- **Error cases · Important.** A retry after the push cannot adopt code-bearing commits. Incorporated.
- **Error cases · Important.** Existing blocker endings would write to the forge. Incorporated.
- **Security · Important.** Running autopilot inline broke Issue Buddy's parent isolation. Incorporated.
- **Architecture · Important.** Scheduled discovery and bounds were undefined. Incorporated.
- **Security · Important.** The accepted credential risk was vague. Incorporated.
- **Error cases · Important.** A crashed run's claim blocked the plan forever. Incorporated.
- **Scope / Security · Important.** The scheduled lines collide with `--publish` rules. Open point at that time.
- **Architecture · Important.** The digest and material-change checks covered `build` only. Open point at that time.
- **Architecture · Important.** The autopilot file review may revise a plan. Open point at that time.
- **Notes.** The issue path already deep-reviews; claim keys unified; `--plan-pr` naming narrowed; gate placement and the untrusted-text test named. Incorporated.

### Review history (2026-12-11, plan)

Result at that time: Approved

#### Summary

Gap analysis (17 findings) and internal review (7 findings) of this revision pass were incorporated. The four decisions they raised were answered by the user on 2026-12-11.

#### Findings

- **Architecture · Important.** `iterate` had no path to the ledger digest, and autopilot has no push other than `pr`. Decided: `iterate` out of scope; gates at entry and pre-delivery.
- **Error cases · Important.** Whole-file equality cannot hold at the pre-delivery gate after archival. Incorporated: separate invariants.
- **Error cases · Important.** The implementation claim had no lifecycle. Incorporated.
- **Architecture · Important.** The plan-PR input had no plan copy or ledger source kind. Incorporated.
- **Error cases · Note.** The gate call omitted `cwd`, `runtimeRoot` and `hiddenMode`. Incorporated.
- **Error cases · Note.** An edited approver comment is not permanently blocking. Incorporated.
- **Testability · Note.** The view lagged the body, and live-forge evidence was unnamed. Incorporated.

### Review history (2026-12-08, plan)

Result at that time: Approved

#### Summary

Internal plan review checked scope, dependencies, reuse, failure paths and acceptance evidence. The finding below was incorporated in this plan. Human approval and implementation validation are separate.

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

- **Error cases · Important.** A second runner or intervening push can change ownership. Shared claims and verification against the current head precede continuation.
- **Error cases (independent review).** Cover direct issue intake, the first implementation push, interrupted retries, and the interactive build scope boundary. The plan incorporates this finding.

## Open points

- No open points.

## Build completion

**Date:** 2026-12-11
**Workflow:** effective-flow build (inline Quality execution, delivery on the integration branch)

- **Requirement:** as approved above; implemented in full except the manual and hand-recorded items under "Pending post-merge criteria".
- **Architecture decisions:** implemented as planned. Implementation choices: `pr-list` gained a body-free `planMarker` mode; implementation claims live under `.effective-flow/implementation-claims/` as their own family of the planning-claim helper; the attempt record is a locked runtime file keyed by repository, pull request and head.
- **Affected files:**
  - Runtime: `src/scripts/autopilot-core.mjs`, `autopilot.mjs`, `plan-approval-core.mjs`, `plan-approval.mjs`, `effective-flow-state-core.mjs`, `effective-flow-state-planning-claim-core.mjs`, `remote-tracker-core.mjs`.
  - New fragments: `src/shared/autopilot-intent-gates.md`, `material-change-gate.md`, `issue-buddy-scheduled-implementation.md`.
  - Edited fragments: `autopilot-blockers.md`, `autopilot-hidden-mode.md`, `autopilot-issue-source.md`, `build-delegated-run.md`, `issue-buddy-autopilot.md`, `plan-pr-continuation.md`, `pr-automation-lines.md`, `remote-tracker-operations.md`, `scored-decisions.md`.
  - Tools: `src/tools/autopilot.md`, `build.md`, `cleanup.md`, `fix.md`, `issue-buddy.md`, `refactor.md`.
  - Docs: three ADRs, five user guides, `docs/developer-guide/build-system.md` and `architecture.md`, `README.md.src` and `README.md`.
  - Tests: new `test/approved-plan-implementation-contract.test.mjs`; extended autopilot-core, plan-approval-core, planning-claim, remote-tracker, scored-decisions-contract, workflow-contracts and model-tiers-contract.
- **Implementation details:**
  - **Autopilot:** `--plan-pr <N>` source with entry and pre-delivery intent gates bound to the verified head; the implementation claim is taken at `run-init`; the `plan-awaiting-approval` outcome; `base-move-carry` carries the base move and the dropped-comment count from a verified appendix.
  - **Delivery:** core-enforced gate requirements before delivery on a gated run; a moved head and a failed re-fetch are recorded gate stops.
  - **Scheduled Issue Buddy:** implementation behind `Scheduled implementation: approved-plan-prs`, at most one per pass, with an attempt record that rotates walked drafts and skips delivered, material-change and non-gate-blocker heads until they move.
  - **Material change:** the `Material change:` gate in `build`; `fix` and `refactor` stop on a new third-party data transfer.
  - **Cleanup:** prunes implementation claims.
- **Test results:**
  - **Full CI-order run** before the review corrections: `pnpm test:preflight`, `pnpm agent:check`, `pnpm test` (8488 tests, 8390 pass, 0 fail, 98 skipped), `node build.mjs` and `pnpm test:distribution`, all passing.
  - **After the review corrections, targeted:** 28 affected test files, 2949 tests, 2948 pass, 0 fail, 1 conditional skip; `node build.mjs`, `pnpm agent:check` and `pnpm test:distribution` passing.
  - All runs went through the repository's T3 project runtime.
- **Pending post-merge criteria:**
  - Manual T3 acceptance run on GitHub and on Forgejo for the first acceptance criterion, per `docs/developer-guide/t3-acceptance-runs.md` (verifier: maintainer, recorded run) — run on 2026-12-12, partly covered ([evidence](https://github.com/sebastian-software/effective-flow/pull/973#issuecomment-7647676922)).
    - The same-login continuation passed on both forges with the fix from #984. The build merged with #973 had stopped before the entry gate on both, because `base-move-carry` rejected a plan PR without an appendix.
    - The different-login stop on Forgejo (`forge-approval-unsupported`) was skipped by maintainer decision and has no live evidence.
    - The run also showed that a PR body could enter an autopilot run through the open-PR lookup. #985 fixed this; the acceptance run was not repeated with it.
  - Recorded material-change scenarios in `evals/build-context`, plus `pnpm eval <tool> verify` for all five suites with freshness debt reported (verifier: maintainer, fresh agent sessions) — pending.
- **Review result:**
  - Two Node.js reviewer passes, one on the runtime and tests and one on the shipped prompt sources, then a full re-review and two floor-hit passes on the corrections.
  - All Critical and Important findings were fixed. Three Notes remain; they are offloaded to the external review report.

## Review findings

**Date:** 2026-12-11
**Reviewer:** effective-flow-nodejs-reviewer (runtime and tests; prompt sources; re-review and floor passes)

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    46 |
| Open / Not implemented |     3 |

**External review report:** `.effective-flow/review/review-report-2026-12-11-continue-approved-plans-through-autopilot.md`
