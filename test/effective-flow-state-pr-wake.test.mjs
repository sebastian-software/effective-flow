// Unit tests of the runtime-state helper's `pr-wake` operations: the cleanup view of the background
// wake result files below `.effective-flow/pr-wake/`, orphaned once no wisdom file names their wait
// id, and the confirmed `prune` that re-proves that condition before each removal.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  OPERATION_KEYS,
  STATE_OPERATION_CLASSES,
  executeOperation,
} from '../src/scripts/effective-flow-state-core.mjs';
import { expectError, expectOk, fakeGit, fakeRoot } from './support/state-helper-fixtures.mjs';

const NOW = Date.parse('2026-12-08T10:00:00.000Z');

function wakeDir(root) {
  return join(root, '.effective-flow', 'pr-wake');
}

function writeResult(root, waitId, content = '{"ok":true}\n') {
  mkdirSync(wakeDir(root), { recursive: true });
  writeFileSync(join(wakeDir(root), `${waitId}.json`), content);
}

function writeWisdom(root, sessionId, text) {
  mkdirSync(join(root, '.effective-flow'), { recursive: true });
  writeFileSync(join(root, '.effective-flow', `.wisdom-accumulation-${sessionId}.tmp.md`), text);
}

function call(operation, root, input = {}) {
  return executeOperation(
    `pr-wake ${operation}`,
    { cwd: root, ...input },
    { runner: fakeGit(root).runner, env: {}, now: () => NOW },
  );
}

// Invariant: `list` is read-only and allowlisted, `prune` removes files and stays a confirmed
// cleanup step that never gets an allow rule; both take exactly their closed key sets.
test('pr-wake list is allowlisted and pr-wake prune is not', () => {
  assert.equal(STATE_OPERATION_CLASSES['pr-wake list'], 'allowlisted');
  assert.equal(STATE_OPERATION_CLASSES['pr-wake prune'], 'not-allowlisted');
  assert.deepEqual([...OPERATION_KEYS['pr-wake list']], ['cwd']);
  assert.deepEqual([...OPERATION_KEYS['pr-wake prune']], ['cwd', 'waitIds']);
});

// Invariant: a file is removable only while no wisdom file names its wait id; an unexpected name is
// reported by digest only, and a missing directory lists nothing.
test('pr-wake list marks only wake results no wisdom file names as removable', async (t) => {
  const root = fakeRoot(t);
  assert.deepEqual(expectOk(await call('list', root)).files, []);
  writeResult(root, 'wait-orphan');
  writeResult(root, 'wait-live');
  writeFileSync(join(wakeDir(root), 'Not A Wait.json'), 'x');
  writeWisdom(root, 'S1', 'wait record: wait id wait-live, unconsumed\n');
  const listed = expectOk(await call('list', root));
  const byId = Object.fromEntries(listed.files.map((file) => [file.waitId, file]));
  assert.deepEqual([byId['wait-orphan'].referenced, byId['wait-orphan'].removable], [false, true]);
  assert.deepEqual([byId['wait-live'].referenced, byId['wait-live'].removable], [true, false]);
  assert.equal(listed.unexpected.length, 1);
  assert.doesNotMatch(JSON.stringify(listed), /Not A Wait/);
});

// Invariant: `prune` re-proves the orphan condition per file and removes only an unreferenced
// regular file; a referenced, missing or non-regular entry stays with its reason.
test('pr-wake prune removes only wake results no wisdom file names', async (t) => {
  const root = fakeRoot(t);
  writeResult(root, 'wait-orphan');
  writeResult(root, 'wait-live');
  writeResult(root, 'wait-target');
  symlinkSync(join(wakeDir(root), 'wait-target.json'), join(wakeDir(root), 'wait-link.json'));
  writeWisdom(root, 'S1', 'wait id wait-live\n');
  const pruned = expectOk(
    await call('prune', root, {
      waitIds: ['wait-orphan', 'wait-live', 'wait-gone', 'wait-link'],
    }),
  );
  assert.deepEqual(
    pruned.items.map((item) => item.result),
    ['removed', 'referenced', 'missing', 'not-regular'],
  );
  assert.equal(existsSync(join(wakeDir(root), 'wait-orphan.json')), false);
  assert.equal(existsSync(join(wakeDir(root), 'wait-live.json')), true);
  assert.equal(existsSync(join(wakeDir(root), 'wait-target.json')), true);
});

// Invariant: `prune` accepts only well-formed, unique wait ids, so no caller-chosen path escapes
// the `pr-wake/` directory.
test('pr-wake prune rejects malformed or duplicate wait ids', async (t) => {
  const root = fakeRoot(t);
  for (const waitIds of [[], ['../x'], ['Wait'], ['a', 'a']]) {
    expectError(await call('prune', root, { waitIds }), 'INVALID_INPUT');
  }
});
