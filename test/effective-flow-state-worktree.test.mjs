// Tests of the runtime-state helper's worktree-lifecycle and cleanup operations: the closed key
// sets, the record schema, the pure eligibility evaluator, item digests and decisions, every
// lifecycle transition, `record-init` per purpose, claim-remove-reconcile with injected runner,
// filesystem, clock and signals, and `cleanup plan` / `cleanup apply` selection by digest. Git-backed
// cases that need real branch histories (the patch-id proof, legacy guards) live in
// `effective-flow-state-git.test.mjs`.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import {
  lstat as lstatPath,
  mkdir as makeDirectory,
  open as openPath,
  rename as renamePath,
  rmdir,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import {
  OPERATION_KEYS,
  STATE_OPERATIONS,
  exitCodeFor,
} from '../src/scripts/effective-flow-state-core.mjs';
import {
  CLAIM_KEYS,
  DEFAULT_DEADLINE_MS,
  ELIGIBILITY_CONDITIONS,
  ITEM_FLOOR_MS,
  PROSE_BASH_TIMEOUT_MS,
  RECONCILE_RESERVE_MS,
  RECORD_KEYS,
  RECORD_STATUSES,
  TRANSITIONS,
  BLOCKERS,
  CLAIMABLE_STATUSES,
  INVALID_RECORD_TERMINAL_STATUSES,
  MAX_RECORD_IDS,
  MERGE_GATE_RELEASE_STATUSES,
  SUPERSEDED_PLAN_PROOF,
  SUPERSEDED_PLAN_REASONS,
  assessEligibility,
  canonicalJson,
  evaluateEligibility,
  itemDigest,
  parseWorktreeList,
  recordProblem,
  requireDecisions,
} from '../src/scripts/effective-flow-state-worktree-core.mjs';
import { main } from '../src/scripts/effective-flow-state.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import { unreachableRunner } from './support/state-helper-fixtures.mjs';
import {
  GIT_ENV,
  SESSION,
  addWorktree,
  baseDir,
  call,
  expectError,
  expectOk,
  expectOutcome,
  git,
  initialized,
  legacyRecord,
  lockFile,
  makeRecord,
  moveTo,
  readRecord,
  recordFile,
  repository,
  requiredPath,
  writeRecordFile,
} from './support/worktree-fixtures.mjs';
import {
  append,
  commitGroup,
  delivery,
  initInput,
  ledgerFile,
} from './support/ledger-fixtures.mjs';

const WORKTREE_OPERATIONS = Object.freeze([
  'worktree record-init',
  'worktree transition',
  'worktree inspect',
  'worktree remove',
  'cleanup plan',
  'cleanup apply',
]);

// A runner that answers one git call itself when `intercept(args)` returns a result.
function interceptingRunner(intercept) {
  const real = createProcessRunner();
  const calls = [];
  const runner = async (request) => {
    const args = request.args.slice(2);
    calls.push(args);
    const answer = await intercept(args, request);
    return answer ?? real(request);
  };
  return { runner, calls };
}

function lockDirs(root) {
  const dir = join(root, '.effective-flow', 'worktree-runs');
  return existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.lock')) : [];
}

// ---------------------------------------------------------------------------------------------
// Closed key sets

// Invariant: the six operations take exactly the key sets of the plan, `cwd` included, and an
// unknown key is refused before any git call.
test('the six operations have the planned closed key sets and refuse unknown keys before git', async () => {
  assert.deepEqual(
    STATE_OPERATIONS.filter((operation) => WORKTREE_OPERATIONS.includes(operation)),
    [...WORKTREE_OPERATIONS],
  );
  assert.deepEqual(
    Object.fromEntries(
      WORKTREE_OPERATIONS.map((operation) => [operation, [...OPERATION_KEYS[operation]]]),
    ),
    {
      'worktree record-init': ['cwd', 'executionRoot', 'record'],
      'worktree transition': [
        'cwd',
        'executionRoot',
        'recordId',
        'from',
        'to',
        'reason',
        'sessionId',
        'branch',
        'workflow',
        'fetchedHeadOid',
        'release',
        'adoption',
        'visibility',
        'ownerEnded',
        'expectedSessionId',
      ],
      'worktree inspect': ['cwd', 'executionRoot', 'sessionId'],
      'worktree remove': [
        'cwd',
        'executionRoot',
        'sessionId',
        'recordIds',
        'integrationRoot',
        'publishedPlans',
        'integratedInto',
      ],
      'cleanup plan': ['cwd', 'executionRoot', 'decisions'],
      'cleanup apply': ['cwd', 'executionRoot', 'decisions', 'items'],
    },
  );
  for (const operation of WORKTREE_OPERATIONS) {
    const { executeOperation } = await import('../src/scripts/effective-flow-state-core.mjs');
    const envelope = await executeOperation(
      operation,
      { cwd: '/tmp', executionRoot: '/tmp', extra: true },
      { runner: unreachableRunner() },
    );
    assert.equal(
      envelope.error?.code,
      'INVALID_INPUT',
      `${operation}: ${JSON.stringify(envelope)}`,
    );
    assert.match(envelope.error.message, /unknown input field: extra/);
  }
});

// Invariant: an extra argv token is refused before stdin is read, so an allowlisted prefix cannot
// be widened into a destructive call.
test('CLI: a worktree or cleanup operation with an extra argv token never reads stdin', async () => {
  for (const argv of [
    ['worktree', 'remove', 'x'],
    ['cleanup', 'apply', '--force'],
    ['worktree', 'inspect', '{}'],
  ]) {
    const io = {
      stdout: { write: () => {} },
      stderr: { write: () => {} },
      stdin: {
        [Symbol.asyncIterator]() {
          throw new Error('stdin must not be read');
        },
      },
      setExitCode: (code) => (io.exitCode = code),
    };
    const envelope = await main(argv, io);
    assert.equal(envelope.error.code, 'INVALID_INPUT');
    assert.equal(io.exitCode, 2);
  }
});

// Invariant: every new outcome is an outcome (exit 4) and has a CLI message line.
test('CLI: a worktree outcome prints its message and exits 4', async (t) => {
  const root = repository(t);
  const lines = [];
  const io = {
    stdout: { write: () => {} },
    stderr: { write: (line) => lines.push(line) },
    input: {
      cwd: root,
      executionRoot: root,
      recordId: 'record-1',
      from: 'cleanup-ready',
      to: 'active',
      reason: null,
      sessionId: SESSION,
      branch: 'x',
      workflow: 'build',
      fetchedHeadOid: '0'.repeat(40),
    },
    setExitCode: (code) => (io.exitCode = code),
  };
  const envelope = await main(['worktree', 'transition'], io);
  assert.equal(envelope.outcome.code, 'TRANSITION_INVALID');
  assert.equal(io.exitCode, 4);
  assert.match(lines.join(''), /^TRANSITION_INVALID: cleanup-ready -> active is not a valid/);
});

// ---------------------------------------------------------------------------------------------
// Record schema

// Invariant: the helper accepts exactly the version 1 key set `build-run-core.mjs` checks with
// `exact()`, plus the two claim keys only during `cleanup-in-progress`.
test('recordProblem accepts the exact v1 key set and refuses unknown, missing and claim keys', (t) => {
  const root = repository(t);
  const record = makeRecord(root, {
    worktreePath: requiredPath(root),
    branch: 'effective-flow/delivery/x',
    head: 'a'.repeat(40),
  });
  assert.deepEqual(Object.keys(record), [...RECORD_KEYS]);
  assert.equal(recordProblem(record), null);
  assert.equal(recordProblem({ ...record, extra: 1 }), 'unknown-key');
  const { reason, ...missing } = record;
  assert.equal(recordProblem(missing), 'missing-key');
  assert.equal(
    recordProblem({ ...record, cleanupRunId: 'x', claimedAt: record.createdAt }),
    'unknown-key',
  );
  assert.equal(
    recordProblem({
      ...record,
      status: 'cleanup-in-progress',
      cleanupRunId: 'cleanup-1',
      claimedAt: '2026-11-03T10:00:00Z',
    }),
    null,
  );
  assert.equal(recordProblem({ ...record, status: 'cleanup-in-progress' }), 'missing-key');
  assert.equal(recordProblem(record, 'other-id'), 'record-id-file-mismatch');
  assert.deepEqual(CLAIM_KEYS, ['cleanupRunId', 'claimedAt']);
});

// Invariant: `reason` is null for `active` and `cleanup-ready` and a non-empty string for
// `aborted`, `failed` and `cleanup-failed`; the policy is bound to the purpose.
test('recordProblem enforces reason per status and the purpose-policy binding', (t) => {
  const root = repository(t);
  const record = makeRecord(root, {
    worktreePath: requiredPath(root),
    branch: 'b',
    head: 'a'.repeat(40),
  });
  for (const status of ['active', 'cleanup-ready']) {
    assert.equal(recordProblem({ ...record, status, reason: null }), null);
    assert.equal(recordProblem({ ...record, status, reason: 'x' }), 'reason');
  }
  for (const status of ['aborted', 'failed', 'cleanup-failed']) {
    assert.equal(recordProblem({ ...record, status, reason: 'why' }), null);
    assert.equal(recordProblem({ ...record, status, reason: null }), 'reason');
    assert.equal(recordProblem({ ...record, status, reason: '  ' }), 'reason');
  }
  assert.equal(
    recordProblem({ ...record, branchPolicy: 'delete-after-integration' }),
    'branch-policy-purpose',
  );
  assert.equal(
    recordProblem({
      ...record,
      purpose: 'apply-review',
      receipt: { ...record.receipt, purpose: 'apply-review' },
    }),
    'branch-policy-purpose',
  );
  assert.equal(recordProblem({ ...record, ownership: 'harness-managed' }), 'ownership');
  assert.equal(recordProblem({ ...record, branch: '-x' }), 'branch');
  assert.equal(recordProblem({ ...record, schemaVersion: 2 }), 'schema-version');
});

// ---------------------------------------------------------------------------------------------
// Eligibility evaluator

const PASSING_FACTS = Object.freeze({
  schemaValid: true,
  ownershipCreated: true,
  status: 'cleanup-ready',
  receiptMatches: true,
  registrationCount: 1,
  linked: true,
  locked: false,
  prunable: false,
  directoryExists: true,
  commonDirMatches: true,
  headOnBranch: true,
  registrationOnBranch: true,
  branchTip: 'a'.repeat(40),
  registeredHead: 'a'.repeat(40),
  creationIsCommit: true,
  creationAncestor: true,
  clean: true,
  isMain: false,
  isExecutionRoot: false,
  foreignLock: false,
  foreignClaim: false,
});

// Invariant: the evaluator is one pure function over helper-derived facts that returns every
// failed condition; each of the nine conditions fails alone.
test('evaluateEligibility: each of the nine conditions fails alone', () => {
  assert.deepEqual(ELIGIBILITY_CONDITIONS, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(evaluateEligibility(PASSING_FACTS), []);
  assert.deepEqual(evaluateEligibility({ ...PASSING_FACTS, status: 'cleanup-failed' }), []);
  const table = [
    [1, { schemaValid: false }],
    [1, { ownershipCreated: false }],
    [1, { status: 'active' }],
    [1, { status: 'cleanup-in-progress' }],
    [2, { receiptMatches: false }],
    [3, { registrationCount: 0 }],
    [3, { registrationCount: 2 }],
    [3, { linked: false }],
    [4, { locked: true }],
    [4, { prunable: true }],
    [4, { directoryExists: false }],
    [4, { commonDirMatches: false }],
    [5, { headOnBranch: false }],
    [5, { registrationOnBranch: false }],
    [5, { branchTip: null, registeredHead: null }],
    [5, { registeredHead: 'b'.repeat(40) }],
    [6, { creationIsCommit: false }],
    [6, { creationAncestor: false }],
    [7, { clean: false }],
    [8, { isMain: true }],
    [8, { isExecutionRoot: true }],
    [9, { foreignLock: true }],
    [9, { foreignClaim: true }],
  ];
  for (const [condition, change] of table) {
    assert.deepEqual(
      evaluateEligibility({ ...PASSING_FACTS, ...change }),
      [condition],
      JSON.stringify(change),
    );
  }
  assert.deepEqual(
    evaluateEligibility({ ...PASSING_FACTS, status: 'active' }, { statuses: ['active'] }),
    [],
  );
  assert.deepEqual(
    evaluateEligibility({ ...PASSING_FACTS, clean: false, locked: true, isMain: true }),
    [4, 7, 8],
  );
});

// Invariant: for the removing callers only, condition 7 also fails on a skip-worktree or
// assume-unchanged index entry hiding bytes neither its index nor HEAD holds, and on such entries
// that cannot be established (`hiddenChanges` null); the other callers keep the clean status alone.
test('evaluateEligibility: hidden changes fail condition 7 of the removing callers only', () => {
  const passing = { ...PASSING_FACTS, quarantineRetained: false, ignoredEndpoints: [] };
  assert.deepEqual(evaluateEligibility({ ...passing, hiddenChanges: [] }, { removal: true }), []);
  for (const hiddenChanges of [['a.txt'], null]) {
    const facts = { ...passing, hiddenChanges };
    assert.deepEqual(evaluateEligibility(facts, { removal: true }), [7], String(hiddenChanges));
    assert.deepEqual(evaluateEligibility(facts), [], String(hiddenChanges));
  }
});

// ---------------------------------------------------------------------------------------------
// Digests and decisions

// Invariant: an item digest is stable under key order and sensitive to every bound field.
test('itemDigest is stable under key order and changes with every bound field', () => {
  const item = {
    kind: 'worktree',
    recordId: 'r',
    worktreePath: '/w',
    branch: 'b',
    tip: 'a'.repeat(40),
    branchPolicy: 'retain',
  };
  const reversed = Object.fromEntries(Object.entries(item).reverse());
  assert.equal(itemDigest(item), itemDigest(reversed));
  assert.equal(canonicalJson({ b: 1, a: [{ d: 1, c: 2 }] }), '{"a":[{"c":2,"d":1}],"b":1}');
  for (const key of Object.keys(item)) {
    assert.notEqual(itemDigest({ ...item, [key]: 'changed' }), itemDigest(item), key);
  }
  const legacy = { kind: 'legacyRuntimeDirectory', path: '.firmo', listing: [], decisions: {} };
  assert.notEqual(
    itemDigest(legacy),
    itemDigest({ ...legacy, decisions: { discardAll: true } }),
    'the decisions are part of the digest',
  );
});

// Invariant: decisions are a closed, validated, normalized shape.
test('requireDecisions validates and normalizes the carry-over decisions', () => {
  assert.deepEqual(requireDecisions(undefined), { discardAll: [], discard: [], config: {} });
  assert.deepEqual(
    requireDecisions({
      discardAll: ['.firmo', '.firmo'],
      discard: ['.sf-plugin/b', '.sf-plugin/a'],
      config: { '.effective-flow/config.json': 'complete' },
    }),
    {
      discardAll: ['.firmo'],
      discard: ['.sf-plugin/a', '.sf-plugin/b'],
      config: { '.effective-flow/config.json': 'complete' },
    },
  );
  for (const bad of [
    { other: [] },
    { discardAll: ['.effective-flow'] },
    { discard: ['.firmo'] },
    { discard: ['.firmo/../x'] },
    { discard: ['elsewhere/x'] },
    { config: { 'config.json': 'complete' } },
    { config: { '.firmo/config.json': 'kept' } },
  ]) {
    assert.throws(() => requireDecisions(bad), { code: 'INVALID_INPUT' }, JSON.stringify(bad));
  }
});

// Invariant: the porcelain list is parsed from NUL-delimited fields with every attribute.
test('parseWorktreeList reads NUL-delimited records with every attribute', () => {
  const list = parseWorktreeList(
    Buffer.from(
      'worktree /main\0HEAD aaa\0branch refs/heads/main\0\0' +
        'worktree /w one\0HEAD bbb\0detached\0locked reason here\0\0' +
        'worktree /w2\0HEAD ccc\0branch refs/heads/x\0prunable gitdir file points to non-existent location\0\0',
    ),
  );
  assert.deepEqual(
    list.map(({ path, head, branch, detached, locked, prunable }) => ({
      path,
      head,
      branch,
      detached,
      locked,
      prunable,
    })),
    [
      {
        path: '/main',
        head: 'aaa',
        branch: 'refs/heads/main',
        detached: false,
        locked: false,
        prunable: false,
      },
      { path: '/w one', head: 'bbb', branch: null, detached: true, locked: true, prunable: false },
      {
        path: '/w2',
        head: 'ccc',
        branch: 'refs/heads/x',
        detached: false,
        locked: false,
        prunable: true,
      },
    ],
  );
});

// ---------------------------------------------------------------------------------------------
// worktree transition

// Invariant: exactly the lifecycle table's transitions are accepted; each writes the status, the
// reason and `updatedAt` under the record lock and releases it.
test('transition: every valid transition writes and releases the lock', async (t) => {
  for (const [from, targets] of Object.entries(TRANSITIONS)) {
    for (const to of targets) {
      if (from !== 'active') continue;
      const root = repository(t);
      const { record } = await initialized(root);
      const reason = to === 'cleanup-ready' ? null : `stopped: ${to}`;
      const result = expectOk(
        await call(
          'worktree transition',
          {
            cwd: root,
            executionRoot: root,
            recordId: record.recordId,
            from,
            to,
            reason,
            sessionId: SESSION,
          },
          { now: () => Date.parse('2026-11-03T12:00:00Z') },
        ),
      );
      assert.equal(result.status, to);
      const written = readRecord(root);
      assert.equal(written.status, to);
      assert.equal(written.reason, reason);
      assert.equal(written.updatedAt, '2026-11-03T12:00:00Z');
      assert.equal(written.createdAt, record.createdAt);
      assert.deepEqual(lockDirs(root), []);
    }
  }
  assert.deepEqual(TRANSITIONS, {
    active: ['cleanup-ready', 'aborted', 'failed'],
    aborted: ['active'],
    failed: ['active'],
  });
});

// Invariant: a transition outside the table is TRANSITION_INVALID from every status, and a wrong
// reason per target status is INVALID_INPUT; neither reads or writes the record.
test('transition: a rejected transition from each status and a wrong reason per status', async () => {
  const deps = { runner: unreachableRunner() };
  const { executeOperation } = await import('../src/scripts/effective-flow-state-core.mjs');
  const base = {
    cwd: '/nonexistent',
    executionRoot: '/nonexistent',
    recordId: 'r',
    sessionId: SESSION,
  };
  for (const from of RECORD_STATUSES) {
    const to = from === 'cleanup-in-progress' ? 'cleanup-failed' : 'cleanup-in-progress';
    const reason = to === 'cleanup-failed' ? 'x' : null;
    const extra = {};
    const envelope = await executeOperation(
      'worktree transition',
      { ...base, from, to, reason, ...extra },
      deps,
    );
    assert.equal(
      envelope.outcome?.code,
      'TRANSITION_INVALID',
      `${from}: ${JSON.stringify(envelope)}`,
    );
    assert.equal(exitCodeFor(envelope), 4);
  }
  for (const [to, reason] of [
    ['cleanup-ready', 'not null'],
    ['aborted', null],
    ['failed', ''],
  ]) {
    const envelope = await executeOperation(
      'worktree transition',
      { ...base, from: 'active', to, reason },
      deps,
    );
    assert.equal(envelope.error?.code, 'INVALID_INPUT', `${to}: ${JSON.stringify(envelope)}`);
  }
  const adoptionWithReason = await executeOperation(
    'worktree transition',
    {
      ...base,
      from: 'failed',
      to: 'active',
      reason: 'x',
      branch: 'b',
      workflow: 'build',
      fetchedHeadOid: 'a'.repeat(40),
    },
    deps,
  );
  assert.equal(adoptionWithReason.error?.code, 'INVALID_INPUT');
  const fetchedOutsideAdoption = await executeOperation(
    'worktree transition',
    { ...base, from: 'active', to: 'failed', reason: 'x', fetchedHeadOid: 'a'.repeat(40) },
    deps,
  );
  assert.equal(fetchedOutsideAdoption.error?.code, 'INVALID_INPUT');
});

// Invariant: a transition out of `active` needs the record's own session; a `from` mismatch, a
// missing record, and a held lock are outcomes that write nothing.
test('transition: wrong session, status mismatch, missing record and held lock write nothing', async (t) => {
  const root = repository(t);
  const { record } = await initialized(root);
  const before = readFileSync(recordFile(root));
  const input = {
    cwd: root,
    executionRoot: root,
    recordId: record.recordId,
    from: 'active',
    to: 'failed',
    reason: 'x',
    sessionId: SESSION,
  };
  expectOutcome(
    await call('worktree transition', { ...input, sessionId: 'build-ffffffffffffffff' }),
    'NOT_OWNER',
  );
  const mismatch = expectOutcome(
    await call('worktree transition', {
      ...input,
      from: 'aborted',
      to: 'active',
      reason: null,
      branch: record.branch,
      workflow: 'build',
      fetchedHeadOid: record.creationOid,
    }),
    'STATUS_MISMATCH',
  );
  assert.equal(mismatch.status, 'active');
  expectOutcome(
    await call('worktree transition', { ...input, recordId: 'missing-record' }),
    'RECORD_NOT_FOUND',
  );
  mkdirSync(lockFile(root));
  writeFileSync(join(lockFile(root), 'owner'), 'prose owner 2026-11-03\n');
  const held = expectOutcome(await call('worktree transition', input), 'LOCK_HELD');
  assert.equal(held.owner.state, 'invalid');
  assert.ok(existsSync(join(lockFile(root), 'owner')), 'a foreign lock is never broken');
  assert.deepEqual(readFileSync(recordFile(root)), before);
});

// Invariant (compatibility): the helper transitions a prose-era record (compact JSON, written by
// hand), and refuses a record with an unknown key without rewriting it.
test('transition: a prose-era record is transitioned; an unknown key is INVALID_STATE untouched', async (t) => {
  const root = repository(t);
  const worktree = addWorktree(root);
  const record = makeRecord(root, worktree);
  mkdirSync(join(root, '.effective-flow', 'worktree-runs'), { recursive: true });
  writeFileSync(recordFile(root), JSON.stringify(record));
  const input = {
    cwd: root,
    executionRoot: root,
    recordId: record.recordId,
    from: 'active',
    to: 'cleanup-ready',
    reason: null,
    sessionId: SESSION,
  };
  expectOk(await call('worktree transition', input));
  assert.equal(readRecord(root).status, 'cleanup-ready');
  const unknown = { ...record, recordId: 'record-2', extra: true };
  writeFileSync(recordFile(root, 'record-2'), JSON.stringify(unknown));
  const before = readFileSync(recordFile(root, 'record-2'));
  expectError(
    await call('worktree transition', { ...input, recordId: 'record-2' }),
    'INVALID_STATE',
  );
  assert.deepEqual(readFileSync(recordFile(root, 'record-2')), before);
  assert.deepEqual(lockDirs(root), []);
});

// Invariant: adoption needs every proof; each failing alone refuses with NOT_ELIGIBLE and leaves
// the record unchanged; all passing rewrites status, reason and sessionId only.
test('transition: adoption with each proof failing alone', async (t) => {
  const NEW_SESSION = 'build-fedcba9876543210';
  const scenario = async (prepare) => {
    const root = repository(t);
    const options = prepare.options ?? {};
    const { worktree, record } = await initialized(root, options);
    await moveTo(root, record, 'failed', 'validation failed');
    const input = {
      cwd: root,
      executionRoot: root,
      recordId: record.recordId,
      from: 'failed',
      to: 'active',
      reason: null,
      sessionId: NEW_SESSION,
      branch: record.branch,
      workflow: record.workflow,
      fetchedHeadOid: record.creationOid,
    };
    await prepare.change?.(root, worktree, input);
    const before = readFileSync(recordFile(root));
    return { root, envelope: await call('worktree transition', input), before };
  };
  const refusals = [
    ['purpose', { options: { purpose: 'partial-diff' } }],
    ['branch', { change: (root, wt, input) => (input.branch = 'other') }],
    ['workflow', { change: (root, wt, input) => (input.workflow = 'fix') }],
    ['fetched-head', { change: (root, wt, input) => (input.fetchedHeadOid = 'f'.repeat(40)) }],
    [
      6,
      {
        change: (root, wt) => {
          const tree = git(wt.worktreePath, 'rev-parse', 'HEAD^{tree}');
          const orphan = git(wt.worktreePath, 'commit-tree', tree, '-m', 'rewritten');
          git(wt.worktreePath, 'reset', '-q', '--hard', orphan);
        },
      },
    ],
    [7, { change: (root, wt) => writeFileSync(join(wt.worktreePath, 'dirty.txt'), 'x\n') }],
    [4, { change: (root, wt) => git(root, 'worktree', 'lock', wt.worktreePath) }],
  ];
  for (const [proof, prepare] of refusals) {
    const { root, envelope, before } = await scenario(prepare);
    const outcome = expectOutcome(envelope, 'NOT_ELIGIBLE');
    if (typeof proof === 'number') assert.deepEqual(outcome.conditions, [proof], String(proof));
    else assert.deepEqual(outcome.proofs, [proof], proof);
    assert.deepEqual(readFileSync(recordFile(root)), before, `${proof} wrote nothing`);
    assert.deepEqual(lockDirs(root), []);
  }
  const { root, envelope } = await scenario({});
  expectOk(envelope);
  const adopted = readRecord(root);
  assert.equal(adopted.status, 'active');
  assert.equal(adopted.reason, null);
  assert.equal(adopted.sessionId, NEW_SESSION);
});

// Invariant: `iterate` takes up its own clean worktree with commits the pull request lacks, also one a
// run left `active`, there only on the person's word that this run ended. Afterwards the old session
// owns nothing, and no other workflow's record and no diverged or dirty branch is taken.
test('transition: iterate continues its own worktree', async (t) => {
  const NEXT = 'iterate-fedcba9876543210';
  const claimed = { from: 'active', ownerEnded: true, expectedSessionId: SESSION };
  const scenario = async ({ from = 'aborted', workflow = 'iterate', prepare, ...extra } = {}) => {
    const root = repository(t);
    const { worktree, record } = await initialized(root, { workflow });
    if (from !== 'active') await moveTo(root, record, from, 'push refused');
    git(worktree.worktreePath, 'commit', '-q', '--allow-empty', '-m', 'own commit');
    const input = {
      cwd: root,
      executionRoot: root,
      recordId: record.recordId,
      from,
      to: 'active',
      reason: null,
      sessionId: NEXT,
      branch: record.branch,
      workflow: 'iterate',
      fetchedHeadOid: record.creationOid,
      adoption: 'iterate-continuation',
      ...extra,
    };
    await prepare?.({ root, worktree, input });
    const before = readFileSync(recordFile(root));
    return { root, record, worktree, before, envelope: await call('worktree transition', input) };
  };
  for (const options of [{}, { from: 'failed' }, claimed]) {
    const { root, record, envelope } = await scenario(options);
    expectOk(envelope);
    assert.deepEqual([readRecord(root).status, readRecord(root).sessionId], ['active', NEXT]);
    const late = { cwd: root, executionRoot: root, recordId: record.recordId, from: 'active' };
    expectOutcome(
      await call('worktree transition', { ...late, to: 'failed', reason: 'x', sessionId: SESSION }),
      'NOT_OWNER',
    );
  }
  // A worktree created on commits that were never pushed keeps its head proof.
  const later = await scenario({
    prepare: ({ root, input }) => (input.fetchedHeadOid = git(root, 'rev-parse', 'HEAD')),
  });
  expectOk(later.envelope);

  const diverged = ({ root, input }) => {
    const tree = git(root, 'rev-parse', 'HEAD^{tree}');
    input.fetchedHeadOid = git(root, 'commit-tree', tree, '-p', 'HEAD', '-m', 'pushed by another');
  };
  const dirty = ({ worktree }) => writeFileSync(join(worktree.worktreePath, 'dirty.txt'), 'x\n');
  for (const [proofs, conditions, options] of [
    [['workflow'], [], { workflow: 'fix' }],
    [['workflow'], [], { workflow: 'fix', prepare: ({ input }) => (input.workflow = 'fix') }],
    [['fetched-head'], [], { prepare: diverged }],
    [[], [7], { ...claimed, prepare: dirty }],
  ]) {
    const { root, envelope, before } = await scenario(options);
    const outcome = expectOutcome(envelope, 'NOT_ELIGIBLE');
    assert.deepEqual([outcome.proofs, outcome.conditions], [proofs, conditions]);
    assert.deepEqual(readFileSync(recordFile(root)), before);
  }
  for (const options of [
    { from: 'active' },
    { ...claimed, ownerEnded: false },
    { ...claimed, expectedSessionId: undefined },
    { expectedSessionId: SESSION },
    { ownerEnded: true },
    { adoption: 'plan-pr-continuation', ownerEnded: true },
    { fetchedHeadOid: undefined },
  ]) {
    expectError((await scenario(options)).envelope, 'INVALID_INPUT');
  }
  // One inspected state and two answers for it: only the first call gets the worktree.
  const { root, record, envelope } = await scenario(claimed);
  expectOk(envelope);
  const taken = readFileSync(recordFile(root));
  const second = await call('worktree transition', {
    ...{ cwd: root, executionRoot: root, recordId: record.recordId, reason: null },
    ...{ to: 'active', branch: record.branch, workflow: 'iterate', ...claimed },
    fetchedHeadOid: record.creationOid,
    adoption: 'iterate-continuation',
    sessionId: 'iterate-0011223344556677',
  });
  assert.equal(expectOutcome(second, 'NOT_OWNER').reason, 'owner-changed');
  assert.deepEqual(readFileSync(recordFile(root)), taken);
  // Without the discriminator an active record is never taken.
  expectOutcome(
    (await scenario({ from: 'active', adoption: undefined })).envelope,
    'TRANSITION_INVALID',
  );
});

// ---------------------------------------------------------------------------------------------
// worktree record-init

// Invariant: `record-init` accepts each purpose at exactly its required path and policy and writes
// the record no-clobber; a second call is RECORD_EXISTS.
test('record-init: each purpose at its required path', async (t) => {
  for (const purpose of [
    'delivery',
    'partial-diff',
    'plan-publication',
    'apply-review',
    'merge-gate',
  ]) {
    const root = repository(t);
    const worktree = addWorktree(root, { purpose });
    const record = makeRecord(root, worktree, { purpose });
    const input = { cwd: root, executionRoot: root, record };
    expectOk(await call('worktree record-init', input));
    assert.deepEqual(readRecord(root), record, purpose);
    expectOutcome(await call('worktree record-init', input), 'RECORD_EXISTS');
    assert.deepEqual(lockDirs(root), []);
  }
});

// Invariant: every "newly registered" criterion fails alone with its own proof, and nothing is
// written.
test('record-init: each newly-registered criterion failing alone', async (t) => {
  const cases = [
    [
      'not-registered',
      (root) => {
        git(root, 'branch', 'unregistered');
        const record = makeRecord(root, {
          worktreePath: requiredPath(root),
          branch: 'unregistered',
          head: git(root, 'rev-parse', 'HEAD'),
        });
        mkdirSync(requiredPath(root), { recursive: true });
        return record;
      },
    ],
    [
      'locked',
      (root) => {
        const wt = addWorktree(root);
        git(root, 'worktree', 'lock', wt.worktreePath);
        return makeRecord(root, wt);
      },
    ],
    [
      'head-not-on-branch',
      (root) => {
        const wt = addWorktree(root);
        git(wt.worktreePath, 'switch', '-q', '-c', 'elsewhere');
        return makeRecord(root, wt);
      },
    ],
    [
      'tip-not-creation-oid',
      (root) => {
        const wt = addWorktree(root);
        git(wt.worktreePath, 'commit', '-q', '--allow-empty', '-m', 'later');
        return makeRecord(root, wt);
      },
    ],
    [
      'path',
      (root) => {
        const wt = addWorktree(root, {
          path: join(root, '.effective-flow', '.worktrees', 'elsewhere'),
        });
        return makeRecord(root, wt);
      },
    ],
    [
      'already-recorded',
      (root) => {
        const wt = addWorktree(root);
        mkdirSync(join(root, '.effective-flow', 'worktree-runs'), { recursive: true });
        writeFileSync(
          recordFile(root, 'record-0'),
          JSON.stringify(makeRecord(root, wt, { recordId: 'record-0' })),
        );
        return makeRecord(root, wt);
      },
    ],
  ];
  for (const [proof, prepare] of cases) {
    const root = repository(t);
    const record = prepare(root);
    const outcome = expectOutcome(
      await call('worktree record-init', { cwd: root, executionRoot: root, record }),
      'NOT_ELIGIBLE',
    );
    assert.deepEqual(outcome.proofs, [proof], `${proof}: ${JSON.stringify(outcome)}`);
    assert.equal(existsSync(recordFile(root)), false, proof);
    assert.deepEqual(lockDirs(root), []);
  }
});

// Invariant: a policy, purpose or branch that does not fit the purpose table, a non-active record,
// and a receipt that disagrees with the record are INVALID_INPUT before any git call.
test('record-init: policy, purpose and branch mismatches are INVALID_INPUT', async (t) => {
  const root = repository(t);
  const worktree = {
    worktreePath: requiredPath(root),
    branch: 'effective-flow/x',
    head: 'a'.repeat(40),
  };
  const delivery = makeRecord(root, worktree);
  const review = makeRecord(
    root,
    { ...worktree, branch: `apply-review/${SESSION}/c` },
    { purpose: 'apply-review' },
  );
  const { executeOperation } = await import('../src/scripts/effective-flow-state-core.mjs');
  for (const [label, record] of [
    ['policy', { ...delivery, branchPolicy: 'delete-after-integration' }],
    [
      'purpose',
      { ...delivery, purpose: 'other', receipt: { ...delivery.receipt, purpose: 'other' } },
    ],
    [
      'branch',
      {
        ...review,
        branch: 'apply-review/other/c',
        receipt: {
          ...review.receipt,
          checkout: { kind: 'branch', branch: 'apply-review/other/c' },
        },
      },
    ],
    ['status', { ...delivery, status: 'failed', reason: 'x' }],
    ['receipt', { ...delivery, receipt: { ...delivery.receipt, executionRoot: root } }],
    ['session', { ...delivery, sessionId: 'a/b' }],
  ]) {
    const envelope = await executeOperation(
      'worktree record-init',
      { cwd: root, executionRoot: root, record },
      { runner: unreachableRunner() },
    );
    assert.equal(envelope.error?.code, 'INVALID_INPUT', `${label}: ${JSON.stringify(envelope)}`);
  }
});

// ---------------------------------------------------------------------------------------------
// worktree remove: claim-remove-reconcile

// Invariant: one call removes several records of one session, each under its own lock hold; an
// `active` record goes active → cleanup-ready → claimed → removed; a `retain` branch stays.
test('remove: a multi-record call removes every record and keeps retain branches', async (t) => {
  const root = repository(t);
  const first = await initialized(root, {
    purpose: 'apply-review',
    component: 'c1',
    recordId: 'r1',
  });
  const second = await initialized(root, {
    purpose: 'apply-review',
    component: 'c2',
    recordId: 'r2',
  });
  await moveTo(root, second.record, 'cleanup-ready');
  const phases = [];
  const result = expectOk(
    await call(
      'worktree remove',
      { cwd: root, executionRoot: root, sessionId: SESSION, recordIds: ['r1', 'r2'] },
      { onPhase: (name, detail) => phases.push([name, detail?.recordId]) },
    ),
  );
  assert.deepEqual(
    result.items.map(({ recordId, ok, branch }) => [recordId, ok, branch.outcome]),
    [
      ['r1', true, 'deleted'],
      ['r2', true, 'deleted'],
    ],
  );
  // One lock hold per record: claim and removal of r1 finish before r2 is claimed.
  assert.deepEqual(phases, [
    ['underLock', 'r1'],
    ['afterClaim', 'r1'],
    ['afterRemove', 'r1'],
    ['underLock', 'r2'],
    ['afterClaim', 'r2'],
    ['afterRemove', 'r2'],
  ]);
  for (const { worktree, record } of [first, second]) {
    assert.equal(existsSync(worktree.worktreePath), false);
    assert.equal(existsSync(recordFile(root, record.recordId)), false);
  }
  assert.equal(git(root, 'branch', '--list', 'apply-review/*'), '');
  assert.deepEqual(lockDirs(root), []);

  const delivery = repository(t);
  const kept = await initialized(delivery);
  const removed = expectOk(
    await call('worktree remove', {
      cwd: delivery,
      executionRoot: delivery,
      sessionId: SESSION,
      recordIds: ['record-1'],
    }),
  );
  assert.deepEqual(removed.items[0].branch, {
    outcome: 'retained',
    branch: kept.record.branch,
    reason: 'retain-policy',
  });
  assert.equal(git(delivery, 'branch', '--list', kept.record.branch), kept.record.branch);
});

// Invariant: removal needs the record's own session; another session's record is NOT_OWNER for
// that item only.
test('remove: another session is NOT_OWNER per item and the other items continue', async (t) => {
  const root = repository(t);
  await initialized(root, { purpose: 'apply-review', component: 'c1', recordId: 'r1' });
  await initialized(root, {
    purpose: 'apply-review',
    session: 'build-1111111111111111',
    component: 'c2',
    recordId: 'r2',
  });
  const result = expectOk(
    await call('worktree remove', {
      cwd: root,
      executionRoot: root,
      sessionId: SESSION,
      recordIds: ['r2', 'r1', 'missing'],
    }),
  );
  assert.deepEqual(
    result.items.map(({ recordId, ok, code }) => [recordId, ok, code]),
    [
      ['r2', false, 'NOT_OWNER'],
      ['r1', true, undefined],
      ['missing', false, 'RECORD_NOT_FOUND'],
    ],
  );
  assert.equal(readRecord(root, 'r2').status, 'active');
});

// Invariant: a failed `git worktree remove` persists `cleanup-failed` with the exact Git error,
// clears the claim fields and releases the lock; the worktree stays.
test('remove: a removal failure becomes cleanup-failed with the exact error', async (t) => {
  const root = repository(t);
  const { worktree } = await initialized(root);
  const { runner } = interceptingRunner((args) =>
    args[0] === 'worktree' && args[1] === 'remove'
      ? { status: 128, stdout: '', stderr: 'fatal: injected refusal\n' }
      : undefined,
  );
  const result = expectOk(
    await call(
      'worktree remove',
      { cwd: root, executionRoot: root, sessionId: SESSION, recordIds: ['record-1'] },
      { runner },
    ),
  );
  assert.equal(result.items[0].code, 'REMOVE_FAILED');
  assert.equal(result.items[0].reason, 'fatal: injected refusal');
  const record = readRecord(root);
  assert.equal(record.status, 'cleanup-failed');
  assert.equal(record.reason, 'fatal: injected refusal');
  assert.equal(Object.hasOwn(record, 'cleanupRunId'), false);
  assert.ok(existsSync(worktree.worktreePath));
  assert.deepEqual(lockDirs(root), []);
});

// Invariant: a worktree already gone after this actor's own claim is reconciled under that lock
// and claim, without a Git removal and without a prune.
test('remove: an absent worktree is reconciled only under the own claim', async (t) => {
  const root = repository(t);
  const { worktree } = await initialized(root);
  await moveTo(root, { recordId: 'record-1', sessionId: SESSION }, 'cleanup-ready');
  const { runner, calls } = interceptingRunner(() => undefined);
  const result = expectOk(
    await call(
      'worktree remove',
      { cwd: root, executionRoot: root, sessionId: SESSION, recordIds: ['record-1'] },
      {
        runner,
        onPhase: (name) => {
          if (name !== 'afterClaim') return;
          assert.equal(readRecord(root).status, 'cleanup-in-progress');
          git(root, 'worktree', 'remove', worktree.worktreePath);
        },
      },
    ),
  );
  assert.equal(result.items[0].ok, true);
  assert.equal(result.items[0].reconciledAbsent, true);
  assert.equal(existsSync(recordFile(root)), false);
  assert.ok(!calls.some((args) => args[0] === 'worktree' && ['remove', 'prune'].includes(args[1])));
});

// Invariant: a worktree whose directory vanished before the claim is not eligible (condition 4 via
// the prunable registration) and is reported, never pruned.
test('remove: a hand-deleted worktree directory is NOT_ELIGIBLE and never pruned', async (t) => {
  const root = repository(t);
  const { worktree } = await initialized(root);
  rmSync(worktree.worktreePath, { recursive: true, force: true });
  const { runner, calls } = interceptingRunner(() => undefined);
  const result = expectOk(
    await call(
      'worktree remove',
      { cwd: root, executionRoot: root, sessionId: SESSION, recordIds: ['record-1'] },
      { runner },
    ),
  );
  assert.equal(result.items[0].code, 'NOT_ELIGIBLE');
  assert.ok(result.items[0].conditions.includes(4));
  assert.equal(readRecord(root).status, 'active');
  assert.ok(!calls.some((args) => args[0] === 'worktree' && args[1] === 'prune'));
});

// Invariant: a denied probe in any Git-written directory is SANDBOX_DENIED with nothing touched: no
// lock, no claim, no record change, the worktree in place.
test('remove: the sandbox preflight touches nothing on a denial', async (t) => {
  const root = repository(t);
  const { worktree } = await initialized(root);
  const before = readFileSync(recordFile(root));
  const common = join(root, '.git');
  const fs = {
    open: async (target, ...rest) => {
      if (target.startsWith(`${common}/.effective-flow-probe-`)) {
        throw Object.assign(new Error('denied'), { code: 'EPERM' });
      }
      return openPath(target, ...rest);
    },
  };
  const result = expectOk(
    await call(
      'worktree remove',
      { cwd: root, executionRoot: root, sessionId: SESSION, recordIds: ['record-1'] },
      { fs },
    ),
  );
  assert.equal(result.items[0].code, 'SANDBOX_DENIED');
  assert.equal(result.items[0].directory, common);
  assert.deepEqual(readFileSync(recordFile(root)), before);
  assert.deepEqual(lockDirs(root), []);
  assert.ok(existsSync(worktree.worktreePath));
  assert.deepEqual(
    readdirSync(common).filter((name) => name.startsWith('.effective-flow-probe-')),
    [],
  );
});

// Invariant: a signal between the claim and the removal reconciles the in-flight claim to
// `cleanup-failed`, releases the lock, and reports the remaining items as INTERRUPTED.
test('remove: a signal after the claim reconciles it and stops the remaining items', async (t) => {
  const root = repository(t);
  const first = await initialized(root, {
    purpose: 'apply-review',
    component: 'c1',
    recordId: 'r1',
  });
  await initialized(root, { purpose: 'apply-review', component: 'c2', recordId: 'r2' });
  const signalTarget = new EventEmitter();
  const result = expectOk(
    await call(
      'worktree remove',
      { cwd: root, executionRoot: root, sessionId: SESSION, recordIds: ['r1', 'r2'] },
      {
        signalTarget,
        onPhase: (name) => {
          if (name === 'afterClaim') signalTarget.emit('SIGTERM');
        },
      },
    ),
  );
  assert.deepEqual(
    result.items.map(({ recordId, code }) => [recordId, code]),
    [
      ['r1', 'INTERRUPTED'],
      ['r2', 'INTERRUPTED'],
    ],
  );
  const reconciled = readRecord(root, 'r1');
  assert.equal(reconciled.status, 'cleanup-failed');
  assert.match(reconciled.reason, /interrupted by SIGTERM/);
  assert.equal(readRecord(root, 'r2').status, 'active');
  assert.ok(existsSync(first.worktree.worktreePath));
  assert.deepEqual(lockDirs(root), []);
  assert.equal(signalTarget.listenerCount('SIGTERM'), 0, 'the signal handlers are removed');
});

// Invariant: no item starts once less than the per-item floor of the deadline is left; the item in
// flight finishes within the remaining budget, the rest are DEADLINE_REACHED, and no lock is left.
test('remove: the deadline stops starting new items and leaves no lock', async (t) => {
  const root = repository(t);
  await initialized(root, { purpose: 'apply-review', component: 'c1', recordId: 'r1' });
  await initialized(root, { purpose: 'apply-review', component: 'c2', recordId: 'r2' });
  let time = 0;
  const result = expectOk(
    await call(
      'worktree remove',
      { cwd: root, executionRoot: root, sessionId: SESSION, recordIds: ['r1', 'r2'] },
      {
        monotonicNow: () => time,
        onPhase: (name) => {
          // 10 s left: enough for the item in flight, below the 15 s floor for a new one.
          if (name === 'afterClaim') time += DEFAULT_DEADLINE_MS - 10_000;
        },
      },
    ),
  );
  assert.deepEqual(
    result.items.map(({ recordId, ok, code }) => [recordId, ok, code]),
    [
      ['r1', true, undefined],
      ['r2', false, 'DEADLINE_REACHED'],
    ],
  );
  assert.equal(result.items[1].itemFloorMs, ITEM_FLOOR_MS);
  assert.equal(result.items[1].remainingMs, 10_000);
  assert.equal(readRecord(root, 'r2').status, 'active');
  assert.deepEqual(lockDirs(root), []);
});

// Invariant: a foreign record lock makes the record ineligible for this item only and is never
// broken; a non-registered `executionRoot` is a whole-call INVALID_ROOT.
test('remove: a foreign lock is per-item LOCK_HELD; a bad root is a whole-call error', async (t) => {
  const root = repository(t);
  await initialized(root);
  mkdirSync(lockFile(root));
  const result = expectOk(
    await call('worktree remove', {
      cwd: root,
      executionRoot: root,
      sessionId: SESSION,
      recordIds: ['record-1'],
    }),
  );
  assert.equal(result.items[0].code, 'LOCK_HELD');
  assert.ok(existsSync(lockFile(root)));
  const error = expectError(
    await call('worktree remove', {
      cwd: root,
      executionRoot: join(root, '.effective-flow'),
      sessionId: SESSION,
      recordIds: ['record-1'],
    }),
    'INVALID_ROOT',
  );
  assert.match(error.message, /executionRoot/);
});

// Invariant (a hidden edit is never removed): a tracked file whose skip-worktree or
// assume-unchanged bit hides newer bytes keeps `git status` clean, yet `git worktree remove` would
// delete the only copy of them. `worktree remove` and `cleanup plan` refuse with condition 7, and an
// item planned before the edit is refused by `cleanup apply`, which re-checks under the lock; the
// worktree, record and bytes survive. Content is compared, not the bit: entries holding their
// index bytes or absent (a sparse-checkout entry) remove normally.
for (const flag of ['--skip-worktree', '--assume-unchanged']) {
  test(`removal condition 7 refuses newer bytes hidden by ${flag}`, async (t) => {
    const root = repository(t);
    const { worktree, record } = await initialized(root);
    await moveTo(root, record, 'cleanup-ready');
    const planned = await plan(root);
    assert.ok(planned.items.some((item) => item.itemId === 'worktree:record-1'));
    const file = join(worktree.worktreePath, 'base.txt');
    git(worktree.worktreePath, 'update-index', flag, '--', 'base.txt');
    writeFileSync(file, 'hidden edit\n');
    assert.equal(git(worktree.worktreePath, 'status', '--porcelain', '--untracked-files=all'), '');

    const applied = expectOutcome(
      await call('cleanup apply', {
        cwd: root,
        executionRoot: root,
        items: selection(planned, ['worktree:record-1']),
      }),
      'PREVIEW_MISMATCH',
    );
    assert.deepEqual([applied.reason, applied.conditions], ['not-actionable', [7]]);
    const blocked = (await plan(root)).blocked.find(
      (entry) => entry.itemId === 'worktree:record-1',
    );
    assert.deepEqual(blocked?.conditions, [7]);
    const removed = expectOk(
      await call('worktree remove', {
        cwd: root,
        executionRoot: root,
        sessionId: SESSION,
        recordIds: ['record-1'],
      }),
    );
    assert.equal(removed.items[0].code, 'NOT_ELIGIBLE', JSON.stringify(removed));
    assert.deepEqual(removed.items[0].conditions, [7]);
    assert.equal(readFileSync(file, 'utf8'), 'hidden edit\n', 'the hidden bytes survive');
    assert.equal(readRecord(root).status, 'cleanup-ready');

    // The same entry holding its index bytes, beside a hidden entry absent from the worktree.
    writeFileSync(file, 'base\n');
    writeFileSync(join(worktree.worktreePath, 'sparse.txt'), 'sparse\n');
    git(worktree.worktreePath, 'add', '--', 'sparse.txt');
    git(worktree.worktreePath, 'commit', '-q', '-m', 'sparse');
    git(worktree.worktreePath, 'update-index', '--skip-worktree', '--', 'sparse.txt');
    rmSync(join(worktree.worktreePath, 'sparse.txt'));
    const passed = expectOk(
      await call('worktree remove', {
        cwd: root,
        executionRoot: root,
        sessionId: SESSION,
        recordIds: ['record-1'],
      }),
    );
    assert.equal(passed.items[0].ok, true, JSON.stringify(passed));
    assert.equal(existsSync(worktree.worktreePath), false);
  });
}

// ---------------------------------------------------------------------------------------------
// worktree inspect

// Invariant: inspect is read-only and returns each record with every failed condition, plus the
// registered worktrees under a session path that no record names.
test('inspect: records with their failed conditions and unrecorded session worktrees', async (t) => {
  const root = repository(t);
  const { worktree } = await initialized(root, {
    purpose: 'apply-review',
    component: 'c1',
    recordId: 'r1',
  });
  addWorktree(root, { purpose: 'apply-review', component: 'c2' });
  writeFileSync(join(worktree.worktreePath, 'dirty.txt'), 'x\n');
  const result = expectOk(
    await call('worktree inspect', { cwd: root, executionRoot: root, sessionId: SESSION }),
  );
  assert.deepEqual(
    result.records.map(({ recordId, status, conditions }) => ({ recordId, status, conditions })),
    [{ recordId: 'r1', status: 'active', conditions: [1, 7] }],
  );
  assert.deepEqual(
    result.unrecorded.map((entry) => entry.path),
    [requiredPath(root, { purpose: 'apply-review', component: 'c2' })],
  );
  const other = expectOk(
    await call('worktree inspect', {
      cwd: root,
      executionRoot: root,
      sessionId: 'build-2222222222222222',
    }),
  );
  assert.deepEqual(other.records, []);
  assert.deepEqual(other.unrecorded, []);
  assert.deepEqual(lockDirs(root), []);
});

// ---------------------------------------------------------------------------------------------
// cleanup plan and cleanup apply

async function readyWorktrees(t, count) {
  const root = repository(t);
  const records = [];
  for (let index = 1; index <= count; index += 1) {
    const { record } = await initialized(root, {
      purpose: 'apply-review',
      component: `c${index}`,
      recordId: `r${index}`,
    });
    await moveTo(root, record, 'cleanup-ready');
    records.push(record);
  }
  return { root, records };
}

async function plan(root, decisions) {
  return expectOk(
    await call('cleanup plan', {
      cwd: root,
      executionRoot: root,
      ...(decisions ? { decisions } : {}),
    }),
  );
}

function selection(planned, ids) {
  return Object.fromEntries(
    planned.items
      .filter((item) => ids.includes(item.itemId))
      .map((item) => [item.itemId, item.itemDigest]),
  );
}

// Invariant: apply executes only the selected items.
test('cleanup apply executes only the selected items', async (t) => {
  const { root } = await readyWorktrees(t, 2);
  const planned = await plan(root);
  assert.deepEqual(
    planned.items.map((item) => item.itemId),
    ['worktree:r1', 'worktree:r2'],
  );
  const result = expectOk(
    await call('cleanup apply', {
      cwd: root,
      executionRoot: root,
      items: selection(planned, ['worktree:r2']),
    }),
  );
  assert.deepEqual(
    result.items.map(({ itemId, ok }) => [itemId, ok]),
    [['worktree:r2', true]],
  );
  assert.equal(readRecord(root, 'r1').status, 'cleanup-ready');
  assert.equal(existsSync(recordFile(root, 'r2')), false);
});

// Invariant: a selected item that changed after the dry run (a moved tip) is PREVIEW_MISMATCH
// before the first write; an itemId outside the plan is refused the same way.
test('cleanup apply refuses a changed selected item and an itemId outside the plan', async (t) => {
  const { root } = await readyWorktrees(t, 2);
  const planned = await plan(root);
  const before = [readFileSync(recordFile(root, 'r1')), readFileSync(recordFile(root, 'r2'))];
  git(
    requiredPath(root, { purpose: 'apply-review', component: 'c2' }),
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'moved tip',
  );
  const changed = expectOutcome(
    await call('cleanup apply', {
      cwd: root,
      executionRoot: root,
      items: selection(planned, ['worktree:r1', 'worktree:r2']),
    }),
    'PREVIEW_MISMATCH',
  );
  assert.deepEqual([changed.itemId, changed.reason], ['worktree:r2', 'digest']);
  assert.deepEqual(
    [readFileSync(recordFile(root, 'r1')), readFileSync(recordFile(root, 'r2'))],
    before,
    'no write before the refusal',
  );
  const outside = expectOutcome(
    await call('cleanup apply', {
      cwd: root,
      executionRoot: root,
      items: { 'worktree:r9': 'a'.repeat(64) },
    }),
    'PREVIEW_MISMATCH',
  );
  assert.equal(outside.reason, 'unknown-item');
  expectError(
    await call('cleanup apply', {
      cwd: root,
      executionRoot: root,
      items: { 'other:x': 'a'.repeat(64) },
    }),
    'INVALID_INPUT',
  );
  assert.deepEqual(lockDirs(root), []);
});

// Invariant: an unrelated record turning cleanup-ready after the dry run never invalidates the
// selection; the result is unchanged.
test('cleanup apply is unaffected by an unrelated record turning cleanup-ready', async (t) => {
  const root = repository(t);
  const { record: first } = await initialized(root, {
    purpose: 'apply-review',
    component: 'c1',
    recordId: 'r1',
  });
  await moveTo(root, first, 'cleanup-ready');
  const { record: second } = await initialized(root, {
    purpose: 'apply-review',
    component: 'c2',
    recordId: 'r2',
  });
  const planned = await plan(root);
  assert.deepEqual(
    planned.items.map((item) => item.itemId),
    ['worktree:r1'],
  );
  await moveTo(root, second, 'cleanup-ready');
  const result = expectOk(
    await call('cleanup apply', {
      cwd: root,
      executionRoot: root,
      items: selection(planned, ['worktree:r1']),
    }),
  );
  assert.deepEqual(
    result.items.map(({ itemId, ok }) => [itemId, ok]),
    [['worktree:r1', true]],
  );
  assert.equal(readRecord(root, 'r2').status, 'cleanup-ready');
});

// Invariant: `cleanup apply` never touches an `active` record, even when selected by a matching
// digest: an item that recomputes as not actionable ends the whole call as PREVIEW_MISMATCH
// (`not-actionable`, with its failed conditions) before any write.
test('cleanup apply refuses an active record as a not-actionable PREVIEW_MISMATCH', async (t) => {
  const root = repository(t);
  const { record } = await initialized(root);
  const planned = await plan(root);
  assert.deepEqual(planned.items, []);
  assert.deepEqual(
    planned.blocked.map((item) => [item.itemId, item.conditions]),
    [['worktree:record-1', [1]]],
  );
  const { itemDigest: digestOf } =
    await import('../src/scripts/effective-flow-state-worktree-core.mjs');
  const digest = digestOf({
    kind: 'worktree',
    recordId: record.recordId,
    worktreePath: record.worktreePath,
    branch: record.branch,
    tip: record.creationOid,
    branchPolicy: record.branchPolicy,
  });
  const before = readFileSync(recordFile(root));
  const refused = expectOutcome(
    await call('cleanup apply', {
      cwd: root,
      executionRoot: root,
      items: { 'worktree:record-1': digest },
    }),
    'PREVIEW_MISMATCH',
  );
  assert.deepEqual(
    [refused.itemId, refused.reason, refused.conditions],
    ['worktree:record-1', 'not-actionable', [1]],
  );
  assert.deepEqual(readFileSync(recordFile(root)), before, 'nothing was written');
  assert.deepEqual(lockDirs(root), []);
});

// ---------------------------------------------------------------------------------------------
// Signals and deadline across the removal paths

// Invariant: every handled signal (SIGINT and SIGHUP as well as SIGTERM) reconciles the in-flight
// claim to `cleanup-failed`, names the signal in the reason, leaves the worktree, releases the
// lock and removes its handlers.
for (const signal of ['SIGINT', 'SIGHUP']) {
  test(`remove: ${signal} after the claim reconciles it to cleanup-failed`, async (t) => {
    const root = repository(t);
    const { worktree } = await initialized(root);
    const signalTarget = new EventEmitter();
    const result = expectOk(
      await call(
        'worktree remove',
        { cwd: root, executionRoot: root, sessionId: SESSION, recordIds: ['record-1'] },
        {
          signalTarget,
          onPhase: (name) => {
            if (name === 'afterClaim') signalTarget.emit(signal);
          },
        },
      ),
    );
    assert.equal(result.items[0].code, 'INTERRUPTED');
    assert.equal(result.items[0].signal, signal);
    const record = readRecord(root);
    assert.equal(record.status, 'cleanup-failed');
    assert.match(record.reason, new RegExp(`interrupted by ${signal}`));
    assert.ok(existsSync(worktree.worktreePath));
    assert.deepEqual(lockDirs(root), []);
    for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
      assert.equal(signalTarget.listenerCount(name), 0, `${name} handler removed`);
    }
  });
}

// Invariant: a signal after the worktree is gone does not undo the finished item; the item that
// has not started is INTERRUPTED and untouched (no claim, no lock).
test('remove: a signal after the removal keeps the finished item and spares the next one', async (t) => {
  const root = repository(t);
  const first = await initialized(root, {
    purpose: 'apply-review',
    component: 'c1',
    recordId: 'r1',
  });
  const second = await initialized(root, {
    purpose: 'apply-review',
    component: 'c2',
    recordId: 'r2',
  });
  const signalTarget = new EventEmitter();
  const result = expectOk(
    await call(
      'worktree remove',
      { cwd: root, executionRoot: root, sessionId: SESSION, recordIds: ['r1', 'r2'] },
      {
        signalTarget,
        onPhase: (name, detail) => {
          if (name === 'afterRemove' && detail.recordId === 'r1') signalTarget.emit('SIGHUP');
        },
      },
    ),
  );
  assert.deepEqual(
    result.items.map(({ recordId, ok, code }) => [recordId, ok, code]),
    [
      ['r1', true, undefined],
      ['r2', false, 'INTERRUPTED'],
    ],
  );
  assert.equal(existsSync(first.worktree.worktreePath), false);
  assert.equal(existsSync(recordFile(root, 'r1')), false);
  assert.ok(existsSync(second.worktree.worktreePath));
  assert.equal(readRecord(root, 'r2').status, 'active');
  assert.deepEqual(lockDirs(root), []);
});

// Invariant: `cleanup apply` shares the deadline and signal handling: the finished selected item
// stays finished, the remaining ones are reported, and no lock is left.
test('cleanup apply: the deadline and a signal stop the remaining selected items', async (t) => {
  for (const stop of ['deadline', 'signal']) {
    const { root } = await readyWorktrees(t, 2);
    const planned = await plan(root);
    const signalTarget = new EventEmitter();
    let time = 0;
    const result = expectOk(
      await call(
        'cleanup apply',
        {
          cwd: root,
          executionRoot: root,
          items: selection(planned, ['worktree:r1', 'worktree:r2']),
        },
        {
          signalTarget,
          monotonicNow: () => time,
          onPhase: (name, detail) => {
            if (name !== 'afterRemove' || detail.recordId !== 'r1') return;
            if (stop === 'deadline') time += DEFAULT_DEADLINE_MS - 10_000;
            else signalTarget.emit('SIGINT');
          },
        },
      ),
    );
    assert.deepEqual(
      result.items.map(({ itemId, ok, code }) => [itemId, ok, code]),
      [
        ['worktree:r1', true, undefined],
        ['worktree:r2', false, stop === 'deadline' ? 'DEADLINE_REACHED' : 'INTERRUPTED'],
      ],
      stop,
    );
    assert.equal(existsSync(recordFile(root, 'r1')), false);
    assert.equal(readRecord(root, 'r2').status, 'cleanup-ready');
    assert.deepEqual(lockDirs(root), [], stop);
  }
});

// ---------------------------------------------------------------------------------------------
// Review incorporation: reconciliation, time bound, signals under a lock, foreign worktrees,
// lock release, orphan locks and plan/apply consistency

// Invariant: any error after the claim (here `git worktree list` failing once the worktree was
// removed) reconciles the record to `cleanup-failed` with the error under the held lock before the
// item is reported, so no record stays `cleanup-in-progress` and no lock is left.
test('remove: a Git failure after the claim is reconciled to cleanup-failed', async (t) => {
  const root = repository(t);
  const { worktree } = await initialized(root);
  let removed = false;
  const { runner } = interceptingRunner((args) => {
    if (args[0] === 'worktree' && args[1] === 'remove') removed = true;
    else if (removed && args[0] === 'worktree' && args[1] === 'list') {
      return { status: 128, stdout: Buffer.alloc(0), stderr: 'fatal: injected list failure\n' };
    }
    return undefined;
  });
  const result = expectOk(
    await call(
      'worktree remove',
      { cwd: root, executionRoot: root, sessionId: SESSION, recordIds: ['record-1'] },
      { runner },
    ),
  );
  assert.equal(result.items[0].code, 'GIT_FAILED', JSON.stringify(result));
  assert.equal(result.items[0].status, 'cleanup-failed');
  assert.equal(result.items[0].persisted.persisted, true);
  const record = readRecord(root);
  assert.equal(record.status, 'cleanup-failed');
  assert.match(
    record.reason,
    /^GIT_FAILED: git worktree list failed: fatal: injected list failure/,
  );
  assert.equal(Object.hasOwn(record, 'cleanupRunId'), false);
  assert.equal(existsSync(worktree.worktreePath), false, 'the removal itself had succeeded');
  assert.deepEqual(lockDirs(root), []);
});

// Invariant: the time bound stays below the prose's explicit Bash timeout of 120000 ms: the item
// deadline plus the reconciliation reserve plus the process runner's SIGKILL grace for two
// sequential bounded calls, and the per-item floor leaves room inside the deadline.
test('the worktree time bound stays below the prose Bash timeout', () => {
  assert.equal(PROSE_BASH_TIMEOUT_MS, 120_000);
  assert.ok(ITEM_FLOOR_MS > 0 && ITEM_FLOOR_MS < DEFAULT_DEADLINE_MS);
  assert.ok(DEFAULT_DEADLINE_MS + RECONCILE_RESERVE_MS + 2 * 1000 < PROSE_BASH_TIMEOUT_MS);
});

// Invariant: every Git call of `worktree remove` runs in its own process group bounded by the
// remaining budget; a removal that times out is reconciled to `cleanup-failed` within the reserve,
// and no further item starts.
test('remove: an in-flight Git call gets the remaining budget and a timeout reconciles', async (t) => {
  const root = repository(t);
  const first = await initialized(root, {
    purpose: 'apply-review',
    component: 'c1',
    recordId: 'r1',
  });
  await initialized(root, { purpose: 'apply-review', component: 'c2', recordId: 'r2' });
  let time = 0;
  const requests = [];
  const { runner } = interceptingRunner((args, request) => {
    requests.push({ args, time, timeoutMs: request.timeoutMs, processGroup: request.processGroup });
    if (args[0] === 'worktree' && args[1] === 'remove') {
      time = DEFAULT_DEADLINE_MS + 1;
      return {
        status: null,
        signal: 'SIGTERM',
        timedOut: true,
        stdout: Buffer.alloc(0),
        stderr: '',
      };
    }
    return undefined;
  });
  const result = expectOk(
    await call(
      'worktree remove',
      { cwd: root, executionRoot: root, sessionId: SESSION, recordIds: ['r1', 'r2'] },
      {
        runner,
        monotonicNow: () => time,
        onPhase: (name) => {
          if (name === 'afterClaim') time = DEFAULT_DEADLINE_MS - 5_000;
        },
      },
    ),
  );
  assert.ok(requests.length > 0);
  for (const request of requests) {
    assert.equal(request.processGroup, true, request.args.join(' '));
    assert.ok(request.timeoutMs >= 1 && request.timeoutMs <= DEFAULT_DEADLINE_MS);
  }
  const removal = requests.find(({ args }) => args[0] === 'worktree' && args[1] === 'remove');
  assert.equal(removal.timeoutMs, 5_000);
  const reconcile = requests.filter(({ time: at }) => at > DEFAULT_DEADLINE_MS);
  assert.ok(reconcile.length > 0, 'the reconciliation write ran its guard');
  for (const request of reconcile) assert.ok(request.timeoutMs <= RECONCILE_RESERVE_MS);
  assert.deepEqual(
    result.items.map(({ recordId, code }) => [recordId, code]),
    [
      ['r1', 'REMOVE_FAILED'],
      ['r2', 'DEADLINE_REACHED'],
    ],
  );
  assert.match(result.items[0].reason, /timed out after 5000 ms/);
  const record = readRecord(root, 'r1');
  assert.equal(record.status, 'cleanup-failed');
  assert.match(record.reason, /timed out after 5000 ms/);
  assert.ok(existsSync(first.worktree.worktreePath));
  assert.equal(readRecord(root, 'r2').status, 'active');
  assert.deepEqual(lockDirs(root), []);
});

// Invariant: `transition` and `record-init` hold the signal handlers while the record lock is held,
// so a signal cannot end the process with the lock in place: the write is skipped, the lock is
// released, and the call returns INTERRUPTED with the handlers removed.
test('transition and record-init: a signal under the held lock is deferred to INTERRUPTED', async (t) => {
  const root = repository(t);
  const { record } = await initialized(root);
  const before = readFileSync(recordFile(root));
  const signalTarget = new EventEmitter();
  const onPhase = (name) => {
    if (name !== 'underLock') return;
    assert.ok(lockDirs(root).length === 1, 'the lock is held');
    assert.equal(signalTarget.listenerCount('SIGTERM'), 1, 'termination is deferred');
    signalTarget.emit('SIGTERM');
  };
  const interrupted = expectOutcome(
    await call(
      'worktree transition',
      {
        cwd: root,
        executionRoot: root,
        recordId: record.recordId,
        from: 'active',
        to: 'cleanup-ready',
        reason: null,
        sessionId: SESSION,
      },
      { signalTarget, onPhase },
    ),
    'INTERRUPTED',
  );
  assert.deepEqual(
    [interrupted.signal, interrupted.written, interrupted.status],
    ['SIGTERM', false, 'active'],
  );
  assert.deepEqual(readFileSync(recordFile(root)), before, 'nothing was written');
  assert.deepEqual(lockDirs(root), []);

  const worktree = addWorktree(root, { purpose: 'apply-review', component: 'c9' });
  const fresh = makeRecord(root, worktree, {
    purpose: 'apply-review',
    component: 'c9',
    recordId: 'r9',
  });
  const initInterrupted = expectOutcome(
    await call(
      'worktree record-init',
      { cwd: root, executionRoot: root, record: fresh },
      { signalTarget, onPhase },
    ),
    'INTERRUPTED',
  );
  assert.deepEqual([initInterrupted.recordId, initInterrupted.written], ['r9', false]);
  assert.equal(existsSync(recordFile(root, 'r9')), false);
  assert.deepEqual(lockDirs(root), []);
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    assert.equal(signalTarget.listenerCount(name), 0, `${name} handler removed`);
  }
});

// Invariant: a record naming a foreign repository's checkout never runs Git inside it beyond the
// common-directory probe, so the foreign `core.fsmonitor` command never runs; the own worktree's
// `status` disables fsmonitor explicitly.
test('inspect and cleanup plan never run a foreign worktree fsmonitor command', async (t) => {
  const root = repository(t);
  await initialized(root, { purpose: 'apply-review', component: 'c1', recordId: 'own' });
  const foreign = repository(t, 'effective-flow-foreign-');
  const scratch = mkdtempSync(join(tmpdir(), 'effective-flow-fsmonitor-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const marker = join(scratch, 'fsmonitor-ran');
  const hook = join(scratch, 'fsmonitor.sh');
  writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`);
  chmodSync(hook, 0o755);
  git(foreign, 'config', 'core.fsmonitor', hook);
  git(foreign, 'status', '--porcelain');
  assert.ok(existsSync(marker), 'control: a plain status runs the fsmonitor command');
  rmSync(marker);
  const head = git(foreign, 'rev-parse', 'HEAD');
  const record = makeRecord(
    root,
    { worktreePath: foreign, branch: 'main', head },
    { recordId: 'foreign' },
  );
  writeFileSync(recordFile(root, 'foreign'), `${JSON.stringify(record)}\n`);
  const cwds = [];
  const { runner, calls } = interceptingRunner((args, request) => {
    cwds.push({ cwd: request.cwd, args });
    return undefined;
  });
  const inspected = expectOk(
    await call('worktree inspect', { cwd: root, executionRoot: root }, { runner }),
  );
  const planned = expectOk(
    await call('cleanup plan', { cwd: root, executionRoot: root }, { runner }),
  );
  assert.equal(existsSync(marker), false, 'the foreign fsmonitor command never ran');
  const foreignEntry = inspected.records.find((entry) => entry.recordId === 'foreign');
  assert.ok(foreignEntry.conditions.includes(4), JSON.stringify(foreignEntry));
  assert.ok(planned.blocked.some((entry) => entry.itemId === 'worktree:foreign'));
  for (const { args } of cwds.filter(({ cwd }) => cwd === foreign)) {
    assert.deepEqual(args, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  }
  const statuses = calls.filter((args) => args.includes('status'));
  assert.ok(statuses.length > 0, 'the own worktree status ran');
  for (const args of statuses)
    assert.deepEqual(args.slice(0, 3), ['-c', 'core.fsmonitor=false', 'status']);
});

// Invariant: the record lock is released without spawning Git, so a runner that fails every Git
// call once the lock is held cannot leak it.
test('transition: a failing Git runner under the lock does not leak the lock', async (t) => {
  const root = repository(t);
  const { record } = await initialized(root);
  let failing = false;
  const { runner } = interceptingRunner(() =>
    failing ? { status: 128, stdout: Buffer.alloc(0), stderr: 'fatal: injected\n' } : undefined,
  );
  const error = expectError(
    await call(
      'worktree transition',
      {
        cwd: root,
        executionRoot: root,
        recordId: record.recordId,
        from: 'active',
        to: 'cleanup-ready',
        reason: null,
        sessionId: SESSION,
      },
      {
        runner,
        onPhase: (name) => {
          if (name === 'underLock') failing = true;
        },
      },
    ),
    'GIT_FAILED',
  );
  assert.doesNotMatch(error.message, /lock release failed/);
  assert.equal(readRecord(root).status, 'active');
  assert.deepEqual(lockDirs(root), []);
});

// Invariant: a `<RECORD_ID>.lock` without a record is reported by `worktree inspect` and blocked
// as an orphan by `cleanup plan`, and is never removed.
test('inspect and cleanup plan report an orphan lock and never remove it', async (t) => {
  const root = repository(t);
  await initialized(root);
  mkdirSync(lockFile(root, 'orphan-1'));
  const inspected = expectOk(await call('worktree inspect', { cwd: root, executionRoot: root }));
  assert.deepEqual(
    inspected.orphanLocks.map(({ recordId, reason, lock }) => [recordId, reason, lock.present]),
    [['orphan-1', 'orphan-lock', true]],
  );
  const planned = await plan(root);
  const orphan = planned.blocked.find((entry) => entry.itemId === 'worktree:orphan-1');
  assert.deepEqual(
    [orphan?.kind, orphan?.reason, orphan?.blockers],
    ['orphanLock', 'orphan-lock', []],
  );
  assert.ok(!planned.items.some((entry) => entry.itemId === 'worktree:orphan-1'));
  assert.ok(existsSync(lockFile(root, 'orphan-1')), 'the orphan lock is never removed');
});

// Invariant: `cleanup plan` digests the record exactly as its facts were derived and never re-reads
// it, so a record deleted in between neither crashes the plan nor changes its item.
test('cleanup plan reuses the inspected record when it is deleted in between', async (t) => {
  const { root } = await readyWorktrees(t, 1);
  const expected = await plan(root);
  // The first read of the record (by `inspectRecords`) succeeds and deletes the file behind it, so
  // any later read of it would find it missing.
  let opens = 0;
  const racing = {
    open: async (target, ...rest) => {
      const handle = await openPath(target, ...rest);
      if (target !== recordFile(root, 'r1') || ++opens > 1) return handle;
      const content = await handle.readFile();
      const stat = await handle.stat({ bigint: true });
      await handle.close();
      rmSync(target);
      return { stat: async () => stat, readFile: async () => content, close: async () => {} };
    },
  };
  const result = expectOk(
    await call('cleanup plan', { cwd: root, executionRoot: root }, { fs: racing }),
  );
  assert.equal(opens, 1, 'the record was read exactly once');
  assert.equal(existsSync(recordFile(root, 'r1')), false, 'the record was deleted mid-plan');
  assert.deepEqual(
    result.items.map(({ itemId, itemDigest }) => [itemId, itemDigest]),
    expected.items.map(({ itemId, itemDigest }) => [itemId, itemDigest]),
  );
});

// Invariant: `worktree remove` runs no Git command inside a foreign recorded path beyond the
// common-directory probe and writes no sandbox probe near it before that proof, so neither the
// foreign `core.fsmonitor` command nor a probe file ever runs or lands there; nothing is locked.
test('remove: a foreign record path gets no Git call and no probe before the proof', async (t) => {
  const root = repository(t);
  const foreign = repository(t, 'effective-flow-foreign-');
  const scratch = mkdtempSync(join(tmpdir(), 'effective-flow-fsmonitor-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const marker = join(scratch, 'fsmonitor-ran');
  const hook = join(scratch, 'fsmonitor.sh');
  writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`);
  chmodSync(hook, 0o755);
  git(foreign, 'config', 'core.fsmonitor', hook);
  git(foreign, 'status', '--porcelain');
  assert.ok(existsSync(marker), 'control: a plain status runs the fsmonitor command');
  rmSync(marker);
  const record = makeRecord(
    root,
    { worktreePath: foreign, branch: 'main', head: git(foreign, 'rev-parse', 'HEAD') },
    { recordId: 'foreign' },
  );
  mkdirSync(join(root, '.effective-flow', 'worktree-runs'), { recursive: true });
  writeFileSync(recordFile(root, 'foreign'), `${JSON.stringify(record)}\n`);
  const before = readFileSync(recordFile(root, 'foreign'));
  const cwds = [];
  const { runner } = interceptingRunner((args, request) => {
    cwds.push({ cwd: request.cwd, args });
    return undefined;
  });
  const opened = [];
  const fs = {
    open: async (target, ...rest) => {
      opened.push(target);
      return openPath(target, ...rest);
    },
  };
  const result = expectOk(
    await call(
      'worktree remove',
      { cwd: root, executionRoot: root, sessionId: SESSION, recordIds: ['foreign'] },
      { runner, fs },
    ),
  );
  assert.equal(result.items[0].code, 'NOT_ELIGIBLE', JSON.stringify(result));
  assert.ok(result.items[0].conditions.includes(4));
  assert.equal(existsSync(marker), false, 'the foreign fsmonitor command never ran');
  for (const { args } of cwds.filter(({ cwd }) => cwd === foreign)) {
    assert.deepEqual(args, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  }
  assert.deepEqual(
    opened.filter((target) => target.includes('.effective-flow-probe-')),
    [],
    'no sandbox probe was written anywhere',
  );
  assert.deepEqual(readFileSync(recordFile(root, 'foreign')), before);
  assert.deepEqual(lockDirs(root), []);
});

// ---------------------------------------------------------------------------------------------
// merge-gate purpose and its cleanup-only release

// Invariant: `record-init` applies its generic rejections to the merge-gate purpose: a path other
// than `<base>/<repo>/<SESSION_ID>-merge-gate`, a detached checkout and a tip that differs from
// `creationOid` are NOT_ELIGIBLE with their proof, and `delete-after-integration` is INVALID_INPUT.
test('record-init: a merge-gate record keeps the generic rejections', async (t) => {
  const options = { purpose: 'merge-gate', workflow: 'merge-gate' };
  const cases = [
    [
      'path',
      (root) =>
        makeRecord(root, addWorktree(root, { ...options, path: requiredPath(root) }), options),
    ],
    [
      'head-not-on-branch',
      (root) => {
        const wt = addWorktree(root, options);
        git(wt.worktreePath, 'switch', '-q', '--detach');
        return makeRecord(root, wt, options);
      },
    ],
    [
      'tip-not-creation-oid',
      (root) => {
        const wt = addWorktree(root, options);
        git(wt.worktreePath, 'commit', '-q', '--allow-empty', '-m', 'later');
        return makeRecord(root, wt, options);
      },
    ],
  ];
  for (const [proof, prepare] of cases) {
    const root = repository(t);
    const record = prepare(root);
    const outcome = expectOutcome(
      await call('worktree record-init', { cwd: root, executionRoot: root, record }),
      'NOT_ELIGIBLE',
    );
    assert.ok(outcome.proofs.includes(proof), `${proof}: ${JSON.stringify(outcome)}`);
    assert.equal(existsSync(recordFile(root)), false, proof);
  }
  const root = repository(t);
  const record = makeRecord(root, addWorktree(root, options), {
    ...options,
    overrides: { branchPolicy: 'delete-after-integration' },
  });
  expectError(
    await call('worktree record-init', { cwd: root, executionRoot: root, record }),
    'INVALID_INPUT',
  );
});

// Invariant: the release option widens condition 1 and waives condition 6 for purpose merge-gate
// only; the defaults, every other purpose and the claimable set stay as they were, and a missing
// or failed proof is `proof-unavailable`, never an empty result.
test('evaluateEligibility: mergeGateRelease applies to merge-gate only and fails closed', () => {
  const release = { removal: true, mergeGateRelease: true };
  const proven = { inProgress: [], unpushed: [] };
  const gate = {
    ...PASSING_FACTS,
    quarantineRetained: false,
    ignoredEndpoints: [],
    hiddenChanges: [],
    purpose: 'merge-gate',
    releaseProof: proven,
  };
  assert.deepEqual(CLAIMABLE_STATUSES, ['cleanup-ready', 'cleanup-failed']);
  assert.deepEqual(MERGE_GATE_RELEASE_STATUSES, [
    'aborted',
    'failed',
    'cleanup-ready',
    'cleanup-failed',
  ]);
  for (const status of ['aborted', 'failed']) {
    assert.deepEqual(evaluateEligibility({ ...gate, status }, { removal: true }), [1]);
    assert.deepEqual(assessEligibility({ ...gate, status }, release), {
      conditions: [],
      blockers: [],
    });
    const delivery = { ...gate, status, purpose: 'delivery' };
    assert.deepEqual(assessEligibility(delivery, release), { conditions: [1], blockers: [] });
  }
  const diverged = { ...gate, creationAncestor: false };
  assert.deepEqual(evaluateEligibility(diverged, { removal: true }), [6]);
  assert.deepEqual(evaluateEligibility(diverged, release), []);
  assert.deepEqual(evaluateEligibility({ ...diverged, purpose: 'delivery' }, release), [6]);
  assert.deepEqual(evaluateEligibility({ ...gate, status: 'active' }, release), [1]);
  assert.deepEqual(BLOCKERS, [
    'invalid-record-id',
    'invalid-json',
    'no-worktree-path',
    'record-locked',
    'ledger-present',
    'unsafe-ledger-directory',
    'status-not-terminal',
    'recorded-elsewhere',
    'half-gone',
    'worktree-present',
    'in-progress-operation',
    'unpushed-commits',
    'proof-unavailable',
  ]);
  for (const [releaseProof, blockers] of [
    [undefined, ['proof-unavailable']],
    [null, ['proof-unavailable']],
    [{ inProgress: null, unpushed: [] }, ['proof-unavailable']],
    [{ inProgress: [], unpushed: null }, ['proof-unavailable']],
    [{ inProgress: ['MERGE_HEAD'], unpushed: [] }, ['in-progress-operation']],
    [{ inProgress: [], unpushed: ['a'.repeat(40)] }, ['unpushed-commits']],
  ]) {
    const facts = { ...gate, releaseProof };
    assert.deepEqual(assessEligibility(facts, release).blockers, blockers);
    assert.deepEqual(assessEligibility(facts, { removal: true }).blockers, []);
  }
  // Where the proof does not apply (an `active` record, a half-gone or foreign worktree), the
  // conditions block alone and no blocker is reported.
  for (const change of [
    { status: 'active' },
    { commonDirMatches: false, gone: false },
    { commonDirMatches: false },
  ]) {
    const facts = { ...gate, releaseProof: undefined, ...change };
    assert.deepEqual(assessEligibility(facts, release).blockers, [], JSON.stringify(change));
  }
  assert.deepEqual(
    assessEligibility({ ...gate, commonDirMatches: false, gone: true, releaseProof: null }, release)
      .blockers,
    ['proof-unavailable'],
  );
});

// A merge-gate worktree and record moved to `status`; its branch tip is on a remote-tracking ref
// unless `pushed` is false.
async function mergeGateRecord(t, { status = 'aborted', pushed = true } = {}) {
  const root = repository(t);
  const options = { purpose: 'merge-gate', workflow: 'merge-gate' };
  const { worktree, record } = await initialized(root, options);
  if (pushed) git(root, 'update-ref', `refs/remotes/origin/${worktree.branch}`, worktree.head);
  if (status !== 'active')
    await moveTo(root, record, status, status === 'cleanup-ready' ? null : 'stopped');
  return { root, worktree, record };
}

function planEntry(planned, recordId) {
  const itemId = `worktree:${recordId}`;
  return {
    item: planned.items.find((entry) => entry.itemId === itemId),
    blocked: planned.blocked.find((entry) => entry.itemId === itemId),
  };
}

async function applyPlanned(root, planned, extra) {
  return call(
    'cleanup apply',
    {
      cwd: root,
      executionRoot: root,
      items: selection(
        planned,
        planned.items.map((item) => item.itemId),
      ),
    },
    extra,
  );
}

// Invariant: an aborted or failed merge-gate record whose present worktree is clean and holds no
// unpushed commit is a cleanup candidate; `cleanup apply` removes the worktree without force, keeps
// the head branch and deletes the record.
test('cleanup releases a present aborted or failed merge-gate worktree with nothing unpushed', async (t) => {
  for (const status of ['aborted', 'failed']) {
    const { root, worktree, record } = await mergeGateRecord(t, { status });
    const planned = await plan(root);
    const { item } = planEntry(planned, record.recordId);
    assert.ok(item, `${status}: ${JSON.stringify(planned.blocked)}`);
    assert.deepEqual([item.purpose, item.status, item.blockers], ['merge-gate', status, []]);
    const result = expectOk(await applyPlanned(root, planned));
    assert.deepEqual(
      result.items.map(({ itemId, ok, branch }) => [itemId, ok, branch?.outcome]),
      [[`worktree:${record.recordId}`, true, 'retained']],
    );
    assert.equal(existsSync(worktree.worktreePath), false);
    assert.equal(existsSync(recordFile(root)), false);
    assert.equal(git(root, 'rev-parse', `refs/heads/${worktree.branch}`), worktree.head);
  }
});

// Invariant: only cleanup passes the release option: `worktree remove` refuses an aborted
// merge-gate record with condition 1 and `worktree inspect`, session-scoped or not, reports it.
test('worktree remove and inspect never release an aborted merge-gate record', async (t) => {
  const { root, worktree, record } = await mergeGateRecord(t);
  const removed = expectOk(
    await call('worktree remove', {
      cwd: root,
      executionRoot: root,
      sessionId: SESSION,
      recordIds: [record.recordId],
    }),
  );
  assert.equal(removed.items[0].code, 'NOT_ELIGIBLE', JSON.stringify(removed));
  assert.ok(removed.items[0].conditions.includes(1));
  assert.deepEqual(removed.items[0].blockers, []);
  for (const input of [{}, { sessionId: SESSION }]) {
    const inspected = expectOk(
      await call('worktree inspect', { cwd: root, executionRoot: root, ...input }),
    );
    assert.deepEqual(inspected.records[0].conditions, [1]);
    assert.equal(Object.hasOwn(inspected.records[0], 'blockers'), false);
  }
  assert.ok(existsSync(worktree.worktreePath));
  assert.equal(readRecord(root).status, 'aborted');
});

// Invariant: a fully gone merge-gate worktree (unregistered, path absent) is released whether its
// branch still exists on a pushed tip or was deleted, and passes the pre-lock gone gate of
// `cleanup apply` without a Git call in the vanished path.
test('cleanup releases a fully gone merge-gate worktree whose branch is pushed or deleted', async (t) => {
  for (const deleteBranch of [false, true]) {
    const { root, worktree, record } = await mergeGateRecord(t);
    git(root, 'worktree', 'remove', worktree.worktreePath);
    if (deleteBranch) git(root, 'branch', '-q', '-D', worktree.branch);
    const planned = await plan(root);
    assert.ok(planEntry(planned, record.recordId).item, JSON.stringify(planned.blocked));
    const result = expectOk(await applyPlanned(root, planned));
    assert.deepEqual(
      result.items.map(({ ok, reconciledAbsent }) => [ok, reconciledAbsent]),
      [[true, true]],
      JSON.stringify(result),
    );
    assert.equal(existsSync(recordFile(root)), false);
  }
});

// Invariant: a fully gone merge-gate worktree whose surviving branch holds an unpushed commit stays
// blocked; a half-gone one (directory deleted, still registered) keeps every condition.
test('cleanup keeps a gone merge-gate record with an unpushed branch and a half-gone one', async (t) => {
  const gone = await mergeGateRecord(t, { pushed: false });
  git(gone.root, 'worktree', 'remove', gone.worktree.worktreePath);
  const blocked = planEntry(await plan(gone.root), gone.record.recordId).blocked;
  assert.deepEqual([blocked?.conditions, blocked?.blockers], [[], ['unpushed-commits']]);

  const half = await mergeGateRecord(t);
  rmSync(half.worktree.worktreePath, { recursive: true, force: true });
  const halfBlocked = planEntry(await plan(half.root), half.record.recordId).blocked;
  assert.ok(halfBlocked?.conditions.length > 0, JSON.stringify(halfBlocked));
  assert.deepEqual(halfBlocked?.blockers, [], 'a half-gone worktree gets no proof and no blocker');

  // An `active` merge-gate record is blocked by condition 1 alone: no proof runs for it, so its
  // unpushed commits are not a blocker.
  const active = await mergeGateRecord(t, { status: 'active', pushed: false });
  const activeBlocked = planEntry(await plan(active.root), active.record.recordId).blocked;
  assert.deepEqual([activeBlocked?.conditions, activeBlocked?.blockers], [[1], []]);
});

// Invariant: condition 6 is waived for the release: a branch rewritten off `creationOid` (a
// force-push after the stopped run) is released when nothing on it is unpushed.
test('cleanup releases a merge-gate branch diverged from creationOid with nothing unpushed', async (t) => {
  const { root, worktree, record } = await mergeGateRecord(t, { pushed: false });
  const tree = git(worktree.worktreePath, 'rev-parse', 'HEAD^{tree}');
  const rewritten = git(worktree.worktreePath, 'commit-tree', tree, '-m', 'rewritten');
  git(worktree.worktreePath, 'reset', '-q', '--hard', rewritten);
  git(root, 'update-ref', `refs/remotes/origin/${worktree.branch}`, rewritten);
  const inspected = expectOk(await call('worktree inspect', { cwd: root, executionRoot: root }));
  assert.ok(inspected.records[0].conditions.includes(6));
  const planned = await plan(root);
  assert.ok(planEntry(planned, record.recordId).item, JSON.stringify(planned.blocked));
});

// Invariant: an operation in progress blocks the release with `in-progress-operation`, and a proof
// Git call that fails blocks it with `proof-unavailable`; neither is treated as proven.
test('cleanup blocks a merge-gate release on an in-progress merge or an unavailable proof', async (t) => {
  const merging = await mergeGateRecord(t);
  const mergeHead = git(
    merging.worktree.worktreePath,
    'rev-parse',
    '--path-format=absolute',
    '--git-path',
    'MERGE_HEAD',
  );
  writeFileSync(mergeHead, `${merging.worktree.head}\n`);
  const inProgress = planEntry(await plan(merging.root), merging.record.recordId).blocked;
  assert.deepEqual([inProgress?.conditions, inProgress?.blockers], [[], ['in-progress-operation']]);

  const failing = await mergeGateRecord(t);
  const { runner } = interceptingRunner((args) =>
    args.includes('rev-list') && args.includes('--remotes')
      ? { status: 128, stdout: '', stderr: 'fatal: injected\n' }
      : undefined,
  );
  const planned = expectOk(
    await call('cleanup plan', { cwd: failing.root, executionRoot: failing.root }, { runner }),
  );
  const unavailable = planEntry(planned, failing.record.recordId).blocked;
  assert.deepEqual([unavailable?.conditions, unavailable?.blockers], [[], ['proof-unavailable']]);
});

// Invariant: the proof is re-derived from fresh evidence: an unpushed commit after the dry run
// makes a fresh plan list the record blocked with `unpushed-commits`, and the earlier digest is a
// whole-call PREVIEW_MISMATCH that carries the blockers.
test('cleanup apply refuses a merge-gate item that gained an unpushed commit', async (t) => {
  const { root, worktree, record } = await mergeGateRecord(t);
  const planned = await plan(root);
  assert.ok(planEntry(planned, record.recordId).item);
  git(worktree.worktreePath, 'commit', '-q', '--allow-empty', '-m', 'local');
  const fresh = planEntry(await plan(root), record.recordId).blocked;
  assert.deepEqual(fresh?.blockers, ['unpushed-commits']);
  const before = readFileSync(recordFile(root));
  const outcome = expectOutcome(await applyPlanned(root, planned), 'PREVIEW_MISMATCH');
  assert.deepEqual([outcome.reason, outcome.blockers], ['not-actionable', ['unpushed-commits']]);
  assert.deepEqual(readFileSync(recordFile(root)), before);
  assert.ok(existsSync(worktree.worktreePath));
});

// Invariant: the proof runs again under the record lock before the claim: a remote-tracking ref
// deleted after the recompute fails the item with NOT_ELIGIBLE and `unpushed-commits`, and neither
// the record nor the worktree changes.
test('cleanup apply re-proves a merge-gate release under the record lock', async (t) => {
  const { root, worktree, record } = await mergeGateRecord(t);
  const planned = await plan(root);
  const before = readFileSync(recordFile(root));
  const result = expectOk(
    await applyPlanned(root, planned, {
      onPhase: (name) => {
        if (name === 'underLock') {
          git(root, 'update-ref', '-d', `refs/remotes/origin/${worktree.branch}`);
        }
      },
    }),
  );
  assert.deepEqual(
    result.items.map(({ code, blockers }) => [code, blockers]),
    [['NOT_ELIGIBLE', ['unpushed-commits']]],
    JSON.stringify(result),
  );
  assert.deepEqual(readFileSync(recordFile(root)), before);
  assert.ok(existsSync(worktree.worktreePath));
  assert.equal(readRecord(root, record.recordId).status, 'aborted');
});

// Invariant: a failed removal of a released merge-gate worktree leaves the record `cleanup-failed`,
// which the next cleanup plan still guards by the proof.
test('a failed merge-gate removal is cleanup-failed and stays guarded by the proof', async (t) => {
  const { root, worktree, record } = await mergeGateRecord(t);
  const planned = await plan(root);
  const { runner } = interceptingRunner((args) =>
    args[0] === 'worktree' && args[1] === 'remove'
      ? { status: 128, stdout: '', stderr: 'fatal: injected refusal\n' }
      : undefined,
  );
  const result = expectOk(await applyPlanned(root, planned, { runner }));
  assert.equal(result.items[0].code, 'REMOVE_FAILED', JSON.stringify(result));
  assert.equal(readRecord(root).status, 'cleanup-failed');
  git(worktree.worktreePath, 'commit', '-q', '--allow-empty', '-m', 'local');
  const blocked = planEntry(await plan(root), record.recordId).blocked;
  assert.deepEqual(blocked?.blockers, ['unpushed-commits']);
});

// Invariant: `adoptionProofs` keeps rejecting every non-`delivery` record: an `aborted` or `failed`
// merge-gate record is never adopted (`purpose` is its only failed proof) and stays untouched.
test('transition: an aborted or failed merge-gate record is never adopted', async (t) => {
  for (const status of ['aborted', 'failed']) {
    const root = repository(t);
    const options = { purpose: 'merge-gate', workflow: 'merge-gate' };
    const { worktree, record } = await initialized(root, options);
    await moveTo(root, record, status, 'stopped');
    const before = readFileSync(recordFile(root));
    const outcome = expectOutcome(
      await call('worktree transition', {
        cwd: root,
        executionRoot: root,
        recordId: record.recordId,
        from: status,
        to: 'active',
        reason: null,
        sessionId: 'build-fedcba9876543210',
        branch: record.branch,
        workflow: record.workflow,
        fetchedHeadOid: record.creationOid,
      }),
      'NOT_ELIGIBLE',
    );
    assert.deepEqual([outcome.proofs, outcome.conditions], [['purpose'], []], status);
    assert.deepEqual(readFileSync(recordFile(root)), before, `${status} wrote nothing`);
    assert.ok(existsSync(worktree.worktreePath));
    assert.deepEqual(lockDirs(root), []);
  }
});

// Invariant: the session roots of `unrecordedWorktrees` include the dedicated
// `<SESSION_ID>-merge-gate` leaf: a registered worktree there that no record names is reported for
// its own session only.
test('inspect: an unrecorded merge-gate worktree is reported for its session', async (t) => {
  const root = repository(t);
  const worktree = addWorktree(root, { purpose: 'merge-gate' });
  const inspected = expectOk(
    await call('worktree inspect', { cwd: root, executionRoot: root, sessionId: SESSION }),
  );
  assert.deepEqual(
    inspected.unrecorded.map((entry) => entry.path),
    [worktree.worktreePath],
  );
  assert.equal(worktree.worktreePath, requiredPath(root, { purpose: 'merge-gate' }));
  const other = expectOk(
    await call('worktree inspect', {
      cwd: root,
      executionRoot: root,
      sessionId: 'build-2222222222222222',
    }),
  );
  assert.deepEqual(other.unrecorded, []);
});

// Invariant: every blocked `cleanup plan` entry carries a `blockers` array, and records of other
// purposes stay blocked by condition 1 exactly as before: an `aborted` or `failed` record of any
// purpose but merge-gate has no blockers, is never selectable, and a forged digest ends the call as
// a not-actionable PREVIEW_MISMATCH whose `blockers` is empty.
test('cleanup plan: blocked entries carry blockers and other purposes keep condition 1', async (t) => {
  const root = repository(t);
  const delivery = await initialized(root, { recordId: 'r-delivery' });
  await moveTo(root, delivery.record, 'aborted', 'stopped');
  const publication = await initialized(root, { purpose: 'plan-publication', recordId: 'r-plan' });
  await moveTo(root, publication.record, 'failed', 'stopped');
  mkdirSync(lockFile(root, 'orphan-1'));
  const planned = await plan(root);
  assert.deepEqual(planned.items, []);
  assert.ok(planned.blocked.length >= 3, JSON.stringify(planned.blocked));
  for (const entry of planned.blocked) {
    assert.ok(Array.isArray(entry.blockers), `${entry.itemId}: ${JSON.stringify(entry)}`);
    assert.deepEqual(entry.blockers, [], entry.itemId);
  }
  for (const id of ['r-delivery', 'r-plan']) {
    assert.deepEqual(planEntry(planned, id).blocked?.conditions, [1], id);
  }
  const digest = itemDigest({
    kind: 'worktree',
    recordId: delivery.record.recordId,
    worktreePath: delivery.record.worktreePath,
    branch: delivery.record.branch,
    tip: delivery.record.creationOid,
    branchPolicy: delivery.record.branchPolicy,
  });
  const before = readFileSync(recordFile(root, 'r-delivery'));
  const refused = expectOutcome(
    await call('cleanup apply', {
      cwd: root,
      executionRoot: root,
      items: { 'worktree:r-delivery': digest },
    }),
    'PREVIEW_MISMATCH',
  );
  assert.deepEqual(
    [refused.reason, refused.conditions, refused.blockers],
    ['not-actionable', [1], []],
  );
  assert.deepEqual(readFileSync(recordFile(root, 'r-delivery')), before);
  assert.ok(existsSync(delivery.worktree.worktreePath));
});

// Invariant: the release runs `git worktree remove` without `--force`, never deletes the branch,
// and runs no fetch: its proof reads only local refs (`refs/remotes/*` as they are).
test('cleanup releases a merge-gate worktree without force, branch deletion or fetch', async (t) => {
  const { root, worktree, record } = await mergeGateRecord(t);
  const { runner, calls } = interceptingRunner(() => undefined);
  const planned = expectOk(
    await call('cleanup plan', { cwd: root, executionRoot: root }, { runner }),
  );
  assert.ok(planEntry(planned, record.recordId).item, JSON.stringify(planned.blocked));
  const result = expectOk(await applyPlanned(root, planned, { runner }));
  assert.equal(result.items[0].ok, true, JSON.stringify(result));
  const removals = calls.filter((args) => args[0] === 'worktree' && args[1] === 'remove');
  assert.equal(removals.length, 1);
  assert.deepEqual(removals[0], ['worktree', 'remove', worktree.worktreePath]);
  assert.ok(!calls.some((args) => args.includes('fetch')), 'no fetch');
  assert.ok(!calls.some((args) => args.some((arg) => arg === '--force' || arg === '-f')));
  assert.ok(!calls.some((args) => args[0] === 'branch' || args[0] === 'push'));
  assert.ok(!calls.some((args) => args[0] === 'update-ref'));
  assert.equal(git(root, 'rev-parse', `refs/heads/${worktree.branch}`), worktree.head);
  assert.equal(existsSync(recordFile(root)), false);
});

// Invariant: the fully gone release runs no Git call in the vanished path: the pre-lock gone gate
// reads the filesystem and the registry from the runtime-state root only.
test('cleanup releases a gone merge-gate worktree without a Git call in the vanished path', async (t) => {
  const { root, worktree, record } = await mergeGateRecord(t);
  git(root, 'worktree', 'remove', worktree.worktreePath);
  const cwds = [];
  const { runner, calls } = interceptingRunner((args, request) => {
    cwds.push(request.cwd);
    return undefined;
  });
  const planned = expectOk(
    await call('cleanup plan', { cwd: root, executionRoot: root }, { runner }),
  );
  assert.ok(planEntry(planned, record.recordId).item, JSON.stringify(planned.blocked));
  const result = expectOk(await applyPlanned(root, planned, { runner }));
  assert.deepEqual([result.items[0].ok, result.items[0].reconciledAbsent], [true, true]);
  assert.ok(!cwds.includes(worktree.worktreePath), 'no Git call ran in the vanished path');
  assert.ok(!calls.some((args) => args.includes('fetch')), 'no fetch');
  assert.equal(existsSync(recordFile(root)), false);
  assert.ok(!calls.some((args) => args[0] === 'branch'), 'the branch is never deleted');
  assert.equal(git(root, 'rev-parse', `refs/heads/${worktree.branch}`), worktree.head);
});

// Invariant: the in-progress detection covers directory markers and fails closed: a `rebase-merge/`
// directory at its `--git-path` location is `in-progress-operation`, and a failed
// `rev-parse --git-path` call is `proof-unavailable`.
test('cleanup blocks a merge-gate release on a rebase directory or a failed git-path lookup', async (t) => {
  const rebasing = await mergeGateRecord(t);
  const marker = git(
    rebasing.worktree.worktreePath,
    'rev-parse',
    '--path-format=absolute',
    '--git-path',
    'rebase-merge',
  );
  mkdirSync(marker);
  const rebase = planEntry(await plan(rebasing.root), rebasing.record.recordId).blocked;
  assert.deepEqual([rebase?.conditions, rebase?.blockers], [[], ['in-progress-operation']]);

  const failing = await mergeGateRecord(t);
  const { runner } = interceptingRunner((args) =>
    args.includes('rev-parse') && args.includes('--git-path')
      ? { status: 128, stdout: '', stderr: 'fatal: injected\n' }
      : undefined,
  );
  const planned = expectOk(
    await call('cleanup plan', { cwd: failing.root, executionRoot: failing.root }, { runner }),
  );
  const unavailable = planEntry(planned, failing.record.recordId).blocked;
  assert.deepEqual([unavailable?.conditions, unavailable?.blockers], [[], ['proof-unavailable']]);
});

// Invariant: the fully-gone proof fails closed too: a failed branch lookup from the main checkout
// blocks the record with `proof-unavailable`, and `cleanup apply` removes nothing.
test('cleanup blocks a gone merge-gate record whose branch lookup fails', async (t) => {
  const { root, worktree, record } = await mergeGateRecord(t);
  git(root, 'worktree', 'remove', worktree.worktreePath);
  const { runner } = interceptingRunner((args) =>
    args[0] === 'for-each-ref' && args.includes(`refs/heads/${worktree.branch}`)
      ? { status: 128, stdout: '', stderr: 'fatal: injected\n' }
      : undefined,
  );
  const planned = expectOk(
    await call('cleanup plan', { cwd: root, executionRoot: root }, { runner }),
  );
  const blocked = planEntry(planned, record.recordId).blocked;
  assert.deepEqual([blocked?.conditions, blocked?.blockers], [[], ['proof-unavailable']]);
  const before = readFileSync(recordFile(root));
  const clean = await plan(root);
  const outcome = expectOutcome(await applyPlanned(root, clean, { runner }), 'PREVIEW_MISMATCH');
  assert.deepEqual(outcome.blockers, ['proof-unavailable']);
  assert.deepEqual(readFileSync(recordFile(root)), before);
});

// Invariant: a gone merge-gate record whose branch survives is re-proved at apply time: a
// remote-tracking ref deleted after the dry run (tip unchanged) ends the call as PREVIEW_MISMATCH
// with `unpushed-commits`, and the record stays.
test('cleanup apply refuses a gone merge-gate record whose branch lost its remote-tracking ref', async (t) => {
  const { root, worktree, record } = await mergeGateRecord(t);
  git(root, 'worktree', 'remove', worktree.worktreePath);
  const planned = await plan(root);
  assert.ok(planEntry(planned, record.recordId).item, JSON.stringify(planned.blocked));
  git(root, 'update-ref', '-d', `refs/remotes/origin/${worktree.branch}`);
  const before = readFileSync(recordFile(root));
  const outcome = expectOutcome(await applyPlanned(root, planned), 'PREVIEW_MISMATCH');
  assert.deepEqual([outcome.reason, outcome.blockers], ['not-actionable', ['unpushed-commits']]);
  assert.deepEqual(readFileSync(recordFile(root)), before);
});

// Invariant: every blocked `cleanup plan` entry carries a `blockers` array, a blocked legacy
// runtime directory included (empty: its reasons stay in `failures`).
test('cleanup plan gives a blocked legacy entry an empty blockers array', async (t) => {
  const root = repository(t);
  mkdirSync(join(root, '.firmo'));
  writeFileSync(join(root, '.firmo', 'note.txt'), 'not carried over\n');
  const planned = await plan(root);
  const legacy = planned.blocked.find((entry) => entry.itemId === 'legacy:.firmo');
  assert.ok(legacy, JSON.stringify(planned));
  assert.ok(legacy.failures.length > 0);
  assert.deepEqual(legacy.blockers, []);
});

// Invariant: the pre-lock gone gate of `cleanup apply` re-derives the proof itself: when the branch
// lookup passes in the recompute and fails in the gate, the item is NOT_ELIGIBLE with
// `proof-unavailable` before any lock, probe or write.
test('cleanup apply: the pre-lock gone gate refuses a gone merge-gate record whose proof fails', async (t) => {
  const { root, worktree, record } = await mergeGateRecord(t);
  git(root, 'worktree', 'remove', worktree.worktreePath);
  const planned = await plan(root);
  assert.ok(planEntry(planned, record.recordId).item, JSON.stringify(planned.blocked));
  let lookups = 0;
  const { runner } = interceptingRunner((args) => {
    if (args[0] !== 'for-each-ref' || !args.includes(`refs/heads/${worktree.branch}`)) {
      return undefined;
    }
    lookups += 1;
    return lookups === 2 ? { status: 128, stdout: '', stderr: 'fatal: injected\n' } : undefined;
  });
  const before = readFileSync(recordFile(root));
  const result = expectOk(await applyPlanned(root, planned, { runner }));
  assert.equal(lookups, 2, 'one lookup in the recompute, one in the pre-lock gate');
  assert.deepEqual(
    result.items.map(({ code, blockers }) => [code, blockers]),
    [['NOT_ELIGIBLE', ['proof-unavailable']]],
    JSON.stringify(result),
  );
  assert.deepEqual(lockDirs(root), []);
  assert.deepEqual(readFileSync(recordFile(root)), before);
});

// ---------------------------------------------------------------------------------------------
// The `invalid-record` cleanup class

// A linked worktree in the default base directory whose tip is on a remote-tracking ref, so
// nothing on it is unpushed.
function pushedWorktree(root, name = 'pr-123-conflict') {
  const branch = `pr/${name}`;
  const worktree = addWorktree(root, { path: join(baseDir(root), name), branch });
  git(root, 'update-ref', `refs/remotes/origin/${branch}`, worktree.head);
  return worktree;
}

// A worktree-shaped value for a path that never existed.
function absentWorktree(root, name = 'pr-456-base-merge') {
  return {
    worktreePath: join(baseDir(root), name),
    branch: `pr/${name}`,
    head: git(root, 'rev-parse', 'HEAD'),
  };
}

function invalidEntry(planned, recordId) {
  const itemId = `invalid-record:${recordId}`;
  return {
    item: planned.items.find((entry) => entry.itemId === itemId),
    blocked: planned.blocked.find((entry) => entry.itemId === itemId),
  };
}

function applyItems(root, planned, ids, extra) {
  return call(
    'cleanup apply',
    { cwd: root, executionRoot: root, items: selection(planned, ids) },
    extra,
  );
}

// Invariant: the issue's `pr-conflict-resolution` records, `failed` or `aborted`, whose worktree is
// still registered and present are blocked as `worktree-present` without an action, however clean
// and pushed: cleanup never removes that worktree, runs no Git call in it, and no free-text field
// of the record reaches the plan. Once the user has run `git worktree remove <path>`, the next plan
// offers the record as `absent`, and `cleanup apply` deletes only its file and keeps the branch.
test('cleanup keeps the present worktree of a stopped pr-conflict-resolution record', async (t) => {
  for (const status of ['failed', 'aborted']) {
    const root = repository(t);
    const worktree = pushedWorktree(root);
    const record = legacyRecord(root, worktree, { status });
    writeRecordFile(root, record.recordId, record);
    const inside = [];
    const { runner, calls } = interceptingRunner((args, request) => {
      if (request.cwd === worktree.worktreePath) inside.push(args);
      return undefined;
    });
    const planned = expectOk(
      await call('cleanup plan', { cwd: root, executionRoot: root }, { runner }),
    );
    const { item, blocked } = invalidEntry(planned, record.recordId);
    assert.equal(item, undefined, `${status}: not an item`);
    assert.deepEqual(
      blocked,
      {
        itemId: `invalid-record:${record.recordId}`,
        kind: 'invalidRecord',
        recordId: record.recordId,
        schemaReason: 'purpose',
        evidence: {
          schemaReason: 'purpose',
          worktreePath: worktree.worktreePath,
          registrations: 1,
          present: true,
          head: worktree.head,
          branch: worktree.branch,
        },
        blockers: ['worktree-present'],
      },
      `${status}: ${JSON.stringify(planned.blocked)}`,
    );
    assert.ok(
      !planned.items.concat(planned.blocked).some((e) => e.itemId?.startsWith('worktree:')),
    );
    const shown = JSON.stringify(planned);
    for (const text of [
      record.reason,
      record.workflow,
      record.sessionId,
      'pr-conflict-resolution',
    ]) {
      assert.ok(!shown.includes(text), `the plan never echoes ${text}`);
    }
    const before = readFileSync(recordFile(root, record.recordId));
    const refused = expectOutcome(
      await call(
        'cleanup apply',
        { cwd: root, executionRoot: root, items: { [blocked.itemId]: 'a'.repeat(64) } },
        { runner },
      ),
      'PREVIEW_MISMATCH',
    );
    assert.deepEqual([refused.reason, refused.blockers], ['not-actionable', ['worktree-present']]);
    assert.ok(existsSync(worktree.worktreePath), `${status}: the worktree stays`);
    assert.deepEqual(readFileSync(recordFile(root, record.recordId)), before);
    assert.deepEqual(inside, [], `${status}: no Git call runs in the worktree`);

    // The user's manual step, then a rerun of cleanup.
    git(root, 'worktree', 'remove', worktree.worktreePath);
    const again = await plan(root);
    const offered = invalidEntry(again, record.recordId).item;
    assert.deepEqual(
      [offered?.action, offered?.evidence.registrations, offered?.evidence.present],
      ['absent', 0, false],
      JSON.stringify(again.blocked),
    );
    const result = expectOk(await applyItems(root, again, [offered.itemId], { runner }));
    assert.deepEqual(
      result.items.map(({ itemId, ok, action, recordDeleted }) => [
        itemId,
        ok,
        action,
        recordDeleted,
      ]),
      [[offered.itemId, true, 'absent', true]],
      JSON.stringify(result),
    );
    assert.equal(existsSync(recordFile(root, record.recordId)), false);
    assert.equal(git(root, 'rev-parse', `refs/heads/${worktree.branch}`), worktree.head);
    assert.ok(!calls.some((args) => args[0] === 'worktree' && args[1] === 'remove'));
    assert.ok(!calls.some((args) => args.some((arg) => ['--force', '-f', 'prune'].includes(arg))));
    assert.ok(!calls.some((args) => ['branch', 'update-ref', 'fetch'].includes(args[0])));
    assert.deepEqual(lockDirs(root), []);
  }
});

// Invariant: an invalid record whose path is unregistered and absent (the issue's
// `base-into-head-merge` record, or one whose receipt carries `setupStatus: "completed"`) is an
// `absent` item: `cleanup apply` deletes only the record file and runs no `git worktree remove`.
test('cleanup deletes only the record file of an absent base-into-head-merge or setupStatus record', async (t) => {
  const root = repository(t);
  const merge = legacyRecord(root, absentWorktree(root), {
    recordId: 'legacy-merge',
    purpose: 'base-into-head-merge',
    status: 'aborted',
  });
  writeRecordFile(root, merge.recordId, merge);
  const setup = absentWorktree(root, 'build-setup');
  const completed = makeRecord(root, setup, { recordId: 'legacy-setup' });
  writeRecordFile(root, completed.recordId, {
    ...completed,
    receipt: { ...completed.receipt, setupStatus: 'completed' },
    status: 'cleanup-ready',
  });
  const planned = await plan(root);
  assert.deepEqual(
    ['legacy-merge', 'legacy-setup'].map((id) => {
      const { item } = invalidEntry(planned, id);
      return [id, item?.schemaReason, item?.action, item?.evidence.present];
    }),
    [
      ['legacy-merge', 'purpose', 'absent', false],
      ['legacy-setup', 'receipt-setup-status', 'absent', false],
    ],
    JSON.stringify(planned.blocked),
  );
  const { runner, calls } = interceptingRunner(() => undefined);
  const result = expectOk(
    await applyItems(
      root,
      planned,
      ['invalid-record:legacy-merge', 'invalid-record:legacy-setup'],
      {
        runner,
      },
    ),
  );
  assert.deepEqual(
    result.items.map(({ itemId, ok, action, recordDeleted }) => [
      itemId,
      ok,
      action,
      recordDeleted,
    ]),
    [
      ['invalid-record:legacy-merge', true, 'absent', true],
      ['invalid-record:legacy-setup', true, 'absent', true],
    ],
  );
  assert.ok(!calls.some((args) => args[0] === 'worktree' && args[1] === 'remove'));
  assert.equal(existsSync(recordFile(root, 'legacy-merge')), false);
  assert.equal(existsSync(recordFile(root, 'legacy-setup')), false);
});

// Invariant: terminal invalid records that name one path never block each other: while its worktree
// is present each is blocked by `worktree-present` alone, and once the user has removed it every
// one is an `absent` item that one `cleanup apply` retires.
test('terminal invalid records naming one path are retired together once it is gone', async (t) => {
  const root = repository(t);
  const worktree = pushedWorktree(root);
  const ids = ['legacy-a', 'legacy-b', 'legacy-c'];
  for (const [index, recordId] of ids.entries()) {
    const status = ['failed', 'aborted', 'cleanup-failed'][index];
    writeRecordFile(root, recordId, legacyRecord(root, worktree, { recordId, status }));
  }
  const planned = await plan(root);
  assert.deepEqual(
    ids.map((id) => invalidEntry(planned, id).blocked?.blockers),
    [['worktree-present'], ['worktree-present'], ['worktree-present']],
    JSON.stringify(planned.blocked),
  );
  git(root, 'worktree', 'remove', worktree.worktreePath);
  const again = await plan(root);
  assert.deepEqual(
    ids.map((id) => invalidEntry(again, id).item?.action),
    ['absent', 'absent', 'absent'],
    JSON.stringify(again.blocked),
  );
  const itemIds = ids.map((id) => `invalid-record:${id}`);
  const result = expectOk(await applyItems(root, again, itemIds));
  assert.deepEqual(
    result.items.map(({ itemId, ok }) => [itemId, ok]),
    itemIds.map((itemId) => [itemId, true]),
    JSON.stringify(result),
  );
  for (const id of ids) assert.equal(existsSync(recordFile(root, id)), false, id);
  assert.equal(git(root, 'rev-parse', `refs/heads/${worktree.branch}`), worktree.head);
  assert.deepEqual(lockDirs(root), []);
});

// Invariant: an invalid record appears exactly once, as an `invalid-record` item or a blocked
// `invalid-record` entry with `schemaReason` and `blockers` but no `reason`, never as a `worktree:`
// entry; a `*.json` name that is no record ID is blocked under the hash of its name, which is never
// echoed; the guard's temporary files are not record files. `worktree inspect` and `worktree remove`
// keep their behavior for an invalid record.
test('cleanup plan lists each invalid record once and never echoes a foreign file name', async (t) => {
  const root = repository(t);
  const live = legacyRecord(root, absentWorktree(root), {
    recordId: 'legacy-live',
    status: 'active',
  });
  writeRecordFile(root, live.recordId, live);
  const foreignName = 'not a record id.json';
  const dir = join(root, '.effective-flow', 'worktree-runs');
  writeFileSync(join(dir, foreignName), '{}\n');
  writeFileSync(join(dir, '.legacy-live.json.0123456789abcdef.tmp'), '{}\n');
  const planned = await plan(root);
  const { item, blocked } = invalidEntry(planned, live.recordId);
  assert.equal(item, undefined);
  assert.deepEqual(blocked, {
    itemId: 'invalid-record:legacy-live',
    kind: 'invalidRecord',
    recordId: 'legacy-live',
    schemaReason: 'purpose',
    action: 'absent',
    evidence: {
      schemaReason: 'purpose',
      worktreePath: live.worktreePath,
      registrations: 0,
      present: false,
      head: null,
      branch: null,
    },
    blockers: ['status-not-terminal'],
  });
  assert.equal(Object.hasOwn(blocked, 'reason'), false);
  const foreign = planned.blocked.filter((entry) => entry.itemId === null);
  assert.deepEqual(foreign, [
    {
      itemId: null,
      kind: 'invalidRecord',
      fileNameSha256: createHash('sha256').update(foreignName).digest('hex'),
      blockers: ['invalid-record-id'],
    },
  ]);
  const shown = JSON.stringify(planned);
  assert.ok(!shown.includes('not a record id'), 'the foreign name is never echoed');
  assert.ok(!planned.blocked.some((entry) => entry.itemId === 'worktree:legacy-live'));
  const inspected = expectOk(await call('worktree inspect', { cwd: root, executionRoot: root }));
  assert.ok(
    inspected.records.some((entry) => entry.recordId === 'legacy-live' && entry.valid === false),
    'worktree inspect still reports the invalid record',
  );
  const removed = expectOk(
    await call('worktree remove', {
      cwd: root,
      executionRoot: root,
      sessionId: SESSION,
      recordIds: ['legacy-live'],
    }),
  );
  assert.equal(removed.items[0].code, 'INVALID_STATE');
  assert.ok(existsSync(recordFile(root, 'legacy-live')));
});

// Invariant: `cleanup plan` reads every record file once, so a record that turns schema-invalid
// mid-plan still lands in exactly one class: the `worktree:` item of the bytes it read, never also
// an `invalid-record:` entry.
test('cleanup plan classifies a record that turns invalid mid-plan exactly once', async (t) => {
  const { root } = await readyWorktrees(t, 1);
  const expected = await plan(root);
  let opens = 0;
  const racing = {
    open: async (target, ...rest) => {
      const handle = await openPath(target, ...rest);
      if (target !== recordFile(root, 'r1') || ++opens > 1) return handle;
      const content = await handle.readFile();
      const stat = await handle.stat({ bigint: true });
      await handle.close();
      // Same inode, new bytes: any later read of the record would find it invalid.
      writeFileSync(target, '{"schemaVersion": 1,');
      return { stat: async () => stat, readFile: async () => content, close: async () => {} };
    },
  };
  const result = expectOk(
    await call('cleanup plan', { cwd: root, executionRoot: root }, { fs: racing }),
  );
  assert.equal(opens, 1, 'the record was read exactly once');
  const listed = [...result.items, ...result.blocked].filter((entry) =>
    ['worktree:r1', 'invalid-record:r1'].includes(entry.itemId),
  );
  assert.deepEqual(
    listed.map(({ itemId, itemDigest }) => [itemId, itemDigest]),
    expected.items
      .filter((entry) => entry.itemId === 'worktree:r1')
      .map(({ itemId, itemDigest }) => [itemId, itemDigest]),
  );
  assert.equal(invalidEntry(await plan(root), 'r1').blocked?.schemaReason, 'invalid-json');
});

// Invariant: only `cleanup plan` (no session) leaves a worktree an invalid record names out of
// `unrecorded`, since its `invalid-record` entry accounts for it; session-scoped `worktree inspect`
// keeps reporting that worktree under `unrecorded`.
test('only cleanup plan leaves a worktree an invalid record names out of unrecorded', async (t) => {
  const root = repository(t);
  const worktree = addWorktree(root);
  writeRecordFile(root, 'legacy-1', legacyRecord(root, worktree, { status: 'active' }));
  const planned = await plan(root);
  assert.deepEqual(planned.unrecorded, []);
  assert.ok(invalidEntry(planned, 'legacy-1').blocked);
  const inspected = expectOk(
    await call('worktree inspect', { cwd: root, executionRoot: root, sessionId: SESSION }),
  );
  assert.deepEqual(
    inspected.unrecorded.map((entry) => entry.path),
    [worktree.worktreePath],
  );
});

// One blocker case: `setup(t)` returns the root, the record ID and optional `extra` deps; the
// plan must list the record blocked with every `blockers` entry in `expected` and `action`.
async function expectBlocked(t, name, setup, expected, action) {
  const { root, recordId, extra } = await setup(t);
  const planned = expectOk(await call('cleanup plan', { cwd: root, executionRoot: root }, extra));
  const { item, blocked } = invalidEntry(planned, recordId);
  assert.equal(item, undefined, `${name}: not an item`);
  assert.ok(blocked, `${name}: ${JSON.stringify(planned)}`);
  for (const blocker of expected) {
    assert.ok(blocked.blockers.includes(blocker), `${name}: ${JSON.stringify(blocked)}`);
  }
  assert.equal(blocked.action, action, `${name}: action`);
  assert.equal(Object.hasOwn(blocked, 'reason'), false, `${name}: no reason`);
  return { root, planned, blocked };
}

// A root with one `failed` legacy record naming `worktree` (default: a pushed present worktree).
async function legacyAt(t, worktreeOf = pushedWorktree, overrides = {}) {
  const root = repository(t);
  const worktree = worktreeOf(root);
  const record = legacyRecord(root, worktree, { overrides });
  writeRecordFile(root, record.recordId, record);
  return { root, recordId: record.recordId, worktree, record };
}

// Invariant: each file- and field-level fact blocks both actions alone: unreadable JSON, a missing
// or unnormalized path, a held record lock, a ledger, an unsafe ledger directory and a status that
// is not terminal (missing and unknown included). Each names the action it was evaluated for.
test('invalid-record blockers that apply to both actions block an absent record', async (t) => {
  for (const [name, setup, expected, action] of [
    [
      'invalid-json',
      async (t2) => {
        const root = repository(t2);
        writeRecordFile(root, 'legacy-1', '{"schemaVersion": 1,');
        return { root, recordId: 'legacy-1' };
      },
      ['invalid-json'],
      undefined,
    ],
    [
      'non-object JSON',
      async (t2) => {
        const root = repository(t2);
        writeRecordFile(root, 'legacy-1', '[]\n');
        return { root, recordId: 'legacy-1' };
      },
      ['invalid-json'],
      undefined,
    ],
    [
      'no-worktree-path',
      async (t2) => legacyAt(t2, absentWorktree, { worktreePath: 'relative/path' }),
      ['no-worktree-path'],
      undefined,
    ],
    [
      'no-worktree-path (not normalized)',
      async (t2) => {
        const fixture = await legacyAt(t2, absentWorktree);
        writeRecordFile(fixture.root, fixture.recordId, {
          ...fixture.record,
          worktreePath: `${fixture.record.worktreePath}/../x/`,
        });
        return fixture;
      },
      ['no-worktree-path'],
      undefined,
    ],
    [
      'record-locked',
      async (t2) => {
        const fixture = await legacyAt(t2, absentWorktree);
        mkdirSync(lockFile(fixture.root, fixture.recordId));
        return fixture;
      },
      ['record-locked'],
      'absent',
    ],
    [
      'ledger-present',
      async (t2) => {
        const fixture = await legacyAt(t2, absentWorktree);
        const ledgers = join(fixture.root, '.effective-flow', 'worktree-runs', 'ledgers');
        mkdirSync(ledgers);
        writeFileSync(join(ledgers, `${fixture.recordId}.ledger`), '{}\n');
        return fixture;
      },
      ['ledger-present'],
      'absent',
    ],
    [
      'unsafe-ledger-directory',
      async (t2) => {
        const fixture = await legacyAt(t2, absentWorktree);
        writeFileSync(join(fixture.root, '.effective-flow', 'worktree-runs', 'ledgers'), 'x\n');
        return fixture;
      },
      ['unsafe-ledger-directory'],
      'absent',
    ],
    [
      'status-not-terminal (missing)',
      async (t2) => {
        const fixture = await legacyAt(t2, absentWorktree);
        const { status, ...rest } = fixture.record;
        writeRecordFile(fixture.root, fixture.recordId, rest);
        return fixture;
      },
      ['status-not-terminal'],
      'absent',
    ],
    [
      'status-not-terminal (unknown)',
      async (t2) => legacyAt(t2, absentWorktree, { status: 'completed' }),
      ['status-not-terminal'],
      'absent',
    ],
  ]) {
    const { blocked } = await expectBlocked(t, name, setup, expected, action);
    if (name.startsWith('status') || name === 'record-locked' || name.startsWith('ledger')) {
      assert.deepEqual(blocked.blockers, expected, `${name}: alone`);
    }
  }
  assert.deepEqual(INVALID_RECORD_TERMINAL_STATUSES, [
    'aborted',
    'failed',
    'cleanup-ready',
    'cleanup-failed',
  ]);
});

// Invariant: `recorded-elsewhere` is computed from the records alone: a valid record's path, a
// non-terminal invalid record's path, or a path in a valid `apply-review` record's session
// directory blocks the item; a fresh worktree is never removed on the strength of an invalid record.
test('an invalid record whose path another record names is recorded-elsewhere', async (t) => {
  // A valid (active) record names the same, present worktree.
  const validRoot = repository(t);
  const { worktree } = await initialized(validRoot);
  writeRecordFile(validRoot, 'legacy-1', legacyRecord(validRoot, worktree));
  const valid = await expectBlocked(
    t,
    'valid record',
    async () => ({ root: validRoot, recordId: 'legacy-1' }),
    ['recorded-elsewhere'],
    undefined,
  );
  assert.ok(existsSync(worktree.worktreePath));
  assert.deepEqual(planEntry(valid.planned, 'record-1').blocked?.conditions, [1]);

  // A non-terminal invalid record blocks a terminal one naming its path, not the other way round.
  const sharedRoot = repository(t);
  const absent = absentWorktree(sharedRoot);
  writeRecordFile(
    sharedRoot,
    'legacy-done',
    legacyRecord(sharedRoot, absent, { recordId: 'legacy-done' }),
  );
  writeRecordFile(
    sharedRoot,
    'legacy-live',
    legacyRecord(sharedRoot, absent, { recordId: 'legacy-live', status: 'active' }),
  );
  const shared = await expectBlocked(
    t,
    'non-terminal invalid record',
    async () => ({ root: sharedRoot, recordId: 'legacy-done' }),
    ['recorded-elsewhere'],
    'absent',
  );
  assert.deepEqual(invalidEntry(shared.planned, 'legacy-live').blocked?.blockers, [
    'status-not-terminal',
  ]);

  // The unnormalized path of a non-terminal invalid record (a trailing `/`) still blocks.
  const slashRoot = repository(t);
  const slashed = absentWorktree(slashRoot);
  writeRecordFile(
    slashRoot,
    'legacy-done',
    legacyRecord(slashRoot, slashed, { recordId: 'legacy-done' }),
  );
  writeRecordFile(
    slashRoot,
    'legacy-live',
    legacyRecord(
      slashRoot,
      { ...slashed, worktreePath: `${slashed.worktreePath}/` },
      { recordId: 'legacy-live', status: 'active' },
    ),
  );
  const slash = await expectBlocked(
    t,
    'unnormalized non-terminal path',
    async () => ({ root: slashRoot, recordId: 'legacy-done' }),
    ['recorded-elsewhere'],
    'absent',
  );
  assert.deepEqual(slash.blocked.blockers, ['recorded-elsewhere']);

  // A path below a valid apply-review record's session directory.
  const reviewRoot = repository(t);
  await initialized(reviewRoot, { purpose: 'apply-review', component: 'c1', recordId: 'r1' });
  const sibling = {
    worktreePath: requiredPath(reviewRoot, { purpose: 'apply-review', component: 'c2' }),
    branch: 'pr/sibling',
    head: git(reviewRoot, 'rev-parse', 'HEAD'),
  };
  writeRecordFile(reviewRoot, 'legacy-1', legacyRecord(reviewRoot, sibling));
  const review = await expectBlocked(
    t,
    'apply-review session directory',
    async () => ({ root: reviewRoot, recordId: 'legacy-1' }),
    ['recorded-elsewhere'],
    'absent',
  );
  assert.deepEqual(review.blocked.blockers, ['recorded-elsewhere']);
});

// Invariant: a half-gone worktree (registered without its directory, or a directory without a
// registration) leaves no action and blocks; cleanup never prunes it.
test('an invalid record whose worktree is half gone is blocked without an action', async (t) => {
  await expectBlocked(
    t,
    'registered without directory',
    async (t2) => {
      const fixture = await legacyAt(t2);
      rmSync(fixture.worktree.worktreePath, { recursive: true, force: true });
      return fixture;
    },
    ['half-gone'],
    undefined,
  );
  await expectBlocked(
    t,
    'directory without registration',
    async (t2) => {
      const fixture = await legacyAt(t2, absentWorktree);
      mkdirSync(fixture.record.worktreePath, { recursive: true });
      return fixture;
    },
    ['half-gone'],
    undefined,
  );
});

// Invariant: a worktree an invalid record names that is still registered and present is
// `worktree-present` whatever it looks like and whatever the record claims (`cleanup-ready`, its
// own ownership, a branch to delete): clean and pushed, dirty, with unpushed commits, outside the
// base directories, the main checkout, the linked execution root, a locked registration, several
// registrations or a symlinked path. It has no action, and a selection of it with a made-up digest
// ends before any write with the worktree and the record file as they were.
test('an invalid record whose worktree is present is worktree-present and never removed', async (t) => {
  const claims = {
    status: 'cleanup-ready',
    ownership: 'effective-flow-created',
    branchPolicy: 'delete-after-integration',
  };
  const outside = (root) =>
    addWorktree(root, { path: join(root, '.effective-flow', 'elsewhere', 'wt'), branch: 'pr/x' });
  const mainCheckout = (root) => ({
    worktreePath: root,
    branch: 'main',
    head: git(root, 'rev-parse', 'HEAD'),
  });
  const none = () => {};
  for (const [name, worktreeOf, mutate, linkedExecutionRoot] of [
    ['clean and pushed', pushedWorktree, none],
    [
      'dirty',
      pushedWorktree,
      ({ worktree }) => writeFileSync(join(worktree.worktreePath, 'late.txt'), 'x\n'),
    ],
    [
      'unpushed commits',
      pushedWorktree,
      ({ worktree }) => git(worktree.worktreePath, 'commit', '-q', '--allow-empty', '-m', 'local'),
    ],
    ['outside the base directories', outside, none],
    ['the main checkout', mainCheckout, none],
    ['the linked execution root', pushedWorktree, none, true],
    [
      'a locked registration',
      pushedWorktree,
      ({ root, worktree }) => git(root, 'worktree', 'lock', worktree.worktreePath),
    ],
    [
      'several registrations',
      pushedWorktree,
      ({ worktree }) => {
        const admin = git(
          worktree.worktreePath,
          'rev-parse',
          '--path-format=absolute',
          '--git-dir',
        );
        cpSync(admin, `${admin}-copy`, { recursive: true });
      },
    ],
    [
      'a symlinked path',
      pushedWorktree,
      ({ root, recordId, record, worktree }) => {
        const alias = join(baseDir(root), 'alias');
        symlinkSync(worktree.worktreePath, alias);
        writeRecordFile(root, recordId, { ...record, worktreePath: alias });
      },
    ],
  ]) {
    const fixture = await legacyAt(t, worktreeOf, claims);
    mutate(fixture);
    const input = {
      cwd: fixture.root,
      executionRoot: linkedExecutionRoot ? fixture.worktree.worktreePath : fixture.root,
    };
    const planned = expectOk(await call('cleanup plan', input));
    const { item, blocked } = invalidEntry(planned, fixture.recordId);
    assert.equal(item, undefined, `${name}: not an item`);
    assert.deepEqual(
      [blocked?.blockers, Object.hasOwn(blocked ?? {}, 'action')],
      [['worktree-present'], false],
      `${name}: ${JSON.stringify(planned.blocked)}`,
    );
    const before = readFileSync(recordFile(fixture.root, fixture.recordId));
    const refused = expectOutcome(
      await call('cleanup apply', {
        ...input,
        items: { [`invalid-record:${fixture.recordId}`]: 'a'.repeat(64) },
      }),
      'PREVIEW_MISMATCH',
    );
    assert.deepEqual(
      [refused.reason, refused.blockers],
      ['not-actionable', ['worktree-present']],
      name,
    );
    assert.ok(existsSync(fixture.worktree.worktreePath), `${name}: the worktree stays`);
    assert.deepEqual(
      readFileSync(recordFile(fixture.root, fixture.recordId)),
      before,
      `${name}: the record stays`,
    );
  }
});

// Regression: a stale invalid record whose worktree was removed by hand never authorizes the removal
// of a checkout the user later created at the same path, inside the configured base directory,
// clean and pushed, on a branch the record does not name. `cleanup plan` blocks it as
// `worktree-present`; `cleanup apply` refuses it as PREVIEW_MISMATCH before any write, even with
// the digest the plan offered while the path was absent, in its first pass and in the re-check
// under the record lock alike. The checkout, its branch and the record file stay as they were.
test('a user checkout at the path of a stale invalid record is worktree-present and untouched', async (t) => {
  const stale = async (t2) => {
    const fixture = await legacyAt(t2, absentWorktree);
    const offered = await plan(fixture.root);
    const itemId = `invalid-record:${fixture.recordId}`;
    assert.equal(invalidEntry(offered, fixture.recordId).item?.action, 'absent', 'control');
    const before = readFileSync(recordFile(fixture.root, fixture.recordId));
    // The user's own checkout of this repository at that path.
    const checkout = () => {
      const user = addWorktree(fixture.root, {
        path: fixture.record.worktreePath,
        branch: 'user/own-work',
      });
      git(fixture.root, 'update-ref', 'refs/remotes/origin/user/own-work', user.head);
      return user;
    };
    return { ...fixture, offered, itemId, before, checkout };
  };
  const untouched = (fixture, user, label) => {
    assert.ok(existsSync(user.worktreePath), `${label}: the checkout stays`);
    assert.equal(git(user.worktreePath, 'status', '--porcelain', '--ignored'), '', label);
    assert.equal(git(user.worktreePath, 'rev-parse', 'HEAD'), user.head, label);
    assert.equal(git(fixture.root, 'rev-parse', 'refs/heads/user/own-work'), user.head, label);
    assert.deepEqual(
      readFileSync(recordFile(fixture.root, fixture.recordId)),
      fixture.before,
      `${label}: the record stays`,
    );
    assert.deepEqual(lockDirs(fixture.root), [], label);
  };

  // The checkout exists before the plan and before the apply.
  const fixture = await stale(t);
  const user = fixture.checkout();
  assert.equal(user.worktreePath, fixture.record.worktreePath, 'inside the base directory');
  const { runner, calls } = interceptingRunner(() => undefined);
  const input = { cwd: fixture.root, executionRoot: fixture.root };
  const planned = expectOk(await call('cleanup plan', input, { runner }));
  const { item, blocked } = invalidEntry(planned, fixture.recordId);
  assert.equal(item, undefined);
  assert.deepEqual(
    [blocked?.blockers, blocked?.evidence.present, blocked?.evidence.branch],
    [['worktree-present'], true, 'user/own-work'],
    JSON.stringify(planned.blocked),
  );
  for (const digest of [
    selection(fixture.offered, [fixture.itemId])[fixture.itemId],
    'a'.repeat(64),
  ]) {
    const refused = expectOutcome(
      await call('cleanup apply', { ...input, items: { [fixture.itemId]: digest } }, { runner }),
      'PREVIEW_MISMATCH',
    );
    assert.deepEqual(
      [refused.itemId, refused.reason, refused.blockers],
      [fixture.itemId, 'not-actionable', ['worktree-present']],
    );
  }
  assert.ok(!calls.some((args) => args[0] === 'worktree' && args[1] === 'remove'));
  untouched(fixture, user, 'before the apply');

  // The checkout appears between the first pass and the record lock.
  const raced = await stale(t);
  let late;
  const result = expectOk(
    await applyItems(raced.root, raced.offered, [raced.itemId], {
      onPhase: (name) => {
        if (name === 'underLock') late = raced.checkout();
      },
    }),
  );
  assert.deepEqual(
    result.items.map(({ itemId, code, reason, blockers }) => [itemId, code, reason, blockers]),
    [[raced.itemId, 'PREVIEW_MISMATCH', 'not-actionable', ['worktree-present']]],
    JSON.stringify(result),
  );
  untouched(raced, late, 'under the lock');
});

// Invariant: the first-pass recompute binds the record file's bytes: a record file rewritten after
// the dry run ends the whole call as PREVIEW_MISMATCH before any write.
test('cleanup apply refuses a changed invalid record before any write', async (t) => {
  const { root, recordId, record } = await legacyAt(t, absentWorktree);
  const planned = await plan(root);
  const itemId = `invalid-record:${recordId}`;
  assert.ok(invalidEntry(planned, recordId).item);
  writeRecordFile(root, recordId, `${JSON.stringify(record)}\n`);
  const rewritten = readFileSync(recordFile(root, recordId));
  const changed = expectOutcome(await applyItems(root, planned, [itemId]), 'PREVIEW_MISMATCH');
  assert.deepEqual([changed.itemId, changed.reason], [itemId, 'digest']);
  assert.deepEqual(readFileSync(recordFile(root, recordId)), rewritten);
  assert.deepEqual(lockDirs(root), []);
});

// Invariant: under the record lock the facts are re-derived once more: a record file rewritten
// after the first pass is that item's own PREVIEW_MISMATCH, and nothing is deleted or written.
test('cleanup apply re-checks an invalid record under its lock as an item PREVIEW_MISMATCH', async (t) => {
  const { root, recordId, record } = await legacyAt(t, absentWorktree);
  const planned = await plan(root);
  let rewritten;
  const result = expectOk(
    await applyItems(root, planned, [`invalid-record:${recordId}`], {
      onPhase: (name) => {
        if (name !== 'underLock') return;
        writeRecordFile(root, recordId, `${JSON.stringify(record)}\n`);
        rewritten = readFileSync(recordFile(root, recordId));
      },
    }),
  );
  assert.deepEqual(
    result.items.map(({ code, reason }) => [code, reason]),
    [['PREVIEW_MISMATCH', 'digest']],
    JSON.stringify(result),
  );
  assert.deepEqual(readFileSync(recordFile(root, recordId)), rewritten);
  assert.deepEqual(lockDirs(root), []);
});

// Invariant: `worktree:` and `invalid-record:` items together are capped at MAX_RECORD_IDS and the
// whole selection at MAX_RECORD_IDS + 3 (the three legacy items), checked before any Git call.
test('cleanup apply caps worktree and invalid-record items together at MAX_RECORD_IDS', async () => {
  const digest = 'a'.repeat(64);
  const select = (worktrees, invalid, legacy) =>
    Object.fromEntries([
      ...Array.from({ length: worktrees }, (_, index) => [`worktree:w${index}`, digest]),
      ...Array.from({ length: invalid }, (_, index) => [`invalid-record:i${index}`, digest]),
      ...['legacy:.firmo', 'legacy:.sf-plugin', 'config:.effective-flow/config.json']
        .slice(0, legacy)
        .map((id) => [id, digest]),
    ]);
  const { executeOperation } = await import('../src/scripts/effective-flow-state-core.mjs');
  const run = (items) =>
    executeOperation(
      'cleanup apply',
      { cwd: '/nonexistent', executionRoot: '/nonexistent', items },
      { runner: unreachableRunner() },
    );
  for (const [worktrees, invalid, legacy] of [
    [MAX_RECORD_IDS / 2, MAX_RECORD_IDS / 2 + 1, 0],
    [0, MAX_RECORD_IDS + 1, 0],
  ]) {
    const envelope = await run(select(worktrees, invalid, legacy));
    const error = expectError(envelope, 'INVALID_INPUT');
    assert.match(error.message, /worktree and invalid-record items/);
  }
  // At the boundary the input is accepted and the call fails only later, at the root.
  for (const [worktrees, invalid] of [
    [MAX_RECORD_IDS / 2, MAX_RECORD_IDS / 2],
    [0, MAX_RECORD_IDS],
  ]) {
    const envelope = await run(select(worktrees, invalid, 3));
    assert.equal(envelope.ok, false);
    assert.notEqual(envelope.error?.code, 'INVALID_INPUT', JSON.stringify(envelope.error));
  }
});

// Invariant: `invalid-record` items share the deadline and signal handling of `cleanup apply`:
// once the item floor is reached or a signal arrived, no further item starts, and a signal seen
// under the lock leaves that record file in place.
test('cleanup apply: the deadline and a signal stop the remaining invalid-record items', async (t) => {
  for (const stop of ['deadline', 'signal']) {
    const root = repository(t);
    for (const recordId of ['legacy-a', 'legacy-b']) {
      const worktree = absentWorktree(root, recordId);
      writeRecordFile(root, recordId, legacyRecord(root, worktree, { recordId }));
    }
    const planned = await plan(root);
    const signalTarget = new EventEmitter();
    let time = 0;
    const result = expectOk(
      await applyItems(root, planned, ['invalid-record:legacy-a', 'invalid-record:legacy-b'], {
        signalTarget,
        monotonicNow: () => time,
        onPhase: (name, detail) => {
          if (name !== 'underLock' || detail.recordId !== 'legacy-a') return;
          if (stop === 'deadline') time += DEFAULT_DEADLINE_MS - 10_000;
          else signalTarget.emit('SIGTERM');
        },
      }),
    );
    assert.deepEqual(
      result.items.map(({ itemId, ok, code }) => [itemId, ok, code]),
      stop === 'deadline'
        ? [
            ['invalid-record:legacy-a', true, undefined],
            ['invalid-record:legacy-b', false, 'DEADLINE_REACHED'],
          ]
        : [
            ['invalid-record:legacy-a', false, 'INTERRUPTED'],
            ['invalid-record:legacy-b', false, 'INTERRUPTED'],
          ],
      stop,
    );
    assert.equal(existsSync(recordFile(root, 'legacy-a')), stop === 'signal');
    assert.ok(existsSync(recordFile(root, 'legacy-b')), stop);
    assert.deepEqual(lockDirs(root), [], stop);
  }
});

// ---------------------------------------------------------------------------------------------
// The `invalid-record` class: blockers, trust and apply-time races

// Applies a selection that bypasses the dry run's items: `itemId` carries a made-up digest, as a
// caller would send for an entry `cleanup plan` listed blocked. The call must end before any write.
function applyBlocked(root, itemId) {
  return call('cleanup apply', {
    cwd: root,
    executionRoot: root,
    items: { [itemId]: 'a'.repeat(64) },
  });
}

// Invariant: a record file that is oversized or a symlink is `invalid-json` and offers no action,
// whatever its content claims: its fields are never consulted, the symlink is never followed, and
// a selection of it ends as PREVIEW_MISMATCH with the link and its target untouched.
test('an oversized or symlinked record file is invalid-json, never selectable and never followed', async (t) => {
  for (const [kind, schemaReason] of [
    ['oversized', 'oversized'],
    ['symlinked', 'not-regular'],
  ]) {
    const root = repository(t);
    const record = legacyRecord(root, absentWorktree(root));
    const file = recordFile(root, record.recordId);
    let target = file;
    if (kind === 'oversized') {
      // Valid JSON that would otherwise be an `absent` item: only its size blocks it.
      writeRecordFile(root, record.recordId, { ...record, reason: 'x'.repeat(70 * 1024) });
    } else {
      mkdirSync(join(root, '.effective-flow', 'worktree-runs'), { recursive: true });
      target = join(root, '.effective-flow', 'elsewhere.json');
      writeFileSync(target, `${JSON.stringify(record)}\n`);
      symlinkSync(target, file);
    }
    const planned = await plan(root);
    const { item, blocked } = invalidEntry(planned, record.recordId);
    assert.equal(item, undefined, `${kind}: not an item`);
    assert.deepEqual(
      [blocked?.schemaReason, blocked?.blockers, Object.hasOwn(blocked ?? {}, 'action')],
      [schemaReason, ['invalid-json'], false],
      `${kind}: ${JSON.stringify(planned.blocked)}`,
    );
    assert.equal(blocked.evidence.worktreePath, null, `${kind}: the path is not read`);
    const before = readFileSync(target);
    const refused = expectOutcome(
      await applyBlocked(root, `invalid-record:${record.recordId}`),
      'PREVIEW_MISMATCH',
    );
    assert.deepEqual([refused.reason, refused.blockers], ['not-actionable', ['invalid-json']]);
    assert.ok(existsSync(file), `${kind}: the record file stays`);
    assert.deepEqual(readFileSync(target), before, `${kind}: the target is unchanged`);
  }
});

// Invariant: the file- and field-level blockers that apply to an absent record also block a present
// worktree, each beside `worktree-present`.
test('invalid-record blockers that apply to an absent record also block a present worktree', async (t) => {
  for (const [name, setup, blocker] of [
    [
      'record-locked',
      async (t2) => {
        const fixture = await legacyAt(t2);
        mkdirSync(lockFile(fixture.root, fixture.recordId));
        return fixture;
      },
      'record-locked',
    ],
    [
      'ledger-present',
      async (t2) => {
        const fixture = await legacyAt(t2);
        const ledgers = join(fixture.root, '.effective-flow', 'worktree-runs', 'ledgers');
        mkdirSync(ledgers);
        writeFileSync(join(ledgers, `${fixture.recordId}.ledger`), '{}\n');
        return fixture;
      },
      'ledger-present',
    ],
    [
      'unsafe-ledger-directory',
      async (t2) => {
        const fixture = await legacyAt(t2);
        writeFileSync(join(fixture.root, '.effective-flow', 'worktree-runs', 'ledgers'), 'x\n');
        return fixture;
      },
      'unsafe-ledger-directory',
    ],
    [
      'status-not-terminal',
      async (t2) => legacyAt(t2, pushedWorktree, { status: 'active' }),
      'status-not-terminal',
    ],
  ]) {
    const { blocked } = await expectBlocked(t, name, setup, [blocker], undefined);
    assert.deepEqual(blocked.blockers, [blocker, 'worktree-present'], name);
  }
});

// Invariant: an invalid record never deletes a branch, even when its own `branch` field names a
// branch of the repository and its `branchPolicy` asks for deletion: after its retirement every
// branch still exists and no Git call writes a ref.
test('retiring an invalid record keeps every branch whatever the record claims', async (t) => {
  const root = repository(t);
  const record = legacyRecord(root, absentWorktree(root), {
    overrides: { branch: 'main', branchPolicy: 'delete-after-integration' },
  });
  writeRecordFile(root, record.recordId, record);
  const planned = await plan(root);
  assert.equal(invalidEntry(planned, record.recordId).item?.action, 'absent');
  const branches = git(root, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/');
  const { runner, calls } = interceptingRunner(() => undefined);
  const result = expectOk(
    await applyItems(root, planned, [`invalid-record:${record.recordId}`], { runner }),
  );
  assert.equal(result.items[0].ok, true, JSON.stringify(result));
  assert.equal(existsSync(recordFile(root, record.recordId)), false, 'retired');
  assert.equal(
    git(root, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/'),
    branches,
    'no ref changed',
  );
  assert.ok(
    !calls.some((args) => ['branch', 'update-ref', 'push', 'fetch', 'tag'].includes(args[0])),
    'no Git call writes a ref',
  );
});

// Invariant: a denied sandbox probe is SANDBOX_DENIED for an `invalid-record` item, found before
// the lock or any write: the record file and the lock directories are exactly as the dry run saw
// them.
test('cleanup apply: a denied sandbox probe leaves an invalid record untouched', async (t) => {
  const { root, recordId } = await legacyAt(t, absentWorktree);
  const planned = await plan(root);
  assert.equal(invalidEntry(planned, recordId).item?.action, 'absent');
  const before = readFileSync(recordFile(root, recordId));
  const probes = [];
  const fs = {
    open: async (target, ...rest) => {
      if (target.includes('.effective-flow-probe-')) {
        probes.push(target);
        throw Object.assign(new Error('denied'), { code: 'EPERM' });
      }
      return openPath(target, ...rest);
    },
  };
  const result = expectOk(await applyItems(root, planned, [`invalid-record:${recordId}`], { fs }));
  assert.deepEqual(
    result.items.map(({ itemId, ok, code, errno }) => [itemId, ok, code, errno]),
    [[`invalid-record:${recordId}`, false, 'SANDBOX_DENIED', 'EPERM']],
    JSON.stringify(result),
  );
  assert.equal(probes.length, 1, 'the first denial ends the preflight');
  assert.equal(result.items[0].directory, join(root, '.effective-flow', 'worktree-runs'));
  assert.deepEqual(readFileSync(recordFile(root, recordId)), before);
  assert.deepEqual(lockDirs(root), [], 'no lock');
});

// Invariant: an `absent` item writes only its record directory, so that is the only directory its
// sandbox preflight probes: a record whose path lies below a directory the sandbox denies (here
// every probe outside the record directory fails) is still retired, with no probe anywhere else.
test('cleanup apply probes only the record directory for an absent invalid record', async (t) => {
  const root = repository(t);
  const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-denied-')));
  t.after(() => rmSync(elsewhere, { recursive: true, force: true }));
  const record = legacyRecord(root, {
    worktreePath: join(elsewhere, 'gone', 'wt'),
    branch: 'pr/gone',
    head: git(root, 'rev-parse', 'HEAD'),
  });
  writeRecordFile(root, record.recordId, record);
  const planned = await plan(root);
  assert.equal(
    invalidEntry(planned, record.recordId).item?.action,
    'absent',
    JSON.stringify(planned.blocked),
  );
  const recordDir = join(root, '.effective-flow', 'worktree-runs');
  const probes = [];
  const fs = {
    open: async (target, ...rest) => {
      if (target.includes('.effective-flow-probe-')) {
        probes.push(target);
        if (dirname(target) !== recordDir) {
          throw Object.assign(new Error('denied'), { code: 'EACCES' });
        }
      }
      return openPath(target, ...rest);
    },
  };
  const result = expectOk(
    await applyItems(root, planned, [`invalid-record:${record.recordId}`], { fs }),
  );
  assert.deepEqual(
    result.items.map(({ ok, action }) => [ok, action]),
    [[true, 'absent']],
    JSON.stringify(result),
  );
  assert.deepEqual(
    probes.map((probe) => dirname(probe)),
    [recordDir],
  );
  assert.equal(existsSync(recordFile(root, record.recordId)), false);
  assert.deepEqual(readdirSync(elsewhere), [], 'nothing is written beside the recorded path');
  assert.deepEqual(
    readdirSync(recordDir).filter((name) => name.startsWith('.effective-flow-probe-')),
    [],
  );
});

// Invariant: the invalid-record class never runs Git in a path an invalid record names: a foreign
// repository at a registered path is `worktree-present` and gets no Git call from `cleanup plan` or
// `cleanup apply`, so its `core.fsmonitor` command never runs.
test('the invalid-record class runs no Git call in a recorded path', async (t) => {
  const foreign = await legacyAt(t);
  const target = foreign.worktree.worktreePath;
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target);
  git(target, 'init', '-q', '--initial-branch=main');
  writeFileSync(join(target, 'f.txt'), 'foreign\n');
  git(target, 'add', 'f.txt');
  git(target, '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'foreign');
  const scratch = mkdtempSync(join(tmpdir(), 'effective-flow-fsmonitor-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const marker = join(scratch, 'fsmonitor-ran');
  const hook = join(scratch, 'fsmonitor.sh');
  writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`);
  chmodSync(hook, 0o755);
  git(target, 'config', 'core.fsmonitor', hook);
  git(target, 'status', '--porcelain');
  assert.ok(existsSync(marker), 'control: a plain status runs the fsmonitor command');
  rmSync(marker);
  const inside = [];
  const { runner } = interceptingRunner((args, request) => {
    if (request.cwd === target) inside.push(args);
    return undefined;
  });
  const input = { cwd: foreign.root, executionRoot: foreign.root };
  const planned = expectOk(await call('cleanup plan', input, { runner }));
  const { blocked } = invalidEntry(planned, foreign.recordId);
  assert.deepEqual(blocked?.blockers, ['worktree-present'], JSON.stringify(planned.blocked));
  const refused = expectOutcome(
    await call(
      'cleanup apply',
      { ...input, items: { [`invalid-record:${foreign.recordId}`]: 'a'.repeat(64) } },
      { runner },
    ),
    'PREVIEW_MISMATCH',
  );
  assert.deepEqual(refused.blockers, ['worktree-present'], JSON.stringify(refused));
  assert.equal(existsSync(marker), false, 'the foreign fsmonitor command never ran');
  assert.deepEqual(inside, [], 'no Git call ran in the recorded path');
  assert.ok(existsSync(join(target, 'f.txt')), 'the foreign repository is untouched');
});

// Invariant: a record lock that exists when `cleanup apply` starts ends the whole call as
// PREVIEW_MISMATCH with `record-locked`, and one that another actor takes between the first pass
// and this item's own lock is that item's LOCK_HELD. Either way nothing is written and the foreign
// lock is never broken.
test('cleanup apply: a held record lock blocks an invalid record and is never broken', async (t) => {
  const first = await legacyAt(t, absentWorktree);
  const plannedFirst = await plan(first.root);
  assert.ok(invalidEntry(plannedFirst, first.recordId).item);
  mkdirSync(lockFile(first.root, first.recordId));
  const refused = expectOutcome(
    await applyItems(first.root, plannedFirst, [`invalid-record:${first.recordId}`]),
    'PREVIEW_MISMATCH',
  );
  assert.deepEqual([refused.reason, refused.blockers], ['not-actionable', ['record-locked']]);
  assert.deepEqual(lockDirs(first.root), [`${first.recordId}.lock`], 'the lock stays');

  const raced = await legacyAt(t, absentWorktree);
  const plannedRaced = await plan(raced.root);
  const before = readFileSync(recordFile(raced.root, raced.recordId));
  const fs = {
    // Another actor creates the lock first: the directory exists when this `mkdir` runs.
    mkdir: async (target, ...rest) => {
      if (target === lockFile(raced.root, raced.recordId)) {
        await makeDirectory(target, ...rest);
        throw Object.assign(new Error('exists'), { code: 'EEXIST' });
      }
      return makeDirectory(target, ...rest);
    },
  };
  const result = expectOk(
    await applyItems(raced.root, plannedRaced, [`invalid-record:${raced.recordId}`], { fs }),
  );
  assert.deepEqual(
    result.items.map(({ itemId, ok, code }) => [itemId, ok, code]),
    [[`invalid-record:${raced.recordId}`, false, 'LOCK_HELD']],
    JSON.stringify(result),
  );
  assert.deepEqual(readFileSync(recordFile(raced.root, raced.recordId)), before);
  assert.deepEqual(lockDirs(raced.root), [`${raced.recordId}.lock`], 'the lock stays');
});

// Invariant: a record file that cannot be deleted is REMOVE_FAILED with `recordKept: true` and its
// reason, the lock is released, and once the file is readable again the next plan offers the record
// as `absent` again.
test('a record file that cannot be deleted is reported and then offered again', async (t) => {
  const { root, recordId } = await legacyAt(t, absentWorktree);
  const planned = await plan(root);
  const file = recordFile(root, recordId);
  const original = readFileSync(file);
  let armed = false;
  const fs = {
    open: async (target, ...rest) => {
      const handle = await openPath(target, ...rest);
      if (!armed || target !== file) return handle;
      armed = false;
      const content = await handle.readFile();
      const stat = await handle.stat({ bigint: true });
      await handle.close();
      // A directory in place of the file after its last read makes the guarded `unlink` fail.
      rmSync(file);
      mkdirSync(file);
      return { stat: async () => stat, readFile: async () => content, close: async () => {} };
    },
  };
  const result = expectOk(
    await applyItems(root, planned, [`invalid-record:${recordId}`], {
      fs,
      onPhase: (name) => {
        if (name === 'underLock') armed = true;
      },
    }),
  );
  assert.deepEqual(
    result.items.map(({ code, action, recordKept }) => [code, action, recordKept]),
    [['REMOVE_FAILED', 'absent', true]],
    JSON.stringify(result),
  );
  assert.match(result.items[0].reason, /record file could not be deleted/);
  assert.deepEqual(lockDirs(root), []);

  rmSync(file, { recursive: true });
  writeFileSync(file, original);
  const again = await plan(root);
  assert.equal(invalidEntry(again, recordId).item?.action, 'absent', JSON.stringify(again.blocked));
  const retired = expectOk(await applyItems(root, again, [`invalid-record:${recordId}`]));
  assert.deepEqual(
    retired.items.map(({ ok, action, recordDeleted }) => [ok, action, recordDeleted]),
    [[true, 'absent', true]],
  );
  assert.equal(existsSync(file), false);
});

// ---------------------------------------------------------------------------------------------
// Purpose `base-validation` (#679)

const BASE_VALIDATION_BRANCH = `base-validation/${SESSION}`;

// A `baselineHead` that `git branch -d` from `main` never sees as merged: a commit beyond `main`
// that the build branch `build/baseline` still reaches, or, `dangling`, no other ref at all.
function unintegratedCommit(root, { dangling = false } = {}) {
  const tree = git(root, 'rev-parse', 'HEAD^{tree}');
  const oid = git(root, 'commit-tree', tree, '-p', 'HEAD', '-m', 'baseline head');
  if (!dangling) git(root, 'branch', 'build/baseline', oid);
  return oid;
}

// A linked worktree at the `base-validation` leaf on its temporary branch at `base`.
function baseValidationWorktree(root, base = 'HEAD') {
  return addWorktree(root, {
    path: join(baseDir(root), `${SESSION}-base-validation`),
    branch: BASE_VALIDATION_BRANCH,
    base,
  });
}

function baseValidationRecord(root, worktree, overrides = {}) {
  return makeRecord(root, worktree, {
    purpose: 'base-validation',
    overrides: { branchPolicy: 'delete-after-integration', ...overrides },
  });
}

async function initializedBaseValidation(root, base) {
  const worktree = baseValidationWorktree(root, base);
  const record = baseValidationRecord(root, worktree);
  expectOk(await call('worktree record-init', { cwd: root, executionRoot: root, record }));
  return { worktree, record };
}

// Invariant: `base-validation` is bound to `delete-after-integration`; `retain` is refused.
test('recordProblem binds base-validation to delete-after-integration', (t) => {
  const root = repository(t);
  const worktree = {
    worktreePath: join(baseDir(root), `${SESSION}-base-validation`),
    branch: BASE_VALIDATION_BRANCH,
    head: 'a'.repeat(40),
  };
  const record = baseValidationRecord(root, worktree);
  assert.equal(recordProblem(record), null);
  assert.equal(recordProblem({ ...record, branchPolicy: 'retain' }), 'branch-policy-purpose');
});

// Invariant: `record-init` accepts a base-validation record only at
// `<base>/<repo>/<SESSION_ID>-base-validation` on branch `base-validation/<SESSION_ID>` with
// `delete-after-integration`; another branch or policy is INVALID_INPUT before Git, another path
// NOT_ELIGIBLE with the `path` proof.
test('record-init: base-validation at its path, branch and policy only', async (t) => {
  const root = repository(t);
  const { record } = await initializedBaseValidation(root);
  assert.deepEqual(readRecord(root), record);
  assert.equal(record.worktreePath, join(baseDir(root), `${SESSION}-base-validation`));

  const misplaced = repository(t);
  const elsewhere = addWorktree(misplaced, {
    path: join(baseDir(misplaced), SESSION),
    branch: BASE_VALIDATION_BRANCH,
  });
  const outcome = expectOutcome(
    await call('worktree record-init', {
      cwd: misplaced,
      executionRoot: misplaced,
      record: baseValidationRecord(misplaced, elsewhere),
    }),
    'NOT_ELIGIBLE',
  );
  assert.deepEqual(outcome.proofs, ['path']);

  const otherBranch = 'base-validation/other-session';
  for (const [label, candidate] of [
    ['retain policy', { ...record, branchPolicy: 'retain' }],
    [
      'branch',
      {
        ...record,
        branch: otherBranch,
        receipt: { ...record.receipt, checkout: { kind: 'branch', branch: otherBranch } },
      },
    ],
  ]) {
    const envelope = await executeOperationWith(root, candidate);
    assert.equal(envelope.error?.code, 'INVALID_INPUT', `${label}: ${JSON.stringify(envelope)}`);
  }
});

async function executeOperationWith(root, record) {
  const { executeOperation } = await import('../src/scripts/effective-flow-state-core.mjs');
  return executeOperation(
    'worktree record-init',
    { cwd: root, executionRoot: root, record },
    { runner: unreachableRunner() },
  );
}

// Invariant: the session roots of `worktree inspect` include the `<SESSION_ID>-base-validation`
// leaf, so a registered worktree there that no record names is `unrecorded` for its session only.
test('inspect: an unrecorded base-validation worktree is reported for its session', async (t) => {
  const root = repository(t);
  const worktree = baseValidationWorktree(root);
  const inspected = expectOk(
    await call('worktree inspect', { cwd: root, executionRoot: root, sessionId: SESSION }),
  );
  assert.deepEqual(
    inspected.unrecorded.map((entry) => entry.path),
    [worktree.worktreePath],
  );
  const other = expectOk(
    await call('worktree inspect', {
      cwd: root,
      executionRoot: root,
      sessionId: 'build-2222222222222222',
    }),
  );
  assert.deepEqual(other.unrecorded, []);
});

// Invariant (purpose exception): a never-integrated base-validation branch that `git branch -d`
// refuses is compare-and-deleted once its tip is still `creationOid`, so the item is `ok`; a branch
// `branch -d` accepts is deleted as usual.
test('remove: a base-validation branch still at creationOid is deleted although never integrated', async (t) => {
  const root = repository(t);
  const baseline = unintegratedCommit(root);
  const { worktree, record } = await initializedBaseValidation(root, baseline);
  const result = expectOk(
    await call('worktree remove', {
      cwd: root,
      executionRoot: root,
      sessionId: SESSION,
      recordIds: [record.recordId],
    }),
  );
  assert.equal(result.items[0].ok, true, JSON.stringify(result.items[0]));
  assert.deepEqual(result.items[0].branch, {
    outcome: 'deleted-after-proof',
    branch: BASE_VALIDATION_BRANCH,
    branchOid: baseline,
    proof: 'unadvanced',
  });
  assert.equal(existsSync(worktree.worktreePath), false);
  assert.equal(existsSync(recordFile(root)), false);
  assert.equal(git(root, 'branch', '--list', BASE_VALIDATION_BRANCH), '');

  const merged = repository(t);
  await initializedBaseValidation(merged);
  const plain = expectOk(
    await call('worktree remove', {
      cwd: merged,
      executionRoot: merged,
      sessionId: SESSION,
      recordIds: ['record-1'],
    }),
  );
  assert.deepEqual([plain.items[0].ok, plain.items[0].branch.outcome], [true, 'deleted']);
});

// Invariant: the exception is narrow: a base-validation branch whose tip moved beyond
// `creationOid` is never force-deleted; the worktree and record go and the item is BRANCH_RETAINED
// with reason `advanced` and the new commits.
test('remove: an advanced base-validation branch is BRANCH_RETAINED', async (t) => {
  const root = repository(t);
  const { worktree, record } = await initializedBaseValidation(root, unintegratedCommit(root));
  git(worktree.worktreePath, 'commit', '-q', '--allow-empty', '-m', 'stray');
  const stray = git(worktree.worktreePath, 'rev-parse', 'HEAD');
  const result = expectOk(
    await call('worktree remove', {
      cwd: root,
      executionRoot: root,
      sessionId: SESSION,
      recordIds: [record.recordId],
    }),
  );
  const [item] = result.items;
  assert.deepEqual([item.ok, item.code, item.removed], [false, 'BRANCH_RETAINED', true]);
  assert.deepEqual(
    [item.branch.outcome, item.branch.reason, item.branch.unproven],
    ['retained', 'advanced', [stray]],
  );
  assert.equal(git(root, 'rev-parse', `refs/heads/${BASE_VALIDATION_BRANCH}`), stray);
  assert.equal(existsSync(recordFile(root)), false);
});

// Invariant: cleanup lists a released base-validation record as a `worktree:` item with its purpose
// and policy, and `cleanup apply` removes it, the never-integrated branch included.
test('cleanup lists and removes a released base-validation worktree and its branch', async (t) => {
  const root = repository(t);
  const { worktree, record } = await initializedBaseValidation(root, unintegratedCommit(root));
  await moveTo(root, record, 'cleanup-ready');
  const planned = await plan(root);
  const { item } = planEntry(planned, record.recordId);
  assert.ok(item, JSON.stringify(planned.blocked));
  assert.deepEqual(
    [item.purpose, item.branchPolicy, item.blockers],
    ['base-validation', 'delete-after-integration', []],
  );
  const result = expectOk(await applyPlanned(root, planned));
  assert.deepEqual(
    result.items.map(({ itemId, ok, branch }) => [itemId, ok, branch?.outcome]),
    [[`worktree:${record.recordId}`, true, 'deleted-after-proof']],
  );
  assert.equal(existsSync(worktree.worktreePath), false);
  assert.equal(git(root, 'branch', '--list', BASE_VALIDATION_BRANCH), '');
});

async function removeBaseValidation(root, extra) {
  return expectOk(
    await call(
      'worktree remove',
      { cwd: root, executionRoot: root, sessionId: SESSION, recordIds: ['record-1'] },
      extra,
    ),
  );
}

// Invariant (defence in depth): the forced path never drops the last ref to `creationOid`: a
// base-validation branch at an otherwise unreachable commit is kept as `unreachable`.
test('remove: a base-validation branch whose creationOid no other ref reaches is kept', async (t) => {
  const root = repository(t);
  const baseline = unintegratedCommit(root, { dangling: true });
  await initializedBaseValidation(root, baseline);
  const [item] = (await removeBaseValidation(root)).items;
  assert.deepEqual(
    [item.ok, item.code, item.removed, item.branch.reason],
    [false, 'BRANCH_RETAINED', true, 'unreachable'],
  );
  assert.equal(git(root, 'rev-parse', `refs/heads/${BASE_VALIDATION_BRANCH}`), baseline);
});

// Invariant: the forced path of base-validation keeps the compare-and-delete guards: a branch that
// moves before its deletion is `ref-moved`, one checked out again is `checked-out`; both stay.
test('remove: a moved or checked-out base-validation branch is kept with its reason', async (t) => {
  const moved = repository(t);
  const baseline = unintegratedCommit(moved);
  await initializedBaseValidation(moved, baseline);
  const main = git(moved, 'rev-parse', 'main');
  const [movedItem] = (
    await removeBaseValidation(moved, {
      onPhase: (name) => {
        if (name === 'beforeBranchDelete') {
          git(moved, 'update-ref', `refs/heads/${BASE_VALIDATION_BRANCH}`, main);
        }
      },
    })
  ).items;
  assert.deepEqual([movedItem.code, movedItem.branch.reason], ['BRANCH_RETAINED', 'ref-moved']);
  assert.equal(git(moved, 'rev-parse', `refs/heads/${BASE_VALIDATION_BRANCH}`), main);

  const held = repository(t);
  const heldBaseline = unintegratedCommit(held);
  await initializedBaseValidation(held, heldBaseline);
  const elsewhere = join(held, '.effective-flow', 'elsewhere');
  const [heldItem] = (
    await removeBaseValidation(held, {
      onPhase: (name) => {
        if (name === 'afterRemove')
          git(held, 'worktree', 'add', '-q', elsewhere, BASE_VALIDATION_BRANCH);
      },
    })
  ).items;
  assert.deepEqual([heldItem.code, heldItem.branch.reason], ['BRANCH_RETAINED', 'checked-out']);
  assert.equal(
    git(held, 'rev-parse', '--verify', `refs/heads/${BASE_VALIDATION_BRANCH}`),
    heldBaseline,
  );
});

// Invariant (stopped run): cleanup claims a base-validation record only once it is released; an
// `aborted` or `failed` one stays blocked by condition 1, which is why every exit path of the
// orchestrator and the exit self-check release it to `cleanup-ready` instead.
test('cleanup blocks a stopped base-validation record by condition 1', async (t) => {
  for (const status of ['aborted', 'failed']) {
    const root = repository(t);
    const { record } = await initializedBaseValidation(root, unintegratedCommit(root));
    await moveTo(root, record, status, 'stopped');
    const { item, blocked } = planEntry(await plan(root), record.recordId);
    assert.equal(item, undefined, status);
    assert.deepEqual(blocked?.conditions, [1], status);
  }
});

// ---------------------------------------------------------------------------------------------
// Purpose `issue-planning` (parallel issue planning)

const ISSUE_PLANNING_BRANCH = `issue-planning/${SESSION}`;

// A linked worktree at the `issue-planning` leaf on its temporary branch at `base`.
function issuePlanningWorktree(root, base = 'HEAD') {
  return addWorktree(root, {
    path: join(baseDir(root), `${SESSION}-issue-planning`),
    branch: ISSUE_PLANNING_BRANCH,
    base,
  });
}

function issuePlanningRecord(root, worktree, overrides = {}) {
  return makeRecord(root, worktree, {
    purpose: 'issue-planning',
    overrides: { branchPolicy: 'delete-after-integration', ...overrides },
  });
}

async function initializedIssuePlanning(root, base) {
  const worktree = issuePlanningWorktree(root, base);
  const record = issuePlanningRecord(root, worktree);
  expectOk(await call('worktree record-init', { cwd: root, executionRoot: root, record }));
  return { worktree, record };
}

// Invariant: `issue-planning` follows the `base-validation` pattern: bound to
// `delete-after-integration` (`retain` refused), at `<base>/<repo>/<SESSION_ID>-issue-planning`
// on branch `issue-planning/<SESSION_ID>`; another branch is INVALID_INPUT, another path
// NOT_ELIGIBLE with the `path` proof. The record schema is unchanged.
test('record-init: issue-planning at its path, branch and policy only', async (t) => {
  const root = repository(t);
  const { record } = await initializedIssuePlanning(root);
  assert.deepEqual(readRecord(root), record);
  assert.equal(record.worktreePath, join(baseDir(root), `${SESSION}-issue-planning`));
  assert.deepEqual(Object.keys(record).sort(), [...RECORD_KEYS].sort());
  assert.equal(recordProblem(record), null);
  assert.equal(recordProblem({ ...record, branchPolicy: 'retain' }), 'branch-policy-purpose');

  const misplaced = repository(t);
  const elsewhere = addWorktree(misplaced, {
    path: join(baseDir(misplaced), `${SESSION}-base-validation`),
    branch: ISSUE_PLANNING_BRANCH,
  });
  const outcome = expectOutcome(
    await call('worktree record-init', {
      cwd: misplaced,
      executionRoot: misplaced,
      record: issuePlanningRecord(misplaced, elsewhere),
    }),
    'NOT_ELIGIBLE',
  );
  assert.deepEqual(outcome.proofs, ['path']);

  for (const otherBranch of ['issue-planning/other-session', `base-validation/${SESSION}`]) {
    const envelope = await executeOperationWith(root, {
      ...record,
      branch: otherBranch,
      receipt: { ...record.receipt, checkout: { kind: 'branch', branch: otherBranch } },
    });
    assert.equal(
      envelope.error?.code,
      'INVALID_INPUT',
      `${otherBranch}: ${JSON.stringify(envelope)}`,
    );
  }
});

// Invariant: the session roots of `worktree inspect` include the `<SESSION_ID>-issue-planning` leaf.
test('inspect: an unrecorded issue-planning worktree is reported for its session', async (t) => {
  const root = repository(t);
  const worktree = issuePlanningWorktree(root);
  const inspected = expectOk(
    await call('worktree inspect', { cwd: root, executionRoot: root, sessionId: SESSION }),
  );
  assert.deepEqual(
    inspected.unrecorded.map((entry) => entry.path),
    [worktree.worktreePath],
  );
});

// Invariant (purpose exception): an unadvanced issue-planning branch that `git branch -d` refuses
// is compare-and-deleted at `creationOid`; an advanced one is BRANCH_RETAINED with its commits.
test('remove: an issue-planning branch is deleted when unadvanced and kept when advanced', async (t) => {
  const root = repository(t);
  const baseline = unintegratedCommit(root);
  const { worktree, record } = await initializedIssuePlanning(root, baseline);
  const [item] = expectOk(
    await call('worktree remove', {
      cwd: root,
      executionRoot: root,
      sessionId: SESSION,
      recordIds: [record.recordId],
    }),
  ).items;
  assert.equal(item.ok, true, JSON.stringify(item));
  assert.deepEqual(item.branch, {
    outcome: 'deleted-after-proof',
    branch: ISSUE_PLANNING_BRANCH,
    branchOid: baseline,
    proof: 'unadvanced',
  });
  assert.equal(existsSync(worktree.worktreePath), false);
  assert.equal(git(root, 'branch', '--list', ISSUE_PLANNING_BRANCH), '');

  const advanced = repository(t);
  const moved = await initializedIssuePlanning(advanced, unintegratedCommit(advanced));
  git(moved.worktree.worktreePath, 'commit', '-q', '--allow-empty', '-m', 'plan');
  const tip = git(moved.worktree.worktreePath, 'rev-parse', 'HEAD');
  const [kept] = expectOk(
    await call('worktree remove', {
      cwd: advanced,
      executionRoot: advanced,
      sessionId: SESSION,
      recordIds: [moved.record.recordId],
    }),
  ).items;
  assert.deepEqual(
    [kept.ok, kept.code, kept.branch.reason, kept.branch.unproven],
    [false, 'BRANCH_RETAINED', 'advanced', [tip]],
  );
  assert.equal(git(advanced, 'rev-parse', `refs/heads/${ISSUE_PLANNING_BRANCH}`), tip);
});

// Invariant: cleanup lists a released issue-planning record as a `worktree:` item with its purpose
// and policy and removes it with its unadvanced branch.
test('cleanup lists and removes a released issue-planning worktree and its branch', async (t) => {
  const root = repository(t);
  const { worktree, record } = await initializedIssuePlanning(root, unintegratedCommit(root));
  await moveTo(root, record, 'cleanup-ready');
  const planned = await plan(root);
  const { item } = planEntry(planned, record.recordId);
  assert.ok(item, JSON.stringify(planned.blocked));
  assert.deepEqual(
    [item.purpose, item.branchPolicy, item.blockers],
    ['issue-planning', 'delete-after-integration', []],
  );
  const result = expectOk(await applyPlanned(root, planned));
  assert.deepEqual(
    result.items.map(({ itemId, ok, branch }) => [itemId, ok, branch?.outcome]),
    [[`worktree:${record.recordId}`, true, 'deleted-after-proof']],
  );
  assert.equal(existsSync(worktree.worktreePath), false);
  assert.equal(git(root, 'branch', '--list', ISSUE_PLANNING_BRANCH), '');
});

test('ordinary planning-worktree removal keeps ignored files found after the claim', async (t) => {
  for (const operation of ['cleanup apply', 'worktree remove']) {
    const root = repository(t);
    const { worktree, record } = await initializedIssuePlanning(root);
    writeFileSync(join(root, '.git', 'info', 'exclude'), '*.tmp\n');
    if (operation === 'cleanup apply') {
      await moveTo(root, record, 'cleanup-ready');
      writeRecordFile(root, record.recordId, {
        ...readRecord(root, record.recordId),
        status: 'cleanup-failed',
        reason: 'earlier removal did not complete',
      });
    }
    const late = join(worktree.worktreePath, 'docs', 'plan', 'late.tmp');
    const { runner, calls } = interceptingRunner(() => undefined);
    const extra = {
      runner,
      onPhase: (name) => {
        if (name !== 'afterClaim') return;
        mkdirSync(dirname(late), { recursive: true });
        writeFileSync(late, 'draft\n');
      },
    };
    const envelope =
      operation === 'cleanup apply'
        ? await applyPlanned(root, await plan(root), extra)
        : await call(
            operation,
            { cwd: root, executionRoot: root, sessionId: SESSION, recordIds: [record.recordId] },
            extra,
          );
    const [result] = expectOk(envelope).items;
    assert.equal(result?.code, 'REMOVE_FAILED', `${operation}: ${JSON.stringify(result)}`);
    assert.match(readRecord(root).reason, /condition 7 fails: ignoredPlanEntries/);
    assert.equal(readRecord(root).status, 'cleanup-failed');
    assert.equal(readFileSync(late, 'utf8'), 'draft\n');
    assert.equal(
      calls.some((args) => args[0] === 'worktree' && args[1] === 'remove'),
      false,
    );
  }
});

// Invariant: a released `issue-planning` record whose worktree is already gone (an earlier removal
// removed it, then failed to delete the record) is retried by cleanup through the gone route,
// whether its temporary branch still exists or the earlier attempt already deleted it. A half-gone
// worktree keeps the full conditions.
test('cleanup retries a released issue-planning record whose worktree is already gone', async (t) => {
  for (const status of ['cleanup-ready', 'cleanup-failed']) {
    for (const deleteBranch of [false, true]) {
      const root = repository(t);
      const { worktree, record } = await initializedIssuePlanning(root, unintegratedCommit(root));
      await moveTo(root, record, 'cleanup-ready');
      if (status === 'cleanup-failed') {
        writeRecordFile(root, record.recordId, {
          ...readRecord(root, record.recordId),
          status,
          reason: 'the worktree was removed but the record could not be deleted',
        });
      }
      git(root, 'worktree', 'remove', worktree.worktreePath);
      if (deleteBranch) git(root, 'branch', '-q', '-D', ISSUE_PLANNING_BRANCH);
      const label = `${status} deleteBranch=${deleteBranch}`;
      const planned = await plan(root);
      assert.ok(
        planEntry(planned, record.recordId).item,
        `${label}: ${JSON.stringify(planned.blocked)}`,
      );
      const result = expectOk(await applyPlanned(root, planned));
      assert.deepEqual(
        result.items.map(({ ok, reconciledAbsent }) => [ok, reconciledAbsent]),
        [[true, true]],
        `${label}: ${JSON.stringify(result)}`,
      );
      assert.equal(existsSync(recordFile(root)), false, label);
      assert.equal(git(root, 'branch', '--list', ISSUE_PLANNING_BRANCH), '', label);
    }
  }
  const root = repository(t);
  const { worktree, record } = await initializedIssuePlanning(root, unintegratedCommit(root));
  await moveTo(root, record, 'cleanup-ready');
  rmSync(worktree.worktreePath, { recursive: true });
  const half = planEntry(await plan(root), record.recordId);
  assert.equal(half.item, undefined);
  assert.ok(half.blocked?.conditions.length > 0);
});

// Invariant (preserved plan): an `issue-planning` record Issue Buddy kept `aborted` with reason
// `plan-preserved` has a supported removal path through cleanup alone. While an untracked plan
// still lies in its worktree that the superseded-plan proof does not cover (here a file outside
// `<plan.dir>/`, with no base ref), it is blocked by condition 7: cleanup discards a plan only
// under that proof (the tests below). Once the user moved or discarded it, cleanup lists it as a
// `worktree:` item and removes it with its unadvanced branch. Another `aborted` reason, and
// `worktree remove` outside cleanup, keep condition 1.
test('cleanup removes a kept issue-planning worktree with a preserved plan once the plan is gone', async (t) => {
  const root = repository(t);
  const { worktree, record } = await initializedIssuePlanning(root, unintegratedCommit(root));
  await moveTo(root, record, 'aborted', 'plan-preserved');
  const planFile = join(worktree.worktreePath, 'docs-plan-issue-7.md');
  writeFileSync(planFile, '# Preserved plan\n');
  const kept = planEntry(await plan(root), record.recordId);
  assert.equal(kept.item, undefined);
  assert.deepEqual(kept.blocked?.conditions, [7]);
  assert.equal(kept.blocked?.reason, 'plan-preserved');

  rmSync(planFile);
  const [outside] = expectOk(
    await call('worktree remove', {
      cwd: root,
      executionRoot: root,
      sessionId: SESSION,
      recordIds: [record.recordId],
    }),
  ).items;
  assert.equal(outside.ok, false, JSON.stringify(outside));
  assert.deepEqual(outside.conditions, [1]);

  const planned = await plan(root);
  const { item } = planEntry(planned, record.recordId);
  assert.ok(item, JSON.stringify(planned.blocked));
  assert.deepEqual([item.status, item.reason], ['aborted', 'plan-preserved']);
  const result = expectOk(await applyPlanned(root, planned));
  assert.deepEqual(
    result.items.map(({ itemId, ok, branch }) => [itemId, ok, branch?.outcome]),
    [[`worktree:${record.recordId}`, true, 'deleted-after-proof']],
  );
  assert.equal(existsSync(worktree.worktreePath), false);
  assert.equal(git(root, 'branch', '--list', ISSUE_PLANNING_BRANCH), '');

  const other = repository(t);
  const stopped = await initializedIssuePlanning(other, unintegratedCommit(other));
  await moveTo(other, stopped.record, 'aborted', 'stopped');
  const blocked = planEntry(await plan(other), stopped.record.recordId);
  assert.equal(blocked.item, undefined);
  assert.deepEqual(blocked.blocked?.conditions, [1]);
});

// ---------------------------------------------------------------------------------------------
// Plan release (`publishedPlans`, Issue Buddy's withdrawal after a confirmed publication)

const PUBLISHED_PLAN_PATH = 'docs/plan/2026-11-27-issue-7-published-plan.md';
const PLAN_CONTENT = '# Published plan\n';
const RELEASE_REFS = 'refs/effective-flow/released/';

// Runs plumbing Git in `root` with `options.env` and `options.input`; returns trimmed stdout.
function plumbing(root, options, ...args) {
  const out = spawnSync('git', ['-C', root, ...args], {
    env: { ...GIT_ENV, ...options.env },
    input: options.input,
  });
  assert.equal(out.status, 0, `git ${args.join(' ')}: ${String(out.stderr)}`);
  return String(out.stdout).trim();
}

// The publication commit WP4 builds by plumbing: `files` (path → content) added to `parent`'s tree
// in a scratch index, committed with `parent` as its only parent. Returns the commit and each blob.
function publicationCommit(t, root, parent, files) {
  const scratchDir = mkdtempSync(join(tmpdir(), 'plan-index-'));
  t.after(() => rmSync(scratchDir, { recursive: true, force: true }));
  const indexed = { env: { GIT_INDEX_FILE: join(scratchDir, 'index') } };
  plumbing(root, indexed, 'read-tree', `${parent}^{tree}`);
  const blobs = {};
  for (const [file, content] of Object.entries(files)) {
    blobs[file] = plumbing(root, { input: content }, 'hash-object', '-w', '--stdin');
    plumbing(
      root,
      indexed,
      'update-index',
      '--add',
      '--cacheinfo',
      `100644,${blobs[file]},${file}`,
    );
  }
  const tree = plumbing(root, indexed, 'write-tree');
  const commitOid = plumbing(root, {}, 'commit-tree', tree, '-p', parent, '-m', 'publish plan');
  return { commitOid, blobs };
}

// An `active` `issue-planning` record whose worktree holds the untracked plans `files` (path →
// content, default the one published plan), and the publication commit of `published` (default
// `files`) on the record's `creationOid`. `entries` is the matching `publishedPlans` input.
async function publishedPlanning(
  t,
  { files = { [PUBLISHED_PLAN_PATH]: PLAN_CONTENT }, published } = {},
) {
  const root = repository(t);
  const base = unintegratedCommit(root);
  const { worktree, record } = await initializedIssuePlanning(root, base);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(worktree.worktreePath, file)), { recursive: true });
    writeFileSync(join(worktree.worktreePath, file), content);
  }
  const publication = publicationCommit(t, root, base, published ?? files);
  const entries = Object.keys(published ?? files).map((file) => ({
    path: file,
    blobOid: publication.blobs[file],
    commitOid: publication.commitOid,
    baseOid: base,
  }));
  return { root, base, worktree, record, entries, ...publication };
}

function removeWithPlans(root, record, publishedPlans, extra, overrides = {}) {
  return call(
    'worktree remove',
    {
      cwd: root,
      executionRoot: root,
      sessionId: SESSION,
      recordIds: [record.recordId],
      publishedPlans,
      ...overrides,
    },
    extra,
  );
}

function releaseRefs(root) {
  return git(root, 'for-each-ref', '--format=%(refname)', RELEASE_REFS).split('\n').filter(Boolean);
}

// After a refused release: every file of `files` is byte-identical at its path, the worktree is
// still registered, the record is still `active`, and no anchor ref was written.
function assertNothingReleased(root, worktree, files, label) {
  for (const [file, content] of Object.entries(files)) {
    assert.equal(readFileSync(join(worktree.worktreePath, file), 'utf8'), content, label);
  }
  assert.match(git(root, 'worktree', 'list', '--porcelain'), /issue-planning/, label);
  assert.equal(readRecord(root).status, 'active', label);
  assert.deepEqual(releaseRefs(root), [], label);
}

// The quarantine directories directly below the worktree root.
function quarantines(worktree) {
  return readdirSync(worktree.worktreePath).filter((name) =>
    name.startsWith('.effective-flow-release-'),
  );
}

// Invariant (plan release): `worktree remove` with `publishedPlans` withdraws a pass's
// `issue-planning` worktree only after proving the untracked plan is the published one, byte for
// byte. It releases the plan through a quarantine, anchors its blob under
// `refs/effective-flow/released/<RECORD_ID>/`, and then removes the worktree, record and branch
// without force, leaving no `plan-preserved` record.
test('remove: publishedPlans releases a confirmed, unchanged plan and withdraws the issue-planning worktree', async (t) => {
  const { root, worktree, record, entries, blobs } = await publishedPlanning(t);
  const [item] = expectOk(await removeWithPlans(root, record, entries)).items;
  assert.equal(item.ok, true, JSON.stringify(item));
  assert.equal(item.planReleased, true, JSON.stringify(item));
  assert.deepEqual(item.releasedPaths, [PUBLISHED_PLAN_PATH]);
  assert.deepEqual(item.absentPaths, []);
  assert.equal(item.branch.outcome, 'deleted-after-proof');
  assert.equal(existsSync(worktree.worktreePath), false);
  assert.doesNotMatch(git(root, 'worktree', 'list', '--porcelain'), /issue-planning/);
  assert.equal(existsSync(recordFile(root)), false);
  assert.equal(git(root, 'branch', '--list', ISSUE_PLANNING_BRANCH), '');

  const anchors = releaseRefs(root);
  assert.deepEqual(anchors, [item.anchorRef]);
  assert.ok(item.anchorRef.startsWith(`${RELEASE_REFS}${record.recordId}/`), item.anchorRef);
  assert.equal(
    git(root, 'rev-parse', `${item.anchorRef}:${PUBLISHED_PLAN_PATH}`),
    blobs[PUBLISHED_PLAN_PATH],
  );
});

// Invariant (plan release): a re-publish after an assessed base move commits on `toBaseOid`, which
// descends from `creationOid`; listed as `baseOid`, it releases like any other publication. Two
// plans of one pass are released in one call and anchored as one tree.
test('remove: publishedPlans releases plans published on a later base that descends from creationOid', async (t) => {
  const root = repository(t);
  const base = unintegratedCommit(root);
  const { worktree, record } = await initializedIssuePlanning(root, base);
  const later = git(root, 'commit-tree', `${base}^{tree}`, '-p', base, '-m', 'moved base');
  const second = 'docs/plan/2026-11-27-issue-8-second-plan.md';
  const files = { [PUBLISHED_PLAN_PATH]: PLAN_CONTENT, [second]: '# Second plan\n' };
  mkdirSync(join(worktree.worktreePath, 'docs', 'plan'), { recursive: true });
  const entries = [];
  for (const [file, content] of Object.entries(files)) {
    writeFileSync(join(worktree.worktreePath, file), content);
    const { commitOid, blobs } = publicationCommit(t, root, later, { [file]: content });
    entries.push({ path: file, blobOid: blobs[file], commitOid, baseOid: later });
  }
  const [item] = expectOk(await removeWithPlans(root, record, entries.reverse())).items;
  assert.equal(item.ok, true, JSON.stringify(item));
  assert.deepEqual(item.releasedPaths, [PUBLISHED_PLAN_PATH, second]);
  assert.equal(existsSync(worktree.worktreePath), false);
  assert.equal(existsSync(recordFile(root)), false);
  assert.deepEqual(releaseRefs(root), [item.anchorRef]);
  assert.equal(
    git(root, 'ls-tree', '-r', '--name-only', item.anchorRef),
    [PUBLISHED_PLAN_PATH, second].join('\n'),
  );
});

// Invariant (plan release): a listed plan already moved out of the worktree (no entry at `lstat`,
// real parents) is proven absent: reported in `absentPaths`, not released, and the otherwise
// clean worktree is still withdrawn, with no anchor ref for nothing held.
test('remove: publishedPlans reports a proven-absent listed plan and still withdraws the worktree', async (t) => {
  const { root, worktree, record, entries } = await publishedPlanning(t);
  rmSync(join(worktree.worktreePath, 'docs'), { recursive: true });
  const [item] = expectOk(await removeWithPlans(root, record, entries)).items;
  assert.equal(item.ok, true, JSON.stringify(item));
  assert.deepEqual(
    [item.planReleased, item.releasedPaths, item.absentPaths, item.anchorRef],
    [true, [], [PUBLISHED_PLAN_PATH], null],
  );
  assert.equal(existsSync(worktree.worktreePath), false);
  assert.equal(existsSync(recordFile(root)), false);
  assert.deepEqual(releaseRefs(root), []);
});

// Invariant (plan release): only bytes proven to be the published blob leave the worktree. A
// changed plan, a symbolic link or unlisted untracked plan, an ignored plan under `plan.dir` and a
// path tracked at `creationOid` refuse before anything is taken; a replacement injected between
// the eligibility check and the rename (`beforePlanRelease`) is caught on the held entry and put
// back, and a parent directory swapped for a symbolic link is refused by `realParents` before the
// rename. Each refusal leaves every file in place, the worktree registered, the record `active`
// and no anchor ref.
test('remove: publishedPlans refuses every plan that is not provably the published one', async (t) => {
  const outside = (root) =>
    join(root, '..', `${SESSION}-outside-${Math.random().toString(16).slice(2)}`);
  const cases = [
    {
      label: 'changed plan',
      files: { [PUBLISHED_PLAN_PATH]: '# Changed after publication\n' },
      published: { [PUBLISHED_PLAN_PATH]: PLAN_CONTENT },
      expect: { code: 'PLAN_NOT_RELEASED', reason: 'changed', path: PUBLISHED_PLAN_PATH },
    },
    {
      label: 'unlisted extra untracked plan',
      files: {
        [PUBLISHED_PLAN_PATH]: PLAN_CONTENT,
        'docs/plan/2026-11-27-issue-9-unpublished.md': '# Unpublished\n',
      },
      published: { [PUBLISHED_PLAN_PATH]: PLAN_CONTENT },
      expect: { code: 'NOT_ELIGIBLE', conditions: [7] },
    },
    {
      label: 'ignored plan under plan.dir',
      files: {
        [PUBLISHED_PLAN_PATH]: PLAN_CONTENT,
        'docs/plan/2026-11-27-issue-9-ignored.md': '# Ignored\n',
      },
      published: { [PUBLISHED_PLAN_PATH]: PLAN_CONTENT },
      exclude: 'docs/plan/*-issue-9-*\n',
      expect: { code: 'NOT_ELIGIBLE', conditions: [7] },
    },
    {
      label: 'replaced between the check and the rename',
      onPhase: (worktree) => {
        const target = join(worktree.worktreePath, PUBLISHED_PLAN_PATH);
        rmSync(target);
        symlinkSync('2026-11-27-issue-9-other.md', target);
      },
      restored: { [PUBLISHED_PLAN_PATH]: null },
      expect: { code: 'PLAN_NOT_RELEASED', reason: 'replaced', path: PUBLISHED_PLAN_PATH },
    },
    {
      label: 'parent directory swapped for a symbolic link before the rename',
      onPhase: (worktree, root) => {
        const moved = outside(root);
        cpSync(join(worktree.worktreePath, 'docs', 'plan'), moved, { recursive: true });
        t.after(() => rmSync(moved, { recursive: true, force: true }));
        rmSync(join(worktree.worktreePath, 'docs', 'plan'), { recursive: true });
        symlinkSync(moved, join(worktree.worktreePath, 'docs', 'plan'));
      },
      expect: { code: 'PLAN_NOT_RELEASED', reason: 'replaced', path: PUBLISHED_PLAN_PATH },
    },
  ];
  for (const testCase of cases) {
    const setup = await publishedPlanning(t, {
      files: testCase.files,
      published: testCase.published,
    });
    const { root, worktree, record, entries } = setup;
    if (testCase.exclude) writeFileSync(join(root, '.git', 'info', 'exclude'), testCase.exclude);
    const extra = testCase.onPhase
      ? {
          onPhase: (name) => {
            if (name === 'beforePlanRelease') testCase.onPhase(worktree, root);
          },
        }
      : undefined;
    const [item] = expectOk(await removeWithPlans(root, record, entries, extra)).items;
    assert.equal(item.ok, false, `${testCase.label}: ${JSON.stringify(item)}`);
    for (const [key, value] of Object.entries(testCase.expect)) {
      assert.deepEqual(item[key], value, `${testCase.label}: ${JSON.stringify(item)}`);
    }
    assert.equal(item.planReleased, undefined, testCase.label);
    assert.equal(item.quarantinePath, undefined, testCase.label);
    assert.deepEqual(quarantines(worktree), [], testCase.label);
    const files = testCase.files ?? { [PUBLISHED_PLAN_PATH]: PLAN_CONTENT };
    const kept = Object.fromEntries(
      Object.entries(files).filter(([file]) => testCase.restored?.[file] !== null),
    );
    assertNothingReleased(root, worktree, kept, testCase.label);
    if (testCase.restored) {
      assert.equal(
        readlinkTarget(join(worktree.worktreePath, PUBLISHED_PLAN_PATH)),
        '2026-11-27-issue-9-other.md',
        `${testCase.label}: the replacement is put back`,
      );
    }
  }

  // A plan that is a symbolic link before the call is no regular untracked file: condition 7.
  const linked = await publishedPlanning(t);
  const target = join(linked.worktree.worktreePath, PUBLISHED_PLAN_PATH);
  rmSync(target);
  symlinkSync('elsewhere.md', target);
  const [link] = expectOk(await removeWithPlans(linked.root, linked.record, linked.entries)).items;
  assert.deepEqual([link.code, link.conditions], ['NOT_ELIGIBLE', [7]], JSON.stringify(link));
  assert.equal(readlinkTarget(target), 'elsewhere.md');
  assertNothingReleased(linked.root, linked.worktree, {});

  // A path tracked at `creationOid` is never an untracked new plan.
  const root = repository(t);
  mkdirSync(join(root, 'docs', 'plan'), { recursive: true });
  writeFileSync(join(root, PUBLISHED_PLAN_PATH), PLAN_CONTENT);
  git(root, 'add', PUBLISHED_PLAN_PATH);
  git(root, 'commit', '-q', '-m', 'tracked plan');
  const base = unintegratedCommit(root);
  const { worktree, record } = await initializedIssuePlanning(root, base);
  const blobOid = git(root, 'rev-parse', `${base}:${PUBLISHED_PLAN_PATH}`);
  const [tracked] = expectOk(
    await removeWithPlans(root, record, [
      {
        path: PUBLISHED_PLAN_PATH,
        blobOid,
        commitOid: base,
        baseOid: git(root, 'rev-parse', `${base}^`),
      },
    ]),
  ).items;
  assert.equal(tracked.ok, false, JSON.stringify(tracked));
  assert.ok(['NOT_ELIGIBLE', 'PLAN_NOT_RELEASED'].includes(tracked.code), JSON.stringify(tracked));
  assertNothingReleased(root, worktree, { [PUBLISHED_PLAN_PATH]: PLAN_CONTENT });
});

function readlinkTarget(file) {
  return readlinkSync(file);
}

// Invariant (plan release): nothing is taken until the listed commit is proven the publication of
// the path: a commit whose blob, parent, base ancestry or changed paths differ, or that is no
// local commit, is PLAN_NOT_RELEASED `commit-mismatch` with the path, and the plan stays.
test('remove: publishedPlans refuses a commit that is not the publication of the listed plan', async (t) => {
  const variants = {
    blob: ({ entries }) => [{ ...entries[0], blobOid: 'a'.repeat(40) }],
    parent: ({ root, entries, base }) => [
      { ...entries[0], baseOid: git(root, 'rev-parse', `${base}^`) },
    ],
    ancestry: ({ root, entries }) => {
      const orphanTree = git(root, 'mktree', '--missing');
      const unrelated = git(root, 'commit-tree', orphanTree, '-m', 'unrelated');
      return [{ ...entries[0], baseOid: unrelated }];
    },
    paths: ({ t: context, root, base, entries }) => {
      const { commitOid } = publicationCommit(context, root, base, {
        [PUBLISHED_PLAN_PATH]: PLAN_CONTENT,
        'docs/plan/2026-11-27-issue-9-extra.md': '# Extra\n',
      });
      return [{ ...entries[0], commitOid }];
    },
    missing: ({ entries }) => [{ ...entries[0], commitOid: 'b'.repeat(40) }],
  };
  for (const [label, variant] of Object.entries(variants)) {
    const setup = await publishedPlanning(t);
    const plans = variant({ ...setup, t });
    if (label === 'ancestry') {
      // The commit itself must sit on the unrelated base for only the ancestry proof to fail.
      const { commitOid, blobs } = publicationCommit(t, setup.root, plans[0].baseOid, {
        [PUBLISHED_PLAN_PATH]: PLAN_CONTENT,
      });
      plans[0] = { ...plans[0], commitOid, blobOid: blobs[PUBLISHED_PLAN_PATH] };
    }
    const [item] = expectOk(await removeWithPlans(setup.root, setup.record, plans)).items;
    assert.deepEqual(
      [item.ok, item.code, item.reason, item.path],
      [false, 'PLAN_NOT_RELEASED', 'commit-mismatch', PUBLISHED_PLAN_PATH],
      `${label}: ${JSON.stringify(item)}`,
    );
    assertNothingReleased(
      setup.root,
      setup.worktree,
      { [PUBLISHED_PLAN_PATH]: PLAN_CONTENT },
      label,
    );
  }
});

// Invariant (plan release): a held entry that cannot be put back without overwriting keeps the
// quarantine, named as `quarantinePath`; a put-back that `realParents` refuses (a parent swapped
// for a symbolic link after the rename) is PLAN_NOT_RELEASED `replaced`. Either kept quarantine
// fails condition 7 of every later `worktree remove` and of cleanup, so its bytes are never lost.
test('remove: publishedPlans keeps the quarantine when a changed plan cannot be put back', async (t) => {
  for (const mode of ['occupied', 'parent']) {
    const { root, worktree, record, entries } = await publishedPlanning(t, {
      files: { [PUBLISHED_PLAN_PATH]: '# Changed\n' },
      published: { [PUBLISHED_PLAN_PATH]: PLAN_CONTENT },
    });
    const planDir = join(worktree.worktreePath, 'docs', 'plan');
    const moved = join(
      root,
      '..',
      `${SESSION}-moved-${mode}-${Math.random().toString(16).slice(2)}`,
    );
    t.after(() => rmSync(moved, { recursive: true, force: true }));
    const { rename } = await import('node:fs/promises');
    const fs = {
      rename: async (from, to) => {
        await rename(from, to);
        if (!String(to).includes('.effective-flow-release-')) return;
        if (mode === 'occupied')
          writeFileSync(join(worktree.worktreePath, PUBLISHED_PLAN_PATH), '# New\n');
        else {
          mkdirSync(moved);
          rmSync(planDir, { recursive: true });
          symlinkSync(moved, planDir);
        }
      },
    };
    const [item] = expectOk(await removeWithPlans(root, record, entries, { fs })).items;
    assert.equal(item.code, 'PLAN_NOT_RELEASED', `${mode}: ${JSON.stringify(item)}`);
    assert.equal(item.reason, mode === 'occupied' ? 'changed' : 'replaced', mode);
    assert.ok(item.quarantinePath, `${mode}: ${JSON.stringify(item)}`);
    const heldFiles = readdirSync(item.quarantinePath);
    assert.equal(heldFiles.length, 1, mode);
    assert.equal(readFileSync(join(item.quarantinePath, heldFiles[0]), 'utf8'), '# Changed\n');
    assert.equal(readRecord(root).status, 'active', mode);
    assert.deepEqual(releaseRefs(root), [], mode);

    if (mode === 'parent') {
      rmSync(planDir);
      mkdirSync(planDir);
    } else rmSync(join(worktree.worktreePath, PUBLISHED_PLAN_PATH));
    const [later] = expectOk(
      await call('worktree remove', {
        cwd: root,
        executionRoot: root,
        sessionId: SESSION,
        recordIds: [record.recordId],
      }),
    ).items;
    assert.deepEqual([later.code, later.conditions], ['NOT_ELIGIBLE', [7]], mode);
    await moveTo(root, record, 'aborted', 'plan-preserved');
    const blocked = planEntry(await plan(root), record.recordId);
    assert.equal(blocked.item, undefined, mode);
    assert.deepEqual(blocked.blocked?.conditions, [7], mode);
    assert.ok(existsSync(item.quarantinePath), mode);
  }
});

// Invariant (preserved end state, #810): a refused release is followed by Issue Buddy's
// `active` → `aborted` (`plan-preserved`) transition; the worktree stays registered, the plan
// bytes are unchanged, and cleanup refuses it with condition 7 while the plan is there.
test('remove: a refused plan release ends as a preserved planning worktree', async (t) => {
  const { root, worktree, record, entries } = await publishedPlanning(t, {
    files: { [PUBLISHED_PLAN_PATH]: '# Changed\n' },
    published: { [PUBLISHED_PLAN_PATH]: PLAN_CONTENT },
  });
  const [item] = expectOk(await removeWithPlans(root, record, entries)).items;
  assert.deepEqual([item.code, item.reason], ['PLAN_NOT_RELEASED', 'changed']);
  expectOk(
    await call('worktree transition', {
      cwd: root,
      executionRoot: root,
      recordId: record.recordId,
      from: 'active',
      to: 'aborted',
      reason: 'plan-preserved',
      sessionId: SESSION,
    }),
  );
  assert.match(git(root, 'worktree', 'list', '--porcelain'), /issue-planning/);
  assert.deepEqual(
    [readRecord(root).status, readRecord(root).reason],
    ['aborted', 'plan-preserved'],
  );
  assert.equal(
    readFileSync(join(worktree.worktreePath, PUBLISHED_PLAN_PATH), 'utf8'),
    '# Changed\n',
  );
  const blocked = planEntry(await plan(root), record.recordId);
  assert.equal(blocked.item, undefined);
  assert.deepEqual(blocked.blocked?.conditions, [7]);
});

test('remove: publishedPlans puts back every plan when anchoring fails', async (t) => {
  const { root, base, worktree, record, entries } = await publishedPlanning(t);
  const second = 'docs/plan/2026-11-27-issue-8-second-plan.md';
  const secondContent = '# Second plan\n';
  const { commitOid, blobs } = publicationCommit(t, root, base, { [second]: secondContent });
  const files = { [PUBLISHED_PLAN_PATH]: PLAN_CONTENT, [second]: secondContent };
  writeFileSync(join(worktree.worktreePath, second), secondContent);
  const { runner } = interceptingRunner((args) => {
    const updateRef = args.indexOf('update-ref');
    if (updateRef < 0 || !args[updateRef + 1]?.startsWith(RELEASE_REFS)) return;
    for (const file of Object.keys(files)) {
      assert.equal(existsSync(join(worktree.worktreePath, file)), false);
    }
    return { status: 1, stdout: Buffer.alloc(0), stderr: Buffer.from('fatal: injected failure\n') };
  });
  const [item] = expectOk(
    await removeWithPlans(
      root,
      record,
      [...entries, { path: second, blobOid: blobs[second], commitOid, baseOid: base }],
      { runner },
    ),
  ).items;
  assert.deepEqual([item.code, item.status], ['GIT_FAILED', 'active']);
  assert.match(item.message, /injected failure/);
  assert.equal(item.quarantinePath, undefined);
  assert.deepEqual(quarantines(worktree), []);
  assertNothingReleased(root, worktree, files);
});

test('remove: publishedPlans retains the anchor and blocks removal when quarantine clearing fails', async (t) => {
  const { root, worktree, record, entries, blobs } = await publishedPlanning(t);
  const fs = {
    rmdir: async (target) => {
      if (target.startsWith(join(worktree.worktreePath, '.effective-flow-release-'))) {
        throw new Error('injected quarantine removal failure');
      }
      await rmdir(target);
    },
  };
  const [item] = expectOk(await removeWithPlans(root, record, entries, { fs })).items;
  assert.deepEqual([item.code, item.status], ['WRITE_FAILED', 'active']);
  assert.deepEqual(releaseRefs(root), [item.anchorRef]);
  assert.equal(
    git(root, 'rev-parse', `${item.anchorRef}:${PUBLISHED_PLAN_PATH}`),
    blobs[PUBLISHED_PLAN_PATH],
  );
  assert.equal(existsSync(join(worktree.worktreePath, PUBLISHED_PLAN_PATH)), false);
  assert.ok(item.quarantinePath);
  assert.deepEqual(readdirSync(item.quarantinePath), []);
  assert.equal(readRecord(root).status, 'active');
  const [later] = expectOk(
    await call('worktree remove', {
      cwd: root,
      executionRoot: root,
      sessionId: SESSION,
      recordIds: [record.recordId],
    }),
  ).items;
  assert.deepEqual([later.code, later.conditions], ['NOT_ELIGIBLE', [7]]);
});

test('remove: publishedPlans reports the release when a late untracked file blocks removal', async (t) => {
  const { root, base, worktree, record, entries, blobs } = await publishedPlanning(t);
  const absent = 'docs/plan/2026-11-27-issue-8-absent-plan.md';
  const publication = publicationCommit(t, root, base, { [absent]: '# Already absent\n' });
  const lateFile = join(worktree.worktreePath, 'late.txt');
  const fs = {
    rmdir: async (target) => {
      await rmdir(target);
      if (target.startsWith(join(worktree.worktreePath, '.effective-flow-release-'))) {
        writeFileSync(lateFile, 'late untracked file\n');
      }
    },
  };
  const [item] = expectOk(
    await removeWithPlans(
      root,
      record,
      [
        ...entries,
        {
          path: absent,
          blobOid: publication.blobs[absent],
          commitOid: publication.commitOid,
          baseOid: base,
        },
      ],
      { fs },
    ),
  ).items;
  assert.deepEqual(
    [item.code, item.conditions, item.status],
    ['NOT_ELIGIBLE', [7], 'cleanup-ready'],
  );
  assert.equal(item.planReleased, true);
  assert.deepEqual(item.releasedPaths, [PUBLISHED_PLAN_PATH]);
  assert.deepEqual(item.absentPaths, [absent]);
  assert.equal(
    git(root, 'rev-parse', `${item.anchorRef}:${PUBLISHED_PLAN_PATH}`),
    blobs[PUBLISHED_PLAN_PATH],
  );
  assert.equal(readRecord(root).status, 'cleanup-ready');
  assert.match(git(root, 'worktree', 'list', '--porcelain'), /issue-planning/);
  assert.deepEqual(quarantines(worktree), []);
  assert.equal(existsSync(join(worktree.worktreePath, PUBLISHED_PLAN_PATH)), false);
  assert.equal(readFileSync(lateFile, 'utf8'), 'late untracked file\n');
});

// Invariant (plan release): a failure after the release (here a failing `git worktree remove`)
// leaves a `cleanup-failed` record that holds no plan, never `plan-preserved`; the plan bytes stay
// under the anchor ref, the item still reports the release, and ordinary cleanup removes it.
test('remove: a failure after the plan release leaves a cleanup-failed record that cleanup removes', async (t) => {
  const { root, worktree, record, entries, blobs } = await publishedPlanning(t);
  const { runner } = interceptingRunner((args) =>
    args[0] === 'worktree' && args[1] === 'remove'
      ? { status: 1, stdout: Buffer.alloc(0), stderr: Buffer.from('fatal: injected failure\n') }
      : null,
  );
  const [item] = expectOk(await removeWithPlans(root, record, entries, { runner })).items;
  assert.deepEqual([item.ok, item.code, item.planReleased], [false, 'REMOVE_FAILED', true]);
  assert.deepEqual(item.releasedPaths, [PUBLISHED_PLAN_PATH]);
  assert.equal(readRecord(root).status, 'cleanup-failed');
  assert.equal(existsSync(join(worktree.worktreePath, PUBLISHED_PLAN_PATH)), false);
  assert.equal(
    git(root, 'rev-parse', `${item.anchorRef}:${PUBLISHED_PLAN_PATH}`),
    blobs[PUBLISHED_PLAN_PATH],
  );

  const planned = await plan(root);
  assert.ok(planEntry(planned, record.recordId).item, JSON.stringify(planned.blocked));
  const result = expectOk(await applyPlanned(root, planned));
  assert.deepEqual(
    result.items.map(({ ok }) => ok),
    [true],
  );
  assert.equal(existsSync(worktree.worktreePath), false);
  assert.equal(existsSync(recordFile(root)), false);
  assert.deepEqual(releaseRefs(root), [item.anchorRef]);
});

// Invariant (ignored entries): an ignored entry anywhere in an issue-planning worktree
// blocks direct removal and cleanup, even when the caller supplies a valid published plan.
test('remove: ignored entries block issue-planning removal inside and outside plan.dir', async (t) => {
  const root = repository(t);
  const { worktree, record } = await initializedIssuePlanning(root, unintegratedCommit(root));
  writeFileSync(join(root, '.git', 'info', 'exclude'), 'docs/plan/\n.hook-cache/\n');
  const ignoredPlan = join(worktree.worktreePath, PUBLISHED_PLAN_PATH);
  mkdirSync(dirname(ignoredPlan), { recursive: true });
  writeFileSync(ignoredPlan, PLAN_CONTENT);
  const [refused] = expectOk(
    await call('worktree remove', {
      cwd: root,
      executionRoot: root,
      sessionId: SESSION,
      recordIds: [record.recordId],
    }),
  ).items;
  assert.deepEqual([refused.code, refused.conditions], ['NOT_ELIGIBLE', [7]]);
  await moveTo(root, record, 'cleanup-ready');
  const blocked = planEntry(await plan(root), record.recordId);
  assert.equal(blocked.item, undefined);
  assert.deepEqual(blocked.blocked?.conditions, [7]);
  assert.equal(readFileSync(ignoredPlan, 'utf8'), PLAN_CONTENT);

  // A valid publication does not permit removing an ignored file outside plan.dir.
  const setup = await publishedPlanning(t);
  writeFileSync(join(setup.root, '.git', 'info', 'exclude'), '.hook-cache/\n');
  mkdirSync(join(setup.worktree.worktreePath, '.hook-cache'));
  writeFileSync(join(setup.worktree.worktreePath, '.hook-cache', 'state'), 'cache\n');
  const [item] = expectOk(await removeWithPlans(setup.root, setup.record, setup.entries)).items;
  assert.deepEqual([item.code, item.conditions], ['NOT_ELIGIBLE', [7]]);
  assert.equal(
    readFileSync(join(setup.worktree.worktreePath, PUBLISHED_PLAN_PATH), 'utf8'),
    PLAN_CONTENT,
  );
  assert.equal(
    readFileSync(join(setup.worktree.worktreePath, '.hook-cache', 'state'), 'utf8'),
    'cache\n',
  );
  assert.deepEqual(releaseRefs(setup.root), []);
});

// Invariant (plan release input): `publishedPlans` is validated before any record is touched: a
// malformed entry, a non-canonical path or one outside `plan.dir`, more than one record ID and a
// combination with `integrationRoot` are INVALID_INPUT. Another session's record stays NOT_OWNER,
// and this session's record of another purpose or status is NOT_ELIGIBLE, with nothing changed.
test('remove: publishedPlans input validation, ownership and applicability', async (t) => {
  const { root, worktree, record, entries } = await publishedPlanning(t);
  const [entry] = entries;
  const invalid = {
    'not an array': entry,
    empty: [],
    'missing key': [{ path: entry.path, blobOid: entry.blobOid, commitOid: entry.commitOid }],
    'extra key': [{ ...entry, mode: '100644' }],
    'short oid': [{ ...entry, blobOid: entry.blobOid.slice(0, 12) }],
    'sha256 length': [{ ...entry, commitOid: 'c'.repeat(64) }],
    'dot segment': [{ ...entry, path: 'docs/./plan/2026-11-27-issue-7-x.md' }],
    'dotdot segment': [{ ...entry, path: 'docs/plan/../plan/2026-11-27-issue-7-x.md' }],
    absolute: [{ ...entry, path: `/${entry.path}` }],
    backslash: [{ ...entry, path: 'docs\\plan/2026-11-27-issue-7-x.md' }],
    'outside plan.dir': [{ ...entry, path: 'docs/2026-11-27-issue-7-x.md' }],
    nested: [{ ...entry, path: 'docs/plan/archive/2026-11-27-issue-7-x.md' }],
    'not a plan name': [{ ...entry, path: 'docs/plan/notes.md' }],
    repeated: [entry, entry],
  };
  for (const [label, publishedPlans] of Object.entries(invalid)) {
    expectError(await removeWithPlans(root, record, publishedPlans), 'INVALID_INPUT');
    assert.equal(readRecord(root).status, 'active', label);
  }
  expectError(
    await removeWithPlans(root, record, entries, undefined, {
      recordIds: [record.recordId, 'record-2'],
    }),
    'INVALID_INPUT',
  );
  expectError(
    await removeWithPlans(root, record, entries, undefined, { integrationRoot: root }),
    'INVALID_INPUT',
  );
  const [foreign] = expectOk(
    await removeWithPlans(root, record, entries, undefined, { sessionId: 'other-session' }),
  ).items;
  assert.equal(foreign.code, 'NOT_OWNER');
  await moveTo(root, record, 'cleanup-ready');
  const [released] = expectOk(await removeWithPlans(root, record, entries)).items;
  assert.deepEqual(
    [released.code, released.reason],
    ['NOT_ELIGIBLE', 'plan-release-not-applicable'],
  );
  assert.equal(
    readFileSync(join(worktree.worktreePath, PUBLISHED_PLAN_PATH), 'utf8'),
    PLAN_CONTENT,
  );

  const other = repository(t);
  const delivery = await initialized(other);
  const [purpose] = expectOk(
    await call('worktree remove', {
      cwd: other,
      executionRoot: other,
      sessionId: SESSION,
      recordIds: [delivery.record.recordId],
      publishedPlans: [{ ...entry, commitOid: git(other, 'rev-parse', 'HEAD') }],
    }),
  ).items;
  assert.deepEqual([purpose.code, purpose.purpose], ['NOT_ELIGIBLE', 'delivery']);
  assert.ok(existsSync(delivery.worktree.worktreePath));
});

// Superseded preserved plans (`proof: "preserved-plan-superseded"`)

const PLAN_NAME = '2026-11-01-issue-7-superseded-plan.md';
const PLAN_PATH = `docs/plan/${PLAN_NAME}`;
const ARCHIVE_PATH = `docs/plan/archive/${PLAN_NAME}`;
const OPEN_PLAN =
  '# Superseded plan\n\n**Plan status:** Not implemented\n\n## Requirement\n\nGo.\n';
const IMPLEMENTED_PLAN = OPEN_PLAN.replace('Not implemented', 'Implemented');
const COMPLETED_PLAN = `${IMPLEMENTED_PLAN}\n## Build completion\n\nDone.\n`;

// Commits `files` (path → content, null removes it) on top of `refs/remotes/origin/main` (from
// `main` when that ref is absent) through the main checkout, which is back on `main` afterwards,
// and points the remote-tracking ref at the new commit: no remote is configured and cleanup never
// fetches. Returns the new base commit.
function advanceBase(root, files, message = 'base') {
  const parent =
    git(root, 'for-each-ref', 'refs/remotes/origin/main') === ''
      ? 'main'
      : 'refs/remotes/origin/main';
  git(root, 'checkout', '-q', '--detach', parent);
  for (const [file, content] of Object.entries(files)) {
    if (content === null) {
      git(root, 'rm', '-q', '--', file);
      continue;
    }
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
    git(root, 'add', '--', file);
  }
  git(root, 'commit', '-q', '-m', message);
  const oid = git(root, 'rev-parse', 'HEAD');
  git(root, 'update-ref', 'refs/remotes/origin/main', oid);
  git(root, 'checkout', '-q', 'main');
  return oid;
}

// A kept `issue-planning` worktree (`aborted`, `plan-preserved`) holding `preserved` at
// `PLAN_PATH`, and, unless `archived` is null, a base whose archive copy is `archived`.
async function supersededWorktree(t, { preserved = OPEN_PLAN, archived = COMPLETED_PLAN } = {}) {
  const root = repository(t);
  const { worktree, record } = await initializedIssuePlanning(root, unintegratedCommit(root));
  await moveTo(root, record, 'aborted', 'plan-preserved');
  const planFile = join(worktree.worktreePath, PLAN_PATH);
  mkdirSync(dirname(planFile), { recursive: true });
  writeFileSync(planFile, preserved);
  const baseCommit = archived === null ? null : advanceBase(root, { [ARCHIVE_PATH]: archived });
  return { root, worktree, record, planFile, baseCommit };
}

function supersededReason(planned, recordId = 'record-1') {
  return planEntry(planned, recordId).blocked?.supersededPlan?.reason;
}

function applyProven(root, item, extra) {
  return call(
    'cleanup apply',
    {
      cwd: root,
      executionRoot: root,
      items: { [item.itemId]: { itemDigest: item.itemDigest, proof: SUPERSEDED_PLAN_PROOF } },
    },
    extra,
  );
}

// Invariant: a kept planning worktree whose only dirty entry is its plan, whose base holds an
// Implemented archive copy of the same name that equals the preserved copy or extends it with a
// completion section, is a `worktree:` item with the explicit proof, its evidence, no failed
// condition and condition 7 waived; `cleanup apply` with `{itemDigest, proof}` discards exactly that
// plan, removes the worktree with the issue-planning branch policy and deletes the record.
test('cleanup discards a preserved plan superseded by its completed archive copy', async (t) => {
  const equal = await supersededWorktree(t, { archived: IMPLEMENTED_PLAN });
  assert.equal(planEntry(await plan(equal.root), 'record-1').item?.match, 'completion-prefix');

  const { root, worktree, record, planFile, baseCommit } = await supersededWorktree(t);
  const planned = await plan(root);
  const { item } = planEntry(planned, record.recordId);
  assert.ok(item, JSON.stringify(planned.blocked));
  const planBlob = git(root, 'hash-object', '--no-filters', planFile);
  assert.deepEqual(
    {
      status: item.status,
      reason: item.reason,
      conditions: item.conditions,
      waivedConditions: item.waivedConditions,
      proof: item.proof,
      planPath: item.planPath,
      planBlob: item.planBlob,
      archivePath: item.archivePath,
      archiveBlob: item.archiveBlob,
      match: item.match,
      baseRef: item.baseRef,
      baseCommit: item.baseCommit,
    },
    {
      status: 'aborted',
      reason: 'plan-preserved',
      conditions: [],
      waivedConditions: [7],
      proof: SUPERSEDED_PLAN_PROOF,
      planPath: PLAN_PATH,
      planBlob,
      archivePath: ARCHIVE_PATH,
      archiveBlob: git(root, 'rev-parse', `${baseCommit}:${ARCHIVE_PATH}`),
      match: 'completion-prefix',
      baseRef: 'main',
      baseCommit,
    },
  );
  const result = expectOk(await applyProven(root, item));
  assert.deepEqual(
    result.items.map(({ itemId, ok, discardedPlan, branch }) => [
      itemId,
      ok,
      discardedPlan,
      branch?.outcome,
    ]),
    [[`worktree:${record.recordId}`, true, PLAN_PATH, 'deleted-after-proof']],
    JSON.stringify(result),
  );
  assert.equal(existsSync(worktree.worktreePath), false);
  assert.equal(existsSync(recordFile(root)), false);
  assert.equal(git(root, 'branch', '--list', ISSUE_PLANNING_BRANCH), '');
  assert.deepEqual(lockDirs(root), []);
});

// Invariant: the item digest of every worktree that is not a proven superseded-plan item keeps its
// pre-change input exactly (no proof or evidence key), and the proven item's digest differs from it,
// so a plain digest can never select the proven item.
test('worktree item digests stay byte-identical for items without a superseded-plan proof', async (t) => {
  const root = repository(t);
  const { worktree, record } = await initializedIssuePlanning(root, unintegratedCommit(root));
  await moveTo(root, record, 'aborted', 'plan-preserved');
  const { item } = planEntry(await plan(root), record.recordId);
  assert.ok(item, 'a kept worktree without a plan is a plain item');
  assert.equal(Object.hasOwn(item, 'proof'), false);
  const legacyInput = {
    kind: 'worktree',
    recordId: record.recordId,
    worktreePath: worktree.worktreePath,
    branch: record.branch,
    tip: git(root, 'rev-parse', record.branch),
    branchPolicy: record.branchPolicy,
  };
  assert.equal(item.itemDigest, itemDigest(legacyInput));

  const proven = await supersededWorktree(t);
  const provenItem = planEntry(await plan(proven.root), 'record-1').item;
  assert.equal(provenItem?.proof, SUPERSEDED_PLAN_PROOF);
  assert.notEqual(
    provenItem.itemDigest,
    itemDigest({
      ...legacyInput,
      recordId: 'record-1',
      worktreePath: proven.worktree.worktreePath,
      branch: proven.record.branch,
      tip: git(proven.root, 'rev-parse', proven.record.branch),
      branchPolicy: proven.record.branchPolicy,
    }),
  );
});

// Invariant: on a base that merged the plan file itself (a merge-style history), the preserved
// raw blob as a recorded post-image of `<plan.dir>/<name>` proves recoverability even when the
// archive copy was revised afterwards (`blob-history`).
test('cleanup discards a preserved plan whose blob is in the base history', async (t) => {
  const { root, worktree, record } = await supersededWorktree(t, { archived: null });
  git(root, 'checkout', '-q', '-b', 'plan-side', 'main');
  mkdirSync(join(root, 'docs', 'plan'), { recursive: true });
  writeFileSync(join(root, PLAN_PATH), OPEN_PLAN);
  git(root, 'add', '--', PLAN_PATH);
  git(root, 'commit', '-q', '-m', 'plan');
  git(root, 'checkout', '-q', 'main');
  git(root, 'merge', '-q', '--no-ff', '-m', 'merge plan', 'plan-side');
  git(root, 'update-ref', 'refs/remotes/origin/main', git(root, 'rev-parse', 'main'));
  git(root, 'branch', '-q', '-D', 'plan-side');
  advanceBase(root, {
    [PLAN_PATH]: null,
    [ARCHIVE_PATH]: COMPLETED_PLAN.replace('Go.', 'Go, revised.'),
  });
  const planned = await plan(root);
  const { item } = planEntry(planned, record.recordId);
  assert.equal(item?.match, 'blob-history', JSON.stringify(planned.blocked));
  const [removed] = expectOk(await applyProven(root, item)).items;
  assert.deepEqual([removed.ok, removed.discardedPlan], [true, PLAN_PATH], JSON.stringify(removed));
  assert.equal(existsSync(worktree.worktreePath), false);
});

// Invariant: every failing check keeps the record blocked by condition 7 alone with its named
// `supersededPlan.reason` from the closed vocabulary, and a plan through apply removes nothing.
test('a superseded-plan proof that fails names its reason and removes nothing', async (t) => {
  const invalidUtf8 = Buffer.concat([
    Buffer.from(OPEN_PLAN.replace('Go.', 'Go ')),
    Buffer.from([0xff]),
    Buffer.from('\n'),
  ]);
  const cases = [
    [
      'dirty-entries: second file',
      {},
      (fx) => writeFileSync(join(dirname(fx.planFile), 'x.md'), 'x'),
    ],
    [
      'dirty-entries: tracked edit',
      {},
      (fx) => writeFileSync(join(fx.worktree.worktreePath, 'base.txt'), 'changed\n'),
    ],
    [
      'dirty-entries: ignored entry outside plan.dir',
      {},
      (fx) => {
        writeFileSync(join(fx.root, '.git', 'info', 'exclude'), '*.tmp\n');
        writeFileSync(join(fx.worktree.worktreePath, 'draft.tmp'), 'x');
      },
    ],
    [
      'not-plan-file: outside plan.dir',
      {},
      (fx) => {
        rmSync(join(fx.worktree.worktreePath, 'docs'), { recursive: true });
        writeFileSync(join(fx.worktree.worktreePath, PLAN_NAME), OPEN_PLAN);
      },
    ],
    [
      'not-plan-file: nested below plan.dir',
      {},
      (fx) => {
        mkdirSync(join(dirname(fx.planFile), 'sub'));
        renameSyncFile(fx.planFile, join(dirname(fx.planFile), 'sub', PLAN_NAME));
      },
    ],
    [
      'not-plan-file: no issue-plan name',
      {},
      (fx) => renameSyncFile(fx.planFile, join(dirname(fx.planFile), 'notes.md')),
    ],
    [
      'unsafe-plan-file: symbolic link',
      {},
      (fx) => {
        rmSync(fx.planFile);
        symlinkSync(join(fx.worktree.worktreePath, 'base.txt'), fx.planFile);
      },
    ],
    ['base-unavailable', { archived: null }, () => {}],
    [
      'archive-missing: only a collision-suffixed name',
      { archived: null },
      (fx) => advanceBase(fx.root, { [ARCHIVE_PATH.replace('.md', '-2.md')]: COMPLETED_PLAN }),
    ],
    [
      'archive-missing: symbolic link',
      { archived: null },
      (fx) => {
        git(fx.root, 'checkout', '-q', '--detach', 'main');
        mkdirSync(join(fx.root, 'docs', 'plan', 'archive'), { recursive: true });
        symlinkSync('../../../base.txt', join(fx.root, ARCHIVE_PATH));
        git(fx.root, 'add', '--', ARCHIVE_PATH);
        git(fx.root, 'commit', '-q', '-m', 'link');
        git(fx.root, 'update-ref', 'refs/remotes/origin/main', git(fx.root, 'rev-parse', 'HEAD'));
        git(fx.root, 'checkout', '-q', 'main');
      },
    ],
    ['archive-not-implemented', { archived: OPEN_PLAN }, () => {}],
    [
      'archive-not-implemented: duplicated status',
      { archived: `${COMPLETED_PLAN}\n**Plan status:** Implemented\n` },
      () => {},
    ],
    [
      'content-diverged: revised before archiving',
      { archived: COMPLETED_PLAN.replace('Go.', 'Go, revised.') },
      () => {},
    ],
    [
      'content-diverged: appended text that is no completion section',
      { archived: `${IMPLEMENTED_PLAN}\n## Notes\n\nMore.\n` },
      () => {},
    ],
    [
      'content-diverged: invalid UTF-8',
      {
        preserved: invalidUtf8,
        archived: invalidUtf8.toString('utf8').replace('Not implemented', 'Implemented'),
      },
      () => {},
    ],
    [
      'hidden-mode',
      {},
      (fx) =>
        writeFileSync(
          join(fx.root, '.effective-flow', 'project-setup.md'),
          '# Setup\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n| visibility | hidden |\n',
        ),
    ],
  ];
  for (const [label, options, mutate] of cases) {
    const fx = await supersededWorktree(t, options);
    await mutate(fx);
    const planned = await plan(fx.root);
    const expected = label.split(':')[0];
    assert.ok(SUPERSEDED_PLAN_REASONS.includes(expected), label);
    assert.equal(
      supersededReason(planned),
      expected,
      `${label}: ${JSON.stringify(planned.blocked)}`,
    );
    assert.deepEqual(planEntry(planned, 'record-1').blocked.conditions, [7], label);
    assert.equal(planEntry(planned, 'record-1').item, undefined, label);
    assert.ok(existsSync(fx.worktree.worktreePath), label);
    assert.equal(readRecord(fx.root).status, 'aborted', label);
  }
});

function renameSyncFile(from, to) {
  writeFileSync(to, readFileSync(from));
  rmSync(from);
}

// Invariant: a failed or timed-out Git call of the proof is `proof-unavailable`, never a pass, and
// so is a proof the plan's own budget no longer reaches; that budget never eats into the branch
// proofs, which still prove a landed delivery branch in the same plan.
test('a superseded-plan proof without Git or budget is proof-unavailable', async (t) => {
  const failing = await supersededWorktree(t);
  const { runner } = interceptingRunner((args) =>
    args.includes('ls-tree')
      ? { status: 128, stdout: Buffer.alloc(0), stderr: 'fatal: injected\n' }
      : undefined,
  );
  const injected = expectOk(
    await call('cleanup plan', { cwd: failing.root, executionRoot: failing.root }, { runner }),
  );
  assert.equal(supersededReason(injected), 'proof-unavailable');

  const { root } = await supersededWorktree(t);
  git(root, 'branch', 'effective-flow/build/landed', 'main');
  const exhausted = expectOk(
    await call(
      'cleanup plan',
      { cwd: root, executionRoot: root },
      { supersededPlanProofBudgetMs: 0 },
    ),
  );
  assert.equal(supersededReason(exhausted), 'proof-unavailable');
  assert.deepEqual(
    exhausted.items.filter((item) => item.kind === 'branch').map((item) => item.itemId),
    ['branch:effective-flow/build/landed'],
    JSON.stringify(exhausted.retainedBranches),
  );
});

// Invariant: the first failing check in the evaluation order is reported when several fail.
test('a superseded-plan proof reports the first failing reason in evaluation order', async (t) => {
  const cases = [
    [
      'hidden-mode',
      { archived: null },
      (fx) => {
        writeFileSync(join(dirname(fx.planFile), 'x.md'), 'x');
        writeFileSync(
          join(fx.root, '.effective-flow', 'project-setup.md'),
          '# Setup\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n| visibility | hidden |\n',
        );
      },
    ],
    [
      'base-unavailable',
      { archived: null },
      (fx) => writeFileSync(join(dirname(fx.planFile), 'x.md'), 'x'),
    ],
    [
      'dirty-entries',
      { archived: OPEN_PLAN },
      (fx) => writeFileSync(join(fx.worktree.worktreePath, 'notes.md'), 'x'),
    ],
    [
      'archive-missing',
      { archived: null, preserved: 'diverged\n' },
      (fx) => advanceBase(fx.root, { 'other.txt': 'x' }),
    ],
    ['archive-not-implemented', { archived: OPEN_PLAN, preserved: 'diverged\n' }, () => {}],
  ];
  for (const [expected, options, mutate] of cases) {
    const fx = await supersededWorktree(t, options);
    await mutate(fx);
    assert.equal(supersededReason(await plan(fx.root)), expected);
  }
});

// Invariant: no proof is derived and no `supersededPlan` field is set for a record that fails
// another condition too, or whose condition 7 also fails through a release quarantine; their
// condition report is unchanged.
test('a superseded plan gives no proof beside another failed condition or a quarantine', async (t) => {
  const locked = await supersededWorktree(t);
  git(locked.root, 'worktree', 'lock', locked.worktree.worktreePath);
  const lockedEntry = planEntry(await plan(locked.root), 'record-1').blocked;
  assert.deepEqual(lockedEntry.conditions, [4, 7]);
  assert.equal(Object.hasOwn(lockedEntry, 'supersededPlan'), false);

  const quarantined = await supersededWorktree(t);
  mkdirSync(join(quarantined.worktree.worktreePath, '.effective-flow-release-0123456789abcdef'));
  const quarantinedEntry = planEntry(await plan(quarantined.root), 'record-1').blocked;
  assert.deepEqual(quarantinedEntry.conditions, [7]);
  assert.equal(Object.hasOwn(quarantinedEntry, 'supersededPlan'), false);
});

// Invariant: the apply value form must match the item: a proven item given as a plain digest, an
// ordinary item given as the proof object (also a plan gone since the dry run) and a plan changed
// since the dry run are each PREVIEW_MISMATCH before any write.
test('cleanup apply refuses a superseded-plan item in the wrong form or changed since the plan', async (t) => {
  const { root, worktree, planFile } = await supersededWorktree(t);
  const { item } = planEntry(await plan(root), 'record-1');
  const before = readFileSync(recordFile(root));
  const plain = expectOutcome(
    await call('cleanup apply', {
      cwd: root,
      executionRoot: root,
      items: { [item.itemId]: item.itemDigest },
    }),
    'PREVIEW_MISMATCH',
  );
  assert.equal(plain.reason, 'proof-mismatch', JSON.stringify(plain));

  writeFileSync(planFile, `${OPEN_PLAN}Edited.\n`);
  expectOutcome(await applyProven(root, item), 'PREVIEW_MISMATCH');
  assert.equal(readFileSync(planFile, 'utf8'), `${OPEN_PLAN}Edited.\n`);

  rmSync(planFile);
  const ordinary = planEntry(await plan(root), 'record-1').item;
  assert.equal(ordinary.proof, undefined);
  expectOutcome(await applyProven(root, item), 'PREVIEW_MISMATCH');
  expectOutcome(
    await call('cleanup apply', {
      cwd: root,
      executionRoot: root,
      items: {
        [ordinary.itemId]: { itemDigest: ordinary.itemDigest, proof: SUPERSEDED_PLAN_PROOF },
      },
    }),
    'PREVIEW_MISMATCH',
  );
  assert.deepEqual(readFileSync(recordFile(root)), before);
  assert.ok(existsSync(worktree.worktreePath));
});

// Invariant (restore on early refusal): every outcome after the claim and before the quarantine
// rename restores the exact pre-claim record (`aborted`/`plan-preserved`, no claim keys) and
// reports `restored: true` with its cause: a plan changed after the claim (`PLAN_CHANGED`), an
// interrupt after the claim (`INTERRUPTED`) and a Git failure of the in-place check
// (`GIT_FAILED`). The plan file and the worktree stay.
test('a superseded-plan discard refused after the claim restores the preserved record', async (t) => {
  const scenarios = [
    [
      'PLAN_CHANGED',
      (fx) => ({
        onPhase: (name) => {
          if (name === 'afterClaim') writeFileSync(fx.planFile, `${OPEN_PLAN}Edited.\n`);
        },
      }),
    ],
    [
      'INTERRUPTED',
      () => {
        const signalTarget = new EventEmitter();
        return {
          signalTarget,
          onPhase: (name) => {
            if (name === 'afterClaim') signalTarget.emit('SIGTERM');
          },
        };
      },
    ],
    [
      'GIT_FAILED',
      () => {
        let claimed = false;
        const { runner } = interceptingRunner((args) =>
          claimed && args.includes('hash-object')
            ? { status: 128, stdout: Buffer.alloc(0), stderr: 'fatal: injected\n' }
            : undefined,
        );
        return {
          runner,
          onPhase: (name) => {
            if (name === 'afterClaim') claimed = true;
          },
        };
      },
    ],
  ];
  for (const [code, seams] of scenarios) {
    const fx = await supersededWorktree(t);
    const { item } = planEntry(await plan(fx.root), 'record-1');
    const before = readRecord(fx.root);
    const [result] = expectOk(await applyProven(fx.root, item, seams(fx))).items;
    assert.deepEqual(
      [result.ok, result.code, result.status, result.restored],
      [false, code, 'aborted', true],
      `${code}: ${JSON.stringify(result)}`,
    );
    assert.deepEqual(readRecord(fx.root), before, code);
    assert.ok(existsSync(fx.planFile), code);
    assert.ok(existsSync(fx.worktree.worktreePath), code);
    assert.deepEqual(lockDirs(fx.root), [], code);
  }
});

// Invariant: after the quarantine rename nothing is restored: a file that changed on its way into
// the quarantine keeps the quarantine (and its bytes) and the record `cleanup-failed`, and a
// condition-7 recheck that fails after the discard ends `cleanup-failed` with the worktree kept.
test('a superseded-plan discard that fails after the rename is cleanup-failed and keeps the bytes', async (t) => {
  const swapped = await supersededWorktree(t);
  const { item } = planEntry(await plan(swapped.root), 'record-1');
  const [mismatch] = expectOk(
    await applyProven(swapped.root, item, {
      fs: {
        rename: async (from, to) => {
          await renamePath(from, to);
          rmSync(to);
          writeFileSync(to, 'swapped\n');
        },
      },
    }),
  ).items;
  assert.equal(mismatch.code, 'REMOVE_FAILED', JSON.stringify(mismatch));
  assert.equal(readFileSync(mismatch.quarantine, 'utf8'), 'swapped\n');
  assert.equal(readRecord(swapped.root).status, 'cleanup-failed');
  assert.ok(existsSync(swapped.worktree.worktreePath));

  const late = await supersededWorktree(t);
  const lateItem = planEntry(await plan(late.root), 'record-1').item;
  const [recheck] = expectOk(
    await applyProven(late.root, lateItem, {
      onPhase: (name) => {
        if (name === 'afterDiscard')
          writeFileSync(join(late.worktree.worktreePath, 'new.txt'), 'x');
      },
    }),
  ).items;
  assert.deepEqual(
    [recheck.code, recheck.discardedPlan, recheck.persisted?.persisted],
    ['REMOVE_FAILED', PLAN_PATH, true],
    JSON.stringify(recheck),
  );
  assert.match(readRecord(late.root).reason, /condition 7 fails: clean/);
  assert.equal(existsSync(late.planFile), false);
  assert.ok(existsSync(late.worktree.worktreePath));

  // Invariant: an ignored file created below plan.dir after the proof is never deleted by the
  // removal that follows the discard.
  const ignored = await supersededWorktree(t);
  const ignoredItem = planEntry(await plan(ignored.root), 'record-1').item;
  const [kept] = expectOk(
    await applyProven(ignored.root, ignoredItem, {
      onPhase: (name) => {
        if (name === 'afterDiscard') {
          writeFileSync(join(ignored.root, '.git', 'info', 'exclude'), '*.tmp\n');
          writeFileSync(join(dirname(ignored.planFile), 'late.tmp'), 'x');
        }
      },
    }),
  ).items;
  assert.equal(kept.code, 'REMOVE_FAILED', JSON.stringify(kept));
  assert.match(readRecord(ignored.root).reason, /ignoredPlanEntries/);
  assert.ok(existsSync(join(dirname(ignored.planFile), 'late.tmp')));

  // Invariant: that `cleanup-failed` record is no ordinary removal afterwards: neither the retry
  // through `cleanup plan` and `cleanup apply` nor the owning session's `worktree remove` deletes
  // the ignored file, which no copy in the base gives back.
  const retried = await plan(ignored.root);
  const retry = planEntry(retried, 'record-1');
  assert.equal(retry.item, undefined, JSON.stringify(retried.items));
  assert.deepEqual(retry.blocked?.conditions, [7], JSON.stringify(retry.blocked));
  const [direct] = expectOk(
    await call('worktree remove', {
      cwd: ignored.root,
      executionRoot: ignored.root,
      sessionId: SESSION,
      recordIds: ['record-1'],
    }),
  ).items;
  assert.deepEqual([direct.ok, direct.code, direct.conditions], [false, 'NOT_ELIGIBLE', [7]]);
  assert.ok(existsSync(join(dirname(ignored.planFile), 'late.tmp')));
  assert.ok(existsSync(ignored.worktree.worktreePath));
});

test('a failed final ignored-plan scan keeps the worktree after discarding the plan', async (t) => {
  const fx = await supersededWorktree(t);
  const { item } = planEntry(await plan(fx.root), 'record-1');
  let discarded = false;
  const { runner, calls } = interceptingRunner((args) =>
    discarded && args.includes('--ignored=matching')
      ? { status: 128, stdout: Buffer.alloc(0), stderr: 'fatal: injected\n' }
      : undefined,
  );
  const [result] = expectOk(
    await applyProven(fx.root, item, {
      runner,
      onPhase: (name) => {
        if (name === 'afterDiscard') discarded = true;
      },
    }),
  ).items;
  assert.deepEqual(
    [result.code, result.discardedPlan, result.persisted?.persisted],
    ['REMOVE_FAILED', PLAN_PATH, true],
    JSON.stringify(result),
  );
  assert.match(readRecord(fx.root).reason, /condition 7 fails: ignoredPlanEntries/);
  assert.equal(readRecord(fx.root).status, 'cleanup-failed');
  assert.equal(existsSync(fx.planFile), false);
  assert.ok(existsSync(fx.worktree.worktreePath));
  assert.equal(
    calls.some((args) => args[0] === 'worktree' && args[1] === 'remove'),
    false,
  );
});

test('the final ignored-plan scan and retries protect the former plan directory after config changes', async (t) => {
  const fx = await supersededWorktree(t);
  const { item } = planEntry(await plan(fx.root), 'record-1');
  const late = join(dirname(fx.planFile), 'late.tmp');
  const [result] = expectOk(
    await applyProven(fx.root, item, {
      onPhase: (name) => {
        if (name !== 'afterDiscard') return;
        writeFileSync(
          join(fx.root, 'AGENTS.md'),
          '# Agents\n\n**Effective Flow project setup:** docs/adr/effective-flow-project-setup.md\n',
        );
        mkdirSync(join(fx.root, 'docs', 'adr'), { recursive: true });
        writeFileSync(
          join(fx.root, 'docs', 'adr', 'effective-flow-project-setup.md'),
          '# Effective Flow project setup\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n| plan.dir | docs/new-plans |\n',
        );
        writeFileSync(join(fx.root, '.git', 'info', 'exclude'), '*.tmp\n');
        writeFileSync(late, 'draft\n');
      },
    }),
  ).items;
  assert.deepEqual([result.code, result.discardedPlan], ['REMOVE_FAILED', PLAN_PATH]);
  assert.match(readRecord(fx.root).reason, /condition 7 fails: ignoredPlanEntries/);
  assert.equal(readFileSync(late, 'utf8'), 'draft\n');
  const blocked = planEntry(await plan(fx.root), 'record-1');
  assert.equal(blocked.item, undefined);
  assert.deepEqual(blocked.blocked?.conditions, [7]);

  rmSync(late);
  const ordinary = planEntry(await plan(fx.root), 'record-1').item;
  assert.ok(ordinary);
  writeFileSync(late, 'draft\n');
  const applied = await call('cleanup apply', {
    cwd: fx.root,
    executionRoot: fx.root,
    items: { [ordinary.itemId]: ordinary.itemDigest },
  });
  assert.deepEqual(
    [applied.ok, applied.outcome.code, applied.outcome.conditions],
    [false, 'PREVIEW_MISMATCH', [7]],
  );

  const [direct] = expectOk(
    await call('worktree remove', {
      cwd: fx.root,
      executionRoot: fx.root,
      sessionId: SESSION,
      recordIds: ['record-1'],
    }),
  ).items;
  assert.deepEqual([direct.ok, direct.code, direct.conditions], [false, 'NOT_ELIGIBLE', [7]]);
  assert.equal(readFileSync(late, 'utf8'), 'draft\n');
});

test('a final quarantine metadata mismatch refuses unlink and keeps the worktree', async (t) => {
  const fx = await supersededWorktree(t);
  const { item } = planEntry(await plan(fx.root), 'record-1');
  let quarantine;
  let opened = false;
  const [result] = expectOk(
    await applyProven(fx.root, item, {
      fs: {
        rename: async (from, to) => {
          await renamePath(from, to);
          quarantine = to;
        },
        open: async (target, ...rest) => {
          if (target === quarantine) opened = true;
          return openPath(target, ...rest);
        },
        lstat: async (target, ...rest) => {
          const info = await lstatPath(target, ...rest);
          if (target === quarantine && opened) info.ctimeNs += 1n;
          return info;
        },
      },
    }),
  ).items;
  assert.deepEqual([result.code, result.quarantine], ['REMOVE_FAILED', quarantine]);
  assert.equal(result.discardedPlan, undefined);
  assert.equal(readRecord(fx.root).status, 'cleanup-failed');
  assert.equal(readFileSync(quarantine, 'utf8'), OPEN_PLAN);
  assert.ok(existsSync(fx.worktree.worktreePath));
});

// Invariant: the digest binds the archive blob, not the base commit: an advance of the local
// `origin/<base>` that keeps the archive copy is no PREVIEW_MISMATCH and the item is removed, while
// a changed archive copy is.
test('cleanup apply survives a base advance that keeps the archive blob and refuses a changed one', async (t) => {
  const kept = await supersededWorktree(t);
  const { item } = planEntry(await plan(kept.root), 'record-1');
  advanceBase(kept.root, { 'unrelated.txt': 'x\n' });
  const [removed] = expectOk(await applyProven(kept.root, item)).items;
  assert.equal(removed.ok, true, JSON.stringify(removed));

  const changed = await supersededWorktree(t);
  const changedItem = planEntry(await plan(changed.root), 'record-1').item;
  advanceBase(changed.root, { [ARCHIVE_PATH]: `${COMPLETED_PLAN}More.\n` });
  const outcome = expectOutcome(await applyProven(changed.root, changedItem), 'PREVIEW_MISMATCH');
  assert.equal(outcome.reason, 'digest', JSON.stringify(outcome));
  assert.ok(existsSync(changed.planFile));
});

// Invariant: a failed quarantine rename is still inside the restore boundary while the plan is at
// its path (`WRITE_FAILED`, restored), and ends `cleanup-failed` once it is not; a restore write
// that fails falls back to `cleanup-failed` with `restored: false`.
test('a superseded-plan rename or restore that fails ends restored or cleanup-failed', async (t) => {
  const inPlace = await supersededWorktree(t);
  const { item } = planEntry(await plan(inPlace.root), 'record-1');
  const before = readRecord(inPlace.root);
  const refusal = Object.assign(new Error('denied'), { code: 'EACCES' });
  const probeDirs = [];
  const [kept] = expectOk(
    await applyProven(inPlace.root, item, {
      fs: {
        open: async (target, ...rest) => {
          if (String(target).includes('/.effective-flow-probe-')) probeDirs.push(dirname(target));
          return openPath(target, ...rest);
        },
        rename: async () => {
          throw refusal;
        },
      },
    }),
  ).items;
  assert.deepEqual(
    [kept.code, kept.restored, kept.status],
    ['WRITE_FAILED', true, 'aborted'],
    JSON.stringify(kept),
  );
  assert.ok(probeDirs.length > 0);
  assert.equal(probeDirs.includes(dirname(inPlace.planFile)), false);
  assert.equal(probeDirs.includes(inPlace.worktree.worktreePath), false);
  assert.deepEqual(readRecord(inPlace.root), before);
  assert.ok(existsSync(inPlace.planFile));

  const moved = await supersededWorktree(t);
  const movedItem = planEntry(await plan(moved.root), 'record-1').item;
  const elsewhere = join(moved.root, 'moved-plan.md');
  const [lost] = expectOk(
    await applyProven(moved.root, movedItem, {
      fs: {
        rename: async (from) => {
          await renamePath(from, elsewhere);
          throw refusal;
        },
      },
    }),
  ).items;
  assert.equal(lost.code, 'REMOVE_FAILED', JSON.stringify(lost));
  assert.equal(readRecord(moved.root).status, 'cleanup-failed');
  assert.ok(existsSync(elsewhere));

  const unrestored = await supersededWorktree(t);
  const unrestoredItem = planEntry(await plan(unrestored.root), 'record-1').item;
  let failLock = false;
  const [failed] = expectOk(
    await applyProven(unrestored.root, unrestoredItem, {
      onPhase: (name) => {
        if (name !== 'afterClaim') return;
        writeFileSync(unrestored.planFile, `${OPEN_PLAN}Edited.\n`);
        failLock = true;
      },
      fs: {
        lstat: async (target, options) => {
          if (failLock && String(target).endsWith('.lock')) {
            failLock = false;
            throw refusal;
          }
          return lstatPath(target, options);
        },
      },
    }),
  ).items;
  assert.deepEqual(
    [failed.code, failed.restored, failed.status],
    ['PLAN_CHANGED', false, 'cleanup-failed'],
    JSON.stringify(failed),
  );
  assert.equal(readRecord(unrestored.root).status, 'cleanup-failed');
  assert.ok(existsSync(unrestored.planFile));
});

// Invariant: the evaluation order also holds for the plan-file checks: a single entry outside
// `<plan.dir>/` is `not-plan-file` before a missing archive copy, and an unsafe plan path is
// `unsafe-plan-file` before an archive copy that is not Implemented.
test('a superseded-plan proof reports plan-file reasons before archive reasons', async (t) => {
  const outside = await supersededWorktree(t, { archived: null });
  rmSync(join(outside.worktree.worktreePath, 'docs'), { recursive: true });
  writeFileSync(join(outside.worktree.worktreePath, PLAN_NAME), OPEN_PLAN);
  advanceBase(outside.root, { 'other.txt': 'x' });
  assert.equal(supersededReason(await plan(outside.root)), 'not-plan-file');

  const unsafe = await supersededWorktree(t, { archived: OPEN_PLAN });
  rmSync(unsafe.planFile);
  symlinkSync(join(unsafe.worktree.worktreePath, 'base.txt'), unsafe.planFile);
  assert.equal(supersededReason(await plan(unsafe.root)), 'unsafe-plan-file');
});

// Invariant: a `delivery.baseBranch` that names no safe branch and a `plan.dir` outside the safe
// relative shape both make the proof `base-unavailable`, never a pass on a guessed base or path.
test('an unsafe base branch or plan directory makes the superseded-plan proof base-unavailable', async (t) => {
  for (const row of ['| delivery.baseBranch | bad..ref |', '| plan.dir | ../outside |']) {
    const fx = await supersededWorktree(t);
    writeFileSync(
      join(fx.root, 'AGENTS.md'),
      '# Agents\n\n**Effective Flow project setup:** docs/adr/effective-flow-project-setup.md\n',
    );
    mkdirSync(join(fx.root, 'docs', 'adr'), { recursive: true });
    writeFileSync(
      join(fx.root, 'docs', 'adr', 'effective-flow-project-setup.md'),
      `# Effective Flow project setup\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n${row}\n`,
    );
    assert.equal(supersededReason(await plan(fx.root)), 'base-unavailable', row);
  }
});

// Invariant: an error outside the per-item codes thrown before the quarantine rename (here a
// failing phase hook) still ends the whole call, but only after the pre-claim record is restored:
// the item it reports always has a code (`INTERNAL_ERROR` here) and `restored: true`, and plan and
// worktree stay.
test('a superseded-plan discard restores the record before a whole-call error propagates', async (t) => {
  const fx = await supersededWorktree(t);
  const { item } = planEntry(await plan(fx.root), 'record-1');
  const before = readRecord(fx.root);
  const envelope = await applyProven(fx.root, item, {
    onPhase: (name) => {
      if (name === 'afterClaim') throw new Error('injected hook failure');
    },
  });
  assert.equal(envelope.ok, false, JSON.stringify(envelope));
  assert.deepEqual(readRecord(fx.root), before);
  assert.ok(existsSync(fx.planFile));
  assert.ok(existsSync(fx.worktree.worktreePath));
  assert.deepEqual(lockDirs(fx.root), []);
  const [reported] = envelope.error?.items ?? [];
  assert.deepEqual(
    [reported?.code, reported?.restored, reported?.status],
    ['INTERNAL_ERROR', true, 'aborted'],
    JSON.stringify(envelope),
  );
});

// ---------------------------------------------------------------------------------------------
// integratedInto: deliver's local merge (#914)

// A `partial-diff` delivery whose two groups are committed (and recorded in a ledger bound to
// `base`, unless `ledger` is false), so its worktree is clean. Returns the fixture with the
// delivery `tip`.
async function committedDelivery(
  t,
  { ledger = true, base = 'main', completion = 'local-merge' } = {},
) {
  const fixture = await delivery(t);
  if (ledger) {
    expectOk(
      await call(
        'ledger init',
        initInput(fixture, { base: { branch: base, oid: fixture.worktree.head }, completion }),
      ),
    );
  }
  const first = commitGroup(fixture, ['a.txt']);
  if (ledger) expectOk(await append(fixture, first));
  const tip = commitGroup(fixture, ['b.txt']);
  if (ledger) expectOk(await append(fixture, tip));
  return { ...fixture, tip };
}

function removeIntegrated(fixture, integratedInto, overrides = {}, extra) {
  return call(
    'worktree remove',
    {
      cwd: fixture.root,
      executionRoot: fixture.root,
      sessionId: SESSION,
      recordIds: [fixture.record.recordId],
      integratedInto,
      ...overrides,
    },
    extra,
  );
}

// A commit on `parents` with the tree of `treeOf`, made without touching any checkout.
function commitTree(root, treeOf, parents, message) {
  return git(
    root,
    'commit-tree',
    `${treeOf}^{tree}`,
    ...parents.flatMap((parent) => ['-p', parent]),
    '-m',
    message,
  );
}

// Invariant (#914, branch deletion): after the base was fast-forwarded to the delivery tip, the one
// `worktree remove` carrying `integratedInto: <base>` removes worktree, record and ledger and
// compare-and-deletes the `retain` branch at the proven tip.
test('integratedInto: a fast-forwarded base deletes the delivery branch with the worktree', async (t) => {
  const fixture = await committedDelivery(t);
  git(fixture.root, 'update-ref', 'refs/heads/main', fixture.tip, fixture.worktree.head);
  const [item] = expectOk(await removeIntegrated(fixture, 'main')).items;
  assert.equal(item.ok, true, JSON.stringify(item));
  assert.equal(item.removed, true);
  assert.deepEqual(
    [item.branch.outcome, item.branch.proof, item.branch.integratedInto, item.branch.branchOid],
    ['deleted-after-proof', 'integrated-into', 'main', fixture.tip],
  );
  assert.equal(git(fixture.root, 'branch', '--list', fixture.worktree.branch), '');
  assert.equal(existsSync(fixture.worktree.worktreePath), false);
  assert.equal(existsSync(recordFile(fixture.root)), false);
  assert.equal(existsSync(ledgerFile(fixture)), false);
  assert.equal(git(fixture.root, 'rev-parse', 'main'), fixture.tip, 'the merge is intact');
});

// Invariant (#914, branch deletion): the delivery branch is deleted only while the base still holds
// the commit its ancestry was proven against, verified in the deletion's own ref transaction. A base
// reset or rewritten after the proof, before the delete, keeps the branch.
test('integratedInto: a base rewritten between the proof and the deletion keeps the branch', async (t) => {
  const fixture = await committedDelivery(t);
  git(fixture.root, 'update-ref', 'refs/heads/main', fixture.tip, fixture.worktree.head);
  const [item] = expectOk(
    await removeIntegrated(
      fixture,
      'main',
      {},
      {
        onPhase: (name) => {
          if (name === 'beforeBranchDelete') {
            git(fixture.root, 'update-ref', 'refs/heads/main', fixture.worktree.head, fixture.tip);
          }
        },
      },
    ),
  ).items;
  assert.equal(item.ok, false, JSON.stringify(item));
  assert.equal(item.code, 'BRANCH_RETAINED');
  assert.equal(item.branch.reason, 'ref-moved');
  assert.equal(
    git(fixture.root, 'rev-parse', `refs/heads/${fixture.worktree.branch}`),
    fixture.tip,
    'the branch is kept at its tip',
  );
  assert.equal(git(fixture.root, 'rev-parse', 'main'), fixture.worktree.head);
});

// Invariant (#914, branch deletion): a base that took the delivery through a merge commit (first
// parent the moved base, second parent the delivery tip) proves the tip an ancestor as well.
test('integratedInto: a merge commit into the base deletes the delivery branch', async (t) => {
  const fixture = await committedDelivery(t);
  const moved = commitTree(fixture.root, fixture.worktree.head, [fixture.worktree.head], 'other');
  const merge = commitTree(fixture.root, fixture.tip, [moved, fixture.tip], 'merge');
  git(fixture.root, 'update-ref', 'refs/heads/main', merge, fixture.worktree.head);
  const [item] = expectOk(await removeIntegrated(fixture, 'main')).items;
  assert.equal(item.ok, true, JSON.stringify(item));
  assert.equal(item.branch.outcome, 'deleted-after-proof');
  assert.equal(git(fixture.root, 'branch', '--list', fixture.worktree.branch), '');
  assert.equal(git(fixture.root, 'rev-parse', 'main'), merge);
});

// Invariant (#914, integratedInto input): a malformed value, a combination with `integrationRoot`
// or `publishedPlans`, more than one record, the record's own branch and a record that is not
// `partial-diff` are INVALID_INPUT for the whole call, before any write.
test('integratedInto: invalid input refuses the whole call and changes nothing', async (t) => {
  const fixture = await committedDelivery(t);
  git(fixture.root, 'update-ref', 'refs/heads/main', fixture.tip, fixture.worktree.head);
  const record = readFileSync(recordFile(fixture.root), 'utf8');
  // `a.lock/b` passes the helper's own pattern; only `git check-ref-format --branch` refuses it.
  for (const value of [null, 42, '', 'bad..name', '-x', 'a b', 'a.lock/b']) {
    expectError(await removeIntegrated(fixture, value), 'INVALID_INPUT');
  }
  expectError(await removeIntegrated(fixture, fixture.worktree.branch), 'INVALID_INPUT');
  expectError(
    await removeIntegrated(fixture, 'main', { recordIds: [fixture.record.recordId, 'record-2'] }),
    'INVALID_INPUT',
  );
  expectError(
    await removeIntegrated(fixture, 'main', { integrationRoot: fixture.root }),
    'INVALID_INPUT',
  );
  expectError(
    await removeIntegrated(fixture, 'main', {
      publishedPlans: [{ path: 'docs/plan/x.md', blobOid: 'a', commitOid: 'b', baseOid: 'c' }],
    }),
    'INVALID_INPUT',
  );
  assert.equal(readFileSync(recordFile(fixture.root), 'utf8'), record);
  assert.ok(existsSync(fixture.worktree.worktreePath));
  assert.ok(existsSync(ledgerFile(fixture)));
  assert.equal(
    git(fixture.root, 'rev-parse', `refs/heads/${fixture.worktree.branch}`),
    fixture.tip,
  );

  const root = repository(t);
  const plain = await initialized(root);
  const before = readFileSync(recordFile(root), 'utf8');
  const refused = expectError(
    await call('worktree remove', {
      cwd: root,
      executionRoot: root,
      sessionId: SESSION,
      recordIds: ['record-1'],
      integratedInto: 'main',
    }),
    'INVALID_INPUT',
  );
  assert.match(refused.message, /partial-diff/);
  assert.equal(readFileSync(recordFile(root), 'utf8'), before);
  assert.ok(existsSync(plain.worktree.worktreePath));
});

// Invariant (#914, branch deletion): a semantic refusal keeps the branch and reports the removed
// item as BRANCH_RETAINED with its reason: another branch than the ledger's `base.branch` (even one
// holding the tip), a tip the base does not contain, a missing ledger, and a name that resolves
// only as a tag, never as `refs/heads/<name>`.
test('integratedInto: an unproven integration keeps the branch as BRANCH_RETAINED', async (t) => {
  const cases = [
    {
      label: 'other branch',
      setup: (fixture) => git(fixture.root, 'branch', 'other', fixture.tip),
      into: 'other',
      reason: 'base-mismatch',
    },
    { label: 'not an ancestor', setup: () => {}, into: 'main', reason: 'not-ancestor' },
    {
      label: 'no ledger',
      options: { ledger: false },
      setup: (fixture) =>
        git(fixture.root, 'update-ref', 'refs/heads/main', fixture.tip, fixture.worktree.head),
      into: 'main',
      reason: 'ledger',
    },
    {
      label: 'tag only',
      options: { base: 'release' },
      setup: (fixture) => git(fixture.root, 'tag', 'release', fixture.tip),
      into: 'release',
      reason: 'target-missing',
    },
  ];
  for (const { label, options = {}, setup, into, reason } of cases) {
    const fixture = await committedDelivery(t, options);
    setup(fixture);
    const [item] = expectOk(await removeIntegrated(fixture, into)).items;
    assert.equal(item.ok, false, label);
    assert.equal(item.code, 'BRANCH_RETAINED', `${label}: ${JSON.stringify(item)}`);
    assert.equal(item.branch.outcome, 'retained', label);
    assert.equal(item.branch.reason, reason, label);
    assert.equal(item.branch.integratedInto, into, label);
    assert.equal(
      git(fixture.root, 'rev-parse', `refs/heads/${fixture.worktree.branch}`),
      fixture.tip,
      `${label}: the branch is kept at its tip`,
    );
    if (reason === 'not-ancestor') assert.equal(item.branch.unproven.length, 2, label);
    if (reason === 'ledger') assert.equal(item.branch.ledger, 'missing', label);
  }
});
