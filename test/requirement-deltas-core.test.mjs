import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import nodeFs from 'node:fs/promises';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import {
  canonicalCapabilitySpecs,
  canonicalRecord,
  MAX_SPEC_FILES_READ,
  parseSpec,
  requirementHash,
} from '../src/scripts/capability-specs-core.mjs';
import {
  approvalViewFromText,
  executeOperation as approval,
} from '../src/scripts/plan-approval-core.mjs';
import { planSectionsByMeaning } from '../src/scripts/plan-lint-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import {
  PAYLOAD_VERSION,
  checkForgeSquashIntegration,
  entryStateNamesPlan,
  executeOperation,
  parseDeltaSections,
  precheckDeltas,
  renderRequirement,
} from '../src/scripts/requirement-deltas-core.mjs';
import { entryStateText } from '../src/scripts/system-state-core.mjs';

const FIXTURES = fileURLToPath(new URL('./fixtures/capability-specs/', import.meta.url));
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
};
const SPECS = 'docs/system/specs';
const fixture = (name) => readFileSync(join(FIXTURES, 'english', name), 'utf8');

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

const deps = () => ({ runner: createProcessRunner(), env: GIT_ENV });
// The plan-approval deps the shipped `plan-approval.mjs` entry passes: the precheck is injected.
const approvalDeps = () => ({ ...deps(), precheckDeltas });

// The approval digest of the plan file as it is now, the value a run carries after approval.
const digestOf = (root, file = 'docs/plan/2026-12-14-demo.md') =>
  approvalViewFromText(readFileSync(join(root, file), 'utf8'), { kind: 'plan' }).digest;

function hashOf(text, id) {
  const requirement = parseSpec(text).requirements.find((entry) => entry.id === id);
  return requirementHash(canonicalRecord(requirement));
}

const MODIFIED_BILL_001 = [
  '## BILL-001: Invoice numbers are sequential',
  '',
  'Every issued invoice carries the next number of its series, with no gap.',
  '',
  '### Scenario: Two invoices in a row',
  '',
  '- WHEN an invoice is issued with number `2026-0041`',
  '- THEN the next invoice carries number `2026-0042`',
];

const NEW_EXPORT = [
  '## EXP-001: Exports are UTF-8',
  '',
  'Every export file is encoded as UTF-8.',
  '',
  '### Scenario: CSV export',
  '',
  '- WHEN a CSV export is written',
  '- THEN its bytes are valid UTF-8',
];

function planText({ deltas, base = 'origin/main' }) {
  return [
    '# Demo plan',
    '',
    '**Plan status:** Not implemented',
    `**Base branch:** ${base}`,
    '',
    '## Approval view',
    '',
    '**Intent:** Change billing.',
    '',
    '## Requirement deltas',
    '',
    ...deltas,
    '## Requirement',
    '',
    'Ship it.',
    '',
  ].join('\n');
}

const block = (heading, fields, lines) => [
  `### ${heading}`,
  '',
  ...fields.flatMap((field) => [field, '']),
  ...(lines ? ['```markdown', ...lines, '```', ''] : []),
];

function parsed(text) {
  return parseDeltaSections(planSectionsByMeaning(text, 'Requirement deltas'));
}

function repository(t, { files = {}, index } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-requirement-deltas-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const origin = join(base, 'origin.git');
  const root = join(base, 'main');
  mkdirSync(root);
  git(root, 'init', '--quiet', '--initial-branch=main');
  write(root, '.git/info/exclude', '.effective-flow/\n');
  write(root, 'README.md', '# Fixture\n');
  write(root, `${SPECS}/billing.md`, fixture('billing.md'));
  write(root, `${SPECS}/ledger.md`, fixture('ledger.md'));
  if (index !== null) {
    write(
      root,
      'docs/system/index.md',
      index ?? '# Fixture: test\n\n## Glossary\n\n## Architecture\n\n## Decisions\n',
    );
  }
  for (const [relative, content] of Object.entries(files)) write(root, relative, content);
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'fixture');
  spawnSync('git', ['init', '--quiet', '--bare', origin], { env: GIT_ENV });
  git(root, 'remote', 'add', 'origin', origin);
  git(root, 'push', '--quiet', 'origin', 'main');
  return { base, root, origin };
}

test('parse: four operations yield ordered v1 records; malformed blocks fail with their codes', () => {
  const billing = fixture('billing.md');
  const text = planText({
    deltas: [
      ...block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
      ...block('remove BILL-002', [`Base: ${hashOf(billing, 'BILL-002')}`]),
      ...block('add EXP-001', ['Capability: export'], NEW_EXPORT),
    ],
  });
  const result = parsed(text);
  assert.deepEqual(result.failures, []);
  assert.deepEqual(
    result.deltas.map((delta) => [delta.operation, delta.id, delta.capability]),
    [
      ['modify', 'BILL-001', null],
      ['remove', 'BILL-002', null],
      ['add', 'EXP-001', 'export'],
    ],
  );
  const repeated = parsed(
    planText({
      deltas: [
        ...block('add EXP-001', ['Capability: export'], NEW_EXPORT),
        ...block('add EXP-001', ['Capability: export'], NEW_EXPORT),
      ],
    }),
  );
  assert.deepEqual(
    repeated.failures.map((entry) => entry.code),
    ['delta-repeated-id'],
  );
  const contradictory = parsed(
    planText({
      deltas: [
        ...block('add EXP-001', ['Capability: export'], NEW_EXPORT),
        ...block('remove EXP-001', [`Base: ${'a'.repeat(64)}`]),
      ],
    }),
  );
  assert.deepEqual(
    contradictory.failures.map((entry) => entry.code),
    ['delta-contradictory-operations'],
  );
  const mismatch = parsed(
    planText({ deltas: block('add EXP-002', ['Capability: export'], NEW_EXPORT) }),
  );
  assert.deepEqual(
    mismatch.failures.map((entry) => entry.code),
    ['delta-id-mismatch'],
  );
});

test('render: every fixture requirement renders back to its own hash', () => {
  for (const name of ['billing.md', 'ledger.md', 'pricing.md', 'retention.md']) {
    for (const requirement of parseSpec(fixture(name)).requirements) {
      if (requirement.codes.length > 0) continue;
      const record = canonicalRecord(requirement);
      const text = ['# Title', '', ...renderRequirement(record)].join('\n');
      assert.equal(hashOf(text, record.id), requirementHash(record), `${name} ${record.id}`);
    }
  }
});

test('payload: a plan with deltas binds v1; a delta-free plan keeps its v0 digest', () => {
  const billing = fixture('billing.md');
  const deltas = block(
    'modify BILL-001',
    [`Base: ${hashOf(billing, 'BILL-001')}`],
    MODIFIED_BILL_001,
  );
  const withDeltas = approvalViewFromText(planText({ deltas }), { kind: 'plan' });
  const without = approvalViewFromText(
    planText({ deltas: [] }).replace('## Requirement deltas\n\n', ''),
    {
      kind: 'plan',
    },
  );
  assert.equal(withDeltas.offer, 'ready');
  assert.notEqual(withDeltas.digest, without.digest);
  assert.equal(withDeltas.requirementDeltas.length, 1);
  const edited = approvalViewFromText(
    planText({ deltas: deltas.map((line) => line.replace('`2026-0042`', '`2026-0043`')) }),
    { kind: 'plan' },
  );
  assert.notEqual(edited.digest, withDeltas.digest);
  assert.equal(PAYLOAD_VERSION, 'normative-payload/v1');
});

test('apply, re-apply, verify and precheck on a fixture repository', async (t) => {
  const { root } = repository(t);
  const billing = fixture('billing.md');
  const baseOid = git(root, 'rev-parse', 'HEAD');
  const deltas = [
    ...block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
    ...block('remove BILL-002', [`Base: ${hashOf(billing, 'BILL-002')}`]),
    ...block('add EXP-001', ['Capability: export'], NEW_EXPORT),
  ];
  write(root, 'docs/plan/2026-12-14-demo.md', planText({ deltas }));
  const input = {
    cwd: root,
    tool: 'build',
    artifactDir: 'docs/plan',
    file: 'docs/plan/2026-12-14-demo.md',
  };

  const precheck = await executeOperation('precheck', input, deps());
  assert.equal(precheck.ok, true, JSON.stringify(precheck));
  assert.equal(precheck.data.passed, true, JSON.stringify(precheck.data.failures));

  const view = await approval(
    'view',
    // A local remote path has no forge identity, so the view binds the local repository ID
    // (`hiddenMode`); the layout is standard, so the precheck still fetches the base branch.
    {
      cwd: root,
      kind: 'plan',
      artifactDir: 'docs/plan',
      file: 'docs/plan/2026-12-14-demo.md',
      hiddenMode: true,
    },
    approvalDeps(),
  );
  assert.equal(view.data.offer, 'ready', JSON.stringify(view.data));
  assert.equal(view.data.preOffer[0].check, 'requirement-deltas');
  assert.equal(view.data.preOffer[0].oid, git(root, 'rev-parse', 'HEAD'));
  assert.match(view.data.preamble.join(' '), /requirementDeltas, deltaFailures, preOffer/);
  const digest = view.data.digest;

  const applied = await executeOperation('apply', { ...input, approvalDigest: digest }, deps());
  assert.equal(applied.ok, true, JSON.stringify(applied));
  assert.equal(applied.data.status, 'applied', JSON.stringify(applied.data));
  assert.deepEqual(applied.data.touched.sort(), [
    'docs/system/index.md',
    `${SPECS}/billing.md`,
    `${SPECS}/export.md`,
  ]);
  const after = await canonicalCapabilitySpecs({ cwd: root, tool: 'build' }, deps());
  const ids = after.requirements.map((entry) => entry.id);
  assert.ok(ids.includes('EXP-001') && ids.includes('BILL-001') && !ids.includes('BILL-002'));
  assert.ok(readFileSync(join(root, `${SPECS}/billing.md`), 'utf8').includes('- BILL-002'));
  assert.ok(readFileSync(join(root, 'docs/system/index.md'), 'utf8').includes('(specs/export.md)'));

  const again = await executeOperation('apply', { ...input, approvalDigest: digest }, deps());
  assert.equal(again.data.status, 'unchanged', JSON.stringify(again.data));

  const verified = await executeOperation(
    'verify',
    {
      cwd: root,
      tool: 'build',
      base: baseOid,
      artifactDir: 'docs/plan',
      file: input.file,
      approvalDigest: digest,
    },
    deps(),
  );
  assert.equal(verified.data.verdict, 'updated', JSON.stringify(verified.data));
  assert.equal(verified.data.exact, true);
  const planless = await executeOperation(
    'verify',
    { cwd: root, tool: 'fix', base: baseOid },
    deps(),
  );
  assert.equal(planless.data.verdict, 'blocked');

  // The target moved: commit and push the applied specs, so every Base is stale there.
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'apply');
  git(root, 'push', '--quiet', 'origin', 'main');
  const stale = await executeOperation('precheck', input, deps());
  assert.equal(stale.data.passed, false);
  assert.equal(stale.data.code, 'delta-base-stale');
  assert.deepEqual(
    stale.data.failures.map((entry) => [entry.code, entry.id]),
    [
      ['delta-base-stale', 'BILL-001'],
      ['delta-unknown-id', 'BILL-002'],
      ['delta-id-used', 'EXP-001'],
    ],
  );
  const staleView = await approval(
    'view',
    { cwd: root, kind: 'plan', artifactDir: 'docs/plan', file: input.file, hiddenMode: true },
    approvalDeps(),
  );
  assert.equal(staleView.data.offer, 'blocked');
  assert.equal(staleView.data.blocker, 'delta-base-stale');

  git(root, 'remote', 'remove', 'origin');
  const unreadable = await executeOperation('precheck', input, deps());
  assert.equal(unreadable.data.code, 'delta-origin-missing');
});

// ---------------------------------------------------------------------------------------------
// Test phase: operations, rejections, precheck history, apply and verify

const PLAN_FILE = 'docs/plan/2026-12-14-demo.md';
const SHA_A = 'a'.repeat(64);
const MISSING_THEN = readFileSync(join(FIXTURES, 'invalid', 'spec-missing-then.txt'), 'utf8');
const ledger = fixture('ledger.md');
const billing = fixture('billing.md');

const planInput = (root, extra = {}) => ({
  cwd: root,
  tool: 'build',
  artifactDir: 'docs/plan',
  file: PLAN_FILE,
  ...extra,
});

function recordLines(id, name = 'Changed name') {
  return [
    `## ${id}: ${name}`,
    '',
    'The behavior is stated once.',
    '',
    '### Scenario: One case',
    '',
    '- WHEN a thing happens',
    '- THEN the result follows',
  ];
}

// LED-001 as its spec file holds it, with a new name: the whole requirement of a `rename`.
const RENAMED_LED_001 = ledger
  .split('\n')
  .slice(2)
  .join('\n')
  .trim()
  .replace('Retention follows the posting year', 'Retention follows the booking year')
  .split('\n');

const withPlan = (root, deltas) => write(root, PLAN_FILE, planText({ deltas }));

// `apply` carries the plan's current digest, as a run with a verified approval does.
const applyInput = (root, extra = {}) =>
  planInput(root, { approvalDigest: digestOf(root), ...extra });

async function operate(operation, root, deltas, extra = {}) {
  withPlan(root, deltas);
  const input = operation === 'apply' ? applyInput(root, extra) : planInput(root, extra);
  return executeOperation(operation, input, deps());
}

async function canonicalById(root) {
  const data = await canonicalCapabilitySpecs({ cwd: root, tool: 'build' }, deps());
  return new Map(data.requirements.map((entry) => [entry.id, entry]));
}

const fourOperations = () => [
  ...block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
  ...block('remove BILL-002', [`Base: ${hashOf(billing, 'BILL-002')}`]),
  ...block('rename LED-001', [`Base: ${hashOf(ledger, 'LED-001')}`], RENAMED_LED_001),
  ...block('add EXP-001', ['Capability: export'], NEW_EXPORT),
];

// Invariant: every operation parses to one ordered record, and each malformed block or contradictory
// pair is rejected with its own code, never merged into a generic parse error.
test('parse: rename keeps its ID, and each malformed block fails with its own code', () => {
  const result = parsed(planText({ deltas: fourOperations() }));
  assert.deepEqual(result.failures, []);
  assert.deepEqual(
    result.deltas.map((delta) => [delta.operation, delta.id, delta.base === null]),
    [
      ['modify', 'BILL-001', false],
      ['remove', 'BILL-002', false],
      ['rename', 'LED-001', false],
      ['add', 'EXP-001', true],
    ],
  );
  assert.equal(result.deltas[2].record.name, 'Retention follows the booking year');

  const codesOf = (deltas) => parsed(planText({ deltas })).failures.map((entry) => entry.code);
  const two = [
    '## EXP-001: One',
    '',
    '### Scenario: S',
    '',
    '- WHEN a',
    '- THEN b',
    '',
    '## EXP-002: Two',
    '',
    '### Scenario: S',
    '',
    '- WHEN a',
    '- THEN b',
  ];
  assert.deepEqual(codesOf(block('add EXP-001', ['Capability: export'], two)), [
    'delta-invalid-record',
  ]);
  assert.deepEqual(codesOf(block('replace EXP-001', ['Capability: export'], NEW_EXPORT)), [
    'delta-invalid-block',
  ]);
  assert.deepEqual(codesOf(block('add EXP-001', [], NEW_EXPORT)), ['delta-invalid-block']);
  assert.deepEqual(
    codesOf(block('add EXP-001', ['Capability: export', `Base: ${SHA_A}`], NEW_EXPORT)),
    ['delta-invalid-block'],
  );
  assert.deepEqual(codesOf(block('modify EXP-001', ['Base: not-a-hash'], NEW_EXPORT)), [
    'delta-invalid-block',
  ]);
  assert.deepEqual(codesOf(block('remove EXP-001', [`Base: ${SHA_A}`], NEW_EXPORT)), [
    'delta-invalid-block',
  ]);
  assert.deepEqual(codesOf(block('rename EXP-001', [`Base: ${SHA_A}`])), ['delta-invalid-block']);
  const unterminated = codesOf(
    block('add EXP-001', ['Capability: export'], NEW_EXPORT).slice(0, -2),
  );
  assert.ok(unterminated.length > 0);
  assert.ok(
    unterminated.every((code) => code === 'delta-invalid-block'),
    'an unterminated fence',
  );
  assert.equal(
    parsed(planText({ deltas: [] }).replace('## Requirement deltas\n\n', '')).present,
    false,
  );
  assert.deepEqual(codesOf([]), ['delta-invalid-block'], 'an empty section');

  // Failures quote bounded data and name their repair path.
  const [entry] = parsed(
    planText({ deltas: block('add EXP-002', ['Capability: export'], NEW_EXPORT) }),
  ).failures;
  assert.equal(entry.repair, 'correct the delta in the plan and renew approval');
  assert.ok(entry.subject.length <= 120);
});

// Invariant: the target's spec set decides every precondition, each with its own code, and the
// target's own structural debt is reported as inherited, never as a failure of the delta.
test('precheck: each precondition fails with its own code and repair path, inherited debt aside', async (t) => {
  const { root } = repository(t, { files: { [`${SPECS}/exports.md`]: MISSING_THEN } });
  const cases = [
    [
      'delta-id-used',
      block('add BILL-001', ['Capability: billing'], recordLines('BILL-001')),
      'BILL-001',
    ],
    [
      'delta-id-retired',
      block('add BILL-000', ['Capability: billing'], recordLines('BILL-000')),
      'BILL-000',
    ],
    [
      'delta-id-used',
      block('add EXP-003', ['Capability: exports'], recordLines('EXP-003')),
      'EXP-003',
    ],
    ...['modify', 'rename'].flatMap((operation) =>
      ['BILL-777', 'BILL-000'].map((id) => [
        'delta-unknown-id',
        block(`${operation} ${id}`, [`Base: ${SHA_A}`], recordLines(id)),
        id,
      ]),
    ),
    ['delta-unknown-id', block('remove BILL-777', [`Base: ${SHA_A}`]), 'BILL-777'],
    ['delta-unknown-id', block('remove BILL-000', [`Base: ${SHA_A}`]), 'BILL-000'],
    [
      'delta-withheld-id',
      block('modify EXP-003', [`Base: ${SHA_A}`], recordLines('EXP-003')),
      'EXP-003',
    ],
    ['delta-withheld-id', block('remove EXP-003', [`Base: ${SHA_A}`]), 'EXP-003'],
    [
      'delta-withheld-id',
      block('rename EXP-003', [`Base: ${SHA_A}`], recordLines('EXP-003')),
      'EXP-003',
    ],
    [
      'delta-cross-file-move',
      block(
        'modify BILL-001',
        [`Base: ${hashOf(billing, 'BILL-001')}`, 'Capability: ledger'],
        MODIFIED_BILL_001,
      ),
      'BILL-001',
    ],
    [
      'delta-cross-file-move',
      block('remove BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`, 'Capability: ledger']),
      'BILL-001',
    ],
    [
      'delta-rename-unchanged',
      block('rename BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
      'BILL-001',
    ],
    [
      'delta-base-stale',
      block('modify BILL-001', [`Base: ${SHA_A}`], MODIFIED_BILL_001),
      'BILL-001',
    ],
    ['delta-base-stale', block('remove BILL-002', [`Base: ${SHA_A}`]), 'BILL-002'],
  ];
  for (const [code, deltas, id] of cases) {
    const result = await operate('precheck', root, deltas);
    const label = `${code} ${deltas[0]}`;
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.data.passed, false, label);
    assert.equal(result.data.code, code, label);
    assert.deepEqual(
      result.data.failures.map((entry) => [entry.code, entry.id]),
      [[code, id]],
      label,
    );
    assert.equal(result.data.repair, result.data.failures[0].repair, label);
    assert.ok(
      result.data.inherited.some((entry) => entry.path.endsWith('exports.md')),
      `${label}: the target's own failure is inherited`,
    );
  }
  const repairs = {};
  for (const code of ['delta-base-stale', 'delta-withheld-id', 'delta-cross-file-move']) {
    const [, deltas] = cases.find((entry) => entry[0] === code);
    repairs[code] = (await operate('precheck', root, deltas)).data.repair;
  }
  assert.equal(
    repairs['delta-base-stale'],
    'rebase the delta on the current target and renew approval',
  );
  assert.match(repairs['delta-withheld-id'], /fix the requirement-scoped diagnostic/);
  assert.match(repairs['delta-cross-file-move'], /not a delta/);

  // A valid delta passes although the target carries debt of its own.
  const valid = await operate(
    'precheck',
    root,
    block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
  );
  assert.equal(valid.data.passed, true, JSON.stringify(valid.data.failures));
  assert.deepEqual(valid.data.failures, []);
  assert.ok(valid.data.inherited.length > 0);
  assert.match(valid.data.oid, /^[0-9a-f]{40}$/);
});

// Invariant: a structurally invalid plan is judged from the plan text alone, with no target read.
test('precheck: a structural failure names the delta code and reads no target', async (t) => {
  const { root } = repository(t);
  const calls = [];
  const real = createProcessRunner();
  const counting = async (call) => {
    calls.push(call);
    return real(call);
  };
  withPlan(root, [
    ...block('add EXP-001', ['Capability: export'], NEW_EXPORT),
    ...block('remove EXP-001', [`Base: ${SHA_A}`]),
  ]);
  const result = await executeOperation('precheck', planInput(root), {
    runner: counting,
    env: GIT_ENV,
  });
  assert.equal(result.data.passed, false);
  assert.equal(result.data.code, 'delta-contradictory-operations');
  assert.equal(calls.length, 0);
});

// Invariant: the precheck reads the fetched tip of the plan's base branch, so a target that moved
// after approval, an unreadable target and a retired ID are each found there, not in the checkout.
test('precheck: a target that moved, vanished or retired an ID blocks with its code and repair', async (t) => {
  const { base, root, origin } = repository(t);
  const deltas = block(
    'modify BILL-001',
    [`Base: ${hashOf(billing, 'BILL-001')}`],
    MODIFIED_BILL_001,
  );
  const fresh = await operate('precheck', root, deltas);
  assert.equal(fresh.data.passed, true, JSON.stringify(fresh.data));
  const approvedTip = fresh.data.oid;

  // Another change lands on the target; the local checkout still holds the approved text.
  const other = join(base, 'other');
  git(base, 'clone', '--quiet', '--branch', 'main', origin, other);
  write(other, `${SPECS}/billing.md`, billing.replace('no gap and no reuse', 'no gap, ever'));
  git(other, 'commit', '--quiet', '-am', 'edit BILL-001 on the target');
  git(other, 'push', '--quiet', 'origin', 'main');
  const moved = await operate('precheck', root, deltas);
  assert.equal(moved.data.passed, false);
  assert.equal(moved.data.code, 'delta-base-stale');
  assert.equal(moved.data.repair, 'rebase the delta on the current target and renew approval');
  assert.notEqual(moved.data.oid, approvedTip);

  // The target retires BILL-002 afterwards: a modify of it is unknown, an add of it retired.
  write(
    other,
    `${SPECS}/billing.md`,
    readFileSync(join(other, SPECS, 'billing.md'), 'utf8').replace(
      /## BILL-002[\s\S]*?(?=## Retired)/,
      '',
    ),
  );
  write(
    other,
    `${SPECS}/billing.md`,
    readFileSync(join(other, SPECS, 'billing.md'), 'utf8').replace(
      '- BILL-000',
      '- BILL-000\n- BILL-002',
    ),
  );
  git(other, 'commit', '--quiet', '-am', 'retire BILL-002 on the target');
  git(other, 'push', '--quiet', 'origin', 'main');
  const retiredModify = await operate(
    'precheck',
    root,
    block('modify BILL-002', [`Base: ${hashOf(billing, 'BILL-002')}`], recordLines('BILL-002')),
  );
  assert.equal(retiredModify.data.code, 'delta-unknown-id');
  assert.match(retiredModify.data.failures[0].subject, /retired, not live/);
  const retiredAdd = await operate(
    'precheck',
    root,
    block('add BILL-002', ['Capability: billing'], recordLines('BILL-002')),
  );
  assert.equal(retiredAdd.data.code, 'delta-id-retired');

  // A missing or invalid base-branch header has its own code and repair; a branch the remote lacks
  // is an unreadable target.
  for (const text of [
    planText({ deltas }).replace(/\*\*Base branch:\*\*.*\n/, ''),
    planText({ deltas, base: 'main' }),
  ]) {
    write(root, PLAN_FILE, text);
    const headerless = await executeOperation('precheck', planInput(root), deps());
    assert.equal(headerless.data.code, 'delta-base-branch-missing');
    assert.match(headerless.data.repair, /add a valid \*\*Base branch:\*\* header/);
  }
  write(root, PLAN_FILE, planText({ deltas, base: 'origin/no-such-branch' }));
  const absent = await executeOperation('precheck', planInput(root), deps());
  assert.equal(absent.data.code, 'delta-target-unreadable');
  assert.equal(absent.data.repair, 'rebase the delta on the current target and renew approval');

  // A checkout without `origin` names the missing remote, not a stale delta.
  git(root, 'remote', 'remove', 'origin');
  withPlan(root, deltas);
  const unreadable = await executeOperation('precheck', planInput(root), deps());
  assert.equal(unreadable.data.passed, false);
  assert.equal(unreadable.data.code, 'delta-origin-missing');
  assert.equal(
    unreadable.data.repair,
    'add the `origin` remote that holds the base branch, then precheck again',
  );
});

// Invariant: the target's own structural failures never become the delta's: a delta against a
// healthy requirement passes and the debt is listed beside it.
test('precheck: inherited structural failures are reported as inherited and do not block', async (t) => {
  const { root } = repository(t, { files: { [`${SPECS}/exports.md`]: MISSING_THEN } });
  const result = await operate(
    'precheck',
    root,
    block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
  );
  assert.equal(result.data.passed, true);
  assert.deepEqual(result.data.failures, []);
  assert.deepEqual(
    result.data.inherited.map((entry) => [entry.code, entry.path.split('/').at(-1)]),
    [['spec-missing-then', 'exports.md']],
  );
});

// Invariant: apply renders each of the four operations so that `capability-specs canonical` yields
// exactly the delta records for the touched IDs and the old hashes for every other requirement.
test('apply: all four operations realize their records and leave every other hash unchanged', async (t) => {
  const { root } = repository(t, { files: { [`${SPECS}/pricing.md`]: fixture('pricing.md') } });
  const before = await canonicalById(root);
  const deltas = fourOperations();
  const applied = await operate('apply', root, deltas);
  assert.equal(applied.data.status, 'applied', JSON.stringify(applied.data));
  assert.deepEqual(applied.data.touched.sort(), [
    'docs/system/index.md',
    `${SPECS}/billing.md`,
    `${SPECS}/export.md`,
    `${SPECS}/ledger.md`,
  ]);
  const after = await canonicalById(root);
  for (const delta of parsed(planText({ deltas })).deltas) {
    if (delta.operation === 'remove') {
      assert.equal(after.has(delta.id), false, delta.id);
      continue;
    }
    assert.equal(after.get(delta.id).hash, requirementHash(delta.record), delta.id);
  }
  assert.equal(after.get('EXP-001').path, `${SPECS}/export.md`);
  assert.equal(after.get('LED-001').name, 'Retention follows the booking year');
  assert.equal(after.get('LED-001').path, `${SPECS}/ledger.md`, 'a rename stays in its file');
  for (const id of before.keys()) {
    if (['BILL-001', 'BILL-002', 'LED-001'].includes(id)) continue;
    assert.equal(after.get(id)?.hash, before.get(id).hash, `${id} is untouched`);
  }
  // The edited files remain valid spec files with no new structural failure.
  const checked = await canonicalCapabilitySpecs({ cwd: root, tool: 'build' }, deps());
  assert.deepEqual(checked.failures, []);
});

// Invariant: a removal is recorded under `## Retired`, keeping the earlier retired IDs, so the ID
// can never come back.
test('apply: remove appends the ID to ## Retired and a later add of it is refused', async (t) => {
  const { root } = repository(t);
  const removal = block('remove BILL-002', [`Base: ${hashOf(billing, 'BILL-002')}`]);
  const applied = await operate('apply', root, removal);
  assert.equal(applied.data.status, 'applied', JSON.stringify(applied.data));
  const text = readFileSync(join(root, SPECS, 'billing.md'), 'utf8');
  assert.deepEqual(parseSpec(text).retired, ['BILL-000', 'BILL-002']);
  assert.deepEqual(
    parseSpec(text).requirements.map((entry) => entry.id),
    ['BILL-001'],
  );
  assert.ok(
    text.includes('BILL-001: Invoice numbers are sequential'),
    'the other requirement stays',
  );
  const reuse = await operate(
    'apply',
    root,
    block('add BILL-002', ['Capability: billing'], recordLines('BILL-002')),
  );
  assert.equal(reuse.data.status, 'blocked');
  assert.equal(reuse.data.code, 'delta-id-retired');
  assert.equal(readFileSync(join(root, SPECS, 'billing.md'), 'utf8'), text);

  // A file without a retired section gets one.
  const { root: second } = repository(t);
  const ledgerRemoval = block('remove LED-001', [`Base: ${hashOf(ledger, 'LED-001')}`]);
  assert.equal((await operate('apply', second, ledgerRemoval)).data.status, 'applied');
  assert.deepEqual(parseSpec(readFileSync(join(second, SPECS, 'ledger.md'), 'utf8')).retired, [
    'LED-001',
  ]);
});

// Invariant: the first `add` of a capability creates its file and one entry line in the system
// entry; a later add to a known capability creates neither.
test('apply: a first add creates the capability file and its entry line, a second add only the block', async (t) => {
  const { root } = repository(t);
  const first = await operate(
    'apply',
    root,
    block('add EXP-001', ['Capability: export'], NEW_EXPORT),
  );
  assert.deepEqual(first.data.touched.sort(), ['docs/system/index.md', `${SPECS}/export.md`]);
  assert.equal(first.data.entry, 'updated');
  const created = readFileSync(join(root, SPECS, 'export.md'), 'utf8');
  assert.equal(parseSpec(created).requirements[0].id, 'EXP-001');
  const entry = readFileSync(join(root, 'docs/system/index.md'), 'utf8');
  assert.equal(entry.match(/\(specs\/export\.md\)/g).length, 1);
  assert.match(entry, /## Capabilities\n\n- \[Export\]\(specs\/export\.md\)/);

  const second = await operate(
    'apply',
    root,
    block(
      'add EXP-002',
      ['Capability: export'],
      NEW_EXPORT.map((line) => line.replace('EXP-001', 'EXP-002')),
    ),
  );
  assert.deepEqual(second.data.touched, [`${SPECS}/export.md`]);
  assert.equal(second.data.entry, null);
  assert.deepEqual(
    parseSpec(readFileSync(join(root, SPECS, 'export.md'), 'utf8')).requirements.map(
      (entry) => entry.id,
    ),
    ['EXP-001', 'EXP-002'],
  );
  assert.equal(readFileSync(join(root, 'docs/system/index.md'), 'utf8'), entry);

  // An entry that already lists capabilities gets the new line after them, inside its section.
  const { root: listed } = repository(t, {
    index: '# Fixture\n\n## Capabilities\n\n- [Billing](specs/billing.md)\n\n## Glossary\n',
  });
  await operate('apply', listed, block('add EXP-001', ['Capability: export'], NEW_EXPORT));
  assert.match(
    readFileSync(join(listed, 'docs/system/index.md'), 'utf8'),
    /## Capabilities\n\n- \[Billing\]\(specs\/billing\.md\)\n- \[Export\]\(specs\/export\.md\)\n\n## Glossary/,
  );

  // Without a system entry the file is still created and the missing entry is reported.
  const { root: bare } = repository(t, { index: null });
  const noEntry = await operate(
    'apply',
    bare,
    block('add EXP-001', ['Capability: export'], NEW_EXPORT),
  );
  assert.equal(noEntry.data.status, 'applied', JSON.stringify(noEntry.data));
  assert.equal(noEntry.data.entry, 'entry-absent');
  assert.deepEqual(noEntry.data.touched, [`${SPECS}/export.md`]);
});

// Invariant: applying a plan to a candidate that already carries its result writes nothing, and
// applying it to any other state fails before a byte is written.
test('apply: re-apply is a no-op, a diverging candidate fails without writing, no plan is none', async (t) => {
  const { root } = repository(t);
  const deltas = fourOperations();
  assert.equal((await operate('apply', root, deltas)).data.status, 'applied');
  const snapshot = () =>
    ['billing.md', 'ledger.md', 'export.md'].map((name) =>
      readFileSync(join(root, SPECS, name), 'utf8'),
    );
  const applied = snapshot();
  const again = await operate('apply', root, deltas);
  assert.equal(again.data.status, 'unchanged', JSON.stringify(again.data));
  assert.deepEqual(again.data.touched, []);
  assert.deepEqual(again.data.realized.sort(), ['BILL-001', 'BILL-002', 'EXP-001', 'LED-001']);
  assert.deepEqual(snapshot(), applied);

  // A candidate that carries another version of a delta's requirement is not the approved base.
  const { root: other } = repository(t);
  write(other, `${SPECS}/billing.md`, billing.replace('no gap and no reuse', 'no gap, ever'));
  const before = readFileSync(join(other, SPECS, 'billing.md'), 'utf8');
  const diverged = await operate('apply', other, [
    ...block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
    ...block('add EXP-001', ['Capability: export'], NEW_EXPORT),
  ]);
  assert.equal(diverged.data.status, 'blocked');
  assert.equal(diverged.data.code, 'delta-base-stale');
  assert.equal(readFileSync(join(other, SPECS, 'billing.md'), 'utf8'), before);
  assert.equal(existsSync(join(other, SPECS, 'export.md')), false, 'nothing was written');

  // A plan without the section applies nothing.
  withPlan(root, []);
  write(root, PLAN_FILE, planText({ deltas: [] }).replace('## Requirement deltas\n\n', ''));
  const none = await executeOperation('apply', planInput(root, { approvalDigest: null }), deps());
  assert.equal(none.data.status, 'none');
  assert.deepEqual(none.data.touched, []);

  // A malformed section blocks apply with its structural code.
  const invalid = await operate(
    'apply',
    root,
    block('add EXP-009', ['Capability: export'], NEW_EXPORT),
  );
  assert.equal(invalid.data.status, 'blocked');
  assert.equal(invalid.data.code, 'delta-id-mismatch');
});

// Invariant: when the written files do not hash to the delta records, verify fails the apply as a
// rendering defect, never as a stale plan, and every file it wrote is restored byte for byte, the
// created ones removed.
test('apply: a written result that diverges from its records fails verify and restores every file', async (t) => {
  const { root } = repository(t);
  const files = () => ({
    billing: readFileSync(join(root, SPECS, 'billing.md'), 'utf8'),
    ledger: readFileSync(join(root, SPECS, 'ledger.md'), 'utf8'),
    index: readFileSync(join(root, 'docs/system/index.md'), 'utf8'),
    listing: readdirSync(join(root, SPECS)).sort(),
  });
  const before = files();
  // A filesystem whose write corrupts one scenario, as a rendering defect would.
  const corrupting = {
    ...nodeFs,
    writeFile: (target, text, options) =>
      nodeFs.writeFile(target, String(text).replace('with no gap.', 'with no gap!'), options),
  };
  withPlan(root, [
    ...block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
    ...block('add EXP-001', ['Capability: export'], NEW_EXPORT),
  ]);
  const result = await executeOperation('apply', applyInput(root), { ...deps(), fs: corrupting });
  assert.equal(result.data.status, 'blocked', JSON.stringify(result.data));
  assert.equal(result.data.code, 'delta-render-diverged');
  assert.match(result.data.repair, /^a rendering defect, not a plan error/);
  assert.deepEqual(
    result.data.failures.map((entry) => [entry.code, entry.id]),
    [['delta-render-diverged', 'BILL-001']],
  );
  assert.deepEqual(result.data.touched, []);
  assert.equal(result.data.restored, true);
  assert.deepEqual(result.data.leftover, []);
  assert.deepEqual(files(), before);
  // Every original retained on the way, by the write and by its undo, is named in the result.
  assert.ok(result.data.retained.length >= 1, JSON.stringify(result.data));
  for (const entry of result.data.retained) {
    assert.match(entry, /^\.effective-flow\/requirement-deltas\/retained\//);
  }
});

// Invariant: hidden mode never applies at archival; it reports the deltas as pending.
test('apply: hidden mode reports pending and writes nothing', async (t) => {
  const { root } = repository(t);
  write(
    root,
    '.effective-flow/project-setup.md',
    '# Effective Flow project setup\n\n## Status\n\nActive\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n| visibility | hidden |\n',
  );
  const before = readFileSync(join(root, SPECS, 'billing.md'), 'utf8');
  const result = await operate(
    'apply',
    root,
    block('modify BILL-001', [`Base: ${SHA_A}`], MODIFIED_BILL_001),
  );
  assert.equal(result.data.status, 'pending', JSON.stringify(result.data));
  assert.equal(result.data.code, 'delta-hidden-pending');
  assert.deepEqual(result.data.touched, []);
  assert.equal(readFileSync(join(root, SPECS, 'billing.md'), 'utf8'), before);

  // Hidden mode is decided before the digest: a hidden plan without a matching digest still
  // reports pending, for apply and for verify, never `delta-approval-mismatch`.
  for (const approvalDigest of [null, 'b'.repeat(64)]) {
    const unapproved = await executeOperation('apply', planInput(root, { approvalDigest }), deps());
    assert.equal(unapproved.data.status, 'pending', JSON.stringify(unapproved.data));
    assert.equal(unapproved.data.code, 'delta-hidden-pending');
    const verified = await executeOperation(
      'verify',
      {
        cwd: root,
        tool: 'build',
        base: git(root, 'rev-parse', 'HEAD'),
        artifactDir: 'docs/plan',
        file: PLAN_FILE,
        approvalDigest,
      },
      deps(),
    );
    assert.equal(verified.data.verdict, 'pending', JSON.stringify(verified.data));
  }
});

// Invariant: verify attributes every hash change to the approved delta of its ID, and a change no
// delta approved, one a delta did not produce, or a delta not yet realized is never `updated`.
test('verify: a covered change is updated, an uncovered one blocks, a diverged one blocks, an unrealized delta is no change', async (t) => {
  const { root } = repository(t);
  const baseOid = git(root, 'rev-parse', 'HEAD');
  const modify = block(
    'modify BILL-001',
    [`Base: ${hashOf(billing, 'BILL-001')}`],
    MODIFIED_BILL_001,
  );
  const verify = (extra = {}) =>
    executeOperation('verify', { cwd: root, tool: 'build', base: baseOid, ...extra }, deps());
  withPlan(root, modify);
  const withPlanInput = {
    artifactDir: 'docs/plan',
    file: PLAN_FILE,
    approvalDigest: digestOf(root),
  };

  const unrealized = (await verify(withPlanInput)).data;
  assert.equal(unrealized.verdict, 'unchanged');
  assert.equal(unrealized.exact, false);
  assert.deepEqual(unrealized.unrealized, [{ id: 'BILL-001', operation: 'modify' }]);

  assert.equal((await executeOperation('apply', applyInput(root), deps())).data.status, 'applied');
  const covered = (await verify(withPlanInput)).data;
  assert.equal(covered.verdict, 'updated');
  assert.equal(covered.exact, true);
  assert.deepEqual(
    covered.changes.map((change) => [change.id, change.covered, change.operation]),
    [['BILL-001', true, 'modify']],
  );
  assert.deepEqual(covered.failures, []);

  // The same change judged without the plan is uncovered.
  const planless = (await verify()).data;
  assert.equal(planless.verdict, 'blocked');
  assert.equal(planless.exact, false);
  assert.deepEqual(
    planless.failures.map((entry) => [entry.code, entry.id]),
    [['delta-uncovered-change', 'BILL-001']],
  );
  assert.equal(
    planless.failures[0].repair,
    'needs an approved requirement delta; run the `plan` tool',
  );

  // A hand edit of another requirement beside the covered change is uncovered.
  const path = join(root, SPECS, 'billing.md');
  writeFileSync(path, readFileSync(path, 'utf8').replace('seven days', 'five days'));
  const uncovered = (await verify(withPlanInput)).data;
  assert.equal(uncovered.verdict, 'blocked');
  assert.deepEqual(
    uncovered.failures.map((entry) => [entry.code, entry.id]),
    [['delta-uncovered-change', 'BILL-002']],
  );
  assert.deepEqual(
    uncovered.changes.map((change) => [change.id, change.covered]),
    [
      ['BILL-001', true],
      ['BILL-002', false],
    ],
  );

  // A candidate that changed the delta's requirement to something else diverged from it.
  writeFileSync(
    path,
    readFileSync(path, 'utf8')
      .replace('five days', 'seven days')
      .replace('`2026-0042`', '`2026-0099`'),
  );
  const diverged = (await verify(withPlanInput)).data;
  assert.equal(diverged.verdict, 'blocked');
  assert.deepEqual(
    diverged.diverged.map((entry) => [entry.code, entry.id]),
    [['delta-verify-diverged', 'BILL-001']],
  );
  // A candidate-side divergence is repaired on the branch, not by rebasing the approved delta.
  assert.equal(
    diverged.diverged[0].repair,
    'restore the spec edit to the approved record (or fix its diagnostic) on the branch',
  );
  assert.equal(diverged.exact, false);

  // A committed candidate is compared by its commit, not by the working tree.
  writeFileSync(path, readFileSync(path, 'utf8').replace('`2026-0099`', '`2026-0042`'));
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'apply');
  writeFileSync(path, 'junk\n');
  const committed = (await verify({ ...withPlanInput, candidate: git(root, 'rev-parse', 'HEAD') }))
    .data;
  assert.equal(committed.verdict, 'updated');
  assert.equal(committed.exact, true);
});

// Invariant: in a run without a plan file no hash change is
// covered, whatever it is; without a change the verdict is `unchanged`.
test('verify: without a plan every requirement hash change is uncovered, none is unchanged', async (t) => {
  const { root } = repository(t);
  const baseOid = git(root, 'rev-parse', 'HEAD');
  const verify = () =>
    executeOperation('verify', { cwd: root, tool: 'fix', base: baseOid }, deps()).then(
      (e) => e.data,
    );
  const quiet = await verify();
  assert.equal(quiet.verdict, 'unchanged');
  assert.equal(quiet.exact, true);
  assert.deepEqual(quiet.changes, []);

  const path = join(root, SPECS, 'ledger.md');
  writeFileSync(path, readFileSync(path, 'utf8').replace('ten years', 'eleven years'));
  const edited = await verify();
  assert.equal(edited.verdict, 'blocked');
  assert.deepEqual(
    edited.changes.map((change) => [change.id, change.covered, change.before === change.after]),
    [['LED-001', false, false]],
  );
  assert.equal(edited.failures[0].code, 'delta-uncovered-change');

  // A removal and a new requirement are changes, too; a move to another file is one.
  writeFileSync(path, readFileSync(path, 'utf8').replace('eleven years', 'ten years'));
  write(root, `${SPECS}/export.md`, `# Export\n\n${NEW_EXPORT.join('\n')}\n`);
  const added = await verify();
  assert.deepEqual(
    added.changes.map((change) => [change.id, change.before]),
    [['EXP-001', null]],
  );
  assert.equal(added.verdict, 'blocked');
  rmSync(join(root, SPECS, 'export.md'));
  write(root, `${SPECS}/export.md`, '');
  const moved = readFileSync(join(root, SPECS, 'ledger.md'), 'utf8');
  rmSync(join(root, SPECS, 'ledger.md'));
  rmSync(join(root, SPECS, 'export.md'));
  write(root, `${SPECS}/liability.md`, moved);
  const relocated = await verify();
  assert.equal(relocated.verdict, 'blocked');
  assert.deepEqual(
    relocated.changes.map((change) => change.id),
    ['LED-001'],
  );

  // The plan argument is all or nothing, and a plan with an invalid section blocks.
  const half = await executeOperation(
    'verify',
    { cwd: root, tool: 'fix', base: baseOid, file: PLAN_FILE },
    deps(),
  );
  assert.equal(half.error.code, 'INVALID_INPUT');
  withPlan(root, [
    ...block('add EXP-001', ['Capability: export'], NEW_EXPORT),
    ...block('add EXP-001', ['Capability: export'], NEW_EXPORT),
  ]);
  const invalid = await executeOperation(
    'verify',
    {
      cwd: root,
      tool: 'fix',
      base: baseOid,
      artifactDir: 'docs/plan',
      file: PLAN_FILE,
      approvalDigest: null,
    },
    deps(),
  );
  assert.equal(invalid.data.verdict, 'blocked');
  assert.deepEqual(
    invalid.data.failures.map((entry) => entry.code),
    ['delta-repeated-id'],
  );
});

// Invariant: a spec set the helper cannot read blocks the verdict instead of reading as unchanged.
test('verify: an unknown base commit is an unreadable target, never unchanged', async (t) => {
  const { root } = repository(t);
  const result = await executeOperation(
    'verify',
    { cwd: root, tool: 'fix', base: 'f'.repeat(40) },
    deps(),
  );
  assert.equal(result.data.verdict, 'blocked');
  assert.equal(result.data.exact, false);
  assert.deepEqual(
    result.data.failures.map((entry) => entry.code),
    ['delta-target-unreadable'],
  );
});

// ---------------------------------------------------------------------------------------------
// Correction pass: approval binding, stale bases at verify, hidden mode, guarded writes, rendering

const HIDDEN_SETUP =
  '# Effective Flow project setup\n\n## Status\n\nActive\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n| visibility | hidden |\n';

function countingDeps() {
  const calls = [];
  const real = createProcessRunner();
  return {
    calls,
    deps: {
      runner: async (call) => {
        calls.push(call);
        return real(call);
      },
      env: GIT_ENV,
    },
  };
}

const isFetchCall = (call) => call.executable === 'git' && call.args.includes('fetch');

// Invariant: apply and verify use a plan's deltas only under the run's verified approval digest:
// no digest, another digest or a plan edited after approval is `delta-approval-mismatch`, and
// nothing is written.
test('apply and verify refuse a plan whose digest is not the approved one', async (t) => {
  const { root } = repository(t);
  const baseOid = git(root, 'rev-parse', 'HEAD');
  withPlan(
    root,
    block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
  );
  const approved = digestOf(root);
  const before = readFileSync(join(root, SPECS, 'billing.md'), 'utf8');
  for (const approvalDigest of [null, 'b'.repeat(64)]) {
    const result = await executeOperation('apply', planInput(root, { approvalDigest }), deps());
    assert.equal(result.data.status, 'blocked');
    assert.equal(result.data.code, 'delta-approval-mismatch');
    assert.match(result.data.repair, /renew approval/);
  }
  // A plan edited after its approval no longer matches the carried digest.
  write(
    root,
    PLAN_FILE,
    readFileSync(join(root, PLAN_FILE), 'utf8').replace('`2026-0042`', '`2026-0043`'),
  );
  const edited = await executeOperation(
    'apply',
    planInput(root, { approvalDigest: approved }),
    deps(),
  );
  assert.equal(edited.data.code, 'delta-approval-mismatch');
  assert.equal(readFileSync(join(root, SPECS, 'billing.md'), 'utf8'), before);
  const verified = await executeOperation(
    'verify',
    {
      cwd: root,
      tool: 'build',
      base: baseOid,
      artifactDir: 'docs/plan',
      file: PLAN_FILE,
      approvalDigest: approved,
    },
    deps(),
  );
  assert.equal(verified.data.verdict, 'blocked');
  assert.deepEqual(
    verified.data.failures.map((entry) => entry.code),
    ['delta-approval-mismatch'],
  );
  const missing = await executeOperation('apply', planInput(root), deps());
  assert.equal(missing.error.code, 'INVALID_INPUT');
  assert.match(missing.error.message, /approvalDigest/);
});

// Invariant: verify checks every delta's precondition on the base side, so a target that moved
// before verify, or an add whose ID the base already holds, is diverged with the stale-base code
// even when the candidate carries exactly the approved record.
test('verify: a target that moved before verify is diverged with delta-base-stale', async (t) => {
  const { root } = repository(t);
  const start = git(root, 'rev-parse', 'HEAD');
  withPlan(
    root,
    block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
  );
  const digest = digestOf(root);
  assert.equal((await executeOperation('apply', applyInput(root), deps())).data.status, 'applied');
  git(root, 'add', SPECS);
  git(root, 'commit', '--quiet', '-m', 'apply the delta');
  const candidate = git(root, 'rev-parse', 'HEAD');
  const input = (base, extra = {}) => ({
    cwd: root,
    tool: 'build',
    base,
    candidate,
    artifactDir: 'docs/plan',
    file: PLAN_FILE,
    approvalDigest: digest,
    ...extra,
  });
  const exact = (await executeOperation('verify', input(start), deps())).data;
  assert.equal(exact.verdict, 'updated', JSON.stringify(exact));

  // Another edit of BILL-001 lands on the base first.
  git(root, 'checkout', '--quiet', '-b', 'moved', start);
  write(root, `${SPECS}/billing.md`, billing.replace('no gap and no reuse', 'no gap, ever'));
  git(root, 'commit', '--quiet', '-am', 'move BILL-001 on the base');
  const moved = git(root, 'rev-parse', 'HEAD');
  const stale = (await executeOperation('verify', input(moved), deps())).data;
  assert.equal(stale.verdict, 'blocked');
  assert.equal(stale.exact, false);
  assert.deepEqual(
    stale.diverged.map((entry) => [entry.code, entry.id]),
    [['delta-base-stale', 'BILL-001']],
  );

  // An add whose ID the base already holds is stale, too.
  write(root, `${SPECS}/export.md`, `# Export\n\n${recordLines('EXP-001').join('\n')}\n`);
  git(root, 'add', SPECS);
  git(root, 'commit', '--quiet', '-m', 'EXP-001 on the base');
  const taken = git(root, 'rev-parse', 'HEAD');
  withPlan(root, block('add EXP-001', ['Capability: export'], NEW_EXPORT));
  const added = (
    await executeOperation(
      'verify',
      input(taken, { candidate: taken, approvalDigest: digestOf(root) }),
      deps(),
    )
  ).data;
  assert.deepEqual(
    added.diverged.map((entry) => [entry.code, entry.id]),
    [['delta-base-stale', 'EXP-001']],
  );
});

// Invariant: hidden mode is decided by the resolved layout, never by a caller flag: precheck reads
// the hidden spec set without a fetch, and verify, whose two sides would read the same untracked
// files, reports `pending`, never `unchanged`.
test('hidden mode: precheck makes no fetch and verify is pending', async (t) => {
  const { root } = repository(t);
  write(root, '.effective-flow/project-setup.md', HIDDEN_SETUP);
  withPlan(root, block('modify BILL-001', [`Base: ${SHA_A}`], MODIFIED_BILL_001));
  const counted = countingDeps();
  const pre = await executeOperation('precheck', planInput(root), counted.deps);
  assert.equal(pre.ok, true, JSON.stringify(pre));
  assert.equal(pre.data.hidden, true);
  assert.equal(pre.data.oid, null);
  assert.equal(counted.calls.filter(isFetchCall).length, 0);
  const verified = await executeOperation(
    'verify',
    { cwd: root, tool: 'fix', base: git(root, 'rev-parse', 'HEAD') },
    deps(),
  );
  assert.equal(verified.data.verdict, 'pending');
  assert.equal(verified.data.exact, false);
  assert.deepEqual(
    verified.data.failures.map((entry) => entry.code),
    ['delta-hidden-pending'],
  );
});

// Invariant: apply finds a requirement block by `parseSpec`'s ID rule, so a spaced heading
// (`## BILL-001 : Name`) is replaced or removed in place, never duplicated or crashed on.
test('apply: a heading with a space before its colon is the same requirement', async (t) => {
  const spaced = billing
    .replace('## BILL-001:', '## BILL-001 :')
    .replace('## BILL-002:', '## BILL-002 :');
  const { root } = repository(t, { files: { [`${SPECS}/billing.md`]: spaced } });
  const modified = await operate(
    'apply',
    root,
    block('modify BILL-001', [`Base: ${hashOf(spaced, 'BILL-001')}`], MODIFIED_BILL_001),
  );
  assert.equal(modified.data.status, 'applied', JSON.stringify(modified.data));
  const text = readFileSync(join(root, SPECS, 'billing.md'), 'utf8');
  assert.equal(text.match(/BILL-001/g).length, 1);
  const removed = await operate(
    'apply',
    root,
    block('remove BILL-002', [`Base: ${hashOf(spaced, 'BILL-002')}`]),
  );
  assert.equal(removed.data.status, 'applied', JSON.stringify(removed.data));
  assert.deepEqual(parseSpec(readFileSync(join(root, SPECS, 'billing.md'), 'utf8')).retired, [
    'BILL-000',
    'BILL-002',
  ]);
});

// Invariant: apply never writes through a symbolic link: a symlinked spec file or spec directory
// is `delta-apply-failed`, and the link target stays untouched.
test('apply: a symlinked spec file or spec directory fails without writing through it', async (t) => {
  const deltas = block(
    'modify BILL-001',
    [`Base: ${hashOf(billing, 'BILL-001')}`],
    MODIFIED_BILL_001,
  );
  const fileCase = repository(t);
  const outsideFile = join(fileCase.base, 'outside-billing.md');
  writeFileSync(outsideFile, billing);
  rmSync(join(fileCase.root, SPECS, 'billing.md'));
  symlinkSync(outsideFile, join(fileCase.root, SPECS, 'billing.md'));
  const viaFile = await operate('apply', fileCase.root, deltas);
  assert.equal(viaFile.data.status, 'blocked', JSON.stringify(viaFile.data));
  assert.equal(viaFile.data.code, 'delta-apply-failed');
  assert.equal(readFileSync(outsideFile, 'utf8'), billing);

  const dirCase = repository(t);
  const outsideDir = join(dirCase.base, 'outside-specs');
  mkdirSync(outsideDir);
  writeFileSync(join(outsideDir, 'billing.md'), billing);
  rmSync(join(dirCase.root, SPECS), { recursive: true });
  symlinkSync(outsideDir, join(dirCase.root, SPECS));
  const viaDir = await operate('apply', dirCase.root, deltas);
  assert.equal(viaDir.data.status, 'blocked', JSON.stringify(viaDir.data));
  assert.equal(viaDir.data.code, 'delta-apply-failed');
  assert.equal(readFileSync(join(outsideDir, 'billing.md'), 'utf8'), billing);
  assert.deepEqual(readdirSync(outsideDir), ['billing.md']);
});

// Invariant: a write that fails midway restores every file already written and removes every file
// and directory apply created; a restore step that fails is reported with its path, never hidden.
test('apply: a partial write is restored, and a failed restore lists what is left', async (t) => {
  const { root } = repository(t);
  const snapshot = () => ({
    billing: readFileSync(join(root, SPECS, 'billing.md'), 'utf8'),
    ledger: readFileSync(join(root, SPECS, 'ledger.md'), 'utf8'),
    index: readFileSync(join(root, 'docs/system/index.md'), 'utf8'),
    listing: readdirSync(join(root, SPECS)).sort(),
  });
  const before = snapshot();
  const refused = () => Object.assign(new Error('rename refused'), { code: 'EIO' });
  withPlan(root, fourOperations());
  // The ledger replacement fails after billing.md was written.
  const ledgerFails = {
    ...nodeFs,
    link: async (from, to) => {
      if (String(to).endsWith('ledger.md')) throw refused();
      return nodeFs.link(from, to);
    },
  };
  const partial = await executeOperation('apply', applyInput(root), { ...deps(), fs: ledgerFails });
  assert.equal(partial.data.status, 'blocked', JSON.stringify(partial.data));
  assert.equal(partial.data.code, 'delta-apply-failed');
  assert.equal(partial.data.restored, true);
  assert.deepEqual(partial.data.leftover, []);
  assert.deepEqual(snapshot(), before);

  // Every link after the first fails, so restoring billing.md fails as well.
  let links = 0;
  // The exclusive copy that stands in for the link is refused for billing.md only.
  const restoreFails = {
    ...nodeFs,
    link: async (from, to) => {
      links += 1;
      if (links >= 2) throw refused();
      return nodeFs.link(from, to);
    },
    copyFile: async (from, to, mode) => {
      if (String(to).endsWith('billing.md')) throw refused();
      return nodeFs.copyFile(from, to, mode);
    },
  };
  const stuck = await executeOperation('apply', applyInput(root), { ...deps(), fs: restoreFails });
  assert.equal(stuck.data.code, 'delta-apply-failed');
  assert.equal(stuck.data.restored, false);
  assert.deepEqual(stuck.data.leftover, [`${SPECS}/billing.md`]);
  for (const name of readdirSync(join(root, SPECS))) assert.doesNotMatch(name, /\.tmp$/);
  // The file whose put-back failed is not lost: its earlier text stays at the aside path.
  const aside = readdirSync(join(root, SPECS)).filter((name) => name.endsWith('.aside'));
  assert.equal(aside.length, 1);
  assert.equal(readFileSync(join(root, SPECS, aside[0]), 'utf8').length > 0, true);

  // A spec directory apply created is removed again when the write into it fails.
  const { root: bare } = repository(t);
  rmSync(join(bare, SPECS), { recursive: true });
  withPlan(bare, block('add EXP-001', ['Capability: export'], NEW_EXPORT));
  const linkFails = {
    ...nodeFs,
    link: async () => {
      throw refused();
    },
  };
  const created = await executeOperation('apply', applyInput(bare), { ...deps(), fs: linkFails });
  assert.equal(created.data.code, 'delta-apply-failed', JSON.stringify(created.data));
  assert.equal(created.data.restored, true);
  assert.equal(existsSync(join(bare, SPECS)), false);
});

// Invariant: apply never overwrites an edit made after it read a file, and a restore removes only
// what this apply left: a file edited since is reported as left over, never reverted or removed.
test('apply: a concurrent edit is neither overwritten nor reverted by a restore', async (t) => {
  // An edit lands in index.md after apply read it; the write refuses and billing.md, written
  // before it, is restored.
  const { root } = repository(t);
  const indexFile = join(root, 'docs/system/index.md');
  const indexBefore = readFileSync(indexFile, 'utf8');
  const billingBefore = readFileSync(join(root, SPECS, 'billing.md'), 'utf8');
  const edited = `${indexBefore}\nA note added while apply ran.\n`;
  withPlan(root, [
    ...block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
    ...block('add EXP-001', ['Capability: export'], NEW_EXPORT),
  ]);
  const racing = {
    ...nodeFs,
    link: async (from, to) => {
      if (String(to).endsWith('billing.md')) writeFileSync(indexFile, edited);
      return nodeFs.link(from, to);
    },
  };
  const stale = await executeOperation('apply', applyInput(root), { ...deps(), fs: racing });
  assert.equal(stale.data.status, 'blocked', JSON.stringify(stale.data));
  assert.equal(stale.data.code, 'delta-apply-failed');
  assert.match(JSON.stringify(stale.data), /changed since it was read/);
  assert.equal(stale.data.restored, true);
  assert.equal(readFileSync(indexFile, 'utf8'), edited);
  assert.equal(readFileSync(join(root, SPECS, 'billing.md'), 'utf8'), billingBefore);
  assert.equal(existsSync(join(root, SPECS, 'export.md')), false);

  // A spec edited after apply wrote it makes verify fail, and the restore leaves that edit alone.
  const { root: late } = repository(t);
  withPlan(late, [
    ...block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
  ]);
  const lateFile = join(late, SPECS, 'billing.md');
  let renamed = false;
  let edited2 = false;
  const afterWrite = {
    ...nodeFs,
    link: async (from, to) => {
      await nodeFs.link(from, to);
      if (String(to).endsWith('billing.md')) renamed = true;
    },
    open: async (target, ...rest) => {
      if (renamed && !edited2 && String(target).endsWith('billing.md')) {
        edited2 = true;
        writeFileSync(
          target,
          readFileSync(target, 'utf8').replace('with no gap.', 'with no gap, edited.'),
        );
      }
      return nodeFs.open(target, ...rest);
    },
  };
  const diverged = await executeOperation('apply', applyInput(late), { ...deps(), fs: afterWrite });
  assert.equal(edited2, true);
  assert.equal(diverged.data.status, 'blocked', JSON.stringify(diverged.data));
  assert.equal(diverged.data.code, 'delta-render-diverged');
  assert.equal(diverged.data.restored, false);
  assert.deepEqual(diverged.data.leftover, [`${SPECS}/billing.md`]);
  assert.match(readFileSync(lateFile, 'utf8'), /with no gap, edited\./);
  assert.deepEqual(
    readdirSync(join(late, SPECS)).filter((name) => name.startsWith('.')),
    [],
    'no temporary or moved-aside file stays behind',
  );
});

// Invariant: an edit that lands in the window between apply's last read of a file and the swap is
// kept, because the file is moved aside and proved before anything replaces it; and a writer that
// recreates the file after the move keeps its file.
test('apply: an edit inside the swap window is kept, not renamed over', async (t) => {
  const plan = (root) =>
    withPlan(root, [
      ...block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
    ]);
  const { root } = repository(t);
  const file = join(root, SPECS, 'billing.md');
  const edited = `${readFileSync(file, 'utf8')}\nA note added inside the window.\n`;
  plan(root);
  // The edit lands right before the move: the moved file is not what apply planned from.
  const beforeMove = {
    ...nodeFs,
    rename: async (from, to) => {
      if (String(from).endsWith('billing.md')) writeFileSync(file, edited);
      return nodeFs.rename(from, to);
    },
  };
  const first = await executeOperation('apply', applyInput(root), { ...deps(), fs: beforeMove });
  assert.equal(first.data.status, 'blocked', JSON.stringify(first.data));
  assert.match(JSON.stringify(first.data), /changed since it was read/);
  assert.equal(readFileSync(file, 'utf8'), edited);

  // A writer recreates the file after it moved aside: its file stays, apply fails.
  const { root: other } = repository(t);
  const otherFile = join(other, SPECS, 'billing.md');
  const rewritten = `${readFileSync(otherFile, 'utf8')}\nRewritten while moved aside.\n`;
  plan(other);
  const recreated = {
    ...nodeFs,
    link: async (from, to) => {
      if (String(to).endsWith('billing.md')) writeFileSync(otherFile, rewritten);
      return nodeFs.link(from, to);
    },
  };
  const second = await executeOperation('apply', applyInput(other), { ...deps(), fs: recreated });
  assert.equal(second.data.status, 'blocked', JSON.stringify(second.data));
  assert.equal(readFileSync(otherFile, 'utf8'), rewritten);
  assert.deepEqual(
    readdirSync(join(other, SPECS)).filter((name) => name.startsWith('.')),
    [],
  );

  // A file this apply created and a writer edited before the restore is kept, never removed.
  const { root: created } = repository(t);
  withPlan(created, block('add EXP-001', ['Capability: export'], NEW_EXPORT));
  const exportFile = join(created, SPECS, 'export.md');
  const hurt = {
    ...nodeFs,
    link: async (from, to) => {
      if (String(to).endsWith('index.md'))
        throw Object.assign(new Error('refused'), { code: 'EIO' });
      return nodeFs.link(from, to);
    },
    rename: async (from, to) => {
      if (String(from).endsWith('export.md')) appendFileSync(exportFile, '\nEdited by hand.\n');
      return nodeFs.rename(from, to);
    },
  };
  const third = await executeOperation('apply', applyInput(created), { ...deps(), fs: hurt });
  assert.equal(third.data.status, 'blocked', JSON.stringify(third.data));
  assert.equal(third.data.restored, false);
  assert.deepEqual(third.data.leftover, [`${SPECS}/export.md`]);
  assert.match(readFileSync(exportFile, 'utf8'), /Edited by hand\./);
});

// Invariant: the text a delta is rendered over is the text its `Base:` was checked against, so an
// edit between the precheck snapshot and the read of the file blocks the apply instead of being
// overwritten with a passing verification.
test('apply: a spec edited after the snapshot is not rendered over', async (t) => {
  const { root } = repository(t);
  const file = join(root, SPECS, 'billing.md');
  const original = readFileSync(file, 'utf8');
  const edited = original.replace('Every issued invoice', 'Each issued invoice');
  assert.notEqual(edited, original);
  withPlan(root, [
    ...block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
  ]);
  // The edit lands after the snapshot read, before the file is read for rendering.
  let reads = 0;
  const lateEdit = {
    ...nodeFs,
    open: async (target, ...rest) => {
      if (String(target) === file) {
        reads += 1;
        if (reads === 2) writeFileSync(file, edited);
      }
      return nodeFs.open(target, ...rest);
    },
  };
  const result = await executeOperation('apply', applyInput(root), { ...deps(), fs: lateEdit });
  assert.equal(result.data.status, 'blocked', JSON.stringify(result.data));
  assert.equal(result.data.code, 'delta-apply-failed');
  assert.match(JSON.stringify(result.data), /changed since its requirements were checked/);
  assert.equal(readFileSync(file, 'utf8'), edited);
});

// Invariant: a put-back never renames over a file a writer recreated after a non-EEXIST link error,
// and a failure after the new text was linked in is still restored or reported, never skipped.
test('apply: a failed swap is restored or reported, never overwritten', async (t) => {
  const refused = () => Object.assign(new Error('refused'), { code: 'EIO' });
  const plan = (root) =>
    withPlan(root, [
      ...block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
    ]);

  // The link into the vacated place fails and a writer recreated the file: its file stays.
  const { root } = repository(t);
  const file = join(root, SPECS, 'billing.md');
  const rewritten = `${readFileSync(file, 'utf8')}\nRewritten while moved aside.\n`;
  plan(root);
  const recreated = {
    ...nodeFs,
    link: async (from, to) => {
      if (String(to).endsWith('billing.md')) {
        writeFileSync(file, rewritten);
        throw refused();
      }
      return nodeFs.link(from, to);
    },
  };
  const first = await executeOperation('apply', applyInput(root), { ...deps(), fs: recreated });
  assert.equal(first.data.status, 'blocked', JSON.stringify(first.data));
  assert.equal(readFileSync(file, 'utf8'), rewritten);
  assert.equal(first.data.restored, false);
  assert.deepEqual(first.data.leftover, [`${SPECS}/billing.md`]);
  assert.equal(readdirSync(join(root, SPECS)).filter((name) => name.endsWith('.aside')).length, 1);

  // The new text is in place, but its moved-aside original cannot be removed: apply fails, the file
  // is restored, and the leftover file is reported.
  const { root: other } = repository(t);
  const otherFile = join(other, SPECS, 'billing.md');
  const original = readFileSync(otherFile, 'utf8');
  plan(other);
  const stuck = {
    ...nodeFs,
    rm: async (target, ...rest) => {
      if (String(target).endsWith('.aside')) throw refused();
      return nodeFs.rm(target, ...rest);
    },
  };
  const second = await executeOperation('apply', applyInput(other), { ...deps(), fs: stuck });
  assert.equal(second.data.status, 'blocked', JSON.stringify(second.data));
  assert.equal(second.data.restored, false);
  assert.equal(readFileSync(otherFile, 'utf8'), original);
  assert.ok(second.data.leftover.length > 0);
  for (const entry of second.data.leftover) assert.match(entry, /\.aside$/);
});

// Invariant: a moved-aside original that a writer holding it open changed after it was checked is
// never removed: it stays beside the spec, is reported, and holds that writer's edit.
test('apply: an edit written into the moved-aside original is kept and reported', async (t) => {
  const { root } = repository(t);
  const directory = join(root, SPECS);
  const file = join(directory, 'billing.md');
  withPlan(root, [
    ...block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
  ]);
  const late = '\nA late edit through an open handle.\n';
  const racing = {
    ...nodeFs,
    link: async (from, to) => {
      if (String(to) === file) {
        const aside = readdirSync(directory).find((name) => name.endsWith('.aside'));
        appendFileSync(join(directory, aside), late);
      }
      return nodeFs.link(from, to);
    },
  };
  const result = await executeOperation('apply', applyInput(root), { ...deps(), fs: racing });
  assert.equal(result.data.status, 'blocked', JSON.stringify(result.data));
  assert.equal(result.data.restored, false);
  assert.ok(result.data.leftover.includes(`${SPECS}/billing.md`));
  const asides = readdirSync(directory).filter((name) => name.endsWith('.aside'));
  assert.equal(asides.length, 1);
  assert.ok(readFileSync(join(directory, asides[0]), 'utf8').endsWith(late));
});

// Invariant: no step deletes the last name of a replaced original. It is hard-linked into the
// retention directory below the ignored runtime state first, so a write through a handle opened
// before the move, even one landing just before the aside name goes, is held by the retained copy.
test('apply: a replaced original is retained, so a write at the last moment is not lost', async (t) => {
  const { root } = repository(t);
  const directory = join(root, SPECS);
  const file = join(directory, 'billing.md');
  const original = readFileSync(file, 'utf8');
  withPlan(root, [
    ...block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
  ]);
  const late = '\nA write just before the aside name goes.\n';
  const racing = {
    ...nodeFs,
    rm: async (target, ...rest) => {
      if (String(target).endsWith('.aside')) appendFileSync(String(target), late);
      return nodeFs.rm(target, ...rest);
    },
  };
  const result = await executeOperation('apply', applyInput(root), { ...deps(), fs: racing });
  assert.equal(result.data.status, 'applied', JSON.stringify(result.data));
  assert.equal(readdirSync(directory).filter((name) => name.endsWith('.aside')).length, 0);
  assert.equal(result.data.retained.length, 1);
  const retained = join(root, result.data.retained[0]);
  assert.match(result.data.retained[0], /^\.effective-flow\/requirement-deltas\/retained\//);
  assert.equal(readFileSync(retained, 'utf8'), `${original}${late}`);
});

// Invariant: a delivery worktree is withdrawn at handback, so a replaced original is retained below
// the runtime state of the main checkout, never inside the worktree, and a late write survives it.
test('apply: in a linked worktree the retained original outlives the worktree', async (t) => {
  const { base, root } = repository(t);
  const worktree = join(base, 'delivery');
  git(root, 'worktree', 'add', '--quiet', '-b', 'delivery', worktree);
  withPlan(worktree, [
    ...block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
  ]);
  const original = readFileSync(join(worktree, SPECS, 'billing.md'), 'utf8');
  const late = '\nA write just before the aside name goes.\n';
  const racing = {
    ...nodeFs,
    rm: async (target, ...rest) => {
      if (String(target).endsWith('.aside')) appendFileSync(String(target), late);
      return nodeFs.rm(target, ...rest);
    },
  };
  const result = await executeOperation('apply', applyInput(worktree), { ...deps(), fs: racing });
  assert.equal(result.data.status, 'applied', JSON.stringify(result.data));
  assert.equal(result.data.retainedRoot, root);
  assert.equal(result.data.retained.length, 1);
  assert.match(result.data.retained[0], /^\.effective-flow\/requirement-deltas\/retained\//);
  git(root, 'worktree', 'remove', '--force', worktree);
  assert.equal(readFileSync(join(root, result.data.retained[0]), 'utf8'), `${original}${late}`);
});

// Invariant: an original that cannot be retained is kept beside the spec and reported, never
// removed; a checkout whose runtime state is not ignored refuses before any file is written.
test('apply: an original that cannot be retained is kept, and an unsafe runtime state writes nothing', async (t) => {
  const plan = (root) =>
    withPlan(root, [
      ...block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
    ]);

  const { root } = repository(t);
  plan(root);
  const refusing = {
    ...nodeFs,
    link: async (from, to) => {
      if (String(to).endsWith('.retained')) {
        throw Object.assign(new Error('refused'), { code: 'EXDEV' });
      }
      return nodeFs.link(from, to);
    },
  };
  const first = await executeOperation('apply', applyInput(root), { ...deps(), fs: refusing });
  assert.equal(first.data.status, 'blocked', JSON.stringify(first.data));
  assert.equal(first.data.restored, false);
  assert.ok(first.data.leftover.includes(`${SPECS}/billing.md`));
  assert.equal(readdirSync(join(root, SPECS)).filter((name) => name.endsWith('.aside')).length, 1);

  const { root: unsafe } = repository(t);
  const before = readFileSync(join(unsafe, SPECS, 'billing.md'), 'utf8');
  write(unsafe, '.git/info/exclude', '');
  plan(unsafe);
  const second = await executeOperation('apply', applyInput(unsafe), deps());
  assert.equal(second.data.status, 'blocked', JSON.stringify(second.data));
  assert.equal(readFileSync(join(unsafe, SPECS, 'billing.md'), 'utf8'), before);
  assert.deepEqual(
    readdirSync(join(unsafe, SPECS)).filter((name) => name.startsWith('.')),
    [],
  );
});

// Invariant: a retry after a first add that wrote its capability file but not the entry link
// writes the missing link, and a complete re-apply still writes nothing.
test('apply: a retry after an interrupted first add restores the missing entry link', async (t) => {
  const { root } = repository(t);
  const indexFile = join(root, 'docs/system/index.md');
  const deltas = block('add EXP-001', ['Capability: export'], NEW_EXPORT);
  assert.equal((await operate('apply', root, deltas)).data.status, 'applied');
  const linked = readFileSync(indexFile, 'utf8');
  assert.match(linked, /\(specs\/export\.md\)/);
  const exportBefore = readFileSync(join(root, SPECS, 'export.md'), 'utf8');

  // The interruption: the capability file stays, the entry loses its link again.
  writeFileSync(indexFile, linked.replace(/^- \[Export\]\(specs\/export\.md\)\n/m, ''));
  assert.doesNotMatch(readFileSync(indexFile, 'utf8'), /export\.md/);
  const retry = await operate('apply', root, deltas);
  assert.equal(retry.data.status, 'applied', JSON.stringify(retry.data));
  assert.deepEqual(retry.data.touched, ['docs/system/index.md']);
  assert.equal(retry.data.entry, 'updated');
  assert.deepEqual(retry.data.realized, ['EXP-001']);
  assert.match(readFileSync(indexFile, 'utf8'), /- \[Export\]\(specs\/export\.md\)\n$/);
  assert.equal(readFileSync(join(root, SPECS, 'export.md'), 'utf8'), exportBefore);

  const settled = await operate('apply', root, deltas);
  assert.equal(settled.data.status, 'unchanged', JSON.stringify(settled.data));
  assert.deepEqual(settled.data.touched, []);
  assert.equal(settled.data.entry, null);
});

// Invariant: apply writes the record rendered in the target file's marker language (a new file in
// the block's language), never the block's own lines, so a German block lands in English in an
// English file, an English block in German in a German file, and a `Tests:` line inside the block,
// which the digest does not bind, is never written.
test('apply: a record renders in the target file language, never as the plan block', async (t) => {
  const germanBlock = [
    '## BILL-001: Invoice numbers are sequential',
    '',
    'Every issued invoice carries the next number of its series, with no gap.',
    '',
    '### Szenario: Two invoices in a row',
    '',
    '- WENN an invoice is issued with number `2026-0041`',
    '- DANN the next invoice carries number `2026-0042`',
    '',
    'Tests: test/unbound.test.mjs',
  ];
  const { root } = repository(t);
  const applied = await operate(
    'apply',
    root,
    block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], germanBlock),
  );
  assert.equal(applied.data.status, 'applied', JSON.stringify(applied.data));
  const english = readFileSync(join(root, SPECS, 'billing.md'), 'utf8');
  assert.match(english, /### Scenario: Two invoices in a row\n\n- WHEN an invoice/);
  assert.doesNotMatch(english, /Szenario|WENN|DANN|unbound\.test/);
  assert.equal(
    hashOf(english, 'BILL-001'),
    hashOf(['# T', '', ...MODIFIED_BILL_001].join('\n'), 'BILL-001'),
  );

  const abrechnung = readFileSync(join(FIXTURES, 'german', 'abrechnung.md'), 'utf8');
  const { root: german } = repository(t, { files: { [`${SPECS}/abrechnung.md`]: abrechnung } });
  const reminder = [
    '## ABR-002: Zahlungserinnerungen folgen dem Fälligkeitsdatum',
    '',
    'Eine Erinnerung geht frühestens fünf Tage nach Fälligkeit hinaus.',
    '',
    '### Scenario: Überfällige Rechnung',
    '',
    '- WHEN eine Rechnung acht Tage überfällig ist',
    '- THEN wird genau eine Erinnerung eingeplant',
  ];
  const toGerman = await operate(
    'apply',
    german,
    block('modify ABR-002', [`Base: ${hashOf(abrechnung, 'ABR-002')}`], reminder),
  );
  assert.equal(toGerman.data.status, 'applied', JSON.stringify(toGerman.data));
  const rendered = readFileSync(join(german, SPECS, 'abrechnung.md'), 'utf8');
  assert.match(rendered, /### Szenario: Überfällige Rechnung\n\n- WENN eine Rechnung/);
  assert.doesNotMatch(rendered, /Scenario|WHEN|THEN/);
  const checked = await canonicalCapabilitySpecs({ cwd: german, tool: 'build' }, deps());
  assert.deepEqual(checked.failures, []);

  // A new capability file takes the language of its block.
  const created = await operate(
    'apply',
    german,
    block(
      'add EXP-001',
      ['Capability: export'],
      NEW_EXPORT.map((line) =>
        line.replace('Scenario', 'Szenario').replace('WHEN', 'WENN').replace('THEN', 'DANN'),
      ),
    ),
  );
  assert.equal(created.data.status, 'applied', JSON.stringify(created.data));
  assert.match(readFileSync(join(german, SPECS, 'export.md'), 'utf8'), /### Szenario: CSV export/);
});

// Invariant: re-rendering a requirement keeps the spec file's own non-normative lines: a `Tests:`
// paragraph stays under the scenario of the same name and a fenced example after the requirement
// text; a kept line whose scenario the new record lacks is reported in `unplaced`, never silently
// dropped.
test('apply: modify keeps the existing Tests: lines and fenced examples, and reports what it cannot place', async (t) => {
  const { root } = repository(t);
  const applied = await operate('apply', root, [
    ...block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
    ...block(
      'modify BILL-002',
      [`Base: ${hashOf(billing, 'BILL-002')}`],
      [
        '## BILL-002: Payment reminders follow the due date',
        '',
        'A reminder is sent five days after the due date at the earliest.',
        '',
        '### Scenario: Overdue invoice',
        '',
        '- WHEN an invoice is eight days past its due date',
        '- THEN one reminder is queued',
      ],
    ),
  ]);
  assert.equal(applied.data.status, 'applied', JSON.stringify(applied.data));
  assert.deepEqual(applied.data.unplaced, []);
  const text = readFileSync(join(root, SPECS, 'billing.md'), 'utf8');
  assert.match(
    text,
    /- THEN the next invoice carries number `2026-0042`\n\nTests: test\/billing\/numbering\.test\.mjs\n/,
  );
  assert.match(
    text,
    /five days after the due date at the earliest\.\n\n```markdown\n## BILL-999: A fenced example requirement\n[\s\S]*?\n```\n\n### Scenario: Overdue invoice/,
  );
  const checked = await canonicalCapabilitySpecs({ cwd: root, tool: 'build' }, deps());
  assert.deepEqual(checked.failures, []);

  // A record without the scenario the Tests: line followed cannot place it.
  const { root: other } = repository(t);
  const renamed = await operate(
    'apply',
    other,
    block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], recordLines('BILL-001')),
  );
  assert.equal(renamed.data.status, 'applied', JSON.stringify(renamed.data));
  assert.deepEqual(renamed.data.unplaced, [
    {
      id: 'BILL-001',
      path: `${SPECS}/billing.md`,
      lines: ['Tests: test/billing/numbering.test.mjs'],
    },
  ]);
  assert.doesNotMatch(readFileSync(join(other, SPECS, 'billing.md'), 'utf8'), /numbering\.test/);
});

// Invariant: apply keeps exactly the lines `parseSpec` leaves out of the record. A `Tests:` line
// before the first scenario is requirement text, so the new record replaces it; inside a scenario a
// bullet ends the `Tests:` paragraph and is a step, so it is never carried along as a kept line.
// Either way the modify realizes its record once, with no duplicate and no render divergence.
test('apply: kept Tests: lines follow the parser at the requirement text and before a bullet step', async (t) => {
  const textLevel = billing.replace(
    'with `type: credit-note`.\n',
    'with `type: credit-note`.\n\nTests: test/billing/requirement-level.test.mjs\n',
  );
  const { root } = repository(t, { files: { [`${SPECS}/billing.md`]: textLevel } });
  const replaced = await operate(
    'apply',
    root,
    block('modify BILL-001', [`Base: ${hashOf(textLevel, 'BILL-001')}`], MODIFIED_BILL_001),
  );
  assert.equal(replaced.data.status, 'applied', JSON.stringify(replaced.data));
  assert.deepEqual(replaced.data.unplaced, []);
  const replacedText = readFileSync(join(root, SPECS, 'billing.md'), 'utf8');
  assert.doesNotMatch(replacedText, /requirement-level\.test/);
  assert.equal(replacedText.match(/numbering\.test/g).length, 1);

  const bulletAfter = billing.replace(
    [
      'WHEN an invoice is issued with number `2026-0041`',
      'AND a second invoice is issued in the same series',
      'THEN the second invoice carries number `2026-0042`',
      '',
      'Tests: test/billing/numbering.test.mjs',
    ].join('\n'),
    [
      '- WHEN an invoice is issued with number `2026-0041`',
      'Tests: test/billing/numbering.test.mjs',
      '- THEN the second invoice carries number `2026-0042`',
    ].join('\n'),
  );
  assert.notEqual(bulletAfter, billing, 'the fixture edit applies');
  const { root: bullets } = repository(t, { files: { [`${SPECS}/billing.md`]: bulletAfter } });
  const stepped = await operate(
    'apply',
    bullets,
    block('modify BILL-001', [`Base: ${hashOf(bulletAfter, 'BILL-001')}`], MODIFIED_BILL_001),
  );
  assert.equal(stepped.data.status, 'applied', JSON.stringify(stepped.data));
  assert.deepEqual(stepped.data.unplaced, []);
  const steppedText = readFileSync(join(bullets, SPECS, 'billing.md'), 'utf8');
  assert.equal(steppedText.match(/THEN the next invoice carries number/g).length, 1);
  assert.doesNotMatch(steppedText, /THEN the second invoice/);
  assert.match(
    steppedText,
    /- THEN the next invoice carries number `2026-0042`\n\nTests: test\/billing\/numbering\.test\.mjs\n/,
  );
});

// ---------------------------------------------------------------------------------------------
// The entry `## State` section

const ENTRY_BASE = '# Fixture: test\n\n## Glossary\n\n## Architecture\n\n## Decisions\n';
const stateEntry = (state) => `${ENTRY_BASE}\n${state}`;
const OTHER_STATE = entryStateText('Other slice', '../plan/2026-12-01-other.md');
const OWN_STATE = entryStateText('Demo plan', `../plan/${PLAN_FILE.split('/').pop()}`);
const MALFORMED_STATE = '## State\n\nImplemented.\n';
const MODIFY_ONLY = () => [
  ...block('modify BILL-001', [`Base: ${hashOf(billing, 'BILL-001')}`], MODIFIED_BILL_001),
];
const indexOf = (root) => readFileSync(join(root, 'docs/system/index.md'), 'utf8');

// Invariant: a State section names this plan only by its own path or by the same file name in the
// plan directory and its `archive/`, so an apply before and after archival both match; another
// plan, another directory or a malformed section never names it.
test('entry State: names the plan across plan directory and archive, nothing else', () => {
  const lines = (state) => stateEntry(state).split('\n');
  const names = (state, file) =>
    entryStateNamesPlan(lines(state), 'docs/system', { artifactDir: 'docs/plan', file })?.names;
  const archived = 'docs/plan/archive/2026-12-14-demo.md';
  assert.equal(names(OWN_STATE, PLAN_FILE), true);
  assert.equal(names(OWN_STATE, archived), true, 'an archived plan matches its plan-dir link');
  assert.equal(
    names(entryStateText('Demo plan', '../plan/archive/2026-12-14-demo.md'), PLAN_FILE),
    true,
    'a plan-dir plan matches its archive link',
  );
  assert.equal(names(OTHER_STATE, PLAN_FILE), false);
  assert.equal(
    names(entryStateText('Demo plan', '../notes/2026-12-14-demo.md'), PLAN_FILE),
    false,
    'the same file name outside the plan homes is another file',
  );
  assert.equal(names(OWN_STATE, 'docs/elsewhere/2026-12-14-demo.md'), false);
  assert.deepEqual(
    entryStateNamesPlan(lines(MALFORMED_STATE), 'docs/system', {
      artifactDir: 'docs/plan',
      file: PLAN_FILE,
    })?.names,
    false,
    'a malformed section is found but never names a plan',
  );
  assert.equal(
    entryStateNamesPlan(ENTRY_BASE.split('\n'), 'docs/system', {
      artifactDir: 'docs/plan',
      file: PLAN_FILE,
    }),
    null,
  );
});

// Invariant: apply removes only a State section that names this plan; a section naming another
// plan or a malformed one stays byte-identical, and an apply without a capability link leaves such
// an entry unread and unchanged.
test('apply: a State naming another plan or a malformed State is kept byte-identical', async (t) => {
  for (const state of [OTHER_STATE, MALFORMED_STATE]) {
    // With a capability link due, the entry is read and its State is reported as kept.
    const { root } = repository(t, { index: stateEntry(state) });
    const added = await operate(
      'apply',
      root,
      block('add EXP-001', ['Capability: export'], NEW_EXPORT),
    );
    assert.equal(added.data.status, 'applied', JSON.stringify(added.data));
    assert.equal(added.data.entryState, 'kept');
    assert.ok(indexOf(root).includes(state), 'the State section is left byte-identical');
    assert.match(indexOf(root), /\(specs\/export\.md\)/);

    // Without one, the entry stays untouched.
    const { root: plain } = repository(t, { index: stateEntry(state) });
    const modified = await operate('apply', plain, MODIFY_ONLY());
    assert.equal(modified.data.status, 'applied', JSON.stringify(modified.data));
    assert.equal(modified.data.entryState, null);
    assert.deepEqual(modified.data.touched, [`${SPECS}/billing.md`]);
    assert.equal(indexOf(plain), stateEntry(state));
  }
});

// Invariant: the archival that applies the named plan clears its State even when no capability
// link is due, and a verify that diverges restores the entry with its State.
test('apply: a matching State is cleared without a capability link and restored on divergence', async (t) => {
  const { root } = repository(t, { index: stateEntry(OWN_STATE) });
  const cleared = await operate('apply', root, MODIFY_ONLY());
  assert.equal(cleared.data.status, 'applied', JSON.stringify(cleared.data));
  assert.equal(cleared.data.entryState, 'cleared');
  assert.deepEqual(cleared.data.touched.sort(), ['docs/system/index.md', `${SPECS}/billing.md`]);
  assert.equal(indexOf(root), ENTRY_BASE);

  const { root: diverging } = repository(t, { index: stateEntry(OWN_STATE) });
  const before = indexOf(diverging);
  const corrupting = {
    ...nodeFs,
    writeFile: (target, text, options) =>
      nodeFs.writeFile(target, String(text).replace('with no gap.', 'with no gap!'), options),
  };
  withPlan(diverging, MODIFY_ONLY());
  const result = await executeOperation('apply', applyInput(diverging), {
    ...deps(),
    fs: corrupting,
  });
  assert.equal(result.data.status, 'blocked', JSON.stringify(result.data));
  assert.equal(result.data.code, 'delta-render-diverged');
  assert.equal(result.data.restored, true);
  assert.equal(indexOf(diverging), before, 'the entry keeps its State after the restore');
});

test('merge-check: a forward target can expose a reverted spec change', async (t) => {
  const { root } = repository(t);
  git(root, 'rm', '-r', '--quiet', 'docs/system');
  git(root, 'commit', '--quiet', '-m', 'remove system layer');
  const base = git(root, 'rev-parse', 'HEAD');
  write(root, `${SPECS}/billing.md`, fixture('billing.md'));
  git(root, 'add', '--', 'docs/system');
  git(root, 'commit', '--quiet', '-m', 'introduce a normative spec');
  const forward = git(root, 'rev-parse', 'HEAD');
  git(root, 'revert', '--no-edit', forward);
  const candidate = git(root, 'rev-parse', 'HEAD');
  git(root, 'update-ref', 'refs/remotes/origin/main', forward);

  const input = {
    cwd: root,
    tool: 'iterate',
    mode: 'pr',
    artifactDir: 'docs/plan',
    route: 'forge',
    base,
    candidate,
  };
  const pinned = await executeOperation('merge-check', input, deps());
  assert.equal(pinned.data.passed, true);
  assert.equal(pinned.data.affected, false);
  assert.equal(pinned.data.forgeSystemState, 'present');
  const advanced = await executeOperation('merge-check', { ...input, base: forward }, deps());
  assert.equal(advanced.data.passed, false);
  assert.equal(advanced.data.affected, true);
});

test('merge-check: a reverted delta plan prevents forward absence without System-State', async (t) => {
  const { root } = repository(t);
  git(root, 'rm', '-r', '--quiet', 'docs/system');
  git(root, 'commit', '--quiet', '-m', 'remove system layer');
  const base = git(root, 'rev-parse', 'HEAD');
  write(
    root,
    'docs/plan/2026-12-14-demo.md',
    planText({ deltas: block('add EXP-001', ['Capability: export'], NEW_EXPORT) }),
  );
  git(root, 'add', '--', 'docs/plan');
  git(root, 'commit', '--quiet', '-m', 'introduce a delta plan');
  const forward = git(root, 'rev-parse', 'HEAD');
  git(root, 'revert', '--no-edit', forward);
  const candidate = git(root, 'rev-parse', 'HEAD');
  const input = {
    cwd: root,
    tool: 'build',
    artifactDir: 'docs/plan',
    route: 'forge',
    base,
    candidate,
  };
  const pinned = await executeOperation('merge-check', input, deps());
  assert.equal(pinned.data.passed, true);
  assert.equal(pinned.data.affected, false);
  assert.equal(pinned.data.forgeSystemState, 'unproven');
  const advanced = await executeOperation('merge-check', { ...input, base: forward }, deps());
  assert.equal(advanced.data.passed, false);
  assert.equal(advanced.data.code, 'delta-plan-deleted');
});

test('merge-check: a pinned plan directory move cannot hide a delta plan', async (t) => {
  const { root } = repository(t);
  git(root, 'rm', '-r', '--quiet', 'docs/system');
  git(root, 'commit', '--quiet', '-m', 'remove system layer');
  const base = git(root, 'rev-parse', 'HEAD');
  write(
    root,
    'docs/adr/effective-flow-project-setup.md',
    '# Effective Flow project setup\n\n## Configuration\n\n' +
      '| Key | Value |\n| --- | --- |\n| plan.dir | decisions/plans |\n',
  );
  write(
    root,
    'decisions/plans/2026-12-14-demo.md',
    planText({ deltas: block('add EXP-001', ['Capability: export'], NEW_EXPORT) }),
  );
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'move the plan directory and add a delta plan');
  const forward = git(root, 'rev-parse', 'HEAD');
  git(root, 'revert', '--no-edit', forward);
  const candidate = git(root, 'rev-parse', 'HEAD');
  const input = { cwd: root, tool: 'build', artifactDir: 'docs/plan', route: 'forge', base };
  for (const artifactDir of ['docs/plan', 'decisions/plans']) {
    const moved = await executeOperation(
      'merge-check',
      { ...input, artifactDir, candidate: forward },
      deps(),
    );
    assert.equal(moved.data.passed, false);
    assert.equal(moved.data.code, 'delta-target-unreadable');
    assert.match(moved.data.failures[0].subject, /plan\.dir/);
  }
  const reverted = await executeOperation('merge-check', { ...input, candidate }, deps());
  assert.equal(reverted.data.passed, true);
  assert.equal(reverted.data.affected, false);
  assert.equal(reverted.data.forgeSystemState, 'unproven');
});

test('merge-check: iterate resolves both modes and proves pinned absence', async (t) => {
  const { root } = repository(t);
  git(root, 'rm', '-r', '--quiet', 'docs/system');
  git(root, 'commit', '--quiet', '-m', 'remove system layer');
  const base = git(root, 'rev-parse', 'HEAD');
  write(root, 'docs/plan/2026-12-14-demo.md', '# Plan without requirement deltas\n');
  git(root, 'add', '--', 'docs/plan');
  git(root, 'commit', '--quiet', '-m', 'add a plan without requirement deltas');
  git(root, 'commit', '--quiet', '--allow-empty', '-m', 'candidate without system layer');
  const candidate = git(root, 'rev-parse', 'HEAD');
  // The working tree must not supply presence to either commit-based comparison.
  write(root, `${SPECS}/billing.md`, fixture('billing.md'));
  const input = { cwd: root, tool: 'iterate', artifactDir: 'docs/plan', base, candidate };
  const forge = await executeOperation(
    'merge-check',
    { ...input, mode: 'pr', route: 'forge' },
    deps(),
  );
  assert.equal(forge.data.passed, true);
  assert.equal(forge.data.affected, false);
  assert.equal(forge.data.forgeSystemState, 'absent');
  const local = await executeOperation(
    'merge-check',
    { ...input, mode: 'local', route: 'local' },
    deps(),
  );
  assert.equal(local.data.passed, true);
  assert.equal(local.data.affected, false);
});

test('merge-check: a commit-configured empty system directory counts as present', async (t) => {
  const { root } = repository(t);
  git(root, 'rm', '-r', '--quiet', 'docs/system');
  git(root, 'commit', '--quiet', '-m', 'remove system layer');
  const base = git(root, 'rev-parse', 'HEAD');
  write(
    root,
    'docs/adr/effective-flow-project-setup.md',
    '# Effective Flow project setup\n\n## Status\n\nActive\n\n## Configuration\n\n' +
      '| Key | Value |\n| --- | --- |\n| system.dir | empty-system |\n',
  );
  git(root, 'add', '--', 'docs');
  const makeTree = (input) => {
    const result = spawnSync('git', ['-C', root, 'mktree'], {
      input,
      env: GIT_ENV,
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const empty = makeTree('');
  const entries = git(root, 'ls-tree', git(root, 'write-tree'));
  const tree = makeTree(`${entries}\n040000 tree ${empty}\tempty-system\n`);
  const intermediate = git(root, 'commit-tree', tree, '-p', base, '-m', 'empty configured layer');
  const candidate = git(
    root,
    'commit-tree',
    `${base}^{tree}`,
    '-p',
    base,
    '-p',
    intermediate,
    '-m',
    'merge with the layer removed',
  );
  const result = await executeOperation(
    'merge-check',
    { cwd: root, tool: 'build', artifactDir: 'docs/plan', route: 'forge', base, candidate },
    deps(),
  );
  assert.equal(result.data.passed, true);
  assert.equal(result.data.affected, false);
  assert.equal(result.data.forgeSystemState, 'present');
});

test('merge-check: unproven forge layout does not block publication', async (t) => {
  const { root } = repository(t);
  git(root, 'rm', '-r', '--quiet', 'docs/system');
  git(root, 'commit', '--quiet', '-m', 'remove system layer');
  const common = git(root, 'rev-parse', 'HEAD');
  const makeCommit = (parent, name) =>
    git(root, 'commit-tree', `${common}^{tree}`, '-p', parent, '-m', name);
  const base = makeCommit(common, 'target');
  const candidate = makeCommit(base, 'candidate');
  const divergent = makeCommit(common, 'divergent target');
  let longCandidate = base;
  for (let index = 0; index < 129; index += 1) {
    longCandidate = makeCommit(longCandidate, `forward commit ${index}`);
  }
  const input = {
    cwd: root,
    tool: 'build',
    artifactDir: 'docs/plan',
    route: 'forge',
    base,
    candidate,
  };
  const normal = deps();
  for (const [label, fields, runner] of [
    ['diverged', { base: divergent }, normal.runner],
    ['range exceeds its bound', { candidate: longCandidate }, normal.runner],
    [
      'unreadable range',
      {},
      (call) =>
        call.executable === 'git' && call.args[2] === 'rev-list'
          ? { status: 128, stdout: '', stderr: 'unreadable' }
          : normal.runner(call),
    ],
  ]) {
    await t.test(label, async () => {
      const result = await executeOperation(
        'merge-check',
        { ...input, ...fields },
        { ...normal, runner },
      );
      assert.equal(result.data.passed, true);
      assert.equal(result.data.forgeSystemState, 'unproven');
    });
  }
});

// Merge-time checks must read the pinned trees, including plan-only changes that Git merges cleanly.
test('merge-check: deleted, dropped, unarchived and colliding delta plans block', async (t) => {
  const active = 'docs/plan/2026-12-14-demo.md';
  const archived = 'docs/plan/archive/2026-12-14-demo.md';
  const plan = planText({
    deltas: block(
      'modify BILL-001',
      [`Base: ${hashOf(fixture('billing.md'), 'BILL-001')}`],
      MODIFIED_BILL_001,
    ),
  });
  for (const [scenario, expected] of [
    ['deleted', 'delta-plan-deleted'],
    ['dropped', 'delta-section-dropped'],
    ['unarchived', 'delta-plan-unarchived'],
    ['collision', 'delta-plan-collision'],
  ]) {
    await t.test(scenario, async (t) => {
      const { root } = repository(t, { files: { [active]: plan } });
      const base = git(root, 'rev-parse', 'HEAD');
      if (scenario !== 'unarchived') rmSync(join(root, active));
      if (scenario === 'dropped')
        write(root, archived, planText({ deltas: [] }).replace('## Requirement deltas\n\n', ''));
      if (scenario === 'unarchived') write(root, active, `${plan}\nAdditional detail.\n`);
      if (scenario === 'collision') {
        write(root, active, plan);
        write(root, archived, plan);
      }
      git(root, 'add', '-A');
      git(root, 'commit', '--quiet', '-m', scenario);
      const candidate = git(root, 'rev-parse', 'HEAD');
      const result = await executeOperation(
        'merge-check',
        {
          cwd: root,
          tool: 'build',
          artifactDir: 'docs/plan',
          base,
          candidate,
          route: 'local',
        },
        deps(),
      );
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(result.data.passed, false, JSON.stringify(result.data));
      assert.ok(
        result.data.failures.some(({ code }) => code === expected),
        JSON.stringify(result.data),
      );
    });
  }
});

test('merge-check: retirement-only edits and uncovered changes cannot pass', async (t) => {
  for (const [scenario, edit, expected] of [
    ['retirement', (text) => `${text}- BILL-777\n`, 'delta-retirement-change'],
    ['uncovered', (text) => text.replace('seven days', 'nine days'), 'delta-uncovered-change'],
  ]) {
    await t.test(scenario, async (t) => {
      const { root } = repository(t);
      const base = git(root, 'rev-parse', 'HEAD');
      write(root, `${SPECS}/billing.md`, edit(fixture('billing.md')));
      git(root, 'add', '-A');
      git(root, 'commit', '--quiet', '-m', scenario);
      const result = await executeOperation(
        'merge-check',
        {
          cwd: root,
          tool: 'build',
          artifactDir: 'docs/plan',
          base,
          candidate: git(root, 'rev-parse', 'HEAD'),
          route: 'local',
        },
        deps(),
      );
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(result.data.passed, false, JSON.stringify(result.data));
      assert.ok(
        result.data.failures.some(({ code }) => code === expected),
        JSON.stringify(result.data),
      );
    });
  }
});

// An unproven add must meet its original preconditions even if the target already has its result.
test('merge-check: introduced structural diagnostics and incomplete spec reads block', async (t) => {
  for (const [scenario, expected] of [
    ['new-diagnostic', 'delta-structural-introduced'],
    ['incomplete-read', 'delta-target-unreadable'],
  ]) {
    await t.test(scenario, async (t) => {
      const { root } = repository(t);
      const base = git(root, 'rev-parse', 'HEAD');
      if (scenario === 'new-diagnostic') {
        write(root, `${SPECS}/duplicate.md`, fixture('billing.md'));
      } else {
        for (let index = 0; index < MAX_SPEC_FILES_READ; index += 1) {
          write(root, `${SPECS}/spec-${index}.md`, '# Fixture\n\n## Capabilities\n');
        }
      }
      git(root, 'add', '-A');
      git(root, 'commit', '--quiet', '-m', scenario);
      const result = await executeOperation(
        'merge-check',
        {
          cwd: root,
          tool: 'build',
          artifactDir: 'docs/plan',
          base,
          candidate: git(root, 'rev-parse', 'HEAD'),
          route: 'local',
        },
        deps(),
      );
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(result.data.passed, false, JSON.stringify(result.data));
      assert.ok(
        result.data.failures.some(({ code }) => code === expected),
        JSON.stringify(result.data),
      );
    });
  }
});

test('merge-check: an independent delta passes after merging a proven archive from the target', async (t) => {
  const { root } = repository(t);
  git(root, 'remote', 'set-url', 'origin', 'https://github.com/acme/delta-fixture.git');
  const start = git(root, 'rev-parse', 'HEAD');
  const archive = async (name, deltas) => {
    const artifactDir = 'docs/plan';
    const file = `${artifactDir}/2026-12-14-${name}.md`;
    const archived = `${artifactDir}/archive/2026-12-14-${name}.md`;
    const plan = planText({ deltas });
    write(root, file, plan);
    const digest = approvalViewFromText(plan, { kind: 'plan' }).digest;
    const receipt = await approval(
      'receipt-write',
      {
        cwd: root,
        kind: 'plan',
        artifactDir,
        file,
        runState: 'interactive',
        invocation: 'top-level',
        confirmedDigest: digest,
      },
      deps(),
    );
    assert.equal(receipt.ok, true, JSON.stringify(receipt));
    const result = await executeOperation(
      'apply',
      { cwd: root, tool: 'build', artifactDir, file, approvalDigest: digest },
      deps(),
    );
    assert.equal(result.data?.status, 'applied', JSON.stringify(result));
    write(root, archived, plan.replace('Not implemented', 'Implemented'));
    rmSync(join(root, file));
    git(root, 'add', '-A');
    git(root, 'commit', '--quiet', '-m', `archive ${name}`);
    return git(root, 'rev-parse', 'HEAD');
  };
  const mergedBilling = await archive(
    'billing',
    block(
      'modify BILL-001',
      [`Base: ${hashOf(fixture('billing.md'), 'BILL-001')}`],
      MODIFIED_BILL_001,
    ),
  );
  git(root, 'switch', '-c', 'independent-delta', start);
  await archive('export', block('add EXP-001', ['Capability: export'], NEW_EXPORT));
  git(root, 'merge', '--no-edit', mergedBilling);
  const candidate = git(root, 'rev-parse', 'HEAD');
  const result = await executeOperation(
    'merge-check',
    {
      cwd: root,
      tool: 'build',
      artifactDir: 'docs/plan',
      base: mergedBilling,
      candidate,
      route: 'local',
    },
    deps(),
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.passed, true, JSON.stringify(result.data));
  assert.deepEqual(
    result.data.changes.map(({ id }) => id),
    ['EXP-001'],
  );
  assert.deepEqual(
    result.data.plans.map(({ file }) => file),
    ['docs/plan/archive/2026-12-14-export.md'],
  );
});

test('squash integration: an unchanged approved head survives target movement but archive and requirement drift block', async (t) => {
  const { root } = repository(t);
  git(root, 'remote', 'set-url', 'origin', 'https://github.com/acme/delta-fixture.git');
  const start = git(root, 'rev-parse', 'HEAD');
  const artifactDir = 'docs/plan';
  const file = `${artifactDir}/2026-12-14-billing.md`;
  const archive = `${artifactDir}/archive/2026-12-14-billing.md`;
  const spec = `${SPECS}/billing.md`;
  const approvedBase = hashOf(fixture('billing.md'), 'BILL-001');
  const plan = planText({
    deltas: block('modify BILL-001', [`Base: ${approvedBase}`], MODIFIED_BILL_001),
  });
  const digest = approvalViewFromText(plan, { kind: 'plan' }).digest;
  git(root, 'switch', '-c', 'delivery');
  write(root, file, plan);
  const local = deps();
  const receipt = await approval(
    'receipt-write',
    {
      cwd: root,
      kind: 'plan',
      artifactDir,
      file,
      runState: 'interactive',
      invocation: 'top-level',
      confirmedDigest: digest,
    },
    local,
  );
  assert.equal(receipt.ok, true, JSON.stringify(receipt));
  const applied = await executeOperation(
    'apply',
    { cwd: root, tool: 'build', artifactDir, file, approvalDigest: digest },
    local,
  );
  assert.equal(applied.data?.status, 'applied', JSON.stringify(applied));
  write(root, archive, plan.replace('Not implemented', 'Implemented'));
  rmSync(join(root, file));
  const commit = (subject) => {
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', subject);
    return git(root, 'rev-parse', 'HEAD');
  };
  const head = commit('implement approved billing delta');
  git(root, 'switch', 'main');
  write(root, 'README.md', '# New target documentation\n');
  const base = commit('advance target');
  git(root, 'merge', '--squash', head);
  const candidate = commit('squash approved delivery');
  assert.deepEqual(git(root, 'rev-list', '--parents', '-1', candidate).split(' '), [
    candidate,
    base,
  ]);
  assert.equal(git(root, 'rev-parse', 'delivery'), head);
  assert.equal(git(root, 'merge-base', base, head), start);

  const repoIdentity = { id: 1, full_name: 'acme/delta-fixture' };
  const pullRequest = 19;
  const precheckDeps = {
    ...local,
    runner(call) {
      if (call.executable !== 'gh') return local.runner(call);
      const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
      if (call.args[0] === '--version') return ok('gh version 2.50.0 (2024-05-01)\n');
      if (call.args[0] === 'auth' || call.args.includes('--help')) return ok();
      if (call.args.includes('graphql')) {
        const { query } = JSON.parse(call.stdin);
        const field = ['comments', 'reviews', 'commits'].find((name) =>
          query.includes(`${name}(first:100`),
        );
        assert.ok(field, query);
        const nodes = field === 'commits' ? [{ commit: { oid: head } }] : [];
        return ok(
          JSON.stringify({
            data: {
              repository: {
                pullRequest: {
                  [field]: { nodes, totalCount: nodes.length, pageInfo: { hasNextPage: false } },
                },
              },
            },
          }),
        );
      }
      const command = call.args.join(' ');
      if (command.includes('/collaborators/alice/permission')) return ok('{"permission":"write"}');
      if (call.args.at(-1) === 'user') return ok('{"login":"alice"}');
      assert.match(command, /\/pulls\/19(?:\s|$)/);
      const pull = {
        number: pullRequest,
        title: 'Deliver billing',
        body: `<!-- effective-flow-plan-pr:v1 ${JSON.stringify({ plan: file })} -->`,
        state: 'open',
        merged: false,
        user: { login: 'alice' },
        head: { ref: 'delivery', sha: head, repo: repoIdentity },
        base: { ref: 'main', repo: repoIdentity },
      };
      return ok(`HTTP/2 200\r\n\r\n${JSON.stringify(pull)}`);
    },
  };
  const input = {
    cwd: root,
    artifactDir,
    base,
    candidate,
    head,
    pullRequest,
    expectedTarget: 'main',
  };
  const precheck = await checkForgeSquashIntegration(input, precheckDeps);
  assert.equal(precheck.passed, true, JSON.stringify(precheck));
  assert.equal(precheck.affected, true);
  assert.deepEqual(precheck.plans, [
    {
      file: archive,
      original: file,
      digest,
      ids: ['BILL-001'],
      approval: { approved: true, source: 'receipt', pullRequest },
    },
  ]);

  const offline = {
    ...local,
    runner(call) {
      assert.equal(call.executable, 'git', 'historical verification uses the captured binding');
      return local.runner(call);
    },
  };
  const postcheck = (overrides = {}) =>
    checkForgeSquashIntegration({ ...input, approvedPlans: precheck.plans, ...overrides }, offline);
  assert.equal((await postcheck()).passed, true);
  assert.equal(
    (await postcheck({ approvedPlans: [] })).failures[0].blocker,
    'unapproved-integration-plan',
  );

  // Only the archive changed. The requirement still matches the approved after-state.
  git(root, 'switch', '-c', 'modified-archive');
  write(root, archive, plan.replace('Change billing.', 'Change invoice numbering.'));
  const changedArchive = await postcheck({ candidate: commit('edit approved archive') });
  assert.equal(changedArchive.passed, false);
  assert.equal(changedArchive.failures[0].blocker, 'integration-archive-mismatch');
  assert.equal(changedArchive.changes[0].covered, true);

  git(root, 'switch', '-c', 'late-overlap', base);
  const overlap = fixture('billing.md').replace('carries number', 'uses number');
  assert.notEqual(overlap, fixture('billing.md'));
  write(root, spec, overlap);
  const historicalBase = commit('advance the same requirement');
  write(root, spec, git(root, 'show', `${candidate}:${spec}`));
  write(root, archive, git(root, 'show', `${candidate}:${archive}`) + '\n');
  const historicalResult = commit('deliver approved after-state over a stale before-state');
  const stale = await postcheck({ base: historicalBase, candidate: historicalResult });
  assert.equal(stale.passed, false);
  const mismatch = stale.failures.find(({ code }) => code === 'delta-base-stale');
  assert.equal(mismatch.id, 'BILL-001');
  assert.equal(mismatch.expectedBefore, approvedBase);
  assert.equal(mismatch.observedBefore, hashOf(overlap, 'BILL-001'));
  assert.equal(mismatch.observedAfter, mismatch.expectedAfter);
});

test('merge-check: all plans use the first origin URL even after the alias changes', async (t) => {
  const { root } = repository(t);
  const base = git(root, 'rev-parse', 'HEAD');
  for (const [capability, id] of [
    ['export', 'EXP-001'],
    ['report', 'REP-001'],
  ]) {
    const record = NEW_EXPORT.map((line) => line.replace('EXP-001', id));
    const plan = planText({ deltas: block(`add ${id}`, [`Capability: ${capability}`], record) });
    write(root, `docs/plan/archive/2026-12-14-${capability}.md`, plan);
    write(root, `${SPECS}/${capability}.md`, `# ${capability}\n\n${record.join('\n')}\n`);
  }
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'archive two delta plans');
  const candidate = git(root, 'rev-parse', 'HEAD');
  const normal = deps();
  for (const route of ['forge', 'local']) {
    git(root, 'remote', 'set-url', 'origin', 'https://github.com/acme/original.git');
    let remoteReads = 0;
    const lookups = [];
    const runner = (call) => {
      if (call.executable === 'gh') {
        if (call.args[0] === '--version') {
          return { status: 0, stdout: 'gh version 2.50.0 (2024-05-01)\n', stderr: '' };
        }
        if (call.args[0] === 'auth' || call.args.includes('--help')) {
          return { status: 0, stdout: '', stderr: '' };
        }
        const { query, variables } = JSON.parse(call.stdin);
        assert.match(query, /pullRequests\(first:/);
        lookups.push(variables.repo);
        git(root, 'remote', 'set-url', 'origin', 'https://github.com/acme/changed.git');
        return {
          status: 0,
          stdout: JSON.stringify({
            data: {
              repository: {
                id: 'same-repo',
                pullRequests: { nodes: [], totalCount: 0, pageInfo: { hasNextPage: false } },
              },
            },
          }),
          stderr: '',
        };
      }
      assert.equal(call.executable, 'git');
      assert.ok(!call.args.includes('fetch'));
      if (call.args.slice(2).join(' ') === 'remote get-url origin') remoteReads += 1;
      return normal.runner(call);
    };
    const result = await executeOperation(
      'merge-check',
      { cwd: root, tool: 'build', artifactDir: 'docs/plan', route, base, candidate },
      { ...normal, runner },
    );
    assert.equal(result.data.passed, false);
    assert.deepEqual(
      result.data.failures.map(({ blocker }) => blocker),
      ['plan-approval-missing', 'plan-approval-missing'],
      JSON.stringify(result.data),
    );
    assert.deepEqual(lookups, ['original', 'original']);
    assert.equal(remoteReads, 1);
  }
});

test('merge-check: an identical existing add is still rejected', async (t) => {
  const spec = `# Export\n\n${NEW_EXPORT.join('\n')}\n`;
  const { root } = repository(t, { files: { [`${SPECS}/export.md`]: spec } });
  const base = git(root, 'rev-parse', 'HEAD');
  const plan = planText({ deltas: block('add EXP-001', ['Capability: export'], NEW_EXPORT) });
  write(root, 'docs/plan/archive/2026-12-14-demo.md', plan);
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'archive plan');
  const result = await executeOperation(
    'merge-check',
    {
      cwd: root,
      tool: 'build',
      artifactDir: 'docs/plan',
      base,
      candidate: git(root, 'rev-parse', 'HEAD'),
      route: 'local',
    },
    deps(),
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(
    result.data.failures.some(({ code, id }) => code === 'delta-id-used' && id === 'EXP-001'),
    JSON.stringify(result.data),
  );
});

test('merge-check: replacement refs cannot hide an uncovered candidate change', async (t) => {
  const { root } = repository(t);
  const base = git(root, 'rev-parse', 'HEAD');
  write(root, `${SPECS}/billing.md`, fixture('billing.md').replace('seven days', 'nine days'));
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'change requirement');
  const candidate = git(root, 'rev-parse', 'HEAD');
  git(root, 'replace', candidate, base);
  const result = await executeOperation(
    'merge-check',
    {
      cwd: root,
      tool: 'build',
      artifactDir: 'docs/plan',
      base,
      candidate,
      route: 'local',
    },
    deps(),
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(
    result.data.failures.some(
      ({ code, id }) => code === 'delta-uncovered-change' && id === 'BILL-002',
    ),
    JSON.stringify(result.data),
  );
});

test('merge-check: an archived plan with an unrealized delta blocks', async (t) => {
  const { root } = repository(t);
  const base = git(root, 'rev-parse', 'HEAD');
  const plan = planText({
    deltas: block(
      'modify BILL-001',
      [`Base: ${hashOf(fixture('billing.md'), 'BILL-001')}`],
      MODIFIED_BILL_001,
    ),
  });
  write(root, 'docs/plan/archive/2026-12-14-demo.md', plan);
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'archive without applying');
  const result = await executeOperation(
    'merge-check',
    {
      cwd: root,
      tool: 'build',
      artifactDir: 'docs/plan',
      base,
      candidate: git(root, 'rev-parse', 'HEAD'),
      route: 'local',
    },
    deps(),
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(
    result.data.failures.some(({ code, id }) => code === 'delta-unrealized' && id === 'BILL-001'),
    JSON.stringify(result.data),
  );
});
