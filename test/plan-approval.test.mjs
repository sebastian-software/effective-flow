import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { main } from '../src/scripts/plan-approval.mjs';
import { approvalViewFromText } from '../src/scripts/plan-approval-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';

const CLI = fileURLToPath(new URL('../src/scripts/plan-approval.mjs', import.meta.url));
const PLAN_DIR = 'docs/plan';
const PLAN_FILE = `${PLAN_DIR}/2026-12-08-cli-plan.md`;
const PLAN_TEXT = [
  '# CLI plan',
  '',
  '## Approval view',
  '',
  '**Intent:** Approve through the CLI.',
  '',
  '## Requirement',
  '',
  'Body.',
  '',
].join('\n');
const DIGEST = approvalViewFromText(PLAN_TEXT, { kind: 'plan' }).digest;

function git(cwd, ...args) {
  const result = spawnSync(
    'git',
    [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=t@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } },
  );
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
}

function createRepo(t) {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-plan-approval-cli-')));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  git(repo, 'init', '--quiet', '-b', 'main');
  git(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  writeFileSync(join(repo, '.git', 'info', 'exclude'), '.effective-flow/\n');
  mkdirSync(join(repo, PLAN_DIR), { recursive: true });
  writeFileSync(join(repo, PLAN_FILE), PLAN_TEXT);
  git(repo, 'add', PLAN_FILE);
  git(repo, 'commit', '--quiet', '-m', 'docs: plan');
  return repo;
}

function run(argv, input, deps = {}) {
  const out = [];
  const err = [];
  const state = { exitCode: 0 };
  return main(argv, {
    ...(input === undefined ? {} : { input }),
    runner: createProcessRunner(),
    stdout: { write: (text) => out.push(text) },
    stderr: { write: (text) => err.push(text) },
    setExitCode: (code) => {
      state.exitCode = code;
    },
    ...deps,
  }).then((envelope) => ({ envelope, out: out.join(''), err: err.join(''), ...state }));
}

const input = (repo, extra = {}) => ({
  cwd: repo,
  kind: 'plan',
  artifactDir: PLAN_DIR,
  file: PLAN_FILE,
  ...extra,
});

test('cli: exactly one operation name is the only argument; anything else is a usage error with exit 2', async () => {
  for (const argv of [[], ['view', 'extra'], ['bogus'], ['--help']]) {
    const result = await run(argv, {});
    assert.equal(result.envelope.ok, false, JSON.stringify(argv));
    assert.equal(result.envelope.error.code, 'INVALID_INPUT', JSON.stringify(argv));
    assert.equal(result.exitCode, 2, JSON.stringify(argv));
    assert.equal(result.out.trim().split('\n').length, 1, 'exactly one envelope line');
    assert.match(result.err, /^INVALID_INPUT: /);
  }
});

test('cli: stdin must be one JSON object, and the schema is closed', async (t) => {
  const repo = createRepo(t);
  for (const raw of ['not json', '[]', '"text"']) {
    const result = await run(['view'], undefined, {
      stdin: Readable.from([raw]),
    });
    assert.equal(result.envelope.error.code, 'INVALID_INPUT', raw);
    assert.equal(result.exitCode, 2, raw);
  }
  const unknown = await run(['view'], { ...input(repo), extra: true });
  assert.equal(unknown.envelope.error.code, 'INVALID_INPUT');
  assert.match(unknown.envelope.error.message, /extra/);
});

test('cli view: prints one envelope with the digest and exits 0', async (t) => {
  const repo = createRepo(t);
  const result = await run(['view'], input(repo));
  assert.equal(result.exitCode, 0);
  assert.equal(result.err, '');
  const lines = result.out.trim().split('\n');
  assert.equal(lines.length, 1);
  const envelope = JSON.parse(lines[0]);
  assert.equal(envelope.ok, true);
  assert.equal(envelope.operation, 'view');
  assert.equal(envelope.data.digest, DIGEST);
  assert.equal(envelope.data.offer, 'ready');
});

test('cli receipt-write: an unattended or delegated call exits 3 with RECEIPT_WRITE_FORBIDDEN and writes nothing', async (t) => {
  const repo = createRepo(t);
  for (const extra of [
    { runState: 'unattended', invocation: 'top-level' },
    { runState: 'interactive', invocation: 'delegated' },
  ]) {
    const result = await run(['receipt-write'], input(repo, { ...extra, confirmedDigest: DIGEST }));
    assert.equal(result.envelope.error.code, 'RECEIPT_WRITE_FORBIDDEN');
    assert.equal(result.envelope.error.details.reason, 'receipt-write-forbidden');
    assert.equal(result.exitCode, 3);
    assert.match(result.err, /^RECEIPT_WRITE_FORBIDDEN: /);
  }
  assert.equal(existsSync(join(repo, '.effective-flow')), false);
});

test('cli: the shipped script runs as a process, reads stdin and records a confirmed receipt', async (t) => {
  const repo = createRepo(t);
  const call = (operation, payload) => {
    const result = spawnSync(process.execPath, [CLI, operation], {
      input: JSON.stringify(payload),
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' },
    });
    const lines = result.stdout.split('\n').filter(Boolean);
    assert.equal(lines.length, 1, result.stdout);
    return { status: result.status, envelope: JSON.parse(lines[0]), stderr: result.stderr };
  };

  const forbidden = call(
    'receipt-write',
    input(repo, { runState: 'unattended', invocation: 'top-level', confirmedDigest: DIGEST }),
  );
  assert.equal(forbidden.status, 3);
  assert.equal(forbidden.envelope.error.code, 'RECEIPT_WRITE_FORBIDDEN');

  const before = call('verify', input(repo));
  assert.equal(before.status, 0);
  assert.equal(before.envelope.data.state, 'absent');

  const written = call(
    'receipt-write',
    input(repo, { runState: 'interactive', invocation: 'top-level', confirmedDigest: DIGEST }),
  );
  assert.equal(written.status, 0, JSON.stringify(written.envelope));
  assert.equal(written.envelope.data.written, true);
  const receipt = JSON.parse(
    readFileSync(
      join(repo, '.effective-flow', 'plan-approvals', 'plan-2026-12-08-cli-plan.json'),
      'utf8',
    ),
  );
  assert.equal(receipt.digest, DIGEST);

  const after = call('verify', input(repo));
  assert.equal(after.envelope.data.state, 'approved');
  assert.equal(after.envelope.data.source, 'receipt');
  assert.match(after.envelope.data.line, /^Intent approval: approved \(receipt, [0-9a-f]{12}\)$/);
});

const CONCEPT_NAME = '2026-12-20-cli-concept';
const CONCEPT_TEXT = [
  '# CLI concept',
  '',
  '**Concept status:** Elaborated',
  '',
  '## Approval view',
  '',
  '**Intent:** Approve a whole concept file through the CLI.',
  '',
  '## Roadmap and work packages',
  '',
  '1. Only package',
  '   - Dependencies: none',
  `   - Handoff: \`Work package 1 of ${CONCEPT_NAME}.md\``,
  '',
  '## Open points',
  '',
  '- No open points.',
  '',
].join('\n');

test('cli run-concept: offers, records and verifies with its own line, and refuses foreign inputs', async (t) => {
  const repo = createRepo(t);
  const file = `docs/concept/${CONCEPT_NAME}.md`;
  mkdirSync(join(repo, 'docs/concept'), { recursive: true });
  writeFileSync(join(repo, file), CONCEPT_TEXT);
  const concept = (extra = {}) => ({
    cwd: repo,
    kind: 'run-concept',
    artifactDir: 'docs/concept',
    file,
    ...extra,
  });

  const view = await run(['view'], concept());
  assert.equal(view.exitCode, 0, view.out);
  assert.equal(view.envelope.data.offer, 'ready');
  const confirm = { confirmedDigest: view.envelope.data.digest };

  const forbidden = await run(
    ['receipt-write'],
    concept({ ...confirm, runState: 'unattended', invocation: 'top-level' }),
  );
  assert.equal(forbidden.exitCode, 3);
  assert.equal(forbidden.envelope.error.code, 'RECEIPT_WRITE_FORBIDDEN');

  for (const [operation, extra] of [
    ['offer-check', { ...confirm, offerCheckpoint: {} }],
    ['verify', { pullRequest: 9 }],
    ['verify', { hiddenMode: true }],
  ]) {
    const refused = await run([operation], concept(extra));
    assert.equal(refused.exitCode, 2, operation);
    assert.equal(refused.envelope.error.code, 'INVALID_INPUT', operation);
  }

  const written = await run(
    ['receipt-write'],
    concept({ ...confirm, runState: 'interactive', invocation: 'top-level' }),
  );
  assert.equal(written.exitCode, 0, written.out);
  const verified = await run(['verify'], concept());
  assert.equal(verified.envelope.data.state, 'approved');
  assert.match(verified.envelope.data.line, /^Run approval: approved \(receipt, [0-9a-f]{12}\)$/);
  assert.equal(verified.envelope.data.serializationVersion, 'concept-file/v1');
});

// Invariant: a person is asked to approve only a settled plan. `apply` rejects a plan with open
// points, so neither caller may collect an approval that the next step cannot use.
test('plan and review offer the intent approval only without open points or a required revision', () => {
  const prose = (file) =>
    readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.match(
    prose('shared/plan-approval.md'),
    /only for a settled plan: zero final `plan-lint` `openPoints` and no `Revision required` result/,
  );
  assert.match(
    prose('tools/plan.md'),
    /A positive retained `openPoints` count or `Revision required` skips the offer/,
  );
  assert.match(prose('tools/review.md'), /`open points remain`[^.]* suppresses it/);
});
