import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fsPromises from 'node:fs/promises';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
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
  DIAGNOSTIC_CODES,
  MARKERS,
  MAX_SPEC_FILES_READ,
  REQUIREMENT_ID,
  SERIALIZATION_VERSION,
  SPEC_BUDGETS,
  SPEC_DATA_PREAMBLE,
  canonicalCapabilitySpecs,
  canonicalRecord,
  checkCapabilitySpecs,
  executeOperation,
  exitCodeFor,
  parseSpec,
  requirementHash,
} from '../src/scripts/capability-specs-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import { MAX_LAYER_FILE_BYTES } from '../src/scripts/system-state-core.mjs';

const FIXTURES = fileURLToPath(new URL('./fixtures/capability-specs/', import.meta.url));
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
};
const SPECS = 'docs/system/specs';
const HIDDEN_SPECS = '.effective-flow/system/specs';

// The golden `capability-requirement/v1` hashes of the English and German fixtures. A change here
// is a change of the serialization and needs a new version, never a silent update.
const GOLDEN_HASHES = Object.freeze({
  'BILL-001': 'e06c7f96f666047e574873adade717213084b5a9b54e94e37e71ee3b1b7ac277',
  'BILL-002': '01042b87cbfb62a41c4b0bc1ffc9ca5a2b130e37812331770c582c69bdb0419e',
  'ABR-001': '6e3033a6d611e4771ebd900bc533cbdba3308961364d1f10599500d11c55d07b',
  'ABR-002': 'ab8901c3d8ef909b26438844f4a8d3eed30ae0d30b4c5089ce62324e8696a874',
});

// ---------------------------------------------------------------------------------------------
// Fixtures

function git(root, ...args) {
  const result = spawnSync('git', ['-C', root, ...args], { env: GIT_ENV, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function write(root, relative, content) {
  const target = join(root, relative);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
  return target;
}

function fixture(name) {
  return readFileSync(join(FIXTURES, name), 'utf8');
}

function setupDocument(rows) {
  const table = Object.entries(rows)
    .map(([key, value]) => `| ${key} | ${value} |`)
    .join('\n');
  return `# Effective Flow project setup\n\n## Status\n\nActive\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n${table}\n`;
}

// A committed main checkout. `specs` maps a spec file name to its content below `docs/system/specs`.
function repository(t, { specs = {}, rows } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-capability-specs-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'main');
  mkdirSync(root);
  git(root, 'init', '--quiet', '--initial-branch=main');
  write(root, '.git/info/exclude', '.effective-flow/\n');
  write(root, 'README.md', '# Fixture\n');
  if (rows) {
    write(root, 'docs/adr/effective-flow-project-setup.md', setupDocument(rows));
    write(
      root,
      'AGENTS.md',
      '**Effective Flow project setup:** docs/adr/effective-flow-project-setup.md\n',
    );
  }
  for (const [name, content] of Object.entries(specs)) write(root, `${SPECS}/${name}`, content);
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'fixture');
  return { base, root };
}

// Hidden mode: the local configuration declares `visibility | hidden`, and the specs live below the
// runtime-state root.
function hiddenRepository(t, specs = {}) {
  const { base, root } = repository(t);
  write(root, '.effective-flow/project-setup.md', setupDocument({ visibility: 'hidden' }));
  for (const [name, content] of Object.entries(specs))
    write(root, `${HIDDEN_SPECS}/${name}`, content);
  return { base, root };
}

function deps(extra = {}) {
  return { runner: createProcessRunner(), env: GIT_ENV, ...extra };
}

async function check(root, input = {}, extra) {
  return checkCapabilitySpecs({ cwd: root, tool: 'review', ...input }, deps(extra));
}

async function canonical(root, input = {}, extra) {
  return canonicalCapabilitySpecs({ cwd: root, tool: 'plan', ...input }, deps(extra));
}

function codes(data) {
  return [...new Set(data.failures.map((failure) => failure.code))].sort();
}

function hashes(text) {
  return Object.fromEntries(
    parseSpec(text).requirements.map((requirement) => [
      requirement.id,
      requirementHash(canonicalRecord(requirement)),
    ]),
  );
}

function specOfLines(count) {
  const head = [
    '# Budget',
    '',
    '## BUD-001: A long requirement',
    '',
    '### Scenario: Long',
    '',
    'WHEN the file is long',
  ];
  const tail = Array.from(
    { length: count - head.length - 1 },
    (_, index) => `AND step ${index + 1}`,
  );
  return [...head, ...tail, 'THEN it is counted'].join('\n') + '\n';
}

// ---------------------------------------------------------------------------------------------
// Parsing and canonical form

// Invariant: the English and German golden fixtures parse without a diagnostic; a fenced example
// yields no ID, the retired list is read, and the record stores step kinds, never keywords.
test('well-formed English and German spec files parse into requirements and retired IDs', () => {
  const english = parseSpec(fixture('english/billing.md'));
  assert.deepEqual(english.diagnostics, []);
  assert.equal(english.title, 'Billing');
  assert.equal(english.language, 'en');
  assert.deepEqual(
    english.requirements.map((requirement) => requirement.id),
    ['BILL-001', 'BILL-002'],
  );
  assert.deepEqual(english.retired, ['BILL-000']);
  assert.deepEqual(canonicalRecord(english.requirements[0]), {
    serialization: SERIALIZATION_VERSION,
    id: 'BILL-001',
    name: 'Invoice numbers are sequential',
    text: 'Every issued invoice carries the next number of its series, with no gap and no reuse. A cancelled invoice keeps its number; the correction is a new invoice with `type: credit-note`.',
    scenarios: [
      {
        name: 'Two invoices in a row',
        when: [
          'an invoice is issued with number `2026-0041`',
          'a second invoice is issued in the same series',
        ],
        then: ['the second invoice carries number `2026-0042`'],
      },
      {
        name: 'Cancellation keeps the number',
        when: ['invoice `2026-0041` is cancelled'],
        then: ['its number stays assigned', 'the credit note receives the next free number'],
      },
    ],
  });
  assert.equal(
    english.requirements[1].text,
    'A reminder is sent seven days after the due date at the earliest.',
  );

  const german = parseSpec(fixture('german/abrechnung.md'));
  assert.deepEqual(german.diagnostics, []);
  assert.equal(german.language, 'de');
  assert.deepEqual(
    german.requirements.map((requirement) => requirement.id),
    ['ABR-001', 'ABR-002'],
  );
  assert.deepEqual(german.retired, ['ABR-000']);
  assert.deepEqual(german.requirements[0].scenarios[0].when.length, 2);
});

// Invariant: the hashes are pinned; a different value is a new serialization version.
test('the canonical hashes of the golden fixtures are pinned', () => {
  assert.deepEqual(
    { ...hashes(fixture('english/billing.md')), ...hashes(fixture('german/abrechnung.md')) },
    GOLDEN_HASHES,
  );
  for (const hash of Object.values(GOLDEN_HASHES)) assert.match(hash, /^[0-9a-f]{64}$/);
});

// Invariant: a formatting-only rewrite (the real oxfmt output of an unformatted variant, CRLF line
// endings, trailing whitespace), a marker-language switch and a changed `Tests:` line keep every
// hash.
test('formatting, marker language and Tests lines never change the hash', () => {
  const golden = hashes(fixture('english/billing.md'));
  const base = fixture('english/billing.md');
  assert.deepEqual(hashes(fixture('variants/billing-unformatted.txt')), golden);
  assert.deepEqual(hashes(fixture('variants/billing-oxfmt.md')), golden);
  assert.deepEqual(hashes(fixture('variants/billing-german-markers.md')), golden);
  assert.deepEqual(hashes(base.replaceAll('\n', '\r\n')), golden);
  assert.deepEqual(hashes(base.replaceAll('\n', '   \n')), golden);
  assert.deepEqual(
    hashes(base.replace('Tests: test/billing/numbering.test.mjs', 'Tests: other')),
    golden,
  );
  assert.deepEqual(hashes(base.replace('# Billing', '# Billing and dunning')), golden);
  assert.deepEqual(hashes(base.replace(/\nTests: .*\n/, '\n')), golden);
});

// Invariant: every rewrite oxfmt performs on requirement text, names and steps keeps the hash:
// `english/pricing.md` is the verbatim `pnpm exec oxfmt` output of `variants/pricing-unformatted.txt`
// (emphasis `*x*` to `_x_`, strong `__x__` to `**x**`, `***x***` to `_**x**_`, bullet and ordered
// markers swapped, blank lines between adjacent lists, a lazy `Tests:` line indented). Literal
// delimiters, escapes and code spans stay verbatim; adding or removing emphasis changes the hash.
test('the oxfmt round trip of an emphasis-bearing spec keeps every hash', () => {
  const formatted = fixture('english/pricing.md');
  assert.deepEqual(parseSpec(formatted).diagnostics, []);
  const golden = hashes(formatted);
  assert.deepEqual(Object.keys(golden), ['PRICE-001']);
  assert.deepEqual(hashes(fixture('variants/pricing-unformatted.txt')), golden);

  const record = canonicalRecord(parseSpec(formatted).requirements[0]);
  assert.equal(record.name, 'Totals are *always* rounded **half up**');
  assert.equal(
    record.text,
    [
      'Amounts are rounded *per line* and **never** per invoice, with ***both*** markers kept. A literal \\* star, a \\_ underscore, snake_case_name, 2*3*4 and a * lone star stay as written. The `*code*` span stays verbatim. Rounding applies to:',
      '- net amounts',
      '- tax amounts',
      '1. the first ordered rule',
      '1. the second ordered rule',
    ].join('\n\n'),
  );
  assert.deepEqual(record.scenarios, [
    {
      name: '*Rounded* line total',
      when: ['a line totals *12.345* EUR', 'the invoice has **two** lines'],
      then: ['the line shows **12.35** EUR'],
    },
  ]);
  assert.notEqual(
    hashes(formatted.replace('_always_', 'always'))['PRICE-001'],
    golden['PRICE-001'],
  );
  assert.notEqual(
    hashes(formatted.replace('**half up**', '_half up_'))['PRICE-001'],
    golden['PRICE-001'],
  );
});

// Invariant: a rename keeps the ID and changes the hash; normative text, a step, step order or a
// scenario name change it too. Code spans stay verbatim.
test('renames and normative edits change the hash, never the ID', () => {
  const base = fixture('english/billing.md');
  const golden = hashes(base);
  const renamed = hashes(
    base.replace('Invoice numbers are sequential', 'Invoice numbers never skip'),
  );
  assert.deepEqual(Object.keys(renamed), ['BILL-001', 'BILL-002']);
  assert.notEqual(renamed['BILL-001'], golden['BILL-001']);
  assert.equal(renamed['BILL-002'], golden['BILL-002']);
  for (const edited of [
    base.replace('with no gap and no reuse', 'with no gap'),
    base.replace('THEN the second invoice carries', 'THEN the next invoice carries'),
    base.replace(
      'THEN its number stays assigned\nAND the credit note receives the next free number',
      'THEN the credit note receives the next free number\nAND its number stays assigned',
    ),
    base.replace('Two invoices in a row', 'Two invoices'),
    base.replace('`type: credit-note`', '`type:  credit-note`'),
  ]) {
    assert.notEqual(hashes(edited)['BILL-001'], golden['BILL-001']);
  }
});

// Invariant: the marker table and ID syntax are the published ones.
test('the marker table and the ID syntax are fixed', () => {
  assert.deepEqual(MARKERS.en, {
    scenario: 'Scenario',
    when: 'WHEN',
    then: 'THEN',
    and: 'AND',
    tests: 'Tests',
    retired: 'Retired',
  });
  assert.deepEqual(MARKERS.de, {
    scenario: 'Szenario',
    when: 'WENN',
    then: 'DANN',
    and: 'UND',
    tests: 'Tests',
    retired: 'Ausgemustert',
  });
  for (const id of ['AUTH-001', 'A-1234', 'API-V2-010']) assert.match(id, REQUIREMENT_ID);
  for (const id of ['auth-001', 'AUTH-01', 'AUTH001', '1AUTH-001', 'AUTH--001']) {
    assert.doesNotMatch(id, REQUIREMENT_ID);
  }
});

// ---------------------------------------------------------------------------------------------
// Check

// Invariant: an absent spec directory, one without `.md` files and an absent system directory are
// the valid empty set.
test('a missing or empty spec directory passes check', async (t) => {
  const { root } = repository(t);
  const missing = await check(root);
  assert.equal(missing.status, 'ok');
  assert.equal(missing.valid, true);
  assert.deepEqual(missing.files, []);
  assert.deepEqual(missing.specDir, { path: SPECS, root: 'checkout', present: false });

  write(root, `${SPECS}/notes.txt`, 'not a spec\n');
  const empty = await check(root);
  assert.equal(empty.valid, true);
  assert.deepEqual(empty.files, []);
  assert.equal(empty.specDir.present, true);
});

// Invariant: well-formed English and German files pass `check` with their IDs and line counts.
test('check passes a well-formed two-file spec set', async (t) => {
  const { root } = repository(t, {
    specs: {
      'billing.md': fixture('english/billing.md'),
      'abrechnung.md': fixture('german/abrechnung.md'),
    },
  });
  const data = await check(root);
  assert.deepEqual(data.preamble, [...SPEC_DATA_PREAMBLE]);
  assert.equal(data.valid, true);
  assert.deepEqual(data.failures, []);
  assert.deepEqual(
    data.files.map((file) => [file.path, file.status, file.language, file.requirements]),
    [
      [`${SPECS}/abrechnung.md`, 'ok', 'de', ['ABR-001', 'ABR-002']],
      [`${SPECS}/billing.md`, 'ok', 'en', ['BILL-001', 'BILL-002']],
    ],
  );
  assert.deepEqual(data.budgets, SPEC_BUDGETS);
});

// Invariant: each structural code has a fixture that produces exactly that code with an actionable
// subject (a requirement ID, a scenario, a heading, a marker or a fence opener).
test('each structural diagnostic code has a fixture that produces exactly it', async (t) => {
  const expected = {
    'spec-invalid-header': 'Background without an ID',
    'spec-invalid-id': 'auth-1',
    'spec-retired-id-reused': 'ACC-002',
    'spec-missing-scenario': 'EXP-001',
    'spec-missing-when': 'EXP-002: Only an outcome',
    'spec-missing-then': 'EXP-003: Only a trigger',
    'spec-mixed-markers': 'DANN',
    'spec-unterminated-fence': '```csv',
  };
  for (const [code, subject] of Object.entries(expected)) {
    const { root } = repository(t, { specs: { 'spec.md': fixture(`invalid/${code}.txt`) } });
    const data = await check(root);
    assert.deepEqual(codes(data), [code], code);
    assert.ok(
      data.failures.every((failure) => failure.subject === subject),
      `${code}: ${JSON.stringify(data.failures)}`,
    );
    assert.equal(data.files[0].status, 'invalid');
    assert.equal(data.valid, false);
  }
});

// Invariant: an ID defined in two files is `spec-duplicate-id` in both; an unterminated fence hides
// nothing after it, so the requirement past it stays visible.
test('duplicates across files are reported in both and an open fence hides nothing', async (t) => {
  const { root } = repository(t, {
    specs: {
      'billing.md': fixture('english/billing.md'),
      'shipping.md': fixture('invalid/spec-duplicate-id.txt'),
    },
  });
  const data = await check(root);
  assert.deepEqual(codes(data), ['spec-duplicate-id']);
  assert.deepEqual(
    data.failures.map((failure) => [failure.path, failure.subject]),
    [
      [`${SPECS}/billing.md`, 'BILL-001'],
      [`${SPECS}/shipping.md`, 'BILL-001'],
    ],
  );

  const fence = parseSpec(fixture('invalid/spec-unterminated-fence.txt'));
  assert.deepEqual(
    fence.requirements.map((requirement) => requirement.id),
    ['IMP-001', 'IMP-002'],
  );
  assert.equal(fence.diagnostics[0].line, 7);
});

// Invariant: the line budget is inclusive, an over-budget file is still parsed fully, and the file
// count budget is one repository-wide key.
test('the line and file budgets are checked at their boundaries', async (t) => {
  assert.equal(specOfLines(200).split('\n').length - 1, 200);
  const { root } = repository(t, {
    specs: {
      'at.md': specOfLines(SPEC_BUDGETS.lines),
      'over.md': specOfLines(SPEC_BUDGETS.lines + 1)
        .replace('BUD-001', 'BUD-002')
        .replace(
          'THEN it is counted',
          'THEN it is counted\n\n## BILL-001: Past the budget\n\n### Scenario: Visible\n\nWHEN read\nTHEN listed',
        ),
      'billing.md': fixture('english/billing.md'),
    },
  });
  const data = await check(root);
  const at = data.files.find((file) => file.path.endsWith('/at.md'));
  const over = data.files.find((file) => file.path.endsWith('/over.md'));
  assert.equal(at.status, 'ok');
  assert.equal(at.lineCount, 200);
  assert.equal(over.status, 'invalid');
  assert.deepEqual(over.diagnostics.map((diagnostic) => diagnostic.code).sort(), [
    'spec-duplicate-id',
    'spec-over-budget',
  ]);
  const budget = data.failures.find((failure) => failure.code === 'spec-over-budget');
  assert.equal(budget.subject, 'lines');
  assert.ok(budget.lineCount > SPEC_BUDGETS.lines);

  const many = {};
  for (let index = 0; index <= SPEC_BUDGETS.files; index += 1) {
    many[`c${String(index).padStart(3, '0')}.md`] =
      `# C${index}\n\n## C-${String(index).padStart(3, '0')}: One\n\n### Scenario: S\n\nWHEN a\nTHEN b\n`;
  }
  const { root: crowded } = repository(t, { specs: many });
  const counted = await check(crowded);
  assert.deepEqual(codes(counted), ['spec-over-budget']);
  assert.equal(counted.failures[0].path, SPECS);
  assert.equal(counted.failures[0].subject, 'files');
  assert.equal(counted.failures[0].fileCount, SPEC_BUDGETS.files + 1);
});

// Invariant: in standard mode a symlinked or non-regular spec file is `spec-unsafe-path`, an
// over-cap or unopenable file `spec-unreadable`, a file whose real path leaves the spec directory
// `spec-unsafe-path`, and a symlinked spec directory reads nothing; none is skipped.
test('unsafe and unreadable spec files block in standard mode', async (t) => {
  const { base, root } = repository(t, { specs: { 'billing.md': fixture('english/billing.md') } });
  write(base, 'outside.md', fixture('german/abrechnung.md'));
  symlinkSync(join(base, 'outside.md'), join(root, SPECS, 'linked.md'));
  mkdirSync(join(root, SPECS, 'folder.md'));
  write(root, `${SPECS}/huge.md`, 'x'.repeat(MAX_LAYER_FILE_BYTES + 1));
  write(root, `${SPECS}/locked.md`, fixture('german/abrechnung.md'));
  write(root, `${SPECS}/moved.md`, fixture('german/abrechnung.md'));
  write(root, 'docs/other.md', 'elsewhere\n');
  const locked = join(root, SPECS, 'locked.md');
  const moved = join(root, SPECS, 'moved.md');
  const fs = {
    ...fsPromises,
    async open(target, flags) {
      if (target === locked) throw Object.assign(new Error('denied'), { code: 'EACCES' });
      return fsPromises.open(target, flags);
    },
    async realpath(target) {
      if (target === moved) return join(root, 'docs/other.md');
      return fsPromises.realpath(target);
    },
  };
  const data = await check(root, {}, { fs });
  const byName = Object.fromEntries(
    data.files.map((file) => [
      file.path.split('/').pop(),
      [file.status, file.diagnostics[0]?.subject],
    ]),
  );
  assert.deepEqual(byName, {
    'billing.md': ['ok', undefined],
    'folder.md': ['unsafe-path', 'not-regular'],
    'huge.md': ['unreadable', 'byte-cap'],
    'linked.md': ['unsafe-path', 'symlink'],
    'locked.md': ['unreadable', 'EACCES'],
    'moved.md': ['unsafe-path', 'escapes-directory'],
  });
  assert.equal(data.valid, false);

  const { base: other, root: linkedDir } = repository(t);
  mkdirSync(join(other, 'specs'));
  write(other, 'specs/billing.md', fixture('english/billing.md'));
  mkdirSync(join(linkedDir, 'docs/system'), { recursive: true });
  symlinkSync(join(other, 'specs'), join(linkedDir, SPECS), 'dir');
  const unsafe = await check(linkedDir);
  assert.deepEqual(unsafe.files, []);
  assert.deepEqual(
    unsafe.failures.map((failure) => [failure.path, failure.code, failure.subject]),
    [[SPECS, 'spec-unsafe-path', 'symlink']],
  );
});

// Invariant: hidden mode reads specs below the runtime-state root through the directory-chain
// guard and the guarded read, with the same classification as standard mode.
test('hidden mode reads specs through the runtime-state guard and blocks unsafe files', async (t) => {
  const { base, root } = hiddenRepository(t, { 'billing.md': fixture('english/billing.md') });
  const data = await check(root);
  assert.equal(data.visibility, 'hidden');
  assert.equal(data.valid, true);
  assert.deepEqual(data.specDir, { path: 'specs', root: 'system', present: true });
  assert.deepEqual(
    data.files.map((file) => [file.path, file.root]),
    [['specs/billing.md', 'system']],
  );

  write(base, 'outside.md', fixture('german/abrechnung.md'));
  symlinkSync(join(base, 'outside.md'), join(root, HIDDEN_SPECS, 'linked.md'));
  mkdirSync(join(root, HIDDEN_SPECS, 'folder.md'));
  write(root, `${HIDDEN_SPECS}/huge.md`, 'x'.repeat(MAX_LAYER_FILE_BYTES + 1));
  const unsafe = await check(root);
  assert.deepEqual(
    unsafe.files.map((file) => [file.path, file.status, file.diagnostics[0]?.subject]),
    [
      ['specs/billing.md', 'ok', undefined],
      ['specs/folder.md', 'unsafe-path', 'not-regular'],
      ['specs/huge.md', 'unreadable', 'byte-cap'],
      ['specs/linked.md', 'unsafe-path', 'symlink'],
    ],
  );

  write(root, '.git/info/exclude', '');
  const unguarded = await check(root);
  const billing = unguarded.files.find((file) => file.path === 'specs/billing.md');
  assert.equal(billing.status, 'unreadable');
  assert.equal(billing.diagnostics[0].code, 'spec-unreadable');

  const { base: chainedBase, root: chained } = hiddenRepository(t);
  mkdirSync(join(chained, '.effective-flow/system'), { recursive: true });
  mkdirSync(join(chainedBase, 'outside-specs'));
  write(chainedBase, 'outside-specs/billing.md', fixture('english/billing.md'));
  symlinkSync(join(chainedBase, 'outside-specs'), join(chained, HIDDEN_SPECS), 'dir');
  const chainedData = await check(chained);
  assert.deepEqual(chainedData.files, []);
  assert.deepEqual(codes(chainedData), ['spec-unsafe-path']);
  assert.equal(chainedData.failures[0].subject, 'hidden-directory-chain');
});

// Invariant: `check` with `oid` reads the configuration row and the spec set at that commit, never
// the working tree; a committed symlink or over-cap spec blocks there too.
test('check with oid reads the spec set at that commit', async (t) => {
  const { root } = repository(t, { specs: { 'billing.md': fixture('english/billing.md') } });
  const base = git(root, 'rev-parse', 'HEAD');
  write(root, `${SPECS}/shipping.md`, fixture('invalid/spec-duplicate-id.txt'));
  const head = await check(root);
  assert.deepEqual(codes(head), ['spec-duplicate-id']);
  const atBase = await check(root, { oid: base });
  assert.equal(atBase.commit, base);
  assert.equal(atBase.valid, true);
  assert.deepEqual(
    atBase.files.map((file) => file.path),
    [`${SPECS}/billing.md`],
  );

  symlinkSync('billing.md', join(root, SPECS, 'linked.md'));
  write(root, `${SPECS}/huge.md`, 'x'.repeat(MAX_LAYER_FILE_BYTES + 1));
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'unsafe');
  const committed = await check(root, { oid: git(root, 'rev-parse', 'HEAD') });
  assert.deepEqual(
    committed.files.map((file) => [
      file.path.split('/').pop(),
      file.status,
      file.diagnostics[0]?.subject,
    ]),
    [
      ['billing.md', 'invalid', 'BILL-001'],
      ['huge.md', 'unreadable', 'byte-cap'],
      ['linked.md', 'unsafe-path', 'not-regular'],
      ['shipping.md', 'invalid', 'BILL-001'],
    ],
  );

  const missing = await executeOperation(
    'check',
    { cwd: root, tool: 'review', oid: 'a'.repeat(40) },
    deps(),
  );
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, 'INVALID_INPUT');
  assert.equal(exitCodeFor(missing), 2);
});

// Invariant: a change outside the spec set leaves the spec failure keys untouched.
test('a README-only change yields no spec finding', async (t) => {
  const { root } = repository(t, { specs: { 'billing.md': fixture('english/billing.md') } });
  const base = git(root, 'rev-parse', 'HEAD');
  write(root, 'README.md', '# Fixture\n\nA changed README.\n');
  git(root, 'commit', '--quiet', '-am', 'readme');
  const before = await check(root, { oid: base });
  const after = await check(root);
  assert.deepEqual(after.failures, []);
  assert.deepEqual(after.failures, before.failures);
});

// Invariant: the sync gate's base comparison keeps a pre-existing duplicate as inherited debt (the
// same key at base and head), shows a newly introduced one as a new key, and sees a normative edit
// as a changed canonical hash.
test('failure keys and hashes support the sync gate base comparison', async (t) => {
  const { root } = repository(t, {
    specs: {
      'billing.md': fixture('english/billing.md'),
      'shipping.md': fixture('invalid/spec-duplicate-id.txt'),
    },
  });
  const base = git(root, 'rev-parse', 'HEAD');
  write(root, 'README.md', '# Fixture\n\nUnrelated.\n');
  const keys = async (input) =>
    new Set((await check(root, input)).failures.map((failure) => failure.key));
  const baseKeys = await keys({ oid: base });
  const unrelated = await keys({});
  assert.deepEqual(
    [...unrelated].filter((key) => !baseKeys.has(key)),
    [],
  );

  write(root, `${SPECS}/abrechnung.md`, fixture('german/abrechnung.md'));
  write(
    root,
    `${SPECS}/second.md`,
    fixture('german/abrechnung.md').replace('# Abrechnung', '# Kopie'),
  );
  const introduced = [...(await keys({}))].filter((key) => !baseKeys.has(key));
  assert.ok(introduced.length > 0);
  assert.ok(introduced.every((key) => JSON.parse(key)[1] === 'spec-duplicate-id'));

  rmSync(join(root, SPECS, 'second.md'));
  write(
    root,
    `${SPECS}/abrechnung.md`,
    fixture('german/abrechnung.md').replace('ohne Lücke und ohne', 'ohne Lücke, aber mit'),
  );
  const baseRecords = await canonical(root, { oid: base });
  const headRecords = await canonical(root);
  const baseHash = baseRecords.requirements.find((entry) => entry.id === 'BILL-002').hash;
  assert.equal(headRecords.requirements.find((entry) => entry.id === 'BILL-002').hash, baseHash);
  assert.notEqual(
    headRecords.requirements.find((entry) => entry.id === 'ABR-001').hash,
    GOLDEN_HASHES['ABR-001'],
  );
});

// ---------------------------------------------------------------------------------------------
// Canonical

// Invariant: package 8's later use: `canonical` covers every requirement `check` lists, each either
// as a record with its golden hash or, with a requirement-scoped diagnostic, as withheld.
test('canonical returns golden records for every requirement check lists and withholds invalid ones', async (t) => {
  const { root } = repository(t, {
    specs: {
      'billing.md': fixture('english/billing.md'),
      'abrechnung.md': fixture('german/abrechnung.md'),
      'exports.md': fixture('invalid/spec-missing-then.txt'),
    },
  });
  const checked = await check(root);
  const ids = checked.files.flatMap((file) => file.requirements);
  const data = await canonical(root);
  assert.deepEqual(
    [...data.requirements, ...data.withheld].map((entry) => entry.id).sort(),
    [...ids].sort(),
  );
  assert.deepEqual(
    Object.fromEntries(data.requirements.map((entry) => [entry.id, entry.hash])),
    GOLDEN_HASHES,
  );
  for (const entry of data.requirements) {
    assert.equal(entry.record.serialization, SERIALIZATION_VERSION);
    assert.equal(requirementHash(entry.record), entry.hash);
  }
  assert.deepEqual(data.withheld, [
    { id: 'EXP-003', path: `${SPECS}/exports.md`, codes: ['spec-missing-then'] },
  ]);
  assert.equal(Object.hasOwn(data, 'missingIds'), false);
});

// ---------------------------------------------------------------------------------------------
// Call statuses and envelopes

// Invariant: a misconfigured `system.dir` returns package 6's call status and reads nothing.
test('a misconfigured system.dir returns unsafe-path and reads nothing', async (t) => {
  const { root } = repository(t, { rows: { 'system.dir': '../outside' } });
  const data = await check(root);
  assert.equal(data.status, 'unsafe-path');
  assert.equal(data.reason, 'escapes-checkout');
  assert.deepEqual(data.files, []);
  assert.equal(data.valid, false);
  assert.deepEqual(
    data.failures.map((failure) => failure.key),
    [JSON.stringify(['system.dir', 'unsafe-path', 'escapes-checkout'])],
  );
  const records = await canonical(root);
  assert.deepEqual(records.requirements, []);
});

// Invariant: the envelope refuses unknown operations and fields, and the closed code list is the
// published one.
test('the envelope validates its input and publishes the closed code list', async (t) => {
  const { root } = repository(t);
  const unknown = await executeOperation('write', { cwd: root, tool: 'x' }, deps());
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, 'INVALID_INPUT');
  for (const operation of ['check', 'canonical']) {
    const field = await executeOperation(operation, { cwd: root, tool: 'x', ids: [] }, deps());
    assert.equal(field.error.details.field, 'ids');
    assert.equal(exitCodeFor(field), 2);
  }
  const ok = await executeOperation('canonical', { cwd: root, tool: 'x' }, deps());
  assert.equal(ok.ok, true);
  assert.deepEqual(DIAGNOSTIC_CODES, [
    'spec-unsafe-path',
    'spec-unreadable',
    'spec-over-budget',
    'spec-invalid-header',
    'spec-invalid-id',
    'spec-duplicate-id',
    'spec-retired-id-reused',
    'spec-missing-scenario',
    'spec-missing-when',
    'spec-missing-then',
    'spec-mixed-markers',
    'spec-unterminated-fence',
  ]);
});

// ---------------------------------------------------------------------------------------------
// Additional acceptance coverage

// Invariant: a misconfigured `system.dir` or an unsafe local configuration stops the call before any
// spec is read: valid specs in the checkout, and in the hidden directory, stay unlisted and
// uncanonicalized, with the call status as the only failure key.
test('a stopped call reads no spec even when valid specs exist', async (t) => {
  const { root } = repository(t, {
    rows: { 'system.dir': '../outside' },
    specs: { 'billing.md': fixture('english/billing.md') },
  });
  write(root, 'docs/system/specs/abrechnung.md', fixture('german/abrechnung.md'));
  for (const operation of [check, canonical]) {
    const data = await operation(root);
    assert.equal(data.status, 'unsafe-path');
    assert.deepEqual(data.files, []);
    assert.equal(data.valid, false);
    assert.deepEqual(data.requirements ?? [], []);
    assert.deepEqual(data.withheld ?? [], []);
  }

  const { base, root: unsafe } = hiddenRepository(t, {
    'billing.md': fixture('english/billing.md'),
  });
  write(base, 'outside-setup.md', setupDocument({ visibility: 'hidden' }));
  rmSync(join(unsafe, '.effective-flow/project-setup.md'));
  symlinkSync(join(base, 'outside-setup.md'), join(unsafe, '.effective-flow/project-setup.md'));
  for (const operation of [check, canonical]) {
    const data = await operation(unsafe);
    assert.equal(data.status, 'config-error');
    assert.equal(data.configError.code, 'RUNTIME_STATE_UNSAFE');
    assert.deepEqual(data.files, []);
    assert.deepEqual(data.requirements ?? [], []);
    assert.equal(data.valid, false);
    assert.deepEqual(
      data.failures.map((failure) => [failure.code, failure.subject]),
      [['config-error', 'RUNTIME_STATE_UNSAFE']],
    );
  }
});

// Invariant: an ID in `## Retired` of one file and live in another file is `spec-retired-id-reused`
// in both files (the retired entry and the live definition), and an ID defined twice inside one file is a duplicate.
test('a retired ID live in another file and a duplicate within one file are reported', async (t) => {
  const { root } = repository(t, {
    specs: {
      'accounts.md': fixture('invalid/spec-retired-id-reused.txt').replace(
        'ACC-002: A retired ID comes back',
        'ACC-003: A live ID',
      ),
      'other.md': `# Other\n\n## ACC-002: Defined elsewhere\n\n### Scenario: Live\n\nWHEN it is read\nTHEN it is live\n`,
    },
  });
  const data = await check(root);
  assert.deepEqual(codes(data), ['spec-retired-id-reused']);
  assert.deepEqual(
    data.failures.map((failure) => [failure.path, failure.subject]),
    [
      [`${SPECS}/accounts.md`, 'ACC-002'],
      [`${SPECS}/other.md`, 'ACC-002'],
    ],
  );

  const twice = fixture('english/billing.md');
  const { root: same } = repository(t, {
    specs: { 'billing.md': `${twice}\n${twice.slice(twice.indexOf('## BILL-001'))}` },
  });
  const sameData = await check(same);
  assert.deepEqual(
    sameData.failures
      .filter((failure) => failure.code === 'spec-duplicate-id')
      .map((f) => f.subject),
    ['BILL-001', 'BILL-002'],
  );
});

// Invariant: the file-count budget is inclusive: exactly 64 spec files pass, no budget key.
test('exactly the maximum number of spec files passes the file budget', async (t) => {
  const many = {};
  for (let index = 0; index < SPEC_BUDGETS.files; index += 1) {
    const id = String(index).padStart(3, '0');
    many[`c${id}.md`] = `# C${index}\n\n## C-${id}: One\n\n### Scenario: S\n\nWHEN a\nTHEN b\n`;
  }
  const { root } = repository(t, { specs: many });
  const data = await check(root);
  assert.equal(data.files.length, SPEC_BUDGETS.files);
  assert.equal(data.valid, true);
  assert.deepEqual(data.failures, []);
});

// Invariant: the sync gate compares failure keys: a key names file, code and subject only, so an
// inherited duplicate stays the same key when its file gains lines or the README changes, while a
// duplicate introduced in a different file is a new key. Real git base and head commits.
test('an inherited duplicate keeps its failure key across unrelated edits at head', async (t) => {
  const { root } = repository(t, {
    specs: {
      'billing.md': fixture('english/billing.md'),
      'shipping.md': fixture('invalid/spec-duplicate-id.txt'),
    },
  });
  const base = git(root, 'rev-parse', 'HEAD');
  const baseKeys = new Set((await check(root, { oid: base })).failures.map((f) => f.key));
  assert.ok(baseKeys.size > 0);

  write(root, 'README.md', '# Fixture\n\nChanged.\n');
  write(
    root,
    `${SPECS}/shipping.md`,
    fixture('invalid/spec-duplicate-id.txt').replace('# Shipping', '# Shipping and handling'),
  );
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'head');
  const headKeys = new Set(
    (await check(root, { oid: git(root, 'rev-parse', 'HEAD') })).failures.map((f) => f.key),
  );
  assert.deepEqual([...headKeys].sort(), [...baseKeys].sort());

  write(root, `${SPECS}/third.md`, fixture('invalid/spec-duplicate-id.txt'));
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'third');
  const newKeys = (await check(root, { oid: git(root, 'rev-parse', 'HEAD') })).failures
    .map((f) => f.key)
    .filter((key) => !baseKeys.has(key));
  assert.ok(newKeys.length > 0);
  assert.ok(newKeys.every((key) => JSON.parse(key)[0] === `${SPECS}/third.md`));
});

// Invariant: hidden mode feeds the pair: `canonical` returns the golden hashes of specs below the
// runtime-state root.
test('hidden mode canonicalizes its specs', async (t) => {
  const { root } = hiddenRepository(t, { 'billing.md': fixture('english/billing.md') });
  const data = await canonical(root);
  assert.deepEqual(Object.fromEntries(data.requirements.map((entry) => [entry.id, entry.hash])), {
    'BILL-001': GOLDEN_HASHES['BILL-001'],
    'BILL-002': GOLDEN_HASHES['BILL-002'],
  });
});

// ---------------------------------------------------------------------------------------------
// Review findings: fences, lists, tables, reflow, stray lines, headings, bounds and the preamble

// Invariant: a closing fence repeats the opener's character at least as often and carries no info
// string, so a three-backtick block inside a four-backtick example stays content and a requirement
// heading inside the example yields no ID.
test('a nested shorter fence stays inside its outer example', () => {
  const parsed = parseSpec(fixture('variants/nested-fence.txt'));
  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    parsed.requirements.map((requirement) => requirement.id),
    ['EXA-001'],
  );
});

// Invariant: tables, wrapped ordered numbers and list markers survive the real oxfmt round trip:
// `english/ledger.md` is the verbatim `pnpm exec oxfmt` output of `variants/ledger-unformatted.txt`.
// An ordered line that does not start at 1 continues an open paragraph verbatim, so its number
// counts; a table row is its trimmed cells joined with `|`, delimiters reduced.
test('tables and ordered-list interruption keep the hash through oxfmt', () => {
  const formatted = fixture('english/ledger.md');
  const golden = hashes(formatted);
  assert.deepEqual(parseSpec(formatted).diagnostics, []);
  assert.deepEqual(hashes(fixture('variants/ledger-unformatted.txt')), golden);
  const record = canonicalRecord(parseSpec(formatted).requirements[0]);
  assert.equal(
    record.text,
    [
      'Postings are kept for ten years after the end of their posting year. Postings from 2027. Older invoices follow the same rule. Retention periods by document type:',
      'Document|Years|Basis\n:--|--:|:-:\nInvoice|10|*statutory*\nContract|6|**agreed**',
      'Deletion runs:',
      '1. yearly',
      '1. after an audit',
    ].join('\n\n'),
  );
  assert.notEqual(
    hashes(formatted.replace('| Contract |     6 |', '| Contract |     7 |'))['LED-001'],
    golden['LED-001'],
  );
  assert.notEqual(
    hashes(formatted.replace(':---------:', '----------:'))['LED-001'],
    golden['LED-001'],
  );
});

// Invariant: list-form steps survive `proseWrap: always`: `variants/reflow-list-steps-wrapped.md`
// is the verbatim oxfmt output of `variants/reflow-list-steps.txt` under that option.
test('list-form steps keep the hash under proseWrap always', () => {
  const wrapped = fixture('variants/reflow-list-steps-wrapped.md');
  assert.deepEqual(parseSpec(wrapped).diagnostics, []);
  assert.deepEqual(hashes(wrapped), hashes(fixture('variants/reflow-list-steps.txt')));
  // Plain consecutive step lines are one paragraph: merged onto one line they are one step.
  const merged = parseSpec(
    '# M\n\n## M-001: Merged\n\n### Scenario: S\n\nWHEN a happens AND b happens THEN c follows\n',
  );
  assert.deepEqual(
    merged.diagnostics.map((diagnostic) => diagnostic.code),
    ['spec-missing-then'],
  );
});

// Invariant: a stray prose line in a scenario keeps the closed code and names the line.
test('a stray line in a scenario is named in the diagnostic subject', () => {
  const parsed = parseSpec(fixture('invalid/stray-line.txt'));
  assert.deepEqual(parsed.diagnostics, [
    {
      code: 'spec-missing-when',
      subject: 'NOTE-002: Prose inside: unexpected "This sentence explains the scenario inst…"',
      line: 7,
    },
  ]);
});

// Invariant: a closing `#` sequence counts only after whitespace, and an escaped backtick never
// opens a code span in whitespace normalization.
test('headings keep a trailing # of their text and escapes never open code spans', () => {
  const parsed = parseSpec(
    '# Languages\n\n## API-001: Supports C#\n\nText with \\`  two  spaces\\` here.\n\n### Scenario: S ##\n\nWHEN a\nTHEN b\n',
  );
  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(parsed.requirements[0].name, 'Supports C#');
  assert.equal(parsed.requirements[0].scenarios[0].name, 'S');
  assert.equal(parsed.requirements[0].text, 'Text with \\` two spaces\\` here.');
});

// Invariant: delimiter-only text pairs in linear time.
test('emphasis normalization stays linear on delimiter-only text', () => {
  const text = `# E\n\n## E-001: Stars\n\n${'*_ '.repeat(40000)}\n\n### Scenario: S\n\nWHEN a\nTHEN b\n`;
  const started = process.hrtime.bigint();
  assert.equal(parseSpec(text).requirements.length, 1);
  assert.ok(process.hrtime.bigint() - started < 5_000_000_000n);
});

// Invariant: at most four times the file budget is read; the rest is counted in one repository-wide
// `spec-over-budget` and never read.
test('the read ceiling stops reading and reports the unread rest', async (t) => {
  const specs = {};
  const total = MAX_SPEC_FILES_READ + 3;
  for (let index = 0; index < total; index += 1) {
    const number = String(index).padStart(3, '0');
    specs[`c${number}.md`] =
      `# C${index}\n\n## C-${number}: One\n\n### Scenario: S\n\nWHEN a\nTHEN b\n`;
  }
  specs[`zz-broken.md`] = 'not a spec\n';
  const { root } = repository(t, { specs });
  const data = await check(root);
  assert.equal(MAX_SPEC_FILES_READ, SPEC_BUDGETS.files * 4);
  assert.equal(data.files.length, MAX_SPEC_FILES_READ);
  assert.deepEqual(codes(data), ['spec-over-budget']);
  assert.equal(data.failures[0].fileCount, total + 1);
  assert.equal(data.failures[0].unread, 4);
});

// Invariant: package 8's precondition through `oid`: editing BILL-001 between a base commit and the
// head changes exactly its hash; in hidden mode `oid` leaves the spec read unchanged.
test('canonical with oid compares per-ID hashes and hidden mode ignores oid for specs', async (t) => {
  const { root } = repository(t, { specs: { 'billing.md': fixture('english/billing.md') } });
  const base = git(root, 'rev-parse', 'HEAD');
  write(
    root,
    `${SPECS}/billing.md`,
    fixture('english/billing.md').replace('with no gap and no reuse', 'with no gap'),
  );
  git(root, 'commit', '--quiet', '-am', 'edit');
  const byId = (data) =>
    Object.fromEntries(data.requirements.map((entry) => [entry.id, entry.hash]));
  const atBase = byId(await canonical(root, { oid: base }));
  const atHead = byId(await canonical(root));
  assert.deepEqual(atBase, {
    'BILL-001': GOLDEN_HASHES['BILL-001'],
    'BILL-002': GOLDEN_HASHES['BILL-002'],
  });
  assert.notEqual(atHead['BILL-001'], atBase['BILL-001']);
  assert.equal(atHead['BILL-002'], atBase['BILL-002']);

  const { root: hidden } = hiddenRepository(t, { 'billing.md': fixture('english/billing.md') });
  const commit = git(hidden, 'rev-parse', 'HEAD');
  const withOid = await check(hidden, { oid: commit });
  assert.equal(withOid.commit, commit);
  assert.deepEqual(withOid.files, (await check(hidden)).files);
  assert.deepEqual(
    withOid.files.map((file) => file.path),
    ['specs/billing.md'],
  );
});

// Invariant: the preamble covers every repository-controlled string: each string field of the
// envelope lies under a top-level key the preamble names, or under a helper-owned key.
test('the data preamble covers every repository string of the envelope', async (t) => {
  const { root } = repository(t, {
    specs: {
      'billing.md': fixture('english/billing.md'),
      'shipping.md': fixture('invalid/spec-duplicate-id.txt'),
      'exports.md': fixture('invalid/spec-missing-then.txt'),
    },
  });
  const data = await canonical(root);
  const covered = [
    'systemDir',
    'specDir',
    'files',
    'diagnostics',
    'failures',
    'requirements',
    'withheld',
  ];
  const helperOwned = ['preamble', 'operation', 'visibility', 'commit', 'status'];
  const preamble = SPEC_DATA_PREAMBLE.join(' ');
  for (const key of covered) assert.match(preamble, new RegExp(`\\b${key}\\b`));
  const strings = [];
  const walk = (value, top) => {
    if (typeof value === 'string') strings.push(top);
    else if (value && typeof value === 'object') {
      for (const child of Object.values(value)) walk(child, top);
    }
  };
  for (const [key, value] of Object.entries(data)) walk(value, key);
  assert.ok(strings.length > 0);
  for (const top of strings) assert.ok([...covered, ...helperOwned].includes(top), top);
});

// Invariant: a line indented to an open item's content indent lies inside that item, so a wrapped
// ordered number continues the item verbatim, in an ordered and in a bullet item;
// `english/retention.md` is the verbatim `pnpm exec oxfmt` output, which joins those lines.
test('an indented ordered line continues its list item through the oxfmt round trip', () => {
  const formatted = fixture('english/retention.md');
  assert.deepEqual(parseSpec(formatted).diagnostics, []);
  assert.deepEqual(hashes(fixture('variants/retention-unformatted.txt')), hashes(formatted));
  const record = canonicalRecord(parseSpec(formatted).requirements[0]);
  assert.equal(
    record.text,
    [
      'Archive rules:',
      '1. Postings from 2027. Older invoices follow the same rule.',
      '1. Credit notes are archived with their invoice.',
      '- Archived postings from 2026. Older ones are read-only.',
    ].join('\n\n'),
  );
});

// Invariant: a bullet step continues on an indented unbulleted line even when that line starts
// with a step keyword, so `AND STAYS so` stays part of the THEN step.
test('a wrapped bullet step keeps a keyword-led continuation line', () => {
  const record = canonicalRecord(parseSpec(fixture('english/retention.md')).requirements[0]);
  assert.deepEqual(record.scenarios[0].then, [
    'its status becomes ARCHIVED AND STAYS so for the retention period',
  ]);
  const unindented = parseSpec(
    '# R\n\n## R-001: R\n\n### Scenario: S\n\n- WHEN a\n- THEN b is CREATED\nAND c follows\n',
  );
  assert.deepEqual(canonicalRecord(unindented.requirements[0]).scenarios[0].then, [
    'b is CREATED',
    'c follows',
  ]);
});

// Invariant: only the delimiter row reduces its cells, and a list item ends a table, so a body
// cell `-` differs from `--` and a list directly after a table hashes like one after a blank line.
test('only the delimiter row is reduced and a list item ends a table', () => {
  const spec = (table, gap) =>
    `# T\n\n## T-001: Table\n\n| A | B |\n| --- | :-- |\n${table}\n${gap}- after\n\n### Scenario: S\n\nWHEN a\nTHEN b\n`;
  const one = hashes(spec('| x | - |', ''))['T-001'];
  assert.notEqual(hashes(spec('| x | -- |', ''))['T-001'], one);
  assert.equal(hashes(spec('| x | - |', '\n'))['T-001'], one);
  assert.equal(
    hashes(spec('| x | - |', '').replace('| --- | :-- |', '|-------|:----|'))['T-001'],
    one,
  );
  const record = canonicalRecord(parseSpec(spec('| x | - |', '')).requirements[0]);
  assert.equal(record.text, 'A|B\n---|:--\nx|-\n\n- after');
});

// Invariant: a tab in leading whitespace advances to the next multiple of 4, so a tab-indented
// continuation stays inside its list item (keeping `2027.`) and inside its bullet step, with the
// same hash as the space-indented form.
test('a tab-indented continuation stays in its list item and its bullet step', () => {
  const spec = (indent) =>
    `# T\n\n## TAB-001: Tabs\n\n1. Postings from\n${indent}2027. Older invoices follow the same rule.\n\n### Scenario: S\n\n- WHEN a\n- THEN its status becomes ARCHIVED\n${indent}AND STAYS so\n`;
  const tabbed = canonicalRecord(parseSpec(spec('\t')).requirements[0]);
  assert.equal(tabbed.text, '1. Postings from 2027. Older invoices follow the same rule.');
  assert.deepEqual(tabbed.scenarios[0].then, ['its status becomes ARCHIVED AND STAYS so']);
  assert.deepEqual(hashes(spec('\t')), hashes(spec('   ')));
});

// Invariant: a `Tests:` evidence paragraph ends at the next blank line, so a formatter-wrapped
// reference list stays out of the scenario and the requirement hash.
test('a wrapped Tests paragraph is evidence, not stray scenario text', () => {
  const head = '# T\n\n## T-001: R\n\n### Scenario: S\n\nWHEN a happens\nTHEN b follows\n';
  const single = parseSpec(`${head}Tests: test/a.mjs, test/b.mjs\n`);
  const wrapped = parseSpec(`${head}Tests: test/a.mjs,\ntest/b.mjs\n`);
  assert.deepEqual(wrapped.diagnostics, []);
  assert.deepEqual(wrapped.requirements[0].scenarios, single.requirements[0].scenarios);
});
