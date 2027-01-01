// The plan reader and the spec reader pair each opening delimiter with its closing one and read
// headings, fields and requirements line by line. These tests hold two properties: the result
// equals a plain reference definition, and the readers' work grows linearly with file size.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { executedBlocks } from './support/executed-blocks.mjs';
import {
  classifyPlanText,
  inventoryLines,
  planSectionsByMeaning,
} from '../src/scripts/plan-lint-core.mjs';
import { parseSpec } from '../src/scripts/capability-specs-core.mjs';
import { parseDeltaSections } from '../src/scripts/requirement-deltas-parse-core.mjs';
import { headingOf } from '../src/scripts/system-state-forms-core.mjs';

const SEED = 20270101;
const SAMPLES = 3000;

// ---------------------------------------------------------------------------------------------
// Seeded text generator

function generator(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const int = (low, high) => low + Math.floor(next() * (high - low + 1));
  const pick = (list) => list[int(0, list.length - 1)];
  return { next, int, pick };
}

const INDENTS = ['', '', '', ' ', '  ', '   ', '    ', '\t'];
const SUFFIXES = ['', '', '', '', '  ', '\t', ' \t ', 'js', ' js', ' x ', ' a`b', '`'];

function fenceLine(random) {
  // Short fences dominate, so that both closed and unclosed openers are common.
  const length = random.pick([3, 3, 3, 4, 4, 5, 6, 7]);
  return `${random.pick(INDENTS)}${random.pick(['`', '~']).repeat(length)}${random.pick(SUFFIXES)}`;
}

function document(random, otherLine) {
  const count = random.int(0, 14);
  const lines = [];
  for (let index = 0; index < count; index += 1) {
    lines.push(random.next() < 0.5 ? fenceLine(random) : otherLine(random, index));
  }
  const newline = random.pick(['\n', '\n', '\r\n']);
  return lines.join(newline) + random.pick(['', newline]);
}

// ---------------------------------------------------------------------------------------------
// Reference: plan line inventory

function referenceInventory(text) {
  const lines = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const inventory = [];
  let index = 0;
  while (index < lines.length) {
    const opening = lines[index].match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    let close = -1;
    if (opening && !(opening[1][0] === '`' && opening[2].includes('`'))) {
      for (let cursor = index + 1; cursor < lines.length && close === -1; cursor += 1) {
        const closing = lines[cursor].match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
        if (closing && closing[1][0] === opening[1][0] && closing[1].length >= opening[1].length) {
          close = cursor;
        }
      }
    }
    if (close === -1) {
      inventory.push({ text: lines[index], number: index + 1, inFence: false });
      index += 1;
      continue;
    }
    for (; index <= close; index += 1) {
      inventory.push({ text: lines[index], number: index + 1, inFence: true });
    }
  }
  return inventory;
}

// Invariant: the plan line inventory marks exactly the lines of closed fences. An opener without
// a closer stays content; a closer repeats the opener's character at least as often and carries
// no info string.
test('plan line inventory equals the search-the-rest definition', () => {
  const random = generator(SEED);
  const other = (source) =>
    source.pick(['', '## Open points', 'prose', '- item ``` tail', '**Plan status:** x']);
  let closed = 0;
  let unclosed = 0;
  for (let sample = 0; sample < SAMPLES; sample += 1) {
    const text = (sample % 7 === 0 ? '\uFEFF' : '') + document(random, other);
    const expected = referenceInventory(text);
    if (expected.some((entry) => entry.inFence)) closed += 1;
    if (expected.some((entry) => !entry.inFence && /^ {0,3}(~{3}|`{3}[^`]*$)/.test(entry.text))) {
      unclosed += 1;
    }
    assert.deepEqual(
      inventoryLines(text),
      expected,
      `seed ${SEED}, sample ${sample}: ${JSON.stringify(text)}`,
    );
  }
  assert.ok(closed > SAMPLES / 10, `closed fences generated: ${closed}`);
  assert.ok(unclosed > SAMPLES / 10, `unclosed openers generated: ${unclosed}`);
});

// ---------------------------------------------------------------------------------------------
// Reference: inline code spans, observed through the reported template placeholders

const TOKENS = ['[Title]', '[Titel]', '[planned change]', '[measurable criterion]'];

function referenceSpans(text) {
  const runs = [...text.matchAll(/`+/g)].map((match) => ({
    start: match.index,
    length: match[0].length,
  }));
  const spans = [];
  let unpaired = 0;
  for (let index = 0; index < runs.length; index += 1) {
    let close = index + 1;
    while (close < runs.length && runs[close].length !== runs[index].length) close += 1;
    if (close === runs.length) {
      unpaired += 1;
      continue;
    }
    spans.push({ start: runs[index].start, end: runs[close].start + runs[close].length });
    index = close;
  }
  return { spans, unpaired };
}

// Invariant: a placeholder inside an inline code span is quoted content and is not reported; a
// backtick run opens a span that the next run of the same length closes, and an unmatched run is
// literal text.
test('placeholders outside code spans equal the search-the-rest definition', () => {
  const random = generator(SEED);
  let paired = 0;
  let unpaired = 0;
  for (let sample = 0; sample < SAMPLES; sample += 1) {
    const lines = [];
    const expected = [];
    const lineCount = random.int(1, 3);
    for (let number = 1; number <= lineCount; number += 1) {
      let line = '- ';
      for (let part = random.int(0, 14); part > 0; part -= 1) {
        const kind = random.next();
        if (kind < 0.45) line += '`'.repeat(random.int(1, 5));
        else if (kind < 0.7) line += random.pick(TOKENS);
        else line += random.pick([' ', 'a', ' and ', '[', ']']);
      }
      lines.push(line);
      const found = referenceSpans(line);
      paired += found.spans.length;
      unpaired += found.unpaired;
      const hits = [];
      for (const token of TOKENS) {
        for (let at = line.indexOf(token); at !== -1; at = line.indexOf(token, at + 1)) {
          const end = at + token.length;
          if (!found.spans.some((span) => at < span.end && end > span.start)) {
            hits.push({ token, at });
          }
        }
      }
      hits.sort((left, right) => left.at - right.at);
      expected.push(...hits.map(({ token }) => ({ token, line: number })));
    }
    const text = lines.join('\n');
    assert.deepEqual(
      classifyPlanText(text).placeholders,
      expected,
      `seed ${SEED}, sample ${sample}: ${JSON.stringify(text)}`,
    );
  }
  assert.ok(paired > SAMPLES / 4, `closed spans generated: ${paired}`);
  assert.ok(unpaired > SAMPLES / 4, `unmatched runs generated: ${unpaired}`);
});

// ---------------------------------------------------------------------------------------------
// Reference: spec fences

// An unterminated opener line itself counts as fenced, and scanning restarts after it.
function referenceSpecFences(lines) {
  const flags = lines.map(() => false);
  const unterminated = [];
  let closed = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const opener = lines[index].match(/^\s{0,3}(`{3,}|~{3,})/);
    if (!opener) continue;
    flags[index] = true;
    let close = index + 1;
    for (; close < lines.length; close += 1) {
      const closer = lines[close].match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
      if (closer && closer[1][0] === opener[1][0] && closer[1].length >= opener[1].length) break;
    }
    if (close === lines.length) {
      unterminated.push(index);
      continue;
    }
    closed += 1;
    flags.fill(true, index, close + 1);
    index = close;
  }
  return { flags, unterminated, closed };
}

// Invariant: a requirement heading counts only outside a fence, and every opener without a closer
// is reported once per subject without hiding the lines after it.
test('spec fence handling equals the search-the-rest definition', () => {
  const random = generator(SEED);
  let closed = 0;
  let open = 0;
  for (let sample = 0; sample < SAMPLES; sample += 1) {
    const other = (source, index) =>
      source.pick([
        '',
        'prose',
        `## API-${String(index + 1).padStart(3, '0')}: Name`,
        `## API-${String(index + 1).padStart(3, '0')}: Name`,
        // A distinct info string makes each such opener observable on its own.
        `${source.pick(['```', '~~~~'])} info-${index}`,
      ]);
    const text = document(random, other);
    const lines = text.split('\n').map((line) => line.replace(/\r$/, ''));
    if (lines.at(-1) === '') lines.pop();
    const reference = referenceSpecFences(lines);
    closed += reference.closed;
    open += reference.unterminated.length;

    const subjects = new Map();
    for (const index of reference.unterminated) {
      const subject = lines[index].trim().slice(0, 80);
      if (!subjects.has(subject)) subjects.set(subject, index + 1);
    }
    const requirements = lines.flatMap((line, index) => {
      const heading = line.match(/^## (API-\d{3}): /);
      return heading && !reference.flags[index] ? [{ id: heading[1], line: index + 1 }] : [];
    });

    const parsed = parseSpec(text);
    const context = `seed ${SEED}, sample ${sample}: ${JSON.stringify(text)}`;
    assert.deepEqual(
      parsed.requirements.map(({ id, line }) => ({ id, line })),
      requirements,
      context,
    );
    assert.deepEqual(
      parsed.diagnostics
        .filter((entry) => entry.code === 'spec-unterminated-fence')
        .map(({ subject, line }) => [subject, line]),
      [...subjects],
      context,
    );
  }
  assert.ok(closed > SAMPLES / 2, `closed fences generated: ${closed}`);
  assert.ok(open > SAMPLES / 2, `unclosed openers generated: ${open}`);
});

// ---------------------------------------------------------------------------------------------
// Reference: headings, delta fields and delta fences as single expressions

const LINE_PARTS = [
  '#',
  '##',
  ' ',
  '  ',
  '\t',
  'a',
  'C#',
  'word',
  '\u00a0',
  '\u2028',
  '\u2029',
  '`',
];

function lineOf(random, starts, parts = LINE_PARTS) {
  let line = random.pick(starts);
  for (let part = random.int(0, 7); part > 0; part -= 1) line += random.pick(parts);
  return line;
}

// Invariant: a heading's title is trimmed and loses one closing `#` sequence, which counts only
// after whitespace.
test('heading titles equal the single-expression definition', () => {
  const random = generator(SEED);
  let headings = 0;
  for (let sample = 0; sample < SAMPLES * 4; sample += 1) {
    const line = lineOf(random, ['# ', '## ', '###\t', '#', '#######', ' ## ', '']);
    const match = line.match(/^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/);
    const expected = match ? { level: match[1].length, title: match[2].trim() } : null;
    if (expected) headings += 1;
    assert.deepEqual(headingOf(line), expected, `sample ${sample}: ${JSON.stringify(line)}`);
  }
  assert.ok(headings > SAMPLES, `headings generated: ${headings}`);
});

// Invariant: the plan title is the trimmed text of the first level-one heading that holds text.
test('plan titles equal the single-expression definition', () => {
  const random = generator(SEED);
  const parts = LINE_PARTS.filter((part) => part !== '`');
  let titles = 0;
  for (let sample = 0; sample < SAMPLES; sample += 1) {
    const line = lineOf(random, ['# ', '#\t', '#', '   # ', '    # ', '## ', ''], parts);
    const expected = line.match(/^ {0,3}#[ \t]+(.*)$/)?.[1].trim() || null;
    if (expected) titles += 1;
    assert.equal(classifyPlanText(line).title, expected, JSON.stringify(line));
  }
  assert.ok(titles > SAMPLES / 10, `titles generated: ${titles}`);
});

// Invariant: a plan section ends at the next heading of level one or two, indented by at most
// three spaces.
test('plan section ends equal the single-expression definition', () => {
  const random = generator(SEED);
  let ends = 0;
  for (let sample = 0; sample < SAMPLES; sample += 1) {
    const line = lineOf(random, ['# ', '##', '##\t', '### ', '   ## ', '    ## ', '#a', '']);
    const match = line.match(/^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/);
    const endsSection = match !== null && match[1].length <= 2;
    if (endsSection) ends += 1;
    const text = ['# T', '', '## Requirement deltas', 'a', line, 'b'].join('\n');
    const [section] = planSectionsByMeaning(text, 'Requirement deltas');
    assert.deepEqual(section.body, endsSection ? ['a'] : ['a', line, 'b'], JSON.stringify(line));
  }
  assert.ok(ends > SAMPLES / 10 && ends < SAMPLES, `section ends generated: ${ends}`);
});

const HASH = 'a'.repeat(64);
const deltaSection = (body) => [{ heading: '## Requirement deltas', line: 1, body }];

// Invariant: a delta field's value is the text after the colon without surrounding blanks.
test('delta field values equal the single-expression definition', () => {
  const random = generator(SEED);
  const parts = ['api', '-x', ' ', '  ', '\t', '`', '\u00a0', '\u2028', ':'];
  let valid = 0;
  for (let sample = 0; sample < SAMPLES; sample += 1) {
    const line = lineOf(random, ['Capability:', 'Capability: ', ' Capability:\t', 'x'], parts);
    const match = line.trim().match(/^(Capability):[ \t]*(.*?)[ \t]*$/);
    const value = match ? match[2].replace(/^`(.*)`$/s, '$1') : null;
    const parsed = parseDeltaSections(deltaSection(['### remove API-001', `Base: ${HASH}`, line]));
    const context = `sample ${sample}: ${JSON.stringify(line)}`;
    if (value === null || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) {
      if (value !== null) valid += 1;
      assert.deepEqual(
        parsed.deltas.map(({ capability }) => capability),
        [value],
        context,
      );
    } else {
      assert.deepEqual(
        parsed.failures.map(({ subject }) => subject),
        [`API-001: capability ${value}`.trim().slice(0, 120)],
        context,
      );
    }
  }
  assert.ok(valid > SAMPLES / 50, `valid values generated: ${valid}`);
});

// Invariant: a delta's record block opens with a complete fence run and the info string
// `markdown` or `md`; an info string holds no backtick.
test('delta record fences equal the single-expression definition', () => {
  const random = generator(SEED);
  const record = [
    '## API-001: Name',
    '',
    'The system MUST answer.',
    '',
    '### Scenario: s',
    '',
    '- WHEN a',
    '- THEN b',
  ];
  let accepted = 0;
  for (let sample = 0; sample < SAMPLES; sample += 1) {
    const run = random.pick(['`', '~']).repeat(random.int(3, 6));
    const info = lineOf(
      random,
      ['md', ' markdown', '\tMD', 'js', ''],
      [' ', '\t', 'x', '~', '`', '\u2028'],
    );
    const opener = `${random.pick(['', ' ', '   '])}${run}${info}`;
    const match = opener.match(/^ {0,3}(`{3,}|~{3,})[ \t]*([^`\s]*)[^`]*$/);
    const expected = match !== null && ['markdown', 'md'].includes(match[2].toLowerCase());
    if (expected) accepted += 1;
    const body = ['### modify API-001', `Base: ${HASH}`, '', opener, ...record, run];
    const parsed = parseDeltaSections(deltaSection(body));
    assert.equal(parsed.deltas.length, expected ? 1 : 0, JSON.stringify(opener));
  }
  assert.ok(accepted > SAMPLES / 10, `accepted fences generated: ${accepted}`);
});

// Invariant: every requirement that shares its ID with another one carries the duplicate code,
// each repeated ID is reported once at its second heading, and a retired ID is listed once.
test('duplicate requirement IDs equal the compare-all definition', () => {
  const random = generator(SEED);
  let repeated = 0;
  for (let sample = 0; sample < SAMPLES / 10; sample += 1) {
    const ids = repeatLines(random.int(1, 8), () => `API-00${random.int(1, 6)}`);
    const retired = repeatLines(random.int(0, 5), () => `OLD-00${random.int(1, 3)}`);
    const text = [
      '# T',
      ...ids.map((id) => `## ${id}: Name`),
      '## Retired',
      ...retired.map((id) => `- ${id}`),
    ].join('\n');
    const parsed = parseSpec(text);
    const isDuplicate = (id) => ids.filter((other) => other === id).length > 1;
    assert.deepEqual(
      parsed.requirements.map(({ codes }) => codes.filter((c) => c === 'spec-duplicate-id').length),
      ids.map((id) => (isDuplicate(id) ? 1 : 0)),
      text,
    );
    const reports = ids.flatMap((id, index) =>
      ids.slice(0, index).filter((other) => other === id).length === 1
        ? [{ code: 'spec-duplicate-id', subject: id, line: index + 2 }]
        : [],
    );
    repeated += reports.length;
    assert.deepEqual(
      parsed.diagnostics.filter(({ code }) => code === 'spec-duplicate-id'),
      reports,
      text,
    );
    assert.deepEqual(
      parsed.retired,
      retired.filter((id, index) => retired.indexOf(id) === index),
      text,
    );
  }
  assert.ok(repeated > SAMPLES / 20, `repeated IDs generated: ${repeated}`);
});

// ---------------------------------------------------------------------------------------------
// Growth: work is counted in executed blocks, so the ratios are deterministic.

// Twice the input may cost at most this much more work. Linear work gives about 2, work that
// grows with the square of the input about 4.
const MAX_RATIO = 2.3;
// A multiple of the generated patterns' periods, so that both sizes end the same way.
const LINES = 1200;

async function assertLinear(modules, build, read, [small, large] = [LINES, LINES * 2]) {
  const inputs = [build(small), build(large)];
  const work = [];
  for (const input of inputs) work.push(await executedBlocks(modules, () => read(input)));
  const ratio = work[1] / work[0];
  assert.ok(
    ratio <= MAX_RATIO,
    `work grew ${ratio.toFixed(2)}-fold (${work[0]} to ${work[1]} executed blocks)`,
  );
}

const repeatLines = (count, line) => Array.from({ length: count }, (_, index) => line(index));

const unclosed = (n) => repeatLines(n, () => '```x').join('\n');
const manyLengths = (n) =>
  repeatLines(n, (index) => `${(index % 2 ? '~' : '`').repeat(3 + (index % 37))}x`).join('\n');
const closedFences = (n) => repeatLines(n, (index) => (index % 3 === 1 ? 'a' : '```')).join('\n');
const longerThanClosers = (n) =>
  [...repeatLines(n / 2, () => `${'`'.repeat(12)}x`), ...repeatLines(n / 2, () => '```')].join(
    '\n',
  );
const mixed = (n) =>
  repeatLines(n, (index) => ['```x', '~~~~y', 'prose', '```', '```', ''][index % 6]).join('\n');

// Invariant: the plan reader's work on fenced blocks grows linearly with file size.
for (const [name, build] of [
  ['only unclosed openers', unclosed],
  ['unclosed openers of many lengths and both characters', manyLengths],
  ['many closed fences', closedFences],
  ['openers longer than every closer', longerThanClosers],
]) {
  test(`plan line inventory work grows linearly: ${name}`, async () => {
    await assertLinear(
      ['/src/scripts/plan-lint-core.mjs', '/src/scripts/system-state-forms-core.mjs'],
      build,
      inventoryLines,
    );
  });
}

// Invariant: the plan reader's work on the inline code spans of one line grows linearly with file
// size.
test('plan code span work grows linearly: many runs of one length', async () => {
  await assertLinear(
    ['/src/scripts/plan-lint-core.mjs'],
    (n) => `- ${'`a'.repeat(n)}`,
    classifyPlanText,
  );
});

test('plan code span work grows linearly: many run lengths between short runs', async () => {
  // `lengths` unmatched runs of distinct lengths, each followed by short runs. The second size
  // doubles the text: the short runs double, the distinct lengths (whose characters grow with
  // their square) rise by the square root of two.
  const build = ([lengths, shortRuns]) =>
    `- ${repeatLines(
      lengths,
      (index) => `${'`'.repeat(index + 2)}a${'`a'.repeat(shortRuns / lengths)}`,
    ).join('')}`;
  await assertLinear(['/src/scripts/plan-lint-core.mjs'], build, classifyPlanText, [
    [200, 4000],
    [283, 7924],
  ]);
});

// Invariant: the spec reader's work on fenced blocks grows linearly with file size. Openers
// repeat their subjects, so the input holds a bounded number of distinct diagnostics.
for (const [name, build] of [
  ['only unclosed openers', unclosed],
  ['unclosed openers of many lengths and both characters', manyLengths],
  ['many closed fences', closedFences],
  ['openers longer than every closer', longerThanClosers],
  ['unclosed openers between closed fences', mixed],
]) {
  test(`spec fence work grows linearly: ${name}`, async () => {
    await assertLinear(
      ['/src/scripts/capability-specs-core.mjs', '/src/scripts/system-state-forms-core.mjs'],
      build,
      parseSpec,
    );
  });
}

// Invariant: placeholder and requirement checks look at each earlier entry a bounded number of
// times.
test('plan placeholder work grows linearly: many code spans and placeholders', async () => {
  await assertLinear(
    ['/src/scripts/plan-lint-core.mjs'],
    (n) => `- ${'`a` [Title] '.repeat(n)}`,
    classifyPlanText,
  );
});

for (const [name, build] of [
  ['distinct unclosed openers', (n) => repeatLines(n, (index) => `\`\`\`x${index}`).join('\n')],
  ['one requirement ID many times', (n) => repeatLines(n, () => '## API-001: Name').join('\n')],
]) {
  test(`spec diagnostic work grows linearly: ${name}`, async () => {
    await assertLinear(['/src/scripts/capability-specs-core.mjs'], build, parseSpec);
  });
}

// Block counts do not see the work inside one regular expression. These single lines of the
// largest accepted file size therefore run in a child process whose generous limit ends a run
// that does not grow linearly; a linear run stays far below it on a loaded machine too.
const LIMIT_MS = 30_000;
const SIZE = 512 * 1024 - 200;

for (const [name, source] of [
  ['plan fence opener', "plan.inventoryLines('~'.repeat(SIZE) + '\\u2028x')"],
  ['plan title', "plan.classifyPlanText('# ' + ' '.repeat(SIZE) + '\\u2028x')"],
  ['plan heading', "plan.classifyPlanText('## ' + ' '.repeat(SIZE) + '\\u2028x')"],
  ['heading title', "forms.headingOf('# a' + ' '.repeat(SIZE) + 'x')"],
  ['delta field', "section('Base: a' + ' '.repeat(SIZE) + 'x')"],
  ['delta fence opener', "section('~'.repeat(SIZE) + '`')"],
  ['delta fence info', "section('~~~' + 'a'.repeat(SIZE) + '`')"],
]) {
  test(`one long line stays within the limit: ${name}`, () => {
    const scripts = new URL('../src/scripts/', import.meta.url).href;
    const program = `
      const plan = await import('${scripts}plan-lint-core.mjs');
      const forms = await import('${scripts}system-state-forms-core.mjs');
      const deltas = await import('${scripts}requirement-deltas-parse-core.mjs');
      const SIZE = ${SIZE};
      const section = (line) =>
        deltas.parseDeltaSections([{ line: 1, body: ['### remove API-001', line] }]);
      ${source};
      console.log('done');`;
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', program], {
      encoding: 'utf8',
      timeout: LIMIT_MS,
      killSignal: 'SIGKILL',
    });
    assert.equal(result.stdout.trim(), 'done', result.stderr || `signal ${result.signal}`);
  });
}
