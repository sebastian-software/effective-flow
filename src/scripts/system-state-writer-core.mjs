import { createHash, randomUUID } from 'node:crypto';
import { lstat, open, unlink } from 'node:fs/promises';
import { hostname } from 'node:os';
import path from 'node:path';
import { canonicalJson } from './canonical-json-core.mjs';
import {
  HIDDEN_FORCED_VALUES,
  parseConfigurationDocument,
  STRUCTURE_INITIALIZATION_KEY,
  STRUCTURE_VERSION_KEY,
} from './config-resolve-core.mjs';
import {
  approvalDigest,
  decideReceipt,
  executeOperation as executeApproval,
  HIDDEN_ACTIVATION_ARTIFACT_ID,
  localApprovalRepositoryId,
} from './plan-approval-core.mjs';
import {
  assertDirectoryChain,
  atomicWrite,
  createNoClobber,
  ensureGuardedDirectory,
  gitBaseEnv,
  guardedUnlink,
  guardTarget,
  guardTargets,
  hashRegularFile,
  MAX_INPUT_BYTES,
  readRuntimeInputFile,
  resolveRuntimeRoot,
  RUNTIME_STATE_DIR,
} from './runtime-state-guard.mjs';

const STRUCTURE = [RUNTIME_STATE_DIR, 'structure'];
export { HIDDEN_ACTIVATION_ARTIFACT_ID };
const SETUP = `${RUNTIME_STATE_DIR}/project-setup.md`;
const HIDDEN_DIRS = new Set([
  HIDDEN_FORCED_VALUES['system.dir'],
  HIDDEN_FORCED_VALUES['plan.dir'],
  HIDDEN_FORCED_VALUES['concept.dir'],
  `${RUNTIME_STATE_DIR}/adr`,
]);
const ABSENT = 'absent';
const SCHEMA = 1;
const MAX_FILES = 1024;
const MAX_PROOF_BYTES = 128 * 1024;
const DIGEST = /^[0-9a-f]{64}$/;

export class HiddenActivationError extends Error {
  constructor(code, message, cause) {
    super(message, { cause });
    this.name = 'HiddenActivationError';
    this.code = code;
  }
}

function fail(code, message, cause) {
  throw new HiddenActivationError(code, message, cause);
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function encoded(value) {
  return `${JSON.stringify(value)}\n`;
}

function hasKeys(value, keys) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function isDigest(value) {
  return typeof value === 'string' && DIGEST.test(value);
}

function isFileDigest(value) {
  return value === ABSENT || isDigest(value);
}

function isHiddenPath(value) {
  if (value === SETUP) return true;
  if (
    typeof value !== 'string' ||
    value.length > 1024 ||
    !value.isWellFormed() ||
    /[\u0000-\u001f\u007f\\:]/u.test(value)
  ) {
    return false;
  }
  const parts = value.split('/');
  return (
    parts.length >= 3 &&
    HIDDEN_DIRS.has(parts.slice(0, 2).join('/')) &&
    parts.slice(2).every((part) => part !== '' && !part.startsWith('.'))
  );
}

function validatePaths(entries) {
  // A file cannot also be a parent directory. Reject aliases on case-insensitive filesystems.
  const files = new Set();
  const directories = new Map();
  for (const { path: file } of entries) {
    const alias = (name) => name.normalize('NFC').toLowerCase();
    const key = alias(file);
    if (files.has(key) || directories.has(key)) return false;
    files.add(key);
    for (
      let parent = path.posix.dirname(file);
      parent !== '.';
      parent = path.posix.dirname(parent)
    ) {
      const parentKey = alias(parent);
      if (
        files.has(parentKey) ||
        (directories.has(parentKey) && directories.get(parentKey) !== parent)
      ) {
        return false;
      }
      directories.set(parentKey, parent);
    }
  }
  return true;
}

function validateSetup(content) {
  const { envelope, envelopeCount, hiddenCandidates, superseded } =
    parseConfigurationDocument(content);
  if (superseded || envelopeCount !== 1) return false;
  const rows = envelope.rows.filter(({ active }) => active);
  const unique = (key) => rows.filter((row) => row.key.toLowerCase() === key);
  const visibility = unique('visibility');
  const version = unique(STRUCTURE_VERSION_KEY.toLowerCase());
  const ordinary = new Set(
    rows
      .filter(({ key, raw }) => key && key.toLowerCase() !== 'visibility' && raw !== null)
      .map(({ index }) => index),
  );
  return (
    visibility.length === 1 &&
    visibility[0].key === 'visibility' &&
    visibility[0].raw === 'hidden' &&
    hiddenCandidates.every((index) => index === visibility[0].index || ordinary.has(index)) &&
    version.length === 1 &&
    version[0].key === STRUCTURE_VERSION_KEY &&
    version[0].raw === '2' &&
    unique(STRUCTURE_INITIALIZATION_KEY.toLowerCase()).length === 0
  );
}

function normalizeFiles(files) {
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_FILES) {
    fail('HIDDEN_CANDIDATE_INVALID', `Expected 1 to ${MAX_FILES} hidden files`);
  }
  const normalized = Array.from(files, (entry) => {
    if (
      !hasKeys(entry, ['path', 'expectedDigest', 'content']) ||
      !isHiddenPath(entry.path) ||
      !isFileDigest(entry.expectedDigest) ||
      (entry.content !== null &&
        (typeof entry.content !== 'string' || !entry.content.isWellFormed()))
    ) {
      fail('HIDDEN_CANDIDATE_INVALID', 'Invalid hidden file path, prior digest or content');
    }
    return { path: entry.path, expectedDigest: entry.expectedDigest, content: entry.content };
  });
  if (!validatePaths(normalized)) {
    fail('HIDDEN_CANDIDATE_INVALID', 'Hidden candidate paths overlap or alias');
  }
  const setup = normalized.find((entry) => entry.path === SETUP);
  if (typeof setup?.content !== 'string' || !validateSetup(setup.content)) {
    fail(
      'HIDDEN_CANDIDATE_INVALID',
      'The hidden setup must declare visibility hidden and structure.version 2',
    );
  }
  normalized.sort((a, b) => (a.path < b.path ? -1 : 1));
  const bytes = Buffer.byteLength(encoded(normalized));
  if (bytes > MAX_INPUT_BYTES)
    fail('HIDDEN_CANDIDATE_INVALID', 'Hidden candidate exceeds the journal limit');
  return normalized;
}

function manifest(files) {
  return files.map(({ path, expectedDigest, content }) => ({
    path,
    expectedDigest,
    digest: content === null ? ABSENT : sha256(content),
  }));
}

function digestManifest(entries) {
  return sha256(canonicalJson({ schema: SCHEMA, files: entries }));
}

// Use the result as payload.candidateDigest for the migration approval. It binds the staged
// bytes, deletions and expected prior digests, independently of input file order.
export function hiddenActivationCandidateDigest(files) {
  return digestManifest(manifest(normalizeFiles(files)));
}

function validProof(record, repository) {
  if (
    !hasKeys(record, [
      'schema',
      'candidateDigest',
      'approvalDigest',
      'view',
      'receiptSnapshot',
      'installed',
    ]) ||
    record.schema !== SCHEMA ||
    !isDigest(record.candidateDigest) ||
    !isDigest(record.approvalDigest) ||
    typeof record.view !== 'string' ||
    record.view.trim() === '' ||
    !Array.isArray(record.installed) ||
    record.installed.length === 0 ||
    record.installed.length > MAX_FILES ||
    !record.installed.every(
      (entry) =>
        hasKeys(entry, ['path', 'digest']) &&
        isHiddenPath(entry.path) &&
        isFileDigest(entry.digest),
    ) ||
    !validatePaths(record.installed) ||
    !isDigest(record.installed.find((entry) => entry.path === SETUP)?.digest)
  ) {
    return false;
  }
  const payload = { version: 2, candidateDigest: record.candidateDigest };
  const digest = approvalDigest({ kind: 'migration', view: record.view, payload });
  return (
    record.approvalDigest === digest &&
    decideReceipt(record.receiptSnapshot, {
      kind: 'migration',
      repository,
      artifactId: HIDDEN_ACTIVATION_ARTIFACT_ID,
      digest,
    }).state === 'approved'
  );
}

async function openRuntime(runtimeRoot, runner) {
  const context = { runner, env: gitBaseEnv() };
  const { cwd, common } = await resolveRuntimeRoot(context, runtimeRoot);
  return {
    context,
    directory: path.join(cwd, ...STRUCTURE),
    repository: localApprovalRepositoryId(common),
  };
}

async function lstatOrMissing(target, options) {
  try {
    return await lstat(target, options);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function readPrivateJson(runtime, name, maxBytes) {
  const target = path.join(runtime.directory, name);
  if (
    !(await assertDirectoryChain(runtime.context.cwd, runtime.directory, { allowMissing: true }))
  ) {
    return undefined;
  }
  if (!(await lstatOrMissing(target))) return undefined;
  return readRuntimeInputFile(
    target,
    STRUCTURE,
    false,
    runtime.context,
    (_kind, message, cause) => new HiddenActivationError('HIDDEN_STATE_UNREADABLE', message, cause),
    { strict: true, maxBytes },
  );
}

async function readProof(runtime) {
  const record = await readPrivateJson(runtime, 'activation.json', MAX_PROOF_BYTES);
  if (record !== undefined && !validProof(record, runtime.repository)) {
    fail('HIDDEN_STATE_UNREADABLE', 'Hidden activation record or receipt snapshot is invalid');
  }
  return record;
}

// Structure gate adapter. Neither the live receipt nor the installed files are evidence reads.
export async function readHiddenActivationProof({ runtimeStateRoot, visibility }, { runner }) {
  if (visibility !== 'hidden') return { status: 'absent' };
  try {
    const record = await readProof(await openRuntime(runtimeStateRoot, runner));
    return record ? { status: 'proved', record } : { status: 'absent' };
  } catch {
    return { status: 'unreadable', detail: 'Hidden activation record could not be verified' };
  }
}

async function syncDirectory(directory) {
  const handle = await open(directory, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function ensureDirectories(context, directory) {
  let current = context.cwd;
  for (const segment of path.relative(current, directory).split(path.sep)) {
    await assertDirectoryChain(context.cwd, current);
    const child = path.join(current, segment);
    await ensureGuardedDirectory(context, child);
    await syncDirectory(current);
    current = child;
  }
}

async function currentDigest(context, file) {
  const target = path.join(context.cwd, file);
  if (!(await assertDirectoryChain(context.cwd, path.dirname(target), { allowMissing: true }))) {
    return ABSENT;
  }
  const stat = await lstatOrMissing(target, { bigint: true });
  if (stat === null) return ABSENT;
  const digest = stat.isFile() ? await hashRegularFile(target, stat) : null;
  const after = await lstatOrMissing(target, { bigint: true });
  if (
    digest === null ||
    after?.dev !== stat.dev ||
    after.ino !== stat.ino ||
    after.mtimeNs !== stat.mtimeNs ||
    after.ctimeNs !== stat.ctimeNs
  ) {
    fail('HIDDEN_TARGET_UNSAFE', `Cannot read a stable regular file at ${file}`);
  }
  return digest;
}

function changed(file) {
  fail('HIDDEN_PRIOR_MISMATCH', `${file} changed since inventory or during hidden migration`);
}

async function checkPrior(context, entries, replay) {
  for (const entry of entries) {
    const current = await currentDigest(context, entry.path);
    if (current !== entry.expectedDigest && !(replay && current === entry.digest)) {
      changed(entry.path);
    }
  }
}

async function installFile(context, file, entry) {
  const target = path.join(context.cwd, file.path);
  const directory = path.dirname(target);
  await guardTarget(context, target);
  const current = await currentDigest(context, file.path);
  if (current !== entry.digest) {
    if (current !== entry.expectedDigest) changed(file.path);
    if (file.content === null) {
      await unlink(target);
    } else if (current === ABSENT) {
      const result = await createNoClobber(context, target, file.content, {
        tempPrefix: '.hidden-install-',
        requireHardLink: true,
      });
      if (!result.created) changed(file.path);
    } else {
      await atomicWrite(context, target, file.content, {
        beforeRename: async () => {
          if ((await currentDigest(context, file.path)) !== entry.expectedDigest)
            changed(file.path);
        },
      });
    }
  }
  await syncDirectory(directory);
}

function installedManifest(entries) {
  return entries.map(({ path, digest }) => ({ path, digest }));
}

function readJournal(journal, repository) {
  if (!hasKeys(journal, ['record', 'files']) || !validProof(journal.record, repository)) {
    fail('HIDDEN_STATE_UNREADABLE', 'Hidden upgrade journal is invalid');
  }
  const files = normalizeFiles(journal.files);
  const entries = manifest(files);
  if (
    digestManifest(entries) !== journal.record.candidateDigest ||
    canonicalJson(installedManifest(entries)) !== canonicalJson(journal.record.installed)
  ) {
    fail('HIDDEN_STATE_UNREADABLE', 'Hidden upgrade journal differs from its approval');
  }
  return { files, entries, record: journal.record };
}

async function verifiedCandidate(runtime, candidate, { runner, verifyApproval }) {
  const files = normalizeFiles(candidate.files);
  const entries = manifest(files);
  const candidateDigest = digestManifest(entries);
  if (candidate.candidateDigest !== candidateDigest || typeof candidate.view !== 'string') {
    fail('HIDDEN_CANDIDATE_INVALID', 'Hidden candidate digest or view is invalid');
  }
  const approval = await verifyApproval(
    'verify',
    {
      kind: 'migration',
      recordPath: HIDDEN_ACTIVATION_ARTIFACT_ID,
      cwd: runtime.context.cwd,
      hiddenMode: true,
      view: candidate.view,
      payload: { version: 2, candidateDigest },
      includeReceiptSnapshot: true,
    },
    { runner },
  );
  if (!approval.ok || approval.data.state !== 'approved' || approval.data.source !== 'receipt') {
    fail(
      'HIDDEN_APPROVAL_REQUIRED',
      'The exact hidden candidate requires an interactive migration receipt',
    );
  }
  const record = {
    schema: SCHEMA,
    candidateDigest,
    approvalDigest: approval.data.digest,
    view: candidate.view,
    receiptSnapshot: approval.data.receiptSnapshot,
    installed: installedManifest(entries),
  };
  if (
    !validProof(record, runtime.repository) ||
    Buffer.byteLength(encoded(record)) > MAX_PROOF_BYTES
  ) {
    fail(
      'HIDDEN_CANDIDATE_INVALID',
      'Hidden activation proof is invalid or exceeds its size limit',
    );
  }
  return { files, entries, record };
}

async function acquireLock(runtime) {
  const { context, directory } = runtime;
  const target = path.join(directory, 'activation.lock');
  const owner = encoded({ pid: process.pid, hostname: hostname(), token: randomUUID() });
  const result = await createNoClobber(context, target, owner, {
    tempPrefix: '.hidden-lock-',
    requireHardLink: true,
  });
  if (!result.created) {
    // PIDs can be reused or live in another namespace. Never reclaim based on age or PID.
    fail(
      'HIDDEN_LOCKED',
      `Hidden upgrade lock held at ${target}. Verify all writers are stopped, remove only that lock, then resume with the journal intact.`,
    );
  }
  return async () => {
    if (
      (await currentDigest(context, [...STRUCTURE, 'activation.lock'].join('/'))) === sha256(owner)
    ) {
      await guardedUnlink(context, target);
    }
  };
}

async function install(runtime, candidate, deps) {
  const { context, directory } = runtime;
  const existing = await readProof(runtime);
  if (existing) return { status: 'already-activated', record: existing };
  const journal = await readPrivateJson(runtime, 'activation-journal.json', MAX_INPUT_BYTES);
  const replay = journal !== undefined;
  if (!replay && !candidate)
    fail('HIDDEN_JOURNAL_ABSENT', 'There is no hidden upgrade journal to resume');
  const { files, entries, record } = replay
    ? readJournal(journal, runtime.repository)
    : await verifiedCandidate(runtime, candidate, deps);
  if (candidate && candidate.candidateDigest !== record.candidateDigest) {
    fail(
      'HIDDEN_JOURNAL_CONFLICT',
      'Resume the previously confirmed hidden upgrade before applying another candidate',
    );
  }

  const journalPath = path.join(directory, 'activation-journal.json');
  await checkPrior(context, entries, replay);
  for (const file of files) {
    if (file.content !== null)
      await ensureDirectories(context, path.dirname(path.join(context.cwd, file.path)));
  }
  const targets = [];
  for (const file of files) {
    const target = path.join(context.cwd, file.path);
    if (await assertDirectoryChain(context.cwd, path.dirname(target), { allowMissing: true })) {
      targets.push(target);
    }
  }
  await guardTargets(context, targets);
  if (!replay) {
    const contents = encoded({ record, files });
    if (Buffer.byteLength(contents) > MAX_INPUT_BYTES) {
      fail('HIDDEN_CANDIDATE_INVALID', 'Hidden upgrade journal exceeds its size limit');
    }
    const result = await createNoClobber(context, journalPath, contents, {
      tempPrefix: '.hidden-journal-',
      requireHardLink: true,
    });
    if (!result.created) fail('HIDDEN_JOURNAL_CONFLICT', 'A hidden upgrade journal already exists');
    await syncDirectory(directory);
  }

  // The intent journal is durable before the first write. Each file on replay must still have
  // either its inventoried or its installed digest. Keep the structure version update last.
  const setupIndex = files.findIndex((entry) => entry.path === SETUP);
  const order = files.map((_, index) => index).filter((index) => index !== setupIndex);
  order.push(setupIndex);
  for (const index of order) {
    const file = files[index];
    if (
      file.content === null &&
      !(await assertDirectoryChain(context.cwd, path.dirname(path.join(context.cwd, file.path)), {
        allowMissing: true,
      }))
    ) {
      continue;
    }
    await installFile(context, file, entries[index]);
  }
  for (const entry of entries) {
    if ((await currentDigest(context, entry.path)) !== entry.digest) changed(entry.path);
  }
  const result = await createNoClobber(
    context,
    path.join(directory, 'activation.json'),
    encoded(record),
    {
      tempPrefix: '.hidden-activation-',
      requireHardLink: true,
    },
  );
  if (!result.created)
    fail('HIDDEN_ACTIVATION_CONFLICT', 'A hidden activation record already exists');
  await syncDirectory(directory);
  await guardedUnlink(context, journalPath);
  return { status: 'activated', record };
}

// A new install takes { files, view, candidateDigest }; omit candidate to replay the journal.
// The runtime root is always the main checkout. A completed install is idempotent.
export async function writeHiddenActivation(
  { runtimeRoot, candidate },
  { runner, verifyApproval = executeApproval },
) {
  const runtime = await openRuntime(runtimeRoot, runner);
  const existing = await readProof(runtime);
  if (existing) return { status: 'already-activated', record: existing };
  await ensureDirectories(runtime.context, runtime.directory);
  const release = await acquireLock(runtime);
  try {
    return await install(runtime, candidate, { runner, verifyApproval });
  } finally {
    await release();
  }
}
