import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import nodeFs, {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import {
  LEGACY_PLAN_PLACEHOLDERS,
  PLAN_CONTRACT_MAPPING,
  PLAN_PLACEHOLDERS,
  classifyPlanText,
  conceptNameValid,
  executeOperation,
  exitCodeFor,
  externalIssueValueValid,
  formatConceptPackageHeader,
  lintPlans,
  parseConceptPackageValue,
  planForgeFields,
  planSectionsByMeaning,
  publicationMetadataFromText,
  readBaseBranchHeader,
  readConceptPackageHeader,
  readIssueHeaders,
  readIssueHeader,
} from '../src/scripts/plan-lint-core.mjs';
import { main } from '../src/scripts/plan-lint.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';

const CLI = fileURLToPath(new URL('../src/scripts/plan-lint.mjs', import.meta.url));

const ENGLISH_PLAN = `# Add the widget

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (\`effective-flow build\`)

## Requirement

Ship the widget.

## Acceptance criteria

- [ ] The widget renders.

## Assumptions and open points

- The widget stays small.

## Plan review

**Result:** Approved

### Summary

### Findings

- No findings.

## Open points

- No open points.
`;

const GERMAN_PLAN = `# 0042: Widget ergänzen

**Planungsstatus:** Umgesetzt
**Quelle:** effective-flow plan
**Empfohlener Workflow:** Documentation (\`effective-flow docs\`)
**Doku-Kategorie:** user-guide
**Ziel-Pfad:** docs/user-guide/widget.md

## Anforderung

Das Widget ausliefern.

## Akzeptanzkriterien

- [x] Das Widget wird angezeigt.

## Annahmen und offene Punkte

- Keine.

## Plan-Review

**Ergebnis:** Freigegeben

## Offene Punkte

- Keine offenen Punkte.
`;

function withTempDir(run) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'plan-lint-test-')));
  try {
    return run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function withTempDirAsync(run) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'plan-lint-test-')));
  try {
    return await run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function write(root, relative, content) {
  const target = join(root, relative);
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, content);
  return target;
}

function runCli(args, input) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    input,
  });
  const lines = result.stdout.split('\n').filter(Boolean);
  assert.equal(lines.length, 1, `expected exactly one stdout line, got: ${result.stdout}`);
  return { status: result.status, envelope: JSON.parse(lines[0]), stdout: result.stdout };
}

// --- Owned constants ---------------------------------------------------------------------------

test('the owned mapping and placeholder constants are deeply frozen', () => {
  assert.ok(Object.isFrozen(PLAN_CONTRACT_MAPPING));
  assert.ok(
    PLAN_CONTRACT_MAPPING.every(
      (row) => Object.isFrozen(row) && Object.isFrozen(row.de) && Object.isFrozen(row.en),
    ),
  );
  assert.ok(Object.isFrozen(PLAN_PLACEHOLDERS));
  assert.ok(PLAN_PLACEHOLDERS.every((row) => Object.isFrozen(row)));
  const reviewResult = PLAN_CONTRACT_MAPPING.find((row) => row.meaning === 'Review result');
  assert.deepEqual(reviewResult.de, ['**Ergebnis:** Freigegeben', 'Überarbeitung nötig']);
  assert.deepEqual(reviewResult.en, ['**Result:** Approved', 'Revision required']);
});

// --- Status ------------------------------------------------------------------------------------

test('status classifies the canonical values of both languages', () => {
  assert.deepEqual(
    {
      status: classifyPlanText(ENGLISH_PLAN).status,
      reason: classifyPlanText(ENGLISH_PLAN).statusReason,
    },
    { status: 'open', reason: null },
  );
  assert.equal(classifyPlanText(GERMAN_PLAN).status, 'implemented');
  assert.equal(classifyPlanText('**Planungsstatus:** Nicht umgesetzt\n').status, 'open');
  assert.equal(classifyPlanText('**Plan status:** Implemented  \n').status, 'implemented');
});

test('a plan without a status line is unclear/missing', () => {
  const result = classifyPlanText('# Title\n\n## Requirement\n\nText.\n');
  assert.equal(result.status, 'unclear');
  assert.equal(result.statusReason, 'missing');
});

test('a status line duplicated in the same language is unclear/duplicate', () => {
  const result = classifyPlanText(
    '**Plan status:** Not implemented\n\n**Plan status:** Implemented\n',
  );
  assert.equal(result.status, 'unclear');
  assert.equal(result.statusReason, 'duplicate');
});

// Invariant: the plan status counts only in the header, before the first heading of level 2 or
// deeper; a single line behind it leaves the status unclear and is never read as open or completed.
test('a single status line behind a level-2 or level-3 heading is unclear/outside-header', () => {
  const line = '**Plan status:** Not implemented';
  for (const heading of ['## Requirement', '### Requirement']) {
    const result = classifyPlanText(`# Plan\n\n${heading}\n\n${line}\n`);
    assert.equal(result.status, 'unclear', heading);
    assert.equal(result.statusReason, 'outside-header', heading);
  }
  const header = `# Plan\n\n**Source:** effective-flow plan\n${line}\n**Issue:** #42\n`;
  assert.equal(classifyPlanText(`${header}\n## Requirement\n`).status, 'open');
  assert.equal(
    classifyPlanText(`${header}\n## Requirement\n\n${line}\n`).statusReason,
    'duplicate',
  );
  const fenced = `${header}\n## Requirement\n\n\`\`\`markdown\n${line}\n\`\`\`\n`;
  assert.equal(classifyPlanText(fenced).status, 'open');
});

// Invariant: the header rule makes no plan of this repository unclear.
test('no plan of this repository has its status line outside the header', () => {
  const cwd = fileURLToPath(new URL('..', import.meta.url));
  const files = ['docs/plan', 'docs/plan/archive'].flatMap((directory) =>
    readdirSync(join(cwd, directory))
      .filter((name) => name.endsWith('.md'))
      .map((name) => `${directory}/${name}`),
  );
  const outside = lintPlans({ cwd, planDir: 'docs/plan', files }).files.filter(
    (file) => file.statusReason === 'outside-header',
  );
  assert.deepEqual(outside, []);
});

// Invariant: the fragments that describe the status rule and the lint result name the reason.
test('the plan status and plan-lint fragments name outside-header', () => {
  for (const fragment of ['plan-status', 'plan-lint']) {
    const text = readFileSync(new URL(`../src/shared/${fragment}.md`, import.meta.url), 'utf8');
    assert.match(text, /`outside-header`/, fragment);
  }
});

test('status lines in both languages are unclear/duplicate and mixed', () => {
  const result = classifyPlanText('**Planungsstatus:** Umgesetzt\n**Plan status:** Implemented\n');
  assert.equal(result.status, 'unclear');
  assert.equal(result.statusReason, 'duplicate');
  assert.equal(result.language, 'mixed');
});

test('a key of one language with a value of the other is unclear/mixed-key-value', () => {
  assert.equal(classifyPlanText('**Plan status:** Umgesetzt\n').statusReason, 'mixed-key-value');
  assert.equal(
    classifyPlanText('**Planungsstatus:** Not implemented\n').statusReason,
    'mixed-key-value',
  );
});

test('a non-canonical value is unclear/invalid-value', () => {
  const result = classifyPlanText('**Plan status:** Open\n');
  assert.equal(result.status, 'unclear');
  assert.equal(result.statusReason, 'invalid-value');
});

test('review-finding prose and a fenced status line never count as the plan status', () => {
  const text = `# Plan

**Plan status:** Implemented

## Review findings

- Status: Not implemented — the reviewer noted the prior Plan status: Not implemented.
  **Plan status:** Not implemented

\`\`\`markdown
**Plan status:** Not implemented
\`\`\`

~~~
**Planungsstatus:** Nicht umgesetzt
~~~
`;
  const result = classifyPlanText(text);
  assert.equal(result.status, 'implemented');
  assert.equal(result.statusReason, null);
});

test('a status line in a blockquote or indented code never counts as the plan status', () => {
  const quotedOnly = classifyPlanText(
    '# Plan\n\n> **Plan status:** Not implemented\n\n    **Plan status:** Implemented\n',
  );
  assert.equal(quotedOnly.status, 'unclear');
  assert.equal(quotedOnly.statusReason, 'missing');
  const withCanonical = classifyPlanText(
    '**Plan status:** Implemented\n\n> **Plan status:** Not implemented\n\n    **Planungsstatus:** Nicht umgesetzt\n',
  );
  assert.equal(withCanonical.status, 'implemented');
  assert.equal(withCanonical.statusReason, null);
  assert.equal(withCanonical.language, 'en');
});

// --- Language ----------------------------------------------------------------------------------

test('language detects German, English, mixed, and unknown plans', () => {
  assert.equal(classifyPlanText(GERMAN_PLAN).language, 'de');
  assert.equal(classifyPlanText(ENGLISH_PLAN).language, 'en');
  assert.equal(classifyPlanText(`${GERMAN_PLAN}\n### Findings\n`).language, 'mixed');
  const unknown = classifyPlanText('# Notes\n\nSome prose.\n\n## Background\n');
  assert.equal(unknown.language, 'unknown');
  assert.equal(unknown.status, 'unclear');
  assert.equal(unknown.statusReason, 'missing');
});

test('the language-neutral Issue field does not change complete English or German plans', () => {
  const english = classifyPlanText(
    `${ENGLISH_PLAN.replace('**Source:** effective-flow plan', '**Source:** effective-flow plan\n**Issue:** #42')}`,
  );
  const german = classifyPlanText(
    `${GERMAN_PLAN.replace('**Quelle:** effective-flow plan', '**Quelle:** effective-flow plan\n**Issue:** #42')}`,
  );
  assert.equal(english.language, 'en');
  assert.equal(english.status, 'open');
  assert.equal(english.workflow, 'Feature (`effective-flow build`)');
  assert.equal(german.language, 'de');
  assert.equal(german.status, 'implemented');
  assert.equal(german.targetPath, 'docs/user-guide/widget.md');
});

test('an Issue-only input remains unknown and genuine mixed labels remain mixed', () => {
  assert.equal(classifyPlanText('**Issue:** #42\n').language, 'unknown');
  assert.equal(
    classifyPlanText('**Issue:** #42\n**Plan status:** Not implemented\n**Quelle:** Quelle\n')
      .language,
    'mixed',
  );
  assert.equal(
    classifyPlanText('**Issue:** #42\n**Planungsstatus:** Nicht umgesetzt\n**Source:** Quelle\n')
      .language,
    'mixed',
  );
});

test('labels inside fenced code do not decide the language', () => {
  const text = `${GERMAN_PLAN}\n\`\`\`\n## Requirement\n**Plan status:** Implemented\n\`\`\`\n`;
  assert.equal(classifyPlanText(text).language, 'de');
});

test('a review-result label of one language with a value of the other is mixed', () => {
  assert.equal(classifyPlanText('**Result:** Freigegeben\n').language, 'mixed');
  assert.equal(classifyPlanText('**Result:** Überarbeitung nötig\n').language, 'mixed');
  assert.equal(classifyPlanText('**Ergebnis:** Approved\n').language, 'mixed');
  assert.equal(classifyPlanText('**Ergebnis:** Revision required\n').language, 'mixed');
  const crossedEnglish = ENGLISH_PLAN.replace('**Result:** Approved', '**Result:** Freigegeben');
  assert.notEqual(crossedEnglish, ENGLISH_PLAN);
  assert.equal(classifyPlanText(crossedEnglish).language, 'mixed');
  const crossedGerman = GERMAN_PLAN.replace('**Ergebnis:** Freigegeben', '**Ergebnis:** Approved');
  assert.notEqual(crossedGerman, GERMAN_PLAN);
  assert.equal(classifyPlanText(crossedGerman).language, 'mixed');
});

test('a canonical review-result pair keeps its own language', () => {
  assert.equal(classifyPlanText('**Ergebnis:** Freigegeben\n').language, 'de');
  assert.equal(classifyPlanText('**Ergebnis:** Überarbeitung nötig\n').language, 'de');
  assert.equal(classifyPlanText('**Result:** Approved\n').language, 'en');
  assert.equal(classifyPlanText('**Result:** Revision required\n').language, 'en');
  const revisedGerman = GERMAN_PLAN.replace(
    '**Ergebnis:** Freigegeben',
    '**Ergebnis:** Überarbeitung nötig',
  );
  assert.notEqual(revisedGerman, GERMAN_PLAN);
  assert.equal(classifyPlanText(revisedGerman).language, 'de');
  const revisedEnglish = ENGLISH_PLAN.replace(
    '**Result:** Approved',
    '**Result:** Revision required',
  );
  assert.notEqual(revisedEnglish, ENGLISH_PLAN);
  assert.equal(classifyPlanText(revisedEnglish).language, 'en');
});

test('a status label of one language with a value of the other is mixed', () => {
  const crossedEnglish = classifyPlanText('**Plan status:** Umgesetzt\n');
  assert.equal(crossedEnglish.language, 'mixed');
  assert.equal(crossedEnglish.statusReason, 'mixed-key-value');
  const crossedGerman = classifyPlanText('**Planungsstatus:** Not implemented\n');
  assert.equal(crossedGerman.language, 'mixed');
  assert.equal(crossedGerman.statusReason, 'mixed-key-value');
  assert.equal(classifyPlanText('**Planungsstatus:** Nicht umgesetzt\n').language, 'de');
  assert.equal(classifyPlanText('**Plan status:** Implemented\n').language, 'en');
});

test('the legacy open-points heading counts as an English label', () => {
  assert.equal(classifyPlanText('## Open Points\n\n- No open points.\n').language, 'en');
});

// --- Open points -------------------------------------------------------------------------------

test('open points count the canonical empty state as zero in both languages', () => {
  assert.equal(classifyPlanText(ENGLISH_PLAN).openPoints, 0);
  assert.equal(classifyPlanText(GERMAN_PLAN).openPoints, 0);
});

test('the same deferred decision counts only in the open-points section in both languages', () => {
  for (const [assumptions, openPoints, empty, decision] of [
    [
      'Assumptions and open points',
      'Open points',
      'No open points.',
      'Decide the color after the live test; revisit after collecting user feedback.',
    ],
    [
      'Annahmen und offene Punkte',
      'Offene Punkte',
      'Keine offenen Punkte.',
      'Farbe nach dem Live-Test festlegen; nach dem Nutzerfeedback erneut prüfen.',
    ],
  ]) {
    const deferred = `## ${assumptions}\n\n- ${decision}\n\n## ${openPoints}\n\n- ${empty}\n`;
    const open = `## ${assumptions}\n\n## ${openPoints}\n\n- ${decision}\n`;
    assert.equal(classifyPlanText(deferred).openPoints, 0, assumptions);
    assert.equal(classifyPlanText(open).openPoints, 1, openPoints);
  }
});

test('open points count one and three filled entries', () => {
  assert.equal(classifyPlanText('## Open points\n\n- Decide the color.\n').openPoints, 1);
  assert.equal(
    classifyPlanText(
      '## Offene Punkte\n\n- Farbe festlegen.\n- Größe festlegen.\n\nEin Absatz ohne Liste.\n\n## Testergebnisse\n\n- ok\n',
    ).openPoints,
    3,
  );
});

test('the legacy open-points spelling is recognized', () => {
  assert.equal(classifyPlanText('## Open Points\n\n- Decide later.\n').openPoints, 1);
  assert.equal(classifyPlanText('## Open Points\n\n- No open points.\n').openPoints, 0);
});

test('a plan without an open-points section yields null', () => {
  assert.equal(classifyPlanText('# Plan\n\n**Plan status:** Implemented\n').openPoints, null);
});

test('the assumptions section is not mistaken for the open-points section', () => {
  const text =
    '## Assumptions and open points\n\n- One.\n- Two.\n\n## Annahmen und offene Punkte\n\n- Drei.\n';
  assert.equal(classifyPlanText(text).openPoints, null);
});

test('several open-points sections are summed and fenced lines fail closed', () => {
  const text =
    '## Open points\n\n- One.\n\n## Other\n\n## Open points\n\n```\n- Decide later.\n```\n';
  // One entry, plus three non-blank lines of a fence (delimiters included) in the second section.
  assert.equal(classifyPlanText(text).openPoints, 4);
});

test('a fenced canonical empty item counts zero and a level-3 heading stays in the section', () => {
  // The two fence delimiters count; the canonical empty item between them does not.
  assert.equal(classifyPlanText('## Open points\n\n```\n- No open points.\n```\n').openPoints, 2);
  assert.equal(
    classifyPlanText('## Offene Punkte\n\n~~~\n- Keine offenen Punkte.\n~~~\n').openPoints,
    2,
  );
  // A level-3 heading neither ends the section nor is skipped; the level-2 heading ends it.
  assert.equal(
    classifyPlanText('## Open points\n\n### Detail\n\n- One.\n\n## Next\n\n- Two.\n').openPoints,
    2,
  );
});

// --- Acceptance criteria -----------------------------------------------------------------------

test('acceptance criteria are missing, empty, placeholder-only, or present', () => {
  assert.equal(classifyPlanText('# Plan\n\n## Requirement\n').acceptanceCriteria, 'missing');
  assert.equal(
    classifyPlanText('## Acceptance criteria\n\n## Validation plan\n\n- Run it.\n')
      .acceptanceCriteria,
    'empty',
  );
  assert.equal(
    classifyPlanText('## Acceptance criteria\n\n- [ ]\n### Sub\n').acceptanceCriteria,
    'empty',
  );
  const placeholderOnly = classifyPlanText(
    '## Acceptance criteria\n\n- [ ] [measurable criterion]\n\n## Akzeptanzkriterien\n\n- [ ] [messbares Kriterium]\n',
  );
  assert.equal(placeholderOnly.acceptanceCriteria, 'empty');
  assert.deepEqual(placeholderOnly.placeholders, [
    { token: '[measurable criterion]', line: 3 },
    { token: '[messbares Kriterium]', line: 7 },
  ]);
  assert.equal(classifyPlanText(ENGLISH_PLAN).acceptanceCriteria, 'present');
  assert.equal(classifyPlanText(GERMAN_PLAN).acceptanceCriteria, 'present');
  assert.equal(
    classifyPlanText('## Acceptance criteria\n\n1. `pnpm test` exits 0.\n').acceptanceCriteria,
    'present',
  );
});

test('fenced content alone does not make acceptance criteria present', () => {
  assert.equal(
    classifyPlanText('## Acceptance criteria\n\n```\npnpm test\n```\n').acceptanceCriteria,
    'empty',
  );
});

// --- Placeholders ------------------------------------------------------------------------------

test('English and German template placeholders are reported with their line', () => {
  const english = classifyPlanText(
    '# [Title]\n\n## Requirement\n\n[Requirement, goal, and rationale for the workflow recommendation]\n\n## Plan review\n\n**Result:** Approved / Revision required\n',
  );
  assert.deepEqual(english.placeholders, [
    { token: '[Title]', line: 1 },
    { token: '[Requirement, goal, and rationale for the workflow recommendation]', line: 5 },
    { token: 'Approved / Revision required', line: 9 },
  ]);
  const german = classifyPlanText(
    '# [Titel]\n\n- [Nur falls relevant] und [Nur falls relevant]\n\n**Ergebnis:** Freigegeben / Überarbeitung nötig\n',
  );
  assert.deepEqual(german.placeholders, [
    { token: '[Titel]', line: 1 },
    { token: '[Nur falls relevant]', line: 3 },
    { token: '[Nur falls relevant]', line: 3 },
    { token: 'Freigegeben / Überarbeitung nötig', line: 5 },
  ]);
});

test('checkboxes, finding IDs, fenced tokens, and a decided review result are not flagged', () => {
  const text = `# Real title

## Acceptance criteria

- [ ] Real criterion.
- [x] Done criterion.

## Review findings

- [R-0000001] Fixed the widget.
- The result was Approved / Revision required in an earlier draft.

**Result:** Approved

\`\`\`markdown
# [Title]
- [ ] [measurable criterion]
\`\`\`
`;
  assert.deepEqual(classifyPlanText(text).placeholders, []);
});

test('the review-result alternatives count only as the complete result value', () => {
  assert.deepEqual(
    classifyPlanText('**Result:** Approved / Revision required (pending)\n').placeholders,
    [],
  );
  assert.deepEqual(classifyPlanText('Result: Approved / Revision required\n').placeholders, []);
  assert.deepEqual(
    classifyPlanText('**Ergebnis:** Freigegeben / Überarbeitung nötig  \n').placeholders,
    [{ token: 'Freigegeben / Überarbeitung nötig', line: 1 }],
  );
});

// --- Header fields -----------------------------------------------------------------------------

test('header fields are extracted in both languages', () => {
  const english = classifyPlanText(
    '# Document the widget\n\n**Plan status:** Not implemented\n**Recommended workflow:** Documentation (`effective-flow docs`)\n**Doc category:** developer-guide\n**Target path:** docs/developer-guide/widget.md\n',
  );
  assert.deepEqual(
    [english.title, english.workflow, english.docCategory, english.targetPath],
    [
      'Document the widget',
      'Documentation (`effective-flow docs`)',
      'developer-guide',
      'docs/developer-guide/widget.md',
    ],
  );
  const german = classifyPlanText(GERMAN_PLAN);
  assert.deepEqual(
    [german.title, german.workflow, german.docCategory, german.targetPath],
    [
      '0042: Widget ergänzen',
      'Documentation (`effective-flow docs`)',
      'user-guide',
      'docs/user-guide/widget.md',
    ],
  );
  const bare = classifyPlanText('Prose only.\n');
  assert.deepEqual(
    [bare.title, bare.workflow, bare.docCategory, bare.targetPath],
    [null, null, null, null],
  );
});

// Invariant (plan-contract.md "Base branch"): the optional header is absent-safe, bilingual, and
// accepted only as one well-formed `origin/<branch>`; anything else is a lint finding that also
// blocks publication metadata.
test('the Base branch header is optional, bilingual and linted as origin/<branch>', () => {
  const withHeader = (plan, line) =>
    plan.replace(/(\*\*(?:Recommended workflow|Empfohlener Workflow):\*\*[^\n]*\n)/, `$1${line}\n`);
  const absent = classifyPlanText(ENGLISH_PLAN);
  assert.deepEqual([absent.baseBranch, absent.baseBranchError], [null, null]);
  const english = classifyPlanText(
    withHeader(ENGLISH_PLAN, '**Base branch:** origin/effective-flow/2.0-integration'),
  );
  assert.deepEqual(
    [english.baseBranch, english.baseBranchError, english.language],
    ['origin/effective-flow/2.0-integration', null, 'en'],
  );
  const german = classifyPlanText(withHeader(GERMAN_PLAN, '**Basisbranch:** origin/develop'));
  assert.deepEqual(
    [german.baseBranch, german.baseBranchError, german.language],
    ['origin/develop', null, 'de'],
  );
  for (const value of [
    'develop',
    'upstream/develop',
    'origin/',
    'origin/-x',
    'origin/a..b',
    'origin/a b',
    'origin/x.lock',
    'origin/HEAD',
    'origin/release/HEAD',
    'origin/@{-1}',
    '',
  ]) {
    const result = classifyPlanText(withHeader(ENGLISH_PLAN, `**Base branch:** ${value}`));
    assert.deepEqual([result.baseBranch, result.baseBranchError], [null, 'invalid'], value);
  }
  const repeated = classifyPlanText(
    withHeader(ENGLISH_PLAN, '**Base branch:** origin/develop\n**Base branch:** origin/develop'),
  );
  assert.equal(repeated.baseBranchError, 'ambiguous');
  const mixed = classifyPlanText(withHeader(ENGLISH_PLAN, '**Basisbranch:** origin/develop'));
  assert.equal(mixed.language, 'mixed');
  // A Base branch line below the header block is prose, not the field.
  const body = classifyPlanText(`${ENGLISH_PLAN}\n**Base branch:** nope\n`);
  assert.deepEqual([body.baseBranch, body.baseBranchError], [null, null]);
  assert.throws(
    () => publicationMetadataFromText(withHeader(ENGLISH_PLAN, '**Base branch:** develop')),
    { code: 'PUBLICATION_METADATA_INVALID' },
  );
  assert.equal(
    publicationMetadataFromText(withHeader(ENGLISH_PLAN, '**Base branch:** origin/develop'))
      .reviewResult,
    'approved',
  );
});

// Invariant (plan-contract.md "Concept package"): the optional header is absent-safe, carries the
// same label in German and English, and is accepted only as one `<concept name>#<N>`; anything else
// is a lint finding that also blocks publication metadata.
test('the Concept package header is optional, label-identical in both languages and linted', () => {
  const withHeader = (plan, line) =>
    plan.replace(/(\*\*(?:Recommended workflow|Empfohlener Workflow):\*\*[^\n]*\n)/, `$1${line}\n`);
  const name = '2026-12-16-coordinated-parallel-development-across-t3-code-threads';
  for (const [plan, language] of [
    [ENGLISH_PLAN, 'en'],
    [GERMAN_PLAN, 'de'],
  ]) {
    const absent = classifyPlanText(plan);
    assert.deepEqual([absent.conceptPackage, absent.conceptPackageError], [null, null]);
    for (const number of [0, 1, 12, 9007199254740991]) {
      const result = classifyPlanText(withHeader(plan, `**Concept package:** ${name}#${number}`));
      assert.deepEqual(
        [result.conceptPackage, result.conceptPackageError, result.language],
        [{ concept: name, number }, null, language],
        `${language} ${number}`,
      );
      if (plan === ENGLISH_PLAN) {
        // Only an open plan is publishable, so the publication gate is read on the English one.
        assert.equal(
          publicationMetadataFromText(withHeader(plan, `**Concept package:** ${name}#${number}`))
            .reviewResult,
          'approved',
        );
      }
    }
    for (const value of [
      `docs/concept/${name}#1`,
      `${name}.md#1`,
      `${name}#01`,
      `${name}#00`,
      `${name}#-1`,
      `${name}#1.5`,
      `${name}#1#2`,
      `${name}#`,
      `${name}1`,
      name,
      `#1`,
      `2026-12-16#1`,
      `2026-12-16-Upper#1`,
      `${name}-#1`,
      `${name}#9007199254740992`,
      `${name} #1`,
      `${name}#1 `.trimEnd() + ' extra',
      '',
    ]) {
      const result = classifyPlanText(withHeader(plan, `**Concept package:** ${value}`));
      assert.deepEqual(
        [result.conceptPackage, result.conceptPackageError],
        [null, 'invalid'],
        `${language} ${JSON.stringify(value)}`,
      );
      if (plan === ENGLISH_PLAN) {
        assert.throws(
          () => publicationMetadataFromText(withHeader(plan, `**Concept package:** ${value}`)),
          { code: 'PUBLICATION_METADATA_INVALID' },
        );
      }
    }
    // Exactly one space after the label.
    for (const line of [`**Concept package:**  ${name}#1`, `**Concept package:**${name}#1`]) {
      assert.equal(classifyPlanText(withHeader(plan, line)).conceptPackageError, 'invalid', line);
    }
    // A repeated field is ambiguous, whether or not the values agree.
    for (const second of [`${name}#1`, `${name}#2`]) {
      const repeated = classifyPlanText(
        withHeader(plan, `**Concept package:** ${name}#1\n**Concept package:** ${second}`),
      );
      assert.deepEqual(
        [repeated.conceptPackage, repeated.conceptPackageError],
        [null, 'ambiguous'],
      );
    }
    if (plan === ENGLISH_PLAN) {
      assert.throws(
        () =>
          publicationMetadataFromText(
            withHeader(plan, `**Concept package:** ${name}#1\n**Concept package:** ${name}#2`),
          ),
        { code: 'PUBLICATION_METADATA_INVALID' },
      );
    }
    // A fenced line neither supplies the field nor makes it ambiguous or invalid.
    const fenced = withHeader(plan, `\`\`\`\n**Concept package:** nope\n\`\`\``);
    assert.deepEqual(
      [classifyPlanText(fenced).conceptPackage, classifyPlanText(fenced).conceptPackageError],
      [null, null],
    );
    const fencedBesideField = withHeader(
      plan,
      `**Concept package:** ${name}#3\n\`\`\`\n**Concept package:** ${name}#4\n\`\`\``,
    );
    assert.deepEqual(classifyPlanText(fencedBesideField).conceptPackage, {
      concept: name,
      number: 3,
    });
    // A line below the header block is prose, not the field.
    const body = classifyPlanText(`${plan}\n**Concept package:** nope\n`);
    assert.deepEqual([body.conceptPackage, body.conceptPackageError], [null, null]);
    const valid = withHeader(plan, `**Concept package:** ${name}#1`);
    const bodyBesideField = classifyPlanText(`${valid}\n**Concept package:** ${name}#2\n`);
    assert.deepEqual(bodyBesideField.conceptPackage, { concept: name, number: 1 });
    assert.equal(bodyBesideField.conceptPackageError, null);
  }
  // The field does not disturb the other header fields or the language classification.
  const english = classifyPlanText(withHeader(ENGLISH_PLAN, `**Concept package:** ${name}#2`));
  assert.equal(english.status, 'open');
  assert.equal(english.workflow, 'Feature (`effective-flow build`)');
  assert.equal(
    classifyPlanText(withHeader(GERMAN_PLAN, `**Concept package:** ${name}#2`)).targetPath,
    'docs/user-guide/widget.md',
  );
  // It is not a placeholder, so the plan still lints without a finding.
  assert.deepEqual(english.placeholders, classifyPlanText(ENGLISH_PLAN).placeholders);
  assert.equal(readConceptPackageHeader(`${ENGLISH_PLAN}`).conceptPackage, null);
});

// Invariant: trailing blanks and tabs after a header value are not part of it, while blanks inside
// a value make it invalid; the same holds for both optional single-value headers.
test('trailing blanks and tabs after a Base branch or Concept package value are ignored', () => {
  const withHeader = (line) =>
    ENGLISH_PLAN.replace(/(\*\*Recommended workflow:\*\*[^\n]*\n)/, `$1${line}\n`);
  const name = '2026-12-16-coordinated';
  for (const tail of [' ', '   ', '\t', ' \t \t']) {
    const base = classifyPlanText(withHeader(`**Base branch:** origin/develop${tail}`));
    assert.deepEqual([base.baseBranch, base.baseBranchError], ['origin/develop', null]);
    const concept = classifyPlanText(withHeader(`**Concept package:** ${name}#4${tail}`));
    assert.deepEqual(
      [concept.conceptPackage, concept.conceptPackageError],
      [{ concept: name, number: 4 }, null],
    );
  }
  for (const value of ['origin/de velop', 'origin/dev\telop']) {
    const base = classifyPlanText(withHeader(`**Base branch:** ${value}`));
    assert.deepEqual([base.baseBranch, base.baseBranchError], [null, 'invalid'], value);
  }
  for (const value of [`${name}# 4`, `${name} #4`, `${name}#4 5`, `${name}#\t4`]) {
    const concept = classifyPlanText(withHeader(`**Concept package:** ${value}`));
    assert.deepEqual(
      [concept.conceptPackage, concept.conceptPackageError],
      [null, 'invalid'],
      JSON.stringify(value),
    );
  }
});

test('lintPlans reports conceptPackage and conceptPackageError per plan file', () => {
  withTempDir((root) => {
    const name = '2026-12-16-coordinated';
    const field = (line) =>
      ENGLISH_PLAN.replace(/(\*\*Recommended workflow:\*\*[^\n]*\n)/, `$1${line}\n`);
    write(root, 'docs/plan/2026-12-20-a.md', field(`**Concept package:** ${name}#3`));
    write(root, 'docs/plan/2026-12-21-b.md', field(`**Concept package:** ${name}#03`));
    write(root, 'docs/plan/2026-12-22-c.md', ENGLISH_PLAN);
    const { files } = lintPlans({ cwd: root, planDir: 'docs/plan' });
    const byName = Object.fromEntries(
      files.map((entry) => [
        entry.path.split('/').pop(),
        [entry.conceptPackage, entry.conceptPackageError],
      ]),
    );
    assert.deepEqual(byName, {
      '2026-12-20-a.md': [{ concept: name, number: 3 }, null],
      '2026-12-21-b.md': [null, 'invalid'],
      '2026-12-22-c.md': [null, null],
    });
  });
});

// Invariant: the helper that writes the line and the reader that checks it agree, and the writer
// never emits a line the reader rejects.
test('formatConceptPackageHeader and parseConceptPackageValue agree and refuse a bad value', () => {
  const name = '2026-12-16-coordinated';
  assert.equal(
    formatConceptPackageHeader({ concept: name, number: 0 }),
    `**Concept package:** ${name}#0`,
  );
  assert.deepEqual(parseConceptPackageValue(`${name}#7`), { concept: name, number: 7 });
  assert.equal(conceptNameValid(name), true);
  for (const value of ['', 'x', '2026-12-16', '2026-12-16-', `${name}.md`, `a/${name}`, 5, null]) {
    assert.equal(conceptNameValid(value), false, String(value));
  }
  assert.equal(conceptNameValid(`2026-12-16-${'a'.repeat(241)}`), true);
  assert.equal(conceptNameValid(`2026-12-16-${'a'.repeat(242)}`), false);
  for (const bad of [
    { concept: `${name}.md`, number: 1 },
    { concept: name, number: -1 },
    { concept: name, number: 1.5 },
    { concept: name, number: 2 ** 53 },
    { concept: 'docs/concept/x', number: 1 },
    { concept: name, number: '01' },
  ]) {
    assert.throws(() => formatConceptPackageHeader(bad), { code: 'INVALID_PAYLOAD' });
  }
  assert.equal(parseConceptPackageValue(undefined), null);
});

// Invariant: the field carries the same label in both languages, so the mapping row is one label.
test('the Concept package mapping row sits after Target path and before Base branch', () => {
  const meanings = PLAN_CONTRACT_MAPPING.map((row) => row.meaning);
  const index = meanings.indexOf('Concept package');
  assert.equal(index, meanings.indexOf('Target path') + 1);
  assert.equal(meanings[index + 1], 'Base branch');
  const row = PLAN_CONTRACT_MAPPING[index];
  assert.deepEqual(row.de, row.en);
});

// Invariant: a plan names at most one issue, forge and external headers counted together; a second,
// malformed or cross-form header is a lint finding that also blocks publication metadata.
test('a plan carries at most one issue header, forge or external', () => {
  const withHeader = (plan, line) =>
    plan.replace(/(\*\*(?:Recommended workflow|Empfohlener Workflow):\*\*[^\n]*\n)/, `$1${line}\n`);
  const read = (plan, line) => {
    const { issue, externalIssue, issueHeaderError } = classifyPlanText(withHeader(plan, line));
    return [issue, externalIssue, issueHeaderError];
  };
  for (const plan of [ENGLISH_PLAN, GERMAN_PLAN]) {
    assert.deepEqual(read(plan, ''), [null, null, null]);
    assert.deepEqual(read(plan, '**Issue:** #12'), [12, null, null]);
    assert.deepEqual(read(plan, '**External issue:** ABC-123'), [null, 'ABC-123', null]);
    for (const line of [
      '**Issue:** #12\n**External issue:** ABC-123',
      '**External issue:** ABC-123\n**Issue:** #12',
      '**Issue:** #12\n**Issue:** #12',
      '**External issue:** ABC-123\n**External issue:** ABC-124',
    ]) {
      assert.deepEqual(read(plan, line), [null, null, 'ambiguous'], line);
      assert.throws(() => publicationMetadataFromText(withHeader(plan, line)), {
        code: 'PUBLICATION_METADATA_INVALID',
      });
    }
    for (const line of ['**Issue:** ABC-123', '**Issue:** #0', '**External issue:**']) {
      assert.deepEqual(read(plan, line), [null, null, 'invalid'], line);
    }
  }
  // The external header keeps the plan language, and a line below the header block is prose.
  assert.equal(
    classifyPlanText(withHeader(GERMAN_PLAN, '**External issue:** ABC-123')).language,
    'de',
  );
  assert.deepEqual(readIssueHeaders(`${ENGLISH_PLAN}\n**External issue:** ABC-123\n`), {
    issue: null,
    externalIssue: null,
    error: null,
  });
});

// Invariant: an external identifier ends up in commands, comments and file names, so it is one bare
// token: the forms trackers really use stay valid, whitespace and shell syntax never do.
test('an external issue identifier is one token without shell characters', () => {
  for (const value of [
    'ABC-123',
    '6f9619ff-8b86-4d01-b42d-00cf4fc964ff',
    'PROJ/123',
    'owner/repo/issues/12',
    'https://linear.app/acme/issue/ABC-123',
  ]) {
    assert.equal(externalIssueValueValid(value), true, value);
  }
  for (const character of [...'"\'$`;|&<>\\ \t\n\r\u0000\u200b']) {
    for (const value of [`ABC${character}1`, `${character}ABC-1`, `ABC-1${character}`]) {
      assert.equal(externalIssueValueValid(value), false, JSON.stringify(value));
    }
  }
});

// Invariant: the Base branch header block is read outside fenced code (`inventoryLines`), like the
// other classifier header fields, so a fenced example line never becomes the Base branch and a
// fenced heading never ends the header block early; an unclosed fence stays ordinary content.
test('readBaseBranchHeader ends the header at indented and empty section headings', () => {
  for (const heading of ['## Goal', '   ## Goal', '##', '   ###', '## ']) {
    assert.deepEqual(
      readBaseBranchHeader(`# T\n${heading}\n**Base branch:** origin/develop\n`),
      { baseBranch: null, error: null },
      JSON.stringify(heading),
    );
  }
  // Four spaces is indented code, not a heading; `#hashtag` is no heading either.
  assert.deepEqual(readBaseBranchHeader('# T\n    ## Goal\n**Base branch:** origin/develop\n'), {
    baseBranch: 'origin/develop',
    error: null,
  });
  assert.deepEqual(readBaseBranchHeader('# T\n##x\n**Base branch:** origin/develop\n'), {
    baseBranch: 'origin/develop',
    error: null,
  });
});

test('readBaseBranchHeader ignores fenced lines when locating and reading the header', () => {
  const fencedField = '# Title\n\n```markdown\n**Base branch:** origin/example\n```\n\n## Goal\n';
  assert.deepEqual(readBaseBranchHeader(fencedField), { baseBranch: null, error: null });
  assert.deepEqual(
    readBaseBranchHeader('# Title\n\n```\n**Base branch:** nope\n```\n\n## Goal\n'),
    { baseBranch: null, error: null },
  );
  const fencedHeading =
    '# Title\n\n~~~\n## Not a section\n~~~\n**Base branch:** origin/develop\n\n## Goal\n';
  assert.deepEqual(readBaseBranchHeader(fencedHeading), {
    baseBranch: 'origin/develop',
    error: null,
  });
  assert.deepEqual(
    readBaseBranchHeader(
      '# Title\n\n```\n## Example\n**Base branch:** origin/example\n```\n**Base branch:** origin/develop\n\n## Goal\n',
    ),
    { baseBranch: 'origin/develop', error: null },
  );
  // An unclosed fence is ordinary content: its heading ends the header block, and a field line
  // after an unclosed opener still counts.
  assert.deepEqual(
    readBaseBranchHeader('# Title\n\n```\n## Goal\n**Base branch:** origin/develop\n'),
    { baseBranch: null, error: null },
  );
  assert.deepEqual(readBaseBranchHeader('# Title\n\n```\n**Base branch:** origin/develop\n'), {
    baseBranch: 'origin/develop',
    error: null,
  });
  // Unfenced behaviour is unchanged: CRLF, invalid, ambiguous and below-header prose.
  assert.deepEqual(readBaseBranchHeader('# T\r\n**Base branch:** origin/develop\r\n## Goal\r\n'), {
    baseBranch: 'origin/develop',
    error: null,
  });
  assert.deepEqual(readBaseBranchHeader('# T\n**Base branch:** develop\n'), {
    baseBranch: null,
    error: 'invalid',
  });
  assert.deepEqual(
    readBaseBranchHeader('# T\n**Base branch:** origin/a\n**Basisbranch:** origin/b\n'),
    { baseBranch: null, error: 'ambiguous' },
  );
  assert.deepEqual(readBaseBranchHeader('# T\n\n## Goal\n**Base branch:** nope\n'), {
    baseBranch: null,
    error: null,
  });
  const classified = classifyPlanText(
    ENGLISH_PLAN.replace(
      '# Add the widget\n',
      '# Add the widget\n\n```\n**Base branch:** x\n```\n',
    ),
  );
  assert.deepEqual([classified.baseBranch, classified.baseBranchError], [null, null]);
});

test('an empty header value is null and a fenced H1 is never the title', () => {
  const empty = classifyPlanText(
    '# \n\n**Plan status:** Not implemented\n**Recommended workflow:**\n**Doc category:**   \n**Ziel-Pfad:** \n',
  );
  assert.deepEqual(
    [empty.title, empty.workflow, empty.docCategory, empty.targetPath],
    [null, null, null, null],
  );
  const fenced = classifyPlanText('```markdown\n# [Title]\n```\n\n# Real title\n');
  assert.equal(fenced.title, 'Real title');
  assert.deepEqual(fenced.placeholders, []);
});

// --- Encoding ----------------------------------------------------------------------------------

test('a CRLF and BOM file classifies exactly as its LF twin', () => {
  for (const plan of [ENGLISH_PLAN, GERMAN_PLAN]) {
    const crlf = `\uFEFF${plan.replace(/\n/g, '\r\n')}`;
    assert.deepEqual(classifyPlanText(crlf), classifyPlanText(plan));
  }
});

// --- Directory linting and duplicates -----------------------------------------------------------

test('lintPlans lints top-level plans in name order and reports archive duplicates', () => {
  withTempDir((root) => {
    write(root, 'docs/plan/b-plan.md', ENGLISH_PLAN);
    write(root, 'docs/plan/a-plan.md', GERMAN_PLAN);
    write(root, 'docs/plan/README.txt', 'not a plan');
    write(root, 'docs/plan/archive/a-plan.md', GERMAN_PLAN);
    write(root, 'docs/plan/archive/c-plan.md', GERMAN_PLAN);
    const { files } = lintPlans({ cwd: root, planDir: 'docs/plan' });
    assert.deepEqual(
      files.map((file) => [file.path, file.duplicates]),
      [
        ['docs/plan/a-plan.md', ['docs/plan/archive/a-plan.md']],
        ['docs/plan/b-plan.md', []],
      ],
    );
    assert.deepEqual(Object.keys(files[0]), [
      'path',
      'status',
      'statusReason',
      'language',
      'openPoints',
      'acceptanceCriteria',
      'placeholders',
      'duplicates',
      'title',
      'workflow',
      'docCategory',
      'targetPath',
      'conceptPackage',
      'conceptPackageError',
      'baseBranch',
      'baseBranchError',
      'issue',
      'externalIssue',
      'issueHeaderError',
    ]);
    const archived = lintPlans({
      cwd: root,
      planDir: 'docs/plan',
      files: ['docs/plan/archive/c-plan.md', 'docs/plan/archive/a-plan.md'],
    });
    assert.deepEqual(
      archived.files.map((file) => [file.path, file.duplicates]),
      [
        ['docs/plan/archive/c-plan.md', []],
        ['docs/plan/archive/a-plan.md', ['docs/plan/a-plan.md']],
      ],
    );
  });
});

test('no archive directory yields no duplicates and a missing planDir yields no files', () => {
  withTempDir((root) => {
    assert.deepEqual(lintPlans({ cwd: root, planDir: 'docs/plan' }), { files: [] });
    write(root, 'docs/plan/a-plan.md', ENGLISH_PLAN);
    const { files } = lintPlans({ cwd: root, planDir: 'docs/plan' });
    assert.deepEqual(files[0].duplicates, []);
  });
});

test('directory mode lints a legacy-numbered plan and a non-plan README like any file', () => {
  withTempDir((root) => {
    write(root, 'docs/plan/0042-widget.md', GERMAN_PLAN);
    write(root, 'docs/plan/README.md', '# Plans\n\nThis directory holds the plans.\n');
    const { files } = lintPlans({ cwd: root, planDir: 'docs/plan' });
    assert.deepEqual(
      files.map((file) => file.path),
      ['docs/plan/0042-widget.md', 'docs/plan/README.md'],
    );
    assert.equal(files[0].status, 'implemented');
    assert.equal(files[0].title, '0042: Widget ergänzen');
    assert.deepEqual(files[1], {
      path: 'docs/plan/README.md',
      status: 'unclear',
      statusReason: 'missing',
      language: 'unknown',
      openPoints: null,
      acceptanceCriteria: 'missing',
      placeholders: [],
      duplicates: [],
      title: 'Plans',
      workflow: null,
      docCategory: null,
      targetPath: null,
      conceptPackage: null,
      conceptPackageError: null,
      baseBranch: null,
      baseBranchError: null,
      issue: null,
      externalIssue: null,
      issueHeaderError: null,
    });
  });
});

test('a files entry that does not exist fails with NOT_FOUND and exit 1', () => {
  withTempDir((root) => {
    mkdirSync(join(root, 'docs/plan'), { recursive: true });
    const envelope = executeOperation('lint', {
      cwd: root,
      planDir: 'docs/plan',
      files: ['docs/plan/missing.md'],
    });
    assert.equal(envelope.error.code, 'NOT_FOUND');
    assert.equal(exitCodeFor(envelope), 1);
  });
});

// --- CLI ---------------------------------------------------------------------------------------

test('the CLI writes one success envelope for a valid input', () => {
  withTempDir((root) => {
    write(root, 'docs/plan/a-plan.md', ENGLISH_PLAN);
    const { status, envelope, stdout } = runCli(
      ['lint'],
      JSON.stringify({ cwd: root, planDir: 'docs/plan' }),
    );
    assert.equal(status, 0);
    assert.ok(stdout.endsWith('}\n'));
    assert.deepEqual(Object.keys(envelope), ['ok', 'operation', 'data']);
    assert.equal(envelope.ok, true);
    assert.equal(envelope.operation, 'lint');
    assert.equal(envelope.data.files.length, 1);
    assert.equal(envelope.data.files[0].status, 'open');
  });
});

test('the CLI refuses invalid payloads with INVALID_PAYLOAD and exit 2', () => {
  withTempDir((root) => {
    const cases = [
      [['lint'], 'not json'],
      [['lint'], '[]'],
      [['lint'], '"text"'],
      [['bogus'], JSON.stringify({ cwd: root, planDir: 'docs/plan' })],
      [['lint'], JSON.stringify({ cwd: root })],
      [['lint'], JSON.stringify({ cwd: root, planDir: 'docs/plan', extra: true })],
    ];
    for (const [args, input] of cases) {
      const { status, envelope } = runCli(args, input);
      assert.equal(status, 2, `${args} ${input}`);
      assert.equal(envelope.ok, false);
      assert.equal(envelope.error.code, 'INVALID_PAYLOAD', `${args} ${input}`);
      assert.equal(typeof envelope.error.message, 'string');
    }
  });
});

test('the CLI answers an unknown or absent operation with a null operation and exit 2', () => {
  withTempDir((root) => {
    for (const args of [['bogus'], []]) {
      const { status, envelope } = runCli(
        args,
        JSON.stringify({ cwd: root, planDir: 'docs/plan' }),
      );
      assert.equal(status, 2, `${args}`);
      assert.deepEqual(Object.keys(envelope), ['ok', 'operation', 'error']);
      assert.equal(envelope.ok, false);
      assert.equal(envelope.operation, null, `${args}`);
      assert.equal(envelope.error.code, 'INVALID_PAYLOAD');
    }
  });
});

test('the CLI refuses a relative or nonexistent cwd with INVALID_CWD and exit 2', () => {
  withTempDir((root) => {
    for (const cwd of ['relative/dir', join(root, 'does-not-exist')]) {
      const { status, envelope } = runCli(['lint'], JSON.stringify({ cwd, planDir: 'docs/plan' }));
      assert.equal(status, 2);
      assert.equal(envelope.operation, 'lint');
      assert.equal(envelope.error.code, 'INVALID_CWD');
    }
  });
});

test('the CLI refuses unsafe files entries with UNSAFE_PATH and exit 3', () => {
  withTempDir((root) => {
    const repo = join(root, 'repo');
    write(repo, 'docs/plan/a-plan.md', ENGLISH_PLAN);
    write(repo, 'docs/other/b-plan.md', ENGLISH_PLAN);
    write(repo, 'docs/plan/nested/c-plan.md', ENGLISH_PLAN);
    write(root, 'outside/escape.md', ENGLISH_PLAN);
    symlinkSync(join(root, 'outside/escape.md'), join(repo, 'docs/plan/escape.md'));
    const cases = [
      'docs/other/b-plan.md',
      'docs/plan/nested/c-plan.md',
      'docs/plan/../plan/a-plan.md',
      '../outside/escape.md',
      'docs/plan/escape.md',
      join(repo, 'docs/plan/a-plan.md'),
    ];
    for (const entry of cases) {
      const { status, envelope } = runCli(
        ['lint'],
        JSON.stringify({ cwd: repo, planDir: 'docs/plan', files: [entry] }),
      );
      assert.equal(status, 3, entry);
      assert.equal(envelope.error.code, 'UNSAFE_PATH', entry);
    }
  });
});

test('the CLI refuses a planDir that escapes cwd with UNSAFE_PATH', () => {
  withTempDir((root) => {
    const repo = join(root, 'repo');
    write(root, 'outside/plans/a-plan.md', ENGLISH_PLAN);
    mkdirSync(join(repo, 'docs'), { recursive: true });
    symlinkSync(join(root, 'outside/plans'), join(repo, 'docs/plan'));
    for (const planDir of ['docs/plan', '../outside/plans', join(root, 'outside/plans')]) {
      const { status, envelope } = runCli(['lint'], JSON.stringify({ cwd: repo, planDir }));
      assert.equal(status, 3, planDir);
      assert.equal(envelope.error.code, 'UNSAFE_PATH', planDir);
    }
  });
});

test('a top-level symlink is not linted in directory mode', () => {
  withTempDir((root) => {
    const repo = join(root, 'repo');
    write(repo, 'docs/plan/a-plan.md', ENGLISH_PLAN);
    write(root, 'outside/escape.md', ENGLISH_PLAN);
    symlinkSync(join(root, 'outside/escape.md'), join(repo, 'docs/plan/escape.md'));
    const { files } = lintPlans({ cwd: repo, planDir: 'docs/plan' });
    assert.deepEqual(
      files.map((file) => file.path),
      ['docs/plan/a-plan.md'],
    );
  });
});

// --- Review incorporation: parsing -------------------------------------------------------------

test('an unclosed fence opener is content and does not hide later sections', () => {
  const text = `# Plan

**Plan status:** Not implemented

## Validation plan

\`\`\`sh
pnpm test

## Open points

- Decide the DB.
`;
  const result = classifyPlanText(text);
  assert.equal(result.openPoints, 1);
  assert.equal(result.status, 'open');
  // After an unclosed opener, a later closed fence still hides its content.
  assert.equal(
    classifyPlanText(
      '```sh\nunclosed\n\n~~~\n**Plan status:** Implemented\n~~~\n**Plan status:** Not implemented\n',
    ).status,
    'open',
  );
});

test('headings indented up to three spaces start and end sections and give the title', () => {
  assert.equal(
    classifyPlanText('## Acceptance criteria\n\n ## Next\n\n- Not a criterion.\n')
      .acceptanceCriteria,
    'empty',
  );
  assert.equal(classifyPlanText('# Plan\n\n ## Open points\n\n- Decide.\n').openPoints, 1);
  assert.equal(classifyPlanText('   ## Offene Punkte\n\n- Keine offenen Punkte.\n').openPoints, 0);
  assert.equal(classifyPlanText('  # Indented title\n').title, 'Indented title');
  // Four spaces make indented code, which is no heading.
  assert.equal(classifyPlanText('    ## Open points\n\n- Decide.\n').openPoints, null);
  // Status lines keep the column-0 rule.
  assert.equal(classifyPlanText(' **Plan status:** Implemented\n').statusReason, 'missing');
});

test('the status label takes exactly one space before its value', () => {
  for (const line of ['**Plan status:**Implemented', '**Plan status:**  Implemented']) {
    const result = classifyPlanText(`${line}\n`);
    assert.deepEqual([result.status, result.statusReason], ['unclear', 'invalid-value'], line);
  }
  assert.equal(classifyPlanText('**Planungsstatus:**\tUmgesetzt\n').statusReason, 'invalid-value');
  assert.equal(classifyPlanText('**Plan status:**\n').statusReason, 'invalid-value');
  assert.equal(classifyPlanText('**Plan status:** Implemented \t\n').status, 'implemented');
});

test('placeholder tokens inside inline code spans are quoted, not leftovers', () => {
  const quoted = classifyPlanText('Replace the `[Title]` token and ``[planned change]`` too.\n');
  assert.deepEqual(quoted.placeholders, []);
  // Only the unquoted occurrence is flagged; an unmatched backtick opens no span.
  assert.deepEqual(classifyPlanText('`[Title]` and [Title] and ` [Title]\n').placeholders, [
    { token: '[Title]', line: 1 },
    { token: '[Title]', line: 1 },
  ]);
  const quotedCriterion = classifyPlanText(
    '## Acceptance criteria\n\n- [ ] `[measurable criterion]`\n',
  );
  assert.equal(quotedCriterion.acceptanceCriteria, 'present');
  assert.deepEqual(quotedCriterion.placeholders, []);
});

test('the legacy title-case acceptance-criteria heading is recognized as English', () => {
  const result = classifyPlanText('## Acceptance Criteria\n\n- [ ] It works.\n');
  assert.equal(result.acceptanceCriteria, 'present');
  assert.equal(result.language, 'en');
  assert.equal(
    classifyPlanText('## Acceptance Criteria\n\n- [ ] [measurable criterion]\n').acceptanceCriteria,
    'empty',
  );
});

// --- Review incorporation: paths and reads -----------------------------------------------------

test('a NUL byte in cwd, planDir, or a files entry is INVALID_PAYLOAD without echoing it', () => {
  withTempDir((root) => {
    const cases = [
      { cwd: `${root}/x\0y`, planDir: 'docs/plan' },
      { cwd: root, planDir: 'docs/\0plan' },
      { cwd: root, planDir: 'docs/plan', files: ['docs/plan/a.md', 'docs/plan/\0b.md'] },
    ];
    for (const input of cases) {
      const envelope = executeOperation('lint', input);
      assert.equal(envelope.error.code, 'INVALID_PAYLOAD', JSON.stringify(input));
      assert.equal(exitCodeFor(envelope), 2);
      assert.ok(!envelope.error.message.includes('\0'));
    }
  });
});

test('planDir resolution separates an absent directory from a broken one', () => {
  withTempDir((root) => {
    write(root, 'README.md', '# Readme\n');
    // Truly absent: no plans.
    assert.deepEqual(lintPlans({ cwd: root, planDir: 'docs/plan' }), { files: [] });
    const cases = [
      ['README.md/plan', 'a non-directory ancestor'],
      ['README.md', 'a regular file'],
      ['docs/dangling', 'a dangling symlink'],
      ['gone/plan', 'a dangling symlink ancestor'],
    ];
    mkdirSync(join(root, 'docs'), { recursive: true });
    symlinkSync(join(root, 'missing-target'), join(root, 'docs/dangling'));
    symlinkSync(join(root, 'missing-target'), join(root, 'gone'));
    for (const [planDir, label] of cases) {
      const envelope = executeOperation('lint', { cwd: root, planDir });
      assert.equal(envelope.error?.code, 'NOT_FOUND', label);
      assert.equal(exitCodeFor(envelope), 1, label);
    }
  });
});

test('a planDir symlink that resolves inside cwd is allowed', () => {
  withTempDir((root) => {
    write(root, 'real/plans/a-plan.md', ENGLISH_PLAN);
    write(root, 'real/plans/archive/a-plan.md', ENGLISH_PLAN);
    mkdirSync(join(root, 'docs'), { recursive: true });
    symlinkSync(join(root, 'real/plans'), join(root, 'docs/plan'));
    const { files } = lintPlans({ cwd: root, planDir: 'docs/plan' });
    assert.deepEqual(
      files.map((file) => [file.path, file.status, file.duplicates]),
      [['docs/plan/a-plan.md', 'open', ['docs/plan/archive/a-plan.md']]],
    );
    const explicit = lintPlans({
      cwd: root,
      planDir: 'docs/plan',
      files: ['docs/plan/archive/a-plan.md'],
    });
    assert.deepEqual(explicit.files[0].duplicates, ['docs/plan/a-plan.md']);
  });
});

function recordingFs(overrides = {}) {
  const calls = { open: [], read: [], readdir: [], close: 0 };
  const fs = {
    ...nodeFs,
    openSync: (target, flags) => {
      calls.open.push(target);
      return nodeFs.openSync(target, flags);
    },
    readFileSync: (target, options) => {
      calls.read.push(target);
      return nodeFs.readFileSync(target, options);
    },
    readdirSync: (target, options) => {
      calls.readdir.push(target);
      return nodeFs.readdirSync(target, options);
    },
    closeSync: (descriptor) => {
      calls.close += 1;
      return nodeFs.closeSync(descriptor);
    },
    ...overrides,
  };
  return { fs, calls };
}

test('an archive symlink that escapes cwd yields no duplicate and no read outside', () => {
  withTempDir((root) => {
    const repo = join(root, 'repo');
    write(repo, 'docs/plan/a-plan.md', ENGLISH_PLAN);
    write(root, 'outside/archive/a-plan.md', ENGLISH_PLAN);
    symlinkSync(join(root, 'outside/archive'), join(repo, 'docs/plan/archive'));
    const { fs, calls } = recordingFs();
    const { files } = lintPlans({ cwd: repo, planDir: 'docs/plan' }, { fs });
    assert.deepEqual(files[0].duplicates, []);
    const outside = join(root, 'outside');
    for (const target of [...calls.open, ...calls.read, ...calls.readdir]) {
      assert.ok(typeof target !== 'string' || !target.startsWith(outside), String(target));
    }
    const envelope = executeOperation('lint', {
      cwd: repo,
      planDir: 'docs/plan',
      files: ['docs/plan/archive/a-plan.md'],
    });
    assert.equal(envelope.error.code, 'UNSAFE_PATH');
  });
});

test('each plan is read through one checked descriptor that is always closed', () => {
  withTempDir((root) => {
    write(root, 'docs/plan/a-plan.md', ENGLISH_PLAN);
    const { fs, calls } = recordingFs();
    const { files } = lintPlans({ cwd: root, planDir: 'docs/plan' }, { fs });
    assert.equal(files[0].status, 'open');
    assert.deepEqual(calls.open, [join(root, 'docs/plan/a-plan.md')]);
    assert.equal(calls.read.length, 1);
    assert.equal(typeof calls.read[0], 'number');
    assert.equal(calls.close, 1);

    const swaps = {
      'another inode': (stat) => ({ ...stat, isFile: () => true, ino: stat.ino + 1 }),
      'another device': (stat) => ({ ...stat, isFile: () => true, dev: stat.dev + 1 }),
      'a non-regular file': (stat) => ({ ...stat, isFile: () => false }),
    };
    for (const [label, swap] of Object.entries(swaps)) {
      for (const input of [
        { cwd: root, planDir: 'docs/plan' },
        { cwd: root, planDir: 'docs/plan', files: ['docs/plan/a-plan.md'] },
      ]) {
        const swapped = recordingFs({
          fstatSync: (descriptor) => swap(nodeFs.fstatSync(descriptor)),
        });
        const envelope = executeOperation('lint', input, { fs: swapped.fs });
        assert.equal(envelope.error?.code, 'UNSAFE_PATH', label);
        assert.equal(exitCodeFor(envelope), 3, label);
        assert.equal(swapped.calls.read.length, 0, label);
        assert.equal(swapped.calls.close, 1, label);
      }
    }

    const looped = recordingFs({
      openSync: () => {
        throw Object.assign(new Error('symlink at the last component'), { code: 'ELOOP' });
      },
    });
    const envelope = executeOperation('lint', { cwd: root, planDir: 'docs/plan' }, looped);
    assert.equal(envelope.error.code, 'UNSAFE_PATH');
  });
});

test('main() answers an unexpected failure with one INTERNAL envelope line and exit 1', async () => {
  await withTempDirAsync(async (root) => {
    mkdirSync(join(root, 'docs/plan'), { recursive: true });
    const stdout = [];
    const stderr = [];
    let exitCode;
    const envelope = await main(['lint'], {
      input: { cwd: root, planDir: 'docs/plan' },
      deps: {
        fs: {
          ...nodeFs,
          readdirSync: () => {
            throw new Error('disk on fire');
          },
        },
      },
      stdout: { write: (chunk) => stdout.push(chunk) },
      stderr: { write: (chunk) => stderr.push(chunk) },
      setExitCode: (code) => {
        exitCode = code;
      },
    });
    assert.equal(exitCode, 1);
    assert.equal(stdout.length, 1);
    assert.ok(stdout[0].endsWith('}\n'));
    assert.equal(stdout[0].split('\n').filter(Boolean).length, 1);
    assert.deepEqual(JSON.parse(stdout[0]), {
      ok: false,
      operation: 'lint',
      error: { code: 'INTERNAL', message: 'disk on fire' },
    });
    assert.deepEqual(envelope, JSON.parse(stdout[0]));
    assert.equal(stderr.join(''), 'INTERNAL: disk on fire\n');
  });
});

test('main() rejects an unknown operation without waiting on stdin', async () => {
  // Invariant: `plan-lint.mjs --help` from a terminal answers at once instead of blocking on an
  // open stdin, because the operation is validated before any input is read.
  const { PassThrough } = await import('node:stream');
  const neverEnding = new PassThrough();
  const stdout = [];
  let exitCode;
  const envelope = await main(['--help'], {
    stdin: neverEnding,
    stdout: { write: (chunk) => stdout.push(chunk) },
    stderr: { write: () => {} },
    setExitCode: (code) => {
      exitCode = code;
    },
  });
  neverEnding.destroy();
  assert.equal(exitCode, 2);
  assert.equal(envelope.ok, false);
  assert.equal(envelope.error.code, 'INVALID_PAYLOAD');
  assert.equal(stdout.length, 1);
});

test('publication-metadata binds one canonical file to review metadata and its Git blob', async () => {
  await withTempDirAsync(async (root) => {
    const plan = write(root, 'docs/plan/2026-10-19-issue-12-plan.md', `${ENGLISH_PLAN}\n`);
    const runner = async ({ executable, args }) => {
      assert.equal(executable, 'git');
      assert.deepEqual(args, ['rev-parse', '--show-object-format']);
      return { status: 0, stdout: 'sha1\n', stderr: '' };
    };
    const envelope = await executeOperation(
      'publication-metadata',
      { cwd: root, planDir: 'docs/plan', files: ['docs/plan/2026-10-19-issue-12-plan.md'] },
      { runner },
    );
    assert.equal(envelope.ok, true, JSON.stringify(envelope));
    const expectedBlob = createHash('sha1')
      .update(Buffer.from(`blob ${Buffer.byteLength(`${ENGLISH_PLAN}\n`)}\0`))
      .update(Buffer.from(`${ENGLISH_PLAN}\n`))
      .digest('hex');
    assert.deepEqual(envelope.data, {
      planFile: 'docs/plan/2026-10-19-issue-12-plan.md',
      blobOid: expectedBlob,
      reviewResult: 'approved',
      openPointCount: 0,
    });
    assert.equal(plan.endsWith('.md'), true);
  });
});

// Characterization of the unchanged lint for the single review-result line rule (issue #733):
// duplicate result lines are rejected, the prescribed history form is accepted.
const EN_HISTORY_PLAN = ENGLISH_PLAN.replace(
  '## Open points',
  `### Review history (2026-11-20, plan-review)

Result at that time: Revision required

#### Summary

Earlier pass.

#### Findings

- An earlier finding.

## Open points`,
);

const DE_OPEN_PLAN = GERMAN_PLAN.replace('Umgesetzt', 'Nicht umgesetzt').replace(
  '**Ergebnis:** Freigegeben\n',
  `**Ergebnis:** Freigegeben

### Zusammenfassung

### Befunde

- Keine Befunde.

### Review-Verlauf (2026-11-20, plan-review)

Ergebnis damals: Überarbeitung nötig

#### Zusammenfassung

Früherer Durchgang.

#### Befunde

- Ein früherer Befund.
`,
);

test('a plan with two result lines in one plan-review section has no review result and fails publication metadata', async () => {
  const duplicated = ENGLISH_PLAN.replace(
    '## Open points',
    `### Deep review (2026-11-20)

**Result:** Revision required

## Open points`,
  );
  assert.notEqual(duplicated, ENGLISH_PLAN);
  assert.equal(classifyPlanText(duplicated).reviewResult, null);
  await withTempDirAsync(async (root) => {
    write(root, 'docs/plan/dup.md', duplicated);
    const envelope = await executeOperation(
      'publication-metadata',
      { cwd: root, planDir: 'docs/plan', files: ['docs/plan/dup.md'] },
      { runner: async () => ({ status: 0, stdout: 'sha1\n', stderr: '' }) },
    );
    assert.equal(envelope.ok, false);
    assert.equal(envelope.error.code, 'PUBLICATION_METADATA_INVALID');
  });
});

test('one current English result line plus a result-free history subsection is accepted', async () => {
  assert.notEqual(EN_HISTORY_PLAN, ENGLISH_PLAN);
  const classified = classifyPlanText(EN_HISTORY_PLAN);
  assert.equal(classified.reviewResult, 'approved');
  assert.equal(classified.language, 'en');
  await withTempDirAsync(async (root) => {
    write(root, 'docs/plan/history.md', EN_HISTORY_PLAN);
    const envelope = await executeOperation(
      'publication-metadata',
      { cwd: root, planDir: 'docs/plan', files: ['docs/plan/history.md'] },
      { runner: async () => ({ status: 0, stdout: 'sha1\n', stderr: '' }) },
    );
    assert.equal(envelope.ok, true, JSON.stringify(envelope));
    assert.equal(envelope.data.reviewResult, 'approved');
  });
});

test('one current German result line plus a result-free Review-Verlauf subsection is accepted', async () => {
  assert.notEqual(DE_OPEN_PLAN, GERMAN_PLAN);
  const classified = classifyPlanText(DE_OPEN_PLAN);
  assert.equal(classified.reviewResult, 'approved');
  assert.equal(classified.language, 'de');
  await withTempDirAsync(async (root) => {
    write(root, 'docs/plan/verlauf.md', DE_OPEN_PLAN);
    const envelope = await executeOperation(
      'publication-metadata',
      {
        cwd: root,
        planDir: 'docs/plan',
        files: ['docs/plan/verlauf.md'],
        expectedLanguage: 'de',
      },
      { runner: async () => ({ status: 0, stdout: 'sha1\n', stderr: '' }) },
    );
    assert.equal(envelope.ok, true, JSON.stringify(envelope));
    assert.equal(envelope.data.reviewResult, 'approved');
  });
});

test('publication-metadata refuses ambiguous review/open-point metadata and multiple files', async () => {
  await withTempDirAsync(async (root) => {
    write(root, 'docs/plan/a.md', '# A\n\n**Plan status:** Not implemented\n');
    const runner = async () => ({ status: 0, stdout: 'sha1\n', stderr: '' });
    for (const input of [
      { cwd: root, planDir: 'docs/plan', files: ['docs/plan/a.md', 'docs/plan/a.md'] },
      { cwd: root, planDir: 'docs/plan', files: ['docs/plan/a.md'] },
    ]) {
      const envelope = await executeOperation('publication-metadata', input, { runner });
      assert.equal(envelope.ok, false);
      assert.equal(
        envelope.error.code,
        input.files.length === 2 ? 'INVALID_PAYLOAD' : 'PUBLICATION_METADATA_INVALID',
      );
    }
  });
});

test('publication-metadata fails closed for malformed bytes, unsafe paths, and noncanonical review/count metadata', async () => {
  await withTempDirAsync(async (root) => {
    const runner = async () => ({ status: 0, stdout: 'sha256\n', stderr: '' });
    const cases = [
      ['duplicate.md', `${ENGLISH_PLAN}\n**Result:** Approved\n`, 'PUBLICATION_METADATA_INVALID'],
      [
        'cross-language.md',
        `${ENGLISH_PLAN.replace('**Result:** Approved', '**Result:** Freigegeben')}\n`,
        'PUBLICATION_METADATA_INVALID',
      ],
      [
        'unknown-count.md',
        ENGLISH_PLAN.replace('## Open points\n\n- No open points.\n', ''),
        'PUBLICATION_METADATA_INVALID',
      ],
    ];
    for (const [name, content, code] of cases) {
      write(root, `docs/plan/${name}`, content);
      const envelope = await executeOperation(
        'publication-metadata',
        { cwd: root, planDir: 'docs/plan', files: [`docs/plan/${name}`] },
        { runner },
      );
      assert.equal(envelope.error.code, code, name);
    }
    writeFileSync(join(root, 'docs/plan/nul.md'), Buffer.from(`${ENGLISH_PLAN}\0`, 'utf8'));
    writeFileSync(join(root, 'docs/plan/invalid.md'), Buffer.from([0x23, 0x20, 0xff]));
    for (const name of ['nul.md', 'invalid.md']) {
      const envelope = await executeOperation(
        'publication-metadata',
        { cwd: root, planDir: 'docs/plan', files: [`docs/plan/${name}`] },
        { runner },
      );
      assert.equal(envelope.error.code, 'PUBLICATION_METADATA_INVALID', name);
    }
    const outside = write(root, 'outside.md', `${ENGLISH_PLAN}\n`);
    symlinkSync(outside, join(root, 'docs/plan/link.md'));
    const symlinked = await executeOperation(
      'publication-metadata',
      { cwd: root, planDir: 'docs/plan', files: ['docs/plan/link.md'] },
      { runner },
    );
    assert.equal(symlinked.error.code, 'UNSAFE_PATH');
  });
});

test('publication-metadata computes the same SHA-256 blob identity Git uses', async () => {
  await withTempDirAsync(async (root) => {
    const content = `${ENGLISH_PLAN}\n`;
    write(root, 'docs/plan/2026-10-19-issue-12-sha.md', content);
    const envelope = await executeOperation(
      'publication-metadata',
      { cwd: root, planDir: 'docs/plan', files: ['docs/plan/2026-10-19-issue-12-sha.md'] },
      { runner: async () => ({ status: 0, stdout: 'sha256\n', stderr: '' }) },
    );
    const expected = createHash('sha256')
      .update(Buffer.from(`blob ${Buffer.byteLength(content)}\0`))
      .update(Buffer.from(content))
      .digest('hex');
    assert.equal(envelope.ok, true, JSON.stringify(envelope));
    assert.equal(envelope.data.blobOid, expected);
    assert.equal(envelope.data.blobOid.length, 64);
  });
});

test('publication-metadata applies structural gates, expected language, and returns only bounded fields', async () => {
  await withTempDirAsync(async (root) => {
    const pathName = 'docs/plan/2026-10-19-issue-12-gates.md';
    write(root, pathName, `${ENGLISH_PLAN}\n`);
    const runner = async () => ({ status: 0, stdout: 'sha1\n', stderr: '' });
    const valid = await executeOperation(
      'publication-metadata',
      { cwd: root, planDir: 'docs/plan', files: [pathName], expectedLanguage: 'en' },
      { runner },
    );
    assert.equal(valid.ok, true, JSON.stringify(valid));
    assert.deepEqual(Object.keys(valid.data).sort(), [
      'blobOid',
      'openPointCount',
      'planFile',
      'reviewResult',
    ]);

    for (const [label, changed] of [
      [
        'bad status',
        `${ENGLISH_PLAN.replace('**Plan status:** Not implemented', '**Plan status:** Open')}\n`,
      ],
      [
        'missing acceptance',
        `${ENGLISH_PLAN.replace('## Acceptance criteria\n\n- [ ] The widget renders.\n\n', '')}\n`,
      ],
      [
        'placeholder',
        `${ENGLISH_PLAN.replace('Ship the widget.', '[Requirement, goal, and rationale for the workflow recommendation]')}\n`,
      ],
      [
        'missing workflow',
        `${ENGLISH_PLAN.replace('**Recommended workflow:** Feature (\`effective-flow build\`)\n', '')}\n`,
      ],
    ]) {
      write(root, pathName, changed);
      const refused = await executeOperation(
        'publication-metadata',
        { cwd: root, planDir: 'docs/plan', files: [pathName], expectedLanguage: 'en' },
        { runner },
      );
      assert.equal(refused.ok, false, label);
      assert.equal(refused.error.code, 'PUBLICATION_METADATA_INVALID', label);
    }

    write(root, pathName, `${ENGLISH_PLAN}\n`);
    for (const expectedLanguage of ['de', 'fr']) {
      const input = {
        cwd: root,
        planDir: 'docs/plan',
        files: [pathName],
        expectedLanguage,
      };
      const result = await executeOperation('publication-metadata', input, { runner });
      assert.equal(result.ok, false, expectedLanguage);
      assert.equal(
        result.error.code,
        expectedLanguage === 'fr' ? 'INVALID_PAYLOAD' : 'PUBLICATION_METADATA_INVALID',
        expectedLanguage,
      );
    }

    const lintWithExtra = executeOperation(
      'lint',
      { cwd: root, planDir: 'docs/plan', files: [pathName], expectedLanguage: 'en' },
      { runner },
    );
    assert.equal(lintWithExtra.ok, false);
    assert.equal(lintWithExtra.error.code, 'INVALID_PAYLOAD');
  });
});

test('optional bilingual outcome headings preserve legacy lint results without adding checkpoint state to the result schema', () => {
  for (const [plan, heading, fields] of [
    [
      ENGLISH_PLAN,
      'Outcome checkpoint',
      '**Primary source:** example/flow; original plan.\n**No-progress count:** unknown\n**Continuation decision:** Existing authority, one bounded proof.',
    ],
    [
      GERMAN_PLAN,
      'Ergebnis-Checkpoint',
      '**Primäre Quelle:** example/flow; ursprünglicher Plan.\n**Versuche ohne Fortschritt:** 2\n**Fortsetzungsentscheidung:** Neubewertung erforderlich.',
    ],
  ]) {
    const expected = classifyPlanText(plan);
    const checkpointPlan = plan.replace(
      /(## (?:Requirement|Anforderung)\n\n[^\n]+\n)/,
      `$1\n## ${heading}\n\n${fields}\n`,
    );
    assert.ok(checkpointPlan.includes(`## ${heading}`));
    assert.deepEqual(classifyPlanText(checkpointPlan), expected);
    // Heading projection is mechanical language detection; arbitrary checkpoint prose is not a new state parser.
    assert.deepEqual(
      classifyPlanText(`${plan}\n## ${heading}\n\nFree form evidence; not a JSON schema.\n`),
      expected,
    );
    const otherHeading =
      heading === 'Outcome checkpoint' ? 'Ergebnis-Checkpoint' : 'Outcome checkpoint';
    assert.equal(classifyPlanText(`${plan}\n## ${otherHeading}\n`).language, 'mixed');
    assert.equal(classifyPlanText(`## ${heading}\n`).language, expected.language);
  }
});

// Invariant: the optional `Standard workflow fit` and `New required dependencies` subsections are
// each accepted under their own plan language and a heading of the other language makes the plan
// mixed, which publication-metadata refuses as a language mismatch. No test iterates every mapping
// row, so each of these rows has its own proof. Regression case for the dependency row:
// sebastian-software/dalo#1050.
test('the optional planning subsection headings belong to their own plan language and a crossed heading is mixed', async () => {
  for (const [english, german] of [
    ['### Standard workflow fit', '### Standard-Workflow-Abgleich'],
    ['### New required dependencies', '### Neue Pflichtabhängigkeiten'],
  ]) {
    for (const [plan, own, other, language] of [
      [ENGLISH_PLAN, english, german, 'en'],
      // Publication accepts only a not-yet-implemented plan.
      [GERMAN_PLAN.replace('Umgesetzt', 'Nicht umgesetzt'), german, english, 'de'],
    ]) {
      // The subsection sits in the implementation details, before the acceptance criteria.
      const anchor = language === 'en' ? '## Acceptance criteria' : '## Akzeptanzkriterien';
      const withHeading = (heading) =>
        plan.replace(
          anchor,
          `${heading}\n\n- Criterion: covered, see the tool guide.\n\n${anchor}`,
        );
      const withOwn = withHeading(own);
      const withOther = withHeading(other);
      assert.notEqual(withOwn, plan);
      assert.deepEqual(classifyPlanText(withOwn), classifyPlanText(plan), own);
      assert.equal(classifyPlanText(withOwn).language, language, own);
      assert.equal(classifyPlanText(withOther).language, 'mixed', other);
      // A fenced heading is example text and never decides the language.
      assert.equal(classifyPlanText(`${plan}\n\`\`\`\n${other}\n\`\`\`\n`).language, language);

      await withTempDirAsync(async (root) => {
        const runner = async () => ({ status: 0, stdout: 'sha1\n', stderr: '' });
        for (const [content, accepted] of [
          [withOwn, true],
          [withOther, false],
        ]) {
          write(root, 'docs/plan/subsection.md', content);
          const result = await executeOperation(
            'publication-metadata',
            {
              cwd: root,
              planDir: 'docs/plan',
              files: ['docs/plan/subsection.md'],
              expectedLanguage: language,
            },
            { runner },
          );
          assert.equal(result.ok, accepted, `${own}: ${JSON.stringify(result)}`);
          if (!accepted) assert.equal(result.error.code, 'PUBLICATION_METADATA_INVALID');
        }
      });
    }
  }
});

test('checkpoint-bearing plans use the unchanged closed lint CLI input and output contracts', () => {
  withTempDir((root) => {
    const relative = 'docs/plan/checkpoint.md';
    write(root, relative, `${ENGLISH_PLAN}\n## Outcome checkpoint\n\n**No-progress count:** 2\n`);
    const input = { cwd: root, planDir: 'docs/plan', files: [relative] };
    const accepted = runCli(['lint'], JSON.stringify(input));
    assert.equal(accepted.status, 0);
    assert.deepEqual(Object.keys(accepted.envelope), ['ok', 'operation', 'data']);
    assert.deepEqual(Object.keys(accepted.envelope.data.files[0]), [
      'path',
      'status',
      'statusReason',
      'language',
      'openPoints',
      'acceptanceCriteria',
      'placeholders',
      'duplicates',
      'title',
      'workflow',
      'docCategory',
      'targetPath',
      'conceptPackage',
      'conceptPackageError',
      'baseBranch',
      'baseBranchError',
      'issue',
      'externalIssue',
      'issueHeaderError',
    ]);
    for (const state of [
      { checkpoint: { noProgressCount: 2 } },
      { outcomeCheckpoint: true },
      { continuationDecision: 'continue' },
    ]) {
      const rejected = runCli(['lint'], JSON.stringify({ ...input, ...state }));
      assert.equal(rejected.status, 2);
      assert.equal(rejected.envelope.error.code, 'INVALID_PAYLOAD');
    }
  });
});

// The moved plan-file symbols and the newly exported resolvers behave exactly as they did inside
// their former modules: the mechanics helper imports them instead of copying the rules.
test('the moved unattended plan name and ref-path rule behave as before', async () => {
  const { UNATTENDED_PLAN_NAME, refPathProblem } =
    await import('../src/scripts/plan-lint-core.mjs');
  assert.match('2026-10-29-issue-12-fix-login.md', UNATTENDED_PLAN_NAME);
  assert.equal('2026-10-29-issue-12-fix-login.md'.match(UNATTENDED_PLAN_NAME)[1], '12');
  for (const name of [
    '2026-10-29-issue-0-x.md',
    '2026-10-29-issue-12-X.md',
    '2026-10-29-issue-12--x.md',
    '2026-10-29-issue-12-x-.md',
    'issue-12-x.md',
  ]) {
    assert.doesNotMatch(name, UNATTENDED_PLAN_NAME, name);
  }
  assert.equal(refPathProblem('team/x'), null);
  assert.equal(refPathProblem(''), 'empty');
  assert.equal(refPathProblem(7), 'empty');
  assert.equal(refPathProblem('a..b'), 'forbidden-character');
  assert.equal(refPathProblem('a b'), 'forbidden-character');
  assert.equal(refPathProblem('a@{b'), 'forbidden-character');
  assert.equal(refPathProblem('@'), 'forbidden-character');
  assert.equal(refPathProblem('a//b'), 'empty-segment');
  assert.equal(refPathProblem('a/.b'), 'dot-segment');
  assert.equal(refPathProblem('a/b.lock'), 'lock-suffix');
});

test('the exported plan resolvers keep their containment and reading contract', async (t) => {
  const { resolveRoots, resolveFileEntry, readPlanFile, listTopLevel, PlanLintError } =
    await import('../src/scripts/plan-lint-core.mjs');
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'plan-lint-test-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'docs', 'plan', 'archive'), { recursive: true });
  writeFileSync(join(cwd, 'docs', 'plan', 'a.md'), ENGLISH_PLAN);
  writeFileSync(join(cwd, 'docs', 'plan', 'archive', 'b.md'), ENGLISH_PLAN);
  const roots = resolveRoots({ cwd, planDir: 'docs/plan' }, nodeFs);
  assert.equal(roots.cwdReal, cwd);
  assert.equal(roots.planDirPosix, 'docs/plan');
  assert.equal(roots.planDirReal, join(cwd, 'docs', 'plan'));
  assert.equal(roots.archiveReal, join(cwd, 'docs', 'plan', 'archive'));
  const top = listTopLevel(roots, nodeFs);
  assert.deepEqual(
    top.map((file) => [file.path, file.location, file.name]),
    [['docs/plan/a.md', 'top', 'a.md']],
  );
  assert.equal(readPlanFile(top[0], nodeFs), ENGLISH_PLAN);
  const archived = resolveFileEntry('docs/plan/archive/b.md', roots, nodeFs);
  assert.equal(archived.location, 'archive');
  assert.throws(
    () => resolveFileEntry('docs/plan/missing.md', roots, nodeFs),
    (error) => error instanceof PlanLintError && error.code === 'NOT_FOUND',
  );
  assert.throws(
    () => resolveFileEntry('/abs/x.md', roots, nodeFs),
    (error) => error instanceof PlanLintError && error.code === 'UNSAFE_PATH',
  );
  assert.throws(
    () => resolveRoots({ cwd, planDir: '../x' }, nodeFs),
    (error) => error instanceof PlanLintError && error.code === 'UNSAFE_PATH',
  );
  const absent = resolveRoots({ cwd, planDir: 'nope/plan' }, nodeFs);
  assert.equal(absent.planDirReal, null);
  assert.deepEqual(listTopLevel(absent, nodeFs), []);
});

// Invariant: `planForgeFields` returns the raw H1, the Requirement summary and the workflow label
// from the plan prose, and nulls for whatever the plan lacks; pull-request text is derived from
// these fields alone.
const FORGE_HEAD = (workflow = '**Recommended workflow:** Feature (`effective-flow build`)') =>
  `# Name helper input fields\n\n**Plan status:** Not implemented\n${workflow}\n\n`;

test('planForgeFields: the first prose paragraph of the Requirement is the summary, joined on one line', () => {
  const text = `${FORGE_HEAD()}## Requirement\n\nFirst line of the paragraph\ncontinues here.\n\nSecond paragraph.\n\n## Acceptance criteria\n\n- [ ] done\n`;
  assert.deepEqual(planForgeFields(text), {
    title: 'Name helper input fields',
    summary: 'First line of the paragraph continues here.',
    workflow: 'Feature',
  });
});

test('planForgeFields: a Requirement made only of a list yields its first item, marker and task box removed', () => {
  for (const [list, expected] of [
    ['- first item\n- second item', 'first item'],
    ['* [ ] first task\n* second', 'first task'],
    ['1. numbered first\n2. numbered second', 'numbered first'],
    ['- wrapped item\n  continues\n- next', 'wrapped item continues'],
  ]) {
    const text = `${FORGE_HEAD()}## Requirement\n\n${list}\n`;
    assert.equal(planForgeFields(text).summary, expected, list);
  }
});

test('planForgeFields: a Requirement without prose or list yields a null summary', () => {
  for (const body of [
    '',
    '> only a quote\n',
    '| a | b |\n|---|---|\n| 1 | 2 |\n',
    '```\ncode only\n```\n',
    '    indented code\n',
  ]) {
    const text = `${FORGE_HEAD()}## Requirement\n\n${body}\n## Acceptance criteria\n\n- [ ] done\n`;
    assert.equal(planForgeFields(text).summary, null, JSON.stringify(body));
  }
  assert.equal(
    planForgeFields(`${FORGE_HEAD()}## Acceptance criteria\n\n- [ ] done\n`).summary,
    null,
  );
});

test('planForgeFields: fences, blockquotes and tables never become the summary paragraph', () => {
  const text = `${FORGE_HEAD()}## Requirement\n\n\`\`\`\nfenced text\n\`\`\`\n\n> quoted text\n\n| a | b |\n|---|---|\n\nThe real paragraph.\n`;
  assert.equal(planForgeFields(text).summary, 'The real paragraph.');
});

test('planForgeFields: a prose paragraph wins over an earlier list item', () => {
  const text = `${FORGE_HEAD()}## Requirement\n\n- list first\n\nProse after the list.\n`;
  assert.equal(planForgeFields(text).summary, 'Prose after the list.');
});

test('planForgeFields: the workflow label maps a skill-name span to its workflow word', () => {
  for (const [value, expected] of [
    ['Bugfix (`effective-flow fix`)', 'Bugfix'],
    ['`effective-flow fix`', 'Bugfix'],
    ['`effective-flow build`', 'Feature'],
    ['`/effective-flow refactor`', 'Refactoring'],
    ['`$effective-flow docs`', 'Documentation'],
    ['Refactoring', 'Refactoring'],
    ['`effective-flow plan`', null],
    ['something else', null],
  ]) {
    const text = `${FORGE_HEAD(`**Recommended workflow:** ${value}`)}## Requirement\n\nText.\n`;
    assert.equal(planForgeFields(text).workflow, expected, value);
  }
  const absent = `# Title\n\n## Requirement\n\nText.\n`;
  assert.deepEqual(planForgeFields(absent), { title: 'Title', summary: 'Text.', workflow: null });
});

test('planForgeFields: a plan without an H1 yields a null title', () => {
  assert.equal(planForgeFields('## Requirement\n\nText.\n').title, null);
});

// Invariant: the `**Issue:**` header classifier never throws, reads only the header block before
// the first `##` heading, and keeps the precedence `parseIssueHeader` always had: the first
// malformed line is `invalid` before any duplicate is considered. `pr-merged-plan-evidence` maps
// these results onto its rejection reasons, and `parseIssueHeader` throws on the two errors.
test('readIssueHeader: number, absence, invalid, ambiguous and invalid-before-ambiguous', () => {
  assert.deepEqual(readIssueHeader('# T\n\n**Issue:** #842\n\n## Req\n'), {
    issue: 842,
    error: null,
  });
  assert.deepEqual(readIssueHeader('# T\r\n**Issue:** #7 \r\n## Req\r\n'), {
    issue: 7,
    error: null,
  });
  assert.deepEqual(readIssueHeader('# T\n\n## Req\n\n**Issue:** #7\n'), {
    issue: null,
    error: null,
  });
  assert.deepEqual(readIssueHeader('# T\n'), { issue: null, error: null });
  assert.deepEqual(readIssueHeader(`# T\n**Issue:** #${Number.MAX_SAFE_INTEGER}\n`), {
    issue: Number.MAX_SAFE_INTEGER,
    error: null,
  });
  for (const malformed of ['#07', 'o/r#7', '7', '#7 extra', '#9007199254740993']) {
    assert.deepEqual(
      readIssueHeader(`# T\n**Issue:** ${malformed}\n`),
      { issue: null, error: 'invalid' },
      malformed,
    );
  }
  assert.deepEqual(readIssueHeader('# T\n**Issue:** #7\n**Issue:** #8\n## R\n'), {
    issue: null,
    error: 'ambiguous',
  });
  assert.deepEqual(readIssueHeader('# T\n**Issue:** #7\n**Issue:** #7\n'), {
    issue: null,
    error: 'ambiguous',
  });
  // A malformed line beside a valid duplicate is `invalid`, wherever the malformed line sits.
  assert.deepEqual(readIssueHeader('# T\n**Issue:** #7\n**Issue:** #7\n**Issue:** x\n'), {
    issue: null,
    error: 'invalid',
  });
  assert.deepEqual(readIssueHeader('# T\n**Issue:** x\n**Issue:** #7\n**Issue:** #8\n'), {
    issue: null,
    error: 'invalid',
  });
});

// Invariant: a section is found only under an exact mapped heading outside a code fence, and it
// ends at the next heading of level 1 or 2, so a fenced heading never opens a second section and a
// `###` subheading stays inside the section it belongs to.
test('planSectionsByMeaning: fence-aware, both languages, ends at the next level-1 or level-2 heading', () => {
  const text = [
    '# T',
    '',
    '## Test results',
    '',
    '- `pnpm agent:check`: passed',
    '### Details',
    'more',
    '```',
    '## Test results',
    '```',
    '## Next',
    'after',
    '## Testergebnisse',
    'zwei',
  ].join('\n');
  assert.deepEqual(planSectionsByMeaning(text, 'Test results'), [
    {
      heading: '## Test results',
      line: 3,
      body: [
        '',
        '- `pnpm agent:check`: passed',
        '### Details',
        'more',
        '```',
        '## Test results',
        '```',
      ],
    },
    { heading: '## Testergebnisse', line: 13, body: ['zwei'] },
  ]);
  assert.deepEqual(planSectionsByMeaning('# T\n```\n## Test results\n```\n', 'Test results'), []);
  assert.throws(() => planSectionsByMeaning('', 'No such row'), /lacks the row/);
});

// Invariant: the `Build completion` row maps `## Build completion` and `## Workflow-Abschluss` as
// one meaning, so a completion heading in the other language than the plan's labels classifies as
// mixed, exactly like any other mapped heading, and the section reader finds both spellings.
test('the Build completion mapping row classifies and reads both language spellings', () => {
  const row = PLAN_CONTRACT_MAPPING.find((entry) => entry.meaning === 'Build completion');
  assert.deepEqual(row, {
    meaning: 'Build completion',
    de: ['## Workflow-Abschluss'],
    en: ['## Build completion'],
  });
  assert.equal(classifyPlanText(`${ENGLISH_PLAN}\n## Build completion\n\nDone.\n`).language, 'en');
  assert.equal(
    classifyPlanText(`${ENGLISH_PLAN}\n## Workflow-Abschluss\n\nFertig.\n`).language,
    'mixed',
  );
  assert.equal(
    classifyPlanText(`${GERMAN_PLAN}\n## Workflow-Abschluss\n\nFertig.\n`).language,
    'de',
  );
  assert.equal(
    classifyPlanText(`${GERMAN_PLAN}\n## Build completion\n\nDone.\n`).language,
    'mixed',
  );
  const text = '# T\n\n## Build completion\n\nDone.\n\n## Workflow-Abschluss\nFertig.\n';
  assert.deepEqual(
    planSectionsByMeaning(text, 'Build completion').map((section) => section.heading),
    ['## Build completion', '## Workflow-Abschluss'],
  );
});

// --- Approval view -----------------------------------------------------------------------------
// Invariants protected: the leading approval view is a contract section with one English and one
// German heading that `plan-approval-core.mjs` reads through `planSectionsByMeaning`; it is
// optional, so a plan with or without it lints identically; and its unfilled template placeholder
// is reported like every other placeholder.

test('the Approval view row maps one English and one German heading', () => {
  const row = PLAN_CONTRACT_MAPPING.find((entry) => entry.meaning === 'Approval view');
  assert.deepEqual(row.en, ['## Approval view']);
  assert.deepEqual(row.de, ['## Freigabeansicht']);
  const placeholder = PLAN_PLACEHOLDERS.find((entry) => entry.placeholder === 'Approval view');
  assert.equal(
    placeholder.en,
    '[Intent, affected requirement IDs, non-goals, decisions, glossary changes, and risks]',
  );
  assert.equal(
    placeholder.de,
    '[Absicht, betroffene Anforderungs-IDs, Nicht-Ziele, Entscheidungen, Glossaränderungen und Risiken]',
  );
});

test('an unfilled Approval view placeholder is reported with its line in both languages', () => {
  const english = classifyPlanText(
    '# T\n\n## Approval view\n\n[Intent, affected requirement IDs, non-goals, decisions, glossary changes, and risks]\n\n## Requirement\n\nReal.\n',
  );
  assert.deepEqual(english.placeholders, [
    {
      token:
        '[Intent, affected requirement IDs, non-goals, decisions, glossary changes, and risks]',
      line: 5,
    },
  ]);
  const german = classifyPlanText(
    '# T\n\n## Freigabeansicht\n\n[Absicht, betroffene Anforderungs-IDs, Nicht-Ziele, Entscheidungen, Glossaränderungen und Risiken]\n',
  );
  assert.deepEqual(german.placeholders, [
    {
      token:
        '[Absicht, betroffene Anforderungs-IDs, Nicht-Ziele, Entscheidungen, Glossaränderungen und Risiken]',
      line: 5,
    },
  ]);
  const filled = classifyPlanText(
    '# T\n\n## Approval view\n\n**Intent:** Approve it.\n\n## Requirement\n\nReal.\n',
  );
  assert.deepEqual(filled.placeholders, []);
});

// Invariant: a draft from an older template still carries the old unfilled Approval view token;
// it stays a placeholder with its line and blocks publication exactly like the current token.
test('an unfilled old or new Approval view placeholder is reported and refused in both languages', () => {
  const cases = [
    {
      base: ENGLISH_PLAN,
      before: '## Requirement',
      heading: '## Approval view',
      tokens: [
        LEGACY_PLAN_PLACEHOLDERS[0].en,
        PLAN_PLACEHOLDERS.find((entry) => entry.placeholder === 'Approval view').en,
      ],
    },
    {
      base: DE_OPEN_PLAN,
      before: '## Anforderung',
      heading: '## Freigabeansicht',
      tokens: [
        LEGACY_PLAN_PLACEHOLDERS[0].de,
        PLAN_PLACEHOLDERS.find((entry) => entry.placeholder === 'Approval view').de,
      ],
    },
  ];
  for (const { base, before, heading, tokens } of cases) {
    assert.doesNotThrow(() => publicationMetadataFromText(base));
    for (const token of tokens) {
      const text = base.replace(before, `${heading}\n\n${token}\n\n${before}`);
      assert.notEqual(text, base);
      const line = text.split('\n').indexOf(token) + 1;
      assert.deepEqual(classifyPlanText(text).placeholders, [{ token, line }], token);
      assert.throws(
        () => publicationMetadataFromText(text),
        (error) => error.code === 'PUBLICATION_METADATA_INVALID',
        token,
      );
    }
  }
});

test('the legacy Approval view tokens stay outside the placeholder table', () => {
  const current = new Set(PLAN_PLACEHOLDERS.flatMap(({ de, en }) => [de, en]));
  assert.deepEqual(
    LEGACY_PLAN_PLACEHOLDERS.map(({ de, en }) => [de, en]),
    [
      [
        '[Absicht, betroffene Anforderungs-IDs, Nicht-Ziele, Entscheidungen und Risiken]',
        '[Intent, affected requirement IDs, non-goals, decisions, and risks]',
      ],
    ],
  );
  for (const { de, en } of LEGACY_PLAN_PLACEHOLDERS) {
    assert.ok(!current.has(de) && !current.has(en));
  }
  assert.ok(Object.isFrozen(LEGACY_PLAN_PLACEHOLDERS));
});

test('a plan with an Approval view section lints like the same plan without it', () => {
  const view = '## Approval view\n\n**Intent:** Ship the widget.\n\n- Risk: none.\n\n';
  const withView = ENGLISH_PLAN.replace('## Requirement', `${view}## Requirement`);
  assert.notEqual(withView, ENGLISH_PLAN);
  const keys = ['status', 'openPoints', 'acceptanceCriteria', 'placeholders', 'language', 'title'];
  const without = classifyPlanText(ENGLISH_PLAN);
  const having = classifyPlanText(withView);
  for (const key of keys) assert.deepEqual(having[key], without[key], key);
});

test('planSectionsByMeaning reads the Approval view: both headings, subheadings inside, fences ignored, ends at the next level-2 heading', () => {
  const text = [
    '# T',
    '',
    '## Approval view',
    '',
    '**Intent:** One.',
    '### Detail',
    'inside',
    '```',
    '## Approval view',
    '```',
    '## Requirement',
    'after',
    '## Freigabeansicht',
    'zwei',
  ].join('\n');
  assert.deepEqual(planSectionsByMeaning(text, 'Approval view'), [
    {
      heading: '## Approval view',
      line: 3,
      body: ['', '**Intent:** One.', '### Detail', 'inside', '```', '## Approval view', '```'],
    },
    { heading: '## Freigabeansicht', line: 13, body: ['zwei'] },
  ]);
  assert.deepEqual(planSectionsByMeaning('# T\n\n## Requirement\n\nBody\n', 'Approval view'), []);
});

// Invariant: plan-lint reports a plan's requirement deltas structurally (count, operations, parse
// failures) under the quoted-data preamble and adds only the state of one capability-specs check;
// it judges no precondition, so an `add` of an ID the working tree already uses is no lint failure,
// and a delta-free directory keeps its output shape.
test('lint: a plan with requirement deltas carries the structural result and the spec check state only', async () => {
  const deltaSection = (heading) =>
    [
      '## Requirement deltas',
      '',
      `### ${heading}`,
      '',
      'Capability: billing',
      '',
      '```markdown',
      '## BILL-001: Taken',
      '',
      '### Scenario: S',
      '',
      '- WHEN a',
      '- THEN b',
      '```',
      '',
    ].join('\n');
  const withDeltas = (heading) =>
    ENGLISH_PLAN.replace('## Requirement\n', `${deltaSection(heading)}\n## Requirement\n`);
  await withTempDirAsync(async (root) => {
    const git = (...args) =>
      assert.equal(spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' }).status, 0);
    git('init', '--quiet');
    write(root, 'docs/plan/a-plan.md', withDeltas('add BILL-001'));
    write(root, 'docs/plan/b-plan.md', ENGLISH_PLAN);
    write(root, 'docs/plan/c-plan.md', withDeltas('replace BILL-001'));
    write(
      root,
      'docs/system/specs/billing.md',
      '# Billing\n\n## BILL-001: Taken\n\n### Scenario: S\n\n- WHEN a\n- THEN b\n',
    );
    const sync = lintPlans({ cwd: root, planDir: 'docs/plan' });
    assert.match(sync.preamble.join(' '), /requirementDeltas/);
    const [parsed, plain, malformed] = sync.files;
    assert.deepEqual(parsed.requirementDeltas, {
      count: 1,
      deltas: [{ operation: 'add', id: 'BILL-001', capability: 'billing' }],
      failures: [],
    });
    assert.equal(plain.requirementDeltas, undefined);
    assert.deepEqual(
      malformed.requirementDeltas.failures.map((entry) => entry.code),
      ['delta-invalid-block'],
    );

    const skipped = await executeOperation('lint', { cwd: root, planDir: 'docs/plan' }, {});
    assert.equal(skipped.data.files[0].requirementDeltas.specCheck, 'skipped');
    const checked = await executeOperation(
      'lint',
      { cwd: root, planDir: 'docs/plan' },
      { runner: createProcessRunner() },
    );
    assert.equal(checked.ok, true, JSON.stringify(checked.error));
    assert.equal(checked.data.files[0].requirementDeltas.specCheck, 'ok');
    assert.deepEqual(checked.data.files[0].requirementDeltas.failures, [], 'no precondition');
  });
  withTempDir((root) => {
    write(root, 'docs/plan/b-plan.md', ENGLISH_PLAN);
    const plainOnly = executeOperation('lint', { cwd: root, planDir: 'docs/plan' });
    assert.deepEqual(Object.keys(plainOnly.data), ['files']);
  });
});
