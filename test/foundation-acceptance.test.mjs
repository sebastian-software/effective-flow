// Acceptance chain of work package 10 (initialize new projects from approved concepts). Every
// artifact below is produced by the helper that owns it and fed to the next helper: classify, the
// structure gate, concept and plan approval (`view` + `receipt-write`), foundation inspect and write,
// system-state read and check, and requirement-deltas apply. No intermediate state is hand-written
// where a helper makes it; the setup ADR rows are written the way `setup` writes them.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import { canonicalCapabilitySpecs } from '../src/scripts/capability-specs-core.mjs';
import {
  FIRST_PLAN_SOURCE,
  executeOperation as foundation,
  sha256,
} from '../src/scripts/foundation-core.mjs';
import {
  approvalViewFromText,
  executeOperation as approval,
} from '../src/scripts/plan-approval-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import {
  executeOperation as deltas,
  precheckDeltas,
} from '../src/scripts/requirement-deltas-core.mjs';
import { executeOperation as gate } from '../src/scripts/structure-gate-core.mjs';
import {
  entryStateText,
  executeOperation as systemState,
} from '../src/scripts/system-state-core.mjs';

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
};
const ACTIVE = Object.freeze({ schemaVersion: 1, active: true });
const SETUP_ADR = 'docs/adr/effective-flow-project-setup.md';
const LOCAL_SETUP = '.effective-flow/project-setup.md';
const CONCEPT = 'docs/concept/2026-12-08-shop.md';
const HIDDEN_CONCEPT = '.effective-flow/concept/2026-12-08-shop.md';
const PLAN = 'docs/plan/2026-12-15-first-slice.md';
const HIDDEN_PLAN = '.effective-flow/plan/2026-12-15-first-slice.md';
const GREENFIELD_ROWS = [
  ['structure.version', '2'],
  ['structure.initialization', 'greenfield'],
];

const deps = () => ({ runner: createProcessRunner(), env: GIT_ENV });
const approvalDeps = () => ({
  ...deps(),
  precheckDeltas,
  now: () => Date.parse('2026-12-15T09:00:00Z'),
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
}

// A repository with a bare `origin` and `.effective-flow/` excluded; `files` are committed.
function repository(t, files) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-acceptance-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'main');
  mkdirSync(root);
  git(root, 'init', '--quiet', '--initial-branch=main');
  write(root, '.git/info/exclude', '.effective-flow/\n');
  const origin = join(base, 'origin.git');
  const bare = spawnSync('git', ['init', '--quiet', '--bare', origin], { env: GIT_ENV });
  assert.equal(bare.status, 0);
  git(root, 'remote', 'add', 'origin', origin);
  for (const [relative, content] of Object.entries(files)) write(root, relative, content);
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'fixture');
  return root;
}

function commitAll(root, message) {
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', message);
}

function conceptText(outcome = 'A small shop sells one product.') {
  return [
    '# Shop',
    '',
    '**Concept status:** Elaborated',
    '**Source:** effective-flow concept',
    '',
    '## Approval view',
    '',
    `- **Outcome.** ${outcome}`,
    '- **Boundaries.** No payments in the first slice.',
    '',
    '## Problem and motivation',
    '',
    'People want to buy the product.',
    '',
  ].join('\n');
}

// The ADR table form `setup` writes (see docs/adr/effective-flow-project-setup.md).
function setupAdrText(rows) {
  const table = rows.map(([key, value]) => `| ${key} | ${value} |`).join('\n');
  return `# Effective Flow project setup\n\n## Status\n\nActive\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n${table}\n`;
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

function planText(concept = 'concept/2026-12-08-shop.md') {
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
    `Deliver the first slice of the [concept](../${concept}).`,
    '',
  ].join('\n');
}

// The founding set: entry (with `## State` naming the plan), glossary, architecture overview, one
// ADR and the first plan. `layer` is the prefix of the layer root (`docs` or `.effective-flow`).
function foundingFiles({ hidden = false } = {}) {
  const layer = hidden ? '.effective-flow' : 'docs';
  const plan = hidden ? HIDDEN_PLAN : PLAN;
  return [
    {
      path: `${layer}/system/index.md`,
      content: [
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
        '- [Stack](../adr/0001-stack.md): one Node.js service.',
        '',
        entryStateText('First slice', '../plan/2026-12-15-first-slice.md').trimEnd(),
        '',
      ].join('\n'),
    },
    {
      path: `${layer}/system/glossary.md`,
      content: '# Glossary\n\n- **Order**: a request to buy. Avoid: purchase.\n',
    },
    {
      path: `${layer}/system/architecture.md`,
      content: '# Architecture\n\n## Components\n\n- One service.\n',
    },
    { path: `${layer}/adr/0001-stack.md`, content: '# Stack\n\nOne Node.js service.\n' },
    { path: plan, content: planText(hidden ? 'concept/2026-12-08-shop.md' : undefined) },
  ];
}

// Interactive approval of a concept or plan through the owning helper: `view`, then `receipt-write`
// with the digest `view` returned. The plan is bound to the local repository (`hiddenMode`), since a
// local bare origin has no forge identity.
async function approve(root, kind, { file, artifactDir, hiddenMode = false }) {
  const input = {
    cwd: root,
    kind,
    artifactDir,
    file,
    ...(hiddenMode || kind === 'plan' ? { hiddenMode: true } : {}),
  };
  const viewed = await approval('view', input, approvalDeps());
  assert.equal(viewed.ok, true, JSON.stringify(viewed));
  assert.equal(viewed.data.offer, 'ready', JSON.stringify(viewed.data));
  const receipt = await approval(
    'receipt-write',
    {
      ...input,
      runState: 'interactive',
      invocation: 'top-level',
      confirmedDigest: viewed.data.digest,
    },
    approvalDeps(),
  );
  assert.equal(receipt.ok, true, JSON.stringify(receipt));
  const verified = await approval('verify', input, approvalDeps());
  assert.equal(verified.data.state, 'approved', JSON.stringify(verified.data));
  return viewed.data.digest;
}

const approveConcept = (root, hidden = false) =>
  approve(root, 'concept', {
    file: hidden ? HIDDEN_CONCEPT : CONCEPT,
    artifactDir: hidden ? '.effective-flow/concept' : 'docs/concept',
    hiddenMode: hidden,
  });

async function foundationOk(operation, input) {
  const envelope = await foundation(operation, input, deps());
  assert.equal(envelope.ok, true, JSON.stringify(envelope));
  return envelope.data;
}

async function foundationRefused(input, code) {
  const envelope = await foundation('write', input, deps());
  assert.equal(envelope.ok, false, JSON.stringify(envelope));
  assert.equal(envelope.error.code, code, JSON.stringify(envelope.error));
  return envelope.error;
}

async function preflight(root, tool) {
  const envelope = await gate('preflight', { cwd: root, tool }, { activation: ACTIVE, ...deps() });
  assert.equal(envelope.ok, true, JSON.stringify(envelope));
  return envelope.data;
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
// 1. The empty-repository main path

// Invariant: a fresh repository runs the whole greenfield chain with each helper consuming the
// previous helper's artifact, and the first capability spec appears only when the approved first
// plan's deltas are applied, in the same edit that removes the entry's `## State`.
test('main path: classify, gate, approve, foundation write, approve plan, apply', async (t) => {
  const root = repository(t, { 'README.md': '# Shop\n', [CONCEPT]: conceptText() });

  const classified = await foundationOk('classify', { cwd: root });
  assert.equal(classified.classification, 'eligible');

  // Setup writes the two rows of the greenfield proof after the classification; the rows are
  // structure evidence themselves, so a later classification reads the project as established.
  write(root, SETUP_ADR, setupAdrText(GREENFIELD_ROWS));
  commitAll(root, 'setup');

  for (const tool of ['foundation', 'build']) {
    const decision = await preflight(root, tool);
    assert.equal(decision.outcome, 'current', tool);
    assert.equal(decision.decision, 'proceed', tool);
  }

  // Before concept approval foundation admits nothing.
  const files = foundingFiles();
  const unapproved = await foundationOk('inspect', { cwd: root, concept: CONCEPT, files });
  assert.equal(unapproved.admission.admitted, false);
  assert.equal(unapproved.admission.reason, 'approval-absent');

  await approveConcept(root);
  const inspected = await foundationOk('inspect', { cwd: root, concept: CONCEPT, files });
  assert.equal(inspected.admission.admitted, true, JSON.stringify(inspected.admission));
  assert.ok(inspected.files.every((file) => file.state === 'absent'));
  assert.deepEqual(inspected.firstPlans, []);

  const written = await foundationOk('write', { cwd: root, concept: CONCEPT, files });
  assert.deepEqual(
    written.written,
    files.map((file) => file.path),
  );

  // No capability spec exists before delivery; the entry stays pre-implementation.
  assert.equal(existsSync(join(root, 'docs/system/specs')), false);
  const before = await systemState('read', { cwd: root, tool: 'build' }, deps());
  assert.equal(before.ok, true, JSON.stringify(before));
  assert.deepEqual(before.data.entryState, {
    phase: 'pre-implementation',
    title: 'First slice',
    plan: PLAN,
  });
  const specsBefore = await canonicalCapabilitySpecs({ cwd: root, tool: 'build' }, deps());
  assert.deepEqual(specsBefore.requirements, []);

  // The plan's base branch is fetchable; the plan is approved through the owning helper.
  commitAll(root, 'foundation');
  git(root, 'push', '--quiet', 'origin', 'main');
  const digest = await approve(root, 'plan', { file: PLAN, artifactDir: 'docs/plan' });
  assert.equal(
    digest,
    approvalViewFromText(readFileSync(join(root, PLAN), 'utf8'), { kind: 'plan' }).digest,
    'the approved digest is the plan file as written by foundation',
  );

  const applied = await deltas(
    'apply',
    { cwd: root, tool: 'build', artifactDir: 'docs/plan', file: PLAN, approvalDigest: digest },
    deps(),
  );
  assert.equal(applied.ok, true, JSON.stringify(applied));
  assert.equal(applied.data.status, 'applied', JSON.stringify(applied.data));
  assert.equal(applied.data.entryState, 'cleared');

  assert.match(readFileSync(join(root, 'docs/system/specs/ordering.md'), 'utf8'), /ORD-001/);
  const entry = readFileSync(join(root, 'docs/system/index.md'), 'utf8');
  assert.match(entry, /\(specs\/ordering\.md\)/, 'the capability link is in the entry');
  assert.doesNotMatch(entry, /## State|Pre-implementation/);
  const after = await systemState('read', { cwd: root, tool: 'build' }, deps());
  assert.equal(after.data.entryState, null);
  const checked = await systemState('check', { cwd: root, tool: 'build' }, deps());
  assert.equal(checked.ok, true, JSON.stringify(checked));
  assert.deepEqual(checked.data.failures, [], JSON.stringify(checked.data.failures));
  const specsAfter = await canonicalCapabilitySpecs({ cwd: root, tool: 'build' }, deps());
  assert.deepEqual(
    specsAfter.requirements.map((requirement) => requirement.id),
    ['ORD-001'],
  );
});

// Invariant: the greenfield proof is the setup row, not the version alone; without it the active
// gate stops every gated tool, foundation included.
test('gate: the same repository without the greenfield row is migration-required', async (t) => {
  const root = repository(t, { 'README.md': '# Shop\n', [CONCEPT]: conceptText() });
  assert.equal((await foundationOk('classify', { cwd: root })).classification, 'eligible');
  write(root, SETUP_ADR, setupAdrText([GREENFIELD_ROWS[0]]));
  commitAll(root, 'setup');
  for (const tool of ['foundation', 'build']) {
    const decision = await preflight(root, tool);
    assert.equal(decision.outcome, 'migration-required', tool);
    assert.equal(decision.decision, 'stop', tool);
  }
  // Foundation's own admission needs the same row, even for an approved concept.
  await approveConcept(root);
  const inspected = await foundationOk('inspect', { cwd: root, concept: CONCEPT });
  assert.equal(inspected.admission.admitted, false);
  assert.equal(inspected.admission.reason, 'not-a-new-project');
});

// ---------------------------------------------------------------------------------------------
// 2. Established products and inadmissible concepts

// Invariant: a tracked product file or existing Flow structure is never offered as a new project.
test('classify: a tracked source file and a plan directory each make it established', async (t) => {
  const withSource = repository(t, {
    'README.md': '# Shop\n',
    [CONCEPT]: conceptText(),
    'src/index.js': 'export {};\n',
  });
  const source = await foundationOk('classify', { cwd: withSource });
  assert.equal(source.classification, 'established');
  assert.ok(source.reasons.includes('tracked-product-files'));

  const withPlan = repository(t, {
    'README.md': '# Shop\n',
    [CONCEPT]: conceptText(),
    'docs/plan/2026-12-01-old.md': '# Old\n',
  });
  const plan = await foundationOk('classify', { cwd: withPlan });
  assert.equal(plan.classification, 'established');
  assert.ok(plan.reasons.includes('flow-structure'));
});

// Invariant: only an Elaborated concept whose current approval view was approved admits foundation;
// a changed approval view makes the earlier receipt stale, a Draft never admits.
test('admission: a stale approval and a Draft concept are not admitted', async (t) => {
  const root = repository(t, {
    'README.md': '# Shop\n',
    [SETUP_ADR]: setupAdrText(GREENFIELD_ROWS),
    [CONCEPT]: conceptText(),
  });
  await approveConcept(root);
  const files = foundingFiles();
  assert.equal(
    (await foundationOk('inspect', { cwd: root, concept: CONCEPT, files })).admission.admitted,
    true,
  );

  write(root, CONCEPT, conceptText('A shop sells two products.'));
  const stale = await foundationOk('inspect', { cwd: root, concept: CONCEPT, files });
  assert.equal(stale.admission.admitted, false);
  assert.equal(stale.admission.reason, 'approval-stale', JSON.stringify(stale.admission));
  const before = snapshot(root);
  await foundationRefused({ cwd: root, concept: CONCEPT, files }, 'FOUNDATION_NOT_ADMITTED');
  assert.deepEqual(snapshot(root), before, 'a refused write changes nothing');

  write(root, CONCEPT, conceptText().replace('Elaborated', 'Draft'));
  const draft = await foundationOk('inspect', { cwd: root, concept: CONCEPT, files });
  assert.equal(draft.admission.admitted, false);
  assert.equal(draft.admission.reason, 'status-draft', JSON.stringify(draft.admission));
});

// ---------------------------------------------------------------------------------------------
// 3. Failed and repeated attempts

// Invariant: a conflicting target refuses the whole write before any byte is written.
test('write: a differing pre-existing file refuses with every file left byte-identical', async (t) => {
  const root = repository(t, {
    'README.md': '# Shop\n',
    [SETUP_ADR]: setupAdrText(GREENFIELD_ROWS),
    [CONCEPT]: conceptText(),
    'docs/adr/0001-stack.md': '# A different stack\n',
  });
  await approveConcept(root);
  const before = snapshot(root);
  const error = await foundationRefused(
    { cwd: root, concept: CONCEPT, files: foundingFiles() },
    'FOUNDATION_CONFLICT',
  );
  assert.deepEqual(error.details.conflicts, [
    { path: 'docs/adr/0001-stack.md', state: 'conflict' },
  ]);
  assert.deepEqual(snapshot(root), before);
  assert.equal(existsSync(join(root, 'docs/system')), false);
  assert.equal(existsSync(join(root, 'docs/plan')), false);
});

// Invariant: a retry is idempotent and the concept keeps exactly one first plan; a different new
// plan file is refused rather than written beside it.
test('write: a repeated write keeps one first plan and a second plan file is refused', async (t) => {
  const root = repository(t, {
    'README.md': '# Shop\n',
    [SETUP_ADR]: setupAdrText(GREENFIELD_ROWS),
    [CONCEPT]: conceptText(),
  });
  await approveConcept(root);
  const files = foundingFiles();
  await foundationOk('write', { cwd: root, concept: CONCEPT, files });
  const written = snapshot(root);

  const again = await foundationOk('write', { cwd: root, concept: CONCEPT, files });
  assert.deepEqual(again.written, []);
  assert.deepEqual(
    again.kept,
    files.map((file) => file.path),
  );
  assert.equal(again.firstPlans.length, 1);
  assert.deepEqual(
    readdirSync(join(root, 'docs/plan')).filter((name) => name.endsWith('.md')),
    ['2026-12-15-first-slice.md'],
  );
  assert.deepEqual(snapshot(root), written);

  const other = 'docs/plan/2026-12-16-another.md';
  const error = await foundationRefused(
    {
      cwd: root,
      concept: CONCEPT,
      files: files.map((file) => (file.path === PLAN ? { ...file, path: other } : file)),
    },
    'FOUNDATION_PLAN_EXISTS',
  );
  assert.deepEqual(error.details.refused, [other]);
  assert.equal(existsSync(join(root, other)), false);
  assert.deepEqual(snapshot(root), written);
  assert.equal(sha256(readFileSync(join(root, PLAN), 'utf8')), sha256(files.at(-1).content));
});

// ---------------------------------------------------------------------------------------------
// 4. Hidden mode

// Invariant: a hidden project keeps its foundation below the runtime-state root, the tracked tree
// stays clean, and apply defers (pending) with the entry `## State` kept.
test('hidden mode: write lands under .effective-flow and apply stays pending', async (t) => {
  const root = repository(t, { 'README.md': '# Shop\n' });
  write(root, LOCAL_SETUP, setupAdrText([['visibility', 'hidden'], ...GREENFIELD_ROWS]));
  write(root, HIDDEN_CONCEPT, conceptText());

  const decision = await preflight(root, 'foundation');
  assert.equal(decision.visibility, 'hidden');
  assert.equal(decision.outcome, 'current', JSON.stringify(decision));
  assert.equal(decision.decision, 'proceed');

  await approveConcept(root, true);
  const files = foundingFiles({ hidden: true });
  const written = await foundationOk('write', { cwd: root, concept: HIDDEN_CONCEPT, files });
  assert.equal(written.visibility, 'hidden');
  assert.equal(written.written.length, 5);
  for (const file of files) assert.equal(readFileSync(join(root, file.path), 'utf8'), file.content);
  assert.equal(existsSync(join(root, 'docs/system')), false);
  assert.equal(git(root, 'status', '--porcelain'), '', 'no tracked or untracked checkout change');

  const state = await systemState('read', { cwd: root, tool: 'build' }, deps());
  assert.equal(state.data.entryState?.plan, HIDDEN_PLAN);

  const digest = await approve(root, 'plan', {
    file: HIDDEN_PLAN,
    artifactDir: '.effective-flow/plan',
    hiddenMode: true,
  });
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
  assert.equal(applied.ok, true, JSON.stringify(applied));
  assert.equal(applied.data.status, 'pending', JSON.stringify(applied.data));
  assert.match(readFileSync(join(root, '.effective-flow/system/index.md'), 'utf8'), /^## State$/m);
  assert.equal(existsSync(join(root, '.effective-flow/system/specs')), false);
});
