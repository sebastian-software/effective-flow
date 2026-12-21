import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import { hostname } from 'node:os';
import process from 'node:process';
import { test } from 'node:test';
import {
  helperRule,
  parseHelperRule,
  ALLOWLISTED_OPERATIONS,
  NEVER_ALLOWLISTED_OPERATIONS,
} from '../src/scripts/claude-settings-core.mjs';
import { executeOperation } from '../src/scripts/effective-flow-state-core.mjs';
import { main } from '../src/scripts/effective-flow-state.mjs';
import {
  MAX_EVENT_BYTES,
  MAX_RECORD_BYTES,
  worstCaseRunRecordBytes,
} from '../src/scripts/merge-gate-report-schema.mjs';
import { expectError, expectOk, fakeGit, fakeRoot } from './support/state-helper-fixtures.mjs';

const sessionId = 'gate.1';
const wisdom = (cwd) => join(cwd, '.effective-flow', `.wisdom-accumulation-${sessionId}.tmp.md`);
const pathFor = (cwd) =>
  join(cwd, '.effective-flow', 'merge-gate-run-records', `${sessionId}.json`);
const operation = (cwd, name, input, git) =>
  executeOperation(
    `merge-gate ${name}`,
    { cwd, ...input },
    { runner: fakeGit(cwd, git).runner, env: {} },
  );
const call = (cwd, name, input, git) =>
  operation(
    cwd,
    `run-record ${name}`,
    { ...(name === 'append' ? { schemaVersion: 1 } : {}), ...input },
    git,
  );
const start = (cwd, id = sessionId) =>
  call(cwd, 'append', { sessionId: id, event: { type: 'start' } });
const render = (cwd, input) =>
  operation(cwd, 'render-report', {
    sessionId,
    returnKind: 'DONE',
    invocationPrefix: 'effective-flow',
    ...input,
  });

async function run(t) {
  const cwd = fakeRoot(t);
  mkdirSync(join(cwd, '.effective-flow'));
  writeFileSync(wisdom(cwd), 'wisdom record');
  return { cwd, token: expectOk(await start(cwd)).token };
}

test('the run record is closed, bound to its session/token, and rejects corrupt or unknown versions', async (t) => {
  const { cwd, token } = await run(t);
  const own = { sessionId, token };
  expectError(await start(cwd), 'INVALID_STATE');
  expectError(
    await call(cwd, 'append', { ...own, schemaVersion: 2, event: { type: 'start' } }),
    'INVALID_INPUT',
  );
  expectError(await call(cwd, 'delete', { ...own, token: '0'.repeat(32) }), 'INVALID_STATE');
  expectError(await call(cwd, 'delete', { ...own, sessionId: '../outside' }), 'INVALID_INPUT');
  expectError(
    await call(cwd, 'append', { ...own, event: { type: 'future-event' } }),
    'INVALID_INPUT',
  );
  expectError(
    await call(cwd, 'append', {
      ...own,
      event: { type: 'checks', round: 1, outcome: 'green', unexpected: true },
    }),
    'INVALID_INPUT',
  );
  expectError(
    await call(cwd, 'append', {
      ...own,
      event: { type: 'checks', round: 1, outcome: 'green\nforged field' },
    }),
    'INVALID_INPUT',
  );
  const event = { type: 'checks', round: 1, outcome: 'green' };
  expectOk(await call(cwd, 'append', { ...own, event }));
  expectOk(await call(cwd, 'append', { ...own, event }));
  assert.deepEqual(expectOk(await call(cwd, 'read', own)), {
    schemaVersion: 1,
    sessionId,
    events: [{ type: 'start' }, event],
  });
  const original = JSON.parse(readFileSync(pathFor(cwd)));
  writeFileSync(pathFor(cwd), JSON.stringify({ ...original, schemaVersion: 2 }));
  expectError(await render(cwd, { token }), 'INVALID_STATE');
  writeFileSync(
    pathFor(cwd),
    JSON.stringify({ ...original, events: [{ type: 'start' }, { type: 'future-event' }] }),
  );
  expectError(await call(cwd, 'read', own), 'INVALID_STATE');
  // The token still proves ownership even though the report event is unknown.
  assert.equal(expectOk(await call(cwd, 'delete', own)).deleted, true);
  assert.equal(expectOk(await call(cwd, 'delete', own)).deleted, false);
  assert.equal(readFileSync(wisdom(cwd), 'utf8'), 'wisdom record');
  expectError(await render(cwd, { token }), 'INVALID_STATE');
});

test('aggregate and per-event serialized-byte bounds leave the prior record intact', async (t) => {
  const { cwd, token } = await run(t);
  const own = { sessionId, token };
  const heavy = { type: 'delegation', round: 1, relay: 'a'.repeat(48 * 1024), refused: [] };
  assert.ok(worstCaseRunRecordBytes(1) > MAX_EVENT_BYTES);
  expectError(
    await call(cwd, 'append', { ...own, event: { ...heavy, relay: '\u001b'.repeat(48 * 1024) } }),
    'INVALID_INPUT',
  );
  const accepted = Math.floor(MAX_RECORD_BYTES / Buffer.byteLength(JSON.stringify(heavy))) - 1;
  for (let round = 1; round <= accepted + 1; round += 1) {
    expectOk(await call(cwd, 'append', { ...own, event: { ...heavy, round } }));
  }
  const before = readFileSync(pathFor(cwd));
  expectError(
    await call(cwd, 'append', { ...own, event: { ...heavy, round: accepted + 2 } }),
    'INPUT_TOO_LARGE',
  );
  assert.deepEqual(readFileSync(pathFor(cwd)), before);
  assert.ok(before.length <= MAX_RECORD_BYTES);
});

test('writes cannot pass through a symlink or use an unignored runtime directory', async (t) => {
  const cwd = fakeRoot(t);
  const outside = fakeRoot(t);
  mkdirSync(join(cwd, '.effective-flow'));
  writeFileSync(wisdom(cwd), 'wisdom');
  symlinkSync(outside, join(cwd, '.effective-flow', 'merge-gate-run-records'));
  expectError(await start(cwd), 'UNSAFE_TARGET');
  assert.equal(existsSync(join(outside, `${sessionId}.json`)), false);
  const unignored = fakeRoot(t);
  mkdirSync(join(unignored, '.effective-flow'));
  writeFileSync(wisdom(unignored), 'wisdom');
  expectError(
    await call(
      unignored,
      'append',
      { sessionId, event: { type: 'start' } },
      { 'check-ignore': () => ({ status: 1, stdout: '', stderr: '' }) },
    ),
    'RUNTIME_STATE_UNSAFE',
  );
});

test('prune previews no live records and verifies both digest and wisdom after confirmation', async (t) => {
  const { cwd, token } = await run(t);
  const preview = async () => expectOk(await call(cwd, 'prune', {})).items;
  assert.deepEqual(await preview(), []);
  unlinkSync(wisdom(cwd));
  const items = await preview();
  assert.equal(items[0].sessionId, sessionId);
  writeFileSync(wisdom(cwd), 'resumed');
  assert.equal(expectOk(await call(cwd, 'prune', { items })).items[0].result, 'wisdom-not-absent');
  expectOk(
    await call(cwd, 'append', {
      sessionId,
      token,
      event: { type: 'checks', round: 1, outcome: 'green' },
    }),
  );
  unlinkSync(wisdom(cwd));
  assert.equal(expectOk(await call(cwd, 'prune', { items })).items[0].result, 'changed');
  assert.equal(
    expectOk(await call(cwd, 'prune', { items: await preview() })).items[0].result,
    'removed',
  );
  assert.equal(existsSync(pathFor(cwd)), false);
});

test('the CLI and allowlist accept the exact report argv and exclude cleanup prune', async (t) => {
  const { cwd, token } = await run(t);
  const state = {
    input: { cwd, sessionId, token },
    runner: fakeGit(cwd).runner,
    stdout: { write() {} },
    stderr: { write() {} },
    setExitCode() {},
  };
  expectOk(await main(['merge-gate', 'run-record', 'read'], state));
  expectError(await main(['merge-gate', 'run-record read'], state), 'INVALID_INPUT');
  expectError(await main(['merge-gate', 'run-record', 'read', 'extra'], state), 'INVALID_INPUT');
  const read = 'merge-gate run-record read';
  const prune = 'merge-gate run-record prune';
  assert.equal(parseHelperRule(helperRule('/skill', read)).operation, read);
  assert.ok(ALLOWLISTED_OPERATIONS.includes(read));
  assert.ok(!ALLOWLISTED_OPERATIONS.includes(prune));
  assert.ok(NEVER_ALLOWLISTED_OPERATIONS.includes(prune));
});

test('confirmed prune skips a live guard and recovers a dead local guard independently', async (t) => {
  const { cwd } = await run(t);
  const deadSession = 'gate.2';
  const deadWisdom = join(cwd, '.effective-flow', `.wisdom-accumulation-${deadSession}.tmp.md`);
  writeFileSync(deadWisdom, 'wisdom');
  expectOk(await start(cwd, deadSession));
  const directory = join(cwd, '.effective-flow', 'merge-gate-run-records');
  const pidOutsideProcessRange = 0x7fff_ffff;
  for (const [id, pid] of [
    [sessionId, process.pid],
    [deadSession, pidOutsideProcessRange],
  ]) {
    const guard = join(directory, `${id}.guard`);
    mkdirSync(guard);
    writeFileSync(
      join(guard, `${'a'.repeat(32)}.json`),
      JSON.stringify({ pid, hostname: hostname() }),
    );
  }
  unlinkSync(wisdom(cwd));
  unlinkSync(deadWisdom);
  const { items } = expectOk(await call(cwd, 'prune', {}));
  assert.deepEqual(expectOk(await call(cwd, 'prune', { items })).items, [
    { sessionId, result: 'kept', code: 'WRITE_FAILED' },
    { sessionId: deadSession, result: 'removed' },
  ]);
  assert.equal(existsSync(pathFor(cwd)), true);
  assert.equal(existsSync(join(directory, `${deadSession}.guard`)), false);
});

test('a guard that disappears during acquisition permits one retry', async (t) => {
  const { cwd, token } = await run(t);
  let attempts = 0;
  const result = await executeOperation(
    'merge-gate run-record append',
    {
      cwd,
      sessionId,
      token,
      schemaVersion: 1,
      event: { type: 'checks', round: 1, outcome: 'green' },
    },
    {
      runner: fakeGit(cwd).runner,
      env: {},
      fs: {
        async rename(from, to) {
          if (to.endsWith(`${sessionId}.guard`) && ++attempts === 1) {
            throw Object.assign(new Error('guard released before inspection'), {
              code: 'ENOTEMPTY',
            });
          }
          return rename(from, to);
        },
      },
    },
  );
  assert.equal(attempts, 2);
  assert.equal(expectOk(result).events, 2);
});

test('presence observations survive record reads and render after redispatch', async (t) => {
  const { cwd, token } = await run(t);
  const own = { sessionId, token };
  const event = {
    type: 'presence',
    markers: [{ prNumber: 41, possiblyStale: true, ageSeconds: 5000, files: ['src/a.js'] }],
    malformed: 1,
  };
  expectOk(await call(cwd, 'append', { ...own, event }));
  assert.deepEqual(expectOk(await call(cwd, 'read', own)).events.at(-1), event);
  const lines = expectOk(await render(cwd, { token })).slots.presence;
  assert.match(lines.join('\n'), /PR #41.*possibly stale.*src\/a\.js/);
  assert.match(lines.join('\n'), /malformed/);
  expectError(
    await call(cwd, 'append', {
      ...own,
      event: { ...event, markers: [{ ...event.markers[0], files: ['bad\nname'] }] },
    }),
    'INVALID_INPUT',
  );
});
