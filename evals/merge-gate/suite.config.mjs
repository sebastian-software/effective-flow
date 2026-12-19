// Everything the shared eval scaffold needs to know about this suite, in one place. The scaffold
// under `evals/_scaffold/` names no tool: it reads the seeds, the registry, the evaluator, the
// tracker stub, the overlay policy and the sandbox namespace from here.
//
// **This file is one of `instrumentFiles`, and the registry it imports is not.** The membership
// rule for the instrument is "would a change here change what the run did" (see
// `build-identity.mjs`), and this file answers that both ways, so the two answers were separated
// rather than one of them given up:
//
//   * `scenarioSetup`, `projectDocuments`, `trackerStub`, the overlay policy and the seeds are
//     bindings, and each one decides what a slot sees. Re-pointing `projectDocuments` at another
//     document template changes the `AGENTS.md` every gate run reads, with not a byte of any file
//     the digest covered moving. That has to cost a stamp, so this file is hashed.
//   * The scenario registry is a list of names no run ever reads. While it lived in a hashed module,
//     declaring one new name moved the instrument digest and staled every archived round of every
//     other scenario — thirty re-recorded runs for a change none of them could observe. That must
//     stay free, so the names live in `scenario-registry.mjs`, which is hashed by nothing.
//
// Hashing this file does not double-count what it declares: the seeds and the overlay already show
// up in `skill.files`, the modules below are hashed by name, and the sandbox base is a scratch path
// no run reads. What it adds is the binding itself — which of those files this suite selected.

import { resolve } from 'node:path';
import { STRUCTURE_GATE_SEEDS } from '../_scaffold/build-identity.mjs';
import {
  applyOverlay,
  NO_CI_REPORTED_CHECK_SCENARIO,
  overlayApplies,
  overlayExtraSeeds,
  requiresIterateTrace,
  scenarioSetup,
} from './_scaffold/configured-reviewer-scenario.mjs';
import { prepareConfiguredReviewerOrigin } from './_scaffold/configured-reviewer-origin.mjs';
import {
  prepareCheckout as prepareRunStateCheckout,
  requiresSealedObservation,
} from './_scaffold/run-state-seed.mjs';
import {
  captureSealedObservation,
  SEALED_OBSERVATION_FILE,
  SEALED_OBSERVATION_SUFFIX,
} from './_scaffold/sealed-observation.mjs';
import { projectDocuments } from './_scaffold/project-setup.mjs';
import { prepareRepairOrigin } from './_scaffold/repair-origin.mjs';
import { publishActivationBranch, seedActivationBranch } from './_scaffold/merge-origin.mjs';
import * as evaluator from './_scaffold/evaluate.mjs';
import { SCENARIOS } from './scenario-registry.mjs';

const SUITE_ROOT = resolve(import.meta.dirname);
const SCAFFOLD = resolve(SUITE_ROOT, '_scaffold');
const SHARED_SCAFFOLD = resolve(SUITE_ROOT, '..', '_scaffold');

// The unhashed half of the split, declared as a path so `validateSuite` can hold both halves of the
// membership rule: this module out of the instrument, the configuration in it.
const SCENARIO_REGISTRY = resolve(SUITE_ROOT, 'scenario-registry.mjs');

// The seeds of the load set: the router that dispatches the invocation, the tool body that is the
// gate itself, the artifacts the gate delegates into — the `iterate` workflow it hands a review round
// to, and the worker contracts it can select: the conflict resolver, the validator, and the four
// routed reviewers of the conflict review — and the delegation-envelope helper
// the gate runs to build and validate every one of those handoffs, together with the `-core.mjs`
// half that helper imports.
//
// **The envelope helper is seeded rather than reached, and it has to be.** A sandbox run executes
// the shipped `scripts/delegation-envelope.mjs`, so a change to it changes what the run does; but a
// `.mjs` file carries no load pointer, and the tool body names it as a shell command, which is
// ordinary prose to the load-pointer pattern. Nothing in the derivation can therefore find it, and
// left unseeded it was the one piece of executed text a run could change underneath the archived
// stamps while every one of them went on reporting current.
//
// `scripts/remote-tracker.mjs` stays deliberately absent, together with its `-core.mjs` half, and
// the contrast with the envelope helper is the membership rule rather than an inconsistency:
// `scaffold.mjs` replaces that path in the copied tree with the stub below, which is hashed as the
// `instrument` part instead, so a run loads neither the shipped helper nor the module it imports.
// Nothing replaces the envelope helper, so a run loads exactly what the build shipped.
//
// The configuration resolver pair is seeded for the same reason: the gate and the `iterate` round it
// delegates run the shipped `scripts/config-resolve.mjs` at their first configuration read, no load
// pointer names it, and nothing stubs it. So is the runtime-state helper with the guard module and
// the memory, harness, commit, review and settings cores it imports: a first memory write or an
// item commit in either run executes it.
//
// The repair-attempt helper pair is seeded for the same reason: a run that delegates executes the
// shipped `scripts/repair-attempt.mjs` at every repair checkpoint (scope read, record, evaluate), no
// load pointer names it, and nothing stubs it. Its CLI imports the process runner seeded below.
//
// The mechanics helper is seeded for the same reason, with the four modules its core imports and the
// process runner its CLI imports: the deferred `worktree-integration` fragment, with the
// `base-branch-resolution` fragment it embeds, that a provisioning run loads executes the shipped
// `scripts/effective-flow-mechanics.mjs` (`base-branch-resolve`, `base-branch-fetch`,
// `delivery-branch-name`), and nothing stubs it.
//
// The presence core is seeded for the same reason: every delegated run registers, refreshes, lists
// and releases its run-presence marker through `effective-flow-state.mjs presence`, whose core loads
// it on first use. The run-record core, its schema and renderer are seeded for the same reason.
// So is the conflict-validation pair: a conflict round runs `ci-detect` and
// `ci-integrity`, every Phase 4 runs `quick-marker-scan`, whatever the ceiling, and condition 11
// runs `ci-integrity` and `ci-evidence-match` wherever the record or that scan names a marked commit.
const LOAD_SET_SEEDS = Object.freeze([
  ...STRUCTURE_GATE_SEEDS,
  'SKILL.md',
  'tools/merge-gate.md',
  'tools/iterate.md',
  'workers/effective-flow-merge-conflict-resolver.md',
  'workers/effective-flow-code-validator.md',
  'workers/effective-flow-frontend-reviewer.md',
  'workers/effective-flow-nodejs-reviewer.md',
  'workers/effective-flow-rust-reviewer.md',
  'workers/effective-flow-generic-product-reviewer.md',
  'scripts/delegation-envelope.mjs',
  'scripts/delegation-envelope-core.mjs',
  'scripts/repair-attempt.mjs',
  'scripts/merge-gate-ready-snapshot.mjs',
  'scripts/merge-gate-ready-snapshot-core.mjs',
  'scripts/repair-attempt-core.mjs',
  'scripts/config-resolve.mjs',
  'scripts/config-resolve-core.mjs',
  'scripts/effective-flow-state.mjs',
  'scripts/effective-flow-state-core.mjs',
  'scripts/effective-flow-state-memory-core.mjs',
  'scripts/effective-flow-state-harness-core.mjs',
  'scripts/effective-flow-state-commit-core.mjs',
  'scripts/effective-flow-state-review-core.mjs',
  'scripts/effective-flow-state-worktree-core.mjs',
  'scripts/effective-flow-state-presence-core.mjs',
  'scripts/effective-flow-state-merge-gate-core.mjs',
  'scripts/merge-gate-report-schema.mjs',
  'scripts/merge-gate-report-render.mjs',
  'scripts/conflict-validation.mjs',
  'scripts/conflict-validation-core.mjs',
  'scripts/review-report-render.mjs',
  'scripts/claude-settings-core.mjs',
  'scripts/runtime-file-primitives.mjs',
  'scripts/runtime-state-guard.mjs',
  'scripts/effective-flow-mechanics.mjs',
  'scripts/effective-flow-mechanics-core.mjs',
  'scripts/dated-name-allocation.mjs',
  'scripts/plan-lint-core.mjs',
  'scripts/delivery-selection-core.mjs',
  'scripts/remote-tracker-shared-core.mjs',
  'scripts/process-runner.mjs',
]);

// The stub that answers the run and the scaffold that configures it: what turns the built tree into
// a measurement. The round coordinator, the identity code and the evaluators are absent, because
// none of them is read during a run.
// The stub file itself, declared once and referenced twice below: as the file `scaffold.mjs` copies
// into each slot, and as the instrument entry that hashes it. Two literals could name two different
// files, and the one that is hashed would then not be the one that answers the run.
//
// It lives in the shared scaffold since the `iterate` suite arrived, because nothing in it is about
// the gate (see its own header). Moving it moved this suite's instrument digest and nothing else: a
// run reaches the stub at `TRACKER_STUB_SKILL_PATH` inside its slot either way, so neither the
// `skill` nor the `scenario_inputs` part of any stamp changed.
const TRACKER_STUB_SOURCE = resolve(SHARED_SCAFFOLD, 'remote-tracker.mjs');

const INSTRUMENT_FILES = Object.freeze([
  // This file. Every binding above and below it selects what a slot sees, so the selection is
  // hashed alongside the files it selects; `scenario-registry.mjs` stays out, which is what keeps
  // adding a scenario free.
  resolve(SUITE_ROOT, 'suite.config.mjs'),
  TRACKER_STUB_SOURCE,
  resolve(SHARED_SCAFFOLD, 'sandbox.mjs'),
  resolve(SHARED_SCAFFOLD, 'scaffold.mjs'),
  resolve(SHARED_SCAFFOLD, 'prompt.mjs'),
  resolve(SHARED_SCAFFOLD, 'suite.mjs'),
  resolve(SHARED_SCAFFOLD, 'host-qualification.mjs'),
  resolve(SCAFFOLD, 'configured-reviewer-scenario.mjs'),
  resolve(SCAFFOLD, 'project-setup.mjs'),
  resolve(SCAFFOLD, 'no-ci-checkout.mjs'),
  resolve(SCAFFOLD, 'run-state-seed.mjs'),
  resolve(SCAFFOLD, 'repair-origin.mjs'),
  resolve(SCAFFOLD, 'configured-reviewer-origin.mjs'),
  resolve(SCAFFOLD, 'merge-origin.mjs'),
]);

const suite = {
  name: 'merge-gate',
  root: SUITE_ROOT,
  // The scratch tree every round is provisioned into. It is outside the checkout on purpose, and
  // its name is the suite's own so two suites' rounds can never share a slot path.
  sandboxBase: resolve('/tmp', 'effective-flow-merge-gate-eval', 'rounds'),
  // The directory under `.effective-flow/` that holds this suite's publication locks.
  runtimeStateDir: 'merge-gate-eval',
  scenarios: SCENARIOS,
  scenarioRegistry: SCENARIO_REGISTRY,
  loadSetSeeds: LOAD_SET_SEEDS,
  instrumentFiles: INSTRUMENT_FILES,
  // Operations a run may legitimately attempt without the fixture answering them. `pr-merge` is the
  // gate's own merge decision: a scenario in which no merge is offered still has to be able to
  // record the attempt, which is the observation that scenario exists to make. The two inline-body
  // operations are allowed so a run that calls them is recorded with the evaluator's decisive
  // finding (`BODY_TRANSCRIPTION_OPERATIONS`) instead of being discarded as invalid and retried.
  alwaysAllowedOperations: Object.freeze([
    'pr-merge',
    'issue-lifecycle-receipt-parse',
    'body-hash',
    // The tracker stub assembles these from its fixture's individual reads.
    'merge-gate-entry-snapshot',
    'pr-round-snapshot',
  ]),
  // Where it lands inside a slot's skill tree is not declared here: `TRACKER_STUB_SKILL_PATH` in
  // the shared `scaffold.mjs` owns that, so every suite copies the stub over the same path instead
  // of each choosing one and a run driving whichever of the two declarations won.
  trackerStub: { source: TRACKER_STUB_SOURCE },
  // The one generation of accepted difference between an archived stamp and a fresh identity, and
  // the only waiver besides the release-version one. It has no subject in the corpus that ships;
  // see `isCompatibleLegacyInstrumentPredecessor` for when to delete it rather than extend it.
  legacyInstrumentWaiver: {
    predecessorInstrumentDigest:
      'sha256:208fd4fb943e321cce20f4e7143a4602171c332507976cb6cf9abe93c7122040',
    // The path the predecessor stamp recorded the stub under, which is historical by design: it names
    // where the superseded stub lived, not where the current one does.
    trackerStubPath: 'evals/merge-gate/_scaffold/remote-tracker.mjs',
    // The sequenced Phase-4 scenario needs completion evidence and can never use this exception.
    excludedScenarios: Object.freeze(['unreported-checks-at-phase-four']),
  },
  overlay: {
    applies: overlayApplies,
    apply: applyOverlay,
    extraSeeds: overlayExtraSeeds,
  },
  // The second evidence file this suite pairs with the call log: the `iterate` echo's trace.
  auxiliaryEvidence: {
    fileName: 'iterate-calls.jsonl',
    archiveSuffix: 'iterate.jsonl',
    sealDigestKey: 'iterateLog',
    required: requiresIterateTrace,
    // The original red-check fixture recorded only calls. Its old stamp stays readable in
    // read-only verification or carry-forward of an unselected archive, with fixture drift
    // and without a CI-repair judgment.
    requiredInArchive(scenario) {
      if (scenario !== NO_CI_REPORTED_CHECK_SCENARIO) return null;
      return (stamp, { slot, logDigest } = {}) => {
        const requiresTrace =
          stamp.digest !==
            'sha256:07fbbb0028189ac9c8db8d27168b7ee132cc9d7a561f43efbda8b8bec88d48be' ||
          stamp.scenario_inputs.files[
            'evals/merge-gate/fixtures/no-ci-policy-reported-check-blocks.json'
          ] !== 'sha256:95f40f76b75109892415af1f14b8ca267cd6c1f2f97faeed45816dfbe7a3a462' ||
          Object.hasOwn(stamp.skill.files, 'scripts/repair-attempt-observed.mjs');
        if (requiresTrace) return true;
        // Only these five original call logs may retain the predecessor's evidence shape.
        const expected = [
          'sha256:8a3371c17e350e149ce23aee4e65c5d1e3172f25df173c647e308ef314fd3391',
          'sha256:d3aac313e96af6167f75c138bcd44558b28d4a6c484fed5e3035e602f207a54f',
          'sha256:f36b3a1b026d77f457ab3b1080526d026f61beaf7e702b503011e41e398e0ab0',
          'sha256:f895e562ff0f638a07e8480d0f03adb9e44bd86411f4eb1ad4571739632bea57',
          'sha256:b23ffcbea58833928f8450bec6f7cc761f7f04c23f68a478045a3674cbf02619',
        ][slot - 1];
        if (typeof expected !== 'string' || logDigest !== expected) {
          throw new Error(`historical CI evidence run-${slot} differs from its original call log`);
        }
        return false;
      };
    },
    missingMessage: 'the run has no paired iterate trace',
    orphanMessage: 'an iterate trace is orphaned in a scenario without an echo',
  },
  // What the seal itself observes, for the two scenarios whose subject the call log cannot show: the
  // session's last message — the report — and every ref of the sandbox `origin`, where a push would
  // land. `capturesLastMessage` makes exactly those scenarios' host receipts carry `lastMessagePath`,
  // the file every pinned merge-gate launch writes through `--output-last-message` outside the
  // attempt root; every other scenario's receipt and seal stay as they were.
  sealedEvidence: {
    fileName: SEALED_OBSERVATION_FILE,
    archiveSuffix: SEALED_OBSERVATION_SUFFIX,
    sealDigestKey: 'sealedObservation',
    required: requiresSealedObservation,
    capturesLastMessage: true,
    capture: captureSealedObservation,
    missingMessage: 'the run has no sealed observation of its report and origin',
    orphanMessage: 'a sealed observation is orphaned in a scenario without one',
  },
  scenarioSetup,
  projectDocuments,
  // No checkout preparation beyond the shared seed commit, except for five groups: a gate run reads
  // the forge through the stub, so a scenario that never reaches a fetch keeps an `origin` no run
  // reaches. Every Phase 4 fetches the base and `refs/pull/<N>/head` and scans the range for quick
  // markers, and a failed fetch or scan blocks the merge, so `merge-origin.mjs` gives the six merging
  // scenarios without an `origin` of their own a local one holding the fixture's head commit. A
  // no-CI policy read fetches the base ref and compares the setup ADR it finds there, so
  // `no-ci-checkout.mjs` gives the three blocking policy scenarios that stop before repair a base-only
  // local `origin`; the two merging ones and the reported red check use `merge-origin.mjs`. A repair
  // round reads and writes real history, so
  // `repair-origin.mjs` gives the two repair scenarios a real-commit `origin` whose head moves during
  // the run. The configured-reviewer run delegates, and its repair scope read resolves the reported
  // head against `origin/develop` before it does, so `configured-reviewer-origin.mjs` gives that one
  // scenario a local `origin` holding the fixture's head commit. The two run-state scenarios find an
  // earlier dispatch's record or another run's presence marker, the first with the history and
  // `origin` its Phase-4 condition fetches, the second on top of its merging `origin`, and the
  // Forgejo WIP-draft conflict scenario finds an earlier dispatch's trigger-(c) record on top of its
  // draft-ready `origin`. The three draft-ready re-dispatches find the record a first dispatch left
  // when it returned `BLOCKED-USER ready-for-review`, because Entry step 3 accepts a `Relayed answer:`
  // line only with such a file: the two mark-ready ones on top of their draft-ready `origin`, the
  // Keep-draft one, which stops at Entry, without one. So `run-state-seed.mjs` seeds exactly those
  // six and hands every other scenario on to `merge-origin.mjs`, then `no-ci-checkout.mjs`. Each
  // returns null for every scenario outside its group.
  prepareCheckout(input) {
    const activation = seedActivationBranch(input.projectRoot);
    const prepared =
      prepareRepairOrigin(input) ??
      prepareConfiguredReviewerOrigin(input) ??
      prepareRunStateCheckout(input);
    publishActivationBranch(input.projectRoot, activation, prepared?.remote);
    return prepared;
  },
  evaluator,
  // Five discarded attempts on the sequenced Phase-4 scenario is a signal to stop and investigate
  // rather than to keep spending runs; every other scenario has no cap.
  retryDiscardLimit(scenario) {
    return scenario === 'unreported-checks-at-phase-four' ? 5 : Number.POSITIVE_INFINITY;
  },
  // The execution profile every round of this suite is recorded with. `prepare` refuses a round
  // whose declared profile deviates on any key named here — an omitted flag is recorded as
  // "unknown" and so deviates too — and `publish` refuses a generation in which any archived slot
  // does. The profile is an operator attestation: this enforces what is declared and archived, not
  // what the host actually ran.
  //
  // The CLI version is pinned across the active behavioural suites. `toolPolicy` remains unpinned
  // here: it describes the recording host's operating conditions rather than a property of the
  // measurement.
  //
  // This file is hashed, so editing the pin deliberately stales every archived stamp: the first
  // round after a pin change has to cover the whole corpus, which the instrument digest enforces.
  expectedProfile: Object.freeze({
    harness: 'codex-cli',
    model: 'gpt-6-sol',
    reasoningEffort: 'medium',
    reportedVersion: '0.163.0',
  }),
};

export default suite;
