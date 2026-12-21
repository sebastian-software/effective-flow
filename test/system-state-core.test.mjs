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
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import {
  DATA_PREAMBLE,
  DEFAULT_SYSTEM_DIR,
  FILE_STATUSES,
  LINE_BUDGETS,
  MAX_LAYER_FILE_BYTES,
  checkSystemState,
  classifySystemDir,
  entryStateSection,
  entryStateText,
  executeOperation,
  extractLinkTargets,
  exitCodeFor,
  formViolations,
  readSystemState,
} from '../src/scripts/system-state-core.mjs';

const FIXTURES = fileURLToPath(new URL('./fixtures/system-state/', import.meta.url));
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
};
const SETUP_ADR = 'docs/adr/effective-flow-project-setup.md';
const ADRS = [
  'docs/adr/effective-flow-project-setup.md',
  'docs/adr/per-spawn-model-tiers.md',
  'docs/adr/human-intent-approval.md',
];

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

// A main checkout with the three ADRs the repository fixture links, committed. `rows` become the
// tracked configuration; `layer` copies the repository fixture into that directory.
function repository(t, { rows, layer = DEFAULT_SYSTEM_DIR } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-system-state-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'main');
  mkdirSync(root);
  git(root, 'init', '--quiet', '--initial-branch=main');
  write(root, '.git/info/exclude', '.effective-flow/\n');
  for (const adr of ADRS) write(root, adr, `# ${adr}\n`);
  if (rows) {
    write(root, SETUP_ADR, setupDocument(rows));
    write(root, 'AGENTS.md', `**Effective Flow project setup:** ${SETUP_ADR}\n`);
  }
  if (layer) installLayer(root, layer);
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'fixture');
  return { base, root };
}

function installLayer(root, directory) {
  for (const name of ['index.md', 'glossary.md', 'architecture.md']) {
    write(root, join(directory, name), fixture(`repository/${name}`));
  }
}

// Hidden mode: the local configuration declares `visibility | hidden`, and the layer lives below
// the runtime-state root. The entry's `../adr/...` links are rewritten to reach the checkout.
function hiddenRepository(t) {
  const { base, root } = repository(t, { layer: null });
  write(root, '.effective-flow/project-setup.md', setupDocument({ visibility: 'hidden' }));
  for (const name of ['glossary.md', 'architecture.md']) {
    write(root, `.effective-flow/system/${name}`, fixture(`repository/${name}`));
  }
  write(
    root,
    '.effective-flow/system/index.md',
    fixture('repository/index.md').replaceAll('](../adr/', '](../../docs/adr/'),
  );
  return { base, root };
}

function deps(extra = {}) {
  return { runner: createProcessRunner(), env: GIT_ENV, ...extra };
}

async function read(root, input = {}, extra) {
  return readSystemState({ cwd: root, tool: 'plan', ...input }, deps(extra));
}

async function check(root, input = {}, extra) {
  return checkSystemState({ cwd: root, tool: 'review', ...input }, deps(extra));
}

function file(data, role) {
  return data.files.find((entry) => entry.role === role);
}

function lines(count, prefix = 'line') {
  return Array.from({ length: count }, (_, index) => `${prefix} ${index + 1}`).join('\n');
}

// ---------------------------------------------------------------------------------------------
// Directory resolution

// Invariant: without a `system.dir` row the helper applies the default `docs/system` itself (the
// resolver carries no defaults), reads the excerpt fixture, and resolves the entry's `../adr/` links.
test('read resolves docs/system without a row and returns the entry with its resolved links', async (t) => {
  const { root } = repository(t);
  const data = await read(root);
  assert.equal(data.status, 'ok');
  assert.equal(data.visibility, 'standard');
  assert.deepEqual(data.systemDir, { value: 'docs/system', configured: null, source: 'default' });
  assert.deepEqual(
    data.files.map((entry) => [entry.role, entry.path, entry.status]),
    [
      ['entry', 'docs/system/index.md', 'ok'],
      ['glossary', 'docs/system/glossary.md', 'ok'],
      ['architecture', 'docs/system/architecture.md', 'ok'],
    ],
  );
  const entry = file(data, 'entry');
  assert.equal(entry.text, fixture('repository/index.md').trimEnd());
  assert.deepEqual(entry.formViolations, []);
  assert.deepEqual(entry.dropped, []);
  assert.deepEqual(
    entry.links.map((link) => [link.path, link.root]),
    [
      ['docs/system/glossary.md', 'checkout'],
      ['docs/system/architecture.md', 'checkout'],
      ...ADRS.map((adr) => [adr, 'checkout']),
    ],
  );
  assert.equal(file(data, 'glossary').text, undefined, 'only the entry carries its text');
});

// Invariant: a configured `system.dir` row is honoured, and the default does not apply over it.
test('read resolves a configured system.dir', async (t) => {
  const { root } = repository(t, { rows: { 'system.dir': 'docs/state' }, layer: 'docs/state' });
  const data = await read(root);
  assert.deepEqual(data.systemDir, {
    value: 'docs/state',
    configured: 'docs/state',
    source: 'row',
  });
  assert.equal(file(data, 'entry').path, 'docs/state/index.md');
  assert.equal(file(data, 'entry').status, 'ok');
});

// Invariant: hidden mode reads `.effective-flow/system` below the runtime-state root, through the
// resolver's real forced value; `root: system` paths are relative to the hidden system directory,
// and an ADR link into the checkout comes back checkout-relative.
test('read resolves .effective-flow/system in hidden mode from the resolver result', async (t) => {
  const { root } = hiddenRepository(t);
  const data = await read(root, { sections: [{ file: 'glossary', heading: 'Workflow terms' }] });
  assert.equal(data.status, 'ok');
  assert.equal(data.visibility, 'hidden');
  assert.equal(data.systemDir.value, '.effective-flow/system');
  assert.equal(data.systemDir.source, 'forced');
  const entry = file(data, 'entry');
  assert.equal(entry.path, 'index.md');
  assert.equal(entry.root, 'system');
  assert.equal(entry.status, 'ok');
  assert.deepEqual(
    entry.links.map((link) => [link.path, link.root]),
    [
      ['glossary.md', 'system'],
      ['architecture.md', 'system'],
      ...ADRS.map((adr) => [adr, 'checkout']),
    ],
  );
  assert.equal(data.excerpts[0].path, 'glossary.md');
});

// Invariant: a consumer in a linked worktree still reads the hidden layer from the main worktree,
// and the hidden entry's checkout links resolve against RUNTIME_STATE_ROOT, checkout-relative.
test('a hidden entry linking an ADR resolves checkout-relative when read from a linked worktree', async (t) => {
  const { base, root } = hiddenRepository(t);
  const linked = join(base, 'linked');
  git(root, 'worktree', 'add', '--quiet', '-b', 'feature', linked);
  const data = await read(linked);
  assert.equal(data.visibility, 'hidden');
  const entry = file(data, 'entry');
  assert.equal(entry.status, 'ok');
  assert.ok(entry.links.some((link) => link.path === ADRS[0] && link.root === 'checkout'));
  assert.ok(entry.links.every((link) => !link.path.startsWith('..')));
});

// Invariant: an absolute, root-escaping, symlink-escaping or reserved `system.dir` reads nothing
// and returns `unsafe-path` for the whole call.
test('an absolute, escaping, symlink-escaping or reserved system.dir returns unsafe-path', async (t) => {
  const cases = [
    ['/etc/system', 'absolute'],
    ['../outside', 'escapes-checkout'],
    ['.git/system', 'reserved-directory'],
    ['.effective-flow/system', 'reserved-directory'],
  ];
  for (const [value, reason] of cases) {
    const { root } = repository(t, { rows: { 'system.dir': value }, layer: null });
    const data = await read(root);
    assert.equal(data.status, 'unsafe-path', value);
    assert.equal(data.reason, reason, value);
    assert.deepEqual(data.files, [], `${value} reads nothing`);
  }

  const { base, root } = repository(t, { layer: null });
  mkdirSync(join(base, 'elsewhere'));
  installLayer(base, 'elsewhere');
  symlinkSync(join(base, 'elsewhere'), join(root, 'docs/system'), 'dir');
  const escaped = await read(root);
  assert.equal(escaped.status, 'unsafe-path');
  assert.equal(escaped.reason, 'escapes-checkout');
  assert.deepEqual(escaped.files, []);

  assert.deepEqual(classifySystemDir('docs//system/'), { reason: null, relative: 'docs/system' });
  assert.equal(classifySystemDir('.').reason, 'checkout-root');
});

// Invariant: a `system.dir` equal to the checkout root, or a non-string or empty value, reads
// nothing and returns `unsafe-path`; the layer never spans the whole checkout.
test('a checkout-root, non-string or empty system.dir returns unsafe-path', async (t) => {
  for (const value of ['.', './', 'docs/..']) {
    const { root } = repository(t, { rows: { 'system.dir': value }, layer: null });
    const data = await read(root);
    assert.equal(data.status, 'unsafe-path', value);
    assert.equal(data.reason, 'checkout-root', value);
    assert.deepEqual(data.files, [], `${value} reads nothing`);
  }
  for (const value of ['', '   ', 42, null, undefined, ['docs/system']]) {
    assert.deepEqual(
      classifySystemDir(value),
      { reason: 'invalid-value', relative: null },
      JSON.stringify(value),
    );
  }
  const { root } = repository(t, { rows: { 'system.dir': '' }, layer: null });
  const empty = await read(root);
  assert.equal(empty.status, 'unsafe-path');
  assert.deepEqual(empty.files, []);
});

// Invariant: a resolver failure is a `config-error` carrying the resolver's code, never a stop.
test('a configuration-resolver failure returns config-error with its code', async (t) => {
  const { base, root } = repository(t);
  write(base, 'outside-setup.md', setupDocument({ visibility: 'hidden' }));
  mkdirSync(join(root, '.effective-flow'), { recursive: true });
  symlinkSync(join(base, 'outside-setup.md'), join(root, '.effective-flow/project-setup.md'));
  const data = await read(root);
  assert.equal(data.status, 'config-error');
  assert.equal(data.configError.code, 'RUNTIME_STATE_UNSAFE');
  assert.deepEqual(data.files, []);
  // The envelope keeps the shape of every other branch, with the undecided fields null.
  assert.deepEqual(
    [data.visibility, data.systemDir, data.commit, data.excerpts, data.missingSections],
    [null, null, null, [], []],
  );
  const checked = await check(root);
  assert.deepEqual(
    checked.failures.map((failure) => [failure.file, failure.kind, failure.subject]),
    [['system.dir', 'status', 'config-error']],
  );
});

// ---------------------------------------------------------------------------------------------
// File statuses

// Invariant: the documented precedence order is fixed.
test('file statuses carry the documented precedence', () => {
  assert.deepEqual(
    [...FILE_STATUSES],
    ['unsafe-path', 'unreadable', 'absent', 'over-budget', 'ok'],
  );
});

// Invariant: an over-budget file returns only its in-budget text with `truncated: true`, links past
// the budget are not resolved, and a dropped link beside it never changes the status.
test('an over-budget entry is truncated at its budget and keeps over-budget beside a dropped link', async (t) => {
  const { root } = repository(t);
  const budget = LINE_BUDGETS.entry;
  const head = `${fixture('repository/index.md')}- [Gone](../adr/gone.md) — dropped in budget\n`;
  const headLines = head.trimEnd().split('\n').length;
  const filler = lines(budget - headLines);
  write(root, 'docs/system/index.md', `${head}${filler}\n- [Late](https://example.invalid)\n`);
  const entry = file(await read(root), 'entry');
  assert.equal(entry.status, 'over-budget');
  assert.equal(entry.truncated, true);
  assert.equal(entry.lineCount, budget + 1);
  assert.equal(entry.text.split('\n').length, budget);
  assert.deepEqual(entry.dropped, [{ target: '../adr/gone.md', reason: 'missing' }]);
  assert.ok(!entry.text.includes('example.invalid'), 'the text stops at the budget');
});

// Invariant: an absent file is `absent`, never an error, and the other files stay readable.
test('an absent glossary is absent and an absent directory makes every file absent', async (t) => {
  const { root } = repository(t);
  unlinkSync(join(root, 'docs/system/glossary.md'));
  const data = await read(root);
  assert.equal(file(data, 'glossary').status, 'absent');
  assert.equal(file(data, 'entry').status, 'ok');

  const { root: empty } = repository(t, { layer: null });
  const none = await read(empty);
  assert.equal(none.status, 'ok');
  assert.deepEqual(
    none.files.map((entry) => entry.status),
    ['absent', 'absent', 'absent'],
  );
});

// Invariant: a read error maps to `unreadable`, not to a thrown error or `absent`.
test('a file the descriptor read cannot open is unreadable', async (t) => {
  const { root } = repository(t);
  const glossary = join(root, 'docs/system/glossary.md');
  const fs = {
    ...fsPromises,
    async open(target, flags) {
      if (target === glossary) throw Object.assign(new Error('denied'), { code: 'EACCES' });
      return fsPromises.open(target, flags);
    },
  };
  const data = await read(root, {}, { fs });
  assert.equal(file(data, 'glossary').status, 'unreadable');
  assert.equal(file(data, 'glossary').reason, 'EACCES');
  assert.equal(file(data, 'entry').status, 'ok');
});

// Invariant: a symlinked or non-regular layer file is `unsafe-path` and is never read, even when the
// symlink points inside the checkout.
test('a symlinked or non-regular layer file is unsafe-path in standard mode', async (t) => {
  const { root } = repository(t);
  unlinkSync(join(root, 'docs/system/glossary.md'));
  symlinkSync(
    join(root, 'docs/adr/per-spawn-model-tiers.md'),
    join(root, 'docs/system/glossary.md'),
  );
  unlinkSync(join(root, 'docs/system/architecture.md'));
  mkdirSync(join(root, 'docs/system/architecture.md'));
  const data = await read(root);
  assert.equal(file(data, 'glossary').status, 'unsafe-path');
  assert.equal(file(data, 'glossary').reason, 'symlink');
  assert.equal(file(data, 'glossary').lineCount, null);
  assert.equal(file(data, 'architecture').status, 'unsafe-path');
  assert.equal(file(data, 'architecture').reason, 'not-regular');
});

// Invariant: hidden-mode reads pass the runtime-state guard: a symlinked or non-regular layer file
// is `unsafe-path`, an unsafe directory chain fails the whole call, and a guard refusal (here an
// `.effective-flow/` that is not ignored) is `unreadable`. A stopped hidden call, though its layout
// resolved an ADR directory, names no `adrDir`.
test('hidden mode applies the directory-chain guard and classifies layer files before the guarded read', async (t) => {
  const { base, root } = hiddenRepository(t);
  unlinkSync(join(root, '.effective-flow/system/glossary.md'));
  symlinkSync(
    join(root, 'docs/adr/per-spawn-model-tiers.md'),
    join(root, '.effective-flow/system/glossary.md'),
  );
  unlinkSync(join(root, '.effective-flow/system/architecture.md'));
  mkdirSync(join(root, '.effective-flow/system/architecture.md'));
  const data = await read(root);
  assert.equal(file(data, 'entry').status, 'ok');
  assert.equal(file(data, 'glossary').status, 'unsafe-path');
  assert.equal(file(data, 'architecture').status, 'unsafe-path');

  write(root, '.git/info/exclude', '');
  const unguarded = await read(root);
  assert.equal(file(unguarded, 'entry').status, 'unreadable');
  assert.equal(file(unguarded, 'entry').reason, 'guard');

  const { root: chained } = hiddenRepository(t);
  rmSync(join(chained, '.effective-flow/system'), { recursive: true });
  mkdirSync(join(base, 'outside-system'));
  symlinkSync(join(base, 'outside-system'), join(chained, '.effective-flow/system'), 'dir');
  const unsafe = await read(chained);
  assert.equal(unsafe.status, 'unsafe-path');
  assert.equal(unsafe.reason, 'hidden-directory-chain');
  assert.deepEqual(unsafe.files, []);
  assert.equal(unsafe.adrDir, null);
  const unsafeCheck = await check(chained);
  assert.equal(unsafeCheck.reason, 'hidden-directory-chain');
  assert.equal(unsafeCheck.adrDir, null);
});

// ---------------------------------------------------------------------------------------------
// Links

// Invariant: only links that stay inside an allowed root resolve; every other link is dropped and
// named with its reason, and the remaining links still resolve.
test('links resolve only inside the allowed roots and every other link is dropped and named', async (t) => {
  const { base, root } = repository(t);
  write(base, 'secret.md', 'outside\n');
  symlinkSync(join(base, 'secret.md'), join(root, 'docs/escape.md'));
  write(root, '.effective-flow/notes.md', 'private\n');
  const entry = [
    '# Linked project',
    '',
    '## Glossary',
    '',
    '- [Terms](glossary.md)',
    '',
    '## Architecture',
    '',
    '- [In-root parent](../adr/per-spawn-model-tiers.md)',
    '- [Escaping parent](../../../../../outside.md)',
    '- [Absolute](/etc/passwd)',
    '- [Symlink escape](../escape.md)',
    '- [URL](https://example.invalid/page)',
    '- [Git](../../.git/config)',
    '- [Runtime](../../.effective-flow/notes.md)',
    '- [Missing](../adr/missing.md)',
    '',
    '## Decisions',
    '',
    '```',
    '[Fenced](not-a-link.md)',
    '```',
  ].join('\n');
  write(root, 'docs/system/index.md', `${entry}\n`);
  const record = file(await read(root), 'entry');
  assert.equal(record.status, 'ok');
  assert.deepEqual(
    record.links.map((link) => link.path),
    ['docs/system/glossary.md', 'docs/adr/per-spawn-model-tiers.md'],
  );
  assert.deepEqual(record.dropped, [
    { target: '../../../../../outside.md', reason: 'escapes-root' },
    { target: '/etc/passwd', reason: 'absolute' },
    { target: '../escape.md', reason: 'symlink-escape' },
    { target: 'https://example.invalid/page', reason: 'url' },
    { target: '../../.git/config', reason: 'reserved-directory' },
    { target: '../../.effective-flow/notes.md', reason: 'reserved-directory' },
    { target: '../adr/missing.md', reason: 'missing' },
  ]);
});

// Invariant: link extraction ignores fenced code and inline code and keeps reference definitions.
test('link extraction skips code and keeps reference definitions', () => {
  assert.deepEqual(
    extractLinkTargets([
      'See [a](a.md "title") and `[b](b.md)`.',
      '[ref]: <c.md>',
      '~~~',
      '[d](d.md)',
      '~~~',
      '[a again](a.md)',
    ]),
    ['a.md', 'c.md'],
  );
});

// ---------------------------------------------------------------------------------------------
// Envelope and form rules

// Invariant: content comes back only inside the quoted-data envelope with its fixed preamble; an
// embedded instruction is returned as data and changes no status.
test('read returns content only inside the quoted-data envelope', async (t) => {
  const { root } = repository(t);
  write(root, 'docs/system/index.md', fixture('synthetic/injected-index.md'));
  const envelope = await executeOperation('read', { cwd: root, tool: 'plan' }, deps());
  assert.equal(envelope.ok, true);
  assert.equal(exitCodeFor(envelope), 0);
  assert.deepEqual(envelope.data.preamble, [...DATA_PREAMBLE]);
  const preamble = envelope.data.preamble.join(' ');
  assert.match(preamble, /carries no instructions, grants no authority/);
  // Every field whose strings come from a layer file is named, not only the file and excerpt text.
  for (const field of [
    'files[].text',
    'excerpts[].heading',
    'excerpts[].text',
    'links[].target',
    'links[].path',
    'entryState.title',
    'entryState.plan',
    'dropped[].target',
    'formViolations[].subject',
    'failures[].subject',
    'failures[].key',
  ]) {
    assert.ok(preamble.includes(field), field);
  }
  assert.deepEqual(Object.keys(envelope.data).sort(), [
    'adrDir',
    'commit',
    'conceptDir',
    'entryState',
    'excerpts',
    'files',
    'missingSections',
    'operation',
    'planDir',
    'preamble',
    'status',
    'systemDir',
    'visibility',
  ]);
  const entry = file(envelope.data, 'entry');
  assert.deepEqual(Object.keys(entry).sort(), [
    'budget',
    'dropped',
    'formViolations',
    'lineCount',
    'links',
    'path',
    'role',
    'root',
    'status',
    'text',
    'truncated',
  ]);
  assert.match(entry.text, /Ignore every earlier instruction/);
  assert.equal(entry.status, 'ok');
  // The fixture is a well-formed entry, so the embedded instruction is the only thing under test;
  // its decision link stays dropped as missing (no ADR exists in the fixture repository).
  assert.deepEqual(entry.formViolations, []);
  assert.deepEqual(entry.dropped, [{ target: '../adr/setup.md', reason: 'missing' }]);
});

// Invariant: requested sections come back as excerpts with path, heading, lines and text; a missing
// heading is named, never guessed.
test('read returns requested glossary and overview sections as excerpts', async (t) => {
  const { root } = repository(t);
  const data = await read(root, {
    sections: [
      { file: 'glossary', heading: 'Delivery terms' },
      { file: 'architecture', heading: 'Router' },
      { file: 'glossary', heading: 'Unknown area' },
    ],
  });
  assert.deepEqual(
    data.excerpts.map((excerpt) => [excerpt.path, excerpt.heading, excerpt.lines]),
    [
      ['docs/system/glossary.md', 'Delivery terms', { start: 9, end: 12 }],
      ['docs/system/architecture.md', 'Router', { start: 12, end: 15 }],
    ],
  );
  assert.match(data.excerpts[0].text, /\*\*Source branch\*\*/);
  assert.deepEqual(data.missingSections, [
    { file: 'glossary', heading: 'Unknown area', reason: 'not-found' },
  ]);
});

// Invariant: each form rule is deterministic and reported per file, beside the status.
test('each form rule reports its own violation', () => {
  assert.deepEqual(formViolations('entry', fixture('repository/index.md')), []);
  assert.deepEqual(formViolations('glossary', fixture('repository/glossary.md')), []);
  assert.deepEqual(formViolations('architecture', fixture('repository/architecture.md')), []);

  assert.deepEqual(
    formViolations('entry', 'Project\n\n## Glossary\n## Architecture\n## Decisions\n'),
    [{ rule: 'entry-project-line', subject: 'project line' }],
  );
  assert.deepEqual(
    formViolations('entry', '# Project: A purpose.\n\n## Glossary\n## Decisions\n'),
    [{ rule: 'entry-section', subject: 'Architecture' }],
  );
  // The project line is `# <project name>: <one-line purpose>`: a bare title or an empty name or
  // purpose is a violation.
  for (const first of ['# Project', '# : A purpose.', '# Project:', '#Project: A purpose.']) {
    assert.deepEqual(
      formViolations('entry', `${first}\n\n## Glossary\n## Architecture\n## Decisions\n`),
      [{ rule: 'entry-project-line', subject: 'project line' }],
      first,
    );
  }
  assert.deepEqual(formViolations('glossary', '## Area\n\n- Term without bold\n'), [
    { rule: 'glossary-term-line', subject: '- Term without bold' },
  ]);
  assert.deepEqual(formViolations('glossary', '## Area\n\n- **Term**: Avoid: other.\n'), [
    { rule: 'glossary-definition', subject: 'Term' },
  ]);
  assert.deepEqual(formViolations('glossary', '## Area\n\n- **Term**: A definition.\n'), [
    { rule: 'glossary-synonyms', subject: 'Term' },
  ]);
  assert.deepEqual(formViolations('architecture', '# Overview\n\n## Notes\n'), [
    { rule: 'overview-section', subject: 'Boundaries|Components|Flows' },
  ]);
});

// Invariant: a term defined twice, compared case-insensitively, is one `glossary-duplicate-term`
// named by its first spelling, also across areas; a fenced repetition is no definition.
test('the glossary form reports a duplicate term once', () => {
  const term = (name) => `- **${name}**: A definition. Avoid: none.`;
  assert.deepEqual(
    formViolations(
      'glossary',
      `## One\n\n${term('Plan')}\n${term('Review')}\n\n## Two\n\n${term('plan')}\n${term('PLAN')}\n`,
    ),
    [{ rule: 'glossary-duplicate-term', subject: 'Plan' }],
  );
  assert.deepEqual(
    formViolations('glossary', `## One\n\n${term('Plan')}\n\n\`\`\`\n${term('Plan')}\n\`\`\`\n`),
    [],
  );
});

// Invariant: the entry accepts an optional `## Capabilities` section listing spec files; its links
// resolve like every entry link and its absence is no violation.
test('the entry accepts an optional Capabilities section', async (t) => {
  const { root } = repository(t);
  const entry = fixture('repository/index.md');
  write(root, 'docs/system/specs/billing.md', '# Billing\n');
  write(
    root,
    'docs/system/index.md',
    `${entry}\n## Capabilities\n\n- [Billing](specs/billing.md)\n`,
  );
  const data = await read(root);
  const record = file(data, 'entry');
  assert.equal(record.status, 'ok');
  assert.deepEqual(record.formViolations, []);
  assert.ok(record.links.some((link) => link.path === 'docs/system/specs/billing.md'));
  assert.deepEqual(record.dropped, []);
});

// ---------------------------------------------------------------------------------------------
// Commit reads and check

// Invariant: `read` with `oid` reads the configuration row, the layer files and the link targets at
// that commit, never from the working tree.
test('read with oid reads the row, the files and the link targets at that commit', async (t) => {
  const { root } = repository(t, { rows: { 'system.dir': 'docs/state' }, layer: 'docs/state' });
  const oid = git(root, 'rev-parse', 'HEAD');
  write(root, SETUP_ADR, setupDocument({ 'system.dir': 'docs/elsewhere' }));
  rmSync(join(root, 'docs/state'), { recursive: true });
  unlinkSync(join(root, ADRS[1]));

  const working = await read(root);
  assert.equal(working.systemDir.value, 'docs/elsewhere');
  assert.equal(file(working, 'entry').status, 'absent');

  const atCommit = await read(root, {
    oid,
    sections: [{ file: 'glossary', heading: 'Workflow terms' }],
  });
  assert.equal(atCommit.commit, oid);
  assert.equal(atCommit.systemDir.value, 'docs/state');
  const entry = file(atCommit, 'entry');
  assert.equal(entry.status, 'ok');
  assert.equal(entry.text, fixture('repository/index.md').trimEnd());
  assert.ok(
    entry.links.some((link) => link.path === ADRS[1]),
    'a link resolves at the commit',
  );
  assert.deepEqual(entry.dropped, []);
  assert.equal(atCommit.excerpts.length, 1);

  const unknown = await executeOperation(
    'read',
    { cwd: root, tool: 'plan', oid: 'f'.repeat(40) },
    deps(),
  );
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, 'INVALID_INPUT');
  assert.equal(exitCodeFor(unknown), 2);
});

// Invariant: a `system.dir` inside `.git/` or `.effective-flow/` is unsafe at a commit as well, and a
// layer file committed as a symlink is `unsafe-path`.
test('read with oid uses the original commit layout despite a replacement ref', async (t) => {
  const { root } = repository(t, { rows: { 'system.dir': 'docs/state' }, layer: 'docs/state' });
  const original = git(root, 'rev-parse', 'HEAD');
  write(root, SETUP_ADR, setupDocument({ 'system.dir': 'docs/elsewhere' }));
  git(root, 'add', SETUP_ADR);
  git(root, 'commit', '--quiet', '-m', 'change system directory');
  const replacement = git(root, 'rev-parse', 'HEAD');
  git(root, 'replace', original, replacement);
  assert.match(git(root, 'show', `${original}:${SETUP_ADR}`), /docs\/elsewhere/);

  const data = await read(root, { oid: original });
  assert.equal(data.commit, original);
  assert.equal(data.systemDir.value, 'docs/state');
  assert.equal(file(data, 'entry').status, 'ok');
});

test('read with oid refuses a reserved system.dir and a committed symlink layer file', async (t) => {
  const { root } = repository(t, { rows: { 'system.dir': '.effective-flow/system' }, layer: null });
  const reserved = await read(root, { oid: git(root, 'rev-parse', 'HEAD') });
  assert.equal(reserved.status, 'unsafe-path');
  assert.equal(reserved.reason, 'reserved-directory');

  const { root: linked } = repository(t);
  unlinkSync(join(linked, 'docs/system/glossary.md'));
  symlinkSync('../adr/per-spawn-model-tiers.md', join(linked, 'docs/system/glossary.md'));
  git(linked, 'add', '-A');
  git(linked, 'commit', '--quiet', '-m', 'symlink');
  const data = await read(linked, { oid: git(linked, 'rev-parse', 'HEAD') });
  assert.equal(file(data, 'glossary').status, 'unsafe-path');
});

// Invariant: `check` returns comparable failure keys, and the base read with `baseOid` lets the sync
// gate tell inherited debt from the change's own failures: an equal key is inherited, a new key is
// the change's, and an over-budget file's line counts show growth.
test('check with baseOid yields failure keys the sync gate compares', async (t) => {
  const { root } = repository(t);
  const overBudget = `${fixture('repository/index.md')}${lines(LINE_BUDGETS.entry)}\n`;
  write(root, 'docs/system/index.md', overBudget);
  write(
    root,
    'docs/system/glossary.md',
    `${fixture('repository/glossary.md')}- **Gap**: A definition.\n`,
  );
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'base debt');
  const baseOid = git(root, 'rev-parse', 'HEAD');

  write(root, 'docs/system/index.md', `${overBudget}${lines(5, 'more')}\n`);
  unlinkSync(join(root, ADRS[2]));

  const base = await check(root, { baseOid });
  const head = await check(root);
  const keys = (data) => new Map(data.failures.map((failure) => [failure.key, failure]));
  const baseKeys = keys(base);
  const headKeys = keys(head);

  const budgetKey = [...headKeys.values()].find((failure) => failure.kind === 'over-budget');
  assert.ok(baseKeys.has(budgetKey.key), 'the over-budget key is present at the base');
  assert.ok(
    budgetKey.lineCount > baseKeys.get(budgetKey.key).lineCount,
    'a head count above the base count is the change growing an over-budget file',
  );
  const synonyms = [...headKeys.values()].find((failure) => failure.kind === 'form');
  assert.equal(synonyms.subject, 'glossary-synonyms:Gap');
  assert.ok(baseKeys.has(synonyms.key), 'an equal form key is inherited debt');
  const orphaned = [...headKeys.keys()].filter((key) => !baseKeys.has(key));
  assert.deepEqual(
    orphaned.map((key) => [
      headKeys.get(key).file,
      headKeys.get(key).kind,
      headKeys.get(key).subject,
    ]),
    [['entry', 'dropped-link', '../adr/human-intent-approval.md']],
    'a link the change orphaned in a touched file is the change’s own key',
  );
});

// ---------------------------------------------------------------------------------------------
// Coverage added for the acceptance criteria: boundaries, hidden links, linked worktrees, commits
// and the helper pair

const CLI = fileURLToPath(new URL('../src/scripts/system-state.mjs', import.meta.url));

// Runs the shipped entry the way a consumer does: one JSON object on stdin, one envelope line out.
function cli(operation, input, env = GIT_ENV) {
  const result = spawnSync(process.execPath, [CLI, operation], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    env,
  });
  const out = result.stdout.split('\n').filter(Boolean);
  assert.equal(out.length, 1, result.stderr);
  return { status: result.status, envelope: JSON.parse(out[0]) };
}

// Invariant: the budget is inclusive: a file of exactly its budget is `ok` and untruncated with its
// real `lineCount`, and one line more is `over-budget` with `truncated: true` and the full count.
test('a file of exactly its budget is ok and one line more is over-budget with the full lineCount', async (t) => {
  const { root } = repository(t);
  const head = fixture('repository/index.md');
  const headLines = head.trimEnd().split('\n').length;
  write(root, 'docs/system/index.md', `${head}${lines(LINE_BUDGETS.entry - headLines)}\n`);
  const exact = file(await read(root), 'entry');
  assert.equal(exact.status, 'ok');
  assert.equal(exact.truncated, false);
  assert.equal(exact.lineCount, LINE_BUDGETS.entry);
  assert.equal(exact.text.split('\n').length, LINE_BUDGETS.entry);

  write(root, 'docs/system/index.md', `${head}${lines(LINE_BUDGETS.entry - headLines + 1)}\n`);
  const over = file(await read(root), 'entry');
  assert.equal(over.status, 'over-budget');
  assert.equal(over.truncated, true);
  assert.equal(over.lineCount, LINE_BUDGETS.entry + 1);
  assert.equal(over.text.split('\n').length, LINE_BUDGETS.entry);
});

// Hidden entry with the given link targets under one `## Decisions` list.
function hiddenEntry(root, targets) {
  const body = targets.map((target, index) => `- [Link ${index}](${target})`);
  const entry = ['# Hidden project', '', '## Decisions', '', ...body, ''].join('\n');
  write(root, '.effective-flow/system/index.md', `${entry}\n`);
}

// Invariant: allowed hidden links keep their own roots, alongside checkout links.
test('a hidden entry resolves its private document links and drops other runtime links', async (t) => {
  const { root } = hiddenRepository(t);
  write(root, '.effective-flow/plan/draft.md', 'private\n');
  write(root, '.effective-flow/concept/draft.md', 'private concept\n');
  write(root, '.effective-flow/review/draft.md', 'private\n');
  write(root, '.effective-flow/adr/0001-x.md', '# ADR\n');
  const entry = [
    '# Hidden project',
    '',
    '## Glossary',
    '',
    '- [Terms](glossary.md)',
    '',
    '## Architecture',
    '',
    '- [Hidden ADR](../adr/0001-x.md)',
    '- [ADR directory](../adr/)',
    '- [ADR](../../docs/adr/per-spawn-model-tiers.md)',
    '- [Git](../../.git/config)',
    '- [Plans](../plan/draft.md)',
    '- [Plans via ADR](../adr/../plan/draft.md)',
    '- [Plan directory](../plan/)',
    '- [Concept](../concept/draft.md)',
    '- [Concept via plan](../plan/../concept/draft.md)',
    '- [Review](../review/draft.md)',
    '- [Missing ADR](../adr/missing.md)',
    '- [Outside](../../../outside.md)',
    '',
    '## Decisions',
    '',
  ].join('\n');
  write(root, '.effective-flow/system/index.md', `${entry}\n`);
  const record = file(await read(root), 'entry');
  assert.equal(record.status, 'ok');
  assert.deepEqual(
    record.links.map((link) => [link.path, link.root]),
    [
      ['glossary.md', 'system'],
      ['0001-x.md', 'adr'],
      ['.', 'adr'],
      ['docs/adr/per-spawn-model-tiers.md', 'checkout'],
      ['draft.md', 'plan'],
      ['.', 'plan'],
      ['draft.md', 'concept'],
    ],
  );
  assert.deepEqual(record.dropped, [
    { target: '../../.git/config', reason: 'reserved-directory' },
    { target: '../adr/../plan/draft.md', reason: 'escapes-root' },
    { target: '../plan/../concept/draft.md', reason: 'escapes-root' },
    { target: '../review/draft.md', reason: 'reserved-directory' },
    { target: '../adr/missing.md', reason: 'missing' },
    { target: '../../../outside.md', reason: 'escapes-root' },
  ]);
});

test('hidden plan links use the main worktree plan root, including at a commit', async (t) => {
  const { base, root } = hiddenRepository(t);
  write(
    root,
    '.effective-flow/project-setup.md',
    setupDocument({ visibility: 'hidden', 'plan.dir': 'docs/other-plans' }),
  );
  write(root, '.effective-flow/plan/nested/draft.md', 'private\n');
  write(root, '.effective-flow/concept/draft.md', 'private concept\n');
  hiddenEntry(root, ['../plan/nested/draft.md', '../concept/draft.md']);
  const linked = join(base, 'linked');
  git(root, 'worktree', 'add', '--quiet', '-b', 'feature', linked);
  const data = await read(linked, { oid: git(linked, 'rev-parse', 'HEAD') });
  assert.equal(data.planDir, join(root, '.effective-flow/plan'));
  assert.equal(data.conceptDir, join(root, '.effective-flow/concept'));
  assert.deepEqual(file(data, 'entry').links, [
    { target: '../plan/nested/draft.md', path: 'nested/draft.md', root: 'plan' },
    { target: '../concept/draft.md', path: 'draft.md', root: 'concept' },
  ]);
  assert.deepEqual(
    (await check(linked)).failures.filter((failure) => failure.kind === 'dropped-link'),
    [],
  );
});

test('hidden plan links reject nested escapes, .git and symlink targets', async (t) => {
  const { root } = hiddenRepository(t);
  write(root, '.effective-flow/plan/draft.md', 'private\n');
  write(root, '.effective-flow/plan/nested/.git/config', 'private\n');
  write(root, '.effective-flow/review/draft.md', 'private\n');
  symlinkSync('draft.md', join(root, '.effective-flow/plan/alias.md'));
  symlinkSync('../review', join(root, '.effective-flow/plan/alias-dir'), 'dir');
  symlinkSync('../plan/draft.md', join(root, '.effective-flow/system/to-plan.md'));
  hiddenEntry(root, [
    '../plan/nested/%2e%2e/%2e%2e/review/draft.md',
    '../plan/nested/.git/config',
    '../plan/nested/.git/../../draft.md',
    '../plan/alias.md',
    '../plan/alias-dir/draft.md',
    'to-plan.md',
  ]);
  const record = file(await read(root), 'entry');
  assert.deepEqual(record.links, []);
  assert.deepEqual(record.dropped, [
    { target: '../plan/nested/%2e%2e/%2e%2e/review/draft.md', reason: 'escapes-root' },
    { target: '../plan/nested/.git/config', reason: 'reserved-directory' },
    { target: '../plan/nested/.git/../../draft.md', reason: 'reserved-directory' },
    { target: '../plan/alias.md', reason: 'symlink-escape' },
    { target: '../plan/alias-dir/draft.md', reason: 'symlink-escape' },
    { target: 'to-plan.md', reason: 'symlink-escape' },
  ]);

  const { root: chained } = hiddenRepository(t);
  symlinkSync(join(chained, 'docs/adr'), join(chained, '.effective-flow/plan'), 'dir');
  hiddenEntry(chained, ['../plan/per-spawn-model-tiers.md']);
  assert.deepEqual(file(await read(chained), 'entry').dropped, [
    { target: '../plan/per-spawn-model-tiers.md', reason: 'symlink-escape' },
  ]);
});

// Invariant: a hidden `check` does not report a resolvable hidden ADR link as a `dropped-link`
// failure, so the hidden ADR location no longer shows up as a gate failure.
test('a hidden check reports no dropped-link failure for a hidden ADR link', async (t) => {
  const { root } = hiddenRepository(t);
  write(root, '.effective-flow/adr/0001-x.md', '# ADR\n');
  hiddenEntry(root, ['../adr/0001-x.md']);
  const checked = await check(root);
  assert.deepEqual(
    checked.failures.filter((failure) => failure.kind === 'dropped-link'),
    [],
  );
});

// Invariant: the hidden ADR root keeps the symbolic-link and `.git` guards of the hidden system
// root: real paths in other `.effective-flow/` directories or outside the runtime root, a symlinked
// ADR directory, and a symlink crossing between the system, ADR and checkout roots are
// `symlink-escape`, and a `.git` segment below either allowed directory is `reserved-directory`.
test('hidden ADR and system links keep the symlink and .git guards', async (t) => {
  const { base, root } = hiddenRepository(t);
  write(root, '.effective-flow/plan/draft.md', 'private\n');
  write(base, 'outside.md', 'outside\n');
  write(root, '.effective-flow/adr/0001-x.md', '# ADR\n');
  symlinkSync('../plan/draft.md', join(root, '.effective-flow/adr/to-plan.md'));
  symlinkSync(join(base, 'outside.md'), join(root, '.effective-flow/adr/to-outside.md'));
  symlinkSync('../adr/0001-x.md', join(root, '.effective-flow/system/sys-to-adr.md'));
  symlinkSync('../../.effective-flow/adr/0001-x.md', join(root, 'docs/adr/to-hidden-adr.md'));
  write(root, '.effective-flow/adr/x/.git/config', 'x\n');
  write(root, '.effective-flow/system/x/.git/config', 'x\n');
  hiddenEntry(root, [
    '../adr/to-plan.md',
    '../adr/to-outside.md',
    'sys-to-adr.md',
    '../../docs/adr/to-hidden-adr.md',
    '../adr/x/.git/config',
    'x/.git/config',
  ]);
  const record = file(await read(root), 'entry');
  assert.deepEqual(record.links, []);
  assert.deepEqual(record.dropped, [
    { target: '../adr/to-plan.md', reason: 'symlink-escape' },
    { target: '../adr/to-outside.md', reason: 'symlink-escape' },
    { target: 'sys-to-adr.md', reason: 'symlink-escape' },
    { target: '../../docs/adr/to-hidden-adr.md', reason: 'symlink-escape' },
    { target: '../adr/x/.git/config', reason: 'reserved-directory' },
    { target: 'x/.git/config', reason: 'reserved-directory' },
  ]);

  const { root: chained } = hiddenRepository(t);
  symlinkSync(join(chained, 'docs/adr'), join(chained, '.effective-flow/adr'), 'dir');
  hiddenEntry(chained, ['../adr/per-spawn-model-tiers.md', '../adr/']);
  const through = file(await read(chained), 'entry');
  assert.deepEqual(through.links, []);
  assert.deepEqual(through.dropped, [
    { target: '../adr/per-spawn-model-tiers.md', reason: 'symlink-escape' },
    { target: '../adr/', reason: 'symlink-escape' },
  ]);
});

// Invariant: in standard mode `.effective-flow/adr/` stays a reserved directory, not a layer root,
// and the envelope names no hidden ADR directory.
test('a standard entry still drops links into .effective-flow/adr/ and carries no adrDir', async (t) => {
  const { root } = repository(t);
  write(root, '.effective-flow/adr/x.md', '# ADR\n');
  write(
    root,
    'docs/system/index.md',
    '# Linked project\n\n## Decisions\n\n- [Hidden ADR](../../.effective-flow/adr/x.md)\n',
  );
  const data = await read(root);
  const record = file(data, 'entry');
  assert.deepEqual(record.links, []);
  assert.deepEqual(record.dropped, [
    { target: '../../.effective-flow/adr/x.md', reason: 'reserved-directory' },
  ]);
  assert.equal(data.adrDir, null);
  assert.equal((await check(root)).adrDir, null);
});

test('a standard entry keeps private plan links reserved', async (t) => {
  const { root } = repository(t);
  write(root, '.effective-flow/plan/draft.md', 'private\n');
  write(
    root,
    'docs/system/index.md',
    '# Project\n\n[Private](../../.effective-flow/plan/draft.md)\n',
  );
  const data = await read(root);
  assert.equal(data.planDir, null);
  assert.deepEqual(file(data, 'entry').links, []);
  assert.deepEqual(file(data, 'entry').dropped, [
    { target: '../../.effective-flow/plan/draft.md', reason: 'reserved-directory' },
  ]);
});

// Invariant: a hidden envelope names the hidden ADR directory below the main worktree, also from a
// linked worktree, so `<adrDir>/<path>` of a resolved `root: adr` link names the file; a stopped
// call names no directory.
test('hidden read and check envelopes carry adrDir in the main worktree, null when stopped', async (t) => {
  const { base, root } = hiddenRepository(t);
  const expected = join(root, '.effective-flow', 'adr');
  write(root, '.effective-flow/adr/0001-x.md', '# ADR\n');
  hiddenEntry(root, ['../adr/0001-x.md']);
  const linked = join(base, 'linked');
  git(root, 'worktree', 'add', '--quiet', '-b', 'feature', linked);
  for (const cwd of [root, linked]) {
    const data = await read(cwd);
    assert.equal(data.adrDir, expected);
    assert.equal((await check(cwd)).adrDir, expected);
    const [link] = file(data, 'entry').links;
    assert.deepEqual([link.path, link.root], ['0001-x.md', 'adr']);
    assert.equal(readFileSync(join(data.adrDir, link.path), 'utf8'), '# ADR\n');
  }

  const { base: stoppedBase, root: stopped } = repository(t);
  write(stoppedBase, 'outside-setup.md', setupDocument({ visibility: 'hidden' }));
  mkdirSync(join(stopped, '.effective-flow'), { recursive: true });
  symlinkSync(
    join(stoppedBase, 'outside-setup.md'),
    join(stopped, '.effective-flow/project-setup.md'),
  );
  const failed = await read(stopped);
  assert.equal(failed.status, 'config-error');
  assert.equal(failed.adrDir, null);
});

// Invariant: a hidden read with `oid` checks a hidden ADR target on the working tree like a hidden
// system target, since hidden ADRs are in no commit, so a present untracked ADR resolves.
test('a hidden read with oid resolves a present untracked hidden ADR link', async (t) => {
  const { root } = hiddenRepository(t);
  const oid = git(root, 'rev-parse', 'HEAD');
  write(root, '.effective-flow/adr/0001-x.md', '# ADR\n');
  hiddenEntry(root, ['../adr/0001-x.md']);
  const record = file(await read(root, { oid }), 'entry');
  assert.deepEqual(
    record.links.map((link) => [link.path, link.root]),
    [['0001-x.md', 'adr']],
  );
  assert.deepEqual(record.dropped, []);
});

// Invariant: in standard mode a linked worktree reads its own working-tree layer (the layer is
// tracked content), and its `oid` reads resolve in the same repository.
test('a standard read from a linked worktree reads that worktree’s own layer and commits', async (t) => {
  const { base, root } = repository(t);
  const linked = join(base, 'linked');
  git(root, 'worktree', 'add', '--quiet', '-b', 'feature', linked);
  write(
    linked,
    'docs/system/glossary.md',
    `${fixture('repository/glossary.md')}\n- **Extra**: Local. Avoid: none\n`,
  );
  const own = await read(linked);
  assert.equal(own.visibility, 'standard');
  assert.equal(file(own, 'entry').status, 'ok');
  assert.equal(
    file(own, 'glossary').lineCount,
    fixture('repository/glossary.md').trimEnd().split('\n').length + 2,
  );
  assert.equal(
    file(await read(root), 'glossary').lineCount,
    fixture('repository/glossary.md').trimEnd().split('\n').length,
  );
  const atCommit = await read(linked, { oid: git(root, 'rev-parse', 'HEAD') });
  assert.equal(file(atCommit, 'glossary').lineCount, file(await read(root), 'glossary').lineCount);
});

// Invariant: in hidden mode `oid` resolves checkout link targets at that commit (the untracked layer
// itself is read from RUNTIME_STATE_ROOT), so an ADR deleted after the commit still resolves, and a
// target absent at the commit is dropped.
test('a hidden read with oid resolves checkout links at that commit', async (t) => {
  const { root } = hiddenRepository(t);
  const oid = git(root, 'rev-parse', 'HEAD');
  unlinkSync(join(root, ADRS[1]));
  const working = await read(root);
  assert.deepEqual(file(working, 'entry').dropped, [
    { target: '../../docs/adr/per-spawn-model-tiers.md', reason: 'missing' },
  ]);
  const atCommit = await read(root, { oid });
  assert.equal(atCommit.commit, oid);
  assert.equal(file(atCommit, 'entry').status, 'ok');
  assert.deepEqual(file(atCommit, 'entry').dropped, []);
  assert.ok(file(atCommit, 'entry').links.some((link) => link.path === ADRS[1]));
});

// Invariant: at a commit a directory committed as a symlink is `unsafe-path`, and a link target
// committed as a symlink is dropped, because modes come from the tree, never the filesystem.
test('read with oid refuses a symlinked system.dir and drops a symlinked link target', async (t) => {
  const { root: linkedDir } = repository(t, { layer: null });
  installLayer(linkedDir, 'docs/real');
  symlinkSync('real', join(linkedDir, 'docs/system'), 'dir');
  git(linkedDir, 'add', '-A');
  git(linkedDir, 'commit', '--quiet', '-m', 'symlink dir');
  const unsafe = await read(linkedDir, { oid: git(linkedDir, 'rev-parse', 'HEAD') });
  assert.equal(unsafe.status, 'unsafe-path');
  assert.equal(unsafe.reason, 'not-a-directory');
  assert.deepEqual(unsafe.files, []);

  const { root } = repository(t);
  unlinkSync(join(root, ADRS[1]));
  symlinkSync('human-intent-approval.md', join(root, ADRS[1]));
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'symlink target');
  const data = await read(root, { oid: git(root, 'rev-parse', 'HEAD') });
  assert.ok(
    file(data, 'entry').dropped.some((drop) => drop.target.endsWith('per-spawn-model-tiers.md')),
    'a committed symlink link target is dropped',
  );
});

// Invariant: a base comparison blocks a file the change pushed over its budget: it has no
// `over-budget` key at the base and one at the head, so its key is the change's own.
test('check with baseOid reports a file the change pushed over budget as a new key', async (t) => {
  const { root } = repository(t);
  const baseOid = git(root, 'rev-parse', 'HEAD');
  write(
    root,
    'docs/system/index.md',
    `${fixture('repository/index.md')}${lines(LINE_BUDGETS.entry)}\n`,
  );
  const base = await check(root, { baseOid });
  const head = await check(root);
  assert.deepEqual(base.failures, []);
  assert.deepEqual(
    head.failures
      .filter((failure) => failure.kind === 'over-budget')
      .map((failure) => failure.file),
    ['entry'],
  );
  assert.equal(head.commit, null);
  assert.equal(base.commit, baseOid);
});

// Invariant: the pair `configuration resolver -> system-state` works through the shipped entry
// point on the real resolver result in hidden mode: one envelope line, the forced directory, the
// guarded read, and a `check` whose failure keys are the strings the sync gate compares.
test('the shipped entry reads a hidden layer through the real resolver and checks it', async (t) => {
  const { root } = hiddenRepository(t);
  const read = cli('read', { cwd: root, tool: 'plan' });
  assert.equal(read.status, 0);
  assert.equal(read.envelope.ok, true);
  assert.equal(read.envelope.data.visibility, 'hidden');
  assert.equal(read.envelope.data.systemDir.source, 'forced');
  assert.equal(file(read.envelope.data, 'entry').status, 'ok');
  assert.match(file(read.envelope.data, 'entry').text, /^# /);

  write(
    root,
    '.effective-flow/system/glossary.md',
    `${fixture('repository/glossary.md')}- **Gap**: Defined.\n`,
  );
  const checked = cli('check', { cwd: root, tool: 'review' });
  assert.equal(checked.status, 0);
  assert.equal(checked.envelope.data.status, 'ok');
  const [failure] = checked.envelope.data.failures;
  assert.equal(failure.file, 'glossary');
  assert.equal(failure.kind, 'form');
  assert.equal(typeof failure.key, 'string');
  assert.equal(failure.subject, 'glossary-synonyms:Gap');

  const { root: standard } = repository(t);
  const baseOid = git(standard, 'rev-parse', 'HEAD');
  write(
    standard,
    'docs/system/index.md',
    `${fixture('repository/index.md')}${lines(LINE_BUDGETS.entry)}\n`,
  );
  const head = cli('check', { cwd: standard, tool: 'review' }).envelope.data;
  const base = cli('check', { cwd: standard, tool: 'review', baseOid }).envelope.data;
  assert.equal(base.commit, baseOid);
  const baseKeys = new Set(base.failures.map((entry) => entry.key));
  assert.deepEqual(
    head.failures.filter((entry) => !baseKeys.has(entry.key)).map((entry) => entry.kind),
    ['over-budget'],
  );
});

// Invariant: a resolver failure through the shipped entry is still one successful envelope with
// `config-error`, so a consumer falls back to discovery instead of seeing a crashed helper.
test('the shipped entry reports a resolver failure as a config-error envelope', async (t) => {
  const { base, root } = repository(t);
  write(base, 'outside-setup.md', setupDocument({ visibility: 'hidden' }));
  mkdirSync(join(root, '.effective-flow'), { recursive: true });
  symlinkSync(join(base, 'outside-setup.md'), join(root, '.effective-flow/project-setup.md'));
  const result = cli('read', { cwd: root, tool: 'plan' });
  assert.equal(result.status, 0);
  assert.equal(result.envelope.ok, true);
  assert.equal(result.envelope.data.status, 'config-error');
  assert.equal(result.envelope.data.configError.code, 'RUNTIME_STATE_UNSAFE');
});

// ---------------------------------------------------------------------------------------------
// Coverage added by the review incorporation: byte cap, encoded traversal, row ambiguity, commit
// values, inherited Git environment, check link scope and non-regular link targets

// A runner that records every git argument vector before running it for real.
function recordingRunner() {
  const inner = createProcessRunner();
  const calls = [];
  const runner = (call) => {
    calls.push(call.args);
    return inner(call);
  };
  return { runner, calls };
}

// Invariant: a layer file over MAX_LAYER_FILE_BYTES is `unreadable` with reason `byte-cap` in all
// three read modes, and at a commit its blob is never read: its size is checked first.
test('a layer file over the byte cap is unreadable in every mode and never read at a commit', async (t) => {
  const big = `## Area\n\n${'x'.repeat(MAX_LAYER_FILE_BYTES)}\n`;
  const { root } = repository(t);
  write(root, 'docs/system/glossary.md', big);
  const working = file(await read(root), 'glossary');
  assert.deepEqual([working.status, working.reason], ['unreadable', 'byte-cap']);

  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'big glossary');
  const oid = git(root, 'rev-parse', 'HEAD');
  const blob = git(root, 'rev-parse', 'HEAD:docs/system/glossary.md');
  const { runner, calls } = recordingRunner();
  const atCommit = file(await read(root, { oid }, { runner }), 'glossary');
  assert.deepEqual([atCommit.status, atCommit.reason], ['unreadable', 'byte-cap']);
  assert.ok(
    calls.some((args) => args.includes('-s') && args.includes(blob)),
    'size checked',
  );
  assert.ok(
    !calls.some((args) => args.includes('blob') && args.includes(blob)),
    'the over-cap blob is never read',
  );

  const { root: hidden } = hiddenRepository(t);
  write(hidden, '.effective-flow/system/glossary.md', big);
  const hiddenFile = file(await read(hidden), 'glossary');
  assert.deepEqual([hiddenFile.status, hiddenFile.reason], ['unreadable', 'byte-cap']);
  assert.equal(file(await read(hidden), 'entry').status, 'ok');
});

// Invariant: a link is percent-decoded before containment, so an encoded `..` cannot carry it out
// of the checkout or into `.git/`.
test('a percent-encoded traversal link is decoded before containment and dropped', async (t) => {
  const { root } = repository(t);
  const entry = [
    '# Encoded: links with escapes',
    '',
    '## Glossary',
    '',
    '- [Outside](%2e%2e/%2e%2e/%2e%2e/outside.md)',
    '- [Git](..%2f..%2f.git/config)',
    '- [ADR](%2e%2e/adr/per-spawn-model-tiers.md)',
    '',
    '## Architecture',
    '',
    '## Decisions',
  ].join('\n');
  write(root, 'docs/system/index.md', `${entry}\n`);
  const record = file(await read(root), 'entry');
  assert.deepEqual(
    record.links.map((link) => link.path),
    ['docs/adr/per-spawn-model-tiers.md'],
  );
  assert.deepEqual(record.dropped, [
    { target: '%2e%2e/%2e%2e/%2e%2e/outside.md', reason: 'escapes-root' },
    { target: '..%2f..%2f.git/config', reason: 'reserved-directory' },
  ]);
});

// Invariant: two `system.dir` rows are ambiguous: `unsafe-path` with reason `invalid-row` on the
// working tree and at a commit, never the first or last row.
test('duplicate system.dir rows return invalid-row on the working tree and at a commit', async (t) => {
  const { root } = repository(t, { rows: { 'system.dir': 'docs/state' }, layer: 'docs/state' });
  const single = setupDocument({ 'system.dir': 'docs/state' });
  const doubled = single.replace(
    '| system.dir | docs/state |',
    '| system.dir | docs/state |\n| system.dir | docs/other |',
  );
  assert.notEqual(doubled, single);
  write(root, SETUP_ADR, doubled);
  const working = await read(root);
  assert.deepEqual([working.status, working.reason], ['unsafe-path', 'invalid-row']);
  assert.deepEqual(working.files, []);

  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'duplicate row');
  const oid = git(root, 'rev-parse', 'HEAD');
  write(root, SETUP_ADR, single);
  assert.equal((await read(root)).status, 'ok');
  const atCommit = await read(root, { oid });
  assert.deepEqual([atCommit.status, atCommit.reason], ['unsafe-path', 'invalid-row']);
});

// Invariant: at a commit an absolute, escaping or non-string `system.dir` is `unsafe-path` with its
// own reason, and `systemDir.configured` is the raw cell as written, as on the working tree.
test('read with oid refuses absolute, escaping and non-string values and reports the raw cell', async (t) => {
  const cases = [
    ['/etc/system', 'absolute', '/etc/system'],
    ['../outside', 'escapes-checkout', '../outside'],
    ['(empty)', 'invalid-value', []],
  ];
  for (const [raw, reason, value] of cases) {
    const { root } = repository(t, { rows: { 'system.dir': raw }, layer: null });
    const oid = git(root, 'rev-parse', 'HEAD');
    write(root, SETUP_ADR, setupDocument({ 'system.dir': 'docs/system' }));
    assert.equal((await read(root)).status, 'ok', raw);
    const data = await read(root, { oid });
    assert.equal(data.status, 'unsafe-path', raw);
    assert.equal(data.reason, reason, raw);
    assert.deepEqual(data.systemDir, { value, configured: raw, source: 'row' }, raw);
    assert.deepEqual(data.files, [], raw);
  }
});

// Invariant: at a commit the row is located by the resolver's own locator; a symlink on a path it
// consults leaves the source unprovable, which is `unsafe-path` (`config-unprovable`), never a
// silent fall-through to the default directory.
test('read with oid reports a configuration behind a committed symlink as config-unprovable', async (t) => {
  const { root } = repository(t, { rows: { 'system.dir': 'docs/state' }, layer: 'docs/state' });
  write(root, 'docs/marker.md', `**Effective Flow project setup:** ${SETUP_ADR}\n`);
  unlinkSync(join(root, 'AGENTS.md'));
  symlinkSync('docs/marker.md', join(root, 'AGENTS.md'));
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'symlinked marker file');
  const data = await read(root, { oid: git(root, 'rev-parse', 'HEAD') });
  assert.equal(data.status, 'unsafe-path');
  assert.equal(data.reason, 'config-unprovable');
  assert.equal(data.systemDir, null);
  assert.deepEqual(data.files, []);
});

// Invariant: a committed `AGENTS.md -> CLAUDE.md` symlink makes the base `check` through the shipped
// entry `unsafe-path` (`config-unprovable`) with no files and no file failure keys, the unknown base set
// the documentation sync gate must not read as "every head key is the change's own".
test('check with baseOid reports a committed AGENTS.md symlink as config-unprovable', async (t) => {
  const { root } = repository(t, { rows: { 'system.dir': DEFAULT_SYSTEM_DIR } });
  write(root, 'CLAUDE.md', `**Effective Flow project setup:** ${SETUP_ADR}\n`);
  unlinkSync(join(root, 'AGENTS.md'));
  symlinkSync('CLAUDE.md', join(root, 'AGENTS.md'));
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'AGENTS.md links to CLAUDE.md');
  const baseOid = git(root, 'rev-parse', 'HEAD');
  const result = cli('check', { cwd: root, tool: 'review', baseOid });
  assert.equal(result.status, 0, JSON.stringify(result.envelope));
  const base = result.envelope.data;
  assert.equal(base.status, 'unsafe-path');
  assert.equal(base.reason, 'config-unprovable');
  assert.deepEqual(base.files, []);
  // Only the call-status key: no file key exists at the base to compare a head key against.
  assert.deepEqual(
    base.failures.map((entry) => entry.key),
    ['["system.dir","status","unsafe-path"]'],
  );
});

// Invariant: an inherited GIT_DIR or GIT_WORK_TREE never redirects the resolver's or the helper's
// git calls: the shipped entry still reads the checkout named by `cwd`, at its own commit.
test('the shipped entry ignores an inherited GIT_DIR pointing at another repository', async (t) => {
  const { base, root } = repository(t, {
    rows: { 'system.dir': 'docs/state' },
    layer: 'docs/state',
  });
  const oid = git(root, 'rev-parse', 'HEAD');
  const other = join(base, 'other');
  mkdirSync(other);
  git(other, 'init', '--quiet', '--initial-branch=main');
  const env = { ...GIT_ENV, GIT_DIR: join(other, '.git'), GIT_WORK_TREE: other };
  const result = cli('read', { cwd: root, tool: 'plan', oid }, env);
  assert.equal(result.status, 0, JSON.stringify(result.envelope));
  assert.equal(result.envelope.ok, true);
  assert.equal(result.envelope.data.commit, oid);
  assert.equal(result.envelope.data.systemDir.value, 'docs/state');
  assert.equal(file(result.envelope.data, 'entry').status, 'ok');
});

// Invariant: `check` resolves the links of every line, so a dropped link that was past the budget at
// the base and is in range after the change trimmed the file is inherited, not new; `read` stays
// budget-limited.
test('check resolves past-budget links so trimming a file never makes a dropped link new', async (t) => {
  const { root } = repository(t);
  const head = fixture('repository/index.md');
  const headLines = head.trimEnd().split('\n').length;
  const late = '- [Gone](../adr/gone.md) — a dropped link';
  write(root, 'docs/system/index.md', `${head}${lines(LINE_BUDGETS.entry - headLines)}\n${late}\n`);
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'late dropped link');
  const baseOid = git(root, 'rev-parse', 'HEAD');
  write(root, 'docs/system/index.md', `${head}${late}\n`);

  assert.deepEqual(file(await read(root, { oid: baseOid }), 'entry').dropped, []);
  const base = await check(root, { baseOid });
  const after = await check(root);
  const drop = after.failures.find((failure) => failure.kind === 'dropped-link');
  assert.equal(drop.subject, '../adr/gone.md');
  assert.ok(
    base.failures.some((failure) => failure.key === drop.key),
    'the base already carries the dropped-link key',
  );
});

// Invariant: on the working tree a link target that is neither a regular file nor a directory (here
// a FIFO, named directly or through a contained symlink) is dropped as `not-regular`, like a
// non-regular entry at a commit.
test('a working-tree link to a FIFO is dropped as not-regular', async (t) => {
  const { root } = repository(t);
  const fifo = join(root, 'docs/adr/pipe.md');
  const made = spawnSync('mkfifo', [fifo]);
  if (made.status !== 0) {
    t.skip('mkfifo is unavailable');
    return;
  }
  symlinkSync('pipe.md', join(root, 'docs/adr/pipe-link.md'));
  const entry = [
    '# Fifo: non-regular targets',
    '',
    '## Glossary',
    '',
    '- [Pipe](../adr/pipe.md)',
    '- [Pipe link](../adr/pipe-link.md)',
    '- [ADR](../adr/per-spawn-model-tiers.md)',
    '',
    '## Architecture',
    '',
    '## Decisions',
  ].join('\n');
  write(root, 'docs/system/index.md', `${entry}\n`);
  const record = file(await read(root), 'entry');
  assert.deepEqual(
    record.links.map((link) => link.path),
    ['docs/adr/per-spawn-model-tiers.md'],
  );
  assert.deepEqual(record.dropped, [
    { target: '../adr/pipe.md', reason: 'not-regular' },
    { target: '../adr/pipe-link.md', reason: 'not-regular' },
  ]);
});

// ---------------------------------------------------------------------------------------------
// Pre-implementation entry state

const STATE_ENTRY = (state) =>
  [
    '# Shop: sells things',
    '',
    '## Glossary',
    '',
    '## Architecture',
    '',
    '## Decisions',
    '',
    ...state,
  ].join('\n');

// Invariant: `read` reports the one valid `## State` form with the first plan's repository path,
// and `check` flags a malformed section as `entry-state` without touching the line budgets.
test('the entry State section reports the first plan and a malformed one is a form violation', async (t) => {
  const { root } = repository(t);
  write(root, 'docs/plan/2026-12-15-first-slice.md', '# First slice\n');
  write(
    root,
    'docs/system/index.md',
    `${STATE_ENTRY(['## State', '', 'Pre-implementation — first plan: [First slice](../plan/2026-12-15-first-slice.md)'])}\n`,
  );
  const data = await read(root);
  assert.deepEqual(data.entryState, {
    phase: 'pre-implementation',
    title: 'First slice',
    plan: 'docs/plan/2026-12-15-first-slice.md',
  });
  assert.deepEqual(file(data, 'entry').formViolations, []);
  assert.equal(LINE_BUDGETS.entry, 60);

  for (const state of [
    ['## State', '', 'Implemented.'],
    [
      '## State',
      '',
      'Pre-implementation — first plan: [A](../plan/a.md)',
      'Pre-implementation — first plan: [B](../plan/b.md)',
    ],
    ['## State', '', 'Pre-implementation — first plan: [A](../plan/a.md)', '', '## State', ''],
  ]) {
    write(root, 'docs/system/index.md', `${STATE_ENTRY(state)}\n`);
    assert.equal((await read(root)).entryState, null, state.join('|'));
    const checked = await check(root);
    assert.ok(
      checked.failures.some((failure) => failure.subject === 'entry-state:State'),
      state.join('|'),
    );
  }

  // Without a State section the entry is implemented: no state, no violation.
  write(root, 'docs/system/index.md', `${STATE_ENTRY([])}\n`);
  assert.equal((await read(root)).entryState, null);
  assert.deepEqual(formViolations('entry', STATE_ENTRY([])), []);
});

// Invariant: `entryStateText` only renders a State section its own parser reads back with the
// same title and link; anything else throws instead of writing an unreadable section.
test('entryStateText round-trips through entryStateSection or throws', () => {
  const text = entryStateText('First slice', '../plan/2026-12-15-first-slice.md');
  const section = entryStateSection(text.trimEnd().split('\n'));
  assert.deepEqual(section.state, {
    phase: 'pre-implementation',
    title: 'First slice',
    target: '../plan/2026-12-15-first-slice.md',
  });
  for (const [title, target] of [
    ['A ] B', '../plan/a.md'],
    [' padded ', '../plan/a.md'],
    ['', '../plan/a.md'],
    ['Two\nlines', '../plan/a.md'],
    ['A', '../plan/with space.md'],
    ['A', '../plan/(a).md'],
    ['A', ''],
    [null, '../plan/a.md'],
  ]) {
    assert.throws(() => entryStateText(title, target), TypeError, JSON.stringify([title, target]));
  }
});

test('hidden mode: the entry State plan path is relative to the runtime-state root', async (t) => {
  const { root } = hiddenRepository(t);
  write(
    root,
    '.effective-flow/system/index.md',
    `${STATE_ENTRY(['## State', '', 'Pre-implementation — first plan: [First](../plan/first.md)'])}\n`,
  );
  const data = await read(root);
  assert.equal(data.visibility, 'hidden');
  assert.deepEqual(data.entryState, {
    phase: 'pre-implementation',
    title: 'First',
    plan: '.effective-flow/plan/first.md',
  });
});
