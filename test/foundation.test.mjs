import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { main } from '../src/scripts/foundation.mjs';

const CLI = fileURLToPath(new URL('../src/scripts/foundation.mjs', import.meta.url));
const GIT_ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: '1' };

function run(args, input) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    input,
    encoding: 'utf8',
    env: GIT_ENV,
  });
  const lines = result.stdout.split('\n').filter((line) => line !== '');
  assert.equal(lines.length, 1, result.stdout);
  return { status: result.status, envelope: JSON.parse(lines[0]), stderr: result.stderr };
}

function repository(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-foundation-cli-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'main');
  mkdirSync(root);
  spawnSync('git', ['init', '--quiet', '--initial-branch=main', root], { env: GIT_ENV });
  return root;
}

// Invariant: the CLI writes exactly one envelope line; invalid input exits 2, other failures 1.
test('the CLI writes one envelope line per call with its exit code', (t) => {
  const root = repository(t);
  const classified = run(['classify'], JSON.stringify({ cwd: root }));
  assert.equal(classified.status, 0);
  assert.equal(classified.envelope.ok, true);
  assert.equal(classified.envelope.operation, 'classify');
  assert.equal(classified.envelope.data.classification, 'eligible');

  const usage = run(['bogus'], '{}');
  assert.equal(usage.status, 2);
  assert.equal(usage.envelope.ok, false);
  assert.equal(usage.envelope.error.code, 'INVALID_INPUT');

  const json = run(['inspect'], 'not json');
  assert.equal(json.status, 2);
  assert.equal(json.envelope.error.code, 'INVALID_INPUT');

  const unadmitted = run(
    ['write'],
    JSON.stringify({ cwd: root, concept: 'docs/concept/none.md', files: [] }),
  );
  assert.equal(unadmitted.status, 1);
  assert.equal(unadmitted.envelope.error.code, 'FOUNDATION_NOT_ADMITTED');
  assert.match(unadmitted.stderr, /^FOUNDATION_NOT_ADMITTED: /);
});

test('main accepts injected io and reports the exit code through setExitCode', async () => {
  const output = [];
  let exitCode = 0;
  const envelope = await main(['classify'], {
    input: { cwd: 'relative' },
    stdout: { write: (text) => output.push(text) },
    stderr: { write: () => {} },
    setExitCode: (code) => {
      exitCode = code;
    },
  });
  assert.equal(envelope.ok, false);
  assert.equal(exitCode, 2);
  assert.equal(output.length, 1);
});
