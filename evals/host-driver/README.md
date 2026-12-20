# Qualified cohort host driver

`evals/host-driver/run-cohorts.py` runs prepared behavioural-eval cohorts through the repository
host runner. It is a model-hosting driver, not a suite evaluator: the suite operator prepares
tasks and owns qualification and sealing; the driver starts each already-qualified slot, records
local process evidence, and stops the cohort on the first unsafe or invalid result.

The driver is scoped to the original 155-slot cohort of 9 merge-gate, 7 iterate, and 15 next-steps
scenarios, each with five independent runs (45/35/75). A successful fixture run establishes local
process evidence only. Use the [release policy](../../docs/adr/pragmatic-test-release-policy.md#recording-scope-and-capability-re-entry)
to determine the scope of a new recording.

The maintenance-only [fixed stages](#private-first-stage-adapter) use the same complete corpus:
five original D3 slots, followed only under a separate exact grant by the
[remaining 150](#private-fixed-remaining-150-adapter). The ordinary full-round CLI is not a
continuation fallback.

## Pinned toolchain and fresh qualification

The [host verifier](../_scaffold/host-qualification.mjs) pins Codex CLI `0.163.0` from the official
[`rust-v0.163.0` release](https://github.com/openai/codex/releases/tag/rust-v0.163.0), including
both archives and their executable members:

| Release asset                                      | Executable member                           | Verifier SHA-256 keys           |
| -------------------------------------------------- | ------------------------------------------- | ------------------------------- |
| `codex-aarch64-apple-darwin.tar.gz`                | `codex-aarch64-apple-darwin`                | `binaryArchive`, `binary`       |
| `codex-code-mode-host-aarch64-apple-darwin.tar.gz` | `codex-code-mode-host-aarch64-apple-darwin` | `companionArchive`, `companion` |

The four source-owned hashes bind static release provenance only. They do not supply a reviewed
operator pin, current model evidence, or a qualified native host. Follow the
[coordinator contract](../merge-gate/README.md#2-launch-fresh-sessions-at-the-host-boundary). For a
current recording the qualification minimum is the four actual probe modes (normal merge-gate,
negative nesting, iterate, and next-steps), run once per recording host and refreshed only when the
verifier's 24-hour window has expired; the automatic verifier call before every launch refuses
probes older than that, with the exact argv, environment, source/root isolation, permissions,
write denials, and operator integrity preserved. Fixtures and archive hashes cannot replace them.
Actual `0.163.0` native command-display compatibility remains unproven until fresh runtime evidence
satisfies the retained strict matcher; an unknown display is refused.

## Inputs and layout

The ordinary full-round driver reads one round config and three prepared manifests from a new
output root. The portable config has these keys:

```json
{
  "frozenRoot": "/absolute/path/to/clean/frozen-source",
  "expectedFrozenHead": "40-lowercase-hex-commit-id",
  "frozenBranch": "release-branch",
  "outputRoot": "/absolute/path/to/new-round-output",
  "qualificationDigest": "qualification-identity",
  "profiles": {
    "merge-gate": {"model": "MODEL", "reasoningEffort": "EFFORT"},
    "iterate": {"model": "MODEL", "reasoningEffort": "EFFORT"},
    "next-steps": {"model": "MODEL", "reasoningEffort": "EFFORT"}
  }
}
```

`frozenBranch` is optional. The frozen source must be a clean Git worktree at
`expectedFrozenHead` with its own canonical `.git` directory; linked sources are rejected. Before
each round and slot, the driver resolves the frozen worktree's Git common directory and rejects
output, profile, and task roots that overlap the source or that common directory. The driver
source, output root, and task attempt roots must remain disjoint. The caller must create a new
output root before copying the config and receiving prepared manifests; the driver creates only
the `outputRoot/cohorts` directory and never reuses an old output root. Prepared manifests belong
under it as `prepared-merge-gate.json`,
`prepared-iterate.json`, and `prepared-next-steps.json`, with exactly 45, 35, and 75 tasks. Each
task must carry the approved suite profile, a fresh attempt root, a rendered prompt and matching
metadata digest, and the same frozen source identity.

The profiles root is persistent runtime state outside the repository and output root. Use one
dedicated root across rounds. It contains fresh per-slot profiles and retained evidence so a
later recovery can distinguish a live group from a stale or unknown profile. Do not place it in
the frozen source, repository Git common directory, or output root.

## CLI

Prepare and run a round on POSIX with explicit external inputs. First create a new output root,
copy the round config there with its new `outputRoot`, and let the already reviewed and pinned
operator prepare each suite:

```sh
mkdir /path/to/new-round-output
CONFIG=/path/to/new-round-output/config.json
OPERATOR=/path/to/reviewed/operator.mjs
node "$OPERATOR" "$CONFIG" prepare merge-gate
node "$OPERATOR" "$CONFIG" prepare iterate
node "$OPERATOR" "$CONFIG" prepare next-steps
```

The operator must be the separately reviewed input named by the trusted pin below. Do not create
a new digest and treat an unreviewed operator as qualified. Then run the prepared round:

```sh
python3 evals/host-driver/run-cohorts.py \
  /path/to/new-round/config.json \
  --profiles-root /path/to/dedicated/host-profiles \
  --operator /path/to/reviewed/operator.mjs \
  --operator-sha256 sha256:PIN_FROM_REVIEWED_RELEASE_REFERENCE \
  --binary /path/to/pinned-host-binary \
  --auth-file /path/to/auth-reference \
  --timeout-seconds 1800
```

The operator pin is a trusted input supplied by the separately reviewed release or reference.
The driver requires the exact lowercase `sha256:<64 hex digits>` pin and checks it before every
slot; do not generate a new pin for an arbitrary operator and treat that as qualification.
`--timeout-seconds` is bounded to `(0, 1800]` and defaults to `1800`.

Recovery is a separate operation and accepts only the profiles root:

```sh
python3 evals/host-driver/run-cohorts.py \
  --profiles-root /path/to/dedicated/host-profiles \
  --recover
```

The auth path is an explicit reference. The driver checks that the file exists and passes the
path to the worker; it never reads, copies, prints, or logs secret contents. The worker creates
the only permitted auth link at `CODEX_HOME/auth.json` inside each fresh profile.

## Launch protocol

The driver validates the frozen source, every prepared task, all pinned inputs, and the prompt
digest before launch. It then invokes the native [`host-run`](../host-run.md) runner for each slot,
with six concurrent slots. The worker performs the existing operator protocol in this order:

1. `qualify` the exact rendered launch and compare the returned qualification digest and profile.
2. Launch the prescribed host command with the task's model, sandbox, project root, and temporary
   directory settings.
3. Record the JSONL stream, last message, process start and termination evidence, and the runner
   cleanup receipt.
4. Require a successful completed turn with no malformed rows, watchdog stop, live group, or
   incomplete cache cleanup.
5. Ask the same operator to `seal` the completed slot. A seal refusal, validity problem, or finding
   stops future launches. Native errors are recorded during host completion; the driver can still
   seal that completed slot, then blocks future launches after sealing when native errors exist.

A qualification refusal writes `qualification-refused-before-launch` with
`actualModelStarted: false`; a slot blocked after an earlier failure writes
`not-launched-after-blocker`. Signals stop new launches and request bounded wrapper shutdown.
The worker publishes the detached supervisor process-group identity as `childPgid`; the wrapper
PID is not that identity.

The round summary is written to `cohorts/summary.json`; the event journal is
`cohorts/host-events.jsonl`. Per-slot evidence includes `task.json`, `worker-job.json`,
`launch.json`, qualification output, `launch-audit.json`, `process-start.json`,
`worker-result.json`, `process-termination.json`, `host-outcome.json`, and seal output where the
slot reached sealing. These files are evidence for the operator's protocol, not a replacement for
the suite's own evaluator.

## Fixture boundary

The hermetic tests import `Driver(..., fixture_tools=True)` and use local Node processes. Fixture
evidence is marked `fixtureOnly: true` and `qualifiedHost: false`. It validates process groups,
watchdogs, cleanup, digest checks, blockers, and source boundaries; it does not qualify a real
host or start a real model. Scheduler fixtures that construct synthetic seals do not establish
seal acceptance. The fixed-stage acceptance fixtures separately invoke the existing `sealAttempt`
and suite evaluators on synthetic artifacts, including the original five and complete 155 union;
that computation remains fixture evidence, not live behavioural acceptance. `fixture_tools` is an
import-only constructor option and is not a CLI switch.

Run the local contract tests from the repository root:

```sh
python3 -B -m unittest discover -s evals/host-driver/tests -p 'test_*.py'
pnpm test
```

The JavaScript test wrapper skips these POSIX process tests on Windows. No model, network call, or
credential read is part of this documentation or test check.

## Private D2 accounting candidate

Before the model heartbeat or Popen, the bridge exclusively creates an immutable
`launch-consumption.json` under the existing launch gate. Its exact job digest comes
from the coordinator's authenticated `--digest` argument. Task, job, launch and
audit prerequisites, the receipt file, and every canonical directory ancestor
through `/` must successfully synchronize before admission. Any write, sync,
identity, or close failure refuses launch; a created receipt is never removed,
replaced, refunded, or reused. This is an OS fsync boundary, not physical-media or
sudden-power-loss qualification.

The coordinator reports `chargedRoots`, `reservedRoots`,
`reservationUnknownRoots`, and `accountingComplete` separately from observed
`started` and proven zero-charge `notLaunched`. A missing start marker after
possible admission means `reservation-unknown`, charge one, and
`actualModelStarted: null`. Readable receipt bytes alone cannot prove the
file/directory sync and close boundary completed. Only a valid receipt-bound
start observation permits the `reserved` projection; this conservatively keeps
successfully persisted but unobserved attempts unknown. Arbitrary worker output
cannot turn it into false or refund consumption. Unknown accounting or closure
blocks acceptance. Existing completion, cleanup, watchdog and sealing checks
remain mandatory. D2 alone supplies no stages, cross-root budget,
resume, retry, grant, provider execution, or B approval.

## Private first-stage adapter

Without `--remaining-150`, `eval_first_stage.py` is the separate fixed first-stage entry. Its
default is read-only static validation: it authenticates an externally pinned full155 corpus certificate
and a separately externally pinned grant, then reports only the selected five
`iterate/duplicated-control-line-aborts` slots in order. It creates no Driver,
process, profile, FIFO or output. Static source and qualification references do
not attest a current clean Git revision, launch qualification or the original
24-hour TTL; those remain execute-time checks of the original coordinator and
operator. No real corpus, grant or execution command is supplied here.

Corpus v1 (`effective-flow-host-first-stage-corpus`) has exactly `schemaVersion`,
`kind`, `source`, `namespace`, `config`, `operator`, `toolchain`, `qualification`,
`driverFiles`, and `suites`. The source is `{root, head, tree}`; the namespace is
`{outputRoot, outputIdentity, profilesRoot, profilesIdentity, cohortsRoot}`, with
owned directory identities `{dev, ino}` and the original `outputRoot/cohorts`.
Every file reference is exactly `{path, sha256}`. The toolchain is `{node, python,
artifacts}`, with the original six config artifact references; qualification is
`{bundle, policy}`. The nine driver files include this adapter. The three suites
are ordered `merge-gate`, `iterate`, `next-steps`; each contains `name`, `registry`,
`suiteConfig`, `prepared`, `roundManifest`, `profile`, `tasks`, `immutableInputs`.
Every task record is `{task, prompt, runMetadata, state, buildIdentity}` and retains
the complete original task, original identity maps and all immutable input bytes.
Registry names come from the pinned names-only SCENARIOS source, never JS import
or evaluation. All registry members × slots 1–5 must match, including the original
pending state of the unselected 150. Corpus bytes are limited to 4 MiB, grants to
16 KiB and corpus reference occurrences to 16,384. Worker jobs remain at 1 MiB.

The closed grant v1 (`effective-flow-host-first-stage-grant`) binds `corpus`,
`config`, `namespace`, fixed `stageId`, fixed `orderedTasks`,
`maximumChargedRoots: 5`, `concurrency: 1`, `allowRetry: false`, `allowResume: false`,
`allowContinuation: false`, and `fullCorpusAcceptance: false`, plus schema/kind.
It authorizes only `iterate-duplicated-control-line-aborts-slots-1-5-v1` and its
five canonical original artifact paths. A relocated identical grant before the
first admission remains bound to that same namespace; it cannot create a second
cohort admission or budget. Changed corpus paths, roots, inode identities, config,
stage ID, ordering or membership refuse. The original exclusive cohort creation
is never repaired, removed or reused, including after failure or interruption.

The optional coordinator `first_stage` context is absent for legacy callers;
present-null or malformed data refuses. Its authenticated worker `firstStage`
object contains only `schemaVersion`, `corpus`, `grant`, `ordinal`. The worker
checks actual pinned helper bytes before loading it and reauthenticates context
before qualification, under the final gate before D2 reservation, and after its
fsync before heartbeat/Popen. No receipt refund or retry follows a refusal.
Original D1 shutdown and D2 durability/accounting remain in force.

Execution submits one future at a time to a single-worker executor. Main-thread
interrupt polling preserves D1 blocking. Any failed seal, finding, native error,
uncertain accounting or incomplete cleanup stops further admission. Earlier
selected slots must retain their genuine original seal and D2 closure; future
selected and unselected slots must remain pending. Original manifest, state,
build identity, prompt and metadata stay immutable throughout legitimate sealing.
The only result is `first-stage-summary.json`: five reconciled outcomes,
`fullCorpusAccepted: false`, `remainingTasks: 150`,
`continuationAuthorized: false`. It never executes the remaining 150.

This is an approved-entry/namespace limit, not an OS-wide or malicious-same-UID
limit, and supplies no hard descendant/request/token/cost cap. Local fixture
results are not native qualification. The exact historical automatic-review
rejection wording remains unknown; a later real execution needs a separately
reviewed concrete request and execution authority.

## Private fixed remaining 150 adapter

`eval_first_stage.py --remaining-150` selects exactly one second stage, `remaining-150-v1`,
after five clean original D3 completions. It retains the same pinned full 155 corpus,
source HEAD/tree, manifests, instrument and build identities, config, operator, executables,
archive provenance, suite profiles, qualification bundle and policy. It attaches only to the
original output/profiles directory identities, cohort and active launch gate. The original five
jobs, seals, receipts and first-stage summary remain immutable; this mode cannot replay,
repair or reseal them. Ordinary full-round and D3 constructors still require exclusive creation
of a new cohort.

The remainder is exactly 45 merge-gate, 30 iterate and 75 next-steps tasks. Derive its order by
reproducing `run_all`'s full 155 `zip_longest` interleave of the complete merge-gate, iterate
and next-steps arrays, flattening while dropping absent entries, removing exactly the five
`iterate/duplicated-control-line-aborts` tuples, then slicing the remaining sequence into 25
consecutive batches of six. Removing those five before interleaving produces a different order
and is refused. At most six roots are active; the complete current batch must pass qualification,
execution, cleanup, sealing and accounting before the next batch is submitted. There is no
arbitrary task subset, configurable concurrency or general stage engine.

### Separate grant and original closures

`--grant` and `--grant-sha256` select the independently pinned remaining-stage grant in this
mode. They do not select or replace D3's unchanged grant; its canonical reference is the new
grant's `firstStageGrant`. The closed remaining grant v1 has exactly `schemaVersion`, `kind`,
`stageId`, `corpus`, `firstStageGrant`, `firstStageSummary`, `closures`, `config`, `namespace`,
`attach`, `orderedTasks`, `maximumChargedRoots`, `maximumCombinedChargedRoots`, `concurrency`,
`batches`, `allowRetry`, `allowResume`, `allowContinuation`, `fullCorpusAcceptance`, `publication`
and `cancellation`. Its kind is `effective-flow-host-remaining-stage-grant`; the fixed limits
are 150 additional charged roots, 155 combined, concurrency six and 25 batches. All five authority
flags are false. The exact ordered tasks include their original canonical artifact directories.
`attach` binds the existing cohort/gate ancestry. `cancellation` is exactly the prospective
`profilesRoot/remaining-stage-cancellation.fifo` path with `exclusive: true` and `closeUnlink: true`.

The pinned `closures` inventory is `{schemaVersion, kind, closures}`, with kind
`effective-flow-host-first-stage-closures` and five ordered `{task, job, files}` entries.
Each original job has its own externally bound digest; the complete file inventory pins its
original artifact and attempt files plus runner profile and cleanup receipts. The adapter checks
the original host receipts, seals and sealed input digests, operator outcomes, termination and
read-only cleanup observations. All five must have proven D2 `reserved` consumption, one charge
and a genuine start. Historical PID metadata grants no signalling authority. A summary alone,
even with apparently clean totals, is insufficient. Fixture labels must remain consistent.

Remaining grants have a separate 128 KiB bound and closure inventories a separate 512 KiB bound;
D3's 16 KiB grant bound, the 4 MiB corpus bound and 1 MiB worker-job bound remain unchanged.
Strict decoding rejects unknown fields, duplicate keys, booleans used as integer limits, unsafe
paths, changed pins, omitted/foreign/replayed members and altered ordering. New self-derived
digests do not create trusted inputs.

### Admission and cancellation lifecycle

Default validation is a static, read-only audit. It checks retained artifacts but creates no
Driver, process, profile, FIFO, admission, journal or summary. It reports
`liveSourceChecked: false` and `liveQualificationChecked: false`. This placeholder example
requires an already independently reviewed corpus and remaining-stage package; it supplies
neither package nor execution authority:

```sh
python3 -B evals/host-driver/eval_first_stage.py --remaining-150 \
  --corpus /absolute/path/to/reviewed-full-155-corpus.json \
  --corpus-sha256 sha256:CORPUS_PIN_FROM_INDEPENDENT_REVIEW \
  --grant /absolute/path/to/reviewed-remaining-150-grant.json \
  --grant-sha256 sha256:REMAINING_GRANT_PIN_FROM_INDEPENDENT_REVIEW
```

Execution additionally requires `--execute`, the exact `--auth-file` reference and applicable
execution authority. `validate_remaining_stage` performs pure initial checks;
`remaining_context_data` authenticates the fixed lifecycle. `admit_remaining_stage` exclusively
creates `cohorts/remaining-stage-admission.json`, synchronizes its bytes and directory ancestors,
closes their descriptors and verifies the binding before `Driver(..., remaining_stage=context)`
may start. An uncertain write, sync or close, interruption, or later Driver/FIFO setup failure
consumes that one-shot admission. It is never deleted, repaired, refunded or reused; competing
coordinators and relocated grant copies contend on the same original admission.

Successful D3 normally removes its own coordinator FIFO while retaining the original gate.
Stage 2 neither requires nor recreates that FIFO. Its Driver exclusively creates the separately
granted fresh FIFO through the existing cancellation primitives, then durably records its
admission, path and device/inode in `cohorts/remaining-stage-cancellation.json` before dispatch.
The pinned record binds the generated FIFO identity; workers also check their opened descriptors.
Normal Stage 2 close unlinks its own FIFO and retains admission and evidence. A missing/replaced
cohort, parent or gate, revoked gate, blocker, unexplained child, prior remaining attempt,
pre-existing cancellation path or changed FIFO identity refuses further work without repair or
fallback.

Each worker's `remainingStage` context contains `schemaVersion`, `corpus`, `grant`, `admission`,
`cancellation`, `ordinal` and `batch`. It is mutually exclusive with `firstStage`; present-null,
malformed, foreign or replayed contexts refuse. Actual helper bytes, source/namespace/profile
pins and stage bindings are rechecked before qualification, under the existing launch gate
before D2 reservation, and after durable reservation before the model heartbeat/Popen. Every
launch retains the original qualification and its original 24-hour expiry, including a final
expiry check after reservation. There is no refresh, replacement qualification or refunded
reservation when slow checks cross that expiry.

Every recheck above, like each first-stage reauthentication, re-reads and re-verifies every pinned
input from the filesystem; nothing is reused across calls, processes or these boundaries. Only
duplicated work inside one call is removed. `pinned()` canonicalizes a reference once, then hashes
that path through the unchecked body of `file_digest()` or reads its JSON with `read_bound_json()`
relative to a no-follow descriptor of that path's parent, so neither repeats the path check. A JSON
pin whose parent directory is searchable but not readable is therefore refused. The public
`file_digest()` and `read_bound_json()` entries keep their own checks. `authenticate()` parses
each task's `state`, `runMetadata` and `buildIdentity` once, and one `remaining_context_data()`
call hands the corpus and original jobs it pinned to its own `authenticate()`, which refuses a
changed corpus reference instead of pinning again. `add_expected()` no longer canonicalizes, so a
noncanonical identity path that no earlier pin refused fails the coverage check with
`immutable identity coverage incomplete`. `canonical()` accepts and rejects what the former
`Path.resolve()` fixed-point check did, except that a symlink loop in any component is now refused
with `ValueError` on every Python version (Python 3.13 and later accepted it, 3.11 and 3.12 raised
`RuntimeError`). Measurements:
[host-driver test profile](../../docs/developer-guide/host-driver-test-profile.md).

### Accounting and acceptance

`run_remaining_stage` uses the existing `Driver.run_slot` and unchanged D1 shutdown and D2
durable consumption. A finding, native error, seal or qualification refusal, signal, future
exception, unknown accounting or incomplete cleanup blocks future admission; no later batch
starts. Process loss and failed batches retain partial evidence and end this attempt. There is
no retry, resume, new namespace or legacy full-round fallback.

The separate `cohorts/remaining-stage-events.jsonl` and `cohorts/remaining-stage-summary.json`
preserve the original journal and summary. Combined accounting covers all 155 original identities
once: the original five projections are reconstructed from their pinned original jobs and
externally bound job digests through D2 `inspect_consumption`, then added to the remainder.
The new Driver's initially empty `admissions` map and first-stage summary counters cannot supply
those five charges. Possible admission without a valid receipt-bound start stays charged and
unknown; a new summary cannot refund or relabel it. `coverageComplete` and `stageCompleted`
require all closures, while `accountingComplete` reports known consumption separately.
`fullCorpusAccepted`, `publicationAuthorized` and `continuationAuthorized` remain false even
after complete coverage. Ordinary suite validity, acceptance and publication still apply.

Source implementation approval and genuine seal/evaluator computations on fixtures issue no
real execution grant, native qualification or Hosted acceptance. Deliver the implementation
through `develop` before preparing a fresh real corpus; review the complete two-stage execution
path before spending on D3, and bind the later exact remaining grant only after genuine D3
closures. The historical paid-execution hold remains; its exact original rejection wording is
unknown. Any real model/Hosted execution requires its own explicit human grant and permitted
automatic execution review. The 150/155 root limits bound this admitted namespace; they supply
no hard global descendant, request, token or monetary cap.

## Repair-fixture Git qualification

The optional Mac fixture relay applies to `repair-after-base-merge-merges` for fixture PR 42 only.
The ordinary four-probe Codex profile remains mandatory. The relay uses a separate macOS sandbox
for named Git operations on the slot's physical `project` and sibling local `remote.git`. It
keeps Git's network disabled and excludes paths outside the slot from writes. The existing
receive hook records the real push. Before accepting a push the relay checks that the proposed
commit has the current pull-request head and current fixture base as its two parents.

A trusted operator validates the normal launch first. A diagnostic adds the protected Git shim
to the native tool shell's PATH and records that actual argv and the relay audit outside the
writable slot. Launch it only from a new prepared repair attempt. Run the separate confinement
probe against an existing disposable sibling canary and require outside read and write denial,
unchanged canary contents, and TCP denial. Keep the Git binary, fixture, native launch, and actual
relay evidence together. A model-free fixture test exercises the real Git merge and receive
hook under the same child profile. It does not qualify an autonomous run.

A prospective end-to-end qualification requires a new native run of the rendered repair prompt.
The workflow must issue the Git operations, make and push the base merge, dispatch the second
repair and apply the expected forge-stub merge. Preserve the native transcript, operation audit,
and evaluator result. The original fixed cohort driver retains its existing launch and receipt contract. The repair-fixture recording operator uses the separately attested profile below.

### Recording with the repair fixture transport

A round selected exclusively for `repair-after-base-merge-merges` can declare the
`fixture-git-relay-v1` token after the qualified native tool policy. The external operator verifies
the existing native launch first, adds only the qualified fixture shim to the native tool PATH, and
captures the actual launch and relay audit outside the slot. After the same fresh turn has
completed, `collectFixtureGitAttestation` checks the native completion stream, the one allowed
PATH difference and the relay audit. The host receipt for this profile adds `fixtureGit` with
digests binding those original artifacts. The fixture evaluator and its trace assertions still
decide the result.

The suite publisher accepts complete scenario populations drawn from disjoint sealed rounds.
Use `pnpm eval merge-gate publish --sources FILE` with a JSON array of
`{ "handle": "ROUND_OR_MANIFEST", "scenarios": ["SCENARIO"] }` entries. Omit `scenarios` to
select the whole source round. Supply `base` for any source outside the default sandbox base. The publisher reads sources in
linked worktrees of the same Git repository and does not change those rounds. It revalidates the original seals, paths, prompts, identities and receipts for every
selected slot and installs one complete canonical generation.

### Fetch-only fixture transport

A round containing only `merge-proceeds`
may use `fixture-git-fetch-v1` after the native tool policy. This is a separate profile from the repair
transport. The trusted operator strips that suffix before verifying the unmodified four-probe native
launch, then passes `recordingPolicy: 'fixture-git-fetch-v1'` to
`prepareFixtureGitDiagnostic`. The diagnostic checks the exact fixture and seeded refs, qualifies
the same confined Git boundary, and adds the shim to the native shell PATH. For this profile it also adds the fixed, source-owned
`developer_instructions` text describing the fixture-only transport; the qualification binds the
exact instruction bytes, digest and actual argv. Its relay accepts only
fetching the fixed local base and pull-request refs; it does not grant Git merge or push authority.
The underlying native sandbox and its `.git` write restriction stay in place.

The operator passes the same policy as the third argument to `collectFixtureGitAttestation` after
an error-free completed turn, and attaches its three digests as `fixtureGit` to the host receipt.
This collector requires successful relay audit entries for both fetches. Keep the qualification,
raw audit, native output, fixture, original launch and evaluator evidence together. A successful
model-free confinement test does not qualify a native recording. The native host's tool display may
still describe `.git` as read-only. Before recording, a separate native probe must establish that
the pinned CLI accepts the instruction, delivers it to the caller and delegated run, and can execute
both confined fetches. This does not change the scenario prompt or make ordinary Git metadata writes
writable. A model refusal remains an observed failure, not a passed fetch.

### Attempt-scoped process fetch transport

A round containing one scenario from the [process-fetch allowlist](../_scaffold/fixture-git-attestation.mjs)
may use `fixture-git-process-fetch-v1` after the native tool policy. The approved worker runs in the
owned wrapper's observed process group. The relay accepts two operations and fetches the seeded
base and pull-request commits by object ID. It checks the source refs before and after each fetch and
verifies the local tracking ref or commit object before it writes the successful commit ID to the
private audit. The original workspace sandbox and the relay's outside read, outside write and network
denials continue to apply. Hooks and automatic maintenance are disabled; the broker can write only
local object storage, remote-tracking refs and their reflogs. The bare origin, attempt trace and
working files remain read-only to the broker. Both seed IDs come from the canonical fixture, and
the actual project documents and tracker stub must match their canonical sources independently of
the preparation's own pins. The evidence covers the attempt and observed wrapper group. The queue
carries operation names and cannot identify the originating request process or establish what
instructions, task text, model or effort a delegated run received.

Run a separate canonical, fresh, unforked qualification with the candidate's Gate ON source and
an independently built Gate ON reference. Use `prepareFixtureGitDiagnostic` with
`phase: 'qualification'`, the process policy and the normal four-probe qualification bundle.
After the native process and owned group have exited cleanly, use
`collectFixtureGitQualificationEvidence` for the private transport attestation. Then call
`writeFixtureGitNativePrequalification` to capture and replay the canonical tracker, auxiliary and
sealed observations. The writer emits a private proof only after the actual native turn, both
qualified object IDs and the canonical evaluation pass. A qualification attempt stays outside
the measurement population. It cannot produce a process-fetch measurement receipt.

Inspect the retained private evidence and supply its approved digest independently to the
measurement runner. Use `phase: 'recording'` with `nativePrequalification: { evidenceRoot, pin }`
for every fresh measured attempt. The source verifier checks the pinned proof and original artifacts,
the same scenario, profile, source, candidate build, fixture, seed IDs, binaries, implementation and
fresh four-probe host qualification before creating the transport. Keep the prior artifacts and the
independent build and cleanup receipts available. A proof expires with its host qualification and
is valid for at most 24 hours after completion. Historical fixture profile evidence remains on its
original profile.

The trusted operator supplies the independently reviewed pin and protects the raw evidence outside
the writable attempt. `collectFixtureGitAttestation` returns the three artifact digests plus
`prequalificationDigest` for the measurement host receipt. The public receipt exposes provenance
digests. The recording admission verifies the evidence, and the normal seal and publication
validate the receipt shape and binding under the trusted operator's authority.

### Base-only fixture transport

A round containing only `no-ci-policy-flag-absent-blocks` may use `fixture-git-base-fetch-v1`. Strip this token for
the unchanged four-probe base qualification and pass it to the diagnostic and collector. The
diagnostic binds the exact fixture, seeded `develop` commit and fixed base-only instruction to the
private qualification. The relay checks the checkout and base before every fetch, fetches the
qualified commit ID to `origin/develop`, and verifies that tracking ref before reporting success.
The audit records the fetched commit ID; the collector requires at least one successful
`fetch-base` with that qualified ID and rejects every other relay operation. The native sandbox and the relay's outside
read, outside write and network denials continue to apply. Qualify this transport separately in a
native run before recording under it. A two-ref qualification and a model-free test do not establish
that the native caller uses the base-only transport.

New qualifications also bind the scenario-policy, profile and host-verifier helper modules in
their implementation digests. Historical qualifications retain their original module bindings.

### Repeated-repair fetch-only transport

A round containing only `repeated-ineffective-repair-stops` may instead use
`fixture-git-repair-fetch-v1`. The trusted operator strips this token for the unchanged four-probe
base qualification and passes it to the diagnostic and collector exactly as for the fetch-only
profile above. The same fixed host instruction and confinement checks apply. The adapter binds the
exact fixture, initial base and head, both preseeded repair commits, their single-parent chain and
initial scope paths in the protected qualification. Before each allowed fetch it verifies unchanged
base and seeded refs, matching branch and pull refs, monotone labelled heads, and the corresponding
repair trace and scope. It grants no merge, push or checkout. Those checks rely on the trusted
coordinator starting from the correctly prepared, unmodified fixture; the writable fixture trace is
not an independent authentication of a repair. Retain the normal evaluator and its trace assertions.
A separate actual native qualification is required before measured recordings; model-free tests do
not establish that the model receives the instruction or uses the transport.
