// System-state Markdown reading and form rules, imported by `system-state-core.mjs`,
// `system-state-links-core.mjs` and `capability-specs-core.mjs` (`src/shared/system-state.md` owns
// the forms this module checks).
//
// Everything here is pure: decoded text in, lines, headings, link targets and form violations out.
// It reads no file, runs no process and has no CLI of its own.

// The exact headings of the form rules.
export const ENTRY_SECTIONS = Object.freeze(['Glossary', 'Architecture', 'Decisions']);
export const OVERVIEW_SECTIONS = Object.freeze(['Boundaries', 'Components', 'Flows']);
// The optional pre-implementation section of the entry: foundation writes it beside the required
// sections, naming the first plan; `requirement-deltas apply` removes it when that plan's deltas
// are archived. Its body is exactly one non-blank line of `ENTRY_STATE_LINE`.
export const ENTRY_STATE_SECTION = 'State';
export const ENTRY_STATE_PREFIX = 'Pre-implementation — first plan: ';
const ENTRY_STATE_LINE = /^Pre-implementation — first plan: \[([^\]\n]+)\]\(([^()\s]+)\)$/;
export const FORM_RULES = Object.freeze([
  'entry-project-line',
  'entry-section',
  'entry-state',
  'glossary-term-line',
  'glossary-definition',
  'glossary-synonyms',
  'glossary-duplicate-term',
  'overview-section',
]);

const BYTE_ORDER_MARK = '\uFEFF';

// UTF-8 bytes as text. `TextDecoder` already drops a leading byte order mark.
export function decode(buffer) {
  return new TextDecoder('utf-8').decode(buffer);
}

// Text a reader returned already decoded (the runtime-state guard's `text` format), without a
// leading byte order mark.
export function withoutByteOrderMark(text) {
  return text.startsWith(BYTE_ORDER_MARK) ? text.slice(BYTE_ORDER_MARK.length) : text;
}

export function splitLines(text) {
  const lines = text.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// The opening and closing fence lines; group 1 is the run of fence characters.
export const FENCE_OPENER = /^\s{0,3}(`{3,}|~{3,})/;
const FENCE_CLOSER = /^\s{0,3}(`{3,}|~{3,})\s*$/;

// Whether `line` closes the fence that the run `fence` opened.
export function closesFence(line, fence) {
  const closer = line.match(FENCE_CLOSER);
  return closer !== null && closer[1][0] === fence[0] && closer[1].length >= fence.length;
}

// Returns `hasCloser(index, char, length)`: whether a line after `index` closes a fence of `length`
// times `char`. Group 1 of `closerPattern` is the closing run. One backward pass records the
// longest closer of each character from every line on, so each answer is a single lookup and a
// caller's work grows linearly with the file size.
export function fenceCloserLookup(lines, closerPattern = FENCE_CLOSER) {
  const longest = { '`': new Array(lines.length + 1), '~': new Array(lines.length + 1) };
  longest['`'][lines.length] = 0;
  longest['~'][lines.length] = 0;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    longest['`'][index] = longest['`'][index + 1];
    longest['~'][index] = longest['~'][index + 1];
    const closer = lines[index].match(closerPattern);
    if (closer) {
      const reach = longest[closer[1][0]];
      reach[index] = Math.max(reach[index], closer[1].length);
    }
  }
  return (index, char, length) => longest[char][index + 1] >= length;
}

// Marks each line as fenced code or not, so headings and links inside a fence are ignored.
export function fenceFlags(lines) {
  return fenceScan(lines).flags;
}

// The fence flags of `lines` plus `open`: the index of the opener of a fence still open at the end,
// or null. A caller that must not let an unterminated fence hide the rest reads `open`. As in
// CommonMark, a closing fence repeats the opener's character at least as often and carries no info
// string, so a shorter or annotated inner fence stays content of the outer one.
export function fenceScan(lines) {
  const flags = [];
  let fence = null;
  let open = null;
  lines.forEach((line, index) => {
    if (fence === null) {
      const opener = line.match(FENCE_OPENER);
      if (opener) {
        fence = opener[1];
        open = index;
      }
      flags.push(opener !== null);
      return;
    }
    flags.push(true);
    if (closesFence(line, fence)) fence = null;
  });
  return { flags, open: fence === null ? null : open };
}

export function headingOf(line) {
  const match = line.match(/^(#{1,6})\s/);
  if (!match) return null;
  let title = line.slice(match[0].length).trim();
  // A closing `#` sequence counts only after whitespace, so `## API-001: Supports C#` keeps its `#`.
  let end = title.length;
  while (title[end - 1] === '#') end -= 1;
  const text = title.slice(0, end).trimEnd();
  if (end < title.length && text.length < end) title = text;
  return /[\n\r\u2028\u2029]/.test(title) ? null : { level: match[1].length, title };
}

const INLINE_LINK =
  /!?\[(?:[^\]\\]|\\.)*\]\(\s*(<[^>\n]*>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g;
const REFERENCE_DEFINITION = /^\s{0,3}\[[^\]]+\]:\s*(<[^>\n]*>|\S+)/;

// The distinct link targets of `lines` outside fenced code and inline code spans, in order.
export function extractLinkTargets(lines) {
  const flags = fenceFlags(lines);
  const targets = [];
  const add = (raw) => {
    const target = raw.startsWith('<') && raw.endsWith('>') ? raw.slice(1, -1) : raw;
    if (target !== '' && !targets.includes(target)) targets.push(target);
  };
  lines.forEach((line, index) => {
    if (flags[index]) return;
    const text = line.replace(/`[^`]*`/g, '');
    const definition = text.match(REFERENCE_DEFINITION);
    if (definition) add(definition[1]);
    for (const match of text.matchAll(INLINE_LINK)) add(match[1]);
  });
  return targets;
}

// `# <project name>: <one-line purpose>`: a name without a colon, then `: ` and a purpose.
const PROJECT_LINE = /^# [^\s:][^:]*: \S/;

function entryViolations(lines) {
  const violations = [];
  const flags = fenceFlags(lines);
  const first = lines.findIndex((line) => line.trim() !== '');
  if (first === -1 || flags[first] || !PROJECT_LINE.test(lines[first])) {
    violations.push({ rule: 'entry-project-line', subject: 'project line' });
  }
  const headings = new Set(
    lines
      .filter((line, index) => !flags[index])
      .map(headingOf)
      .filter((heading) => heading?.level === 2)
      .map((heading) => heading.title),
  );
  for (const section of ENTRY_SECTIONS) {
    if (!headings.has(section)) violations.push({ rule: 'entry-section', subject: section });
  }
  const state = entryStateSection(lines);
  if (state !== null && state.state === null) {
    violations.push({ rule: 'entry-state', subject: ENTRY_STATE_SECTION });
  }
  return violations;
}

// The level-2 `## State` sections of the entry lines outside fenced code, as
// `{ start, end, body }`: `start` is the heading's index, `end` the index after the section (the
// next level-1 or level-2 heading, or the end), and `body` the section's non-blank lines.
function stateSections(lines) {
  const flags = fenceFlags(lines);
  const sections = [];
  let open = null;
  lines.forEach((line, index) => {
    if (flags[index]) {
      if (open !== null) open.body.push(line);
      return;
    }
    const heading = headingOf(line);
    if (heading !== null && heading.level <= 2) {
      if (open !== null) {
        open.end = index;
        sections.push(open);
        open = null;
      }
      if (heading.level === 2 && heading.title === ENTRY_STATE_SECTION) {
        open = { start: index, end: lines.length, body: [] };
      }
      return;
    }
    if (open !== null && line.trim() !== '') open.body.push(line);
  });
  if (open !== null) sections.push(open);
  return sections;
}

// The entry's `## State` section, or null when it has none: `{ start, end, state }`, where `state`
// is `{ phase: 'pre-implementation', title, target }` for the one valid form and null for a
// malformed section (a second `## State` section, more than one body line, or another line).
export function entryStateSection(lines) {
  const sections = stateSections(lines);
  if (sections.length === 0) return null;
  const [section] = sections;
  const match =
    sections.length === 1 && section.body.length === 1 && section.body[0].match(ENTRY_STATE_LINE);
  const state = match
    ? { phase: 'pre-implementation', title: match[1].trim(), target: match[2] }
    : null;
  return { start: section.start, end: section.end, state };
}

// The `## State` section text foundation writes for a first plan `title` at `target`, a link
// relative to the entry's directory. Throws when `entryStateSection` would not read the same title
// and link back.
export function entryStateText(title, target) {
  const line = `${ENTRY_STATE_PREFIX}[${title}](${target})`;
  const match = line.match(ENTRY_STATE_LINE);
  if (
    typeof title !== 'string' ||
    typeof target !== 'string' ||
    !match ||
    match[1].trim() !== title ||
    match[2] !== target
  ) {
    throw new TypeError('entryStateText: the title or link would not round-trip');
  }
  return `## ${ENTRY_STATE_SECTION}\n\n${line}\n`;
}

const TERM_LINE = /^[-*+] \*\*(.+?)\*\*:\s*(.*)$/;
const AVOID_FIELD = /\bAvoid:/;

// A term defined a second time, compared case-insensitively, is `glossary-duplicate-term` once,
// named by its first spelling.
function glossaryViolations(lines) {
  const violations = [];
  const flags = fenceFlags(lines);
  const terms = new Map();
  lines.forEach((line, index) => {
    if (flags[index] || !/^[-*+] /.test(line)) return;
    const match = line.match(TERM_LINE);
    if (!match) {
      violations.push({ rule: 'glossary-term-line', subject: line.trim().slice(0, 80) });
      return;
    }
    const term = match[1].trim();
    const folded = term.toLowerCase();
    if (!terms.has(folded)) terms.set(folded, { term, reported: false });
    else if (!terms.get(folded).reported) {
      terms.get(folded).reported = true;
      violations.push({ rule: 'glossary-duplicate-term', subject: terms.get(folded).term });
    }
    const rest = match[2];
    const avoid = rest.search(AVOID_FIELD);
    const definition = avoid === -1 ? rest : rest.slice(0, avoid);
    if (definition.trim() === '') violations.push({ rule: 'glossary-definition', subject: term });
    if (avoid === -1 || rest.slice(avoid + 'Avoid:'.length).trim() === '') {
      violations.push({ rule: 'glossary-synonyms', subject: term });
    }
  });
  return violations;
}

function overviewViolations(lines) {
  const flags = fenceFlags(lines);
  const present = lines.some((line, index) => {
    if (flags[index]) return false;
    const heading = headingOf(line);
    return heading?.level === 2 && OVERVIEW_SECTIONS.includes(heading.title);
  });
  return present ? [] : [{ rule: 'overview-section', subject: OVERVIEW_SECTIONS.join('|') }];
}

const FORM_CHECKS = Object.freeze({
  entry: entryViolations,
  glossary: glossaryViolations,
  architecture: overviewViolations,
});

// The deterministic form violations of one layer file's full lines, by role.
export function lineViolations(role, lines) {
  return FORM_CHECKS[role](lines);
}

// The deterministic form violations of one layer file's full text.
export function formViolations(role, text) {
  return lineViolations(role, splitLines(text));
}
