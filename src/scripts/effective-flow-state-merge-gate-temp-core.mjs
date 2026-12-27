// Runtime-state helper: the deletion of the temporary files a merge-gate run writes below
// `<RUNTIME_STATE_ROOT>/.effective-flow/`:
//
//   merge-gate delete-temporary  {cwd, items}    a run removes its own files
//   merge-gate prune-temporary   {cwd}           cleanup previews leftovers, changes nothing
//   merge-gate prune-temporary   {cwd, items}    cleanup removes confirmed leftovers
//
// Four files or file pairs are known, and nothing else is ever a target:
//
//   .wisdom-accumulation-<SESSION_ID>.tmp.md         the wisdom file
//   .repair-checkpoint-<SESSION_ID>.tmp.json         the repair checkpoint
//   merge-gate/handoff-<PR>-<32 hex>.{txt,json}      a handoff message and its snapshot
//   merge-gate/<PR>-round<N>-<32 hex>.{txt,json}     a round delegation message and its snapshot
//
// `delete-temporary` needs a proof per item. A wisdom file and its checkpoint are proven by the
// run's presence or run-record token, which the session's wisdom file must contain. A pair is
// proven by the path and digest its `build` returned: the owning validator must accept the complete
// pair, and a message whose snapshot is already gone is proven by its name, directory and digest.
// The proofs guard against wrong targets, not against a local process that reads this directory.
//
// `prune-temporary` has no such proof, so it classifies leftovers by the evidence around them and
// removes only what the caller confirmed, unchanged since the preview, and at least MIN_AGE_MS old.
// Age alone never makes a file removable. It never removes a presence marker or a run record; those
// stay with `presence prune` and `merge-gate run-record prune`.
//
// Every removal reads the target without following a symlink, requires a regular file with one
// link and judges exactly those bytes. The runtime-state guard with its Git calls runs first; then
// come the directory chain, a second comparison of identity, size, digest and link count, and
// directly after it the unlink, whose effect is confirmed. A process that replaces the file between
// that comparison and the unlink wins the race: Node offers no atomic compare-and-delete.
//
// Neither operation returns file content or a token.

import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  DelegationEnvelopeError,
  MESSAGE_NAME,
  validateEnvelope,
} from './delegation-envelope-core.mjs';
import {
  RECORD_NAME_PATTERN,
  COMMAND_RUN_DIRECTORY,
  readRecord as readCommandRunRecord,
} from './effective-flow-state-command-run-core.mjs';
import {
  MAX_REPORTED_ENTRIES,
  OPERATION_KEYS,
  TOKEN_PATTERN,
  fail,
  makeContext,
  requireClosedKeys,
  requireObject,
  requireRootSyntax,
  resolveRoot,
} from './effective-flow-state-core.mjs';
import {
  owned as decodeRunRecord,
  pathsFor as runRecordPaths,
  readFile as readRunRecordFile,
} from './effective-flow-state-merge-gate-core.mjs';
import {
  MAX_WISDOM_BYTES,
  PR_WAKE_DIRECTORY,
  WISDOM_PREFIX,
  WISDOM_SUFFIX,
} from './effective-flow-state-pr-wake-core.mjs';
import {
  PRESENCE_DIRECTORY,
  PRESENCE_SESSION_ID_PATTERN,
  readMarker,
} from './effective-flow-state-presence-core.mjs';
import {
  HANDOFF_NAME,
  MERGE_GATE_DIR,
  MergeGateHandoffError,
  normalizeLines,
  renderLines,
  renderText,
  validateHandoff,
} from './merge-gate-handoff-core.mjs';
import { WAKE_RESULT_NAME } from './remote-tracker-shared-core.mjs';
import { isObject, readBoundedFile, sameFileRead } from './runtime-file-primitives.mjs';
import {
  RUNTIME_STATE_DIR,
  RuntimeStateError,
  assertDirectoryChain,
  guardTarget,
} from './runtime-state-guard.mjs';

export const DELETE_RESULTS = Object.freeze([
  'removed',
  'absent',
  'not-owned',
  'not-regular',
  'multiply-linked',
  'changed',
  'kept',
]);
export const PRUNE_TEMPORARY_RESULTS = Object.freeze([
  'removed',
  'kept',
  'changed',
  'missing',
  'partial',
]);
export const PULL_REQUEST_STATES = Object.freeze(['merged', 'closed', 'open', 'unavailable']);
export const MIN_AGE_MS = 24 * 60 * 60 * 1000;
export const MAX_TEMPORARY_ITEMS = MAX_REPORTED_ENTRIES;
// The read bound of a checkpoint, message or snapshot. A wisdom file has the shared, smaller one.
export const MAX_TEMPORARY_BYTES = 16 * 1024 * 1024;

const CHECKPOINT_PREFIX = '.repair-checkpoint-';
const CHECKPOINT_SUFFIX = '.tmp.json';
const PILOT_HANDLE_DIRECTORY = 'pilot-observation-handles';
const SHA256 = /^[0-9a-f]{64}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const FILE_NAME = /^[A-Za-z0-9._-]{1,200}$/;
const MAX_ITEM_FILES = 512;
// `merge-gate/` entries that belong to other owners: the thread ledger, rejected patches and the
// temporaries of a no-clobber write. They are neither candidates nor unexpected.
const FOREIGN_NAME = /^(?:thread-ledger\..*|.*\.patch|\..*\.tmp)$/;

// A line that labels a run token, such as `- presence token: <32 hex>`. An unlabelled hexadecimal
// string never matches.
const LABELLED_TOKEN =
  /(?<![A-Za-z])(?:presence|run[ _-]?record)[ _-]?token[^A-Za-z0-9\r\n]{0,8}[0-9a-f]{32}(?![0-9A-Za-z])/i;
// A `Wait state:` line of its own, optionally behind list or emphasis markers.
const WAIT_STATE_LINE = /^[ \t>*_`-]*wait state:/im;
const WAIT_STATE_VALUE = /wait state:[ \t*_`]*([A-Za-z-]*)/gi;
const LEGACY_WAIT_WORDS = /unconsumed|wait record/i;
const LEGACY_SUSPENSION_LINE =
  /^(?=[^\r\n]*suspended)(?=[^\r\n]*(?:host-pr-watch|deferred-gate))/im;
const CAPACITY_RESUME = /capacity resume:/i;
const PILOT_LABEL = /generationId|observationId/i;

// ---------------------------------------------------------------------------------------------
// Input, paths and guarded file access

function requireSessionId(value, label) {
  if (typeof value !== 'string' || !PRESENCE_SESSION_ID_PATTERN.test(value)) {
    fail('INVALID_INPUT', `${label} must match ${PRESENCE_SESSION_ID_PATTERN.source}`);
  }
}

function requireItems(items) {
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_TEMPORARY_ITEMS) {
    fail('INVALID_INPUT', `items must hold 1 to ${MAX_TEMPORARY_ITEMS} entries`);
  }
}

async function prepare(operation, input, deps) {
  requireObject(input, 'input');
  requireClosedKeys(input, OPERATION_KEYS[operation], 'input');
  return makeContext(deps);
}

async function resolve(context, cwd) {
  await requireRootSyntax(cwd);
  await resolveRoot(context, cwd);
  const stateDir = path.join(context.cwd, RUNTIME_STATE_DIR);
  return { stateDir, mergeGateDir: path.join(stateDir, MERGE_GATE_DIR) };
}

const wisdomName = (sessionId) => `${WISDOM_PREFIX}${sessionId}${WISDOM_SUFFIX}`;
const checkpointName = (sessionId) => `${CHECKPOINT_PREFIX}${sessionId}${CHECKPOINT_SUFFIX}`;

// The part of `name` between a fixed prefix and suffix, or null.
function between(name, prefix, suffix) {
  if (!name.startsWith(prefix) || !name.endsWith(suffix)) return null;
  return name.length >= prefix.length + suffix.length
    ? name.slice(prefix.length, name.length - suffix.length)
    : null;
}

// One observation of a target that never follows a symlink. `state` is `missing`, `not-regular`,
// `multiply-linked`, `changed` (replaced while it was opened), `oversized`, `unreadable` or `ok`.
// `ok` and `multiply-linked` carry `read` (identity, size, digest, content) and `ctimeNs`; a rename
// or a new hard link moves ctime even where the modification time stays.
async function observe(context, target, maxBytes) {
  let info;
  try {
    info = await context.fs.lstat(target, { bigint: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return { state: 'missing' };
    return { state: 'unreadable' };
  }
  if (!info.isFile()) return { state: 'not-regular' };
  const read = await readBoundedFile(context.fs, target, maxBytes);
  if (read.state === 'not-regular') return { state: 'changed' };
  if (read.state !== 'ok') return { state: read.state };
  if (read.identity.ino !== String(info.ino) || read.identity.dev !== String(info.dev)) {
    return { state: 'changed' };
  }
  return {
    state: info.nlink === 1n ? 'ok' : 'multiply-linked',
    read,
    ctimeNs: String(info.ctimeNs),
  };
}

function sameObservation(before, after) {
  return (
    after.state === 'ok' &&
    before.ctimeNs === after.ctimeNs &&
    sameFileRead(before.read, after.read)
  );
}

// The result of an observation no proof can use.
function refusal(observation) {
  switch (observation.state) {
    case 'missing':
      return { result: 'absent' };
    case 'oversized':
      return { result: 'kept', code: 'OVERSIZED' };
    case 'unreadable':
      return { result: 'kept', code: 'UNREADABLE' };
    default:
      return { result: observation.state };
  }
}

// `null` while the target is still exactly the observed file, else the result that names why not.
async function drift(context, target, observed, maxBytes) {
  const again = await observe(context, target, maxBytes);
  if (sameObservation(observed, again)) return null;
  if (again.state === 'missing') return { result: 'absent' };
  if (again.state === 'multiply-linked') return { result: 'multiply-linked' };
  return { result: 'changed' };
}

async function isAbsent(context, target) {
  try {
    await context.fs.lstat(target);
    return false;
  } catch (error) {
    return error?.code === 'ENOENT';
  }
}

// Removes `target` only while it is still the observed file. The caller has already passed it
// through `guardTarget`: no Git call may sit between this comparison and the unlink, because a run
// that wakes up meanwhile would lose the file it just rewrote.
async function removeObserved(context, target, observed, maxBytes) {
  await assertDirectoryChain(context.cwd, path.dirname(target));
  const changed = await drift(context, target, observed, maxBytes);
  if (changed) return changed;
  try {
    await context.fs.unlink(target);
  } catch (error) {
    if (error?.code === 'ENOENT') return { result: 'absent' };
    fail('WRITE_FAILED', `cannot remove ${target}: ${error?.code ?? error?.message}`);
  }
  return (await isAbsent(context, target))
    ? { result: 'removed' }
    : { result: 'kept', code: 'WRITE_FAILED' };
}

// Turns an expected refusal or filesystem failure into `kept` with its code, so one item never
// stops the others. Anything else is a defect and propagates.
async function guarded(action) {
  try {
    return await action();
  } catch (error) {
    if (!(error instanceof RuntimeStateError) && typeof error?.errno !== 'number') throw error;
    return { result: 'kept', code: error.code };
  }
}

const isGone = ({ result }) => result === 'removed' || result === 'absent';

// Whether the owning validator accepts the complete pair behind `digest`. The validator reads the
// files itself; the caller's comparison with its own observation afterwards binds the verdict to
// the observed bytes.
async function validatePair(context, kind, messagePath, digest) {
  try {
    return kind === 'handoff'
      ? await validateHandoff({ path: messagePath, digest })
      : await validateEnvelope({ cwd: context.cwd, path: messagePath, digest });
  } catch (error) {
    if (error instanceof MergeGateHandoffError || error instanceof DelegationEnvelopeError) {
      return null;
    }
    throw error;
  }
}

const snapshotPathOf = (messagePath) => messagePath.replace(/\.txt$/, '.json');

// The snapshot goes first: a message alone is still proven by its digest, a snapshot alone is not.
// Both must be guarded by the caller and unchanged before either is touched.
async function removePair(context, messagePath, message, snapshot) {
  const changed = await drift(context, messagePath, message, MAX_TEMPORARY_BYTES);
  if (changed) {
    // A message that vanished leaves its snapshot unproven, so the pair is not gone.
    const { result } = changed;
    return { snapshot: null, message: { result: result === 'absent' ? 'changed' : result } };
  }
  const first =
    snapshot.state === 'missing'
      ? null
      : await guarded(() =>
          removeObserved(context, snapshotPathOf(messagePath), snapshot, MAX_TEMPORARY_BYTES),
        );
  if (first && !isGone(first)) return { snapshot: first, message: null };
  return {
    snapshot: first,
    message: await guarded(() =>
      removeObserved(context, messagePath, message, MAX_TEMPORARY_BYTES),
    ),
  };
}

// ---------------------------------------------------------------------------------------------
// merge-gate delete-temporary

const DELETE_ITEM_KEYS = Object.freeze({
  wisdom: Object.freeze(['kind', 'sessionId', 'token']),
  checkpoint: Object.freeze(['kind', 'sessionId', 'token']),
  handoff: Object.freeze(['kind', 'path', 'digest']),
  delegation: Object.freeze(['kind', 'path', 'digest']),
});
// Only the wisdom file stores the tokens and delegation responses durably, so what it proves goes
// first; the handoff, the caller's own, goes last.
const DELETE_ORDER = Object.freeze(['checkpoint', 'delegation', 'wisdom', 'handoff']);

function requireDeleteItem(item, index) {
  const label = `items[${index}]`;
  requireObject(item, label);
  if (typeof item.kind !== 'string' || !Object.hasOwn(DELETE_ITEM_KEYS, item.kind)) {
    fail('INVALID_INPUT', `${label}.kind must be one of ${DELETE_ORDER.join(', ')}`);
  }
  requireClosedKeys(item, DELETE_ITEM_KEYS[item.kind], label);
  if (item.kind === 'wisdom' || item.kind === 'checkpoint') {
    requireSessionId(item.sessionId, `${label}.sessionId`);
    if (typeof item.token !== 'string' || !TOKEN_PATTERN.test(item.token)) {
      fail('INVALID_INPUT', `${label}.token must match ${TOKEN_PATTERN.source}`);
    }
    return;
  }
  if (typeof item.path !== 'string' || !path.isAbsolute(item.path)) {
    fail('INVALID_INPUT', `${label}.path must be an absolute path`);
  }
  if (typeof item.digest !== 'string' || !DIGEST.test(item.digest)) {
    fail('INVALID_INPUT', `${label}.digest must be sha256:<64 lowercase hex>`);
  }
}

// Whether an observed wisdom file contains the token as a whole hexadecimal word.
function containsToken(wisdom, token) {
  return (
    wisdom.state === 'ok' &&
    new RegExp(`(?<![0-9a-f])${token}(?![0-9a-f])`).test(wisdom.read.content.toString('utf8'))
  );
}

async function deleteSessionFile(context, stateDir, { kind, sessionId, token }) {
  if (!(await assertDirectoryChain(context.cwd, stateDir, { allowMissing: true }))) {
    return { result: 'absent' };
  }
  const wisdomPath = path.join(stateDir, wisdomName(sessionId));
  const isWisdom = kind === 'wisdom';
  const target = isWisdom ? wisdomPath : path.join(stateDir, checkpointName(sessionId));
  const maxBytes = isWisdom ? MAX_WISDOM_BYTES : MAX_TEMPORARY_BYTES;
  const observed = await observe(context, target, maxBytes);
  if (observed.state !== 'ok') return refusal(observed);
  const wisdom = isWisdom ? observed : await observe(context, wisdomPath, MAX_WISDOM_BYTES);
  if (wisdom.state === 'oversized' || wisdom.state === 'unreadable') return refusal(wisdom);
  if (!containsToken(wisdom, token)) return { result: 'not-owned' };
  await guardTarget(context, target);
  return removeObserved(context, target, observed, maxBytes);
}

async function deletePair(context, mergeGateDir, { kind, path: messagePath, digest }) {
  // Refused by its name alone: a path elsewhere is never inspected.
  const name = path.basename(messagePath);
  if (messagePath !== path.join(mergeGateDir, name)) {
    return { result: 'kept', code: 'UNSAFE_TARGET' };
  }
  if (!(kind === 'handoff' ? HANDOFF_NAME : MESSAGE_NAME).test(name)) {
    return { result: 'not-owned' };
  }
  if (!(await assertDirectoryChain(context.cwd, mergeGateDir, { allowMissing: true }))) {
    return { result: 'absent' };
  }
  const message = await observe(context, messagePath, MAX_TEMPORARY_BYTES);
  const snapshot = await observe(context, snapshotPathOf(messagePath), MAX_TEMPORARY_BYTES);
  if (message.state === 'missing') {
    return { result: snapshot.state === 'missing' ? 'absent' : 'not-owned' };
  }
  if (message.state !== 'ok') return refusal(message);
  if (snapshot.state !== 'ok' && snapshot.state !== 'missing') return refusal(snapshot);
  if (`sha256:${message.read.sha256}` !== digest) return { result: 'not-owned' };
  if (
    snapshot.state === 'ok' &&
    (await validatePair(context, kind, messagePath, digest)) === null
  ) {
    const replaced =
      (await drift(context, messagePath, message, MAX_TEMPORARY_BYTES)) ??
      (await drift(context, snapshotPathOf(messagePath), snapshot, MAX_TEMPORARY_BYTES));
    return { result: replaced ? 'changed' : 'not-owned' };
  }
  if (snapshot.state === 'ok') await guardTarget(context, snapshotPathOf(messagePath));
  await guardTarget(context, messagePath);
  const removed = await removePair(context, messagePath, message, snapshot);
  const parts = [removed.snapshot, removed.message].filter(Boolean);
  // An `absent` part vanished on its own after it was proven; the pair is gone either way.
  return parts.find((part) => !isGone(part)) ?? { result: 'removed' };
}

export async function deleteTemporary(input, deps = {}) {
  const context = await prepare('merge-gate delete-temporary', input, deps);
  requireItems(input.items);
  input.items.forEach(requireDeleteItem);
  const { stateDir, mergeGateDir } = await resolve(context, input.cwd);
  const results = new Array(input.items.length);
  for (const kind of DELETE_ORDER) {
    for (const [index, item] of input.items.entries()) {
      if (item.kind !== kind) continue;
      const bySession = kind === 'wisdom' || kind === 'checkpoint';
      const outcome = await guarded(() =>
        bySession
          ? deleteSessionFile(context, stateDir, item)
          : deletePair(context, mergeGateDir, item),
      );
      results[index] = {
        kind,
        ...(bySession ? { sessionId: item.sessionId } : { path: item.path }),
        ...outcome,
      };
    }
  }
  return { items: results };
}

// ---------------------------------------------------------------------------------------------
// The inventory behind merge-gate prune-temporary. It only reads.

// The names in one runtime directory, or an empty list while it does not exist.
async function namesIn(context, directory) {
  if (!(await assertDirectoryChain(context.cwd, directory, { allowMissing: true }))) return [];
  try {
    return (await context.fs.readdir(directory)).sort();
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    return fail('UNSAFE_TARGET', `cannot list ${directory}: ${error?.code ?? error?.message}`);
  }
}

function mtimeMs(observation) {
  return Number(BigInt(observation.read.identity.mtimeNs) / 1_000_000n);
}

// One candidate file; `sha256` is null where the file could not be read.
function fileOf(directory, name, observation, maxBytes) {
  return {
    name,
    target: path.join(directory, name),
    sha256: observation.read?.sha256 ?? null,
    observation,
    maxBytes,
  };
}

// The handoff lines a message states, read without its snapshot, or null when it is not one
// canonical handoff of this file name.
function handoffLinesOf(text, prNumber) {
  try {
    const lines = renderLines(normalizeLines(text.split('\n').slice(0, -1)));
    return renderText(lines) === text && lines.includes(`PR: ${prNumber}`) ? lines : null;
  } catch (error) {
    if (error instanceof MergeGateHandoffError) return null;
    throw error;
  }
}

const lineValue = (lines, key) =>
  lines.find((line) => line.startsWith(`${key}: `))?.slice(key.length + 2);

// Reads one pair. `problem` names why it cannot be judged; `namedWisdom` is the wisdom file name a
// handoff states, and `pullRequest` the number of a validated, complete handoff.
async function readPair(context, { stateDir, mergeGateDir }, stem) {
  const messageName = `${stem}.txt`;
  const handoff = HANDOFF_NAME.exec(messageName);
  const pair = {
    stem,
    kind: handoff ? 'handoff' : 'delegation',
    messagePath: path.join(mergeGateDir, messageName),
    files: [],
    problem: null,
    namedWisdom: null,
    pullRequest: null,
  };
  const message = await observe(context, pair.messagePath, MAX_TEMPORARY_BYTES);
  const snapshot = await observe(context, snapshotPathOf(pair.messagePath), MAX_TEMPORARY_BYTES);
  pair.message = message;
  pair.snapshot = snapshot;
  for (const [name, observation] of [
    [`${stem}.json`, snapshot],
    [messageName, message],
  ]) {
    if (observation.state !== 'missing') {
      pair.files.push(fileOf(mergeGateDir, name, observation, MAX_TEMPORARY_BYTES));
    }
  }
  if (pair.files.length === 0) return null;
  if (pair.files.some((file) => file.observation.state !== 'ok')) {
    pair.problem = 'pair-unreadable';
  } else if (message.state === 'missing') {
    pair.problem = 'snapshot-without-message';
  } else {
    const complete = snapshot.state === 'ok';
    const digest = `sha256:${message.read.sha256}`;
    const valid = complete
      ? await validatePair(context, pair.kind, pair.messagePath, digest)
      : null;
    if (complete && valid === null) {
      pair.problem = 'pair-invalid';
    } else if (handoff) {
      const lines =
        valid?.lines ?? handoffLinesOf(message.read.content.toString('utf8'), handoff[1]);
      const wisdomPath = lines && lineValue(lines, 'Wisdom file');
      if (!lines) pair.problem = 'pair-invalid';
      else if (path.dirname(wisdomPath) !== stateDir) pair.problem = 'wisdom-path-foreign';
      else {
        pair.namedWisdom = path.basename(wisdomPath);
        if (valid) pair.pullRequest = Number(handoff[1]);
      }
    }
  }
  // Only identity and digest are needed from here on.
  for (const { observation } of pair.files) delete observation.read?.content;
  return pair;
}

// The blocking evidence a wisdom text carries by itself.
function textEvidence(text, wakeIds, pilotIds) {
  const evidence = [];
  if (wakeIds.some((id) => text.includes(id))) evidence.push('wake-result');
  const states = [...text.matchAll(WAIT_STATE_VALUE)].map((match) => match[1].toLowerCase());
  if (states.some((state) => state !== 'consumed')) {
    evidence.push('wait-unconsumed');
  } else if (
    !WAIT_STATE_LINE.test(text) &&
    (LEGACY_WAIT_WORDS.test(text) || LEGACY_SUSPENSION_LINE.test(text))
  ) {
    evidence.push('legacy-wait-wording');
  }
  if (CAPACITY_RESUME.test(text)) evidence.push('capacity-resume');
  if (PILOT_LABEL.test(text) || pilotIds.some((id) => text.includes(id))) {
    evidence.push('pilot-observation-handle');
  }
  return evidence;
}

// The names in one pilot-handle directory: empty when it is absent or a plain non-directory, null
// when it cannot be read or is a symlink.
async function pilotNames(context, directory) {
  let info;
  try {
    info = await context.fs.lstat(directory);
  } catch (error) {
    return error?.code === 'ENOENT' ? [] : null;
  }
  if (info.isSymbolicLink()) return null;
  if (!info.isDirectory()) return [];
  try {
    return await namesIn(context, directory);
  } catch (error) {
    if (error instanceof RuntimeStateError) return null;
    throw error;
  }
}

// The identifiers of the pilot observation handles, `<generationId>/<observationId>.json`.
// `complete` is false when a directory could not be read, since any wisdom file may then name a
// handle this scan did not see.
async function pilotObservations(context, stateDir) {
  const root = path.join(stateDir, PILOT_HANDLE_DIRECTORY);
  const generations = await pilotNames(context, root);
  const pilot = { ids: [], complete: generations !== null };
  for (const generation of generations ?? []) {
    const names = await pilotNames(context, path.join(root, generation));
    if (names === null) pilot.complete = false;
    for (const name of names ?? []) {
      if (name.endsWith('.json') && name.length > 5) pilot.ids.push(name.slice(0, -5));
    }
  }
  return pilot;
}

// Reads every wisdom file once, without a cap, and keeps only the facts derived from its text.
async function readWisdomFiles(context, stateDir, names, { stems, wakeIds, pilotIds }) {
  const wisdom = new Map();
  for (const name of names) {
    const sessionId = between(name, WISDOM_PREFIX, WISDOM_SUFFIX);
    if (sessionId === null) continue;
    const observation = await observe(context, path.join(stateDir, name), MAX_WISDOM_BYTES);
    if (observation.state === 'missing') continue;
    const record = {
      name,
      sessionId: PRESENCE_SESSION_ID_PATTERN.test(sessionId) ? sessionId : null,
      observation,
      readable: observation.read !== undefined,
      namedStems: new Set(),
      evidence: [],
      labelledToken: false,
    };
    if (record.readable) {
      const text = observation.read.content.toString('utf8');
      delete observation.read.content;
      record.namedStems = new Set(stems.filter((stem) => text.includes(stem)));
      record.evidence = textEvidence(text, wakeIds, pilotIds);
      record.labelledToken = LABELLED_TOKEN.test(text);
    }
    wisdom.set(name, record);
  }
  return wisdom;
}

// The sessions of the command-run records that matter: `active` ones, invalid ones whose session is
// still legible, and whether any invalid record hides its session.
async function readCommandRuns(context, stateDir) {
  const directory = path.join(stateDir, COMMAND_RUN_DIRECTORY);
  const runs = { active: new Set(), invalid: new Set(), unattributable: false };
  for (const name of await namesIn(context, directory)) {
    const match = RECORD_NAME_PATTERN.exec(name);
    if (!match) continue;
    const loaded = await readCommandRunRecord(context, path.join(directory, name), match[1]);
    if (loaded.state === 'missing') continue;
    if (loaded.state === 'valid') {
      if (loaded.record.state === 'active') runs.active.add(loaded.record.sessionId);
      continue;
    }
    const parsed = parseObject(loaded.read);
    if (PRESENCE_SESSION_ID_PATTERN.test(String(parsed?.sessionId ?? ''))) {
      runs.invalid.add(String(parsed.sessionId));
    } else {
      runs.unattributable = true;
    }
  }
  return runs;
}

function parseObject(read) {
  if (!read?.content) return null;
  try {
    const parsed = JSON.parse(read.content.toString('utf8'));
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// The marker, run record and command-run state of one session, with the pull requests the marker
// and the record's `wait` events name. A `presence` event names other runs' pull requests and is
// never a source.
async function readSessionRecords(context, stateDir, sessionId, commandRuns) {
  const facts = { marker: false, runRecord: false, evidence: [], unknown: [], mtimes: [] };
  facts.pullRequests = new Set();
  const markerDir = path.join(stateDir, PRESENCE_DIRECTORY);
  const runRecord = runRecordPaths(context, sessionId);
  // Observed before they are read, so a later recheck covers the evidence taken from them. An absent
  // file counts too: one that appears meanwhile belongs to a run that woke up.
  facts.records = [];
  for (const target of [path.join(markerDir, `${sessionId}.json`), runRecord.file]) {
    const observation = await observe(context, target, MAX_TEMPORARY_BYTES);
    delete observation.read?.content;
    facts.records.push({ target, observation });
  }
  if (await assertDirectoryChain(context.cwd, markerDir, { allowMissing: true })) {
    const target = path.join(markerDir, `${sessionId}.json`);
    const loaded = await readMarker(context, target, sessionId, null);
    if (loaded.state !== 'missing') {
      facts.marker = true;
      facts.evidence.push('presence-marker');
      if (loaded.state === 'valid') facts.pullRequests.add(loaded.marker.prNumber);
      else facts.unknown.push('presence-marker-invalid');
      if (loaded.read) facts.mtimes.push(mtimeMs(loaded));
    }
  }
  const read = await readRunRecordFile(context, runRecord);
  if (read.state !== 'missing') {
    facts.runRecord = true;
    facts.evidence.push('run-record');
    if (read.state === 'ok') facts.mtimes.push(mtimeMs({ read }));
    const events = runRecordEvents(read, sessionId);
    if (events === null) facts.unknown.push('run-record-invalid');
    for (const event of events ?? []) {
      if (event.type === 'wait') facts.pullRequests.add(event.pullRequest);
    }
  }
  facts.commandRunActive = commandRuns.active.has(sessionId);
  if (facts.commandRunActive) facts.evidence.push('command-run-active');
  if (commandRuns.invalid.has(sessionId)) facts.unknown.push('command-run-invalid');
  if (commandRuns.unattributable) facts.unknown.push('command-run-unattributable');
  return facts;
}

function runRecordEvents(read, sessionId) {
  const token = parseObject(read)?.token;
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return null;
  try {
    return decodeRunRecord(read, sessionId, token).events;
  } catch (error) {
    if (error instanceof RuntimeStateError) return null;
    throw error;
  }
}

// Which wisdom files a pair belongs to: the one a handoff names and every one that names the pair.
function pairOwners(pair, wisdom) {
  const owners = new Set();
  if (pair.namedWisdom !== null && wisdom.has(pair.namedWisdom)) owners.add(pair.namedWisdom);
  for (const record of wisdom.values()) {
    if (record.namedStems.has(pair.stem)) owners.add(record.name);
  }
  return [...owners];
}

function finishEntry(entry, now, mtimes) {
  const newest = mtimes.length === 0 ? now : Math.max(...mtimes);
  entry.tooYoung = now - newest < MIN_AGE_MS;
  entry.ageSeconds = Math.max(0, Math.floor((now - newest) / 1000));
  return entry;
}

const observedMtimes = (files) =>
  files.filter((file) => file.observation.read).map((file) => mtimeMs(file.observation));

function buildGroup(record, checkpoint, pairs, facts, stateDir, now) {
  const wisdomFile = fileOf(stateDir, record.name, record.observation, MAX_WISDOM_BYTES);
  const files = [
    ...(checkpoint ? [checkpoint] : []),
    ...pairs.filter((pair) => pair.kind === 'delegation').flatMap((pair) => pair.files),
    wisdomFile,
    ...pairs.filter((pair) => pair.kind === 'handoff').flatMap((pair) => pair.files),
  ];
  const pullRequests = new Set(facts.pullRequests);
  for (const pair of pairs) {
    if (pair.pullRequest !== null && pair.namedWisdom === record.name) {
      pullRequests.add(pair.pullRequest);
    }
  }
  const unknown = [...facts.unknown];
  if (!record.readable) unknown.push('wisdom-unreadable');
  else if (record.observation.state !== 'ok') unknown.push('wisdom-multiply-linked');
  if (checkpoint && checkpoint.observation.state !== 'ok') unknown.push('checkpoint-unreadable');
  unknown.push(...pairs.map((pair) => pair.problem).filter(Boolean));
  return finishEntry(
    {
      kind: 'session',
      id: record.sessionId,
      files,
      checkpoint,
      wisdomFile,
      pairs,
      unknown: [...new Set(unknown)],
      blocking: [...facts.evidence, ...record.evidence],
      commandRunActive: facts.commandRunActive,
      pullRequest: pullRequests.size === 1 ? [...pullRequests][0] : null,
      pullRequestReason:
        pullRequests.size === 1
          ? null
          : pullRequests.size === 0
            ? 'pull-request-unknown'
            : 'pull-request-contradictory',
      marker: facts.marker,
      runRecord: facts.runRecord,
      records: facts.records,
    },
    now,
    [...observedMtimes(files), ...facts.mtimes],
  );
}

// Everything `prune-temporary` can list, classified from one uncapped read of the runtime state.
async function takeInventory(context, dirs, now) {
  const { stateDir, mergeGateDir } = dirs;
  const unexpected = [];
  const stateNames = await namesIn(context, stateDir);
  const stems = new Set();
  for (const name of await namesIn(context, mergeGateDir)) {
    const match = /^(.+)\.(?:txt|json)$/.exec(name);
    const message = match && `${match[1]}.txt`;
    if (message && (HANDOFF_NAME.test(message) || MESSAGE_NAME.test(message))) stems.add(match[1]);
    else if (!FOREIGN_NAME.test(name)) unexpected.push(name);
  }
  const checkpoints = new Map();
  for (const name of stateNames) {
    const wisdomId = between(name, WISDOM_PREFIX, WISDOM_SUFFIX);
    const checkpointId = between(name, CHECKPOINT_PREFIX, CHECKPOINT_SUFFIX);
    const id = wisdomId ?? checkpointId;
    if (id === null) continue;
    if (!PRESENCE_SESSION_ID_PATTERN.test(id)) {
      unexpected.push(name);
    } else if (checkpointId !== null) {
      const target = path.join(stateDir, name);
      const observation = await observe(context, target, MAX_TEMPORARY_BYTES);
      if (observation.state === 'missing') continue;
      delete observation.read?.content;
      checkpoints.set(id, fileOf(stateDir, name, observation, MAX_TEMPORARY_BYTES));
    }
  }
  // The pairs are read before the wisdom files, so a wisdom file that names a pair is read later
  // than that pair.
  const pairs = [];
  for (const stem of stems) {
    const pair = await readPair(context, dirs, stem);
    if (pair) pairs.push(pair);
  }
  const wakeIds = (await namesIn(context, path.join(stateDir, PR_WAKE_DIRECTORY)))
    .map((name) => WAKE_RESULT_NAME.exec(name)?.[1])
    .filter(Boolean);
  const pilot = await pilotObservations(context, stateDir);
  const wisdom = await readWisdomFiles(context, stateDir, stateNames, {
    stems: pairs.map((pair) => pair.stem),
    wakeIds,
    pilotIds: pilot.ids,
  });
  const commandRuns = await readCommandRuns(context, stateDir);
  const scanComplete = [...wisdom.values()].every((record) => record.readable);

  const owned = new Map([...wisdom.keys()].map((name) => [name, []]));
  const attributed = new Set();
  const entries = [];
  const orphanPair = (pair, unknown) =>
    entries.push(
      finishEntry(
        { kind: 'pair', id: pair.stem, files: pair.files, pairs: [pair], unknown },
        now,
        observedMtimes(pair.files),
      ),
    );
  for (const pair of pairs) {
    const owners = pairOwners(pair, wisdom);
    for (const name of owners) {
      // A wisdom file that merely names a handoff is not attributed by it.
      if (pair.kind === 'delegation' || pair.namedWisdom === name) attributed.add(name);
    }
    if (owners.length === 1) {
      owned.get(owners[0]).push(pair);
    } else if (owners.length > 1) {
      // Removing one of the groups must not take a file the other run still names.
      orphanPair(pair, ['pair-shared']);
    } else if (pair.problem) {
      orphanPair(pair, [pair.problem]);
    } else {
      orphanPair(pair, pair.kind === 'delegation' && !scanComplete ? ['wisdom-unreadable'] : []);
    }
  }

  let unattributedWisdomFiles = 0;
  for (const record of wisdom.values()) {
    const { sessionId } = record;
    const checkpoint = checkpoints.get(sessionId) ?? null;
    const facts =
      sessionId === null
        ? null
        : await readSessionRecords(context, stateDir, sessionId, commandRuns);
    if (
      facts !== null &&
      (attributed.has(record.name) ||
        checkpoint !== null ||
        facts.marker ||
        facts.runRecord ||
        record.labelledToken)
    ) {
      if (!pilot.complete) facts.unknown.push('pilot-observation-handle');
      const group = buildGroup(record, checkpoint, owned.get(record.name), facts, stateDir, now);
      entries.push(group);
      continue;
    }
    if (facts !== null) unattributedWisdomFiles += 1;
    for (const pair of owned.get(record.name)) orphanPair(pair, ['named-by-wisdom-file']);
  }

  for (const [sessionId, checkpoint] of checkpoints) {
    if (wisdom.has(wisdomName(sessionId))) continue;
    const facts = await readSessionRecords(context, stateDir, sessionId, commandRuns);
    const unknown = [...facts.evidence, ...facts.unknown];
    if (checkpoint.observation.state !== 'ok') unknown.push('checkpoint-unreadable');
    entries.push(
      finishEntry(
        {
          kind: 'checkpoint',
          id: sessionId,
          files: [checkpoint],
          checkpoint,
          pairs: [],
          unknown,
          records: facts.records,
        },
        now,
        [...observedMtimes([checkpoint]), ...facts.mtimes],
      ),
    );
  }
  return {
    entries,
    unexpected,
    unattributedWisdomFiles,
    sessions: new Set([...wisdom.values()].map((record) => record.sessionId)),
    stems: new Set(pairs.map((pair) => pair.stem)),
    checkpoints,
  };
}

// ---------------------------------------------------------------------------------------------
// merge-gate prune-temporary

function classOf(entry) {
  if (entry.unknown.length > 0) return 'unknown';
  if (entry.kind === 'pair') return 'orphaned-pair';
  if (entry.kind === 'checkpoint') return 'orphaned-checkpoint';
  return entry.blocking.length === 0 ? 'ended' : 'possibly-suspended';
}

// The reasons that keep an entry, empty when it may be removed. `item` is the confirmed item, or
// undefined for the preview, which cannot know the state of a pull request.
function keepReasons(entry, item) {
  const reasons = [...entry.unknown];
  if (entry.kind === 'session') {
    const state = item?.pullRequestState;
    const refused = [];
    if (state === 'open') refused.push('pull-request-open');
    if (state === 'unavailable') refused.push('forge-unavailable');
    if (
      state !== undefined &&
      entry.pullRequest !== null &&
      entry.pullRequest !== item.pullRequest
    ) {
      refused.push('pull-request-mismatch');
    }
    if (entry.blocking.length > 0) {
      if (entry.pullRequestReason) refused.push(entry.pullRequestReason);
      if (state === undefined || refused.length > 0) reasons.push(...entry.blocking);
      else if (entry.commandRunActive) reasons.push('command-run-active');
    }
    reasons.push(...refused);
  }
  if (entry.tooYoung) reasons.push('too-young');
  // Unread pilot handles and a handle the text names share one reason.
  return [...new Set(reasons)];
}

// The order in the capped preview: what cleanup can offer now, what depends on a pull request, then
// the rest, so entries that stay for good never hide a removable one.
function previewRank(entry, reasons) {
  if (reasons.length === 0) return 0;
  return classOf(entry) === 'possibly-suspended' && entry.pullRequest !== null ? 1 : 2;
}

function publicEntry(entry, reasons) {
  const files = entry.files.map(({ name, sha256 }) => ({ name, sha256 }));
  const base = { kind: entry.kind, id: entry.id, class: classOf(entry), reasons };
  const removable = reasons.length === 0;
  return entry.kind === 'session'
    ? {
        ...base,
        pullRequest: entry.pullRequest,
        ageSeconds: entry.ageSeconds,
        files,
        marker: entry.marker,
        runRecord: entry.runRecord,
        removable,
      }
    : { ...base, ageSeconds: entry.ageSeconds, files, removable };
}

function preview(inventory) {
  const ranked = inventory.entries
    .map((entry) => {
      const reasons = keepReasons(entry);
      return { entry, reasons, rank: previewRank(entry, reasons) };
    })
    .sort((left, right) => left.rank - right.rank);
  const listed = ranked
    .slice(0, MAX_REPORTED_ENTRIES)
    .map(({ entry, reasons }) => publicEntry(entry, reasons));
  return {
    groups: listed.filter((entry) => entry.kind === 'session'),
    orphans: listed.filter((entry) => entry.kind !== 'session'),
    unattributedWisdomFiles: inventory.unattributedWisdomFiles,
    // An untrusted name is never echoed, only its digest.
    unexpected: inventory.unexpected.slice(0, MAX_REPORTED_ENTRIES).map((name) => ({
      fileNameSha256: createHash('sha256').update(name).digest('hex'),
    })),
    truncated:
      ranked.length > MAX_REPORTED_ENTRIES || inventory.unexpected.length > MAX_REPORTED_ENTRIES,
  };
}

function requirePruneItem(item, index) {
  const label = `items[${index}]`;
  requireObject(item, label);
  requireClosedKeys(item, ['kind', 'id', 'files', 'pullRequest', 'pullRequestState'], label);
  if (!['session', 'pair', 'checkpoint'].includes(item.kind)) {
    fail('INVALID_INPUT', `${label}.kind must be session, pair or checkpoint`);
  }
  if (item.kind !== 'pair') {
    requireSessionId(item.id, `${label}.id`);
  } else if (
    typeof item.id !== 'string' ||
    !(HANDOFF_NAME.test(`${item.id}.txt`) || MESSAGE_NAME.test(`${item.id}.txt`))
  ) {
    fail('INVALID_INPUT', `${label}.id must be the file stem of a pair`);
  }
  if (!Array.isArray(item.files) || item.files.length === 0 || item.files.length > MAX_ITEM_FILES) {
    fail('INVALID_INPUT', `${label}.files must hold 1 to ${MAX_ITEM_FILES} files`);
  }
  for (const file of item.files) {
    requireObject(file, `${label}.files entry`);
    requireClosedKeys(file, ['name', 'sha256'], `${label}.files entry`);
    if (typeof file.name !== 'string' || !FILE_NAME.test(file.name)) {
      fail('INVALID_INPUT', `${label}.files needs the file names of the preview`);
    }
    if (typeof file.sha256 !== 'string' || !SHA256.test(file.sha256)) {
      fail('INVALID_INPUT', `${label}.files needs the SHA-256 digests of the preview`);
    }
  }
  if (new Set(item.files.map((file) => file.name)).size !== item.files.length) {
    fail('INVALID_INPUT', `${label}.files must name each file once`);
  }
  if (item.pullRequest === undefined && item.pullRequestState === undefined) return;
  if (
    item.kind !== 'session' ||
    !Number.isSafeInteger(item.pullRequest) ||
    item.pullRequest < 1 ||
    !PULL_REQUEST_STATES.includes(item.pullRequestState)
  ) {
    fail(
      'INVALID_INPUT',
      `${label} needs pullRequest and pullRequestState together, and only for a session`,
    );
  }
}

function sameFiles(entry, files) {
  const confirmed = new Map(files.map((file) => [file.name, file.sha256]));
  return (
    entry.files.length === confirmed.size &&
    entry.files.every((file) => confirmed.get(file.name) === file.sha256)
  );
}

// Whether every file of an entry, its marker and its run record are still what the inventory saw.
async function entryUnchanged(context, entry) {
  for (const file of entry.files) {
    if (await drift(context, file.target, file.observation, file.maxBytes)) return false;
  }
  for (const { target, observation } of entry.records ?? []) {
    const again = await observe(context, target, MAX_TEMPORARY_BYTES);
    const bothMissing = observation.state === 'missing' && again.state === 'missing';
    if (!bothMissing && !sameObservation(observation, again)) return false;
  }
  return true;
}

// Removes the files of one proven entry in the order of DELETE_ORDER, or returns null with nothing
// removed when the entry changed since the inventory. The handoffs attribute the wisdom file, so
// they stay while it does. The guard, the only step with Git calls, runs for every file first: the
// recheck of the whole entry then directly precedes the first removal. A file the guard refuses
// stays, and so does the pair it belongs to.
async function removeEntry(context, entry) {
  const results = new Map();
  const record = (name, outcome) => outcome && results.set(name, outcome);
  for (const file of entry.files) {
    record(file.name, await guarded(() => guardTarget(context, file.target)));
  }
  if (!(await entryUnchanged(context, entry))) return null;
  const removeFile = async (file) => {
    if (results.has(file.name)) return;
    record(
      file.name,
      await guarded(() => removeObserved(context, file.target, file.observation, file.maxBytes)),
    );
  };
  const removePairs = async (kind) => {
    for (const pair of entry.pairs.filter((candidate) => candidate.kind === kind)) {
      if (pair.files.some((file) => results.has(file.name))) continue;
      const removed = await guarded(() =>
        removePair(context, pair.messagePath, pair.message, pair.snapshot),
      );
      if (removed.result) {
        record(`${pair.stem}.txt`, removed);
        continue;
      }
      record(`${pair.stem}.json`, removed.snapshot);
      record(`${pair.stem}.txt`, removed.message);
    }
  };
  if (entry.checkpoint) await removeFile(entry.checkpoint);
  await removePairs('delegation');
  if (entry.wisdomFile) await removeFile(entry.wisdomFile);
  if (!entry.wisdomFile || isGone(results.get(entry.wisdomFile.name))) await removePairs('handoff');
  return entry.files.map(({ name }) => ({ name, ...(results.get(name) ?? { result: 'kept' }) }));
}

// Why a confirmed entry is no longer listed although its files exist, or null when they are gone.
function unlistedReason(inventory, { kind, id }) {
  if (kind === 'session') return inventory.sessions.has(id) ? 'unattributed' : null;
  const exists = kind === 'pair' ? inventory.stems.has(id) : inventory.checkpoints.has(id);
  return exists ? 'not-orphaned' : null;
}

async function pruneOne(context, dirs, item, now) {
  const inventory = await takeInventory(context, dirs, now);
  const entry = inventory.entries.find(({ kind, id }) => kind === item.kind && id === item.id);
  if (!entry) {
    const reason = unlistedReason(inventory, item);
    return reason ? { result: 'kept', reasons: [reason] } : { result: 'missing' };
  }
  const readable = entry.files.every((file) => file.sha256 !== null);
  if (readable && !sameFiles(entry, item.files)) return { result: 'changed' };
  const reasons = keepReasons(entry, item);
  if (reasons.length > 0) return { result: 'kept', reasons };
  const files = await removeEntry(context, entry);
  if (files === null) return { result: 'changed' };
  const left = files.filter((file) => !isGone(file));
  if (left.length === 0) return { result: 'removed' };
  const result =
    left.length < files.length
      ? 'partial'
      : left.some((file) => file.result === 'changed')
        ? 'changed'
        : 'kept';
  return { result, files };
}

export async function pruneTemporary(input, deps = {}) {
  const context = await prepare('merge-gate prune-temporary', input, deps);
  const { items } = input;
  if (items !== undefined) {
    requireItems(items);
    items.forEach(requirePruneItem);
    if (new Set(items.map(({ kind, id }) => `${kind} ${id}`)).size !== items.length) {
      fail('INVALID_INPUT', 'items must name each candidate once');
    }
  }
  const dirs = await resolve(context, input.cwd);
  const now = (deps.now ?? Date.now)();
  if (items === undefined) return preview(await takeInventory(context, dirs, now));
  const results = [];
  for (const item of items) {
    // Each item is judged on its own fresh inventory: an earlier removal can change the evidence.
    const outcome = await guarded(() => pruneOne(context, dirs, item, now));
    const { code, ...rest } = outcome;
    results.push({
      kind: item.kind,
      id: item.id,
      ...rest,
      ...(code === undefined ? {} : { reasons: [code] }),
    });
  }
  return { items: results };
}
