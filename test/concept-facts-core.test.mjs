import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import nodeFs, {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

import {
  CONCEPT_FACTS_OPERATIONS,
  CONCEPT_DATA_PREAMBLE,
  MAX_CONCEPT_BYTES,
  MAX_STDIN_BYTES,
  PACKAGE_PROBLEM_CODES,
  conceptFacts,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
  packageProblems,
  parseHandoff,
} from '../src/scripts/concept-facts-core.mjs';
import { main } from '../src/scripts/concept-facts.mjs';
import { readConceptPackageHeader } from '../src/scripts/plan-lint-core.mjs';

const CLI = fileURLToPath(new URL('../src/scripts/concept-facts.mjs', import.meta.url));

// ---------------------------------------------------------------------------------------------
// Fixtures: the roadmap shapes of the concepts under docs/concept/, copied here so that an
// ordinary concept edit cannot break this suite. No test reads the live concepts.

const CONCEPT = '2026-12-16-coordinated';
const CONCEPT_PATH = `docs/concept/${CONCEPT}.md`;
const DIR = 'docs/concept';

const handoffFor = (number, concept = CONCEPT) =>
  `effective-flow plan "Work package ${number} of concept docs/concept/${concept}.md: do it"`;

// One roadmap item in the form of the roadmap section contract: a numbered item whose own list
// holds the dependency line and the handoff.
function item(number, dependencies, { handoff = handoffFor(number), extra = [] } = {}) {
  const lines = [`${number}. **Package ${number}.**`, `   - Goal: do ${number}.`];
  if (dependencies !== null) lines.push(`   - ${dependencies}`);
  lines.push(...extra);
  if (handoff !== null) lines.push(`   - Handoff: \`${handoff}\``);
  return lines.join('\n');
}

function concept(items, { heading = '## Roadmap and work packages', status = 'Elaborated' } = {}) {
  return `# Coordinated\n\n**Concept status:** ${status}\n\n${heading}\n\nIntro line.\n\n${items.join('\n')}\n`;
}

// The dependency lines of the coordination concept's roadmap, with the arrays they state.
const COORDINATION = [
  ['Dependencies: none.', []],
  ['Dependencies: none.', []],
  ['Dependencies: 0, 1.', [0, 1]],
  ['Dependencies: 2.', [2]],
  ['Dependencies: 1, 3.', [1, 3]],
  ['Dependencies: 0, 2, 3, 4.', [0, 2, 3, 4]],
  ['Dependencies: 0, 5.', [0, 5]],
  ['Dependencies: 2.', [2]],
  ['Dependencies: 0, 5.', [0, 5]],
  ['Dependencies: 0, 1, 2, 3, 4, 5, 6.', [0, 1, 2, 3, 4, 5, 6]],
];

const view = (text) =>
  conceptFacts(text).packages.map(({ number, dependencies, dependencyText }) => ({
    number,
    dependencies,
    dependencyText,
  }));

// The facts of the single package 1 of a roadmap whose only varying part is the dependency list.
const single = (line, extra = []) => view(concept([item(1, line, { extra })])).at(0);

const problemsOf = (text, options = { concept: CONCEPT, conceptDir: DIR }) =>
  packageProblems(conceptFacts(text).packages, options);

// ---------------------------------------------------------------------------------------------
// conceptFacts: dependencies

// Invariant (concept-contract.md roadmap section): the dependencies of a package are read exactly
// as its own line states them; nothing is inferred.
test('a fixture copy of the coordination roadmap yields exactly the arrays its lines state', () => {
  const text = concept(COORDINATION.map(([line], number) => item(number, line)));
  const facts = conceptFacts(text);
  assert.equal(facts.title, 'Coordinated');
  assert.equal(facts.status, 'elaborated');
  assert.deepEqual(
    facts.packages.map(({ number, dependencies }) => [number, dependencies]),
    COORDINATION.map(([, dependencies], number) => [number, dependencies]),
  );
  assert.deepEqual(
    facts.packages.map((entry) => entry.dependencyText),
    COORDINATION.map(([line]) => line.replace('Dependencies: ', '')),
  );
  assert.deepEqual(
    facts.packages.map((entry) => entry.handoff),
    COORDINATION.map((_, number) => handoffFor(number)),
  );
  // `[]` for none and the dependency on package 0 stay distinguishable from "not known".
  assert.deepEqual(facts.packages[0].dependencies, []);
  assert.ok(facts.packages[2].dependencies.includes(0));
  assert.deepEqual(problemsOf(text), []);
});

test('exact dependency lines parse in German and English, plain and bold', () => {
  const exact = [
    ['Dependencies: none.', [], 'none.'],
    ['Dependencies: none', [], 'none'],
    ['Dependencies: None.', [], 'None.'],
    ['Dependencies: 1.', [1], '1.'],
    ['Dependencies: 0.', [0], '0.'],
    ['Dependencies: 10, 2, 0', [10, 2, 0], '10, 2, 0'],
    ['**Dependencies:** none.', [], 'none.'],
    ['**Dependencies:** 0, 1.', [0, 1], '0, 1.'],
    ['Abhängigkeiten: keine.', [], 'keine.'],
    ['Abhängigkeiten: Keine', [], 'Keine'],
    ['Abhängigkeiten: 2, 3.', [2, 3], '2, 3.'],
    ['**Abhängigkeiten:** keine.', [], 'keine.'],
    ['**Abhängigkeiten:** 4', [4], '4'],
  ];
  for (const [line, dependencies, dependencyText] of exact) {
    assert.deepEqual(single(line), { number: 1, dependencies, dependencyText }, line);
  }
  // A `*` or `+` bullet is a list item like `-`.
  for (const marker of ['*', '+']) {
    const text = concept([
      `1. Package\n   ${marker} Dependencies: 3.\n   ${marker} Handoff: \`${handoffFor(1)}\``,
    ]);
    assert.deepEqual(view(text), [{ number: 1, dependencies: [3], dependencyText: '3.' }]);
  }
  // The German roadmap heading and the German handoff label read alike.
  const german = concept(
    [`1. Paket\n   - Abhängigkeiten: 0.\n   - Übergabe: \`${handoffFor(1)}\``],
    { heading: '## Roadmap und Arbeitspakete', status: 'Ausgearbeitet' },
  ).replace('**Concept status:** Ausgearbeitet', '**Konzeptstatus:** Ausgearbeitet');
  const facts = conceptFacts(german);
  assert.equal(facts.status, 'elaborated');
  assert.deepEqual(
    facts.packages.map(({ dependencies, handoff }) => [dependencies, handoff]),
    [[[0], handoffFor(1)]],
  );
});

// Invariant: a line that is not exact reads as "not known" (`null`) and keeps its raw value, never
// a guess: "2 for the header field" must not become `[2]`.
test('an inexact dependency line gives null with the raw value of the first line', () => {
  const inexact = [
    ['Dependencies: 2 for the header field', '2 for the header field'],
    ['Dependencies: 1-3.', '1-3.'],
    ['Dependencies: 1–3.', '1–3.'],
    ['Dependencies: 1,2.', '1,2.'],
    ['Dependencies: 1, 2 and 3.', '1, 2 and 3.'],
    ['Dependencies: 1, 2,', '1, 2,'],
    ['Dependencies: none; runs in parallel with 1.', 'none; runs in parallel with 1.'],
    ['Dependencies: none on issue #1090.', 'none on issue #1090.'],
    ['Dependencies: nothing.', 'nothing.'],
    ['Dependencies: work package 1.', 'work package 1.'],
    ['Dependencies: 1 (go).', '1 (go).'],
    ['Dependencies: 01.', '01.'],
    ['Dependencies: 1.5.', '1.5.'],
    ['Dependencies: -1.', '-1.'],
    ['Dependencies: 1..', '1..'],
    ['Dependencies: ', ''],
    ['**Dependencies:** Work packages 1–3.', 'Work packages 1–3.'],
    ['Abhängigkeiten: Arbeitspaket 1.', 'Arbeitspaket 1.'],
  ];
  for (const [line, dependencyText] of inexact) {
    assert.deepEqual(single(line), { number: 1, dependencies: null, dependencyText }, line);
  }
  // A colon without a following space is no exact line either; the text is still the raw value.
  assert.deepEqual(single('Dependencies:none.'), {
    number: 1,
    dependencies: null,
    dependencyText: 'none.',
  });
});

test('the older label Depends on reads as a missing line, not as a dependency', () => {
  assert.deepEqual(single('Depends on: 1.'), {
    number: 1,
    dependencies: null,
    dependencyText: null,
  });
  assert.deepEqual(single('**Depends on:** nothing.'), {
    number: 1,
    dependencies: null,
    dependencyText: null,
  });
});

test('a number beyond the safe integers is not an exact dependency', () => {
  assert.deepEqual(single('Dependencies: 9007199254740991.'), {
    number: 1,
    dependencies: [9007199254740991],
    dependencyText: '9007199254740991.',
  });
  assert.deepEqual(single('Dependencies: 1, 9007199254740992.'), {
    number: 1,
    dependencies: null,
    dependencyText: '1, 9007199254740992.',
  });
});

// Invariant: one package names its dependencies once, on one line.
test('a repeated or wrapped dependency line gives null with the first line value', () => {
  assert.deepEqual(single('Dependencies: 0.', ['   - Dependencies: 1.']), {
    number: 1,
    dependencies: null,
    dependencyText: '0.',
  });
  // The second line may use the other label and language.
  assert.deepEqual(single('Dependencies: none.', ['   - **Abhängigkeiten:** 2.']), {
    number: 1,
    dependencies: null,
    dependencyText: 'none.',
  });
  // A wrapped line: an indented continuation, an unindented lazy continuation, a blank line
  // followed by an indented paragraph.
  for (const continuation of ['     2.', '2.', '\n     2.']) {
    const text = concept([
      `1. Package\n   - Dependencies: 1,\n${continuation}\n   - Handoff: \`${handoffFor(1)}\``,
    ]);
    assert.deepEqual(
      view(text),
      [{ number: 1, dependencies: null, dependencyText: '1,' }],
      JSON.stringify(continuation),
    );
  }
  // A continuation under an exact line also makes it inexact: the value may continue there.
  const exactThenWrapped = concept([
    `1. Package\n   - Dependencies: 1.\n     and a remark.\n   - Handoff: \`${handoffFor(1)}\``,
  ]);
  assert.deepEqual(view(exactThenWrapped), [
    { number: 1, dependencies: null, dependencyText: '1.' },
  ]);
});

// Invariant: the line must belong to the package's own list, so a nested item, a fenced line and a
// line after the list are not the package's dependency line.
test('a nested, fenced or trailing dependency line is not the package line', () => {
  const missing = { number: 1, dependencies: null, dependencyText: null };
  const cases = {
    nested: concept([
      `1. Package\n   - Scope: x\n     - Dependencies: 0.\n   - Handoff: \`${handoffFor(1)}\``,
    ]),
    fenced: concept([
      `1. Package\n   - Scope: x\n   \`\`\`\n   - Dependencies: 0.\n   \`\`\`\n   - Handoff: \`${handoffFor(1)}\``,
    ]),
    'fenced with tildes': concept([
      `1. Package\n   ~~~text\n   - Dependencies: 0.\n   ~~~\n   - Handoff: \`${handoffFor(1)}\``,
    ]),
    'after a blank line and a paragraph': concept([
      `1. Package\n   - Goal: x\n\nClosing remark.\n   - Dependencies: 0.`,
    ]),
    'unindented after the list': concept([`1. Package\n   - Goal: x\n- Dependencies: 0.`]),
  };
  for (const [name, text] of Object.entries(cases)) {
    assert.deepEqual(view(text), [missing], name);
  }
  const afterHeading = `${concept([`1. Package\n   - Goal: x`])}\n## Next\n\n   - Dependencies: 0.\n`;
  assert.deepEqual(view(afterHeading), [missing]);
  // A fenced handoff is no handoff either.
  const fencedHandoff = concept([
    `1. Package\n   - Dependencies: none.\n   \`\`\`\n   - Handoff: \`${handoffFor(1)}\`\n   \`\`\``,
  ]);
  assert.equal(conceptFacts(fencedHandoff).packages[0].handoff, null);
  assert.deepEqual(problemsOf(fencedHandoff), [{ code: 'handoff-missing', number: 1 }]);
});

test('each package takes only the dependency line of its own list', () => {
  const text = concept([
    item(1, null),
    item(2, 'Dependencies: 1.'),
    item(3, 'Dependencies: none.'),
  ]);
  assert.deepEqual(view(text), [
    { number: 1, dependencies: null, dependencyText: null },
    { number: 2, dependencies: [1], dependencyText: '1.' },
    { number: 3, dependencies: [], dependencyText: 'none.' },
  ]);
});

// Invariant: a concept without numbered list items still parses, with zero packages; the check
// reports it.
test('numbered headings are no work packages', () => {
  const text = `# Headed\n\n**Concept status:** Draft\n\n## Roadmap and work packages\n\n### 1. First\n\n- Dependencies: none.\n- Handoff: \`${handoffFor(1)}\`\n\n### 2. Second\n\n- Dependencies: 1.\n`;
  const facts = conceptFacts(text);
  assert.equal(facts.title, 'Headed');
  assert.equal(facts.status, 'draft');
  assert.deepEqual(facts.packages, []);
  assert.deepEqual(packageProblems(facts.packages, { concept: CONCEPT, conceptDir: DIR }), [
    { code: 'no-packages', number: null },
  ]);
});

test('title, status and handoff keep their meaning beside the new fields', () => {
  const facts = conceptFacts(concept([item(2, 'Dependencies: 1.')], { status: 'Draft' }));
  assert.equal(facts.title, 'Coordinated');
  assert.equal(facts.status, 'draft');
  assert.equal(facts.packages[0].number, 2);
  assert.equal(facts.packages[0].handoff, handoffFor(2));
  assert.equal(conceptFacts('no heading\n').status, 'unclear');
});

// ---------------------------------------------------------------------------------------------
// packageProblems

const ok = (number, dependencies) => item(number, `Dependencies: ${dependencies}`);

// Invariant: every problem the review must fix has its own code, and a correct concept has none.
test('packageProblems reports each code in its own case', () => {
  const cases = [
    ['no-packages', concept([]), [{ code: 'no-packages', number: null }]],
    [
      'package-repeated',
      concept([ok(1, 'none.'), ok(1, 'none.'), ok(1, 'none.')]),
      [{ code: 'package-repeated', number: 1 }],
    ],
    [
      'dependencies-missing',
      concept([item(1, null)]),
      [{ code: 'dependencies-missing', number: 1 }],
    ],
    [
      'dependencies-repeated',
      concept([item(1, 'Dependencies: none.', { extra: ['   - Dependencies: none.'] })]),
      [{ code: 'dependencies-repeated', number: 1 }],
    ],
    [
      'dependencies-inexact',
      concept([ok(0, 'none.'), ok(1, '0 for the header field')]),
      [{ code: 'dependencies-inexact', number: 1 }],
    ],
    [
      'dependency-repeated',
      concept([ok(0, 'none.'), ok(1, '0, 0.')]),
      [{ code: 'dependency-repeated', number: 1, dependency: 0 }],
    ],
    [
      'dependency-unknown',
      concept([ok(1, 'none.'), ok(2, '1, 7.')]),
      [{ code: 'dependency-unknown', number: 2, dependency: 7 }],
    ],
    [
      'dependency-self',
      concept([ok(1, '1.')]),
      [{ code: 'dependency-self', number: 1, dependency: 1 }],
    ],
    [
      'handoff-missing',
      concept([item(1, 'Dependencies: none.', { handoff: null })]),
      [{ code: 'handoff-missing', number: 1 }],
    ],
    [
      'handoff-unresolved (another package)',
      concept([item(1, 'Dependencies: none.', { handoff: handoffFor(2) })]),
      [{ code: 'handoff-unresolved', number: 1 }],
    ],
    [
      'handoff-unresolved (another concept)',
      concept([item(1, 'Dependencies: none.', { handoff: handoffFor(1, '2026-01-01-other') })]),
      [{ code: 'handoff-unresolved', number: 1 }],
    ],
    [
      'handoff-unresolved (no handoff form)',
      concept([
        item(1, 'Dependencies: none.', {
          handoff: `effective-flow plan "Plan work package 1 of docs/concept/${CONCEPT}.md"`,
        }),
      ]),
      [{ code: 'handoff-unresolved', number: 1 }],
    ],
    [
      'handoff-unresolved (another directory)',
      concept([
        item(1, 'Dependencies: none.', {
          handoff: `effective-flow plan "Work package 1 of docs/other/${CONCEPT}.md"`,
        }),
      ]),
      [{ code: 'handoff-unresolved', number: 1 }],
    ],
  ];
  for (const [name, text, expected] of cases) {
    assert.deepEqual(problemsOf(text), expected, name);
  }
  // Every code the module exports is exercised by a case above or below.
  const covered = new Set([...cases.map(([name]) => name.split(' ')[0]), 'dependency-cycle']);
  assert.deepEqual([...covered].sort(), [...PACKAGE_PROBLEM_CODES].sort());
});

test('packageProblems reports nothing for a correct concept in either language', () => {
  const english = concept([
    ok(0, 'none.'),
    `1. Package\n   - **Dependencies:** 0.\n   - **Handoff:** \`${handoffFor(1)}\``,
    ok(2, '0, 1'),
  ]);
  assert.deepEqual(problemsOf(english), []);
  const germanHandoff = (number) =>
    `/effective-flow plan "Arbeitspaket ${number} von docs/concept/${CONCEPT}.md: tun"`;
  const german = concept(
    [
      `0. Paket\n   - Abhängigkeiten: keine.\n   - Übergabe: \`${germanHandoff(0)}\``,
      `1. Paket\n   - **Abhängigkeiten:** 0.\n   - **Übergabe:** \`${germanHandoff(1)}\``,
    ],
    { heading: '## Roadmap und Arbeitspakete' },
  );
  assert.deepEqual(problemsOf(german), []);
});

test('packageProblems finds cycles of two and more packages, not packages that lead into one', () => {
  const two = concept([ok(1, '2.'), ok(2, '1.')]);
  assert.deepEqual(problemsOf(two), [
    { code: 'dependency-cycle', number: 1 },
    { code: 'dependency-cycle', number: 2 },
  ]);
  const three = concept([ok(1, '3.'), ok(2, '1.'), ok(3, '2.')]);
  assert.deepEqual(
    problemsOf(three).map(({ code, number }) => [code, number]),
    [
      ['dependency-cycle', 1],
      ['dependency-cycle', 2],
      ['dependency-cycle', 3],
    ],
  );
  // 0 is a prerequisite of the cycle and 3 depends on it: neither lies on the cycle.
  const into = concept([ok(0, 'none.'), ok(1, '0, 2.'), ok(2, '1.'), ok(3, '1.'), ok(4, '3.')]);
  assert.deepEqual(problemsOf(into), [
    { code: 'dependency-cycle', number: 1 },
    { code: 'dependency-cycle', number: 2 },
  ]);
  // A diamond is no cycle.
  const diamond = concept([ok(0, 'none.'), ok(1, '0.'), ok(2, '0.'), ok(3, '1, 2.')]);
  assert.deepEqual(problemsOf(diamond), []);
  // Inexact and unknown dependencies take no part in the cycle search.
  const unknown = concept([ok(1, '9.'), ok(2, '1 for the header.')]);
  assert.deepEqual(
    problemsOf(unknown).map(({ code }) => code),
    ['dependency-unknown', 'dependencies-inexact'],
  );
});

// ---------------------------------------------------------------------------------------------
// parseHandoff

// Invariant (plan.md Phase 1, plan-concept-package.md): a requirement is a handoff only when it
// starts with `Work package <N>` / `Arbeitspaket <N>` and names a dated concept file directly in
// the concept directory.
test('parseHandoff recognizes each handoff form used in the concepts', () => {
  const file = `docs/concept/${CONCEPT}.md`;
  const handoff = { outcome: 'handoff', concept: CONCEPT };
  const forms = [
    [`effective-flow plan "Work package 1 of concept ${file}: do it"`, 1],
    [`/effective-flow plan "Work package 0 of concept ${file}: do it"`, 0],
    [`$effective-flow plan "Work package 2 of ${file}: do it"`, 2],
    [`effective-flow plan "Work package 3 (Codex exec spike) of ${file}: verify"`, 3],
    [`effective-flow plan "Work package 4 'Allowlist spike' from ${file}: measure"`, 4],
    [`effective-flow plan "Work package 5 — define the profile from ${file}, including opt-in"`, 5],
    [`Work package 6 of ${file}: the unquoted argument plan receives`, 6],
    [`"Work package 7 of ${file}: quoted argument"`, 7],
    [`'Work package 8 of ${file}: quoted argument'`, 8],
    [`effective-flow  plan  "Work package 9 of ${file}"`, 9],
    [`Work package 10 of ./${file}`, 10],
    [`  Work package 11 of ${file}\n`, 11],
    // It also names a plan file: the concept file is the one in the concept directory.
    [
      `effective-flow plan "Work package 1 of ${file}: see docs/plan/2026-10-01-earlier-plan.md and fix it"`,
      1,
    ],
    // The same concept named twice is one concept.
    [`Work package 2 of ${file}; read ${file} first`, 2],
    // A bare dated file name.
    [`Work package 3 of ${CONCEPT}.md: bare`, 3],
    // The package number is never a different digit string.
    [`Work package 12 of ${file}`, 12],
    // German, and any letter case.
    [`effective-flow plan "Arbeitspaket 3 von ${file}: tun"`, 3],
    [`WORK PACKAGE 4 of ${file}`, 4],
    [`work package 5 of ${file}`, 5],
    [`ARBEITSPAKET 6 von ${file}`, 6],
    [`Arbeitspaket 7 der Datei ${file}.`, 7],
  ];
  for (const [text, number] of forms) {
    assert.deepEqual(parseHandoff(text, DIR), { ...handoff, number }, text);
  }
  // A concept directory with a trailing slash or a leading ./ names the same directory.
  for (const dir of ['docs/concept/', './docs/concept', 'docs//concept']) {
    assert.equal(parseHandoff(`Work package 1 of ${file}`, dir).outcome, 'handoff', dir);
  }
  assert.deepEqual(
    parseHandoff('Work package 1 of notes/concepts/2026-12-16-other.md', 'notes/concepts'),
    { outcome: 'handoff', concept: '2026-12-16-other', number: 1 },
  );
});

test('parseHandoff answers not-a-handoff and ambiguous for everything else', () => {
  const file = `docs/concept/${CONCEPT}.md`;
  const notHandoff = [
    `Plan work package 2 of ${file}`,
    `Please plan work package 2 of ${file}`,
    `effective-flow plan "Plan work package 2 of ${file}"`,
    `Work package of ${file}`,
    `Work package two of ${file}`,
    `Work package 2x of ${file}`,
    `Work package 1.5 of ${file}`,
    `Work package 01 of ${file}`,
    `Work package -1 of ${file}`,
    `Work package 9007199254740993 of ${file}`,
    'Work package 2',
    'Work package 2 of the concept',
    'Work package 2 of docs/concept/notes.md',
    // A concept in another directory, in a subdirectory or outside the checkout.
    `Work package 2 of docs/other/${CONCEPT}.md`,
    `Work package 2 of docs/concept/sub/${CONCEPT}.md`,
    `Work package 2 of ../docs/concept/${CONCEPT}.md`,
    `Work package 2 of /abs/docs/concept/${CONCEPT}.md`,
    `Work package 2 of elsewhere-${CONCEPT}.md`,
    `Work package 2 of ${CONCEPT}.mdx`,
    `Work package 2 of ${CONCEPT}.md.bak`,
    // A plan file only.
    'Work package 2 of docs/plan/2026-10-01-earlier-plan.md',
    '',
    '   ',
  ];
  for (const text of notHandoff) {
    assert.deepEqual(parseHandoff(text, DIR), { outcome: 'not-a-handoff' }, JSON.stringify(text));
  }
  assert.deepEqual(
    parseHandoff(`Work package 1 of ${file} and docs/concept/2026-01-01-another.md`, DIR),
    { outcome: 'ambiguous' },
  );
  assert.deepEqual(
    parseHandoff(`Work package 1 of docs/concept/2026-01-01-a.md, ${CONCEPT}.md`, DIR),
    { outcome: 'ambiguous' },
  );
  // The concept directory is part of the form.
  assert.equal(
    parseHandoff(`Work package 1 of ${file}`, 'notes/concepts').outcome,
    'not-a-handoff',
  );
});

// ---------------------------------------------------------------------------------------------
// Operations on a filesystem fixture

const tempDirs = [];
after(() => {
  for (const directory of tempDirs) rmSync(directory, { recursive: true, force: true });
});

function tempRoot() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'concept-facts-test-')));
  tempDirs.push(root);
  return root;
}

function write(root, relative, text) {
  const target = join(root, relative);
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, text);
}

const GOOD = concept(COORDINATION.map(([line], number) => item(number, line)));

function fixture(files = { [CONCEPT_PATH]: GOOD }) {
  const root = tempRoot();
  for (const [relative, text] of Object.entries(files)) write(root, relative, text);
  return root;
}

const run = (operation, input, deps) => executeOperation(operation, input, deps);

// The read-failing doubles: tests may run as root, so permissions cannot make a file unreadable.
const failing = (method, code = 'EACCES') => ({
  ...nodeFs,
  [method]: (target, ...rest) => {
    if (String(target).endsWith(`${CONCEPT}.md`) || typeof target === 'number') {
      throw Object.assign(new Error(`${code} injected`), { code });
    }
    return nodeFs[method](target, ...rest);
  },
});

const packagesInput = (cwd, extra = {}) => ({
  cwd,
  conceptDir: DIR,
  concept: `${CONCEPT}.md`,
  ...extra,
});
const resolveInput = (cwd, extra = {}) => ({
  cwd,
  conceptDir: DIR,
  text: handoffFor(2),
  ...extra,
});

const errorOf = (envelope) => {
  assert.equal(envelope.ok, false, JSON.stringify(envelope));
  return envelope.error.code;
};

test('packages returns title, status, packages and problems of a concept as quoted data', () => {
  const root = fixture();
  for (const concept of [`${CONCEPT}.md`, CONCEPT_PATH]) {
    const envelope = run('packages', packagesInput(root, { concept }));
    assert.equal(envelope.ok, true, JSON.stringify(envelope));
    assert.equal(envelope.operation, 'packages');
    const { data } = envelope;
    assert.deepEqual(data.preamble, [...CONCEPT_DATA_PREAMBLE]);
    assert.equal(data.concept, CONCEPT);
    assert.equal(data.path, CONCEPT_PATH);
    assert.equal(data.title, 'Coordinated');
    assert.equal(data.status, 'elaborated');
    assert.deepEqual(data.problems, []);
    assert.equal(data.packages.length, COORDINATION.length);
    assert.deepEqual(data.packages[2].dependencies, [0, 1]);
    assert.equal(data.packages[2].dependencyText, '0, 1.');
  }
  const broken = fixture({
    [CONCEPT_PATH]: concept([ok(1, '2.'), ok(2, '1.'), item(3, null)]),
  });
  const { data } = run('packages', packagesInput(broken));
  assert.deepEqual(
    data.problems.map(({ code, number }) => [code, number]),
    [
      ['dependency-cycle', 1],
      ['dependency-cycle', 2],
      ['dependencies-missing', 3],
    ],
  );
});

test('resolve returns the header line, which the plan lint reads back', () => {
  const root = fixture();
  for (const number of [0, 2, 9]) {
    const envelope = run('resolve', resolveInput(root, { text: handoffFor(number) }));
    assert.equal(envelope.ok, true, JSON.stringify(envelope));
    assert.deepEqual(envelope.data, {
      outcome: 'resolved',
      concept: CONCEPT,
      number,
      header: `**Concept package:** ${CONCEPT}#${number}`,
    });
    // The header the helper returns is lint-clean in a plan header block.
    const plan = `# Plan\n\n**Plan status:** Not implemented\n**Source:** effective-flow plan\n${envelope.data.header}\n\n## Requirement\n`;
    assert.deepEqual(readConceptPackageHeader(plan), {
      conceptPackage: { concept: CONCEPT, number },
      error: null,
    });
  }
  // The same form `plan` receives as its argument and the stored `/effective-flow plan` line.
  for (const text of [
    `/effective-flow plan "Work package 3 of concept ${CONCEPT_PATH}: x"`,
    `$effective-flow plan "Arbeitspaket 3 von ${CONCEPT_PATH}: x"`,
    `Work package 3 of ${CONCEPT}.md`,
  ]) {
    assert.equal(run('resolve', resolveInput(root, { text })).data.header.endsWith('#3'), true);
  }
  // Draft concepts resolve as well: a handoff exists once the roadmap is written.
  const draft = fixture({
    [CONCEPT_PATH]: concept([item(1, 'Dependencies: none.')], { status: 'Draft' }),
  });
  assert.equal(
    run('resolve', resolveInput(draft, { text: handoffFor(1) })).data.outcome,
    'resolved',
  );
});

test('resolve answers every non-resolving outcome as data', () => {
  const root = fixture();
  const outcome = (text, cwd = root) => run('resolve', resolveInput(cwd, { text })).data?.outcome;
  // not-a-handoff: the form, a plan-only text and a concept in another directory.
  assert.equal(outcome(`Plan work package 2 of ${CONCEPT_PATH}`), 'not-a-handoff');
  assert.equal(outcome('Work package 2 of docs/plan/2026-10-01-a.md'), 'not-a-handoff');
  assert.equal(outcome(`Work package 2 of docs/other/${CONCEPT}.md`), 'not-a-handoff');
  assert.equal(outcome(`Fix the typo in ${CONCEPT_PATH}`), 'not-a-handoff');
  // ambiguous: two concepts named, or a package number the concept uses twice.
  assert.equal(
    outcome(`Work package 1 of ${CONCEPT_PATH} and docs/concept/2026-01-01-b.md`),
    'ambiguous',
  );
  const twice = fixture({
    [CONCEPT_PATH]: concept([ok(1, 'none.'), ok(2, '1.'), ok(1, 'none.')]),
  });
  assert.equal(outcome(handoffFor(1), twice), 'ambiguous');
  assert.equal(outcome(handoffFor(2), twice), 'resolved');
  // package-not-found: the concept has no such package, or no numbered packages at all.
  assert.equal(outcome(handoffFor(42)), 'package-not-found');
  const headings = fixture({
    [CONCEPT_PATH]: `# C\n\n## Roadmap and work packages\n\n### 1. First\n\n- Dependencies: none.\n`,
  });
  assert.equal(outcome(handoffFor(1), headings), 'package-not-found');
  // concept-not-found: another checkout has no such file; so does a missing concept directory.
  assert.equal(outcome(handoffFor(1, '2026-01-01-absent')), 'concept-not-found');
  assert.equal(outcome(handoffFor(1), tempRoot()), 'concept-not-found');
  // Only a regular file is a concept.
  assert.equal(
    run('resolve', resolveInput(root, { conceptDir: 'docs/concept/', text: handoffFor(1) })).data
      .outcome,
    'resolved',
  );
});

// ---------------------------------------------------------------------------------------------
// The case table of the operations: every cell, for both operations

// Invariant (plan step 6): the operations classify refusals themselves, because the moved readers
// answer null for several of them alike.
test('unknown or missing key and an unusable cwd are INVALID_INPUT in both operations', () => {
  const root = fixture();
  const linked = join(tempRoot(), 'link');
  symlinkSync(root, linked);
  const operations = [
    ['packages', packagesInput],
    ['resolve', resolveInput],
  ];
  for (const [operation, make] of operations) {
    const base = make(root);
    const invalid = [
      { ...base, extra: 1 },
      { ...base, concept: undefined, text: undefined, cwd: undefined },
      Object.fromEntries(Object.entries(base).filter(([key]) => key !== 'conceptDir')),
      make(root, { cwd: 'relative/root' }),
      make(root, { cwd: join(root, 'missing') }),
      make(root, { cwd: linked }),
      make(root, { cwd: `${root}/docs/..` }),
      make(root, { cwd: `${root}/` }),
      make(root, { cwd: join(root, CONCEPT_PATH) }),
      make(root, { conceptDir: '' }),
      make(root, { conceptDir: 7 }),
      make(root, { cwd: `${root}\0` }),
    ];
    for (const input of invalid) {
      assert.equal(
        errorOf(run(operation, input)),
        'INVALID_INPUT',
        `${operation} ${JSON.stringify(input)}`,
      );
    }
    for (const input of [null, [], 'text', 7]) {
      assert.equal(errorOf(run(operation, input)), 'INVALID_INPUT', `${operation} ${input}`);
    }
  }
  // `concept` must name a Markdown file.
  assert.equal(
    errorOf(run('packages', packagesInput(root, { concept: 'notes.txt' }))),
    'INVALID_INPUT',
  );
  assert.equal(errorOf(run('packages', packagesInput(root, { concept: '' }))), 'INVALID_INPUT');
  assert.equal(errorOf(run('nope', {})), 'INVALID_INPUT');
});

test('a conceptDir that is absolute, uses .. or resolves outside cwd is UNSAFE_PATH in both operations', () => {
  const outside = tempRoot();
  write(outside, `concepts/${CONCEPT}.md`, GOOD);
  const root = fixture();
  symlinkSync(join(outside, 'concepts'), join(root, 'docs/out'));
  symlinkSync(
    join(outside, 'concepts', `${CONCEPT}.md`),
    join(root, 'docs/concept/linked-file.md'),
  );
  for (const conceptDir of [
    outside,
    '/etc',
    '../elsewhere',
    'docs/../../x',
    'docs/concept/../../..',
    'docs/out',
    'docs\\..\\x',
  ]) {
    const concepts = [`${CONCEPT}.md`];
    for (const concept of concepts) {
      assert.equal(
        errorOf(run('packages', packagesInput(root, { conceptDir, concept }))),
        'UNSAFE_PATH',
        conceptDir,
      );
    }
    assert.equal(
      errorOf(run('resolve', resolveInput(root, { conceptDir, text: handoffFor(1) }))),
      'UNSAFE_PATH',
      conceptDir,
    );
  }
});

test('a concept path outside conceptDir is UNSAFE_PATH in packages and no concept file in resolve', () => {
  const root = fixture({
    [CONCEPT_PATH]: GOOD,
    [`docs/other/${CONCEPT}.md`]: GOOD,
    [`${CONCEPT}.md`]: GOOD,
  });
  for (const concept of [
    `docs/other/${CONCEPT}.md`,
    `../${CONCEPT}.md`,
    `docs/concept/../other/${CONCEPT}.md`,
    `docs/concept/sub/${CONCEPT}.md`,
    `${root}/${CONCEPT_PATH}`,
    `docs\\other\\${CONCEPT}.md`,
  ]) {
    assert.equal(
      errorOf(run('packages', packagesInput(root, { concept }))),
      'UNSAFE_PATH',
      concept,
    );
  }
  // resolve: the text names no concept file of this directory, so it is not a handoff.
  for (const text of [
    `Work package 1 of docs/other/${CONCEPT}.md`,
    `Work package 1 of ../${CONCEPT}.md`,
    `Work package 1 of ${root}/${CONCEPT_PATH}`,
  ]) {
    const envelope = run('resolve', resolveInput(root, { text }));
    assert.deepEqual(envelope, {
      ok: true,
      operation: 'resolve',
      data: { outcome: 'not-a-handoff' },
    });
  }
});

test('a symbolic link or a directory as the concept file is UNSAFE_PATH in both operations', () => {
  const outside = tempRoot();
  write(outside, `${CONCEPT}.md`, GOOD);
  const root = tempRoot();
  mkdirSync(join(root, DIR), { recursive: true });
  symlinkSync(join(outside, `${CONCEPT}.md`), join(root, DIR, `${CONCEPT}.md`));
  write(root, 'docs/real/2026-01-01-real.md', GOOD);
  symlinkSync(join(root, 'docs/real/2026-01-01-real.md'), join(root, DIR, '2026-01-01-link.md'));
  mkdirSync(join(root, DIR, '2026-01-01-dir.md'));
  const names = [CONCEPT, '2026-01-01-link', '2026-01-01-dir'];
  for (const name of names) {
    assert.equal(
      errorOf(run('packages', packagesInput(root, { concept: `${name}.md` }))),
      'UNSAFE_PATH',
      name,
    );
    assert.equal(
      errorOf(run('resolve', resolveInput(root, { text: handoffFor(1, name) }))),
      'UNSAFE_PATH',
      name,
    );
  }
  // A dangling link is a link as well, not an absent file.
  symlinkSync(join(root, 'nowhere.md'), join(root, DIR, '2026-01-01-dangling.md'));
  assert.equal(
    errorOf(run('packages', packagesInput(root, { concept: '2026-01-01-dangling.md' }))),
    'UNSAFE_PATH',
  );
});

test('an absent directory or file is NOT_FOUND in packages and concept-not-found in resolve', () => {
  const noDirectory = tempRoot();
  const emptyDirectory = fixture({ 'docs/concept/.keep': '' });
  for (const root of [noDirectory, emptyDirectory]) {
    assert.equal(errorOf(run('packages', packagesInput(root))), 'NOT_FOUND');
    assert.deepEqual(run('resolve', resolveInput(root)).data, { outcome: 'concept-not-found' });
  }
  // A conceptDir below an absent parent is absent as well.
  assert.equal(
    errorOf(run('packages', packagesInput(noDirectory, { conceptDir: 'a/b/c' }))),
    'NOT_FOUND',
  );
  assert.deepEqual(
    run(
      'resolve',
      resolveInput(noDirectory, {
        conceptDir: 'a/b/c',
        text: `Work package 1 of a/b/c/${CONCEPT}.md`,
      }),
    ).data,
    { outcome: 'concept-not-found' },
  );
  // The exit codes belong to the code.
  assert.equal(exitCodeFor(run('packages', packagesInput(noDirectory))), 1);
});

test('an oversized or unreadable concept is UNREADABLE in packages and concept-unreadable in resolve', () => {
  const oversized = fixture({
    [CONCEPT_PATH]: `${GOOD}${'x'.repeat(MAX_CONCEPT_BYTES)}\n`,
  });
  assert.equal(errorOf(run('packages', packagesInput(oversized))), 'UNREADABLE');
  assert.deepEqual(run('resolve', resolveInput(oversized, { text: handoffFor(1) })).data, {
    outcome: 'concept-unreadable',
  });
  // Exactly at the limit still reads.
  const atLimit = fixture({
    [CONCEPT_PATH]: `${GOOD}${'x'.repeat(MAX_CONCEPT_BYTES - Buffer.byteLength(GOOD) - 1)}\n`,
  });
  assert.equal(nodeFs.statSync(join(atLimit, CONCEPT_PATH)).size, MAX_CONCEPT_BYTES);
  assert.equal(run('packages', packagesInput(atLimit)).ok, true);
  // Permissions cannot be relied on (root), so the reads fail through an injected filesystem.
  const root = fixture();
  for (const method of ['lstatSync', 'openSync']) {
    const deps = { fs: failing(method) };
    assert.equal(errorOf(run('packages', packagesInput(root), deps)), 'UNREADABLE', method);
    assert.deepEqual(run('resolve', resolveInput(root, { text: handoffFor(1) }), deps).data, {
      outcome: 'concept-unreadable',
    });
  }
  // An unexpected error of the filesystem is neither a raw exception nor a path leak.
  const fs = {
    ...nodeFs,
    readFileSync: () => {
      throw Object.assign(new Error('EIO'), { code: 'EIO' });
    },
  };
  assert.equal(errorOf(run('packages', packagesInput(root), { fs })), 'UNREADABLE');
});

test('the operations are read-only', () => {
  const root = fixture();
  const writes = [];
  const fs = new Proxy(nodeFs, {
    get(target, property) {
      if (
        /^(write|append|mkdir|rm|rename|unlink|symlink|link|copy|chmod|truncate)/.test(
          String(property),
        )
      ) {
        return (...args) => writes.push([property, args[0]]);
      }
      return target[property];
    },
  });
  run('packages', packagesInput(root), { fs });
  run('resolve', resolveInput(root), { fs });
  assert.deepEqual(writes, []);
});

// ---------------------------------------------------------------------------------------------
// Envelope, exit codes and CLI

function captureIo(overrides = {}) {
  const out = [];
  const err = [];
  let exitCode = 0;
  return {
    io: {
      stdout: { write: (chunk) => out.push(chunk) },
      stderr: { write: (chunk) => err.push(chunk) },
      setExitCode: (code) => {
        exitCode = code;
      },
      ...overrides,
    },
    out,
    err,
    exitCode: () => exitCode,
  };
}

const UNREADABLE_STDIN = {
  [Symbol.asyncIterator]() {
    throw new Error('stdin must not be read');
  },
};

test('the helper lists exactly the two operations', () => {
  assert.deepEqual([...CONCEPT_FACTS_OPERATIONS], ['packages', 'resolve']);
});

test('exit codes: 0 on success, 1 on any other failure, 2 on invalid input, 3 on an unsafe path', () => {
  const root = fixture();
  assert.equal(exitCodeFor(run('packages', packagesInput(root))), 0);
  assert.equal(exitCodeFor(run('resolve', resolveInput(root))), 0);
  assert.equal(exitCodeFor(run('packages', packagesInput(root, { cwd: 'relative' }))), 2);
  assert.equal(exitCodeFor(run('packages', packagesInput(root, { conceptDir: '../x' }))), 3);
  assert.equal(exitCodeFor(run('packages', packagesInput(root, { concept: 'absent.md' }))), 1);
  assert.equal(exitCodeFor(run('packages', packagesInput(root), { fs: failing('lstatSync') })), 1);
  // A cwd the filesystem cannot stat is refused as invalid input, not as an internal failure.
  const broken = run('packages', packagesInput(root), {
    fs: {
      ...nodeFs,
      statSync: () => {
        throw new TypeError('boom');
      },
      realpathSync: () => {
        throw new TypeError('boom');
      },
    },
  });
  assert.equal(broken.ok, false);
  assert.equal(broken.error.code, 'INVALID_INPUT');
  assert.equal(exitCodeFor(broken), 2);
  // A failure that is no ConceptFactsError is an INTERNAL envelope, exit 1.
  const internal = errorEnvelope('packages', new TypeError('x'));
  assert.deepEqual(
    [internal.ok, internal.operation, internal.error.code, internal.error.message],
    [false, 'packages', 'INTERNAL', 'x'],
  );
  assert.equal(exitCodeFor(internal), 1);
  const unknown = run('nope', {});
  assert.deepEqual(
    [unknown.ok, unknown.operation, unknown.error.code, exitCodeFor(unknown)],
    [false, null, 'INVALID_INPUT', 2],
  );
});

test('the CLI answers one envelope line per call and sets the exit code', async () => {
  const root = fixture();
  const success = captureIo({ input: packagesInput(root) });
  const envelope = await main(['packages'], success.io);
  assert.equal(envelope.ok, true);
  assert.equal(success.out.length, 1);
  assert.ok(success.out[0].endsWith('\n'));
  assert.deepEqual(JSON.parse(success.out[0]), envelope);
  assert.equal(success.exitCode(), 0);
  assert.deepEqual(success.err, []);

  const fromStdin = captureIo({ stdin: Readable.from([JSON.stringify(resolveInput(root))]) });
  const resolved = await main(['resolve'], fromStdin.io);
  assert.equal(resolved.data.outcome, 'resolved');
  assert.equal(fromStdin.exitCode(), 0);

  for (const [refusedInput, code, exit] of [
    [{ ...packagesInput(root), extra: 1 }, 'INVALID_INPUT', 2],
    [packagesInput(root, { conceptDir: '../x' }), 'UNSAFE_PATH', 3],
    [packagesInput(root, { concept: 'absent.md' }), 'NOT_FOUND', 1],
  ]) {
    const capture = captureIo({ input: refusedInput });
    const refused = await main(['packages'], capture.io);
    assert.equal(refused.error.code, code);
    assert.equal(capture.exitCode(), exit);
    assert.equal(capture.out.length, 1);
    assert.match(capture.err.join(''), new RegExp(`^${code}: `));
  }
});

test('the CLI rejects bad argv before reading stdin, an oversized stdin and invalid JSON', async () => {
  for (const argv of [[], ['nope'], ['packages', '--apply'], ['packages', 'resolve'], ['--help']]) {
    const capture = captureIo({ stdin: UNREADABLE_STDIN });
    const envelope = await main(argv, capture.io);
    assert.equal(envelope.ok, false, argv.join(' '));
    assert.equal(envelope.error.code, 'INVALID_INPUT');
    assert.equal(capture.exitCode(), 2);
    assert.equal(capture.out.length, 1);
  }
  const oversized = captureIo({ stdin: Readable.from([Buffer.alloc(MAX_STDIN_BYTES + 1, 0x20)]) });
  assert.equal((await main(['packages'], oversized.io)).error.code, 'INVALID_INPUT');
  assert.equal(oversized.exitCode(), 2);
  for (const raw of ['{nope', '', '[]', 'null', '"text"']) {
    const capture = captureIo({ stdin: Readable.from([raw]) });
    const envelope = await main(['resolve'], capture.io);
    assert.equal(envelope.error.code, 'INVALID_INPUT', JSON.stringify(raw));
    assert.equal(capture.exitCode(), 2);
  }
});

test('the CLI runs as a script and answers with one envelope line', () => {
  const root = fixture();
  const input = JSON.stringify(resolveInput(root, { text: handoffFor(3) }));
  const result = spawnSync(process.execPath, [CLI, 'resolve'], { input, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.split('\n').filter(Boolean);
  assert.equal(lines.length, 1);
  assert.deepEqual(JSON.parse(lines[0]), {
    ok: true,
    operation: 'resolve',
    data: {
      outcome: 'resolved',
      concept: CONCEPT,
      number: 3,
      header: `**Concept package:** ${CONCEPT}#3`,
    },
  });
  const unsafe = spawnSync(process.execPath, [CLI, 'packages'], {
    input: JSON.stringify(packagesInput(root, { conceptDir: '../x' })),
    encoding: 'utf8',
  });
  assert.equal(unsafe.status, 3);
  assert.equal(JSON.parse(unsafe.stdout).error.code, 'UNSAFE_PATH');
  const bad = spawnSync(process.execPath, [CLI, 'packages'], { input: '{', encoding: 'utf8' });
  assert.equal(bad.status, 2);
});
