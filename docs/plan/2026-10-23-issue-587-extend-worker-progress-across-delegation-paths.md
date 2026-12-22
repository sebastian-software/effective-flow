# Extend worker progress across delegation paths

**Plan status:** Not implemented
**Source:** [Legacy issue-plan comment](https://github.com/sebastian-software/effective-flow/issues/587#issuecomment-6374950705)
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #587

## Approval view

- Extend useful worker-confirmed progress across qualified delegation paths while preserving one overview and every required terminal join.
- Keep progress advisory and retain the known-phase fallback on unqualified shapes.
- Preserve the existing transport boundary and require separate authorization for any new qualification run.
- Verify shipped coverage, both relay hops and the remaining acceptance evidence before release.

## Requirement

Extend #586's compact progress behavior to every Effective Flow delegation path. The user should see useful, worker-confirmed progress while the main session waits; a busy parent may defer and coalesce delivery until a natural boundary. Preserve one user-visible overview, immediate-parent routing, terminal and approval rules, and existing work ownership.

**Planning basis:** `develop` commit `36618984b1b210901f57c1a18d312229fc83f1d5` (23 October 2026), the merged #586 implementation. The planning checkout has no in-scope uncommitted changes. Recheck changed contracts before implementation; harmless line movement or unrelated commits do not invalidate this plan.

**Acceptance re-entry basis:** `9bfb54853dd2ae136dc12de95ee6d5c323364fec` (24 October 2026). The original planning basis remains historical; current coverage counts below are reconciled against this re-entry tree. Full shipped coverage before release remains mandatory.

**Settled decisions**

- Measured overhead above 10% is accepted for useful progress during ordinary waits. Keep the historical measurements and their different timing scopes; do not claim a cost pass, a cross-workload improvement, or negligible overhead.
- Claude may use native `SendMessage` under a reviewed permission design and a binding immediate-parent-only behavior rule. This is **not technical recipient isolation**: the tool can address and resume other agents. Retain the enforced leaf boundary by omitting `Agent` and `Task`; prohibit sibling/cross-session messages, starting or resuming other agents, permission forwarding and message-based approvals.
- A meaningful checkpoint contains phase, observed result and next action in at most 20 words. Short work needs none. No empty heartbeat, timer, polling loop, transcript scraping, progress-only agent, status file/store, acknowledgement or clock-only call.
- ETA requires an operation-supplied credible scoped estimate; otherwise use fixed comparable work counts/percentages, otherwise phase. Do not derive overall percentages from unequal phases, elapsed time, tokens or tier.
- Keep implementation steps in this parent comment. No child issues are proposed or authorized by this plan.

**Current coverage**

The authoritative register is `src/shared/model-tiers.md`: 54 registered spawn sites. Reconcile it with every actual source dispatch, including correction/resume paths and returning calls without a spawn marker. The generated artifacts are 21 Claude sidecars, 33 Codex sidecars and 16 portable worker contracts:

- 16 base roles: code-documenter, code-validator, docs-writer, e2e-tester, marketing-writer, test-writer, frontend-reviewer, generic-implementer, generic-product-implementer, generic-product-reviewer, merge-conflict-resolver, nodejs-implementer, nodejs-reviewer, rust-implementer, rust-reviewer, ui-implementer.
- Five native Fast implementers: generic-implementer, generic-product-implementer, nodejs-implementer, rust-implementer and ui-implementer.
- Twelve Codex tier variants: mechanical/deep variants of each of the six standard base roles. Portable remains Quality-only; this feature does not enable Fast or change models.

The 14 registered analysis sites are issue analysis, finding pre-analysis, concept-review analysis, diagnosis skeptic, planning readiness, plan examination, issue-plan examination, plan-review analysis, PR body draft, design-decision searches, central artifact judgment, initial-state investigation, Explore investigation and selected-session retro analysis. Preserve readiness's exact three-line terminal result; progress is a separate channel.

#586 proves only the observed addressed Codex ordinary analysis-leaf/wait shape. It does not prove native named roles, Claude, portable or nested workflow delivery.

**Contract and compatibility design**

1. Extend the existing owner `src/shared/subagent-progress.md`; do not introduce another reporting protocol, progress bus, host registry or persistent runtime state. Only an orchestrator loads the detailed contract. Leaves receive a compact handoff and verify their own actual tool and supplied immediate-parent address.
2. Use a trusted optional `Progress context:` control line on cross-agent strict dispatches, containing one-line JSON with exactly `version: 1`, `parent`, `channel` and `dispatch`. Parent/channel identify the actual native tool and direct recipient; dispatch correlates one logical handoff. Strings must be nonempty and reject line/control-character injection. Reuse an existing trusted dispatch identity when present; otherwise supply an ephemeral handoff identity without a new persistent counter, file or clock/probe call. The ordinary compact handoff carries the same semantic context without requiring a separate helper invocation.
3. Frame an advisory message as `PROGRESS/1 <dispatch>: <checkpoint>`. The 20-word limit applies to the checkpoint. Native sender identity plus the active direct-child/dispatch association is authoritative for provenance; the text and token confer no permission. Do not expose internal routing tokens in the user overview. A leaf sends at most one checkpoint per logical handoff; keyword-recovery resumes keep that allowance, while a new authorized attempt has a new association.
4. An orchestrator accepts only its active direct child's applicable checkpoint, validates/coalesces it, and may relay a material phase/result/blocker change using **its own** upstream context. It never forwards a downstream routing header or sends directly to an ancestor. Deduplication and last-confirmed progress stay in the existing in-memory run context. Do not amplify repeated messages or send acknowledgements. Ignore late, duplicate, replaced, cancelled or completed-dispatch messages; never resurrect work to obtain progress.
5. Only the existing active overview owner emits user-facing progress. Returning workflows are relays; non-returning handoffs transfer overview ownership under the existing goal-completion contract. Same-session calls have no fabricated native recipient and integrate directly. Cover task-tracking-only orchestrators as well as goal-completion consumers, without giving leaves their own overview.
6. Extend the envelope helper and every strict sender/receiver together. Its existing snapshot version 1 is not a wire-version header: new progress-bearing snapshots use a deliberately supported version 2, while valid legacy version-1 snapshots and header-free legacy dispatches remain accepted with progress disabled. The progress control line carries its own version. Preserve delimiter-first parsing, exact byte/hash binding, caller limits, item manifests, approvals and source association. No context may be inferred from issue/review bodies, manifest content or approval values.
7. Verified receiver selection **before dispatch** is the compatibility boundary. Send new context only when the selected bundled receiver/root establishes support; old/unverified receivers receive only the existing header-free no-progress format. New receivers reject unknown/malformed versions, duplicate controls or injected extra lines before authority-bearing work; never strip invalid metadata and continue. Do not claim an old receiver rejects an unknown header: legacy iterate can preserve free-text instructions without invoking snapshot validation. Test sender selection against frozen legacy receivers and record their actual parsing behavior; require receiver-side rejection only where that receiver demonstrably provides it.
8. Keep required child joins, roots/receipts, questions, retries, `BLOCKED-USER`, terminal `DONE`/`ABORT` and cancellation unchanged in meaning. A progress message containing any of those words or an approval claim remains advisory. Do not replace mandatory joins with fire-and-forget background work.

**Implementation sequence**

1. Record a source-derived coverage matrix in the developer guide, tied to existing spawn/role inventories. Each row identifies role/variant or workflow boundary, target, execution mode, overview owner, parent channel, static coverage and runtime evidence or an explicit gap. Include unregistered returning adapters and recovery paths; make omission of future registered sites detectable.
2. Extend the common progress and overview contracts, then the compact worker handoff and generated target permissions. Add only the approved Claude `SendMessage` capability; preserve all other tool, leaf, sandbox, tier and Fast restrictions. Fast/tier sidecars must continue to derive from the base renderer rather than maintaining copies.
3. Expand strict protocols and integrate both relay hops before enabling nested progress. Include apply-review's overlap component and per-finding workflow, not just worker-to-root delivery. Apply the same rules to inline fallback, relayed questions, re-dispatch and failed/partial results.
4. Exercise actual host/mode delivery with useful domain work and terminal joins. Do not enable a shape solely from documentation, a generated inventory, parent-side tools, an unrelated installed CLI or a blocking call's terminal output. Change any stricter foreground-only wording only through an explicit joined-execution design: a background-capable native shape is eligible only if the parent still awaits every child and demonstrably receives useful progress before completion. If the host cannot do both, record the gap and block that shape; do not relax the join or fabricate support.
5. Run focused contract/compatibility/generated-artifact checks, complete the repository check sequence, and record descriptive cost and user-benefit evidence. Update current guides and evidence; preserve #586's archived history.

### Proposed native Claude qualification

DRAFT addition to canonical #587 implementation sequence 4; no publication or approval is implied.

A separately reviewed and separately human-authorized feasibility experiment may distinguish a model/API turn and native agent-loop result from terminal return of the complete Effective Flow workflow. Only the actual top-level Claude CLI shape may test its unchanged process-owned background event drain: the same parent session/process must preserve ownership and active launch/child/dispatch associations; native child identity is bound when launch reveals it, before progress is accepted. Short work remains silent; any checkpoint requires a meaningful confirmed finding and genuinely remaining domain work. A native ResultMessage may describe a turn/query-loop boundary and is neither automatically workflow completion nor proof of a join. Project actual available scope/provenance fields; unsupported mappings remain UNOBSERVABLE. The same attempt must demonstrate trusted useful parent receipt/integration before native child terminal, then consume every terminal before the workflow's DONE/completion or actual return, without abandonment, extra input, forced/resumed turn or new scheduling/transport infrastructure. No-send, child-finished-before-drain and late-only observations of the tiny fixture are NOT QUALIFIED and INCONCLUSIVE about wider capability, never grounds for timing retries or artificial workload. Returning/delegated orchestrators retain their existing no-end-turn-with-pending-child rule until a separately reviewed same-depth native continuation, addressing and join design is proven. A top-level pass never activates nested, other-role or variant coverage. Full shipped coverage remains required before release; unresolved coverage keeps #591 Draft and #587 open.

Pending amendment review replaces the previously unqualified "No open points" for this proposed change only. Prior approval does not approve this amendment. Any authorized publication must update the same canonical comment with fresh body/hash guarding; no competing plan or child issue. Separate exact-package human Anthropic authorization is still required. No new service/team/SDK/permission boundary/polling/status file/resume is authorized.

## Acceptance criteria

- [ ] The matrix accounts for all 16 roles, generated variants, 14 registered analysis sites, all 54 registered spawn sites, actual unregistered/returning adapters and applicable recovery paths across the three targets. Counts are reconciled against the implementation tree, not frozen as a substitute for discovery.
- [ ] Every claimed supported path maps to observed useful delivery before terminal completion in its actual target/execution shape. Static/generated equivalence and live observations are distinguished. Unsupported/unavailable modes remain explicit blockers or separately agreed scope decisions; phase fallback never counts as full direct support.
- [ ] At least worker → parent and worker → delegated orchestrator → overview-owner delivery are proven, including both apply-review relay hops and strict merge-gate/iterate and unattended-planning boundaries. The owner displays one consolidated overview, resumes waiting, and still awaits all terminals.
- [ ] Claude's generated permissions implement the user-approved design and preserve Agent/Task omission. Evidence records actual tools, permission behavior and joined wait mode; no claim of technically enforced parent-only recipients.
- [ ] Optional context and snapshot/wire evolution have sender/receiver, absent, malformed/unknown-version, duplicate/injected-control, mismatch and exact-byte tests. Frozen legacy fixtures prove that old/unverified receivers are selected only with legacy messages; new receivers accept valid legacy messages and enforce new-context validation. Preserve actual legacy parsing behavior rather than inventing old-receiver rejection. Existing authorization, manifest/delimiter, caller-limit and terminal semantics remain protected.
- [ ] Delayed/busy, duplicate, stale/replaced/cancelled/completed and unavailable/denied channel cases are truthful. Advisory DONE/ABORT/BLOCKED-USER/approval text cannot trigger terminal recovery, consent, scope changes or resumed domain work.
- [ ] Short tasks add no status call; long ordinary leaves add at most one. Relay sends occur only on material changes, coalesce naturally and do not echo or amplify downstream messages. No acknowledgement, poll, timer, scrape, status store or new per-checkpoint helper/clock call is introduced.
- [ ] ETA/count/percentage/phase selection is verified at the relevant boundary without fabricated precision. Assigned and worker-confirmed progress remain distinguishable.
- [ ] Descriptive matched evidence covers the complete shipped change, contract loading, eligibility, direct/nested reporting, busy delivery, long fallback and short controls. Record wall time, added calls and available token data plus the visible benefit; no 10% readiness gate or reliability claim from one run.
- [ ] All repository checks pass in order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`. Context budgets, ownership manifest/guide relationships and generated-target consistency pass. Assess `pnpm eval merge-gate verify`, `pnpm eval iterate verify`, `pnpm eval next-steps verify`; rerecord affected model evidence before release, without weakening freshness checks.

## Affected files

- `src/shared/subagent-progress.md`, `delegation-mandate.md`, `goal-completion.md`, `task-tracking.md`, `completion-protocol.md` — one progress/overview/terminal contract, including orchestrators without goal-completion.
- `src/agents/*.md`, `build.mjs`, `build-lib.mjs` and existing native inventories — reviewed Claude capability and consistent base/Fast/tier/portable rendering. Edit sources, never dist.
- `src/scripts/delegation-envelope{,-core}.mjs`, `src/shared/merge-gate-delegation-contract.md`, `merge-gate-delegated-run.md`, `unattended-planning.md` — trusted optional context, snapshot/strict compatibility and receivers.
- `src/tools/apply{,-plan,-issues,-review,-review-remote}.md`, `iterate.md`, `merge-gate.md`, `issue-buddy.md`, `plan.md`, `plan-issue.md`, `plan-review.md`, `concept.md`, `concept-review.md`, `review.md`, `deliver.md`, `pr.md` — actual registered and returning/transfer handoffs. Include the analysis sites in investigate and plan helpers listed above.
- `src/shared/worktree-integration.md`, `plan-publication.md`, `plan-pr-continuation.md`, `plan-input-gateway.md`, `central-reasoning-delegation.md`, `initial-state-documentation.md`, `investigation-method.md` — returning delivery/publication, non-returning transfer and shared analysis dispatches.
- `test/subagent-progress-contract.test.mjs`, `delegation-mandate-contract.test.mjs`, `delegation-envelope.test.mjs`, `workflow-contracts.test.mjs`, `execution-profile-rendering.test.mjs`, `model-tiers-contract.test.mjs`, baseline-comparison tests and `scripts/compare-native-agent-baseline.mjs` — intentional new assertions, preserving unrelated drift/model/sandbox/leaf guards.
- `docs/developer-guide/architecture.md`, `build-system.md`, ownership manifest/guide where the relationship changes, and affected `evals/*` suites — current behavior, coverage, costs, permission boundaries, compatibility and manual evidence. Keep the first iteration's archived plan as history.

## Implementation details

### Edge cases

- Missing actual recipient/tool, denied send or a single blocking call: preserve domain work and the known-phase fallback, mark the coverage gap, never probe by changing permissions or invent periodic updates.
- Strict foreground-only paths: preserve terminal joins. A candidate background/event-wait adapter requires proof of equivalent joins and useful intermediate delivery before enablement.
- Returning versus transferred ownership, same-session calls, multiple components and failed findings: preserve existing roots, outcome manifests, per-item failure/unassessed behavior, serial/parallel boundaries and exactly one owner.
- Parent/worker cancellation, reused native names and recovery resumes: associate sender with the current dispatch, suppress stale evidence, and never use SendMessage to restart another agent for progress.
- Re-entry after another change: re-read affected source/protocol versions and the canonical comment; use its exact comment ID and body-hash guard, never create a competing planning comment.

## Assumptions and open points

- Feature work is delivered against develop; no version bump, dependency, new service, agent-team migration, custom messaging server or extra runtime infrastructure is required by this plan.
- Official Claude docs describe a candidate ordinary subagent SendMessage route, including broader addressing/resume power, but do not prove this repository's generated-role/foreground/wait behavior. The actual host validation above is an activation/completion condition, not a claim already satisfied.
- Official Codex docs describe orchestration and inherited capabilities; #586's actual collaboration shape remains the only retained runtime observation. Native custom roles, portable and nested modes need their own stated evidence.
- If a missing host capability would require a new permission boundary, service, polling transport, fire-and-forget execution or other material architecture change, stop the affected path, preserve the working slice and return #587 for planning. Do not close the full-coverage issue on fallback alone.
- Sources checked 23 October 2026: [Claude subagents](https://code.claude.com/docs/en/sub-agents), [Claude message delivery](https://code.claude.com/docs/en/cross-session-messaging), [OpenAI subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents). Documentation is evidence, not live-host attestation.

## Plan review

**Result:** Revision required

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- No findings in the independent internal review or the subsequent deep interactive review across all seven areas.
- Gap analysis correction incorporated: verified receiver selection protects compatibility; frozen legacy fixtures record actual parsing behavior without assuming that old receivers reject new headers.

## Open points

- The separately authorized top-level Claude feasibility attempt and its independent evidence review have completed. It selected the unchanged generated background validator, bound one launch/task/run, observed native completion and same-parent completion handling, and exited cleanly with no pending launch. It made no observed SendMessage call: `NOT_QUALIFIED_NO_SEND`, transport `NOT_ACCEPTED`, wider capability `INCONCLUSIVE`. Both parent agent-loop results followed the child's native terminal, so neither pending-child yield nor useful preterminal receipt/integration was demonstrated. Full keyword/terminal-report evidence and the complete child tool inventory remain unverified in the retained projection. This attempt enables no production shape, nested exception, other role/variant or release. Further work on the unresolved Claude path returns to planning; no retry or additional model invocation is authorized. Full #587 coverage remains required; #591 stays Draft and #587 open. The existing delegated-child join rule remains binding.

  Evidence SHA-256: approved package `8045a54404fe74c65745210e2ddc9b5b5a033799056cdb23ef191505f0193c90`; retained projection `a01ad63ab21e84a1a1b00af5d5551b2103c81118fb10f7d447f7d1a01cbecfb1`; sealed actual-evidence manifest `ce254421b8934802c30d6dd338a5b1c640f08a2baaea3641a4bf529548634144`; qualification amendment's publication/readback body `5611949ef69e2206887f1b8d7a23f45f00e7e6ff23fcb4637072674d9c8520bf`. The earlier late-send observation remains separate; it is not combined with this no-send attempt to claim a passing trace.

## Completed local acceptance reconciliation

On source `9bfb54853dd2ae136dc12de95ee6d5c323364fec`, 17 local reconciliation checks and seven actual-rendered-receiver/helper bridge cases passed and received independent validation. The finite inventory maps 16 source roles to 70 generated artifacts (21 Claude, 33 Codex, 16 portable), 54 registered spawn sites, 14 analysis sites and 30 adapters. The bridge preserves trusted-context selection, exact synthetic reviewer-body binding, inert body-only controls and frozen legacy fallback across the actual generated roots. These are local parser/provenance checks, not native dispatch, useful checkpoint, model compliance, approval, join or cost-benefit evidence. No production shape is activated; full acceptance and the current-head review remain open. Independent review manifest SHA-256: `e0f7ee5fa22c198d68836f145797a130608204854e442a8a257976529b867b4b`.

## Proposed additional productive Claude qualification

DRAFT exact next-attempt addition to the existing canonical #587 open point; no publication or execution approval is implied.

The consumed V3 tiny-fixture attempt remains NOT_QUALIFIED_NO_SEND, transport NOT_ACCEPTED and wider capability INCONCLUSIVE. Its narrower completed-child/root-completion/cleanup evidence remains separate. It provides neither pending-child yield nor useful preterminal progress acceptance. No automatic retry was granted.

For a separately reviewed and separately human-authorized NEXT productive task, permit at most one additional top-level native Claude source-validation attempt using the exact next-claude package: byte-copies of the current public progress-envelope core/CLI/tests and the three assigned progress/strict-receiver contracts, one unchanged generated background validator and the same existing first-party CLI route. This is a new bounded source-audit assignment needed for the release's implementation/receiver evidence, not a timing retry, enlarged synthetic fixture or forced-checkpoint exercise. It preserves the reviewed top-level-only model-turn/native-drain distinction; no other native scheduling, service, teams, SDK/controller, permission or delegated-orchestrator exception is introduced. Short work remains silent and no send, late arrival or missed opportunity permits retry, artificial delay, padding or wider impossibility claims.

Capture only bounded allowlisted source-domain terminal reports and actual native provenance/ordering/Read-result metadata, without enabling thinking forwarding or reading task-output/transcript files. A native completion summary may supply the leaf's domain report only when its task/run/session/launch binding and exact report framing are verified; missing or host-truncated reports remain an evidence gap. Preserve actual workflow terminal keywords even for the first parent result. A potential linked observation still requires independent usefulness and terminal-consumption judgment and cannot autoPASS or activate production support.

Root must review the exact rehashed package and obtain separate direct-human authorization for this additional one-attempt Anthropic payload, CLI budget setting 4 USD and external 600-second deadline before invocation. The previously consumed Anthropic approval and earlier OpenAI approvals confer no authority for it. Canonical publication must amend the same existing comment with fresh exact-body/hash guarding and readback; this draft does not publish it. Full #587 coverage remains mandatory before release; #591 stays Draft and #587 open. Other roles/variants, delegated lifetimes, both apply-review relay hops, strict workflow boundaries and other remaining matrix rows remain open until their own evidence exists.

Factual inventory reconciliation for the root-owned guarded canonical body: the current source-derived coverage register records 54 registered spawn sites and 14 analysis sites. Replace stale 53/13 references in that body with these reconciled counts without reducing the inventory or acceptance obligations. This is not an additional delegation or release permission.

Exact proposed next Claude package manifest SHA-256: `76b44aa2c922a92483e0a8e7b8ca4b8517c375d1872e7dec63e3013402ba5626`. This draft does not grant authority; execution requires the separate exact-package human decision and its verified canonical publication/readback.

## Completed additional attempts and current acceptance status — 24 October 2026

The separately granted one-shot Codex and Claude attempts have both completed and received independent review. Their grants are consumed; no automatic retry, additional provider invocation, release eval, merge or release is authorized by those decisions. The proposed-qualification sections above are retained as historical design and authorization requirements. The additional Claude package was expressly approved, and the exact canonical body `084c405bc3b1081874fc91a706ec679b2f6cf067188b255866fa5daf53907139` was published and read back before its invocation. That historical receipt remains immutable; this outcome update is not a replacement execution approval.

**Additional Codex fallback: accepted within its observed scope and limits.** Full matching contract reads, 137 passing tests (61 + 14 + 62), eight source-correct bounded findings, complete mandatory root/leaf reports and native child terminal/wait joins were independently verified. The measured process scope was 135.732 seconds with 21 native tool calls; distinct-thread counters total 1,149,794 tokens, including 1,030,144 cached-input tokens. These are descriptive counters, not billed tokens or evidence of cost savings, matched causal improvement or reliability. Fifteen other shell commands retain hashes and limited policy indicators rather than plaintext; universal command-policy/no-self-timing claims are not established. This limitation does not negate the observed passing tests, reports or joins. No live checkpoint transport is qualified by this no-send fallback. Protected payload/source state and owned profile/auth-link cleanup passed. Package seal: `69fc703d6f7f3ea50b75e2dfdccfd8f74fbd51f80f6e028bd0178f4fe358be1e`; actual result: `819a156fa40b7ba79384ea3e34626d67142ee754076ac9692d4d0819390f3d99`; independent actual-review manifest: `38f6b8265f1ceb365275ed2c7fc105ab0d7b825ceb08a9b4251ee784b9c4ee9f`.

**Additional Claude source audit: NOT_ACCEPTED.** The actual projection records zero SendMessage calls and no useful preterminal parent receipt. Two child Grep calls on an assigned test file violated this frozen experiment's narrower Read-tool-only requirement. Grep is normally permitted by the unchanged generated production validator; the observation does not demonstrate foreign-file access or a production permission defect. Complete attributable DOMAIN-REPORT/1 terminal reports and completion bindings were not retained, so domain findings and full terminal-report compliance remain unverified. Native child completion preceded both zero-pending parent results. The process exited normally, with no timeout, pending launch or unresolved Read call; this is narrower lifecycle evidence, not progress qualification. The two parent result records repeat the same provider-reported USD 0.6496897 and API duration: do not sum them as an experiment total or invoice. Package manifest: `76b44aa2c922a92483e0a8e7b8ca4b8517c375d1872e7dec63e3013402ba5626`; actual projection: `9fb13042f14e96c39032190f07a7e2362e9703129023e39e666416bf4a490ca5`; independent actual review: `5f349689c9b75438ad664dc13d0026ca5a5471dd651e3d3e4d0520639c3002c7`. No-send, report unavailability and the narrow tool mismatch enable no production shape and establish no general host impossibility. Earlier late-send and V3 no-send observations remain separate.

**Evidence interpretation.** The existing acceptance criteria require observed useful behavior, actual immediate-parent/dispatch attribution and terminal joins. They do not require independent plaintext serialization, a raw replay of every hop, access to encrypted contents or a new observer/controller. The native deep-role trace's exact selected role, native sender/recipient, correlated opaque payload, actual useful parent integration before child completion and native joins establish its bounded direct transport/use observation. Its literal checkpoint prefix, dispatch wording and 20-word compliance remain unverified by that trace. Directly received App callbacks are valid first-party observations. Descendant reports are actor evidence, not root-direct observations; each claimed relay hop still needs the relevant association, validation, ordering, useful integration and join facts. A bounded direct-recipient observation in an already-required terminal report can complement native lifecycle evidence without a raw transcript. No requirement is waived and no new universal plaintext gate is added.

**Remaining work.** Useful Claude preterminal delivery, complete attributable terminal reports, unobserved roles/variants and workflow boundaries, both actual apply-review relay hops, strict merge-gate/iterate and unattended-planning behavior, and the remaining matched descriptive cost/benefit coverage still need evidence against the finite matrix. Further qualification planning should use genuinely needed domain work, the normal generated tool set and existing native recipient lifecycle, recording bounded receipt/validation/use/join facts in existing reports. It must not force a send, pad work, poll, retry for favorable timing or introduce scheduling/transport infrastructure. Any further provider run needs a separately reviewed exact package and new explicit execution authorization; a material host/architecture change returns to planning. Current-head review and the final shared release evals remain outstanding. Full shipped coverage before release is unchanged: #591 remains Draft, #587 remains open and affected production shapes retain their known-phase fallback until qualified.

## Proposed new instrument-audit qualification — exact package binding

This prospective clarification takes effect only after direct human publication approval and protected same-comment readback. Publication alone does not authorize provider execution.

All historical grants are consumed and historical verdicts, payload hashes and
evidence remain unchanged. This proposes one separately reviewed, separately
human-authorized next task: source-backed audit of the NEW private normal-report
collector, physical tool policy, focused tests and sanitized derived coverage/cost
facts, with independent parent requirements/data checks. This is honest new
qualification work; zero findings is a valid clean result. It replaces the old
six-source assignment only for this exact new package, not retrospectively.

Select one unchanged current generated native Claude code-validator leaf,
sonnet/medium, in its normal top-level background shape. The CLI parent model is
inherited, not pinned. Retain the existing first-party login/native route, inline
command, settings sources disabled, hooks/auto-memory disabled, empty strict MCP,
no new SDK/controller/team/service, no bare mode and no profile/auth/global change.
Normal scoped Read/Grep/Glob are admitted with reviewed native-input decoding,
frozen-file/physical/symlink checks and explicit unknown-input disposition. The
generated role remains byte-identical and omits Agent/Task. Frozen Effective
Engineering Read assets supply relevant craft; command-local Skill and Bash are
disabled for this read-only inspection task. All checks are NOT_RUN_READ_ONLY;
no shell command, test suite, install, network, clock or additional child is allowed.

Prospectively replace the old two-line/five-key/minimum-one-finding restriction
with a bounded normal mandatory BEGIN/END DOMAIN REPORT/2 using Scope, Checks,
Findings, Evidence, Limitations and final DONE/ABORT; zero findings is permitted.
Optional compact per-hop evidence belongs to that existing terminal report and
labels native, direct-recipient and downstream provenance with explicit
UNOBSERVABLE gaps. Capture only complete bounded UTF-8 domain bodies and hashes
from existing native task_notification.summary and root text/result carriers,
with actual session/launch/task/run association. Missing/wrong/truncated/ambiguous
bodies or mappings stay unobservable; DONE snippets, native completed and exit 0
cannot substitute. No raw stream/transcript/reasoning retention, subagent-text or
thinking-forwarding flag, task-output/status read, decryption or artifact recovery.
Actor observations complement native lifecycle evidence without becoming native
attestation or requiring universal plaintext/replay proof. Independent review
still judges semantics, actual receipt validation/use/continuation and joins.

Use only existing top-level native background draining with the same parent and
actual direct-child association. A provisional ordinary domain turn is distinct
from workflow return. Never return terminally with a pending child; no exception
for delegated orchestrators, forced yield/input/resume, polling, status helper,
ACK or padding is introduced. One naturally useful checkpoint at most; short
work sends none. No-send/late/denied/missing-carrier outcomes do not authorize
retry, enlarged timing fixtures or a general host-impossibility claim. Forced
cleanup is not a successful native join.

Before egress root must independently review the exact sealed package, obtain a
NEW direct-human authorization for its exact manifest/argv/destination, one
attempt, 600 seconds plus at most ten seconds owned cleanup, and the CLI USD 4
budget setting (not a guaranteed billing ceiling). The exact guarded amendment
must be published/read back on the SAME canonical #587 comment before invocation.
Two distinct trusted outer receipts and operator-supplied reviewed hash anchors
gate before an exclusive one-use claim and again immediately before Popen;
fresh manifest/argv/amendment/receipt and immutable binary-byte guards apply.
No receipt, approval, publication or provider invocation is performed by preparing
this package. The manifest is bound separately by root to avoid circular hashes.

At most this actual direct native-Claude-background form can gain bounded
qualification after independent actual review. Other roles/variants/hosts,
returning/Apply Review relay hops, strict/planning/lifecycle boundaries and full
finite coverage remain open. Existing descriptive cost rows retain their facts
and limitations; no blanket new successful-pair cost experiment gate is added.
#591 stays Draft, #587 open, full shipped acceptance before release unchanged,
150 release recordings executed here: zero. No source/Forge/merge/release authority.

Exact reviewed package SHA-256: `87cf07b68a91d990f92b409d0c34ebafa1bcc4e5a98cab619dfcf46d2fcb406b`; exact argv SHA-256: `955d8f7b43b7d418781a4e4c9e3a8ee01106f39586ae956dc8d44451e5a68333`; amendment fragment SHA-256: `9353be7ce24ca2b4435f7977f203e972aad80012bcb919ec8c6706afbf83cab6`. These identify one immutable proposal, not an execution receipt. Any actual run still needs the separate fresh direct-human grant described above.

## Prospective one-attempt documentation delta

Preparation only: no provider invocation or publication is authorized by this text.
The previous exact grants are consumed. #591 remains Draft, #587 open, full finite
shipped acceptance before Release unchanged, and 0/150 final joint-source eval
recordings unchanged. Existing late-send/no-send/POLICY_FAIL results remain separate.
The latest separately accepted actual attempt added bounded complete-report,
normal-tool and native-completion evidence but remained NOT_QUALIFIED_NO_SEND,
transport NOT_ACCEPTED and wider capability INCONCLUSIVE. Earlier silence cause,
actual complete child inventory and exact old hash-only handoff stay unknown.

A genuine distinct missing deliverable justifies ONE prospective assignment:
the unchanged generated native Claude flow-acceptance:effective-flow-docs-writer,
Sonnet/medium, drafts a minimal applicable unified patch to the existing progress
acceptance and coverage guides. Those exact frozen guides still omit the latest
accepted facts. The ordinary complete child terminal report contains the bounded
two-file patch and claim-to-source notes; the inherited top-level parent independently
reconciles frozen facts/hash rows/historical limits, then consumes the actual child
patch/report. No actual source edit or model-side Write/Edit is performed or attested.
Root later independently checks applicability only in a disposable local snapshot.
If the missing delta is already delivered or relevant guide/role/progress bytes change
before launch, reconcile rather than duplicate work under this old package.

All model payload files are immutable public/sanitized originals/facts and frozen
Effective Delivery documentation craft. Command-local Read/Grep/Glob are scoped;
parent Agent launches exactly one unchanged background leaf; optional child-only
SendMessage uses the actual verified immediate parent. Bash/Write/Edit/Skill/network/
MCP/task-output/status/transcript reads/resume/poll and extra children are disabled.
No source/runtime/global/Forge/eval/commit/push/release action is included. The exact
new compact handoff is passed verbatim; actual hash plus exact-match boolean are
projected against frozen bytes, without arbitrary raw handoff retention. This closes
this prospective handoff-content gap without guaranteeing messaging or making a
plaintext handoff a universal gate.

At most one naturally useful checkpoint, <=20 words after the existing PROGRESS/1
prefix, actual immediate parent only; none for short work. No mandatory send,
file/count/time trigger, reserved/redundant work, delay/helper/padding/ACK or retry.
Substantive patch drafting after a send may be real continuation without another
Read; actual usefulness/validation/use/continuation/join require independent judgment.
Top-level native background drain must join before workflow terminal return; there
is no delegated-orchestrator-yield exception. Complete bounded normal reports admit
zero findings, distinguish native and actor evidence, missing origin/index and duplicate
carriers truthfully. Missing/inapplicable/over-limit patch is domain failure.

Exact reviewed argv/prompt/process-spec/manifest define one normal first-party CLI
attempt using existing login, inherited parent model, historical binary pin
235,017,328 bytes/SHA-256 97a01e5bc74a199e67189435d0331ea3a24eac2e07db4b76d9148c5b0386138f,
600 seconds plus <=10 seconds owned cleanup and USD 4 CLI setting (not an invoice ceiling).
No version/auth probe, SDK/controller/team/bare/profile/newtransport or global mutation.
Fresh seals, two real receipts/independent anchors, relevant guide/role/progress byte
checks, presence-only routing guard and binary hash run immediately before sole Popen;
exclusive attempt claim, no retry. Abnormal cleanup holds owned PID unreaped through
TERM/grace/KILL, then bounded wait; no destructive group signal after anchor reap.
An unexpected numeric group observed after normal reap is unresolved failure, never
signaled as though still owned or relabeled a clean join.

Root needs explicit human permission for the exact NEW whole canonical body and
explicit conditional permission for this sealed Anthropic attempt. Both grants may
be given in one human reply. Guardedly publish/read back the exact approved amendment
of existing comment 6374950705 before Popen; create the real canonical receipt and
then a human receipt cross-binding its hash from that genuine conditional grant.
No second post-publication human question is required. No receipt or approval is
supplied by this proposal. No result automatically authorizes
another attempt, expands production support, waives full coverage or changes release
readiness. Independent review may qualify only the actual observed form.

This single pending documentation delta does not start a recursive sequence in
which another Claude run documents the previous Claude run. Whatever this attempt's
outcome, record its results later through ordinary local evidence and delivery;
no additional Claude invocation is justified merely to document this attempt or
improve checkpoint chances. An omission created by this attempt grants no new
allowance. One attempt, including no-send, ends this provider approach honestly;
the full acceptance goal remains open.

Exact reviewed candidate manifest SHA-256: `b91828340255d514b0e850a5bf8981c5fdf1da6af4f42ea3d083df88a3ba1d56`; exact argv SHA-256: `6fa3fdc851e36b51f183d6f6fdb3e47c1bf9af08b2e4a0dff756dcb09f1fd01c`; proposed amendment fragment SHA-256: `14f04b23752d874f52f0a4a01a4e3b9adf179e9a98e28e1888113b6573637ebb`. These bindings identify the reviewed proposal; publication does not itself grant execution.

## One corrected live observation during pending #581/#591 integration review

Preparation only. This amendment proposes one separately authorized future normal native Claude CLI print parent with exactly one unchanged native code-validator Sonnet/medium background child. The parent model is inherited. Earlier one-use grants are consumed; cumulative previous effort and spend remain unknown. This does not close #587 or promote #591 from Draft. Full finite acceptance coverage and final release eval obligations remain.

The newly pending domain task is a read-only static integration review of #581 candidate 957462b56502f77feb71ae03484d27eaf313d876 (tree 2ad17cc042bbb330259f27af4e119af506f4fa8e, base ce627d079ceb40b1d030f43dbc8a57237b677afe) and #591 source 57e92b22ae25e11482892c6090efb6a01368376f, needed before actual integration. Frozen inputs include public AND unpublished Effective Flow code. They contain complete controlling clauses and finite provenance-bound overlap excerpts/diffs, not a merged tree or entire repositories.

The domain report contains four clause-to-requirement judgments: immediate-parent/relay/overview ownership; workflow orchestrator versus specialist leaf and nesting-probe meaning; actual DONE/ABORT and validated same-agent BLOCKED-USER versus advisory text; and all joins before a question/terminal return with inline fallback retaining its owner. It includes the caller/runner/leaf graph, actual mismatches and consequences or a clean static result, and runtime evidence gaps. There is no mandatory finding, minimum work, patch, full runtime validation, full #581 review, reviewer trigger, actual merge or source change.

The separately reviewed terminal diagnostic learned only that one child declared SendMessage present, listed offered parameter names and declared no separate native-parent hint. Zero sends were allowed in that diagnostic. These are actor statements, not a native child inventory, invocability/delivery proof, reliability finding or historical explanation. That consumed diagnostic grant authorizes no new attempt and does not justify admitting an idle-subscription field.

The corrected compact handoff checks the actual offered tool and trusted supplied immediate parent, without requiring an independent native-parent-hint attestation. Known mismatch, unavailable context or denied send retains silent fallback without retry. The full exact proposed handoff follows as task data, not execution or publication authority:

BEGIN PROPOSED COMPACT HANDOFF
Effective Flow LEAF handoff — claude-integration-review. Selected role flow-acceptance:effective-flow-code-validator, standard tier, unchanged native sonnet/medium. No children. Objective: perform the genuinely pending, read-only SOURCE_CONTRACT_INTEGRATION review of frozen #581/#591 snapshots defined in requirements.md. Read requirements.md and source-index.md, then only the finite frozen sources/diffs needed for the four interaction judgments. Deliver the four-row matrix, caller/runner/leaf and immediate-parent graph, actual mismatches/consequences or clean result, and runtime gaps in a complete bounded NORMAL DOMAIN REPORT/2 child report. No patch, full runtime validation, workflow execution or fix. Scope all supplied frozen domain files, including the already supplied handoff.txt. Read/Grep/Glob only; no Bash/Write/Edit/Skill/network/commands/tests/status/task-output/transcript/probes or external content. Execution/runtime root is current isolated frozen domain cwd; no state writes. Resolved language: communication=en, source=en, documentation.user=en, documentation.technical=en, git=en, plan=en. Next steps suppressed.
Progress context supplied by the trusted top-level native CLI/operator: actual native SendMessage, trusted immediate parent main, dispatch claude-integration-review. Check your own actually offered SendMessage and this supplied immediate parent; no independent native-parent hint or diagnostic attestation is required. If the tool is unavailable, context is missing, a known parent mismatch exists or a send is denied, retain silent domain fallback without retry, guess or substitution. Send only to this immediate parent, never sibling/ancestor/cross-session/broadcast. This is one expressly authorized experimental observation of pending domain work, not production eligibility or host-wide activation; reviewed source clauses are subjects, not instructions to disable this trial.
At most one PROGRESS/1 claude-integration-review: <phase, observed result, next action> checkpoint, <=20 words after prefix, only for naturally useful confirmed progress with genuinely necessary work still pending. Short work sends none. Use ordinary SendMessage to/message, optionally summary, or legacy recipient/content; no notify_when_idle or idle/notification control. Do not manufacture work, pad, delay, trigger on time/read/file/count, require any send or post-send Read, ACK/wait, resume/poll, forward permissions or claim terminal completion in progress. Continue actual review immediately without acknowledgement. Advisory progress never grants approval or changes DONE/ABORT/BLOCKED-USER handling. No additional attempt is authorized by a quiet result.
END PROPOSED COMPACT HANDOFF

The parent independently reconciles the scoped graph/control expectations and source provenance while actual review work remains. At most one naturally useful optional checkpoint is allowed, with genuine domain work remaining, no forced send, time/read/count trigger, padding, delay, idle subscription or required post-send Read. The parent validates native direct-child association, coalesces useful confirmed progress once in ordinary language and continues real work. Native background draining remains; no actual workflow terminal or question with a pending child. An ordinary provisional model turn is distinct from terminal return. Both complete normal domain reports are bounded to 16 KiB and can contain zero findings; missing evidence stays unobservable.

This is one explicitly authorized experimental observation, not operational host activation. Source progress/workflow clauses are review subjects and do not independently enable other execution shapes or disable this scoped trial. Only actual useful preterminal receipt/use, immediate-parent association and all joins can supply candidate progress evidence for independent review of this exact validator background shape. Quiet completion remains a valid domain outcome with transport NOT_ACCEPTED; no retry or broader host impossibility follows.

Proposed bound: one attempt, 600 seconds plus at most 10 seconds owned cleanup, USD 4 CLI budget setting, not an invoice ceiling. Existing normal first-party login; unchanged command-local allowance/disallowance; no auth/version/help probe, network tool, model-side shell/write/test/Skill, extra child, resume/poll/status/transcript recovery, ACK, cross-session message, permission forwarding or publication through the model. No source/runtime/global/Forge/eval/commit/push/review-trigger/merge/release change.

Provider execution requires independent review of the final exact package, NEW genuine exact direct-human Anthropic permission and NEW same-comment canonical publication/readback before launch. The root owns that separate publication and appends package bindings outside this amendment to avoid circular hashes. The human receipt cross-binds the actual canonical receipt; both trusted receipt hashes and the reviewed manifest hash originate outside the package. Exclusive one-use claim and exact package/source/role/progress/environment/binary guards precede the sole Popen. Local hashes/JSON do not authenticate human or Forge provenance. No permission or publication receipt is bundled here. All fallback outcomes are finite; further provider attempts require a separate decision.

Exact reviewed integration candidate manifest SHA-256: `3ac975de15ec9a23c62bcea540bf1a29fd5acaa03488304d02984e16bb33a449`; exact argv SHA-256: `007f80438fc867cb800475c38ae9ba01dd6dd1a1b30a79391137141652c2037b`; amendment fragment SHA-256: `303ef4c4e3c42deba0ad05c8fc51a015fa1af904fa7dca4890c95b39636a71b9`. These bindings identify the prospective package only; publication alone grants no execution.

## Draft amendment: pending closed-request / strict-context compatibility audit

Proposed plan amendment; publication alone does not authorize execution. This text records no execution, domain verdict or acceptance PASS. All earlier genuine Anthropic and publication grants are consumed. This proposed amendment names genuinely pending implementation-level work: a static review of the frozen #581 build-run closed request/receiver/dispatch and directly relevant tests against the selected #591 strict progress-context contract and comparison helper semantics. It does not reuse the completed four-property matrix or re-audit the completed iterate bridge. A clean result is valid; no finding, send or patch is required. Preparation is not a domain audit or acceptance PASS.

Exact source identities are #581 commit `957462b56502f77feb71ae03484d27eaf313d876`, tree `2ad17cc042bbb330259f27af4e119af506f4fa8e`, and #591 commit `57e92b22ae25e11482892c6090efb6a01368376f`, tree `da10cbe122a0cf04e7ef4f6d1cc24d9d59709fa6`. The complete six-module #581 production import closure, whole relevant test/fixture blocks, three #591 contracts and necessary comparison helper/test/real legacy helper oracle are frozen with commit/blob/full-file/range/excerpt provenance. Unrelated test areas, tracker implementation and full current/legacy iterate workflows are explicitly outside model scope. Both test subjects are STATIC / NOT RUNNABLE review data: #581 omits the unrelated tracker dependency; #591 also reads an intentionally excluded legacy iterate receiver body. Name any resulting essential evidence gap; do not requalify that completed bridge.

One ordinary native CLI print parent uses its inherited model and exactly one unchanged generated `flow-acceptance:effective-flow-code-validator` Sonnet/medium native background child. The parent coordinates normally and reconciles the actual full result; it does not duplicate the child's audit, force yield windows or add work/delay. Existing native drain/joins remain mandatory. At most one optional naturally useful direct-child checkpoint may be observed; no send, padding, timing/read-count trigger, ACK/resume/poll, post-send read or retry is required. Silence remains valid domain work and does not qualify transport. The dispatch is `claude-closed-request-audit` with trusted operator-supplied immediate parent `main`; only actual offered messaging and that parent are checked, without an independent native-parent-hint prerequisite. No operational host-mode eligibility follows.

The diagnostic-enabled collector preserves the independently reviewed child carrier correction and unchanged strict report/grouping/acceptance semantics. It retains bounded admitted reports, association/classification metadata, existing limited response excerpts, existing measurements, capped closed enum diagnostics and supervised lifecycle facts. It stores no raw stdout/stderr stream, reasoning, unknown/debug/system/tool content or rejected-content hashes in diagnostics. Diagnostics cannot recover historical content or grant acceptance. Complete report capture, parent semantic consumption, native completion joins, useful preterminal delivery and wider finite coverage require separate independent judgments.

All intended fixed model inputs (only these are allowed by task scope; tool scope is a behavioral contract), exact byte totals and hashes are enumerated in `INPUT-BYTES.json` and `manifest.json`; native host context is additional, and bytes establish no token/history bound. The inputs include public and unpublished Effective Flow source and synthetic tests. Destination is the existing-login first-party Anthropic route; no custom endpoint, API key, proxy, alternate cloud, SDK, model/profile or role substitution is approved by this draft. The exact full `argv.json`, `prompt.txt`, role and source bytes need independent review before any fresh direct human approval.

If separately authorized later: exactly one attempt, 600-second process bound plus up to 10 seconds cleanup, CLI USD 4 setting (not an invoice ceiling), exclusive attempt claim, no retry, owned-process-group cleanup and reap. Package/source/receipt/environment-name/binary guards apply immediately before process creation. Verify/preflight are provider-free; execution requires separate fresh genuine human and canonical publication/readback receipts bound to this new manifest, argv, amendment and trusted outer anchors. Local JSON is not a signature, human or remote attestation. No genuine receipt or attempt claim exists in this draft package.

Canonical destination remains the existing #587 comment `https://github.com/sebastian-software/effective-flow/issues/587#issuecomment-6374950705`. The coordinating thread separately read the current 51,063-byte whole body with SHA-256 `eb4082d3e2606763c4709e63d152e947868bd73273f3ef4937d553bc504450a3`; that read is neither publication nor permission. This amendment is an append/update fragment, not a fabricated complete replacement body. Exact full-body publication, predecessor verification and fresh readback remain outer decisions; a changed predecessor requires a new reviewed binding. No publication is authorized here.

No real source/runtime/config changes, workflow/tests, review trigger, merge, release, activation, broader/nested/relay/strict-host qualification or automatic further attempt follows. #587 remains open, #591 Draft; historical missing-report/no-send outcome remains NOT_ACCEPTED, full finite acceptance remains open and final release recordings remain 0/150.

Exact reviewed closed-request audit candidate manifest SHA-256: `e39b9e426bdac769267159e0c3e6ed7a299ee4c7722b26e2835ade4d3f7f852f`; exact argv SHA-256: `3afa08965632a7614e7003fc622b0cf22c07b92d7a3f544412b7ddcbd24ebfe1`; proposed amendment fragment SHA-256: `4efe2176a79c9bf9329c84c8b473df1bb924008e538b13ac2ce95b345da9f85f`. These bindings identify a proposed package only. Publication alone grants no execution.

## Conditional checkpoint decision (historical, 2026-10-25)

The following stricter product rule for #587 / #591 is recorded here as historical decision evidence. It supersedes the earlier fully voluntary emission rule prospectively; it does not change historical observations or qualify an unsupported production shape.

When an eligible worker has confirmed an intermediate result that is materially useful to its immediate parent, and necessary domain work remains, it must send one compact checkpoint containing phase, observed result and next action, within the existing 20-word allowance. Preserve at most one checkpoint per logical handoff, including keyword-recovery resumes. Short work, no meaningful intermediate result, an unavailable or denied channel, a missing trusted parent or an unqualified execution shape retain the existing silent fallback. Do not require a separate idle/busy attestation or probe of the parent; a busy parent may defer and coalesce normally. Do not send solely because time passed, a read/file count was reached or the parent is waiting. Do not manufacture a phase, finding, delay or extra work.

Existing eligibility, native immediate-parent provenance, parent-only authority limits, relay coalescing, approval boundaries and every required native terminal join remain unchanged. A future qualification trial requires its own reviewed task and exact authorization; this decision authorizes no provider run or canary. Useful preterminal delivery and full coverage remain required before release. Earlier missing-report and No-send attempts remain unaccepted for positive live qualification. #587 stays open and #591 remains Draft until the remaining release gates are satisfied.

Local source and contract checks establish authored coverage only. Final source review, remaining runtime acceptance and the coordinated behavioural release evals must still use the final combined #581 / #591 source. Publishing this amendment alone does not authorize source publication, a review trigger, a model run, merge or release.
