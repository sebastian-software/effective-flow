// Runtime-state helper: whether a T3 Code build and driver are qualified for the merge-gate
// "Qualified wake" of `host-pr-watch` for one candidate case:
//
//   pr-watch qualification {cwd, host, build, driver, candidate}
//     -> {qualified: true|false, reason: null|"no-row"|"below-minimum"|"candidate-not-qualified"|
//                                        "build-unparseable"|"driver-unknown"|"record-invalid"}
//
// The operation is a pure, read-only lookup in `t3-pr-watch-qualification.json` beside this module.
// It proves nothing about the host: the caller supplies `serverVersion` from `t3_environment_read`
// as `build` and its own harness family as `driver`. A row is keyed by host, driver and host line
// (major.minor); a build qualifies when its major.minor equals the row's `hostLine`, its patch is
// at least the patch of `minimumBuild`, and the row lists the candidate. An unreadable or invalid
// shipped record is the answer `record-invalid`, never an error, so a caller treats it like every
// other refusal. Only `prWatchQualification`'s third parameter replaces the shipped record, for
// tests: no CLI argument, environment variable or path does.

import { fileURLToPath } from 'node:url';
import {
  OPERATION_KEYS,
  fail,
  makeContext,
  requireClosedKeys,
  requireObject,
  requireRootSyntax,
} from './effective-flow-state-core.mjs';
import { isObject, readBoundedFile } from './runtime-file-primitives.mjs';

export const T3_PR_WATCH_QUALIFICATION_FILE = 't3-pr-watch-qualification.json';
export const PR_WATCH_HOSTS = Object.freeze(['t3-code']);
export const PR_WATCH_DRIVERS = Object.freeze(['claude', 'codex']);
export const PR_WATCH_CANDIDATES = Object.freeze(['N1', 'N2']);
export const PR_WATCH_REASONS = Object.freeze([
  'no-row',
  'below-minimum',
  'candidate-not-qualified',
  'build-unparseable',
  'driver-unknown',
  'record-invalid',
]);
export const PR_WATCH_ROW_KEYS = Object.freeze([
  'host',
  'driver',
  'hostLine',
  'minimumBuild',
  'candidates',
  'assumptions',
  'acceptance',
]);
export const PR_WATCH_ACCEPTANCE_KEYS = Object.freeze(['doc', 'anchor']);
// The `Host build:` grammar of `host-pr-watch`: three dot-separated components of one to four
// digits each. Anything else is `build-unparseable`.
export const BUILD_PATTERN = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;
const HOST_LINE_PATTERN = /^(\d{1,4})\.(\d{1,4})$/;
const DOC_PATTERN = /^docs\/[A-Za-z0-9._/-]{1,240}\.md$/;
const ANCHOR_PATTERN = /^[a-z0-9][a-z0-9-]{0,127}$/;
const MAX_ASSUMPTION_LENGTH = 1024;
const MAX_INPUT_STRING_LENGTH = 64;
const MAX_RECORD_BYTES = 64 * 1024;
const RECORD_PATH = fileURLToPath(new URL(`./${T3_PR_WATCH_QUALIFICATION_FILE}`, import.meta.url));

function hasExactKeys(value, keys) {
  if (!isObject(value)) return false;
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => own.includes(key));
}

function parseBuild(value) {
  const match = typeof value === 'string' ? BUILD_PATTERN.exec(value) : null;
  return match ? match.slice(1).map(Number) : null;
}

// Validates the PR-watch qualification record and returns its rows. With
// `options.resolveAcceptance` (the build), every row's `acceptance` must also resolve:
// `resolveAcceptance(doc, anchor)` returns true. Throws an Error naming the first failed rule.
export function validateT3PrWatchQualification(table, options = {}) {
  const problem = (message) => {
    throw new Error(`T3 PR-watch qualification: ${message}`);
  };
  if (!hasExactKeys(table, ['schemaVersion', 'records'])) {
    problem('the record must be exactly {schemaVersion, records}');
  }
  if (table.schemaVersion !== 1) problem('schemaVersion must be 1');
  if (!Array.isArray(table.records)) problem('records must be an array');
  const seen = new Set();
  const rows = table.records.map((row, index) => {
    const at = `records[${index}]`;
    if (!hasExactKeys(row, PR_WATCH_ROW_KEYS)) {
      problem(`${at} must have exactly ${PR_WATCH_ROW_KEYS.join(', ')}`);
    }
    if (!PR_WATCH_HOSTS.includes(row.host)) problem(`${at}.host must be t3-code`);
    if (!PR_WATCH_DRIVERS.includes(row.driver)) {
      problem(`${at}.driver must be one of ${PR_WATCH_DRIVERS.join(', ')}`);
    }
    if (typeof row.hostLine !== 'string' || !HOST_LINE_PATTERN.test(row.hostLine)) {
      problem(`${at}.hostLine must be <major>.<minor>`);
    }
    const minimum = parseBuild(row.minimumBuild);
    if (minimum === null) problem(`${at}.minimumBuild must be <major>.<minor>.<patch>`);
    const line = HOST_LINE_PATTERN.exec(row.hostLine).slice(1).map(Number);
    if (minimum[0] !== line[0] || minimum[1] !== line[1]) {
      problem(`${at}.minimumBuild ${row.minimumBuild} lies outside host line ${row.hostLine}`);
    }
    if (
      !Array.isArray(row.candidates) ||
      row.candidates.length === 0 ||
      row.candidates.some((candidate) => !PR_WATCH_CANDIDATES.includes(candidate)) ||
      new Set(row.candidates).size !== row.candidates.length
    ) {
      problem(`${at}.candidates must be a nonempty subset of ${PR_WATCH_CANDIDATES.join(', ')}`);
    }
    if (
      !Array.isArray(row.assumptions) ||
      row.assumptions.length === 0 ||
      row.assumptions.some(
        (assumption) =>
          typeof assumption !== 'string' ||
          assumption.trim() === '' ||
          assumption.length > MAX_ASSUMPTION_LENGTH,
      )
    ) {
      problem(`${at}.assumptions must be a nonempty list of nonempty strings`);
    }
    const acceptance = row.acceptance;
    if (!hasExactKeys(acceptance, PR_WATCH_ACCEPTANCE_KEYS)) {
      problem(`${at}.acceptance must be exactly {doc, anchor}`);
    }
    if (
      typeof acceptance.doc !== 'string' ||
      !DOC_PATTERN.test(acceptance.doc) ||
      acceptance.doc.split('/').some((segment) => segment === '..' || segment === '.')
    ) {
      problem(`${at}.acceptance.doc must be a Markdown path below docs/`);
    }
    if (typeof acceptance.anchor !== 'string' || !ANCHOR_PATTERN.test(acceptance.anchor)) {
      problem(`${at}.acceptance.anchor must be a heading anchor`);
    }
    if (
      options.resolveAcceptance &&
      !options.resolveAcceptance(acceptance.doc, acceptance.anchor)
    ) {
      problem(`${at}.acceptance ${acceptance.doc}#${acceptance.anchor} does not resolve`);
    }
    const key = `${row.host}\u0000${row.driver}\u0000${row.hostLine}`;
    if (seen.has(key)) problem(`${at} repeats ${row.host}/${row.driver}/${row.hostLine}`);
    seen.add(key);
    return Object.freeze({
      host: row.host,
      driver: row.driver,
      line,
      minimumPatch: minimum[2],
      candidates: Object.freeze([...row.candidates]),
    });
  });
  return Object.freeze(rows);
}

// The answer for validated input facts and record rows; `rows` is null for a record that could not
// be read or validated.
export function decidePrWatchQualification({ host, build, driver, candidate }, rows) {
  const answer = (reason) => ({ qualified: reason === null, reason });
  if (!PR_WATCH_DRIVERS.includes(driver)) return answer('driver-unknown');
  const parsed = parseBuild(build);
  if (parsed === null) return answer('build-unparseable');
  if (rows === null) return answer('record-invalid');
  const row = rows.find(
    (entry) =>
      entry.host === host &&
      entry.driver === driver &&
      entry.line[0] === parsed[0] &&
      entry.line[1] === parsed[1],
  );
  if (!row) return answer('no-row');
  if (parsed[2] < row.minimumPatch) return answer('below-minimum');
  if (!row.candidates.includes(candidate)) return answer('candidate-not-qualified');
  return answer(null);
}

async function loadShippedRows(context) {
  const read = await readBoundedFile(context.fs, RECORD_PATH, MAX_RECORD_BYTES);
  if (read.state !== 'ok') return null;
  try {
    return validateT3PrWatchQualification(JSON.parse(read.content.toString('utf8')));
  } catch {
    return null;
  }
}

function requireInputString(value, label) {
  if (typeof value !== 'string' || value === '' || value.length > MAX_INPUT_STRING_LENGTH) {
    fail('INVALID_INPUT', `${label} must be a nonempty string of at most 64 characters`);
  }
  return value;
}

// `overlay` is the test-only replacement of the shipped record, a parsed record object. The
// dispatcher never passes it, so the shipped CLI always reads the shipped record.
export async function prWatchQualification(input, deps = {}, overlay) {
  requireObject(input, 'input');
  requireClosedKeys(input, OPERATION_KEYS['pr-watch qualification'], 'input');
  const context = makeContext(deps);
  await requireRootSyntax(input.cwd);
  const facts = {
    host: requireInputString(input.host, 'host'),
    build: requireInputString(input.build, 'build'),
    driver: requireInputString(input.driver, 'driver'),
    candidate: input.candidate,
  };
  if (!PR_WATCH_CANDIDATES.includes(facts.candidate)) {
    fail('INVALID_INPUT', `candidate must be one of ${PR_WATCH_CANDIDATES.join(', ')}`);
  }
  let rows;
  if (overlay === undefined) {
    rows = await loadShippedRows(context);
  } else {
    try {
      rows = validateT3PrWatchQualification(overlay);
    } catch {
      rows = null;
    }
  }
  return decidePrWatchQualification(facts, rows);
}
