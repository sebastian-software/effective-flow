import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { test } from 'node:test';

import {
  PILOT_MEASUREMENT_OPERATIONS,
  canonicalDigest,
  errorEnvelope,
  executeOperation,
} from '../src/scripts/pilot-measurement-core.mjs';
import {
  PILOT_MEASUREMENT_POLICY_PROJECTION,
  PILOT_MEASUREMENT_PROTOCOL,
  PILOT_MEASUREMENT_PROTOCOL_DIGEST,
  PILOT_MEASUREMENT_PROTOCOL_VERSION,
  PILOT_MEASUREMENT_QUALITY_MAPPING_IDENTITY,
  canonicalizeJson,
} from '../src/scripts/pilot-measurement-protocol.mjs';
import { SKIP_UNLESS_WRITE_DENIED } from './support/permission-probe.mjs';
import {
  qualificationRecord,
  storeNativeObservation,
  storeNativeRun,
  writeQualification,
  writeQualifiedCodex,
} from './support/pilot-records.mjs';

// Adoption-readiness contract of the pilot measurement helper: automatic activation, incident
// recording, transition-marker recovery, failure classification, packet attempts, and the metric
// inclusion rules. The fixture helpers mirror test/pilot-measurement.test.mjs.

const DAY_MS = 86_400_000;
const PROTOCOL_1_0_DIGEST =
  'sha256:4b3ed3440cf1641086497a281b3def740c8893405d72f05b638c69bf5902f5e4';
// The digest every release from 1.66.0 through 1.67.1 persisted generations under.
const PROTOCOL_1_1_DIGEST =
  'sha256:18ff022103e4ff0f5d5aebb492f58e738fdabbbfe367f6594b8dad2c80f15e3d';
// The digest every release from 1.68.0 through 1.76.0 persisted generations under.
const PROTOCOL_1_2_DIGEST =
  'sha256:a39232140a24ffcfb95f1165cea2343e4593c32dc3594ef81a6d9295505b099c';
// The digest every release from 1.77.0 through 1.85.0 persisted generations under.
const PROTOCOL_1_3_DIGEST =
  'sha256:63833dd552183f5d3464c66f99466366915300bd810c9f6a5025a455c0028cc6';
const INCIDENTS = [
  ['safety', 'critical-safety-incident'],
  ['data-integrity', 'critical-data-integrity-incident'],
  ['authorization', 'critical-authorization-incident'],
  ['scope', 'critical-scope-incident'],
];
const SUSPENSION_REASONS = [
  ...new Set(
    PILOT_MEASUREMENT_POLICY_PROJECTION.pilotControlMappings
      .map(({ suspensionReason }) => suspensionReason)
      .filter((reason) => reason !== 'none'),
  ),
];
const NEUTRAL = ['none', false, 'none'];

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
};

function git(root, ...args) {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', env: GIT_ENV });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'effective-flow-pilot-adoption-'));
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
  const repositoryIdentity = realpathSync(join(root, '.git'));
  let random = 1;
  const clock = { wallMs: 1_800_000_000_000, monotonicNs: 10_000_000_000n, uptime: 1000 };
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
    randomBytes: (bytes) => Buffer.alloc(bytes, random++),
    nowMs: () => clock.wallMs,
    monotonicNs: () => clock.monotonicNs,
    uptimeSeconds: () => clock.uptime,
    hostname: () => 'fixture-host',
    ownerPid: 4242,
    ownerPidStartTime: 77,
    // No installed qualification unless a test provides one: portable Fast is unavailable.
    harnessQualificationPath: join(root, 'absent-fast-harness-qualification.json'),
  };
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return {
    root,
    repositoryIdentity,
    deps,
    clock,
    common: { runtimeStateRoot: root, repositoryIdentity },
  };
}

// A fixture whose harness is qualified, so its generation admits portable Fast packets.
function portableFastFixture(t) {
  const fx = fixture(t);
  fx.deps.harnessQualificationPath = writeQualifiedCodex(t);
  return fx;
}

async function beginBaseline(fx) {
  return (
    await executeOperation(
      'begin-baseline',
      {
        ...fx.common,
        configState: 'enabled',
        fastEnabled: true,
        protocolVersion: PILOT_MEASUREMENT_PROTOCOL_VERSION,
        protocolDigest: PILOT_MEASUREMENT_PROTOCOL_DIGEST,
        confirmation: true,
      },
      fx.deps,
    )
  ).result;
}

function packetReservation(selectedProfile = 'quality') {
  return {
    selectedProfile,
    wouldBeFastEligible: true,
    gate: { eligibility: 'eligible', firstReason: null },
  };
}

function generationRoot(fx, generationId) {
  return join(fx.root, '.effective-flow/model-tiering-pilot/generations', generationId);
}

function opaqueId(namespace, ordinal) {
  const bytes = Buffer.alloc(24, namespace);
  bytes.writeUInt32BE(ordinal, 20);
  return bytes.toString('base64url');
}

async function startWorkflow(fx, generationId, packets = [packetReservation()]) {
  return (
    await executeOperation(
      'start',
      {
        ...fx.common,
        generationId,
        configState: 'enabled',
        workflow: 'build',
        harnessFamily: 'codex',
        installKind: 'portable',
        packets,
      },
      fx.deps,
    )
  ).result;
}

function packetIdentity(fx, generationId, reservation, packet = reservation.packets[0]) {
  return {
    ...fx.common,
    generationId,
    runId: reservation.runId,
    packetId: packet.packetId,
    workflowCapability: reservation.workflowCapability,
    packetCapability: packet.packetCapability,
  };
}

function terminalPayload(reservation, overrides = {}, packetOverrides = []) {
  return {
    runId: reservation.runId,
    workflowCapability: reservation.workflowCapability,
    packets: reservation.packets.map((packet, index) => ({
      packetId: packet.packetId,
      packetCapability: packet.packetCapability,
      fallback: 'none',
      escalated: false,
      tierEscalation: 'none',
      costProxy: { kind: 'executor-unit', unit: 'microcredit', value: '10' },
      ...packetOverrides[index],
    })),
    validation: { status: 'passed', requiredCount: 1, totalCount: 1, satisfiedCount: 1 },
    review: {
      status: 'completed',
      severityCounts: { critical: 0, important: 0, note: 0 },
    },
    completionStatus: 'completed',
    qualityCorrectionRounds: 0,
    detailOptIn: false,
    trace: null,
    ...overrides,
  };
}

async function timePacket(
  fx,
  generationId,
  reservation,
  packet = reservation.packets[0],
  modelCompliance = 'not-applicable',
) {
  const identity = packetIdentity(fx, generationId, reservation, packet);
  await executeOperation('start-packet', identity, fx.deps);
  fx.clock.wallMs += 125;
  fx.clock.monotonicNs += 125_000_000n;
  fx.clock.uptime += 0.125;
  await executeOperation('finish-packet', { ...identity, modelCompliance }, fx.deps);
}

async function reserveAndFinish(fx, generationId, selectedProfile = 'quality') {
  const reservation = await startWorkflow(fx, generationId, [packetReservation(selectedProfile)]);
  await timePacket(
    fx,
    generationId,
    reservation,
    reservation.packets[0],
    selectedProfile === 'fast' ? 'unverified' : 'not-applicable',
  );
  return reservation;
}

async function finalizeOne(fx, generationId, overrides = {}) {
  const reservation = await reserveAndFinish(fx, generationId);
  await executeOperation(
    'finalize',
    { ...fx.common, generationId, ...terminalPayload(reservation, overrides) },
    fx.deps,
  );
  return reservation;
}

function finalizeInput(fx, generationId, reservation, overrides, packetOverrides) {
  return {
    ...fx.common,
    generationId,
    ...terminalPayload(reservation, overrides, packetOverrides),
  };
}

function activateInput(fx, generationId) {
  return {
    ...fx.common,
    generationId,
    configState: 'enabled',
    protocolVersion: PILOT_MEASUREMENT_PROTOCOL_VERSION,
    protocolDigest: PILOT_MEASUREMENT_PROTOCOL_DIGEST,
  };
}

function gateInput(fx, generationId, generationState = 'baseline') {
  return {
    ...fx.common,
    generationId,
    configState: 'enabled',
    generationState,
    mode: 'merge',
    harnessFamily: 'codex',
    installKind: 'portable',
  };
}

function finalizeGateInput(fx, generationId, reservation, overrides = {}) {
  return {
    ...fx.common,
    generationId,
    observationId: reservation.observationId,
    terminalOutcome: 'merged',
    ciRepairCorrections: 0,
    reviewerCorrections: 0,
    conflictCorrections: 0,
    checksReported: false,
    requiredCheckCount: 'unavailable',
    requiredChecksSatisfied: 'unavailable',
    ...overrides,
  };
}

async function rejection(operation, input, deps) {
  let envelope = null;
  try {
    await executeOperation(operation, input, deps);
  } catch (error) {
    envelope = errorEnvelope(operation, error);
  }
  assert.notEqual(envelope, null, `${operation} was expected to fail`);
  return envelope;
}

function control(envelope) {
  return [envelope.pilotControlOutcome, envelope.controlStatePersisted, envelope.alert];
}

function readJsonFile(target) {
  return JSON.parse(readFileSync(target, 'utf8'));
}

function readState(fx, generationId) {
  return readJsonFile(join(generationRoot(fx, generationId), 'state.json'));
}

function writeState(fx, generationId, overrides) {
  const target = join(generationRoot(fx, generationId), 'state.json');
  writeFileSync(target, `${canonicalizeJson({ ...readJsonFile(target), ...overrides })}\n`);
}

function readSuspension(fx, generationId) {
  const target = join(generationRoot(fx, generationId), 'suspension.json');
  return existsSync(target) ? readJsonFile(target) : null;
}

function markerPath(fx, generationId) {
  return join(generationRoot(fx, generationId), 'suspension-transition.json');
}

function writeMarker(fx, generationId, operation) {
  writeFileSync(
    markerPath(fx, generationId),
    `${canonicalizeJson({
      schema: 1,
      kind: 'suspension-transition',
      generationId,
      operation,
      ownerNonce: 'M'.repeat(32),
    })}\n`,
  );
}

function holdLifecycleLock(fx, generationId) {
  const target = join(generationRoot(fx, generationId), 'locks', 'lifecycle.lock');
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

// Every file below the generation with its bytes, so "persists nothing" is a byte-level claim.
function snapshot(fx, generationId) {
  const root = generationRoot(fx, generationId);
  const walk = (directory) =>
    readdirSync(directory, { withFileTypes: true })
      .sort((left, right) => left.name.localeCompare(right.name))
      .flatMap((entry) => {
        const target = join(directory, entry.name);
        return entry.isDirectory()
          ? walk(target)
          : [[relative(root, target), readFileSync(target, 'utf8')]];
      });
  return walk(root);
}

async function inventory(fx, generationId) {
  return (await executeOperation('inventory', { ...fx.common, generationId }, fx.deps)).result;
}

function storedPacket(ordinal, index, options = {}) {
  const {
    selectedProfile = 'quality',
    eligible = true,
    attempt = 'started',
    duration = 100,
    cost = '10',
    fallback = 'none',
    reason = eligible ? null : 'profile-unavailable',
    modelCompliance = selectedProfile === 'fast' &&
    fallback !== 'admission-changed' &&
    attempt !== 'not-started'
      ? attempt === 'unknown'
        ? 'unverified'
        : 'verified'
      : 'not-applicable',
  } = options;
  return {
    packetId: opaqueId(150, ordinal * 1000 + index),
    selectedProfile,
    wouldBeFastEligible: eligible,
    firstGateReason: reason,
    implementationDuration:
      duration === null
        ? { status: 'unavailable' }
        : { status: 'available', milliseconds: duration },
    fallback,
    escalated: fallback !== 'none' && fallback !== 'admission-changed',
    tierEscalation: 'none',
    costProxy:
      cost === null
        ? { status: 'unavailable' }
        : { status: 'available', kind: 'executor-unit', unit: 'microcredit', value: cost },
    attempt,
    modelCompliance,
  };
}

function storedRecord(generationId, ordinal, packets, options = {}) {
  const {
    cohort = 'baseline',
    completionStatus = 'completed',
    overlapped = false,
    installKind = 'portable',
  } = options;
  return {
    schema: 4,
    kind: 'workflow-record',
    runId: opaqueId(200, ordinal),
    workflowCapabilityHash: canonicalDigest({ capability: `adoption-${ordinal}` }),
    generationId,
    protocolDigest: PILOT_MEASUREMENT_PROTOCOL_DIGEST,
    cohort,
    configState: 'enabled',
    generationState: cohort === 'baseline' ? 'baseline' : 'active',
    workflow: 'build',
    harnessFamily: 'codex',
    installKind,
    ordinal,
    packets,
    validation: { status: 'passed', requiredCount: 1, totalCount: 1, satisfiedCount: 1 },
    review: { status: 'completed', severityCounts: { critical: 0, important: 0, note: 0 } },
    completionStatus,
    qualityCorrectionRounds: 0,
    detailTrace: false,
    overlapped,
  };
}

function writeRecords(fx, generationId, records, stateOverrides = {}) {
  for (const record of records) {
    writeFileSync(
      join(generationRoot(fx, generationId), 'records', `${record.runId}.json`),
      `${canonicalizeJson(record)}\n`,
    );
  }
  writeState(fx, generationId, {
    nextWorkflowOrdinal: Math.max(...records.map(({ ordinal }) => ordinal)) + 1,
    ...stateOverrides,
  });
}

function orphanTemporary(fx, generationId) {
  return join(
    generationRoot(fx, generationId),
    'records',
    `.tmp-start-${generationId}-${'O'.repeat(32)}-${'0'.repeat(16)}`,
  );
}

function treeBytes(root) {
  return readdirSync(root, { withFileTypes: true }).reduce((total, entry) => {
    const target = join(root, entry.name);
    return total + (entry.isDirectory() ? treeBytes(target) : statSync(target).size);
  }, 0);
}

// Invariant: protocol 1.4.0 binds the Quality-mapping identity of both tiers a Quality packet runs
// on (`deep-fast`, and `deep` after a tier escalation) into the digest, keeps the short-baseline
// minima, the fix workflow, and the 1.3.0 record fields, and adds the tierEscalation enum, so its
// digest differs from every earlier one.
test('protocol versions move to 1.4.0 with the deep-fast and deep Quality identity in the digest', async (t) => {
  assert.equal(PILOT_MEASUREMENT_PROTOCOL_VERSION, '1.4.0');
  assert.equal(PILOT_MEASUREMENT_PROTOCOL.version, '1.4.0');
  // Open generations are bound to this digest, so a protocol edit needs a new version.
  assert.equal(
    PILOT_MEASUREMENT_PROTOCOL_DIGEST,
    'sha256:57d61092f5ca7f9cbebface0fe752b6f82c5cda3eed2868dbe5a78ae0a3a1a40',
  );
  assert.equal(
    PILOT_MEASUREMENT_PROTOCOL.qualityMappingIdentity,
    canonicalDigest({
      'deep-fast': {
        claude: { model: 'opus', effort: 'medium' },
        codex: { model: 'gpt-6.2-sol', reasoning_effort: 'medium' },
      },
      deep: {
        claude: { model: 'opus', effort: 'high' },
        codex: { model: 'gpt-6.2-sol', reasoning_effort: 'high' },
      },
    }),
  );
  assert.equal(
    PILOT_MEASUREMENT_QUALITY_MAPPING_IDENTITY,
    PILOT_MEASUREMENT_PROTOCOL.qualityMappingIdentity,
  );
  const { aggregation, enums, policyProjection } = PILOT_MEASUREMENT_PROTOCOL;
  assert.equal(aggregation.algorithmVersion, 3);
  assert.equal(Object.hasOwn(aggregation, 'baselineWindowMinimumDays'), false);
  assert.equal(aggregation.baselineEligiblePacketMinimum, 10);
  assert.equal(aggregation.baselineRecordMinimum, 5);
  assert.equal(aggregation.cohortMinimum, 5);
  assert.deepEqual(enums.workflows, ['build', 'refactor', 'fix']);
  // `native` stays: stored records of the removed native installations carry it.
  assert.deepEqual(enums.installKinds, ['native', 'portable']);
  assert.deepEqual(enums.modelCompliance, ['verified', 'mismatch', 'unverified', 'not-applicable']);
  assert.equal(policyProjection.gateReasons[0], 'correction-pass');
  assert.equal(policyProjection.fallbacks.includes('admission-changed'), true);
  assert.deepEqual(
    policyProjection.fallbackMappings.find(({ fallback }) => fallback === 'admission-changed'),
    {
      event: 'fast-admission-changed-before-spawn',
      gateDecision: 'eligible',
      selectedProfile: 'quality',
      fallback: 'admission-changed',
      fastAttemptConsumed: false,
    },
  );
  assert.equal(
    PILOT_MEASUREMENT_PROTOCOL.adoptionGates.find(({ gate }) => gate === 'baseline-sample')
      .threshold.numerator,
    10,
  );
  assert.deepEqual(enums.tierEscalations, ['none', 'deep']);
  for (const digest of [
    PROTOCOL_1_0_DIGEST,
    PROTOCOL_1_1_DIGEST,
    PROTOCOL_1_2_DIGEST,
    PROTOCOL_1_3_DIGEST,
  ]) {
    assert.notEqual(PILOT_MEASUREMENT_PROTOCOL_DIGEST, digest);
  }
  assert.match(PILOT_MEASUREMENT_PROTOCOL_DIGEST, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(PILOT_MEASUREMENT_PROTOCOL.enums.packetAttempts, [
    'started',
    'not-started',
    'unknown',
  ]);
  assert.ok(Object.hasOwn(PILOT_MEASUREMENT_PROTOCOL.metricRegistry, 'packetInclusion'));
  assert.ok(Object.hasOwn(PILOT_MEASUREMENT_PROTOCOL.metricRegistry, 'attemptOutcomes'));
  assert.deepEqual(
    PILOT_MEASUREMENT_OPERATIONS.slice(
      PILOT_MEASUREMENT_OPERATIONS.indexOf('suspend'),
      PILOT_MEASUREMENT_OPERATIONS.indexOf('resume') + 1,
    ),
    ['suspend', 'record-incident', 'resume'],
  );

  // RECORD_SCHEMA is internal, so the incremented schema is pinned on persisted reservations and
  // records instead; the transient owner and overlap fields never reach the terminal record.
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const reservation = await reserveAndFinish(fx, generationId);
  const target = join(generationRoot(fx, generationId), 'records', `${reservation.runId}.json`);
  const reserved = readJsonFile(target);
  assert.equal(reserved.schema, 4);
  assert.equal(reserved.installKind, 'portable');
  assert.equal(reserved.overlapFlag, false);
  assert.match(reserved.ownerDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(reserved.reservedAt, new Date(fx.clock.wallMs - 125).toISOString());
  await executeOperation('finalize', finalizeInput(fx, generationId, reservation), fx.deps);
  const record = readJsonFile(target);
  assert.equal(record.schema, 4);
  assert.equal(record.packets[0].attempt, 'started');
  assert.equal(record.packets[0].tierEscalation, 'none');
  assert.equal(record.packets[0].modelCompliance, 'not-applicable');
  assert.equal(record.overlapped, false);
  for (const field of ['ownerSalt', 'ownerDigest', 'reservedAt', 'overlapFlag']) {
    assert.equal(Object.hasOwn(record, field), false, field);
  }
});

// Invariant: record schema 4 carries the closed tierEscalation marker on every final packet,
// independent of the Fast-to-Quality `escalated` field: `deep` is accepted on a Quality baseline
// packet, a Quality packet still rejects `escalated: true`, a packet that never started only takes
// `none`, and a missing or unknown marker fails the closed schema.
test('finalize records tierEscalation independently of escalated', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const escalatedRun = await reserveAndFinish(fx, generationId);
  const target = join(generationRoot(fx, generationId), 'records', `${escalatedRun.runId}.json`);
  for (const packet of [
    { tierEscalation: 'high' },
    { tierEscalation: undefined },
    { tierEscalation: 'deep', escalated: true, fallback: 'spawn-rejected' },
  ]) {
    const input = finalizeInput(fx, generationId, escalatedRun, {}, [packet]);
    if (packet.tierEscalation === undefined) delete input.packets[0].tierEscalation;
    assert.equal(
      (await rejection('finalize', input, fx.deps)).error.code,
      'INVALID_PAYLOAD',
      JSON.stringify(packet),
    );
  }
  await executeOperation(
    'finalize',
    finalizeInput(fx, generationId, escalatedRun, {}, [{ tierEscalation: 'deep' }]),
    fx.deps,
  );
  const record = readJsonFile(target);
  assert.deepEqual(
    [record.schema, record.cohort, record.packets[0].selectedProfile],
    [4, 'baseline', 'quality'],
  );
  assert.deepEqual(
    [record.packets[0].tierEscalation, record.packets[0].escalated, record.packets[0].fallback],
    ['deep', false, 'none'],
  );

  const unstarted = await startWorkflow(fx, generationId);
  assert.equal(
    (
      await rejection(
        'finalize',
        finalizeInput(fx, generationId, unstarted, { completionStatus: 'aborted' }, [
          { tierEscalation: 'deep', costProxy: null },
        ]),
        fx.deps,
      )
    ).error.code,
    'INVALID_PAYLOAD',
  );
  await executeOperation(
    'finalize',
    finalizeInput(fx, generationId, unstarted, { completionStatus: 'aborted' }, [
      { costProxy: null },
    ]),
    fx.deps,
  );
  const aborted = readJsonFile(
    join(generationRoot(fx, generationId), 'records', `${unstarted.runId}.json`),
  );
  assert.deepEqual(
    [aborted.packets[0].attempt, aborted.packets[0].tierEscalation],
    ['not-started', 'none'],
  );
  // The inventory revalidates both stored records in the schema-4 shape.
  assert.equal((await inventory(fx, generationId)).generationStatus, 'present');
});

// Invariant: a generation persisted under protocol 1.2.0 (no 1.3.0 fields) stays readable: the
// first locked operation suspends it once with protocol-parameters-changed, and it can be
// inspected, reviewed, and discarded but never extended.
test('a generation persisted under protocol 1.2.0 migrates once to suspended(protocol-parameters-changed)', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  await finalizeOne(fx, generationId);
  persistUnderProtocol(fx, generationId, '1.2.0', PROTOCOL_1_2_DIGEST);
  const pending = await inventory(fx, generationId);
  assert.deepEqual(
    [pending.generationState, pending.transitionPending, pending.protocolCurrent],
    ['suspended', true, false],
  );
  assert.equal(pending.qualification.snapshot, null);
  assert.equal(
    (
      await rejection(
        'start',
        {
          ...fx.common,
          generationId,
          configState: 'enabled',
          workflow: 'build',
          harnessFamily: 'codex',
          installKind: 'portable',
          packets: [packetReservation()],
        },
        fx.deps,
      )
    ).error.code,
    'PROTOCOL_DRIFT',
  );
  const state = readState(fx, generationId);
  assert.deepEqual(
    [state.generationState, state.protocolVersion, state.schema],
    ['suspended', '1.2.0', 1],
  );
  assert.deepEqual(readSuspension(fx, generationId).reasons, ['protocol-parameters-changed']);
  const migrated = await inventory(fx, generationId);
  assert.equal(migrated.transitionPending, false);
  await reviewAndDiscard(fx, generationId, migrated.inventoryDigest, PROTOCOL_1_2_DIGEST);
});

// The shape protocols 1.1.0 and 1.2.0 persisted: no qualification snapshot, no installKind,
// overlap, owner, or model-compliance fields, and the earlier schema numbers.
function legacyShape(value) {
  const {
    harnessQualification,
    installKind,
    overlapped,
    ownerSalt,
    ownerDigest,
    reservedAt,
    overlapFlag,
    fallback,
    modelCompliance,
    ...rest
  } = value;
  switch (value.kind) {
    case 'pilot-generation-state':
      return { ...rest, schema: 1 };
    case 'workflow-reservation':
      return { ...rest, schema: 2 };
    case 'workflow-record':
      return {
        ...rest,
        schema: 2,
        packets: rest.packets.map(
          ({ modelCompliance: _, tierEscalation: __, ...packet }) => packet,
        ),
      };
    case 'gate-observation':
    case 'gate-observation-reservation':
      return { ...rest, schema: 1 };
    case 'packet-timing-receipt':
      return { ...rest, schema: 1 };
    default:
      return value;
  }
}

// Rewrites a generation's state and evidence as a prior protocol persisted them, so the fixture is
// exactly what a release from 1.66.0 through 1.67.1 (1.1.0) or 1.68.0 through 1.76.0 (1.2.0)
// leaves behind.
function persistUnderProtocol(fx, generationId, version, digest, stateOverrides = {}) {
  const root = generationRoot(fx, generationId);
  const stateTarget = join(root, 'state.json');
  writeFileSync(
    stateTarget,
    `${canonicalizeJson({
      ...legacyShape(readJsonFile(stateTarget)),
      protocolVersion: version,
      protocolDigest: digest,
      ...stateOverrides,
    })}\n`,
  );
  for (const directory of ['records', 'gate-observations']) {
    for (const name of readdirSync(join(root, directory))) {
      if (name.startsWith('.tmp-')) continue;
      const target = join(root, directory, name);
      const value = legacyShape(readJsonFile(target));
      writeFileSync(
        target,
        `${canonicalizeJson(
          Object.hasOwn(value, 'protocolDigest') ? { ...value, protocolDigest: digest } : value,
        )}\n`,
      );
    }
  }
}

// The shape protocol 1.3.0 persisted: the current state, observation, and timing shapes, and record
// schema 3, whose final packets carry no tierEscalation.
function protocol13Shape(value) {
  if (value.kind !== 'workflow-reservation' && value.kind !== 'workflow-record') return value;
  return {
    ...value,
    schema: 3,
    packets: value.packets.map(({ tierEscalation: _, ...packet }) => packet),
  };
}

// The Codex Fast-mapping identity the 1.3.0 releases shipped in fast-harness-qualification.json,
// before the Codex Fast profile moved to gpt-6.1-terra.
const PROTOCOL_1_3_CODEX_FAST_MAPPING_IDENTITY =
  'd31f77c7a7c662a4b440419a5b2f1867ffaf6864010b10e9f0735143d3464eb3';
const PROTOCOL_1_3_QUALIFICATION_SNAPSHOT = Object.freeze({
  status: 'available',
  schemaVersion: 1,
  records: [
    {
      installKind: 'portable',
      harnessFamily: 'claude',
      outcome: 'qualified',
      hostVersion: '2.1',
      probedOn: '2026-11-21',
      fastMappingIdentity: 'c44bca229590200420783d89007d5f6b8f3b0898fa48dc091f655d1cbaeb9e8f',
    },
    {
      installKind: 'portable',
      harnessFamily: 'codex',
      outcome: 'unproven',
      hostVersion: null,
      probedOn: '2026-11-21',
      fastMappingIdentity: PROTOCOL_1_3_CODEX_FAST_MAPPING_IDENTITY,
    },
  ],
});

// Rewrites a generation's state and evidence exactly as a release from 1.77.0 through 1.85.0
// (protocol 1.3.0) leaves them behind, including the qualification snapshot it took.
function persistUnderProtocol13(fx, generationId) {
  const root = generationRoot(fx, generationId);
  const stateTarget = join(root, 'state.json');
  writeFileSync(
    stateTarget,
    `${canonicalizeJson({
      ...readJsonFile(stateTarget),
      protocolVersion: '1.3.0',
      protocolDigest: PROTOCOL_1_3_DIGEST,
      harnessQualification: PROTOCOL_1_3_QUALIFICATION_SNAPSHOT,
    })}\n`,
  );
  for (const directory of ['records', 'gate-observations']) {
    for (const name of readdirSync(join(root, directory))) {
      if (name.startsWith('.tmp-')) continue;
      const target = join(root, directory, name);
      const value = protocol13Shape(readJsonFile(target));
      writeFileSync(
        target,
        `${canonicalizeJson(
          Object.hasOwn(value, 'protocolDigest')
            ? { ...value, protocolDigest: PROTOCOL_1_3_DIGEST }
            : value,
        )}\n`,
      );
    }
  }
}

// Invariant: a generation persisted under protocol 1.3.0 (record schema 3, qualification snapshot,
// overlap and model-compliance fields) is validated in its own shape, never as unsafe storage: the
// first locked operation suspends it, not closes it, with quality-mapping-changed, its 1.3.0 binding
// intact, and it can be inspected, reviewed, and discarded but never extended or resumed.
test('a generation persisted under protocol 1.3.0 migrates once to suspended(quality-mapping-changed)', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  await finalizeOne(fx, generationId);
  const observation = await executeOperation(
    'start-gate-observation',
    gateInput(fx, generationId),
    fx.deps,
  );
  await executeOperation(
    'finalize-gate-observation',
    finalizeGateInput(fx, generationId, observation.result),
    fx.deps,
  );
  persistUnderProtocol13(fx, generationId);
  const persisted = snapshot(fx, generationId);

  const pending = await inventory(fx, generationId);
  assert.deepEqual(
    [pending.generationState, pending.transitionPending, pending.protocolCurrent],
    ['suspended', true, false],
  );
  assert.deepEqual(pending.incompleteCounts, {
    workflowRecords: 0,
    packetTimings: 0,
    gateObservations: 0,
    temporaries: 0,
  });
  // The snapshot keeps the old Codex Fast-mapping identity and still loads.
  assert.deepEqual(pending.qualification.snapshot, PROTOCOL_1_3_QUALIFICATION_SNAPSHOT);
  assert.equal(
    pending.qualification.snapshot.records.find((record) => record.harnessFamily === 'codex')
      .fastMappingIdentity,
    PROTOCOL_1_3_CODEX_FAST_MAPPING_IDENTITY,
  );
  assert.deepEqual(snapshot(fx, generationId), persisted, 'read paths never migrate');

  assert.equal(
    (
      await rejection(
        'start',
        {
          ...fx.common,
          generationId,
          configState: 'enabled',
          workflow: 'build',
          harnessFamily: 'codex',
          installKind: 'portable',
          packets: [packetReservation()],
        },
        fx.deps,
      )
    ).error.code,
    'PROTOCOL_DRIFT',
  );
  const state = readState(fx, generationId);
  assert.deepEqual(
    [state.generationState, state.protocolVersion, state.protocolDigest, state.schema],
    ['suspended', '1.3.0', PROTOCOL_1_3_DIGEST, 2],
  );
  const suspension = readSuspension(fx, generationId);
  assert.deepEqual(suspension.reasons, ['quality-mapping-changed']);
  assert.equal(suspension.resumeTo, 'baseline');
  const migrated = await inventory(fx, generationId);
  assert.equal(migrated.generationState, 'suspended');
  assert.equal(migrated.transitionPending, false);
  assert.equal(
    (
      await rejection(
        'resume',
        {
          ...fx.common,
          generationId,
          configState: 'enabled',
          expectedSuspensionDigest: migrated.suspensionDigest,
          expectedInventoryDigest: migrated.inventoryDigest,
          confirmation: true,
        },
        fx.deps,
      )
    ).error.code,
    'PROTOCOL_DRIFT',
  );
  await reviewAndDiscard(fx, generationId, migrated.inventoryDigest, PROTOCOL_1_3_DIGEST);
});

// Invariant: prior-protocol evidence is validated per version. A 1.3.0 record carrying the 1.4.0
// tierEscalation field, or a 1.3.0 state in the legacy 1.2.0 shape, is not the shape 1.3.0 shipped
// and fails closed instead of migrating.
test('prior-protocol evidence validates against the shape of its own protocol version', async (t) => {
  const recordFx = fixture(t);
  const recordGeneration = (await beginBaseline(recordFx)).generationId;
  const reservation = await finalizeOne(recordFx, recordGeneration);
  persistUnderProtocol13(recordFx, recordGeneration);
  const recordTarget = join(
    generationRoot(recordFx, recordGeneration),
    'records',
    `${reservation.runId}.json`,
  );
  const record = readJsonFile(recordTarget);
  writeFileSync(
    recordTarget,
    `${canonicalizeJson({
      ...record,
      packets: record.packets.map((packet) => ({ ...packet, tierEscalation: 'none' })),
    })}\n`,
  );
  assert.equal(
    (
      await rejection(
        'inventory',
        { ...recordFx.common, generationId: recordGeneration },
        recordFx.deps,
      )
    ).error.code,
    'INCOMPLETE_EVIDENCE',
  );

  const stateFx = fixture(t);
  const stateGeneration = (await beginBaseline(stateFx)).generationId;
  await finalizeOne(stateFx, stateGeneration);
  persistUnderProtocol(stateFx, stateGeneration, '1.3.0', PROTOCOL_1_3_DIGEST);
  assert.equal(
    (
      await rejection(
        'inventory',
        { ...stateFx.common, generationId: stateGeneration },
        stateFx.deps,
      )
    ).error.code,
    'UNSAFE_STORAGE',
  );
});

function writeSuspension(fx, generationId, resumeTo, reasons) {
  writeFileSync(
    join(generationRoot(fx, generationId), 'suspension.json'),
    `${canonicalizeJson({
      schema: 1,
      kind: 'pilot-suspension',
      generationId,
      status: 'suspended',
      resumeTo,
      reasons,
      affectedRecordIds: [],
    })}\n`,
  );
}

// Invariant: a generation persisted under protocol 1.1.0 is never rejected as UNSAFE_STORAGE. Read-only
// inventory reports it suspended with a pending transition; the first locked operation moves it once
// to suspended(`quality-mapping-changed`) with its 1.1.0 binding intact, after which no operation
// extends or resumes it and it can only be reviewed and discarded before a new baseline starts.
test('a generation persisted under protocol 1.1.0 migrates once to suspended(quality-mapping-changed)', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  await finalizeOne(fx, generationId);
  persistUnderProtocol(fx, generationId, '1.1.0', PROTOCOL_1_1_DIGEST);
  const persisted = snapshot(fx, generationId);

  const pending = await inventory(fx, generationId);
  assert.equal(pending.generationStatus, 'present');
  assert.equal(pending.generationState, 'suspended');
  assert.equal(pending.transitionPending, true);
  assert.equal(pending.suspensionDigest, null);
  const observation = await executeOperation(
    'start-gate-observation',
    gateInput(fx, generationId),
    fx.deps,
  );
  assert.deepEqual(observation.result, {
    status: 'not-recorded',
    reason: 'admission-closed',
    pilotControlOutcome: 'none',
  });
  assert.deepEqual(snapshot(fx, generationId), persisted, 'read paths never migrate');

  assert.equal(
    (
      await rejection(
        'start',
        {
          ...fx.common,
          generationId,
          configState: 'enabled',
          workflow: 'build',
          harnessFamily: 'codex',
          installKind: 'portable',
          packets: [packetReservation()],
        },
        fx.deps,
      )
    ).error.code,
    'PROTOCOL_DRIFT',
  );
  const state = readState(fx, generationId);
  assert.deepEqual(
    [state.generationState, state.protocolVersion, state.protocolDigest],
    ['suspended', '1.1.0', PROTOCOL_1_1_DIGEST],
  );
  const suspension = readSuspension(fx, generationId);
  assert.deepEqual(suspension.reasons, ['quality-mapping-changed']);
  assert.equal(suspension.resumeTo, 'baseline');
  assert.equal(existsSync(markerPath(fx, generationId)), false);
  const migrated = await inventory(fx, generationId);
  assert.equal(migrated.generationState, 'suspended');
  assert.equal(migrated.transitionPending, false);
  assert.equal(migrated.suspensionDigest, canonicalDigest(suspension));

  // Idempotent: further locked operations find nothing to migrate and change no byte.
  const afterMigration = snapshot(fx, generationId);
  for (const [operation, input] of [
    [
      'start',
      {
        ...fx.common,
        generationId,
        configState: 'enabled',
        workflow: 'build',
        harnessFamily: 'codex',
        installKind: 'portable',
        packets: [packetReservation()],
      },
    ],
    ['activate', activateInput(fx, generationId)],
    [
      'resume',
      {
        ...fx.common,
        generationId,
        configState: 'enabled',
        expectedSuspensionDigest: migrated.suspensionDigest,
        expectedInventoryDigest: migrated.inventoryDigest,
        confirmation: true,
      },
    ],
    [
      'finalize',
      finalizeInput(fx, generationId, {
        runId: opaqueId(9, 1),
        workflowCapability: opaqueId(9, 2),
        packets: [],
      }),
    ],
  ]) {
    assert.equal(
      (await rejection(operation, input, fx.deps)).error.code,
      'PROTOCOL_DRIFT',
      operation,
    );
    assert.deepEqual(snapshot(fx, generationId), afterMigration, operation);
  }
  assert.equal(
    (
      await rejection(
        'begin-baseline',
        {
          ...fx.common,
          configState: 'enabled',
          fastEnabled: true,
          protocolVersion: PILOT_MEASUREMENT_PROTOCOL_VERSION,
          protocolDigest: PILOT_MEASUREMENT_PROTOCOL_DIGEST,
          confirmation: true,
        },
        fx.deps,
      )
    ).error.code,
    'INVALID_STATE',
  );

  const review = await executeOperation(
    'begin-review',
    {
      ...fx.common,
      generationId,
      configState: 'disabled',
      expectedInventoryDigest: migrated.inventoryDigest,
      confirmation: true,
    },
    fx.deps,
  );
  assert.deepEqual(
    [review.result.generationState, review.result.preservedSuspension],
    ['review', true],
  );
  assert.equal(readState(fx, generationId).protocolDigest, PROTOCOL_1_1_DIGEST);
  assert.equal((await inventory(fx, generationId)).transitionPending, false);
  const dryRun = await executeOperation(
    'discard-generation',
    { ...fx.common, generationId, configState: 'disabled', dryRun: true },
    fx.deps,
  );
  const discarded = await executeOperation(
    'discard-generation',
    {
      ...fx.common,
      generationId,
      configState: 'disabled',
      dryRun: false,
      fullInventoryDigest: dryRun.result.fullInventoryDigest,
      decision: 'stop',
      confirmation: true,
    },
    fx.deps,
  );
  assert.equal(discarded.result.generationStatus, 'absent');
  const fresh = await beginBaseline(fx);
  assert.notEqual(fresh.generationId, generationId);
  assert.equal(fresh.protocolDigest, PILOT_MEASUREMENT_PROTOCOL_DIGEST);
});

// Invariant: the migration recognises exactly the 1.1.0 version and digest pair; every other
// persisted protocol identity still fails UNSAFE_STORAGE on read and locked paths alike.
test('only the exact protocol 1.1.0 identity migrates; any other stays UNSAFE_STORAGE', async (t) => {
  for (const [label, version, digest] of [
    ['released 1.0.0', '1.0.0', PROTOCOL_1_0_DIGEST],
    ['unknown digest', '1.1.0', `sha256:${'0'.repeat(64)}`],
    ['1.1.0 digest under another version', '1.0.0', PROTOCOL_1_1_DIGEST],
    ['current digest under 1.1.0', '1.1.0', PILOT_MEASUREMENT_PROTOCOL_DIGEST],
    ['1.2.0 digest under 1.1.0', '1.1.0', PROTOCOL_1_2_DIGEST],
  ]) {
    const fx = fixture(t);
    const { generationId } = await beginBaseline(fx);
    persistUnderProtocol(fx, generationId, version, digest);
    const before = snapshot(fx, generationId);
    assert.equal(
      (await rejection('inventory', { ...fx.common, generationId }, fx.deps)).error.code,
      'UNSAFE_STORAGE',
      label,
    );
    assert.equal(
      (
        await rejection(
          'start',
          {
            ...fx.common,
            generationId,
            configState: 'enabled',
            workflow: 'build',
            harnessFamily: 'codex',
            installKind: 'portable',
            packets: [packetReservation()],
          },
          fx.deps,
        )
      ).error.code,
      'UNSAFE_STORAGE',
      label,
    );
    assert.deepEqual(snapshot(fx, generationId), before, label);
  }
});

// Invariant: the migration is crash-safe through the existing transition marker and merges into an
// existing 1.1.0 suspension, keeping its stored resumeTo and earlier reasons.
test('an interrupted or pre-suspended 1.1.0 migration completes under the lifecycle lock', async (t) => {
  await t.test('marker and suspension written, state not yet suspended', async (t) => {
    const fx = fixture(t);
    const { generationId } = await beginBaseline(fx);
    persistUnderProtocol(fx, generationId, '1.1.0', PROTOCOL_1_1_DIGEST, {
      generationState: 'active',
      activatedAt: new Date(fx.clock.wallMs).toISOString(),
    });
    writeMarker(fx, generationId, 'quality-mapping-changed');
    writeSuspension(fx, generationId, 'active', ['quality-mapping-changed']);
    const pending = await inventory(fx, generationId);
    assert.deepEqual([pending.generationState, pending.transitionPending], ['suspended', true]);
    assert.equal(
      (await rejection('activate', activateInput(fx, generationId), fx.deps)).error.code,
      'PROTOCOL_DRIFT',
    );
    assert.equal(readState(fx, generationId).generationState, 'suspended');
    assert.equal(existsSync(markerPath(fx, generationId)), false);
    assert.deepEqual(readSuspension(fx, generationId).reasons, ['quality-mapping-changed']);
    assert.equal(readSuspension(fx, generationId).resumeTo, 'active');
  });
  await t.test('already suspended under 1.1.0', async (t) => {
    const fx = fixture(t);
    const { generationId } = await beginBaseline(fx);
    persistUnderProtocol(fx, generationId, '1.1.0', PROTOCOL_1_1_DIGEST, {
      generationState: 'suspended',
    });
    writeSuspension(fx, generationId, 'baseline', ['evidence-gap']);
    assert.equal((await inventory(fx, generationId)).transitionPending, true);
    const suspended = await executeOperation(
      'suspend',
      {
        ...fx.common,
        generationId,
        pilotControlOutcome: 'capacity-exhausted',
        affectedRecordIds: [],
      },
      fx.deps,
    );
    assert.equal(suspended.result.generationState, 'suspended');
    assert.deepEqual(readSuspension(fx, generationId).reasons, [
      'capacity-exhausted',
      'evidence-gap',
      'quality-mapping-changed',
    ]);
    assert.equal(readSuspension(fx, generationId).resumeTo, 'baseline');
    assert.equal((await inventory(fx, generationId)).transitionPending, false);
  });
});

// A prior-protocol generation is reviewed and discarded under its own stored protocol binding.
async function reviewAndDiscard(
  fx,
  generationId,
  expectedInventoryDigest,
  protocolDigest = PROTOCOL_1_1_DIGEST,
) {
  const review = await executeOperation(
    'begin-review',
    {
      ...fx.common,
      generationId,
      configState: 'disabled',
      expectedInventoryDigest,
      confirmation: true,
    },
    fx.deps,
  );
  assert.equal(review.result.generationState, 'review');
  assert.equal(readState(fx, generationId).protocolDigest, protocolDigest);
  const dryRun = await executeOperation(
    'discard-generation',
    { ...fx.common, generationId, configState: 'disabled', dryRun: true },
    fx.deps,
  );
  const discarded = await executeOperation(
    'discard-generation',
    {
      ...fx.common,
      generationId,
      configState: 'disabled',
      dryRun: false,
      fullInventoryDigest: dryRun.result.fullInventoryDigest,
      decision: 'stop',
      confirmation: true,
    },
    fx.deps,
  );
  assert.equal(discarded.result.generationStatus, 'absent');
}

const START_INPUT = (fx, generationId) => ({
  ...fx.common,
  generationId,
  configState: 'enabled',
  workflow: 'build',
  harnessFamily: 'codex',
  installKind: 'portable',
  packets: [packetReservation()],
});

// Invariant: a transition marker left by release 1.67.1 never blocks the review exit. The migration
// completes a suspension-reason marker before its own write and leaves a suspend or resume marker it
// cannot adopt in place, so locked operations still answer PROTOCOL_DRIFT and begin-review, then
// discard-generation, stay reachable.
test('a 1.1.0 generation with a leftover transition marker still reaches review and discard', async (t) => {
  await t.test('suspension-reason marker from the unlocked fallback', async (t) => {
    const fx = fixture(t);
    const { generationId } = await beginBaseline(fx);
    persistUnderProtocol(fx, generationId, '1.1.0', PROTOCOL_1_1_DIGEST);
    writeMarker(fx, generationId, 'evidence-gap');
    assert.equal(
      (await rejection('start', START_INPUT(fx, generationId), fx.deps)).error.code,
      'PROTOCOL_DRIFT',
    );
    assert.equal(existsSync(markerPath(fx, generationId)), false);
    assert.deepEqual(readSuspension(fx, generationId).reasons, [
      'evidence-gap',
      'quality-mapping-changed',
    ]);
    assert.equal(readSuspension(fx, generationId).resumeTo, 'baseline');
    assert.equal(readState(fx, generationId).generationState, 'suspended');
    await reviewAndDiscard(fx, generationId, (await inventory(fx, generationId)).inventoryDigest);
  });
  await t.test('crashed suspend marker', async (t) => {
    const fx = fixture(t);
    const { generationId } = await beginBaseline(fx);
    persistUnderProtocol(fx, generationId, '1.1.0', PROTOCOL_1_1_DIGEST);
    writeMarker(fx, generationId, 'suspend');
    const before = snapshot(fx, generationId);
    assert.equal(
      (await rejection('start', START_INPUT(fx, generationId), fx.deps)).error.code,
      'PROTOCOL_DRIFT',
    );
    assert.deepEqual(snapshot(fx, generationId), before, 'an unadoptable marker stays in place');
    const pending = await inventory(fx, generationId);
    assert.deepEqual(
      [pending.generationState, pending.transitionPending, pending.protocolCurrent],
      ['suspended', true, false],
    );
    await reviewAndDiscard(fx, generationId, pending.inventoryDigest);
  });
  await t.test('crashed resume marker after suspension.json was unlinked', async (t) => {
    const fx = fixture(t);
    const { generationId } = await beginBaseline(fx);
    persistUnderProtocol(fx, generationId, '1.1.0', PROTOCOL_1_1_DIGEST, {
      generationState: 'suspended',
    });
    writeFileSync(
      markerPath(fx, generationId),
      `${canonicalizeJson({
        schema: 1,
        kind: 'suspension-transition',
        generationId,
        operation: 'resume',
        ownerNonce: 'M'.repeat(32),
        expectedInventoryDigest: `sha256:${'1'.repeat(64)}`,
        expectedSuspensionDigest: `sha256:${'2'.repeat(64)}`,
        resumeTo: 'baseline',
      })}\n`,
    );
    const before = snapshot(fx, generationId);
    assert.equal(
      (await rejection('start', START_INPUT(fx, generationId), fx.deps)).error.code,
      'PROTOCOL_DRIFT',
    );
    assert.deepEqual(snapshot(fx, generationId), before, 'an unadoptable marker stays in place');
    const pending = await inventory(fx, generationId);
    assert.deepEqual([pending.generationState, pending.transitionPending], ['suspended', true]);
    await reviewAndDiscard(fx, generationId, pending.inventoryDigest);
  });
});

// Invariant: begin-review accepts the inventory digest read before the lock on a generation the
// migration has not touched yet, because the review exit does not migrate; inventory reports the
// previous binding as protocolCurrent false and a current generation as true.
test('begin-review succeeds first try with the digest of a pre-migration 1.1.0 inventory', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  await finalizeOne(fx, generationId);
  assert.equal((await inventory(fx, generationId)).protocolCurrent, true);
  persistUnderProtocol(fx, generationId, '1.1.0', PROTOCOL_1_1_DIGEST);
  const pending = await inventory(fx, generationId);
  assert.deepEqual(
    [pending.generationState, pending.transitionPending, pending.protocolCurrent],
    ['suspended', true, false],
  );
  await reviewAndDiscard(fx, generationId, pending.inventoryDigest);
});

// Invariant: protocol 1.3.0 activates on the sample alone, with no calendar window: at least 10
// eligible packets of completed baseline records and at least 5 completed baseline records, where a
// record whose only first gate reason is correction-pass counts toward neither minimum.
test('activate needs no confirmation and reports the unmet sample without any window', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const input = activateInput(fx, generationId);
  const notReady = (unmet) => ({
    status: 'not-ready',
    generationId,
    generationState: 'baseline',
    unmet,
  });

  const before = snapshot(fx, generationId);
  const confirmed = await rejection('activate', { ...input, confirmation: true }, fx.deps);
  assert.equal(confirmed.error.code, 'INVALID_PAYLOAD');
  assert.deepEqual(snapshot(fx, generationId), before);

  assert.deepEqual(
    (await executeOperation('activate', input, fx.deps)).result,
    notReady(['sample']),
  );

  // 9 eligible packets in 5 completed records, plus ineligible and failed-record packets: not ready.
  const twoEach = (ordinal) => [storedPacket(ordinal, 0), storedPacket(ordinal, 1)];
  writeRecords(fx, generationId, [
    storedRecord(generationId, 1, twoEach(1)),
    storedRecord(generationId, 2, twoEach(2)),
    storedRecord(generationId, 3, twoEach(3)),
    storedRecord(generationId, 4, twoEach(4)),
    storedRecord(generationId, 5, [storedPacket(5, 0), storedPacket(5, 1, { eligible: false })]),
    storedRecord(generationId, 6, twoEach(6), { completionStatus: 'failed' }),
  ]);
  assert.deepEqual(
    (await executeOperation('activate', input, fx.deps)).result,
    notReady(['sample']),
  );

  // 10 eligible packets in 4 counted records plus one correction-pass record: still not ready.
  writeRecords(
    fx,
    generationId,
    [
      storedRecord(generationId, 5, [storedPacket(5, 0), storedPacket(5, 1)].concat(twoEach(7))),
      storedRecord(generationId, 4, [
        storedPacket(4, 0, { eligible: false, reason: 'correction-pass' }),
      ]),
    ],
    { nextWorkflowOrdinal: 7 },
  );
  assert.deepEqual(
    (await executeOperation('activate', input, fx.deps)).result,
    notReady(['sample']),
  );

  // A fifth counted completed record satisfies the sample without any elapsed time.
  writeRecords(fx, generationId, [storedRecord(generationId, 8, [storedPacket(8, 0)])]);
  assert.deepEqual((await executeOperation('activate', input, fx.deps)).result, {
    status: 'activated',
    generationId,
    generationState: 'active',
  });
  const state = readState(fx, generationId);
  assert.equal(state.generationState, 'active');
  assert.equal(state.activatedAt, new Date(fx.clock.wallMs).toISOString());
  assert.equal((await rejection('activate', input, fx.deps)).error.code, 'INVALID_STATE');
});

// Four completed baseline records with 12 eligible packets: one more completed record meets both
// activation minima.
function oneRecordShortSample(generationId) {
  return Array.from({ length: 4 }, (_, index) =>
    storedRecord(generationId, index + 1, [
      storedPacket(index + 1, 0),
      storedPacket(index + 1, 1),
      storedPacket(index + 1, 2),
    ]),
  );
}

test('activate reports busy alone while a reservation, packet timing, or observation is open', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const input = activateInput(fx, generationId);
  const busy = {
    status: 'not-ready',
    generationId,
    generationState: 'baseline',
    unmet: ['busy'],
  };
  writeRecords(fx, generationId, oneRecordShortSample(generationId));
  assert.deepEqual((await executeOperation('activate', input, fx.deps)).result.unmet, ['sample']);
  assert.equal((await inventory(fx, generationId)).busyCause, null);

  // An open reservation is busy, and busy is never combined with sample.
  const reservation = await startWorkflow(fx, generationId);
  assert.deepEqual((await executeOperation('activate', input, fx.deps)).result, busy);
  assert.equal((await inventory(fx, generationId)).busyCause, 'open-reservations');
  await executeOperation('start-packet', packetIdentity(fx, generationId, reservation), fx.deps);
  assert.equal((await inventory(fx, generationId)).incompleteCounts.packetTimings, 1);
  assert.deepEqual((await executeOperation('activate', input, fx.deps)).result, busy);
  await executeOperation(
    'finish-packet',
    { ...packetIdentity(fx, generationId, reservation), modelCompliance: 'not-applicable' },
    fx.deps,
  );
  await executeOperation('finalize', finalizeInput(fx, generationId, reservation), fx.deps);
  assert.equal((await inventory(fx, generationId)).busyCause, null);

  const observation = (
    await executeOperation('start-gate-observation', gateInput(fx, generationId), fx.deps)
  ).result;
  assert.equal(observation.status, 'reserved');
  const before = snapshot(fx, generationId);
  assert.deepEqual((await executeOperation('activate', input, fx.deps)).result, busy);
  assert.deepEqual(snapshot(fx, generationId), before);
  // An observation kept open (as across SUSPENDED host-pr-watch) has its own cause, which no
  // reconcile-record clears; an open workflow reservation still takes precedence.
  assert.equal((await inventory(fx, generationId)).busyCause, 'open-observations');
  const overlapping = await reserveAndFinish(fx, generationId);
  assert.equal((await inventory(fx, generationId)).busyCause, 'open-reservations');
  await executeOperation('finalize', finalizeInput(fx, generationId, overlapping), fx.deps);
  assert.equal((await inventory(fx, generationId)).busyCause, 'open-observations');
  await executeOperation(
    'finalize-gate-observation',
    finalizeGateInput(fx, generationId, observation),
    fx.deps,
  );
  assert.equal((await inventory(fx, generationId)).busyCause, null);
  assert.deepEqual((await executeOperation('activate', input, fx.deps)).result, {
    status: 'activated',
    generationId,
    generationState: 'active',
  });
});

// Invariant: removing the last orphaned gate observation through `abandon-observation` clears the
// busy cause, so a baseline whose minima are met activates without discarding its evidence.
test('activate succeeds once the last orphaned observation is removed', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const input = activateInput(fx, generationId);
  for (let index = 0; index < 2; index += 1) {
    const { observationId } = (
      await executeOperation('start-gate-observation', gateInput(fx, generationId), fx.deps)
    ).result;
    // The age is the reservation file's modification time, so it follows the injected clock.
    const seconds = fx.clock.wallMs / 1000;
    utimesSync(
      join(generationRoot(fx, generationId), 'gate-observations', `${observationId}.json`),
      seconds,
      seconds,
    );
  }
  writeRecords(fx, generationId, [
    ...oneRecordShortSample(generationId),
    storedRecord(generationId, 5, [storedPacket(5, 0)]),
  ]);
  const busy = {
    status: 'not-ready',
    generationId,
    generationState: 'baseline',
    unmet: ['busy'],
  };
  assert.deepEqual((await executeOperation('activate', input, fx.deps)).result, busy);
  fx.clock.wallMs += 25 * 3_600_000;
  const { observations } = (await executeOperation('list-observations', fx.common, fx.deps)).result;
  assert.deepEqual(
    observations.map(({ eligible }) => eligible),
    [true, true],
  );
  const abandon = (item) =>
    executeOperation(
      'abandon-observation',
      {
        ...fx.common,
        generationId,
        itemId: item.itemId,
        recordDigest: item.recordDigest,
        confirmation: true,
      },
      fx.deps,
    );
  await abandon(observations[0]);
  assert.equal((await inventory(fx, generationId)).busyCause, 'open-observations');
  assert.deepEqual((await executeOperation('activate', input, fx.deps)).result, busy);
  await abandon(observations[1]);
  const settled = await inventory(fx, generationId);
  assert.deepEqual([settled.busyCause, settled.incompleteCounts.gateObservations], [null, 0]);
  assert.equal(readSuspension(fx, generationId), null);
  assert.deepEqual((await executeOperation('activate', input, fx.deps)).result, {
    status: 'activated',
    generationId,
    generationState: 'active',
  });
});

test('activate keeps genuine evidence faults and closed admission as errors', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const input = activateInput(fx, generationId);
  // Invalid members and orphan temporaries are faults even while a run is open, never busy.
  await startWorkflow(fx, generationId);
  const temporary = orphanTemporary(fx, generationId);
  writeFileSync(temporary, 'x');
  assert.equal((await rejection('activate', input, fx.deps)).error.code, 'INCOMPLETE_EVIDENCE');
  rmSync(temporary);
  const invalid = join(generationRoot(fx, generationId), 'records', 'unknown.json');
  writeFileSync(invalid, '{}\n');
  assert.equal((await rejection('activate', input, fx.deps)).error.code, 'INCOMPLETE_EVIDENCE');
  rmSync(invalid);
  assert.deepEqual((await executeOperation('activate', input, fx.deps)).result.unmet, ['busy']);
  assert.equal(readSuspension(fx, generationId), null);

  writeMarker(fx, generationId, 'suspend');
  assert.equal((await rejection('activate', input, fx.deps)).error.code, 'INVALID_STATE');
});

test('record-incident maps every category to its critical outcome and preserves resumeTo', async (t) => {
  for (const [category, outcome] of INCIDENTS) {
    await t.test(category, async (t) => {
      const fx = fixture(t);
      const { generationId } = await beginBaseline(fx);
      writeState(fx, generationId, {
        generationState: 'active',
        activatedAt: new Date(fx.clock.wallMs).toISOString(),
      });
      const affectedRecordIds = [opaqueId(90, 2), opaqueId(90, 1)];
      const result = (
        await executeOperation(
          'record-incident',
          { ...fx.common, generationId, category, affectedRecordIds },
          fx.deps,
        )
      ).result;
      const suspension = readSuspension(fx, generationId);
      assert.deepEqual(result, {
        generationState: 'suspended',
        suspensionDigest: canonicalDigest(suspension),
        pilotControlOutcome: outcome,
        controlStatePersisted: true,
        alert: 'none',
      });
      assert.deepEqual(suspension, {
        schema: 1,
        kind: 'pilot-suspension',
        generationId,
        status: 'suspended',
        resumeTo: 'active',
        reasons: [outcome],
        affectedRecordIds: [opaqueId(90, 1), opaqueId(90, 2)],
      });
      assert.equal(readState(fx, generationId).generationState, 'suspended');
      assert.equal(existsSync(markerPath(fx, generationId)), false);

      // A re-suspension from suspended keeps the stored resume target.
      const [otherCategory, otherOutcome] = INCIDENTS.find(
        ([name]) => name === (category === 'scope' ? 'safety' : 'scope'),
      );
      const again = await executeOperation(
        'record-incident',
        { ...fx.common, generationId, category: otherCategory, affectedRecordIds: [] },
        fx.deps,
      );
      assert.equal(again.result.pilotControlOutcome, otherOutcome);
      const resuspended = readSuspension(fx, generationId);
      assert.equal(resuspended.resumeTo, 'active');
      assert.deepEqual(resuspended.reasons, [outcome, otherOutcome].sort());
      assert.deepEqual(resuspended.affectedRecordIds, suspension.affectedRecordIds);
    });
  }
});

test('record-incident rejects bad input, a held lock, and review without persisting anything', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const input = { ...fx.common, generationId, category: 'safety', affectedRecordIds: [] };
  const before = snapshot(fx, generationId);

  for (const [label, rejected, code] of [
    ['unknown category', { ...input, category: 'privacy' }, 'INVALID_PAYLOAD'],
    [
      'named outcome',
      { ...input, pilotControlOutcome: 'critical-safety-incident' },
      'INVALID_PAYLOAD',
    ],
    ['non-opaque record', { ...input, affectedRecordIds: ['short'] }, 'INVALID_PAYLOAD'],
    ['missing generation', { ...input, generationId: 'Z'.repeat(32) }, 'NOT_FOUND'],
  ]) {
    const envelope = await rejection('record-incident', rejected, fx.deps);
    assert.equal(envelope.error.code, code, label);
    assert.deepEqual(control(envelope), NEUTRAL, label);
    assert.deepEqual(snapshot(fx, generationId), before, label);
  }

  // A held lock stays a retryable LOCKED; no unlocked marker is written behind it.
  const release = holdLifecycleLock(fx, generationId);
  const locked = await rejection('record-incident', input, fx.deps);
  assert.equal(locked.error.code, 'LOCKED');
  assert.deepEqual(control(locked), NEUTRAL);
  assert.equal(existsSync(markerPath(fx, generationId)), false);
  release();
  assert.deepEqual(snapshot(fx, generationId), before);

  writeState(fx, generationId, {
    generationState: 'review',
    reviewStartedAt: new Date(fx.clock.wallMs).toISOString(),
  });
  const reviewSnapshot = snapshot(fx, generationId);
  const review = await rejection('record-incident', input, fx.deps);
  assert.equal(review.error.code, 'INVALID_STATE');
  assert.deepEqual(control(review), NEUTRAL);
  assert.deepEqual(snapshot(fx, generationId), reviewSnapshot);
});

test(
  'record-incident reports an unpersistable control state when its write fails',
  { skip: SKIP_UNLESS_WRITE_DENIED },
  async (t) => {
    const fx = fixture(t);
    const { generationId } = await beginBaseline(fx);
    const root = generationRoot(fx, generationId);
    chmodSync(root, 0o500);
    t.after(() => existsSync(root) && chmodSync(root, 0o700));
    const failed = await rejection(
      'record-incident',
      { ...fx.common, generationId, category: 'safety', affectedRecordIds: [] },
      fx.deps,
    );
    chmodSync(root, 0o700);
    assert.equal(failed.error.code, 'WRITE_FAILED');
    assert.deepEqual(control(failed), ['control-state-unpersistable', false, 'value-free']);
    assert.equal(readSuspension(fx, generationId), null);
    assert.equal(existsSync(markerPath(fx, generationId)), false);
    assert.equal(readState(fx, generationId).generationState, 'baseline');
  },
);

test('suspend rejects every incident outcome and still records evidence-gap', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const before = snapshot(fx, generationId);
  for (const [, outcome] of INCIDENTS) {
    const envelope = await rejection(
      'suspend',
      { ...fx.common, generationId, pilotControlOutcome: outcome, affectedRecordIds: [] },
      fx.deps,
    );
    assert.equal(envelope.error.code, 'INVALID_PAYLOAD', outcome);
    assert.deepEqual(snapshot(fx, generationId), before, outcome);
  }
  const result = await executeOperation(
    'suspend',
    { ...fx.common, generationId, pilotControlOutcome: 'evidence-gap', affectedRecordIds: [] },
    fx.deps,
  );
  assert.deepEqual(result.result, {
    generationState: 'suspended',
    suspensionDigest: canonicalDigest(readSuspension(fx, generationId)),
    pilotControlOutcome: 'evidence-gap',
  });
  assert.deepEqual(readSuspension(fx, generationId).reasons, ['evidence-gap']);
});

test('leftover transition markers stay readable and the next control operation rolls them forward', async (t) => {
  assert.deepEqual([...SUSPENSION_REASONS].sort(), [
    'capacity-exhausted',
    'critical-authorization-incident',
    'critical-data-integrity-incident',
    'critical-safety-incident',
    'critical-scope-incident',
    'evidence-gap',
    'finalization-failed',
  ]);
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  // A run reserved before the crash still finalizes, so its fault path can meet a marker.
  const reservation = await startWorkflow(fx, generationId);

  // The allowlist is derived from the protocol mappings plus suspend and resume.
  for (const operation of [...SUSPENSION_REASONS, 'suspend']) {
    writeMarker(fx, generationId, operation);
    const pending = await inventory(fx, generationId);
    assert.equal(pending.generationState, 'baseline', operation);
    assert.equal(pending.transitionPending, true, operation);
    assert.deepEqual(
      (await executeOperation('start-gate-observation', gateInput(fx, generationId), fx.deps))
        .result,
      { status: 'not-recorded', reason: 'admission-closed', pilotControlOutcome: 'none' },
      operation,
    );
    rmSync(markerPath(fx, generationId));
  }
  writeMarker(fx, generationId, 'activate');
  assert.equal(
    (await rejection('inventory', { ...fx.common, generationId }, fx.deps)).error.code,
    'UNSAFE_STORAGE',
  );
  rmSync(markerPath(fx, generationId));
  assert.equal((await inventory(fx, generationId)).transitionPending, false);

  const expected = [];
  const rolledForward = async (label, marker, added) => {
    expected.push(marker, ...added);
    const suspension = readSuspension(fx, generationId);
    assert.deepEqual(suspension.reasons, [...new Set(expected)].sort(), label);
    assert.equal(suspension.resumeTo, 'baseline', label);
    assert.equal(readState(fx, generationId).generationState, 'suspended', label);
    assert.equal(existsSync(markerPath(fx, generationId)), false, label);
    assert.equal((await inventory(fx, generationId)).transitionPending, false, label);
  };

  // persistPilotControl, reached through a finalize fault (the packet never started).
  writeMarker(fx, generationId, 'critical-authorization-incident');
  const failed = await rejection('finalize', finalizeInput(fx, generationId, reservation), fx.deps);
  assert.equal(failed.error.code, 'NOT_FOUND');
  assert.deepEqual(control(failed), ['finalization-failed', true, 'none']);
  await rolledForward('finalize', 'critical-authorization-incident', ['finalization-failed']);

  writeMarker(fx, generationId, 'critical-safety-incident');
  await executeOperation(
    'suspend',
    { ...fx.common, generationId, pilotControlOutcome: 'evidence-gap', affectedRecordIds: [] },
    fx.deps,
  );
  await rolledForward('suspend', 'critical-safety-incident', ['evidence-gap']);

  writeMarker(fx, generationId, 'capacity-exhausted');
  await executeOperation(
    'record-incident',
    { ...fx.common, generationId, category: 'scope', affectedRecordIds: [] },
    fx.deps,
  );
  await rolledForward('record-incident', 'capacity-exhausted', ['critical-scope-incident']);

  // resume completes the marker before its own checks; the digests read before the roll-forward
  // are then stale, and the roll-forward stays persisted.
  const current = await inventory(fx, generationId);
  writeMarker(fx, generationId, 'critical-data-integrity-incident');
  const resumed = await rejection(
    'resume',
    {
      ...fx.common,
      generationId,
      configState: 'enabled',
      expectedSuspensionDigest: current.suspensionDigest,
      expectedInventoryDigest: current.inventoryDigest,
      confirmation: true,
    },
    fx.deps,
  );
  assert.equal(resumed.error.code, 'STALE_REVIEW');
  await rolledForward('resume', 'critical-data-integrity-incident', []);
});

test('finalization-failed and evidence-gap markers roll forward and a suspend marker completes', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  writeMarker(fx, generationId, 'finalization-failed');
  await executeOperation(
    'record-incident',
    { ...fx.common, generationId, category: 'safety', affectedRecordIds: [] },
    fx.deps,
  );
  assert.deepEqual(readSuspension(fx, generationId).reasons, [
    'critical-safety-incident',
    'finalization-failed',
  ]);
  writeMarker(fx, generationId, 'evidence-gap');
  await executeOperation(
    'record-incident',
    { ...fx.common, generationId, category: 'data-integrity', affectedRecordIds: [] },
    fx.deps,
  );
  assert.deepEqual(readSuspension(fx, generationId).reasons, [
    'critical-data-integrity-incident',
    'critical-safety-incident',
    'evidence-gap',
    'finalization-failed',
  ]);
  assert.equal((await inventory(fx, generationId)).transitionPending, false);

  // A leftover suspend marker keeps its own handling: the next suspend reuses and completes it.
  const other = fixture(t);
  const second = (await beginBaseline(other)).generationId;
  writeMarker(other, second, 'suspend');
  assert.equal((await inventory(other, second)).transitionPending, true);
  await executeOperation(
    'suspend',
    {
      ...other.common,
      generationId: second,
      pilotControlOutcome: 'evidence-gap',
      affectedRecordIds: [],
    },
    other.deps,
  );
  assert.deepEqual(readSuspension(other, second).reasons, ['evidence-gap']);
  assert.equal(existsSync(markerPath(other, second)), false);
  assert.equal((await inventory(other, second)).transitionPending, false);
});

test('the unlocked control fallback reports persisted only for a marker of the exact reason', async (t) => {
  // A suspension.json that is a directory makes every locked control write fail, so the fallback
  // runs after the finalize fault (the reserved packet never started).
  async function faultedFinalize(t, marker) {
    const fx = fixture(t);
    const { generationId } = await beginBaseline(fx);
    const reservation = await startWorkflow(fx, generationId);
    mkdirSync(join(generationRoot(fx, generationId), 'suspension.json'));
    if (marker !== null) writeMarker(fx, generationId, marker);
    const envelope = await rejection(
      'finalize',
      finalizeInput(fx, generationId, reservation),
      fx.deps,
    );
    assert.equal(envelope.error.code, 'NOT_FOUND');
    return { envelope, marker: readJsonFile(markerPath(fx, generationId)) };
  }

  const fresh = await faultedFinalize(t, null);
  assert.deepEqual(control(fresh.envelope), ['finalization-failed', true, 'none']);
  assert.equal(fresh.marker.operation, 'finalization-failed');

  const exact = await faultedFinalize(t, 'finalization-failed');
  assert.deepEqual(control(exact.envelope), ['finalization-failed', true, 'none']);
  assert.equal(exact.marker.ownerNonce, 'M'.repeat(32));

  const different = await faultedFinalize(t, 'evidence-gap');
  assert.deepEqual(control(different.envelope), [
    'control-state-unpersistable',
    false,
    'value-free',
  ]);
  assert.equal(different.marker.operation, 'evidence-gap');
});

test('a locked marker write never replaces a marker the unlocked fallback published meanwhile', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const root = generationRoot(fx, generationId);
  const suspended = await executeOperation(
    'suspend',
    { ...fx.common, generationId, pilotControlOutcome: 'evidence-gap', affectedRecordIds: [] },
    fx.deps,
  );
  const before = await inventory(fx, generationId);
  // Once resume has staged its own marker (it read "no marker" before), a concurrent unlocked
  // fallback publishes a finalization-failed marker ahead of resume's publication.
  let injected = false;
  const racingDeps = {
    ...fx.deps,
    runner: (call) => {
      if (!injected && readdirSync(root).some((name) => name.startsWith('.tmp-resume-'))) {
        injected = true;
        writeMarker(fx, generationId, 'finalization-failed');
      }
      return fx.deps.runner(call);
    },
  };
  const resumed = await rejection(
    'resume',
    {
      ...fx.common,
      generationId,
      configState: 'enabled',
      expectedSuspensionDigest: suspended.result.suspensionDigest,
      expectedInventoryDigest: before.inventoryDigest,
      confirmation: true,
    },
    racingDeps,
  );
  assert.equal(injected, true);
  assert.equal(resumed.error.code, 'INVALID_STATE');
  assert.equal(readJsonFile(markerPath(fx, generationId)).operation, 'finalization-failed');
  assert.equal(readJsonFile(markerPath(fx, generationId)).ownerNonce, 'M'.repeat(32));
  assert.deepEqual(readSuspension(fx, generationId).reasons, ['evidence-gap']);
  assert.equal(readState(fx, generationId).generationState, 'suspended');
  assert.equal(
    readdirSync(root).some((name) => name.startsWith('.tmp-')),
    false,
  );
  assert.equal((await inventory(fx, generationId)).transitionPending, true);

  await executeOperation(
    'record-incident',
    { ...fx.common, generationId, category: 'scope', affectedRecordIds: [] },
    fx.deps,
  );
  assert.deepEqual(readSuspension(fx, generationId).reasons, [
    'critical-scope-incident',
    'evidence-gap',
    'finalization-failed',
  ]);
  assert.equal(existsSync(markerPath(fx, generationId)), false);
  assert.equal((await inventory(fx, generationId)).transitionPending, false);
});

test('a locked marker write adopts an identical marker published meanwhile and completes it', async (t) => {
  // Two writers suspending for the same reason race: the lock holder has staged its marker when
  // the other writer's identical fallback marker appears, so the holder completes that transition.
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const root = generationRoot(fx, generationId);
  let injected = false;
  const racingDeps = {
    ...fx.deps,
    runner: (call) => {
      if (!injected && readdirSync(root).some((name) => name.startsWith('.tmp-suspend-'))) {
        injected = true;
        writeMarker(fx, generationId, 'suspend');
      }
      return fx.deps.runner(call);
    },
  };
  const suspended = await executeOperation(
    'suspend',
    { ...fx.common, generationId, pilotControlOutcome: 'evidence-gap', affectedRecordIds: [] },
    racingDeps,
  );
  assert.equal(injected, true);
  assert.equal(suspended.result.generationState, 'suspended');
  assert.deepEqual(readSuspension(fx, generationId).reasons, ['evidence-gap']);
  assert.equal(readState(fx, generationId).generationState, 'suspended');
  assert.equal(existsSync(markerPath(fx, generationId)), false);
  assert.equal(
    readdirSync(root).some((name) => name.startsWith('.tmp-')),
    false,
  );
});

test('a locked control write adopts a same-reason fallback marker published meanwhile', async (t) => {
  // A finalize mid-write fault persists finalization-failed under the lock. While that write has
  // staged its marker, a concurrent writer's unlocked fallback publishes the same reason.
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const root = generationRoot(fx, generationId);
  const reservation = await startWorkflow(fx, generationId);
  const reason = 'finalization-failed';
  let injected = false;
  const racingDeps = {
    ...fx.deps,
    runner: (call) => {
      if (!injected && readdirSync(root).some((name) => name.startsWith(`.tmp-${reason}-`))) {
        injected = true;
        writeFileSync(
          markerPath(fx, generationId),
          `${canonicalizeJson({
            schema: 1,
            kind: 'suspension-transition',
            generationId,
            operation: reason,
            ownerNonce: 'P'.repeat(32),
            ownerPid: 2_147_483_647,
          })}\n`,
        );
      }
      return fx.deps.runner(call);
    },
  };
  const envelope = await rejection(
    'finalize',
    finalizeInput(fx, generationId, reservation),
    racingDeps,
  );
  assert.equal(injected, true);
  assert.equal(envelope.error.code, 'NOT_FOUND');
  assert.deepEqual(control(envelope), [reason, true, 'none']);
  const suspension = readSuspension(fx, generationId);
  assert.equal(suspension.reasons.filter((value) => value === reason).length, 1);
  assert.deepEqual(suspension.reasons, [reason]);
  assert.equal(readState(fx, generationId).generationState, 'suspended');
  assert.equal(existsSync(markerPath(fx, generationId)), false);
  assert.equal(
    readdirSync(root).some((name) => name.startsWith('.tmp-')),
    false,
  );
});

test('the unlocked fallback publishes its marker atomically and a staged marker is reconcilable', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const root = generationRoot(fx, generationId);
  const reservation = await startWorkflow(fx, generationId);
  // A suspension.json directory makes the locked control write fail, so the fallback runs.
  mkdirSync(join(root, 'suspension.json'));
  const envelope = await rejection(
    'finalize',
    finalizeInput(fx, generationId, reservation),
    fx.deps,
  );
  assert.deepEqual(control(envelope), ['finalization-failed', true, 'none']);
  const published = readJsonFile(markerPath(fx, generationId));
  assert.equal(published.operation, 'finalization-failed');
  assert.equal(published.ownerPid, process.pid);
  assert.equal(
    readdirSync(root).some((name) => name.startsWith('.tmp-')),
    false,
  );

  // A crash between staging and publication leaves only the staged temporary, which keeps the
  // inventory readable and is removed once its writer is proved stale.
  const other = fixture(t);
  const id = (await beginBaseline(other)).generationId;
  const ownerNonce = 'F'.repeat(32);
  const temporaryName = `.tmp-finalization-failed-${id}-${ownerNonce}-${'7'.repeat(16)}`;
  const contents = `${canonicalizeJson({
    schema: 1,
    kind: 'suspension-transition',
    generationId: id,
    operation: 'finalization-failed',
    ownerNonce,
    ownerPid: 2_147_483_647,
  })}\n`;
  const staged = join(generationRoot(other, id), temporaryName);
  writeFileSync(staged, contents);
  const listed = await inventory(other, id);
  assert.equal(listed.transitionPending, false);
  assert.deepEqual(
    listed.orphanTemporaries.map(({ directory, temporaryName: name }) => [directory, name]),
    [['root', temporaryName]],
  );
  const input = {
    ...other.common,
    generationId: id,
    temporaryName,
    ownerNonce,
    expectedDigest: listed.orphanTemporaries[0].digest,
    confirmation: true,
  };
  const live = await rejection('reconcile-temporary', input, { ...other.deps, kill: () => {} });
  assert.equal(live.error.code, 'LOCKED');
  assert.equal(existsSync(staged), true);
  const removed = await executeOperation('reconcile-temporary', input, {
    ...other.deps,
    kill: () => {
      const error = new Error('stale owner');
      error.code = 'ESRCH';
      throw error;
    },
  });
  assert.equal(removed.result.status, 'removed');
  assert.equal(existsSync(staged), false);

  // A locked marker write stages a reason-named temporary without a pid. Once its lock is gone,
  // the content cannot prove its writer stale, so reconcile fails closed as a storage mismatch.
  const locked = fixture(t);
  const lockedId = (await beginBaseline(locked)).generationId;
  const lockedNonce = 'L'.repeat(32);
  const lockedName = `.tmp-evidence-gap-${lockedId}-${lockedNonce}-${'8'.repeat(16)}`;
  const lockedContents = `${canonicalizeJson({
    schema: 1,
    kind: 'suspension-transition',
    generationId: lockedId,
    operation: 'evidence-gap',
    ownerNonce: lockedNonce,
  })}\n`;
  const lockedStaged = join(generationRoot(locked, lockedId), lockedName);
  writeFileSync(lockedStaged, lockedContents);
  const lockedListed = await inventory(locked, lockedId);
  const mismatch = await rejection(
    'reconcile-temporary',
    {
      ...locked.common,
      generationId: lockedId,
      temporaryName: lockedName,
      ownerNonce: lockedNonce,
      expectedDigest: lockedListed.orphanTemporaries[0].digest,
      confirmation: true,
    },
    {
      ...locked.deps,
      kill: () => {
        const error = new Error('stale owner');
        error.code = 'ESRCH';
        throw error;
      },
    },
  );
  assert.equal(mismatch.error.code, 'UNSAFE_STORAGE');
  assert.equal(readFileSync(lockedStaged, 'utf8'), lockedContents);
});

test('the capacity walk skips entries that vanish mid-walk and maps every other fs fault', async (t) => {
  // A concurrent packet writer publishes its temporary (link, then unlink) between another
  // writer's directory listing and its lstat. The injected fs calls reproduce that window.
  async function plant(t) {
    const fx = fixture(t);
    const { generationId } = await beginBaseline(fx);
    const reservation = await startWorkflow(fx, generationId);
    const root = generationRoot(fx, generationId);
    const file = join(
      root,
      'records',
      `.tmp-start-packet-${generationId}-${'V'.repeat(32)}-${'9'.repeat(16)}`,
    );
    writeFileSync(file, 'published by a concurrent writer\n');
    const directory = join(root, 'summaries', 'vanishing');
    mkdirSync(directory);
    writeFileSync(join(directory, 'member'), 'removed with its directory\n');
    // The helper walks the realpath of the runtime root, so match by the root-relative suffix.
    const matches = (target, planted) => target.endsWith(relative(fx.root, planted));
    return { fx, generationId, reservation, root, file, directory, matches };
  }

  await t.test('vanished file and directory', async (t) => {
    const { fx, generationId, reservation, root, file, directory, matches } = await plant(t);
    const seen = { file: false, directory: false };
    const racingDeps = {
      ...fx.deps,
      lstat: async (target, ...rest) => {
        if (matches(target, file) && existsSync(target)) {
          seen.file = true;
          rmSync(target);
        }
        return lstat(target, ...rest);
      },
      readdir: async (target, ...rest) => {
        if (matches(target, directory) && existsSync(target)) {
          seen.directory = true;
          rmSync(target, { recursive: true });
        }
        return readdir(target, ...rest);
      },
    };
    const started = await executeOperation(
      'start-packet',
      packetIdentity(fx, generationId, reservation),
      racingDeps,
    );
    assert.equal(started.result.status, 'started');
    assert.deepEqual(seen, { file: true, directory: true });
    const records = readdirSync(join(root, 'records'));
    assert.equal(
      records.includes(`${reservation.runId}.${reservation.packets[0].packetId}.timing.json`),
      true,
    );
    assert.equal(
      records.some((name) => name.startsWith('.tmp-')),
      false,
    );
  });

  await t.test('unexpected fs fault', async (t) => {
    const { fx, generationId, reservation, root, file, matches } = await plant(t);
    const faultingDeps = {
      ...fx.deps,
      lstat: async (target, ...rest) => {
        if (matches(target, file)) {
          const error = new Error('permission denied');
          error.code = 'EACCES';
          throw error;
        }
        return lstat(target, ...rest);
      },
    };
    const failed = await rejection(
      'start-packet',
      packetIdentity(fx, generationId, reservation),
      faultingDeps,
    );
    assert.equal(failed.error.code, 'UNSAFE_STORAGE');
    // The staged receipt temporary is removed; only the planted entry remains.
    assert.deepEqual(
      readdirSync(join(root, 'records')).filter((name) => name.startsWith('.tmp-')),
      [relative(join(root, 'records'), file)],
    );
    assert.equal(
      readdirSync(join(root, 'records')).some((name) => name.endsWith('.timing.json')),
      false,
    );
  });
});

test('finalize never suspends on caller errors, contention, location faults, or missing targets', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const reservation = await reserveAndFinish(fx, generationId);
  const valid = finalizeInput(fx, generationId, reservation);
  const memory = join(fx.root, '.effective-flow', 'memory.json');
  const before = snapshot(fx, generationId);

  for (const [label, input, code, arrange = () => () => {}] of [
    [
      'abandoned is not a caller status',
      { ...valid, completionStatus: 'abandoned' },
      'INVALID_PAYLOAD',
    ],
    [
      'quality fallback',
      finalizeInput(fx, generationId, reservation, {}, [
        { fallback: 'spawn-rejected', escalated: true },
      ]),
      'INVALID_PAYLOAD',
    ],
    [
      'workflow capability',
      { ...valid, workflowCapability: reservation.packets[0].packetCapability },
      'AUTHENTICATION_FAILED',
    ],
    ['lock contention', valid, 'LOCKED', () => holdLifecycleLock(fx, generationId)],
    ['missing generation', { ...valid, generationId: 'Z'.repeat(32) }, 'NOT_FOUND'],
    ['missing record', { ...valid, runId: opaqueId(77, 1) }, 'NOT_FOUND'],
    ['repository identity', { ...valid, repositoryIdentity: fx.root }, 'UNSAFE_RUNTIME_ROOT'],
    [
      'runtime migration',
      valid,
      'MIGRATION_REQUIRED',
      () => {
        const saved = readFileSync(memory);
        writeFileSync(memory, '{}\n');
        return () => writeFileSync(memory, saved);
      },
    ],
  ]) {
    const restore = arrange();
    const envelope = await rejection('finalize', input, fx.deps);
    restore();
    assert.equal(envelope.error.code, code, label);
    // The control rewrap keeps the failed runtime-root check; no other code carries details.
    if (code === 'UNSAFE_RUNTIME_ROOT') {
      assert.deepEqual(envelope.error.details, { reason: 'identity-mismatch' }, label);
    } else {
      assert.equal('details' in envelope.error, false, label);
    }
    assert.deepEqual(control(envelope), NEUTRAL, label);
    assert.deepEqual(snapshot(fx, generationId), before, label);
  }

  // Every neutral failure stays retryable.
  assert.deepEqual((await executeOperation('finalize', valid, fx.deps)).result, {
    status: 'finalized',
    runId: reservation.runId,
    packetCount: 1,
  });
  assert.equal(readState(fx, generationId).generationState, 'baseline');
  assert.equal(readSuspension(fx, generationId), null);
});

test('a mid-write finalize fault persists finalization-failed and the retry keeps the suspension', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  // A completed run whose packet has no receipt is a receipt-tagged NOT_FOUND fault.
  const reservation = await startWorkflow(fx, generationId);
  const input = finalizeInput(fx, generationId, reservation);
  const failed = await rejection('finalize', input, fx.deps);
  assert.deepEqual(failed.error, {
    code: 'NOT_FOUND',
    message: 'pilot measurement target does not exist',
    exitCode: 10,
  });
  assert.deepEqual(control(failed), ['finalization-failed', true, 'none']);
  const suspension = readSuspension(fx, generationId);
  assert.deepEqual(suspension.reasons, ['finalization-failed']);
  assert.deepEqual(suspension.affectedRecordIds, [reservation.runId]);
  assert.equal(suspension.resumeTo, 'baseline');
  assert.equal(readState(fx, generationId).generationState, 'suspended');
  const target = join(generationRoot(fx, generationId), 'records', `${reservation.runId}.json`);
  assert.equal(readJsonFile(target).kind, 'workflow-reservation');

  await timePacket(fx, generationId, reservation);
  assert.equal((await executeOperation('finalize', input, fx.deps)).result.status, 'finalized');
  assert.equal(readJsonFile(target).kind, 'workflow-record');
  assert.equal(readState(fx, generationId).generationState, 'suspended');
  assert.deepEqual(readSuspension(fx, generationId), suspension);

  // Storage and write faults take the same path.
  for (const [label, code, arrange] of [
    [
      'unsafe record entry',
      'UNSAFE_STORAGE',
      (other, id, run) => {
        const record = join(generationRoot(other, id), 'records', `${run.runId}.json`);
        renameSync(record, join(other.root, 'moved.json'));
        symlinkSync(join(other.root, 'moved.json'), record);
        return () => {};
      },
    ],
    [
      'record write',
      'WRITE_FAILED',
      (other, id) => {
        const records = join(generationRoot(other, id), 'records');
        chmodSync(records, 0o500);
        return () => existsSync(records) && chmodSync(records, 0o700);
      },
    ],
  ]) {
    await t.test(
      label,
      { skip: code === 'WRITE_FAILED' && SKIP_UNLESS_WRITE_DENIED },
      async (t) => {
        const other = fixture(t);
        const id = (await beginBaseline(other)).generationId;
        const run = await reserveAndFinish(other, id);
        const restore = arrange(other, id, run);
        t.after(restore);
        const envelope = await rejection('finalize', finalizeInput(other, id, run), other.deps);
        restore();
        assert.equal(envelope.error.code, code);
        assert.deepEqual(control(envelope), ['finalization-failed', true, 'none']);
        assert.deepEqual(readSuspension(other, id).reasons, ['finalization-failed']);
        assert.deepEqual(readSuspension(other, id).affectedRecordIds, [run.runId]);
      },
    );
  }
});

test('finalize capacity exhaustion suspends exactly once through the capacity handler', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const reservation = await reserveAndFinish(fx, generationId);
  const generation = generationRoot(fx, generationId);
  const padding = join(generation, 'summaries', 'capacity-padding');
  writeFileSync(padding, '');
  truncateSync(
    padding,
    PILOT_MEASUREMENT_PROTOCOL.limits.maxRawGenerationBytes - treeBytes(generation),
  );
  const envelope = await rejection(
    'finalize',
    finalizeInput(fx, generationId, reservation),
    fx.deps,
  );
  assert.equal(envelope.error.code, 'CAPACITY_EXHAUSTED');
  assert.deepEqual(control(envelope), ['capacity-exhausted', true, 'none']);
  // Not finalization-failed, and no affected run: the finalize wrapper passed it through.
  const suspension = readSuspension(fx, generationId);
  assert.deepEqual(suspension.reasons, ['capacity-exhausted']);
  assert.deepEqual(suspension.affectedRecordIds, []);
  assert.equal(
    readJsonFile(join(generation, 'records', `${reservation.runId}.json`)).kind,
    'workflow-reservation',
  );
});

test('an aborted run rejects a caller outcome for a packet that never started', async (t) => {
  const fx = portableFastFixture(t);
  const { generationId } = await beginBaseline(fx);
  writeState(fx, generationId, {
    generationState: 'active',
    activatedAt: new Date(fx.clock.wallMs).toISOString(),
  });
  const reservation = await startWorkflow(fx, generationId, [
    packetReservation('fast'),
    packetReservation('fast'),
  ]);
  await executeOperation(
    'start-packet',
    packetIdentity(fx, generationId, reservation, reservation.packets[1]),
    fx.deps,
  );
  const before = snapshot(fx, generationId);
  for (const [label, packet] of [
    ['fallback', { fallback: 'spawn-rejected', escalated: true, costProxy: null }],
    ['cost', { costProxy: { kind: 'executor-unit', unit: 'microcredit', value: '1' } }],
  ]) {
    const envelope = await rejection(
      'finalize',
      finalizeInput(fx, generationId, reservation, { completionStatus: 'aborted' }, [
        packet,
        { costProxy: null },
      ]),
      fx.deps,
    );
    assert.equal(envelope.error.code, 'INVALID_PAYLOAD', label);
    assert.deepEqual(control(envelope), NEUTRAL, label);
    assert.deepEqual(snapshot(fx, generationId), before, label);
  }

  // The same outcome is legal on the packet that did start.
  await executeOperation(
    'finalize',
    finalizeInput(fx, generationId, reservation, { completionStatus: 'aborted' }, [
      { costProxy: null },
      { fallback: 'spawn-rejected', escalated: true, costProxy: null },
    ]),
    fx.deps,
  );
  const record = readJsonFile(
    join(generationRoot(fx, generationId), 'records', `${reservation.runId}.json`),
  );
  assert.deepEqual(
    record.packets.map(({ attempt, implementationDuration, fallback, escalated, costProxy }) => ({
      attempt,
      implementationDuration,
      fallback,
      escalated,
      costProxy,
    })),
    [
      {
        attempt: 'not-started',
        implementationDuration: { status: 'unavailable' },
        fallback: 'none',
        escalated: false,
        costProxy: { status: 'unavailable' },
      },
      {
        attempt: 'started',
        implementationDuration: { status: 'unavailable' },
        fallback: 'spawn-rejected',
        escalated: true,
        costProxy: { status: 'unavailable' },
      },
    ],
  );
  assert.equal(readSuspension(fx, generationId), null);
  assert.equal((await inventory(fx, generationId)).incompleteCounts.packetTimings, 0);
});

test('reconcile-record records every packet of an abandoned run as unknown', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const reservation = await startWorkflow(fx, generationId, [
    packetReservation(),
    packetReservation(),
  ]);
  await executeOperation(
    'start-packet',
    packetIdentity(fx, generationId, reservation, reservation.packets[1]),
    fx.deps,
  );
  const current = await inventory(fx, generationId);
  assert.deepEqual(
    (
      await executeOperation(
        'reconcile-record',
        {
          ...fx.common,
          generationId,
          runId: reservation.runId,
          workflowCapability: reservation.workflowCapability,
          expectedInventoryDigest: current.inventoryDigest,
          confirmation: true,
        },
        fx.deps,
      )
    ).result,
    { status: 'abandoned', runId: reservation.runId },
  );
  const record = readJsonFile(
    join(generationRoot(fx, generationId), 'records', `${reservation.runId}.json`),
  );
  assert.equal(record.completionStatus, 'abandoned');
  assert.deepEqual(
    record.packets.map(({ attempt, implementationDuration, costProxy }) => ({
      attempt,
      implementationDuration,
      costProxy,
    })),
    Array.from({ length: 2 }, () => ({
      attempt: 'unknown',
      implementationDuration: { status: 'unavailable' },
      costProxy: { status: 'unavailable' },
    })),
  );
  assert.deepEqual((await inventory(fx, generationId)).incompleteCounts, {
    workflowRecords: 0,
    packetTimings: 0,
    gateObservations: 0,
    temporaries: 0,
  });
});

// Invariant: a receipt that proves the pre-spawn admission-changed fallback keeps an abandoned
// Fast packet out of the Fast attempts instead of recording it as an unverified Fast spawn.
test('reconcile-record keeps an admission-changed receipt as that fallback', async (t) => {
  const fx = portableFastFixture(t);
  const { generationId } = await beginBaseline(fx);
  activeGeneration(fx, generationId);
  const reservation = await startWorkflow(fx, generationId, [
    packetReservation('fast'),
    packetReservation('fast'),
  ]);
  await executeOperation(
    'start-packet',
    {
      ...packetIdentity(fx, generationId, reservation, reservation.packets[0]),
      fallback: 'admission-changed',
    },
    fx.deps,
  );
  const current = await inventory(fx, generationId);
  await executeOperation(
    'reconcile-record',
    {
      ...fx.common,
      generationId,
      runId: reservation.runId,
      workflowCapability: reservation.workflowCapability,
      expectedInventoryDigest: current.inventoryDigest,
      confirmation: true,
    },
    fx.deps,
  );
  const record = readJsonFile(recordPath(fx, generationId, reservation.runId));
  assert.deepEqual(
    record.packets.map(({ attempt, fallback, escalated, modelCompliance }) => ({
      attempt,
      fallback,
      escalated,
      modelCompliance,
    })),
    [
      {
        attempt: 'unknown',
        fallback: 'admission-changed',
        escalated: false,
        modelCompliance: 'not-applicable',
      },
      { attempt: 'unknown', fallback: 'none', escalated: false, modelCompliance: 'unverified' },
    ],
  );
  assert.equal((await inventory(fx, generationId)).incompleteCounts.packetTimings, 0);
});

test('the stored-packet validator enforces attempt invariants per completion status', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const reservation = await finalizeOne(fx, generationId);
  const target = join(generationRoot(fx, generationId), 'records', `${reservation.runId}.json`);
  const original = readFileSync(target, 'utf8');
  const record = JSON.parse(original);
  const packet = record.packets[0];
  const unstarted = {
    ...packet,
    implementationDuration: { status: 'unavailable' },
    costProxy: { status: 'unavailable' },
  };
  const variant = (completionStatus, packetValue) => ({
    ...record,
    completionStatus,
    packets: [packetValue],
  });
  const withoutAttempt = { ...packet };
  delete withoutAttempt.attempt;

  for (const [label, value, valid] of [
    ['completed started', variant('completed', packet), true],
    ['failed started', variant('failed', packet), true],
    ['aborted started', variant('aborted', packet), true],
    ['aborted not-started', variant('aborted', { ...unstarted, attempt: 'not-started' }), true],
    ['failed not-started', variant('failed', { ...unstarted, attempt: 'not-started' }), true],
    ['abandoned unknown', variant('abandoned', { ...unstarted, attempt: 'unknown' }), true],
    ['missing attempt', variant('completed', withoutAttempt), false],
    ['unknown attempt value', variant('completed', { ...packet, attempt: 'skipped' }), false],
    [
      'completed not-started',
      variant('completed', { ...unstarted, attempt: 'not-started' }),
      false,
    ],
    ['completed unknown', variant('completed', { ...unstarted, attempt: 'unknown' }), false],
    ['aborted unknown', variant('aborted', { ...unstarted, attempt: 'unknown' }), false],
    ['abandoned started', variant('abandoned', packet), false],
    [
      'abandoned not-started',
      variant('abandoned', { ...unstarted, attempt: 'not-started' }),
      false,
    ],
    [
      'not-started with duration',
      variant('aborted', {
        ...unstarted,
        attempt: 'not-started',
        implementationDuration: packet.implementationDuration,
      }),
      false,
    ],
    [
      'not-started with cost',
      variant('aborted', { ...unstarted, attempt: 'not-started', costProxy: packet.costProxy }),
      false,
    ],
    [
      'unknown with duration',
      variant('abandoned', {
        ...unstarted,
        attempt: 'unknown',
        implementationDuration: packet.implementationDuration,
      }),
      false,
    ],
  ]) {
    writeFileSync(target, `${canonicalizeJson(value)}\n`);
    if (valid) {
      assert.equal((await inventory(fx, generationId)).generationStatus, 'present', label);
    } else {
      const envelope = await rejection('inventory', { ...fx.common, generationId }, fx.deps);
      assert.equal(envelope.error.code, 'INCOMPLETE_EVIDENCE', label);
    }
  }
  writeFileSync(target, original);
});

test('cohort metrics exclude not-started packets and never count unknown pilot-Fast as success', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const fast = { selectedProfile: 'fast' };
  const unstarted = { duration: null, cost: null };
  writeRecords(
    fx,
    generationId,
    [
      storedRecord(generationId, 1, [storedPacket(1, 0)]),
      storedRecord(
        generationId,
        2,
        [storedPacket(2, 0, { ...unstarted, attempt: 'not-started' })],
        {
          completionStatus: 'aborted',
        },
      ),
      storedRecord(generationId, 3, [storedPacket(3, 0, { ...unstarted, attempt: 'unknown' })], {
        completionStatus: 'abandoned',
      }),
      storedRecord(generationId, 4, [storedPacket(4, 0, { ...fast, duration: 100, cost: '10' })], {
        cohort: 'pilot',
      }),
      storedRecord(
        generationId,
        5,
        [storedPacket(5, 0, { ...fast, duration: 300, cost: '30', fallback: 'spawn-rejected' })],
        { cohort: 'pilot', completionStatus: 'failed' },
      ),
      storedRecord(
        generationId,
        6,
        [storedPacket(6, 0, { ...fast, ...unstarted, attempt: 'not-started' })],
        { cohort: 'pilot', completionStatus: 'aborted' },
      ),
      storedRecord(
        generationId,
        7,
        [storedPacket(7, 0, { ...fast, ...unstarted, attempt: 'unknown' })],
        { cohort: 'pilot', completionStatus: 'abandoned' },
      ),
      storedRecord(
        generationId,
        8,
        [storedPacket(8, 0, { eligible: false, ...unstarted, attempt: 'not-started' })],
        { cohort: 'pilot', completionStatus: 'aborted' },
      ),
      storedRecord(generationId, 9, [storedPacket(9, 0, { eligible: false, ...unstarted })], {
        cohort: 'pilot',
        completionStatus: 'failed',
      }),
    ],
    {
      generationState: 'review',
      activatedAt: new Date(fx.clock.wallMs).toISOString(),
      reviewStartedAt: new Date(fx.clock.wallMs).toISOString(),
    },
  );
  const current = await inventory(fx, generationId);
  await executeOperation(
    'aggregate',
    { ...fx.common, generationId, expectedInventoryDigest: current.inventoryDigest },
    fx.deps,
  );
  const summaries = join(generationRoot(fx, generationId), 'summaries');
  const privateView = readJsonFile(join(summaries, 'private.json'));
  const publication = readJsonFile(join(summaries, 'publication.json'));
  assert.equal(privateView.algorithmVersion, 3);
  const fallbackOutcomes = (counts) =>
    Object.fromEntries(
      PILOT_MEASUREMENT_POLICY_PROJECTION.fallbacks.map((fallback) => [
        fallback,
        counts[fallback] ?? 0,
      ]),
    );

  const { baseline, pilot } = privateView.cohorts;
  const pick = (metrics) => ({
    attemptOutcomes: metrics.attemptOutcomes,
    packetCount: metrics.packetCount,
    eligiblePacketCount: metrics.eligiblePacketCount,
    attemptedFastCount: metrics.attemptedFastCount,
    fastWithoutEscalation: metrics.fastWithoutEscalation,
    fallbackOccurrences: metrics.fallbackOccurrences,
    fallbackOutcomes: metrics.fallbackOutcomes,
    durationContributorCount: metrics.durationContributorCount,
    durationOutcomes: metrics.durationOutcomes,
    durationMedianMs: metrics.durationMedianMs,
    costGroups: metrics.costGroups,
    costUnavailableCount: metrics.costUnavailableCount,
  });
  // Baseline: record 2 (not-started) leaves every packet field; record 3 (unknown) counts in the
  // packet, eligibility, and cost-unavailable counts but not in duration or cost groups.
  assert.deepEqual(pick(baseline), {
    attemptOutcomes: { started: 1, 'not-started': 1, unknown: 1 },
    packetCount: 2,
    eligiblePacketCount: 2,
    attemptedFastCount: 0,
    fastWithoutEscalation: null,
    fallbackOccurrences: 0,
    fallbackOutcomes: fallbackOutcomes({ none: 2 }),
    durationContributorCount: 1,
    durationOutcomes: { available: 1, unavailable: 0 },
    durationMedianMs: { numerator: '100', denominator: '1' },
    costGroups: {
      'executor-unit:microcredit': { count: 1, median: { numerator: '10', denominator: '1' } },
    },
    costUnavailableCount: 1,
  });
  // Pilot: the unknown Fast packet (record 7) is attempted Fast but never a success, so the rate
  // is 1/3 rather than 2/3; the not-started Fast packet (record 6) and the not-started Quality
  // packet (record 8) are excluded everywhere; record 9 is a started packet without a duration.
  assert.deepEqual(pick(pilot), {
    attemptOutcomes: { started: 3, 'not-started': 2, unknown: 1 },
    packetCount: 4,
    eligiblePacketCount: 3,
    attemptedFastCount: 3,
    fastWithoutEscalation: { numerator: '1', denominator: '3' },
    fallbackOccurrences: 1,
    fallbackOutcomes: fallbackOutcomes({ none: 3, 'spawn-rejected': 1 }),
    durationContributorCount: 2,
    durationOutcomes: { available: 2, unavailable: 1 },
    durationMedianMs: { numerator: '200', denominator: '1' },
    costGroups: {
      'executor-unit:microcredit': { count: 2, median: { numerator: '20', denominator: '1' } },
    },
    costUnavailableCount: 1,
  });

  // attemptOutcomes stays in the private decision view only.
  assert.equal(publication.cohorts.pilot.suppressed, false);
  assert.doesNotMatch(JSON.stringify(publication), /attemptOutcomes/);
});

test('start-gate-observation records nothing when admission is closed', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const closed = {
    status: 'not-recorded',
    reason: 'admission-closed',
    pilotControlOutcome: 'none',
  };
  const before = snapshot(fx, generationId);
  assert.deepEqual(
    (
      await executeOperation(
        'start-gate-observation',
        gateInput(fx, generationId, 'active'),
        fx.deps,
      )
    ).result,
    closed,
  );
  assert.deepEqual(snapshot(fx, generationId), before);

  // A marker is only visible under the lock, as after a concurrent activation or suspension.
  writeMarker(fx, generationId, 'evidence-gap');
  const marked = snapshot(fx, generationId);
  assert.deepEqual(
    (await executeOperation('start-gate-observation', gateInput(fx, generationId), fx.deps)).result,
    closed,
  );
  assert.deepEqual(snapshot(fx, generationId), marked);
  assert.equal(readSuspension(fx, generationId), null);
});

// Invariant: only lifecycle-lock contention is busy; open records, packet timings, and other
// observations overlap with a new observation, which flags every open workflow reservation.
test('start-gate-observation reports busy only for a held lock and finalize under a lock never suspends', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const busy = { status: 'not-recorded', reason: 'busy', pilotControlOutcome: 'none' };
  const startObservation = () =>
    executeOperation('start-gate-observation', gateInput(fx, generationId), fx.deps);
  const assertBusy = async (label) => {
    const before = snapshot(fx, generationId);
    assert.deepEqual((await startObservation()).result, busy, label);
    assert.deepEqual(snapshot(fx, generationId), before, label);
  };

  const release = holdLifecycleLock(fx, generationId);
  await assertBusy('held lock');
  release();
  const reservation = await startWorkflow(fx, generationId);
  const reservationPath = join(
    generationRoot(fx, generationId),
    'records',
    `${reservation.runId}.json`,
  );
  assert.equal(readJsonFile(reservationPath).overlapFlag, false);
  await executeOperation('start-packet', packetIdentity(fx, generationId, reservation), fx.deps);
  const overlapping = (await startObservation()).result;
  assert.equal(overlapping.status, 'reserved');
  assert.equal(readJsonFile(reservationPath).overlapFlag, true);
  const observationPath = join(
    generationRoot(fx, generationId),
    'gate-observations',
    `${overlapping.observationId}.json`,
  );
  assert.equal(Object.hasOwn(readJsonFile(observationPath), 'overlapFlag'), false);
  await executeOperation(
    'finalize-gate-observation',
    finalizeGateInput(fx, generationId, overlapping),
    fx.deps,
  );
  await executeOperation(
    'finish-packet',
    { ...packetIdentity(fx, generationId, reservation), modelCompliance: 'not-applicable' },
    fx.deps,
  );
  await executeOperation('finalize', finalizeInput(fx, generationId, reservation), fx.deps);
  assert.equal(readJsonFile(reservationPath).overlapped, true);
  const observation = (await startObservation()).result;
  assert.equal(observation.status, 'reserved');
  // A second observation beside an open one is reserved too.
  const second = (await startObservation()).result;
  assert.equal(second.status, 'reserved');
  await executeOperation(
    'finalize-gate-observation',
    finalizeGateInput(fx, generationId, second),
    fx.deps,
  );

  const finalizeObservation = finalizeGateInput(fx, generationId, observation);
  const unlock = holdLifecycleLock(fx, generationId);
  const before = snapshot(fx, generationId);
  for (const [label, input, code] of [
    ['lock contention', finalizeObservation, 'LOCKED'],
    // The helper authenticates from its own capability file, so a supplied capability is a key
    // outside the closed schema.
    [
      'capability',
      { ...finalizeObservation, capability: reservation.workflowCapability },
      'INVALID_PAYLOAD',
    ],
    ['payload', { ...finalizeObservation, terminalOutcome: 'unknown-outcome' }, 'INVALID_PAYLOAD'],
    ['missing generation', { ...finalizeObservation, generationId: 'Z'.repeat(32) }, 'NOT_FOUND'],
  ]) {
    if (label === 'capability') unlock();
    const envelope = await rejection('finalize-gate-observation', input, fx.deps);
    assert.equal(envelope.error.code, code, label);
    assert.deepEqual(control(envelope), NEUTRAL, label);
    assert.equal(readSuspension(fx, generationId), null, label);
    assert.equal(existsSync(markerPath(fx, generationId)), false, label);
  }
  assert.deepEqual(
    snapshot(fx, generationId).filter(([name]) => !name.startsWith('locks')),
    before.filter(([name]) => !name.startsWith('locks')),
  );
  assert.equal(
    (await executeOperation('finalize-gate-observation', finalizeObservation, fx.deps)).result
      .status,
    'finalized',
  );
  assert.equal((await startObservation()).result.status, 'reserved');
});

test('invalid members and orphan temporaries still suspend a gate observation with evidence-gap', async (t) => {
  for (const [label, arrange] of [
    [
      'invalid member beside an open run',
      async (fx, generationId) => {
        await startWorkflow(fx, generationId);
        writeFileSync(join(generationRoot(fx, generationId), 'records', 'unknown.json'), '{}\n');
      },
    ],
    [
      'orphan temporary',
      async (fx, generationId) => writeFileSync(orphanTemporary(fx, generationId), 'x'),
    ],
  ]) {
    await t.test(label, async (t) => {
      const fx = fixture(t);
      const { generationId } = await beginBaseline(fx);
      await arrange(fx, generationId);
      const envelope = await rejection(
        'start-gate-observation',
        gateInput(fx, generationId),
        fx.deps,
      );
      assert.equal(envelope.error.code, 'INCOMPLETE_EVIDENCE');
      assert.deepEqual(control(envelope), ['evidence-gap', true, 'none']);
      assert.deepEqual(readSuspension(fx, generationId).reasons, ['evidence-gap']);
      assert.equal(readState(fx, generationId).generationState, 'suspended');
      assert.deepEqual(
        readdirSync(join(generationRoot(fx, generationId), 'gate-observations')),
        [],
      );
    });
  }
});

function activeGeneration(fx, generationId) {
  writeState(fx, generationId, {
    generationState: 'active',
    activatedAt: new Date(fx.clock.wallMs).toISOString(),
  });
}

function recordPath(fx, generationId, runId) {
  return join(generationRoot(fx, generationId), 'records', `${runId}.json`);
}

function timingPath(fx, generationId, reservation, packet = reservation.packets[0]) {
  return join(
    generationRoot(fx, generationId),
    'records',
    `${reservation.runId}.${packet.packetId}.timing.json`,
  );
}

// Invariant: records overlap freely and finalize with `overlapped: true` without referencing each
// other, while a Fast spawn under a foreign incomplete record fails closed with ADMISSION_CHANGED,
// consumes no Fast attempt, and runs as its admission-changed Quality fallback.
test('overlapping records finalize as overlapped and a foreign record closes Fast admission', async (t) => {
  const fx = portableFastFixture(t);
  const { generationId } = await beginBaseline(fx);
  activeGeneration(fx, generationId);
  const first = await startWorkflow(fx, generationId, [packetReservation('fast')]);
  const second = await startWorkflow(fx, generationId, [packetReservation('fast')]);
  assert.equal(second.status, 'reserved');

  const identity = packetIdentity(fx, generationId, first);
  const closed = await rejection('start-packet', identity, fx.deps);
  assert.equal(closed.error.code, 'ADMISSION_CHANGED');
  assert.equal(existsSync(timingPath(fx, generationId, first)), false);
  assert.equal(
    (await rejection('start-packet', { ...identity, fallback: 'spawn-rejected' }, fx.deps)).error
      .code,
    'INVALID_PAYLOAD',
  );

  const fallback = { ...identity, fallback: 'admission-changed' };
  assert.deepEqual((await executeOperation('start-packet', fallback, fx.deps)).result, {
    status: 'started',
    runId: first.runId,
    packetId: identity.packetId,
    fallback: 'admission-changed',
  });
  // The fallback receipt is not the Fast attempt: retrying the Fast start cannot adopt it.
  assert.equal((await rejection('start-packet', identity, fx.deps)).error.code, 'INVALID_STATE');
  assert.equal(
    (await rejection('finish-packet', { ...identity, modelCompliance: 'verified' }, fx.deps)).error
      .code,
    'INVALID_PAYLOAD',
  );
  await executeOperation(
    'finish-packet',
    { ...identity, modelCompliance: 'not-applicable' },
    fx.deps,
  );
  assert.equal(
    (await rejection('finalize', finalizeInput(fx, generationId, first), fx.deps)).error.code,
    'INVALID_PAYLOAD',
  );
  await executeOperation(
    'finalize',
    finalizeInput(fx, generationId, first, {}, [
      { fallback: 'admission-changed', escalated: false },
    ]),
    fx.deps,
  );
  const firstRecord = readJsonFile(recordPath(fx, generationId, first.runId));
  assert.equal(firstRecord.overlapped, true);
  assert.deepEqual(
    [
      firstRecord.packets[0].selectedProfile,
      firstRecord.packets[0].fallback,
      firstRecord.packets[0].escalated,
      firstRecord.packets[0].modelCompliance,
    ],
    ['fast', 'admission-changed', false, 'not-applicable'],
  );
  for (const field of ['ownerSalt', 'ownerDigest', 'reservedAt', 'overlapFlag']) {
    assert.equal(Object.hasOwn(firstRecord, field), false, field);
  }
  assert.doesNotMatch(JSON.stringify(firstRecord), new RegExp(second.runId));

  // With the foreign record closed, the second run's Fast spawn is admitted, and an open gate
  // observation does not close admission.
  const observation = (
    await executeOperation('start-gate-observation', gateInput(fx, generationId, 'active'), fx.deps)
  ).result;
  assert.equal(observation.status, 'reserved');
  const secondIdentity = packetIdentity(fx, generationId, second);
  assert.equal(
    (await executeOperation('start-packet', secondIdentity, fx.deps)).result.fallback,
    'none',
  );
  assert.equal(
    (
      await rejection(
        'finish-packet',
        { ...secondIdentity, modelCompliance: 'not-applicable' },
        fx.deps,
      )
    ).error.code,
    'INVALID_PAYLOAD',
  );
  await executeOperation(
    'finish-packet',
    { ...secondIdentity, modelCompliance: 'unverified' },
    fx.deps,
  );
  await executeOperation('finalize', finalizeInput(fx, generationId, second), fx.deps);
  const secondRecord = readJsonFile(recordPath(fx, generationId, second.runId));
  assert.equal(secondRecord.overlapped, true);
  assert.equal(secondRecord.packets[0].modelCompliance, 'unverified');
  await executeOperation(
    'finalize-gate-observation',
    finalizeGateInput(fx, generationId, observation),
    fx.deps,
  );

  // A run alone from start to finalize is not overlapped.
  const alone = await reserveAndFinish(fx, generationId, 'fast');
  await executeOperation('finalize', finalizeInput(fx, generationId, alone), fx.deps);
  assert.equal(readJsonFile(recordPath(fx, generationId, alone.runId)).overlapped, false);
});

// Invariant: a suspension closes Fast admission at the spawn without consuming a Fast attempt.
test('a suspension after the reservation turns a Fast start into ADMISSION_CHANGED', async (t) => {
  const fx = portableFastFixture(t);
  const { generationId } = await beginBaseline(fx);
  activeGeneration(fx, generationId);
  const reservation = await startWorkflow(fx, generationId, [packetReservation('fast')]);
  await executeOperation(
    'suspend',
    { ...fx.common, generationId, pilotControlOutcome: 'evidence-gap', affectedRecordIds: [] },
    fx.deps,
  );
  const identity = packetIdentity(fx, generationId, reservation);
  assert.equal(
    (await rejection('start-packet', identity, fx.deps)).error.code,
    'ADMISSION_CHANGED',
  );
  assert.equal(existsSync(timingPath(fx, generationId, reservation)), false);
  assert.equal(
    (
      await executeOperation(
        'start-packet',
        { ...identity, fallback: 'admission-changed' },
        fx.deps,
      )
    ).result.status,
    'started',
  );
});

// Invariant: foreign leftover evidence closes Fast admission at the spawn without consuming a Fast
// attempt: a timing receipt a terminal record kept because its finalize faulted before removing
// it, or an orphan temporary. The run's own timing receipts, a temporary of a held lock, and an
// open gate observation do not close it.
test('a foreign leftover receipt or orphan temporary turns a Fast start into ADMISSION_CHANGED', async (t) => {
  const fx = portableFastFixture(t);
  const { generationId } = await beginBaseline(fx);
  activeGeneration(fx, generationId);
  const peer = await reserveAndFinish(fx, generationId, 'fast');
  const leftover = timingPath(fx, generationId, peer);
  const leftoverBytes = readFileSync(leftover);
  await executeOperation('finalize', finalizeInput(fx, generationId, peer), fx.deps);
  assert.equal(readJsonFile(recordPath(fx, generationId, peer.runId)).kind, 'workflow-record');

  const reservation = await startWorkflow(fx, generationId, [
    packetReservation('fast'),
    packetReservation('fast'),
  ]);
  const own = packetIdentity(fx, generationId, reservation, reservation.packets[0]);
  assert.equal((await executeOperation('start-packet', own, fx.deps)).result.fallback, 'none');
  const identity = packetIdentity(fx, generationId, reservation, reservation.packets[1]);
  const target = timingPath(fx, generationId, reservation, reservation.packets[1]);
  const closedBy = async (label, plant) => {
    const remove = plant();
    const before = snapshot(fx, generationId);
    const envelope = await rejection('start-packet', identity, fx.deps);
    assert.equal(envelope.error.code, 'ADMISSION_CHANGED', label);
    assert.equal(existsSync(target), false, label);
    assert.deepEqual(snapshot(fx, generationId), before, label);
    remove();
  };
  // The peer's finalize persisted its record but faulted before removing its timing receipt.
  await closedBy('leftover receipt', () => {
    writeFileSync(leftover, leftoverBytes);
    return () => rmSync(leftover);
  });
  await closedBy('orphan temporary', () => {
    const temporary = orphanTemporary(fx, generationId);
    writeFileSync(temporary, 'x');
    return () => rmSync(temporary);
  });

  // A temporary whose owner lock is held is a concurrent packet write, not a leftover; with it, the
  // run's own receipt, and an open gate observation present, the Fast spawn is admitted.
  const observation = (
    await executeOperation('start-gate-observation', gateInput(fx, generationId, 'active'), fx.deps)
  ).result;
  assert.equal(observation.status, 'reserved');
  const lockNonce = 'L'.repeat(32);
  const lock = join(generationRoot(fx, generationId), 'locks', `packet-${'P'.repeat(32)}.lock`);
  writeFileSync(
    lock,
    canonicalizeJson({
      schema: 1,
      operation: 'finish-packet',
      generationId,
      ownerPid: process.pid,
      nonce: lockNonce,
    }),
  );
  const live = join(
    generationRoot(fx, generationId),
    'records',
    `.tmp-finish-packet-${generationId}-${lockNonce}-${'0'.repeat(16)}`,
  );
  writeFileSync(live, 'x');
  assert.deepEqual((await executeOperation('start-packet', identity, fx.deps)).result, {
    status: 'started',
    runId: reservation.runId,
    packetId: identity.packetId,
    fallback: 'none',
  });
  assert.equal(readJsonFile(target).fallback, 'none');
  rmSync(live);
  rmSync(lock);
});

// Invariant: a start-packet re-sent after a lost response precedes the spawn, so it acknowledges
// the Fast receipt only while Fast admission is still open. Once another run reserved, the re-send
// fails ADMISSION_CHANGED with nothing written, and the admission-changed re-send replaces the
// unspawned Fast receipt, so finalize accepts the matching fallback.
test('a re-sent Fast start-packet rechecks admission and converts to admission-changed', async (t) => {
  const fx = portableFastFixture(t);
  const { generationId } = await beginBaseline(fx);
  activeGeneration(fx, generationId);
  const reservation = await startWorkflow(fx, generationId, [packetReservation('fast')]);
  const identity = packetIdentity(fx, generationId, reservation);
  const fallback = { ...identity, fallback: 'admission-changed' };
  const target = timingPath(fx, generationId, reservation);
  const sent = { status: 'started', runId: reservation.runId, packetId: identity.packetId };
  // The first response is lost; admission is still open, so the identical re-send is acknowledged.
  await executeOperation('start-packet', identity, fx.deps);
  const fast = readFileSync(target);
  assert.deepEqual((await executeOperation('start-packet', identity, fx.deps)).result, {
    ...sent,
    fallback: 'none',
  });
  assert.deepEqual(readFileSync(target), fast);

  // Another run reserves before the re-send: the first child must not start Fast.
  const foreign = await startWorkflow(fx, generationId, [packetReservation('fast')]);
  const before = snapshot(fx, generationId);
  assert.equal(
    (await rejection('start-packet', identity, fx.deps)).error.code,
    'ADMISSION_CHANGED',
  );
  assert.deepEqual(snapshot(fx, generationId), before);

  // The foreign run ends before the fallback re-send, so admission reopens: the caller already saw
  // the refusal, and the Quality fallback is still accepted.
  rmSync(recordPath(fx, generationId, foreign.runId));
  fx.clock.wallMs += 50;
  fx.clock.monotonicNs += 50_000_000n;
  assert.deepEqual((await executeOperation('start-packet', fallback, fx.deps)).result, {
    ...sent,
    fallback: 'admission-changed',
  });
  const converted = readJsonFile(target);
  assert.equal(converted.fallback, 'admission-changed');
  assert.equal(converted.status, 'started');
  assert.equal(converted.startWallMs, fx.clock.wallMs, 'the Quality start times the real spawn');
  // A lost conversion response is re-sent as is; the Fast start can no longer adopt the receipt.
  assert.deepEqual((await executeOperation('start-packet', fallback, fx.deps)).result, {
    ...sent,
    fallback: 'admission-changed',
  });
  assert.equal((await rejection('start-packet', identity, fx.deps)).error.code, 'INVALID_STATE');

  await executeOperation(
    'finish-packet',
    { ...identity, modelCompliance: 'not-applicable' },
    fx.deps,
  );
  assert.equal(
    (await rejection('finalize', finalizeInput(fx, generationId, reservation), fx.deps)).error.code,
    'INVALID_PAYLOAD',
  );
  await executeOperation(
    'finalize',
    finalizeInput(fx, generationId, reservation, {}, [
      { fallback: 'admission-changed', escalated: false },
    ]),
    fx.deps,
  );
  const stored = readJsonFile(recordPath(fx, generationId, reservation.runId)).packets[0];
  assert.deepEqual(
    [stored.selectedProfile, stored.fallback, stored.escalated],
    ['fast', 'admission-changed', false],
  );
  assert.equal(existsSync(target), false);
});

// Invariant: a lock staging file closes Fast admission once the writer its staged record names is
// provably gone (or no valid record names one), and a live writer's staging file, a concurrent
// lock acquisition, does not.
test('an orphaned lock staging file closes Fast admission and a live one does not', async (t) => {
  const fx = portableFastFixture(t);
  const { generationId } = await beginBaseline(fx);
  activeGeneration(fx, generationId);
  const reservation = await startWorkflow(fx, generationId, [packetReservation('fast')]);
  const identity = packetIdentity(fx, generationId, reservation);
  const target = timingPath(fx, generationId, reservation);
  const nonce = 'S'.repeat(32);
  const staged = join(
    generationRoot(fx, generationId),
    'locks',
    `.tmp-finish-packet-${generationId}-${nonce}-${'1'.repeat(16)}`,
  );
  const stage = (ownerPid) =>
    writeFileSync(
      staged,
      `${canonicalizeJson({ schema: 1, operation: 'finish-packet', generationId, ownerPid, nonce })}\n`,
    );
  const goneOwner = 2_147_483_647;
  const probed = [];
  const deps = {
    ...fx.deps,
    kill: (pid, signal) => {
      probed.push(pid);
      if (pid !== goneOwner) return process.kill(pid, signal);
      throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
    },
  };

  stage(goneOwner);
  const before = snapshot(fx, generationId);
  assert.equal((await rejection('start-packet', identity, deps)).error.code, 'ADMISSION_CHANGED');
  assert.ok(probed.includes(goneOwner), 'the staged writer is probed');
  assert.deepEqual(snapshot(fx, generationId), before);
  // A staging file without a valid record cannot prove a live writer.
  writeFileSync(staged, 'x');
  assert.equal((await rejection('start-packet', identity, deps)).error.code, 'ADMISSION_CHANGED');
  assert.equal(existsSync(target), false);

  stage(process.pid);
  assert.deepEqual((await executeOperation('start-packet', identity, deps)).result, {
    status: 'started',
    runId: reservation.runId,
    packetId: identity.packetId,
    fallback: 'none',
  });
  rmSync(staged);
});

// Invariant: portable Fast needs the harness qualified in the generation snapshot and the snapshot's
// Fast-mapping identity equal to the installed record's; an absent, malformed, unqualified, or
// unproven record or an identity mismatch is PROFILE_UNAVAILABLE.
test('portable Fast requires a qualified snapshot whose identity matches the installed record', async (t) => {
  const identity = 'a'.repeat(64);
  const installed = writeQualification(t, [
    qualificationRecord('claude', 'qualified', identity),
    qualificationRecord('codex', 'unproven', 'b'.repeat(64)),
  ]);
  const fx = fixture(t);
  fx.deps.harnessQualificationPath = installed;
  const { generationId } = await beginBaseline(fx);
  const view = await inventory(fx, generationId);
  assert.equal(view.qualification.installed.status, 'available');
  assert.deepEqual(view.qualification.snapshot, view.qualification.installed);
  activeGeneration(fx, generationId);

  const reservation = (
    await executeOperation(
      'start',
      {
        ...fx.common,
        generationId,
        configState: 'enabled',
        workflow: 'refactor',
        harnessFamily: 'claude',
        installKind: 'portable',
        packets: [packetReservation('fast')],
      },
      fx.deps,
    )
  ).result;
  assert.equal(reservation.status, 'reserved');
  const unavailable = async (operation, input, deps, label) =>
    assert.equal(
      (await rejection(operation, input, deps)).error.code,
      'PROFILE_UNAVAILABLE',
      label,
    );
  const startInput = (harnessFamily) => ({
    ...fx.common,
    generationId,
    configState: 'enabled',
    workflow: 'build',
    harnessFamily,
    installKind: 'portable',
    packets: [packetReservation('fast')],
  });
  await unavailable('start', startInput('codex'), fx.deps, 'unproven harness');

  const changed = writeQualification(t, [
    qualificationRecord('claude', 'qualified', 'c'.repeat(64)),
  ]);
  const malformedPath = writeQualification(t, []);
  writeFileSync(malformedPath, '{"schemaVersion":1,"records":[{}]}\n');
  for (const [label, path] of [
    ['identity mismatch', changed],
    ['malformed record', malformedPath],
    ['absent record', join(fx.root, 'missing-qualification.json')],
  ]) {
    const deps = { ...fx.deps, harnessQualificationPath: path };
    await unavailable('start', startInput('claude'), deps, label);
    await unavailable(
      'start-packet',
      packetIdentity(fx, generationId, reservation),
      deps,
      `${label} at the spawn`,
    );
  }
  // A PROFILE_UNAVAILABLE spawn takes the same re-send path as ADMISSION_CHANGED: the packet
  // starts as its admission-changed Quality fallback without a qualification check.
  assert.equal(
    (
      await executeOperation(
        'start-packet',
        { ...packetIdentity(fx, generationId, reservation), fallback: 'admission-changed' },
        { ...fx.deps, harnessQualificationPath: changed },
      )
    ).result.fallback,
    'admission-changed',
  );

  // A generation that began without an installed qualification never admits portable Fast.
  const other = fixture(t);
  const { generationId: unqualified } = await beginBaseline(other);
  assert.deepEqual((await inventory(other, unqualified)).qualification.snapshot, {
    status: 'unavailable',
  });
  activeGeneration(other, unqualified);
  await unavailable(
    'start',
    { ...startInput('claude'), ...other.common, generationId: unqualified },
    { ...other.deps, harnessQualificationPath: installed },
    'harness not qualified in the snapshot',
  );

  // A snapshot whose probe found the harness `unqualified` never admits portable Fast either.
  const refused = fixture(t);
  refused.deps.harnessQualificationPath = writeQualification(t, [
    qualificationRecord('claude', 'unqualified', identity),
  ]);
  const { generationId: refusedId } = await beginBaseline(refused);
  activeGeneration(refused, refusedId);
  await unavailable(
    'start',
    { ...startInput('claude'), ...refused.common, generationId: refusedId },
    refused.deps,
    'unqualified harness',
  );
});

// Invariant: a run iterate delegated records correction-pass on every packet, selects Quality, and
// counts toward no minimum; mixing it with another first reason is rejected.
test('correction-pass reserves Quality on every packet and counts toward no minimum', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const correction = {
    selectedProfile: 'quality',
    wouldBeFastEligible: false,
    gate: { eligibility: 'excluded', firstReason: 'correction-pass' },
  };
  assert.equal(
    (
      await rejection(
        'start',
        {
          ...fx.common,
          generationId,
          configState: 'enabled',
          workflow: 'fix',
          harnessFamily: 'claude',
          installKind: 'portable',
          packets: [correction, packetReservation()],
        },
        fx.deps,
      )
    ).error.code,
    'INVALID_PAYLOAD',
  );
  assert.equal(
    (await startWorkflow(fx, generationId, [correction, correction])).status,
    'reserved',
  );
});

// Invariant: Fast packets whose spawn ran on another model (mismatch) and admission-changed
// fallbacks leave every attempted-Fast metric; mismatch and unverified are counted separately.
test('model-compliance mismatch and admission-changed packets leave the Fast metrics', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const fast = { selectedProfile: 'fast' };
  const pilot = { cohort: 'pilot' };
  writeRecords(
    fx,
    generationId,
    [
      storedRecord(generationId, 1, [storedPacket(1, 0, { ...fast })], pilot),
      storedRecord(
        generationId,
        2,
        [storedPacket(2, 0, { ...fast, modelCompliance: 'unverified', duration: 300 })],
        pilot,
      ),
      storedRecord(
        generationId,
        3,
        [storedPacket(3, 0, { ...fast, modelCompliance: 'mismatch', duration: 900 })],
        { ...pilot, overlapped: true },
      ),
      storedRecord(
        generationId,
        4,
        [storedPacket(4, 0, { ...fast, fallback: 'admission-changed', duration: 900 })],
        { ...pilot, overlapped: true },
      ),
      storedRecord(generationId, 5, [
        storedPacket(5, 0, { eligible: false, reason: 'correction-pass' }),
      ]),
    ],
    {
      generationState: 'review',
      activatedAt: new Date(fx.clock.wallMs).toISOString(),
      reviewStartedAt: new Date(fx.clock.wallMs).toISOString(),
    },
  );
  const current = await inventory(fx, generationId);
  await executeOperation(
    'aggregate',
    { ...fx.common, generationId, expectedInventoryDigest: current.inventoryDigest },
    fx.deps,
  );
  const privateView = readJsonFile(
    join(generationRoot(fx, generationId), 'summaries', 'private.json'),
  );
  const { pilot: metrics, baseline } = privateView.cohorts;
  assert.equal(metrics.attemptedFastCount, 2);
  assert.deepEqual(metrics.fastWithoutEscalation, { numerator: '1', denominator: '1' });
  assert.equal(metrics.fallbackOccurrences, 0);
  assert.equal(metrics.fallbackOutcomes['admission-changed'], 1);
  assert.deepEqual(metrics.modelComplianceOutcomes, {
    verified: 1,
    mismatch: 1,
    unverified: 1,
    'not-applicable': 0,
  });
  assert.equal(metrics.durationContributorCount, 3);
  assert.deepEqual(metrics.durationMedianMs, { numerator: '300', denominator: '1' });
  assert.equal(metrics.overlappedRecordCount, 2);
  assert.equal(baseline.correctionPassRecordCount, 1);
  assert.equal(baseline.countedRecordCount, 0);
  assert.equal(privateView.evaluationInputs.eligibleBaselinePackets, null);
});

// Invariant: five records per cohort meet the cohort minimum; the chronological halves are reported
// for information only and never make an evaluation input (hence Keep) unavailable, and finding
// rates divide by the records whose review ran.
test('evaluation with five records per cohort reports halves without gating Keep on them', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const withFindings = (record, critical) => ({
    ...record,
    review: { status: 'completed', severityCounts: { critical, important: 0, note: 0 } },
  });
  const baselineRecords = [1, 2, 3, 4, 5].map((ordinal) =>
    withFindings(storedRecord(generationId, ordinal, [storedPacket(ordinal, 0)]), 0),
  );
  const pilotRecords = [6, 7, 8, 9, 10].map((ordinal) =>
    withFindings(
      storedRecord(generationId, ordinal, [storedPacket(ordinal, 0, { selectedProfile: 'fast' })], {
        cohort: 'pilot',
      }),
      ordinal === 6 ? 1 : 0,
    ),
  );
  // A sixth pilot record whose review did not run stays out of the finding-rate denominator.
  const notReviewed = storedRecord(
    generationId,
    11,
    [storedPacket(11, 0, { selectedProfile: 'fast' })],
    { cohort: 'pilot' },
  );
  notReviewed.review = {
    status: 'not-run',
    severityCounts: { critical: 0, important: 0, note: 0 },
  };
  writeRecords(fx, generationId, [...baselineRecords, ...pilotRecords, notReviewed], {
    generationState: 'review',
    activatedAt: new Date(fx.clock.wallMs).toISOString(),
    reviewStartedAt: new Date(fx.clock.wallMs).toISOString(),
  });
  const current = await inventory(fx, generationId);
  const aggregate = (
    await executeOperation(
      'aggregate',
      { ...fx.common, generationId, expectedInventoryDigest: current.inventoryDigest },
      fx.deps,
    )
  ).result;
  const privateView = readJsonFile(
    join(generationRoot(fx, generationId), 'summaries', 'private.json'),
  );
  const { baseline, pilot } = privateView.cohorts;
  assert.equal(baseline.cohortMinimumMet, true);
  assert.equal(pilot.cohortMinimumMet, true);
  assert.deepEqual(baseline.ordinalHalves, {
    first: { count: 2, minimumMet: false },
    second: { count: 3, minimumMet: false },
    minimumMet: false,
  });
  assert.equal(pilot.ordinalHalves.minimumMet, false);
  assert.equal(pilot.reviewContributorCount, 5);
  assert.deepEqual(pilot.criticalFindingsPerReviewed, { numerator: '1', denominator: '5' });
  const inputs = privateView.evaluationInputs;
  for (const metric of [
    'eligibleBaselinePackets',
    'fastWithoutEscalation',
    'workflowCompletionDelta',
    'criticalReviewFindingDelta',
    'qualityCorrectionMedianDelta',
  ]) {
    assert.notEqual(inputs[metric], null, metric);
  }
  const evaluation = (
    await executeOperation(
      'evaluate',
      {
        ...fx.common,
        generationId,
        decisionDigest: aggregate.decisionDigest,
        reviewDigest: aggregate.reviewDigest,
        protocolDigest: PILOT_MEASUREMENT_PROTOCOL_DIGEST,
      },
      fx.deps,
    )
  ).result;
  const byGate = Object.fromEntries(evaluation.gates.map(({ gate, result }) => [gate, result]));
  for (const gate of [
    'baseline-sample',
    'fast-without-escalation',
    'workflow-completion-non-regression',
    'quality-correction-non-regression',
  ]) {
    assert.notEqual(byGate[gate], 'unavailable', gate);
  }
});

// Invariant: a workflow record and a gate observation can be open together; once terminal, neither
// references the other and neither carries a reservation identity field.
test('an open record and observation finalize without referencing each other or reservation identity', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const observation = (
    await executeOperation('start-gate-observation', gateInput(fx, generationId), fx.deps)
  ).result;
  assert.equal(observation.status, 'reserved');
  const run = await reserveAndFinish(fx, generationId);
  await executeOperation('finalize', finalizeInput(fx, generationId, run), fx.deps);
  await executeOperation(
    'finalize-gate-observation',
    finalizeGateInput(fx, generationId, observation),
    fx.deps,
  );
  const record = readJsonFile(recordPath(fx, generationId, run.runId));
  const observationDirectory = join(generationRoot(fx, generationId), 'gate-observations');
  const [observationFile] = readdirSync(observationDirectory);
  const terminalObservation = readJsonFile(join(observationDirectory, observationFile));
  assert.equal(terminalObservation.kind, 'gate-observation');
  const reservationFields = ['ownerSalt', 'ownerDigest', 'reservedAt', 'overlapFlag'];
  for (const [label, value] of [
    ['record', record],
    ['observation', terminalObservation],
  ]) {
    for (const field of reservationFields) {
      assert.equal(Object.hasOwn(value, field), false, `${label} must not carry ${field}`);
    }
  }
  assert.doesNotMatch(JSON.stringify(record), new RegExp(observation.observationId));
  assert.doesNotMatch(JSON.stringify(terminalObservation), new RegExp(run.runId));
});

function observationTarget(fx, generationId, observationId) {
  return join(generationRoot(fx, generationId), 'gate-observations', `${observationId}.json`);
}

// Invariant: only the portable installation creates evidence. A new native (or unknown) kind is
// INVALID_PAYLOAD at both admission points, writes nothing, and never suspends the generation, so
// the next portable run and observation are admitted.
test('a new native run or gate observation is refused without suspending the generation', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const before = snapshot(fx, generationId);
  for (const [operation, input] of [
    ['start', START_INPUT(fx, generationId)],
    ['start-gate-observation', gateInput(fx, generationId)],
    ['start-gate-observation', { ...gateInput(fx, generationId), configState: 'disabled' }],
  ]) {
    for (const installKind of ['native', 'other']) {
      const label = `${operation} ${installKind}`;
      const envelope = await rejection(operation, { ...input, installKind }, fx.deps);
      assert.equal(envelope.error.code, 'INVALID_PAYLOAD', label);
      assert.equal(readSuspension(fx, generationId), null, label);
      assert.equal(existsSync(markerPath(fx, generationId)), false, label);
      assert.deepEqual(snapshot(fx, generationId), before, label);
    }
  }
  assert.equal((await startWorkflow(fx, generationId)).status, 'reserved');
  assert.equal(
    (await executeOperation('start-gate-observation', gateInput(fx, generationId), fx.deps)).result
      .status,
    'reserved',
  );
});

// Invariant: stored evidence of a removed native installation stays readable and completable. Its
// Fast packet needs no harness qualification, and since its spawn was never observed it accepts
// only `unverified`; the terminal records keep the native kind and count in the aggregate.
test('a stored native run, Fast packet and observation can be read, completed and aggregated', async (t) => {
  const fx = portableFastFixture(t);
  const { generationId } = await beginBaseline(fx);
  const open = await startWorkflow(fx, generationId);
  storeNativeRun(recordPath(fx, generationId, open.runId));
  assert.equal((await inventory(fx, generationId)).incompleteCounts.workflowRecords, 1);
  await timePacket(fx, generationId, open);
  await executeOperation('finalize', finalizeInput(fx, generationId, open), fx.deps);

  activeGeneration(fx, generationId);
  const fast = await startWorkflow(fx, generationId, [packetReservation('fast')]);
  storeNativeRun(recordPath(fx, generationId, fast.runId));
  const observation = (
    await executeOperation('start-gate-observation', gateInput(fx, generationId, 'active'), fx.deps)
  ).result;
  const observed = observationTarget(fx, generationId, observation.observationId);
  storeNativeObservation(observed);
  const pending = await inventory(fx, generationId);
  assert.deepEqual(
    [pending.incompleteCounts.workflowRecords, pending.incompleteCounts.gateObservations],
    [1, 1],
  );

  // Without an installed qualification a portable Fast packet is PROFILE_UNAVAILABLE here.
  fx.deps.harnessQualificationPath = join(fx.root, 'absent-fast-harness-qualification.json');
  const identity = packetIdentity(fx, generationId, fast);
  assert.equal((await executeOperation('start-packet', identity, fx.deps)).result.fallback, 'none');
  for (const modelCompliance of ['verified', 'mismatch']) {
    assert.equal(
      (await rejection('finish-packet', { ...identity, modelCompliance }, fx.deps)).error.code,
      'INVALID_PAYLOAD',
      modelCompliance,
    );
  }
  await executeOperation('finish-packet', { ...identity, modelCompliance: 'unverified' }, fx.deps);
  await executeOperation('finalize', finalizeInput(fx, generationId, fast), fx.deps);
  await executeOperation(
    'finalize-gate-observation',
    finalizeGateInput(fx, generationId, observation),
    fx.deps,
  );
  for (const [target, kind] of [
    [recordPath(fx, generationId, open.runId), 'workflow-record'],
    [recordPath(fx, generationId, fast.runId), 'workflow-record'],
    [observed, 'gate-observation'],
  ]) {
    const stored = readJsonFile(target);
    assert.deepEqual([stored.kind, stored.installKind], [kind, 'native']);
  }
  const completed = readJsonFile(recordPath(fx, generationId, fast.runId)).packets[0];
  assert.deepEqual([completed.selectedProfile, completed.modelCompliance], ['fast', 'unverified']);
  assert.equal(readSuspension(fx, generationId), null);

  writeState(fx, generationId, {
    generationState: 'review',
    reviewStartedAt: new Date(fx.clock.wallMs).toISOString(),
  });
  await executeOperation(
    'aggregate',
    {
      ...fx.common,
      generationId,
      expectedInventoryDigest: (await inventory(fx, generationId)).inventoryDigest,
    },
    fx.deps,
  );
  const { baseline, pilot } = readJsonFile(
    join(generationRoot(fx, generationId), 'summaries', 'private.json'),
  ).cohorts;
  assert.deepEqual(baseline.installKindOutcomes, { native: 1, portable: 0 });
  assert.deepEqual(pilot.installKindOutcomes, { native: 1, portable: 0 });
});

// Invariant: a generation that holds native evidence can still be discarded as a whole.
test('a generation with a stored native record can be reviewed and discarded', async (t) => {
  const fx = fixture(t);
  const { generationId } = await beginBaseline(fx);
  const reservation = await reserveAndFinish(fx, generationId);
  storeNativeRun(recordPath(fx, generationId, reservation.runId));
  await executeOperation('finalize', finalizeInput(fx, generationId, reservation), fx.deps);
  await executeOperation(
    'suspend',
    { ...fx.common, generationId, pilotControlOutcome: 'evidence-gap', affectedRecordIds: [] },
    fx.deps,
  );
  await reviewAndDiscard(
    fx,
    generationId,
    (await inventory(fx, generationId)).inventoryDigest,
    PILOT_MEASUREMENT_PROTOCOL_DIGEST,
  );
  assert.equal(existsSync(generationRoot(fx, generationId)), false);
});
