// System-state Markdown reading and form rules, imported by `system-state-core.mjs` and
// `system-state-links-core.mjs` (`src/shared/system-state.md` owns the forms this module checks).
//
// Everything here is pure: decoded text in, lines, headings, link targets and form violations out.
// It reads no file, runs no process and has no CLI of its own.

// The exact headings of the form rules.
export const ENTRY_SECTIONS = Object.freeze(['Glossary', 'Architecture', 'Decisions']);
export const OVERVIEW_SECTIONS = Object.freeze(['Boundaries', 'Components', 'Flows']);
export const FORM_RULES = Object.freeze([
  'entry-project-line',
  'entry-section',
  'glossary-term-line',
  'glossary-definition',
  'glossary-synonyms',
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

// Marks each line as fenced code or not, so headings and links inside a fence are ignored.
export function fenceFlags(lines) {
  const flags = [];
  let fence = null;
  for (const line of lines) {
    const opener = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fence === null && opener) {
      fence = opener[1][0];
      flags.push(true);
      continue;
    }
    if (fence !== null) {
      flags.push(true);
      if (opener && opener[1][0] === fence) fence = null;
      continue;
    }
    flags.push(false);
  }
  return flags;
}

export function headingOf(line) {
  const match = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
  return match ? { level: match[1].length, title: match[2].trim() } : null;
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
  return violations;
}

const TERM_LINE = /^[-*+] \*\*(.+?)\*\*:\s*(.*)$/;
const AVOID_FIELD = /\bAvoid:/;

function glossaryViolations(lines) {
  const violations = [];
  const flags = fenceFlags(lines);
  lines.forEach((line, index) => {
    if (flags[index] || !/^[-*+] /.test(line)) return;
    const match = line.match(TERM_LINE);
    if (!match) {
      violations.push({ rule: 'glossary-term-line', subject: line.trim().slice(0, 80) });
      return;
    }
    const term = match[1].trim();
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
