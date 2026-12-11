// `build` adopts the execution-profile policy in Phase 2, `refactor` reuses that adoption for
// its Phase 3 after the Phase 2 baseline, and `fix` for its Phase 3 after the failing-test step;
// each records it through the pilot workflow-record fragment. None is executable code, so this suite pins the adoption three times: a small
// reference model, derived from the parsed policy tables, replays the fixture scenarios under
// test/fixtures/execution-profiles/<workflow>/; every replayable scenario's operations then run
// against the shipped helper in a temporary runtime root, with payloads built from the keys the
// fragment documents; and prose assertions pin the workflow text that tells an orchestrator to
// behave like that model.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { parseExecutionProfileContract } from '../build-lib.mjs';
import { executeOperation } from '../src/scripts/pilot-measurement-core.mjs';
import {
  PILOT_MEASUREMENT_POLICY_PROJECTION,
  PILOT_MEASUREMENT_PROTOCOL,
  PILOT_MEASUREMENT_PROTOCOL_DIGEST,
  PILOT_MEASUREMENT_PROTOCOL_VERSION,
  canonicalizeJson,
} from '../src/scripts/pilot-measurement-protocol.mjs';
import { FAST_CAPABLE_ROUTE_IDS } from './support/native-profile-config.mjs';
import {
  pilotIncidentCategories,
  pilotOperationKeys,
  pilotOperationOptionalKeys,
} from './support/pilot-helper-contract.mjs';

const ROOT = new URL('..', import.meta.url);
const source = (path) => readFileSync(new URL(path, ROOT), 'utf8');
const flat = (text) => text.replace(/\s+/g, ' ');

const contract = parseExecutionProfileContract(source('src/shared/execution-profiles.md'), {
  context: 'src/shared/execution-profiles.md',
});
const build = source('src/shared/build-delegated-run.md');
const refactor = source('src/tools/refactor.md');
const fix = source('src/tools/fix.md');
const fragment = source('src/shared/pilot-measurement-workflow.md');

function section(text, start, end) {
  const from = text.indexOf(start);
  assert.notEqual(from, -1, `missing section start: ${start}`);
  const to = end === undefined ? text.length : text.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `missing section end: ${end}`);
  return text.slice(from, to);
}

function ordered(text, ...needles) {
  let previous = -1;
  for (const needle of needles) {
    const current = text.indexOf(needle, previous + 1);
    assert.notEqual(current, -1, `missing ordered text: ${needle}`);
    previous = current;
  }
}

const phase2 = section(build, '### Phase 2: Implementation', '### Phase 3: Documentation');
const policySource = source('src/shared/execution-profiles.md');
// The initial-implementation contract both adopting workflows load; it is the fragment's last
// section, so it runs to the end of the file.
const initialPhase = section(policySource, '## Initial implementation phase');

// --- Documented payload keys ----------------------------------------------------------------

const jsonBlocks = (text) =>
  [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((match) =>
    JSON.parse(match[1].replace(/^ {3}/gm, '')),
  );

// The keys a prose sentence lists after `marker`, up to `end`; parenthetical remarks are skipped.
function proseKeys(text, marker, end) {
  const sentence = section(flat(text), marker, end).replace(/\([^)]*\)/g, '');
  return [...sentence.matchAll(/`([A-Za-z]+)(?:: [^`]+)?`/g)].map(([, key]) => key);
}

// The exact stdin keys the fragment documents for each of the eight operations `build` calls with
// a payload (`protocol` takes the empty object).
const FRAGMENT_KEYS = (() => {
  const preflight = section(fragment, '### Preflight', '### Reservation');
  const reservation = section(fragment, '### Reservation', '### Packet timing');
  const timing = section(fragment, '### Packet timing', '### Finalization');
  const finalization = section(fragment, '### Finalization', '### Incidents and pilot control');
  const incidents = section(
    fragment,
    '### Incidents and pilot control',
    '### Finalization failure',
  );
  const failure = section(fragment, '### Finalization failure');
  const packetKeys = Object.keys(jsonBlocks(timing)[0]);
  return {
    inventory: Object.keys(jsonBlocks(preflight)[0]),
    activate: Object.keys(jsonBlocks(preflight)[1]),
    start: Object.keys(jsonBlocks(reservation)[1]),
    'start-packet': packetKeys,
    'finish-packet': [
      ...packetKeys,
      ...proseKeys(timing, 'Call `finish-packet` once', 'with the packet').filter(
        (key) => key === 'modelCompliance',
      ),
    ],
    finalize: Object.keys(jsonBlocks(finalization)[0]),
    'record-incident': proseKeys(incidents, 'payload has exactly', ', which holds'),
    'reconcile-record': proseKeys(failure, 'call `reconcile-record` with exactly', '. The helper'),
  };
})();

// --- Reference model ------------------------------------------------------------------------

const FAST_CAPABLE_ROUTES = new Set(FAST_CAPABLE_ROUTE_IDS);
const GATE_ORDER = contract.gate
  .filter(({ decision }) => decision !== 'eligible')
  .sort((left, right) => Number(left.priority) - Number(right.priority))
  .map(({ decision }) => decision);
const POST_ATTEMPT_FALLBACKS = contract.decisionMappings
  .filter(({ fastAttemptConsumed }) => fastAttemptConsumed === 'true')
  .map(({ fallback }) => fallback);
const INSPECTING_FALLBACKS = new Set(['missing-context', 'scope-growth', 'new-decision']);
const INCIDENT_CATEGORIES = pilotIncidentCategories();
const MEASURED_STATES = new Set(['baseline', 'active']);
const SUSPENDABLE_STATES = new Set(['baseline', 'active', 'suspended']);
// Protocol 1.3.0 has no calendar window: a baseline is fresh or has its eligible sample.
const BASELINE_EVIDENCE = ['fresh', 'sample-met'];
// One send plus at most two retries, as the fragment's `LOCKED` policy states.
const LOCKED_SENDS = 3;
// `finalize` alone gets the longer budget: one send plus at most five retries.
const FINALIZE_LOCKED_SENDS = 6;
const INSTALL_KINDS = ['native', 'portable'];
const QUALIFICATION_OUTCOMES = ['qualified', 'unqualified', 'unproven'];
// A `LOCKED` envelope changes nothing, so it carries no control state to report.
const LOCKED_CONTROL = { pilotControlOutcome: 'none', controlStatePersisted: false, alert: 'none' };

function configStateOf(input) {
  const row = contract.configCases.find((candidate) => candidate.input === input);
  assert.ok(row, `unknown configuration input: ${input}`);
  return row.configState;
}

function legalRow(configState, generationState, eligibility) {
  const tag = eligibility.startsWith('excluded(') ? 'excluded(reason)' : eligibility;
  return contract.states.find(
    (row) =>
      row.configState === configState &&
      (row.generationState === '*' || row.generationState === generationState) &&
      row.eligibility === tag,
  );
}

function unrecorded() {
  return {
    eligibility: 'not-evaluated',
    selectedProfile: 'quality',
    recorded: false,
    wire: null,
    attempts: ['quality'],
    fallback: 'none',
    fastAttemptConsumed: false,
    attempt: null,
  };
}

function classify(packet, fixture, groupSizes) {
  const capability = {
    nativeMapping: true,
    spawnMechanism: true,
    forceOverridePresent: false,
    ...fixture.capability,
  };
  const failed = new Set(packet.failedEvidence ?? []);
  // Gate row 0: a run delegated by `iterate` carries `Caller: iterate` and is a correction pass.
  if (fixture.caller === 'iterate') failed.add('correction-pass');
  // Gate row 1 on a portable build also needs the harness qualified in the generation snapshot
  // with the installed identity; a requalification after `start` refused reclassifies it here.
  const portableUnqualified =
    installKindOf(fixture) === 'portable' &&
    (qualificationOf(fixture) !== 'qualified' || fixture.requalified === true);
  if (
    !FAST_CAPABLE_ROUTES.has(packet.bucket) ||
    !capability.nativeMapping ||
    !capability.spawnMechanism ||
    capability.forceOverridePresent ||
    portableUnqualified
  ) {
    failed.add('profile-unavailable');
  }
  if (packet.preExistingDirtyInFastPath) failed.add('unclear-ownership');
  if (packet.couplingGroup && groupSizes.get(packet.couplingGroup) > 1) {
    failed.add('cross-domain-dependency');
  }
  for (const reason of failed) assert.ok(GATE_ORDER.includes(reason), `unknown gate: ${reason}`);
  const first = GATE_ORDER.find((decision) => failed.has(decision));
  return first === undefined ? 'eligible' : `excluded(${first})`;
}

function installKindOf(fixture) {
  const installKind = fixture.installKind ?? 'native';
  assert.ok(INSTALL_KINDS.includes(installKind), `unknown install kind: ${installKind}`);
  return installKind;
}

// The generation snapshot's outcome for the run's portable harness; native runs carry none.
function qualificationOf(fixture) {
  if (installKindOf(fixture) === 'native') {
    assert.equal(fixture.qualification, undefined, 'a native run reads no qualification');
    return null;
  }
  const outcome = fixture.qualification ?? 'qualified';
  assert.ok(QUALIFICATION_OUTCOMES.includes(outcome), `unknown qualification: ${outcome}`);
  return outcome;
}

// Whether the fixture's external action happens at that point of the run.
function externalAt(fixture, at, operation) {
  return (fixture.external ?? []).some(
    (action) => action.at === at && action.operation === operation,
  );
}

function wireOf(eligibility, selectedProfile) {
  const eligible = eligibility === 'eligible';
  return {
    selectedProfile,
    wouldBeFastEligible: eligible,
    gate: {
      eligibility: eligible ? 'eligible' : 'excluded',
      firstReason: eligible ? null : eligibility.slice('excluded('.length, -1),
    },
  };
}

// What the helper's `activate` returns for the fixture's stored baseline: `busy` alone while another
// run is in flight, otherwise the unmet preregistered conditions, otherwise the transition.
function activationResult(fixture) {
  const evidence = fixture.baselineEvidence ?? 'fresh';
  assert.ok(BASELINE_EVIDENCE.includes(evidence), `unknown baseline evidence: ${evidence}`);
  const busy = (fixture.external ?? []).some(({ at }) => at === 'before-activate');
  if (busy) return { status: 'not-ready', unmet: ['busy'] };
  const unmet = [];
  if (evidence !== 'sample-met') unmet.push('sample');
  return unmet.length === 0 ? { status: 'activated' } : { status: 'not-ready', unmet };
}

// What the orchestrator may say about a helper error envelope: a persisted control state, only the
// value-free alert, or nothing.
function controlEvent(operation, control) {
  assert.deepEqual(Object.keys(control).sort(), [
    'alert',
    'controlStatePersisted',
    'pilotControlOutcome',
  ]);
  const row = contract.controls.find(({ outcome }) => outcome === control.pilotControlOutcome);
  assert.ok(row, `unknown pilot-control outcome: ${control.pilotControlOutcome}`);
  return {
    kind: 'control',
    operation,
    pilotControlOutcome: control.pilotControlOutcome,
    report: control.controlStatePersisted
      ? 'persisted'
      : control.alert === 'value-free'
        ? 'value-free-alert'
        : 'none',
  };
}

// Returns the fixture's expected-shape result plus the detailed step list the replay executes.
// `generationState` is the run's effective envelope; `persistedGenerationState` is the state an
// inventory proved (`null` when none was read), which an incident targets even when the run itself
// is unmeasured. Every `LOCKED` send is its own step, so the retry policy shows in `operations`.
function runRecordScenario(fixture) {
  const configState = configStateOf(fixture.config);
  const steps = [];
  const events = [];
  const incidents = [];
  // Set by the first critical incident, persisted or not; no later packet attempts Fast.
  let incidentSeen = false;
  // Fast admission closed for the rest of the run: a persisted suspension, or a review that began
  // after `start`. A `fast` packet's `start-packet` then fails with `ADMISSION_CHANGED`.
  let admissionClosed = (fixture.external ?? []).some(
    ({ at, operation }) => at === 'after-start' && operation === 'begin-review',
  );
  let persistedGenerationState = null;
  let activation = null;
  const shape = (generationState, packets, finalize = null) => ({
    configState,
    generationState,
    persistedGenerationState,
    activation,
    operations: steps.map(({ operation }) => operation),
    packets,
    incidents,
    finalize,
    events,
  });
  // Sends one operation under the `LOCKED` retry policy: the first `locked` sends meet a held lock.
  // Returns whether a send got past the lock.
  const send = (step, locked = 0, budget = LOCKED_SENDS) => {
    for (let attempt = 0; attempt < Math.min(locked, budget); attempt += 1) {
      steps.push({ ...step, result: 'LOCKED' });
    }
    if (locked >= budget) return false;
    steps.push(step);
    return true;
  };
  // A critical incident is recorded by its category against an inventory-proven baseline, active,
  // or suspended generation, whether or not the run holds a record.
  const incident = (packet, runId) => {
    if (packet.incident === undefined) return;
    assert.ok(
      INCIDENT_CATEGORIES.includes(packet.incident),
      `unknown incident: ${packet.incident}`,
    );
    incidentSeen = true;
    if (!SUSPENDABLE_STATES.has(persistedGenerationState)) return;
    const result = packet.incidentResult ?? 'persisted';
    assert.ok(['persisted', 'rejected'].includes(result));
    incidents.push(packet.incident);
    const sent = send(
      { operation: 'record-incident', category: packet.incident, withRecord: runId, result },
      packet.incidentLocked ?? 0,
    );
    if (sent && result === 'persisted') {
      admissionClosed = true;
      return;
    }
    // An unpersisted incident leaves nothing durable to stop a later run from selecting Fast, so
    // the run asks once whether to retry it; only a Retry answer re-sends the identical payload.
    events.push({ kind: 'alert', operation: 'record-incident', report: 'value-free-alert' });
    events.push({ kind: 'ask', topic: 'retry-incident' });
    if (packet.incidentRetry === undefined) return;
    assert.equal(packet.incidentRetry, 'Retry', 'only a Retry answer sends anything');
    const retried = send(
      { operation: 'record-incident', category: packet.incident, withRecord: runId, result },
      packet.incidentRetryLocked ?? 0,
    );
    if (!retried || result !== 'persisted') {
      events.push({ kind: 'alert', operation: 'record-incident', report: 'value-free-alert' });
    } else {
      admissionClosed = true;
    }
  };
  // Disabled and invalid keep their own fail-closed rows; every other unrecorded run is either a
  // proven none/suspended/review generation or an unmeasured run, which takes the `none` row.
  const quiet = (generationState) => {
    for (const packet of fixture.packets) incident(packet, false);
    return {
      steps,
      result: shape(
        generationState,
        fixture.packets.map(() => unrecorded()),
      ),
    };
  };
  if (configState !== 'enabled') return quiet(null);
  if (fixture.harness === 'none') return quiet('none');
  assert.ok(['claude', 'codex'].includes(fixture.harness));
  steps.push({ operation: 'inventory' });
  if (fixture.inventory === 'failed') return quiet('none');
  let generationState = fixture.inventory === 'absent' ? 'none' : fixture.inventory;
  persistedGenerationState = generationState;

  // Automatic activation: a proven baseline is offered to the helper before classification.
  if (generationState === 'baseline') {
    steps.push({ operation: 'protocol' });
    const helper = activationResult(fixture);
    const fault = fixture.activation;
    if (fault === 'locked') {
      send({ operation: 'activate' }, LOCKED_SENDS);
      activation = 'locked';
    } else if (fault === 'evidence-fault') {
      steps.push({ operation: 'activate', result: 'INCOMPLETE_EVIDENCE' });
      activation = 'fault';
      return quiet('none');
    } else if (fault === 'lost-response' || fault === 'unprovable') {
      steps.push({ operation: 'activate', result: 'response-lost' });
      steps.push({
        operation: 'inventory',
        withGeneration: true,
        settles: 'activation',
        result: fault === 'unprovable' ? 'failed' : 'read',
      });
      if (fault === 'unprovable') {
        activation = 'ambiguous:unprovable';
        return quiet('none');
      }
      generationState = helper.status === 'activated' ? 'active' : 'baseline';
      activation = `ambiguous:${generationState}`;
    } else {
      assert.equal(fault, undefined, `unknown activation fault: ${fault}`);
      steps.push({ operation: 'activate', result: helper });
      if (helper.status === 'activated') generationState = 'active';
      activation =
        helper.status === 'activated' ? 'activated' : `not-ready:${helper.unmet.join(',')}`;
    }
    persistedGenerationState = generationState;
  }
  if (!MEASURED_STATES.has(generationState)) return quiet(generationState);

  const groupSizes = new Map();
  for (const { couplingGroup } of fixture.packets) {
    if (couplingGroup) groupSizes.set(couplingGroup, (groupSizes.get(couplingGroup) ?? 0) + 1);
  }
  const classifyAll = (input) =>
    input.packets.map((packet) => {
      const eligibility = classify(packet, input, groupSizes);
      const row = legalRow(configState, generationState, eligibility);
      assert.ok(row, `no legal envelope for ${generationState}/${eligibility}`);
      return { packet, eligibility, selectedProfile: row.selectedProfile };
    });
  let classified = classifyAll(fixture);
  // A portable installation requalified after the inventory (a reinstall with another Fast-mapping
  // identity) makes `start` refuse a `fast` packet with `PROFILE_UNAVAILABLE`: the run reclassifies
  // those packets `profile-unavailable` and sends `start` once more.
  if (
    installKindOf(fixture) === 'portable' &&
    externalAt(fixture, 'before-start', 'requalify') &&
    classified.some(({ selectedProfile }) => selectedProfile === 'fast')
  ) {
    steps.push({
      operation: 'start',
      wires: classified.map(({ eligibility, selectedProfile }) =>
        wireOf(eligibility, selectedProfile),
      ),
      result: 'PROFILE_UNAVAILABLE',
    });
    classified = classifyAll({ ...fixture, requalified: true });
  }
  const wires = classified.map(({ eligibility, selectedProfile }) =>
    wireOf(eligibility, selectedProfile),
  );
  steps.push({ operation: 'start', wires, result: fixture.startResult ?? 'reserved' });
  if ((fixture.startResult ?? 'reserved') !== 'reserved') {
    if (fixture.startControl) events.push(controlEvent('start', fixture.startControl));
    return quiet('none');
  }

  const completion = fixture.completion ?? 'failed';
  let unfinalizable = false;
  // Set once the first `start-packet` is about to be sent: a portable installation requalified
  // since `start` refuses every later Fast spawn with `PROFILE_UNAVAILABLE`.
  let profileClosed = false;
  let startPacketSeen = false;
  const packets = classified.map(({ packet, eligibility, selectedProfile }, index) => {
    const outcome = packet.initialOutcome ?? 'none';
    const result = {
      eligibility,
      selectedProfile,
      recorded: true,
      wire: wires[index],
      attempts: [],
      fallback: 'none',
      fastAttemptConsumed: false,
      attempt: 'not-started',
    };
    // A packet the run never reached gets no timing operation; the helper records it unstarted.
    if (outcome === 'never-spawned') {
      assert.notEqual(completion, 'completed', 'an unspawned packet cannot complete');
      return result;
    }
    // Start before spawn: the timer starts before the packet's first implementation spawn. A
    // `LOCKED` start is retried; an exhausted retry leaves the record unfinalizable.
    // A `fast` packet meeting closed admission writes nothing and is re-sent once as its
    // `admission-changed` Quality fallback, which consumes no Fast attempt.
    // An external action before the first `start-packet`: a foreign reservation closes admission,
    // and a portable requalification makes the Fast profile unavailable. Both refusals write
    // nothing and take the same `admission-changed` re-send.
    if (!unfinalizable && !startPacketSeen) {
      startPacketSeen = true;
      if (externalAt(fixture, 'before-start-packet', 'start')) admissionClosed = true;
      if (externalAt(fixture, 'before-start-packet', 'requalify')) {
        assert.equal(installKindOf(fixture), 'portable', 'only a portable run reads the record');
        profileClosed = true;
      }
    }
    // A lost `start-packet` response: the first send started the timer, and the identical
    // re-send precedes the spawn, so it rechecks admission. A foreign reservation in between
    // closes it, and the re-send then takes the same `admission-changed` path.
    if (!unfinalizable && packet.startPacketLost) {
      assert.ok(!admissionClosed && !profileClosed, 'only an admitted start loses its response');
      steps.push({ operation: 'start-packet', packet: index, result: 'response-lost' });
      if (externalAt(fixture, 'after-lost-start-packet', 'start')) admissionClosed = true;
    }
    const admissionChanged =
      selectedProfile === 'fast' && !unfinalizable && (admissionClosed || profileClosed);
    if (!unfinalizable) {
      if (admissionChanged) {
        steps.push({
          operation: 'start-packet',
          packet: index,
          result: admissionClosed ? 'ADMISSION_CHANGED' : 'PROFILE_UNAVAILABLE',
        });
      }
      const started = send(
        {
          operation: 'start-packet',
          packet: index,
          ...(admissionChanged ? { fallback: 'admission-changed' } : {}),
        },
        packet.startPacketLocked,
      );
      if (!started) {
        events.push(controlEvent('start-packet', LOCKED_CONTROL));
        unfinalizable = true;
      }
    }
    result.attempt = 'started';
    // A helper failure after `start` blocks every later Fast attempt in the run, and so does any
    // earlier critical incident: that reservation runs Quality and is charged as `scope-incident`,
    // or as `admission-changed` once a persisted suspension closed its admission.
    if (admissionChanged) {
      assert.equal(outcome, 'none', 'a closed admission makes no Fast attempt');
      result.fallback = 'admission-changed';
      result.attempts.push('quality');
    } else if (selectedProfile === 'fast' && !unfinalizable && incidentSeen) {
      assert.equal(outcome, 'none', 'a forfeited Fast reservation makes no Fast attempt');
      result.fastAttemptConsumed = true;
      result.fallback = 'scope-incident';
      result.attempts.push('quality');
    } else if (selectedProfile === 'fast' && !unfinalizable) {
      result.fastAttemptConsumed = true;
      result.attempts.push('fast');
      if (outcome !== 'none') {
        assert.ok(POST_ATTEMPT_FALLBACKS.includes(outcome), `unknown fallback: ${outcome}`);
        result.fallback = outcome;
        result.attempts.push('quality');
      }
    } else {
      assert.equal(outcome, 'none', 'a packet without a Fast attempt has no post-attempt fallback');
      result.attempts.push('quality');
    }
    if (packet.scopeGrowth !== undefined) {
      assert.ok(
        INSPECTING_FALLBACKS.has(result.fallback),
        'growth surfaces in an inspecting fallback',
      );
      assert.ok(['authorized', 'independent'].includes(packet.scopeGrowth));
      // Authorized growth stays in this packet; independent new work is never appended.
      if (packet.scopeGrowth === 'independent') {
        events.push({ kind: 'ask', topic: 'capture-independent-new-work' });
      }
    }
    incident(packet, true);
    if (packet.finishFailure !== undefined) {
      steps.push({ operation: 'finish-packet', packet: index, result: 'failed' });
      events.push(controlEvent('finish-packet', packet.finishFailure));
      unfinalizable = true;
    } else if (packet.interrupted) {
      // The run ends inside this packet's initial phase, so its timer is never finished.
      assert.notEqual(completion, 'completed', 'an interrupted packet cannot complete');
    } else if (!unfinalizable) {
      const finished = send(
        { operation: 'finish-packet', packet: index },
        packet.finishPacketLocked,
      );
      if (!finished) {
        events.push(controlEvent('finish-packet', LOCKED_CONTROL));
        unfinalizable = true;
      }
    }
    return result;
  });

  const finalize = {
    completionStatus: completion,
    qualityCorrectionRounds: (fixture.corrections ?? []).length,
    packets: packets.map(({ fallback }) => ({
      fallback,
      escalated: fallback !== 'none' && fallback !== 'admission-changed',
      tierEscalation: 'none',
    })),
  };
  const finalizeResult = fixture.finalizeResult ?? 'finalized';
  assert.ok(
    ['finalized', 'lost-response', 'locked-once', 'locked', 'rejected', 'fault'].includes(
      finalizeResult,
    ),
  );
  let failed = unfinalizable;
  if (!unfinalizable) {
    if (finalizeResult === 'lost-response') {
      steps.push({ operation: 'finalize', result: 'response-lost' });
      steps.push({ operation: 'finalize', result: 'finalized' });
    } else if (finalizeResult === 'locked-once') {
      send({ operation: 'finalize', result: 'finalized' }, 1);
    } else if (finalizeResult === 'locked') {
      send({ operation: 'finalize' }, FINALIZE_LOCKED_SENDS, FINALIZE_LOCKED_SENDS);
      failed = true;
    } else if (finalizeResult === 'finalized') {
      steps.push({ operation: 'finalize', result: 'finalized' });
    } else {
      steps.push({ operation: 'finalize', result: finalizeResult });
      failed = true;
    }
    // Only the helper's envelope says whether a failed finalize suspended the pilot.
    if (failed) {
      assert.ok(fixture.finalizeControl, 'a failed finalize states its helper envelope');
      events.push(controlEvent('finalize', fixture.finalizeControl));
    }
  }
  if (failed) {
    // The workflow suspends nothing for it; the same run may only reconcile, which records every
    // packet as unknown, or leave the reservation in place.
    const reconciled = fixture.reconcileAnswer === 'Reconcile';
    if (reconciled) {
      steps.push({ operation: 'inventory', withGeneration: true, result: 'read' });
      steps.push({ operation: 'reconcile-record' });
    }
    for (const packet of packets) packet.attempt = reconciled ? 'unknown' : null;
  }
  return { steps, result: shape(generationState, packets, unfinalizable ? null : finalize) };
}

// --- Refactor lifecycle ---------------------------------------------------------------------

// `refactor` runs the same record model; only its own phases decide the gate input, the correction
// rounds, the finalize fields, and the completion status. Phase 2 owns comparator availability,
// Phase 5 alone owns the validation fields, and Phase 6 owns the comparison and the completion.
// Each fixture round is one pass of Phases 3–6; the first is the initial attempt.
const REFACTOR_REQUIRED_CHECKS = 2;
const REFACTOR_TOTAL_CHECKS = 3;
// A stop right after the initial Phase 3 reaches no later phase. Only the replanning stop and a
// user abort are deliberate; an incident that ends the run or a missing outcome is a failure. An
// incident the run survives is no stop: the comparison decides the status, as in `build`.
const REFACTOR_STOPS = {
  'behavior-change': 'aborted',
  abort: 'aborted',
  incident: 'failed',
  'missing-outcome': 'failed',
};
// How the "Pilot record" paragraph names each stop; the prose test parses the mapping from it.
const REFACTOR_STOP_PHRASES = {
  'behavior-change': 'the replanning stop',
  abort: 'a user abort',
  incident: 'an incident that ends the run',
  'missing-outcome': 'a missing outcome',
};
const REFACTOR_COMPARISONS = {
  unchanged: 'no-regression',
  worsened: 'regression',
  missing: 'blocked',
};
const REFACTOR_CAPTURES = { issue: 'issue', 'new-plan': 'plan', decline: null };
const NO_FINDINGS = { critical: 0, important: 0, note: 0 };
const UNAVAILABLE_VALIDATION = {
  status: 'unavailable',
  requiredCount: 0,
  totalCount: 0,
  satisfiedCount: 0,
};
const UNAVAILABLE_REVIEW = { status: 'unavailable', severityCounts: NO_FINDINGS };

function refactorLifecycle(fixture) {
  const { baseline, stop, rounds = [], captureAnswer } = fixture.refactor;
  const events = [];
  const capture = () => {
    if (captureAnswer === undefined) return;
    assert.ok(Object.hasOwn(REFACTOR_CAPTURES, captureAnswer), `unknown capture: ${captureAnswer}`);
    const artifact = REFACTOR_CAPTURES[captureAnswer];
    if (artifact !== null) events.push({ kind: 'capture', artifact });
  };
  const summary = (fields) => ({
    comparator: 'available',
    rounds: [],
    validation: UNAVAILABLE_VALIDATION,
    review: UNAVAILABLE_REVIEW,
    externalReview: 'not-finalized',
    ...fields,
  });
  // A required comparator Phase 2 cannot establish blocks before Phase 3: no preflight, no packet.
  if (baseline.requiredComparator === 'missing') {
    assert.equal(stop, undefined);
    assert.deepEqual(rounds, []);
    events.push({ kind: 'stop', topic: 'missing-required-comparator' });
    return {
      blocked: true,
      events,
      // No record exists, so there is no completion status to report.
      summary: summary({ comparator: 'missing', completionStatus: null }),
    };
  }
  assert.equal(baseline.requiredComparator, 'available');
  assert.ok(['available', 'unavailable'].includes(baseline.optionalEvidence));
  assert.equal(typeof baseline.preExistingFailure, 'boolean');
  // Unavailable optional evidence or a reproducible pre-existing failure never proves eligibility.
  const unknownEvidence =
    baseline.optionalEvidence === 'unavailable' || baseline.preExistingFailure;
  if (stop !== undefined) {
    assert.ok(Object.hasOwn(REFACTOR_STOPS, stop), `unknown stop: ${stop}`);
    assert.deepEqual(rounds, [], 'a stop after the initial Phase 3 reaches no later phase');
    if (stop === 'behavior-change') {
      // Quality does not authorize a behavior change; the run stops for replanning and asks.
      events.push({ kind: 'stop', topic: 'replan-behavior-change' });
      events.push({ kind: 'ask', topic: 'capture-behavior-change' });
      capture();
    }
    return {
      unknownEvidence,
      corrections: [],
      events,
      summary: summary({ completionStatus: REFACTOR_STOPS[stop] }),
    };
  }
  assert.ok(rounds.length > 0, 'a refactor that is not stopped runs at least one round');
  const baselineSatisfied = REFACTOR_REQUIRED_CHECKS - (baseline.preExistingFailure ? 1 : 0);
  const corrections = [];
  const passes = [];
  let validation = UNAVAILABLE_VALIDATION;
  let review = UNAVAILABLE_REVIEW;
  let completionStatus = null;
  for (const [index, round] of rounds.entries()) {
    assert.equal(completionStatus, null, 'no round follows a terminal comparison');
    // Every Phase 3 pass after the first is a new Quality correction; so is each incorporation.
    if (index > 0) corrections.push('regression-correction');
    if (round.incorporation) corrections.push('review-incorporation');
    // The newest Phase 4 run replaces every earlier provisional finding set.
    review = { status: 'completed', severityCounts: { ...NO_FINDINGS, ...round.findings } };
    const comparison = REFACTOR_COMPARISONS[round.phase5];
    assert.ok(comparison, `unknown Phase 5 result: ${round.phase5}`);
    // Phase 5 alone supplies the counts: an unchanged pre-existing failure stays unsatisfied, and a
    // required check Phase 5 could not repeat counts as unsatisfied.
    const satisfiedCount = baselineSatisfied - (comparison === 'no-regression' ? 0 : 1);
    validation = {
      status: satisfiedCount >= REFACTOR_REQUIRED_CHECKS ? 'passed' : 'failed',
      requiredCount: REFACTOR_REQUIRED_CHECKS,
      totalCount: REFACTOR_TOTAL_CHECKS,
      satisfiedCount,
    };
    passes.push({
      phase3: index === 0 ? 'initial' : 'quality-correction',
      incorporation: round.incorporation ? 'quality' : 'none',
      comparison,
    });
    const last = index === rounds.length - 1;
    if (comparison === 'no-regression') completionStatus = 'completed';
    else if (comparison === 'blocked') {
      events.push({ kind: 'stop', topic: 'missing-required-evidence' });
      completionStatus = 'failed';
    } else if (last) {
      // The bounded loop is exhausted: escalate instead of repeating, and never complete.
      events.push({ kind: 'escalate', topic: 'regression-budget-exhausted' });
      completionStatus = 'failed';
    }
  }
  capture();
  return {
    unknownEvidence,
    corrections,
    events,
    summary: summary({
      rounds: passes,
      validation,
      review,
      completionStatus,
      // External review state is finalized only after a comparison proved no regression.
      externalReview: completionStatus === 'completed' ? 'finalized' : 'not-finalized',
    }),
  };
}

function runScenario(fixture) {
  if (fixture.workflow !== 'refactor') return runRecordScenario(fixture);
  const lifecycle = refactorLifecycle(fixture);
  if (lifecycle.blocked) {
    return {
      steps: [],
      result: {
        configState: configStateOf(fixture.config),
        generationState: null,
        persistedGenerationState: null,
        activation: null,
        operations: [],
        packets: [],
        incidents: [],
        finalize: null,
        events: lifecycle.events,
        refactor: lifecycle.summary,
      },
    };
  }
  assert.equal(fixture.completion, undefined, 'refactor derives completion from its phases');
  assert.equal(fixture.corrections, undefined, 'refactor derives corrections from its rounds');
  const scenario = runRecordScenario({
    ...fixture,
    completion: lifecycle.summary.completionStatus,
    corrections: lifecycle.corrections,
    packets: fixture.packets.map((packet) =>
      lifecycle.unknownEvidence
        ? { ...packet, failedEvidence: [...(packet.failedEvidence ?? []), 'unknown-evidence'] }
        : packet,
    ),
  });
  scenario.result.events.push(...lifecycle.events);
  scenario.result.refactor = lifecycle.summary;
  return scenario;
}

// --- Helper replay --------------------------------------------------------------------------

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
};
const DAY_MS = 86_400_000;
const sandbox = mkdtempSync(join(tmpdir(), 'effective-flow-build-pilot-replay-'));
after(() => rmSync(sandbox, { recursive: true, force: true }));

// The installed qualification every replayed generation snapshots at `begin-baseline`: portable
// Claude qualified, portable Codex unqualified. A `requalify` action installs another identity.
function writeQualificationFile(name, claudeIdentity) {
  const target = join(sandbox, name);
  const record = (harnessFamily, outcome, fastMappingIdentity) => ({
    installKind: 'portable',
    harnessFamily,
    outcome,
    hostVersion: outcome === 'qualified' ? '2.1' : null,
    probedOn: '2026-11-21',
    fastMappingIdentity,
  });
  writeFileSync(
    target,
    `${JSON.stringify({
      schemaVersion: 1,
      records: [
        record('claude', 'qualified', claudeIdentity),
        record('codex', 'unqualified', 'b'.repeat(64)),
      ],
    })}\n`,
  );
  return target;
}
const QUALIFICATION_PATH = writeQualificationFile('qualification.json', 'a'.repeat(64));
const REQUALIFIED_PATH = writeQualificationFile('requalified.json', 'c'.repeat(64));

function git(root, ...args) {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', env: GIT_ENV });
  assert.equal(result.status, 0, result.stderr);
}

function runtime(root, clock) {
  const deps = {
    runner: ({ executable, args, cwd }) => {
      const result = spawnSync(executable, args, { cwd, encoding: 'utf8', env: GIT_ENV });
      return {
        status: result.status,
        stdout: result.stdout ?? '',
        stderr: result.stderr ?? '',
        error: result.error,
      };
    },
    nowMs: () => clock.wallMs,
    monotonicNs: () => clock.monotonicNs,
    uptimeSeconds: () => clock.uptime,
    hostname: () => 'replay-host',
    harnessQualificationPath: QUALIFICATION_PATH,
  };
  const common = { runtimeStateRoot: root, repositoryIdentity: realpathSync(join(root, '.git')) };
  const call = (operation, input) => executeOperation(operation, input, deps);
  const advance = (milliseconds) => {
    clock.wallMs += milliseconds;
    clock.monotonicNs += BigInt(milliseconds) * 1_000_000n;
    clock.uptime += milliseconds / 1000;
  };
  return { root, clock, common, call, advance, deps };
}

function freshRepository(name) {
  const root = join(sandbox, name);
  mkdirSync(root);
  git(root, 'init', '--initial-branch=main');
  writeFileSync(join(root, '.gitignore'), '.effective-flow/\n');
  writeFileSync(join(root, 'source.txt'), 'fixture\n');
  git(root, 'add', '.gitignore', 'source.txt');
  git(root, 'commit', '-m', 'fixture');
  mkdirSync(join(root, '.effective-flow'), { mode: 0o700 });
  writeFileSync(
    join(root, '.effective-flow', 'memory.json'),
    `${JSON.stringify({ runtimeMigration: { directory: { version: 1 } } })}\n`,
    { mode: 0o600 },
  );
  return runtime(root, { wallMs: 1_800_000_000_000, monotonicNs: 10_000_000_000n, uptime: 1000 });
}

const generationRoot = (rt, generationId) =>
  join(rt.root, '.effective-flow/model-tiering-pilot/generations', generationId);

// Holds the generation's lifecycle lock as a live writer would, so the next locked operation meets
// `LOCKED`; the returned function releases it.
function holdLifecycleLock(rt, generationId) {
  const target = join(generationRoot(rt, generationId), 'locks', 'lifecycle.lock');
  writeFileSync(
    target,
    canonicalizeJson({
      schema: 1,
      operation: 'aggregate',
      generationId,
      ownerPid: process.pid,
      nonce: 'N'.repeat(32),
    }),
  );
  return () => rmSync(target);
}

function storedRecord(rt, generationId, runId) {
  return JSON.parse(
    readFileSync(join(generationRoot(rt, generationId), 'records', `${runId}.json`), 'utf8'),
  );
}

const quality = (eligible) => ({
  selectedProfile: 'quality',
  wouldBeFastEligible: eligible,
  gate: eligible
    ? { eligibility: 'eligible', firstReason: null }
    : { eligibility: 'excluded', firstReason: 'unknown-evidence' },
});

const PROTOCOL = {
  configState: 'enabled',
  protocolVersion: PILOT_MEASUREMENT_PROTOCOL_VERSION,
  protocolDigest: PILOT_MEASUREMENT_PROTOCOL_DIGEST,
};

// Each stored state is prepared once, by the helper's own operations, and copied per scenario. A
// baseline is prepared fresh, with its window elapsed, with its eligible sample collected, or ready.
const templates = new Map();
function template(state) {
  if (!templates.has(state)) templates.set(state, prepareTemplate(state));
  return templates.get(state);
}

// The activation sample: `baselineRecordMinimum` completed records that together hold
// `baselineEligiblePacketMinimum` eligible packets.
async function completedSample(rt, scoped) {
  const { baselineEligiblePacketMinimum, baselineRecordMinimum } =
    PILOT_MEASUREMENT_PROTOCOL.aggregation;
  const perRecord = Math.ceil(baselineEligiblePacketMinimum / baselineRecordMinimum);
  for (let index = 0; index < baselineRecordMinimum; index += 1) {
    await completedRecord(rt, scoped, perRecord);
  }
}

async function completedRecord(rt, scoped, sample) {
  const reservation = (
    await rt.call('start', {
      ...scoped,
      configState: 'enabled',
      workflow: 'build',
      installKind: 'native',
      harnessFamily: 'codex',
      packets: Array.from({ length: sample }, () => quality(true)),
    })
  ).result;
  const packets = [];
  for (const packet of reservation.packets) {
    const identity = {
      ...scoped,
      runId: reservation.runId,
      packetId: packet.packetId,
      workflowCapability: reservation.workflowCapability,
      packetCapability: packet.packetCapability,
    };
    await rt.call('start-packet', identity);
    rt.advance(10);
    await rt.call('finish-packet', { ...identity, modelCompliance: 'not-applicable' });
    packets.push({
      packetId: packet.packetId,
      packetCapability: packet.packetCapability,
      fallback: 'none',
      escalated: false,
      tierEscalation: 'none',
      costProxy: null,
    });
  }
  await rt.call('finalize', {
    ...scoped,
    runId: reservation.runId,
    workflowCapability: reservation.workflowCapability,
    packets,
    validation: { status: 'passed', requiredCount: 1, totalCount: 1, satisfiedCount: 1 },
    review: { status: 'completed', severityCounts: { critical: 0, important: 0, note: 0 } },
    completionStatus: 'completed',
    qualityCorrectionRounds: 0,
    detailOptIn: false,
    trace: null,
  });
}

async function prepareTemplate(state) {
  const rt = freshRepository(`template-${state}`);
  if (state === 'absent') return { root: rt.root, clock: { ...rt.clock }, generationId: null };
  const baseline = await rt.call('begin-baseline', {
    ...rt.common,
    ...PROTOCOL,
    fastEnabled: true,
    confirmation: true,
  });
  const { generationId } = baseline.result;
  const scoped = { ...rt.common, generationId };
  if (['active', 'baseline-sample-met'].includes(state)) await completedSample(rt, scoped);
  if (state === 'active') {
    const { result } = await rt.call('activate', { ...scoped, ...PROTOCOL });
    assert.equal(result.status, 'activated');
  } else if (state === 'suspended') {
    await rt.call('record-incident', { ...scoped, category: 'safety', affectedRecordIds: [] });
  } else if (state === 'review') {
    await beginReview(rt, generationId);
  } else {
    assert.ok(state.startsWith('baseline'), `unknown template: ${state}`);
  }
  return { root: rt.root, clock: { ...rt.clock }, generationId };
}

async function beginReview(rt, generationId) {
  const { inventoryDigest } = (await rt.call('inventory', { ...rt.common, generationId })).result;
  await rt.call('begin-review', {
    ...rt.common,
    generationId,
    configState: 'enabled',
    expectedInventoryDigest: inventoryDigest,
    confirmation: true,
  });
}

function templateOf(fixture) {
  if (fixture.inventory !== 'baseline') return fixture.inventory;
  const evidence = fixture.baselineEvidence ?? 'fresh';
  return evidence === 'fresh' ? 'baseline' : `baseline-${evidence}`;
}

let clones = 0;
async function cloneTemplate(state) {
  const prepared = await template(state);
  const root = join(sandbox, `scenario-${(clones += 1)}`);
  cpSync(prepared.root, root, { recursive: true });
  return { ...runtime(root, { ...prepared.clock }), generationId: prepared.generationId };
}

// Builds an operation payload from exactly the keys the fragment documents, so a documented key the
// orchestrator cannot fill, or one the helper refuses, fails here.
function payload(operation, values) {
  const keys = FRAGMENT_KEYS[operation];
  const missing = keys.filter((key) => !(key in values));
  assert.deepEqual(missing, [], `${operation}: the replay has no value for a documented key`);
  return Object.fromEntries(keys.map((key) => [key, values[key]]));
}

async function expectFailure(promise, code, message) {
  let failure;
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, message);
    failure = error;
    return true;
  });
  return failure;
}

const controlOf = (error) => ({
  pilotControlOutcome: error.pilotControlOutcome,
  controlStatePersisted: error.controlStatePersisted,
  alert: error.alert,
});

const NEUTRAL = { pilotControlOutcome: 'none', controlStatePersisted: false, alert: 'none' };

async function replay(fixture, scenario) {
  const rt = await cloneTemplate(templateOf(fixture));
  const external = (at) => (fixture.external ?? []).filter((action) => action.at === at);
  // Each point's external actions run once, even when its step is re-sent.
  const externalDone = new Set();
  const runExternal = async (at) => {
    if (externalDone.has(at)) return;
    externalDone.add(at);
    for (const { operation } of external(at)) {
      if (operation === 'begin-review') await beginReview(rt, rt.generationId);
      else if (operation === 'requalify') rt.deps.harnessQualificationPath = REQUALIFIED_PATH;
      else {
        assert.equal(operation, 'start', `unknown external action: ${operation}`);
        await rt.call('start', {
          ...rt.common,
          generationId: rt.generationId,
          configState: 'enabled',
          workflow: 'build',
          installKind: 'native',
          harnessFamily: 'codex',
          packets: [quality(false)],
        });
      }
    }
  };
  // Runs one call, under a held lifecycle lock when the step expects `LOCKED`; a locked call must
  // change nothing and carry no control state.
  const locked = async (step, call) => {
    if (step.result !== 'LOCKED') return call();
    const release = holdLifecycleLock(rt, rt.generationId);
    try {
      const error = await expectFailure(call(), 'LOCKED', `${step.operation} meets the held lock`);
      if (error.pilotControlOutcome !== undefined) assert.deepEqual(controlOf(error), NEUTRAL);
    } finally {
      release();
    }
    return null;
  };
  const values = {
    ...rt.common,
    generationId: rt.generationId,
    configState: 'enabled',
    workflow: fixture.workflow,
    installKind: installKindOf(fixture),
    harnessFamily: fixture.harness,
    confirmation: true,
  };
  let wires = [];
  const admissionChangedPackets = new Set();
  let reservation = null;
  let inventoryDigest = null;
  const packetValues = (index) => ({
    ...values,
    runId: reservation.runId,
    workflowCapability: reservation.workflowCapability,
    packetId: reservation.packets[index].packetId,
    packetCapability: reservation.packets[index].packetCapability,
    // A native Fast spawn is never observed; the replay has no portable transcript to verify.
    modelCompliance:
      wires[index]?.selectedProfile === 'fast' && !admissionChangedPackets.has(index)
        ? 'unverified'
        : 'not-applicable',
  });
  const expectedAttempts = () => scenario.result.packets.map(({ attempt }) => attempt);
  for (const step of scenario.steps) {
    switch (step.operation) {
      case 'inventory': {
        const input = payload('inventory', values);
        if (step.withGeneration) input.generationId = rt.generationId;
        const { result } = await rt.call('inventory', input);
        if (fixture.inventory === 'absent') assert.equal(result.generationStatus, 'absent');
        else if (!step.withGeneration) {
          assert.equal(result.generationState, fixture.inventory);
          // A portable run reads its harness's outcome from the generation snapshot.
          if (installKindOf(fixture) === 'portable') {
            const snapshotted = result.qualification.snapshot.records.find(
              (record) =>
                record.installKind === 'portable' && record.harnessFamily === fixture.harness,
            );
            assert.equal(snapshotted.outcome, qualificationOf(fixture));
          }
        } else if (step.settles === 'activation') {
          assert.equal(result.generationState, scenario.result.generationState);
        }
        inventoryDigest = result.inventoryDigest ?? null;
        break;
      }
      case 'protocol': {
        const envelope = await rt.call('protocol', {});
        assert.equal(envelope.protocolDigest, envelope.result.digest);
        values.protocolVersion = envelope.result.version;
        values.protocolDigest = envelope.protocolDigest;
        break;
      }
      case 'activate': {
        await runExternal('before-activate');
        const call = () => rt.call('activate', payload('activate', values));
        if (step.result === 'INCOMPLETE_EVIDENCE') {
          // A genuine evidence fault: a member the helper cannot classify.
          writeFileSync(join(generationRoot(rt, rt.generationId), 'records', 'stray'), 'x');
          await expectFailure(call(), 'INCOMPLETE_EVIDENCE', 'activate reports the fault');
        } else if (step.result === 'response-lost') {
          await call();
        } else if (step.result === 'LOCKED') {
          await locked(step, call);
        } else {
          const { result } = await call();
          assert.equal(result.status, step.result.status);
          assert.deepEqual(result.unmet, step.result.unmet);
        }
        break;
      }
      case 'start': {
        await runExternal('before-start');
        wires = step.wires;
        const call = rt.call('start', payload('start', { ...values, packets: step.wires }));
        if (step.result === 'reserved') {
          reservation = (await call).result;
          assert.equal(reservation.packets.length, step.wires.length);
        } else if (step.result === 'PROFILE_UNAVAILABLE') {
          await expectFailure(call, 'PROFILE_UNAVAILABLE', 'start refuses unqualified Fast');
          break;
        } else {
          await expectFailure(call, step.result, 'start must fail as the fixture states');
        }
        await runExternal('after-start');
        break;
      }
      case 'start-packet': {
        await runExternal('before-start-packet');
        const input = payload('start-packet', packetValues(step.packet));
        if (step.fallback) {
          input.fallback = step.fallback;
          admissionChangedPackets.add(step.packet);
        }
        const call = () => rt.call('start-packet', input);
        if (step.result === 'LOCKED') await locked(step, call);
        else if (step.result === 'response-lost') {
          await call();
          await runExternal('after-lost-start-packet');
        } else if (['ADMISSION_CHANGED', 'PROFILE_UNAVAILABLE'].includes(step.result)) {
          await expectFailure(call(), step.result, 'the helper refuses the Fast spawn');
        } else {
          await call();
          rt.advance(25);
        }
        break;
      }
      case 'finish-packet': {
        const call = () =>
          rt.call('finish-packet', payload('finish-packet', packetValues(step.packet)));
        if (step.result === 'LOCKED') await locked(step, call);
        else assert.equal((await call()).result.duration.status, 'available');
        break;
      }
      case 'record-incident': {
        const call = () =>
          rt.call(
            'record-incident',
            payload('record-incident', {
              ...values,
              category: step.category,
              affectedRecordIds: step.withRecord && reservation ? [reservation.runId] : [],
            }),
          );
        if (step.result === 'LOCKED') await locked(step, call);
        else if (step.result === 'rejected') {
          const error = await expectFailure(call(), 'INVALID_STATE', 'review rejects incidents');
          assert.deepEqual(controlOf(error), NEUTRAL);
        } else {
          const { result } = await call();
          assert.equal(result.generationState, 'suspended');
          assert.equal(result.controlStatePersisted, true);
          assert.match(result.pilotControlOutcome, /^critical-[a-z-]+-incident$/);
        }
        break;
      }
      case 'finalize': {
        const outcome = scenario.result.finalize;
        const completed = outcome.completionStatus === 'completed';
        // `refactor` sends the fields its phases own; `build` sends a representative shape.
        const owned = scenario.result.refactor;
        const input = payload('finalize', {
          ...values,
          runId: reservation.runId,
          workflowCapability: reservation.workflowCapability,
          packets: reservation.packets.map(({ packetId, packetCapability }, index) => ({
            packetId,
            packetCapability,
            ...outcome.packets[index],
            costProxy: null,
          })),
          validation:
            owned?.validation ??
            (completed
              ? { status: 'passed', requiredCount: 2, totalCount: 3, satisfiedCount: 2 }
              : UNAVAILABLE_VALIDATION),
          review:
            owned?.review ??
            (completed
              ? { status: 'completed', severityCounts: { critical: 0, important: 1, note: 2 } }
              : UNAVAILABLE_REVIEW),
          completionStatus: outcome.completionStatus,
          qualityCorrectionRounds: outcome.qualityCorrectionRounds,
          detailOptIn: false,
          trace: null,
        });
        if (step.result === 'LOCKED') {
          await locked(step, () => rt.call('finalize', input));
        } else if (step.result === 'rejected') {
          // A caller error: the helper refuses a capability it never issued and suspends nothing.
          const forged = { ...input, workflowCapability: `${'A'.repeat(42)}forged` };
          const error = await expectFailure(rt.call('finalize', forged), 'AUTHENTICATION_FAILED');
          assert.deepEqual(controlOf(error), fixture.finalizeControl);
        } else if (step.result === 'fault') {
          // A genuine mid-write fault: a finished timing receipt vanished from storage.
          const receipt = join(
            generationRoot(rt, rt.generationId),
            'records',
            `${reservation.runId}.${reservation.packets[0].packetId}.timing.json`,
          );
          rmSync(receipt);
          const error = await expectFailure(rt.call('finalize', input), 'NOT_FOUND');
          assert.deepEqual(controlOf(error), fixture.finalizeControl);
          const { result } = await rt.call('inventory', { ...rt.common });
          assert.equal(result.generationState, 'suspended', 'the helper suspended by itself');
        } else {
          assert.ok(['finalized', 'response-lost'].includes(step.result));
          assert.equal((await rt.call('finalize', input)).result.status, 'finalized');
          const record = storedRecord(rt, rt.generationId, reservation.runId);
          assert.equal(record.workflow, fixture.workflow, 'the record names its workflow');
          assert.equal(record.installKind, installKindOf(fixture));
          // Only another run's reservation overlaps this one.
          assert.equal(
            record.overlapped,
            (fixture.external ?? []).some(({ operation }) => operation === 'start'),
          );
          assert.deepEqual(record.validation, input.validation, 'the helper keeps the validation');
          assert.equal(record.completionStatus, outcome.completionStatus);
          assert.deepEqual(
            record.packets.map(({ attempt }) => attempt),
            expectedAttempts(),
            'the helper derives every packet attempt as the model states',
          );
        }
        break;
      }
      case 'reconcile-record': {
        const { result } = await rt.call(
          'reconcile-record',
          payload('reconcile-record', {
            ...values,
            runId: reservation.runId,
            workflowCapability: reservation.workflowCapability,
            expectedInventoryDigest: inventoryDigest,
          }),
        );
        assert.equal(result.status, 'abandoned');
        const record = storedRecord(rt, rt.generationId, reservation.runId);
        assert.deepEqual(
          record.packets.map(({ attempt }) => attempt),
          expectedAttempts(),
        );
        break;
      }
      default:
        assert.fail(`the replay has no mapping for ${step.operation}`);
    }
  }
}

// --- Fixture replay -------------------------------------------------------------------------

const FIXTURE_ROOT = new URL('fixtures/execution-profiles/', import.meta.url);
const ADOPTING_WORKFLOWS = ['build', 'refactor', 'fix'];
const fixtures = ADOPTING_WORKFLOWS.flatMap((workflow) => {
  const directory = new URL(`${workflow}/`, FIXTURE_ROOT);
  return readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => ({
      file: `${workflow}/${name}`,
      workflow,
      ...JSON.parse(readFileSync(new URL(name, directory), 'utf8')),
    }));
});
const buildFixtures = fixtures.filter(({ workflow }) => workflow === 'build');
const refactorFixtures = fixtures.filter(({ workflow }) => workflow === 'refactor');
const fixFixtures = fixtures.filter(({ workflow }) => workflow === 'fix');

for (const fixture of fixtures) {
  test(`${fixture.workflow} execution-profile fixture: ${fixture.name}`, () => {
    const { result } = runScenario(fixture);
    assert.deepEqual(result, fixture.expected, fixture.file);

    const operations = result.operations;
    const count = (name) => operations.filter((operation) => operation === name).length;
    for (const forbidden of ['begin-baseline', 'resume', 'begin-review', 'suspend']) {
      assert.ok(!operations.includes(forbidden), `${fixture.workflow} never calls ${forbidden}`);
    }
    // Activation is automatic, once per run, and only for an inventory-proven baseline.
    if (operations.includes('activate')) {
      assert.equal(fixture.inventory, 'baseline', 'only a proven baseline is activated');
      assert.ok(operations.indexOf('protocol') < operations.indexOf('activate'));
      assert.ok(count('activate') <= LOCKED_SENDS, 'activate is retried only after LOCKED');
      if (operations.includes('start')) {
        assert.ok(operations.lastIndexOf('activate') < operations.indexOf('start'));
      }
    } else if (operations.includes('start')) {
      assert.notEqual(fixture.inventory, 'baseline', 'a baseline run activates before start');
    }
    if (result.activation === 'activated') assert.equal(result.generationState, 'active');
    if (result.activation?.startsWith('not-ready') || result.activation === 'locked') {
      assert.equal(result.persistedGenerationState, 'baseline', 'an unready baseline stays one');
    }
    // `start` is re-sent only after a portable `PROFILE_UNAVAILABLE` and the reclassification.
    assert.ok(count('start') <= (externalAt(fixture, 'before-start', 'requalify') ? 2 : 1));
    assert.ok(
      count('finalize') <=
        ({ 'lost-response': 2, 'locked-once': 2, locked: FINALIZE_LOCKED_SENDS }[
          fixture.finalizeResult
        ] ?? 1),
      'finalize is sent once, re-sent only after a lost response or LOCKED',
    );
    // A packet timing operation is re-sent only after `LOCKED` or a lost `start-packet` response;
    // its locked sends and the lost send are retries.
    const retries = (key) =>
      fixture.packets.reduce((sum, packet) => sum + Math.min(packet[key] ?? 0, LOCKED_SENDS), 0);
    // A refused Fast `start-packet` wrote nothing; its `admission-changed` re-send starts the timer.
    const refused = result.packets.filter(
      ({ fallback }) => fallback === 'admission-changed',
    ).length;
    const timed = {
      'start-packet':
        count('start-packet') -
        retries('startPacketLocked') -
        refused -
        fixture.packets.filter(({ startPacketLost }) => startPacketLost).length,
      'finish-packet': count('finish-packet') - retries('finishPacketLocked'),
    };
    if (operations.includes('finalize')) {
      const spawned = fixture.packets.filter(
        ({ initialOutcome }) => initialOutcome !== 'never-spawned',
      );
      assert.equal(timed['start-packet'], spawned.length, 'every spawned packet starts its timer');
      assert.equal(
        timed['finish-packet'],
        spawned.filter(({ interrupted }) => !interrupted).length,
        'every packet whose initial phase ended is finished',
      );
      if (result.finalize.completionStatus === 'completed') {
        assert.equal(timed['start-packet'], fixture.packets.length);
        assert.equal(timed['finish-packet'], fixture.packets.length);
      }
      assert.ok(operations.lastIndexOf('finish-packet') < operations.indexOf('finalize'));
    }
    if (result.configState !== 'enabled' || fixture.harness === 'none') {
      assert.deepEqual(
        operations,
        [],
        'disabled, invalid, and runs without a harness family call no operation',
      );
    }
    // The effective envelope never overwrites the inventory-proven persisted state, and only that
    // persisted state decides whether an incident is recorded.
    if (!operations.includes('inventory')) assert.equal(result.persistedGenerationState, null);
    if (result.incidents.length > 0) {
      assert.ok(
        SUSPENDABLE_STATES.has(result.persistedGenerationState),
        'an incident needs a target',
      );
    }
    if (MEASURED_STATES.has(result.generationState)) {
      assert.equal(result.persistedGenerationState, result.generationState);
    }
    // After the first critical incident, persisted or not, no later packet attempts Fast.
    const firstIncident = fixture.packets.findIndex(({ incident }) => incident !== undefined);
    if (firstIncident !== -1) {
      for (const packet of result.packets.slice(firstIncident + 1)) {
        assert.ok(!packet.attempts.includes('fast'), 'no Fast attempt after a critical incident');
      }
    }
    for (const packet of result.packets) {
      assert.ok(packet.attempts.filter((profile) => profile === 'fast').length <= 1);
      assert.ok(packet.attempts.indexOf('fast') <= 0, 'Fast is only ever the first attempt');
      assert.ok(packet.attempts.length <= 2, 'one Fast to Quality transition at most');
      // A Fast reservation an earlier incident forfeited consumes its attempt without a Fast spawn.
      const forfeited =
        packet.selectedProfile === 'fast' &&
        packet.fallback === 'scope-incident' &&
        !packet.attempts.includes('fast');
      assert.equal(packet.fastAttemptConsumed, packet.attempts.includes('fast') || forfeited);
      if (packet.fallback === 'admission-changed') {
        // The pre-spawn admission change runs Quality and keeps the Fast attempt unconsumed.
        const row = contract.decisionMappings.find(({ fallback }) => fallback === packet.fallback);
        assert.equal(row.fastAttemptConsumed, 'false');
        assert.deepEqual(packet.attempts, ['quality']);
      } else if (packet.fallback !== 'none') {
        const row = contract.decisionMappings.find(({ fallback }) => fallback === packet.fallback);
        assert.equal(row.fastAttemptConsumed, 'true');
        assert.deepEqual(packet.attempts, forfeited ? ['quality'] : ['fast', 'quality']);
      }
      // Every envelope, recorded or not, is a legal row of the state table.
      const row = legalRow(result.configState, result.generationState, packet.eligibility);
      assert.ok(row, `${packet.eligibility} under ${result.generationState} is no legal row`);
      assert.equal(row.selectedProfile, packet.selectedProfile, 'the envelope is a legal row');
      if (!packet.recorded) {
        assert.ok(!packet.attempts.includes('fast'), 'an unrecorded packet never runs Fast');
        assert.equal(packet.attempt, null, 'an unrecorded packet has no stored attempt');
      }
      if (packet.attempt !== null) {
        assert.ok(PILOT_MEASUREMENT_PROTOCOL.enums.packetAttempts.includes(packet.attempt));
      }
    }
    if (result.finalize !== null) {
      assert.ok(['completed', 'aborted', 'failed'].includes(result.finalize.completionStatus));
      if (result.generationState === 'baseline') {
        assert.ok(result.finalize.packets.every(({ fallback }) => fallback === 'none'));
      }
      if (result.finalize.completionStatus === 'completed') {
        assert.ok(
          result.packets.every(({ attempt }) => attempt !== 'not-started'),
          'a completed record holds only started packets',
        );
      }
    }
    if (fixture.workflow === 'refactor') assertRefactorInvariants(fixture, result);
  });
}

// Invariant: every refactor scenario keeps the phase ownership of the record fields, finalizes a
// started record once on every terminal exit, finalizes external review state only after a
// comparison proved no regression, and never re-evaluates eligibility or reaches Fast after the
// initial Phase 3 attempt.
function assertRefactorInvariants(fixture, result) {
  const { refactor: summary } = result;
  assert.ok(summary, 'a refactor scenario reports its phases');
  assert.equal(
    summary.externalReview === 'finalized',
    summary.completionStatus === 'completed',
    'external review state is finalized exactly when the comparison proved no regression',
  );
  if (summary.comparator === 'missing') {
    assert.deepEqual(result.operations, [], 'a missing required comparator blocks the preflight');
    assert.deepEqual(result.packets, [], 'a missing required comparator spawns nothing');
  }
  if (summary.rounds.length > 0) {
    assert.equal(summary.rounds[0].phase3, 'initial');
    assert.ok(summary.rounds.slice(1).every(({ phase3 }) => phase3 === 'quality-correction'));
    assert.ok(
      summary.rounds.every(({ incorporation }) => ['quality', 'none'].includes(incorporation)),
    );
    assert.ok(
      summary.rounds.slice(0, -1).every(({ comparison }) => comparison === 'regression'),
      'only a regression loops back to Phase 3',
    );
  } else {
    assert.equal(summary.validation.status, 'unavailable', 'no Phase 5 run, no validation');
  }
  // Phase 2 never supplies validation success: an unsuccessful validation may coexist with a
  // completed run only as an exactly unchanged pre-existing failure.
  if (summary.completionStatus === 'completed') {
    assert.equal(summary.rounds.at(-1).comparison, 'no-regression');
    if (summary.validation.status === 'failed') {
      assert.equal(fixture.refactor.baseline.preExistingFailure, true);
    }
  }
  if (result.finalize !== null) {
    assert.equal(result.finalize.completionStatus, summary.completionStatus);
    assert.equal(
      result.finalize.qualityCorrectionRounds,
      summary.rounds.filter(({ phase3 }) => phase3 === 'quality-correction').length +
        summary.rounds.filter(({ incorporation }) => incorporation === 'quality').length,
      'every Quality correction pass after the initial attempt is counted once',
    );
    // No late packet identity: the record holds exactly the packets reserved at start.
    assert.equal(result.finalize.packets.length, fixture.packets.length);
  }
  if (result.operations.includes('start') && !result.operations.includes('reconcile-record')) {
    assert.ok(
      result.operations.includes('finalize') || result.finalize === null,
      'a started record reaches its single finalization or the same-run reconciliation ask',
    );
  }
}

// Invariant: every scenario that reaches the helper runs its operations, in order, against the
// shipped helper with payloads built from the fragment's documented keys. A scenario the helper
// cannot produce for `build` states why and stays model-only.
const replayable = (fixture) =>
  configStateOf(fixture.config) === 'enabled' &&
  fixture.harness !== 'none' &&
  fixture.inventory !== 'failed' &&
  fixture.replay !== false;

test('every replayable fixture runs against the shipped helper', { concurrency: 4 }, async (t) => {
  for (const fixture of fixtures.filter((candidate) => candidate.replay === false)) {
    assert.match(fixture.replayReason ?? '', /\S/, `${fixture.file} must say why it is model-only`);
  }
  await Promise.all(
    fixtures
      .filter(replayable)
      .map((fixture) => t.test(fixture.name, () => replay(fixture, runScenario(fixture)))),
  );
});

// Invariant: the fragment documents, for each of the eight payload-bearing operations `build`
// calls, exactly the stdin keys the helper validates; `inventory` also accepts the `generationId`
// its re-reads add. `activate` carries no `confirmation`, which the helper now rejects.
test('the fragment documents exactly the helper keys of every build operation', () => {
  for (const [operation, keys] of Object.entries(FRAGMENT_KEYS)) {
    assert.deepEqual([...keys].sort(), [...pilotOperationKeys(operation)].sort(), operation);
  }
  assert.deepEqual(pilotOperationOptionalKeys('inventory'), ['generationId']);
  assert.ok(!FRAGMENT_KEYS.activate.includes('confirmation'));
  assert.match(
    flat(fragment),
    /On \*\*Reconcile\*\*, read a fresh `inventory` with the `generationId`/,
  );
  assert.match(flat(fragment), /re-read `inventory` with the `generationId`/);
});

// Invariant: the fixtures together exercise every configuration state, generation state, gate
// reason, fallback, incident category, activation result, packet attempt, and helper-envelope
// path, so a shrunk fixture set cannot hide a vocabulary.
test('the fixture set covers the configuration, generation, gate, and fallback matrix', () => {
  const seen = (select) => new Set(buildFixtures.flatMap(select));
  assert.deepEqual([...seen((fixture) => [configStateOf(fixture.config)])].sort(), [
    'disabled',
    'enabled',
    'invalid',
  ]);
  assert.deepEqual(
    [...seen((fixture) => [fixture.expected.generationState])].filter(Boolean).sort(),
    ['active', 'baseline', 'none', 'review', 'suspended'],
  );
  assert.deepEqual(
    [...seen((fixture) => fixture.expected.packets.map(({ eligibility }) => eligibility))]
      .filter((eligibility) => eligibility.startsWith('excluded('))
      .map((eligibility) => eligibility.slice('excluded('.length, -1))
      .sort(),
    [...PILOT_MEASUREMENT_POLICY_PROJECTION.gateReasons].sort(),
  );
  assert.deepEqual(
    [...seen((fixture) => fixture.expected.packets.map(({ fallback }) => fallback))].sort(),
    [...PILOT_MEASUREMENT_POLICY_PROJECTION.fallbacks].sort(),
  );
  assert.deepEqual(
    [...seen((fixture) => fixture.expected.incidents)].sort(),
    [...INCIDENT_CATEGORIES].sort(),
  );
  assert.deepEqual(
    [...seen((fixture) => fixture.expected.packets.map(({ attempt }) => attempt))]
      .filter(Boolean)
      .sort(),
    [...PILOT_MEASUREMENT_PROTOCOL.enums.packetAttempts].sort(),
  );
  // Every activation result `build` consumes: the transition, each unmet condition, a lock that
  // stays held, a genuine evidence fault, and an ambiguous response settled or left unprovable.
  assert.deepEqual([...seen((fixture) => [fixture.expected.activation])].filter(Boolean).sort(), [
    'activated',
    'ambiguous:active',
    'ambiguous:unprovable',
    'fault',
    'locked',
    'not-ready:busy',
    'not-ready:sample',
  ]);
  for (const harness of ['claude', 'codex', 'none']) {
    assert.ok(
      buildFixtures.some((fixture) => fixture.harness === harness),
      `no ${harness} fixture`,
    );
  }
  // `build` and `refactor` replay the portable path: an activated Fast attempt, a requalification
  // refused at `start` and at `start-packet`, and a foreign reservation closing admission.
  for (const set of [buildFixtures, refactorFixtures]) {
    const portable = set.filter((fixture) => installKindOf(fixture) === 'portable');
    assert.ok(portable.some(({ expected }) => expected.activation === 'activated'));
    assert.ok(portable.some((fixture) => externalAt(fixture, 'before-start', 'requalify')));
    assert.ok(portable.some((fixture) => externalAt(fixture, 'before-start-packet', 'requalify')));
    assert.ok(set.some((fixture) => externalAt(fixture, 'before-start-packet', 'start')));
  }
  const events = [
    ...seen((fixture) => fixture.expected.events.map((event) => JSON.stringify(event))),
  ];
  for (const outcome of [
    'none',
    'capacity-exhausted',
    'evidence-gap',
    'finalization-failed',
    'control-state-unpersistable',
  ]) {
    assert.ok(
      events.some((event) => event.includes(`"pilotControlOutcome":"${outcome}"`)),
      `no fixture exercises a ${outcome} envelope`,
    );
  }
  for (const needle of [
    '"operation":"record-incident"',
    '"capture-independent-new-work"',
    '"retry-incident"',
  ]) {
    assert.ok(
      events.some((event) => event.includes(needle)),
      `no fixture emits ${needle}`,
    );
  }
  for (const result of ['lost-response', 'locked-once', 'locked', 'rejected', 'fault']) {
    assert.ok(
      buildFixtures.some((fixture) => fixture.finalizeResult === result),
      `no fixture finalizes with ${result}`,
    );
  }
  // `LOCKED` is retried and then given up, for an incident as for every locked operation.
  assert.ok(buildFixtures.some((fixture) => fixture.packets.some((p) => p.incidentLocked === 1)));
  assert.ok(
    buildFixtures.some((fixture) => fixture.packets.some((p) => p.incidentLocked >= LOCKED_SENDS)),
  );
  // An unpersisted incident is retried only on an explicit Retry answer.
  assert.ok(
    buildFixtures.some((fixture) => fixture.packets.some((p) => p.incidentRetry === 'Retry')),
  );
  // A later Fast reservation after an incident runs Quality: charged as `scope-incident`, or as
  // `admission-changed` once a persisted suspension closed its admission.
  assert.ok(
    buildFixtures.some((fixture) =>
      fixture.expected.packets.some(
        (p) =>
          p.selectedProfile === 'fast' &&
          ['scope-incident', 'admission-changed'].includes(p.fallback) &&
          !p.attempts.includes('fast'),
      ),
    ),
    'no fixture forfeits a Fast reservation after an incident',
  );
  // A packet timing operation recovers from one `LOCKED` and fails the record once exhausted.
  assert.ok(
    buildFixtures.some((fixture) => fixture.packets.some((p) => p.startPacketLocked === 1)),
  );
  // A lost start-packet response re-sent after a foreign reservation takes the admission-changed
  // path.
  assert.ok(
    buildFixtures.some(
      (fixture) =>
        externalAt(fixture, 'after-lost-start-packet', 'start') &&
        fixture.packets.some((p) => p.startPacketLost),
    ),
  );
  assert.ok(
    buildFixtures.some((fixture) =>
      fixture.packets.some((p) => p.finishPacketLocked >= LOCKED_SENDS),
    ),
  );
  assert.ok(
    buildFixtures.some(
      (fixture) =>
        fixture.expected.generationState === 'none' &&
        MEASURED_STATES.has(fixture.expected.persistedGenerationState) &&
        fixture.expected.operations.includes('start') &&
        fixture.expected.incidents.length > 0,
    ),
    'no fixture records an incident against the inventory-proven generation after a failed start',
  );
  assert.ok(
    buildFixtures.some((fixture) => fixture.packets.some((p) => p.scopeGrowth === 'authorized')),
  );
  for (const operation of ['start', 'begin-review']) {
    assert.ok(
      buildFixtures.some((fixture) =>
        (fixture.external ?? []).some((a) => a.operation === operation),
      ),
      `no fixture replays a concurrent ${operation}`,
    );
  }
});

// Invariant: `fix` runs the shared record model unchanged, so its fixtures replay against the shipped
// helper with `fix` as the record's workflow: an activated portable Fast attempt, a native Fast
// success, a foreign reservation closing admission, Quality corrections, an `iterate` correction
// pass, and every terminal status a reserved record can finalize with.
test('the fix fixture set replays the shared record model on every exit', () => {
  assert.ok(fixFixtures.length > 0, 'fix has replayable fixtures');
  assert.ok(fixFixtures.every((fixture) => fixture.workflow === 'fix'));
  const portable = fixFixtures.filter((fixture) => installKindOf(fixture) === 'portable');
  assert.ok(portable.some(({ expected }) => expected.activation === 'activated'));
  assert.ok(
    fixFixtures.some(({ expected }) =>
      expected.packets.some(({ attempts }) => attempts.includes('fast')),
    ),
    'a fix packet attempts Fast',
  );
  assert.ok(fixFixtures.some((fixture) => externalAt(fixture, 'before-start-packet', 'start')));
  assert.ok(fixFixtures.some(({ expected }) => expected.finalize?.qualityCorrectionRounds > 0));
  assert.ok(
    fixFixtures.some(({ expected }) =>
      expected.packets.some(({ eligibility }) => eligibility === 'excluded(correction-pass)'),
    ),
  );
  assert.deepEqual(
    [...new Set(fixFixtures.map(({ expected }) => expected.finalize?.completionStatus))]
      .filter(Boolean)
      .sort(),
    ['aborted', 'completed', 'failed'],
  );
  assert.ok(fixFixtures.some(({ expected }) => expected.operations.length === 0));
});

// Invariant: the refactor fixtures exercise every refactor-specific branch the plan names — the
// Phase 2 evidence classes, every terminal exit, the regression loop, Quality incorporation,
// provisional replacement, each capture answer, and the shared record paths reached from Phase 3 —
// so a shrunk refactor fixture set cannot hide one.
test('the refactor fixture set covers its baseline, exit, loop, and capture matrix', () => {
  const summaries = refactorFixtures.map((fixture) => fixture.expected.refactor);
  const some = (predicate) => refactorFixtures.some(predicate);
  assert.ok(summaries.every(Boolean), 'every refactor fixture states its phase summary');
  // Phase 2: a missing required comparator, unavailable optional evidence, and a reproducible
  // pre-existing failure that is unchanged or worsened in Phase 5.
  assert.ok(summaries.some(({ comparator }) => comparator === 'missing'));
  assert.ok(some(({ refactor: r }) => r.baseline.optionalEvidence === 'unavailable'));
  for (const phase5 of ['unchanged', 'worsened']) {
    assert.ok(
      some(
        ({ refactor: r }) =>
          r.baseline.preExistingFailure && (r.rounds ?? []).some((x) => x.phase5 === phase5),
      ),
      `no pre-existing failure ${phase5} in Phase 5`,
    );
  }
  // The valid combination: an unsuccessful validation with a completed no-regression run.
  assert.ok(
    summaries.some(
      ({ validation, completionStatus }) =>
        validation.status === 'failed' && completionStatus === 'completed',
    ),
  );
  assert.ok(some(({ refactor: r }) => (r.rounds ?? []).some((x) => x.phase5 === 'missing')));
  // Every terminal exit, each finalized once when a record was reserved.
  // An incident the run survives finalizes by the comparison, as `build` does.
  assert.ok(
    some(
      ({ refactor: r, expected }) =>
        r.stop === undefined &&
        expected.incidents.length > 0 &&
        expected.finalize?.completionStatus === 'completed',
    ),
    'no refactor run survives an incident and completes',
  );
  assert.ok(
    some(({ expected }) =>
      expected.events.some(({ topic }) => topic === 'capture-behavior-change'),
    ),
  );
  for (const stop of Object.keys(REFACTOR_STOPS)) {
    assert.ok(
      some(({ refactor: r, expected }) => r.stop === stop && expected.finalize !== null),
      `no reserved record finalized after the ${stop} stop`,
    );
  }
  assert.ok(
    some(({ expected }) =>
      expected.events.some(({ topic }) => topic === 'regression-budget-exhausted'),
    ),
  );
  for (const status of ['completed', 'aborted', 'failed']) {
    assert.ok(
      some(({ expected }) => expected.finalize?.completionStatus === status),
      `no refactor record finalized as ${status}`,
    );
  }
  // The regression loop returns to a Quality Phase 3, incorporation is Quality, and the newest
  // review replaces an earlier provisional set.
  assert.ok(
    summaries.some(({ rounds }) => rounds.some(({ phase3 }) => phase3 === 'quality-correction')),
  );
  assert.ok(
    summaries.some(({ rounds }) => rounds.some(({ incorporation }) => incorporation === 'quality')),
  );
  assert.ok(
    some(({ refactor: r }) => {
      const findings = (r.rounds ?? []).map((round) => JSON.stringify(round.findings ?? {}));
      return new Set(findings).size > 1;
    }),
    'no fixture replaces a provisional finding set',
  );
  assert.ok(
    some(
      ({ expected }) =>
        expected.packets.some(({ selectedProfile }) => selectedProfile === 'fast') &&
        expected.refactor.rounds.length > 1,
    ),
    'no Fast packet carries its consumed state through a regression loop',
  );
  // Structural growth, independent work, a required behavior change, and every capture answer.
  assert.ok(some(({ packets }) => packets.some((p) => p.scopeGrowth === 'authorized')));
  assert.ok(some(({ packets }) => packets.some((p) => p.scopeGrowth === 'independent')));
  assert.ok(some(({ refactor: r }) => r.stop === 'behavior-change' && r.captureAnswer === 'issue'));
  for (const answer of Object.keys(REFACTOR_CAPTURES)) {
    assert.ok(
      some(({ refactor: r }) => r.captureAnswer === answer),
      `no ${answer} capture`,
    );
  }
  // Shared record paths reached from Phase 3: disabled, invalid, portable, review, suspended,
  // pilot baseline, automatic activation and its ambiguous recovery, active Fast, pre-spawn and
  // post-spawn helper failures, concurrent start and begin-review, and incidents.
  const seen = (select) => new Set(refactorFixtures.flatMap(select));
  assert.deepEqual([...seen((f) => [configStateOf(f.config)])].sort(), [
    'disabled',
    'enabled',
    'invalid',
  ]);
  for (const state of ['active', 'baseline', 'none', 'review', 'suspended']) {
    assert.ok(seen((f) => [f.expected.generationState]).has(state), `no ${state} generation`);
  }
  for (const activation of ['activated', 'ambiguous:active', 'ambiguous:unprovable', 'locked']) {
    assert.ok(seen((f) => [f.expected.activation]).has(activation), `no ${activation} activation`);
  }
  assert.ok(some(({ harness }) => harness === 'none'));
  assert.ok(
    some(({ inventory }) => inventory === 'failed'),
    'no pre-spawn inventory failure',
  );
  // A concurrent `start` only overlaps since protocol 1.3.0; a concurrent review still changes the run.
  assert.ok(
    some(({ external }) => (external ?? []).some((a) => a.operation === 'begin-review')),
    'no concurrent begin-review',
  );
  assert.ok(some(({ packets }) => packets.some((p) => p.finishFailure !== undefined)));
  assert.ok(some(({ finalizeResult }) => finalizeResult === 'fault'));
  assert.ok(some(({ expected }) => expected.incidents.length > 0));
  assert.ok(
    seen((f) => f.expected.packets.map(({ eligibility }) => eligibility)).has(
      'excluded(profile-unavailable)',
    ),
  );
  assert.ok(seen((f) => f.expected.packets.map(({ fallback }) => fallback)).has('spawn-rejected'));
});

// --- Workflow text --------------------------------------------------------------------------

// Invariant: the run-level diff baseline stays the last act of build's step 0, and everything the
// pilot adds (pointers, profile seam) follows it. The per-packet state lives once, in the
// `execution-profiles` section both adopting workflows load, and its packet snapshot is a separate
// artifact that is never called a diff baseline.
test('build keeps step 0 intact and the per-packet state lives in the shared policy', () => {
  const step0 = section(phase2, '0. Read the deferred `worktree-integration`', '\n```lazy-include');
  assert.match(flat(step0), /Last, capture the diff baseline per "Diff baseline"\.\s*$/);
  ordered(
    flat(phase2),
    'Last, capture the',
    '```lazy-include execution-profiles ',
    '```lazy-include pilot-measurement-workflow ',
    '**Profile seam.**',
    '1. Start the appropriate implementer skill',
    '2. Check for the done protocol when delegating internally, and check the result against the requirements',
  );
  assert.match(
    flat(section(phase2, '**Profile seam.**', '\n1. Start')),
    /After step 0, every initial packet follows "Initial implementation phase" of the loaded `execution-profiles` fragment: its per-packet state, preflight, delegation, requirements check, and Fast→Quality transition, with `build` as the record's `workflow`/,
  );
  const state = flat(section(initialPhase, '**Per-packet state.**', '**Delegation.**'));
  for (const clause of [
    'packet-to-path ownership map',
    'native profile-capability result',
    'coupling group',
    'four-field decision envelope',
    'decision-map `fallback`',
    '`fastAttemptConsumed`',
    '`pilotControlOutcome`',
    'never select a profile per file',
    'Run the workflow-record preflight before the first implementation spawn; a reserved selection never changes',
    'Only when the preflight proves a `baseline` or `active` generation, capture a freshly rooted **packet snapshot**',
    'for attribution and retained-state transfer only',
    "every exit applies the `pilot-measurement-workflow` fragment's finalization",
  ]) {
    assert.ok(state.includes(clause), `per-packet state is missing: ${clause}`);
  }
  // The classification order and its gates are workflow-record policy; the state section keeps
  // only the state it must hold, so it restates neither.
  for (const moved of [
    'Coupled packets share Quality',
    '`unclear-ownership`',
    'ordered exclusion gate',
  ]) {
    assert.ok(!state.includes(moved), `per-packet state must not restate: ${moved}`);
  }
  const reservation = flat(section(fragment, '### Reservation', '### Packet timing'));
  for (const clause of [
    'Classify every initial packet completely before `start`, in this order: the native capability check, the packet snapshot gate, coupling, and the ordered exclusion gate',
    'pre-existing unattributable dirtiness in an allowed Fast path is `unclear-ownership`',
    'Coupled packets share Quality; disjoint packets may mix profiles only with explicit nonoverlapping ownership and resolved dependencies',
  ]) {
    assert.ok(reservation.includes(clause), `the fragment reservation is missing: ${clause}`);
  }
  assert.doesNotMatch(
    initialPhase,
    /diff baseline/i,
    'the packet snapshot is never a diff baseline',
  );
  assert.doesNotMatch(phase2.slice(phase2.indexOf('**Profile seam.**')), /diff baseline/i);
});

// Invariant: Fast is requested only for a packet's first attempted spawn, pre-spawn
// unavailability is a gate exclusion rather than a fallback, and a consumed Fast attempt makes
// exactly one retained-state Quality continuation that never resets packet identity or scope.
test('build selects Fast only for the first attempt and transitions to Quality exactly once', () => {
  const step1 = flat(section(phase2, '1. Start the appropriate implementer skill', '\n2. Check'));
  assert.match(step1, /The Quality selector is the default/);
  assert.match(
    step1,
    /only the first attempted spawn of a packet whose envelope selects `fast`, and `fastAttemptConsumed` is set immediately before that call/,
  );
  // Pre-spawn unavailability and the force variable are execution-profile policy, loaded on demand
  // by the same step; the always-loaded body does not repeat them.
  assert.doesNotMatch(phase2, /CLAUDE_CODE_SUBAGENT_MODEL_FORCE|excluded\(profile-unavailable\)/);
  const policy = flat(source('src/shared/execution-profiles.md'));
  assert.match(
    policy,
    /a present `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` prevents a Fast attempt and records `profile-unavailable`; detect that variable's presence only and never read, relay, or persist its value/,
  );
  assert.match(
    policy,
    /A Fast spawn that was actually attempted but rejected consumes the sole attempt, records `spawn-rejected`/,
  );
  assert.match(
    policy,
    /A portable build passes row 1 only when the pilot `inventory` reports that harness `qualified` in the generation's qualification snapshot and the snapshot's Fast-mapping identity equals the installed record's; the helper rejects `fast` otherwise/,
  );

  assert.match(
    flat(section(initialPhase, '**Delegation.**', '**Requirements check.**')),
    /One keyword-less resume is the same delegation; every retry is a new Quality spawn/,
  );
  assert.match(
    flat(section(initialPhase, '**Requirements check.**', '**Fast→Quality transition.**')),
    /For a packet whose Fast attempt returned without a fallback, repairing a mismatch is its single `requirements-mismatch` transition below, before `finish-packet`\. Every other mismatch, including one after a fallback's Quality continuation, is a Quality correction round through the routed Quality implementer after `finish-packet`; each packet has at most one Fast→Quality transition/,
  );

  const transition = flat(section(initialPhase, '**Fast→Quality transition.**'));
  for (const clause of [
    'Each of the eight post-attempt fallbacks consumes Fast and causes exactly one transition',
    'revalidate the receipt',
    'routed Quality implementer in the same checkout from the retained dirty state',
    'The worktree stays `active`',
    'packet identity, scope, receipt, and Fast-consumed state never reset',
    'a Quality failure never returns to Fast',
    'After `missing-context`, `scope-growth`, or `new-decision` the continuation first only inspects',
    'waits for orchestrator or user approval',
    'authorized growth stays in that packet',
    'Never append genuinely independent new work',
    'future-work issue, or as a new plan without an issue tracker',
    'The handoff is the escalation transfer above',
    "the adopting workflow's own additions",
    '`Fast consumed; no second Fast attempt`',
    'it carries no pilot capability',
    'moves an owned `active` worktree to `failed` only while receipt and runtime guards pass',
    'report that no safe transition was possible',
  ]) {
    assert.ok(transition.includes(clause), `the transition is missing: ${clause}`);
  }
  // The escalation transfer precedes the section that names it "above".
  ordered(policySource, '## Escalation transfer', '## Initial implementation phase');
});

// Invariant (issue #796): the `finish-packet` call site names the `not-applicable` modelCompliance
// value for a packet not reserved as `fast` and does not restate the `unverified` selection; the
// `execution-profiles` delegation rule stays its single owner, as a numbered list whose first item
// is the `not-applicable` case.
test('finish-packet call site and execution-profiles agree on not-applicable for a packet not reserved as fast', () => {
  const timing = section(fragment, '### Packet timing', '### Finalization');

  const delegation = section(initialPhase, '**Delegation.**', '**Requirements check.**');
  const first = delegation.match(/^1\. /m);
  const second = delegation.match(/^2\. /m);
  assert.ok(first, 'the delegation rule has no list item 1');
  assert.ok(second, 'the delegation rule has no list item 2');
  const item1 = flat(delegation.slice(first.index, second.index));
  for (const clause of ['`not-applicable`', 'not reserved as `fast`', '`admission-changed`']) {
    assert.ok(item1.includes(clause), `delegation item 1 is missing: ${clause}`);
  }
  assert.ok(
    delegation.indexOf('`unverified`') > second.index - 1,
    'the first `unverified` mention must come after item 1',
  );
  assert.deepEqual(
    [...delegation.matchAll(/^(\d+)\. /gm)].map((match) => match[1]),
    ['1', '2', '3', '4'],
  );

  const callSite = flat(section(timing, 'Call `finish-packet` once', '\n- '));
  for (const clause of [
    '`not-applicable`',
    'not reserved as `fast`',
    '`admission-changed`',
    'the `execution-profiles` delegation rule',
  ]) {
    assert.ok(callSite.includes(clause), `the finish-packet call site is missing: ${clause}`);
  }
  for (const owned of ['`unverified`', '`verify`', '`model-selection`']) {
    assert.ok(!callSite.includes(owned), `the call site restates the owner's term: ${owned}`);
  }
});

// Invariant: no correction seam after Phase 2 (validator, review, final validator, conflict,
// retry, completion) can reach a Fast worker; each names the routed Quality implementer.
test('every correction seam after the initial phase is Quality-only', () => {
  const phase5 = flat(section(build, '### Phase 5: Validation', '### Phase 6: Review'));
  assert.doesNotMatch(phase5, /fix them directly/);
  assert.match(
    phase5,
    /If errors are found: delegate the repair to the routed Quality implementer/,
  );

  const phase6 = flat(section(build, '### Phase 6: Review', '### Phase 7: Completion'));
  assert.match(phase6, /one automatic incorporation pass through the routed Quality implementer/);
  assert.match(
    phase6,
    /`current-scope`: correct or safely contain it now through the routed Quality implementer/,
  );

  const phase7 = flat(section(build, '### Phase 7: Completion', '\n## Rules'));
  assert.match(
    phase7,
    /one last time as a final check; repair a failure through the routed Quality implementer/,
  );

  const rules = flat(section(build, '\n## Rules'));
  assert.match(
    rules,
    /Every correction after the initial implementation phase – requirements, validator, review, final-validator, conflict-resolution, retry, and bounded completion corrections – is Quality-only/,
  );
  // The `deep-fast` model tier is a Quality tier, not the Fast profile, so its name is exempt.
  for (const later of [phase5, phase6, phase7, rules]) {
    assert.doesNotMatch(
      later,
      /AGENT_PROFILE|(?<!deep-)\bfast\b/i,
      'no later phase may request Fast',
    );
  }
});

// Invariant: a reserved pilot record is finalized exactly once before the completion report, build
// never calls the confirmed setup lifecycle operations, and `activate` is automatic and confined to
// the preflight.
test('build finalizes a reserved record once and activates only automatically', () => {
  const phase7 = section(build, '### Phase 7: Completion', '\n## Rules');
  ordered(
    phase7,
    'Run the worktree-record exit self-check.',
    '8. If Phase 2 reserved a pilot record, finalize it exactly once per the loaded `pilot-measurement-workflow` fragment',
    '9. Summarize what was implemented',
    '10. Prepare the next-step block',
  );
  for (const operation of ['begin-baseline', 'activate', 'resume']) {
    assert.doesNotMatch(build, new RegExp(`\`${operation}\``), `build must not name ${operation}`);
  }
  assert.match(
    flat(fragment),
    /A workflow run never calls `begin-baseline` or `resume`; those two are confirmed setup actions \(Guided block 10 or a Targeted request\)\./,
  );
  assert.equal(fragment.match(/`begin-baseline`/g).length, 1, 'begin-baseline is only excluded');
  assert.equal(
    fragment.match(/`resume`/g).length,
    2,
    'resume is named only to exclude it and as the setup way out of a suspension',
  );
  // Every `activate` lies in the preflight's automatic-activation step, which runs before start.
  const activation = section(fragment, '4. **Automatic activation.**', '### Reservation');
  assert.equal(
    fragment.match(/`activate`/g).length,
    activation.match(/`activate`/g).length,
    'activate is called only by the automatic preflight step',
  );
  const text = flat(activation);
  assert.match(
    text,
    /A proven `baseline` is activated by the helper, never by a user confirmation/,
  );
  assert.match(text, /call `activate` once with exactly these keys and no `confirmation`/);
  assert.match(
    text,
    /take `protocolVersion` from `result\.version` and `protocolDigest` from the envelope, which must equal `result\.digest`/,
  );
  assert.match(text, /`activated` makes the generation `active`, persisted and effective alike/);
  assert.match(
    text,
    /`not-ready` whose `unmet` is a nonempty subset of `busy` and `sample` keeps it `baseline`; `busy` means another run's reservation or a gate observation is open, which does not block the `start` below/,
  );
  assert.match(text, /`LOCKED`, once its retry is exhausted, keeps it `baseline`/);
  assert.match(
    text,
    /ambiguous: re-read `inventory` with the `generationId` and take its proven state as in step 3, without a second `activate`\. An unprovable re-read makes the run unmeasured/,
  );
  assert.match(text, /the genuine evidence faults `INCOMPLETE_EVIDENCE` and `UNSAFE_STORAGE`/);
  assert.match(
    text,
    /A reservation made after `activated` is an `active` reservation\. The state decided here is the one every packet is classified under; a baseline reservation is never relabelled/,
  );
  const preflight = flat(section(fragment, '### Preflight', '### Reservation'));
  ordered(preflight, 'call the read-only `inventory`', '**Automatic activation.**');
  assert.match(
    flat(section(fragment, '### Helper contract', '### Preflight')),
    /`LOCKED` is the one retryable error: the helper changed nothing\. Re-send the identical payload at most twice more, after about two and then about five seconds; an exhausted retry counts as that operation's failure/,
  );
  // `finalize` gets the longer budget the simulator replays as FINALIZE_LOCKED_SENDS.
  assert.equal(FINALIZE_LOCKED_SENDS, 6);
  assert.match(
    flat(section(fragment, '### Helper contract', '### Preflight')),
    /`finalize` alone, which overlapping runs contend for at their ends, re-sends at most five times more, after about two, five, ten, twenty, and thirty seconds/,
  );
});

// Invariant: the fragment's documented payloads are exactly the shapes the shipped helper accepts,
// preflight fails closed without mutation, and no capability or identifier leaves transient state.
test('the workflow-record fragment pins the helper contract, wire mapping, and privacy', () => {
  const text = flat(fragment);
  assert.match(
    text,
    /with the operation as the sole positional argument and exactly one JSON object/,
  );
  assert.match(text, /Never scrape standard error, never interpolate operational prose/);
  assert.match(
    text,
    /Never write them to the wisdom file, chat, a worker handoff, a retained-state continuation, a commit, a pull request, or any tracked artifact/,
  );
  assert.match(text, /Every report about the pilot is value-free/);

  const preflight = flat(section(fragment, '### Preflight', '### Reservation'));
  assert.match(
    preflight,
    /Disabled or invalid selects `eligibility=not-evaluated \+ selectedProfile=quality` for every packet and calls no pilot operation/,
  );
  assert.match(
    preflight,
    /With `configState=enabled`, an \*\*unmeasured run\*\* holds no usable generation: every packet takes `generationState=none` with `not-evaluated \+ quality`, the legal `no-generation` row, runs Quality without Fast, and is never recorded\. A missing harness family, an ambiguous or failed inventory, a genuine activation fault, and a failed `start` each make the run unmeasured/,
  );
  assert.match(
    preflight,
    /That `generationState=none` is the run's effective envelope, not a claim about the persisted generation: the orchestrator keeps an inventory-proven persisted state separately as the incident target/,
  );
  assert.match(
    flat(source('src/shared/execution-profiles.md')),
    /An unmeasured run takes `generationState=none` as its effective envelope, not as a claim about the persisted generation; the orchestrator keeps an inventory-proven persisted state separately as the incident target/,
  );
  assert.match(
    preflight,
    /This installation is the `\{\{BUILD_TARGET\}\}` build, fixed when it was built: `installKind` is `portable` for a `portable` build and `native` otherwise\. `harnessFamily` is the `model-selection` harness of the spawn tool this orchestrator holds; without one the run is unmeasured and calls no pilot operation/,
  );
  assert.match(
    preflight,
    /`none`, `suspended`, and `review` select `not-evaluated \+ quality` and reserve nothing/,
  );
  assert.match(
    preflight,
    /An ambiguous or failed inventory is an unmeasured run and calls no mutating operation/,
  );

  const reservation = section(fragment, '### Reservation', '### Packet timing');
  const blocks = jsonBlocks(reservation);
  assert.equal(blocks.length, 2);
  // The documented wire example is exactly the model's mapping, whose wires the helper replay sends.
  assert.deepEqual(blocks[0], wireOf('excluded(unclear-ownership)', 'quality'));
  assert.deepEqual(Object.keys(blocks[1]).sort(), [
    'configState',
    'generationId',
    'harnessFamily',
    'installKind',
    'packets',
    'repositoryIdentity',
    'runtimeStateRoot',
    'workflow',
  ]);
  assert.equal(blocks[1].configState, 'enabled');
  assert.equal(blocks[1].installKind, '<native|portable>');
  // The placeholder names exactly the adopting workflows, the helper's closed vocabulary.
  assert.equal(blocks[1].workflow, `<${ADOPTING_WORKFLOWS.join('|')}>`);
  assert.deepEqual(PILOT_MEASUREMENT_PROTOCOL.enums.workflows, ADOPTING_WORKFLOWS);
  assert.match(flat(reservation), /`workflow` names the adopting workflow/);
  assert.match(flat(reservation), /`firstReason` is `null` exactly for `eligible`/);
  assert.match(flat(reservation), /`not-evaluated` is never sent/);
  assert.match(flat(reservation), /Classify every initial packet completely before `start`/);
  assert.match(
    flat(reservation),
    /Never re-send `start` other than after `LOCKED` or the `PROFILE_UNAVAILABLE` below/,
  );
  // Since protocol 1.3.0 records overlap: another open reservation never blocks `start`.
  assert.match(
    flat(reservation),
    /Another open record or observation never blocks `start`; the helper only marks the overlap/,
  );
  assert.match(
    flat(reservation),
    /Any other failure creates no usable record: the run becomes an unmeasured run, the classification is discarded/,
  );
  assert.match(
    flat(reservation),
    /The inventory-proven persisted state stays known and remains the incident target/,
  );

  const timing = section(fragment, '### Packet timing', '### Finalization');
  assert.deepEqual(Object.keys(JSON.parse(timing.match(/```json\n([\s\S]*?)```/)[1])).sort(), [
    'generationId',
    'packetCapability',
    'packetId',
    'repositoryIdentity',
    'runId',
    'runtimeStateRoot',
    'workflowCapability',
  ]);
  ordered(flat(timing), 'Call `start-packet` immediately before', 'Call `finish-packet` once');
  assert.match(
    flat(timing),
    /\*\*Start before spawn\.\*\* Call `start-packet` immediately before a packet's first implementation spawn, after its packet snapshot, and never spawn that packet before it succeeded\. The helper reads a missing receipt as proof that the packet never started/,
  );
  assert.match(
    flat(timing),
    /Never finish or restart the timer between the Fast attempt and that continuation/,
  );
  assert.match(flat(timing), /Missing or incompatible data stays unavailable, never zero/);
  assert.match(
    flat(timing),
    /A packet that never spawned gets no timing operation; the helper records it as `not-started` and excludes it from every packet metric\. A packet whose initial phase is still open at that exit is not finished; the helper records it as `started` with an unavailable duration/,
  );
  assert.match(flat(timing), /finalizes as `aborted` or `failed`, never `completed`/);
  // A re-sent start precedes the spawn, so the helper rechecks admission before acknowledging Fast.
  assert.match(
    flat(timing),
    /A re-sent `start-packet` of a `fast` packet checks admission again, since nothing has spawned yet: `ADMISSION_CHANGED` or `PROFILE_UNAVAILABLE` then wrote nothing and takes the same single `"fallback": "admission-changed"` re-send and Quality spawn as under "Start before spawn"/,
  );
  assert.doesNotMatch(timing, /Known bias|near-zero/, 'the never-spawned bias is resolved');

  const finalization = section(fragment, '### Finalization', '### Incidents and pilot control');
  const payload = JSON.parse(finalization.match(/```json\n([\s\S]*?)```/)[1]);
  assert.deepEqual(Object.keys(payload).sort(), [
    'completionStatus',
    'detailOptIn',
    'generationId',
    'packets',
    'qualityCorrectionRounds',
    'repositoryIdentity',
    'review',
    'runId',
    'runtimeStateRoot',
    'trace',
    'validation',
    'workflowCapability',
  ]);
  assert.deepEqual(Object.keys(payload.packets[0]).sort(), [
    'costProxy',
    'escalated',
    'fallback',
    'packetCapability',
    'packetId',
    'tierEscalation',
  ]);
  assert.equal(payload.packets[0].costProxy, null);
  assert.equal(payload.packets[0].tierEscalation, 'none');
  assert.equal(payload.detailOptIn, payload.trace !== null);
  const rules = flat(finalization);
  assert.match(
    rules,
    /`escalated` is `true` exactly for a fallback other than `none` and `admission-changed`/,
  );
  // The tier-escalation marker is a closed enum beside `escalated`, and its reasons stay out of
  // pilot state.
  assert.match(
    rules,
    /`tierEscalation` is `deep` exactly when any implementer spawn of the packet, initial or correction, ran on `deep` after a `model-tiers` escalation, otherwise `none`, independent of `escalated`/,
  );
  assert.match(rules, /Its reasons stay in the run summary, never in a pilot payload/);
  assert.match(rules, /Never invent a cost source/);
  // The closed finalize values, as the helper validates them.
  assert.match(
    rules,
    /`value` is a canonical unsigned decimal string \(`0` or no leading zero, at most 39 digits\)/,
  );
  assert.equal(PILOT_MEASUREMENT_PROTOCOL.limits.maxCostValueDigits, 39);
  assert.match(
    rules,
    /`passed` needs `requiredCount > 0` and `satisfiedCount >= requiredCount`; `failed` needs `requiredCount > 0` and `satisfiedCount < requiredCount`; `not-required` needs `requiredCount` and `satisfiedCount` of `0`; `unavailable`, for a validation never reached, needs `satisfiedCount` of `0`/,
  );
  assert.match(rules, /with neither `requiredCount` nor `satisfiedCount` above `totalCount`/);
  assert.match(
    rules,
    /`review\.status` is `completed` with the aggregated severity counts, `not-run` when no reviewer started, or `unavailable` when not reached\. A status other than `completed` sends all three severity counts as `0`/,
  );
  const statuses = (name) => [...rules.matchAll(new RegExp(`\`(${name})\``, 'g'))];
  for (const value of PILOT_MEASUREMENT_PROTOCOL.enums.validationStatuses) {
    assert.ok(statuses(value).length > 0, `validation status ${value} is documented`);
  }
  for (const value of PILOT_MEASUREMENT_PROTOCOL.enums.reviewStatuses) {
    assert.ok(statuses(value).length > 0, `review status ${value} is documented`);
  }
  assert.match(
    rules,
    /a missing outcome maps to `failed`, and `abandoned` is reserved to reconciliation/,
  );
  assert.match(rules, /only with the user's explicit detailed-trace consent in the current run/);
  assert.match(rules, /Diffs, escalation detail, and handoff prose never enter it/);
  assert.match(rules, /A lost response may be re-sent once with the identical payload/);
  assert.match(
    rules,
    /Every other failure, `LOCKED` after its longer retry included, is a finalization failure/,
  );
});

// Invariant: an incident is recorded by its helper category alone, the workflow never names a
// control outcome or suspends, and a failed finalize can be reconciled only in the same run, by
// explicit confirmation.
test('incidents are recorded by category and a failed finalize offers one same-run reconciliation', () => {
  const incidents = section(
    fragment,
    '### Incidents and pilot control',
    '### Finalization failure',
  );
  const text = flat(incidents);
  const marker = 'naming only its `category`:';
  const categories = section(text, marker, '. Never name').slice(marker.length);
  assert.deepEqual(
    [...categories.matchAll(/`([a-z-]+)`/g)].map(([, category]) => category),
    INCIDENT_CATEGORIES,
    'the fragment lists exactly the helper incident categories',
  );
  assert.match(text, /Never name a `critical-\*` outcome and never call `suspend`/);
  assert.doesNotMatch(fragment, /`critical-[a-z-]+-incident`/, 'no local category-to-outcome map');
  assert.equal(fragment.match(/`suspend`/g).length, 1, 'suspend is named only to forbid it');
  assert.match(text, /never reverts potentially user- or sibling-owned work automatically/);
  assert.match(text, /holds the current `runId` when a record exists and is empty otherwise/);
  assert.match(
    text,
    /Only an inventory-proven `baseline`, `active`, or `suspended` generation is the incident target, also in an unmeasured run after a failed activation or `start`/,
  );
  assert.match(
    text,
    /`LOCKED` follows the retry policy; once exhausted, or after any other failure, report only a stable value-free alert, claim no persisted suspension/,
  );
  assert.match(
    text,
    /a scope incident may set both the `scope-incident` fallback and the `scope` category/,
  );
  // Any incident stops Fast for every packet not yet spawned, and the forfeited reservation is
  // charged to Fast rather than credited as a Fast success.
  assert.match(
    text,
    /After any critical incident in the run, persisted or not, no packet that has not yet spawned makes a Fast attempt: it runs Quality from its first spawn/,
  );
  assert.match(
    text,
    /a packet reserved as `fast` that ran Quality this way sends `scope-incident` with `escalated: true`/,
  );
  // An unpersisted incident is retried only on confirmation, and otherwise names the confirmed
  // recovery path instead of claiming that a later run stays fail-closed.
  const incidentAsks = [...incidents.matchAll(/```ask\n([\s\S]*?)```/g)];
  assert.equal(incidentAsks.length, 1, 'an unpersisted incident offers exactly one ask');
  assert.match(incidentAsks[0][1], /- label: Retry\n/);
  assert.match(incidentAsks[0][1], /- label: Leave\n/);
  assert.match(
    text,
    /A declined, unanswered, non-interactive, or failed retry leaves no suspension\. The completion report then states that no durable state keeps a later measured run off Fast, and that the confirmed recovery path is `\{\{SKILL:setup\}\}` block 10 `Disable`, from Guided or a Targeted request/,
  );
  assert.doesNotMatch(text, /keep later preflights fail-closed/);
  assert.match(
    text,
    /report a suspension or incomplete evidence only when `controlStatePersisted` is `true`/,
  );
  assert.match(text, /never start a worker, and never change a successful product diff/);

  const failure = section(fragment, '### Finalization failure');
  const failureText = flat(failure);
  assert.match(
    failureText,
    /A failed `finalize`, or a record left unfinalizable, keeps every product change and never becomes an implementation fallback/,
  );
  assert.match(
    failureText,
    /The workflow suspends nothing for it: on a genuine mid-write fault the helper itself persists `finalization-failed` and reports it in the envelope, while a rejected request, lock contention, or a location or version fault leaves the pilot state unchanged/,
  );
  const asks = [...failure.matchAll(/```ask\n([\s\S]*?)```/g)];
  assert.equal(asks.length, 1, 'reconciliation is offered by exactly one ask');
  assert.doesNotMatch(asks[0][1], /type: scored/, 'an irreversible choice stays unscored');
  ordered(
    failureText,
    'On **Reconcile**, read a fresh `inventory`',
    '`reconcile-record`',
    '`confirmation: true`',
  );
  assert.match(
    failureText,
    /The helper acts on the record's state\. For a reservation still open, it writes the record as `abandoned` with every packet's `attempt` `unknown`, which never counts as a success/,
  );
  assert.match(
    failureText,
    /When `finalize` faulted after persisting the record, for example while removing a timing receipt, the helper only drains the remaining receipts and returns the stored `completionStatus`\. Report the status the helper returns\./,
  );
  assert.match(
    failureText,
    /A declined, unanswered, non-interactive, or failed reconciliation leaves the incomplete record in place/,
  );
  // Receipts left behind a persisted terminal record fail every later start, not only Fast.
  assert.match(
    failureText,
    /closes Fast admission for later runs or, when only timing receipts remain behind a persisted terminal record, makes every later `start` and `start-gate-observation` fail `INCOMPLETE_EVIDENCE`/,
  );
  // Only the owning run can reconcile; purge needs a complete aggregate. Cleanup abandons a
  // still-open reservation, but receipts left behind a terminal record clear only by discarding
  // the generation.
  assert.match(
    failureText,
    /no later run can reconcile it: only `begin-review` followed by `discard-generation` with the pilot disabled clears it, losing the generation/,
  );
  assert.doesNotMatch(failureText, /`purge` clears it/);
  assert.match(failureText, /a reviewed generation never resumes/);
  // A later run observes only a suspension the helper persisted; an unpersisted incident leaves
  // nothing durable, so the fragment names setup's `Disable` instead of promising a suspension.
  const fragmentText = flat(fragment);
  assert.doesNotMatch(
    fragmentText,
    /Every later run observes a suspension/,
    'no unconditional promise that every later run observes a suspension',
  );
  assert.match(
    failureText,
    /Only a suspension the helper persisted, from a successful `record-incident` or an envelope with `controlStatePersisted: true`, keeps later runs off Fast: each later run observes that persisted suspension until an explicit confirmed setup `resume`/,
  );
  assert.match(
    failureText,
    /An incident that could not be persisted leaves no durable state, so nothing keeps a later measured run off Fast; the only confirmed recovery is `\{\{SKILL:setup\}\}` block 10 `Disable`, from Guided or a Targeted request, and Fast returns only through a confirmed `Enable` there\./,
  );
});

// --- Refactor workflow text -----------------------------------------------------------------

const refactorPhase2 = section(refactor, '### Phase 2: Baseline', '### Phase 3: Refactoring');
const refactorPhase3 = section(refactor, '### Phase 3: Refactoring', '### Phase 3.5');
const refactorPhase6 = section(refactor, '### Phase 6: Before/after comparison', '```include');

// Invariant: refactor selects profiles only after the complete Phase 2 baseline, reuses build's
// per-packet state and Fast→Quality transition by pointer instead of a second copy, and maps
// unknown baseline evidence to the existing `unknown-evidence` gate row.
test('refactor reuses the build Phase 2 integration after its Phase 2 baseline', () => {
  const phase2 = flat(refactorPhase2);
  ordered(
    phase2,
    'Document the baseline for the later comparison.',
    'A required check that cannot be established is a controlled stop before Phase 3: report it, reserve no pilot record, and move an owned worktree to `aborted`',
    'A reproducible pre-existing failure of one blocks nothing while its exact result stays comparable',
    'unavailable optional evidence is recorded as unavailable',
    'capture the diff baseline',
  );
  ordered(
    refactorPhase3,
    '```lazy-include\nexecution-profiles\n',
    '```lazy-include\npilot-measurement-workflow\n',
    '**Profile seam.**',
    '\n1. Start the appropriate implementer skill',
    '\n2. Assignment',
    '\n3. A required behavior',
  );
  const seam = flat(section(refactorPhase3, '**Profile seam.**', '\n1. Start'));
  for (const clause of [
    'Once Phase 2 is complete, every initial packet follows "Initial implementation phase" of the loaded `execution-profiles` fragment: its per-packet state, preflight, delegation, requirements check, and Fast→Quality transition, with `refactor` as the record\'s `workflow`',
    'the exact invariance expectation, approved paths, dependencies, and comparison commands',
    'Unavailable optional evidence or a reproducible pre-existing failure fails the `unknown-evidence` row',
    'A Fast→Quality handoff adds the baseline evidence',
    '`fastAttemptConsumed` survives every later Phase 3 entry, and eligibility is never evaluated again',
  ]) {
    assert.ok(seam.includes(clause), `the refactor profile seam is missing: ${clause}`);
  }
  assert.ok(contract.gate.some(({ decision }) => decision === 'unknown-evidence'));
  // Both seams name the one section that owns the contract, and it exists exactly once there.
  assert.equal(policySource.split('\n## Initial implementation phase\n').length - 1, 1);
  // The moved contract has exactly one owner: neither tool keeps a copy of it.
  for (const owned of [
    '**Per-packet state.**',
    'Each of the eight post-attempt fallbacks',
    'packet-to-path ownership map',
    '`Fast consumed; no second Fast attempt`',
    'One keyword-less resume is the same delegation',
    'CLAUDE_CODE_SUBAGENT_MODEL_FORCE',
  ]) {
    assert.ok(!refactor.includes(owned), `refactor must not copy: ${owned}`);
    assert.ok(!build.includes(owned), `build must not copy: ${owned}`);
  }
  const step1 = flat(section(refactorPhase3, '\n1. Start', '\n2. Assignment'));
  assert.match(
    step1,
    /The Quality selector is the default; the Fast reference serves only the first attempted spawn of a packet whose envelope selects `fast`, and `fastAttemptConsumed` is set immediately before that call/,
  );
  assert.match(
    flat(section(refactorPhase3, '\n2. Assignment', '\n3. ')),
    /repeated with the Phase 2 baseline evidence in every implementer handoff of Phases 3, 4 and 6, incorporation and regression correction included: - change only structure - no new behavior - no new features - no unplanned bug fixes/,
  );
});

// Invariant: a workflow loads shared fragments only; it never reads another tool's file at run
// time, so the reuse between build and refactor goes through the shared policy.
test('neither adopting workflow reads another tool file', () => {
  for (const [name, text] of [
    ['build', build],
    ['refactor', refactor],
    ['fix', fix],
  ]) {
    assert.doesNotMatch(text, /tools\/[a-z-]+\.md/, `${name} must not name a tool file`);
  }
});

// Invariant: a required behavior change is never authorized by Quality; it stops for replanning,
// finalizes a reserved record per the pilot-record mapping, and is captured only on the user's
// answer.
test('refactor stops for replanning on a required behavior change', () => {
  const stop = flat(section(refactorPhase3, '\n3. A required behavior'));
  for (const clause of [
    'lies outside the refactoring, and Quality does not authorize it',
    'stop for replanning as a controlled stop',
    'finalize a reserved pilot record per "Pilot record"',
    'ask whether to capture it as a future-work issue, or as a new plan without an issue tracker',
    'declining creates no artifact',
  ]) {
    assert.ok(stop.includes(clause), `the replanning stop is missing: ${clause}`);
  }
});

// Invariant: no refactor seam after the initial Phase 3 attempt can reach a Fast worker; Phase 4
// incorporation and every Phase 6 regression pass name the routed Quality implementer.
test('every refactor pass after the initial Phase 3 attempt is Quality-only', () => {
  assert.match(
    flat(section(refactor, '### Phase 4: Review', '### Phase 5')),
    /exactly one automatic incorporation pass for new current-scope items through the routed Quality implementer/,
  );
  const regression = flat(section(refactorPhase6, '3. If regressions are found:', '4. If no'));
  assert.match(
    regression,
    /each Phase 3 pass of this loop is one correction pass through the routed Quality implementer from the retained diff and the observed regression delta, inside the approved scope/,
  );
  assert.match(
    flat(section(refactor, '\n## Rules')),
    /every implementation pass after a packet's initial Phase 3 attempt – Phase 4 incorporation, Phase 6 regression correction, retry – is Quality-only through the routed Quality implementer/,
  );
  // Only Phase 3 carries profile tokens or asks for a Fast spawn, worker, or model.
  const outsidePhase3 = refactor.replace(refactorPhase3, '');
  assert.doesNotMatch(outsidePhase3, /\{\{AGENT_PROFILE:/, 'profile tokens stay in Phase 3');
  assert.doesNotMatch(
    outsidePhase3,
    /\b(?:spawn|request|route|delegate)\b[^\n]{0,120}\bfast\b|\bfast\s+(?:profile|worker|model)\b/i,
    'no later seam requests Fast',
  );
  for (const operation of ['begin-baseline', 'activate', 'resume']) {
    assert.doesNotMatch(
      refactor,
      new RegExp(`\`${operation}\``),
      `refactor must not name ${operation}`,
    );
  }
});

// Invariant: Phase 5 alone supplies the record's validation counts, which Phase 6 compares with the
// Phase 2 baseline, so Phase 5 must repeat exactly the checks Phase 2 ran: the same delegated
// workers, no implementer or profile that could write code, and no new tests in either phase.
test('refactor Phase 5 repeats the Phase 2 checks without writing code or tests', () => {
  const refactorPhase5 = section(refactor, '### Phase 5: Post-validation', '### Phase 6');
  const workers = (text) => [...text.matchAll(/\{\{AGENT:([a-z-]+)\}\}/g)].map(([, w]) => w).sort();
  assert.deepEqual(workers(refactorPhase5), workers(refactorPhase2), 'Phase 5 repeats Phase 2');
  for (const [name, text] of [
    ['Phase 2', refactorPhase2],
    ['Phase 5', refactorPhase5],
  ]) {
    assert.ok(workers(text).includes('test-writer'), `${name} runs the existing tests`);
    assert.ok(
      workers(text).every((worker) => !worker.endsWith('-implementer')),
      `${name} must not start an implementer`,
    );
    assert.doesNotMatch(text, /AGENT_PROFILE/, `${name} must not select a profile`);
    const testWriter = flat(section(text, '`{{AGENT:test-writer}}`', '\n\n'));
    assert.match(testWriter, /\b(?:no|not)\b[^.]*\bnew tests\b/, `${name} writes no new tests`);
  }
});

// Invariant: Phase 6 finalizes a reserved record once on every terminal exit, with the phase
// ownership of the record fields, and independently of the external review state.
test('refactor finalizes its pilot record on every exit with phase-owned fields', () => {
  const record = flat(section(refactorPhase6, '**Pilot record.**', '\n1. Compare'));
  for (const clause of [
    'A pilot record reserved in Phase 3 is finalized exactly once on every terminal exit – success, the replanning stop, an abort, an exhausted regression loop, an unrepeatable required check, an incident that ends the run, or a missing outcome – per the loaded `pilot-measurement-workflow` fragment',
    'independently of the external review state below',
    'Its `validation` comes from the last Phase 5 run alone',
    'Phase 2 only proves the comparator available',
    'an unchanged pre-existing failure stays `failed`',
    'a required check Phase 5 could not repeat counts as unsatisfied',
    '`review` comes from the latest Phase 4 run',
    "`completionStatus` is `completed` only after this phase's comparison proves no regression",
    'An incident the run survives leaves the status to the comparison',
  ]) {
    assert.ok(record.includes(clause), `the pilot record paragraph is missing: ${clause}`);
  }
  // The stop-to-status mapping the reference model applies is the one the paragraph states: each
  // stop phrase sits in the clause of its status, parsed from the prose rather than restated.
  const clauseOf = (status) => {
    const start = record.indexOf(`\`${status}\` after `);
    assert.notEqual(start, -1, `the paragraph maps no stop to ${status}`);
    const end = record.slice(start + 1).search(/`(?:completed|aborted|failed)` after |\. /);
    return record.slice(start, end === -1 ? undefined : start + 1 + end);
  };
  for (const [stop, phrase] of Object.entries(REFACTOR_STOP_PHRASES)) {
    assert.ok(
      clauseOf(REFACTOR_STOPS[stop]).includes(phrase),
      `${stop} must map to ${REFACTOR_STOPS[stop]}`,
    );
  }
  assert.deepEqual(Object.keys(REFACTOR_STOP_PHRASES).sort(), Object.keys(REFACTOR_STOPS).sort());
  assert.ok(clauseOf('failed').includes('a required check Phase 5 could not repeat'));
  assert.ok(clauseOf('failed').includes('an exhausted regression loop'));
  // The mapping lives in the paragraph alone; no other refactor text maps the record status.
  assert.doesNotMatch(
    refactor.replace(section(refactorPhase6, '**Pilot record.**', '\n1. Compare'), ''),
    /`completionStatus`/,
  );
  assert.match(
    flat(section(refactorPhase6, '1. Compare', '2. If a required check')),
    /an exactly unchanged pre-existing failure is no regression but is reported as unsuccessful, never as success/,
  );
  // An unrepeatable required check is its own blocking branch, never a regression loop.
  const unrepeatable = flat(section(refactorPhase6, '2. If a required check', '3. If regressions'));
  for (const clause of [
    'If a required check Phase 5 could not repeat, completion is blocked',
    'report it',
    'finalize no external review state',
    'finalize a reserved pilot record per "Pilot record"',
    'move an owned worktree to `failed` as a validation error, and stop',
  ]) {
    assert.ok(unrepeatable.includes(clause), `the unrepeatable-check branch is missing: ${clause}`);
  }
  ordered(
    section(refactorPhase6, '4. If no regressions:'),
    'finalize external review state',
    'delete the wisdom file',
    'perform the handback',
    'Run the worktree-record exit self-check.',
    'finalize a reserved pilot record per "Pilot record" above',
    'summarize what was refactored',
  );
});

const fixPhase3 = section(fix, '### Phase 3: Fix', '### Phase 3.5');
const fixPhase4 = section(fix, '### Phase 4: Verification', '### Phase 5');
const fixPhase5 = section(fix, '### Phase 5: Completion', '```include');

// Invariant: fix selects profiles only once its failing test is confirmed, so a return to Phase 2
// reserves nothing; it reuses the shared per-packet state and Fast→Quality transition by pointer,
// and keeps the failing-test paths out of every Fast packet's writes.
test('fix adopts the shared initial implementation phase after its failing-test step', () => {
  ordered(
    flat(fixPhase3),
    'capture the diff baseline',
    ' 1. If Phase 2 specified a failing test',
    'start no implementer and return to Phase 2',
    '```lazy-include execution-profiles ',
    '```lazy-include pilot-measurement-workflow ',
    '**Profile seam.**',
    ' 2. Start every implementer',
    ' 3. Give a precise assignment',
  );
  const seam = flat(section(fixPhase3, '**Profile seam.**', '\n2. Start'));
  for (const clause of [
    'Once steps 0 and 1 are complete, every initial packet follows "Initial implementation phase" of the loaded `execution-profiles` fragment: its per-packet state, preflight, delegation, requirements check, and Fast→Quality transition, with `fix` as the record\'s `workflow`',
    'Bind each packet to the approved diagnosis, root cause, fix scope, Phase 2 reproduction, and step 1 test result',
    'The step 1 failing-test paths are write exclusions of a Fast packet, named in its handoff and in a Fast→Quality handoff, and its packet snapshot also covers them',
    'A packet whose required write paths overlap a failing-test path fails gate row 9 `unclear-ownership`, so it never selects Fast',
    'After a Fast attempt returns, the orchestrator compares those paths with the pre-spawn packet snapshot; any change is the `scope-incident` fallback, even when another post-attempt fallback also ended that attempt: fix gives `scope-incident` precedence over any other post-attempt fallback',
    'It is a scope fallback only and sends no `record-incident`, whose `scope` category is for genuine critical incidents',
    'The Quality continuation first restores their step 1 version, the one write the exclusion permits it',
    "The orchestrator captures their step 1 content with the pre-spawn snapshot and adds it to the Fast→Quality handoff as fix's own addition, since a new untracked test has no diff in the snapshot summary",
    '`fastAttemptConsumed` survives every later entry, and eligibility is never evaluated again',
  ]) {
    assert.ok(seam.includes(clause), `the fix profile seam is missing: ${clause}`);
  }
  // The exclusion is enforced only through existing policy names: gate row 9 keeps an overlapping
  // packet off Fast, and a changed failing test is the post-attempt `scope-incident` fallback, which
  // consumes the only Fast attempt; the seam invents no gate decision or fallback of its own.
  const rowNine = contract.gate.find(({ priority }) => String(priority) === '9');
  assert.equal(rowNine?.decision, 'unclear-ownership');
  const scopeIncident = contract.decisionMappings.find(
    ({ fallback }) => fallback === 'scope-incident',
  );
  assert.equal(scopeIncident?.fastAttemptConsumed, 'true');
  assert.equal(scopeIncident?.selectedProfile, 'quality');
  const seamFallbacks = [...seam.matchAll(/`([a-z-]+)` fallback/g)].map(([, name]) => name);
  assert.deepEqual(seamFallbacks, ['scope-incident']);
  for (const owned of [
    '**Per-packet state.**',
    'Each of the eight post-attempt fallbacks',
    'packet-to-path ownership map',
    '`Fast consumed; no second Fast attempt`',
    'One keyword-less resume is the same delegation',
    'CLAUDE_CODE_SUBAGENT_MODEL_FORCE',
  ]) {
    assert.ok(!fix.includes(owned), `fix must not copy: ${owned}`);
  }
  assert.match(
    flat(section(fixPhase3, '\n2. Start', '\n3. Give')),
    /The Quality selector is the default; the Fast reference serves only the first attempted spawn of a packet whose envelope selects `fast`, and `fastAttemptConsumed` is set immediately before that call/,
  );
});

// Invariant: no fix seam after the initial Phase 3 attempt can reach a Fast worker; Phase 4
// incorporation and every Phase 4 correction name the routed Quality implementer.
test('every fix pass after the initial Phase 3 attempt is Quality-only', () => {
  assert.match(
    flat(fixPhase4),
    /make one automatic incorporation pass for new current-scope items through the routed Quality implementer/,
  );
  assert.match(
    flat(fixPhase4.slice(fixPhase4.indexOf('4. Fix verification errors'))),
    /Fix verification errors through the routed Quality implementer within the correction round bound.* Re-enter Phase 4 at step 1 after correction/,
  );
  assert.match(
    flat(section(fix, '\n## Rules')),
    /every implementation pass after a packet's initial Phase 3 attempt – Phase 4 incorporation and correction, retry – is Quality-only through the routed Quality implementer/,
  );
  const outsidePhase3 = fix.replace(fixPhase3, '');
  assert.doesNotMatch(outsidePhase3, /\{\{AGENT_PROFILE:/, 'profile tokens stay in Phase 3');
  assert.doesNotMatch(
    outsidePhase3,
    /\b(?:spawn|request|route|delegate)\b[^\n]{0,120}\bfast\b|\bfast\s+(?:profile|worker|model)\b/i,
    'no later seam requests Fast',
  );
  for (const operation of ['begin-baseline', 'activate', 'resume']) {
    assert.doesNotMatch(fix, new RegExp(`\`${operation}\``), `fix must not name ${operation}`);
  }
});

// Invariant: only a packet whose Fast attempt started a child adds the routed deep reviewer, as
// the last item of Phase 4 step 2 after the full-pass reviewer of fix/verification, and a
// reserved record is finalized once on every exit, after the exit self-check and before the
// summary, with the record fields its phases own.
test('fix reviews a Fast packet at deep and finalizes its pilot record on every exit', () => {
  const review = flat(
    section(
      fixPhase4,
      '   - for every packet whose Fast attempt started a child',
      '```lazy-include',
    ),
  );
  ordered(
    fixPhase4,
    '<!-- spawn-site:fix/verification -->',
    '   - after the incorporation pass',
    '   - for every packet whose Fast attempt started a child',
    '<!-- spawn-site:fix/routed-review -->',
    '```lazy-include',
  );
  for (const clause of [
    'also after its Fast→Quality transition',
    'the reviewer the canonical routing contract selects for its bucket',
    "a read-only review of that packet's paths, reporting all severities",
    'a Quality packet adds no reviewer',
    '<!-- spawn-site:fix/routed-review -->',
  ]) {
    assert.ok(review.includes(clause), `the Fast-packet review is missing: ${clause}`);
  }
  const record = flat(section(fixPhase5, '**Pilot record.**', '\n1. If admitted'));
  for (const clause of [
    'A pilot record reserved in Phase 3 is finalized exactly once on every terminal exit – success, a controlled stop, an abort, an exhausted correction loop, an incident that ends the run, or a missing outcome – per the loaded `pilot-measurement-workflow` fragment',
    'Its `validation` comes from the last Phase 4 run',
    "`review` from that run's reviewers",
    '`completionStatus` is `completed` only after the completion condition holds',
    '`aborted` after a controlled stop or a user abort',
    '`failed` after an incident that ends the run, a missing outcome, or an exhausted correction loop',
  ]) {
    assert.ok(record.includes(clause), `the fix pilot record paragraph is missing: ${clause}`);
  }
  assert.doesNotMatch(
    fix.replace(section(fixPhase5, '**Pilot record.**', '\n1. If admitted'), ''),
    /`completionStatus`/,
    'the status mapping lives in the paragraph alone',
  );
  ordered(
    fixPhase5,
    'perform the handback',
    'Run the worktree-record exit self-check.',
    'Finalize a reserved pilot record per "Pilot record" above.',
    'Summarize:',
  );
});

// Invariant: the token rule the fragment states is the rule the shipped helper enforces for every
// token slot of `finalize`: `costProxy.kind` and `unit`, and the trace's `role`, `id`, and
// `category`. Each sample carries the verdict the stated rule gives it.
test('the fragment token rule matches the helper for every token slot', async () => {
  const rule = flat(section(fragment, '### Finalization', '### Incidents and pilot control'));
  assert.match(
    rule,
    /A token is lowercase `\[a-z0-9\._-\]`, starts and ends alphanumeric, has at most 128 characters, and holds no credential-like material\. The rule covers `costProxy\.kind` and `unit` and the trace's `role`, `id`, and `category`/,
  );
  assert.equal(PILOT_MEASUREMENT_PROTOCOL.limits.maxTokenBytes, 128);
  const samples = [
    ['usd', true],
    ['7', true],
    ['input.tokens_v2-total', true],
    ['a'.repeat(128), true],
    ['USD', false],
    ['Usd', false],
    ['-usd', false],
    ['usd.', false],
    ['us d', false],
    ['a'.repeat(129), false],
    ['api-key', false],
    ['', false],
  ];
  const accepted = samples.filter(([, ok]) => ok).map(([value]) => value);
  const rejected = samples.filter(([, ok]) => !ok).map(([value]) => value);

  const rt = await cloneTemplate('baseline');
  const scoped = { ...rt.common, generationId: rt.generationId };
  const reservation = (
    await rt.call('start', {
      ...scoped,
      configState: 'enabled',
      workflow: 'build',
      installKind: 'native',
      harnessFamily: 'claude',
      packets: accepted.map(() => quality(true)),
    })
  ).result;
  for (const packet of reservation.packets) {
    const identity = {
      ...scoped,
      runId: reservation.runId,
      workflowCapability: reservation.workflowCapability,
      packetId: packet.packetId,
      packetCapability: packet.packetCapability,
    };
    await rt.call('start-packet', identity);
    rt.advance(10);
    await rt.call('finish-packet', { ...identity, modelCompliance: 'not-applicable' });
  }
  const trace = (value) => ({
    roles: [{ role: value, profile: 'quality' }],
    requirements: [{ id: value, status: 'completed' }],
    checks: [{ id: value, outcome: 'passed', durationMs: 5 }],
    findings: [
      { id: value, severity: 'note', status: 'resolved', category: value, path: 'a.mjs', line: 1 },
    ],
  });
  const finalize = (costProxies, detail) => ({
    ...scoped,
    runId: reservation.runId,
    workflowCapability: reservation.workflowCapability,
    packets: reservation.packets.map(({ packetId, packetCapability }, index) => ({
      packetId,
      packetCapability,
      fallback: 'none',
      escalated: false,
      tierEscalation: 'none',
      costProxy: costProxies[index],
    })),
    validation: { status: 'passed', requiredCount: 1, totalCount: 1, satisfiedCount: 1 },
    review: { status: 'completed', severityCounts: { critical: 0, important: 0, note: 0 } },
    completionStatus: 'completed',
    qualityCorrectionRounds: 0,
    detailOptIn: true,
    trace: detail,
  });
  const valid = { kind: 'usd', unit: 'usd', value: '1' };
  const costs = (proxy) => accepted.map(() => proxy);
  for (const value of rejected) {
    for (const [slot, input] of [
      ['costProxy.kind', finalize(costs({ ...valid, kind: value }), trace('usd'))],
      ['costProxy.unit', finalize(costs({ ...valid, unit: value }), trace('usd'))],
    ]) {
      await expectFailure(rt.call('finalize', input), 'INVALID_PAYLOAD', `${slot}: ${value}`);
    }
    for (const [slot, [list, field]] of Object.entries({
      'trace role': ['roles', 'role'],
      'trace requirement id': ['requirements', 'id'],
      'trace check id': ['checks', 'id'],
      'trace finding id': ['findings', 'id'],
      'trace finding category': ['findings', 'category'],
    })) {
      const detail = trace('usd');
      detail[list][0][field] = value;
      await expectFailure(
        rt.call('finalize', finalize(costs(valid), detail)),
        'INVALID_PAYLOAD',
        `${slot}: ${value}`,
      );
    }
  }
  const detail = {
    roles: accepted.map((value) => ({ role: value, profile: 'quality' })),
    requirements: accepted.map((value) => ({ id: value, status: 'completed' })),
    checks: accepted.map((value) => ({ id: value, outcome: 'passed', durationMs: 5 })),
    findings: accepted.map((value, index) => ({
      id: value,
      severity: 'note',
      status: 'resolved',
      category: value,
      path: 'a.mjs',
      line: index + 1,
    })),
  };
  const proxies = accepted.map((value) => ({ kind: value, unit: value, value: '0' }));
  const { result } = await rt.call('finalize', finalize(proxies, detail));
  assert.equal(result.status, 'finalized');
});
