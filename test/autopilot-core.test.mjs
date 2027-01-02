// Unit tests of the autopilot decision core: score validation and classification (silent,
// documented, tie, tie re-score, floor, stop option, budget), the plan machine block, the run
// ledger in temporary Git repositories (consent, local-only storage, close), the pull-request
// appendix with its sanitization and content scan, `cleanup`'s ledger inventory and removal, the
// reviewed-plan and delivery records, the gated restore of the run's own plan edit, and the
// planning claim an issue-source run holds from `run-init` to `run-close`.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import {
  APPENDIX_BEGIN,
  APPENDIX_END,
  ATTEMPTS_DIR,
  AUTOPILOT_DIR,
  CONCEPT_RUN_SITES,
  GATE_STOP_KINDS,
  LIMITS,
  DECISION_CAP,
  DELIVERY_BASE_RESULTS,
  DELIVERY_BASE_UNRESOLVED_REASONS,
  DELIVERY_CONFLICT_RESOLUTION_MODES,
  DELIVERY_VALIDATION_MODES,
  MACHINE_BLOCK_BEGIN,
  MACHINE_BLOCK_END,
  MAX_ATTEMPTS,
  MAX_ATTEMPT_CANDIDATES,
  MAX_HOLD_MS,
  MAX_WAIT_MINUTES,
  RUN_OUTCOMES,
  WAITING_FOR,
  WAIT_KINDS,
  WAIT_RESERVE_MS,
  readPackageLedger,
  settlePackageLedger,
  classifyDecision,
  executeOperation,
  extractDecisions,
  exitCodeFor,
  hasResidualMention,
  ledgerRemoval,
  mergeAppendix,
  renderAppendix,
  sanitizeField,
  archivePathFor,
  validateAppendixMarkers,
} from '../src/scripts/autopilot-core.mjs';
import { main } from '../src/scripts/autopilot.mjs';
import { executeOperation as conceptRunApproval } from '../src/scripts/concept-run-approval-core.mjs';
import {
  approvalDigest,
  executeOperation as planApproval,
  gitContext,
  repositoryIdentity,
} from '../src/scripts/plan-approval-core.mjs';
import {
  extractAppendixBlocks,
  neutralizeAppendix,
} from '../src/scripts/autopilot-appendix-core.mjs';
import {
  implementationClaimKey,
  planningClaimAcquire,
  planningClaimKey,
  planningClaimRelease,
} from '../src/scripts/effective-flow-state-planning-claim-core.mjs';
import { executeOperation as conceptDecisions } from '../src/scripts/concept-decisions-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import * as packageRun from './support/concept-run-fixtures.mjs';

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
};
const INSTANT = Date.parse('2026-11-17T08:30:00Z');
const REPOSITORY = 'github.com/example/project';
const SHA = 'a'.repeat(64);

function decision(scores, extra = {}) {
  return {
    site: 'S-CLR',
    question: 'Which storage layout should the cache use?',
    options: scores.map(([label]) => label),
    scores: scores.map(([label, score]) => ({ label, score, reason: `${label} reason` })),
    ...extra,
  };
}

function code(fn) {
  try {
    fn();
  } catch (error) {
    return error.code;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Classification

test('a lead of 4 is silent and lists no alternatives', () => {
  const result = classifyDecision(
    decision([
      ['A', 9],
      ['B', 5],
    ]),
    DECISION_CAP,
  );
  assert.equal(result.outcome, 'decided');
  assert.equal(result.classification, 'silent');
  assert.equal(result.winner.label, 'A');
  assert.deepEqual(result.alternatives, []);
  assert.equal(result.budgetRemaining, DECISION_CAP - 1);
});

test('a lead of 3 or 1 is documented with every alternative within 3 points', () => {
  const three = classifyDecision(
    decision([
      ['A', 5],
      ['B', 8],
      ['C', 2],
    ]),
    DECISION_CAP,
  );
  assert.equal(three.classification, 'documented');
  assert.equal(three.winner.label, 'B');
  assert.deepEqual(
    three.alternatives.map(({ label, score }) => [label, score]),
    [['A', 5]],
  );

  const one = classifyDecision(
    decision([
      ['A', 7],
      ['B', 8],
      ['C', 5],
      ['D', 4],
    ]),
    DECISION_CAP,
  );
  assert.equal(one.classification, 'documented');
  assert.deepEqual(
    one.alternatives.map(({ label }) => label),
    ['A', 'C'],
  );
});

test('a lead of 0 is a tie naming only the tied options', () => {
  const result = classifyDecision(
    decision([
      ['A', 7],
      ['B', 7],
      ['C', 3],
    ]),
    DECISION_CAP,
  );
  assert.equal(result.outcome, 'tie');
  assert.deepEqual(result.tied, ['A', 'B']);
  assert.equal(result.budgetRemaining, DECISION_CAP);
});

test('distinct tie re-scores pick the highest and are always documented', () => {
  const result = classifyDecision(
    decision(
      [
        ['A', 7],
        ['B', 7],
        ['C', 5],
      ],
      {
        tieScores: [
          { label: 'A', score: 6, reason: 'A deeper' },
          { label: 'B', score: 8, reason: 'B deeper' },
        ],
      },
    ),
    DECISION_CAP,
  );
  assert.equal(result.outcome, 'decided');
  assert.equal(result.classification, 'documented');
  assert.equal(result.tieResolved, true);
  assert.equal(result.winner.label, 'B');
  assert.equal(result.winner.rescore, 8);
  assert.deepEqual(
    result.alternatives.map(({ label, rescore }) => [label, rescore]),
    [
      ['A', 6],
      ['C', undefined],
    ],
  );
});

test('duplicate tie re-scores are rejected', () => {
  const input = decision(
    [
      ['A', 7],
      ['B', 7],
    ],
    {
      tieScores: [
        { label: 'A', score: 6, reason: 'x' },
        { label: 'B', score: 6, reason: 'y' },
      ],
    },
  );
  assert.equal(
    code(() => classifyDecision(input, DECISION_CAP)),
    'DUPLICATE_RESCORE',
  );
});

test('re-scores outside the tied set or missing a tied option are rejected', () => {
  const base = [
    ['A', 7],
    ['B', 7],
    ['C', 3],
  ];
  const extra = decision(base, {
    tieScores: [
      { label: 'A', score: 6, reason: 'x' },
      { label: 'B', score: 5, reason: 'y' },
      { label: 'C', score: 4, reason: 'z' },
    ],
  });
  assert.equal(
    code(() => classifyDecision(extra, DECISION_CAP)),
    'INVALID_SCORE',
  );
  const missing = decision(base, { tieScores: [{ label: 'A', score: 6, reason: 'x' }] });
  assert.equal(
    code(() => classifyDecision(missing, DECISION_CAP)),
    'INVALID_SCORE',
  );
});

test('out-of-range, non-integer, missing and escape-option scores are rejected', () => {
  const pair = [
    ['A', 7],
    ['B', 4],
  ];
  for (const bad of [0, 11, 7.5, '7', null]) {
    const input = decision(pair);
    input.scores[0].score = bad;
    assert.equal(
      code(() => classifyDecision(input, DECISION_CAP)),
      'INVALID_SCORE',
      `score ${bad}`,
    );
  }
  const missing = decision(pair);
  missing.scores.pop();
  assert.equal(
    code(() => classifyDecision(missing, DECISION_CAP)),
    'INVALID_SCORE',
  );
  const escape = decision(pair, { options: ['A', 'B', 'Decide later'], escape: ['Decide later'] });
  escape.scores.push({ label: 'Decide later', score: 3, reason: 'later' });
  assert.equal(
    code(() => classifyDecision(escape, DECISION_CAP)),
    'ESCAPE_SCORED',
  );
  const unscoredEscape = decision(pair, {
    options: ['A', 'B', 'Decide later'],
    escape: ['Decide later'],
  });
  assert.equal(classifyDecision(unscoredEscape, DECISION_CAP).winner.label, 'A');
});

test('a winner at or below 2 is a blocker in the first round and after a re-score', () => {
  const first = classifyDecision(
    decision([
      ['A', 2],
      ['B', 1],
    ]),
    DECISION_CAP,
  );
  assert.deepEqual([first.outcome, first.blocker], ['blocker', 'floor']);
  const rescored = classifyDecision(
    decision(
      [
        ['A', 4],
        ['B', 4],
      ],
      {
        tieScores: [
          { label: 'A', score: 2, reason: 'x' },
          { label: 'B', score: 1, reason: 'y' },
        ],
      },
    ),
    DECISION_CAP,
  );
  assert.deepEqual([rescored.outcome, rescored.blocker], ['blocker', 'floor']);
});

test('a single scorable option is chosen silently at 3 and blocked at 2', () => {
  assert.equal(classifyDecision(decision([['A', 3]]), DECISION_CAP).classification, 'silent');
  assert.equal(classifyDecision(decision([['A', 2]]), DECISION_CAP).blocker, 'floor');
});

test('a chosen stop option is a blocker', () => {
  const result = classifyDecision(
    decision(
      [
        ['Continue', 3],
        ['Stop', 9],
      ],
      { stop: ['Stop'] },
    ),
    DECISION_CAP,
  );
  assert.deepEqual([result.outcome, result.blocker], ['blocker', 'stop-option']);
});

test('an exhausted budget is a blocker before any score is read', () => {
  const result = classifyDecision(
    decision([
      ['A', 9],
      ['B', 1],
    ]),
    0,
  );
  assert.deepEqual([result.outcome, result.blocker], ['blocker', 'decision-cap']);
});

test('decision-classify is a pure envelope operation with a caller-error exit code', async () => {
  const ok = await executeOperation('decision-classify', {
    decision: decision([
      ['A', 9],
      ['B', 2],
    ]),
    budgetRemaining: 5,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.data.budgetRemaining, 4);
  const bad = await executeOperation('decision-classify', {
    decision: decision([
      ['A', 11],
      ['B', 2],
    ]),
    budgetRemaining: 5,
  });
  assert.equal(bad.error.code, 'INVALID_SCORE');
  assert.equal(exitCodeFor(bad), 2);
});

// ---------------------------------------------------------------------------------------------
// Machine block

function planWith(block, { heading = '## Assumptions and open points' } = {}) {
  return [
    '# Plan',
    '',
    '## Requirement',
    '',
    'Text.',
    '',
    heading,
    '',
    '- An assumption.',
    '',
    '### Decided by score',
    '',
    block,
    '',
    '## Open points',
    '',
    '- No open points.',
    '',
  ].join('\n');
}

function blockOf(records) {
  return [
    MACHINE_BLOCK_BEGIN,
    '```json',
    JSON.stringify(records, null, 2),
    '```',
    MACHINE_BLOCK_END,
  ].join('\n');
}

test('decision-extract parses a valid block and re-classifies every record', () => {
  const records = [
    decision([
      ['A', 9],
      ['B', 4],
    ]),
    decision(
      [
        ['A', 6],
        ['B', 6],
      ],
      {
        tieScores: [
          { label: 'A', score: 7, reason: 'x' },
          { label: 'B', score: 5, reason: 'y' },
        ],
      },
    ),
  ];
  const result = extractDecisions(planWith(blockOf(records)));
  assert.equal(result.status, 'valid');
  assert.deepEqual(
    result.records.map(({ result: classified }) => classified.classification),
    ['silent', 'documented'],
  );
  const german = extractDecisions(
    planWith(blockOf(records), { heading: '## Annahmen und offene Punkte' }),
  );
  assert.equal(german.status, 'valid');
});

test('decision-extract reports an absent block', async () => {
  assert.deepEqual(extractDecisions(planWith('No block here.')), { status: 'absent', records: [] });
  const envelope = await executeOperation('decision-extract', { text: planWith('none') });
  assert.equal(envelope.data.status, 'absent');
  assert.match(envelope.data.sha256, /^[0-9a-f]{64}$/);
});

test('decision-extract rejects malformed blocks', () => {
  const valid = [
    decision([
      ['A', 9],
      ['B', 4],
    ]),
  ];
  const malformed = [
    planWith(`${MACHINE_BLOCK_BEGIN}\n\`\`\`json\n[\n\`\`\``),
    planWith(`${blockOf(valid)}\n${blockOf(valid)}`),
    planWith([MACHINE_BLOCK_BEGIN, '```json', '{ not json', '```', MACHINE_BLOCK_END].join('\n')),
    planWith([MACHINE_BLOCK_BEGIN, '```json', '{}', '```', MACHINE_BLOCK_END].join('\n')),
    planWith(
      blockOf([
        decision([
          ['A', 11],
          ['B', 4],
        ]),
      ]),
    ),
    planWith(
      blockOf([
        decision([
          ['A', 6],
          ['B', 6],
        ]),
      ]),
    ),
    planWith(
      blockOf([
        decision([
          ['A', 2],
          ['B', 1],
        ]),
      ]),
    ),
    planWith(blockOf(valid), { heading: '## Implementation details' }),
    planWith('<!-- effective-flow-scored-decisions:begin v2 -->'),
  ];
  for (const [index, text] of malformed.entries()) {
    assert.equal(
      code(() => extractDecisions(text)),
      'MACHINE_BLOCK_INVALID',
      `case ${index}`,
    );
  }
});

test('markers inside a code fence are not a machine block', () => {
  const fenced = ['```text', MACHINE_BLOCK_BEGIN, MACHINE_BLOCK_END, '```'].join('\n');
  assert.equal(extractDecisions(planWith(fenced)).status, 'absent');
});

// Invariant: a fence left open at the end of the plan cannot swallow the machine block into
// `absent`; when it hides marker-shaped lines the plan is MACHINE_BLOCK_INVALID, while an open
// fence without any marker stays `absent`.
test('an unterminated fence hiding the machine block is invalid, not absent', () => {
  const valid = [
    decision([
      ['A', 9],
      ['B', 4],
    ]),
  ];
  assert.equal(
    code(() => extractDecisions(planWith(`~~~text\n${blockOf(valid)}`))),
    'MACHINE_BLOCK_INVALID',
  );
  assert.equal(
    code(() => extractDecisions(`${planWith('No block.')}\n\`\`\`\n${MACHINE_BLOCK_BEGIN}\n`)),
    'MACHINE_BLOCK_INVALID',
  );
  assert.equal(extractDecisions(planWith('~~~text\nno markers here')).status, 'absent');
});

// ---------------------------------------------------------------------------------------------
// Ledger

function git(cwd, ...args) {
  const result = spawnSync('git', ['-C', cwd, ...args], { env: GIT_ENV });
  assert.equal(result.status, 0, String(result.stderr));
  return String(result.stdout).trim();
}

function repository(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-autopilot-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '-q', '--initial-branch=main');
  writeFileSync(join(root, '.gitignore'), '.effective-flow/\n');
  git(root, 'add', '.gitignore');
  git(root, 'commit', '-q', '-m', 'fixture');
  return root;
}

let counter = 0;
function deps(extra = {}) {
  return {
    runner: createProcessRunner(),
    env: GIT_ENV,
    now: () => INSTANT,
    randomHex: () => (counter++).toString(16).padStart(8, '0'),
    ...extra,
  };
}

async function op(operation, input) {
  return executeOperation(operation, input, deps());
}

async function init(root, extra = {}) {
  const envelope = await op('run-init', {
    cwd: root,
    source: { kind: 'issue', issue: 42, repository: REPOSITORY },
    visibility: 'private',
    language: 'en',
    ...extra,
  });
  assert.equal(envelope.ok, true, JSON.stringify(envelope));
  return envelope.data.runId;
}

function ledger(root, runId) {
  return JSON.parse(readFileSync(join(root, AUTOPILOT_DIR, runId, 'run.json'), 'utf8'));
}

test('run-init mints a run id and records the source, visibility and budget', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  assert.match(runId, /^ap-20261117T083000Z-[0-9a-f]{8}$/);
  const stored = ledger(root, runId);
  assert.equal(stored.status, 'open');
  assert.deepEqual(stored.source, { kind: 'issue', issue: 42, repository: REPOSITORY });
  assert.equal(stored.budget, DECISION_CAP);
  const plan = await op('run-init', {
    cwd: root,
    source: { kind: 'plan', planPath: 'docs/plan/x.md', planSha256: SHA },
    visibility: 'public',
    language: 'de',
  });
  assert.equal(plan.ok, true);
  const absolute = await op('run-init', {
    cwd: root,
    source: { kind: 'plan', planPath: '/home/user/x.md', planSha256: SHA },
    visibility: 'public',
    language: 'en',
  });
  assert.equal(absolute.error.code, 'INVALID_INPUT');
});

test('run-init refuses a linked worktree and an unignored state directory', async (t) => {
  const root = repository(t);
  const linked = join(root, 'linked');
  git(root, 'worktree', 'add', '-q', linked);
  const refused = await op('run-init', {
    cwd: linked,
    source: { kind: 'issue', issue: 1, repository: REPOSITORY },
    visibility: 'private',
    language: 'en',
  });
  assert.equal(refused.error.code, 'UNSAFE_TARGET');

  const bare = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-autopilot-')));
  t.after(() => rmSync(bare, { recursive: true, force: true }));
  git(bare, 'init', '-q', '--initial-branch=main');
  const unsafe = await op('run-init', {
    cwd: bare,
    source: { kind: 'issue', issue: 1, repository: REPOSITORY },
    visibility: 'private',
    language: 'en',
  });
  assert.equal(unsafe.error.code, 'RUNTIME_STATE_UNSAFE');
});

test('consent-check grants only an open ledger with the same run id and source', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const check = (input) =>
    op('consent-check', { cwd: root, runId, issue: 42, repository: REPOSITORY, ...input });
  assert.deepEqual((await check({})).data, { consent: 'granted', runId });
  assert.deepEqual((await check({ runId: 'ap-20261117T083000Z-ffffffff' })).data, {
    consent: 'refused',
    reason: 'no-ledger',
  });
  assert.equal((await check({ issue: 43 })).data.reason, 'wrong-source');
  assert.equal(
    (await check({ repository: 'github.com/example/other' })).data.reason,
    'wrong-source',
  );
  const planRun = await init(root, {
    source: { kind: 'plan', planPath: 'docs/plan/x.md', planSha256: SHA },
  });
  assert.equal((await check({ runId: planRun })).data.reason, 'wrong-source');
  await op('run-close', { cwd: root, runId, outcome: 'no-pull-request' });
  assert.equal((await check({})).data.reason, 'run-closed');
});

// Invariant: the `Private publication: autopilot` consent holds only for a run whose ledger
// recorded the repository as private; public and unknown visibility are refused.
test('consent-check refuses a run whose recorded visibility is not private', async (t) => {
  const root = repository(t);
  // One issue per run: each issue-source run holds its issue's planning claim until run-close.
  for (const [issue, visibility] of [
    [42, 'public'],
    [43, 'unknown'],
  ]) {
    const runId = await init(root, {
      visibility,
      source: { kind: 'issue', issue, repository: REPOSITORY },
    });
    const refused = await op('consent-check', {
      cwd: root,
      runId,
      issue,
      repository: REPOSITORY,
    });
    assert.deepEqual(refused.data, { consent: 'refused', reason: 'wrong-visibility' }, visibility);
  }
});

// Invariant: `run-check` reads only and answers ok exactly for an open ledger; a missing ledger,
// a closed run and a malformed run id are all RUN_NOT_OPEN with exit code 2, and a malformed
// request is INVALID_INPUT.
test('run-check confirms only an open run and fails closed otherwise', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const before = readFileSync(join(root, AUTOPILOT_DIR, runId, 'run.json'));
  const open = await op('run-check', { cwd: root, runId });
  assert.deepEqual(open, {
    ok: true,
    operation: 'run-check',
    data: {
      runId,
      status: 'open',
      source: { kind: 'issue', issue: 42, repository: REPOSITORY },
      delegationRoute: 'native',
      intentApproval: null,
    },
  });
  assert.deepEqual(readFileSync(join(root, AUTOPILOT_DIR, runId, 'run.json')), before);
  for (const candidate of ['ap-20261117T083000Z-ffffffff', 'not-a-run', '../escape']) {
    const refused = await op('run-check', { cwd: root, runId: candidate });
    assert.equal(refused.error.code, 'RUN_NOT_OPEN', candidate);
    assert.equal(exitCodeFor(refused), 2);
  }
  await op('run-close', { cwd: root, runId, outcome: 'no-pull-request' });
  const closedRun = await op('run-check', { cwd: root, runId });
  assert.equal(closedRun.error.code, 'RUN_NOT_OPEN');
  const extra = await op('run-check', { cwd: root, runId, issue: 42 });
  assert.equal(extra.error.code, 'INVALID_INPUT');
  assert.equal(exitCodeFor(extra), 2);
});

test('Autopilot records its route and grants the native default only to legacy absence', async (t) => {
  const root = repository(t);
  const payload = {
    cwd: root,
    source: { kind: 'plan', planPath: 'docs/plan/x.md', planSha256: SHA },
    visibility: 'public',
    language: 'en',
  };
  for (const delegationRoute of [null, 'unexpected']) {
    const refused = await op('run-init', { ...payload, delegationRoute });
    assert.equal(refused.error.code, 'INVALID_INPUT');
    assert.equal(existsSync(join(root, AUTOPILOT_DIR)), false);
  }
  for (const delegationRoute of ['native', 't3-delegate']) {
    const started = await op('run-init', { ...payload, delegationRoute });
    assert.equal(started.ok, true);
    const { runId } = started.data;
    const target = join(root, AUTOPILOT_DIR, runId, 'run.json');
    const stored = ledger(root, runId);
    assert.equal(stored.delegationRoute, delegationRoute);
    assert.equal(
      (await op('run-check', { cwd: root, runId })).data.delegationRoute,
      delegationRoute,
    );
    for (const invalidRoute of [null, 'unexpected']) {
      writeFileSync(target, JSON.stringify({ ...stored, delegationRoute: invalidRoute }));
      assert.equal((await op('run-check', { cwd: root, runId })).error.code, 'LEDGER_INVALID');
    }
    if (delegationRoute === 'native') delete stored.delegationRoute;
    writeFileSync(target, JSON.stringify(stored));
    assert.equal(
      (await op('run-check', { cwd: root, runId })).data.delegationRoute,
      delegationRoute,
    );
    const closed = await op('run-close', { cwd: root, runId, outcome: 'no-pull-request' });
    assert.equal(closed.data.delegationRoute, delegationRoute);
  }
});

test('decision-record re-classifies, persists and counts against the budget', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const silent = await op('decision-record', {
    cwd: root,
    runId,
    record: decision([
      ['A', 9],
      ['B', 4],
    ]),
  });
  assert.equal(silent.data.recorded, true);
  assert.equal(silent.data.budgetRemaining, DECISION_CAP - 1);
  const tie = await op('decision-record', {
    cwd: root,
    runId,
    record: decision([
      ['A', 6],
      ['B', 6],
    ]),
  });
  assert.equal(tie.error.code, 'TIE_UNRESOLVED');
  const floor = await op('decision-record', {
    cwd: root,
    runId,
    record: decision([
      ['A', 2],
      ['B', 2],
    ]),
  });
  assert.deepEqual([floor.data.recorded, floor.data.blocker], [false, 'floor']);
  const stored = ledger(root, runId);
  assert.equal(stored.decisions.length, 1);
  assert.deepEqual(
    stored.blockers.map(({ kind }) => kind),
    ['floor'],
  );
});

test('an exhausted ledger budget records a decision-cap blocker', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  for (let index = 0; index < DECISION_CAP; index += 1) {
    const envelope = await op('decision-record', {
      cwd: root,
      runId,
      record: decision([
        ['A', 9],
        ['B', 4],
      ]),
    });
    assert.equal(envelope.data.recorded, true);
  }
  const over = await op('decision-record', {
    cwd: root,
    runId,
    record: decision([
      ['A', 9],
      ['B', 4],
    ]),
  });
  assert.deepEqual([over.data.recorded, over.data.blocker], [false, 'decision-cap']);
  assert.equal(ledger(root, runId).blockers.at(-1).kind, 'decision-cap');
});

test('local-only decisions and security blockers store only report path and finding ID', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const reference = { reportPath: '.effective-flow/review/report.md', findingId: 'R-0000007' };
  const local = await op('decision-record', {
    cwd: root,
    runId,
    record: { site: 'S-SEC', localOnly: reference, classification: 'documented' },
  });
  assert.equal(local.data.localOnly, true);
  const leaking = await op('decision-record', {
    cwd: root,
    runId,
    record: {
      site: 'S-SEC',
      localOnly: reference,
      classification: 'documented',
      question: 'SQL injection in login',
    },
  });
  assert.equal(leaking.error.code, 'INVALID_INPUT');
  const security = await op('blocker-record', {
    cwd: root,
    runId,
    kind: 'security',
    localOnly: reference,
  });
  assert.equal(security.ok, true);
  const securityText = await op('blocker-record', {
    cwd: root,
    runId,
    kind: 'security',
    localOnly: reference,
    summary: 'SQL injection in login',
  });
  assert.equal(securityText.error.code, 'INVALID_INPUT');
  const stored = ledger(root, runId);
  assert.deepEqual(Object.keys(stored.decisions[0]).sort(), [
    'classification',
    'localOnly',
    'recordedAt',
    'site',
  ]);
  assert.deepEqual(stored.decisions[0].localOnly, reference);
  assert.deepEqual(Object.keys(stored.blockers[0]).sort(), ['kind', 'localOnly', 'recordedAt']);
});

// Invariant: a `blocker` row of the question-site table records `site-blocker`, which always names
// its site; other kinds keep `site` optional.
test('a site-blocker requires its question site and other kinds keep site optional', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const missing = await op('blocker-record', {
    cwd: root,
    runId,
    kind: 'site-blocker',
    summary: 'An ambiguous forge host stops the run.',
  });
  assert.equal(missing.error.code, 'INVALID_INPUT');
  const withSite = await op('blocker-record', {
    cwd: root,
    runId,
    kind: 'site-blocker',
    site: 'S-HOST',
    summary: 'An ambiguous forge host stops the run.',
  });
  assert.equal(withSite.ok, true, JSON.stringify(withSite));
  const noSite = await op('blocker-record', {
    cwd: root,
    runId,
    kind: 'post-branch-failure',
    summary: 'The plan-only branch exists without its draft pull request.',
  });
  assert.equal(noSite.ok, true, JSON.stringify(noSite));
  assert.deepEqual(
    ledger(root, runId).blockers.map(({ kind, site }) => [kind, site]),
    [
      ['site-blocker', 'S-HOST'],
      ['post-branch-failure', undefined],
    ],
  );
});

// Invariant: a run that left an existing plan pull request unchanged records that pull request, so
// `cleanup` keeps its ledger while the pull request is open; the outcome needs the number.
test('plan-pull-request-unchanged records the plan pull request for cleanup', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const refused = await op('run-close', {
    cwd: root,
    runId,
    outcome: 'plan-pull-request-unchanged',
  });
  assert.equal(refused.error.code, 'INVALID_INPUT');
  const closed = await closedRun(root, 'plan-pull-request-unchanged', 9);
  const listed = await op('ledger-list', { cwd: root });
  const run = listed.data.runs.find((entry) => entry.runId === closed);
  assert.equal(run.removal, 'needs-pull-request-state');
  assert.equal(run.pullRequest, 9);
  const kept = await op('ledger-prune', {
    cwd: root,
    runs: [{ runId: closed, pullRequestState: 'open', pullRequest: 9 }],
  });
  assert.deepEqual(kept.data.items, [
    { runId: closed, result: 'retained', reason: 'pull-request-open' },
  ]);
  assert.deepEqual(
    ledgerRemoval({ status: 'closed', outcome: 'plan-pull-request-unchanged' }, 'merged'),
    { removable: false, reason: 'ledger-invalid' },
  );
});

// Invariant: `appendix-update` closes only an issue source's run, since only an issue source has a
// plan pull request whose appendix autopilot updates alone; `plan-pull-request-unchanged` closes
// either source, because a plan source's failed rerun update also leaves its verified draft as is.
test('run-close accepts appendix-update only on an issue source', async (t) => {
  const root = repository(t);
  const plan = { kind: 'plan', planPath: 'docs/plan/x.md', planSha256: SHA };
  const planRun = await init(root, { source: plan });
  const refused = await op('run-close', {
    cwd: root,
    runId: planRun,
    outcome: 'appendix-update',
    pullRequest: 5,
  });
  assert.equal(refused.error.code, 'INVALID_INPUT');
  assert.equal(ledger(root, planRun).status, 'open');
  const unchanged = await op('run-close', {
    cwd: root,
    runId: planRun,
    outcome: 'plan-pull-request-unchanged',
    pullRequest: 5,
  });
  assert.equal(unchanged.ok, true, JSON.stringify(unchanged));
  await closedRun(root, 'appendix-update', 6);
});

test('run-close reports counts and refuses further writes', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  await op('decision-record', {
    cwd: root,
    runId,
    record: decision([
      ['A', 9],
      ['B', 4],
    ]),
  });
  await op('decision-record', {
    cwd: root,
    runId,
    record: decision([
      ['A', 8],
      ['B', 6],
    ]),
  });
  await op('fit-record', {
    cwd: root,
    runId,
    score: 7,
    reason: 'Follows ADRs',
    sources: ['docs/adr/a.md'],
  });
  const closedRun = await op('run-close', {
    cwd: root,
    runId,
    outcome: 'pull-request',
    pullRequest: 12,
  });
  assert.deepEqual(closedRun.data.counts, {
    silent: 1,
    documented: 1,
    tieResolved: 0,
    localOnly: 0,
    decisions: 2,
    blockers: 0,
    budgetRemaining: DECISION_CAP - 2,
  });
  assert.deepEqual(closedRun.data.fit, {
    assessed: true,
    score: 7,
    reason: 'Follows ADRs',
    sources: ['docs/adr/a.md'],
  });
  const again = await op('blocker-record', {
    cwd: root,
    runId,
    kind: 'validation-red',
    summary: 'x',
  });
  assert.equal(again.error.code, 'RUN_CLOSED');
});

// ---------------------------------------------------------------------------------------------
// Ledger cleanup

// Invariant: `cleanup` removes a ledger only when its run is closed and it produced no pull request
// or its pull request is merged or closed; an open run, an open pull request, an unavailable forge
// and a missing state retain it.
test('ledgerRemoval removes only closed runs without a live pull request', () => {
  const closedWith = (pullRequest) => ({
    status: 'closed',
    outcome: pullRequest ? 'pull-request' : 'no-pull-request',
    ...(pullRequest ? { pullRequest } : {}),
  });
  assert.deepEqual(ledgerRemoval({ status: 'open' }, 'merged'), {
    removable: false,
    reason: 'run-open',
  });
  assert.deepEqual(ledgerRemoval(closedWith(null), undefined), {
    removable: true,
    reason: 'no-pull-request',
  });
  for (const [state, expected] of [
    ['merged', { removable: true, reason: 'pull-request-merged' }],
    ['closed', { removable: true, reason: 'pull-request-closed' }],
    ['open', { removable: false, reason: 'pull-request-open' }],
    ['unavailable', { removable: false, reason: 'forge-unavailable' }],
    [undefined, { removable: false, reason: 'pull-request-state-missing' }],
  ]) {
    assert.deepEqual(ledgerRemoval(closedWith(12), state), expected, String(state));
  }
});

// Invariant: removability needs a consistent closed ledger: `no-pull-request` is removable only
// when stated explicitly and without a pull request, and any other outcome needs its pull-request
// number; a ledger whose outcome and pull request disagree is retained as `ledger-invalid`.
test('ledgerRemoval retains inconsistent closed ledgers as ledger-invalid', () => {
  for (const inconsistent of [
    { status: 'closed' },
    { status: 'closed', outcome: 'pull-request' },
    { status: 'closed', outcome: 'pull-request', pullRequest: 0 },
    { status: 'closed', outcome: 'no-pull-request', pullRequest: 5 },
    { status: 'closed', outcome: 'something-else', pullRequest: 5 },
  ]) {
    assert.deepEqual(
      ledgerRemoval(inconsistent, 'merged'),
      { removable: false, reason: 'ledger-invalid' },
      JSON.stringify(inconsistent),
    );
  }
});

// Each closed run plans its own issue, so an open run of the same test keeps its planning claim.
let closedIssues = 1000;
async function closedRun(root, outcome, pullRequest) {
  const runId = await init(root, {
    source: { kind: 'issue', issue: (closedIssues += 1), repository: REPOSITORY },
  });
  const envelope = await op('run-close', {
    cwd: root,
    runId,
    outcome,
    ...(pullRequest === undefined ? {} : { pullRequest }),
  });
  assert.equal(envelope.ok, true, JSON.stringify(envelope));
  return runId;
}

// Invariant: the cleanup tool's prose keeps the same removal rule as the helper: merged or closed
// pull requests are candidates, an open one and any unreadable forge keep the ledger with the
// reason `forge-unavailable`, and removal goes through `ledger-prune` after confirmation. The
// ledger rules live in the lazy fragment `cleanup-autopilot-ledgers`, which `cleanup` points to.
test('the cleanup tool keeps the ledger removal and retention rules', () => {
  const flat = (relative) =>
    readFileSync(new URL(relative, import.meta.url), 'utf8').replace(/\s+/g, ' ');
  const cleanup = flat('../src/tools/cleanup.md');
  const ledgers = flat('../src/shared/cleanup-autopilot-ledgers.md');
  assert.match(cleanup, /```lazy-include cleanup-autopilot-ledgers when: \S.*? ```/);
  assert.match(
    ledgers,
    /removable only when its run is closed and either produced no pull request or its pull request is merged or closed; an open run, an open pull request and a pull request whose state cannot be read keep it/,
  );
  assert.match(
    ledgers,
    /`merged` or `closed` makes a candidate, `open` keeps it\. A missing CLI, failed authentication, an unreachable forge or any failed read records `unavailable` and keeps the ledger with the reason `forge-unavailable`/,
  );
  assert.match(
    ledgers,
    /`removal: "removable"` \(a closed run without a pull request\) is a candidate/,
  );
  assert.match(cleanup, /confirmed autopilot run ledger removed by `ledger-prune`/);
});

// Invariant: the inventory reads only and says which ledgers `pr-read` still has to decide.
test('ledger-list classifies every run directory without writing', async (t) => {
  const root = repository(t);
  assert.deepEqual((await op('ledger-list', { cwd: root })).data, {
    directory: 'absent',
    runs: [],
    ignored: [],
  });
  const open = await init(root);
  const noPr = await closedRun(root, 'no-pull-request');
  const withPr = await closedRun(root, 'pull-request', 7);
  writeFileSync(join(root, AUTOPILOT_DIR, 'notes.txt'), 'x');
  const listed = await op('ledger-list', { cwd: root });
  assert.equal(listed.ok, true, JSON.stringify(listed));
  const byId = Object.fromEntries(listed.data.runs.map((run) => [run.runId, run]));
  assert.equal(byId[open].removal, 'run-open');
  assert.equal(byId[noPr].removal, 'removable');
  assert.equal(byId[withPr].removal, 'needs-pull-request-state');
  assert.equal(byId[withPr].pullRequest, 7);
  assert.deepEqual(listed.data.ignored, ['notes.txt']);
  assert.ok(existsSync(join(root, AUTOPILOT_DIR, noPr, 'run.json')));
});

// Invariant: a closed run whose pull request is merged or closed is removed with its appendix;
// an unavailable forge, an open pull request and an open run keep the ledger.
test('ledger-prune removes merged or closed runs and retains on an unavailable forge', async (t) => {
  const root = repository(t);
  const merged = await closedRun(root, 'pull-request', 1);
  const closedPr = await closedRun(root, 'plan-only-pull-request', 2);
  const unavailable = await closedRun(root, 'pull-request', 3);
  const live = await closedRun(root, 'appendix-update', 4);
  const open = await init(root);
  const appendix = await op('pr-appendix', { cwd: root, runId: open });
  assert.equal(appendix.data.status, 'rendered');
  writeFileSync(join(root, AUTOPILOT_DIR, merged, 'appendix.md'), 'appendix\n');
  const pruned = await op('ledger-prune', {
    cwd: root,
    runs: [
      { runId: merged, pullRequestState: 'merged', pullRequest: 1 },
      { runId: closedPr, pullRequestState: 'closed', pullRequest: 2 },
      { runId: unavailable, pullRequestState: 'unavailable', pullRequest: 3 },
      { runId: live, pullRequestState: 'open', pullRequest: 4 },
      { runId: open },
    ],
  });
  assert.equal(pruned.ok, true, JSON.stringify(pruned));
  assert.deepEqual(pruned.data.items, [
    { runId: merged, result: 'removed', reason: 'pull-request-merged' },
    { runId: closedPr, result: 'removed', reason: 'pull-request-closed' },
    { runId: unavailable, result: 'retained', reason: 'forge-unavailable' },
    { runId: live, result: 'retained', reason: 'pull-request-open' },
    { runId: open, result: 'retained', reason: 'run-open' },
  ]);
  assert.equal(existsSync(join(root, AUTOPILOT_DIR, merged)), false);
  assert.equal(existsSync(join(root, AUTOPILOT_DIR, closedPr)), false);
  for (const runId of [unavailable, live, open]) {
    assert.ok(existsSync(join(root, AUTOPILOT_DIR, runId, 'run.json')), runId);
  }
});

// Invariant: `ledger-prune` acts on a pull-request state only for the pull request the ledger
// records: a missing, different or superfluous number retains the run as `pull-request-mismatch`,
// and a hand-edited inconsistent ledger is retained as `ledger-invalid`.
test('ledger-prune retains a run whose pull-request number does not match', async (t) => {
  const root = repository(t);
  const withPr = await closedRun(root, 'pull-request', 5);
  const noPr = await closedRun(root, 'no-pull-request');
  const edited = await closedRun(root, 'pull-request', 6);
  const target = join(root, AUTOPILOT_DIR, edited, 'run.json');
  const stored = JSON.parse(readFileSync(target, 'utf8'));
  delete stored.pullRequest;
  writeFileSync(target, `${JSON.stringify(stored, null, 2)}\n`);
  for (const [entry, reason] of [
    [{ runId: withPr, pullRequestState: 'merged' }, 'pull-request-mismatch'],
    [{ runId: withPr, pullRequestState: 'merged', pullRequest: 4 }, 'pull-request-mismatch'],
    [{ runId: noPr, pullRequest: 5 }, 'pull-request-mismatch'],
    [{ runId: edited, pullRequestState: 'merged' }, 'ledger-invalid'],
  ]) {
    const pruned = await op('ledger-prune', { cwd: root, runs: [entry] });
    assert.deepEqual(
      pruned.data.items,
      [{ runId: entry.runId, result: 'retained', reason }],
      JSON.stringify(entry),
    );
  }
  const matched = await op('ledger-prune', {
    cwd: root,
    runs: [{ runId: withPr, pullRequestState: 'merged', pullRequest: 5 }, { runId: noPr }],
  });
  assert.deepEqual(
    matched.data.items.map(({ result }) => result),
    ['removed', 'removed'],
  );
  for (const runs of [[{ runId: withPr, pullRequest: 0 }], [{ runId: withPr, pullRequest: '5' }]]) {
    const refused = await op('ledger-prune', { cwd: root, runs });
    assert.equal(refused.error.code, 'INVALID_INPUT', JSON.stringify(runs));
  }
});

// Invariant: removal touches only the ledger and its appendix; a foreign entry keeps the run, and a
// malformed request is rejected before anything is read.
test('ledger-prune keeps a run with a foreign entry and rejects malformed input', async (t) => {
  const root = repository(t);
  const runId = await closedRun(root, 'no-pull-request');
  writeFileSync(join(root, AUTOPILOT_DIR, runId, 'extra.txt'), 'x');
  const kept = await op('ledger-prune', { cwd: root, runs: [{ runId }] });
  assert.deepEqual(kept.data.items, [{ runId, result: 'retained', reason: 'unexpected-entry' }]);
  const missing = await op('ledger-prune', {
    cwd: root,
    runs: [{ runId: 'ap-20261117T083000Z-ffffffff' }],
  });
  assert.deepEqual(missing.data.items, [
    { runId: 'ap-20261117T083000Z-ffffffff', result: 'missing' },
  ]);
  for (const runs of [[], [{ runId, pullRequestState: 'gone' }], [{ runId }, { runId }]]) {
    const refused = await op('ledger-prune', { cwd: root, runs });
    assert.equal(refused.error.code, 'INVALID_INPUT', JSON.stringify(runs));
  }
});

// ---------------------------------------------------------------------------------------------
// Appendix

function ledgerFixture(overrides = {}) {
  return {
    schemaVersion: 1,
    runId: 'ap-20261117T083000Z-00000000',
    status: 'open',
    source: { kind: 'issue', issue: 42, repository: REPOSITORY },
    visibility: 'private',
    language: 'en',
    budget: DECISION_CAP,
    decisions: [],
    blockers: [],
    fit: null,
    ...overrides,
  };
}

function recorded(input) {
  const result = classifyDecision(input, DECISION_CAP);
  return {
    site: input.site,
    question: input.question,
    classification: result.classification,
    tieResolved: result.tieResolved,
    winner: result.winner,
    alternatives: result.alternatives,
  };
}

test('the appendix renders documented, silent, blocker and fit sections between markers', () => {
  const { appendix } = renderAppendix(
    ledgerFixture({
      decisions: [
        recorded(
          decision([
            ['A', 9],
            ['B', 3],
          ]),
        ),
        recorded(
          decision([
            ['Keep', 8],
            ['Split', 6],
          ]),
        ),
        recorded(
          decision(
            [
              ['X', 7],
              ['Y', 7],
            ],
            {
              tieScores: [
                { label: 'X', score: 8, reason: 'X deeper' },
                { label: 'Y', score: 5, reason: 'Y deeper' },
              ],
            },
          ),
        ),
      ],
      blockers: [{ kind: 'validation-red', summary: 'Unit tests failed after repair.' }],
      fit: { assessed: true, score: 7, reason: 'Follows the ADRs.', sources: ['docs/adr/a.md'] },
    }),
    { planPullRequest: 99 },
  );
  const lines = appendix.trimEnd().split('\n');
  assert.equal(lines[0], APPENDIX_BEGIN);
  assert.equal(lines.at(-1), APPENDIX_END);
  assert.ok(validateAppendixMarkers(appendix));
  assert.match(appendix, /\*\*Source:\*\* Refs #42; continues plan pull request #99/);
  assert.match(appendix, /chosen: \*\*Keep\*\* \(8\/10 — Keep reason\)/);
  assert.match(appendix, /Alternative: Split \(6\/10 — Split reason\)/);
  assert.match(appendix, /tie re-scored: X 7\/10 → 8\/10 — X deeper; Y 7\/10 → 5\/10 — Y deeper/);
  assert.match(appendix, /1 decision was taken automatically/);
  assert.match(appendix, /### Blockers\n\n- Unit tests failed after repair\./);
  assert.match(appendix, /7\/10 — Follows the ADRs\. Sources: `docs\/adr\/a\.md`/);
  assert.doesNotMatch(appendix, /A reason/);
});

test('the appendix omits blockers when there are none and renders the not-assessed line', () => {
  const { appendix } = renderAppendix(
    ledgerFixture({
      source: { kind: 'plan', planPath: 'docs/plan/x.md', planSha256: SHA },
      fit: { assessed: false },
    }),
  );
  assert.doesNotMatch(appendix, /### Blockers/);
  assert.match(appendix, /\*\*Source:\*\* plan `docs\/plan\/x\.md`/);
  assert.match(appendix, /### Close decisions\n\nNone\./);
  assert.match(
    appendix,
    /Architecture fit: not assessed — no architecture or roadmap sources found/,
  );
});

test('local-only decisions are absent and a private security blocker is neutral', () => {
  const reference = { reportPath: '.effective-flow/review/report.md', findingId: 'R-0000007' };
  const { appendix } = renderAppendix(
    ledgerFixture({
      decisions: [
        { site: 'S-SEC', localOnly: reference, classification: 'documented' },
        { site: 'S-SEC', localOnly: reference, classification: 'silent' },
      ],
      blockers: [{ kind: 'security', localOnly: reference }],
    }),
  );
  assert.match(appendix, /### Close decisions\n\nNone\./);
  assert.match(appendix, /0 decisions were taken automatically/);
  assert.match(appendix, /needs maintainer attention/);
  assert.doesNotMatch(appendix, /R-0000007|report\.md|security/i);
});

test('sanitization strips closing keywords, mentions, footers and comment openers', () => {
  assert.deepEqual(sanitizeField('This fixes #12 and closes: org/repo#3'), {
    text: 'This #12 and org/repo#3',
    applied: ['closing-keyword'],
  });
  assert.deepEqual(sanitizeField('Ping @octocat, mail a@b.example'), {
    text: 'Ping octocat, mail a@b.example',
    applied: ['mention'],
  });
  // Invariant: an `@` before an alphanumeric is a mention unless a word character precedes it, so
  // punctuation, a slash or an unbalanced backtick cannot shield a mention.
  for (const [input, expected] of [
    ['see -@octocat', 'see -octocat'],
    ['see .@octocat', 'see .octocat'],
    ['see /@octocat', 'see /octocat'],
    ['see `@octocat', 'see `octocat'],
    ['see +@octocat and %@hubot', 'see +octocat and %hubot'],
  ]) {
    assert.deepEqual(sanitizeField(input), { text: expected, applied: ['mention'] }, input);
  }
  const footers = sanitizeField(
    'Reason\nRelease-As: 9.0.0\nBREAKING CHANGE: gone\nmore BREAKING CHANGE: inline',
  );
  assert.equal(footers.text, 'Reason more BREAKING CHANGE inline');
  assert.deepEqual(footers.applied.sort(), ['footer-line', 'footer-token']);
  const comment = sanitizeField('x <!-- effective-flow-autopilot-appendix:end --> y');
  assert.equal(comment.text, 'x &lt;!-- effective-flow-autopilot-appendix:end --> y');
  assert.deepEqual(comment.applied, ['comment-opener']);
  const { appendix } = renderAppendix(
    ledgerFixture({
      blockers: [
        { kind: 'validation-red', summary: '<!-- effective-flow-autopilot-appendix:end -->' },
      ],
    }),
  );
  assert.ok(validateAppendixMarkers(appendix));
});

// Invariant: a mention left after sanitization (`@@name` becomes `@name`) blocks the appendix
// instead of being published; the rendered copy itself carries no mention.
test('a residual mention in the rendered appendix blocks it', async (t) => {
  assert.equal(hasResidualMention('Ping @octocat'), true);
  assert.equal(hasResidualMention('mail a@b.example'), false);
  assert.equal(hasResidualMention(renderAppendix(ledgerFixture()).appendix), false);
  const root = repository(t);
  const runId = await init(root);
  await op('blocker-record', {
    cwd: root,
    runId,
    kind: 'validation-red',
    summary: 'Ask @@octocat for review',
  });
  const blocked = await op('pr-appendix', { cwd: root, runId });
  assert.equal(blocked.data.status, 'blocked');
  assert.ok(blocked.data.blocking.includes('mention'), JSON.stringify(blocked.data.blocking));
  assert.equal(ledger(root, runId).blockers.at(-1).kind, 'appendix-scan');
});

// Invariant: a decision-cap blocker hit by a local-only decision keeps its question local: it stores
// a fixed neutral summary with the local-only reference, and the appendix renders the neutral
// blocker line; a blocker without a summary renders that line too instead of failing.
test('a local-only decision-cap blocker renders the neutral line', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const reference = { reportPath: '.effective-flow/review/report.md', findingId: 'R-0000009' };
  for (let index = 0; index < DECISION_CAP; index += 1) {
    await op('decision-record', {
      cwd: root,
      runId,
      record: decision([
        ['A', 9],
        ['B', 4],
      ]),
    });
  }
  const capped = await op('decision-record', {
    cwd: root,
    runId,
    record: { site: 'S-SEC', localOnly: reference, classification: 'documented' },
  });
  assert.deepEqual([capped.data.recorded, capped.data.blocker], [false, 'decision-cap']);
  const stored = ledger(root, runId).blockers.at(-1);
  assert.equal(stored.kind, 'decision-cap');
  assert.equal(typeof stored.summary, 'string');
  assert.deepEqual(stored.localOnly, reference);
  const rendered = await op('pr-appendix', { cwd: root, runId });
  assert.equal(rendered.ok, true, JSON.stringify(rendered));
  assert.equal(rendered.data.status, 'rendered');
  assert.match(rendered.data.appendix, /### Blockers\n\n- Implementation stopped at a blocker/);
  assert.doesNotMatch(rendered.data.appendix, /R-0000009|report\.md|budget/);
  const { appendix } = renderAppendix(ledgerFixture({ blockers: [{ kind: 'decision-cap' }] }));
  assert.match(appendix, /needs maintainer attention/);
});

// Invariant: a plan path reaches the appendix only after validation and the field sanitizer:
// control characters and backticks are rejected at input, and a mention in the path is stripped.
test('plan and source paths reject control characters and backticks and are sanitized', async (t) => {
  const root = repository(t);
  for (const planPath of ['docs/plan/a`b.md', 'docs/plan/a\nb.md', 'docs/plan/a\u0007b.md']) {
    const refused = await op('run-init', {
      cwd: root,
      source: { kind: 'plan', planPath, planSha256: SHA },
      visibility: 'private',
      language: 'en',
    });
    assert.equal(refused.error.code, 'INVALID_INPUT', JSON.stringify(planPath));
  }
  const runId = await init(root);
  const fit = await op('fit-record', {
    cwd: root,
    runId,
    score: 6,
    reason: 'ok',
    sources: ['docs/adr/a`b.md'],
  });
  assert.equal(fit.error.code, 'INVALID_INPUT');
  const { appendix, sanitized } = renderAppendix(
    ledgerFixture({
      source: { kind: 'plan', planPath: 'docs/plan/@octocat.md', planSha256: SHA },
    }),
  );
  assert.match(appendix, /plan `docs\/plan\/octocat\.md`/);
  assert.deepEqual(sanitized, [{ field: 'source.planPath', rule: 'mention' }]);
});

// Invariant: when architecture or roadmap sources exist but scoring produced no score, the fit
// section says exactly "scoring unavailable"; the no-sources form keeps its own line, and the
// unavailable form carries no score and takes no source list, so the fallback can never exceed the
// source limit or turn into a blocker.
test('fit-record records an unavailable fit and the appendix renders its line', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const recordedFit = await op('fit-record', { cwd: root, runId, unavailable: true });
  assert.deepEqual(recordedFit.data, {
    recorded: true,
    fit: { assessed: false, unavailable: true },
  });
  const rendered = await op('pr-appendix', { cwd: root, runId });
  assert.match(
    rendered.data.appendix,
    /### Architecture fit\n\nArchitecture fit: not assessed — scoring unavailable\n/,
  );
  assert.doesNotMatch(rendered.data.appendix, /no architecture or roadmap sources found/);
  for (const input of [
    { unavailable: true, sources: ['docs/adr/a.md'] },
    { unavailable: true, sources: [] },
    { unavailable: true, sources: Array.from({ length: 21 }, (_, i) => `docs/adr/${i}.md`) },
    { unavailable: false },
    { unavailable: true, sources: ['docs/adr/a.md'], score: 5 },
    { unavailable: true, notAssessed: true },
  ]) {
    const refused = await op('fit-record', { cwd: root, runId, ...input });
    assert.equal(refused.error.code, 'INVALID_INPUT', JSON.stringify(input));
  }
  await op('fit-record', { cwd: root, runId, notAssessed: true });
  const none = await op('pr-appendix', { cwd: root, runId });
  assert.match(
    none.data.appendix,
    /Architecture fit: not assessed — no architecture or roadmap sources found/,
  );
});

test('pr-appendix writes a scanned appendix beside the ledger', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  await op('decision-record', {
    cwd: root,
    runId,
    record: decision([
      ['A', 8],
      ['B', 6],
    ]),
  });
  const rendered = await op('pr-appendix', { cwd: root, runId });
  assert.equal(rendered.data.status, 'rendered');
  assert.equal(readFileSync(rendered.data.appendixPath, 'utf8'), rendered.data.appendix);
  assert.ok(rendered.data.appendixPath.startsWith(join(root, AUTOPILOT_DIR, runId)));
});

test('a secret or absolute local path blocks the appendix and records a blocker', async (t) => {
  for (const summary of [
    'Token ghp_abcdefghijklmnopqrstuvwxyz0123456789 leaked',
    'Logs are in /home/alice/project/out.log',
  ]) {
    const root = repository(t);
    const runId = await init(root);
    await op('blocker-record', { cwd: root, runId, kind: 'validation-red', summary });
    const blocked = await op('pr-appendix', { cwd: root, runId });
    assert.equal(blocked.data.status, 'blocked', summary);
    assert.ok(blocked.data.blocking.length > 0);
    assert.equal(blocked.data.appendix, undefined);
    assert.equal(ledger(root, runId).blockers.at(-1).kind, 'appendix-scan');
  }
});

test('a security blocker on a public or unknown repository withholds the appendix', async (t) => {
  for (const visibility of ['public', 'unknown']) {
    const root = repository(t);
    const runId = await init(root, { visibility });
    await op('blocker-record', {
      cwd: root,
      runId,
      kind: 'security',
      localOnly: { reportPath: '.effective-flow/review/r.md', findingId: 'R-0000001' },
    });
    const withheld = await op('pr-appendix', { cwd: root, runId });
    assert.deepEqual(withheld.data, { status: 'withheld', reason: 'public-security-blocker' });
  }
});

// Invariant: the stop of an issue plan reaches the adopted run's ledger as Issue Buddy passes it,
// with the absolute report path, or the review directory and `R-0000000` when no report could be
// written, and the run closes without a pull request on every visibility.
test('a security stop of an issue plan closes the run with no-pull-request', async (t) => {
  for (const visibility of ['public', 'private', 'unknown']) {
    const root = repository(t);
    const review = join(root, '.effective-flow', 'review');
    for (const localOnly of [
      {
        reportPath: join(review, 'review-report-2026-10-29-security.md'),
        findingId: 'R-0000001',
      },
      { reportPath: `${review}/`, findingId: 'R-0000000' },
    ]) {
      const runId = await init(root, { visibility });
      const blocked = await op('blocker-record', {
        cwd: root,
        runId,
        kind: 'security',
        localOnly,
      });
      assert.equal(blocked.ok, true, JSON.stringify(blocked));
      const closed = await op('run-close', { cwd: root, runId, outcome: 'no-pull-request' });
      assert.equal(closed.ok, true, JSON.stringify(closed));
      assert.deepEqual(ledger(root, runId).blockers[0].localOnly, localOnly, visibility);
    }
  }
});

// Invariant: `pr`'s `Appendix:` input replaces an existing appendix block in place and never
// stacks a second one; without a block it appends one after the prose, leaving the prose intact.
test('appendix-merge appends once and replaces an existing block instead of stacking', () => {
  const first = [APPENDIX_BEGIN, '## Autopilot', 'one', APPENDIX_END, ''].join('\n');
  const second = [APPENDIX_BEGIN, '## Autopilot', 'two', APPENDIX_END, ''].join('\n');
  const appended = mergeAppendix('What it does.\n\nRefs #12\n', first);
  assert.equal(appended.replaced, false);
  assert.equal(appended.body, `What it does.\n\nRefs #12\n\n${first}`);
  const replaced = mergeAppendix(`${appended.body}trailing line\n`, second);
  assert.equal(replaced.replaced, true);
  assert.equal(replaced.body, `What it does.\n\nRefs #12\n\n${second}trailing line\n`);
  assert.equal(replaced.body.split(APPENDIX_BEGIN).length - 1, 1);
});

// Invariant: a lifecycle receipt machine line outside the appendix block survives both the append
// and the in-place replacement unchanged.
test('appendix-merge keeps a lifecycle receipt line outside its block intact', () => {
  const receipt =
    '<!-- effective-flow-issue-lifecycle:v1 {"target":"forge","repository":"example/flow","externalTool":null,"items":[{"issue":"#12","relationship":"refs","container":null,"containerMechanism":null}]} -->';
  const first = [APPENDIX_BEGIN, '## Autopilot', 'one', APPENDIX_END, ''].join('\n');
  const second = [APPENDIX_BEGIN, '## Autopilot', 'two', APPENDIX_END, ''].join('\n');
  const appended = mergeAppendix(`What it does.\n\nRefs #12\n\n${receipt}\n`, first);
  assert.equal(appended.body, `What it does.\n\nRefs #12\n\n${receipt}\n\n${first}`);
  const replaced = mergeAppendix(appended.body, second);
  assert.equal(replaced.replaced, true);
  assert.equal(replaced.body, `What it does.\n\nRefs #12\n\n${receipt}\n\n${second}`);
  assert.equal(replaced.body.split('effective-flow-issue-lifecycle:v1').length - 1, 1);
});

// Invariant: a malformed appendix or body marker state is refused rather than repaired.
test('appendix-merge refuses malformed appendices and body marker states', () => {
  const good = [APPENDIX_BEGIN, 'x', APPENDIX_END, ''].join('\n');
  for (const [body, appendix] of [
    ['prose', ['x', APPENDIX_END, ''].join('\n')],
    ['prose', [APPENDIX_BEGIN, '<!-- fake -->', APPENDIX_END, ''].join('\n')],
    [[APPENDIX_BEGIN, 'a', APPENDIX_END, APPENDIX_BEGIN, 'b', APPENDIX_END].join('\n'), good],
    [[APPENDIX_END, 'a', APPENDIX_BEGIN].join('\n'), good],
    [[APPENDIX_BEGIN, 'unterminated'].join('\n'), good],
    ['<!-- effective-flow-autopilot-appendix:begin v9 -->', good],
  ]) {
    assert.equal(
      code(() => mergeAppendix(body, appendix)),
      'APPENDIX_MARKERS_INVALID',
    );
  }
});

// Invariant: the operation reads only the appendix of the named run, at the path its run
// directory decides, and only while the file still has the digest `pr-appendix` returned and
// recorded in the ledger; a caller-supplied path is no longer accepted.
test('appendix-merge reads the run appendix only under the recorded digest', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  await op('decision-record', {
    cwd: root,
    runId,
    record: decision([
      ['A', 8],
      ['B', 6],
    ]),
  });
  const notRendered = await op('appendix-merge', {
    cwd: root,
    runId,
    appendixSha256: SHA,
    body: '',
  });
  assert.equal(notRendered.error.code, 'APPENDIX_MISMATCH');
  const rendered = await op('pr-appendix', { cwd: root, runId });
  assert.equal(ledger(root, runId).appendixSha256, rendered.data.sha256);
  const merged = await op('appendix-merge', {
    cwd: root,
    runId,
    appendixSha256: rendered.data.sha256,
    body: 'Prose.\n',
  });
  assert.equal(merged.ok, true, JSON.stringify(merged));
  assert.equal(merged.data.replaced, false);
  assert.equal(merged.data.body, `Prose.\n\n${rendered.data.appendix}`);
  assert.equal(merged.data.appendixSha256, rendered.data.sha256);

  const wrong = await op('appendix-merge', {
    cwd: root,
    runId,
    appendixSha256: SHA,
    body: '',
  });
  assert.equal(wrong.error.code, 'APPENDIX_MISMATCH');
  writeFileSync(rendered.data.appendixPath, `${rendered.data.appendix}tampered\n`);
  const tampered = await op('appendix-merge', {
    cwd: root,
    runId,
    appendixSha256: rendered.data.sha256,
    body: '',
  });
  assert.equal(tampered.error.code, 'APPENDIX_MISMATCH');
  const legacy = await op('appendix-merge', {
    appendixPath: rendered.data.appendixPath,
    body: '',
  });
  assert.equal(legacy.error.code, 'INVALID_INPUT');
  const badRun = await op('appendix-merge', {
    cwd: root,
    runId: '../x',
    appendixSha256: rendered.data.sha256,
    body: '',
  });
  assert.equal(badRun.error.code, 'INVALID_INPUT');
});

// Invariant: a blocked render withdraws the earlier digest, so a stale appendix can no longer be
// merged after the content scan failed.
test('a blocked pr-appendix withdraws the recorded appendix digest', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const rendered = await op('pr-appendix', { cwd: root, runId });
  assert.equal(rendered.data.status, 'rendered');
  await op('blocker-record', {
    cwd: root,
    runId,
    kind: 'validation-red',
    summary: 'Logs are in /home/alice/project/out.log',
  });
  const blocked = await op('pr-appendix', { cwd: root, runId });
  assert.equal(blocked.data.status, 'blocked');
  assert.equal(ledger(root, runId).appendixSha256, undefined);
  const refused = await op('appendix-merge', {
    cwd: root,
    runId,
    appendixSha256: rendered.data.sha256,
    body: '',
  });
  assert.equal(refused.error.code, 'APPENDIX_MISMATCH');
});

// Invariant: a `withheld` render withdraws an earlier digest, so a pre-blocker appendix can never
// reach a public repository's pull request after a security blocker.
test('a withheld pr-appendix withdraws the recorded appendix digest', async (t) => {
  const root = repository(t);
  const runId = await init(root, { visibility: 'public' });
  const rendered = await op('pr-appendix', { cwd: root, runId });
  assert.equal(rendered.data.status, 'rendered');
  await op('blocker-record', {
    cwd: root,
    runId,
    kind: 'security',
    localOnly: { reportPath: '.effective-flow/review/r.md', findingId: 'R-0000001' },
  });
  // blocker-record already withdrew the digest; restore it so only the withheld branch can.
  const target = join(root, AUTOPILOT_DIR, runId, 'run.json');
  const stored = JSON.parse(readFileSync(target, 'utf8'));
  stored.appendixSha256 = rendered.data.sha256;
  writeFileSync(target, `${JSON.stringify(stored, null, 2)}\n`);
  const withheld = await op('pr-appendix', { cwd: root, runId });
  assert.equal(withheld.data.status, 'withheld');
  assert.equal(ledger(root, runId).appendixSha256, undefined);
  const refused = await op('appendix-merge', {
    cwd: root,
    runId,
    appendixSha256: rendered.data.sha256,
    body: '',
  });
  assert.equal(refused.error.code, 'APPENDIX_MISMATCH');
});

// Invariant: every ledger change after a render (a decision, a blocker, the architecture fit)
// withdraws the digest, so a stale render that misses that change can never be merged.
test('decision-record, blocker-record and fit-record withdraw a recorded appendix', async (t) => {
  const changes = [
    [
      'decision-record',
      {
        record: decision([
          ['A', 9],
          ['B', 4],
        ]),
      },
    ],
    ['blocker-record', { kind: 'validation-red', summary: 'Tests still fail.' }],
    ['fit-record', { notAssessed: true }],
  ];
  for (const [operation, input] of changes) {
    const root = repository(t);
    const runId = await init(root);
    const rendered = await op('pr-appendix', { cwd: root, runId });
    assert.equal(rendered.data.status, 'rendered');
    const changed = await op(operation, { cwd: root, runId, ...input });
    assert.equal(changed.ok, true, JSON.stringify(changed));
    assert.equal(ledger(root, runId).appendixSha256, undefined, operation);
    const refused = await op('appendix-merge', {
      cwd: root,
      runId,
      appendixSha256: rendered.data.sha256,
      body: '',
    });
    assert.equal(refused.error.code, 'APPENDIX_MISMATCH', operation);
    const fresh = await op('pr-appendix', { cwd: root, runId });
    const merged = await op('appendix-merge', {
      cwd: root,
      runId,
      appendixSha256: fresh.data.sha256,
      body: '',
    });
    assert.equal(merged.ok, true, operation);
  }
});

// Invariant: even a ledger that still names a digest (edited by hand) never merges an appendix
// while a security blocker stands on a repository whose recorded visibility is not private.
test('appendix-merge refuses under a public security blocker despite a matching digest', async (t) => {
  for (const visibility of ['public', 'unknown']) {
    const root = repository(t);
    const runId = await init(root, { visibility });
    const rendered = await op('pr-appendix', { cwd: root, runId });
    await op('blocker-record', {
      cwd: root,
      runId,
      kind: 'security',
      localOnly: { reportPath: '.effective-flow/review/r.md', findingId: 'R-0000001' },
    });
    const target = join(root, AUTOPILOT_DIR, runId, 'run.json');
    const stored = JSON.parse(readFileSync(target, 'utf8'));
    stored.appendixSha256 = rendered.data.sha256;
    writeFileSync(target, `${JSON.stringify(stored, null, 2)}\n`);
    const refused = await op('appendix-merge', {
      cwd: root,
      runId,
      appendixSha256: rendered.data.sha256,
      body: '',
    });
    assert.equal(refused.error.code, 'APPENDIX_WITHHELD', visibility);
  }
});

test('the CLI writes one envelope and exits 2 on an unknown operation', async () => {
  let written = '';
  let exit = 0;
  const envelope = await main(['nope'], {
    input: {},
    stdout: { write: (chunk) => (written += chunk) },
    stderr: { write: () => {} },
    setExitCode: (value) => (exit = value),
  });
  assert.equal(envelope.ok, false);
  assert.equal(JSON.parse(written).error.code, 'INVALID_INPUT');
  assert.equal(exit, 2);
});

// ---------------------------------------------------------------------------------------------
// Architecture fit at close, reviewed plan, delivery records

// Invariant: `run-close` returns the stored fit object without its timestamp, so the report can
// tell a score, "no sources", "scoring unavailable" and "never recorded" apart.
test('run-close returns every stored fit shape and null when none was recorded', async (t) => {
  const root = repository(t);
  const cases = [
    [null, null],
    [{ notAssessed: true }, { assessed: false }],
    [{ unavailable: true }, { assessed: false, unavailable: true }],
    [
      { score: 8, reason: 'Fits.', sources: ['docs/adr/a.md'] },
      { assessed: true, score: 8, reason: 'Fits.', sources: ['docs/adr/a.md'] },
    ],
  ];
  for (const [input, expected] of cases) {
    const runId = await init(root);
    if (input) assert.equal((await op('fit-record', { cwd: root, runId, ...input })).ok, true);
    const closedRun = await op('run-close', { cwd: root, runId, outcome: 'no-pull-request' });
    assert.deepEqual(closedRun.data.fit, expected, JSON.stringify(input));
  }
});

const PLAN_PATH = 'docs/plan/p.md';
const ARCHIVE_PATH = 'docs/plan/archive/p.md';
const ORIGINAL = '# Plan\n\n**Plan status:** Not implemented\n';
const REVIEWED = '# Plan\n\n**Plan status:** Not implemented\n\nReviewed.\n';

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function commitAll(cwd, message) {
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', message);
}

// A plan-source run whose plan review edited the plan in the primary checkout. `tracked: false`
// leaves the plan uncommitted (State C).
async function planRun(t, { tracked = true, review = true, executable = false } = {}) {
  const root = repository(t);
  mkdirSync(join(root, 'docs/plan'), { recursive: true });
  writeFileSync(join(root, PLAN_PATH), ORIGINAL);
  if (executable) chmodSync(join(root, PLAN_PATH), 0o755);
  if (tracked) commitAll(root, 'plan');
  const runId = await init(root, {
    source: { kind: 'plan', planPath: PLAN_PATH, planSha256: digest(ORIGINAL) },
    visibility: 'public',
  });
  if (review) {
    writeFileSync(join(root, PLAN_PATH), REVIEWED);
    const reviewed = await op('plan-reviewed', { cwd: root, runId, sourceRoot: root });
    assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  }
  return { root, runId };
}

let branches = 0;
// The implementing workflow's delivery: a linked worktree on its own branch that commits the
// reviewed plan archived (or unarchived), then the two ledger writes.
async function deliver(t, root, runId, { archive = true, record = true, confirm = true } = {}) {
  const worktree = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-autopilot-wt-')));
  t.after(() => rmSync(worktree, { recursive: true, force: true }));
  git(root, 'worktree', 'add', '-q', '-b', `delivery-${(branches += 1)}`, worktree);
  mkdirSync(join(worktree, 'docs/plan'), { recursive: true });
  writeFileSync(join(worktree, PLAN_PATH), REVIEWED);
  git(worktree, 'add', PLAN_PATH);
  if (archive) {
    mkdirSync(join(worktree, 'docs/plan/archive'));
    git(worktree, 'mv', PLAN_PATH, ARCHIVE_PATH);
  }
  commitAll(worktree, 'deliver');
  const headOid = git(worktree, 'rev-parse', 'HEAD');
  if (record) {
    const recorded = await op('delivery-record', {
      cwd: root,
      runId,
      ...(archive ? { archivePath: ARCHIVE_PATH } : { unarchived: true }),
    });
    assert.equal(recorded.ok, true, JSON.stringify(recorded));
  }
  if (confirm) {
    const confirmed = await op('delivery-confirm', { cwd: root, runId, headOid });
    assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
  }
  return { worktree, headOid };
}

function restore(root, runId, extra = {}, options = {}) {
  return executeOperation(
    'plan-copy-restore',
    { cwd: root, runId, sourceRoot: root, ...extra },
    deps(options),
  );
}

// Invariant: the reviewed-plan digest is the helper's own hash of the plan file in the invocation
// checkout, recorded with that checkout's root only for a plan source on an open run, and
// `run-check` hands both to the implementing workflow.
test('plan-reviewed hashes the plan itself and run-check returns it in source', async (t) => {
  const { root, runId } = await planRun(t);
  assert.equal(ledger(root, runId).source.reviewedPlanSha256, digest(REVIEWED));
  assert.equal(ledger(root, runId).source.sourceRoot, root);
  const checked = await op('run-check', { cwd: root, runId });
  assert.deepEqual(checked.data.source, {
    kind: 'plan',
    planPath: PLAN_PATH,
    planSha256: digest(ORIGINAL),
    reviewedPlanSha256: digest(REVIEWED),
    sourceRoot: root,
  });

  const review = (extra = {}) =>
    op('plan-reviewed', { cwd: root, runId, sourceRoot: root, ...extra });
  const extra = await review({ sha256: digest(REVIEWED) });
  assert.equal(extra.error.code, 'INVALID_INPUT');
  const withoutRoot = await op('plan-reviewed', { cwd: root, runId });
  assert.equal(withoutRoot.error.code, 'INVALID_INPUT');
  assert.equal((await review({ sourceRoot: 'docs' })).error.code, 'INVALID_INPUT');
  assert.equal((await review({ sourceRoot: join(root, 'docs') })).error.code, 'UNSAFE_TARGET');
  assert.equal((await review({ sourceRoot: repository(t) })).error.code, 'UNSAFE_TARGET');
  const issueRun = await init(root);
  const issue = await review({ runId: issueRun });
  assert.equal(issue.error.code, 'INVALID_INPUT');

  rmSync(join(root, PLAN_PATH));
  symlinkSync(join(root, '.gitignore'), join(root, PLAN_PATH));
  const linked = await review();
  assert.equal(linked.error.code, 'UNSAFE_TARGET');
  rmSync(join(root, PLAN_PATH));
  const missing = await review();
  assert.equal(missing.error.code, 'NOT_FOUND');
  assert.equal(ledger(root, runId).source.reviewedPlanSha256, digest(REVIEWED));

  await op('run-close', { cwd: root, runId, outcome: 'no-pull-request' });
  writeFileSync(join(root, PLAN_PATH), REVIEWED);
  const closedRun = await review();
  assert.equal(closedRun.error.code, 'RUN_CLOSED');
});

// Invariant: in a harness worktree session the invocation checkout is a linked worktree, not
// `cwd`; `plan-reviewed` hashes the plan there and records that root, and `plan-copy-restore`
// restores only in the recorded root and keeps the copy for any other one.
test('plan-reviewed and plan-copy-restore follow a linked-worktree sourceRoot', async (t) => {
  const { root, runId } = await planRun(t, { review: false });
  const session = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-autopilot-session-')));
  t.after(() => rmSync(session, { recursive: true, force: true }));
  git(root, 'worktree', 'add', '-q', '-b', 'session', session);
  const sessionReviewed = `${REVIEWED}Reviewed in the session.
`;
  writeFileSync(join(session, PLAN_PATH), sessionReviewed);
  writeFileSync(join(root, PLAN_PATH), REVIEWED);
  const reviewed = await op('plan-reviewed', { cwd: root, runId, sourceRoot: session });
  assert.deepEqual(reviewed.data, {
    recorded: true,
    reviewedPlanSha256: digest(sessionReviewed),
    sourceRoot: session,
  });
  const checked = await op('run-check', { cwd: root, runId });
  assert.equal(checked.data.source.sourceRoot, session);
  assert.equal(checked.data.source.reviewedPlanSha256, digest(sessionReviewed));

  await deliver(t, root, runId);
  const mismatch = await restore(root, runId);
  assert.deepEqual(mismatch.data, {
    result: 'kept',
    reason: 'source-root-mismatch',
    planPath: PLAN_PATH,
  });
  assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), REVIEWED);

  const index = git(session, 'ls-files', '-s');
  const restored = await restore(root, runId, { sourceRoot: session });
  assert.deepEqual(restored.data, {
    result: 'restored',
    planPath: PLAN_PATH,
    retainedCopy: retainedIn(root, runId, restored.data.retainedCopy),
  });
  assert.equal(readFileSync(join(session, PLAN_PATH), 'utf8'), ORIGINAL);
  assert.equal(git(session, 'ls-files', '-s'), index);
  assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), REVIEWED);
});

// Invariant: `delivery-record` takes exactly the archive path plan archival produces, or an
// unarchived delivery, and only on an open plan-source run.
test('delivery-record accepts only the archive path or an unarchived delivery', async (t) => {
  const { root, runId } = await planRun(t);
  assert.equal(archivePathFor(PLAN_PATH), ARCHIVE_PATH);
  for (const input of [
    { archivePath: 'docs/plan/archive/other.md' },
    { archivePath: 'docs/archive/p.md' },
    { archivePath: '/abs/docs/plan/archive/p.md' },
    { archivePath: ARCHIVE_PATH, unarchived: true },
    { unarchived: false },
    { archivePath: ARCHIVE_PATH, headOid: 'a'.repeat(40) },
    {},
  ]) {
    const refused = await op('delivery-record', { cwd: root, runId, ...input });
    assert.equal(refused.error.code, 'INVALID_INPUT', JSON.stringify(input));
  }
  const archived = await op('delivery-record', { cwd: root, runId, archivePath: ARCHIVE_PATH });
  assert.deepEqual(archived.data, { recorded: true, delivery: { archivePath: ARCHIVE_PATH } });
  const unarchived = await op('delivery-record', { cwd: root, runId, unarchived: true });
  assert.deepEqual(unarchived.data, { recorded: true, delivery: { unarchived: true } });
  assert.equal(ledger(root, runId).delivery.archivePath, undefined);

  const issueRun = await init(root);
  const issue = await op('delivery-record', { cwd: root, runId: issueRun, unarchived: true });
  assert.equal(issue.error.code, 'INVALID_INPUT');
  await op('run-close', { cwd: root, runId, outcome: 'no-pull-request' });
  const closedRun = await op('delivery-record', { cwd: root, runId, unarchived: true });
  assert.equal(closedRun.error.code, 'RUN_CLOSED');
});

// Invariant: `delivery-confirm` records only a full object id on an open run, and a new
// `delivery-record` describes a new delivery, so it drops an earlier confirmation.
test('delivery-confirm records the verified head and a new record drops it', async (t) => {
  const { root, runId } = await planRun(t);
  for (const headOid of ['abc123', 'A'.repeat(40), 'a'.repeat(41), 42]) {
    const refused = await op('delivery-confirm', { cwd: root, runId, headOid });
    assert.equal(refused.error.code, 'INVALID_INPUT', String(headOid));
  }
  const extra = await op('delivery-confirm', {
    cwd: root,
    runId,
    headOid: 'a'.repeat(40),
    archivePath: ARCHIVE_PATH,
  });
  assert.equal(extra.error.code, 'INVALID_INPUT');
  await op('delivery-record', { cwd: root, runId, archivePath: ARCHIVE_PATH });
  const confirmed = await op('delivery-confirm', { cwd: root, runId, headOid: 'b'.repeat(64) });
  assert.deepEqual(confirmed.data, { recorded: true, headOid: 'b'.repeat(64) });
  assert.equal(ledger(root, runId).delivery.archivePath, ARCHIVE_PATH);
  assert.equal(ledger(root, runId).delivery.headOid, 'b'.repeat(64));
  await op('delivery-record', { cwd: root, runId, archivePath: ARCHIVE_PATH });
  assert.equal(ledger(root, runId).delivery.headOid, undefined);
  await op('run-close', { cwd: root, runId, outcome: 'no-pull-request' });
  const closedRun = await op('delivery-confirm', { cwd: root, runId, headOid: 'a'.repeat(40) });
  assert.equal(closedRun.error.code, 'RUN_CLOSED');
});

// Invariant: `plan-reviewed` and `delivery-record` change what the appendix renders and withdraw a
// rendered digest; `delivery-confirm` does not, so `appendix-merge` still accepts the digest
// rendered before the confirmed head.
test('plan-reviewed and delivery-record withdraw the appendix and delivery-confirm keeps it', async (t) => {
  for (const [operation, input] of [
    ['plan-reviewed', {}],
    ['delivery-record', { archivePath: ARCHIVE_PATH }],
  ]) {
    const { root, runId } = await planRun(t);
    if (operation === 'plan-reviewed') input.sourceRoot = root;
    const rendered = await op('pr-appendix', { cwd: root, runId });
    assert.equal(rendered.data.status, 'rendered');
    const changed = await op(operation, { cwd: root, runId, ...input });
    assert.equal(changed.ok, true, JSON.stringify(changed));
    assert.equal(ledger(root, runId).appendixSha256, undefined, operation);
    const refused = await op('appendix-merge', {
      cwd: root,
      runId,
      appendixSha256: rendered.data.sha256,
      body: '',
    });
    assert.equal(refused.error.code, 'APPENDIX_MISMATCH', operation);
  }
  const { root, runId } = await planRun(t);
  await op('delivery-record', { cwd: root, runId, archivePath: ARCHIVE_PATH });
  const rendered = await op('pr-appendix', { cwd: root, runId });
  await op('delivery-confirm', { cwd: root, runId, headOid: 'c'.repeat(40) });
  assert.equal(ledger(root, runId).appendixSha256, rendered.data.sha256);
  const merged = await op('appendix-merge', {
    cwd: root,
    runId,
    appendixSha256: rendered.data.sha256,
    body: 'Prose.\n',
  });
  assert.equal(merged.ok, true, JSON.stringify(merged));
  assert.equal(merged.data.body, `Prose.\n\n${rendered.data.appendix}`);
});

// Invariant: the appendix names the archived plan path from `delivery-record`; an unarchived
// delivery or none at all keeps the original path.
test('pr-appendix renders the recorded archive path, else the original path', async (t) => {
  const { root, runId } = await planRun(t);
  const none = await op('pr-appendix', { cwd: root, runId });
  assert.match(none.data.appendix, /\*\*Source:\*\* plan `docs\/plan\/p\.md`\n/);
  await op('delivery-record', { cwd: root, runId, unarchived: true });
  const unarchived = await op('pr-appendix', { cwd: root, runId });
  assert.match(unarchived.data.appendix, /\*\*Source:\*\* plan `docs\/plan\/p\.md`\n/);
  await op('delivery-record', { cwd: root, runId, archivePath: ARCHIVE_PATH });
  const archived = await op('pr-appendix', { cwd: root, runId });
  assert.match(archived.data.appendix, /\*\*Source:\*\* plan `docs\/plan\/archive\/p\.md`\n/);
  assert.doesNotMatch(archived.data.appendix, /`docs\/plan\/p\.md`/);
});

// ---------------------------------------------------------------------------------------------
// plan-copy-restore

// Invariant: the run's own review edit of a tracked plan is restored to HEAD only when the
// delivery is confirmed, its head carries the archived plan, HEAD:<P> is the preflight plan,
// nothing is staged and the working copy is exactly the reviewed text; index entries never change.
test('plan-copy-restore restores the reviewed copy and leaves the index unchanged', async (t) => {
  const { root, runId } = await planRun(t);
  await deliver(t, root, runId);
  const index = git(root, 'ls-files', '-s');
  const restored = await restore(root, runId);
  assert.deepEqual(restored.data, {
    result: 'restored',
    planPath: PLAN_PATH,
    retainedCopy: retainedIn(root, runId, restored.data.retainedCopy),
  });
  assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), ORIGINAL);
  assert.equal(git(root, 'ls-files', '-s'), index);
  assert.equal(git(root, 'status', '--porcelain'), '');
  const again = await restore(root, runId);
  assert.deepEqual(again.data, {
    result: 'not-applicable',
    reason: 'unchanged',
    planPath: PLAN_PATH,
  });
});

// Invariant: every failed precondition keeps the user's copy byte for byte, names the
// precondition, and leaves the index entries unchanged.
test('plan-copy-restore keeps the copy and names each failed precondition', async (t) => {
  const cases = [
    [
      'user edit',
      'working-copy-changed',
      async ({ root }) => writeFileSync(join(root, PLAN_PATH), `${REVIEWED}User edit.\n`),
    ],
    ['staged change', 'staged-change', async ({ root }) => git(root, 'add', PLAN_PATH)],
    [
      'moved HEAD',
      'head-moved',
      async ({ root }) => {
        writeFileSync(join(root, PLAN_PATH), `${ORIGINAL}Upstream.\n`);
        commitAll(root, 'newer plan');
        writeFileSync(join(root, PLAN_PATH), REVIEWED);
      },
    ],
    ['no confirmed delivery', 'delivery-unconfirmed', null, { confirm: false }],
    ['no delivery record', 'delivery-unconfirmed', null, { record: false, confirm: false }],
    [
      'archive missing on the head',
      'archive-not-on-head',
      async ({ root, runId }) => {
        const headOid = git(root, 'rev-parse', 'HEAD');
        await op('delivery-confirm', { cwd: root, runId, headOid });
      },
    ],
    ['delivery-confirm without delivery-record', 'unarchived', null, { record: false }],
    [
      'symlinked parent directory',
      'working-copy-unsafe',
      async ({ root }) => {
        renameSync(join(root, 'docs/plan'), join(root, 'docs/real'));
        symlinkSync(join(root, 'docs/real'), join(root, 'docs/plan'));
      },
    ],
    ['unarchived delivery', 'unarchived', null, { archive: false }],
    [
      'symlinked plan',
      'working-copy-unsafe',
      async ({ root }) => {
        writeFileSync(join(root, 'reviewed.md'), REVIEWED);
        rmSync(join(root, PLAN_PATH));
        symlinkSync(join(root, 'reviewed.md'), join(root, PLAN_PATH));
      },
    ],
  ];
  for (const [label, reason, mutate, delivery = {}] of cases) {
    const { root, runId } = await planRun(t);
    await deliver(t, root, runId, delivery);
    if (mutate) await mutate({ root, runId });
    const before = existsSync(join(root, PLAN_PATH))
      ? readFileSync(join(root, PLAN_PATH), 'utf8')
      : null;
    const index = git(root, 'ls-files', '-s');
    const kept = await restore(root, runId);
    assert.equal(kept.ok, true, `${label}: ${JSON.stringify(kept)}`);
    assert.deepEqual(kept.data, { result: 'kept', reason, planPath: PLAN_PATH }, label);
    assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), before, label);
    assert.equal(git(root, 'ls-files', '-s'), index, label);
  }
});

// Invariant: the working copy is re-hashed immediately before the restore, so an edit after the
// checks keeps the copy; a failure of the install itself is `kept` with a `detail`, not a helper
// error, the reviewed copy stays retained in the run ledger and is linked back to the plan path
// (`putBack: true`), and the index is unchanged.
test('plan-copy-restore keeps an edit made after the checks and a failed restore', async (t) => {
  {
    const { root, runId } = await planRun(t);
    await deliver(t, root, runId);
    const late = `${REVIEWED}Late edit.\n`;
    const kept = await restore(
      root,
      runId,
      {},
      { beforePlanRestore: () => writeFileSync(join(root, PLAN_PATH), late) },
    );
    assert.deepEqual(kept.data, {
      result: 'kept',
      reason: 'working-copy-changed',
      planPath: PLAN_PATH,
    });
    assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), late);
  }
  {
    const { root, runId } = await planRun(t);
    await deliver(t, root, runId);
    const index = git(root, 'ls-files', '-s');
    // Removing the temporary file before the link makes the install fail with ENOENT.
    const kept = await restore(
      root,
      runId,
      {},
      {
        beforePlanInstall: () => {
          for (const name of planDirLeftovers(root)) rmSync(join(root, dirname(PLAN_PATH), name));
        },
      },
    );
    assert.equal(kept.ok, true, JSON.stringify(kept));
    assert.equal(kept.data.result, 'kept');
    assert.equal(kept.data.reason, 'restore-failed');
    assert.match(kept.data.detail, /ENOENT/);
    assert.equal(kept.data.putBack, true);
    assert.equal(readFileSync(retainedIn(root, runId, kept.data.retainedCopy), 'utf8'), REVIEWED);
    assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), REVIEWED);
    assert.deepEqual(planDirLeftovers(root), []);
    assert.equal(git(root, 'ls-files', '-s'), index);
  }
});

// Invariant: nothing in the invocation checkout is run-owned for an issue source, an untracked
// plan, a plan already archived there (in-place delivery) or a working copy equal to HEAD.
test('plan-copy-restore is not applicable when nothing in the checkout is run-owned', async (t) => {
  {
    const root = repository(t);
    const runId = await init(root);
    const issue = await restore(root, runId);
    assert.deepEqual(issue.data, { result: 'not-applicable', reason: 'issue-source' });
  }
  {
    const { root, runId } = await planRun(t, { tracked: false });
    await deliver(t, root, runId);
    const untracked = await restore(root, runId);
    assert.deepEqual(untracked.data, {
      result: 'not-applicable',
      reason: 'untracked',
      planPath: PLAN_PATH,
    });
    assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), REVIEWED);
  }
  {
    const { root, runId } = await planRun(t);
    mkdirSync(join(root, 'docs/plan/archive'));
    git(root, 'mv', PLAN_PATH, ARCHIVE_PATH);
    commitAll(root, 'archive in place');
    await op('delivery-record', { cwd: root, runId, archivePath: ARCHIVE_PATH });
    await op('delivery-confirm', { cwd: root, runId, headOid: git(root, 'rev-parse', 'HEAD') });
    const archived = await restore(root, runId);
    assert.deepEqual(archived.data, {
      result: 'not-applicable',
      reason: 'untracked',
      planPath: PLAN_PATH,
    });
  }
  {
    const { root, runId } = await planRun(t, { review: false });
    await deliver(t, root, runId);
    const unchanged = await restore(root, runId);
    assert.deepEqual(unchanged.data, {
      result: 'not-applicable',
      reason: 'unchanged',
      planPath: PLAN_PATH,
    });
  }
});

// Invariant: `sourceRoot` must be its own toplevel of the repository `cwd` belongs to and the root
// `plan-reviewed` recorded, the input is closed, and a closed run is rejected.
test('plan-copy-restore checks sourceRoot, its closed input and an open run', async (t) => {
  const { root, runId } = await planRun(t);
  const { worktree } = await deliver(t, root, runId);
  const subdirectory = await restore(root, runId, { sourceRoot: join(root, 'docs') });
  assert.equal(subdirectory.error.code, 'UNSAFE_TARGET');
  const other = repository(t);
  const foreign = await restore(root, runId, { sourceRoot: other });
  assert.equal(foreign.error.code, 'UNSAFE_TARGET');
  const relative = await restore(root, runId, { sourceRoot: 'docs' });
  assert.equal(relative.error.code, 'INVALID_INPUT');
  const extra = await restore(root, runId, { force: true });
  assert.equal(extra.error.code, 'INVALID_INPUT');
  const linked = await restore(root, runId, { sourceRoot: worktree });
  assert.deepEqual(linked.data, {
    result: 'kept',
    reason: 'source-root-mismatch',
    planPath: PLAN_PATH,
  });
  assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), REVIEWED);
  {
    // Without a plan-reviewed record no root or digest is known, so the edit stays.
    const unreviewed = await planRun(t, { review: false });
    await deliver(t, unreviewed.root, unreviewed.runId);
    writeFileSync(join(unreviewed.root, PLAN_PATH), REVIEWED);
    const kept = await restore(unreviewed.root, unreviewed.runId);
    assert.deepEqual(kept.data, {
      result: 'kept',
      reason: 'review-unrecorded',
      planPath: PLAN_PATH,
    });
    assert.equal(readFileSync(join(unreviewed.root, PLAN_PATH), 'utf8'), REVIEWED);
  }
  await op('run-close', { cwd: root, runId, outcome: 'no-pull-request' });
  const closedRun = await restore(root, runId);
  assert.equal(closedRun.error.code, 'RUN_CLOSED');
  assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), REVIEWED);
});

// Invariant: once a delivery is recorded, the reviewed digest is frozen: a later `plan-reviewed`
// is refused, so an edit made after delivery can never become the text the restore discards.
test('plan-reviewed is refused after a delivery and the later edit is kept', async (t) => {
  const { root, runId } = await planRun(t);
  await deliver(t, root, runId);
  const edited = `${REVIEWED}Edited after delivery.\n`;
  writeFileSync(join(root, PLAN_PATH), edited);
  const refused = await op('plan-reviewed', { cwd: root, runId, sourceRoot: root });
  assert.equal(refused.error.code, 'INVALID_STATE');
  assert.equal(ledger(root, runId).source.reviewedPlanSha256, digest(REVIEWED));
  const kept = await restore(root, runId);
  assert.deepEqual(kept.data, {
    result: 'kept',
    reason: 'working-copy-changed',
    planPath: PLAN_PATH,
  });
  assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), edited);
});

// A process runner that answers chosen git calls itself and passes every other call through.
function interceptingRunner(intercept) {
  const base = createProcessRunner();
  return (options) => intercept(options) ?? base(options);
}

// Invariant: a Git read that fails (nonzero exit, spawn error or timeout, an unknown revision
// included) keeps the copy as `git-read-failed` with a detail; it is never `not-applicable`.
test('plan-copy-restore keeps the copy when a Git read fails', async (t) => {
  {
    const { root, runId } = await planRun(t);
    await deliver(t, root, runId);
    await op('delivery-confirm', { cwd: root, runId, headOid: 'd'.repeat(40) });
    const kept = await restore(root, runId);
    assert.equal(kept.data.result, 'kept');
    assert.equal(kept.data.reason, 'git-read-failed');
    assert.match(kept.data.detail, /^git ls-tree failed/);
    assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), REVIEWED);
  }
  const failures = [
    [
      'ls-tree exit',
      (args) => args.includes('ls-tree'),
      { status: 128, stdout: '', stderr: 'fatal: simulated' },
    ],
    [
      'ls-tree spawn error',
      (args) => args.includes('ls-tree'),
      { error: new Error('spawn timed out') },
    ],
    [
      'rev-parse exit',
      (args) => args.includes('HEAD^{commit}'),
      { status: 128, stdout: '', stderr: 'fatal: simulated' },
    ],
    [
      'ls-files exit',
      (args) => args.includes('ls-files') && args.includes('-s'),
      { status: 128, stdout: '', stderr: 'fatal: simulated' },
    ],
  ];
  for (const [label, matches, result] of failures) {
    const { root, runId } = await planRun(t);
    await deliver(t, root, runId);
    const runner = interceptingRunner(({ args }) =>
      args.includes('-C') && args[args.indexOf('-C') + 1] === root && matches(args)
        ? result
        : undefined,
    );
    const kept = await restore(root, runId, {}, { runner });
    assert.equal(kept.ok, true, `${label}: ${JSON.stringify(kept)}`);
    assert.equal(kept.data.result, 'kept', label);
    assert.equal(kept.data.reason, 'git-read-failed', label);
    assert.equal(typeof kept.data.detail, 'string', label);
    assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), REVIEWED, label);
  }
});

// Invariant: the install writes the bytes read from the verified HEAD commit (no `git restore`
// runs), and HEAD, the index entry and the working copy are each re-checked after the checks and
// before the write.
test('plan-copy-restore re-checks HEAD, the index and the file before restoring the verified commit', async (t) => {
  {
    const { root, runId } = await planRun(t);
    await deliver(t, root, runId);
    const commit = git(root, 'rev-parse', 'HEAD');
    const calls = [];
    const runner = interceptingRunner(({ args }) => {
      calls.push(args);
      return undefined;
    });
    const restored = await restore(root, runId, {}, { runner });
    assert.deepEqual(restored.data, {
      result: 'restored',
      planPath: PLAN_PATH,
      retainedCopy: retainedIn(root, runId, restored.data.retainedCopy),
    });
    assert.ok(!calls.some((args) => args.includes('restore')), JSON.stringify(calls));
    const readCall = calls.find((args) => args.includes('--filters'));
    assert.ok(readCall.includes(`${commit}:${PLAN_PATH}`), JSON.stringify(readCall));
    assert.ok(!readCall.includes(`HEAD:${PLAN_PATH}`));
  }
  const races = [
    [
      'moved HEAD',
      'head-moved',
      (root) => git(root, 'commit', '-q', '--allow-empty', '-m', 'race'),
    ],
    ['staged plan', 'staged-change', (root) => git(root, 'add', PLAN_PATH)],
    [
      'symlinked plan',
      'working-copy-unsafe',
      (root) => {
        writeFileSync(join(root, 'reviewed.md'), REVIEWED);
        rmSync(join(root, PLAN_PATH));
        symlinkSync(join(root, 'reviewed.md'), join(root, PLAN_PATH));
      },
    ],
  ];
  for (const [label, reason, race] of races) {
    const { root, runId } = await planRun(t);
    await deliver(t, root, runId);
    const kept = await restore(root, runId, {}, { beforePlanRestore: () => race(root) });
    assert.deepEqual(kept.data, { result: 'kept', reason, planPath: PLAN_PATH }, label);
    assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), REVIEWED, label);
  }
});

// Invariant: an edit saved after the last precondition check but before the restore writes is
// kept, never overwritten, and no aside copy is left behind.
test('plan-copy-restore keeps a plan saved after the final check', async (t) => {
  const { root, runId } = await planRun(t);
  await deliver(t, root, runId);
  const late = `${REVIEWED}\nlate edit\n`;
  const kept = await restore(
    root,
    runId,
    {},
    { afterPlanRestoreChecks: () => writeFileSync(join(root, PLAN_PATH), late) },
  );
  assert.deepEqual(kept.data, {
    result: 'kept',
    reason: 'working-copy-changed',
    planPath: PLAN_PATH,
  });
  assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), late);
  assert.deepEqual(
    readdirSync(join(root, dirname(PLAN_PATH))).filter((name) =>
      name.includes('autopilot-restore'),
    ),
    [],
  );
});

function planDirLeftovers(root) {
  return readdirSync(join(root, dirname(PLAN_PATH))).filter(
    (name) => name !== 'p.md' && name !== 'archive',
  );
}

function retainedIn(root, runId, retained) {
  const dir = join(root, AUTOPILOT_DIR, runId);
  assert.equal(typeof retained, 'string');
  assert.equal(dirname(retained), dir);
  assert.match(retained.slice(dir.length + 1), /^plan-copy-.*\.md$/);
  return retained;
}

// Invariant: a plan path recreated between moving the reviewed copy aside and installing HEAD is
// never overwritten: the user's new file survives byte for byte, the reviewed copy is retained in
// the run ledger and no temporary file is left in the plan directory.
test('plan-copy-restore keeps a file recreated at the plan path before the install', async (t) => {
  const { root, runId } = await planRun(t);
  await deliver(t, root, runId);
  const created = '# Fresh\n\nSaved by the user in the gap.\n';
  const kept = await restore(
    root,
    runId,
    {},
    { beforePlanInstall: () => writeFileSync(join(root, PLAN_PATH), created) },
  );
  assert.equal(kept.data.result, 'kept');
  assert.equal(kept.data.reason, 'working-copy-changed');
  assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), created);
  assert.equal(readFileSync(retainedIn(root, runId, kept.data.retainedCopy), 'utf8'), REVIEWED);
  assert.deepEqual(planDirLeftovers(root), []);
});

// Invariant: a write through a descriptor opened before the move that lands in the moved-aside
// copy after its hash check is not lost: HEAD is installed and the retained copy holds the write.
test('plan-copy-restore retains a late write through an open descriptor', async (t) => {
  const { root, runId } = await planRun(t);
  await deliver(t, root, runId);
  const late = '\nlate write through an open descriptor\n';
  let fd;
  const restored = await restore(
    root,
    runId,
    {},
    {
      afterPlanRestoreChecks: () => {
        fd = openSync(join(root, PLAN_PATH), 'r+');
      },
      afterPlanAsideVerified: () => {
        const end = Buffer.byteLength(REVIEWED);
        writeSync(fd, late, end);
        closeSync(fd);
      },
    },
  );
  assert.equal(restored.data.result, 'restored');
  assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), ORIGINAL);
  assert.equal(
    readFileSync(retainedIn(root, runId, restored.data.retainedCopy), 'utf8'),
    REVIEWED + late,
  );
  assert.deepEqual(planDirLeftovers(root), []);
});

// Invariant: a restore installs HEAD's working-tree bytes without touching the index, keeps the
// reviewed copy in the run ledger directory (never deleted) and leaves the user checkout clean;
// `.effective-flow/` is gitignored in the fixture, so the ledger copy does not show in status.
test('plan-copy-restore installs HEAD and retains the reviewed copy in the run ledger', async (t) => {
  const { root, runId } = await planRun(t);
  await deliver(t, root, runId);
  const index = git(root, 'ls-files', '-s');
  const restored = await restore(root, runId);
  assert.equal(restored.data.result, 'restored');
  assert.equal(restored.data.planPath, PLAN_PATH);
  assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), ORIGINAL);
  assert.equal(readFileSync(retainedIn(root, runId, restored.data.retainedCopy), 'utf8'), REVIEWED);
  assert.equal(git(root, 'ls-files', '-s'), index);
  assert.equal(git(root, 'status', '--porcelain'), '');
  assert.deepEqual(planDirLeftovers(root), []);
});

const EXDEV = () => {
  throw Object.assign(new Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' });
};

// Invariant: when the reviewed copy cannot be linked into the ledger (EXDEV, since the ledger
// directory must share the checkout's filesystem), the restore reports `retain-failed` with the
// cause, copies nothing and puts the user's file back untouched at the plan path.
test('plan-copy-restore keeps the plan when the retain link fails', async (t) => {
  const { root, runId } = await planRun(t);
  await deliver(t, root, runId);
  const kept = await restore(root, runId, {}, { retainLink: EXDEV });
  assert.equal(kept.data.result, 'kept');
  assert.equal(kept.data.reason, 'retain-failed');
  assert.match(kept.data.detail, /^EXDEV: cross-device link not permitted$/);
  assert.equal(kept.data.putBack, true);
  assert.equal(kept.data.retainedCopy, undefined);
  assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), REVIEWED);
  assert.deepEqual(planDirLeftovers(root), []);
  assert.deepEqual(readdirSync(join(root, AUTOPILOT_DIR, runId)), ['run.json']);
});

// Invariant: a failed retain never clobbers a file recreated at the plan path: the put-back fails
// on it, the `detail` names the moved-aside copy, and both files keep their bytes.
test('plan-copy-restore keeps a recreated plan and the aside copy when the retain fails', async (t) => {
  const { root, runId } = await planRun(t);
  await deliver(t, root, runId);
  const created = '# Fresh\n\nSaved by the user in the gap.\n';
  const kept = await restore(
    root,
    runId,
    {},
    {
      afterPlanAsideVerified: () => writeFileSync(join(root, PLAN_PATH), created),
      retainLink: EXDEV,
    },
  );
  assert.equal(kept.data.reason, 'retain-failed');
  assert.equal(kept.data.putBack, false);
  const [aside] = planDirLeftovers(root);
  assert.match(aside, /^p\.md\.autopilot-restore-[0-9a-f]+$/);
  const asidePath = join(root, dirname(PLAN_PATH), aside);
  assert.ok(
    kept.data.detail.includes(`the reviewed copy is kept at ${asidePath}`),
    kept.data.detail,
  );
  assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), created);
  assert.equal(readFileSync(asidePath, 'utf8'), REVIEWED);
});

// Invariant: the retained copy passes the runtime-state guard before it is linked; a refusal (here
// a run directory swapped for a symlink) is `retain-failed`, links nothing through the symlink and
// puts the plan back.
test('plan-copy-restore reports a guard refusal of the retained copy as retain-failed', async (t) => {
  const { root, runId } = await planRun(t);
  await deliver(t, root, runId);
  const runDir = join(root, AUTOPILOT_DIR, runId);
  const moved = join(root, AUTOPILOT_DIR, 'moved-run');
  const kept = await restore(
    root,
    runId,
    {},
    {
      afterPlanAsideVerified: () => {
        renameSync(runDir, moved);
        symlinkSync(moved, runDir);
      },
    },
  );
  assert.equal(kept.data.reason, 'retain-failed');
  assert.match(kept.data.detail, /is a symlink/);
  assert.equal(kept.data.putBack, true);
  assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), REVIEWED);
  assert.deepEqual(readdirSync(moved), ['run.json']);
  assert.deepEqual(planDirLeftovers(root), []);
});

// Invariant: the install writes HEAD's file mode, so an executable plan (`100755`) stays
// executable and the checkout stays clean.
test('plan-copy-restore installs an executable plan with its mode', async (t) => {
  const { root, runId } = await planRun(t, { executable: true });
  assert.match(git(root, 'ls-files', '-s', PLAN_PATH), /^100755 /);
  await deliver(t, root, runId);
  const restored = await restore(root, runId);
  assert.equal(restored.data.result, 'restored');
  assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), ORIGINAL);
  assert.equal(statSync(join(root, PLAN_PATH)).mode & 0o111, 0o111 & ~process.umask());
  assert.equal(git(root, 'status', '--porcelain'), '');
});

// Invariant: a plan copy the restore retained is never deleted by the prune, since no check can
// exclude a save landing between check and unlink; `ledger-list` and `ledger-prune` retain its
// closed run as `retained-plan-copy` with the copy's path, identical to the reviewed copy or not.
test('ledger-prune retains a run holding a plan copy whether or not it changed', async (t) => {
  const closedRestoredRun = async () => {
    const { root, runId } = await planRun(t);
    await deliver(t, root, runId);
    const restored = await restore(root, runId);
    assert.equal(restored.data.result, 'restored');
    const closed = await op('run-close', { cwd: root, runId, outcome: 'no-pull-request' });
    assert.equal(closed.ok, true, JSON.stringify(closed));
    return { root, runId, copy: restored.data.retainedCopy };
  };
  {
    const { root, runId, copy } = await closedRestoredRun();
    const listed = await op('ledger-list', { cwd: root });
    assert.equal(listed.data.runs[0].removal, 'retained-plan-copy');
    assert.deepEqual(listed.data.runs[0].planCopies, [copy]);
    const pruned = await op('ledger-prune', { cwd: root, runs: [{ runId }] });
    assert.deepEqual(pruned.data.items, [
      { runId, result: 'retained', reason: 'retained-plan-copy', planCopies: [copy] },
    ]);
    assert.equal(readFileSync(copy, 'utf8'), REVIEWED);
    assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), ORIGINAL);
  }
  {
    const { root, runId, copy } = await closedRestoredRun();
    appendFileSync(copy, 'late save\n');
    const listed = await op('ledger-list', { cwd: root });
    assert.equal(listed.data.runs[0].removal, 'retained-plan-copy');
    assert.deepEqual(listed.data.runs[0].planCopies, [copy]);
    const pruned = await op('ledger-prune', { cwd: root, runs: [{ runId }] });
    assert.deepEqual(pruned.data.items, [
      { runId, result: 'retained', reason: 'retained-plan-copy', planCopies: [copy] },
    ]);
    assert.equal(readFileSync(copy, 'utf8'), `${REVIEWED}late save\n`);
    assert.ok(existsSync(join(root, AUTOPILOT_DIR, runId, 'run.json')));
  }
  {
    // A ledger without `reviewedPlanSha256` cannot prove any copy is its own.
    const root = repository(t);
    const runId = await closedRun(root, 'no-pull-request');
    const copy = join(root, AUTOPILOT_DIR, runId, 'plan-copy-0123456789abcdef.md');
    writeFileSync(copy, REVIEWED);
    const listed = await op('ledger-list', { cwd: root });
    assert.equal(listed.data.runs[0].removal, 'retained-plan-copy');
    const pruned = await op('ledger-prune', { cwd: root, runs: [{ runId }] });
    assert.deepEqual(pruned.data.items, [
      { runId, result: 'retained', reason: 'retained-plan-copy', planCopies: [copy] },
    ]);
    assert.equal(readFileSync(copy, 'utf8'), REVIEWED);
  }
});

// Invariant: a tracked plan without a working copy has nothing run-owned to restore, and a
// symlinked parent directory is never followed when hashing the reviewed plan.
test('plan-copy-restore reports a missing copy and plan-reviewed refuses a symlinked directory', async (t) => {
  {
    const { root, runId } = await planRun(t);
    await deliver(t, root, runId);
    rmSync(join(root, PLAN_PATH));
    const missing = await restore(root, runId);
    assert.deepEqual(missing.data, {
      result: 'not-applicable',
      reason: 'missing',
      planPath: PLAN_PATH,
    });
    assert.equal(existsSync(join(root, PLAN_PATH)), false);
  }
  {
    const { root, runId } = await planRun(t);
    renameSync(join(root, 'docs/plan'), join(root, 'docs/real'));
    symlinkSync(join(root, 'docs/real'), join(root, 'docs/plan'));
    const refused = await op('plan-reviewed', { cwd: root, runId, sourceRoot: root });
    assert.equal(refused.error.code, 'UNSAFE_TARGET');
  }
});

// Invariant: an issue source answers before any root check, a Git read that fails while checking
// `sourceRoot` keeps the copy as `git-read-failed`, and a directory outside any repository stays
// an UNSAFE_TARGET error.
test('plan-copy-restore checks sourceRoot only for a plan source and maps its Git failures', async (t) => {
  {
    const root = repository(t);
    const runId = await init(root);
    for (const sourceRoot of [join(root, 'docs'), join(root, 'no-such-directory')]) {
      const issue = await restore(root, runId, { sourceRoot });
      assert.deepEqual(
        issue.data,
        { result: 'not-applicable', reason: 'issue-source' },
        sourceRoot,
      );
    }
    assert.equal((await restore(root, runId, { sourceRoot: 'docs' })).error.code, 'INVALID_INPUT');
  }
  const { root, runId } = await planRun(t, { review: false });
  const session = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-autopilot-session-')));
  t.after(() => rmSync(session, { recursive: true, force: true }));
  git(root, 'worktree', 'add', '-q', '-b', 'session-git', session);
  writeFileSync(join(session, PLAN_PATH), REVIEWED);
  const failingCommonDir = interceptingRunner(({ args }) =>
    args[args.indexOf('-C') + 1] === session && args.includes('--git-common-dir')
      ? { status: 128, stdout: '', stderr: 'fatal: simulated common-dir failure' }
      : undefined,
  );
  const reviewFailure = await executeOperation(
    'plan-reviewed',
    { cwd: root, runId, sourceRoot: session },
    deps({ runner: failingCommonDir }),
  );
  assert.equal(reviewFailure.error.code, 'GIT_FAILED');
  assert.equal(ledger(root, runId).source.reviewedPlanSha256, undefined);
  assert.equal((await op('plan-reviewed', { cwd: root, runId, sourceRoot: session })).ok, true);
  await deliver(t, root, runId);
  const kept = await restore(root, runId, { sourceRoot: session }, { runner: failingCommonDir });
  assert.deepEqual(kept.data, {
    result: 'kept',
    reason: 'git-read-failed',
    planPath: PLAN_PATH,
    detail: 'git rev-parse failed: fatal: simulated common-dir failure',
  });
  assert.equal(readFileSync(join(session, PLAN_PATH), 'utf8'), REVIEWED);
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-autopilot-outside-')));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  const unsafe = await restore(root, runId, { sourceRoot: outside });
  assert.equal(unsafe.error.code, 'UNSAFE_TARGET');
  const restored = await restore(root, runId, { sourceRoot: session });
  assert.deepEqual(restored.data, {
    result: 'restored',
    planPath: PLAN_PATH,
    retainedCopy: retainedIn(root, runId, restored.data.retainedCopy),
  });
});

// A repository whose plan checks out with CRLF line endings (`eol=crlf`), so the working copy and
// the preflight hash differ from the raw blob. Returns the run and the working-tree texts.
async function crlfPlanRun(t) {
  const root = repository(t);
  writeFileSync(join(root, '.gitattributes'), '*.md text eol=crlf\n');
  mkdirSync(join(root, 'docs/plan'), { recursive: true });
  writeFileSync(join(root, PLAN_PATH), ORIGINAL);
  commitAll(root, 'crlf plan');
  rmSync(join(root, PLAN_PATH));
  git(root, 'checkout', '--', PLAN_PATH);
  const original = ORIGINAL.replace(/\n/g, '\r\n');
  assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), original);
  const runId = await init(root, {
    source: { kind: 'plan', planPath: PLAN_PATH, planSha256: digest(original) },
    visibility: 'public',
  });
  return { root, runId, original };
}

// Invariant: `HEAD:<P>` is compared in working-tree form (`git cat-file --filters`), so an
// end-of-line conversion never turns an unchanged plan into a kept copy, and the preflight hash of
// the converted working copy still matches HEAD for a real restore.
test('plan-copy-restore compares HEAD in working-tree form under eol=crlf', async (t) => {
  {
    const { root, runId } = await crlfPlanRun(t);
    assert.equal((await op('plan-reviewed', { cwd: root, runId, sourceRoot: root })).ok, true);
    await deliver(t, root, runId);
    const unchanged = await restore(root, runId);
    assert.deepEqual(unchanged.data, {
      result: 'not-applicable',
      reason: 'unchanged',
      planPath: PLAN_PATH,
    });
  }
  {
    const { root, runId, original } = await crlfPlanRun(t);
    writeFileSync(join(root, PLAN_PATH), REVIEWED.replace(/\n/g, '\r\n'));
    assert.equal((await op('plan-reviewed', { cwd: root, runId, sourceRoot: root })).ok, true);
    await deliver(t, root, runId);
    const index = git(root, 'ls-files', '-s');
    const restored = await restore(root, runId);
    assert.deepEqual(restored.data, {
      result: 'restored',
      planPath: PLAN_PATH,
      retainedCopy: retainedIn(root, runId, restored.data.retainedCopy),
    });
    assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), original);
    assert.equal(git(root, 'ls-files', '-s'), index);
  }
});

// Invariant: a HEAD entry the helper cannot compare (a symlink, or a blob over the plan bound) is
// its own kept reason, never `head-moved` or `unchanged`.
test('plan-copy-restore keeps the copy when HEAD:<P> is unreadable', async (t) => {
  for (const [label, commitHead] of [
    [
      'symlink entry',
      (root) => {
        writeFileSync(join(root, 'target.md'), ORIGINAL);
        symlinkSync('../../target.md', join(root, PLAN_PATH));
      },
    ],
    ['oversized blob', (root) => writeFileSync(join(root, PLAN_PATH), 'x'.repeat(600 * 1024))],
  ]) {
    const root = repository(t);
    mkdirSync(join(root, 'docs/plan'), { recursive: true });
    commitHead(root);
    commitAll(root, label);
    rmSync(join(root, PLAN_PATH));
    writeFileSync(join(root, PLAN_PATH), REVIEWED);
    const runId = await init(root, {
      source: { kind: 'plan', planPath: PLAN_PATH, planSha256: digest(ORIGINAL) },
      visibility: 'public',
    });
    assert.equal((await op('plan-reviewed', { cwd: root, runId, sourceRoot: root })).ok, true);
    const kept = await restore(root, runId);
    assert.deepEqual(
      kept.data,
      { result: 'kept', reason: 'head-unreadable', planPath: PLAN_PATH },
      label,
    );
    assert.equal(readFileSync(join(root, PLAN_PATH), 'utf8'), REVIEWED, label);
  }
});

// Invariant: a directory without a working tree (the repository's own `.git` directory, or a bare
// repository) is an unsafe sourceRoot, never a Git read failure.
test('plan-reviewed and plan-copy-restore refuse a sourceRoot without a working tree', async (t) => {
  const { root, runId } = await planRun(t, { review: false });
  const bare = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-autopilot-bare-')));
  t.after(() => rmSync(bare, { recursive: true, force: true }));
  git(bare, 'init', '-q', '--bare');
  for (const sourceRoot of [join(root, '.git'), bare]) {
    const reviewed = await op('plan-reviewed', { cwd: root, runId, sourceRoot });
    assert.equal(reviewed.error.code, 'UNSAFE_TARGET', `plan-reviewed ${sourceRoot}`);
    const restored = await restore(root, runId, { sourceRoot });
    assert.equal(restored.error.code, 'UNSAFE_TARGET', `plan-copy-restore ${sourceRoot}`);
  }
});

// ---------------------------------------------------------------------------------------------
// Planning claim of an issue source

const CLAIM_TARGET = { kind: 'forge', host: 'github.com', owner: 'example', repository: 'project' };
const CLAIM_TOKEN = 'c'.repeat(32);
const AT_INSTANT = new Date(INSTANT).toISOString();

function issueSource(issue) {
  return { source: { kind: 'issue', issue, repository: REPOSITORY } };
}

function claimPath(root, issue) {
  const { targetKey, issueKey } = planningClaimKey({ target: CLAIM_TARGET, issue });
  return join(root, '.effective-flow/planning-claims', targetKey, `${issueKey}.json`);
}

function closeRun(root, runId, outcome = 'no-pull-request', extra = {}, options = {}) {
  return executeOperation('run-close', { cwd: root, runId, outcome, ...extra }, deps(options));
}

// Invariant: `run-init` on an issue source takes the issue's planning claim before it creates the
// run directory, stores the token only in the internal ledger field `planningClaim`, and returns
// the same output as before. The claim key is the one any workflow derives from the
// `repository-resolve` identity of the same repository.
test('run-init takes the issue claim before it creates the run directory and ledger', async (t) => {
  const root = repository(t);
  let runDirectoryAtClaim = null;
  const envelope = await executeOperation(
    'run-init',
    { cwd: root, visibility: 'private', language: 'en', ...issueSource(42) },
    deps({
      randomToken: () => {
        runDirectoryAtClaim = existsSync(join(root, AUTOPILOT_DIR));
        return CLAIM_TOKEN;
      },
    }),
  );
  assert.equal(envelope.ok, true, JSON.stringify(envelope));
  assert.equal(runDirectoryAtClaim, false);
  const { runId } = envelope.data;
  assert.deepEqual(Object.keys(envelope.data).sort(), ['budget', 'ledgerDirectory', 'runId']);
  const key = planningClaimKey({
    target: { ...CLAIM_TARGET, owner: 'Example', repository: 'Project.git' },
    issue: 42,
  });
  assert.deepEqual(ledger(root, runId).planningClaim, {
    claimId: CLAIM_TOKEN,
    targetKey: key.targetKey,
    issueKey: key.issueKey,
    acquiredAt: AT_INSTANT,
  });
  const record = JSON.parse(readFileSync(claimPath(root, 42), 'utf8'));
  assert.equal(record.workflow, 'autopilot');
  assert.equal(record.runId, runId);
  assert.equal(record.claimId, CLAIM_TOKEN);
  assert.ok(!JSON.stringify(envelope).includes(CLAIM_TOKEN));
});

// Invariant: a held claim stops `run-init` with ISSUE_CLAIMED naming the holder (workflow, run or
// pass id, age, stale flag), never its token, and leaves no run directory or ledger behind; a
// different issue starts in parallel.
test('a held claim stops run-init with ISSUE_CLAIMED and creates no run', async (t) => {
  const root = repository(t);
  const first = await init(root);
  const token = ledger(root, first).planningClaim.claimId;
  const runs = readdirSync(join(root, AUTOPILOT_DIR)).sort();
  const second = await op('run-init', {
    cwd: root,
    visibility: 'private',
    language: 'en',
    ...issueSource(42),
  });
  assert.equal(second.ok, false);
  assert.equal(second.error.code, 'ISSUE_CLAIMED');
  assert.equal(exitCodeFor(second), 1);
  const { holder, ...rest } = second.error.details;
  assert.deepEqual(rest, { issue: 42, repository: REPOSITORY });
  const { liveness, ...stable } = holder;
  assert.ok(['alive', 'dead', 'unknown'].includes(liveness));
  assert.deepEqual(stable, {
    workflow: 'autopilot',
    runId: first,
    acquiredAt: AT_INSTANT,
    ageMs: 0,
    stale: false,
  });
  assert.ok(!JSON.stringify(second).includes(token));
  assert.deepEqual(readdirSync(join(root, AUTOPILOT_DIR)).sort(), runs);
  const parallel = await init(root, issueSource(43));
  assert.notEqual(parallel, first);

  // An Issue Buddy pass holding a stale claim: the stop names the pass, and no run state exists.
  const fresh = repository(t);
  const held = await planningClaimAcquire(
    { cwd: fresh, target: CLAIM_TARGET, issue: 7, workflow: 'issue-buddy', passId: 'pass-1' },
    deps({ now: () => INSTANT - 3 * 3_600_000 }),
  );
  const blocked = await op('run-init', {
    cwd: fresh,
    visibility: 'public',
    language: 'en',
    ...issueSource(7),
  });
  assert.equal(blocked.error.code, 'ISSUE_CLAIMED');
  assert.equal(blocked.error.details.holder.workflow, 'issue-buddy');
  assert.equal(blocked.error.details.holder.passId, 'pass-1');
  assert.equal(blocked.error.details.holder.ageMs, 3 * 3_600_000);
  assert.equal(blocked.error.details.holder.stale, true);
  assert.ok(!JSON.stringify(blocked).includes(held.claimId));
  assert.equal(existsSync(join(fresh, AUTOPILOT_DIR)), false);
});

// Invariant: a legacy Issue Buddy `pass.lock` stops an issue-source `run-init` before any write;
// a plan source takes no claim and starts.
test('a legacy pass lock stops an issue-source run-init and a plan source takes no claim', async (t) => {
  const root = repository(t);
  mkdirSync(join(root, '.effective-flow/issue-buddy'), { recursive: true });
  writeFileSync(join(root, '.effective-flow/issue-buddy/pass.lock'), '{}\n');
  const refused = await op('run-init', {
    cwd: root,
    visibility: 'private',
    language: 'en',
    ...issueSource(42),
  });
  assert.equal(refused.error.code, 'LEGACY_PASS_LOCK');
  assert.deepEqual(refused.error.details, { path: '.effective-flow/issue-buddy/pass.lock' });
  assert.equal(existsSync(join(root, AUTOPILOT_DIR)), false);
  assert.equal(existsSync(claimPath(root, 42)), false);

  const planRunId = await init(root, {
    source: { kind: 'plan', planPath: 'docs/plan/x.md', planSha256: SHA },
  });
  assert.equal(Object.hasOwn(ledger(root, planRunId), 'planningClaim'), false);
  assert.equal(existsSync(join(root, '.effective-flow/planning-claims')), false);
  const closedPlan = await closeRun(root, planRunId);
  assert.equal(closedPlan.ok, true, JSON.stringify(closedPlan));
  assert.deepEqual(Object.keys(closedPlan.data).sort(), [
    'baseMove',
    'counts',
    'delegationRoute',
    'deliveryBase',
    'fit',
    'outcome',
    'runId',
  ]);
});

// Invariant: when the ledger cannot be created after the claim was taken, `run-init` gives the
// claim back, so a failed start never blocks the issue.
test('run-init releases the claim when the ledger cannot be created', async (t) => {
  const root = repository(t);
  mkdirSync(join(root, '.effective-flow'));
  writeFileSync(join(root, AUTOPILOT_DIR), 'not a directory\n');
  const failed = await op('run-init', {
    cwd: root,
    visibility: 'private',
    language: 'en',
    ...issueSource(42),
  });
  assert.equal(failed.ok, false);
  assert.notEqual(failed.error.code, 'ISSUE_CLAIMED');
  assert.equal(existsSync(claimPath(root, 42)), false);
  rmSync(join(root, AUTOPILOT_DIR));
  await init(root);
});

// Invariant: a claim release that fails while `run-init` gives the claim back never hides the
// original ledger failure: the caller sees exactly the error it would see without the release
// failure, and the left claim stays for `cleanup`.
test('run-init reports the ledger failure even when the claim release throws', async (t) => {
  const start = { visibility: 'private', language: 'en', ...issueSource(42) };
  const baseline = repository(t);
  mkdirSync(join(baseline, '.effective-flow'));
  writeFileSync(join(baseline, AUTOPILOT_DIR), 'not a directory\n');
  const expected = await op('run-init', { cwd: baseline, ...start });
  assert.equal(expected.ok, false);

  const root = repository(t);
  mkdirSync(join(root, '.effective-flow'));
  writeFileSync(join(root, AUTOPILOT_DIR), 'not a directory\n');
  const real = createProcessRunner();
  let releaseFailures = 0;
  // Once the claim exists, the release's root resolution (`git rev-parse`) throws.
  const runner = async (call) => {
    if (existsSync(claimPath(root, 42)) && call.args?.includes('rev-parse')) {
      releaseFailures += 1;
      throw new Error('release exploded');
    }
    return real(call);
  };
  const failed = await executeOperation('run-init', { cwd: root, ...start }, deps({ runner }));
  assert.ok(releaseFailures > 0, 'the release was attempted and failed');
  const neutral = (envelope, at) => JSON.parse(JSON.stringify(envelope).replaceAll(at, '<root>'));
  assert.deepEqual(neutral(failed, root), neutral(expected, baseline));
  assert.doesNotMatch(JSON.stringify(failed), /release exploded/);
  assert.equal(existsSync(claimPath(root, 42)), true, 'the unreleased claim is left for cleanup');
});

// Invariant: `run-close` releases the claim for every outcome, a recorded blocker included, and
// reports the release without the token; the issue is plannable again afterwards.
test('run-close releases the claim with and without a pull request and after a blocker', async (t) => {
  const root = repository(t);
  const cases = [
    [51, 'pull-request', 5, false],
    [52, 'no-pull-request', undefined, false],
    [53, 'no-pull-request', undefined, true],
    [54, 'appendix-update', 6, true],
    [55, 'plan-pull-request-unchanged', 7, true],
  ];
  for (const [issue, outcome, pullRequest, withBlocker] of cases) {
    const runId = await init(root, issueSource(issue));
    const held = ledger(root, runId).planningClaim;
    if (withBlocker) {
      const recorded = await op('blocker-record', {
        cwd: root,
        runId,
        kind: 'plan-not-approved',
        summary: 'The plan review did not approve the plan.',
      });
      assert.equal(recorded.ok, true, JSON.stringify(recorded));
    }
    const closed = await closeRun(
      root,
      runId,
      outcome,
      pullRequest === undefined ? {} : { pullRequest },
    );
    assert.equal(closed.ok, true, JSON.stringify(closed));
    assert.deepEqual(
      closed.data.planningClaim,
      { targetKey: held.targetKey, issueKey: held.issueKey, released: true },
      outcome,
    );
    assert.ok(!JSON.stringify(closed).includes(held.claimId));
    assert.equal(existsSync(claimPath(root, issue)), false, outcome);
    assert.equal(ledger(root, runId).status, 'closed');
    const again = await init(root, issueSource(issue));
    assert.equal((await closeRun(root, again)).data.planningClaim.released, true);
  }
});

// Invariant: a claim that is already gone is reported as `missing` (idempotent), one taken over by
// another holder as `not-owner` and kept, and a failed release as `release-failed` with its code;
// none of them keeps the run open. A ledger written before claims existed closes unchanged.
test('run-close reports a missing, foreign or failed release and still closes', async (t) => {
  const root = repository(t);
  const missing = await init(root, issueSource(61));
  rmSync(claimPath(root, 61));
  const gone = await closeRun(root, missing);
  assert.equal(gone.ok, true, JSON.stringify(gone));
  assert.equal(gone.data.planningClaim.released, false);
  assert.equal(gone.data.planningClaim.reason, 'missing');
  assert.equal(ledger(root, missing).status, 'closed');

  const foreign = await init(root, issueSource(62));
  const held = ledger(root, foreign).planningClaim;
  const input = { cwd: root, target: CLAIM_TARGET, issue: 62 };
  assert.equal(
    (await planningClaimRelease({ ...input, claimId: held.claimId }, deps())).released,
    true,
  );
  await planningClaimAcquire({ ...input, workflow: 'issue-buddy', passId: 'pass-2' }, deps());
  const taken = await closeRun(root, foreign);
  assert.equal(taken.ok, true, JSON.stringify(taken));
  assert.deepEqual(taken.data.planningClaim, {
    targetKey: held.targetKey,
    issueKey: held.issueKey,
    released: false,
    reason: 'not-owner',
    detail: 'token-mismatch',
  });
  assert.equal(JSON.parse(readFileSync(claimPath(root, 62), 'utf8')).passId, 'pass-2');

  const failing = await init(root, issueSource(63));
  const token = ledger(root, failing).planningClaim.claimId;
  const denied = Object.assign(new Error('denied'), { code: 'EACCES' });
  const failed = await closeRun(
    root,
    failing,
    'no-pull-request',
    {},
    {
      fs: {
        unlink: async () => {
          throw denied;
        },
      },
    },
  );
  assert.equal(failed.ok, true, JSON.stringify(failed));
  assert.equal(failed.data.planningClaim.released, false);
  assert.equal(failed.data.planningClaim.reason, 'release-failed');
  assert.equal(failed.data.planningClaim.code, 'WRITE_FAILED');
  assert.ok(!JSON.stringify(failed).includes(token));
  assert.equal(ledger(root, failing).status, 'closed');
  assert.ok(existsSync(claimPath(root, 63)));
  assert.equal(
    (await op('run-close', { cwd: root, runId: failing, outcome: 'no-pull-request' })).error.code,
    'RUN_CLOSED',
  );

  const legacy = await init(root, issueSource(64));
  const target = join(root, AUTOPILOT_DIR, legacy, 'run.json');
  const { planningClaim: _claim, ...withoutClaim } = ledger(root, legacy);
  writeFileSync(target, `${JSON.stringify(withoutClaim, null, 2)}\n`);
  rmSync(claimPath(root, 64));
  const closedLegacy = await closeRun(root, legacy, 'pull-request', { pullRequest: 8 });
  assert.equal(closedLegacy.ok, true, JSON.stringify(closedLegacy));
  assert.deepEqual(Object.keys(closedLegacy.data).sort(), [
    'baseMove',
    'counts',
    'delegationRoute',
    'deliveryBase',
    'fit',
    'outcome',
    'runId',
  ]);
});

// Invariant: `run-close` writes the closed ledger before it releases the claim, so a failed ledger
// write leaves the run open with its claim (never an open run without one), and a repeated
// `run-close` then closes the run and releases the claim.
test('run-close keeps the claim when the closed ledger cannot be written', async (t) => {
  const root = repository(t);
  const runId = await init(root, issueSource(71));
  const real = createProcessRunner();
  const ledgerTemporary = /\.run\.json\.[0-9a-f]{16}\.tmp$/;
  // The guard of the ledger's write temporary reports it not ignored: the write is refused.
  const runner = async (call) =>
    call.args.some((arg) => ledgerTemporary.test(arg))
      ? { status: 1, stdout: '', stderr: '' }
      : real(call);
  const refused = await closeRun(root, runId, 'no-pull-request', {}, { runner });
  assert.equal(refused.ok, false, JSON.stringify(refused));
  assert.equal(ledger(root, runId).status, 'open');
  assert.equal(JSON.parse(readFileSync(claimPath(root, 71), 'utf8')).runId, runId);
  const closed = await closeRun(root, runId);
  assert.equal(closed.ok, true, JSON.stringify(closed));
  assert.equal(closed.data.planningClaim.released, true);
  assert.equal(ledger(root, runId).status, 'closed');
  assert.equal(existsSync(claimPath(root, 71)), false);
});

// Invariant: the claim token never leaves the helper: no operation output, the CLI envelope and
// the rendered and merged appendix carry it, and the appendix names no claim at all.
test('the claim token appears in no operation output and not in the appendix', async (t) => {
  const root = repository(t);
  const outputs = [];
  const call = async (operation, input) => {
    const envelope = await op(operation, { cwd: root, ...input });
    assert.equal(envelope.ok, true, `${operation}: ${JSON.stringify(envelope)}`);
    outputs.push(envelope);
    return envelope;
  };
  const started = await call('run-init', {
    visibility: 'private',
    language: 'en',
    ...issueSource(42),
  });
  const { runId } = started.data;
  const token = ledger(root, runId).planningClaim.claimId;
  await call('decision-record', {
    runId,
    record: decision([
      ['A', 8],
      ['B', 6],
    ]),
  });
  await call('blocker-record', { runId, kind: 'plan-not-approved', summary: 'Not approved yet.' });
  await call('fit-record', { runId, notAssessed: true });
  await call('run-check', { runId });
  await call('consent-check', { runId, issue: 42, repository: REPOSITORY });
  const rendered = await call('pr-appendix', { runId, planPullRequest: 99 });
  const merged = await call('appendix-merge', {
    runId,
    appendixSha256: rendered.data.sha256,
    body: 'Prose.\n',
  });
  await call('plan-copy-restore', { runId, sourceRoot: root });
  await call('ledger-list', {});
  const appendix = readFileSync(join(root, AUTOPILOT_DIR, runId, 'appendix.md'), 'utf8');
  const direct = renderAppendix(ledger(root, runId), { planPullRequest: 99 }).appendix;
  let written = '';
  await main(['run-close'], {
    input: { cwd: root, runId, outcome: 'pull-request', pullRequest: 99 },
    stdout: { write: (chunk) => (written += chunk) },
    stderr: { write: () => {} },
    setExitCode: () => {},
    runner: createProcessRunner(),
    options: { env: GIT_ENV, now: () => INSTANT },
  });
  assert.equal(JSON.parse(written).data.planningClaim.released, true);
  await call('ledger-list', {});
  for (const envelope of outputs) {
    assert.ok(!JSON.stringify(envelope).includes(token), envelope.operation);
  }
  assert.ok(!written.includes(token));
  for (const text of [appendix, merged.data.body, direct]) {
    assert.ok(!text.includes(token));
    assert.ok(!/planningClaim|claimId/.test(text));
  }
});

// Invariant: autopilot keeps the restored plan of an issue source in a run-owned delivery
// worktree, never at `<RUNTIME_STATE_ROOT>/<P>`: that worktree is a valid `sourceRoot` and
// `decision-extract` reads the plan there, `plan-copy-restore` touches nothing in it for an issue
// source, and a linked worktree as `cwd` is still refused, so the ledger and the claim stay in
// the primary checkout.
test('the restored plan lives in a delivery worktree while cwd stays primary', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const delivery = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-autopilot-delivery-')));
  t.after(() => rmSync(delivery, { recursive: true, force: true }));
  git(root, 'worktree', 'add', '-q', '-b', 'effective-flow/plan/issue-42', delivery);
  mkdirSync(join(delivery, 'docs/plan'), { recursive: true });
  writeFileSync(join(delivery, PLAN_PATH), REVIEWED);

  const extracted = await op('decision-extract', { planPath: join(delivery, PLAN_PATH) });
  assert.equal(extracted.ok, true, JSON.stringify(extracted));
  assert.equal(extracted.data.sha256, digest(REVIEWED));
  const restored = await restore(root, runId, { sourceRoot: delivery });
  assert.deepEqual(restored.data, { result: 'not-applicable', reason: 'issue-source' });
  assert.equal(readFileSync(join(delivery, PLAN_PATH), 'utf8'), REVIEWED);
  assert.equal(existsSync(join(root, PLAN_PATH)), false);

  for (const [operation, input] of [
    ['plan-copy-restore', { runId, sourceRoot: delivery }],
    ['run-check', { runId }],
    ['run-close', { runId, outcome: 'no-pull-request' }],
  ]) {
    const refused = await op(operation, { cwd: delivery, ...input });
    assert.equal(refused.error.code, 'UNSAFE_TARGET', operation);
  }
  assert.ok(existsSync(claimPath(root, 42)));
  assert.equal(existsSync(join(delivery, '.effective-flow')), false);
  const closed = await closeRun(root, runId);
  assert.equal(closed.data.planningClaim.released, true);
});

const FROM_OID = 'a'.repeat(40);
const TO_OID = `${'b'.repeat(7)}${'c'.repeat(33)}`;
const baseMoveInput = (root, runId, extra = {}) => ({
  cwd: root,
  runId,
  fromBaseOid: FROM_OID,
  toBaseOid: TO_OID,
  verdict: 'fits',
  reason: null,
  commitCount: 3,
  changedPathCount: 5,
  citedPathCount: 4,
  citedPaths: ['src/a.mjs', 'docs/b.md'],
  overlappingPaths: [],
  ...extra,
});
const flaggedMove = { verdict: 'overlap', reason: 'cited-path', overlappingPaths: ['src/a.mjs'] };

// Invariant: a recorded base move is stored once per run, returned verbatim, and withdraws a
// rendered appendix digest, so a stale render that misses the move can never be merged.
test('base-move-record stores one record and withdraws the appendix digest', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const rendered = await op('pr-appendix', { cwd: root, runId });
  assert.equal(rendered.data.status, 'rendered');
  assert.notEqual(ledger(root, runId).appendixSha256, undefined);
  const input = baseMoveInput(root, runId);
  const recorded = await op('base-move-record', input);
  assert.equal(recorded.ok, true, JSON.stringify(recorded));
  const { cwd: _cwd, runId: _runId, ...record } = input;
  assert.deepEqual(recorded.data, { recorded: true, baseMove: record });
  assert.equal(ledger(root, runId).appendixSha256, undefined);
  assert.deepEqual((({ recordedAt: _t, ...rest }) => rest)(ledger(root, runId).baseMove), record);
  const refused = await op('appendix-merge', {
    cwd: root,
    runId,
    appendixSha256: rendered.data.sha256,
    body: '',
  });
  assert.equal(refused.error.code, 'APPENDIX_MISMATCH');
});

// Invariant: an identical repeat is idempotent and leaves the ledger and any new digest alone;
// a different second record is refused, so a run never carries two base moves.
test('base-move-record accepts an identical repeat and rejects a different second record', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const input = baseMoveInput(root, runId);
  await op('base-move-record', input);
  await op('pr-appendix', { cwd: root, runId });
  const digest = ledger(root, runId).appendixSha256;
  assert.notEqual(digest, undefined);
  const repeat = await op('base-move-record', input);
  assert.equal(repeat.ok, true);
  assert.equal(repeat.data.recorded, true);
  assert.equal(ledger(root, runId).appendixSha256, digest);
  const different = await op('base-move-record', baseMoveInput(root, runId, { commitCount: 4 }));
  assert.equal(different.error.code, 'INVALID_STATE');
  assert.equal(ledger(root, runId).baseMove.commitCount, 3);
});

// Invariant: the dropped-comment count of an issue source is stored once and rendered in the
// appendix, so a maintainer's comment the plan never saw is visible to the reviewer; the schema is
// closed and a plan source takes none.
test('comments-dropped-record stores one count and the appendix states it', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const recorded = await op('comments-dropped-record', { cwd: root, runId, count: 2 });
  assert.equal(recorded.ok, true, JSON.stringify(recorded));
  assert.deepEqual(recorded.data, { recorded: true, commentsDropped: { count: 2 } });
  assert.equal(ledger(root, runId).commentsDropped.count, 2);
  const repeat = await op('comments-dropped-record', { cwd: root, runId, count: 2 });
  assert.equal(repeat.data.recorded, true);
  const different = await op('comments-dropped-record', { cwd: root, runId, count: 3 });
  assert.equal(different.error.code, 'INVALID_STATE');
  for (const input of [{ count: 0 }, { count: 1.5 }, { count: '2' }, { count: 2, extra: true }]) {
    const refused = await op('comments-dropped-record', { cwd: root, runId, ...input });
    assert.equal(refused.error.code, 'INVALID_INPUT', JSON.stringify(input));
  }
  assert.match(
    renderAppendix(ledger(root, runId)).appendix,
    /### Dropped comments\n\nIssue Buddy dropped 2 comments on the issue/,
  );
});

test('comments-dropped-record takes no plan-source ledger', async (t) => {
  const root = repository(t);
  const runId = await init(root, {
    source: { kind: 'plan', planPath: 'docs/plan/x.md', planSha256: SHA },
  });
  const refused = await op('comments-dropped-record', { cwd: root, runId, count: 1 });
  assert.equal(refused.error.code, 'INVALID_INPUT');
  assert.equal(Object.hasOwn(ledger(root, runId), 'commentsDropped'), false);
});

test('base-move-record takes no plan-source ledger', async (t) => {
  const root = repository(t);
  const runId = await init(root, {
    source: { kind: 'plan', planPath: 'docs/plan/x.md', planSha256: SHA },
  });
  const refused = await op('base-move-record', baseMoveInput(root, runId));
  assert.equal(refused.error.code, 'INVALID_INPUT');
  assert.equal(Object.hasOwn(ledger(root, runId), 'baseMove'), false);
});

// Invariant: the base-move record schema is closed: object ids are full lowercase hashes, counts
// are non-negative integers, the cited and overlapping paths are bounded, safe, repository-relative
// paths, and verdict and reason come from `plan-publication`'s enums. A stopping reason
// (`BASE_MOVE_STOPPING_REASONS`) never sits beside a PR, and a fitting move has no reason or path.
test('base-move-record keeps its schema closed', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const cases = {
    'unknown key': { extra: true },
    'short oid': { fromBaseOid: 'abc1234' },
    'uppercase oid': { toBaseOid: 'A'.repeat(40) },
    'non-hex oid': { fromBaseOid: 'z'.repeat(40) },
    'negative count': { commitCount: -1 },
    'fractional count': { changedPathCount: 1.5 },
    'citedPaths not an array': { citedPaths: 'src/a.mjs' },
    'over-long citedPaths': {
      citedPathCount: 30,
      citedPaths: Array.from({ length: 21 }, (_, i) => `src/f${i}.mjs`),
    },
    'more listed than counted': { citedPathCount: 1 },
    'backtick path': { citedPaths: ['src/a`b.mjs'] },
    'control character path': { citedPaths: ['src/a\nb.mjs'] },
    'absolute path': { citedPaths: ['/etc/passwd'] },
    'parent path': { citedPaths: ['../a.mjs'] },
    'backslash path': { citedPaths: ['src\\a.mjs'] },
    'unknown verdict': { verdict: 'maybe' },
    'missing verdict': { verdict: undefined },
    'reason of another verdict': { verdict: 'overlap', reason: 'gitlink' },
    'fits with a reason': { reason: 'cited-path' },
    'fits with an overlapping path': { overlappingPaths: ['src/a.mjs'] },
    'not-ancestor': { verdict: 'undecidable', reason: 'not-ancestor' },
    'same-issue-plan': { ...flaggedMove, reason: 'same-issue-plan' },
    'plan-identity': { verdict: 'undecidable', reason: 'plan-identity' },
    'overlappingPaths not an array': { ...flaggedMove, overlappingPaths: 'src/a.mjs' },
    'over-long overlappingPaths': {
      ...flaggedMove,
      overlappingPaths: Array.from({ length: 21 }, (_, i) => `src/f${i}.mjs`),
    },
    'backtick overlapping path': { ...flaggedMove, overlappingPaths: ['src/a`b.mjs'] },
  };
  for (const [label, extra] of Object.entries(cases)) {
    const refused = await op('base-move-record', baseMoveInput(root, runId, extra));
    assert.equal(refused.error.code, 'INVALID_INPUT', label);
  }
  assert.equal(Object.hasOwn(ledger(root, runId), 'baseMove'), false);
});

// Invariant: the appendix carries the base move as its own section, before the blockers, with
// short object ids, the counts and the cited paths in the run language.
test('pr-appendix renders the base move before the blockers in English and German', async (t) => {
  const cases = [
    {
      language: 'en',
      heading: '### Base move',
      blockers: '### Blockers',
      range: 'from `aaaaaaa` to `bbbbbbb` during planning: 3 commits, 5 changed paths.',
      cited:
        'No changed path overlaps the 4 paths the plan cites: `src/a.mjs`, `docs/b.md` (+2 more)',
    },
    {
      language: 'de',
      heading: '### Basis-Verschiebung',
      blockers: '### Blocker',
      range: 'von `aaaaaaa` auf `bbbbbbb` verschoben: 3 Commits, 5 geänderte Pfade.',
      cited:
        'Kein geänderter Pfad überschneidet sich mit den 4 Pfaden, die der Plan nennt: `src/a.mjs`, `docs/b.md` (+2 weitere)',
    },
  ];
  for (const copy of cases) {
    const root = repository(t);
    const runId = await init(root, { language: copy.language });
    await op('blocker-record', { cwd: root, runId, kind: 'validation-red', summary: 'Red.' });
    await op('base-move-record', baseMoveInput(root, runId));
    const { appendix } = (await op('pr-appendix', { cwd: root, runId })).data;
    assert.ok(appendix.includes(`${copy.heading}\n`), copy.language);
    assert.ok(appendix.includes(copy.range), copy.language);
    assert.ok(appendix.includes(copy.cited), copy.language);
    assert.ok(!appendix.includes(FROM_OID), 'only the short object id is shown');
    const blockerAt = appendix.indexOf(`${copy.blockers}\n`);
    assert.ok(blockerAt > 0, copy.language);
    assert.ok(appendix.indexOf(copy.heading) < blockerAt, copy.language);
  }
});

// Invariant (issue #734 follow-up): an unresolved move beside a confirmed PR is stored with its
// verdict, reason and overlapping paths, and the appendix flags it in place of the "no overlap"
// line: the move is left to review, with its overlapping paths, in the run language.
test('base-move-record stores an unresolved move and pr-appendix flags it in English and German', async (t) => {
  const cases = [
    {
      language: 'en',
      unresolved:
        'The move is unresolved (`cited-path`): reconciling the plan with the new base is left to review.',
      overlapping: 'Overlapping paths: `src/a.mjs`, `docs/b.md`',
      range: 'from `aaaaaaa` to `bbbbbbb` during planning: 3 commits, 5 changed paths.',
      fitLine: 'No changed path overlaps',
    },
    {
      language: 'de',
      unresolved:
        'Die Verschiebung ist ungelöst (`cited-path`): den Plan mit der neuen Basis abzugleichen bleibt dem Review überlassen.',
      overlapping: 'Überschneidende Pfade: `src/a.mjs`, `docs/b.md`',
      range: 'von `aaaaaaa` auf `bbbbbbb` verschoben: 3 Commits, 5 geänderte Pfade.',
      fitLine: 'Kein geänderter Pfad',
    },
  ];
  for (const copy of cases) {
    const root = repository(t);
    const runId = await init(root, { language: copy.language });
    const input = baseMoveInput(root, runId, {
      ...flaggedMove,
      overlappingPaths: ['src/a.mjs', 'docs/b.md'],
    });
    const recorded = await op('base-move-record', input);
    assert.equal(recorded.ok, true, JSON.stringify(recorded));
    const { cwd: _cwd, runId: _runId, ...record } = input;
    assert.deepEqual(recorded.data.baseMove, record);
    assert.equal(ledger(root, runId).baseMove.verdict, 'overlap');
    assert.equal(ledger(root, runId).baseMove.reason, 'cited-path');
    assert.deepEqual(ledger(root, runId).baseMove.overlappingPaths, ['src/a.mjs', 'docs/b.md']);
    const { appendix } = (await op('pr-appendix', { cwd: root, runId })).data;
    assert.ok(appendix.includes(copy.range), copy.language);
    assert.ok(appendix.includes(`${copy.unresolved}\n${copy.overlapping}\n`), appendix);
    assert.ok(!appendix.includes(copy.fitLine), copy.language);
  }
  const root = repository(t);
  const runId = await init(root);
  await op(
    'base-move-record',
    baseMoveInput(root, runId, { verdict: 'undecidable', reason: 'no-affected-files' }),
  );
  const { appendix } = (await op('pr-appendix', { cwd: root, runId })).data;
  assert.ok(appendix.includes('(`no-affected-files`): reconciling the plan'), appendix);
  assert.ok(!appendix.includes('Overlapping paths'), 'no path line without a path');
});

test('run-close returns the base move, or null without one', async (t) => {
  const withoutRoot = repository(t);
  const withoutId = await init(withoutRoot);
  const without = await op('run-close', {
    cwd: withoutRoot,
    runId: withoutId,
    outcome: 'no-pull-request',
  });
  assert.equal(without.data.baseMove, null);

  const root = repository(t);
  const runId = await init(root);
  const input = baseMoveInput(root, runId);
  await op('base-move-record', input);
  const closed = await op('run-close', { cwd: root, runId, outcome: 'no-pull-request' });
  const { cwd: _cwd, runId: _runId, ...record } = input;
  assert.deepEqual(closed.data.baseMove, record);
});

// ---------------------------------------------------------------------------------------------
// Delivery base

const HEAD_OID = 'd'.repeat(40);
const deliveryInput = (root, runId, extra = {}) => ({
  cwd: root,
  runId,
  mergeBaseOid: FROM_OID,
  baseOid: TO_OID,
  commitCount: 2,
  result: 'none',
  reason: null,
  conflictResolution: null,
  validationMode: null,
  conflictCount: 0,
  conflictedPaths: [],
  headOid: HEAD_OID,
  mergeOid: null,
  checkout: null,
  branch: null,
  ...extra,
});
const resolvedFields = {
  result: 'resolved',
  conflictResolution: 'auto',
  validationMode: 'full',
  conflictCount: 2,
  conflictedPaths: ['src/a.mjs', 'docs/b.md'],
  mergeOid: 'e'.repeat(40),
  checkout: '/work/delivery',
  branch: 'feature',
};
const withoutInputKeys = ({ cwd: _cwd, runId: _runId, ...record }) => record;
const withoutTime = ({ recordedAt: _t, ...rest }) => rest;

// A real checkout for the records that name one: `root` carries branch `feature` at `head` merged
// with `base` into one merge commit, or (before the merge) just at `head`.
function mergedCheckout(root) {
  const mergeBase = git(root, 'rev-parse', 'HEAD');
  git(root, 'checkout', '-q', '-b', 'other');
  writeFileSync(join(root, 'other.txt'), 'o\n');
  git(root, 'add', 'other.txt');
  git(root, 'commit', '-q', '-m', 'base change');
  const base = git(root, 'rev-parse', 'HEAD');
  git(root, 'checkout', '-q', '-b', 'feature', mergeBase);
  writeFileSync(join(root, 'feature.txt'), 'f\n');
  git(root, 'add', 'feature.txt');
  git(root, 'commit', '-q', '-m', 'head change');
  const head = git(root, 'rev-parse', 'HEAD');
  return {
    mergeBase,
    base,
    head,
    merge() {
      git(root, 'merge', '-q', '--no-ff', '-m', 'merge', 'other');
      return git(root, 'rev-parse', 'HEAD');
    },
  };
}

test('the delivery-base vocabularies are the recorded enums', () => {
  assert.deepEqual([...DELIVERY_BASE_RESULTS], ['none', 'resolved', 'unresolved', 'unchecked']);
  assert.deepEqual(
    [...DELIVERY_BASE_UNRESOLVED_REASONS],
    [
      'conflict-resolution-off',
      'checkout-unavailable',
      'worktree-location-conflict',
      'resolver-abort',
      'verification-failed',
      'review-failed',
      'merge-failed',
    ],
  );
  assert.deepEqual([...DELIVERY_CONFLICT_RESOLUTION_MODES], ['off', 'ask', 'auto']);
  assert.deepEqual([...DELIVERY_VALIDATION_MODES], ['full', 'quick']);
});

// Invariant: a delivery-base record is stored once per run and returned verbatim, and it withdraws
// a rendered appendix digest, so a stale render that misses the delivery base can never be merged.
test('delivery-base-record stores one record and withdraws the appendix digest', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const rendered = await op('pr-appendix', { cwd: root, runId });
  assert.notEqual(ledger(root, runId).appendixSha256, undefined);
  const input = deliveryInput(root, runId);
  const result = await op('delivery-base-record', input);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.data, { recorded: true, deliveryBase: withoutInputKeys(input) });
  assert.deepEqual(withoutTime(ledger(root, runId).deliveryBase), withoutInputKeys(input));
  assert.equal(ledger(root, runId).appendixSha256, undefined);
  const refused = await op('appendix-merge', {
    cwd: root,
    runId,
    appendixSha256: rendered.data.sha256,
    body: '',
  });
  assert.equal(refused.error.code, 'APPENDIX_MISMATCH');
});

// Invariant: the record is closed: every one of the thirteen fields is required, object ids are
// full lowercase hashes of a moved base, `branch` is a safe branch name set exactly when `checkout`
// is, and the result decides which fields are null and which values they may take, so a record can
// never state a result its fields contradict.
test('delivery-base-record keeps its schema closed', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const unresolved = {
    result: 'unresolved',
    reason: 'resolver-abort',
    conflictResolution: 'auto',
    conflictCount: 2,
    conflictedPaths: ['src/a.mjs'],
    checkout: '/work/delivery',
    branch: 'feature',
  };
  const cases = {
    'unknown key': { extra: true },
    'missing field': { checkout: undefined },
    'short oid': { mergeBaseOid: 'abc1234' },
    'uppercase oid': { baseOid: 'B'.repeat(40) },
    'unmoved base': { baseOid: FROM_OID },
    'zero commit count': { commitCount: 0 },
    'fractional commit count': { commitCount: 1.5 },
    'unknown result': { result: 'maybe' },
    'none with a reason': { reason: 'merge-failed' },
    'none with a conflict count': { conflictCount: 1 },
    'none with a path': { conflictedPaths: ['a.mjs'] },
    'none with a checkout': { checkout: '/work/delivery' },
    'none with a mode': { conflictResolution: 'auto' },
    'none with a merge commit': { mergeOid: 'e'.repeat(40) },
    'none with a branch': { branch: 'feature' },
    'unchecked with a branch': {
      result: 'unchecked',
      reason: 'timeout',
      conflictCount: null,
      conflictedPaths: null,
      branch: 'feature',
    },
    'unchecked without a reason': {
      result: 'unchecked',
      conflictCount: null,
      conflictedPaths: null,
    },
    'unchecked with a foreign reason': {
      result: 'unchecked',
      reason: 'merge-failed',
      conflictCount: null,
      conflictedPaths: null,
    },
    'unchecked with a count': { result: 'unchecked', reason: 'timeout', conflictedPaths: null },
    'resolved with mode off': { ...resolvedFields, conflictResolution: 'off' },
    'resolved without a validation mode': { ...resolvedFields, validationMode: null },
    'resolved with an unknown validation mode': { ...resolvedFields, validationMode: 'fast' },
    'resolved without a merge commit': { ...resolvedFields, mergeOid: null },
    'resolved without a checkout': { ...resolvedFields, checkout: null },
    'resolved with a relative checkout': { ...resolvedFields, checkout: 'delivery' },
    'resolved without a branch': { ...resolvedFields, branch: null },
    'resolved with a range as branch': { ...resolvedFields, branch: 'main..feature' },
    'resolved with an option as branch': { ...resolvedFields, branch: '-feature' },
    'resolved with a spaced branch': { ...resolvedFields, branch: 'my feature' },
    'resolved with a non-string branch': { ...resolvedFields, branch: 7 },
    'resolved with a reason': { ...resolvedFields, reason: 'merge-failed' },
    'resolved without a conflict': { ...resolvedFields, conflictCount: 0, conflictedPaths: [] },
    'over-long paths': {
      ...resolvedFields,
      conflictCount: 30,
      conflictedPaths: Array.from({ length: 21 }, (_, i) => `src/f${i}.mjs`),
    },
    'more paths than conflicts': { ...resolvedFields, conflictCount: 1 },
    'repeated path': { ...resolvedFields, conflictedPaths: ['src/a.mjs', 'src/a.mjs'] },
    'parent path': { ...resolvedFields, conflictedPaths: ['../a.mjs', 'b.mjs'] },
    'backtick path': { ...resolvedFields, conflictedPaths: ['a`b.mjs', 'b.mjs'] },
    'paths not an array': { ...resolvedFields, conflictedPaths: 'src/a.mjs' },
    'unresolved without a reason': { ...unresolved, reason: null },
    'unresolved with a foreign reason': { ...unresolved, reason: 'timeout' },
    'unresolved with a merge commit': { ...unresolved, mergeOid: 'e'.repeat(40) },
    'unresolved off reason beside auto': { ...unresolved, reason: 'conflict-resolution-off' },
    'unresolved mode off beside another reason': { ...unresolved, conflictResolution: 'off' },
    'unresolved off with a checkout': {
      ...unresolved,
      reason: 'conflict-resolution-off',
      conflictResolution: 'off',
    },
    'unresolved attempt without a checkout': { ...unresolved, checkout: null },
    'unresolved with a relative checkout': { ...unresolved, checkout: 'delivery' },
    'unresolved attempt without a branch': { ...unresolved, branch: null },
    'unresolved without a checkout but a branch': {
      ...unresolved,
      reason: 'checkout-unavailable',
      checkout: null,
    },
    'location conflict with a checkout': { ...unresolved, reason: 'worktree-location-conflict' },
    'location conflict without a checkout but a branch': {
      ...unresolved,
      reason: 'worktree-location-conflict',
      checkout: null,
    },
  };
  for (const [label, extra] of Object.entries(cases)) {
    const refused = await op('delivery-base-record', deliveryInput(root, runId, extra));
    assert.equal(refused.error?.code, 'INVALID_INPUT', label);
  }
  assert.equal(Object.hasOwn(ledger(root, runId), 'deliveryBase'), false);
});

// Invariant: each result stores the shapes its rule allows: `unchecked` with a proof reason,
// `unresolved` without a checkout for `conflict-resolution-off` and for a checkout that was never
// created, and `none`.
test('delivery-base-record accepts the per-result shapes that need no checkout', async (t) => {
  const shapes = {
    unchecked: {
      result: 'unchecked',
      reason: 'git-version',
      conflictCount: null,
      conflictedPaths: null,
    },
    'unresolved off': {
      result: 'unresolved',
      reason: 'conflict-resolution-off',
      conflictResolution: 'off',
      conflictCount: 3,
      conflictedPaths: ['src/a.mjs'],
    },
    'unresolved checkout-unavailable': {
      result: 'unresolved',
      reason: 'checkout-unavailable',
      conflictResolution: 'ask',
      conflictCount: 1,
      conflictedPaths: ['src/a.mjs'],
    },
    'unresolved worktree-location-conflict': {
      result: 'unresolved',
      reason: 'worktree-location-conflict',
      conflictResolution: 'auto',
      validationMode: 'full',
      conflictCount: 1,
      conflictedPaths: ['src/a.mjs'],
    },
  };
  for (const [label, extra] of Object.entries(shapes)) {
    const root = repository(t);
    const runId = await init(root);
    const input = deliveryInput(root, runId, extra);
    const result = await op('delivery-base-record', input);
    assert.equal(result.ok, true, `${label}: ${JSON.stringify(result)}`);
    assert.deepEqual(withoutTime(ledger(root, runId).deliveryBase), withoutInputKeys(input), label);
  }
});

// Invariant: both sources keep a delivery base, since the step runs on an issue and a plan source
// alike.
test('delivery-base-record accepts both an issue and a plan source', async (t) => {
  for (const source of [undefined, { kind: 'plan', planPath: 'docs/plan/x.md', planSha256: SHA }]) {
    const root = repository(t);
    const runId = await init(root, source === undefined ? {} : { source });
    const result = await op('delivery-base-record', deliveryInput(root, runId));
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(ledger(root, runId).deliveryBase.result, 'none');
  }
});

// Invariant: an identical repeat is idempotent and leaves a new digest alone; a different second
// record is INVALID_STATE, so a run never carries two delivery bases.
test('delivery-base-record accepts an identical repeat and rejects a different second record', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const input = deliveryInput(root, runId);
  await op('delivery-base-record', input);
  await op('pr-appendix', { cwd: root, runId });
  const digest = ledger(root, runId).appendixSha256;
  assert.notEqual(digest, undefined);
  const repeat = await op('delivery-base-record', input);
  assert.equal(repeat.ok, true);
  assert.equal(repeat.data.recorded, true);
  assert.equal(ledger(root, runId).appendixSha256, digest);
  const different = await op(
    'delivery-base-record',
    deliveryInput(root, runId, { commitCount: 3 }),
  );
  assert.equal(different.error.code, 'INVALID_STATE');
  assert.equal(ledger(root, runId).deliveryBase.commitCount, 2);
});

// Invariant: the delivery-base record needs an open run and names no checkout outside the
// repository: a closed run is refused, and a checkout of another repository is UNSAFE_TARGET.
test('delivery-base-record refuses a closed run and a foreign checkout', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const foreign = repository(t);
  const refused = await op(
    'delivery-base-record',
    deliveryInput(root, runId, { ...resolvedFields, checkout: foreign }),
  );
  assert.equal(refused.error.code, 'UNSAFE_TARGET');
  await op('run-close', { cwd: root, runId, outcome: 'no-pull-request' });
  const closedRun = await op('delivery-base-record', deliveryInput(root, runId));
  assert.equal(closedRun.ok, false);
});

// Invariant: the appendix carries the delivery base as its own section after the base move and
// before the blockers, with short object ids and the result in the run language: no conflict, a
// resolved merge commit with its validation mode, an unresolved conflict with its reason, its
// bounded paths and the flag sentence, and an unchecked merge with its reason; `ask` is disclosed.
test('pr-appendix renders the delivery base for every result in English and German', async (t) => {
  const copy = {
    en: {
      heading: '### Delivery base',
      blockers: '### Blockers',
      range:
        'The base moved from the merge base `aaaaaaa` to `bbbbbbb` before delivery: 2 commits.',
      none: 'The head merges into the new base without a conflict; the branch carries no merge commit.',
      resolved:
        'The conflict in 2 paths was resolved by merge commit `eeeeeee` (validation mode `quick`).',
      unresolved:
        'The conflict in 25 paths is unresolved (`merge-failed`); the branch is unchanged.',
      paths: 'Conflicted paths: `src/a.mjs`, `docs/b.md` (+23 more)',
      flag: 'Unresolved delivery conflict: resolving it is left to a later session such as `merge-gate`.',
      unchecked: 'The merge was not checked (`timeout`); the branch is unchanged.',
      ask: '`mergeGate.conflictResolution` is `ask`; this unattended run counted it as its one automatic resolution attempt.',
    },
    de: {
      heading: '### Basis bei Auslieferung',
      blockers: '### Blocker',
      range:
        'Die Basis hat sich vor der Auslieferung von der Merge-Basis `aaaaaaa` auf `bbbbbbb` verschoben: 2 Commits.',
      none: 'Der Head lässt sich ohne Konflikt in die neue Basis mergen; der Branch trägt keinen Merge-Commit.',
      resolved:
        'Der Konflikt in 2 Pfaden wurde durch den Merge-Commit `eeeeeee` gelöst (Validierungsmodus `quick`).',
      unresolved:
        'Der Konflikt in 25 Pfaden ist ungelöst (`merge-failed`); der Branch ist unverändert.',
      paths: 'Konfliktpfade: `src/a.mjs`, `docs/b.md` (+23 weitere)',
      flag: 'Ungelöster Auslieferungskonflikt: ihn zu lösen bleibt einer späteren Sitzung wie `merge-gate` überlassen.',
      unchecked: 'Der Merge wurde nicht geprüft (`timeout`); der Branch ist unverändert.',
      ask: '`mergeGate.conflictResolution` steht auf `ask`; dieser unbeaufsichtigte Lauf hat das als seinen einen automatischen Lösungsversuch gezählt.',
    },
  };
  for (const [language, c] of Object.entries(copy)) {
    const render = async (extra, { ask = false } = {}) => {
      const root = repository(t);
      const runId = await init(root, { language });
      await op('blocker-record', { cwd: root, runId, kind: 'validation-red', summary: 'Red.' });
      const input = deliveryInput(root, runId, extra);
      const recorded = await op('delivery-base-record', input);
      assert.equal(recorded.ok, true, `${language}: ${JSON.stringify(recorded)}`);
      const { appendix } = (await op('pr-appendix', { cwd: root, runId })).data;
      assert.ok(appendix.includes(`${c.heading}\n\n${c.range}\n`), appendix);
      assert.ok(!appendix.includes(FROM_OID), 'only the short object id is shown');
      const blockerAt = appendix.indexOf(`${c.blockers}\n`);
      assert.ok(appendix.indexOf(c.heading) < blockerAt, language);
      assert.equal(appendix.includes(c.ask), ask, `${language} ask disclosure`);
      return appendix;
    };

    const none = await render({});
    assert.ok(none.includes(c.none), language);
    assert.ok(!none.includes(c.flag), language);

    const unchecked = await render({
      result: 'unchecked',
      reason: 'timeout',
      conflictCount: null,
      conflictedPaths: null,
    });
    assert.ok(unchecked.includes(c.unchecked), language);
    assert.ok(!unchecked.includes(c.flag), language);

    const off = await render({
      result: 'unresolved',
      reason: 'conflict-resolution-off',
      conflictResolution: 'off',
      conflictCount: 2,
      conflictedPaths: ['src/a.mjs', 'docs/b.md'],
    });
    assert.ok(off.includes(c.flag), language);

    const unresolved = await render(
      {
        result: 'unresolved',
        reason: 'checkout-unavailable',
        conflictResolution: 'ask',
        conflictCount: 25,
        conflictedPaths: ['src/a.mjs', 'docs/b.md'],
      },
      { ask: true },
    );
    assert.ok(
      unresolved.includes(c.unresolved.replace('merge-failed', 'checkout-unavailable')),
      unresolved,
    );
    assert.ok(unresolved.includes(`${c.paths}\n${c.flag}\n${c.ask}`), unresolved);

    // A resolved conflict names a real checkout, so the helper's Git invariants hold.
    const root = repository(t);
    const runId = await init(root, { language });
    const fixture = mergedCheckout(root);
    const mergeOid = fixture.merge();
    const recorded = await op('delivery-base-record', {
      ...deliveryInput(root, runId, resolvedFields),
      mergeBaseOid: fixture.mergeBase,
      baseOid: fixture.base,
      headOid: fixture.head,
      validationMode: 'quick',
      mergeOid,
      checkout: root,
    });
    assert.equal(recorded.ok, true, JSON.stringify(recorded));
    const { appendix } = (await op('pr-appendix', { cwd: root, runId })).data;
    assert.ok(appendix.includes(c.heading), language);
    assert.ok(appendix.includes(c.resolved.replace('eeeeeee', mergeOid.slice(0, 7))), appendix);
    assert.ok(!appendix.includes(c.flag), language);
    assert.ok(!appendix.includes(c.ask), language);
  }
});

// Invariant: a record naming a real checkout is verified: an unresolved branch still at the head
// is stored, and `run-close` returns the stored record without its timestamp.
test('run-close returns the delivery base, or null without one', async (t) => {
  const withoutRoot = repository(t);
  const withoutId = await init(withoutRoot);
  const without = await op('run-close', {
    cwd: withoutRoot,
    runId: withoutId,
    outcome: 'no-pull-request',
  });
  assert.equal(without.data.deliveryBase, null);

  const root = repository(t);
  const runId = await init(root);
  const fixture = mergedCheckout(root);
  const input = deliveryInput(root, runId, {
    mergeBaseOid: fixture.mergeBase,
    baseOid: fixture.base,
    headOid: fixture.head,
    result: 'unresolved',
    reason: 'verification-failed',
    conflictResolution: 'auto',
    validationMode: 'full',
    conflictCount: 1,
    conflictedPaths: ['src/a.mjs'],
    checkout: root,
    branch: 'feature',
  });
  const recordedResult = await op('delivery-base-record', input);
  assert.equal(recordedResult.ok, true, JSON.stringify(recordedResult));
  const closed = await op('run-close', { cwd: root, runId, outcome: 'no-pull-request' });
  assert.deepEqual(closed.data.deliveryBase, withoutInputKeys(input));
});

// Invariant: a worktree location conflict stores nothing but its kind: no summary, no site and no
// local-only reference, so the computed path and the forbidding instruction never reach the ledger.
test('a worktree-location-conflict blocker accepts no summary, site or local-only reference', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  for (const extra of [
    { summary: 'The path /home/user/.worktrees is forbidden by CLAUDE.md.' },
    { site: 'S-LOC' },
    { localOnly: { reportPath: '.effective-flow/review/r.md', findingId: 'R-0000001' } },
  ]) {
    const refused = await op('blocker-record', {
      cwd: root,
      runId,
      kind: 'worktree-location-conflict',
      ...extra,
    });
    assert.equal(refused.error.code, 'INVALID_INPUT', JSON.stringify(extra));
  }
  assert.deepEqual(ledger(root, runId).blockers, []);
  const recorded = await op('blocker-record', {
    cwd: root,
    runId,
    kind: 'worktree-location-conflict',
  });
  assert.equal(recorded.ok, true, JSON.stringify(recorded));
  const [entry] = ledger(root, runId).blockers;
  assert.deepEqual(Object.keys(entry).sort(), ['kind', 'recordedAt']);
  assert.equal(entry.kind, 'worktree-location-conflict');
  // Every other kind still requires its summary.
  const bare = await op('blocker-record', { cwd: root, runId, kind: 'post-branch-failure' });
  assert.equal(bare.error.code, 'INVALID_INPUT');
});

test('a worktree-location-conflict blocker renders the fixed neutral line', () => {
  for (const [language, line] of [
    ['en', /needs maintainer attention/],
    ['de', /Aufmerksamkeit der Maintainer/],
  ]) {
    const { appendix } = renderAppendix(
      ledgerFixture({
        language,
        blockers: [{ kind: 'worktree-location-conflict', summary: '/home/user/forbidden' }],
      }),
    );
    assert.match(appendix, line, language);
    assert.doesNotMatch(appendix, /forbidden|\/home|worktree/i, language);
  }
});

// Invariant: a worktree location conflict publishes nothing on any repository visibility: the
// appendix is withheld and its earlier digest withdrawn, and `appendix-merge` refuses even a
// digest restored by hand, so no plan-only draft or appendix-only update can carry it.
test('a worktree-location-conflict blocker withholds the appendix on every visibility', async (t) => {
  for (const visibility of ['private', 'public', 'unknown']) {
    const root = repository(t);
    const runId = await init(root, { visibility });
    const rendered = await op('pr-appendix', { cwd: root, runId });
    assert.equal(rendered.data.status, 'rendered', visibility);
    await op('blocker-record', { cwd: root, runId, kind: 'worktree-location-conflict' });
    const withheld = await op('pr-appendix', { cwd: root, runId });
    assert.deepEqual(
      withheld.data,
      { status: 'withheld', reason: 'worktree-location-conflict' },
      visibility,
    );
    assert.equal(ledger(root, runId).appendixSha256, undefined, visibility);
    const target = join(root, AUTOPILOT_DIR, runId, 'run.json');
    const stored = JSON.parse(readFileSync(target, 'utf8'));
    stored.appendixSha256 = rendered.data.sha256;
    writeFileSync(target, `${JSON.stringify(stored, null, 2)}\n`);
    const refused = await op('appendix-merge', {
      cwd: root,
      runId,
      appendixSha256: rendered.data.sha256,
      body: '',
    });
    assert.equal(refused.error.code, 'APPENDIX_WITHHELD', visibility);
  }
});

// Invariant: a worktree location conflict at the delivery-base attempt only leaves the base
// conflict unresolved: the record names no checkout, no blocker is recorded, and the appendix still
// renders with the unresolved line and its flag, so the run publishes as usual.
test('a location conflict at the delivery-base attempt is unresolved, not a blocker', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const input = deliveryInput(root, runId, {
    result: 'unresolved',
    reason: 'worktree-location-conflict',
    conflictResolution: 'auto',
    conflictCount: 1,
    conflictedPaths: ['src/a.mjs'],
  });
  const recorded = await op('delivery-base-record', input);
  assert.equal(recorded.ok, true, JSON.stringify(recorded));
  assert.deepEqual(ledger(root, runId).blockers ?? [], []);
  const rendered = (await op('pr-appendix', { cwd: root, runId })).data;
  assert.equal(rendered.status, 'rendered', JSON.stringify(rendered));
  assert.ok(
    rendered.appendix.includes(
      'The conflict in 1 path is unresolved (`worktree-location-conflict`); the branch is unchanged.',
    ),
    rendered.appendix,
  );
  assert.ok(rendered.appendix.includes('Unresolved delivery conflict:'), rendered.appendix);
  assert.equal(ledger(root, runId).appendixSha256, rendered.sha256);
});

// Invariant: a run holding a worktree location conflict closes like a public security blocker:
// on an issue source with a plan pull request as `plan-pull-request-unchanged` with its number,
// otherwise as `no-pull-request`. A publishing outcome, the plan-only draft included, is refused
// and leaves the run open.
test('a worktree-location-conflict blocker closes only unchanged or without a pull request', async (t) => {
  const root = repository(t);
  const conflict = async (extra) => {
    const runId = await init(root, extra);
    const envelope = await op('blocker-record', {
      cwd: root,
      runId,
      kind: 'worktree-location-conflict',
    });
    assert.equal(envelope.ok, true, JSON.stringify(envelope));
    return runId;
  };

  const issueRun = await conflict(issueSource(701));
  for (const [outcome, pullRequest] of [
    ['pull-request', 7],
    ['plan-only-pull-request', 7],
    ['appendix-update', 7],
  ]) {
    const refused = await closeRun(root, issueRun, outcome, { pullRequest });
    assert.equal(refused.error.code, 'INVALID_INPUT', outcome);
    assert.equal(ledger(root, issueRun).status, 'open', outcome);
  }
  const unchanged = await closeRun(root, issueRun, 'plan-pull-request-unchanged', {
    pullRequest: 7,
  });
  assert.equal(unchanged.ok, true, JSON.stringify(unchanged));
  assert.equal(ledger(root, issueRun).outcome, 'plan-pull-request-unchanged');
  assert.equal(ledger(root, issueRun).pullRequest, 7);

  const issueWithout = await conflict(issueSource(702));
  const none = await closeRun(root, issueWithout);
  assert.equal(none.ok, true, JSON.stringify(none));
  assert.equal(ledger(root, issueWithout).outcome, 'no-pull-request');

  const plan = { kind: 'plan', planPath: 'docs/plan/x.md', planSha256: SHA };
  const planRun = await conflict({ source: plan });
  for (const [outcome, pullRequest] of [
    ['plan-only-pull-request', 8],
    ['plan-pull-request-unchanged', 8],
  ]) {
    const refused = await closeRun(root, planRun, outcome, { pullRequest });
    assert.equal(refused.error.code, 'INVALID_INPUT', outcome);
    assert.equal(ledger(root, planRun).status, 'open', outcome);
  }
  const planNone = await closeRun(root, planRun);
  assert.equal(planNone.ok, true, JSON.stringify(planNone));
  assert.equal(ledger(root, planRun).outcome, 'no-pull-request');
});

// ---------------------------------------------------------------------------------------------
// Hidden mode: a plan source below the untracked `.effective-flow/plan/`

const HIDDEN_PLAN_PATH = '.effective-flow/plan/x.md';
const HIDDEN_ARCHIVE_PATH = '.effective-flow/plan/archive/x.md';

async function hiddenPlanRun(t) {
  const root = repository(t);
  mkdirSync(join(root, '.effective-flow/plan'), { recursive: true });
  writeFileSync(join(root, HIDDEN_PLAN_PATH), ORIGINAL);
  const envelope = await op('run-init', {
    cwd: root,
    source: { kind: 'plan', planPath: HIDDEN_PLAN_PATH, planSha256: digest(ORIGINAL) },
    // `run-init` records the repository visibility, which hidden mode reads as `unknown`.
    visibility: 'unknown',
    language: 'en',
  });
  assert.equal(envelope.ok, true, JSON.stringify(envelope));
  return { root, runId: envelope.data.runId };
}

// Invariant: autopilot's hidden mode relies on the helper accepting an untracked plan below the
// hidden plan directory, hashing it from the runtime-state root, and treating it as nothing
// run-owned for `plan-copy-restore`, because it has no `HEAD` entry.
test('a hidden plan source is accepted, reviewed from its root and never restored', async (t) => {
  const { root, runId } = await hiddenPlanRun(t);
  assert.equal(ledger(root, runId).source.planPath, HIDDEN_PLAN_PATH);
  writeFileSync(join(root, HIDDEN_PLAN_PATH), REVIEWED);
  const reviewed = await op('plan-reviewed', { cwd: root, runId, sourceRoot: root });
  assert.equal(reviewed.ok, true, JSON.stringify(reviewed));
  assert.equal(ledger(root, runId).source.reviewedPlanSha256, digest(REVIEWED));
  const restored = await restore(root, runId);
  assert.deepEqual(restored.data, {
    result: 'not-applicable',
    reason: 'untracked',
    planPath: HIDDEN_PLAN_PATH,
  });
  assert.equal(readFileSync(join(root, HIDDEN_PLAN_PATH), 'utf8'), REVIEWED);
});

// Invariant: the deferred hidden archival records the repository-relative hidden archive path, and
// `delivery-record` replaces the delivery entry, so the confirmed head is dropped and the caller
// must repeat `delivery-confirm` with the same head for the ledger to keep both.
test('delivery-record accepts the hidden archive path and drops a confirmed head until re-confirmed', async (t) => {
  const { root, runId } = await hiddenPlanRun(t);
  assert.equal(archivePathFor(HIDDEN_PLAN_PATH), HIDDEN_ARCHIVE_PATH);
  const headOid = 'c'.repeat(40);
  const confirmed = await op('delivery-confirm', { cwd: root, runId, headOid });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
  const recorded = await op('delivery-record', {
    cwd: root,
    runId,
    archivePath: HIDDEN_ARCHIVE_PATH,
  });
  assert.deepEqual(recorded.data, {
    recorded: true,
    delivery: { archivePath: HIDDEN_ARCHIVE_PATH },
  });
  assert.equal(ledger(root, runId).delivery.headOid, undefined);
  const again = await op('delivery-confirm', { cwd: root, runId, headOid });
  assert.equal(again.ok, true, JSON.stringify(again));
  const { delivery } = ledger(root, runId);
  assert.equal(delivery.archivePath, HIDDEN_ARCHIVE_PATH);
  assert.equal(delivery.headOid, headOid);
});

// ---------------------------------------------------------------------------------------------
// Approved-plan implementation: plan pull request source, implementation claim, intent gates

const PR_PLAN_PATH = 'docs/plan/2026-12-08-approved.md';
const PR_PLAN = `# Approved plan\n\n**Issue:** #42\n**Plan status:** Not implemented\n\n## Approval view\n\n**Intent:** Ship it.\n`;
const APPROVED_DIGEST = 'b'.repeat(64);
const CHANGED_DIGEST = 'c'.repeat(64);

// A repository whose plan pull request head commit carries the plan; returns its OID.
function planPullRequestRepository(t, text = PR_PLAN) {
  const root = repository(t);
  mkdirSync(join(root, 'docs/plan'), { recursive: true });
  writeFileSync(join(root, PR_PLAN_PATH), text);
  commitAll(root, 'docs(plan): approved plan');
  return { root, creationOid: git(root, 'rev-parse', 'HEAD') };
}

function prSource(creationOid, extra = {}) {
  return {
    kind: 'plan-pr',
    repository: REPOSITORY,
    pullRequest: 9,
    headBranch: 'plan/issue-42',
    creationOid,
    planPath: PR_PLAN_PATH,
    ...extra,
  };
}

async function prInit(root, creationOid, extra = {}) {
  const envelope = await op('run-init', {
    cwd: root,
    source: prSource(creationOid, extra),
    visibility: 'private',
    language: 'en',
  });
  assert.equal(envelope.ok, true, JSON.stringify(envelope));
  return envelope;
}

function approved(digest = APPROVED_DIGEST, extra = {}) {
  return { state: 'approved', digest, source: 'approval-comment', ...extra };
}

// A full `plan-approval.mjs verify` result as `verify` returns it with `commit`: the decision plus
// its identity, the commit it read, and the informational line, serialization and diagnostics.
function verifiedAt(commit, { digest = APPROVED_DIGEST, ...extra } = {}) {
  return {
    kind: 'plan',
    repository: REPOSITORY,
    artifactId: '2026-12-08-approved',
    digest,
    state: 'approved',
    source: 'approval-comment',
    line: `Intent approval: approved (approval-comment, ${digest.slice(0, 12)})`,
    serializationVersion: 'plan-approval-view/v1',
    commit,
    diagnostics: [{ source: 'receipt', state: 'absent' }],
    ...extra,
  };
}

// One gate call whose own `plan-approval verify` read returns `decision`. `calls` collects the
// payloads the helper built for that read.
function gate(root, runId, gateName, decision, extra = {}, calls = []) {
  const { source, implementationClaim } = ledger(root, runId);
  const forge = source.repository === undefined || !source.repository.startsWith('local:');
  const location =
    gateName === 'pre-delivery'
      ? { file: implementationClaim?.planPath ?? source.planPath }
      : source.kind !== 'plan-pr' && forge
        ? { checkout: root }
        : {};
  const verifyApproval = async (payload) => {
    calls.push(payload);
    return { ok: true, operation: 'verify', data: decision };
  };
  return executeOperation(
    'intent-gate',
    { cwd: root, runId, gate: gateName, ...location, ...extra },
    deps({ verifyApproval }),
  );
}

// A plan pull request run past an approved entry gate; returns its run id.
async function prInitApproved(root, creationOid) {
  const { runId } = (await prInit(root, creationOid)).data;
  const entry = await gate(root, runId, 'entry', approved(), { headOid: creationOid });
  assert.equal(entry.data.result, 'continue', JSON.stringify(entry));
  return runId;
}

function implementationClaimFiles(root) {
  const directory = join(root, '.effective-flow/implementation-claims');
  if (!existsSync(directory)) return [];
  return readdirSync(directory).flatMap((target) =>
    readdirSync(join(directory, target)).filter((name) => name.endsWith('.json')),
  );
}

// Invariant: a plan pull request source is read at its creation OID before anything is written,
// records the plan's digest, and records `issue` only when the `plan/issue-<N>` head branch and the
// plan's own `**Issue:** #<N>` header agree, so the issue lifecycle receipt survives the split.
test('run-init on a plan pull request source reads the plan at the creation OID and verifies the issue', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const envelope = await prInit(root, creationOid);
  assert.equal(envelope.data.issue, 42);
  assert.equal(envelope.data.planSha256, digest(PR_PLAN));
  const stored = ledger(root, envelope.data.runId).source;
  assert.equal(stored.issue, 42);
  assert.equal(stored.planSha256, digest(PR_PLAN));
  assert.equal(stored.creationOid, creationOid);
  await closeRun(root, envelope.data.runId, 'plan-pull-request-unchanged', { pullRequest: 9 });

  const other = await prInit(root, creationOid, { headBranch: 'plan/issue-43' });
  assert.equal(other.data.issue, null, 'a header naming another issue records none');
  assert.equal(Object.hasOwn(ledger(root, other.data.runId).source, 'issue'), false);
  await closeRun(root, other.data.runId, 'plan-pull-request-unchanged', { pullRequest: 9 });
  const unshaped = await prInit(root, creationOid, { headBranch: 'feature/x' });
  assert.equal(unshaped.data.issue, null);
  await closeRun(root, unshaped.data.runId, 'plan-pull-request-unchanged', { pullRequest: 9 });

  const before = readdirSync(join(root, AUTOPILOT_DIR)).length;
  const absent = await op('run-init', {
    cwd: root,
    source: prSource('f'.repeat(40)),
    visibility: 'private',
    language: 'en',
  });
  assert.equal(absent.error.code, 'COMMIT_NOT_FOUND');
  const noPlan = await op('run-init', {
    cwd: root,
    source: prSource(creationOid, { planPath: 'docs/plan/missing.md' }),
    visibility: 'private',
    language: 'en',
  });
  assert.equal(noPlan.error.code, 'NOT_FOUND');
  assert.equal(readdirSync(join(root, AUTOPILOT_DIR)).length, before, 'nothing was written');
  assert.deepEqual(implementationClaimFiles(root), []);
  const malformed = await op('run-init', {
    cwd: root,
    source: { ...prSource(creationOid), issue: 42 },
    visibility: 'private',
    language: 'en',
  });
  assert.equal(malformed.error.code, 'INVALID_INPUT', 'issue is derived, never supplied');
});

// Invariant: `run-init` on a plan pull request or a plan file with `repository` takes the plan's
// implementation claim before it creates the run directory; any foreign holder stops a second run
// with IMPLEMENTATION_CLAIMED naming the holder and writing nothing; `run-close` releases the claim
// for every outcome; a plan source without `repository` keeps the old claim-free behaviour.
test('the implementation claim is taken at run-init, blocks a competing run and is released at run-close', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const first = await prInit(root, creationOid);
  const runId = first.data.runId;
  assert.ok(first.data.implementationClaim.planKey.startsWith('plan-2026-12-08-approved-'));
  assert.equal(implementationClaimFiles(root).length, 1);
  assert.equal(
    JSON.stringify(first).includes(ledger(root, runId).implementationClaim.claimId),
    false,
  );

  const runs = readdirSync(join(root, AUTOPILOT_DIR)).length;
  const competing = await op('run-init', {
    cwd: root,
    source: { kind: 'plan', planPath: PR_PLAN_PATH, planSha256: SHA, repository: REPOSITORY },
    visibility: 'private',
    language: 'en',
  });
  assert.equal(competing.error.code, 'IMPLEMENTATION_CLAIMED');
  assert.equal(competing.error.details.holder.runId, runId);
  assert.equal(competing.error.details.holder.pullRequest, 9);
  assert.equal(competing.error.details.holder.holderLedger, 'open');
  assert.equal(readdirSync(join(root, AUTOPILOT_DIR)).length, runs, 'no run directory');

  const legacy = await init(root, {
    source: { kind: 'plan', planPath: PR_PLAN_PATH, planSha256: SHA },
  });
  assert.equal(Object.hasOwn(ledger(root, legacy), 'implementationClaim'), false);

  const closed = await closeRun(root, runId, 'plan-pull-request-unchanged', { pullRequest: 9 });
  assert.equal(closed.data.implementationClaim.released, true);
  assert.deepEqual(implementationClaimFiles(root), []);
  const hidden = await init(root, {
    source: {
      kind: 'plan',
      planPath: '.effective-flow/plan/x.md',
      planSha256: SHA,
      repository: `local:${'a'.repeat(32)}`,
    },
  });
  assert.equal(ledger(root, hidden).implementationClaim.repository, `local:${'a'.repeat(32)}`);
});

// Invariant: every verify state other than `approved` stops the entry gate with an
// `intent-not-approved` blocker naming the state and blocker, withholds the appendix, closes only
// with the plan pull request unchanged (or without one on a plan file), and releases the claim so
// a rerun after approval succeeds.
test('the entry gate stops on every non-approved state without any forge write', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const decisions = [
    { state: 'absent', digest: APPROVED_DIGEST, source: null },
    { state: 'absent', digest: APPROVED_DIGEST, source: null, blocker: 'approval-withdrawn' },
    { state: 'stale', digest: APPROVED_DIGEST, source: 'receipt' },
    {
      state: 'invalid',
      digest: APPROVED_DIGEST,
      source: null,
      blocker: 'commit-not-in-pull-request',
    },
    {
      state: 'blocked',
      digest: APPROVED_DIGEST,
      source: null,
      blocker: 'forge-approval-unsupported',
    },
  ];
  for (const decision of decisions) {
    const { runId } = (await prInit(root, creationOid)).data;
    const stopped = await gate(root, runId, 'entry', decision, { headOid: creationOid });
    assert.equal(stopped.ok, true, JSON.stringify(stopped));
    assert.equal(stopped.data.result, 'stop');
    assert.equal(stopped.data.blocker, 'intent-not-approved');
    assert.equal(stopped.data.approvalState, decision.state);
    assert.equal(stopped.data.approvalBlocker, decision.blocker);
    const entry = ledger(root, runId).blockers.at(-1);
    assert.equal(entry.kind, 'intent-not-approved');
    assert.equal(entry.approvalState, decision.state);
    const appendix = await op('pr-appendix', { cwd: root, runId, headOid: creationOid });
    assert.deepEqual(appendix.data, { status: 'withheld', reason: 'intent-not-approved' });
    for (const outcome of ['pull-request', 'appendix-update', 'no-pull-request']) {
      const refused = await closeRun(root, runId, outcome, {
        ...(outcome === 'no-pull-request' ? {} : { pullRequest: 9 }),
        ...(outcome === 'appendix-update' ? { headOid: creationOid } : {}),
      });
      assert.equal(refused.error.code, 'INVALID_INPUT', outcome);
    }
    const closed = await closeRun(root, runId, 'plan-pull-request-unchanged', { pullRequest: 9 });
    assert.equal(closed.data.gateStop, 'intent-not-approved');
    assert.equal(closed.data.implementationClaim.released, true);
  }
  // The rerun after approval provisions again.
  const { runId } = (await prInit(root, creationOid)).data;
  const entry = await gate(root, runId, 'entry', approved(), { headOid: creationOid });
  assert.equal(entry.data.result, 'continue');

  // A plan file without a pull request closes such a stop only without a pull request.
  const planRoot = repository(t);
  const planRunId = await init(planRoot, {
    source: { kind: 'plan', planPath: 'docs/plan/x.md', planSha256: SHA, repository: REPOSITORY },
  });
  await gate(planRoot, planRunId, 'entry', {
    state: 'absent',
    digest: APPROVED_DIGEST,
    source: null,
  });
  const unchanged = await closeRun(planRoot, planRunId, 'plan-pull-request-unchanged', {
    pullRequest: 5,
  });
  assert.equal(unchanged.error.code, 'INVALID_INPUT');
  assert.equal((await closeRun(planRoot, planRunId)).ok, true);
});

// Invariant: an approved entry gate records digest, source and creation OID once; `run-check`
// returns the digest for `build`; the appendix carries the `Intent approval:` line and, for a plan
// pull request source of an issue plan, the issue reference and the continued pull request.
test('an approved entry gate records the digest that run-check returns and the appendix renders', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const { runId } = (await prInit(root, creationOid)).data;
  assert.equal((await op('run-check', { cwd: root, runId })).data.intentApproval, null);
  const entry = await gate(
    root,
    runId,
    'entry',
    approved(APPROVED_DIGEST, { sourceDetail: 'raw-timestamps' }),
    {
      headOid: creationOid,
    },
  );
  assert.deepEqual(entry.data, {
    result: 'continue',
    gate: 'entry',
    digest: APPROVED_DIGEST,
    sourceDetail: 'raw-timestamps',
  });
  assert.deepEqual((await op('run-check', { cwd: root, runId })).data.intentApproval, {
    digest: APPROVED_DIGEST,
    source: 'approval-comment',
    sourceDetail: 'raw-timestamps',
    creationOid,
  });
  const again = await gate(root, runId, 'entry', approved(), { headOid: creationOid });
  assert.equal(again.error.code, 'INVALID_STATE');
  const rendered = await op('pr-appendix', { cwd: root, runId, headOid: creationOid });
  assert.equal(rendered.data.status, 'rendered', JSON.stringify(rendered));
  assert.match(
    rendered.data.appendix,
    /\*\*Source:\*\* Refs #42; plan `docs\/plan\/2026-12-08-approved\.md`; continues plan pull request #9/,
  );
  assert.ok(
    rendered.data.appendix.includes(
      `Intent approval: approved (approval-comment: raw-timestamps, ${APPROVED_DIGEST.slice(0, 12)})`,
    ),
  );
  const missingHead = await op('pr-appendix', { cwd: root, runId });
  assert.equal(missingHead.error.code, 'INVALID_INPUT');
  const moved = await op('pr-appendix', { cwd: root, runId, headOid: 'e'.repeat(40) });
  assert.deepEqual(moved.data, { status: 'withheld', reason: 'moved-head' });
  for (const bad of [
    { state: 'approved', digest: null, source: 'receipt' },
    { state: 'approved', digest: APPROVED_DIGEST, source: 'agent-review' },
    { state: 'maybe', digest: APPROVED_DIGEST, source: null },
    { ...approved(), sourceDetail: 'Raw Timestamps' },
  ]) {
    const refused = await gate(root, runId, 'pre-delivery', bad, { headOid: creationOid });
    assert.equal(refused.error.code, 'INVALID_INPUT', JSON.stringify(bad));
  }
});

// Invariant: the pre-delivery gate re-checks the fetched head against the creation OID (moved
// head), continues only on `approved` with the recorded digest (a changed digest is a material
// change, a withdrawal an intent-not-approved stop) and binds delivery to the verified head.
test('the pre-delivery gate stops on a moved head, a changed digest or a withdrawal and binds the pushed head', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const start = async () => {
    const { runId } = (await prInit(root, creationOid)).data;
    const entry = await gate(root, runId, 'entry', approved(), { headOid: creationOid });
    assert.equal(entry.data.result, 'continue');
    return runId;
  };
  const close = (runId) => closeRun(root, runId, 'plan-pull-request-unchanged', { pullRequest: 9 });

  const verifiedHead = 'd'.repeat(40);
  const at = { headOid: creationOid, deliveryHeadOid: verifiedHead };
  let runId = await start();
  const moved = await gate(root, runId, 'pre-delivery', verifiedAt(verifiedHead), {
    ...at,
    headOid: 'e'.repeat(40),
  });
  assert.equal(moved.data.blocker, 'moved-head');
  assert.equal((await close(runId)).data.gateStop, 'moved-head');

  runId = await start();
  const changed = await gate(
    root,
    runId,
    'pre-delivery',
    verifiedAt(verifiedHead, { digest: CHANGED_DIGEST }),
    at,
  );
  assert.equal(changed.data.blocker, 'material-change');
  await close(runId);

  runId = await start();
  const stale = await gate(
    root,
    runId,
    'pre-delivery',
    { state: 'stale', digest: CHANGED_DIGEST, source: 'receipt' },
    at,
  );
  assert.equal(stale.data.blocker, 'material-change');
  await close(runId);

  runId = await start();
  const withdrawn = await gate(
    root,
    runId,
    'pre-delivery',
    { state: 'absent', digest: APPROVED_DIGEST, source: null, blocker: 'approval-withdrawn' },
    at,
  );
  assert.equal(withdrawn.data.blocker, 'intent-not-approved');
  assert.equal(withdrawn.data.approvalBlocker, 'approval-withdrawn');
  await close(runId);

  runId = await start();
  const rendered = await op('pr-appendix', { cwd: root, runId, headOid: creationOid });
  const passed = await gate(root, runId, 'pre-delivery', verifiedAt(verifiedHead), at);
  assert.equal(passed.data.result, 'continue');
  assert.equal(
    ledger(root, runId).appendixSha256,
    rendered.data.sha256,
    'a continue keeps the rendered appendix mergeable',
  );
  const other = await op('delivery-confirm', { cwd: root, runId, headOid: 'e'.repeat(40) });
  assert.equal(other.error.code, 'HEAD_NOT_VERIFIED');
  const confirmed = await op('delivery-confirm', { cwd: root, runId, headOid: verifiedHead });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
  const delivered = await closeRun(root, runId, 'pull-request', { pullRequest: 9 });
  assert.equal(delivered.ok, true, JSON.stringify(delivered));
  const foreign = await closeRun(root, await start(), 'pull-request', { pullRequest: 10 });
  assert.equal(foreign.error.code, 'INVALID_INPUT', 'a plan-pr run delivers only its own PR');
});

// Invariant: the pre-delivery gate of a forge repository binds the verify result to this run: the
// delivery head is required, an approved decision must name it as `commit` and this plan's kind,
// repository and artifact, and any mismatch is a recorded `intent-not-approved` stop, so a verify
// call aimed at another commit or plan never admits delivery. The gate continues once per head.
test('the pre-delivery gate binds the full verify result to the delivery head', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const verifiedHead = 'd'.repeat(40);
  const at = { headOid: creationOid, deliveryHeadOid: verifiedHead };
  const start = async () => {
    const { runId } = (await prInit(root, creationOid)).data;
    const entry = await gate(root, runId, 'entry', verifiedAt(creationOid), {
      headOid: creationOid,
    });
    assert.equal(entry.data.result, 'continue', JSON.stringify(entry));
    return runId;
  };
  const close = (runId) => closeRun(root, runId, 'plan-pull-request-unchanged', { pullRequest: 9 });

  let runId = await start();
  const missing = await gate(root, runId, 'pre-delivery', verifiedAt(verifiedHead), {
    headOid: creationOid,
  });
  assert.equal(missing.error.code, 'INVALID_INPUT', 'deliveryHeadOid is required');
  for (const [label, decision] of [
    ['another commit', verifiedAt('e'.repeat(40))],
    ['no commit', (({ commit: _c, ...rest }) => rest)(verifiedAt(verifiedHead))],
    ['another repository', verifiedAt(verifiedHead, { repository: 'github.com/other/project' })],
    ['another plan', verifiedAt(verifiedHead, { artifactId: '2026-12-08-other' })],
  ]) {
    const stopped = await gate(root, runId, 'pre-delivery', decision, at);
    assert.equal(
      stopped.data?.blocker,
      'intent-not-approved',
      `${label}: ${JSON.stringify(stopped)}`,
    );
    assert.equal(stopped.data.approvalBlocker, 'decision-binding-mismatch', label);
    assert.equal((await close(runId)).data.gateStop, 'intent-not-approved', label);
    runId = await start();
  }
  const concept = await gate(
    root,
    runId,
    'pre-delivery',
    verifiedAt(verifiedHead, { kind: 'concept' }),
    at,
  );
  assert.equal(concept.error.code, 'INVALID_INPUT');

  // Delivery without the pre-delivery continue is refused on a gated run.
  const early = await op('delivery-confirm', { cwd: root, runId, headOid: verifiedHead });
  assert.equal(early.error.code, 'INVALID_STATE');
  const earlyClose = await closeRun(root, runId, 'pull-request', { pullRequest: 9 });
  assert.equal(earlyClose.error.code, 'INVALID_STATE');

  const passed = await gate(root, runId, 'pre-delivery', verifiedAt(verifiedHead), at);
  assert.equal(passed.data.result, 'continue', JSON.stringify(passed));
  const repeat = await gate(root, runId, 'pre-delivery', verifiedAt(verifiedHead), at);
  assert.equal(repeat.data.result, 'continue', 'a repeat for the same head continues');
  const otherHead = await gate(root, runId, 'pre-delivery', verifiedAt('e'.repeat(40)), {
    ...at,
    deliveryHeadOid: 'e'.repeat(40),
  });
  assert.equal(otherHead.error.code, 'INVALID_STATE', 'a second head is refused');
  assert.equal(ledger(root, runId).intentGate.deliveryHeadOid, verifiedHead);
  assert.equal(
    (await op('delivery-confirm', { cwd: root, runId, headOid: verifiedHead })).ok,
    true,
  );
  assert.equal((await closeRun(root, runId, 'pull-request', { pullRequest: 9 })).ok, true);
});

// Invariant: the gate reads the approval itself. The payload's kind, pull request, commit and
// runtime root come from the ledger and the validated input, a moved head stops before any read, a
// decision handed in by the caller is refused, and a failed read is a `verify-failed` stop that
// keeps the recorded digest instead of looking like a material change.
test('intent-gate runs its own verify and refuses a decision from the caller', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const { runId } = (await prInit(root, creationOid)).data;
  const handed = await op('intent-gate', {
    cwd: root,
    runId,
    gate: 'entry',
    headOid: creationOid,
    decision: approved(),
  });
  assert.equal(handed.error.code, 'INVALID_INPUT');
  const located = await gate(root, runId, 'entry', approved(), {
    headOid: creationOid,
    checkout: '/some/worktree',
  });
  assert.equal(located.error.code, 'INVALID_INPUT', 'a plan pull request is read at its OID');

  const calls = [];
  const entry = await gate(
    root,
    runId,
    'entry',
    verifiedAt(creationOid),
    { headOid: creationOid },
    calls,
  );
  assert.equal(entry.data.result, 'continue', JSON.stringify(entry));
  assert.match(entry.data.line, /^Intent approval: approved /);
  const base = {
    kind: 'plan',
    artifactDir: 'docs/plan',
    pullRequest: 9,
    cwd: realpathSync(root),
    runtimeRoot: realpathSync(root),
  };
  assert.deepEqual(calls, [{ ...base, file: PR_PLAN_PATH, commit: creationOid }]);

  const verifiedHead = 'd'.repeat(40);
  const at = { headOid: creationOid, deliveryHeadOid: verifiedHead };
  for (const bad of [{ file: 'docs/plan/2026-12-08-other.md' }, { checkout: root }]) {
    const refused = await gate(root, runId, 'pre-delivery', verifiedAt(verifiedHead), {
      ...at,
      ...bad,
    });
    assert.equal(refused.error.code, 'INVALID_INPUT', JSON.stringify(bad));
  }
  const archived = 'docs/plan/archive/2026-12-08-approved.md';
  const failed = await executeOperation(
    'intent-gate',
    {
      cwd: root,
      runId,
      gate: 'pre-delivery',
      file: archived,
      ...at,
    },
    deps({
      verifyApproval: async (payload) => {
        calls.push(payload);
        return { ok: false, error: { code: 'COMMIT_NOT_FOUND' } };
      },
    }),
  );
  assert.deepEqual(calls.at(-1), {
    ...base,
    file: archived,
    commit: verifiedHead,
  });
  assert.equal(failed.data.blocker, 'intent-not-approved');
  assert.equal(failed.data.approvalBlocker, 'verify-failed');
  assert.equal(failed.data.verifyError, 'COMMIT_NOT_FOUND');

  const movedRun = (
    await (async () => {
      await closeRun(root, runId, 'plan-pull-request-unchanged', { pullRequest: 9 });
      return prInit(root, creationOid);
    })()
  ).data.runId;
  const reads = [];
  const moved = await gate(root, movedRun, 'entry', approved(), { headOid: 'e'.repeat(40) }, reads);
  assert.equal(moved.data.blocker, 'moved-head');
  assert.deepEqual(reads, []);
});

// Invariant: without an injected read the gate runs the real `plan-approval verify`, so a plan
// nobody approved stops `absent`.
test('intent-gate stops an unapproved plan through the real verify', async (t) => {
  const root = repository(t);
  git(root, 'remote', 'add', 'origin', `https://${REPOSITORY}.git`);
  mkdirSync(join(root, 'docs/plan'), { recursive: true });
  const planPath = 'docs/plan/2026-12-08-real.md';
  writeFileSync(
    join(root, planPath),
    '# Real\n\n**Plan status:** Not implemented\n\n## Approval view\n\n- Intent: demo.\n',
  );
  const runId = await init(root, {
    source: { kind: 'plan', planPath, planSha256: SHA, repository: REPOSITORY },
  });
  const stopped = await op('intent-gate', {
    cwd: root,
    runId,
    gate: 'entry',
    checkout: root,
  });
  assert.equal(stopped.data?.blocker, 'intent-not-approved', JSON.stringify(stopped));
  assert.equal(stopped.data.approvalState, 'absent', JSON.stringify(stopped));
  assert.match(stopped.data.line, /^Intent approval: absent /);
});

// Invariant: a gate call refused for its fields writes nothing, so the corrected call is accepted.
test('intent-gate without checkout writes nothing and accepts the corrected call', async (t) => {
  const root = repository(t);
  git(root, 'remote', 'add', 'origin', `https://${REPOSITORY}.git`);
  mkdirSync(join(root, 'docs/plan'), { recursive: true });
  const planPath = 'docs/plan/2026-12-08-real.md';
  writeFileSync(join(root, planPath), '# Real\n\n**Plan status:** Not implemented\n');
  const runId = await init(root, {
    source: { kind: 'plan', planPath, planSha256: SHA, repository: REPOSITORY },
  });
  const target = join(root, AUTOPILOT_DIR, runId, 'run.json');
  const before = readFileSync(target, 'utf8');
  const refused = await op('intent-gate', { cwd: root, runId, gate: 'entry' });
  assert.equal(refused.error?.code, 'INVALID_INPUT', JSON.stringify(refused));
  assert.equal(readFileSync(target, 'utf8'), before);
  const corrected = await op('intent-gate', { cwd: root, runId, gate: 'entry', checkout: root });
  assert.equal(corrected.ok, true, JSON.stringify(corrected));
});

// Invariant: a gated run renders its appendix for delivery only after the entry approval: without
// a blocker and without `intentApproval` it is withheld, while a blocker path still renders.
test('pr-appendix withholds a gated delivery appendix before the entry approval', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const { runId } = (await prInit(root, creationOid)).data;
  const withheld = await op('pr-appendix', { cwd: root, runId, headOid: creationOid });
  assert.deepEqual(withheld.data, { status: 'withheld', reason: 'intent-not-verified' });
  await op('blocker-record', { cwd: root, runId, kind: 'validation-red', summary: 'Red.' });
  const rendered = await op('pr-appendix', { cwd: root, runId, headOid: creationOid });
  assert.equal(rendered.data.status, 'rendered', JSON.stringify(rendered));
  await closeRun(root, runId, 'appendix-update', { pullRequest: 9, headOid: creationOid });
});

// Invariant: a moved plan pull-request head seen by `pr-appendix` is the recorded `moved-head` gate
// stop, so the run closes only with the plan pull request unchanged and records a gate-stop
// attempt.
test('pr-appendix records a moved head as a gate stop', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const { runId } = (await prInit(root, creationOid)).data;
  await gate(root, runId, 'entry', approved(), { headOid: creationOid });
  const moved = await op('pr-appendix', { cwd: root, runId, headOid: 'e'.repeat(40) });
  assert.deepEqual(moved.data, { status: 'withheld', reason: 'moved-head' });
  assert.equal(ledger(root, runId).blockers.at(-1).kind, 'moved-head');
  const refused = await closeRun(root, runId, 'appendix-update', {
    pullRequest: 9,
    headOid: creationOid,
  });
  assert.equal(refused.error.code, 'INVALID_INPUT');
  const closed = await closeRun(root, runId, 'plan-pull-request-unchanged', { pullRequest: 9 });
  assert.equal(closed.data.gateStop, 'moved-head');
  assert.equal(closed.data.attempt.result, 'gate-stop');
});

// Invariant: a plan pull request on the default prefixed plan branch keeps its issue: `run-init`
// parses `<branchPrefix>/plan/issue-<N>` like every other plan-branch reader, so the issue
// lifecycle receipt is not lost under the default `effective-flow/` prefix.
test('run-init records the issue of a prefixed plan branch', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const prefixed = await prInit(root, creationOid, { headBranch: 'effective-flow/plan/issue-42' });
  assert.equal(prefixed.data.issue, 42);
  assert.equal(ledger(root, prefixed.data.runId).source.issue, 42);
  await closeRun(root, prefixed.data.runId, 'plan-pull-request-unchanged', { pullRequest: 9 });
  const other = await prInit(root, creationOid, { headBranch: 'effective-flow/plan/issue-43' });
  assert.equal(other.data.issue, null);
  await closeRun(root, other.data.runId, 'plan-pull-request-unchanged', { pullRequest: 9 });
});

// Invariant: a non-gate blocker on a plan pull request source makes the appendix-only update only
// while the fetched head equals the creation OID; otherwise it is HEAD_MOVED and the run closes
// with the plan pull request unchanged.
test('a plan pull request source updates its appendix only at the recorded creation OID', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const { runId } = (await prInit(root, creationOid)).data;
  await op('blocker-record', {
    cwd: root,
    runId,
    kind: 'validation-red',
    summary: 'Tests failed.',
  });
  const missing = await closeRun(root, runId, 'appendix-update', { pullRequest: 9 });
  assert.equal(missing.error.code, 'INVALID_INPUT');
  const movedHead = await closeRun(root, runId, 'appendix-update', {
    pullRequest: 9,
    headOid: 'e'.repeat(40),
  });
  assert.equal(movedHead.error.code, 'HEAD_MOVED');
  assert.equal(ledger(root, runId).status, 'open');
  const updated = await closeRun(root, runId, 'appendix-update', {
    pullRequest: 9,
    headOid: creationOid,
  });
  assert.equal(updated.ok, true, JSON.stringify(updated));
  const issueRun = await init(root, issueSource(77));
  const refused = await closeRun(root, issueRun, 'appendix-update', {
    pullRequest: 5,
    headOid: creationOid,
  });
  assert.equal(refused.error.code, 'INVALID_INPUT');
});

// Invariant: on the plan-on-base issue path the ledger-bound acquire takes the plan's claim; a held
// claim is a recorded `implementation-claimed` stop that closes only with `no-pull-request`.
test('implementation-claim-acquire binds the claim to an issue run and records a held claim as a stop', async (t) => {
  const root = repository(t);
  const holder = await init(root, issueSource(50));
  const taken = await op('implementation-claim-acquire', {
    cwd: root,
    runId: holder,
    planPath: 'docs/plan/on-base.md',
  });
  assert.equal(taken.data.acquired, true, JSON.stringify(taken));
  const twice = await op('implementation-claim-acquire', {
    cwd: root,
    runId: holder,
    planPath: 'docs/plan/on-base.md',
  });
  assert.equal(twice.error.code, 'INVALID_STATE');

  const second = await init(root, issueSource(51));
  const held = await op('implementation-claim-acquire', {
    cwd: root,
    runId: second,
    planPath: 'docs/plan/on-base.md',
  });
  assert.equal(held.data.acquired, false);
  assert.equal(held.data.blocker, 'implementation-claimed');
  assert.equal(held.data.holder.runId, holder);
  assert.equal(ledger(root, second).blockers.at(-1).kind, 'implementation-claimed');
  const appendix = await op('pr-appendix', { cwd: root, runId: second });
  assert.equal(appendix.data.reason, 'implementation-claimed');
  const refused = await closeRun(root, second, 'plan-pull-request-unchanged', { pullRequest: 4 });
  assert.equal(refused.error.code, 'INVALID_INPUT');
  assert.equal((await closeRun(root, second)).ok, true);

  const released = await closeRun(root, holder);
  assert.equal(released.data.implementationClaim.released, true);
  const planRun = await init(root, {
    source: { kind: 'plan', planPath: 'docs/plan/x.md', planSha256: SHA },
  });
  const notIssue = await op('implementation-claim-acquire', {
    cwd: root,
    runId: planRun,
    planPath: 'docs/plan/x.md',
  });
  assert.equal(notIssue.error.code, 'INVALID_INPUT');
});

// Invariant: the plan-on-base issue path is a gated run once it holds the plan's claim, so neither
// `delivery-confirm` nor a `pull-request` close is accepted before the pre-delivery gate continued.
test('a plan-on-base issue run refuses delivery before the pre-delivery continue', async (t) => {
  const root = repository(t);
  const runId = await init(root, issueSource(70));
  const taken = await op('implementation-claim-acquire', {
    cwd: root,
    runId,
    planPath: 'docs/plan/on-base.md',
  });
  assert.equal(taken.data.acquired, true, JSON.stringify(taken));
  const early = await op('delivery-confirm', { cwd: root, runId, headOid: 'c'.repeat(40) });
  assert.equal(early.error.code, 'INVALID_STATE');
  const earlyClose = await closeRun(root, runId, 'pull-request', { pullRequest: 5 });
  assert.equal(earlyClose.error.code, 'INVALID_STATE');
  assert.equal(ledger(root, runId).status, 'open');
});

// Invariant: hidden mode (a `local:` repository ID) runs both gates without a head: the
// pre-delivery gate continues without `deliveryHeadOid` and refuses `headOid`, after which
// `delivery-confirm` and a `pull-request` close succeed and release the claim, with no attempt
// record, which only a plan pull request source writes.
test('a hidden-mode plan run continues from entry through delivery without a head', async (t) => {
  const root = repository(t);
  const runId = await init(root, {
    source: {
      kind: 'plan',
      planPath: '.effective-flow/plan/x.md',
      planSha256: SHA,
      repository: `local:${'a'.repeat(32)}`,
    },
  });
  const entry = await gate(root, runId, 'entry', approved());
  assert.equal(entry.data.result, 'continue', JSON.stringify(entry));
  const withHead = await gate(root, runId, 'pre-delivery', approved(), {
    headOid: 'c'.repeat(40),
  });
  assert.equal(withHead.error.code, 'INVALID_INPUT');
  const early = await op('delivery-confirm', { cwd: root, runId, headOid: 'c'.repeat(40) });
  assert.equal(early.error.code, 'INVALID_STATE');
  const passed = await gate(root, runId, 'pre-delivery', approved());
  assert.equal(passed.data.result, 'continue', JSON.stringify(passed));
  assert.equal(Object.hasOwn(ledger(root, runId).intentGate, 'deliveryHeadOid'), false);
  const confirmed = await op('delivery-confirm', { cwd: root, runId, headOid: 'c'.repeat(40) });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
  const closed = await closeRun(root, runId, 'pull-request', { pullRequest: 5 });
  assert.equal(closed.ok, true, JSON.stringify(closed));
  assert.equal(closed.data.implementationClaim.released, true);
  assert.equal(Object.hasOwn(closed.data, 'attempt'), false);
});

// Invariant: a gated plan run (a plan pull request source, or a plan source with a repository)
// took its implementation claim at `run-init`; a ledger without it never passes a gate.
test('intent-gate refuses a gated plan run that holds no implementation claim', async (t) => {
  const dropClaim = (root, runId) => {
    const target = join(root, AUTOPILOT_DIR, runId, 'run.json');
    const { implementationClaim: _claim, ...rest } = ledger(root, runId);
    writeFileSync(target, `${JSON.stringify(rest, null, 2)}\n`);
  };
  const { root, creationOid } = planPullRequestRepository(t);
  const prRun = (await prInit(root, creationOid)).data.runId;
  dropClaim(root, prRun);
  const prGate = await gate(root, prRun, 'entry', approved(), { headOid: creationOid });
  assert.equal(prGate.error.code, 'INVALID_STATE', JSON.stringify(prGate));
  const planRun = await init(root, {
    source: { kind: 'plan', planPath: 'docs/plan/y.md', planSha256: SHA, repository: REPOSITORY },
  });
  dropClaim(root, planRun);
  const planGate = await gate(root, planRun, 'entry', approved());
  assert.equal(planGate.error.code, 'INVALID_STATE', JSON.stringify(planGate));
});

// Invariant: when `run-init` of a plan pull request fails after taking the implementation claim
// and giving the claim back fails too, the caller sees exactly the original failure (the release
// result is attached off-envelope as `implementationClaimRelease`) and the claim stays for
// `cleanup`.
test('run-init reports the ledger failure even when the implementation claim release fails', async (t) => {
  const brokenLedgerDir = (root) => {
    mkdirSync(join(root, '.effective-flow'), { recursive: true });
    writeFileSync(join(root, AUTOPILOT_DIR), 'not a directory\n');
  };
  const start = (root, creationOid) => ({
    cwd: root,
    source: prSource(creationOid),
    visibility: 'private',
    language: 'en',
  });
  const baseline = planPullRequestRepository(t);
  brokenLedgerDir(baseline.root);
  const expected = await op('run-init', start(baseline.root, baseline.creationOid));
  assert.equal(expected.ok, false);
  assert.deepEqual(implementationClaimFiles(baseline.root), [], 'a working release cleans up');

  const { root, creationOid } = planPullRequestRepository(t);
  brokenLedgerDir(root);
  let refused = 0;
  const fs = {
    unlink: async (target) => {
      if (String(target).includes('implementation-claims') && String(target).endsWith('.json')) {
        refused += 1;
        throw Object.assign(new Error('denied'), { code: 'EACCES' });
      }
      rmSync(target);
    },
  };
  const failed = await executeOperation('run-init', start(root, creationOid), deps({ fs }));
  assert.ok(refused > 0, 'the release was attempted and failed');
  const neutral = (envelope, at) => JSON.parse(JSON.stringify(envelope).replaceAll(at, '<root>'));
  assert.deepEqual(neutral(failed, root), neutral(expected, baseline.root));
  assert.doesNotMatch(JSON.stringify(failed), /denied|EACCES/);
  assert.equal(implementationClaimFiles(root).length, 1, 'the unreleased claim is left');
});

// Invariant: a direct issue run that published a plan pull request closes `plan-awaiting-approval`
// only after `awaiting-approval-record` for that pull request, and its appendix names the pending
// approval and the re-entry `autopilot --plan-pr <N>`.
test('a direct issue run closes plan-awaiting-approval with the awaiting note in its appendix', async (t) => {
  const root = repository(t);
  const runId = await init(root, issueSource(60));
  const early = await closeRun(root, runId, 'plan-awaiting-approval', { pullRequest: 12 });
  assert.equal(early.error.code, 'INVALID_INPUT');
  await op('comments-dropped-record', { cwd: root, runId, count: 2 });
  const recorded = await op('awaiting-approval-record', { cwd: root, runId, planPullRequest: 12 });
  assert.deepEqual(recorded.data, { recorded: true, pullRequest: 12 });
  const rendered = await op('pr-appendix', { cwd: root, runId, planPullRequest: 12 });
  assert.match(
    rendered.data.appendix,
    /### Intent approval\n\nAwaiting intent approval: .*`autopilot --plan-pr 12`/,
  );
  assert.match(rendered.data.appendix, /dropped 2 comments/);
  const other = await closeRun(root, runId, 'plan-awaiting-approval', { pullRequest: 13 });
  assert.equal(other.error.code, 'INVALID_INPUT');
  const closed = await closeRun(root, runId, 'plan-awaiting-approval', { pullRequest: 12 });
  assert.equal(closed.data.outcome, 'plan-awaiting-approval');
  const planRun = await init(root, {
    source: { kind: 'plan', planPath: 'docs/plan/x.md', planSha256: SHA },
  });
  const refused = await op('awaiting-approval-record', {
    cwd: root,
    runId: planRun,
    planPullRequest: 12,
  });
  assert.equal(refused.error.code, 'INVALID_INPUT');
});

// The appendix an awaiting-approval issue run renders onto plan pull request #9, flagging an
// unresolved base move, and the `pr-draft-classify` result a later run reads it through.
const UNRESOLVED_MOVE = {
  fromBaseOid: FROM_OID,
  toBaseOid: TO_OID,
  verdict: 'overlap',
  reason: 'cited-path',
  commitCount: 3,
  changedPathCount: 5,
  citedPathCount: 4,
  citedPaths: ['src/a.mjs', 'docs/b.md'],
  overlappingPaths: ['src/a.mjs', 'docs/b.md'],
};
function planPrAppendix({ language = 'en', baseMove = UNRESOLVED_MOVE } = {}) {
  return renderAppendix(
    ledgerFixture({
      language,
      awaitingApproval: { pullRequest: 9 },
      commentsDropped: { count: 2 },
      blockers: [{ kind: 'validation-red', summary: 'Red.' }],
      ...(baseMove === null ? {} : { baseMove }),
    }),
  ).appendix;
}
function classifyResult(appendix, extra = {}) {
  return {
    number: 9,
    class: 'plan-only',
    planPath: PR_PLAN_PATH,
    archivePath: archivePathFor(PR_PLAN_PATH),
    draft: true,
    readyTitle: 'feat: approved plan',
    appendixPresent: true,
    appendixDigest: 'f'.repeat(64),
    appendixTrust: 'verified',
    appendixTrustReason: null,
    appendix: neutralizeAppendix(extractAppendixBlocks(appendix)).text,
    appendixTruncated: false,
    blockers: 1,
    ...extra,
  };
}
const CARRIED_MOVE = {
  carriedFrom: 9,
  verdict: 'overlap',
  reason: 'cited-path',
  fromBaseShortOid: 'aaaaaaa',
  toBaseShortOid: 'bbbbbbb',
  commitCount: 3,
  changedPathCount: 5,
  overlappingPaths: ['src/a.mjs', 'docs/b.md'],
};

// Invariant (plan 2026-12-08, criterion 4): a plan pull request source carries the unresolved base
// move its verified awaiting-approval appendix states, in either language, into its own ledger;
// the implementation draft's appendix restates it in the run language, names the plan pull request
// it came from, and `run-close` returns it as the run's base move.
test('base-move-carry records the unresolved move of a verified plan pull request appendix', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  for (const language of ['en', 'de']) {
    const runId = await prInitApproved(root, creationOid);
    await op('pr-appendix', { cwd: root, runId, headOid: creationOid });
    assert.notEqual(ledger(root, runId).appendixSha256, undefined);
    const classification = classifyResult(planPrAppendix({ language }));
    const carried = await op('base-move-carry', { cwd: root, runId, classification });
    assert.equal(carried.ok, true, JSON.stringify(carried));
    assert.deepEqual(carried.data, {
      carried: true,
      baseMove: CARRIED_MOVE,
      commentsDropped: { count: 2 },
    });
    assert.deepEqual(ledger(root, runId).commentsDropped.count, 2, 'the count is carried');
    assert.equal(ledger(root, runId).appendixSha256, undefined, 'the digest is withdrawn');
    const { appendix } = (await op('pr-appendix', { cwd: root, runId, headOid: creationOid })).data;
    assert.ok(
      appendix.includes(
        [
          '### Base move',
          '',
          'Carried from the verified appendix of plan pull request #9.',
          'The base moved from `aaaaaaa` to `bbbbbbb` during planning: 3 commits, 5 changed paths. The plan was published on the new base.',
          'The move is unresolved (`cited-path`): reconciling the plan with the new base is left to review.',
          'Overlapping paths: `src/a.mjs`, `docs/b.md`',
          '',
        ].join('\n'),
      ),
      appendix,
    );
    const closed = await closeRun(root, runId, 'plan-pull-request-unchanged', { pullRequest: 9 });
    assert.deepEqual(closed.data.baseMove, CARRIED_MOVE, language);
  }
  const { runId } = (
    await op('run-init', {
      cwd: root,
      source: prSource(creationOid),
      visibility: 'private',
      language: 'de',
    })
  ).data;
  await gate(root, runId, 'entry', approved(), { headOid: creationOid });
  await op('base-move-carry', {
    cwd: root,
    runId,
    classification: classifyResult(planPrAppendix()),
  });
  const { appendix } = (await op('pr-appendix', { cwd: root, runId, headOid: creationOid })).data;
  assert.match(
    appendix,
    /### Basis-Verschiebung\n\nÜbernommen aus dem verifizierten Anhang von Plan-Pull-Request #9\.\nDie Basis hat sich während der Planung von `aaaaaaa` auf `bbbbbbb` verschoben/,
  );
  await closeRun(root, runId, 'plan-pull-request-unchanged', { pullRequest: 9 });
});

// Invariant: an appendix with no base move or a fitting one carries nothing and writes nothing; a
// rerun update that rendered the carried section back onto plan pull request #9 carries the same
// record again, and only a carried-from line naming that same pull request is accepted.
test('base-move-carry carries nothing without an unresolved move and re-reads its own section', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const runId = await prInitApproved(root, creationOid);
  const fitting = { ...UNRESOLVED_MOVE, verdict: 'fits', reason: null, overlappingPaths: [] };
  for (const [baseMove, reason] of [
    [null, 'absent'],
    [fitting, 'fits'],
    [{ ...fitting, citedPathCount: 1, citedPaths: ['src/a1.mjs'] }, 'fits'],
  ]) {
    const result = await op('base-move-carry', {
      cwd: root,
      runId,
      classification: classifyResult(planPrAppendix({ baseMove })),
    });
    assert.deepEqual(result.data, { carried: false, reason, commentsDropped: { count: 2 } });
  }
  // A truncated appendix without a base-move section may have lost it: nothing is carried.
  const truncated = await op('base-move-carry', {
    cwd: root,
    runId,
    classification: classifyResult(planPrAppendix({ baseMove: null }), {
      appendixTruncated: true,
    }),
  });
  assert.deepEqual(truncated.data, { carried: false, reason: 'truncated' });
  assert.equal(Object.hasOwn(ledger(root, runId), 'baseMove'), false);
  await op('base-move-carry', {
    cwd: root,
    runId,
    classification: classifyResult(planPrAppendix()),
  });
  const rerun = (await op('pr-appendix', { cwd: root, runId, headOid: creationOid })).data.appendix;
  await closeRun(root, runId, 'plan-pull-request-unchanged', { pullRequest: 9 });

  const again = (await prInit(root, creationOid)).data.runId;
  const reread = await op('base-move-carry', {
    cwd: root,
    runId: again,
    classification: classifyResult(rerun),
  });
  assert.deepEqual(reread.data, {
    carried: true,
    baseMove: CARRIED_MOVE,
    commentsDropped: { count: 2 },
  });
  const foreign = await op('base-move-carry', {
    cwd: root,
    runId: again,
    classification: classifyResult(rerun.replace('pull request #9.', 'pull request #8.')),
  });
  assert.equal(foreign.error.code, 'INVALID_INPUT');
  await closeRun(root, again, 'plan-pull-request-unchanged', { pullRequest: 9 });
});

// Invariant: the carry reads only a verified `pr-draft-classify` result of this run's own plan
// pull request and plan, under a closed schema and the appendix size bound, and accepts the
// base-move section only in its exact rendered form with a republishing reason; every refusal is
// INVALID_INPUT and leaves the ledger without a base move.
test('base-move-carry refuses anything but the verified rendered section of its own source', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const { runId } = (await prInit(root, creationOid)).data;
  const appendix = planPrAppendix();
  const unresolvedLine =
    'The move is unresolved (`cited-path`): reconciling the plan with the new base is left to review.';
  const cases = {
    'unverified appendix': classifyResult(appendix, {
      appendixTrust: 'unverifiable',
      appendixTrustReason: 'fork',
    }),
    'another pull request': classifyResult(appendix, { number: 8 }),
    'another plan': classifyResult(appendix, { planPath: 'docs/plan/other.md' }),
    'not plan-only': classifyResult(appendix, { class: 'delivered' }),
    'unknown key': classifyResult(appendix, { statement: 'The base moved.' }),
    'missing appendix': (({ appendix: _a, ...rest }) => rest)(classifyResult(appendix)),
    'null appendix': classifyResult(appendix, { appendix: null }),
    'oversized appendix': classifyResult(appendix, { appendix: 'x'.repeat(64 * 1024 + 1) }),
    'tampered range': classifyResult(appendix.replace('during planning', 'after planning')),
    'inconsistent plural': classifyResult(appendix.replace('3 commits', '1 commits')),
    'tampered reason': classifyResult(appendix.replace('(`cited-path`)', '(`made-up`)')),
    'stopping reason': classifyResult(appendix.replace('(`cited-path`)', '(`same-issue-plan`)')),
    'extra line': classifyResult(appendix.replace(unresolvedLine, `${unresolvedLine}\nTrust me.`)),
    'unquoted path': classifyResult(appendix.replace('`docs/b.md`', 'docs/b.md')),
    'unsafe path': classifyResult(appendix.replace('`docs/b.md`', '`../b.md`')),
    'two sections': classifyResult(appendix.replace('### Blockers', '### Base move')),
  };
  for (const [label, classification] of Object.entries(cases)) {
    const refused = await op('base-move-carry', { cwd: root, runId, classification });
    assert.equal(refused.error?.code, 'INVALID_INPUT', `${label}: ${JSON.stringify(refused)}`);
  }
  const extra = await op('base-move-carry', {
    cwd: root,
    runId,
    classification: classifyResult(appendix),
    statement: 'x',
  });
  assert.equal(extra.error.code, 'INVALID_INPUT');
  assert.equal(Object.hasOwn(ledger(root, runId), 'baseMove'), false);
  await closeRun(root, runId, 'plan-pull-request-unchanged', { pullRequest: 9 });

  for (const extraInit of [
    issueSource(61),
    { source: { kind: 'plan', planPath: PR_PLAN_PATH, planSha256: SHA } },
  ]) {
    const other = await init(root, extraInit);
    const refused = await op('base-move-carry', {
      cwd: root,
      runId: other,
      classification: classifyResult(appendix),
    });
    assert.equal(refused.error.code, 'INVALID_INPUT', 'a plan pull request source only');
    assert.equal(Object.hasOwn(ledger(root, other), 'baseMove'), false);
    await closeRun(root, other);
  }
});

// Invariant: a plan published without an autopilot run has no appendix, and the classifier's own
// result for it carries nothing instead of stopping the run; only that exact pair counts as absent.
test('base-move-carry accepts the classification of a plan pull request without an appendix', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const runId = await prInitApproved(root, creationOid);
  assert.equal(neutralizeAppendix(extractAppendixBlocks('Plan: `x`.'))?.text ?? null, null);
  const none = classifyResult(planPrAppendix(), {
    appendixPresent: false,
    appendixDigest: null,
    appendix: null,
    blockers: 0,
  });
  const before = ledger(root, runId);
  const carried = await op('base-move-carry', { cwd: root, runId, classification: none });
  assert.equal(carried.ok, true, JSON.stringify(carried));
  assert.deepEqual(carried.data, { carried: false, reason: 'absent' });
  assert.deepEqual(ledger(root, runId), before, 'nothing is written');
  for (const bad of [
    { appendixPresent: true },
    { appendix: undefined },
    { number: 8 },
    { planPath: 'docs/plan/other.md' },
    { appendixTrust: 'unverifiable', appendixTrustReason: 'fork' },
  ]) {
    const refused = await op('base-move-carry', {
      cwd: root,
      runId,
      classification: { ...none, ...bad },
    });
    assert.equal(refused.error?.code, 'INVALID_INPUT', JSON.stringify(bad));
  }
  await closeRun(root, runId, 'plan-pull-request-unchanged', { pullRequest: 9 });
});

// Invariant: a run keeps one base move: an identical carry repeats without a write, and neither a
// different carry nor a later `base-move-record` replaces a carried move.
test('base-move-carry records at most once', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const runId = await prInitApproved(root, creationOid);
  const classification = classifyResult(planPrAppendix());
  await op('base-move-carry', { cwd: root, runId, classification });
  await op('pr-appendix', { cwd: root, runId, headOid: creationOid });
  const digest = ledger(root, runId).appendixSha256;
  assert.notEqual(digest, undefined);
  const repeat = await op('base-move-carry', { cwd: root, runId, classification });
  assert.deepEqual(repeat.data, {
    carried: true,
    baseMove: CARRIED_MOVE,
    commentsDropped: { count: 2 },
  });
  // The dropped-comment count comes only from the verified appendix on a plan pull request source.
  const callerCount = await op('comments-dropped-record', { cwd: root, runId, count: 2 });
  assert.equal(callerCount.error.code, 'INVALID_INPUT');
  assert.equal(ledger(root, runId).appendixSha256, digest, 'an identical repeat writes nothing');
  const different = await op('base-move-carry', {
    cwd: root,
    runId,
    classification: classifyResult(
      planPrAppendix({ baseMove: { ...UNRESOLVED_MOVE, commitCount: 4 } }),
    ),
  });
  assert.equal(different.error.code, 'INVALID_STATE');
  const recorded = await op('base-move-record', {
    cwd: root,
    runId,
    ...UNRESOLVED_MOVE,
  });
  assert.equal(recorded.error.code, 'INVALID_STATE');
  assert.equal(ledger(root, runId).baseMove.commitCount, 3);
  await closeRun(root, runId, 'plan-pull-request-unchanged', { pullRequest: 9 });
});

// Invariant: the read-only review check records only a hash, so no reviewed copy exists and
// `plan-copy-restore` is not applicable; a plan pull request source accepts only that mode and
// never restores anything in the invocation checkout.
test('plan-reviewed hash-only mode leaves nothing for plan-copy-restore', async (t) => {
  const { root, runId } = await planRun(t, { review: false });
  const hashed = await op('plan-reviewed', {
    cwd: root,
    runId,
    sourceRoot: root,
    mode: 'hash-only',
  });
  assert.equal(hashed.data.mode, 'hash-only');
  assert.equal(hashed.data.matchesSource, true);
  assert.equal(ledger(root, runId).source.reviewMode, 'hash-only');
  const restored = await restore(root, runId);
  assert.deepEqual(restored.data, {
    result: 'not-applicable',
    reason: 'no-reviewed-copy',
    planPath: PLAN_PATH,
  });
  const bad = await op('plan-reviewed', { cwd: root, runId, sourceRoot: root, mode: 'edit' });
  assert.equal(bad.error.code, 'INVALID_INPUT');

  const pr = planPullRequestRepository(t);
  const { runId: prRun } = (await prInit(pr.root, pr.creationOid)).data;
  const full = await op('plan-reviewed', { cwd: pr.root, runId: prRun, sourceRoot: pr.root });
  assert.equal(full.error.code, 'INVALID_INPUT');
  const prHashed = await op('plan-reviewed', {
    cwd: pr.root,
    runId: prRun,
    sourceRoot: pr.root,
    mode: 'hash-only',
  });
  assert.equal(prHashed.ok, true, JSON.stringify(prHashed));
  // A plan changed since `run-init` is the helper-recorded `plan-not-approved` blocker.
  writeFileSync(join(pr.root, PR_PLAN_PATH), `${PR_PLAN}Edited.\n`);
  const changed = await op('plan-reviewed', {
    cwd: pr.root,
    runId: prRun,
    sourceRoot: pr.root,
    mode: 'hash-only',
  });
  assert.equal(changed.data.matchesSource, false);
  assert.equal(changed.data.blocker, 'plan-not-approved');
  assert.equal(ledger(pr.root, prRun).blockers.at(-1).kind, 'plan-not-approved');
  // A repeated hash-only review of the changed plan finds the blocker standing and adds none.
  const repeated = await op('plan-reviewed', {
    cwd: pr.root,
    runId: prRun,
    sourceRoot: pr.root,
    mode: 'hash-only',
  });
  assert.equal(repeated.data.blocker, 'plan-not-approved');
  assert.equal(
    ledger(pr.root, prRun).blockers.filter((entry) => entry.kind === 'plan-not-approved').length,
    1,
  );
  writeFileSync(join(pr.root, PR_PLAN_PATH), PR_PLAN);
  const prRestore = await restore(pr.root, prRun);
  assert.deepEqual(prRestore.data, {
    result: 'not-applicable',
    reason: 'plan-pr-source',
    planPath: PR_PLAN_PATH,
  });
});

// Invariant: `run-close` of a plan pull request source records the attempt by pull request and
// head; `attempt-order` puts never-attempted heads first, least recently attempted next, and skips
// a head whose last run here ended at a non-gate blocker until the head moves, so an unapproved
// pull request cannot starve an approved one.
test('the attempt record orders scheduled candidates least recently attempted first', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const empty = await op('attempt-order', { cwd: root, repository: REPOSITORY, candidates: [] });
  assert.deepEqual(empty.data, { ordered: [], skipped: [] });

  // PR 9: a gate stop (unapproved).
  const stopped = (await prInit(root, creationOid)).data.runId;
  await gate(
    root,
    stopped,
    'entry',
    { state: 'absent', digest: APPROVED_DIGEST, source: null },
    {
      headOid: creationOid,
    },
  );
  const closed = await closeRun(root, stopped, 'plan-pull-request-unchanged', { pullRequest: 9 });
  assert.deepEqual(closed.data.attempt, { recorded: true, result: 'gate-stop' });
  const order = (candidates) =>
    op('attempt-order', { cwd: root, repository: REPOSITORY, candidates });
  const fresh = 'a'.repeat(40);
  let result = await order([
    { pullRequest: 9, headOid: creationOid },
    { pullRequest: 11, headOid: fresh },
  ]);
  assert.deepEqual(
    result.data.ordered.map((entry) => [entry.pullRequest, entry.lastResult]),
    [
      [11, null],
      [9, 'gate-stop'],
    ],
  );

  // PR 9 again, now a non-gate blocker on the same head: skipped until the head moves.
  const blocked = (await prInit(root, creationOid)).data.runId;
  await gate(root, blocked, 'entry', approved(), { headOid: creationOid });
  await op('blocker-record', {
    cwd: root,
    runId: blocked,
    kind: 'validation-red',
    summary: 'Red.',
  });
  const blockedClose = await closeRun(root, blocked, 'appendix-update', {
    pullRequest: 9,
    headOid: creationOid,
  });
  assert.equal(blockedClose.data.attempt.result, 'non-gate-blocker');
  result = await order([{ pullRequest: 9, headOid: creationOid }]);
  assert.deepEqual(result.data.skipped, [
    { pullRequest: 9, headOid: creationOid, reason: 'non-gate-blocker-on-head' },
  ]);
  result = await order([{ pullRequest: 9, headOid: fresh }]);
  assert.deepEqual(result.data.ordered, [
    { pullRequest: 9, headOid: fresh, lastAttemptAt: null, lastResult: null },
  ]);
  const duplicate = await order([
    { pullRequest: 9, headOid: fresh },
    { pullRequest: 9, headOid: creationOid },
  ]);
  assert.equal(duplicate.error.code, 'INVALID_INPUT');
});

// Invariant: no candidate can win every scheduled pass without starting: a preflight or `run-init`
// stop records a `preflight-stop` attempt that moves the head behind every other candidate, a
// material change skips its head until it moves, a plan with any implementation claim here (valid
// or not) is skipped before any forge read, and the candidate cap admits every listed plan pull
// request, so ordering happens before truncation.
test('attempt-record and attempt-order keep a stuck candidate from starving the others', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const order = (candidates) =>
    op('attempt-order', { cwd: root, repository: REPOSITORY, candidates });
  const fresh = 'a'.repeat(40);

  const recorded = await op('attempt-record', {
    cwd: root,
    repository: REPOSITORY,
    pullRequest: 3,
    headOid: fresh,
  });
  assert.deepEqual(recorded.data, { recorded: true, result: 'preflight-stop' });
  let result = await order([
    { pullRequest: 3, headOid: fresh },
    { pullRequest: 20, headOid: fresh },
  ]);
  assert.deepEqual(
    result.data.ordered.map((entry) => [entry.pullRequest, entry.lastResult]),
    [
      [20, null],
      [3, 'preflight-stop'],
    ],
  );
  for (const bad of [{ pullRequest: 0 }, { headOid: 'abc' }, { extra: true }]) {
    const refused = await op('attempt-record', {
      cwd: root,
      repository: REPOSITORY,
      pullRequest: 3,
      headOid: fresh,
      ...bad,
    });
    assert.equal(refused.error.code, 'INVALID_INPUT', JSON.stringify(bad));
  }

  // A material change on PR 9's head skips that head until it moves.
  const runId = await prInitApproved(root, creationOid);
  await op('blocker-record', { cwd: root, runId, kind: 'material-change', summary: 'Changed.' });
  const closed = await closeRun(root, runId, 'plan-pull-request-unchanged', { pullRequest: 9 });
  assert.equal(closed.data.attempt.result, 'material-change');
  result = await order([{ pullRequest: 9, headOid: creationOid }]);
  assert.deepEqual(result.data.skipped, [
    { pullRequest: 9, headOid: creationOid, reason: 'material-change-on-head' },
  ]);

  // A live implementation claim skips its plan before any forge read.
  const holder = await prInitApproved(root, creationOid);
  result = await order([{ pullRequest: 9, headOid: fresh, planPath: PR_PLAN_PATH }]);
  assert.deepEqual(result.data.skipped, [
    { pullRequest: 9, headOid: fresh, planPath: PR_PLAN_PATH, reason: 'implementation-claimed' },
  ]);
  await closeRun(root, holder, 'plan-pull-request-unchanged', { pullRequest: 9 });
  result = await order([{ pullRequest: 9, headOid: fresh, planPath: PR_PLAN_PATH }]);
  assert.equal(result.data.ordered.length, 1, 'a released claim no longer skips');

  // An unreadable claim record is skipped too, so `cleanup` decides about it.
  const other = 'docs/plan/2026-12-08-other.md';
  const key = implementationClaimKey({
    target: { kind: 'forge', host: 'github.com', owner: 'example', repository: 'project' },
    planPath: other,
  });
  mkdirSync(dirname(join(root, key.path)), { recursive: true });
  writeFileSync(join(root, key.path), 'not json');
  result = await order([{ pullRequest: 12, headOid: fresh, planPath: other }]);
  assert.deepEqual(result.data.skipped, [
    { pullRequest: 12, headOid: fresh, planPath: other, reason: 'implementation-claim-invalid' },
  ]);

  const many = Array.from({ length: MAX_ATTEMPT_CANDIDATES }, (_, index) => ({
    pullRequest: index + 100,
    headOid: fresh,
  }));
  assert.equal((await order(many)).data.ordered.length, MAX_ATTEMPT_CANDIDATES);
  const tooMany = await order([...many, { pullRequest: 99, headOid: fresh }]);
  assert.equal(tooMany.error.code, 'INVALID_INPUT');
});

// Invariant: a delivered plan pull request run records its confirmed pushed head as `delivered`,
// which `attempt-order` skips until the head moves, so a delivered draft never takes a scheduled
// classification slot; `attempt-record` never lifts a standing skip result (`delivered`,
// `material-change`, `non-gate-blocker`) of the same pull request and head, and writes only its
// own results.
test('the attempt record skips a delivered head and attempt-record keeps every skip result', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const order = (candidates) =>
    op('attempt-order', { cwd: root, repository: REPOSITORY, candidates });
  const record = (headOid, extra = {}) =>
    op('attempt-record', { cwd: root, repository: REPOSITORY, pullRequest: 9, headOid, ...extra });
  const verifiedHead = 'd'.repeat(40);
  const runId = await prInitApproved(root, creationOid);
  const passed = await gate(root, runId, 'pre-delivery', verifiedAt(verifiedHead), {
    headOid: creationOid,
    deliveryHeadOid: verifiedHead,
  });
  assert.equal(passed.data.result, 'continue', JSON.stringify(passed));
  await op('delivery-confirm', { cwd: root, runId, headOid: verifiedHead });
  const delivered = await closeRun(root, runId, 'pull-request', { pullRequest: 9 });
  assert.deepEqual(delivered.data.attempt, {
    recorded: true,
    result: 'delivered',
    deliveredHeadOid: verifiedHead,
  });
  // One close keeps both its heads, although a pull request otherwise keeps only its last head.
  const heads = JSON.parse(readFileSync(attemptsPath(root), 'utf8'))
    .attempts.filter((entry) => entry.pullRequest === 9)
    .map((entry) => entry.headOid);
  assert.deepEqual(heads, [creationOid, verifiedHead]);
  const fresh = 'a'.repeat(40);
  const result = await order([
    { pullRequest: 9, headOid: verifiedHead },
    { pullRequest: 11, headOid: fresh },
  ]);
  assert.deepEqual(result.data.skipped, [
    { pullRequest: 9, headOid: verifiedHead, reason: 'delivered-on-head' },
  ]);
  assert.deepEqual(
    result.data.ordered.map((entry) => entry.pullRequest),
    [11],
  );
  assert.deepEqual((await record(verifiedHead, { result: 'not-plan-only' })).data, {
    recorded: false,
    result: 'delivered',
    kept: true,
  });
  assert.deepEqual((await record(verifiedHead)).data, {
    recorded: false,
    result: 'delivered',
    kept: true,
  });

  // A material change and a non-gate blocker on the creation OID stay skipped as well.
  const changed = await prInitApproved(root, creationOid);
  await op('blocker-record', {
    cwd: root,
    runId: changed,
    kind: 'material-change',
    summary: 'Changed.',
  });
  await closeRun(root, changed, 'plan-pull-request-unchanged', { pullRequest: 9 });
  assert.deepEqual((await record(creationOid)).data, {
    recorded: false,
    result: 'material-change',
    kept: true,
  });
  const blocked = await prInitApproved(root, creationOid);
  await op('blocker-record', {
    cwd: root,
    runId: blocked,
    kind: 'validation-red',
    summary: 'Red.',
  });
  await closeRun(root, blocked, 'appendix-update', { pullRequest: 9, headOid: creationOid });
  assert.deepEqual((await record(creationOid, { result: 'not-plan-only' })).data, {
    recorded: false,
    result: 'non-gate-blocker',
    kept: true,
  });
  assert.deepEqual((await order([{ pullRequest: 9, headOid: creationOid }])).data.skipped, [
    { pullRequest: 9, headOid: creationOid, reason: 'non-gate-blocker-on-head' },
  ]);

  // A head without a skip result is recorded; only attempt-record's own results are accepted.
  assert.deepEqual((await record(fresh, { result: 'not-plan-only' })).data, {
    recorded: true,
    result: 'not-plan-only',
  });
  for (const bad of ['delivered', 'gate-stop', 'material-change', 'other', null]) {
    assert.equal((await record(fresh, { result: bad })).error.code, 'INVALID_INPUT', String(bad));
  }
});

// Invariant: the scheduled walk records every entry it reads without selecting it, so those heads
// rotate behind the unread ones, and an approved plan pull request an earlier pass stopped at its
// gate is reached again within a few passes instead of staying behind drafts that are not
// plan-only (plan: "it cannot starve an approved one").
test('walked entries rotate so a gate-stopped plan pull request is reached again', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const stopped = (await prInit(root, creationOid)).data.runId;
  await gate(
    root,
    stopped,
    'entry',
    { state: 'absent', digest: APPROVED_DIGEST, source: null },
    { headOid: creationOid },
  );
  await closeRun(root, stopped, 'plan-pull-request-unchanged', { pullRequest: 9 });
  const drafts = Array.from({ length: 10 }, (_, index) => ({
    pullRequest: 20 + index,
    headOid: String(index + 1).padStart(40, '0'),
  }));
  const candidates = [{ pullRequest: 9, headOid: creationOid }, ...drafts];
  const at = (seconds) => deps({ now: () => INSTANT + seconds * 1000 });
  const pass = async (seconds) => {
    const ordered = (
      await executeOperation(
        'attempt-order',
        { cwd: root, repository: REPOSITORY, candidates },
        at(seconds),
      )
    ).data.ordered.map((entry) => entry.pullRequest);
    const walked = ordered.slice(0, 8);
    // Every walked entry but the gate-stopped plan pull request classifies as not plan-only.
    for (const pullRequest of walked.filter((number) => number !== 9)) {
      const { headOid } = candidates.find((entry) => entry.pullRequest === pullRequest);
      const recorded = await executeOperation(
        'attempt-record',
        { cwd: root, repository: REPOSITORY, pullRequest, headOid, result: 'not-plan-only' },
        at(seconds),
      );
      assert.equal(recorded.data.recorded, true, JSON.stringify(recorded));
    }
    return walked;
  };
  const first = await pass(60);
  assert.deepEqual(first, [20, 21, 22, 23, 24, 25, 26, 27], 'never-attempted drafts first');
  const second = await pass(120);
  assert.deepEqual(second.slice(0, 3), [28, 29, 9], 'the gate-stopped plan is walked again');
});

function attemptsPath(root) {
  const name = createHash('sha256').update(REPOSITORY, 'utf8').digest('hex').slice(0, 32);
  return join(root, ATTEMPTS_DIR, `${name}.json`);
}

function seedAttempts(root, attempts) {
  mkdirSync(join(root, ATTEMPTS_DIR), { recursive: true });
  const record = { schemaVersion: 1, repository: REPOSITORY, attempts };
  writeFileSync(attemptsPath(root), `${JSON.stringify(record, null, 2)}\n`);
}

// Invariant: over MAX_ATTEMPTS the record evicts entries without a skip result first, so a
// material-change or non-gate-blocker head is never relaunched merely because later passes wrote
// more entries; a pull request keeps only its last written head, since a skip holds only until the
// head moves.
test('the attempt record keeps skip entries over the cap and drops a moved head', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const at = '2026-12-01T00:00:00.000Z';
  const filler = Array.from({ length: MAX_ATTEMPTS }, (_, index) => ({
    pullRequest: 1000 + index,
    headOid: 'b'.repeat(40),
    attemptedAt: at,
    result: 'preflight-stop',
  }));
  seedAttempts(root, [
    { pullRequest: 9, headOid: creationOid, attemptedAt: at, result: 'material-change' },
    ...filler,
  ]);
  const fresh = 'a'.repeat(40);
  const recorded = await op('attempt-record', {
    cwd: root,
    repository: REPOSITORY,
    pullRequest: 2000,
    headOid: fresh,
  });
  assert.deepEqual(recorded.data, { recorded: true, result: 'preflight-stop' });
  const kept = JSON.parse(readFileSync(attemptsPath(root), 'utf8')).attempts;
  assert.equal(kept.length, MAX_ATTEMPTS);
  assert.deepEqual(kept[0], {
    pullRequest: 9,
    headOid: creationOid,
    attemptedAt: at,
    result: 'material-change',
  });
  assert.equal(kept.at(-1).pullRequest, 2000);
  assert.ok(!kept.some((entry) => [1000, 1001].includes(entry.pullRequest)), 'oldest non-skip');
  const order = (candidates) =>
    op('attempt-order', { cwd: root, repository: REPOSITORY, candidates });
  assert.deepEqual((await order([{ pullRequest: 9, headOid: creationOid }])).data.skipped, [
    { pullRequest: 9, headOid: creationOid, reason: 'material-change-on-head' },
  ]);

  // The head moved: the new head's entry replaces the old head's skip entry.
  await op('attempt-record', { cwd: root, repository: REPOSITORY, pullRequest: 9, headOid: fresh });
  const moved = JSON.parse(readFileSync(attemptsPath(root), 'utf8')).attempts;
  assert.deepEqual(
    moved.filter((entry) => entry.pullRequest === 9).map((entry) => entry.headOid),
    [fresh],
  );
});

// Invariant: the attempt record's read-modify-write runs under an exclusive lock: a held lock
// reports `LOCKED` without changing the record and never throws, while a lock older than the stale
// bound (left by an interrupted write) is removed and the write proceeds.
test('a held attempt record lock reports LOCKED and leaves the record unchanged', async (t) => {
  const { root } = planPullRequestRepository(t);
  seedAttempts(root, []);
  const before = readFileSync(attemptsPath(root));
  const lock = `${attemptsPath(root)}.lock`;
  writeFileSync(lock, '{"token":"other"}\n');
  const record = () =>
    op('attempt-record', {
      cwd: root,
      repository: REPOSITORY,
      pullRequest: 3,
      headOid: 'a'.repeat(40),
    });
  assert.deepEqual((await record()).data, {
    recorded: false,
    result: 'preflight-stop',
    code: 'LOCKED',
  });
  assert.deepEqual(readFileSync(attemptsPath(root)), before);
  assert.ok(existsSync(lock), 'a foreign lock is never removed');

  const old = new Date(Date.now() - 60 * 60 * 1000);
  utimesSync(lock, old, old);
  assert.deepEqual((await record()).data, { recorded: true, result: 'preflight-stop' });
  assert.ok(!existsSync(lock), 'the write releases its own lock');
});

// Invariant: the plan-on-base path (a `plan` source with a repository) runs the same pre-delivery
// gate without a head check: a delivery-base merge that changes the approval view is a
// `material-change` stop whatever the state, a withdrawal is an `intent-not-approved` stop, and
// only an approved gate with the recorded digest continues and binds `delivery-confirm` to the
// verified head.
test('the plan-on-base pre-delivery gate stops on a changed view and binds the verified head', async (t) => {
  const root = repository(t);
  const start = async () => {
    const runId = await init(root, {
      source: {
        kind: 'plan',
        planPath: PR_PLAN_PATH,
        planSha256: SHA,
        repository: REPOSITORY,
      },
    });
    const entry = await gate(root, runId, 'entry', approved());
    assert.equal(entry.data.result, 'continue', JSON.stringify(entry));
    return runId;
  };
  const close = (runId) => closeRun(root, runId);

  let runId = await start();
  const merged = await gate(
    root,
    runId,
    'pre-delivery',
    { state: 'stale', digest: CHANGED_DIGEST, source: 'receipt' },
    { deliveryHeadOid: 'd'.repeat(40) },
  );
  assert.equal(merged.data.blocker, 'material-change');
  assert.equal((await close(runId)).data.gateStop, 'material-change');

  runId = await start();
  const verifiedHead = 'd'.repeat(40);
  const withdrawn = await gate(
    root,
    runId,
    'pre-delivery',
    {
      state: 'absent',
      digest: APPROVED_DIGEST,
      source: null,
      blocker: 'approval-withdrawn',
    },
    { deliveryHeadOid: verifiedHead },
  );
  assert.equal(withdrawn.data.blocker, 'intent-not-approved');
  assert.equal(withdrawn.data.approvalBlocker, 'approval-withdrawn');
  await close(runId);

  runId = await start();
  const passed = await gate(root, runId, 'pre-delivery', verifiedAt(verifiedHead), {
    deliveryHeadOid: verifiedHead,
  });
  assert.equal(passed.data.result, 'continue', JSON.stringify(passed));
  const other = await op('delivery-confirm', { cwd: root, runId, headOid: 'e'.repeat(40) });
  assert.equal(other.error.code, 'HEAD_NOT_VERIFIED');
  const confirmed = await op('delivery-confirm', { cwd: root, runId, headOid: verifiedHead });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
});

// Invariant: the gate refuses a call that could not have come from the workflow's ordering: a head
// only for a plan pull request source (and always for one), the verified delivery head only at the
// pre-delivery gate, the pre-delivery gate only after a recorded entry approval, and any further
// gate after a stop, so a stopped run never continues.
test('intent-gate refuses out-of-order and mis-shaped calls and a call after a stop', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const { runId } = (await prInit(root, creationOid)).data;
  const missingHead = await gate(root, runId, 'entry', approved());
  assert.equal(missingHead.error.code, 'INVALID_INPUT');
  const earlyPreDelivery = await gate(root, runId, 'pre-delivery', approved(), {
    headOid: creationOid,
    deliveryHeadOid: 'd'.repeat(40),
  });
  assert.equal(earlyPreDelivery.error.code, 'INVALID_STATE');
  const entryDeliveryHead = await gate(root, runId, 'entry', approved(), {
    headOid: creationOid,
    deliveryHeadOid: 'd'.repeat(40),
  });
  assert.equal(entryDeliveryHead.error.code, 'INVALID_INPUT');
  const unknownGate = await gate(root, runId, 'exit', approved(), { headOid: creationOid });
  assert.equal(unknownGate.error.code, 'INVALID_INPUT');
  assert.equal(
    (await gate(root, runId, 'entry', approved(), { headOid: 'not-an-oid' })).error.code,
    'INVALID_INPUT',
  );
  assert.equal(ledger(root, runId).intentApproval, undefined, 'a refused call records nothing');

  const stopped = await gate(root, runId, 'entry', approved(), { headOid: 'e'.repeat(40) });
  assert.equal(stopped.data.blocker, 'moved-head');
  const after = await gate(root, runId, 'entry', approved(), { headOid: creationOid });
  assert.equal(after.error.code, 'INVALID_STATE');
  await closeRun(root, runId, 'plan-pull-request-unchanged', { pullRequest: 9 });

  const planRoot = repository(t);
  const planRun = await init(planRoot, {
    source: { kind: 'plan', planPath: 'docs/plan/x.md', planSha256: SHA, repository: REPOSITORY },
  });
  const withHead = await gate(planRoot, planRun, 'entry', approved(), { headOid: creationOid });
  assert.equal(withHead.error.code, 'INVALID_INPUT');
  const issueRun = await init(planRoot, issueSource(61));
  const noPlan = await gate(planRoot, issueRun, 'entry', approved());
  assert.equal(noPlan.error.code, 'INVALID_INPUT', 'an issue run without a plan has no gate');
});

// Invariant: a plan pull request source is accepted only in its closed, forge-identified shape;
// a hidden-mode local repository ID, an unsafe branch, a non-Markdown plan path and a malformed
// creation OID are usage errors that create no run.
test('run-init refuses a malformed plan pull request source before it creates a run', async (t) => {
  const { root, creationOid } = planPullRequestRepository(t);
  const listing = () =>
    existsSync(join(root, '.effective-flow'))
      ? readdirSync(join(root, '.effective-flow')).sort()
      : [];
  const before = listing();
  const bad = [
    { repository: `local:${'a'.repeat(32)}` },
    { repository: 'Example/Project' },
    { pullRequest: 0 },
    { pullRequest: '9' },
    { headBranch: '../escape' },
    { planPath: 'docs/plan/approved.txt' },
    { planPath: '/etc/plan.md' },
    { creationOid: 'abc' },
    { extra: true },
  ];
  for (const extra of bad) {
    const refused = await op('run-init', {
      cwd: root,
      source: prSource(creationOid, extra),
      visibility: 'private',
      language: 'en',
    });
    assert.equal(refused.error.code, 'INVALID_INPUT', JSON.stringify(extra));
  }
  assert.deepEqual(listing(), before);
  assert.deepEqual(implementationClaimFiles(root), [], 'no refused input takes a claim');
});

// ---------------------------------------------------------------------------------------------
// Concept run: the observer branch of the gates, the decision mark and `concept-boundary`.

const CONCEPT_NAME = '2026-12-20-fixture-concept';
const CONCEPT_RUN_ID = 'cr-20261117T080000Z-0000abcd';
const PACKAGE_PLAN = 'docs/plan/2026-12-21-package.md';
const PACKAGE_ARCHIVE = 'docs/plan/archive/2026-12-21-package.md';
const OBSERVER_DIGEST = 'd'.repeat(64);

const conceptText = () => {
  const item = (number, dependencies) =>
    [
      `${number}. **Package ${number}.**`,
      `   - Goal: do ${number}.`,
      `   - Dependencies: ${dependencies}.`,
      `   - Handoff: \`effective-flow plan "Work package ${number} of concept docs/concept/${CONCEPT_NAME}.md: do it"\``,
    ].join('\n');
  return `# Fixture concept\n\n**Concept status:** Elaborated\n\n## Roadmap and work packages\n\n${item(1, 'none')}\n${item(2, '1')}\n`;
};

const packagePlanText = ({ view = '**Intent:** Ship it.', body = 'Build it.' } = {}) =>
  [
    '# Package one',
    '',
    '**Plan status:** Not implemented',
    `**Concept package:** ${CONCEPT_NAME}#1`,
    '',
    '## Approval view',
    '',
    view,
    '',
    '## Requirement',
    '',
    body,
    '',
    '## Plan review',
    '',
    '**Result:** Approved',
    '',
    '## Open points',
    '',
    '- No open points.',
    '',
  ].join('\n');

function editLedger(root, runId, edit) {
  const stored = ledger(root, runId);
  edit(stored);
  writeFileSync(
    join(root, AUTOPILOT_DIR, runId, 'run.json'),
    `${JSON.stringify(stored, null, 2)}\n`,
  );
}

const conceptRunDirectory = (root) => join(root, '.effective-flow/concept-runs', CONCEPT_RUN_ID);

function setConceptRunStatus(root, status) {
  const target = join(conceptRunDirectory(root), 'run.json');
  const record = JSON.parse(readFileSync(target, 'utf8'));
  writeFileSync(target, JSON.stringify({ ...record, status }));
}

// The run record package 4 will write, with the fixed concept copy, for this checkout.
async function openConceptRun(root) {
  const copy = conceptText();
  const contentSha256 = digest(copy);
  const directory = conceptRunDirectory(root);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'concept.md'), copy);
  writeFileSync(
    join(directory, 'run.json'),
    JSON.stringify({
      schemaVersion: 1,
      conceptRunId: CONCEPT_RUN_ID,
      status: 'open',
      repository: await repositoryIdentity(gitContext(createProcessRunner()), root, {
        kind: 'run-concept',
      }),
      concept: {
        artifactId: CONCEPT_NAME,
        approvalDigest: approvalDigest({ kind: 'run-concept', contentSha256 }),
        approvedAt: '2026-11-17T08:00:00.000Z',
        contentSha256,
        contentPath: 'concept.md',
      },
    }),
  );
}

// The observer's real approval of the package plan as it stands in the checkout.
async function observerApprove(root) {
  const envelope = await conceptRunApproval(
    'approve',
    {
      role: 'observer',
      runtimeRoot: root,
      cwd: root,
      conceptRunId: CONCEPT_RUN_ID,
      package: 1,
      artifactDir: 'docs/plan',
      file: PACKAGE_PLAN,
      verdict: 'within-concept',
      reason: 'The plan stays inside the concept.',
    },
    { runner: createProcessRunner(), now: () => INSTANT },
  );
  assert.equal(envelope.ok, true, JSON.stringify(envelope));
}

// A plan-source run of work package 1 whose ledger names the concept run, as package 4 will set it
// (`run-init` accepts no such input), with a real observer approval unless `approve: false`.
async function conceptRun(t, { approve = true, language = 'en' } = {}) {
  const root = repository(t);
  mkdirSync(join(root, 'docs/plan'), { recursive: true });
  writeFileSync(join(root, PACKAGE_PLAN), packagePlanText());
  commitAll(root, 'plan');
  await openConceptRun(root);
  const runId = await init(root, {
    source: {
      kind: 'plan',
      planPath: PACKAGE_PLAN,
      planSha256: digest(packagePlanText()),
      repository: REPOSITORY,
    },
    language,
  });
  editLedger(root, runId, (stored) => {
    stored.conceptRun = { conceptRunId: CONCEPT_RUN_ID, package: 1 };
  });
  if (approve) await observerApprove(root);
  return { root, runId };
}

const entryGate = (root, runId, extra = {}, options = {}) =>
  executeOperation(
    'intent-gate',
    { cwd: root, runId, gate: 'entry', checkout: root, ...extra },
    deps(options),
  );

// Archives the plan with its decision record in a delivery commit, optionally with changed content.
async function deliveryCommit(root, runId, text) {
  git(root, 'checkout', '-q', '-b', `concept-delivery-${(branches += 1)}`);
  mkdirSync(join(root, 'docs/plan/archive'), { recursive: true });
  git(root, 'mv', PACKAGE_PLAN, PACKAGE_ARCHIVE);
  if (text !== undefined) writeFileSync(join(root, PACKAGE_ARCHIVE), text);
  const recorded = await conceptDecisions(
    'record',
    { runtimeRoot: root, cwd: root, runId, planPath: PACKAGE_ARCHIVE },
    { runner: createProcessRunner() },
  );
  assert.equal(recorded.ok, true, JSON.stringify(recorded));
  commitAll(root, 'deliver');
  return git(root, 'rev-parse', 'HEAD');
}

const preDeliveryGate = (root, runId, deliveryHeadOid, options = {}) =>
  executeOperation(
    'intent-gate',
    { cwd: root, runId, gate: 'pre-delivery', file: PACKAGE_ARCHIVE, deliveryHeadOid },
    deps(options),
  );

// Invariant (acceptance "observer approval in force"): the real `concept-run-approval verify`
// carries a concept run through entry gate, appendix, pre-delivery gate and delivery; every line
// names the observer, none is an intent approval, and the person's verify never accepts it.
test('a concept run passes both gates and delivery on a real observer approval', async (t) => {
  const { root, runId } = await conceptRun(t);
  const outputs = [];
  const keep = (envelope) => {
    assert.equal(envelope.ok, true, JSON.stringify(envelope));
    outputs.push(JSON.stringify(envelope));
    return envelope.data;
  };
  const noPerson = {
    verifyApproval: async () => assert.fail('a concept run never reads the person approval'),
  };
  assert.equal(keep(await op('run-check', { cwd: root, runId })).observerApproval, null);
  const entry = keep(await entryGate(root, runId, {}, noPerson));
  assert.equal(entry.result, 'continue', JSON.stringify(entry));
  assert.match(
    entry.line,
    new RegExp(`^Observer approval: approved \\(${CONCEPT_RUN_ID}#1, [0-9a-f]{12}\\)$`),
  );
  const stored = ledger(root, runId);
  assert.equal(stored.intentApproval, undefined);
  assert.deepEqual(stored.observerApproval, {
    approver: 'observer',
    conceptRunId: CONCEPT_RUN_ID,
    package: 1,
    digest: entry.digest,
    recordedAt: AT_INSTANT,
  });
  const checked = keep(await op('run-check', { cwd: root, runId }));
  assert.equal(checked.intentApproval, null);
  assert.deepEqual(checked.conceptRun, { conceptRunId: CONCEPT_RUN_ID, package: 1 });
  assert.deepEqual(checked.observerApproval, {
    approver: 'observer',
    conceptRunId: CONCEPT_RUN_ID,
    package: 1,
    digest: entry.digest,
  });

  keep(await op('plan-reviewed', { cwd: root, runId, sourceRoot: root }));
  const headOid = await deliveryCommit(root, runId);
  keep(await op('delivery-record', { cwd: root, runId, archivePath: PACKAGE_ARCHIVE }));
  const rendered = keep(await op('pr-appendix', { cwd: root, runId }));
  assert.equal(rendered.status, 'rendered', JSON.stringify(rendered));
  assert.match(rendered.appendix, /^Observer approval: approved \(/m);
  const passed = keep(await preDeliveryGate(root, runId, headOid, noPerson));
  assert.equal(passed.result, 'continue', JSON.stringify(passed));
  assert.match(passed.line, /^Observer approval: approved /);
  keep(await op('delivery-confirm', { cwd: root, runId, headOid }));
  keep(await closeRun(root, runId, 'pull-request', { pullRequest: 5 }));
  for (const output of outputs) assert.doesNotMatch(output, /Intent approval:/);

  const person = await planApproval(
    'verify',
    {
      cwd: root,
      kind: 'plan',
      artifactDir: 'docs/plan',
      file: PACKAGE_ARCHIVE,
      runtimeRoot: root,
    },
    { runner: createProcessRunner() },
  );
  assert.notEqual(person.data?.state, 'approved', JSON.stringify(person));
});

// Invariant: `run-check` names the concept run only for a ledger that has one, so its result for an
// ordinary run keeps its exact key set.
test('run-check adds the concept fields only for a concept run', async (t) => {
  const root = repository(t);
  const ordinary = await op('run-check', { cwd: root, runId: await init(root) });
  const keys = ['delegationRoute', 'intentApproval', 'runId', 'source', 'status'];
  assert.deepEqual(Object.keys(ordinary.data).sort(), keys);
  const concept = await conceptRun(t, { approve: false });
  const checked = await op('run-check', { cwd: concept.root, runId: concept.runId });
  assert.deepEqual(
    Object.keys(checked.data).sort(),
    [...keys, 'conceptRun', 'observerApproval'].sort(),
  );
  assert.equal(checked.data.observerApproval, null);
});

// Invariant: only the stage of a local run is told its checkout, the one `run-init` proved. A thread of
// T3 Code already stands in it.
test('run-check names the checkout only for a stage of a local run', async (t) => {
  for (const [host, local] of [
    ['t3-code', false],
    ['claude-code', true],
    ['codex', true],
  ]) {
    const world = await packageRun.createWorld(t, { host });
    await world.openRun();
    const { runId, checkout } = await world.launched(await world.startThread(1));
    const { data } = await runCheck(world, runId);
    assert.deepEqual(data.localStage, local ? { checkout } : undefined, host);
    assert.equal('localStage' in data, local, host);
  }
});

// Invariant: a malformed `conceptRun`, an issue or plan pull request source and hidden mode are
// LEDGER_INVALID, so no operation works on such a ledger.
test('a ledger naming a concept run it cannot belong to is invalid', async (t) => {
  const { root, runId } = await conceptRun(t, { approve: false });
  const original = ledger(root, runId);
  const good = original.conceptRun;
  const cases = [
    ['null', { conceptRun: null }],
    ['string', { conceptRun: CONCEPT_RUN_ID }],
    ['empty object', { conceptRun: {} }],
    ['no package', { conceptRun: { conceptRunId: CONCEPT_RUN_ID } }],
    ['extra key', { conceptRun: { ...good, extra: 1 } }],
    ['bad run id', { conceptRun: { ...good, conceptRunId: '../escape' } }],
    ['string package', { conceptRun: { ...good, package: '1' } }],
    ['negative package', { conceptRun: { ...good, package: -1 } }],
    ['fractional package', { conceptRun: { ...good, package: 1.5 } }],
    ['issue source', { source: { kind: 'issue', issue: 42, repository: REPOSITORY } }],
    ['plan pull request source', { source: prSource('a'.repeat(40)) }],
    ['hidden mode', { source: { ...original.source, repository: `local:${'a'.repeat(32)}` } }],
  ];
  for (const [label, patch] of cases) {
    editLedger(root, runId, (stored) => Object.assign(stored, original, patch));
    const checked = await op('run-check', { cwd: root, runId });
    assert.equal(checked.error?.code, 'LEDGER_INVALID', `${label}: ${JSON.stringify(checked)}`);
    const gated = await entryGate(root, runId);
    assert.equal(gated.error?.code, 'LEDGER_INVALID', label);
  }
});

// Invariant: `conceptRun` is never a `run-init` input, neither beside nor inside the source.
test('run-init rejects a conceptRun input', async (t) => {
  const root = repository(t);
  const conceptRunInput = { conceptRunId: CONCEPT_RUN_ID, package: 1 };
  const source = { kind: 'plan', planPath: PACKAGE_PLAN, planSha256: SHA, repository: REPOSITORY };
  for (const input of [
    { source, conceptRun: conceptRunInput },
    { source: { ...source, conceptRun: conceptRunInput } },
  ]) {
    const refused = await op('run-init', {
      cwd: root,
      visibility: 'private',
      language: 'en',
      ...input,
    });
    assert.equal(refused.error?.code, 'INVALID_INPUT', JSON.stringify(refused));
  }
  assert.equal(existsSync(join(root, AUTOPILOT_DIR)), false);
});

// Invariant: every ledger with `conceptRun` is gated. Without a forge repository, a held claim or
// an observer approval of exactly its package it renders no appendix and confirms no delivery, with
// or without a blocker, and a person's approval in the ledger does not stand in.
test('a concept run lacking repository, claim or observer approval delivers nothing', async (t) => {
  const lacking = {
    repository: (stored) => delete stored.source.repository,
    claim: (stored) => delete stored.implementationClaim,
    'observer approval': (stored) => delete stored.observerApproval,
    'approval of another package': (stored) => (stored.observerApproval.package = 2),
    'approval of another run': (stored) =>
      (stored.observerApproval.conceptRunId = 'cr-20261117T080000Z-0000abce'),
    'only a person approval': (stored) => {
      delete stored.observerApproval;
      stored.intentApproval = { digest: OBSERVER_DIGEST, source: 'receipt' };
    },
  };
  for (const [label, remove] of Object.entries(lacking)) {
    for (const blocked of [false, true]) {
      const { root, runId } = await conceptRun(t);
      assert.equal((await entryGate(root, runId)).data.result, 'continue', label);
      editLedger(root, runId, (stored) => {
        remove(stored);
        if (blocked) stored.blockers.push({ kind: 'validation-red', summary: 'Red.' });
        // A recorded pre-delivery continue must not carry such a ledger either.
        stored.intentGate = { gate: 'pre-delivery' };
      });
      const rendered = await op('pr-appendix', { cwd: root, runId });
      assert.deepEqual(
        rendered.data,
        { status: 'withheld', reason: 'intent-not-verified' },
        `${label}, blocked ${blocked}: ${JSON.stringify(rendered)}`,
      );
      const confirmed = await op('delivery-confirm', { cwd: root, runId, headOid: 'c'.repeat(40) });
      assert.equal(
        confirmed.error?.code,
        'INVALID_STATE',
        `${label}: ${JSON.stringify(confirmed)}`,
      );
      const closed = await closeRun(root, runId, 'pull-request', { pullRequest: 5 });
      assert.equal(closed.error?.code, 'INVALID_STATE', label);
    }
  }
});

test('the gates of a concept run need a forge repository and a held claim', async (t) => {
  for (const remove of [
    (stored) => delete stored.source.repository,
    (stored) => delete stored.implementationClaim,
  ]) {
    const { root, runId } = await conceptRun(t);
    editLedger(root, runId, remove);
    const gated = await entryGate(root, runId);
    assert.equal(gated.error?.code, 'INVALID_STATE', JSON.stringify(gated));
  }
});

const observed = (extra = {}) => ({
  state: 'approved',
  approver: 'observer',
  conceptRunId: CONCEPT_RUN_ID,
  package: 1,
  artifactId: '2026-12-21-package',
  gate: 'entry',
  digest: OBSERVER_DIGEST,
  ...extra,
});
const observerStub = (data) => ({
  verifyObserverApproval: async () => ({ ok: true, operation: 'verify', data }),
});

// Invariant: the gate binds the observer decision to concept run, package, plan, gate and, at
// pre-delivery, commit; a wrong or, on `approved`, missing field stops as `intent-not-approved`.
test('each binding mismatch of an observer decision stops the gate', async (t) => {
  const head = 'e'.repeat(40);
  const other = 'cr-20261117T080000Z-0000abce';
  const wrong = {
    conceptRunId: other,
    package: 2,
    artifactId: '2026-12-21-other',
    gate: 'pre-delivery',
  };
  const entryCases = [
    ...Object.entries(wrong).map(([field, value]) => [field, { [field]: value }]),
    ...['artifactId', 'gate'].map((field) => [`missing ${field}`, { [field]: undefined }]),
  ];
  for (const [label, patch] of entryCases) {
    const { root, runId } = await conceptRun(t, { approve: false });
    const data = Object.fromEntries(
      Object.entries(observed(patch)).filter(([, value]) => value !== undefined),
    );
    const stopped = await entryGate(root, runId, {}, observerStub(data));
    assert.equal(
      stopped.data?.blocker,
      'intent-not-approved',
      `${label}: ${JSON.stringify(stopped)}`,
    );
    assert.equal(stopped.data.approvalBlocker, 'decision-binding-mismatch', label);
    assert.equal(ledger(root, runId).observerApproval, undefined, label);
  }
  const preCases = [
    ['commit', { commit: 'f'.repeat(40) }],
    ['missing commit', {}],
    ['gate', { gate: 'entry', commit: head }],
    ['package', { package: 2, commit: head }],
    ['conceptRunId', { conceptRunId: other, commit: head }],
    ['artifactId', { artifactId: '2026-12-21-other', commit: head }],
  ];
  for (const [label, patch] of preCases) {
    const { root, runId } = await conceptRun(t, { approve: false });
    assert.equal(
      (await entryGate(root, runId, {}, observerStub(observed()))).data.result,
      'continue',
    );
    const stopped = await preDeliveryGate(
      root,
      runId,
      head,
      observerStub(observed({ gate: 'pre-delivery', ...patch })),
    );
    assert.equal(
      stopped.data?.blocker,
      'intent-not-approved',
      `${label}: ${JSON.stringify(stopped)}`,
    );
    assert.equal(stopped.data.approvalBlocker, 'decision-binding-mismatch', label);
  }
});

// Invariant: a person's decision (it carries a `source` and no observer) is refused in a concept
// run, and an observer decision is refused in an ordinary run.
test('person and observer decisions are refused in the other kind of run', async (t) => {
  const concept = await conceptRun(t, { approve: false });
  for (const data of [approved(OBSERVER_DIGEST), observed({ source: 'receipt' })]) {
    const refused = await entryGate(concept.root, concept.runId, {}, observerStub(data));
    assert.equal(refused.error?.code, 'INVALID_INPUT', JSON.stringify(refused));
  }
  const notObserver = await entryGate(
    concept.root,
    concept.runId,
    {},
    observerStub(observed({ approver: 'user' })),
  );
  assert.equal(notObserver.error?.code, 'INVALID_INPUT');
  assert.equal(ledger(concept.root, concept.runId).blockers.length, 0);

  const { root, creationOid } = planPullRequestRepository(t);
  const { runId } = (await prInit(root, creationOid)).data;
  const refused = await gate(root, runId, 'entry', observed(), { headOid: creationOid });
  assert.equal(refused.error?.code, 'INVALID_INPUT', JSON.stringify(refused));
  assert.equal(ledger(root, runId).observerApproval, undefined);
});

// Invariant: a concept run closed between the gates says nothing about the plan's content, so it
// stops as `intent-not-approved` naming `run-not-open`, never as `material-change`.
test('a concept run closed between the gates stops as intent-not-approved', async (t) => {
  const { root, runId } = await conceptRun(t);
  assert.equal((await entryGate(root, runId)).data.result, 'continue');
  const head = await deliveryCommit(root, runId);
  setConceptRunStatus(root, 'closed');
  const stopped = await preDeliveryGate(root, runId, head);
  assert.equal(stopped.data?.blocker, 'intent-not-approved', JSON.stringify(stopped));
  assert.equal(stopped.data.approvalState, 'blocked');
  assert.equal(stopped.data.approvalBlocker, 'run-not-open');
});

// Invariant: pre-delivery compares the view digest at the delivery commit; a changed view is a
// material change, while a change outside the view (the completion section) still continues. The
// entry gate compares the whole file.
test('a changed view is a material change and only the entry gate compares the whole file', async (t) => {
  const changed = await conceptRun(t);
  assert.equal((await entryGate(changed.root, changed.runId)).data.result, 'continue');
  const head = await deliveryCommit(
    changed.root,
    changed.runId,
    packagePlanText({ view: '**Intent:** Ship more.' }),
  );
  const stopped = await preDeliveryGate(changed.root, changed.runId, head);
  assert.equal(stopped.data?.blocker, 'material-change', JSON.stringify(stopped));
  assert.equal(stopped.data.approvalState, 'stale');

  const completed = await conceptRun(t);
  assert.equal((await entryGate(completed.root, completed.runId)).data.result, 'continue');
  const next = await deliveryCommit(
    completed.root,
    completed.runId,
    packagePlanText({ body: 'Done.' }),
  );
  await op('delivery-record', {
    cwd: completed.root,
    runId: completed.runId,
    archivePath: PACKAGE_ARCHIVE,
  });
  const passed = await preDeliveryGate(completed.root, completed.runId, next);
  assert.equal(passed.data?.result, 'continue', JSON.stringify(passed));

  const edited = await conceptRun(t);
  writeFileSync(join(edited.root, PACKAGE_PLAN), packagePlanText({ body: 'Edited.' }));
  const refused = await entryGate(edited.root, edited.runId);
  assert.equal(refused.data?.blocker, 'intent-not-approved', JSON.stringify(refused));
  assert.equal(refused.data.approvalState, 'stale');
});

// Invariant: a renewed observer approval of changed content does not carry the run past the entry
// gate's digest: `approved` with another digest at pre-delivery is a material change.
test('a re-approved changed view still stops pre-delivery as a material change', async (t) => {
  const { root, runId } = await conceptRun(t);
  const entry = (await entryGate(root, runId)).data;
  assert.equal(entry.result, 'continue', JSON.stringify(entry));
  writeFileSync(join(root, PACKAGE_PLAN), packagePlanText({ view: '**Intent:** Ship more.' }));
  await observerApprove(root);
  const head = await deliveryCommit(root, runId);
  const stopped = await preDeliveryGate(root, runId, head);
  assert.equal(stopped.data?.blocker, 'material-change', JSON.stringify(stopped));
  assert.equal(stopped.data.approvalState, 'approved');
  assert.match(stopped.data.line, /^Observer approval: approved /);
  assert.ok(!stopped.data.line.includes(entry.digest.slice(0, 12)), 'a new digest was verified');
  assert.equal(ledger(root, runId).observerApproval.digest, entry.digest);
});

// Invariant: a failed observer read says nothing about the plan's content, so it stops as
// `intent-not-approved` with `verify-failed`, never as `material-change`.
test('a failed observer read at pre-delivery stops as verify-failed', async (t) => {
  const { root, runId } = await conceptRun(t);
  assert.equal((await entryGate(root, runId)).data.result, 'continue');
  const stopped = await preDeliveryGate(root, runId, 'e'.repeat(40), {
    verifyObserverApproval: async () => ({ ok: false, error: { code: 'COMMIT_NOT_FOUND' } }),
  });
  assert.equal(stopped.data?.blocker, 'intent-not-approved', JSON.stringify(stopped));
  assert.equal(stopped.data.approvalBlocker, 'verify-failed');
  assert.equal(stopped.data.verifyError, 'COMMIT_NOT_FOUND');
});

// ---------------------------------------------------------------------------------------------
// Decision mark

const MARK = 'The concept does not say whether this may be added.';
const marked = (scores, extra = {}) => decision(scores, { needsUserDecision: MARK, ...extra });
const classify = (record, budgetRemaining = 5) =>
  executeOperation('decision-classify', { decision: record, budgetRemaining });

test('a marked decision keeps its strongest alternative in every run', async () => {
  const clear = (
    await classify(
      marked([
        ['A', 9],
        ['B', 3],
        ['C', 4],
      ]),
    )
  ).data;
  assert.equal(clear.classification, 'silent');
  assert.deepEqual(
    clear.alternatives.map(({ label }) => label),
    ['C'],
  );
  assert.equal(clear.needsUserDecision, MARK);
  const unmarked = (
    await classify(
      decision([
        ['A', 9],
        ['B', 3],
      ]),
    )
  ).data;
  assert.deepEqual(unmarked.alternatives, []);
  assert.equal(Object.hasOwn(unmarked, 'needsUserDecision'), false);
  const close = (
    await classify(
      marked([
        ['A', 7],
        ['B', 6],
        ['C', 5],
      ]),
    )
  ).data;
  assert.equal(close.alternatives.length, 2);
  const single = (await classify(marked([['A', 8]]))).data;
  assert.equal(single.outcome, 'decided');
  assert.deepEqual(single.alternatives, []);
});

test('the mark reason is one bounded text', async () => {
  const scores = [
    ['A', 9],
    ['B', 3],
  ];
  const atLimit = await classify(marked(scores, { needsUserDecision: 'x'.repeat(LIMITS.reason) }));
  assert.equal(atLimit.ok, true, JSON.stringify(atLimit));
  for (const bad of ['x'.repeat(LIMITS.reason + 1), '', '  ', true, 7, null]) {
    const refused = await classify(marked(scores, { needsUserDecision: bad }));
    assert.equal(refused.error?.code, 'INVALID_INPUT', JSON.stringify(bad));
  }
});

// Invariant: the mark only adds visibility; floor, stop option, tie and cap hold unchanged.
test('the mark lifts no floor, stop option, tie or cap', async () => {
  const floor = (
    await classify(
      marked([
        ['A', 2],
        ['B', 1],
      ]),
    )
  ).data;
  assert.equal(floor.outcome, 'blocker');
  assert.equal(floor.blocker, 'floor');
  const stop = (
    await classify(
      marked(
        [
          ['Stop', 9],
          ['B', 3],
        ],
        { stop: ['Stop'] },
      ),
    )
  ).data;
  assert.equal(stop.blocker, 'stop-option');
  const tie = (
    await classify(
      marked([
        ['A', 6],
        ['B', 6],
      ]),
    )
  ).data;
  assert.equal(tie.outcome, 'tie');
  const cap = (await classify(marked([['A', 9]]), 0)).data;
  assert.equal(cap.blocker, 'decision-cap');
});

test('decision-extract carries the mark of a machine-block record', async () => {
  const record = marked([
    ['A', 9],
    ['B', 3],
  ]);
  const extracted = extractDecisions(planWith(blockOf([record])));
  assert.equal(extracted.status, 'valid', JSON.stringify(extracted));
  assert.equal(extracted.records[0].result.needsUserDecision, MARK);
  assert.equal(extracted.records[0].result.alternatives.length, 1);
});

// Invariant: a marked decision is listed once and first, with choice, score, reason, strongest
// alternative or "no alternative" and the mark's reason, counted apart from the automatic ones, in
// ordinary runs too.
test('the appendix lists marked decisions first and only once, in English and German', async (t) => {
  const copy = {
    en: {
      heading: '### Needs your decision',
      chosen: 'chosen',
      alternative: 'Alternative',
      none: 'no alternative',
      reason: 'Reason',
      close: '### Close decisions',
      tie: 'tie re-scored',
    },
    de: {
      heading: '### Nutzerentscheidung nötig',
      chosen: 'gewählt',
      alternative: 'Alternative',
      none: 'keine Alternative',
      reason: 'Grund',
      close: '### Knappe Entscheidungen',
      tie: 'Gleichstand neu bewertet',
    },
  };
  for (const [language, words] of Object.entries(copy)) {
    const root = repository(t);
    const runId = await init(root, { language });
    const records = [
      decision([
        ['Keep', 8],
        ['Split', 6],
      ]),
      marked(
        [
          ['Redis', 9],
          ['Memory', 3],
        ],
        { question: 'Which cache?' },
      ),
      marked([['Only', 8]], { question: 'Add the hook?' }),
      marked(
        [
          ['Sync', 6],
          ['Async', 6],
        ],
        {
          question: 'Which flush?',
          tieScores: [
            { label: 'Sync', score: 8, reason: 'Sync deeper' },
            { label: 'Async', score: 5, reason: 'Async deeper' },
          ],
        },
      ),
    ];
    for (const record of records) {
      const stored = await op('decision-record', { cwd: root, runId, record });
      assert.equal(stored.ok, true, JSON.stringify(stored));
    }
    assert.equal(ledger(root, runId).decisions[1].needsUserDecision, MARK);
    const { appendix } = (await op('pr-appendix', { cwd: root, runId })).data;
    const start = appendix.indexOf(words.heading);
    const close = appendix.indexOf(words.close);
    assert.ok(start !== -1 && start < close, appendix);
    const section = appendix.slice(start, close);
    assert.ok(
      section.includes(`- **Which cache?** — ${words.chosen}: **Redis** (9/10 — Redis reason)`),
      section,
    );
    assert.ok(section.includes(`  - ${words.alternative}: Memory (3/10 — Memory reason)`), section);
    assert.ok(section.includes(`  - ${words.alternative}: ${words.none}`), section);
    assert.equal(section.split(`  - ${words.reason}: ${MARK}`).length, 4, section);
    // A marked decision resolved by a tie round shows the tie line between its alternative and the
    // mark's reason; the other marked entries have none.
    const tied = section.slice(section.indexOf('- **Which flush?**')).split('\n').slice(0, 4);
    assert.ok(tied[1].startsWith(`  - ${words.alternative}: Async `), section);
    assert.equal(
      tied[2],
      `  - ${words.tie}: Sync 6/10 → 8/10 — Sync deeper; Async 6/10 → 5/10 — Async deeper`,
      section,
    );
    assert.equal(tied[3], `  - ${words.reason}: ${MARK}`, section);
    assert.equal(section.split(`  - ${words.tie}:`).length, 2, section);
    for (const question of ['Which cache?', 'Add the hook?', 'Which flush?']) {
      assert.equal(appendix.split(question).length, 2, `${question} listed once`);
    }
    assert.match(
      appendix,
      language === 'en' ? /0 decisions were taken automatically/ : /0 Entscheidungen/,
    );
    const closed = await closeRun(root, runId);
    const counted = closed.data.counts ?? closed.data;
    assert.equal(counted.needsUserDecision, 3, JSON.stringify(closed.data));
    assert.equal(counted.silent, 0);
    assert.equal(counted.documented, 1);
    assert.equal(counted.tieResolved, 0);
    assert.equal(counted.decisions, 4);
  }
});

test('the mark reason passes the free-text sanitizing', () => {
  const record = marked(
    [
      ['A', 9],
      ['B', 3],
    ],
    { needsUserDecision: 'Closes #12 and asks @someone to look.' },
  );
  const { appendix } = renderAppendix(
    ledgerFixture({
      decisions: [{ ...recorded(record), needsUserDecision: record.needsUserDecision }],
    }),
  );
  assert.doesNotMatch(appendix, /Closes #12/);
  assert.equal(hasResidualMention(appendix), false, appendix);
});

// Invariant: a local-only record refuses the mark, and the appendix gives no hint or count of a
// marked decision when only local-only ones exist, since a public count signals a finding.
test('a local-only record refuses the mark and leaves no hint', async (t) => {
  const root = repository(t);
  const runId = await init(root, { visibility: 'public' });
  const record = {
    site: 'S-SEC',
    localOnly: { reportPath: '.effective-flow/review/r.md', findingId: 'R-0000001' },
    classification: 'documented',
  };
  const refused = await op('decision-record', {
    cwd: root,
    runId,
    record: { ...record, needsUserDecision: MARK },
  });
  assert.equal(refused.error?.code, 'INVALID_INPUT', JSON.stringify(refused));
  assert.deepEqual(ledger(root, runId).decisions, []);
  assert.equal((await op('decision-record', { cwd: root, runId, record })).ok, true);
  const { appendix } = (await op('pr-appendix', { cwd: root, runId })).data;
  assert.doesNotMatch(appendix, /Needs your decision|needsUserDecision|R-0000001/);
  const closed = await closeRun(root, runId);
  assert.equal(Object.hasOwn(closed.data.counts ?? closed.data, 'needsUserDecision'), false);
});

// Invariant: the two concept-run sites record only with the mark and only in a concept run.
test('a concept-run site needs the mark and a concept run', async (t) => {
  const concept = await conceptRun(t, { approve: false });
  const root = repository(t);
  const ordinary = await init(root);
  const scores = [
    ['A', 8],
    ['B', 3],
  ];
  for (const site of CONCEPT_RUN_SITES) {
    const unmarked = await op('decision-record', {
      cwd: concept.root,
      runId: concept.runId,
      record: decision(scores, { site }),
    });
    assert.equal(unmarked.error?.code, 'INVALID_INPUT', `${site}: ${JSON.stringify(unmarked)}`);
    const localOnly = await op('decision-record', {
      cwd: concept.root,
      runId: concept.runId,
      record: {
        site,
        localOnly: { reportPath: '.effective-flow/review/r.md', findingId: 'R-0000001' },
        classification: 'documented',
      },
    });
    assert.equal(localOnly.error?.code, 'INVALID_INPUT', site);
    const outside = await op('decision-record', {
      cwd: root,
      runId: ordinary,
      record: marked(scores, { site }),
    });
    assert.equal(outside.error?.code, 'INVALID_STATE', `${site}: ${JSON.stringify(outside)}`);
    const inside = await op('decision-record', {
      cwd: concept.root,
      runId: concept.runId,
      record: marked(scores, { site }),
    });
    assert.equal(inside.ok, true, `${site}: ${JSON.stringify(inside)}`);
  }
  assert.deepEqual(ledger(root, ordinary).decisions, []);
});

// ---------------------------------------------------------------------------------------------
// concept-boundary

test('concept-boundary is refused without conceptRun', async (t) => {
  const root = repository(t);
  const runId = await init(root);
  const refused = await op('blocker-record', {
    cwd: root,
    runId,
    kind: 'concept-boundary',
    summary: 'Outside the concept.',
  });
  assert.equal(refused.error?.code, 'INVALID_STATE', JSON.stringify(refused));
  assert.deepEqual(ledger(root, runId).blockers, []);
});

// Invariant: `concept-boundary` needs no site and is a gate stop: no appendix is rendered or
// merged and the run closes only without a pull request.
test('concept-boundary is a siteless gate stop that writes nothing to the forge', async (t) => {
  assert.ok(GATE_STOP_KINDS.includes('concept-boundary'));
  for (const approve of [true, false]) {
    const { root, runId } = await conceptRun(t, { approve });
    let rendered;
    if (approve) {
      assert.equal((await entryGate(root, runId)).data.result, 'continue');
      rendered = (await op('pr-appendix', { cwd: root, runId })).data;
      assert.equal(rendered.status, 'rendered', JSON.stringify(rendered));
    }
    const stored = await op('blocker-record', {
      cwd: root,
      runId,
      kind: 'concept-boundary',
      summary: 'The package needs a non-goal.',
    });
    assert.equal(stored.ok, true, JSON.stringify(stored));
    const withheld = await op('pr-appendix', { cwd: root, runId });
    assert.deepEqual(withheld.data, { status: 'withheld', reason: 'concept-boundary' });
    if (rendered !== undefined) {
      editLedger(root, runId, (value) => (value.appendixSha256 = rendered.sha256));
      const merged = await op('appendix-merge', {
        cwd: root,
        runId,
        appendixSha256: rendered.sha256,
        body: '',
      });
      assert.equal(merged.error?.code, 'APPENDIX_WITHHELD', JSON.stringify(merged));
    }
    const delivered = await closeRun(root, runId, 'pull-request', { pullRequest: 5 });
    assert.equal(delivered.ok, false);
    const closed = await closeRun(root, runId);
    assert.equal(closed.data?.gateStop, 'concept-boundary', JSON.stringify(closed));
  }
});

// ---------------------------------------------------------------------------------------------
// Concept packages: the planning run of one work package, its one-time dispatch, the plan record,
// the two closing outcomes and the retention of its ledger while the concept run is open. The run
// record, the dispatch and the receipt are the real ones of `concept-run-core.mjs`.

async function openPackageRun(t) {
  const world = await packageRun.createWorld(t);
  await world.openRun();
  return world;
}

const runCheck = (world, runId) => world.autopilot('run-check', { cwd: world.repo, runId });
const recordPlan = (world, thread, plan, overrides) =>
  world.autopilot('package-plan-record', world.recordInput(thread, plan, overrides));
const planSource = (plan) => ({
  kind: 'plan',
  planPath: plan.planPath,
  planSha256: plan.planSha256,
  repository: packageRun.REPOSITORY,
});
const claimFilesOf = (world) => implementationClaimFiles(world.repo);

// Package 1 planned and collected, with an implement dispatch and a fresh checkout for it.
async function implementDispatch(t) {
  const world = await openPackageRun(t);
  const planning = await world.planThread(1);
  await world.ok(world.collect(planning));
  const { dispatchId, baseCommit } = await world.ok(world.dispatch(1, 'implement'));
  return { world, planning, dispatchId, checkout: world.worktree(baseCommit) };
}

test('run-init of a concept package consumes the dispatch and sets the concept fields', async (t) => {
  const world = await openPackageRun(t);
  const thread = await world.startThread(1);
  const conceptRun = { conceptRunId: world.conceptRunId, package: 1 };
  const stored = world.ledger(thread.runId);
  assert.deepEqual(stored.source, {
    kind: 'concept-package',
    repository: packageRun.REPOSITORY,
  });
  assert.deepEqual(stored.conceptRun, conceptRun);
  assert.deepEqual(stored.conceptDispatch, {
    dispatchId: thread.dispatchId,
    checkout: thread.checkout,
  });
  assert.equal(stored.planningClaim, undefined);
  assert.equal(stored.implementationClaim, undefined);
  assert.deepEqual(claimFilesOf(world), []);
  assert.equal(world.receipt(thread.dispatchId).autopilotRunId, thread.runId);
  const checked = await world.ok(runCheck(world, thread.runId));
  assert.deepEqual(checked.conceptRun, conceptRun);
});

test('run-init refuses a caller conceptRun and a malformed conceptDispatch', async (t) => {
  const world = await openPackageRun(t);
  const { dispatchId } = await world.ok(world.dispatch(1));
  const checkout = world.worktree();
  const good = world.initInput({ checkout, dispatchId });
  const { conceptDispatch, ...bare } = good;
  const cases = {
    'caller conceptRun': { ...good, conceptRun: { conceptRunId: world.conceptRunId, package: 1 } },
    'no conceptDispatch': bare,
    'issue source': {
      ...good,
      source: { kind: 'issue', issue: 42, repository: packageRun.REPOSITORY },
    },
    'plan path in the source': {
      ...good,
      source: { ...good.source, planPath: 'docs/plan/x.md' },
    },
    'no repository': { ...good, source: { kind: 'concept-package' } },
    'extra dispatch key': { ...good, conceptDispatch: { ...conceptDispatch, stage: 'plan' } },
    'no checkout': { ...good, conceptDispatch: { ...conceptDispatch, checkout: undefined } },
    'relative checkout': { ...good, conceptDispatch: { ...conceptDispatch, checkout: 'x' } },
  };
  for (const [label, input] of Object.entries(cases)) {
    const refused = await world.autopilot('run-init', input);
    assert.equal(refused.error?.code, 'INVALID_INPUT', `${label}: ${JSON.stringify(refused)}`);
  }
  const foreign = await world.autopilot('run-init', {
    ...good,
    source: { kind: 'concept-package', repository: 'github.com/other/project' },
  });
  assert.equal(foreign.error?.code, 'DISPATCH_INVALID', JSON.stringify(foreign));
  assert.deepEqual(world.ledgers(), []);
  assert.equal(world.receipt(dispatchId), null);
});

test('run-init with a wrong cwd or language leaves the dispatch for a corrected call', async (t) => {
  const world = await openPackageRun(t);
  const { dispatchId } = await world.ok(world.dispatch(1));
  const checkout = world.worktree();
  const good = world.initInput({ checkout, dispatchId });
  for (const [change, code] of [
    [{ cwd: checkout }, 'UNSAFE_TARGET'],
    [{ language: { forge: 'en' } }, 'INVALID_INPUT'],
  ]) {
    const refused = await world.autopilot('run-init', { ...good, ...change });
    assert.equal(refused.error?.code, code, JSON.stringify(refused));
    assert.equal(world.receipt(dispatchId), null);
  }
  await world.ok(world.autopilot('run-init', good));
});

test('run-check is RUN_NOT_OPEN once the concept run no longer accepts the ledger', async (t) => {
  for (const [label, end] of [
    ['closed run', (world) => world.ok(world.observe('close'))],
    ['lost dispatch', (world, thread) => world.ok(world.collect(thread, { threadEnded: true }))],
    ['unreadable record', (world) => writeFileSync(world.recordPath(), '{ broken')],
    ['missing record', (world) => rmSync(world.recordPath())],
  ]) {
    const world = await openPackageRun(t);
    const thread = await world.launched(await world.startThread(1));
    const plan = world.writePlan(thread);
    await end(world, thread);
    const checked = await runCheck(world, thread.runId);
    assert.equal(checked.error?.code, 'RUN_NOT_OPEN', `${label}: ${JSON.stringify(checked)}`);
    const recorded = await recordPlan(world, thread, plan);
    // The collection closed the ledger of the lost dispatch itself.
    const lost = label === 'lost dispatch';
    const code = lost ? 'RUN_CLOSED' : 'RUN_NOT_OPEN';
    assert.equal(recorded.error?.code, code, `${label}: ${JSON.stringify(recorded)}`);
    if (!lost) await world.ok(world.close(thread.runId, 'no-pull-request'));
    assert.equal(world.ledger(thread.runId).status, 'closed', label);
  }
});

test('package-plan-record stores the plan it read with the reviewer verdict', async (t) => {
  for (const verdict of ['within-concept', 'extension-unavoidable']) {
    const world = await openPackageRun(t);
    const thread = await world.startThread(1);
    const plan = world.writePlan(thread);
    await world.ok(recordPlan(world, thread, plan, { verdict }));
    const { packagePlan } = world.ledger(thread.runId);
    assert.equal(packagePlan.path, plan.planPath);
    assert.equal(packagePlan.sha256, plan.planSha256);
    assert.equal(packagePlan.verdict, verdict);
    assert.equal(packagePlan.reason, 'The plan stays inside the package.');
  }
});

test('package-plan-record refuses an unfit plan, verdict, checkout or changed file', async (t) => {
  const world = await openPackageRun(t);
  const thread = await world.startThread(1);
  const base = { number: 1 };
  const variants = {
    'no package header': { concept: null },
    'other package': { concept: `${packageRun.CONCEPT}#2` },
    'other concept': { concept: '2026-12-20-other-concept#1' },
    'no base header': { base: null },
    'other base': { base: 'origin/main' },
    'implemented plan': { status: '**Plan status:** Implemented' },
    'open points': { openPoints: ['## Open points', '', '- Who pays?'] },
    'not approved': { review: '**Result:** Revision required' },
    'no review': { review: null },
    'no approval view': { view: null },
    'malformed deltas': { extra: ['## Requirement deltas', '', '### modify BILL-001', ''] },
  };
  const refuse = async (label, plan, overrides) => {
    const refused = await recordPlan(world, thread, plan, overrides);
    assert.equal(refused.ok, false, label);
    assert.equal(world.ledger(thread.runId).packagePlan, undefined, label);
    return refused.error.code;
  };
  for (const [label, change] of Object.entries(variants)) {
    const plan = world.writePlan(thread, { text: packageRun.planText({ ...base, ...change }) });
    assert.equal(await refuse(label, plan), 'PLAN_REFUSED', label);
  }
  const plan = world.writePlan(thread);
  for (const verdict of ['beyond-concept', 'contradicts-non-goal', 'approved']) {
    await refuse(verdict, plan, { verdict });
  }
  // A planning run cannot end without the reviewer's answer, nor past a found weakness.
  for (const existingWeakness of [undefined, 'found', 'unclear', null]) {
    const label = `existingWeakness ${existingWeakness}`;
    assert.equal(await refuse(label, plan, { existingWeakness }), 'INVALID_INPUT', label);
  }
  const other = world.worktree();
  mkdirSync(join(other, packageRun.PLAN_DIR), { recursive: true });
  writeFileSync(join(other, plan.planPath), packageRun.planText());
  assert.equal(await refuse('other checkout', plan, { checkout: other }), 'CHECKOUT_INVALID');
  writeFileSync(join(thread.checkout, plan.planPath), packageRun.planText({ body: 'Later.' }));
  assert.equal(await refuse('changed after its hash', plan), 'PLAN_CHANGED');

  // None of the refusals lets the run close as planned.
  const closed = await world.close(thread.runId, 'package-planned');
  assert.equal(closed.ok, false, JSON.stringify(closed));
  assert.equal(world.ledger(thread.runId).status, 'open');
});

test('package-plan-record records a plan with well-formed requirement deltas', async (t) => {
  const world = await openPackageRun(t);
  const thread = await world.startThread(1);
  const extra = ['## Requirement deltas', '', '### remove EXP-001', '', `Base: ${SHA}`, ''];
  const plan = world.writePlan(thread, { text: packageRun.planText({ extra }) });
  await world.ok(recordPlan(world, thread, plan));
});

// Invariant: a plan whose scored decision block cannot be read is never recorded as planned, with
// the reader's own message; a readable block and no block are recorded.
test('package-plan-record refuses an unreadable decision block and records the others', async (t) => {
  const world = await openPackageRun(t);
  const thread = await world.startThread(1);
  const block = blockOf([
    decision([
      ['A', 9],
      ['B', 4],
    ]),
  ]);
  const withBlock = (heading, body) =>
    packageRun.planText({ extra: [heading, '', '### Decided by score', '', body, ''] });
  const heading = '## Assumptions and open points';
  const refused = {
    misplaced: withBlock('## Assumptions', block),
    malformed: withBlock(heading, block.replace('```json', '```')),
  };
  const target = join(world.repo, AUTOPILOT_DIR, thread.runId, 'run.json');
  for (const [label, text] of Object.entries(refused)) {
    let reason;
    assert.throws(
      () => extractDecisions(text),
      (error) => Boolean((reason = error.message)),
    );
    const plan = world.writePlan(thread, { text });
    const before = readFileSync(target, 'utf8');
    const result = await recordPlan(world, thread, plan);
    assert.equal(result.error?.code, 'PLAN_REFUSED', `${label}: ${JSON.stringify(result)}`);
    assert.equal(result.error.details.blocker, 'decision-block-invalid', label);
    assert.ok(JSON.stringify(result.error).includes(JSON.stringify(reason).slice(1, -1)), label);
    assert.equal(readFileSync(target, 'utf8'), before, label);
  }
  for (const text of [withBlock(heading, block), packageRun.planText()]) {
    await world.ok(recordPlan(world, thread, world.writePlan(thread, { text })));
    assert.ok(world.ledger(thread.runId).packagePlan);
  }
});

test('a concept-package source closes only with its two outcomes and without a number', async (t) => {
  const world = await openPackageRun(t);
  const thread = await world.startThread(1);
  await world.ok(recordPlan(world, thread, world.writePlan(thread)));
  const others = RUN_OUTCOMES.filter(
    (outcome) => !['package-planned', 'no-pull-request'].includes(outcome),
  );
  assert.ok(others.length > 0);
  for (const outcome of others) {
    const refused = await world.close(thread.runId, outcome, { pullRequest: 5 });
    assert.equal(refused.ok, false, outcome);
  }
  const numbered = await world.close(thread.runId, 'package-planned', { pullRequest: 5 });
  assert.equal(numbered.error?.code, 'INVALID_INPUT', JSON.stringify(numbered));
  await world.ok(world.close(thread.runId, 'package-planned'));
  const stored = world.ledger(thread.runId);
  assert.equal(stored.outcome, 'package-planned');
  assert.equal(Object.hasOwn(stored, 'pullRequest'), false);
  assert.deepEqual(ledgerRemoval(stored, undefined), {
    removable: true,
    reason: 'package-planned',
  });
  for (const [label, change] of [
    ['with a number', { pullRequest: 5 }],
    ['without a plan', { packagePlan: undefined }],
    ['with a blocker', { blockers: [{ kind: 'concept-boundary' }] }],
    ['other source', { source: { kind: 'issue', issue: 1 } }],
    ['delivered package', { outcome: 'pull-request', pullRequest: 5 }],
  ]) {
    assert.equal(ledgerRemoval({ ...stored, ...change }, 'merged').reason, 'ledger-invalid', label);
  }
});

test('package-planned is refused with a blocker and for every other source', async (t) => {
  const world = await openPackageRun(t);
  const thread = await world.startThread(1);
  await world.ok(recordPlan(world, thread, world.writePlan(thread)));
  await world.ok(
    world.autopilot('blocker-record', {
      cwd: world.repo,
      runId: thread.runId,
      kind: 'concept-boundary',
      summary: 'Outside the concept.',
    }),
  );
  const blocked = await world.close(thread.runId, 'package-planned');
  assert.equal(blocked.ok, false, JSON.stringify(blocked));
  await world.ok(world.close(thread.runId, 'no-pull-request'));

  const root = repository(t);
  const issue = await init(root);
  const plan = await init(root, {
    source: { kind: 'plan', planPath: 'docs/plan/x.md', planSha256: SHA },
  });
  for (const runId of [issue, plan]) {
    const refused = await closeRun(root, runId, 'package-planned');
    assert.equal(refused.error?.code, 'INVALID_INPUT', JSON.stringify(refused));
    const record = await op('package-plan-record', {
      cwd: root,
      runId,
      checkout: root,
      planPath: 'docs/plan/x.md',
      planSha256: SHA,
      existingWeakness: 'none',
      verdict: 'within-concept',
      reason: 'x',
    });
    assert.equal(record.error?.code, 'INVALID_INPUT', JSON.stringify(record));
  }
});

test('an implement dispatch starts only a plan run of the collected plan', async (t) => {
  const { world, planning, dispatchId, checkout } = await implementDispatch(t);
  const start = (source) =>
    world.autopilot('run-init', world.initInput({ checkout, dispatchId, source }));
  const refusals = {
    'other plan path': planSource({ ...planning, planPath: 'docs/plan/2026-12-28-other.md' }),
    'other plan hash': planSource({ ...planning, planSha256: SHA }),
    'planning source': { kind: 'concept-package', repository: packageRun.REPOSITORY },
    'issue source': { kind: 'issue', issue: 42, repository: packageRun.REPOSITORY },
  };
  for (const [label, source] of Object.entries(refusals)) {
    const refused = await start(source);
    assert.equal(refused.ok, false, label);
    assert.equal(world.receipt(dispatchId), null, label);
    assert.deepEqual(claimFilesOf(world), [], label);
    assert.equal(world.ledgers().length, 1, label);
  }
  const data = await world.ok(start(planSource(planning)));
  assert.deepEqual(data.conceptRun, { conceptRunId: world.conceptRunId, package: 1 });
  assert.equal(claimFilesOf(world).length, 1);
  assert.equal(world.receipt(dispatchId).autopilotRunId, data.runId);
  const checked = await world.ok(runCheck(world, data.runId));
  assert.deepEqual(checked.conceptRun, data.conceptRun);

  // A plan dispatch does not start an implementation.
  const second = await world.ok(world.dispatch(3));
  const wrongStage = await world.autopilot(
    'run-init',
    world.initInput({
      checkout: world.worktree(),
      number: 3,
      dispatchId: second.dispatchId,
      source: planSource(planning),
    }),
  );
  assert.equal(wrongStage.error?.code, 'DISPATCH_INVALID', JSON.stringify(wrongStage));
  assert.equal(world.receipt(second.dispatchId), null);
});

test('a held implementation claim leaves the dispatch unused', async (t) => {
  const { world, planning, dispatchId, checkout } = await implementDispatch(t);
  await init(world.repo, { source: planSource(planning) });
  const held = await world.autopilot(
    'run-init',
    world.initInput({ checkout, dispatchId, source: planSource(planning) }),
  );
  assert.equal(held.error?.code, 'IMPLEMENTATION_CLAIMED', JSON.stringify(held));
  assert.equal(world.receipt(dispatchId), null);
});

test('a dispatch refused after the claim releases that claim again', async (t) => {
  const { world, planning, dispatchId, checkout } = await implementDispatch(t);
  const ledgers = world.ledgers().length;
  let raced = false;
  // The observer gives the dispatch up after the check and after the claim: the clock is read
  // once more right before the receipt is created.
  const now = () => {
    if (!raced && claimFilesOf(world).length > 0) {
      raced = true;
      mkdirSync(dirname(world.receiptPath(dispatchId)), { recursive: true });
      writeFileSync(
        world.receiptPath(dispatchId),
        `${JSON.stringify({
          schemaVersion: 1,
          dispatchId,
          state: 'revoked',
          time: '2026-12-28T09:00:00.000Z',
        })}\n`,
      );
    }
    return world.clock;
  };
  const refused = await world.autopilot(
    'run-init',
    world.initInput({ checkout, dispatchId, source: planSource(planning) }),
    { now },
  );
  assert.equal(raced, true);
  assert.equal(refused.error?.code, 'DISPATCH_USED', JSON.stringify(refused));
  assert.deepEqual(claimFilesOf(world), []);
  assert.equal(world.ledgers().length, ledgers);
});

test('run-init and the observer lost call leave one receipt and one valid outcome', async (t) => {
  for (const delayMs of [0, 0, 5, 20, 60]) {
    const world = await openPackageRun(t);
    const { dispatchId } = await world.launched(await world.ok(world.dispatch(1)));
    const input = world.initInput({ checkout: world.worktree(), dispatchId });
    const [started, collected] = await Promise.all([
      world.autopilot('run-init', input),
      new Promise((resolve) => setTimeout(resolve, delayMs)).then(() =>
        world.collect({ number: 1, dispatchId }, { threadEnded: true }),
      ),
    ]);
    const label = `${delayMs}: ${JSON.stringify([started, collected])}`;
    assert.equal(collected.ok, true, label);
    assert.equal(collected.data.result, 'lost', label);
    assert.deepEqual(readdirSync(dirname(world.receiptPath(dispatchId))), [`${dispatchId}.json`]);
    const receipt = world.receipt(dispatchId);
    if (started.ok) {
      assert.equal(receipt.state, 'used', label);
      assert.equal(receipt.autopilotRunId, started.data.runId, label);
      assert.equal((await runCheck(world, started.data.runId)).error?.code, 'RUN_NOT_OPEN', label);
    } else {
      assert.equal(started.error.code, 'DISPATCH_USED', label);
      assert.equal(receipt.state, 'revoked', label);
      assert.deepEqual(world.ledgers(), [], label);
    }
  }
});

test('ledger-prune keeps a package ledger until run-prune removed its concept run', async (t) => {
  const world = await openPackageRun(t);
  const planned = await world.planThread(1);
  const failed = await world.startThread(3);
  await world.ok(world.close(failed.runId, 'no-pull-request'));
  const runs = [{ runId: planned.runId }, { runId: failed.runId }];
  const retained = async (label, reason = 'concept-run-open') => {
    const listed = await world.ok(world.autopilot('ledger-list', { cwd: world.repo }));
    assert.deepEqual(
      listed.runs.map((run) => run.removal),
      [reason, reason],
      label,
    );
    const pruned = await world.ok(world.autopilot('ledger-prune', { cwd: world.repo, runs }));
    assert.deepEqual(
      pruned.items.map(({ result, reason }) => [result, reason]),
      [
        ['retained', reason],
        ['retained', reason],
      ],
      label,
    );
  };
  await retained('open run');
  const record = readFileSync(world.recordPath(), 'utf8');
  writeFileSync(world.recordPath(), '{ broken');
  await retained('unreadable record');
  writeFileSync(world.recordPath(), record);
  await world.ok(world.observe('close'));
  // The report of the run, and of a run that continues it, still reads these ledgers.
  await retained('closed run', 'concept-run-kept');
  assert.equal((await world.ok(world.run('run-prune'))).result, 'removed');
  const pruned = await world.ok(world.autopilot('ledger-prune', { cwd: world.repo, runs }));
  assert.deepEqual(
    pruned.items.map(({ result, reason }) => [result, reason]),
    [
      ['removed', 'package-planned'],
      ['removed', 'no-pull-request'],
    ],
  );
});

// ---------------------------------------------------------------------------------------------
// The result of a concept run's implementation, and the end of a dead thread

const clearDecision = () =>
  decision([
    ['A', 9],
    ['B', 4],
    ['C', 3],
  ]);

async function implementing(t) {
  const world = await openPackageRun(t);
  await world.plannedPackage(1);
  return { world, thread: await world.startImplementation(1) };
}

test('package-result-record needs the gate, the archived plan and the verified head', async (t) => {
  const { world, thread } = await implementing(t);
  const headOid = 'a'.repeat(40);
  const early = await world.recordResult({ ...thread, headOid });
  assert.equal(early.error?.code, 'INVALID_STATE', JSON.stringify(early));
  const delivered = await world.deliverImplementation(thread);
  const other = await world.recordResult({ ...delivered, headOid });
  assert.equal(other.error?.code, 'HEAD_NOT_VERIFIED', JSON.stringify(other));
  for (const overrides of [
    { notes: Array.from({ length: 21 }, () => 'x') },
    { notes: ['x'.repeat(501)] },
    { notes: [' '] },
    { branch: '-bad' },
    { headOid: 'short' },
  ]) {
    const refused = await world.recordResult(delivered, overrides);
    assert.equal(refused.error?.code, 'INVALID_INPUT', JSON.stringify([overrides, refused]));
  }
  assert.equal(world.ledger(thread.runId).packageResult, undefined);
  const unrecorded = await world.close(thread.runId, 'package-implemented');
  assert.equal(unrecorded.error?.code, 'INVALID_INPUT', JSON.stringify(unrecorded));

  const notes = Array.from({ length: 20 }, () => 'x'.repeat(500));
  await world.ok(world.recordResult(delivered, { notes: ['First.'] }));
  await world.ok(world.recordResult(delivered, { notes }));
  const read = await readPackageLedger({ cwd: world.repo, runId: thread.runId }, world.deps());
  assert.deepEqual(read.result, { branch: thread.branch, headOid: delivered.headOid, notes });
  assert.deepEqual(read.decisions, []);
  assert.equal(read.securityStop, null);
});

const recordDecision = (world, runId, record) =>
  world.ok(world.autopilot('decision-record', { cwd: world.repo, runId, record }));

// Invariant: a missing or wrong decision record is refused before the pre-delivery gate fixes a head,
// without a trace in the ledger, so one more commit of the archived plan still delivers the package.
// Once the gate continued, no other head passes.
test('the pre-delivery gate refuses an unrecorded decision before it fixes the head', async (t) => {
  const cases = [
    { label: 'no decision', before: 0, after: 0, details: { reason: 'record-missing' } },
    { label: 'record missing', before: 1, after: 0, details: { reason: 'record-missing' } },
    {
      label: 'record outdated',
      record: true,
      before: 1,
      after: 1,
      details: { reason: 'different', missing: ['1-D2'], unexpected: [], different: [] },
    },
  ];
  for (const { label, record = false, before, after, details } of cases) {
    const { world, thread } = await implementing(t);
    const { checkout, runId } = thread;
    for (let count = 0; count < before; count += 1) {
      await recordDecision(world, runId, clearDecision());
    }
    const bare = await world.archiveImplementation(thread, undefined, { record });
    for (let count = 0; count < after; count += 1) {
      await recordDecision(world, runId, clearDecision());
    }
    const stored = JSON.stringify(world.ledger(runId));
    const refused = await world.preDeliveryGate(bare);
    assert.equal(
      refused.error?.code,
      'DECISIONS_NOT_RECORDED',
      `${label}: ${refused.data?.result}`,
    );
    assert.deepEqual(refused.error.details, { archivePath: bare.archivePath, ...details }, label);
    assert.equal(JSON.stringify(world.ledger(runId)), stored, label);

    await world.ok(world.recordDecisions(thread, bare.archivePath));
    git(checkout, 'commit', '-q', '-m', 'record decisions', '--', bare.archivePath);
    const repaired = { ...bare, headOid: git(checkout, 'rev-parse', 'HEAD') };
    assert.equal((await world.ok(world.preDeliveryGate(repaired))).result, 'continue', label);
    const other = await world.preDeliveryGate(bare);
    assert.equal(other.error?.code, 'INVALID_STATE', label);
    assert.equal(
      (await world.recordResult(bare)).error?.code,
      'HEAD_NOT_VERIFIED',
      `${label}: the refused head stays undelivered`,
    );
    await world.ok(world.recordResult(repaired));
    await world.ok(world.close(runId, 'package-implemented'));
  }
});

// Invariant: the gate reads the decision record from the archived plan, so without a recorded archive
// path it fixes no head.
test('the pre-delivery gate of a concept run needs the archived plan of delivery-record', async (t) => {
  const { root, runId } = await conceptRun(t);
  assert.equal((await entryGate(root, runId)).data.result, 'continue');
  const head = await deliveryCommit(root, runId);
  const early = await preDeliveryGate(root, runId, head);
  assert.equal(early.error?.code, 'INVALID_STATE', JSON.stringify(early));
  assert.equal(ledger(root, runId).intentGate, undefined);
  await op('delivery-record', { cwd: root, runId, archivePath: PACKAGE_ARCHIVE });
  assert.equal((await preDeliveryGate(root, runId, head)).data?.result, 'continue');
});

// Invariant: a finished package never misses a later decision: it takes the result back, and only
// bookkeeping, which has no ID, leaves it.
test('a later decision with an ID removes the recorded package result', async (t) => {
  const { world, thread } = await implementing(t);
  await recordDecision(world, thread.runId, clearDecision());
  const done = await world.deliverImplementation(thread);
  await world.ok(world.recordResult(done));
  await recordDecision(world, thread.runId, { ...clearDecision(), site: 'S-INC' });
  assert.equal(world.ledger(thread.runId).packageResult.headOid, done.headOid);
  await world.ok(world.recordResult(done));

  await recordDecision(world, thread.runId, clearDecision());
  assert.equal(world.ledger(thread.runId).packageResult, undefined);
  const late = await world.recordResult(done);
  assert.equal(late.error?.code, 'DECISIONS_NOT_RECORDED', JSON.stringify(late));
  assert.equal(late.error.details.reason, 'different');
  assert.deepEqual(late.error.details.missing, ['1-D2']);
});

// Invariant: only a concept run keeps more of a clear decision, so ledger and appendix of every other
// run stay as they were.
test('a concept run keeps all options and the strongest alternative of a clear decision', async (t) => {
  const { world, thread } = await implementing(t);
  await recordDecision(world, thread.runId, clearDecision());
  const [kept] = world.ledger(thread.runId).decisions;
  assert.equal(kept.classification, 'silent');
  assert.deepEqual(kept.options, [
    { label: 'A', score: 9 },
    { label: 'B', score: 4 },
    { label: 'C', score: 3 },
  ]);
  assert.deepEqual(kept.alternatives, [{ label: 'B', score: 4, reason: 'B reason' }]);

  const root = repository(t);
  const runId = await init(root);
  const answer = await op('decision-record', { cwd: root, runId, record: clearDecision() });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(Object.hasOwn(answer.data, 'options'), false);
  const ledger = JSON.parse(readFileSync(join(root, AUTOPILOT_DIR, runId, 'run.json'), 'utf8'));
  const { recordedAt: _recordedAt, ...ordinary } = ledger.decisions[0];
  assert.equal(
    JSON.stringify(ordinary),
    JSON.stringify({
      site: 'S-CLR',
      question: 'Which storage layout should the cache use?',
      classification: 'silent',
      tieResolved: false,
      winner: { label: 'A', score: 9, reason: 'A reason' },
      alternatives: [],
    }),
  );
});

test('kept options put the winner of a tie first and show its second round', () => {
  const { options } = classifyDecision(
    {
      ...decision([
        ['A', 7],
        ['B', 7],
        ['C', 2],
      ]),
      tieScores: [
        { label: 'A', score: 5, reason: 'x' },
        { label: 'B', score: 6, reason: 'y' },
      ],
    },
    DECISION_CAP,
    { keepOptions: true },
  );
  assert.deepEqual(options, [
    { label: 'B', score: 7, rescore: 6 },
    { label: 'A', score: 7, rescore: 5 },
    { label: 'C', score: 2 },
  ]);
});

test('package-result-record belongs to the implementation of a concept run only', async (t) => {
  const world = await openPackageRun(t);
  const planning = await world.startThread(1);
  const result = { branch: 'x', headOid: world.head };
  const refused = await world.recordResult({ runId: planning.runId, ...result });
  assert.equal(refused.error?.code, 'INVALID_STATE', JSON.stringify(refused));
  const root = repository(t);
  const plain = await op('package-result-record', {
    cwd: root,
    runId: await init(root),
    ...result,
    notes: [],
  });
  assert.equal(plain.error?.code, 'INVALID_STATE', JSON.stringify(plain));
});

test('a dispatched implementation closes as implemented or without a pull request', async (t) => {
  const { world, thread } = await implementing(t);
  const refusedClose = async (outcome, extra) => {
    const refused = await world.close(thread.runId, outcome, extra);
    assert.equal(refused.error?.code, 'INVALID_INPUT', `${outcome}: ${JSON.stringify(refused)}`);
  };
  await refusedClose('package-planned');
  await refusedClose('package-lost');
  await refusedClose('pull-request', { pullRequest: 5 });
  await world.ok(world.recordResult(await world.deliverImplementation(thread)));
  await refusedClose('package-implemented', { pullRequest: 5 });
  await world.ok(world.close(thread.runId, 'package-implemented'));
  assert.deepEqual(claimFilesOf(world), []);

  const root = repository(t);
  const runId = await init(root);
  for (const outcome of ['package-implemented', 'package-lost']) {
    const refused = await closeRun(root, runId, outcome);
    assert.equal(refused.error?.code, 'INVALID_INPUT', JSON.stringify(refused));
  }
});

test('a blocker after the recorded result keeps the package from closing as implemented', async (t) => {
  const { world, thread } = await implementing(t);
  await world.ok(world.recordResult(await world.deliverImplementation(thread)));
  await world.ok(
    world.autopilot('blocker-record', {
      cwd: world.repo,
      runId: thread.runId,
      kind: 'concept-boundary',
      summary: 'It needs a non-goal.',
    }),
  );
  const refused = await world.close(thread.runId, 'package-implemented');
  assert.equal(refused.ok, false, JSON.stringify(refused));
  await world.ok(world.close(thread.runId, 'no-pull-request'));
});

test('readPackageLedger keeps local-only text back and names a security stop first', async (t) => {
  const { world, thread } = await implementing(t);
  const localOnly = { reportPath: '.effective-flow/private.md', findingId: 'S1' };
  const block = (kind, extra) =>
    world.ok(
      world.autopilot('blocker-record', { cwd: world.repo, runId: thread.runId, kind, ...extra }),
    );
  await block('security', { localOnly });
  await block('concept-boundary', { summary: 'Later.' });
  const read = () => readPackageLedger({ cwd: world.repo, runId: thread.runId }, world.deps());
  const { securityStop, blocker } = await read();
  assert.deepEqual(securityStop, { localOnly });
  assert.deepEqual(blocker, {
    kind: 'security',
    summary: 'The implementation run stopped: security.',
  });
  // A closed ledger that contradicts itself still stops the run.
  await world.ok(world.close(thread.runId, 'no-pull-request'));
  const target = join(world.ledgerDir, thread.runId, 'run.json');
  writeFileSync(
    target,
    JSON.stringify({ ...world.ledger(thread.runId), outcome: 'package-implemented' }),
  );
  assert.deepEqual(await read(), { state: 'invalid', securityStop: { localOnly } });
});

test('settlePackageLedger closes only the ledger of its dispatch and repeats itself', async (t) => {
  const { world, thread } = await implementing(t);
  const input = {
    cwd: world.repo,
    conceptRunId: world.conceptRunId,
    package: 1,
    dispatchId: thread.dispatchId,
    runId: thread.runId,
    repository: packageRun.REPOSITORY,
    planPath: thread.planPath,
    since: '2026-12-28T00:00:00.000Z',
  };
  const settle = (extra = {}) => settlePackageLedger({ ...input, ...extra }, world.deps());
  // A receipt that names the ledger of another dispatch frees nothing of that one.
  const foreign = await settle({ dispatchId: 'pd-00000000000000aa', runId: undefined });
  assert.equal(foreign.claim, 'other-run');
  assert.equal(world.ledger(thread.runId).status, 'open');
  assert.deepEqual(await settle(), { ledger: 'closed', claim: 'released', securityStop: null });
  const closed = readFileSync(join(world.ledgerDir, thread.runId, 'run.json'), 'utf8');
  assert.equal(world.ledger(thread.runId).outcome, 'package-lost');
  assert.deepEqual(await settle(), { ledger: 'closed', claim: 'none', securityStop: null });
  assert.equal(readFileSync(join(world.ledgerDir, thread.runId, 'run.json'), 'utf8'), closed);
  // The lost ledger is a consistent closed one, so `cleanup` can judge it.
  const { state, outcome } = await readPackageLedger(
    { cwd: world.repo, runId: thread.runId },
    world.deps(),
  );
  assert.deepEqual([state, outcome], ['closed', 'package-lost']);
});

// ---------------------------------------------------------------------------------------------
// Wait record of a concept run thread

const waitRecord = (world, runId, input) =>
  world.autopilot('wait-record', { cwd: world.repo, runId, ...input });
const packageLedgerOf = (world, runId) =>
  readPackageLedger({ cwd: world.repo, runId }, world.deps());
const isoAt = (ms) => new Date(ms).toISOString();

async function waitingThread(t) {
  const world = await openPackageRun(t);
  const thread = await world.startThread(1);
  return { world, thread };
}

test('the wait constants keep ten minutes of reserve and twelve hours of holds', () => {
  assert.deepEqual([...WAIT_KINDS], ['gate', 'capacity', 'none']);
  assert.deepEqual([...WAITING_FOR], ['capacity']);
  assert.equal(MAX_WAIT_MINUTES, 120);
  assert.equal(WAIT_RESERVE_MS, 10 * 60 * 1000);
  assert.equal(MAX_HOLD_MS, 12 * 60 * 60 * 1000);
});

// Invariant: the recorded wait ends ten minutes after its stated length, the next call replaces it
// and `none` removes it, so a waking thread never looks ended and an old wait never stays.
test('wait-record stores, replaces and removes the wait with its reserve', async (t) => {
  const { world, thread } = await waitingThread(t);
  const empty = await packageLedgerOf(world, thread.runId);
  assert.deepEqual([empty.wait, empty.heldSince, empty.waitingFor], [null, null, null]);

  const start = world.clock;
  const gateWait = await world.ok(waitRecord(world, thread.runId, { kind: 'gate', minutes: 35 }));
  assert.deepEqual(gateWait, {
    recorded: true,
    wait: { kind: 'gate', since: isoAt(start), until: isoAt(start + 45 * 60 * 1000) },
    heldSince: null,
  });
  assert.deepEqual(world.ledger(thread.runId).wait, gateWait.wait);
  assert.deepEqual((await packageLedgerOf(world, thread.runId)).wait, gateWait.wait);

  world.clock += 60 * 1000;
  const held = await world.ok(waitRecord(world, thread.runId, { kind: 'capacity', minutes: 30 }));
  assert.deepEqual(held.wait, {
    kind: 'capacity',
    since: isoAt(world.clock),
    until: isoAt(world.clock + 40 * 60 * 1000),
  });
  assert.equal(held.heldSince, isoAt(world.clock));
  assert.deepEqual(world.ledger(thread.runId).wait, held.wait);

  const ended = await world.ok(waitRecord(world, thread.runId, { kind: 'none' }));
  assert.deepEqual(ended, { recorded: true, wait: null, heldSince: held.heldSince });
  assert.equal(Object.hasOwn(world.ledger(thread.runId), 'wait'), false);
  assert.equal((await packageLedgerOf(world, thread.runId)).heldSince, held.heldSince);
});

test('wait-record takes a whole number of minutes from 1 to 120, and none for no wait', async (t) => {
  const { world, thread } = await waitingThread(t);
  for (const minutes of [1, 120]) {
    const data = await world.ok(waitRecord(world, thread.runId, { kind: 'gate', minutes }));
    assert.equal(
      Date.parse(data.wait.until) - Date.parse(data.wait.since),
      minutes * 60 * 1000 + WAIT_RESERVE_MS,
    );
  }
  const before = world.snapshot();
  const refused = [];
  for (const kind of ['gate', 'capacity']) {
    for (const minutes of [undefined, 0, 121, 1.5, -1, '30', null]) {
      refused.push({ kind, ...(minutes === undefined ? {} : { minutes }) });
    }
  }
  refused.push(
    { kind: 'none', minutes: 30 },
    { kind: 'sleep', minutes: 30 },
    { minutes: 30 },
    { kind: 'gate', minutes: 30, extra: 1 },
  );
  for (const input of refused) {
    const envelope = await waitRecord(world, thread.runId, input);
    assert.equal(envelope.error?.code, 'INVALID_INPUT', JSON.stringify([input, envelope]));
    assert.equal(exitCodeFor(envelope), 2);
  }
  assert.deepEqual(world.snapshot(), before);
});

// Invariant: only the thread of an open concept run records a wait, in its own open ledger.
test('wait-record is refused without an open concept run', async (t) => {
  const { world, thread } = await waitingThread(t);
  const assertCode = async (runId, code, exit, label) => {
    const before = world.snapshot();
    for (const input of [{ kind: 'gate', minutes: 5 }, { kind: 'none' }]) {
      const envelope = await waitRecord(world, runId, input);
      assert.equal(envelope.error?.code, code, `${label}: ${JSON.stringify(envelope)}`);
      assert.equal(exitCodeFor(envelope), exit, label);
    }
    assert.deepEqual(world.snapshot(), before, label);
  };
  const { runId: ordinary } = await world.ok(
    world.autopilot('run-init', {
      cwd: world.repo,
      source: { kind: 'issue', issue: 42, repository: packageRun.REPOSITORY },
      visibility: 'private',
      language: 'en',
    }),
  );
  await assertCode(ordinary, 'INVALID_STATE', 1, 'ledger without conceptRun');
  await assertCode('ap-20261228T090000Z-00000000', 'RUN_NOT_OPEN', 2, 'missing run');
  await assertCode('../escape', 'RUN_NOT_OPEN', 2, 'bad run id');
  const second = await world.startThread(3);
  await world.ok(world.close(second.runId, 'no-pull-request'));
  await assertCode(second.runId, 'RUN_NOT_OPEN', 2, 'closed ledger');
  await world.ok(world.observe('close'));
  await assertCode(thread.runId, 'RUN_NOT_OPEN', 2, 'closed concept run');
});

// Invariant: the twelve hours count from the run's first hold and nothing resets them.
test('heldSince never changes and a hold more than twelve hours later is HOLD_LIMIT', async (t) => {
  const { world, thread } = await waitingThread(t);
  const first = world.clock;
  const hold = () => waitRecord(world, thread.runId, { kind: 'capacity', minutes: 30 });
  assert.equal((await world.ok(hold())).heldSince, isoAt(first));
  for (const input of [{ kind: 'gate', minutes: 60 }, { kind: 'none' }]) {
    world.clock += 60 * 1000;
    assert.equal((await world.ok(waitRecord(world, thread.runId, input))).heldSince, isoAt(first));
  }
  world.clock = first + MAX_HOLD_MS;
  const last = await world.ok(hold());
  assert.equal(last.heldSince, isoAt(first), 'exactly twelve hours after the first hold');

  world.clock = first + MAX_HOLD_MS + 1;
  const before = world.snapshot();
  const refused = await hold();
  assert.equal(refused.error?.code, 'HOLD_LIMIT', JSON.stringify(refused));
  assert.equal(refused.error.details.heldSince, isoAt(first));
  assert.equal(exitCodeFor(refused), 1);
  assert.deepEqual(world.snapshot(), before, 'nothing is recorded');

  // The limit binds holds only; the thread still records a check and its end.
  const late = await world.ok(waitRecord(world, thread.runId, { kind: 'gate', minutes: 5 }));
  assert.equal(late.heldSince, isoAt(first));
  await world.ok(waitRecord(world, thread.runId, { kind: 'none' }));
  assert.equal((await hold()).error?.code, 'HOLD_LIMIT');
});

test('a ledger with a malformed wait field is refused', async (t) => {
  const { world, thread } = await waitingThread(t);
  await world.ok(waitRecord(world, thread.runId, { kind: 'gate', minutes: 5 }));
  const target = join(world.ledgerDir, thread.runId, 'run.json');
  const good = world.ledger(thread.runId);
  for (const [label, change] of Object.entries({
    kind: { wait: { ...good.wait, kind: 'none' } },
    since: { wait: { ...good.wait, since: 'soon' } },
    until: { wait: { ...good.wait, until: undefined } },
    heldSince: { heldSince: 5 },
    waitingFor: { waitingFor: 'capacity' },
  })) {
    writeFileSync(target, JSON.stringify({ ...good, ...change }));
    const checked = await runCheck(world, thread.runId);
    assert.equal(checked.error?.code, 'LEDGER_INVALID', `${label}: ${JSON.stringify(checked)}`);
    assert.equal((await packageLedgerOf(world, thread.runId)).state, 'invalid', label);
  }
});

// Invariant: a closed ledger waits for nothing, keeps when it first held, and says that it closed for
// missing capacity, which only a concept run's thread without a pull request may say.
test('run-close removes the wait and records waitingFor only for a concept run', async (t) => {
  const { world, thread } = await waitingThread(t);
  const { heldSince } = await world.ok(
    waitRecord(world, thread.runId, { kind: 'capacity', minutes: 30 }),
  );
  const closeWith = (runId, outcome, extra) =>
    world.autopilot('run-close', { cwd: world.repo, runId, outcome, ...extra });
  // With a recorded plan `package-planned` would close without the guard.
  const plan = world.writePlan(thread);
  await world.ok(recordPlan(world, thread, plan));
  const before = world.snapshot();
  for (const [outcome, extra, message] of [
    ['package-planned', {}, /waitingFor is allowed only with no-pull-request/],
    ['pull-request', { pullRequest: 7 }, /waitingFor is allowed only with no-pull-request/],
    ['no-pull-request', { waitingFor: 'time' }, /waitingFor/],
    ['no-pull-request', { waitingFor: null }, /waitingFor/],
  ]) {
    const refused = await closeWith(thread.runId, outcome, { waitingFor: 'capacity', ...extra });
    const label = JSON.stringify([outcome, extra, refused]);
    assert.equal(refused.error?.code, 'INVALID_INPUT', label);
    assert.match(refused.error.message, message, label);
  }
  assert.deepEqual(world.snapshot(), before, 'nothing closed');

  const closed = await world.ok(
    closeWith(thread.runId, 'no-pull-request', { waitingFor: 'capacity' }),
  );
  assert.equal(closed.waitingFor, 'capacity');
  assert.equal(Object.hasOwn(world.ledger(thread.runId), 'wait'), false);
  const read = await packageLedgerOf(world, thread.runId);
  assert.deepEqual(
    [read.state, read.wait, read.heldSince, read.waitingFor],
    ['closed', null, heldSince, 'capacity'],
  );

  const plain = await world.startThread(3);
  await world.ok(waitRecord(world, plain.runId, { kind: 'gate', minutes: 30 }));
  const without = await world.ok(closeWith(plain.runId, 'no-pull-request'));
  assert.equal(Object.hasOwn(without, 'waitingFor'), false);
  const plainRead = await packageLedgerOf(world, plain.runId);
  assert.deepEqual([plainRead.wait, plainRead.waitingFor], [null, null]);

  const { runId: ordinary } = await world.ok(
    world.autopilot('run-init', {
      cwd: world.repo,
      source: { kind: 'issue', issue: 42, repository: packageRun.REPOSITORY },
      visibility: 'private',
      language: 'en',
    }),
  );
  const refused = await closeWith(ordinary, 'no-pull-request', { waitingFor: 'capacity' });
  assert.equal(refused.error?.code, 'INVALID_INPUT', JSON.stringify(refused));
  assert.match(refused.error.message, /waitingFor is allowed only in a concept run/);
  assert.equal(world.ledger(ordinary).status, 'open');
});
