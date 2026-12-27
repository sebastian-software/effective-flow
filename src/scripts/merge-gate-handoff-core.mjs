// Builder and validator for the handoff `merge-gate` passes to its delegated gate run.
//
// `build` turns the caller's input lines ("Dispatching the delegated run" in
// `src/tools/merge-gate.md` owns when each line applies) into one canonical text file below
// `<RUNTIME_STATE_ROOT>/.effective-flow/merge-gate/`, beside a snapshot of the same lines, and
// returns the fixed spawn message that names the file and its `sha256:` digest. The caller sends
// that message verbatim, so it never composes the handoff free-form. `validate` re-reads the file,
// binds it to the digest, checks it against its snapshot and returns the lines the delegated run
// may act on.
//
// This module owns syntax: the closed key set, each key at most once, the required keys, safe
// single-line values and the closed value format of every key that has one. Entry step 1 of
// `src/shared/merge-gate-delegated-run.md` keeps the cross-line rules and the meaning of each value.
// `build` refuses with INVALID_PAYLOAD and `validate` with SNAPSHOT_INVALID; neither repairs a line.

import { createHash, randomBytes as cryptoRandomBytes } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import {
  RUNTIME_STATE_DIR,
  RuntimeStateError,
  createNoClobber,
  ensureGuardedDirectory,
  gitBaseEnv,
  guardTarget,
  guardedUnlink,
  resolveRuntimeRoot,
} from './runtime-state-guard.mjs';

export const MERGE_GATE_HANDOFF_OPERATIONS = Object.freeze(['build', 'validate']);

// The closed key set in canonical serialization order: the order of the line list under
// "Dispatching the delegated run". A test binds this list to that source list.
export const HANDOFF_KEYS = Object.freeze([
  'PR',
  'Provider',
  'Run state',
  'Completion answer',
  'Caller limits',
  'Relayed answer',
  'Host',
  'Wait transport',
  'Host build',
  'Resumed wait',
  'Deferred gate',
  'Deferred gate result',
  'Observer-only re-entry',
  'Issue references digest',
  'Capacity wait',
  'Associated plan',
  'Wisdom file',
  'Language context',
  'Progress context',
  'Skill root',
  'Execution root',
  'RUNTIME_STATE_ROOT',
]);

export const REQUIRED_HANDOFF_KEYS = Object.freeze([
  'PR',
  'Provider',
  'Run state',
  'Observer-only re-entry',
  'Issue references digest',
  'Wisdom file',
  'Language context',
  'Skill root',
  'Execution root',
  'RUNTIME_STATE_ROOT',
]);

const ROOT_KEYS = Object.freeze(['Skill root', 'Execution root', 'RUNTIME_STATE_ROOT']);

export const MERGE_GATE_HANDOFF_ERROR_CODES = Object.freeze([
  'INVALID_PAYLOAD',
  'UNSAFE_TARGET',
  'WRITE_FAILED',
  'DIGEST_MISMATCH',
  'SNAPSHOT_INVALID',
  'HANDOFF_INVALID',
  'INTERNAL_ERROR',
]);

const EXIT_CODES = Object.freeze({
  INVALID_PAYLOAD: 2,
  UNSAFE_TARGET: 3,
  WRITE_FAILED: 3,
});

export const HANDOFF_SCHEMA_VERSION = 1;
export const HANDOFF_KIND = 'merge-gate-handoff';
export const MAX_VALUE_BYTES = 4096;
export const MERGE_GATE_DIR = 'merge-gate';
const TEMP_PREFIX = '.merge-gate-handoff-';
export const HANDOFF_NAME = /^handoff-([1-9][0-9]*)-[0-9a-f]{32}\.txt$/;
const DIGEST_FORMAT = /^sha256:[0-9a-f]{64}$/;
const PR_FORMAT = /^[1-9][0-9]*$/;
const SEPARATOR = ': ';
// Every control character, every invisible format character (zero-width, bidirectional and byte
// order marks included), LINE SEPARATOR and PARAGRAPH SEPARATOR: none belongs in a one-line value.
const UNSAFE_VALUE_CHARS = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const MAX_FILE_BYTES = HANDOFF_KEYS.length * (MAX_VALUE_BYTES + 64);
// JSON escaping at most doubles a value that holds no control character (`"` and `\\`), and the
// snapshot also repeats the digest and its own keys.
const MAX_SNAPSHOT_BYTES = 2 * MAX_FILE_BYTES + 1024;

const HEX_64 = '[0-9a-f]{64}';
const COUNT = '[1-9][0-9]*';
// Comma-separated durable keys, at least one and none blank.
const KEY_LIST = '\\s*[^;,\\s][^;,]*(?:,\\s*[^;,\\s][^;,]*)*';
const LANGUAGE = '(?:de|en)';
// The closed value format of each key that has one, per the line list under "Dispatching the
// delegated run". `Associated plan:` keeps only its non-empty rule; its path is checked by
// `plan-reference-resolve`.
const VALUE_FORMATS = Object.freeze({
  Provider: /^(?:github|forgejo)$/,
  'Run state': /^(?:relayed|non-interactive)$/,
  'Completion answer': /^completion; option=(?:Merge|No merge)$/,
  'Caller limits': /^(?:no-merge|no-branch-writes)(?:,(?:no-merge|no-branch-writes))*$/,
  // `Set aside` belongs to `iterate-approval` alone and always names its keys; no other option
  // carries `set-aside=`, and `Set aside` carries no `deselect=`.
  'Relayed answer': new RegExp(
    `^(?:none|iterate-approval; round=${COUNT}; digest=${HEX_64}; option=Set aside; set-aside=${KEY_LIST}|[a-z][a-z0-9-]*; round=${COUNT}; digest=${HEX_64}; option=(?!Set aside(?:;|$))[^;]+(?:; deselect=[^;]+)?)$`,
  ),
  Host: /^(?:t3-code|claude-code)$/,
  'Wait transport': /^(?:host-watch|background-wake)$/,
  'Host build': /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}; driver=(?:claude|codex)$/,
  'Resumed wait': new RegExp(`^host-pr-watch; kind=(?:checks|bot); round=${COUNT}$`),
  'Deferred gate': /^eligible(?:; acceptance-run)?$/,
  'Observer-only re-entry': /^(?:yes|no)$/,
  'Issue references digest': new RegExp(`^(?:none|${HEX_64})$`),
  'Capacity wait':
    /^budget=[0-9]+m; deadline=(?:unanchored|[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z)$/,
  'Wisdom file': /^\/.*\/\.effective-flow\/\.wisdom-accumulation-[^/]+\.tmp\.md$/,
  'Language context': new RegExp(
    `^source=${LANGUAGE}; documentation\\.user=${LANGUAGE}; documentation\\.technical=${LANGUAGE}; workflow=${LANGUAGE}; forge=${LANGUAGE}; git=${LANGUAGE}$`,
  ),
});
// Keys whose value is one JSON object; its fields belong to the owning fragment.
const JSON_OBJECT_KEYS = Object.freeze(['Deferred gate result', 'Progress context']);

function valueFormatProblem(key, value) {
  const format = VALUE_FORMATS[key];
  if (format && !format.test(value)) return `the ${key} value is outside its format`;
  if (key === 'Caller limits') {
    const tokens = value.split(',');
    if (new Set(tokens).size !== tokens.length) return 'the Caller limits value repeats a token';
  }
  if (JSON_OBJECT_KEYS.includes(key)) {
    let parsed;
    try {
      parsed = JSON.parse(value);
    } catch {
      return `the ${key} value is not one JSON object`;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return `the ${key} value is not one JSON object`;
    }
  }
  return null;
}

export class MergeGateHandoffError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'MergeGateHandoffError';
    this.code = code;
  }
}

function fail(code, message) {
  throw new MergeGateHandoffError(code, message);
}

function requireExactKeys(input, keys, label) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    fail('INVALID_PAYLOAD', `${label} must be a JSON object`);
  }
  const actual = Object.keys(input);
  const extra = actual.filter((key) => !keys.includes(key));
  const missing = keys.filter((key) => !Object.hasOwn(input, key));
  if (extra.length > 0 || missing.length > 0) {
    fail('INVALID_PAYLOAD', `${label} must contain exactly ${keys.join(', ')}`);
  }
}

// Parses and checks the input lines; returns them as `{ key, value }` in canonical order.
// `code` names the failure, so a snapshot that fails the same rules is SNAPSHOT_INVALID.
export function normalizeLines(lines, code = 'INVALID_PAYLOAD') {
  if (!Array.isArray(lines) || lines.length === 0) {
    fail(code, 'lines must be a non-empty array of "<Key>: <value>" strings');
  }
  const byKey = new Map();
  for (const [index, line] of lines.entries()) {
    if (typeof line !== 'string') fail(code, `lines[${index}] must be a string`);
    const at = line.indexOf(SEPARATOR);
    if (at <= 0) fail(code, `lines[${index}] is not a "<Key>: <value>" line`);
    const key = line.slice(0, at);
    const value = line.slice(at + SEPARATOR.length);
    if (!HANDOFF_KEYS.includes(key)) fail(code, `lines[${index}] has an unknown key`);
    if (byKey.has(key)) fail(code, `the key ${key} appears more than once`);
    if (value === '') fail(code, `the ${key} value is empty`);
    if (UNSAFE_VALUE_CHARS.test(value)) {
      fail(code, `the ${key} value contains a line break or another control character`);
    }
    if (value.trim() !== value) fail(code, `the ${key} value has surrounding whitespace`);
    if (Buffer.byteLength(value, 'utf8') > MAX_VALUE_BYTES) {
      fail(code, `the ${key} value exceeds ${MAX_VALUE_BYTES} bytes`);
    }
    const problem = valueFormatProblem(key, value);
    if (problem) fail(code, problem);
    byKey.set(key, value);
  }
  const missing = REQUIRED_HANDOFF_KEYS.filter((key) => !byKey.has(key));
  if (missing.length > 0) fail(code, `required keys are missing: ${missing.join(', ')}`);
  if (!PR_FORMAT.test(byKey.get('PR')) || !Number.isSafeInteger(Number(byKey.get('PR')))) {
    fail(code, 'the PR value must be a positive integer');
  }
  for (const key of ROOT_KEYS) {
    if (!path.isAbsolute(byKey.get(key))) fail(code, `the ${key} value must be an absolute path`);
  }
  return HANDOFF_KEYS.filter((key) => byKey.has(key)).map((key) => ({
    key,
    value: byKey.get(key),
  }));
}

export function renderLines(entries) {
  return entries.map(({ key, value }) => `${key}${SEPARATOR}${value}`);
}

export function renderText(lines) {
  return `${lines.join('\n')}\n`;
}

export function renderMessage(skillRoot, handoffPath, digest) {
  const tool = path.join(skillRoot, 'tools', 'merge-gate.md');
  return `Read ${tool} and follow its delegated-run section with handoff file ${handoffPath} and digest ${digest}. Read every skill file in ranges of at most 400 lines; a truncated tool output is unread text, never a reason to stop.`;
}

function sha256(text) {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

function valueOf(entries, key) {
  return entries.find((entry) => entry.key === key)?.value;
}

// The guard primitives refuse with their own codes; this helper reports them in its own set.
function translateGuardError(error) {
  if (!(error instanceof RuntimeStateError)) return error;
  const code =
    error.code === 'WRITE_FAILED'
      ? 'WRITE_FAILED'
      : error.code === 'INVALID_INPUT'
        ? 'INVALID_PAYLOAD'
        : 'UNSAFE_TARGET';
  return new MergeGateHandoffError(code, `${error.code}: ${error.message}`, { cause: error });
}

export async function buildHandoff(input, deps = {}) {
  requireExactKeys(input, ['cwd', 'lines'], 'build input');
  if (typeof input.cwd !== 'string' || !path.isAbsolute(input.cwd)) {
    fail('INVALID_PAYLOAD', 'cwd must be an absolute path');
  }
  const entries = normalizeLines(input.lines);
  const randomBytes = deps.randomBytes ?? cryptoRandomBytes;
  const context = { runner: deps.runner, env: gitBaseEnv(deps.env ?? process.env), cwd: null };
  try {
    const { cwd: root } = await resolveRuntimeRoot(context, input.cwd);
    const declaredRoot = valueOf(entries, 'RUNTIME_STATE_ROOT');
    let resolvedDeclared = null;
    try {
      resolvedDeclared = await realpath(declaredRoot);
    } catch {
      // An unresolvable root never equals cwd.
    }
    if (resolvedDeclared !== root) {
      fail('INVALID_PAYLOAD', 'the RUNTIME_STATE_ROOT value is not the resolved cwd');
    }

    const lines = renderLines(entries);
    const text = renderText(lines);
    const digest = sha256(text);
    const snapshot = { schemaVersion: HANDOFF_SCHEMA_VERSION, kind: HANDOFF_KIND, lines, digest };

    const stateDir = path.join(root, RUNTIME_STATE_DIR);
    const directory = path.join(stateDir, MERGE_GATE_DIR);
    await ensureGuardedDirectory(context, stateDir);
    await ensureGuardedDirectory(context, directory);
    const stem = `handoff-${valueOf(entries, 'PR')}-${randomBytes(16).toString('hex')}`;
    const handoffPath = path.join(directory, `${stem}.txt`);
    const snapshotPath = path.join(directory, `${stem}.json`);

    await guardTarget(context, handoffPath);
    const written = await createNoClobber(context, handoffPath, text, { tempPrefix: TEMP_PREFIX });
    if (!written.created) {
      fail('WRITE_FAILED', `${handoffPath} already exists; it was neither overwritten nor renamed`);
    }
    const snapshotWritten = await createNoClobber(
      context,
      snapshotPath,
      `${JSON.stringify(snapshot, null, 2)}\n`,
      { tempPrefix: TEMP_PREFIX },
    ).catch(async (error) => {
      await guardedUnlink(context, handoffPath).catch(() => {});
      throw error;
    });
    if (!snapshotWritten.created) {
      await guardedUnlink(context, handoffPath).catch(() => {});
      fail(
        'WRITE_FAILED',
        `${snapshotPath} already exists; it was neither overwritten nor renamed`,
      );
    }
    return {
      status: 'written',
      path: handoffPath,
      digest,
      snapshotPath,
      message: renderMessage(valueOf(entries, 'Skill root'), handoffPath, digest),
    };
  } catch (error) {
    throw translateGuardError(error);
  }
}

// Reads one regular, non-symlink file without following a symlink at its last component.
async function readRegular(file, missingCode, label, maxBytes = MAX_FILE_BYTES) {
  let info;
  try {
    info = await lstat(file);
  } catch {
    fail(missingCode, `the ${label} does not exist`);
  }
  if (info.isSymbolicLink()) fail('UNSAFE_TARGET', `the ${label} is a symlink`);
  if (!info.isFile()) fail(missingCode, `the ${label} is not a regular file`);
  if (info.size > maxBytes) fail(missingCode, `the ${label} is too large`);
  let handle;
  try {
    handle = await open(file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  } catch {
    fail('UNSAFE_TARGET', `the ${label} cannot be opened without following a symlink`);
  }
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.ino !== info.ino || opened.dev !== info.dev) {
      fail('UNSAFE_TARGET', `the ${label} changed while it was opened`);
    }
    return (await handle.readFile()).toString('utf8');
  } finally {
    await handle.close().catch(() => {});
  }
}

export async function validateHandoff(input) {
  requireExactKeys(input, ['path', 'digest'], 'validate input');
  if (typeof input.path !== 'string' || !path.isAbsolute(input.path)) {
    fail('HANDOFF_INVALID', 'path must be an absolute path');
  }
  if (typeof input.digest !== 'string' || !DIGEST_FORMAT.test(input.digest)) {
    fail('HANDOFF_INVALID', 'digest must be sha256:<64 lowercase hex>');
  }
  const handoffPath = path.normalize(input.path);
  const name = path.basename(handoffPath);
  const directory = path.dirname(handoffPath);
  const stateDir = path.dirname(directory);
  const match = HANDOFF_NAME.exec(name);
  if (
    handoffPath !== input.path ||
    !match ||
    path.basename(directory) !== MERGE_GATE_DIR ||
    path.basename(stateDir) !== RUNTIME_STATE_DIR
  ) {
    fail(
      'HANDOFF_INVALID',
      `the path is not a handoff file of <root>/${RUNTIME_STATE_DIR}/${MERGE_GATE_DIR}/`,
    );
  }
  const root = path.dirname(stateDir);
  let resolvedDirectory;
  try {
    resolvedDirectory = await realpath(directory);
  } catch {
    fail('HANDOFF_INVALID', 'the handoff directory does not exist');
  }
  if (resolvedDirectory !== directory) {
    fail('UNSAFE_TARGET', 'the handoff path resolves through a symlink');
  }

  const text = await readRegular(handoffPath, 'HANDOFF_INVALID', 'handoff file');
  const digest = sha256(text);
  if (digest !== input.digest) {
    fail('DIGEST_MISMATCH', 'the handoff file does not match the digest build returned');
  }
  const snapshotText = await readRegular(
    handoffPath.replace(/\.txt$/, '.json'),
    'SNAPSHOT_INVALID',
    'snapshot file',
    MAX_SNAPSHOT_BYTES,
  );
  let snapshot;
  try {
    snapshot = JSON.parse(snapshotText);
  } catch {
    fail('SNAPSHOT_INVALID', 'the snapshot file is not valid JSON');
  }
  try {
    requireExactKeys(snapshot, ['schemaVersion', 'kind', 'lines', 'digest'], 'snapshot');
  } catch {
    fail('SNAPSHOT_INVALID', 'the snapshot does not have the handoff snapshot shape');
  }
  if (snapshot.schemaVersion !== HANDOFF_SCHEMA_VERSION || snapshot.kind !== HANDOFF_KIND) {
    fail('SNAPSHOT_INVALID', 'the snapshot is not a merge-gate handoff snapshot');
  }
  if (snapshot.digest !== digest) fail('SNAPSHOT_INVALID', 'the snapshot names another digest');
  const entries = normalizeLines(snapshot.lines, 'SNAPSHOT_INVALID');
  const lines = renderLines(entries);
  if (lines.join('\n') !== snapshot.lines.join('\n') || renderText(lines) !== text) {
    fail('SNAPSHOT_INVALID', 'the handoff text is not the rendered snapshot');
  }
  if (valueOf(entries, 'PR') !== match[1]) {
    fail('HANDOFF_INVALID', 'the PR line does not match the handoff file name');
  }
  let declaredRoot = null;
  try {
    declaredRoot = await realpath(valueOf(entries, 'RUNTIME_STATE_ROOT'));
  } catch {
    // An unresolvable root never equals the handoff root.
  }
  if (declaredRoot !== root) {
    fail('HANDOFF_INVALID', 'the RUNTIME_STATE_ROOT line does not name the handoff root');
  }
  return { path: handoffPath, digest, lines };
}

export async function executeOperation(operation, input = {}, deps = {}) {
  try {
    let data;
    switch (operation) {
      case 'build':
        data = await buildHandoff(input, deps);
        break;
      case 'validate':
        data = await validateHandoff(input);
        break;
      default:
        fail('INVALID_PAYLOAD', `unknown operation: ${operation}`);
    }
    return { ok: true, operation, data };
  } catch (error) {
    return errorEnvelope(operation, error);
  }
}

export function errorEnvelope(operation, error) {
  const normalized =
    error instanceof MergeGateHandoffError
      ? error
      : error instanceof RuntimeStateError
        ? translateGuardError(error)
        : new MergeGateHandoffError(
            'INTERNAL_ERROR',
            error?.message ?? 'unexpected merge-gate-handoff failure',
          );
  return {
    ok: false,
    operation: operation ?? null,
    error: { code: normalized.code, message: normalized.message },
  };
}

export function exitCodeFor(envelope) {
  if (envelope.ok) return 0;
  return EXIT_CODES[envelope.error.code] ?? 1;
}
