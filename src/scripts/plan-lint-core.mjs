// Deterministic plan-file linter: the mechanical half of the plan-file contract.
//
// The prose in `shared/plan-status.md` and `shared/plan-contract.md` stays normative. This module
// evaluates only what that prose makes mechanical — status lines, exact bilingual labels,
// open-point entries, acceptance-criteria presence, leftover template placeholders, and same-name
// files at the top level and in the archive — so a reader never has to count by eye. Judgment
// (measurable criteria, relevant assumptions) stays with the model.
//
// The bilingual mapping and the placeholder list are owned here and projected into marked tables
// in `shared/plan-contract.md`; a build guard fails on any drift between the two.

import nodeFs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { checkCapabilitySpecs } from './capability-specs-core.mjs';
// Only the pure structural parse: plan-lint never prechecks, applies or verifies a delta.
import {
  DELTA_DATA_PREAMBLE,
  DELTA_SECTION_MEANING,
  parseDeltaSections,
} from './requirement-deltas-parse-core.mjs';
import { fenceCloserLookup } from './system-state-forms-core.mjs';

export const PLAN_LINT_OPERATIONS = Object.freeze(['lint', 'publication-metadata']);

const EXIT_CODES = Object.freeze({
  INVALID_PAYLOAD: 2,
  INVALID_CWD: 2,
  UNSAFE_PATH: 3,
});

const PAYLOAD_KEYS = Object.freeze(['cwd', 'planDir', 'files']);

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

// One row per line of the canonical bilingual plan contract, in table order. Each language cell
// holds the code-span contents of that table cell: one element normally, two for the review
// result, whose cell lists the approved value and the alternative separated by ` / `.
export const PLAN_CONTRACT_MAPPING = deepFreeze([
  {
    meaning: 'Status, open',
    de: ['**Planungsstatus:** Nicht umgesetzt'],
    en: ['**Plan status:** Not implemented'],
  },
  {
    meaning: 'Status, completed',
    de: ['**Planungsstatus:** Umgesetzt'],
    en: ['**Plan status:** Implemented'],
  },
  { meaning: 'Source', de: ['**Quelle:**'], en: ['**Source:**'] },
  { meaning: 'Workflow', de: ['**Empfohlener Workflow:**'], en: ['**Recommended workflow:**'] },
  { meaning: 'Doc category', de: ['**Doku-Kategorie:**'], en: ['**Doc category:**'] },
  { meaning: 'Target path', de: ['**Ziel-Pfad:**'], en: ['**Target path:**'] },
  { meaning: 'Concept package', de: ['**Concept package:**'], en: ['**Concept package:**'] },
  { meaning: 'Base branch', de: ['**Basisbranch:**'], en: ['**Base branch:**'] },
  { meaning: 'Issue', de: ['**Issue:**'], en: ['**Issue:**'] },
  { meaning: 'External issue', de: ['**External issue:**'], en: ['**External issue:**'] },
  // The leading section a person approves (`shared/plan-approval.md`); `plan-approval-core.mjs`
  // reads it through `planSectionsByMeaning`. Optional: a plan without it lints as before.
  { meaning: 'Approval view', de: ['## Freigabeansicht'], en: ['## Approval view'] },
  { meaning: 'Requirement', de: ['## Anforderung'], en: ['## Requirement'] },
  { meaning: 'Outcome checkpoint', de: ['## Ergebnis-Checkpoint'], en: ['## Outcome checkpoint'] },
  {
    meaning: 'Architecture',
    de: ['## Architekturentscheidungen'],
    en: ['## Architecture decisions'],
  },
  { meaning: 'Affected files', de: ['## Betroffene Dateien'], en: ['## Affected files'] },
  // The plan's normative changes against the capability specs (`shared/requirement-deltas.md`);
  // `requirement-deltas-core.mjs` parses its body. Optional, like the approval view.
  {
    meaning: 'Requirement deltas',
    de: ['## Anforderungsdeltas'],
    en: ['## Requirement deltas'],
  },
  {
    meaning: 'Implementation',
    de: ['## Implementierungsdetails'],
    en: ['## Implementation details'],
  },
  { meaning: 'Approach', de: ['### Vorgehen'], en: ['### Approach'] },
  {
    meaning: 'Component structure',
    de: ['### Komponentenstruktur'],
    en: ['### Component structure'],
  },
  { meaning: 'State management', de: ['### Zustandsverwaltung'], en: ['### State management'] },
  { meaning: 'API integration', de: ['### API-Integration'], en: ['### API integration'] },
  { meaning: 'Styling approach', de: ['### Styling-Ansatz'], en: ['### Styling approach'] },
  { meaning: 'Accessibility', de: ['### Barrierefreiheit'], en: ['### Accessibility'] },
  { meaning: 'Edge cases', de: ['### Randfälle'], en: ['### Edge cases'] },
  {
    meaning: 'Workflow fit',
    de: ['### Standard-Workflow-Abgleich'],
    en: ['### Standard workflow fit'],
  },
  {
    meaning: 'New dependencies',
    de: ['### Neue Pflichtabhängigkeiten'],
    en: ['### New required dependencies'],
  },
  { meaning: 'Acceptance criteria', de: ['## Akzeptanzkriterien'], en: ['## Acceptance criteria'] },
  { meaning: 'Validation plan', de: ['## Validierungsplan'], en: ['## Validation plan'] },
  {
    meaning: 'Assumptions',
    de: ['## Annahmen und offene Punkte'],
    en: ['## Assumptions and open points'],
  },
  { meaning: 'Plan review', de: ['## Plan-Review'], en: ['## Plan review'] },
  {
    meaning: 'Review result',
    de: ['**Ergebnis:** Freigegeben', 'Überarbeitung nötig'],
    en: ['**Result:** Approved', 'Revision required'],
  },
  { meaning: 'Review summary', de: ['### Zusammenfassung'], en: ['### Summary'] },
  { meaning: 'Plan-review findings', de: ['### Befunde'], en: ['### Findings'] },
  { meaning: 'Open points', de: ['## Offene Punkte'], en: ['## Open points'] },
  { meaning: 'Empty open points', de: ['- Keine offenen Punkte.'], en: ['- No open points.'] },
  { meaning: 'Test results', de: ['## Testergebnisse'], en: ['## Test results'] },
  { meaning: 'Build completion', de: ['## Workflow-Abschluss'], en: ['## Build completion'] },
  { meaning: 'Review findings', de: ['## Review-Befunde'], en: ['## Review findings'] },
]);

// The former English spelling of the open-points heading. Readers keep recognizing it; writers
// never produce it, so it stays script-owned and outside the guarded mapping table.
export const LEGACY_OPEN_POINTS_HEADING = '## Open Points';

// The former title-case spelling of the English acceptance-criteria heading, kept on the same
// terms: recognized when reading, never written, and outside the guarded mapping table.
export const LEGACY_ACCEPTANCE_CRITERIA_HEADING = '## Acceptance Criteria';

// Template placeholder tokens of the `plan` Phase 3 template, in table order. A bracketed token
// is flagged wherever it occurs outside fenced code; the review-result alternatives value is not
// bracketed and is flagged only as the complete value of a review-result line.
export const PLAN_PLACEHOLDERS = deepFreeze([
  { placeholder: 'Title', de: '[Titel]', en: '[Title]' },
  {
    placeholder: 'Approval view',
    de: '[Absicht, betroffene Anforderungs-IDs, Nicht-Ziele, Entscheidungen, Glossaränderungen und Risiken]',
    en: '[Intent, affected requirement IDs, non-goals, decisions, glossary changes, and risks]',
  },
  {
    placeholder: 'Requirement',
    de: '[Anforderung, Ziel und Begründung der Workflow-Empfehlung]',
    en: '[Requirement, goal, and rationale for the workflow recommendation]',
  },
  {
    placeholder: 'Architecture decision',
    de: '[Entscheidung mit Begründung]',
    en: '[Decision with rationale]',
  },
  { placeholder: 'Affected file change', de: '[geplante Änderung]', en: '[planned change]' },
  {
    placeholder: 'Implementation step',
    de: '[konkreter Implementierungsschritt]',
    en: '[concrete implementation step]',
  },
  { placeholder: 'Optional subsection', de: '[Nur falls relevant]', en: '[Only if relevant]' },
  {
    placeholder: 'Edge case',
    de: '[Randfall und erwartetes Verhalten]',
    en: '[Edge case and expected behavior]',
  },
  {
    placeholder: 'Acceptance criterion',
    de: '[messbares Kriterium]',
    en: '[measurable criterion]',
  },
  {
    placeholder: 'Validation step',
    de: '[geplanter Test, geplante Prüfung oder manuelle Verifikation]',
    en: '[planned test, check, or manual verification]',
  },
  {
    placeholder: 'Assumption',
    de: '[Annahme oder bewusst dokumentierter offener Punkt]',
    en: '[Assumption or deliberately documented remaining point]',
  },
  {
    placeholder: 'Plan-review finding',
    de: '[Befund mit Bereich, Schweregrad, Problem und Anpassung]',
    en: '[Finding with area, severity, problem, and adjustment]',
  },
  {
    placeholder: 'Review result',
    de: 'Freigegeben / Überarbeitung nötig',
    en: 'Approved / Revision required',
  },
]);

// Former template placeholder tokens that a draft from an older template or installed skill can
// still carry unfilled. They feed the same bracket-placeholder detection as `PLAN_PLACEHOLDERS`
// but stay outside its one-to-one table projection; the build guard rejects them in the
// placeholder table and the template, so writers never produce them again.
export const LEGACY_PLAN_PLACEHOLDERS = deepFreeze([
  {
    placeholder: 'Approval view',
    de: '[Absicht, betroffene Anforderungs-IDs, Nicht-Ziele, Entscheidungen und Risiken]',
    en: '[Intent, affected requirement IDs, non-goals, decisions, and risks]',
  },
]);

// The unattended plan file name, `YYYY-MM-DD-issue-<N>-<slug>.md`, with the plan-numbering slug
// alphabet. Owned here with the rest of the plan-file contract; `plan-publication-core` and the
// mechanics helper import it.
export const UNATTENDED_PLAN_NAME =
  /^\d{4}-\d{2}-\d{2}-issue-([1-9]\d*)-[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.md$/;

// The plan-file size bound. Owned here with the plan-file contract; `plan-publication-core`
// re-exports it and the mechanics helper bounds a head-commit plan blob with it.
export const MAX_PLAN_BYTES = 512 * 1024;

// In-process ref-name rule for a branch prefix or a branch name: no empty segment (so no leading,
// trailing or doubled `/`), no segment starting or ending with `.`, no `..`, no `.lock` segment
// suffix, no `@{`, and no control, space or `~^:?*[\` character. `git check-ref-format` stays the
// authority; this rule only keeps an unsafe name from reaching any command.
const REF_FORBIDDEN = /[\u0000- \u007f~^:?*[\\]/;

export function refPathProblem(value) {
  if (typeof value !== 'string' || value === '') return 'empty';
  if (REF_FORBIDDEN.test(value) || value.includes('..') || value.includes('@{') || value === '@') {
    return 'forbidden-character';
  }
  for (const segment of value.split('/')) {
    if (segment === '') return 'empty-segment';
    if (segment.startsWith('.') || segment.endsWith('.')) return 'dot-segment';
    if (segment.endsWith('.lock')) return 'lock-suffix';
  }
  return null;
}

export class PlanLintError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PlanLintError';
    this.code = code;
  }
}

function fail(code, message) {
  throw new PlanLintError(code, message);
}

// ---------------------------------------------------------------------------------------------
// Contract vocabulary derived from the owned constants

const FIELD_CELL = /^(\*\*[^*\n]+:\*\*)(?:\s+(.*))?$/;
// An ATX heading may be indented up to three spaces; four make it indented code.
const HEADING_LINE = /^ {0,3}(#{1,6})(?:[ \t].*)?$/;

function mappingRow(meaning) {
  const row = PLAN_CONTRACT_MAPPING.find((entry) => entry.meaning === meaning);
  if (!row) throw new Error(`plan-lint mapping lacks the row "${meaning}"`);
  return row;
}

function fieldParts(cell) {
  const match = cell.match(FIELD_CELL);
  if (!match) throw new Error(`plan-lint mapping cell is not a field: ${cell}`);
  return { label: match[1], value: match[2] ?? '' };
}

// Every label a language contributes to detection: a field prefix, an exact heading, or an exact
// list item. Only the first code span of a cell carries a label; a second one is a value, which
// FIELD_VALUE_MATCHERS covers. Shared labels contribute no language evidence.
function languageMatchers(language) {
  const fields = new Set();
  const lines = new Set();
  for (const row of PLAN_CONTRACT_MAPPING) {
    const cell = row[language][0];
    const otherCell = row[language === 'de' ? 'en' : 'de'][0];
    const label = FIELD_CELL.test(cell) ? fieldParts(cell).label : cell;
    const otherLabel = FIELD_CELL.test(otherCell) ? fieldParts(otherCell).label : otherCell;
    if (label === otherLabel) continue;
    if (FIELD_CELL.test(cell)) fields.add(label);
    else lines.add(label);
  }
  if (language === 'en') {
    lines.add(LEGACY_OPEN_POINTS_HEADING);
    lines.add(LEGACY_ACCEPTANCE_CRITERIA_HEADING);
  }
  return { fields: [...fields], lines };
}

const LANGUAGE_MATCHERS = Object.freeze({ de: languageMatchers('de'), en: languageMatchers('en') });

// Every canonical field value a language contributes to detection, bound to the labels of its own
// row: the value half of a field cell plus each further code span of that cell. A value counts
// under either language's label, so a label of one language with a value of the other is mixed.
const FIELD_VALUE_MATCHERS = Object.freeze(
  PLAN_CONTRACT_MAPPING.flatMap((row) => {
    if (!FIELD_CELL.test(row.de[0]) || !FIELD_CELL.test(row.en[0])) return [];
    const valuesOf = ([cell, ...alternatives]) =>
      [fieldParts(cell).value, ...alternatives].filter((value) => value !== '');
    const values = { de: valuesOf(row.de), en: valuesOf(row.en) };
    if (values.de.length === 0 && values.en.length === 0) return [];
    return [{ labels: [fieldParts(row.de[0]).label, fieldParts(row.en[0]).label], values }];
  }),
);

// Per language: the status field label and its canonical values mapped to a status.
const STATUS_VALUES = (() => {
  const values = { de: { label: null, values: new Map() }, en: { label: null, values: new Map() } };
  for (const [meaning, status] of [
    ['Status, open', 'open'],
    ['Status, completed', 'implemented'],
  ]) {
    const row = mappingRow(meaning);
    for (const language of ['de', 'en']) {
      const { label, value } = fieldParts(row[language][0]);
      values[language].label = label;
      values[language].values.set(value, status);
    }
  }
  return values;
})();

const OPEN_POINTS_HEADINGS = new Set([
  ...mappingRow('Open points').de,
  ...mappingRow('Open points').en,
  LEGACY_OPEN_POINTS_HEADING,
]);
const EMPTY_OPEN_POINTS = new Set([
  ...mappingRow('Empty open points').de,
  ...mappingRow('Empty open points').en,
]);
const ACCEPTANCE_HEADINGS = new Set([
  ...mappingRow('Acceptance criteria').de,
  ...mappingRow('Acceptance criteria').en,
  LEGACY_ACCEPTANCE_CRITERIA_HEADING,
]);
const REVIEW_RESULT_LABELS = [
  fieldParts(mappingRow('Review result').de[0]).label,
  fieldParts(mappingRow('Review result').en[0]).label,
];
const HEADER_FIELD_LABELS = Object.freeze({
  workflow: mappingRow('Workflow'),
  docCategory: mappingRow('Doc category'),
  targetPath: mappingRow('Target path'),
});

const isBracketToken = (token) => token.startsWith('[') && token.endsWith(']');
const BRACKET_PLACEHOLDERS = [...PLAN_PLACEHOLDERS, ...LEGACY_PLAN_PLACEHOLDERS]
  .flatMap(({ de, en }) => [de, en])
  .filter(isBracketToken);
const VALUE_PLACEHOLDERS = PLAN_PLACEHOLDERS.flatMap(({ de, en }) => [de, en]).filter(
  (token) => !isBracketToken(token),
);

// ---------------------------------------------------------------------------------------------
// Markdown line inventory

export function normalizePlanText(text) {
  return String(text)
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n');
}

function fenceOpening(line) {
  const opening = line.match(/^ {0,3}(`{3,}(?!`)|~{3,}(?!~))(.*)$/);
  if (!opening || (opening[1][0] === '`' && opening[2].includes('`'))) return null;
  return { char: opening[1][0], length: opening[1].length };
}

const FENCE_CLOSING = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

function closesFence(line, fence) {
  const closing = line.match(FENCE_CLOSING);
  return Boolean(closing && closing[1][0] === fence.char && closing[1].length >= fence.length);
}

// Splits a document into lines and marks every line that belongs to a fenced code block,
// delimiters included. An opener without a closing fence is ordinary content rather than a fence
// to the end of the document: an unclosed fence must not hide a later status line or section.
export function inventoryLines(text) {
  const lines = normalizePlanText(text).split('\n');
  const hasCloser = fenceCloserLookup(lines, FENCE_CLOSING);
  let fence = null;
  return lines.map((line, index) => {
    const entry = { text: line, number: index + 1, inFence: true };
    if (fence !== null) {
      if (closesFence(line, fence)) fence = null;
      return entry;
    }
    const opening = fenceOpening(line);
    if (opening && hasCloser(index, opening.char, opening.length)) fence = opening;
    else entry.inFence = false;
    return entry;
  });
}

function headingLevel(entry) {
  if (entry.inFence) return null;
  const match = entry.text.match(HEADING_LINE);
  return match ? match[1].length : null;
}

// The comparable form of a line: a heading loses its up-to-three-space indent, and trailing
// whitespace is ignored.
function lineKey(entry) {
  const text = headingLevel(entry) === null ? entry.text : entry.text.replace(/^ {0,3}/, '');
  return text.trimEnd();
}

// Returns one `{ heading, line, entries }` per matching heading outside a fence, in document
// order: the heading in `lineKey` form, its 1-based line and the entries after it up to the next
// heading of level <= 2.
function sections(inventory, headings) {
  const result = [];
  for (let index = 0; index < inventory.length; index += 1) {
    const entry = inventory[index];
    if (entry.inFence || !headings.has(lineKey(entry))) continue;
    const entries = [];
    for (let cursor = index + 1; cursor < inventory.length; cursor += 1) {
      const level = headingLevel(inventory[cursor]);
      if (level !== null && level <= 2) break;
      entries.push(inventory[cursor]);
    }
    result.push({ heading: lineKey(entry), line: entry.number, entries });
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// Classification

// The header block of a plan: its lines outside fences (`outside`) before the first heading of
// level 2 or deeper.
function headerEntries(outside) {
  const end = outside.findIndex((entry) => /^ {0,3}#{2,6}(?:[ \t]|$)/.test(entry.text));
  return end === -1 ? outside : outside.slice(0, end);
}

function classifyStatus(outside) {
  const statusLines = outside.filter(
    (entry) =>
      entry.text.startsWith(STATUS_VALUES.de.label) ||
      entry.text.startsWith(STATUS_VALUES.en.label),
  );
  if (statusLines.length === 0) return { status: 'unclear', statusReason: 'missing' };
  if (statusLines.length > 1) return { status: 'unclear', statusReason: 'duplicate' };
  const [line] = statusLines;
  if (!headerEntries(outside).includes(line)) {
    return { status: 'unclear', statusReason: 'outside-header' };
  }
  const language = line.text.startsWith(STATUS_VALUES.de.label) ? 'de' : 'en';
  const other = language === 'de' ? 'en' : 'de';
  // The label is followed by exactly one space and the value; only trailing whitespace is slack.
  const rest = line.text.slice(STATUS_VALUES[language].label.length).trimEnd();
  if (!/^ \S/.test(rest)) return { status: 'unclear', statusReason: 'invalid-value' };
  const value = rest.slice(1);
  if (STATUS_VALUES[language].values.has(value)) {
    return { status: STATUS_VALUES[language].values.get(value), statusReason: null };
  }
  if (STATUS_VALUES[other].values.has(value)) {
    return { status: 'unclear', statusReason: 'mixed-key-value' };
  }
  return { status: 'unclear', statusReason: 'invalid-value' };
}

function fieldValueHit(entry, language) {
  return FIELD_VALUE_MATCHERS.some(({ labels, values }) => {
    const label = labels.find((candidate) => entry.text.startsWith(candidate));
    return label !== undefined && values[language].includes(entry.text.slice(label.length).trim());
  });
}

function languageHits(outside, language) {
  const { fields, lines } = LANGUAGE_MATCHERS[language];
  return outside.some(
    (entry) =>
      fields.some((label) => entry.text.startsWith(label)) ||
      lines.has(lineKey(entry)) ||
      fieldValueHit(entry, language),
  );
}

function classifyLanguage(outside) {
  const de = languageHits(outside, 'de');
  const en = languageHits(outside, 'en');
  if (de && en) return 'mixed';
  if (de) return 'de';
  if (en) return 'en';
  return 'unknown';
}

// Every non-blank line counts as one entry — including lines inside a fence, which fails closed —
// except the canonical empty item. No section at all yields null.
function countOpenPoints(inventory) {
  const found = sections(inventory, OPEN_POINTS_HEADINGS);
  if (found.length === 0) return null;
  let count = 0;
  for (const { entries } of found) {
    for (const entry of entries) {
      const trimmed = entry.text.trim();
      if (trimmed === '' || EMPTY_OPEN_POINTS.has(trimmed)) continue;
      count += 1;
    }
  }
  return count;
}

// Only one canonical result in one review section is authoritative. A label outside that
// section cannot supply publication metadata; duplicate labels (even equal ones) are ambiguous.
function classifyReviewResult(inventory) {
  const found = sections(
    inventory,
    new Set([...mappingRow('Plan review').de, ...mappingRow('Plan review').en]),
  );
  if (found.length !== 1) return null;
  const results = inventory.filter(
    (entry) => !entry.inFence && REVIEW_RESULT_LABELS.some((label) => entry.text.startsWith(label)),
  );
  if (results.length !== 1 || !found[0].entries.includes(results[0])) return null;
  const row = mappingRow('Review result');
  for (const language of ['de', 'en']) {
    const { label, value } = fieldParts(row[language][0]);
    if (results[0].text.trimEnd() === `${label} ${value}`) return 'approved';
    if (results[0].text.trimEnd() === `${label} ${row[language][1]}`) return 'revision-required';
  }
  return null;
}

// The [start, end) ranges of the inline code spans on one line, backticks included. A backtick
// run opens a span that the next run of the same length closes; an unmatched run is literal text.
function codeSpanRanges(text) {
  const runs = [...text.matchAll(/`+/g)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
  // The index of the next run of the same length for each run, from one backward pass.
  const closers = new Array(runs.length);
  const nearest = new Map();
  for (let index = runs.length - 1; index >= 0; index -= 1) {
    const length = runs[index].end - runs[index].start;
    closers[index] = nearest.get(length);
    nearest.set(length, index);
  }
  const ranges = [];
  for (let index = 0; index < runs.length; index += 1) {
    const close = closers[index];
    if (close === undefined) continue;
    ranges.push({ start: runs[index].start, end: runs[close].end });
    index = close;
  }
  return ranges;
}

// Removes every placeholder token outside inline code spans; a quoted token stays content.
function stripPlaceholders(text) {
  const spans = codeSpanRanges(text);
  const strip = (segment) => {
    let result = segment;
    for (const token of [...BRACKET_PLACEHOLDERS, ...VALUE_PLACEHOLDERS]) {
      result = result.split(token).join('');
    }
    return result;
  };
  let result = '';
  let cursor = 0;
  for (const span of spans) {
    result += strip(text.slice(cursor, span.start)) + text.slice(span.start, span.end);
    cursor = span.end;
  }
  return result + strip(text.slice(cursor));
}

function classifyAcceptanceCriteria(inventory) {
  const found = sections(inventory, ACCEPTANCE_HEADINGS);
  if (found.length === 0) return 'missing';
  for (const { entries } of found) {
    for (const entry of entries) {
      if (entry.inFence || headingLevel(entry) !== null) continue;
      const content = entry.text
        .trim()
        .replace(/^(?:[-*+]|\d+[.)])(?:\s+|$)/, '')
        .replace(/^\[[ xX]\](?:\s+|$)/, '');
      if (stripPlaceholders(content).trim() !== '') return 'present';
    }
  }
  return 'empty';
}

function findPlaceholders(outside) {
  const hits = [];
  for (const entry of outside) {
    const spans = codeSpanRanges(entry.text);
    for (const token of BRACKET_PLACEHOLDERS) {
      // Spans and occurrences are both in column order, so one cursor pairs them.
      let next = 0;
      let column = entry.text.indexOf(token);
      while (column !== -1) {
        while (next < spans.length && spans[next].end <= column) next += 1;
        if (next === spans.length || spans[next].start >= column + token.length) {
          hits.push({ token, line: entry.number, column });
        }
        column = entry.text.indexOf(token, column + token.length);
      }
    }
    const label = REVIEW_RESULT_LABELS.find((candidate) => entry.text.startsWith(candidate));
    if (label) {
      const value = entry.text.slice(label.length).trim();
      if (VALUE_PLACEHOLDERS.includes(value)) {
        hits.push({ token: value, line: entry.number, column: label.length });
      }
    }
  }
  hits.sort((left, right) => left.line - right.line || left.column - right.column);
  return hits.map(({ token, line }) => ({ token, line }));
}

function headerField(outside, row) {
  const labels = [fieldParts(row.de[0]).label, fieldParts(row.en[0]).label];
  for (const entry of outside) {
    const label = labels.find((candidate) => entry.text.startsWith(candidate));
    if (label) {
      const value = entry.text.slice(label.length).trim();
      return value === '' ? null : value;
    }
  }
  return null;
}

function extractTitle(outside) {
  for (const entry of outside) {
    const match = entry.text.match(/^ {0,3}#[ \t](.*)$/);
    if (match) {
      const title = match[1].trim();
      return title === '' ? null : title;
    }
  }
  return null;
}

// Classifies one plan text. Pure: the result depends on the text only, so a CRLF or BOM file
// classifies exactly as its LF twin.
export function classifyPlanText(text) {
  const inventory = inventoryLines(text);
  const outside = inventory.filter((entry) => !entry.inFence);
  const { status, statusReason } = classifyStatus(outside);
  return {
    status,
    statusReason,
    language: classifyLanguage(outside),
    openPoints: countOpenPoints(inventory),
    reviewResult: classifyReviewResult(inventory),
    acceptanceCriteria: classifyAcceptanceCriteria(inventory),
    placeholders: findPlaceholders(outside),
    title: extractTitle(outside),
    workflow: headerField(outside, HEADER_FIELD_LABELS.workflow),
    docCategory: headerField(outside, HEADER_FIELD_LABELS.docCategory),
    targetPath: headerField(outside, HEADER_FIELD_LABELS.targetPath),
    ...conceptPackageFields(text),
    ...baseBranchFields(text),
    ...issueFields(text),
  };
}

function conceptPackageFields(text) {
  const { conceptPackage, error } = readConceptPackageHeader(text);
  return { conceptPackage, conceptPackageError: error };
}

function issueFields(text) {
  const { issue, externalIssue, error } = readIssueHeaders(normalizePlanText(text));
  return { issue, externalIssue, issueHeaderError: error };
}

function baseBranchFields(text) {
  const { baseBranch, error } = readBaseBranchHeader(normalizePlanText(text));
  return { baseBranch, baseBranchError: error };
}

// The sections a plan text carries under the headings of one mapping row (`meaning`, e.g.
// `Test results`), in document order: the exact heading as written (`lineKey` form), its 1-based
// line and its body lines up to the next heading of level 1 or 2. A heading inside a code fence
// does not count, exactly as for every other section the classifier reads.
export function planSectionsByMeaning(text, meaning) {
  const row = mappingRow(meaning);
  return sections(inventoryLines(text), new Set([...row.de, ...row.en])).map(
    ({ heading, line, entries }) => ({ heading, line, body: entries.map((entry) => entry.text) }),
  );
}

// ---------------------------------------------------------------------------------------------
// Issue header

const ISSUE_HEADER_LABEL = fieldParts(mappingRow('Issue').en[0]).label;
const ISSUE_HEADER_EXACT = /^\*\*Issue:\*\* #([1-9]\d*)[ \t]*$/;
const EXTERNAL_ISSUE_HEADER_LABEL = fieldParts(mappingRow('External issue').en[0]).label;
const EXTERNAL_ISSUE_HEADER_EXACT = /^\*\*External issue:\*\* (\S+)[ \t]*$/;

// Whether a value is one tool-native issue identifier or a plain issue URL, the same shapes
// `normalizeExternalLifecycleReference` of the remote-tracker helper accepts: never a bare number,
// which would read as a forge issue, and nothing that could open a comment or carry a query. It is
// stricter about shell syntax, because callers place the value inside a quoted command line.
export function externalIssueValueValid(value) {
  return (
    typeof value === 'string' &&
    value.length <= 512 &&
    !/^#?\d+$/.test(value) &&
    !/[\s\p{Cc}\p{Cf}<>`?&=#@'"$;|\\]/u.test(value) &&
    (/^https?:\/\/[^/]/i.test(value) || !/^[a-z][a-z\d+.-]*:/i.test(value)) &&
    value !== ''
  );
}

// The issue header of a plan's header block (the lines before the first `##` to `######` heading),
// classified without throwing: `**Issue:** #<N>` yields `issue`, `**External issue:** <id>` yields
// `externalIssue`, and both are null without such a line. A plan has at most one issue header, both
// kinds counted, so `error` is `invalid` (a malformed line of either kind) or `ambiguous` (more
// than one valid line), with both values null. The first malformed line yields `invalid` before any
// duplicate is considered.
export function readIssueHeaders(text) {
  const none = { issue: null, externalIssue: null };
  const lines = String(text).split(/\r\n|\n|\r/);
  const end = lines.findIndex((line) => /^#{2,6}\s/.test(line));
  const header = end === -1 ? lines : lines.slice(0, end);
  const values = [];
  for (const line of header) {
    if (line.startsWith(EXTERNAL_ISSUE_HEADER_LABEL)) {
      const value = line.match(EXTERNAL_ISSUE_HEADER_EXACT)?.[1];
      if (!externalIssueValueValid(value)) return { ...none, error: 'invalid' };
      values.push({ ...none, externalIssue: value });
      continue;
    }
    if (!line.startsWith(ISSUE_HEADER_LABEL)) continue;
    const issue = Number(line.match(ISSUE_HEADER_EXACT)?.[1]);
    if (!Number.isSafeInteger(issue)) return { ...none, error: 'invalid' };
    values.push({ ...none, issue });
  }
  if (values.length > 1) return { ...none, error: 'ambiguous' };
  return { ...(values[0] ?? none), error: null };
}

// The forge half of `readIssueHeaders`: `{ issue, error }`. An external header alone is no forge
// issue and no error. `plan-publication-core.mjs` throws on both errors through its
// `parseIssueHeader` wrapper; `remote-tracker-core.mjs` maps them to rejection reasons.
export function readIssueHeader(text) {
  const { issue, error } = readIssueHeaders(text);
  return { issue, error };
}

// ---------------------------------------------------------------------------------------------
// Concept package header

const CONCEPT_PACKAGE_LABEL = fieldParts(mappingRow('Concept package').en[0]).label;
const CONCEPT_NAME = /^\d{4}-\d{2}-\d{2}-[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const PACKAGE_NUMBER = /^(?:0|[1-9]\d*)$/;

// Whether a value is a concept file name without `.md`, in the form of the concept file convention
// (`shared/concept-contract.md`), and short enough to name a file.
export function conceptNameValid(value) {
  return typeof value === 'string' && value.length <= 252 && CONCEPT_NAME.test(value);
}

// The `{ concept, number }` a `<concept name>#<N>` value names, or null for any other value.
export function parseConceptPackageValue(value) {
  const [concept, digits, ...rest] = typeof value === 'string' ? value.split('#') : [];
  if (rest.length > 0 || !conceptNameValid(concept) || !PACKAGE_NUMBER.test(digits)) return null;
  const number = Number(digits);
  return Number.isSafeInteger(number) ? { concept, number } : null;
}

// The complete header line of a plan for one concept package; throws on a value the reader below
// would reject.
export function formatConceptPackageHeader({ concept, number }) {
  const value = `${concept}#${number}`;
  if (parseConceptPackageValue(value) === null) {
    fail('INVALID_PAYLOAD', 'concept package must be a dated concept name and a package number');
  }
  return `${CONCEPT_PACKAGE_LABEL} ${value}`;
}

// The optional `**Concept package:**` line of a plan's header block, classified like
// `readBaseBranchHeader`: `{ conceptPackage: { concept, number }, error: null }`, null without the
// line, or null with `invalid` or `ambiguous`.
export function readConceptPackageHeader(text) {
  const { value, error } = readHeaderValue(text, [CONCEPT_PACKAGE_LABEL], parseConceptPackageValue);
  return { conceptPackage: value, error };
}

// ---------------------------------------------------------------------------------------------
// Base branch header

const BASE_BRANCH_LABELS = Object.freeze(
  [mappingRow('Base branch').de[0], mappingRow('Base branch').en[0]].map(
    (cell) => fieldParts(cell).label,
  ),
);

// Whether a value is the `origin/<branch>` form of the `**Base branch:**` header: the remote is
// literally `origin` and the branch a safe ref path that cannot read as an option and has no
// `HEAD` part, so `origin/HEAD` never stands in for a branch. The one rule for every
// `planBaseBranch` consumer (`base-branch-resolve` included).
export function baseBranchValueValid(value) {
  if (typeof value !== 'string' || !value.startsWith('origin/')) return false;
  const branch = value.slice('origin/'.length);
  return (
    !branch.startsWith('-') &&
    refPathProblem(branch) === null &&
    !branch.split('/').includes('HEAD')
  );
}

// The optional `**Base branch:**` / `**Basisbranch:**` line of a plan's header block (the lines
// outside fences before the first `##` to `######` heading outside a fence, indented up to three
// spaces or empty), classified without throwing like `readIssueHeader`: `{ baseBranch: 'origin/<branch>', error: null }`,
// `{ baseBranch: null, error: null }` when absent, or `{ baseBranch: null, error }` with `invalid`
// (not exactly one space and a valid `origin/<branch>`) or `ambiguous` (more than one line).
// A fenced line neither supplies the field nor ends the header block.
export function readBaseBranchHeader(text) {
  const { value, error } = readHeaderValue(text, BASE_BRANCH_LABELS, (candidate) =>
    baseBranchValueValid(candidate) ? candidate : null,
  );
  return { baseBranch: value, error };
}

// The one value of an optional header field under any of `labels`, as `parse` returns it (null for
// an invalid value).
function readHeaderValue(text, labels, parse) {
  const outside = inventoryLines(normalizePlanText(text)).filter((entry) => !entry.inFence);
  const values = [];
  for (const { text: line } of headerEntries(outside)) {
    const label = labels.find((candidate) => line.startsWith(candidate));
    if (!label) continue;
    // The lookbehind keeps a long inner blank run linear: a match starts only at the run's start.
    const rest = line.slice(label.length).replace(/(?<![ \t])[ \t]+$/, '');
    const value = rest.startsWith(' ') ? parse(rest.slice(1)) : null;
    if (value === null) return { value: null, error: 'invalid' };
    values.push(value);
  }
  if (values.length > 1) return { value: null, error: 'ambiguous' };
  return { value: values[0] ?? null, error: null };
}

function validateExpectedLanguage(expectedLanguage) {
  if (expectedLanguage !== undefined && !['de', 'en'].includes(expectedLanguage)) {
    fail('INVALID_PAYLOAD', 'expectedLanguage must be de or en');
  }
}

// Validate every mechanical publication gate before projecting the only text-derived values
// allowed across the unattended boundary. Never return or echo the classified plan prose.
export function publicationMetadataFromText(text, { expectedLanguage } = {}) {
  validateExpectedLanguage(expectedLanguage);
  const classification = classifyPlanText(text);
  if (
    classification.status !== 'open' ||
    !['de', 'en'].includes(classification.language) ||
    (expectedLanguage !== undefined && classification.language !== expectedLanguage) ||
    classification.acceptanceCriteria !== 'present' ||
    classification.placeholders.length !== 0 ||
    classification.workflow === null ||
    (/^Documentation(?:\s|$)/.test(classification.workflow) &&
      classification.targetPath === null) ||
    classification.reviewResult === null ||
    classification.openPoints === null ||
    classification.conceptPackageError !== null ||
    classification.baseBranchError !== null ||
    classification.issueHeaderError !== null
  ) {
    fail('PUBLICATION_METADATA_INVALID', 'plan does not satisfy the publication contract');
  }
  return {
    reviewResult: classification.reviewResult,
    openPointCount: classification.openPoints,
  };
}

// ---------------------------------------------------------------------------------------------
// Forge fields

const REQUIREMENT_HEADINGS = new Set([
  ...mappingRow('Requirement').de,
  ...mappingRow('Requirement').en,
]);
const LIST_ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/;
const TASK_BOX = /^\[[ xX]\](?:[ \t]+|$)/;
const WORKFLOW_LEADING_WORD = /^(Feature|Bugfix|Refactoring|Documentation)(?![\p{L}\p{N}_-])/u;
const WORKFLOW_SKILLS = Object.freeze({
  build: 'Feature',
  fix: 'Bugfix',
  refactor: 'Refactoring',
  docs: 'Documentation',
});
const WORKFLOW_SKILL_SPAN = /^[/$]?effective-flow[ \t]+(build|fix|refactor|docs)$/;

// A line that cannot be prose: a list item, blockquote, table row, heading, HTML block or
// indented code. Blank and fenced lines are handled by the callers.
function startsNonProse(entry) {
  return (
    LIST_ITEM.test(entry.text) ||
    /^ {0,3}>/.test(entry.text) ||
    /^\s*\|/.test(entry.text) ||
    headingLevel(entry) !== null ||
    /^ {0,3}</.test(entry.text) ||
    /^(?: {4}|\t)/.test(entry.text)
  );
}

const isBlank = (entry) => entry.text.trim() === '';

// The first prose paragraph of a section body: consecutive non-empty lines outside fences, opened
// by a line that is no other block, and joined with single spaces. A line directly after another
// block continues that block, and an indented line after a list item belongs to the item, so
// neither opens a paragraph. A later line that opens another block ends it; an indented line
// continues it.
function firstProseParagraph(body) {
  let inList = false;
  for (let index = 0; index < body.length; index += 1) {
    const entry = body[index];
    if (entry.inFence || isBlank(entry)) continue;
    if (startsNonProse(entry)) {
      inList = LIST_ITEM.test(entry.text) || (inList && /^[ \t]/.test(entry.text));
      continue;
    }
    const previous = body[index - 1];
    const opensBlock =
      previous === undefined ||
      previous.inFence ||
      isBlank(previous) ||
      headingLevel(previous) !== null;
    const indented = /^[ \t]/.test(entry.text);
    if (!opensBlock || (inList && indented)) continue;
    const lines = [entry.text.trim()];
    for (let cursor = index + 1; cursor < body.length; cursor += 1) {
      const next = body[cursor];
      if (next.inFence || isBlank(next)) break;
      if (startsNonProse(next) && !/^(?: {4}|\t)/.test(next.text)) break;
      lines.push(next.text.trim());
    }
    return lines.join(' ');
  }
  return null;
}

// The text of the first non-empty list item, its marker and task box removed and its indented
// continuation lines joined with single spaces.
function firstListItem(body) {
  for (let index = 0; index < body.length; index += 1) {
    const entry = body[index];
    if (entry.inFence || !LIST_ITEM.test(entry.text)) continue;
    const lines = [entry.text.replace(LIST_ITEM, '').replace(TASK_BOX, '').trim()];
    for (let cursor = index + 1; cursor < body.length; cursor += 1) {
      const next = body[cursor];
      if (next.inFence || isBlank(next) || !/^[ \t]/.test(next.text)) break;
      if (LIST_ITEM.test(next.text.trimStart())) break;
      lines.push(next.text.trim());
    }
    const text = lines.filter((line) => line !== '').join(' ');
    if (text !== '') return text;
  }
  return null;
}

function workflowLabel(value) {
  if (value === null) return null;
  const leading = value.match(WORKFLOW_LEADING_WORD);
  if (leading) return leading[1];
  for (const span of codeSpanRanges(value)) {
    const inner = value
      .slice(span.start, span.end)
      .replace(/^`+|`+$/g, '')
      .trim();
    const skill = inner.match(WORKFLOW_SKILL_SPAN);
    if (skill) return WORKFLOW_SKILLS[skill[1]];
  }
  return null;
}

// The raw values a pull request derives from a plan: the H1 title, the summary (the Requirement
// section's first prose paragraph, else its first list item) and the workflow label (`Feature`,
// `Bugfix`, `Refactoring` or `Documentation`). Each is null when absent. Pure and unsanitized: the publication helper
// sanitizes and bounds every value before it reaches a forge. Classification and
// `publicationMetadataFromText` do not use it.
export function planForgeFields(text) {
  const inventory = inventoryLines(text);
  const outside = inventory.filter((entry) => !entry.inFence);
  const [section] = sections(inventory, REQUIREMENT_HEADINGS);
  const requirement = section?.entries;
  const summary = requirement
    ? (firstProseParagraph(requirement) ?? firstListItem(requirement))
    : null;
  const workflow = workflowLabel(headerField(outside, HEADER_FIELD_LABELS.workflow));
  return { title: extractTitle(outside), summary, workflow };
}

// ---------------------------------------------------------------------------------------------
// Payload validation and path containment

function toPosix(value) {
  return value.replace(/\\/g, '/');
}

function hasParentSegment(value) {
  return toPosix(value)
    .split('/')
    .some((segment) => segment === '..');
}

function isInside(root, candidate) {
  return (
    candidate === root || candidate.startsWith(root.endsWith(path.sep) ? root : root + path.sep)
  );
}

function validatePayload(input, extraKeys = []) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    fail('INVALID_PAYLOAD', 'the lint input must be a JSON object');
  }
  const unknown = Object.keys(input).filter(
    (key) => !PAYLOAD_KEYS.includes(key) && !extraKeys.includes(key),
  );
  if (unknown.length > 0) fail('INVALID_PAYLOAD', `unknown input keys: ${unknown.join(', ')}`);
  if (typeof input.cwd !== 'string' || input.cwd === '') {
    fail('INVALID_PAYLOAD', 'cwd must be a non-empty string');
  }
  if (typeof input.planDir !== 'string' || input.planDir === '') {
    fail('INVALID_PAYLOAD', 'planDir must be a non-empty string');
  }
  if (input.files !== undefined) {
    if (
      !Array.isArray(input.files) ||
      input.files.some((entry) => typeof entry !== 'string' || entry === '')
    ) {
      fail('INVALID_PAYLOAD', 'files must be an array of non-empty strings');
    }
  }
  // A NUL byte is no valid path on any supported platform; name the field, never echo the value.
  for (const key of ['cwd', 'planDir']) {
    if (input[key].includes('\0')) fail('INVALID_PAYLOAD', `${key} must not contain a NUL byte`);
  }
  const nul = (input.files ?? []).findIndex((entry) => entry.includes('\0'));
  if (nul !== -1) fail('INVALID_PAYLOAD', `files entry ${nul} must not contain a NUL byte`);
}

function statOrNull(fs, target, { follow = true } = {}) {
  try {
    return follow ? fs.statSync(target) : fs.lstatSync(target);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

// The lstat of a path, or the error code that made it unavailable.
function lstatOrCode(fs, target) {
  try {
    return { stat: fs.lstatSync(target), code: null };
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code))
      return { stat: null, code: error.code };
    throw error;
  }
}

// Resolves an existing planDir entry or ancestor, possibly a symlink, to its real directory
// inside cwd.
function realPlanDir(fs, target, cwdReal, subject) {
  let stat;
  try {
    stat = fs.statSync(target);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) {
      fail('NOT_FOUND', `${subject} is a symbolic link that does not resolve`);
    }
    throw error;
  }
  if (!stat.isDirectory()) fail('NOT_FOUND', `${subject} is not a directory`);
  const real = fs.realpathSync(target);
  if (!isInside(cwdReal, real)) fail('UNSAFE_PATH', 'planDir escapes cwd');
  return real;
}

// Only a planDir that is truly absent lints as empty. A dangling link, a non-directory ancestor,
// or an ancestor link that escapes cwd fails instead of passing as "no plans".
function missingPlanDir(fs, planDirAbs, cwdReal) {
  let ancestor = path.dirname(planDirAbs);
  while (isInside(cwdReal, ancestor) && ancestor !== cwdReal) {
    const { stat } = lstatOrCode(fs, ancestor);
    if (stat) break;
    ancestor = path.dirname(ancestor);
  }
  if (ancestor !== cwdReal) realPlanDir(fs, ancestor, cwdReal, 'a planDir ancestor');
  return null;
}

export function resolveRoots(input, fs) {
  if (!path.isAbsolute(input.cwd)) fail('INVALID_CWD', 'cwd must be an absolute path');
  const cwdStat = statOrNull(fs, input.cwd);
  if (!cwdStat || !cwdStat.isDirectory()) fail('INVALID_CWD', 'cwd is not an existing directory');
  const cwdReal = fs.realpathSync(input.cwd);

  if (path.isAbsolute(input.planDir) || path.win32.isAbsolute(input.planDir)) {
    fail('UNSAFE_PATH', 'planDir must be relative to cwd');
  }
  if (hasParentSegment(input.planDir)) fail('UNSAFE_PATH', 'planDir must not contain ".."');
  const planDirPosix = path.posix.normalize(toPosix(input.planDir)).replace(/\/+$/, '') || '.';
  const planDirAbs = path.resolve(cwdReal, planDirPosix);

  const { stat: planLstat, code: planCode } = lstatOrCode(fs, planDirAbs);
  if (planCode === 'ENOTDIR') fail('NOT_FOUND', 'a planDir ancestor is not a directory');
  if (planCode === 'ELOOP') fail('NOT_FOUND', 'planDir is a symbolic link loop');
  const planDirReal = planLstat
    ? realPlanDir(fs, planDirAbs, cwdReal, 'planDir')
    : missingPlanDir(fs, planDirAbs, cwdReal);

  let archiveReal = null;
  if (planDirReal) {
    const archiveAbs = path.join(planDirReal, 'archive');
    const archiveStat = statOrNull(fs, archiveAbs);
    if (archiveStat?.isDirectory()) {
      const real = fs.realpathSync(archiveAbs);
      if (isInside(cwdReal, real)) archiveReal = real;
    }
  }
  return { cwdReal, planDirPosix, planDirReal, archiveReal };
}

function regularFileExists(fs, target) {
  const stat = statOrNull(fs, target, { follow: false });
  return Boolean(stat?.isFile());
}

// Resolves one caller-supplied `files` entry to its location and real path, or fails closed.
export function resolveFileEntry(entry, roots, fs) {
  if (path.isAbsolute(entry) || path.win32.isAbsolute(entry)) {
    fail('UNSAFE_PATH', `files entry must be relative to cwd: ${entry}`);
  }
  if (hasParentSegment(entry)) fail('UNSAFE_PATH', `files entry must not contain "..": ${entry}`);
  const posix = path.posix.normalize(toPosix(entry));
  if (!posix.endsWith('.md')) fail('UNSAFE_PATH', `files entry is not a Markdown file: ${entry}`);
  const directory = path.posix.dirname(posix);
  const archiveDir = path.posix.join(roots.planDirPosix, 'archive');
  const location =
    directory === path.posix.normalize(roots.planDirPosix)
      ? 'top'
      : directory === archiveDir
        ? 'archive'
        : null;
  if (!location) {
    fail('UNSAFE_PATH', `files entry is not directly in planDir or its archive: ${entry}`);
  }
  const absolute = path.resolve(roots.cwdReal, posix);
  const stat = statOrNull(fs, absolute);
  if (!stat) fail('NOT_FOUND', `files entry does not exist: ${entry}`);
  // The target's identity is fixed here and re-checked on the descriptor that reads it.
  const real = fs.realpathSync(absolute);
  const expectedDir = location === 'top' ? roots.planDirReal : roots.archiveReal;
  if (
    !expectedDir ||
    !isInside(roots.cwdReal, real) ||
    path.dirname(real) !== expectedDir ||
    !real.endsWith('.md')
  ) {
    fail('UNSAFE_PATH', `files entry escapes its plan directory: ${entry}`);
  }
  if (!stat.isFile()) fail('UNSAFE_PATH', `files entry is not a regular file: ${entry}`);
  return { path: posix, real, location, name: path.posix.basename(posix), identity: stat };
}

// Every top-level `*.md` regular file (no symlink) in name order, with its identity at listing.
export function listTopLevel(roots, fs) {
  if (!roots.planDirReal) return [];
  const files = [];
  const names = fs
    .readdirSync(roots.planDirReal)
    .filter((name) => name.endsWith('.md'))
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  for (const name of names) {
    const real = path.join(roots.planDirReal, name);
    const identity = statOrNull(fs, real, { follow: false });
    if (!identity?.isFile()) continue;
    files.push({
      path: path.posix.join(roots.planDirPosix, name),
      real,
      location: 'top',
      name,
      identity,
    });
  }
  return files;
}

const READ_FLAGS =
  nodeFs.constants.O_RDONLY |
  (nodeFs.constants.O_NOFOLLOW ?? 0) |
  (nodeFs.constants.O_NONBLOCK ?? 0);

// Reads a plan through one descriptor that is proven to be the regular file the containment check
// saw: no symlink at the last component, same device and inode, so a swap in between fails closed.
export function readPlanFile(file, fs, { publication = false, maxBytes = MAX_PLAN_BYTES } = {}) {
  let descriptor;
  try {
    descriptor = fs.openSync(file.real, READ_FLAGS);
  } catch (error) {
    if (error.code === 'ENOENT') fail('NOT_FOUND', `plan file disappeared: ${file.path}`);
    if (['ELOOP', 'EMLINK', 'ENOTDIR'].includes(error.code)) {
      fail('UNSAFE_PATH', `plan file changed after its containment check: ${file.path}`);
    }
    throw error;
  }
  try {
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile() || stat.dev !== file.identity.dev || stat.ino !== file.identity.ino) {
      fail('UNSAFE_PATH', `plan file changed after its containment check: ${file.path}`);
    }
    if (!publication) return fs.readFileSync(descriptor, 'utf8');
    const limit = Math.min(maxBytes, MAX_PLAN_BYTES);
    if (stat.size > limit) fail('PUBLICATION_METADATA_INVALID', 'plan exceeds 512 KiB');
    const buffer = Buffer.alloc(limit + 1);
    let length = 0;
    while (length < buffer.length) {
      const count = fs.readSync(descriptor, buffer, length, buffer.length - length, null);
      if (count === 0) break;
      length += count;
    }
    if (length > limit) fail('PUBLICATION_METADATA_INVALID', 'plan exceeds 512 KiB');
    return buffer.subarray(0, length);
  } finally {
    fs.closeSync(descriptor);
  }
}

function duplicatesFor(file, roots, fs) {
  if (file.location === 'top') {
    if (!roots.archiveReal) return [];
    return regularFileExists(fs, path.join(roots.archiveReal, file.name))
      ? [path.posix.join(roots.planDirPosix, 'archive', file.name)]
      : [];
  }
  return roots.planDirReal && regularFileExists(fs, path.join(roots.planDirReal, file.name))
    ? [path.posix.join(roots.planDirPosix, file.name)]
    : [];
}

// The structural result of a plan's requirement deltas (`requirement-deltas-parse-core.mjs` owns
// the parse), or null for a plan without the section.
function requirementDeltasOf(text) {
  const parsed = parseDeltaSections(planSectionsByMeaning(text, DELTA_SECTION_MEANING));
  if (!parsed.present) return null;
  return {
    count: parsed.deltas.length,
    deltas: parsed.deltas.map(({ operation, id, capability }) => ({ operation, id, capability })),
    failures: parsed.failures,
  };
}

function lintPlanFiles(input, fs) {
  validatePayload(input);
  const roots = resolveRoots(input, fs);
  const targets =
    input.files === undefined
      ? listTopLevel(roots, fs)
      : input.files.map((entry) => resolveFileEntry(entry, roots, fs));
  const files = targets.map((file) => {
    const text = readPlanFile(file, fs);
    const classification = classifyPlanText(text);
    const deltas = requirementDeltasOf(text);
    return {
      path: file.path,
      status: classification.status,
      statusReason: classification.statusReason,
      language: classification.language,
      openPoints: classification.openPoints,
      acceptanceCriteria: classification.acceptanceCriteria,
      placeholders: classification.placeholders,
      duplicates: duplicatesFor(file, roots, fs),
      title: classification.title,
      workflow: classification.workflow,
      docCategory: classification.docCategory,
      targetPath: classification.targetPath,
      conceptPackage: classification.conceptPackage,
      conceptPackageError: classification.conceptPackageError,
      baseBranch: classification.baseBranch,
      baseBranchError: classification.baseBranchError,
      issue: classification.issue,
      externalIssue: classification.externalIssue,
      issueHeaderError: classification.issueHeaderError,
      ...(deltas === null ? {} : { requirementDeltas: deltas }),
    };
  });
  return files;
}

// The lint data of `files`, with the quoted-data preamble whenever a plan carries delta strings.
function lintData(files) {
  const quoted = files.some((file) => file.requirementDeltas !== undefined);
  return quoted ? { preamble: [...DELTA_DATA_PREAMBLE], files } : { files };
}

// Lints the plan directory named by the payload. Synchronous and read-only; `fs` is injectable.
// A plan with requirement deltas carries their structural result; the spec check runs only in
// `executeOperation`, which has a runner.
export function lintPlans(input, { fs = nodeFs } = {}) {
  return lintData(lintPlanFiles(input, fs));
}

// Adds `specCheck` to every plan with requirement deltas: the state of one
// `capability-specs check` of the working tree (`ok`, `inherited-failures`, `unreadable`, or
// `skipped` without a runner). It judges no delta; the preconditions against the fetched target
// are `requirement-deltas precheck`'s.
async function checkDeltaSpecs(input, files, runner) {
  let specCheck = 'skipped';
  if (typeof runner === 'function') {
    try {
      const data = await checkCapabilitySpecs({ cwd: input.cwd, tool: 'plan' }, { runner });
      if (data.status === 'ok') specCheck = data.valid ? 'ok' : 'inherited-failures';
      else specCheck = 'unreadable';
    } catch {
      specCheck = 'unreadable';
    }
  }
  for (const file of files) {
    if (file.requirementDeltas !== undefined) file.requirementDeltas.specCheck = specCheck;
  }
  return lintData(files);
}

// One descriptor supplies both the classified text and its Git blob identity. Never reread the
// pathname after classification: the caller binds this identity with publish.expectedBlobOid.
export async function publicationMetadata(input, { fs = nodeFs, runner } = {}) {
  validatePayload(input, ['expectedLanguage']);
  validateExpectedLanguage(input.expectedLanguage);
  if (input.files?.length !== 1)
    fail('INVALID_PAYLOAD', 'publication-metadata needs exactly one files entry');
  const roots = resolveRoots(input, fs);
  const file = resolveFileEntry(input.files[0], roots, fs);
  if (file.location !== 'top') fail('UNSAFE_PATH', 'publication metadata needs a top-level plan');
  const original = fs.lstatSync(path.resolve(roots.cwdReal, file.path));
  if (!original.isFile())
    fail('UNSAFE_PATH', 'publication metadata needs a regular file without a symbolic link');
  const bytes = readPlanFile(file, fs, { publication: true });
  if (bytes.includes(0)) fail('PUBLICATION_METADATA_INVALID', 'plan contains a NUL byte');
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    fail('PUBLICATION_METADATA_INVALID', 'plan is not valid UTF-8');
  }
  const metadata = publicationMetadataFromText(text, { expectedLanguage: input.expectedLanguage });
  if (duplicatesFor(file, roots, fs).length !== 0) {
    fail('PUBLICATION_METADATA_INVALID', 'plan has an archive-name duplicate');
  }
  if (typeof runner !== 'function')
    fail('INVALID_PAYLOAD', 'publication-metadata requires a process runner');
  const result = await runner({
    executable: 'git',
    args: ['rev-parse', '--show-object-format'],
    cwd: roots.cwdReal,
    timeoutMs: 10_000,
    processGroup: true,
  });
  const format = String(result?.stdout ?? '').trim();
  if (result?.error || result?.status !== 0 || !['sha1', 'sha256'].includes(format)) {
    fail('COMMAND_FAILED', 'cannot determine the repository object format');
  }
  const blobOid = createHash(format)
    .update(Buffer.from(`blob ${bytes.length}\0`))
    .update(bytes)
    .digest('hex');
  return { planFile: file.path, blobOid, ...metadata };
}

// ---------------------------------------------------------------------------------------------
// Envelope

export function executeOperation(operation, input = {}, deps = {}) {
  try {
    if (!PLAN_LINT_OPERATIONS.includes(operation)) {
      fail('INVALID_PAYLOAD', `unknown operation: ${operation}`);
    }
    if (operation === 'publication-metadata') {
      return publicationMetadata(input, deps)
        .then((data) => ({ ok: true, operation, data }))
        .catch((error) => errorEnvelope(operation, error));
    }
    const files = lintPlanFiles(input, deps.fs ?? nodeFs);
    if (!files.some((file) => file.requirementDeltas !== undefined)) {
      return { ok: true, operation, data: { files } };
    }
    // Only a plan with requirement deltas makes the lint asynchronous (its spec check).
    return checkDeltaSpecs(input, files, deps.runner)
      .then((data) => ({ ok: true, operation, data }))
      .catch((error) => errorEnvelope(operation, error));
  } catch (error) {
    return errorEnvelope(operation, error);
  }
}

export function errorEnvelope(operation, error) {
  const normalized =
    error instanceof PlanLintError
      ? error
      : new PlanLintError('INTERNAL', error?.message ?? 'unexpected plan-lint failure');
  return {
    ok: false,
    operation: PLAN_LINT_OPERATIONS.includes(operation) ? operation : null,
    error: { code: normalized.code, message: normalized.message },
  };
}

export function exitCodeFor(envelope) {
  if (envelope.ok) return 0;
  return EXIT_CODES[envelope.error.code] ?? 1;
}
