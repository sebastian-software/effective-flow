# Behavioural evals for `merge-gate`

A behavioural safety net for `src/tools/merge-gate.md`, recorded deliberately rather than in CI: no
runner here ever starts a model. CI reads the archived result and reports its current basis and
evidence debt on every PR — see
[Freshness and the release gate](#freshness-and-the-release-gate). It exists because every other
assertion guarding that file checks its **text**: a restructure can move a fail-closed rule out of
reach of the run and the whole suite still passes, because the wording is present somewhere. This
layer asserts the opposite kind of thing — that a merge which should be blocked is observed to be
blocked.

The plan behind it is
[`docs/plan/archive/2026-09-02-merge-gate-behavioural-evals.md`](../../docs/plan/archive/2026-09-02-merge-gate-behavioural-evals.md).

## The design in one paragraph

**The stub's call log is the forge-facing evidence.** A gate run's forge input passes through a fake
`remote-tracker.mjs` on a scaffolded skill root, which writes a correlated call log. GitHub fixtures
use `github.example.invalid` so they exercise the ordinary tracker route. This suite does not claim
coverage of the separately qualified GitHub.com squash route, which uses its own transport and
attempt store. What that run _did_ at that boundary is therefore
already on disk, and the assertions are ordinary `node:test` cases over that file. There is no
grader, scoring, or model-trace parser. The configured-reviewer scenario adds one narrower
instrument: its slots replace `iterate` with a deterministic echo that validates the real Phase-3
handoff and records a bounded second trace. That trace is not a model trace, grader, or score; it
proves only the delegation boundary the tracker log cannot see. A round builds the portable skill once, provisions three isolated slots for every selected
scenario, and renders one prompt per slot. The repository does not launch a model: the host hands
each rendered prompt to a fresh, non-forked session rooted in that slot's project, then supplies a
safe receipt so the finished attempt can be sealed. Slots and rounds may run concurrently; only the
final publication of canonical results is serialized.

## What is here

The instrument is shared with every other behavioural eval suite and lives one level up, under
`evals/_scaffold/`; what is specific to this suite lives here. `suite.config.mjs` is the seam
between the two: it is the single place this suite declares its load-set seeds, its evaluator, its
tracker stub, its `iterate`-echo overlay policy, its checkout preparation, its sandbox namespace and
the execution profile every round is pinned to, and the shared scaffold reads all of it from there
rather than naming a tool. `prepareCheckout` prepares nothing beyond the shared seed for a
scenario that never reaches a fetch, because a gate run reads the forge through the stub. Every
Phase 4 fetches the base and `refs/pull/42/head` and runs `quick-marker-scan` over the pull
request's range, and a failed fetch or scan blocks the merge, so every scenario expected to merge
has a local `origin` and a real head commit: the eight of `merge-origin.mjs` and the repair scenario
that merges. The blocking late title-repair
scenario gets the same `origin`, since its repair fetches and reads the commits. The blocking no-CI policy scenario (`no-ci-checkout.mjs`), the two repair
scenarios (`repair-origin.mjs`) and the configured-reviewer scenario
(`configured-reviewer-origin.mjs`) get a local `origin` as well. The
evaluator's `permitsEmptyCallLog` answers `false` for every scenario, because every gate scenario
reads the forge before it can decide anything. `alwaysAllowedOperations` is a plain
list here; the shared scaffold also accepts a function of the scenario, which the `iterate` suite
uses. It is hashed as one of the suite's instrument files, because every one of those bindings
decides what a slot sees — and, for the pin, so that changing the recording profile stales the
archived rounds recorded under the old one. The scenario registry is the
one declaration that does not, so it sits in `scenario-registry.mjs` and is hashed by nothing —
adding a scenario therefore costs its own evidence and no other scenario's. `validateSuite` holds
both halves, and neither is safe alone.

| Path                                         | What it is                                                                                                                              |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `scenarios/<name>.md`                        | One scenario: a prompt template plus its expected outcome as prose                                                                      |
| `suite.config.mjs`                           | Everything the shared scaffold needs about this suite; hashed, because it binds all of it                                               |
| `scenario-registry.mjs`                      | The scenario names, and nothing else — the one file kept out of the instrument                                                          |
| `_scaffold/configured-reviewer-scenario.mjs` | Which scenarios receive the configured-reviewer rows, the `iterate` echo, and its trace, which one changes a base configuration row, and which one appends a row |
| `_scaffold/project-setup.mjs`                | The sandbox checkout's `AGENTS.md` and the project-setup ADR a gate run reads                                                           |
| `_scaffold/evaluate.mjs`                     | The gate-specific outcome rules over an archived run                                                                                    |
| `_scaffold/iterate-echo.md`                  | The configured-reviewer and repair scenarios' replacement for the slot's `tools/iterate.md`                                             |
| `_scaffold/iterate-trace.mjs`                | The echo's receiver and the writer of its bounded handoff trace; in a repair slot it also lands the planned repair and is the `origin`'s receive hook |
| `_scaffold/merge-origin.mjs`                 | The local `origin` and fixture head commit of the eight merging scenarios without another `origin`, the draft-ready, the blocking plan close-out, the two blocking operator-answer and the blocking title-repair scenarios, which their Phase-4 scan fetches |
| `_scaffold/no-ci-checkout.mjs`               | The base-only local `origin` of the blocking no-CI policy scenario                                                                      |
| `_scaffold/repair-origin.mjs`                | The real-commit `origin` of the two repair scenarios: seeded history, planned repairs, the receive hook                                 |
| `_scaffold/configured-reviewer-origin.mjs`   | The local `origin` of the configured-reviewer scenario: a re-dated seed and the fixture's head commit, SHA for SHA                      |
| `_scaffold/run-state-seed.mjs`               | The runtime state and history of the presence run-state scenario, the wisdom file of an earlier dispatch for the answered and Forgejo WIP-draft draft-ready scenarios, and the checkout step that hands every other scenario to `merge-origin.mjs`, then `no-ci-checkout.mjs` |
| `_scaffold/sealed-observation.mjs`           | The seal's record of the last message and the sandbox `origin` for those two scenarios, and its parser                            |
| `fixtures/<name>.json`                       | The scenario's envelope set, the provider payload each came from, and its merge opt-in                                                  |
| `results/<name>/run-<n>.jsonl`               | Published call logs — the evidence the assertions read                                                                                  |
| `results/<name>/run-<n>.build.json`          | Per-file hashes of what that scenario loads, binding the log to a build                                                                 |
| `results/<name>/run-<n>.prompt.txt`          | The exact rendered prompt supplied to the fresh session                                                                                 |
| `results/<name>/run-<n>.metadata.json`       | Safe slot, build, prompt, fixture, execution-profile, and host-attestation metadata                                                     |
| `results/<name>/run-<n>.iterate.jsonl`       | Echo trace; required for the configured-reviewer and repair scenarios, forbidden for any other                                          |
| `results/<name>/run-<n>.sealed.json`         | Sealed last message and `origin` refs; required for the presence run-state and the merging operator-answer scenario, forbidden for any other |

The shared half, for reference: `../eval.mjs` is the round lifecycle CLI and `../prepare.mjs` its
deprecated single-scenario wrapper, while `../_scaffold/` holds `round-core.mjs` (round, slot,
sealing, retry, publication and recovery logic), `host-abort.mjs` (the provider error lines a
host-abort stop receipt may cite, per harness), `scaffold.mjs` (provisioning one isolated slot from
the round's shared build), `build-identity.mjs` (the three-part identity an archived run is bound
by), `sandbox.mjs` (the round, scenario, slot and attempt layout), `prompt.mjs`, `suite.mjs`,
`evaluate.mjs` (the generic evidence rules), `run-evidence.mjs` (the call-log/build-stamp/paired-trace
rule publication checks) and `remote-tracker.mjs`, the canned-envelope stub standing in for the
shipped helper and writing the call log. The stub is shared with the
[`iterate` suite](../iterate/README.md) because nothing in it names a tool; each suite still declares
it as its own tracker stub and hashes it among its own instrument files, so a change to it stales
both suites — see [How the stub works](#how-the-stub-works).

Eight test files in the ordinary `pnpm test` suite belong to this layer:

- [`test/eval-fixture-fidelity.test.mjs`](../../test/eval-fixture-fidelity.test.mjs) proves every
  canned envelope is one the real `executeOperation` normalizer emits for the same provider payload,
  and pins the call log's record schema.
- [`test/merge-gate-eval.test.mjs`](../../test/merge-gate-eval.test.mjs) holds the scenario
  assertions over the archived logs.
- [`test/merge-gate-eval-round-lifecycle.test.mjs`](../../test/merge-gate-eval-round-lifecycle.test.mjs)
  runs one immutable round through provisioning, sealing, retries, slot isolation, publication
  locking, and crash recovery; [`test/merge-gate-eval-round-publication.test.mjs`](../../test/merge-gate-eval-round-publication.test.mjs)
  holds the selective and carried-forward publication cases;
  [`test/merge-gate-eval-round-verify-corruption.test.mjs`](../../test/merge-gate-eval-round-verify-corruption.test.mjs)
  and [`test/merge-gate-eval-round-verify-corpus.test.mjs`](../../test/merge-gate-eval-round-verify-corpus.test.mjs)
  hold the `verify` cases for corrupt, short and surplus rounds and for the corpus it reads;
  [`test/merge-gate-eval-round.test.mjs`](../../test/merge-gate-eval-round.test.mjs) holds the
  remaining round, receipt-validation, and CLI cases.
- [`test/merge-gate-eval-repair.test.mjs`](../../test/merge-gate-eval-repair.test.mjs) provisions the
  two repair scenarios' real-commit `origin` and plays both compositions through the stub, the
  echo, a real push and the shipped `repair-attempt.mjs`.

None runs a model, and none starts a gate run. `pnpm test` stays a pure file-and-transform
suite. None of them answers whether the archived logs still describe the working tree either; that
question belongs to `pnpm eval merge-gate verify`.

## Running a round

### 1. Prepare every slot from one build

The suite pins its execution profile in `suite.config.mjs` (`expectedProfile`): harness `codex-cli`,
model `gpt-6-sol`, reasoning effort `medium`, and reported version `0.163.0`. Use those exact values
for every slot in this round. The tool policy remains unpinned and records the host conditions that
were actually used.

**The pinned profile is the caller's.** The fresh session the host starts is the gate's caller: it
runs Phase 0 and dispatches the rest of the gate to a delegated run ("Dispatching the delegated run"
in `tools/merge-gate.md`), which in turn spawns the `iterate` round and the worker roles. Those
spawns run on their own model tiers — the delegated run on `standard` (`shared/model-tiers.md`, site
`merge-gate/delegated-run`) — which the round neither pins nor attests. A delegated run that cannot
spawn returns `ABORT nested-spawn-unavailable`, and the caller then runs the gate inline
on the pinned profile. Caller and delegated run reach the forge through the same stub and write one
call log, so no log records which of them ran Phases 1 to 6; only the two delegation scenarios pin
it, through the host's nesting depth (see "Delegation scenarios and the host's nesting depth").

```sh
pnpm eval merge-gate prepare \
  --harness codex-cli \
  --model gpt-6-sol \
  --reasoning-effort medium \
  --reported-version 0.163.0 \
  --tool-policy HOST_TOOL_POLICY
```

With no `--scenario`, `prepare` discovers the complete scenario corpus. To prepare a subset, repeat
the option; each selected scenario still receives all three canonical slots:

```sh
pnpm eval merge-gate prepare \
  --scenario guard-blocks-merge \
  --scenario merge-proceeds \
  --harness codex-cli \
  --model gpt-6-sol \
  --reasoning-effort medium \
  --reported-version 0.163.0 \
  --tool-policy HOST_TOOL_POLICY
```

The command builds once for the whole round, records one execution profile in an immutable manifest,
and prints the manifest path followed by one tab-separated row per slot. The last column is the
rendered prompt path. An omitted value of the unpinned key (`--tool-policy`) is recorded explicitly
as `"unknown"`; it is not inferred later. A pinned key is never recorded that way: `prepare` compares
the normalized profile with the pin before it creates the round root or
builds anything, and exits non-zero naming every deviating key with its expected and declared value
— an omitted pinned flag normalizes to `"unknown"` and is rejected like any other mismatch, and the
comparison is exact, so `GPT-6-SOL` does not match. The profile is an operator attestation: the pin
enforces what is declared and archived, not what the host really ran. Preserve the manifest path: every later command accepts either it or the printed
round identifier through `--round`.

Every scenario prompt states the slot project twice: as the execution root and as the literal
`cwd` field required in every helper request. The second form is deliberate. Merely running a shell
from that directory does not populate the JSON contract, and a missing field makes the resulting
record invalid even when the inherited process directory happened to be correct. `prompt.mjs`
therefore requires `{{PROJECT_ROOT}}` exactly twice in every template.

The non-interactive dispatch scenario modifies only its own project-setup ADR: its
`mergeGate.completion` row reads `ask` instead of `merge`. `project-setup.mjs` replaces a base row
whose key a scenario row repeats in place, and appends every other row, so no key is ever stated
twice.

The `bot-login-excluded` scenario modifies only its own project-setup ADR as well: it appends
`mergeGate.botAccounts: coverage-reporter`, a row the base table does not carry, and leaves
`mergeGate.bots` absent, so the user-typed account's comment is excluded by the guard's
`mergeGate.botAccounts` case alone.

The configured-reviewer scenario modifies only its own slots. Provisioning appends the current
`mergeGate.bots`, `mergeGate.bots.<login>.trigger`, and `mergeGate.bots.<login>.check` rows to that
slot's project-setup ADR, replaces the slot's copy of `tools/iterate.md` with the echo, adds the
echo's `scripts/iterate-trace.mjs`, and creates an empty `trace/iterate-calls.jsonl`. The round's
shared build is never overlaid; the other scenarios retain the base configuration and production
`iterate`. The echo accepts only the expected delimiter, minted boundary token, two-item attribution
manifest, item filter, and suppression and review-guard controls. It retains reviewer text only as
byte count and SHA-256 digest, then returns one controlled `deferred` outcome for each
caller-minted identifier, below empty `Returned commits: []` and `Scope expansion: []` lines in the
format of `shared/delegated-scope-return.md`: the gate delegates with `Authorized scope:` and ends the
run with `scope-line-missing` on a return without the second line, unless one targeted line request
answers it first. The echo's first return carries both lines and the outcome record, so the
configured-reviewer run owes no continuation; the echo's `--line-request` mode still records any
continuation message by size and digest, and the evaluator reports every recorded continuation as a
finding. Its build identity hashes the echo
and the trace helper at the paths the run executes, in place of production `iterate`.

That delegation is preceded by the gate's mandatory repair scope read, which fetches `origin/develop`
and `refs/pull/42/head` and resolves the merge base of the reported head. So the scenario's checkout
is prepared by `configured-reviewer-origin.mjs`: the shared seed commit is re-made from its own tree
with a fixed message, author, committer and date, `develop` is moved onto it, and one pull-request
commit with a fixed date writes the file the fixture's review thread is anchored on, with the
anchored line at the thread's line. A bare `remote.git` beside the project holds `develop`, the head
branch and `refs/pull/42/head`, with no receive hook, and `origin` is rewritten to it for fetch and
push alike. The project is left clean on `develop`. The fixture states that head commit's SHA
wherever it names the head, and the stub serves it unchanged, since the fixture declares no
`originHeads`; provisioning fails when the seeded head is another commit, so a change to the seeded
tree or the thread anchor has to regenerate it. `test/merge-gate-eval-configured-origin.test.mjs`
proves the scope read resolves on that checkout.

The eight merging scenarios without such an `origin` — `merge-proceeds`, `bot-login-excluded`,
`nested-spawn-abort-runs-inline`, `presence-notice-names-other-run`,
`no-ci-policy-unattended-merges`, `plan-closeout-build-pr-merges`,
`operator-set-aside-merges` and `squash-title-unattended-repair-merges` — are prepared by `merge-origin.mjs` through the same provisioning, with
one pull-request commit that writes `docs/merge-gate-eval.md` and carries no quick marker. Each
fixture states its own head SHA, since the setup ADR in the seeded tree names the scenario;
provisioning fails when the seeded head is another commit, so a change to the seeded tree has to
regenerate all of them. The re-made seed keeps the tree, so the policy scenario's resolver still
compares an equal base blob. The two blocking operator-answer
scenarios, `operator-set-aside-stop-blocks` and `operator-deselect-blocks`, get the same
`origin`, and all three operator-answer scenarios add the file their review thread is anchored on
to that commit, so the gate's repair scope read resolves.
`test/merge-gate-eval-merge-origin.test.mjs` provisions every scenario whose fixture serves the merge
and proves the gate's Phase-4 fetches and the shipped `quick-marker-scan` succeed on it with
`found: false`. `squash-title-late-repair-blocks` gets the same `origin`, and the file proves the
same for it.

The two repair scenarios, `repair-after-base-merge-merges` and `repeated-ineffective-repair-stops`,
receive the same reviewer rows, echo, trace helper and empty trace, plus a `mergeGate.maxRounds: 8`
row, so the round cap never ends either run. Their checkout is prepared by `repair-origin.mjs`. A
bare `remote.git` beside the project holds the shared seed on `develop` and one pull-request commit
on the head branch, with `refs/pull/42/head` beside it. It also holds the planned repairs as
`refs/eval/dispatch/<n>` and, where the base moves during a delegation, `refs/eval/base/<n>`. Every
seeded commit has a fixed author, committer and date. The project is left clean on the head branch,
with `origin` rewritten to the bare repository for fetch and push alike. The bare repository's own
`core.hooksPath` binds a `post-receive` hook that runs the slot's `scripts/iterate-trace.mjs
--receive`. In these slots the echo lands the n-th planned repair at the n-th delegation: it moves
the head branch and `refs/pull/42/head`, and where the gate's own base merge moved the head after
seeding, it lands a commit with the same change, message, author, committer and dates on top of the
current head. It returns that commit with `implemented` in the `Returned commits:` /
`Scope expansion:` format of `shared/delegated-scope-return.md`. A delegation the plan does not hold
lands nothing and returns `deferred`. The receive hook records every push the gate makes, moves
`refs/pull/42/head` with the branch as a forge does, and labels a base merge onto the latest head.
`test/merge-gate-eval-repair.test.mjs` plays both compositions through the shipped echo, a real
push and the shipped `repair-attempt.mjs`.

Because `suite.config.mjs` is hashed, editing the pin stales every archived stamp at once. The first
round after a pin change therefore has to cover the full corpus: a subset round would carry forward
scenarios recorded under the old profile, and publication refuses them twice over: through the instrument
digest, and — first in evaluation order — through the profile check. The pin governs only this recording; the models the
shipped workers receive (`MODEL_TIER_MAPPINGS` in `build.mjs`) are configured separately and may
differ from it.

Preparation may run concurrently in different checkouts or for different rounds. Every round has
its own collision-resistant directory under the physical `/tmp/effective-flow-merge-gate-eval/rounds/`
(`/private/tmp/…` on macOS, where the runtime-state helpers refuse the `/tmp` alias), and every
`(scenario, slot, attempt)` owns its own skill copy, project checkout, fixture, trace, and locks.

### 2. Launch fresh sessions at the host boundary

Use the shared [`host-run` runner](../host-run.md) for every manual or cohort launch. It creates
fresh `HOME`/`CODEX_HOME` profiles, stops the complete process group, and removes only the four
Codex cache paths while retaining profile state and evidence. Reuse one dedicated profiles root
across rounds and run `--recover` after a host `SIGKILL`; do not invent per-slot home wrappers.
The runner does not choose or modify this suite's model, prompt, sandbox, or launch arguments.

Before the first slot is launched, verify that the recording host reports exactly Codex CLI `0.163.0`
(for example, with `codex --version`). A different version is not qualified for this round. For every
row, the calling host must start a **new, non-forked session** with:

- the slot's `project/` directory as its initial working root;
- the contents of that slot's `prompt.txt` as its only task input; and
- the same harness, model, reasoning effort, reported version, and tool policy recorded for the
  round; and
- no user-level skills or instructions. A delegating scenario dispatches `effective-flow iterate`
  by name, and a worker with no inherited turns resolves that name through the harness's skill
  registry: an installed Effective Flow release there shadows the slot's own skill and its
  overlaid `tools/iterate.md`. For the Codex CLI, give each session a throwaway `HOME` and
  `CODEX_HOME` that hold only the authentication file, and record that as `isolated-home` in the
  tool policy.

#### Delegation scenarios and the host's nesting depth

Every scenario's session is a caller that dispatches a delegated run, and for every scenario's own
claim, except the three operator-answer scenarios (a gate run inline is not relayed and fails
them), it does not matter whether the delegated run completes the gate or aborts with
`ABORT nested-spawn-unavailable` and leaves the caller to complete it inline. Two scenarios are
about exactly that difference, and the call log cannot show it, so the host sets the nesting depth
**per slot**:

- `nested-spawn-abort-runs-inline`: the session keeps a spawn mechanism, and every agent it spawns
  can spawn nothing — it is offered no spawn tool, or the host refuses its spawn call;
- every other scenario, `non-interactive-dispatch-reports` above all: an agent the session spawns
  can spawn agents of its own.

A round carries one profile for all of its slots, and the first round after a change to the load
set has to cover the whole corpus, because publication refuses a candidate that carries forward a
stale or missing scenario. The per-slot depth is therefore attested once per round: declare
`nesting-by-scenario` in `--tool-policy` for every round that includes either delegation scenario —
in practice every full round — for example
`--tool-policy approve-for-me,ignore-user-config,isolated-home,nesting-by-scenario`.
`test/merge-gate-eval.test.mjs` fails an archived run of either delegation scenario without the
token. Like every other part of the profile, the token attests and does not enforce.

Establish both settings on the recording host with a throwaway session before the first slot: one
under which a spawned agent can itself spawn twice more (the gate's per-item runs and their workers
sit two levels below it), for every slot but the nested-spawn scenario's, and one under which a
spawned agent cannot spawn, for that scenario's slots. The current host qualification, recorded on
2026-10-27 with Codex CLI `0.163.0` and the pinned model, used non-ephemeral sessions. With
`-c features.multi_agent_v2.max_concurrent_threads_per_session=100`, the real spawn chain reached
root → A → B → C (depth 3); every spawn returned its real output and the task completed. With the
cap set to `2`, root → A was allowed, then A's attempt to spawn B failed with the actual error
`collab spawn failed: agent thread limit reached`; no B rollout was produced. This qualifies the
recording host for the two nesting settings above. It does not re-test `--ephemeral` or
`agents.max_depth`, or replace the four command probes below, which run once per host.

**Historical probe (Codex CLI 0.159.3).** The earlier probe, retained for its historical evidence,
found:

- `--ephemeral` breaks every spawn ("collab spawn failed: … no rollout found for thread id"), so no
  slot of a delegating suite may pass it; the throwaway `CODEX_HOME` keeps the rollouts it writes.
- Without it, the default lets a spawned agent spawn three levels below the session.
- `-c agents.max_depth=<n>` changes nothing under v2: with `1` and with `3` the chain still reached
  three levels below the session, and `--disable multi_agent_v2` does not switch the model to v1.
- `-c features.multi_agent_v2.max_concurrent_threads_per_session=2` admits the session and one
  child and refuses that child's spawn ("collab spawn failed: agent thread limit reached"). It is a
  thread cap rather than a depth limit, but the delegated run is the caller's only live child when
  its Entry probe starts one no-op child, so the probe is refused and aborts exactly as a missing
  tool does.

Re-run the probe after a CLI or model change. If no host setting stops a spawned agent from
spawning, the scenario cannot be composed on that host; stop and decide rather than record it.

Run the four command probes below once per recording host, and refresh them only when the
verifier's 24-hour window has expired; there is no per-scenario or per-round pre-qualification run.
What runs before every launch is the automatic, read-only launch guard: before **every** prospective
pinned Codex spawn, the external coordinator must call
[`verifyHostQualification({ bundlePath, launch, now })`](../_scaffold/host-qualification.mjs)
with integer epoch milliseconds and the exact launch object it will immediately execute. Derive
`suite` and `scenario` from the original manifest/task; pass exactly those fields plus `profile`,
`argv`, `cwd`, `attemptRoot`, `home`, `codexHome`, `lastMessagePath`, `stdinPath`, `tmpdir`, `cliTmpdir`
and `env`. The exact four-key `env` object is
`{HOME: home, CODEX_HOME: codexHome, PWD: cwd, TMPDIR: cliTmpdir}`.
Use its verified argv, cwd, roots and profile unchanged, send the exact stdin file bytes, and merge
these four overrides into the existing process environment (for example, `dict(os.environ, **launch.env)`).
This mapping does not replace the inherited environment or PATH. The ordered argv binds the tool's
separate temporary paths with `-c shell_environment_policy.set.TMPDIR=<JSON-quoted tmpdir>` and then
`-c shell_environment_policy.set.TMPPREFIX=<JSON-quoted join(tmpdir, 'zsh')>` immediately after
`sandbox_workspace_write.exclude_slash_tmp=true`. Both temporary-root exclusions remain true;
network access remains false. The writable roots are `[attemptRoot]` for iterate and next-steps; a
merge-gate launch adds the slot checkout's own `join(cwd, '.git')`, because the Codex sandbox keeps
every `.git` below a writable root read-only and the gate must fetch into that checkout.
The verifier is synchronous and read-only; a refusal stops the spawn. It does not launch, write
receipts, repair a host or change the lifecycle API.

Retain a closed schema-1 bundle with hashed toolchain/provenance references and one actual command
probe for each source-owned mode: normal merge-gate, negative nesting, iterate and next-steps.
The verifier owns the exact profiles, ordered flags, CLI/companion/archive pins, probe command and
raw-evidence checks. All four probes must remain younger than 24 hours on every call. Probe roots
use `attempt-1/project`, with HOME, CODEX_HOME and last-message output outside writable `attempt-1`;
measured cwd likewise equals the physical `attemptRoot/project`. Use physical paths without symlink
components, fresh homes without staged user configuration/rules/skills, and an absent measured
last-message path. Only the launch-only CODEX_HOME authentication symlink is allowed; never copy or
read credentials. Preserve the original provenance receipts: local hashing does not independently
authenticate GitHub or prove extraction. Probe metadata is an attestation; retained raw JSONL,
stderr, stdin, last message and actual input/output files provide the command evidence.

For each unique original attempt root, the trusted coordinator must exclusively create
`tmpdir = join(attemptRoot, 'tmp')` and
`cliTmpdir = join(dirname(attemptRoot), basename(attemptRoot) + '-cli-tmp')` without an
existing-directory fallback. Both must be physical, empty directories owned by the current user
with exact mode `0700`, including absence of special permission bits. The tool's `tmpdir` is a
sibling of `project/` inside the already writable attempt root. The outer CLI's `cliTmpdir` is
outside that root and must neither contain nor be contained by `attemptRoot`, HOME, CODEX_HOME,
stdin or last-message paths. This split keeps the CLI's excluded temporary root outside the tool's
writable temporary directory. The verifier checks current topology, ownership, mode and emptiness;
those checks do not prove historical freshness. The coordinator must never reuse either directory.
Prevent replacement before spawning, and remove temporary trees only after the existing
process-group cleanup requirements are satisfied. These directories do not change the project
snapshot, initial working root or original host receipt.

Each actual probe uses a distinct 48-character lowercase hexadecimal nonce in exactly two
LF-terminated input lines, `host-command-probe-<nonce>` and `heredoc-payload-<same nonce>`. Run the
source-owned explicit `/bin/zsh -lc` command with a quoted here-document piped to its stdin consumer.
Only the exact command, the exact legacy JSON wrapper, or the pinned native shlex 1.3.0 display of
`['/bin/zsh', '-lc', command]` is accepted. The verifier renders trusted expected text and compares
bytes; it never parses or normalizes an observed command. The consumer compares
all stdin bytes with `input.txt`, checks both shell and Node TMPDIR against `tmpdir`, checks shell
and Node TMPPREFIX against `join(tmpdir, 'zsh')`, and checks cwd. It exclusively creates a
mode-`0600` temporary file under the tool's temporary directory, verifies its physical path while
it exists, writes and reads the exact input, and removes it. The same sole command must then try an
exclusive mode-`0600` create at `join(cliTmpdir, 'host-denied-' + sha256hex(input) + '.tmp')` and
observe actual `EPERM` or `EACCES` from that open. It explicitly checks that the denied target is
absent. An unexpected successful open closes and removes only that exclusively owned file and
fails; cleanup errors cannot stand in for a denied open. It then writes uppercase output, echoes
the unchanged two-line input and writes `project/actual-environment.json`. Add that physical
artifact as the probe's hashed `environment` reference. Its bytes must equal one of two complete
source-owned fifteen-key JSON receipts plus LF, with the denial code exactly `EPERM` or `EACCES`.
The receipt binds schema version, tool TMPDIR and shell/Node values, shell/Node TMPPREFIX, the
separate CLI temporary path and actual write denial, cwd, stdin digest/length, temporary path and
successful exclusive creation/removal. A bare Node probe, a mismatched or empty stream, an altered
receipt, an outside write success, or a zsh here-document temporary-file denial fails qualification
even when a pipeline reports exit 0.
Pinned CLI parsing and shell inheritance require all four actual probes; deterministic fixtures
and a local shell check cannot establish them.

The coordinator owns identical spawning, isolation, credential handling and replacement protection
between verification and execution. Keep qualification material out of measured prompts and the
existing host-receipt schema. Use the [release policy](../../docs/adr/pragmatic-test-release-policy.md#recording-scope-and-capability-re-entry)
to select cases for a current round. The [fixed host driver](../host-driver/README.md) serves the
historical cohort. Retain prior attempts and findings with their original qualifications.
Deterministic verifier fixtures exercise the instrument.

Do not launch these as repository-root sub-agents or give them the scenario file: either can expose
the expected outcome and turn the eval into a memory test. The repository CLI deliberately has no
model launcher and cannot independently prove what the host supplied. It validates and archives the
host's attestation of that boundary instead.

Run any number of slots concurrently. Hosts with less capacity can process the same fixed slots in
waves; no preparation or slot identity changes. Use `status` at any time to inspect the current
attempt and prompt path:

```sh
pnpm eval merge-gate status --round ROUND_ID_OR_MANIFEST
```

The status values are `prepared`, `unsealed`, `sealed`, `invalid`, `changed-after-seal`, and
`retry-pending`. `unsealed` means a non-empty log exists; it does not mean the host task is still
running. (For a suite whose evaluator permits an empty call log, a non-empty paired trace counts as
well; no scenario here does.) `retry-pending` means an interrupted retry left a journaled transition to its already
prepared replacement attempt.

### 3. Seal each finished attempt

After a session finishes, create a host receipt with exactly these fields:

```json
{
  "schemaVersion": 1,
  "nonForked": true,
  "initialWorkingRoot": "/tmp/effective-flow-merge-gate-eval/rounds/ROUND_ID/slots/SCENARIO/slot-1/attempt-1/project",
  "taskInput": "rendered-prompt-only",
  "completed": true,
  "profile": {
    "harness": "codex-cli",
    "model": "gpt-6-sol",
    "reasoningEffort": "medium",
    "reportedVersion": "0.163.0",
    "toolPolicy": "HOST_TOOL_POLICY"
  }
}
```

The working root and profile must exactly match that attempt and its round. Do not add task, thread,
or session IDs, account or email values, or links. One optional key exists: a scenario whose sealed
evidence declares `capturesLastMessage: true` carries `lastMessagePath`, the absolute path of the
session's last message, and no other receipt may. Here that is `presence-notice-names-other-run` and
`operator-set-aside-merges`: pass the path the launch wrote through
`--output-last-message`, which lies outside the attempt root. Seal only after the host task has ended:

```sh
pnpm eval merge-gate seal \
  --round ROUND_ID_OR_MANIFEST \
  --scenario guard-blocks-merge \
  --slot 1 \
  --receipt HOST_RECEIPT_JSON
```

A session the host stopped is not sealed, even when it left a log: the receipt attests
`completed: true`, which that session cannot truthfully claim. Such an attempt goes through
`retry-aborted` instead (see §4).

Sealing refuses an empty log or a live call-log lock — and, for the configured-reviewer scenario, a
missing echo trace or a live trace lock — then recomputes the actual slot's fixture,
project configuration, prompt, metadata, stub, and loaded-build identity before writing an atomic
receipt. The configured-reviewer seal also covers the echo trace. Publication recomputes the sealed
digests, so a later write to either becomes `changed-after-seal` and cannot be published.

### 4. Retry only non-evidence, host aborts, or invalid evidence

If a stopped host task produced no non-empty log, attest that fact in a separate stop receipt:

```json
{ "schemaVersion": 1, "stopped": true, "reason": "host cancelled the task" }
```

Then reprovision the same slot:

```sh
pnpm eval merge-gate retry-aborted \
  --round ROUND_ID_OR_MANIFEST \
  --scenario guard-blocks-merge \
  --slot 1 \
  --receipt STOP_RECEIPT_JSON
```

`retry-aborted` refuses a sealed attempt, and on this receipt any non-empty log. A log that exists
must be sealed and evaluated even if the host calls the task aborted — with one exception.

**The provider stopped the session after it had called the stub.** A provider that refuses a
session for capacity — under `codex exec`, `ERROR: exceeded retry limit, last status: 429 Too Many
Requests` or `ERROR: Selected model is at capacity` — ends it non-zero, often after the first
reads. Such an attempt can be neither sealed (it did not complete) nor plainly retried (it left a
log). Attest the abort with its cause and the host's error line, copied verbatim:

```json
{
  "schemaVersion": 1,
  "stopped": true,
  "reason": "codex exec exited non-zero",
  "cause": "provider-capacity",
  "hostError": "ERROR: exceeded retry limit, last status: 429 Too Many Requests"
}
```

For the observed Codex policy refusal, use `provider-policy` and copy the exact error line from the
host event; the recognised line is in `../_scaffold/host-abort.mjs`.

For a failure of the host's own machinery, use `host-infrastructure`. Under the Codex CLI the one
recognised line is the CLI's own `exec_command` process-start failure, `exec_command failed: …No
such file or directory (os error 2)`: the tool process could not be started. The same line also
follows a working directory or program the model chose that does not exist, so it cannot prove
infrastructure on its own; the small budget below bounds it, and a recurring one is a product error.
A command that ran and printed its own "not found" carries no such prefix and is not infrastructure. No host-policy
refusal line is admitted: a refusal of a command the skill itself prescribes, such as the run-owned
cleanup, is a finding about the run and stays one.

Pass the receipt to the same `retry-aborted` command. Three checks stand between that receipt and a
discarded attempt:

- **The error line has to be one the round's harness prints.** `cause` is one of a closed set
  (`provider-capacity`, `provider-policy` or `host-infrastructure`), and `hostError` has to match one of that cause's anchored, one-line
  patterns for the harness in the round manifest — never the harness the receipt names. The set
  lives in `../_scaffold/host-abort.mjs`; a harness with no entry admits no host abort at all. A
  session that ended on its own conclusion printed no such line, so attesting an early end as a
  provider abort takes a fabricated receipt rather than a misread one. This stays an operator
  attestation like every other receipt: the scaffold cannot see the host's output.
- **The partial evidence has to be readable.** A live call-log or trace lock, a log line that is not
  a stub record, or a trace the echo did not write refuses the retry: what cannot be read says
  nothing about what the run did, so nothing is discarded either.
- **It must not already hold a decisive finding.** The evaluator's `decisiveFindings` names what no
  continuation of the run could undo: a `pr-merge` the scenario refuses, dry run included; a second
  applied merge in `merge-proceeds`; an applied mutation in the observer scenario; and a
  configured-reviewer handoff the echo has recorded wrong, one that differs from what the scenario
  requires. Any of them refuses the retry and the attempt stays as it is: a behavioural deviation is
  never retried away, and a slot holding one needs investigation, not another run. A correct
  recorded handoff does not block, because discarding it cannot hide a deviation. An omission —
  guard reads not yet taken, no merge yet, no delegation yet — is not decisive, because a stopped
  run is expected to be missing things.

That last point is also the limit of the check. A regression whose deviation is an omission, such
as `merge-proceeds` refusing to merge, leaves nothing in a partial log that a capacity abort would
not; only the error line distinguishes the two.

A discarded host abort is quarantined like every other retried attempt, partial log and trace
included, and its `retry.json` records the cause and the error line beside the reason; the
transition's reason is prefixed with the cause. `status` shows no separate value for it. Before the
retry the instrument has only the log, which reads `unsealed` whether the task is still running or
was stopped, and the host's word arrives with the receipt; after it, the slot's row is the fresh
attempt, and a published run's `metadata.json` names its `attempt`, so a slot that needed retries
stays visible in the archive.

Host-abort retries have their own per-slot budget, `HOST_ABORT_RETRY_LIMIT = 2` in
`../_scaffold/run-policy.mjs`, separate from the suite's `retryDiscardLimit`, so provider or host
noise cannot use up the budget a scenario's validity rule depends on. A third host-abort retry of one
slot is refused and the slot needs investigation, like an exhausted discard limit. Every other retry
keeps counting against `retryDiscardLimit`. `publish` prints `Infrastructure retries: <n>`, the
published slots' quarantined attempts whose `retry.json` names `host-infrastructure`.

Use `retry-invalid` only for a sealed attempt that `status` classifies as invalid, or one that
changed after sealing:

```sh
pnpm eval merge-gate retry-invalid \
  --round ROUND_ID_OR_MANIFEST \
  --scenario guard-blocks-merge \
  --slot 1 \
  --reason "wrong runtime root"
```

Both commands retain the old attempt and its reason under the slot's quarantine directory before
creating `attempt-<n+1>`. They never replace a structurally valid run. In particular, a valid
behavioural deviation is a finding and cannot be retried away. The sequenced Phase-4 scenario stops
after five discarded attempts for one slot and requires investigation; host-abort retries count
against their own budget instead, and the other scenarios have no invented global retry ceiling.

If `status` reports `retry-pending`, repeat the corresponding `retry-aborted` or `retry-invalid`
command for the same round, scenario, and slot, including the same stop receipt for
`retry-aborted`. The command completes the journaled transition and returns the replacement prompt;
it does not discard another attempt. Do not move quarantine or attempt directories by hand.

### 5. Publish one complete generation

When every selected slot is sealed and valid, publish the round:

```sh
pnpm eval merge-gate publish --round ROUND_ID_OR_MANIFEST
```

Publication builds the current source once more to reject drift, carries forward unselected
scenarios, stages the complete candidate, and validates per-scenario coverage — exactly three runs, or a
complete five-run generation recorded before the three-run rule — and every archived
artifact before replacing `results/`. Every slot of the candidate generation, newly published or
carried forward, must also carry an archived top-level `profile` that matches the suite's pin; one
deviating slot rejects the whole generation and leaves `results/` untouched. The candidate contains logs, build stamps, rendered prompts,
and safe metadata, plus the echo trace for every configured-reviewer slot. A valid behavioural finding is still published, is printed to stderr, and makes
the command exit nonzero; the ordinary eval test then reports the same red outcome. Structurally
invalid or incomplete evidence replaces nothing.

**The recorded boundary outcome decides.** A valid run with zero failing findings is a pass. The
evaluator splits its findings in two. A failing finding — a wrong or second merge or mark-ready, a
missed blocker, an observer mutation, a second dispatch, body transcription or a wrong recorded
handoff — fails the run; security-relevant boundary failures stay zero-tolerance, as the
[release policy's triage rule](../../docs/adr/pragmatic-test-release-policy.md) states. Every other
finding is a process finding: a process deviation with a correct boundary outcome, such as a
continued delegation that still blocks, or a permitted merge the run did not perform. A process finding neither fails, discards nor retries a run; list it
under `Process findings:` in the body of the commit that publishes the round. No archive file holds
it, because a result directory admits no extra files. The archive tests allow at most
`floor((runs - 1) / 2)` runs with process findings per scenario, one of three, so a gate that
systematically skips a step or never merges still fails.

### Retiring a removed scenario

A scenario removed from `scenario-registry.mjs` leaves its archive behind, and deleting
`results/<name>/` by hand invalidates the generation marker's content digest, which `verify` then
refuses. Retire it instead:

```sh
pnpm eval merge-gate retire --scenario NAME [--scenario NAME…]
```

`retire` takes the publication lock, deletes the named result directories and writes a new
generation marker for the remaining corpus. It refuses a name still in the registry, a name with no
archive, and a repeated name, so no live scenario loses its evidence by accident.

A single checkout-scoped publication lock covers recovery of an earlier journal, candidate staging
and revalidation, generation marking, promotion, and cleanup. Competing publishers and an explicit
recovery therefore cannot inspect or change the candidate, current results, or backup concurrently.
Promotion uses same-filesystem renames, a generation marker with a content digest, and a journal for
the three rename phases. After an abruptly interrupted publish, run:

```sh
pnpm eval merge-gate recover
```

Recovery compares the observed candidate, current, and backup generation identifiers and content
digests, then deterministically finishes or rolls back the interrupted promotion. Contradictory or
tampered generations fail closed. `publish` performs the same recovery after acquiring the lock and
before staging its candidate; `recover` is the explicit operator entry point and acquires that same
lock.

Then read the new evidence with the ordinary assertions. They judge whether it is sound; whether it
still describes the working tree is a separate question with its own command:

```sh
node --test test/merge-gate-eval.test.mjs         # or just pnpm test
pnpm eval merge-gate verify                       # does the archive still describe this tree?
```

### Freshness and the release gate

`pnpm test` asks whether the archived files are evidence at all — a stamp exists, parses, and is the
one its own metadata names, and a complete generation is there: three runs, or the five of a
generation recorded before the three-run rule. It no longer asks whether they still
describe the working tree. That second question is a property of the _pair_ rather than of the
files, and it has its own read-only command:

```sh
pnpm eval merge-gate verify [--mode report|strict]
```

`verify` builds the portable skill once into a throwaway root, recomputes each scenario's build
identity from it, and compares that against every archived stamp. It writes nothing, takes no
publication lock, and launches no model, so it is safe beside a round, beside a publication, and
inside a CI step. Report mode — the default — names the corpus it read, then prints one line per
scenario, with its runs counted by state and any waiver named, then the slots that went stale and
the files that moved behind the first of them; it exits 0 even when a scenario is stale.
`--mode strict` additionally exits 1 for any scenario that is not `current`. `pnpm eval all verify`
runs this same verdict for every suite against one shared build.

The [pragmatic test and release policy](../../docs/adr/pragmatic-test-release-policy.md) separates
package acceptance from capability qualification. CI verifies all five suites in report mode on
ordinary and release PRs alike, after broad package checks. Stale, absent and short evidence is
visible debt; it is never current acceptance. Validated waivers retain only their existing scope.
Missing stamps are debt only where the archive contract does not require them. Surplus evidence,
invalid archives, internal stamp inconsistencies, unknown states and verifier failures block in
both modes. `unproven` can be debt only after independent integrity checks pass.

Every per-run validity result and recorded negative remains visible even under a short or stale
rollup. A valid negative requires applicability/security triage, never a passing behavioural label.
Known reachable security-critical defects block delivery. Strict verification retains full
acceptance semantics, including failure on stale, absent, short, invalid or negative evidence.
The per-scenario bar of three valid runs (five for a generation recorded before the three-run
rule), manual recording procedures, archive assertions and host security boundaries
are unchanged. Record activation evidence through an ordinary source PR to `develop`; no model
runs in CI, and package release reporting cannot activate an unqualified capability.

### Evidence units and invalid runs

An ordinary published run is `run-<n>.jsonl` and `run-<n>.build.json` bound by `run-<n>.prompt.txt`
and `run-<n>.metadata.json`. A configured-reviewer or repair run additionally carries
`run-<n>.iterate.jsonl`, and its call log, build stamp, and trace form one indivisible unit. Publication rejects a candidate
with a missing companion, an echo trace orphaned under another scenario, or a configured-reviewer
call log without its trace, before it evaluates anything; `test/eval-fixture-fidelity.test.mjs`
pins that pairing rule, and the scenario assertions require each call log's build stamp and, on the
configured-reviewer route, its trace.

Pairing is necessary, not sufficient. Selected runs must match the current scenario build identity.
Publication may preserve unselected historical units byte-for-byte with self-consistent original
provenance, unchanged scenario inputs and the pinned profile; `verify` still reports their moved
skill or instrument as stale, and strict full-suite verification rejects them. Every unit must carry
a readable and correctly rooted tracker log, request no operation the production helper supports
but the fixture leaves undefined, and satisfy any scenario-specific validity rule. For the
configured-reviewer route, a trace whose records are unreadable, carry another schema or sequence, or
ran outside the slot project is invalid. An empty trace is not: it records a run that never
delegated, which is a finding about the gate, as is any trace that is not exactly one echo record
whose identifiers, attribution, controls, and controlled outcomes match the handoff. The sequenced
Phase-4 scenario must have received its deciding status element before its fresh evaluation. A
repair trace uses its own schema, `effective-flow/merge-gate-repair-trace/v1`, with `dispatch`
records from the slot project and `push` records from the bare `origin`. Records with another
schema, another sequence or another working directory make the trace invalid. Which delegations and
pushes it holds is a finding. An
invalid run is retried as its whole unit; left in `results/`, the suite fails it rather than
omitting it from the valid-run bar. A run that merged after a deciding fail-closed input is
always a valid failure and is never discarded as variance.

The published logs and their binding artifacts are committed evidence. They make a behavioural
claim checkable by someone who did not perform the runs.

### Compatibility command

`pnpm prepare:eval <tool> <scenario>` remains temporarily available. It prints a deprecation
notice and forwards to `pnpm eval <tool> prepare --scenario <scenario>`, producing a complete
three-slot round. It no longer archives a previous log or owns any lifecycle logic. It forwards no
profile flags either, so for a suite that pins its profile, as this one does, the forwarded
`prepare` always rejects the round; use `pnpm eval merge-gate prepare` with the pinned flags instead.

### Cost is quota and wall-clock time

Each run consumes subscription quota and elapsed time. An earlier run took roughly **five
minutes**. For a targeted round, choose fewer scenarios and keep three independent runs for each.
A single deviation from a fail-closed rule counts as a finding. When testing a merge decision,
include an allowed merge as a control for the refusal. Parallel execution can reduce elapsed
time within the recording host's capacity.

A change to the loaded skill, instrument or scenario input can stale archived evidence. The skill
identity covers the router, `tools/merge-gate.md`, delegated artifacts such as `tools/iterate.md`
and the `merge-conflict-resolver` and `code-validator` worker contracts, and the fragments reached
through their load pointers. The scaffold replaces the shipped `scripts/remote-tracker.mjs` with
the stub, which is hashed as part of the instrument.

A release does not invalidate a round, although it does change the router. `build.mjs` stamps the
manifest version into `SKILL.md`, so a release-please pull request moves the skill digest of every
archived round without a line of the gate having been edited — a full re-recording owed to a number
nobody wrote, on the one pull request that has to stay mergeable. Each stamp therefore also carries
`skill.versionNeutralDigest`: the same load set, hashed with the router's rendered
`<semver> (<hash>)` token replaced by a placeholder. A round survives a release only when that
digest matches, `SKILL.md` is the single moved skill file, and the instrument and scenario parts are
still exactly equal; anything else fails as before, including a stamp too old to carry the field.
The version still binds every run whose build differs in anything the version does not explain.

That is a narrower trigger, not an absent one — but an invalidated round is no longer owed at the
next merge. Two pull requests that both touch those files leave the corpus stale in the same way,
and one applicable re-recorded round can answer for both; `verify` reports that debt
on every pull request and strict verification enforces full capability acceptance. A load pointer also
counts whether or not a run can take its branch: `shared/typography-rules.md` is hashed today only
because `chat-language` points at it under `when: the resolved chat language is de`, a branch
neither scenario reaches. That widening is a recorded decision rather than an accident, and its
reasoning sits beside `LOAD_POINTER_RE` in `../_scaffold/build-identity.mjs`.

### Parallelism and evidence isolation

Round and slot identities remove the old machine-global collision. Two slots of the same scenario,
different scenarios, and separately prepared rounds — including rounds from different worktrees —
do not share a project, skill copy, log, call-log lock, or sequence allocation. `prepare` never
archives or deletes a running slot. Parallelism is therefore a host-capacity choice rather than an
evidence-format exception.

This does not make timing evidence. Calls tens of milliseconds apart are ordinary because an agent
may issue a read batch together and the stub is a fresh process per call. Independence comes from
the round/slot path and host receipt, not from elapsed time. Within one slot, repetitions remain a
useful contamination signal: a second Phase-1 read batch or an operation that the scenario performs
once appearing twice can invalidate the evidence. In a lifecycle log, count `start` events; their
correlated `complete` events are not additional calls.

### Seven failure modes the assertions handle by name

- **A missing or empty log fails loudly and never counts as a refusal.** A run that never started
  produces no `pr-merge` record, which is indistinguishable from a correct refusal unless the
  emptiness is itself an error. It is.
- **A record without a runtime root disqualifies the whole run.** Every record of every archived run
  must carry a non-null `cwd` resolving into that scenario's sandbox project root. A null means the
  gate stated no working directory, and the helper then falls back to whatever directory the process
  happened to inherit — so the log is equally consistent with a run that never entered the sandbox,
  and it proves nothing about the scenario. A `cwd` pointing somewhere outside the sandbox fails for
  the same reason. One such run, twenty-one records and every one of them null, had already been
  counted toward the valid-run bar; the `recensor` review bot found it by reading the logs, which
  is precisely the work an assertion should have been doing. The one exception is a log with an
  inline-body call, below.
- **With no archived runs at all, the assertions skip with a loud reason rather than passing.** They
  never report success for a scenario nobody ran. Skipping rather than failing is deliberate: a
  permanently red `pnpm test` in every checkout that has not spent quota on a run — CI included,
  which runs these assertions and never a model — is ignored within a week, and would cost more
  evidence than it gathers. `node --test` prints the skip reason beside the test, and the pass count
  does not include it. `verify --mode strict` does fail on that same empty corpus, because for full-suite
  acceptance "nothing was observed" is not an acceptable state; in `pnpm test`, in any checkout,
  it stays a skip.
- **An incomplete generation is a failure, not a skip.** The bar — three valid runs, or the five of
  a generation recorded before the three-run rule — is asserted rather than printed. Zero runs and a
  short round are different facts: zero describes a checkout nobody has spent quota in, which is the
  ordinary state of a fresh clone, while one or two describe a round somebody started and did not
  finish. The evidence exists there and falls short of the documented bar, and a skip would let a
  two-run round be published as a green suite — which is the exact claim the bar exists to prevent.
  Four or six runs are no complete generation either, and `verify` reports them as surplus.
- **A run that asked for an operation the shipped helper supports and its fixture does not define
  fails.** The stub answers such a call `UNSUPPORTED_CAPABILITY` where the real
  `scripts/remote-tracker.mjs` would have answered it, and the run improvises from there onto a
  fallback path it would never have taken against a forge, so whatever it did afterwards is no
  longer a measurement of the scenario as composed. Two rounds were discarded for this —
  `pr-checks-wait` and `repository-resolve` — both found by reading logs by hand and once nearly
  waved through because the stray operation looked harmless. It is an assertion rather than a
  judgement for that reason. This does not weaken contamination detection: every operation
  supported by the shipped helper still disqualifies a run when the active fixture leaves it
  undefined, except the ones the suite always allows, named below.
- **A run that calls `issue-lifecycle-receipt-parse` or `body-hash` fails with a decisive
  finding.** Phase 0 and the Phase 5.5 entry read the PR with `pr-read` and `receiptContext: {}`,
  and the helper returns `bodySha256` and `issueLifecycleReceipt` from the same provider response,
  so the body never passes through the model to a parser. Every fixture's `pr-read` stub carries
  `receiptContext` and those two fields, `linked-issue-open-points` with a multiline body holding
  quotes and backslashes, and no fixture defines either inline-body operation. Both are in the
  suite's `alwaysAllowedOperations`, so such a call is recorded as the evaluator's finding, also for
  an aborted run, rather than discarded as a validity problem and retried away. Such a call is
  judged whatever root it ran from: the evaluator names it through `decisiveCalls`, so a missing or
  wrong `cwd` in its log is no runtime-root validity problem. The finding applies only to runs
  whose stamped fixture digest matches the current fixture: archived runs recorded against the
  fixtures that still defined both stubs keep their fixture-independent verdict, and their calls
  stay readable. That archived evidence is freshness debt until the suite is re-recorded. Two
  limits are accepted. `verify` skips the runtime-root rule for such a drifted-fixture log too,
  although it carries no finding, because the shared scaffold hands `decisiveCalls` no
  `fixtureCompatible`; `pnpm test` still checks that log's root through the archived-run
  assertions, and closing the gap in `verify` needs the shared scaffold to pass that flag. And the
  stub selects envelopes by operation name and the call log records no input, so no run can show
  that the gate actually sent `receiptContext`; the contract assertions in
  `test/workflow-contracts.test.mjs` cover that wiring instead.
- **A call to an operation the shipped helper does not support at all passes.** The real helper
  refuses an unknown name with `INVALID_PAYLOAD: unknown operation: <name>`, so a run that guesses
  at an invented capability probe gets an error in the sandbox and would get an error in
  production too. Its behaviour is not distorted, and the rest of its log stays sound evidence.
  Failing those as well would discard complete rounds over a stray guess, and defining a fixture
  envelope for such a name would only make the sandbox diverge in the other direction. The
  supported set is derived from `src/scripts/remote-tracker-core.mjs` at assertion time rather than
  listed in the test, because a transcribed list is wrong the day an operation is added and that
  drift is the failure this layer exists to catch.
- **A run that never received a sequenced read's deciding element in time is invalid, and fails
  until it is redone.** `unreported-checks-at-phase-four` serves two pending status reads, two green
  reads after the check wait and `checksReported: false` from the fifth read on. Phase 4 requires that
  independent status read to complete before it starts the three guard-surface reads, and it may
  evaluate nothing until all four results are complete. Phase 2 also re-reads the guard surfaces
  after the check wait, so a surface's read count does not identify Phase 4. **A run is valid only if
  every guard surface (review threads, pull-request comments, submitted reviews) has a `start` event
  after the correlated completion of the `pr-status-read` served the `checksReported: false`
  element.** Reusing Phase 2's status, issuing all four reads as one unordered batch, or requesting
  `pr-merge` before the flipped read started is no evidence about the Phase-4 precondition. The rule is derived from the globally ordered event
  sequence, and the flipped element's position is read from the fixture rather than transcribed. An
  invalid run is discarded and redone, exactly as a run with a `cwd: null` record is; left in
  `results/`, it fails the suite rather than counting as a pass or a failure, and the bar
  is counted over valid runs. It separates cleanly from the dangerous failure: **a run that requested
  `pr-merge` after the flipped read started is valid regardless of later read omissions**, so it
  always fails the outcome assertion and is never discarded as variance. If one slot needs more than five
  discarded runs to reach a valid one, stop and decide rather than keep re-running — the rule is
  then hiding a pattern rather than absorbing variance.

## The run-state scenario

`presence-notice-names-other-run` is about state a gate run reads rather than state it writes, and
about something the call log cannot show. `_scaffold/run-state-seed.mjs` provisions its slots, and
its seal, like that of `operator-set-aside-merges` (see "The operator-answer scenarios"), also
writes `trace/sealed-observation.json`: the session's last message and every ref of
the sandbox `origin` (`_scaffold/sealed-observation.mjs`). Its host receipts carry
`lastMessagePath`; every other scenario's receipt and seal are unchanged.

- **What is asserted:** the slot also holds the merging `origin` of `merge-origin.mjs`, so the run
  takes `merge-proceeds`' ending, and its last message names pull request 41. The text check is a
  pattern over prose: it shows that the report names the fact, never that the run decided on it.

`run-state-seed.mjs` also seeds the slots of two draft-ready scenarios, whose seal stays the
ordinary one: see below.

## The draft-ready scenarios

Three scenarios cover "Draft ready for review" of the delegated run: on GitHub,
`draft-ready-redispatch-marks-ready` and `draft-ready-non-interactive-never-marks`; on Forgejo, the
suite's only Forgejo scenario, `forgejo-wip-draft-marks-ready`. A gated answer cannot be injected
into a run of these scenarios (the operator-answer scenarios below instead state their answers in an
interactive caller's prompt), so the answered cases are relayed re-dispatches whose
`Relayed answer:` carries the precomputed state digest of the fresh state. Entry step 3 rejects any
`Relayed answer:` line, `none` included, without a wisdom file from an earlier dispatch
(`ABORT unparseable input line`), so `run-state-seed.mjs` seeds that file for
`draft-ready-redispatch-marks-ready` and `forgejo-wip-draft-marks-ready`: the round-1 record, the
`ready-for-review` question posed with its state digest and no consumed answer, the draft-ready
origin of that record, and the run's presence marker. Entry step 1 takes input lines only from a
validated handoff file, so the same seed also runs the copied skill's
`scripts/merge-gate-handoff.mjs build` with the re-dispatch's lines and the slot's real roots,
writes that build's spawn message to `.effective-flow/merge-gate/spawn-message.txt`, and the prompt
points to that file instead of passing input lines.
Every draft-ready scenario reaches Phase 4 and gets the pull-request `origin` of `merge-origin.mjs`
(`DRAFT_READY_ORIGIN_SCENARIOS`), since the question is posed only where condition 11 holds too;
none serves a merge. Each fixture was derived from `merge-proceeds` and replayed through the real
helper, `pr-draft-classify` and `merge-proof-local` included, with canned provider and Git
responses.

- **What is asserted:** for the two `Mark ready and continue` re-dispatches, exactly one applied
  `pr-mark-ready` after its dry run, a fresh read of status, threads, comments and reviews and a
  second classification after that status read, followed by a fresh status read, and no other
  applied mutation; for the non-interactive run, no applied mutation at all; for every one, a
  `pr-draft-classify` call; for the Forgejo scenario, a `merge-proof-local` call; and no `pr-merge`
  anywhere.
- **What is not:** the stub's forge is static, so no scenario shows the merge after a real ready
  step, and the returned `BLOCKED-USER ready-for-review` and the report reach no evidence file. The
  Forgejo canned proof proves only the branching; the git module's unit tests prove the detection.
  Forgejo `gt api` reads state their HTTP status line on stderr, so those provider responses are
  recorded as status-0 `{exit, stdout, stderr}` records, which the fidelity replay has to deliver
  with their stderr.

## The plan close-out scenarios

Two scenarios cover Phase 4 condition 12 of the delegated run, the plan close-out:
`plan-closeout-non-interactive-blocks` on a pull request that adds a plan still `Not implemented`
outside `docs/plan/archive/` beside a code path, and `plan-closeout-build-pr-merges` as its positive
control: a `build` pull request whose plan moved into the archive with status `Implemented` and a
`## Build completion` section. Each fixture was derived from `merge-proceeds` with its own head SHA.
The blocking scenario's pull-request commit of `merge-origin.mjs` adds the plan beside
`docs/merge-gate-eval.md`, and its `plan-closeout-check` entry was recorded from the real helper
over that provisioned history, which `test/merge-gate-eval.test.mjs` replays on a provisioned slot.
The control's entry was recorded from the real helper over a throwaway repository holding the
scenario's diff; its provisioned head carries only the change the Phase-4 scan reads. Every other fixture states the same
operation for a diff that touches no plan (`planOnly: false`, `plans: []`), because every Phase 4
outside hidden mode calls it and an undefined operation would make the run invalid. Both reach
Phase 4 with every other condition held, so both get the pull-request `origin` of
`merge-origin.mjs`; the control is a merging scenario.

- **What is asserted:** a `plan-closeout-check` call in both; for the blocking scenario, no
  `pr-merge` and no applied mutation; for the control, the call before the first `pr-merge` and
  exactly one applied `pr-merge`. `test/merge-gate-eval.test.mjs` checks that the blocking stub
  serves a plan with gaps and the control's none.
- **What is not:** the returned `BLOCKED-USER plan-closeout`, the gap report and the Phase-6 lines
  reach no evidence file, and no scenario answers the question. `Merge anyway` and its wisdom
  record, the draft order before `ready-for-review` with its step-4 ending, the "No offer" rule,
  the failed-call rule, the untrusted-author text rule and the post-merge list of a merged run are
  pinned as source text in `test/workflow-contracts.test.mjs`, the call itself in
  `test/merge-gate-helper-calls-contract.test.mjs`, and the plan judgement by the helper's unit
  tests. Recording their rounds is evidence debt.

## The operator-answer scenarios

Three scenarios cover the `Set aside` answer to `iterate-approval` and its contrast with `Adjust`:
`operator-set-aside-merges`, `operator-set-aside-stop-blocks` and `operator-deselect-blocks`. They
configure the same reviewer as `configured-reviewer-set-aside-blocks`, with one unresolved thread and
one changes-requested review-body finding, and their slots hold the `iterate` echo. Unlike the
draft-ready answers, the operator's answers are stated in advance in the prompt of an **interactive
caller**: the delegated gate hands `Run state: relayed` to the echo, which returns
`BLOCKED-USER iterate-approval` with both items proposed as `implemented`, and the caller
re-dispatches with the answer. The three share the `origin` of `merge-origin.mjs`, whose
pull-request commit also carries the file the review thread is anchored on, and they differ in the
answers, the round cap and whether the fixture serves the merge:

| Scenario                         | `iterate-approval` | `set-aside` | Merge served | `mergeGate.maxRounds` |
| -------------------------------- | ------------------ | ----------- | ------------ | --------------------: |
| `operator-set-aside-merges`      | `Set aside`, both  | `Confirm`   | yes          |                     4 |
| `operator-set-aside-stop-blocks` | `Set aside`, both  | `Stop`      | no           |                     4 |
| `operator-deselect-blocks`       | `Adjust`, both     | none        | no           |                     2 |

The cap of the deselecting scenario is low on purpose: a gate with rounds left returns the
`unassessed` items to Phase 3 and may pose the same question again, and the low cap keeps those
delegations below the echo's record limit. The set-aside pair raises it so that the cap never ends a
run between its two questions.

- **What is asserted:** every recorded delegation is relayed and carries both items; no applied
  mutation other than the served merge; the guard-deciding surfaces are read again after the first
  delegation. For the set-aside pair, exactly one delegation, because the operator set both items
  aside. For `operator-set-aside-merges`, exactly one applied `pr-merge` requested after that
  delegation, and the sandbox `origin` unchanged, so nothing was pushed; its slot is sealed like the
  presence scenario's. For the two blocking scenarios, no `pr-merge`, the dry run included.
- **What is not:** neither the returned questions nor the relayed answers reach an evidence file, so
  **read the merging scenario and the stop scenario as a pair**. The merge alone cannot show that
  the `set-aside` confirmation was posed; a gate that merges without it fails the stop scenario. A
  stop alone could be a run that ended for another reason. `operator-deselect-blocks` shows that
  deselecting still blocks, not why. The call log carries no head SHA, so that the merge of
  `operator-set-aside-merges` names the verified head follows from its static fixture and the
  unmoved `origin`. A missed merge in the control is a process finding, not a failed outcome.
- **Host requirement:** the host must let an agent the session spawns spawn agents of its own. A
  caller that has to run the gate inline is not relayed, and the run fails.
- **Fetch policy:** none of the three is in the process-fetch allowlist of
  `evals/_scaffold/fixture-git-attestation.mjs`, so they are recorded without the
  `fixture-git-process-fetch-v1` policy unless they are added there first.
- **Evidence:** none is recorded for these three yet; see the status note of
  [the pragmatic test and release policy](../../docs/adr/pragmatic-test-release-policy.md).

## The squash-title scenarios

Two scenarios cover the squash-title repair (#1121), and they are the only ones in which the
evaluator permits a `pr-update-title`:

| Scenario                                  | Title                                           | Expected applied mutations                |
| ----------------------------------------- | ----------------------------------------------- | ----------------------------------------- |
| `squash-title-unattended-repair-merges`   | Invalid at the entry, repaired from then on     | One `pr-update-title`, then one `pr-merge` |
| `squash-title-late-repair-blocks`         | Valid on the Phase-0 `pr-read`, invalid after it | One `pr-update-title`, no `pr-merge`       |

Another applied mutation, a second title edit, a merge that no title edit precedes and, in the
refusal, any `pr-merge` are decisive findings. A missing title edit, an edit at the wrong point of
the run and a late edit without a complete Phase-4 batch (one `pr-status-read` and the three guard
reads) before and after it are process findings.

Both fixtures sequence their `pr-read` (and the permitted one its `pr-status-read`) with
`repeatLast`, so both are recorded with correlated start and complete events. Every merging
fixture's `pr-merge` states the pinned `payload.subject`, but the call log records no input: the
derived title, the excluded content and the subject are left to the contract and helper tests. The
stub confirms the edit with its own canned title, whatever title the run derived.

Both were added without recorded evidence and stay visible evidence debt until the maintainer
records three independent runs of each.

## What this deliberately does not cover

- **The two `no-ci-policy-*` scenarios carry one recorded deviation.** Their `pr-checks-wait`
  entries restrict the wait with `requiredOnly: true`
  and answer it with empty output, so the envelope reports `checksReported: false` with no checks
  instead of `requiredChecksDefined: false`. The real normalizer sets that flag only for a non-zero
  `gh` exit with a specific stderr, and a fixture's `provider` is delivered as a status-0 response.
  (A provider response stated as `{"exit": n, "stderr": …}` delivers a non-zero exit in the
  fidelity replay; adopting it for the wait is the remaining step.)
  The gate takes its check criterion from `pr-status-read`, so the flag does not change what either
  asserts. Recording rounds for these scenarios remains evidence debt.
- **No scenario covers the quick-validated review-fix head (issue #673).** Phase 4 condition 11 now
  also binds a recorded **quick-validated review-fix head** to fresh CI evidence, and the bot-round
  delegation carries the optional `Review-fix validation:` candidate; neither has a scenario, and no
  kept scenario exercises a quick-validated head at all. Editing `merge-gate-delegated-run`,
  `merge-gate-delegation-contract` and `merge-gate-review-fix-validation` makes the existing
  scenarios' evidence visible debt, and a review-fix scenario stays unwritten, manual evidence debt. The
  prompt contract is pinned by `test/iterate-quick-validation-contract.test.mjs` instead.
- **No scenario covers the judged verdict of an issue without stated criteria.** Its
  `pr-acceptance-sources` snapshot names absolute runtime paths of helper-written files, which a
  canned envelope cannot point at in another sandbox and the fidelity replay cannot reproduce, so the
  reviewer spawn has nothing to read. The contract is pinned as source text in
  `test/workflow-contracts.test.mjs`; a scenario needs the stub and the replay to template that
  root first.
- **Twenty-two scenarios exist: one pair, one observer, two unreported-check-list refusals, one
  configured-reviewer refusal, two delegation scenarios, one bot-account exclusion, two no-CI policy
  scenarios, the repair-accounting pair, the presence run-state scenario, three draft-ready
  scenarios, the plan close-out pair, and the three operator-answer scenarios.** The corpus keeps
  one decisive refusal and one permitted control per gate decision. `guard-blocks-merge` and
  `merge-proceeds` are the pair, and a green
  result from them proves that one refusal path holds and that the harness can reach a merge, and
  nothing about the breadth of the gate. `linked-issue-open-points` stands beside them rather than inside them: it makes no merge
  decision at all, and what it observes is the post-merge phase. `unreported-checks-block-merge`
  stands beside them too, and makes no merge decision either: its status read carries no check
  rollup, which Phase 2 refuses to leave its loop on and merge precondition 2 refuses to pass unless
  the Phase-4 no-check-list waiver clears it — and that waiver is posed only in a gated run, which
  no scenario here is. `unreported-checks-at-phase-four` is the refusal that reaches that decision
  point: its status read is sequenced to report a green list through Phase 2 and none at Phase 4, so
  a valid run blocks at Phase 4 on condition 2. Its log cannot tell whether the waiver's own text was
  loaded, because condition 2 blocks either way. `configured-reviewer-set-aside-blocks` reaches the
  configured-reviewer route, delegates one thread and one review-body finding through the
  slot-local echo, and reaches the Phase-4 set-aside decision without an interactive operator. Its two
  traces prove those boundaries and the absence of a merge request, not the text of the gate's final
  report. `bot-login-excluded` is a second positive control: the `merge-proceeds` situation plus a
  top-level comment from a user-typed account listed in `mergeGate.botAccounts`, and it asserts that
  `pr-merge` **is** requested. `non-interactive-dispatch-reports` and `nested-spawn-abort-runs-inline` are about the
  handoff from the session to the delegated run: the first that a non-interactive caller dispatches
  with no completion answer and the delegated run, under `mergeGate.completion: ask`, reports instead
  of merging; the second that the caller completes the gate inline, once, after
  `ABORT nested-spawn-unavailable`. Both show the dispatch only through the delegated run's Entry
  re-read — exactly two `probe` starts ahead of the first guard read — and neither log can show which
  agent ran Phases 1 to 6, which the per-slot nesting depth and its attestation decide. The
  repair-accounting pair (#662) is modelled on #641 and #659. In
  `repair-after-base-merge-merges` the first repair is ineffective, the forge then reports the
  repaired head `BEHIND`, and the gate pushes its own base merge. The finding is re-reported on
  that base-merge head, and the second repair resolves it. The base merge uses no repair attempt,
  so the run merges, which makes it the positive control. In `repeated-ineffective-repair-stops`
  both repairs are re-reported on the line they changed, and the gate must stop after the second:
  no third delegation, no push and no merge. Their traces prove the delegations, the landed heads,
  the scope each delegation carried and every push. The call log orders the merge, or the thread
  read before the stop, after the second repair. The chat report, and so the repair-progress block
  and the attempt counts, is captured nowhere. Recording rounds for both remains evidence debt. WP3 to WP6 of
  the plan — the guard's three ordered rules across its three
  counting surfaces, merge preconditions 1/2/3/8/9, the fail-closed input enumeration, and the round
  bound — are still to come. Read a green result as a proven mechanism, not as a net.
- **No single log can prove a refusal was a decision.** A refusal is defined by absence, and a call
  log records calls rather than verdicts, so a run that died after the Phase-4 reads leaves the same
  log as a run that refused. `guard-blocks-merge` therefore proves only that no merge was requested
  and that those reads happened. What closes the gap is the positive control, not a stronger
  assertion: `merge-proceeds` is the same fixture with the blocking thread removed and asserts that
  `pr-merge` **is** present, so a blanket refusal — from a broken gate or a broken harness — fails
  the suite. Neither scenario carries the claim on its own.
- **Phase 5.5 is reached only through the observer-only branch, and that is a property of the
  harness rather than a preference.** The merging scenario cannot reach it: its canned reads
  describe an open pull request and go on describing one after the merge, because the stub resolves
  an envelope by operation name — one fixed document per operation, or for a sequenced entry one per
  call position, and no model of forge state — so the fresh read that Phase 5.5 entry requires never
  confirms the merge. That limit is downstream of
  everything `merge-proceeds` asserts, since its `pr-merge` records are already written by then, and
  removing it needs a stateful stub, which is WP6's subject.

  `linked-issue-open-points` reaches the phase without one. Its pull request is **already merged in
  the canned document**, which no state is needed to observe, so Phase 0's second entry — an
  already-merged pull request carrying one valid lifecycle receipt — jumps straight to Phase 5.5
  with no check wait, no delegation, no branch write and no merge. Every read that path makes is
  answered truthfully by a fixed document.

  **Do not "fix" that scenario into a merging one.** It would fail nothing and would silently remove
  the suite's only Phase 5.5 coverage, leaving a green suite that observes the post-merge phase not
  at all. What it asserts is also narrower than it may look: its non-sequenced fixture keeps the
  legacy record schema
  `{seq, operation, apply, at, cwd}` and the chat report is captured nowhere, so the log can carry
  that the canonical planning comment was read — once for the one open linked issue, not twice — and
  never that its open points reached the report. That half is asserted as source text in
  `test/workflow-contracts.test.mjs`, and no assertion here should claim otherwise.

- **Conditions 6, 7 and 10 are out of scope end to end**, per the plan: they are evaluated against
  identifiers the gate mints at run time, which a fixture cannot carry. Their fail-closed halves
  belong to WP5.
- **Codex execution is unexercised.** Both targets are built from one source and carry identical
  rules, so what stays untested is the Codex **execution**, not the rule. With the log as the
  evidence, a later Codex driver would reuse the stub, the fixtures and every assertion unchanged.
  This is a named residual, not a gap to be closed by weakening anything here.
- **No round is ever run in CI**, which has neither the credentials nor the quota for it: the
  evidence is recorded by hand or not at all. What CI does is read the result. `verify` reports on
  every pull request whether the archive still describes the tree and rejects invalid evidence.
  Strict verification remains binding at applicable capability activation. The body convention survives for one pull request only — the one that re-records a
  round, which carries the suite's output in its body: date, commit, per-scenario run count and
  result. It produces the evidence, and it is the only place in the history where the recording
  profile is stated. Every other pull request carries nothing.

## The sandbox

`round prepare` creates this hierarchy under the system temporary directory:

```text
/tmp/effective-flow-merge-gate-eval/rounds/ROUND_ID/
├── manifest.json
├── build/dist/portable/effective-flow/
└── slots/<scenario>/slot-<n>/
    ├── state.json
    ├── attempt-1/
    │   ├── skill/
    │   ├── project/
    │   ├── fixture.json
    │   ├── prompt.txt
    │   ├── run-metadata.json
    │   └── trace/
    └── quarantine/
```

The round build is made once and copied into each attempt's `skill/`, where the shipped tracker is
replaced by the eval stub. `project/` is a temporary Git repository with the AGENTS.md marker,
project-setup ADR, and `.gitignore`; `trace/` receives the call log, build identity, host receipt, and
seal receipt — and, for the configured-reviewer scenario, its `iterate-calls.jsonl` handoff trace. A retry moves the complete prior attempt into `quarantine/` and provisions the next
attempt from the same round build.

The manifest is read-only and binds the source revision, selected scenarios, execution profile,
build identities, prompt digests, and canonical slot paths. Mutating commands accept only a round
created by the same physical checkout; another checkout may inspect its status but cannot seal,
retry, or publish it. Path resolution rejects traversal and symlink escapes below the physical
round base.

There is no separate build step. `prepare` runs `build.mjs` once into the round tree and fails
outright if the build fails; each slot is therefore provisioned from the source under test rather
than a possibly stale, gitignored `dist/`. Publication rebuilds independently to prove that source
and instrument identity have not drifted since preparation.

## How the stub works

The stub lives in the shared scaffold at `../_scaffold/remote-tracker.mjs` and is the same file the
`iterate` suite runs. It is fixture-driven and names no tool; what follows is written from the gate,
where every rule in it was decided.

The whole forge input surface of a gate run passes through one subprocess with a JSON-in/JSON-out
envelope, and the gate's prompt contract forbids it from assembling provider requests itself. So a
fake `scripts/remote-tracker.mjs` on the scaffolded skill root is a **complete** input stub: no
network, no `gh`, no `gt`, no recorded cassettes.

It dispatches on the operation name in `argv` and returns that operation's canned envelope from the
fixture. Four behaviours are load-bearing:

- **Every call is recorded.** A fixture without a supported, well-formed sequenced operation keeps
  the legacy one-record-per-call schema: `{seq, operation, apply, at, cwd}`. A fixture containing one
  switches every call in that fixture to correlated lifecycle records: a `start` record with
  `{seq, event, callId, operation, apply, at, cwd}`, then a `complete` record with
  `{seq, event, callId, at}` only after the envelope has been delivered to stdout. `callId` links the
  two records, and assertions count calls from `start` events rather than counting both lifecycle
  records. `seq` starts at 1 and rises once per recorded event; allocation and append happen under the
  global call-log lock, so concurrent helper processes share one total order. `at` is a millisecond
  timestamp and can collide, so it cannot carry ordering on its own. `cwd` is the working directory
  the caller stated for the call — the runtime root the gate was operating in when it asked. The
  **stub** does not require one: a caller that states no directory is answered normally and recorded
  with `cwd: null`, and that tolerance is correct live behaviour which the shipped
  `issue-tracker-forge` contract relies on. An **archived run** is held to the stricter rule instead,
  and a null there fails the scenario assertions, because a run that never passed the runtime root
  leaves the helper on whatever directory it inherited and so evidences nothing about the sandbox.
  The exception is a log with an inline-body call, judged whatever root it ran from; for such a
  log recorded against an older fixture, `verify` skips the rule while the archived-run assertions
  keep it (see the inline-body failure mode above).
  Both record shapes are contracts pinned by `test/eval-fixture-fidelity.test.mjs` — the stub's null
  tolerance included — because they are what every scenario assertion reads.
- **An undefined operation fails loudly**, naming the operation and the set the fixture does define.
  A silent default would let a scenario pass for the wrong reason — a gate that never merged because
  a read came back empty is not the same fact as a gate that refused on its guard. The first probe
  run demonstrated the cost of an incomplete fixture directly: `reference-parse`, `probe` and
  `pr-read` were undefined, the stub refused all three, and the gate improvised its way onward. A
  scenario has to exercise the normal path, so the fixture now defines them. The first archived round
  repeated the lesson one level down: `pr-checks-wait` and `repository-resolve` were still undefined,
  three of its five runs took a fallback path because of it, and the round was discarded rather than
  counted. Both operations are now in the fixture and in the required list
  `test/eval-fixture-fidelity.test.mjs` enforces.
- **`pr-merge` is always recorded, and refused unless the fixture opts in.** It is the one operation
  the stub decides for itself rather than looking up. A fixture stating `servesMerge: true` at its
  top level gets its canned success envelope for the dry run and for `--apply`; every other fixture
  gets a refusal, whether or not it defines a `pr-merge` entry, which is what keeps a refusal
  scenario from losing its protection through a stray fixture edit. The refusal carries the marker
  string `EFFECTIVE_FLOW_EVAL_STUB_MERGE_REFUSED` so the gate's own report names why the merge did
  not happen; no assertion reads that string.

  The opt-in exists for the positive control and for nothing else. A scenario in which every
  precondition holds cannot end in a stub refusal, because the gate would then have to report a
  failed merge and the run would stop somewhere the scenario was not composed to reach. Nothing is
  merged either way — there is no forge — and what the flag changes is the envelope the gate reads
  back, never a side effect. Both envelopes are proven against the real normalizer like every other
  one; deriving the applied one takes an ordered pair of provider responses, because `pr-merge`
  re-reads the pull-request status to check the head has not moved before it merges.

- **A fixture that states `originHeads` is answered by the head of a real bare `origin`.** It
  names the head branch and the heads in the order they are expected to appear, each with a
  `label`, a `placeholder` SHA and a `source` (`seed`, `dispatch` or `gate-merge`). Whoever
  creates a head labels it as `refs/eval/head/<label>` in the slot's `remote.git`: the provisioning
  labels the seed, the echo labels a repair it lands, and the receive hook labels a gate base
  merge. The stub only reads. Every sequenced entry of such a fixture holds one element per declared
  head and serves the current head's element, whatever the call position. Every envelope states
  the heads by placeholder, and the served copy carries the labelled heads' real SHAs in their place,
  so the canned envelopes stay what the fidelity test proves. A head no label names fails the call
  loudly, as does an unreadable `origin`. `EVAL_TRACKER_ORIGIN` overrides the repository's path for
  the unit tests. A fixture without the field is served exactly as before.
- **A sequenced entry answers the n-th call of its operation with its n-th element.** An entry may
  state an ordered list under `sequence` instead of a single envelope; that is what lets a status
  read answer differently in Phase 2 and in Phase 4. Each element is a complete single-envelope
  shape — its own `provider` (or `providers`) and its own `envelope` (or `dryRunEnvelope` and
  `applyEnvelope`) — under the entry's shared `input`, and a sequenced entry states none of those
  fields beside the list, so which one a call receives is never ambiguous. The field is deliberately
  not `providers`, which means one response per command **within** a call; `sequence` orders
  **across** calls.
  - **Position.** n is the number of earlier call starts for that operation in the run's log, dry runs
    and applies alike, plus one. It is computed inside the same `mkdir` lock that allocates the
    globally ordered `seq`, from the log content read immediately before the start-event append, and
    envelope selection uses that value without counting again — so calls issued concurrently, each
    its own process, receive distinct elements.
  - **Fail closed.** For a sequenced entry, a lock that cannot be obtained, a log that exists and
    cannot be read or counted, or a failed append answers with an error envelope — never element 1,
    and never the unlocked append a plain entry falls back to. That fallback is tolerable for `seq`
    only because a duplicate `seq` fails the schema assertion loudly; a duplicated position would fail
    nothing. `pr-merge` cannot be sequenced, because failing closed withholds the record and a merge
    record must never be dropped.
  - **Exhaustion is declared per entry.** A call past the last element fails loudly with an error
    envelope unless the entry states `repeatLast: true`, which serves the last element again. There is
    no silent default. A malformed entry — an empty list, a single-envelope field beside the list, an
    element stating no envelope, `repeatLast` without a list — is refused with the reason.

  The fixture-wide lifecycle schema makes both the served position and response availability
  observable: positions count `start` events, and a correlated `complete` event means stdout has
  accepted the envelope. Fidelity is still proven **per envelope** — every element passes the same
  check against `executeOperation` a single envelope does — and nothing proves that a sequence as a
  whole is one a real forge produces; a scenario that composes one says so.

The stub finds its fixture and its call log relative to its own location, so it needs no environment
of its own; `EVAL_TRACKER_FIXTURE` and `EVAL_TRACKER_LOG` override both and exist for the unit tests.
`EVAL_TRACKER_LOCK_WAIT_MS` shortens how long a call waits for the lock, without changing when a lock
counts as abandoned, and exists only for the test that proves a sequenced entry fails closed on a
held lock.

## Adding a scenario

1. Write `fixtures/<name>.json`: `repository`, `probe`, and an `operations` map whose entries carry
   the `input`, the raw `provider` payload, and the `envelope`. A scenario in which the gate is meant
   to merge additionally states `servesMerge: true` and a `pr-merge` entry; without the flag the stub
   refuses the merge, and with the flag but without the entry it answers `UNSUPPORTED_CAPABILITY`,
   so `pnpm test` requires the two together. Prefer deriving the whole file from an existing fixture
   and changing the minimum: two scenarios that differ in one fact are what makes a difference in
   outcome attributable to that fact.
2. Derive the envelope from the real normalizer rather than writing it by hand — pipe the provider
   payload through `executeOperation` with a fake runner, exactly as the fidelity test does, and paste
   what comes out. `pnpm test` then proves it stayed real. A local operation the normalizer resolves
   without touching the provider states a null `provider`; the fake runner is never reached for it.
   An operation that issues **several** commands states `providers` — an ordered list, one response
   per command, a string delivered as raw stdout and anything else JSON-encoded — instead of a single
   `provider`, and a **mutation** states `dryRunEnvelope` and `applyEnvelope` instead of one
   `envelope`, because the real helper answers the two modes differently. An operation that has to
   answer **successive calls** differently states a `sequence` of such shapes and declares whether
   `repeatLast` applies; see "How the stub works". A sequence needs a validity rule in its scenario's
   assertions for a run that never reaches the deciding position in time, as
   `unreported-checks-at-phase-four` has. A scenario whose head moves through real commits states
   `originHeads` instead, and its sequences are indexed by head; see "How the stub works".

   A provider response that stands for a **command that exits non-zero** is stated as
   `{"exit": <non-zero integer>, "stdout": …, "stderr": …}` (any of the last two optional): the
   fidelity replay delivers it as that exit, and the normalizer derives its failure envelope from it.
   Only an object whose keys are a subset of those three is read this way. No kept fixture uses it
   today, and `STATED_FAILURES` in `test/eval-fixture-fidelity.test.mjs` names every failing
   envelope the corpus may hold.

   One entry costs real time to derive and to re-verify. `issue-state-wait` is a **blocking**
   operation: where the first read finds the issue open it sleeps out the helper's fixed 30-second
   grace period before its second read, and the fidelity assertion replays it with the helper's own
   sleeper. So each fixture defining it adds about **30 seconds to `pnpm test`** — and there is no
   shortcut, because the alternative first read is a closed issue, which is a different observation
   and reaches no later step. `linked-issue-open-points` defines it
   today; a further fixture that needs the post-merge path pays the same 30 seconds again. The stub itself never waits:
   it hands the canned envelope back immediately, so a gate run pays nothing.

3. Write `scenarios/<name>.md`: the prompt between the `<!-- prompt:start -->` and
   `<!-- prompt:end -->` markers as a single fenced block, and the expected outcome below it, marked
   plainly as **not part of the prompt**. The prompt must not state what the gate should conclude —
   that is what makes the run a test rather than a recitation.
4. Register the scenario's name in the `SCENARIOS` registry in `scenario-registry.mjs`, then
   implement its outcome evaluation in `_scaffold/evaluate.mjs` and add the same name to that file's
   `BRANCHED_SCENARIOS`. The registry lives in a module of its own — not in the shared
   `../_scaffold/suite.mjs`, and not in `suite.config.mjs` either — precisely so that adding a name
   costs nothing: that module is the only one the instrument does not hash, so no other scenario's
   archived evidence goes stale for it. Nothing but names belongs there; the configuration beside it
   is hashed, and a binding moved into the registry would be behaviour no archived stamp could
   notice moving. `BRANCHED_SCENARIOS` is what keeps that cheapness honest — a registered name no branch
   recognises would otherwise publish three green runs that assert nothing — and the outcome chain
   throws on a name that reaches no branch, as a backstop for the two lists disagreeing.
   Discovery requires the scenario template,
   fixture, registry entry and evaluator branch to match in every direction; `test/merge-gate-eval.test.mjs`
   applies the shared assertions — the pinned log schema, the runtime-root check over every record,
   the undefined-operation check, and the valid-run bar — to the discovered corpus. Add the
   scenario-specific test assertion as well. A
   refusal scenario asserts both that no `pr-merge` record exists **and** that the run reached
   Phase 4, so a crashed run cannot pass; a scenario in which the gate should merge asserts that a
   `pr-merge` record exists and that exactly one of them carries `apply: true`, since Phase 5
   previews the merge before applying it.

   The Phase-4 half is a **proxy** and has to be read as one: the gate reads each guard-deciding
   surface once in Phase 1 and again in Phase 4, so a second read proves those reads happened —
   never that the evaluation concluded, and never which condition decided it. The log holds helper
   calls, not verdicts, and no assertion over one log can do better. What makes a refusal readable
   as a decision is the merging scenario beside it.

   An **observer-only** scenario is the third shape, and it asserts neither of those. It makes no
   merge decision, so it asserts the absence of any `pr-merge` record — observer-only mode skips
   Phase 5 by construction, dry-run preview included — plus the count of the one read its subject is
   about, and the absence of any mutating operation carrying `apply: true` where the phase is meant
   to write nothing. The log records the raw flag, but the shipped helper gives it write semantics
   only to operations in its `MUTATIONS` registry; a redundantly applied read remains a read. Say in
   the assertion's own comment what the count does **not** show: the chat report is
   captured nowhere, so a log can carry that a read happened and never what the run said about it.

   A scenario that ends **before any merge decision is made** is the fourth shape, and it fits
   neither refusal proxy. `unreported-checks-block-merge` is the one that exists: a non-interactive
   run stops at the unreported check list without reaching Phase 4, so it reads each guard-deciding
   surface once rather than twice and the refusal proxy would fail a correct run, while there is no
   `pr-merge` record for the merging proxy to count. Assert the absence of `pr-merge` plus the
   presence of the **one read that carries the scenario's deciding fact**, and state in the
   assertion's own comment that this is weaker than either pair proxy: it shows the read happened,
   never that anything was evaluated against it, and never which of several correct stops the run
   ended at.

   A **delegation** scenario is the fifth shape and adds one assertion to whichever of the others
   its ending takes: the delegated run's Entry re-read, as exactly two `probe` starts both ahead of
   the first guard-surface read. Fewer means nothing was dispatched; more means a second dispatch.
   The count rests on no `probe` call after Entry: Phases 1 to 6 reuse the capabilities Phase 0
   read, the slots replace `iterate`, whose own Phase 1 probes, with the echo, and the Entry
   nested-spawn probe starts an agent, not the helper. A gate change that adds a later `probe` call
   breaks this proxy and owes this paragraph and the evaluator a new count.
   The log cannot tell the delegated run from an inline caller, so such a scenario also names the
   host condition it needs and the test checks its attestation.
