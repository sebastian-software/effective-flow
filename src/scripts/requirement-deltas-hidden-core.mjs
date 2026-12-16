// Private hidden-mode delivery state. All observations and mutations of the forge or a delivery
// ref belong to the caller's adapter. The core owns their binding, the lock and the spec journal.
import { createHash, randomBytes } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import { hostname } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { canonicalJson } from './canonical-json-core.mjs';
import { REQUIREMENT_ID } from './capability-specs-core.mjs';
import { slugify, uncappedSlug } from './dated-name-allocation.mjs';
import { approvalViewFromText, executeOperation as planApproval } from './plan-approval-core.mjs';
import {
  compareSpecSets,
  DELTA_OPERATIONS,
  deltaPayload,
  deltaPreconditions,
  deltasFromPayload,
  prepareSpecEdits,
  readCanonical,
  readPlanDeltas,
  recoverHiddenSpecClaim,
  specIndex,
  writeHiddenSpecEdit,
} from './requirement-deltas-core.mjs';
import { archivePathFor } from './pr-delivery-git-core.mjs';
import {
  MAX_INPUT_BYTES,
  O_NOFOLLOW,
  RUNTIME_STATE_DIR,
  assertDirectoryChain,
  atomicWrite,
  commonDir,
  createNoClobber,
  ensureGuardedDirectory,
  gitBaseEnv,
  guardTarget,
  readRuntimeInputFile,
  resolveRuntimeRoot,
} from './runtime-state-guard.mjs';
import {
  HIDDEN_SYSTEM_DIR,
  MAX_LAYER_FILE_BYTES,
  checkSystemState,
  makeContext,
  resolveSystemLayout,
} from './system-state-core.mjs';

const STORAGE = [RUNTIME_STATE_DIR, 'requirement-deltas'];
const SYSTEM = HIDDEN_SYSTEM_DIR.split('/');
const OID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}@[0-9a-f]{64}$/;
const REPOSITORY = /^(?:[a-z0-9._:-]+\/[a-z0-9._-]+\/[a-z0-9._-]+|local:[0-9a-f]{32})$/;
const BRANCH =
  /^(?![-/.]|@$|.*(?:\.\.|\/\/|@\{|\.lock(?:\/|$)|\/\.))[^\x00-\x20\x7f~^:?*\[\\]+(?<![./])$/;
const ROUTES = ['pr', 'local-merge', 'keep', 'in-place'];
const STATE_NAME = /^(?:pending-[0-9a-f]{64}|receipt-[0-9a-f]{64}|lock|recovery)\.json$/;
const LOCK_TEMP_PREFIX = '.hidden-delta-lock-';
const LOCK_TEMP_NAME = /^\.hidden-delta-lock-[0-9a-f]{16}\.tmp$/;
const SPEC_PATH = /^(?:index\.md|specs\/[a-z0-9]+(?:-[a-z0-9]+)*\.md)$/;
const STALE_CODES = new Set([
  'delta-base-stale',
  'delta-unknown-id',
  'delta-id-used',
  'delta-id-retired',
  'delta-cross-file-move',
  'delta-rename-unchanged',
]);

export class HiddenRequirementDeltasError extends Error {
  constructor(code, message, details = {}, cause) {
    super(message, { cause });
    this.name = 'HiddenRequirementDeltasError';
    this.code = code;
    this.details = details;
  }
}

function fail(code, message, details, cause) {
  throw new HiddenRequirementDeltasError(code, message, details, cause);
}

const hash = (text) => createHash('sha256').update(text).digest('hex');
const digest = (value) => hash(canonicalJson(value));
const textHash = (text) => (text === null ? null : hash(text));
const nonce = () => randomBytes(16).toString('hex');
const noChangeKey = (delivery, provenance) => `no-change@${digest({ delivery, provenance })}`;
const recordName = (key) => `pending-${hash(key)}.json`;
const receiptName = (key) => `receipt-${hash(key)}.json`;
const approvalRepository = (common) => `local:${hash(common).slice(0, 32)}`;
const parsedOf = (record) => ({
  deltas: deltasFromPayload(record.snapshot.payload),
  languages: new Map(record.snapshot.languages),
});

function requireKey(key) {
  if (typeof key !== 'string' || !KEY.test(key)) fail('invalid-key', 'Invalid pending key');
}

export function validOwnedPaths(paths) {
  return (
    Array.isArray(paths) &&
    paths.length > 0 &&
    new Set(paths).size === paths.length &&
    paths.every(
      (file) =>
        typeof file === 'string' &&
        !file.includes('\0') &&
        file.split('/').every((part) => !['', '.', '..'].includes(part)),
    )
  );
}

function deliveryOf(value) {
  const {
    route,
    repository,
    target,
    branch,
    head = null,
    expectedOld = null,
    inPlace,
  } = value ?? {};
  if (
    !ROUTES.includes(route) ||
    typeof repository !== 'string' ||
    !REPOSITORY.test(repository) ||
    typeof target !== 'string' ||
    !BRANCH.test(target) ||
    typeof branch !== 'string' ||
    !BRANCH.test(branch) ||
    (head !== null && (typeof head !== 'string' || !OID.test(head))) ||
    (head === null && route !== 'in-place') ||
    (expectedOld !== null && (typeof expectedOld !== 'string' || !OID.test(expectedOld))) ||
    (route === 'local-merge' && expectedOld === null) ||
    (route !== 'local-merge' && expectedOld !== null) ||
    (inPlace !== undefined &&
      (route !== 'in-place' ||
        head !== null ||
        !OID.test(inPlace?.parent) ||
        !OID.test(inPlace?.tree) ||
        (inPlace.ownedPaths !== undefined && !validOwnedPaths(inPlace.ownedPaths))))
  )
    fail('invalid-delivery', 'Invalid delivery identity');
  if (route === 'pr' && repository.startsWith('local:'))
    fail('invalid-delivery', 'A PR needs a verified forge repository');
  return {
    route,
    repository,
    target,
    branch,
    head,
    expectedOld,
    ...(inPlace === undefined
      ? {}
      : {
          inPlace: {
            parent: inPlace.parent,
            tree: inPlace.tree,
            ...(inPlace.ownedPaths === undefined
              ? {}
              : { ownedPaths: [...inPlace.ownedPaths].sort() }),
          },
        }),
  };
}

async function openRuntime(input, deps) {
  const context = makeContext(deps);
  const { layout, stop } = await resolveSystemLayout(context, {
    cwd: input.cwd,
    tool: input.tool,
    mode: input.mode,
    oid: null,
  });
  if (stop || layout?.hidden !== true)
    fail('unsafe-layout', 'A resolved hidden system layout is required', { reason: stop?.reason });
  const guard = { runner: context.runner, env: gitBaseEnv(context.env) };
  const root = await resolveRuntimeRoot(guard, layout.layerRoot);
  if ((await commonDir(guard, input.cwd)) !== root.common)
    fail('delivery-mismatch', 'The execution checkout belongs to another repository');
  if (layout.systemAbsolute !== path.join(root.cwd, ...SYSTEM))
    fail('unsafe-layout', 'The hidden system does not belong to this runtime root');
  const specInput = {
    cwd: root.cwd,
    tool: input.tool,
    ...(input.mode ? { mode: input.mode } : {}),
  };
  return {
    input,
    deps,
    context,
    guard,
    root: root.cwd,
    common: root.common,
    layout,
    specInput,
    localRepository: approvalRepository(root.common),
    directory: path.join(root.cwd, ...STORAGE),
  };
}

const storagePath = (runtime, name) => path.join(runtime.directory, name);

async function privateStorageExists(runtime) {
  if (!(await assertDirectoryChain(runtime.root, runtime.directory, { allowMissing: true })))
    return false;
  const info = await fs.lstat(runtime.directory);
  if (
    !info.isDirectory() ||
    (info.mode & 0o077) !== 0 ||
    (process.getuid && info.uid !== process.getuid())
  )
    fail('unsafe-record', 'The pending state directory is not private');
  return true;
}

async function privateStateFile(runtime, name, info) {
  if (
    !info.isFile() ||
    (info.mode & 0o077) !== 0 ||
    (process.getuid && info.uid !== process.getuid())
  )
    return false;
  if (info.nlink === 1) return true;
  // A killed no-clobber create can leave the verified lock and its temporary sibling linked.
  if (info.nlink !== 2 || !['lock.json', 'recovery.json'].includes(name)) return false;
  for (const entry of await fs.readdir(runtime.directory)) {
    if (!LOCK_TEMP_NAME.test(entry)) continue;
    const sibling = storagePath(runtime, entry);
    const link = await fs.lstat(sibling).catch((error) => {
      if (error?.code === 'ENOENT') return null;
      throw error;
    });
    if (link?.isFile() && link.dev === info.dev && link.ino === info.ino) {
      await guardTarget(runtime.guard, sibling);
      return true;
    }
  }
  // The creator may have completed its unlink while we looked for the sibling.
  const current = await fs.lstat(storagePath(runtime, name));
  return current.dev === info.dev && current.ino === info.ino && current.nlink === 1;
}

async function readState(runtime, name, remove = false, removeVersion) {
  const target = storagePath(runtime, name);
  if (!(await privateStorageExists(runtime))) return null;
  await guardTarget(runtime.guard, target);
  const info = await fs.lstat(target).catch((error) => {
    if (error?.code === 'ENOENT') return null;
    throw error;
  });
  if (info === null) return null;
  if (!(await privateStateFile(runtime, name, info)))
    fail('unsafe-record', 'The pending state contains a non-private file');
  const state = await readRuntimeInputFile(
    target,
    STORAGE,
    remove,
    runtime.guard,
    (code, message, cause) =>
      new HiddenRequirementDeltasError('unsafe-record', message, { code }, cause),
    {
      namePattern: STATE_NAME,
      strict: true,
      async verifyBytes(bytes) {
        if (name === 'lock.json' || name === 'recovery.json') {
          const current = await fs.lstat(target);
          if (
            current.dev !== info.dev ||
            current.ino !== info.ino ||
            !(await privateStateFile(runtime, name, current))
          )
            fail('unsafe-record', 'The pending state file changed or is not private');
        }
        let decoded;
        try {
          decoded = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
        } catch (cause) {
          fail('invalid-record', 'Pending state is not valid UTF-8 JSON', {}, cause);
        }
        const { version, value } = decoded ?? {};
        if (
          value?.schema !== 1 ||
          value.localRepository !== runtime.localRepository ||
          version !== digest(value)
        )
          fail('invalid-record', 'Pending state failed its integrity or repository check');
        if (removeVersion !== undefined && version !== removeVersion)
          fail('preview-changed', 'The lock changed');
      },
    },
  );
  return state;
}

function storedBytes(runtime, value) {
  const body = { ...value, schema: 1, localRepository: runtime.localRepository };
  const json = canonicalJson({ value: body, version: digest(body) });
  if (Buffer.byteLength(json) > MAX_INPUT_BYTES)
    fail('record-too-large', 'Pending state exceeds the guarded input bound');
  return json;
}

async function syncDirectory(runtime, directory) {
  await assertDirectoryChain(runtime.root, directory);
  const handle = await fs.open(directory, fsConstants.O_RDONLY | O_NOFOLLOW);
  try {
    if (!(await handle.stat()).isDirectory()) fail('unsafe-layout', 'A runtime directory changed');
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function save(runtime, name, value) {
  await atomicWrite(runtime.guard, storagePath(runtime, name), storedBytes(runtime, value), {
    async beforeRename() {
      await assertDirectoryChain(runtime.root, runtime.directory);
      return false;
    },
  });
  await syncDirectory(runtime, runtime.directory);
}

async function takeLock(runtime, name) {
  const value = { ownerPid: process.pid, ownerDomain: await processDomain(), nonce: nonce() };
  const { created } = await createNoClobber(
    runtime.guard,
    storagePath(runtime, name),
    storedBytes(runtime, value),
    { tempPrefix: LOCK_TEMP_PREFIX, requireHardLink: true },
  );
  if (!created) fail('busy', 'The hidden requirement-delta runtime is locked');
  return value;
}

async function processDomain() {
  const namespace =
    process.platform === 'linux'
      ? await fs.readlink('/proc/self/ns/pid').catch(() => null)
      : 'host';
  return namespace === null ? null : `${hostname()}:${namespace}`;
}

async function releaseLock(runtime, name, lock, expectedVersion) {
  const current = await readState(runtime, name);
  if (!current || current.value.nonce !== lock.nonce || current.value.ownerPid !== lock.ownerPid)
    fail('busy', 'The hidden requirement-delta lock changed');
  if (expectedVersion !== undefined && current.version !== expectedVersion)
    fail('preview-changed', 'The lock changed');
  if (!(await readState(runtime, name, true, current.version)))
    fail('busy', 'The lock disappeared');
}

async function locked(runtime, action) {
  await ensureGuardedDirectory(runtime.guard, path.join(runtime.root, RUNTIME_STATE_DIR));
  await ensureGuardedDirectory(runtime.guard, runtime.directory);
  if (await readState(runtime, 'recovery.json')) fail('busy', 'Lock recovery is in progress');
  const lock = await takeLock(runtime, 'lock.json');
  try {
    if (await readState(runtime, 'recovery.json')) fail('busy', 'Lock recovery is in progress');
    return await action();
  } finally {
    await releaseLock(runtime, 'lock.json', lock);
  }
}

// Explicit crash recovery uses a previewed lock version and an absent PID, never a lease timeout.
export async function recoverHiddenDeltaLock(input, deps) {
  const runtime = await openRuntime(input, deps);
  const recoveryState = await readState(runtime, 'recovery.json');
  const state = recoveryState ?? (await readState(runtime, 'lock.json'));
  if (state === null) {
    if (input.confirmVersion !== undefined) fail('preview-changed', 'The lock disappeared');
    return { status: 'unlocked' };
  }
  const { ownerPid } = state.value;
  if (!Number.isSafeInteger(ownerPid) || ownerPid < 1)
    fail('invalid-record', 'The lock owner is unreadable');
  if (state.value.ownerDomain === null || state.value.ownerDomain !== (await processDomain()))
    fail('lock-owner-unverified', 'The lock owner belongs to another process namespace');
  try {
    process.kill(ownerPid, 0);
    return { status: 'busy', ownerPid };
  } catch (error) {
    if (error?.code !== 'ESRCH') throw error;
  }
  if (input.confirmVersion === undefined)
    return {
      status: 'confirm-unlock',
      version: state.version,
      lock: recoveryState ? 'recovery' : 'delivery',
    };
  if (input.confirmVersion !== state.version) fail('preview-changed', 'The lock changed');
  if (recoveryState) {
    await releaseLock(runtime, 'recovery.json', state.value, state.version);
    return { status: (await readState(runtime, 'lock.json')) ? 'recovery-cleared' : 'unlocked' };
  }
  const recovery = await takeLock(runtime, 'recovery.json');
  try {
    if ((await readState(runtime, 'lock.json'))?.version !== state.version)
      fail('preview-changed', 'The lock changed');
    await releaseLock(runtime, 'lock.json', state.value, state.version);
    return { status: 'unlocked' };
  } finally {
    await releaseLock(runtime, 'recovery.json', recovery);
  }
}

// A handover marker names the bound PR and the head that a later local-merge attempt integrates.
function validHandover(attempts, ordinal) {
  const { delivery, binding, handedOver, replaced } = attempts[ordinal];
  return (
    delivery.route === 'pr' &&
    binding !== null &&
    typeof handedOver === 'object' &&
    handedOver !== null &&
    Object.keys(handedOver).length === 2 &&
    handedOver.number === binding.number &&
    typeof handedOver.head === 'string' &&
    OID.test(handedOver.head) &&
    replaced === true &&
    attempts
      .slice(ordinal + 1)
      .some(
        (later) =>
          later.delivery.route === 'local-merge' && later.delivery.head === handedOver.head,
      )
  );
}

function verifyRecord(state, name) {
  const { value } = state;
  requireKey(value.key);
  if (!Array.isArray(value.attempts)) fail('invalid-record', 'The delivery attempts are missing');
  for (const [ordinal, attempt] of value.attempts.entries()) {
    const delivery = deliveryOf(attempt.delivery);
    if (
      digest(delivery) !== digest(attempt.delivery) ||
      digest({ delivery, ordinal }) !== attempt.id ||
      (attempt.binding !== null && !validBinding(attempt.binding, attempt.delivery)) ||
      (attempt.forgeSquash !== undefined &&
        (attempt.forgeSquash !== true || delivery.route !== 'pr' || attempt.binding === null))
    )
      fail('invalid-record', 'A delivery attempt does not match its stored identity');
    if (attempt.handedOver !== undefined && !validHandover(value.attempts, ordinal))
      fail('invalid-record', 'A handed-over pull request attempt is malformed');
  }
  if (name === receiptName(value.key) && value.status === 'completed' && value.attempts.length > 0)
    return state;
  if (
    name !== recordName(value.key) ||
    !['pending', 'discarded'].includes(value.status) ||
    value.payloadHash !== digest(value.snapshot) ||
    !Array.isArray(value.snapshot?.languages)
  )
    fail('invalid-record', 'The stored payload or record name does not match');
  const parsed = parsedOf(value);
  if (
    typeof value.noDelta !== 'boolean' ||
    (parsed.deltas.length === 0) !== (value.noDelta === true) ||
    digest(deltaPayload(parsed.deltas)) !== digest(value.snapshot.payload)
  )
    fail('invalid-record', 'The pending payload is unreadable');
  if (
    value.provenance &&
    (value.noDelta !== true ||
      value.plan !== null ||
      value.attempts.length === 0 ||
      value.attempts.some(({ delivery }) => noChangeKey(delivery, value.provenance) !== value.key))
  )
    fail('invalid-record', 'The planless receipt does not match the recorded provenance');
  if (value.journal !== null) validateJournal(value.journal, value.attempts);
  return state;
}

async function scan(runtime) {
  if (!(await privateStorageExists(runtime))) return new Map();
  const records = new Map();
  const receipts = new Map();
  for (const name of (await fs.readdir(runtime.directory)).sort()) {
    if (!name.endsWith('.json') || name === 'lock.json' || name === 'recovery.json') continue;
    if (!STATE_NAME.test(name)) fail('invalid-record', 'Unexpected file in pending state');
    const state = await readState(runtime, name);
    if (state === null) fail('record-changed', 'Pending records changed during the read');
    verifyRecord(state, name);
    (name === recordName(state.value.key) ? records : receipts).set(state.value.key, state);
  }
  for (const [key, receipt] of receipts) records.set(key, receipt);
  return records;
}

function requireRecord(records, key) {
  requireKey(key);
  const state = records.get(key);
  if (!state) fail('record-missing', 'No pending record matches this key');
  return state;
}

function withAttempt(record, replacement) {
  return {
    ...record,
    attempts: record.attempts.map((attempt) =>
      attempt.id === replacement.id ? replacement : attempt,
    ),
  };
}

function recordWithBinding(record, attempt, observation) {
  if (attempt.binding !== null) return record;
  const { number, head } = observation;
  return withAttempt(record, { ...attempt, binding: { number, head } });
}

function attemptOf(record, id) {
  const attempt = record.attempts.find((entry) => entry.id === id);
  if (!attempt) fail('delivery-mismatch', 'The delivery attempt is not recorded');
  return attempt;
}

function validBinding(binding, delivery) {
  return (
    typeof binding?.head === 'string' &&
    OID.test(binding.head) &&
    (delivery.route === 'pr'
      ? Number.isSafeInteger(binding.number) && binding.number > 0
      : binding.number === null)
  );
}

// The trusted adapter receives only delivery identity. It re-reads the PR or ref and proves the
// recorded candidate's presence (or its explicit local reconciliation) as containsDelivery.
// For PR binding recovery the adapter may find the number by exact source and target identity.
// The first observation must have the recorded head.
async function observe(
  runtime,
  attempt,
  number = attempt.binding?.number ?? null,
  reconcileCommit,
  mergeConfirmed,
) {
  const { delivery, binding, mergeAttempt } = attempt;
  if (binding !== null && binding.number !== number)
    fail('delivery-mismatch', 'The observed pull request differs from the recorded binding');
  let observed;
  try {
    observed = await runtime.deps.observeDelivery?.(
      structuredClone({ delivery, binding, mergeAttempt, number, reconcileCommit, mergeConfirmed }),
      runtime,
    );
  } catch (cause) {
    if (cause instanceof HiddenRequirementDeltasError) throw cause;
    fail('delivery-unverified', 'The delivery outcome could not be verified', {}, cause);
  }
  if (!observed || observed.state === 'unknown')
    fail('delivery-unverified', 'The delivery outcome could not be verified');
  if (
    observed.repository !== delivery.repository ||
    observed.route !== delivery.route ||
    observed.branch !== delivery.branch
  )
    fail('delivery-mismatch', 'The observed delivery identity differs');
  if (observed.target !== delivery.target)
    fail('unexpected-base', 'The observed target differs from the recorded target');
  if (observed.state === 'not-delivered') {
    if (binding !== null || observed.number !== number)
      fail('delivery-unverified', 'A bound delivery needs a fresh matching observation');
    return observed;
  }
  if (
    !['open', 'closed', 'merged', 'delivered'].includes(observed.state) ||
    !validBinding(observed, delivery) ||
    (number !== null && observed.number !== number) ||
    (delivery.route === 'pr'
      ? observed.state === 'delivered'
      : ['closed', 'merged'].includes(observed.state))
  )
    fail('delivery-mismatch', 'The delivery observation is malformed or foreign');
  if (delivery.route === 'pr' && binding === null && observed.head !== delivery.head)
    fail('delivery-lineage', 'Recovering an unbound pull request requires the exact recorded head');
  if (observed.head !== (binding?.head ?? delivery.head) && observed.containsDelivery !== true)
    fail('delivery-lineage', 'The recorded delivery lineage is unverified');
  if (
    binding !== null &&
    delivery.head !== null &&
    binding.head !== delivery.head &&
    observed.containsDelivery !== true
  )
    fail('delivery-lineage', 'The original delivery lineage is unverified');
  return observed;
}

const delivered = (observation) => ['merged', 'delivered'].includes(observation.state);

// The first failing condition for handing an open PR attempt over to a local merge, as one stable
// token, or null when the new delivery integrates exactly the observed PR head.
function handoverUnmet(attempt, observed, delivery) {
  if (delivery.route !== 'local-merge') return 'route';
  for (const field of ['repository', 'target', 'branch'])
    if (attempt.delivery[field] !== delivery[field]) return field;
  return delivery.head === observed.head ? null : 'head';
}

// A forge-squashed PR attempt may only be handed over after the forge definitively refused the
// latest durable squash claim for this record and attempt. Without the adapter nothing qualifies.
async function squashRefused(runtime, record, attempt) {
  if (typeof runtime.deps.forgeSquashRefused !== 'function') return false;
  return (await runtime.deps.forgeSquashRefused(runtime, record, attempt)) === true;
}

// The recovery for a PR attempt merged on the forge. Replay by number needs a verified squash
// claim, so a forge-squashed attempt whose latest claim was refused needs manual reconciliation.
async function mergedRecovery(runtime, record, attempt) {
  if (attempt.forgeSquash === true && (await squashRefused(runtime, record, attempt)))
    return {
      advice: 'Its forge squash was refused, so replay cannot verify it. Reconcile it manually',
      details: { reason: 'squash-refused' },
    };
  return { advice: 'Replay it by number', details: {} };
}

// The race guard of a local merge that took over a PR: the PR must be closed, or still open at
// exactly the handed-over head. Observation failures propagate unchanged, before any mutation.
async function requireHandedOverPullRequests(runtime, record, attempt) {
  for (const prior of record.attempts) {
    if (!prior.handedOver) continue;
    const observed = await observe(runtime, prior);
    if (observed.state === 'closed') continue;
    const details = {
      attemptId: prior.id,
      route: prior.delivery.route,
      state: observed.state,
      number: prior.handedOver.number,
    };
    if (observed.state === 'merged') {
      const recovery = await mergedRecovery(runtime, record, prior);
      fail(
        'delivery-conflict',
        `The handed-over pull request was merged on the forge. ${recovery.advice}`,
        { ...details, ...recovery.details },
      );
    }
    if (
      observed.state !== 'open' ||
      observed.head !== prior.handedOver.head ||
      prior.handedOver.head !== attempt.delivery.head
    )
      fail(
        'delivery-conflict',
        'The handed-over pull request moved after the handover. Record a fresh handover for its current head',
        details,
      );
  }
}

function terminalStatus(record) {
  return { status: record.status, key: record.key, attempts: record.attempts };
}

async function capture(runtime) {
  const { input, deps } = runtime;
  const cwd = input.planCwd ?? input.cwd;
  if ((await commonDir(runtime.guard, cwd)) !== runtime.common)
    fail('approval-mismatch', 'The plan belongs to another repository');
  const { file, artifactDir } = input;
  const approvalInput = {
    cwd,
    artifactDir,
    file,
    kind: 'plan',
    hiddenMode: true,
    runtimeRoot: runtime.root,
  };
  const approval = await planApproval('verify', approvalInput, deps);
  const parsed = await readPlanDeltas(input, deps);
  if (parsed.failures.length > 0)
    fail(parsed.failures[0].code, 'The requirement deltas do not parse', {
      failures: parsed.failures,
    });
  const decision = approval?.data;
  if (parsed.baseBranchError)
    fail('unexpected-base', 'The plan has a malformed or ambiguous target branch');
  const payload = deltaPayload(parsed.deltas);
  const view = approvalViewFromText(parsed.text, {
    kind: 'plan',
    ...(parsed.present ? { payload } : {}),
  });
  const artifactId = path.basename(file, '.md');
  if (
    !approval?.ok ||
    decision?.state !== 'approved' ||
    decision.kind !== 'plan' ||
    decision.repository !== runtime.localRepository ||
    decision.artifactId !== artifactId ||
    view.offer !== 'ready' ||
    view.digest !== decision.digest
  )
    fail('approval-mismatch', 'The exact plan snapshot does not match verified approval');
  const key = `${artifactId}@${view.digest}`;
  requireKey(key);
  return {
    key,
    plan: { artifactDir, file },
    base: parsed.baseBranch,
    snapshot: { payload, languages: [...parsed.languages] },
    noDelta: !parsed.present,
  };
}

function supersededBy(records, key) {
  return (
    [...records.values()].find(
      ({ value }) => value.status === 'completed' && value.supersedes === key,
    )?.value.key ?? null
  );
}

export async function recordHiddenDeltas(input, deps) {
  const runtime = await openRuntime(input, deps);
  const captured = input.file === undefined ? null : await capture(runtime);
  return locked(runtime, async () => {
    const records = await scan(runtime);
    const knownKey = captured?.key ?? input.key;
    if (knownKey !== undefined) {
      requireKey(knownKey);
      const completed = records.get(knownKey)?.value;
      if (completed?.status === 'completed') return terminalStatus(completed);
    }
    const delivery =
      input.delivery === undefined
        ? null
        : deliveryOf(
            runtime.deps.verifyCandidate
              ? await runtime.deps.verifyCandidate(runtime, input.delivery)
              : input.delivery,
          );
    if (
      delivery?.repository.startsWith('local:') &&
      delivery.repository !== runtime.localRepository
    )
      fail('delivery-mismatch', 'The delivery belongs to another local repository');
    const provenance = input.noChange;
    if (
      provenance !== undefined &&
      (captured !== null ||
        input.key !== undefined ||
        delivery?.route !== 'pr' ||
        typeof provenance !== 'object' ||
        Object.keys(provenance ?? {}).length !== 3 ||
        provenance?.head !== delivery.head ||
        provenance?.verification !== 'no-normative-change' ||
        provenance?.documentationSync !== 'no-normative-change')
    )
      fail('no-delta-unverified', 'Both no-normative-change verdicts must cover this exact head');
    const key =
      captured?.key ?? (provenance === undefined ? input.key : noChangeKey(delivery, provenance));
    requireKey(key);
    const prior = records.get(key)?.value;
    if (prior?.status === 'completed') return terminalStatus(prior);
    if (!captured && !prior && provenance === undefined)
      fail('record-missing', 'No approved snapshot matches this key');
    if (prior?.provenance && delivery && key !== noChangeKey(delivery, prior.provenance))
      fail(
        'no-delta-stale',
        'A different planless candidate needs fresh verification and documentation verdicts',
      );
    if (captured && prior && prior.base !== captured.base)
      fail('record-mismatch', 'The recorded plan base changed after capture');
    const base = captured?.base ?? prior?.base ?? null;
    if (
      delivery &&
      ((delivery.route === 'pr' && provenance === undefined && !prior?.provenance) ||
        (delivery.route === 'keep' && base !== null)) &&
      base !== `origin/${delivery.target}`
    )
      fail('unexpected-base', 'The recorded target differs from the plan base');
    const snapshot = captured?.snapshot ??
      prior?.snapshot ?? { payload: deltaPayload([]), languages: [] };
    const noDelta = captured?.noDelta ?? prior?.noDelta ?? true;
    const supersedes = input.supersedes ?? prior?.supersedes ?? null;
    if (supersedes !== null) requireKey(supersedes);
    const payloadHash = digest(snapshot);
    if (prior && (prior.payloadHash !== payloadHash || prior.supersedes !== supersedes))
      fail('record-mismatch', 'The recorded snapshot or repair link differs');
    const record = prior ?? {
      key,
      status: 'pending',
      plan: captured?.plan ?? null,
      base,
      snapshot,
      payloadHash,
      noDelta,
      provenance: provenance ?? null,
      attempts: [],
      supersedes,
      journal: null,
    };
    if (delivery === null) {
      if (!captured) fail('invalid-delivery', 'Capture requires an approved plan');
      if (!prior) await save(runtime, recordName(key), record);
      return { status: 'captured', key, noDelta };
    }
    const active = prior?.attempts.at(-1);
    if (
      active &&
      digest(active.delivery) === digest(delivery) &&
      (input.retryClosed !== true || active.binding === null)
    )
      return { status: 'recorded', key, attemptId: active.id, noDelta };
    if (active?.delivery.inPlace && delivery.inPlace) {
      if (
        active.delivery.repository === delivery.repository &&
        active.delivery.target === delivery.target &&
        active.delivery.inPlace.parent === delivery.inPlace.parent &&
        active.delivery.inPlace.tree === delivery.inPlace.tree
      )
        return { status: 'recorded', key, attemptId: active.id, noDelta };
      fail('delivery-lineage', 'The in-place candidate differs from the recorded implementation');
    }
    if (prior?.journal || supersededBy(records, key))
      fail('delivery-unresolved', 'The pending record has an unresolved replay');
    const handovers = new Map();
    for (const attempt of prior?.attempts ?? []) {
      // A handed-over PR keeps constraining every later recording while it is open.
      if (attempt.replaced && !attempt.handedOver) continue;
      const observed = await observe(runtime, attempt);
      const handingOffKeptBranch =
        attempt.delivery.route === 'keep' &&
        observed.state === 'open' &&
        ['pr', 'local-merge'].includes(delivery.route) &&
        attempt.delivery.repository === delivery.repository &&
        (delivery.route === 'local-merge' || attempt.delivery.target === delivery.target) &&
        ((attempt.delivery.branch === delivery.branch && attempt.delivery.head === delivery.head) ||
          (await runtime.deps.containsCandidate?.(runtime, attempt.delivery.head, delivery.head)));
      const { route } = attempt.delivery;
      if (attempt.mergeAttempt)
        fail('delivery-unresolved', 'An earlier merge attempt is unresolved', {
          attemptId: attempt.id,
          route,
        });
      if (handingOffKeptBranch || ['closed', 'not-delivered'].includes(observed.state)) continue;
      if (route === 'pr' && observed.state === 'merged') {
        const recovery = await mergedRecovery(runtime, prior, attempt);
        fail('delivery-unresolved', `The previous pull request is merged. ${recovery.advice}`, {
          attemptId: attempt.id,
          route,
          state: observed.state,
          number: observed.number,
          ...recovery.details,
        });
      }
      if (route === 'pr' && observed.state === 'open') {
        if (attempt.forgeSquash === true && !(await squashRefused(runtime, prior, attempt)))
          fail(
            'delivery-unresolved',
            'A forge squash of the previous pull request may still land. Wait for the forge, then replay the pull request by number or record again',
            { attemptId: attempt.id, route, unmet: 'forge-squash' },
          );
        const unmet = handoverUnmet(attempt, observed, delivery);
        if (unmet === null) {
          handovers.set(attempt.id, observed);
          continue;
        }
        fail(
          'delivery-unresolved',
          attempt.handedOver
            ? 'The handed-over pull request is still open, and its handover cannot be undone. Record a confirmed local merge of exactly its current head, or close the pull request and record again'
            : 'The previous pull request is still open. Hand it over to a confirmed local merge of exactly its current head, or close the pull request and record again',
          {
            attemptId: attempt.id,
            route,
            state: observed.state,
            ...(attempt.binding ? { number: attempt.binding.number } : {}),
            unmet,
          },
        );
      }
      fail('delivery-unresolved', 'The previous delivery is still active', {
        attemptId: attempt.id,
        route,
        state: observed.state,
        ...(attempt.binding ? { number: attempt.binding.number } : {}),
      });
    }
    const id = digest({ delivery, ordinal: prior?.attempts.length ?? 0 });
    const attempts = [
      ...(prior?.attempts ?? []).map((attempt) => {
        const observed = handovers.get(attempt.id);
        if (!observed) return { ...attempt, replaced: true };
        const { number, head } = observed;
        return {
          ...attempt,
          binding: attempt.binding ?? { number, head },
          handedOver: { number, head },
          replaced: true,
        };
      }),
      { id, delivery, binding: null, mergeAttempt: null, replaced: false },
    ];
    const updated = { ...record, status: 'pending', attempts };
    if (supersedes !== null) await checkRepair(runtime, records, updated);
    await save(runtime, recordName(key), updated);
    return { status: 'recorded', key, attemptId: id, noDelta };
  });
}

export async function bindHiddenDeltas(input, deps) {
  const runtime = await openRuntime(input, deps);
  return locked(runtime, async () => {
    const records = await scan(runtime);
    const { value: record } = requireRecord(records, input.key);
    if (record.status === 'completed') return terminalStatus(record);
    const attempt = attemptOf(record, input.attemptId);
    const number = input.number ?? attempt.binding?.number ?? null;
    if (attempt.binding && attempt.binding.number !== number)
      fail('delivery-mismatch', 'A recorded attempt cannot change its binding');
    const observation = await observe(runtime, attempt, number);
    if (!['open', 'closed', 'merged', 'delivered'].includes(observation.state))
      fail('delivery-unverified', 'No delivery is available to bind');
    if (
      attempt.delivery.route !== 'pr' &&
      observation.state !== 'delivered' &&
      attempt.delivery.route !== 'keep'
    )
      fail('delivery-unverified', 'The local delivery has not completed');
    if (
      record.noDelta &&
      attempt.delivery.route === 'pr' &&
      observation.head !== attempt.delivery.head
    )
      fail('no-delta-stale', 'The no-delta receipt covers a different head');
    const active =
      record.status === 'discarded' && observation.state !== 'closed'
        ? { ...record, status: 'pending' }
        : record;
    if (attempt.binding) {
      if (active !== record) await save(runtime, recordName(record.key), active);
      return { status: 'bound', key: record.key, attemptId: attempt.id };
    }
    const binding = { head: observation.head, number: observation.number };
    await save(runtime, recordName(record.key), withAttempt(active, { ...attempt, binding }));
    return { status: 'bound', key: record.key, attemptId: attempt.id };
  });
}

export async function listHiddenDeltas(input, deps) {
  const runtime = await openRuntime(input, deps);
  const records = await scan(runtime);
  const listed = [];
  for (const { value, version } of records.values()) {
    const attempts = [];
    for (const attempt of value.attempts) {
      if (input.repository !== undefined && attempt.delivery.repository !== input.repository)
        continue;
      let state = null;
      let mergedAt = null;
      if (input.observe === true) {
        try {
          const observation = await observe(runtime, attempt);
          state = observation.state;
          if (Number.isSafeInteger(observation.mergedAt)) mergedAt = observation.mergedAt;
        } catch (error) {
          if (!(error instanceof HiddenRequirementDeltasError)) throw error;
          state = error.code;
        }
      }
      attempts.push({
        ...attempt,
        state,
        mergedAt,
        duplicate: value.status === 'completed' && state === 'open',
      });
    }
    if (attempts.length === 0 && (input.repository !== undefined || value.attempts.length > 0))
      continue;
    const superseded = supersededBy(records, value.key);
    listed.push({
      key: value.key,
      version,
      status: superseded && value.status === 'pending' ? 'superseded' : value.status,
      attempts,
      supersededBy: superseded,
      plan: value.plan ?? null,
      noDelta: value.noDelta === true,
      files: value.journal?.targets.map((entry) => entry.relative) ?? [],
    });
  }
  return listed;
}

const normalizePublication = (text) =>
  text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
const PRIVATE_PUBLICATION_LINE =
  /(?:\b(?:requirement deltas|anforderungsdeltas)\s*:|\bdelta-hidden-[\w-]+\b|<!--\s*effective-flow-|\.effective-flow\/)/iu;
// A non-id token blocks prose only from this many words on; ids always block.
const MIN_PHRASE_WORDS = 4;
// Scripts written without spaces cannot be counted in words: such a token fails closed with the
// normalized substring match at any length.
const NO_SPACE_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
// The refusal vocabulary: `details.matches` holds only these values, never a token or excerpt.
export const PUBLICATION_SURFACES = Object.freeze(['branch', 'title', 'body', 'commit', 'comment']);
export const PUBLICATION_MATCH_CLASSES = Object.freeze([
  'machine-line',
  'id',
  'requirement-name',
  'requirement-text',
  'scenario-name',
  'scenario-step',
]);
const INDEXED_SURFACES = new Set(['commit', 'comment']);
const PUBLICATION_REFUSAL = 'Publication text contains private requirement data';

// The single word definition: NFKC, lowercase, split on every run outside letters, marks and
// digits. Words carry no space, so a space-joined, space-padded form turns a contiguous word
// sequence match into a substring test.
const words = (text) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
const padded = (parts) => (parts.length === 0 ? '' : ` ${parts.join(' ')} `);
const slugSegments = (slug) => slug.split('-').filter(Boolean);

// Rebuilds refusal matches from the allowed fields and values only.
export function publicationMatches(details) {
  const entries = Array.isArray(details?.matches) ? details.matches : [];
  const matches = [];
  for (const entry of entries) {
    if (
      !PUBLICATION_SURFACES.includes(entry?.surface) ||
      !PUBLICATION_MATCH_CLASSES.includes(entry.class)
    )
      continue;
    const indexed = INDEXED_SURFACES.has(entry.surface);
    if (indexed && !(Number.isSafeInteger(entry.index) && entry.index >= 0)) continue;
    matches.push(
      indexed
        ? { surface: entry.surface, index: entry.index, class: entry.class }
        : { surface: entry.surface, class: entry.class },
    );
  }
  return matches;
}

function publicationTokens(record) {
  const tokens = [];
  function add(text, kind) {
    if (typeof text !== 'string')
      fail('invalid-record', 'The private publication snapshot is malformed');
    tokens.push({ text, class: kind });
  }
  for (const delta of parsedOf(record).deltas) {
    if (
      typeof delta.id !== 'string' ||
      !REQUIREMENT_ID.test(delta.id) ||
      !DELTA_OPERATIONS.includes(delta.operation) ||
      (delta.operation === 'remove' ? delta.record !== null : delta.record?.id !== delta.id)
    )
      fail('invalid-record', 'The private publication snapshot is malformed');
    add(delta.id, 'id');
    if (delta.record === null) continue;
    const requirement = delta.record;
    add(requirement?.name, 'requirement-name');
    add(requirement.text, 'requirement-text');
    requirement.text.split('\n').forEach((line) => add(line, 'requirement-text'));
    if (!Array.isArray(requirement.scenarios))
      fail('invalid-record', 'The private publication snapshot is malformed');
    for (const scenario of requirement.scenarios) {
      add(scenario?.name, 'scenario-name');
      if (!Array.isArray(scenario.when) || !Array.isArray(scenario.then))
        fail('invalid-record', 'The private publication snapshot is malformed');
      scenario.when.forEach((line) => add(line, 'scenario-step'));
      scenario.then.forEach((line) => add(line, 'scenario-step'));
    }
  }
  return tokens;
}

function publicationSurfaces(branch, texts) {
  const { title, body, commits = [], comments = [] } = texts;
  const surfaces = [
    { surface: 'branch', text: branch },
    { surface: 'title', text: title ?? '' },
    { surface: 'body', text: body ?? '' },
    ...commits.map((text, index) => ({ surface: 'commit', index, text })),
    ...comments.map((text, index) => ({ surface: 'comment', index, text })),
  ];
  return surfaces.map(({ text, ...where }) => ({
    where,
    normalized: normalizePublication(text),
    words: padded(words(text)),
    segments: where.surface === 'branch' ? padded(slugSegments(uncappedSlug(text))) : '',
  }));
}

// Prose blocks ids at any length and other tokens from MIN_PHRASE_WORDS words on, as whole word
// sequences. The branch also blocks requirement names at any length and matches by slug
// segments as well as by words. A no-space-script token keeps the normalized substring match.
function tokenMatches(token, surfaces) {
  const tokenWords = words(token.text);
  const phrase = padded(tokenWords);
  const segments = padded(slugSegments(slugify(token.text)));
  const normalized = normalizePublication(token.text);
  const noSpace = NO_SPACE_SCRIPT.test(normalized);
  const long = tokenWords.length >= MIN_PHRASE_WORDS;
  const matched = [];
  for (const surface of surfaces) {
    const branch = surface.where.surface === 'branch';
    const eligible = long || token.class === 'id' || (branch && token.class === 'requirement-name');
    if (
      (noSpace && normalized && surface.normalized.includes(normalized)) ||
      (eligible && phrase && surface.words.includes(phrase)) ||
      (eligible && branch && segments && surface.segments.includes(segments))
    )
      matched.push({ ...surface.where, class: token.class });
  }
  return matched;
}

export async function checkHiddenPublication(input, deps) {
  const runtime = await openRuntime(input, deps);
  const delivery = deliveryOf(await deps.verifyPublication(runtime, input.delivery));
  const surfaces = publicationSurfaces(delivery.branch, input.texts);
  const matches = new Map();
  const collect = (match) =>
    matches.set(`${match.surface}:${match.index ?? ''}:${match.class}`, match);
  const refuse = () =>
    fail('publication-private', PUBLICATION_REFUSAL, { matches: [...matches.values()] });

  // A machine line refuses before the scan, so no scan-level error can replace it.
  for (const surface of surfaces)
    if (PRIVATE_PUBLICATION_LINE.test(surface.normalized))
      collect({ ...surface.where, class: 'machine-line' });
  if (matches.size > 0) refuse();

  const records = [...(await scan(runtime)).values()];
  // A handed-over PR receives no further publication while it stays open, whatever the lineage
  // and whether the record is pending or a completed receipt. Observation failures fail closed.
  for (const { value: record } of records)
    for (const attempt of record.attempts) {
      if (
        !attempt.handedOver ||
        attempt.delivery.repository !== delivery.repository ||
        attempt.delivery.branch !== delivery.branch
      )
        continue;
      if ((await observe(runtime, attempt)).state !== 'closed')
        fail(
          'delivery-replaced',
          'The delivery of this pull request was handed over to a local merge',
          { attemptId: attempt.id, number: attempt.handedOver.number },
        );
    }
  // Scan-level failures win; record-level failures win only until the first record matches,
  // after which the remaining records only add matches.
  for (const { value: record } of records) {
    if (record.status === 'completed' || record.noDelta) continue;
    let tokens;
    try {
      tokens = publicationTokens(record);
    } catch (error) {
      if (matches.size > 0 && error instanceof HiddenRequirementDeltasError) continue;
      throw error;
    }
    const sourceAttempts = record.attempts.filter(
      ({ delivery: prior }) =>
        ['pr', 'keep'].includes(prior.route) &&
        prior.repository === delivery.repository &&
        prior.branch === delivery.branch,
    );
    if (sourceAttempts.length === 0 && record.attempts.length > 0) continue;
    for (const token of tokens) tokenMatches(token, surfaces).forEach(collect);
    if (matches.size > 0 || sourceAttempts.length === 0) continue;
    const targets = sourceAttempts.filter(
      ({ delivery: prior }) => prior.target === delivery.target,
    );
    if (targets.length === 0)
      fail('unexpected-base', 'The publication target differs from the recorded target');
    if (
      targets.some(
        ({ delivery: prior, binding }) =>
          prior.head === delivery.head && (binding === null || binding.head === delivery.head),
      )
    )
      continue;
    let verified = false;
    for (const { delivery: prior, binding } of targets) {
      if (
        binding !== null &&
        (await deps.containsCandidate(runtime, prior.head, delivery.head)) &&
        (binding.head === prior.head ||
          (await deps.containsCandidate(runtime, binding.head, delivery.head)))
      ) {
        verified = true;
        break;
      }
    }
    if (!verified) fail('delivery-lineage', 'Publication candidate lineage is unverified');
  }
  if (matches.size > 0) refuse();
  const fresh = deliveryOf(await deps.verifyPublication(runtime, input.delivery));
  if (digest(fresh) !== digest(delivery))
    fail('delivery-mismatch', 'The publication candidate or origin changed during the check');
  return { status: 'clear' };
}

async function readSpecSet(runtime) {
  const { data, reason } = await readCanonical(runtime.specInput, runtime.deps);
  if (reason !== null || data.visibility !== 'hidden')
    fail('spec-unreadable', 'The hidden spec set cannot be checked', { reason });
  if (data.diagnostics.some((entry) => entry.unread > 0))
    fail('spec-unreadable', 'The hidden spec set exceeds the complete read bound');
  return data;
}

async function entryFailures(runtime) {
  const result = await checkSystemState(runtime.specInput, runtime.deps);
  if (result.status !== 'ok' || result.visibility !== 'hidden')
    fail('spec-unreadable', 'The hidden capability index cannot be checked');
  return result.failures.filter((entry) => entry.file === 'entry');
}

async function readSpecText(runtime, target) {
  const parent = path.dirname(target);
  if (!(await assertDirectoryChain(runtime.root, parent, { allowMissing: true }))) return null;
  await guardTarget(runtime.guard, target);
  const info = await fs.lstat(target).catch((error) => {
    if (error?.code === 'ENOENT') return null;
    throw error;
  });
  if (info === null) return null;
  if (!info.isFile()) fail('unsafe-layout', 'A journal target is not a regular file');
  return readRuntimeInputFile(
    target,
    path.relative(runtime.root, parent).split(path.sep),
    false,
    runtime.guard,
    (code, message, cause) =>
      new HiddenRequirementDeltasError('spec-unreadable', message, { code }, cause),
    {
      format: 'text',
      strict: true,
      maxBytes: MAX_LAYER_FILE_BYTES,
      namePattern: /^[^/\\\0]+$/,
      verifyBytes: (bytes) => new TextDecoder('utf-8', { fatal: true }).decode(bytes),
    },
  );
}

async function prepare(runtime, record) {
  const before = await readSpecSet(runtime);
  const beforeIndex = specIndex(before);
  const existing = new Set(
    before.files.filter((file) => file.status === 'ok').map((file) => file.path),
  );
  const parsed = parsedOf(record);
  const pre = deltaPreconditions(parsed.deltas, beforeIndex);
  if (pre.failures.length > 0) {
    const first = pre.failures[0];
    fail(first.code, 'The hidden requirement delta needs repair', {
      failures: pre.failures,
      repair: first.repair,
    });
  }
  const { changed, unplaced } = await prepareSpecEdits(
    parsed,
    before,
    beforeIndex,
    pre,
    runtime.context,
    runtime.layout,
    async (_context, _layout, absolute) => {
      const text = await readSpecText(runtime, absolute);
      const relative = path
        .relative(runtime.layout.systemAbsolute, absolute)
        .split(path.sep)
        .join('/');
      if (text === null && existing.has(relative))
        fail('spec-changed', 'A checked capability spec disappeared before rendering', {
          files: [relative],
        });
      return text === null ? { status: 'absent' } : { status: 'ok', text };
    },
    // The recorded plan lets the replay clear a `## State` that names it, as `apply` does; a
    // record without a well-formed plan clears nothing.
    typeof record.plan?.artifactDir === 'string' && typeof record.plan?.file === 'string'
      ? record.plan
      : null,
  );
  const targets = changed.map(({ relative, original, lines }) => {
    const content = `${lines.join('\n')}\n`;
    if (Buffer.byteLength(content) > MAX_LAYER_FILE_BYTES)
      fail('record-too-large', 'A rendered spec exceeds the runtime file bound', { relative });
    return {
      relative,
      before: original,
      after: content,
      beforeDigest: textHash(original),
      afterDigest: textHash(content),
    };
  });
  return {
    before: {
      live: [...beforeIndex.live],
      retired: [...beforeIndex.retired],
      failures: before.failures,
      entry: targets.some((entry) => entry.relative === 'index.md')
        ? await entryFailures(runtime)
        : null,
    },
    targets,
    unplaced,
  };
}

function validateJournal(journal, attempts) {
  const attempt = attempts.find((entry) => entry.id === journal.attemptId);
  const proof = journal.confirmation;
  if (
    !/^[0-9a-f]{32}$/.test(journal.nonce) ||
    !['forward', 'rollback'].includes(journal.direction) ||
    !attempt ||
    !proof ||
    !delivered(proof) ||
    proof.route !== attempt.delivery.route ||
    proof.repository !== attempt.delivery.repository ||
    proof.target !== attempt.delivery.target ||
    proof.branch !== attempt.delivery.branch ||
    !validBinding(proof, attempt.delivery) ||
    (attempt.binding !== null && proof.number !== attempt.binding.number) ||
    !Array.isArray(journal.targets) ||
    !Array.isArray(journal.before?.live) ||
    !Array.isArray(journal.before.retired) ||
    !Array.isArray(journal.before.failures) ||
    !Array.isArray(journal.unplaced)
  )
    fail('invalid-record', 'The replay journal is malformed');
  const seen = new Set();
  for (const entry of journal.targets) {
    if (
      !SPEC_PATH.test(entry.relative) ||
      seen.has(entry.relative) ||
      (entry.before !== null && typeof entry.before !== 'string') ||
      typeof entry.after !== 'string' ||
      entry.beforeDigest !== textHash(entry.before) ||
      entry.afterDigest !== textHash(entry.after) ||
      entry.beforeDigest === entry.afterDigest
    )
      fail('invalid-record', 'A journal target or its content is invalid');
    seen.add(entry.relative);
  }
}

function journalPath(runtime, relative) {
  if (!SPEC_PATH.test(relative)) fail('unsafe-layout', 'Invalid journal target');
  return path.join(runtime.layout.systemAbsolute, relative);
}

function claimPath(absolute, journal, direction) {
  return path.join(
    path.dirname(absolute),
    `.hidden-delta-${journal.nonce}-${direction}-${path.basename(absolute)}.aside`,
  );
}

async function inspectTargets(runtime, journal) {
  const states = [];
  for (const entry of journal.targets) {
    const absolute = journalPath(runtime, entry.relative);
    const text = await readSpecText(runtime, absolute);
    const observed = textHash(text);
    const claims = [];
    for (const direction of ['forward', 'rollback']) {
      const file = claimPath(absolute, journal, direction);
      const claim = await readSpecText(runtime, file);
      if (claim !== null) {
        const expected = direction === 'forward' ? entry.before : entry.after;
        claims.push({ file, expected, digest: textHash(claim), matches: claim === expected });
      }
    }
    const interruptedClaim =
      claims.length === 1 && claims[0].matches && text === null && entry.before !== null;
    states.push({
      entry,
      absolute,
      observed,
      claims,
      interruptedClaim,
      diverged:
        claims.length > 1 ||
        claims.some((claim) => !claim.matches) ||
        (!interruptedClaim && observed !== entry.beforeDigest && observed !== entry.afterDigest),
    });
  }
  return states;
}

async function applyTargets(runtime, journal, states) {
  const readText = (file) => readSpecText(runtime, file);
  const forward = journal.direction === 'forward';
  for (const state of states) {
    if (state.diverged) continue;
    const { entry, absolute, claims, interruptedClaim } = state;
    const from = forward ? entry.before : entry.after;
    const to = forward ? entry.after : entry.before;
    const checkedLayout = await openRuntime(runtime.input, runtime.deps);
    if (checkedLayout.root !== runtime.root || checkedLayout.common !== runtime.common)
      fail('unsafe-layout', 'The hidden layout changed during replay');
    let current = state.observed;
    for (const claim of claims) {
      await recoverHiddenSpecClaim(
        runtime.context,
        runtime.root,
        absolute,
        claim.file,
        claim.expected,
        readText,
        interruptedClaim,
      );
      if (interruptedClaim) current = textHash(claim.expected);
    }
    if (current === textHash(to)) continue;
    await runtime.deps.beforeSpecWrite?.(entry.relative);
    let parent = runtime.root;
    for (const segment of path.relative(runtime.root, path.dirname(absolute)).split(path.sep)) {
      const ancestor = parent;
      parent = path.join(parent, segment);
      if (!(await assertDirectoryChain(runtime.root, parent, { allowMissing: true }))) {
        await ensureGuardedDirectory(runtime.guard, parent);
        await syncDirectory(runtime, ancestor);
      }
    }
    await writeHiddenSpecEdit(runtime.context, runtime.root, absolute, {
      before: from,
      after: to,
      claimPath: claimPath(absolute, journal, journal.direction),
      readText,
    });
    await syncDirectory(runtime, path.dirname(absolute));
    await runtime.deps.afterSpecWrite?.(entry.relative);
  }
}

function newFailures(before, after) {
  const count = (entry) => entry.lineCount ?? entry.fileCount ?? 0;
  const old = new Map(before.map((entry) => [entry.key, count(entry)]));
  return after.filter((entry) => !old.has(entry.key) || count(entry) > old.get(entry.key));
}

function journalIndexes(record, journal, afterIndex) {
  const paths = new Set(journal.targets.map(({ relative }) => relative));
  const ids = idsOf(record);
  for (const [id, entry] of [...journal.before.live, ...afterIndex.live]) {
    if (paths.has(entry.path)) ids.add(id);
  }
  for (const [id, locations] of [...journal.before.retired, ...afterIndex.retired]) {
    if (locations.some((location) => paths.has(location))) ids.add(id);
  }
  // A resumed replay must account for every ID in its files, including one moved elsewhere.
  // Other files can have completed a disjoint replay while this journal was pending.
  const select = (entries) => new Map([...entries].filter(([id]) => ids.has(id)));
  return {
    before: { live: select(journal.before.live), retired: select(journal.before.retired) },
    after: { live: select(afterIndex.live), retired: select(afterIndex.retired) },
  };
}

async function verifyReplay(runtime, record, journal) {
  const forward = journal.direction === 'forward';
  const states = await inspectTargets(runtime, journal);
  const files = states
    .filter(
      ({ entry, observed, diverged, claims }) =>
        diverged ||
        claims.length > 0 ||
        observed !== (forward ? entry.afterDigest : entry.beforeDigest),
    )
    .map(({ entry }) => entry.relative);
  if (files.length > 0)
    fail('diverged', 'The journal targets differ from the expected result', { files });
  const after = await readSpecSet(runtime);
  const { before: beforeIndex, after: afterIndex } = journalIndexes(
    record,
    journal,
    specIndex(after),
  );
  const deltas = forward ? parsedOf(record).deltas : [];
  const comparison = compareSpecSets(beforeIndex, afterIndex, deltas);
  const expectedRetired = beforeIndex.retired;
  for (const delta of deltas) {
    if (delta.operation === 'remove')
      expectedRetired.set(delta.id, [beforeIndex.live.get(delta.id).path]);
  }
  const retired = (index) =>
    Object.fromEntries([...index].map(([id, entries]) => [id, [...entries].sort()]));
  const failures = newFailures(journal.before.failures, after.failures);
  if (journal.before.entry !== null)
    failures.push(...newFailures(journal.before.entry, await entryFailures(runtime)));
  if (
    !comparison.exact ||
    digest(retired(expectedRetired)) !== digest(retired(afterIndex.retired)) ||
    failures.length > 0
  ) {
    fail('diverged', 'The replay differs from the checked canonical spec set', {
      files: [
        ...new Set([
          ...journal.targets.map((entry) => entry.relative),
          ...failures.map((entry) => entry.path),
        ]),
      ],
      failures: [...comparison.failures, ...failures],
    });
  }
  return comparison.changes;
}

function idsOf(record) {
  return new Set(parsedOf(record).deltas.map((delta) => delta.id));
}

async function checkRepair(runtime, records, repair) {
  const key = repair.supersedes;
  const old = records.get(key)?.value;
  if (
    key === repair.key ||
    old?.status !== 'pending' ||
    old.journal !== null ||
    supersededBy(records, key)
  )
    fail('invalid-repair', 'The predecessor is not an unreplayed stale record');
  const matching = old.attempts.filter((attempt) =>
    repair.attempts.some(
      ({ delivery }) =>
        attempt.delivery.repository === delivery.repository &&
        attempt.delivery.target === delivery.target,
    ),
  );
  let confirmed = false;
  for (const attempt of matching) {
    if (delivered(await observe(runtime, attempt))) confirmed = true;
  }
  if (!confirmed) fail('invalid-repair', 'The predecessor delivery is unconfirmed');
  const before = await readSpecSet(runtime);
  const failures = deltaPreconditions(parsedOf(old).deltas, specIndex(before)).failures;
  const repaired = idsOf(repair);
  const skipped = failures.filter(({ id, code }) => repaired.has(id) && STALE_CODES.has(code));
  // Superseding a key consumes all of it. Any uncovered delta needs its own explicit resolution.
  if (
    skipped.length !== failures.length ||
    skipped.length === 0 ||
    [...idsOf(old)].some((id) => !repaired.has(id))
  )
    fail('invalid-repair', 'The repair does not cover the predecessor and every stale ID');
  return new Set([...idsOf(old)]);
}

function earlier(left, right) {
  return left.state === 'merged' &&
    right?.state === 'merged' &&
    left.repository === right.repository &&
    left.target === right.target &&
    Number.isSafeInteger(left.mergedAt) &&
    Number.isSafeInteger(right.mergedAt) &&
    left.mergedAt > 0 &&
    right.mergedAt > 0 &&
    left.mergedAt !== right.mergedAt
    ? left.mergedAt < right.mergedAt
    : null;
}

async function checkOverlaps(runtime, records, record, targets, observation, repaired) {
  const ids = idsOf(record);
  const files = new Set(targets.map((entry) => entry.relative));
  for (const { value: other } of records.values()) {
    if (
      other.status === 'completed' ||
      other.key === record.key ||
      supersededBy(records, other.key)
    )
      continue;
    const journalFiles = other.journal?.targets.filter((entry) => files.has(entry.relative)) ?? [];
    if (journalFiles.length > 0)
      fail('journal-overlap', 'An unfinished replay owns a target file', {
        key: other.key,
        files: journalFiles.map((entry) => entry.relative),
      });
    const overlap = [...idsOf(other)].filter(
      (id) => ids.has(id) && (other.key !== record.supersedes || !repaired.has(id)),
    );
    if (overlap.length === 0) continue;
    for (const attempt of other.attempts) {
      if (attempt.mergeAttempt || other.journal)
        fail('delivery-unresolved', 'An overlapping delivery has an unresolved merge or replay', {
          key: other.key,
          ids: overlap,
        });
      if (attempt.binding === null && attempt.replaced) continue;
      const candidate = await observe(runtime, attempt);
      if (delivered(candidate) && earlier(candidate, observation) !== false)
        fail(
          'delivery-overlap',
          'Replay order is earlier or unproven for an overlapping delivery',
          { key: other.key, ids: overlap },
        );
    }
  }
}

async function finish(runtime, record, status, completion = null) {
  const receipt = {
    key: record.key,
    status,
    attempts: record.attempts,
    supersedes: status === 'completed' ? record.supersedes : null,
    completion,
  };
  await save(runtime, receiptName(record.key), receipt);
  await readState(runtime, recordName(record.key), true);
  await syncDirectory(runtime, runtime.directory);
  return terminalStatus(receipt);
}

function mergeObservation(observed) {
  const {
    state,
    repository,
    route,
    target,
    branch,
    number,
    head,
    mergedAt = null,
    mergeOid,
  } = observed;
  return {
    state,
    repository,
    route,
    target,
    branch,
    number,
    head,
    mergedAt,
    ...(mergeOid === undefined ? {} : { mergeOid }),
  };
}

async function requireSquashReplay(runtime, record, attempt, observation) {
  if (attempt.delivery.route !== 'pr') return;
  if (typeof runtime.deps.requireSquashReplay === 'function')
    return runtime.deps.requireSquashReplay(runtime, record, attempt, observation);
  if (attempt.forgeSquash === true)
    fail('delivery-unverified', 'The qualified squash verdict is unavailable');
}

async function confirmCompletedReplay(runtime, record) {
  const observation = record.completion;
  if (observation?.route !== 'pr') return;
  const attempt = record.attempts.find(({ binding }) => binding?.number === observation.number);
  if (!attempt) return;
  const complete = await requireSquashReplay(runtime, record, attempt, observation);
  await complete?.();
}

async function replay(runtime, record, attempt, observation, prepared) {
  let { journal } = record;
  const complete = await requireSquashReplay(
    runtime,
    record,
    attempt,
    journal?.confirmation ?? observation,
  );
  if (journal === null) {
    if (!delivered(observation)) fail('delivery-unverified', 'The delivery has not completed');
    journal = {
      ...prepared,
      direction: 'forward',
      nonce: nonce(),
      attemptId: attempt.id,
      confirmation: mergeObservation(observation),
    };
    validateJournal(journal, record.attempts);
    record = { ...record, journal };
    await save(runtime, recordName(record.key), record);
  }
  if (journal.attemptId !== attempt.id)
    fail('delivery-mismatch', 'Another attempt owns this replay journal');
  if (journal.direction !== 'forward')
    fail('repair-required', 'A confirmed rollback owns the replay journal');
  const states = await inspectTargets(runtime, journal);
  const diverged = states.filter((state) => state.diverged).map(({ entry }) => entry.relative);
  if (diverged.length > 0)
    fail('diverged', 'Replay targets have intervening edits', { files: diverged });
  await applyTargets(runtime, journal, states);
  let changes = await verifyReplay(runtime, record, journal);
  if (runtime.deps.beforeReplayReceipt) {
    await runtime.deps.beforeReplayReceipt();
    changes = await verifyReplay(runtime, record, journal);
  }
  const terminal = await finish(runtime, record, 'completed', journal.confirmation);
  await complete?.();
  return {
    ...terminal,
    changes,
    unplaced: journal.unplaced,
    touched: journal.targets.map((entry) => entry.relative),
  };
}

function requireNotHandedOver(attempt) {
  if (attempt.handedOver)
    fail(
      'delivery-replaced',
      'The delivery of this pull request was handed over to a local merge',
      { attemptId: attempt.id, number: attempt.handedOver.number },
    );
}

async function runDelivery(runtime, records, record, input, operation) {
  const attempt = attemptOf(record, input.attemptId);
  if (operation !== 'replay') requireNotHandedOver(attempt);
  if (supersededBy(records, record.key))
    fail('superseded', 'A verified repair superseded this record');
  if (record.journal !== null) {
    if (operation === 'precheck')
      fail('replay-pending', 'A replay journal must finish before merging');
    return replay(runtime, record, attempt);
  }
  let observation = await observe(
    runtime,
    attempt,
    input.number ?? attempt.binding?.number ?? null,
  );
  if (
    input.expectedHead !== undefined &&
    (observation.head !== input.expectedHead ||
      observation.target !== input.expectedTarget ||
      observation.state !== 'open')
  )
    fail('delivery-mismatch', 'The pull request changed after the authorization read');
  if (record.status === 'discarded') {
    if (!delivered(observation) && observation.state !== 'open') return terminalStatus(record);
    if (delivered(observation) && !record.noDelta)
      await requireSquashReplay(runtime, record, attempt, observation);
    if (operation !== 'precheck') {
      record = { ...record, status: 'pending' };
      await save(runtime, recordName(record.key), record);
    }
  }
  if (record.noDelta) {
    if (attempt.delivery.route === 'pr' && observation.head !== attempt.delivery.head)
      fail('no-delta-stale', 'The no-delta receipt covers a different head');
    return { status: 'no-delta', key: record.key, attemptId: attempt.id };
  }
  const clearRefusedMerge = async (active) =>
    save(runtime, recordName(record.key), withAttempt(record, { ...active, mergeAttempt: null }));
  if (
    operation !== 'precheck' &&
    attempt.mergeAttempt &&
    observation.noMutation === attempt.mergeAttempt.id &&
    ['open', 'not-delivered'].includes(observation.state)
  ) {
    await clearRefusedMerge(attempt);
    fail('merge-not-applied', 'The recorded merge did not update the target', {
      mutationMayHaveSucceeded: false,
      mergeAttemptId: attempt.mergeAttempt.id,
    });
  }
  const repaired =
    record.supersedes === null ? new Set() : await checkRepair(runtime, records, record);
  const prepared = await prepare(runtime, record);
  await checkOverlaps(runtime, records, record, prepared.targets, observation, repaired);
  if (operation === 'precheck') {
    if (attempt.mergeAttempt) fail('delivery-unresolved', 'An earlier merge attempt is unresolved');
    return {
      status: 'passed',
      key: record.key,
      attemptId: attempt.id,
      observation: mergeObservation(observation),
      files: prepared.targets.map((entry) => entry.relative),
    };
  }
  if (operation === 'merge' && !delivered(observation)) {
    if (attempt.mergeAttempt) fail('delivery-unresolved', 'An earlier merge attempt is unresolved');
    if (attempt.delivery.route === 'local-merge')
      await requireHandedOverPullRequests(runtime, record, attempt);
    const qualification =
      ['pr', 'local-merge'].includes(attempt.delivery.route) &&
      (await runtime.deps.qualifyDelivery?.(
        structuredClone({ delivery: attempt.delivery, observation, runtimeRoot: runtime.root }),
      ));
    if (
      !['pr', 'local-merge'].includes(attempt.delivery.route) ||
      !['open', 'not-delivered'].includes(observation.state) ||
      (attempt.delivery.route === 'pr' && observation.state !== 'open') ||
      !qualification ||
      typeof runtime.deps.mutateDelivery !== 'function'
    )
      fail('unqualified-merge-route', 'This merge route has no qualified atomic guard');
    if (qualification.stopped) return qualification.stopped;
    const mergeAttempt = {
      id: nonce(),
      head: observation.head ?? attempt.delivery.head,
      target: attempt.delivery.target,
      number: observation.number,
      expectedOld: attempt.delivery.expectedOld,
      ...(qualification.targetOid === undefined ? {} : { targetOid: qualification.targetOid }),
      ...(qualification.checkout === undefined
        ? {}
        : { operation: qualification.operation, checkout: qualification.checkout }),
    };
    const next = {
      ...attempt,
      mergeAttempt,
      binding:
        attempt.binding ??
        (attempt.delivery.route === 'pr'
          ? { number: observation.number, head: observation.head }
          : null),
    };
    record = withAttempt(record, next);
    await save(runtime, recordName(record.key), record);
    let result;
    try {
      result = await runtime.deps.mutateDelivery(
        structuredClone({
          delivery: next.delivery,
          mergeAttempt,
          runtimeRoot: runtime.root,
        }),
      );
    } catch {
      // An untyped failure cannot distinguish refusal from an ambiguous successful merge.
    }
    if (result?.mutation === 'none') {
      await clearRefusedMerge(next);
      if (result.stopped) return result.stopped;
      fail(
        result.code ?? 'merge-not-applied',
        'The guarded local merge did not update the target',
        {
          ...result.details,
          mutationMayHaveSucceeded: false,
          mergeAttemptId: mergeAttempt.id,
          ...(result.status === undefined ? {} : { status: result.status }),
        },
      );
    }
    try {
      observation = await observe(
        runtime,
        next,
        mergeAttempt.number,
        undefined,
        result?.mutation === 'confirmed',
      );
    } catch (error) {
      if (!(error instanceof HiddenRequirementDeltasError)) throw error;
      fail(
        error.code,
        error.message,
        {
          ...error.details,
          mutationMayHaveSucceeded: true,
          mergeAttemptId: mergeAttempt.id,
        },
        error,
      );
    }
    if (observation.noMutation === mergeAttempt.id) {
      await clearRefusedMerge(next);
      fail(result?.code ?? 'merge-not-applied', 'The recorded merge did not update the target', {
        ...result?.details,
        mutationMayHaveSucceeded: false,
        mergeAttemptId: mergeAttempt.id,
      });
    }
    if (!delivered(observation))
      fail('delivery-unresolved', 'The merge outcome has not been confirmed', {
        ...result?.details,
        mutationMayHaveSucceeded: true,
        mergeAttemptId: mergeAttempt.id,
      });
    const confirmedEdits = await prepare(runtime, record);
    await checkOverlaps(runtime, records, record, confirmedEdits.targets, observation, repaired);
    return replay(
      runtime,
      recordWithBinding(record, next, observation),
      next,
      observation,
      confirmedEdits,
    );
  }
  if (operation === 'replay' || delivered(observation)) {
    if (!delivered(observation)) fail('delivery-unverified', 'The delivery has not completed');
    return replay(
      runtime,
      recordWithBinding(record, attempt, observation),
      attempt,
      observation,
      prepared,
    );
  }
}

// Precheck is read-only. Merge and replay share one lock across fresh evidence, local checks and
// writes. The caller must implement an atomic expected-head and expected-target mutation.
export async function processHiddenDelivery(operation, input, deps) {
  if (!['precheck', 'merge', 'replay'].includes(operation))
    fail('invalid-operation', 'Unknown pending operation');
  const runtime = await openRuntime(input, deps);
  const run = async () => {
    const records = await scan(runtime);
    const state = requireRecord(records, input.key);
    if (state.value.status === 'completed') {
      if (operation === 'replay') await confirmCompletedReplay(runtime, state.value);
      // Cleanup interrupted after publishing the receipt, before deleting the private payload.
      if (operation !== 'precheck') await readState(runtime, recordName(input.key), true);
      return terminalStatus(state.value);
    }
    if (input.confirmVersion !== undefined && state.version !== input.confirmVersion)
      fail('preview-changed', 'The pending record changed after confirmation');
    return runDelivery(runtime, records, state.value, input, operation);
  };
  return operation === 'precheck' ? run() : locked(runtime, run);
}

async function qualifyHiddenSquash(runtime, records, record, attempt, current, authorize) {
  if (
    record.status !== 'pending' ||
    record.journal !== null ||
    attempt.mergeAttempt ||
    supersededBy(records, record.key) ||
    !record.plan ||
    record.plan.artifactDir !== runtime.input.artifactDir
  )
    fail('delivery-unresolved', 'The pending delta record cannot authorize this request');
  const observation = await observe(runtime, attempt, current.number);
  if (
    observation.state !== 'open' ||
    observation.head !== runtime.input.expectedHead ||
    observation.target !== runtime.input.expectedTarget
  )
    fail('delivery-mismatch', 'The exact pending delivery changed');
  const captured = await capture({
    ...runtime,
    input: { ...runtime.input, cwd: runtime.root, ...record.plan },
  });
  if (
    captured.key !== record.key ||
    digest(captured.snapshot) !== record.payloadHash ||
    captured.base !== `origin/${current.target}` ||
    captured.noDelta
  )
    fail('approval-mismatch', 'The current hidden plan approval differs from the pending delivery');
  const repaired =
    record.supersedes === null ? new Set() : await checkRepair(runtime, records, record);
  const prepared = await prepare(runtime, record);
  await checkOverlaps(runtime, records, record, prepared.targets, observation, repaired);
  return authorize({
    key: record.key,
    attemptId: attempt.id,
    branch: current.branch,
    plan: {
      original: record.plan.file,
      file: archivePathFor(record.plan.file),
      digest: record.key.split('@').at(-1),
      ids: [...idsOf(record)],
    },
    async claimHidden() {
      const bound = recordWithBinding(record, attempt, observation);
      const next = { ...attemptOf(bound, attempt.id), forgeSquash: true };
      await save(runtime, recordName(record.key), withAttempt(bound, next));
    },
  });
}

// Discover by PR number or source before making any decision about its target or head. Use the
// fresh observation and the same store lock for the final positive-receipt authorization.
export async function processHiddenPullRequest(operation, input, deps, qualifySquash) {
  const runtime = await openRuntime(input, deps);
  const run = async () => {
    const current = await deps.readPullRequest(runtime, input.number);
    if (current.sameRepository !== true)
      fail('delivery-mismatch', 'The pull request source repository is foreign or unverified');
    const records = await scan(runtime);
    const matches = [];
    for (const { value: record } of records.values()) {
      for (const attempt of record.attempts) {
        const { delivery, binding } = attempt;
        if (delivery.route !== 'pr' || delivery.repository !== current.repository) continue;
        if (
          binding?.number === current.number ||
          (delivery.branch === current.branch &&
            (binding === null || (!record.noDelta && record.status !== 'completed')))
        )
          matches.push({ record, attempt });
      }
    }
    // The fence holds for pending and completed records alike, before any delta or receipt
    // filtering, so a handed-over PR can never authorize a forge check or merge again.
    if (operation !== 'replay')
      for (const { attempt } of matches)
        if (attempt.handedOver?.number === current.number) requireNotHandedOver(attempt);
    if (
      operation !== 'replay' &&
      (current.head !== input.expectedHead ||
        current.target !== input.expectedTarget ||
        current.state !== 'open')
    )
      fail('delivery-mismatch', 'The pull request no longer matches the checked open delivery');
    for (const [index, { attempt }] of matches.entries()) {
      if (attempt.binding && attempt.binding.number !== current.number) {
        const other = await observe(runtime, attempt);
        if (other.state !== 'closed')
          fail('delivery-conflict', 'Another active pending PR uses the same source branch');
        matches[index] = null;
      }
    }
    const applicableMatches = matches.filter(Boolean);
    const deltas = applicableMatches.filter(
      ({ record }) => !record.noDelta && record.status !== 'completed',
    );
    if (deltas.length > 0) {
      const exact = deltas.filter(({ attempt }) => attempt.binding?.number === current.number);
      const applicable =
        exact.length === 1 && deltas.every(({ record }) => record.key === exact[0].record.key)
          ? exact
          : deltas;
      if (applicable.length !== 1)
        fail('delivery-conflict', 'Multiple pending attempts match this pull request');
      const [{ record, attempt }] = applicable;
      if (qualifySquash)
        return qualifyHiddenSquash(runtime, records, record, attempt, current, qualifySquash);
      return runDelivery(runtime, records, record, { ...input, attemptId: attempt.id }, operation);
    }
    if (qualifySquash)
      fail('receipt-missing', 'A unique approved pending delta record is required');
    const receipts = applicableMatches.filter(
      ({ record, attempt }) =>
        record.noDelta &&
        record.status === 'pending' &&
        attempt.delivery.branch === current.branch &&
        attempt.delivery.head === current.head &&
        attempt.delivery.target === current.target,
    );
    if (operation === 'replay') {
      const completed = applicableMatches.find(({ record }) => record.status === 'completed');
      if (completed) {
        await confirmCompletedReplay(runtime, completed.record);
        return terminalStatus(completed.record);
      }
    }
    if (
      receipts.length !== 1 ||
      applicableMatches.some(
        ({ record, attempt }) =>
          !record.noDelta ||
          (attempt.binding?.number === current.number &&
            (attempt.delivery.branch !== current.branch ||
              attempt.delivery.target !== current.target)),
      )
    )
      fail(
        receipts.length === 0 && applicableMatches.length === 0
          ? 'receipt-missing'
          : 'no-delta-stale',
        'A unique current local no-delta receipt is required',
      );
    const [{ record, attempt }] = receipts;
    if (operation !== 'merge')
      return { status: 'no-delta', key: record.key, attemptId: attempt.id };
    const bound = recordWithBinding(record, attempt, current);
    if (bound !== record) await save(runtime, recordName(record.key), bound);
    return deps.mergeNoDelta(runtime, current);
  };
  return operation === 'precheck' ? run() : locked(runtime, run);
}

// Cleanup only executes what was previewed. Closed status is freshly observed under the lock.
export async function cleanHiddenDeltas(input, deps) {
  const runtime = await openRuntime(input, deps);
  const run = async () => {
    const records = await scan(runtime);
    let { value: record, version } = requireRecord(records, input.key);
    if (record.status === 'completed') {
      if (input.confirmVersion !== undefined && ['replay', 'forward'].includes(input.action))
        await confirmCompletedReplay(runtime, record);
      return terminalStatus(record);
    }
    if (record.status === 'discarded' && input.action === 'discard') return terminalStatus(record);
    const confirmed = input.confirmVersion !== undefined;
    if (input.action === 'replay') {
      if (supersededBy(records, record.key))
        fail('superseded', 'A verified repair superseded this record');
      const attempt = attemptOf(record, input.attemptId);
      if (record.journal !== null)
        fail('repair-required', 'Preview the forward action for a journaled replay');
      const observation = await observe(
        runtime,
        attempt,
        input.number ?? attempt.binding?.number ?? null,
        input.reconcileCommit,
      );
      if (!delivered(observation)) fail('delivery-unverified', 'The delivery has not completed');
      if (record.noDelta) return { status: 'no-delta', key: record.key, attemptId: attempt.id };
      await requireSquashReplay(runtime, record, attempt, observation);
      const confirmation = digest({
        version,
        attemptId: attempt.id,
        observation: mergeObservation(observation),
      });
      if (confirmed && input.confirmVersion !== confirmation)
        fail(
          'preview-changed',
          'The pending record or verified delivery changed after confirmation',
        );
      const repaired =
        record.supersedes === null ? new Set() : await checkRepair(runtime, records, record);
      const prepared = await prepare(runtime, record);
      await checkOverlaps(runtime, records, record, prepared.targets, observation, repaired);
      if (!confirmed)
        return {
          status: 'confirm-replay',
          version: confirmation,
          files: prepared.targets.map((entry) => entry.relative),
          ...(input.reconcileCommit === undefined
            ? {}
            : {
                reconciliation: {
                  target: observation.target,
                  commit: observation.mergeOid,
                  recordedHead: attempt.delivery.head,
                },
              }),
        };
      if (record.status === 'discarded') {
        record = { ...record, status: 'pending' };
        await save(runtime, recordName(record.key), record);
      }
      return replay(
        runtime,
        recordWithBinding(record, attempt, observation),
        attempt,
        observation,
        prepared,
      );
    }
    const { journal } = record;
    if (input.action === 'discard') {
      if (confirmed && input.confirmVersion !== version)
        fail('preview-changed', 'The pending record changed after confirmation');
      if (!supersededBy(records, record.key)) {
        if (record.attempts.length === 0)
          fail('discard-unconfirmed', 'The approved snapshot has no closed pull request binding');
        if (
          journal ||
          record.attempts.some((attempt) => attempt.mergeAttempt || attempt.forgeSquash)
        )
          fail('delivery-unresolved', 'A journal or merge attempt prevents discard');
        for (const attempt of record.attempts) {
          const result = await observe(runtime, attempt);
          if (attempt.delivery.route !== 'pr' || result.state !== 'closed')
            fail('discard-unconfirmed', 'Every pull request must still be closed and unmerged');
        }
      }
      if (!confirmed) return { status: 'confirm-discard', version };
      const suppressed = { ...record, status: 'discarded' };
      await save(runtime, recordName(record.key), suppressed);
      return terminalStatus(suppressed);
    }
    if (!journal || !['rollback', 'forward'].includes(input.action))
      fail('invalid-operation', 'Journal repair requires an explicit direction');
    if (input.action === 'forward')
      await requireSquashReplay(
        runtime,
        record,
        attemptOf(record, journal.attemptId),
        journal.confirmation,
      );
    const states = await inspectTargets(runtime, journal);
    const confirmation = digest({
      version,
      action: input.action,
      targets: states.map(({ entry, observed, claims }) => ({
        path: entry.relative,
        observed,
        claims: claims.map(({ file, digest }) => [path.basename(file), digest]),
      })),
    });
    const files = states.map(({ entry, diverged }) => ({ path: entry.relative, diverged }));
    if (!confirmed) return { status: 'confirm-journal-repair', version: confirmation, files };
    if (input.confirmVersion !== confirmation)
      fail('preview-changed', 'The repair action or its targets changed after confirmation');
    if (input.action === 'forward') {
      if (journal.direction !== 'forward')
        fail('repair-required', 'Complete the confirmed rollback first');
      return replay(runtime, record, attemptOf(record, journal.attemptId));
    }
    const rollback = { ...journal, direction: 'rollback' };
    await save(runtime, recordName(record.key), { ...record, journal: rollback });
    await applyTargets(runtime, rollback, states);
    await verifyReplay(runtime, record, rollback);
    await save(runtime, recordName(record.key), { ...record, journal: null });
    return { status: 'rolled-back', key: record.key };
  };
  return input.confirmVersion === undefined ? run() : locked(runtime, run);
}
