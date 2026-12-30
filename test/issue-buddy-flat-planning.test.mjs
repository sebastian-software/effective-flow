import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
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
import { LABELS } from '../src/scripts/review-report-render.mjs';
import {
  checked,
  collect,
  createWorld,
  issue,
  NOW,
  planText,
  record,
  release,
  report,
} from './fixtures/issue-buddy/world.mjs';
import { passRecordPath } from './support/planning-check-fixtures.mjs';

const ISSUE = 837;
const PLAN_FILE = `docs/plan/2026-10-19-issue-${ISSUE}-fixture.md`;
const MARKER = 'ZEBRA-MARKER-4711';
const ISSUE_BODY = 'The invented export route reads\nfiles outside its own directory.';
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
// An invented weakness in existing code; the marker is in every free text of it.
function weakness(extra = {}) {
  return {
    file: 'src/demo/export.mjs:12',
    entryPoint: `GET /demo/export ${MARKER}`,
    effectClass: 'path',
    title: `Invented weakness ${MARKER}`,
    problem: `The invented export route joins the file name. ${MARKER}`,
    evidence: `Line 12 joins the parameter. ${MARKER}`,
    severity: 'important',
    correction: `Resolve the name against the export directory. ${MARKER}`,
    ...extra,
  };
}
function named(extra = {}) {
  return {
    outcome: 'named',
    issueQuote: { source: 'body', text: 'invented export route reads files outside' },
    planQuote: 'The fixture works.',
    finding: weakness(),
    ...extra,
  };
}
const UNFOUND_QUOTE = { source: 'body', text: 'an invented sentence that nobody wrote' };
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
  if (a.site === 'flat-weakness-check') return { outcome: 'none' };
  if (a.site === 'flat-context')
    return { context: ['Verified base.txt.'], unresolved: [], existingWeakness: null };
  if (a.site === 'flat-clarify')
    return {
      findings: [],
      queue: [],
      continuation: { applies: false, draftable: true, triggerInputs: [] },
      outcome: 'complete',
      existingWeakness: null,
    };
  if (a.site === 'flat-seal-queue')
    return { findings: [], queue: [], ladder: 'none', existingWeakness: null };
  if (['flat-score', 'flat-tie-rescore'].includes(a.site)) return scores();
  const specialist = a.site.startsWith('flat-specialist-');
  return {
    findings: [],
    existingWeakness: null,
    checkedScope: 'Checked the bound artifact.',
    outcome: 'complete',
    ...(!specialist ? { specialists: [] } : {}),
    ...(a.phase === 'continuation' && !specialist ? { recommendation: 'continue' } : {}),
  };
}
// A real open pass with the issue's claim and its planning worktree. `root` is the main checkout
// with the runtime state, `tree` the planning worktree the leaves work in.
async function fixture(
  t,
  { budget = 3, scored = true, language = 'en', provider = 'github', planDirectory = true } = {},
) {
  // The Gitea repository is private: its public proof is an anonymous `curl` the fixture has not.
  const visibility = provider === 'github' ? 'public' : 'private';
  const issues = [{ ...issue(ISSUE), body: ISSUE_BODY }];
  const world = createWorld(t, { issues, provider, visibility });
  const { root } = world;
  const { passId } = checked(await world.buddy('pass-open', { delegationRoute: 't3-delegate' }));
  const collected = await collect(world, passId, { repositoryVisibility: visibility });
  const { baseOid, eligible } = collected;
  const tree = path.join(world.container, 'planning');
  world.git(root, 'worktree', 'add', '-q', '-b', `issue-planning/${passId}`, tree, baseOid);
  if (planDirectory) mkdirSync(path.join(tree, 'docs', 'plan'), { recursive: true });
  const passPath = passRecordPath(root, passId);
  const readPass = () => JSON.parse(readFileSync(passPath, 'utf8'));
  writeFileSync(
    passPath,
    JSON.stringify({
      ...readPass(),
      acquiredAt: ACQUIRED,
      pid: process.pid,
      pidStartTime: 1,
      hostname: 'flat-test-host',
    }),
  );
  const base = { runtimeRoot: root, passId, issue: ISSUE };
  const deps = { runner: world.runner };
  const f = {
    world,
    collected,
    root,
    tree,
    directory: path.join(world.runtime, 'flat-planning', passId, String(ISSUE)),
    review: path.join(root, '.effective-flow', 'review'),
    base,
    readPass,
    passPath,
    trustedTextPath: eligible[0].trustedTextPath,
    deps,
    plan: path.join(tree, PLAN_FILE),
    calls: [],
    envelopes: [],
    serial: 0,
  };
  f.call = async (operation, extra = {}, options = {}) => {
    const envelope = await executeOperation(
      operation,
      { ...base, ...extra },
      { ...deps, ...options },
    );
    f.envelopes.push(envelope);
    return envelope;
  };
  // The answer Issue Buddy reads after the schedule, for the plan on disk or without one.
  f.check = async () => {
    const bound = existsSync(f.plan)
      ? { planFile: PLAN_FILE, blobOid: world.git(tree, 'hash-object', '--', f.plan) }
      : {};
    return checked(await world.buddy('planning-check-read', { passId, issue: ISSUE, ...bound }));
  };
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
      if (a.site === 'flat-draft') writeFileSync(f.plan, planText(ISSUE));
      else if (!a.phase.startsWith('batch-') || payload.changed)
        appendFileSync(f.plan, payload.changed ?? `\n${a.phase}\n`);
    } else if (terminal === 'DONE') ok(await f.write(a, payload));
    const result = ok(await f.call('accept', { taskId, transport: 'completed', terminal }));
    safe(result);
    return result;
  };
  ok(
    await f.call('open', {
      executionRoot: tree,
      planningRoot: path.join(tree, 'docs', 'plan'),
      scored,
      budget,
      continuationAuthority: 'continue',
      language,
      invocationPrefix: '/effective-flow',
    }),
  );
  return f;
}
async function until(f, predicate, choose = () => undefined) {
  for (let safety = 0; safety < 250; safety++) {
    const a = await f.next();
    if (predicate(a)) return a;
    assert.ok(
      !['complete', 'pass-stop', 'security-stop', 'dispatch-uncertain', 'await-wake'].includes(
        a.site,
      ),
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
      'weakness-check',
    ],
  );
  assert.deepEqual(await f.check(), { state: 'clear' });
  assert.ok(existsSync(f.plan));
  assert.equal(f.state().artifacts.length, 7);
  assert.ok(!f.state().artifacts.some((a) => /flat-(draft|integrate)/.test(a.name)));
  assert.deepEqual(ok(await f.call('close')), { closed: true, survivors: [] });
  assert.ok(!existsSync(f.directory));
  assert.ok(existsSync(f.plan));
});

test('the draft writer may create a missing plan directory', async (t) => {
  const f = await fixture(t, { scored: false, budget: 0, planDirectory: false });
  const draft = await until(f, (a) => a.site === 'flat-draft');
  assert.ok(!existsSync(path.dirname(f.plan)));
  mkdirSync(path.dirname(f.plan), { recursive: true });
  await f.complete(draft);
  assert.equal((await until(f, (a) => a.site === 'complete')).progress, 'complete');
  assert.deepEqual(await f.check(), { state: 'clear' });
});

test('finite schedule reaches all six judgment groups, three fixed specialists each and both ladders', async (t) => {
  const budget = 1;
  const f = await fixture(t, { budget });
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
    // Every retry the helper grants: one bad score, a tie, a duplicate rescore, a refused quote.
    if (a.site === 'flat-clarify' && a.attempt === 1) p.queue = [decision()];
    if (a.site === 'flat-score') return a.attempt === 1 ? { scores: [] } : scores(8, 8);
    if (a.site === 'flat-tie-rescore') return a.attempt === 1 ? scores(7, 7) : scores(7, 6);
    if (a.site === 'flat-weakness-check' && a.attempt === 1)
      return named({ issueQuote: UNFOUND_QUOTE });
    return p;
  };
  await until(f, (a) => a.site === 'complete', choose);
  const { queueItems } = f.state();
  assert.equal(queueItems, 1);
  assert.equal(f.calls.length, 39 + budget + 4 * queueItems, 'the bound is reached, not passed');
  assert.equal(f.state().dispatches, f.calls.length);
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
  assert.equal(f.state().queueCount, 4 + budget);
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
  writeFileSync(path.join(f.tree, 'docs', 'plan', 'extra.md'), '# Other\n');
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
    if (kind === 'tracked') appendFileSync(path.join(f.tree, 'README.md'), 'Unexpected');
    else if (kind === 'ignored') {
      appendFileSync(path.join(f.root, '.git', 'info', 'exclude'), '\nignored.tmp\n');
      writeFileSync(path.join(f.tree, 'ignored.tmp'), 'Unexpected ignored output');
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

// ---------------------------------------------------------------------------------------------
// A weakness in existing code

const DONE = { transport: 'completed', terminal: 'DONE' };
const weaknessCheck = (a) => a.phase === 'weakness-check';
const reporting = (a, extra) => ({ ...defaults(a), existingWeakness: weakness(extra) });

// The marker is in the local report alone: in no other runtime file, in no file of the planning
// worktree and in no envelope, errors included.
function onlyIn(f, reportPath) {
  for (const directory of [path.join(f.root, '.effective-flow'), path.join(f.tree, 'docs')])
    for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
      const target = path.join(entry.parentPath, entry.name);
      if (entry.isFile() && target !== reportPath)
        assert.ok(!readFileSync(target, 'utf8').includes(MARKER), target);
    }
  assert.ok(!JSON.stringify(f.envelopes).includes(MARKER));
  if (reportPath) assert.ok(readFileSync(reportPath, 'utf8').includes(MARKER));
}
function securityStop(projection) {
  safe(projection);
  assert.deepEqual(
    [projection.phase, projection.site, projection.progress],
    ['stopped', 'security-stop', 'abort'],
  );
}

// Invariant: whichever leaf reports the weakness, nothing is dispatched after it, the finding is
// only in the report, and the schedule still closes completely.
for (const [name, language, options, choose, predicate] of [
  ['context', 'de', {}, undefined, (a) => a.site === 'flat-context'],
  ['clarification', 'en', {}, undefined, (a) => a.site === 'flat-clarify'],
  ['judgment', 'en', { scored: false, budget: 0 }, undefined, (a) => a.site === 'flat-gap'],
  [
    'specialist',
    'en',
    { scored: false, budget: 0 },
    (a) => (a.site === 'flat-gap' ? { ...defaults(a), specialists: ['effective-web'] } : undefined),
    (a) => a.site === 'flat-specialist-web',
  ],
  ['queue', 'de', {}, undefined, (a) => a.site === 'flat-seal-queue'],
])
  test(`a weakness reported by the ${name} leaf ends the schedule with a ${language} report`, async (t) => {
    const f = await fixture(t, { ...options, language });
    const a = await until(f, predicate, choose);
    const taskId = await f.bind(a);
    ok(await f.write(a, reporting(a)));
    const stored = JSON.parse(readFileSync(path.join(f.directory, f.name(a)), 'utf8'));
    assert.equal(stored.payload, 'stopped');
    const { dispatches } = f.state();
    securityStop(ok(await f.call('accept', { taskId, ...DONE })));
    securityStop(await f.next());
    assert.equal(f.state().dispatches, dispatches);
    const { state, reportPath, findingId } = await f.check();
    assert.deepEqual([state, findingId], ['stopped', 'R-0000001']);
    assert.ok(readFileSync(reportPath, 'utf8').startsWith(`# ${LABELS[language].title}\n`));
    onlyIn(f, reportPath);
    assert.deepEqual(ok(await f.call('close')), { closed: true, survivors: [] });
    assert.ok(!existsSync(f.directory));
    assert.deepEqual(await f.check(), { state, reportPath, findingId }, 'close keeps the stop');
  });

// Invariant: the stop in the pass record outranks the leaf's last line, the transport and every
// identity check that follows the report.
test('a reported weakness outlives an aborted, ambiguous or tampered return', async (t) => {
  for (const [spoil, wake, released] of [
    [undefined, { transport: 'completed', terminal: 'ABORT: LEAF_FAILED' }, true],
    [undefined, { transport: 'completed', terminal: 'No constant last line' }, false],
    [undefined, { transport: 'ambiguous', terminal: null }, false],
    [undefined, { transport: 'unavailable', terminal: null }, false],
    [(f) => appendFileSync(path.join(f.tree, 'README.md'), 'Unexpected'), DONE, true],
    [(f, a) => writeFileSync(path.join(f.directory, f.name(a)), '{}'), DONE, true],
    [(f) => writeFileSync(f.trustedTextPath, '{}'), DONE, true],
  ]) {
    const f = await fixture(t);
    const a = await f.next();
    const taskId = await f.bind(a);
    ok(await f.write(a, reporting(a)));
    spoil?.(f, a);
    securityStop(ok(await f.call('accept', { taskId, ...wake })));
    securityStop(await f.next());
    assert.equal(f.state().pending === null, released);
    onlyIn(f, (await f.check()).reportPath);
    if (released) continue;
    assert.equal(ok(await f.call('close')).closed, false, 'an unproven end keeps the dispatch');
    assert.deepEqual(
      ok(await f.call('close', { join: { taskId, transport: 'cancelled', terminal: null } })),
      { closed: true, survivors: [] },
    );
  }
});

// Invariant: `next` ends the schedule even while the reporting leaf still runs, and a wake of
// another task releases nothing.
test('a stop ends the schedule before the wake of its leaf', async (t) => {
  const f = await fixture(t);
  const a = await f.next();
  const taskId = await f.bind(a);
  ok(await f.write(a, reporting(a)));
  securityStop(await f.next());
  securityStop(ok(await f.call('accept', { taskId: 'foreign', ...DONE })));
  assert.equal(f.state().pending.taskId, taskId);
  securityStop(ok(await f.call('accept', { taskId, ...DONE })));
  assert.equal(f.state().pending, null);
});

// Invariant: a leaf that reports after its transport was given up on, or after its own first
// result, still stops the issue.
test('a late or second report still records the stop', async (t) => {
  const late = await fixture(t);
  let a = await late.next();
  let taskId = await late.bind(a);
  assert.equal(
    ok(await late.call('accept', { taskId, transport: 'ambiguous', terminal: null })).site,
    'pass-stop',
  );
  ok(await late.write(a, reporting(a)));
  securityStop(await late.next());
  const second = await fixture(t);
  a = await second.next();
  taskId = await second.bind(a);
  ok(await second.write(a));
  ok(await second.write(a, reporting(a)));
  securityStop(ok(await second.call('accept', { taskId, ...DONE })));
  onlyIn(second, (await second.check()).reportPath);
});

// Invariant: a finding counts whatever else is wrong with the payload; without a valid finding the
// field is mandatory and the leaf may correct its call.
test('a malformed payload loses no finding and stores nothing else', async (t) => {
  const f = await fixture(t);
  const a = await f.next();
  await f.bind(a);
  const { existingWeakness: _absent, ...incomplete } = defaults(a);
  // A value that carries no finding is a plain mistake for `null`.
  const empty = ['none', ' None\n', 'NULL', '', ' ', false, {}, []].map((value) => ({
    ...defaults(a),
    existingWeakness: value,
  }));
  for (const payload of [incomplete, 'stopped', ...empty])
    error(await f.write(a, payload), 'SCHEMA_INVALID');
  assert.equal(f.state().pending.unrecordedWeakness, false);
  for (const payload of [
    { ...defaults(a), existingWeakness: MARKER },
    reporting(a, { effectClass: MARKER }),
    reporting(a, { [MARKER]: 'x' }),
    // A later result without the finding does not take the report back.
    defaults(a),
    ...empty,
  ])
    error(await f.write(a, payload), 'INVALID_FINDING');
  assert.equal(f.state().pending.unrecordedWeakness, true);
  assert.deepEqual(await f.check(), { state: 'missing' });
  onlyIn(f, null);
  ok(await f.write(a, { unexpected: MARKER, existingWeakness: weakness() }));
  securityStop(await f.next());
  onlyIn(f, (await f.check()).reportPath);
});

// Invariant: a weakness reported in an invalid form ends the pass when its leaf ends without a
// stored stop, in a judgment, whose abort alone lets the schedule go on, and in the check.
test('an invalid finding ends the pass when its leaf gives up', async (t) => {
  const f = await fixture(t, { scored: false, budget: 0 });
  const gap = await until(f, (a) => a.site === 'flat-gap');
  let taskId = await f.bind(gap);
  error(await f.write(gap, reporting(gap, { title: `a\n${MARKER}` })), 'INVALID_FINDING');
  const ended = ok(
    await f.call('accept', { taskId, transport: 'completed', terminal: 'ABORT: INVALID_FINDING' }),
  );
  assert.deepEqual([ended.site, ended.progress], ['pass-stop', 'abort']);
  assert.equal((await f.next()).site, 'pass-stop');
  assert.deepEqual(await f.check(), { state: 'missing' });
  onlyIn(f, null);
  assert.deepEqual(ok(await f.call('close')), { closed: true, survivors: [] });

  for (const outcome of ['found', 'named']) {
    const g = await fixture(t, { scored: false, budget: 0 });
    const check = await until(g, weaknessCheck);
    taskId = await g.bind(check);
    const broken = weakness({ severity: MARKER });
    const payload = outcome === 'found' ? { outcome, finding: broken } : named({ finding: broken });
    error(await g.write(check, payload), 'INVALID_FINDING');
    error(await g.write(check), 'INVALID_FINDING');
    if (outcome === 'named') {
      // The corrected exception resolves the report.
      ok(await g.write(check, named()));
      assert.equal(ok(await g.call('accept', { taskId, ...DONE })).site, 'complete');
      assert.deepEqual(await g.check(), { state: 'clear' });
    } else {
      assert.equal(ok(await g.call('accept', { taskId, ...DONE })).site, 'pass-stop');
      assert.deepEqual(await g.check(), { state: 'missing' });
    }
    onlyIn(g, null);
  }
});

// Invariant: a value that carries no finding is no report, so its leaf may correct it to `null`.
test('a value without a finding is corrected to null', async (t) => {
  const f = await fixture(t);
  const a = await f.next();
  const taskId = await f.bind(a);
  error(await f.write(a, { ...defaults(a), existingWeakness: 'none' }), 'SCHEMA_INVALID');
  ok(await f.write(a));
  assert.notEqual(ok(await f.call('accept', { taskId, ...DONE })).phase, 'stopped');
});

// Invariant: a leaf that saw a weakness and could not record it ends the pass from every site,
// whatever it stored before.
test('a leaf that could not record its weakness ends the pass', async (t) => {
  const terminal = 'ABORT: WEAKNESS_NOT_RECORDED';
  for (const [site, stored] of [
    ['flat-context', false],
    ['flat-draft', false],
    ['flat-gap', true],
    ['flat-weakness-check', false],
    ['flat-weakness-check', true],
  ]) {
    const f = await fixture(t, { scored: false, budget: 0 });
    const a = await until(f, (next) => next.site === site);
    const taskId = await f.bind(a);
    if (stored) ok(await f.write(a));
    const ended = ok(await f.call('accept', { taskId, transport: 'completed', terminal }));
    assert.deepEqual([ended.site, ended.progress], ['pass-stop', 'abort'], site);
    assert.equal(f.state().stopCode, 'SECURITY_STOP_NOT_STORED');
    assert.equal((await f.next()).site, 'pass-stop');
    assert.deepEqual(ok(await f.call('close')), { closed: true, survivors: [] });
  }
});

// Invariant: an invalid report after a passed check is marked before the stored result refuses the
// call, and the mark ends the pass.
test('an unrecorded weakness wins over a passed check', async (t) => {
  const broken = { outcome: 'found', finding: weakness({ severity: MARKER }) };
  const f = await fixture(t, { scored: false, budget: 0 });
  const a = await until(f, weaknessCheck);
  const taskId = await f.bind(a);
  ok(await f.write(a));
  error(await f.write(a), 'ARTIFACT_EXISTS');
  error(await f.write(a, broken), 'INVALID_FINDING');
  error(await f.write(a), 'INVALID_FINDING');
  assert.equal((await f.next()).site, 'await-wake');
  assert.equal(ok(await f.call('accept', { taskId, ...DONE })).site, 'pass-stop');
  assert.equal((await f.next()).site, 'pass-stop');
  assert.deepEqual(await f.check(), { state: 'clear' });
  onlyIn(f, null);
  assert.deepEqual(ok(await f.call('close')), { closed: true, survivors: [] });
});

// Invariant: `close` never ends a schedule cleanly over a weakness that was not recorded. It stops
// the schedule and refuses; the stopped schedule can be closed.
test('close refuses an unrecorded weakness that no accept has seen', async (t) => {
  const broken = { outcome: 'found', finding: weakness({ severity: MARKER }) };
  for (const [payload, end] of [
    [broken, DONE],
    [broken, { transport: 'cancelled', terminal: null }],
    [undefined, { transport: 'completed', terminal: 'ABORT: WEAKNESS_NOT_RECORDED' }],
  ]) {
    const f = await fixture(t, { scored: false, budget: 0 });
    const a = await until(f, weaknessCheck);
    const join = { taskId: await f.bind(a), ...end };
    ok(await f.write(a));
    if (payload) error(await f.write(a, payload), 'INVALID_FINDING');
    error(await f.call('close', { join }), 'SECURITY_STOP_NOT_STORED');
    assert.equal((await f.next()).site, 'pass-stop');
    onlyIn(f, null);
    assert.deepEqual(ok(await f.call('close', { join })), { closed: true, survivors: [] });
  }
});

// Invariant: a stop that cannot be stored ends the schedule and leaves no result; the same leaf may
// still store it.
test('an unstorable stop ends the pass instead of the finding getting lost', async (t) => {
  const f = await fixture(t);
  const a = await f.next();
  await f.bind(a);
  const record = readFileSync(f.passPath, 'utf8');
  writeFileSync(f.passPath, JSON.stringify({ ...f.readPass(), claims: [] }));
  error(await f.write(a, reporting(a)), 'SECURITY_STOP_NOT_STORED');
  writeFileSync(f.passPath, record);
  assert.ok(!existsSync(path.join(f.directory, f.name(a))));
  assert.equal((await f.next()).site, 'pass-stop');
  assert.deepEqual(await f.check(), { state: 'missing' });
  onlyIn(f, null);
  ok(await f.write(a, reporting(a)));
  securityStop(await f.next());
});

// Invariant: a stop without a report stands, and the schedule names it like any other.
test('an unwritable review directory leaves the stop without a report', async (t) => {
  const f = await fixture(t);
  writeFileSync(f.review, 'not a directory');
  const a = await f.next();
  const taskId = await f.bind(a);
  ok(await f.write(a, reporting(a)));
  securityStop(ok(await f.call('accept', { taskId, ...DONE })));
  assert.deepEqual(await f.check(), { state: 'stopped', reportPath: null, findingId: null });
  onlyIn(f, null);
});

// Invariant: a report that failed once is completed by the same call.
test('a report that fails once is written by the repeated record', async (t) => {
  const f = await fixture(t);
  const a = await f.next();
  await f.bind(a);
  let failures = 0;
  const reportDeps = {
    runner: (call) => {
      if (failures++ === 0) throw new Error(`fails once ${MARKER}`);
      return f.world.runner(call);
    },
  };
  const input = { assignment: f.assignment(a), payload: reporting(a) };
  ok(await f.call('write-findings', input, { reportDeps }));
  assert.ok(failures > 1);
  const { reportPath, findingId } = await f.check();
  assert.equal(findingId, 'R-0000001');
  onlyIn(f, reportPath);
});

// Invariant: a helper killed between the stop and the result file leaves the stop in the pass record
// and its checkpoint lock. Every operation but `prune` stays refused, so the pass ends there.
test('a crash between the stop and the result file keeps the stop and the lock until prune', async (t) => {
  const core = new URL('../src/scripts/issue-buddy-flat-planning-core.mjs', import.meta.url);
  const runner = new URL('../src/scripts/process-runner.mjs', import.meta.url);
  const program = `
    import { readFileSync } from 'node:fs';
    import { executeOperation } from ${JSON.stringify(core.href)};
    import { createProcessRunner } from ${JSON.stringify(runner.href)};
    await executeOperation('write-findings', JSON.parse(readFileSync(0, 'utf8')), {
      runner: createProcessRunner(),
      reportDeps: { runner: () => process.kill(process.pid, 'SIGKILL') },
    });`;
  const f = await fixture(t);
  const a = await f.next();
  const taskId = await f.bind(a);
  const crashed = spawnSync(process.execPath, ['--input-type=module', '-e', program], {
    input: JSON.stringify({ ...f.base, assignment: f.assignment(a), payload: reporting(a) }),
  });
  assert.equal(crashed.signal, 'SIGKILL', String(crashed.stderr));
  const join = { taskId, ...DONE };
  error(await f.write(a, reporting(a)), 'LOCKED');
  error(await f.call('accept', join), 'LOCKED');
  error(await f.call('next'), 'LOCKED');
  error(await f.call('close', { join }), 'LOCKED');
  assert.ok(!existsSync(path.join(f.directory, f.name(a))));
  const stop = { state: 'stopped', reportPath: null, findingId: null };
  assert.deepEqual(await f.check(), stop);
  assert.deepEqual(f.world.state().creates, []);
  assert.equal(
    f.world.git(f.world.bare, 'for-each-ref', '--format=%(refname)', 'refs/heads'),
    'refs/heads/main',
  );
  onlyIn(f, null);
  const prune = (hours) =>
    f.call(
      'prune',
      { acquiredAt: ACQUIRED, confirmStale: true, join },
      { clock: () => Date.parse(ACQUIRED) + hours * 60 * 60 * 1000 },
    );
  error(await prune(1), 'PRUNE_PROOF_REFUSED');
  assert.deepEqual(ok(await prune(3)), { closed: true, survivors: [] });
  assert.ok(!existsSync(f.directory));
  assert.deepEqual(await f.check(), stop);
});

// Invariant: a checkpoint of a build without the weakness check can be cleaned up but never
// continued, and only when all of its new fields are absent.
test('close and prune remove an earlier checkpoint, which no other operation accepts', async (t) => {
  for (const operation of ['close', 'prune']) {
    const f = await fixture(t);
    const a = await f.next();
    await f.complete(a);
    const checkpoint = path.join(f.directory, 'checkpoint.json');
    const artifact = path.join(f.directory, f.name(a));
    const { weaknessAttempt: _attempt, ...earlier } = f.state();
    writeFileSync(checkpoint, JSON.stringify(earlier));
    const cleanup = () =>
      f.call(operation, operation === 'prune' ? { acquiredAt: ACQUIRED, confirmStale: true } : {}, {
        clock: () => Date.parse(ACQUIRED) + 3 * 60 * 60 * 1000,
      });
    error(await cleanup(), 'SCHEMA_INVALID');
    const { language: _language, invocationPrefix: _prefix, ...binding } = earlier.binding;
    const bytes = JSON.stringify({ ...JSON.parse(readFileSync(artifact, 'utf8')), binding });
    writeFileSync(artifact, bytes);
    earlier.binding = binding;
    earlier.artifacts[0].ref.sha256 = createHash('sha256').update(bytes).digest('hex');
    writeFileSync(checkpoint, JSON.stringify(earlier));
    error(await f.call('next'), 'SCHEMA_INVALID');
    error(await f.call('accept', { taskId: 'task-1', ...DONE }), 'SCHEMA_INVALID');
    assert.deepEqual(f.state(), earlier);
    assert.deepEqual(ok(await cleanup()), { closed: true, survivors: [] });
    assert.ok(!existsSync(f.directory));
  }
});

// Invariant: only a leaf that can report a weakness gets the issue text, with the identity the
// pass bound; the check gets it and the plan, and no judgment.
test('reading and judging leaves receive the bound issue text', async (t) => {
  const f = await fixture(t);
  const seen = new Map();
  const read = async (a) => ok(await f.call('read-assignment', { assignment: f.assignment(a) }));
  for (;;) {
    const a = await f.next();
    if (a.site === 'complete') break;
    seen.set(a.site, await read(a));
    await f.complete(
      a,
      a.site === 'flat-clarify' && a.attempt === 1
        ? { ...defaults(a), queue: [decision()] }
        : defaults(a),
    );
  }
  for (const [site, input] of seen) {
    const without = ['flat-draft', 'flat-integrate', 'flat-score'].includes(site);
    assert.equal(input.trustedText?.path, without ? undefined : f.trustedTextPath, site);
  }
  assert.deepEqual(Object.keys(seen.get('flat-weakness-check')), [
    'plan',
    'artifacts',
    'trustedText',
  ]);
  assert.deepEqual(seen.get('flat-weakness-check').artifacts, []);
  assert.deepEqual(Object.keys(seen.get('flat-context').trustedText), [
    'path',
    'dev',
    'ino',
    'sha256',
  ]);
});

test('open requires the report language and the invocation prefix', async (t) => {
  const f = await fixture(t);
  ok(await f.call('close'));
  const input = {
    executionRoot: f.tree,
    planningRoot: path.join(f.tree, 'docs', 'plan'),
    scored: false,
    budget: 0,
    continuationAuthority: 'continue',
    language: 'de',
    invocationPrefix: '$effective-flow',
  };
  for (const extra of [
    { language: undefined },
    { language: 'fr' },
    { invocationPrefix: 'other' },
    { invocationPrefix: undefined },
  ])
    error(await f.call('open', { ...input, ...extra }), 'SCHEMA_INVALID');
  ok(await f.call('open', input));
  const { language, invocationPrefix } = f.state().binding;
  assert.deepEqual([language, invocationPrefix], ['de', '$effective-flow']);
});

// Invariant: `complete` needs a recorded check of the bound plan. A leaf's last line alone, or two
// failed attempts, never reach it.
test('an aborted or empty check is asked once more and then ends the pass without a check', async (t) => {
  const f = await fixture(t, { scored: false, budget: 0 });
  const first = await until(f, weaknessCheck);
  assert.deepEqual([first.site, first.attempt], ['flat-weakness-check', 1]);
  let taskId = await f.bind(first);
  error(await f.write(first, { outcome: 'none', note: MARKER }), 'SCHEMA_INVALID');
  error(await f.write(first, named({ issueQuote: MARKER })), 'SCHEMA_INVALID');
  assert.equal(ok(await f.call('accept', { taskId, ...DONE })).phase, 'weakness-check');
  assert.equal(f.state().weaknessAttempt, 2);
  const second = await f.next();
  assert.equal(second.attempt, 2);
  const stopped = await f.complete(second, undefined, 'ABORT: CHECK_UNAVAILABLE');
  assert.deepEqual([stopped.site, stopped.progress], ['pass-stop', 'abort']);
  assert.equal((await f.next()).site, 'pass-stop');
  assert.deepEqual(await f.check(), { state: 'missing' });
  onlyIn(f, null);
});

// Invariant: the check binds the plan like every phase, and a result the pass record does not back
// completes nothing.
test('the check refuses a changed plan, an unrecorded result and a foreign worktree', async (t) => {
  const changed = await fixture(t, { scored: false, budget: 0 });
  let a = await until(changed, weaknessCheck);
  let taskId = await changed.bind(a);
  // The check cannot be recorded from another branch; the leaf may repeat its call.
  const branch = `issue-planning/${changed.base.passId}`;
  changed.world.git(changed.tree, 'branch', '-m', branch, 'renamed');
  error(await changed.write(a), 'CHECK_NOT_RECORDED');
  changed.world.git(changed.tree, 'branch', '-m', 'renamed', branch);
  ok(await changed.write(a));
  appendFileSync(changed.plan, '\nUnexpected edit\n');
  error(await changed.call('accept', { taskId, ...DONE }), 'PLAN_IDENTITY');
  assert.equal((await changed.next()).site, 'pass-stop');

  const unbacked = await fixture(t, { scored: false, budget: 0 });
  a = await until(unbacked, weaknessCheck);
  taskId = await unbacked.bind(a);
  ok(await unbacked.write(a));
  const { planningChecks: _checks, ...record } = unbacked.readPass();
  writeFileSync(unbacked.passPath, JSON.stringify(record));
  error(await unbacked.call('accept', { taskId, ...DONE }), 'PASS_IDENTITY');
  assert.equal((await unbacked.next()).site, 'pass-stop');
});

// Invariant: a recorded check completes the schedule only when the end of its leaf is proven, with
// `DONE` or `ABORT`. After an unproven end no late report and no later join leads to `complete`; a
// result that arrives after the return was given up on records nothing.
test('a recorded check completes only with a joined leaf, and a late report changes nothing', async (t) => {
  const joined = await fixture(t, { scored: false, budget: 0 });
  const passed = await until(joined, weaknessCheck);
  const wake = {
    taskId: await joined.bind(passed),
    transport: 'completed',
    terminal: 'ABORT: LEAF_FAILED',
  };
  ok(await joined.write(passed));
  assert.equal(ok(await joined.call('accept', wake)).site, 'complete');
  assert.equal(joined.state().pending, null);
  assert.deepEqual(await joined.check(), { state: 'clear' });
  error(await joined.write(passed), 'ASSIGNMENT_IDENTITY');
  assert.deepEqual(ok(await joined.call('close')), { closed: true, survivors: [] });
  for (const end of [
    { transport: 'completed', terminal: 'No constant last line' },
    { transport: 'ambiguous', terminal: null },
    { transport: 'declined', terminal: null },
    { transport: 'unavailable', terminal: null },
  ]) {
    const f = await fixture(t, { scored: false, budget: 0 });
    const a = await until(f, weaknessCheck);
    const taskId = await f.bind(a);
    ok(await f.write(a));
    assert.equal(ok(await f.call('accept', { taskId, ...end })).site, 'pass-stop');
    const broken = { outcome: 'found', finding: weakness({ severity: MARKER }) };
    error(await f.write(a, broken), 'PASS_STOPPED');
    assert.equal((await f.next()).site, 'pass-stop');
    assert.deepEqual(await f.check(), { state: 'clear' });
    assert.equal(ok(await f.call('close')).closed, false);
    assert.equal(ok(await f.call('accept', { taskId, ...DONE })).site, 'pass-stop');
    onlyIn(f, null);
    assert.deepEqual(ok(await f.call('close')), { closed: true, survivors: [] });
  }
  const late = await fixture(t, { scored: false, budget: 0 });
  const a = await until(late, weaknessCheck);
  const taskId = await late.bind(a);
  const lost = { taskId, transport: 'ambiguous', terminal: null };
  assert.equal(ok(await late.call('accept', lost)).site, 'pass-stop');
  error(await late.write(a), 'PASS_STOPPED');
  assert.deepEqual(await late.check(), { state: 'missing' });
});

// Invariant, on GitHub and on Gitea: a stop of the flat route runs through the steps of Issue Buddy
// to a completed pass with the issue `failed`, and no forge object exists.
for (const provider of ['github', 'forgejo'])
  test(`a flat stop ends in a completed pass without a forge object on ${provider}`, async (t) => {
    const f = await fixture(t, { scored: false, budget: 0, provider });
    const { world, collected } = f;
    const { passId } = f.base;
    const a = await until(f, (next) => next.site === 'flat-gap');
    const taskId = await f.bind(a);
    ok(await f.write(a, reporting(a)));
    securityStop(ok(await f.call('accept', { taskId, ...DONE })));
    const { reportPath } = await f.check();
    assert.deepEqual(ok(await f.call('close')), { closed: true, survivors: [] });
    // The fixture dates the pass after the clock its report uses.
    writeFileSync(f.passPath, JSON.stringify({ ...f.readPass(), acquiredAt: NOW }));
    const info = lstatSync(f.plan);
    const discarded = checked(
      await world.buddy('planning-check-discard', {
        passId,
        issue: ISSUE,
        executionRoot: f.tree,
        planFile: PLAN_FILE,
        identity: { type: 'file', device: info.dev, inode: info.ino, links: 1 },
      }),
    );
    assert.deepEqual(discarded, { issue: ISSUE, discarded: true, alreadyAbsent: false });
    assert.ok(!existsSync(f.plan));
    const verdict = await record(world, passId, collected, { verdict: 'failed' });
    const stored = await report(world, passId, collected, {
      verdicts: [verdict],
      failures: [{ issue: ISSUE, stage: 'planning', code: 'PLANNING_FAILED' }],
    });
    assert.equal(stored.outcome, 'completed');
    assert.deepEqual([world.state().creates, world.state().pulls], [[], []]);
    assert.equal(
      world.git(world.bare, 'for-each-ref', '--format=%(refname)', 'refs/heads'),
      'refs/heads/main',
    );
    assert.ok(!JSON.stringify([stored, world.calls()]).includes(MARKER));
    onlyIn(f, reportPath);
    await release(world, passId);
    assert.ok(existsSync(reportPath));
  });

// Invariant: an accepted exception completes the schedule and leaves no trace of its finding, also
// in the second attempt.
test('a described weakness completes after a refused first quote and keeps no finding', async (t) => {
  const f = await fixture(t, { scored: false, budget: 0 });
  const first = await until(f, weaknessCheck);
  const refused = await f.complete(first, named({ issueQuote: UNFOUND_QUOTE }));
  assert.equal(refused.phase, 'weakness-check');
  assert.deepEqual(await f.check(), { state: 'missing' });
  const second = await f.next();
  assert.equal((await f.complete(second, named())).site, 'complete');
  assert.deepEqual(await f.check(), { state: 'clear' });
  assert.equal(f.readPass().planningChecks[ISSUE].outcome, 'named');
  assert.ok(!existsSync(f.review));
  onlyIn(f, null);
  assert.deepEqual(ok(await f.call('close')), { closed: true, survivors: [] });
});

// Invariant: `found`, and an exception that still cannot be recorded in the second attempt, stop
// the issue with a report.
test('found and a second refused exception are security stops', async (t) => {
  const f = await fixture(t, { scored: false, budget: 0 });
  await f.complete(await until(f, weaknessCheck), named({ planQuote: 'An invented criterion.' }));
  const second = await f.next();
  const taskId = await f.bind(second);
  ok(await f.write(second, named({ issueQuote: UNFOUND_QUOTE })));
  securityStop(ok(await f.call('accept', { taskId, ...DONE })));
  onlyIn(f, (await f.check()).reportPath);
  assert.deepEqual(ok(await f.call('close')), { closed: true, survivors: [] });
  // The same bound plan again: the first attempt finds one, the second names one malformed.
  for (const attempt of [1, 2]) {
    const g = await fixture(t, { scored: false, budget: 0 });
    let a = await until(g, weaknessCheck);
    if (attempt === 2) {
      await g.complete(a, undefined, 'ABORT: CHECK_UNAVAILABLE');
      a = await g.next();
    }
    await g.bind(a);
    const payload =
      attempt === 1 ? { outcome: 'found', finding: weakness() } : named({ issueQuote: MARKER });
    ok(await g.write(a, payload));
    securityStop(await g.next());
    onlyIn(g, (await g.check()).reportPath);
  }
});
