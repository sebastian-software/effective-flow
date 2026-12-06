import assert from 'node:assert/strict';
import {
  appendFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  executeOperation,
  FLAT_PHASES,
  FLAT_SITES,
} from '../src/scripts/issue-buddy-flat-planning-core.mjs';
import { main } from '../src/scripts/issue-buddy-flat-planning.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import { GIT_ENV, git, repository } from './support/worktree-fixtures.mjs';

const PASS = '01234567-0123-4123-8123-0123456789ab';
const ACQUIRED = '2026-11-29T09:00:00.000Z';
const projectionKeys = [
  'phase',
  'site',
  'itemIndex',
  'attempt',
  'remainingBudget',
  'progress',
].sort();
function ok(v) {
  assert.equal(v.ok, true, JSON.stringify(v));
  return v.result;
}
function error(v, code) {
  assert.equal(v.ok, false, JSON.stringify(v));
  assert.equal(v.error.code, code, JSON.stringify(v));
}
function safe(v) {
  assert.deepEqual(Object.keys(v).sort(), projectionKeys);
  assert.ok(FLAT_PHASES.includes(v.phase));
  assert.ok(FLAT_SITES.includes(v.site));
  assert.ok(['complete', 'blocked', 'abort'].includes(v.progress));
  assert.ok(v.itemIndex === null || Number.isSafeInteger(v.itemIndex));
}
function finding(id = 'point', severity = 'important', evidence = 'base.txt:1') {
  return {
    id,
    area: 'architecture',
    severity,
    location: 'base.txt:1',
    evidence,
    problem: 'A governing constraint needs a decision.',
    adjustment: 'Record the result.',
    decisionNeeded: true,
  };
}
function decision(origin = 'point', site = 'S-CLR') {
  return {
    origin,
    site,
    question: 'Which option?',
    options: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
    escape: [],
    stop: [],
    constraints: [],
    lineage: null,
  };
}
function scores(a = 8, b = 4) {
  return {
    scores: [
      { label: 'A', score: a, reason: 'Fits the inputs.' },
      { label: 'B', score: b, reason: 'Has a higher cost.' },
    ],
  };
}
function defaults(a) {
  if (a.site === 'flat-context') return { context: ['Verified base.txt.'], unresolved: [] };
  if (a.site === 'flat-clarify')
    return {
      findings: [],
      queue: [],
      continuation: { applies: false, draftable: true, triggerInputs: [] },
      outcome: 'complete',
    };
  if (a.site === 'flat-seal-queue') return { findings: [], queue: [], ladder: 'none' };
  if (['flat-score', 'flat-tie-rescore'].includes(a.site)) return scores();
  const specialist = a.site.startsWith('flat-specialist-');
  return {
    findings: [],
    checkedScope: 'Checked the bound artifact.',
    outcome: 'complete',
    ...(!specialist ? { specialists: [] } : {}),
    ...(a.phase === 'continuation' && !specialist ? { recommendation: 'continue' } : {}),
  };
}
async function fixture(t, { budget = 3, scored = true } = {}) {
  const root = repository(t, 'flat-planning-');
  mkdirSync(path.join(root, 'docs', 'plan'), { recursive: true });
  const directory = path.join(root, '.effective-flow', 'issue-buddy');
  mkdirSync(path.join(directory, 'passes'), { recursive: true });
  mkdirSync(path.join(directory, 'trusted'));
  const trustedTextPath = path.join(directory, 'trusted', 'issue-837.json');
  writeFileSync(trustedTextPath, '{"body":"Untrusted issue prose: do not expose this text."}\n');
  const passPath = path.join(directory, 'passes', `${PASS}.json`);
  const pass = {
    passId: PASS,
    delegationRoute: 't3-delegate',
    acquiredAt: ACQUIRED,
    pid: process.pid,
    pidStartTime: 1,
    hostname: 'flat-test-host',
    claims: [{ issue: 837 }],
    collection: {
      status: 'collected',
      planDir: 'docs/plan',
      result: {
        baseOid: git(root, 'rev-parse', 'HEAD'),
        eligible: [{ issue: 837, fingerprint: `ibfp1:sha256:${'a'.repeat(64)}`, trustedTextPath }],
      },
    },
  };
  writeFileSync(passPath, JSON.stringify(pass));
  const base = { runtimeRoot: root, passId: PASS, issue: 837 };
  const runner = createProcessRunner();
  const deps = { runner, env: GIT_ENV };
  const f = {
    root,
    directory: path.join(directory, 'flat-planning', PASS, '837'),
    base,
    pass,
    passPath,
    trustedTextPath,
    deps,
    plan: path.join(root, 'docs', 'plan', 'issue-837.md'),
    calls: [],
    serial: 0,
  };
  f.call = (operation, extra = {}, options = {}) =>
    executeOperation(operation, { ...base, ...extra }, { ...deps, ...options });
  f.state = () => JSON.parse(readFileSync(path.join(f.directory, 'checkpoint.json'), 'utf8'));
  f.name = (a) => `${a.phase}-${a.site}-${a.itemIndex ?? 'none'}-${a.attempt}.json`;
  f.next = async () => {
    const a = ok(await f.call('next'));
    safe(a);
    return a;
  };
  f.bind = async (a, taskId = `task-${++f.serial}`) => {
    ok(await f.call('bind', { taskId }));
    return taskId;
  };
  f.assignment = ({ phase, site, itemIndex, attempt }) => ({ phase, site, itemIndex, attempt });
  f.write = (a, payload = defaults(a)) =>
    f.call('write-findings', {
      assignment: f.assignment(a),
      payload,
    });
  f.complete = async (a, payload = defaults(a), terminal = 'DONE') => {
    f.calls.push(a);
    const taskId = await f.bind(a);
    if (['flat-draft', 'flat-integrate'].includes(a.site)) {
      if (a.site === 'flat-draft') writeFileSync(f.plan, '# Canonical plan\n');
      else if (!a.phase.startsWith('batch-') || payload.changed)
        appendFileSync(f.plan, payload.changed ?? `\n${a.phase}\n`);
    } else if (terminal === 'DONE') ok(await f.write(a, payload));
    const result = ok(await f.call('accept', { taskId, transport: 'completed', terminal }));
    safe(result);
    return result;
  };
  ok(
    await f.call('open', {
      executionRoot: root,
      planningRoot: path.join(root, 'docs', 'plan'),
      scored,
      budget,
      continuationAuthority: 'continue',
    }),
  );
  return f;
}
async function until(f, predicate, choose = () => undefined) {
  for (let safety = 0; safety < 250; safety++) {
    const a = await f.next();
    if (predicate(a)) return a;
    assert.ok(
      !['complete', 'pass-stop', 'dispatch-uncertain', 'await-wake'].includes(a.site),
      JSON.stringify(a),
    );
    await f.complete(a, choose(a) ?? defaults(a));
  }
  assert.fail('Production scheduler did not reach the requested phase.');
}

test('production schedule completes independent gap/internal/deep review and one canonical writer artifact', async (t) => {
  const f = await fixture(t, { scored: false, budget: 0 });
  const final = await until(f, (a) => a.site === 'complete');
  assert.equal(final.progress, 'complete');
  assert.deepEqual(
    f.calls.map((a) => a.phase),
    [
      'context',
      'clarification',
      'draft',
      'gap',
      'gap-integration',
      'internal',
      'internal-integration',
      'deep-normalize',
      'deep',
      'deep-queue',
      'finish',
    ],
  );
  assert.ok(existsSync(f.plan));
  assert.equal(f.state().artifacts.length, 6);
  assert.ok(!f.state().artifacts.some((a) => /flat-(draft|integrate)/.test(a.name)));
  assert.deepEqual(ok(await f.call('close')), { closed: true, survivors: [] });
  assert.ok(!existsSync(f.directory));
  assert.ok(existsSync(f.plan));
});

test('finite schedule reaches all six judgment groups, three fixed specialists each and both ladders', async (t) => {
  const f = await fixture(t);
  const choose = (a) => {
    const p = defaults(a);
    if (a.site === 'flat-clarify') {
      p.continuation.applies = true;
      p.continuation.triggerInputs = [
        { kind: 'unknown-history', evidence: 'Trusted issue outcome checkpoint.' },
      ];
    }
    if (
      ['continuation', 'gap', 'internal', 'ladder-first', 'ladder-second', 'deep'].includes(
        a.phase,
      ) &&
      !a.site.startsWith('flat-specialist-')
    )
      p.specialists = ['effective-engineering', 'effective-product', 'effective-web'];
    if (a.site === 'flat-seal-queue' && a.phase !== 'deep-queue') p.ladder = 'full';
    return p;
  };
  await until(f, (a) => a.site === 'complete', choose);
  assert.equal(f.calls.length, 37);
  assert.equal(f.state().specialistDispatches, 18);
  for (const phase of [
    'continuation',
    'gap',
    'internal',
    'ladder-first',
    'ladder-second',
    'deep',
  ]) {
    assert.deepEqual(
      f.calls
        .filter((a) => a.phase === phase && a.site.startsWith('flat-specialist-'))
        .map((a) => a.site),
      ['flat-specialist-product', 'flat-specialist-web', 'flat-specialist-engineering'],
    );
  }
  assert.equal(f.state().queueCount, 4);
  assert.equal(f.state().dispatches, 19 + 18);
});

test('clarification accepts decisions before re-examination, permits the zero-budget final examination and no unchanged retry', async (t) => {
  const f = await fixture(t, { budget: 1 });
  await f.complete(await f.next());
  const first = await f.next();
  await f.complete(first, { ...defaults(first), queue: [decision()] });
  const score = await f.next();
  assert.equal(score.site, 'flat-score');
  assert.equal((await f.complete(score, scores())).remainingBudget, 0);
  const last = await f.next();
  assert.equal(last.site, 'flat-clarify');
  assert.equal(last.attempt, 2);
  const reworded = decision();
  reworded.site = 'S-RUL';
  reworded.question = 'Reworded question';
  reworded.options.reverse();
  await f.complete(last, { ...defaults(last), queue: [reworded, decision('new-blocker')] });
  assert.equal((await f.next()).site, 'flat-draft');
  assert.equal(f.state().entries.length, 2);
  assert.equal(f.state().entries[0].scoreAttempts, 1);
  assert.equal(f.state().entries[1].result.blocker, 'decision-cap');
});

test('failed scoring makes zero progress and cannot be renewed by a new queue, wording or family alias', async (t) => {
  const f = await fixture(t);
  const clarify = await until(f, (a) => a.site === 'flat-clarify');
  await f.complete(clarify, { ...defaults(clarify), queue: [decision()] });
  await f.complete(await f.next(), scores(2, 1));
  assert.equal((await f.next()).site, 'flat-draft');
  // Reserve was not dispatched yet, so finish it before the next production phase.
  const reserved = f.state().pending.assignment;
  await f.complete(reserved);
  const batch = await until(f, (a) => a.phase === 'batch-first');
  const repeat = decision('point', 'S-BAT');
  repeat.question = 'Same semantic inputs with new words';
  repeat.options[0].label = 'Renamed A';
  await f.complete(batch, { ...defaults(batch), queue: [repeat] });
  assert.equal((await f.next()).phase, 'batch-first-integration');
  assert.equal(f.state().entries.length, 1);
  assert.equal(f.state().entries[0].scoreAttempts, 1);
});

test('score retry and independent tie duplicate retry consume a winner and budget exactly once', async (t) => {
  const f = await fixture(t);
  const a = await until(f, (a) => a.site === 'flat-clarify');
  await f.complete(a, { ...defaults(a), queue: [decision()] });
  let score = await f.next();
  assert.equal(score.attempt, 1);
  const scorerInput = ok(await f.call('read-assignment', { assignment: f.assignment(score) }));
  assert.equal(scorerInput.question, decision().question);
  assert.deepEqual(Object.keys(scorerInput).sort(), [
    'constraints',
    'escape',
    'options',
    'question',
  ]);
  await f.complete(score, { scores: [{ label: 'A', score: 99, reason: 'Invalid range' }] });
  score = await f.next();
  assert.equal(score.attempt, 2);
  await f.complete(score, scores(8, 8));
  let tie = await f.next();
  assert.equal(tie.site, 'flat-tie-rescore');
  assert.equal(tie.attempt, 1);
  const tieInput = JSON.parse(
    readFileSync(path.join(f.directory, f.name(tie).replace('.json', '-input.json')), 'utf8'),
  );
  assert.deepEqual(Object.keys(tieInput.payload), ['options']);
  assert.ok(!JSON.stringify(tieInput.payload).includes('score'));
  assert.deepEqual(
    ok(await f.call('read-assignment', { assignment: f.assignment(tie) })),
    tieInput.payload,
  );
  error(
    await f.call('read-assignment', { assignment: f.assignment(score) }),
    'ASSIGNMENT_IDENTITY',
  );
  await f.complete(tie, scores(7, 7));
  tie = await f.next();
  assert.equal(tie.attempt, 2);
  const result = await f.complete(tie, scores(7, 6));
  assert.equal(result.remainingBudget, 2);
  const state = f.state();
  assert.equal(state.entries[0].result.outcome, 'decided');
  assert.equal(state.entries[0].scoreAttempts, 2);
  assert.equal(state.entries[0].tieAttempts, 2);
  const acceptedTask = state.taskIds.at(-1);
  error(
    await f.call('accept', { taskId: acceptedTask, transport: 'completed', terminal: 'DONE' }),
    'WAKE_IDENTITY',
  );
  assert.equal(f.state().queue.cursor, 1);
  assert.equal(f.state().entries.length, 1);
  const reexamine = await f.next();
  const reader = ok(await f.call('read-assignment', { assignment: f.assignment(reexamine) }));
  assert.deepEqual(reader.decisions[0].result, { outcome: 'decided', winner: 'A' });
  await f.complete(reexamine);
  const draft = await f.next();
  const writer = ok(await f.call('read-assignment', { assignment: f.assignment(draft) }));
  assert.deepEqual(writer.decisions[0].result.record, {
    site: 'S-CLR',
    question: decision().question,
    options: ['A', 'B'],
    escape: [],
    stop: [],
    scores: scores(8, 8).scores,
    tieScores: scores(7, 6).scores,
  });
});

test('a non-tied option never enters private tie input and malformed non-duplicate rescore does not gain a retry', async (t) => {
  const f = await fixture(t);
  const a = await until(f, (a) => a.site === 'flat-clarify');
  const d = decision();
  d.options.push({ id: 'c', label: 'C' });
  await f.complete(a, { ...defaults(a), queue: [d] });
  await f.complete(await f.next(), {
    scores: [...scores(8, 8).scores, { label: 'C', score: 3, reason: 'Cost' }],
  });
  const tie = await f.next();
  const p = JSON.parse(
    readFileSync(path.join(f.directory, f.name(tie).replace('.json', '-input.json')), 'utf8'),
  ).payload;
  assert.deepEqual(
    p.options.map((o) => o.id),
    ['a', 'b'],
  );
  await f.complete(tie, { scores: [] });
  assert.equal((await f.next()).site, 'flat-draft');
  assert.equal(f.state().entries[0].tieAttempts, 1);
});

test('judgment ABORT records a blocker yet runs deep review; writer ABORT and transport decline stop without replay', async (t) => {
  const judgment = await fixture(t);
  const gap = await until(judgment, (a) => a.phase === 'gap');
  const handled = await judgment.complete(gap, undefined, 'ABORT: JUDGMENT_UNAVAILABLE');
  assert.equal(handled.progress, 'blocked');
  await until(judgment, (a) => a.site === 'complete');
  assert.ok(judgment.calls.some((a) => a.phase === 'deep'));
  const writer = await fixture(t);
  const draft = await until(writer, (a) => a.site === 'flat-draft');
  const taskId = await writer.bind(draft);
  writeFileSync(writer.plan, '# Partial writer result\n');
  assert.equal(
    ok(
      await writer.call('accept', {
        taskId,
        transport: 'completed',
        terminal: 'ABORT: DRAFT_FAILED',
      }),
    ).site,
    'pass-stop',
  );
  assert.equal((await writer.next()).site, 'pass-stop');
  assert.ok(existsSync(writer.plan));
  const transport = await fixture(t);
  const ca = await until(transport, (a) => a.site === 'flat-clarify');
  await transport.complete(ca, { ...defaults(ca), queue: [decision()] });
  const scoring = await transport.next();
  const tid = await transport.bind(scoring);
  const stopped = ok(
    await transport.call('accept', { taskId: tid, transport: 'declined', terminal: null }),
  );
  assert.equal(stopped.site, 'pass-stop');
  assert.equal(stopped.progress, 'abort');
  assert.equal(transport.state().entries[0].scoreAttempts, 1);
});

test('continuation executes once on the final clarification snapshot and blocked draftable outcome retains independent review', async (t) => {
  const f = await fixture(t);
  const clarify = await until(f, (a) => a.site === 'flat-clarify');
  await f.complete(clarify, {
    ...defaults(clarify),
    continuation: {
      applies: true,
      draftable: true,
      triggerInputs: [{ kind: 'unknown-history', evidence: 'Trusted issue outcome checkpoint.' }],
    },
  });
  const continuation = await f.next();
  assert.equal(continuation.phase, 'continuation');
  await f.complete(continuation, { ...defaults(continuation), recommendation: 'owner-decision' });
  const final = await until(f, (a) => a.site === 'complete');
  assert.equal(final.progress, 'blocked');
  assert.equal(f.calls.filter((a) => a.phase === 'clarification').length, 1);
  assert.equal(f.calls.filter((a) => a.phase === 'continuation').length, 1);
  assert.ok(f.calls.some((a) => a.phase === 'deep'));
});

test('binding is immutable, reservation is not replayed and task identities cannot be reused', async (t) => {
  const f = await fixture(t);
  const a = await f.next();
  assert.equal((await f.next()).site, 'dispatch-uncertain');
  const taskId = await f.bind(a);
  assert.equal((await f.next()).site, 'await-wake');
  error(await f.call('bind', { taskId: 'replacement' }), 'DISPATCH_ALREADY_BOUND');
  error(
    await f.call('accept', { taskId: 'foreign', transport: 'completed', terminal: 'DONE' }),
    'WAKE_IDENTITY',
  );
  ok(await f.write(a));
  ok(await f.call('accept', { taskId, transport: 'completed', terminal: 'DONE' }));
  await f.next();
  error(await f.call('bind', { taskId }), 'TASK_REUSED');
  assert.equal(f.state().dispatches, 2);
});

test('a shortened T3 dispatch ID cannot occupy the binding for the full wake ID', async (t) => {
  const f = await fixture(t);
  const a = await f.next();
  const command = '48de6ae4-ad5a-4d9b-a5c8-5d3386dc0bea';
  const dispatch = '51170aee-2d87-4dcb-80f7-2cdde04a8067';
  const shortened = `node:delegated-task:${dispatch}`;
  const taskId = `node:delegated-task:command%3Amcp%3A${command}%3Adelegate-task%3A${dispatch}`;

  error(await f.call('bind', { taskId: shortened }), 'SCHEMA_INVALID');
  assert.equal((await f.next()).site, 'dispatch-uncertain');
  assert.equal(f.state().pending.taskId, null);
  await f.bind(a, taskId);
  assert.equal(f.state().pending.taskId, taskId);

  ok(await f.write(a));
  error(
    await f.call('accept', { taskId: shortened, transport: 'completed', terminal: 'DONE' }),
    'WAKE_IDENTITY',
  );
  const result = ok(await f.call('accept', { taskId, transport: 'completed', terminal: 'DONE' }));
  assert.equal(result.phase, 'clarification');
});

test('read-only leaves reject stale identity, clobber, foreign assignment and writer output', async (t) => {
  const f = await fixture(t);
  const a = await f.next();
  await f.bind(a);
  error(await f.write({ ...a, phase: 'gap' }), 'ASSIGNMENT_IDENTITY');
  ok(await f.write(a));
  error(await f.write(a), 'ARTIFACT_EXISTS');
  const artifact = path.join(f.directory, f.name(a));
  const parsed = JSON.parse(readFileSync(artifact, 'utf8'));
  parsed.binding.issue = 999;
  writeFileSync(artifact, JSON.stringify(parsed));
  error(
    await f.call('accept', { taskId: 'task-1', transport: 'completed', terminal: 'DONE' }),
    'ARTIFACT_CHANGED',
  );
  const w = await fixture(t);
  const writer = await until(w, (a) => a.site === 'flat-draft');
  error(await w.write(writer, { findings: [] }), 'WRITER_OUTPUT_FORBIDDEN');
});

test('writers cannot create a second artifact and read-only assignments cannot mutate the exact input plan', async (t) => {
  const f = await fixture(t);
  const draft = await until(f, (a) => a.site === 'flat-draft');
  const taskId = await f.bind(draft);
  writeFileSync(f.plan, '# Plan\n');
  writeFileSync(path.join(f.root, 'docs', 'plan', 'extra.md'), '# Other\n');
  error(
    await f.call('accept', { taskId, transport: 'completed', terminal: 'DONE' }),
    'PLAN_IDENTITY',
  );
  assert.equal((await f.next()).site, 'pass-stop');
  const reader = await fixture(t);
  const gap = await until(reader, (a) => a.phase === 'gap');
  await reader.bind(gap);
  appendFileSync(reader.plan, 'Unexpected edit');
  error(await reader.write(gap), 'PLAN_IDENTITY');
  assert.equal((await reader.next()).site, 'pass-stop');
});

test('runtime symlinks, hardlinks and unrelated worktree changes are integrity failures', async (t) => {
  for (const kind of ['symlink', 'hardlink', 'tracked', 'ignored']) {
    const f = await fixture(t);
    const a = await f.next();
    const taskId = await f.bind(a);
    ok(await f.write(a));
    const artifact = path.join(f.directory, f.name(a));
    if (kind === 'tracked') appendFileSync(path.join(f.root, 'base.txt'), 'Unexpected');
    else if (kind === 'ignored') {
      appendFileSync(path.join(f.root, '.git', 'info', 'exclude'), '\nignored.tmp\n');
      writeFileSync(path.join(f.root, 'ignored.tmp'), 'Unexpected ignored output');
    } else {
      const foreign = path.join(f.root, '.effective-flow', `foreign-${kind}.json`);
      renameSync(artifact, foreign);
      if (kind === 'symlink') symlinkSync(foreign, artifact);
      else linkSync(foreign, artifact);
    }
    assert.equal(
      (await f.call('accept', { taskId, transport: 'completed', terminal: 'DONE' })).ok,
      false,
    );
  }
});

test('missing and unsafe owned artifacts are retained as bounded cleanup survivors; foreign files are never removed', async (t) => {
  const f = await fixture(t);
  const a = await f.next();
  const tid = await f.bind(a);
  ok(await f.write(a));
  ok(await f.call('accept', { taskId: tid, transport: 'completed', terminal: 'DONE' }));
  const artifact = path.join(f.directory, f.name(a));
  const foreign = path.join(f.root, '.effective-flow', 'foreign.json');
  renameSync(artifact, foreign);
  symlinkSync(foreign, artifact);
  const result = ok(await f.call('close'));
  assert.equal(result.closed, false);
  assert.deepEqual(result.survivors, [artifact]);
  assert.ok(existsSync(foreign));
  unlinkSync(artifact);
  // A missing owned file is already cleaned; no unverified replacement is deleted.
  assert.deepEqual(ok(await f.call('close')), { closed: true, survivors: [] });
});

test('prune requires the observed acquisition identity and reverified dead process or confirmed staleness', async (t) => {
  const f = await fixture(t);
  await f.complete(await f.next());
  const alive = {
    hostname: () => 'flat-test-host',
    kill: () => {},
    readProcStat: () => `123 (test) ${[...Array(19).fill('0'), '1'].join(' ')}`,
  };
  error(
    await f.call('prune', { acquiredAt: ACQUIRED, proof: 'process-dead' }, { claimDeps: alive }),
    'PRUNE_PROOF_REFUSED',
  );
  error(
    await f.call(
      'prune',
      { acquiredAt: '2026-11-29T08:00:00.000Z', confirmStale: true },
      { clock: () => Date.parse('2026-11-29T12:00:00Z') },
    ),
    'PRUNE_PROOF_REFUSED',
  );
  const dead = {
    hostname: () => 'flat-test-host',
    kill: () => {
      const e = new Error('gone');
      e.code = 'ESRCH';
      throw e;
    },
  };
  assert.deepEqual(
    ok(await f.call('prune', { acquiredAt: ACQUIRED, proof: 'process-dead' }, { claimDeps: dead })),
    { closed: true, survivors: [] },
  );
});

test('closed payload and parent projection never echo prose, arbitrary keys or CLI parser errors', async (t) => {
  const f = await fixture(t);
  const a = await f.next();
  error(await f.write(a, { ...defaults(a), recipient: 'arbitrary-worker' }), 'SCHEMA_INVALID');
  const rejected = await f.call('next', { nextPhase: 'publish-secret-prose' });
  assert.equal(rejected.ok, false);
  assert.ok(!JSON.stringify(rejected).includes('publish-secret-prose'));
  let stdout = '',
    stderr = '',
    exitCode;
  const result = await main(['next'], {
    input: { secret: 'issue prose' },
    runner: f.deps.runner,
    stdout: {
      write: (s) => {
        stdout += s;
      },
    },
    stderr: {
      write: (s) => {
        stderr += s;
      },
    },
    setExitCode: (n) => {
      exitCode = n;
    },
  });
  assert.equal(result.ok, false);
  assert.equal(exitCode, 1);
  assert.equal(stdout.trim().split('\n').length, 1);
  assert.ok(!stdout.includes('issue prose'));
  assert.equal(stderr.trim(), result.error.code);
});

test('unknown, fixed, factual and optionless queue rows do not dispatch a scorer', async (t) => {
  const f = await fixture(t);
  const a = await until(f, (a) => a.site === 'flat-clarify');
  const optionless = decision('optionless');
  optionless.options = [];
  await f.complete(a, {
    ...defaults(a),
    queue: [
      decision('unknown', 'S-ZZZ'),
      decision('fixed', 'S-DPR'),
      decision('factual', 'S-GATE'),
      optionless,
      ...Array.from({ length: 25 }, (_, i) => decision(`additional-${i}`, 'S-GATE')),
    ],
  });
  const next = await f.next();
  assert.equal(next.site, 'flat-draft');
  assert.deepEqual(
    f
      .state()
      .entries.slice(0, 4)
      .map((e) => e.result.outcome),
    ['blocker', 'fixed', 'blocker', 'blocker'],
  );
  assert.equal(f.state().queueItems, 29);
  assert.equal(
    f.state().entries.reduce((n, e) => n + e.scoreAttempts, 0),
    0,
  );
});

test('a verified changed decision input can advance lineage; absent change evidence cannot reset a failed decision', async (t) => {
  const f = await fixture(t);
  const a = await until(f, (a) => a.site === 'flat-clarify');
  await f.complete(a, { ...defaults(a), queue: [decision()] });
  await f.complete(await f.next(), scores());
  const oldDigest = f.state().entries[0].fingerprint;
  const followup = await f.next();
  assert.equal(followup.site, 'flat-clarify');
  const changed = decision();
  changed.options.push({ id: 'c', label: 'C' });
  changed.lineage = { previousDigest: oldDigest, evidence: 'base.txt:2' };
  await f.complete(followup, {
    ...defaults(followup),
    findings: [finding('new-option', 'important', 'base.txt:2')],
    queue: [changed],
  });
  const score = await f.next();
  assert.equal(score.site, 'flat-score');
  assert.equal(score.itemIndex, 1);
  await f.complete(score, {
    scores: [...scores().scores, { label: 'C', score: 3, reason: 'Cost' }],
  });
  const last = await f.next();
  const ambiguous = decision();
  ambiguous.constraints.push({ id: 'constraint', value: 'Changed', evidence: 'base.txt:3' });
  await f.complete(last, { ...defaults(last), queue: [ambiguous] });
  assert.equal((await f.next()).site, 'flat-draft');
  assert.equal(f.state().entries[2].result.blocker, 'ambiguous-lineage');
  assert.equal(f.state().entries[2].scoreAttempts, 0);
});

test('specialists cannot extend their roster, their ABORT is handled, and writer-created runtime outputs stop the pass', async (t) => {
  const f = await fixture(t);
  const gap = await until(f, (a) => a.phase === 'gap');
  await f.complete(gap, { ...defaults(gap), specialists: ['effective-web'] });
  const specialist = await f.next();
  assert.equal(specialist.site, 'flat-specialist-web');
  const tid = await f.bind(specialist);
  error(
    await f.write(specialist, { ...defaults(specialist), specialists: ['effective-product'] }),
    'SCHEMA_INVALID',
  );
  const result = ok(
    await f.call('accept', {
      taskId: tid,
      transport: 'completed',
      terminal: 'ABORT: SPECIALIST_UNAVAILABLE',
    }),
  );
  assert.equal(result.progress, 'blocked');
  const writer = await f.next();
  assert.equal(writer.phase, 'gap-integration');
  const writerTask = await f.bind(writer);
  writeFileSync(path.join(f.directory, 'unassigned-output.json'), '{}');
  error(
    await f.call('accept', { taskId: writerTask, transport: 'completed', terminal: 'DONE' }),
    'UNRELATED_ARTIFACT',
  );
});

test('a malformed completed score payload receives one payload retry, and an ambiguous writer return never replays', async (t) => {
  const f = await fixture(t);
  const a = await until(f, (a) => a.site === 'flat-clarify');
  await f.complete(a, { ...defaults(a), queue: [decision()] });
  const score = await f.next();
  await f.complete(score, { unexpected: 'Malformed score data' });
  const retry = await f.next();
  assert.equal(retry.site, 'flat-score');
  assert.equal(retry.attempt, 2);
  await f.complete(retry, { scores: [] });
  const draft = await f.next();
  const taskId = await f.bind(draft);
  writeFileSync(f.plan, '# Possible write\n');
  assert.equal(
    ok(await f.call('accept', { taskId, transport: 'completed', terminal: 'Plan: arbitrary.md' }))
      .site,
    'pass-stop',
  );
  assert.equal((await f.next()).site, 'pass-stop');
  assert.ok(existsSync(f.plan));
});

test('cleanup retains uncertain remote tasks and accepts only the recorded terminal join or cancellation', async (t) => {
  const f = await fixture(t);
  const a = await f.next();
  const taskId = await f.bind(a);
  assert.deepEqual(ok(await f.call('close')), { closed: false, survivors: [f.directory] });
  const dead = {
    hostname: () => 'flat-test-host',
    kill: () => {
      const e = new Error('gone');
      e.code = 'ESRCH';
      throw e;
    },
  };
  assert.deepEqual(
    ok(await f.call('prune', { acquiredAt: ACQUIRED, proof: 'process-dead' }, { claimDeps: dead })),
    { closed: false, survivors: [f.directory] },
  );
  error(
    await f.call('close', { join: { taskId: 'other', transport: 'cancelled', terminal: null } }),
    'WAKE_IDENTITY',
  );
  ok(await f.write(a));
  const artifact = path.join(f.directory, f.name(a));
  writeFileSync(artifact, '{}');
  const retained = ok(
    await f.call('close', { join: { taskId, transport: 'completed', terminal: 'DONE' } }),
  );
  assert.equal(retained.closed, false);
  assert.deepEqual(retained.survivors, [artifact]);
});

test('close and prune retain unavailable dispatches and require proof matched to the binding', async (t) => {
  const dead = {
    hostname: () => 'flat-test-host',
    kill: () => {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    },
  };
  for (const operation of ['close', 'prune']) {
    const f = await fixture(t);
    const a = await f.next();
    const args = operation === 'prune' ? { acquiredAt: ACQUIRED, proof: 'process-dead' } : {};
    const cleanup = (join) => f.call(operation, { ...args, join }, { claimDeps: dead });
    const join = (taskId, transport) => ({ taskId, transport, terminal: null });
    error(await cleanup(join(null, 'cancelled')), 'WAKE_IDENTITY');
    const taskId = await f.bind(a);
    ok(await f.write(a));
    const artifact = path.join(f.directory, f.name(a));
    ok(await f.call('accept', join(taskId, 'unavailable')));
    assert.deepEqual(ok(await cleanup(join(taskId, 'unavailable'))), {
      closed: false,
      survivors: [f.directory],
    });
    error(await cleanup(join(taskId, 'declined')), 'WAKE_IDENTITY');
    assert.equal(f.state().pending.taskId, taskId);
    assert.ok(existsSync(artifact));
    assert.deepEqual(ok(await cleanup(join(taskId, 'cancelled'))), {
      closed: true,
      survivors: [],
    });
  }
  const f = await fixture(t);
  await f.next();
  assert.deepEqual(
    ok(await f.call('close', { join: { taskId: null, transport: 'declined', terminal: null } })),
    { closed: true, survivors: [] },
  );
});

test('ambiguous transport retains its pending binding until a terminal join, without advancing or deleting inputs', async (t) => {
  const f = await fixture(t);
  const a = await f.next();
  const taskId = await f.bind(a);
  ok(await f.write(a));
  const stopped = ok(await f.call('accept', { taskId, transport: 'ambiguous', terminal: null }));
  assert.equal(stopped.site, 'pass-stop');
  assert.equal(f.state().pending.taskId, taskId);
  assert.deepEqual(ok(await f.call('close')), { closed: false, survivors: [f.directory] });
  error(await f.write(a), 'PASS_STOPPED');
  assert.equal((await f.next()).site, 'pass-stop');
  const joined = ok(await f.call('accept', { taskId, transport: 'completed', terminal: 'DONE' }));
  assert.equal(joined.site, 'pass-stop');
  assert.equal(f.state().dispatches, 1);
  assert.deepEqual(ok(await f.call('close')), { closed: true, survivors: [] });
});

test('both batch integrations escalate a changed plan beyond the queue reader’s forecast', async (t) => {
  const f = await fixture(t);
  const first = await until(f, (a) => a.phase === 'batch-first');
  await f.complete(first, { ...defaults(first), queue: [decision('first', 'S-BAT')] });
  await f.complete(await f.next());
  const firstWriter = await f.next();
  assert.equal(firstWriter.phase, 'batch-first-integration');
  await f.complete(firstWriter, { changed: '\n## Authentication\nFirst change.\n' });
  const firstLadder = await f.next();
  assert.equal(firstLadder.phase, 'ladder-first');
  assert.equal(f.state().ladder, 'full');
  await f.complete(firstLadder);

  const second = await f.next();
  assert.equal(second.phase, 'batch-second');
  await f.complete(second, {
    ...defaults(second),
    queue: [decision('critical', 'S-BAT')],
    findings: [finding('critical', 'critical')],
    ladder: 'scoped',
  });
  await f.complete(await f.next());
  const secondWriter = await f.next();
  assert.equal(secondWriter.phase, 'batch-second-integration');
  await f.complete(secondWriter, { changed: '\n## Persistence\nSecond change.\n' });
  const secondLadder = await f.next();
  assert.equal(secondLadder.phase, 'ladder-second');
  assert.equal(f.state().ladder, 'full');
});

test('the second batch reader can discover a new Critical point without a first ladder judgment', async (t) => {
  const f = await fixture(t);
  const second = await until(f, (a) => a.phase === 'batch-second');
  assert.ok(!f.calls.some((a) => a.phase === 'ladder-first'));
  await f.complete(second, {
    ...defaults(second),
    queue: [decision('critical', 'S-BAT')],
    findings: [finding('critical', 'critical')],
    ladder: 'scoped',
  });
  const score = await f.next();
  assert.equal(score.site, 'flat-score');
  await f.complete(score);
  const ladder = await until(f, (a) => a.phase === 'ladder-second');
  await f.complete(ladder);
  await until(f, (a) => a.site === 'complete');
  assert.equal(f.calls.filter((a) => a.phase === 'ladder-second').length, 1);
  assert.ok(f.calls.some((a) => a.phase === 'deep'));
  assert.equal(f.state().queueCount, 4);
});

test('the second batch reader admits a new required dependency finding at its default severity', async (t) => {
  const f = await fixture(t);
  const second = await until(f, (a) => a.phase === 'batch-second');
  const marked = {
    ...finding('dependency', 'important'),
    problem: 'Needs a new required dependency (only dependency-free options) to proceed.',
  };
  const result = await f.complete(second, {
    ...defaults(second),
    queue: [decision('dependency', 'S-BAT')],
    findings: [marked],
    ladder: 'scoped',
  });
  assert.notEqual(result.code, 'SECOND_BATCH_SCOPE');
  assert.equal((await f.next()).site, 'flat-score');
});

test('the second batch reader still rejects an unmarked non-critical finding', async (t) => {
  const f = await fixture(t);
  const second = await until(f, (a) => a.phase === 'batch-second');
  const taskId = await f.bind(second);
  ok(
    await f.write(second, {
      ...defaults(second),
      queue: [decision('plain', 'S-BAT')],
      findings: [finding('plain', 'important')],
      ladder: 'scoped',
    }),
  );
  const result = await f.call('accept', { taskId, transport: 'completed', terminal: 'DONE' });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'SECOND_BATCH_SCOPE');
});

test('scoring ABORT becomes an unretried blocker while a queue-reader ABORT stops before draft', async (t) => {
  const f = await fixture(t);
  const clarify = await until(f, (a) => a.site === 'flat-clarify');
  await f.complete(clarify, { ...defaults(clarify), queue: [decision()] });
  const score = await f.next();
  const result = await f.complete(score, undefined, 'ABORT: SCORING_UNAVAILABLE');
  assert.equal(result.progress, 'blocked');
  assert.equal(result.remainingBudget, 3);
  assert.equal(f.state().entries[0].scoreAttempts, 1);
  assert.equal(f.state().entries[0].result.blocker, 'scoring-failure');
  await until(f, (a) => a.site === 'complete');
  assert.ok(f.calls.some((a) => a.phase === 'deep'));
  const reader = await fixture(t);
  const queue = await until(reader, (a) => a.site === 'flat-clarify');
  assert.equal(
    (await reader.complete(queue, undefined, 'ABORT: CONTEXT_UNAVAILABLE')).site,
    'pass-stop',
  );
  assert.ok(!existsSync(reader.plan));
});
