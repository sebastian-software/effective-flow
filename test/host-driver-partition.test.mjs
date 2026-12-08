import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  HOST_DRIVER_CATCH_ALL,
  HOST_DRIVER_PARTITION,
  selectPythonCases,
} from '../scripts/host-driver-tests.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const keys = [HOST_DRIVER_CATCH_ALL, ...Object.keys(HOST_DRIVER_PARTITION)];

// Invariant: every discovered Python case runs in exactly one host-driver wrapper file, and a
// module no share names falls to the catch-all instead of being dropped.
test('every Python case lands in exactly one host-driver test file share', () => {
  const identities = [
    ...Object.values(HOST_DRIVER_PARTITION)
      .flat()
      .flatMap((module) => [`${module}.Cases.test_a`, `${module}.Cases.test_b`]),
    'test_first_stage.Cases.test_a',
    'test_future_module.Cases.test_a',
  ];
  const owners = new Map(identities.map((identity) => [identity, []]));
  for (const key of keys) {
    for (const identity of selectPythonCases(identities, key)) owners.get(identity).push(key);
  }
  for (const [identity, owner] of owners) assert.equal(owner.length, 1, identity);
  assert.deepEqual(selectPythonCases(identities, HOST_DRIVER_CATCH_ALL), [
    'test_first_stage.Cases.test_a',
    'test_future_module.Cases.test_a',
  ]);
});

// Invariant: a module assigned to a share is assigned once, and a share whose module was renamed or
// removed fails loudly rather than running an empty or silently shrunken test file.
test('a share fails explicitly when an assigned module is not discovered', () => {
  const modules = Object.values(HOST_DRIVER_PARTITION).flat();
  assert.equal(new Set(modules).size, modules.length);
  const [key, [first]] = Object.entries(HOST_DRIVER_PARTITION)[0];
  assert.throws(
    () => selectPythonCases(['test_first_stage.Cases.test_a'], key),
    new RegExp(`assigns undiscovered Python modules: ${first}`),
  );
  assert.throws(() => selectPythonCases([], 'host-driver-unknown'), /Unknown host-driver/);
});

// Invariant: every module the partition names exists as evals/host-driver/tests/<module>.py, and
// every share has its own wrapper file test/<key>.test.mjs, so no assignment points nowhere.
test('the partition names real Python modules and real wrapper files', () => {
  for (const [key, modules] of Object.entries(HOST_DRIVER_PARTITION)) {
    for (const module of modules) {
      assert.ok(existsSync(path.join(root, 'evals/host-driver/tests', `${module}.py`)), module);
    }
    assert.ok(existsSync(path.join(root, 'test', `${key}.test.mjs`)), key);
  }
  assert.ok(existsSync(path.join(root, 'test', `${HOST_DRIVER_CATCH_ALL}.test.mjs`)));
});

// Invariant: every wrapper file runs exactly its own share, i.e. it calls selectPythonCases with its
// own key; a file that skipped the call or named another key would run all or the wrong cases.
test('each wrapper file selects its own partition key', () => {
  for (const key of keys) {
    const source = readFileSync(path.join(root, 'test', `${key}.test.mjs`), 'utf8');
    const pattern = new RegExp(`selectPythonCases\\(\\s*[^;]*?,\\s*'${key}',?\\s*\\)`);
    assert.match(source, pattern, key);
  }
});
