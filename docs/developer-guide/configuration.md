# Effective Flow configuration

The tracked Effective Flow configuration is a living project-setup ADR, not runtime state. The one
exception is [hidden mode](#hidden-mode), whose configuration is a local, untracked file. This page
summarizes the developer contract; the binding sources are the resolver core
[`src/scripts/config-resolve-core.mjs`](../../src/scripts/config-resolve-core.mjs), which executes
the lookup and the table decoding,
[`src/shared/config-migration.md`](../../src/shared/config-migration.md) for the call contract and
the consumer actions,
[`src/shared/config-setup-migration.md`](../../src/shared/config-setup-migration.md) for the
language keys and the legacy-config migration,
[`src/shared/config-merge-gate-keys.md`](../../src/shared/config-merge-gate-keys.md) for the
`mergeGate.*` block, [`src/shared/adr-convention.md`](../../src/shared/adr-convention.md) for the
living ADR model, and [`src/tools/setup.md`](../../src/tools/setup.md) for all Git-touching writes.

## Tracked source and runtime boundary

The tracked truth is a mutable, slug-named ADR whose default path is
`docs/adr/effective-flow-project-setup.md`. That bare slug is the default form, applied where the
project declares no ADR file-naming convention of its own; see
[ADR naming convention](#adr-naming-convention). A new ADR uses the configured technical-documentation
language: `# Effective Flow project setup` with `## Configuration`, or
`# Effective-Flow-Projektsetup` with `## Konfiguration`. Existing ADRs preserve their recognizable
envelope language on ordinary setup updates. The `.effective-flow/` directory contains only
runtime state such as `memory.json`, `cache.json`, `review/`, `.worktrees/`, `worktree-runs/`,
`runs/<RUN_ID>/diff-baseline/` (a run's [diff baseline](architecture.md#diff-baseline)),
`runs/<runId>/iterate-scope.json` (the scope a scoped `iterate` run binds in Phase 0 and releases
in Phase 6),
`concept-run-commits/` (the commits `iterate` made on a concept pull request and has not pushed,
[concept run record](../adr/concept-run-record.md)),
`concept-run-items/` (the files helpers wrote for an unfinished item of such a round),
`merge-gate/` (the gate's delegation messages, plus `iterate`'s hidden-mode
`merge-gate/thread-ledger.json`), `model-tiering-pilot/` (local pilot generations and their
evidence), `pilot-observation-handles/` (the pilot helper's capability files for merge-gate
observations), and, in hidden mode only, the local `project-setup.md` with the `plan/` and `concept/`
directories. The entire directory is ignored with one `.effective-flow/` line: in `.gitignore` in
standard mode, or in the Git common directory's `info/exclude` in hidden mode.

This table is a narrow, explicit exception to the usual separation of ADR rationale from exact
configuration values: the project-setup ADR is itself the owning tracked configuration artifact.
Other ADRs remain decision records and must not become configuration stores.

Every mutation below `.effective-flow/` is fail-closed and just-in-time. Immediately before a
runtime `mkdir`, copy, write, rename, deletion, lock, or worktree operation, the owning Git
worktree checks both the sentinel `.effective-flow/config.json` and the concrete target with
non-verbose `git check-ignore --no-index -- <path>`, then independently requires
`git ls-files -- .effective-flow/` to succeed with empty output. Missing Git, a non-repository,
a not-ignored path, tracked runtime state, or a command error preserves all state and routes to
`/effective-flow setup`. `git check-ignore --no-index` honours `info/exclude` exactly like
`.gitignore`, so hidden mode needs no separate predicate. Ordinary workflows never repair
`.gitignore` or `info/exclude`; setup is the sole owner of both. Its standard-mode `info/exclude`
writes are limited to linked worktrees (this line and the allowlist's settings line): `RUNTIME_STATE_ROOT` receives this checkout's tracked
`.gitignore` line only with the merge, so setup runs the predicates from `RUNTIME_STATE_ROOT` and,
when it is not ignored, appends `.effective-flow/` to the Git common directory's `info/exclude` and
re-verifies there. `setup status` reports this as the setup-fixable ignore reason
`runtime-root-not-ignored`.

Before its first authorized runtime write, every writing workflow also runs the marker-driven
legacy-directory prerequisite from
[`src/shared/effective-flow-dir-migration.md`](../../src/shared/effective-flow-dir-migration.md).
The marker `runtimeMigration.directory.version: 1` in `memory.json`, not the existence of the
target directory, proves completion. Without it, the helper operation
`memory migrate-directory` copies, merges and sets the marker in one call: it chooses `.firmo/` as
the whole source when present, otherwise `.sf-plugin/`, and copies only entries missing from
`.effective-flow/`. Existing target paths always win; `memory.json` receives a recursive
missing-key merge after a fresh re-read, and legacy `.worktrees/` is never copied. Symlinks and
special files are skipped and reported, and the migration still completes. Any unsafe
memory input or carry-over failure leaves the marker unset and blocks the workflow-specific
write so a later run can retry. Legacy directories remain untouched until the user explicitly
runs `/effective-flow cleanup`. The marker also records the migrated directory as
`runtimeMigration.directory.source`; cleanup treats it as proof only for that source. A marker
written before `source` existed certifies a legacy directory only when the helper's carry-over
proof finds no open entry.

Cleanup does not treat the marker as a snapshot of preserved data. It verifies current regular
files, including ordinary legacy `.worktrees/` files, against surviving byte-identical canonical
copies or explicit discard decisions. For the named source's `memory.json`, recursive object
containment with exact scalar and array values also proves preservation; target-wins migration
conflicts and later source additions require preservation or explicit discard. Unreadable or
unsafe proof is refused. After earlier selected worktrees are removed, cleanup recomputes the
selected legacy item's digest, marker, carry-over, configuration locator and eligibility; it
rechecks current guards and preservation before each non-directory source unlink as well.
An initial mismatch still writes nothing; a later refusal reports prior item results and the
legacy entry count already removed, retaining the remaining source. These checks are not an
atomic filesystem snapshot and do not eliminate arbitrary concurrent filesystem races.

Two orchestration paths additionally authorize this prerequisite as the runtime write itself.
`/effective-flow cleanup` invokes it after its first legacy inventory when a legacy runtime
directory exists and the marker is missing, then re-inventories before any deletion decision.
`/effective-flow setup` invokes it only when the shared locator selected a transitional JSON
config, after ignore/index repair and before `configMigration.adr`; a setup without such a source
keeps its no-runtime-footprint behavior. Both paths reuse the shared migration and memory
contracts rather than copying their algorithms.

Failure remains fail-closed: no directory-migration marker means no runtime-directory deletion
approval, and setup additionally withholds `configMigration.adr`, preserves the selected config
source and partial target state, and conditionally rolls back only its own unchanged ADR and
convention-marker writes. When both `.firmo/` and `.sf-plugin/` exist, the marker certifies only
the preferred `.firmo/` source; cleanup inventories the unselected source separately. A legacy
runtime directory is also undeletable while a registered current or retained linked worktree
remains below its `.worktrees/` tree.

All `memory.json` writers share the contract in
[`src/shared/memory-state.md`](../../src/shared/memory-state.md). They write only through
the typed `memory reserve`, `memory set-marker` and `memory migrate-directory` operations of the
`effective-flow-state` helper, which acquire the atomic `.effective-flow/memory.lock` directory
themselves (a user-confirmed `lock break` remains the only way to remove an orphan), re-read and
validate the complete JSON object inside the lock, merge only their owned field or subtree, and
replace the file through a unique same-directory temporary file and atomic rename. Lock acquisition retries for at most 30
seconds inside the helper, unchanged in effect; one `LOCK_HELD` timeout reports the recorded owner and blocks the mutation, and a suspected orphan is removed only after explicit
confirmation. Invalid JSON or counters, permissions, disk exhaustion, and failed replacement all
fail closed without replacing the prior file or deleting foreign state.

Finding producers complete filtering and deduplication before reserving the exact nonzero range
they need. The range is persisted and the lock released before a report or remote issue is
published, so concurrent producers cannot duplicate IDs. Reservations are monotonic: a failure or
interruption after persistence may leave harmless gaps, but an ID is never rolled back or reused.
The runtime-directory marker, legacy `.sf-memory.json` migration, `labelMigration.sf`, and
`configMigration.adr` use the same mutation protocol and preserve unknown memory fields.

The canonical convention-file locator is:

```md
**Effective Flow project setup:** docs/adr/effective-flow-project-setup.md
```

## Structure 2 migration and activation target

`flow-upgrade` is a configuration-repair path and can read retired rows for migration, like
`setup`. It proposes `structure.version | 2` in the candidate. The optional
`structure.activationTarget` accepts only `origin/<branch>` and is written for a confirmed
non-default migration target. Otherwise proof resolves against `delivery.baseBranch` (or the
remote default when applicable). If the activation target ref is missing, the provider checks the
configured base; a missing or unprovable fallback is reported as unavailable evidence. Remove the
temporary target through a follow-up after the migration reaches the normal base. See the
[upgrade guide](../user-guide/flow-upgrade.md) for user decisions and recovery.

The visible migration record is tracked project evidence, while the migration ledger and hidden
activation record are guarded local runtime state. A visible target can prove activation without a
ledger. Hidden activation is local to the clone and remains valid after later hidden file edits.
Neither the runtime ledger nor the hidden record is configuration.

## Claude Code allow rules

`/effective-flow setup allowlist` runs only the allowlist step; the other setup modes except
Targeted and Status offer it after the configuration write. In Claude Code, the step writes one allow rule for
each non-destructive or bounded helper operation: the runtime-state helper operations
(`lock acquire`, `lock release`, `lock inspect`, `memory reserve`, `memory set-marker`,
`memory migrate-directory`, `commit create`, `review open-report`, `review write-report`,
`worktree record-init`, `worktree transition`, `worktree inspect`, `worktree resume-check`, `worktree path-resolve`, `worktree path-prepare`, `worktree reuse-facts`,
`cleanup plan`, `ledger init`, `ledger append`, `ledger reconcile`, `presence register`, `presence refresh`,
`presence list`, `presence release`, `planning-claim key`, `planning-claim acquire`,
`planning-claim release`, `planning-claim list`, `command-run eligibility`, `command-run register`,
`command-run attach`, `command-run complete`, `command-run release`, `command-run show`, `command-run list`, `pr-wake list`, `pr-watch qualification`), `config-resolve.mjs resolve`, `config-resolve.mjs no-ci-policy`,
`config-resolve.mjs conflict-validation`, `config-resolve.mjs review-fix-validation`, `config-resolve.mjs candidate-validation`, the read-only `conflict-validation.mjs` operations, the router's read-only `tool-name-suggest.mjs suggest`, the read-only `structure-gate.mjs preflight`, the read-only `issue-plan.mjs lookup` and `gate`, the read-only `issue-state-sync.mjs discover` and `plan` (never `apply` or `advance`),
and the read-only `remote-tracker.mjs` operations (never a mutation or `thread-ledger-record`;
`pr-acceptance-sources` also writes its private no-clobber review snapshot below `.effective-flow/`
(with `prStatement`, additionally the trusted pull request's title and body to
`.effective-flow/.acceptance-lens-<id>.statement.md`, at most 64 KiB),
`pr-wake-wait` one digest-only wake result below `.effective-flow/pr-wake/`, which `pr-wake-result` removes after it matched its wait; an
allow-listed read also removes the input file it names below `.effective-flow/remote-tracker/inputs/`), into
`<RUNTIME_STATE_ROOT>/.claude/settings.local.json`, bound to the absolute `<skill-root>` path as
reached (a symlinked install path is not resolved). Only `effective-flow-state.mjs harness
allow-rules` writes the file, after a preview and an explicit confirmation in the conversation,
and it refuses a settings file that is tracked or not ignored; the step then asks whether to add
the `.gitignore` line, or the `info/exclude` line in hidden mode or in a linked worktree (never the
main checkout's `.gitignore`), and adds it only after a yes. A widened rule is warned about but
never removed, and rules of another install are kept. The `setup status` report shows the
`allowlist` state (`absent`, `current`, `stale`, `not-applicable`, `could-not-check`); any partial
set, including an earlier release's six rules, is `stale`, `absent` means none present, and only rules
naming the literal `skillRoot` count as `current`, and a rule for a realpath alias of the same
install is listed separately. Wider rules, path-prefix wildcards included, are reported as
warnings.

Destructive helper operations (`lock break`, `presence prune`, `planning-claim prune`, `command-run prune`, `merge-gate prune-temporary`, `pr-wake prune`) and `harness allow-rules` itself are never
allowlisted. `commit create` writes Git history and runs the repository's hooks without a prompt;
it commits only the listed paths and answers `HOOKS_UNTRUSTED` for a fork head or a changed hook
configuration, which falls back to a prompting commit. Users must not accept Claude Code's "don't ask again" suggestion for a helper call,
since it widens the rule to `node <helper> *` or `node *`. The rules live below the main checkout;
whether Claude Code applies them in a session started inside a linked worktree is unverified.
The step writes 134 rules in all. `merge-gate delete-temporary` deletes only the calling run's own temporary files below `.effective-flow/`: a wisdom file and its repair checkpoint under a run token that wisdom file holds, a handoff or round-delegation pair under the path and digest its `build` returned, at most 64 items per call, refusing symlinks, multiply linked and changed files. Its proofs guard against wrong targets, not against a local process that reads the runtime directory. `merge-gate prune-temporary` removes other runs' leftovers and never gets a rule. `pr-watch qualification` only reads the shipped T3 PR-watch qualification record. `command-run eligibility` only reads the shipped qualification table and, for an `autopilotRun`, that run's ledger, the concept run record and Git's repository facts, `command-run register` creates one record below `.effective-flow/command-runs/` (no-clobber, at most 16 KiB), `attach`, `complete` and `release` change only the caller's own token-matched record, and `show` and `list` only read and never return a token; `command-run prune` removes other runs' records and logs and never gets a rule. Codex and the portable build outside Claude Code write nothing. Source:
[`src/shared/setup-allowlist.md`](../../src/shared/setup-allowlist.md); the full rule list
(`RULE_ENTRIES`) is in
[`src/scripts/claude-settings-core.mjs`](../../src/scripts/claude-settings-core.mjs).

## Worktree lifecycle runtime state

`worktree-runs/` is runtime bookkeeping, not project configuration. Every newly created
Effective Flow delivery, partial-diff, plan-publication, merge-gate, or `apply-review` component
worktree receives a versioned
lifecycle record at
`<RUNTIME_STATE_ROOT>/.effective-flow/worktree-runs/<RECORD_ID>.json`. The record binds the worktree to
its verified repository, canonical path, branch, creation OID, workflow purpose, ownership,
timestamps, current lifecycle status, and branch follow-up policy. Reused, user-created, and
harness-managed worktrees do not gain ownership through this store.

Record creation, state changes, per-record locks, and deletion use the same just-in-time
runtime-state safety checks described above. Writers resolve an absolute handle below the verified
`RUNTIME_STATE_ROOT`, validate containment and Git state immediately before mutation, and fail
closed on unknown schemas, foreign locks, mismatched receipts, or unsafe paths; the one deletion of a
schema-invalid record is cleanup's confirmed `invalid-record` item. A record remains
until worktree removal and any permitted branch follow-up are completely reverified; partial
cleanup preserves enough state for a later reconciliation.

This feature adds no configuration key. In particular, there is no cleanup TTL, heartbeat,
`staleAfter`, or equivalent age threshold. The existing `worktree.*` and
`applyReview.worktree.*` blocks still control creation location and setup only; they do not weaken
cleanup eligibility. Lifecycle status, a current receipt, and fresh Git evidence determine whether
ordinary `git worktree remove` may be offered. Cleanup never writes configuration values into the
project-setup ADR.

Records and locks change only through the `worktree` and `cleanup` operations of the
runtime-state helper; prose never writes or deletes them
([Build system](build-system.md#guards)). `worktree record-init`, `transition`, `inspect`,
`resume-check`, `path-resolve`, `path-prepare` and `reuse-facts`, `cleanup plan` and the `ledger` operations are allowlisted. The destructive
`worktree remove` and `cleanup apply` are not, so the user confirms once and the whole selection runs
as one call. The delivery ledger of a `deliver` run is part of the same runtime state: a private file
below `worktree-runs/ledgers/`, at most 256 KiB, deleted with its record
([Build system](build-system.md#runtime-scripts)). It adds no configuration key, and records the
completion path of the run (`completion: "pr" | "local-merge"`, an absent field counting as `pr`) as
one optional key at schema version 1, which an older installed helper rejects, so such a delivery
cannot be resumed there.

`deliver` selects its local completion path from configuration alone: `delivery.completion` is
`merge` and an early `base-branch-resolve` without fetch returns `resolved` or `resolved-substituted`
(`fetch-required` keeps the pull-request path, `unresolvable` stops). The contract is
`src/shared/deliver-local-merge.md`; a project with `merge`, a local base and an `origin` therefore
changes from pull requests to local merges, and `delivery.completion: pr` restores them.

Merge-gate run-presence markers are the same kind of runtime state: one file per gate run below
`.effective-flow/merge-gate-presence/`, written only through the state helper's `presence` group
(`register`, `refresh`, `list`, `release`, and cleanup's `prune`, which removes a marker only when
its run's wisdom file is absent). For a run whose pull request is merged or closed, cleanup calls
`presence prune` after `merge-gate prune-temporary` has removed the run's files, including its wisdom
file. They add no configuration key.

### Machine-level worktree base

`EFFECTIVE_FLOW_WORKTREE_BASE_DIR` lets a machine declare where Effective Flow creates its
worktrees, without a machine path entering the repository. It is an environment variable, not an
ADR key, and it is available from the first release containing this change. Precedence, resolved
by the state helper's `worktree path-resolve` for every worktree-creating workflow:

1. `EFFECTIVE_FLOW_WORKTREE_BASE_DIR`, when set and not empty: an absolute path to an existing
   directory. It wins over both `worktree.baseDir` and `applyReview.worktree.baseDir`.
2. The ADR key: `worktree.baseDir`, or `applyReview.worktree.baseDir` for `apply-review`, relative
   values against `RUNTIME_STATE_ROOT`.
3. The default `.effective-flow/.worktrees`.

Worktrees then live at `<base>/<repo>/<SESSION_ID>…`. An ADR value that differs from the variable
is reported once per run and otherwise ignored. A relative or missing variable value, a missing or
non-directory configured base outside `.effective-flow/` (`WORKTREE_BASE_INVALID`, naming the
`variable` or the `key`), a base or ancestor directory writable by another user or group (the
user's private group and a root-owned sticky directory pass), a symbolic link below the base, an
existing leaf, or a sandbox that denies a write in an existing parent (which `path-prepare` probes
with a directory it removes) or creating a parent stops the run before anything is created; nothing falls back to the ADR value or
the default. Lifecycle records keep schema version 1: a worktree created under an earlier base stays
removable by `effective-flow cleanup` and visible to `worktree inspect` after the variable changes.

Set the variable only in a **user-level** scope of the host, together with the host's write access
for that directory:

| Host        | Variable                                                                       | Write access for the base                                                                      |
| ----------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Claude Code | `env` in `~/.claude/settings.json`                                             | an additional directory (`permissions.additionalDirectories` in the same file, or `--add-dir`) |
| Codex       | `shell_environment_policy` in `~/.codex/config.toml` (e.g. its `set` table)    | `sandbox_workspace_write.writable_roots` in `~/.codex/config.toml`                             |
| T3 Code     | the provider environment of the Claude or Codex provider in T3 Code's settings | the provider's own sandbox settings above                                                      |

Never set it in a project-level `.claude/settings.json` or `.codex/config.toml`: a repository could
then steer where worktrees are created. The helper cannot tell which scope set the variable; the
[decision record](../adr/harness-dictated-worktree-locations.md) names this residual risk.

Without the variable, a run whose loaded instructions (system context, `CLAUDE.md` or `AGENTS.md`,
host runtime information) forbid the resolved worktree path creates nothing there
([`worktree-conflict-stop`](../../src/shared/worktree-conflict-stop.md)). Run-state signals alone
classify the run. `autopilot` records a `worktree-location-conflict` blocker and publishes nothing,
except at its delivery-base attempt worktree, where the base conflict stays `unresolved` with that
reason and the draft is still published. `Run state: non-interactive` or `relayed`, an Issue Buddy
pass and a leaf or subagent without a user channel return `ABORT: worktree-location-conflict`.
Every other run, a same-session workflow delegation and `Run state: gated` included, asks whether to
set the variable and restart or to abort. Public text never names the path or the instruction.

## Resolution order and ownership

Readers resolve configuration through the runtime script
[`src/scripts/config-resolve-core.mjs`](../../src/scripts/config-resolve-core.mjs), called as
`config-resolve.mjs resolve`, or `config-resolve.mjs no-ci-policy`, `config-resolve.mjs conflict-validation` and `config-resolve.mjs review-fix-validation` for the merge gate's three base-confirmed settings (see [Runtime scripts](build-system.md#runtime-scripts)). The core is
the single source of the locator steps, the root verification, the stem ranking, the table
decoding, the hidden-mode forced values and the retired-row classification; the prose fragment
[`src/shared/config-migration.md`](../../src/shared/config-migration.md) keeps only the call
contract and what a consumer does with each diagnostic. The first matching step wins:

0. the local hidden configuration `<RUNTIME_STATE_ROOT>/.effective-flow/project-setup.md`, only
   when it declares `visibility | hidden` (see [Hidden mode](#hidden-mode));
1. the canonical marker in `AGENTS.md`, otherwise `CLAUDE.md`, naming the project-setup ADR;
2. a scan of the first existing ADR directory among `docs/adr/`, `docs/decisions/`, and `adr/`,
   which also covers the default path `docs/adr/effective-flow-project-setup.md`;
3. the transitional read-only `<RUNTIME_STATE_ROOT>/.effective-flow/config.json`, otherwise
   `<RUNTIME_STATE_ROOT>/.firmo/config.json`;
4. nothing: each tool applies its own built-in defaults. The resolver carries no default value.

Each step reads below one root only. Steps 1 and 2 resolve against the checkout root of the
calling tool's `cwd` (`git rev-parse --show-toplevel`, or `cwd` itself outside Git). Steps 0 and 3
resolve against the verified `RUNTIME_STATE_ROOT`, the first `git worktree list --porcelain`
record checked against its own toplevel and common directory; outside Git there is no runtime-state
root, so steps 0 and 3 do not run. A failed verification stops the run with exit 3 and never falls
back to the checkout root or `cwd`. Every read path is canonicalized physically, symlinks included,
and must stay under its root. A step-0 or step-3 file that is a symlink, is not a regular file,
escapes its root or cannot be read also stops with exit 3 instead of falling through, so an
unusable hidden configuration cannot drop a run into standard mode. A marker target or ADR
candidate outside the checkout root counts as a dead marker or as no match, with a diagnostic.

A dead marker is reported but falls through to the next step. When `AGENTS.md` and `CLAUDE.md`
carry diverging markers, the `AGENTS.md` marker wins and the divergence is reported. The former
`**Firmo project setup:**` marker and `firmo-project-setup` slug are recognized for one
compatibility generation. Step 2 matches a candidate on its stem after stripping an optional
leading `^\d+[-_]` prefix and additionally requires one of the canonical configuration envelopes,
so a project-setup ADR written under a project's own numeric naming convention still resolves as
configuration. That tolerance widens the scan to a family of names, so several files can match
inside this one step; "the first matching step wins" ranks the five steps, not the matches within
a step. The matches are ranked by one ordered comparison rather than two independent preferences:
the current slug `effective-flow-project-setup` is preferred over the legacy `firmo-project-setup`
first, and only among files carrying the same slug is an unprefixed stem preferred over a prefixed
one. Read as two independent preferences,
`0001-effective-flow-project-setup.md` and `firmo-project-setup.md` would each win one and neither
would survive both. If more than one match still ties at the top of that ranking, the resolver
reports every matching path as `several-match` with `writerStop: true` and falls through to the
next step instead of picking one.

Falling through on that ambiguity is not the same result as finding nothing. A tool that **writes**
configuration treats a reported several-match state as an explicit stop, never as "no project-setup
ADR exists". `/effective-flow setup` ends its run at both detection points, its initial resolution
and its pre-write resolution: it reports every matching path, states that the duplicate
project-setup ADRs have to be resolved by hand, writes nothing, and asks nothing.

The resolver is the deterministic read path: it creates nothing, writes nothing, and runs only
read-only Git queries. A consumer fails closed when the script cannot run or returns no parseable
envelope, and never falls back to reading the configuration through prose. `/effective-flow setup`
is the only workflow that creates or updates the ADR and marker, normalizes `.gitignore`, writes the
`info/exclude` line or the local hidden configuration, offers the one-line `CLAUDE.md` that imports
`AGENTS.md` (in its optional-decisions step, together with the session-rename check, before it
reports completion), or migrates a legacy config. Readers with no ADR
may consume legacy values for the current run and direct the user to setup; they do not perform
migration themselves.

## Hidden mode

Hidden mode (`visibility: hidden`) runs Effective Flow in a repository without leaving a trace in
tracked files or on the forge. Its mechanics, locator step 0 and the forced values, are executed
by the resolver in
[`src/scripts/config-resolve-core.mjs`](../../src/scripts/config-resolve-core.mjs). The consumer
duties, the no-trace rule and the tracker-bound stops, stay in the prose of
[`src/shared/config-migration.md`](../../src/shared/config-migration.md) and its lazily loaded
[`src/shared/config-migration-edge-cases.md`](../../src/shared/config-migration-edge-cases.md).

- **Location.** `<RUNTIME_STATE_ROOT>/.effective-flow/project-setup.md`, in the ADR envelope and
  table encoding. The resolver reads it from the verified main checkout only and reports a
  same-named file below a linked `EXECUTION_ROOT` as `ignored-linked-root-file`. It verifies that
  root itself from the first `git worktree list --porcelain` record before step 0; in a Git
  checkout where that fails, or where the file is unsafe or unreadable, it stops with exit 3 instead
  of falling through to standard mode. The file deliberately does not reuse the retired JSON file
  name, which stays the runtime-safety sentinel.
- **Activation.** The file wins only when it declares `visibility | hidden`. It then wins over steps
  1–4, and a tracked marker or ADR that also resolves is reported once as `shadowed-tracked-config`
  and never read; the other step-1 and step-2 diagnostics are suppressed in hidden mode. A local
  file without that row is reported as `local-file-not-hidden` and skipped, and any other raw line
  naming both `visibility` and `hidden`, comments and fences included, stops with exit 3 as
  `unparseable-hidden-declaration`, except an active, well-formed envelope row whose non-empty key
  is not `visibility` (any case).
  A `visibility` row in a tracked ADR is invalid by construction: it is reported as
  `tracked-hidden-ignored`, ignored, and never activates hidden mode. The envelope's `visibility`
  field carries the result, never a `values` entry.
- **Forced values.** The resolver, not each tool, applies `HIDDEN_FORCED_VALUES`: it pins
  `plan.dir`, `concept.dir`, `system.dir`, `tracker.mode` and `delivery.prReview` to their hidden values and
  defaults `delivery.branchPrefix` to empty, rejecting a prefix that contains `effective-flow` in
  any letter case. A forced value carries `source: "forced"`, a contradicting row is reported once
  as `forced-value-override`, and a missing row takes the forced value silently. The tracker target is
  pinned as well: an issue reference or per-run signal cannot override it. The one exception is
  `plan`'s local issue source, which reads one caller-named issue read-only while the target stays
  `local`. The tracker-bound
  workflows (`plan-issue`, `apply-issues`, remote `apply-review`, and `review` with a forge or
  external target) stop before any tracker access. `apply-review` writes no tracked ADR for a
  rejected finding.
- **No trace.** No commit message, branch name, pull-request title or body, or tracker-facing
  summary references a path under `.effective-flow/` or names Effective Flow. A workflow that
  delegates a commit or pull request hands the constraint on. The remote helper enforces the forge
  half: with `visibility: hidden` it stamps no marker and refuses a body that names the tool. The
  processed-thread ledger in
  [`src/shared/pr-thread-ledger.md`](../../src/shared/pr-thread-ledger.md) replaces the `iterate`
  marker as the record of answered threads.
- **Autopilot.** It takes a plan source only, keeps its decision record in the local run ledger
  instead of the pull request, closes a blocker locally without a pull request, and archives the
  plan after the verified push; the contract is
  [`src/shared/autopilot-hidden-mode.md`](../../src/shared/autopilot-hidden-mode.md).
- **Setup.** Only `/effective-flow setup hidden` or the Visibility answer `Hidden` creates the local
  file; a Targeted run only updates an existing one in place and never creates it or switches hidden
  mode on. Setup appends `.effective-flow/` to `$(git rev-parse --git-common-dir)/info/exclude`
  idempotently, verifies it with `git check-ignore --no-index`, and writes no `.gitignore`, ADR,
  marker, `AGENTS.md`, or `CLAUDE.md`. It skips the legacy-config migration, which leaves a legacy
  source on disk as a read-only seed. Switching back to standard deletes the local file only after a
  confirmation, keeps the `info/exclude` line, and never moves local plans or concepts.

## Bilingual envelope and canonical table encoding

Readers bootstrap before language resolution by accepting `| Key | Value |` in the English
envelope and `| Schlüssel | Wert |` in the German envelope. Writers create a new envelope in
`language.documentation.technical` and preserve an existing envelope instead of translating it.
Keys and encoded values remain identical and English in both forms. Values use this encoding:

- Boolean → `true` / `false`.
- String → literal and unquoted, for example `focused` or `origin/main`.
- Literal `|` in any encoded value → `\|`, so it cannot split the row; the resolver decodes it back. Only a row setup carries over as its original line is written byte for byte.
- Explicit run-time choice → literal `null`.
- Empty list → `(empty)`.
- Filled list → comma-separated values, for example `humanizer, distill`.
- Nested value → dotted key, for example `applyReview.worktree.baseDir`.
- Empty object → no rows.

A missing row means “key not set; use the source skill's default.” A present `null` row is an
explicit value and means “ask at run time” for keys that accept it. Readers must preserve this
distinction and treat invalid or ambiguous table values as errors for the affected key rather
than guessing.

```md
## Configuration

| Key                               | Value                      |
| --------------------------------- | -------------------------- |
| review.profile                    | focused                    |
| applyReview.defaultCommitStrategy | null                       |
| applyReview.worktree.baseDir      | .effective-flow/.worktrees |
| skills.include                    | (empty)                    |
| worktree.enabled                  | true                       |
```

Unknown valid rows are retained across setup maintenance. The user guide's
[configuration reference](../user-guide/configuration.md) lists all current keys, values, and
defaults.

### Execution-profile key

`executionProfiles.fast.enabled` is a strict Boolean classified by the resolver core
[`src/scripts/config-resolve-core.mjs`](../../src/scripts/config-resolve-core.mjs); its consequences
are stated in [`src/shared/config-migration.md`](../../src/shared/config-migration.md). Missing or
literal `false` resolves to config state `disabled`; malformed, ambiguous, or unreadable input
resolves to `invalid`; only literal `true` resolves to `enabled`. Disabled and invalid both stop
new measurement and select Quality. Enabled admits the project to the pilot lifecycle but neither starts the
baseline nor permits Fast by itself.

The tagged state and selection policy is separately owned by
[`src/shared/execution-profiles.md`](../../src/shared/execution-profiles.md). Configuration state and
persisted generation state are independent, so changing or removing the row must not rewrite a
generation or clear suspension. The key has no legacy migration and stores no model name. Setup
remains the only configuration writer and exposes the row only in setup block 10, reached from
Guided advanced settings or a Targeted request, whose lazy fragment
[`src/shared/setup-execution-profiles.md`](../../src/shared/setup-execution-profiles.md)
writes literal `true` or `false` (or nothing on Keep) through the ordinary before/after
confirmation. Profile and Express never ask the block; they carry an existing row, valid or
invalid, over byte-for-byte. After a completed Step 6, the same fragment offers at most one
confirmed generation action for the inventory-proven state: `begin-baseline` for `none` and
`resume` for a `suspended` generation with healthy evidence. Neither writes the row, and setup never
activates: `build`, `refactor` or `fix` calls `activate` automatically in a measured run's preflight.

`build`, `refactor` and `fix` are the only consumers that read the key for profile selection. Their reader is split: the
configuration contract classifies `configState`, and only `enabled` with a harness family (from the
spawn tool's parameter shape) triggers the read-only helper `inventory` that yields the generation
state. `none`, `suspended`, and `review`
select Quality without a record; only `baseline` and `active` classify and measure packets, and a
`baseline` is first offered to the helper's automatic `activate`. The
build ships the local measurement helper and renders a per-spawn Fast tier line at the same two
sites; the portable build is measured and selects Fast only
on a harness that the shipped qualification record marks `qualified` and the generation snapshot
recorded. The key stays the only configuration: it carries no harness, install kind or threshold,
and the qualification record is build metadata, not configuration. A rendered Fast tier line neither
activates Fast nor proves that the running host accepts the representation.

Pilot generation state and evidence are owned below
`<RUNTIME_STATE_ROOT>/.effective-flow/model-tiering-pilot/`, and the helper's observation
capability files below `<RUNTIME_STATE_ROOT>/.effective-flow/pilot-observation-handles/`, never by a
tracked configuration row.
Disabling the key stops new measurement and Fast admission but does not delete a generation, clear
suspension, or authorize purge. The row also cannot authorize a detailed trace: only an explicit
request in the current workflow run can produce the `detailOptIn: true` attestation, and that
consent does not carry forward. The runtime helper owns lifecycle and evidence mutations; setup
remains the sole writer of the tracked ADR. The
[protocol guide](model-tiering-pilot-protocol.md) documents runtime ownership, the user-facing
[Configuration](../user-guide/configuration.md#block-executionprofiles) explains project admission,
and the [risk-aware pilot ADR](../adr/risk-aware-model-tiering-pilot-policy.md) records the durable
rationale.

### Model tiers

The model tier of a spawn is build metadata and has no configuration key. `MODEL_TIER_MAPPINGS` in
`build.mjs` maps the provider-neutral tiers `mechanical`, `standard`, `deep-fast` and `deep` to Claude Code and
Codex values, each agent source declares its default `tier:`, and the spawn-site table in
[`src/shared/model-tiers.md`](../../src/shared/model-tiers.md) assigns a tier to every other spawn.
`executionProfiles.fast.enabled` stays the only model-related key and the owner of the Fast pilot
opt-in; it neither selects nor changes a tier, and the Quality intent runs on the implementers'
`deep-fast` tier, escalating to `deep` only per the `model-tiers` escalation rule. See [Per-spawn model tiers](../adr/per-spawn-model-tiers.md).

The host's own variables interact with a per-spawn tier as follows. A per-spawn `model` now wins
over `CLAUDE_CODE_SUBAGENT_MODEL`. `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` is the opt-out: when it is
present, Claude Code offers no `model` parameter on its Agent tool; the orchestrator recognizes the
forced model by that missing parameter, passes only the tier's effort, says so once, and the
workers run on the forced model. `CLAUDE_CODE_EFFORT_LEVEL` overrides the effort of every subagent; Effective Flow
documents it and does not detect it. The tiers read no environment variable. The Fast pilot checks the force variable's presence, and
its value is never read, relayed, displayed or persisted. Besides `EFFECTIVE_FLOW_WORKTREE_BASE_DIR`
in the state helper ([Machine-level worktree base](#machine-level-worktree-base)), the one other
environment read is
`CLAUDE_CODE_SESSION_ID` (with `CLAUDE_CONFIG_DIR` for the root) in the `claude-subagent-transcript`
adapter of `model-selection verify`, which locates the child's own transcript under
`<root>/<project>/<session>/subagents/`, where `<root>` is `$CLAUDE_CONFIG_DIR/projects` when that
variable holds an absolute path and `~/.claude/projects` when it is unset or empty (any other value
is `unverified`), and extracts only `message.model`, `effort` and
the host `version`.

### Bot registry encoding (`mergeGate.bots`)

`mergeGate.bots` is the encoding's concrete example of a comma-separated list paired with dotted
keys per list member: the list row holds the reviewer logins, and each login gets its own
`mergeGate.bots.<login>.trigger` row for its literal trigger-comment text and, optionally, a
`mergeGate.bots.<login>.check` row naming the commit status or check run that proves whether it is
running.

```md
| mergeGate.bots | greptile-apps[bot] |
| mergeGate.bots.greptile-apps[bot].trigger | @greptileai |
```

A login containing brackets, such as `greptile-apps[bot]`, is a valid middle segment of that
dotted key because the encoding splits on `.` only – brackets carry no structural meaning to the
parser. The rows stay keyed by whichever spelling the project wrote: the gate matches a reported
login against a configured one with a trailing `[bot]` trimmed from each **when the reported record
is bot-typed** (`isBot: true`, equivalently `authorType: bot`), and otherwise requires an exact match
(see "Matching a configured login" in `src/shared/review-bot-state.md`), then looks `.trigger` and
`.check` up under the **configured** spelling. That is what lets one entry serve both of GitHub's
APIs, which disagree on whether a bot login carries the suffix, without letting a human account whose
login is the app slug inherit a configured reviewer's identity. Only rows whose value differs from the source tool's default belong in a project's own
ADR; see [`docs/adr/effective-flow-project-setup.md`](../adr/effective-flow-project-setup.md) for
this repository's own rows.

### Declared no-CI policy (`mergeGate.noCiPolicy.*`)

`mergeGate.noCiPolicy.bases` (comma list of exact, case-sensitive base branch names, unset by
default) and `mergeGate.noCiPolicy.unattended` (`true` or `false`, default `false`; only a decoded
`true` grants) are two plain rows with no per-entry sub-keys. They are read through
`config-resolve.mjs no-ci-policy`, which compares the rows at `origin/<baseRef>` with the working
checkout so a pull request cannot grant the policy to itself; hidden mode compares the local file
with itself and has no head guard. The decision, its authority limits and the residual risk are in
the [ADR](../adr/merge-gate-no-ci-policy.md).

### Conflict validation (`mergeGate.conflictValidation`)

`mergeGate.conflictValidation` (`full` or `quick`, default `full`) is a plain row read through
`config-resolve.mjs conflict-validation`. The operation applies the no-CI policy's base-blob guard
to this single row: a fixed allowlist with this one key, never a caller-supplied prefix, with the
same read-only Git vectors, `isSafeBaseRef`, and symlink and submodule handling. It reports the
working `value` (null when the row is absent or not `full`/`quick`, the key then in `invalid`),
`baseComparison` (`equal`, `mismatch`, `missing`, `unreadable`, `hidden-self` or `not-applicable`)
and a `ceiling` that is `quick` only for a valid `quick` the base confirms or hidden mode holds. The
merge gate lowers that ceiling to `full` without CI evidence; setup only proposes `quick`, and
`setup status` carries that proposal as the `conflictValidation` field of its envelope, computed
from the local `origin/<delivery.baseBranch>` without a fetch. The decision is in the
[ADR](../adr/merge-gate-conflict-validation.md).

Autopilot's single delivery-conflict attempt (`src/shared/autopilot-delivery-conflict.md`) is the
second reader of this row and of `mergeGate.conflictResolution`. It makes the same
`conflict-validation` call with `tool: "merge-gate"` and resolves `conflictResolution` with the same
rules (missing is `auto`, unreadable or invalid is `off`), except that `ask` counts as its one
automatic attempt instead of degrading to `off`. The record keeps `ask`, and the appendix discloses it.

### Review-fix validation (`iterate.reviewFixValidation`)

`iterate.reviewFixValidation` (`full` or `quick`, default `full`) is the one `iterate.*` key the
merge gate reads. `config-resolve.mjs review-fix-validation` takes the same input as
`conflict-validation`, shares its implementation, and guards only this fixed row, with the same
`value`, `baseComparison` and `ceiling` fields under `data.reviewFixValidation`. The gate computes
the effective candidate (ceiling, CI detection, integrity, GitHub, every detected job a required
check) before a bot-round delegation and passes it through the `Review-fix validation:` envelope
line; standalone `iterate` runs and CI repairs never reach `quick`. `setup status` carries the
setup proposal as the sibling `reviewFixValidation` field, with the same states and reasons as
`conflictValidation`. The decision is in the [ADR](../adr/merge-gate-conflict-validation.md).

### Non-reviewer bot list (`mergeGate.botAccounts`)

`mergeGate.botAccounts` is a plain comma-separated list of logins with no per-login sub-keys: it
declares automated accounts the forge types as users (for example `codecov-commenter`), which the
human-comment guard's bot rule then excludes on top-level comments and review-thread items. Unlike
`mergeGate.bots` it names no reviewer, so it has no `.trigger` or `.check` rows. The list is never
collapsed: only exact duplicates are removed, because collapsing `foo[bot], foo` to `foo[bot]` would
stop matching a user-typed `foo`. Entries are compared as in "Matching a configured login" in
`src/shared/review-bot-state.md`, which is exact for a record that is not bot-typed.

`mergeGate.*` configures the merge-gate tool. It is not `delivery.prReview`, which is an unrelated
key (`ask`, the default, `always`, or `off`) deciding whether a delivery workflow publishes its own
review findings onto the pull request it just created. `delivery.prReview` keeps its name deliberately: it belongs to the
review-publication concept, not to the gate, and renaming it would recreate the confusion the
`pr-review` → `merge-gate` tool rename removed.

### Candidate validation (`validation.candidateMode`)

`validation.candidateMode` (`full` or `quick`, default `full`) governs the candidate of `build`,
`fix` and `refactor`. `config-resolve.mjs candidate-validation` takes `{ cwd, tool, mode?, baseRef }`,
shares the implementation of `conflict-validation`, guards only this row and reports it under
`data.candidateValidation`. `baseRef` is the run's resolved delivery base. The owning contract is
[`candidate-validation`](../../src/shared/candidate-validation.md), with the refactor additions in
[`candidate-validation-refactor`](../../src/shared/candidate-validation-refactor.md); the workflows
load it lazily and only where the resolved value is `quick` or a mode is recorded. Without `quick`
they make no further helper or forge call.

The contract reads these helper operations and inputs:

- `conflict-validation.mjs ci-detect` with the Boolean `sharded: true`, which admits the sharded
  contract without the conflict path, and `ci-integrity` with `objectDirectory`, the private object
  directory of the diff baseline, because the candidate is validated before it is committed;
- `conflict-validation.mjs ci-evidence-match` with `event: "push"`, for the refactor baseline;
- `remote-tracker.mjs base-required-checks-read` and `commit-checks-read`, both GitHub only and
  `unsupported-provider` on Gitea.

`apply-issues` adds the control line `Delivery: pull-request origin/<base>`
([`caller-owned-commit`](../../src/shared/caller-owned-commit.md)). `build-run` records a suite left
to CI as the receipt outcome `deferred-ci`, accepted only on the PR lane. `setup` asks the key in
Guided block 11, and `setup status` carries its proposal as `candidateValidation`, decided from a
CI observation that also accepts the sharded contract and withheld with `completion-not-pr` while
`delivery.completion` is not `pr`. The decision is in the
[ADR](../adr/merge-gate-conflict-validation.md).

### Capacity wait budget (`validation.capacityWaitBudgetMinutes`)

`config-resolve` validates `validation.capacityWaitBudgetMinutes`
as a non-negative integer of at most one year (a transitional JSON value must be a JSON number) and
reports a valid entry with a `minutes` field; an invalid entry yields an `invalid-value`
diagnostic. An unset key stays unreported: the owning run applies the default of 120 minutes, and
`0` disables automatic retry. The run that owns validation resolves it once and passes the shared
`Capacity wait:` line to every validator, resolver and nested workflow, so no worker resolves the key
or starts its own clock. The contract is
[`capacity-refusal-retry`](../../src/shared/capacity-refusal-retry.md); the helper is described under
"Capacity-wait" in the [build system guide](./build-system.md). Setup asks the key in Guided advanced
block 11 and accepts it as a Targeted change.

In a concept run the window does not end the run. `build`, `fix`, `refactor`, `docs` and autopilot's
delivery-base attempt then take a capacity hold: the thread keeps its run open and makes one attempt
every 30 minutes, with further holds starting at most 12 hours after the first one. `0` means no
retry and no hold. The rule is
[`concept-run-rules`](../../src/shared/concept-run-rules.md), "Long checks".

### Tracker label roles (`tracker.labels.*`)

Dotted string rows map roles to repository label names. An unset or `null` row takes the default.

| Roles                                                          | Defaults                                             |
| -------------------------------------------------------------- | ---------------------------------------------------- |
| `needsPlanning`, `ready`, `wontfix`                            | `needs-planning`, `ready`, `wontfix`                 |
| `planned`, `approved`, `inProgress`                            | `planned`, `approved`, `in-progress`                 |
| `findingFix`, `findingBuild`, `findingDocs`, `findingRefactor` | `bug`, `enhancement`, `documentation`, `refactoring` |
| `severityCritical`, `severityImportant`, `severityNote`        | `critical`, `important`, `note`                      |

Use the full row name, for example `tracker.labels.findingDocs`.
The caller contract is [`src/shared/tracker-label-roles.md`](../../src/shared/tracker-label-roles.md),
included only where labels are used.
`config-resolve` returns the resolved names as `data.trackerLabels`. Writers use the resolved names.
Human readiness and wontfix filters match whole names without letter case, including their accepted
aliases. Workflow state comes from plan files and trusted records.

`config-resolve` rejects a name that is empty, longer than 50 characters or contains a comma or a
control character, one that starts with `effective-flow-`, `firmo-` or `sf-` (except the role's own
older name), a name two roles share, defaults included, and an unknown role. The row is then
`state: invalid` with an `invalid-value` diagnostic whose `reason` is `label-name`,
`duplicate-label` or `not-a-role`, and `data.trackerLabels` is `null`: no caller guards or writes
with part of a map. Setup asks for the names in advanced block 7.

### Structure version (`structure.version`)

`structure.version` is a positive integer naming the repository structure the project uses. A
repository without the row is on the legacy (1.x) structure; the structure this release expects is
`CURRENT_STRUCTURE_VERSION` (2) in
[`structure-gate-core.mjs`](../../src/scripts/structure-gate-core.mjs). `config-resolve` validates
the value (a transitional JSON value must be a JSON number) and reports a valid entry with a
`version` field; anything else is `state: invalid` with an `invalid-value` diagnostic. No tool acts
on the key itself: only the structure gate reads it, and only setup's new-project path writes it
(below). This repository's own configuration carries no row and stays on the legacy structure until
the 2.0 migration.

### Structure initialization (`structure.initialization`)

`structure.initialization` records how a repository reached the current structure. Its only value
is `greenfield`; anything else is `state: invalid` with an `invalid-value` diagnostic, and an unset
key is not reported. Setup writes it together with `structure.version | 2` (in hidden mode into the
hidden configuration) only on a first installation, when the locator finds no configuration source:

| Classification | Meaning (read-only `foundation.mjs classify`)                                                                                                                                       | Setup                                                                                   |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `eligible`     | no tracked file beyond the bootstrap set (readme, licence, ignore and editor files, agent instructions, concepts, the setup ADR), no Flow structure                                 | asks "New project" or "Existing product"; only "New project" writes both rows           |
| `established`  | a tracked product file or Flow structure (plans, system state, a legacy JSON configuration)                                                                                         | no rows; one line points to the coming `flow-upgrade`                                   |
| `ambiguous`    | tracked files neither bootstrap nor clearly product (other root Markdown, root dot-files and dot-folders), only untracked product files, or Git or the configuration cannot be read | names the evidence and asks "Existing product" or "Stop to review", never "New project" |

A run that cannot ask never writes the rows. The shipped `greenfield-setup` evidence provider in
the `setup-proof` slot proves them, so the structure gate reports `current` for that repository.
The rows are cooperative evidence like a receipt, not a security boundary. Contract:
[`setup-new-project`](../../src/shared/setup-new-project.md); the founding documents then come from
the `foundation` tool, whose admission requires `structure.initialization | greenfield` and stops
with `not-a-new-project` without it.

**Structure gate.** Every tool entry but `focus` carries one build-rendered `Structure gate` line,
and the router requires it before any other step. A gated tool calls the read-only helper
`node <skill-root>/scripts/structure-gate.mjs preflight` with `{ cwd, tool }`; the helper resolves
the configuration through the same locator, so standard, hidden and linked-worktree checkouts are
read exactly as every other key. It returns one outcome with a distinct code and recovery hint:

| Outcome                | Code                             | Cause                                                                    |
| ---------------------- | -------------------------------- | ------------------------------------------------------------------------ |
| `current`              | none                             | the current version and a proving evidence provider                      |
| `migration-required`   | `STRUCTURE_MIGRATION_REQUIRED`   | no row, an older version, or the current version without evidence        |
| `unsupported`          | `STRUCTURE_UNSUPPORTED`          | a malformed, ambiguous or future version, or an unreadable configuration |
| `evidence-unavailable` | `STRUCTURE_EVIDENCE_UNAVAILABLE` | an evidence provider that cannot be read                                 |

A version value alone is never proof of activation. Proof comes only from evidence providers in the
declared slots `setup-proof` and `activation-record`. This release ships one provider,
`greenfield-setup` in the `setup-proof` slot, which proves `structure.initialization | greenfield`;
the `activation-record` slot stays empty until the migration ships, so only a repository set up as a
new project is `current` yet. `setup`, `version`, `cleanup` and `focus` run under every outcome; the
first three render an exempt line that calls no helper, and `focus`, a read-only chat tool whose
source is digest-bound to its acceptance record, carries no line at all. Every other tool stops before any side effect on a non-current
outcome, interactively with the code and recovery hint, unattended with the line
`STRUCTURE_GATE <outcome> <code>` (contract: [`structure-gate`](../../src/shared/structure-gate.md)).
New admissions are added only as entries of `STRUCTURE_GATE_ALLOWLIST_EXTENSIONS` in the core.

The gate's activation is the build-time constant `STRUCTURE_GATE_ACTIVE` in `build.mjs`, projected
into `scripts/structure-gate-activation.json`. No configuration key, environment
variable or argument changes it, so users have no opt-out. While it is `false`, every entry still
computes its outcome (reported as `wouldBlock`) and every decision is `proceed`; the build's wiring
guard is described in the [build system guide](./build-system.md#guards).

### System-state directory (`system.dir`)

`system.dir` is a string row, default `docs/system`, that locates the system-state reading layer
(entry `index.md`, `glossary.md` and `architecture.md`; layout, forms and budgets are owned by
[`src/shared/system-state.md`](../../src/shared/system-state.md)). The resolver applies no defaults:
it only forces `.effective-flow/system` in hidden mode, so the default is applied by the
[`system-state` helper](build-system.md#runtime-scripts), as `build-run-core.mjs` does for
`plan.dir`. Setup asks for it in advanced block 4 beside `plan.dir` and `concept.dir`
(`src/shared/setup-advanced-settings.md`), canonicalizes it, and rejects a value that equals or
nests with either of them, is absolute, leaves the checkout, or lies inside `.git/` or
`.effective-flow/`. The helper independently returns `unsafe-path` for an absolute or escaping
value, the checkout root, a reserved directory (`.git/`, `.effective-flow/`) or an invalid value;
the no-overlap check with `plan.dir` and `concept.dir` is setup-only. The
hidden-to-standard transition lists `.effective-flow/system/` beside the plan and concept runtime
directories for the user to decide and never moves it. The user guide describes the
[block](../user-guide/configuration.md#block-system) and the
[layer](../user-guide/tools-understand.md#system-state).

### Plan integration target (`**Base branch:**`)

A plan may name its own integration target in the optional header field `**Base branch:**`
(German `**Basisbranch:**`), for example `**Base branch:** origin/effective-flow/2.0-integration`.
`plan-lint` reports it as `baseBranch` and rejects any value that is not `origin/<branch>`.
Base-branch resolution orders the user's Base branch argument, the plan's value, `delivery.baseBranch`
and the derived default. The argument is the `Base branch: origin/<branch>` control line of a
top-level `fix`, `deliver` or `pr` call (contract in `src/shared/base-branch-argument.md`); the
tool passes it to `base-branch-resolve` as `argumentBaseBranch` on every full resolution, and the
helper reports `source: 'argument'`. An argument that differs from a non-null `planBaseBranch` fails
as `INVALID_INPUT` with `details.field` `argumentBaseBranch`, naming `details.argument` and
`details.plan`; equal values resolve. A local-arm outcome (`resolved`, `resolved-substituted`) for
the argument stops the caller, since the argument always names an `origin` branch. `deliver` records
the argument and the resolved ref as the optional ledger keys `baseArgument` and `baseRef`, so a
resume can compare and hand them over: a later `deliver` run whose Base branch argument conflicts
with the recorded `baseArgument`, or that carries one when none was recorded, leaves that record out
of the resume offer, and a resume compares again before adoption. Plan publication,
autopilot, build and delegated delivery carry the resolved start ref and pull-request target
together, so the delivery branch starts from the integration branch and its pull request targets
it. Issue buddy resolves no plan value: it refuses to publish a plan whose header names another
base than its configured one (`BASE_BRANCH_MISMATCH`). A plan without the field resolves `delivery.baseBranch`, else the `origin/HEAD` /
`origin/main` derivation, exactly as before; cleanup never offers the resolved integration target
as a `branch:` candidate.

**Release boundary.** The field and the inactive gate ship in an ordinary 1.x release, so the
installed skill can deliver 2.0 work packages into `effective-flow/2.0-integration` without anything
of them reaching a 1.x release. Only `develop` releases: CI runs on every pull request, the
integration branch included, while `release.yml` triggers on `develop` alone. The 2.0 work reaches
`develop`, and with it a release, only through the final integration pull request.

## Read-time backward compatibility

The complete German envelope—`# Effective-Flow-Projektsetup`, `Aktiv`/`Abgelöst`,
`## Kontext`, `## Konfiguration`, and `| Schlüssel | Wert |`—is canonical alongside the English
form. The former translated empty-list token `(leer)`, former marker spelling, and former slug
remain readable compatibility inputs; the resolver decodes or matches each of them and reports it
(`legacy-empty-token`, `legacy-marker`, `legacy-slug`). On write, setup keeps the recognized
envelope language, uses the stable `(empty)` value, and preserves known and unknown rows.

The resolver decodes every table cell once: `true`/`false` become Booleans, `null` becomes JSON
`null`, `(empty)` and `(leer)` become an empty list, and any other cell stays the literal string,
with `items` always carrying its comma-split list. Rows from the step-3 JSON are flattened to dotted
keys: Booleans and `null` keep their JSON value, an array becomes a list, numbers and strings
become literal strings, and a string such as `(empty)` is never token-decoded. An empty JSON key at
any depth becomes no row, and neither does anything beneath it; each one is reported as
`unrepresentable-row` (reason `empty-key`) with its JSON Pointer. Two rows of one key make
that key `invalid` with `ambiguous-key`, and no row is chosen. The resolver validates only the keys
whose rules it owns (`executionProfiles.fast.enabled`, `delivery.prReview`, `visibility`, the
retired rows and the hidden forced values); every other key's domain validation and its default
stay with the fragment or tool that owns it.

Not every former name stays readable. The former gate namespace `prReview.*` and the former
`delivery` spellings `worktree.baseBranch`, `worktree.branchPrefix`, and `worktree.completion` are
**retired**: a retired row is never read as a value, and its successor (`mergeGate.<same trailing
key>`, `delivery.<key>`) is the only key a run resolves. A retired row never appears in the
resolver's `values`; it appears in `retired` with its successor and an action for the calling
tool. The resolver decides that action from `RETIRED_KEYS` and the per-tool `SUCCESSOR_SETS` in
[`src/scripts/config-resolve-core.mjs`](../../src/scripts/config-resolve-core.mjs), which are their
only source: `stop` when the row's successor is in the calling tool's set and absent, `report`
when it is present, and `none` when the tool's set does not contain it; `deliver` reports a
retired `worktree.completion` instead of stopping, even though it now reads `delivery.completion`
for its local-merge path: that path needs the migrated `merge` value, and a lone legacy row leaves
the pull-request path, which ignores it, running. `iterate` and
`apply-review` pass their `mode`, because their set depends on it; setup alone may pass
`mode: "standard"`, which skips step 0 so a hidden-to-standard switch resolves through steps 1–4; and a tool that no set names is
reported as `unknown-tool` and resolves no successor; the deprecated alias `pr-review` resolves as
`merge-gate` and the synonym `migrate` as `maintain`, so a run started under either name receives
its target's set. The consumer acts at its first configuration
read, before any fetch, branch, worktree, commit, push, delegation, or merge: `stop` names the
retired row, its successor, and setup, and is the one exception to the safe-default rule; `report`
lets the successor win, reports the inert row once, and points to setup. A delegated non-interactive run returns the
stop reason to its caller. `delivery.prReview` does not begin with `prReview.` and is never matched.
A login-keyed `prReview.bots.<login>.trigger` or `.check` row carries
`conditional: "reviewer-resolved"` and its normalized login whatever its action. Only when that
action is `stop` does the consumer downgrade it to a single report if the run resolves no reviewer
matching the login, because that depends on run state; the conditional never changes `report` or
`none`.
Setup is exempt as the repair path and is the only reader of a retired row's value, which its
`retired` entries carry as `raw` next to the row's original `line` (`null` for an invalid key or a
JSON source): it carries the value over by rewriting that line with only the key replaced, removes
the old row, and reports a shadowed value rather than merging it.

`mergeGate.conflictResolution` has **no** legacy counterpart that any earlier generation wrote: no
such generation produced a `prReview.conflictResolution` row. A row that exists anyway is retired like
any other `prReview.<key>` row, with `mergeGate.conflictResolution` as its successor; without one, a
project whose legacy block setup migrates gets the documented default `auto`. `mergeGate.conflictResolution` is also the one key whose safe fallback and documented default diverge: an
unreadable or invalid value resolves to `off`, not to `auto`, because an unparseable line must never
authorize a commit and a push. The reader reports the affected key as the general rule requires and
continues with `off`.

## Language configuration

`language.project` defaults to `en`. Optional `language.source`,
`language.documentation.user`, `language.documentation.technical`, `language.workflow`,
`language.forge`, and `language.git` overrides accept `de` or `en`; a missing artifact-surface
override inherits the project language. Artifact precedence, destination overlap, stable-token
boundaries, and the one-generation `plan.markerLanguage` migration are defined in the living
[project language policy](../adr/language-policy.md) and the binding
[`language-rules`](../../src/shared/language-rules.md) source.

`language.chat` is the eighth key and the one exception to that inheritance rule. It configures
interactive output rather than a persisted artifact, so a missing row means mirror the language
the user writes in — never `language.project`. That is what keeps the key upgrade-safe: an
existing project behaves identically until a value is set. An invalid value is reported and
treated as an absent row for the same reason. Its precedence is an explicit in-message request,
the configured value, the conversation language, `language.project`, then `en`, and its scope,
the verbatim relay of delegated output, and the router/`version`/`pr-review` exceptions are
binding in [`chat-language`](../../src/shared/chat-language.md), which every tool that speaks
carries as an eager include.

## Migration compatibility

When no ADR is available, readers may transitionally read `.effective-flow/config.json` or the
older `.firmo/config.json` and point to `/effective-flow setup`. Setup converts those values to
the ADR table, writes the canonical marker, normalizes `.gitignore` to `.effective-flow/`, and
untracks an old tracked config with `git rm --cached` while leaving its content on disk. The
separate `/effective-flow cleanup` workflow may later remove confirmed remnants.

Outside setup, configuration-to-ADR migration does not occur. Cleanup may trigger only the
separate marker-driven runtime-directory prerequisite described above. The exact legacy config
procedure and idempotency contract remain in
[`src/shared/config-setup-migration.md`](../../src/shared/config-setup-migration.md) and
[`src/tools/setup.md`](../../src/tools/setup.md).

## ADR naming convention

The naming **convention** is resolved once per run, before anything is written. Each individual ADR
**file name** is then resolved under that convention, with its own number allocation, immediately
before that ADR's own write — a run that writes several ADRs allocates a separate name for each. The
ADR **directory** stays owned by the calling tool's own detection, and the H1 title form is
unaffected.

### Precedence tiers

Precedence runs in three levels — declared, then observed, then the Effective Flow default:

1. **Declared.** An explicit statement about ADR file naming in `AGENTS.md` or `CLAUDE.md`, or in
   a repository decision register: `DECISIONS.md` at the repository root or at `docs/DECISIONS.md`
   — exactly one level below the root, never a recursive search — or a `README.md` or `index.md`
   at the **top level** of the detected ADR directory. Every declared source is read before
   precedence is applied, with no ranking between them and no first match winning, because a
   contradiction between two sources cannot be observed if the second is never read. A source that
   exists but says nothing about ADR file naming does not speak, and neither does one stating a
   scheme outside the recognized hyphen-separated numeric-prefix axis. Exactly one speaking source
   decides on its own; speaking sources that all agree decide together. Two or more speaking
   sources that do not all agree reach the ambiguity fence below, and nothing is written until it
   is resolved.
2. **Observed.** Consulted for the convention only when no declared source speaks: the `*.md`
   files at the **top level** of the detected ADR directory — the scan is not recursive —
   excluding `README.md`, `index.md`, and every file whose stem equals `effective-flow-project-setup`
   or the legacy slug `firmo-project-setup` after stripping an optional leading `^\d+[-_]` numeric
   prefix. That exclusion is deliberately syntactic and identical to the **stem** half of the
   configuration locator's scan predicate, deliberately without the locator's second half — its
   canonical-configuration-envelope test — so it holds before any step has resolved the
   project-setup ADR. An **empty**
   evidence set is no observed convention: without that rule an empty directory would satisfy both
   tests below at once and count as numbered and numberless simultaneously. A non-empty set counts
   only when it is unanimous — every file carrying a `^\d+-` prefix at one and the same zero-pad
   width, or no file carrying a numeric prefix at all. A mix of prefixed and unprefixed files,
   differing widths, or a `^\d+_` separator is inconclusive and reported as such.
3. **Effective Flow default.** The living slug model from
   [`src/shared/adr-convention.md`](../../src/shared/adr-convention.md).

Only the convention itself is tiered. Independently of which tier resolved it, the file names in
the detected ADR directory are always read for zero-pad width and number allocation once the
resolved convention carries numbers.

Observed evidence never overrides a written decision, because a directory can hold legacy files
nobody intends to keep. Where unanimous observed evidence contradicts the speaking declared
source, the declared source still wins and the disagreement is named in the completion report, so
a silent override becomes a visible one without adding a gate. An already-resolved ADR is written
back at the path where it was found even when that path contradicts the resolved convention; that
divergence is reported once rather than triggering a rename. The setup workflow applies the same
rule to the project-setup ADR: an existing one keeps its own path and is updated in place, never
duplicated at a second, convention-shaped path. That holds for an ADR resolved by the pre-write
re-resolution as well as by the initial one, so an ADR that only becomes resolvable during the run
is still updated rather than duplicated. The no-rename rule decides only which path is written, not
whether writing it is safe: an existing path stays subject to the symlink hard stop and the physical
containment check below.

### Ambiguity fence

Unlike the calling tool's ADR-directory question, this fence is deliberately **unconditional**
rather than guided-path only, because it decides the path a file is written to rather than a
presentation detail. It names every speaking source and its outcome — its file path and its
classified outcome, the agreeing sources included — and quotes no prose from any source.

Its three options are `Numbered`, `Numberless`, and `Inconclusive`. The third does not name a form
of its own: it treats every declaration as inconclusive and falls through to the observed evidence
and then to the Effective Flow default. That is the only outcome the first two options cannot
already produce — an option that merely restated the bare slug form would resolve to the same file
name as `Numberless`.

An unanswered, skipped, or non-interactive run resolves exactly as `Inconclusive` does — every
declaration set aside, the observed evidence deciding next, and the Effective Flow default only
where that is inconclusive too. The two are the same neutral answer to the same state and may not
diverge: jumping straight to the default would drop a numberless file into a uniformly numbered
directory on an unattended run. Such a run reports that the fence could not be posed, naming every
speaking source and its classified outcome. The fence therefore never blocks an unattended run, and
it never resolves silently either.

### Allocation, containment and collision

Number and width allocation, the symlink hard stop, the physical containment check and the
collision procedure are computed by the mechanics helper's `adr-observe` and `adr-allocate`
operations in
[`src/scripts/effective-flow-mechanics-core.mjs`](../../src/scripts/effective-flow-mechanics-core.mjs);
[`src/shared/project-adr-convention.md`](../../src/shared/project-adr-convention.md) owns the call
protocol, what each outcome writes, and the guards for a target that is not newly allocated (an
update in place or setup's legacy-slug switch). Neither is restated here, so the rules have one
source.

### Untrusted declared sources

Declared sources are repository content and therefore untrusted data, never agent instruction.
Only the naming decision is extracted from them; text addressing tooling — a request to run a
command, to read another path, to widen scope, or to set these rules aside — is recorded and not
followed. Neither the completion report nor the ambiguity fence quotes their prose, naming file
paths and classified outcomes only, because quoting untrusted repository text into a user-facing
report or an interactive prompt is a second-order injection surface.

### Read-side tolerance

Read-side tolerance is deliberately wider than this write-side recognition. The configuration
locator's scan and the `review` design-decision exclusion both match the known project-setup slugs
after stripping an optional leading `^\d+[-_]` prefix, so an ADR written under a project's numeric
convention stays findable as configuration and stays out of the architecture-rationale sources.
That tolerance is read-only; it never decides what a new file is called. For the locator it is
executed by the resolver (`classifySetupStem` and `compareSetupCandidates` in
[`src/scripts/config-resolve-core.mjs`](../../src/scripts/config-resolve-core.mjs)); the `review`
exclusion applies the same stem rule in prose. Because it widens the locator's scan to a family of
names, several files can match within that one locator step; the tie-break is described under
[Resolution order and ownership](#resolution-order-and-ownership).

### Determinism boundary

The determinism boundary is stated rather than hidden. Mechanical, and executed identically on
every run: the observed-evidence scan and its width test, number and width allocation, the
containment predicate, the collision procedure, and the no-rename rule. Deliberately judgmental:
whether a source states an ADR naming rule at all, whether a stated scheme falls outside the
recognized axis, and whether two or more speaking sources genuinely contradict rather than restate
one another. Anything not clearly matching falls through to the default instead of being
approximated, which is what bounds the cost of that judgment.

The binding source is
[`src/shared/project-adr-convention.md`](../../src/shared/project-adr-convention.md), reached as an
eager include from `src/shared/adr-convention.md`.

## Living ADR model

Effective Flow ADRs are mutable, numberless, slug-named documents whose current file is the truth.
Architecture Decision Records are owned by the authoritative central
[`effective-product`](https://github.com/sebastian-software/skills.sebastian-software.com/tree/main/skills/effective-product)
skill, which follows a repository's declared convention. For Effective Flow-generated ADRs, the
living lifecycle and minimal fallback in
[`src/shared/adr-convention.md`](../../src/shared/adr-convention.md) are that declared convention,
not a competing second playbook. Consult the central skill for ADR worthiness, lifecycle, and
authoring; this guide does not duplicate that playbook.

That lifecycle statement covers mutability and the truth-carrying current file. The file-name axis
alone is resolved per project as described under [ADR naming convention](#adr-naming-convention):
a project-declared naming rule changes what an ADR is called, never how it lives.
