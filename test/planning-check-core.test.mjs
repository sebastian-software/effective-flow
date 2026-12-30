// The planning check of an issue plan: the pure rules, and the three operations of the issue-buddy
// helper against a real repository with a pass, its claims and its planning worktree. Every weakness
// here is invented.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { executeOperation as lint } from '../src/scripts/plan-lint-core.mjs';
import { executeOperation as state } from '../src/scripts/effective-flow-state-core.mjs';
import { executeOperation } from '../src/scripts/issue-buddy-core.mjs';
import {
  PlanningCheckError,
  findingSignature,
  planningCheckState,
  planningChecksValid,
  requireIssueQuote,
  requirePlanQuote,
  securityReportContent,
  validateFinding,
} from '../src/scripts/planning-check-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import { LABELS } from '../src/scripts/review-report-render.mjs';
import {
  PLAN,
  acquire,
  checked,
  collect,
  createWorld,
  issue,
  planText,
  prIdentity,
  publicationInput,
  record,
  release,
  report,
} from './fixtures/issue-buddy/world.mjs';
import { gitBlobOid, passRecordPath } from './support/planning-check-fixtures.mjs';
import { makeRecord } from './support/worktree-fixtures.mjs';

const MARKER = 'ZEBRA-MARKER-4711';
const finding = (extra = {}) => ({
  file: 'src/demo/export.mjs:12',
  entryPoint: `GET /demo/export ${MARKER}`,
  effectClass: 'path',
  title: `Invented weakness ${MARKER}`,
  problem: `The invented export route joins the file name. ${MARKER}`,
  evidence: `Line 12 joins the parameter.\nNo test covers it. ${MARKER}`,
  severity: 'important',
  correction: `Resolve the name against the export directory. ${MARKER}`,
  ...extra,
});

function refusal(code, details) {
  return (error) => {
    assert.ok(error instanceof PlanningCheckError, String(error));
    assert.equal(error.code, code);
    assert.deepEqual(error.details, details);
    assert.ok(!JSON.stringify([error.message, error.details]).includes(MARKER));
    return true;
  };
}

// ---------------------------------------------------------------------------------------------
// Pure rules

test('a finding is validated as a whole and refused by field name only', () => {
  assert.deepEqual(Object.keys(validateFinding(finding())), Object.keys(finding()));
  const { evidence: _evidence, ...incomplete } = finding();
  for (const [value, field] of [
    [null, 'finding'],
    [incomplete, 'finding'],
    [finding({ [MARKER]: 'x' }), 'finding'],
    [finding({ problem: '  ' }), 'problem'],
    [finding({ title: `a\n${MARKER}` }), 'title'],
    [finding({ entryPoint: 'x'.repeat(301) }), 'entryPoint'],
    [finding({ evidence: 'x'.repeat(4001) }), 'evidence'],
    [finding({ correction: 'a\u0000b' }), 'correction'],
    [finding({ problem: '\ud800' }), 'problem'],
    [finding({ effectClass: MARKER }), 'effectClass'],
    [finding({ severity: 'Critical' }), 'severity'],
  ])
    assert.throws(() => validateFinding(value), refusal('INVALID_FINDING', { field }));
});

test('the signature ignores line numbers, case and whitespace, and separates its parts', () => {
  const base = { file: 'src/a.mjs', entryPoint: 'GET /a b', effectClass: 'path' };
  const signature = findingSignature(base);
  assert.equal(
    findingSignature({ ...base, file: './src/a.mjs:12-14', entryPoint: ' get  /A\tb ' }),
    signature,
  );
  for (const other of [{ file: 'src/b.mjs' }, { entryPoint: 'GET /a' }, { effectClass: 'command' }])
    assert.notEqual(findingSignature({ ...base, ...other }), signature);
  assert.notEqual(
    findingSignature({ ...base, file: 'a | b', entryPoint: 'c' }),
    findingSignature({ ...base, file: 'a', entryPoint: 'b | c' }),
  );
});

test('the report content fills every field the finding does not state, in both languages', () => {
  for (const language of ['de', 'en']) {
    const content = securityReportContent({
      language,
      invocationPrefix: '/effective-flow',
      finding: finding(),
    });
    const [entry] = content.findings;
    assert.equal(entry.security, 'external');
    assert.equal(entry.severity, 'Important');
    assert.match(entry.evidenceDigest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(entry.rootCauseSignature, findingSignature(finding()));
  }
});

test('an issue quote must be long enough and literally in the named part', () => {
  const trusted = {
    title: 'Export route accepts foreign paths',
    body: 'The invented export route\r\n  reads files outside its directory.',
    comments: [{ id: 7, author: 'owner', body: 'It happens on every invented request.' }],
  };
  const quote = (source, text, extra = {}) => ({ source, text, ...extra });
  for (const accepted of [
    quote('title', 'Export route accepts foreign'),
    quote('body', 'export route reads files\noutside its directory'),
    quote('comment', 'happens on every  invented request', { commentId: 7 }),
  ])
    assert.doesNotThrow(() => requireIssueQuote(accepted, trusted));
  for (const [value, reason] of [
    [quote('title', '  Export   route  '), 'issue-quote-too-short'],
    [quote('title', 'export route reads files outside'), 'issue-quote-not-found'],
    [quote('body', 'An invented sentence nobody wrote'), 'issue-quote-not-found'],
    [quote('comment', 'happens on every invented request', { commentId: 8 }), 'comment-not-found'],
  ])
    assert.throws(
      () => requireIssueQuote(value, trusted),
      refusal('PLANNING_QUOTE_REFUSED', { quote: 'issue', reason }),
    );
});

test('a plan quote must be one complete acceptance criterion', () => {
  const criteria = (text, heading = 'Acceptance criteria') =>
    `# Plan\n\n## Requirement\n\n- [ ] Not a criterion.\n\n## ${heading}\n\n${text}\n\n## Approach\n\nText.\n`;
  const plan = criteria(
    [
      '- [ ] The export refuses a foreign path,',
      '      and a test proves it.',
      '- [x] A second criterion',
      '  - with a nested part',
      '- [ ] A third one.',
    ].join('\n'),
  );
  for (const quote of [
    'The export refuses a foreign path, and a test proves it.',
    '- [ ] The export refuses a\nforeign path, and a test proves it.',
    'A second criterion - with a nested part',
  ])
    assert.doesNotThrow(() => requirePlanQuote(quote, plan));
  assert.doesNotThrow(() =>
    requirePlanQuote(
      'Der Export lehnt ab.',
      criteria('- [ ] Der Export lehnt ab.', 'Akzeptanzkriterien'),
    ),
  );
  for (const [quote, text, reason] of [
    ['The export refuses a foreign path,', plan, 'plan-quote-not-found'],
    ['Not a criterion.', plan, 'plan-quote-not-found'],
    ['', plan, 'plan-quote-not-found'],
    ['Anything', criteria('No list here.'), 'criteria-missing'],
    ['Anything', '# Plan\n', 'criteria-missing'],
  ])
    assert.throws(
      () => requirePlanQuote(quote, text),
      refusal('PLANNING_QUOTE_REFUSED', { quote: 'plan', reason }),
    );
});

test('the stored checks have closed shapes and one state each', () => {
  const passed = {
    outcome: 'none',
    planFile: PLAN,
    blobOid: 'a'.repeat(40),
    recordedAt: '2026-10-19T12:00:00.000Z',
  };
  const stop = {
    outcome: 'found',
    recordedAt: passed.recordedAt,
    reportPath: '/r/x.md',
    findingId: 'R-0000001',
  };
  for (const valid of [undefined, {}, { 1: passed, 2: stop }])
    assert.equal(planningChecksValid(valid), true);
  for (const invalid of [
    null,
    [],
    { 0: passed },
    { 1: { ...passed, title: 'x' } },
    { 1: { ...stop, findingId: null } },
    { 1: { ...stop, outcome: 'other' } },
  ])
    assert.equal(planningChecksValid(invalid), false, JSON.stringify(invalid));
  const pass = { planningChecks: { 1: passed, 2: stop } };
  const plan = { planFile: PLAN, blobOid: passed.blobOid };
  assert.deepEqual(planningCheckState(pass, 1, plan), { state: 'clear' });
  assert.deepEqual(planningCheckState(pass, 1), { state: 'missing' });
  assert.deepEqual(planningCheckState(pass, 1, { ...plan, planFile: 'x' }), { state: 'missing' });
  assert.deepEqual(planningCheckState({}, 1, plan), { state: 'missing' });
  assert.deepEqual(planningCheckState(pass, 2, plan), {
    state: 'stopped',
    reportPath: '/r/x.md',
    findingId: 'R-0000001',
  });
});

// ---------------------------------------------------------------------------------------------
// The operations in a real pass

const DESCRIBED = {
  title: 'Invented export reads foreign files',
  body: 'The invented export route reads\nfiles outside its own directory.',
};
const ISSUE_QUOTE = { source: 'body', text: 'invented export route reads files outside' };

async function planned(t, { issues = [{ ...issue(1), ...DESCRIBED }], text = planText(1) } = {}) {
  const world = createWorld(t, { issues });
  const passId = await acquire(world);
  const collected = await collect(world, passId);
  const tree = path.join(world.container, 'planning');
  world.git(
    world.root,
    ...['worktree', 'add', '-q', '-b', `issue-planning/${passId}`, tree, collected.baseOid],
  );
  const target = path.join(tree, PLAN);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
  const blobOid = gitBlobOid(Buffer.from(text));
  const plan = { executionRoot: tree, planFile: PLAN, blobOid };
  const call = (operation, input = {}) => world.buddy(operation, { passId, issue: 1, ...input });
  return {
    world,
    passId,
    collected,
    tree,
    target,
    plan,
    record: (outcome, input = {}) =>
      call('planning-check-record', {
        language: 'en',
        invocationPrefix: '/effective-flow',
        outcome,
        ...input,
      }),
    read: (input = {}) => call('planning-check-read', input),
    discard: (input = {}) => {
      const info = fs.lstatSync(target, { throwIfNoEntry: false });
      return call('planning-check-discard', {
        executionRoot: tree,
        planFile: PLAN,
        identity: { type: 'file', device: info?.dev ?? 1, inode: info?.ino ?? 1, links: 1 },
        ...input,
      });
    },
  };
}
const passRecord = (run) =>
  JSON.parse(fs.readFileSync(passRecordPath(run.world.root, run.passId), 'utf8'));
const reviewDirectory = (run) => path.join(run.world.root, '.effective-flow/review');

function filesBelow(directory) {
  return fs
    .readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

function refused(envelope, code, details) {
  assert.equal(envelope.ok, false, JSON.stringify(envelope));
  assert.equal(envelope.error.code, code, JSON.stringify(envelope));
  if (details) assert.deepEqual(envelope.error.details, details);
  assert.ok(!JSON.stringify(envelope).includes(MARKER));
}

// Invariant: `none` clears exactly the checked bytes, needs this pass's own planning worktree and a
// plan named for the issue, and stores nothing when it refuses.
test('none clears the checked plan and refuses every other plan or worktree', async (t) => {
  const run = await planned(t);
  const { world, plan } = run;
  assert.deepEqual(checked(await run.read()), { state: 'missing' });
  const foreign = path.join(world.container, 'foreign');
  world.git(world.root, 'worktree', 'add', '-q', '-b', 'issue-planning/other', foreign);
  for (const executionRoot of [foreign, world.root, path.join(world.container, 'absent')])
    refused(await run.record('none', { ...plan, executionRoot }), 'PLANNING_ROOT_REFUSED');
  refused(await run.record('none', { ...plan, blobOid: 'a'.repeat(40) }), 'PLAN_MISMATCH', {
    reason: 'blob',
  });
  for (const planFile of ['docs/other/2026-10-19-issue-1-fixture.md', PLAN.replace('-1-', '-2-')])
    refused(await run.record('none', { ...plan, planFile }), 'PLAN_MISMATCH', { reason: 'path' });
  refused(await run.record('none', { ...plan, planFile: '../x.md' }), 'INVALID_PAYLOAD');
  fs.renameSync(run.target, `${run.target}.moved`);
  fs.symlinkSync(`${run.target}.moved`, run.target);
  refused(await run.record('none', plan), 'PLAN_MISMATCH', { reason: 'unreadable' });
  fs.rmSync(run.target);
  fs.renameSync(`${run.target}.moved`, run.target);
  assert.equal(passRecord(run).planningChecks, undefined);

  assert.deepEqual(checked(await run.record('none', plan)), { state: 'clear' });
  const bound = { planFile: PLAN, blobOid: plan.blobOid };
  assert.deepEqual(checked(await run.read(bound)), { state: 'clear' });
  assert.deepEqual(checked(await run.read()), { state: 'missing' });
  assert.deepEqual(checked(await run.read({ ...bound, blobOid: 'b'.repeat(40) })), {
    state: 'missing',
  });
  refused(await run.read({ planFile: PLAN }), 'INVALID_PAYLOAD');
  refused(await run.discard(), 'PLAN_DISCARD_REFUSED', { reason: 'no-stop' });
  assert.ok(fs.existsSync(run.target));
});

// Invariant: only an open pass that holds the issue's claim records.
test('a pass without the claim or without the issue records nothing', async (t) => {
  const run = await planned(t);
  const input = { language: 'en', invocationPrefix: '/effective-flow', outcome: 'found' };
  const call = (extra) =>
    run.world.buddy('planning-check-record', {
      passId: run.passId,
      issue: 1,
      ...input,
      finding: finding(),
      ...extra,
    });
  refused(await call({ passId: 'absent' }), 'PASS_NOT_FOUND');
  refused(await call({ issue: 2 }), 'INVALID_PAYLOAD');
  const target = passRecordPath(run.world.root, run.passId);
  const { claims, ...unclaimed } = passRecord(run);
  assert.equal(claims.length, 1);
  fs.writeFileSync(target, JSON.stringify({ ...unclaimed, claims: [] }));
  refused(await call({}), 'ISSUE_NOT_CLAIMED');
  assert.equal(passRecord(run).planningChecks, undefined);
  assert.equal(fs.existsSync(reviewDirectory(run)), false);
});

// Invariant: an accepted `named` clears the plan and leaves no trace of its finding; a refused
// quote stores nothing.
test('named needs both quotes and keeps no finding', async (t) => {
  const run = await planned(t);
  const named = {
    ...run.plan,
    issueQuote: ISSUE_QUOTE,
    planQuote: 'The fixture\nworks.',
    finding: finding(),
  };
  refused(
    await run.record('named', {
      ...named,
      issueQuote: { source: 'body', text: `An invented sentence ${MARKER}` },
    }),
    'PLANNING_QUOTE_REFUSED',
    { quote: 'issue', reason: 'issue-quote-not-found' },
  );
  refused(await run.record('named', { ...named, planQuote: MARKER }), 'PLANNING_QUOTE_REFUSED', {
    quote: 'plan',
    reason: 'plan-quote-not-found',
  });
  refused(await run.record('named', { ...named, issueQuote: MARKER }), 'INVALID_PAYLOAD');
  assert.equal(passRecord(run).planningChecks, undefined);
  const trusted = run.collected.eligible[0].trustedTextPath;
  const original = fs.readFileSync(trusted, 'utf8');
  fs.writeFileSync(trusted, original.replace('invented export', 'changed export'));
  refused(await run.record('named', named), 'TRUSTED_TEXT_CHANGED');
  fs.writeFileSync(trusted, original);

  assert.deepEqual(checked(await run.record('named', named)), { state: 'clear' });
  assert.equal(passRecord(run).planningChecks[1].outcome, 'named');
  assert.equal(fs.existsSync(reviewDirectory(run)), false);
  for (const file of filesBelow(path.join(run.world.root, '.effective-flow')))
    assert.ok(!fs.readFileSync(file, 'utf8').includes(MARKER), file);
});

// Invariant: a found weakness stops the issue for good. Its text reaches the local report alone,
// the report is a complete security report in the pass's language, and the pass ends as completed
// with the issue `failed` and no stop in its stored report.
for (const language of ['de', 'en'])
  test(`found stops the issue and writes the ${language} report only`, async (t) => {
    const run = await planned(t);
    checked(await run.record('none', run.plan));
    const stopped = checked(await run.record('found', { language, finding: finding() }));
    assert.deepEqual(Object.keys(stopped), ['state', 'reportPath', 'findingId']);
    assert.equal(stopped.state, 'stopped');
    assert.equal(stopped.findingId, 'R-0000001');
    assert.equal(path.dirname(stopped.reportPath), reviewDirectory(run));
    assert.match(path.basename(stopped.reportPath), /^review-report-\d{4}-\d\d-\d\d-security\.md$/);
    const text = fs.readFileSync(stopped.reportPath, 'utf8');
    const labels = LABELS[language];
    assert.ok(text.startsWith(`# ${labels.title}\n`));
    assert.ok(text.includes(labels.banner));
    assert.ok(text.includes(`### [R-0000001] Invented weakness ${MARKER}`));
    assert.ok(text.includes(`- **${labels.fields.security}**: external`));
    assert.ok(text.includes(`- **${labels.fields.admissionOutcome}**: admitted`));
    assert.ok(text.includes('/effective-flow fix'));

    const bound = { planFile: PLAN, blobOid: run.plan.blobOid };
    assert.deepEqual(checked(await run.read(bound)), stopped);
    assert.deepEqual(checked(await run.record('none', run.plan)), stopped, 'never replaced');
    assert.deepEqual(
      checked(await run.record('found', { finding: finding({ file: 'src/other.mjs' }) })),
      stopped,
    );
    assert.equal(fs.readdirSync(reviewDirectory(run)).length, 1);

    const [candidate] = run.collected.eligible;
    refused(
      await run.world.buddy('verdict-record', {
        passId: run.passId,
        issue: 1,
        fingerprint: candidate.fingerprint,
        verdict: 'not-ready',
        mode: 'publish',
        reason: 'Fixture outcome',
      }),
      'PLANNING_STOPPED',
      { issue: 1 },
    );
    assert.deepEqual(checked(await run.discard()), {
      issue: 1,
      discarded: true,
      alreadyAbsent: false,
    });
    assert.equal(fs.existsSync(run.target), false);
    assert.equal(checked(await run.discard()).alreadyAbsent, true);

    const verdict = await record(run.world, run.passId, run.collected, { verdict: 'failed' });
    const stored = await report(run.world, run.passId, run.collected, {
      verdicts: [verdict],
      failures: [{ issue: 1, stage: 'planning', code: 'PLANNING_FAILED' }],
    });
    assert.equal(stored.outcome, 'completed');
    assert.ok(!/planningCheck|stopped|security/.test(JSON.stringify(stored)));
    assert.equal(checked(await run.world.buddy('pass-list')).passes[0].state, 'valid');
    for (const file of [
      ...filesBelow(path.join(run.world.root, '.effective-flow')),
      ...filesBelow(run.tree),
    ])
      if (file !== stopped.reportPath)
        assert.ok(!fs.readFileSync(file, 'utf8').includes(MARKER), file);
    await release(run.world, run.passId);
    assert.ok(fs.existsSync(stopped.reportPath), 'the report survives the pass');
  });

// Invariant: a stopped issue is never published, on the base of the very bytes that passed before.
test('publish refuses a plan whose issue stopped after a passed check', async (t) => {
  const run = await planned(t);
  checked(await run.record('none', run.plan));
  checked(await run.record('found', { finding: finding() }));
  const before = run.world.calls().length;
  const envelope = await run.world.publication(
    'publish',
    publicationInput(run.collected.baseOid, {
      cwd: run.tree,
      expectedBlobOid: run.plan.blobOid,
      runtimeRoot: run.world.root,
      passId: run.passId,
      checkedBlobOid: run.plan.blobOid,
      formatted: false,
    }),
  );
  refused(envelope, 'PLANNING_STOPPED', { state: 'nothing-pushed' });
  assert.ok(
    run.world
      .calls()
      .slice(before)
      .every(({ executable, args }) => executable === 'git' && args[0] === 'rev-parse'),
  );
  assert.deepEqual(run.world.state().creates, []);
});

// Invariant: a stop whose report cannot be written stands without a reference, and the same call
// completes it once the directory is usable.
test('an unwritable review directory leaves the stop, and a repeated call completes it', async (t) => {
  const run = await planned(t);
  fs.writeFileSync(reviewDirectory(run), 'not a directory');
  const first = checked(await run.record('found', { finding: finding() }));
  assert.deepEqual(first, { state: 'stopped', reportPath: null, findingId: null });
  assert.deepEqual(checked(await run.read()), first);
  assert.equal(checked(await run.record('none', run.plan)).reportPath, null);
  fs.rmSync(reviewDirectory(run));
  const second = checked(await run.record('found', { finding: finding() }));
  assert.ok(fs.existsSync(second.reportPath));
  assert.deepEqual(checked(await run.read()), second);
});

// Invariant: the stop is durable before the report exists, so a crash between the two loses the
// reference at most; a crash after the report reuses it.
test('a crash around the report keeps the stop and never writes a second report', async (t) => {
  const run = await planned(t);
  let stopAtReport;
  const crash = {
    ...run.world.options,
    reportDeps: {
      runner: async () => {
        stopAtReport ??= passRecord(run).planningChecks[1];
        throw new Error(`crash ${MARKER}`);
      },
    },
  };
  const crashed = checked(
    await executeOperation(
      'planning-check-record',
      {
        cwd: run.world.root,
        passId: run.passId,
        issue: 1,
        language: 'en',
        invocationPrefix: '/effective-flow',
        outcome: 'found',
        finding: finding(),
      },
      crash,
    ),
  );
  assert.equal(stopAtReport.outcome, 'found');
  assert.ok(!JSON.stringify([stopAtReport, crashed]).includes(MARKER));
  const written = checked(await run.record('found', { finding: finding() }));

  // The state after a crash between the report and its reference.
  const target = passRecordPath(run.world.root, run.passId);
  const pass = passRecord(run);
  Object.assign(pass.planningChecks[1], { reportPath: null, findingId: null });
  fs.writeFileSync(target, JSON.stringify(pass));
  assert.deepEqual(checked(await run.record('found', { finding: finding() })), written);
  assert.equal(fs.readdirSync(reviewDirectory(run)).length, 1);
});

// Invariant: issues stop on their own; one weakness gets one open finding, and a closed one does not
// count.
test('two issues with one weakness share its open finding', async (t) => {
  const run = await planned(t, { issues: [issue(1), issue(2), issue(3)] });
  const found = (number, extra) => run.record('found', { issue: number, finding: finding(extra) });
  const first = checked(await found(1));
  assert.deepEqual(checked(await run.read({ issue: 2 })), { state: 'missing' });
  assert.deepEqual(
    checked(await found(2, { title: 'Another title', file: 'src/demo/export.mjs' })),
    first,
  );
  fs.appendFileSync(first.reportPath, '\n- ✅ Implemented\n');
  const third = checked(await found(3));
  assert.notEqual(third.reportPath, first.reportPath);
  assert.equal(third.findingId, 'R-0000002');
});

// Invariant: only the untouched plan file of the stopped issue is deleted.
test('discard refuses a tracked, foreign, replaced, linked or irregular file', async (t) => {
  const run = await planned(t);
  checked(await run.record('found', { finding: finding() }));
  const reason = async (expected, input) =>
    refused(await run.discard(input), 'PLAN_DISCARD_REFUSED', { reason: expected });
  const info = fs.lstatSync(run.target);
  const identity = { type: 'file', device: String(info.dev), inode: String(info.ino), links: 1 };
  await reason('replaced', { identity: { ...identity, inode: String(info.ino + 1) } });
  await reason('foreign', { planFile: PLAN.replace('-1-', '-2-') });
  refused(await run.discard({ executionRoot: run.world.root }), 'PLANNING_ROOT_REFUSED');
  refused(await run.discard({ identity: { ...identity, links: 2 } }), 'INVALID_PAYLOAD');
  const link = path.join(run.world.container, 'link.md');
  fs.linkSync(run.target, link);
  await reason('linked', { identity });
  fs.rmSync(link);
  run.world.git(run.tree, 'add', '-f', '--', PLAN);
  await reason('tracked', { identity });
  run.world.git(run.tree, 'rm', '-q', '--cached', '--', PLAN);
  fs.renameSync(run.target, link);
  fs.symlinkSync(link, run.target);
  await reason('not-regular', { identity });
  fs.rmSync(run.target);
  fs.renameSync(link, run.target);
  assert.equal(checked(await run.discard({ identity })).alreadyAbsent, false);
});

// Invariant: a record whose checks do not have their closed shape grants nothing.
test('a pass record with a malformed check is unsafe', async (t) => {
  const run = await planned(t);
  fs.writeFileSync(
    passRecordPath(run.world.root, run.passId),
    JSON.stringify({ ...passRecord(run), planningChecks: { 1: { outcome: 'none' } } }),
  );
  refused(await run.read(), 'UNSAFE_RUNTIME_STATE');
  assert.equal(checked(await run.world.buddy('pass-list')).passes[0].state, 'invalid');
  await release(run.world, run.passId);
});

// ---------------------------------------------------------------------------------------------
// A whole pass through the real helpers

const planFileOf = (number) => `docs/plan/2026-10-19-issue-${number}-fixture.md`;
const issueRefs = (world) =>
  world
    .git(world.bare, 'for-each-ref', '--format=%(refname:short)', 'refs/heads')
    .split('\n')
    .sort();

// The pass's planning worktree under the runtime directory, with its lifecycle record.
async function planningTree(world, passId, baseOid) {
  const tree = path.join(
    world.root,
    '.effective-flow/.worktrees/primary',
    `${passId}-issue-planning`,
  );
  const branch = `issue-planning/${passId}`;
  fs.mkdirSync(path.dirname(tree), { recursive: true });
  world.git(world.root, 'worktree', 'add', '-q', '-b', branch, tree, baseOid);
  const worktree = { worktreePath: tree, branch, head: baseOid };
  const lifecycle = async (operation, input) => {
    const envelope = await state(
      operation,
      { cwd: world.root, executionRoot: world.root, ...input },
      { runner: createProcessRunner(), env: world.environment },
    );
    assert.equal(envelope.ok, true, JSON.stringify(envelope));
    return envelope.result;
  };
  await lifecycle('worktree record-init', {
    record: makeRecord(world.root, worktree, {
      session: passId,
      purpose: 'issue-planning',
      workflow: 'issue-buddy',
      overrides: { branchPolicy: 'delete-after-integration' },
    }),
  });
  return { tree, lifecycle };
}

// Phase 4 of one issue: the plan is written, linted and checked.
async function planAndCheck(world, passId, tree, number, outcome) {
  const planFile = planFileOf(number);
  fs.mkdirSync(path.join(tree, 'docs/plan'), { recursive: true });
  fs.writeFileSync(path.join(tree, planFile), planText(number), { flag: 'wx' });
  const lintInput = { cwd: tree, planDir: 'docs/plan', files: [planFile] };
  checked(await lint('lint', lintInput, { runner: world.runner }));
  const { blobOid } = checked(
    await lint('publication-metadata', lintInput, { runner: world.runner }),
  );
  const bound = { planFile, blobOid };
  checked(
    await world.buddy('planning-check-record', {
      passId,
      issue: number,
      language: 'en',
      invocationPrefix: '/effective-flow',
      outcome,
      ...(outcome === 'found' ? { finding: finding() } : { executionRoot: tree, ...bound }),
    }),
  );
  const check = checked(
    await world.buddy('planning-check-read', { passId, issue: number, ...bound }),
  );
  return { ...bound, check };
}

async function publishChecked(world, passId, tree, baseOid, number, plan) {
  return checked(
    await world.publication(
      'publish',
      publicationInput(baseOid, {
        cwd: tree,
        issue: number,
        planFile: plan.planFile,
        expectedBlobOid: plan.blobOid,
        runtimeRoot: world.root,
        passId,
        checkedBlobOid: plan.blobOid,
        formatted: false,
      }),
    ),
  );
}

const verdictOf = (world, passId, collected, number, extra) =>
  record(world, passId, collected, {
    candidate: collected.eligible.find((entry) => entry.issue === number),
    ...extra,
  });

// Invariant, on GitHub and on Gitea: the second of three issues stops and nothing of it reaches the
// forge; its plan is gone before the third is planned, the other two are published, the pass is
// completed, its worktree is withdrawn without a leftover, and the unchanged stopped issue gets one
// more attempt before later passes skip it and reach the next issue.
for (const provider of ['github', 'forgejo'])
  test(`a stopped second issue of three leaves the others published on ${provider}`, async (t) => {
    // The Gitea repository is private: its public proof is an anonymous `curl` the fixture has not.
    const repositoryVisibility = provider === 'github' ? 'public' : 'private';
    const issues = [issue(1), issue(2), issue(3)];
    const world = createWorld(t, { provider, visibility: repositoryVisibility, issues });
    const extra = { repositoryVisibility, limits: { judgments: 3, plans: 3 } };
    const passId = await acquire(world);
    const collected = await collect(world, passId, extra);
    assert.deepEqual(
      collected.eligible.map((entry) => entry.issue),
      [1, 2, 3],
    );
    const { baseOid } = collected;
    const { tree, lifecycle } = await planningTree(world, passId, baseOid);
    const published = [];
    const verdicts = [];
    let stop;
    for (const number of [1, 2, 3]) {
      if (number === 3) assert.equal(fs.existsSync(path.join(tree, planFileOf(2))), false);
      const plan = await planAndCheck(world, passId, tree, number, number === 2 ? 'found' : 'none');
      if (number !== 2) {
        assert.deepEqual(plan.check, { state: 'clear' });
        const result = await publishChecked(world, passId, tree, baseOid, number, plan);
        published.push({ number, plan, result });
        verdicts.push(
          await verdictOf(world, passId, collected, number, { pullRequest: result.pullRequest }),
        );
        continue;
      }
      stop = plan.check;
      assert.equal(stop.state, 'stopped');
      const info = fs.lstatSync(path.join(tree, plan.planFile));
      checked(
        await world.buddy('planning-check-discard', {
          passId,
          issue: number,
          executionRoot: tree,
          planFile: plan.planFile,
          identity: { type: 'file', device: info.dev, inode: info.ino, links: 1 },
        }),
      );
      verdicts.push(await verdictOf(world, passId, collected, number, { verdict: 'failed' }));
    }

    const stored = await report(world, passId, collected, {
      verdicts,
      pullRequestsOpened: published.map(({ number, result }) => prIdentity(result, number)),
      failures: [{ issue: 2, stage: 'planning', code: 'PLANNING_FAILED' }],
    });
    assert.equal(stored.outcome, 'completed');
    assert.deepEqual(stored.leftoverPlanFiles, []);

    const [removed] = (
      await lifecycle('worktree remove', {
        sessionId: passId,
        recordIds: ['record-1'],
        publishedPlans: published.map(({ plan, result }) => ({
          path: plan.planFile,
          blobOid: plan.blobOid,
          commitOid: result.commitOid,
          baseOid,
        })),
      })
    ).items;
    assert.equal(removed.ok, true, JSON.stringify(removed));
    assert.equal(fs.existsSync(tree), false);

    const branches = ['effective-flow/plan/issue-1', 'effective-flow/plan/issue-3', 'main'];
    assert.deepEqual(issueRefs(world), branches);
    assert.deepEqual(
      world.state().creates.map((entry) => entry.head),
      [branches[0], branches[1]],
    );
    // The only forge writes are the two draft pull requests: no comment, label or status.
    const writes = world
      .calls()
      .filter(
        ({ executable, args }) =>
          (executable === 'gh' && (args.includes('-X') || args.includes('--method'))) ||
          (executable === 'gt' &&
            !args.includes('--help') &&
            !['--version', 'auth', 'api'].includes(args[0])),
      );
    assert.equal(writes.length, 2, JSON.stringify(writes));
    assert.ok(!JSON.stringify([world.state(), world.calls(), stored]).includes(MARKER));
    for (const file of filesBelow(path.join(world.root, '.effective-flow')))
      if (file !== stop.reportPath)
        assert.ok(!fs.readFileSync(file, 'utf8').includes(MARKER), file);
    await release(world, passId);

    // The unchanged issue gets exactly one more attempt.
    const stopAgain = async () => {
      const id = await acquire(world);
      const next = await collect(world, id, extra);
      assert.deepEqual(
        next.eligible.map((entry) => entry.issue),
        [2],
      );
      checked(
        await world.buddy('planning-check-record', {
          passId: id,
          issue: 2,
          language: 'en',
          invocationPrefix: '/effective-flow',
          outcome: 'found',
          finding: finding(),
        }),
      );
      await verdictOf(world, id, next, 2, { verdict: 'failed' });
      await release(world, id);
    };
    await stopAgain();
    world.state({ ...world.state(), issues: [...world.state().issues, issue(4)] });
    const last = await acquire(world);
    const after = await collect(world, last, {
      repositoryVisibility,
      limits: { judgments: 1, plans: 1 },
    });
    assert.deepEqual(
      after.eligible.map((entry) => entry.issue),
      [4],
    );
    assert.deepEqual(
      after.skipped.find((entry) => entry.issue === 2),
      { issue: 2, reason: 'failed-exhausted' },
    );
    await release(world, last);
  });

// Invariant: a refused discard ends the pass, and the stop with its reference stays readable.
test('a pass that stops on a refused discard keeps the stop readable', async (t) => {
  const run = await planned(t);
  const stop = checked(await run.record('found', { finding: finding() }));
  const link = path.join(run.world.container, 'link.md');
  fs.linkSync(run.target, link);
  refused(await run.discard(), 'PLAN_DISCARD_REFUSED', { reason: 'linked' });
  assert.ok(fs.existsSync(run.target));
  assert.deepEqual(checked(await run.read()), stop);
  const stored = await report(run.world, run.passId, run.collected, {
    outcome: 'failed',
    failures: [{ issue: null, stage: 'planning', code: 'PLAN_DISCARD_REFUSED' }],
    leftoverPlanFiles: [],
  });
  assert.equal(stored.outcome, 'failed');
  assert.deepEqual(checked(await run.read()), stop);
  await release(run.world, run.passId);
});

// Invariant: the written report is a source `apply` takes: a Markdown file directly in the review
// directory with one finding block that holds every field `apply-review` parses, in one language,
// whether the report is new or reused.
for (const language of ['de', 'en'])
  test(`apply takes the ${language} security report, also when it is reused`, async (t) => {
    const run = await planned(t, { issues: [issue(1), issue(2)] });
    const found = (number) => run.record('found', { issue: number, language, finding: finding() });
    const first = checked(await found(1));
    assert.deepEqual(checked(await found(2)), first);
    assert.equal(path.dirname(first.reportPath), reviewDirectory(run));
    assert.ok(first.reportPath.endsWith('.md'));
    const text = fs.readFileSync(first.reportPath, 'utf8');
    assert.equal(text.match(/^### \[R-\d{7}\] /gm).length, 1);
    const { fields } = LABELS[language];
    for (const field of ['severity', 'complexity', 'area', 'file', 'problem', 'recommendation'])
      assert.match(text, new RegExp(`^- \\*\\*${fields[field]}\\*\\*:`, 'm'), field);
    assert.match(
      text,
      new RegExp(`^- \\*\\*${fields.action}\\*\\*: \`/effective-flow fix\`$`, 'm'),
    );
  });
