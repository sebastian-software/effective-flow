import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import path from 'node:path';
import process from 'node:process';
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
import { PRESENCE_SESSION_ID_PATTERN, wisdomState } from './effective-flow-state-presence-core.mjs';
import {
  MAX_EVENTS,
  MAX_RECORD_BYTES,
  SCHEMA_VERSION,
  eventProblem,
  worstCaseRunRecordBytes,
} from './merge-gate-report-schema.mjs';
import { renderMergeGateReport } from './merge-gate-report-render.mjs';
import { isObject, readBoundedFile, sameFileRead } from './runtime-file-primitives.mjs';
import {
  RUNTIME_STATE_DIR,
  RuntimeStateError,
  assertDirectoryChain,
  atomicWrite,
  createNoClobber,
  ensureGuardedDirectory,
  guardTarget,
} from './runtime-state-guard.mjs';

const DIRECTORY = 'merge-gate-run-records';
const RECORD_KEYS = ['schemaVersion', 'sessionId', 'token', 'events'];
const DIGEST = /^[a-f0-9]{64}$/;
const GUARD_OWNER = /^[a-f0-9]{32}\.json$/;
const GUARD_OWNER_BYTES = 1024;
const RETURN_KINDS = [
  'DONE',
  'ABORT',
  'BLOCKED-USER',
  'SUSPENDED host-pr-watch',
  'SUSPENDED deferred-gate',
];
const PREFIXES = ['effective-flow', '/effective-flow', '$effective-flow'];

function requireSessionId(value) {
  if (typeof value !== 'string' || !PRESENCE_SESSION_ID_PATTERN.test(value)) {
    fail('INVALID_INPUT', 'invalid sessionId');
  }
  return value;
}

function requireToken(value) {
  if (typeof value !== 'string' || !TOKEN_PATTERN.test(value))
    fail('INVALID_INPUT', 'invalid token');
  return value;
}

export function pathsFor(context, sessionId) {
  const state = path.join(context.cwd, RUNTIME_STATE_DIR);
  const directory = path.join(state, DIRECTORY);
  return {
    state,
    directory,
    file: path.join(directory, `${sessionId}.json`),
    guard: path.join(directory, `${sessionId}.guard`),
    wisdom: path.join(state, `.wisdom-accumulation-${sessionId}.tmp.md`),
  };
}

function checkInput(operation, input) {
  requireObject(input, 'input');
  requireClosedKeys(input, OPERATION_KEYS[operation], 'input');
}

async function prepare(input, deps) {
  const context = makeContext(deps);
  await requireRootSyntax(input.cwd);
  await resolveRoot(context, input.cwd);
  return context;
}

export async function readFile(context, paths) {
  if (!(await assertDirectoryChain(context.cwd, paths.directory, { allowMissing: true }))) {
    return { state: 'missing' };
  }
  return readBoundedFile(context.fs, paths.file, MAX_RECORD_BYTES);
}

function decodeOwned(read, sessionId, token) {
  if (read.state !== 'ok') fail('INVALID_STATE', `run record is ${read.state}`);
  let record;
  try {
    record = JSON.parse(read.content.toString('utf8'));
  } catch {
    fail('INVALID_STATE', 'run record is not JSON');
  }
  if (!isObject(record) || record.sessionId !== sessionId || record.token !== token) {
    fail('INVALID_STATE', 'run record session or token does not match');
  }
  return record;
}

export function owned(read, sessionId, token) {
  const record = decodeOwned(read, sessionId, token);
  if (
    Object.keys(record).length !== RECORD_KEYS.length ||
    !RECORD_KEYS.every((key) => Object.hasOwn(record, key)) ||
    record.schemaVersion !== SCHEMA_VERSION ||
    !Array.isArray(record.events) ||
    record.events.length > MAX_EVENTS ||
    record.events[0]?.type !== 'start' ||
    record.events.some(
      (event, index) => eventProblem(event) || (index > 0 && event.type === 'start'),
    )
  ) {
    fail('INVALID_STATE', 'run record has an invalid envelope, schemaVersion or event');
  }
  return record;
}

async function unchanged(context, paths, before) {
  const after = await readFile(context, paths);
  return after.state === 'ok' && sameFileRead(before, after);
}

async function guardHasDeadOwner(context, ownerFile) {
  const read = await readBoundedFile(context.fs, ownerFile, GUARD_OWNER_BYTES);
  if (read.state !== 'ok') return false;
  let owner;
  try {
    owner = JSON.parse(read.content.toString('utf8'));
  } catch {
    return false;
  }
  if (
    !isObject(owner) ||
    owner.hostname !== hostname() ||
    !Number.isSafeInteger(owner.pid) ||
    owner.pid < 1 ||
    owner.pid > 0x7fff_ffff
  )
    return false;
  try {
    process.kill(owner.pid, 0);
    return false;
  } catch (error) {
    return error?.code === 'ESRCH';
  }
}

async function removeGuard(context, guard, ownerFile) {
  await assertDirectoryChain(context.cwd, guard);
  await context.fs.unlink(ownerFile);
  try {
    await context.fs.rmdir(guard);
  } catch (error) {
    // A competing acquire may already have populated the empty directory.
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error?.code)) throw error;
  }
}

async function reapGuard(context, guard) {
  try {
    if (!(await assertDirectoryChain(context.cwd, guard, { allowMissing: true }))) return true;
    const entries = await context.fs.readdir(guard);
    if (entries.length !== 1 || !GUARD_OWNER.test(entries[0])) return false;
    const ownerFile = path.join(guard, entries[0]);
    if (!(await guardHasDeadOwner(context, ownerFile))) return false;
    await removeGuard(context, guard, ownerFile);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return true;
    throw error;
  }
}

// Publish a pre-populated owner directory by rename. Only the owner, or a contender that can
// unlink that exact unique owner file after proving the local process dead, can empty it.
async function withMutation(context, paths, action) {
  await guardTarget(context, paths.guard);
  await guardTarget(context, paths.file);
  const nonce = randomBytes(16).toString('hex');
  const candidate = path.join(paths.directory, `.guard-${nonce}`);
  const ownerName = `${nonce}.json`;
  const candidateOwner = path.join(candidate, ownerName);
  await guardTarget(context, candidate);
  await context.fs.mkdir(candidate, { mode: 0o700 });
  let activated = false;
  try {
    const owner = await context.fs.open(candidateOwner, 'wx', 0o600);
    try {
      await owner.writeFile(JSON.stringify({ pid: process.pid, hostname: hostname() }));
    } finally {
      await owner.close();
    }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await assertDirectoryChain(context.cwd, paths.directory);
      try {
        await context.fs.rename(candidate, paths.guard);
        activated = true;
        break;
      } catch (error) {
        if (!['ENOTEMPTY', 'EEXIST'].includes(error?.code)) throw error;
        if (attempt === 0 && (await reapGuard(context, paths.guard))) continue;
        fail('WRITE_FAILED', 'run record has a pending mutation');
      }
    }
    return await action();
  } finally {
    if (activated) {
      await removeGuard(context, paths.guard, path.join(paths.guard, ownerName));
    } else {
      await context.fs.unlink(candidateOwner).catch((error) => {
        if (error?.code !== 'ENOENT') throw error;
      });
      await context.fs.rmdir(candidate);
    }
  }
}

function serialize(record) {
  if (record.events.length > MAX_EVENTS) fail('INPUT_TOO_LARGE', 'run record event count exceeded');
  const content = `${JSON.stringify(record)}\n`;
  // The actual aggregate check makes small events cheap; the pessimistic event-size calculation
  // is an upper bound independent of their contents.
  const limit = Math.min(MAX_RECORD_BYTES, worstCaseRunRecordBytes(record.events.length));
  if (Buffer.byteLength(content) > limit) fail('INPUT_TOO_LARGE', 'run record byte bound exceeded');
  return content;
}

export async function appendRunRecord(input, deps) {
  checkInput('merge-gate run-record append', input);
  if (input.schemaVersion !== SCHEMA_VERSION)
    fail('INVALID_INPUT', 'unsupported run record schemaVersion');
  const sessionId = requireSessionId(input.sessionId);
  const problem = eventProblem(input.event);
  if (problem) fail('INVALID_INPUT', problem);
  const creating = input.event.type === 'start';
  const token =
    creating && input.token === undefined
      ? randomBytes(16).toString('hex')
      : requireToken(input.token);
  if (creating && input.token !== undefined) fail('INVALID_INPUT', 'start takes no token');
  const context = await prepare(input, deps);
  const paths = pathsFor(context, sessionId);
  if (creating) {
    if ((await wisdomState(context, paths.wisdom)) !== 'present') {
      fail('INVALID_STATE', 'creating the run record needs its run wisdom file');
    }
    await ensureGuardedDirectory(context, paths.state);
    await ensureGuardedDirectory(context, paths.directory);
  }
  return withMutation(context, paths, async () => {
    if (creating) {
      if ((await wisdomState(context, paths.wisdom)) !== 'present') {
        fail('INVALID_STATE', 'creating the run record needs its run wisdom file');
      }
      const content = serialize({
        schemaVersion: SCHEMA_VERSION,
        sessionId,
        token,
        events: [input.event],
      });
      const created = await createNoClobber(context, paths.file, content, {
        tempPrefix: '.run-record-',
      });
      if (!created.created) fail('INVALID_STATE', 'run record already exists');
      return { sessionId, token, events: 1 };
    }
    const before = await readFile(context, paths);
    const record = owned(before, sessionId, token);
    if (JSON.stringify(record.events.at(-1)) === JSON.stringify(input.event)) {
      return { sessionId, events: record.events.length };
    }
    record.events.push(input.event);
    const result = await atomicWrite(context, paths.file, serialize(record), {
      beforeRename: async () => !(await unchanged(context, paths, before)),
    });
    if (!result.written) fail('WRITE_FAILED', 'run record changed before append');
    return { sessionId, events: record.events.length };
  });
}

export async function readRunRecord(input, deps) {
  checkInput('merge-gate run-record read', input);
  const sessionId = requireSessionId(input.sessionId);
  const token = requireToken(input.token);
  const context = await prepare(input, deps);
  const { schemaVersion, events } = owned(
    await readFile(context, pathsFor(context, sessionId)),
    sessionId,
    token,
  );
  return { schemaVersion, sessionId, events };
}

async function removeFile(context, paths, before, { orphanOnly = false } = {}) {
  if (!(await unchanged(context, paths, before))) return 'changed';
  await assertDirectoryChain(context.cwd, paths.directory);
  if (orphanOnly && (await wisdomState(context, paths.wisdom)) !== 'absent') {
    return 'wisdom-not-absent';
  }
  await context.fs.unlink(paths.file);
  return 'removed';
}

export async function deleteRunRecord(input, deps) {
  checkInput('merge-gate run-record delete', input);
  const sessionId = requireSessionId(input.sessionId);
  const token = requireToken(input.token);
  const context = await prepare(input, deps);
  const paths = pathsFor(context, sessionId);
  if ((await readFile(context, paths)).state === 'missing') return { sessionId, deleted: false };
  return withMutation(context, paths, async () => {
    const before = await readFile(context, paths);
    if (before.state === 'missing') return { sessionId, deleted: false };
    // Report schema corruption must not strand a file whose ownership can still be established.
    decodeOwned(before, sessionId, token);
    if ((await removeFile(context, paths, before)) !== 'removed')
      fail('WRITE_FAILED', 'run record changed before deletion');
    return { sessionId, deleted: true };
  });
}

async function preview(context) {
  const { directory } = pathsFor(context, '');
  if (!(await assertDirectoryChain(context.cwd, directory, { allowMissing: true })))
    return { items: [], truncated: false };
  const names = (await context.fs.readdir(directory)).sort();
  const items = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const sessionId = name.slice(0, -5);
    if (!PRESENCE_SESSION_ID_PATTERN.test(sessionId)) continue;
    const paths = pathsFor(context, sessionId);
    if ((await wisdomState(context, paths.wisdom)) !== 'absent') continue;
    const read = await readFile(context, paths);
    if (read.state !== 'ok') continue;
    if (items.length === MAX_REPORTED_ENTRIES) return { items, truncated: true };
    items.push({ sessionId, sha256: read.sha256 });
  }
  return { items, truncated: false };
}

async function pruneOne(context, { sessionId, sha256 }) {
  const paths = pathsFor(context, sessionId);
  if ((await readFile(context, paths)).state === 'missing') return 'missing';
  return withMutation(context, paths, async () => {
    const before = await readFile(context, paths);
    if (before.state !== 'ok') return before.state;
    if (before.sha256 !== sha256) return 'changed';
    if ((await wisdomState(context, paths.wisdom)) !== 'absent') return 'wisdom-not-absent';
    return removeFile(context, paths, before, { orphanOnly: true });
  });
}

export async function pruneRunRecords(input, deps) {
  checkInput('merge-gate run-record prune', input);
  const context = await prepare(input, deps);
  if (input.items === undefined) return preview(context);
  if (
    !Array.isArray(input.items) ||
    input.items.length === 0 ||
    input.items.length > MAX_REPORTED_ENTRIES
  ) {
    fail('INVALID_INPUT', 'items must hold 1 to 64 confirmed preview items');
  }
  const seen = new Set();
  for (const item of input.items) {
    requireObject(item, 'item');
    requireClosedKeys(item, ['sessionId', 'sha256'], 'item');
    requireSessionId(item.sessionId);
    if (typeof item.sha256 !== 'string' || !DIGEST.test(item.sha256) || seen.has(item.sessionId)) {
      fail('INVALID_INPUT', 'preview items need a digest and distinct session IDs');
    }
    seen.add(item.sessionId);
  }
  const items = [];
  for (const item of input.items) {
    try {
      items.push({ sessionId: item.sessionId, result: await pruneOne(context, item) });
    } catch (error) {
      if (!(error instanceof RuntimeStateError) && typeof error?.errno !== 'number') throw error;
      items.push({ sessionId: item.sessionId, result: 'kept', code: error.code });
    }
  }
  return { items };
}

export async function renderReport(input, deps) {
  checkInput('merge-gate render-report', input);
  const sessionId = requireSessionId(input.sessionId);
  if (!RETURN_KINDS.includes(input.returnKind) || !PREFIXES.includes(input.invocationPrefix)) {
    fail('INVALID_INPUT', 'invalid returnKind or invocationPrefix');
  }
  const context = await prepare(input, deps);
  if (input.returnKind === 'BLOCKED-USER' || input.returnKind === 'SUSPENDED deferred-gate') {
    return { slots: {} };
  }
  const token = requireToken(input.token);
  const { events } = owned(await readFile(context, pathsFor(context, sessionId)), sessionId, token);
  return { slots: renderMergeGateReport(events, input) };
}
