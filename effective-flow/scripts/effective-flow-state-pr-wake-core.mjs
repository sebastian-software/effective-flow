// Runtime-state helper: the cleanup view of the background pull-request wake result files that
// `remote-tracker.mjs pr-wake-wait` writes at
// `<RUNTIME_STATE_ROOT>/.effective-flow/pr-wake/<wait-id>.json`:
//
//   pr-wake list   {cwd}
//   pr-wake prune  {cwd, waitIds}
//
// The run that started a wake consumes its own file through `remote-tracker.mjs pr-wake-result`;
// a file is left behind when that run ended, crashed or was stopped first. Orphanhood follows the
// pilot gate observations: a file is `referenced` while any wisdom file
// `.effective-flow/.wisdom-accumulation-*.tmp.md` contains its wait id literally, `false` when none
// does, and `unknown` when a wisdom file cannot be read safely. Only an unreferenced file is
// removable; age never decides. A literal match can only keep a file, never remove a live one,
// because the waiting run records the wait id in its wisdom file before the wake can write.
//
// `list` only reads, never follows a symlink and echoes no untrusted name. `prune` re-proves the
// orphan condition per file under the runtime-state guard and a symlink-free directory chain, and
// unlinks only the file whose identity is unchanged since that proof.

import { createHash } from 'node:crypto';
import path from 'node:path';
import { RUNTIME_STATE_DIR, assertDirectoryChain, guardTargets } from './runtime-state-guard.mjs';
import { WAKE_RESULT_DIR, WAKE_RESULT_NAME } from './remote-tracker-shared-core.mjs';
import {
  MAX_REPORTED_ENTRIES,
  OPERATION_KEYS,
  fail,
  makeContext,
  requireClosedKeys,
  requireObject,
  requireRootSyntax,
  resolveRoot,
} from './effective-flow-state-core.mjs';
import { readBoundedFile } from './runtime-file-primitives.mjs';

export const PR_WAKE_DIRECTORY = WAKE_RESULT_DIR;
export const MAX_PRUNE_WAIT_IDS = MAX_REPORTED_ENTRIES;
// The read bound of one wisdom file during the reference scan; a larger one makes the scan
// `unknown`, which keeps every file.
export const MAX_WISDOM_BYTES = 4 * 1024 * 1024;
export const PRUNE_RESULTS = Object.freeze([
  'removed',
  'referenced',
  'missing',
  'not-regular',
  'wisdom-unreadable',
  'changed',
]);

export const WISDOM_PREFIX = '.wisdom-accumulation-';
export const WISDOM_SUFFIX = '.tmp.md';
// The temporaries `createNoClobber` writes through (`.pr-wake-<16 hex>.tmp`); `list` skips them.
const TEMPORARY_PATTERN = /^\.pr-wake-[0-9a-f]{16}\.tmp$/;

function requireWaitId(value, label) {
  if (typeof value !== 'string' || !WAKE_RESULT_NAME.test(`${value}.json`)) {
    fail('INVALID_INPUT', `${label} must be a wait id of the form ${WAKE_RESULT_NAME.source}`);
  }
  return value;
}

async function prepare(operation, input, deps) {
  requireObject(input, 'input');
  requireClosedKeys(input, OPERATION_KEYS[operation], 'input');
  const context = makeContext(deps);
  await requireRootSyntax(input.cwd);
  await resolveRoot(context, input.cwd);
  const stateDir = path.join(context.cwd, RUNTIME_STATE_DIR);
  return { context, stateDir, directory: path.join(stateDir, PR_WAKE_DIRECTORY) };
}

function nowMs(deps) {
  return (deps.now ?? Date.now)();
}

// Which of `waitIds` a wisdom file names, or null when any wisdom file cannot be read safely. It
// reads only regular files directly below `.effective-flow/` with the wisdom-file name, follows no
// link and keeps nothing it read beyond the booleans.
async function wisdomReferences(context, stateDir, waitIds) {
  const referenced = new Map(waitIds.map((waitId) => [waitId, false]));
  let entries;
  try {
    entries = await context.fs.readdir(stateDir, { withFileTypes: true });
  } catch (error) {
    return error?.code === 'ENOENT' ? referenced : null;
  }
  for (const entry of entries) {
    const name = entry.name;
    if (!name.startsWith(WISDOM_PREFIX) || !name.endsWith(WISDOM_SUFFIX)) continue;
    const read = await readBoundedFile(context.fs, path.join(stateDir, name), MAX_WISDOM_BYTES);
    // A wisdom file deleted since the directory read names nothing any more.
    if (read.state === 'missing') continue;
    if (read.state !== 'ok') return null;
    const text = read.content.toString('utf8');
    for (const waitId of waitIds) {
      if (text.includes(waitId)) referenced.set(waitId, true);
    }
  }
  return referenced;
}

// `null` for a missing file, `false` for a non-regular entry, else its identity and age basis.
async function fileIdentity(context, target) {
  let info;
  try {
    info = await context.fs.lstat(target, { bigint: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    fail('UNSAFE_TARGET', `cannot inspect ${target}: ${error?.code ?? error?.message}`);
  }
  if (!info.isFile()) return false;
  return { dev: info.dev, ino: info.ino, mtimeNs: info.mtimeNs, size: info.size };
}

function sameIdentity(left, right) {
  return ['dev', 'ino', 'mtimeNs', 'size'].every((key) => left[key] === right[key]);
}

export async function prWakeList(input, deps = {}) {
  const { context, stateDir, directory } = await prepare('pr-wake list', input, deps);
  const result = {
    directory: `${RUNTIME_STATE_DIR}/${PR_WAKE_DIRECTORY}`,
    files: [],
    unexpected: [],
    truncated: false,
  };
  if (!(await assertDirectoryChain(context.cwd, directory, { allowMissing: true }))) {
    return result;
  }
  let names;
  try {
    names = (await context.fs.readdir(directory)).sort();
  } catch (error) {
    if (error?.code === 'ENOENT') return result;
    fail('UNSAFE_TARGET', `cannot list ${directory}: ${error?.code ?? error?.message}`);
  }
  const candidates = [];
  for (const name of names) {
    if (TEMPORARY_PATTERN.test(name)) continue;
    if (candidates.length + result.unexpected.length >= MAX_REPORTED_ENTRIES) {
      result.truncated = true;
      break;
    }
    const match = WAKE_RESULT_NAME.exec(name);
    if (!match) {
      // An untrusted name is never echoed, only its digest.
      result.unexpected.push({ fileNameSha256: createHash('sha256').update(name).digest('hex') });
      continue;
    }
    candidates.push(match[1]);
  }
  const references = await wisdomReferences(context, stateDir, candidates);
  const now = nowMs(deps);
  for (const waitId of candidates) {
    const identity = await fileIdentity(context, path.join(directory, `${waitId}.json`));
    if (identity === null) continue;
    const referenced = references === null ? 'unknown' : references.get(waitId);
    result.files.push(
      identity === false
        ? { waitId, state: 'not-regular', referenced, removable: false }
        : {
            waitId,
            state: 'file',
            bytes: Number(identity.size),
            ageSeconds: Math.max(
              0,
              Math.floor((now - Number(identity.mtimeNs / 1_000_000n)) / 1000),
            ),
            referenced,
            removable: referenced === false,
          },
    );
  }
  return result;
}

export async function prWakePrune(input, deps = {}) {
  const { context, stateDir, directory } = await prepare('pr-wake prune', input, deps);
  const ids = input.waitIds;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_PRUNE_WAIT_IDS) {
    fail('INVALID_INPUT', `waitIds must hold 1 to ${MAX_PRUNE_WAIT_IDS} wait ids`);
  }
  ids.forEach((id, index) => requireWaitId(id, `waitIds[${index}]`));
  if (new Set(ids).size !== ids.length) fail('INVALID_INPUT', 'waitIds must be unique');
  if (!(await assertDirectoryChain(context.cwd, directory, { allowMissing: true }))) {
    return { items: ids.map((waitId) => ({ waitId, result: 'missing' })) };
  }
  const target = (waitId) => path.join(directory, `${waitId}.json`);
  await guardTargets(context, ids.map(target));
  const items = [];
  for (const waitId of ids) {
    items.push({ waitId, result: await pruneOne(context, stateDir, directory, waitId, target) });
  }
  return { items };
}

// Removes one file only while no wisdom file names its wait id; the file's content is never
// consulted, so a malformed or foreign record is removable once orphaned too.
async function pruneOne(context, stateDir, directory, waitId, target) {
  const file = target(waitId);
  const before = await fileIdentity(context, file);
  if (before === null) return 'missing';
  if (before === false) return 'not-regular';
  const references = await wisdomReferences(context, stateDir, [waitId]);
  if (references === null) return 'wisdom-unreadable';
  if (references.get(waitId)) return 'referenced';
  await assertDirectoryChain(context.cwd, directory);
  const after = await fileIdentity(context, file);
  if (after === null) return 'missing';
  if (!after || !sameIdentity(before, after)) return 'changed';
  try {
    await context.fs.unlink(file);
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      fail('WRITE_FAILED', `cannot remove ${file}: ${error?.code ?? error?.message}`);
    }
  }
  return 'removed';
}
