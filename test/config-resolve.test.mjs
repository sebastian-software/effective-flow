import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fsPromises from 'node:fs/promises';
import {
  chmodSync,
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
  HIDDEN_FORCED_VALUES,
  SUCCESSOR_SETS,
  SUCCESSOR_SET_TOOLS,
  TOOL_ALIASES,
  TRACKER_LABEL_ROLES,
  carriesLabel,
  compareSetupCandidates,
  classifySetupStem,
  createProcessRunner,
  executeOperation,
  exitCodeFor,
  parseConfigurationDocument,
  parseSetupMarkers,
  roleLabelNames,
  toolAliasDivergence,
} from '../src/scripts/config-resolve-core.mjs';
import { main } from '../src/scripts/config-resolve.mjs';

const CLI = fileURLToPath(new URL('../src/scripts/config-resolve.mjs', import.meta.url));
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
};
const SETUP_ADR = join('docs', 'adr', 'effective-flow-project-setup.md');
const LOCAL_SETUP = join('.effective-flow', 'project-setup.md');

// ---------------------------------------------------------------------------------------------
// Fixtures

function git(root, ...args) {
  const result = spawnSync('git', ['-C', root, ...args], { env: GIT_ENV, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function tempDir(t, prefix = 'effective-flow-config-resolve-') {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  const restore = [];
  t.after(() => {
    for (const reset of restore.splice(0).reverse()) reset();
    rmSync(directory, { recursive: true, force: true });
  });
  return { directory, restore };
}

function initRepository(root) {
  mkdirSync(root, { recursive: true });
  git(root, 'init', '--quiet', '--initial-branch=main');
  writeFileSync(join(root, 'tracked.txt'), 'tracked\n');
  git(root, 'add', 'tracked.txt');
  git(root, 'commit', '--quiet', '-m', 'fixture');
  return root;
}

function repository(t) {
  const { directory, restore } = tempDir(t);
  const root = initRepository(join(directory, 'main'));
  return { base: directory, root, restore };
}

function plainDirectory(t) {
  const { directory, restore } = tempDir(t);
  return { root: directory, restore };
}

function write(root, relative, content) {
  const target = join(root, relative);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
  return target;
}

// One configuration document with the canonical envelope of `language`.
function setupDocument(rows, { language = 'en', status = 'Active' } = {}) {
  const [heading, key, value] =
    language === 'de' ? ['Konfiguration', 'Schlüssel', 'Wert'] : ['Configuration', 'Key', 'Value'];
  const table = Object.entries(rows)
    .flatMap(([rowKey, rowValue]) =>
      (Array.isArray(rowValue) && rowValue.duplicate ? rowValue : [rowValue]).map(
        (cell) => `| ${rowKey} | ${cell} |`,
      ),
    )
    .join('\n');
  return `# Effective Flow project setup\n\n## Status\n\n${status}\n\n## ${heading}\n\n| ${key} | ${value} |\n| --- | --- |\n${table}\n`;
}

// Marks a list of cells as several rows of one key.
function rowsOf(...cells) {
  const list = [...cells];
  list.duplicate = true;
  return list;
}

async function resolve(input, deps) {
  return executeOperation('resolve', input, deps);
}

async function resolved(input, deps) {
  const envelope = await resolve(input, deps);
  assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
  assert.equal(envelope.operation, 'resolve');
  return envelope.data;
}

async function refused(input, deps) {
  const envelope = await resolve(input, deps);
  assert.equal(envelope.ok, false, 'the resolution must refuse');
  assert.equal(envelope.data, undefined, 'a refusal carries no data to fall through to');
  assert.equal(envelope.error.retryable, false);
  return envelope;
}

function codes(data) {
  return data.diagnostics.map((diagnostic) => diagnostic.code);
}

function diagnostic(data, code) {
  return data.diagnostics.find((entry) => entry.code === code);
}

// Wraps the real runner; `override` may answer a call instead of git.
function fakeRunner(override) {
  const real = createProcessRunner();
  return async (call) => (await override(call)) ?? real(call);
}

function gitResult(stdout, status = 0, stderr = '') {
  return { status, stdout: Buffer.from(stdout), stderr: Buffer.from(stderr) };
}

function isCall(call, ...needle) {
  return needle.every((part) => call.args.includes(part));
}

// Sets a path to mode 000 and reports whether this process is actually denied reading it; root,
// or a filesystem that ignores modes, still reads it.
function makeUnreadable(restore, target) {
  restore.push(() => chmodSync(target, 0o644));
  chmodSync(target, 0o000);
  try {
    readFileSync(target);
    return false;
  } catch {
    return true;
  }
}

// ---------------------------------------------------------------------------------------------
// Step 0: hidden mode

test('step 0: a main-checkout local file declaring visibility hidden is the whole configuration', async (t) => {
  const { root } = repository(t);
  write(root, LOCAL_SETUP, setupDocument({ visibility: 'hidden', 'review.profile': 'deep' }));
  write(root, SETUP_ADR, setupDocument({ 'review.profile': 'focused' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.visibility, 'hidden');
  assert.equal(data.runtimeStateRoot, root);
  assert.equal(data.source.step, 0);
  assert.equal(data.source.path, join(root, LOCAL_SETUP));
  assert.deepEqual(data.values['review.profile'], {
    state: 'set',
    value: 'deep',
    raw: 'deep',
    items: ['deep'],
    source: 'local-hidden',
  });
  assert.equal(data.values.visibility, undefined, 'visibility is never a value');
  // The tracked ADR that would resolve is named once as shadowed and never read.
  assert.deepEqual(diagnostic(data, 'shadowed-tracked-config'), {
    code: 'shadowed-tracked-config',
    path: join(root, SETUP_ADR),
  });
});

// Invariant: setup's hidden → standard switch resolves the tracked ADR it writes through steps 1
// to 4 only, so the step-0 file is a read-only seed and never shadows its write target; every other
// mode value for setup is refused rather than silently ignored.
test('step 0: setup in standard mode skips the hidden local file and resolves steps 1 to 4', async (t) => {
  const { root } = repository(t);
  write(root, LOCAL_SETUP, setupDocument({ visibility: 'hidden', 'review.profile': 'deep' }));
  write(root, SETUP_ADR, setupDocument({ 'review.profile': 'focused' }));
  const data = await resolved({ cwd: root, tool: 'setup', mode: 'standard' });
  assert.equal(data.visibility, 'standard');
  assert.equal(data.source.step, 2);
  assert.equal(data.values['review.profile'].value, 'focused');
  assert.equal(diagnostic(data, 'shadowed-tracked-config'), undefined);

  const hidden = await resolved({ cwd: root, tool: 'setup' });
  assert.equal(hidden.visibility, 'hidden');
  const refusedMode = await refused({ cwd: root, tool: 'setup', mode: 'hidden' });
  assert.equal(refusedMode.error.code, 'INVALID_INPUT');
  assert.equal(refusedMode.error.details.field, 'mode');
});

test('step 0: a local file without visibility hidden is reported and resolution falls through', async (t) => {
  const { root } = repository(t);
  write(root, LOCAL_SETUP, setupDocument({ visibility: 'standard', 'review.profile': 'deep' }));
  write(root, SETUP_ADR, setupDocument({ 'review.profile': 'focused' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.visibility, 'standard');
  assert.equal(data.source.step, 2);
  assert.equal(data.values['review.profile'].value, 'focused');
  assert.deepEqual(diagnostic(data, 'local-file-not-hidden'), {
    code: 'local-file-not-hidden',
    path: join(root, LOCAL_SETUP),
  });
});

// Invariant: a hidden declaration in any envelope of a multi-envelope step-0 file stops
// resolution with exit 3; it never falls through to a tracked standard-mode configuration and
// never picks one envelope as the hidden configuration.
function twoEnvelopeDocument(first, second) {
  const text = setupDocument(first) + '\n' + setupDocument(second, { language: 'de' });
  assert.equal(parseConfigurationDocument(text).envelopeCount, 2, 'the fixture has two envelopes');
  return text;
}

async function refusedMultipleEnvelopes(t, first, second) {
  const { root } = repository(t);
  write(root, LOCAL_SETUP, twoEnvelopeDocument(first, second));
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'tracked' }));
  const envelope = await refused({ cwd: root, tool: 'build' });
  assert.equal(envelope.error.code, 'RUNTIME_STATE_UNSAFE');
  assert.deepEqual(envelope.error.details, {
    step: 0,
    path: join(root, LOCAL_SETUP),
    reason: 'hidden-file-multiple-envelopes',
  });
  assert.equal(exitCodeFor(envelope), 3);
}

test('step 0: a local file whose second envelope declares hidden stops with exit 3', async (t) => {
  await refusedMultipleEnvelopes(t, { 'review.profile': 'deep' }, { visibility: 'hidden' });
});

test('step 0: a local file whose first of two envelopes declares hidden stops with exit 3', async (t) => {
  await refusedMultipleEnvelopes(t, { visibility: 'hidden' }, { 'review.profile': 'deep' });
});

// Invariant: the multi-envelope stop leaves a single-envelope hidden file resolving at step 0.
test('step 0: a single-envelope hidden local file still resolves hidden mode', async (t) => {
  const { root } = repository(t);
  const text = setupDocument({ visibility: 'hidden' });
  assert.equal(parseConfigurationDocument(text).envelopeCount, 1);
  write(root, LOCAL_SETUP, text);
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'tracked' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.visibility, 'hidden');
  assert.equal(data.source.step, 0);
});

// Invariant: a multi-envelope local file with no hidden row in any envelope is not hidden mode;
// it is reported and resolution falls through to the tracked configuration.
test('step 0: a multi-envelope local file without a hidden row is reported and falls through', async (t) => {
  const { root } = repository(t);
  write(
    root,
    LOCAL_SETUP,
    twoEnvelopeDocument({ visibility: 'standard' }, { 'review.profile': 'deep' }),
  );
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'tracked' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.visibility, 'standard');
  assert.equal(data.source.step, 2);
  assert.deepEqual(diagnostic(data, 'local-file-not-hidden'), {
    code: 'local-file-not-hidden',
    path: join(root, LOCAL_SETUP),
  });
});

// Invariant: the hidden-candidate scan ignores comment and fence state, so no comment or fence
// boundary can hide a declaration. A step-0 file whose only hidden row lies inside an HTML comment
// stops with exit 3 instead of falling through to the ADR; envelope parsing still ignores the
// commented envelope.
test('step 0: a local file whose hidden row is only inside an HTML comment stops with exit 3', async (t) => {
  const commented = '## Configuration\n\n| Key | Value |\n| --- | --- |\n| visibility | hidden |';
  const live = setupDocument({ 'review.profile': 'deep' });
  const text = `<!--\n${commented}\n-->\n\n${live}`;
  const document = parseConfigurationDocument(text);
  assert.equal(document.envelopeCount, 1, 'the commented envelope is no envelope');
  assert.ok(
    document.envelope.rows.every((row) => row.key !== 'visibility'),
    'the live envelope carries no visibility row',
  );
  await refusedUnparseableHidden(t, text);
});

// Invariant: hidden mode fails closed on its own declaration. A visibility row in the step-0 file
// that does not parse to exactly one key and one value cell, or a second visibility row, stops
// resolution with exit 3; it never falls through to the tracked configuration and never picks
// one of several rows as the declaration.
const HIDDEN_ROW = '| visibility | hidden |';

function withVisibilityRow(row) {
  const text = setupDocument({ visibility: 'hidden', 'review.profile': 'deep' });
  assert.ok(text.includes(HIDDEN_ROW), 'the fixture carries a canonical hidden row to replace');
  return text.replace(HIDDEN_ROW, row);
}

async function refusedVisibilityRow(t, text, reason) {
  const { root } = repository(t);
  assert.equal(parseConfigurationDocument(text).envelopeCount, 1, 'the fixture has one envelope');
  write(root, LOCAL_SETUP, text);
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'tracked' }));
  const envelope = await refused({ cwd: root, tool: 'build' });
  assert.equal(envelope.error.code, 'RUNTIME_STATE_UNSAFE');
  assert.deepEqual(envelope.error.details, { step: 0, path: join(root, LOCAL_SETUP), reason });
  assert.equal(exitCodeFor(envelope), 3);
}

test('step 0: a visibility hidden row with an extra cell stops with exit 3', async (t) => {
  await refusedVisibilityRow(
    t,
    withVisibilityRow('| visibility | hidden | extra |'),
    'malformed-visibility-row',
  );
});

test('step 0: a visibility row without a value cell stops with exit 3', async (t) => {
  await refusedVisibilityRow(t, withVisibilityRow('| visibility |'), 'malformed-visibility-row');
});

test('step 0: a local file with two visibility hidden rows stops with exit 3', async (t) => {
  await refusedVisibilityRow(
    t,
    setupDocument({ visibility: rowsOf('hidden', 'hidden'), 'review.profile': 'deep' }),
    'ambiguous-visibility-row',
  );
});

test('step 0: a local file with a hidden and a standard visibility row stops with exit 3', async (t) => {
  await refusedVisibilityRow(
    t,
    setupDocument({ visibility: rowsOf('hidden', 'standard'), 'review.profile': 'deep' }),
    'ambiguous-visibility-row',
  );
});

// Invariant: a local file that declares no visibility at all is not hidden mode; it is reported
// and resolution falls through to the tracked configuration.
test('step 0: a local file without any visibility row is reported and falls through', async (t) => {
  const { root } = repository(t);
  write(root, LOCAL_SETUP, setupDocument({ 'review.profile': 'deep' }));
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'tracked' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.visibility, 'standard');
  assert.equal(data.source.step, 2);
  assert.equal(data.values['plan.dir'].value, 'tracked');
  assert.deepEqual(diagnostic(data, 'local-file-not-hidden'), {
    code: 'local-file-not-hidden',
    path: join(root, LOCAL_SETUP),
  });
});

// Invariant: hidden mode fails closed on a visible hidden declaration the parser cannot prove. An
// active line (outside fences and HTML comments) that names both `visibility` and `hidden` but is
// not the one well-formed visibility row of the one canonical envelope stops resolution with
// exit 3; it never falls through to the tracked configuration, which would leak hidden-mode work
// into tracked or forge output.
function hiddenUnparseableDocument(replace, by) {
  const text = setupDocument({ visibility: 'hidden', 'review.profile': 'deep' });
  assert.ok(text.includes(replace), `the fixture carries ${replace} to replace`);
  const broken = text.replace(replace, by);
  assert.equal(parseConfigurationDocument(broken).envelopeCount, 0, 'the fixture has no envelope');
  assert.ok(broken.includes(HIDDEN_ROW), 'the fixture still visibly carries the hidden row');
  return broken;
}

async function refusedUnparseableHidden(t, text) {
  const { root } = repository(t);
  write(root, LOCAL_SETUP, text);
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'tracked' }));
  const envelope = await refused({ cwd: root, tool: 'build' });
  assert.equal(envelope.error.code, 'RUNTIME_STATE_UNSAFE');
  assert.deepEqual(envelope.error.details, {
    step: 0,
    path: join(root, LOCAL_SETUP),
    reason: 'unparseable-hidden-declaration',
  });
  assert.equal(exitCodeFor(envelope), 3);
}

test('step 0: a hidden local file with a malformed table header stops with exit 3', async (t) => {
  await refusedUnparseableHidden(t, hiddenUnparseableDocument('| Key | Value |', '| Key | Val |'));
});

test('step 0: a hidden local file with a malformed table separator stops with exit 3', async (t) => {
  await refusedUnparseableHidden(t, hiddenUnparseableDocument('| --- | --- |', '| -x- | --- |'));
});

test('step 0: a hidden row outside any configuration heading stops with exit 3', async (t) => {
  const live = setupDocument({ 'review.profile': 'deep' });
  const text = `${live}\n## Notes\n\n${HIDDEN_ROW}\n`;
  const document = parseConfigurationDocument(text);
  assert.equal(document.envelopeCount, 1, 'the fixture has one envelope');
  assert.ok(
    document.envelope.rows.every((row) => row.key !== 'visibility'),
    'the envelope carries no visibility row',
  );
  await refusedUnparseableHidden(t, text);
});

// Invariant: the proven hidden row is matched by its line, not its text, so a well-formed hidden
// file that repeats the identical row outside its envelope still stops with exit 3.
test('step 0: a hidden file repeating its hidden row outside the envelope stops with exit 3', async (t) => {
  const live = setupDocument({ visibility: 'hidden', 'review.profile': 'deep' });
  const text = `${live}\n## Notes\n\n${HIDDEN_ROW}\n`;
  assert.equal(parseConfigurationDocument(text).envelopeCount, 1, 'the fixture has one envelope');
  await refusedUnparseableHidden(t, text);
});

// Invariant: a prose line naming both `visibility` and `hidden` also stops with exit 3. This
// over-trigger is intended: the step-0 file is setup-written and machine-only, so any such line is
// a hidden declaration the parser cannot prove, never harmless prose.
for (const prose of [
  'visibility: hidden would be set by setup',
  'Setup sets the Visibility to HIDDEN here.',
]) {
  test(`step 0: a prose line "${prose}" in a non-hidden local file stops with exit 3`, async (t) => {
    const live = setupDocument({ 'review.profile': 'deep' });
    const text = live.replace('## Configuration', `${prose}\n\n## Configuration`);
    assert.ok(text.includes(prose), 'the fixture carries the prose line');
    assert.equal(parseConfigurationDocument(text).envelopeCount, 1, 'the fixture has one envelope');
    await refusedUnparseableHidden(t, text);
  });
}

// Invariant: the hidden-candidate exemption covers only a well-formed (two-cell) row of a parsed
// canonical envelope whose key is not `visibility` (any case). Such an ordinary row is an ordinary
// value even when it names both tokens: a valid hidden file still resolves as hidden, and a valid
// non-hidden file still falls through to the tracked configuration.
const ORDINARY_HIDDEN_ROW = '| worktree.setup | echo hidden visibility |';

function withOrdinaryHiddenRow(rows) {
  const text = setupDocument({ ...rows, 'worktree.setup': 'echo hidden visibility' });
  assert.ok(text.includes(ORDINARY_HIDDEN_ROW), 'the fixture carries the ordinary row verbatim');
  const document = parseConfigurationDocument(text);
  assert.equal(document.envelopeCount, 1, 'the fixture has one envelope');
  assert.ok(document.hiddenCandidates.length > 0, 'the ordinary row names both tokens');
  return text;
}

test('step 0: a hidden local file with an ordinary row naming visibility and hidden resolves as hidden', async (t) => {
  const { root } = repository(t);
  write(
    root,
    LOCAL_SETUP,
    withOrdinaryHiddenRow({ visibility: 'hidden', 'review.profile': 'deep' }),
  );
  write(root, SETUP_ADR, setupDocument({ 'review.profile': 'focused' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.visibility, 'hidden');
  assert.equal(data.source.step, 0);
  assert.equal(data.source.path, join(root, LOCAL_SETUP));
  assert.equal(data.values['review.profile'].value, 'deep');
  assert.equal(data.values['worktree.setup'].value, 'echo hidden visibility');
});

test('step 0: a non-hidden local file with an ordinary row naming visibility and hidden falls through', async (t) => {
  const { root } = repository(t);
  write(root, LOCAL_SETUP, withOrdinaryHiddenRow({ 'review.profile': 'deep' }));
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'tracked' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.visibility, 'standard');
  assert.equal(data.source.step, 2);
  assert.equal(data.values['plan.dir'].value, 'tracked');
  assert.deepEqual(diagnostic(data, 'local-file-not-hidden'), {
    code: 'local-file-not-hidden',
    path: join(root, LOCAL_SETUP),
  });
});

// Invariant: only the standalone key `visibility` (trimmed, any case) is reserved from the
// exemption; a dotted key that merely contains the word, such as `ui.visibility` or
// `visibility.mode`, is an ordinary row, so a valid hidden file still resolves as hidden and a valid
// non-hidden file still falls through to the tracked configuration.
function withVisibilityLikeRow(rows, key) {
  const text = setupDocument({ ...rows, [key]: 'hidden' });
  const line = `| ${key} | hidden |`;
  assert.ok(text.includes(line), `the fixture carries ${line} verbatim`);
  const document = parseConfigurationDocument(text);
  assert.equal(document.envelopeCount, 1, 'the fixture has one envelope');
  const row = document.envelope.rows.find((entry) => entry.key === key);
  assert.ok(document.hiddenCandidates.includes(row.index), 'the row names both tokens');
  return text;
}

for (const key of ['ui.visibility', 'visibility.mode']) {
  test(`step 0: a hidden local file with an ordinary ${key} row resolves as hidden`, async (t) => {
    const { root } = repository(t);
    write(
      root,
      LOCAL_SETUP,
      withVisibilityLikeRow({ visibility: 'hidden', 'review.profile': 'deep' }, key),
    );
    write(root, SETUP_ADR, setupDocument({ 'review.profile': 'focused' }));
    const data = await resolved({ cwd: root, tool: 'build' });
    assert.equal(data.visibility, 'hidden');
    assert.equal(data.source.step, 0);
    assert.equal(data.source.path, join(root, LOCAL_SETUP));
    assert.equal(data.values['review.profile'].value, 'deep');
  });
}

test('step 0: a non-hidden local file with an ordinary ui.visibility row falls through', async (t) => {
  const { root } = repository(t);
  write(root, LOCAL_SETUP, withVisibilityLikeRow({ 'review.profile': 'deep' }, 'ui.visibility'));
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'tracked' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.visibility, 'standard');
  assert.equal(data.source.step, 2);
  assert.equal(data.values['plan.dir'].value, 'tracked');
  assert.deepEqual(diagnostic(data, 'local-file-not-hidden'), {
    code: 'local-file-not-hidden',
    path: join(root, LOCAL_SETUP),
  });
});

// Invariant: a differently cased `visibility` key stays reserved but is never the proven
// `visibility` row, so it stops with exit 3: as the only visibility-like declaration of a local
// file, and next to a well-formed `visibility | hidden` row.
for (const [label, rows, key] of [
  ['non-hidden', { 'review.profile': 'deep' }, 'Visibility'],
  ['hidden', { visibility: 'hidden', 'review.profile': 'deep' }, 'VISIBILITY'],
]) {
  test(`step 0: a ${label} local file with a ${key} row stops with exit 3`, async (t) => {
    await refusedUnparseableHidden(t, withVisibilityLikeRow(rows, key));
  });
}

// Invariant: the exemption does not reach a malformed envelope row. The same text with a wrong
// cell count stays a hidden candidate and stops with exit 3, in a non-hidden and a hidden file.
for (const [label, rows] of [
  ['non-hidden', { 'review.profile': 'deep' }],
  ['hidden', { visibility: 'hidden', 'review.profile': 'deep' }],
]) {
  test(`step 0: a ${label} local file with a malformed row naming visibility and hidden stops with exit 3`, async (t) => {
    const text = withOrdinaryHiddenRow(rows).replace(
      ORDINARY_HIDDEN_ROW,
      '| worktree.setup | echo hidden visibility | extra |',
    );
    assert.equal(parseConfigurationDocument(text).envelopeCount, 1, 'the fixture has one envelope');
    await refusedUnparseableHidden(t, text);
  });
}

// Invariant: the exemption does not reach a line outside the envelope table. The same text as
// prose before the configuration heading or under another section stops with exit 3.
for (const [label, place] of [
  [
    'before the configuration heading',
    (live) =>
      live.replace(
        '## Configuration',
        'worktree.setup: echo hidden visibility\n\n## Configuration',
      ),
  ],
  ['under a notes section', (live) => `${live}\n## Notes\n\necho hidden visibility\n`],
]) {
  test(`step 0: an ordinary line naming visibility and hidden ${label} stops with exit 3`, async (t) => {
    const live = setupDocument({ 'review.profile': 'deep' });
    const text = place(live);
    assert.notEqual(text, live, 'the fixture carries the prose line');
    assert.equal(parseConfigurationDocument(text).envelopeCount, 1, 'the fixture has one envelope');
    await refusedUnparseableHidden(t, text);
  });
}

// Invariant: the exemption does not reach an empty-key envelope row. `| | visibility: hidden |`
// splits into two cells, but its empty key is no ordinary configuration key, so the row stays a
// hidden candidate and stops with exit 3: as the only hidden declaration of a local file, and next
// to a well-formed visibility row. The ordinary-row side of this boundary (`worktree.setup`) is
// covered by the ordinary-row exemption tests above.
const EMPTY_KEY_HIDDEN_ROW = '| | visibility: hidden |';

function withEmptyKeyHiddenRow(bodyLines) {
  const text = rawSetupDocument([...bodyLines, EMPTY_KEY_HIDDEN_ROW]);
  const document = parseConfigurationDocument(text);
  assert.equal(document.envelopeCount, 1, 'the fixture has one envelope');
  const row = document.envelope.rows.find((entry) => entry.line === EMPTY_KEY_HIDDEN_ROW);
  assert.equal(row?.key, '', 'the parser keeps the row with an empty key');
  assert.equal(row?.cellCount, 2, 'the row has two cells');
  assert.ok(document.hiddenCandidates.includes(row.index), 'the row is a hidden candidate');
  return text;
}

test('step 0: a local file whose only hidden declaration is an empty-key row stops with exit 3', async (t) => {
  const text = withEmptyKeyHiddenRow(['| review.profile | deep |']);
  const { envelope } = parseConfigurationDocument(text);
  assert.ok(
    envelope.rows.every((row) => row.key !== 'visibility'),
    'the envelope carries no visibility row',
  );
  await refusedUnparseableHidden(t, text);
});

test('step 0: a hidden local file that also carries an empty-key hidden row stops with exit 3', async (t) => {
  const text = withEmptyKeyHiddenRow([HIDDEN_ROW, '| review.profile | deep |']);
  assert.ok(
    parseConfigurationDocument(text).envelope.rows.some((row) => row.line === HIDDEN_ROW),
    'the envelope carries a well-formed visibility row',
  );
  await refusedUnparseableHidden(t, text);
});

// Invariant: an empty-key row that does not name both `visibility` and `hidden` is no hidden
// candidate, so a well-formed hidden local file carrying it still resolves as hidden at step 0 and
// reports the row as `unrepresentable-row` (reason `empty-key`).
for (const orphan of ['| | hidden |', '| | visibility |', '| | orphan |']) {
  test(`step 0: a hidden local file with the empty-key row "${orphan}" resolves as hidden`, async (t) => {
    const { root } = repository(t);
    const text = rawSetupDocument([HIDDEN_ROW, '| review.profile | deep |', orphan]);
    const document = parseConfigurationDocument(text);
    assert.equal(document.envelopeCount, 1, 'the fixture has one envelope');
    const row = document.envelope.rows.find((entry) => entry.line === orphan);
    assert.equal(row?.key, '', 'the parser keeps the row with an empty key');
    assert.equal(document.hiddenCandidates.includes(row.index), false, 'no hidden candidate');
    write(root, LOCAL_SETUP, text);
    write(root, SETUP_ADR, setupDocument({ 'review.profile': 'focused' }));
    const data = await resolved({ cwd: root, tool: 'build' });
    assert.equal(data.visibility, 'hidden');
    assert.equal(data.source.step, 0);
    assert.equal(data.source.path, join(root, LOCAL_SETUP));
    assert.equal(data.values['review.profile'].value, 'deep');
    assert.deepEqual(
      data.diagnostics.filter((entry) => entry.code === 'unrepresentable-row'),
      [{ code: 'unrepresentable-row', reason: 'empty-key', line: orphan }],
    );
  });
}

// Invariant: cells are trimmed before the key comparison, so a padded `visibility` key is the
// canonical hidden row; every other row whose key names visibility stays a hidden candidate and
// stops with exit 3: a capitalised `Visibility` key, and a `visibility` row whose value names
// hidden without being `hidden`.
test('step 0: a hidden local file with a padded visibility key resolves as hidden', async (t) => {
  const { root } = repository(t);
  write(root, LOCAL_SETUP, withVisibilityRow('|  visibility  | hidden |'));
  write(root, SETUP_ADR, setupDocument({ 'review.profile': 'focused' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.visibility, 'hidden');
  assert.equal(data.source.step, 0);
  assert.equal(data.values['review.profile'].value, 'deep');
});

test('step 0: a local file with a capitalised Visibility hidden row stops with exit 3', async (t) => {
  const text = withVisibilityRow('| Visibility | hidden |');
  assert.equal(parseConfigurationDocument(text).envelopeCount, 1, 'the fixture has one envelope');
  await refusedUnparseableHidden(t, text);
});

test('step 0: a visibility row whose value names hidden but is not hidden stops with exit 3', async (t) => {
  const text = withVisibilityRow('| visibility | echo hidden visibility |');
  assert.equal(parseConfigurationDocument(text).envelopeCount, 1, 'the fixture has one envelope');
  await refusedUnparseableHidden(t, text);
});

// Invariant: the hidden-candidate scan ignores comment and fence state, so no comment or fence
// boundary can hide a declaration. A step-0 file whose only hidden row lies inside a fenced code
// block stops with exit 3 instead of falling through to the ADR; envelope parsing still ignores
// the fenced envelope.
test('step 0: a local file whose hidden row is only inside a fenced code block stops with exit 3', async (t) => {
  const fenced = '## Configuration\n\n| Key | Value |\n| --- | --- |\n| visibility | hidden |';
  const live = setupDocument({ 'review.profile': 'deep' });
  const text = `${live}\n\`\`\`markdown\n${fenced}\n\`\`\`\n`;
  const document = parseConfigurationDocument(text);
  assert.equal(document.envelopeCount, 1, 'the fenced envelope is no envelope');
  assert.ok(
    document.envelope.rows.every((row) => row.key !== 'visibility'),
    'the live envelope carries no visibility row',
  );
  await refusedUnparseableHidden(t, text);
});

// Invariant: the hidden-candidate scan reads raw lines, so a declaration on the remainder of a line
// after an HTML comment closes is a candidate. A one-line `<!-- old --> | visibility | hidden |`
// and a multi-line comment whose closing line is `--> visibility: hidden` both stop a non-hidden
// step-0 file with exit 3; neither falls through to the tracked configuration.
const INLINE_COMMENT_HIDDEN_ROW = '<!-- old --> | visibility | hidden |';
const COMMENT_CLOSING_HIDDEN_LINE = '--> visibility: hidden';

function nonHiddenWithLineBeforeEnvelope(block) {
  const live = setupDocument({ 'review.profile': 'deep' });
  const text = live.replace('## Configuration', `${block}\n\n## Configuration`);
  assert.notEqual(text, live, 'the fixture carries the inserted block');
  const document = parseConfigurationDocument(text);
  assert.equal(document.envelopeCount, 1, 'the fixture has one envelope');
  assert.ok(
    document.envelope.rows.every((row) => row.key !== 'visibility'),
    'the envelope carries no visibility row',
  );
  return text;
}

test('step 0: a hidden row after a one-line HTML comment in a non-hidden local file stops with exit 3', async (t) => {
  await refusedUnparseableHidden(t, nonHiddenWithLineBeforeEnvelope(INLINE_COMMENT_HIDDEN_ROW));
});

test('step 0: a multi-line HTML comment closing on a visibility hidden line stops with exit 3', async (t) => {
  await refusedUnparseableHidden(
    t,
    nonHiddenWithLineBeforeEnvelope(`<!--\nold draft\n${COMMENT_CLOSING_HIDDEN_LINE}`),
  );
});

// Invariant: a commented candidate is never absorbed by the proven hidden row. A canonical hidden
// file that also carries an HTML comment naming `visibility hidden` has a second candidate, so the
// file is not proven hidden and stops with exit 3.
test('step 0: a hidden local file with an HTML comment naming visibility hidden stops with exit 3', async (t) => {
  const live = setupDocument({ visibility: 'hidden', 'review.profile': 'deep' });
  const text = live.replace('## Configuration', '<!-- visibility hidden -->\n\n## Configuration');
  const document = parseConfigurationDocument(text);
  assert.equal(document.envelopeCount, 1, 'the fixture has one envelope');
  assert.ok(
    document.envelope.rows.some((row) => row.line === HIDDEN_ROW),
    'the envelope carries the canonical hidden row',
  );
  await refusedUnparseableHidden(t, text);
});

// Invariant: the ordinary-row exemption reaches only an active row of a parsed envelope. The same
// text as the exempt `worktree.setup` row (whose active side is covered by "a hidden local file
// with an ordinary row naming visibility and hidden resolves as hidden" and its CLI counterpart)
// stays a candidate inside an HTML comment or a fenced block and stops a hidden file with exit 3.
for (const [label, wrap] of [
  ['an HTML comment', (row) => `<!--\n${row}\n-->`],
  ['a fenced code block', (row) => `\`\`\`markdown\n${row}\n\`\`\``],
]) {
  test(`step 0: an ordinary row naming visibility and hidden inside ${label} stops a hidden file with exit 3`, async (t) => {
    const live = setupDocument({ visibility: 'hidden', 'review.profile': 'deep' });
    const text = `${live}\n${wrap(ORDINARY_HIDDEN_ROW)}\n`;
    const document = parseConfigurationDocument(text);
    assert.equal(document.envelopeCount, 1, 'the fixture has one envelope');
    assert.ok(
      document.envelope.rows.every((row) => row.line !== ORDINARY_HIDDEN_ROW),
      'the wrapped row is no envelope row',
    );
    await refusedUnparseableHidden(t, text);
  });
}

// Invariant: the raw-line scan adds candidates only where both tokens share one line. A non-hidden
// file with an HTML comment naming only `hidden` and a fenced block naming only `visibility` has no
// candidate and keeps falling through to step 2 with `local-file-not-hidden`.
test('step 0: comments and fences naming only one hidden token leave a non-hidden file falling through', async (t) => {
  const { root } = repository(t);
  const live = setupDocument({ 'review.profile': 'deep' });
  const text = live.replace(
    '## Configuration',
    '<!-- this checkout keeps hidden notes -->\n\n```text\nvisibility is set by setup\n```\n\n## Configuration',
  );
  assert.ok(
    /\bhidden\b/.test(text) && /\bvisibility\b/.test(text),
    'the fixture names both tokens',
  );
  assert.ok(
    text.split('\n').every((line) => !(/\bvisibility\b/i.test(line) && /\bhidden\b/i.test(line))),
    'no line names both tokens',
  );
  write(root, LOCAL_SETUP, text);
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'tracked' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.visibility, 'standard');
  assert.equal(data.source.step, 2);
  assert.equal(data.values['plan.dir'].value, 'tracked');
  assert.deepEqual(diagnostic(data, 'local-file-not-hidden'), {
    code: 'local-file-not-hidden',
    path: join(root, LOCAL_SETUP),
  });
});

// Invariant: setup's context sentence names `hidden` but not `visibility`, so it is no candidate
// and a canonical hidden file carrying it under `## Context` still resolves as hidden at step 0.
const HIDDEN_CONTEXT_SENTENCE =
  "This file holds this checkout's hidden Effective Flow configuration, is ignored through the Git common directory's `info/exclude`, and is never tracked.";

test('step 0: a hidden local file with setup context prose naming hidden resolves as hidden', async (t) => {
  assert.match(HIDDEN_CONTEXT_SENTENCE, /\bhidden\b/i);
  assert.doesNotMatch(HIDDEN_CONTEXT_SENTENCE, /\bvisibility\b/i);
  const { root } = repository(t);
  const live = setupDocument({ visibility: 'hidden', 'review.profile': 'deep' });
  const text = live.replace(
    '## Configuration',
    `## Context\n\n${HIDDEN_CONTEXT_SENTENCE}\n\n## Configuration`,
  );
  assert.equal(parseConfigurationDocument(text).envelopeCount, 1, 'the fixture has one envelope');
  write(root, LOCAL_SETUP, text);
  write(root, SETUP_ADR, setupDocument({ 'review.profile': 'focused' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.visibility, 'hidden');
  assert.equal(data.source.step, 0);
  assert.equal(data.source.path, join(root, LOCAL_SETUP));
  assert.equal(data.values['review.profile'].value, 'deep');
});

test('step 0: a linked worktree honours the main checkout file and reports its own same-named files as ignored', async (t) => {
  const { base, root } = repository(t);
  const linked = join(base, 'linked');
  git(root, 'worktree', 'add', '--quiet', '-b', 'feature', linked);
  write(root, LOCAL_SETUP, setupDocument({ visibility: 'hidden', 'review.profile': 'main' }));
  write(linked, LOCAL_SETUP, setupDocument({ visibility: 'hidden', 'review.profile': 'linked' }));
  write(linked, join('.effective-flow', 'config.json'), '{"review":{"profile":"linked-json"}}');
  const data = await resolved({ cwd: linked, tool: 'build' });
  assert.equal(data.runtimeStateRoot, root);
  assert.equal(data.checkoutRoot, realpathSync(linked));
  assert.equal(data.visibility, 'hidden');
  assert.equal(data.values['review.profile'].value, 'main');
  const ignored = data.diagnostics
    .filter((entry) => entry.code === 'ignored-linked-root-file')
    .map((entry) => entry.path);
  assert.deepEqual(ignored, [
    join(realpathSync(linked), LOCAL_SETUP),
    join(realpathSync(linked), '.effective-flow', 'config.json'),
  ]);
});

test('step 0: hidden mode forces each value, reports a contradicting row once, and takes a missing row silently', async (t) => {
  const { root } = repository(t);
  write(
    root,
    LOCAL_SETUP,
    setupDocument({
      visibility: 'hidden',
      'plan.dir': 'docs/plan',
      'tracker.mode': 'remote',
      'delivery.prReview': 'always',
    }),
  );
  const data = await resolved({ cwd: root, tool: 'build' });
  for (const [key, forced] of Object.entries(HIDDEN_FORCED_VALUES)) {
    assert.equal(data.values[key].value, forced, `${key} is forced in hidden mode`);
    assert.equal(data.values[key].source, 'forced');
  }
  const overrides = data.diagnostics.filter((entry) => entry.code === 'forced-value-override');
  assert.deepEqual(overrides, [
    {
      code: 'forced-value-override',
      key: 'plan.dir',
      raw: 'docs/plan',
      forced: '.effective-flow/plan',
    },
    { code: 'forced-value-override', key: 'tracker.mode', raw: 'remote', forced: 'local' },
    { code: 'forced-value-override', key: 'delivery.prReview', raw: 'always', forced: 'off' },
  ]);
});

test('step 0: hidden mode keeps a neutral delivery.branchPrefix and rejects one naming effective-flow in any case', async (t) => {
  const { root } = repository(t);
  write(
    root,
    LOCAL_SETUP,
    setupDocument({ visibility: 'hidden', 'delivery.branchPrefix': 'work' }),
  );
  const kept = await resolved({ cwd: root, tool: 'build' });
  assert.equal(kept.values['delivery.branchPrefix'].value, 'work');
  assert.equal(kept.values['delivery.branchPrefix'].source, 'local-hidden');
  assert.ok(!codes(kept).includes('forced-value-override'));

  write(
    root,
    LOCAL_SETUP,
    setupDocument({ visibility: 'hidden', 'delivery.branchPrefix': 'Effective-Flow/x' }),
  );
  const rejected = await resolved({ cwd: root, tool: 'build' });
  assert.equal(rejected.values['delivery.branchPrefix'].value, '');
  assert.equal(rejected.values['delivery.branchPrefix'].source, 'forced');
  assert.deepEqual(diagnostic(rejected, 'forced-value-override'), {
    code: 'forced-value-override',
    key: 'delivery.branchPrefix',
    raw: 'Effective-Flow/x',
    forced: '',
  });
});

// ---------------------------------------------------------------------------------------------
// Steps 1 and 2: marker and scan

test('step 1/2: a tracked visibility hidden row is reported and ignored, and the run stays standard', async (t) => {
  const { root } = repository(t);
  write(root, SETUP_ADR, setupDocument({ visibility: 'hidden', 'plan.dir': 'docs/plan' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.visibility, 'standard');
  assert.equal(data.values['plan.dir'].value, 'docs/plan', 'no hidden forced value applies');
  assert.deepEqual(diagnostic(data, 'tracked-hidden-ignored'), {
    code: 'tracked-hidden-ignored',
    path: join(root, SETUP_ADR),
  });
});

test('step 1: the AGENTS.md marker resolves an ADR at any path', async (t) => {
  const { root } = plainDirectory(t);
  write(root, 'AGENTS.md', '# Agents\n\n**Effective Flow project setup:** `config/setup.md`\n');
  write(root, join('config', 'setup.md'), setupDocument({ 'plan.dir': 'plans' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.source.step, 1);
  assert.equal(data.source.path, join(root, 'config', 'setup.md'));
  assert.equal(data.source.legacyMarker, false);
  assert.equal(data.values['plan.dir'].value, 'plans');
});

test('step 1: a dead marker is reported and resolution falls through to the scan', async (t) => {
  const { root } = plainDirectory(t);
  write(root, 'AGENTS.md', '**Effective Flow project setup:** docs/adr/gone.md\n');
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'scanned' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.source.step, 2);
  assert.equal(data.values['plan.dir'].value, 'scanned');
  assert.deepEqual(diagnostic(data, 'dead-marker'), {
    code: 'dead-marker',
    markerFile: join(root, 'AGENTS.md'),
    path: join(root, 'docs', 'adr', 'gone.md'),
    reason: 'missing',
  });

  // A marker target without a canonical envelope is just as dead.
  write(root, join('docs', 'adr', 'gone.md'), '# Not a setup ADR\n');
  const noEnvelope = await resolved({ cwd: root, tool: 'build' });
  assert.equal(diagnostic(noEnvelope, 'dead-marker').reason, 'no-envelope');
});

// Invariant: a setup marker inside an HTML comment is inactive, so a commented-out marker never
// selects its target (even a valid one) and the step-2 scan decides the source.
test('step 1: a marker inside an HTML comment is ignored and the scan decides', async (t) => {
  const { root } = plainDirectory(t);
  const marker = '**Effective Flow project setup:** docs/adr/other.md';
  write(root, 'AGENTS.md', `# Agents\n\n<!--\n${marker}\n-->\n`);
  write(root, join('docs', 'adr', 'other.md'), setupDocument({ 'plan.dir': 'commented' }));
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'scanned' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.source.step, 2);
  assert.equal(data.source.path, join(root, SETUP_ADR));
  assert.equal(data.values['plan.dir'].value, 'scanned');
  for (const code of ['dead-marker', 'legacy-marker', 'marker-divergence']) {
    assert.ok(!codes(data).includes(code), `${code} is not reported for a commented marker`);
  }
  assert.deepEqual(parseSetupMarkers(`<!-- ${marker} -->\n`), []);
  assert.deepEqual(parseSetupMarkers(`<!--\n${marker}\n-->\n`), []);
});

test('step 1: the legacy Firmo marker spelling is recognized and reported', async (t) => {
  const { root } = plainDirectory(t);
  write(root, 'AGENTS.md', '**Firmo project setup:** [setup](docs/legacy.md)\n');
  write(root, join('docs', 'legacy.md'), setupDocument({ 'plan.dir': 'legacy' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.source.step, 1);
  assert.equal(data.source.legacyMarker, true);
  assert.equal(data.values['plan.dir'].value, 'legacy');
  assert.deepEqual(diagnostic(data, 'legacy-marker'), {
    code: 'legacy-marker',
    markerFile: join(root, 'AGENTS.md'),
  });
});

test('step 1: AGENTS.md wins over CLAUDE.md and a diverging marker is reported', async (t) => {
  const { root } = plainDirectory(t);
  write(root, 'AGENTS.md', '**Effective Flow project setup:** docs/a.md\n');
  write(root, 'CLAUDE.md', '**Effective Flow project setup:** docs/b.md\n');
  write(root, join('docs', 'a.md'), setupDocument({ 'plan.dir': 'a' }));
  write(root, join('docs', 'b.md'), setupDocument({ 'plan.dir': 'b' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.values['plan.dir'].value, 'a');
  assert.deepEqual(diagnostic(data, 'marker-divergence'), {
    code: 'marker-divergence',
    paths: ['docs/a.md', 'docs/b.md'],
  });
});

test('step 2: the legacy slug matches and is reported', async (t) => {
  const { root } = plainDirectory(t);
  write(root, join('docs', 'adr', 'firmo-project-setup.md'), setupDocument({ 'plan.dir': 'old' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.source.step, 2);
  assert.equal(data.source.legacySlug, true);
  assert.equal(data.values['plan.dir'].value, 'old');
  assert.deepEqual(diagnostic(data, 'legacy-slug'), {
    code: 'legacy-slug',
    path: join(root, 'docs', 'adr', 'firmo-project-setup.md'),
  });
});

test('step 2: a numeric 0002- prefix matches and is marked prefixed', async (t) => {
  const { root } = plainDirectory(t);
  const path = write(
    root,
    join('docs', 'decisions', '0002-effective-flow-project-setup.md'),
    setupDocument({ 'plan.dir': 'numbered' }),
  );
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.source.step, 2);
  assert.equal(data.source.path, path);
  assert.equal(data.source.prefixed, true);
  assert.equal(data.source.legacySlug, false);
});

test('step 2: a stem match without a canonical envelope is no match', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, '# Effective Flow project setup\n\nNo table here.\n');
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.source.step, 4);
});

test('step 2: a several-match tie lists every matching path with writerStop and falls through', async (t) => {
  const { root } = plainDirectory(t);
  const paths = [
    write(root, join('docs', 'adr', '0002-effective-flow-project-setup.md'), setupDocument({})),
    write(root, join('docs', 'adr', '0001-effective-flow-project-setup.md'), setupDocument({})),
    write(root, join('docs', 'adr', 'firmo-project-setup.md'), setupDocument({})),
  ];
  const data = await resolved({ cwd: root, tool: 'setup' });
  assert.equal(data.source.step, 4, 'the tie is never resolved by picking one');
  assert.deepEqual(diagnostic(data, 'several-match'), {
    code: 'several-match',
    paths: [...paths].sort(),
    writerStop: true,
  });
});

test('step 2: ranking prefers the current slug first, then an unprefixed stem within one slug', async (t) => {
  const { root } = plainDirectory(t);
  const adr = (name, plan) =>
    write(root, join('docs', 'adr', name), setupDocument({ 'plan.dir': plan }));
  // A prefixed current slug beats an unprefixed legacy slug: one ordered comparison, not two.
  adr('0001-effective-flow-project-setup.md', 'prefixed-current');
  adr('firmo-project-setup.md', 'legacy');
  let data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.values['plan.dir'].value, 'prefixed-current');
  assert.ok(!codes(data).includes('several-match'));

  adr('effective-flow-project-setup.md', 'current');
  data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.values['plan.dir'].value, 'current');
  assert.equal(data.source.prefixed, false);

  assert.deepEqual(classifySetupStem('0003_firmo-project-setup.md'), {
    legacySlug: true,
    prefixed: true,
  });
  assert.equal(classifySetupStem('effective-flow-project-setup.txt'), null);
  assert.equal(
    compareSetupCandidates(
      { legacySlug: false, prefixed: true },
      { legacySlug: true, prefixed: false },
    ),
    -1,
  );
});

// ---------------------------------------------------------------------------------------------
// Table encoding

test('encoding: the English and the German envelope both resolve and report their language', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'en' }));
  assert.equal((await resolved({ cwd: root, tool: 'build' })).source.language, 'en');
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'de' }, { language: 'de' }));
  const german = await resolved({ cwd: root, tool: 'build' });
  assert.equal(german.source.language, 'de');
  assert.equal(german.values['plan.dir'].value, 'de');
});

test('encoding: a mixed heading/header pair is no envelope', () => {
  const mixed = '## Configuration\n\n| Schlüssel | Wert |\n| --- | --- |\n| plan.dir | x |\n';
  assert.equal(parseConfigurationDocument(mixed).envelope, null);
});

test('encoding: fenced rows are ignored, CRLF and a BOM are tolerated, and \\| is a literal pipe', () => {
  const text =
    '﻿# Setup\r\n\r\n```markdown\r\n## Configuration\r\n\r\n| Key | Value |\r\n| --- | --- |\r\n| fenced | yes |\r\n```\r\n\r\n## Configuration\r\n\r\n| Key | Value |\r\n| --- | --- |\r\n| a.b | x \\| y |\r\n';
  const { envelope, envelopeCount } = parseConfigurationDocument(text);
  assert.equal(envelopeCount, 1);
  // `line` is the row's original text after the CRLF split: escaped, untrimmed, without the `\r`.
  assert.deepEqual(envelope.rows, [
    { key: 'a.b', raw: 'x | y', cellCount: 2, line: '| a.b | x \\| y |' },
  ]);
  assert.deepEqual(
    parseSetupMarkers('```\n**Effective Flow project setup:** fenced.md\n```\n'),
    [],
  );
});

// Invariant: a UTF-8 BOM is stripped before line classification, so a configuration heading on the
// very first line of the file still opens the envelope (a BOM-prefixed line is no ATX heading).
test('encoding: a BOM directly before a first-line ## Configuration heading still opens the envelope', () => {
  const text = '\uFEFF## Configuration\n\n| Key | Value |\n| --- | --- |\n| plan.dir | bom |\n';
  const { envelope, envelopeCount } = parseConfigurationDocument(text);
  assert.equal(envelopeCount, 1);
  assert.equal(envelope.language, 'en');
  assert.deepEqual(envelope.rows, [
    { key: 'plan.dir', raw: 'bom', cellCount: 2, line: '| plan.dir | bom |' },
  ]);
});

// Invariant: an HTML comment that opens on a line before the heading and closes on the last row
// line hides that whole envelope: the live envelope after it is the first one, and it is no
// duplicate.
test('encoding: an envelope inside an HTML comment closing on its last row is no envelope', async (t) => {
  const { root } = plainDirectory(t);
  const commented =
    '<!-- Draft kept for reference:\n## Configuration\n\n| Key | Value |\n| --- | --- |\n| plan.dir | commented |\n| review.profile | deep | -->';
  write(
    root,
    SETUP_ADR,
    `# Effective Flow project setup\n\n## Status\n\nActive\n\n${commented}\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n| plan.dir | live |\n`,
  );
  const data = await resolved({ cwd: root, tool: 'setup' });
  assert.equal(data.source.step, 2);
  assert.equal(data.values['plan.dir'].value, 'live');
  assert.equal(diagnostic(data, 'duplicate-envelope'), undefined);
  assert.deepEqual(data.source.rows, [{ key: 'plan.dir', line: '| plan.dir | live |' }]);
});

// Invariant: a multi-line HTML comment (opener and closer on their own lines) hides an envelope
// inside it, and a fence opener inside an open comment opens no fence that could swallow the
// live envelope after the comment.
test('encoding: a multi-line HTML comment hides a whole envelope and opens no fence', () => {
  const header = '## Configuration\n\n| Key | Value |\n| --- | --- |\n';
  const live = `${header}| plan.dir | live |\n`;
  const liveRows = [{ key: 'plan.dir', raw: 'live', cellCount: 2, line: '| plan.dir | live |' }];
  const commented = parseConfigurationDocument(
    `# Setup\n\n<!--\n${header}| plan.dir | commented |\n-->\n\n${live}`,
  );
  assert.equal(commented.envelopeCount, 1);
  assert.deepEqual(commented.envelope.rows, liveRows);

  const fenceInComment = parseConfigurationDocument(`# Setup\n\n<!--\n\`\`\`text\n-->\n\n${live}`);
  assert.equal(fenceInComment.envelopeCount, 1);
  assert.deepEqual(fenceInComment.envelope.rows, liveRows);
});

// Invariant: fence handling takes precedence over comments, so a `<!--` inside a fenced code
// block opens no comment and never hides the live envelope after the fence.
test('encoding: an HTML comment opener inside a fenced code block hides nothing', () => {
  const text =
    '# Setup\n\n```html\n<!-- an unterminated comment in an example\n```\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n| plan.dir | live |\n';
  const { envelope, envelopeCount } = parseConfigurationDocument(text);
  assert.equal(envelopeCount, 1);
  assert.deepEqual(envelope.rows, [
    { key: 'plan.dir', raw: 'live', cellCount: 2, line: '| plan.dir | live |' },
  ]);
});

test('encoding: a second envelope is reported and only the first is read', async (t) => {
  const { root } = plainDirectory(t);
  write(
    root,
    SETUP_ADR,
    `${setupDocument({ 'plan.dir': 'first' })}\n## Configuration\n\n| Key | Value |\n| --- | --- |\n| plan.dir | second |\n`,
  );
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.values['plan.dir'].value, 'first');
  assert.deepEqual(diagnostic(data, 'duplicate-envelope'), {
    code: 'duplicate-envelope',
    path: join(root, SETUP_ADR),
  });
});

test('encoding: a superseded status is reported and matching is unchanged', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'x' }, { status: 'Superseded' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.source.step, 2);
  assert.ok(codes(data).includes('adr-superseded'));
});

test('encoding: the legacy (leer) token reads as an empty list and is reported', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'skills.exclude': '(leer)' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.deepEqual(data.values['skills.exclude'], {
    state: 'set',
    value: [],
    raw: '(leer)',
    items: [],
    source: 'adr',
  });
  assert.deepEqual(diagnostic(data, 'legacy-empty-token'), {
    code: 'legacy-empty-token',
    key: 'skills.exclude',
  });
});

test('encoding: (empty) reads as an empty list and a filled list carries its items', async (t) => {
  const { root } = plainDirectory(t);
  write(
    root,
    SETUP_ADR,
    setupDocument({ 'skills.exclude': '(empty)', 'skills.include': 'humanizer, distill' }),
  );
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.deepEqual(data.values['skills.exclude'].value, []);
  assert.deepEqual(data.values['skills.include'].items, ['humanizer', 'distill']);
  assert.equal(data.values['skills.include'].value, 'humanizer, distill');
  assert.ok(!codes(data).includes('legacy-empty-token'));
});

test('encoding: an explicit null row and a missing row are never conflated', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'applyReview.defaultCommitStrategy': 'null' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.deepEqual(data.values['applyReview.defaultCommitStrategy'], {
    state: 'set',
    value: null,
    raw: 'null',
    items: [],
    source: 'adr',
  });
  // A missing key is absent: the core carries no default.
  assert.equal(Object.hasOwn(data.values, 'delivery.completion'), false);
});

test('encoding: duplicate rows of one key are invalid and no row is chosen', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'review.profile': rowsOf('deep', 'focused') }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.deepEqual(data.values['review.profile'], {
    state: 'invalid',
    value: null,
    raw: null,
    items: [],
    source: 'adr',
  });
  assert.deepEqual(diagnostic(data, 'ambiguous-key'), {
    code: 'ambiguous-key',
    key: 'review.profile',
    count: 2,
  });
});

test('encoding: unknown and legacy keys stay in values so the setup rewrite loses nothing', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'plan.markerLanguage': 'de', 'custom.key': 'x' }));
  const data = await resolved({ cwd: root, tool: 'setup' });
  assert.equal(data.values['plan.markerLanguage'].value, 'de');
  assert.equal(data.values['custom.key'].value, 'x');
});

// ---------------------------------------------------------------------------------------------
// Lossless row carryover
//
// Invariant: setup rewrites the whole configuration table and promises to carry every unknown or
// unasked row over byte-for-byte. `data.values[*].raw` is trimmed and has `\|` unescaped, so it
// cannot reproduce the original row; the resolver therefore reports every body row of the resolved
// (first) envelope as its exact original `line` in `data.source.rows`, in document order. A row the
// resolver cannot represent as a value (an empty key) is kept there and reported as
// `unrepresentable-row` instead of being dropped silently, and `visibility` passes the same
// structural validation as every other key. Reader-facing `data.values` stays unchanged.

// A project setup ADR whose configuration table body is given as literal lines.
function rawSetupDocument(bodyLines) {
  return `# Effective Flow project setup\n\n## Status\n\nActive\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n${bodyLines.join('\n')}\n`;
}

test('rows: data.source.rows carries every row as its exact original line, escapes and spacing included', async (t) => {
  const { root } = plainDirectory(t);
  const escaped = '| plan.dir | a\\|b |';
  const spaced = '|  review.profile   |  deep  |  ';
  write(root, SETUP_ADR, rawSetupDocument([escaped, spaced]));
  const data = await resolved({ cwd: root, tool: 'setup' });
  assert.equal(data.source.step, 2);
  // Reader-facing values are unchanged: trimmed, with the escaped pipe decoded.
  assert.deepEqual(data.values['plan.dir'], {
    state: 'set',
    value: 'a|b',
    raw: 'a|b',
    items: ['a|b'],
    source: 'adr',
  });
  assert.deepEqual(data.values['review.profile'], {
    state: 'set',
    value: 'deep',
    raw: 'deep',
    items: ['deep'],
    source: 'adr',
  });
  // The carryover source is the untouched line, never a re-encoding of `raw`.
  assert.deepEqual(data.source.rows, [
    { key: 'plan.dir', line: escaped },
    { key: 'review.profile', line: spaced },
  ]);
});

test('rows: an empty-key row is reported as unrepresentable-row, kept in data.source.rows, and never a value', async (t) => {
  const { root } = plainDirectory(t);
  const orphan = '|  | orphan |';
  const text = rawSetupDocument(['| plan.dir | x |', orphan, '| review.profile | deep |']);
  write(root, SETUP_ADR, text);

  const [, parsedOrphan] = parseConfigurationDocument(text).envelope.rows;
  assert.equal(parsedOrphan?.key, '', 'the parser keeps the empty-key row instead of dropping it');
  assert.equal(parsedOrphan?.line, orphan);

  const data = await resolved({ cwd: root, tool: 'setup' });
  assert.ok(DIAGNOSTIC_CODES.includes('unrepresentable-row'));
  assert.deepEqual(
    data.diagnostics.filter((entry) => entry.code === 'unrepresentable-row'),
    [{ code: 'unrepresentable-row', reason: 'empty-key', line: orphan }],
  );
  assert.deepEqual(data.source.rows, [
    { key: 'plan.dir', line: '| plan.dir | x |' },
    { key: '', line: orphan },
    { key: 'review.profile', line: '| review.profile | deep |' },
  ]);
  assert.equal(Object.hasOwn(data.values, ''), false, 'an empty-key row never becomes a value');
  assert.equal(data.values['plan.dir'].value, 'x');
  assert.equal(data.values['review.profile'].value, 'deep');
});

test('rows: visibility passes the same structural validation as every other key', async (t) => {
  const { root } = plainDirectory(t);
  const visibilityDiagnostics = (data, code) =>
    data.diagnostics.filter((entry) => entry.code === code && entry.key === 'visibility');

  // Two rows: exactly one ambiguous-key, never a second one from the owned-key check.
  write(root, SETUP_ADR, setupDocument({ visibility: rowsOf('standard', 'standard') }));
  const duplicated = await resolved({ cwd: root, tool: 'build' });
  assert.deepEqual(visibilityDiagnostics(duplicated, 'ambiguous-key'), [
    { code: 'ambiguous-key', key: 'visibility', count: 2 },
  ]);
  assert.equal(duplicated.values.visibility, undefined);

  // A single well-formed row with an unknown value keeps its value diagnostic.
  write(root, SETUP_ADR, setupDocument({ visibility: 'bogus' }));
  const unknown = await resolved({ cwd: root, tool: 'build' });
  assert.deepEqual(visibilityDiagnostics(unknown, 'invalid-value'), [
    { code: 'invalid-value', key: 'visibility', raw: 'bogus' },
  ]);
  assert.equal(unknown.values.visibility, undefined);

  // A wrong cell count is the structural cell-count diagnostic, and the only one for visibility.
  write(root, SETUP_ADR, rawSetupDocument(['| visibility | standard | extra |']));
  const malformed = await resolved({ cwd: root, tool: 'build' });
  assert.deepEqual(visibilityDiagnostics(malformed, 'invalid-value'), [
    { code: 'invalid-value', key: 'visibility', raw: null, reason: 'cell-count' },
  ]);
  assert.equal(malformed.values.visibility, undefined);
});

test('rows: data.source.rows lists the first envelope for a table source and is null for JSON or no source', async (t) => {
  const { root } = repository(t);
  // Step 4: no source.
  const none = await resolved({ cwd: root, tool: 'setup' });
  assert.equal(none.source.step, 4);
  assert.equal(none.source.rows, null);

  // Step 3: transitional JSON has no original table lines.
  const json = write(root, join('.effective-flow', 'config.json'), '{"plan":{"dir":"json"}}');
  const transitional = await resolved({ cwd: root, tool: 'setup' });
  assert.equal(transitional.source.step, 3);
  assert.equal(transitional.source.rows, null);
  rmSync(json);

  // Step 2: only the rows of the first envelope, which is the one the values come from.
  write(
    root,
    SETUP_ADR,
    `${setupDocument({ 'plan.dir': 'first' })}\n## Configuration\n\n| Key | Value |\n| --- | --- |\n| plan.dir | second |\n`,
  );
  const table = await resolved({ cwd: root, tool: 'setup' });
  assert.equal(table.source.step, 2);
  assert.deepEqual(table.source.rows, [{ key: 'plan.dir', line: '| plan.dir | first |' }]);

  // Step 0: the hidden local file is a table source too.
  write(root, LOCAL_SETUP, setupDocument({ visibility: 'hidden', 'review.profile': 'deep' }));
  const hidden = await resolved({ cwd: root, tool: 'build' });
  assert.equal(hidden.source.step, 0);
  assert.deepEqual(hidden.source.rows, [
    { key: 'visibility', line: '| visibility | hidden |' },
    { key: 'review.profile', line: '| review.profile | deep |' },
  ]);
});

// Invariant: every configuration key, including one named like an Object.prototype member
// (`__proto__`, `constructor`, `prototype`), is an own enumerable entry of `values`, so the setup
// rewrite loses no row; such a key never replaces the prototype of `values` or touches
// Object.prototype.
test('encoding: a __proto__, constructor or prototype key is an own values entry and replaces no prototype', async (t) => {
  const { root } = plainDirectory(t);
  // Computed keys: a literal `__proto__: 'x'` would set the literal's prototype and write no row.
  write(
    root,
    SETUP_ADR,
    setupDocument({ ['__proto__']: 'x', ['constructor']: 'c', ['prototype']: 'p' }),
  );
  const data = await resolved({ cwd: root, tool: 'setup' });
  assert.equal(Object.getPrototypeOf(data.values), Object.prototype);
  assert.equal(Object.getPrototypeOf({}), Object.prototype);
  assert.equal(Object.hasOwn(Object.prototype, 'state'), false);
  assert.equal(Object.hasOwn(Object.prototype, 'value'), false);
  assert.equal({}.state, undefined);
  assert.ok(Object.hasOwn(data.values, '__proto__'), 'the __proto__ row is an own entry');
  assert.ok(Object.keys(data.values).includes('__proto__'), 'the __proto__ row is enumerable');
  assert.deepEqual(Object.getOwnPropertyDescriptor(data.values, '__proto__')?.value, {
    state: 'set',
    value: 'x',
    raw: 'x',
    items: ['x'],
    source: 'adr',
  });
  for (const [key, cell] of [
    ['constructor', 'c'],
    ['prototype', 'p'],
  ]) {
    assert.ok(Object.hasOwn(data.values, key), `the ${key} row is an own entry`);
    assert.deepEqual(data.values[key], {
      state: 'set',
      value: cell,
      raw: cell,
      items: [cell],
      source: 'adr',
    });
  }
});

// ---------------------------------------------------------------------------------------------
// Owned keys

test('owned key: the fast flag is enabled only by the literal true', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'executionProfiles.fast.enabled': 'true' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.values['executionProfiles.fast.enabled'].profile, 'enabled');
  assert.equal(data.values['executionProfiles.fast.enabled'].value, true);
});

test('owned key: the fast flag is disabled by literal false and by a missing row', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'executionProfiles.fast.enabled': 'false' }));
  const off = await resolved({ cwd: root, tool: 'build' });
  assert.equal(off.values['executionProfiles.fast.enabled'].profile, 'disabled');
  assert.equal(off.values['executionProfiles.fast.enabled'].state, 'set');
  write(root, SETUP_ADR, setupDocument({}));
  const missing = await resolved({ cwd: root, tool: 'build' });
  assert.deepEqual(missing.values['executionProfiles.fast.enabled'], {
    state: 'unset',
    profile: 'disabled',
  });
});

test('owned key: a malformed or ambiguous fast flag is invalid and fails closed', async (t) => {
  const { root } = plainDirectory(t);
  for (const raw of ['True', '"true"', 'yes']) {
    write(root, SETUP_ADR, setupDocument({ 'executionProfiles.fast.enabled': raw }));
    const data = await resolved({ cwd: root, tool: 'build' });
    const entry = data.values['executionProfiles.fast.enabled'];
    assert.equal(entry.state, 'invalid', raw);
    assert.equal(entry.profile, 'invalid', raw);
    assert.deepEqual(diagnostic(data, 'invalid-value'), {
      code: 'invalid-value',
      key: 'executionProfiles.fast.enabled',
      raw,
    });
  }
  write(
    root,
    SETUP_ADR,
    setupDocument({ 'executionProfiles.fast.enabled': rowsOf('true', 'true') }),
  );
  const duplicate = await resolved({ cwd: root, tool: 'build' });
  assert.equal(duplicate.values['executionProfiles.fast.enabled'].profile, 'invalid');
  assert.ok(codes(duplicate).includes('ambiguous-key'));
});

test('owned key: delivery.prReview is invalid outside ask|always|off and unset when missing', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'delivery.prReview': 'sometimes' }));
  const invalid = await resolved({ cwd: root, tool: 'build' });
  assert.equal(invalid.values['delivery.prReview'].state, 'invalid');
  assert.deepEqual(diagnostic(invalid, 'invalid-value'), {
    code: 'invalid-value',
    key: 'delivery.prReview',
    raw: 'sometimes',
  });
  write(root, SETUP_ADR, setupDocument({ 'delivery.prReview': 'always' }));
  assert.equal(
    (await resolved({ cwd: root, tool: 'build' })).values['delivery.prReview'].value,
    'always',
  );
  write(root, SETUP_ADR, setupDocument({}));
  const unset = await resolved({ cwd: root, tool: 'build' });
  assert.deepEqual(unset.values['delivery.prReview'], { state: 'unset' });
});

test('owned key: tracker.externalStartedState and externalDoneState are returned unvalidated', async (t) => {
  const { root } = plainDirectory(t);
  write(
    root,
    SETUP_ADR,
    setupDocument({
      'tracker.externalStartedState': 'state-123 ?!',
      'tracker.externalDoneState': 'null',
    }),
  );
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.values['tracker.externalStartedState'].value, 'state-123 ?!');
  assert.equal(data.values['tracker.externalDoneState'].value, null);
  assert.deepEqual(
    data.diagnostics.filter((entry) => entry.code === 'invalid-value'),
    [],
  );
});

// ---------------------------------------------------------------------------------------------
// Retired rows

// The test oracle for the successor sets, written out independently of the core's table: which
// retired rows of the sample each tool (mode) must stop on when the successor is absent.
const RETIRED_SAMPLE = Object.freeze({
  'worktree.baseBranch': 'delivery.baseBranch',
  'worktree.branchPrefix': 'delivery.branchPrefix',
  'worktree.completion': 'delivery.completion',
  'prReview.bots': 'mergeGate.bots',
  'prReview.botWaitMinutes': 'mergeGate.botWaitMinutes',
  'prReview.maxRounds': 'mergeGate.maxRounds',
});
const DELIVERY_ALL = ['worktree.baseBranch', 'worktree.branchPrefix', 'worktree.completion'];
const DELIVERY_BASE_PREFIX = ['worktree.baseBranch', 'worktree.branchPrefix'];
const RETIRED_CASES = [
  { tool: 'build', stops: DELIVERY_ALL },
  { tool: 'fix', stops: DELIVERY_ALL },
  { tool: 'docs', stops: DELIVERY_ALL },
  { tool: 'refactor', stops: DELIVERY_ALL },
  { tool: 'maintain', stops: DELIVERY_ALL },
  // deliver reads `delivery.completion`, yet a lone legacy completion row only reports (#914).
  { tool: 'deliver', stops: DELIVERY_BASE_PREFIX, reports: ['worktree.completion'] },
  { tool: 'apply-issues', stops: DELIVERY_BASE_PREFIX },
  { tool: 'issue-buddy', stops: DELIVERY_BASE_PREFIX },
  { tool: 'autopilot', stops: DELIVERY_BASE_PREFIX },
  { tool: 'apply-review', mode: 'remote', stops: DELIVERY_BASE_PREFIX },
  { tool: 'apply-review', mode: 'local', stops: [] },
  { tool: 'pr', stops: ['worktree.baseBranch'] },
  { tool: 'foundation', stops: ['worktree.baseBranch'] },
  { tool: 'iterate', mode: 'local', stops: ['worktree.baseBranch'] },
  { tool: 'iterate', mode: 'pr', stops: ['prReview.bots', 'prReview.botWaitMinutes'] },
  {
    tool: 'merge-gate',
    stops: ['prReview.bots', 'prReview.botWaitMinutes', 'prReview.maxRounds'],
  },
  { tool: 'retro', stops: [] },
  { tool: 'focus', stops: [] },
  { tool: 'plan', stops: [], unknown: true },
];

test('retired rows: the oracle covers every tool and mode the core names', () => {
  const covered = new Set(RETIRED_CASES.map((entry) => `${entry.tool}:${entry.mode ?? ''}`));
  for (const entry of SUCCESSOR_SETS) {
    assert.ok(covered.has(`${entry.tool}:${entry.mode ?? ''}`), `${entry.tool} ${entry.mode}`);
  }
  assert.ok(SUCCESSOR_SET_TOOLS.includes('setup'));
});

for (const { tool, mode, stops, reports = [], unknown = false } of RETIRED_CASES) {
  const label = mode ? `${tool} (${mode})` : tool;
  test(`retired rows for ${label}: a set successor absent stops, present reports, and others stay inert`, async (t) => {
    const { root } = plainDirectory(t);
    const input = mode ? { cwd: root, tool, mode } : { cwd: root, tool };
    const retiredRows = Object.fromEntries(Object.keys(RETIRED_SAMPLE).map((key) => [key, 'old']));
    for (const present of [false, true]) {
      const successorRows = present
        ? Object.fromEntries(Object.values(RETIRED_SAMPLE).map((key) => [key, 'new']))
        : {};
      write(root, SETUP_ADR, setupDocument({ ...retiredRows, ...successorRows }));
      const data = await resolved(input);
      assert.deepEqual(
        data.retired.map((entry) => entry.key),
        Object.keys(RETIRED_SAMPLE),
      );
      for (const entry of data.retired) {
        const expected = reports.includes(entry.key)
          ? 'report'
          : stops.includes(entry.key)
            ? present
              ? 'report'
              : 'stop'
            : 'none';
        assert.equal(entry.action, expected, `${label} ${entry.key} present=${present}`);
        assert.equal(entry.successor, RETIRED_SAMPLE[entry.key]);
        assert.equal(entry.successorPresent, present);
        assert.equal(Object.hasOwn(entry, 'raw'), false, 'only setup receives a retired raw value');
        assert.equal(Object.hasOwn(entry, 'line'), false, 'only setup receives a retired line');
        assert.equal(
          Object.hasOwn(data.values, entry.key),
          false,
          'a retired row is never a value',
        );
      }
      assert.equal(codes(data).includes('unknown-tool'), unknown);
    }
  });
}

test('retro and focus are known read-only callers: each resolves configured values, acts on no retired row, and carries no unknown-tool', async (t) => {
  const { root } = plainDirectory(t);
  write(
    root,
    SETUP_ADR,
    setupDocument({
      'language.chat': 'de',
      'skills.include': 'humanizer, distill',
      'worktree.baseBranch': 'main',
      'prReview.bots': 'copilot',
    }),
  );
  for (const tool of ['retro', 'focus']) {
    const data = await resolved({ cwd: root, tool });
    assert.equal(data.values['language.chat'].value, 'de', tool);
    assert.deepEqual(data.values['skills.include'].items, ['humanizer', 'distill'], tool);
    for (const key of ['worktree.baseBranch', 'prReview.bots']) {
      const entry = data.retired.find((row) => row.key === key);
      assert.equal(entry?.action, 'none', `${tool} ${key}`);
    }
    assert.equal(codes(data).includes('unknown-tool'), false, tool);
  }
});

// Invariant (#914, deliver's local completion): a lone legacy `worktree.completion` row only reports
// for deliver, naming its successor `delivery.completion` for setup's migration, and never stops a
// forge delivery; its value never becomes `delivery.completion`, so deliver's local-merge path is
// selected only by the migrated `delivery.completion = merge` row.
test('retired rows: deliver reports worktree.completion and never stops on it', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'worktree.completion': 'merge' }));
  const data = await resolved({ cwd: root, tool: 'deliver' });
  assert.deepEqual(data.retired, [
    {
      key: 'worktree.completion',
      successor: 'delivery.completion',
      successorPresent: false,
      action: 'report',
    },
  ]);
  assert.equal(
    Object.hasOwn(data.values, 'delivery.completion'),
    false,
    'the legacy row never selects a completion path',
  );

  write(
    root,
    SETUP_ADR,
    setupDocument({ 'worktree.completion': 'merge', 'delivery.completion': 'merge' }),
  );
  const migrated = await resolved({ cwd: root, tool: 'deliver' });
  assert.equal(migrated.values['delivery.completion'].value, 'merge');
  assert.deepEqual(
    migrated.retired.map(({ key, action }) => [key, action]),
    [['worktree.completion', 'report']],
  );
});

test('retired rows: setup is exempt and receives each raw value and original line to carry over', async (t) => {
  const { root } = plainDirectory(t);
  write(
    root,
    SETUP_ADR,
    setupDocument({ 'worktree.baseBranch': 'origin/main', 'prReview.maxRounds': '3' }),
  );
  const data = await resolved({ cwd: root, tool: 'setup' });
  assert.deepEqual(data.retired, [
    {
      key: 'worktree.baseBranch',
      successor: 'delivery.baseBranch',
      successorPresent: false,
      action: 'none',
      raw: 'origin/main',
      line: '| worktree.baseBranch | origin/main |',
    },
    {
      key: 'prReview.maxRounds',
      successor: 'mergeGate.maxRounds',
      successorPresent: false,
      action: 'none',
      raw: '3',
      line: '| prReview.maxRounds | 3 |',
    },
  ]);
  assert.ok(!codes(data).includes('unknown-tool'));
});

test('flow-upgrade resolves retired rows with the same repair metadata as setup', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'worktree.baseBranch': 'origin/main' }));
  const setup = await resolved({ cwd: root, tool: 'setup' });
  const upgrade = await resolved({ cwd: root, tool: 'flow-upgrade' });
  assert.deepEqual(upgrade.retired, setup.retired);
  assert.equal(upgrade.retired[0].raw, 'origin/main');
  assert.equal(upgrade.retired[0].action, 'none');
  assert.ok(!codes(upgrade).includes('unknown-tool'));
});

test('retired rows: iterate resolves delivery.baseBranch only in local mode and the bot keys only in PR mode', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'worktree.baseBranch': 'main', 'prReview.bots': 'bot' }));
  const local = await resolved({ cwd: root, tool: 'iterate', mode: 'local' });
  assert.deepEqual(
    local.retired.map((entry) => entry.action),
    ['stop', 'none'],
  );
  const pr = await resolved({ cwd: root, tool: 'iterate', mode: 'pr' });
  assert.deepEqual(
    pr.retired.map((entry) => entry.action),
    ['none', 'stop'],
  );
});

test('retired rows: a login-keyed prReview.bots subkey matches its successor across one trailing [bot]', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'prReview.bots.reviewer[bot].trigger': '/review' }));
  const absent = await resolved({ cwd: root, tool: 'iterate', mode: 'pr' });
  assert.deepEqual(absent.retired, [
    {
      key: 'prReview.bots.reviewer[bot].trigger',
      successor: 'mergeGate.bots.reviewer[bot].trigger',
      successorPresent: false,
      action: 'stop',
      conditional: 'reviewer-resolved',
      login: 'reviewer[bot]',
      normalizedLogin: 'reviewer',
    },
  ]);
  write(
    root,
    SETUP_ADR,
    setupDocument({
      'prReview.bots.reviewer[bot].trigger': '/review',
      'mergeGate.bots.reviewer.trigger': '/review',
    }),
  );
  const present = await resolved({ cwd: root, tool: 'merge-gate' });
  assert.equal(present.retired[0].successorPresent, true);
  assert.equal(present.retired[0].action, 'report');
  // A different subkey of the same reviewer is not the successor.
  write(
    root,
    SETUP_ADR,
    setupDocument({
      'prReview.bots.reviewer.check': 'ci',
      'mergeGate.bots.reviewer.trigger': '/review',
    }),
  );
  const otherSub = await resolved({ cwd: root, tool: 'merge-gate' });
  assert.equal(otherSub.retired[0].action, 'stop');
});

// Invariant: a retired row passes the same structural validation as every other row except
// `visibility` (a wrong cell count is `invalid-value`/`cell-count`, two or more rows of one key
// are `ambiguous-key`), and `retired` holds exactly one entry per retired key. An invalid retired
// row keeps the action a well-formed one gets, so invalidity never downgrades a stop to none, and
// setup receives state 'invalid' with no raw value, so it asks its invalid-source question instead
// of migrating the row.

test('retired rows: setup gets a malformed retired row as invalid with no raw value or line, beside a well-formed one that keeps its raw and line', async (t) => {
  const { root } = plainDirectory(t);
  write(
    root,
    SETUP_ADR,
    setupDocument({ 'worktree.baseBranch': 'main | extra', 'prReview.maxRounds': '3' }),
  );
  const data = await resolved({ cwd: root, tool: 'setup' });
  assert.deepEqual(diagnostic(data, 'invalid-value'), {
    code: 'invalid-value',
    key: 'worktree.baseBranch',
    raw: null,
    reason: 'cell-count',
  });
  assert.deepEqual(data.retired, [
    {
      key: 'worktree.baseBranch',
      successor: 'delivery.baseBranch',
      successorPresent: false,
      action: 'none',
      state: 'invalid',
      raw: null,
      line: null,
    },
    {
      key: 'prReview.maxRounds',
      successor: 'mergeGate.maxRounds',
      successorPresent: false,
      action: 'none',
      raw: '3',
      line: '| prReview.maxRounds | 3 |',
    },
  ]);
  assert.equal(Object.hasOwn(data.values, 'worktree.baseBranch'), false);
  assert.equal(Object.hasOwn(data.values, 'prReview.maxRounds'), false);
});

test('retired rows: a malformed retired row for a non-setup tool keeps the successor-based action (fail closed: stop when the successor is absent)', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'worktree.baseBranch': 'main | extra' }));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.deepEqual(diagnostic(data, 'invalid-value'), {
    code: 'invalid-value',
    key: 'worktree.baseBranch',
    raw: null,
    reason: 'cell-count',
  });
  assert.deepEqual(data.retired, [
    {
      key: 'worktree.baseBranch',
      successor: 'delivery.baseBranch',
      successorPresent: false,
      action: 'stop',
      state: 'invalid',
    },
  ]);
  assert.equal(Object.hasOwn(data.values, 'worktree.baseBranch'), false);
});

test('retired rows: setup collapses duplicate rows of one retired key into one invalid entry with no raw value or line', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'worktree.baseBranch': rowsOf('main', 'develop') }));
  const data = await resolved({ cwd: root, tool: 'setup' });
  assert.deepEqual(diagnostic(data, 'ambiguous-key'), {
    code: 'ambiguous-key',
    key: 'worktree.baseBranch',
    count: 2,
  });
  assert.deepEqual(data.retired, [
    {
      key: 'worktree.baseBranch',
      successor: 'delivery.baseBranch',
      successorPresent: false,
      action: 'none',
      state: 'invalid',
      raw: null,
      line: null,
    },
  ]);
  assert.equal(Object.hasOwn(data.values, 'worktree.baseBranch'), false);
});

test('retired rows: duplicate rows of one retired key for a non-setup tool keep the successor-based action (fail closed: stop when the successor is absent, report when present)', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'worktree.baseBranch': rowsOf('main', 'develop') }));
  const absent = await resolved({ cwd: root, tool: 'build' });
  assert.deepEqual(diagnostic(absent, 'ambiguous-key'), {
    code: 'ambiguous-key',
    key: 'worktree.baseBranch',
    count: 2,
  });
  assert.deepEqual(absent.retired, [
    {
      key: 'worktree.baseBranch',
      successor: 'delivery.baseBranch',
      successorPresent: false,
      action: 'stop',
      state: 'invalid',
    },
  ]);
  assert.equal(Object.hasOwn(absent.values, 'worktree.baseBranch'), false);
  write(
    root,
    SETUP_ADR,
    setupDocument({
      'worktree.baseBranch': rowsOf('main', 'develop'),
      'delivery.baseBranch': 'main',
    }),
  );
  const present = await resolved({ cwd: root, tool: 'build' });
  assert.deepEqual(diagnostic(present, 'ambiguous-key'), {
    code: 'ambiguous-key',
    key: 'worktree.baseBranch',
    count: 2,
  });
  assert.deepEqual(present.retired, [
    {
      key: 'worktree.baseBranch',
      successor: 'delivery.baseBranch',
      successorPresent: true,
      action: 'report',
      state: 'invalid',
    },
  ]);
});

test('retired rows: duplicate prReview.maxRounds rows are one invalid entry for setup, merge-gate, and build, which keeps action none', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'prReview.maxRounds': rowsOf('3', '5') }));
  const expectedDiagnostic = { code: 'ambiguous-key', key: 'prReview.maxRounds', count: 2 };
  const base = {
    key: 'prReview.maxRounds',
    successor: 'mergeGate.maxRounds',
    successorPresent: false,
  };

  const setup = await resolved({ cwd: root, tool: 'setup' });
  assert.deepEqual(diagnostic(setup, 'ambiguous-key'), expectedDiagnostic);
  assert.deepEqual(setup.retired, [
    { ...base, action: 'none', state: 'invalid', raw: null, line: null },
  ]);

  const mergeGate = await resolved({ cwd: root, tool: 'merge-gate' });
  assert.deepEqual(diagnostic(mergeGate, 'ambiguous-key'), expectedDiagnostic);
  assert.deepEqual(mergeGate.retired, [{ ...base, action: 'stop', state: 'invalid' }]);

  // build does not resolve mergeGate.maxRounds: the diagnostic is still reported, the action is none.
  const build = await resolved({ cwd: root, tool: 'build' });
  assert.deepEqual(diagnostic(build, 'ambiguous-key'), expectedDiagnostic);
  assert.deepEqual(build.retired, [{ ...base, action: 'none', state: 'invalid' }]);
  for (const data of [setup, mergeGate, build]) {
    assert.equal(Object.hasOwn(data.values, 'prReview.maxRounds'), false);
  }
});

// Invariant: an escaped-pipe value of a retired row survives setup's in-place migration unchanged.
// `raw` is trimmed and has `\|` unescaped, so a successor row rebuilt from it can corrupt the
// table; setup therefore receives each well-formed retired row's exact original `line` (the same
// line `data.source.rows` reports for that key) next to `raw`. Only the exempt setup path receives
// either field.

test('retired rows: setup receives a retired worktree row with an escaped pipe as its exact original line; build and deliver receive neither line nor raw', async (t) => {
  const { root } = plainDirectory(t);
  const escaped = '|  worktree.baseBranch  | a\\|b  |';
  write(root, SETUP_ADR, rawSetupDocument([escaped]));

  const setup = await resolved({ cwd: root, tool: 'setup' });
  assert.deepEqual(setup.source.rows, [{ key: 'worktree.baseBranch', line: escaped }]);
  assert.deepEqual(setup.retired, [
    {
      key: 'worktree.baseBranch',
      successor: 'delivery.baseBranch',
      successorPresent: false,
      action: 'none',
      raw: 'a|b',
      line: escaped,
    },
  ]);
  assert.equal(
    setup.retired[0].line,
    setup.source.rows.find((row) => row.key === 'worktree.baseBranch').line,
    'the retired line is the source row line, byte for byte',
  );

  for (const tool of ['build', 'deliver']) {
    const data = await resolved({ cwd: root, tool });
    assert.equal(data.retired.length, 1, tool);
    assert.equal(Object.hasOwn(data.retired[0], 'line'), false, `${tool} receives no line`);
    assert.equal(Object.hasOwn(data.retired[0], 'raw'), false, `${tool} receives no raw`);
  }
});

test('retired rows: setup receives a retired prReview row with an escaped pipe as its exact original line; merge-gate receives neither line nor raw', async (t) => {
  const { root } = plainDirectory(t);
  const trigger = '| prReview.bots.reviewer[bot].trigger | /review a\\|b |';
  const completion = '| prReview.completion |  x\\|y\\|z |';
  write(root, SETUP_ADR, rawSetupDocument([trigger, completion]));

  const setup = await resolved({ cwd: root, tool: 'setup' });
  assert.deepEqual(setup.retired, [
    {
      key: 'prReview.bots.reviewer[bot].trigger',
      successor: 'mergeGate.bots.reviewer[bot].trigger',
      successorPresent: false,
      action: 'none',
      raw: '/review a|b',
      line: trigger,
      conditional: 'reviewer-resolved',
      login: 'reviewer[bot]',
      normalizedLogin: 'reviewer',
    },
    {
      key: 'prReview.completion',
      successor: 'mergeGate.completion',
      successorPresent: false,
      action: 'none',
      raw: 'x|y|z',
      line: completion,
    },
  ]);
  for (const entry of setup.retired) {
    assert.equal(
      entry.line,
      setup.source.rows.find((row) => row.key === entry.key).line,
      `${entry.key}: the retired line is the source row line, byte for byte`,
    );
  }

  const mergeGate = await resolved({ cwd: root, tool: 'merge-gate' });
  assert.equal(mergeGate.retired.length, 2);
  for (const entry of mergeGate.retired) {
    assert.equal(Object.hasOwn(entry, 'line'), false, `${entry.key}: merge-gate receives no line`);
    assert.equal(Object.hasOwn(entry, 'raw'), false, `${entry.key}: merge-gate receives no raw`);
  }
});

// Invariant: an invalid or ambiguous retired key has no single original row to migrate, so setup
// receives `state: 'invalid'` with `raw: null` and `line: null`, escaped pipes or not, and takes its
// invalid-source path instead of migrating the row.
test('retired rows: setup gets an invalid or ambiguous retired row with an escaped pipe as invalid with no raw value and no line', async (t) => {
  const { root } = plainDirectory(t);
  write(
    root,
    SETUP_ADR,
    rawSetupDocument([
      '| worktree.baseBranch | a\\|b | extra |',
      '| prReview.completion | x\\|y |',
      '| prReview.completion | z\\|w |',
    ]),
  );
  const data = await resolved({ cwd: root, tool: 'setup' });
  assert.deepEqual(diagnostic(data, 'invalid-value'), {
    code: 'invalid-value',
    key: 'worktree.baseBranch',
    raw: null,
    reason: 'cell-count',
  });
  assert.deepEqual(diagnostic(data, 'ambiguous-key'), {
    code: 'ambiguous-key',
    key: 'prReview.completion',
    count: 2,
  });
  assert.deepEqual(data.retired, [
    {
      key: 'worktree.baseBranch',
      successor: 'delivery.baseBranch',
      successorPresent: false,
      action: 'none',
      state: 'invalid',
      raw: null,
      line: null,
    },
    {
      key: 'prReview.completion',
      successor: 'mergeGate.completion',
      successorPresent: false,
      action: 'none',
      state: 'invalid',
      raw: null,
      line: null,
    },
  ]);
});

// ---------------------------------------------------------------------------------------------
// Step 3: transitional JSON

test('step 3: the transitional .effective-flow/config.json is flattened, reported, and its retired rows classified', async (t) => {
  const { root } = repository(t);
  const path = write(
    root,
    join('.effective-flow', 'config.json'),
    JSON.stringify({
      review: { profile: 'deep', autoConfirmScope: false },
      skills: { exclude: [], include: ['a', 'b'] },
      applyReview: { defaultCommitStrategy: null },
      mergeGate: { maxRounds: 3 },
      worktree: { baseBranch: 'origin/main' },
      empty: {},
    }),
  );
  write(root, join('.firmo', 'config.json'), '{"review":{"profile":"firmo"}}');
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.source.step, 3);
  assert.equal(data.source.path, path);
  assert.equal(data.source.language, null);
  assert.deepEqual(diagnostic(data, 'transitional-fallback'), {
    code: 'transitional-fallback',
    path,
  });
  assert.equal(data.values['review.profile'].value, 'deep');
  assert.equal(data.values['review.profile'].source, 'transitional-json');
  assert.equal(data.values['review.autoConfirmScope'].value, false);
  assert.deepEqual(data.values['skills.exclude'], {
    state: 'set',
    value: [],
    raw: '(empty)',
    items: [],
    source: 'transitional-json',
  });
  assert.equal(data.values['skills.include'].raw, 'a, b');
  assert.deepEqual(data.values['skills.include'].value, ['a', 'b']);
  assert.equal(data.values['applyReview.defaultCommitStrategy'].value, null);
  assert.equal(data.values['mergeGate.maxRounds'].value, '3');
  assert.deepEqual(data.retired, [
    {
      key: 'worktree.baseBranch',
      successor: 'delivery.baseBranch',
      successorPresent: false,
      action: 'stop',
    },
  ]);
});

test('step 3: the .firmo/config.json fallback is read when .effective-flow/config.json is absent', async (t) => {
  const { root } = repository(t);
  const path = write(
    root,
    join('.firmo', 'config.json'),
    '{"review":{"profile":"firmo"},"prReview":{"maxRounds":2},"mergeGate":{"maxRounds":4}}',
  );
  const data = await resolved({ cwd: root, tool: 'merge-gate' });
  assert.equal(data.source.step, 3);
  assert.equal(data.source.path, path);
  assert.equal(data.values['review.profile'].value, 'firmo');
  assert.deepEqual(data.retired, [
    {
      key: 'prReview.maxRounds',
      successor: 'mergeGate.maxRounds',
      successorPresent: true,
      action: 'report',
    },
  ]);
});

// Invariant: a transitional JSON key `__proto__` (an own property after JSON.parse) flattens to a
// row that stays an own entry of `values` beside the ordinary keys, and replaces no prototype.
test('step 3: a transitional JSON __proto__ key stays an own values entry', async (t) => {
  const { root } = repository(t);
  // Raw text on purpose: JSON.stringify of an object literal would drop the __proto__ key.
  write(root, join('.effective-flow', 'config.json'), '{"__proto__":"x","plan":{"dir":"json"}}');
  const data = await resolved({ cwd: root, tool: 'setup' });
  assert.equal(data.source.step, 3);
  assert.equal(Object.getPrototypeOf(data.values), Object.prototype);
  assert.ok(Object.hasOwn(data.values, '__proto__'), 'the __proto__ row is an own entry');
  const entry = Object.getOwnPropertyDescriptor(data.values, '__proto__')?.value;
  assert.equal(entry?.value, 'x');
  assert.equal(entry?.raw, 'x');
  assert.equal(entry?.source, 'transitional-json');
  assert.equal(data.values['plan.dir'].value, 'json');
});

function emptyKeyDiagnostics(data) {
  return data.diagnostics.filter((entry) => entry.code === 'unrepresentable-row');
}

// Invariant: a top-level empty-string JSON key is never dropped silently. It flattens to no row, and
// emits exactly one `unrepresentable-row` (reason `empty-key`) with its JSON Pointer `/`, so setup
// stops before a migration that would lose it; the ordinary keys beside it still resolve.
test('step 3: a top-level empty JSON key is reported as unrepresentable-row and never a value', async (t) => {
  const { root } = repository(t);
  write(root, join('.effective-flow', 'config.json'), '{"":"x","plan":{"dir":"json"}}');
  const data = await resolved({ cwd: root, tool: 'setup' });
  assert.equal(data.source.step, 3);
  assert.deepEqual(emptyKeyDiagnostics(data), [
    { code: 'unrepresentable-row', reason: 'empty-key', source: 'json', pointer: '/' },
  ]);
  assert.equal(Object.hasOwn(data.values, ''), false, 'an empty JSON key never becomes a value');
  assert.equal(data.values['plan.dir'].value, 'json');
});

// Invariant: an empty-string JSON key holding an object is not reparented to the root. Its subtree
// yields no value rows (no `a`), and the key emits one `unrepresentable-row` with pointer `/`.
test('step 3: an empty JSON key holding an object is reported and its subtree is not reparented', async (t) => {
  const { root } = repository(t);
  write(root, join('.effective-flow', 'config.json'), '{"":{"a":"x"},"plan":{"dir":"json"}}');
  const data = await resolved({ cwd: root, tool: 'setup' });
  assert.equal(data.source.step, 3);
  assert.deepEqual(emptyKeyDiagnostics(data), [
    { code: 'unrepresentable-row', reason: 'empty-key', source: 'json', pointer: '/' },
  ]);
  assert.equal(Object.hasOwn(data.values, 'a'), false, 'the subtree is not reparented to the root');
  assert.equal(Object.hasOwn(data.values, ''), false);
  assert.equal(data.values['plan.dir'].value, 'json');
});

// Invariant: a nested empty-string JSON key is not merged into its parent as a trailing-dot row
// (`a.`). It yields no value row and emits one `unrepresentable-row` with pointer `/a/`.
test('step 3: a nested empty JSON key is reported and never merged into its parent', async (t) => {
  const { root } = repository(t);
  write(root, join('.effective-flow', 'config.json'), '{"a":{"":"x"},"plan":{"dir":"json"}}');
  const data = await resolved({ cwd: root, tool: 'setup' });
  assert.equal(data.source.step, 3);
  assert.deepEqual(emptyKeyDiagnostics(data), [
    { code: 'unrepresentable-row', reason: 'empty-key', source: 'json', pointer: '/a/' },
  ]);
  assert.equal(Object.hasOwn(data.values, 'a.'), false, 'no trailing-dot row for the parent');
  assert.equal(Object.hasOwn(data.values, 'a'), false);
  assert.equal(data.values['plan.dir'].value, 'json');
});

// Invariant: ordinary nested JSON without an empty key flattens to dotted-key values exactly as
// before the empty-key handling (deep objects, lists with mixed items, Booleans, null, numbers) and
// emits no `unrepresentable-row`.
test('step 3: ordinary nested JSON flattens unchanged and reports no unrepresentable row', async (t) => {
  const { root } = repository(t);
  write(
    root,
    join('.effective-flow', 'config.json'),
    JSON.stringify({
      plan: { dir: 'json', nested: { deep: { leaf: 'v' } } },
      skills: { include: ['a', { k: 1 }, null, true], exclude: [] },
      review: { autoConfirmScope: true, profile: null },
      mergeGate: { maxRounds: 3 },
    }),
  );
  const data = await resolved({ cwd: root, tool: 'setup' });
  assert.equal(data.source.step, 3);
  assert.deepEqual(emptyKeyDiagnostics(data), []);
  const source = 'transitional-json';
  const mixed = ['a', '{"k":1}', 'null', 'true'];
  assert.deepEqual(data.values, {
    'plan.dir': { state: 'set', value: 'json', raw: 'json', items: ['json'], source },
    'plan.nested.deep.leaf': { state: 'set', value: 'v', raw: 'v', items: ['v'], source },
    'skills.include': {
      state: 'set',
      value: mixed,
      raw: 'a, {"k":1}, null, true',
      items: mixed,
      source,
    },
    'skills.exclude': { state: 'set', value: [], raw: '(empty)', items: [], source },
    'review.autoConfirmScope': {
      state: 'set',
      value: true,
      raw: 'true',
      items: ['true'],
      source,
    },
    'review.profile': { state: 'set', value: null, raw: 'null', items: [], source },
    'mergeGate.maxRounds': { state: 'set', value: '3', raw: '3', items: ['3'], source },
    'executionProfiles.fast.enabled': { state: 'unset', profile: 'disabled' },
    'delivery.prReview': { state: 'unset' },
  });
});

// Invariant: a transitional JSON source has no original table line, so setup receives each of its
// retired rows with `line: null` beside the flattened `raw`, never a fabricated table line.
test('step 3: setup receives transitional JSON retired rows with their raw value and a null line', async (t) => {
  const { root } = repository(t);
  const json = write(
    root,
    join('.effective-flow', 'config.json'),
    JSON.stringify({ worktree: { baseBranch: 'a|b' }, prReview: { maxRounds: 3 } }),
  );
  const data = await resolved({ cwd: root, tool: 'setup' });
  assert.equal(data.source.step, 3);
  assert.equal(data.source.rows, null);
  assert.deepEqual(data.retired, [
    {
      key: 'worktree.baseBranch',
      successor: 'delivery.baseBranch',
      successorPresent: false,
      action: 'none',
      raw: 'a|b',
      line: null,
    },
    {
      key: 'prReview.maxRounds',
      successor: 'mergeGate.maxRounds',
      successorPresent: false,
      action: 'none',
      raw: '3',
      line: null,
    },
  ]);
  rmSync(json);

  write(root, join('.firmo', 'config.json'), '{"prReview":{"botWaitMinutes":5}}');
  const firmo = await resolved({ cwd: root, tool: 'setup' });
  assert.equal(firmo.source.step, 3);
  assert.deepEqual(firmo.retired, [
    {
      key: 'prReview.botWaitMinutes',
      successor: 'mergeGate.botWaitMinutes',
      successorPresent: false,
      action: 'none',
      raw: '5',
      line: null,
    },
  ]);
});

test('step 3: unparseable JSON is reported as an invalid source and resolution falls to step 4', async (t) => {
  const { root } = repository(t);
  write(root, join('.effective-flow', 'config.json'), '{ not json');
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.source.step, 4);
  assert.equal(diagnostic(data, 'invalid-source').step, 3);
  write(root, join('.effective-flow', 'config.json'), '[1]');
  const array = await resolved({ cwd: root, tool: 'build' });
  assert.equal(array.source.step, 4);
  assert.ok(codes(array).includes('invalid-source'));
});

// Invariant: the strict Boolean fast flag fails closed on a transitional JSON source. Only a JSON
// Boolean counts; a JSON string "true" or a one-item list [true] flattens to the raw cell `true`
// but must never resolve to `enabled`.
test('step 3: the fast flag is enabled only by a JSON boolean true and is invalid as the string "true"', async (t) => {
  const { root } = repository(t);
  const configPath = join('.effective-flow', 'config.json');
  const fastFlag = async (value) => {
    write(root, configPath, JSON.stringify({ executionProfiles: { fast: { enabled: value } } }));
    const data = await resolved({ cwd: root, tool: 'build' });
    assert.equal(data.source.step, 3);
    return data;
  };

  const enabled = await fastFlag(true);
  assert.equal(enabled.values['executionProfiles.fast.enabled'].profile, 'enabled');
  assert.equal(enabled.values['executionProfiles.fast.enabled'].value, true);

  const disabled = await fastFlag(false);
  assert.equal(disabled.values['executionProfiles.fast.enabled'].profile, 'disabled');
  assert.equal(disabled.values['executionProfiles.fast.enabled'].state, 'set');

  for (const value of ['true', 'false', ['true'], [true], 1, null]) {
    const data = await fastFlag(value);
    const entry = data.values['executionProfiles.fast.enabled'];
    assert.equal(entry.state, 'invalid', JSON.stringify(value));
    assert.equal(entry.profile, 'invalid', JSON.stringify(value));
    assert.equal(diagnostic(data, 'invalid-value')?.key, 'executionProfiles.fast.enabled');
  }

  write(root, configPath, JSON.stringify({ review: { profile: 'deep' } }));
  const missing = await resolved({ cwd: root, tool: 'build' });
  assert.deepEqual(missing.values['executionProfiles.fast.enabled'], {
    state: 'unset',
    profile: 'disabled',
  });
});

// ---------------------------------------------------------------------------------------------
// Roots

test('roots: a non-Git directory runs steps 1, 2 and 4 only', async (t) => {
  const { root } = plainDirectory(t);
  write(root, LOCAL_SETUP, setupDocument({ visibility: 'hidden' }));
  write(root, join('.effective-flow', 'config.json'), '{"plan":{"dir":"json"}}');
  const withoutAdr = await resolved({ cwd: root, tool: 'build' });
  assert.equal(withoutAdr.runtimeStateRoot, null);
  assert.equal(withoutAdr.checkoutRoot, root);
  assert.equal(withoutAdr.visibility, 'standard');
  assert.equal(withoutAdr.source.step, 4, 'steps 0 and 3 are skipped outside Git');
  assert.deepEqual(withoutAdr.diagnostics, []);
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'adr' }));
  const withAdr = await resolved({ cwd: root, tool: 'build' });
  assert.equal(withAdr.source.step, 2);
});

test('roots: step 4 reports no source and only the always-present owned keys', async (t) => {
  const { root } = repository(t);
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.deepEqual(data.source, {
    step: 4,
    path: null,
    language: null,
    legacyMarker: false,
    legacySlug: false,
    prefixed: false,
    rows: null,
  });
  assert.deepEqual(Object.keys(data.values).sort(), [
    'delivery.prReview',
    'executionProfiles.fast.enabled',
  ]);
  assert.deepEqual(data.retired, []);
  assert.deepEqual(data.diagnostics, []);
});

test('roots: a bare main record stops with exit 3 and never falls through', async (t) => {
  const { base, root } = repository(t);
  const bare = join(base, 'bare.git');
  git(base, 'clone', '--quiet', '--bare', root, bare);
  const linked = join(base, 'from-bare');
  git(bare, 'worktree', 'add', '--quiet', linked, 'main');
  write(linked, SETUP_ADR, setupDocument({ 'plan.dir': 'x' }));
  const envelope = await refused({ cwd: linked, tool: 'build' });
  assert.equal(envelope.error.code, 'RUNTIME_ROOT_UNVERIFIED');
  assert.equal(envelope.error.details.check, 'bare');
  assert.equal(exitCodeFor(envelope), 3);
});

for (const [check, porcelain] of [
  ['missing-path', 'HEAD 0000000000000000000000000000000000000000\0branch refs/heads/main\0\0'],
  ['missing-path', 'worktree \0HEAD 0000000000000000000000000000000000000000\0\0'],
  ['missing-path', 'worktree /a\0worktree /b\0\0'],
  ['moved', 'worktree /nonexistent/effective-flow-moved-checkout\0HEAD 00\0\0'],
]) {
  test(`roots: a ${check} main record (${JSON.stringify(porcelain.split('\0')[0])}) stops with exit 3`, async (t) => {
    const { root } = repository(t);
    write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'x' }));
    const runner = fakeRunner((call) =>
      isCall(call, 'worktree', 'list') ? gitResult(porcelain) : undefined,
    );
    const envelope = await refused({ cwd: root, tool: 'build' }, { runner });
    assert.equal(envelope.error.code, 'RUNTIME_ROOT_UNVERIFIED');
    assert.equal(envelope.error.details.check, check);
    assert.equal(exitCodeFor(envelope), 3);
  });
}

test('roots: a failed worktree listing stops with exit 3', async (t) => {
  const { root } = repository(t);
  const runner = fakeRunner((call) =>
    isCall(call, 'worktree', 'list') ? gitResult('', 128, 'fatal: broken\n') : undefined,
  );
  const envelope = await refused({ cwd: root, tool: 'build' }, { runner });
  assert.equal(envelope.error.details.check, 'porcelain-failed');
});

test('roots: a main record that is not its own toplevel stops with exit 3', async (t) => {
  const { base, root } = repository(t);
  const linked = join(base, 'linked');
  git(root, 'worktree', 'add', '--quiet', '-b', 'feature', linked);
  const runner = fakeRunner((call) =>
    call.cwd === root && isCall(call, '--show-toplevel') ? gitResult(`${linked}\n`) : undefined,
  );
  const envelope = await refused({ cwd: linked, tool: 'build' }, { runner });
  assert.equal(envelope.error.details.check, 'toplevel-mismatch');
});

test('roots: a main record of another repository stops with exit 3 (common-dir mismatch)', async (t) => {
  const { base, root } = repository(t);
  const linked = join(base, 'linked');
  git(root, 'worktree', 'add', '--quiet', '-b', 'feature', linked);
  const foreign = initRepository(join(base, 'foreign'));
  const runner = fakeRunner((call) =>
    call.cwd === root && isCall(call, '--git-common-dir')
      ? gitResult(`${join(foreign, '.git')}\n`)
      : undefined,
  );
  write(root, LOCAL_SETUP, setupDocument({ visibility: 'hidden' }));
  const envelope = await refused({ cwd: linked, tool: 'build' }, { runner });
  assert.equal(envelope.error.code, 'RUNTIME_ROOT_UNVERIFIED');
  assert.equal(envelope.error.details.check, 'common-dir-mismatch');
  assert.equal(exitCodeFor(envelope), 3);
});

test('roots: git that cannot run is GIT_FAILED with exit 1', async (t) => {
  const { root } = plainDirectory(t);
  const runner = async () => ({
    status: null,
    stdout: Buffer.alloc(0),
    stderr: Buffer.alloc(0),
    error: new Error('spawn git ENOENT'),
  });
  const envelope = await refused({ cwd: root, tool: 'build' }, { runner });
  assert.equal(envelope.error.code, 'GIT_FAILED');
  assert.equal(exitCodeFor(envelope), 1);
});

// Resolves from the main checkout and from a linked worktree of a real repository whose main
// checkout directory is named `mainName`, and asserts that the main checkout is the verified
// runtime-state root that carries the step-0 hidden configuration in both runs.
async function assertMainCheckoutRoot(t, mainName) {
  const { directory } = tempDir(t);
  try {
    mkdirSync(join(directory, mainName));
  } catch (error) {
    t.skip(`this filesystem cannot create ${JSON.stringify(mainName)}: ${error.code}`);
    return;
  }
  const root = realpathSync(initRepository(join(directory, mainName)));
  const linked = join(directory, 'über linked');
  git(root, 'worktree', 'add', '--quiet', '-b', 'feature', linked);
  write(root, LOCAL_SETUP, setupDocument({ visibility: 'hidden' }));
  for (const [cwd, checkoutRoot] of [
    [root, root],
    [linked, realpathSync(linked)],
  ]) {
    const data = await resolved({ cwd, tool: 'build' });
    assert.equal(data.runtimeStateRoot, root);
    assert.equal(data.checkoutRoot, checkoutRoot);
    assert.equal(data.visibility, 'hidden');
    assert.equal(data.source.step, 0);
    assert.equal(data.source.path, join(root, LOCAL_SETUP));
  }
}

// Guard: git leaves non-ASCII and spaces unquoted in porcelain output, so this already resolves.
test('roots: a main checkout path with non-ASCII and a space is the runtime-state root', async (t) => {
  await assertMainCheckoutRoot(t, 'über main checkout');
});

test('roots: a main checkout path containing a newline is the runtime-state root', async (t) => {
  await assertMainCheckoutRoot(t, 'über main\ncheckout');
});

// Invariant: Git path output is taken literally except for its one line terminator, so trailing
// whitespace that belongs to the checkout path survives.
test('roots: a main checkout path ending in whitespace is the runtime-state root', async (t) => {
  await t.test('trailing space', (t) => assertMainCheckoutRoot(t, 'über main checkout '));
  await t.test('trailing tab', (t) => assertMainCheckoutRoot(t, 'über main checkout\t'));
});

test('roots: a NUL-delimited worktree listing yields the first record as the runtime-state root', async (t) => {
  const { root } = repository(t);
  const sha = git(root, 'rev-parse', 'HEAD');
  const porcelain =
    `worktree ${root}\0HEAD ${sha}\0branch refs/heads/main\0\0` +
    `worktree ${join(root, '..', 'other')}\0HEAD ${sha}\0detached\0\0`;
  const runner = fakeRunner((call) =>
    isCall(call, 'worktree', 'list') ? gitResult(porcelain) : undefined,
  );
  const data = await resolved({ cwd: root, tool: 'build' }, { runner });
  assert.equal(data.runtimeStateRoot, root);
  assert.equal(data.checkoutRoot, root);
});

// ---------------------------------------------------------------------------------------------
// Containment

test('containment: a symlinked step-0 file stops with exit 3 and never falls back to the ADR', async (t) => {
  const { base, root } = repository(t);
  const outside = write(base, 'outside.md', setupDocument({ visibility: 'hidden' }));
  mkdirSync(join(root, '.effective-flow'), { recursive: true });
  symlinkSync(outside, join(root, LOCAL_SETUP));
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'tracked' }));
  const envelope = await refused({ cwd: root, tool: 'build' });
  assert.equal(envelope.error.code, 'RUNTIME_STATE_UNSAFE');
  assert.deepEqual(envelope.error.details, {
    step: 0,
    path: join(root, LOCAL_SETUP),
    reason: 'symlink',
  });
  assert.equal(exitCodeFor(envelope), 3);
});

test('containment: a step-0 file reached through a symlinked .effective-flow directory escapes the root', async (t) => {
  const { base, root } = repository(t);
  write(base, join('elsewhere', 'project-setup.md'), setupDocument({ visibility: 'hidden' }));
  symlinkSync(join(base, 'elsewhere'), join(root, '.effective-flow'));
  const envelope = await refused({ cwd: root, tool: 'build' });
  assert.equal(envelope.error.details.reason, 'escapes-root');
  assert.equal(envelope.error.details.step, 0);
});

test('containment: a step-0 path that is not a regular file stops with exit 3', async (t) => {
  const { root } = repository(t);
  mkdirSync(join(root, LOCAL_SETUP), { recursive: true });
  const envelope = await refused({ cwd: root, tool: 'build' });
  assert.equal(envelope.error.details.reason, 'not-regular-file');
});

test('containment: an unreadable step-0 file stops with exit 3', async (t) => {
  const { root, restore } = repository(t);
  const target = write(root, LOCAL_SETUP, setupDocument({ visibility: 'hidden' }));
  if (!makeUnreadable(restore, target)) {
    t.skip('this process can read a mode-000 file');
    return;
  }
  const envelope = await refused({ cwd: root, tool: 'build' });
  assert.equal(envelope.error.code, 'RUNTIME_STATE_UNSAFE');
  assert.equal(envelope.error.details.reason, 'unreadable');
  assert.equal(exitCodeFor(envelope), 3);
});

test('containment: a symlinked step-3 JSON stops with exit 3', async (t) => {
  const { base, root } = repository(t);
  const outside = write(base, 'config.json', '{"plan":{"dir":"outside"}}');
  mkdirSync(join(root, '.effective-flow'), { recursive: true });
  symlinkSync(outside, join(root, '.effective-flow', 'config.json'));
  const envelope = await refused({ cwd: root, tool: 'build' });
  assert.equal(envelope.error.code, 'RUNTIME_STATE_UNSAFE');
  assert.deepEqual(envelope.error.details, {
    step: 3,
    path: join(root, '.effective-flow', 'config.json'),
    reason: 'symlink',
  });
});

test('containment: an unreadable step-3 JSON stops with exit 3', async (t) => {
  const { root, restore } = repository(t);
  const target = write(root, join('.firmo', 'config.json'), '{}');
  if (!makeUnreadable(restore, target)) {
    t.skip('this process can read a mode-000 file');
    return;
  }
  const envelope = await refused({ cwd: root, tool: 'build' });
  assert.equal(envelope.error.details.reason, 'unreadable');
  assert.equal(envelope.error.details.step, 3);
});

// Swaps the step-0 file right after the resolver canonicalized it, so the read sees the replacement.
function swapAfterRealpath(target, swap) {
  let swapped = false;
  return {
    ...fsPromises,
    realpath: async (value) => {
      const canonical = await fsPromises.realpath(value);
      if (!swapped && value === target) {
        swapped = true;
        swap();
      }
      return canonical;
    },
  };
}

// Invariant: a runtime-state file is read from its verified canonical path through a no-follow open,
// and the opened handle must be a regular file; a swap after the checks never reads past them.
test('containment: a step-0 file swapped for a symlink after verification stops as a symlink', async (t) => {
  const { base, root } = repository(t);
  const outside = write(base, 'outside.md', setupDocument({ visibility: 'hidden' }));
  const target = write(root, LOCAL_SETUP, '# not hidden\n');
  const fs = swapAfterRealpath(target, () => {
    rmSync(target);
    symlinkSync(outside, target);
  });
  const envelope = await refused({ cwd: root, tool: 'build' }, { fs });
  assert.equal(envelope.error.code, 'RUNTIME_STATE_UNSAFE');
  assert.deepEqual(envelope.error.details, { step: 0, path: target, reason: 'symlink' });
  assert.equal(exitCodeFor(envelope), 3);
});

test('containment: a step-0 file swapped for a directory after verification is not a regular file', async (t) => {
  const { root } = repository(t);
  const target = write(root, LOCAL_SETUP, setupDocument({ visibility: 'hidden' }));
  const fs = swapAfterRealpath(target, () => {
    rmSync(target);
    mkdirSync(target);
  });
  const envelope = await refused({ cwd: root, tool: 'build' }, { fs });
  assert.equal(envelope.error.code, 'RUNTIME_STATE_UNSAFE');
  assert.deepEqual(envelope.error.details, { step: 0, path: target, reason: 'not-regular-file' });
});

test('containment: a marker target symlinked outside the checkout root is a dead marker', async (t) => {
  const { base, root } = repository(t);
  const outside = write(base, 'outside-setup.md', setupDocument({ 'plan.dir': 'outside' }));
  symlinkSync(outside, join(root, 'setup.md'));
  write(root, 'AGENTS.md', '**Effective Flow project setup:** setup.md\n');
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.source.step, 4);
  assert.deepEqual(diagnostic(data, 'dead-marker'), {
    code: 'dead-marker',
    markerFile: join(root, 'AGENTS.md'),
    path: join(root, 'setup.md'),
    reason: 'outside-root',
  });
});

test('containment: an ADR candidate symlinked outside the checkout root is no match', async (t) => {
  const { base, root } = repository(t);
  const outside = write(base, 'outside-setup.md', setupDocument({ 'plan.dir': 'outside' }));
  mkdirSync(join(root, 'docs', 'adr'), { recursive: true });
  symlinkSync(outside, join(root, SETUP_ADR));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.source.step, 4);
  assert.deepEqual(diagnostic(data, 'candidate-outside-root'), {
    code: 'candidate-outside-root',
    path: join(root, SETUP_ADR),
  });
});

test('containment: a symlink that stays inside the checkout root is followed', async (t) => {
  const { root } = repository(t);
  write(root, join('config', 'real.md'), setupDocument({ 'plan.dir': 'inside' }));
  mkdirSync(join(root, 'docs', 'adr'), { recursive: true });
  symlinkSync(join(root, 'config', 'real.md'), join(root, SETUP_ADR));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.values['plan.dir'].value, 'inside');
});

// ---------------------------------------------------------------------------------------------
// Input

test('input: a missing or empty tool is invalid input with exit 2', async (t) => {
  const { root } = plainDirectory(t);
  for (const input of [{ cwd: root }, { cwd: root, tool: '' }, { cwd: root, tool: 3 }]) {
    const envelope = await refused(input);
    assert.equal(envelope.error.code, 'INVALID_INPUT');
    assert.equal(envelope.error.details.field, 'tool');
    assert.equal(exitCodeFor(envelope), 2);
  }
});

test('input: iterate and apply-review require a valid mode', async (t) => {
  const { root } = plainDirectory(t);
  for (const input of [
    { cwd: root, tool: 'iterate' },
    { cwd: root, tool: 'iterate', mode: 'remote' },
    { cwd: root, tool: 'apply-review' },
    { cwd: root, tool: 'apply-review', mode: 'pr' },
  ]) {
    const envelope = await refused(input);
    assert.equal(envelope.error.code, 'INVALID_INPUT', JSON.stringify(input));
    assert.equal(envelope.error.details.field, 'mode');
  }
});

test('input: a mode supplied for another tool is ignored', async (t) => {
  const { root } = plainDirectory(t);
  const data = await resolved({ cwd: root, tool: 'build', mode: 'anything' });
  assert.equal(data.source.step, 4);
});

test('input: an unknown tool resolves with action none and the unknown-tool diagnostic', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'worktree.baseBranch': 'main' }));
  const data = await resolved({ cwd: root, tool: 'no-such-tool' });
  assert.deepEqual(diagnostic(data, 'unknown-tool'), {
    code: 'unknown-tool',
    tool: 'no-such-tool',
  });
  assert.equal(data.retired[0].action, 'none');
});

// Invariant: the deprecated pr-review alias forwards to merge-gate, so it resolves merge-gate's
// successor set and keeps its retired-row stops instead of becoming an unknown tool.
test('input: the deprecated pr-review alias resolves exactly as merge-gate', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'prReview.maxRounds': '3', 'worktree.baseBranch': 'x' }));
  const alias = await resolved({ cwd: root, tool: 'pr-review' });
  const target = await resolved({ cwd: root, tool: 'merge-gate' });
  assert.deepEqual(alias, target);
  assert.ok(!codes(alias).includes('unknown-tool'));
  assert.deepEqual(
    alias.retired.map((entry) => [entry.key, entry.action]),
    [
      ['prReview.maxRounds', 'stop'],
      ['worktree.baseBranch', 'none'],
    ],
  );
  assert.deepEqual({ ...TOOL_ALIASES }, { 'pr-review': 'merge-gate', migrate: 'maintain' });
  for (const alias of Object.keys(TOOL_ALIASES)) {
    assert.ok(!SUCCESSOR_SET_TOOLS.includes(alias), `${alias} carries no successor set of its own`);
  }
});

// Invariant: the synonym migrate runs maintain, so it resolves maintain's successor set and keeps
// its retired-row stops instead of becoming an unknown tool.
test('input: the synonym migrate resolves exactly as maintain', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({ 'prReview.maxRounds': '3', 'worktree.baseBranch': 'x' }));
  const synonym = await resolved({ cwd: root, tool: 'migrate' });
  const target = await resolved({ cwd: root, tool: 'maintain' });
  assert.deepEqual(synonym, target);
  assert.ok(!codes(synonym).includes('unknown-tool'));
  assert.deepEqual(
    synonym.retired.map((entry) => [entry.key, entry.action]),
    [
      ['prReview.maxRounds', 'none'],
      ['worktree.baseBranch', 'stop'],
    ],
  );
});

// Invariant: the build guard that pins the resolver's alias map to DEPRECATED_TOOL_ALIASES plus
// TOOL_SYNONYMS reports a divergence in either direction and stays silent only on an exact match.
test('input: toolAliasDivergence reports a missing, an extra, and a retargeted alias', () => {
  const alias = { alias: 'pr-review', replacement: 'merge-gate' };
  const synonym = { alias: 'migrate', replacement: 'maintain' };
  assert.deepEqual(toolAliasDivergence([alias, synonym]), []);
  assert.equal(
    toolAliasDivergence([alias]).length,
    1,
    'a resolver alias the build no longer declares',
  );
  assert.equal(
    toolAliasDivergence([alias, synonym, { alias: 'old-name', replacement: 'build' }]).length,
    1,
    'a declared alias the resolver does not know',
  );
  assert.equal(
    toolAliasDivergence([{ alias: 'pr-review', replacement: 'iterate' }, synonym]).length,
    1,
    'an alias forwarding to a different tool',
  );
});

test('input: unknown fields, a relative cwd and a missing cwd are invalid input', async (t) => {
  const { root } = plainDirectory(t);
  for (const input of [
    { cwd: root, tool: 'build', extra: true },
    { cwd: 'relative/path', tool: 'build' },
    { cwd: join(root, 'missing'), tool: 'build' },
    { tool: 'build' },
  ]) {
    const envelope = await refused(input);
    assert.equal(envelope.error.code, 'INVALID_INPUT', JSON.stringify(input));
  }
  const unknownOperation = await executeOperation('write', { cwd: root, tool: 'build' });
  assert.equal(unknownOperation.error.code, 'INVALID_INPUT');
});

test('diagnostics: every emitted code belongs to the closed set', async (t) => {
  const { root } = repository(t);
  write(root, 'AGENTS.md', '**Firmo project setup:** missing.md\n');
  write(
    root,
    join('docs', 'adr', 'firmo-project-setup.md'),
    setupDocument({ 'x.y': '(leer)', '': 'orphan' }),
  );
  const data = await resolved({ cwd: root, tool: 'no-such-tool' });
  assert.ok(data.diagnostics.length >= 5);
  assert.ok(codes(data).includes('unrepresentable-row'), 'the fixture emits the empty-key code');
  for (const code of codes(data)) assert.ok(DIAGNOSTIC_CODES.includes(code), code);
});

// ---------------------------------------------------------------------------------------------
// no-ci-policy: the declared no-CI merge policy for one base branch

const NO_CI_BASES = 'mergeGate.noCiPolicy.bases';
const NO_CI_UNATTENDED = 'mergeGate.noCiPolicy.unattended';

async function noCiPolicy(input, deps) {
  const envelope = await executeOperation('no-ci-policy', input, deps);
  assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
  assert.equal(envelope.operation, 'no-ci-policy');
  return envelope.data;
}

// Commits the setup ADR with `rows` on the main branch and points `origin/main` at that commit,
// as merge-gate's base fetch leaves it.
function policyRepository(t, rows) {
  const { base, root } = repository(t);
  write(root, SETUP_ADR, setupDocument(rows));
  git(root, 'add', SETUP_ADR);
  git(root, 'commit', '--quiet', '-m', 'setup');
  git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  return { base, root };
}

// A linked worktree on the pull-request branch `name` whose head commits what `change` writes.
function pullRequestHead(base, root, name, change) {
  const head = join(base, name);
  git(root, 'worktree', 'add', '--quiet', '-b', name, head);
  change(head);
  git(head, 'add', '-A');
  git(head, 'commit', '--quiet', '-m', `${name} head`);
  return head;
}

// Commits `files` (relative path → content) and `links` (relative path → symlink target text) on
// the main branch and points `origin/main` at it.
function baseRepository(t, files, links = {}) {
  const { base, root } = repository(t);
  for (const [relative, content] of Object.entries(files)) write(root, relative, content);
  for (const [relative, target] of Object.entries(links)) {
    mkdirSync(dirname(join(root, relative)), { recursive: true });
    symlinkSync(target, join(root, relative));
  }
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'base');
  git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  return { base, root };
}

test('no-ci-policy: the policy is active when the base blob rows equal the working rows and the base is listed', async (t) => {
  const rows = {
    [NO_CI_BASES]: 'main, release',
    [NO_CI_UNATTENDED]: 'true',
    'plan.dir': 'docs/plan',
  };
  const { root } = policyRepository(t, rows);
  const data = await noCiPolicy({ cwd: root, tool: 'merge-gate', baseRef: 'main' });
  assert.deepEqual(data.noCiPolicy, {
    configured: true,
    bases: ['main', 'release'],
    unattended: true,
    invalid: [],
    baseRef: 'main',
    baseListed: true,
    baseComparison: 'equal',
    active: true,
    reason: 'active',
  });
  assert.equal(data.runtimeStateRoot, root);
  assert.equal(data.checkoutRoot, root);
  assert.equal(data.visibility, 'standard');
  assert.equal(data.source.path, join(root, SETUP_ADR));
  assert.deepEqual(data.diagnostics, []);
  // A row outside the policy prefix may differ between base and head without effect.
  write(root, SETUP_ADR, setupDocument({ ...rows, 'plan.dir': 'elsewhere' }));
  const unrelated = await noCiPolicy({ cwd: root, tool: 'merge-gate', baseRef: 'main' });
  assert.equal(unrelated.noCiPolicy.baseComparison, 'equal');
  assert.equal(unrelated.noCiPolicy.active, true);
});

test('no-ci-policy: a base that is not listed exactly leaves the policy inactive', async (t) => {
  const { root } = policyRepository(t, { [NO_CI_BASES]: 'main' });
  git(root, 'update-ref', 'refs/remotes/origin/Main', 'HEAD');
  git(root, 'update-ref', 'refs/remotes/origin/develop', 'HEAD');
  for (const baseRef of ['develop', 'Main']) {
    const { noCiPolicy: policy } = await noCiPolicy({ cwd: root, tool: 'merge-gate', baseRef });
    assert.equal(policy.baseListed, false, baseRef);
    assert.equal(policy.baseComparison, 'equal', baseRef);
    assert.equal(policy.active, false, baseRef);
    assert.equal(policy.reason, 'base-not-listed', baseRef);
    assert.equal(policy.unattended, false, 'an absent unattended row is false');
  }
});

// Invariant: removing `bases` revokes the policy; an `unattended` row alone configures nothing,
// and no source at all is not configured either.
test('no-ci-policy: without a bases row the policy is not configured and nothing is compared', async (t) => {
  const { root } = policyRepository(t, { [NO_CI_BASES]: 'main', [NO_CI_UNATTENDED]: 'true' });
  write(root, SETUP_ADR, setupDocument({ [NO_CI_UNATTENDED]: 'true' }));
  const calls = [];
  const runner = fakeRunner((call) => {
    calls.push(call.args);
    return null;
  });
  const { noCiPolicy: policy } = await noCiPolicy(
    { cwd: root, tool: 'merge-gate', baseRef: 'main' },
    { runner },
  );
  assert.deepEqual(policy, {
    configured: false,
    bases: [],
    unattended: true,
    invalid: [],
    baseRef: 'main',
    baseListed: false,
    baseComparison: 'not-applicable',
    active: false,
    reason: 'not-configured',
  });
  assert.ok(!calls.some((args) => args.includes('cat-file')), 'no base blob is read');

  const { root: empty } = plainDirectory(t);
  const none = await noCiPolicy({ cwd: empty, tool: 'merge-gate', baseRef: 'main' });
  assert.equal(none.source.step, 4);
  assert.equal(none.noCiPolicy.reason, 'not-configured');
  assert.equal(none.noCiPolicy.baseComparison, 'not-applicable');
});

// Invariant: `bases` is active only as a string value with at least one item, and `unattended`
// grants only on the literal `true`; any other value is off and named once in `invalid`.
test('no-ci-policy: an invalid bases or unattended value is off and reported in invalid', async (t) => {
  for (const cell of [
    '(empty)',
    '(leer)',
    'null',
    'true',
    'false',
    ' , ',
    rowsOf('main', 'main'),
  ]) {
    const rows = { [NO_CI_BASES]: cell };
    const { root } = policyRepository(t, rows);
    const { noCiPolicy: policy } = await noCiPolicy({
      cwd: root,
      tool: 'merge-gate',
      baseRef: 'main',
    });
    const label = JSON.stringify(cell);
    assert.equal(policy.configured, true, label);
    assert.deepEqual(policy.bases, [], label);
    assert.deepEqual(policy.invalid, [NO_CI_BASES], label);
    assert.equal(policy.baseListed, false, label);
    assert.equal(policy.active, false, label);
    assert.equal(policy.reason, 'invalid-value', label);
  }
  for (const [cell, unattended, invalid] of [
    ['true', true, []],
    ['false', false, []],
    ['True', false, [NO_CI_UNATTENDED]],
    ['yes', false, [NO_CI_UNATTENDED]],
    ['(empty)', false, [NO_CI_UNATTENDED]],
    ['null', false, [NO_CI_UNATTENDED]],
    [rowsOf('true', 'true'), false, [NO_CI_UNATTENDED]],
  ]) {
    const { root } = policyRepository(t, { [NO_CI_BASES]: 'main', [NO_CI_UNATTENDED]: cell });
    const { noCiPolicy: policy } = await noCiPolicy({
      cwd: root,
      tool: 'merge-gate',
      baseRef: 'main',
    });
    const label = JSON.stringify(cell);
    assert.equal(policy.unattended, unattended, label);
    assert.deepEqual(policy.invalid, invalid, label);
    // An invalid `unattended` withholds only the unattended grant, never the policy itself.
    assert.equal(policy.active, true, label);
  }
});

test('no-ci-policy: a missing base ref or a missing base blob leaves the policy inactive', async (t) => {
  const { root } = policyRepository(t, { [NO_CI_BASES]: 'main, release' });
  const missingRef = await noCiPolicy({ cwd: root, tool: 'merge-gate', baseRef: 'release' });
  assert.equal(missingRef.noCiPolicy.baseListed, true);
  assert.equal(missingRef.noCiPolicy.baseComparison, 'missing');
  assert.equal(missingRef.noCiPolicy.active, false);
  assert.equal(missingRef.noCiPolicy.reason, 'base-blob-missing');

  // Only the exact remote-tracking ref counts: a tag whose name a revision lookup would try in
  // its place never answers for it.
  git(root, 'update-ref', 'refs/tags/refs/remotes/origin/release', 'HEAD');
  const tagOnly = await noCiPolicy({ cwd: root, tool: 'merge-gate', baseRef: 'release' });
  assert.equal(tagOnly.noCiPolicy.baseComparison, 'missing');

  // The base branch predates the setup ADR: the ref exists, the blob does not.
  const { root: fresh } = repository(t);
  git(fresh, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  write(fresh, SETUP_ADR, setupDocument({ [NO_CI_BASES]: 'main' }));
  const missingBlob = await noCiPolicy({ cwd: fresh, tool: 'merge-gate', baseRef: 'main' });
  assert.equal(missingBlob.noCiPolicy.baseComparison, 'missing');
  assert.equal(missingBlob.noCiPolicy.reason, 'base-blob-missing');
  assert.equal(missingBlob.noCiPolicy.active, false);
});

test('no-ci-policy: a base blob without a decodable configuration is unreadable', async (t) => {
  const { root } = repository(t);
  write(root, SETUP_ADR, '# Effective Flow project setup\n\nNo configuration table yet.\n');
  git(root, 'add', SETUP_ADR);
  git(root, 'commit', '--quiet', '-m', 'setup stub');
  git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  write(root, SETUP_ADR, setupDocument({ [NO_CI_BASES]: 'main' }));
  const { noCiPolicy: policy } = await noCiPolicy({
    cwd: root,
    tool: 'merge-gate',
    baseRef: 'main',
  });
  assert.equal(policy.baseComparison, 'unreadable');
  assert.equal(policy.reason, 'base-blob-unreadable');
  assert.equal(policy.active, false);
});

// Invariant: a PR head cannot enable the no-CI policy for itself. Configuration is read from the
// working checkout, typically the pull-request head, so the policy rows count only when the base
// branch carries exactly the same `mergeGate.noCiPolicy.*` rows.
test('no-ci-policy: a PR head that adds or changes policy rows cannot enable the policy for itself', async (t) => {
  // The base branch has no policy rows; the PR head adds them.
  const added = policyRepository(t, { 'plan.dir': 'docs/plan' });
  const addingHead = pullRequestHead(added.base, added.root, 'adding', (head) =>
    write(
      head,
      SETUP_ADR,
      setupDocument({
        'plan.dir': 'docs/plan',
        [NO_CI_BASES]: 'main',
        [NO_CI_UNATTENDED]: 'true',
      }),
    ),
  );
  const adding = await noCiPolicy({ cwd: addingHead, tool: 'merge-gate', baseRef: 'main' });
  assert.equal(adding.checkoutRoot, addingHead);
  assert.equal(adding.runtimeStateRoot, added.root);
  assert.equal(adding.noCiPolicy.configured, true);
  assert.equal(adding.noCiPolicy.baseListed, true);
  assert.equal(adding.noCiPolicy.baseComparison, 'mismatch');
  assert.equal(adding.noCiPolicy.active, false);
  assert.equal(adding.noCiPolicy.reason, 'base-blob-mismatch');

  // The base branch lists another base; a PR head widens the list, another adds unattended.
  const changed = policyRepository(t, { [NO_CI_BASES]: 'release' });
  git(changed.root, 'update-ref', 'refs/remotes/origin/release', 'refs/remotes/origin/main');
  for (const [name, rows, baseRef] of [
    ['widening', { [NO_CI_BASES]: 'release, main' }, 'main'],
    ['unattending', { [NO_CI_BASES]: 'release', [NO_CI_UNATTENDED]: 'true' }, 'release'],
  ]) {
    const head = pullRequestHead(changed.base, changed.root, name, (checkout) =>
      write(checkout, SETUP_ADR, setupDocument(rows)),
    );
    const { noCiPolicy: policy } = await noCiPolicy({ cwd: head, tool: 'merge-gate', baseRef });
    assert.equal(policy.baseComparison, 'mismatch', name);
    assert.equal(policy.active, false, name);
    assert.equal(policy.reason, 'base-blob-mismatch', name);
  }
});

// Invariant: a PR head cannot enable the no-CI policy for itself by choosing another source either:
// the base commit must locate the same source through its own marker or ADR scan, so a head that
// edits or drops the marker cannot point the locator at a tracked base file with policy rows.
test('no-ci-policy: a PR head that redirects the setup marker cannot enable the policy for itself', async (t) => {
  const policy = setupDocument({ [NO_CI_BASES]: 'main', [NO_CI_UNATTENDED]: 'true' });
  const { base, root } = baseRepository(t, {
    'AGENTS.md': '**Effective Flow project setup:** docs/setup.md\n',
    [join('docs', 'setup.md')]: setupDocument({ 'plan.dir': 'docs/plan' }),
    [join('docs', 'notes', 'policy.md')]: policy,
    [SETUP_ADR]: policy,
  });
  const unchanged = await noCiPolicy({ cwd: root, tool: 'merge-gate', baseRef: 'main' });
  assert.equal(unchanged.source.step, 1);
  assert.equal(unchanged.noCiPolicy.reason, 'not-configured');

  const redirected = pullRequestHead(base, root, 'redirected', (head) =>
    write(head, 'AGENTS.md', '**Effective Flow project setup:** docs/notes/policy.md\n'),
  );
  const dropped = pullRequestHead(base, root, 'dropped', (head) => rmSync(join(head, 'AGENTS.md')));
  for (const [cwd, step, sourcePath] of [
    [redirected, 1, join(redirected, 'docs', 'notes', 'policy.md')],
    [dropped, 2, join(dropped, SETUP_ADR)],
  ]) {
    const data = await noCiPolicy({ cwd, tool: 'merge-gate', baseRef: 'main' });
    assert.equal(data.source.step, step, cwd);
    assert.equal(data.source.path, sourcePath, cwd);
    assert.equal(data.noCiPolicy.configured, true, cwd);
    assert.equal(data.noCiPolicy.baseComparison, 'mismatch', cwd);
    assert.equal(data.noCiPolicy.active, false, cwd);
    assert.equal(data.noCiPolicy.reason, 'base-blob-mismatch', cwd);
  }
});

test('no-ci-policy: a marker source that the base locates the same way keeps the policy active', async (t) => {
  const { root } = baseRepository(t, {
    'AGENTS.md': '**Effective Flow project setup:** docs/setup.md\n',
    [join('docs', 'setup.md')]: setupDocument({ [NO_CI_BASES]: 'main' }),
  });
  const data = await noCiPolicy({ cwd: root, tool: 'merge-gate', baseRef: 'main' });
  assert.equal(data.source.step, 1);
  assert.equal(data.noCiPolicy.baseComparison, 'equal');
  assert.equal(data.noCiPolicy.active, true);
});

// Invariant: a PR head cannot enable the no-CI policy for itself through the ADR scan: removing
// the candidate the base ranks first makes the head scan pick another one, which the base does not.
test('no-ci-policy: a PR head that redirects the ADR scan cannot enable the policy for itself', async (t) => {
  const prefixed = join('docs', 'adr', '0002-effective-flow-project-setup.md');
  const { base, root } = baseRepository(t, {
    [SETUP_ADR]: setupDocument({ 'plan.dir': 'docs/plan' }),
    [prefixed]: setupDocument({ [NO_CI_BASES]: 'main' }),
  });
  const head = pullRequestHead(base, root, 'rescanned', (checkout) =>
    rmSync(join(checkout, SETUP_ADR)),
  );
  const data = await noCiPolicy({ cwd: head, tool: 'merge-gate', baseRef: 'main' });
  assert.equal(data.source.step, 2);
  assert.equal(data.source.path, join(head, prefixed));
  assert.equal(data.noCiPolicy.baseComparison, 'mismatch');
  assert.equal(data.noCiPolicy.active, false);
  assert.equal(data.noCiPolicy.reason, 'base-blob-mismatch');
});

// Invariant: a transitional JSON source compares decoded values too, so a string and a Boolean, or
// a string and a list, that flatten to the same raw cell are still different rows.
test('no-ci-policy: a step-3 JSON source is compared by key, raw cell and decoded value', async (t) => {
  const config = join('.effective-flow', 'config.json');
  const committed = { mergeGate: { noCiPolicy: { bases: 'main', unattended: true } } };
  const { root } = baseRepository(t, { [config]: JSON.stringify(committed) });
  const same = await noCiPolicy({ cwd: root, tool: 'merge-gate', baseRef: 'main' });
  assert.equal(same.source.step, 3);
  assert.equal(same.noCiPolicy.baseComparison, 'equal');
  assert.equal(same.noCiPolicy.active, true);
  assert.equal(same.noCiPolicy.unattended, true);
  for (const policy of [
    { bases: 'main', unattended: 'true' },
    { bases: ['main'], unattended: true },
  ]) {
    write(root, config, JSON.stringify({ mergeGate: { noCiPolicy: policy } }));
    const { noCiPolicy: result } = await noCiPolicy({
      cwd: root,
      tool: 'merge-gate',
      baseRef: 'main',
    });
    assert.equal(result.baseComparison, 'mismatch', JSON.stringify(policy));
    assert.equal(result.active, false, JSON.stringify(policy));
  }
});

// Invariant: a step-3 source counts only when the base selects that very transitional file: the
// working locator stops at the first one present, so a base that carries the higher-ranked file
// selects it, whatever the lower-ranked one holds.
test('no-ci-policy: a step-3 source the base does not select is a mismatch', async (t) => {
  const current = join('.effective-flow', 'config.json');
  const legacy = join('.firmo', 'config.json');
  const policy = JSON.stringify({ mergeGate: { noCiPolicy: { bases: 'main', unattended: true } } });
  const { root } = baseRepository(t, {
    [current]: JSON.stringify({ plan: { dir: 'docs/plan' } }),
    [legacy]: policy,
  });
  rmSync(join(root, current));
  const data = await noCiPolicy({ cwd: root, tool: 'merge-gate', baseRef: 'main' });
  assert.equal(data.source.step, 3);
  assert.equal(data.source.path, join(root, legacy));
  assert.equal(data.noCiPolicy.configured, true);
  assert.equal(data.noCiPolicy.baseComparison, 'mismatch');
  assert.equal(data.noCiPolicy.active, false);
  assert.equal(data.noCiPolicy.reason, 'base-blob-mismatch');

  // The lower-ranked file alone in the base is selected there too.
  const { root: alone } = baseRepository(t, { [legacy]: policy });
  const selected = await noCiPolicy({ cwd: alone, tool: 'merge-gate', baseRef: 'main' });
  assert.equal(selected.source.path, join(alone, legacy));
  assert.equal(selected.noCiPolicy.baseComparison, 'equal');
  assert.equal(selected.noCiPolicy.active, true);
});

// Invariant: the base side follows no symlink and no submodule. The working locator follows a
// symlink that stays inside the checkout, so a base that relies on one selects a source the base
// read cannot prove; reading the link text instead would let a head that drops or changes the
// link match an unused base candidate that carries policy rows.
test('no-ci-policy: a symlink on a path the base locator consults fails the comparison closed', async (t) => {
  const policy = setupDocument({ [NO_CI_BASES]: 'main', [NO_CI_UNATTENDED]: 'true' });
  const plain = setupDocument({ 'plan.dir': 'docs/plan' });
  const marker = (target) => `**Effective Flow project setup:** ${target}\n`;
  const prefixed = join('docs', 'adr', '0002-effective-flow-project-setup.md');
  for (const { name, files, links, change, step, source } of [
    {
      name: 'symlinked AGENTS.md',
      files: {
        [join('docs', 'agents.md')]: marker('docs/setup.md'),
        [join('docs', 'setup.md')]: plain,
        [SETUP_ADR]: policy,
      },
      links: { 'AGENTS.md': join('docs', 'agents.md') },
      change: (head) => rmSync(join(head, 'AGENTS.md')),
      step: 2,
      source: SETUP_ADR,
    },
    {
      name: 'symlinked marker target',
      files: {
        'AGENTS.md': marker('docs/setup.md'),
        [join('docs', 'real-setup.md')]: plain,
        [SETUP_ADR]: policy,
      },
      links: { [join('docs', 'setup.md')]: 'real-setup.md' },
      change: (head) => rmSync(join(head, 'AGENTS.md')),
      step: 2,
      source: SETUP_ADR,
    },
    {
      name: 'symlinked marker target directory',
      files: {
        'AGENTS.md': marker('config/setup.md'),
        [join('real-config', 'setup.md')]: plain,
        [SETUP_ADR]: policy,
      },
      links: { config: 'real-config' },
      change: (head) => rmSync(join(head, 'AGENTS.md')),
      step: 2,
      source: SETUP_ADR,
    },
    {
      name: 'symlinked ADR directory',
      files: {
        [join('docs', 'real-adr', 'effective-flow-project-setup.md')]: plain,
        [join('docs', 'decisions', 'effective-flow-project-setup.md')]: policy,
      },
      links: { [join('docs', 'adr')]: 'real-adr' },
      change: (head) => rmSync(join(head, 'docs', 'adr')),
      step: 2,
      source: join('docs', 'decisions', 'effective-flow-project-setup.md'),
    },
    {
      name: 'symlinked ADR candidate',
      files: { [join('docs', 'other.md')]: plain, [prefixed]: policy },
      links: { [SETUP_ADR]: join('..', 'other.md') },
      change: (head) => rmSync(join(head, SETUP_ADR)),
      step: 2,
      source: prefixed,
    },
    {
      name: 'symlinked transitional directory',
      files: {
        [join('real-state', 'config.json')]: JSON.stringify({ plan: { dir: 'docs/plan' } }),
        [join('.firmo', 'config.json')]: JSON.stringify({
          mergeGate: { noCiPolicy: { bases: 'main' } },
        }),
      },
      links: { '.effective-flow': 'real-state' },
      change: null,
      step: 3,
      source: join('.firmo', 'config.json'),
    },
  ]) {
    const { base, root } = baseRepository(t, files, links);
    let cwd = root;
    if (change) cwd = pullRequestHead(base, root, 'head', change);
    else rmSync(join(root, '.effective-flow'));
    const data = await noCiPolicy({ cwd, tool: 'merge-gate', baseRef: 'main' });
    assert.equal(data.source.step, step, name);
    assert.equal(data.source.path, join(step === 3 ? root : cwd, source), name);
    assert.equal(data.noCiPolicy.configured, true, name);
    assert.equal(data.noCiPolicy.baseComparison, 'mismatch', name);
    assert.equal(data.noCiPolicy.active, false, name);
    assert.equal(data.noCiPolicy.reason, 'base-blob-mismatch', name);
  }

  // The located source itself may not be a symlink in the base either.
  const { root } = baseRepository(
    t,
    { [join('docs', 'real.md')]: policy },
    { [SETUP_ADR]: join('..', 'real.md') },
  );
  const linked = await noCiPolicy({ cwd: root, tool: 'merge-gate', baseRef: 'main' });
  assert.equal(linked.source.path, join(root, SETUP_ADR));
  assert.equal(linked.noCiPolicy.baseComparison, 'mismatch');
  assert.equal(linked.noCiPolicy.active, false);
});

// Invariant: only paths that decide the selection are consulted, so the common `CLAUDE.md` symlink
// to `AGENTS.md` keeps the policy active once `AGENTS.md` itself carries the marker.
test('no-ci-policy: a convention file after the first marker is not consulted', async (t) => {
  const { root } = baseRepository(
    t,
    {
      'AGENTS.md': '**Effective Flow project setup:** docs/setup.md\n',
      [join('docs', 'setup.md')]: setupDocument({ [NO_CI_BASES]: 'main' }),
    },
    { 'CLAUDE.md': 'AGENTS.md' },
  );
  const data = await noCiPolicy({ cwd: root, tool: 'merge-gate', baseRef: 'main' });
  assert.equal(data.source.step, 1);
  assert.equal(data.noCiPolicy.baseComparison, 'equal');
  assert.equal(data.noCiPolicy.active, true);
});

// Invariant: only "does not exist" makes the base comparison `missing`; git that cannot run or
// fails otherwise is GIT_FAILED, never a silent fallback, and no base read may fetch lazily.
test('no-ci-policy: a git failure in the base comparison is GIT_FAILED', async (t) => {
  const { root } = policyRepository(t, { [NO_CI_BASES]: 'main' });
  const envs = [];
  const watched = fakeRunner((call) => {
    if (isCall(call, 'show-ref')) envs.push(call.env);
    return null;
  });
  await noCiPolicy({ cwd: root, tool: 'merge-gate', baseRef: 'main' }, { runner: watched });
  assert.equal(envs.length, 1);
  assert.equal(envs[0].GIT_NO_LAZY_FETCH, '1');
  for (const [label, needle, answer] of [
    [
      'spawn error',
      'show-ref',
      {
        status: null,
        stdout: Buffer.alloc(0),
        stderr: Buffer.alloc(0),
        error: new Error('EACCES'),
      },
    ],
    ['show-ref failure', 'show-ref', gitResult('', 128, 'fatal: bad object')],
    ['rev-parse failure', '--quiet', gitResult('', 128, 'fatal: corrupt')],
    ['cat-file failure', 'blob', gitResult('', 128, 'fatal: unable to read')],
    ['ls-tree failure', 'ls-tree', gitResult('', 128, 'fatal: not a tree object')],
    ['ls-tree garbage', 'ls-tree', gitResult('garbage\0')],
  ]) {
    const runner = fakeRunner((call) =>
      isCall(call, needle) && (needle !== '--quiet' || isCall(call, 'rev-parse')) ? answer : null,
    );
    const envelope = await executeOperation(
      'no-ci-policy',
      { cwd: root, tool: 'merge-gate', baseRef: 'main' },
      { runner },
    );
    assert.equal(envelope.ok, false, label);
    assert.equal(envelope.error.code, 'GIT_FAILED', label);
    assert.equal(exitCodeFor(envelope), 1, label);
  }
});

// Invariant: hidden mode compares the untracked local file with itself, so it reads no base blob
// and carries no PR-head guard; `hidden-self` makes that visible to the caller.
test('no-ci-policy: hidden mode compares the local file with itself', async (t) => {
  const { root } = repository(t);
  write(root, LOCAL_SETUP, setupDocument({ visibility: 'hidden', [NO_CI_BASES]: 'main' }));
  const calls = [];
  const runner = fakeRunner((call) => {
    calls.push(call.args);
    return null;
  });
  const data = await noCiPolicy({ cwd: root, tool: 'merge-gate', baseRef: 'main' }, { runner });
  assert.equal(data.visibility, 'hidden');
  assert.equal(data.noCiPolicy.baseComparison, 'hidden-self');
  assert.equal(data.noCiPolicy.active, true);
  assert.equal(data.noCiPolicy.reason, 'active');
  assert.ok(!calls.some((args) => args.includes('cat-file')), 'no base blob is read');
});

test('no-ci-policy: a missing or unsafe baseRef is invalid input', async (t) => {
  const { root } = policyRepository(t, { [NO_CI_BASES]: 'main' });
  for (const baseRef of [
    undefined,
    '',
    7,
    '-main',
    '--output=x',
    'a..b',
    'main\n',
    'ma in',
    'main\t',
    'ma\u0000in',
    'ma:in',
    'ma~1',
    'ma^',
    'ma?',
    'ma*',
    'ma[',
    'ma\\in',
    'main/',
    '/main',
    'a//b',
    'main.lock',
    'a/b.lock/c',
    'ma@{1}',
    '@',
    'HEAD',
    '.hidden',
    'a/.b',
    'main.',
  ]) {
    const input = { cwd: root, tool: 'merge-gate' };
    if (baseRef !== undefined) input.baseRef = baseRef;
    const envelope = await executeOperation('no-ci-policy', input);
    assert.equal(envelope.ok, false, JSON.stringify(baseRef));
    assert.equal(envelope.error.code, 'INVALID_INPUT', JSON.stringify(baseRef));
    assert.equal(exitCodeFor(envelope), 2);
  }
  for (const baseRef of ['main', 'release/2.x', 'feature/a-b_c.d']) {
    const envelope = await executeOperation('no-ci-policy', {
      cwd: root,
      tool: 'merge-gate',
      baseRef,
    });
    assert.equal(envelope.ok, true, baseRef);
  }
  // `baseRef` belongs to no-ci-policy alone; resolve keeps its closed input.
  const resolveEnvelope = await resolve({ cwd: root, tool: 'merge-gate', baseRef: 'main' });
  assert.equal(resolveEnvelope.error.code, 'INVALID_INPUT');
});

// ---------------------------------------------------------------------------------------------
// conflict-validation: the base-blob guard for `mergeGate.conflictValidation`

const CONFLICT_VALIDATION = 'mergeGate.conflictValidation';

async function conflictValidation(input, deps) {
  const envelope = await executeOperation('conflict-validation', input, deps);
  assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
  assert.equal(envelope.operation, 'conflict-validation');
  return envelope.data;
}

// Invariant: a `quick` ceiling needs the base branch to carry the identical row; rows outside the
// single guarded key, the no-CI policy rows included, may differ without effect.
test('conflict-validation: a quick row the base carries identically is confirmed', async (t) => {
  const rows = { [CONFLICT_VALIDATION]: 'quick', [NO_CI_BASES]: 'main' };
  const { root } = policyRepository(t, rows);
  const data = await conflictValidation({ cwd: root, tool: 'merge-gate', baseRef: 'main' });
  assert.deepEqual(data.conflictValidation, {
    configured: true,
    value: 'quick',
    invalid: [],
    baseRef: 'main',
    baseComparison: 'equal',
    ceiling: 'quick',
    reason: 'confirmed',
  });
  assert.equal(data.source.path, join(root, SETUP_ADR));
  write(root, SETUP_ADR, setupDocument({ ...rows, [NO_CI_BASES]: 'release' }));
  const unrelated = await conflictValidation({ cwd: root, tool: 'merge-gate', baseRef: 'main' });
  assert.equal(unrelated.conflictValidation.baseComparison, 'equal');
  assert.equal(unrelated.conflictValidation.ceiling, 'quick');
});

// Invariant: baseRef is an exact remote-tracking branch name; a literal `origin/topic` must not
// be stripped to `topic` when the two refs carry different configuration commits.
test('conflict-validation: preserves a slash-containing literal base branch name', async (t) => {
  const { root } = policyRepository(t, { [CONFLICT_VALIDATION]: 'quick' });
  const topic = git(root, 'rev-parse', 'HEAD');
  write(root, SETUP_ADR, setupDocument({ [CONFLICT_VALIDATION]: 'full' }));
  git(root, 'add', SETUP_ADR);
  git(root, 'commit', '--quiet', '-m', 'origin topic setup');
  const originTopic = git(root, 'rev-parse', 'HEAD');
  git(root, 'update-ref', 'refs/remotes/origin/topic', topic);
  git(root, 'update-ref', 'refs/remotes/origin/origin/topic', originTopic);
  write(root, SETUP_ADR, setupDocument({ [CONFLICT_VALIDATION]: 'quick' }));

  const plain = await conflictValidation({ cwd: root, tool: 'merge-gate', baseRef: 'topic' });
  assert.equal(plain.conflictValidation.baseComparison, 'equal');
  assert.equal(plain.conflictValidation.ceiling, 'quick');

  const literal = await conflictValidation({
    cwd: root,
    tool: 'merge-gate',
    baseRef: 'origin/topic',
  });
  assert.equal(literal.conflictValidation.baseComparison, 'mismatch');
  assert.equal(literal.conflictValidation.reason, 'base-blob-mismatch');
  assert.equal(literal.conflictValidation.ceiling, 'full');
});

// Invariant: a PR head cannot lower its own conflict validation: a `quick` row only on the head,
// or a head that changes the base's value, is a mismatch and keeps the ceiling `full`.
test('conflict-validation: a quick row only on the PR head is not confirmed', async (t) => {
  const added = policyRepository(t, { 'plan.dir': 'docs/plan' });
  const head = pullRequestHead(added.base, added.root, 'lowering', (checkout) =>
    write(
      checkout,
      SETUP_ADR,
      setupDocument({ 'plan.dir': 'docs/plan', [CONFLICT_VALIDATION]: 'quick' }),
    ),
  );
  const { conflictValidation: lowered } = await conflictValidation({
    cwd: head,
    tool: 'merge-gate',
    baseRef: 'main',
  });
  assert.equal(lowered.value, 'quick');
  assert.equal(lowered.baseComparison, 'mismatch');
  assert.equal(lowered.reason, 'base-blob-mismatch');
  assert.equal(lowered.ceiling, 'full');

  const changed = policyRepository(t, { [CONFLICT_VALIDATION]: 'full' });
  const switched = pullRequestHead(changed.base, changed.root, 'switching', (checkout) =>
    write(checkout, SETUP_ADR, setupDocument({ [CONFLICT_VALIDATION]: 'quick' })),
  );
  const { conflictValidation: policy } = await conflictValidation({
    cwd: switched,
    tool: 'merge-gate',
    baseRef: 'main',
  });
  assert.equal(policy.baseComparison, 'mismatch');
  assert.equal(policy.ceiling, 'full');

  const missingRef = await conflictValidation({
    cwd: head,
    tool: 'merge-gate',
    baseRef: 'release',
  });
  assert.equal(missingRef.conflictValidation.baseComparison, 'missing');
  assert.equal(missingRef.conflictValidation.reason, 'base-blob-missing');
  assert.equal(missingRef.conflictValidation.ceiling, 'full');
});

// Invariant: only the literal `full` or `quick` is a value; anything else is null, named once in
// `invalid`, and keeps the ceiling `full` even when the base confirms the row.
test('conflict-validation: an invalid value is reported and the ceiling stays full', async (t) => {
  for (const cell of ['off', 'Quick', 'true', '(empty)', 'null', rowsOf('quick', 'quick')]) {
    const { root } = policyRepository(t, { [CONFLICT_VALIDATION]: cell });
    const { conflictValidation: policy } = await conflictValidation({
      cwd: root,
      tool: 'merge-gate',
      baseRef: 'main',
    });
    const label = JSON.stringify(cell);
    assert.equal(policy.configured, true, label);
    assert.equal(policy.value, null, label);
    assert.deepEqual(policy.invalid, [CONFLICT_VALIDATION], label);
    assert.equal(policy.baseComparison, 'equal', label);
    assert.equal(policy.reason, 'invalid-value', label);
    assert.equal(policy.ceiling, 'full', label);
  }
  const { root } = policyRepository(t, { [CONFLICT_VALIDATION]: 'full' });
  const { conflictValidation: full } = await conflictValidation({
    cwd: root,
    tool: 'merge-gate',
    baseRef: 'main',
  });
  assert.equal(full.value, 'full');
  assert.equal(full.reason, 'confirmed');
  assert.equal(full.ceiling, 'full');
});

// Invariant: without the row the default `full` applies and no base blob is read.
test('conflict-validation: a missing row is not configured and keeps the default full', async (t) => {
  const { root } = policyRepository(t, { 'plan.dir': 'docs/plan' });
  const calls = [];
  const runner = fakeRunner((call) => {
    calls.push(call.args);
    return null;
  });
  const { conflictValidation: policy } = await conflictValidation(
    { cwd: root, tool: 'merge-gate', baseRef: 'main' },
    { runner },
  );
  assert.deepEqual(policy, {
    configured: false,
    value: null,
    invalid: [],
    baseRef: 'main',
    baseComparison: 'not-applicable',
    ceiling: 'full',
    reason: 'not-configured',
  });
  assert.ok(!calls.some((args) => args.includes('cat-file')), 'no base blob is read');

  const { root: empty } = plainDirectory(t);
  const none = await conflictValidation({ cwd: empty, tool: 'merge-gate', baseRef: 'main' });
  assert.equal(none.source.step, 4);
  assert.equal(none.conflictValidation.reason, 'not-configured');
});

// Invariant: hidden mode's local file cannot be changed by a PR, so its `quick` is honoured as
// `hidden-self` without a base read.
test('conflict-validation: hidden mode honours quick as hidden-self', async (t) => {
  const { root } = repository(t);
  write(root, LOCAL_SETUP, setupDocument({ visibility: 'hidden', [CONFLICT_VALIDATION]: 'quick' }));
  const calls = [];
  const runner = fakeRunner((call) => {
    calls.push(call.args);
    return null;
  });
  const data = await conflictValidation(
    { cwd: root, tool: 'merge-gate', baseRef: 'main' },
    { runner },
  );
  assert.equal(data.visibility, 'hidden');
  assert.equal(data.conflictValidation.baseComparison, 'hidden-self');
  assert.equal(data.conflictValidation.reason, 'confirmed');
  assert.equal(data.conflictValidation.ceiling, 'quick');
  assert.ok(!calls.some((args) => args.includes('cat-file')), 'no base blob is read');
});

test('conflict-validation: a missing or unsafe baseRef is invalid input', async (t) => {
  const { root } = policyRepository(t, { [CONFLICT_VALIDATION]: 'quick' });
  for (const baseRef of [undefined, '', '-main', 'a..b', 'ma:in', 'HEAD']) {
    const input = { cwd: root, tool: 'merge-gate' };
    if (baseRef !== undefined) input.baseRef = baseRef;
    const envelope = await executeOperation('conflict-validation', input);
    assert.equal(envelope.ok, false, JSON.stringify(baseRef));
    assert.equal(envelope.error.code, 'INVALID_INPUT', JSON.stringify(baseRef));
    assert.equal(exitCodeFor(envelope), 2);
  }
  const prefix = await executeOperation('conflict-validation', {
    cwd: root,
    tool: 'merge-gate',
    baseRef: 'main',
    prefix: 'mergeGate.',
  });
  assert.equal(prefix.error.code, 'INVALID_INPUT', 'no caller-supplied key or prefix');
});

// ---------------------------------------------------------------------------------------------
// review-fix-validation: the same base-blob guard for `iterate.reviewFixValidation`

const REVIEW_FIX_VALIDATION = 'iterate.reviewFixValidation';

async function reviewFixValidation(input, deps) {
  const envelope = await executeOperation('review-fix-validation', input, deps);
  assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
  assert.equal(envelope.operation, 'review-fix-validation');
  return envelope.data;
}

// Invariant: `review-fix-validation` reports `data.reviewFixValidation` in exactly the shape of
// `data.conflictValidation`, and a `quick` ceiling needs the base branch to carry the identical row.
test('review-fix-validation: a quick row the base carries identically is confirmed', async (t) => {
  const { root } = policyRepository(t, { [REVIEW_FIX_VALIDATION]: 'quick' });
  const data = await reviewFixValidation({ cwd: root, tool: 'merge-gate', baseRef: 'main' });
  assert.deepEqual(Object.keys(data), [
    'runtimeStateRoot',
    'checkoutRoot',
    'visibility',
    'source',
    'reviewFixValidation',
    'diagnostics',
  ]);
  assert.deepEqual(data.reviewFixValidation, {
    configured: true,
    value: 'quick',
    invalid: [],
    baseRef: 'main',
    baseComparison: 'equal',
    ceiling: 'quick',
    reason: 'confirmed',
  });
  assert.equal(data.source.path, join(root, SETUP_ADR));
});

// Invariant: hidden mode's local file cannot be changed by a PR, so its `quick` is honoured as
// `hidden-self` without a base read.
test('review-fix-validation: hidden mode honours quick as hidden-self', async (t) => {
  const { root } = repository(t);
  write(
    root,
    LOCAL_SETUP,
    setupDocument({ visibility: 'hidden', [REVIEW_FIX_VALIDATION]: 'quick' }),
  );
  const calls = [];
  const runner = fakeRunner((call) => {
    calls.push(call.args);
    return null;
  });
  const data = await reviewFixValidation(
    { cwd: root, tool: 'merge-gate', baseRef: 'main' },
    { runner },
  );
  assert.equal(data.reviewFixValidation.baseComparison, 'hidden-self');
  assert.equal(data.reviewFixValidation.reason, 'confirmed');
  assert.equal(data.reviewFixValidation.ceiling, 'quick');
  assert.ok(!calls.some((args) => args.includes('cat-file')), 'no base blob is read');
});

// Invariant: a PR head cannot lower its own review-fix validation: a base without the ref, a
// `quick` row only on the head, or a head that changes the base's value keeps the ceiling `full`.
test('review-fix-validation: a quick row the base does not confirm keeps the ceiling full', async (t) => {
  const added = policyRepository(t, { 'plan.dir': 'docs/plan' });
  const head = pullRequestHead(added.base, added.root, 'lowering', (checkout) =>
    write(
      checkout,
      SETUP_ADR,
      setupDocument({ 'plan.dir': 'docs/plan', [REVIEW_FIX_VALIDATION]: 'quick' }),
    ),
  );
  const { reviewFixValidation: lowered } = await reviewFixValidation({
    cwd: head,
    tool: 'merge-gate',
    baseRef: 'main',
  });
  assert.equal(lowered.value, 'quick');
  assert.equal(lowered.baseComparison, 'mismatch');
  assert.equal(lowered.reason, 'base-blob-mismatch');
  assert.equal(lowered.ceiling, 'full');

  const changed = policyRepository(t, { [REVIEW_FIX_VALIDATION]: 'full' });
  const switched = pullRequestHead(changed.base, changed.root, 'switching', (checkout) =>
    write(checkout, SETUP_ADR, setupDocument({ [REVIEW_FIX_VALIDATION]: 'quick' })),
  );
  const { reviewFixValidation: policy } = await reviewFixValidation({
    cwd: switched,
    tool: 'merge-gate',
    baseRef: 'main',
  });
  assert.equal(policy.baseComparison, 'mismatch');
  assert.equal(policy.reason, 'base-blob-mismatch');
  assert.equal(policy.ceiling, 'full');

  const missingRef = await reviewFixValidation({
    cwd: head,
    tool: 'merge-gate',
    baseRef: 'release',
  });
  assert.equal(missingRef.reviewFixValidation.baseComparison, 'missing');
  assert.equal(missingRef.reviewFixValidation.reason, 'base-blob-missing');
  assert.equal(missingRef.reviewFixValidation.ceiling, 'full');
});

// Invariant: only the literal `full` or `quick` is a value; anything else is null, named once in
// `invalid`, and keeps the ceiling `full` even when the base confirms the row.
test('review-fix-validation: an invalid value is reported and the ceiling stays full', async (t) => {
  for (const cell of ['off', 'Quick', 'true', '(empty)', rowsOf('quick', 'quick')]) {
    const { root } = policyRepository(t, { [REVIEW_FIX_VALIDATION]: cell });
    const { reviewFixValidation: policy } = await reviewFixValidation({
      cwd: root,
      tool: 'merge-gate',
      baseRef: 'main',
    });
    const label = JSON.stringify(cell);
    assert.equal(policy.value, null, label);
    assert.deepEqual(policy.invalid, [REVIEW_FIX_VALIDATION], label);
    assert.equal(policy.baseComparison, 'equal', label);
    assert.equal(policy.reason, 'invalid-value', label);
    assert.equal(policy.ceiling, 'full', label);
  }
  const { root } = policyRepository(t, { [REVIEW_FIX_VALIDATION]: 'full' });
  const { reviewFixValidation: full } = await reviewFixValidation({
    cwd: root,
    tool: 'merge-gate',
    baseRef: 'main',
  });
  assert.equal(full.value, 'full');
  assert.equal(full.reason, 'confirmed');
  assert.equal(full.ceiling, 'full');
});

// Invariant: without the row the default `full` applies and no base blob is read.
test('review-fix-validation: a missing row is not configured and keeps the default full', async (t) => {
  const { root } = policyRepository(t, { 'plan.dir': 'docs/plan' });
  const calls = [];
  const runner = fakeRunner((call) => {
    calls.push(call.args);
    return null;
  });
  const { reviewFixValidation: policy } = await reviewFixValidation(
    { cwd: root, tool: 'merge-gate', baseRef: 'main' },
    { runner },
  );
  assert.deepEqual(policy, {
    configured: false,
    value: null,
    invalid: [],
    baseRef: 'main',
    baseComparison: 'not-applicable',
    ceiling: 'full',
    reason: 'not-configured',
  });
  assert.ok(!calls.some((args) => args.includes('cat-file')), 'no base blob is read');
});

// Invariant: the two keys never widen each other: each operation reads and guards only its own
// fixed row, so a conflict-commit opt-in grants no review-fix `quick`, and a PR head changing the
// other key's row leaves this key's base comparison `equal`.
test('review-fix-validation and conflict-validation each guard only their own key', async (t) => {
  const conflictOnly = policyRepository(t, { [CONFLICT_VALIDATION]: 'quick' });
  const input = { cwd: conflictOnly.root, tool: 'merge-gate', baseRef: 'main' };
  const reviewFix = await reviewFixValidation(input);
  assert.equal(reviewFix.reviewFixValidation.reason, 'not-configured');
  assert.equal(reviewFix.reviewFixValidation.ceiling, 'full');
  assert.equal(Object.hasOwn(reviewFix, 'conflictValidation'), false);
  const conflict = await conflictValidation(input);
  assert.equal(conflict.conflictValidation.ceiling, 'quick');
  assert.equal(Object.hasOwn(conflict, 'reviewFixValidation'), false);

  const both = policyRepository(t, {
    [CONFLICT_VALIDATION]: 'quick',
    [REVIEW_FIX_VALIDATION]: 'quick',
  });
  const head = pullRequestHead(both.base, both.root, 'other-key', (checkout) =>
    write(
      checkout,
      SETUP_ADR,
      setupDocument({ [CONFLICT_VALIDATION]: 'full', [REVIEW_FIX_VALIDATION]: 'quick' }),
    ),
  );
  const headInput = { cwd: head, tool: 'merge-gate', baseRef: 'main' };
  const { reviewFixValidation: kept } = await reviewFixValidation(headInput);
  assert.equal(kept.baseComparison, 'equal');
  assert.equal(kept.ceiling, 'quick');
  const { conflictValidation: moved } = await conflictValidation(headInput);
  assert.equal(moved.baseComparison, 'mismatch');
  assert.equal(moved.ceiling, 'full');
});

// Invariant: sharing one implementation leaves `conflict-validation`'s envelope unchanged: the same
// top-level keys in the same order, with `conflictValidation` and no review-fix field.
test('conflict-validation keeps its envelope shape beside review-fix-validation', async (t) => {
  const { root } = policyRepository(t, { [CONFLICT_VALIDATION]: 'quick' });
  const data = await conflictValidation({ cwd: root, tool: 'merge-gate', baseRef: 'main' });
  assert.deepEqual(Object.keys(data), [
    'runtimeStateRoot',
    'checkoutRoot',
    'visibility',
    'source',
    'conflictValidation',
    'diagnostics',
  ]);
  assert.deepEqual(Object.keys(data.conflictValidation), [
    'configured',
    'value',
    'invalid',
    'baseRef',
    'baseComparison',
    'ceiling',
    'reason',
  ]);
});

test('review-fix-validation: a missing or unsafe baseRef or a caller-supplied key is invalid input', async (t) => {
  const { root } = policyRepository(t, { [REVIEW_FIX_VALIDATION]: 'quick' });
  for (const baseRef of [undefined, '', '-main', 'a..b', 'HEAD']) {
    const input = { cwd: root, tool: 'merge-gate' };
    if (baseRef !== undefined) input.baseRef = baseRef;
    const envelope = await executeOperation('review-fix-validation', input);
    assert.equal(envelope.ok, false, JSON.stringify(baseRef));
    assert.equal(envelope.error.code, 'INVALID_INPUT', JSON.stringify(baseRef));
    assert.equal(exitCodeFor(envelope), 2);
  }
  const key = await executeOperation('review-fix-validation', {
    cwd: root,
    tool: 'merge-gate',
    baseRef: 'main',
    key: CONFLICT_VALIDATION,
  });
  assert.equal(key.error.code, 'INVALID_INPUT', 'no caller-supplied key');
});

// ---------------------------------------------------------------------------------------------
// candidate-validation: the same base-blob guard for `validation.candidateMode`

const CANDIDATE_MODE = 'validation.candidateMode';

async function candidateValidation(input, deps) {
  const envelope = await executeOperation('candidate-validation', input, deps);
  assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
  assert.equal(envelope.operation, 'candidate-validation');
  return envelope.data;
}

async function candidateCeiling(cwd, baseRef = 'main', deps) {
  const { candidateValidation: policy } = await candidateValidation(
    { cwd, tool: 'build', baseRef },
    deps,
  );
  return policy;
}

// Invariant: a `quick` ceiling for a `build`, `fix` or `refactor` candidate needs the base branch to
// carry the identical row.
test('candidate-validation: a quick row the base carries identically is confirmed', async (t) => {
  const { root } = policyRepository(t, { [CANDIDATE_MODE]: 'quick' });
  const data = await candidateValidation({ cwd: root, tool: 'build', baseRef: 'main' });
  assert.deepEqual(data.candidateValidation, {
    configured: true,
    value: 'quick',
    invalid: [],
    baseRef: 'main',
    baseComparison: 'equal',
    ceiling: 'quick',
    reason: 'confirmed',
  });
  assert.equal(data.source.path, join(root, SETUP_ADR));
});

test('candidate-validation: without the row the default full applies and no base blob is read', async (t) => {
  const { root } = policyRepository(t, { 'plan.dir': 'docs/plan' });
  const calls = [];
  const runner = fakeRunner((call) => {
    calls.push(call.args);
    return null;
  });
  const policy = await candidateCeiling(root, 'main', { runner });
  assert.equal(policy.configured, false);
  assert.equal(policy.value, null);
  assert.equal(policy.reason, 'not-configured');
  assert.equal(policy.ceiling, 'full');
  assert.ok(!calls.some((args) => args.includes('cat-file')), 'no base blob is read');
});

test('candidate-validation: an invalid value is reported and the ceiling stays full', async (t) => {
  const { root } = policyRepository(t, { [CANDIDATE_MODE]: 'fast' });
  const policy = await candidateCeiling(root);
  assert.equal(policy.value, null);
  assert.deepEqual(policy.invalid, [CANDIDATE_MODE]);
  assert.equal(policy.reason, 'invalid-value');
  assert.equal(policy.ceiling, 'full');
});

// Invariant: a delivery branch cannot grant itself `quick`.
test('candidate-validation: a base without the row or with another value keeps full', async (t) => {
  const added = policyRepository(t, { 'plan.dir': 'docs/plan' });
  const head = pullRequestHead(added.base, added.root, 'lowering', (checkout) =>
    write(checkout, SETUP_ADR, setupDocument({ [CANDIDATE_MODE]: 'quick' })),
  );
  const different = await candidateCeiling(head);
  assert.equal(different.baseComparison, 'mismatch');
  assert.equal(different.reason, 'base-blob-mismatch');
  assert.equal(different.ceiling, 'full');

  const missing = await candidateCeiling(head, 'release');
  assert.equal(missing.baseComparison, 'missing');
  assert.equal(missing.reason, 'base-blob-missing');
  assert.equal(missing.ceiling, 'full');
});

test('candidate-validation: hidden mode honours quick as hidden-self', async (t) => {
  const { root } = repository(t);
  write(root, LOCAL_SETUP, setupDocument({ visibility: 'hidden', [CANDIDATE_MODE]: 'quick' }));
  const policy = await candidateCeiling(root);
  assert.equal(policy.baseComparison, 'hidden-self');
  assert.equal(policy.ceiling, 'quick');
});

// Invariant: the candidate opt-in and the two merge-gate opt-ins never widen each other.
test('candidate-validation guards only its own key', async (t) => {
  const others = policyRepository(t, {
    [CONFLICT_VALIDATION]: 'quick',
    [REVIEW_FIX_VALIDATION]: 'quick',
  });
  assert.equal((await candidateCeiling(others.root)).reason, 'not-configured');

  const own = policyRepository(t, { [CANDIDATE_MODE]: 'quick', [CONFLICT_VALIDATION]: 'quick' });
  const head = pullRequestHead(own.base, own.root, 'other-key', (checkout) =>
    write(
      checkout,
      SETUP_ADR,
      setupDocument({ [CANDIDATE_MODE]: 'quick', [CONFLICT_VALIDATION]: 'full' }),
    ),
  );
  const data = await candidateValidation({ cwd: head, tool: 'build', baseRef: 'main' });
  assert.equal(data.candidateValidation.ceiling, 'quick');
  assert.equal(Object.hasOwn(data, 'conflictValidation'), false);
});

// ---------------------------------------------------------------------------------------------
// CLI

function runCli(args, input, env = process.env) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    input,
    env,
  });
  const lines = result.stdout.split('\n').filter(Boolean);
  assert.equal(lines.length, 1, `exactly one envelope line on stdout: ${result.stdout}`);
  return { status: result.status, envelope: JSON.parse(lines[0]), stderr: result.stderr };
}

test('cli: a successful resolve prints one envelope line and exits 0', (t) => {
  const { root } = repository(t);
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'docs/plan' }));
  const { status, envelope, stderr } = runCli(
    ['resolve'],
    JSON.stringify({ cwd: root, tool: 'build' }),
  );
  assert.equal(status, 0);
  assert.equal(stderr, '');
  assert.equal(envelope.ok, true);
  assert.equal(envelope.data.values['plan.dir'].value, 'docs/plan');
});

// Invariant: the CLI envelope carries a `__proto__` configuration row as a serialized key, so the
// setup rewrite that consumes the envelope does not lose it.
test('cli: a __proto__ configuration row survives into the printed envelope', (t) => {
  const { root } = repository(t);
  write(root, SETUP_ADR, setupDocument({ ['__proto__']: 'x', 'plan.dir': 'docs/plan' }));
  const input = JSON.stringify({ cwd: root, tool: 'setup' });
  const raw = spawnSync(process.execPath, [CLI, 'resolve'], { encoding: 'utf8', input });
  assert.ok(raw.stdout.includes('"__proto__":'), 'stdout serializes the __proto__ key');
  const { status, envelope } = runCli(['resolve'], input);
  assert.equal(status, 0);
  assert.ok(Object.hasOwn(envelope.data.values, '__proto__'), 'the __proto__ row is an own entry');
  assert.equal(envelope.data.values['__proto__'].raw, 'x');
  assert.equal(envelope.data.values['plan.dir'].value, 'docs/plan');
});

// Invariant: the CLI envelope that setup consumes carries the empty-JSON-key diagnostic with its
// pointer, so setup sees the `unrepresentable-row` it stops on before writing a migration.
test('cli: an empty transitional JSON key reaches the printed envelope as unrepresentable-row', (t) => {
  const { root } = repository(t);
  write(root, join('.effective-flow', 'config.json'), '{"":"x"}');
  const { status, envelope, stderr } = runCli(
    ['resolve'],
    JSON.stringify({ cwd: root, tool: 'setup' }),
  );
  assert.equal(status, 0);
  assert.equal(stderr, '');
  assert.equal(envelope.ok, true);
  assert.deepEqual(
    envelope.data.diagnostics.filter((entry) => entry.code === 'unrepresentable-row'),
    [{ code: 'unrepresentable-row', reason: 'empty-key', source: 'json', pointer: '/' }],
  );
  assert.equal(Object.hasOwn(envelope.data.values, ''), false);
});

test('cli: invalid input exits 2 with CODE: message on stderr', () => {
  for (const [args, input] of [
    [['resolve'], '{ not json'],
    [['resolve'], '[]'],
    [['resolve'], JSON.stringify({ cwd: '/', tool: 'iterate' })],
    [['lint'], '{}'],
    [[], '{}'],
  ]) {
    const { status, envelope, stderr } = runCli(args, input);
    assert.equal(status, 2, `${args} ${input}`);
    assert.equal(envelope.ok, false);
    assert.equal(envelope.error.code, 'INVALID_INPUT');
    assert.match(stderr, /^INVALID_INPUT: /);
  }
});

test('cli: an unsafe runtime-state file exits 3', (t) => {
  const { base, root } = repository(t);
  const outside = write(base, 'outside.md', setupDocument({ visibility: 'hidden' }));
  mkdirSync(join(root, '.effective-flow'), { recursive: true });
  symlinkSync(outside, join(root, LOCAL_SETUP));
  const { status, envelope, stderr } = runCli(
    ['resolve'],
    JSON.stringify({ cwd: root, tool: 'build' }),
  );
  assert.equal(status, 3);
  assert.equal(envelope.error.code, 'RUNTIME_STATE_UNSAFE');
  assert.match(stderr, /^RUNTIME_STATE_UNSAFE: /);
});

// Invariant: the CLI maps a hidden declaration in a multi-envelope step-0 file to exit 3.
test('cli: a hidden local file with several envelopes exits 3', (t) => {
  const { root } = repository(t);
  write(
    root,
    LOCAL_SETUP,
    setupDocument({ 'review.profile': 'deep' }) +
      '\n' +
      setupDocument({ visibility: 'hidden' }, { language: 'de' }),
  );
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'tracked' }));
  const { status, envelope, stderr } = runCli(
    ['resolve'],
    JSON.stringify({ cwd: root, tool: 'build' }),
  );
  assert.equal(status, 3);
  assert.equal(envelope.error.code, 'RUNTIME_STATE_UNSAFE');
  assert.equal(envelope.error.details.reason, 'hidden-file-multiple-envelopes');
  assert.match(stderr, /^RUNTIME_STATE_UNSAFE: /);
});

// Invariant: the CLI maps a malformed step-0 visibility row to exit 3, never to a fall-through.
test('cli: a hidden local file with a malformed visibility row exits 3', (t) => {
  const { root } = repository(t);
  write(
    root,
    LOCAL_SETUP,
    setupDocument({ visibility: 'hidden' }).replace(
      '| visibility | hidden |',
      '| visibility | hidden | extra |',
    ),
  );
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'tracked' }));
  const { status, envelope, stderr } = runCli(
    ['resolve'],
    JSON.stringify({ cwd: root, tool: 'build' }),
  );
  assert.equal(status, 3);
  assert.equal(envelope.error.code, 'RUNTIME_STATE_UNSAFE');
  assert.equal(envelope.error.details.reason, 'malformed-visibility-row');
  assert.match(stderr, /^RUNTIME_STATE_UNSAFE: /);
});

// Invariant: the CLI maps a local file whose only hidden declaration is an empty-key row to exit 3,
// never to a fall-through to the tracked configuration.
test('cli: a local file whose only hidden declaration is an empty-key row exits 3', (t) => {
  const { root } = repository(t);
  write(root, LOCAL_SETUP, withEmptyKeyHiddenRow(['| review.profile | deep |']));
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'tracked' }));
  const { status, envelope, stderr } = runCli(
    ['resolve'],
    JSON.stringify({ cwd: root, tool: 'build' }),
  );
  assert.equal(status, 3);
  assert.equal(envelope.ok, false);
  assert.equal(envelope.error.code, 'RUNTIME_STATE_UNSAFE');
  assert.deepEqual(envelope.error.details, {
    step: 0,
    path: join(root, LOCAL_SETUP),
    reason: 'unparseable-hidden-declaration',
  });
  assert.match(stderr, /^RUNTIME_STATE_UNSAFE: /);
});

// Invariant: the CLI maps a visible hidden declaration without a parseable envelope to exit 3,
// never to a fall-through to the tracked configuration.
test('cli: a hidden local file with a malformed table header exits 3', (t) => {
  const { root } = repository(t);
  write(root, LOCAL_SETUP, hiddenUnparseableDocument('| Key | Value |', '| Key | Val |'));
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'tracked' }));
  const { status, envelope, stderr } = runCli(
    ['resolve'],
    JSON.stringify({ cwd: root, tool: 'build' }),
  );
  assert.equal(status, 3);
  assert.equal(envelope.ok, false);
  assert.equal(envelope.error.code, 'RUNTIME_STATE_UNSAFE');
  assert.deepEqual(envelope.error.details, {
    step: 0,
    path: join(root, LOCAL_SETUP),
    reason: 'unparseable-hidden-declaration',
  });
  assert.match(stderr, /^RUNTIME_STATE_UNSAFE: /);
});

// Invariant: the CLI maps a hidden row after a one-line HTML comment to exit 3; the raw-line
// candidate scan leaves no comment boundary through which a step-0 file falls through.
test('cli: a hidden row after a one-line HTML comment in a non-hidden local file exits 3', (t) => {
  const { root } = repository(t);
  write(root, LOCAL_SETUP, nonHiddenWithLineBeforeEnvelope(INLINE_COMMENT_HIDDEN_ROW));
  write(root, SETUP_ADR, setupDocument({ 'plan.dir': 'tracked' }));
  const { status, envelope, stderr } = runCli(
    ['resolve'],
    JSON.stringify({ cwd: root, tool: 'build' }),
  );
  assert.equal(status, 3);
  assert.equal(envelope.ok, false);
  assert.equal(envelope.error.code, 'RUNTIME_STATE_UNSAFE');
  assert.deepEqual(envelope.error.details, {
    step: 0,
    path: join(root, LOCAL_SETUP),
    reason: 'unparseable-hidden-declaration',
  });
  assert.match(stderr, /^RUNTIME_STATE_UNSAFE: /);
});

// Invariant: the CLI resolves a valid hidden file whose ordinary row names both `visibility` and
// `hidden` as hidden mode with exit 0; the hidden-candidate scan never stops a well-formed
// non-visibility envelope row.
test('cli: a hidden local file with an ordinary row naming visibility and hidden exits 0', (t) => {
  const { root } = repository(t);
  write(
    root,
    LOCAL_SETUP,
    withOrdinaryHiddenRow({ visibility: 'hidden', 'review.profile': 'deep' }),
  );
  write(root, SETUP_ADR, setupDocument({ 'review.profile': 'focused' }));
  const { status, envelope, stderr } = runCli(
    ['resolve'],
    JSON.stringify({ cwd: root, tool: 'build' }),
  );
  assert.equal(status, 0, stderr);
  assert.equal(envelope.ok, true);
  assert.equal(envelope.data.visibility, 'hidden');
  assert.equal(envelope.data.source.step, 0);
  assert.equal(envelope.data.values['worktree.setup'].value, 'echo hidden visibility');
});

// Invariant: the CLI resolves a valid hidden file with an ordinary `ui.visibility | hidden` row as
// hidden mode with exit 0; only the standalone `visibility` key is reserved from the exemption.
test('cli: a hidden local file with an ordinary ui.visibility row exits 0', (t) => {
  const { root } = repository(t);
  write(
    root,
    LOCAL_SETUP,
    withVisibilityLikeRow({ visibility: 'hidden', 'review.profile': 'deep' }, 'ui.visibility'),
  );
  write(root, SETUP_ADR, setupDocument({ 'review.profile': 'focused' }));
  const { status, envelope, stderr } = runCli(
    ['resolve'],
    JSON.stringify({ cwd: root, tool: 'build' }),
  );
  assert.equal(status, 0, stderr);
  assert.equal(envelope.ok, true);
  assert.equal(envelope.data.visibility, 'hidden');
  assert.equal(envelope.data.source.step, 0);
});

test('cli: git that cannot be found exits 1', (t) => {
  const { root } = plainDirectory(t);
  const { status, envelope } = runCli(['resolve'], JSON.stringify({ cwd: root, tool: 'build' }), {
    PATH: '',
  });
  assert.equal(status, 1);
  assert.equal(envelope.error.code, 'GIT_FAILED');
});

test('cli: main accepts injected io and reports the exit code through setExitCode', async (t) => {
  const { root } = plainDirectory(t);
  let out = '';
  let err = '';
  let exitCode = 0;
  const io = {
    input: { cwd: root, tool: 'iterate' },
    stdout: { write: (text) => (out += text) },
    stderr: { write: (text) => (err += text) },
    setExitCode: (code) => (exitCode = code),
  };
  const envelope = await main(['resolve'], io);
  assert.equal(envelope.error.code, 'INVALID_INPUT');
  assert.equal(exitCode, 2);
  assert.equal(JSON.parse(out).ok, false);
  assert.match(err, /^INVALID_INPUT: /);
});

test('cli: the no-ci-policy operation prints one envelope line and exits 0', (t) => {
  const { root } = policyRepository(t, { [NO_CI_BASES]: 'main' });
  const { status, envelope, stderr } = runCli(
    ['no-ci-policy'],
    JSON.stringify({ cwd: root, tool: 'merge-gate', baseRef: 'main' }),
  );
  assert.equal(status, 0, stderr);
  assert.equal(envelope.ok, true);
  assert.equal(envelope.operation, 'no-ci-policy');
  assert.equal(envelope.data.noCiPolicy.active, true);
  const unsafe = runCli(
    ['no-ci-policy'],
    JSON.stringify({ cwd: root, tool: 'merge-gate', baseRef: '--output=x' }),
  );
  assert.equal(unsafe.status, 2);
  assert.equal(unsafe.envelope.error.code, 'INVALID_INPUT');
  assert.match(unsafe.stderr, /^INVALID_INPUT: /);
});

test('cli: the conflict-validation operation prints one envelope line and exits 0', (t) => {
  const { root } = policyRepository(t, { [CONFLICT_VALIDATION]: 'quick' });
  const { status, envelope, stderr } = runCli(
    ['conflict-validation'],
    JSON.stringify({ cwd: root, tool: 'merge-gate', baseRef: 'main' }),
  );
  assert.equal(status, 0, stderr);
  assert.equal(envelope.operation, 'conflict-validation');
  assert.equal(envelope.data.conflictValidation.value, 'quick');
  assert.equal(envelope.data.conflictValidation.baseComparison, 'equal');
});

test('cli: the review-fix-validation operation prints one envelope line and exits 0', (t) => {
  const { root } = policyRepository(t, { [REVIEW_FIX_VALIDATION]: 'quick' });
  const { status, envelope, stderr } = runCli(
    ['review-fix-validation'],
    JSON.stringify({ cwd: root, tool: 'merge-gate', baseRef: 'main' }),
  );
  assert.equal(status, 0, stderr);
  assert.equal(envelope.operation, 'review-fix-validation');
  assert.equal(envelope.data.reviewFixValidation.value, 'quick');
  assert.equal(envelope.data.reviewFixValidation.ceiling, 'quick');
});

// Issue #829: `validation.capacityWaitBudgetMinutes` is a whole-minute budget owned by this resolver.
test('owned key: validation.capacityWaitBudgetMinutes reports valid integers as minutes, zero included', async (t) => {
  const { root } = plainDirectory(t);
  for (const [raw, minutes] of [
    ['120', 120],
    ['0', 0],
    ['5', 5],
    ['525600', 525600],
  ]) {
    write(root, SETUP_ADR, setupDocument({ 'validation.capacityWaitBudgetMinutes': raw }));
    const data = await resolved({ cwd: root, tool: 'build' });
    const entry = data.values['validation.capacityWaitBudgetMinutes'];
    assert.equal(entry.state, 'set', raw);
    assert.equal(entry.minutes, minutes, raw);
    assert.equal(diagnostic(data, 'invalid-value'), undefined, raw);
  }
});

test('owned key: validation.capacityWaitBudgetMinutes stays unreported when unset', async (t) => {
  const { root } = plainDirectory(t);
  write(root, SETUP_ADR, setupDocument({}));
  const data = await resolved({ cwd: root, tool: 'build' });
  assert.equal(data.values['validation.capacityWaitBudgetMinutes'], undefined);
});

test('owned key: validation.capacityWaitBudgetMinutes refuses anything but a bounded non-negative integer', async (t) => {
  const { root } = plainDirectory(t);
  for (const raw of ['-1', '1.5', 'abc', '525601', '1e3', '05', '1000000']) {
    write(root, SETUP_ADR, setupDocument({ 'validation.capacityWaitBudgetMinutes': raw }));
    const data = await resolved({ cwd: root, tool: 'build' });
    const entry = data.values['validation.capacityWaitBudgetMinutes'];
    assert.equal(entry.state, 'invalid', raw);
    assert.equal(entry.minutes, undefined, raw);
    assert.deepEqual(diagnostic(data, 'invalid-value'), {
      code: 'invalid-value',
      key: 'validation.capacityWaitBudgetMinutes',
      raw,
    });
  }
});

test('owned key: validation.capacityWaitBudgetMinutes in the transitional JSON counts only as a JSON integer', async (t) => {
  const { root } = repository(t);
  write(
    root,
    join('.effective-flow', 'config.json'),
    '{"validation":{"capacityWaitBudgetMinutes":30}}',
  );
  const valid = await resolved({ cwd: root, tool: 'build' });
  assert.equal(valid.values['validation.capacityWaitBudgetMinutes'].minutes, 30);
  write(
    root,
    join('.effective-flow', 'config.json'),
    '{"validation":{"capacityWaitBudgetMinutes":"30"}}',
  );
  const text = await resolved({ cwd: root, tool: 'build' });
  assert.equal(text.values['validation.capacityWaitBudgetMinutes'].state, 'invalid');
  assert.ok(codes(text).includes('invalid-value'));
});

// ---------------------------------------------------------------------------------------------
// Tracker label roles

const DEFAULT_LABELS = {
  needsPlanning: 'needs-planning',
  planned: 'planned',
  approved: 'approved',
  inProgress: 'in-progress',
  ready: 'ready',
  wontfix: 'wontfix',
  findingFix: 'bug',
  findingBuild: 'enhancement',
  findingDocs: 'documentation',
  findingRefactor: 'refactoring',
  severityCritical: 'critical',
  severityImportant: 'important',
  severityNote: 'note',
};

async function labelsOf(t, rows) {
  const { root } = repository(t);
  write(root, SETUP_ADR, setupDocument({ 'delivery.prReview': 'off', ...rows }));
  return resolved({ cwd: root, tool: 'issue-buddy' });
}

// Invariant: without rows, and for an unset or `null` row, roles take their defaults; a row
// maps exactly its own role.
test('tracker.labels resolves each role to its default or its mapped name', async (t) => {
  assert.deepEqual((await labelsOf(t, {})).trackerLabels, DEFAULT_LABELS);
  const mapped = await labelsOf(t, {
    'tracker.labels.planned': 'Plan: ready',
    'tracker.labels.approved': 'null',
    'tracker.labels.inProgress': 'effective-flow-issue-in-progress',
    'tracker.labels.ready': 'Ready to plan',
    'tracker.labels.wontfix': 'Declined',
    'tracker.labels.findingFix': 'Defect',
    'tracker.labels.findingBuild': 'Feature',
    'tracker.labels.findingDocs': 'Docs',
    'tracker.labels.findingRefactor': 'Code health',
    'tracker.labels.severityCritical': 'Kritisch',
    'tracker.labels.severityImportant': 'High priority',
    'tracker.labels.severityNote': 'null',
  });
  assert.deepEqual(mapped.trackerLabels, {
    ...DEFAULT_LABELS,
    planned: 'Plan: ready',
    inProgress: 'effective-flow-issue-in-progress',
    ready: 'Ready to plan',
    wontfix: 'Declined',
    findingFix: 'Defect',
    findingBuild: 'Feature',
    findingDocs: 'Docs',
    findingRefactor: 'Code health',
    severityCritical: 'Kritisch',
    severityImportant: 'High priority',
  });
  assert.deepEqual(mapped.diagnostics, []);
});

// Invariant: one unusable name leaves no partial map, so no caller guards or writes with it, and the
// row is named with its reason.
test('an invalid, duplicate or unknown label role yields no map and names the row', async (t) => {
  const cases = [
    [{ 'tracker.labels.planned': 'a, b' }, 'tracker.labels.planned', 'label-name'],
    [{ 'tracker.labels.planned': 'x'.repeat(51) }, 'tracker.labels.planned', 'label-name'],
    [{ 'tracker.labels.planned': 'effective-flow-x' }, 'tracker.labels.planned', 'label-name'],
    [
      { 'tracker.labels.planned': 'effective-flow-needs-planning' },
      'tracker.labels.planned',
      'label-name',
    ],
    [{ 'tracker.labels.planned': 'Approved' }, 'tracker.labels.planned', 'duplicate-label'],
    [
      { 'tracker.labels.planned': 'one', 'tracker.labels.approved': 'ONE' },
      'tracker.labels.planned',
      'duplicate-label',
    ],
    [{ 'tracker.labels.ready': 'BUG' }, 'tracker.labels.ready', 'duplicate-label'],
    [{ 'tracker.labels.done': 'done' }, 'tracker.labels.done', 'not-a-role'],
  ];
  for (const [rows, key, reason] of cases) {
    const data = await labelsOf(t, rows);
    assert.equal(data.trackerLabels, null, JSON.stringify(rows));
    assert.ok(
      data.diagnostics.some((entry) => entry.key === key && entry.reason === reason),
      JSON.stringify(data.diagnostics),
    );
    assert.equal(data.values[key].state, 'invalid');
  }
});

// Invariant: the existing human wontfix input still matches after remapping, so another role
// cannot claim it. An overridden default without a legacy guard can be reused.
test('tracker.labels reserves only effective names and accepted legacy spellings', async (t) => {
  const rows = { 'tracker.labels.wontfix': 'Declined', 'tracker.labels.ready': 'Ready to plan' };
  const key = 'tracker.labels.findingFix';
  const conflict = await labelsOf(t, { ...rows, [key]: 'WonTFix' });
  assert.equal(conflict.trackerLabels, null);
  assert.equal(conflict.values[key].state, 'invalid');
  assert.equal(conflict.values['tracker.labels.wontfix'].state, 'set');
  assert.deepEqual(
    conflict.diagnostics.filter((entry) => entry.reason === 'duplicate-label'),
    [{ code: 'invalid-value', key, raw: 'WonTFix', reason: 'duplicate-label' }],
  );

  const mapped = await labelsOf(t, { ...rows, [key]: 'ready' });
  assert.equal(mapped.trackerLabels.findingFix, 'ready');
  const wontfixNames = roleLabelNames(mapped.trackerLabels, 'wontfix');
  assert.deepEqual(wontfixNames, ['Declined', 'wontfix']);
  assert.deepEqual(roleLabelNames(DEFAULT_LABELS, 'wontfix'), ['wontfix']);
  assert.equal(carriesLabel(['WONTFIX'], wontfixNames), true);
  assert.equal(carriesLabel(['not-wontfix'], wontfixNames), false);
});

// Invariant: a guard matches the resolved and the older name as whole names, so the generic default
// `in-progress` never catches a label that only contains it.
test('a label guard matches whole names only, the older name included', () => {
  const names = roleLabelNames(DEFAULT_LABELS, 'inProgress');
  assert.deepEqual(names, ['in-progress', TRACKER_LABEL_ROLES.inProgress.legacy]);
  assert.deepEqual(roleLabelNames(DEFAULT_LABELS, 'planned'), ['planned']);
  for (const label of ['in-progress', 'In-Progress', 'effective-flow-issue-in-progress']) {
    assert.equal(carriesLabel(['bug', label], names), true, label);
  }
  for (const label of ['not-in-progress', 'in-progress: review', 'in progress']) {
    assert.equal(carriesLabel([label], names), false, label);
  }
});

// Invariant: `structure.initialization` (the greenfield setup proof) has exactly one valid value,
// `greenfield`; anything else is invalid with an `invalid-value` diagnostic, and an absent row is
// unset. A JSON list carrying the same text is no string and stays invalid.
test('structure.initialization accepts greenfield only', async (t) => {
  for (const [raw, state] of [
    ['greenfield', 'set'],
    ['Greenfield', 'invalid'],
    ['brownfield', 'invalid'],
    ['greenfield, greenfield', 'invalid'],
  ]) {
    const { root } = repository(t);
    write(root, SETUP_ADR, setupDocument({ 'structure.initialization': raw }));
    const data = await resolved({ cwd: root, tool: 'build' });
    assert.equal(data.values['structure.initialization'].state, state, raw);
    const invalid = data.diagnostics.some(
      (entry) => entry.code === 'invalid-value' && entry.key === 'structure.initialization',
    );
    assert.equal(invalid, state === 'invalid', raw);
  }
  const { root } = repository(t);
  write(root, SETUP_ADR, setupDocument({ 'review.profile': 'focused' }));
  const unset = await resolved({ cwd: root, tool: 'build' });
  assert.equal(unset.values['structure.initialization'], undefined);

  const json = repository(t);
  write(
    json.root,
    join('.effective-flow', 'config.json'),
    '{"structure":{"initialization":["greenfield"]}}',
  );
  const list = await resolved({ cwd: json.root, tool: 'build' });
  assert.equal(list.values['structure.initialization'].state, 'invalid');
});

test('structure.activationTarget accepts a literal origin branch only', async (t) => {
  const { root } = plainDirectory(t);
  const key = 'structure.activationTarget';
  write(root, SETUP_ADR, setupDocument({ 'structure.version': '2' }));
  const unset = await resolved({ cwd: root, tool: 'flow-upgrade' });
  assert.equal(unset.values[key], undefined);
  for (const raw of ['origin/main', 'origin/pilot/2.0']) {
    write(root, SETUP_ADR, setupDocument({ [key]: raw }));
    const data = await resolved({ cwd: root, tool: 'flow-upgrade' });
    assert.equal(data.values[key].state, 'set', raw);
    assert.equal(data.values[key].value, raw);
  }
  for (const raw of [
    'null',
    'true',
    'main',
    'upstream/main',
    'refs/remotes/origin/main',
    'origin/HEAD',
    'origin/',
    'origin//main',
    'origin/-main',
    'origin/main/',
    'origin/.pilot',
    'origin/pilot.lock/branch',
    'origin/pilot..main',
    'origin/main@{1}',
    'origin/main^',
    'origin/main next',
    'origin/main, origin/next',
  ]) {
    write(root, SETUP_ADR, setupDocument({ [key]: raw }));
    const data = await resolved({ cwd: root, tool: 'flow-upgrade' });
    assert.equal(data.values[key].state, 'invalid', raw);
    assert.equal(data.values[key].value, null, raw);
    assert.ok(
      data.diagnostics.some((entry) => entry.code === 'invalid-value' && entry.key === key),
      raw,
    );
  }
});

test('structure.activationTarget rejects a transitional JSON list with a valid-looking raw cell', async (t) => {
  const { root } = repository(t);
  const key = 'structure.activationTarget';
  const source = join('.effective-flow', 'config.json');
  for (const [activationTarget, state] of [
    ['origin/pilot', 'set'],
    [['origin/pilot'], 'invalid'],
  ]) {
    write(root, source, JSON.stringify({ structure: { activationTarget } }));
    const data = await resolved({ cwd: root, tool: 'flow-upgrade' });
    assert.equal(data.values[key].state, state);
    assert.equal(data.values[key].raw, 'origin/pilot');
  }
});
