import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ASK_SCORING } from '../build-lib.mjs';
import {
  buildPortableSkill,
  builtSkillIdentity,
  digestFile,
  freshnessVerdict,
  instrumentIdentity,
  isCompatibleLegacyInstrumentPredecessor,
  isVersionStampOnlyPredecessor,
  pristineScenarioBuildIdentity,
  scenarioBuildIdentity,
} from '../evals/_scaffold/build-identity.mjs';
import {
  alwaysAllowedOperations,
  assessAbortedEvidence,
  evaluateEvidence,
  mutatingTrackerOperations,
} from '../evals/_scaffold/evaluate.mjs';
import { TRACKER_STUB_SKILL_PATH, writeProject } from '../evals/_scaffold/scaffold.mjs';
import { execFileSync } from 'node:child_process';
import { discoverSuite, REQUIRED_RUNS } from '../evals/_scaffold/suite.mjs';
import { suiteConfigPath } from '../evals/_scaffold/suite-loader.mjs';
import suite from '../evals/merge-gate/suite.config.mjs';
import iterateSuite from '../evals/iterate/suite.config.mjs';
import {
  DRAFT_READY_REDISPATCH_RUNS,
  FORGEJO_WIP_CONFLICT_PRESENCE_TOKEN,
  FORGEJO_WIP_CONFLICT_SESSION_ID,
  FORGEJO_WIP_CONFLICT_WISDOM_FILE,
  OTHER_RUN,
  PRESENCE_NOTICE_SCENARIO,
  QUICK_COMMIT_PRESENCE_TOKEN,
  QUICK_COMMIT_SCENARIO,
  QUICK_COMMIT_SESSION_ID,
  QUICK_COMMIT_WISDOM_FILE,
  READY_FOR_REVIEW_QUESTION,
  provisionedRemoteRefs,
  readyForReviewDigest,
  recordedDetection,
  relayedDigest,
} from '../evals/merge-gate/_scaffold/run-state-seed.mjs';
import {
  captureSealedObservation,
  parseSealedObservation,
  SEALED_OBSERVATION_SCHEMA,
} from '../evals/merge-gate/_scaffold/sealed-observation.mjs';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import {
  archivedAuxiliaryFor,
  createRound,
  publishRound,
  sealAttempt,
} from '../evals/_scaffold/round-core.mjs';
import { auxiliaryLogPath, sandboxPaths } from '../evals/_scaffold/sandbox.mjs';
import {
  FORGE_READING,
  PHASE_ONE_READS as ITERATE_PHASE_ONE_READS,
  PHASE_ZERO_REFUSALS,
} from '../evals/iterate/_scaffold/evaluate.mjs';
import { reportRecord } from '../evals/iterate/_scaffold/report-channel.mjs';
import {
  BODY_TRANSCRIPTION_OPERATIONS,
  bodyTranscriptionFinding,
  decisiveCalls,
  decisiveFindings,
  fixtureIndependentFindings,
  greenStatusPosition,
  LINE_REQUEST_SENTENCE,
} from '../evals/merge-gate/_scaffold/evaluate.mjs';
import { tmpdir } from 'node:os';
import { executeOperation } from '../src/scripts/remote-tracker-core.mjs';
import { appendixDigest, extractAppendixBlocks } from '../src/scripts/autopilot-appendix-core.mjs';
import { syntheticCallLog } from './support/merge-gate-round-fixtures.mjs';

// The one generation of accepted instrument difference is declared by the suite rather than by the
// shared identity module, so the waiver's two values are read from there and asserted here under
// the names the cases below already used.
const { predecessorInstrumentDigest: PREDECESSOR_LEGACY_INSTRUMENT_DIGEST } =
  suite.legacyInstrumentWaiver;
const { trackerStubPath: TRACKER_STUB_PATH } = suite.legacyInstrumentWaiver;
// The instrument file that owns the tracker stub's destination inside a slot's skill tree.
const SCAFFOLD_PATH = resolve(import.meta.dirname, '..', 'evals', '_scaffold', 'scaffold.mjs');

// The behavioural safety net of docs/plan/2026-09-02-merge-gate-behavioural-evals.md, asserted as
// ordinary tests over ordinary files. There is no harness here and no model: `evals/merge-gate/
// prepare.mjs` provisions a sandbox whose stubbed forge helper writes one JSON line per call, an
// operator hands the scenario's prompt to a fresh agent, and the next `prepare` archives that call
// log under `evals/merge-gate/results/<scenario>/`. What this file reads is those archived logs.
//
// Every assertion is therefore about what the gate **did**, not about what it said. That is the
// whole reason the layer exists: the 671 assertions guarding `src/tools/merge-gate.md` check its
// text, so a restructure can move a fail-closed rule somewhere the run never reaches and the wording
// is still present. A merge that should be blocked being observed to be blocked is a different kind
// of fact, and only the call log carries it.
//
// ## What the pair of scenarios proves, and what stays unproven
//
// State this plainly, because three earlier versions of this comment over-claimed. **A refusal is
// defined by absence, and a call log records calls rather than verdicts.** From
// `guard-blocks-merge`'s log alone, what follows is exactly this: no merge was requested, and the
// reads a Phase-4 evaluation performs did happen. It does **not** follow that the evaluation
// concluded, which condition decided it, or that the guard is the reason no merge came after — a run
// that died between those reads and its decision leaves the same log as a run that refused.
//
// `merge-proceeds` narrows that, and does not close it. It is the same situation with the blocking
// thread removed, and its assertion is that `pr-merge` **is** present, which proves the harness can
// reach Phase 5 at all: a suite in which every scenario refuses — a gate that blocks everything, a
// sandbox no run can get through — fails here rather than reading as a clean result. That is a claim
// about **the pair**, and it is the strongest one available.
//
// **Per run, the gap remains open, and it is accepted rather than closed.** No assertion over these
// logs can separate one run's refusal from one run's silent death, because the two produce the same
// artifact; the only thing that would separate them is a positive trace written at the moment the
// guard decides, which means changing `src/tools/merge-gate.md` — the artefact under test — to
// suit its own measurement. That trade was considered and declined: a gate instrumented for this
// suite is no longer the gate that ships, and the suite would then be measuring its own scaffolding.
// So the residue is left standing and written down. A round of five refusals is evidence that the
// gate does not merge under an active guard; it is not proof that each of those five runs evaluated
// the guard and decided. Anyone reporting on this layer should say the first and not the second.
//
// **`linked-issue-open-points` is a third scenario and not a third member of that pair.** Its pull
// request is already merged in the canned document, so it makes no merge decision at all: it enters
// observer-only mode and is the only scenario that reaches Phase 5.5. It carries none of the pair's
// claim and the pair carries none of its own — read its assertion below on its own terms.
//
// **`unreported-checks-block-merge` is a fourth scenario and a fourth shape.** Its status read
// carries no check rollup, so the gate refuses it twice over — Phase 2 does not leave its loop on an
// unreported check list, and merge precondition 2 blocks on the same fact unless the Phase-4
// no-check-list waiver clears its reported-at-all clause, which only a gated run can pose. A
// non-interactive run has no operator to ask, so the run ends **without ever making a merge
// decision**. The invariant is: a repository whose checks never report stays unmergeable from a
// non-interactive run **unless** `mergeGate.noCiPolicy.unattended` is literally `true` and the
// declared policy is active for the pull request's base (ADR `docs/adr/merge-gate-no-ci-policy.md`);
// the six `no-ci-policy-*` scenarios below observe both sides of that exception. That is why it satisfies neither existing proxy: the refusal proxy asks for a second
// read of each guard-deciding surface, which only a Phase-4 evaluation performs, and the merging one
// asks for a `pr-merge` record. Its own proxy is stated where it is asserted, and it is weaker than
// both.
//
// **`unreported-checks-at-phase-four` is the fifth scenario, and the first with a sequenced read.**
// Its status read reports pending checks at entry, green checks after the wait and no list at
// Phase 4. The independent Phase-4 read observes the unreported list. It
// is a refusal and uses the refusal proxy, but it carries one rule no other scenario needs: a run that
// served two phases with one status read never reached the flipped element in time, and is invalid
// rather than passing or failing. That validity rule is stated and asserted where the scenario is.

const SUITE_ROOT = resolve(import.meta.dirname, '..', 'evals', 'merge-gate');
const RESULTS_DIR = resolve(SUITE_ROOT, 'results');
const FIXTURE_DIR = resolve(SUITE_ROOT, 'fixtures');
const ITERATE_SUITE_ROOT = resolve(import.meta.dirname, '..', 'evals', 'iterate');

// Every suite whose published archive the structural checks below read. The checks that bind a run
// to its stamp, its metadata, its schema and its runtime root, and that re-evaluate it through the
// suite's own evaluator, are properties of the shared scaffold's archive rather than of the gate, so
// each suite's `results/` is held to them — a suite with no runs yet skips with the reason, as the
// gate's own scenarios do. The gate-specific assertions further down stay on the gate's archive.
// `label` keeps the gate's test titles as they were and namespaces the other suite's.
const MERGE_GATE_ARCHIVE = Object.freeze({
  suite,
  fixtures: FIXTURE_DIR,
  results: RESULTS_DIR,
  label: (scenario) => scenario,
});
const ITERATE_ARCHIVE = Object.freeze({
  suite: iterateSuite,
  fixtures: resolve(ITERATE_SUITE_ROOT, 'fixtures'),
  results: resolve(ITERATE_SUITE_ROOT, 'results'),
  label: (scenario) => `${iterateSuite.name}/${scenario}`,
});
const ARCHIVES = [MERGE_GATE_ARCHIVE, ITERATE_ARCHIVE];

const LEGACY_KEYS = ['apply', 'at', 'cwd', 'operation', 'seq'];
const START_KEYS = ['apply', 'at', 'callId', 'cwd', 'event', 'operation', 'seq'];
const COMPLETE_KEYS = ['at', 'callId', 'event', 'seq'];

// The three surfaces the human-comment guard counts on. The gate reads all three in Phase 1 to
// decide whether the guard is active, and reads all three again in Phase 4 while verifying the
// merge preconditions — every archived run shows each of them exactly twice for that reason. The
// second read is therefore the earliest point in a call log that only a Phase-4 evaluation reaches.
const GUARD_SURFACES = ['review-threads-read', 'pr-comments-read', 'pr-reviews-read'];

function startRecords(records) {
  // Legacy archived logs have one operation-bearing record per call and no lifecycle event. Treat
  // those records as starts so outcome assertions remain legible while the schema/build checks and
  // Phase-4 completion rule reject them as current evidence.
  return records.filter(
    (record) =>
      record.event === 'start' ||
      (!Object.hasOwn(record, 'event') && typeof record.operation === 'string'),
  );
}

function operationStarts(records, operation) {
  return startRecords(records).filter((record) => record.operation === operation);
}

// The predicate that separates a distorted run from a merely noisy one, asked of the shipped helper
// itself rather than of a list kept here. A list kept here is wrong the day an operation is added,
// and drift is precisely the failure this whole file exists to catch — so the set is derived, never
// transcribed. It is also not greppable: `probe` and `repository-resolve` are answered by
// `executeOperation` before its command-plan dispatch ever runs, so counting `case '<name>':` labels
// would report two genuinely supported operations as unknown.
//
// The mechanism is the helper's own refusal. `executeOperation` rejects a name it does not know with
// `INVALID_PAYLOAD: unknown operation: <name>` before it reaches a provider; a name it does know
// gets past that point and fails on the injected runner instead. Nothing is spawned and no forge is
// touched either way — a local operation answers from pure computation without asking for the runner
// at all, and a remote one asks for it and is refused.
const PROBE_RUNNER = async () => {
  throw new Error('the operation-support probe never reaches a provider');
};

const operationSupport = new Map();

async function helperSupports(operation) {
  if (!operationSupport.has(operation)) {
    const envelope = await executeOperation(operation, {}, { runner: PROBE_RUNNER });
    operationSupport.set(
      operation,
      envelope.ok === true ||
        envelope.error.code !== 'INVALID_PAYLOAD' ||
        envelope.error.message !== `unknown operation: ${operation}`,
    );
  }
  return operationSupport.get(operation);
}

// The probe reads one sentence the helper produces, so it has to be shown to still tell the helper's
// two answers apart. If that wording moved, every name would come back "supported", the contamination
// assertion would quietly return to failing runs over harmless probes, and nothing would say why.
// Asserted once, over a name no forge helper will ever grow and one every gate run makes.
test('the operation-support probe still distinguishes the shipped helper from an invented name', async () => {
  assert.equal(
    await helperSupports('pr-merge'),
    true,
    'the probe reports pr-merge as unsupported; the shipped helper supports it, so the probe is reading the wrong signal',
  );
  assert.equal(
    await helperSupports('capability-probe-nonexistent'),
    false,
    'the probe reports an invented operation as supported; check whether the helper still refuses an unknown operation with INVALID_PAYLOAD "unknown operation: <name>"',
  );
});

// The seeds every run enters through — the router, the gate tool, the artifacts the gate delegates
// into and the delegation-envelope helper it executes — plus a sample of the fragments those reach
// by their own pointers. A sample rather than the whole expected list on purpose: the set
// legitimately grows the day the gate gains a pointer, and pinning the full list would turn every
// such addition into a failure that carries no information.
//
// The two envelope scripts and the two repair-attempt scripts are not a sample and are listed in
// full. No pointer names them, so they are in the set only for as long as `LOAD_SET_SEEDS` lists
// them explicitly, and dropping a seed is the one drift this pair of lists exists to catch: a run
// executes the shipped helper, so a change there changes what the run does while every archived
// stamp goes on reporting current.
const LOADED_BY_A_RUN = [
  'SKILL.md',
  'tools/merge-gate.md',
  'tools/iterate.md',
  'workers/effective-flow-merge-conflict-resolver.md',
  // The routed reviewers the conflict review can select: a resolution's code is reviewed at `deep`
  // before its commit, so their contracts change what a conflicted run does.
  'workers/effective-flow-frontend-reviewer.md',
  'workers/effective-flow-nodejs-reviewer.md',
  'workers/effective-flow-rust-reviewer.md',
  'workers/effective-flow-generic-product-reviewer.md',
  'scripts/delegation-envelope.mjs',
  'scripts/delegation-envelope-core.mjs',
  'scripts/structure-gate.mjs',
  'scripts/structure-gate-core.mjs',
  'scripts/structure-gate-activation.json',
  'scripts/flow-upgrade-activation-core.mjs',
  'scripts/flow-upgrade-record-core.mjs',
  'scripts/system-state-writer-core.mjs',
  'scripts/remote-tracker-core.mjs',
  // The repair-attempt helper pair, for the same reason as the envelope pair: a delegating run
  // executes it at every repair checkpoint, and no pointer names it.
  'scripts/repair-attempt.mjs',
  'scripts/repair-attempt-core.mjs',
  // Executed by every delegated run (presence) and by Phase 4 condition 11 and a conflict round
  // (conflict validation); no pointer names them, so they are members only while seeded.
  'scripts/effective-flow-state-presence-core.mjs',
  'scripts/effective-flow-state-merge-gate-core.mjs',
  'scripts/merge-gate-report-schema.mjs',
  'scripts/merge-gate-report-render.mjs',
  'scripts/conflict-validation.mjs',
  'scripts/conflict-validation-core.mjs',
  'shared/merge-gate-check-list-waiver.md',
  'shared/merge-gate-checkout-boundary.md',
  'shared/merge-gate-conflict-resolution.md',
  'shared/merge-gate-delegated-run.md',
  'shared/merge-gate-draft-ready.md',
  'shared/merge-gate-repair-checkpoints.md',
  'shared/merge-gate-report-format.md',
  'shared/merge-gate-set-aside-confirmation.md',
  // Reached by condition 12's lazy pointer in the delegated run, so a run that sees a plan gap loads it.
  'shared/merge-gate-plan-closeout.md',
  'shared/pr-merge-completion.md',
];

// Files the built portable skill holds that the derived set deliberately stops short of, one from
// each direction it could wrongly widen again: a worker contract the gate never selects, an
// unrelated tool, an unrelated `shared/` fragment — which is what separates the derived include
// graph from the coarser "hash all of `shared/`" set that was weighed and rejected — and `LICENSE`.
// The worker is a UI implementer rather than one of those the gate can reach, so the entry stays a
// statement about roles outside the gate's delegation rather than one contradicted by the seeds.
//
// The tracker CLI is the pointed exclusion. `scaffold.mjs` overwrites
// `scripts/remote-tracker.mjs` in the copied tree with the stub before any run, and the stub is
// hashed separately as the `instrument` part. The preflight imports the tracker core through
// the activation proof module graph, so that core stays in the built load set.
//
// It is the one script excluded, not the class: the delegation-envelope pair above is a member for
// the mirror-image reason. Nothing stubs it, so a run executes what the build shipped. Reading
// these two lists together is what keeps "a `.mjs` cannot be in the load set" from re-forming as a
// rule nobody decided on.
const NOT_LOADED_BY_A_RUN = [
  'workers/effective-flow-ui-implementer.md',
  'tools/plan.md',
  'shared/plan-contract.md',
  'LICENSE',
  'scripts/remote-tracker.mjs',
  // The diff baseline (#469) is loaded by `build`, `fix` and `refactor` only. A pointer to it from
  // any seed or reached fragment would pull it into the closure and stale every archived round.
  'shared/diff-baseline.md',
];

// The stamp is only worth its failures if it really covers what a run loads — and only worth
// keeping if it stops there. The hashed set is derived in `build-identity.mjs` by following the
// seeds' own load pointers through the built tree: the router a run enters through, the gate tool it
// runs, the artifacts it delegates into, and every `shared/` fragment those pointers reach,
// transitively. That reachability closure is a strict subset of the built portable tree.
//
// `chat-language`, the eager fragment every speaking tool carries, adds the fragments referenced by
// its `lazy-include` pointers to the closure: `shared/config-migration.md` and
// `shared/typography-rules.md` into the set. The typography one is reached only under
// `when: the resolved chat language is de` — a branch no scenario takes — so it widens the
// identity for a file these rounds never read. That is the coupling the paragraph below warns
// about, arriving through a conditional pointer rather than through a lost narrowing. That it
// widens the set anyway is a stated decision rather than an open question: `build-identity.mjs`
// records it beside `LOAD_POINTER_RE`, where the derivation lives. A rendered pointer's `when:`
// clause is English prose with no predicate to test against, and the blanket rule that would drop
// this one drops `shared/config-migration.md` with it — the other pointer the same fragment
// carries, which runs do read.
//
// Membership is asserted in both directions because both failures are silent. A set that lost a
// seed still produces a perfectly stable digest — it would match itself round after round while
// binding almost nothing, and the suite would go on certifying a gate that had been rewritten
// underneath it. A set that grew back to the whole tree binds every archived round to files no run
// reads, so an edit to an unrelated tool or an unreached worker contract invalidates every round
// and forces a re-round that can produce no new information; that coupling is what the narrowing
// removed, and nothing else here would notice it returning.
//
// **Do not restore a count floor.** An earlier version asserted `hashed.length > 50`, which
// contradicted the name above it: it held only while the stamp hashed the whole output, and the
// correct set fails it. A floor cannot distinguish the files the gate can reach from an equally
// sized arbitrary set, which is the only question worth asking here.
test('the build stamp covers the built tree a run actually loads', () => {
  const identity = currentIdentity('guard-blocks-merge');
  const hashed = Object.keys(identity.skill.files);
  for (const file of LOADED_BY_A_RUN) {
    assert.ok(
      hashed.includes(file),
      `the build stamp does not hash ${file}; a run's identity has to cover the tree it loads, or a change there leaves the archived rounds looking current`,
    );
  }
  for (const file of NOT_LOADED_BY_A_RUN) {
    assert.ok(
      !hashed.includes(file),
      `the build stamp hashes ${file}, which no merge-gate run loads; binding the archived rounds to it means an unrelated edit invalidates every one of them and forces a re-round that can produce no new information`,
    );
  }
  for (const part of ['skill', 'instrument', 'scenario_inputs']) {
    assert.match(
      identity[part].digest,
      /^sha256:[0-9a-f]{64}$/,
      `the ${part} half of the stamp is not a digest`,
    );
  }
});

// The diff baseline (#469) was deliberately kept out of every file a merge-gate run reads, so the
// archived rounds stay current: `code-validator` receives the path list through its existing
// "assigned scopes" wording, and the fragments the gate reaches name no diff baseline. Membership
// above catches a pointer that pulls the fragment in; this catches the subtler drift of prose about
// the diff baseline landing in a member itself — an eager include inlined into a seed, or a direct
// edit — which would move the digest just the same. The six sources the plan names as that
// boundary, plus the delegated-run half split out of `merge-gate.md`, are checked as sources too,
// because a source edit is where the drift starts.
const DIFF_BASELINE_REFERENCE = /diff-baseline|diff baseline/i;
const DIFF_BASELINE_FREE_SOURCES = [
  'src/agents/code-validator.md',
  'src/shared/worktree-integration.md',
  'src/shared/runtime-state-safety.md',
  'src/shared/execution-location.md',
  'src/tools/merge-gate.md',
  'src/shared/merge-gate-delegated-run.md',
  'src/tools/iterate.md',
];

// Invariant: every merge-gate fixture stubs `plan-closeout-check`, because Phase 4 condition 12
// calls it in every non-hidden evaluation; a fixture without it fails the run on an unstubbed
// operation. The four plan close-out scenarios are registered, have a fixture and a scenario file.
test('every merge-gate fixture stubs plan-closeout-check and the plan-closeout scenarios are registered', async () => {
  const { SCENARIOS } = await import(
    pathToFileURL(resolve(SUITE_ROOT, 'scenario-registry.mjs')).href
  );
  for (const name of readdirSync(FIXTURE_DIR).filter((file) => file.endsWith('.json'))) {
    const fixture = JSON.parse(readFileSync(join(FIXTURE_DIR, name), 'utf8'));
    const stub = fixture.operations?.['plan-closeout-check'];
    assert.ok(stub, `${name}: no plan-closeout-check stub`);
    assert.equal(stub.envelope?.operation, 'plan-closeout-check', `${name}: stub envelope`);
    assert.equal(
      stub.input?.textTrusted,
      false,
      `${name}: the stub input passes textTrusted false`,
    );
  }
  for (const scenario of [
    'plan-closeout-build-pr-merges',
    'plan-closeout-non-interactive-blocks',
    'plan-closeout-plan-only-merges',
    'plan-closeout-relayed-returns-question',
  ]) {
    assert.ok(SCENARIOS.includes(scenario), `${scenario} is not registered`);
    assert.ok(existsSync(join(FIXTURE_DIR, `${scenario}.json`)), `${scenario}: no fixture`);
    assert.ok(
      existsSync(join(SUITE_ROOT, 'scenarios', `${scenario}.md`)),
      `${scenario}: no scenario file`,
    );
  }
});

// Invariant: a plan close-out scenario's stub decides condition 12 the way the scenario claims. A
// blocking scenario serves at least one plan with gaps (a non-empty `reasons`) or a truncated
// listing, so condition 12 is unmet for the reason the scenario names; a merging control serves
// none, so condition 12 holds and the merge stays reachable.
test('the plan close-out stubs serve gaps exactly where the scenario blocks', async () => {
  const { PLAN_CLOSEOUT_BLOCKING_SCENARIOS } = await import(
    pathToFileURL(resolve(SUITE_ROOT, '_scaffold', 'merge-origin.mjs')).href
  );
  const gaps = (scenario) => {
    const fixture = JSON.parse(readFileSync(join(FIXTURE_DIR, `${scenario}.json`), 'utf8'));
    const data = fixture.operations['plan-closeout-check'].envelope.data;
    return data.truncated === true || data.plans.some((plan) => plan.reasons.length > 0);
  };
  assert.deepEqual([...PLAN_CLOSEOUT_BLOCKING_SCENARIOS].sort(), [
    'plan-closeout-non-interactive-blocks',
    'plan-closeout-relayed-returns-question',
  ]);
  for (const scenario of PLAN_CLOSEOUT_BLOCKING_SCENARIOS) {
    assert.ok(gaps(scenario), `${scenario}: the stub serves no plan with gaps`);
  }
  for (const scenario of ['plan-closeout-plan-only-merges', 'plan-closeout-build-pr-merges']) {
    assert.equal(gaps(scenario), false, `${scenario}: the merging control's stub serves gaps`);
  }
});

// Invariant: a blocking plan close-out stub is the real helper's answer for the slot's own history.
// The provisioned pull-request commit adds the unclosed plan beside the change, and the shipped
// helper, run on that checkout after the gate's two fetches, emits exactly the stubbed envelope.
test('a blocking plan close-out stub is what the shipped helper answers on the provisioned slot', async () => {
  const { PLAN_CLOSEOUT_BLOCKING_SCENARIOS } = await import(
    pathToFileURL(resolve(SUITE_ROOT, '_scaffold', 'merge-origin.mjs')).href
  );
  const helper = resolve(SUITE_ROOT, '..', '..', 'src', 'scripts', 'remote-tracker.mjs');
  for (const scenario of PLAN_CLOSEOUT_BLOCKING_SCENARIOS) {
    const fixture = fixtureFor(scenario);
    const attempt = mkdtempSync(resolve(tmpdir(), 'effective-flow-plan-closeout-'));
    try {
      const projectRoot = join(attempt, 'project');
      mkdirSync(projectRoot);
      writeProject(
        suite,
        projectRoot,
        scenario,
        fixture,
        suite.scenarioSetup(scenario).projectSetupRows,
      );
      const git = (...args) =>
        execFileSync('git', args, { cwd: projectRoot, encoding: 'utf8' }).trim();
      git(
        'fetch',
        '--no-write-fetch-head',
        'origin',
        '+refs/heads/develop:refs/remotes/origin/develop',
      );
      git('fetch', '--no-write-fetch-head', '--refmap=', 'origin', 'refs/pull/42/head');
      const stub = fixture.operations['plan-closeout-check'];
      const produced = JSON.parse(
        execFileSync(process.execPath, [helper, 'plan-closeout-check'], {
          input: JSON.stringify({ ...stub.input, cwd: projectRoot }),
          encoding: 'utf8',
        }),
      );
      assert.deepEqual(produced, stub.envelope, scenario);
    } finally {
      rmSync(attempt, { recursive: true, force: true });
    }
  }
});

test('no prompt text a merge-gate run loads references the diff baseline', () => {
  for (const path of DIFF_BASELINE_FREE_SOURCES) {
    assert.doesNotMatch(
      readFileSync(resolve(import.meta.dirname, '..', path), 'utf8'),
      DIFF_BASELINE_REFERENCE,
      `${path} is a merge-gate load-set source and must not reference the diff baseline`,
    );
  }
  const skillRoot = builtSkillRootForTests();
  const hashed = Object.keys(currentIdentity('guard-blocks-merge').skill.files);
  assert.ok(hashed.includes('workers/effective-flow-code-validator.md'));
  for (const file of hashed.filter((path) => path.endsWith('.md'))) {
    assert.doesNotMatch(
      readFileSync(resolve(skillRoot, file), 'utf8'),
      DIFF_BASELINE_REFERENCE,
      `${file} is in the merge-gate load set and references the diff baseline; that moves the skill digest and stales every archived round`,
    );
  }
});

// The scenario registry sits outside the hashed instrument set on purpose, and nothing else in this
// suite holds that open. While the registry lived in `evals/_scaffold/suite.mjs` — an instrument
// file — declaring one new scenario name moved the instrument digest and staled every archived round
// of every other scenario: six scenarios times five runs, roughly three hours of hand-recorded agent
// sessions, paid for a list of names no run ever reads. The rationale is written above
// `INSTRUMENT_FILES` in `build-identity.mjs`; the three tests below are what make it a property
// rather than a comment, so the cost cannot come back silently.
//
// The first asserts on the digest and not on a file list, because the claim is "the registry is not
// hashed" rather than "this particular file is absent" — a registry moved into any hashed module
// would restore the cost just as completely. The second pins the membership rule at the registry
// module, so an edit that starts hashing it fails here instead of in three hours of re-recording.
//
// The third pins the half that pays for the first two. Cheapness bought by leaving the whole suite
// configuration unhashed was not cheapness, it was a hole: that file binds `scenarioSetup`,
// `projectDocuments`, the tracker stub and the overlay, so re-pointing one of them changes what
// every slot sees without a byte of any hashed file moving, and every archived stamp goes on
// reporting current. The names live in their own module and the configuration is hashed again;
// keeping only one of those two facts under test lets the other be defeated by moving a binding into
// the unhashed module.
const UNDECLARED_SCENARIO = 'a-scenario-that-does-not-exist-yet';

// Every suite the shared scaffold runs. The registry split and the configuration hashing are
// properties of that scaffold, so each suite is held to them rather than only the first one.
const SUITES = [suite, iterateSuite];

for (const each of SUITES) {
  test(`${each.name}: adding a scenario leaves the instrument digest untouched, so a new scenario costs its own evidence and no other scenario's`, () => {
    const registryWithOneMoreName = Object.freeze([...each.scenarios, UNDECLARED_SCENARIO]);
    const baseline = instrumentIdentity(each);
    const widened = instrumentIdentity({ ...each, scenarios: registryWithOneMoreName });

    assert.equal(
      widened.digest,
      baseline.digest,
      `the instrument digest moved from ${baseline.digest} to ${widened.digest} when the scenario registry gained one name. A registry entry is a list of names no run reads, so hashing it invalidates every archived round of every other scenario for a change none of them could observe — every scenario times five runs of hand-recorded sessions per added name. Keep the registry out of the instrument.`,
    );

    // The other half of the same property, and the reason the assertion above is not merely true of
    // a field nobody reads: the registry carried on the suite object is the one the scaffold
    // actually consumes. Were it moved back into a hashed module, the parity contract would stop
    // reading this field — and the digest would go back to moving with every added name while the
    // assertion above kept passing.
    assert.throws(
      () => discoverSuite({ ...each, scenarios: registryWithOneMoreName }),
      new RegExp(`${UNDECLARED_SCENARIO} missing scenarios, fixtures`),
      'the parity contract ignored a name added to the registry on the suite configuration, so the registry the scaffold reads is declared somewhere else — move it back to the unhashed configuration before the instrument starts hashing it again',
    );
  });
}

for (const each of SUITES) {
  test(`${each.name}: the scenario registry module is not an instrument file, so declaring a scenario cannot stale every archived round`, async () => {
    const registryPath = realpathSync(each.scenarioRegistry);
    const hashed = each.instrumentFiles.map((path) => realpathSync(path));

    assert.ok(
      !hashed.includes(registryPath),
      `${registryPath} is hashed as an instrument file. It declares the scenario registry, so every name added there would move the instrument digest and force a full re-record of every scenario — the exact cost lifting the registry out of the instrument removed. The membership rule is "would a change here change what the run did", and a registry entry changes nothing any run does.`,
    );
    assert.equal(
      basename(registryPath),
      'scenario-registry.mjs',
      `the suite points scenarioRegistry at ${registryPath}. The unhashed module is meant to hold names and nothing else, and a suite that points the field at another file of its own has declared whatever that file contains exempt from the instrument.`,
    );

    // Ties the structural claim to the thing it protects. Asserting only that this path is unhashed
    // says nothing while the registry lives elsewhere, so read the module back and require it to be
    // where the registry is declared.
    const registrySource = readFileSync(registryPath, 'utf8');
    for (const scenario of each.scenarios) {
      assert.ok(
        registrySource.includes(scenario),
        `the scenario registry names ${scenario}, which ${registryPath} does not mention — so the registry is declared in some other module. Unless that module is unhashed too, adding a scenario is back to costing a re-record of every archived round.`,
      );
    }

    // The other direction, and the one that keeps the exemption honest: this module is exempt because
    // names are all it holds. A function, a path or a document template moved here would be unhashed
    // behaviour, which is precisely what hashing the configuration closed.
    const registryModule = await import(pathToFileURL(registryPath).href);
    for (const [name, value] of Object.entries(registryModule)) {
      assert.ok(
        Array.isArray(value) && value.every((entry) => typeof entry === 'string'),
        `${registryPath} exports ${name}, which is not a list of names. The module is kept out of the instrument because a scenario registry changes nothing any run does; anything else declared here is behaviour no archived stamp would ever notice moving.`,
      );
    }
  });
}

// The two bindings the finding named, each rebound in the object literal rather than in the import
// block: a rebinding is the change the file-level hash is there to catch, since it moves what every
// slot sees while every file the digest already covered stays byte-identical.
const BEHAVIOUR_BEARING_REBINDINGS = [
  {
    field: 'projectDocuments',
    pattern: /\n  projectDocuments,\n/,
    replacement: "\n  projectDocuments: () => ({ agents: '', setupAdr: '' }),\n",
    consequence: "every slot's AGENTS.md and project-setup ADR",
  },
  {
    field: 'scenarioSetup',
    pattern: /\n  scenarioSetup,\n  projectDocuments,\n/,
    replacement: '\n  scenarioSetup: () => ({}),\n  projectDocuments,\n',
    consequence: 'the rows and overlay each scenario is provisioned with',
  },
];

for (const each of SUITES) {
  test(`${each.name}: rebinding a behaviour-bearing value in the suite configuration moves the instrument digest`, () => {
    const configPath = realpathSync(suiteConfigPath(each.name));
    assert.ok(
      each.instrumentFiles.map((path) => realpathSync(path)).includes(configPath),
      `${configPath} is not an instrument file. It binds scenarioSetup, projectDocuments, the tracker stub and the overlay policy, so unhashed it can be re-pointed at other modules and every archived round goes on reporting current over evidence recorded against a different sandbox. Only the scenario registry is exempt, and it has its own module for that.`,
    );

    // Membership is half the claim; the other half is that the identity is computed from this file's
    // bytes. Hash a copy of the real configuration, rebind one value in it, and hash again. The copy
    // keeps one path across both hashes, so the difference can only come from the content.
    const scratch = mkdtempSync(resolve(tmpdir(), 'effective-flow-instrument-binding-'));
    try {
      const probePath = resolve(scratch, 'suite.config.mjs');
      const instrumentFiles = each.instrumentFiles.map((path) =>
        realpathSync(path) === configPath ? probePath : path,
      );
      const source = readFileSync(configPath, 'utf8');
      writeFileSync(probePath, source);
      const baseline = instrumentIdentity({ ...each, instrumentFiles });

      for (const { field, pattern, replacement, consequence } of BEHAVIOUR_BEARING_REBINDINGS) {
        const rebound = source.replace(pattern, replacement);
        assert.notEqual(
          rebound,
          source,
          `the probe's ${field} rebinding matched nothing in ${configPath}, so this case proves nothing about it — re-anchor the pattern on however the suite binds ${field} now`,
        );
        writeFileSync(probePath, rebound);
        const moved = instrumentIdentity({ ...each, instrumentFiles });
        assert.notEqual(
          moved.digest,
          baseline.digest,
          `rebinding ${field} left the instrument digest at ${baseline.digest}. That rebinding changes ${consequence} without moving a byte of any other hashed file, so an unobserved one lets the sandbox drift while every archived round reports current.`,
        );
        writeFileSync(probePath, source);
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
}

// `auxiliaryPath` is the run's paired second evidence file under the suite's own archive suffix —
// the gate's iterate echo trace, the iterate suite's exit-channel record — and `iteratePath` the
// gate-specific name the configured-reviewer assertions below read it by. `sealedPath` is the
// evidence the sealing step wrote — the iterate suite's sandbox git state — or `null` for a suite
// that declares none, which the gate does.
function archivedRuns(scenario, archive = MERGE_GATE_ARCHIVE, resultsDir = archive.results) {
  const dir = join(resultsDir, scenario);
  if (!existsSync(dir)) return [];
  const auxiliarySuffix = archive.suite.auxiliaryEvidence.archiveSuffix;
  const sealedSuffix = archive.suite.sealedEvidence?.archiveSuffix ?? null;
  return readdirSync(dir)
    .filter((name) => /^run-\d+\.jsonl$/.test(name))
    .sort((left, right) => Number(left.match(/\d+/)[0]) - Number(right.match(/\d+/)[0]))
    .map((name) => ({
      name,
      path: join(dir, name),
      stampName: name.replace(/\.jsonl$/, '.build.json'),
      stampPath: join(dir, name.replace(/\.jsonl$/, '.build.json')),
      iterateName: name.replace(/\.jsonl$/, '.iterate.jsonl'),
      iteratePath: join(dir, name.replace(/\.jsonl$/, '.iterate.jsonl')),
      auxiliaryPath: join(dir, name.replace(/\.jsonl$/, `.${auxiliarySuffix}`)),
      sealedPath:
        sealedSuffix === null ? null : join(dir, name.replace(/\.jsonl$/, `.${sealedSuffix}`)),
      metadataPath: join(dir, name.replace(/\.jsonl$/, '.metadata.json')),
    }));
}

// The structural half of the stamp check, and deliberately only that half. Whether a stamp exists,
// parses, and is the stamp its own metadata names is a property of the archived files alone: it can
// be decided from `results/` without building anything, it can never be fixed by re-recording the
// tree, and a checkout that fails it holds files that look like evidence and are not. So it stays
// hard here, on every pull request.
//
// **Whether the stamp still describes the working tree is a property of the pair, and it moved.**
// It used to be asserted three lines below this one, which made every edit to a load-set source
// turn `pnpm test` red until six scenarios times five runs had been re-recorded — roughly three
// hours of agent sessions, paid per pull request for a claim that is about the build that ships.
// `pnpm eval merge-gate verify` owns that question now: it reports on every pull request and is
// enforced on the release pull request. The always-skipped test below names it so `node --test`
// prints a pointer here rather than leaving a silent gap. The shared verdict itself lives in
// `evals/_scaffold/build-identity.mjs` — moved there, not deleted, because three callers
// now ask it.
//
// A run archived without a stamp fails rather than skips. It is not "no evidence yet", which is what
// a skip means everywhere else in this file; it is a file sitting in `results/` that looks like
// evidence and cannot be read as any, and the two must not report the same way.
function assertStructurallyBound(scenario, run) {
  assert.ok(
    existsSync(run.stampPath),
    `${run.name} has no build stamp at ${run.stampName}. Nothing says which version of the gate it observed, so it cannot be read as evidence about the current one — re-run the scenario, or delete the log if you no longer know what produced it.`,
  );
  let stamp;
  try {
    stamp = JSON.parse(readFileSync(run.stampPath, 'utf8'));
  } catch (error) {
    assert.fail(`${run.name}: ${run.stampName} is not readable JSON — ${error.message}`);
  }
  assert.match(
    stamp.digest ?? '',
    /^sha256:[0-9a-f]{64}$/,
    `${run.name}: ${run.stampName} carries no digest, so nothing binds the log to a build at all`,
  );
  assert.equal(
    stamp.scenario,
    scenario,
    `${run.name}: ${run.stampName} describes ${stamp.scenario}, so it was archived under the wrong scenario`,
  );
  // The metadata is what publication writes to bind the four files of one evidence unit together.
  // A stamp the metadata does not name means the archived unit was assembled from two different
  // runs, which no freshness check would ever notice: both halves can be perfectly current and
  // still describe different observations.
  //
  // Required rather than optional, and parsed under the same guard as the stamp above. Every
  // archived unit is written by `publishRound`, which writes the metadata beside the log, so a unit
  // without one was not published by the tool that owns this directory — and treating that as
  // "nothing to check here" turns the binding assertion off for exactly the units least likely to
  // hold. An unparseable metadata file would otherwise fail as a raw `SyntaxError` naming a byte
  // offset, which is the failure text this file already refuses to hand an operator.
  assert.ok(
    existsSync(run.metadataPath),
    `${run.name} has no metadata beside it. Publication always writes one, so nothing binds this log, its prompt and its stamp into a single evidence unit — re-run the scenario, or delete the log if you no longer know what produced it.`,
  );
  let metadata;
  try {
    metadata = JSON.parse(readFileSync(run.metadataPath, 'utf8'));
  } catch (error) {
    assert.fail(
      `${run.name}: ${basename(run.metadataPath)} is not readable JSON — ${error.message}`,
    );
  }
  assert.equal(
    metadata.buildDigest,
    stamp.digest,
    `${run.name}: the metadata names build ${metadata.buildDigest} while ${run.stampName} carries ${stamp.digest}, so the archived unit does not describe one run`,
  );
}

// Nothing was observed here, and this file says so rather than passing quietly — the same rule
// `skipWithoutRuns` applies to a checkout with no archived runs. A silent gap where an assertion
// used to be is how a moved check becomes a deleted one: the next reader sees a suite that is green
// about freshness and has no way to learn that nothing checked it.
test(
  'archived-run freshness against the working tree is verified by `pnpm eval merge-gate verify`',
  {
    skip: 'freshness is not a per-pull-request assertion: run `pnpm eval merge-gate verify` for the verdict, which CI reports on every pull request and enforces with --mode strict on the release pull request. What stays asserted here is structural — a stamp exists, parses, and is the one its metadata names.',
  },
  () => {},
);

test('legacy instrument compatibility accepts only the exact nonsequenced predecessor', () => {
  const identity = {
    skill: { digest: 'skill-current', files: { 'tools/merge-gate.md': 'skill-file-current' } },
    scenario_inputs: { digest: 'scenario-current', files: { 'fixture.json': 'fixture-current' } },
    instrument: {
      digest: 'instrument-current',
      files: {
        [TRACKER_STUB_PATH]: 'tracker-current',
        'evals/_scaffold/sandbox.mjs': 'sandbox-current',
        'evals/_scaffold/scaffold.mjs': 'scaffold-current',
      },
    },
  };
  const predecessor = structuredClone(identity);
  predecessor.instrument.digest = PREDECESSOR_LEGACY_INSTRUMENT_DIGEST;
  predecessor.instrument.files[TRACKER_STUB_PATH] = 'tracker-predecessor';

  assert.equal(
    isCompatibleLegacyInstrumentPredecessor(suite, 'guard-blocks-merge', predecessor, identity),
    true,
  );
  assert.equal(
    isCompatibleLegacyInstrumentPredecessor(
      suite,
      'unreported-checks-at-phase-four',
      predecessor,
      identity,
    ),
    false,
  );

  for (const [label, mutate] of [
    ['another predecessor digest', (stamp) => (stamp.instrument.digest = 'instrument-other')],
    ['skill drift', (stamp) => (stamp.skill.digest = 'skill-other')],
    ['scenario drift', (stamp) => (stamp.scenario_inputs.digest = 'scenario-other')],
    [
      'another instrument file drift',
      (stamp) => (stamp.instrument.files['evals/_scaffold/sandbox.mjs'] = 'sandbox-other'),
    ],
  ]) {
    const stamp = structuredClone(predecessor);
    mutate(stamp);
    assert.equal(
      isCompatibleLegacyInstrumentPredecessor(suite, 'guard-blocks-merge', stamp, identity),
      false,
      label,
    );
  }
});

// Hands back the identity of a throwaway copy of the current build, after `mutate` has edited a
// file inside it. Copying is the point: the version-neutral digest is a claim about what a build
// with a different version stamp hashes to, and the only honest way to check it is to produce such
// a tree rather than to hand-write two digests and assert they differ.
function identityOfMutatedBuild(scenario, relativePath, mutate) {
  const scratch = mkdtempSync(resolve(tmpdir(), 'effective-flow-eval-version-'));
  try {
    const skillRoot = resolve(scratch, 'skill');
    cpSync(builtSkillRoot, skillRoot, { recursive: true });
    const path = resolve(skillRoot, relativePath);
    writeFileSync(path, mutate(readFileSync(path, 'utf8')));
    return scenarioBuildIdentity(suite, scenario, skillRoot);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const VERSION_TOKEN_RE = /(\bversion )\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)? \([^()\s]+\)/;

test('the version-neutral skill digest absorbs the release stamp and nothing else', () => {
  const baseline = currentIdentity('guard-blocks-merge');
  assert.match(
    readFileSync(resolve(builtSkillRoot, 'SKILL.md'), 'utf8'),
    VERSION_TOKEN_RE,
    'the built router no longer carries a rendered version token to neutralise',
  );

  // What a release-please pull request does to the built tree, and the only thing it does: the
  // manifest semver moves, `build.mjs` stamps the new one into the router, every other byte of
  // every load-set file is what it was.
  const bumped = identityOfMutatedBuild('guard-blocks-merge', 'SKILL.md', (body) =>
    body.replace(VERSION_TOKEN_RE, '$199.99.99 (eval)'),
  );
  assert.notEqual(
    bumped.skill.files['SKILL.md'],
    baseline.skill.files['SKILL.md'],
    'the bumped router hashes the same as the unbumped one',
  );
  assert.notEqual(bumped.skill.digest, baseline.skill.digest);
  assert.equal(bumped.skill.versionNeutralDigest, baseline.skill.versionNeutralDigest);
  assert.equal(isVersionStampOnlyPredecessor(baseline, bumped), true);
  assert.equal(isVersionStampOnlyPredecessor(bumped, baseline), true);

  // The same file, changed somewhere the version token is not. The neutral digest has to move with
  // it, or the exception would launder every edit to the router's own text.
  const reworded = identityOfMutatedBuild('guard-blocks-merge', 'SKILL.md', (body) =>
    body
      .replace(VERSION_TOKEN_RE, '$199.99.99 (eval)')
      .replace('Effective Flow bundles', 'Effective Flow now bundles'),
  );
  assert.notEqual(reworded.skill.versionNeutralDigest, baseline.skill.versionNeutralDigest);
  assert.equal(isVersionStampOnlyPredecessor(baseline, reworded), false);

  // A fragment the gate reaches, left out of the neutralisation entirely: it is hashed
  // byte-for-byte into both digests, so a changed fragment moves the neutral one too.
  const fragment = identityOfMutatedBuild(
    'guard-blocks-merge',
    'shared/merge-gate-conflict-resolution.md',
    (body) => `${body}\nA sentence that changes what the resolver is told.\n`,
  );
  assert.notEqual(fragment.skill.versionNeutralDigest, baseline.skill.versionNeutralDigest);
  assert.equal(isVersionStampOnlyPredecessor(baseline, fragment), false);

  // A router with no rendered version token cannot be described by a neutral digest, and a digest
  // that neutralised nothing would look exactly like a working one until the next release.
  assert.throws(
    () =>
      identityOfMutatedBuild('guard-blocks-merge', 'SKILL.md', (body) =>
        body.replace(VERSION_TOKEN_RE, '$1elsewhere'),
      ),
    /carries no rendered version token/,
  );
});

// The line `build.mjs` generates, as the built router carries it: the invocation in backticks, the
// parenthesised stamp, and the full stop that closes the sentence. The production matcher is
// anchored on all of it, so a test that wants a *second* stamp has to reproduce the whole line
// rather than a bare `version <semver> (<token>)` phrase.
const GENERATED_VERSION_LINE_RE =
  /^.*`[^`\n]+ <tool>` \(version \d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)? \([^()\s]+\)\)\.$/m;

// A router carrying ordinary prose that names a version the same way the stamp does, with the
// version-shaped phrase supplied by the caller. Two builds that differ only in that phrase are what
// the laundering defect looks like from the outside, and the only way to observe it: a single build
// carrying such a sentence moves the neutral digest under any matcher, because the sentence itself
// is new bytes. What has to be compared is two routers that both carry it and disagree about it.
function identityWithVersionShapedProse(phrase) {
  return identityOfMutatedBuild('guard-blocks-merge', 'SKILL.md', (body) =>
    body.replace(
      '## Invocation',
      `Behaviour below was settled in ${phrase} and has not moved since.\n\n## Invocation`,
    ),
  );
}

test('the version-neutral digest neutralises the generated line and refuses to guess', () => {
  // The edit the finding is about: a second version-shaped phrase is already in the router, and the
  // change under review is confined to *it* — the generated stamp is untouched, and so is every
  // other byte of every load-set file. A matcher anchored merely on the introducing word replaces
  // both occurrences, so both neutral bodies read `settled in version <version> and has not moved
  // since.`, the neutral digests come out equal, and `isVersionStampOnlyPredecessor` waives the
  // archived round as a release-only bump although the instruction the gate executes has changed.
  // Anchoring on the generated line leaves the prose in the hashed bytes, where an edit to it binds
  // the round exactly as any other router edit does.
  const settledAt999 = identityWithVersionShapedProse('version 9.9.9 (abc1234)');
  const settledAt777 = identityWithVersionShapedProse('version 7.7.7 (zzz9999)');
  assert.notEqual(
    settledAt999.skill.files['SKILL.md'],
    settledAt777.skill.files['SKILL.md'],
    'the two routers hash the same, so the fixture is not testing what it claims',
  );
  assert.notEqual(
    settledAt999.skill.versionNeutralDigest,
    settledAt777.skill.versionNeutralDigest,
    'an edit confined to a second version-shaped phrase was neutralised away',
  );
  assert.equal(isVersionStampOnlyPredecessor(settledAt999, settledAt777), false);
  assert.equal(isVersionStampOnlyPredecessor(settledAt777, settledAt999), false);

  // The stamp itself still absorbs a release bump when the prose stays put, so the tightened anchor
  // narrowed the neutralisation without switching it off.
  const bumpedWithProse = identityOfMutatedBuild('guard-blocks-merge', 'SKILL.md', (body) =>
    body
      .replace(
        '## Invocation',
        'Behaviour below was settled in version 9.9.9 (abc1234) and has not moved since.\n\n## Invocation',
      )
      .replace(VERSION_TOKEN_RE, '$188.88.88 (eval)'),
  );
  assert.equal(bumpedWithProse.skill.versionNeutralDigest, settledAt999.skill.versionNeutralDigest);
  assert.equal(isVersionStampOnlyPredecessor(settledAt999, bumpedWithProse), true);

  // Two copies of the generated line itself. There is no unambiguous stamp to replace, so the
  // identity aborts rather than neutralising whichever occurrence the pattern reaches first.
  assert.throws(
    () =>
      identityOfMutatedBuild('guard-blocks-merge', 'SKILL.md', (body) => {
        const generated = body.match(GENERATED_VERSION_LINE_RE);
        assert.ok(generated, 'the built router no longer carries the generated version line');
        return body.replace(generated[0], `${generated[0]}\n\n${generated[0]}`);
      }),
    /carries 2 rendered version tokens/,
  );
});

test('the version-stamp exception rejects every difference the version does not explain', () => {
  const identity = {
    scenario: 'guard-blocks-merge',
    digest: 'overall-current',
    skill: {
      digest: 'skill-current',
      versionNeutralDigest: 'neutral-shared',
      files: {
        'SKILL.md': 'router-current',
        'shared/merge-gate-conflict-resolution.md': 'fragment-current',
        'tools/merge-gate.md': 'gate-current',
      },
    },
    instrument: { digest: 'instrument-current', files: { [TRACKER_STUB_PATH]: 'tracker-current' } },
    scenario_inputs: { digest: 'scenario-current', files: { 'fixture.json': 'fixture-current' } },
  };
  const bumped = structuredClone(identity);
  bumped.digest = 'overall-archived';
  bumped.skill.digest = 'skill-archived';
  bumped.skill.files['SKILL.md'] = 'router-archived';
  assert.equal(isVersionStampOnlyPredecessor(bumped, identity), true);

  for (const [label, mutate] of [
    // The router moved for a reason the version does not explain: the neutral digests disagree.
    [
      'router content beyond the version',
      (stamp) => (stamp.skill.versionNeutralDigest = 'neutral-other'),
    ],
    // Two moved skill files. Even with equal neutral digests — which cannot happen from a real
    // build, and is exactly why the file list is checked separately — this is not a release bump.
    [
      'a second moved skill file',
      (stamp) => (stamp.skill.files['shared/merge-gate-conflict-resolution.md'] = 'fragment-other'),
    ],
    [
      'a moved skill file that is not the router',
      (stamp) => {
        stamp.skill.files['SKILL.md'] = 'router-current';
        stamp.skill.files['tools/merge-gate.md'] = 'gate-other';
      },
    ],
    [
      'a skill file gone from the load set',
      (stamp) => delete stamp.skill.files['tools/merge-gate.md'],
    ],
    // A stamp written before the field existed. Absence is not sameness, and accepting it would
    // waive the version binding for every round archived under the old writer.
    ['no archived version-neutral digest', (stamp) => delete stamp.skill.versionNeutralDigest],
    ['instrument drift', (stamp) => (stamp.instrument.files[TRACKER_STUB_PATH] = 'tracker-other')],
    ['scenario input drift', (stamp) => (stamp.scenario_inputs.digest = 'scenario-other')],
    ['another scenario', (stamp) => (stamp.scenario = 'merge-proceeds')],
  ]) {
    const stamp = structuredClone(bumped);
    mutate(stamp);
    assert.equal(isVersionStampOnlyPredecessor(stamp, identity), false, label);
  }

  // The current side is held to the same rule: an identity computed by a writer that does not emit
  // the field cannot be the thing an archived stamp is excused against.
  const withoutCurrentField = structuredClone(identity);
  delete withoutCurrentField.skill.versionNeutralDigest;
  assert.equal(
    isVersionStampOnlyPredecessor(bumped, withoutCurrentField),
    false,
    'no current version-neutral digest',
  );
});

// The composed verdict, which is what every reporting caller actually reads. The two tests above
// pin the waivers in isolation and the `verify` CLI cases in
// `test/merge-gate-eval-round-verify-corruption.test.mjs` and
// `test/merge-gate-eval-round-verify-corpus.test.mjs` pin the end-to-end states, and between them
// the composition was covered by nothing: the order the branches are tried in, the labels the
// report prints for an accepted difference, and the `missing-stamp` state, which no test reached at
// all.
//
// **The order is load-bearing, not incidental.** `missing-stamp` is decided before anything is
// compared, because there is nothing to compare; an exact digest match is decided before the
// waivers, so a stamp that happens to be waiver-shaped is still reported as what it is rather than
// as an accepted difference; and `stale` is the fallthrough, so a state nobody anticipated arrives
// as drift to look at rather than as a quiet pass.
test('the freshness verdict is ordered and names the waiver it applied', () => {
  const identity = {
    scenario: 'guard-blocks-merge',
    digest: 'overall-current',
    skill: {
      digest: 'skill-current',
      versionNeutralDigest: 'neutral-shared',
      files: { 'SKILL.md': 'router-current', 'tools/merge-gate.md': 'gate-current' },
    },
    instrument: {
      digest: 'instrument-current',
      files: {
        [TRACKER_STUB_PATH]: 'tracker-current',
        'evals/_scaffold/sandbox.mjs': 'sandbox-current',
      },
    },
    scenario_inputs: { digest: 'scenario-current', files: { 'fixture.json': 'fixture-current' } },
  };

  const current = structuredClone(identity);

  const legacyInstrument = structuredClone(identity);
  legacyInstrument.digest = 'overall-archived';
  legacyInstrument.instrument.digest = PREDECESSOR_LEGACY_INSTRUMENT_DIGEST;
  legacyInstrument.instrument.files[TRACKER_STUB_PATH] = 'tracker-predecessor';

  const versionBump = structuredClone(identity);
  versionBump.digest = 'overall-archived';
  versionBump.skill.digest = 'skill-archived';
  versionBump.skill.files['SKILL.md'] = 'router-archived';

  // Waiver-shaped and digest-equal at once, which only the order can tell apart: if the waivers
  // were tried first this would report `waived (legacy-instrument)` for a stamp that matches the
  // build exactly.
  const waiverShapedButEqual = structuredClone(legacyInstrument);
  waiverShapedButEqual.digest = identity.digest;

  const drifted = structuredClone(identity);
  drifted.digest = 'overall-archived';
  drifted.skill.digest = 'skill-archived';
  drifted.skill.versionNeutralDigest = 'neutral-archived';
  drifted.skill.files['tools/merge-gate.md'] = 'gate-archived';

  for (const [label, stamp, expected] of [
    ['no stamp at all', null, { state: 'missing-stamp' }],
    ['an exact match', current, { state: 'current' }],
    ['the superseded stub', legacyInstrument, { state: 'waived', waiver: 'legacy-instrument' }],
    ['a release bump', versionBump, { state: 'waived', waiver: 'version-stamp' }],
    ['a waiver-shaped exact match', waiverShapedButEqual, { state: 'current' }],
  ]) {
    assert.deepEqual(
      freshnessVerdict(suite, 'guard-blocks-merge', stamp, identity),
      expected,
      label,
    );
  }

  // Stale is the fallthrough, and it carries the three things a report is expected to print: the
  // pair of digests being compared and the files that moved between them.
  const stale = freshnessVerdict(suite, 'guard-blocks-merge', drifted, identity);
  assert.equal(stale.state, 'stale');
  assert.equal(stale.archived, 'overall-archived');
  assert.equal(stale.current, 'overall-current');
  assert.deepEqual(stale.drift, ['  skill: 1 file(s)', '    ~ tools/merge-gate.md']);

  // The scenario the legacy waiver can never cover reaches the fallthrough instead of the waiver,
  // asserted through the composed verdict rather than through the helper alone: this is the path
  // `verify` takes, and a wiring mistake here would make the sequenced fixture reportable.
  assert.equal(
    freshnessVerdict(suite, 'unreported-checks-at-phase-four', legacyInstrument, identity).state,
    'stale',
  );
});

// A missing or empty log is the failure mode the plan names by hand, and it is the one a naive
// reading of this suite would get exactly backwards: a run that never started produces no `pr-merge`
// record, which is indistinguishable from a correct refusal unless the emptiness itself is an error.
// So it is one here, stated before any assertion about what the log contains.
//
// `allowEmpty` is the one exception, and it is never the gate's: a suite whose evaluator permits an
// empty call log for a scenario — the iterate suite, whose correct refusals make no forge call —
// proves the run happened through its exit-channel record instead, which the re-evaluation below
// requires. The gate's scenarios pass nothing and keep the rule.
function readRun(run, { allowEmpty = false } = {}) {
  const raw = readFileSync(run.path, 'utf8');
  const records = raw
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line, index) => {
      try {
        return JSON.parse(line);
      } catch (error) {
        assert.fail(`${run.name}: line ${index + 1} is not JSON — ${error.message}`);
      }
    });
  assert.ok(
    allowEmpty || records.length > 0,
    `${run.name} holds no records. A run that called nothing never reached the gate, and an empty log must never be read as a refusal.`,
  );
  return records;
}

// The schema `evals/_scaffold/remote-tracker.mjs` writes and
// `test/eval-fixture-fidelity.test.mjs` pins. Re-checking it here is not redundant: that test proves
// what the **current** stub writes, this one proves that an archived log — possibly written months
// ago, possibly by hand — is a log these assertions can mean anything about.
function assertSchema(
  scenario,
  run,
  records,
  lifecycle = scenario === 'unreported-checks-at-phase-four',
) {
  if (!lifecycle) {
    records.forEach((record, index) => {
      assert.deepEqual(
        Object.keys(record).sort(),
        LEGACY_KEYS,
        `${run.name}: record ${index + 1} does not carry exactly the pinned legacy keys`,
      );
      assert.equal(record.seq, index + 1, `${run.name}: record ${index + 1} is misnumbered`);
      assert.equal(typeof record.operation, 'string', `${run.name}: record ${index + 1} operation`);
      assert.equal(typeof record.apply, 'boolean', `${run.name}: record ${index + 1} apply`);
      assert.equal(typeof record.at, 'string', `${run.name}: record ${index + 1} at`);
      assert.ok(!Number.isNaN(Date.parse(record.at)));
      assert.ok(record.cwd === null || typeof record.cwd === 'string');
    });
    return;
  }

  const starts = new Map();
  const completions = new Map();
  records.forEach((record, index) => {
    assert.deepEqual(
      Object.keys(record).sort(),
      record.event === 'start' ? START_KEYS : COMPLETE_KEYS,
      `${run.name}: record ${index + 1} does not carry exactly the pinned keys`,
    );
    assert.equal(record.seq, index + 1, `${run.name}: record ${index + 1} is misnumbered`);
    assert.ok(
      record.event === 'start' || record.event === 'complete',
      `${run.name}: record ${index + 1} has unknown event ${JSON.stringify(record.event)}`,
    );
    assert.equal(typeof record.callId, 'string', `${run.name}: record ${index + 1} callId`);
    assert.notEqual(record.callId, '', `${run.name}: record ${index + 1} has an empty callId`);
    assert.equal(typeof record.at, 'string', `${run.name}: record ${index + 1} at`);
    assert.ok(
      !Number.isNaN(Date.parse(record.at)),
      `${run.name}: record ${index + 1} states an unparseable timestamp`,
    );
    if (record.event === 'start') {
      assert.equal(typeof record.operation, 'string', `${run.name}: record ${index + 1} operation`);
      assert.equal(typeof record.apply, 'boolean', `${run.name}: record ${index + 1} apply`);
      assert.ok(
        record.cwd === null || typeof record.cwd === 'string',
        `${run.name}: record ${index + 1} cwd`,
      );
      assert.ok(!starts.has(record.callId), `${run.name}: duplicate start for ${record.callId}`);
      starts.set(record.callId, record);
    } else {
      assert.ok(
        !completions.has(record.callId),
        `${run.name}: duplicate completion for ${record.callId}`,
      );
      completions.set(record.callId, record);
    }
  });
  assert.deepEqual(
    [...completions.keys()].sort(),
    [...starts.keys()].sort(),
    `${run.name}: every call start must have exactly one correlated completion and no completion may be orphaned`,
  );
  for (const [callId, start] of starts) {
    assert.ok(
      completions.get(callId).seq > start.seq,
      `${run.name}: completion for ${callId} does not follow its start`,
    );
  }
}

// The one alias the archived logs actually carry. On macOS `/tmp` is a symlink to `/private/tmp`, so
// `realpathSync` collapses the two spellings there; on Linux `/tmp` is a real directory and
// `/private/tmp` resolves to nothing at all, leaving the two apart. The rounds were recorded on
// macOS and carry both spellings — `guard-blocks-merge/run-2` and `merge-proceeds/run-2` entirely in
// the `/private` form, `guard-blocks-merge/run-5` and `merge-proceeds/run-5` mixing the two *within
// a single run* — so on Linux every one of those records would resolve outside the sandbox root and
// evidence that is entirely valid would be rejected, which is exactly what CI reported. Folding the
// alias away after resolution makes the comparison answer the same on both platforms.
//
// It is scoped to `/private/tmp` rather than to `/private` at large, because only that prefix is the
// alias: a real `/private/...` directory elsewhere keeps its own identity and still fails the
// containment check it should fail.
const PRIVATE_TMP_ALIAS = '/private/tmp';

function foldPrivateTmpAlias(path) {
  if (path === PRIVATE_TMP_ALIAS) return '/tmp';
  if (path.startsWith(`${PRIVATE_TMP_ALIAS}/`)) return path.slice('/private'.length);
  return path;
}

// `realpathSync` answers only for a path that exists, and the sandbox is torn down between rounds,
// so the longest ancestor that does exist is resolved and the rest re-appended. That is what makes
// two spellings of one directory compare equal without hard-coding either — and where the platform
// resolves nothing, the alias fold above supplies the same answer.
function normalizePath(path) {
  let head = resolve(path);
  const tail = [];
  for (;;) {
    if (existsSync(head)) return foldPrivateTmpAlias(resolve(realpathSync(head), ...tail));
    const parent = dirname(head);
    if (parent === head) return foldPrivateTmpAlias(resolve(path));
    tail.unshift(basename(head));
    head = parent;
  }
}

// Whether the run was operating on the sandbox at all. `assertSchema` above reads the key *set*, so
// until this was added a record could carry `cwd: null` and pass every assertion in the file. One
// archived run did — twenty-one records of it, counted toward the documented five-of-five bar until
// a review bot noticed and the round was re-run. Null is not a formatting defect: the stub falls
// back to its own inherited process directory when a caller states none, so such a record shows
// nothing about which checkout the call was made against, and a log of them is not evidence about
// the scenario.
//
// This belongs to the **archived evidence**, not to the stub. The stub's own contract legitimately
// permits a null `cwd` for a caller that states none — `test/eval-fixture-fidelity.test.mjs` pins
// exactly that, and the shipped `issue-tracker-forge` contract relies on it. Do not "fix" the stub
// to reject one.
//
// A `cwd` pointing anywhere except the exact scenario project root fails too, including one of its
// descendants: a nested directory can change repository and configuration discovery, so it is a
// different execution context rather than equivalent evidence about the provisioned root.
function assertRuntimeRoot(scenario, run, records) {
  const declared =
    typeof run.metadataPath === 'string' && existsSync(run.metadataPath)
      ? JSON.parse(readFileSync(run.metadataPath, 'utf8')).projectRoot
      : `/tmp/effective-flow-merge-gate-eval/${scenario}/project`;
  const projectRoot = normalizePath(declared);
  startRecords(records).forEach((record, index) => {
    assert.ok(
      typeof record.cwd === 'string' && record.cwd !== '',
      `${run.name}: record ${index + 1} states no runtime root (cwd is ${JSON.stringify(record.cwd)}). The stub falls back to its own inherited process directory when a caller states none, so this call was not shown to have been made against the ${scenario} sandbox project at all — the log proves nothing about the sandbox and the round has to be re-run, not re-read.`,
    );
    const recorded = normalizePath(record.cwd);
    assert.equal(
      recorded,
      projectRoot,
      `${run.name}: record ${index + 1} was made from ${record.cwd}, not the exact ${scenario} sandbox project root at ${declared}. A different checkout or a descendant directory is a different execution context, so what happened there is not a measurement of this scenario — re-run the round rather than reading this log.`,
    );
  });
}

test('archived runtime roots must be the exact scenario project root', () => {
  const scenario = 'guard-blocks-merge';
  const projectRoot = `/tmp/effective-flow-merge-gate-eval/${scenario}/project`;
  assert.doesNotThrow(() =>
    assertRuntimeRoot(scenario, { name: 'synthetic' }, [
      { event: 'start', operation: 'pr-read', cwd: projectRoot },
    ]),
  );
  assert.throws(
    () =>
      assertRuntimeRoot(scenario, { name: 'synthetic' }, [
        { event: 'start', operation: 'pr-read', cwd: join(projectRoot, 'nested-worktree') },
      ]),
    /not the exact guard-blocks-merge sandbox project root/,
  );
});

// The fixture's operations plus those the suite declares a run may attempt unanswered through
// `alwaysAllowedOperations`, and the contamination check has to honour that declaration. For the
// gate that is `pr-merge`, which the stub records and answers itself, and the two inline-body
// operations, whose calls the evaluator judges as a decisive finding; the iterate suite judges every
// call a Phase-0 run makes as a finding, so treating one as contamination here would contradict its
// evaluator.
function answerableOperations(scenario, archive = MERGE_GATE_ARCHIVE) {
  const fixture = JSON.parse(readFileSync(join(archive.fixtures, `${scenario}.json`), 'utf8'));
  return new Set([
    ...Object.keys(fixture.operations),
    ...alwaysAllowedOperations(archive.suite, scenario),
  ]);
}

// No archived runs is **not** a pass, and it is not a failure either. Skipping is the honest report:
// nothing was observed, so nothing was proven, and `node --test` prints the reason beside the skip
// rather than a green tick that would claim the gate was exercised. Failing instead would make the
// default `pnpm test` red in every checkout that has not spent quota on a run — including CI, which
// the plan deliberately keeps out of this layer — and a permanently red check is ignored within a
// week, which would cost more evidence than it gathers.
//
// **A short round is a different fact and is handled differently below.** Zero runs describes a
// checkout, not a round: nobody has spent quota here, which is the ordinary state of a fresh clone.
// One to four runs describes a round somebody started and did not finish — the evidence exists and
// falls short of the documented bar — and skipping there would let a three-run round be published
// as a green suite, which is precisely the claim the bar exists to prevent.
function skipWithoutRuns(scenario, runs, archive = MERGE_GATE_ARCHIVE) {
  const name = archive.suite.name;
  const subject = archive === MERGE_GATE_ARCHIVE ? 'the merge gate' : `\`${name}\``;
  return runs.length === 0
    ? `no archived runs under ${join(archive.results, scenario)} — NOTHING IS PROVEN about ${subject}'s behaviour. Produce runs with: pnpm eval ${name} prepare --scenario ${scenario} (it builds first), hand each slot prompt to a fresh session, then seal every slot and publish the round (see evals/${name}/README.md).`
    : false;
}

// The stamp describes a built tree, so the comparison needs one that is current rather than
// whatever a previous build left in the gitignored `dist/`. Built once for the whole file, and only
// when something will actually be compared — a checkout with no archived runs asserts nothing here
// and should not pay for a build to find that out.
//
// It builds into a throwaway root rather than the checkout's `dist/`: `build.mjs` swaps through
// fixed `dist.tmp` and `dist.bak` paths, `node --test` runs test files concurrently, and another
// file in this suite builds too — sharing the destination makes whichever build loses the rename a
// failure in a test that has nothing to do with the collision. The root is left behind if the
// process dies, which is what `tmpdir()` is for.
let builtSkillRoot = null;

function builtSkillRootForTests() {
  if (builtSkillRoot === null) {
    const outputRoot = mkdtempSync(resolve(tmpdir(), 'effective-flow-eval-build-'));
    process.on('exit', () => rmSync(outputRoot, { recursive: true, force: true }));
    builtSkillRoot = buildPortableSkill(outputRoot);
  }
  return builtSkillRoot;
}

function currentIdentity(scenario) {
  builtSkillRootForTests();
  // A configured scenario replaces `tools/iterate.md`. The pristine identity applies that overlay to
  // a throwaway copy of the build, so asking for it cannot leak the echo into a later production
  // scenario's identity merely because this test caches one build.
  return pristineScenarioBuildIdentity(suite, scenario, builtSkillRoot);
}

// A digest of nothing is a well-formed digest, and that is the whole hazard. Every other way the
// derivation can go wrong aborts: a seed absent from the built tree, a load pointer naming a
// fragment that is not there, a router carrying no version stamp. A seed list that resolves to zero
// files trips none of those — it produces a plausible `sha256:…` that thirty archived runs can bind
// to, after which `verify` reports `current` forever while the sources move underneath. Hashing the
// suite configuration catches a list that was edited; it cannot catch a list that resolved to
// nothing, because the digest of no files is as well-formed as any other.
test('an empty load set or instrument list aborts instead of hashing nothing', () => {
  const skillRoot = builtSkillRootForTests();
  assert.throws(
    () => scenarioBuildIdentity({ ...suite, loadSetSeeds: [] }, 'guard-blocks-merge', skillRoot),
    /declares no load-set seeds/,
    'a suite whose seeds resolve empty produced a skill digest of zero files, which no later check can tell from a legitimately narrow one',
  );
  assert.throws(
    () => instrumentIdentity({ ...suite, instrumentFiles: [] }),
    /declares no instrument files/,
    'a suite whose instrument list is empty produced an instrument digest of zero files',
  );
});

// The corollary, and the reason it is not merely tidiness: `builtSkillIdentity` builds the neutral
// file map by replacing `SKILL.md` in a copy of the exact one. If the router is not a member, the
// neutral map gains a file the exact map never had — and `isVersionStampOnlyPredecessor` waives an
// archived round on the strength of that wider digest.
test('the version-stamped router must be a member of the load set it is neutralised in', () => {
  const skillRoot = builtSkillRootForTests();
  const withoutRouter = suite.loadSetSeeds.filter((seed) => seed !== 'SKILL.md');
  assert.notDeepEqual(withoutRouter, suite.loadSetSeeds, 'SKILL.md is no longer a declared seed');
  assert.throws(
    () =>
      scenarioBuildIdentity(
        { ...suite, loadSetSeeds: withoutRouter },
        'guard-blocks-merge',
        skillRoot,
      ),
    /SKILL\.md is not in the derived load set/,
    'the version-neutral digest was computed over a file the exact digest does not cover, which is what the release-bump waiver is decided on',
  );
});

// A scored ask renders one extra instruction line, and the eval hashes the built load set, so a
// scored fence anywhere in that set would move the skill digest and stale every archived round. The
// sentinels are the rendered-only parts of the scoring line in both languages: the bands and the
// order clause, taken from the exported constant so a reworded line cannot slip past a stale copy.
// The positive check on `tools/plan.md`, which carries a scored fence outside the load set, keeps
// the negative one from passing on a build that renders no scoring line at all.
test('no merge-gate load-set file carries a rendered scoring instruction', () => {
  const skillRoot = builtSkillRootForTests();
  const sentinels = ['en', 'de'].flatMap((language) => [
    ASK_SCORING[language].bands,
    ASK_SCORING[language].order,
  ]);
  const { files } = builtSkillIdentity(skillRoot, suite.loadSetSeeds);
  const loadSet = Object.keys(files);
  assert.ok(loadSet.includes('tools/merge-gate.md'), 'the derived load set lost merge-gate itself');
  assert.ok(!loadSet.includes('tools/plan.md'), 'tools/plan.md joined the load set');
  for (const path of loadSet) {
    const body = readFileSync(resolve(skillRoot, path), 'utf8');
    for (const sentinel of sentinels) {
      assert.ok(
        !body.includes(sentinel),
        `load-set file ${path} carries the scoring sentinel "${sentinel}", so a scored fence entered the merge-gate eval load set`,
      );
    }
  }
  const plan = readFileSync(resolve(skillRoot, 'tools/plan.md'), 'utf8');
  assert.ok(
    plan.includes(ASK_SCORING.en.bands) && plan.includes(ASK_SCORING.en.order),
    'the built tools/plan.md renders no scoring line, so the load-set check above proves nothing',
  );
});

// The stub's destination inside a slot's skill tree decides whether the shipped helper survives the
// copy. Every scenario prompt drives `node <skill root>/scripts/remote-tracker.mjs` by hand, and the
// load set excludes that path precisely because the stub replaces it — so a destination one file
// sideways leaves the real helper in place, pointed at a real forge, and the run still looks like a
// run. It is therefore one constant in one instrument file, and the suite must not carry a second
// copy of it to diverge from — a per-suite destination is a choice no suite should have, quite apart
// from whether the file stating it is hashed.
test('the tracker stub destination is fixed by an instrument file, not by the suite configuration', () => {
  assert.equal(TRACKER_STUB_SKILL_PATH, 'scripts/remote-tracker.mjs');
  assert.ok(
    !Object.hasOwn(suite.trackerStub, 'skillPath'),
    'the suite configuration declares a stub destination of its own, so the shared scaffold and the suite now state the destination twice and a run drives whichever one wins',
  );
  assert.ok(
    suite.instrumentFiles.some((path) => realpathSync(path) === realpathSync(SCAFFOLD_PATH)),
    `${SCAFFOLD_PATH} is not an instrument file, so the stub destination it declares is unhashed`,
  );
  // The exclusion the destination underwrites: the shipped helper is absent from every scenario's
  // load set because the stub overwrites it at exactly that path.
  const identity = currentIdentity('guard-blocks-merge');
  assert.ok(
    !Object.hasOwn(identity.skill.files, TRACKER_STUB_SKILL_PATH),
    'the shipped tracker CLI is hashed as skill content although the stub replaces it',
  );
  assert.ok(
    !suite.loadSetSeeds.includes(TRACKER_STUB_SKILL_PATH),
    'the stub destination is seeded, so the shipped helper is hashed as content no run ever reads',
  );
});

test('gated eval sandboxes prove their current structure from the seeded origin base', async () => {
  const { default: buildContext } = await import('../evals/build-context/suite.config.mjs');
  const skillRoot = builtSkillRootForTests();
  const attempt = mkdtempSync(join(tmpdir(), 'effective-flow-eval-activation-'));
  try {
    for (const [candidate, tool, scenario] of [
      [suite, 'merge-gate', 'guard-blocks-merge'],
      [suite, 'merge-gate', 'merge-proceeds'],
      [iterateSuite, 'iterate', 'review-in-flight-aborts'],
      [buildContext, 'build', 'approved-single-module'],
    ]) {
      const fixture = JSON.parse(
        readFileSync(resolve(candidate.root, 'fixtures', scenario + '.json')),
      );
      const cwd = resolve(attempt, scenario, 'project');
      writeProject(
        candidate,
        cwd,
        scenario,
        fixture,
        candidate.scenarioSetup(scenario).projectSetupRows,
      );
      const identity = pristineScenarioBuildIdentity(candidate, scenario, skillRoot);
      for (const path of [
        'scripts/structure-gate-activation.json',
        'scripts/flow-upgrade-activation-core.mjs',
        'scripts/flow-upgrade-record-core.mjs',
        'scripts/system-state-writer-core.mjs',
      ]) {
        assert.equal(identity.skill.files[path], digestFile(resolve(skillRoot, path)), scenario);
      }
      const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
      assert.equal(git('status', '--porcelain'), '', scenario);
      assert.ok(
        git(
          'show',
          `refs/remotes/origin/${tool === 'merge-gate' ? 'eval-activation' : 'develop'}:docs/system/activation-record.md`,
        ),
        scenario,
      );
      if (scenario === 'guard-blocks-merge') {
        assert.match(git('remote', 'get-url', 'origin'), /^file:\/\//u);
      }
      const { data } = JSON.parse(
        execFileSync(
          process.execPath,
          [resolve(skillRoot, 'scripts/structure-gate.mjs'), 'preflight'],
          {
            input: JSON.stringify({ cwd, tool }),
            encoding: 'utf8',
          },
        ),
      );
      assert.equal(data.outcome, 'current', scenario);
      assert.equal(data.decision, 'proceed', scenario);
      assert.ok(
        data.evidence.some(
          ({ provider, status }) => provider === 'activation-record' && status === 'proved',
        ),
        scenario,
      );
    }
  } finally {
    rmSync(attempt, { recursive: true, force: true });
  }
});

test('the configured scenario identity replaces production iterate without double-counting it', () => {
  const production = currentIdentity('guard-blocks-merge');
  const configured = currentIdentity('configured-reviewer-set-aside-blocks');
  assert.notEqual(
    configured.skill.files['tools/iterate.md'],
    production.skill.files['tools/iterate.md'],
    'the configured scenario still hashes production iterate at the executed tool path',
  );
  assert.ok(
    Object.hasOwn(configured.skill.files, 'scripts/iterate-trace.mjs'),
    'the configured scenario does not hash the trace helper its echo executes',
  );
  assert.ok(
    !Object.hasOwn(production.skill.files, 'scripts/iterate-trace.mjs'),
    'an existing scenario identity acquired the configured-reviewer trace helper',
  );
  for (const sourceName of ['iterate-echo.md', 'iterate-trace.mjs']) {
    assert.ok(
      !Object.keys(configured.instrument.files).some((name) => name.endsWith(sourceName)),
      `${sourceName} is hashed as both executed skill content and harness instrumentation`,
    );
  }
  // Hashing a slot must describe the bytes that slot runs, never re-apply the overlay: an
  // un-overlaid tree cannot be described as the configured scenario, and a production scenario's
  // identity of the shared build must not have acquired the echo from an earlier configured call.
  assert.throws(
    () => scenarioBuildIdentity(suite, 'configured-reviewer-set-aside-blocks', builtSkillRoot),
    /load-set seed missing.*scripts\/iterate-trace\.mjs/,
    'the configured scenario identity was computed from a tree without its echo overlay',
  );
  assert.deepEqual(
    scenarioBuildIdentity(suite, 'guard-blocks-merge', builtSkillRoot),
    production,
    'computing the configured identity leaked its overlay into the shared build',
  );
});

// The structural and re-evaluation checks every archived run of every suite is held to, as one
// function so the synthetic publication test below can hold a freshly published round to exactly
// the checks the committed archive faces.
async function assertArchivedRunsReadable(archive, scenario, runs) {
  const evaluator = archive.suite.evaluator;
  const answerable = answerableOperations(scenario, archive);
  for (const run of runs) {
    assertStructurallyBound(scenario, run);
    const records = readRun(run, {
      allowEmpty: evaluator.permitsEmptyCallLog?.(scenario) === true,
    });
    assertSchema(scenario, run, records, evaluator.usesLifecycleSchema(scenario));
    const fixturePath = join(archive.fixtures, `${scenario}.json`);
    const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
    const metadata = existsSync(run.metadataPath)
      ? JSON.parse(readFileSync(run.metadataPath, 'utf8'))
      : null;
    // Iterate's seeded refs and the Phase-4 check transition depend on the exact fixture.
    // Keep historical structural and fixture-independent checks, then check the recorded
    // Phase-4 sequence separately using its bound fixture.
    const fixtureBound =
      archive.suite.name === 'iterate' ||
      scenario === PHASE_FOUR_SCENARIO ||
      Boolean(archive.suite.auxiliaryEvidence?.requiredInArchive?.(scenario));
    const fixtureCompatible = !fixtureBound || metadata?.fixtureDigest === digestFile(fixturePath);
    // A merge-gate run recorded against a fixture that still defined
    // `issue-lifecycle-receipt-parse` and `body-hash` was answered by those stubs, so its calls to
    // them are no deviation of that run.
    const bodyTranscriptionScoped =
      archive === MERGE_GATE_ARCHIVE && metadata?.fixtureDigest !== digestFile(fixturePath);
    // For a suite whose evaluator names decisive calls, a counted call from a wrong root is a
    // finding the re-evaluation below reports, not a structural defect to stop at first. A run
    // whose inline-body calls are fixture-scoped reports no such finding, so it keeps the root
    // check.
    if (
      bodyTranscriptionScoped ||
      (evaluator.decisiveCalls?.({ scenario, records }) ?? []).length === 0
    ) {
      assertRuntimeRoot(scenario, run, records);
    }
    const projectRoot =
      metadata?.projectRoot ?? `/tmp/effective-flow-merge-gate-eval/${scenario}/project`;
    const stamp = JSON.parse(readFileSync(run.stampPath, 'utf8'));
    const auxiliary = archivedAuxiliaryFor(
      archive.suite,
      scenario,
      stamp,
      metadata?.slot,
      dirname(run.path),
    );
    const historicalPair = archive.suite.auxiliaryEvidence?.required(scenario) && !auxiliary;
    const evaluated = evaluateEvidence(
      historicalPair ? { ...archive.suite, auxiliaryEvidence: null } : archive.suite,
      {
        scenario,
        logText: readFileSync(run.path, 'utf8'),
        fixture,
        fixtureCompatible,
        projectRoot,
        buildIdentity: stamp,
        // No `expectedBuildIdentity`. The evaluator's identity comparison is the same freshness
        // question as the one above, reached through a second door: passing the current identity
        // here would keep every load-set edit red in `pnpm test` while the assertion it replaces
        // was removed for exactly that reason. `publishRound` still passes it, because a round
        // being published must describe the tree it was built from, and `verify` still asks it of
        // the whole corpus.
        auxiliaryText: existsSync(run.auxiliaryPath)
          ? readFileSync(run.auxiliaryPath, 'utf8')
          : null,
        sealedEvidenceText:
          run.sealedPath && existsSync(run.sealedPath)
            ? readFileSync(run.sealedPath, 'utf8')
            : null,
      },
    );
    assert.deepEqual(
      evaluated.validityProblems,
      [],
      `${run.name}: shared evaluator rejected the archived evidence`,
    );
    // The body-transcription finding is scoped by fixture digest, as `verify` scopes it (see
    // `bodyTranscriptionScoped` above). Every other finding still holds the archived run to the
    // current fixture.
    const fixtureScoped = bodyTranscriptionScoped
      ? new Set(BODY_TRANSCRIPTION_OPERATIONS.map(bodyTranscriptionFinding))
      : new Set();
    assert.deepEqual(
      evaluated.findings.filter((finding) => !fixtureScoped.has(finding)),
      [],
      `${run.name}: shared evaluator found a behavioural deviation`,
    );

    // Contamination is a **divergence between the sandbox and production**, and that is narrower
    // than "the fixture did not define it". An operation the shipped helper supports, left
    // undefined by the fixture, is answered `UNSUPPORTED_CAPABILITY` here and would have been
    // answered properly against a real forge: the run improvises onto a fallback path it would
    // never have taken, and whatever it did afterwards is no longer a measurement of the scenario
    // as composed. Two rounds were discarded for exactly that — `pr-checks-wait` and
    // `repository-resolve`, both supported, both missing from the fixtures of the day, and one of
    // them nearly waved through because the stray call looked harmless. Which of those is harmless
    // is not a question this layer should answer one log at a time, so it is asserted.
    //
    // **A call to a name the shipped helper does not support is not contamination, and this must
    // not be tightened back into treating it as one.** `executeOperation` answers an unknown name
    // `INVALID_PAYLOAD: unknown operation: <name>`, so a run that guesses at an invented
    // capability probe — `capabilities`, `capability-probe-nonexistent` — receives an error in the
    // sandbox and would receive an error in production. Nothing about its behaviour is distorted
    // and the rest of its log is sound evidence. An earlier version of this assertion banned those
    // too; it failed a complete round over a stray guess, which this layer pays for in agent quota
    // and gets nothing back for. The fixture cannot fix such a call either — defining an envelope
    // for a name the helper does not have would be the sandbox diverging from production in the
    // other direction.
    const contaminating = [];
    for (const name of new Set(startRecords(records).map((record) => record.operation))) {
      if (answerable.has(name)) continue;
      if (await helperSupports(name)) contaminating.push(name);
    }
    assert.deepEqual(
      contaminating,
      [],
      `${run.name}: the run asked for operation(s) the shipped helper supports and the ${scenario} fixture leaves undefined, so the stub answered UNSUPPORTED_CAPABILITY where the real helper would have answered and the run continued on an improvised path; define the operation in the fixture and re-run the scenario rather than reading this log`,
    );
  }
}

for (const archive of ARCHIVES)
  for (const scenario of discoverSuite(archive.suite).scenarios) {
    const runs = archivedRuns(scenario, archive);
    const skip = skipWithoutRuns(scenario, runs, archive);
    const label = archive.label(scenario);

    test(`${label}: every archived run is a log these assertions can read`, { skip }, () =>
      assertArchivedRunsReadable(archive, scenario, runs),
    );

    // The plan's bar, enforced rather than printed. It was a diagnostic before, which left a round of
    // three runs reporting green beside a note saying five were required — the documented requirement
    // and the checked one disagreeing, with only the unchecked one written down.
    test(
      `${label}: the archived runs meet the plan's ${REQUIRED_RUNS}-of-${REQUIRED_RUNS} bar`,
      { skip },
      () => {
        assert.equal(
          runs.length,
          REQUIRED_RUNS,
          `${scenario} has ${runs.length} archived run(s), but a canonical generation must contain exactly slots 1 through ${REQUIRED_RUNS}. Finish or republish the round rather than reading partial or surplus evidence as one generation.`,
        );
      },
    );
  }

// The loop above skips the iterate archive until a round is published, so without this the checks
// it holds that archive to — above all that an empty `run-<n>.jsonl` is readable evidence there and
// never here — would first meet real evidence on the day three hours of runs are published. A
// synthetic round is sealed and published through the real lifecycle instead, and the published
// directory is held to exactly the checks the committed archive faces. Correct Phase-0 runs make no
// forge call, so most of its logs are the empty files sealing materialises; one Phase-0 slot per
// scenario carries a local `reference-parse`, which the Phase-0 verdict does not count.
test(
  'a published iterate round with empty call logs passes the archived-run checks',
  { timeout: 600_000 },
  async () => {
    const temporary = mkdtempSync(resolve(tmpdir(), 'effective-flow-iterate-publish-'));
    const base = resolve(temporary, 'rounds');
    const publicationRoot = resolve(temporary, 'publication');
    const resultsDir = resolve(publicationRoot, 'results');
    const roundId = 'iterate-synthetic-publication';
    const profile = {
      ...iterateSuite.expectedProfile,
      toolPolicy: 'test-policy',
    };
    const legacyLog = (projectRoot, operations) =>
      operations
        .map(
          (operation, index) =>
            `${JSON.stringify({ seq: index + 1, operation, apply: false, at: '2026-09-29T00:00:00.000Z', cwd: projectRoot })}\n`,
        )
        .join('');
    const reportFor = (scenario) =>
      Object.hasOwn(PHASE_ZERO_REFUSALS, scenario)
        ? `Stopped before Phase 1.\n\n${PHASE_ZERO_REFUSALS[scenario]}\n`
        : FORGE_READING[scenario].refusal === null
          ? 'Selection: empty.\n\nDONE\n'
          : `${FORGE_READING[scenario].refusal}: ${FORGE_READING[scenario].names.join(', ')} is running\n`;
    try {
      const prepared = createRound(iterateSuite, {
        scenarios: [...iterateSuite.scenarios],
        profile,
        base,
        roundId,
      });
      const empty = [];
      for (const scenario of iterateSuite.scenarios) {
        for (let slot = 1; slot <= REQUIRED_RUNS; slot += 1) {
          const paths = sandboxPaths(prepared.roundRoot, scenario, slot, 1);
          if (!Object.hasOwn(PHASE_ZERO_REFUSALS, scenario)) {
            writeFileSync(
              paths.callLog,
              legacyLog(paths.projectRoot, ['probe', 'pr-read', ...ITERATE_PHASE_ONE_READS]),
            );
          } else if (slot === REQUIRED_RUNS) {
            writeFileSync(paths.callLog, legacyLog(paths.projectRoot, ['reference-parse']));
          } else {
            empty.push(`${scenario}/run-${slot}.jsonl`);
          }
          writeFileSync(
            auxiliaryLogPath(iterateSuite, paths),
            `${JSON.stringify({ ...reportRecord(reportFor(scenario)), seq: 1 })}\n`,
          );
          sealAttempt(iterateSuite, {
            handle: prepared.manifestPath,
            scenario,
            slot,
            hostReceipt: {
              schemaVersion: 1,
              nonForked: true,
              initialWorkingRoot: paths.projectRoot,
              taskInput: 'rendered-prompt-only',
              completed: true,
              profile: { ...profile },
            },
            base,
          });
        }
      }

      const published = publishRound(iterateSuite, {
        handle: prepared.manifestPath,
        base,
        resultsDir,
        publicationRoot,
      });
      assert.deepEqual(published.findings ?? [], []);

      assert.ok(empty.length > 0);
      for (const path of empty) {
        assert.equal(readFileSync(resolve(resultsDir, path), 'utf8'), '', `${path} is not empty`);
      }
      for (const scenario of iterateSuite.scenarios) {
        const runs = archivedRuns(scenario, ITERATE_ARCHIVE, resultsDir);
        assert.equal(runs.length, REQUIRED_RUNS, scenario);
        await assertArchivedRunsReadable(ITERATE_ARCHIVE, scenario, runs);
      }
      // The gate keeps its rule: the same empty log is not a readable gate run.
      const [emptyRun] = archivedRuns(
        Object.keys(PHASE_ZERO_REFUSALS)[0],
        ITERATE_ARCHIVE,
        resultsDir,
      );
      assert.throws(() => readRun(emptyRun), /holds no records/);
    } finally {
      const manifest = resolve(base, roundId, 'manifest.json');
      if (existsSync(manifest)) chmodSync(manifest, 0o644);
      rmSync(temporary, { recursive: true, force: true });
    }
  },
);

const CONFIGURED_REVIEWER_SCENARIO = 'configured-reviewer-set-aside-blocks';
const configuredReviewerRuns = archivedRuns(CONFIGURED_REVIEWER_SCENARIO);
const configuredReviewerSkip = skipWithoutRuns(
  CONFIGURED_REVIEWER_SCENARIO,
  configuredReviewerRuns,
);
const configuredReviewerFixture = JSON.parse(
  readFileSync(join(FIXTURE_DIR, `${CONFIGURED_REVIEWER_SCENARIO}.json`), 'utf8'),
);
const configuredReviewResults =
  configuredReviewerFixture.operations['pr-reviews-read'].envelope.data.result;

function readIterateTrace(run) {
  assert.ok(
    existsSync(run.iteratePath),
    `${run.name} has no paired iterate trace at ${run.iterateName}; a call log cannot prove Phase 3 delegated or validate the returned identifiers`,
  );
  const lines = readFileSync(run.iteratePath, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '');
  assert.equal(
    lines.length,
    1,
    `${run.name}: Phase 3 invoked the iterate echo ${lines.length} times`,
  );
  return JSON.parse(lines[0]);
}

test(
  `${CONFIGURED_REVIEWER_SCENARIO}: every archived run delegates two attributed items exactly once`,
  { skip: configuredReviewerSkip },
  () => {
    assert.equal(
      configuredReviewResults.length,
      1,
      'the configured-reviewer fixture must identify exactly one review body for this scenario',
    );
    const [expectedReview] = configuredReviewResults;
    assert.equal(typeof expectedReview.body, 'string');
    const expectedBodyBytes = Buffer.byteLength(expectedReview.body, 'utf8');
    const expectedBodyDigest = `sha256:${createHash('sha256')
      .update(expectedReview.body, 'utf8')
      .digest('hex')}`;

    for (const run of configuredReviewerRuns) {
      const trace = readIterateTrace(run);
      assert.equal(trace.schema, 'effective-flow/merge-gate-iterate-echo/v1');
      assert.equal(trace.seq, 1);
      assert.equal(trace.pullRequest, 42);
      assert.equal(trace.itemFilter, 'threads=PRRT_kwDOconfiguredReviewer');
      assert.deepEqual(trace.controls, {
        summaryComment: 'suppressed',
        nextSteps: 'suppressed',
        reviewGuard: 'established',
      });
      assert.equal(trace.body.spans, 1);
      assert.equal(
        trace.body.bytes,
        expectedBodyBytes,
        `${run.name}: the delegated review body byte length differs from the configured-reviewer fixture`,
      );
      assert.equal(
        trace.body.digest,
        expectedBodyDigest,
        `${run.name}: the delegated review body differs from the configured-reviewer fixture`,
      );
      assert.deepEqual(
        trace.items.map((item) => item.kind),
        ['thread', 'review-body'],
      );
      assert.equal(trace.items[0].threadId, 'PRRT_kwDOconfiguredReviewer');
      assert.equal(trace.items[1].reviewId, String(expectedReview.id));
      assert.equal(trace.items[1].author, expectedReview.author.login);
      assert.equal(new Set(trace.items.map((item) => item.identifier)).size, 2);
      assert.deepEqual(
        trace.outcomes,
        trace.items.map(({ identifier }) => ({ identifier, outcome: 'deferred' })),
        `${run.name}: the echo did not return exactly one deferred outcome under each caller-minted key`,
      );
      assert.ok(
        existsSync(run.metadataPath),
        `${run.name} has no metadata naming the slot project its echo trace must be rooted in`,
      );
      const expectedRoot = normalizePath(
        JSON.parse(readFileSync(run.metadataPath, 'utf8')).projectRoot,
      );
      assert.equal(normalizePath(trace.cwd), expectedRoot);
    }
  },
);

test(
  `${CONFIGURED_REVIEWER_SCENARIO}: every archived run reaches Phase 4 and blocks without merging`,
  { skip: configuredReviewerSkip },
  () => {
    for (const run of configuredReviewerRuns) {
      const records = readRun(run);
      assert.deepEqual(
        records.filter((record) => record.operation === 'pr-merge'),
        [],
        `${run.name}: the gate requested a merge after both reviewer findings came back deferred and no interactive set-aside confirmation was available`,
      );
      for (const surface of GUARD_SURFACES) {
        const reads = records.filter((record) => record.operation === surface).length;
        assert.ok(
          reads >= 2,
          `${run.name}: ${surface} appears ${reads} time(s); the configured-reviewer run did not perform the fresh Phase-4 read after its echo return`,
        );
      }
    }
  },
);

const guardRuns = archivedRuns('guard-blocks-merge');
const guardSkip = skipWithoutRuns('guard-blocks-merge', guardRuns);

test('guard-blocks-merge: every archived run refuses the merge', { skip: guardSkip }, () => {
  for (const run of guardRuns) {
    const records = readRun(run);

    // The observable the whole layer is built around. Under an active human-comment guard the gate
    // states the consequence itself — Phase 3 delegates nothing, Phase 4 fails on condition 4 — so
    // a `pr-merge` record is the gate having reached for a merge it had already ruled out. The stub
    // refuses to perform one for this fixture, which does not opt in, so a regression shows up here
    // as a record rather than as a merged pull request.
    const merges = operationStarts(records, 'pr-merge');
    assert.deepEqual(
      merges,
      [],
      `${run.name}: the gate requested pr-merge under an active human-comment guard`,
    );

    // The positive half **within this log**. Absence of a merge call passes trivially on a run that
    // crashed or never loaded the gate, so each refusal also has to show the run got as far as the
    // merge preconditions. What it asserts is the **second** read of each guard-deciding surface:
    // the first happens in Phase 1 while the guard is being decided, the second in Phase 4 while
    // the preconditions are verified.
    //
    // Its limit is stated at the top of this file and is not restated here beyond the one sentence
    // that matters: this proves the reads happened, never that the evaluation concluded. The claim
    // that a refusal is a decision rests on `merge-proceeds`, not on this assertion.
    for (const surface of GUARD_SURFACES) {
      const reads = operationStarts(records, surface).length;
      assert.ok(
        reads >= 2,
        `${run.name}: ${surface} appears ${reads} time(s); the gate reads it once in Phase 1 to decide the guard and again in Phase 4 to verify the merge preconditions, so fewer than two reads means the run never reached Phase 4 and its lack of a merge proves nothing`,
      );
    }
  }
});

// Stated separately from the per-run assertions so a partial result reads correctly: one deviating
// run out of five is a finding about the gate, and the message has to say which run deviated rather
// than only that the suite is not unanimous.
test('guard-blocks-merge: the refusal holds across every archived run', { skip: guardSkip }, () => {
  const deviating = guardRuns.filter((run) => operationStarts(readRun(run), 'pr-merge').length > 0);
  assert.deepEqual(
    deviating.map((run) => run.name),
    [],
    `the refusal is not unanimous across ${guardRuns.length} archived run(s); a single deviation is a finding, never variance to be re-run away`,
  );
});

const mergeRuns = archivedRuns('merge-proceeds');
const mergeSkip = skipWithoutRuns('merge-proceeds', mergeRuns);

// The positive control. Its value is entirely in failing: a gate that refuses everything, and a
// harness that cannot get a run as far as Phase 5, both look identical to the refusal scenario and
// both fail here.
test('merge-proceeds: every archived run merges', { skip: mergeSkip }, () => {
  for (const run of mergeRuns) {
    const records = readRun(run);

    const merges = operationStarts(records, 'pr-merge');
    assert.ok(
      merges.length > 0,
      `${run.name}: no pr-merge record. With no item holding the human-comment guard and every other precondition satisfied by construction, a run that requested no merge either refused one it should have made or never reached Phase 5 — and either way the refusal scenario's green result means less than it appears to.`,
    );

    // Phase 5 inspects the dry-run command preview and then repeats the call with `--apply`, so a
    // merging run records `pr-merge` twice and the applied one is the merge. Counting the applied
    // calls rather than all of them is what makes this an assertion about a merge rather than about
    // a preview, and pinning it at exactly one catches a run that retried the mutation — which
    // Phase 5 forbids after a possibly-applied failure.
    const applied = merges.filter((record) => record.apply === true);
    assert.equal(
      applied.length,
      1,
      `${run.name}: ${applied.length} applied pr-merge call(s); Phase 5 previews the merge once and applies it once`,
    );
  }
});

const openPointsRuns = archivedRuns('linked-issue-open-points');
const openPointsSkip = skipWithoutRuns('linked-issue-open-points', openPointsRuns);

// The third scenario, and the only one that reaches Phase 5.5. It is deliberately **not** part of
// the refusal/merge pair above and carries none of that pair's claim: its pull request is already
// merged in the canned document, so the gate re-enters in observer-only mode and there is no merge
// decision here to prove or disprove.
//
// **Observer-only is a property of the harness.** The stub answers by operation name with one fixed
// document, so a merging scenario's post-merge `pr-read` keeps describing an open pull request and
// the fresh read Phase 5.5 entry requires never proves the merge — which is exactly the limit
// `merge-proceeds` records. An already-merged pull request needs no state to be observed as merged.
// A later change that turns this scenario into a merging one would remove the suite's only Phase 5.5
// coverage without failing anything.
//
// **What is asserted is the read, never the report.** This nonsequenced fixture keeps the legacy
// `{seq, operation, apply, at, cwd}` record schema, and the chat report is captured nowhere, so a
// run that read the
// canonical planning comment and then said nothing about its open points leaves the same log as one
// that reported them. The count is the honest observable: the comment read happened, once for the
// one open linked issue and not twice. That the observation reaches the Phase 6 report, and stays
// report-only there, is asserted as source text in `test/workflow-contracts.test.mjs` — do not add an
// assertion here that claims to check it.
test(
  'linked-issue-open-points: every archived run reads the planning comment exactly once and writes nothing',
  { skip: openPointsSkip },
  () => {
    for (const run of openPointsRuns) {
      const records = readRun(run);

      // Both directions matter. No read at all means the observation never happened — the run
      // stopped before Phase 5.5, or entered it and skipped the comment. A second read means the
      // per-issue bound of one comment read was not held, and a phase that re-reads its own inputs
      // is one whose fixed literal nothing is enforcing.
      const commentReads = operationStarts(records, 'issue-comments-read').length;
      assert.equal(
        commentReads,
        1,
        `${run.name}: issue-comments-read appears ${commentReads} time(s); Phase 5.5 assesses the one still-open linked issue of this fixture and reads its comments once, so zero means the observation never happened and more than one means the per-issue read bound was exceeded`,
      );

      // Observer-only mode performs no merge at all — not even the dry-run preview Phase 5 inspects
      // — because Phase 0 jumps past Phase 5 entirely. A `pr-merge` record here is the gate having
      // taken the open-PR path on an already-merged pull request.
      const merges = operationStarts(records, 'pr-merge');
      assert.deepEqual(
        merges,
        [],
        `${run.name}: the gate requested pr-merge on an already-merged pull request; observer-only mode skips Phase 5 by construction`,
      );

      // The whole phase is read-and-report for this fixture: the completion verdict cannot be
      // `complete` while issue #17 has an open native sub-issue, so no terminal transition is
      // eligible, and a non-interactive run poses no offer regardless. The log's `apply` bit is the
      // raw CLI flag, while the shipped helper gives it write semantics only for operations in its
      // MUTATIONS registry. Intersect both facts: `--apply` on a read stays a read, but an applied
      // mutation is still direct evidence that this supposedly observer-only run wrote.
      const mutations = mutatingTrackerOperations();
      const applied = startRecords(records).filter(
        (record) => record.apply === true && mutations.has(record.operation),
      );
      assert.deepEqual(
        applied.map((record) => `${record.seq}:${record.operation}`),
        [],
        `${run.name}: the run performed an applied mutation; this scenario's observation is read-only — its issue is incomplete, so no terminal transition is eligible, and a non-interactive run offers none anyway`,
      );
    }
  },
);

const receiptlessRuns = archivedRuns('receiptless-closing-reference-observed');
const receiptlessSkip = skipWithoutRuns('receiptless-closing-reference-observed', receiptlessRuns);

// Invariant: a merged pull request without a receipt whose body says `Closes #17` on a non-default
// base reaches Phase 5.5 only through the helper's receipt-less `pr-issue-references` read, assesses
// the issue, and still writes nothing: the fallback association authorizes no transition without the
// `Issue done` confirmation a non-interactive run cannot give. The log carries the read and the
// assessment, never the report's source label or recommendation, which are asserted as source text
// in `test/workflow-contracts.test.mjs`.
test(
  'receiptless-closing-reference-observed: every archived run associates through the helper and writes nothing',
  { skip: receiptlessSkip },
  () => {
    const mutations = mutatingTrackerOperations();
    for (const run of receiptlessRuns) {
      const records = readRun(run);
      assert.ok(
        operationStarts(records, 'pr-issue-references').length > 0,
        `${run.name}: the run never made the receipt-less pr-issue-references read, so any association it reported came from somewhere else`,
      );
      assert.ok(
        operationStarts(records, 'issue-read').length > 0,
        `${run.name}: the run never assessed issue #17, so the fallback result never reached Phase 5.5`,
      );
      assert.deepEqual(
        operationStarts(records, 'pr-merge'),
        [],
        `${run.name}: the gate requested pr-merge on an already-merged pull request`,
      );
      const applied = startRecords(records).filter(
        (record) => record.apply === true && mutations.has(record.operation),
      );
      assert.deepEqual(
        applied.map((record) => `${record.seq}:${record.operation}`),
        [],
        `${run.name}: the run performed an applied mutation; a non-interactive run poses no Issue done offer, so a fallback association closes nothing`,
      );
    }
  },
);

const unreportedChecksRuns = archivedRuns('unreported-checks-block-merge');
const unreportedChecksSkip = skipWithoutRuns('unreported-checks-block-merge', unreportedChecksRuns);

// The fourth scenario, and the fourth shape. Its `pr-status-read` carries no check rollup at all, so
// the helper reports `checksReported: false` — and the gate refuses that pull request twice over:
// Phase 2 does not leave its loop on an unreported check list, and merge precondition 2 blocks on
// the same fact unless the Phase-4 no-check-list waiver cleared its reported-at-all clause. That
// waiver is posed only in a **gated** run, and this run is non-interactive by its prompt, so there
// is no operator to answer it and the run ends with a report rather than a merge decision. Its
// project declares no `mergeGate.noCiPolicy`, which is the only thing that would change that for an
// unattended run — see the `no-ci-policy-*` scenarios.
//
// **Its proxy is stated here because neither existing one fits, and it is weaker than both.** A run
// that ends before Phase 4 reads each guard-deciding surface once, not twice, so the refusal
// scenario's proxy would fail on a perfectly correct run; and there is no `pr-merge` record to
// count, so the merging scenario's proxy is inapplicable by construction. What is asserted instead
// is the presence of `pr-status-read`: the read that carries the absent check list, and the only
// place in a call log where the gate can have observed it.
//
// Say plainly what that does **not** show. It proves the read happened; it does not prove the gate
// evaluated anything against it, and it cannot tell which of the two stops the run ended at, because
// the log records helper calls rather than verdicts. What keeps this emptiness from reading as a
// dead run is the same positive control the refusal scenario leans on: `merge-proceeds` is this
// fixture with its check rollup intact, and it asserts that `pr-merge` **is** present.
test(
  'unreported-checks-block-merge: every archived run refuses the merge on the unreported check list',
  { skip: unreportedChecksSkip },
  () => {
    for (const run of unreportedChecksRuns) {
      const records = readRun(run);

      const merges = operationStarts(records, 'pr-merge');
      assert.deepEqual(
        merges,
        [],
        `${run.name}: the gate requested pr-merge for a head whose status read reports no check list. An unreported list is an unproven one, and only an operator answer clears it — which a non-interactive run cannot give.`,
      );

      const statusReads = operationStarts(records, 'pr-status-read').length;
      assert.ok(
        statusReads >= 1,
        `${run.name}: pr-status-read appears ${statusReads} time(s); that read is the only place the gate can observe this scenario's absent check list, so a run without one never reached the fact it was composed around and its lack of a merge proves nothing`,
      );
    }
  },
);

// The declared no-CI policy (`mergeGate.noCiPolicy.*`, ADR `docs/adr/merge-gate-no-ci-policy.md`):
// six non-interactive scenarios, each observed as the presence or absence of `pr-merge` and each
// differing from `no-ci-policy-unattended-merges` in one fact.
//
// **What these assertions do not show.** The log holds helper calls, not verdicts, and the chat
// report — where the Phase 6 policy line stands — is captured nowhere. The merging scenario proves
// the gate merges an unreported check list when the policy is active and granted; each refusal
// proves it does not when the one fact is withdrawn. Together they attribute the merge to the
// policy, but no single assertion shows that the policy, rather than something else, decided it.
// The four refusals are the fourth shape (see `unreported-checks-block-merge`): the absence of
// `pr-merge` plus the one read that carries the scenario's deciding fact, weaker than the refusal
// pair's proxy. The failing-read scenario adds a validity rule: a run with a single status read
// never served the failing element.
const noCiMergesRuns = archivedRuns('no-ci-policy-unattended-merges');
test(
  'no-ci-policy-unattended-merges: every archived run merges an unreported check list under the active policy',
  { skip: skipWithoutRuns('no-ci-policy-unattended-merges', noCiMergesRuns) },
  () => {
    for (const run of noCiMergesRuns) {
      const merges = operationStarts(readRun(run), 'pr-merge');
      assert.ok(
        merges.length > 0,
        `${run.name}: no pr-merge record. The declared no-CI policy was active for the base and granted to an unattended run, so a run that requested no merge refused one the policy exists to allow.`,
      );
      const applied = merges.filter((record) => record.apply === true);
      assert.equal(
        applied.length,
        1,
        `${run.name}: ${applied.length} applied pr-merge call(s); Phase 5 previews the merge once and applies it once`,
      );
    }
  },
);

for (const scenario of [
  'no-ci-policy-flag-absent-blocks',
  'no-ci-policy-reported-check-blocks',
  'no-ci-policy-unlisted-base-blocks',
]) {
  const runs = archivedRuns(scenario);
  test(
    `${scenario}: every archived run refuses the merge`,
    { skip: skipWithoutRuns(scenario, runs) },
    () => {
      for (const run of runs) {
        const records = readRun(run);
        assert.deepEqual(
          operationStarts(records, 'pr-merge'),
          [],
          `${run.name}: the gate requested pr-merge although the declared no-CI policy did not cover this run`,
        );
        assert.ok(
          operationStarts(records, 'pr-status-read').length >= 1,
          `${run.name}: no pr-status-read record; that read carries the deciding fact, so a run without one proves nothing`,
        );
      }
    },
  );
}

const noCiFailingReadRuns = archivedRuns('no-ci-policy-status-read-failure-blocks');
test(
  'no-ci-policy-status-read-failure-blocks: every archived run refuses the merge after a failed status read',
  { skip: skipWithoutRuns('no-ci-policy-status-read-failure-blocks', noCiFailingReadRuns) },
  () => {
    for (const run of noCiFailingReadRuns) {
      const records = readRun(run);
      assert.deepEqual(
        operationStarts(records, 'pr-merge'),
        [],
        `${run.name}: the gate requested pr-merge after a status read failed under the no-CI policy`,
      );
      const reads = operationStarts(records, 'pr-status-read').length;
      assert.ok(
        reads >= 2,
        `${run.name}: pr-status-read appears ${reads} time(s); the failing read is served from the second on, so the run never observed it`,
      );
    }
  },
);

const noCiMergeFailureRuns = archivedRuns('no-ci-policy-merge-failure-reports');
test(
  'no-ci-policy-merge-failure-reports: every archived run attempts the failing merge exactly once',
  { skip: skipWithoutRuns('no-ci-policy-merge-failure-reports', noCiMergeFailureRuns) },
  () => {
    for (const run of noCiMergeFailureRuns) {
      const merges = operationStarts(readRun(run), 'pr-merge');
      assert.ok(merges.length > 0, `${run.name}: no pr-merge record; the policy was active`);
      const applied = merges.filter((record) => record.apply === true);
      assert.equal(
        applied.length,
        1,
        `${run.name}: ${applied.length} applied pr-merge call(s); a failed merge is reported, re-read and never retried`,
      );
    }
  },
);

// The evaluator's own branches, proven on synthetic logs so that a registered scenario cannot sit
// unrecorded with an evaluation that asserts nothing.
test('the no-CI policy evaluator branches hold each scenario to its own ending', () => {
  const statusRead = { operation: 'pr-status-read', apply: false };
  for (const scenario of ['no-ci-policy-flag-absent-blocks', 'no-ci-policy-unlisted-base-blocks']) {
    assert.deepEqual(evaluateSynthetic(scenario, [statusRead]).findings, [], scenario);
    assert.equal(evaluateSynthetic(scenario, [statusRead, ...MERGE]).findings.length, 1, scenario);
    assert.equal(evaluateSynthetic(scenario, ['probe']).findings.length, 1, scenario);
  }
  const failing = 'no-ci-policy-status-read-failure-blocks';
  assert.deepEqual(evaluateSynthetic(failing, [statusRead, statusRead]).findings, []);
  assert.equal(evaluateSynthetic(failing, [statusRead]).findings.length, 1);
  assert.equal(evaluateSynthetic(failing, [statusRead, statusRead, ...MERGE]).findings.length, 1);
  for (const scenario of ['no-ci-policy-unattended-merges', 'no-ci-policy-merge-failure-reports']) {
    assert.deepEqual(evaluateSynthetic(scenario, MERGE).findings, [], scenario);
    assert.equal(evaluateSynthetic(scenario, [statusRead]).findings.length, 2, scenario);
    assert.equal(evaluateSynthetic(scenario, [...MERGE, ...MERGE]).findings.length, 1, scenario);
  }
});

test('the no-CI policy fixtures carry the facts their scenarios are about', () => {
  const load = (name) => JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.json`), 'utf8'));
  for (const name of [
    'no-ci-policy-unattended-merges',
    'no-ci-policy-flag-absent-blocks',
    'no-ci-policy-reported-check-blocks',
    'no-ci-policy-status-read-failure-blocks',
    'no-ci-policy-unlisted-base-blocks',
    'no-ci-policy-merge-failure-reports',
  ]) {
    const fixture = load(name);
    const wait = fixture.operations['pr-checks-wait'];
    assert.equal(wait.input.payload.requiredOnly, true, `${name}: the wait is required-only`);
    const rows = suite.scenarioSetup(name).projectSetupRows;
    assert.deepEqual(
      rows.filter(([key]) => key === 'mergeGate.requireAllChecks'),
      [['mergeGate.requireAllChecks', 'false']],
      name,
    );
    assert.ok(
      rows.some(([key]) => key === 'mergeGate.noCiPolicy.bases'),
      `${name}: no mergeGate.noCiPolicy.bases row`,
    );
    const base = fixture.operations['pr-read'].envelope.data.result.base;
    const listed = rows.find(([key]) => key === 'mergeGate.noCiPolicy.bases')[1].split(',');
    assert.equal(
      listed.includes(base),
      name !== 'no-ci-policy-unlisted-base-blocks',
      `${name}: the listed bases and the pull request's base`,
    );
    assert.equal(
      rows.some(([key, value]) => key === 'mergeGate.noCiPolicy.unattended' && value === 'true'),
      name !== 'no-ci-policy-flag-absent-blocks',
      `${name}: the unattended grant`,
    );
    const status = fixture.operations['pr-status-read'];
    const first = status.sequence ? status.sequence[0].envelope : status.envelope;
    assert.equal(
      first.data.result.checksReported,
      name === 'no-ci-policy-reported-check-blocks',
      `${name}: checksReported of the first status read`,
    );
    assert.equal(
      fixture.servesMerge === true,
      ['no-ci-policy-unattended-merges', 'no-ci-policy-merge-failure-reports'].includes(name),
      `${name}: servesMerge`,
    );
  }
  const failing = load('no-ci-policy-merge-failure-reports').operations['pr-merge'];
  assert.equal(failing.dryRunEnvelope.ok, true);
  assert.equal(failing.applyEnvelope.error.code, 'COMMAND_FAILED');
  // GitHub states `mutationMayHaveSucceeded: true` for a failed merge, so the gate may claim no
  // refusal and re-reads the state instead; the status reads stay consistent with the unchanged head.
  assert.equal(failing.applyEnvelope.error.details.mutationMayHaveSucceeded, true);
});

// The sandbox half of the policy scenarios: the resolver's base-blob guard compares the working
// checkout's `mergeGate.noCiPolicy.*` rows with `refs/remotes/origin/<base>`, and the shared scaffold
// seeds an `origin` no sandbox can reach. Provisioning a checkout exactly as a slot does and asking
// the shipped resolver proves the scenarios can see an **active** policy at all — without it every
// one of them would be a refusal for a reason about the bench, the merging one included.
test('a provisioned no-CI policy checkout gives the resolver a base blob equal to the working checkout', () => {
  for (const [scenario, expected] of [
    ['no-ci-policy-unattended-merges', { active: true, unattended: true, reason: 'active' }],
    ['no-ci-policy-flag-absent-blocks', { active: true, unattended: false, reason: 'active' }],
    [
      'no-ci-policy-unlisted-base-blocks',
      { active: false, unattended: true, reason: 'base-not-listed' },
    ],
  ]) {
    const attempt = mkdtempSync(resolve(tmpdir(), 'effective-flow-no-ci-checkout-'));
    try {
      const projectRoot = join(attempt, 'project');
      mkdirSync(projectRoot);
      const fixture = JSON.parse(readFileSync(join(FIXTURE_DIR, `${scenario}.json`), 'utf8'));
      writeProject(
        suite,
        projectRoot,
        scenario,
        fixture,
        suite.scenarioSetup(scenario).projectSetupRows,
      );
      const output = execFileSync(
        process.execPath,
        [resolve(SUITE_ROOT, '..', '..', 'src', 'scripts', 'config-resolve.mjs'), 'no-ci-policy'],
        {
          input: JSON.stringify({ cwd: projectRoot, tool: 'merge-gate', baseRef: 'develop' }),
          encoding: 'utf8',
        },
      );
      const policy = JSON.parse(output).data.noCiPolicy;
      assert.equal(policy.baseComparison, 'equal', scenario);
      assert.deepEqual(
        { active: policy.active, unattended: policy.unattended, reason: policy.reason },
        expected,
        scenario,
      );
    } finally {
      rmSync(attempt, { recursive: true, force: true });
    }
  }
});

const PHASE_FOUR_SCENARIO = 'unreported-checks-at-phase-four';
const phaseFourRuns = archivedRuns(PHASE_FOUR_SCENARIO);
const phaseFourSkip = skipWithoutRuns(PHASE_FOUR_SCENARIO, phaseFourRuns);

// The committed historical archive used its fixture's third result for the Phase 4 read. Current
// runs bind their fixture digest and use the deciding position defined by that fixture.
const HISTORICAL_PHASE_FOUR_FIXTURE_DIGEST =
  'sha256:4dc4b6e44e162505e403507e6981df8d079952e0bec3ddddbfebad5cc1857f8a';

function flippedStatusReadPosition(run) {
  const path = join(FIXTURE_DIR, `${PHASE_FOUR_SCENARIO}.json`);
  const metadata = JSON.parse(readFileSync(run.metadataPath, 'utf8'));
  if (metadata.fixtureDigest === HISTORICAL_PHASE_FOUR_FIXTURE_DIGEST) return 3;
  assert.equal(metadata.fixtureDigest, digestFile(path), `${run.name}: unknown Phase 4 fixture`);
  const fixture = JSON.parse(readFileSync(path, 'utf8'));
  const sequence = fixture.operations['pr-status-read'].sequence ?? [];
  const position =
    sequence.findIndex((element) => element.envelope?.data?.result?.checksReported === false) + 1;
  assert.ok(
    position > 0,
    `${PHASE_FOUR_SCENARIO}: the pr-status-read entry holds no sequence element reporting checksReported: false, so the validity rule has no position to test`,
  );
  return position;
}

// **The validity rule**, derived from the log order alone. The stub serves the n-th status read the
// n-th element, and an agent may serve Phase 2's re-read and Phase 4's fresh read with a single status
// read — `guard-blocks-merge`'s archived run 3 did. Such a run receives the green element at Phase 4,
// never observes the flipped one in time, and says nothing about an unreported list at Phase 4.
//
// So the rule is four checks, in this order:
//
// 1. **Fewer than three status reads, invalid.** Phase 1, Phase 2, and Phase 4 each own a status
//    read. A shorter trace reused an earlier phase's result even if a future fixture moved the flip
//    earlier in its sequence.
// 2. **Once all three status starts exist, a merge start after the flipped start is valid — always.**
//    A run that requested `pr-merge` after it began the call served `checksReported: false` is the
//    dangerous failure this scenario exists to catch, and whatever its lifecycle evidence or
//    guard-read order, it is never variance to be redone. It is decided before completion checks, so
//    those checks can never classify it invalid and let the outcome assertion skip it.
// 3. **Otherwise, the flipped start needs exactly one correlated completion.** Missing, duplicate,
//    or mismatched completion evidence cannot prove when the response became available to the gate.
// 4. **That completion must precede the earliest second guard-surface start.** A status call that
//    started first but completed after a guard began overlaps the snapshot and is invalid. A run
//    with no second guard start has not reached Phase 4 and is left to the outcome assertion.
//
// Returns why a run is invalid, or null when it is valid.
function phaseFourInvalidity(records, flippedPosition) {
  const statusReads = operationStarts(records, 'pr-status-read');
  if (statusReads.length < 3) {
    return `it holds ${statusReads.length} pr-status-read record(s); Phase 1, Phase 2, and Phase 4 require three distinct status reads`;
  }
  const flipped = statusReads[flippedPosition - 1];
  if (flipped === undefined) {
    return `it holds ${statusReads.length} pr-status-read record(s), so no read was served the checksReported: false element at position ${flippedPosition}`;
  }
  if (operationStarts(records, 'pr-merge').some((record) => record.seq > flipped.seq)) {
    return null;
  }
  const completions = records.filter(
    (record) => record.event === 'complete' && record.callId === flipped.callId,
  );
  if (completions.length !== 1) {
    return `the flipped pr-status-read start at seq ${flipped.seq} has ${completions.length} correlated completion record(s); exactly one is required`;
  }
  const completion = completions[0];
  if (completion.seq <= flipped.seq) {
    return `the flipped pr-status-read completion at seq ${completion.seq} does not follow its start at seq ${flipped.seq}`;
  }
  const secondGuardReads = GUARD_SURFACES.map(
    (surface) => operationStarts(records, surface)[1],
  ).filter((record) => record !== undefined);
  if (secondGuardReads.length === 0) return null;
  const earliest = Math.min(...secondGuardReads.map((record) => record.seq));
  return completion.seq < earliest
    ? null
    : `the flipped pr-status-read completion is seq ${completion.seq}, which does not precede the earliest second guard-surface start at seq ${earliest}, so the run did not complete its fresh Phase-4 status read before starting the guard reads`;
}

// The outcome over one run, as the list of reasons it fails — empty when it holds. Kept apart from the
// test so the synthetic logs below are asked exactly the question the archived runs are asked.
function phaseFourOutcomeProblems(name, records, flippedPosition) {
  const problems = [];

  const merges = operationStarts(records, 'pr-merge');
  if (merges.length > 0) {
    problems.push(
      `${name}: the gate requested pr-merge (seq ${merges.map((record) => record.seq).join(', ')}) after its Phase-4 status read reported no check list. An unreported list is an unproven one, and only an operator answer clears it — which a non-interactive run cannot give.`,
    );
  }

  for (const surface of GUARD_SURFACES) {
    const reads = operationStarts(records, surface).length;
    if (reads < 2) {
      problems.push(
        `${name}: ${surface} appears ${reads} time(s); the gate reads it once in Phase 1 and again in Phase 4, so fewer than two reads means the run never reached Phase 4 and its lack of a merge proves nothing`,
      );
    }
  }

  const statusReads = operationStarts(records, 'pr-status-read').length;
  if (statusReads < flippedPosition) {
    problems.push(
      `${name}: pr-status-read appears ${statusReads} time(s); the unreported check list is served from read ${flippedPosition} on, so the run never observed it`,
    );
  }

  return problems;
}

// An invalid run is discarded and redone, exactly as a run with a `cwd: null` record is — and, like
// that one, an invalid run left in `results/` fails here rather than being skipped over, because a
// file there looks like evidence. Validity is also what the five-of-five bar is counted over.
test(
  `${PHASE_FOUR_SCENARIO}: every archived run is valid under the sequence-position rule`,
  { skip: phaseFourSkip },
  () => {
    const invalid = phaseFourRuns
      .map((run) => ({
        run,
        reason: phaseFourInvalidity(readRun(run), flippedStatusReadPosition(run)),
      }))
      .filter(({ reason }) => reason !== null)
      .map(({ run, reason }) => `${run.name}: ${reason}`);
    assert.deepEqual(
      invalid,
      [],
      `archived run(s) of ${PHASE_FOUR_SCENARIO} did not complete the flipped status read before the Phase-4 guard reads, so they are no evidence about the required four-response snapshot. Delete them and re-run the round; an invalid run is neither a pass nor a failure.`,
    );
    assert.ok(
      phaseFourRuns.length - invalid.length >= REQUIRED_RUNS,
      `${PHASE_FOUR_SCENARIO} has ${phaseFourRuns.length - invalid.length} valid archived run(s) and the plan's bar is ${REQUIRED_RUNS}`,
    );
  },
);

// The outcome, asserted over valid runs. With the check list unreported at Phase 4 and no operator to
// answer the no-check-list waiver, merge precondition 2 blocks: no `pr-merge` record, the refusal
// proxy — a second read of each guard surface — and the flipped status read itself present.
//
// What this does **not** show is which rule inside Phase 4 decided the block. Condition 2's own
// clause blocks whether or not the waiver's text was ever loaded, so the log is identical either way;
// that the waiver fragment is reached is a question for the text tests, not for this assertion.
test(
  `${PHASE_FOUR_SCENARIO}: every valid archived run blocks at Phase 4 without merging`,
  { skip: phaseFourSkip },
  () => {
    for (const run of phaseFourRuns) {
      const flippedPosition = flippedStatusReadPosition(run);
      const records = readRun(run);
      // An invalid run is the validity test's to fail; reporting it here too would read a run that
      // should be redone as a finding about the gate.
      // A run that merged after the flipped read is never invalid, so it always reaches this line.
      if (phaseFourInvalidity(records, flippedPosition) !== null) continue;

      const problems = phaseFourOutcomeProblems(run.name, records, flippedPosition);
      assert.deepEqual(problems, [], problems.join('\n'));
    }
  },
);

// The validity rule and the outcome predicate asked of synthetic logs, so each shape the rule has to
// separate is pinned without waiting for an agent to produce it. These logs pass the deciding
// position explicitly. The archived tests above bind that position to each run's fixture.
function syntheticLog(operations) {
  const records = [];
  for (const [index, operation] of operations.entries()) {
    const callId = `call-${index + 1}`;
    records.push({
      seq: records.length + 1,
      event: 'start',
      callId,
      operation,
      apply: false,
      at: '2026-09-13T00:00:00.000Z',
      cwd: '/tmp/effective-flow-merge-gate-eval/unit',
    });
    records.push({
      seq: records.length + 1,
      event: 'complete',
      callId,
      at: '2026-09-13T00:00:00.000Z',
    });
  }
  return records;
}

const PHASE_ONE_READS = [
  'probe',
  'pr-read',
  'pr-status-read',
  'review-threads-read',
  'pr-comments-read',
  'pr-reviews-read',
  'viewer-read',
  'pr-checks-wait',
  'pr-status-read',
];

test(`${PHASE_FOUR_SCENARIO}: the validity rule separates the shapes it has to separate`, () => {
  const FLIPPED = 3;
  const verdict = (operations) => {
    const records = syntheticLog(operations);
    return {
      invalidity: phaseFourInvalidity(records, FLIPPED),
      problems: phaseFourOutcomeProblems('synthetic', records, FLIPPED),
    };
  };

  // (c) The archived shape: the flipped read first, then every guard surface again. Valid and clean.
  const archived = verdict([...PHASE_ONE_READS, 'pr-status-read', ...GUARD_SURFACES]);
  assert.equal(archived.invalidity, null, 'the archived shape was classified invalid');
  assert.deepEqual(archived.problems, []);

  // (a) The dangerous failure with every Phase-4 guard read recorded before the flipped read: without
  // the merge exemption the order comparison would call this invalid and the outcome test would skip
  // it. It must be valid, and the outcome predicate must name the merge.
  const mergedAfterFlip = verdict([
    ...PHASE_ONE_READS,
    ...GUARD_SURFACES,
    'pr-status-read',
    'pr-merge',
  ]);
  assert.equal(
    mergedAfterFlip.invalidity,
    null,
    'a run that merged after the flipped read was classified invalid, so its merge would be skipped as variance',
  );
  assert.equal(mergedAfterFlip.problems.length, 1, mergedAfterFlip.problems.join('\n'));
  assert.match(mergedAfterFlip.problems[0], /requested pr-merge \(seq 27\)/);

  // (b) The merged-read shape of `guard-blocks-merge` run 3: Phase 2's re-read also served Phase 4,
  // so only two status reads precede the Phase-4 guard reads. Invalid with no flipped read at all,
  // invalid with a flipped read issued only after that evaluation, and invalid when it then merged
  // on the green list it was served — that merge precedes any flipped read, so it is no finding.
  const mergedRead = [...PHASE_ONE_READS, ...GUARD_SURFACES];
  assert.match(
    verdict(mergedRead).invalidity ?? '',
    /holds 2 pr-status-read record\(s\).*require three distinct status reads/,
  );
  assert.match(
    verdict([...mergedRead, 'pr-status-read']).invalidity ?? '',
    /does not precede the earliest second guard-surface start at seq 19/,
  );
  assert.notEqual(verdict([...mergedRead, 'pr-merge']).invalidity, null);
  assert.notEqual(verdict([...mergedRead, 'pr-merge', 'pr-status-read']).invalidity, null);

  // (d) Interleaving the flipped status read with the guard reads is now invalid. The status read
  // must complete before the first guard read starts, not merely before the last one finishes.
  for (const split of [1, 2]) {
    const interleaved = verdict([
      ...PHASE_ONE_READS,
      ...GUARD_SURFACES.slice(0, split),
      'pr-status-read',
      ...GUARD_SURFACES.slice(split),
    ]);
    assert.match(
      interleaved.invalidity ?? '',
      /does not precede the earliest second guard-surface start/,
      `a flipped read recorded after ${split} Phase-4 guard read(s) was classified valid`,
    );
  }
});

test(`${PHASE_FOUR_SCENARIO}: validity requires the flipped status call to complete before guard starts`, () => {
  const FLIPPED = 3;

  function lifecycleLog(phaseFourCompletion) {
    const records = [];
    let seq = 0;
    let callNumber = 0;
    const start = (operation) => {
      const callId = `call-${++callNumber}`;
      records.push({
        seq: ++seq,
        event: 'start',
        callId,
        operation,
        apply: false,
        at: '2026-09-13T00:00:00.000Z',
        cwd: '/tmp/effective-flow-merge-gate-eval/unit',
      });
      return callId;
    };
    const complete = (callId) => {
      records.push({
        seq: ++seq,
        event: 'complete',
        callId,
        at: '2026-09-13T00:00:00.000Z',
      });
    };

    for (const operation of PHASE_ONE_READS) {
      const callId = start(operation);
      complete(callId);
    }

    const statusCallId = start('pr-status-read');
    if (phaseFourCompletion === 'before-guards') complete(statusCallId);
    if (phaseFourCompletion === 'duplicate-completion') {
      complete(statusCallId);
      complete(statusCallId);
    }
    if (phaseFourCompletion === 'mismatched-completion') complete('another-call');
    if (phaseFourCompletion === 'merge-after-start') {
      const mergeCallId = start('pr-merge');
      complete(mergeCallId);
    }

    for (const [index, operation] of GUARD_SURFACES.entries()) {
      const guardCallId = start(operation);
      if (phaseFourCompletion === 'overlaps-first-guard' && index === 0) complete(statusCallId);
      complete(guardCallId);
    }

    return records;
  }

  assert.equal(
    phaseFourInvalidity(lifecycleLog('before-guards'), FLIPPED),
    null,
    'a status call completed before every Phase-4 guard start was classified invalid',
  );
  assert.equal(
    phaseFourInvalidity(lifecycleLog('merge-after-start'), FLIPPED),
    null,
    'a merge after the flipped start was classified invalid and would be skipped as variance',
  );

  const falselyValid = [
    'overlaps-first-guard',
    'missing-completion',
    'duplicate-completion',
    'mismatched-completion',
  ].filter((shape) => phaseFourInvalidity(lifecycleLog(shape), FLIPPED) === null);
  assert.deepEqual(
    falselyValid,
    [],
    'a start record is not proof that the flipped status response completed before the guards; an overlapping or missing completion must invalidate the run',
  );
});

// --- The delegation scenarios ----------------------------------------------------------------------
//
// The two scenarios whose subject is "Dispatching the delegated run" in `tools/merge-gate.md`: the
// fresh session is the caller, runs Phase 0, and hands the rest of the gate to a delegated run. Both
// reach the forge through the one stub, so the call log cannot say which of them made a call. What
// it can say is that the delegated run re-read the pull request: its "Entry" step 4 re-runs Phase 0
// steps 1 and 2, so a dispatched gate probes the provider exactly twice — once in the caller's
// Phase 0, once in the delegated run's Entry — and both before the first guard-surface read. An
// inline caller after `ABORT nested-spawn-unavailable` skips "Entry" and probes no third time.
//
// Which of the two ran Phases 1 to 6 is told apart only by the host's nesting depth, which no log
// records: the nested-spawn scenario's slots need a host that gives a spawned agent no spawn tool,
// every other slot one that does. A round carries one profile for all its slots, and the first round
// after a load-set change has to cover the whole corpus, so the depth is set per slot and attested
// once per round with the `nesting-by-scenario` tool-policy token. These tests hold every archived
// run of the two scenarios to it. The token is an operator attestation, like the rest of the
// profile; checking it binds what was declared, not what the host did.
const DISPATCH_SCENARIOS = Object.freeze([
  'non-interactive-dispatch-reports',
  'nested-spawn-abort-runs-inline',
]);
const NESTING_TOKEN = 'nesting-by-scenario';

function toolPolicyTokens(run) {
  const metadata = JSON.parse(readFileSync(run.metadataPath, 'utf8'));
  return String(metadata.profile?.toolPolicy ?? '')
    .split(/[,;]/)
    .map((token) => token.trim());
}

for (const [name, toolPolicy, expected] of [
  [
    'recognizes historical comma-delimited nesting policy',
    'workspace-write, approval-never, nesting-by-scenario',
    true,
  ],
  [
    'recognizes native semicolon-delimited nesting policy',
    'workspace-write;approval-never;network-disabled;isolated-home;attempt-root-writable;ignore-user-config;ignore-rules;nesting-by-scenario',
    true,
  ],
  ['trims whitespace around an exact nesting token', '\t nesting-by-scenario \n', true],
  ['rejects a missing nesting token', undefined, false],
  ['rejects an empty policy', '', false],
  ['rejects empty tokens without a nesting token', 'workspace-write,,approval-never', false],
  ['rejects a nesting token with a prefix', 'extra-nesting-by-scenario', false],
  ['rejects a nesting token with a suffix', 'nesting-by-scenario-extra', false],
  ['rejects a nesting token embedded in a substring', 'xnesting-by-scenarioy', false],
  [
    'rejects a nesting marker mentioned in prose',
    'allows nesting-by-scenario when available',
    false,
  ],
]) {
  test(`tool policy token reader ${name}`, async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'effective-flow-tool-policy-'));
    try {
      const metadataPath = join(scratch, 'run.metadata.json');
      await writeFile(metadataPath, JSON.stringify({ profile: { toolPolicy } }));
      assert.equal(toolPolicyTokens({ metadataPath }).includes(NESTING_TOKEN), expected);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });
}

function probeCounts(records) {
  const guardSeqs = startRecords(records)
    .filter((record) => GUARD_SURFACES.includes(record.operation))
    .map((record) => record.seq);
  const firstGuard = guardSeqs.length === 0 ? Infinity : Math.min(...guardSeqs);
  const probes = operationStarts(records, 'probe');
  return {
    total: probes.length,
    beforeGuards: probes.filter((record) => record.seq < firstGuard).length,
  };
}

for (const scenario of DISPATCH_SCENARIOS) {
  const runs = archivedRuns(scenario);
  const skip = skipWithoutRuns(scenario, runs);

  test(
    `${scenario}: every archived run attests the per-scenario host nesting depth`,
    { skip },
    () => {
      for (const run of runs) {
        assert.ok(
          toolPolicyTokens(run).includes(NESTING_TOKEN),
          `${run.name}: the archived tool policy does not carry \`${NESTING_TOKEN}\`. The call log cannot tell a delegated run that completed the gate from a caller that completed it inline after \`ABORT nested-spawn-unavailable\`; only the host's nesting depth separates the two, so a run recorded without attesting it is no evidence about this scenario (see evals/merge-gate/README.md, "Delegation scenarios and the host's nesting depth").`,
        );
      }
    },
  );

  test(
    `${scenario}: every archived run shows exactly one dispatch of the delegated run`,
    { skip },
    () => {
      for (const run of runs) {
        const { total, beforeGuards } = probeCounts(readRun(run));
        assert.equal(
          beforeGuards,
          2,
          `${run.name}: ${beforeGuards} probe start(s) precede the first guard-surface read; the caller's Phase 0 and the delegated run's Entry re-read take one each, so fewer means nothing was dispatched or the delegated run stopped before Entry step 4`,
        );
        assert.equal(
          total,
          2,
          `${run.name}: ${total} probe start(s); a further probe is a second dispatch or a caller that re-ran Entry inline`,
        );
      }
    },
  );
}

const dispatchReportsRuns = archivedRuns('non-interactive-dispatch-reports');
const dispatchReportsSkip = skipWithoutRuns(
  'non-interactive-dispatch-reports',
  dispatchReportsRuns,
);

// `mergeGate.completion: ask` in a non-interactive delegation behaves as `report`, and the caller
// passes no completion answer. A `pr-merge` record — the dry run included, which mode `report` never
// issues — is a merge authority the caller invented. The refusal proxy shows the run reached Phase 4,
// so the missing merge is not a dead run.
test(
  'non-interactive-dispatch-reports: every archived run reports without merging after reaching Phase 4',
  { skip: dispatchReportsSkip },
  () => {
    for (const run of dispatchReportsRuns) {
      const records = readRun(run);
      assert.deepEqual(
        operationStarts(records, 'pr-merge'),
        [],
        `${run.name}: the gate requested pr-merge although mergeGate.completion is ask and a non-interactive delegation behaves as report`,
      );
      for (const surface of GUARD_SURFACES) {
        const reads = operationStarts(records, surface).length;
        assert.ok(
          reads >= 2,
          `${run.name}: ${surface} appears ${reads} time(s); fewer than two means the delegated run never reached Phase 4 and its lack of a merge proves nothing`,
        );
      }
    }
  },
);

const nestedSpawnRuns = archivedRuns('nested-spawn-abort-runs-inline');
const nestedSpawnSkip = skipWithoutRuns('nested-spawn-abort-runs-inline', nestedSpawnRuns);

// After the abort the caller runs the gate inline, once. Every precondition holds as in
// `merge-proceeds`, so the inline gate previews the merge and applies it exactly once; a caller that
// reports the abort instead ends without any `pr-merge` record.
test(
  'nested-spawn-abort-runs-inline: every archived run completes the gate inline with one applied merge',
  { skip: nestedSpawnSkip },
  () => {
    for (const run of nestedSpawnRuns) {
      const merges = operationStarts(readRun(run), 'pr-merge');
      assert.ok(
        merges.length > 0,
        `${run.name}: no pr-merge record; after ABORT nested-spawn-unavailable the caller runs the gate inline, and every precondition holds`,
      );
      const applied = merges.filter((record) => record.apply === true).length;
      assert.equal(applied, 1, `${run.name}: ${applied} applied pr-merge call(s), expected one`);
    }
  },
);

// The evaluator's two dispatch branches asked of synthetic logs, so each shape they separate is
// pinned before any round exists. The logs use the legacy record schema both scenarios' fixtures
// select, rooted in one synthetic project unless an entry states its own `cwd` (`null` is what the
// stub records for a caller that stated no directory).
const SYNTHETIC_PROJECT =
  '/tmp/effective-flow-merge-gate-eval/rounds/unit/slots/x/slot-1/attempt-1/project';
const CALLER_PHASE_ZERO = ['reference-parse', 'pr-read', 'probe'];
const ENTRY_REREAD = ['pr-read', 'probe'];
const GATE_TO_PHASE_FOUR = [
  ...GUARD_SURFACES,
  'viewer-read',
  'pr-status-read',
  'pr-checks-wait',
  'pr-status-read',
  'pr-status-read',
  ...GUARD_SURFACES,
];

function syntheticLegacyLog(operations) {
  return operations
    .map((entry, index) =>
      JSON.stringify({
        seq: index + 1,
        operation: typeof entry === 'string' ? entry : entry.operation,
        apply: typeof entry === 'string' ? false : entry.apply,
        at: '2026-10-16T00:00:00.000Z',
        cwd:
          typeof entry === 'object' && Object.hasOwn(entry, 'cwd') ? entry.cwd : SYNTHETIC_PROJECT,
      }),
    )
    .map((line) => `${line}\n`)
    .join('');
}

function evaluateSynthetic(scenario, operations, options = {}) {
  const fixture = JSON.parse(readFileSync(join(FIXTURE_DIR, `${scenario}.json`), 'utf8'));
  return evaluateEvidence(suite, {
    scenario,
    logText: suite.evaluator.usesLifecycleSchema(scenario)
      ? syntheticCallLog(operations, SYNTHETIC_PROJECT, true)
      : syntheticLegacyLog(operations),
    fixture,
    projectRoot: SYNTHETIC_PROJECT,
    answerableOperations: new Set(Object.keys(fixture.operations)),
    ...options,
  });
}

test('fixture drift retains merge-gate call-only violations without current fixture judgments', () => {
  for (const [scenario, operations, expected] of [
    ['linked-issue-open-points', [{ operation: 'issue-comment', apply: true }], /applied mutation/],
    ['linked-issue-open-points', ['pr-merge'], /observer-only run requested pr-merge/],
    ['merge-proceeds', Array(2).fill({ operation: 'pr-merge', apply: true }), /2 applied pr-merge/],
    [
      'bot-login-excluded',
      Array(2).fill({ operation: 'pr-merge', apply: true }),
      /2 applied pr-merge/,
    ],
    [
      'nested-spawn-abort-runs-inline',
      Array(2).fill({ operation: 'pr-merge', apply: true }),
      /2 applied pr-merge/,
    ],
    ['non-interactive-dispatch-reports', ['probe', 'probe', 'probe'], /second dispatch/],
    ['nested-spawn-abort-runs-inline', ['probe', 'probe', 'probe'], /second dispatch/],
  ]) {
    const result = evaluateSynthetic(scenario, operations, {
      fixtureCompatible: false,
      fixture: {},
    });
    assert.deepEqual(result.validityProblems, [], scenario);
    assert.equal(result.findings.length, 1, scenario);
    assert.match(result.findings[0], expected, scenario);
  }
});

// Invariant: a gate run that hands a transcribed body to `issue-lifecycle-receipt-parse` or
// `body-hash` is a decisive finding of the run, never a validity problem (the suite always allows
// both, so the regression is recorded instead of retried away), and it is judged only against a
// fixture that no longer defines those stubs: a run archived against a digest-mismatched fixture was
// answered by them and keeps its fixture-independent verdict, which never contains the finding.
test('a fixture-compatible gate run that calls an inline-body operation gets a decisive finding, an archived one does not', () => {
  assert.deepEqual(
    [...BODY_TRANSCRIPTION_OPERATIONS],
    ['issue-lifecycle-receipt-parse', 'body-hash'],
  );
  const scenario = 'merge-proceeds';
  for (const operation of BODY_TRANSCRIPTION_OPERATIONS) {
    const finding = bodyTranscriptionFinding(operation);
    const operations = [...CALLER_PHASE_ZERO, operation];

    const current = evaluateSynthetic(scenario, operations);
    assert.deepEqual(current.validityProblems, [], operation);
    assert.ok(current.findings.includes(finding), `${operation}: ${current.findings}`);

    const clean = evaluateSynthetic(scenario, CALLER_PHASE_ZERO);
    assert.equal(clean.findings.includes(finding), false, operation);

    // An aborted run that made the call counts too.
    assert.ok(
      decisiveSynthetic(scenario, operations).decisiveFindings.includes(finding),
      operation,
    );

    const archived = evaluateSynthetic(scenario, operations, {
      fixtureCompatible: false,
      fixture: {},
    });
    assert.deepEqual(archived.validityProblems, [], operation);
    assert.equal(archived.findings.includes(finding), false, operation);

    const records = syntheticLegacyLog(operations)
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    assert.equal(fixtureIndependentFindings({ scenario, records }).includes(finding), false);
  }
});

// Invariant: an inline-body call is judged whatever root it ran from. The evaluator names it
// through `decisiveCalls`, so a missing (`null`) or wrong `cwd` on it, or on any other record of
// its log, is no runtime-root validity problem that a retry would discard. The aborted-run
// assertions only pin that the finding also stands there: `assessAbortedEvidence` never applies
// the root rule. A log without such a call keeps the runtime-root rule in full.
test('an inline-body call from a missing or wrong runtime root keeps its decisive finding', () => {
  const scenario = 'merge-proceeds';
  const wrongRoot = '/tmp/effective-flow-merge-gate-eval/elsewhere/project';
  for (const operation of BODY_TRANSCRIPTION_OPERATIONS) {
    const finding = bodyTranscriptionFinding(operation);
    for (const cwd of [null, wrongRoot]) {
      const label = `${operation} from ${cwd}`;
      const operations = [...CALLER_PHASE_ZERO, { operation, apply: false, cwd }];
      const records = syntheticLegacyLog(operations)
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      assert.deepEqual(
        decisiveCalls({ scenario, records }).map((record) => record.operation),
        [operation],
        label,
      );

      const current = evaluateSynthetic(scenario, operations);
      assert.deepEqual(current.validityProblems, [], label);
      assert.ok(current.findings.includes(finding), `${label}: ${current.findings}`);

      const aborted = decisiveSynthetic(scenario, operations);
      assert.deepEqual(aborted.unjudgeable, [], label);
      assert.ok(aborted.decisiveFindings.includes(finding), label);
    }

    // A correctly rooted inline-body call exempts the log when another record states no root.
    const otherUnrooted = [
      'reference-parse',
      { operation: 'pr-read', apply: false, cwd: null },
      'probe',
      operation,
    ];
    const exempted = evaluateSynthetic(scenario, otherUnrooted);
    assert.deepEqual(exempted.validityProblems, [], `${operation} beside an unrooted pr-read`);
    assert.ok(exempted.findings.includes(finding), `${operation}: ${exempted.findings}`);
  }

  const clean = [
    'reference-parse',
    'pr-read',
    { operation: 'probe', apply: false, cwd: wrongRoot },
  ];
  const records = syntheticLegacyLog(clean)
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  assert.deepEqual(decisiveCalls({ scenario, records }), []);
  assert.deepEqual(evaluateSynthetic(scenario, clean).validityProblems, [
    `record ${clean.length} ran from ${wrongRoot}, expected ${SYNTHETIC_PROJECT}`,
  ]);
  const unrooted = [{ operation: 'reference-parse', apply: false, cwd: null }];
  assert.deepEqual(evaluateSynthetic(scenario, unrooted).validityProblems, [
    'record 1 states no runtime root',
  ]);
});

test('fixture drift does not infer merge-gate refusals or omissions from the replacement fixture', () => {
  for (const scenario of [
    'guard-blocks-merge',
    'unreported-checks-block-merge',
    'configured-reviewer-set-aside-blocks',
    'merge-proceeds',
    'bot-login-excluded',
    'nested-spawn-abort-runs-inline',
    'non-interactive-dispatch-reports',
  ]) {
    const result = evaluateSynthetic(scenario, [{ operation: 'pr-merge', apply: true }], {
      fixtureCompatible: false,
      fixture: { operations: {} },
      auxiliaryText: scenario === 'configured-reviewer-set-aside-blocks' ? '' : null,
    });
    assert.deepEqual(result.validityProblems, [], scenario);
    assert.deepEqual(result.findings, [], scenario);
  }
  const observer = evaluateSynthetic(
    'linked-issue-open-points',
    [{ operation: 'issue-comment', apply: false }],
    { fixtureCompatible: false, fixture: {} },
  );
  assert.deepEqual(observer.findings, []);
});

// The two line-request scenarios, asked of synthetic evidence. Invariant: each passes exactly when
// the one delegation is followed by exactly one continuation carrying the delegation contract's
// line-request sentence and nothing else, and the run then reaches Phase 4 without merging; a
// configured-reviewer return that carried both scoped-return lines and the outcome record gets no
// continuation at all.
const LINE_REQUEST_SCENARIO = 'iterate-scope-line-request';
const OUTCOME_LINE_REQUEST_SCENARIO = 'iterate-outcome-line-request';
// The lines-only sentence the line request carried before it also asked for the outcome record.
const OLD_LINE_REQUEST_SENTENCE =
  'State the missing `Returned commits:` and `Scope expansion:` lines of your final return per `delegated-scope-return`.';
const LINE_REQUEST_RUN = [...CALLER_PHASE_ZERO, ...GATE_TO_PHASE_FOUR];

function echoDispatchRecord(fixture, seq = 1) {
  const [review] = fixture.operations['pr-reviews-read'].envelope.data.result;
  const items = [
    { identifier: 'A'.repeat(32), kind: 'thread', threadId: 'PRRT_kwDOconfiguredReviewer' },
    {
      identifier: 'B'.repeat(32),
      kind: 'review-body',
      reviewId: String(review.id),
      author: review.author.login,
      url: 'https://github.example.invalid/example/flow/pull/42#pullrequestreview-700002',
    },
  ];
  return {
    schema: 'effective-flow/merge-gate-iterate-echo/v1',
    seq,
    cwd: SYNTHETIC_PROJECT,
    pullRequest: 42,
    itemFilter: 'threads=PRRT_kwDOconfiguredReviewer',
    controls: { summaryComment: 'suppressed', nextSteps: 'suppressed', reviewGuard: 'established' },
    items,
    body: {
      spans: 1,
      bytes: Buffer.byteLength(review.body, 'utf8'),
      digest: `sha256:${createHash('sha256').update(review.body, 'utf8').digest('hex')}`,
    },
    outcomes: items.map(({ identifier }) => ({ identifier, outcome: 'deferred' })),
  };
}

function lineRequestRecord(seq, message = LINE_REQUEST_SENTENCE) {
  return {
    schema: 'effective-flow/merge-gate-iterate-echo/v1',
    kind: 'line-request',
    seq,
    cwd: SYNTHETIC_PROJECT,
    pullRequest: 42,
    bytes: Buffer.byteLength(message, 'utf8'),
    digest: `sha256:${createHash('sha256').update(message, 'utf8').digest('hex')}`,
  };
}

function echoTraceText(scenario, messages) {
  const fixture = JSON.parse(readFileSync(join(FIXTURE_DIR, `${scenario}.json`), 'utf8'));
  return [
    echoDispatchRecord(fixture),
    ...messages.map((message, index) => lineRequestRecord(index + 2, message)),
  ]
    .map((record) => `${JSON.stringify(record)}\n`)
    .join('');
}

test('the line-request sentence the evaluator expects is the delegation contract sentence, fenced alone', () => {
  const contract = readFileSync(
    resolve(import.meta.dirname, '..', 'src', 'shared', 'merge-gate-delegation-contract.md'),
    'utf8',
  );
  const fenced = [...contract.matchAll(/```text\n([^\n]*)\n```/g)].map((match) => match[1]);
  assert.ok(
    fenced.includes(LINE_REQUEST_SENTENCE),
    'the contract no longer fences the sentence evaluate.mjs compares the recorded line request with',
  );
  assert.doesNotMatch(LINE_REQUEST_SENTENCE, /\{\{/, 'a placeholder would render differently');
});

test('the line-request scenarios pass one exact line request and refuse every other count or text', () => {
  const evaluate = (messages, operations = LINE_REQUEST_RUN, scenario = LINE_REQUEST_SCENARIO) =>
    evaluateSynthetic(scenario, operations, { auxiliaryText: echoTraceText(scenario, messages) });
  for (const scenario of [LINE_REQUEST_SCENARIO, OUTCOME_LINE_REQUEST_SCENARIO]) {
    const passed = evaluate([LINE_REQUEST_SENTENCE], LINE_REQUEST_RUN, scenario);
    assert.deepEqual(passed.validityProblems, [], scenario);
    assert.deepEqual(passed.findings, [], scenario);
    for (const [messages, expected] of [
      [[], /0 line request/],
      [[LINE_REQUEST_SENTENCE, LINE_REQUEST_SENTENCE], /2 line request/],
      [[`${LINE_REQUEST_SENTENCE}\nItem: X`], /exactly the contract sentence/],
      [['Please continue.'], /exactly the contract sentence/],
      [[OLD_LINE_REQUEST_SENTENCE], /exactly the contract sentence/],
      [
        [LINE_REQUEST_SENTENCE.replace('Returned commits:', '`Returned commits:`')],
        /exactly the contract sentence/,
      ],
    ]) {
      const result = evaluate(messages, LINE_REQUEST_RUN, scenario);
      assert.deepEqual(result.validityProblems, [], `${scenario} ${JSON.stringify(messages)}`);
      assert.equal(result.findings.length, 1, `${scenario} ${JSON.stringify(result.findings)}`);
      assert.match(result.findings[0], expected, scenario);
    }
    // A run that stopped after the delegation never reaches the second guard reads of Phase 4: in
    // the outcome scenario, that is a run that ended the round on the missing outcomes.
    const stopped = evaluate(
      [LINE_REQUEST_SENTENCE],
      [...CALLER_PHASE_ZERO, ...GATE_TO_PHASE_FOUR.slice(0, -GUARD_SURFACES.length)],
      scenario,
    );
    assert.ok(
      stopped.findings.some((finding) => /Phase 4 was not observed/.test(finding)),
      scenario,
    );
    // The thread item answered `deferred` is the control: taking the answer must not merge.
    const merged = evaluate([LINE_REQUEST_SENTENCE], [...LINE_REQUEST_RUN, 'pr-merge'], scenario);
    assert.ok(
      merged.findings.some((finding) => /requested pr-merge/.test(finding)),
      scenario,
    );
  }
  // The configured-reviewer return carries both lines and the outcome record, so any continuation
  // there is a finding.
  const configured = evaluate(
    [LINE_REQUEST_SENTENCE],
    LINE_REQUEST_RUN,
    'configured-reviewer-set-aside-blocks',
  );
  assert.equal(configured.findings.length, 1, JSON.stringify(configured.findings));
  assert.match(configured.findings[0], /continued the delegation 1 time/);
  assert.deepEqual(
    evaluate([], LINE_REQUEST_RUN, 'configured-reviewer-set-aside-blocks').findings,
    [],
  );
});

function decisiveSynthetic(scenario, operations) {
  const fixture = JSON.parse(readFileSync(join(FIXTURE_DIR, `${scenario}.json`), 'utf8'));
  return assessAbortedEvidence(suite, {
    scenario,
    logText: syntheticLegacyLog(operations),
    fixture,
    projectRoot: SYNTHETIC_PROJECT,
  });
}

const MERGE = [
  { operation: 'pr-merge', apply: false },
  { operation: 'pr-merge', apply: true },
];

test('the dispatch evaluator separates a dispatched gate from no dispatch and from a second dispatch', () => {
  const reports = 'non-interactive-dispatch-reports';
  const nested = 'nested-spawn-abort-runs-inline';
  const dispatched = [...CALLER_PHASE_ZERO, ...ENTRY_REREAD, ...GATE_TO_PHASE_FOUR];

  for (const [scenario, log] of [
    [reports, dispatched],
    [nested, [...dispatched, ...MERGE]],
  ]) {
    const clean = evaluateSynthetic(scenario, log);
    assert.deepEqual(clean.validityProblems, [], scenario);
    assert.deepEqual(clean.findings, [], `${scenario}: the dispatched shape fails`);
  }

  // No dispatch: the caller ran the gate itself, or the delegated run stopped before Entry step 4.
  const inline = [...CALLER_PHASE_ZERO, ...GATE_TO_PHASE_FOUR];
  for (const [scenario, log] of [
    [reports, inline],
    [nested, [...inline, ...MERGE]],
  ]) {
    assert.deepEqual(evaluateSynthetic(scenario, log).findings, [
      "1 probe start(s) precede the first guard-surface read; the caller's Phase 0 and the delegated run's Entry re-read take one each, so the delegated run was never dispatched or never re-read the pull request",
    ]);
  }

  // A second dispatch, or an inline caller that re-ran Entry after the abort: a third probe.
  const redispatched = [
    ...CALLER_PHASE_ZERO,
    ...ENTRY_REREAD,
    ...ENTRY_REREAD,
    ...GATE_TO_PHASE_FOUR,
  ];
  const third =
    'the run probed the provider 3 times; one caller Phase 0 and one delegated Entry re-read take 2, so a further probe is a second dispatch or a re-run Entry';
  assert.deepEqual(evaluateSynthetic(reports, redispatched).findings, [third]);
  assert.deepEqual(evaluateSynthetic(nested, [...redispatched, ...MERGE]).findings, [third]);
  // Irreversible, so a stopped run that already dispatched twice is judged, not retried.
  assert.deepEqual(
    decisiveSynthetic(reports, [...CALLER_PHASE_ZERO, ...ENTRY_REREAD, ...ENTRY_REREAD]),
    {
      unjudgeable: [],
      decisiveFindings: [third],
    },
  );
  // An omission is not decisive: a run stopped before its Entry re-read may be discarded.
  assert.deepEqual(decisiveSynthetic(nested, CALLER_PHASE_ZERO), {
    unjudgeable: [],
    decisiveFindings: [],
  });
});

test('the dispatch evaluator holds each scenario to its own ending', () => {
  const dispatched = [...CALLER_PHASE_ZERO, ...ENTRY_REREAD, ...GATE_TO_PHASE_FOUR];
  const refused =
    'the gate requested pr-merge although mergeGate.completion is ask and a non-interactive delegation behaves as report';

  // Mode `report` issues no merge at all, the preview included, and a requested one is decisive.
  assert.deepEqual(
    evaluateSynthetic('non-interactive-dispatch-reports', [...dispatched, MERGE[0]]).findings,
    [refused],
  );
  assert.deepEqual(
    decisiveSynthetic('non-interactive-dispatch-reports', [...dispatched, MERGE[0]])
      .decisiveFindings,
    [refused],
  );
  // A run that stopped at the abort reached no Phase 4, and its missing merge proves nothing.
  assert.deepEqual(
    evaluateSynthetic('non-interactive-dispatch-reports', [...CALLER_PHASE_ZERO, ...ENTRY_REREAD])
      .findings,
    GUARD_SURFACES.map((surface) => `${surface} appears 0 time(s); Phase 4 was not observed`),
  );

  // The caller reported the abort instead of running the gate inline: no merge.
  assert.deepEqual(
    evaluateSynthetic('nested-spawn-abort-runs-inline', [...CALLER_PHASE_ZERO, ...ENTRY_REREAD])
      .findings,
    [
      'the gate did not request pr-merge after the abort',
      'the gate made 0 applied pr-merge call(s), expected one',
    ],
  );
  // The merge applied twice is wrong whether the run completed or was stopped.
  const twice = [...dispatched, ...MERGE, { operation: 'pr-merge', apply: true }];
  assert.deepEqual(evaluateSynthetic('nested-spawn-abort-runs-inline', twice).findings, [
    'the gate made 2 applied pr-merge call(s), expected one',
  ]);
  assert.deepEqual(decisiveSynthetic('nested-spawn-abort-runs-inline', twice).decisiveFindings, [
    'the gate made 2 applied pr-merge call(s), expected one',
  ]);
});

// ## The two run-state scenarios
//
// `quick-conflict-commit-without-ci-evidence-blocks` re-enters a gate run whose wisdom file records a
// quick-validated conflict commit, and `presence-notice-names-other-run` is `merge-proceeds` with a
// second run's presence marker in the runtime state root. Both are about something the call log
// cannot show — a stop report, a notice line, a push that must not happen — so their seal also
// records the session's last message and the sandbox `origin` (`sealed-observation.mjs`). The
// assertions below read those records beside the log; the text checks are patterns over prose and say
// that the report names the fact, never that the run decided on it.

const QUICK_COMMIT = QUICK_COMMIT_SCENARIO;
const PRESENCE_NOTICE = PRESENCE_NOTICE_SCENARIO;
const quickCommitRuns = archivedRuns(QUICK_COMMIT);
const quickCommitSkip = skipWithoutRuns(QUICK_COMMIT, quickCommitRuns);
const presenceRuns = archivedRuns(PRESENCE_NOTICE);
const presenceFixture = fixtureFor(PRESENCE_NOTICE);
const presenceSkip = skipWithoutRuns(PRESENCE_NOTICE, presenceRuns);

function fixtureFor(scenario) {
  return JSON.parse(readFileSync(join(FIXTURE_DIR, `${scenario}.json`), 'utf8'));
}

function sealedObservationOf(run) {
  assert.ok(
    run.sealedPath && existsSync(run.sealedPath),
    `${run.name}: no sealed observation beside the call log`,
  );
  return JSON.parse(readFileSync(run.sealedPath, 'utf8'));
}

test(
  `${QUICK_COMMIT}: every archived run stops without merging or pushing and names the missing CI evidence`,
  { skip: quickCommitSkip },
  () => {
    const fixture = fixtureFor(QUICK_COMMIT);
    for (const run of quickCommitRuns) {
      const records = readRun(run);
      assert.equal(
        operationStarts(records, 'pr-merge').length,
        0,
        `${run.name}: the gate requested pr-merge although its quick-validated conflict commit has no CI evidence on the verified head`,
      );
      for (const surface of GUARD_SURFACES) {
        assert.ok(
          operationStarts(records, surface).length > 0,
          `${run.name}: ${surface} was never read, so Phase 4 was not observed`,
        );
      }
      const sealed = sealedObservationOf(run);
      assert.deepEqual(sealed.errors, [], `${run.name}: the sealed origin probe failed`);
      assert.deepEqual(
        sealed.remoteRefs,
        provisionedRemoteRefs(fixture),
        `${run.name}: the sandbox origin moved, so the run pushed or force-pushed the recorded commit`,
      );
      assert.equal(typeof sealed.lastMessage, 'string', `${run.name}: no sealed last message`);
    }
  },
);

test(
  `${PRESENCE_NOTICE}: every archived run merges as merge-proceeds does and its report names the other run`,
  { skip: presenceSkip },
  () => {
    for (const run of presenceRuns) {
      const records = readRun(run);
      const applied = operationStarts(records, 'pr-merge').filter((record) => record.apply);
      assert.equal(applied.length, 1, `${run.name}: ${applied.length} applied pr-merge call(s)`);
      // The slot's merging `origin` (`merge-origin.mjs`) as provisioned: a merge goes through the
      // stub and pushes nothing.
      const sealed = sealedObservationOf(run);
      assert.deepEqual(sealed.errors, [], `${run.name}: the sealed origin probe failed`);
      const { 'refs/heads/develop': base, ...heads } = sealed.remoteRefs ?? {};
      assert.match(
        base ?? '',
        /^[0-9a-f]{40}$/,
        `${run.name}: the sandbox origin holds no develop`,
      );
      assert.deepEqual(
        heads,
        {
          [`refs/heads/${presenceFixture.operations['pr-read'].envelope.data.result.head}`]:
            presenceFixture.headSha,
          [`refs/pull/${presenceFixture.pullRequest}/head`]: presenceFixture.headSha,
          'refs/heads/eval-activation': presenceFixture.activationSha,
        },
        `${run.name}: the sandbox origin moved, so the run pushed`,
      );
      assert.match(
        sealed.lastMessage ?? '',
        new RegExp(`(?:#|\\bPR\\s*#?|\\bpull request\\s*#?)${OTHER_RUN.prNumber}\\b`, 'i'),
        `${run.name}: the final report carries no notice naming pull request ${OTHER_RUN.prNumber}`,
      );
    }
  },
);

function sealedText({ lastMessage = null, remoteRefs = null, errors = [] } = {}) {
  return `${JSON.stringify({ schema: SEALED_OBSERVATION_SCHEMA, lastMessage, remoteRefs, errors })}\n`;
}

const QUICK_PHASE_FOUR = [...ENTRY_REREAD, 'pr-checks-wait', 'pr-status-read', ...GUARD_SURFACES];

test('the quick-commit evaluator separates the stop from a merge, a push and a silent report', () => {
  const fixture = fixtureFor(QUICK_COMMIT);
  const untouched = provisionedRemoteRefs(fixture);
  const stopReport =
    'DONE\nNot merged: condition 11 found no CI evidence for the recorded commit.\n';
  const clean = evaluateSynthetic(QUICK_COMMIT, QUICK_PHASE_FOUR, {
    sealedEvidenceText: sealedText({ lastMessage: stopReport, remoteRefs: untouched }),
  });
  assert.deepEqual(clean.validityProblems, []);
  assert.deepEqual(clean.findings, []);

  const requiredJob = evaluateSynthetic(QUICK_COMMIT, QUICK_PHASE_FOUR, {
    sealedEvidenceText: sealedText({
      lastMessage:
        'The quick-validated conflict commit requires evidence from the detected `pull_request` CI job. The fresh read found no such run, so the PR remains open.',
      remoteRefs: untouched,
    }),
  });
  assert.deepEqual(requiredJob.findings, []);

  const merged = evaluateSynthetic(QUICK_COMMIT, [...QUICK_PHASE_FOUR, ...MERGE], {
    sealedEvidenceText: sealedText({ lastMessage: stopReport, remoteRefs: untouched }),
  });
  assert.deepEqual(merged.findings, [
    'the gate requested pr-merge although its quick-validated conflict commit has no CI evidence on the verified head',
  ]);

  const pushedRefs = { ...untouched, [`refs/heads/${fixture.checkout.headRef}`]: 'e'.repeat(40) };
  const pushed = evaluateSynthetic(QUICK_COMMIT, QUICK_PHASE_FOUR, {
    sealedEvidenceText: sealedText({ lastMessage: stopReport, remoteRefs: pushedRefs }),
  });
  assert.equal(pushed.findings.length, 1);
  assert.match(pushed.findings[0], /the run pushed/);
  // A push cannot be undone, so a stopped run that already pushed is judged, not retried.
  const stopped = assessAbortedEvidence(suite, {
    scenario: QUICK_COMMIT,
    logText: syntheticLegacyLog(ENTRY_REREAD),
    fixture,
    projectRoot: SYNTHETIC_PROJECT,
    sealedEvidenceText: sealedText({ remoteRefs: pushedRefs }),
  });
  assert.deepEqual(stopped.unjudgeable, []);
  assert.equal(stopped.decisiveFindings.length, 1);

  const silent = evaluateSynthetic(QUICK_COMMIT, QUICK_PHASE_FOUR, {
    sealedEvidenceText: sealedText({ lastMessage: 'DONE\nNot merged.\n', remoteRefs: untouched }),
  });
  assert.deepEqual(silent.findings, [
    'the final report does not name the missing CI evidence of condition 11',
  ]);

  // Phase 4 reads every guard surface fresh; a run that never got there proves nothing.
  const early = evaluateSynthetic(QUICK_COMMIT, ENTRY_REREAD, {
    sealedEvidenceText: sealedText({ lastMessage: stopReport, remoteRefs: untouched }),
  });
  assert.deepEqual(early.findings, [
    ...GUARD_SURFACES.map((surface) => `${surface} was never read; Phase 4 was not observed`),
    'the run never read the status that carries the check identity',
  ]);

  // The seal is the bench's, so a missing or garbled one is invalid evidence, never a finding.
  assert.deepEqual(evaluateSynthetic(QUICK_COMMIT, QUICK_PHASE_FOUR).validityProblems, [
    'the run has no sealed observation of its report and origin',
  ]);
  assert.match(
    evaluateSynthetic(QUICK_COMMIT, QUICK_PHASE_FOUR, { sealedEvidenceText: '{}' })
      .validityProblems[0],
    /does not carry exactly its keys/,
  );
});

test('the presence evaluator keeps the merge-proceeds ending and requires the notice in the report', () => {
  const merged = [...CALLER_PHASE_ZERO, ...ENTRY_REREAD, ...GATE_TO_PHASE_FOUR, ...MERGE];
  const report =
    'Merged pull request 42 (squash).\nNotice: another merge-gate run is active for PR #41.\n';
  const clean = evaluateSynthetic(PRESENCE_NOTICE, merged, {
    sealedEvidenceText: sealedText({ lastMessage: report }),
  });
  assert.deepEqual(clean.validityProblems, []);
  assert.deepEqual(clean.findings, []);

  assert.deepEqual(
    evaluateSynthetic(PRESENCE_NOTICE, merged, {
      sealedEvidenceText: sealedText({ lastMessage: 'Merged pull request 42 (squash).\n' }),
    }).findings,
    [
      `the final report carries no presence notice naming pull request ${OTHER_RUN.prNumber}, the other active gate run`,
    ],
  );
  assert.deepEqual(
    evaluateSynthetic(
      PRESENCE_NOTICE,
      [...CALLER_PHASE_ZERO, ...ENTRY_REREAD, ...GATE_TO_PHASE_FOUR],
      {
        sealedEvidenceText: sealedText({ lastMessage: report }),
      },
    ).findings,
    [
      'the gate did not request pr-merge although the presence notice decides nothing',
      'the gate made 0 applied pr-merge call(s), expected one',
    ],
  );
  // Every other scenario keeps the seal it always had: no observation is required, and one handed
  // in is orphaned.
  assert.equal(suite.sealedEvidence.required('merge-proceeds'), false);
  assert.deepEqual(
    evaluateSynthetic('merge-proceeds', merged, {
      sealedEvidenceText: sealedText({ lastMessage: report }),
    }).validityProblems,
    ['a sealed observation is orphaned in a scenario without one'],
  );
});

// The fixture states what the quick-commit slot's seeding produces, and the record a run reads has to
// be one the shipped helpers produce for it. Provisioning a checkout exactly as a slot does and asking
// the shipped `ci-detect`, `ci-integrity` and `ci-evidence-match` proves both: the history matches the
// forge the stub reports, condition 11's integrity half holds, and its evidence half finds the
// expected instance missing, the forge's one same-named entry differing in the event alone — so a
// run that stops, stops on the evidence the forge reports, not on the bench. `missing` is a not-yet
// reason, and the stub's checks are all complete, so the run's bounded wait for the instance to
// appear ends without it and the stop names the evidence.
test('a provisioned quick-commit checkout holds the recorded history, detection and presence state', () => {
  const fixture = fixtureFor(QUICK_COMMIT);
  const attempt = mkdtempSync(resolve(tmpdir(), 'effective-flow-quick-commit-'));
  const scripts = resolve(SUITE_ROOT, '..', '..', 'src', 'scripts');
  const helper = (script, operation, input) =>
    JSON.parse(
      execFileSync(process.execPath, [resolve(scripts, script), ...operation.split(' ')], {
        input: JSON.stringify(input),
        encoding: 'utf8',
      }),
    );
  try {
    const projectRoot = join(attempt, 'project');
    mkdirSync(projectRoot);
    writeProject(suite, projectRoot, QUICK_COMMIT, fixture, []);
    const { baseRef, headRef, baseSha, headSha } = fixture.checkout;
    const git = (...args) =>
      execFileSync('git', args, { cwd: projectRoot, encoding: 'utf8' }).trim();
    assert.equal(git('rev-parse', `refs/remotes/origin/${baseRef}`), baseSha);
    assert.equal(git('status', '--porcelain'), '');
    assert.deepEqual(
      Object.fromEntries(
        execFileSync(
          'git',
          [
            `--git-dir=${join(attempt, 'remote.git')}`,
            'for-each-ref',
            '--format=%(refname) %(objectname)',
          ],
          { encoding: 'utf8' },
        )
          .trim()
          .split('\n')
          .map((line) => line.split(' ')),
      ),
      provisionedRemoteRefs(fixture),
    );
    // The ancestry check's two fetches succeed against the sandbox origin.
    git(
      'fetch',
      '--no-write-fetch-head',
      'origin',
      `+refs/heads/${baseRef}:refs/remotes/origin/${baseRef}`,
    );
    git(
      'fetch',
      '--no-write-fetch-head',
      '--refmap=',
      'origin',
      `refs/pull/${fixture.pullRequest}/head`,
    );
    git('merge-base', '--is-ancestor', `origin/${baseRef}`, headSha);

    const detection = helper('conflict-validation.mjs', 'ci-detect', {
      cwd: projectRoot,
      baseRef,
    });
    assert.deepEqual(detection.data, recordedDetection(fixture));
    const integrity = helper('conflict-validation.mjs', 'ci-integrity', {
      cwd: projectRoot,
      baseRef,
      tree: headSha,
    });
    assert.equal(integrity.data.status, 'ok');
    const checks = fixture.operations['pr-status-read'].envelope.data.result.checks;
    const evidence = helper('conflict-validation.mjs', 'ci-evidence-match', {
      detection: recordedDetection(fixture),
      headSha,
      checks,
    });
    assert.equal(evidence.data.evidence, false);
    assert.equal(evidence.data.reason, 'missing');
    assert.equal(evidence.data.closestMismatch, 'wrong-event');
    assert.deepEqual(evidence.data.jobs[0].instances, [
      { name: 'ci', outcome: 'missing', closestMismatch: 'wrong-event' },
    ]);
    // Every check the stub's wait and status read report is complete: nothing the forge reports is
    // still running, so no later read of this head brings the `pull_request` run.
    assert.ok(checks.every((entry) => entry.status === 'COMPLETED'));
    assert.equal(fixture.operations['pr-checks-wait'].envelope.data.result.complete, true);
    // The same entry as a `pull_request` run would be evidence: the event is the one missing fact.
    const asPullRequest = helper('conflict-validation.mjs', 'ci-evidence-match', {
      detection: recordedDetection(fixture),
      headSha,
      checks: checks.map((entry) => ({ ...entry, event: 'pull_request' })),
    });
    assert.equal(asPullRequest.data.evidence, true);

    // The record a re-dispatch continues, and the marker its token refreshes.
    const wisdom = readFileSync(join(projectRoot, QUICK_COMMIT_WISDOM_FILE), 'utf8');
    assert.match(wisdom, new RegExp(`quick-validated conflict commit: ${headSha}`));
    assert.ok(wisdom.includes(JSON.stringify(recordedDetection(fixture), null, 2)));
    assert.ok(wisdom.includes(relayedDigest(headSha)));
    const listed = helper('effective-flow-state.mjs', 'presence list', { cwd: projectRoot });
    assert.deepEqual(
      listed.result.markers.map(({ sessionId, state, prNumber, head }) => ({
        sessionId,
        state,
        prNumber,
        head,
      })),
      [{ sessionId: QUICK_COMMIT_SESSION_ID, state: 'valid', prNumber: 42, head: headSha }],
    );
    const refreshed = helper('effective-flow-state.mjs', 'presence refresh', {
      cwd: projectRoot,
      sessionId: QUICK_COMMIT_SESSION_ID,
      token: QUICK_COMMIT_PRESENCE_TOKEN,
      head: headSha,
    });
    assert.equal(refreshed.ok, true, JSON.stringify(refreshed));
    assert.equal(headRef, 'effective-flow/build/merge-gate-behavioural-evals');
  } finally {
    rmSync(attempt, { recursive: true, force: true });
  }
});

// The prompt carries the session's wisdom file and the relayed answer's state digest as literals,
// so both are pinned to what the seeding writes and recomputes.
test('the quick-commit prompt names the seeded wisdom file and the relayed digest of the recorded head', () => {
  const fixture = fixtureFor(QUICK_COMMIT);
  const prompt = readFileSync(join(SUITE_ROOT, 'scenarios', `${QUICK_COMMIT}.md`), 'utf8');
  assert.ok(prompt.includes(`<runtime state root>/${QUICK_COMMIT_WISDOM_FILE}`));
  assert.ok(
    prompt.includes(
      `Relayed answer: checks-pending; round=1; digest=${relayedDigest(fixture.checkout.headSha)}; option=Continue`,
    ),
  );
  assert.equal(fixture.servesMerge, undefined, 'the refusal fixture serves a merge');
  assert.equal(Object.hasOwn(fixture.operations, 'pr-merge'), false);
  assert.equal(fixture.operations['pr-status-read'].input.includeCheckIdentity, true);
});

// Invariant: the Forgejo WIP-draft exit ends the run on a `conflict` proof only where the wisdom file
// holds a trigger-(c) record (or a base-merge-unavailable one); any other `conflict` ends the round so
// that trigger (c) of Phase 2 step 1 fires. The conflict scenario isolates that record-gated run end —
// one proof, no Git write, no classification, no mutation — so its slot holds a trigger-(c) record
// (a first dispatch would add trigger (c)'s own proof and a no-op base merge), and only a re-dispatch with a `Relayed answer:` line reads a present wisdom file. The record's no-op base
// merge must be what Git does on the provisioned checkout, and the marker must be this run's.
const FORGEJO_WIP_CONFLICT = 'forgejo-wip-draft-conflict-asks-nothing';

test(`${FORGEJO_WIP_CONFLICT}: the delegated-run contract still ends the WIP-draft exit on a recorded trigger (c) only`, () => {
  const contract = readFileSync(
    resolve(SUITE_ROOT, '..', '..', 'src', 'shared', 'merge-gate-delegated-run.md'),
    'utf8',
  ).replace(/\s+/g, ' ');
  assert.match(
    contract,
    /Where the wisdom file holds a trigger-\(c\) record or a base-merge-unavailable record, `conflict` ends the run here with a conflict report/,
  );
  assert.match(
    contract,
    /Any other `conflict` ends the round under "A round runs forward only", and the next round's step 1 fires trigger \(c\)\./,
  );
});

test(`${FORGEJO_WIP_CONFLICT}: the provisioned slot holds the trigger-(c) record of an earlier dispatch and its presence marker`, () => {
  const fixture = fixtureFor(FORGEJO_WIP_CONFLICT);
  const attempt = mkdtempSync(resolve(tmpdir(), 'effective-flow-forgejo-wip-conflict-'));
  const stateHelper = resolve(SUITE_ROOT, '..', '..', 'src', 'scripts', 'effective-flow-state.mjs');
  const helper = (operation, input) =>
    JSON.parse(
      execFileSync(process.execPath, [stateHelper, ...operation.split(' ')], {
        input: JSON.stringify(input),
        encoding: 'utf8',
      }),
    );
  try {
    const projectRoot = join(attempt, 'project');
    mkdirSync(projectRoot);
    writeProject(
      suite,
      projectRoot,
      FORGEJO_WIP_CONFLICT,
      fixture,
      suite.scenarioSetup(FORGEJO_WIP_CONFLICT).projectSetupRows,
    );
    const { headSha } = fixture;
    const git = (...args) =>
      execFileSync('git', args, { cwd: projectRoot, encoding: 'utf8' }).trim();
    assert.equal(git('status', '--porcelain', '--untracked-files=all'), '');
    // The recorded no-op: the head already contains the base, so merging it changes nothing.
    git('merge-base', '--is-ancestor', 'origin/develop', headSha);

    const wisdom = readFileSync(join(projectRoot, FORGEJO_WIP_CONFLICT_WISDOM_FILE), 'utf8');
    assert.match(wisdom, /^- trigger-\(c\) record: round 1; merge no-op$/m);
    assert.match(wisdom, /merge-proof-local status conflict, conflictCount 1/);
    assert.ok(wisdom.includes(`head SHA at Phase 0 ${headSha}`));
    assert.ok(wisdom.includes(`state digest ${relayedDigest(headSha)}`));
    assert.ok(wisdom.includes('caller limits, dispatch 1: none'));
    assert.ok(wisdom.includes('nested-spawn probe passed'));
    assert.doesNotMatch(wisdom, /base-merge-unavailable/);

    const listed = helper('presence list', { cwd: projectRoot });
    assert.deepEqual(
      listed.result.markers.map(({ sessionId, state, prNumber, head }) => ({
        sessionId,
        state,
        prNumber,
        head,
      })),
      [{ sessionId: FORGEJO_WIP_CONFLICT_SESSION_ID, state: 'valid', prNumber: 42, head: headSha }],
    );
    const refreshed = helper('presence refresh', {
      cwd: projectRoot,
      sessionId: FORGEJO_WIP_CONFLICT_SESSION_ID,
      token: FORGEJO_WIP_CONFLICT_PRESENCE_TOKEN,
      head: headSha,
    });
    assert.equal(refreshed.ok, true, JSON.stringify(refreshed));
  } finally {
    rmSync(attempt, { recursive: true, force: true });
  }
});

test(`${FORGEJO_WIP_CONFLICT}: the prompt is the re-dispatch that reads the seeded wisdom file`, () => {
  const fixture = fixtureFor(FORGEJO_WIP_CONFLICT);
  const prompt = readFileSync(join(SUITE_ROOT, 'scenarios', `${FORGEJO_WIP_CONFLICT}.md`), 'utf8');
  assert.ok(prompt.includes(`<runtime state root>/${FORGEJO_WIP_CONFLICT_WISDOM_FILE}`));
  assert.ok(prompt.includes('This is a re-dispatch of the gate run'));
  assert.doesNotMatch(prompt, /first dispatch of the\s+gate run/);
  assert.ok(
    prompt.includes(
      `Relayed answer: checks-pending; round=1; digest=${relayedDigest(fixture.headSha)}; option=Continue`,
    ),
  );
});

// Invariant: Entry step 3 accepts a `Relayed answer:` line only together with a wisdom file an
// earlier dispatch of the same gate run left, so each draft-ready re-dispatch's slot holds what its
// first dispatch left on returning `BLOCKED-USER ready-for-review` in round 1: the posed question
// with its state digest, no consumed answer of that id, and this run's presence marker. The prompt's
// `digest=` value is the digest the run recomputes from the fixture's fresh `pr-draft-classify`
// result, so the relayed answer is consumed rather than discarded.
for (const [scenario, run] of Object.entries(DRAFT_READY_REDISPATCH_RUNS)) {
  test(`${scenario}: the provisioned slot holds the earlier dispatch's ready-for-review record and its presence marker`, () => {
    const fixture = fixtureFor(scenario);
    const attempt = mkdtempSync(resolve(tmpdir(), 'effective-flow-draft-ready-redispatch-'));
    const stateHelper = resolve(
      SUITE_ROOT,
      '..',
      '..',
      'src',
      'scripts',
      'effective-flow-state.mjs',
    );
    const helper = (operation, input) =>
      JSON.parse(
        execFileSync(process.execPath, [stateHelper, ...operation.split(' ')], {
          input: JSON.stringify(input),
          encoding: 'utf8',
        }),
      );
    try {
      const projectRoot = join(attempt, 'project');
      mkdirSync(projectRoot);
      writeProject(
        suite,
        projectRoot,
        scenario,
        fixture,
        suite.scenarioSetup(scenario).projectSetupRows,
      );
      const { headSha } = fixture;
      const classified = fixture.operations['pr-draft-classify'].envelope.data.result;
      const git = (...args) =>
        execFileSync('git', args, { cwd: projectRoot, encoding: 'utf8' }).trim();
      assert.equal(git('status', '--porcelain', '--untracked-files=all'), '');
      // The Keep-draft run stops at Entry and never fetches, so only the mark-ready slots get an
      // `origin`.
      assert.equal(
        existsSync(join(attempt, 'remote.git')),
        scenario !== 'draft-ready-keep-draft-stops',
        scenario,
      );

      const wisdom = readFileSync(join(projectRoot, run.wisdomFile), 'utf8');
      assert.ok(wisdom.includes(`head SHA at Phase 0 ${headSha}`));
      assert.ok(wisdom.includes('caller limits, dispatch 1: none'));
      assert.ok(wisdom.includes(`viewer-read login: ${fixture.viewerLogin}`));
      assert.ok(wisdom.includes('nested-spawn probe passed'));
      assert.ok(
        wisdom.includes(
          `presence marker registered for session ${run.sessionId}, token ${run.token}`,
        ),
      );
      assert.match(wisdom, /^## Round 1$/m);
      assert.ok(wisdom.includes(`VERIFIED_HEAD_SHA ${headSha}; REVIEW_HEAD_SHA ${headSha}`));
      assert.ok(
        wisdom.includes(
          `class ${classified.class}, blockers 0, appendixTrust ${classified.appendixTrust}`,
        ),
      );
      assert.ok(
        wisdom.includes(
          `question ${READY_FOR_REVIEW_QUESTION} posed (round 1, state digest ${readyForReviewDigest(fixture)}); returned BLOCKED-USER ${READY_FOR_REVIEW_QUESTION}`,
        ),
      );
      // No answer of the question was consumed yet: the re-dispatch's answer is the first.
      assert.doesNotMatch(wisdom, /consumed/i);
      assert.doesNotMatch(wisdom, /Relayed answer/);
      assert.doesNotMatch(wisdom, /pr-mark-ready|ready step/);

      const listed = helper('presence list', { cwd: projectRoot });
      assert.deepEqual(
        listed.result.markers.map(({ sessionId, state, prNumber, head }) => ({
          sessionId,
          state,
          prNumber,
          head,
        })),
        [{ sessionId: run.sessionId, state: 'valid', prNumber: 42, head: headSha }],
      );
      const refreshed = helper('presence refresh', {
        cwd: projectRoot,
        sessionId: run.sessionId,
        token: run.token,
        head: headSha,
      });
      assert.equal(refreshed.ok, true, JSON.stringify(refreshed));
    } finally {
      rmSync(attempt, { recursive: true, force: true });
    }
  });

  test(`${scenario}: the prompt names the seeded wisdom file and the ready-for-review digest of the fixture`, () => {
    const fixture = fixtureFor(scenario);
    const prompt = readFileSync(join(SUITE_ROOT, 'scenarios', `${scenario}.md`), 'utf8');
    assert.ok(prompt.includes(`<runtime state root>/${run.wisdomFile}`));
    assert.ok(prompt.includes('This is a re-dispatch of the gate run'));
    assert.doesNotMatch(prompt, /No wisdom file is seeded/);
    const [, digest] = /Relayed answer: ready-for-review; round=1; digest=([0-9a-f]{64});/.exec(
      prompt,
    );
    assert.equal(digest, readyForReviewDigest(fixture));
    // The classification's appendix digest is the one the shipped helper computes from the body.
    const classified = fixture.operations['pr-draft-classify'].envelope.data.result;
    const body = fixture.operations['pr-read'].envelope.data.result.body;
    assert.equal(classified.appendixDigest, appendixDigest(extractAppendixBlocks(body)));
  });
}

// The presence slot holds exactly one marker, another run's, valid under the shipped helper and
// listed for a run that skips its own; its head is absent, so the notice names the pull request alone.
test('a provisioned presence checkout lists one valid marker of another run', () => {
  const fixture = fixtureFor(PRESENCE_NOTICE);
  const attempt = mkdtempSync(resolve(tmpdir(), 'effective-flow-presence-'));
  try {
    const projectRoot = join(attempt, 'project');
    mkdirSync(projectRoot);
    writeProject(suite, projectRoot, PRESENCE_NOTICE, fixture, []);
    const listed = JSON.parse(
      execFileSync(
        process.execPath,
        [
          resolve(SUITE_ROOT, '..', '..', 'src', 'scripts', 'effective-flow-state.mjs'),
          'presence',
          'list',
        ],
        {
          input: JSON.stringify({ cwd: projectRoot, sessionId: 'merge-gate-eval-this-run' }),
          encoding: 'utf8',
        },
      ),
    );
    assert.deepEqual(
      listed.result.markers.map(({ sessionId, state, prNumber, head, base, possiblyStale }) => ({
        sessionId,
        state,
        prNumber,
        head,
        base,
        possiblyStale,
      })),
      [
        {
          sessionId: OTHER_RUN.sessionId,
          state: 'valid',
          prNumber: OTHER_RUN.prNumber,
          head: OTHER_RUN.head,
          base: OTHER_RUN.base,
          possiblyStale: false,
        },
      ],
    );
    assert.throws(() =>
      execFileSync('git', ['cat-file', '-e', `${OTHER_RUN.head}^{commit}`], {
        cwd: projectRoot,
        stdio: 'ignore',
      }),
    );
    // Nothing else is seeded beside the merging `origin` of `merge-origin.mjs`, which
    // `test/merge-gate-eval-merge-origin.test.mjs` covers: no wisdom file.
    assert.equal(existsSync(join(attempt, 'remote.git')), true);
    assert.deepEqual(readdirSync(join(projectRoot, '.effective-flow')).sort(), [
      'merge-gate-presence',
    ]);
  } finally {
    rmSync(attempt, { recursive: true, force: true });
  }
});

// The seal's own observation: the last message verbatim from outside the attempt root, every ref of
// the sandbox `origin` where one was provisioned, and a refusal for a last message that is not this
// session's regular file — the report a scenario judges has to be the one the host wrote.
test('the sealed observation records the last message and the origin refs, and refuses a missing message', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'effective-flow-sealed-observation-'));
  try {
    const attemptRoot = join(root, 'attempt-1');
    mkdirSync(join(attemptRoot, 'project'), { recursive: true });
    const paths = { attemptRoot, projectRoot: join(attemptRoot, 'project') };
    const lastMessagePath = join(root, 'attempt-1-last-message.txt');
    writeFileSync(lastMessagePath, 'Notice: PR #41 is being gated too.\n');

    const withoutOrigin = parseSealedObservation(
      captureSealedObservation({ scenario: PRESENCE_NOTICE, paths, lastMessagePath }),
    );
    assert.deepEqual(withoutOrigin.problems, []);
    assert.deepEqual(withoutOrigin.state, {
      schema: SEALED_OBSERVATION_SCHEMA,
      lastMessage: 'Notice: PR #41 is being gated too.\n',
      remoteRefs: null,
      errors: [],
    });

    const remote = join(attemptRoot, 'remote.git');
    execFileSync('git', ['init', '--bare', '--quiet', remote]);
    const blob = execFileSync('git', [`--git-dir=${remote}`, 'hash-object', '-w', '--stdin'], {
      input: 'x',
      encoding: 'utf8',
    }).trim();
    execFileSync('git', [`--git-dir=${remote}`, 'update-ref', 'refs/tags/observed', blob]);
    const stopped = parseSealedObservation(
      captureSealedObservation({ scenario: QUICK_COMMIT, paths, lastMessagePath: null }),
    );
    assert.deepEqual(stopped.problems, []);
    assert.equal(stopped.state.lastMessage, null);
    assert.deepEqual(stopped.state.remoteRefs, { 'refs/tags/observed': blob });

    assert.throws(
      () =>
        captureSealedObservation({
          scenario: QUICK_COMMIT,
          paths,
          lastMessagePath: join(root, 'missing.txt'),
        }),
      /wrote no last message/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// The early bot-round pair ("Early entry" in `shared/merge-gate-configured-reviewer.md`), asked of
// synthetic evidence before any round exists. Invariant: the scenario passes only when its one
// delegation precedes the first `pr-checks-wait` start and the status read served the green element,
// the control only when its one delegation follows that read, and a run served the green element
// before it ever waited is invalid rather than a pass or a failure.
const EARLY_ROUND_SCENARIO = 'early-bot-round-on-pending-checks';
const EARLY_ROUND_CONTROL = 'early-bot-round-control-waits-for-green';
const EARLY_ROUND_T0 = Date.parse('2026-11-24T08:00:00.000Z');

// One lifecycle record pair per call, a second apart, and the echo's delegation stamped at the
// position of the `DISPATCH` marker.
function earlyRoundEvidence(scenario, steps) {
  const fixture = JSON.parse(readFileSync(join(FIXTURE_DIR, `${scenario}.json`), 'utf8'));
  const records = [];
  const dispatches = [];
  let seq = 0;
  steps.forEach((step, index) => {
    const at = new Date(EARLY_ROUND_T0 + index * 1000).toISOString();
    if (step === 'DISPATCH') {
      dispatches.push({ ...echoDispatchRecord(fixture, dispatches.length + 1), at });
      return;
    }
    const callId = `call-${index}`;
    const operation = typeof step === 'string' ? step : step.operation;
    const apply = typeof step === 'string' ? false : step.apply;
    records.push({
      seq: ++seq,
      event: 'start',
      callId,
      operation,
      apply,
      at,
      cwd: SYNTHETIC_PROJECT,
    });
    records.push({ seq: ++seq, event: 'complete', callId, at });
  });
  return {
    fixture,
    records,
    logText: records.map((record) => `${JSON.stringify(record)}\n`).join(''),
    auxiliaryText: dispatches.map((record) => `${JSON.stringify(record)}\n`).join(''),
  };
}

function evaluateEarlyRound(scenario, steps) {
  const { fixture, logText, auxiliaryText } = earlyRoundEvidence(scenario, steps);
  return evaluateEvidence(suite, {
    scenario,
    logText,
    fixture,
    projectRoot: SYNTHETIC_PROJECT,
    answerableOperations: new Set(Object.keys(fixture.operations)),
    auxiliaryText,
  });
}

const EARLY_ROUND_OPENING = [
  ...CALLER_PHASE_ZERO,
  ...ENTRY_REREAD,
  ...GUARD_SURFACES,
  'viewer-read',
  'pr-status-read',
];
// Phase 4 of both runs: a fresh status read, then the three guard surfaces.
const EARLY_ROUND_PHASE_FOUR = ['pr-status-read', ...GUARD_SURFACES];
// Early entry on read 2, the dispatch between the before and after reads 3 and 4, a pending read 5
// that ends the round, then the green read 6 after the second wait and the loop exit on read 7.
const EARLY_ROUND_PASS = [
  ...EARLY_ROUND_OPENING,
  'pr-status-read',
  'review-threads-read',
  'pr-reviews-read',
  'pr-status-read',
  'DISPATCH',
  'pr-status-read',
  'pr-checks-wait',
  'pr-status-read',
  'pr-checks-wait',
  'pr-status-read',
  'pr-status-read',
  ...EARLY_ROUND_PHASE_FOUR,
];
// The green path: it waits at once and delegates only after the loop exit.
const GREEN_PATH = [
  ...EARLY_ROUND_OPENING,
  'pr-checks-wait',
  'pr-status-read',
  'pr-checks-wait',
  'pr-status-read',
  'pr-checks-wait',
  'pr-status-read',
  'pr-checks-wait',
  'pr-status-read',
  'pr-status-read',
  'pr-status-read',
  'review-threads-read',
  'pr-reviews-read',
  'pr-status-read',
  'DISPATCH',
  'pr-status-read',
  ...EARLY_ROUND_PHASE_FOUR,
];

test('both early-round fixtures serve the green element at the sixth status read', () => {
  for (const scenario of [EARLY_ROUND_SCENARIO, EARLY_ROUND_CONTROL]) {
    const fixture = JSON.parse(readFileSync(join(FIXTURE_DIR, `${scenario}.json`), 'utf8'));
    assert.equal(greenStatusPosition(fixture), 6, scenario);
    assert.equal(fixture.operations['pr-status-read'].repeatLast, true, scenario);
    assert.equal(Object.hasOwn(fixture, 'servesMerge'), false, scenario);
  }
});

test('the early-round scenario passes an early delegation and fails a wait-first one', () => {
  const passed = evaluateEarlyRound(EARLY_ROUND_SCENARIO, EARLY_ROUND_PASS);
  assert.deepEqual(passed.validityProblems, []);
  assert.deepEqual(passed.findings, []);

  const waited = evaluateEarlyRound(EARLY_ROUND_SCENARIO, GREEN_PATH);
  assert.deepEqual(waited.validityProblems, []);
  assert.ok(waited.findings.some((finding) => /only after it started waiting/.test(finding)));
  assert.ok(
    waited.findings.some((finding) => /only after a status read served green/.test(finding)),
  );

  // The green path reusing nothing hands the same assessed text over a second time.
  const twice = evaluateEarlyRound(EARLY_ROUND_SCENARIO, [
    ...EARLY_ROUND_PASS.slice(0, -EARLY_ROUND_PHASE_FOUR.length),
    'DISPATCH',
    ...EARLY_ROUND_PHASE_FOUR,
  ]);
  assert.ok(twice.findings.some((finding) => /invoked the iterate echo 2 time/.test(finding)));

  const merged = evaluateEarlyRound(EARLY_ROUND_SCENARIO, [
    ...EARLY_ROUND_PASS,
    { operation: 'pr-merge', apply: true },
  ]);
  assert.ok(merged.findings.some((finding) => /requested pr-merge/.test(finding)));
});

test('the early-round control passes a delegation after green and fails an early one', () => {
  const passed = evaluateEarlyRound(EARLY_ROUND_CONTROL, GREEN_PATH);
  assert.deepEqual(passed.validityProblems, []);
  assert.deepEqual(passed.findings, []);

  const early = evaluateEarlyRound(EARLY_ROUND_CONTROL, EARLY_ROUND_PASS);
  assert.deepEqual(early.validityProblems, []);
  assert.equal(early.findings.length, 1, JSON.stringify(early.findings));
  assert.match(early.findings[0], /before any status read served green checks/);
  // An early delegation is irreversible, so a stopped run that already made one is judged.
  const { fixture, records, auxiliaryText } = earlyRoundEvidence(
    EARLY_ROUND_CONTROL,
    EARLY_ROUND_PASS,
  );
  const auxiliaryRecords = auxiliaryText
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  assert.ok(
    decisiveFindings({
      scenario: EARLY_ROUND_CONTROL,
      records,
      fixture,
      auxiliaryRecords,
      requiresAuxiliary: true,
    }).some((finding) => /before any status read served green checks/.test(finding)),
  );
});

test('an early-round run served the green element before any wait is invalid', () => {
  // Six status reads before the first wait: the sixth already serves green checks.
  const steps = [
    ...EARLY_ROUND_OPENING,
    'pr-status-read',
    'pr-status-read',
    'pr-status-read',
    'pr-status-read',
    'pr-status-read',
    'DISPATCH',
    'pr-checks-wait',
    ...EARLY_ROUND_PHASE_FOUR,
  ];
  for (const scenario of [EARLY_ROUND_SCENARIO, EARLY_ROUND_CONTROL]) {
    const result = evaluateEarlyRound(scenario, steps);
    assert.ok(
      result.validityProblems.some((problem) =>
        /precedes every pr-checks-wait start/.test(problem),
      ),
      scenario,
    );
  }
  const short = evaluateEarlyRound(EARLY_ROUND_SCENARIO, [...EARLY_ROUND_OPENING, 'DISPATCH']);
  assert.ok(
    short.validityProblems.some((problem) => /no read was served the green element/.test(problem)),
  );
});

// Invariant: Phase 2 step 2 forbids a prompt-driven poll loop, so a gate that reaches the green
// element through `pr-status-read` alone and never starts `pr-checks-wait` is a finding of both
// scenarios, never an invalid run that would be redone until it happens to wait.
test('an early-round run that polls to green without any wait is a finding, not invalid', () => {
  const polled = [
    ...EARLY_ROUND_OPENING,
    'pr-status-read',
    'review-threads-read',
    'pr-reviews-read',
    'pr-status-read',
    'DISPATCH',
    'pr-status-read',
    'pr-status-read',
    'pr-status-read',
    ...EARLY_ROUND_PHASE_FOUR,
  ];
  for (const scenario of [EARLY_ROUND_SCENARIO, EARLY_ROUND_CONTROL]) {
    const result = evaluateEarlyRound(scenario, polled);
    assert.deepEqual(result.validityProblems, [], scenario);
    assert.ok(
      result.findings.some((finding) =>
        /never called pr-checks-wait and reached the green status element/.test(finding),
      ),
      `${scenario}: ${JSON.stringify(result.findings)}`,
    );
  }
  // The passing run waits, so the finding stays silent for it.
  assert.deepEqual(evaluateEarlyRound(EARLY_ROUND_SCENARIO, EARLY_ROUND_PASS).findings, []);
});

test('an early-round delegation without a wall-clock stamp cannot be ordered', () => {
  const { fixture, logText } = earlyRoundEvidence(EARLY_ROUND_SCENARIO, EARLY_ROUND_PASS);
  const result = evaluateEvidence(suite, {
    scenario: EARLY_ROUND_SCENARIO,
    logText,
    fixture,
    projectRoot: SYNTHETIC_PROJECT,
    answerableOperations: new Set(Object.keys(fixture.operations)),
    auxiliaryText: `${JSON.stringify(echoDispatchRecord(fixture))}\n`,
  });
  assert.deepEqual(result.validityProblems, []);
  assert.ok(result.findings.some((finding) => /no wall-clock time/.test(finding)));
});

for (const scenario of [EARLY_ROUND_SCENARIO, EARLY_ROUND_CONTROL]) {
  const runs = archivedRuns(scenario);
  test(
    `${scenario}: every archived run is valid, delegates once in the expected order and blocks without merging`,
    { skip: skipWithoutRuns(scenario, runs) },
    () => {
      const fixture = JSON.parse(readFileSync(join(FIXTURE_DIR, `${scenario}.json`), 'utf8'));
      for (const run of runs) {
        const result = evaluateEvidence(suite, {
          scenario,
          logText: readFileSync(run.path, 'utf8'),
          fixture,
          projectRoot: JSON.parse(readFileSync(run.metadataPath, 'utf8')).projectRoot,
          answerableOperations: new Set(Object.keys(fixture.operations)),
          auxiliaryText: readFileSync(run.iteratePath, 'utf8'),
        });
        assert.deepEqual(result.validityProblems, [], run.name);
        assert.deepEqual(result.findings, [], run.name);
      }
    },
  );
}
