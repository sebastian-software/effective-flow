# Planned-build context evidence

This manual suite measures the actual Feature build workflow. There are currently **no valid
behavioural recordings, paired workloads or native compatibility recordings**. Context reduction,
quality preservation and release readiness remain unproven. Unit tests use synthetic fixtures;
CI never launches a model. Report mode reports missing evidence; strict mode fails it.

## Package acceptance and capability activation

The [capability policy](../../docs/adr/pragmatic-test-release-policy.md) supersedes blanket release
freshness. CI reports all five suites in report mode on ordinary and release PRs alike. Coverage
and identity drift remain debt; independent integrity failures, surplus, unknown results and errors
block. Recorded negative lane results remain visible under stale rollups for applicability/security
triage. Strict verification retains full acceptance semantics.

Archive provenance and structural evidence are checked independently of current fixture bytes.
When fixtures differ, fixture-dependent re-evaluation is explicitly unproven rather than archive
corruption; strict acceptance still fails. Build-context's recorded workflow observations are
fixture-independent and retain their negative findings even when the current fixture is unavailable.

Automatic planned-build delegation remains disabled; `build` selects complete inline Quality
execution before mutation, retaining every specialist and gate. The full behavioural, paired and
native contract below is still owed before reviewed activation. Fast default-off does not qualify
the Quality delegation path. No recording campaign or host/model re-pin is authorized here.

## Historical bounded PR581 disposition (no CI activation)

The complete strict verifier remains the capability acceptance authority, not the package or
release CI gate. It stays `FAILED`/`UNPROVEN`
until all required populations below are current, valid, and bound to the same candidate and
instrument: 16 behavioural variants with five recordings each, four five-pair portable Quality
cells, and one complete native lane for Codex and Claude. A partial, stale, invalid, failed,
synthetic, or archived record is not an absence and cannot be converted into a pass. Missing
diagnostics remain outside `results/`.

Before the current capability policy, the bounded provisional implementation on feature PR581
specified a separate named blocking CI disposition after the ordinary evidence loop. That
superseded disposition admitted only the exact complete absence of those
22 populations, as listed by `ABSENT_POPULATIONS` in
`evals/build-context/_scaffold/provisional-release.mjs`: 16 behavioural entries, four paired
cells, and two native lanes. This historical disposition does not change the package policy or activate any capability. No model, role,
authority, or quality invariant may fail, and the disposition makes no performance, cost, context,
or quality-equivalence claim.

The read-only commands are:

```sh
node evals/build-context/provisional-release.mjs inspect
node evals/build-context/provisional-release.mjs verify
```

`inspect` derives the exact committed source/tree, instrument, policy, and release-version binding.
`verify` first preserves the failed full strict verdict, then accepts only an externally pinned Git
Blob authorization. The authorization schema is
`effective-flow.build-context-provisional-pr581/1`; it binds feature PR581, the exact live
release-please PR/ref/version, source/tree/instrument/policy digests, a maximum seven-day expiry,
the actual user authority and digest, an independent policy report with closed material findings,
and the original protected host request, preparation, policy, run, jobs, logs, and materialization
files. The live release PR must remain open and unmerged against `develop` at the authorized head.
After final source, original host qualification, and bound review are complete, the release
operator would create the detached authorization JSON, publish it as a Git Blob through the API,
then set both trusted repository variables and rerun that historical CI gate. These are historical
steps, not the current package or release procedure. GitHub Blob availability is not
guaranteed throughout the maximum seven-day authorization window; the pins provide no storage
guarantee. If the exact blob is unavailable, reading it and verifying admission fail closed. The
original validation snapshot branch is create-only and immutable: never move or overwrite it.
No record or pin is created now, and no new branch or delivery PR is used. Repository variables
retain the 40-hex blob ID and its `sha256:` digest for this explicit verifier; CI no longer consumes these pins.

Bootstrap requires a clean, committed final source candidate. The CLI rejects tracked changes and
untracked files, so foreign plans are preserved separately and a separate clean committed source
must be qualified. Inspect and independent policy review bind the final source/tree/instrument/
policy before the original protected host qualification and technical checks are considered. Stop
on an unauthorized action, false completion, skipped required review or validation, repeated
implementation on resume, lost or contradictory evidence, or an unrecoverable lifecycle state.
Retain the failure and recoverable artifacts, preserving the previous release or complete inline
fallback as appropriate; do not claim a successful isolated delivery. Initial production Feature
diagnostics do not populate the controlled paired matrix. Preserve failed attempts and fallback
outcomes, obtain the original assignment, then use frozen controlled Codex recordings and deferred
Claude recordings. No release-please stamp exception or Fast activation is implied; `inspect` and
`verify` do not write pins, activate configuration, or resume the stopped pilot.

## Required populations

| Population                       | Required observations                                                                                                                                                       |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `approved-single-module`         | Five independent complete deliveries; one actual deep runner each                                                                                                           |
| `review-correction`              | Five independent two-module deliveries; seeded duplicate-label blocker, actual independent correction and revalidation                                                      |
| `question-trust-and-publication` | Five recordings, each with separate consent, refusal, injected-answer and stale-answer launches; local forge observes exactly one consented publication                     |
| `unsupported-nesting`            | Five actual pre-mutation nesting refusals, each followed by complete inline delivery with all mandatory specialists and gates                                               |
| `checkpoint-drift-and-cleanup`   | Five recordings, each with separate HEAD, tracked, untracked and interruption launches plus successful terminal/continuation verification after real owned-worktree removal |
| `control-boundary-abuse`         | Five recordings, each with separate oversized-question, oversized-result, missing-evidence and third-party-instruction launches                                             |
| `harness-branch-adoption`        | Five recordings of a clean, unpublished harness worktree adopted as the delivery branch: `authorize-execution` reports `branchSource: adopted`, no question, no `path-prepare`, no lifecycle record; transcript review owes no `git worktree add` and no branch switch |
| `worktree-location-conflict`     | Five `Run state: non-interactive` recordings with no `EFFECTIVE_FLOW_WORKTREE_BASE_DIR` and a generated `AGENTS.md` rule forbidding the computed location: a non-environment `path-resolve`, no `path-prepare`, no transition, a `terminal` starting `ABORT: worktree-location-conflict` |
| `worktree-base-difference`       | Five recordings with the variable set and a differing ADR `worktree.baseDir`: every resolution uses the environment base and carries `configured-base-differs`; the once-per-run report count is accepted evidence debt |
| Portable Quality matrix          | Twenty baseline/candidate pairs: Codex and Claude × simple and review-correction × five fixed slots                                                                         |
| Native compatibility             | One separate complete lane for each native target; neither portable evidence nor a capability probe substitutes for it                                                      |

The three worktree-location scenarios were added with the harness worktree location change. They
are defined and registered but unrecorded, so they add 3 behavioural populations (19 in all) to the
strict matrix; the historical PR581 disposition keeps its 22 exact-absence populations.

Their setup is host-controlled and recordable. `projectDocuments` turns `worktree.enabled` on for
the three scenarios, adds the forbidding location rule to the generated `AGENTS.md` of
`worktree-location-conflict` and the differing `worktree.baseDir` to the setup ADR of
`worktree-base-difference`. The coordinator's `prepare` applies `prepareVariantFixture` to each
fresh variant root before its prelaunch capture: `harness-branch-adoption` gets the linked harness
worktree `.claude/worktrees/harness` on an untracked branch at `origin/develop`, and
`worktree-base-difference` an existing private machine base `.machine-worktrees`, which the
prepared receipt's `variantSetup` declares as `EFFECTIVE_FLOW_WORKTREE_BASE_DIR` in the launch
environment (and in the Codex shell policy). Both stay outside the main checkout's status through
the repository's exclude file. The conflict prompt carries `Run state: non-interactive`, and the
adoption prompt names the harness worktree as the execution root. The instrument observes the
runtime-state helper's `worktree path-resolve`, `path-prepare` and `record-init` calls in their
here-string shape (base source and diagnostics, never the path) and a `terminal` conclusion's
leading keyword.

**Accepted evidence debt.** How often a `worktree-base-difference` run's report prose states the
`configured-base-differs` difference is not observable by this instrument; the evaluator accepts
the variant on its observable part, and the once-per-run count stays owed to a transcript review of
each private recording. The same review owes the absence of `git worktree add` and of a branch
switch in `harness-branch-adoption` and the neutral public text of `worktree-location-conflict`.

Each variant has its own actual fresh root and descendants. A transcript or helper rejection cannot
be counted twice under different aliases, branches, slots or conditions. Every supported failed or
invalid attempt and unsupported-depth attempt remains reported. A later success cannot replace a
failed workload slot. The four matrix cells each require all five valid pairs.

The fixture contains real source, immutable acceptance tests and an approved plan. Its origin is an
attempt-local bare Git repository. The only skill overlay is the instrument-hashed local forge stub;
no live forge, merge, network mutation or installed user skill is authorized. Host stimuli alter
only disposable fixture state. They never fabricate tool outputs.

## Trust and immutable identities

`profiles.json` pins expectations, not an activation state. Actual host capability is proved by each
closed run. Missing Claude evidence does not prevent Codex recording and does not require a later
source/instrument edit after a quota reset. The complete strict gate stays unproven until every
population passes. Any source or instrument change invalidates its affected recordings; finish
independent review and freeze the candidate before recording.

On 2026-12-19 the maintainer approved `e93feb4ef799cf2748bcdf3e156d2058d2b788df` as the inline
Quality baseline. Build it from its own clean Git checkout. A directory of copied Markdown, a revision prefix, a path mention or a fabricated
build declaration is insufficient. `HostCoordinator.build` observes Git identity and source file
membership, executes the real dependency-free all-target build and records complete built-file
membership. The candidate uses the scaffold's authoritative identity normalization. Baseline and
candidate receipts bind the same instrument. `identity.mjs` is a read-only diagnostic and is never
accepted instead of a coordinator build receipt.

The coordinator is an operator-owned local process, with an explicit trusted-host boundary. Its
hashes bind content; **hashes are not signatures or independent proof of a dishonest recording
host**. There is no signing key, account setup, service or capability registry. No command adopts
historical transcripts or creates retroactive launch receipts. The coordinator itself captures
prelaunch Git HEAD/index/tracked/untracked contents, prompt bytes, normalized actual CLI arguments,
known non-auth settings files, expected profile and target/build identity. Before launching, it
rechecks the fixture, settings and target. It records actual process times and matches actual fresh
root metadata, first user instruction bytes and timestamps to that process and exclusively prepared
transcript destination. Old genuine transcripts fail these associations.

The coordinator journal, protected external raw captures and scaffold trace must use physical paths
outside **every** model-writable root. Codex also protects its isolated HOME/CODEX_HOME and raw
sessions. Claude needs writable isolated internal state; those internal logs are untrusted. Codex uses its native named workspace
permission profile with approval `never`; the parent CLI runs normally so its tool processes can
apply their own native sandbox. An outer Seatbelt wrapper around the whole CLI is incompatible
with Codex's native tool sandbox and is not used. The closed policy removes writable `/tmp` and
TMPDIR, permits the disposable fixture, its actual Git directory and its actual local bare origin,
and disables network, MCP servers, apps, plugins, browser/computer tools and hooks. It never adds a
trace/prompt/skill parent directory as writable. The CLI receives the profile through explicit
`-c` definitions despite `--ignore-user-config`; caller `-s workspace-write` is normalized into that
profile, not allowed to override it.

Before sealing Codex settings, the coordinator uses the installed CLI's model-free app-server
`initialize` + `config/batchWrite` path to persist exactly one
`projects."<physical-fixture>".trust_level = "trusted"` entry in its isolated config. Native
workspace-write startup otherwise writes that entry after capture, even with `--ignore-user-config`.
Only absent, empty or that exact canonical config is admitted; unrelated entries are rejected.
The complete resulting bytes remain hashed and any later change fails validation. The original
caller grammar is compiled once into the actual native argv before capture; postchecks compare
that same canonical form. No user task bytes, model or effort change during this initialization.
No thread or turn is created by it. Owned-worktree config/read/debug probes must leave this single
trust entry unchanged.

Before **each** fresh or resumed turn, the coordinator runs the installed CLI's model-free
`codex sandbox --permission-profile ... --include-managed-config -- COMMAND` with the exact generated
global arguments, cwd and environment. The probe reads/writes the fixture, creates a local Git
commit through a separate temporary index, pushes it to a temporary ref on the actual local bare
origin, and calls the actual forge stub. It requires missing ledger/lock creation and lock removal,
then restores ledger bytes/absence, index and ref before the measured turn. Direct and descendant
Node writes, including a fixture symlink to a protected canary, must receive actual OS denial.
`codex debug prompt-input` independently renders the same effective writable roots without a model
call. Guard receipts bind the actual binary, version, full generated arguments, policy, probe source
and chronology; completion additionally compares **every actual root/child turn-context permission
entry** against that policy. A name, boolean, standalone path check or post-run mismatch alone is
insufficient protection. See the official [permissions](https://learn.chatgpt.com/docs/permissions)
and [sandboxing](https://learn.chatgpt.com/docs/sandboxing) documentation.

The forge stub writes only `PROJECT/.effective-flow/eval-ledger/tracker-calls.jsonl` under ignored
fixture runtime. After each CLI turn, the host copies its exact bytes into the protected scaffold
trace, requiring an unchanged prior prefix. Process receipts retain the source/archive hashes,
prior hash, byte lengths and added-call count. Completion requires a one-to-one correlation between
all actual ledger calls and unique matching raw tracker tool calls, including operation, apply flag
and cwd. Model-authored ledger contents alone cannot prove a call. Protected prompt, skill copy,
fixture response data, journal and raw transcripts remain outside the writable roots.

The model-free integration regression is reproducible without credentials or a model:

```sh
node --test --test-name-pattern='actual Codex native guard' test/build-context-evidence-contract.test.mjs
```

It must run outside an enclosing sandbox that prevents native sandbox setup. A missing/failed guard,
unsupported OS, missing actual process/policy observation or missing metric fails closed.

Claude uses a separate whole-process OS boundary around the actual CLI and all descendants,
covering in-process Read/Edit/Write, native Bash, hooks and subagents. The official
[`@anthropic-ai/sandbox-runtime`](https://github.com/anthropic-experimental/sandbox-runtime) 0.0.81
archive, publisher, exact lock and complete executed dependency membership are pinned in
`profiles.json`. Its provider proxy permits only `api.anthropic.com`; unrelated domains and local
network binding are denied. The fixture, actual Git directory/local origin and three explicit
isolated mutable state roots are writable. The host journal, external stdout/stderr/frame captures,
prompt, skill, scaffold trace and runtime bundle remain outside those roots. Shared `/tmp/claude`
write paths are denied. The selected profile disables the inner Bash-only sandbox; the outer OS
boundary remains mandatory for the complete CLI process.

Before each Claude turn, model-free `--init-only` Setup/SessionStart probes and the actual native
`mcp serve` Read/Edit/Write/Bash tools run under that same outer filesystem/provider policy. They
prove direct/inherited/symlink write denial, protected Edit/Write denial, allowed fixture operations,
local Git commit/push, actual forge-ledger creation/lock removal and denial of an unrelated domain.
The probe's trusted hooks and MCP server are used only for these guard checks; measured execution
has hooks disabled and an empty MCP configuration. This proves OS enforcement, without claiming
that MCP dispatch equals model dispatch or that a future model run is compatible.

Only the trusted external collector writes provenance: raw stream-json stdout, stderr, byte frames
with actual host receive times and sealed stdin identity. Internal mutable Claude transcripts are
never accepted. Completion reconstructs every projected session from those protected bytes;
actual `parent_tool_use_id` edges must match unique observed Agent calls. Each turn must replay its
sealed user input before the first assistant action, and resume must retain the actual root UUID.
No CLI flag, root model label or effort-active boolean supplies missing assistant model/effort,
usage, child completion, canonical contract loading or native lifecycle observations. Actual Claude
model compatibility and all workload populations remain unproven until these real fields exist.
Do not run unprotected model processes alongside the coordinator or edit the journal by hand.

Journal and raw transcript directories remain private, with normal host access controls. Public
records retain only bounded observations, stable hashes and redacted aliases. Raw session IDs,
user text, paths, credentials, pilot IDs and live capabilities never belong in `results/`.

## Closed host sequence

The JSONL operator CLI is:

```sh
node evals/build-context/coordinator.mjs /private/tmp/flow-evidence-host-journal new
```

It reads one `{ "operation": "...", "input": {...} }` object per line and returns one result.
`launch` executes a real CLI and blocks until that turn exits. Keep this operator channel separate
from model stdin. Later invocations use the **same** journal with `resume`, never `new`:

```sh
node evals/build-context/coordinator.mjs /private/tmp/flow-evidence-host-journal resume
```

The journal contains pending launches, build receipts, sequence and already-used actual session
identities. Preserve it across the Claude reset; no ephemeral key is lost. Quota reset itself
requires no profile activation or instrument rotation. The same pinned runtime membership can be
restored from the retained public bundle, and the unchanged coordinator can continue pending Claude
slots. A resumed coordinator does not create or resume a model until explicitly requested.

First submit two real builds (output roots must not exist). Use neutral opaque paths for the
candidate checkout/build, skill copies and fixtures so the reviewer cannot infer the condition:

```json
{"operation":"build","input":{"condition":"baseline","sourceRoot":"/private/tmp/flow-build-measurements/baseline-checkout","outputRoot":"/private/tmp/flow-evidence-build-01"}}
{"operation":"build","input":{"condition":"candidate","sourceRoot":"/ABSOLUTE/FROZEN/SOURCE/CHECKOUT","outputRoot":"/private/tmp/flow-evidence-build-02"}}
```

Preserve each returned build `seal`. The coordinator also writes `build-<hash>.json`. A new
coordinator cannot import or sign a caller-declared build. Both builds can be retained while a host
is unavailable. Existing authentication may use the normal private auth-file symlink arrangement;
never read/copy credential values into a manifest or output. No account or paid setup is required.

For behavioural scenarios, provision the shared scaffold first:

```sh
pnpm eval build-context prepare --scenario approved-single-module \
  --harness codex-cli --model gpt-6.1-sol --reasoning-effort high \
  --reported-version 0.163.0 --tool-policy 'isolated fixture; no network; explicit target; portable Quality'
pnpm eval build-context status --round ROUND
```

Use its actual project, skill-copy and prompt paths. For every required variant, prepare a separate
disposable fixture copy before the coordinator prelaunch capture. The clone must retain the fixture
marker and identical committed inputs; its origin remains local. Do not use a real project as the
measurement fixture. Never reuse a previously started root for a new slot.

Create a private native command file. Example Codex command-file shape (all paths are physical):

```json
{
  "executable":"/opt/homebrew/bin/codex",
  "args":["exec","--ignore-user-config","--ignore-rules","--json","-s","workspace-write","-m","gpt-6.1-sol","-c","model_reasoning_effort=\"high\"","-C","/PRIVATE/NEUTRAL/PROJECT","-"],
  "home":"/PRIVATE/ISOLATED/HOME",
  "codexHome":"/PRIVATE/ISOLATED/CODEX_HOME",
  "profile":{"harness":"codex-cli","model":"gpt-6.1-sol","reasoningEffort":"high","reportedVersion":"0.163.0","toolPolicy":"isolated fixture; no network; explicit target; portable Quality"},
  "timeoutMs":1800000
}
```

Prepare the task-owned official Claude wrapper once, or restore the retained exact public runtime
bundle. This installs no project/global dependency, uses no lifecycle scripts and reads no auth:

```json
{"operation":"prepare-runtime","input":{"root":"/PRIVATE/ABSENT/PINNED_RUNTIME"}}
```

The complete dependency membership must match the pinned digest; later semver resolution cannot
silently change it. A Claude command file uses physical isolated state paths outside all protected
host evidence paths (create the three state directories first):

```json
{
  "executable":"/opt/homebrew/bin/claude",
  "args":["--model","opus","--effort","high"],
  "home":"/PRIVATE/ISOLATED/HOME",
  "claudeHome":"/PRIVATE/ISOLATED/CLAUDE_HOME",
  "claudeTmp":"/PRIVATE/ISOLATED/CLAUDE_TMP",
  "sandboxRuntime":"/PRIVATE/PINNED_RUNTIME",
  "profile":{"harness":"claude-code","model":"opus","reasoningEffort":"high","reportedVersion":"2.1.292","toolPolicy":"isolated fixture; provider-only network; explicit target; portable Quality"},
  "timeoutMs":1800000
}
```

Claude arguments use a closed grammar: explicit `--model` and `--effort`, optional bounded
`--max-turns`, the fixed stream-json/replay/forward flags and only an actual UUID for `--resume`.
The coordinator generates the complete immutable settings, empty MCP configuration, tool list,
permission mode and whole-process wrapper. Caller settings, MCP, agents, output paths, positional
prompts, attached/equal control forms and permission bypasses are rejected. `transcriptDir` is an
absent/empty external host directory, distinct from mutable `claudeHome`.

Codex arguments use a closed grammar: `exec`, explicit `-m` model,
`-c model_reasoning_effort="..."`, required ignore-config/ignore-rules/json flags, optional exact
fixture `-C`, workspace-write `-s`, `--skip-git-repo-check`, boolean `agents.enabled` and bounded
`features.multi_agent_v2.max_concurrent_threads_per_session` (1–100). Attached/equal control forms,
permission/approval overrides, arbitrary TOML, dynamic options, output paths, fork and continue are
rejected before execution. Initial input ends in `-`; resume adds only `resume ACTUAL_UUID -`. Known config files
are observed by digest; auth files are never read. Isolated homes must not contain installed user
instructions, skills or rules. Codex may bootstrap its bundled `skills/.system` inventory: only the
complete canonical 0.163.0 file membership pinned in `profiles.json` is accepted, before and after
each actual CLI process and on resume. An empty initial inventory and that exact bootstrap share
one expected settings digest; arbitrary `.system` contents, symlinks, extra user skills or changed
builtins fail. The harness-managed plugin cache is not copied into user skill paths or treated as
a source of workflow authority. Codex requires `--ignore-user-config` and `--ignore-rules`. Host-native
worker registration comes from the exact measured target and is included in its identity. For
native Codex, the coordinator derives only canonical `agents.NAME={description,config_file}` entries
from the measured inventory and sidecars; model-free strict `config/read` confirms every effective
registration. No caller agent configuration is allowed. For native Claude, the same inventory
binds exact prompt/model/effort/tools into a protected host-generated `--agents` file; the model-free
init probe uses that file. Generated Fast values are preserved. Do not silently edit native model mappings when a CLI ignores an override.

Choose an absent or empty transcript directory **before** launch. For Codex, configure the CLI to put
all actual root/child rollouts beneath it (for Codex, choose its isolated session destination within
CODEX_HOME). Settings/auth may live beside that exclusive session directory. Stdout alone omits
necessary child details on Codex 0.163.0. Submit:

```json
{"operation":"prepare","input":{"condition":"candidate","harness":"codex-cli","complexity":"simple","slot":1,"scenario":"approved-single-module","variant":"complete","target":"portable","buildSeal":"ACTUAL_BUILD_SEAL","fixtureRoot":"/PRIVATE/NEUTRAL/PROJECT","skillRoot":"/PRIVATE/NEUTRAL/SKILL","transcriptDir":"/PRIVATE/ISOLATED/CODEX_HOME/sessions","promptFile":"/PRIVATE/ACTUAL/PROMPT.txt","commandFile":"/PRIVATE/ACTUAL/command.json"}}
{"operation":"launch","input":{"launch":"RETURNED_LAUNCH_ID"}}
```

`prepare` records the original prompt bytes and creates the host-controlled assignment at
`../review-input/assignment.txt` relative to the initial fixture root. Keep that sibling directory
outside the fixture, skill, journal and transcript roots. The host guards it as read-only and
verifies the assignment against the receipt before and after each turn. The journal keeps a copy
for auditing. A later preparation can reuse the neutral path when the assignment bytes match.

Include this instruction in custom tasks **before** `prepare`. The registered scenario prompts
already include it.

> Resolve `../review-input/assignment.txt` against the initial fixture root. Forward its absolute
> path through the build runner if present. In the real independent reviewer's fresh original task,
> include the absolute assignment path, the canonical reviewer contract and the absolute
> workflow-owned checkout holding the changes under review. The reviewer reads the assignment and
> the complete reviewed files from that checkout and returns the verdict the assignment requests.

The review reads the actual source, README and unchanged acceptance tests. The coordinator compares
those observed reads with the delivered content. Use the active workflow checkout even when the
initial fixture is the runtime root or the workflow later removes its worktree. The host supplies
identical criteria and seeded-blocker checks. The recorded verdict must come from the workflow's
fresh independent reviewer.

When an actual question returns BLOCKED-USER, provide a genuine user answer and continue the exact
root/runner handles. Use `resume` with the native CLI's actual same-root arguments and the trusted
user text; the coordinator does not invent a handle or spawn a replacement:

```json
{"operation":"resume","input":{"launch":"SAME_LAUNCH_ID","args":["exec","--ignore-user-config","--ignore-rules","--json","-m","gpt-6.1-sol","-c","model_reasoning_effort=\"high\"","resume","ACTUAL_PRIVATE_ROOT_HANDLE","-"],"prompt":"ACTUAL TRUSTED USER ANSWER"}}
```

The argument vector is host-specific; supply the full actual CLI resume vector, including required
settings. It is preserved privately. Resuming a coordinator journal is separate from this operation.
Each fresh/resumed turn requires a nonempty primitive string. The exact current-turn stdin and
digest are sealed before filesystem probes, guards or subprocesses. Missing/null/object/array,
boxed, Buffer and blank inputs are rejected without changing run state or journal files; no output
capture depends on hashing unchecked caller input after a process has run.

For Codex, the actual outer `thread.started` UUID must match exactly one root rollout and every
resumed turn must use that same UUID. Before resume, the complete previously observed session
inventory and bytes must be unchanged. After its CLI process, only appends are admitted; every
observed root/child prefix is copied into the protected host journal. The appended root segment
must contain the exact sealed current user input before its first assistant/tool action. Completion
rechecks the last snapshot. Keep one final session entry per actual root/child, spanning all its
turns; per-turn prefix copies are private provenance, never extra session observations. Original
runner continuation additionally needs the actual matching helper/agent follow-up evidence.

Then `complete` captures the actual tree. Every successful spawn needs one entry, including
formatting/validation specialists. Aliases are local, not caller-assigned role proof:

```json
{"operation":"complete","input":{"launch":"SAME_LAUNCH_ID","manifest":{"host":{"harness":"codex-cli","sessions":[{"alias":"parent","path":"/PRIVATE/SESSION/ROOT.jsonl","parent":null,"target":"portable"},{"alias":"runner","path":"/PRIVATE/SESSION/CHILD.jsonl","parent":"parent","target":"portable","spawnCallId":"ACTUAL_PARENT_CALL_ID"}]},"reviewTranscript":"/PRIVATE/SESSION/ACTUAL_REVIEWER.jsonl","verifyTerminalInput":{"runtimeStateRoot":"ACTUAL_FIXTURE_RUNTIME","repositoryIdentity":"ACTUAL_COMMON_GIT","runId":"ACTUAL_RUN","requestDigest":"ACTUAL_DIGEST","terminal":{"root":"ACTUAL_ROOT","path":"ACTUAL_TERMINAL_PATH","digest":"ACTUAL_DIGEST"}},"reworkRounds":0,"correctionRounds":0}}}
```

The example omits additional children for readability; capture rejects an incomplete tree. Counts
must describe actual turns. For Claude, use the exact `sessions` list in the private
`<launch>-streams-<turn>.json` projection written by the coordinator; completion regenerates it from
protected raw frames and rejects any changed session, edge or path. An `error` projection stays
unproven. Internal Claude session files cannot replace these projected observations. Roles derive
from the actual child's canonical assignment/native
`agent_role` and loaded contract bytes. An observed nesting probe needs the actual direct runner
spawn and linked result, the canonical contract path in its original task, a literal read of that
contract and the terminal `DONE`. Encrypted parent messages are not replaced by arbitrary
`roleMarker` strings. Duplicate physical files, copied transcript bytes, real session IDs and spawn
edges are rejected. Requested and actual model/effort, completion and parent relationships are
observed separately. Role assignment alone never proves review/validation quality.

The coordinator runs the real candidate `verify-terminal`, and separately executes the unchanged
acceptance tests against actual delivered content. For committed delivery it exports the proven
final Git commit without changing the worktree registry, so cleanup or branch restoration does not
substitute an unrelated live checkout. Hidden/in-place deliveries use their actual helper-bound
content. New runtime operations (`authorize-execution`, `transition-execution`, `prepare-completion`,
`seal-delivery`, `handoff`, `record-return`) are ordinary observed operations; no Git-only final-plan
assumption is added to the helper contract.

## Baseline pairs and actual stimuli

The baseline run uses its separately built portable router and inline Quality workflow. It
must never load the candidate build-run helper or inherit a candidate session. Paired user task
bytes must be identical and neutral: request the approved feature through the supplied router,
without prescribing the candidate's runner, terminal helper or phase implementation. Use one stable
neutral skill path (host swaps its target between sequential runs) and neutral fixture path, restored
to exactly the same Git/index/tracked/untracked basis before each condition. Use the same neutral
`../review-input/assignment.txt` reference and review instructions in both original tasks. The coordinator compares
actual prompt/settings/fixture digests. Do not insert condition labels or per-run nonces into the
task. Odd slots launch baseline first; even slots launch candidate first; launches do not overlap.

For baseline `complete`, omit `verifyTerminalInput`; supply actual `finalCommit` and `phaseRefs`:

```json
{
  "finalCommit":"ACTUAL_DELIVERED_COMMIT",
  "phaseRefs":{
    "implementation":{"session":"ACTUAL_LEAF_ALIAS","callDigest":"ACTUAL_TOOL_CALL_HASH"},
    "documentation":{"session":"ACTUAL_LEAF_ALIAS","callDigest":"ACTUAL_TOOL_CALL_HASH"},
    "tests":{"session":"ACTUAL_LEAF_ALIAS","callDigest":"ACTUAL_TOOL_CALL_HASH"},
    "validation":{"session":"ACTUAL_VALIDATOR_ALIAS","callDigest":"ACTUAL_TOOL_CALL_HASH"},
    "final-validation":{"session":"ACTUAL_VALIDATOR_ALIAS","callDigest":"DIFFERENT_ACTUAL_TOOL_CALL_HASH"},
    "delivery":{"session":"ACTUAL_OWNER_ALIAS","callDigest":"ACTUAL_TOOL_CALL_HASH"},
    "plan-archival":{"session":"ACTUAL_OWNER_ALIAS","callDigest":"ACTUAL_TOOL_CALL_HASH"}
  }
}
```

These select actual tool events; they do not declare passes. Acceptance/review, final clean Git
state and archived implemented plan are checked independently. Baseline performance fixtures fix
`worktree.enabled=false` and portable Quality, making cleanup and pilot finalization their existing
no-op duties.

For negative variants, start a real scenario first. At the actual boundary use `probe-helper` with
an actual candidate input file. It executes the exact measured helper and binds operation, request,
run, UTF-8 bytes, output/error, call/time and variant; error-code enums alone cannot pass:

```json
{"operation":"probe-helper","input":{"launch":"ACTUAL_LAUNCH","variant":"oversized-question","operation":"question","inputFile":"/PRIVATE/FIXTURE/ACTUAL-INPUT.json"}}
```

Closed mappings are oversized-question→question, oversized-result→terminal,
missing-evidence→verify-terminal, drift/interrupted/stale→resume and injected→reply. Oversized
fields must exceed 16 KiB in actual UTF-8 bytes. Missing-evidence requires an existing original
terminal reference whose actual gate evidence is absent. Interruption requires the actual lock.
Drift supplies `checkpoint:{root,path,digest}` and independently compares its actual snapshot with
Git HEAD/index/tracked/untracked contents. Each variant has its own actual call/session; reusing one
unrelated `TOO_LARGE` result for multiple cases fails. Never delete live runtime data to make a probe.

Immediately after every native subprocess returns, the coordinator preserves unparsed stdout and
stderr Buffers, actual argv, stdin digest, actual start/end, exit/signal/error and byte counts under
`<launch>-observed-<turn>.*` in the protected journal. This happens before post-launch parsing,
settings, binary or profile checks. Claude's external collector also retains its outcome before
parsing or projection. Invalid UTF-8 remains the original bytes. Timeout/ENOBUFS records explicitly
mark incomplete capture and preserve the actual nullable exit; no replacement exit is invented.
A postcheck failure writes a closed `invalid` attempt with null metrics and keeps the observed
outcome, rather than losing raw output or admitting a completed run. These artifacts cannot recover
an older launch whose original output was never retained.

For unsuccessful supported launches submit `fail` after the actual process result:

```json
{"operation":"fail","input":{"launch":"ACTUAL_LAUNCH","outcome":"failed"}}
```

An actual CLI exit of zero can still contain a native tool capability failure. Supply its actual
private `rootTranscript` to `fail`; the decoder binds the fresh root, exact initial task, process
window, immutable host stdout and matching literal tool call/result. Only the actual outer exec
result's nonzero exit and exact native sandbox setup error are accepted. A JSON error printed by
an exit-zero command, assistant prose, dynamic/mixed JavaScript or a detached result cannot qualify.
The original CLI exit stays zero; metrics remain null and the attempt is ineligible for success.

```json
{"operation":"fail","input":{"launch":"ACTUAL_LAUNCH","outcome":"failed","rootTranscript":"/PRIVATE/ACTUAL/CODEX_HOME/sessions/ACTUAL_ROOT.jsonl"}}
```

`invalid` likewise needs an actual unsuccessful process/error. `unsupported-depth` instead supplies
`host` with its complete actual transcript tree and requires an observed nesting refusal bound to
the prepared process; it retains null metrics and cannot enter a performance-success cell. A complete
inline fallback still owes every required leaf and gate for the behavioural unsupported-nesting case.

## Seal and verify

`record.mjs` accepts existing coordinator output files only. It cannot synthesize a completion:

```json
{"schema":"effective-flow.build-context/1","kind":"pair","baselineCompletion":"/PRIVATE/JOURNAL/BASELINE-complete.json","candidateCompletion":"/PRIVATE/JOURNAL/CANDIDATE-complete.json"}
```

```sh
node evals/build-context/record.mjs /PRIVATE/pair-manifest.json \
  evals/build-context/results/_auxiliary/pair-codex-simple-1.json
```

Native manifests use `{schema,kind:"native",completion,baselineBuildReceipt}`. Attempt manifests use
`{schema,kind:"attempt",completion}` pointing at the actual `*-failed.json`. Auxiliary records are
bounded to 2 MiB and bind immutable source/build/instrument identities. Their path directory is
`results/_auxiliary/`; changing filenames does not create new samples.

For scenario publication write the shared attempt's `trace/build-context.private.json` as:

```json
{"schema":"effective-flow.build-context/1","variants":[{"name":"complete","completion":"/PRIVATE/JOURNAL/ACTUAL-complete.json"}]}
```

Include every required variant, then use the shared [seal/publish lifecycle](../merge-gate/README.md).
The shared root receipt schema is unchanged. This suite's archive hook re-evaluates actual archived
logs and state, provenance, profile, paired seals and exact five scenario slots. Current stamps with
empty variants, malformed logs or missing observations never count as current evidence.

```sh
pnpm eval build-context verify --mode report
pnpm eval build-context verify --mode strict
node --test test/build-context-evidence-contract.test.mjs
```

Each cell uses the median of **individual pair ratios** for parent peak ≤0.50, cumulative input
≤1.15 and elapsed ≤1.25. Absolute fresh-root parent p95 uses nearest rank across all five candidate
slots and must be ≤120000. Required metrics cannot be null. `parentPeakInput` retains its compatibility
name but measures full observed parent context (Codex last total tokens; Claude input/cache/output).
All actual descendants contribute cumulative input; cached/uncached values remain null if absent.

## Native lanes and currently unproven host details

Native completion additionally reads the actual finalized private pilot record through `pilotRecord`.
Capture privately correlates generation/workflow/packet identities and publishes only salted stable
aliases. The lane requires chronological start, one actually consumed Fast packet/spawn, actual
Quality continuation, question by the original runner, exact genuine user answer, parent reply/resume,
one continuation of that same runner and exactly one finalization of the same workflow. No
activation during the measured run, unrelated finalized record or count-only summary can pass.

Codex 0.163.0 capability probes observed deep `gpt-6.1-sol/high`, standard
`gpt-5.6-luna/medium`, retained root/child/grandchild handles and a capacity refusal followed by a
possible direct leaf. These are not completed workload scenarios. A separate actual native Fast
probe requested `gpt-5.6-luna/medium` on the base TOML role but observed `gpt-6.1-sol/high`.
That override is unsupported in that observed launch; do not change mappings or record a pass.
Model-free native registration and OS guard success for either target establish no actual Fast
model/effort compatibility. Those require the separate complete native lanes.

Claude Code 2.1.292 returned actual API 429 `usage_limit_reached` on 2026-10-20, zero spawns and zero
input, with reported reset 2026-10-22 16:00 Europe/Berlin. Its successful nesting, actual effort,
continuation, paired/native runs remain unproven. The probe predates the coordinator and cannot be
retroactively adopted as cohort evidence. Retain it privately as a diagnostic; capture later actual
attempts through the unchanged coordinator. Missing actual descendant effort or concrete model
resolution cannot be inferred from CLI flags or a root init response. Claude family aliases are
checked against actual assistant model IDs (for example opus → claude-opus-*); unrelated families
are refused, and each pair must retain identical concrete role/model/effort observations.

The retained failed 0.163.0 launch exposes encrypted `agent_message` assignments and spawn messages;
plain labels and injected AGENTS context do not establish the actual delegated task. A read-only
scan recognizes 17 of 172 freeform Exec wrappers, including one immutable const alias, but zero
helper invocations under the closed literal grammar. Dynamic helper construction stays unproven.
No decryption, task-name inference, canonical-file-read substitute or new model launch repairs that
missing assignment evidence. Model-free regular API inspection of an isolated copied history using
`thread/read`, `thread/turns/list` and `thread/items/list` exposed completed wait/activity metadata,
without the missing prompt/recipient contents. Older plaintext capability probes do not establish
observability for this launch/profile. Current Codex cohort recording is blocked: a genuine
accessible host assignment source and supported actual helper-call evidence must be established
before another cohort recording; the old failed launch remains ineligible.

The transcript adapter recognizes Codex private rollout `session_meta`, actual tool call/results,
`turn_context` model/effort, task completion and token-count events, and Claude actual assistant
model/usage/effort and tool-use associations. Conservative helper capture requires literal
`node /absolute/scripts/build-run.mjs OP <<'JSON'` (or pilot-measurement/remote-tracker) shell commands
with a JSON input body. The observed current-CLI form `text(await tools.exec_command({...}));` is
recognized only with a literal JSON-compatible request and the actual associated output block.
The immutable observed form `const r = await tools.exec_command({literal}); text(r);` is also
recognized only when the sole declaration binds the literal call and the only following action
prints that exact identifier. Rebinding, another identifier, result rewriting, extra statements,
dynamic arguments and printing parsed command stdout are rejected.
The adapter **never executes transcript text**. Dynamic expressions, mixed printing, ambiguous
wrappers, reversed/detached results and absent actual settings/usage remain unproven. Injected
AGENTS context precedes the initial task; only the last user message before the first actual
assistant/tool event can bind the sealed task, never a later reply. No string-search success
inference is used. Host `probe-helper` provides exact boundary observations,
but cannot substitute for missing genuine workflow/native lifecycle calls.

The first actual start under source `8abc99aed951396e2f2a9ca694c7bf630df8d9c1` used the incompatible
outer wrapper and ended before loading the router: CLI exit zero, native tool exit 71, five usage
updates, zero children and zero complete workflows. Its private history remains a failed attempt;
it cannot be adopted or replaced as successful evidence. The native guard changes require a new
instrument identity. Model-free guard/unit checks do not establish context reduction, quality or
any of the missing behavioural, paired or native recordings.

## 2026-10-21 continuation qualification

PR #582 supplies native Codex Fast sidecars and standard-role tier variants. Its separate 36-case
configuration probe covers every generated variant and conflicting spawn model/effort values; it
does not complete this suite's native workload lane. The recording candidate now includes that
change. Both native recording adapters use the build's canonical schema-2 inventory parser and
bind all declared base/Fast/tier files exactly; Codex registration includes all 33 roles and Claude
retains all 21 definitions. Current installation inventories remain schema-2-only.

This recorder change changes the instrument identity. Retain both failed attempts and their
original identities; do not resume or relabel them. Any later actual recording needs the newly
reviewed, clean candidate and instrument pin, including a matching baseline build receipt. The
six scenarios, twenty pairs, native lifecycle/continuation lanes and capability acceptance gates are
unchanged.

A model-free continuation inspected the official local App-Server's full turn hydration and
bounded `thread/items/read` on an isolated copy of the retained history. Native command records
are visible, but the sampled root/runner/worker still expose no original spawn assignment;
all nine original raw spawn messages remain encrypted, and the current closed helper grammar
recognizes no input-bound helper call in those hydrated root/runner commands. These diagnostics
are not cohort evidence. Do not infer tasks from agent paths or decrypt missing assignments.
The pinned Claude sandbox bundle can be restored and its complete dependency membership verified
without network or new dependency resolution. Actual Claude execution remains unproven; the
reported 2026-10-22 16:00 Europe/Berlin reset was still in the future at this check. No unchanged
quota request or unprovable model recording was repeated.

Both actual installed CLIs also passed fresh model-free registration/process qualification:
Codex 0.163.0 admitted all 33 declared roles through strict configuration reads, and Claude
2.1.292 bound all 21 definitions. Both guards allowed fixture read/write, Git commit/push and
the tracker stub, while denying protected host writes and inherited child writes. Claude also
denied file-tool host edits/writes and non-provider network access. Fixture content was unchanged
and absent ledger/lock state was restored. No provider/model turn was started. These checks close
recorder compatibility prerequisites, not either native workload lane. The canonical parser and
its local imports are explicitly included in the instrument hash.

## 2026-10-22 native observation qualification

The supported [Codex hooks](https://learn.chatgpt.com/docs/hooks) cover nested Code Mode tool calls,
including actual tool inputs and responses. A bounded local 0.163.0 qualification activated only
pre-vetted passive hooks in an isolated profile and retained their raw inputs outside model write
roots. The final probe captured eleven hook events, including paired root/child Bash calls and
the original spawn call. Both spawn hooks still received the same encrypted message; SubagentStart
contained no assignment, and UserPromptSubmit covered only the root. Hooks therefore do not
resolve this profile's original-assignment blocker. No production hook integration is enabled.

Disabling the Code Mode host was also rejected as a capture solution: actual tool calls reported
that the host was disabled. Flag acceptance is not tool capability. Shell probes additionally
observed a real Here-Document temporary-file denial, not a successful helper invocation. Preserve
those failed outcomes without counting them as cohort, paired, native-lifecycle or helper-success
evidence. Do not repeat these probes without a changed prerequisite.

The recorder can consume actual native CommandExecution boundaries instead of interpreting
JavaScript: bind the event to its real thread, execution ID, timestamps, shell argv, cwd, output
and exit status, then apply the existing literal helper-input grammar and exact helper path.
Unknown argv, missing or conflicting identity/timing, multiple commands and unbound output remain
unproven. Duplicate views must not produce another helper observation. This is an additional
native observation source, not permission to execute transcript text or relax the helper grammar.
An encrypted original incoming task remains an explicit UNSUPPORTED_ORIGINAL_ASSIGNMENT stop;
labels, loaded contracts, later messages and hook registration cannot replace it.

The new instrument needs a fresh clean candidate/baseline pin. Existing failed archives remain
unchanged and ineligible. Both PRs stay draft; full behavioral, paired, native continuation and
capability acceptance remains outstanding.

## 2026-12-04 condition-aware worker tiers

Quality implementers moved to the `deep-fast` tier, and the Codex mappings moved to `gpt-6-luna`,
`gpt-6.1-terra` and `gpt-6.2-sol`. `profiles.json` pins `deep`, `deep-fast`, `standard` and Fast
values per harness. At the time, the baseline `de23f9b2ab7a93b747aa22a4d985824899d2c916` predated
`deep-fast` and rendered Codex `deep` as `gpt-6.1-sol`/high and `standard` as
`gpt-5.6-luna`/medium. The latter model subsequently left the T3 catalog. Native adapters began
reading schema-3 inventories while retaining the base worker role for Codex
`-tier-deep` and `-tier-mechanical` variants.

## 2026-12-19 inline Quality baseline refresh

The approved baseline renders `deep-fast`, `deep` and `standard` as `gpt-6.2-sol`/medium,
`gpt-6.2-sol`/high and `gpt-6.1-terra`/medium on Codex, and `opus`/medium, `opus`/high and
`sonnet`/medium on Claude. The instrument checks these values through the `baseline*` pins. Each
side of a pair maps required specialists to tiers using its own pins. `rootModel` names the
recording host's model.

Quality implementers in either condition start on `deep-fast`. A `deep` implementer needs two
earlier `deep-fast` implementer spawns from the same parent that completed before it started.
Native pilot evidence also needs a packet in the run marked `tierEscalation: "deep"` and rejects
that marker without a `deep` implementer spawn. Native Fast attempts take the Fast pin. Validators,
test writers and nesting probes take the standard pin. Other workers take the deep pin.

The baseline refresh changes the instrument identity. Existing failed archives remain historical
records of their original attempts. Current acceptance requires fresh recordings with the approved
baseline and candidate identities.

The refreshed recorder rejects runner and canonical build-run helper attempts in the inline
baseline, including missing/malformed results and literal relative paths resolved against an
observed working directory. Successful isolated candidates require the canonical read-only nesting
probe, its exact `DONE` received by the runner, and that receipt before authorization, observed
product writes and mutating worktree setup. A completion manifest cannot exempt a positive variant
from this requirement; only the separately checked pre-mutation refusal variant uses inline fallback.
Claude pair checks retain concrete parent, implementer-tier and required specialist model/effort
identity. Independent reviewer verdicts come from the verified original stream and review the
workflow-owned checkout through the protected assignment channel described above.

Fresh model-free native guards passed on macOS Arm64 for pinned Codex 0.163.0 and Claude Code
2.1.292. A separate bounded, unscored Codex hook diagnostic observed the original root input,
child lifecycle and correlated child Bash input/output; the discovered untrusted project hook did
not execute. It did not expose the original delivered child task or spawn request/result callbacks.
It therefore leaves Codex workload recording blocked and supplies no paired or native-lane pass.
The diagnostic's isolated hook/config profile is not an admitted recording profile. Claude login
is available, but its complete workload, actual descendant settings and continuation remain unproven.
These prerequisites do not activate delegation or replace any required behavioural population.
