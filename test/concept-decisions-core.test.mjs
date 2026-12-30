// Unit tests of the decisions of a concept run under their IDs: numbering, the record in the plan and
// its reader, the lookup by ID on a branch, the change by a person, the block of changed decisions in a
// pull request body, and the private record of own commits.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  MACHINE_BLOCK_BEGIN,
  MACHINE_BLOCK_END,
  extractDecisions,
} from '../src/scripts/autopilot-core.mjs';
import { planCompletionMismatch } from '../src/scripts/build-run-core.mjs';
import { main } from '../src/scripts/concept-decisions.mjs';
import {
  CHANGES_BEGIN,
  CHANGES_END,
  CONCEPT_RUN_COMMITS_DIR,
  CONCEPT_RUN_ITEMS_DIR,
  RECORD_BEGIN,
  RECORD_END,
  applyDecisionChanges,
  decisionRecordMismatch,
  escapeTags,
  executeOperation,
  findDecision,
  numberLedgerDecisions,
  numberPlanDecisions,
  parseDecisionRecord,
  renderDecisionChanges,
  renderDecisionRecord,
} from '../src/scripts/concept-decisions-core.mjs';
import { REPORT_BEGIN, REPORT_END } from '../src/scripts/concept-integration-core.mjs';
import { MAX_BODY_CHARS, scanText } from '../src/scripts/plan-publication-core.mjs';
import {
  CONCEPT,
  PLAN_DIR,
  REPOSITORY,
  createWorld,
  git,
  planText,
} from './support/concept-run-fixtures.mjs';

const OXFMT = fileURLToPath(new URL('../node_modules/.bin/oxfmt', import.meta.url));
const SECRET = 'https://user:hunter2-real@example.org/x';
const ARCHIVE = `${PLAN_DIR}/archive`;

// One decision as `decision-record` takes it. The first label wins with 8 points.
const question = (
  name,
  { labels = ['SQLite', 'File', 'Redis'], scores = [8, 5, 2], ...extra } = {},
) => ({
  site: 'S-APP',
  question: `Which ${name}?`,
  options: labels,
  scores: labels.map((label, index) => ({
    label,
    score: scores[index],
    reason: `${label} fits ${name}.`,
  })),
  ...extra,
});

// A ledger entry of the same decision.
const entry = (name, change = {}) => ({
  site: 'S-APP',
  question: `Which ${name}?`,
  winner: { label: 'SQLite', score: 8, reason: 'It is in use.' },
  alternatives: [{ label: 'File', score: 5, reason: 'x' }],
  options: [
    { label: 'SQLite', score: 8 },
    { label: 'File', score: 5 },
    { label: 'Redis', score: 2 },
  ],
  ...change,
});

const machineBlock = (records) => [
  '## Assumptions and open points',
  '',
  MACHINE_BLOCK_BEGIN,
  '',
  '```json',
  JSON.stringify(records, null, 2),
  '```',
  '',
  MACHINE_BLOCK_END,
  '',
];

const germanPlan = (number) =>
  [
    `# Paket ${number}`,
    '',
    '**Planungsstatus:** Nicht umgesetzt',
    `**Concept package:** ${CONCEPT}#${number}`,
    '**Basisbranch:** origin/integration',
    '',
    '## Anforderung',
    '',
    'Bauen.',
    '',
    '## Offene Punkte',
    '',
    '- Keine offenen Punkte.',
    '',
  ].join('\n');

// A plan text with the record of `entries` at its end, without any helper operation.
function recordedPlan(entries, { number = 1, language = 'en', plan } = {}) {
  const { decisions } = numberLedgerDecisions(entries, { package: number, planned: [] });
  const { lines } = renderDecisionRecord(decisions, language);
  const base = plan ?? (language === 'de' ? germanPlan(number) : planText({ number }));
  const heading = language === 'de' ? '## Workflow-Abschluss' : '## Build completion';
  return `${base}\n${[heading, '', ...lines].join('\n')}\n`;
}

// The implementation thread of package 1 after its entry gate, with `planned` in the plan and in the
// ledger, as the thread copies them first.
async function implementation(t, planned = [], { text } = {}) {
  const world = await createWorld(t);
  await world.openRun();
  await world.plannedPackage(1, {
    text: text ?? planText({ extra: planned.length > 0 ? machineBlock(planned) : [] }),
  });
  const thread = await world.startImplementation(1);
  const decide = (record) =>
    world.ok(world.autopilot('decision-record', { cwd: world.repo, runId: thread.runId, record }));
  for (const record of planned) await decide(record);
  const file = join(thread.checkout, thread.planPath);
  return { world, thread, decide, file, read: () => readFileSync(file, 'utf8') };
}

const deps = (world) => world.deps();
const call = async (world, operation, input) => executeOperation(operation, input, deps(world));
const ok = async (promise) => {
  const envelope = await promise;
  assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
  return envelope.data;
};
const code = async (promise) => {
  const envelope = await promise;
  assert.equal(envelope.ok, false, JSON.stringify(envelope.data));
  return envelope.error.code;
};

// ---- numbering --------------------------------------------------------------------------------

test('only decisions with an ID are counted, and a local-only one leaves no trace', () => {
  const localOnly = { reportPath: '.effective-flow/private.md', findingId: 'S1' };
  const numbered = numberLedgerDecisions(
    [
      entry('store'),
      { site: 'S-APP', localOnly, classification: 'silent' },
      entry('incident', { site: 'S-INC' }),
      entry('record', { site: 'S-PRC' }),
      entry('format', { needsUserDecision: 'It is public.' }),
    ],
    { package: 3 },
  );
  assert.deepEqual(
    numbered.decisions.map(({ id, question: text }) => [id, text]),
    [
      ['3-D1', 'Which store?'],
      ['3-D2', 'Which format?'],
    ],
  );
  assert.equal(numbered.bookkeeping, 2);
  assert.equal(JSON.stringify(numbered).includes('S1'), false);
  const [first, second] = numbered.decisions;
  assert.deepEqual(first.strongestAlternative, { label: 'File', score: 5 });
  assert.equal(first.stage, null);
  assert.equal(second.needsUserDecision, 'It is public.');
});

test('a ledger without kept options still has its close alternatives', () => {
  const { options: _options, ...old } = entry('store');
  const { decisions } = numberLedgerDecisions([old], { package: 0 });
  assert.equal(decisions[0].id, '0-D1');
  assert.deepEqual(decisions[0].options, [{ label: 'File', score: 5 }]);
});

test('an open plan has the IDs its decisions keep in the ledger', () => {
  const records = [question('store'), question('incident', { site: 'S-INC' }), question('format')];
  const numbered = numberPlanDecisions(planText({ extra: machineBlock(records) }), { package: 2 });
  assert.equal(numbered.state, 'ok');
  assert.equal(numbered.bookkeeping, 1);
  assert.deepEqual(
    numbered.decisions.map(({ id, stage, options }) => [id, stage, options.length]),
    [
      ['2-D1', 'planning', 2],
      ['2-D2', 'planning', 2],
    ],
  );
  assert.equal(numberPlanDecisions(planText(), { package: 2 }).state, 'absent');
  const broken = planText({ extra: machineBlock(records) }).replace('"score": 8', '"score": 88');
  assert.equal(numberPlanDecisions(broken, { package: 2 }).state, 'unreadable');
});

// ---- the record -------------------------------------------------------------------------------

test('record writes planning decisions first and then those of the implementation', async (t) => {
  const { world, thread, decide, read } = await implementation(t, [question('store')]);
  const before = read();
  await decide(
    question('format', {
      scores: [7, 7, 2],
      tieScores: [
        { label: 'SQLite', score: 6, reason: 'Slower.' },
        { label: 'File', score: 9, reason: 'Simpler.' },
      ],
      needsUserDecision: 'The format is public.',
    }),
  );
  await decide(question('incident', { site: 'S-INC' }));
  const data = await ok(world.recordDecisions(thread));
  assert.deepEqual(
    [data.result, data.decisions, data.bookkeeping],
    ['written', ['1-D1', '1-D2'], 1],
  );
  const text = read();
  assert.equal(planCompletionMismatch(before, text), null);
  assert.ok(text.startsWith(before));
  assert.equal(
    text.slice(before.length),
    [
      '',
      '## Build completion',
      '',
      RECORD_BEGIN,
      '',
      '### Scored decisions',
      '',
      '#### 1-D1',
      '',
      '- **Stage:** Planning',
      '- **Question:** Which store?',
      '- **Choice:** SQLite (8/10)',
      '- **Reason:** SQLite fits store.',
      '- **Option:** File (5/10)',
      '- **Option:** Redis (2/10)',
      '',
      '#### 1-D2',
      '',
      '- **Stage:** Implementation',
      '- **Question:** Which format?',
      '- **Choice:** File (7/10, tie-break 9/10)',
      '- **Reason:** Simpler.',
      '- **Option:** SQLite (7/10, tie-break 6/10)',
      '- **Option:** Redis (2/10)',
      '- **Needs your decision:** The format is public.',
      '',
      RECORD_END,
      '',
    ].join('\n'),
  );
  // Both sides of the machine block still agree: the plan's own block is untouched.
  assert.equal(extractDecisions(text).records.length, 1);
});

test('a repeated record replaces only itself and keeps what a workflow added', async (t) => {
  const { world, thread, decide, file, read } = await implementation(t);
  assert.deepEqual((await ok(world.recordDecisions(thread))).decisions, []);
  assert.match(read(), /No scored decision is recorded for this package\./);
  const added = '\n**Result:** done\n\n**Deviations:** none\n\n## Test results\n\nGreen.\n';
  writeFileSync(file, `${read()}${added}`);
  await decide(question('store'));
  assert.equal((await ok(world.recordDecisions(thread))).result, 'written');
  const text = read();
  assert.ok(text.endsWith(`${RECORD_END}\n${added}`));
  assert.equal(text.split(RECORD_BEGIN).length, 2);
  assert.equal((await ok(world.recordDecisions(thread))).result, 'unchanged');
  assert.equal(read(), text);
});

test('record adds itself to the end of a completion section that exists', async (t) => {
  for (const eol of ['\n', '\r\n']) {
    const { world, thread, file, read } = await implementation(t);
    const written = `${read()}\n## Build completion\n\n**Result:** done\n\n## Test results\n\nGreen.\n`;
    writeFileSync(file, written.replaceAll('\n', eol));
    await ok(world.recordDecisions(thread));
    const text = read();
    assert.equal(text.replaceAll('\r\n', '\n').includes('\r'), false);
    if (eol === '\r\n') assert.equal(/[^\r]\n/.test(text), false);
    const [head, tail] = text.replaceAll('\r\n', '\n').split(`${RECORD_BEGIN}\n`);
    assert.ok(head.endsWith('**Result:** done\n\n'));
    assert.ok(tail.endsWith(`${RECORD_END}\n\n## Test results\n\nGreen.\n`));
    assert.equal(parseDecisionRecord(text).state, 'ok');
    rmSync(world.container, { recursive: true, force: true });
  }
});

test('record works on the archived plan, so a late decision still gets into it', async (t) => {
  const { world, thread, decide } = await implementation(t);
  await decide(question('store'));
  const delivered = await world.deliverImplementation(thread);
  assert.equal(
    (await ok(world.recordDecisions(thread, delivered.archivePath))).result,
    'unchanged',
  );
  await decide(question('consent'));
  const late = await ok(world.recordDecisions(thread, delivered.archivePath));
  assert.deepEqual([late.result, late.decisions], ['written', ['1-D1', '1-D2']]);
  assert.equal(await code(world.recordDecisions(thread)), 'PLAN_NOT_FOUND');
  assert.equal(await code(world.recordDecisions(thread, `${PLAN_DIR}/other.md`)), 'INVALID_STATE');
});

test('record refuses a ledger that lacks a decision of the plan', async (t) => {
  const { world, thread, file } = await implementation(t);
  const text = planText({ extra: machineBlock([question('store')]) });
  writeFileSync(file, text);
  const refused = await world.recordDecisions(thread);
  assert.equal(refused.error?.code, 'PLAN_DECISIONS_MISSING', JSON.stringify(refused));
  assert.equal(readFileSync(file, 'utf8'), text);
});

test('record belongs to an open implementation of a concept run', async (t) => {
  const { world, thread } = await implementation(t);
  const planning = await world.startThread(3);
  assert.equal(
    await code(world.recordDecisions({ ...thread, runId: planning.runId })),
    'INVALID_STATE',
  );
  assert.equal(
    await code(world.recordDecisions({ ...thread, runId: 'ap-20261228T090000Z-ffffffff' })),
    'RUN_NOT_FOUND',
  );
  await world.ok(world.close(thread.runId, 'no-pull-request'));
  assert.equal(await code(world.recordDecisions(thread)), 'RUN_CLOSED');
});

test('a German plan gets a German record in its own completion section', async () => {
  const text = recordedPlan([entry('store', { needsUserDecision: 'Offen.' })], { language: 'de' });
  assert.match(text, /## Workflow-Abschluss\n\n<!--/);
  for (const line of [
    '### Bewertete Entscheidungen',
    '- **Phase:** Umsetzung',
    '- **Frage:** Which store?',
    '- **Gewählt:** SQLite (8/10)',
    '- **Braucht deine Entscheidung:** Offen.',
  ]) {
    assert.ok(text.split('\n').includes(line), line);
  }
  const { state, language, decisions } = parseDecisionRecord(text);
  assert.deepEqual([state, language, decisions[0].stage], ['ok', 'de', 'implementation']);
});

test('a German plan is recorded and changed in German by the operations', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  await world.plannedPackage(1);
  const thread = await world.startImplementation(1);
  await world.ok(
    world.autopilot('decision-record', {
      cwd: world.repo,
      runId: thread.runId,
      record: question('store'),
    }),
  );
  const file = join(thread.checkout, thread.planPath);
  writeFileSync(file, germanPlan(1));
  await ok(world.recordDecisions(thread));
  const text = readFileSync(file, 'utf8');
  assert.ok(text.startsWith(germanPlan(1)));
  assert.match(text, /\n## Workflow-Abschluss\n\n/);
  const archived = `${ARCHIVE}/2026-12-28-package-1.md`;
  mkdirSync(join(thread.checkout, ARCHIVE), { recursive: true });
  writeFileSync(join(thread.checkout, archived), text);
  const input = { cwd: thread.checkout, planPath: archived, id: '1-D1' };
  await ok(call(world, 'change', { ...input, choice: 'File', reason: 'Einfacher.' }));
  const changed = readFileSync(join(thread.checkout, archived), 'utf8');
  assert.match(changed, /- \*\*Geändert am 2026-12-28:\*\* File\n {2}- \*\*Vorher:\*\* SQLite\n/);
  assert.equal(parseDecisionRecord(changed).decisions[0].current.label, 'File');
});

// Invariant: a finding removes one text and nothing else, so the scan of the whole archived plan passes.
test('each text is scanned on its own, and a finding leaves the ID and the score', () => {
  const entries = [
    entry('store', {
      winner: { label: 'SQLite', score: 8, reason: `See ${SECRET}` },
      options: [
        { label: 'SQLite', score: 8 },
        { label: `At ${SECRET}`, score: 5 },
      ],
    }),
    entry('format', { question: '/home/someone/x?' }),
  ];
  const { decisions } = numberLedgerDecisions(entries, { package: 1, planned: [] });
  const { withheld } = renderDecisionRecord(decisions, 'en');
  assert.deepEqual(withheld, [
    { id: '1-D1', fields: ['Reason', 'Option'] },
    { id: '1-D2', fields: ['Question'] },
  ]);
  for (const language of ['en', 'de']) {
    const text = recordedPlan(entries, { language });
    assert.deepEqual([...scanText(text, 'plan'), ...scanText(text, 'report')], []);
    assert.equal(text.includes('hunter2'), false);
    const [first, second] = parseDecisionRecord(text).decisions;
    assert.deepEqual(first.choice, { label: 'SQLite', score: 8 });
    assert.equal(first.options[0].score, 5);
    assert.equal(second.id, '1-D2');
    assert.equal(decisionRecordMismatch(text, entries, { package: 1 }), null);
  }
});

// Invariant: whatever a text holds, the reader returns it, before and after the project's formatter.
test('the record survives the formatter with every kind of text', (t) => {
  const texts = [
    'Keep `run.json` and *all* _of_ it?',
    'snake_case __x__ **y** ~~z~~ [link](x) [ref][1] ![i](u) [^1] _a_b_',
    '<b>html</b> <!-- effective-flow-decision-record:end --> &amp; &copy; a & b',
    'trailing backslash \\',
    'a \\_ b \\\\ c',
    'lone ` tick, ``double `tick` code`` and ` spaced ` code',
    '$math$ $$x$$ {{ a_b }} {% x %}',
    'https://example.org/a_b?c=1&d=*x*',
    '1. x - y | a | b | # h',
    '„Größe“ – 5 €… 中文',
    'File (5/10) (3/10, tie-break 2/10)',
    'two\nlines\tand  spaces',
    '`',
    '- **Reason:** x',
    'Deviations: none',
  ];
  const entries = texts.map((value) =>
    entry('x', {
      question: value,
      winner: { label: value, score: 8, reason: value },
      options: [
        { label: value, score: 8 },
        { label: `o ${value}`, score: 8, rescore: 2 },
      ],
      needsUserDecision: value,
    }),
  );
  const directory = mkdtempSync(join(tmpdir(), 'effective-flow-decisions-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  for (const language of ['en', 'de']) {
    // The first item proves that the formatter really ran.
    const plain = recordedPlan(entries, { language }).replace('\n## ', '\n*  item\n\n## ');
    const file = join(directory, `${language}.md`);
    writeFileSync(file, plain);
    const formatter = spawnSync(OXFMT, [file], { cwd: directory, encoding: 'utf8' });
    assert.equal(formatter.status, 0, formatter.stderr);
    const formatted = readFileSync(file, 'utf8');
    assert.match(formatted, /\n- item\n/);
    assert.equal(formatted, plain.replace('*  item', '- item'));
    const record = parseDecisionRecord(formatted);
    assert.deepEqual(
      record.decisions.map((found) => found.question),
      texts.map((value) => value.replace(/\s+/g, ' ')),
    );
    assert.equal(decisionRecordMismatch(formatted, entries, { package: 1 }), null);
  }
});

test('a record is compared by its IDs, choices, scores, options and marks', () => {
  const entries = [entry('store'), entry('format')];
  const text = recordedPlan(entries);
  const differs = (plan, list = entries) => decisionRecordMismatch(plan, list, { package: 1 });
  assert.equal(differs(text), null);
  assert.deepEqual(differs(null), { reason: 'plan-missing' });
  assert.deepEqual(differs(planText()), { reason: 'record-missing' });
  const different = (missing, unexpected, changed) => ({
    reason: 'different',
    missing,
    unexpected,
    different: changed,
  });
  assert.deepEqual(differs(text, [...entries, entry('x')]), different(['1-D3'], [], []));
  assert.deepEqual(differs(text, [entry('store')]), different([], ['1-D2'], []));
  for (const [from, to] of [
    ['SQLite (8/10)', 'SQLite (7/10)'],
    ['SQLite (8/10)', 'File (8/10)'],
    ['\n- **Option:** Redis (2/10)', ''],
    ['Redis (2/10)\n', 'Redis (2/10)\n- **Needs your decision:** x\n'],
  ]) {
    assert.deepEqual(differs(text.replace(from, to)), different([], [], ['1-D1']), to);
  }
  // A bookkeeping decision after the commit does not outdate the record.
  assert.equal(differs(text, [...entries, entry('late', { site: 'S-PRC' })]), null);
});

test('a line the reader does not know stops it with its number', () => {
  const text = recordedPlan([entry('store'), entry('format')]);
  const lineOf = (plan, line) => plan.split('\n').indexOf(line) + 1;
  for (const [from, to, reason] of [
    ['- **Choice:** SQLite (8/10)', '- **Choice:** SQLite', 'score'],
    ['- **Choice:** SQLite (8/10)', '- **Choice:** SQLite (11/10)', 'score'],
    ['- **Stage:** Implementation', '- **Stage:** Umsetzung', 'stage'],
    ['- **Reason:** It is in use.', 'I think otherwise.', 'form'],
    ['#### 1-D2', '#### 1-D3', 'id'],
    ['#### 1-D1', '#### 2-D1', 'id'],
    [RECORD_END, '<!-- effective-flow-decision-record:end v2 -->', 'markers'],
    [RECORD_BEGIN, '', 'markers'],
    ['## Build completion', '## Notes', 'section'],
  ]) {
    const edited = text.replace(from, to);
    const record = parseDecisionRecord(edited);
    assert.deepEqual([record.state, record.reason], ['unreadable', reason], to);
    const line = to === '' ? RECORD_END : to === '## Notes' ? RECORD_BEGIN : to;
    assert.equal(record.line, lineOf(edited, line), to);
  }
  const fenced = text.replace(RECORD_BEGIN, `\`\`\`\n${RECORD_BEGIN}`) + '```\n';
  assert.equal(parseDecisionRecord(fenced).state, 'absent');
  // What a person may do: blank lines and unescaped text.
  const relaxed = text.replace('Which store?', 'Which *store*?').replaceAll('\n- ', '\n\n- ');
  assert.equal(parseDecisionRecord(relaxed).decisions[0].question, 'Which *store*?');
});

test('a damaged or changed record is not written again', async (t) => {
  const { world, thread, decide, file, read } = await implementation(t);
  await decide(question('store'));
  await ok(world.recordDecisions(thread));
  const text = read();
  const refuse = async (edited, expected) => {
    writeFileSync(file, edited);
    assert.equal(await code(world.recordDecisions(thread)), expected);
    assert.equal(read(), edited);
  };
  await refuse(text.replace(`${RECORD_END}\n`, ''), 'RECORD_UNREADABLE');
  await refuse(
    text.replace('Redis (2/10)\n', 'Redis (2/10)\n- **Changed on 2026-12-28:** File\n'),
    'RECORD_CHANGED',
  );
  // A change stays one where the record cannot be read around it.
  await refuse(
    text
      .replace('(8/10)', '(8)')
      .replace('Redis (2/10)\n', 'Redis (2/10)\n- **Changed on 2026-12-28:** File\n'),
    'RECORD_CHANGED',
  );
  // A line that only this helper wrote is simply written again.
  writeFileSync(file, text.replace('(8/10)', '(9/10)'));
  await ok(world.recordDecisions(thread));
  assert.equal(read(), text);
});

test('a code span that looks like a change does not stop a repeated record', async (t) => {
  const { world, thread, decide, read } = await implementation(t);
  await decide({ ...question('store'), question: 'Keep `- **Changed on 2026-12-28:** x`?' });
  await ok(world.recordDecisions(thread));
  const text = read();
  assert.match(text, /`- \*\*Changed on /);
  assert.equal((await ok(world.recordDecisions(thread))).result, 'unchanged');
  await decide(question('second'));
  assert.equal((await ok(world.recordDecisions(thread))).result, 'written');
});

// ---- lookup and change ------------------------------------------------------------------------

// A repository whose `main` holds `base` files and whose HEAD adds `files`.
async function branchWorld(t, files, base = {}) {
  const world = await createWorld(t, { approve: false });
  const commit = (entries) => {
    for (const [file, text] of Object.entries(entries)) {
      mkdirSync(dirname(join(world.repo, file)), { recursive: true });
      writeFileSync(join(world.repo, file), text);
    }
    git(world.repo, 'add', '.');
    git(world.repo, 'commit', '-q', '--allow-empty', '-m', 'files');
    return git(world.repo, 'rev-parse', 'HEAD');
  };
  const from = commit(base);
  const range = { cwd: world.repo, base: from, head: commit(files), artifactDir: PLAN_DIR };
  const find = (id, extra = {}) => ok(call(world, 'find', { ...range, id, ...extra }));
  return { world, commit, range, find };
}

const archived = (name) => `${ARCHIVE}/2026-12-28-${name}.md`;

test('find returns the plan, the decision and its current choice', async (t) => {
  const { find } = await branchWorld(t, {
    [archived('package-3')]: recordedPlan([entry('store'), entry('format')], { number: 3 }),
    // A follow-up plan holds no record and is skipped; the plan of an open package is not archived.
    [archived('follow-up')]: planText({ number: 3 }),
    [`${PLAN_DIR}/2026-12-28-package-4.md`]: recordedPlan([entry('store')], { number: 4 }),
    [archived('ordinary')]: planText({ concept: null }),
  });
  const found = await find('3-D2');
  assert.equal(found.result, 'found');
  assert.deepEqual(found.plan, { path: archived('package-3'), concept: CONCEPT, package: 3 });
  assert.equal(found.decision.question, 'Which format?');
  assert.deepEqual(found.decision.current, { label: 'SQLite', score: 8, changed: false });
  assert.deepEqual(await find('3-D9'), {
    result: 'unknown-id',
    id: '3-D9',
    plans: [archived('package-3')],
  });
  assert.equal((await find('4-D1')).result, 'not-delivered');
  assert.equal((await find('3-D1', { concept: '2026-01-01-other' })).result, 'not-delivered');
});

test('find names a missing, a second and an unreadable record', async (t) => {
  const broken = recordedPlan([entry('store')], { number: 5 }).replace('(8/10)', '(high)');
  const { find } = await branchWorld(t, {
    [archived('package-1')]: planText({ number: 1 }),
    [archived('package-2')]: recordedPlan([entry('store')], { number: 2 }),
    [archived('package-2-again')]: recordedPlan([entry('store')], { number: 2 }),
    [archived('package-5')]: broken,
    [archived('package-5-again')]: recordedPlan([entry('store')], { number: 5 }),
  });
  assert.deepEqual(await find('1-D1'), {
    result: 'no-record',
    id: '1-D1',
    plans: [archived('package-1')],
  });
  const several = await find('2-D1');
  assert.deepEqual(
    [several.result, several.plans],
    ['several-records', [archived('package-2-again'), archived('package-2')]],
  );
  assert.deepEqual(await find('5-D1'), {
    result: 'unreadable',
    id: '5-D1',
    plans: [archived('package-5')],
    line: broken.split('\n').findIndex((line) => line.includes('(high)')) + 1,
    reason: 'score',
  });
});

test('find reads only what the branch adds or changes since the merge base', async (t) => {
  const old = recordedPlan([entry('store')], { number: 1 });
  const { world, range, find, commit } = await branchWorld(
    t,
    { [archived('package-2')]: recordedPlan([entry('store')], { number: 2 }) },
    { [archived('package-1')]: old },
  );
  assert.equal((await find('1-D1')).result, 'not-delivered');
  // The delivery base moved on with a plan of its own.
  git(world.repo, 'checkout', '-q', '--detach', range.base);
  const base = commit({ [archived('package-3')]: recordedPlan([entry('store')], { number: 3 }) });
  assert.equal((await find('3-D1', { base })).result, 'not-delivered');
  assert.equal((await find('2-D1', { base })).result, 'found');
  const missing = call(world, 'find', { ...range, head: 'a'.repeat(40), id: '1-D1' });
  assert.equal(await code(missing), 'COMMIT_NOT_FOUND');
});

test('a plan whose package cannot be read stops only an ID nothing else answers', () => {
  const plans = [
    {
      path: 'a.md',
      concept: null,
      package: null,
      record: { state: 'unreadable', line: null, reason: 'file' },
    },
    {
      path: 'b.md',
      concept: CONCEPT,
      package: 1,
      record: parseDecisionRecord(recordedPlan([entry('x')])),
    },
  ];
  assert.equal(findDecision(plans, '1-D1').result, 'found');
  assert.deepEqual(findDecision(plans, '2-D1').plans, ['a.md']);
  assert.equal(findDecision(plans, '2-D1').result, 'unreadable');
});

test('change keeps the original entry, and the last change counts', async (t) => {
  const file = archived('package-1');
  const { world, range, find, commit } = await branchWorld(t, {
    [file]: recordedPlan([entry('store'), entry('format')]),
  });
  const target = join(world.repo, file);
  const original = readFileSync(target, 'utf8');
  const change = (input) =>
    call(world, 'change', { cwd: world.repo, planPath: file, id: '1-D1', ...input });

  assert.equal((await ok(change({ choice: 'SQLite', reason: 'x' }))).result, 'unchanged');
  const checked = await ok(change({ choice: 'File', reason: 'No database.', check: true }));
  assert.deepEqual([checked.result, checked.before, checked.choice], ['valid', 'SQLite', 'File']);
  assert.equal(readFileSync(target, 'utf8'), original);

  await ok(change({ choice: 'File', reason: 'No *database*\nhere.' }));
  world.clock += 24 * 60 * 60 * 1000;
  const followUp = archived('follow-up');
  assert.equal(
    await code(change({ choice: 'A new store', reason: 'x', followUpPlan: followUp })),
    'PLAN_NOT_FOUND',
  );
  writeFileSync(join(world.repo, followUp), planText({ number: 2 }));
  assert.equal(
    await code(change({ choice: 'A new store', reason: 'x', followUpPlan: followUp })),
    'PLAN_INVALID',
  );
  writeFileSync(join(world.repo, followUp), planText({ number: 1 }));
  await ok(change({ choice: 'A new store', reason: 'Neither fits.', followUpPlan: followUp }));

  const text = readFileSync(target, 'utf8');
  const added = [
    '- **Changed on 2026-12-28:** File',
    '  - **Before:** SQLite',
    '  - **Reason:** No \\*database\\* here.',
    '- **Changed on 2026-12-29:** A new store',
    '  - **Before:** File',
    '  - **Reason:** Neither fits.',
    '  - **Follow-up plan:** [2026-12-28-follow-up.md](2026-12-28-follow-up.md)',
    '',
  ].join('\n');
  assert.equal(text.replace(added, ''), original);
  const head = commit({});
  const { decision } = await find('1-D1', { head });
  assert.deepEqual(decision.choice, { label: 'SQLite', score: 8 });
  assert.deepEqual(decision.current, { label: 'A new store', score: null, changed: true });
  assert.deepEqual(
    decision.changes.map(({ date, before, choice, reason, followUpPlan }) => [
      date,
      before,
      choice,
      reason,
      followUpPlan,
    ]),
    [
      ['2026-12-28', 'SQLite', 'File', 'No *database* here.', null],
      ['2026-12-29', 'File', 'A new store', 'Neither fits.', followUp],
    ],
  );
  assert.equal((await find('1-D2', { head })).decision.current.changed, false);

  // The formatter keeps the entries as they are.
  const formatter = spawnSync(OXFMT, [target], { cwd: world.repo, encoding: 'utf8' });
  assert.equal(formatter.status, 0, formatter.stderr);
  assert.equal(readFileSync(target, 'utf8').includes(added), true);

  // A change that does not follow from the one before it was edited by hand.
  const edited = text.replace('  - **Before:** File', '  - **Before:** Redis');
  assert.deepEqual(
    [parseDecisionRecord(edited).state, parseDecisionRecord(edited).reason],
    ['unreadable', 'before'],
  );
  assert.equal(range.artifactDir, PLAN_DIR);
});

// Invariant: two changes of one plan stay two commits of `iterate`, and a decision changed back is one
// more entry whose last one counts.
test('two decisions of one plan change one after another, and one changes back', async (t) => {
  const { world, checkout, commit, intent, check } = await commitWorld(t);
  const file = archived('package-1');
  mkdirSync(join(checkout, ARCHIVE), { recursive: true });
  writeFileSync(join(checkout, file), recordedPlan([entry('store'), entry('format')]));
  git(checkout, 'add', '.');
  const published = commit();
  const item = async (id, choice) => {
    await ok(
      call(world, 'change', { cwd: checkout, planPath: file, id, choice, reason: `${id} now.` }),
    );
    assert.equal((await ok(intent({ paths: [file] }))).result, 'recorded');
    git(checkout, 'add', '--', file);
    return commit();
  };
  const commits = [await item('1-D1', 'File'), await item('1-D2', 'Redis')];
  commits.push(await item('1-D1', 'SQLite'));
  const state = await check(published, commits.at(-1));
  assert.deepEqual([state.result, state.ahead, state.own], ['own', 3, commits.toReversed()]);

  const { decisions } = parseDecisionRecord(readFileSync(join(checkout, file), 'utf8'));
  assert.deepEqual(
    decisions.map(({ id, current, changes }) => [
      id,
      current.label,
      current.changed,
      changes.length,
    ]),
    [
      ['1-D1', 'SQLite', true, 2],
      ['1-D2', 'Redis', true, 1],
    ],
  );
  const range = { cwd: checkout, base: world.head, head: commits.at(-1) };
  const { short } = await ok(call(world, 'changes-render', { ...range, artifactDir: PLAN_DIR }));
  assert.match(short, /\*\*1-D1:\*\* File → SQLite\n- \*\*1-D2:\*\* SQLite → Redis/);
});

test('change refuses blocked texts, unknown IDs and plans without a readable record', async (t) => {
  const file = archived('package-1');
  const plain = archived('plain');
  const { world } = await branchWorld(t, {
    [file]: recordedPlan([entry('store')]),
    [plain]: planText(),
  });
  const target = join(world.repo, file);
  const original = readFileSync(target, 'utf8');
  const input = { cwd: world.repo, planPath: file, id: '1-D1', choice: 'File', reason: 'x' };
  const refuse = async (extra, expected) =>
    assert.equal(await code(call(world, 'change', { ...input, ...extra })), expected);
  for (const check of [true, false]) {
    await refuse({ choice: `Use ${SECRET}`, check }, 'CONTENT_BLOCKED');
    await refuse({ reason: `See ${SECRET}`, check }, 'CONTENT_BLOCKED');
  }
  await refuse({ id: '1-D7' }, 'UNKNOWN_DECISION');
  await refuse({ id: 'D7' }, 'INVALID_INPUT');
  await refuse({ choice: '\u0007' }, 'INVALID_INPUT');
  await refuse({ planPath: plain }, 'RECORD_MISSING');
  await refuse({ planPath: `${PLAN_DIR}/x.md` }, 'INVALID_INPUT');
  await refuse({ planPath: '../x/archive/y.md' }, 'INVALID_INPUT');
  await refuse({ followUpPlan: `${PLAN_DIR}/other.md` }, 'INVALID_INPUT');
  assert.equal(readFileSync(target, 'utf8'), original);
  writeFileSync(target, original.replace('(8/10)', ''));
  await refuse({}, 'RECORD_UNREADABLE');
});

// ---- the block of changed decisions -----------------------------------------------------------

const withChange = (text, ...changes) =>
  text.replace(
    '- **Option:** Redis (2/10)\n',
    `- **Option:** Redis (2/10)\n${changes
      .map(([before, choice, reason]) =>
        [
          `- **Changed on 2026-12-30:** ${choice}`,
          `  - **Before:** ${before}`,
          `  - **Reason:** ${reason}`,
          '',
        ].join('\n'),
      )
      .join('')}`,
  );
const planOf = (text, number = 1) => ({
  path: archived(`package-${number}`),
  concept: CONCEPT,
  package: number,
  record: parseDecisionRecord(text),
});
// As the helper would write a text without code spans into the record.
const escapedLabel = (text) => (text.includes('`') ? text : text.replaceAll('<', '\\<'));
const changedPlan = (...changes) => planOf(withChange(recordedPlan([entry('store')]), ...changes));

test('the block lists every change in full and the choices in short', () => {
  const plans = [
    changedPlan(
      ['SQLite', 'File', 'No database, closes #12 for @someone.'],
      ['File', 'Redis', 'y'],
    ),
    planOf(recordedPlan([entry('store')], { number: 2 }), 2),
    planOf(recordedPlan([entry('store')], { number: 3 }).replace('(8/10)', ''), 3),
  ];
  const { full, short, changes, unreadable } = renderDecisionChanges(plans);
  assert.equal(full.includes('effective-flow-concept-report:'), false);
  assert.deepEqual(
    changes.map(({ id, from, to }) => [id, from, to]),
    [['1-D1', 'SQLite', 'Redis']],
  );
  assert.deepEqual(
    unreadable.map(({ path }) => path),
    [archived('package-3')],
  );
  assert.match(
    full,
    /- \*\*1-D1:\*\* Which store\?\n {2}- 2026-12-30: SQLite → \*\*File\*\*\. Reason/,
  );
  assert.doesNotMatch(full, /closes #|@someone/);
  assert.match(full, /package-3\.md` cannot be read \(line \d+\)/);
  assert.match(short, /- \*\*1-D1:\*\* SQLite → Redis\n/);
  assert.match(short, /package-3\.md` cannot be read/);
  const german = renderDecisionChanges(plans, { language: 'de' });
  assert.match(german.full, /## Geänderte Entscheidungen/);
  // Changed back: the last step, never the same choice twice.
  const back = renderDecisionChanges([
    changedPlan(['SQLite', 'File', 'x'], ['File', 'SQLite', 'y']),
  ]);
  assert.match(back.short, /File → SQLite/);
  const none = renderDecisionChanges([planOf(recordedPlan([entry('store')]))]);
  assert.deepEqual([none.full, none.short], [null, null]);
});

test('a finding in a hand-edited record leaves only that text out of the block', () => {
  const { full, short } = renderDecisionChanges([changedPlan(['SQLite', 'File', `See ${SECRET}`])]);
  assert.equal(`${full}${short}`.includes('hunter2'), false);
  assert.match(full, /SQLite → \*\*File\*\*\. Reason: Text left out/);
});

// Invariant: whatever text a person gave a decision, `changes-apply` takes what `changes-render` made of it,
// and nothing in it can mention a person, close an issue, hide text or act as a marker.
test('a decision text never breaks the block, closes an issue or hides behind a tag', async (t) => {
  const world = await createWorld(t, { approve: false });
  for (const [text, shown] of [
    ['effective-flow-concept-report:', 'effective-flow-concept-report'],
    ['effective-flow-concept-changes:: x', 'effective-flow-concept-changes x'],
    ['@@octocat', 'octocat'],
    ['Fixes: fixes #1', '#1'],
    ['@'.repeat(40) + 'octocat', 'Text left out because of a content finding'],
    ['Return Promise<Result>', 'Return Promise\\<Result>'],
    ['Return `Promise<Result>`', 'Return `Promise<Result>`'],
  ]) {
    const { full, short } = renderDecisionChanges([
      changedPlan(['SQLite', escapedLabel(text), `As ${escapedLabel(text)}`]),
    ]);
    assert.ok(full.includes(`SQLite → **${shown}**`), `${text}: ${full}`);
    assert.ok(short.includes(`SQLite → ${shown}\n`), `${text}: ${short}`);
    for (const body of ['Text', 'x'.repeat(MAX_BODY_CHARS - short.length - 3)]) {
      const { result, form } = await ok(call(world, 'changes-apply', { body, full, short }));
      assert.deepEqual([result, form], ['added', body === 'Text' ? 'full' : 'short']);
    }
  }
  // An open code span of one text pairs with the next one on the line, so a tag there is no code.
  assert.equal(escapeTags('a ` b → `<x>`'), 'a ` b → `\\<x>`');
  assert.equal(escapeTags('``<a>` \\`<b>` ``<c>``'), '``<a>` \\`<b>` ``\\<c>``');
});

test('the block goes above the report or to the end and is replaced where it stands', () => {
  const { full, short } = renderDecisionChanges([changedPlan(['SQLite', 'File', 'x'])]);
  const report = [REPORT_BEGIN, '## Report', CHANGES_BEGIN, '', REPORT_END].join('\n');
  const apply = (body, extra) => applyDecisionChanges({ body, full, short, ...extra });
  const above = apply(`Intro.\n\n${report}\n\nA note.\n`);
  assert.equal(above.result, 'added');
  assert.equal(above.body, `Intro.\n\n${full}\n\n${report}\n\nA note.\n`);
  assert.equal(apply(above.body).result, 'unchanged');
  assert.equal(apply('').body, `${full}\n`);
  assert.equal(apply('Text').body, `Text\n\n${full}\n`);
  assert.equal(apply('A\r\nB').body, `A\r\nB\r\n\r\n${full.replaceAll('\n', '\r\n')}\r\n`);

  const edited = above.body.replace('## Changed decisions', 'Mine');
  assert.deepEqual([apply(edited).result, apply(edited).body], ['replaced', above.body]);
  // A lone marker is no block: it goes, and what stood beside it stays.
  const torn = apply(above.body.replace(`${CHANGES_END}\n`, ''));
  assert.equal(torn.body.split(CHANGES_BEGIN).length, 3, 'the block and the text in the report');
  assert.ok(torn.body.includes(`${full}\n\n${report}`));
  // Markers around the report never take it along.
  const around = apply(`${CHANGES_BEGIN}\nx\n${report}\n${CHANGES_END}\n`);
  assert.ok(around.body.includes(report));
  assert.ok(around.body.startsWith('x\n'));

  const removed = applyDecisionChanges({ body: above.body, full: null, short: null });
  assert.deepEqual([removed.result, removed.form], ['removed', null]);
  assert.equal(removed.body, `Intro.\n\n${report}\n\nA note.\n`);
});

test('a body at its limit gets the short block, or stays as it is', async (t) => {
  const { full, short } = renderDecisionChanges([changedPlan(['SQLite', 'File', 'x'.repeat(400)])]);
  const room = (space) => 'x'.repeat(MAX_BODY_CHARS - space);
  const fits = applyDecisionChanges({ body: room(short.length + 3), full, short });
  assert.deepEqual([fits.result, fits.form, fits.body.length], ['added', 'short', MAX_BODY_CHARS]);
  const body = room(short.length + 2);
  assert.deepEqual(applyDecisionChanges({ body, full, short }), {
    result: 'skipped',
    reason: 'too-long',
    form: null,
    body,
  });
  const world = await createWorld(t, { approve: false });
  const refuse = (input) => code(call(world, 'changes-apply', { body: '', full, short, ...input }));
  assert.equal(await refuse({ short: null }), 'INVALID_INPUT');
  assert.equal(await refuse({ full: 'x' }), 'INVALID_INPUT');
  assert.equal(await refuse({ full: full.replace('File', REPORT_BEGIN) }), 'INVALID_INPUT');
  assert.equal(await refuse({ full: full.replace('File', SECRET) }), 'CONTENT_BLOCKED');
});

test('changes-render reads the changed decisions of a branch', async (t) => {
  const { world, range } = await branchWorld(t, {
    [archived('package-1')]: withChange(recordedPlan([entry('store')]), ['SQLite', 'File', 'x']),
  });
  const data = await ok(call(world, 'changes-render', { ...range, language: 'de' }));
  assert.equal(data.changes[0].plan, archived('package-1'));
  assert.match(data.short, /SQLite → File/);
  assert.equal(
    (await ok(call(world, 'changes-apply', { body: '', full: data.full, short: data.short })))
      .result,
    'added',
  );
});

// ---- own commits ------------------------------------------------------------------------------

async function commitWorld(t) {
  const world = await createWorld(t, { approve: false });
  const checkout = join(world.container, 'iterate');
  git(world.repo, 'worktree', 'add', '-q', '-b', 'integration', checkout, world.head);
  const key = {
    runtimeRoot: world.repo,
    cwd: checkout,
    repository: REPOSITORY,
    pullRequest: 7,
    branch: 'integration',
  };
  const stage = (name) => {
    writeFileSync(join(checkout, name), `${name}\n`);
    git(checkout, 'add', '.');
  };
  const commit = () => {
    git(checkout, 'commit', '-q', '-m', 'change');
    return git(checkout, 'rev-parse', 'HEAD');
  };
  const intent = (extra = {}) => call(world, 'commit-intent', { ...key, ...extra });
  const heads = (prHead, localHead) => ({ ...key, prHead, localHead });
  const check = (...range) => ok(call(world, 'commits-check', heads(...range)));
  const settle = (...range) => ok(call(world, 'commits-settle', heads(...range)));
  const directory = join(world.repo, CONCEPT_RUN_COMMITS_DIR);
  return { world, checkout, key, stage, commit, intent, check, settle, directory };
}

test('a commit is own only with the parent and the tree that were stored before it', async (t) => {
  const { world, checkout, stage, commit, intent, check } = await commitWorld(t);
  assert.equal(await code(intent()), 'NOTHING_STAGED');
  assert.equal((await check(world.head, world.head)).result, 'none');
  stage('a.txt');
  assert.equal((await ok(intent())).result, 'recorded');
  assert.equal((await ok(intent())).result, 'unchanged');
  const first = commit();
  stage('b.txt');
  await ok(intent());
  const second = commit();
  assert.deepEqual(await check(world.head, second), {
    result: 'own',
    ahead: 2,
    behind: 0,
    own: [second, first],
    foreign: [],
  });
  assert.equal((await check(second, first)).behind, 1);

  // A commit whose content changed after the intent, and one nobody announced.
  stage('c.txt');
  await ok(intent());
  stage('hook.txt');
  const changed = commit();
  const { result, own, foreign } = await check(world.head, changed);
  assert.deepEqual([result, own.length, foreign], ['foreign', 2, [changed]]);
  // The same content on another parent is not the recorded commit.
  git(checkout, 'checkout', '-q', '--detach', world.head);
  git(checkout, 'commit', '-q', '--allow-empty', '-m', 'other');
  stage('a.txt');
  const elsewhere = commit();
  assert.equal((await check(world.head, elsewhere)).result, 'foreign');
});

test('stored commits belong to one pull request and branch', async (t) => {
  const { world, key, stage, commit, intent } = await commitWorld(t);
  stage('a.txt');
  await ok(intent());
  const head = commit();
  for (const extra of [{ pullRequest: 8 }, { branch: 'other' }, { repository: 'github.com/a/b' }]) {
    const input = { ...key, ...extra, prHead: world.head, localHead: head };
    assert.equal((await ok(call(world, 'commits-check', input))).result, 'foreign');
  }
});

// Invariant: the helpers name a forge by its host alone, so a port never splits the record in two.
test('a repository with a port is the same as the one without', async (t) => {
  const { world, key, stage, commit } = await commitWorld(t);
  stage('a.txt');
  const forge = (host) => ({ ...key, repository: `${host}/example/project` });
  await ok(call(world, 'commit-intent', forge('git.example.com:3000')));
  const range = { prHead: world.head, localHead: commit() };
  const checked = (host) => ok(call(world, 'commits-check', { ...forge(host), ...range }));
  assert.equal((await checked('git.example.com')).result, 'own');
  assert.equal((await checked('git.example.com:3000')).result, 'own');
  const refused = { ...forge('git.example.com:x'), ...range };
  assert.equal(await code(call(world, 'commits-check', refused)), 'INVALID_INPUT');
});

test('settling drops published and superseded entries and the file with the last one', async (t) => {
  const { world, stage, commit, intent, check, settle, directory } = await commitWorld(t);
  stage('a.txt');
  await ok(intent());
  // Announced and then prepared differently: the first intent never becomes a commit.
  stage('b.txt');
  await ok(intent());
  const first = commit();
  stage('c.txt');
  await ok(intent());
  const second = commit();
  assert.deepEqual(await settle(first, second), { removed: 2, kept: 1 });
  assert.equal((await check(first, second)).result, 'own');
  assert.deepEqual(await settle(second, second), { removed: 1, kept: 0 });
  assert.equal(spawnSync('ls', [directory], { encoding: 'utf8' }).stdout, '');
  assert.deepEqual(await settle(second, second), { removed: 0, kept: 0 });
  assert.equal(existsSync(join(world.repo, '.effective-flow')), true);
});

test('a damaged record of own commits proves nothing', async (t) => {
  const { world, key, stage, commit, intent, directory } = await commitWorld(t);
  stage('a.txt');
  await ok(intent());
  const localHead = commit();
  const [name] = spawnSync('ls', [directory], { encoding: 'utf8' }).stdout.split('\n');
  writeFileSync(join(directory, name), '{ broken');
  const input = { ...key, prHead: world.head, localHead };
  assert.equal(await code(call(world, 'commits-check', input)), 'COMMIT_RECORD_INVALID');
});

// Invariant: `commit create` stages by itself, so the intent has to know the tree of its commit before
// anything is staged, and must leave the index alone.
test('an intent for paths is the tree of the commit that later stages exactly them', async (t) => {
  const { world, checkout, stage, commit, intent, check } = await commitWorld(t);
  stage('gone.txt');
  await ok(intent());
  const before = commit();
  unlinkSync(join(checkout, 'gone.txt'));
  writeFileSync(join(checkout, 'a [1].txt'), 'a\n');
  writeFileSync(join(checkout, 'other.txt'), 'of another item\n');
  const paths = ['a [1].txt', 'gone.txt'];
  const { result, parent, tree } = await ok(intent({ paths }));
  assert.deepEqual([result, parent], ['recorded', before]);
  assert.equal(git(checkout, 'diff', '--cached', '--name-only'), '');
  git(checkout, '--literal-pathspecs', 'add', '--', ...paths);
  const head = commit();
  assert.equal(git(checkout, 'rev-parse', 'HEAD^{tree}'), tree);
  assert.equal((await check(world.head, head)).result, 'own');
  assert.equal(await code(intent({ paths: ['a [1].txt'] })), 'NOTHING_STAGED');
  for (const refused of [[], ['../x'], ['/x'], ['a//b'], ['a\0b'], 'a']) {
    assert.equal(await code(intent({ paths: refused })), 'INVALID_INPUT');
  }
});

// ---- the files of an item ----------------------------------------------------------------------

async function itemWorld(t) {
  const world = await createWorld(t, { approve: false });
  const path = (name) => join(world.repo, name);
  const write = (name, text) => {
    mkdirSync(dirname(path(name)), { recursive: true });
    writeFileSync(path(name), text);
  };
  const read = (name) => readFileSync(path(name), 'utf8');
  const commit = () => {
    git(world.repo, 'add', '.');
    git(world.repo, 'commit', '-q', '-m', 'state');
  };
  for (const name of ['spec.md', 'plan.md', 'code.js']) write(name, 'old\n');
  commit();
  const files = async (step, item, paths, owner = 'iterate-1', extra = {}) =>
    ok(
      call(world, `files-${step}`, {
        ...{ runtimeRoot: world.repo, cwd: world.repo, owner, item },
        ...(paths === undefined ? {} : { paths }),
        ...extra,
      }),
    );
  const status = () => git(world.repo, 'status', '--porcelain');
  return { world, path, write, read, commit, files, status };
}

// Invariant: an item takes no file somebody else changed, and ending there touches none.
test('an item that finds an edit in one of its files leaves it alone', async (t) => {
  const { write, read, files, status } = await itemWorld(t);
  write('spec.md', 'edit of a person\n');
  assert.deepEqual(await files('begin', '3-D5', ['plan.md', 'spec.md', 'new.md']), {
    result: 'changed',
    changed: ['spec.md'],
  });
  const none = { result: 'clean', restored: [], deleted: [], left: [] };
  assert.deepEqual(await files('clean', '3-D5'), none);
  assert.equal(read('spec.md'), 'edit of a person\n');
  // Found only after the follow-up plan was written: that plan goes, the edit stays.
  assert.equal((await files('begin', '3-D6', ['plan.md', 'new.md'])).result, 'ready');
  write('new.md', 'follow-up\n');
  await files('wrote', '3-D6', ['new.md']);
  assert.equal((await files('begin', '3-D6', ['spec.md'])).result, 'changed');
  assert.deepEqual(await files('clean', '3-D6'), { ...none, deleted: ['new.md'] });
  assert.equal(status(), 'M spec.md');
});

test('an ended item gives back what its helpers wrote and keeps an earlier commit', async (t) => {
  const { world, write, read, path, commit, files, status } = await itemWorld(t);
  const paths = ['plan.md', 'spec.md', 'open [1].md', 'archive/open [1].md'];
  await files('begin', '3-D5', paths);
  write('plan.md', 'old\nfirst change\n');
  await files('wrote', '3-D5', ['plan.md']);
  commit();
  assert.deepEqual((await files('clean', '3-D5')).restored, []);

  await files('begin', '3-D6', paths);
  write('open [1].md', 'follow-up\n');
  await files('wrote', '3-D6', ['open [1].md']);
  write('code.js', 'rejected\n');
  assert.equal((await files('begin', '3-D6', paths)).result, 'ready');
  unlinkSync(path('open [1].md'));
  write('archive/open [1].md', 'follow-up\n');
  write('spec.md', 'new\n');
  await files('wrote', '3-D6', paths);
  git(world.repo, '--literal-pathspecs', 'add', '--', 'spec.md', 'archive/open [1].md');
  write('plan.md', 'old\nfirst change\nsecond\n');
  await files('wrote', '3-D6', ['plan.md']);
  const { restored, deleted, left } = await files('clean', '3-D6');
  assert.deepEqual([restored, deleted, left], [['plan.md', 'spec.md'], [paths[3]], []]);
  assert.equal(read('plan.md'), 'old\nfirst change\n');
  assert.equal(status(), 'M code.js');
  assert.equal(
    spawnSync('ls', [join(world.repo, CONCEPT_RUN_ITEMS_DIR)], { encoding: 'utf8' }).stdout,
    '',
  );
});

test('an edit during the item stays, is named and stops the next item on that file', async (t) => {
  const { write, read, files } = await itemWorld(t);
  const paths = ['plan.md', 'spec.md'];
  await files('begin', '3-D5', paths);
  write('spec.md', 'written\n');
  await files('wrote', '3-D5', ['spec.md']);
  write('spec.md', 'written\nand edited by a person\n');
  write('plan.md', 'old\nchange\n');
  assert.deepEqual(await files('wrote', '3-D5', ['plan.md']), {
    result: 'changed',
    changed: ['spec.md'],
  });
  assert.deepEqual(await files('clean', '3-D5'), {
    ...{ result: 'left', restored: ['plan.md'], deleted: [], left: ['spec.md'] },
  });
  assert.equal(read('spec.md'), 'written\nand edited by a person\n');
  assert.deepEqual((await files('begin', '3-D6', paths)).changed, ['spec.md']);
  assert.equal((await files('begin', '3-D7', ['plan.md'])).result, 'ready');
  // An edit of a file no helper wrote yet is no work of the item either.
  write('plan.md', 'mine\n');
  assert.deepEqual((await files('begin', '3-D7', ['plan.md'])).changed, ['plan.md']);
  assert.deepEqual((await files('clean', '3-D7')).left, ['plan.md']);
});

// Invariant: only what a call reported as written belongs to the item. An edit made before a refused call,
// or right after a successful one, is named and stays.
test('an edit around a helper call is never taken for its work', async (t) => {
  const { world, write, read, commit, files } = await itemWorld(t);
  const plan = archived('package-1');
  write(plan, recordedPlan([entry('store')]));
  commit();
  const change = (choice) =>
    call(world, 'change', { cwd: world.repo, planPath: plan, id: '1-D1', choice, reason: 'x' });
  await files('begin', '1-D1', [plan]);
  const edited = `${read(plan)}\nMine.\n`;
  write(plan, edited);
  assert.equal(await code(change(SECRET)), 'CONTENT_BLOCKED');
  assert.deepEqual((await files('clean', '1-D1')).left, [plan]);
  assert.equal(read(plan), edited);

  commit();
  await files('begin', '1-D1', [plan]);
  const { sha256 } = await ok(change('File'));
  const written = read(plan);
  const wrote = () => files('wrote', '1-D1', [plan], 'iterate-1', { sha256 });
  write(plan, `${written}Later.\n`);
  assert.deepEqual(await wrote(), { result: 'changed', changed: [plan] });
  assert.deepEqual((await files('clean', '1-D1')).left, [plan]);
  assert.equal(read(plan), `${written}Later.\n`);

  write(plan, edited);
  await files('begin', '1-D1', [plan]);
  write(plan, written);
  assert.equal((await wrote()).result, 'recorded');
  assert.deepEqual((await files('clean', '1-D1')).restored, [plan]);
  assert.equal(read(plan), edited);
  const input = { runtimeRoot: world.repo, cwd: world.repo, owner: 'iterate-1', item: '1-D1' };
  const two = call(world, 'files-wrote', { ...input, paths: ['a', 'b'], sha256 });
  assert.equal(await code(two), 'INVALID_INPUT');
});

test('a call that stopped half way leaves its files, named and out of the next item', async (t) => {
  const { write, read, files } = await itemWorld(t);
  await files('begin', '3-D5', ['spec.md', 'plan.md', 'open.md']);
  write('open.md', 'follow-up\n');
  await files('wrote', '3-D5', ['open.md']);
  write('spec.md', 'applied\n');
  const { deleted, left } = await files('clean', '3-D5');
  assert.deepEqual([deleted, left], [['open.md'], ['spec.md']]);
  assert.equal(read('spec.md'), 'applied\n');
  assert.equal((await files('begin', '3-D6', ['spec.md'])).result, 'changed');
});

test('a version somebody staged keeps the file and its index entry', async (t) => {
  const { world, write, files, status } = await itemWorld(t);
  const staged = (name) => git(world.repo, 'show', `:${name}`);
  const paths = ['plan.md', 'spec.md', 'new.md'];
  await files('begin', '3-D5', paths);
  for (const name of paths) write(name, 'staged by a person\n');
  git(world.repo, 'add', '.');
  for (const name of paths) write(name, 'written\n');
  await files('wrote', '3-D5', paths);
  const kept = await files('clean', '3-D5');
  assert.deepEqual([kept.restored, kept.deleted, kept.left], [[], [], paths]);
  for (const name of paths) assert.equal(staged(name), 'staged by a person');
  // The item's own content in the index goes with the file, and so does a file the item deleted.
  git(world.repo, 'reset', '-q', '--hard');
  await files('begin', '3-D6', paths);
  for (const name of ['plan.md', 'new.md']) write(name, 'written\n');
  unlinkSync(join(world.repo, 'spec.md'));
  await files('wrote', '3-D6', paths);
  git(world.repo, 'add', '-A', '--', 'plan.md', 'spec.md', 'new.md');
  const own = await files('clean', '3-D6');
  assert.deepEqual([own.restored, own.deleted], [['plan.md', 'spec.md'], ['new.md']]);
  assert.equal(status(), '');
});

test('a correction pass and a resume continue with the files the item wrote', async (t) => {
  const { world, write, files } = await itemWorld(t);
  await files('begin', '3-D5', ['plan.md']);
  write('plan.md', 'old\nchange\n');
  await files('wrote', '3-D5', ['plan.md']);
  assert.equal((await files('begin', '3-D5', ['plan.md'])).result, 'ready');
  // Another round knows nothing of it and neither takes nor cleans the file.
  assert.equal((await files('begin', '3-D5', ['plan.md'], 'iterate-2')).result, 'changed');
  assert.deepEqual((await files('clean', '3-D5', undefined, 'iterate-2')).restored, []);
  const input = { runtimeRoot: world.repo, cwd: world.repo, owner: 'iterate-1', item: '3-D5' };
  const wrote = (paths) => code(call(world, 'files-wrote', { ...input, paths }));
  assert.equal(await wrote(['spec.md']), 'FILE_NOT_BEGUN');
  assert.deepEqual((await files('clean', '3-D5')).restored, ['plan.md']);
});

// ---- a pull request of a concept ----------------------------------------------------------------

// Invariant: a plan a person implemented without a run may name a concept package, and its pull request
// stays an ordinary one. Only what a run leaves counts.
test('the branch tells a pull request of a concept run from an ordinary one', async (t) => {
  const { world, commit, range } = await branchWorld(t, {
    [archived('ordinary')]: planText({ concept: null }),
    [archived('attended')]: planText(),
    [archived('attended-torn')]: planText().replace(`${CONCEPT}#1`, 'broken'),
    [`${PLAN_DIR}/2026-12-28-open.md`]: planText({ number: 2 }),
  });
  const check = (extra) =>
    ok(
      call(world, 'pull-request-check', {
        ...range,
        runtimeRoot: world.repo,
        repository: REPOSITORY,
        pullRequest: 7,
        ...extra,
      }),
    );
  const ordinary = {
    concept: false,
    evidence: [],
    concepts: [],
    deliveryOrder: [],
    run: null,
    unreadableRuns: [],
  };
  assert.deepEqual(await check(), ordinary);

  const planned = commit({ [archived('package-1')]: recordedPlan([entry('store')]) });
  assert.deepEqual(await check({ head: planned }), {
    ...ordinary,
    concept: true,
    evidence: ['archived-plans'],
    concepts: [CONCEPT],
  });
  const order = `${ARCHIVE}/${CONCEPT}.delivery-order.json`;
  const ordered = commit({ [order]: '{}' });
  const listed = await check({ base: planned, head: ordered });
  assert.deepEqual([listed.evidence, listed.deliveryOrder], [['delivery-order'], [order]]);
  // What the base already holds is no evidence.
  assert.equal((await check({ base: ordered, head: ordered })).concept, false);
  // Bytes nobody can decode are judged by the markers in them, so an ordinary file stops nothing.
  const latin = (text) => Buffer.concat([Buffer.from([0xe9, 0x0a]), Buffer.from(text)]);
  const foreign = commit({ [archived('latin')]: latin('text\n') });
  assert.equal((await check({ base: ordered, head: foreign })).concept, false);
  const damaged = commit({ [archived('latin')]: latin(recordedPlan([entry('store')])) });
  assert.equal((await check({ base: ordered, head: damaged })).concept, true);
  // A record or a header nobody can read still belongs to a run when the file holds record markers.
  const record = recordedPlan([entry('store')]);
  for (const text of [record.replace(`${CONCEPT}#1`, 'broken'), record.replace(RECORD_END, '')]) {
    const torn = commit({ [archived('torn')]: text });
    assert.deepEqual((await check({ base: ordered, head: torn })).evidence, ['archived-plans']);
  }
});

// Invariant: `plan.dir` may be the root of the repository, and the check runs for every pull request.
test('a plan directory at the root of the repository works in every branch operation', async (t) => {
  const plan = 'archive/2026-12-28-package-3.md';
  const { world, range, find } = await branchWorld(t, {
    [plan]: recordedPlan([entry('store')], { number: 3 }),
  });
  const root = { ...range, artifactDir: '.' };
  const check = { runtimeRoot: world.repo, repository: REPOSITORY, pullRequest: 7 };
  const { evidence, concepts } = await ok(call(world, 'pull-request-check', { ...root, ...check }));
  assert.deepEqual([evidence, concepts], [['archived-plans'], [CONCEPT]]);
  const found = await find('3-D1', { artifactDir: '.' });
  assert.deepEqual([found.result, found.plan.path], ['found', plan]);
  assert.equal((await call(world, 'changes-render', root)).ok, true);
  for (const artifactDir of ['', './docs', 'docs/.', '..', 'docs/../plan', '/docs']) {
    const refused = call(world, 'pull-request-check', { ...range, ...check, artifactDir });
    assert.equal(await code(refused), 'INVALID_INPUT', artifactDir);
  }
});

test('the newest run that recorded the pull request is found, open or closed', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const check = (extra) =>
    ok(
      call(world, 'pull-request-check', {
        runtimeRoot: world.repo,
        cwd: world.repo,
        repository: REPOSITORY,
        pullRequest: 7,
        base: world.head,
        head: world.head,
        artifactDir: PLAN_DIR,
        ...extra,
      }),
    );
  assert.equal((await check()).concept, false);
  world.editRecord((record) => (record.pullRequest = 7));
  const { evidence, run } = await check();
  assert.deepEqual(evidence, ['run']);
  assert.deepEqual(run, {
    conceptRunId: world.conceptRunId,
    concept: CONCEPT,
    status: 'open',
    checkout: null,
  });
  world.editRecord((record) => (record.status = 'closed'));
  assert.equal((await check()).run.status, 'closed');
  assert.equal((await check({ pullRequest: 8 })).concept, false);
  assert.equal((await check({ repository: 'github.com/example/other' })).run, null);
  writeFileSync(world.recordPath(), '{ broken');
  const damaged = await check();
  assert.deepEqual([damaged.concept, damaged.unreadableRuns], [false, [world.conceptRunId]]);
});

// ---- the CLI ----------------------------------------------------------------------------------

test('the CLI writes one envelope and exits 2 for rejected input', async () => {
  const run = async (argv, input) => {
    let out = '';
    let exit = 0;
    await main(argv, {
      input,
      stdout: { write: (chunk) => (out += chunk) },
      stderr: { write: () => {} },
      setExitCode: (value) => (exit = value),
    });
    return { envelope: JSON.parse(out), exit };
  };
  const { envelope, exit } = await run(['changes-apply'], { body: 'x', full: null, short: null });
  assert.deepEqual([envelope.data, exit], [{ result: 'unchanged', form: null, body: 'x' }, 0]);
  for (const [argv, input] of [
    [['nothing'], {}],
    [['find', 'x'], {}],
    [['find'], { id: '1-D1' }],
    [['changes-apply'], { body: 'x', full: null, short: null, more: 1 }],
  ]) {
    const refused = await run(argv, input);
    assert.deepEqual([refused.envelope.error.code, refused.exit], ['INVALID_INPUT', 2]);
  }
});
