import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import {
  approvalDigest,
  executeOperation as approval,
} from '../src/scripts/plan-approval-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import { main } from '../src/scripts/requirement-deltas.mjs';
import { MAX_STDIN_BYTES } from '../src/scripts/requirement-deltas-core.mjs';

const CLI = fileURLToPath(new URL('../src/scripts/requirement-deltas.mjs', import.meta.url));
const SPECS_CLI = fileURLToPath(new URL('../src/scripts/capability-specs.mjs', import.meta.url));
const APPROVAL_CLI = fileURLToPath(new URL('../src/scripts/plan-approval.mjs', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./fixtures/capability-specs/english/', import.meta.url));
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
};
const PLAN_DIR = 'docs/plan';
const PLAN_FILE = `${PLAN_DIR}/2026-12-14-demo.md`;
const SPECS = 'docs/system/specs';

function git(root, ...args) {
  const result = spawnSync('git', ['-C', root, ...args], { env: GIT_ENV, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function write(root, relative, content) {
  const target = join(root, relative);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

// A committed checkout with the billing and ledger specs and a bare origin holding the same commit.
function repository(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-requirement-deltas-cli-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const origin = join(base, 'origin.git');
  const root = join(base, 'main');
  mkdirSync(root);
  git(root, 'init', '--quiet', '--initial-branch=main');
  write(root, '.git/info/exclude', '.effective-flow/\n');
  write(root, 'README.md', '# Fixture\n');
  for (const name of ['billing.md', 'ledger.md']) {
    write(root, `${SPECS}/${name}`, readFileSync(join(FIXTURES, name), 'utf8'));
  }
  write(root, 'docs/system/index.md', '# Fixture\n\n## Glossary\n');
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'fixture');
  spawnSync('git', ['init', '--quiet', '--bare', origin], { env: GIT_ENV });
  git(root, 'remote', 'add', 'origin', origin);
  git(root, 'push', '--quiet', 'origin', 'main');
  return root;
}

// Runs the shipped entry: one JSON object on stdin, one envelope line on stdout.
function run(cli, operation, input) {
  const result = spawnSync(process.execPath, [cli, operation], {
    input: JSON.stringify(input),
    env: GIT_ENV,
    encoding: 'utf8',
  });
  const lines = result.stdout.split('\n').filter(Boolean);
  assert.equal(lines.length, 1, `one envelope line: ${result.stdout}${result.stderr}`);
  return { status: result.status, stderr: result.stderr, envelope: JSON.parse(lines[0]) };
}

// Runs `main` in-process with injected streams and returns what it wrote.
async function inProcess(argv, { stdin, input, deps } = {}) {
  let stdout = '';
  let stderr = '';
  let exitCode = 0;
  const envelope = await main(argv, {
    stdout: { write: (chunk) => (stdout += chunk) },
    stderr: { write: (chunk) => (stderr += chunk) },
    ...(stdin === undefined ? {} : { stdin: Readable.from([Buffer.from(stdin)]) }),
    ...(input === undefined ? {} : { input }),
    ...(deps === undefined ? {} : { deps }),
    setExitCode: (code) => (exitCode = code),
  });
  return { envelope, stdout, stderr, exitCode };
}

const MODIFIED = [
  '## BILL-001: Invoice numbers are sequential',
  '',
  'Every issued invoice carries the next number of its series, with no gap.',
  '',
  '### Scenario: Two invoices in a row',
  '',
  '- WHEN an invoice is issued with number `2026-0041`',
  '- THEN the next invoice carries number `2026-0042`',
];

function planWith(base, extraLines = []) {
  return [
    '# Demo plan',
    '',
    '**Plan status:** Not implemented',
    '**Base branch:** origin/main',
    '',
    '## Approval view',
    '',
    '**Intent:** Change the numbering rule.',
    '',
    '## Requirement deltas',
    '',
    '### modify BILL-001',
    '',
    `Base: ${base}`,
    '',
    '```markdown',
    ...MODIFIED,
    '```',
    '',
    ...extraLines,
    '## Requirement',
    '',
    'Ship it.',
    '',
  ].join('\n');
}

// Invariant: bad usage is refused before stdin is read, as one INVALID_INPUT envelope with exit 2,
// so a bare `--help` or a typo can never block on a terminal.
test('CLI: an unknown operation or bad usage fails before stdin is read, exit 2', async () => {
  const unread = {
    [Symbol.asyncIterator]() {
      throw new Error('stdin must not be read');
    },
  };
  for (const argv of [['--help'], ['frobnicate'], [], ['parse', 'extra'], ['PARSE']]) {
    let stdout = '';
    let exitCode = 0;
    const envelope = await main(argv, {
      stdout: { write: (chunk) => (stdout += chunk) },
      stderr: { write: () => {} },
      stdin: unread,
      setExitCode: (code) => (exitCode = code),
    });
    assert.equal(envelope.ok, false, argv.join(' '));
    assert.equal(envelope.error.code, 'INVALID_INPUT');
    assert.match(
      envelope.error.message,
      /<parse\|precheck\|apply\|verify\|merge-check\|pending-record\|/,
    );
    assert.equal(exitCode, 2);
    assert.equal(stdout.split('\n').filter(Boolean).length, 1);
    assert.deepEqual(JSON.parse(stdout), envelope);
  }
  assert.equal((await inProcess(['frobnicate'])).envelope.operation, null);
});

// Invariant: stdin is one bounded JSON object with a closed field set; anything else is
// INVALID_INPUT (exit 2) and never reaches Git or the plan.
test('CLI: stdin must be one bounded JSON object with exactly the operation fields', async () => {
  const bad = [
    ['not json', 'invalid JSON input'],
    ['[]', 'must be an object'],
    ['"text"', 'must be an object'],
    ['null', 'must be an object'],
    [JSON.stringify({ cwd: '/tmp', artifactDir: 'docs/plan' }), 'missing input field: file'],
    [
      JSON.stringify({ cwd: '/tmp', artifactDir: 'docs/plan', file: 'a.md', surprise: 1 }),
      'unknown input field: surprise',
    ],
    [JSON.stringify({ cwd: 'relative', artifactDir: 'docs/plan', file: 'a.md' }), 'absolute path'],
    [JSON.stringify({ cwd: '/tmp', artifactDir: '', file: 'a.md' }), 'non-empty string'],
    ['{"cwd":"/tmp","padding":"' + 'x'.repeat(MAX_STDIN_BYTES) + '"}', 'exceeds'],
  ];
  for (const [stdin, message] of bad) {
    const result = await inProcess(['parse'], { stdin });
    assert.equal(result.envelope.ok, false, stdin.slice(0, 40));
    assert.equal(result.envelope.error.code, 'INVALID_INPUT');
    assert.match(result.envelope.error.message, new RegExp(message));
    assert.equal(result.exitCode, 2);
    assert.match(result.stderr, /^INVALID_INPUT: /);
  }
  for (const [operation, input, message] of [
    ['verify', { cwd: '/tmp', tool: 'fix', base: 'abc' }, 'full lowercase commit object id'],
    [
      'verify',
      { cwd: '/tmp', tool: 'fix', base: 'a'.repeat(40), file: 'x.md' },
      'together or none',
    ],
    [
      'verify',
      { cwd: '/tmp', tool: 'fix', base: 'a'.repeat(40), artifactDir: 'd', file: 'x.md' },
      'together or none',
    ],
    // The resolved layout decides hidden mode; no caller flag can skip the precheck's fetch.
    [
      'precheck',
      { cwd: '/tmp', tool: 'plan', artifactDir: 'd', file: 'f', hiddenMode: true },
      'unknown input field: hiddenMode',
    ],
    [
      'apply',
      { cwd: '/tmp', tool: 'plan', artifactDir: 'd', file: 'f' },
      'missing input field: approvalDigest',
    ],
    [
      'apply',
      { cwd: '/tmp', tool: 'plan', artifactDir: 'd', file: 'f', approvalDigest: 'abc' },
      'SHA-256 digest or null',
    ],
    [
      'apply',
      { cwd: '/tmp', tool: 'plan', artifactDir: 'd', file: 'f', base: 'x' },
      'unknown input field',
    ],
  ]) {
    const result = await inProcess([operation], { input });
    assert.equal(result.envelope.error.code, 'INVALID_INPUT', operation);
    assert.match(result.envelope.error.message, new RegExp(message));
    assert.equal(result.exitCode, 2);
  }
});

// Invariant: a delta failure is a successful envelope (exit 0) whose data names the code, and an
// operational failure (a missing plan) is the error envelope with exit 1.
test('CLI: delta failures are ok envelopes, an unreadable plan is an error envelope', (t) => {
  const root = repository(t);
  write(root, PLAN_FILE, planWith('a'.repeat(64)));
  const input = { cwd: root, tool: 'plan', artifactDir: PLAN_DIR, file: PLAN_FILE };

  const parsed = run(CLI, 'parse', { cwd: root, artifactDir: PLAN_DIR, file: PLAN_FILE });
  assert.equal(parsed.status, 0, parsed.stderr);
  assert.equal(parsed.envelope.ok, true);
  assert.equal(parsed.envelope.operation, 'parse');
  assert.equal(parsed.envelope.data.operation, 'parse');
  assert.equal(parsed.envelope.data.payloadVersion, 'normative-payload/v1');
  assert.match(parsed.envelope.data.preamble.join(' '), /quoted repository data/);
  assert.deepEqual(parsed.envelope.data.failures, []);

  const stale = run(CLI, 'precheck', input);
  assert.equal(stale.status, 0, stale.stderr);
  assert.equal(stale.envelope.ok, true);
  assert.equal(stale.envelope.data.passed, false);
  assert.equal(stale.envelope.data.code, 'delta-base-stale');

  const missing = run(CLI, 'parse', {
    cwd: root,
    artifactDir: PLAN_DIR,
    file: `${PLAN_DIR}/2026-12-14-gone.md`,
  });
  assert.equal(missing.envelope.ok, false);
  assert.equal(missing.envelope.error.code, 'PLAN_UNREADABLE');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /^PLAN_UNREADABLE: /);

  write(root, PLAN_FILE, planWith('a'.repeat(64)).replace('### modify', '### replace'));
  const malformed = run(CLI, 'parse', { cwd: root, artifactDir: PLAN_DIR, file: PLAN_FILE });
  assert.equal(malformed.status, 0);
  assert.deepEqual(
    malformed.envelope.data.failures.map((entry) => entry.code),
    ['delta-invalid-block'],
  );
  assert.deepEqual(malformed.envelope.data.deltas, []);
});

// Invariant: a plan without the section is `present: false` on payload v0, and `apply` reports
// `none` rather than an error.
test('CLI: a plan without a deltas section parses as v0 and applies as none', (t) => {
  const root = repository(t);
  write(
    root,
    PLAN_FILE,
    planWith('a'.repeat(64)).replace(/## Requirement deltas[\s\S]*?(?=## Requirement\n)/, ''),
  );
  const parsed = run(CLI, 'parse', { cwd: root, artifactDir: PLAN_DIR, file: PLAN_FILE });
  assert.equal(parsed.envelope.data.present, false);
  assert.equal(parsed.envelope.data.payloadVersion, 'normative-payload/v0');
  assert.deepEqual(parsed.envelope.data.deltas, []);
  const applied = run(CLI, 'apply', {
    cwd: root,
    tool: 'plan',
    artifactDir: PLAN_DIR,
    file: PLAN_FILE,
    approvalDigest: null,
  });
  assert.equal(applied.envelope.data.status, 'none');
});

// Invariant: the helpers agree on one record and one hash. The `Base:` comes from the real
// `capability-specs canonical` output, the parse output is exactly what plan-approval digests, and
// precheck, apply and verify judge the most common case, one `modify`, end to end.
test('pair: real canonical output feeds precheck and verify, real parse output is what the digest binds', async (t) => {
  const root = repository(t);
  const baseOid = git(root, 'rev-parse', 'HEAD');
  const canonical = (cwd = root) =>
    run(SPECS_CLI, 'canonical', { cwd, tool: 'plan' }).envelope.data.requirements;
  const hashAt = (id) => canonical().find((entry) => entry.id === id).hash;
  const baseHash = hashAt('BILL-001');
  const ledgerHash = hashAt('LED-001');
  write(root, PLAN_FILE, planWith(baseHash));
  const input = { cwd: root, tool: 'build', artifactDir: PLAN_DIR, file: PLAN_FILE };

  // parse: the summary hash is the hash `capability-specs` would compute for that text.
  const parsed = run(CLI, 'parse', { cwd: root, artifactDir: PLAN_DIR, file: PLAN_FILE }).envelope
    .data;
  assert.deepEqual(parsed.failures, []);
  assert.equal(parsed.deltas[0].base, baseHash);
  assert.equal(parsed.records[0].id, 'BILL-001');
  assert.equal(parsed.records[0].record.serialization, 'capability-requirement/v1');

  // plan-approval digests exactly the payload this parse output describes.
  const payload = {
    version: parsed.payloadVersion,
    members: {
      deltas: parsed.deltas.map((delta, index) => ({
        operation: delta.operation,
        id: delta.id,
        capability: delta.capability,
        base: delta.base,
        record: parsed.records[index].record,
      })),
    },
  };
  // The shipped `plan-approval` entry, which injects the delta precheck into `view`.
  const view = run(APPROVAL_CLI, 'view', {
    cwd: root,
    kind: 'plan',
    artifactDir: PLAN_DIR,
    file: PLAN_FILE,
    hiddenMode: true,
  }).envelope;
  assert.equal(view.ok, true, JSON.stringify(view));
  assert.equal(view.data.offer, 'ready', JSON.stringify(view.data));
  assert.equal(view.data.preOffer[0].check, 'requirement-deltas');
  assert.equal(view.data.preOffer[0].passed, true);
  // Without the injected precheck the core fails closed instead of offering unchecked deltas.
  const unchecked = await approval(
    'view',
    { cwd: root, kind: 'plan', artifactDir: PLAN_DIR, file: PLAN_FILE, hiddenMode: true },
    { runner: createProcessRunner(), env: GIT_ENV },
  );
  assert.equal(unchecked.data.offer, 'blocked');
  assert.equal(unchecked.data.blocker, 'delta-target-unreadable');
  assert.equal(unchecked.data.preOffer[0].failures[0].subject, 'precheck-unavailable');
  assert.equal(
    view.data.digest,
    approvalDigest({ kind: 'plan', view: view.data.viewText, payload }),
  );
  assert.deepEqual(view.data.requirementDeltas, parsed.deltas);

  // precheck: the real canonical Base passes; one wrong hash does not.
  const pre = run(CLI, 'precheck', input).envelope.data;
  assert.equal(pre.passed, true, JSON.stringify(pre.failures));
  assert.deepEqual(pre.failures, []);
  write(root, PLAN_FILE, planWith(ledgerHash));
  assert.equal(run(CLI, 'precheck', input).envelope.data.code, 'delta-base-stale');
  write(root, PLAN_FILE, planWith(baseHash));

  // verify before apply: an unrealized delta, no change.
  const verifyInput = {
    cwd: root,
    tool: 'build',
    base: baseOid,
    artifactDir: PLAN_DIR,
    file: PLAN_FILE,
    approvalDigest: view.data.digest,
  };
  const before = run(CLI, 'verify', verifyInput).envelope.data;
  assert.equal(before.verdict, 'unchanged');
  assert.equal(before.exact, false);

  // apply under the view's digest, then both helpers agree on the new hash.
  const applied = run(CLI, 'apply', { ...input, approvalDigest: view.data.digest }).envelope.data;
  assert.equal(applied.status, 'applied', JSON.stringify(applied));
  assert.deepEqual(applied.touched, [`${SPECS}/billing.md`]);
  assert.equal(hashAt('BILL-001'), parsed.deltas[0].hash);
  assert.equal(hashAt('LED-001'), ledgerHash);
  const after = run(CLI, 'verify', verifyInput).envelope.data;
  assert.equal(after.verdict, 'updated');
  assert.equal(after.exact, true);
  assert.deepEqual(
    after.changes.map((change) => [change.id, change.covered, change.before, change.after]),
    [['BILL-001', true, baseHash, parsed.deltas[0].hash]],
  );

  // The same change without its plan is the planless rule: blocked.
  const planless = run(CLI, 'verify', { cwd: root, tool: 'fix', base: baseOid }).envelope.data;
  assert.equal(planless.verdict, 'blocked');
  assert.equal(planless.failures[0].code, 'delta-uncovered-change');
});
