// Unit tests of the runtime-state helper's `pr-watch qualification` operation: the lookup of a T3
// Code build and driver against the shipped record, every refusal reason, the strict record
// validation, the test-only record overlay and the shipped CLI that reaches no overlay.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { OPERATION_KEYS, executeOperation } from '../src/scripts/effective-flow-state-core.mjs';
import {
  PR_WATCH_REASONS,
  prWatchQualification,
  validateT3PrWatchQualification,
} from '../src/scripts/effective-flow-state-pr-watch-qualification-core.mjs';
import { main } from '../src/scripts/effective-flow-state.mjs';
import { expectError, expectOk, fakeRoot } from './support/state-helper-fixtures.mjs';

const RECORD_URL = new URL('../src/scripts/t3-pr-watch-qualification.json', import.meta.url);
const SHIPPED = JSON.parse(readFileSync(RECORD_URL, 'utf8'));
const CORE_SOURCE = readFileSync(
  new URL('../src/scripts/effective-flow-state-pr-watch-qualification-core.mjs', import.meta.url),
  'utf8',
);
const STATE_CORE_SOURCE = readFileSync(
  new URL('../src/scripts/effective-flow-state-core.mjs', import.meta.url),
  'utf8',
);
const CLI = fileURLToPath(new URL('../src/scripts/effective-flow-state.mjs', import.meta.url));

const noRunner = { runner: () => {} };

function facts(t, change = {}) {
  return {
    cwd: fakeRoot(t),
    host: 't3-code',
    build: '0.1.15',
    driver: 'claude',
    candidate: 'N1',
    ...change,
  };
}

const ask = (input, overlay) => prWatchQualification(input, noRunner, overlay);

function validRow(change = {}) {
  return { ...structuredClone(SHIPPED.records[0]), ...change };
}

const tableOf = (...records) => ({ schemaVersion: 1, records });

// Invariant: the shipped record is the one reviewed row of the plan: T3 Code, Claude, host line
// 0.1 from build 0.1.15, both candidates, and the two assumptions a reader must see before
// trusting the wake (success-and-failure restriction, N1 requiredness).
test('the shipped record holds exactly the reviewed t3-code claude 0.1 row with its assumptions', () => {
  assert.equal(SHIPPED.schemaVersion, 1);
  assert.equal(SHIPPED.records.length, 1);
  const [row] = SHIPPED.records;
  assert.equal(row.host, 't3-code');
  assert.equal(row.driver, 'claude');
  assert.equal(row.hostLine, '0.1');
  assert.equal(row.minimumBuild, '0.1.15');
  assert.deepEqual(row.candidates, ['N1', 'N2']);
  assert.equal(row.acceptance.doc, 'docs/developer-guide/t3-acceptance-runs.md');
  assert.equal(row.acceptance.anchor, 'observed-watch-events');
  assert.ok(row.assumptions.length >= 2);
  const text = row.assumptions.join('\n');
  assert.match(text, /success or failure/, 'the success-and-failure restriction');
  assert.match(text, /cancelled, skipped, timed out/);
  assert.match(text, /N1/);
  assert.match(text, /one required check/, 'the N1 requiredness assumption');
  assert.equal(validateT3PrWatchQualification(SHIPPED).length, 1);
});

// Invariant: a build on the qualified host line at or above the minimum patch is qualified for each
// candidate the row lists, through the shipped record.
test('qualifies claude on t3-code 0.1.15 and 0.1.16 for N1 and N2', async (t) => {
  for (const build of ['0.1.15', '0.1.16', '0.1.100']) {
    for (const candidate of ['N1', 'N2']) {
      assert.deepEqual(await ask(facts(t, { build, candidate })), {
        qualified: true,
        reason: null,
      });
    }
  }
});

// Invariant: the floor compares numeric patch values, not strings (0.1.9 is below 0.1.15, 0.1.100
// above it), and the grammar's leading zeros parse numerically: 0.01.15 and 0.1.015 equal 0.1.15
// and qualify. This pins the core's current answer for leading zeros.
test('compares the patch floor numerically and parses leading zeros as numbers', async (t) => {
  const answer = (build) => ask(facts(t, { build }));
  assert.deepEqual(await answer('0.1.9'), { qualified: false, reason: 'below-minimum' });
  assert.deepEqual(await answer('0.1.100'), { qualified: true, reason: null });
  assert.deepEqual(await answer('0.01.15'), { qualified: true, reason: null });
  assert.deepEqual(await answer('0.1.015'), { qualified: true, reason: null });
  assert.deepEqual(await answer('0.1.014'), { qualified: false, reason: 'below-minimum' });
});

// Invariant: every refusal is an answer with its own reason, never an error.
test('refuses with the reason of the failed rule', async (t) => {
  const refused = async (change, reason) =>
    assert.deepEqual(await ask(facts(t, change)), { qualified: false, reason }, reason);
  await refused({ build: '0.1.14' }, 'below-minimum');
  await refused({ build: '0.1.9' }, 'below-minimum');
  await refused({ build: '0.2.0' }, 'no-row');
  await refused({ build: '1.1.15' }, 'no-row');
  await refused({ driver: 'codex' }, 'no-row');
  await refused({ host: 'claude-code' }, 'no-row');
  await refused({ driver: 'gemini' }, 'driver-unknown');
  for (const build of ['v0.1.16', '0.1.16-nightly', '0.1', '0.1.16.1', '0.1.x', '00000.1.16']) {
    await refused({ build }, 'build-unparseable');
  }
});

// Invariant: a row that does not list the asked candidate refuses `candidate-not-qualified`; the
// fixture row reaches the core only through its overlay parameter.
test('refuses a candidate the row does not list', async (t) => {
  const overlay = tableOf(validRow({ candidates: ['N1'] }));
  assert.deepEqual(await ask(facts(t, { candidate: 'N2' }), overlay), {
    qualified: false,
    reason: 'candidate-not-qualified',
  });
  assert.deepEqual(await ask(facts(t, { candidate: 'N1' }), overlay), {
    qualified: true,
    reason: null,
  });
});

// Invariant: an invalid record is the answer `record-invalid`, never an error, so a caller treats
// it like every other refusal; and the reason set stays closed.
test('an invalid record answers record-invalid', async (t) => {
  const invalid = [
    null,
    [],
    { schemaVersion: 1 },
    { schemaVersion: 2, records: [] },
    { ...tableOf(validRow()), extra: true },
    tableOf({ ...validRow(), extra: 1 }),
    tableOf(Object.fromEntries(Object.entries(validRow()).filter(([key]) => key !== 'driver'))),
    tableOf(validRow({ host: 'claude-code' })),
    tableOf(validRow({ hostLine: '0' })),
    tableOf(validRow({ hostLine: '0.1.15' })),
    tableOf(validRow({ minimumBuild: '0.2.0' })),
    tableOf(validRow({ minimumBuild: '1.1.15' })),
    tableOf(validRow({ minimumBuild: '0.1' })),
    tableOf(validRow({ candidates: [] })),
    tableOf(validRow({ candidates: ['N3'] })),
    tableOf(validRow({ candidates: ['N1', 'N1'] })),
    tableOf(validRow({ assumptions: [] })),
    tableOf(validRow({ assumptions: ['  '] })),
    tableOf(validRow({ assumptions: [1] })),
    tableOf(validRow({ acceptance: { doc: 'docs/x.md' } })),
    tableOf(validRow({ acceptance: { doc: '../x.md', anchor: 'a' } })),
    tableOf(validRow({ acceptance: { doc: 'docs/x.md', anchor: 'Not An Anchor' } })),
    tableOf(validRow(), validRow()),
  ];
  for (const overlay of invalid) {
    assert.deepEqual(
      await ask(facts(t), overlay),
      { qualified: false, reason: 'record-invalid' },
      JSON.stringify(overlay),
    );
    assert.throws(() => validateT3PrWatchQualification(overlay), /T3 PR-watch qualification:/);
  }
  assert.deepEqual(
    [...PR_WATCH_REASONS],
    [
      'no-row',
      'below-minimum',
      'candidate-not-qualified',
      'build-unparseable',
      'driver-unknown',
      'record-invalid',
    ],
  );
});

// Invariant: the build's acceptance resolver is consulted for every row, and a row it cannot
// resolve makes the record invalid.
test('the acceptance resolver can refuse a row', () => {
  const seen = [];
  validateT3PrWatchQualification(SHIPPED, {
    resolveAcceptance: (doc, anchor) => seen.push([doc, anchor]) > 0,
  });
  assert.deepEqual(seen, [['docs/developer-guide/t3-acceptance-runs.md', 'observed-watch-events']]);
  assert.throws(
    () => validateT3PrWatchQualification(SHIPPED, { resolveAcceptance: () => false }),
    /does not resolve/,
  );
});

// Invariant: facts are validated before the record is read: malformed input is an INVALID_INPUT
// envelope, and the operation takes exactly its closed key set.
test('the operation takes its closed key set and validates the facts', async (t) => {
  assert.deepEqual(
    [...OPERATION_KEYS['pr-watch qualification']],
    ['cwd', 'host', 'build', 'driver', 'candidate'],
  );
  const run = (change) => executeOperation('pr-watch qualification', facts(t, change), noRunner);
  expectOk(await run({}));
  for (const change of [
    { candidate: 'N3' },
    { candidate: undefined },
    { build: '' },
    { build: 'x'.repeat(65) },
    { host: 7 },
    { overlay: tableOf(validRow()) },
  ]) {
    expectError(await run(change), 'INVALID_INPUT');
  }
});

// Invariant: the helper operation answers through the dispatcher envelope for the shipped record.
test('the dispatcher answers qualified and not qualified through the envelope', async (t) => {
  const run = (change) => executeOperation('pr-watch qualification', facts(t, change), noRunner);
  assert.deepEqual(expectOk(await run({ candidate: 'N2', build: '0.1.16' })), {
    qualified: true,
    reason: null,
  });
  assert.deepEqual(expectOk(await run({ build: '0.1.14' })), {
    qualified: false,
    reason: 'below-minimum',
  });
});

// Invariant: the shipped CLI reads no overlay source: the dispatcher calls the core with exactly
// (input, deps), the core reads no environment variable or argument, takes one fixed record path
// and an overlay-like input key is refused by the closed key set. Answers come through the real
// CLI process.
test('the shipped CLI answers from the shipped record and reaches no overlay', async (t) => {
  assert.match(
    STATE_CORE_SOURCE,
    /'pr-watch qualification': async \(input, deps\) =>\s+\(await loadPrWatchQualification\(\)\)\.prWatchQualification\(input, deps\),/,
  );
  assert.doesNotMatch(CORE_SOURCE, /process\.env|process\.argv/);
  assert.equal((CORE_SOURCE.match(/new URL\(/g) ?? []).length, 1, 'one fixed record path');

  const cli = (input, env = {}) =>
    spawnSync(process.execPath, [CLI, 'pr-watch', 'qualification'], {
      input: typeof input === 'string' ? input : JSON.stringify(input),
      encoding: 'utf8',
      env: { PATH: process.env.PATH, ...env },
    });

  const qualified = cli(facts(t, { candidate: 'N2', build: '0.1.16' }));
  assert.equal(qualified.status, 0, qualified.stderr);
  assert.deepEqual(JSON.parse(qualified.stdout), {
    ok: true,
    operation: 'pr-watch qualification',
    result: { qualified: true, reason: null },
  });

  const refused = cli(facts(t, { build: '0.2.0' }), {
    EFFECTIVE_FLOW_PR_WATCH_RECORD: '/nonexistent',
  });
  assert.equal(refused.status, 0, refused.stderr);
  assert.deepEqual(JSON.parse(refused.stdout).result, { qualified: false, reason: 'no-row' });

  const invalid = cli({ ...facts(t), overlay: {} });
  assert.notEqual(invalid.status, 0);
  assert.equal(JSON.parse(invalid.stdout).error.code, 'INVALID_INPUT');
  const garbled = cli('not json');
  assert.notEqual(garbled.status, 0);
  assert.equal(JSON.parse(garbled.stdout).ok, false);

  const stdout = [];
  const envelope = await main(['pr-watch', 'qualification'], {
    input: { ...facts(t), overlay: {} },
    stdout: { write: (line) => stdout.push(line) },
    stderr: { write: () => {} },
    setExitCode: () => {},
    runner: () => {},
  });
  assert.equal(envelope.error.code, 'INVALID_INPUT');
});
