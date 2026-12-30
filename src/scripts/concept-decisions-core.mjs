// The scored decisions of an unattended concept run under their IDs: the core behind
// `concept-decisions.mjs`. It numbers them, writes and reads their record in the plan of a package,
// finds one by its ID on a pull request, adds the change a person made, and builds the block of changed
// decisions for the pull request body. It calls no forge.
//
// An ID is `<package>-D<n>`. `n` counts the decisions with an ID in the order the ledger recorded them,
// which starts with those of the plan's machine block. A decision about a local-only finding is left out
// without a trace, and one about the run's own bookkeeping (BOOKKEEPING_SITES) is only counted.
//
// The record is a subsection of the plan's completion section, between two marker lines. English:
//
//   ## Build completion
//
//   <!-- effective-flow-decision-record:begin v1 -->
//
//   ### Scored decisions
//
//   #### 3-D1
//
//   - **Stage:** Planning                          or Implementation
//   - **Question:** Which store holds it?
//   - **Choice:** SQLite (8/10)                    a resolved tie: (8/10, tie-break 9/10)
//   - **Reason:** It is in use already.
//   - **Option:** File (5/10)                      every other scored option, the strongest first
//   - **Needs your decision:** The license is open.      only for a marked decision
//   - **Changed on 2026-12-30:** File              one per change; the last one counts
//     - **Before:** SQLite
//     - **Reason:** We have no database.
//     - **Follow-up plan:** [2026-12-30-x.md](2026-12-30-x.md)      optional, in the same directory
//
//   <!-- effective-flow-decision-record:end -->
//
// Without a decision one fixed sentence stands in place of the entries. A German plan has the German
// words of WORDS. Every text is one line: Markdown signs are escaped, code spans stay as written, and a
// text with a content finding is replaced by a fixed note. The reader accepts exactly this form with any
// number of blank lines. Every other line makes the record `unreadable` with its line number.
//
// Operations (one JSON object in, one `{ ok, operation, data | error }` envelope out):
// - `record`: the record of an open package ledger, written into the open or archived plan of a checkout.
// - `find` (reads only): one decision of a pull request by its ID.
// - `change`: a person's change under the decision; `check: true` only validates it.
// - `changes-render`, `changes-apply` (read only): the block of changed decisions, and a pull request body
//   that holds it.
// - `commit-intent`, `commits-check`, `commits-settle`: the private record of the commits `iterate` makes
//   on a concept pull request, `.effective-flow/concept-run-commits/<key>.json`, one file per repository,
//   pull request and branch. A commit is own when its only parent and its tree were stored before it was
//   made; `commits-settle` drops every stored entry that is not an unpublished commit of the branch.
//   `commit-intent` takes the staged tree, or with `paths` the tree HEAD has with these paths as they are
//   in the working tree; the index stays as it is.
// - `files-begin`, `files-wrote`, `files-clean`: the files the helpers write for one item of an `iterate`
//   round (plans, specs, delivery order), so an item without a commit leaves none of them behind and no
//   edit of anybody else is lost. Private state in `.effective-flow/concept-run-items/<key>.json`, one file
//   per checkout, run and item. `files-begin` takes only files that are as HEAD holds them, or, repeated,
//   as the item last left them. `files-wrote` keeps the content after a call that wrote, with `sha256`
//   only when it is what that call reported. `files-clean` brings
//   back what HEAD holds, only where a file still has that content, and drops the entry.
// - `pull-request-check` (reads only): whether a pull request belongs to a concept, by its commits and the
//   run records of this machine, never by its body.

import { createHash, randomBytes } from 'node:crypto';
import * as fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
// `autopilot-core.mjs` imports this module back; both use the other only inside functions.
import {
  AutopilotError,
  RUN_ID,
  extractDecisions,
  readPackageLedger,
  sanitizeField,
} from './autopilot-core.mjs';
import { canonicalJson } from './canonical-json-core.mjs';
// Both modules import this one back and are used only inside functions.
import { ORDER_FILE_SUFFIX } from './concept-delivery-core.mjs';
import { ConceptRunApprovalError, readConceptRuns } from './concept-run-approval-core.mjs';
import {
  MAX_PLAN_BYTES,
  classifyPlanText,
  conceptNameValid,
  inventoryLines,
  planSectionsByMeaning,
  readConceptPackageHeader,
} from './plan-lint-core.mjs';
import { MAX_BODY_CHARS, scanText } from './plan-publication-core.mjs';
import { archivePathFor } from './pr-delivery-git-core.mjs';
import { isSafeBaseRef } from './config-resolve-core.mjs';
import { isObject, readBoundedFile } from './runtime-file-primitives.mjs';
import {
  RUNTIME_STATE_DIR,
  RuntimeStateError,
  assertDirectoryChain,
  atomicWrite,
  commonDir,
  ensureGuardedDirectory,
  git,
  gitBaseEnv,
  gitText,
  guardedUnlink,
  requireToplevel,
  resolveDirectory,
  resolveRuntimeRoot,
} from './runtime-state-guard.mjs';

export const CONCEPT_DECISIONS_OPERATIONS = Object.freeze([
  'record',
  'find',
  'change',
  'changes-render',
  'changes-apply',
  'pull-request-check',
  'commit-intent',
  'commits-check',
  'commits-settle',
  'files-begin',
  'files-wrote',
  'files-clean',
]);
// Sites of `scored-decisions` that decide about the run's own records and never about the product.
export const BOOKKEEPING_SITES = Object.freeze(['S-INC', 'S-PRC']);
export const DECISION_ID = /^(0|[1-9]\d{0,8})-D([1-9]\d{0,3})$/;
export const RECORD_BEGIN = '<!-- effective-flow-decision-record:begin v1 -->';
export const RECORD_END = '<!-- effective-flow-decision-record:end -->';
// Never contains the marker token of the run's report, which counts every line that carries it.
export const CHANGES_BEGIN = '<!-- effective-flow-concept-changes:begin -->';
export const CHANGES_END = '<!-- effective-flow-concept-changes:end -->';
export const CONCEPT_RUN_COMMITS_DIR = `${RUNTIME_STATE_DIR}/concept-run-commits`;
export const CONCEPT_RUN_ITEMS_DIR = `${RUNTIME_STATE_DIR}/concept-run-items`;
export const COMMIT_RECORD_SCHEMA_VERSION = 1;
export const ITEM_RECORD_SCHEMA_VERSION = 1;
export const MAX_CHOICE_LENGTH = 300;
export const MAX_CHANGE_REASON_LENGTH = 500;

const RECORD_TOKEN = 'effective-flow-decision-record:';
const REPORT_TOKEN = 'effective-flow-concept-report:';
const CHANGES_TOKEN = 'effective-flow-concept-changes:';
const MAX_STORED_COMMITS = 50;
const MAX_COMMIT_RECORD_BYTES = 64 * 1024;
const MAX_ITEM_RECORD_BYTES = 1024 * 1024;
const MAX_ITEM_FILE_BYTES = 16 * 1024 * 1024;
const ITEM_NAME = /^[A-Za-z0-9._:/@=+-]{1,128}$/;
const MAX_LISTED_COMMITS = 50;
// The limit of `commit create`, which makes the commit.
const MAX_COMMIT_PATHS = 512;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
// The port is taken and dropped: every other helper names a forge by its host alone.
const FORGE_REPOSITORY = /^[a-z0-9.-]+(?::\d{1,5})?\/[a-z0-9_.-]+\/[a-z0-9_.-]+$/;
const withoutPort = (repository) => repository.replace(/^([^/:]+):\d+\//, '$1/');
const PLAN_NAME = /^[A-Za-z0-9][A-Za-z0-9.-]{0,250}\.md$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EXIT_CODES = Object.freeze({ INVALID_INPUT: 2 });

const WORDS = Object.freeze({
  en: {
    section: '## Build completion',
    title: '### Scored decisions',
    none: 'No scored decision is recorded for this package.',
    stage: 'Stage',
    stages: { planning: 'Planning', implementation: 'Implementation' },
    question: 'Question',
    choice: 'Choice',
    reason: 'Reason',
    option: 'Option',
    mark: 'Needs your decision',
    tieBreak: 'tie-break',
    changedOn: 'Changed on',
    before: 'Before',
    followUp: 'Follow-up plan',
    withheld: 'Text left out because of a content finding',
    changesTitle: '## Changed decisions',
    changesIntro:
      'A person changed these decisions after the concept run. They take precedence over the report.',
    changesShort: 'Only the choices are listed, because the body has no room for more.',
    unreadable: (file, line) =>
      `The decision record in \`${file}\` cannot be read${line === null ? '' : ` (line ${line})`}. Its changes may be missing here.`,
  },
  de: {
    section: '## Workflow-Abschluss',
    title: '### Bewertete Entscheidungen',
    none: 'Für dieses Paket ist keine bewertete Entscheidung erfasst.',
    stage: 'Phase',
    stages: { planning: 'Planung', implementation: 'Umsetzung' },
    question: 'Frage',
    choice: 'Gewählt',
    reason: 'Begründung',
    option: 'Option',
    mark: 'Braucht deine Entscheidung',
    tieBreak: 'Stichwertung',
    changedOn: 'Geändert am',
    before: 'Vorher',
    followUp: 'Folgeplan',
    withheld: 'Text wegen eines Inhaltsbefunds weggelassen',
    changesTitle: '## Geänderte Entscheidungen',
    changesIntro:
      'Diese Entscheidungen hat ein Mensch nach dem Konzeptlauf geändert. Sie gehen dem Bericht vor.',
    changesShort: 'Hier steht nur die Wahl, weil für mehr kein Platz ist.',
    unreadable: (file, line) =>
      `Der Entscheidungsnachweis in \`${file}\` ist nicht lesbar${line === null ? '' : ` (Zeile ${line})`}. Seine Änderungen fehlen hier vielleicht.`,
  },
});

export class ConceptDecisionsError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'ConceptDecisionsError';
    this.code = code;
    this.details = details;
  }
}

function fail(code, message, details = {}) {
  throw new ConceptDecisionsError(code, message, details);
}

const sha256 = (content) => createHash('sha256').update(content).digest('hex');
const languageOf = (value) => (value === 'de' ? 'de' : 'en');

// The text of a plan, or null for bytes that are no bounded UTF-8 text.
export function planTextOf(bytes) {
  if (bytes.length > MAX_PLAN_BYTES) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Texts

const oneLine = (value) =>
  value
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

// A code span a formatter leaves alone: single backticks around a text without space at its ends.
const PLAIN_CODE_SPAN = /(?<!`)`(?!`)([^`\s](?:[^`]*[^`\s])?)`(?!`)/g;
// Only signs that could start markup: an underscore inside a word and a plain ampersand stay readable.
const escapeSigns = (value) =>
  value.replace(/[\\`*[<~$]|&(?=[A-Za-z#])|(?<![A-Za-z0-9])_|_(?![A-Za-z0-9])/g, '\\$&');

function escapeText(value) {
  let result = '';
  let end = 0;
  for (const match of value.matchAll(PLAIN_CODE_SPAN)) {
    result += escapeSigns(value.slice(end, match.index)) + match[0];
    end = match.index + match[0].length;
  }
  return result + escapeSigns(value.slice(end));
}

// The reverse of `escapeText`. Code spans are taken as written, also those a person added.
function unescapeText(value) {
  let result = '';
  let index = 0;
  while (index < value.length) {
    if (value[index] === '\\' && /[!-/:-@[-`{-~]/.test(value[index + 1] ?? '')) {
      result += value[index + 1];
      index += 2;
      continue;
    }
    if (value[index] !== '`') {
      result += value[index];
      index += 1;
      continue;
    }
    const [run] = /^`+/.exec(value.slice(index));
    const closing = [...value.slice(index + run.length).matchAll(/`+/g)].find(
      ([ticks]) => ticks.length === run.length,
    );
    const length = closing === undefined ? run.length : 2 * run.length + closing.index;
    result += value.slice(index, index + length);
    index += length;
  }
  return result;
}

// More passes than any text a person writes needs; only a built one still changes after them.
const MAX_SANITIZE_PASSES = 10;
// A line that holds one of them counts as a marker of the pull request body.
const BODY_TOKENS = [REPORT_TOKEN, CHANGES_TOKEN];

// A text for the pull request body, or null when it cannot be made safe. One pass of `sanitizeField` can
// leave or form what it removes (`@@name`, `Fixes: fixes #1`), so it runs until nothing changes.
export function publishedText(value, collapse) {
  let current = value;
  for (let pass = 0; pass < MAX_SANITIZE_PASSES; pass += 1) {
    const { text: cleaned } = sanitizeField(current, collapse);
    const next = BODY_TOKENS.reduce(
      (line, token) => line.replaceAll(token, token.slice(0, -1)),
      cleaned,
    );
    if (next === current) return next;
    current = next;
  }
  return null;
}

// A finished line with every `<` outside a code span escaped, because a forge hides `<Result>` as an
// unknown tag. It takes the whole line: a single backtick of one text can pair with one of the next.
export function escapeTags(line) {
  let result = '';
  let index = 0;
  while (index < line.length) {
    let length = 1;
    if (line[index] === '\\' && index + 1 < line.length) length = 2;
    else if (line[index] === '`') {
      const [run] = /^`+/.exec(line.slice(index));
      const closing = [...line.slice(index + run.length).matchAll(/`+/g)].find(
        ([ticks]) => ticks.length === run.length,
      );
      length = closing === undefined ? run.length : 2 * run.length + closing.index;
    }
    const part = line.slice(index, index + length);
    result += part === '<' ? '\\<' : part;
    index += length;
  }
  return result;
}

const findingClasses = (...texts) => [
  ...new Set(
    texts.flatMap((text) =>
      ['plan', 'report'].flatMap((field) => scanText(text, field).map((finding) => finding.class)),
    ),
  ),
];

// ---------------------------------------------------------------------------------------------
// Numbering
//
// Every function below hands decisions on in one form: `{ id, package, number, stage, question,
// choice: { label, score, rescore? }, reason, options: [{ label, score, rescore? }],
// strongestAlternative, needsUserDecision }`. `options` holds every scored option but the choice, the
// strongest first; `strongestAlternative` is its first entry or null. `stage` is `planning`,
// `implementation` or null when it is not known; `needsUserDecision` is null without a mark.

const scoredLabel = ({ label, score, rescore }) => ({
  label,
  score,
  ...(rescore === undefined ? {} : { rescore }),
});
const plannedKey = ({ site, question, winner }) => canonicalJson([site, question, winner.label]);

// The decisions of a package ledger, as the ledger or `readPackageLedger` holds them. `planned` are the
// `records` of `extractDecisions` for the plan; without them the stage stays unknown. Returns
// `{ decisions, bookkeeping, missingPlanned }`, the last as the number of planned decisions the ledger
// lacks.
export function numberLedgerDecisions(entries, { package: number, planned = null }) {
  const visible = entries.filter((entry) => !entry.localOnly);
  const product = visible.filter(({ site }) => !BOOKKEEPING_SITES.includes(site));
  const open = (planned ?? [])
    .filter(({ record }) => !BOOKKEEPING_SITES.includes(record.site))
    .map(({ record, result }) => plannedKey({ ...record, winner: result.winner }));
  const stageOf = (entry) => {
    if (planned === null) return null;
    const found = open.indexOf(plannedKey(entry));
    if (found === -1) return 'implementation';
    open.splice(found, 1);
    return 'planning';
  };
  const decisions = product.map((entry, index) => {
    const { question, winner, alternatives, needsUserDecision } = entry;
    if (typeof question !== 'string' || !isObject(winner) || !Array.isArray(alternatives)) {
      fail('LEDGER_INVALID', 'the package ledger holds a malformed decision');
    }
    // A ledger from before the options were kept holds only the close alternatives.
    const options = (entry.options ?? alternatives)
      .filter(({ label }) => label !== winner.label)
      .map(scoredLabel);
    return {
      id: `${number}-D${index + 1}`,
      package: number,
      number: index + 1,
      stage: stageOf(entry),
      question,
      choice: scoredLabel(winner),
      reason: winner.rescoreReason ?? winner.reason,
      options,
      strongestAlternative: options[0] ?? null,
      needsUserDecision: needsUserDecision ?? null,
    };
  });
  return { decisions, bookkeeping: visible.length - product.length, missingPlanned: open.length };
}

// The decisions of an open plan's machine block: `{ state, decisions, bookkeeping }` with `state` `ok`,
// `absent` or, for a block that cannot be read, `unreadable`.
export function numberPlanDecisions(planText, { package: number }) {
  let extracted;
  try {
    extracted = extractDecisions(planText, { keepOptions: true });
  } catch (error) {
    if (!(error instanceof AutopilotError)) throw error;
    return { state: 'unreadable', decisions: [], bookkeeping: 0 };
  }
  const entries = extracted.records.map(({ record, result }) => ({
    ...result,
    site: record.site,
    question: record.question,
  }));
  const { decisions, bookkeeping } = numberLedgerDecisions(entries, {
    package: number,
    planned: extracted.records,
  });
  return { state: extracted.status === 'absent' ? 'absent' : 'ok', decisions, bookkeeping };
}

// ---------------------------------------------------------------------------------------------
// The record in the plan

const scoreText = ({ score, rescore }, words) =>
  `(${score}/10${rescore === undefined ? '' : `, ${words.tieBreak} ${rescore}/10`})`;
const field = (label, value) => `- **${label}:** ${value}`;

// One text field of the record as its line, with the note in place of a text that has a finding.
function textField(label, value, { words, suffix = '', withheld }) {
  const text = oneLine(value) || '—';
  const line = field(label, `${escapeText(text)}${suffix}`);
  if (findingClasses(value, text, line).length === 0) return line;
  withheld?.push(label);
  return field(label, `${words.withheld}${suffix}`);
}

function decisionLines(decision, words, withheld) {
  const { id, stage, question, choice, reason, options, needsUserDecision } = decision;
  const scored = (label, entry) =>
    textField(label, entry.label, { words, withheld, suffix: ` ${scoreText(entry, words)}` });
  return [
    `#### ${id}`,
    '',
    field(words.stage, words.stages[stage]),
    textField(words.question, question, { words, withheld }),
    scored(words.choice, choice),
    textField(words.reason, reason, { words, withheld }),
    ...options.map((entry) => scored(words.option, entry)),
    ...(needsUserDecision === null
      ? []
      : [textField(words.mark, needsUserDecision, { words, withheld })]),
    '',
  ];
}

// A whole record of numbered decisions that know their stage: `lines`, and in `withheld` what a content
// finding removed, as `{ id, fields }`.
export function renderDecisionRecord(decisions, language) {
  const words = WORDS[language];
  const withheld = [];
  const entries = decisions.flatMap((decision) => {
    const fields = [];
    const lines = decisionLines(decision, words, fields);
    if (fields.length > 0) withheld.push({ id: decision.id, fields: [...new Set(fields)] });
    return lines;
  });
  const body = entries.length === 0 ? [words.none, ''] : entries;
  return { lines: [RECORD_BEGIN, '', words.title, '', ...body, RECORD_END], withheld };
}

const topHeading = ({ text, inFence }) => !inFence && /^ {0,3}#{1,2}(?:[ \t]|$)/.test(text);

// Where the record lies: `{ state: 'absent' }`, `{ state: 'unreadable', line, reason }` for markers that
// are not one pair in the completion section, or `{ state: 'found', begin, end, language, entries }`
// with the indices of the marker lines.
function locateRecord(text) {
  const entries = inventoryLines(text);
  const markers = entries.filter(
    (entry) =>
      !entry.inFence && entry.text.trim().startsWith('<!--') && entry.text.includes(RECORD_TOKEN),
  );
  if (markers.length === 0) return { state: 'absent' };
  const wrong =
    markers.find(({ text: line }, index) => line.trim() !== [RECORD_BEGIN, RECORD_END][index]) ??
    (markers.length === 1 ? markers[0] : undefined);
  if (wrong) return { state: 'unreadable', line: wrong.number, reason: 'markers' };
  const [begin, end] = markers.map(({ number }) => number - 1);
  const section = entries.slice(0, begin).findLast(topHeading)?.text.trim();
  const language = Object.keys(WORDS).find((key) => WORDS[key].section === section);
  if (language === undefined) {
    return { state: 'unreadable', line: begin + 1, reason: 'section' };
  }
  const foreign = entries.slice(begin, end).find((entry) => entry.inFence || topHeading(entry));
  if (foreign) return { state: 'unreadable', line: foreign.number, reason: 'form' };
  return { state: 'found', begin, end, language, entries };
}

class UnreadableLine extends Error {
  constructor(line, reason) {
    super(reason);
    this.line = line;
    this.reason = reason;
  }
}

const calendarDate = (value) =>
  DATE.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString().startsWith(value);

// Reads the entries between the markers in their fixed order.
function readEntries({ begin, end, language, entries }, expectedPackage) {
  const words = WORDS[language];
  const lines = entries.slice(begin + 1, end).filter(({ text }) => text.trim() !== '');
  let cursor = 0;
  const here = () => lines[cursor]?.number ?? end + 1;
  const stop = (reason = 'form', line = here()) => {
    throw new UnreadableLine(line, reason);
  };
  const peek = (prefix) => {
    const line = lines[cursor]?.text.trimEnd() ?? '';
    return line.startsWith(prefix) && line.length > prefix.length
      ? line.slice(prefix.length)
      : null;
  };
  const take = (prefix) => {
    const value = peek(prefix);
    if (value === null) stop();
    cursor += 1;
    return value;
  };
  const label = (name, indent = '') => `${indent}- **${name}:** `;
  const scored = (value) => {
    const pattern = new RegExp(
      `^(.+) \\((10|[1-9])/10(?:, ${words.tieBreak} (10|[1-9])/10)?\\)$`,
      'u',
    );
    const match = pattern.exec(value);
    if (match === null) stop('score', lines[cursor - 1].number);
    return scoredLabel({
      label: unescapeText(match[1]),
      score: Number(match[2]),
      rescore: match[3] === undefined ? undefined : Number(match[3]),
    });
  };
  const readChange = (previous) => {
    const dated = /^(\S+):\*\* (.+)$/u.exec(take(`- **${words.changedOn} `));
    if (dated === null || !calendarDate(dated[1])) stop('date', lines[cursor - 1].number);
    const choice = unescapeText(dated[2]);
    const before = unescapeText(take(label(words.before, '  ')));
    if (before !== previous) stop('before', lines[cursor - 1].number);
    const reason = unescapeText(take(label(words.reason, '  ')));
    let followUpPlan = null;
    if (peek(label(words.followUp, '  ')) !== null) {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(take(label(words.followUp, '  ')));
      if (link === null || link[1] !== link[2] || !PLAN_NAME.test(link[1])) {
        stop('follow-up-plan', lines[cursor - 1].number);
      }
      [, followUpPlan] = link;
    }
    return { date: dated[1], before, choice, reason, followUpPlan };
  };

  if (lines[cursor]?.text.trimEnd() !== words.title) stop();
  cursor += 1;
  if (lines[cursor]?.text.trimEnd() === words.none) {
    cursor += 1;
    if (cursor < lines.length) stop();
    return [];
  }
  const found = [];
  do {
    const line = here();
    const [, digits, order] = DECISION_ID.exec(take('#### ')) ?? stop('id', line);
    const number = Number(order);
    const own = expectedPackage ?? found[0]?.package ?? Number(digits);
    if (Number(digits) !== own || number !== found.length + 1) stop('id', line);
    const stageName = take(label(words.stage));
    const stage = Object.keys(words.stages).find((key) => words.stages[key] === stageName);
    if (stage === undefined) stop('stage', lines[cursor - 1].number);
    const question = unescapeText(take(label(words.question)));
    const choice = scored(take(label(words.choice)));
    const reason = unescapeText(take(label(words.reason)));
    const options = [];
    while (peek(label(words.option)) !== null) options.push(scored(take(label(words.option))));
    const needsUserDecision =
      peek(label(words.mark)) === null ? null : unescapeText(take(label(words.mark)));
    const changes = [];
    while (peek(`- **${words.changedOn} `) !== null) {
      changes.push(readChange(changes.at(-1)?.choice ?? choice.label));
    }
    const current = changes.at(-1)?.choice ?? choice.label;
    found.push({
      id: `${own}-D${number}`,
      package: own,
      number,
      stage,
      question,
      choice,
      reason,
      options,
      strongestAlternative: options[0] ?? null,
      needsUserDecision,
      changes,
      current: {
        label: current,
        score: [choice, ...options].find((entry) => entry.label === current)?.score ?? null,
        changed: changes.length > 0,
      },
      line,
      lastLine: lines[cursor - 1].number,
    });
  } while (cursor < lines.length);
  return found;
}

// The record of a plan text: `{ state: 'absent' }`, `{ state: 'unreadable', line, reason }` or
// `{ state: 'ok', language, decisions }`. A decision has the form above and also `changes`
// (`{ date, before, choice, reason, followUpPlan }`, the last a file name or null), `current`
// (`{ label, score, changed }`, `score` null for a choice that was never scored) and the numbers of its
// first and last line, `line` and `lastLine`. It never guesses: `reason` is `markers`, `section`, `id`,
// `stage`, `score`, `date`, `before`, `follow-up-plan` or `form`.
export function parseDecisionRecord(planText) {
  const located = locateRecord(planText);
  if (located.state !== 'found') return located;
  const { conceptPackage } = readConceptPackageHeader(planText);
  try {
    const decisions = readEntries(located, conceptPackage?.number);
    return { state: 'ok', language: located.language, decisions };
  } catch (error) {
    if (!(error instanceof UnreadableLine)) throw error;
    return { state: 'unreadable', line: error.line, reason: error.reason };
  }
}

const comparable = ({ choice, options, needsUserDecision }) =>
  canonicalJson([
    scoredLabel(choice),
    options.map(scoredLabel),
    needsUserDecision === null ? null : true,
  ]);

// Whether a plan text records exactly the decisions of a ledger: null, or why not as `reason`
// `plan-missing`, `record-missing`, `record-unreadable` with its `line`, or `different` with the IDs
// under `missing`, `unexpected` and `different` (choice, score, options, mark or a change by a person).
export function decisionRecordMismatch(planText, entries, { package: number }) {
  if (planText === null) return { reason: 'plan-missing' };
  const record = parseDecisionRecord(planText);
  if (record.state === 'absent') return { reason: 'record-missing' };
  if (record.state === 'unreadable') return { reason: 'record-unreadable', line: record.line };
  // The expected decisions as the record would show them, with its notes and its one-line texts.
  const { decisions } = numberLedgerDecisions(entries, { package: number });
  const { lines } = renderDecisionRecord(
    decisions.map((decision) => ({ ...decision, stage: 'planning' })),
    record.language,
  );
  const expected = parseDecisionRecord([WORDS[record.language].section, ...lines].join('\n'));
  const found = new Map(record.decisions.map((decision) => [decision.id, decision]));
  const missing = [];
  const different = [];
  for (const decision of expected.decisions) {
    const recorded = found.get(decision.id);
    found.delete(decision.id);
    if (recorded === undefined) missing.push(decision.id);
    else if (recorded.changes.length > 0 || comparable(recorded) !== comparable(decision)) {
      different.push(decision.id);
    }
  }
  const unexpected = [...found.keys()];
  return missing.length + different.length + unexpected.length === 0
    ? null
    : { reason: 'different', missing, unexpected, different };
}

// The lines of a file with their line end, and the end its new lines get.
function fileLines(text) {
  if (/\r(?!\n)/.test(text)) fail('PLAN_INVALID', 'the plan has unusual line ends');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return { lines: text.split('\n'), withEnd: (line) => (eol === '\r\n' ? `${line}\r` : line), eol };
}

// The plan text with `block` as its record: in place of the present one, else at the end of the
// completion section, which is created at the end of the plan when it is missing.
function placeRecord(planText, located, block, language) {
  const { lines, withEnd, eol } = fileLines(planText);
  if (located.state === 'found') {
    // The line after the end marker keeps the file's own end.
    lines.splice(located.begin, located.end - located.begin, ...block.slice(0, -1).map(withEnd));
    return lines.join('\n');
  }
  const section = planSectionsByMeaning(planText, 'Build completion').at(-1);
  if (section === undefined) {
    const kept = planText === '' || planText.endsWith('\n') ? planText : `${planText}${eol}`;
    return `${kept}${eol}${[WORDS[language].section, '', ...block].join(eol)}${eol}`;
  }
  let at = section.line + section.body.length;
  while (at > section.line && lines[at - 1].trim() === '') at -= 1;
  const last = at === lines.length;
  if (last) lines[at - 1] = withEnd(lines[at - 1]);
  const next = !last && lines[at].trim() !== '' ? [''] : [];
  lines.splice(at, 0, ...['', ...block, ...next].map(withEnd), ...(last ? [''] : []));
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------
// Archived plans of a pull request

function gitContext(deps) {
  return { runner: deps.runner, env: gitBaseEnv(deps.env ?? process.env) };
}

async function commitOf(context, cwd, name, label) {
  const read = await git(context, cwd, ['rev-parse', '--verify', '-q', `${name}^{commit}`], {
    allowed: [0, 1, 128],
  });
  const found = read.stdout.toString('utf8').trim();
  if (read.status !== 0 || !COMMIT.test(found)) {
    fail('COMMIT_NOT_FOUND', `${label} is not a commit here; fetch it first`, { field: label });
  }
  return found;
}

const zeroSeparated = (stdout) =>
  stdout
    .toString('utf8')
    .split('\0')
    .filter((entry) => entry !== '');

// The archived plans of a concept that `base..head` adds or changes, compared from the merge base:
// `[{ path, concept, package, record }]` by package and path. `record` is that of `parseDecisionRecord`,
// where a `followUpPlan` is a path of the repository. A plan whose text or Concept package header cannot
// be read has `concept` and `package` null and an unreadable record with `line` null, whose `marked` says
// whether the file holds markers of a record. Plans without that
// header are no plans of a concept and left out, and so are other concepts when `concept` is given.
// `cwd` is the root of a checkout, and `deps` holds the process runner.
export async function listArchivedConceptPlans(input, deps) {
  const { base, head, artifactDir, concept } = input;
  const context = gitContext(deps);
  const cwd = await checkoutRoot(context, input.cwd);
  const from = await commitOf(context, cwd, base, 'base');
  const to = await commitOf(context, cwd, head, 'head');
  const merged = await git(context, cwd, ['merge-base', from, to], { allowed: [0, 1] });
  const start = merged.stdout.toString('utf8').trim();
  if (merged.status !== 0 || !COMMIT.test(start)) {
    fail('COMMIT_NOT_FOUND', 'base and head have no common commit', { field: 'base' });
  }
  const directory = path.posix.join(artifactDir, 'archive');
  const fields = zeroSeparated(
    (
      await git(context, cwd, [
        '--literal-pathspecs',
        'diff-tree',
        '-r',
        '-z',
        '--no-renames',
        start,
        to,
        '--',
        directory,
      ])
    ).stdout,
  );
  const plans = [];
  for (let index = 0; index < fields.length; index += 2) {
    const file = fields[index + 1];
    const [, mode, , blob, status] = fields[index].split(' ');
    if (status === 'D' || path.posix.dirname(file) !== directory || !file.endsWith('.md')) continue;
    const unreadable = (reason, more = {}) =>
      plans.push({
        path: file,
        concept: null,
        package: null,
        record: { state: 'unreadable', line: null, reason, ...more },
      });
    if (!['100644', '100755'].includes(mode)) {
      unreadable('file', { marked: false });
      continue;
    }
    const size = Number(await gitText(context, cwd, ['cat-file', '-s', blob]));
    const text =
      size > MAX_PLAN_BYTES
        ? null
        : planTextOf((await git(context, cwd, ['cat-file', 'blob', blob])).stdout);
    if (text === null) {
      // The markers are plain ASCII, so the bytes answer for a text nobody can decode or that is too long.
      const hit = await git(
        context,
        cwd,
        ['--literal-pathspecs', 'grep', '-q', '-a', '-F', '-e', RECORD_TOKEN, to, '--', file],
        { allowed: [0, 1] },
      );
      unreadable('file', { marked: hit.status === 0 });
      continue;
    }
    const { conceptPackage, error } = readConceptPackageHeader(text);
    if (error !== null) {
      unreadable('concept-package', { marked: locateRecord(text).state !== 'absent' });
      continue;
    }
    if (conceptPackage === null) continue;
    if (concept !== undefined && conceptPackage.concept !== concept) continue;
    const record = parseDecisionRecord(text);
    for (const change of (record.decisions ?? []).flatMap(({ changes }) => changes)) {
      if (change.followUpPlan !== null) {
        change.followUpPlan = path.posix.join(directory, change.followUpPlan);
      }
    }
    plans.push({
      path: file,
      concept: conceptPackage.concept,
      package: conceptPackage.number,
      record,
    });
  }
  const order = (plan) => plan.package ?? Infinity;
  return plans.sort(
    (left, right) =>
      (order(left) === order(right) ? 0 : order(left) - order(right)) ||
      (left.path < right.path ? -1 : 1),
  );
}

// The decision `id` names among `plans` of `listArchivedConceptPlans`. `result` is `found` with `plan`
// and `decision`, `unknown-id`, `not-delivered`, `no-record`, `several-records`, or `unreadable`. A
// plan that cannot be read is never skipped over: it may hold the decision.
export function findDecision(plans, id) {
  const [, digits] = DECISION_ID.exec(id);
  const own = plans.filter((plan) => plan.package === Number(digits));
  const broken =
    own.find(({ record }) => record.state === 'unreadable') ??
    (own.some(({ record }) => record.state === 'ok')
      ? undefined
      : plans.find((plan) => plan.package === null));
  if (broken !== undefined) {
    const { line, reason } = broken.record;
    return { result: 'unreadable', id, plans: [broken.path], line, reason };
  }
  const recorded = own.filter(({ record }) => record.state === 'ok');
  const paths = (list) => list.map((plan) => plan.path);
  if (own.length === 0) return { result: 'not-delivered', id, plans: [] };
  if (recorded.length === 0) return { result: 'no-record', id, plans: paths(own) };
  if (recorded.length > 1) return { result: 'several-records', id, plans: paths(recorded) };
  const [plan] = recorded;
  const decision = plan.record.decisions.find((entry) => entry.id === id);
  if (decision === undefined) return { result: 'unknown-id', id, plans: [plan.path] };
  return {
    result: 'found',
    id,
    plan: { path: plan.path, concept: plan.concept, package: plan.package },
    decision,
  };
}

// ---------------------------------------------------------------------------------------------
// The block of changed decisions in a pull request body

// `{ full, short, changes, unreadable }` of the plans of `listArchivedConceptPlans`. `full` and `short`
// are the block with its markers, or null when there is neither a change nor an unreadable plan; `short`
// holds only the ID, the old and the new choice. Pure.
export function renderDecisionChanges(plans, { language = 'en' } = {}) {
  const words = WORDS[language];
  const changed = plans.flatMap(({ path: file, record }) =>
    (record.decisions ?? [])
      .filter(({ changes }) => changes.length > 0)
      .map((decision) => ({ ...decision, plan: file })),
  );
  const unreadable = plans
    .filter(({ record }) => record.state === 'unreadable')
    .map(({ path: file, record }) => ({ path: file, line: record.line }));
  const shown = (value) => {
    const text = publishedText(value);
    return text !== null && findingClasses(value, text).length === 0 ? text : words.withheld;
  };
  const changes = changed.map(({ id, plan, question, choice, current, changes: entries }) => {
    const last = entries.at(-1);
    // A decision that was changed back shows its last step, never the same choice twice.
    const from = current.label === choice.label ? last.before : choice.label;
    return {
      id,
      plan,
      question: shown(question),
      from: shown(from),
      to: shown(last.choice),
      entries: entries.map((entry) => ({
        date: entry.date,
        from: shown(entry.before),
        to: shown(entry.choice),
        reason: shown(entry.reason),
        followUpPlan: entry.followUpPlan,
      })),
    };
  });
  if (changes.length === 0 && unreadable.length === 0) {
    return { full: null, short: null, changes, unreadable };
  }
  const notices = unreadable.map(
    ({ path: file, line }) => `- ${words.unreadable(shown(file), line)}`,
  );
  const block = (lines) =>
    [CHANGES_BEGIN, words.changesTitle, '', ...lines, CHANGES_END].join('\n');
  // Each part passed on its own; a line is judged once more, because the finished body is too.
  const checked = (text, fallback) => {
    const line = escapeTags(text);
    return findingClasses(line).length === 0 ? line : fallback;
  };
  const full = block([
    ...(changes.length > 0 ? [words.changesIntro, ''] : []),
    ...changes.flatMap(({ id, question, entries }) => [
      checked(`- **${id}:** ${question}`, `- **${id}:** ${words.withheld}`),
      ...entries.map(({ date, from, to, reason, followUpPlan }) => {
        const plan = followUpPlan === null ? '' : ` ${words.followUp}: \`${followUpPlan}\`.`;
        return checked(
          `  - ${date}: ${from} → **${to}**. ${words.reason}: ${reason.replace(/[.\s]+$/, '')}.${plan}`,
          `  - ${date}: ${words.withheld}`,
        );
      }),
    ]),
    ...notices,
  ]);
  const short = block([
    words.changesShort,
    '',
    ...changes.map(({ id, from, to }) =>
      checked(`- **${id}:** ${from} → ${to}`, `- **${id}:** ${words.withheld}`),
    ),
    ...notices,
  ]);
  return { full, short, changes, unreadable };
}

const isBlock = (value) => {
  const lines = value.split('\n');
  return (
    lines[0] === CHANGES_BEGIN &&
    lines.at(-1) === CHANGES_END &&
    lines.filter((line) => line.includes(CHANGES_TOKEN)).length === 2 &&
    !value.includes(REPORT_TOKEN) &&
    !value.includes('\r')
  );
};

// A pull request body with the block: `{ result, form, body, reason? }`. `result` is `added`, `replaced`,
// `removed`, `unchanged`, or `skipped` with `reason: 'too-long'` and the body as it was. `form` is `full`,
// `short` or null. The block replaces a present one where it stands, else it goes above the report, or to
// the end without one. No line between the report's markers changes, nor any line outside the block but
// blank ones beside it. A marker without its partner is dropped and its text stays. Pure.
export function applyDecisionChanges({ body, full, short }, { limit = MAX_BODY_CHARS } = {}) {
  const eol = body.includes('\r\n') ? '\r\n' : '\n';
  const lines = body.split(/(?<=\n)/);
  const report = lines.flatMap((line, index) => (line.includes(REPORT_TOKEN) ? [index] : []));
  const inReport = (index) => report.length > 0 && index >= report[0] && index <= report.at(-1);
  const markers = lines.flatMap((line, index) =>
    [CHANGES_BEGIN, CHANGES_END].includes(line.trim()) && !inReport(index) ? [index] : [],
  );
  const pair =
    markers.length === 2 &&
    lines[markers[0]].trim() === CHANGES_BEGIN &&
    lines[markers[1]].trim() === CHANGES_END &&
    !report.some((index) => index > markers[0] && index < markers[1]);
  const blank = (line) => line.trim() === '';
  const ending = (text) => (text === '' || text.endsWith('\n') ? text : `${text}${eol}`);

  const place = (block) => {
    const text = block?.split('\n').join(eol);
    if (pair) {
      const [begin, end] = markers;
      const before = lines.slice(0, begin);
      const after = lines.slice(end + 1);
      if (block !== null) {
        const tail = /\r?\n$/.exec(lines[end])?.[0] ?? '';
        return [...before, `${text}${tail}`, ...after].join('');
      }
      while (after.length > 0 && blank(after[0])) after.shift();
      return [...before, ...after].join('');
    }
    const kept = lines.filter((_, index) => !markers.includes(index));
    if (block === null) return kept.join('');
    const first = kept.findIndex((line) => line.includes(REPORT_TOKEN));
    const before = kept.slice(0, first === -1 ? kept.length : first);
    while (before.length > 0 && blank(before.at(-1))) before.pop();
    const above = ending(before.join(''));
    const below = first === -1 ? '' : `${eol}${kept.slice(first).join('')}`;
    return `${above}${above === '' ? '' : eol}${text}${eol}${below}`;
  };

  for (const [form, block] of [
    ['full', full],
    ['short', short],
  ]) {
    const merged = place(block);
    if (merged.length > limit && block !== null) continue;
    const shown = block === null ? null : form;
    if (merged === body) return { result: 'unchanged', form: shown, body };
    if (block === null) return { result: 'removed', form: null, body: merged };
    return { result: pair ? 'replaced' : 'added', form, body: merged };
  }
  return { result: 'skipped', reason: 'too-long', form: null, body };
}

// ---------------------------------------------------------------------------------------------
// Input validation

const text = (max) => [
  (value) => typeof value === 'string' && value.trim() !== '' && value.length <= max,
  `a text of at most ${max} characters`,
];
const absolute = [
  (value) => typeof value === 'string' && path.isAbsolute(value),
  'an absolute path',
];
const relativePath = (value) =>
  typeof value === 'string' &&
  value.length <= 512 &&
  !/[\u0000-\u001f\u007f`\\]/.test(value) &&
  !path.posix.isAbsolute(value) &&
  !/^[A-Za-z]:/.test(value) &&
  value.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
// A path of any file: unlike a plan's name it may hold every sign Git accepts but NUL.
const repositoryPath = (value) =>
  typeof value === 'string' &&
  !value.includes('\0') &&
  !path.posix.isAbsolute(value) &&
  value.split('/').every((part) => !['', '.', '..'].includes(part));
const planPath = [
  (value) => relativePath(value) && value.endsWith('.md'),
  'a repository-relative path of a Markdown plan',
];
const commit = [
  (value) => typeof value === 'string' && COMMIT.test(value),
  'a full commit ID in lowercase',
];
const nullableText = [(value) => value === null || typeof value === 'string', 'a text or null'];
const FIELDS = {
  runtimeRoot: absolute,
  cwd: absolute,
  // Read at call time: the pattern belongs to a module that imports this one back.
  runId: [(value) => typeof value === 'string' && RUN_ID.test(value), 'an autopilot run id'],
  planPath,
  followUpPlan: planPath,
  // A plan directory may be the root of the repository; a file path never holds a dot segment.
  artifactDir: [(value) => value === '.' || relativePath(value), 'a repository-relative directory'],
  base: commit,
  head: commit,
  prHead: commit,
  localHead: commit,
  concept: [conceptNameValid, 'a dated concept name'],
  id: [
    (value) => typeof value === 'string' && DECISION_ID.test(value),
    'a decision ID such as 3-D5',
  ],
  choice: text(MAX_CHOICE_LENGTH),
  reason: text(MAX_CHANGE_REASON_LENGTH),
  check: [(value) => typeof value === 'boolean', 'true or false'],
  language: [(value) => Object.hasOwn(WORDS, value), 'en or de'],
  body: [(value) => typeof value === 'string', 'a text'],
  full: nullableText,
  short: nullableText,
  repository: [
    (value) => typeof value === 'string' && FORGE_REPOSITORY.test(value),
    'a repository as host/owner/name',
  ],
  pullRequest: [(value) => Number.isSafeInteger(value) && value > 0, 'a positive integer'],
  branch: [(value) => isSafeBaseRef(value), 'a branch name'],
  owner: [
    (value) => typeof value === 'string' && ITEM_NAME.test(value),
    'the run ID of the iterate round',
  ],
  sha256: [
    (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value),
    'the SHA-256 a helper reported',
  ],
  item: [(value) => typeof value === 'string' && ITEM_NAME.test(value), 'the name of an item'],
  paths: [
    (value) =>
      Array.isArray(value) &&
      value.length > 0 &&
      value.length <= MAX_COMMIT_PATHS &&
      value.every(repositoryPath),
    `1 to ${MAX_COMMIT_PATHS} repository-relative paths`,
  ],
};
const RANGE = Object.freeze(['cwd', 'base', 'head', 'artifactDir']);
const BRANCH = Object.freeze(['runtimeRoot', 'cwd', 'repository', 'pullRequest', 'branch']);
const ITEM = Object.freeze(['runtimeRoot', 'cwd', 'owner', 'item']);
const SCHEMAS = Object.freeze({
  record: { required: ['runtimeRoot', 'cwd', 'runId', 'planPath'] },
  find: { required: [...RANGE, 'id'], optional: ['concept'] },
  change: {
    required: ['cwd', 'planPath', 'id', 'choice', 'reason'],
    optional: ['followUpPlan', 'check'],
  },
  'changes-render': { required: RANGE, optional: ['concept', 'language'] },
  'changes-apply': { required: ['body', 'full', 'short'] },
  'pull-request-check': {
    required: ['runtimeRoot', 'repository', 'pullRequest', ...RANGE],
  },
  'commit-intent': { required: BRANCH, optional: ['paths'] },
  'commits-check': { required: [...BRANCH, 'prHead', 'localHead'] },
  'commits-settle': { required: [...BRANCH, 'prHead', 'localHead'] },
  'files-begin': { required: [...ITEM, 'paths'] },
  'files-wrote': { required: [...ITEM, 'paths'], optional: ['sha256'] },
  'files-clean': { required: ITEM },
});

function requireInput(operation, input) {
  if (!isObject(input)) fail('INVALID_INPUT', 'input must be a JSON object');
  const { required, optional = [] } = SCHEMAS[operation];
  for (const key of required) {
    if (!Object.hasOwn(input, key)) fail('INVALID_INPUT', `${key} is required`, { field: key });
  }
  for (const [key, value] of Object.entries(input)) {
    if (!required.includes(key) && !optional.includes(key)) {
      fail('INVALID_INPUT', `${key} is not allowed`, { field: key });
    }
    const [valid, form] = FIELDS[key];
    if (!valid(value)) fail('INVALID_INPUT', `${key} must be ${form}`, { field: key });
  }
}

// ---------------------------------------------------------------------------------------------
// Plan files of a checkout

// The canonical root of a checkout; with `common` it must belong to that repository.
async function checkoutRoot(context, cwd, common) {
  const root = await resolveDirectory(cwd, 'cwd');
  await requireToplevel(context, root, 'cwd');
  if (common !== undefined && (await commonDir(context, root)) !== common) {
    fail('CHECKOUT_INVALID', 'cwd is no checkout of the repository of runtimeRoot');
  }
  return root;
}

async function readPlan(root, file, deps) {
  const target = path.join(root, ...file.split('/'));
  const present = await assertDirectoryChain(root, path.dirname(target), { allowMissing: true });
  const read = present ? await readBoundedFile(deps.fsPromises, target, MAX_PLAN_BYTES) : null;
  if (read === null || read.state === 'missing') {
    fail('PLAN_NOT_FOUND', 'the plan does not exist in the checkout', { planPath: file });
  }
  const planText = read.state === 'ok' ? planTextOf(read.content) : null;
  if (planText === null) {
    fail('PLAN_INVALID', 'the plan is no bounded regular UTF-8 file', { planPath: file });
  }
  const { conceptPackage } = readConceptPackageHeader(planText);
  if (conceptPackage === null) {
    fail('PLAN_INVALID', 'the plan names no concept package', { planPath: file });
  }
  return { target, planText, digest: read.sha256, conceptPackage };
}

// Replaces the plan at once, unless it changed since it was read.
async function writePlan({ target, digest }, content, deps) {
  if (Buffer.byteLength(content) > MAX_PLAN_BYTES) {
    fail('PLAN_INVALID', 'the plan would exceed its size limit');
  }
  const { fsPromises: fs } = deps;
  const temporary = path.join(
    path.dirname(target),
    `.${path.basename(target)}.${deps.randomHex(8)}.tmp`,
  );
  try {
    const { mode } = await fs.lstat(target);
    await fs.writeFile(temporary, content, { flag: 'wx', mode: mode & 0o777 });
    if ((await readBoundedFile(fs, target, MAX_PLAN_BYTES)).sha256 !== digest) {
      fail('PLAN_CHANGED', 'the plan changed while its record was written');
    }
    await fs.rename(temporary, target);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    if (error instanceof ConceptDecisionsError) throw error;
    fail('WRITE_FAILED', `the plan cannot be written: ${error?.code ?? 'unknown'}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Operations on a plan

const LEDGER_FAILURES = Object.freeze({
  missing: ['RUN_NOT_FOUND', 'there is no ledger of this run'],
  invalid: ['LEDGER_INVALID', 'the ledger of this run cannot be read'],
  closed: ['RUN_CLOSED', 'the run is closed'],
});

async function recordOperation(input, deps) {
  const context = gitContext(deps);
  const { cwd: runtimeRoot, common } = await resolveRuntimeRoot(context, input.runtimeRoot);
  const root = await checkoutRoot(context, input.cwd, common);
  const ledger = await readPackageLedger({ cwd: runtimeRoot, runId: input.runId }, deps);
  if (ledger.state !== 'open') fail(...LEDGER_FAILURES[ledger.state]);
  const source = ledger.sourcePlanPath;
  if (ledger.conceptRun === undefined || source === null) {
    fail('INVALID_STATE', 'only the implementation of a concept run has a decision record');
  }
  if (![source, archivePathFor(source)].includes(input.planPath)) {
    fail('INVALID_STATE', 'planPath is neither the open nor the archived plan of this run', {
      planPath: source,
    });
  }
  const plan = await readPlan(root, input.planPath, deps);
  const { planText, conceptPackage } = plan;
  const number = ledger.conceptRun.package;
  if (conceptPackage.number !== number) {
    fail('PLAN_INVALID', 'the plan belongs to another package', { planPath: input.planPath });
  }
  const { records } = extractDecisions(planText);
  const { decisions, bookkeeping, missingPlanned } = numberLedgerDecisions(ledger.decisions, {
    package: number,
    planned: records,
  });
  // Without them the record would lose decisions the open plan showed.
  if (missingPlanned > 0) {
    fail('PLAN_DECISIONS_MISSING', 'record the decisions of the plan in the ledger first', {
      missing: missingPlanned,
    });
  }
  const located = locateRecord(planText);
  if (located.state === 'unreadable') {
    fail('RECORD_UNREADABLE', 'the markers of the present record are damaged', {
      line: located.line,
      reason: located.reason,
    });
  }
  // A record that cannot be read may still hold a change, which then stands at the start of its line.
  const present = parseDecisionRecord(planText);
  const changed =
    present.state === 'ok'
      ? present.decisions.some(({ changes }) => changes.length > 0)
      : located.state === 'found' &&
        located.entries
          .slice(located.begin, located.end)
          .some(({ text: line }) =>
            line.trimStart().startsWith(`- **${WORDS[located.language].changedOn} `),
          );
  if (changed) {
    fail('RECORD_CHANGED', 'a person changed a decision of this record; it is not written again');
  }
  const section = planSectionsByMeaning(planText, 'Build completion').at(-1)?.heading;
  const language =
    located.language ??
    Object.keys(WORDS).find((key) => WORDS[key].section === section) ??
    languageOf(classifyPlanText(planText).language);
  const { lines, withheld } = renderDecisionRecord(decisions, language);
  const content = placeRecord(planText, located, lines, language);
  if (decisionRecordMismatch(content, ledger.decisions, { package: number }) !== null) {
    fail('PLAN_INVALID', 'the plan cannot hold a readable record');
  }
  const result = content === planText ? 'unchanged' : 'written';
  if (result === 'written') await writePlan(plan, content, deps);
  return {
    result,
    planPath: input.planPath,
    sha256: sha256(content),
    decisions: decisions.map(({ id }) => id),
    bookkeeping,
    withheld,
  };
}

async function findOperation(input, deps) {
  const { id, ...range } = input;
  return findDecision(await listArchivedConceptPlans(range, deps), id);
}

function requireFollowUp(input) {
  const { followUpPlan, planPath: file } = input;
  if (followUpPlan === undefined) return null;
  const name = path.posix.basename(followUpPlan);
  const beside = path.posix.dirname(followUpPlan) === path.posix.dirname(file);
  if (!beside || followUpPlan === file || !PLAN_NAME.test(name)) {
    fail('INVALID_INPUT', 'followUpPlan must be another plan in the directory of planPath', {
      field: 'followUpPlan',
    });
  }
  return name;
}

async function changeOperation(input, deps) {
  const context = gitContext(deps);
  const followUp = requireFollowUp(input);
  if (path.posix.basename(path.posix.dirname(input.planPath)) !== 'archive') {
    fail('INVALID_INPUT', 'only a decision of an archived plan can be changed', {
      field: 'planPath',
    });
  }
  const root = await checkoutRoot(context, input.cwd);
  const plan = await readPlan(root, input.planPath, deps);
  const record = parseDecisionRecord(plan.planText);
  if (record.state === 'absent') fail('RECORD_MISSING', 'the plan holds no decision record');
  if (record.state === 'unreadable') {
    fail('RECORD_UNREADABLE', 'the decision record cannot be read', {
      line: record.line,
      reason: record.reason,
    });
  }
  const decision = record.decisions.find(({ id }) => id === input.id);
  if (decision === undefined) fail('UNKNOWN_DECISION', `the plan holds no decision ${input.id}`);
  const choice = oneLine(input.choice);
  const reason = oneLine(input.reason);
  const words = WORDS[record.language];
  const date = new Date(deps.now()).toISOString().slice(0, 10);
  const lines = [
    `- **${words.changedOn} ${date}:** ${escapeText(choice)}`,
    `  ${field(words.before, escapeText(decision.current.label))}`,
    `  ${field(words.reason, escapeText(reason))}`,
    ...(followUp === null ? [] : [`  ${field(words.followUp, `[${followUp}](${followUp})`)}`]),
  ];
  for (const [name, ...texts] of [
    ['choice', input.choice, choice, lines[0]],
    ['reason', input.reason, reason, lines[2]],
  ]) {
    if (texts[1] === '') fail('INVALID_INPUT', `${name} must be a text`, { field: name });
    const classes = findingClasses(...texts);
    if (classes.length > 0) {
      fail('CONTENT_BLOCKED', `the content scan blocks the ${name}`, { field: name, classes });
    }
  }
  const { label: before } = decision.current;
  const answer = {
    planPath: input.planPath,
    id: input.id,
    before,
    choice,
    date,
    followUpPlan: input.followUpPlan ?? null,
  };
  if (choice === before) return { result: 'unchanged', ...answer };
  const { lines: all, withEnd } = fileLines(plan.planText);
  all.splice(decision.lastLine, 0, ...lines.map(withEnd));
  const content = all.join('\n');
  const written = parseDecisionRecord(content);
  const entry = written.decisions?.find(({ id }) => id === input.id);
  if (entry?.changes.length !== decision.changes.length + 1 || entry.current.label !== choice) {
    fail('PLAN_INVALID', 'the plan cannot hold a readable change');
  }
  if (input.check === true) return { result: 'valid', ...answer };
  if (followUp !== null) {
    const { conceptPackage } = await readPlan(root, input.followUpPlan, deps);
    const { concept, number } = plan.conceptPackage;
    if (conceptPackage.concept !== concept || conceptPackage.number !== number) {
      fail('PLAN_INVALID', 'the follow-up plan belongs to another package', {
        planPath: input.followUpPlan,
      });
    }
  }
  await writePlan(plan, content, deps);
  return { result: 'written', ...answer, sha256: sha256(content) };
}

async function changesRenderOperation(input, deps) {
  const { language, ...range } = input;
  return renderDecisionChanges(await listArchivedConceptPlans(range, deps), { language });
}

function changesApplyOperation({ body, full, short }) {
  if (
    (full === null) !== (short === null) ||
    [full, short].some((v) => v !== null && !isBlock(v))
  ) {
    fail('INVALID_INPUT', 'full and short must be the texts changes-render returned');
  }
  if (full !== null && findingClasses(full, short).length > 0) {
    fail('CONTENT_BLOCKED', 'the content scan blocks the block of changed decisions');
  }
  return applyDecisionChanges({ body, full, short });
}

// ---------------------------------------------------------------------------------------------
// The private record of own commits

const storedCommit = (value) =>
  isObject(value) &&
  [value.parent, value.tree].every((id) => typeof id === 'string' && COMMIT.test(id)) &&
  typeof value.recordedAt === 'string';

// One private record below `directoryName`, named after `identity`: its `list` under `key`, and `write`,
// which removes the file with the last entry.
async function privateRecord({ context, runtimeRoot, identity, form }, deps) {
  const { directoryName, schemaVersion, key, valid, maxBytes, code } = form;
  const directory = path.join(runtimeRoot, directoryName);
  const target = path.join(directory, `${sha256(canonicalJson(identity))}.json`);
  const present = await assertDirectoryChain(runtimeRoot, directory, { allowMissing: true });
  const read = present
    ? await readBoundedFile(deps.fsPromises, target, maxBytes)
    : { state: 'missing' };
  let list = [];
  if (read.state !== 'missing') {
    let stored;
    try {
      stored = read.state === 'ok' ? JSON.parse(read.content.toString('utf8')) : null;
    } catch {
      stored = null;
    }
    const named =
      isObject(stored) &&
      Object.fromEntries(Object.keys(identity).map((name) => [name, stored[name]]));
    if (
      !named ||
      stored.schemaVersion !== schemaVersion ||
      canonicalJson(named) !== canonicalJson(identity) ||
      !Array.isArray(stored[key]) ||
      !stored[key].every(valid)
    ) {
      fail(code, 'a private record of this checkout cannot be read', {
        path: path.relative(runtimeRoot, target),
      });
    }
    list = stored[key];
  }
  const write = async (next) => {
    if (next.length === 0) {
      if (read.state !== 'missing') await guardedUnlink(context, target);
      return;
    }
    await ensureGuardedDirectory(context, path.join(runtimeRoot, RUNTIME_STATE_DIR));
    await ensureGuardedDirectory(context, directory);
    const value = { schemaVersion, ...identity, [key]: next };
    await atomicWrite(context, target, `${JSON.stringify(value, null, 2)}\n`);
  };
  return { list, write };
}

async function commitSession(input, deps) {
  const context = gitContext(deps);
  const { cwd: runtimeRoot, common } = await resolveRuntimeRoot(context, input.runtimeRoot);
  const root = await checkoutRoot(context, input.cwd, common);
  const { repository, pullRequest, branch } = input;
  const form = {
    directoryName: CONCEPT_RUN_COMMITS_DIR,
    schemaVersion: COMMIT_RECORD_SCHEMA_VERSION,
    key: 'commits',
    valid: storedCommit,
    maxBytes: MAX_COMMIT_RECORD_BYTES,
    code: 'COMMIT_RECORD_INVALID',
  };
  const identity = { repository, pullRequest, branch };
  const { list, write } = await privateRecord({ context, runtimeRoot, identity, form }, deps);
  return { context, root, commits: list, write };
}

// The tree of a commit that adds exactly `paths` of the working tree to `parent`, built in an index of its
// own. A deleted path is given like any other.
async function plannedTree(context, root, parent, paths, deps) {
  const directory = await deps.fsPromises.mkdtemp(path.join(os.tmpdir(), 'effective-flow-index-'));
  try {
    const env = { ...context.env, GIT_INDEX_FILE: path.join(directory, 'index') };
    await git(context, root, ['read-tree', parent], { env });
    await git(context, root, ['--literal-pathspecs', 'add', '--', ...paths], { env });
    return await gitText(context, root, ['write-tree'], { env });
  } finally {
    await deps.fsPromises.rm(directory, { recursive: true, force: true });
  }
}

// Stores what the next commit of this checkout will be: its parent is HEAD and its tree the index, or the
// tree of `paths`. The caller then commits exactly that. A hook that changes the commit makes it a foreign
// one.
async function commitIntentOperation(input, deps) {
  const { context, root, commits, write } = await commitSession(input, deps);
  const parent = await commitOf(context, root, 'HEAD', 'HEAD');
  const tree =
    input.paths === undefined
      ? await gitText(context, root, ['write-tree'])
      : await plannedTree(context, root, parent, input.paths, deps);
  if (tree === (await gitText(context, root, ['rev-parse', `${parent}^{tree}`]))) {
    fail('NOTHING_STAGED', 'there is no change to commit');
  }
  const known = commits.some((entry) => entry.parent === parent && entry.tree === tree);
  if (!known) {
    const next = { parent, tree, recordedAt: new Date(deps.now()).toISOString() };
    await write([...commits, next].slice(-MAX_STORED_COMMITS));
  }
  return { result: known ? 'unchanged' : 'recorded', parent, tree };
}

// The commits of `localHead` the pull request lacks, newest first, each with whether it is stored.
async function unpublishedCommits({ context, root, commits }, input) {
  const prHead = await commitOf(context, root, input.prHead, 'prHead');
  const localHead = await commitOf(context, root, input.localHead, 'localHead');
  const stdout = await gitText(context, root, [
    'log',
    '--topo-order',
    '--format=%H %T %P',
    `${prHead}..${localHead}`,
  ]);
  const listed = stdout
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const [oid, tree, ...parents] = line.split(' ');
      const own =
        parents.length === 1 &&
        commits.some((entry) => entry.parent === parents[0] && entry.tree === tree);
      return { oid, tree, parents, own };
    });
  const behind = Number(
    await gitText(context, root, ['rev-list', '--count', `${localHead}..${prHead}`]),
  );
  return { listed, behind };
}

async function commitsCheckOperation(input, deps) {
  const { listed, behind } = await unpublishedCommits(await commitSession(input, deps), input);
  const oids = (own) =>
    listed
      .filter((entry) => entry.own === own)
      .map(({ oid }) => oid)
      .slice(0, MAX_LISTED_COMMITS);
  const foreign = oids(false);
  return {
    result: listed.length === 0 ? 'none' : foreign.length === 0 ? 'own' : 'foreign',
    ahead: listed.length,
    behind,
    own: oids(true),
    foreign,
  };
}

async function commitsSettleOperation(input, deps) {
  const session = await commitSession(input, deps);
  const { listed } = await unpublishedCommits(session, input);
  const kept = session.commits.filter(({ parent, tree }) =>
    listed.some((entry) => entry.own && entry.tree === tree && entry.parents[0] === parent),
  );
  if (kept.length !== session.commits.length) await session.write(kept);
  return { removed: session.commits.length - kept.length, kept: kept.length };
}

// ---------------------------------------------------------------------------------------------
// The files the helpers write for one item

const storedFile = (value) =>
  isObject(value) &&
  repositoryPath(value.path) &&
  (value.sha256 === null || /^[0-9a-f]{64}$/.test(value.sha256)) &&
  typeof value.written === 'boolean';

async function itemSession(input, deps) {
  const context = gitContext(deps);
  const { cwd: runtimeRoot, common } = await resolveRuntimeRoot(context, input.runtimeRoot);
  const root = await checkoutRoot(context, input.cwd, common);
  const form = {
    directoryName: CONCEPT_RUN_ITEMS_DIR,
    schemaVersion: ITEM_RECORD_SCHEMA_VERSION,
    key: 'files',
    valid: storedFile,
    maxBytes: MAX_ITEM_RECORD_BYTES,
    code: 'ITEM_RECORD_INVALID',
  };
  const identity = { checkout: root, owner: input.owner, item: input.item };
  const { list, write } = await privateRecord({ context, runtimeRoot, identity, form }, deps);
  return { context, root, files: list, write };
}

// The hash of a file's bytes, null without a file, or undefined for anything that is no bounded regular
// file, which never equals a stored hash.
async function contentOf(root, file, deps) {
  const target = path.join(root, ...file.split('/'));
  if (!(await assertDirectoryChain(root, path.dirname(target), { allowMissing: true })))
    return null;
  const read = await readBoundedFile(deps.fsPromises, target, MAX_ITEM_FILE_BYTES);
  return read.state === 'missing' ? null : read.state === 'ok' ? read.sha256 : undefined;
}

// Whether HEAD, the index and the working tree hold the same for a path. An ignored file counts as a
// difference: HEAD does not hold it.
async function asCommitted({ context, root }, file) {
  const { stdout } = await git(context, root, [
    '--literal-pathspecs',
    'status',
    '--porcelain',
    '-z',
    '--untracked-files=all',
    '--ignored=matching',
    '--no-renames',
    '--',
    file,
  ]);
  return stdout.length === 0;
}

async function changedFiles({ root, files }, deps) {
  const changed = [];
  for (const { path: file, sha256: stored } of files) {
    if ((await contentOf(root, file, deps)) !== stored) changed.push(file);
  }
  return changed;
}

async function filesBeginOperation(input, deps) {
  const session = await itemSession(input, deps);
  const { root, files } = session;
  const added = [];
  const changed = await changedFiles(session, deps);
  for (const file of new Set(input.paths)) {
    if (files.some((entry) => entry.path === file)) continue;
    const content = await contentOf(root, file, deps);
    if (content === undefined || !(await asCommitted(session, file))) changed.push(file);
    else added.push({ path: file, sha256: content, written: false });
  }
  if (changed.length > 0) return { result: 'changed', changed };
  if (added.length > 0) await session.write([...files, ...added]);
  return { result: 'ready', changed };
}

async function filesWroteOperation(input, deps) {
  const { sha256: expected } = input;
  if (expected !== undefined && input.paths.length !== 1) {
    fail('INVALID_INPUT', 'sha256 belongs to exactly one path', { field: 'sha256' });
  }
  const session = await itemSession(input, deps);
  const { root, files } = session;
  const missing = input.paths.filter((file) => !files.some((entry) => entry.path === file));
  if (missing.length > 0) {
    fail('FILE_NOT_BEGUN', 'files-begin did not take every path for this item', { paths: missing });
  }
  const next = [];
  const foreign = [];
  for (const entry of files) {
    if (!input.paths.includes(entry.path)) {
      next.push(entry);
      continue;
    }
    const content = await contentOf(root, entry.path, deps);
    // Somebody changed what the call wrote, so the content is not the item's and stays unknown to it.
    if (expected !== undefined && content !== expected) {
      foreign.push(entry.path);
      next.push(entry);
      continue;
    }
    if (content === undefined) {
      fail('FILE_UNSAFE', 'a written path is no bounded regular file', { path: entry.path });
    }
    // A call that wrote nothing makes no file the item's own.
    next.push({
      path: entry.path,
      sha256: content,
      written: entry.written || content !== entry.sha256,
    });
  }
  await session.write(next);
  const differing = await changedFiles({ root, files: next }, deps);
  const changed = [...new Set([...foreign, ...differing])];
  return { result: changed.length === 0 ? 'recorded' : 'changed', changed };
}

const entryOf = (stdout) => {
  const entries = zeroSeparated(stdout).map((line) => line.slice(0, line.indexOf('\t')).split(' '));
  return entries.length > 1 ? undefined : (entries[0] ?? null);
};

// Whether the index holds nothing of anybody else for a path whose file still has the item's content: it
// is HEAD's entry, or that content with HEAD's mode. `head` is HEAD's `[mode, oid]` or null.
async function indexIsOurs({ context, root }, file, { head, stored }) {
  const { stdout } = await git(context, root, [
    ...['--literal-pathspecs', 'ls-files', '-s', '-z', '--', file],
  ]);
  const index = entryOf(stdout);
  if (index === undefined) return false;
  if (index === null) return head === null || stored === null;
  const [mode, oid, stage] = index;
  if (stage !== '0' || (head !== null && mode !== head[0])) return false;
  if (head !== null && oid === head[1]) return true;
  return (
    stored !== null &&
    oid === (await gitText(context, root, ['hash-object', `--path=${file}`, '--', file]))
  );
}

// After a commit of the item every file is as HEAD holds it, and only the entry goes.
async function filesCleanOperation(input, deps) {
  const session = await itemSession(input, deps);
  const { context, root, files } = session;
  const done = { restored: [], deleted: [], left: [] };
  for (const { path: file, sha256: stored, written } of files) {
    if (await asCommitted(session, file)) continue;
    if (!written || (await contentOf(root, file, deps)) !== stored) {
      done.left.push(file);
      continue;
    }
    const tree = await git(context, root, [
      ...['--literal-pathspecs', 'ls-tree', '-z', 'HEAD', '--', file],
    ]);
    const listed = entryOf(tree.stdout);
    const head = listed ? [listed[0], listed[2]] : null;
    if (!(await indexIsOurs(session, file, { head, stored }))) {
      done.left.push(file);
      continue;
    }
    if (head !== null) {
      await git(context, root, [
        ...['--literal-pathspecs', 'restore', '--source=HEAD', '--staged', '--worktree'],
        ...['--', file],
      ]);
      done.restored.push(file);
    } else {
      await git(context, root, ['--literal-pathspecs', 'reset', '-q', '--', file]);
      await deps.fsPromises.rm(path.join(root, ...file.split('/')), { force: true });
      done.deleted.push(file);
    }
  }
  if (files.length > 0) await session.write([]);
  return { result: done.left.length === 0 ? 'clean' : 'left', ...done };
}

// ---------------------------------------------------------------------------------------------
// Whether a pull request belongs to a concept

// The delivery order files `base..head` adds, changes or removes, compared from the merge base.
async function changedOrderFiles({ context, cwd }, { base, head, artifactDir }) {
  const start = await gitText(context, cwd, ['merge-base', base, head]);
  const { stdout } = await git(context, cwd, [
    '--literal-pathspecs',
    'diff-tree',
    '-r',
    '-z',
    '--no-renames',
    '--name-only',
    start,
    head,
    '--',
    path.posix.join(artifactDir, 'archive'),
  ]);
  return zeroSeparated(stdout).filter((file) => file.endsWith(ORDER_FILE_SUFFIX));
}

// `evidence` names what makes the pull request one of a concept run: `archived-plans` of a package with a
// decision record, readable or not, `delivery-order`, or a `run` of this machine that recorded it. A plan a
// person implemented without a run may name a concept package too, but holds no record and proves nothing.
// `run` is the newest such run, open
// or closed, with the checkout it last integrated in. A run record that cannot be read may be the one of
// this pull request and is named in `unreadableRuns`.
async function pullRequestCheckOperation(input, deps) {
  const context = gitContext(deps);
  const { runtimeRoot, repository, pullRequest, ...range } = input;
  const { cwd: main, common } = await resolveRuntimeRoot(context, runtimeRoot);
  const cwd = await checkoutRoot(context, input.cwd, common);
  const plans = (await listArchivedConceptPlans(range, deps)).filter(({ concept, record }) =>
    concept === null ? record.marked === true : record.state !== 'absent',
  );
  const deliveryOrder = await changedOrderFiles({ context, cwd }, range);
  const runs = await readConceptRuns(
    { runtimeRoot: main, cwd },
    { runner: deps.runner, fsPromises: deps.fsPromises },
  );
  const recorded = runs
    .map(({ record }) => record)
    .filter((record) => record?.pullRequest === pullRequest)
    .filter(({ forgeRepository }) => [undefined, repository].includes(forgeRepository))
    .at(-1);
  const evidence = [
    ...(plans.length > 0 ? ['archived-plans'] : []),
    ...(deliveryOrder.length > 0 ? ['delivery-order'] : []),
    ...(recorded === undefined ? [] : ['run']),
  ];
  return {
    concept: evidence.length > 0,
    evidence,
    concepts: [...new Set(plans.map(({ concept }) => concept).filter((name) => name !== null))],
    deliveryOrder,
    run:
      recorded === undefined
        ? null
        : {
            conceptRunId: recorded.conceptRunId,
            concept: recorded.concept.artifactId,
            status: recorded.status,
            checkout: recorded.integration?.checkout ?? null,
          },
    unreadableRuns: runs
      .filter(({ blocker }) => blocker === 'run-record-invalid')
      .map(({ conceptRunId }) => conceptRunId),
  };
}

// ---------------------------------------------------------------------------------------------
// Envelope

const HANDLERS = Object.freeze({
  record: recordOperation,
  find: findOperation,
  change: changeOperation,
  'changes-render': changesRenderOperation,
  'changes-apply': changesApplyOperation,
  'pull-request-check': pullRequestCheckOperation,
  'commit-intent': commitIntentOperation,
  'commits-check': commitsCheckOperation,
  'commits-settle': commitsSettleOperation,
  'files-begin': filesBeginOperation,
  'files-wrote': filesWroteOperation,
  'files-clean': filesCleanOperation,
});

export async function executeOperation(operation, input = {}, deps = {}) {
  try {
    if (!CONCEPT_DECISIONS_OPERATIONS.includes(operation)) {
      fail('INVALID_INPUT', `unknown operation: ${operation}`);
    }
    if (typeof deps.runner !== 'function') {
      fail('INVALID_INPUT', 'concept-decisions requires a process runner');
    }
    requireInput(operation, input);
    const { repository } = input;
    const named = repository === undefined ? {} : { repository: withoutPort(repository) };
    const data = await HANDLERS[operation](
      { ...input, ...named },
      {
        ...deps,
        fsPromises: deps.fsPromises ?? fsPromises,
        now: deps.now ?? (() => Date.now()),
        randomHex: deps.randomHex ?? ((bytes) => randomBytes(bytes).toString('hex')),
      },
    );
    return { ok: true, operation, data };
  } catch (error) {
    return errorEnvelope(operation, error);
  }
}

export function errorEnvelope(operation, error) {
  const known = [
    ConceptDecisionsError,
    AutopilotError,
    ConceptRunApprovalError,
    RuntimeStateError,
  ].some((type) => error instanceof type);
  const details = known ? (error.details ?? {}) : {};
  return {
    ok: false,
    operation: CONCEPT_DECISIONS_OPERATIONS.includes(operation) ? operation : null,
    error: {
      code: known ? error.code : 'INTERNAL',
      message: error?.message ?? 'unexpected concept-decisions failure',
      ...(Object.keys(details).length > 0 ? { details } : {}),
    },
  };
}

export function exitCodeFor(envelope) {
  if (envelope.ok) return 0;
  return EXIT_CODES[envelope.error.code] ?? 1;
}
