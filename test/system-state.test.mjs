import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { main } from '../src/scripts/system-state.mjs';

const CLI = fileURLToPath(new URL('../src/scripts/system-state.mjs', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./fixtures/system-state/repository/', import.meta.url));
const GIT_ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0' };

function checkout(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-system-state-cli-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = spawnSync('git', ['-C', root, 'init', '-q'], { env: GIT_ENV });
  assert.equal(result.status, 0, String(result.stderr));
  for (const name of ['index.md', 'glossary.md', 'architecture.md']) {
    const target = join(root, 'docs/system', name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(join(FIXTURES, name)));
  }
  mkdirSync(join(root, 'docs/adr'));
  for (const adr of [
    'effective-flow-project-setup',
    'per-spawn-model-tiers',
    'human-intent-approval',
  ]) {
    writeFileSync(join(root, 'docs/adr', `${adr}.md`), `# ${adr}\n`);
  }
  return root;
}

function capture() {
  let text = '';
  return {
    stream: { write: (chunk) => (text += chunk) },
    get text() {
      return text;
    },
  };
}

// Invariant: bad usage is refused before stdin is read, as one INVALID_INPUT envelope line with
// exit code 2, so `--help` can never block on a terminal.
test('the CLI refuses bad usage before reading stdin', async () => {
  const stdout = capture();
  const stderr = capture();
  let exitCode = 0;
  const envelope = await main(['--help'], {
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: {
      [Symbol.asyncIterator]() {
        throw new Error('stdin must not be read');
      },
    },
    setExitCode: (code) => (exitCode = code),
  });
  assert.equal(envelope.ok, false);
  assert.equal(envelope.error.code, 'INVALID_INPUT');
  assert.equal(exitCode, 2);
  assert.equal(stdout.text.split('\n').filter(Boolean).length, 1);
  assert.match(stderr.text, /^INVALID_INPUT: usage: system-state\.mjs <read\|check>/);
});

// Invariant: the shipped entry reads its input from stdin only and writes exactly one JSON envelope
// line, and an unknown input field is invalid input.
test('the CLI writes one envelope line for read and check', (t) => {
  const root = checkout(t);
  const run = (operation, input) =>
    spawnSync(process.execPath, [CLI, operation], {
      input: JSON.stringify(input),
      encoding: 'utf8',
      env: GIT_ENV,
    });

  const read = run('read', { cwd: root, tool: 'plan' });
  assert.equal(read.status, 0, read.stderr);
  const lines = read.stdout.split('\n').filter(Boolean);
  assert.equal(lines.length, 1);
  const envelope = JSON.parse(lines[0]);
  assert.equal(envelope.ok, true);
  assert.equal(envelope.data.status, 'ok');
  assert.equal(envelope.data.files[0].status, 'ok');

  const checked = run('check', { cwd: root, tool: 'review' });
  assert.equal(checked.status, 0, checked.stderr);
  assert.deepEqual(JSON.parse(checked.stdout).data.failures, []);

  const invalid = run('check', { cwd: root, tool: 'review', sections: [] });
  assert.equal(invalid.status, 2);
  assert.equal(JSON.parse(invalid.stdout).error.code, 'INVALID_INPUT');
});
