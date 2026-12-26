import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import nodeFs from 'node:fs/promises';
import {
  appendFileSync,
  constants as fsConstants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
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
const SETUP_ADR = 'docs/adr/effective-flow-project-setup.md';
const setupText = (rows) =>
  `# Effective Flow project setup\n\n## Status\n\nActive\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n${rows.map(([key, value]) => `| ${key} | ${value} |`).join('\n')}\n`;
const GREENFIELD_ROWS = [
  ['structure.version', '2'],
  ['structure.initialization', 'greenfield'],
];
// The setup proof of a new project; foundation admits nothing without it.
const GREENFIELD = Object.freeze({ [SETUP_ADR]: setupText(GREENFIELD_ROWS) });
const HIDDEN_SETUP = setupText([['visibility', 'hidden']]);
const HIDDEN_GREENFIELD_SETUP = setupText([['visibility', 'hidden'], ...GREENFIELD_ROWS]);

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
      'GEMINI.md': '@AGENTS.md\n',
      '.dockerignore': 'node_modules\n',
      '.prettierignore': 'dist\n',
      '.npmignore': 'test\n',
      '.vscode/settings.json': '{}\n',
      '.idea/workspace.xml': '<project/>\n',
      '.github/copilot-instructions.md': 'Read AGENTS.md.\n',
      '.claude/settings.json': '{}\n',
      '.cursor/rules/flow.mdc': 'Read AGENTS.md.\n',
      '.codex/config.toml': 'x = 1\n',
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

  // A configuration that cannot be resolved is named as such, never as a Git failure.
  const broken = repository(t, { files: { 'README.md': '# Shop\n' } });
  write(
    broken.root,
    '.effective-flow/project-setup.md',
    setupText([
      ['visibility', 'hidden'],
      ['visibility', 'hidden'],
    ]),
  );
  const unreadable = await ok('classify', { cwd: broken.root });
  assert.equal(unreadable.classification, 'ambiguous');
  assert.deepEqual(unreadable.reasons, ['configuration-unreadable']);
  assert.ok(unreadable.configError, JSON.stringify(unreadable));
});

// Invariant: a tracked file that is neither bootstrap nor clearly product (other root Markdown,
// other root dot-files and dot-folders) asks instead of counting as eligible or established; a
// real product file beside it still means established.
test('classify: unclassified tracked files are ambiguous, product files beside them established', async (t) => {
  const unclassified = repository(t, {
    files: {
      'README.md': '# Shop\n',
      'CONTRIBUTING.md': '# Contributing\n',
      'CHANGELOG.md': '# Changelog\n',
      '.nvmrc': '24\n',
      '.github/workflows/ci.yml': 'on: push\n',
    },
  });
  const data = await ok('classify', { cwd: unclassified.root });
  assert.equal(data.classification, 'ambiguous');
  assert.deepEqual(data.reasons, ['unclassified-files']);
  assert.deepEqual(data.evidence.unclassifiedPaths, {
    paths: ['.github/workflows/ci.yml', '.nvmrc', 'CHANGELOG.md', 'CONTRIBUTING.md'],
    count: 4,
  });
  assert.equal(data.evidence.productPaths.count, 0);

  for (const product of ['src/index.js', 'package.json', 'Cargo.toml']) {
    const established = repository(t, {
      files: { 'CONTRIBUTING.md': '# Contributing\n', [product]: 'x\n' },
    });
    const result = await ok('classify', { cwd: established.root });
    assert.equal(result.classification, 'established', product);
    assert.deepEqual(result.evidence.productPaths.paths, [product]);
  }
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
  const { root } = repository(t, { files: { ...GREENFIELD, [CONCEPT]: conceptText() } });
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

// Invariant: foundation reads only the status of a concept, so a roadmap with prose dependencies
// and one with exact dependencies are both admitted once approved; the dependency line changes no
// admission.
test('inspect: an approved elaborated concept is admitted with prose and with exact dependencies', async (t) => {
  const roadmap = (dependencies) =>
    [
      '## Roadmap and work packages',
      '',
      '0. **Spike.**',
      `   - Dependencies: ${dependencies[0]}`,
      '   - Handoff: `effective-flow plan "Work package 0 of concept docs/concept/2026-12-08-shop.md: spike"`',
      '1. **Build.**',
      `   - Dependencies: ${dependencies[1]}`,
      '   - Handoff: `effective-flow plan "Work package 1 of concept docs/concept/2026-12-08-shop.md: build"`',
      '',
    ].join('\n');
  const variants = {
    prose: ['none, gates every package below', '0 for the header field'],
    exact: ['none.', '0.'],
    absent: null,
  };
  for (const [kind, dependencies] of Object.entries(variants)) {
    const text =
      dependencies === null
        ? conceptText()
        : conceptText().replace(
            '## Problem and motivation',
            `${roadmap(dependencies)}## Problem and motivation`,
          );
    const { root } = repository(t, { files: { ...GREENFIELD, [CONCEPT]: text } });
    await approveConcept(root);
    const data = await ok('inspect', { cwd: root, concept: CONCEPT });
    assert.equal(data.admission.admitted, true, `${kind}: ${JSON.stringify(data.admission)}`);
    assert.equal(data.admission.status, 'elaborated', kind);
    assert.equal(data.admission.approval.state, 'approved', kind);
  }
});

// Invariant: foundation admits only a project setup recorded as new (`structure.initialization |
// greenfield`, standard or hidden configuration); an established product belongs to flow-upgrade.
test('inspect: without the greenfield setup row the project is not a new project', async (t) => {
  const { root } = repository(t, { files: { [CONCEPT]: conceptText() } });
  await approveConcept(root);
  const none = await ok('inspect', { cwd: root, concept: CONCEPT });
  assert.equal(none.admission.admitted, false);
  assert.equal(none.admission.reason, 'not-a-new-project');

  // The version row alone is no proof.
  write(root, SETUP_ADR, setupText([GREENFIELD_ROWS[0]]));
  const versionOnly = await ok('inspect', { cwd: root, concept: CONCEPT });
  assert.equal(versionOnly.admission.reason, 'not-a-new-project');
  const refusal = await refused(
    'write',
    { cwd: root, concept: CONCEPT, files: foundingFiles() },
    'FOUNDATION_NOT_ADMITTED',
  );
  assert.equal(refusal.details.admission.reason, 'not-a-new-project');
  assert.equal(existsSync(join(root, 'docs/system')), false);

  write(root, SETUP_ADR, GREENFIELD[SETUP_ADR]);
  assert.equal((await ok('inspect', { cwd: root, concept: CONCEPT })).admission.admitted, true);
});

// Invariant: the ADR directory is a dedicated one; a setup ADR whose directory contains the plan,
// concept or system directory gives foundation no ADR write root.
test('inspect: an ADR directory that contains another Flow directory is no write root', async (t) => {
  const { root } = repository(t, {
    files: {
      'AGENTS.md': '**Effective Flow project setup:** docs/effective-flow-project-setup.md\n',
      'docs/effective-flow-project-setup.md': setupText(GREENFIELD_ROWS),
      [CONCEPT]: conceptText(),
    },
  });
  const data = await ok('inspect', {
    cwd: root,
    concept: CONCEPT,
    files: [
      { path: 'docs/0001-stack.md', content: '# Stack\n' },
      { path: 'docs/system/index.md', content: '# Shop: sells\n' },
    ],
  });
  assert.equal(data.setupAdr, 'docs/effective-flow-project-setup.md');
  assert.equal(data.dirs.adr, null);
  assert.deepEqual(data.files, [
    { path: 'docs/0001-stack.md', state: 'unsafe', reason: 'outside-write-roots' },
    { path: 'docs/system/index.md', state: 'absent' },
  ]);
});

// Invariant: the ADR directory is a dedicated one in the other direction too; a setup ADR inside
// the plan or system directory gives foundation no ADR write root.
test('inspect: an ADR directory inside the plan or system directory is no write root', async (t) => {
  for (const adrDir of ['docs/plan/adr', 'docs/system/adr']) {
    const setupAdr = `${adrDir}/effective-flow-project-setup.md`;
    const { root } = repository(t, {
      files: {
        'AGENTS.md': `**Effective Flow project setup:** ${setupAdr}\n`,
        [setupAdr]: setupText(GREENFIELD_ROWS),
        [CONCEPT]: conceptText(),
      },
    });
    const data = await ok('inspect', { cwd: root, concept: CONCEPT });
    assert.equal(data.setupAdr, setupAdr);
    assert.equal(data.dirs.adr, null, adrDir);
  }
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
  const { root } = repository(t, { files: { ...GREENFIELD, [CONCEPT]: conceptText() } });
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
  const { root } = repository(t, { files: { ...GREENFIELD, [CONCEPT]: conceptText() } });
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

// Invariant: archiving moves a plan without rewriting its links, so an archived first plan still
// carries the `../concept/...` text written from the plan directory and must be found by it.
test('inspect: an archived first plan keeps its plan-directory concept link', async (t) => {
  const { root } = repository(t, { files: { ...GREENFIELD, [CONCEPT]: conceptText() } });
  write(root, 'docs/plan/archive/2026-12-15-first-slice.md', planText());
  const data = await ok('inspect', { cwd: root, concept: CONCEPT });
  assert.deepEqual(data.firstPlans, [
    { path: 'docs/plan/archive/2026-12-15-first-slice.md', title: 'First slice' },
  ]);
});

// Invariant: first-plan discovery is complete or it fails; an unreadable plan or directory never
// reads as "no first plan".
test('inspect: an unreadable plan directory or plan stops discovery', async (t) => {
  const { root } = repository(t, { files: { ...GREENFIELD, [CONCEPT]: conceptText() } });
  const outside = join(root, '..', 'foundation-outside.md');
  writeFileSync(outside, planText());
  t.after(() => rmSync(outside, { force: true }));
  mkdirSync(join(root, 'docs/plan'), { recursive: true });
  symlinkSync(outside, join(root, 'docs/plan/2026-12-15-linked.md'));
  const linked = await refused(
    'inspect',
    { cwd: root, concept: CONCEPT },
    'FOUNDATION_PLAN_UNREADABLE',
  );
  assert.equal(linked.details.reason, 'plan-not-regular');
  rmSync(join(root, 'docs/plan/2026-12-15-linked.md'));

  writeFileSync(join(root, 'docs/plan/2026-12-15-invalid.md'), Buffer.from([0xff, 0xfe, 0xfd]));
  const invalid = await refused(
    'inspect',
    { cwd: root, concept: CONCEPT },
    'FOUNDATION_PLAN_UNREADABLE',
  );
  assert.equal(invalid.details.reason, 'plan-unreadable');
  rmSync(join(root, 'docs/plan/2026-12-15-invalid.md'));

  const failing = {
    runner: createProcessRunner(),
    env: GIT_ENV,
    fs: {
      readdir: async (target, ...rest) => {
        if (String(target).endsWith('docs/plan'))
          throw Object.assign(new Error('x'), { code: 'EACCES' });
        return nodeFs.readdir(target, ...rest);
      },
    },
  };
  const denied = await foundation('inspect', { cwd: root, concept: CONCEPT }, failing);
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, 'FOUNDATION_PLAN_UNREADABLE');
  assert.equal(denied.error.details.reason, 'directory-unreadable');
});

// Invariant: two concurrent writes naming different first-plan files create at most one plan.
test('write: concurrent writes with different plan names create one first plan', async (t) => {
  const { root } = repository(t, { files: { ...GREENFIELD, [CONCEPT]: conceptText() } });
  await approveConcept(root);
  const named = (name) => [
    ...foundingFiles().filter((file) => file.path !== PLAN && file.path !== 'docs/system/index.md'),
    { path: `docs/plan/${name}.md`, content: planText() },
  ];
  const results = await Promise.all(
    ['2026-12-15-alpha', '2026-12-15-beta'].map((name) =>
      foundation('write', { cwd: root, concept: CONCEPT, files: named(name) }, deps()),
    ),
  );
  assert.equal(results.filter((result) => result.ok).length, 1, JSON.stringify(results));
  const failed = results.find((result) => !result.ok);
  assert.equal(failed.error.code, 'FOUNDATION_PLAN_EXISTS');
  const plans = readdirSync(join(root, 'docs/plan')).filter((name) => name.endsWith('.md'));
  assert.equal(plans.length, 1);
});

// Invariant: the write lock recovers a crashed owner's entry without ever letting two contenders
// proceed together, so many concurrent writers beside leftover entries create one first plan.
test('write: concurrent writers beside crashed lock owners create one first plan', async (t) => {
  const { root } = repository(t, { files: { ...GREENFIELD, [CONCEPT]: conceptText() } });
  await approveConcept(root);
  const gitDir = join(root, '.git');
  for (const name of ['aaaa', 'bbbb']) {
    // A pid no process holds.
    write(root, `.git/foundation-first-plan.lock.entry-dead${name}`, '{"pid":2147483646}');
  }
  const named = (name) => [
    ...foundingFiles().filter((file) => file.path !== PLAN && file.path !== 'docs/system/index.md'),
    { path: `docs/plan/${name}.md`, content: planText() },
  ];
  const names = ['a', 'b', 'c', 'd', 'e', 'f'].map((letter) => `2026-12-15-${letter}`);
  const results = await Promise.all(
    names.map((name) =>
      foundation('write', { cwd: root, concept: CONCEPT, files: named(name) }, deps()),
    ),
  );
  assert.equal(results.filter((result) => result.ok).length, 1, JSON.stringify(results));
  const plans = readdirSync(join(root, 'docs/plan')).filter((name) => name.endsWith('.md'));
  assert.equal(plans.length, 1);
  assert.deepEqual(
    readdirSync(gitDir).filter((name) => name.startsWith('foundation-first-plan.lock')),
    [],
  );
});

// Invariant: an unreadable lock entry is never released by age, so a live writer's entry whose read
// failed keeps every other writer out of the final plan scan.
test('write: an old unreadable lock entry keeps the lock held', async (t) => {
  const { root } = repository(t, { files: { ...GREENFIELD, [CONCEPT]: conceptText() } });
  await approveConcept(root);
  const entry = join(root, '.git/foundation-first-plan.lock.entry-unreadable');
  write(root, '.git/foundation-first-plan.lock.entry-unreadable', 'not json');
  const old = new Date(Date.now() - 10 * 60 * 1000);
  utimesSync(entry, old, old);
  const before = snapshot(root);
  const result = await foundation(
    'write',
    { cwd: root, concept: CONCEPT, files: foundingFiles() },
    deps(),
  );
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'WRITE_FAILED');
  assert.equal(result.error.details.cause, 'lock-held');
  assert.equal(readFileSync(entry, 'utf8'), 'not json');
  assert.deepEqual(snapshot(root), before);
});

// ---------------------------------------------------------------------------------------------
// write

test('write: a conflict or a missing admission writes nothing', async (t) => {
  const { root } = repository(t, { files: { ...GREENFIELD, [CONCEPT]: conceptText() } });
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
  const { root } = repository(t, { files: { ...GREENFIELD, [CONCEPT]: conceptText() } });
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

// Invariant: a failure part way never deletes a file the call created, since other writers may
// already have edited it: every created file stays, is reported as left over, and `restored` is false.
test('write: a failure part way keeps and reports every file the call created', async (t) => {
  const { root } = repository(t, { files: { ...GREENFIELD, [CONCEPT]: conceptText() } });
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
  const created = Object.keys(snapshot(root)).filter((relative) => !(relative in before));
  assert.equal(created.length, 2, JSON.stringify(created));
  assert.equal(error.details.restored, false, JSON.stringify(error.details));
  for (const relative of created) {
    assert.ok(error.details.leftover.includes(relative), JSON.stringify(error.details));
  }
  assert.deepEqual(temporaries(root), []);
});

// A filesystem whose `nth` exclusive create matching `pick` writes a partial text and then fails;
// `unlinkFails` makes removing a matching file fail as well.
function failingCreate({ nth, pick, linkUnsupported = false, unlinkFails = false }) {
  let creates = 0;
  return {
    fs: {
      open: async (target, flags, mode) => {
        const handle = await nodeFs.open(target, flags, mode);
        if (typeof flags !== 'number' || (flags & fsConstants.O_CREAT) === 0) return handle;
        if (!pick(String(target))) return handle;
        creates += 1;
        if (creates !== nth) return handle;
        return {
          stat: () => handle.stat(),
          writeFile: async () => {
            await handle.write(Buffer.from('partial'));
            throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
          },
          sync: () => handle.sync(),
          close: () => handle.close(),
        };
      },
      ...(linkUnsupported
        ? {
            link: async () => {
              throw Object.assign(new Error('no hard links'), { code: 'EXDEV' });
            },
          }
        : {}),
      ...(unlinkFails
        ? {
            unlink: async (target) => {
              if (pick(String(target))) {
                throw Object.assign(new Error('denied'), { code: 'EACCES' });
              }
              return nodeFs.unlink(target);
            },
          }
        : {}),
    },
  };
}
const isTemporary = (target) => /\/\.foundation-[0-9a-f]+\.tmp$/.test(target);
const temporaries = (root) =>
  Object.keys(snapshot(root)).filter((relative) => isTemporary(`/${relative}`));

// Invariant: a failure inside a content write (not only at the link) leaves no unreported temporary
// or partial file: a temporary file nobody else sees is removed, a no-hard-link fallback target
// other writers can see is kept and reported, and files created before stay and are reported.
test('write: a failing content write removes its temporary and reports a visible target', async (t) => {
  for (const [label, options] of [
    ['temporary', { nth: 3, pick: isTemporary }],
    ['fallback target', { nth: 3, pick: (target) => !isTemporary(target), linkUnsupported: true }],
  ]) {
    const { root } = repository(t, { files: { ...GREENFIELD, [CONCEPT]: conceptText() } });
    await approveConcept(root);
    const before = snapshot(root);
    const error = await refused(
      'write',
      { cwd: root, concept: CONCEPT, files: foundingFiles() },
      'WRITE_FAILED',
      failingCreate(options),
    );
    assert.equal(error.details.cause, 'ENOSPC', label);
    assert.equal(error.details.restored, false, `${label}: ${JSON.stringify(error.details)}`);
    const created = Object.keys(snapshot(root)).filter((relative) => !(relative in before));
    assert.equal(created.length, 2, `${label}: ${JSON.stringify(created)}`);
    for (const relative of created) {
      assert.ok(
        error.details.leftover.includes(relative),
        `${label}: ${JSON.stringify(error.details)}`,
      );
    }
    assert.deepEqual(temporaries(root), [], label);
  }

  // A temporary file that cannot be removed is reported, never silently left behind.
  const { root } = repository(t, { files: { ...GREENFIELD, [CONCEPT]: conceptText() } });
  await approveConcept(root);
  const stuck = await refused(
    'write',
    { cwd: root, concept: CONCEPT, files: foundingFiles() },
    'WRITE_FAILED',
    failingCreate({ nth: 1, pick: isTemporary, unlinkFails: true }),
  );
  assert.equal(stuck.details.restored, false);
  const left = temporaries(root);
  assert.equal(left.length, 1);
  assert.ok(stuck.details.leftover.includes(left[0]), JSON.stringify(stuck.details));
});

// Invariant: failure cleanup never deletes or moves content another writer put into a file this
// call created: a fallback target edited in place after the failed write, and a created file edited
// right before cleanup, stay under their own names with their content and are reported.
test('write: cleanup keeps and reports a created file another writer changed', async (t) => {
  const { root } = repository(t, { files: { ...GREENFIELD, [CONCEPT]: conceptText() } });
  await approveConcept(root);
  const before = snapshot(root);
  const target = failingCreate({
    nth: 3,
    pick: (name) => !isTemporary(name),
    linkUnsupported: true,
  });
  const baseOpen = target.fs.open;
  let edited = null;
  target.fs.open = async (name, flags, mode) => {
    const handle = await baseOpen(name, flags, mode);
    if (typeof flags !== 'number' || (flags & fsConstants.O_CREAT) === 0 || isTemporary(name)) {
      return handle;
    }
    const close = handle.close.bind(handle);
    handle.close = async () => {
      await close();
      if (edited === null && /partial/.test(readFileSync(name, 'utf8'))) {
        edited = name;
        appendFileSync(name, ' edited by someone else');
      }
    };
    return handle;
  };
  const error = await refused(
    'write',
    { cwd: root, concept: CONCEPT, files: foundingFiles() },
    'WRITE_FAILED',
    target,
  );
  assert.ok(edited !== null, 'the in-place edit ran');
  assert.equal(error.details.restored, false);
  assert.equal(readFileSync(edited, 'utf8'), 'partial edited by someone else');
  assert.ok(error.details.leftover.includes(edited.slice(root.length + 1)));
  assert.deepEqual(temporaries(root), []);
  assert.equal(Object.keys(snapshot(root)).filter((r) => !(r in before)).length, 2);

  // A created file edited right before cleanup stays under its own name, edit included.
  const second = repository(t, { files: { ...GREENFIELD, [CONCEPT]: conceptText() } });
  await approveConcept(second.root);
  let links = 0;
  let first = null;
  const racing = {
    fs: {
      link: async (from, to) => {
        links += 1;
        if (links === 3) {
          appendFileSync(first, '\nedited by someone else');
          throw Object.assign(new Error('disk full'), { code: 'EIO' });
        }
        await nodeFs.link(from, to);
        first ??= to;
      },
    },
  };
  const failed = await refused(
    'write',
    { cwd: second.root, concept: CONCEPT, files: foundingFiles() },
    'WRITE_FAILED',
    racing,
  );
  assert.match(readFileSync(first, 'utf8'), /edited by someone else$/);
  assert.equal(failed.details.restored, false);
  assert.ok(
    failed.details.leftover.includes(first.slice(second.root.length + 1)),
    JSON.stringify(failed.details),
  );
  assert.deepEqual(temporaries(second.root), []);
});

// Invariant: a write names at most one first plan, a direct `plan.dir` file that carries the
// foundation source line and links the concept; anything else is refused before any write.
test('write: a plan target must be the one first plan directly in the plan directory', async (t) => {
  const { root } = repository(t, { files: { ...GREENFIELD, [CONCEPT]: conceptText() } });
  await approveConcept(root);
  const before = snapshot(root);
  const withPlans = (plans) => [...foundingFiles().filter((file) => file.path !== PLAN), ...plans];
  const cases = [
    [
      [
        {
          path: PLAN,
          content: planText().replace(
            `**Source:** ${FIRST_PLAN_SOURCE}`,
            '**Source:** effective-flow plan',
          ),
        },
      ],
      'not-a-first-plan',
    ],
    [[{ path: PLAN, content: planText({ concept: '../concept/other.md' }) }], 'not-a-first-plan'],
    [
      [
        {
          path: 'docs/plan/archive/2026-12-15-first-slice.md',
          content: planText({ concept: `../../concept/${CONCEPT.split('/').pop()}` }),
        },
      ],
      'not-a-direct-plan-file',
    ],
    [
      [{ path: 'docs/plan/sub/2026-12-15-first-slice.md', content: planText() }],
      'not-a-direct-plan-file',
    ],
    [
      [
        { path: PLAN, content: planText() },
        { path: 'docs/plan/2026-12-15-second.md', content: planText() },
      ],
      'more-than-one-plan',
    ],
  ];
  for (const [plans, reason] of cases) {
    const error = await refused(
      'write',
      { cwd: root, concept: CONCEPT, files: withPlans(plans) },
      'FOUNDATION_PLAN_INVALID',
    );
    assert.deepEqual(
      error.details.invalid.map((entry) => entry.reason),
      plans.map(() => reason),
      JSON.stringify(error.details),
    );
    assert.deepEqual(snapshot(root), before, reason);
  }

  // The German source marker is the same first plan.
  const german = planText().replace('**Source:**', '**Quelle:**');
  const written = await ok('write', {
    cwd: root,
    concept: CONCEPT,
    files: withPlans([{ path: PLAN, content: german }]),
  });
  assert.ok(written.written.includes(PLAN));
});

// Invariant: a system entry written beside a first plan carries a `## State` section that parses
// and links that plan; only a retry whose first plan is already archived may write an entry
// without one. A refused entry writes nothing.
test('write: the system entry State must name the first plan', async (t) => {
  const { root } = repository(t, { files: { ...GREENFIELD, [CONCEPT]: conceptText() } });
  await approveConcept(root);
  const before = snapshot(root);
  const ENTRY = 'docs/system/index.md';
  const stateless = `${entryText().split('## State')[0].trimEnd()}\n`;
  const withEntry = (content) =>
    foundingFiles().map((file) => (file.path === ENTRY ? { ...file, content } : file));
  const cases = [
    [
      entryText().replace('[First slice]', '[First ] slice]'),
      'state-malformed',
      'a title with `]` does not parse',
    ],
    [entryText('../plan/2026-12-01-other.md'), 'state-names-another-plan', 'another plan'],
    [stateless, 'state-missing', 'no State beside a new first plan'],
  ];
  for (const [content, reason, label] of cases) {
    const error = await refused(
      'write',
      { cwd: root, concept: CONCEPT, files: withEntry(content) },
      'FOUNDATION_ENTRY_STATE_INVALID',
    );
    assert.equal(error.details.reason, reason, label);
    assert.deepEqual(error.details.plans, [PLAN], label);
    assert.deepEqual(snapshot(root), before, label);
  }

  // Retry with the first plan still active: a drafted entry without State is refused too.
  write(root, PLAN, planText());
  const retry = [{ path: ENTRY, content: stateless }];
  const active = await refused(
    'write',
    { cwd: root, concept: CONCEPT, files: retry },
    'FOUNDATION_ENTRY_STATE_INVALID',
  );
  assert.equal(active.details.reason, 'state-missing');
  assert.equal(existsSync(join(root, ENTRY)), false);

  // Retry after delivery: the archived first plan lets the entry go without State.
  rmSync(join(root, PLAN));
  write(
    root,
    'docs/plan/archive/2026-12-15-first-slice.md',
    planText({ concept: `../../concept/${CONCEPT.split('/').pop()}` }),
  );
  const archived = await ok('write', { cwd: root, concept: CONCEPT, files: retry });
  assert.deepEqual(archived.written, [ENTRY]);
  rmSync(join(root, 'docs/plan'), { recursive: true });
  rmSync(join(root, 'docs/system'), { recursive: true });

  // The valid entry names the new first plan and is written with it.
  const valid = await ok('write', { cwd: root, concept: CONCEPT, files: foundingFiles() });
  assert.ok(valid.written.includes(ENTRY));
  assert.ok(valid.written.includes(PLAN));
});

// Invariant: a first plan another run wrote after the inspection is found by the scan right before
// the first create, so the call refuses instead of writing a second first plan.
test('write: a first plan written meanwhile is found again before the first create', async (t) => {
  const { root } = repository(t, { files: { ...GREENFIELD, [CONCEPT]: conceptText() } });
  await approveConcept(root);
  mkdirSync(join(root, 'docs/plan'), { recursive: true });
  const concurrent = 'docs/plan/2026-12-15-concurrent.md';
  let scans = 0;
  const racing = {
    fs: {
      readdir: async (target, ...rest) => {
        const names = await nodeFs.readdir(target, ...rest);
        if (String(target) === join(root, 'docs/plan')) {
          scans += 1;
          if (scans === 1) write(root, concurrent, planText());
        }
        return names;
      },
    },
  };
  const error = await refused(
    'write',
    { cwd: root, concept: CONCEPT, files: foundingFiles() },
    'FOUNDATION_PLAN_EXISTS',
    racing,
  );
  assert.deepEqual(
    error.details.firstPlans.map((plan) => plan.path),
    [concurrent],
  );
  assert.deepEqual(error.details.refused, [PLAN]);
  assert.equal(existsSync(join(root, PLAN)), false);
  assert.equal(existsSync(join(root, 'docs/system')), false);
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
    files: { ...GREENFIELD, 'README.md': '# Shop\n', [CONCEPT]: conceptText() },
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
  const { base, root } = repository(t, { files: { 'README.md': '# Shop\n' } });
  const setup = '.effective-flow/project-setup.md';
  write(root, setup, HIDDEN_GREENFIELD_SETUP);
  write(root, HIDDEN_CONCEPT, conceptText());
  await approveConcept(root, { hidden: true });
  const linked = join(base, 'linked');
  git(root, 'worktree', 'add', '--quiet', '-b', 'feature', linked);
  const files = foundingFiles().map((file) => ({
    path: file.path
      .replace('docs/system/', '.effective-flow/system/')
      .replace('docs/plan/', '.effective-flow/plan/')
      .replace('docs/adr/', '.effective-flow/adr/'),
    content: file.content,
  }));
  const inspected = await ok('inspect', {
    cwd: linked,
    concept: HIDDEN_CONCEPT,
    files: digests(files),
  });
  assert.equal(inspected.visibility, 'hidden');
  assert.equal(inspected.checkoutRoot, linked);
  assert.equal(inspected.root, root);
  assert.equal(inspected.setupAdr, setup);
  assert.equal(inspected.admission.admitted, true, JSON.stringify(inspected.admission));
  assert.ok(
    inspected.files.every((file) => file.state === 'absent'),
    JSON.stringify(inspected.files),
  );
  const protectedSetup = await ok('inspect', {
    cwd: linked,
    concept: HIDDEN_CONCEPT,
    files: [{ path: setup, content: 'replacement\n' }],
  });
  assert.deepEqual(protectedSetup.files, [
    { path: setup, state: 'unsafe', reason: 'outside-write-roots' },
  ]);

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
