import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EventEmitter } from 'node:events';
import { readySnapshot } from '../src/scripts/merge-gate-ready-snapshot-core.mjs';
import { main, forwardSnapshotTermination } from '../src/scripts/merge-gate-ready-snapshot.mjs';

const input = {
  cwd: '/fixture',
  number: 42,
  provider: 'github',
  headSha: 'a'.repeat(40),
  baseRef: 'develop',
};
const envelope = (operation) => ({
  ok: true,
  operation,
  provider: input.provider,
  data: {
    result:
      operation === 'pr-status-read' ? { headSha: input.headSha, baseRef: input.baseRef } : {},
  },
});

test('ready classification starts only after fresh status and every guard read completed', async () => {
  const started = [];
  const complete = new Map();
  const pending = readySnapshot(input, {
    read: async (operation, payload) => {
      started.push(operation);
      assert.equal(payload.number, input.number);
      if (operation === 'pr-status-read' || operation === 'pr-draft-classify')
        return envelope(operation);
      await new Promise((resolve) => complete.set(operation, resolve));
      return envelope(operation);
    },
  });
  await new Promise(setImmediate);
  assert.deepEqual(started, [
    'pr-status-read',
    'review-threads-read',
    'pr-comments-read',
    'pr-reviews-read',
  ]);
  complete.get('review-threads-read')();
  complete.get('pr-reviews-read')();
  await new Promise(setImmediate);
  assert.equal(started.includes('pr-draft-classify'), false);
  complete.get('pr-comments-read')();
  const snapshot = await pending;
  assert.equal(started.at(-1), 'pr-draft-classify');
  assert.equal(Object.keys(snapshot.parts).length, 5);
  assert.equal(snapshot.headSha, input.headSha);
});

test('ready snapshot refuses moved heads, failed reads and responses from another provider', async () => {
  for (const failed of [
    'pr-status-read',
    'review-threads-read',
    'pr-comments-read',
    'pr-reviews-read',
    'pr-draft-classify',
  ]) {
    await assert.rejects(
      readySnapshot(input, {
        read: async (operation) => (operation === failed ? { ok: false } : envelope(operation)),
      }),
      /failed/,
    );
  }
  for (const changed of [
    { headSha: 'b'.repeat(40), baseRef: input.baseRef },
    { headSha: input.headSha, baseRef: 'other' },
  ]) {
    await assert.rejects(
      readySnapshot(input, {
        read: async (operation) => ({ ...envelope(operation), data: { result: changed } }),
      }),
      /head or base moved/,
    );
  }
  await assert.rejects(
    readySnapshot(input, {
      read: async (operation) => ({ ...envelope(operation), provider: 'forgejo' }),
    }),
    /unrelated response/,
  );
});

test('CLI returns one failure envelope when a tracker process exits nonzero', async () => {
  let code;
  const output = [];
  const result = await main(['read'], {
    input,
    runner: async () => ({ status: 7 }),
    stdout: { write: (line) => output.push(line) },
    setExitCode: (value) => {
      code = value;
    },
  });
  assert.equal(code, 1);
  assert.equal(result.ok, false);
  assert.match(result.error.message, /pr-status-read exited 7/);
  assert.equal(output.length, 1);
});

test('CLI retains the tracker error and stops all detached children on interruption', async () => {
  let code;
  const upstream = {
    ok: false,
    operation: 'pr-status-read',
    provider: 'github',
    error: {
      code: 'AUTHENTICATION_FAILED',
      message: 'login required',
      details: { httpStatus: 401 },
    },
  };
  const result = await main(['read'], {
    input,
    runner: async () => ({ status: 1, stdout: JSON.stringify(upstream) }),
    stdout: { write() {} },
    setExitCode(value) {
      code = value;
    },
  });
  assert.equal(code, 1);
  assert.equal(result.error.code, upstream.error.code);
  assert.equal(result.error.message, upstream.error.message);
  assert.equal(result.error.details.step, 'pr-status-read');
  assert.deepEqual(result.error.details.cause, upstream.error.details);
  const target = new EventEmitter();
  const stopped = [];
  target.exit = (value) => stopped.push(value);
  const remove = forwardSnapshotTermination(target, (signal) => stopped.push(signal));
  target.emit('SIGTERM');
  assert.deepEqual(stopped, ['SIGKILL', 143]);
  remove();
  assert.equal(target.listenerCount('SIGTERM'), 0);
  assert.equal(target.listenerCount('exit'), 0);
});
