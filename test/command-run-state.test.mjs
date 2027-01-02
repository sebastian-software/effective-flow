// Unit tests of the runtime-state helper's `command-run` operations: the owned-run records of a
// deferred gate below `.effective-flow/command-runs/`, their ownership by token and session, the
// size and log caps, the staleness flag that decides nothing, the orphan proof, the cleanup-only
// `prune`, the overlap merge, the leg bound, the tree snapshots, the eligibility lookup with its
// test-only overlay, the deferral trust rule and the qualification-table build guard.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { markdownHeadingAnchors } from '../build-lib.mjs';
import { OPERATION_KEYS, executeOperation } from '../src/scripts/effective-flow-state-core.mjs';
import {
  ACCEPTANCE_RUN_REASON,
  ELIGIBILITY_REASONS,
  LOG_HEAD_BYTES,
  MAX_LOG_BYTES,
  MAX_RECORD_BYTES,
  RECORD_KEYS,
  STALE_AFTER_MS,
  commandRunEligibility,
  deferralTrust,
  evaluateTreeBinding,
  gateOutcome,
  isOrderedSubsequence,
  mergeDeferredEntries,
  validateLongCheckHostQualification,
} from '../src/scripts/effective-flow-state-command-run-core.mjs';
import { main } from '../src/scripts/effective-flow-state.mjs';
import * as packageRun from './support/concept-run-fixtures.mjs';
import { trustedAuthor } from '../src/scripts/issue-intake-core.mjs';
import {
  expectError,
  expectOk,
  expectOutcome,
  fakeGit,
  fakeRoot,
} from './support/state-helper-fixtures.mjs';

const NOW = Date.parse('2026-11-29T10:00:00.000Z');
const SESSION = '20261129100000';
const OTHER_SESSION = '20261129090000';
const CI_ORDER = ['pnpm agent:check', 'pnpm test', 'node build.mjs', 'pnpm test:distribution'];
const SHIPPED_TABLE = JSON.parse(
  readFileSync(
    new URL('../src/scripts/long-check-host-qualification.json', import.meta.url),
    'utf8',
  ),
);
const CORE_SOURCE = readFileSync(
  new URL('../src/scripts/effective-flow-state-command-run-core.mjs', import.meta.url),
  'utf8',
);
const STATE_CORE_SOURCE = readFileSync(
  new URL('../src/scripts/effective-flow-state-core.mjs', import.meta.url),
  'utf8',
);
const BUILD_SOURCE = readFileSync(new URL('../build.mjs', import.meta.url), 'utf8');

// A tree snapshot whose status digest is `n` repeated: two different `n` are two different trees.
function snap(n = 1) {
  return { head: 'a'.repeat(40), indexTree: 'b'.repeat(40), statusDigest: String(n).repeat(64) };
}

function sha(n) {
  return n.toString(16).padStart(40, '0');
}

function runsDir(root) {
  return join(root, '.effective-flow', 'command-runs');
}

function recordPath(root, runId) {
  return join(runsDir(root), `${runId}.json`);
}

function logPath(root, runId) {
  return join(runsDir(root), 'logs', `${runId}.log`);
}

function wisdomPath(root, sessionId) {
  return join(root, '.effective-flow', `.wisdom-accumulation-${sessionId}.tmp.md`);
}

function readRecord(root, runId) {
  return JSON.parse(readFileSync(recordPath(root, runId), 'utf8'));
}

function deps(root, { now = NOW, ...extra } = {}) {
  return { runner: fakeGit(root).runner, env: {}, now: () => now, ...extra };
}

function call(operation, root, input, extra) {
  return executeOperation(`command-run ${operation}`, { cwd: root, ...input }, deps(root, extra));
}

function entry(root, commands = CI_ORDER, kind = 'combined-gate', source = 'AGENTS.md') {
  return { commands, cwd: root, kind, source };
}

function resume(overrides = {}) {
  return {
    dispatch: 3,
    before: sha(1),
    returnedCommits: [sha(2)],
    scopeRecordRef: 'runs/iterate-0123456789abcdef/iterate-scope.json',
    mergeHead: null,
    head: sha(2),
    round: 1,
    requestingStep: 'iterate-phase-4',
    legBound: 2,
    ...overrides,
  };
}

async function register(root, input = {}, extra = {}) {
  return expectOk(
    await call(
      'register',
      root,
      {
        sessionId: SESSION,
        workflow: 'build',
        round: null,
        executionRoot: root,
        entries: [entry(root)],
        deferral: snap(1),
        ...input,
      },
      extra,
    ),
  );
}

function own(run, sessionId = SESSION) {
  return { sessionId, runId: run.runId, token: run.token };
}

async function attach(root, run, start = snap(1), extra) {
  return call('attach', root, { ...own(run), hostTaskId: 'task-1', start }, extra);
}

async function complete(root, run, input = {}, extra) {
  return call(
    'complete',
    root,
    { ...own(run), termination: 'exited', exitCode: 0, completion: snap(1), ...input },
    extra,
  );
}

async function completedRun(root, input = {}) {
  const run = await register(root, input);
  expectOk(await attach(root, run));
  expectOk(await complete(root, run));
  return run;
}

// ---------------------------------------------------------------------------------------------
// Closed input

// Invariant: every command-run operation takes exactly its closed key set, and eligibility takes no
// table, path or overlay key at all.
test('the command-run operations have closed key sets', () => {
  assert.deepEqual(
    Object.fromEntries(
      ['eligibility', 'register', 'attach', 'complete', 'release', 'show', 'list', 'prune'].map(
        (name) => [name, [...OPERATION_KEYS[`command-run ${name}`]]],
      ),
    ),
    {
      eligibility: [
        'host',
        'harnessFamily',
        'installKind',
        'delegationState',
        'callerGrant',
        'sessionMode',
        'forPr',
        'prAuthorTrusted',
        'headRepoIsBase',
        'acceptanceRun',
        'autopilotRun',
      ],
      register: [
        'cwd',
        'sessionId',
        'workflow',
        'round',
        'executionRoot',
        'entries',
        'deferral',
        'resume',
        'previous',
      ],
      attach: ['cwd', 'sessionId', 'runId', 'token', 'hostTaskId', 'start'],
      complete: [
        'cwd',
        'sessionId',
        'runId',
        'token',
        'termination',
        'exitCode',
        'completion',
        'current',
      ],
      release: ['cwd', 'sessionId', 'runId', 'token'],
      show: ['cwd', 'sessionId', 'runId', 'token', 'expectedState'],
      list: ['cwd', 'sessionId'],
      prune: ['cwd', 'items'],
    },
  );
});

// ---------------------------------------------------------------------------------------------
// Register, ownership and caps

// Invariant: `register` writes exactly the record schema, returns the token once, and `list` never
// returns it; the record's log path is fixed below `command-runs/logs/`.
test('register creates one record with its token and list never returns the token', async (t) => {
  const root = fakeRoot(t);
  const run = await register(root, { round: 2 });
  assert.match(run.runId, /^build-[0-9a-f]{16}$/);
  assert.match(run.token, /^[0-9a-f]{32}$/);
  assert.equal(run.logPath, logPath(root, run.runId), 'register returns the absolute log path');
  assert.equal(
    readRecord(root, run.runId).logPath,
    `.effective-flow/command-runs/logs/${run.runId}.log`,
  );
  assert.deepEqual(run.commands, CI_ORDER);
  const record = readRecord(root, run.runId);
  assert.deepEqual(Object.keys(record), [...RECORD_KEYS]);
  assert.equal(record.state, 'active');
  assert.equal(record.cwd, root);
  assert.equal(record.round, 2);
  assert.deepEqual(record.snapshots, { deferral: snap(1), start: null, completion: null });
  assert.ok(existsSync(join(runsDir(root), 'logs')), 'register creates the logs directory');
  const listed = expectOk(await call('list', root, {}));
  assert.equal(listed.records.length, 1);
  assert.ok(!JSON.stringify(listed).includes(run.token), 'list never returns a token');
});

// Invariant: `register` is no-clobber: a record name that already exists is COMMAND_RUN_EXISTS and
// the existing record keeps its content and token.
test('register never overwrites an existing record', async (t) => {
  const root = fakeRoot(t);
  const suffix = () => '0123456789abcdef';
  const first = await register(root, {}, { randomRunSuffix: suffix });
  const before = readFileSync(recordPath(root, first.runId), 'utf8');
  const outcome = expectOutcome(
    await call(
      'register',
      root,
      {
        sessionId: OTHER_SESSION,
        workflow: 'build',
        round: null,
        executionRoot: root,
        entries: [entry(root)],
        deferral: snap(2),
      },
      { randomRunSuffix: suffix },
    ),
    'COMMAND_RUN_EXISTS',
  );
  assert.equal(outcome.runId, first.runId);
  assert.equal(readFileSync(recordPath(root, first.runId), 'utf8'), before);
});

// Invariant: `attach`, `complete` and `release` act only with the record's own token and session;
// any mismatch is NOT_OWNER and leaves the record byte-identical.
test('a token or session mismatch is NOT_OWNER and changes nothing', async (t) => {
  const root = fakeRoot(t);
  const run = await register(root);
  const before = readFileSync(recordPath(root, run.runId), 'utf8');
  const wrongToken = { ...run, token: 'f'.repeat(32) };
  for (const envelope of [
    await attach(root, wrongToken),
    await complete(root, wrongToken),
    await call('release', root, own(wrongToken)),
  ]) {
    assert.equal(expectOutcome(envelope, 'NOT_OWNER').reason, 'token-mismatch');
  }
  const otherSession = await call('release', root, own(run, OTHER_SESSION));
  assert.equal(expectOutcome(otherSession, 'NOT_OWNER').reason, 'session-mismatch');
  assert.equal(readFileSync(recordPath(root, run.runId), 'utf8'), before);
});

// Invariant: a record never exceeds MAX_RECORD_BYTES: an input that would serialize larger is
// refused before anything is written, and an oversized file on disk is reported invalid, never read
// as a record.
test('the record size cap refuses an oversized record and an oversized file', async (t) => {
  const root = fakeRoot(t);
  // Every `"` serializes as two bytes, so 16 commands of 512 quotes exceed the cap.
  const heavy = Array.from({ length: 16 }, (_, i) => `${i}${'"'.repeat(510)}`);
  expectError(
    await call('register', root, {
      sessionId: SESSION,
      workflow: 'build',
      round: null,
      executionRoot: root,
      entries: [entry(root, heavy)],
      deferral: snap(1),
    }),
    'INVALID_INPUT',
  );
  assert.ok(!existsSync(runsDir(root)) || readdirSync(runsDir(root)).every((n) => n === 'logs'));
  const run = await register(root);
  writeFileSync(recordPath(root, run.runId), 'x'.repeat(MAX_RECORD_BYTES + 1));
  assert.equal(expectOutcome(await attach(root, run), 'COMMAND_RUN_INVALID').reason, 'oversized');
});

// ---------------------------------------------------------------------------------------------
// Lifecycle

// Invariant: `complete` is idempotent for the same result and refuses a different one; a run must
// be attached before it can complete.
test('complete is idempotent and needs an attached run', async (t) => {
  const root = fakeRoot(t);
  const run = await register(root);
  assert.equal(expectOutcome(await complete(root, run), 'COMMAND_RUN_STATE').expected, 'attached');
  const attached = expectOk(await attach(root, run));
  assert.equal(attached.startMatchesDeferral, true);
  assert.equal(expectOk(await attach(root, run)).replayed, true, 'the same attach replays');
  const first = expectOk(await complete(root, run, { exitCode: 1 }));
  assert.equal(first.state, 'completed');
  assert.equal(first.gate, 'failed');
  const stored = readFileSync(recordPath(root, run.runId), 'utf8');
  const again = expectOk(await complete(root, run, { exitCode: 1 }, { now: NOW + 1000 }));
  assert.equal(again.replayed, true);
  assert.equal(again.completedAt, first.completedAt);
  assert.equal(readFileSync(recordPath(root, run.runId), 'utf8'), stored);
  expectOutcome(await complete(root, run, { exitCode: 0 }), 'COMMAND_RUN_STATE');
});

// Invariant: `release` ends only an active run, is idempotent, and a released run can no longer
// complete; an absent record releases to `missing`.
test('release ends an active run once and blocks a later completion', async (t) => {
  const root = fakeRoot(t);
  const run = await register(root);
  expectOk(await attach(root, run));
  const released = expectOk(await call('release', root, own(run)));
  assert.deepEqual(released, { runId: run.runId, released: true, hostTaskId: 'task-1' });
  assert.equal(readRecord(root, run.runId).state, 'released');
  assert.deepEqual(expectOk(await call('release', root, own(run))), {
    runId: run.runId,
    released: false,
    reason: 'already-released',
  });
  expectOutcome(await complete(root, run), 'COMMAND_RUN_STATE');
  const missing = expectOk(
    await call('release', root, { ...own(run), runId: 'build-ffffffffffffffff' }),
  );
  assert.equal(missing.reason, 'missing');
});

// Invariant: an active record older than STALE_AFTER_MS is only flagged `possiblyStale`; nothing
// changes state by age, and a completed record is never stale.
test('staleness is a flag on active records and decides nothing', async (t) => {
  const root = fakeRoot(t);
  const active = await register(root);
  const done = await completedRun(root);
  const later = NOW + STALE_AFTER_MS + 1000;
  const listed = expectOk(await call('list', root, {}, { now: later }));
  const byId = Object.fromEntries(listed.records.map((record) => [record.runId, record]));
  assert.equal(byId[active.runId].possiblyStale, true);
  assert.equal(byId[active.runId].state, 'active');
  assert.equal(byId[done.runId].possiblyStale, false);
  assert.equal(readRecord(root, active.runId).state, 'active');
  const pruned = expectOk(await call('prune', root, { items: [{ runId: active.runId }] }));
  assert.deepEqual(pruned.items, [{ runId: active.runId, result: 'active' }]);
});

// Invariant: `list` with a sessionId reports only that session's records, so the next turn finds
// its own active runs to offer release.
test('list filters by session for the next-turn release offer', async (t) => {
  const root = fakeRoot(t);
  const mine = await register(root);
  await register(root, { sessionId: OTHER_SESSION });
  const listed = expectOk(await call('list', root, { sessionId: SESSION }));
  assert.deepEqual(
    listed.records.map((record) => record.runId),
    [mine.runId],
  );
});

// ---------------------------------------------------------------------------------------------
// Orphan proof and prune

// Invariant: a record becomes `orphaned` only with the full proof – active, host task reported not
// running or unknown, and the owning session's wisdom file absent – and only `prune` sets it.
test('orphaned requires the full proof', async (t) => {
  const root = fakeRoot(t);
  const run = await register(root);
  expectOk(await attach(root, run));
  const prune = async (hostTask) =>
    expectOk(
      await call('prune', root, {
        items: [{ runId: run.runId, ...(hostTask ? { hostTask } : {}) }],
      }),
    ).items[0].result;
  assert.equal(await prune(undefined), 'active');
  assert.equal(await prune('running'), 'active');
  mkdirSync(join(root, '.effective-flow'), { recursive: true });
  writeFileSync(wisdomPath(root, SESSION), '# wisdom\n');
  assert.equal(await prune('not-running'), 'possibly-suspended');
  assert.equal(readRecord(root, run.runId).state, 'active');
  // A wisdom file of another session proves nothing about this run.
  writeFileSync(wisdomPath(root, OTHER_SESSION), '# wisdom\n');
  writeFileSync(wisdomPath(root, SESSION), '');
  assert.equal(await prune('unknown'), 'possibly-suspended');
  const { unlinkSync } = await import('node:fs');
  unlinkSync(wisdomPath(root, SESSION));
  assert.equal(await prune('unknown'), 'orphaned');
  assert.equal(readRecord(root, run.runId).state, 'orphaned');
});

// Invariant: `prune` removes only completed, released and orphaned records, each with its log; an
// active run, an invalid record and a missing one are reported and kept.
test('prune removes only completed, released and orphaned records with their logs', async (t) => {
  const root = fakeRoot(t);
  const done = await completedRun(root);
  const released = await register(root);
  expectOk(await call('release', root, own(released)));
  const active = await register(root);
  const orphan = await register(root);
  expectOk(
    await call('prune', root, { items: [{ runId: orphan.runId, hostTask: 'not-running' }] }),
  );
  const invalid = await register(root);
  writeFileSync(recordPath(root, invalid.runId), '{}\n');
  for (const run of [done, released, active, orphan, invalid]) {
    writeFileSync(logPath(root, run.runId), 'log\n');
  }
  const result = expectOk(
    await call('prune', root, {
      items: [done, released, active, orphan, invalid, { runId: 'build-eeeeeeeeeeeeeeee' }].map(
        (run) => ({ runId: run.runId }),
      ),
    }),
  );
  assert.deepEqual(
    result.items.map((item) => item.result),
    ['removed', 'removed', 'active', 'removed', 'invalid', 'missing'],
  );
  for (const run of [done, released, orphan]) {
    assert.ok(!existsSync(recordPath(root, run.runId)));
    assert.ok(!existsSync(logPath(root, run.runId)));
  }
  for (const run of [active, invalid]) {
    assert.ok(existsSync(recordPath(root, run.runId)));
    assert.ok(existsSync(logPath(root, run.runId)));
  }
});

// ---------------------------------------------------------------------------------------------
// Log cap

// Invariant: a gate log never stays above MAX_LOG_BYTES after `complete`: it keeps its head and
// tail around one truncation line, a short log is untouched, and `list` reports log sizes.
test('complete caps the gate log, keeping head and tail', async (t) => {
  const root = fakeRoot(t);
  const run = await register(root);
  expectOk(await attach(root, run));
  const head = Buffer.alloc(LOG_HEAD_BYTES, 'H');
  const middle = Buffer.alloc(2 * MAX_LOG_BYTES, 'M');
  const tail = Buffer.from('final summary: 3 failed\n');
  writeFileSync(logPath(root, run.runId), Buffer.concat([head, middle, tail]));
  const result = expectOk(await complete(root, run, { exitCode: 1 }));
  assert.equal(result.log.truncated, true);
  const capped = readFileSync(logPath(root, run.runId));
  assert.ok(capped.length <= MAX_LOG_BYTES, `${capped.length}`);
  assert.equal(result.log.bytes, capped.length);
  assert.ok(capped.subarray(0, LOG_HEAD_BYTES).equals(head), 'the head is kept');
  assert.ok(capped.subarray(capped.length - tail.length).equals(tail), 'the tail is kept');
  assert.match(capped.toString('latin1'), /\[\.\.\. \d+ bytes truncated \.\.\.\]/);

  const small = await register(root);
  expectOk(await attach(root, small));
  writeFileSync(logPath(root, small.runId), 'ok\n');
  assert.equal(expectOk(await complete(root, small)).log.truncated, false);
  assert.equal(readFileSync(logPath(root, small.runId), 'utf8'), 'ok\n');
  const listed = expectOk(await call('list', root, {}));
  const sizes = Object.fromEntries(listed.records.map((record) => [record.runId, record.logBytes]));
  assert.equal(sizes[run.runId], capped.length);
  assert.equal(sizes[small.runId], 3);
  assert.equal(listed.logBytesTotal, capped.length + 3);
});

// ---------------------------------------------------------------------------------------------
// Overlap merge

// Invariant: overlapping deferred entries of one tree binding run once: an entry contained in
// another as an ordered subsequence joins it and maps to it; disjoint or reordered entries, or
// entries of different roots, stay apart.
test('overlapping entries merge into one run of the superset', async (t) => {
  assert.equal(isOrderedSubsequence(['pnpm test'], CI_ORDER), true);
  assert.equal(isOrderedSubsequence(['pnpm agent:check', 'node build.mjs'], CI_ORDER), true);
  assert.equal(isOrderedSubsequence(['node build.mjs', 'pnpm test'], CI_ORDER), false);
  const groups = mergeDeferredEntries([
    { commands: ['pnpm test'], cwd: '/r', kind: 'suite-command', source: 'test/README.md' },
    { commands: CI_ORDER, cwd: '/r', kind: 'combined-gate', source: 'AGENTS.md' },
    { commands: ['pnpm test'], cwd: '/other', kind: 'suite-command', source: 'AGENTS.md' },
    { commands: ['make check'], cwd: '/r', kind: 'test-command', source: 'data.testCommands' },
  ]);
  assert.deepEqual(groups, [
    {
      commands: CI_ORDER,
      cwd: '/r',
      entries: [0, 1],
      contributors: [
        { kind: 'suite-command', source: 'test/README.md' },
        { kind: 'combined-gate', source: 'AGENTS.md' },
      ],
    },
    {
      commands: ['pnpm test'],
      cwd: '/other',
      entries: [2],
      contributors: [{ kind: 'suite-command', source: 'AGENTS.md' }],
    },
    {
      commands: ['make check'],
      cwd: '/r',
      entries: [3],
      contributors: [{ kind: 'test-command', source: 'data.testCommands' }],
    },
  ]);

  const root = fakeRoot(t);
  const run = await register(root, {
    entries: [entry(root, ['pnpm test'], 'suite-command', 'test/README.md'), entry(root)],
  });
  assert.deepEqual(run.commands, CI_ORDER);
  assert.deepEqual(run.entries, [0, 1]);
  const refused = expectOutcome(
    await call('register', root, {
      sessionId: SESSION,
      workflow: 'build',
      round: null,
      executionRoot: root,
      entries: [entry(root), entry(root, ['make check'], 'test-command', 'data.testCommands')],
      deferral: snap(1),
    }),
    'ENTRIES_NOT_MERGEABLE',
  );
  assert.deepEqual(refused.groups, [[0], [1]]);
  // An entry whose cwd is not the execution root is never run.
  expectError(
    await call('register', root, {
      sessionId: SESSION,
      workflow: 'build',
      round: null,
      executionRoot: root,
      entries: [entry('/elsewhere')],
      deferral: snap(1),
    }),
    'INVALID_INPUT',
  );
});

// ---------------------------------------------------------------------------------------------
// Leg bound

// Invariant: one dispatch's legs are counted in the record, and a leg beyond the first leg's
// `legBound` is LEG_BOUND_REACHED with nothing written; a follow-up leg needs a completed previous
// leg of the same session, workflow and dispatch.
test('the leg bound refuses a leg beyond it', async (t) => {
  const root = fakeRoot(t);
  const input = { workflow: 'iterate', round: 1 };
  const first = await register(root, { ...input, resume: resume() });
  assert.equal(first.legsUsed, 1);
  assert.equal(first.legBound, 2);
  const early = expectOutcome(
    await call('register', root, {
      sessionId: SESSION,
      ...input,
      executionRoot: root,
      entries: [entry(root)],
      deferral: snap(1),
      resume: resume(),
      previous: { runId: first.runId, token: first.token },
    }),
    'COMMAND_RUN_STATE',
  );
  assert.equal(early.expected, 'completed');
  expectOk(await attach(root, first));
  expectOk(await complete(root, first, { exitCode: 1 }));
  const second = await register(root, {
    ...input,
    resume: resume({ returnedCommits: [sha(2), sha(3)], head: sha(3) }),
    previous: { runId: first.runId, token: first.token },
  });
  assert.equal(second.legsUsed, 2);
  assert.equal(readRecord(root, second.runId).resume.legsUsed, 2);
  expectOk(await attach(root, second));
  expectOk(await complete(root, second, { exitCode: 1 }));
  const before = readdirSync(runsDir(root)).sort();
  const reached = expectOutcome(
    await call('register', root, {
      sessionId: SESSION,
      ...input,
      executionRoot: root,
      entries: [entry(root)],
      deferral: snap(1),
      resume: resume(),
      previous: { runId: second.runId, token: second.token },
    }),
    'LEG_BOUND_REACHED',
  );
  assert.deepEqual(reached, {
    code: 'LEG_BOUND_REACHED',
    runId: second.runId,
    legsUsed: 2,
    legBound: 2,
  });
  assert.deepEqual(readdirSync(runsDir(root)).sort(), before, 'nothing was written');
  // The bound is the first leg's: a later leg cannot raise it.
  expectError(
    await call('register', root, {
      sessionId: SESSION,
      ...input,
      executionRoot: root,
      entries: [entry(root)],
      deferral: snap(1),
      resume: resume({ legBound: 5 }),
      previous: { runId: second.runId, token: second.token },
    }),
    'INVALID_INPUT',
  );
});

// ---------------------------------------------------------------------------------------------
// Tree snapshots

// Invariant: a tree change between deferral and start or between completion and acceptance makes
// the result unacceptable (the gate counts as not run); a change during the run is the gate's own
// output, accepted and reported as generated.
test('tree snapshots decide whether a result is acceptable', async (t) => {
  assert.deepEqual(
    evaluateTreeBinding({ deferral: snap(1), start: snap(2), completion: snap(2) }),
    {
      acceptable: false,
      reason: 'changed-before-start',
      generated: false,
    },
  );
  assert.deepEqual(
    evaluateTreeBinding({
      deferral: snap(1),
      start: snap(1),
      completion: snap(1),
      current: snap(3),
    }),
    { acceptable: false, reason: 'changed-after-completion', generated: false },
  );
  assert.deepEqual(
    evaluateTreeBinding({
      deferral: snap(1),
      start: snap(1),
      completion: snap(2),
      current: snap(2),
    }),
    { acceptable: true, reason: null, generated: true },
  );
  assert.equal(
    gateOutcome({ termination: 'timeout', exitCode: null, treeBinding: { acceptable: true } }),
    'not-run',
  );

  const root = fakeRoot(t);
  const moved = await register(root);
  assert.equal(expectOk(await attach(root, moved, snap(2))).startMatchesDeferral, false);
  const mismatch = expectOk(await complete(root, moved, { completion: snap(2) }));
  assert.equal(mismatch.treeBinding.reason, 'changed-before-start');
  assert.equal(mismatch.gate, 'not-run');

  const generated = await register(root);
  expectOk(await attach(root, generated));
  const result = expectOk(await complete(root, generated, { completion: snap(4) }));
  assert.deepEqual(result.treeBinding, { acceptable: true, reason: null, generated: true });
  assert.equal(result.gate, 'passed');
  const late = expectOk(await complete(root, generated, { completion: snap(4), current: snap(5) }));
  assert.equal(late.replayed, true);
  assert.equal(late.treeBinding.reason, 'changed-after-completion');
  assert.equal(late.gate, 'not-run');
});

// ---------------------------------------------------------------------------------------------
// Trust rule

// Invariant: the deferral line is sent for a PR only when the author passes the shipped
// `trustedAuthor` rule and the head repository is the base repository.
test('a failing trustedAuthor or a fork head yields no deferral', () => {
  const runner = 'gate-runner';
  const trusted = trustedAuthor({ login: 'maintainer', write: true }, runner);
  const untrusted = trustedAuthor({ login: 'drive-by', write: false }, runner);
  assert.deepEqual(deferralTrust({ prAuthorTrusted: untrusted, headRepoIsBase: true }), {
    deferral: 'refused',
    reason: 'untrusted-author',
  });
  assert.deepEqual(deferralTrust({ prAuthorTrusted: trusted, headRepoIsBase: false }), {
    deferral: 'refused',
    reason: 'fork-head',
  });
  assert.equal(deferralTrust({ prAuthorTrusted: 'yes', headRepoIsBase: true }).deferral, 'refused');
  assert.equal(deferralTrust().deferral, 'refused');
  assert.deepEqual(deferralTrust({ prAuthorTrusted: trusted, headRepoIsBase: true }), {
    deferral: 'allowed',
    reason: null,
  });
});

// ---------------------------------------------------------------------------------------------
// Eligibility

const TOP_LEVEL = Object.freeze({
  delegationState: 'top-level',
  callerGrant: false,
  sessionMode: 'interactive',
  forPr: false,
});

function rowFacts(row) {
  return { host: row.host, harnessFamily: row.harnessFamily, installKind: row.installKind };
}

// A test overlay of the shipped table with every row set to `outcome`; only a `qualified` row
// carries an acceptance entry.
function overlayWithOutcome(outcome) {
  return {
    schemaVersion: 1,
    records: SHIPPED_TABLE.records.map((row) => ({
      ...row,
      outcome,
      acceptance:
        outcome === 'qualified'
          ? {
              doc: 'docs/developer-guide/t3-acceptance-runs.md',
              anchor: 'x',
              releasedVersion: '1.0.0',
            }
          : null,
    })),
  };
}

function qualifiedOverlay() {
  return overlayWithOutcome('qualified');
}

function eligibility(input) {
  return executeOperation('command-run eligibility', input, { runner: () => {} });
}

// Invariant: exactly the three portable rows ship, all qualified; the original acceptance evidence
// is retained, and the other two cite a maintainer decision rather than a recorded run.
test('all shipped rows are qualified with their respective evidence and CLI eligibility', async () => {
  const keys = SHIPPED_TABLE.records.map(
    (row) => `${row.host}/${row.harnessFamily}/${row.installKind}`,
  );
  assert.deepEqual(keys.toSorted(), [
    'claude-code/claude/portable',
    't3-code/claude/portable',
    't3-code/codex/portable',
  ]);
  validateLongCheckHostQualification(SHIPPED_TABLE);
  for (const row of SHIPPED_TABLE.records) {
    assert.equal(row.outcome, 'qualified');
    assert.equal(row.authority, 'same-sandbox-profile');
    if (row.host === 't3-code' && row.harnessFamily === 'claude') {
      assert.deepEqual(row.acceptance, {
        doc: 'docs/developer-guide/t3-acceptance-runs.md',
        anchor: 't3-code-claude-driver-portable-install',
        releasedVersion: '1.87.0',
      });
    } else if (row.host === 'claude-code') {
      assert.deepEqual(row.acceptance, {
        doc: 'docs/adr/top-level-gate-runs.md',
        anchor: 'portable-claude-code-row-2026-12-26',
        releasedVersion: '2.1.0',
      });
    } else {
      assert.deepEqual(row.acceptance, {
        doc: 'docs/adr/top-level-gate-runs.md',
        anchor: 'promotion-by-maintainer-decision',
        releasedVersion: '1.89.0',
      });
    }
    const verdict = expectOk(await eligibility({ ...rowFacts(row), ...TOP_LEVEL }));
    assert.equal(verdict.verdict, 'eligible');
    assert.equal(verdict.reason, null);
  }
});

// Invariant: the portable build is the only installation kind, so a lookup for a native one is
// refused as an unknown input instead of reaching any row.
test('eligibility refuses a native installation kind', async () => {
  for (const row of SHIPPED_TABLE.records) {
    const facts = { ...rowFacts(row), ...TOP_LEVEL, installKind: 'native' };
    expectError(await eligibility(facts), 'INVALID_INPUT');
  }
});

// Invariant: the shipped delegated row remains subject to both PR trust facts even with a grant.
test('the shipped delegated Claude row admits only a trusted same-repository head', async () => {
  const row = SHIPPED_TABLE.records.find(
    (item) =>
      item.host === 't3-code' && item.harnessFamily === 'claude' && item.installKind === 'portable',
  );
  assert.ok(row);
  const facts = {
    ...rowFacts(row),
    delegationState: 'delegated-orchestrator',
    callerGrant: true,
    sessionMode: 'interactive',
    forPr: true,
    prAuthorTrusted: true,
    headRepoIsBase: true,
  };
  const verdict = expectOk(await eligibility(facts));
  assert.equal(verdict.verdict, 'eligible');
  assert.equal(verdict.reason, null);
  assert.equal(verdict.row.authority, row.authority);
  for (const change of [{ prAuthorTrusted: false }, { headRepoIsBase: false }]) {
    const rejected = expectOk(await eligibility({ ...facts, ...change }));
    assert.equal(rejected.verdict, 'ineligible');
    assert.equal(rejected.reason, 'untrusted-head');
  }
});

// Invariant: with a qualified row (reachable only through the core's overlay parameter), a
// top-level interactive session is eligible for every row; a delegated orchestrator only with its
// caller's grant; a transport child and every non-interactive or headless session never.
test('eligibility verdicts for every row, delegation state and session mode', async () => {
  const overlay = qualifiedOverlay();
  const decide = (input) => commandRunEligibility(input, { runner: () => {} }, overlay);
  for (const row of SHIPPED_TABLE.records) {
    const facts = rowFacts(row);
    const eligible = await decide({ ...facts, ...TOP_LEVEL });
    assert.equal(eligible.verdict, 'eligible', JSON.stringify(facts));
    assert.deepEqual(eligible.row, { outcome: 'qualified', authority: 'same-sandbox-profile' });
    const delegated = {
      ...facts,
      delegationState: 'delegated-orchestrator',
      sessionMode: 'interactive',
      forPr: false,
    };
    assert.equal((await decide({ ...delegated, callerGrant: false })).reason, 'no-caller-grant');
    assert.equal((await decide({ ...delegated, callerGrant: true })).verdict, 'eligible');
    const child = {
      ...facts,
      delegationState: 'transport-child',
      sessionMode: 'interactive',
      forPr: false,
    };
    assert.equal((await decide({ ...child, callerGrant: false })).reason, 'transport-child');
    assert.equal((await decide({ ...child, callerGrant: true })).verdict, 'ineligible');
    for (const sessionMode of ['non-interactive', 'headless']) {
      for (const [delegationState, callerGrant] of [
        ['top-level', false],
        ['delegated-orchestrator', true],
      ]) {
        const verdict = await decide({
          ...facts,
          delegationState,
          callerGrant,
          sessionMode,
          forPr: false,
        });
        assert.equal(verdict.reason, 'session-mode', `${sessionMode} ${delegationState}`);
      }
    }
  }
  assert.equal(
    (
      await decide({
        host: 'codex-cli',
        harnessFamily: 'codex',
        installKind: 'portable',
        ...TOP_LEVEL,
      })
    ).reason,
    'no-row',
  );
  assert.equal(
    (
      await decide({
        host: 'claude-code',
        harnessFamily: 'codex',
        installKind: 'portable',
        ...TOP_LEVEL,
      })
    ).reason,
    'inconsistent-host-harness',
  );
  assert.equal(
    (
      await decide({
        host: 't3-code',
        harnessFamily: 'claude',
        installKind: 'portable',
        ...TOP_LEVEL,
        callerGrant: true,
      })
    ).reason,
    'inconsistent-caller-grant',
  );
});

// Invariant: the shipped CLI reads no overlay source: the dispatcher calls the eligibility core
// with exactly (input, deps), the core reads no environment variable, and an overlay-like input key
// is refused by the closed key set.
test('the shipped CLI reaches no qualification overlay', async () => {
  assert.match(
    STATE_CORE_SOURCE,
    /'command-run eligibility': async \(input, deps\) =>\s+\(await loadCommandRun\(\)\)\.commandRunEligibility\(input, deps\),/,
  );
  assert.doesNotMatch(CORE_SOURCE, /process\.env|process\.argv/);
  assert.equal((CORE_SOURCE.match(/new URL\(/g) ?? []).length, 1, 'one fixed table path');
  const stdout = [];
  const envelope = await main(['command-run', 'eligibility'], {
    input: {
      host: 't3-code',
      harnessFamily: 'claude',
      installKind: 'portable',
      ...TOP_LEVEL,
      overlay: {},
    },
    stdout: { write: (line) => stdout.push(line) },
    stderr: { write: () => {} },
    setExitCode: () => {},
    runner: () => {},
  });
  assert.equal(envelope.error.code, 'INVALID_INPUT');
});

// Invariant: every new outcome code has a CLI message, so a refusal never crashes the CLI.
test('the CLI renders the command-run outcomes', async (t) => {
  const root = fakeRoot(t);
  const stderr = [];
  const envelope = await main(['command-run', 'release'], {
    input: {
      cwd: root,
      sessionId: SESSION,
      runId: 'build-0123456789abcdef',
      token: 'f'.repeat(32),
    },
    stdout: { write: () => {} },
    stderr: { write: (line) => stderr.push(line) },
    setExitCode: () => {},
    runner: fakeGit(root).runner,
  });
  assert.equal(envelope.ok, true);
  const run = await register(root);
  const notOwner = await main(['command-run', 'attach'], {
    input: {
      cwd: root,
      ...own({ ...run, token: 'f'.repeat(32) }),
      hostTaskId: 't',
      start: snap(1),
    },
    stdout: { write: () => {} },
    stderr: { write: (line) => stderr.push(line) },
    setExitCode: () => {},
    runner: fakeGit(root).runner,
  });
  assert.equal(notOwner.outcome.code, 'NOT_OWNER');
  assert.match(
    stderr.join(''),
    /NOT_OWNER: the command-run record build-[0-9a-f]{16} is not the caller's/,
  );
});

// ---------------------------------------------------------------------------------------------
// Eligibility of a thread of an open concept run

const CONCEPT_FACTS = Object.freeze({
  host: 't3-code',
  harnessFamily: 'claude',
  installKind: 'portable',
  delegationState: 'top-level',
  callerGrant: false,
  sessionMode: 'non-interactive',
  forPr: false,
});

// A real open concept run with one launched package thread and its open autopilot ledger.
async function conceptThread(t) {
  const world = await packageRun.createWorld(t);
  await world.openRun();
  const thread = await world.launched(await world.startThread(1));
  const autopilotRun = { cwd: world.repo, runId: thread.runId };
  return { world, thread, autopilotRun };
}

const askAs = (world, input) =>
  executeOperation('command-run eligibility', { ...CONCEPT_FACTS, ...input }, world.deps());

async function assertRefused(world, input, reason, label) {
  const verdict = expectOk(await askAs(world, input));
  assert.equal(verdict.verdict, 'ineligible', label);
  assert.equal(verdict.reason, reason, label);
}

// Invariant: the run's ledger, not a word of the caller, admits an unattended thread: both T3 Code
// rows, only with the proof of an open concept run.
test('a thread of an open concept run is eligible on both T3 Code rows with reason concept-run', async (t) => {
  const { world, autopilotRun } = await conceptThread(t);
  for (const harnessFamily of ['claude', 'codex']) {
    const verdict = expectOk(await askAs(world, { harnessFamily, autopilotRun }));
    assert.equal(verdict.verdict, 'eligible', harnessFamily);
    assert.equal(verdict.reason, 'concept-run', harnessFamily);
    assert.equal(verdict.row.outcome, 'qualified', harnessFamily);
    // Without the fact the same session is refused as today.
    await assertRefused(world, { harnessFamily }, 'session-mode', `${harnessFamily} no fact`);
  }
});

// Invariant: the stage of a local run needs the same proof, and the run must be led on the stated host.
// Codex has no row, so its suites stay with the worker.
test('a stage of a local run is eligible on Claude Code only, and only for a run of that host', async (t) => {
  const stage = async (host) => {
    const world = await packageRun.createWorld(t, { host });
    await world.openRun();
    const thread = await world.launched(await world.startThread(1));
    return { world, autopilotRun: { cwd: world.repo, runId: thread.runId } };
  };
  const claude = await stage('claude-code');
  const facts = { host: 'claude-code', autopilotRun: claude.autopilotRun };
  const verdict = expectOk(await askAs(claude.world, facts));
  assert.deepEqual([verdict.verdict, verdict.reason], ['eligible', 'concept-run']);
  assert.equal(verdict.row.outcome, 'qualified');
  await assertRefused(claude.world, { ...facts, autopilotRun: undefined }, 'session-mode');
  await assertRefused(claude.world, { ...facts, host: 't3-code' }, 'session-mode');
  await claude.world.ok(claude.world.observe('close'));
  await assertRefused(claude.world, facts, 'session-mode', 'closed run');
  const codex = await stage('codex');
  const native = { harnessFamily: 'codex', autopilotRun: codex.autopilotRun };
  for (const host of ['codex', 'claude-code', 't3-code']) {
    const refused = await askAs(codex.world, { ...native, host });
    assert.notEqual(refused.data?.verdict, 'eligible', JSON.stringify(refused));
  }
});

// The observer of a local run is an attended session: its own gates need no proof.
test('the observer of a local run is eligible for its own gate', async (t) => {
  const world = await packageRun.createWorld(t, { host: 'claude-code' });
  await world.openRun();
  const verdict = expectOk(await askAs(world, { host: 'claude-code', sessionMode: 'interactive' }));
  assert.deepEqual([verdict.verdict, verdict.reason], ['eligible', null]);
});

// Invariant: every failed proof leaves the session refused for its mode.
test('a run that proves no open concept run keeps the session-mode refusal', async (t) => {
  await t.test('an ordinary autopilot run', async (t) => {
    const { world } = await conceptThread(t);
    const { runId } = await world.ok(
      world.autopilot('run-init', {
        cwd: world.repo,
        source: { kind: 'issue', issue: 42, repository: packageRun.REPOSITORY },
        visibility: 'private',
        language: 'en',
      }),
    );
    await assertRefused(world, { autopilotRun: { cwd: world.repo, runId } }, 'session-mode');
  });
  await t.test('a missing or malformed run id', async (t) => {
    const { world } = await conceptThread(t);
    for (const runId of ['ap-20261228T090000Z-00000000', '../escape', '']) {
      await assertRefused(
        world,
        { autopilotRun: { cwd: world.repo, runId } },
        'session-mode',
        runId,
      );
    }
  });
  await t.test('a closed ledger', async (t) => {
    const { world, thread, autopilotRun } = await conceptThread(t);
    await world.ok(world.close(thread.runId, 'no-pull-request'));
    await assertRefused(world, { autopilotRun }, 'session-mode');
  });
  await t.test('a removed ledger', async (t) => {
    const { world, thread, autopilotRun } = await conceptThread(t);
    rmSync(join(world.ledgerDir, thread.runId), { recursive: true });
    await assertRefused(world, { autopilotRun }, 'session-mode');
  });
  await t.test('a closed concept run', async (t) => {
    const { world, autopilotRun } = await conceptThread(t);
    await world.ok(world.observe('close'));
    await assertRefused(world, { autopilotRun }, 'session-mode');
  });
  await t.test('a lost dispatch', async (t) => {
    const { world, thread, autopilotRun } = await conceptThread(t);
    const lost = await world.ok(world.collect(thread, { threadEnded: true }));
    assert.equal(lost.result, 'lost');
    await assertRefused(world, { autopilotRun }, 'session-mode');
  });
  await t.test('a repository the helper cannot read', async (t) => {
    const { world, thread } = await conceptThread(t);
    const autopilotRun = { cwd: join(world.container, 'nowhere'), runId: thread.runId };
    await assertRefused(world, { autopilotRun }, 'session-mode');
  });
});

// Invariant: the proof lifts only the session mode. The host, pull-request trust and the host row
// are judged as for every other session.
test('a proven concept run lifts neither the host, the head trust nor the row', async (t) => {
  const { world, autopilotRun } = await conceptThread(t);
  await assertRefused(world, { host: 'claude-code', autopilotRun }, 'session-mode', 'other host');
  await assertRefused(
    world,
    { autopilotRun, forPr: true, prAuthorTrusted: false, headRepoIsBase: true },
    'untrusted-head',
  );
  const decide = (input, overlay) =>
    commandRunEligibility({ ...CONCEPT_FACTS, autopilotRun, ...input }, world.deps(), overlay);
  const noRow = {
    ...qualifiedOverlay(),
    records: qualifiedOverlay().records.filter((row) => row.harnessFamily !== 'codex'),
  };
  assert.equal((await decide({ harnessFamily: 'codex' }, noRow)).reason, 'no-row');
  for (const outcome of ['candidate', 'unqualified', 'unproven']) {
    const verdict = await decide({}, overlayWithOutcome(outcome));
    assert.equal(verdict.verdict, 'ineligible', outcome);
    assert.equal(verdict.reason, `row-${outcome}`, outcome);
  }
});

// Invariant: only a top-level unattended thread without a grant or an acceptance opt-in states the
// fact; every other combination and shape is refused input, never a silent verdict.
test('autopilotRun is refused with every excluded fact and every malformed shape', async (t) => {
  const { world, autopilotRun } = await conceptThread(t);
  const facts = {
    interactive: { sessionMode: 'interactive' },
    headless: { sessionMode: 'headless' },
    'delegated orchestrator': { delegationState: 'delegated-orchestrator' },
    'delegated with grant': { delegationState: 'delegated-orchestrator', callerGrant: true },
    'transport child': { delegationState: 'transport-child' },
    'caller grant': { callerGrant: true },
    'acceptance run': { acceptanceRun: true },
  };
  for (const [label, change] of Object.entries(facts)) {
    const refused = await askAs(world, { autopilotRun, ...change });
    assert.equal(refused.error?.code, 'INVALID_INPUT', `${label}: ${JSON.stringify(refused)}`);
  }
  const shapes = {
    null: null,
    string: autopilotRun.runId,
    array: [autopilotRun.cwd, autopilotRun.runId],
    empty: {},
    'no runId': { cwd: autopilotRun.cwd },
    'no cwd': { runId: autopilotRun.runId },
    'extra key': { ...autopilotRun, sessionId: SESSION },
    'relative cwd': { ...autopilotRun, cwd: '.' },
    'numeric cwd': { ...autopilotRun, cwd: 1 },
    'numeric runId': { ...autopilotRun, runId: 1 },
  };
  for (const [label, value] of Object.entries(shapes)) {
    const refused = await askAs(world, { autopilotRun: value });
    assert.equal(refused.error?.code, 'INVALID_INPUT', `${label}: ${JSON.stringify(refused)}`);
  }
});

// ---------------------------------------------------------------------------------------------
// Qualification-table guard

const RESOLVES = () => true;

function withRow(row) {
  return {
    schemaVersion: 1,
    records: [
      {
        host: 't3-code',
        harnessFamily: 'claude',
        installKind: 'portable',
        outcome: 'unproven',
        authority: 'same-sandbox-profile',
        acceptance: null,
        ...row,
      },
    ],
  };
}

// Invariant: a row may be `qualified` only with a set authority and an acceptance entry whose doc
// and anchor resolve and whose released version is not newer than the current one.
test('the qualification guard refuses a qualified row without resolvable acceptance', () => {
  const acceptance = {
    doc: 'docs/developer-guide/t3-acceptance-runs.md',
    anchor: 'acceptance',
    releasedVersion: '1.83.0',
  };
  const build = { resolveAcceptance: RESOLVES, currentVersion: '1.83.0' };
  // Shipped qualification entries cannot cite a version newer than the current release.
  const currentVersion = JSON.parse(
    readFileSync(new URL('../.release-please-manifest.json', import.meta.url), 'utf8'),
  )['.'];
  validateLongCheckHostQualification(SHIPPED_TABLE, { ...build, currentVersion });
  validateLongCheckHostQualification(withRow({ outcome: 'qualified', acceptance }), build);
  const refusals = [
    [withRow({ outcome: 'qualified', authority: null, acceptance }), build, /without an authority/],
    [withRow({ outcome: 'qualified', acceptance: null }), build, /without an acceptance entry/],
    [
      withRow({ outcome: 'qualified', acceptance }),
      { ...build, resolveAcceptance: () => false },
      /does not resolve/,
    ],
    [
      withRow({ outcome: 'qualified', acceptance: { ...acceptance, releasedVersion: '1.84.0' } }),
      build,
      /newer than 1\.83\.0/,
    ],
    [withRow({ authority: 'anything' }), build, /authority/],
    [withRow({ acceptance: { ...acceptance, doc: '../README.md' } }), build, /below docs/],
    [
      { schemaVersion: 1, records: [...withRow({}).records, ...withRow({}).records] },
      build,
      /repeats/,
    ],
    [withRow({ host: 'claude-code', harnessFamily: 'codex' }), build, /pairs host/],
    // The build runs this guard over the shipped table, so a native row fails the build.
    [withRow({ installKind: 'native' }), build, /records\[0\]\.installKind/],
  ];
  for (const [table, options, pattern] of refusals) {
    assert.throws(() => validateLongCheckHostQualification(table, options), pattern);
  }
  // The anchor resolver of the build: GitHub-style heading anchors outside code fences.
  const anchors = markdownHeadingAnchors(
    '# Long-check acceptance: T3 Code\n## Run\n```\n# not a heading\n```\n## Run\n',
  );
  assert.deepEqual([...anchors], ['long-check-acceptance-t3-code', 'run', 'run-1']);
});

// Invariant: the verdict matrix of a `candidate` row, through the core (test overlay, since the
// shipped table names none once its first candidate was qualified): a candidate admits only an
// opted-in acceptance run at an interactive top level or with the delegated caller's grant, under
// reason `acceptance-run`; every other gate of the verdict still refuses first or after it;
// qualification outcomes below `candidate` ignore the opt-in; the shipped CLI keeps the opt-in from
// changing any shipped row's verdict; and `acceptanceRun` is a closed boolean fact.
test('a candidate row admits only an opted-in acceptance run', async () => {
  const subjectRow = SHIPPED_TABLE.records.find(
    (row) =>
      row.host === 't3-code' && row.harnessFamily === 'claude' && row.installKind === 'portable',
  );
  assert.ok(subjectRow, 'the shipped table names the t3-code/claude/portable row');
  const facts = rowFacts(subjectRow);
  const core = (overlay) => (input) => commandRunEligibility(input, { runner: () => {} }, overlay);
  const decide = core(overlayWithOutcome('candidate'));
  const cli = async (input) => expectOk(await eligibility(input));
  for (const run of [decide]) {
    const admitted = await run({ ...facts, ...TOP_LEVEL, acceptanceRun: true });
    assert.equal(admitted.verdict, 'eligible');
    assert.equal(admitted.reason, 'acceptance-run');
    assert.equal(admitted.acceptanceRun, true);
    assert.deepEqual(admitted.row, { outcome: 'candidate', authority: 'same-sandbox-profile' });
    for (const input of [
      { ...facts, ...TOP_LEVEL },
      { ...facts, ...TOP_LEVEL, acceptanceRun: false },
    ]) {
      const refused = await run(input);
      assert.equal(refused.verdict, 'ineligible');
      assert.equal(refused.reason, 'row-candidate');
      assert.equal(refused.acceptanceRun, false);
    }
    const delegated = {
      ...facts,
      delegationState: 'delegated-orchestrator',
      sessionMode: 'interactive',
      forPr: false,
      acceptanceRun: true,
    };
    assert.equal((await run({ ...delegated, callerGrant: false })).reason, 'no-caller-grant');
    assert.equal((await run({ ...delegated, callerGrant: true })).reason, 'acceptance-run');
    const child = { ...delegated, delegationState: 'transport-child', callerGrant: false };
    assert.equal((await run(child)).reason, 'transport-child');
    for (const sessionMode of ['non-interactive', 'headless']) {
      const verdict = await run({ ...facts, ...TOP_LEVEL, sessionMode, acceptanceRun: true });
      assert.equal(verdict.verdict, 'ineligible');
      assert.equal(verdict.reason, 'session-mode', sessionMode);
    }
    const pr = { ...facts, ...TOP_LEVEL, forPr: true, acceptanceRun: true };
    assert.equal(
      (await run({ ...pr, prAuthorTrusted: true, headRepoIsBase: false })).reason,
      'untrusted-head',
    );
    assert.equal(
      (await run({ ...pr, prAuthorTrusted: true, headRepoIsBase: true })).reason,
      'acceptance-run',
    );
  }
  // The opt-in never lifts a row below `candidate`, and never changes a qualified verdict.
  for (const [outcome, reason] of [
    ['unproven', 'row-unproven'],
    ['unqualified', 'row-unqualified'],
  ]) {
    const verdict = await core(overlayWithOutcome(outcome))({
      ...facts,
      ...TOP_LEVEL,
      acceptanceRun: true,
    });
    assert.equal(verdict.verdict, 'ineligible', outcome);
    assert.equal(verdict.reason, reason, outcome);
  }
  for (const acceptanceRun of [true, false, undefined]) {
    const verdict = await core(overlayWithOutcome('qualified'))({
      ...facts,
      ...TOP_LEVEL,
      acceptanceRun,
    });
    assert.equal(verdict.verdict, 'eligible');
    assert.equal(verdict.reason, null);
  }
  // The shipped CLI, against the real table: the opt-in changes no qualified verdict.
  for (const row of SHIPPED_TABLE.records) {
    for (const acceptanceRun of [true, false]) {
      const verdict = await cli({ ...rowFacts(row), ...TOP_LEVEL, acceptanceRun });
      assert.equal(verdict.verdict, 'eligible');
      assert.equal(verdict.reason, null);
    }
  }
  // `acceptanceRun` is a closed boolean fact: anything else is refused, absent means `false`.
  for (const bad of [null, 'true', 'yes', 1, 0, {}]) {
    expectError(await eligibility({ ...facts, ...TOP_LEVEL, acceptanceRun: bad }), 'INVALID_INPUT');
    await assert.rejects(decide({ ...facts, ...TOP_LEVEL, acceptanceRun: bad }), (error) => {
      assert.equal(error.code, 'INVALID_INPUT');
      return true;
    });
  }
});

// Invariant: only `null` (a `qualified` row) and `acceptance-run` (an opted-in `candidate` row)
// ever accompany an `eligible` verdict, and every `ineligible` verdict carries a reason from the
// closed refusal vocabulary, whatever the row outcome, the opt-in and the facts.
test('only null and acceptance-run accompany an eligible verdict', async () => {
  const outcomes = ['qualified', 'candidate', 'unqualified', 'unproven'];
  const seen = new Set();
  for (const outcome of outcomes) {
    const overlay = overlayWithOutcome(outcome);
    for (const row of SHIPPED_TABLE.records) {
      for (const acceptanceRun of [false, true]) {
        for (const delegation of [
          { delegationState: 'top-level', callerGrant: false },
          { delegationState: 'delegated-orchestrator', callerGrant: false },
          { delegationState: 'delegated-orchestrator', callerGrant: true },
          { delegationState: 'transport-child', callerGrant: false },
        ]) {
          for (const sessionMode of ['interactive', 'headless']) {
            const verdict = await commandRunEligibility(
              {
                ...rowFacts(row),
                ...delegation,
                sessionMode,
                forPr: false,
                acceptanceRun,
              },
              { runner: () => {} },
              overlay,
            );
            if (verdict.verdict === 'eligible') {
              seen.add(`${outcome}/${verdict.reason}`);
              assert.ok([null, ACCEPTANCE_RUN_REASON].includes(verdict.reason));
              assert.equal(verdict.reason === null, outcome === 'qualified');
              assert.equal(verdict.reason === ACCEPTANCE_RUN_REASON, outcome === 'candidate');
              assert.equal(
                verdict.reason === ACCEPTANCE_RUN_REASON && acceptanceRun,
                outcome === 'candidate',
              );
            } else {
              assert.ok(ELIGIBILITY_REASONS.includes(verdict.reason), verdict.reason);
              assert.notEqual(verdict.reason, ACCEPTANCE_RUN_REASON);
            }
          }
        }
      }
    }
  }
  assert.deepEqual([...seen].sort(), ['candidate/acceptance-run', 'qualified/null']);
  assert.equal(ACCEPTANCE_RUN_REASON, 'acceptance-run');
  assert.ok(!ELIGIBILITY_REASONS.includes(ACCEPTANCE_RUN_REASON));
  assert.ok(ELIGIBILITY_REASONS.includes('row-candidate'));
});

// Invariant: the guard lets a row be `candidate` only with a set authority and no acceptance entry
// (it admits before any acceptance is recorded), and a candidate row needs no resolvable doc.
test('the qualification guard constrains a candidate row', () => {
  const build = { resolveAcceptance: () => false, currentVersion: '1.83.0' };
  validateLongCheckHostQualification(withRow({ outcome: 'candidate' }), build);
  assert.throws(
    () => validateLongCheckHostQualification(withRow({ outcome: 'candidate', authority: null })),
    /candidate without an authority/,
  );
  assert.throws(
    () =>
      validateLongCheckHostQualification(
        withRow({
          outcome: 'candidate',
          acceptance: { doc: 'docs/x.md', anchor: 'x', releasedVersion: '1.0.0' },
        }),
      ),
    /candidate with an acceptance entry/,
  );
});

// Invariant: the build validates the shipped table with the doc resolver and the release version,
// ships the core and the table as runtime scripts, and refuses any overlay file in a target.
test('the build wires the qualification guard and the overlay refusal', () => {
  const registration = BUILD_SOURCE.match(/const RUNTIME_SCRIPT_FILES = \[([\s\S]*?)\n\];/)[1];
  assert.match(registration, /'effective-flow-state-command-run-core\.mjs'/);
  assert.match(registration, /'long-check-host-qualification\.json'/);
  assert.match(
    BUILD_SOURCE,
    /validateLongCheckHostQualification\(\s*JSON\.parse\(readFileSync\(join\(RUNTIME_SCRIPTS_DIR, LONG_CHECK_QUALIFICATION_FILE\), 'utf8'\)\),\s*\{ resolveAcceptance: docAnchorResolves, currentVersion:/,
  );
  assert.match(BUILD_SOURCE, /filter\(\(name\) => \/overlay\/i\.test\(name\)\)/);
});

// Invariant: no overlay can ship: the shipping guard lists the built `scripts/`, refuses any name
// containing `overlay`, and the runtime script list and the source scripts hold no such name to
// begin with.
test('the shipping guard refuses an overlay file', () => {
  const guard = BUILD_SOURCE.slice(BUILD_SOURCE.indexOf('// --- Runtime helper shipping guard'));
  assert.match(
    guard,
    /^ {4}const scriptsDir = join\(PORTABLE_SKILL_DIR, 'scripts'\);\n[\s\S]*?const overlays = readdirSync\(scriptsDir\)\.filter\(\(name\) => \/overlay\/i\.test\(name\)\);\n\s+if \(overlays\.length > 0\) \{\n\s+throw new Error\(`runtime helper shipping guard: the build ships/m,
    'the runtime helper shipping guard refuses an overlay',
  );
  const registration = BUILD_SOURCE.match(/const RUNTIME_SCRIPT_FILES = \[([\s\S]*?)\n\];/)[1];
  assert.doesNotMatch(registration, /overlay/i);
  assert.deepEqual(
    readdirSync(new URL('../src/scripts/', import.meta.url)).filter((name) =>
      /overlay/i.test(name),
    ),
    [],
  );
});

// ---------------------------------------------------------------------------------------------
// Leg accounting, resume read and roots

function legInput(root, overrides = {}) {
  return {
    sessionId: SESSION,
    workflow: 'iterate',
    round: 1,
    executionRoot: root,
    entries: [entry(root)],
    deferral: snap(1),
    resume: resume({ legBound: 5 }),
    ...overrides,
  };
}

async function completedLeg(root, overrides) {
  const run = await register(root, legInput(root, overrides));
  expectOk(await attach(root, run));
  expectOk(await complete(root, run, { exitCode: 1 }));
  return run;
}

// Invariant: the leg count derives from the stored legs of one dispatch, so a first-leg register
// without `previous` while legs exist, or a reused (no longer latest) `previous`, cannot restart or
// fork the count; both refuse with nothing written.
test('an omitted or reused previous cannot bypass the leg bound', async (t) => {
  const root = fakeRoot(t);
  const first = await completedLeg(root);
  const omitted = expectOutcome(
    await call('register', root, legInput(root)),
    'LEG_PREDECESSOR_MISMATCH',
  );
  assert.deepEqual(omitted, {
    code: 'LEG_PREDECESSOR_MISMATCH',
    runId: first.runId,
    reason: 'previous-required',
  });
  const second = await completedLeg(root, {
    previous: { runId: first.runId, token: first.token },
  });
  assert.equal(second.legsUsed, 2);
  const before = readdirSync(runsDir(root)).sort();
  const reused = expectOutcome(
    await call(
      'register',
      root,
      legInput(root, { previous: { runId: first.runId, token: first.token } }),
    ),
    'LEG_PREDECESSOR_MISMATCH',
  );
  assert.equal(reused.reason, 'superseded');
  assert.deepEqual(readdirSync(runsDir(root)).sort(), before, 'nothing was written');
  // Another dispatch, session or workflow is a separate count.
  assert.equal(
    (await register(root, legInput(root, { resume: resume({ dispatch: 4 }) }))).legsUsed,
    1,
  );
  assert.equal((await register(root, legInput(root, { sessionId: OTHER_SESSION }))).legsUsed, 1);
  const third = await register(
    root,
    legInput(root, { previous: { runId: second.runId, token: second.token } }),
  );
  assert.equal(third.legsUsed, 3);
});

// Invariant: a completed leg of a multi-leg dispatch is kept by `prune` while its session's wisdom
// file exists, so pruning cannot reset the leg count of a session that may still resume.
test('prune keeps a completed leg while its session may resume', async (t) => {
  const root = fakeRoot(t);
  const leg = await completedLeg(root);
  const plain = await completedRun(root);
  mkdirSync(join(root, '.effective-flow'), { recursive: true });
  writeFileSync(wisdomPath(root, SESSION), '# wisdom\n');
  const kept = expectOk(
    await call('prune', root, { items: [{ runId: leg.runId }, { runId: plain.runId }] }),
  );
  assert.deepEqual(
    kept.items.map((item) => item.result),
    ['possibly-suspended', 'removed'],
  );
  assert.ok(existsSync(recordPath(root, leg.runId)));
  const { unlinkSync } = await import('node:fs');
  unlinkSync(wisdomPath(root, SESSION));
  const removed = expectOk(await call('prune', root, { items: [{ runId: leg.runId }] }));
  assert.equal(removed.items[0].result, 'removed');
});

// Invariant: `show` is the owner's read of a completed record for resume verification: it returns
// the bound fields with the absolute log path and never the token, and refuses a wrong token, a
// wrong session and a record that has not completed.
test('show returns a completed record to its owner only', async (t) => {
  const root = fakeRoot(t);
  const run = await completedLeg(root);
  const shown = expectOk(await call('show', root, own(run)));
  assert.equal(shown.state, 'completed');
  assert.equal(shown.workflow, 'iterate');
  assert.equal(shown.round, 1);
  assert.equal(shown.exitCode, 1);
  assert.deepEqual(shown.snapshots.completion, snap(1));
  assert.equal(shown.resume.legsUsed, 1);
  assert.deepEqual(shown.contributors, [{ kind: 'combined-gate', source: 'AGENTS.md' }]);
  assert.equal(shown.logPath, logPath(root, run.runId));
  // Invariant: `list` returns the same absolute log path as `register` and `show`.
  const listed = expectOk(await call('list', root, { sessionId: SESSION }));
  assert.deepEqual(
    listed.records.map((record) => record.logPath),
    [logPath(root, run.runId)],
  );
  assert.ok(!JSON.stringify(shown).includes(run.token), 'show never returns the token');
  const wrongToken = expectOutcome(
    await call('show', root, { ...own(run), token: 'f'.repeat(32) }),
    'NOT_OWNER',
  );
  assert.equal(wrongToken.reason, 'token-mismatch');
  const wrongSession = expectOutcome(
    await call('show', root, own(run, OTHER_SESSION)),
    'NOT_OWNER',
  );
  assert.equal(wrongSession.reason, 'session-mismatch');
  const active = await register(root);
  const notCompleted = expectOutcome(await call('show', root, own(active)), 'COMMAND_RUN_STATE');
  assert.equal(notCompleted.expected, 'completed');
});

test('show can bind an unattached fix record before the caller starts its gate', async (t) => {
  const root = fakeRoot(t);
  const run = await register(root, { workflow: 'fix' });
  const input = { ...own(run), expectedState: 'active' };
  const shown = expectOk(await call('show', root, input));
  assert.equal(shown.state, 'active');
  assert.equal(shown.workflow, 'fix');
  assert.equal(shown.hostTaskId, null);
  assert.deepEqual(shown.snapshots.deferral, snap());
  assert.ok(!JSON.stringify(shown).includes(run.token));
  const foreign = expectOutcome(
    await call('show', root, { ...input, token: 'f'.repeat(32) }),
    'NOT_OWNER',
  );
  assert.equal(foreign.reason, 'token-mismatch');
});

// Invariant: the log path `register` and `show` return is anchored at the runtime root (`cwd`),
// never at the execution root, so redirecting the gate output to it lands where `complete` caps
// and `prune` removes it.
test('the returned log path is absolute below the runtime root, not the execution root', async (t) => {
  const root = fakeRoot(t);
  const executionRoot = join(root, 'worktrees', 'item');
  const run = await register(root, {
    executionRoot,
    entries: [entry(executionRoot)],
  });
  assert.equal(run.logPath, logPath(root, run.runId));
  assert.ok(!run.logPath.startsWith(`${executionRoot}/`));
  assert.equal(readRecord(root, run.runId).cwd, executionRoot);
});

// Invariant: an execution root with a quote or whitespace is refused, since it would break the
// JSON result line or the single-quoted `cd -- '<cwd>'` of the start.
test('register refuses an execution root with a quote or whitespace', async (t) => {
  const root = fakeRoot(t);
  for (const executionRoot of [`${root}/a b`, `${root}/a"b`, `${root}/a\tb`]) {
    expectError(
      await call('register', root, {
        sessionId: SESSION,
        workflow: 'build',
        round: null,
        executionRoot,
        entries: [entry(executionRoot)],
        deferral: snap(1),
      }),
      'INVALID_INPUT',
    );
  }
});

// Invariant: a stored host task id must be a string; a number that merely stringifies to a valid id
// makes the record invalid.
test('a non-string host task id makes the record invalid', async (t) => {
  const root = fakeRoot(t);
  const run = await completedRun(root);
  const record = readRecord(root, run.runId);
  writeFileSync(
    recordPath(root, run.runId),
    `${JSON.stringify({ ...record, hostTaskId: 12345 })}\n`,
  );
  const listed = expectOk(await call('list', root, {}));
  assert.deepEqual(
    listed.records.map(({ state, reason }) => ({ state, reason })),
    [{ state: 'invalid', reason: 'host-task-id' }],
  );
});

// Invariant: a pull-request site is eligible only with both trust facts literally `true`; an
// unproven (`null`) or failed fact is `untrusted-head`, and a stated trust fact is closed to
// `forPr: true`, while `null` or an absent key stays valid outside a pull request.
test('a pull-request site needs both trust facts', async () => {
  const overlay = qualifiedOverlay();
  const decide = (input) => commandRunEligibility(input, { runner: () => {} }, overlay);
  const facts = { ...rowFacts(SHIPPED_TABLE.records[0]), ...TOP_LEVEL, forPr: true };
  const trusted = await decide({ ...facts, prAuthorTrusted: true, headRepoIsBase: true });
  assert.equal(trusted.verdict, 'eligible');
  for (const [prAuthorTrusted, headRepoIsBase] of [
    [false, true],
    [true, false],
    [null, true],
    [true, null],
  ]) {
    const verdict = await decide({ ...facts, prAuthorTrusted, headRepoIsBase });
    assert.equal(verdict.reason, 'untrusted-head', `${prAuthorTrusted}/${headRepoIsBase}`);
  }
  expectError(await eligibility({ ...facts, prAuthorTrusted: true }), 'INVALID_INPUT');
  expectError(
    await eligibility({ ...facts, prAuthorTrusted: 'yes', headRepoIsBase: true }),
    'INVALID_INPUT',
  );
  expectError(
    await eligibility({ ...facts, forPr: false, prAuthorTrusted: true, headRepoIsBase: true }),
    'INVALID_INPUT',
  );
  for (const stated of [true, false]) {
    expectError(
      await eligibility({ ...facts, forPr: false, prAuthorTrusted: null, headRepoIsBase: stated }),
      'INVALID_INPUT',
    );
  }
  const outsidePr = await decide({
    ...facts,
    forPr: false,
    prAuthorTrusted: null,
    headRepoIsBase: null,
  });
  assert.equal(outsidePr.verdict, 'eligible');
  assert.equal(
    expectOk(
      await eligibility({ ...facts, forPr: false, prAuthorTrusted: null, headRepoIsBase: null }),
    ).reason,
    null,
  );
  const { forPr, ...withoutForPr } = facts;
  assert.equal(forPr, true);
  expectError(await eligibility(withoutForPr), 'INVALID_INPUT');
});
