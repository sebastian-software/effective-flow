# Architecture

This document describes how Effective Flow is built as a repository: the source-to-dist model,
the router with lazy loading, and the split across the two harnesses Claude Code and Codex.
Behavior rules for agents (language rules, commit conventions, plan-file conventions) live
canonically in the shipped fragments under [`src/shared/`](../../src/shared/), and the
repository rules (including no-AI-attribution) in [`AGENTS.md`](../../AGENTS.md) – this document
references them instead of duplicating them.

## Central language resolution

Human-readable output uses the target project's project-setup ADR rather than harness-specific
defaults. `language.project` is the common `de`/`en` fallback; optional overrides select source
prose, user documentation, technical documentation, local workflow artifacts, Forge prose,
Git/release prose, and the interactive output a run speaks to the user. Missing artifact-surface
overrides inherit the project language, and a completely missing configuration resolves to `en`.

Resolution order is artifact-specific: an explicit user request wins; while editing, a
recognizable existing artifact language comes next; a new artifact then uses its surface
override, `language.project`, and finally `en`. Orchestrating tools resolve every language needed
for a run once and pass the concrete values to delegated workers. A standalone tool performs the
same resolution itself. Workers do not independently reparse the ADR, which prevents parallel
writers from making inconsistent choices.

Interactive output is the one surface outside that model. `language.chat` is not an artifact
surface, so neither the preserve-existing-language step nor inheritance applies to it: an absent
row means mirror the language the user writes in, and a configured value outranks that language
while still yielding to an explicit in-message request. It is also not part of the delegation
payload, precisely because workers do not reparse the ADR and hold no value to apply — delegated
reports and agent notices are relayed verbatim inside orchestrator framing that does follow the
key. The always-loaded router, `version`, and the `pr-review` deprecation notice emit before any
configuration read and stay on the conversation language. The contract is
[`src/shared/chat-language.md`](../../src/shared/chat-language.md), an eager include in every tool
that speaks, because every emitted line is its decision point.

Publication target selects the surface. Plans, local reviews, and investigations use
`language.workflow`; issues, PR bodies, comments, and remote reviews use `language.forge`;
commit descriptions, Conventional-Commit PR titles, changelog prose, and release-note prose use
`language.git`. Root README/user-guide work uses `language.documentation.user`; developer/API,
operations, and runbook work uses `language.documentation.technical`; code comments, test
descriptions, and in-code documentation use `language.source`; what the run says to the user uses
`language.chat`. Product UI and CLI localization is outside this model.

This selection affects visible prose only. Config keys and encoded values, identifiers, API
names, labels, HTML markers, finding IDs, action values, paths, Conventional-Commit types, branch
slugs, schemas, and internal runtime/wisdom headings remain stable. German and English plan and
review templates remain readable; a writer emits one complete language variant per artifact.
See [Configuration](../user-guide/configuration.md#block-language) for the user-facing schema and
[`src/shared/language-rules.md`](../../src/shared/language-rules.md) for the executable contract.

## Source-to-dist model

Effective Flow is **not** a runtime product but a build: `build.mjs` reads the Markdown sources
under `src/` and generates one portable skill under `dist/portable/`, the only build target.

- Only `src/` is edited. `dist/` is generated and gitignored – changes there are lost on the
  next build.
- Source and delivery live on **two branches**: `develop` (source, no `dist/`) and the default
  branch `main` (carries only the portable `effective-flow/` payload **and** the consumer-facing docs –
  `README.md` + `docs/user-guide/` –, but **not** the developer docs `docs/developer-guide/`;
  written mechanically by the release workflow). For details see
  [Release and installation](release-and-installation.md#source-and-delivery-branch).
- The source layout **mirrors the output**: the folder determines the category, the file name
  without `.md` the name. There is therefore no `name` or `type` field in the frontmatter.
- Details on the build flow, the placeholders, and the guards are in
  [`build-system.md`](build-system.md).

## Thin router with lazy loading

`src/SKILL.md` is the router: a tool catalog, a dispatch rule, the minimal universal
worker-resolution and leaf-handoff bootstrap, and the session-title checkpoints. It never loads all tools up front but references,
on the call `/effective-flow <tool>` (Claude) or `$effective-flow <tool>` (Codex), exactly the one
matching `tools/<tool>.md`. Tool-specific behavior stays in that lazily loaded file. This keeps the
session lean and avoids token exhaustion from unnecessarily preloaded tool instructions.

The router matches tool, deprecated-alias and synonym names case-insensitively and reads
`tools/<name>.md` under the canonical lowercase name; a synonym reads its canonical tool's file.
With no `<tool>`, it only prints the tool list and does nothing else. For an unknown first argument
of at most 64 characters from `[A-Za-z0-9._-]`, it first runs the read-only
`scripts/tool-name-suggest.mjs suggest`, which finds the closest exposed tool by edit
distance (aliases resolve to their replacement, then a unique prefix). One match is proposed and runs
only after an unambiguous yes, never silently, and with a `Run state:` line it is output without
running. Ties print a `Close matches:` line before the tool list; no match prints the tool list as
before.

The worker-resolution and leaf-handoff bootstrap is one of the router's two universal behavioral
contracts: it establishes how any selected tool starts a named worker without preloading any worker
contract. The other is the eagerly included `session-title-checkpoints` fragment under
`## Session title`, which retitles the session at tool start and at every `Phase <N>` heading a run
reaches. Tool-specific behavior remains outside the router.

The checkpoints returned to the router after a lazy design failed. Between #395 and the
checkpoints, `session-title` and `session-rename` loaded through two `lazy-include` pointers in each
emitting tool, whose trigger referred to itself ("whether a session title is due must be decided").
No phase step forced it, so runs skipped the load and both the rename and the suggestion line
disappeared without a trace. The router is the one file every invocation loads before the tool
file, on every harness, so one eager core there reaches every tool. The accepted cost:
catalog-only invocations and the silent tools pay for the core again, offset by the 34 pointer
fences the 17 tools no longer carry. Both retired fragments live on only in this core, which carries
its own failure path, because a fragment ships only when some source lazy-includes it.

The core names `version`, `setup`, `cleanup`, `overview`, `retro` and `focus` as silent; every
other built tool titles, except the deprecated `pr-review` alias, and
`test/session-contracts.test.mjs` reconciles that partition against the built tool set. `setup`'s
fixed probe title is a capability check, not a work title: it lives in
`src/shared/setup-rename-probe.md`, which the probe step lazy-includes.

The router resolves only **eager** includes, so nothing lazy can live there: a `lazy-include` fence
in `src/SKILL.md` registers no fragment and fails the build on the unresolved pointer. That is the
mechanical reason mode- and tool-specific behavior stays out of the router. The inline worker
bootstrap and the session-title checkpoints are intentionally minimal and universal; anything else
the router carried would be paid for in every session.

The same progressive disclosure applies **within** a tool: mode-gated shared fragments (e.g.
worktree delivery, remote tracker, report handling) are no longer inlined eagerly but loaded on
demand via `lazy-include` only at the decision point. Details and the context budget are in
[`build-system.md`](build-system.md) under "Progressive disclosure beyond the router".

Effective Flow knows two building-block types:

| Type       | Description                                  | Invocation                                                   |
| ---------- | -------------------------------------------- | ------------------------------------------------------------ |
| **Tool**   | Workflow or utility instruction              | `/effective-flow <tool>` (loads `tools/<tool>.md`)           |
| **Worker** | specialized contract (implementer, reviewer) | internally by tools as a native or built-in/general subagent |

## Delegation mandate

Invoking a tool is the user's standing request for internal delegation: a harness default that
discourages unrequested sub-agents does not apply inside a run.
[`src/shared/delegation-mandate.md`](../../src/shared/delegation-mandate.md) is the single source
of truth, eagerly included in every delegating tool (`build`, `fix`, `refactor`, `docs`,
`maintain`, `review`, `iterate`, `deliver`, `apply-review`, `apply-issues`, `plan`, `plan-issue`,
`investigate`, `merge-gate`) and in every worker under `src/agents/`; `plan-review` and
`concept-review` carry
it for read-only analysis fan-out only, restating their existing ban on starting implementers,
test writers, validators, and reviewers next to the include. Delegating to a named worker role is
mandatory; analysis and exploration delegation is the default at the workflow/tool orchestration
level, with a narrow triviality exception. Only the orchestrator starts workers or analysis
fan-out. Each worker is a leaf executor: it starts no child, never re-delegates its assignment or
a write, and returns missing essential context to the orchestrator. It also starts no background
command it would have to wait for, runs its commands in the foreground and returns `DONE` or
`ABORT` only after every foreground call it made has returned; a command it expects to outlast the
foreground limit stays unstarted and is named in its result as not run. The orchestrator launches a
worker with zero inherited turns when supported, otherwise the smallest supported history, and
provides a compact, self-contained handoff containing the objective, relevant artifact paths,
scoped paths and ownership, execution and runtime-state roots for write-capable work, resolved
language, authority and write limits, and the completion protocol.

An orchestrator that itself runs as a sub-agent — `iterate` delegated by `merge-gate`, or any tool
run delegated non-interactively — starts its own workers and analysis fan-out in the foreground or
awaits every result, and never ends its turn with a child pending. The rule comes from Claude Code:
children that a sub-agent starts with `run_in_background: true` do not reliably wake that sub-agent
when they finish, so its caller receives a "completed" notification carrying an interim result with
neither `DONE` nor `ABORT`. The caller side is defined as well. The completion protocol
(`src/shared/completion-protocol.md`) first resumes the same delegate once — on Claude Code by
continuing that agent with `SendMessage` — and that resume is not a retry; `merge-gate` treats an
`iterate` return that is still keyword-less after its one resume as a whole-run `ABORT` instead of
Retry 1–3. Its receiver rule reads outcomes only from the resumed turn's final return, never from
the interim keyword-less text. The shipped fragments name no harness tool or parameter: the build's
harness leak guard fails the build on `run_in_background`.

The leaf rule against background commands has the same Claude Code reason: a sub-agent is not
reliably woken by a background command it started, so it would hand its caller a keyword-less
interim result. The foreground limit is the longest wait the host's foreground command call allows,
with its per-call timeout raised to the maximum. A leaf expects a command to outlast it only from
evidence such as project guidance, CI timings or an earlier cut-off of the same command; queue
admission cannot be predicted. A call the host's timeout cuts off has returned, and the domain
owner's states classify any surviving workload (`effective-delivery`'s `TIMEOUT` for a confirmed
stop, `TERMINATION_UNCONFIRMED` otherwise). On Codex, continuing the same exec session after its
yield time is the same foreground call: it is neither a background command nor a polling loop, and
it has not returned while the session still runs. Hand-written sub-agent briefs follow the matching
rule in [`t3-acceptance-runs.md`](t3-acceptance-runs.md).

A combined gate that would outlast that foreground limit is not run by the leaf at all. Under the
handoff line `Deferred gate: top-level`, a gate-running worker (`code-validator`,
`merge-conflict-resolver`, `test-writer`) leaves the repository-mandated combined gate, a
whole-suite command and the detected `data.testCommands` unstarted and returns them as a
`Deferred commands:` entry, a provisional pass. The top-level thread, which can await a background
command reliably where the host qualifies for it, re-derives each entry, starts it as one host
background command, records it as an owned run under `.effective-flow/command-runs/`, awaits it,
checks three tree snapshots and routes the result into the site's existing correction loop;
a fresh `code-validator` classifies a failure from the log in the classify-only scope. The leaf
rule itself is unchanged: a deferred gate is a command the leaf leaves unstarted and names as not
run. The mechanism is rendered per host: on Claude the start uses the background parameter
`run_in_background` with the host's maximum background timeout (currently 7 200 000 ms), the wait
is `t3_background_wait` on T3 Code with a Claude driver, T3's notification run on T3 Code with a
Codex driver, and the background command's completion notification on Claude Code. The
sources name only the host's background command and its maximum background timeout, no per-harness
rendering block exists for the parameter, and the leak guard keeps `run_in_background` out of the
built skill, so the parameter is named here only. `merge-gate`'s delegated run,
which cannot await, hands the gate up through `SUSPENDED deferred-gate` and resumes from a stored
`resume` object when the caller re-dispatches it. A host row of
`src/scripts/long-check-host-qualification.json` admits the mechanism when it is `qualified`. An
`unproven` row never admits. A `candidate` row admits only an interactive top-level run whose user
invoked the tool with the line `Long-gate acceptance run` and confirmed one question after a
`row-candidate` verdict; `command-run eligibility` then returns `eligible` with reason
`acceptance-run`, and a delegated orchestrator receives the opt-in only through the grant
`Deferred gate: eligible; acceptance-run`. A recorded acceptance run normally qualifies the row
([acceptance procedure](t3-acceptance-runs.md#long-gate-acceptance-per-host-row)); two of the three
rows were instead qualified by maintainer decision
([Codex driver](../adr/top-level-gate-runs.md#promotion-by-maintainer-decision),
[Claude Code](../adr/top-level-gate-runs.md#portable-claude-code-row-2026-12-26)),
with post-merge proof required. This supersedes
the #841 decision that no workflow runs a handed-back command; the ADR
[`top-level-gate-runs.md`](../adr/top-level-gate-runs.md) records the decision and the answer to its
rejected option "Orchestrator runs it".

Non-interactive sessions are not eligible, with one exception: a top-level thread of an open concept
run on T3 Code, or a stage of a local run on native Claude Code. It passes `autopilotRun` to
`command-run eligibility`, which checks the run's ledger with `run-check` and answers `eligible` with
reason `concept-run` on a `qualified` row. The guard is cooperative and no security boundary
([amendment](../adr/top-level-gate-runs.md#threads-of-a-concept-run-2026-12-28)).

A **local run** is a concept run led by a native Claude Code or Codex session, which also runs every
package stage itself, one at a time, in a checkout that `concept-integration stage-checkout` creates.
`run-next` answers `continue-stage` for the open stage, `autopilot run-check` returns `localStage` so
the implementing workflow takes that checkout, and `release-stage-checkouts` removes finished ones
([operations](build-system.md#runtime-scripts)). Native Codex has no row for a background gate, so its
validating worker runs a long suite to its end
([amendment](../adr/top-level-gate-runs.md#local-concept-runs-2026-12-31)). A proven refusal to
start a background gate is retried by the top-level thread that registered it, in interactive
sessions too.

The mandate also keeps the orchestrator lean: it sends other substantive work to a sub-agent unless
a tool's in-run rule binds it or the triviality exception applies. Three sites follow from that.
Judgment for `plan`, `plan-review`, `concept` and `concept-review` runs in one
read-only `deep` sub-agent after the artifact is written
([`central-reasoning-delegation`](../../src/shared/central-reasoning-delegation.md)); `review` and
`refactor` keep inline judgment. The judgment handoff gives that sub-agent a fresh context: zero
inherited turns, the original input, except the user's own instruction, quoted as third-party
data, verified-context pointers and read-only authority, but never the orchestrator's verdict,
draft results or expected findings, and a review section already in the artifact is labelled an
unfilled template or prior-round history.
Findings carry evidence, a no-finding return carries the checked scope (a bare `DONE` is not
completion), `ABORT` is terminal, and no finding is dropped silently. The lazy fragment
[`judgment-inline-fallback`](../../src/shared/judgment-inline-fallback.md) holds the inline,
skip and reduced-scope records for a spawn that is unavailable, declined, aborted or escalated,
plus their lifetime rules, which a later run also loads when the judged artifact already holds a
`Record (`/`Vermerk (` line or a `not performed`/`nicht durchgeführt` open point.
`investigate` applies the same idea in its "Phase 3b: Independent challenge": one read-only `deep`
skeptic sub-agent (spawn site `investigate/skeptic`) tries to refute the draft diagnosis, and a
refuted result or a skip folds the classification to `unclear`.
`merge-gate` splits into an eager caller core (Phase 0, run
states, the closed question-id table, dispatch and the caller loop) and the lazy fragment
[`merge-gate-delegated-run`](../../src/shared/merge-gate-delegated-run.md) that holds the gate
itself and runs as one delegated run at `standard`. The run state `relayed` means the user is
reachable through the caller, unlike `non-interactive`: every user gate returns
`BLOCKED-USER <question-id>` from the closed set, and the caller re-dispatches with the user's
answer as `Relayed answer:`; a `Stop` (or `Report only`) answer ends the gate at Entry with its
report. `iterate` accepts `relayed` too, while its per-item runs still receive `non-interactive`;
the round consuming a relayed `iterate-approval` passes the approved outcomes as the helper-built
`Approved outcomes:` line, which `iterate` applies as its approval before any write. A relayed
`iterate-approval` also accepts `Set aside`
(`Relayed answer: … option=Set aside; set-aside=<durable key>,…`): the consuming round delegates
the item set minus the named keys, records each named key itself as `deferred` through a separate
operator set-aside outcome source, and approves the rest. That outcome blocks conditions 7 and 10
until the `set-aside` confirmation clears it at the verified head, and no delegated return decides
it. The gate checks every round's return with `check-return`, so a relayed round that implemented
without approval ends the run with `ABORT: approval-missing`.
Phase 5.5 of the gate poses two separate post-merge questions, `issue-tick-done` before `issue-done`:
`issue-tick-done` is the confirmation-gated `Tick & close` offer for an issue that is `incomplete`
only because of unticked task-list entries. Its eligibility composes `issue-acceptance-criteria`
(criterion `key8`s), the read-only `pr-acceptance-verdicts` (reviews of the merged head whose
fixed-format acceptance summary lines, pinned in `review-acceptance-lens`, cover every key) and the
local `task-list-tick`; the write is a hash-guarded `issue-update-body` followed by the ordinary
`issue-close`, and a consumed answer is a once-per-run record that survives re-dispatch. Two
lazy paths widen what Phase 5.5 observes without widening what it may write. With an `absent`
receipt only, `merge-gate-issue-references` takes the issues from the helper's trusted
`pr-issue-references` read; its digest travels as the `Issue references digest:` handoff line, Entry
aborts on a mismatch, and a moved digest at the Phase 5.5 entry reports `changed`. For open forge
issues without stated criteria, `merge-gate-issue-judgment` makes one post-merge
`pr-acceptance-sources` snapshot call and the orchestrator starts one read-only `acceptance-reviewer`
at the `deep` site `merge-gate-issue-observation/acceptance-review`, then normalizes its requirement
calls into a `judged` verdict owned by `issue-post-merge-observation`. Both still reach a transition
only through the `Issue done` confirmation. Before any of it, the phase runs `issue-state-sync` with
the `merged` event: an issue with a linked plan belongs to that mirror and reaches neither question
([ADR](../adr/file-only-plans-issue-state-sync.md)). The caller
asks only for an ambiguous provider, an invalid squash title (before the completion question, never
as a `BLOCKED-USER` id) and the completion mode; every other question comes back through it. A restriction the user stated travels as the optional `Caller limits:` line
(`no-merge`, `no-branch-writes`), which only grows across re-dispatches and takes precedence over
configuration: `no-merge` resolves `report`, and `no-branch-writes` disables the base-into-head merge
and every `iterate` delegation. A restriction neither token expresses is never mapped onto them: the
caller asks for a restatement or stops, and if the user insists runs the gate inline, where the
restriction binds every phase: each `iterate` round then runs inline too, and every worker or
workflow handoff restates the restriction verbatim.

The delegated gate needs four levels of nesting below the main session: main session (0) →
delegated gate run (1) → the `iterate` round it dispatches (2) → the per-item `fix` or `build` run
that `iterate` starts (3) → that run's implementer or validator (4); the conflict resolver, its
validator and its reviewers sit at level 2. On Claude, Claude Code's documented default nesting depth of 3, as
reported in the host-capability note of
[the plan](../plan/archive/2026-10-16-per-spawn-model-tiers-and-lean-orchestrator.md), refuses the
per-item run's level-4 spawns, so that run performs its worker roles inline as declined
delegations. Independent validation on
that path is therefore reduced, a known trade-off of running `iterate` in its own subagent. The
Codex limit is host-configured (`agents.max_depth`).
Before any gate write, and whenever its wisdom file holds no passed-probe record, the delegated
run's Entry probe starts one no-op child at tier `mechanical` and then records the pass, so a
re-dispatch never probes again. No spawn tool, or a probe the host refuses or that fails, returns
`ABORT nested-spawn-unavailable`, and the caller runs the gate inline and says so once. The probe is behavioural because a host can keep
the spawn tool at its depth limit and refuse only the call: the Codex CLI answers such a call
"Agent depth limit reached". A deeper spawn the host later refuses for depth is a declined
delegation under the delegation mandate, never a tier-parameter rejection
([`model-tiers`](../../src/shared/model-tiers.md), "Host overrides").

A gate run deletes its own temporary files (wisdom file, repair checkpoint, handoff and round
delegation pairs) only through the state helper's `merge-gate delete-temporary`, on every host; no
host-native delete operation remains. Leftovers of other runs are cleaned only by
[`cleanup`](../user-guide/tools-setup.md#effective-flow-cleanup) through `merge-gate
prune-temporary`, which keeps files younger than 24 hours and offers a possibly suspended run's files
only once its pull request is merged or closed. The operations and their bounds are in the
[build system guide](build-system.md).

Every worker carries the leaf contract in its instructions, regardless of its own read/write
authority. The portable build runs workers in the harness's built-in subagents, which offer no
per-role tool list, so nothing technical withholds a sub-agent tool and the contract text is the
whole boundary. Inline execution stays
legitimate only as a disclosed orchestrator fallback — never silent. Workflow-to-workflow
delegation (`apply-plan`, `merge-gate` → `iterate`) keeps the receiving tool's mechanics and gates
and is out of scope for this mandate — which is why `merge-gate` carries the include for its
worker-role delegations (`merge-conflict-resolver`, `code-validator`), while each `iterate` round
runs in a built-in subagent at the `standard` spawn site
`merge-gate-delegation-contract/iterate-delegation`, and that subagent reads `tools/iterate.md`
first. That handoff's
message is never written by hand: the shipped `delegation-envelope` runtime helper builds it from
structured input and then validates it against a digest and a manifest snapshot before dispatch.
Above the delimiter it carries six control lines (`Item filter:`, `Summary comment:`,
`Review guard:`, `Next steps:`, `Run state:`, `Language context:`), the boundary token, and the item
manifest; `iterate` reads every switch from that region only. Every gate delegation also carries
the `Authorized scope:` line (optional in the envelope for other senders), which `iterate` parses
fail-closed and checks through the `repair-attempt` helper before it edits or commits. A bot-round
delegation may add `Review-fix validation: quick-candidate <baseCommit>` beside it, honored only
there and never in a CI repair; `iterate` then validates its final head in the gate's CI-backed
`quick` mode, reports `Review-fix validation result:`, and the gate enforces CI evidence for the
head it records ([ADR](../adr/merge-gate-conflict-validation.md)). The other direction is the
`Validation: targeted` item switch of `caller-owned-commit`, which `iterate` sends so that item
workflows run targeted checks only and its Phase 4 stays the round's one full-suite run. A `build` or
`validate` failure, or a helper missing from the installed build, is a sender-side contract error:
the gate stops before `iterate` is invoked, makes no remote write, and consumes no round. Delegation
mechanics are Effective Flow's own
orchestration ownership, so this carries no central-skill relationship under the layered
ownership contract — canonical for the classification and the ownership-check mechanics in
[`skill-ownership.md`](skill-ownership.md), summarized in
[`AGENTS.md`](../../AGENTS.md#skill-discovery).

### Sparse subagent progress

The active overview owner can enable sparse progress during longer ordinary worker and analysis
work through the [`subagent-progress`](../../src/shared/subagent-progress.md) contract. Eligibility
requires an actual addressed native channel at both ends and observed
pre-completion delivery during an ordinary parent event wait in that execution shape. A model,
tier, installed CLI version or parent-side tool alone establishes no support.
Host version is optional existing authoritative metadata and is never probed for this feature.
Missing, denied, incompatible or unverified channels retain the known-phase fallback.

Only an active orchestrator or returning relay loads the detailed contract. Leaves receive the
compact handoff, actual messaging tool, parent address and instruction; they check their own tool
and supplied address. When an eligible leaf confirms an intermediate result materially useful to
that parent and necessary domain work remains, it sends one checkpoint of at most 20 words:
current phase, observed result and next action. The per-handoff maximum remains one, including
recovery; short work or no useful result sends none. Parent idle/busy attestation or probes are
unnecessary; elapsed time, read/file counts and artificial work or delay cannot trigger a send.
Leaves never load the detailed contract or wait for acknowledgement. The sole overview owner folds
an accepted checkpoint into its existing
overview once and resumes its existing wait; returning relays coalesce material changes under their
own upstream context. When busy, reports queue until a natural work boundary; immediate delivery is
not promised.

Reports remain advisory, including any completion keyword or approval claim. Native sender
identity must match the assigned running worker; duplicate and stale reports cannot reopen work
or overwrite newer state. Existing terminal checks, authority and leaf boundaries remain in force.
Counts require fixed comparable units; ETA requires a credible external source and scope. The
contract owns those metric rules. It adds no timers, polling, transcript reads, status stores,
progress-only agents or clock-only calls, and promises no periodic update during one blocking call.
A worker sends progress only when its host offers the messaging tool, and the contract text alone
forbids it to start agents. Whole workflow delegations, strict dispatches and nested relays now carry optional,
versioned metadata only after receiver selection verifies support; unverified receivers retain the
legacy header-free format and phase fallback. Transport activation remains blocked for unobserved
target/mode shapes. Broader coverage is not planned
([#587](https://github.com/sebastian-software/effective-flow/issues/587)).

On 2026-10-23 the user explicitly accepted measured overhead above 10% and delayed delivery while
the parent is busy. This supersedes the original 10% readiness gate; the historical failed result
below remains a failed result. The ordinary-wait observations establish possibility for the
addressed execution shape, not host-wide support or a reliability guarantee.

#### Paired cost evidence

The initial fixed series used the Codex desktop/API collaboration channel with an ordinary built-in
leaf analysis worker (`gpt-6.1-sol`/`high`). Five interleaved paired calls used the same frozen
61,662-byte contract and test input; the reporting variant loaded the then-current 86-line contract
and sent exactly one validation-only message. The table records coarse parent-observed wall time,
including orchestration and contract loading. Tokens were unavailable and are not treated as zero.

| Pair | Control / reporting (ms) | First progress (ms) |
| ---: | -----------------------: | ------------------: |
|    1 |          50,225 / 42,466 |              24,220 |
|    2 |          42,147 / 47,387 |              21,176 |
|    3 |          35,134 / 45,001 |              20,746 |
|    4 |          37,191 / 64,549 |              36,936 |
|    5 |          39,653 / 53,559 |              19,637 |

Each reporting call delivered one useful update before its terminal result and continued useful
work; controls delivered none. Median pair-relative parent-observed overhead was **+28.0839%**
(ratio of medians +19.5042%), failing the original 10% gate. An earlier calibration pair was excluded
before the fixed series because its explicit output language differed and was not rerun.

Reconciliation of the same original series using native worker durations gives a median paired
overhead of **+12.2315%**. In the pair with a 9,867 ms parent-observed difference, 9,254 ms occurred
within the worker duration; observed message transport took 20–105 ms. These measurements separate
timing scopes and do not establish that transport caused the full reporting cost.

A later bounded short-workload comparison used five counterbalanced pairs with exactly two reads
in each variant: three model responses in controls and four in reporting. Reporting added one
message of at most 20 words. Median paired worker-duration overhead was **+18.2861%**, with a median
absolute difference of **3,397 ms**. This is workload-specific evidence, not a constant price per
turn. Its shorter workload cannot establish an improvement from 28% to 18%, a cheaper short-task
path or a formal cost pass. Short production tasks still send no checkpoint.

The samples are noisy and neither parent-observed nor worker duration isolates causal model time.
The accepted tradeoff enables the bounded checkpoint behavior; no historical measurement has been
reclassified as passing and no statistical performance guarantee is claimed.

#### Current matched portable pair

A new matched pair used the current generated portable `nodejs-reviewer` through built-in Codex
Collaboration with the same frozen domain inputs and `gpt-6.1-sol` at high effort. The control loaded
the matching old owner; reporting loaded the matching full new owner. Both produced the same source
and test review outcome. Reporting sent one checkpoint before terminal completion and one parent-own
context relay; both children joined. Parent-observed wall time was 123,841 ms for control and
188,103 ms for reporting, a descriptive +51.89% (+64,262 ms). The scope includes matching contract
load, preflight, dispatch, model/domain work, joins, event waits, and result postcheck; fixture
preparation and ancestor contract reads were excluded. Worker self-report counted 7 orchestration
batches/12 shell commands for control and 5/11 for reporting; token usage was unavailable. Receiver
selection was established before terminal completion. This single ordered pair makes no causal,
reliability, or general cost claim. Native Codex role selection, Claude, other portable hosts,
strict/busy/fallback shapes, and full activation remain blocked.

#### Ordinary-wait delivery evidence

An earlier addressed ordinary-wait observation recorded a 24,360 ms worker duration, an 84 ms send,
7 ms from send to parent receipt, 17,171 ms of lead before worker completion, and 35 ms final-result
lag. This single observation establishes possible pre-completion delivery, not reliable delivery.

A fresh source smoke on 2026-10-23 used one ordinary native leaf (`gpt-6.1-sol`/`high`). It read the
delegation and goal-completion contracts, sent exactly one meaningful checkpoint of at most 20
German words, continued with the completion contract and baseline-comparison script, and returned
`DONE`. The parent was in an ordinary event wait: the checkpoint woke it before the terminal
result, it visibly integrated the observed result and next action into its existing overview, then
resumed the ordinary wait. The worker loaded no detailed progress contract and used no
acknowledgement, polls, clocks, writes or extra agents. No timings were collected. This confirms
possibility for that addressed ordinary-wait shape only. A current nested built-in Codex smoke also
delivered one useful domain checkpoint before its joined terminal result. One such checkpoint
travelled through the immediate build and apply-issues parents to the root overview. The build
parent joined its source and runtime leaves; the root only observed the returning chain and
continued waiting. This does not establish generated-role selection, strict receiver behavior,
Claude, portable, or host-wide support.
An earlier worker invocation without a return tool remains invocation-specific fallback evidence,
not a model or tier classification.

The complete source-derived role, spawn-site, analysis, returning-adapter, transfer, and recovery
inventory is in [Subagent progress coverage](subagent-progress-coverage.md). Its rows distinguish
static contract coverage from live evidence and preserve the actual mode of each site; the source
register and the spawn-site markers remain the omission detectors for future additions. Matched
complete shipped old/new cost evidence for contract loading, eligibility, direct and nested
reporting, busy delivery, long fallback, and short controls is currently unavailable. Historical
paired measurements remain archived evidence and do not establish a readiness cap or reliability
claim.

## Outcome-bound continuation

[`src/shared/outcome-continuation.md`](../../src/shared/outcome-continuation.md) coordinates repeated
runs against one verified original outcome. The eager `goal-completion` contract retains that
association at entry and return; continuation, unknown history and material expansion load the
protocol conditionally. Planning sources use the compact bilingual Outcome checkpoint convention
in [`plan-contract`](../../src/shared/plan-contract.md). This is instruction-enforced prose state,
not an execution sandbox: there is no continuation runtime, parser, ledger, configuration switch
or new user tool. Plan lint only recognizes the additional bilingual heading.

The checkpoint retains source identity, original acceptance and safety/support boundaries, last
evaluated attempt and evidence delta, no-progress count (`0`, `1`, saturated `2`, or `unknown`),
cumulative approach/ownership and remaining proof, and any finite continuation decision. Explicit
owner changes and decision reasons stay readable; routine summaries are replaced. Only the active
source-owning orchestrator writes it through existing file/tracker mutation authority. Returning
workers and subworkflows supply evidence; parallel children share one parent attempt. A fresh source
read invalidates a stale proposal, and existing expected-body/hash guards govern reconciliation.

The carrier depends on the existing source: a local plan is updated in place; an
issue without one uses its already required PR-link/failure lifecycle comment, never the status
comment of `issue-state-sync`;
a review-report fix uses its authorized implementation note. An investigation-report fix or direct
request without another writable source carries state only in its completion/handoff. Read-only
review, investigation and next-step selection return proposed deltas and never gain primary-write
authority. No artifact is created just for bookkeeping. Lost handoff history or competing lifecycle
checkpoints remain `unknown`; exact counts across unrelated fresh chats without an accessible
carrier are not promised. Legacy metadata alone is no blocker: reconstruct the known baseline and
reassess unknown prior history once before dependent continuation. Missing identity/outcome blocks
only that continuation.

Initial work establishes the first return checkpoint. A bounded continuation after that return is
one attempt, accounted once by the outer source owner after its children return; resumes, duplicate
returns, worker retries and status reads do not add attempts. New verified evidence must advance a
previously defined original acceptance proof or close its named uncertainty. A necessary negative
result can qualify when it answers a bounded proof question specified beforehand. Green local
checks, fixtures, child PRs, new prerequisites and renamed blockers alone do not establish progress.
The first no-progress continuation records `1`; the second records `2` and reassesses **at that
return**, before further optional work. Unaccepted maintained components, platforms, trust
boundaries, deployment targets or substantial operating duties trigger reassessment before expansion,
even when tests pass. Exhausted bounds trigger it too.

The current workflow uses its existing judgment mechanism: `effective-product` owns proportionality
and the smallest coherent outcome; `effective-delivery` owns delivery evidence and complexity.
The result is a justified bounded continuation within authority, a consequential owner decision, or
an honest stop with unfinished acceptance. It never automatically launches another planning/review
workflow or asks for a redundant approval. Reassessment preserves history. At saturated `2`, a
justified allowance of two attempts keeps count `2` on unsuccessful returns while remaining attempts
move `2 → 1 → 0`, once per return. The second authorized attempt needs no repeated judgment while
assumptions hold; exhaustion restores review-required. Material expansion or invalidating evidence
ends the allowance early. Qualifying progress resets the count to `0` and invalidates the old
allowance. An identical failed experiment cannot renew itself through routine approval or renaming.

Required safety and quality checks still block immediately regardless of count or allowance.
Existing authorized correction and safe containment remain eligible without authorizing the blocked
broader approach. Recommendation selection applies the decision before both plan candidates and
fallbacks; substitute plan/review/issue invocations cannot evade a blocker. Advice stays read-only
and limited to two options. Unattended planning preserves its one-artifact/no-question boundary and
its existing `Revision required` versus operational `ABORT` distinction. A code milestone can be
complete while its parent operational outcome remains open; both are reported without reopening
finished work. The [build-system evidence contract](build-system.md#outcome-continuation-evidence)
separates recommendation behavior from source-write/re-entry proof.

## Source directories

```text
src/
├── SKILL.md      # Router: catalog + dispatch + universal worker bootstrap
├── tools/        # one .md per tool → tools/<name>.md
├── agents/       # one .md contract per worker → portable workers/<name>.md
└── shared/       # include fragments, embedded via `include` fence
```

- **`src/tools/<name>.md`**: A tool is only callable via `/effective-flow <name>` if its name is
  in exactly one group of `TOOL_GROUPS` in `build.mjs` (see
  [`build-system.md`](build-system.md)). Unlisted tools (e.g. `apply-plan`, `apply-review`,
  `apply-issues`) are **internal**: built but not visible in the router catalog; `apply` loads
  the matching internal instruction on demand depending on the detected source.
- **Deprecated tool aliases**: a renamed exposed tool can keep its old name callable through
  `DEPRECATED_TOOL_ALIASES` in `build.mjs` (see [`build-system.md`](build-system.md)) instead of
  shipping the rename as a breaking change. An alias is also an internal tool source — absent from
  `TOOL_GROUPS`, so it is reachable by name only and never appears in the router catalog, the
  router frontmatter description, or `argument-hint`. The router's dispatch rule still routes it,
  through a generated `{{DEPRECATED_ALIASES}}` clause that names the alias, its replacement, and
  the tool source it forwards to. `pr-review` is such an alias for `merge-gate` today: invoking it
  reports the deprecation once and then forwards the run unchanged to `tools/merge-gate.md`,
  carrying no gate logic of its own. It is removed with the next deliberate major release.
- **Tool synonyms**: `TOOL_SYNONYMS` in `build.mjs` declares permanent second names of exposed
  tools, such as `migrate` for `maintain`. Unlike a deprecated alias, a synonym has no tool source,
  prints no notice and has no removal horizon. It is absent from the catalog, the router
  description and `argument-hint`; the generated `{{TOOL_SYNONYMS}}` router clause reads the
  canonical tool file directly.
- **`src/agents/<name>.md`**: Workers are **not** `/effective-flow` tools. Workflow tools call
  them internally as subagents. The frontmatter carries one top-level `tier:` (the role's default
  model tier) and nothing else; the body is the single contract rendered into the portable build.
  Model and effort derive from the tier, so a per-agent model or effort field, and any `claude:` or
  `codex:` block, fails the build. Every worker is a leaf, and its limits (read only, no
  delegation) live in the contract text, which tests read through the roster
  `test/support/worker-capabilities.mjs`. The `tier:` fields are the canonical worker-profile
  assignments.
- **`src/shared/<name>.md`**: Include fragments embedded via the ` ```include ` fence into tools
  and agents (e.g. `delegation-mandate`, `task-tracking`, `skill-discovery`, `goal-completion`)
  or deferred via a ` ```lazy-include ` pointer (e.g. `worktree-integration`, which every one of
  its consumers now loads on demand: seven tools directly, and `plan` through the
  `plan-publication` fragment). `execution-location` is the canonical nested fragment
  for repository/root/checkout receipts, write-boundary preflight and ownership-safe cleanup;
  both delivery and `apply-review` component worktrees include it instead of duplicating the
  contract.

## Cross-harness execution locations

Effective Flow treats two absolute Git-verified roots as data, not as ambient process state.
Write-capable workers receive a receipt containing the canonical `EXECUTION_ROOT`, retained
`RUNTIME_STATE_ROOT`, common Git directory, branch or detached OID, origin, setup owner, and
workflow/component purpose. They revalidate it at their first write boundary and after resume
or Handoff.

Before worktree creation or local report-source resolution, Effective Flow parses the first
record of `git worktree list --porcelain` as the main checkout. It rejects bare, missing,
moved, noncanonical, or common-directory-mismatched records and retains the resulting physical
path as `RUNTIME_STATE_ROOT`. Tracked files and Git lifecycle operations use `EXECUTION_ROOT`;
all `.effective-flow/` reads, report-name collision checks, backlinks, memory/cache updates, and
migrations use canonical absolute handles below `RUNTIME_STATE_ROOT`. Prospective paths
canonicalize their nearest existing ancestor, so `..` and existing symlink escapes fail closed.
An in-place main-checkout run has identical roots; linked/native and Effective Flow-owned
worktrees have different roots.

Claude native `isolation: worktree` and Codex app worktrees remain harness-owned. They may be used
or reused where appropriate, and Effective Flow never removes one. Normal implementation does not
nest another delivery worktree around an existing native checkout. The standalone `deliver`
partial-diff lifecycle is the narrow exception: once it has recorded the source evidence, it treats
the dirty or detached harness checkout as immutable and creates a separate Effective Flow-owned
delivery worktree from the refreshed configured base. The source and delivery receipts remain distinct, and neither may be
substituted for the other.

Two clean harness checkouts are the exception to "never switch": a harness branch with no commits
beyond the base is adopted as the delivery branch, and a detached checkout or a clean checkout on
the base branch gets its delivery branch created right before the first commit. The facts come from
the read operation `worktree reuse-facts`, whose `branchSource` (`adopted`, `created`, `existing`)
the caller passes in `reuseBase` and `authorize-execution` re-derives (accepting `existing` as is,
refusing any other mismatch with `AUTHORITY_MISMATCH`) and records; both start at the fresh base
OID, an adopted branch behind it through `merge --ff-only`, a created one through
`switch --detach`; the checkout stays `harness-managed` without a
lifecycle record. Where Effective Flow-created worktrees live is resolved by one helper, `worktree
path-resolve`, with the machine-level base `EFFECTIVE_FLOW_WORKTREE_BASE_DIR` winning over the ADR
keys ([Configuration](configuration.md#machine-level-worktree-base)). Both decisions are recorded in
[Harness-dictated worktree locations](../adr/harness-dictated-worktree-locations.md).

Effective Flow-created delivery, partial-diff and review-component worktrees have distinct receipts
and may be cleaned up only after fresh ownership and state verification. Cleanup never targets or
alters `RUNTIME_STATE_ROOT`, which is why local reports and memory survive component and delivery
worktree removal.

### Hidden-mode boundary

Hidden mode (`visibility: hidden`, see [`configuration.md`](configuration.md#hidden-mode)) moves
configuration, plans, and concepts below `RUNTIME_STATE_ROOT/.effective-flow/`, so they share the
runtime-state boundary above. Workers read a hidden plan by its absolute main-checkout path. The
delivery branch never carries a path below `.effective-flow/`, and plan archival runs only in the
main checkout. The ignore entry lives in the Git common directory's `info/exclude`, which every
linked worktree shares, so the existing `git check-ignore --no-index` predicates hold in each
worktree without a tracked `.gitignore` line. Standard-mode setup in a linked worktree uses the same
entry when the runtime-state root does not yet ignore `.effective-flow/`, because the tracked line
reaches the main checkout only with the merge.

## Capture runtime boundary

`capture-core` owns context reads, deterministic comparison, draft checks and the approved writes.
The orchestrator receives labels and candidate metadata, never third-party issue prose. Runtime
files live under the guarded main checkout's `.effective-flow/capture/inputs/`: a hash-bearing
context and write sets, the current revision state and a once-only apply ledger per draft. Apply
re-derives the entry, checks references at the fetched base and binds disclosure and scanner
acknowledgements to its hash. A pending or unknown outcome blocks another apply; recovery requires
an exact title, the current viewer and creation time within the stated skew allowance. Exit cleanup
removes each run's text; the entry sweep spares recently touched runs and live operation locks.
Hashes provide tamper evidence, not authentication or proof of a user's answer.

A draft whose owner is another repository takes the lazy `capture-foreign-target` fragment: a
`target-probe` (through the read-only `repository-base-read`, `repository-forge-language-read`,
`repository-visibility-read` and `viewer-read` operations, with `resolveForeignProvider` choosing
the forge provider per host) precedes the user's question, and the answer seals the target in a per-target
context file (at most three foreign repositories per run). A foreign `build` checks Current state
paths through `repository-paths-check` at the context's base and seals the result; `apply` reuses
it without a network check and writes only to that sealed target. The repository that owns the skill comes from `metadata.source-repository` in the router
frontmatter, see [Guards](build-system.md#guards).

## Repository visibility

For an `autopilot` plan source, `repository-visibility-read` recognizes private repositories on
both GitHub and Gitea. On a private Gitea repository a security blocker becomes a neutral
appendix on a draft pull request, just as on private GitHub, instead of withholding the push.
An unavailable or unknown visibility remains treated as public. The Gitea capability follows
the probed `gt api` transport. A public Gitea candidate (`private`, `internal` and owner
visibility all public) is confirmed by an anonymous `curl` proof before the helper reports
`public`; see the [remote tracker guide](../user-guide/remote-tracker.md#issue-buddy-and-repository-visibility).

## Interactive planning gateway

The [planning gateway](../../src/shared/plan-input-gateway.md) returns a single issue reference,
forge or external, to `plan`, which plans it as one local file without asking; several references
stop with `several-issue-references`. The result is not a new canonical source type or a workflow
handoff. The local path and `plan-issue` share the
[issue-input read, comment filters and stop rules](../../src/shared/issue-planning-input.md).
The local path reads code at the fetched base OID and checks for a live planning claim without
taking one. It writes the plan to the invocation checkout, or below `RUNTIME_STATE_ROOT` in hidden mode,
without modifying the issue or its labels. The unattended planning entry and ownership boundaries are unchanged.

## Delivery orchestration boundaries

## Issue Buddy runtime boundary

Issue Buddy is an unattended workflow edge that judges trusted GitHub and Gitea issues and delegates plan
creation to a built-in planning worker. The orchestrator owns the pass, retry budget, report and
publication authority; it never reads issue, comment, plan, or commit prose itself. Issue-derived
content is confined to the delegated planning context and publication text is generated from fixed
templates.

The pass may be invoked from any checkout of the repository; every runtime helper keeps the primary
checkout as `cwd`, derived from the first `git worktree list --porcelain` record. There is no
whole-pass lock: each pass keeps a record (`passes/<passId>.json`, `pass-open`/`pass-close`) and
plans only issues it holds a per-issue planning claim for. `cleanup` alone removes leftovers of a
killed pass, from the read-only `pass-list` inventory, through `pass-prune` (a helper-verified
`process-dead` proof or confirmed staleness) and `trusted-prune` (trusted text no pass record
lists); a pass whose plans were all published unchanged withdraws its `issue-planning` worktree
after the helper's protected plan release (`worktree remove` with `publishedPlans`, anchored at
`refs/effective-flow/released/<RECORD_ID>/<tree>`), and keeps it only while a plan is preserved: a
kept worktree (`aborted`, reason `plan-preserved`) becomes removable once its plan is moved or
discarded, or under the helper proof
`preserved-plan-superseded`: the base's Implemented archive copy of the same name holds every
preserved byte, so the confirmed `cleanup apply` discards that one plan under the record lock and
removes the worktree. The claims are the state helper's
`planning-claim` group (`effective-flow-state-planning-claim-core.mjs`), shared with issue-sourced
`autopilot`, which claims in `run-init` and releases in `run-close`, and with `plan-issue`. The
loopback TCP mutation mutex covers only short local state work, never a fetch or forge call, and
waits at most 10 s. A batch pass skips a claimed issue as `issue-in-progress`; a single-issue pass
stops with `ISSUE_CLAIMED`. Each publishing pass plans from the fetched resolved base (the
configured `delivery.baseBranch`, else `origin/HEAD`, else `origin/main`) in its own
`issue-planning` worktree at the collected base OID, named to the plan writer by a validated
`Execution root:` line ([`parallel-issue-planning.md`](../adr/parallel-issue-planning.md)). Before collection it
reads repository visibility once through the remote tracker. Dry runs accept public, private, or
unknown visibility; publication is public-only in stage 1. Public operator runs use the operator's
forge credential, so scheduled publication waits for the later credential-isolation and bot-rule
work.

Issue Buddy reports use opt-in `reportVersion: 2` metadata for repository visibility and preserved
plan leftovers. New readers accept versions 1 and 2; version 1 behavior and schema remain
unchanged. Collection filters leftover metadata before judgment limits, slicing, and recovery.
Plan publication binds the collected base OID, the inspected branch tip, and the plan blob OID
before it records a result, so drift stops the pass without spending an issue retry.

Delivery is split across one orchestrator and two narrow leaf tools:

- `deliver` owns candidate discovery from current-session file-operation evidence, mandatory
  confirmation of the exact file/state manifest as the sole routine approval, automatic derivation
  and non-blocking display of ordered coherent commit groups, exact partition validation, fresh
  branch/worktree creation, selected-state transfer, validation, per-group staging, and verification
  of the resulting commits. There is no commit-group approval or refinement round; unresolved
  grouping stops before staging. The dependency-free `delivery-selection` runtime binds the selected
  staged or working-tree states to source `HEAD`, applies them to the refreshed base with conflict
  detection, and reconciles the exact resulting diff without emitting file content.

  Before any of that, and after the source execution-location receipt is verified, `deliver` runs
  one pre-evidence upstream step. The helper's `upstream-status` operation fetches the current
  branch's own upstream (`@{u}`) non-interactively (`GIT_TERMINAL_PROMPT=0`,
  `GCM_INTERACTIVE=never`) with a 60-second timeout. Only the default `ssh` gets
  `GIT_SSH_COMMAND=ssh -o BatchMode=yes`; a user-configured SSH command or program
  (`GIT_SSH_COMMAND`, `core.sshCommand`, `GIT_SSH`) or an SSH variant setting
  (`GIT_SSH_VARIANT`, `ssh.variant`) is used unchanged, because rewriting a user's command cannot
  be done safely across wrappers, quoting, and variants, so only the timeout bounds a host-key or
  passphrase prompt there. Every inherited `GIT_TRACE*` variable and
  `GIT_CURL_VERBOSE` is removed for the fetch, so its stderr cannot echo the SSH command,
  credentials, or fetched data. Its `fetch.error`, like a
  refused merge's `stderr`, redacts URL userinfo, query and fragment, and obvious token forms. It
  skips the fetch for a local upstream or an invalid remote or merge ref, and classifies the
  branch as `detached`,
  `no-upstream`, `upstream-gone`, `untracked-upstream`, `up-to-date`, `ahead`, `behind`,
  `behind-overlap`, or `diverged`, where `upstream-gone` means a tracking ref Git knows no longer
  resolves to a commit while `untracked-upstream` means Git resolves no tracking ref at all — a
  URL in place of a remote name, or a fetch refspec that does not map the merge ref — so a fetch
  that succeeded is not contradicted and `fetch.stale` stays `null`, and where `behind-overlap`
  means an incoming path overlaps a staged, unstaged, untracked, or ignored local path or an
  incoming gitlink. A failed status call, a failed, stale, or
  skipped fetch, and every state without a possible update end the step with a notice. Only `behind`, `behind-overlap`, and
  `diverged` load the lazy `source-upstream-sync` fragment, which asks the user and, on an explicit
  confirmation, calls the helper's `fast-forward` operation: a dry run, then `--apply` against the
  pinned branch, `HEAD`, and upstream OIDs, running `merge --ff-only --no-overwrite-ignore` with
  hooks disabled and post-verifying the new `HEAD` and every previously dirty or ignored path. A
  failure reports `mutationMayHaveSucceeded` and Git's capped `stderr` where available; `true`, or
  a missing field, is a hard stop before selection. Unanswered
  and non-interactive runs continue without an update.

  The step sits before evidence capture, and therefore before `bind-manifest`, because the manifest
  binds the selected states to source `HEAD` and `verify-source` reports any later `HEAD` change as
  `SOURCE_DRIFT`; an update after binding would force a fresh confirmation. The source-checkout
  invariant therefore reads "unchanged from the moment the source evidence is captured", with the
  confirmed fast-forward as its only earlier write. It compares against `@{u}`, not
  `delivery.baseBranch`, so on a feature branch a conflict with newer base content can still stop
  `transfer` later.

  The helper's read-only `committed-range` operation (payload `{root, baseRef, baseBranch,
knownOids}`, never fetching) serves the lazy `deliver-committed-range` route, which applies when
  the reconciled candidate is empty and the checkout is clean. It lists `<baseRef>..HEAD` oldest
  first, with each commit's parents, subject, and paths, the range's changed paths, and
  `foreignOids`: every range commit outside the session-known `knownOids` plus every merge. It
  fails closed with `DETACHED_HEAD`, `BASE_UNRESOLVED` (a missing ref, or one outside
  `refs/remotes/origin/`), `HEAD_IS_BASE`, or `INVALID_PAYLOAD`. A clean range hands off to a plain
  direct `pr` call; the fragment owns the conditions and outcomes. With a dirty checkout the
  operation only feeds one notice that committed work is excluded, and only when the configured base
  resolves to an `origin` remote-tracking ref and the checkout is attached to a non-base branch;
  otherwise the read fails and a failed read adds no notice.

  The helper's read-only `publication-preflight` operation classifies the pull-request writer that
  step 1.1 observed, with no Git access, runner, or state. Its payload carries `hostPolicy`
  (`unrestricted` or `restricted`), `writer`, `source`, and optionally `head` and `base`. The writer
  is `{kind: "provider-helper", probe}`, where `probe` is `null` only under `restricted` and
  otherwise `{ok, code?, pullRequestCreate}`, or
  `{kind: "host-tool", name, explicitHead, boundBranch}`; `source` is `{branch}`, with `null` for a
  detached checkout. Without `head` and `base` the scope is `writer` and the head-dependent reasons
  are not evaluated; with both it is `pair`. The result carries `status`
  (`supported` or `unsupported`), `scope`, `reasons` in the fixed order `head-is-source-branch`,
  `head-is-base`, `host-policy-restricted`, `helper-probe-failed`, `pull-request-create-unsupported`,
  `host-tool-not-supported-by-pr`, `host-tool-no-explicit-head`, `host-tool-bound-to-other-branch`,
  and `probeCode`, the helper's error code behind `helper-probe-failed`. Every host-tool writer is
  unsupported, because `pr` publishes only through the provider helper's `pr-create`. The lazy
  `deliver-publication-preflight` fragment owns the stop reports and the alternatives. The operation
  has three call sites: step 1.1 in writer scope before the upstream check, step 3.3 in pair scope
  with the derived head and the resolved base before any branch is created, and the resume path,
  which runs the same observation and a pair-scope call for the record's branch before step 4.3.

  On T3 Code, a top-level, interactive, visible run under a restricted policy may describe the writer
  as `{kind: "host-thread", writerName, launcherName, bindsExistingWorktree, readBackAvailable}`. It
  is supported when a launcher can bind a thread to an existing worktree and the host can read pull
  requests back; it is exempt from `host-policy-restricted`, adds `host-thread-launch-unavailable` and
  `host-thread-read-back-unavailable` to the reasons, and the result carries `transport`
  (`provider-helper`, `host-thread` or `null`). `deliver` asks for consent once, then hands `pr` the
  `Publication transport: host-thread` handoff lines. The lazy `pr-publication-thread` fragment
  launches one idle top-level thread bound to the delivery worktree, checks its binding before the one
  instruction, has it create the pull request with placeholder text, and then verifies head, base and
  head SHA, sets the final title and body once, and runs the post-return integrity checks, all through
  host reads. `deliver` withdraws the delivery worktree only after the thread is confirmed idle.
  Rationale, rejected alternatives and the residual risk:
  [T3 Code publication thread](../adr/t3-publication-thread.md).

- `commit` owns only `git commit` for an already staged diff. It never selects, stages, unstages, or
  validates files. A delivery caller supplies a verified execution-location receipt, declared path
  group, and expected index-tree OID; the result reports enough exact Git state for the caller to
  verify the parent, branch, commit tree, and remaining changes; the report names the full
  40-character commit OID (64 in a SHA-256 repository), never an abbreviation.
- `pr` owns only publication of commits from a prepared branch. A direct call requires a clean,
  attached, non-base checkout; `deliver`'s committed-range route makes exactly such a call for
  session-made commits, and `pr`'s `push -u` (including its upstream-config write) stays `pr`'s own
  write. A returning delivery caller supplies the exact head, base, verified
  head OID, and successful commit-only evidence. `pr` never creates or switches a branch, stages or
  commits files, or treats dirt in another checkout as PR content.

After manifest confirmation, `deliver` proceeds automatically through transfer, validation,
sequential commit execution, and PR publication while preserving every fail-closed boundary.
Manifest drift requires redisplay and reconfirmation. It stages and verifies one derived group at a
time. If a later group, hook, receipt check, or tree comparison fails, earlier commits and all
remaining local states stay on the run-owned branch/worktree; no push or PR occurs and no successful
commit is rewritten. Only a clean final branch with a non-empty verified commit range is handed to
`pr`, after the worktree is removed through its ownership-safe lifecycle and the local branch is
retained.

Implementation workflows use the same boundary at handback: they preserve verified earlier
commits, stage only their recorded residual output, call `commit`, verify its receipt, and call `pr`
only for an effective `pr` completion. Completion precedence is established before delivery setup.
Exactly one unambiguous affirmative current-invocation request for `pr`, `merge`, or `branch`
overrides `delivery.completion`; negated, hypothetical, descriptive, or alternative wording does
not. The report records both configured and applied values without mutating configuration.
Invoking `deliver` is itself explicit `pr` intent, so that tool never inherits another completion
action; its single exception is the local completion path below, which `delivery.completion: merge`
and a locally resolving base select.

## Persisted worktree lifecycle

[`src/shared/worktree-lifecycle.md`](../../src/shared/worktree-lifecycle.md) is the common lifecycle
contract for every Effective Flow-created delivery, partial-diff, plan-publication, merge-gate, and
`apply-review` component worktree. It consumes the canonical execution-location receipt and runtime-state safety contracts
instead of restating repository identity, path containment, ignore, or tracked-state rules. The
delivery and component-worktree creation paths both register through this shared contract;
user-created, reused, and harness-managed worktrees remain outside Effective Flow ownership.

Eight tools can create an Effective Flow-owned worktree: `build`, `fix`, `docs`, `refactor`,
`maintain`, `iterate`, `merge-gate` and `plan`, whose publication commits the plan in a temporary
worktree under its own `<SESSION_ID>-plan-publication` path. They reach `worktree-integration` only through a lazy
pointer, so each also eagerly includes
[`src/shared/worktree-record-obligation.md`](../../src/shared/worktree-record-obligation.md). That
short fragment makes loading `worktree-integration` mandatory before any `git worktree add`, requires
the record write immediately after the `effective-flow-created` receipt, and adds an exit
self-check that each tool triggers with one line in its completion step. The self-check derives its
set from durable state through one read-only `worktree inspect` call with the run's `sessionId`
and `executionRoot` = `RUNTIME_STATE_ROOT`, since the run's own worktree may already be withdrawn:
the helper returns the session's records, which the caller filters to the run's `workflow`, and as `unrecorded` the
registered worktrees under its session paths that no record names. The self-check accepts only a deleted record with an unregistered worktree, or a record in `cleanup-ready`,
`aborted`, `failed` or `cleanup-failed`. It sets a record left `active` to `aborted` or `failed`
once, reports an unrecorded registered worktree as a manual-reconciliation defect, and never
removes or claims a worktree or backfills a record. `iterate`'s pull-request checkout shares the
in-place and stop-if-held rules with `merge-gate`: in place when the invocation checkout is clean
and on the head branch, otherwise one owned worktree for the existing head branch without `-b`
under purpose `delivery`, recorded at once and closed through the handback after the push.
`merge-gate`'s own sequence is described below. A guard test in
`test/worktree-lifecycle-contract.test.mjs` derives the host set from every tool that includes
`worktree-integration` eagerly, lazily or transitively, and requires the eager obligation include
in each.

After receipt creation, each owned worktree gets a versioned record under
`<RUNTIME_STATE_ROOT>/.effective-flow/worktree-runs/`. The record binds the session or component,
workflow and purpose, canonical repository and worktree identities, branch and creation OID,
ownership, timestamps, lifecycle status, and branch follow-up policy. Records are atomic,
gitignored runtime state. Every write, replacement, lock, or deletion revalidates the exact
absolute runtime handle through the runtime-state safety guard.

The record's immutable `creationOid` identifies the commit from which the worktree branch was
created; it is not a frozen expected branch tip. Fresh verification requires that `creationOid`
still resolves as a commit and is an ancestor of the current recorded branch tip. Valid committed
work can advance `HEAD`, while rewritten or divergent history that breaks this ancestry fails
closed and blocks cleanup.

The state machine is explicit: creation starts at `active`; durably securing the intended changes
on the branch or completing component integration moves to `cleanup-ready`; controlled stops and
errors move to `aborted` or `failed`.
The way back is adoption, `aborted` or `failed` → `active`.
[`src/shared/plan-pr-continuation.md`](../../src/shared/plan-pr-continuation.md) performs it to resume
an interrupted run on a published plan's pull request. Under the record lock it freshly proves an
Effective Flow-created `delivery` record with no foreign lock or claim, the same repository,
runtime-state root, branch, and workflow, exactly one matching Git registration that is neither
locked nor prunable, a `creationOid` equal to the freshly fetched remote head and an ancestor of
the local tip, and a clean worktree. It then rewrites only `status`, `reason`, `updatedAt`, and
`sessionId`; `creationOid`, the branch, and the receipt snapshot never change. A harness-managed,
user-managed, or recordless worktree is never adopted.

`iterate` takes up its own `delivery` worktree on a concept pull request with
`adoption: "iterate-continuation"`, so that a call that could not push keeps its commits. It accepts an
`aborted` or `failed` record of `iterate`, and also an `active` one when the caller passes
`ownerEnded: true`, which states that the person said the earlier call ended, and its session as
`expectedSessionId`. The helper compares that ID under the record lock, so one answer never lets two
calls take the worktree one after the other. Here the fetched head
need only be an ancestor of the tip, so the branch may hold unpushed commits
([`iterate-concept-pull-request`](../../src/shared/iterate-concept-pull-request.md), "Own worktree").

`deliver`'s local completion path (`src/shared/deliver-local-merge.md`, lazy from step 1.1) merges
the verified commits into a local base branch without a forge. Two operations of the
`delivery-selection` runtime carry its writes, each a dry run unless called with `--apply`:
`local-merge` moves the base by compare-and-swap against an explicit expected OID, after checking
that the base is checked out in no other worktree and used by no rebase or bisect, and, with the
source on the base, aligns only the selected index entries under Git's own `index.lock` before the
ref moves; `local-merge-commit` builds the merge commit for a moved base in the delivery worktree
and restores it afterwards. Both run with hooks disabled. `worktree remove` accepts an
`integratedInto` input for one `partial-diff` record, proves the tip is in that branch and
compare-and-deletes it, the only override of the `retain` branch policy. The ledger carries the
completion path, so the resume entry recomputes it and runs the local checks in place of the
publication-path check.

`deliver` adds a second, separate adoption for its own `partial-diff` records, selected by the
explicit `adoption: "partial-diff-resume"` discriminator; a `partial-diff` record without it still
fails the `purpose` proof. The route rests on a delivery ledger that `deliver` writes after its exact
reconcile and extends after each verified group commit. The resume proves, under the record lock, the
record, the ledger, the commit history (the ledger's commits plus at most one provable unrecorded
tip), a clean or exactly-next-group index, the residual worktree content, the source manifest and a
visibility not weaker than the ledger's; it rewrites only `status`, `reason`, `updatedAt` and
`sessionId`. A `release: "partial-diff"` transition moves a record that cannot be resumed to
`cleanup-ready` under a replacement proof set, discarding the proven residual on the ledger route
under the worktree's Git index lock while keeping every discarded file under
`refs/effective-flow/released/<RECORD_ID>/`, and `cleanup` then removes the worktree and ledger and
keeps the branch. The lifecycle helper stays
in `effective-flow-state-worktree-core.mjs`; the ledger lives in `effective-flow-state-ledger-core.mjs`
and the recovery proofs and operations in `effective-flow-state-recovery-core.mjs`, which imports the
former's internals and is never imported by it ([Build system](build-system.md#runtime-scripts)). The
`deliver` side is a lazy resume entry at step 1.1, `src/shared/deliver-partial-diff-resume.md`, whose
step map lists what a resume skips and reruns; the proofs and call shapes are in
`src/shared/worktree-partial-diff-recovery.md`.

`build`'s failure attribution adds the `base-validation` purpose: path
`BASE_DIR/REPO_NAME/SESSION_ID-base-validation`, branch `base-validation/<SESSION_ID>`, policy
`delete-after-integration`, created by the orchestrator at `baselineHead` and removed by it after the
narrow base run. A never-integrated branch is compare-and-deleted only while its tip is
`creationOid`, else kept, and `cleanup` applies the same proof
([`src/shared/worktree-lifecycle.md`](../../src/shared/worktree-lifecycle.md)).

Issue planning adds the `issue-planning` purpose on the same pattern: path
`BASE_DIR/REPO_NAME/SESSION_ID-issue-planning`, branch `issue-planning/<SESSION_ID>`, policy
`delete-after-integration`, with the same unadvanced compare-and-delete exception. Its planning runs
also share the per-issue claims of the state helper's `planning-claim` group
(`effective-flow-state-planning-claim-core.mjs`), one record per issue below
`.effective-flow/planning-claims/<TARGET_KEY>/<ISSUE_KEY>.json`. `acquire`, `release` and each
`prune` item run under a per-issue guard directory (`.<ISSUE_KEY>.guard` beside the record, the
pattern of the `lock` guard), so a removal can never unlink the claim a new run acquired between its
verification and its unlink; a guard held for more than 10 s is reported and never broken by age.
The same group's `implementation` family keeps one claim per plan an approved-plan `autopilot` run
implements, below `.effective-flow/implementation-claims/<TARGET_KEY>/<PLAN_KEY>.json`; its prune
proofs are `run-ledger-closed` and `process-dead`, never age, because implementation runs outlast
the two-hour staleness mark. Plan pull-request runs also keep a per-repository ordering hint below
`.effective-flow/autopilot-attempts/`, which scheduled Issue Buddy discovery reads and which
decides nothing.

`merge-gate`'s own checkout carries the `merge-gate` purpose: path
`BASE_DIR/REPO_NAME/SESSION_ID-merge-gate`, `retain`, on the pull request's existing head branch.
[`src/shared/merge-gate-checkout-boundary.md`](../../src/shared/merge-gate-checkout-boundary.md)
fixes its provisioning order: an explicit-refspec head fetch with `--no-write-fetch-head`,
`git worktree add` of the existing local branch or `--track -b <head>` from
`refs/remotes/origin/<head>`, the `creationOid` read, `worktree record-init`,
`git merge --ff-only`, then the `headSha` identity check. A failed fast-forward withdraws the
worktree and its record, keeps the branch and ends at local divergence; a failed provisioning fetch
provisions nothing and ends the round with its reason recorded. A reused clean in-place checkout
runs the fetch, the fast-forward and the identity check without a record.

A stopped `merge-gate` record stays `aborted` or `failed` and is released only by `cleanup plan` and
`cleanup apply`, which pass `mergeGateRelease` to `evaluateEligibility` in
`effective-flow-state-worktree-core.mjs`. For that purpose the flag adds `aborted` and `failed` to
the claimable statuses and waives condition 6 (`creationOid` ancestry), and a fail-closed
no-unpushed-commits proof guards the removal instead; the proof applies only to a record in one of
the four removable statuses whose worktree is proven ours or fully gone, and any other record gets
`blockers: []`. A present worktree needs the other conditions, no merge, cherry-pick, revert, rebase
or sequencer operation in progress, and an empty `git rev-list HEAD --not --remotes`. A fully gone
worktree needs conditions 1, 8 and 9 and the receipt fields of 2, and its branch gone or passing the
same `rev-list` from its tip. No fetch runs, and the proof is re-derived under the record lock
before the claim. Every blocked cleanup entry carries a `blockers` array, and a `merge-gate` entry
draws it from `unpushed-commits`, `in-progress-operation` and `proof-unavailable`; a proof Git call
that fails or times out yields `proof-unavailable`. `worktree remove`, `worktree inspect` and
adoption never set the flag, the record is not rewritten before the claim, and removal never
forces, never prunes and keeps the head branch.

A record that fails `readRecord`'s schema is a third cleanup class, `invalid-record`, which rewrites
nothing and lets no field of the record authorize an action. `cleanup plan` returns each such record
exactly once: as an `invalid-record:<RECORD_ID>` item (`kind: invalidRecord`) with `schemaReason`,
`action` and `itemDigest`, or as a blocked entry with the same `itemId`, `schemaReason` and
`blockers` and no `reason`. A file name that is no record ID is blocked with `itemId: null`,
`fileNameSha256` and `invalid-record-id`, and its name is never echoed. Evidence is limited to
helper-derived facts, the validated `worktreePath` and the schema-problem code. The item's `blockers`
come from the single closed `BLOCKERS` vocabulary in `effective-flow-state-worktree-core.mjs`:
`invalid-json`, `no-worktree-path`, `record-locked`, `ledger-present`, `unsafe-ledger-directory`,
`status-not-terminal`, `recorded-elsewhere`, `half-gone` and `worktree-present`.
`recorded-elsewhere` is computed from the records alone: the path of a valid record, of a
non-terminal invalid one, or the parent of a valid `apply-review` record's path or anything below
it. Terminal invalid records that share a path do not block each other.

The only action is `absent`: the path is unregistered and `lstat` reports ENOENT, and only the
record file is deleted. A path that is registered and present is blocked as `worktree-present`, one
that is only registered or only present as `half-gone`; neither has an action. The class runs no
Git call in the recorded path and never removes a worktree: an invalid record proves nothing about
who owns the checkout now at its path, which may be a user's own checkout at a reused path. The user
removes a present worktree with `git worktree remove <path>` and reruns cleanup, which then offers
the record as `absent`. Branches are never touched. A worktree an invalid record names leaves
`unrecorded` only in `cleanup plan`, where `sessionId` is null, so session-scoped `worktree inspect`
still reports it.

`cleanup apply` re-derives an `invalid-record:` item from fresh evidence, then again under the
record's own lock right before the deletion; its sandbox preflight probes only the record directory.
An item that differs fails as its own `PREVIEW_MISMATCH` (carrying its `blockers` once it is
blocked, `worktree-present` for a worktree that appeared meanwhile); a difference found before the
first write still ends the whole call. A failed record deletion is `REMOVE_FAILED` with the record
kept. A call selects at most 64 `worktree:` and `invalid-record:` items together, and the helper
runs them in the order `worktree:`, `invalid-record:`, `legacy:`, `config:`.

An eligible cleanup actor serializes a fresh read and validation with a per-record lock, then
claims `cleanup-ready` or `cleanup-failed` (in `cleanup apply`, also a stopped `merge-gate` record)
as `cleanup-in-progress` with its run ID and timestamp.
A failed normal removal returns to `cleanup-failed`; complete and reverified worktree and branch
cleanup removes only that actor's record. A `delete-after-integration` branch that `git branch -d`
refuses is kept and the item reports `BRANCH_RETAINED` with the unproven commits, its worktree and
record already deleted. Only an `apply-review` call carrying `integrationRoot` may then prove every
component commit by exact patch-id against the branch checked out there and compare-and-delete
the ref; `cleanup apply` never carries that proof. Besides the unadvanced `base-validation` and
`issue-planning` branches it compare-and-deletes at `creationOid` (below), its only other ref
deletion is a confirmed `branch:` item: the helper proves offline that a local delivery branch landed in
`origin/<delivery.baseBranch>` (`ancestor`, `tip-tree` or `squash-tree`), re-proves it under the
apply call and compare-and-deletes it, with no fetch, forge call or remote-ref change
([`src/shared/cleanup-branches.md`](../../src/shared/cleanup-branches.md)). Foreign locks and claims are never stolen, even
when they appear old.

Cleanup derives eligibility from the intersection of independent evidence: owned lifecycle,
matching receipt, current Git registration, branch and purpose agreement, clean status, and the
absence of `locked` or `prunable` attributes. It never targets the main worktree or its own
execution worktree and never uses `--force`, broad `git worktree prune`, or `git branch -D`.
Existing worktrees without a lifecycle record remain diagnostic-only. There is no TTL, heartbeat,
or stale-after configuration: an old `active` or `cleanup-in-progress` record can represent a
crash, but elapsed time cannot prove cleanup eligibility.

Every cleanup run reconciles partial outcomes and reports removed worktrees, failed attempts, and
all remaining linked worktrees except the main worktree. A current linked execution worktree
remains in that final inventory even though it is excluded as a removal target. Each retained
entry carries its checkout identity, observed status, individual retention reason, and safe next
step.

## One portable build

The build generates a single output from the source: `dist/portable/effective-flow/`, with bundled
`workers/effective-flow-<name>.md` contracts that are loaded one at a time and delegated through the
harness's built-in general-purpose subagent mechanism. It is what DALO and Skills CLI install, what
`./install-skill.sh local` copies and `./local-link.sh` links for Claude Code and Codex, and the
only content of the release archive and the delivery branch. The build output carries no sidecars,
tier variants or inventories, and `scripts/distribution-smoke.mjs` fails when a native directory, a
sidecar or an inventory appears.

Rendered-reference guards ensure every worker reference has an exact worker contract. Portable
instructions never request those identifiers as custom roles: if built-in delegation is
unavailable, they fail clearly instead of pretending that a worker ran, while a single spawn the
host refuses at run time takes the delegation mandate's inline fallback. The caller starts a worker
with zero inherited turns when supported, otherwise the smallest supported history, and supplies
the compact, self-contained handoff defined by the delegation mandate. The worker remains a leaf,
bound by the contract text alone: the built-in subagent mechanism offers no per-worker tool
withholding.

The release archive is not a supported end-user installation interface; it exists for verification
and release maintenance. The default branch publishes only the portable skill at
`effective-flow/`, which is the payload consumed by DALO and Skills CLI.

## Caller and worker model profiles

The model running the Effective Flow tool is the **caller**: it interprets the workflow,
delegates work, and integrates the results. Workers have independent,
role-specific profiles. Every profile is one of four provider-neutral **model tiers**:
`mechanical`, `standard`, `deep-fast` and `deep`. The five Quality implementers declare
`deep-fast` (Claude `opus` with `medium` effort, Codex `gpt-6.2-sol` with `medium` reasoning
effort) and escalate to `deep` only on a packet's second failure; reviewers and the merge-conflict
resolver declare `deep` (Claude `opus` with `high` effort, Codex `gpt-6.2-sol` with `high`
reasoning effort); documentation, testing, validation, and other support roles declare `standard`
(Claude `sonnet`/`medium`, Codex `gpt-6.1-terra`/`medium`). `mechanical` (Claude `haiku`/`low`,
Codex `gpt-6-luna`/`low`) is reserved for read-only drafts or fact returns that meet the eligibility criteria in
[Build system](./build-system.md#model-tiers); the PR body draft in `pr` step 9 is the first such
site, besides the no-op nested-spawn probe. The individual
files under `src/agents/` remain the exhaustive source of truth for which role belongs to which
tier; `MODEL_TIER_MAPPINGS` in `build.mjs` is the only place the concrete values live. Tiers are
build metadata and no configuration key, so `executionProfiles` stays the only model-related
project setting (see [Configuration ownership](./configuration.md#model-tiers)).

Tiers also govern spawns that are not workers. Every spawn instruction in `src/tools` and
`src/shared` carries a spawn-site marker that the build replaces with the site's resolved tier and
its values keyed by spawn mechanism (Claude and Codex), so every spawn passes a model and
effort and none inherits the parent's by omission. The lazily loaded `model-tiers` fragment owns
the rules: a bounded one-step margin (a `deep` default never moves down; a `standard` default may
move one step with a stated reason; a retry runs at least on the role or site default) and the
host overrides. A Fast attempt passes only its Fast reference's own values, never the site's tier
line (owned by `execution-profiles`). A per-spawn tier now wins over `CLAUDE_CODE_SUBAGENT_MODEL`; `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`
is the opt-out for the model: Claude Code then drops the Agent tool's `model` parameter, and the
orchestrator passes only the tier's effort; `CLAUDE_CODE_EFFORT_LEVEL`
overrides the effort and is not detected. See
[Per-spawn model tiers](../adr/per-spawn-model-tiers.md) and
[Model tiers](./build-system.md#model-tiers).

Caller defaults are deliberately documentation rather than generated skill configuration.
This keeps Effective Flow from overriding a user's global or project harness settings and lets
the caller be escalated for unusually ambiguous or architecture-heavy work without changing
the worker fleet. Claude can apply a model or effort override from skill frontmatter for the
current turn, but the next user prompt returns to the session selection; Effective Flow therefore
does not place a caller override in its router. Worker contracts contain no model metadata, but
spawn sites pass the tier's values for whichever harness executes them. A portable host with neither spawn mechanism
inherits the parent's model and says so once.

The execution-profile capability is a per-spawn tier line. For the five implementation roles
selected by the validated project-routing table, the build renders a Fast tier line beside the
Quality line of exactly that spawn site; no sidecars, aliases, variants or inventories exist. A run
may select Fast only on a harness the generation's qualification snapshot records as qualified. The
mappings and eligible route classification are centralized in `build.mjs`.

`src/shared/build-delegated-run.md` (the `build` run body), `src/tools/refactor.md` and
`src/tools/fix.md` are the only sources authorized to use a Fast profile reference, each only inside its initial implementation phase (the
`profilePhaseAuthorizations` map in `build.mjs`). All three adopt it: `build` Phase 2, `refactor`
Phase 3 after its Phase 2 baseline, and `fix` Phase 3 after its failing-test step, carry the five Fast references inline
on the implementer selector lines and lazy-load the policy, whose "Initial implementation phase"
section owns their shared packet contract, and the workflow-record fragment. A rendered Fast tier
line therefore does not make a run select Fast by itself: the adopting workflow executes the runtime
eligibility and capability gate for every initial packet immediately before selection, uses Fast
only for the first attempted spawn of an eligible packet in an active generation, and continues a
failed attempt exactly once with the routed Quality implementer from the retained state in the same
checkout. On Claude Code, the presence of
`CLAUDE_CODE_SUBAGENT_MODEL_FORCE` produces `profile-unavailable` and selects Quality; an actual
host rejection after a Fast request remains the distinct `spawn-rejected` fallback. In `fix`, the
failing-test paths of Phase 3 step 1 are write exclusions of a Fast packet, a Fast packet adds the
routed deep reviewer in Phase 4 (spawn site `fix/routed-review`), and every later implementation
pass is Quality-only.

## Local pilot measurement boundary

The shipped pilot runtime is a fourth dependency-free script subsystem. Its entry point, core,
and protocol modules are copied byte-for-byte into the build, but all evidence belongs to the
verified runtime root at `.effective-flow/model-tiering-pilot/` and, for the helper's
gate-observation capability files, `.effective-flow/pilot-observation-handles/`; none belongs in
`src/`, `dist/`,
the merge-gate behavioral-evaluation archive, or the tracked project-setup ADR. The protocol module
is the executable authority for bounded schemas, limits, timing, aggregation, metrics, adoption
gates, and enums. The build reconciles its policy projection with
`src/shared/execution-profiles.md` and its documentation projection with the marked mirror in the
[protocol guide](model-tiering-pilot-protocol.md).

Configuration, lifecycle state, and the rendered tier line are intentionally independent. The
strict `executionProfiles.fast.enabled` row admits a project to the lifecycle, a generation owns
baseline/active/suspended/review state, and the tier line proves only that the build rendered it.
No one layer activates another. Setup block 10, from Guided or a Targeted
request, writes the row and offers the confirmed `begin-baseline` and `resume` actions; `build`
reads the row and the generation, never calls either action, and lets the helper activate a
baseline generation, which it does only once the preregistered window and sample are met.

`build` owns its workflow record through
[`src/shared/pilot-measurement-workflow.md`](../../src/shared/pilot-measurement-workflow.md), loaded
lazily in Phase 2. A measured run (enabled configuration, recognized harness, proven `baseline` or
`active` generation) first calls `activate` when the generation is in `baseline`, classifies every
initial packet under the state that results, reserves all of them with one `start`,
calls `start-packet` immediately before each packet's first spawn and `finish-packet` when its
initial phase ends, and calls `finalize` exactly once at every exit. Admission is serialized: any
in-flight reservation makes `start` fail and the run proceeds as unmeasured Quality. A critical
incident is recorded through `record-incident` by its category; the helper maps it to the
suspending outcome. After any incident, no packet not yet spawned in that run attempts Fast, and an
unpersisted incident is retried only on confirmation, otherwise pointing to Guided setup's
`Disable`. The workflow never suspends for a failed finalization: the helper persists
`finalization-failed` itself on a mid-write fault, and lock contention or a rejected request leaves
the pilot unchanged. Either way the run offers a confirmed `reconcile-record` in the same run,
because no later run holds the workflow capability; otherwise an open reservation is closed by
`abandon-reservation` in a later `cleanup` run (once its owning process is proven gone, or after 24
hours with confirmation), an orphaned `merge-gate` observation by `abandon-observation` in a later
`cleanup` run (once older than 24 hours and named by no wisdom file), and any other incomplete
record only by `begin-review` and `discard-generation` with the pilot disabled, which discards the
generation. `refactor` and `fix` follow the same recording contract.

Minimal workflow records and optional detailed traces are separate channels. A trace requires an
explicit request in the current run; project configuration cannot confer that consent and no
consent identity or text is retained. `merge-gate` has a third, deliberately unlinkable channel:
while a baseline or active generation exists, non-observer runs may contribute anonymous
period-level correction observations, but never a workflow-record identifier. The runtime fails
toward Quality, preserves incomplete evidence for reconciliation, and separates private aggregate
evaluation from any later publication approval.

The storage layer is crash-safe and capability-bound. Namespace serialization admits at most one
current generation; lifecycle locks exclude packet writers during review and deletion, while
separate packet locks permit unrelated timers to overlap. Suspension transitions freeze every
admission path until complete. Timing receipts bind cross-process intervals to the packet and prove
monotonic, wall-clock, boot, and salted-host continuity. Review binds evidence plus private/public
aggregate digests, and deletion uses exclusive digest-named tombstones with fail-closed retry
inventory rather than unscoped recursive cleanup.

## Diff baseline

`build`, `fix` and `refactor` act on "the files this run changed" in several steps: documentation
sync, validator routing, reviewer scope and, in `build`, the formatter. The diff baseline computes
that set instead of leaving each step to estimate it. The contract lives in the lazily loaded
[`src/shared/diff-baseline.md`](../../src/shared/diff-baseline.md); the fifth dependency-free
script subsystem, `diff-baseline.mjs` over `diff-baseline-core.mjs`, does the work. Its snapshot
mechanics, what they guarantee the real repository and what the helper refuses are described under
[Runtime scripts](build-system.md#runtime-scripts). It is distinct from `refactor`'s Phase 2
behavior baseline, which records check results.

Each run captures exactly once, after its execution-location receipt is verified and any owned
setup ran, and before its first implementation write: `build` at the end of Phase 2 step 0, `fix`
at the end of Phase 3 step 0, and `refactor` after its behavior-baseline checks are documented, so
files those checks generate never count as the refactoring's change. Every delivery mode captures
the same way, which gives an in-place run, a reused worktree, or a run that starts on a dirty tree
a reference point that a creation OID alone never provided. Because `fix` may no longer write
before capture, its Phase 2 only specifies the failing reproduction test, and the test-writer
writes it at the start of Phase 3, after capture and before any implementer.

The run renders its delta before documentation sync, before every validation or review round and
after every correction or incorporation pass. The latest render's path list drives all consumers:
it is the documentation-sync change set, it selects the `code-validator` routing buckets (whose
checks still run at repository-native breadth), it routes reviewers and, in `build`, it names the
files to format. Every reviewer assignment names the absolute `diff.patch` path plus only the
reviewer's routed bucket's slice of the path list; baseline and tree OIDs stay with the
orchestrator. The four reviewer workers eagerly include
[`src/shared/reviewer-assigned-change.md`](../../src/shared/reviewer-assigned-change.md): given a
diff path, they assess its hunks for their assigned paths and read other hunks and full files only
for context, never relying on the implementer's report; without one, as for the entire codebase or
a described area in `review`, they review the assigned files as before. `review` hands over a diff
for every diff scope (uncommitted changes, commit, range, branch, pull request) from the fourth
operation `compare`, defined in [`src/shared/review-scope.md`](../../src/shared/review-scope.md);
there the diff is the change and, when the checkout is not the reviewed head, working-tree files
are context only. When
`iterate` or `apply-review` runs several items in one checkout and the delegation handoff supplies
an owned or affected file set, the item renders only that literal path scope, so a sibling's edits
never enter its change.

Every render records its `currentTree` in `rendered-trees.json`. A **delta render** passes
`sinceTree`, which the helper accepts only when it equals a `currentTree` an earlier render of the
same handle recorded; any other value is `INVALID_INPUT`. It applies `scope` exactly as the
cumulative render does, writes `delta.patch` and `delta-paths.json`, and returns `deltaDiffPath`,
`deltaPathsPath`, `currentTree` and `deltaEntries`; it never touches `diff.patch` or `paths.json`,
and an equal tree yields an empty delta. The lazily loaded
[`src/shared/review-depth.md`](../../src/shared/review-depth.md) fragment, included by `build`
(Phase 6), `fix` (Phase 4) and `refactor` (Phase 4), builds on it (`planning-batch` is a fourth
loader that uses only its triggers and floor boundaries, for the planning ladder): the `currentTree` of the render
that fed the first review is retained as `reviewTree`; after the one incorporation pass, a
cumulative render and a delta render with `sinceTree: reviewTree` define the changed areas for the
scoped re-check. When triggers (a), (b) and (d) cover every path of a reviewer's non-empty delta
slice and that reviewer runs the full pass, it replaces that reviewer's scoped re-check and delivers
the three-part report. Under partial coverage, the re-check still verifies all corrected findings
and searches for introduced defects only in uncovered changed areas, before the full pass runs.
Triggers (a)–(d) widen only their own paths to a full pass, and the fixed floor
(nine boundaries, classified per path from path and hunks, `uncertain` failing closed) applies to
every correction no later review covers. Without a retained `reviewTree`, every affected routed
reviewer runs a full pass on the cumulative path list. `fix` has no reviewer re-check by default:
the orchestrator runs both renders and writes the report, and a floor hit or trigger starts
`generic-product-reviewer` for the full pass.

The directory lives at `<RUNTIME_STATE_ROOT>/.effective-flow/runs/<RUN_ID>/diff-baseline/`, which
is distinct from the worktree lifecycle records under `worktree-runs/`; the diff baseline owns only
the `diff-baseline/` subdirectory of its run directory. A successful run discards it; an aborted or
escalated run leaves it for `cleanup`, which lists stale diff baselines in its dry run and deletes
one only after explicit confirmation. Because the diff can carry working-tree secrets, it stays in
ignored runtime state with owner-only permissions and is never quoted into a tracker item, pull
request, commit or report.

## Runtime-state locks

Three `mkdir` locks below `<RUNTIME_STATE_ROOT>/.effective-flow/` serialize shared writes:
`memory.lock` for every `memory.json` writer, `iterate-commit.lock` for `iterate` commit critical
sections and `apply-review-commit.lock` for `apply-review` commits. Workflows no longer replay the
protocol from prose; the shipped `effective-flow-state` runtime helper
(`effective-flow-state.mjs` over `effective-flow-state-core.mjs`) performs it, on top of the shared
`runtime-state-guard.mjs` module that belongs to no pair, like `process-runner.mjs`. The guard
proves `cwd` is the main checkout's toplevel and that every mutation target sits below an
untracked, git-ignored, symlink-free `.effective-flow/`; `diff-baseline-core.mjs` uses the same
module. Mechanics and error codes are described under
[Runtime scripts](build-system.md#runtime-scripts).

The helper has lock, memory and harness operations, each exactly two argv tokens with one JSON object on stdin through
a here-string. `lock acquire`, `lock release`, `lock inspect`, `memory reserve`, `memory set-marker` and
`memory migrate-directory` are non-destructive or read-only and are the only operations a rule may
name. `lock break` is destructive and `harness allow-rules` writes the settings file that holds the
rules; neither is ever allowlisted. Only the orchestrator calls `lock break`, after the user
confirmed in the conversation. The lock is a closed enum, `memory`, `iterate-commit` or
`apply-review-commit`, mapped to a fixed path, and the commit locks require a `runId`. The
on-disk protocol is unchanged and stays compatible with installed releases: the lock is a
directory created by `mkdir`, with `owner.json` (`memory`) or `owner` (commit locks) written
exclusively inside it, now JSON with a helper-generated token. An owner the helper cannot parse,
older prose-written ones included, is foreign and removable only by a confirmed `lock break`
against the observed directory identity and owner digest; an owner above 16 MiB is never hashed,
is reported as `oversized` with its size, and is broken by identity plus `ownerSize`. A mismatch
is a `BREAK_MISMATCH` outcome before anything is deleted. `lock release` and `lock break` delete
through a tombstone: after the guards and the last observation they rename the lock directory to
a unique `<lock>.release-<hex>` or `<lock>.break-<hex>` sibling, verify identity, owner size and
digest on the renamed node, and only then delete it, renaming a mismatch (an unobservable
tombstone included) back while the lock name is free. Every helper mutation of a lock path is
serialized by that lock's guard, a bare `mkdir` sibling `<lock>.guard`: `lock acquire` holds it
from its `mkdir` through the owner write, identity re-check and cleanup, and `lock release` and
`lock break` from their final observation through rename, verification, restore and delete. No
helper call can therefore release, break or re-acquire the lock between a final identity check and
the path mutation relying on it, so removal and cleanup only touch the validated node, and the
tombstone check remains for changes made outside the helper. A guard is never broken by age: a
call that cannot take it within 10 seconds fails with `RUNTIME_STATE_UNSAFE` naming it and changes
nothing, and a guard left by an interrupted helper is removed by hand (`rmdir`) only after
confirming no `effective-flow-state` call is running. A verified tombstone whose delete fails has
already freed the lock name, so the operation succeeds with `leftoverTombstone`. A tombstone is
no lock name and never blocks `lock acquire`, but one left by an interrupted helper, a failed
delete or a mismatch that could not be renamed back may hold an unverified directory;
`lock inspect` lists the lock's tombstones as `tombstones`, and one is removed by hand (`rm -r`)
only after checking that its contents are no live lock's. An owner counts as the helper's own only
with a hostname-shaped `host` and an `acquiredAt` that round-trips through `Date#toISOString`;
anything else is reported as byte count and digest only. Expected lock states (`LOCK_HELD`,
`NOT_OWNER`, `NOT_HELD`, `BREAK_MISMATCH`) exit 4, separate from errors.

Waiting is bounded: `waitSeconds` runs from 0 to 30. For `memory`, one `LOCK_HELD` after 30
seconds is reported with the owner and blocks the owning mutation, as before, and an apparent
orphan (missing or malformed owner, or one the user identifies as stale) is broken only after
explicit user confirmation; age alone never qualifies. For the commit locks, a worker stops after
three unchanged `LOCK_HELD` results and returns to its orchestrator, which alone knows whether the
owning delegation of the same `runId` is still active: while it is, the orchestrator re-dispatches
the waiting commit section; once it has returned, the lock is foreign and treated under the same
orphan criteria. `src/shared/commit-lock-contract.md` states these rules once for both hosts,
with the ownership check before `git commit`. A worker never asks the user: it returns the
`LOCK_HELD` diagnostics to its orchestrator, and a relayed or non-interactive run fails closed
without offering a break. Any permission rule for the helper must name the full two-token
operation, such as `lock acquire`, never `lock *`, so `lock break` stays outside it.

The memory contract rides on the same lock. Every `memory.json` write is one of three typed
operations, `memory reserve` (a finding-ID range), `memory set-marker` (a named migration marker)
and `memory migrate-directory` (the whole `.effective-flow/` directory migration), each of which
takes `memory.lock` itself, re-reads and validates the file, merges only its owned field and
replaces the file atomically; a legacy `.sf-memory.json` is adopted inside the same transaction.
Prose no longer replays the protocol, and a build guard rejects a direct write
([guard #176](build-system.md#guards)). The same helper owns the worktree lifecycle: `worktree`
operations write the records and locks below `worktree-runs/`, and `cleanup plan|apply` removes
worktrees and legacy runtime state, each selected item bound to a per-item digest. A guard rejects
a prose removal of that state too. `setup` can write one rule for each non-destructive or bounded helper operation, in four
families (the runtime-state helper operations including `commit create`, `review
open-report`, `review write-report`, `worktree record-init|transition|inspect|resume-check|path-resolve|path-prepare|reuse-facts`, `cleanup plan`, `ledger init|append|reconcile`, `presence register|refresh|list|release` and `planning-claim key|acquire|release|list`, `config-resolve resolve|no-ci-policy|conflict-validation|review-fix-validation`, the read-only `remote-tracker` operations, among them `issue-acceptance-criteria` and `pr-acceptance-verdicts` (`pr-acceptance-sources` also writes its private no-clobber review snapshot; an allow-listed read also removes the input file it names below `.effective-flow/remote-tracker/inputs/`), and `conflict-validation ci-detect|ci-integrity|ci-evidence-match|quick-marker-scan`), into the untracked `.claude/settings.local.json` through `harness allow-rules`
([Configuration](configuration.md#claude-code-allow-rules); the full rule list is `RULE_ENTRIES` in
[`src/scripts/claude-settings-core.mjs`](../../src/scripts/claude-settings-core.mjs), described by family in
[`src/shared/setup-allowlist.md`](../../src/shared/setup-allowlist.md)). Stage 1 relies on the rule alone, with
no PreToolUse hook: the helper rejects any argv beyond its two operation tokens, which closes the
extra-argument gap that the
[allowlist evidence](claude-code-allowlist-evidence.md) found in a rule's trailing `*`, and
`remote-tracker.mjs` accepts only `<operation>` or `<operation> --apply` for a mutation. The rules
match one literal call shape, written by prose from `src/shared/helper-call-shape.md`. `commit
create` is the one allowlisted operation that writes Git history and runs the repository's hooks
unprompted; it commits only the listed paths and answers `HOOKS_UNTRUSTED` for a fork head or a
changed hook configuration, which sends that item to the prompting prose fallback.

## Repo structure at a glance

```text
effective-flow/                        (Repo)
├── src/                      # Sources (see above)
├── docs/                     # Project documentation
│   ├── plan/                 # Implementation plans (ISO-date slug, see plan-conventions.md)
│   ├── user-guide/           # End-user documentation (delivered to main)
│   └── developer-guide/      # this document and its neighbors (develop only)
├── dist/                     # Generated, gitignored
│   └── portable/effective-flow/ # skill + workers/effective-flow-*.md
├── build.mjs                 # Build script (see build-system.md)
├── install-skill.sh          # Default: drives DALO install/update; `local`: portable checkout copy
└── local-link.sh             # Developer build + symlink helper
```

## Further reading

- [`build-system.md`](build-system.md) – build flow, placeholder syntax, guards.
- [`plan-conventions.md`](plan-conventions.md) – naming scheme and lifecycle of the plan files.
- [`release-and-installation.md`](release-and-installation.md) – versioning and installation.
- [`AGENTS.md`](../../AGENTS.md) – canonical repository **rules**: use of the Effective Flow
  skill, no-AI-attribution, and the Claude leaf boundary of agent tool lists; language,
  delegation, commit, plan and concept contracts are the shipped fragments under
  [`src/shared/`](../../src/shared/). Its skill-discovery, build,
  versioning and ownership sections are short forms; the **mechanics** are canonical in
  [`skill-ownership.md`](skill-ownership.md), [`build-system.md`](build-system.md) and
  [`release-and-installation.md`](release-and-installation.md).

## Planned Feature build boundary

The build caller keeps intent, canonical status, clarification, retired-key/configuration preflight, approval basis and dispatch decisions eager. `apply-plan` resolves the source and follows that same caller in the current run. Exactly one initially fresh built-in workflow runner at `deep` reads `shared/build-delegated-run.md` and owns phases 2–7, with the existing specialist roles, Fast selector and independent quality gates. This workflow orchestrator may spawn its workers; named workers remain leaves. A completed runner cannot accept another plan.

`shared/build-run-contract.md` defines bounded artifact control, same-agent question continuation and terminal evidence. The parent carries request/result references and a visible progress projection; complete plans, diffs, findings and logs remain with the runner and their artifacts. The helper bounds dispatch to 8 KiB and control JSON to 16 KiB UTF-8, without promising a token count or intercepting arbitrary host text. It binds immutable sources and index/worktree/untracked snapshots, so an unchanged HEAD alone cannot validate a resume. Before setup it records the already-resolved execution mode with `authorize-execution`; after setup it binds the fresh receipt with `transition-execution`. Required phase or wisdom evidence uses the runtime-only `retain-evidence` operation, which accepts one exact identifier plus either bounded UTF-8 content or an allowed source artifact, copies exact bytes to a fixed runtime-owned evidence file, and returns a standard file reference. The returned digest identifies the retained bytes only; it does not assert native execution or gate success. Retention remains allowed after verified handoff for runtime-only evidence and is refused after terminal completion. Durable gate receipts and immutable Git deliverables survive baseline cleanup and owned-worktree removal.

A delegated build run spends a validation budget of one full-suite point, Phase 5 step 1; the
Phase 4 handoff, every correction round and Phase 7 are targeted, and Phase 7 may take one second full
run under two named conditions (no valid Phase 5 full run, or a changed path on a closed list of CI,
action, manifest, lockfile, `conftest.py` and build or test configuration files), so a run never
exceeds two. The validator attributes failures in an evidence order: base CI at job
level proves `new`, then one narrow local run in a `base-validation` worktree proves `pre-existing`,
at its own spawn site `build-delegated-run/base-attribution`. Environment signatures, proven
pre-existing failures and plan-approved `Expected failure:` lines (test identity or one check
diagnostic) start no correction round; a validator host-tool timeout is reported like a signature,
as `host-timeout`. A check the environment refused to start for temporary lack of capacity is none of these: it is `not executed (capacity)`, retried unchanged inside one run-wide wait budget (`validation.capacityWaitBudgetMinutes`) and, when the budget ends, the gate stops as `waiting for capacity` with the work kept and an explicit `Capacity resume:` re-entry, owned by [`capacity-refusal-retry`](../../src/shared/capacity-refusal-retry.md). The budget state survives resume as retained `validation-budget` evidence. The owners are
[`build-delegated-run`](../../src/shared/build-delegated-run.md),
[`build-failure-attribution`](../../src/shared/build-failure-attribution.md) and
[`environment-signature-classes`](../../src/shared/environment-signature-classes.md).

With the opt-in `validation.candidateMode: quick`, the candidate of `build`, `fix` and `refactor` is
validated by every check except the full suite, plus the affected tests, and the suite is left to
pull-request CI. [`candidate-validation`](../../src/shared/candidate-validation.md) owns the
conditions, one reason per `full` fallback, the integrity re-check on every later validation, the
permanent switch back to `full` with the then still unused first full-suite slot, and the report
wording; the workflows keep only their points of use. `refactor` takes its test baseline from a
passed `push` run at the base commit and attributes a later affected-test failure at its own spawn
site `refactor/base-attribution`
([`candidate-validation-refactor`](../../src/shared/candidate-validation-refactor.md)). Issue runs
of `apply` announce their pull request with `Delivery: pull-request <remote base ref>`, and a
delegated build records `deferred-ci` receipts, accepted only on the PR lane. Such a candidate is
never merged locally; the merge gate is unchanged, because the required check blocks the merge
([ADR](../adr/merge-gate-conflict-validation.md)).

Completion preserves the approved plan as the source text and applies a bounded status/archive/completion-section transformation only after the existing independent-review and final-validation receipts are bound by `prepare-completion`. `seal-delivery` proves the staged tree against that basis. A changed product byte requires the independent marked `code-validator` formatting-only proof with exact before/after digests, or renewed affected review and final-validation receipts; a plan-only completion transformation keeps the original gates. The explicit completion-transform marker is therefore a separate code-validator site, alongside the caller and nesting-probe sites.

The same completion basis and exact current plan accompany user-gate continuation, preserving prepared product/index evidence without accepting stale validation results. The [snapshot contract](../../src/shared/build-run-contract.md#questions-and-same-agent-continuation) covers both unstaged file/directory replacements across the helper and build-context readers. A verified archival refusal can retain the plan at its original owning path, including an untracked original in a separately verified source checkout of the same repository. That source-only variant retains the actual bytes and origin in runtime state at handoff, without requiring plan publication or later access to the original source. The [build-run contract](../../src/shared/build-run-contract.md#preserve-acceptance-through-the-actual-completion-order) owns the refusal schema and its retained caller-observation route: retention binds the observation rather than authenticating a historical OS error, and DONE must disclose that the plan remains unarchived. Neither route grants new write or source-cleanup authority or replaces acceptance gates.

The optional bound `retainedFiles` record covers only archive obstructions, an unarchived original, or refused cleanup of the source original after canonical archival. An obstruction is the exact archive target or its independently verified blocking regular-file ancestor; typed target retention binds opaque symlink text or a complete bounded directory inventory without following links. It accompanies the completion pair through user gates and protected revalidation. Full snapshots and manifests remain authoritative; a separate deliverables projection excludes only exact proven non-product file/symlink leaves in the execution root from commit requirements. Root and path jointly identify every plan exception, so an external plan alone cannot exempt a same-named execution file. Normal canonical archival may separately prove removal of an identical execution copy already bound by the prepared regular-file manifest and matching stage-0 Git blob/mode; only its old metadata is excluded, after complete current absence is proved. This internal proof adds no caller schema or source ownership. Live retained items are checked before handoff, and those in a surviving execution checkout remain checked afterward. An owned checkout retained after cleanup also requires its actual canonical lifecycle record, unchanged creation identity, an accepted cleanup status and released locks, bound by the helper into the cleanup receipt and rechecked at DONE. DONE discloses every retained item and the surviving checkout even if an empty or ignored-only directory leaves Git clean. The contract owns these schemas and proofs, without a general ignore list or cleanup permission.

Every resumed decision freshly resolves the owning configuration source, priority and effective values from the originating checkout before accepting the old basis; after product handoff, only the resolver-owned runtime policy and purpose-specific post-handoff receipts remain in scope. The existing body-free `plan-pr-continuation` discovery and owner binding remain authoritative; build-run records that result and adds no publication or checkout-adoption authority.

The runner proves its nested leaf level using one completed read-only `standard` probe before mutation. A host without delegation, same-agent continuation or sufficient nesting takes the complete inline execution fragment, visibly marked isolation unavailable. After mutation, loss of the original agent or transient pilot capability causes a controlled stop with retained artifacts. User questions pause that same logical build with active ownership and no held lock; capabilities never enter persisted control records. Only the originating interactive build mode can relay the existing review-publication ask; merge-gate relays and truly non-interactive runs retain their limits. After `handoff`, product authority is ended and only runtime-only delivery, archival, cleanup, pilot-finalization and completion outcomes remain; the original agent handle is used once for the owning pilot finalization and is never reconstructed from records. `record-return` proves an actual in-place checkout restore. A separate terminal continuation projection names the next workflow and restrictions, not live authority.

The active tier decision is [Per-spawn model tiers](../adr/per-spawn-model-tiers.md). Behavioural and paired context/cost measurements are release evidence, separate from structural tests; fallback runs cannot count as isolation successes.
