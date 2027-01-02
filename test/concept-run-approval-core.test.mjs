// Observer approval of a plan inside an unattended concept run. It is the observer's own statement
// about one plan of one package of one open run: it is accepted nowhere else, and it is never a
// person's approval.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  CONCEPT_RUN_APPROVAL_OPERATIONS,
  collectedPlanApproval,
  conceptRunReferenceValid,
  executeOperation,
  exitCodeFor,
  readConceptRuns,
} from '../src/scripts/concept-run-approval-core.mjs';
import {
  approvalDigest,
  executeOperation as planApproval,
  localApprovalRepositoryId,
} from '../src/scripts/plan-approval-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';

const CLI = fileURLToPath(new URL('../src/scripts/concept-run-approval.mjs', import.meta.url));
const CONCEPT = '2026-12-20-demo-concept';
const PLAN_ID = '2026-12-22-demo-plan';
const PLAN_DIR = 'docs/plan';
const PLAN_FILE = `${PLAN_DIR}/${PLAN_ID}.md`;
const ARCHIVE_FILE = `${PLAN_DIR}/archive/${PLAN_ID}.md`;
const RUN_ID = 'cr-20261227T100000Z-0123abcd';
const OTHER_RUN_ID = 'cr-20261227T110000Z-89abcdef';
const NOW = Date.parse('2026-12-27T12:00:00.000Z');
const APPROVAL_KEYS = [
  'approver',
  'conceptDigest',
  'conceptRunId',
  'fileSha256',
  'package',
  'planId',
  'reason',
  'repository',
  'schemaVersion',
  'serializationVersion',
  'time',
  'verdict',
  'viewDigest',
];

const sha256 = (content) => createHash('sha256').update(content).digest('hex');

const CONCEPT_TEXT = [
  '# Demo concept',
  '',
  '**Concept status:** Elaborated',
  '',
  '## Roadmap and work packages',
  '',
  '1. First package',
  '   - Dependencies: none',
  '2. Second package',
  '   - Dependencies: 1',
  '',
].join('\n');

function planText({
  status = '**Plan status:** Not implemented',
  header = `**Concept package:** ${CONCEPT}#1`,
  view = '**Intent:** Deliver package one.',
  body = 'Ship it.',
  review = '**Result:** Approved',
  openPoints = ['## Open points', '', '- No open points.'],
  extra = [],
} = {}) {
  return [
    '# Demo plan',
    '',
    status,
    ...(header === null ? [] : [header]),
    '',
    ...(view === null ? [] : ['## Approval view', '', view, '']),
    '## Requirement',
    '',
    body,
    '',
    ...extra,
    ...(review === null ? [] : ['## Plan review', '', review, '']),
    ...openPoints,
    '',
  ].join('\n');
}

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
    {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
    },
  );
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

function createRepository(container, name) {
  const repo = join(container, name);
  mkdirSync(repo);
  git(repo, 'init', '--quiet', '-b', 'main');
  git(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  writeFileSync(join(repo, '.git', 'info', 'exclude'), '.effective-flow/\n');
  return repo;
}

// A throw-away repository with one committed reviewed plan and one open concept run.
function createWorld(t) {
  const container = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-concept-run-')));
  t.after(() => rmSync(container, { recursive: true, force: true }));
  const repo = createRepository(container, 'repo');
  mkdirSync(join(repo, PLAN_DIR), { recursive: true });
  const planPath = join(repo, PLAN_FILE);
  writeFileSync(planPath, planText());
  git(repo, 'add', PLAN_FILE);
  git(repo, 'commit', '--quiet', '-m', 'docs: plan');

  const world = {
    container,
    repo,
    planPath,
    repository: localApprovalRepositoryId(realpathSync(join(repo, '.git'))),
    runner: createProcessRunner(),
    clock: NOW,
  };
  world.git = (...args) => git(repo, ...args);
  world.runDir = (runId = RUN_ID) => join(repo, '.effective-flow', 'concept-runs', runId);
  world.approvalFile = (packageNumber = 1, runId = RUN_ID) =>
    join(world.runDir(runId), 'approvals', `${packageNumber}.json`);
  // Writes a run record and its fixed concept copy. `record` and `concept` override fields;
  // `undefined` removes one.
  world.openRun = ({
    runId = RUN_ID,
    content = CONCEPT_TEXT,
    contentPath = `concept/${CONCEPT}.md`,
    record = {},
    concept = {},
  } = {}) => {
    const directory = world.runDir(runId);
    mkdirSync(join(directory, 'concept'), { recursive: true });
    writeFileSync(join(directory, 'concept', `${CONCEPT}.md`), content);
    const contentSha256 = sha256(content);
    const value = {
      schemaVersion: 1,
      conceptRunId: runId,
      status: 'open',
      repository: world.repository,
      concept: {
        artifactId: CONCEPT,
        approvalDigest: approvalDigest({ kind: 'run-concept', contentSha256 }),
        approvedAt: '2026-12-27T09:00:00.000Z',
        contentSha256,
        contentPath,
        ...concept,
      },
      ...record,
    };
    writeFileSync(join(directory, 'run.json'), JSON.stringify(value));
    return value;
  };
  world.input = (operation, overrides = {}) => {
    const base = { runtimeRoot: repo, cwd: repo, conceptRunId: RUN_ID };
    if (operation === 'concept-read') return { ...base, ...overrides };
    const plan = { ...base, package: 1, artifactDir: PLAN_DIR, file: PLAN_FILE };
    const own =
      operation === 'approve'
        ? { role: 'observer', verdict: 'within-concept', reason: 'Fits package one.' }
        : { gate: 'entry' };
    return { ...plan, ...own, ...overrides };
  };
  world.run = (operation, overrides = {}) =>
    executeOperation(operation, world.input(operation, overrides), {
      runner: world.runner,
      now: () => world.clock,
    });
  world.approve = async (overrides = {}) => {
    const envelope = await world.run('approve', overrides);
    assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
    return envelope.data;
  };
  world.verify = async (overrides = {}) => {
    const envelope = await world.run('verify', overrides);
    assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
    return envelope.data;
  };
  world.commit = (message = 'docs: change') => {
    world.git('add', '-A', PLAN_DIR);
    world.git('commit', '--quiet', '-m', message);
    return world.git('rev-parse', 'HEAD');
  };
  return world;
}

// A runner and filesystem that record every use: a refusal before any read leaves them untouched.
function untouchable() {
  const touched = [];
  const trap = new Proxy(
    {},
    {
      get: (target, property) => {
        touched.push(String(property));
        throw new Error(`filesystem used: ${String(property)}`);
      },
    },
  );
  return {
    touched,
    deps: {
      runner: async () => {
        touched.push('runner');
        throw new Error('process started');
      },
      fs: trap,
      fsPromises: trap,
    },
  };
}

const NOWHERE = {
  runtimeRoot: '/nonexistent/effective-flow/runtime',
  cwd: '/nonexistent/effective-flow/checkout',
  conceptRunId: RUN_ID,
};
const NOWHERE_PLAN = { ...NOWHERE, package: 1, artifactDir: PLAN_DIR, file: PLAN_FILE };

// ---------------------------------------------------------------------------------------------
// Refusals before anything is read

test('every role but observer is refused before anything is read', async () => {
  for (const role of ['planner', 'implementer', 'Observer', 'observer ', '', 7, null]) {
    const trap = untouchable();
    const envelope = await executeOperation(
      'approve',
      { ...NOWHERE_PLAN, role, verdict: 'within-concept', reason: 'x' },
      trap.deps,
    );
    assert.equal(envelope.error.code, 'OBSERVER_APPROVAL_FORBIDDEN', String(role));
    assert.equal(exitCodeFor(envelope), 3);
    assert.deepEqual(trap.touched, [], String(role));
  }
});

test('a run ID or package number with path characters is refused before any path is built', async () => {
  const runIds = [
    '../cr-20261227T100000Z-0123abcd',
    `${RUN_ID}/..`,
    `${RUN_ID}/x`,
    `${RUN_ID}\n`,
    'cr-20261227T100000Z-0123ABCD',
    '',
    7,
  ];
  const packages = ['1', '../1', -1, 1.5, Number.MAX_VALUE, null];
  const approve = { role: 'observer', verdict: 'within-concept', reason: 'x' };
  const inputs = (operation, change) =>
    operation === 'approve'
      ? { ...NOWHERE_PLAN, ...approve, ...change }
      : operation === 'verify'
        ? { ...NOWHERE_PLAN, gate: 'entry', ...change }
        : { ...NOWHERE, ...change };
  for (const operation of CONCEPT_RUN_APPROVAL_OPERATIONS) {
    const changes = [
      ...runIds.map((conceptRunId) => ({ conceptRunId })),
      ...(operation === 'concept-read' ? [] : packages.map((value) => ({ package: value }))),
    ];
    for (const change of changes) {
      const trap = untouchable();
      const envelope = await executeOperation(operation, inputs(operation, change), trap.deps);
      assert.equal(envelope.error?.code, 'INVALID_INPUT', `${operation} ${JSON.stringify(change)}`);
      assert.deepEqual(trap.touched, [], `${operation} ${JSON.stringify(change)}`);
    }
  }
});

test('the input schema is closed, and verdict and reason are limited', async (t) => {
  const world = createWorld(t);
  world.openRun();
  for (const overrides of [
    { extra: 1 },
    { verdict: 'approved' },
    { reason: '' },
    { reason: '   ' },
    { reason: 'x'.repeat(301) },
    { reason: 5 },
    { cwd: 'relative' },
    { runtimeRoot: 'relative' },
    { file: undefined },
    { role: undefined },
  ]) {
    const envelope = await world.run('approve', overrides);
    assert.equal(envelope.error?.code, 'INVALID_INPUT', JSON.stringify(overrides));
    assert.equal(exitCodeFor(envelope), 2);
  }
  assert.equal(existsSync(world.approvalFile()), false);
  assert.equal((await executeOperation('nope', {}, { runner: world.runner })).ok, false);
  assert.equal(
    (await executeOperation('verify', world.input('verify'), {})).error.code,
    'INVALID_INPUT',
  );
  assert.equal((await world.approve({ reason: 'x'.repeat(300) })).reason.length, 300);
  assert.equal(
    (await world.approve({ verdict: 'extension-unavoidable' })).verdict,
    'extension-unavoidable',
  );
});

test('conceptRunReferenceValid accepts exactly a run ID and a package number', () => {
  assert.equal(conceptRunReferenceValid({ conceptRunId: RUN_ID, package: 0 }), true);
  for (const value of [
    null,
    [],
    { conceptRunId: RUN_ID },
    { conceptRunId: RUN_ID, package: -1 },
    { conceptRunId: '../x', package: 1 },
    { conceptRunId: RUN_ID, package: 1, extra: true },
  ]) {
    assert.equal(conceptRunReferenceValid(value), false, JSON.stringify(value));
  }
});

// ---------------------------------------------------------------------------------------------
// Approval and record

test('approve writes exactly the record of its run, package, plan and content', async (t) => {
  const world = createWorld(t);
  const run = world.openRun();
  const data = await world.approve();
  assert.equal(data.written, true);
  assert.equal(data.approval, `.effective-flow/concept-runs/${RUN_ID}/approvals/1.json`);
  const stored = JSON.parse(readFileSync(world.approvalFile(), 'utf8'));
  assert.deepEqual(Object.keys(stored).sort(), APPROVAL_KEYS);
  assert.deepEqual(stored, {
    schemaVersion: 1,
    approver: 'observer',
    conceptRunId: RUN_ID,
    package: 1,
    repository: world.repository,
    conceptDigest: run.concept.approvalDigest,
    planId: PLAN_ID,
    viewDigest: data.viewDigest,
    serializationVersion: 'plan-approval-view/v1',
    fileSha256: sha256(planText()),
    verdict: 'within-concept',
    reason: 'Fits package one.',
    time: '2026-12-27T12:00:00.000Z',
  });
  assert.equal('source' in data, false);
});

test('a renewed approval replaces the file and keeps no history', async (t) => {
  const world = createWorld(t);
  world.openRun();
  await world.approve();
  writeFileSync(world.planPath, planText({ view: '**Intent:** Revised.' }));
  assert.equal((await world.verify()).state, 'stale');
  world.clock = NOW + 60_000;
  await world.approve({ verdict: 'extension-unavoidable', reason: 'No option inside.' });
  const stored = JSON.parse(readFileSync(world.approvalFile(), 'utf8'));
  assert.equal(stored.reason, 'No option inside.');
  assert.equal(stored.time, '2026-12-27T12:01:00.000Z');
  assert.deepEqual(readdirSync(dirname(world.approvalFile())), ['1.json']);
  const verified = await world.verify();
  assert.equal(verified.state, 'approved');
  assert.equal(verified.verdict, 'extension-unavoidable');
});

test('approve with a thread is refused for any thread but the recorded observer', async (t) => {
  const world = createWorld(t);
  world.openRun({ record: { observer: { host: 't3-code', threadId: 'thread-new' } } });
  const refused = await world.run('approve', { threadId: 'thread-old' });
  assert.equal(refused.error?.code, 'NOT_OBSERVER', JSON.stringify(refused));
  assert.equal(refused.error.details.observer, 'thread-new');
  assert.equal(exitCodeFor(refused), 3);
  assert.equal(existsSync(world.approvalFile()), false);
  await world.approve({ threadId: 'thread-new' });
  // A caller that states no thread is judged as before.
  await world.approve();
});

// Invariant: the collected hash stands for the plan, so the observer needs no checkout to know
// whether its approval covers it.
test('collectedPlanApproval judges the recorded plan without its checkout', async (t) => {
  const world = createWorld(t);
  const record = world.openRun();
  const run = {
    context: { cwd: world.repo, runner: world.runner, env: process.env },
    directory: world.runDir(),
    repository: world.repository,
    record,
  };
  const plan = { path: PLAN_FILE, sha256: sha256(readFileSync(world.planPath)) };
  const state = async (extra = {}) => {
    const judged = { ...plan, ...extra };
    return (await collectedPlanApproval(run, 1, judged, { fsPromises })).state;
  };
  assert.equal(await state(), 'absent');
  await world.approve();
  rmSync(world.planPath);
  assert.equal(await state(), 'approved');
  assert.equal(await state({ sha256: '0'.repeat(64) }), 'stale');
  assert.equal(await state({ path: `${PLAN_DIR}/2026-12-22-other.md` }), 'invalid');
  // Only an approval since the package's last planning counts; without a usable time none does.
  const { time } = JSON.parse(readFileSync(world.approvalFile(), 'utf8'));
  const later = new Date(Date.parse(time) + 1).toISOString();
  const dispatched = (...times) => [
    {
      number: 1,
      dispatches: [
        ...times.map((at) => ({ stage: 'plan', time: at })),
        { stage: 'implement', time: later },
      ],
    },
  ];
  for (const [packages, expected] of [
    [undefined, 'approved'],
    [[{ number: 1, dispatches: [] }], 'approved'],
    [dispatched(time), 'approved'],
    [dispatched(later, time), 'approved'],
    [dispatched(time, later), 'stale'],
    [dispatched(undefined), 'stale'],
    [dispatched('yesterday'), 'stale'],
  ]) {
    run.record = { ...record, packages };
    assert.equal(await state(), expected, JSON.stringify(packages));
  }
  run.record = record;
  writeFileSync(world.approvalFile(), '{ broken');
  assert.equal(await state(), 'invalid');
});

test('the checkout may be a linked worktree while the run lives in the main checkout', async (t) => {
  const world = createWorld(t);
  world.openRun();
  const worktree = join(world.container, 'worktree');
  world.git('worktree', 'add', '--quiet', '-b', 'package-one', worktree);
  await world.approve({ cwd: worktree });
  assert.equal((await world.verify({ cwd: worktree })).state, 'approved');
  const wrongRoot = await world.run('verify', { cwd: worktree, runtimeRoot: worktree });
  assert.equal(wrongRoot.ok, false);
  assert.equal(wrongRoot.error.code, 'UNSAFE_TARGET');
});

// ---------------------------------------------------------------------------------------------
// Run record

// Runs all three operations against a run that must not be usable.
async function assertUnusableRun(world, { code, state, blocker }, label) {
  for (const operation of ['approve', 'concept-read']) {
    const envelope = await world.run(operation);
    assert.equal(envelope.error?.code, code, `${label}: ${operation}`);
    assert.equal(envelope.error.details.blocker, blocker, `${label}: ${operation}`);
  }
  const verified = await world.verify();
  assert.equal(verified.state, state, label);
  assert.equal(verified.blocker, blocker, label);
  assert.equal(verified.approver, 'observer', label);
  assert.equal(verified.digest, null, label);
}

const NOT_OPEN = { code: 'RUN_NOT_OPEN', state: 'blocked', blocker: 'run-not-open' };
const INVALID_RECORD = {
  code: 'RUN_RECORD_INVALID',
  state: 'invalid',
  blocker: 'run-record-invalid',
};

test('a missing or closed run refuses approve and concept-read and blocks verify', async (t) => {
  const world = createWorld(t);
  await assertUnusableRun(world, NOT_OPEN, 'missing');
  world.openRun();
  await world.approve();
  world.openRun({ record: { status: 'closed' } });
  await assertUnusableRun(world, NOT_OPEN, 'closed');
  // A withdrawn plan never hides the reason.
  rmSync(world.planPath);
  assert.equal((await world.verify()).blocker, 'run-not-open');
});

test('a malformed run record is refused by every operation', async (t) => {
  const world = createWorld(t);
  const cases = {
    'schema version': { record: { schemaVersion: 2 } },
    'other run ID': { record: { conceptRunId: OTHER_RUN_ID } },
    status: { record: { status: 'paused' } },
    repository: { record: { repository: 5 } },
    'no concept': { record: { concept: null } },
    'concept name': { concept: { artifactId: 'demo' } },
    'approval time': { concept: { approvedAt: '2026-12-27' } },
    'content hash form': { concept: { contentSha256: 'A'.repeat(64) } },
    'approval digest': { concept: { approvalDigest: 'a'.repeat(64) } },
    'no content path': { concept: { contentPath: undefined } },
  };
  for (const [label, options] of Object.entries(cases)) {
    world.openRun(options);
    await assertUnusableRun(world, INVALID_RECORD, label);
  }
  for (const [label, raw] of [
    ['not JSON', '{ broken'],
    ['null', 'null'],
    ['array', '[]'],
    ['oversized', JSON.stringify({ ...world.openRun(), padding: 'x'.repeat(1024 * 1024) })],
  ]) {
    writeFileSync(join(world.runDir(), 'run.json'), raw);
    await assertUnusableRun(world, INVALID_RECORD, label);
  }
  assert.equal(existsSync(world.approvalFile()), false);
});

test('a content path that leaves the run directory is refused before any write', async (t) => {
  const world = createWorld(t);
  writeFileSync(join(world.repo, 'outside.md'), CONCEPT_TEXT);
  for (const contentPath of [
    '../cr/concept.md',
    'concept/../../x.md',
    '/etc/passwd',
    './concept/x.md',
    'concept//x.md',
    'concept\\x.md',
    'C:/x.md',
    'concept/\u0000.md',
    'x'.repeat(513),
    '',
  ]) {
    world.openRun({ contentPath });
    await assertUnusableRun(world, INVALID_RECORD, contentPath);
  }
  assert.equal(existsSync(world.approvalFile()), false);
});

test('further fields of a run record are ignored', async (t) => {
  const world = createWorld(t);
  world.openRun({ record: { packages: [], later: true }, concept: { later: 1 } });
  await world.approve();
  assert.equal((await world.verify()).state, 'approved');
});

test('a redirected or committed run record is never read', async (t) => {
  const world = createWorld(t);
  world.openRun();
  const record = join(world.runDir(), 'run.json');
  const moved = join(world.container, 'run.json');
  renameSync(record, moved);
  symlinkSync(moved, record);
  await assertUnusableRun(world, INVALID_RECORD, 'symlinked record');

  rmSync(record);
  renameSync(moved, record);
  world.git('add', '-f', '--', record);
  await assertUnusableRun(world, INVALID_RECORD, 'committed record');
  world.git('rm', '--cached', '-q', '--', record);
  assert.equal((await world.run('concept-read')).ok, true);

  const directory = world.runDir();
  const elsewhere = join(world.container, 'run-directory');
  renameSync(directory, elsewhere);
  symlinkSync(elsewhere, directory);
  await assertUnusableRun(world, INVALID_RECORD, 'symlinked run directory');
});

test('a run of another repository is refused', async (t) => {
  const world = createWorld(t);
  world.openRun({ record: { repository: `local:${'0'.repeat(32)}` } });
  await assertUnusableRun(
    world,
    { code: 'RUN_RECORD_INVALID', state: 'invalid', blocker: 'repository-mismatch' },
    'foreign record',
  );
  // The runtime root and the checkout must be one repository.
  world.openRun();
  const other = createRepository(world.container, 'other');
  mkdirSync(join(other, PLAN_DIR), { recursive: true });
  writeFileSync(join(other, PLAN_FILE), planText());
  const envelope = await world.run('approve', { cwd: other });
  assert.equal(envelope.error.code, 'RUN_RECORD_INVALID');
  assert.equal(envelope.error.details.blocker, 'repository-mismatch');
  assert.equal(existsSync(world.approvalFile()), false);
});

// ---------------------------------------------------------------------------------------------
// Fixed concept copy

test('concept-read returns the absolute path of the fixed copy of an open run', async (t) => {
  const world = createWorld(t);
  const run = world.openRun();
  const envelope = await world.run('concept-read');
  assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
  assert.deepEqual(envelope.data, {
    conceptRunId: RUN_ID,
    concept: CONCEPT,
    conceptDigest: run.concept.approvalDigest,
    contentSha256: run.concept.contentSha256,
    path: join(world.runDir(), 'concept', `${CONCEPT}.md`),
  });
});

test('a missing, changed, redirected or oversized concept copy is refused', async (t) => {
  const world = createWorld(t);
  const copy = join(world.runDir(), 'concept', `${CONCEPT}.md`);
  const outside = join(world.container, 'outside.md');
  writeFileSync(outside, CONCEPT_TEXT);
  const refuse = async (label, reason) => {
    for (const operation of ['concept-read', 'approve']) {
      const envelope = await world.run(operation);
      assert.equal(envelope.error?.code, 'CONCEPT_COPY_INVALID', `${label}: ${operation}`);
      if (reason) assert.equal(envelope.error.details.reason, reason, `${label}: ${operation}`);
    }
  };

  world.openRun();
  rmSync(copy);
  await refuse('missing', 'missing');

  world.openRun();
  appendFileSync(copy, 'x');
  await refuse('changed', 'changed');

  world.openRun();
  rmSync(copy);
  symlinkSync(outside, copy);
  await refuse('symlinked file');

  world.openRun();
  const directory = dirname(copy);
  rmSync(directory, { recursive: true });
  symlinkSync(world.container, directory);
  writeFileSync(join(world.container, `${CONCEPT}.md`), CONCEPT_TEXT);
  await refuse('symlinked directory');
  rmSync(directory);

  world.openRun({ content: `${CONCEPT_TEXT}${'x'.repeat(512 * 1024)}` });
  await refuse('oversized', 'oversized');

  world.openRun({ content: Buffer.concat([Buffer.from(CONCEPT_TEXT), Buffer.from([0xff])]) });
  await refuse('not UTF-8', 'not-utf-8');
  assert.equal(existsSync(world.approvalFile()), false);
});

// ---------------------------------------------------------------------------------------------
// Which plan can be approved

test('only a finished, reviewed plan of exactly this concept and package is approved', async (t) => {
  const world = createWorld(t);
  world.openRun();
  const overBudget = Array.from({ length: 41 }, (_, index) => `- Point ${index}`).join('\n');
  const cases = [
    ['concept-package-mismatch', { header: null }],
    ['concept-package-mismatch', { header: '**Concept package:** 2026-12-20-other#1' }],
    ['concept-package-mismatch', { header: `**Concept package:** ${CONCEPT}#2` }],
    ['concept-package-mismatch', { header: '**Concept package:** nonsense' }],
    ['plan-not-open', { status: '**Plan status:** Implemented' }],
    ['plan-not-open', { status: 'No status.' }],
    ['plan-open-points', { openPoints: ['## Open points', '', '- Who pays?'] }],
    ['plan-open-points', { openPoints: [] }],
    ['plan-review-not-approved', { review: '**Result:** Revision required' }],
    ['plan-review-not-approved', { review: null }],
    [
      'requirement-deltas-invalid',
      { extra: ['## Requirement deltas', '', '### modify BILL-001', ''] },
    ],
    ['requirement-deltas-invalid', { extra: ['## Requirement deltas', '', 'Broken.', ''] }],
    ['approval-view-missing', { view: null }],
    ['approval-view-over-budget', { view: overBudget }],
    ['approval-view-ambiguous', { extra: ['## Approval view', '', 'Second.', ''] }],
  ];
  for (const [blocker, change] of cases) {
    writeFileSync(world.planPath, planText(change));
    const envelope = await world.run('approve');
    assert.equal(envelope.error?.code, 'APPROVAL_REFUSED', `${blocker} ${JSON.stringify(change)}`);
    assert.equal(envelope.error.details.blocker, blocker, JSON.stringify(change));
  }
  assert.equal(existsSync(world.approvalFile()), false);
});

test('requirement deltas are approved only after their precheck passes', async (t) => {
  const world = createWorld(t);
  world.openRun();
  const extra = ['## Requirement deltas', '', '### remove EXP-001', ''];
  writeFileSync(
    world.planPath,
    planText({ extra: [...extra, `Base: ${'a'.repeat(64)}`, ''] }).replace(
      '## Approval view',
      '**Base branch:** origin/integration\n\n## Approval view',
    ),
  );
  const calls = [];
  const approveWith = (precheckDeltas) =>
    executeOperation('approve', world.input('approve'), {
      runner: world.runner,
      now: () => world.clock,
      precheckDeltas,
    });

  const unchecked = await approveWith(undefined);
  assert.equal(unchecked.error.code, 'APPROVAL_REFUSED');
  assert.equal(unchecked.error.details.blocker, 'delta-target-unreadable');
  const stale = { code: 'delta-stale-base', id: 'EXP-001', repair: 'refresh Base' };
  const refused = await approveWith(async () => ({
    passed: false,
    oid: null,
    code: stale.code,
    repair: stale.repair,
    failures: [stale],
    inherited: [],
  }));
  assert.equal(refused.error.details.blocker, 'delta-stale-base');
  assert.equal(refused.error.details.repair, 'refresh Base');
  assert.deepEqual(refused.error.details.failures, [stale]);
  assert.equal(existsSync(world.approvalFile()), false);

  const approved = await approveWith(async (input) => {
    calls.push(input);
    return { passed: true, oid: 'b'.repeat(40), failures: [], inherited: [] };
  });
  assert.equal(approved.ok, true, JSON.stringify(approved.error));
  assert.equal(calls[0].baseBranch, 'origin/integration');
  assert.equal(calls[0].deltas[0].id, 'EXP-001');
  assert.equal((await world.verify()).state, 'approved');
});

test('a package the fixed concept copy does not name exactly once is refused', async (t) => {
  const world = createWorld(t);
  world.openRun();
  writeFileSync(world.planPath, planText({ header: `**Concept package:** ${CONCEPT}#9` }));
  const absent = await world.run('approve', { package: 9 });
  assert.equal(absent.error.details.blocker, 'package-not-in-concept');
  world.openRun({ content: `${CONCEPT_TEXT}1. Repeated\n   - Dependencies: none\n` });
  writeFileSync(world.planPath, planText());
  const repeated = await world.run('approve');
  assert.equal(repeated.error.details.blocker, 'package-not-in-concept');
});

// ---------------------------------------------------------------------------------------------
// Verify

test('verify reports approved with the observer as approver and its own line', async (t) => {
  const world = createWorld(t);
  world.openRun();
  const approval = await world.approve();
  const data = await world.verify();
  assert.equal(data.state, 'approved');
  assert.equal(data.approver, 'observer');
  assert.equal(data.conceptRunId, RUN_ID);
  assert.equal(data.package, 1);
  assert.equal(data.artifactId, PLAN_ID);
  assert.equal(data.repository, world.repository);
  assert.equal(data.gate, 'entry');
  assert.equal(data.verdict, 'within-concept');
  assert.equal(data.digest, approval.viewDigest);
  assert.equal(
    data.line,
    `Observer approval: approved (${RUN_ID}#1, ${approval.viewDigest.slice(0, 12)})`,
  );
  assert.equal('source' in data, false);
  assert.doesNotMatch(data.line, /Intent approval/);
});

test('verify is absent without an approval, for another package and for a new run', async (t) => {
  const world = createWorld(t);
  world.openRun();
  assert.equal((await world.verify()).state, 'absent');
  await world.approve();
  assert.equal((await world.verify({ package: 2 })).state, 'absent');
  world.openRun({ runId: OTHER_RUN_ID });
  const data = await world.verify({ conceptRunId: OTHER_RUN_ID });
  assert.equal(data.state, 'absent');
  assert.equal('source' in data, false);
});

test('an edit outside the view is stale at entry and stays approved at pre-delivery', async (t) => {
  const world = createWorld(t);
  world.openRun();
  await world.approve();
  const completed = planText({
    status: '**Plan status:** Implemented',
    extra: ['## Build completion', '', 'Done.', ''],
  });
  mkdirSync(join(world.repo, PLAN_DIR, 'archive'));
  renameSync(world.planPath, join(world.repo, ARCHIVE_FILE));
  writeFileSync(join(world.repo, ARCHIVE_FILE), completed);
  const commit = world.commit('docs: complete and archive');

  assert.equal((await world.verify({ file: ARCHIVE_FILE })).state, 'stale');
  const delivered = await world.verify({ file: ARCHIVE_FILE, gate: 'pre-delivery', commit });
  assert.equal(delivered.state, 'approved');
  assert.equal(delivered.commit, commit);
  assert.equal(delivered.gate, 'pre-delivery');
});

test('pre-delivery reads the view from the commit, never the working tree', async (t) => {
  const world = createWorld(t);
  world.openRun();
  await world.approve();
  const approved = world.git('rev-parse', 'HEAD');
  writeFileSync(world.planPath, planText({ view: '**Intent:** Something else.' }));
  const atEarlier = await world.verify({ gate: 'pre-delivery', commit: approved });
  assert.equal(atEarlier.state, 'approved');
  const changed = world.commit('docs: change the view');
  writeFileSync(world.planPath, planText());
  const atChanged = await world.verify({ gate: 'pre-delivery', commit: changed });
  assert.equal(atChanged.state, 'stale');
});

test('the same run ID with a changed concept digest makes the approval stale', async (t) => {
  const world = createWorld(t);
  world.openRun();
  await world.approve();
  world.openRun({ content: `${CONCEPT_TEXT}\nMore.\n` });
  assert.equal((await world.verify()).state, 'stale');
});

test('the publication gate accepts a closed run and a changed concept, never a changed view', async (t) => {
  const world = createWorld(t);
  world.openRun();
  await world.approve();
  const commit = world.git('rev-parse', 'HEAD');
  world.openRun({
    content: `${CONCEPT_TEXT}\nMore.\n`,
    record: { status: 'closed', pullRequest: 19 },
  });
  assert.notEqual((await world.verify({ gate: 'pre-delivery', commit })).state, 'approved');
  assert.equal((await world.verify({ gate: 'publication', commit })).state, 'approved');
  writeFileSync(world.planPath, planText({ view: '**Intent:** Something else.' }));
  const changed = world.commit('docs: change the view');
  assert.equal((await world.verify({ gate: 'publication', commit: changed })).state, 'stale');
  world.openRun({ record: { pullRequest: 0 } });
  assert.notEqual((await world.verify({ gate: 'publication', commit })).state, 'approved');
  const missing = await world.run('verify', { gate: 'publication' });
  assert.equal(missing.error.code, 'INVALID_INPUT');
});

test('commit belongs to pre-delivery alone and must be a full, present object ID', async (t) => {
  const world = createWorld(t);
  world.openRun();
  await world.approve();
  const head = world.git('rev-parse', 'HEAD');
  for (const overrides of [
    { gate: 'pre-delivery' },
    { gate: 'entry', commit: head },
    { gate: 'delivery' },
    { gate: 'pre-delivery', commit: head.slice(0, 12) },
    { gate: 'pre-delivery', commit: head.toUpperCase() },
    { gate: 'pre-delivery', commit: 'HEAD' },
  ]) {
    const envelope = await world.run('verify', overrides);
    assert.equal(envelope.error?.code, 'INVALID_INPUT', JSON.stringify(overrides));
  }
  const ghost = await world.run('verify', { gate: 'pre-delivery', commit: 'f'.repeat(40) });
  assert.equal(ghost.error.code, 'COMMIT_NOT_FOUND');
  const absent = await world.run('verify', {
    gate: 'pre-delivery',
    commit: head,
    file: ARCHIVE_FILE,
  });
  assert.equal(absent.error.code, 'NOT_FOUND');
});

test('a malformed, redirected or oversized approval file is invalid', async (t) => {
  const world = createWorld(t);
  world.openRun();
  await world.approve();
  const file = world.approvalFile();
  const stored = JSON.parse(readFileSync(file, 'utf8'));
  const { reason: _reason, ...withoutReason } = stored;
  const malformed = {
    'not JSON': '{ broken',
    null: 'null',
    array: '[]',
    'missing key': JSON.stringify(withoutReason),
    'source key': JSON.stringify({ ...stored, source: 'interactive' }),
    approver: JSON.stringify({ ...stored, approver: 'person' }),
    verdict: JSON.stringify({ ...stored, verdict: 'ok' }),
    'empty reason': JSON.stringify({ ...stored, reason: ' ' }),
    'long reason': JSON.stringify({ ...stored, reason: 'x'.repeat(301) }),
    digest: JSON.stringify({ ...stored, viewDigest: 'abc' }),
    time: JSON.stringify({ ...stored, time: 'yesterday' }),
    'run ID': JSON.stringify({ ...stored, conceptRunId: '../x' }),
    'schema version': JSON.stringify({ ...stored, schemaVersion: 2 }),
    oversized: `${JSON.stringify(stored)}${' '.repeat(8192)}`,
  };
  for (const [label, content] of Object.entries(malformed)) {
    writeFileSync(file, content);
    const data = await world.verify();
    assert.equal(data.state, 'invalid', label);
    assert.equal(data.blocker, 'approval-malformed', label);
  }
  writeFileSync(file, JSON.stringify({ ...stored, serializationVersion: 'v0' }));
  assert.equal((await world.verify()).blocker, 'approval-serialization-unsupported');

  const outside = join(world.container, 'approval.json');
  writeFileSync(outside, JSON.stringify(stored));
  rmSync(file);
  symlinkSync(outside, file);
  assert.equal((await world.verify()).state, 'invalid', 'symlinked approval file');

  rmSync(dirname(file), { recursive: true });
  symlinkSync(world.container, dirname(file));
  writeFileSync(join(world.container, '1.json'), JSON.stringify(stored));
  assert.equal((await world.verify()).state, 'invalid', 'symlinked approvals directory');
  const write = await world.run('approve');
  assert.equal(write.ok, false, 'no write through a symlinked directory');
});

test('an approval of another run, package, plan or repository is invalid', async (t) => {
  const world = createWorld(t);
  world.openRun();
  await world.approve();
  const file = world.approvalFile();
  const stored = JSON.parse(readFileSync(file, 'utf8'));
  for (const change of [
    { conceptRunId: OTHER_RUN_ID },
    { package: 2 },
    { planId: '2026-12-22-other-plan' },
    { repository: `local:${'0'.repeat(32)}` },
  ]) {
    writeFileSync(file, JSON.stringify({ ...stored, ...change }));
    const data = await world.verify();
    assert.equal(data.state, 'invalid', JSON.stringify(change));
    assert.equal(data.blocker, 'approval-identity-mismatch', JSON.stringify(change));
  }
});

test('a copied approval file is not accepted for another package, run or plan', async (t) => {
  const world = createWorld(t);
  world.openRun();
  await world.approve();
  copyFileSync(world.approvalFile(), world.approvalFile(2));
  assert.equal((await world.verify({ package: 2 })).state, 'invalid');

  world.openRun({ runId: OTHER_RUN_ID });
  mkdirSync(dirname(world.approvalFile(1, OTHER_RUN_ID)), { recursive: true });
  copyFileSync(world.approvalFile(), world.approvalFile(1, OTHER_RUN_ID));
  assert.equal((await world.verify({ conceptRunId: OTHER_RUN_ID })).state, 'invalid');

  const other = `${PLAN_DIR}/2026-12-22-other-plan.md`;
  copyFileSync(world.planPath, join(world.repo, other));
  assert.equal((await world.verify({ file: other })).state, 'invalid');
});

// ---------------------------------------------------------------------------------------------
// Never a person's approval

const planVerify = (world, extra = {}) =>
  planApproval(
    'verify',
    { cwd: world.repo, kind: 'plan', artifactDir: PLAN_DIR, file: PLAN_FILE, ...extra },
    { runner: world.runner },
  );

test('plan-approval verify stays absent while an observer approval is in force', async (t) => {
  const world = createWorld(t);
  world.openRun();
  await world.approve();
  assert.equal((await world.verify()).state, 'approved');
  const person = await planVerify(world);
  assert.equal(person.ok, true, JSON.stringify(person.error));
  assert.equal(person.data.state, 'absent');
  assert.equal(person.data.source, null);
  assert.equal(existsSync(join(world.repo, '.effective-flow', 'plan-approvals')), false);
});

test('an observer approval file copied among the receipts is invalid', async (t) => {
  const world = createWorld(t);
  world.openRun();
  await world.approve();
  const receipts = join(world.repo, '.effective-flow', 'plan-approvals');
  mkdirSync(receipts, { recursive: true });
  copyFileSync(world.approvalFile(), join(receipts, `plan-${PLAN_ID}.json`));
  const person = await planVerify(world);
  assert.equal(person.data.state, 'invalid');
  assert.equal(person.data.blocker, 'receipt-malformed');
});

// ---------------------------------------------------------------------------------------------
// CLI

test('cli: one JSON envelope per call, exit 3 for a forbidden role and 2 for bad input', async (t) => {
  const world = createWorld(t);
  world.openRun();
  const call = (argv, payload, raw = JSON.stringify(payload)) => {
    const result = spawnSync(process.execPath, [CLI, ...argv], {
      input: raw,
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' },
    });
    const lines = result.stdout.split('\n').filter(Boolean);
    assert.equal(lines.length, 1, result.stdout);
    return { status: result.status, envelope: JSON.parse(lines[0]), stderr: result.stderr };
  };

  const forbidden = call(['approve'], world.input('approve', { role: 'implementer' }));
  assert.equal(forbidden.status, 3);
  assert.equal(forbidden.envelope.error.code, 'OBSERVER_APPROVAL_FORBIDDEN');
  assert.match(forbidden.stderr, /^OBSERVER_APPROVAL_FORBIDDEN: /);

  for (const [argv, raw] of [
    [[], '{}'],
    [['bogus'], '{}'],
    [['verify', 'extra'], '{}'],
    [['verify'], 'not json'],
    [['verify'], '[]'],
  ]) {
    const result = call(argv, undefined, raw);
    assert.equal(result.status, 2, `${argv} ${raw}`);
    assert.equal(result.envelope.error.code, 'INVALID_INPUT', `${argv} ${raw}`);
  }

  const written = call(['approve'], world.input('approve'));
  assert.equal(written.status, 0, JSON.stringify(written.envelope));
  const verified = call(['verify'], world.input('verify'));
  assert.equal(verified.envelope.data.state, 'approved');
  assert.match(verified.envelope.data.line, /^Observer approval: approved \(cr-/);
  const read = call(['concept-read'], world.input('concept-read'));
  assert.equal(read.status, 0);

  world.openRun({ record: { status: 'closed' } });
  const closed = call(['concept-read'], world.input('concept-read'));
  assert.equal(closed.status, 1);
  assert.equal(closed.envelope.error.code, 'RUN_NOT_OPEN');
});

test('readConceptRuns lists every run in the order they started, damaged ones included', async (t) => {
  const world = createWorld(t);
  const read = () =>
    readConceptRuns({ runtimeRoot: world.repo, cwd: world.repo }, { runner: world.runner });
  assert.deepEqual(await read(), []);
  world.openRun({ runId: OTHER_RUN_ID, record: { status: 'closed' } });
  world.openRun({ record: { pullRequest: 9 } });
  const damaged = 'cr-20261227T120000Z-00000001';
  mkdirSync(world.runDir(damaged));
  writeFileSync(join(world.runDir(damaged), 'run.json'), '{');
  mkdirSync(join(world.runDir(), '..', 'notes'));
  const runs = await read();
  assert.deepEqual(
    runs.map(({ conceptRunId, blocker, record }) => [
      conceptRunId,
      blocker,
      record?.status,
      record?.pullRequest,
    ]),
    [
      [RUN_ID, null, 'open', 9],
      [OTHER_RUN_ID, null, 'closed', undefined],
      [damaged, 'run-record-invalid', undefined, undefined],
    ],
  );
  // A directory that leads elsewhere is refused instead of read.
  const directory = join(world.repo, '.effective-flow', 'concept-runs');
  renameSync(directory, join(world.container, 'elsewhere'));
  symlinkSync(join(world.container, 'elsewhere'), directory);
  await assert.rejects(read());
});
