import { createHash } from 'node:crypto';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { canonicalJson } from './canonical-json-core.mjs';
import {
  MAX_INPUT_BYTES,
  RUNTIME_STATE_DIR,
  assertDirectoryChain,
  commonDir,
  createNoClobber,
  ensureGuardedDirectory,
  gitBaseEnv,
  readRuntimeInputFile,
  requireToplevel,
  resolveRuntimeRoot,
} from './runtime-state-guard.mjs';

export class FlowUpgradeRuntimeError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'FlowUpgradeRuntimeError';
    this.code = code;
  }
}

export function migrationAssert(condition, message, code = 'INVALID_INPUT') {
  if (!condition) throw new FlowUpgradeRuntimeError(code, message);
}

export const SHA256 = /^[0-9a-f]{64}$/u;
export const migrationDigest = (value) =>
  createHash('sha256').update(canonicalJson(value)).digest('hex');
export const MIGRATION_PHASES = Object.freeze([
  'inventory',
  'candidate',
  'publication',
  'confirmation',
  'delivery',
  'activation',
  'tracker',
]);

const DIRECTORY = [RUNTIME_STATE_DIR, 'flow-upgrade'];
const MAX_METADATA_ENTRY_BYTES = 128 * 1024;
const CHECKPOINT_ENVELOPE_BYTES = 128;
const namedEntry = /^(?:run|action)-[a-f0-9]{64}(?:-[a-z]+)?\.json$/u;
const runEntryPhase = /^run-[a-f0-9]{64}-([a-z]+)\.json$/u;

function entryByteLimit(phase) {
  // Both phases retain the full stage request, including every proposed file's content.
  return phase === 'candidate' || phase === 'confirmation'
    ? MAX_INPUT_BYTES
    : MAX_METADATA_ENTRY_BYTES;
}

function entryFileByteLimit(name) {
  return entryByteLimit(runEntryPhase.exec(name)?.[1]);
}

export function absolutePath(value) {
  return (
    typeof value === 'string' &&
    path.isAbsolute(value) &&
    path.normalize(value) === value &&
    !/[\p{Cc}]/u.test(value)
  );
}

export function exactFields(value, fields) {
  return (
    value !== null &&
    typeof value === 'object' &&
    Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).length === fields.length &&
    fields.every((field) => Object.hasOwn(value, field))
  );
}

export async function migrationLedgerStore({ cwd, runtimeRoot }, { runner, env } = {}) {
  migrationAssert(
    absolutePath(cwd) && absolutePath(runtimeRoot),
    'Expected absolute checkout and runtime roots',
  );
  migrationAssert(typeof runner === 'function', 'A process runner is required');
  const context = { runner, env: gitBaseEnv(env) };
  const root = await resolveRuntimeRoot(context, runtimeRoot);
  if (cwd !== root.cwd) {
    await requireToplevel(context, cwd, 'checkout');
    migrationAssert(
      (await commonDir(context, cwd)) === root.common,
      'Runtime root belongs to another repository',
    );
  }
  const directory = path.join(root.cwd, ...DIRECTORY);
  async function read(name) {
    const target = path.join(directory, name);
    await assertDirectoryChain(root.cwd, directory, { allowMissing: true });
    const exists = await lstat(target).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (exists === null) return null;
    const data = await readRuntimeInputFile(
      target,
      DIRECTORY,
      false,
      { ...context },
      (_kind, message) => new FlowUpgradeRuntimeError('LEDGER_INVALID', message),
      { namePattern: namedEntry, strict: true, maxBytes: entryFileByteLimit(name) },
    );
    migrationAssert(
      data !== null && typeof data === 'object' && !Array.isArray(data),
      'Invalid migration ledger entry',
      'LEDGER_INVALID',
    );
    return data;
  }
  async function record(name, value) {
    const text = canonicalJson(value) + '\n';
    migrationAssert(
      Buffer.byteLength(text) <= entryFileByteLimit(name),
      'Migration ledger entry exceeds the byte limit',
    );
    const existing = await read(name);
    if (existing === null) {
      await ensureGuardedDirectory(context, path.dirname(directory));
      await ensureGuardedDirectory(context, directory);
      if (
        (
          await createNoClobber(context, path.join(directory, name), text, {
            tempPrefix: '.flow-upgrade-',
          })
        ).created
      )
        return 'recorded';
    }
    migrationAssert(
      canonicalJson(existing ?? (await read(name))) === canonicalJson(value),
      'Migration ledger entry conflicts with the recorded evidence',
      'LEDGER_CONFLICT',
    );
    return 'unchanged';
  }
  async function runIds() {
    if (!(await assertDirectoryChain(root.cwd, directory, { allowMissing: true }))) return [];
    const names = await readdir(directory);
    return names.flatMap((name) => {
      const match = /^run-([a-f0-9]{64})-inventory\.json$/u.exec(name);
      return match ? [match[1]] : [];
    });
  }
  return { read, record, runIds };
}

function assertCheckpoint(checkpoint) {
  migrationAssert(
    exactFields(checkpoint, ['phase', 'evidence']) &&
      MIGRATION_PHASES.includes(checkpoint.phase) &&
      checkpoint.evidence !== null &&
      typeof checkpoint.evidence === 'object' &&
      Object.getPrototypeOf(checkpoint.evidence) === Object.prototype,
    'Expected a migration phase and its evidence object',
  );
  // Validate before the verifier or any state write.
  migrationAssert(
    Buffer.byteLength(canonicalJson(checkpoint)) <=
      entryByteLimit(checkpoint.phase) - CHECKPOINT_ENVELOPE_BYTES,
    'Migration checkpoint exceeds the byte limit',
  );
}

export async function readMigrationCheckpoints(store, runId) {
  const checkpoints = [];
  let gap = false;
  for (const phase of MIGRATION_PHASES) {
    const entry = await store.read(`run-${runId}-${phase}.json`);
    if (entry === null) {
      // Receipt routes and ledgers written before publication tracking omit this phase.
      if (phase !== 'publication') gap = true;
      continue;
    }
    migrationAssert(
      exactFields(entry, ['version', 'runId', 'checkpoint']) &&
        entry.version === 1 &&
        entry.runId === runId &&
        entry.checkpoint?.phase === phase &&
        !gap,
      'Invalid or out-of-order migration ledger entry',
      'LEDGER_INVALID',
    );
    assertCheckpoint(entry.checkpoint);
    checkpoints.push(entry.checkpoint);
  }
  return checkpoints;
}

function nextPhase(last) {
  const index = last ? MIGRATION_PHASES.indexOf(last.phase) + 1 : 0;
  const phase = MIGRATION_PHASES[index] ?? null;
  return phase === 'publication' ? 'confirmation' : phase;
}

// Each run has immutable, ordered checkpoints. Proof is supplied by the owning phase and rerun
// against current external state. A retry or competing writer can publish the same evidence only.
export async function migrationLedger(operation, input, deps = {}) {
  const { cwd, runtimeRoot, runId, checkpoint } = input ?? {};
  migrationAssert(
    ['resume', 'record'].includes(operation) &&
      typeof runId === 'string' &&
      SHA256.test(runId) &&
      typeof deps.verifyCheckpoint === 'function' &&
      exactFields(
        input,
        operation === 'resume'
          ? ['cwd', 'runtimeRoot', 'runId']
          : ['cwd', 'runtimeRoot', 'runId', 'checkpoint'],
      ),
    'Expected a ledger operation, run ID and injected checkpoint verifier',
  );
  if (operation === 'record') assertCheckpoint(checkpoint);
  const store = await migrationLedgerStore({ cwd, runtimeRoot }, deps);
  const checkpoints = await readMigrationCheckpoints(store, runId);
  const last = checkpoints.at(-1) ?? null;
  const next = nextPhase(last);
  const verify = async (item) =>
    (await deps.verifyCheckpoint(structuredClone(item), {
      cwd,
      runtimeRoot,
      runId,
      checkpoints: structuredClone(checkpoints),
    })) === true;
  if (last !== null && !(await verify(last))) return { status: 'stale', last, next: null };
  if (operation === 'resume') return { status: last === null ? 'missing' : 'verified', last, next };
  if (last !== null && canonicalJson(last) === canonicalJson(checkpoint)) {
    return { status: 'unchanged', last, next };
  }
  migrationAssert(
    checkpoint.phase === next ||
      (last?.phase === 'candidate' && checkpoint.phase === 'publication'),
    'Checkpoint must be the next migration phase',
    'LEDGER_CONFLICT',
  );
  if (!(await verify(checkpoint))) return { status: 'stale', last, next: null };
  const status = await store.record(`run-${runId}-${checkpoint.phase}.json`, {
    version: 1,
    runId,
    checkpoint,
  });
  return { status, last: checkpoint, next: nextPhase(checkpoint) };
}
