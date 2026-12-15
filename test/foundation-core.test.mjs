import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import nodeFs from 'node:fs/promises';
import {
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
import { test } from 'node:test';

import {
  EVIDENCE_LIMIT,
  FIRST_PLAN_SOURCE,
  executeOperation as foundation,
  exitCodeFor,
  sha256,
} from '../src/scripts/foundation-core.mjs';
import {
  approvalViewFromText,
  executeOperation as approval,
} from '../src/scripts/plan-approval-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import { executeOperation as deltas } from '../src/scripts/requirement-deltas-core.mjs';
import { entryStateText, readSystemState } from '../src/scripts/system-state-core.mjs';

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
};
const CONCEPT = 'docs/concept/2026-12-08-shop.md';
const HIDDEN_CONCEPT = '.effective-flow/concept/2026-12-08-shop.md';
const PLAN = 'docs/plan/2026-12-15-first-slice.md';
const HIDDEN_PLAN = '.effective-flow/plan/2026-12-15-first-slice.md';
const HIDDEN_SETUP =
  '# Effective Flow project setup\n\n## Status\n\nActive\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n| visibility | hidden |\n';

const deps = () => ({ runner: createProcessRunner(), env: GIT_ENV });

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
}

// A fresh repository with `.effective-flow/` excluded; `files` are written and, with `commit`,
// committed. Without `commit` the repository has no commit at all.
function repository(t, { files = {}, commit = true, untracked = {} } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-foundation-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'main');
  mkdirSync(root);
  git(root, 'init', '--quiet', '--initial-branch=main');
  write(root, '.git/info/exclude', '.effective-flow/\n');
  for (const [relative, content] of Object.entries(files)) write(root, relative, content);
  if (commit && Object.keys(files).length > 0) {
    git(root, 'add', '-A');
    git(root, 'commit', '--quiet', '-m', 'fixture');
  }
  for (const [relative, content] of Object.entries(untracked)) write(root, relative, content);
  return { base, root };
}

function conceptText(status = 'Elaborated') {
  return [
    '# Shop',
    '',
    `**Concept status:** ${status}`,
    '**Source:** effective-flow concept',
    '',
    '## Approval view',
    '',
    '- **Outcome.** A small shop sells one product.',
    '- **Boundaries.** No payments in the first slice.',
    '',
    '## Problem and motivation',
    '',
    'People want to buy the product.',
    '',
  ].join('\n');
}

// Writes the concept and records a real interactive approval of its view through plan-approval's
// own `view` and `receipt-write`, the helper-pair rule's first helper.
async function approveConcept(root, { hidden = false } = {}) {
  const input = hidden
    ? {
        cwd: root,
        kind: 'concept',
        artifactDir: '.effective-flow/concept',
        file: HIDDEN_CONCEPT,
        hiddenMode: true,
      }
    : { cwd: root, kind: 'concept', artifactDir: 'docs/concept', file: CONCEPT };
  const approvalDeps = { ...deps(), now: () => Date.parse('2026-12-15T09:00:00Z') };
  const viewed = await approval('view', input, approvalDeps);
  assert.equal(viewed.ok, true, JSON.stringify(viewed));
  assert.equal(viewed.data.offer, 'ready');
  const receipt = await approval(
    'receipt-write',
    {
      ...input,
      runState: 'interactive',
      invocation: 'top-level',
      confirmedDigest: viewed.data.digest,
    },
    approvalDeps,
  );
  assert.equal(receipt.ok, true, JSON.stringify(receipt));
  return receipt.data;
}

const NEW_ORDER = [
  '## ORD-001: A visitor can order the product',
  '',
  'The shop accepts an order for the one product.',
  '',
  '### Scenario: One order',
  '',
  '- WHEN a visitor orders the product',
  '- THEN the shop records the order',
];

function planText({ concept = `../concept/${CONCEPT.split('/').pop()}` } = {}) {
  return [
    '# First slice',
    '',
    '**Plan status:** Not implemented',
    `**Source:** ${FIRST_PLAN_SOURCE}`,
    '**Base branch:** origin/main',
    '',
    '## Approval view',
    '',
    '**Intent:** A visitor can order the one product.',
    '',
    '## Requirement deltas',
    '',
    '### add ORD-001',
    '',
    'Capability: ordering',
    '',
    '```markdown',
    ...NEW_ORDER,
    '```',
    '',
    '## Requirement',
    '',
    `Deliver the first slice of the [concept](${concept}).`,
    '',
  ].join('\n');
}

function entryText(planLink = '../plan/2026-12-15-first-slice.md') {
  return [
    '# Shop: sells one product',
    '',
    '## Glossary',
    '',
    '- [Terms](glossary.md)',
    '',
    '## Architecture',
    '',
    '- [Overview](architecture.md)',
    '',
    '## Decisions',
    '',
    '- [Stack](../adr/0001-stack.md) — one Node.js service.',
    '',
    entryStateText('First slice', planLink).trimEnd(),
    '',
  ].join('\n');
}

// The founding files of a standard-mode project.
function foundingFiles() {
  return [
    { path: 'docs/system/index.md', content: entryText() },
    {
      path: 'docs/system/glossary.md',
      content: '# Glossary\n\n- **Order**: a request to buy. Avoid: purchase.\n',
    },
    {
      path: 'docs/system/architecture.md',
      content: '# Architecture\n\n## Components\n\n- One service.\n',
    },
    { path: 'docs/adr/0001-stack.md', content: '# Stack\n\nOne Node.js service.\n' },
    { path: PLAN, content: planText() },
  ];
}

function digests(files) {
  return files.map((file) => ({ path: file.path, digest: sha256(file.content) }));
}

async function ok(operation, input) {
  const envelope = await foundation(operation, input, deps());
  assert.equal(envelope.ok, true, JSON.stringify(envelope));
  return envelope.data;
}

async function refused(operation, input, code, extra) {
  const envelope = await foundation(operation, input, { ...deps(), ...extra });
  assert.equal(envelope.ok, false, JSON.stringify(envelope));
  assert.equal(envelope.error.code, code, JSON.stringify(envelope.error));
  return envelope.error;
}

// Every file below `root` outside `.git`, with its bytes.
function snapshot(root) {
  const files = {};
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const absolute = join(dir, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else files[absolute.slice(root.length + 1)] = readFileSync(absolute, 'utf8');
    }
  };
  visit(root);
  return files;
}

// ---------------------------------------------------------------------------------------------
// classify

// Invariant: only a repository without product files and without Flow structure is eligible; the
// bootstrap set (readme, licence, ignore and editor files, agent instructions, concepts, the setup
// ADR) never counts as product evidence.
test('classify: an empty repository and a bootstrap-only repository are eligible', async (t) => {
  const empty = repository(t, { commit: false });
  const fresh = await ok('classify', { cwd: empty.root });
  assert.equal(fresh.classification, 'eligible');
  assert.deepEqual(fresh.reasons, ['no-product-evidence']);

  const bootstrap = repository(t, {
    files: {
      'README.md': '# Shop\n',
      LICENSE: 'MIT\n',
      'COPYING.txt': 'MIT\n',
      '.gitignore': 'node_modules\n',
      '.gitattributes': '* text=auto\n',
      '.editorconfig': 'root = true\n',
      'AGENTS.md': '**Effective Flow project setup:** docs/adr/effective-flow-project-setup.md\n',
      'CLAUDE.md': '@AGENTS.md\n',
      [CONCEPT]: conceptText(),
      'docs/adr/effective-flow-project-setup.md':
        '# Effective Flow project setup\n\n## Status\n\nActive\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n| review.profile | focused |\n',
    },
  });
  const data = await ok('classify', { cwd: bootstrap.root });
  assert.equal(data.classification, 'eligible', JSON.stringify(data.evidence));
  assert.equal(data.evidence.productPaths.count, 0);
  assert.equal(data.visibility, 'standard');
});

test('classify: a tracked product file or Flow structure makes a repository established', async (t) => {
  const product = repository(t, { files: { 'README.md': '# Shop\n', 'src/index.js': 'x\n' } });
  const data = await ok('classify', { cwd: product.root });
  assert.equal(data.classification, 'established');
  assert.deepEqual(data.reasons, ['tracked-product-files']);
  assert.deepEqual(data.evidence.productPaths, { paths: ['src/index.js'], count: 1 });

  // A nested README is not at the root, so it is product evidence.
  const nested = repository(t, { files: { 'lib/README.md': '# Lib\n' } });
  assert.equal((await ok('classify', { cwd: nested.root })).classification, 'established');

  const plans = repository(t, {
    commit: false,
    untracked: { 'docs/plan/2026-01-01-x.md': '# X\n' },
  });
  const structure = await ok('classify', { cwd: plans.root });
  assert.equal(structure.classification, 'established');
  assert.ok(structure.reasons.includes('flow-structure'));
  assert.deepEqual(structure.evidence.flowStructure, [
    { kind: 'plan-files', path: 'docs/plan', count: 1 },
  ]);

  const rows = repository(t, {
    files: {
      'docs/adr/effective-flow-project-setup.md':
        '# Effective Flow project setup\n\n## Status\n\nActive\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n| structure.version | 2 |\n',
    },
  });
  const rowData = await ok('classify', { cwd: rows.root });
  assert.equal(rowData.classification, 'established');
  assert.deepEqual(rowData.evidence.flowStructure, [
    { kind: 'structure-row', key: 'structure.version' },
  ]);

  // The product evidence is bounded; its full count is reported.
  const many = {};
  for (let index = 0; index < EVIDENCE_LIMIT + 5; index += 1) many[`src/f${index}.js`] = 'x\n';
  const large = repository(t, { files: many });
  const bounded = await ok('classify', { cwd: large.root });
  assert.equal(bounded.evidence.productPaths.paths.length, EVIDENCE_LIMIT);
  assert.equal(bounded.evidence.productPaths.count, EVIDENCE_LIMIT + 5);
});

test('classify: only untracked product files, or no Git, is ambiguous', async (t) => {
  const untracked = repository(t, {
    files: { 'README.md': '# Shop\n' },
    untracked: { 'index.js': 'x\n' },
  });
  const data = await ok('classify', { cwd: untracked.root });
  assert.equal(data.classification, 'ambiguous');
  assert.deepEqual(data.reasons, ['untracked-files']);
  assert.deepEqual(data.evidence.untrackedPaths, { paths: ['index.js'], count: 1 });

  const plain = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-foundation-plain-')));
  t.after(() => rmSync(plain, { recursive: true, force: true }));
  const none = await ok('classify', { cwd: plain });
  assert.equal(none.classification, 'ambiguous');
  assert.deepEqual(none.reasons, ['not-a-git-repository']);
});

test('classify: hidden mode reads plan and system state below the runtime-state root', async (t) => {
  const { root } = repository(t, { files: { 'README.md': '# Shop\n' } });
  write(root, '.effective-flow/project-setup.md', HIDDEN_SETUP);
  const fresh = await ok('classify', { cwd: root });
  assert.equal(fresh.visibility, 'hidden');
  assert.equal(fresh.classification, 'eligible', JSON.stringify(fresh));
  assert.equal(fresh.dirs.plan, '.effective-flow/plan');
  assert.equal(fresh.dirs.adr, '.effective-flow/adr');

  write(root, '.effective-flow/plan/2026-01-01-x.md', '# X\n');
  const structured = await ok('classify', { cwd: root });
  assert.equal(structured.classification, 'established');
  assert.deepEqual(structured.evidence.flowStructure, [
    { kind: 'plan-files', path: '.effective-flow/plan', count: 1 },
  ]);
});

// ---------------------------------------------------------------------------------------------
// inspect

// Invariant: foundation admits only an `Elaborated` concept whose approval verifies `approved`.
test('inspect: an approved elaborated concept is admitted; draft, unclear, stale or absent is not', async (t) => {
  const { root } = repository(t, { files: { [CONCEPT]: conceptText() } });
  const absent = await ok('inspect', { cwd: root, concept: CONCEPT });
  assert.equal(absent.admission.admitted, false);
  assert.equal(absent.admission.reason, 'approval-absent');
  assert.equal(absent.admission.status, 'elaborated');

  await approveConcept(root);
  const admitted = await ok('inspect', { cwd: root, concept: CONCEPT });
  assert.equal(admitted.admission.admitted, true, JSON.stringify(admitted.admission));
  assert.equal(admitted.admission.approval.state, 'approved');
  assert.match(admitted.admission.approval.line, /^Intent approval: approved \(receipt/);

  // The status is checked separately from the approval: a draft or unclear status blocks.
  write(root, CONCEPT, conceptText('Draft'));
  const draft = await ok('inspect', { cwd: root, concept: CONCEPT });
  assert.equal(draft.admission.admitted, false);
  assert.equal(draft.admission.reason, 'status-draft');
  assert.equal(draft.admission.approval.state, 'approved');
  write(
    root,
    CONCEPT,
    conceptText('Elaborated').replace('**Concept status:**', '**Konzeptstatus:**'),
  );
  const mixed = await ok('inspect', { cwd: root, concept: CONCEPT });
  assert.equal(mixed.admission.reason, 'status-unclear');

  // An edited view makes the receipt stale.
  write(root, CONCEPT, conceptText().replace('one product', 'two products'));
  const stale = await ok('inspect', { cwd: root, concept: CONCEPT });
  assert.equal(stale.admission.admitted, false);
  assert.equal(stale.admission.reason, 'approval-stale');

  const missing = await ok('inspect', { cwd: root, concept: 'docs/concept/none.md' });
  assert.equal(missing.admission.reason, 'concept-not-found');
  const outside = await ok('inspect', { cwd: root, concept: 'docs/other/x.md' });
  assert.equal(outside.admission.reason, 'outside-concept-dir');
});

test('inspect: each intended file is absent, identical, conflict or unsafe', async (t) => {
  const { base, root } = repository(t, {
    files: { [CONCEPT]: conceptText(), 'docs/adr/0001-stack.md': '# Old stack\n' },
  });
  write(
    root,
    'docs/system/glossary.md',
    '# Glossary\n\n- **Order**: a request to buy. Avoid: purchase.\n',
  );
  mkdirSync(join(base, 'elsewhere'));
  symlinkSync(join(base, 'elsewhere'), join(root, 'docs/plan'));
  const files = foundingFiles();
  const data = await ok('inspect', {
    cwd: root,
    concept: CONCEPT,
    files: [
      ...digests(files),
      { path: '../escape.md', digest: sha256('x') },
      { path: '/etc/passwd', digest: sha256('x') },
      { path: 'src/index.js', digest: sha256('x') },
    ],
  });
  assert.deepEqual(data.files, [
    { path: 'docs/system/index.md', state: 'absent' },
    { path: 'docs/system/glossary.md', state: 'identical' },
    { path: 'docs/system/architecture.md', state: 'absent' },
    { path: 'docs/adr/0001-stack.md', state: 'conflict' },
    { path: PLAN, state: 'unsafe', reason: 'symlink' },
    { path: '../escape.md', state: 'unsafe', reason: 'invalid-path' },
    { path: '/etc/passwd', state: 'unsafe', reason: 'invalid-path' },
    { path: 'src/index.js', state: 'unsafe', reason: 'outside-write-roots' },
  ]);
});

// Invariant: `inspect` hashes intended content itself, so the foundation tool can check its drafts
// without computing a digest by hand, and both input forms decide the same states.
test('inspect: a content entry is hashed like its digest, and a mixed entry is refused', async (t) => {
  const { root } = repository(t, { files: { [CONCEPT]: conceptText() } });
  write(root, 'docs/system/glossary.md', '# Glossary\n');
  const files = [
    { path: 'docs/system/glossary.md', content: '# Glossary\n' },
    { path: 'docs/system/index.md', content: '# Shop: sells\n' },
  ];
  const byContent = await ok('inspect', { cwd: root, concept: CONCEPT, files });
  const byDigest = await ok('inspect', { cwd: root, concept: CONCEPT, files: digests(files) });
  assert.deepEqual(byContent.files, byDigest.files, 'content and digest decide the same states');
  assert.deepEqual(
    byContent.files.map((file) => file.state),
    ['identical', 'absent'],
  );
  const mixed = await foundation(
    'inspect',
    {
      cwd: root,
      concept: CONCEPT,
      files: [{ path: 'docs/system/index.md', content: 'x', digest: sha256('x') }],
    },
    deps(),
  );
  assert.equal(mixed.ok, false);
  assert.equal(mixed.error.code, 'INVALID_INPUT', 'an entry carries exactly one value field');
});

test('inspect: a first plan is found again by its source line and concept link', async (t) => {
  const { root } = repository(t, { files: { [CONCEPT]: conceptText() } });
  write(root, PLAN, planText());
  write(
    root,
    'docs/plan/archive/2026-12-01-other.md',
    planText({ concept: '../../concept/other.md' }),
  );
  write(
    root,
    'docs/plan/2026-12-02-manual.md',
    planText().replace(`**Source:** ${FIRST_PLAN_SOURCE}`, '**Source:** effective-flow plan'),
  );
  const data = await ok('inspect', { cwd: root, concept: CONCEPT });
  assert.deepEqual(data.firstPlans, [{ path: PLAN, title: 'First slice' }]);

  // An archived first plan is still found, its link resolved from the archive directory.
  rmSync(join(root, PLAN));
  write(
    root,
    'docs/plan/archive/2026-12-15-first-slice.md',
    planText({ concept: `../../concept/${CONCEPT.split('/').pop()}` }),
  );
  const archived = await ok('inspect', { cwd: root, concept: CONCEPT });
  assert.deepEqual(archived.firstPlans, [
    { path: 'docs/plan/archive/2026-12-15-first-slice.md', title: 'First slice' },
  ]);
});

// ---------------------------------------------------------------------------------------------
// write

test('write: a conflict or a missing admission writes nothing', async (t) => {
  const { root } = repository(t, { files: { [CONCEPT]: conceptText() } });
  const files = foundingFiles();
  const before = snapshot(root);
  const unapproved = await refused(
    'write',
    { cwd: root, concept: CONCEPT, files },
    'FOUNDATION_NOT_ADMITTED',
  );
  assert.equal(unapproved.details.admission.reason, 'approval-absent');
  assert.deepEqual(snapshot(root), before);

  await approveConcept(root);
  write(root, 'docs/adr/0001-stack.md', '# A different stack\n');
  const withConflict = snapshot(root);
  const error = await refused(
    'write',
    { cwd: root, concept: CONCEPT, files },
    'FOUNDATION_CONFLICT',
  );
  assert.deepEqual(error.details.conflicts, [
    { path: 'docs/adr/0001-stack.md', state: 'conflict' },
  ]);
  assert.deepEqual(snapshot(root), withConflict);
  assert.equal(existsSync(join(root, 'docs/system')), false);
});

// Invariant: a retry keeps identical files and never writes a second first plan.
test('write: writes once, a retry keeps identical files and refuses a second first plan', async (t) => {
  const { root } = repository(t, { files: { [CONCEPT]: conceptText() } });
  await approveConcept(root);
  const files = foundingFiles();
  const first = await ok('write', { cwd: root, concept: CONCEPT, files });
  assert.deepEqual(
    first.written,
    files.map((file) => file.path),
  );
  assert.deepEqual(first.kept, []);
  for (const file of files) assert.equal(readFileSync(join(root, file.path), 'utf8'), file.content);

  const again = await ok('write', { cwd: root, concept: CONCEPT, files });
  assert.deepEqual(again.written, []);
  assert.deepEqual(
    again.kept,
    files.map((file) => file.path),
  );
  assert.deepEqual(again.firstPlans, [{ path: PLAN, title: 'First slice' }]);

  const second = files.map((file) =>
    file.path === PLAN ? { ...file, path: 'docs/plan/2026-12-16-first-slice-again.md' } : file,
  );
  const error = await refused(
    'write',
    { cwd: root, concept: CONCEPT, files: second },
    'FOUNDATION_PLAN_EXISTS',
  );
  assert.deepEqual(error.details.refused, ['docs/plan/2026-12-16-first-slice-again.md']);
  assert.equal(existsSync(join(root, 'docs/plan/2026-12-16-first-slice-again.md')), false);
});

test('write: a failure part way removes every file and directory the call created', async (t) => {
  const { root } = repository(t, { files: { [CONCEPT]: conceptText() } });
  await approveConcept(root);
  const before = snapshot(root);
  let links = 0;
  const failing = {
    fs: {
      link: async (from, to) => {
        links += 1;
        if (links === 3) throw Object.assign(new Error('disk full'), { code: 'EIO' });
        return nodeFs.link(from, to);
      },
    },
  };
  const error = await refused(
    'write',
    { cwd: root, concept: CONCEPT, files: foundingFiles() },
    'WRITE_FAILED',
    failing,
  );
  assert.equal(error.details.restored, true, JSON.stringify(error.details));
  assert.deepEqual(error.details.leftover, []);
  assert.deepEqual(snapshot(root), before);
  assert.equal(existsSync(join(root, 'docs/system')), false);
  assert.equal(existsSync(join(root, 'docs/plan')), false);
});

test('write: invalid input exits 2', async () => {
  const envelope = await foundation(
    'write',
    { cwd: '/x', concept: CONCEPT, files: [{ path: 'a' }] },
    deps(),
  );
  assert.equal(envelope.ok, false);
  assert.equal(envelope.error.code, 'INVALID_INPUT');
  assert.equal(exitCodeFor(envelope), 2);
});

// ---------------------------------------------------------------------------------------------
// The pair: foundation write → system-state read → requirement-deltas apply

// A committed, pushed repository with an approved elaborated concept, the founding files written
// by foundation and committed, so the plan's base branch is fetchable for the delta apply.
async function foundedRepository(t) {
  const { base, root } = repository(t, {
    files: { 'README.md': '# Shop\n', [CONCEPT]: conceptText() },
  });
  const origin = join(base, 'origin.git');
  spawnSync('git', ['init', '--quiet', '--bare', origin], { env: GIT_ENV });
  git(root, 'remote', 'add', 'origin', origin);
  await approveConcept(root);
  const written = await ok('write', { cwd: root, concept: CONCEPT, files: foundingFiles() });
  assert.equal(written.written.length, 5);
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'foundation');
  git(root, 'push', '--quiet', 'origin', 'main');
  return { base, root };
}

// Invariant: the entry stays pre-implementation until the first plan's deltas are applied; the
// apply that adds the first capability removes the State section in the same entry edit.
test('pair: foundation write, then requirement-deltas apply clears the entry State', async (t) => {
  const { root } = await foundedRepository(t);
  const state = await readSystemState({ cwd: root, tool: 'plan' }, deps());
  assert.deepEqual(state.entryState, {
    phase: 'pre-implementation',
    title: 'First slice',
    plan: PLAN,
  });

  // A plan the State section does not name leaves it intact.
  const other = 'docs/plan/2026-12-16-other.md';
  write(
    root,
    other,
    planText()
      .replace('ORD-001', 'ORD-009')
      .replace('ORD-001', 'ORD-009')
      .replace('Capability: ordering', 'Capability: returns'),
  );
  const otherDigest = approvalViewFromText(readFileSync(join(root, other), 'utf8'), {
    kind: 'plan',
  }).digest;
  const kept = await deltas(
    'apply',
    {
      cwd: root,
      tool: 'build',
      artifactDir: 'docs/plan',
      file: other,
      approvalDigest: otherDigest,
    },
    deps(),
  );
  assert.equal(kept.data.status, 'applied', JSON.stringify(kept.data));
  assert.equal(kept.data.entryState, 'kept');
  assert.match(readFileSync(join(root, 'docs/system/index.md'), 'utf8'), /^## State$/m);

  const digest = approvalViewFromText(readFileSync(join(root, PLAN), 'utf8'), {
    kind: 'plan',
  }).digest;
  // Archival moves the plan first; the State link still names it by its file name.
  mkdirSync(join(root, 'docs/plan/archive'), { recursive: true });
  git(root, 'mv', PLAN, 'docs/plan/archive/2026-12-15-first-slice.md');
  const applied = await deltas(
    'apply',
    {
      cwd: root,
      tool: 'build',
      artifactDir: 'docs/plan',
      file: 'docs/plan/archive/2026-12-15-first-slice.md',
      approvalDigest: digest,
    },
    deps(),
  );
  assert.equal(applied.ok, true, JSON.stringify(applied));
  assert.equal(applied.data.status, 'applied', JSON.stringify(applied.data));
  assert.equal(applied.data.entryState, 'cleared');
  assert.ok(applied.data.touched.includes('docs/system/index.md'));
  const entry = readFileSync(join(root, 'docs/system/index.md'), 'utf8');
  assert.doesNotMatch(entry, /## State|Pre-implementation/);
  assert.match(entry, /\(specs\/ordering\.md\)/);
  assert.match(readFileSync(join(root, 'docs/system/specs/ordering.md'), 'utf8'), /ORD-001/);
  const after = await readSystemState({ cwd: root, tool: 'plan' }, deps());
  assert.equal(after.entryState, null);
  assert.deepEqual(after.files.find((file) => file.role === 'entry').formViolations, []);

  // A re-apply is a no-op and leaves the cleared entry alone.
  const again = await deltas(
    'apply',
    {
      cwd: root,
      tool: 'build',
      artifactDir: 'docs/plan',
      file: 'docs/plan/archive/2026-12-15-first-slice.md',
      approvalDigest: digest,
    },
    deps(),
  );
  assert.equal(again.data.status, 'unchanged', JSON.stringify(again.data));
  assert.equal(again.data.entryState, null);
});

test('pair: hidden mode writes below the runtime-state root and apply stays pending', async (t) => {
  const { root } = repository(t, { files: { 'README.md': '# Shop\n' } });
  write(root, '.effective-flow/project-setup.md', HIDDEN_SETUP);
  write(root, HIDDEN_CONCEPT, conceptText());
  await approveConcept(root, { hidden: true });
  const files = foundingFiles().map((file) => ({
    path: file.path
      .replace('docs/system/', '.effective-flow/system/')
      .replace('docs/plan/', '.effective-flow/plan/')
      .replace('docs/adr/', '.effective-flow/adr/'),
    content: file.content,
  }));
  const inspected = await ok('inspect', {
    cwd: root,
    concept: HIDDEN_CONCEPT,
    files: digests(files),
  });
  assert.equal(inspected.visibility, 'hidden');
  assert.equal(inspected.admission.admitted, true, JSON.stringify(inspected.admission));
  assert.ok(
    inspected.files.every((file) => file.state === 'absent'),
    JSON.stringify(inspected.files),
  );

  // A hidden project keeps no foundation file in the checkout.
  assert.equal(
    (
      await refused(
        'write',
        { cwd: root, concept: HIDDEN_CONCEPT, files: foundingFiles() },
        'FOUNDATION_CONFLICT',
      )
    ).details.conflicts.length,
    5,
  );
  const written = await ok('write', { cwd: root, concept: HIDDEN_CONCEPT, files });
  assert.equal(written.written.length, 5);
  assert.equal(git(root, 'status', '--porcelain'), '');

  const state = await readSystemState({ cwd: root, tool: 'plan' }, deps());
  assert.equal(state.entryState?.plan, HIDDEN_PLAN);
  const digest = approvalViewFromText(readFileSync(join(root, HIDDEN_PLAN), 'utf8'), {
    kind: 'plan',
  }).digest;
  const applied = await deltas(
    'apply',
    {
      cwd: root,
      tool: 'build',
      artifactDir: '.effective-flow/plan',
      file: HIDDEN_PLAN,
      approvalDigest: digest,
    },
    deps(),
  );
  assert.equal(applied.data.status, 'pending', JSON.stringify(applied.data));
  assert.match(readFileSync(join(root, '.effective-flow/system/index.md'), 'utf8'), /^## State$/m);
});
