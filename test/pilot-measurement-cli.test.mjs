import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  PILOT_MEASUREMENT_PROTOCOL_DIGEST,
  PILOT_MEASUREMENT_PROTOCOL_VERSION,
} from '../src/scripts/pilot-measurement-protocol.mjs';

const CLI = new URL('../src/scripts/pilot-measurement.mjs', import.meta.url);
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
};

function runCli(operation, input, options = {}) {
  return spawnSync(process.execPath, [CLI.pathname, ...operation], {
    cwd: options.cwd,
    env: GIT_ENV,
    encoding: 'utf8',
    input: typeof input === 'string' ? input : JSON.stringify(input),
  });
}

function git(root, ...args) {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', env: GIT_ENV });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function repository(t) {
  const root = mkdtempSync(join(tmpdir(), 'effective-flow-pilot-cli-'));
  git(root, 'init', '--initial-branch=main');
  writeFileSync(join(root, '.gitignore'), '.effective-flow/\n');
  writeFileSync(join(root, 'source.txt'), 'fixture\n');
  git(root, 'add', '.gitignore', 'source.txt');
  git(root, 'commit', '-m', 'fixture');
  mkdirSync(join(root, '.effective-flow'), { mode: 0o700 });
  writeFileSync(
    join(root, '.effective-flow/memory.json'),
    `${JSON.stringify({ runtimeMigration: { directory: { version: 1 } } })}\n`,
    { mode: 0o600 },
  );
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, repositoryIdentity: realpathSync(join(root, '.git')) };
}

function parseSingleEnvelope(result) {
  const lines = result.stdout.trimEnd().split('\n');
  assert.equal(lines.length, 1, `expected one stdout envelope, got ${result.stdout}`);
  return JSON.parse(lines[0]);
}

test('protocol is a positional read-only operation with one stdout envelope', () => {
  const result = runCli(['protocol'], '{}');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  const envelope = parseSingleEnvelope(result);
  assert.equal(envelope.ok, true);
  assert.equal(envelope.operation, 'protocol');
  assert.equal(envelope.protocolDigest, PILOT_MEASUREMENT_PROTOCOL_DIGEST);
  assert.equal(envelope.result.version, PILOT_MEASUREMENT_PROTOCOL_VERSION);
  assert.equal(envelope.result.digest, PILOT_MEASUREMENT_PROTOCOL_DIGEST);
});

test('operation arity and JSON shape failures use stable nonzero envelopes', () => {
  for (const [args, input, code] of [
    [[], '{}', 'INVALID_OPERATION'],
    [['protocol', 'extra'], '{}', 'INVALID_OPERATION'],
    [['unknown'], '{}', 'INVALID_OPERATION'],
    [['protocol'], '{', 'INVALID_PAYLOAD'],
    [['protocol'], '[]', 'INVALID_PAYLOAD'],
  ]) {
    const result = runCli(args, input);
    assert.equal(result.status, 2, `${args.join(' ')}: ${result.stderr}`);
    const envelope = parseSingleEnvelope(result);
    assert.equal(envelope.ok, false);
    assert.equal(envelope.error.code, code);
    assert.equal(envelope.error.exitCode, 2);
    assert.equal(result.stderr, `${code}: ${envelope.error.message}\n`);
  }
});

test('closed-schema failures never echo rejected credentials to either stream', () => {
  const secret = 'Bearer do-not-echo-super-secret';
  const result = runCli(['protocol'], { unexpected: secret });
  assert.equal(result.status, 2);
  const envelope = parseSingleEnvelope(result);
  assert.equal(envelope.error.code, 'INVALID_PAYLOAD');
  assert.doesNotMatch(result.stdout, /do-not-echo|Bearer|super-secret/);
  assert.doesNotMatch(result.stderr, /do-not-echo|Bearer|super-secret/);
});

test('oversized stdin is rejected before JSON processing with the capacity exit code', () => {
  const oversized = JSON.stringify({ value: 'x'.repeat(4 * 1024 * 1024) });
  const result = runCli(['protocol'], oversized);
  assert.equal(result.status, 6);
  const envelope = parseSingleEnvelope(result);
  assert.deepEqual(envelope.error, {
    code: 'CAPACITY_EXHAUSTED',
    message: 'pilot measurement capacity is exhausted',
    exitCode: 6,
  });
  assert.equal(result.stderr, 'CAPACITY_EXHAUSTED: pilot measurement capacity is exhausted\n');
});

// Invariant: a rejected runtime root names its failed check in the stdout envelope only; code,
// exit status, message and the stderr line stay unchanged.
test('a rejected runtime root exposes its closed reason in the stdout envelope only', (t) => {
  const fixture = repository(t);
  const nested = join(fixture.root, 'nested');
  mkdirSync(nested);
  const result = runCli(
    ['inventory'],
    { runtimeStateRoot: nested, repositoryIdentity: fixture.repositoryIdentity },
    { cwd: fixture.root },
  );
  assert.equal(result.status, 3, result.stderr);
  const envelope = parseSingleEnvelope(result);
  assert.deepEqual(envelope.error, {
    code: 'UNSAFE_RUNTIME_ROOT',
    message: 'pilot measurement runtime guard rejected the target',
    exitCode: 3,
    details: { reason: 'toplevel-mismatch' },
  });
  assert.equal(
    result.stderr,
    'UNSAFE_RUNTIME_ROOT: pilot measurement runtime guard rejected the target\n',
  );
});

test('begin-baseline performs the guarded filesystem effect and returns no raw local data', (t) => {
  const fixture = repository(t);
  const input = {
    runtimeStateRoot: fixture.root,
    repositoryIdentity: fixture.repositoryIdentity,
    configState: 'enabled',
    fastEnabled: true,
    protocolVersion: PILOT_MEASUREMENT_PROTOCOL_VERSION,
    protocolDigest: PILOT_MEASUREMENT_PROTOCOL_DIGEST,
    confirmation: true,
  };
  const result = runCli(['begin-baseline'], input, { cwd: fixture.root });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  const envelope = parseSingleEnvelope(result);
  assert.equal(envelope.ok, true);
  assert.equal(envelope.result.generationState, 'baseline');
  assert.equal(envelope.result.protocolDigest, PILOT_MEASUREMENT_PROTOCOL_DIGEST);
  assert.doesNotMatch(
    result.stdout,
    new RegExp(fixture.root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  );
  const state = join(
    fixture.root,
    '.effective-flow/model-tiering-pilot/generations',
    envelope.result.generationId,
    'state.json',
  );
  assert.equal(existsSync(state), true);
  assert.equal(JSON.parse(readFileSync(state, 'utf8')).generationState, 'baseline');
  assert.equal(git(fixture.root, 'status', '--porcelain'), '');
});

// Invariant: reservation and finalization run in separate processes, and no output stream of
// either carries the raw capability the helper keeps in its capability file.
test('the spawned CLI discovers and completes one anonymous gate observation', (t) => {
  const fixture = repository(t);
  const common = {
    runtimeStateRoot: fixture.root,
    repositoryIdentity: fixture.repositoryIdentity,
  };
  const baseline = parseSingleEnvelope(
    runCli(
      ['begin-baseline'],
      {
        ...common,
        configState: 'enabled',
        fastEnabled: true,
        protocolVersion: PILOT_MEASUREMENT_PROTOCOL_VERSION,
        protocolDigest: PILOT_MEASUREMENT_PROTOCOL_DIGEST,
        confirmation: true,
      },
      { cwd: fixture.root },
    ),
  ).result;
  const inventory = runCli(['inventory'], common, { cwd: fixture.root });
  assert.equal(inventory.status, 0, inventory.stderr);
  assert.equal(parseSingleEnvelope(inventory).result.generationId, baseline.generationId);

  const reservationResult = runCli(
    ['start-gate-observation'],
    {
      ...common,
      generationId: baseline.generationId,
      configState: 'enabled',
      generationState: 'baseline',
      mode: 'merge',
      harnessFamily: 'codex',
      installKind: 'portable',
    },
    { cwd: fixture.root },
  );
  assert.equal(reservationResult.status, 0, reservationResult.stderr);
  const reservation = parseSingleEnvelope(reservationResult).result;
  // The raw capability exists only in the helper's capability file.
  const { capability } = JSON.parse(
    readFileSync(
      join(
        fixture.root,
        '.effective-flow/pilot-observation-handles',
        baseline.generationId,
        `${reservation.observationId}.json`,
      ),
      'utf8',
    ),
  );
  assert.match(capability, /^[A-Za-z0-9_-]{32,128}$/);
  const finalized = runCli(
    ['finalize-gate-observation'],
    {
      ...common,
      generationId: baseline.generationId,
      observationId: reservation.observationId,
      terminalOutcome: 'failed',
      ciRepairCorrections: 0,
      reviewerCorrections: 0,
      conflictCorrections: 0,
      checksReported: false,
      requiredCheckCount: 'unavailable',
      requiredChecksSatisfied: 'unavailable',
    },
    { cwd: fixture.root },
  );
  assert.equal(finalized.status, 0, finalized.stderr);
  assert.equal(parseSingleEnvelope(finalized).result.status, 'finalized');
  for (const output of [
    reservationResult.stdout,
    reservationResult.stderr,
    finalized.stdout,
    finalized.stderr,
  ]) {
    assert.equal(output.includes(capability), false);
  }
});

// Invariant: the observation capability never crosses the CLI boundary; the helper keeps it and
// finalize identifies the observation by its identifiers alone (issue #813).
test('start-gate-observation keeps its capability helper-side and finalize needs no capability', (t) => {
  const fixture = repository(t);
  const common = {
    runtimeStateRoot: fixture.root,
    repositoryIdentity: fixture.repositoryIdentity,
  };
  const baseline = parseSingleEnvelope(
    runCli(
      ['begin-baseline'],
      {
        ...common,
        configState: 'enabled',
        fastEnabled: true,
        protocolVersion: PILOT_MEASUREMENT_PROTOCOL_VERSION,
        protocolDigest: PILOT_MEASUREMENT_PROTOCOL_DIGEST,
        confirmation: true,
      },
      { cwd: fixture.root },
    ),
  ).result;

  const started = runCli(
    ['start-gate-observation'],
    {
      ...common,
      generationId: baseline.generationId,
      configState: 'enabled',
      generationState: 'baseline',
      mode: 'merge',
      harnessFamily: 'codex',
      installKind: 'portable',
    },
    { cwd: fixture.root },
  );
  assert.equal(started.status, 0, started.stderr);
  const reservation = parseSingleEnvelope(started).result;
  assert.equal(Object.hasOwn(reservation, 'capability'), false);
  assert.deepEqual(Object.keys(reservation).sort(), [
    'cohort',
    'observationId',
    'ordinal',
    'status',
  ]);

  // A separate process finalizes with identifiers and terminal fields only.
  const finalized = runCli(
    ['finalize-gate-observation'],
    {
      ...common,
      generationId: baseline.generationId,
      observationId: reservation.observationId,
      terminalOutcome: 'failed',
      ciRepairCorrections: 0,
      reviewerCorrections: 0,
      conflictCorrections: 0,
      checksReported: false,
      requiredCheckCount: 'unavailable',
      requiredChecksSatisfied: 'unavailable',
    },
    { cwd: fixture.root },
  );
  assert.equal(finalized.status, 0, finalized.stderr);
  const envelope = parseSingleEnvelope(finalized);
  assert.equal(envelope.ok, true);
  assert.equal(envelope.result.status, 'finalized');
});

test('a failed mutation leaves no namespace behind', (t) => {
  const fixture = repository(t);
  const result = runCli(
    ['begin-baseline'],
    {
      runtimeStateRoot: fixture.root,
      repositoryIdentity: fixture.repositoryIdentity,
      configState: 'enabled',
      fastEnabled: true,
      protocolVersion: PILOT_MEASUREMENT_PROTOCOL_VERSION,
      protocolDigest: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
      confirmation: true,
    },
    { cwd: fixture.root },
  );
  assert.equal(result.status, 4);
  assert.equal(parseSingleEnvelope(result).error.code, 'PROTOCOL_DRIFT');
  assert.equal(existsSync(join(fixture.root, '.effective-flow/model-tiering-pilot')), false);
});

test('the spawned CLI activates without confirmation and records an incident by category', (t) => {
  const fixture = repository(t);
  const common = {
    runtimeStateRoot: fixture.root,
    repositoryIdentity: fixture.repositoryIdentity,
  };
  const { generationId } = parseSingleEnvelope(
    runCli(
      ['begin-baseline'],
      {
        ...common,
        configState: 'enabled',
        fastEnabled: true,
        protocolVersion: PILOT_MEASUREMENT_PROTOCOL_VERSION,
        protocolDigest: PILOT_MEASUREMENT_PROTOCOL_DIGEST,
        confirmation: true,
      },
      { cwd: fixture.root },
    ),
  ).result;
  const activation = {
    ...common,
    generationId,
    configState: 'enabled',
    protocolVersion: PILOT_MEASUREMENT_PROTOCOL_VERSION,
    protocolDigest: PILOT_MEASUREMENT_PROTOCOL_DIGEST,
  };
  const activate = runCli(['activate'], activation, { cwd: fixture.root });
  assert.equal(activate.status, 0, activate.stderr);
  assert.deepEqual(parseSingleEnvelope(activate), {
    ok: true,
    operation: 'activate',
    protocolDigest: PILOT_MEASUREMENT_PROTOCOL_DIGEST,
    result: {
      status: 'not-ready',
      generationId,
      generationState: 'baseline',
      unmet: ['sample'],
    },
  });
  const confirmed = runCli(
    ['activate'],
    { ...activation, confirmation: true },
    { cwd: fixture.root },
  );
  assert.equal(confirmed.status, 2);
  assert.equal(parseSingleEnvelope(confirmed).error.code, 'INVALID_PAYLOAD');

  const incident = { ...common, generationId, category: 'data-integrity', affectedRecordIds: [] };
  for (const [label, input] of [
    ['named outcome', { ...incident, pilotControlOutcome: 'critical-data-integrity-incident' }],
    ['unknown category', { ...incident, category: 'privacy' }],
  ]) {
    const rejected = runCli(['record-incident'], input, { cwd: fixture.root });
    assert.equal(rejected.status, 2, label);
    assert.deepEqual(parseSingleEnvelope(rejected), {
      ok: false,
      operation: 'record-incident',
      error: {
        code: 'INVALID_PAYLOAD',
        message: 'pilot measurement input does not match the closed schema',
        exitCode: 2,
      },
      pilotControlOutcome: 'none',
      controlStatePersisted: false,
      alert: 'none',
    });
  }

  const recorded = runCli(['record-incident'], incident, { cwd: fixture.root });
  assert.equal(recorded.status, 0, recorded.stderr);
  assert.equal(recorded.stderr, '');
  const envelope = parseSingleEnvelope(recorded);
  assert.equal(envelope.ok, true);
  assert.equal(envelope.operation, 'record-incident');
  assert.match(envelope.result.suspensionDigest, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(envelope.result, {
    generationState: 'suspended',
    suspensionDigest: envelope.result.suspensionDigest,
    pilotControlOutcome: 'critical-data-integrity-incident',
    controlStatePersisted: true,
    alert: 'none',
  });
  const suspension = JSON.parse(
    readFileSync(
      join(
        fixture.root,
        '.effective-flow/model-tiering-pilot/generations',
        generationId,
        'suspension.json',
      ),
      'utf8',
    ),
  );
  assert.deepEqual(suspension.reasons, ['critical-data-integrity-incident']);
  assert.equal(suspension.resumeTo, 'baseline');
});

// Invariant: through the real procfs probe, the reservation of a still-running session never reads
// as `dead`, and the spawned abandonment refuses it while it is fresh, with a stable envelope.
test('the spawned CLI lists an open reservation without run identity and refuses a live abandonment', (t) => {
  const fixture = repository(t);
  const common = {
    runtimeStateRoot: fixture.root,
    repositoryIdentity: fixture.repositoryIdentity,
  };
  const begun = parseSingleEnvelope(
    runCli(
      ['begin-baseline'],
      {
        ...common,
        configState: 'enabled',
        fastEnabled: true,
        protocolVersion: PILOT_MEASUREMENT_PROTOCOL_VERSION,
        protocolDigest: PILOT_MEASUREMENT_PROTOCOL_DIGEST,
        confirmation: true,
      },
      { cwd: fixture.root },
    ),
  );
  const { generationId } = begun.result;
  const started = parseSingleEnvelope(
    runCli(
      ['start'],
      {
        ...common,
        generationId,
        configState: 'enabled',
        workflow: 'build',
        harnessFamily: 'codex',
        installKind: 'portable',
        packets: [
          {
            selectedProfile: 'quality',
            wouldBeFastEligible: true,
            gate: { eligibility: 'eligible', firstReason: null },
          },
        ],
      },
      { cwd: fixture.root },
    ),
  );
  assert.equal(started.ok, true);
  const listed = runCli(['list-reservations'], common, { cwd: fixture.root });
  assert.equal(listed.status, 0, listed.stderr);
  const envelope = parseSingleEnvelope(listed);
  const [item] = envelope.result.reservations;
  assert.equal(envelope.result.reservations.length, 1);
  assert.notEqual(item.liveness, 'dead');
  assert.equal(item.stale, false);
  assert.equal(listed.stdout.includes(started.result.runId), false);
  assert.equal(listed.stdout.includes(started.result.workflowCapability), false);
  const refused = runCli(
    ['abandon-reservation'],
    {
      ...common,
      generationId,
      itemId: item.itemId,
      recordDigest: item.recordDigest,
      confirmation: true,
      confirmStale: true,
    },
    { cwd: fixture.root },
  );
  assert.equal(refused.status, 4);
  assert.equal(parseSingleEnvelope(refused).error.code, 'INVALID_STATE');
  assert.equal(git(fixture.root, 'status', '--porcelain'), '');
});

// Invariant: a helper started through a forking wrapper records the wrapper's short-lived shell as
// its owner, and the reservation still never reads as `dead` while the session above it runs.
test('the spawned CLI started through a wrapper keeps its reservation off dead', (t) => {
  const fixture = repository(t);
  const common = {
    runtimeStateRoot: fixture.root,
    repositoryIdentity: fixture.repositoryIdentity,
  };
  const begun = parseSingleEnvelope(
    runCli(
      ['begin-baseline'],
      {
        ...common,
        configState: 'enabled',
        fastEnabled: true,
        protocolVersion: PILOT_MEASUREMENT_PROTOCOL_VERSION,
        protocolDigest: PILOT_MEASUREMENT_PROTOCOL_DIGEST,
        confirmation: true,
      },
      { cwd: fixture.root },
    ),
  );
  const { generationId } = begun.result;
  // Two forking shells between this test and the helper: the outer one, the helper's recorded
  // owner, exits before the listing.
  const wrapped = spawnSync(
    'sh',
    [
      '-c',
      'sh -c "\\"$0\\" \\"$1\\" start; exit \\$?" "$0" "$1"; exit $?',
      process.execPath,
      CLI.pathname,
    ],
    {
      cwd: fixture.root,
      env: GIT_ENV,
      encoding: 'utf8',
      input: JSON.stringify({
        ...common,
        generationId,
        configState: 'enabled',
        workflow: 'build',
        harnessFamily: 'codex',
        installKind: 'portable',
        packets: [
          {
            selectedProfile: 'quality',
            wouldBeFastEligible: true,
            gate: { eligibility: 'eligible', firstReason: null },
          },
        ],
      }),
    },
  );
  assert.equal(wrapped.status, 0, wrapped.stderr);
  const started = parseSingleEnvelope(wrapped);
  assert.equal(started.ok, true);
  const record = JSON.parse(
    readFileSync(
      join(
        fixture.root,
        '.effective-flow/model-tiering-pilot/generations',
        generationId,
        'records',
        `${started.result.runId}.json`,
      ),
      'utf8',
    ),
  );
  assert.match(record.ownerSalt, /^[A-Za-z0-9_-]{32,128}$/);
  // Where procfs answers, the salt binds this test process as an ancestor of the owner.
  if (existsSync('/proc/self/stat')) assert.ok(record.ownerSalt.length >= 70);
  const listed = runCli(['list-reservations'], common, { cwd: fixture.root });
  assert.equal(listed.status, 0, listed.stderr);
  const [item] = parseSingleEnvelope(listed).result.reservations;
  assert.notEqual(item.liveness, 'dead');
  const refused = runCli(
    ['abandon-reservation'],
    {
      ...common,
      generationId,
      itemId: item.itemId,
      recordDigest: item.recordDigest,
      confirmation: true,
      proof: 'process-dead',
    },
    { cwd: fixture.root },
  );
  assert.equal(parseSingleEnvelope(refused).error.code, 'INVALID_STATE');
});

// Invariant: a later cleanup session lists an open gate observation by an opaque item only, never
// its id or a wisdom file name, and removes it only once it is older than 24 hours.
test('the spawned CLI lists an open observation without its identity and removes it once stale', (t) => {
  const fixture = repository(t);
  const common = {
    runtimeStateRoot: fixture.root,
    repositoryIdentity: fixture.repositoryIdentity,
  };
  const { generationId } = parseSingleEnvelope(
    runCli(
      ['begin-baseline'],
      {
        ...common,
        configState: 'enabled',
        fastEnabled: true,
        protocolVersion: PILOT_MEASUREMENT_PROTOCOL_VERSION,
        protocolDigest: PILOT_MEASUREMENT_PROTOCOL_DIGEST,
        confirmation: true,
      },
      { cwd: fixture.root },
    ),
  ).result;
  const { observationId } = parseSingleEnvelope(
    runCli(
      ['start-gate-observation'],
      {
        ...common,
        generationId,
        configState: 'enabled',
        generationState: 'baseline',
        mode: 'report',
        harnessFamily: 'claude',
        installKind: 'portable',
      },
      { cwd: fixture.root },
    ),
  ).result;
  const wisdom = '.wisdom-accumulation-20261204120000.tmp.md';
  writeFileSync(join(fixture.root, '.effective-flow', wisdom), 'no observation handle\n');
  const reservation = join(
    fixture.root,
    '.effective-flow/model-tiering-pilot/generations',
    generationId,
    'gate-observations',
    `${observationId}.json`,
  );
  const handle = join(
    fixture.root,
    '.effective-flow/pilot-observation-handles',
    generationId,
    `${observationId}.json`,
  );
  const list = () => {
    const listed = runCli(['list-observations'], common, { cwd: fixture.root });
    assert.equal(listed.status, 0, listed.stderr);
    for (const value of [observationId, wisdom, '20261204120000']) {
      assert.equal(listed.stdout.includes(value), false);
    }
    const { result } = parseSingleEnvelope(listed);
    assert.equal(result.observations.length, 1);
    return result.observations[0];
  };
  const abandon = (item) =>
    runCli(
      ['abandon-observation'],
      {
        ...common,
        generationId,
        itemId: item.itemId,
        recordDigest: item.recordDigest,
        confirmation: true,
      },
      { cwd: fixture.root },
    );

  const fresh = list();
  assert.deepEqual(
    [fresh.mode, fresh.stale, fresh.referenced, fresh.handle, fresh.eligible],
    ['report', false, false, 'present', false],
  );
  const refused = abandon(fresh);
  assert.equal(refused.status, 4);
  assert.equal(parseSingleEnvelope(refused).error.code, 'INVALID_STATE');
  assert.equal(existsSync(reservation), true);

  const dayAgo = (Date.now() - 25 * 3_600_000) / 1000;
  utimesSync(reservation, dayAgo, dayAgo);
  const stale = list();
  assert.deepEqual([stale.stale, stale.eligible], [true, true]);
  const removed = abandon(stale);
  assert.equal(removed.status, 0, removed.stderr);
  assert.deepEqual(parseSingleEnvelope(removed).result, {
    status: 'abandoned',
    itemId: stale.itemId,
  });
  assert.deepEqual([existsSync(reservation), existsSync(handle)], [false, false]);
  assert.equal(git(fixture.root, 'status', '--porcelain'), '');
});
