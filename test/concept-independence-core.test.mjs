// The comparison behind the independence check of a concept run: which shared files, requirements and
// capabilities make two packages affect each other, and what cannot be judged and is therefore unclear.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  MAX_INDEPENDENCE_REASON,
  compareIndependence,
} from '../src/scripts/concept-independence-core.mjs';
import { specIndex } from '../src/scripts/requirement-deltas-parse-core.mjs';

const TRACKED = [
  'Makefile',
  'README.md',
  'docs/index.md',
  'docs/guide/start.md',
  'src/api/client.mjs',
  'src/api/server.mjs',
  'src/scripts/autopilot.mjs',
  'src/scripts/autopilot-core.mjs',
  'test/client.test.mjs',
];
const HASH = 'a'.repeat(64);
const SPECS = specIndex({
  requirements: [
    { id: 'BILL-001', path: 'docs/specs/billing.md', hash: HASH, name: 'Numbers' },
    { id: 'BILL-002', path: 'docs/specs/billing.md', hash: HASH, name: 'Dates' },
    { id: 'MAIL-001', path: 'docs/specs/mail.md', hash: HASH, name: 'Sender' },
  ],
  files: [],
});

const tableOf = (files, { heading = '## Affected files', head = '| File | Change |' } = {}) => [
  heading,
  '',
  head,
  '| --- | --- |',
  ...files.map((file) => `| \`${file}\` | Change it. |`),
  '',
];
const block = (id) => [
  '```markdown',
  `## ${id}: Invoice numbers`,
  '',
  'Invoice numbers are sequential.',
  '',
  '### Scenario: Issue an invoice',
  '',
  '- WHEN an invoice is issued',
  '- THEN its number is sequential',
  '```',
  '',
];
const DELTAS = {
  modify: (id) => [`### modify ${id}`, '', `Base: ${HASH}`, '', ...block(id)],
  remove: (id) => [`### remove ${id}`, '', `Base: ${HASH}`, ''],
  add: (id, capability) => [`### add ${id}`, '', `Capability: ${capability}`, '', ...block(id)],
};
const plan = (...sections) => ['# Plan', '', ...sections.flat(), ''].join('\n');
const deltas = (...records) => ['## Requirement deltas', '', ...records.flat()];

const side = (number, text, extra = {}) => ({
  number,
  text,
  planPath: `docs/plan/2026-12-28-package-${number}.md`,
  tracked: TRACKED,
  specs: SPECS,
  changedPaths: undefined,
  ...extra,
});
// Both orders must agree, since a pair is stored once.
function compare(left, right, options) {
  const found = compareIndependence(left, right, options);
  const turned = compareIndependence(right, left, options);
  assert.deepEqual([turned.result, turned.source], [found.result, found.source]);
  if (found.reason !== null) assert.ok(found.reason.length <= MAX_INDEPENDENCE_REASON);
  return found;
}
const files = (left, right, options) =>
  compare(side(1, plan(tableOf(left))), side(2, plan(tableOf(right))), options);

test('a shared path in any form a plan may use is affected', () => {
  for (const [label, left, right, shared] of [
    ['the same file', ['src/api/client.mjs'], ['src/api/client.mjs'], 'src/api/client.mjs'],
    ['a new file both add', ['src/new.mjs'], ['src/new.mjs'], 'src/new.mjs'],
    ['a line number', ['src/api/client.mjs:12'], ['src/api/client.mjs'], 'src/api/client.mjs'],
    ['a directory above it', ['src/api/'], ['src/api/client.mjs'], 'src/api/client.mjs'],
    ['a directory above a new file', ['src/api/'], ['src/api/new.mjs'], 'src/api/new.mjs'],
    ['a directory without a slash', ['src/api'], ['src/api/client.mjs'], 'src/api/client.mjs'],
    ['nested directories', ['src/'], ['src/api/'], 'src/api/client.mjs'],
    ['two new directories', ['lib/new/'], ['lib/new/'], 'lib/new/'],
    ['a pattern', ['src/api/*.mjs'], ['src/api/client.mjs'], 'src/api/client.mjs'],
    ['a pattern and a new file', ['src/api/*.mjs'], ['src/api/new.mjs'], 'src/api/new.mjs'],
    ['two patterns with a common file', ['src/**/*.mjs'], ['src/api/c*.mjs'], 'src/api/client.mjs'],
    ['two patterns for new files', ['src/new-*.mjs'], ['src/new-a*.mjs'], 'src/new-*.mjs'],
    ['a pattern in a new directory', ['src/lib/'], ['src/lib/*.mjs'], 'src/lib/'],
    ['a short name', ['src/scripts/autopilot.mjs'], ['autopilot.mjs'], 'src/scripts/autopilot.mjs'],
    ['a short path', ['api/client.mjs'], ['src/api/client.mjs'], 'src/api/client.mjs'],
    ['a tracked name without extension', ['Makefile'], ['Makefile'], 'Makefile'],
    [
      'one shared entry among others',
      ['README.md', 'docs/index.md'],
      ['test/client.test.mjs', 'docs/index.md'],
      'docs/index.md',
    ],
  ]) {
    const found = files(left, right);
    assert.deepEqual(
      [found.result, found.source],
      ['affected', 'files'],
      `${label}: ${found.reason}`,
    );
    assert.ok(found.shared.paths.includes(shared), `${label}: ${found.shared.paths}`);
  }
});

test('separate files, directories and patterns leave the pair open', () => {
  for (const [label, left, right] of [
    ['files', ['src/api/client.mjs'], ['src/api/server.mjs']],
    ['a directory beside a file', ['src/api/'], ['src/scripts/autopilot.mjs']],
    ['a directory with a common beginning', ['src/api/'], ['src/api-next/new.mjs']],
    ['patterns below different directories', ['src/api/*.mjs'], ['src/scripts/*.mjs']],
    ['a pattern beside a file', ['docs/**/*.md'], ['README.md']],
    ['a longer name with the same ending', ['src/scripts/autopilot-core.mjs'], ['autopilot.mjs']],
  ]) {
    assert.deepEqual(
      files(left, right),
      { result: 'open', source: null, reason: null, shared: null },
      label,
    );
  }
});

test('German and English plans are compared with each other', () => {
  const german = plan(
    tableOf(['src/api/client.mjs'], {
      heading: '## Betroffene Dateien',
      head: '| Datei | Änderung |',
    }),
  );
  const english = (file) => side(2, plan(tableOf([file])));
  assert.equal(compare(side(1, german), english('src/api/client.mjs')).result, 'affected');
  assert.equal(compare(side(1, german), english('src/api/server.mjs')).result, 'open');
});

test('what cannot be read as an affected file is unclear', () => {
  const good = side(2, plan(tableOf(['README.md'])));
  for (const [label, left, named] of [
    ['no plan', side(1, null), 'package 1'],
    ['no commit', side(1, plan(tableOf(['docs/index.md'])), { tracked: null }), 'package 1'],
    ['no table', side(1, plan(['Only `docs/index.md` here.'])), 'package 1'],
    ['an empty table', side(1, plan(tableOf([]))), 'package 1'],
    ['an untracked bare name', side(1, plan(tableOf(['Dockerfile']))), 'Dockerfile'],
    ['a path outside', side(1, plan(tableOf(['../other/a.md']))), '../other/a.md'],
    [
      'changed files that cannot be read',
      side(1, plan(tableOf(['docs/index.md'])), { changedPaths: null }),
      'package 1',
    ],
  ]) {
    const found = compare(left, good);
    assert.deepEqual([found.result, found.source, found.shared], ['unclear', 'files', null], label);
    assert.ok(found.reason.includes(named), `${label}: ${found.reason}`);
  }
  assert.equal(files(['*-new.mjs'], ['src/*.mjs']).result, 'unclear', 'patterns that may meet');
});

// Invariant: something shared is worth more than something unreadable.
test('a shared file wins over an unreadable entry', () => {
  assert.equal(files(['Dockerfile', 'README.md'], ['README.md']).result, 'affected');
});

test('the files a finished implementation changed count beside its plan', () => {
  const finished = (...changedPaths) =>
    side(1, plan(tableOf(['src/api/client.mjs'])), { changedPaths });
  const other = side(2, plan(tableOf(['src/api/server.mjs', 'docs/guide/'])));
  for (const file of ['src/api/server.mjs', 'docs/guide/start.md', 'docs/guide/new.md']) {
    const found = compare(finished('src/api/client.mjs', file), other);
    assert.equal(found.result, 'affected', file);
    assert.deepEqual(found.shared.paths, [file]);
  }
  assert.equal(compare(finished('src/api/client.mjs'), other).result, 'open');
  // A rename counts with both names, as `git diff --no-renames` lists them.
  assert.equal(compare(finished('src/old.mjs', 'src/api/server.mjs'), other).result, 'affected');
});

// Invariant: the plans themselves, their archived copies and the order file never make packages meet.
test('plans and the order file never count', () => {
  const [left, right] = [1, 2].map((number) =>
    side(number, plan(tableOf([`src/new-${number}.mjs`, 'docs/plan/'])), {
      tracked: [...TRACKED, 'docs/plan/2026-12-28-package-1.md'],
    }),
  );
  assert.equal(compare(left, right).result, 'affected', 'the directory itself is shared');
  const order = 'docs/plan/archive/concept.order.json';
  const changed = (number) =>
    side(number, plan(tableOf([`src/new-${number}.mjs`])), {
      changedPaths: [
        ...[1, 2].map((item) => `docs/plan/2026-12-28-package-${item}.md`),
        ...[1, 2].map((item) => `docs/plan/archive/2026-12-28-package-${item}.md`),
        order,
      ],
    });
  assert.equal(compare(changed(1), changed(2), { ignored: [order] }).result, 'open');
  assert.deepEqual(compare(changed(1), changed(2)).shared.paths, [order]);
});

// Invariant: only the plans themselves and the order file are left out, not other Markdown beside them.
test('a directory or a pattern covers other Markdown of the plan directory', () => {
  const index = 'docs/plan/index.md';
  const tracked = [...TRACKED, index];
  for (const entry of ['docs/', 'docs/plan/', 'docs/**', 'docs/plan/*.md']) {
    const wide = side(1, plan(tableOf([entry])), { tracked });
    const planned = compare(wide, side(2, plan(tableOf([index])), { tracked }));
    assert.deepEqual([planned.result, planned.shared?.paths], ['affected', [index]], entry);
    const other = side(2, plan(tableOf(['src/new.mjs'])), { tracked, changedPaths: [index] });
    assert.equal(compare(wide, other).result, 'affected', `${entry} against a changed file`);
    const own = { tracked, changedPaths: ['docs/plan/2026-12-28-package-2.md'] };
    const alone = compare(wide, side(2, plan(tableOf(['src/new.mjs'])), own));
    assert.equal(alone.result, 'open', `${entry} against the other plan`);
  }
});

test('paths are compared as the repository compares them', () => {
  const pair = [['Src/API/Client.mjs'], ['src/api/client.mjs']];
  assert.equal(files(...pair, { folding: { ignoreCase: true } }).result, 'affected');
});

test('a shared requirement or capability is affected without a shared file', () => {
  const pair = (left, right) =>
    compare(
      side(1, plan(tableOf(['src/api/client.mjs']), deltas(...left))),
      side(2, plan(tableOf(['src/api/server.mjs']), deltas(...right))),
    );
  const { modify, remove, add } = DELTAS;
  const same = pair([modify('BILL-001')], [remove('BILL-001')]);
  assert.deepEqual([same.result, same.source], ['affected', 'requirements']);
  assert.deepEqual(same.shared.requirementIds, ['BILL-001']);
  assert.ok(same.reason.includes('BILL-001'), same.reason);
  for (const [label, left, right] of [
    ['two requirements', [modify('BILL-001')], [remove('BILL-002')]],
    ['a new one beside a known one', [add('BILL-003', 'billing')], [modify('BILL-001')]],
    ['two new ones', [add('BILL-003', 'billing')], [add('BILL-004', 'billing')]],
  ]) {
    const found = pair(left, right);
    assert.deepEqual(
      [found.result, found.source, found.shared?.capabilities],
      ['affected', 'requirements', ['billing']],
      label,
    );
  }
  assert.equal(pair([modify('BILL-001')], [modify('MAIL-001')]).result, 'open');
});

test('requirement changes that cannot be judged are unclear', () => {
  const other = side(2, plan(tableOf(['README.md']), deltas(DELTAS.modify('MAIL-001'))));
  const own = (records, extra) =>
    side(1, plan(tableOf(['docs/index.md']), deltas(...records)), extra);
  const unknown = compare(own([DELTAS.modify('GONE-001')]), other);
  assert.deepEqual([unknown.result, unknown.source], ['unclear', 'requirements']);
  assert.ok(unknown.reason.includes('GONE-001'), unknown.reason);
  assert.equal(compare(own([DELTAS.modify('BILL-001')], { specs: null }), other).result, 'unclear');
  assert.equal(compare(own([['### modify BILL-001', '']]), other).result, 'unclear');
  // The other plan changes no requirement, but this one still cannot be judged.
  const plain = side(2, plan(tableOf(['README.md'])));
  assert.equal(compare(own([DELTAS.modify('GONE-001')]), plain).result, 'unclear');
});

test('a reason stays within its limit and counts what it leaves out', () => {
  const many = Array.from({ length: 60 }, (_, index) => `src/some/directory/file-${index}.mjs`);
  const { reason, shared } = files(many, many);
  assert.ok(reason.length <= MAX_INDEPENDENCE_REASON);
  assert.match(reason, / and \d+ more\.$/);
  assert.equal(shared.paths.length, 20);
});
