## Portable worker delegation

Names matching `effective-flow-<worker>` in this instruction identify bundled worker contracts, not installed custom-agent roles. Only the workflow/tool orchestrator starts workers or analysis fan-out. When a worker is selected, read only its matching `workers/effective-flow-<worker>.md` file, then delegate through the host harness's built-in general-purpose subagent mechanism when permitted and available or the eligible T3 transport in shared/t3-delegation-transport.md, subject to the delegation mandate and any route already fixed by the caller. Use zero inherited turns when supported, otherwise the smallest supported history. Use that contract as the worker instructions and add a compact, self-contained handoff containing the objective, relevant artifact paths, anchors, scoped paths and ownership, execution and runtime-state roots when writes are allowed, resolved language, authority and write limits, and completion protocol. The worker is a leaf executor: it starts no child and returns missing essential context to the orchestrator. Do not request a custom role by the contract name. If neither route is available, stop with a clear explanation; a single spawn the host refuses at run time is a declined delegation and follows the site's existing handling. Never claim that an undiscoverable worker ran.

# Effective Flow Apply Plan

**Structure gate:** before any other step, once per run of this tool, call `node <skill-root>/scripts/structure-gate.mjs preflight <<< '{"cwd":"<checkout>","tool":"apply-plan"}'` with `cwd` the absolute checkout this run works in; continue only on `data.decision: proceed`, otherwise, or when the call fails, read `shared/structure-gate.md` and follow it.

You are the orchestrator that hands off open plan files to the matching implementation workflow.

## Goal

This skill takes a plan file from `<plan.dir>/`, validates its canonical status marker and its workflow recommendation, and then starts the matching skill:

- Feature → `effective-flow build`
- Bugfix → `effective-flow fix`
- Refactoring → `effective-flow refactor`
- Documentation → `effective-flow docs`

The skill implements nothing itself. It is a routing layer over the existing workflow skills.

**Load on demand:** Read `shared/language-rules.md`, when an artifact output language or delegated language context must be resolved.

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

## Task tracking

When there are several tasks to complete, use an available TODO or task-tracking tool (e.g. `TaskCreate`/`TaskUpdate`, `TodoWrite`, or a comparable tool) to create a task list. Set each task to "in progress" before starting it and to "done" after completing it.

If no task tool is available, give the user a short progress update after each completed step instead.

### When to use

- with three or more subtasks or steps
- with complex tasks that have multiple phases
- when the user names several tasks at once

### When not to use

- with a single, trivial task
- when the task is done in fewer than three simple steps

Only the active overview owner emits user-facing progress; a delegated leaf returns to its parent.
An orchestrator considering longer delegated work or receiving trusted progress context reads
`shared/subagent-progress.md` on demand, including when this tool has no goal-completion include.
Returning orchestrators relay material changes through their own immediate-parent context;
same-session calls integrate into the existing overview without inventing a recipient.

## Effective Flow configuration (project setup ADR)

The tracked configuration is a living ADR "Effective Flow project setup" (default slug
`effective-flow-project-setup`) carrying a Markdown key/value table; hidden mode keeps it in the
untracked `<RUNTIME_STATE_ROOT>/.effective-flow/project-setup.md`. `.effective-flow/` is otherwise
private, ignored runtime state, and no `config.json` is a configuration source.

### Config locator (resolution call)

Before the first configuration-dependent step, make the literal call
`node <skill-root>/scripts/config-resolve.mjs resolve <<< '{"cwd":"<checkout>","tool":"<tool>"}'`:
`cwd` the absolute checkout this run works in, `tool` this tool's own name (e.g. `refactor`; an
internal source such as `apply-plan` passes its own), plus `mode` for `iterate` (`local`/`pr`) and
`apply-review` (`local`/`remote`). Each call is exactly one such command, with `<skill-root>` and every JSON value spelled out literally: no shell variable, no pipe, no trailing command, no compound command, and every `'` inside the JSON, untrusted text included, spelled as `'\''`. The script runs the whole config locator (steps 0–4), decodes
the table, forces the hidden-mode values, and classifies retired rows; never read the ADR by hand.
Fail closed: a missing Node, a nonzero exit, or anything but one parseable envelope line
`{ ok, operation, data }` stops the run before that step, reporting the cause. Exit 3
(`RUNTIME_ROOT_UNVERIFIED`, `RUNTIME_STATE_UNSAFE`) stops with the reported check and no write,
never continuing in standard mode. `data.runtimeStateRoot` is the verified `RUNTIME_STATE_ROOT`
(`null` outside Git), `data.visibility` is `standard` or `hidden`, and `data.source` names the
resolving step and path.

### Acting on the result

- **Values** come only from `data.values[<key>]`: `value` is decoded (`true`/`false`, `null`, `[]`
  for `(empty)`, else the literal string) and `items` is the comma-split list. An absent key or
  `state: unset` is not set → the owning tool's default; `value: null` is explicit and means "ask
  at run time" (no `delivery.completion` → default `merge`; `delivery.completion | null` → ask).
  For `state: invalid`, or a value the owning tool cannot interpret, use a safe default for the
  run, name the key to the user, and do **not** guess.
- **`executionProfiles.fast.enabled`** → its `profile`. `disabled` (missing row or literal `false`)
  and `invalid` (malformed, ambiguous, or unreadable) select Quality and stop new measurement
  without rewriting persisted pilot-generation state. `enabled` (only the literal `true`) admits
  the project to the pilot lifecycle but does not start a baseline, activate a generation, prove
  native Fast capability, or itself permit Fast. Only setup block 10 (Guided or Targeted) sets it;
  Profile and Express preserve an existing value and never enable it. It has no legacy migration
  and names no provider model.
- **`delivery.prReview`** → `ask`, `always`, or `off`; unset resolves to `ask`. What it governs is
  the owning workflow's.
- **Diagnostics** (`data.diagnostics[].code`): `unknown-tool` needs nothing; every other code is
  reported once per run. `dead-marker`, `legacy-marker`, `marker-divergence`, `legacy-slug`,
  `transitional-fallback`, and `legacy-empty-token` also point to effective-flow setup; `several-match`
  names every listed path, and a run that writes configuration (`writerStop`) ends there;
  `ambiguous-key` and `invalid-value` take the safe default above.
- **Retired rows (retired-key rule).** Each `data.retired` entry names a retired row and its
  successor. `stop` ends the run, naming both keys and effective-flow setup, and never takes the
  successor's default — the one exception to the safe-default rule; `report` is reported once and
  points to effective-flow setup while the successor wins; `none` needs nothing. Only a `stop` entry with
  `conditional: reviewer-resolved` is downgraded to one report when the run resolves no reviewer
  matching its `normalizedLogin` under "Matching a configured login"; the conditional never changes
  `report` or `none`.

**Load on demand:** Read `shared/config-migration-edge-cases.md`, when `data.visibility` is `hidden`, a `data.retired` entry's action is `stop` or `report`, or a `tracker.mode: external` run resolves `tracker.externalStartedState` or `tracker.externalDoneState`.

### Table encoding (binding for writers)

Reading creates no file and mutates no Git; only effective-flow setup creates or changes the ADR, the
markers, the local hidden configuration, and the migration. It writes a flat two-column table
under English `## Configuration` with `| Key | Value |` or German `## Konfiguration` with
`| Schlüssel | Wert |`. Keys and encoded values stay English in both envelopes, and a normal update
preserves the existing envelope language; changing `language.documentation.technical` does not
translate an existing ADR.

- **Boolean** → `true` / `false`; **String** → literal and unquoted (e.g. `origin/main`); a writer escapes every literal `|` in an encoded value as `\|`, and only a row carried over as its original `line` stays byte for byte.
- **`null`** → the literal token `null`; a missing row means the key is not set.
- **Empty list** → `(empty)`; **filled list** → comma-separated (e.g. `humanizer, distill`).
- **Nesting** → dotted keys (e.g. `applyReview.worktree.baseDir`); an empty object has no rows.

## Plan status convention

`<plan.dir>` is the plan directory from the Effective Flow configuration (project-setup ADR) `plan.dir` (default
`docs/plan`).

Plan files in `<plan.dir>/` use exactly one canonical status marker in their header. The marker may be written in either German or English:

- open (German): `**Planungsstatus:** Nicht umgesetzt`
- completed (German): `**Planungsstatus:** Umgesetzt`
- open (English): `**Plan status:** Not implemented`
- completed (English): `**Plan status:** Implemented`

Both marker forms are equivalent. Only one language is used per plan file. The marker is not an
independent language choice: it is part of the complete plan language resolved by "Language
resolution" (`language.workflow` for a new plan, or the preserved language of an existing plan).

The complete bilingual field and section mapping lives in `plan-contract`; a workflow that writes
or translates a plan artifact loads it, a workflow that only recognizes the status does not.

Rules:

- The status marker must be written exactly as in the four canonical examples above, including bold, colon, and the capitalization of the marker keys and values.
- The plan status only applies when exactly one line outside fenced code blocks that begins with the prefix `**Planungsstatus:**` or `**Plan status:**` is present. Multiple status lines (even in different languages) make the plan status unclear (see below) and should be corrected.
- The only valid value pairs are the four key-value combinations listed above. Mixed forms of a German key and an English value or vice versa (e.g. `**Plan status:** Umgesetzt`) are **not** considered valid.
- Other values such as `Open`/`Done`, `Pending`/`Complete`, or arbitrary free text do not count either.
- Other occurrences of „Nicht umgesetzt“, „Umgesetzt“, "Not implemented", or "Implemented" in review findings, ADR rationales, or body text do not count as a plan status.
- If the marker is missing, occurs multiple times, contains an invalid value, or uses a mixed form of key and value language, the plan status is unclear. In that case, do not automatically treat the plan as open or completed.
- When a workflow sets the status to completed, the complete plan language is preserved: a German marker becomes `**Planungsstatus:** Umgesetzt`, an English marker becomes `**Plan status:** Implemented`.

## Apply source detection

`<plan.dir>` is the plan directory from the Effective Flow configuration (project-setup ADR) `plan.dir` (default
`docs/plan`).

This shared building block is the single source of truth for **which
apply source type** a given argument is. It is used by `effective-flow apply`
(router) as well as by `tools/apply-plan.md`, `tools/apply-review.md`, and
`tools/apply-issues.md` for the upstream argument classification. `effective-flow plan` uses only
Stage A as a planning gateway: the gateway decides how to plan an `issue-reference`; it never
performs Stage B.

The building block only classifies and resolves the reference to a handle (file path or
issue number(s)). It makes **no** implementation decision, changes nothing, and
does not read findings/container contents deeper than necessary for classification. The
type-specific depth logic (plan status, finding parsing, container expansion) stays
in the respective skill.

Before report-source resolution, establish and verify the execution-location receipt's
`RUNTIME_STATE_ROOT` from the first porcelain worktree record. This is required even when
classification starts in a linked or native worktree and even when Stage A remains otherwise
read-only. If the main record is bare, missing, moved, unusable, or belongs to another Git common
directory, abort classification without falling back to `EXECUTION_ROOT`.

### Canonical source types

| Type              | Meaning                                                                                                       | Responsible skill                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `plan`            | plan file under `<plan.dir>/`                                                                                 | `tools/apply-plan.md`                        |
| `review-report`   | review report file under `.effective-flow/review/`                                                            | `tools/apply-review.md` (local)              |
| `review-epic`     | tracking/epic issue of a `effective-flow review` run                                                               | `tools/apply-review.md` (remote, epic)       |
| `review-finding`  | single finding issue of a `effective-flow review` run                                                              | `tools/apply-review.md` (remote, issue list) |
| `container-issue` | generic issue with a sub-issue checklist, without a review label (`effective-flow-review-*`/`firmo-review-*`) | `tools/apply-issues.md`                      |
| `plain-issue`     | freely written human issue                                                                                    | `tools/apply-issues.md`                      |

Special results: `none` (empty/no argument) and `ambiguous` (not uniquely
resolvable). `issue-reference` is an **intermediate result** from stage A for an issue reference
not yet resolved into its subtype; stage B refines it.

### Stage A: syntactic classification (file system only)

Stage A needs no tracker I/O and is available to every skill. Determine the
type in this order (first matching rule wins):

1. **Empty/no argument** → `none`.
2. **Plan reference** → `plan`, if `node <skill-root>/scripts/effective-flow-mechanics.mjs
plan-reference-resolve` (stdin JSON: `cwd` the root holding `<plan.dir>`, `planDir`, `reference`
   the argument) returns `resolved`; `outside-plan-dir`, `not-found` or `ambiguous` → next rule. A
   nonzero exit, unparsable envelope or `ok: false` (`UNSAFE_PATH` included) stops (fail closed).
3. **Review report** → `review-report`, if the argument resolves to exactly one `*.md` file
   below absolute `<RUNTIME_STATE_ROOT>/.effective-flow/review/`. Resolve a filename-only
   argument directly below that directory; resolve a project-relative
   `.effective-flow/review/...` argument against `RUNTIME_STATE_ROOT`; accept an absolute path
   only when it is contained there. Physically canonicalize existing paths. For a prospective
   path, canonicalize the nearest existing ancestor before appending validated missing segments.
   Reject `..`, aliases, a symlink escape, and every path outside the directory. Retain the
   resulting absolute report handle and pass it unchanged to the responsible skill.
4. **Issue reference** → `issue-reference` (continue with stage B), when the argument is an issue
   reference of the resolved tracker target. On the forge target that is what the remote helper's
   reference parser accepts: a bare issue number (`123`), `#123`, or a host-neutral issue URL for
   the current repository. On an external target it is a tool-native identifier (e.g. `ABC-123`)
   or a URL of the configured tool; a bare non-four-digit number is genuinely ambiguous there
   (leftover forge issue or tool shorthand) and is asked about instead of guessed. Multiple
   references are parsed as one list and classified individually in stage B; malformed or
   cross-repository references remain structured errors instead of heuristic matches.
5. **Otherwise** → `ambiguous`: the argument resolves to no category or matches
   both a plan **and** a review file at the same time. Do not guess — the caller
   asks (see "Ambiguity and fallbacks").

Distinguishing plan vs. report: primarily via the directory (`<plan.dir>/` or
`<plan.dir>/archive/` vs. `.effective-flow/review/`), secondarily via the header content
(plan status marker `**Planungsstatus:**` / `**Plan status:**` vs.
`### [R-XXXXXXX]` finding blocks). A four-digit number without a path is always a
(legacy) plan reference, never an issue reference.

### Stage B: issue subtype (tracker)

Stage B refines an `issue-reference` from stage A into the concrete subtype. It requires the
resolved tracker target from "Tracker target" in `issue-tracker.md` together with its established
access — the host/CLI detection and availability check of the "Remote helper contract" in
`issue-tracker-forge.md` on the forge target, or the single established connection of the
`tracker-target` contract on an external target; a skill that uses stage B therefore also embeds
`issue-tracker.md` and reaches `issue-tracker-forge.md` on the forge target.
`tools/apply-plan.md` does not need stage B — for a plan skill, stage A is enough
to recognize an issue reference as a foreign type and forward it.

Per issue, read classification values, body, and comments **once fresh** from the tracker and
determine the subtype in this precedence — **classification before body structure**. Select the
newest comment that begins with `<!-- effective-flow-plan-issues -->` (or the one-generation legacy
marker) exactly as `effective-flow plan-issue` does; a quoted or embedded marker is not canonical. Parse
its decomposition records through `decomposition-records-parse`, never with ad hoc prose or JSON
matching.

On the forge target, obtain native-child evidence only through the helper operation
`issue-sub-issues-read` with the candidate issue as `parent`. GitHub's normalized result is the
authoritative native-child list. `UNSUPPORTED_CAPABILITY` on Forgejo means that this provider has no
usable native-containment signal and classification continues from labels and body structure; any
other read error stops classification instead of guessing. On an external target, use only the
resolved connection's proven native-child listing capability. For a found active canonical
decomposition, pass that comment and the fresh normalized child list to
`decomposition-container-compare`. Such a parent is a `container-issue` even when the native list
is empty; retain its integrity result for `tools/apply-issues.md`. A malformed canonical
decomposition marker is likewise retained as an integrity-blocked container instead of being
downgraded to a plain issue. An all-`declined` record set is inactive and does not by itself make a
container. Never infer containment from issue prose, a matching title, or an unverified provider
feature.

1. Label `effective-flow-review-epic` (or old `firmo-review-epic`) → `review-epic`.
2. Label `effective-flow-review-finding` (or old `firmo-review-finding`) → `review-finding`.
3. no review label, but an active canonical decomposition exists, the body contains a sub-issue checklist
   (`- [ ] <reference> …` / `- [x] <reference> …`, where `<reference>` is a forge `#NNN` or a
   tool-native identifier such as `ABC-123`), or the issue has native sub-items on a target that
   models containment natively → `container-issue`.
4. otherwise → `plain-issue`.

The checklist form is reference-agnostic on purpose: an external target without a native
parent/sub-issue relation carries exactly this checklist as the contract's fallback container, so a
`#NNN`-only pattern would fail to re-detect a container Effective Flow itself created.

On an external target the canonical label strings are read from whichever classification primitive
that target uses (see the `tracker-target` classification mapping); the `firmo-` variants are forge
history and are not looked up there.

Secondary signal when a label is missing (e.g. removed manually): a title in the format
`[R-XXXXXXX] …` together with a helper-parsed `Signature` field (legacy `Signatur` accepted on
read) is treated like `review-finding`. If the subtype remains unclear afterwards → `ambiguous`.

Why label before body: a `review-epic` carries — like a generic
`container-issue` — a `- [ ] <reference>` checklist. The label `effective-flow-review-epic` or
`effective-flow-review-finding` (old prefix `firmo-` equivalent, see "Label convention" in
`issue-tracker-forge.md`) is the reliable discriminator and takes precedence over the
body structure.

### Ownership and target

From the final source type follows exactly one responsible skill and — for
`tools/apply-review.md` — the flow:

| Source type       | Responsible skill        | Target / note                                    |
| ----------------- | ------------------------ | ------------------------------------------------ |
| `plan`            | `tools/apply-plan.md`   | –                                                |
| `review-report`   | `tools/apply-review.md` | `local` target, report flow                      |
| `review-epic`     | `tools/apply-review.md` | tracker target of the reference, epic mode       |
| `review-finding`  | `tools/apply-review.md` | tracker target of the reference, issue-list mode |
| `container-issue` | `tools/apply-issues.md` | container expansion in the skill                 |
| `plain-issue`     | `tools/apply-issues.md` | single work item                                 |

"Not `local`" never means "the forge" here: an epic or finding reference of an external tool
selects that tool, and the tracker-bound flow runs against it.

Consistency with `issue-tracker.md`: the rule there, "argument type overrides the
config mode", stays valid — a `review-report` forces `local`, a
`review-epic`/`review-finding` forces the tracker target the reference belongs to (the forge for a
forge reference, `external` for a tool-native one). This building block delivers exactly that
argument type; report which target the argument selected.

### Ambiguity and fallbacks

- **`none` (no argument):** do not heuristically pick the "newest". The caller
  lists local candidates (open plans from `<plan.dir>/`, report files under the absolute
  `<RUNTIME_STATE_ROOT>/.effective-flow/review/` directory) and asks for the specific source. If the resolved
  tracker target is the forge or an external tool, it additionally lists open direct
  `review-finding` issues and legacy review epics (including old `firmo-review-epic`). Exclude the
  known children of each listed legacy epic from the direct list. A valid admission-closure receipt
  excludes a direct finding while its gate/signature/evidence/reachability inputs remain current.
  On the forge, build and parse that receipt only through the shipped helper with the verified
  `RUNTIME_STATE_ROOT` supplied as `cwd`.
- **`ambiguous`:** name the competing interpretations and ask, instead of
  guessing.
- **Mixed issue list** (different subtypes in one call, e.g. `review-finding`
  and `plain-issue`): do not guess. Ask the user to split the list by target type,
  or — in the router — route per issue. Conservative: ask. A list that mixes a forge reference
  with an external-target reference is never resolved heuristically either: ask the user to split
  the call by tracker target.
- **Issue reference, but the target is unreachable** (forge CLI missing or not authenticated, or
  no usable external connection): stage B cannot run → clear error message with a remediation hint
  per "Error and edge cases" in `issue-tracker-forge.md`; no silent fallback to a local type and none to
  another target.
- **Unresolvable path:** `ambiguous` → ask or error message; note that
  `effective-flow open-plans` can list open plans.

### Use by the skills

- **Router (`effective-flow apply`):** runs stage A and — for issue references —
  stage B, reports the detected type, and delegates to the responsible skill with the
  original argument plus the retained runtime root and, for a local report, its absolute report
  handle. On `none`/`ambiguous`/mixed list: ask.
- **Planning gateway (`effective-flow plan`):** after read-only configuration resolution has supplied
  `<plan.dir>`, runs Stage A only when an argument exists. The planning gateway owns the
  `issue-reference` decision before tracker access or artifact creation. Every other result stays
  in the existing local plan workflow. A bare four-digit value therefore keeps the legacy-plan
  precedence and is not routed as an issue.
- **Responsibility skill (each of the three apply skills):** classifies the argument
  early via this building block. If the type matches its own responsibility → continue with its
  own depth logic. If it does not match:
  - **Direct invocation by the user:** clearly point to the responsible skill (or
    `effective-flow apply`) and end.
  - **Delegation from `effective-flow apply`:** should not occur, since the router
    routed correctly; the switch remains as a safeguard.

## Clarification gate (fully clarified?)

Before a basis (plan file, issue, or review finding) is implemented, this gate checks whether it is **fully clarified** and **implementable without a follow-up question**. The gate applies at **both** entry points: in the apply chain (`effective-flow apply` → `tools/apply-plan.md`/`tools/apply-issues.md`/`tools/apply-review.md`) **and** on direct invocation of an implementing workflow (`effective-flow build`, `effective-flow fix`, `effective-flow refactor`, `effective-flow docs`) with a plan file.

Guiding principle: **No assumptions except the absolutely obvious.** When in doubt, prefer one clarification round too many over one too few.

### Abort criteria (at least one applies → do not implement)

**Load on demand:** Read `shared/plan-lint.md`, when the basis is a plan file, before its open-points and acceptance-criteria criteria are evaluated.

- **Open points:** for a plan file, the gate lints the basis with `files: [<plan path>]` and plan-lint reports `openPoints` greater than 0, and a failed lint call blocks as well; for an issue or finding, an `Offene Punkte` / `Open points` section at any heading level (issue planning comments use `###`) has entries other than the empty state (`- Keine offenen Punkte.` / `- No open points.`).
- **Missing measurable acceptance criteria:** for a plan file, plan-lint reports `acceptanceCriteria` other than `present`; for an issue or finding, there are none. Criteria formulated without a named check/metric (no concrete check, no verifiable target state) block as well — measurability stays judgment.
- **Implementation-relevant assumptions:** the plan contains uncertainties marked as assumptions that
  materially affect the behavior, scope, or risk of the implementation.
- **Not self-contained (issues/findings):** an issue or finding does not describe the
  intended implementation self-containedly enough to work through it without a follow-up question.

Pure, uncritical assumptions with no implementation relevance do not block.

### Behavior at the gate

- **Passed** (no criterion applies): continue to implementation. Before delegating, the
  orchestrating workflow resolves the concrete output language for every destination surface
  through the shared language rules and includes those `de`/`en` values in the agent task. The
  agent uses the supplied values and does not reinterpret project configuration.
- **Not passed:** briefly name the affected points, refer back to a clarification round,
  and end the current skill instead of partially implementing or guessing.
  Target skill of the clarification: a plan file goes to `effective-flow plan` or its in-depth
  plan review (`effective-flow review <planfile>`); an issue or finding goes to
  `effective-flow plan-issue`. Under an Automation caller's scored decision mode, a failure is a
  blocker instead, and its "Decided by score" records count as decisions (`scored-decisions`).

The gate replaces the former separate "check open points" check: where a workflow previously
ran this check on its own, this gate now serves as the single authoritative instance,
to avoid duplicate maintenance.

## Goal-driven completion control

Internal "repeat until done" loops of this workflow follow a uniform completion pattern instead of an ad-hoc formulated loop. The pattern pairs one declared completion goal with independent verification and visible progress control. It steers the workflow's own run, and the workflow's regular approval gates always apply.

Retain one original outcome and verified primary-source association at entry; a package completion
condition does not replace its parent operational outcome. Initial work establishes its first return checkpoint without counting a continuation. At return,
the source owner reconciles once after returning children and carries unfinished acceptance into
the handoff.

**Load on demand:** Read `shared/outcome-continuation.md`, when entering or returning from an outcome-directed continuation, prior continuation history is unknown, or the proposed approach materially expands.

**Load on demand:** Read `shared/subagent-progress.md`, when an orchestrator considers longer delegated work or receives trusted progress context; leaves never load this contract.

### Goal controls

1. **Declare the completion condition up front.** Before the implementation work begins, formulate exactly one explicit, measurable completion condition. Derive it from the acceptance criteria and the validation plan of the basis (plan file, diagnosis or agreed scope). A good condition names the target state, the concrete check and the scope boundary – i.e. also what is deliberately not changed.
2. **Verify independently.** Do not check the condition by self-assessment, but via the independent instances anyway provided for it: `effective-flow-code-validator` for technical checks and the appropriate reviewer for content ones. The condition counts as fulfilled only once these instances confirm it.
3. **Loop with a bound.** If verification does not confirm the condition, fix the cause and verify again. Bound the internal correction rounds (guideline: three); a round is one logical correction pass, however many dispatches it uses. If the condition still does not hold afterwards, abort the internal loop and escalate to the user instead of running on indefinitely – approach as in the retry escalation of the done protocol.
4. **Visible progress.** Every run keeps a visible phase task list and concise chat updates even when only a few phases remain; the generic task-tracking thresholds govern only ad-hoc subtask lists and never this overview. Whatever task tooling the harness offers must produce these guarantees:
   - Exactly one workflow owns the progress overview: `effective-flow apply-plan` hands ownership to its target workflow before that workflow's phases begin; `effective-flow apply-issues` and `effective-flow apply-review` retain ownership; a delegated subworkflow reports instead of a second progress overview.
   - Before work, list every known remaining numbered phase; add findings, issues or parallel subtasks as soon as their set is known; on resume, continue the existing list; keep more specific per-finding, per-issue, per-source and per-reviewer rules authoritative.
   - After each numbered phase and correction round, post a short update with its result and next step; these updates are not gates, so continue unless an existing approval rule or a genuine blocker requires input. Fold eligible worker and returning-workflow checkpoints into this same overview once: during an ordinary event wait, integrate then resume waiting; while busy, coalesce until a natural boundary, using the subagent-progress contract.
   - Mark skipped, terminally failed and aborted steps as such; keep a step awaiting user input open with its blocker; never treat terminal failure or abort as satisfying the completion condition.
   - If tracking fails irrecoverably, report that failure once, move still-open tracking to chat without claiming a successful tool update, and continue the domain work.
   - Before reporting completion, reconcile every known phase and dynamic entry to a truthful visible end state; never report completion with an unresolved entry.

## Project conventions

If the project has an `AGENTS.md`, read it before evaluating the plan and honor its rules for workflow routing, plan files and user follow-up questions.

## Workflow

### Phase 1: Resolve and validate the plan reference

1. Read the user argument, then resolve `<plan.dir>` through the config locator; in hidden mode it
   lies below the `RUNTIME_STATE_ROOT` that locator step 0 verifies, even from a linked worktree.
2. If no argument is present:
   - check `<plan.dir>/` for open plans with status `**Planungsstatus:** Nicht umgesetzt` or `**Plan status:** Not implemented`
   - output a short list of the open plans with number, title and path
   - ask the user for the specific plan file
   - do not start any implementation before a specific file is selected
3. If an argument is present, classify it first via the "apply-source detection". For `tools/apply-plan.md`, stage A suffices (no tracker I/O needed):
   - source type `plan` → continue with step 4.
   - source type `review-report`, an issue reference (`review-epic` / `review-finding` / `container-issue` / `plain-issue`) or `ambiguous` → this argument does not belong to `tools/apply-plan.md`. Point to the responsible skill (`tools/apply-review.md` for review reports and review issues, `tools/apply-issues.md` for other issues, or `effective-flow apply` for automatic routing) and end the skill. When `tools/apply-plan.md` runs as a delegation from `effective-flow apply`, this case should not occur; the switch remains as a safeguard.
4. For a `plan` argument: use the shared plan-reference rule in routing mode.

Current workflow for plan references: `tools/apply-plan.md` routing.

## Plan references

`<plan.dir>` is the plan directory from the Effective Flow configuration (project-setup ADR) `plan.dir` (default `docs/plan`).

When the user references an existing plan file on invocation, check the plan before the first substantive workflow phase.

### Resolve the reference

Run `node <skill-root>/scripts/effective-flow-mechanics.mjs plan-reference-resolve` with one JSON
object on stdin (`cwd` the root `plan.dir` resolves against: the checkout root, or
`RUNTIME_STATE_ROOT` in hidden mode; `planDir` the configured `plan.dir`; `reference` the argument).
**Fail closed:** a nonzero exit, an unparsable envelope or `ok: false` stops the run, naming the
error code. Report a true `data.archiveIgnored` (unsafe archive, unsearched). Outcomes:

- `resolved`: the plan is `data.path`; `data.exact` is true for a path or file-name reference.
- `ambiguous`: ask the user which of `data.candidates` is meant; never pick one heuristically.
- `not-found`, or `outside-plan-dir` (a path outside `<plan.dir>/` and its archive): report the
  error and note that `effective-flow open-plans` can list open plans.

### Check the status

1. Read the plan file fresh from the file system.
2. Determine the implementation status according to the plan status convention: exactly one line outside fenced code blocks that begins with the prefix `**Planungsstatus:**` or `**Plan status:**` and has a valid value; if the status line is missing, duplicated, or invalid, the status is unclear.
3. Status rules (both marker languages are equivalent):
   - exactly one status line `**Planungsstatus:** Nicht umgesetzt` or `**Plan status:** Not implemented` → the plan can be used as a basis.
   - exactly one status line `**Planungsstatus:** Umgesetzt` or `**Plan status:** Implemented` → ask the user whether the plan should be implemented again, only checked, or whether the workflow should be aborted.
   - missing or contradictory status → check whether `## Testergebnisse` / `## Test results` or
     `## Review-Befunde` / `## Review findings` are present. If so, treat the plan as probably
     implemented and ask. If not, ask whether the plan should be used as an unbuilt specification.

### Check the workflow recommendation

1. Check whether exactly one canonical line `**Empfohlener Workflow:** ...` or
   `**Recommended workflow:** ...` is present in the header. It must match the language of the
   complete plan; a mixed header makes the language unclear.
2. Determine the recommendation:
   - Feature or `effective-flow build` → `effective-flow build`
   - Bugfix or `effective-flow fix` → `effective-flow fix`
   - Refactoring or `effective-flow refactor` → `effective-flow refactor`
   - Documentation or `effective-flow docs` → `effective-flow docs`
3. If the current skill is `tools/apply-plan.md`: use the recommendation as the target workflow and continue.
4. If the recommendation matches the current workflow: continue.
5. If the recommendation points to a different workflow:
   - emit a clearly visible message stating which workflow is recommended
   - only ask to continue if the user explicitly wants to use the plan with the current workflow anyway
6. If the recommendation is missing or unclear: continue after the status check, but point out the missing or unclear recommendation.

### Check open points

The check for open or unclarified points is handled by the "clarification gate"
(`apply-clarity-gate.md`), which the implementing workflows and the apply chain themselves
embed. This reference rule does not duplicate that check separately.

### After a successful check

- Use the contents of the plan file as the agreed basis for the current workflow.
- Record in the wisdom file which plan file is the source and which workflow recommendation it contains.
- The status update to completed happens only at the completion of the implementing workflow and
  preserves the complete plan language: a German plan becomes
  `**Planungsstatus:** Umgesetzt`, an English plan becomes `**Plan status:** Implemented`.

5. If no target workflow can be unambiguously determined: ask the user for the target workflow and name the four allowed options.
6. Additionally check the plan against the "clarification gate": only a fully clarified plan counts as a basis for implementation. If the plan does not pass the gate, end the skill instead of delegating and **return** that outcome together with the resolved plan path to `effective-flow apply`, which closes the run with its own next-step block. Do not name a follow-up invocation to the user here.

### Phase 2: Handoff to the target workflow

1. Give the user a short output:
   - plan file
   - plan status
   - detected target workflow
   - for documentation plans, additionally the doc category and target path from the plan header
2. Since the plan has passed the clarification gate, a fully clarified basis is available; the target workflow therefore starts without a further clarification round and, per "Goal-driven completion control", hands the progress overview to that workflow before its remaining phases begin.
3. Start the detected skill with the plan file as argument:
   - `effective-flow build <plan.dir>/YYYY-MM-DD-<slug>.md`
   - `effective-flow fix <plan.dir>/YYYY-MM-DD-<slug>.md`
   - `effective-flow refactor <plan.dir>/YYYY-MM-DD-<slug>.md`
   - `effective-flow docs <plan.dir>/YYYY-MM-DD-<slug>.md`

   This handoff deliberately carries **no** `Next steps: suppressed` line: it gives the receiving
   workflow the rest of the run, so that workflow is the one that finishes in front of the user and
   emits its own next-step block.

4. Pass as context:
   - that `tools/apply-plan.md` has already checked the plan status, the workflow recommendation and the clarification gate
   - the full plan path as source association; return any archive move and the observed outcome
     `worktree-integration` retains with it
   - the verified original outcome/parent association, checkpoint and retained attempt reference;
     transfer source ownership to the receiving workflow along with progress ownership. This router
     neither counts an attempt nor writes the checkpoint; the target reconciles after its children
   - the detected workflow
   - that the basis is already clarified
   - for documentation plans, additionally the values found in the matching German
     `**Doku-Kategorie:**` / `**Ziel-Pfad:**` or English `**Doc category:**` /
     `**Target path:**` fields, or the note that one or both lines are missing
5. After that, responsibility for implementation, validation, review, plan status update and commit preparation lies with the target workflow.

## Rules

- Do not modify any implementation files yourself.
- Do not modify the plan file yourself; the status update is done by the target workflow.
- Do not start a build, test, validator or reviewer phase yourself.
- Do not use a heuristic "newest plan" when multiple open plans exist.
- If status or workflow are unclear, ask instead of guessing.
- Output paths relative to the project root.

The non-returning handoff transfers the existing overview to the target, including last-confirmed progress. Same-session invocation has no native recipient; a cross-agent transfer verifies the actual target/mode before any compact progress context. Keep source ownership, roots, gates and final reconciliation unchanged.
