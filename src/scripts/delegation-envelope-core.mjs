// Sender-side builder and validator for the message `merge-gate` hands to `iterate`.
//
// `build` turns structured input into the canonical envelope (six control lines, the optional
// progress, authorized-scope, review-fix validation, capacity wait and approval lines, an optional CI-repair
// instruction, the boundary token, the manifest, the delimiter, the body spans), checks
// its own output with the same structural validator `validate` uses, and writes it to a fresh file
// below `<cwd>/.effective-flow/merge-gate/` together with a snapshot of the expected structure.
// `validate` re-reads that file, binds it to the digest `build` returned, and re-runs the text-only
// structural checks against the snapshot. Neither operation ever scans the caller-supplied region
// below the delimiter for keywords; that region is only split on the boundary token and counted.
//
// `check-return` re-runs the full `validate` path and, from the verified snapshot only, decides
// whether a returned `Run state: relayed` round acted without a consumed approval: a returned
// commit, a stated outcome, deferred commands or a changed thread under an identifier the run
// minted is `approval-missing`; head movement alone is `unattributed-movement`.
//
// The receiver rules stated in `src/tools/iterate.md` stay the authoritative contract; this module
// implements the sender half of them plus that caller-side approval check, and nothing more. It is
// deterministic apart from the injected randomness, so a failure is never retried and never
// repaired best-effort.

import { createHash, randomBytes as cryptoRandomBytes } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, mkdir, open, realpath, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import {
  CAPACITY_WAIT_KEYWORD,
  formatCapacityWait,
  parseCapacityWait,
} from './capacity-wait-core.mjs';
import { MAX_INERT_IDENTIFIER, MAX_INERT_LISTED } from './repair-attempt-core.mjs';

// Snapshot versions, not wire headers. Context-free output retains the legacy version.
export const DELEGATION_ENVELOPE_VERSION = 2;
export const LEGACY_DELEGATION_ENVELOPE_VERSION = 1;
export const PROGRESS_KEYWORD = 'Progress context';
export const PROGRESS_RECEIVER_MARKER = '<!-- progress-context-receiver:1 -->';
const PROGRESS_CONTEXT_KEYS = Object.freeze(['version', 'parent', 'channel', 'dispatch']);
const UNSAFE_PROGRESS_CHARS = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/u;
// The optional authorized-scope line: one JSON object holding the stored scope record (sorted,
// de-duplicated PR paths with their merge-base and head SHAs) and the identifiers minted for the
// free-text repair and the Phase-4 correction bucket. It is version-neutral: legal under snapshot
// versions 1 and 2, and a snapshot without it stays valid. `merge-gate` makes it mandatory for its
// own delegations; `iterate.md` owns its meaning.
export const SCOPE_KEYWORD = 'Authorized scope';
const SCOPE_LINE_KEYS = Object.freeze(['version', 'scope', 'freeText', 'correction']);
const SCOPE_RECORD_KEYS = Object.freeze(['mergeBase', 'head', 'paths']);
const OBJECT_ID_FORMAT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const MINTED_IDENTIFIER = /^[A-Z0-9]{32,}$/;
// The optional review-fix validation line, `Review-fix validation: quick-candidate <baseCommit>`:
// merge-gate's quick candidate for one review-fix round, naming the full lowercase 40-hex base
// commit its CI detection used. It is never a required control keyword and is version-neutral like
// the scope line. It travels only beside the authorized-scope line and never in a CI repair (a
// delegation with an instruction); `iterate.md` owns its meaning.
export const REVIEW_FIX_VALIDATION_KEYWORD = 'Review-fix validation';
export const REVIEW_FIX_QUICK_CANDIDATE = 'quick-candidate';
const REVIEW_FIX_VALIDATION_KEYS = Object.freeze(['baseCommit']);
const BASE_COMMIT_FORMAT = /^[0-9a-f]{40}$/;
const REVIEW_FIX_VALIDATION_LINE = /^quick-candidate ([0-9a-f]{40})$/;

// The optional capacity wait line, `Capacity wait: budget=<minutes>m; deadline=<instant|unanchored>`:
// the run's one shared capacity wait budget and its anchored deadline, so a delegated round never
// starts a fresh clock. It is version-neutral, never a required control keyword, and legal in a
// review round and a CI repair alike; `capacity-wait-core.mjs` owns its form and
// `shared/capacity-refusal-retry.md` its meaning.
export { CAPACITY_WAIT_KEYWORD };

export const DELEGATION_ENVELOPE_OPERATIONS = Object.freeze([
  'build',
  'validate',
  'check-return',
  'check-review-fix-input',
]);

// `check-return` verdicts, most severe last, and the codes of the facts its `reasons` name.
export const CHECK_RETURN_VERDICTS = Object.freeze([
  'ok',
  'unattributed-movement',
  'approval-missing',
]);
export const CHECK_RETURN_REASON_CODES = Object.freeze([
  'returned-commit',
  'stated-outcome',
  'deferred-commands',
  'thread-change',
  'head-moved',
]);
export const RETURN_KEYWORDS = Object.freeze(['DONE', 'ABORT', 'BLOCKED-USER']);

export const DELEGATION_ENVELOPE_ERROR_CODES = Object.freeze([
  'INVALID_PAYLOAD',
  'INVALID_CWD',
  'UNSAFE_MANIFEST_VALUE',
  'UNSAFE_TARGET',
  'WRITE_FAILED',
  'DIGEST_MISMATCH',
  'SNAPSHOT_INVALID',
  'DELIMITER_MISSING',
  'CONTROL_LINE_MISSING',
  'CONTROL_LINE_DUPLICATED',
  'CONTROL_LINE_MISMATCH',
  'TOKEN_MISMATCH',
  'FILTER_MISMATCH',
  'MANIFEST_MISMATCH',
  'HEADER_MISMATCH',
  'SPAN_COUNT_MISMATCH',
  'REGION_NOT_EMPTY',
  'SELF_CHECK_FAILED',
  'INTERNAL_ERROR',
]);

const EXIT_CODES = Object.freeze({
  INVALID_PAYLOAD: 2,
  INVALID_CWD: 2,
  UNSAFE_MANIFEST_VALUE: 2,
  UNSAFE_TARGET: 3,
  // An I/O fault aborts the run exactly as an unsafe target does, so it keeps that exit code and
  // only the error code tells the operator which of the two happened.
  WRITE_FAILED: 3,
});

export const DELIMITER = '--- caller-supplied item text follows ---';

// The six control keywords in their canonical serialization order.
export const CONTROL_KEYWORDS = Object.freeze([
  'Item filter',
  'Summary comment',
  'Review guard',
  'Next steps',
  'Run state',
  'Language context',
]);

// Line prefixes an instruction line may not start with (after trimming), because each would be
// read as a control, manifest or token line above the delimiter.
export const INSTRUCTION_FORBIDDEN_PREFIXES = Object.freeze([
  'Item filter:',
  'Summary comment:',
  'Review guard:',
  'Next steps:',
  'Run state:',
  'Language context:',
  'Progress context:',
  'Authorized scope:',
  'Review-fix validation:',
  'Capacity wait:',
  'Approved outcomes:',
  'Item:',
  'Thread item:',
  'Boundary token:',
  'Host:',
  'Deferred gate:',
  'Deferred gate result:',
]);

export const LANGUAGE_CONTEXT_KEYS = Object.freeze([
  'source',
  'documentation.user',
  'documentation.technical',
  'workflow',
  'forge',
  'git',
]);

const LANGUAGE_VALUES = new Set(['de', 'en']);
// `relayed` means the user is reachable through the caller: a gate asks through the caller instead
// of degrading as under `non-interactive`. `build` and `validate` only validate and carry the value
// verbatim; `check-return` alone branches on it, and `iterate.md` owns its meaning.
export const RUN_STATES = Object.freeze(['gated', 'non-interactive', 'relayed']);
// The approval line: written only into the round that consumes a relayed `iterate-approval`
// answer, after the six control lines and optional progress context, and never a seventh required
// control line. It names every
// delegated item's minted identifier, in manifest order, with the outcome the user approved for it;
// `iterate.md` applies it as that round's Phase 2.5 approval.
export const APPROVAL_KEYWORD = 'Approved outcomes';
export const APPROVED_OUTCOME_VALUES = Object.freeze([
  'implemented',
  'deferred',
  'rejected',
  'unassessed',
]);
const APPROVAL_ENTRY = /^([A-Z0-9]{32,})=([a-z]+)$/;
const FIXED_CONTROL_VALUES = Object.freeze({
  summaryComment: 'suppressed',
  reviewGuard: 'established',
  nextSteps: 'suppressed',
});

const TOKEN_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
export const TOKEN_LENGTH = 40;
const MAX_DRAWS = 1000;

// Every character a reader might treat as ending a line: LF, CR (alone or in CRLF), VT (U+000B),
// FF (U+000C), the information separators FS, GS and RS (U+001C-U+001E, which Python's
// `str.splitlines` breaks on), NEL (U+0085), LINE SEPARATOR (U+2028) and PARAGRAPH SEPARATOR
// (U+2029).
const LINE_SPLIT = /\r\n|[\n\r\v\f\u001c-\u001e\u0085\u2028\u2029]/;
// Characters a manifest value may not contain, exactly: every C0 and C1 control character and DEL
// (`\p{Cc}`: U+0000-U+001F, U+007F-U+009F, which covers NUL, TAB, LF, VT, FF, CR, ESC, FS/GS/RS
// and NEL), LINE SEPARATOR and PARAGRAPH SEPARATOR (U+2028, U+2029), and the invisible
// zero-width and bidirectional format characters U+200B-U+200F, U+202A-U+202E, U+2060-U+2064,
// U+2066-U+2069 and U+FEFF.
const UNSAFE_MANIFEST_CHARS =
  /[\p{Cc}\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/u;
// A thread ID is an opaque forge token: GitHub GraphQL node IDs (`PRRT_kwDO…`) and Forgejo/Gitea
// numeric IDs both fit. Whitespace, `,` (the Item filter separator) and `|` never do.
const THREAD_ID_FORMAT = /^[A-Za-z0-9_\-:.=/+]+$/;
const DIGITS = /^[0-9]+$/;
export const MESSAGE_NAME = /^[1-9]\d*-round[1-9]\d*-[0-9a-f]{32}\.txt$/;
const DIGEST_FORMAT = /^sha256:[0-9a-f]{64}$/;

export class DelegationEnvelopeError extends Error {
  constructor(code, message, position) {
    super(message);
    this.name = 'DelegationEnvelopeError';
    this.code = code;
    this.position = position;
    this.exitCode = EXIT_CODES[code] ?? 1;
  }
}

function fail(code, message, position) {
  throw new DelegationEnvelopeError(code, message, position);
}

// ---------------------------------------------------------------------------------------------
// Input validation

// JSON.parse alone discards duplicate keys. Scan only already-valid JSON tokens, tracking each
// object's decoded keys (including escaped equivalents); quoted punctuation never changes depth.
// The same boundary protects stdin, persisted snapshots and the progress line's JSON value.
export function parseEnvelopeJson(text, label = 'input', code = 'INVALID_PAYLOAD') {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail(code, `${label} is not valid JSON`);
  }
  const stack = [];
  for (const [token] of text.matchAll(/"(?:\\.|[^"\\])*"|[{}\[\],]/g)) {
    const current = stack.at(-1);
    if (token === '{' || token === '[') {
      stack.push(token === '{' ? { keys: new Set(), expectsKey: true } : null);
    } else if (token === '}' || token === ']') {
      stack.pop();
    } else if (token === ',') {
      if (current) current.expectsKey = true;
    } else if (current?.expectsKey) {
      const key = JSON.parse(token);
      if (current.keys.has(key)) fail(code, `${label} contains a duplicate JSON key`);
      current.keys.add(key);
      current.expectsKey = false;
    }
  }
  return parsed;
}

function requireObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('INVALID_PAYLOAD', `${label} must be a JSON object`);
  }
  return value;
}

// A string with a lone surrogate has no UTF-8 encoding: writing it would silently substitute
// U+FFFD, so the file would no longer carry what the caller supplied.
function requireWellFormed(value, label) {
  if (!value.isWellFormed()) {
    fail('INVALID_PAYLOAD', `${label} is not well-formed Unicode (lone surrogate)`);
  }
  return value;
}

function requireString(value, label) {
  if (typeof value !== 'string') fail('INVALID_PAYLOAD', `${label} must be a string`);
  return requireWellFormed(value, label);
}

function requireNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    fail('INVALID_PAYLOAD', `${label} must be a non-empty string`);
  }
  return requireWellFormed(value, label);
}

// Accepts a safe positive integer or a digit-only string (forge numbers arrive either way) and
// returns the number.
function requirePositiveInteger(value, label) {
  const number = typeof value === 'string' && DIGITS.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(number) || number < 1) {
    fail('INVALID_PAYLOAD', `${label} must be a positive integer or a digit-only string`);
  }
  return number;
}

// Forge IDs arrive as JSON numbers (GitHub REST review `id`, Forgejo/Gitea IDs) or as strings. A
// safe positive integer is normalized to its decimal string before any check or serialization.
function normalizeForgeId(value) {
  return Number.isSafeInteger(value) && value >= 1 ? String(value) : value;
}

// A manifest value must survive the round trip through one `key=value` field of a single manifest
// line: no control, line-terminating or invisible format character, no `|` (the field separator),
// no leading or trailing whitespace.
function requireManifestValue(value, label, { threadId = false } = {}) {
  requireString(value, label);
  if (value.trim() === '') {
    fail('UNSAFE_MANIFEST_VALUE', `${label} must not be empty or whitespace-only`);
  }
  if (UNSAFE_MANIFEST_CHARS.test(value)) {
    fail(
      'UNSAFE_MANIFEST_VALUE',
      `${label} contains a control, line-terminating or invisible format character`,
    );
  }
  if (value !== value.trim()) {
    fail('UNSAFE_MANIFEST_VALUE', `${label} has leading or trailing whitespace`);
  }
  if (value.includes('|')) {
    fail('UNSAFE_MANIFEST_VALUE', `${label} contains the manifest separator "|"`);
  }
  if (threadId && !THREAD_ID_FORMAT.test(value)) {
    fail('UNSAFE_MANIFEST_VALUE', `${label} must be a single token of [A-Za-z0-9_\\-:.=/+]`);
  }
  return value;
}

function normalizeLanguageContext(value) {
  requireObject(value, 'languageContext');
  const keys = Object.keys(value);
  if (
    keys.length !== LANGUAGE_CONTEXT_KEYS.length ||
    keys.some((key) => !LANGUAGE_CONTEXT_KEYS.includes(key))
  ) {
    fail(
      'INVALID_PAYLOAD',
      `languageContext must contain exactly ${LANGUAGE_CONTEXT_KEYS.join(', ')}`,
    );
  }
  for (const key of LANGUAGE_CONTEXT_KEYS) {
    if (!LANGUAGE_VALUES.has(value[key])) {
      fail('INVALID_PAYLOAD', `languageContext.${key} must be de or en`);
    }
  }
  return Object.fromEntries(LANGUAGE_CONTEXT_KEYS.map((key) => [key, value[key]]));
}

function normalizeProgressContext(value) {
  requireObject(value, 'progressContext');
  const keys = Object.keys(value);
  if (
    keys.length !== PROGRESS_CONTEXT_KEYS.length ||
    keys.some((key) => !PROGRESS_CONTEXT_KEYS.includes(key))
  ) {
    fail(
      'INVALID_PAYLOAD',
      'progressContext must contain exactly version, parent, channel, dispatch',
    );
  }
  if (value.version !== 1) fail('INVALID_PAYLOAD', 'progressContext.version must be 1');
  const context = { version: 1 };
  for (const key of PROGRESS_CONTEXT_KEYS.slice(1)) {
    const field = requireNonEmptyString(value[key], `progressContext.${key}`);
    if (UNSAFE_PROGRESS_CHARS.test(field)) {
      fail(
        'INVALID_PAYLOAD',
        `progressContext.${key} contains a control, line or invisible character`,
      );
    }
    context[key] = field;
  }
  return context;
}

function normalizeProgressReceiver(value) {
  requireObject(value, 'progressReceiver');
  if (Object.keys(value).length !== 1 || !Object.hasOwn(value, 'skillRoot')) {
    fail('INVALID_PAYLOAD', 'progressReceiver must contain exactly skillRoot');
  }
  const skillRoot = requireNonEmptyString(value.skillRoot, 'progressReceiver.skillRoot');
  if (!path.isAbsolute(skillRoot) || UNSAFE_PROGRESS_CHARS.test(skillRoot)) {
    fail('INVALID_PAYLOAD', 'progressReceiver.skillRoot must be a safe absolute path');
  }
  return { skillRoot };
}

function requireExactKeys(value, keys, label, code = 'INVALID_PAYLOAD') {
  const actual = Object.keys(value);
  if (actual.length !== keys.length || actual.some((key) => !keys.includes(key))) {
    fail(code, `${label} must contain exactly ${keys.join(', ')}`);
  }
}

// One repository-relative scope path. It travels inside a JSON control line, so it must not carry
// a character that could end or hide part of that line, and it must not name a place outside the
// checkout.
function requireScopePath(value, label) {
  requireNonEmptyString(value, label);
  if (UNSAFE_MANIFEST_CHARS.test(value)) {
    fail(
      'UNSAFE_MANIFEST_VALUE',
      `${label} contains a control, line-terminating or invisible format character`,
    );
  }
  if (value.startsWith('/') || value.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(value)) {
    fail('UNSAFE_MANIFEST_VALUE', `${label} must be a repository-relative path`);
  }
  if (value.split(/[\\/]/).includes('..')) {
    fail('UNSAFE_MANIFEST_VALUE', `${label} must not contain a ".." segment`);
  }
  return value;
}

// The stored scope record: exactly `mergeBase`, `head` and `paths`, returned with sorted,
// de-duplicated paths.
function normalizeAuthorizedScope(value) {
  requireObject(value, 'authorizedScope');
  requireExactKeys(value, SCOPE_RECORD_KEYS, 'authorizedScope');
  for (const key of ['mergeBase', 'head']) {
    if (typeof value[key] !== 'string' || !OBJECT_ID_FORMAT.test(value[key])) {
      fail('INVALID_PAYLOAD', `authorizedScope.${key} must be a full lowercase object id`);
    }
  }
  if (!Array.isArray(value.paths))
    fail('INVALID_PAYLOAD', 'authorizedScope.paths must be an array');
  const paths = value.paths.map((entry, index) =>
    requireScopePath(entry, `authorizedScope.paths[${index}]`),
  );
  return { mergeBase: value.mergeBase, head: value.head, paths: [...new Set(paths)].sort() };
}

// Parses one scope line value strictly; its canonical serialization is the only accepted form.
function normalizeScopeLine(value) {
  requireObject(value, 'authorized scope line');
  requireExactKeys(value, SCOPE_LINE_KEYS, 'authorized scope line');
  if (value.version !== 1) fail('INVALID_PAYLOAD', 'authorized scope line version must be 1');
  const scope = normalizeAuthorizedScope(value.scope);
  for (const key of ['freeText', 'correction']) {
    if (typeof value[key] !== 'string' || !MINTED_IDENTIFIER.test(value[key])) {
      fail('INVALID_PAYLOAD', `authorized scope line ${key} must be a minted identifier`);
    }
  }
  if (value.freeText === value.correction) {
    fail('INVALID_PAYLOAD', 'authorized scope line identifiers must differ');
  }
  return { version: 1, scope, freeText: value.freeText, correction: value.correction };
}

function requireCanonicalScopeLine(text) {
  const line = normalizeScopeLine(parseEnvelopeJson(text, 'authorized scope line'));
  if (JSON.stringify(line) !== text) {
    fail('INVALID_PAYLOAD', 'authorized scope line is not canonical');
  }
  return line;
}

// The review-fix quick candidate: exactly `baseCommit`, a full lowercase 40-hex commit SHA.
function normalizeReviewFixValidation(value) {
  requireObject(value, 'reviewFixValidation');
  requireExactKeys(value, REVIEW_FIX_VALIDATION_KEYS, 'reviewFixValidation');
  if (typeof value.baseCommit !== 'string' || !BASE_COMMIT_FORMAT.test(value.baseCommit)) {
    fail('INVALID_PAYLOAD', 'reviewFixValidation.baseCommit must be a full lowercase 40-hex SHA');
  }
  return { baseCommit: value.baseCommit };
}

// The line value for one candidate; its only accepted form.
export function reviewFixValidationValue({ baseCommit }) {
  return `${REVIEW_FIX_QUICK_CANDIDATE} ${baseCommit}`;
}

// Parses one review-fix validation line value strictly; returns its base commit, or null.
export function parseReviewFixValidation(value) {
  if (typeof value !== 'string') return null;
  const match = REVIEW_FIX_VALIDATION_LINE.exec(value);
  return match ? match[1] : null;
}

// The receiver sees the original invocation, without access to the sender's snapshot.
function checkReviewFixInput(input) {
  requireObject(input, 'input');
  // The host may attach cwd to a helper call. This parser never uses it.
  const { cwd, ...payload } = input;
  requireExactKeys(payload, ['invocation'], 'input');
  if (typeof input.invocation !== 'string') {
    fail('INVALID_PAYLOAD', 'invocation must be a string');
  }
  const lines = splitLines(input.invocation);
  const boundary = lines.indexOf(DELIMITER);
  const header = boundary === -1 ? [] : lines.slice(0, boundary).map((line) => line.trimStart());
  if (!header.some((line) => line.startsWith(SCOPE_KEYWORD + ':'))) return { status: 'full' };

  const prefix = REVIEW_FIX_VALIDATION_KEYWORD + ':';
  const switches = header.filter((line) => line.startsWith(prefix));
  if (switches.length === 0) return { status: 'full' };
  if (switches.length > 1) return { status: 'refused', reason: 'duplicated control line' };

  const baseCommit = parseReviewFixValidation(switches[0].slice(prefix.length).trim());
  if (baseCommit === null) {
    return { status: 'refused', reason: 'unparseable review-fix validation switch' };
  }
  return { status: 'quick-candidate', baseCommit };
}

// Callers can copy the exact unanchored sentinel from the capacity line. Normalize that spelling
// to the same absent deadline as JSON null before validating the budget or an anchored instant.
function normalizeCapacityWait(value) {
  requireObject(value, 'capacityWait');
  requireExactKeys(value, ['budgetMinutes', 'deadline'], 'capacityWait');
  const deadline = value.deadline === 'unanchored' ? null : value.deadline;
  try {
    return formatCapacityWait({ budgetMinutes: value.budgetMinutes, deadline });
  } catch (error) {
    fail('INVALID_PAYLOAD', `capacityWait is invalid: ${error.message}`);
  }
}

// `approvedOutcomes` maps every delegated item's durable key to its approved outcome. It is legal
// only beside `runState: non-interactive`, because only the approval round carries it, and it must
// name exactly the durable keys of the thread and body items, so no item travels unapproved and no
// approval names an item this round does not delegate.
function normalizeApprovedOutcomes(value, runState, durableKeys) {
  requireObject(value, 'approvedOutcomes');
  if (runState !== 'non-interactive') {
    fail('INVALID_PAYLOAD', 'approvedOutcomes requires runState non-interactive');
  }
  const entries = Object.entries(value);
  if (entries.length === 0) fail('INVALID_PAYLOAD', 'approvedOutcomes must not be empty');
  const approved = new Map();
  for (const [durableKey, outcome] of entries) {
    if (!durableKeys.has(durableKey)) {
      fail('INVALID_PAYLOAD', `approvedOutcomes names ${durableKey}, which is no delegated item`);
    }
    if (!APPROVED_OUTCOME_VALUES.includes(outcome)) {
      fail(
        'INVALID_PAYLOAD',
        `approvedOutcomes.${durableKey} must be ${APPROVED_OUTCOME_VALUES.join(', ')}`,
      );
    }
    approved.set(durableKey, outcome);
  }
  if (approved.size !== durableKeys.size) {
    fail('INVALID_PAYLOAD', 'approvedOutcomes must name every thread and body item');
  }
  return approved;
}

export function normalizeBuildInput(input) {
  requireObject(input, 'input');
  const cwd = requireNonEmptyString(input.cwd, 'cwd');
  const pr = requirePositiveInteger(input.pr, 'pr');
  const round = requirePositiveInteger(input.round, 'round');
  for (const [field, expected] of Object.entries(FIXED_CONTROL_VALUES)) {
    if (input[field] !== expected) fail('INVALID_PAYLOAD', `${field} must be ${expected}`);
  }
  if (!RUN_STATES.includes(input.runState)) {
    fail('INVALID_PAYLOAD', 'runState must be gated, non-interactive or relayed');
  }
  const languageContext = normalizeLanguageContext(input.languageContext);
  // Validate requested metadata before receiver selection: unsupported receivers never excuse
  // malformed context, and no untrusted item, instruction or approval supplies these fields.
  const progressContext =
    input.progressContext === undefined ? null : normalizeProgressContext(input.progressContext);
  const progressReceiver =
    input.progressReceiver === undefined ? null : normalizeProgressReceiver(input.progressReceiver);
  const authorizedScope =
    input.authorizedScope === undefined || input.authorizedScope === null
      ? null
      : normalizeAuthorizedScope(input.authorizedScope);
  const reviewFixValidation =
    input.reviewFixValidation === undefined || input.reviewFixValidation === null
      ? null
      : normalizeReviewFixValidation(input.reviewFixValidation);

  const capacityWait =
    input.capacityWait === undefined || input.capacityWait === null
      ? null
      : normalizeCapacityWait(input.capacityWait);

  const rawThreads = input.threadItems ?? [];
  const rawBodies = input.bodyItems ?? [];
  if (!Array.isArray(rawThreads)) fail('INVALID_PAYLOAD', 'threadItems must be an array');
  if (!Array.isArray(rawBodies)) fail('INVALID_PAYLOAD', 'bodyItems must be an array');

  const durableKeys = new Set();
  const claimDurableKey = (value, label) => {
    requireNonEmptyString(value, label);
    if (durableKeys.has(value)) fail('INVALID_PAYLOAD', `${label} duplicates another durableKey`);
    durableKeys.add(value);
    return value;
  };

  const threadIds = new Set();
  const threadItems = rawThreads.map((item, index) => {
    const label = `threadItems[${index}]`;
    requireObject(item, label);
    const durableKey = claimDurableKey(item.durableKey, `${label}.durableKey`);
    const threadId = requireManifestValue(normalizeForgeId(item.threadId), `${label}.threadId`, {
      threadId: true,
    });
    if (threadIds.has(threadId)) {
      fail('INVALID_PAYLOAD', `${label}.threadId duplicates another thread item`);
    }
    threadIds.add(threadId);
    return { durableKey, threadId };
  });

  const bodyItems = rawBodies.map((item, index) => {
    const label = `bodyItems[${index}]`;
    requireObject(item, label);
    const durableKey = claimDurableKey(item.durableKey, `${label}.durableKey`);
    if (item.reviewId === undefined || item.reviewId === null || item.reviewId === '') {
      fail('INVALID_PAYLOAD', `${label}.reviewId is required`);
    }
    const reviewId = requireManifestValue(normalizeForgeId(item.reviewId), `${label}.reviewId`);
    // Absent provenance is refused per item later, never synthesized; present but unsafe fails.
    // A whitespace-only value carries no provenance either, so it counts as absent and stays a
    // per-item refusal instead of stopping the whole run as a sender-contract error.
    const provenance = (field) =>
      item[field] === undefined ||
      item[field] === null ||
      (typeof item[field] === 'string' && item[field].trim() === '')
        ? null
        : requireManifestValue(item[field], `${label}.${field}`);
    const author = provenance('author');
    const url = provenance('url');
    const text = requireString(item.text, `${label}.text`);
    return { durableKey, reviewId, author, url, text };
  });

  let instruction = null;
  if (input.instruction !== undefined && input.instruction !== null) {
    instruction = requireNonEmptyString(input.instruction, 'instruction');
  }
  // The receiver honours the candidate only beside the scope line, and a CI repair always
  // validates `full`, so either combination is a sender error rather than an inert line.
  if (reviewFixValidation !== null && authorizedScope === null) {
    fail('INVALID_PAYLOAD', 'reviewFixValidation requires authorizedScope');
  }
  if (reviewFixValidation !== null && instruction !== null) {
    fail('INVALID_PAYLOAD', 'reviewFixValidation is never carried by a CI repair instruction');
  }

  const approvedOutcomes =
    input.approvedOutcomes === undefined || input.approvedOutcomes === null
      ? null
      : normalizeApprovedOutcomes(input.approvedOutcomes, input.runState, durableKeys);

  return {
    cwd,
    pr,
    round,
    summaryComment: input.summaryComment,
    reviewGuard: input.reviewGuard,
    nextSteps: input.nextSteps,
    runState: input.runState,
    languageContext,
    progressContext,
    progressReceiver,
    authorizedScope,
    reviewFixValidation,
    capacityWait,
    threadItems,
    bodyItems,
    instruction,
    approvedOutcomes,
  };
}

// ---------------------------------------------------------------------------------------------
// Refusals

function splitLines(text) {
  return text.split(LINE_SPLIT);
}

// Returns the 1-based line of the first instruction line the receiver would misread, or null.
export function findInstructionViolation(instruction) {
  const lines = splitLines(instruction);
  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();
    if (trimmed === DELIMITER) return { line: index + 1, reason: 'delimiter' };
    const prefix = INSTRUCTION_FORBIDDEN_PREFIXES.find((candidate) =>
      trimmed.startsWith(candidate),
    );
    if (prefix) return { line: index + 1, reason: 'control-prefix', prefix };
  }
  return null;
}

// Returns the refusal reason for one body text, or null when the body can be delegated.
export function bodyRefusalReason(text) {
  if (text.trim() === '') return 'empty-body';
  if (splitLines(text).some((line) => line.trim() === DELIMITER)) return 'delimiter';
  return null;
}

// ---------------------------------------------------------------------------------------------
// Token and identifier minting

// Draws one uppercase-alphanumeric string by rejection sampling, so every character is uniform
// over the 36-symbol alphabet.
export function mintToken(randomBytes = cryptoRandomBytes, length = TOKEN_LENGTH) {
  const limit = 256 - (256 % TOKEN_ALPHABET.length);
  let out = '';
  while (out.length < length) {
    const bytes = randomBytes(length * 2);
    for (const byte of bytes) {
      if (byte >= limit) continue;
      out += TOKEN_ALPHABET[byte % TOKEN_ALPHABET.length];
      if (out.length === length) break;
    }
  }
  return out;
}

function drawDistinct(randomBytes, collides) {
  for (let attempt = 0; attempt < MAX_DRAWS; attempt += 1) {
    const candidate = mintToken(randomBytes);
    if (!collides(candidate)) return candidate;
  }
  fail('INTERNAL_ERROR', `could not draw a collision-free value in ${MAX_DRAWS} attempts`);
}

function callerValues(normalized) {
  const values = [];
  if (normalized.instruction !== null) values.push(normalized.instruction);
  if (normalized.progressContext !== null) values.push(JSON.stringify(normalized.progressContext));
  if (normalized.authorizedScope !== null) {
    const { mergeBase, head, paths } = normalized.authorizedScope;
    values.push(mergeBase, head, ...paths);
  }
  if (normalized.reviewFixValidation !== null)
    values.push(normalized.reviewFixValidation.baseCommit);
  if (normalized.capacityWait !== null) values.push(normalized.capacityWait);
  for (const item of normalized.threadItems) values.push(item.durableKey, item.threadId);
  for (const item of normalized.bodyItems) {
    values.push(item.durableKey, item.reviewId, item.author, item.url, item.text);
  }
  return values.filter((value) => value !== null);
}

// ---------------------------------------------------------------------------------------------
// Serialization

export function itemFilterValue(threadIds) {
  return threadIds.length === 0 ? 'free-text-only' : `threads=${threadIds.join(',')}`;
}

export function languageContextValue(languageContext) {
  return LANGUAGE_CONTEXT_KEYS.map((key) => `${key}=${languageContext[key]}`).join('; ');
}

// The approval line's value: `<identifier>=<outcome>` per delegated item, in manifest order.
export function approvedOutcomesValue(entries) {
  return entries.map(({ identifier, outcome }) => `${identifier}=${outcome}`).join(',');
}

// Parses an approval value strictly; returns the ordered entries, or null for any other form.
export function parseApprovedOutcomes(value) {
  if (typeof value !== 'string' || value === '') return null;
  const entries = [];
  for (const part of value.split(',')) {
    const match = APPROVAL_ENTRY.exec(part);
    if (!match || !APPROVED_OUTCOME_VALUES.includes(match[2])) return null;
    entries.push({ identifier: match[1], outcome: match[2] });
  }
  return entries;
}

function manifestIdentifierOf(line) {
  const prefix = line.startsWith('Thread item: ') ? 'Thread item: ' : 'Item: ';
  const end = line.indexOf(' | ', prefix.length);
  return end === -1 ? null : line.slice(prefix.length, end);
}

export function threadItemLine(identifier, threadId) {
  return `Thread item: ${identifier} | thread=${threadId}`;
}

export function bodyItemLine(identifier, { reviewId, author, url }) {
  return `Item: ${identifier} | review=${reviewId} | author=${author} | url=${url}`;
}

// The entries above the delimiter, in order: six control lines, optional progress context, the
// optional authorized scope, the optional review-fix validation line, the optional capacity wait
// line, the approval line when the
// control values carry one, the instruction (one entry, which may itself span lines), the token
// line, the manifest lines.
export function headerLines({ controlValues, instruction, token, manifestLines }) {
  const lines = CONTROL_KEYWORDS.map((keyword) => `${keyword}: ${controlValues[keyword]}`);
  if (controlValues[PROGRESS_KEYWORD] !== undefined) {
    lines.push(`${PROGRESS_KEYWORD}: ${controlValues[PROGRESS_KEYWORD]}`);
  }
  if (controlValues[SCOPE_KEYWORD] !== undefined) {
    lines.push(`${SCOPE_KEYWORD}: ${controlValues[SCOPE_KEYWORD]}`);
  }
  if (controlValues[REVIEW_FIX_VALIDATION_KEYWORD] !== undefined) {
    lines.push(`${REVIEW_FIX_VALIDATION_KEYWORD}: ${controlValues[REVIEW_FIX_VALIDATION_KEYWORD]}`);
  }
  if (controlValues[CAPACITY_WAIT_KEYWORD] !== undefined) {
    lines.push(`${CAPACITY_WAIT_KEYWORD}: ${controlValues[CAPACITY_WAIT_KEYWORD]}`);
  }
  if (controlValues[APPROVAL_KEYWORD] !== undefined) {
    lines.push(`${APPROVAL_KEYWORD}: ${controlValues[APPROVAL_KEYWORD]}`);
  }
  if (instruction !== null && instruction !== undefined) lines.push(instruction);
  lines.push(`Boundary token: ${token}`, ...manifestLines);
  return lines;
}

// Pure serializer: the parts are already validated and minted.
export function serializeEnvelope(parts) {
  const { token, spans } = parts;
  let text = [...headerLines(parts), DELIMITER].join('\n');
  if (spans.length > 0) text += `\n${spans.join(`\n${token}\n`)}`;
  return text;
}

// ---------------------------------------------------------------------------------------------
// Structural validation (text-only)

function requireSnapshot(snapshot) {
  const invalid = (detail) => fail('SNAPSHOT_INVALID', `snapshot is invalid: ${detail}`);
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot))
    invalid('not an object');
  if (
    ![LEGACY_DELEGATION_ENVELOPE_VERSION, DELEGATION_ENVELOPE_VERSION].includes(snapshot.version)
  ) {
    invalid('unsupported version');
  }
  if (typeof snapshot.token !== 'string' || !/^[A-Z0-9]{32,}$/.test(snapshot.token)) {
    invalid('token');
  }
  const controls = snapshot.controlValues;
  if (!controls || typeof controls !== 'object' || Array.isArray(controls)) {
    invalid('controlValues');
  }
  const allowedControls = [
    ...CONTROL_KEYWORDS,
    PROGRESS_KEYWORD,
    SCOPE_KEYWORD,
    REVIEW_FIX_VALIDATION_KEYWORD,
    CAPACITY_WAIT_KEYWORD,
    APPROVAL_KEYWORD,
  ];
  if (Object.keys(controls).some((key) => !allowedControls.includes(key)))
    invalid('unknown controlValues key');
  const progress = controls[PROGRESS_KEYWORD];
  const progressCount = progress === undefined ? 0 : 1;
  if ((snapshot.version === DELEGATION_ENVELOPE_VERSION) !== (progressCount === 1)) {
    invalid('progress context and snapshot version disagree');
  }
  if (progress !== undefined) {
    try {
      if (typeof progress !== 'string') invalid(`controlValues.${PROGRESS_KEYWORD}`);
      const context = normalizeProgressContext(parseEnvelopeJson(progress, 'progress context'));
      if (JSON.stringify(context) !== progress) invalid('progress context is not canonical');
    } catch {
      invalid(`controlValues.${PROGRESS_KEYWORD}`);
    }
  }
  // Version-neutral: the scope line is legal under either snapshot version.
  const scopeLine = controls[SCOPE_KEYWORD];
  const scopeCount = scopeLine === undefined ? 0 : 1;
  if (scopeLine !== undefined) {
    try {
      if (typeof scopeLine !== 'string') invalid(`controlValues.${SCOPE_KEYWORD}`);
      requireCanonicalScopeLine(scopeLine);
    } catch {
      invalid(`controlValues.${SCOPE_KEYWORD}`);
    }
  }
  // Version-neutral as well, and legal only beside the scope line.
  const reviewFixLine = controls[REVIEW_FIX_VALIDATION_KEYWORD];
  const reviewFixCount = reviewFixLine === undefined ? 0 : 1;
  if (reviewFixLine !== undefined) {
    if (parseReviewFixValidation(reviewFixLine) === null) {
      invalid(`controlValues.${REVIEW_FIX_VALIDATION_KEYWORD}`);
    }
    if (scopeLine === undefined) {
      invalid(`controlValues.${REVIEW_FIX_VALIDATION_KEYWORD} requires ${SCOPE_KEYWORD}`);
    }
  }
  // Version-neutral and independent of every other optional line.
  const capacityLine = controls[CAPACITY_WAIT_KEYWORD];
  const capacityCount = capacityLine === undefined ? 0 : 1;
  if (capacityLine !== undefined && parseCapacityWait(capacityLine) === null) {
    invalid(`controlValues.${CAPACITY_WAIT_KEYWORD}`);
  }
  for (const keyword of CONTROL_KEYWORDS) {
    if (typeof controls[keyword] !== 'string') invalid(`controlValues.${keyword}`);
  }
  if (
    !Array.isArray(snapshot.manifestLines) ||
    snapshot.manifestLines.some((line) => typeof line !== 'string')
  ) {
    invalid('manifestLines');
  }
  if (
    !Array.isArray(snapshot.threadIds) ||
    snapshot.threadIds.some((id) => typeof id !== 'string')
  ) {
    invalid('threadIds');
  }
  if (!Number.isSafeInteger(snapshot.itemCount) || snapshot.itemCount < 0) invalid('itemCount');
  const threadLines = snapshot.manifestLines.filter((line) => line.startsWith('Thread item: '));
  const itemLines = snapshot.manifestLines.filter((line) => line.startsWith('Item: '));
  if (threadLines.length + itemLines.length !== snapshot.manifestLines.length) {
    invalid('manifestLines contain a line that is neither a Thread item nor an Item');
  }
  if (threadLines.length !== snapshot.threadIds.length || itemLines.length !== snapshot.itemCount) {
    invalid('manifest counts disagree with threadIds or itemCount');
  }
  if (snapshot.threadIds.some((id, index) => id !== threadIdOf(threadLines[index]))) {
    invalid('threadIds differ from the Thread item lines');
  }
  if (controls['Item filter'] !== itemFilterValue(snapshot.threadIds)) {
    invalid('controlValues.Item filter disagrees with threadIds');
  }
  const approval = controls[APPROVAL_KEYWORD];
  const approvalCount = approval === undefined ? 0 : 1;
  if (approval !== undefined) {
    const entries = parseApprovedOutcomes(approval);
    if (!entries) invalid(`controlValues.${APPROVAL_KEYWORD}`);
    if (controls['Run state'] !== 'non-interactive') {
      invalid(`controlValues.${APPROVAL_KEYWORD} requires Run state non-interactive`);
    }
    const identifiers = snapshot.manifestLines.map(manifestIdentifierOf);
    if (
      entries.length !== identifiers.length ||
      entries.some(({ identifier }, index) => identifier !== identifiers[index])
    ) {
      invalid(`controlValues.${APPROVAL_KEYWORD} disagrees with the manifest identifiers`);
    }
  }
  // The header must be exactly the control lines, an optional instruction, the token line and the
  // manifest lines the rest of the snapshot declares.
  const header = snapshot.headerLines;
  if (!Array.isArray(header) || header.some((line) => typeof line !== 'string')) {
    invalid('headerLines');
  }
  const instructionCount =
    header.length -
    CONTROL_KEYWORDS.length -
    progressCount -
    scopeCount -
    reviewFixCount -
    capacityCount -
    approvalCount -
    1 -
    snapshot.manifestLines.length;
  if (instructionCount !== 0 && instructionCount !== 1) invalid('headerLines length');
  // A CI repair never carries the review-fix line, so a tampered snapshot cannot pair them either.
  if (instructionCount === 1 && reviewFixCount === 1) {
    invalid(
      `controlValues.${REVIEW_FIX_VALIDATION_KEYWORD} is never carried beside an instruction`,
    );
  }
  const expected = headerLines({
    controlValues: controls,
    instruction:
      instructionCount === 1
        ? header[
            CONTROL_KEYWORDS.length +
              progressCount +
              scopeCount +
              reviewFixCount +
              capacityCount +
              approvalCount
          ]
        : null,
    token: snapshot.token,
    manifestLines: snapshot.manifestLines,
  });
  if (expected.some((line, index) => line !== header[index])) {
    invalid('headerLines disagree with the control values, token or manifest');
  }
  return snapshot;
}

function threadIdOf(line) {
  const marker = ' | thread=';
  const at = line.lastIndexOf(marker);
  return at === -1 ? null : line.slice(at + marker.length);
}

// Runs the text-only structural checks against a snapshot and returns a summary, or throws a
// DelegationEnvelopeError with a stable code and a 1-based line position. The region below the
// delimiter is split and counted only; it is never scanned for keywords.
export function validateStructure(text, snapshotInput) {
  if (typeof text !== 'string') fail('INVALID_PAYLOAD', 'message text must be a string');
  const snapshot = requireSnapshot(snapshotInput);

  // Find the first line exactly equal to the delimiter (split on \n, the serializer's only
  // joiner), as the receiver does; a padded variant is not the boundary.
  let offset = 0;
  let lineNumber = 0;
  let delimiterStart = -1;
  let delimiterEnd = -1;
  while (offset <= text.length) {
    lineNumber += 1;
    const newline = text.indexOf('\n', offset);
    const end = newline === -1 ? text.length : newline;
    if (text.slice(offset, end) === DELIMITER) {
      delimiterStart = offset;
      delimiterEnd = end;
      break;
    }
    if (newline === -1) break;
    offset = newline + 1;
  }
  if (delimiterStart === -1) fail('DELIMITER_MISSING', 'the message has no delimiter line');
  const delimiterLine = lineNumber;

  const above = delimiterStart === 0 ? '' : text.slice(0, delimiterStart - 1);
  const rest = text.slice(delimiterEnd);
  const aboveLines = splitLines(above);

  // Control lines: each keyword exactly once.
  const seen = new Map();
  aboveLines.forEach((line, index) => {
    const trimmed = line.trimStart();
    for (const keyword of CONTROL_KEYWORDS) {
      if (!trimmed.startsWith(`${keyword}:`)) continue;
      if (seen.has(keyword)) {
        fail('CONTROL_LINE_DUPLICATED', `control line "${keyword}:" appears more than once`, {
          line: index + 1,
        });
      }
      seen.set(keyword, { line: index + 1, value: trimmed.slice(keyword.length + 1).trim() });
    }
  });
  for (const keyword of CONTROL_KEYWORDS) {
    if (!seen.has(keyword)) {
      fail('CONTROL_LINE_MISSING', `control line "${keyword}:" is missing above the delimiter`, {
        line: delimiterLine,
      });
    }
    const { line, value } = seen.get(keyword);
    if (value !== snapshot.controlValues[keyword]) {
      fail('CONTROL_LINE_MISMATCH', `control line "${keyword}:" differs from the snapshot`, {
        line,
      });
    }
  }

  // Progress is optional and advisory. Parse it only above the delimiter, reject duplicate JSON
  // keys and malformed values, then bind its exact serialization to the verified snapshot.
  const progressLines = [];
  aboveLines.forEach((line, index) => {
    const trimmed = line.trimStart();
    if (trimmed.startsWith(`${PROGRESS_KEYWORD}:`)) {
      progressLines.push({
        line: index + 1,
        value: trimmed.slice(PROGRESS_KEYWORD.length + 1).trim(),
      });
    }
  });
  if (progressLines.length > 1) {
    fail('CONTROL_LINE_DUPLICATED', `"${PROGRESS_KEYWORD}:" appears more than once`, {
      line: progressLines[1].line,
    });
  }
  const expectedProgress = snapshot.controlValues[PROGRESS_KEYWORD];
  if (expectedProgress !== undefined && progressLines.length === 0) {
    fail('CONTROL_LINE_MISSING', `"${PROGRESS_KEYWORD}:" is missing above the delimiter`, {
      line: delimiterLine,
    });
  }
  if (progressLines.length === 1) {
    const entry = progressLines[0];
    try {
      normalizeProgressContext(parseEnvelopeJson(entry.value, 'progress context'));
    } catch {
      fail('CONTROL_LINE_MISMATCH', `"${PROGRESS_KEYWORD}:" is malformed`, { line: entry.line });
    }
    if (entry.value !== expectedProgress) {
      fail('CONTROL_LINE_MISMATCH', `"${PROGRESS_KEYWORD}:" differs from the snapshot`, {
        line: entry.line,
      });
    }
  }

  // The authorized-scope line: at most once, present exactly when the snapshot declares one, well
  // formed, and byte-equal to the snapshot's canonical serialization.
  const scopes = [];
  aboveLines.forEach((line, index) => {
    const trimmed = line.trimStart();
    if (!trimmed.startsWith(`${SCOPE_KEYWORD}:`)) return;
    scopes.push({ line: index + 1, value: trimmed.slice(SCOPE_KEYWORD.length + 1).trim() });
  });
  if (scopes.length > 1) {
    fail('CONTROL_LINE_DUPLICATED', `"${SCOPE_KEYWORD}:" appears more than once`, {
      line: scopes[1].line,
    });
  }
  const expectedScope = snapshot.controlValues[SCOPE_KEYWORD];
  if (expectedScope === undefined && scopes.length === 1) {
    fail('CONTROL_LINE_MISMATCH', `"${SCOPE_KEYWORD}:" is not in the snapshot`, {
      line: scopes[0].line,
    });
  }
  if (expectedScope !== undefined && scopes.length === 0) {
    fail('CONTROL_LINE_MISSING', `"${SCOPE_KEYWORD}:" is missing above the delimiter`, {
      line: delimiterLine,
    });
  }
  if (scopes.length === 1) {
    try {
      requireCanonicalScopeLine(scopes[0].value);
    } catch {
      fail('CONTROL_LINE_MISMATCH', `"${SCOPE_KEYWORD}:" is malformed`, { line: scopes[0].line });
    }
    if (scopes[0].value !== expectedScope) {
      fail('CONTROL_LINE_MISMATCH', `"${SCOPE_KEYWORD}:" differs from the snapshot`, {
        line: scopes[0].line,
      });
    }
  }

  // The review-fix validation line: at most once, present exactly when the snapshot declares one,
  // well formed, and equal to the snapshot's value.
  const reviewFixLines = [];
  aboveLines.forEach((line, index) => {
    const trimmed = line.trimStart();
    if (!trimmed.startsWith(`${REVIEW_FIX_VALIDATION_KEYWORD}:`)) return;
    reviewFixLines.push({
      line: index + 1,
      value: trimmed.slice(REVIEW_FIX_VALIDATION_KEYWORD.length + 1).trim(),
    });
  });
  if (reviewFixLines.length > 1) {
    fail('CONTROL_LINE_DUPLICATED', `"${REVIEW_FIX_VALIDATION_KEYWORD}:" appears more than once`, {
      line: reviewFixLines[1].line,
    });
  }
  const expectedReviewFix = snapshot.controlValues[REVIEW_FIX_VALIDATION_KEYWORD];
  if (expectedReviewFix === undefined && reviewFixLines.length === 1) {
    fail('CONTROL_LINE_MISMATCH', `"${REVIEW_FIX_VALIDATION_KEYWORD}:" is not in the snapshot`, {
      line: reviewFixLines[0].line,
    });
  }
  if (expectedReviewFix !== undefined && reviewFixLines.length === 0) {
    fail(
      'CONTROL_LINE_MISSING',
      `"${REVIEW_FIX_VALIDATION_KEYWORD}:" is missing above the delimiter`,
      { line: delimiterLine },
    );
  }
  if (reviewFixLines.length === 1) {
    if (parseReviewFixValidation(reviewFixLines[0].value) === null) {
      fail('CONTROL_LINE_MISMATCH', `"${REVIEW_FIX_VALIDATION_KEYWORD}:" is malformed`, {
        line: reviewFixLines[0].line,
      });
    }
    if (reviewFixLines[0].value !== expectedReviewFix) {
      fail(
        'CONTROL_LINE_MISMATCH',
        `"${REVIEW_FIX_VALIDATION_KEYWORD}:" differs from the snapshot`,
        {
          line: reviewFixLines[0].line,
        },
      );
    }
  }

  // The capacity wait line: at most once, present exactly when the snapshot declares one, well
  // formed, and equal to the snapshot's value.
  const capacityLines = [];
  aboveLines.forEach((line, index) => {
    const trimmed = line.trimStart();
    if (!trimmed.startsWith(`${CAPACITY_WAIT_KEYWORD}:`)) return;
    capacityLines.push({
      line: index + 1,
      value: trimmed.slice(CAPACITY_WAIT_KEYWORD.length + 1).trim(),
    });
  });
  if (capacityLines.length > 1) {
    fail('CONTROL_LINE_DUPLICATED', `"${CAPACITY_WAIT_KEYWORD}:" appears more than once`, {
      line: capacityLines[1].line,
    });
  }
  const expectedCapacity = snapshot.controlValues[CAPACITY_WAIT_KEYWORD];
  if (expectedCapacity === undefined && capacityLines.length === 1) {
    fail('CONTROL_LINE_MISMATCH', `"${CAPACITY_WAIT_KEYWORD}:" is not in the snapshot`, {
      line: capacityLines[0].line,
    });
  }
  if (expectedCapacity !== undefined && capacityLines.length === 0) {
    fail('CONTROL_LINE_MISSING', `"${CAPACITY_WAIT_KEYWORD}:" is missing above the delimiter`, {
      line: delimiterLine,
    });
  }
  if (capacityLines.length === 1) {
    if (parseCapacityWait(capacityLines[0].value) === null) {
      fail('CONTROL_LINE_MISMATCH', `"${CAPACITY_WAIT_KEYWORD}:" is malformed`, {
        line: capacityLines[0].line,
      });
    }
    if (capacityLines[0].value !== expectedCapacity) {
      fail('CONTROL_LINE_MISMATCH', `"${CAPACITY_WAIT_KEYWORD}:" differs from the snapshot`, {
        line: capacityLines[0].line,
      });
    }
  }

  // The approval line: at most once, present exactly when the snapshot declares one, and equal to it.
  const approvals = [];
  aboveLines.forEach((line, index) => {
    const trimmed = line.trimStart();
    if (!trimmed.startsWith(`${APPROVAL_KEYWORD}:`)) return;
    approvals.push({ line: index + 1, value: trimmed.slice(APPROVAL_KEYWORD.length + 1).trim() });
  });
  if (approvals.length > 1) {
    fail('CONTROL_LINE_DUPLICATED', `"${APPROVAL_KEYWORD}:" appears more than once`, {
      line: approvals[1].line,
    });
  }
  const expectedApproval = snapshot.controlValues[APPROVAL_KEYWORD];
  if (expectedApproval === undefined && approvals.length === 1) {
    fail('CONTROL_LINE_MISMATCH', `"${APPROVAL_KEYWORD}:" is not in the snapshot`, {
      line: approvals[0].line,
    });
  }
  if (expectedApproval !== undefined) {
    if (approvals.length === 0) {
      fail('CONTROL_LINE_MISSING', `"${APPROVAL_KEYWORD}:" is missing above the delimiter`, {
        line: delimiterLine,
      });
    }
    if (approvals[0].value !== expectedApproval) {
      fail('CONTROL_LINE_MISMATCH', `"${APPROVAL_KEYWORD}:" differs from the snapshot`, {
        line: approvals[0].line,
      });
    }
  }

  // Boundary token: exactly once and equal to the snapshot's.
  const tokenLines = [];
  aboveLines.forEach((line, index) => {
    if (line.trimStart().startsWith('Boundary token:')) tokenLines.push(index + 1);
  });
  if (tokenLines.length !== 1) {
    fail(
      'TOKEN_MISMATCH',
      `expected exactly one "Boundary token:" line, found ${tokenLines.length}`,
      {
        line: tokenLines[1] ?? delimiterLine,
      },
    );
  }
  if (aboveLines[tokenLines[0] - 1] !== `Boundary token: ${snapshot.token}`) {
    fail('TOKEN_MISMATCH', 'the boundary token differs from the snapshot', {
      line: tokenLines[0],
    });
  }

  // Manifest: Thread item and Item lines above the delimiter, in order.
  const manifest = [];
  aboveLines.forEach((line, index) => {
    const trimmed = line.trimStart();
    if (trimmed.startsWith('Thread item:') || trimmed.startsWith('Item:')) {
      manifest.push({ line: index + 1, text: line });
    }
  });
  const threadManifest = manifest.filter((entry) =>
    entry.text.trimStart().startsWith('Thread item:'),
  );
  const itemManifest = manifest.filter((entry) => entry.text.trimStart().startsWith('Item:'));

  // Item filter against the Thread item lines, in order.
  const filter = seen.get('Item filter');
  const threadIds = threadManifest.map((entry) => threadIdOf(entry.text));
  if (threadIds.length === 0) {
    if (filter.value !== 'free-text-only') {
      fail('FILTER_MISMATCH', 'Item filter must be free-text-only when there are no thread items', {
        line: filter.line,
      });
    }
  } else {
    const declared = filter.value.startsWith('threads=')
      ? filter.value.slice('threads='.length).split(',')
      : null;
    if (
      !declared ||
      declared.length !== threadIds.length ||
      declared.some((id, index) => id !== threadIds[index])
    ) {
      fail('FILTER_MISMATCH', 'Item filter threads= IDs differ from the Thread item lines', {
        line: filter.line,
      });
    }
  }

  // Manifest equals the snapshot's.
  const expected = snapshot.manifestLines;
  const count = Math.max(expected.length, manifest.length);
  for (let index = 0; index < count; index += 1) {
    if (manifest[index]?.text !== expected[index]) {
      fail('MANIFEST_MISMATCH', 'the manifest differs from the snapshot', {
        line: manifest[index]?.line ?? delimiterLine,
      });
    }
  }

  // Everything above the delimiter equals the snapshot's header, byte for byte, so no extra line
  // (free text or otherwise) survives the checks above.
  const aboveExact = above.split('\n');
  const headerExact = snapshot.headerLines.join('\n').split('\n');
  if (above !== headerExact.join('\n')) {
    const differs = headerExact.findIndex((line, index) => aboveExact[index] !== line);
    fail('HEADER_MISMATCH', 'the lines above the delimiter differ from the snapshot', {
      line: (differs === -1 ? headerExact.length : differs) + 1,
    });
  }

  // Region below the delimiter.
  const itemCount = itemManifest.length;
  if (itemCount === 0) {
    if (rest !== '') {
      fail(
        'REGION_NOT_EMPTY',
        'the region below the delimiter must be empty with zero Item entries',
        {
          line: delimiterLine + 1,
        },
      );
    }
  } else {
    // As in iterate: a whitespace-only region splits into zero spans.
    const spans = rest.trim() === '' ? [] : rest.slice(1).split(`\n${snapshot.token}\n`);
    if (spans.length !== itemCount) {
      fail(
        'SPAN_COUNT_MISMATCH',
        `the region holds ${spans.length} span(s) for ${itemCount} Item entr${itemCount === 1 ? 'y' : 'ies'}`,
        { line: delimiterLine + 1 },
      );
    }
    const blank = spans.findIndex((span) => span.trim() === '');
    if (blank !== -1) {
      fail('SPAN_COUNT_MISMATCH', `span ${blank + 1} is empty or whitespace-only`, {
        line: delimiterLine + 1,
      });
    }
  }

  return { items: itemCount, threadItems: threadManifest.length };
}

// ---------------------------------------------------------------------------------------------
// File system

function sha256(text) {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

async function resolveCwd(cwd) {
  if (!path.isAbsolute(cwd)) fail('INVALID_CWD', 'cwd must be an absolute path');
  let canonical;
  try {
    canonical = await realpath(cwd);
    if (!(await stat(canonical)).isDirectory()) throw new Error('not a directory');
  } catch {
    fail('INVALID_CWD', 'cwd must be an existing directory');
  }
  return canonical;
}

// The caller selects the trusted bundle root. Read its actual receiver before dispatch, never a
// manifest or caller body. The marker establishes parsing support only, not host transport support.
async function receiverSupportsProgress(receiver) {
  if (receiver === null) return false;
  try {
    const root = await realpath(receiver.skillRoot);
    if (!(await stat(root)).isDirectory()) return false;
    const target = await realpath(path.join(root, 'tools', 'iterate.md'));
    const relative = path.relative(root, target);
    if (relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative))
      return false;
    const text = await readRegularFile(target, () => false);
    // Fenced examples cannot declare receiver support. Match only an unquoted standalone marker;
    // keep the small fence state across lines, including longer fences and either delimiter type.
    let fence = null;
    for (const line of splitLines(text)) {
      const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (fence !== null) {
        if (
          delimiter &&
          delimiter[1][0] === fence.character &&
          delimiter[1].length >= fence.length &&
          /^[ \t]*$/.test(delimiter[2])
        ) {
          fence = null;
        }
        continue;
      }
      if (delimiter && !(delimiter[1][0] === '`' && delimiter[2].includes('`'))) {
        fence = { character: delimiter[1][0], length: delimiter[1].length };
      } else if (line === PROGRESS_RECEIVER_MARKER) {
        return true;
      }
    }
    return false;
  } catch {
    // Missing, unreadable, unsafe or legacy receivers get only the original header-free format.
    return false;
  }
}

// Verifies one runtime directory level: absent (created when `create` is set, non-recursively),
// or a real directory. A symlink or any other file type is an unsafe target.
async function ensureDirectory(directory, create) {
  let info;
  try {
    info = await lstat(directory);
  } catch (error) {
    if (error?.code !== 'ENOENT') fail('UNSAFE_TARGET', `cannot inspect ${directory}`);
    if (!create) fail('UNSAFE_TARGET', `${directory} does not exist`);
    try {
      await mkdir(directory, { mode: 0o700 });
    } catch (mkdirError) {
      if (mkdirError?.code !== 'EEXIST') fail('UNSAFE_TARGET', `cannot create ${directory}`);
    }
    info = await lstat(directory);
  }
  if (info.isSymbolicLink()) fail('UNSAFE_TARGET', `${directory} is a symlink`);
  if (!info.isDirectory()) fail('UNSAFE_TARGET', `${directory} is not a directory`);
}

// Resolves the runtime directory below an already canonical cwd, checking each level.
async function runtimeDirectory(root, create) {
  const stateDir = path.join(root, '.effective-flow');
  const mergeGateDir = path.join(stateDir, 'merge-gate');
  await ensureDirectory(stateDir, create);
  await ensureDirectory(mergeGateDir, create);
  return { stateDir, mergeGateDir };
}

// Residual risk: these checks narrow, but cannot close, the window in which another process with
// write access to the checkout swaps `.effective-flow/` or `merge-gate/` for a symlink. O_NOFOLLOW
// only covers the final path component, so a parent swapped between the lstat checks and open()
// is caught by the re-check after writing, not prevented; Node offers no openat()-style directory
// handle that would pin the parents. The helper assumes nobody else writes the checkout's runtime
// state concurrently, and fails closed whenever it can observe that assumption breaking.
const O_NOFOLLOW = fsConstants.O_NOFOLLOW ?? 0;
const WRITE_FLAGS = fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY | O_NOFOLLOW;
// O_NONBLOCK keeps open() from waiting for a writer when the path names a FIFO; the fstat type
// check on the handle then rejects it. On a regular file the flag has no effect.
const READ_FLAGS = fsConstants.O_RDONLY | O_NOFOLLOW | (fsConstants.O_NONBLOCK ?? 0);

const writeContent = (handle, content) => handle.writeFile(content, 'utf8');

// Creates `target` exclusively (never following a symlink) and returns the identity of the file
// written, so a later cleanup removes that file and nothing else. When writing fails after the
// exclusive open succeeded, the partial file is removed before the error propagates, but only
// while the path still names the file this call created. `write` is a test seam.
async function writeExclusive(target, content, write = writeContent) {
  let handle;
  try {
    handle = await open(target, WRITE_FLAGS, 0o600);
  } catch (error) {
    if (error?.code === 'EEXIST') fail('UNSAFE_TARGET', `${target} already exists`);
    fail('UNSAFE_TARGET', `cannot write ${target}: ${error?.code ?? error?.message}`);
  }
  try {
    await write(handle, content);
    const { dev, ino } = await handle.stat();
    return { path: target, dev, ino };
  } catch (error) {
    try {
      const { dev, ino } = await handle.stat();
      await removeWritten([{ path: target, dev, ino }]);
    } catch {
      // The handle no longer yields an identity: remove nothing rather than guess.
    }
    // The exclusive open already proved the target safe, so a failure here is an I/O fault
    // (ENOSPC, EIO, a full quota) and is reported as one rather than as a safety refusal.
    fail('WRITE_FAILED', `cannot write ${target}: ${error?.code ?? error?.message}`);
  } finally {
    await handle.close();
  }
}

// Removes the files this run wrote, but only while the path still names the same file.
async function removeWritten(written) {
  for (const file of written) {
    try {
      const info = await lstat(file.path);
      if (info.isFile() && info.dev === file.dev && info.ino === file.ino) await unlink(file.path);
    } catch {
      // Already gone or no longer reachable: nothing of ours to remove.
    }
  }
}

// Reads a regular file without following a symlink at its final component; the type check runs on
// the open handle, so it describes exactly the file that is read.
async function readRegularFile(target, onMissing) {
  let handle;
  try {
    handle = await open(target, READ_FLAGS);
  } catch (error) {
    if (error?.code === 'ENOENT') onMissing();
    fail('UNSAFE_TARGET', `${target} cannot be opened as a regular file: ${error?.code}`);
  }
  try {
    if (!(await handle.stat()).isFile()) fail('UNSAFE_TARGET', `${target} is not a regular file`);
    return await handle.readFile('utf8');
  } finally {
    await handle.close();
  }
}

// ---------------------------------------------------------------------------------------------
// Operations

// `deps.randomBytes` injects randomness; `deps.serialize` exists only so a test can reach the
// self-check failure path, which no validated input reaches, and `deps.writeContent` only so a
// test can fail a write after the exclusive open.
export async function buildEnvelope(input, deps = {}) {
  const randomBytes = deps.randomBytes ?? cryptoRandomBytes;
  const serialize = deps.serialize ?? serializeEnvelope;
  const write = deps.writeContent ?? writeContent;
  const normalized = normalizeBuildInput(input);
  const root = await resolveCwd(normalized.cwd);
  const progressContext =
    normalized.progressContext !== null &&
    (await receiverSupportsProgress(normalized.progressReceiver))
      ? normalized.progressContext
      : null;

  const violation =
    normalized.instruction === null ? null : findInstructionViolation(normalized.instruction);
  if (violation) {
    return {
      status: 'instruction-refused',
      position: { line: violation.line },
      reason: violation.reason,
      ...(violation.prefix ? { prefix: violation.prefix } : {}),
    };
  }

  const refused = [];
  const accepted = [];
  for (const item of normalized.bodyItems) {
    // Body refusals take precedence: an empty-bodied review keeps its gate-internal outcome even
    // when its provenance is also absent.
    const reason =
      bodyRefusalReason(item.text) ??
      (item.author === null || item.url === null ? 'missing-provenance' : null);
    if (reason) refused.push({ durableKey: item.durableKey, reason });
    else accepted.push(item);
  }
  if (
    normalized.threadItems.length === 0 &&
    accepted.length === 0 &&
    normalized.instruction === null
  ) {
    return { status: 'nothing-to-delegate', refused };
  }

  // Identifiers first, then the token; each avoids every caller value and every earlier draw.
  const values = callerValues(normalized);
  const minted = [];
  const collides = (candidate) =>
    values.some((value) => value.includes(candidate)) ||
    minted.some((value) => value.includes(candidate) || candidate.includes(value));
  const identifiers = [];
  const manifestLines = [];
  for (const item of normalized.threadItems) {
    const identifier = drawDistinct(randomBytes, collides);
    minted.push(identifier);
    identifiers.push({ identifier, kind: 'thread', durableKey: item.durableKey });
    manifestLines.push(threadItemLine(identifier, item.threadId));
  }
  for (const item of accepted) {
    const identifier = drawDistinct(randomBytes, collides);
    minted.push(identifier);
    identifiers.push({ identifier, kind: 'body', durableKey: item.durableKey });
    manifestLines.push(bodyItemLine(identifier, item));
  }
  // The free-text repair and the Phase-4 correction bucket get their own identifiers, carried only
  // in the scope line, so a return entry under an unminted name such as `ci` stays inert.
  let scopeIdentifiers = null;
  if (normalized.authorizedScope !== null) {
    const freeText = drawDistinct(randomBytes, collides);
    minted.push(freeText);
    const correction = drawDistinct(randomBytes, collides);
    minted.push(correction);
    scopeIdentifiers = { freeText, correction };
  }
  const token = drawDistinct(randomBytes, collides);

  const threadIds = normalized.threadItems.map((item) => item.threadId);
  const controlValues = {
    'Item filter': itemFilterValue(threadIds),
    'Summary comment': normalized.summaryComment,
    'Review guard': normalized.reviewGuard,
    'Next steps': normalized.nextSteps,
    'Run state': normalized.runState,
    'Language context': languageContextValue(normalized.languageContext),
  };
  if (progressContext !== null) controlValues[PROGRESS_KEYWORD] = JSON.stringify(progressContext);
  if (scopeIdentifiers !== null) {
    controlValues[SCOPE_KEYWORD] = JSON.stringify({
      version: 1,
      scope: normalized.authorizedScope,
      ...scopeIdentifiers,
    });
  }
  if (normalized.reviewFixValidation !== null) {
    controlValues[REVIEW_FIX_VALIDATION_KEYWORD] = reviewFixValidationValue(
      normalized.reviewFixValidation,
    );
  }
  if (normalized.capacityWait !== null) {
    controlValues[CAPACITY_WAIT_KEYWORD] = normalized.capacityWait;
  }
  // Every approved item `build` refused is undelegated, so an approval that leaves no identifier
  // writes no line, exactly as a round without approved items writes none.
  if (normalized.approvedOutcomes !== null && identifiers.length > 0) {
    controlValues[APPROVAL_KEYWORD] = approvedOutcomesValue(
      identifiers.map(({ identifier, durableKey }) => ({
        identifier,
        outcome: normalized.approvedOutcomes.get(durableKey),
      })),
    );
  }
  const text = serialize({
    controlValues,
    instruction: normalized.instruction,
    token,
    manifestLines,
    spans: accepted.map((item) => item.text),
  });
  const snapshot = {
    version:
      progressContext === null ? LEGACY_DELEGATION_ENVELOPE_VERSION : DELEGATION_ENVELOPE_VERSION,
    token,
    controlValues,
    headerLines: headerLines({
      controlValues,
      instruction: normalized.instruction,
      token,
      manifestLines,
    }),
    manifestLines,
    threadIds,
    itemCount: accepted.length,
  };

  try {
    validateStructure(text, snapshot);
  } catch (error) {
    if (error instanceof DelegationEnvelopeError) {
      fail(
        'SELF_CHECK_FAILED',
        `built envelope failed its own check: ${error.code}`,
        error.position,
      );
    }
    throw error;
  }

  const { stateDir, mergeGateDir: directory } = await runtimeDirectory(root, true);
  const stem = `${normalized.pr}-round${normalized.round}-${randomBytes(16).toString('hex')}`;
  const messagePath = path.join(directory, `${stem}.txt`);
  const snapshotPath = path.join(directory, `${stem}.json`);
  const written = [];
  try {
    written.push(await writeExclusive(messagePath, text, write));
    written.push(
      await writeExclusive(snapshotPath, `${JSON.stringify(snapshot, null, 2)}\n`, write),
    );
    // Re-check the parents: a level swapped for a symlink while writing fails the build.
    await ensureDirectory(stateDir, false);
    await ensureDirectory(directory, false);
    if ((await realpath(directory)) !== directory) {
      fail('UNSAFE_TARGET', `${directory} no longer resolves to itself`);
    }
  } catch (error) {
    await removeWritten(written);
    throw error;
  }

  return {
    status: 'written',
    path: messagePath,
    snapshotPath,
    digest: sha256(text),
    identifiers,
    ...(scopeIdentifiers === null ? {} : { scopeIdentifiers }),
    refused,
  };
}

export async function validateEnvelope(input) {
  const { path: messagePath, digest, summary } = await readVerifiedEnvelope(input);
  return { path: messagePath, digest, ...summary };
}

// The full `validate` path: the digest over the message file, then the structural check of the
// snapshot against that text. Returns the verified snapshot beside the summary, so no caller reads
// a snapshot field before both checks passed.
async function readVerifiedEnvelope(input) {
  requireObject(input, 'input');
  const cwd = requireNonEmptyString(input.cwd, 'cwd');
  const declaredPath = requireNonEmptyString(input.path, 'path');
  if (typeof input.digest !== 'string' || !DIGEST_FORMAT.test(input.digest)) {
    fail('INVALID_PAYLOAD', 'digest must be sha256:<64 lowercase hex>');
  }

  const root = await resolveCwd(cwd);
  const { mergeGateDir: directory } = await runtimeDirectory(root, false);
  const resolved = path.resolve(root, declaredPath);
  const name = path.basename(resolved);
  let parent;
  try {
    parent = await realpath(path.dirname(resolved));
  } catch {
    fail('UNSAFE_TARGET', 'the message path is not inside the runtime merge-gate directory');
  }
  if (parent !== directory || !MESSAGE_NAME.test(name)) {
    fail(
      'UNSAFE_TARGET',
      'the message path is not a message file of the runtime merge-gate directory',
    );
  }
  const messagePath = path.join(directory, name);
  const snapshotPath = messagePath.replace(/\.txt$/, '.json');
  const text = await readRegularFile(messagePath, () =>
    fail('UNSAFE_TARGET', 'the message file does not exist'),
  );
  const digest = sha256(text);
  if (digest !== input.digest) {
    fail('DIGEST_MISMATCH', 'the message file does not match the digest build returned');
  }
  const snapshotText = await readRegularFile(snapshotPath, () =>
    fail('SNAPSHOT_INVALID', 'the snapshot file is missing'),
  );
  const snapshot = parseEnvelopeJson(snapshotText, 'snapshot file', 'SNAPSHOT_INVALID');
  const summary = validateStructure(text, snapshot);
  return { path: messagePath, digest, summary, snapshot };
}

// ---------------------------------------------------------------------------------------------
// check-return

const CHECK_RETURN_KEYS = Object.freeze([
  'cwd',
  'path',
  'digest',
  'keyword',
  'outcomes',
  'returned',
  'deferredCommands',
  'threadChanges',
  'before',
  'after',
]);
const BLOCKED_ID_FORMAT = /^[A-Za-z0-9._-]+$/;

// Shape checks of the gate's input. `outcomes` and `returned` are checked here only as containers:
// minted-ness is decided later, from the verified snapshot, and only an entry under a minted
// identifier is then shape-checked, so an unminted entry is inert whatever its shape.
function normalizeCheckReturn(input) {
  requireObject(input, 'input');
  const keys = Object.keys(input);
  const extra = keys.filter((key) => !CHECK_RETURN_KEYS.includes(key) && key !== 'blockedId');
  const missing = CHECK_RETURN_KEYS.filter((key) => !Object.hasOwn(input, key));
  if (extra.length > 0 || missing.length > 0) {
    fail(
      'INVALID_PAYLOAD',
      `check-return input must contain exactly ${CHECK_RETURN_KEYS.join(', ')} and optionally blockedId`,
    );
  }
  if (!RETURN_KEYWORDS.includes(input.keyword)) {
    fail('INVALID_PAYLOAD', `keyword must be ${RETURN_KEYWORDS.join(', ')}`);
  }
  if (Object.hasOwn(input, 'blockedId')) {
    if (input.keyword !== 'BLOCKED-USER') {
      fail('INVALID_PAYLOAD', 'blockedId is allowed only with keyword BLOCKED-USER');
    }
    if (typeof input.blockedId !== 'string' || !BLOCKED_ID_FORMAT.test(input.blockedId)) {
      fail('INVALID_PAYLOAD', 'blockedId must be a non-empty id');
    }
  }
  requireObject(input.outcomes, 'outcomes');
  const outcomes = Object.entries(input.outcomes);
  if (!Array.isArray(input.returned)) fail('INVALID_PAYLOAD', 'returned must be an array');
  const returned = input.returned;
  if (typeof input.deferredCommands !== 'boolean') {
    fail('INVALID_PAYLOAD', 'deferredCommands must be a boolean');
  }
  if (
    !Array.isArray(input.threadChanges) ||
    input.threadChanges.some((id) => typeof id !== 'string' || !THREAD_ID_FORMAT.test(id))
  ) {
    fail('INVALID_PAYLOAD', 'threadChanges must be an array of thread ids');
  }
  for (const key of ['before', 'after']) {
    if (typeof input[key] !== 'string' || !OBJECT_ID_FORMAT.test(input[key])) {
      fail('INVALID_PAYLOAD', `${key} must be a full lowercase object id`);
    }
  }
  return {
    keyword: input.keyword,
    outcomes,
    returned,
    deferredCommands: input.deferredCommands,
    threadChanges: [...new Set(input.threadChanges)].sort(),
    before: input.before,
    after: input.after,
  };
}

// The identifiers this envelope minted: the manifest identifiers and, when present, the free-text
// and correction identifiers of the authorized-scope line.
function mintedIdentifiers(snapshot) {
  const minted = new Set(snapshot.manifestLines.map(manifestIdentifierOf));
  const scopeLine = snapshot.controlValues[SCOPE_KEYWORD];
  if (scopeLine !== undefined) {
    const { freeText, correction } = JSON.parse(scopeLine);
    minted.add(freeText).add(correction);
  }
  return minted;
}

// The caller-side approval check over one returned round. A snapshot whose run state is not
// `relayed` is `ok`; the existing per-outcome checks stay in charge of it. Entries under an
// identifier the run did not mint are inert: listed under the receiver's caps, never a verdict.
export async function checkReturn(input) {
  const normalized = normalizeCheckReturn(input);
  const { snapshot } = await readVerifiedEnvelope({
    cwd: input.cwd,
    path: input.path,
    digest: input.digest,
  });
  const delegatedThreads = new Set(snapshot.threadIds);
  const foreignThread = normalized.threadChanges.find((id) => !delegatedThreads.has(id));
  if (foreignThread !== undefined) {
    fail('INVALID_PAYLOAD', 'threadChanges names a thread this envelope did not delegate');
  }
  const minted = mintedIdentifiers(snapshot);
  const inert = [];
  let inertCount = 0;
  const markInert = (identifier) => {
    inertCount += 1;
    if (typeof identifier === 'string' && identifier.length <= MAX_INERT_IDENTIFIER) {
      inert.push(identifier);
    }
  };
  const commits = new Map();
  normalized.returned.forEach((entry, index) => {
    const isEntry = entry !== null && typeof entry === 'object' && !Array.isArray(entry);
    const identifier = isEntry ? entry.identifier : undefined;
    if (typeof identifier !== 'string' || !minted.has(identifier)) {
      markInert(identifier);
      return;
    }
    requireExactKeys(entry, ['identifier', 'shas'], `returned[${index}]`);
    const { shas } = entry;
    if (
      !Array.isArray(shas) ||
      shas.some((sha) => typeof sha !== 'string' || !OBJECT_ID_FORMAT.test(sha))
    ) {
      fail('INVALID_PAYLOAD', `returned[${index}].shas must be full lowercase object ids`);
    }
    commits.set(identifier, [...new Set([...(commits.get(identifier) ?? []), ...shas])].sort());
  });
  const stated = [];
  for (const [identifier, value] of normalized.outcomes) {
    if (!minted.has(identifier)) {
      markInert(identifier);
      continue;
    }
    const raw = Array.isArray(value) ? value : [value];
    if (raw.length === 0 || raw.some((entry) => typeof entry !== 'string')) {
      fail('INVALID_PAYLOAD', 'each outcomes value must be a string or a non-empty string array');
    }
    const values = [...new Set(raw)].sort();
    if (values.some((value) => value !== 'unassessed')) stated.push({ identifier, values });
  }
  const inertResult = {
    inert: [...new Set(inert)].sort().slice(0, MAX_INERT_LISTED),
    inertCount,
  };
  if (snapshot.controlValues['Run state'] !== 'relayed') {
    return { verdict: 'ok', reasons: [], ...inertResult };
  }

  const reasons = [];
  for (const identifier of [...commits.keys()].sort()) {
    const shas = commits.get(identifier);
    if (shas.length > 0) reasons.push({ code: 'returned-commit', identifier, shas });
  }
  // A `BLOCKED-USER` return lists proposed outcomes, which are no stated outcomes.
  if (normalized.keyword !== 'BLOCKED-USER') {
    stated.sort((a, b) => (a.identifier < b.identifier ? -1 : a.identifier > b.identifier ? 1 : 0));
    for (const { identifier, values } of stated) {
      reasons.push({ code: 'stated-outcome', identifier, values });
    }
  }
  if (normalized.deferredCommands) reasons.push({ code: 'deferred-commands' });
  for (const threadId of normalized.threadChanges) {
    reasons.push({ code: 'thread-change', threadId });
  }
  if (reasons.length > 0) return { verdict: 'approval-missing', reasons, ...inertResult };
  if (normalized.after !== normalized.before) {
    return {
      verdict: 'unattributed-movement',
      reasons: [{ code: 'head-moved', before: normalized.before, after: normalized.after }],
      ...inertResult,
    };
  }
  return { verdict: 'ok', reasons: [], ...inertResult };
}

export async function executeOperation(operation, input = {}, deps = {}) {
  try {
    let result;
    switch (operation) {
      case 'build':
        result = await buildEnvelope(input, deps);
        break;
      case 'validate':
        result = await validateEnvelope(input);
        break;
      case 'check-return':
        result = await checkReturn(input);
        break;
      case 'check-review-fix-input':
        result = checkReviewFixInput(input);
        break;
      default:
        fail('INVALID_PAYLOAD', `unknown operation: ${operation}`);
    }
    return { ok: true, operation, result };
  } catch (error) {
    return errorEnvelope(operation, error);
  }
}

export function errorEnvelope(operation, error) {
  const normalized =
    error instanceof DelegationEnvelopeError
      ? error
      : new DelegationEnvelopeError(
          'INTERNAL_ERROR',
          error?.message ?? 'unexpected delegation-envelope failure',
        );
  const payload = { code: normalized.code, message: normalized.message };
  if (normalized.position !== undefined) payload.position = normalized.position;
  return { ok: false, operation: operation ?? null, error: payload };
}

export function exitCodeFor(envelope) {
  if (envelope.ok) return 0;
  return EXIT_CODES[envelope.error.code] ?? 1;
}
