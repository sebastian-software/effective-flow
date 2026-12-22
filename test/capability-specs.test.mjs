import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { main } from '../src/scripts/capability-specs.mjs';

const CLI = fileURLToPath(new URL('../src/scripts/capability-specs.mjs', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./fixtures/capability-specs/', import.meta.url));
const GIT_ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0' };

function checkout(t, specs) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-capability-specs-cli-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = spawnSync('git', ['-C', root, 'init', '-q'], { env: GIT_ENV });
  assert.equal(result.status, 0, String(result.stderr));
  for (const [name, fixture] of Object.entries(specs)) {
    const target = join(root, 'docs/system/specs', name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(join(FIXTURES, fixture)));
  }
  return root;
}

function run(operation, input) {
  return spawnSync(process.execPath, [CLI, operation], {
    input: JSON.stringify(input),
    env: GIT_ENV,
    encoding: 'utf8',
  });
}

// Invariant: bad usage is refused before stdin is read, as one INVALID_INPUT envelope line with
// exit code 2, so `--help` can never block on a terminal.
test('the CLI refuses bad usage before reading stdin', async () => {
  let text = '';
  let exitCode = 0;
  const envelope = await main(['--help'], {
    stdout: { write: (chunk) => (text += chunk) },
    stderr: { write: () => {} },
    stdin: {
      [Symbol.asyncIterator]() {
        throw new Error('stdin must not be read');
      },
    },
    setExitCode: (code) => (exitCode = code),
  });
  assert.equal(envelope.ok, false);
  assert.equal(envelope.error.code, 'INVALID_INPUT');
  assert.match(envelope.error.message, /<check\|canonical>/);
  assert.equal(exitCode, 2);
  assert.equal(text.split('\n').filter(Boolean).length, 1);
});

// Invariant: the shipped entry reads one JSON object from stdin and writes exactly one envelope
// line: a well-formed set passes `check`, a duplicate is a successful envelope with diagnostics,
// and `canonical` returns hashed records.
test('the shipped entry checks a spec set and returns canonical records', (t) => {
  const root = checkout(t, {
    'billing.md': 'english/billing.md',
    'abrechnung.md': 'german/abrechnung.md',
  });
  const checked = run('check', { cwd: root, tool: 'review' });
  assert.equal(checked.status, 0, checked.stderr);
  const lines = checked.stdout.split('\n').filter(Boolean);
  assert.equal(lines.length, 1);
  const envelope = JSON.parse(lines[0]);
  assert.equal(envelope.ok, true);
  assert.equal(envelope.data.valid, true);
  assert.equal(envelope.data.files.length, 2);

  writeFileSync(
    join(root, 'docs/system/specs/shipping.md'),
    readFileSync(join(FIXTURES, 'invalid/spec-duplicate-id.txt')),
  );
  const duplicate = JSON.parse(run('check', { cwd: root, tool: 'review' }).stdout);
  assert.equal(duplicate.ok, true);
  assert.equal(duplicate.data.valid, false);
  assert.ok(duplicate.data.failures.every((failure) => failure.code === 'spec-duplicate-id'));

  const records = JSON.parse(run('canonical', { cwd: root, tool: 'plan' }).stdout);
  assert.equal(records.ok, true);
  assert.deepEqual(
    records.data.requirements.map((entry) => [entry.id, entry.hash.length]),
    [
      ['ABR-001', 64],
      ['ABR-002', 64],
      ['BILL-002', 64],
    ],
  );
  assert.deepEqual(
    records.data.withheld.map((entry) => entry.id),
    ['BILL-001', 'BILL-001'],
  );

  const invalid = run('check', { cwd: 'relative', tool: 'review' });
  assert.equal(invalid.status, 2);
  assert.equal(JSON.parse(invalid.stdout).error.code, 'INVALID_INPUT');
});
