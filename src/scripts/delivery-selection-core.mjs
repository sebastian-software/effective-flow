import { createHash } from 'node:crypto';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  realpath,
  rm,
  rmdir,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';

export const DELIVERY_SELECTION_VERSION = 1;

export const DELIVERY_SELECTION_OPERATIONS = Object.freeze([
  'inventory',
  'bind-manifest',
  'verify-source',
  'transfer',
  'reconcile',
  'upstream-status',
  'fast-forward',
  'committed-range',
  'publication-preflight',
]);

// Operations that only preview their write unless the caller passes `apply: true`.
export const DELIVERY_SELECTION_DRY_RUN_OPERATIONS = Object.freeze(['transfer', 'fast-forward']);

export const DELIVERY_SELECTION_ERROR_CODES = Object.freeze([
  'INVALID_PAYLOAD',
  'INVALID_PATH',
  'IGNORED_PATH',
  'UNSUPPORTED_PATH',
  'SOURCE_DRIFT',
  'UNSAFE_DELIVERY_CHECKOUT',
  'TRANSFER_CONFLICT',
  'RECONCILIATION_FAILED',
  'COMMAND_FAILED',
  'DETACHED_HEAD',
  'BASE_UNRESOLVED',
  'HEAD_IS_BASE',
]);

const EXIT_CODES = Object.freeze({
  INVALID_PAYLOAD: 2,
  INVALID_PATH: 2,
  IGNORED_PATH: 2,
  UNSUPPORTED_PATH: 2,
  SOURCE_DRIFT: 3,
  TRANSFER_CONFLICT: 4,
  RECONCILIATION_FAILED: 5,
  COMMAND_FAILED: 6,
  UNSAFE_DELIVERY_CHECKOUT: 7,
  // The checkout or the base cannot yield a committed range; the envelope code says which.
  DETACHED_HEAD: 8,
  BASE_UNRESOLVED: 8,
  HEAD_IS_BASE: 8,
});

const FILE_MODES = new Set(['100644', '100755', '120000']);
const ZERO_OID = /^0+$/;

export class DeliverySelectionError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'DeliverySelectionError';
    this.code = code;
    this.details = details;
    this.exitCode = EXIT_CODES[code] ?? 1;
  }
}

function fail(code, message, details = {}) {
  throw new DeliverySelectionError(code, message, details);
}

function requireObject(value, label = 'input') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('INVALID_PAYLOAD', `${label} must be a JSON object`, { field: label });
  }
  return value;
}

function requireString(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    fail('INVALID_PAYLOAD', `${label} must be a non-empty string`, { field: label });
  }
  return value;
}

function requireArray(value, label) {
  if (!Array.isArray(value)) {
    fail('INVALID_PAYLOAD', `${label} must be an array`, { field: label });
  }
  return value;
}

function exactKeys(value, expected, label) {
  requireObject(value, label);
  const keys = Object.keys(value);
  if (keys.length !== expected.length || keys.some((key) => !expected.includes(key))) {
    fail('INVALID_PAYLOAD', `${label} must contain exactly ${expected.join(', ')}`, {
      field: label,
      keys,
    });
  }
}

function asBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  return Buffer.from(value ?? '', 'utf8');
}

function asText(value) {
  return asBuffer(value).toString('utf8');
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function manifestDigest(manifest) {
  return sha256(Buffer.from(JSON.stringify(manifest), 'utf8'));
}

function normalizeAbsolute(value, label) {
  const declared = requireString(value, label);
  if (!path.isAbsolute(declared)) {
    fail('INVALID_PAYLOAD', `${label} must be an absolute path`, { field: label });
  }
  return path.resolve(declared);
}

async function canonicalDirectory(value, label) {
  const absolute = normalizeAbsolute(value, label);
  try {
    return await realpath(absolute);
  } catch (error) {
    fail('INVALID_PAYLOAD', `${label} must be an existing directory`, {
      field: label,
      code: error?.code,
    });
  }
}

export function validateLiteralPath(value, label = 'path') {
  const candidate = requireString(value, label);
  if (
    candidate.includes('\0') ||
    candidate.includes('\\') ||
    candidate.startsWith('/') ||
    /^[A-Za-z]:/.test(candidate) ||
    candidate.startsWith(':') ||
    /[*?[]/.test(candidate) ||
    candidate.endsWith('/') ||
    path.posix.normalize(candidate) !== candidate ||
    candidate.split('/').some((part) => part === '' || part === '.' || part === '..')
  ) {
    fail('INVALID_PATH', `${label} must be a lexical repository-relative literal path`, {
      field: label,
      path: candidate,
    });
  }
  return candidate;
}

function literalPathspec(repoPath) {
  return `:(literal)${validateLiteralPath(repoPath)}`;
}

function splitFixedFields(record, count) {
  const fields = [];
  let offset = 0;
  for (let index = 0; index < count; index += 1) {
    const separator = record.indexOf(' ', offset);
    if (separator === -1) return null;
    fields.push(record.slice(offset, separator));
    offset = separator + 1;
  }
  fields.push(record.slice(offset));
  return fields;
}

export function parsePorcelainV2Z(value) {
  const records = asText(value).split('\0');
  if (records.at(-1) === '') records.pop();
  const entries = [];
  const ignored = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (record.startsWith('# ')) continue;
    if (record.startsWith('? ')) {
      entries.push({
        path: validateLiteralPath(record.slice(2), 'status path'),
        kind: 'untracked',
        indexStatus: '?',
        worktreeStatus: '?',
        staged: false,
        unstaged: true,
        untracked: true,
        deleted: false,
        renamed: false,
        partiallyStaged: false,
      });
      continue;
    }
    if (record.startsWith('! ')) {
      const ignoredPath = record.slice(2);
      validateLiteralPath(
        ignoredPath.endsWith('/') ? ignoredPath.slice(0, -1) : ignoredPath,
        'ignored path',
      );
      ignored.push(ignoredPath);
      continue;
    }
    if (record.startsWith('u ')) {
      const fields = splitFixedFields(record, 10);
      fail('UNSUPPORTED_PATH', 'unmerged paths cannot be selected for delivery', {
        path: fields?.at(-1),
      });
    }
    if (record.startsWith('1 ')) {
      const fields = splitFixedFields(record, 8);
      if (!fields || fields.length !== 9) {
        fail('COMMAND_FAILED', 'git returned an invalid ordinary status record');
      }
      const [, xy, sub, headMode, indexMode, worktreeMode, headOid, indexOid, repoPath] = fields;
      const indexStatus = xy[0];
      const worktreeStatus = xy[1];
      entries.push({
        path: validateLiteralPath(repoPath, 'status path'),
        kind: 'ordinary',
        indexStatus,
        worktreeStatus,
        staged: indexStatus !== '.',
        unstaged: worktreeStatus !== '.',
        untracked: false,
        deleted: indexStatus === 'D' || worktreeStatus === 'D',
        renamed: false,
        partiallyStaged: indexStatus !== '.' && worktreeStatus !== '.',
        submodule: sub,
        head: { mode: headMode, oid: ZERO_OID.test(headOid) ? null : headOid },
        index: { mode: indexMode, oid: ZERO_OID.test(indexOid) ? null : indexOid },
        worktreeMode,
      });
      continue;
    }
    if (record.startsWith('2 ')) {
      const fields = splitFixedFields(record, 9);
      const oldPath = records[index + 1];
      if (!fields || fields.length !== 10 || oldPath === undefined) {
        fail('COMMAND_FAILED', 'git returned an invalid rename status record');
      }
      index += 1;
      const [, xy, sub, headMode, indexMode, worktreeMode, headOid, indexOid, score, repoPath] =
        fields;
      const indexStatus = xy[0];
      const worktreeStatus = xy[1];
      entries.push({
        path: validateLiteralPath(repoPath, 'rename destination'),
        renameFrom: validateLiteralPath(oldPath, 'rename source'),
        kind: 'rename',
        indexStatus,
        worktreeStatus,
        staged: indexStatus !== '.',
        unstaged: worktreeStatus !== '.',
        untracked: false,
        deleted: false,
        renamed: true,
        partiallyStaged: indexStatus !== '.' && worktreeStatus !== '.',
        score,
        submodule: sub,
        head: { mode: headMode, oid: ZERO_OID.test(headOid) ? null : headOid },
        index: { mode: indexMode, oid: ZERO_OID.test(indexOid) ? null : indexOid },
        worktreeMode,
      });
      continue;
    }
    fail('COMMAND_FAILED', 'git returned an unknown porcelain-v2 status record', {
      recordType: record[0] ?? null,
    });
  }
  return { entries, ignored };
}

async function run(runner, call, allowedStatus = [0]) {
  if (typeof runner !== 'function') {
    fail('INVALID_PAYLOAD', 'operation requires an injected process runner');
  }
  const result = await runner(call);
  if (result?.error) {
    fail('COMMAND_FAILED', 'command could not be started', {
      executable: call.executable,
      args: call.args,
      code: result.error.code,
    });
  }
  if (!allowedStatus.includes(result?.status)) {
    fail('COMMAND_FAILED', 'command failed', {
      executable: call.executable,
      args: call.args,
      status: result?.status ?? null,
    });
  }
  return result;
}

async function git(runner, cwd, args, options = {}) {
  return await run(
    runner,
    {
      executable: 'git',
      args: ['-C', cwd, ...args],
      ...(options.stdin === undefined ? {} : { stdin: options.stdin }),
      ...(options.env === undefined ? {} : { env: options.env }),
    },
    options.allowedStatus ?? [0],
  );
}

async function gitText(runner, cwd, args, options = {}) {
  return asText(await git(runner, cwd, args, options).then((result) => result.stdout)).trim();
}

async function repositoryContext(root, runner) {
  const requestedRoot = await canonicalDirectory(root, 'root');
  const repositoryRoot = await canonicalDirectory(
    await gitText(runner, requestedRoot, ['rev-parse', '--show-toplevel']),
    'repository root',
  );
  if (repositoryRoot !== requestedRoot) {
    fail('INVALID_PAYLOAD', 'root must be the repository top level', {
      root: requestedRoot,
      repositoryRoot,
    });
  }
  const common = await gitText(runner, repositoryRoot, ['rev-parse', '--git-common-dir']);
  const repositoryIdentity = await realpath(path.resolve(repositoryRoot, common));
  const headOid = await gitText(runner, repositoryRoot, ['rev-parse', 'HEAD']);
  return { root: repositoryRoot, repositoryIdentity, headOid };
}

async function statusInventory(root, runner, includeIgnored = true) {
  const args = [
    'status',
    '--porcelain=v2',
    '-z',
    '--untracked-files=all',
    ...(includeIgnored ? ['--ignored=matching'] : []),
  ];
  const result = await git(runner, root, args);
  return parsePorcelainV2Z(result.stdout);
}

export async function inventoryRepository(input, options = {}) {
  requireObject(input);
  const context = await repositoryContext(input.root, options.runner);
  const inventory = await statusInventory(context.root, options.runner, true);
  return {
    version: DELIVERY_SELECTION_VERSION,
    repository: context,
    entries: inventory.entries,
    ignored: inventory.ignored,
  };
}

async function checkIgnored(root, repoPath, runner) {
  const result = await git(runner, root, ['check-ignore', '--no-index', '-q', '--', repoPath], {
    allowedStatus: [0, 1],
  });
  if (result.status === 0) {
    fail('IGNORED_PATH', 'ignored paths cannot be selected for delivery', { path: repoPath });
  }
}

function parseTreeEntry(value, expectedPath) {
  const records = asText(value).split('\0').filter(Boolean);
  if (records.length === 0) return { path: expectedPath, oid: null, mode: null };
  if (records.length !== 1) {
    fail('COMMAND_FAILED', 'git returned multiple entries for an exact tree path', {
      path: expectedPath,
    });
  }
  const record = records[0];
  const tab = record.indexOf('\t');
  const metadata = tab === -1 ? [] : record.slice(0, tab).split(' ');
  const repoPath = tab === -1 ? '' : record.slice(tab + 1);
  if (
    metadata.length === 3 &&
    (metadata[1] === 'tree' || repoPath !== expectedPath) &&
    (repoPath === expectedPath || expectedPath.startsWith(`${repoPath}/`))
  ) {
    return { path: expectedPath, oid: null, mode: null };
  }
  if (metadata.length !== 3 || metadata[1] !== 'blob' || repoPath !== expectedPath) {
    fail('COMMAND_FAILED', 'git returned an invalid tree entry', { path: expectedPath });
  }
  return { path: expectedPath, mode: metadata[0], oid: metadata[2] };
}

async function treeState(root, treeish, repoPath, runner) {
  const result = await git(runner, root, [
    'ls-tree',
    '-z',
    treeish,
    '--',
    literalPathspec(repoPath),
  ]);
  return parseTreeEntry(result.stdout, repoPath);
}

function parseIndexEntry(value, expectedPath) {
  const records = asText(value).split('\0').filter(Boolean);
  if (records.length === 0) return { path: expectedPath, oid: null, mode: null };
  const parsed = records.map((record) => {
    const tab = record.indexOf('\t');
    return {
      metadata: tab === -1 ? [] : record.slice(0, tab).split(' '),
      repoPath: tab === -1 ? '' : record.slice(tab + 1),
    };
  });
  const exact = parsed.filter(({ repoPath }) => repoPath === expectedPath);
  if (
    exact.length === 0 &&
    parsed.every(
      ({ repoPath }) =>
        repoPath.startsWith(`${expectedPath}/`) || expectedPath.startsWith(`${repoPath}/`),
    )
  ) {
    return { path: expectedPath, oid: null, mode: null };
  }
  if (exact.length !== 1) {
    fail('UNSUPPORTED_PATH', 'unmerged index entries cannot be selected for delivery', {
      path: expectedPath,
    });
  }
  const [{ metadata, repoPath }] = exact;
  if (metadata.length !== 3 || metadata[2] !== '0' || repoPath !== expectedPath) {
    fail('COMMAND_FAILED', 'git returned an invalid index entry', { path: expectedPath });
  }
  return { path: expectedPath, mode: metadata[0], oid: metadata[1] };
}

async function indexState(root, repoPath, runner) {
  const result = await git(runner, root, [
    'ls-files',
    '--stage',
    '-z',
    '--',
    literalPathspec(repoPath),
  ]);
  return parseIndexEntry(result.stdout, repoPath);
}

async function blobBytes(root, oid, runner) {
  if (oid === null) return null;
  return asBuffer((await git(runner, root, ['cat-file', 'blob', oid])).stdout);
}

async function safeLstat(absolutePath) {
  try {
    return await lstat(absolutePath);
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    throw error;
  }
}

async function rejectSymlinkParents(root, repoPath) {
  const parts = repoPath.split('/');
  let current = root;
  for (const part of parts.slice(0, -1)) {
    current = path.join(current, part);
    const stats = await safeLstat(current);
    if (stats?.isSymbolicLink()) {
      fail('UNSUPPORTED_PATH', 'selected paths cannot traverse a symbolic-link directory', {
        path: repoPath,
      });
    }
  }
}

async function workingState(root, repoPath, trackedState, { directoryMeansAbsent = false } = {}) {
  await rejectSymlinkParents(root, repoPath);
  const absolutePath = path.join(root, ...repoPath.split('/'));
  const stats = await safeLstat(absolutePath);
  if (stats === null) return { path: repoPath, mode: null, bytes: null };
  if (stats.isDirectory()) {
    if (directoryMeansAbsent || (trackedState.oid !== null && FILE_MODES.has(trackedState.mode))) {
      return { path: repoPath, mode: null, bytes: null };
    }
    fail('UNSUPPORTED_PATH', 'directories cannot be selected for delivery', { path: repoPath });
  }
  if (stats.isSymbolicLink()) {
    if (trackedState.oid === null || trackedState.mode !== '120000') {
      fail('UNSUPPORTED_PATH', 'untracked symbolic links cannot be selected for delivery', {
        path: repoPath,
      });
    }
    return {
      path: repoPath,
      mode: '120000',
      bytes: Buffer.from(await readlink(absolutePath), 'utf8'),
    };
  }
  if (!stats.isFile()) {
    fail('UNSUPPORTED_PATH', 'only regular files and tracked symbolic links can be selected', {
      path: repoPath,
    });
  }
  return {
    path: repoPath,
    mode: stats.mode & 0o111 ? '100755' : '100644',
    bytes: await readFile(absolutePath),
  };
}

function selectedDescriptor(state) {
  if (state.mode === null) return { kind: 'tombstone', mode: null };
  if (!FILE_MODES.has(state.mode)) {
    fail('UNSUPPORTED_PATH', 'selected path has an unsupported Git mode', {
      path: state.path,
      mode: state.mode,
    });
  }
  return {
    kind: 'blob',
    mode: state.mode,
    digest: sha256(state.bytes),
    ...(state.oid === undefined || state.oid === null ? {} : { oid: state.oid }),
  };
}

function sameDescriptor(left, right) {
  if (left.kind !== right.kind || left.mode !== right.mode) return false;
  if (left.kind === 'tombstone') return true;
  return left.digest === right.digest;
}

// One read of the `origin` state of `repoPath` at `root`, as `{state, stable}`. A working state's
// Git reads (index entry, HEAD) run before its working file is read. A staged state is the index
// entry's blob, and the entry is read again after `cat-file` returns: `stable` is false when it
// changed in between (a restage), since the bytes are then those of a blob the index no longer
// names.
async function readSelectedState(root, repoPath, origin, runner) {
  const index = await indexState(root, repoPath, runner);
  if (origin === 'staged') {
    const bytes = await blobBytes(root, index.oid, runner);
    const after = await indexState(root, repoPath, runner);
    return { state: { ...index, bytes }, stable: statesEqual(index, after) };
  }
  const head = await treeState(root, 'HEAD', repoPath, runner);
  return {
    state: await workingState(root, repoPath, index.oid === null ? head : index),
    stable: true,
  };
}

// `readSelectedState`'s state; a staged entry restaged while its blob was read fails closed with
// SOURCE_DRIFT, so selection and transfer never bind or apply a blob the index no longer names.
async function selectedState(root, repoPath, origin, runner) {
  const { state, stable } = await readSelectedState(root, repoPath, origin, runner);
  if (!stable) {
    fail('SOURCE_DRIFT', 'staged source entry changed while its blob was read', {
      path: repoPath,
    });
  }
  return state;
}

function normalizeSelection(value) {
  const selection = requireArray(value, 'selection');
  if (selection.length === 0) {
    fail('INVALID_PAYLOAD', 'selection must contain at least one path');
  }
  const paths = new Set();
  return selection.map((candidate, index) => {
    exactKeys(candidate, ['path', 'state'], `selection[${index}]`);
    const repoPath = validateLiteralPath(candidate.path, `selection[${index}].path`);
    const state = candidate.state;
    if (!['staged', 'working'].includes(state)) {
      fail('INVALID_PAYLOAD', `selection[${index}].state must be staged or working`, {
        field: `selection[${index}].state`,
      });
    }
    if (paths.has(repoPath)) {
      fail('INVALID_PAYLOAD', 'selection contains a duplicate path', { path: repoPath });
    }
    paths.add(repoPath);
    return { path: repoPath, state };
  });
}

function inventoryByEndpoint(inventory) {
  const endpoints = {
    staged: new Map(),
    working: new Map(),
  };
  for (const entry of inventory.entries) {
    if (entry.staged) {
      if (entry.kind === 'rename' && !['R', 'C'].includes(entry.indexStatus)) {
        endpoints.staged.set(entry.renameFrom, {
          ...entry,
          path: entry.renameFrom,
          renameFrom: undefined,
          kind: 'ordinary',
          worktreeStatus: '.',
          unstaged: false,
          renamed: false,
          partiallyStaged: false,
        });
      } else {
        endpoints.staged.set(entry.path, entry);
      }
    }
    if (entry.unstaged || entry.untracked) endpoints.working.set(entry.path, entry);
  }
  return endpoints;
}

export async function bindSelectionManifest(input, options = {}) {
  requireObject(input);
  const source = await repositoryContext(input.sourceRoot, options.runner);
  const selection = normalizeSelection(input.selection);
  const inventory = await statusInventory(source.root, options.runner, true);
  const byEndpoint = inventoryByEndpoint(inventory);
  const claimedEndpoints = new Set();
  const entries = [];

  for (const selected of selection) {
    await checkIgnored(source.root, selected.path, options.runner);
    const status = byEndpoint[selected.state].get(selected.path);
    if (!status) {
      fail('INVALID_PATH', 'selected path has no staged or working-tree change', {
        path: selected.path,
      });
    }
    if (selected.state === 'staged' && !status.staged) {
      fail('INVALID_PATH', 'selected path has no staged state', { path: selected.path });
    }
    if (selected.state === 'working' && !status.unstaged && !status.untracked) {
      fail('INVALID_PATH', 'selected path has no working-tree state', { path: selected.path });
    }
    const renameFrom = status.renameFrom ?? null;
    if (renameFrom !== null) await checkIgnored(source.root, renameFrom, options.runner);
    for (const endpoint of [selected.path, renameFrom].filter(Boolean)) {
      if (claimedEndpoints.has(endpoint)) {
        fail('INVALID_PAYLOAD', 'selection overlaps a previously selected rename endpoint', {
          path: endpoint,
        });
      }
      claimedEndpoints.add(endpoint);
    }
    const sourceFrom =
      renameFrom === null
        ? null
        : await treeState(source.root, source.headOid, renameFrom, options.runner);
    const sourceTo = await treeState(source.root, source.headOid, selected.path, options.runner);
    const selectedSnapshot = await selectedState(
      source.root,
      selected.path,
      selected.state,
      options.runner,
    );
    const descriptor = selectedDescriptor(selectedSnapshot);
    if (
      renameFrom === null &&
      sourceTo.mode === descriptor.mode &&
      sourceTo.oid !== null &&
      descriptor.kind === 'blob' &&
      sha256(await blobBytes(source.root, sourceTo.oid, options.runner)) === descriptor.digest
    ) {
      fail('INVALID_PATH', 'selected path has no meaningful diff from source HEAD', {
        path: selected.path,
      });
    }
    entries.push({
      path: selected.path,
      renameFrom,
      selectionOrigin: selected.state,
      inventory: {
        kind: status.kind,
        indexStatus: status.indexStatus,
        worktreeStatus: status.worktreeStatus,
        partiallyStaged: status.partiallyStaged,
      },
      sourceHead: { from: sourceFrom, to: sourceTo },
      selected: descriptor,
    });
  }

  return {
    version: DELIVERY_SELECTION_VERSION,
    source,
    entries,
  };
}

function validateTreeState(value, label, expectedPath) {
  exactKeys(value, ['path', 'oid', 'mode'], label);
  if (value.path !== expectedPath) {
    fail('INVALID_PAYLOAD', `${label}.path does not match its endpoint`, {
      field: `${label}.path`,
    });
  }
  if (value.oid === null || value.mode === null) {
    if (value.oid !== null || value.mode !== null) {
      fail('INVALID_PAYLOAD', `${label} must bind both oid and mode or neither`, { field: label });
    }
    return value;
  }
  if (typeof value.oid !== 'string' || !/^[0-9a-f]{40,64}$/.test(value.oid)) {
    fail('INVALID_PAYLOAD', `${label}.oid must be a lowercase Git object id`, {
      field: `${label}.oid`,
    });
  }
  if (!FILE_MODES.has(value.mode)) {
    fail('INVALID_PAYLOAD', `${label}.mode is unsupported`, { field: `${label}.mode` });
  }
  return value;
}

export function validateSelectionManifest(value) {
  exactKeys(value, ['version', 'source', 'entries'], 'manifest');
  if (value.version !== DELIVERY_SELECTION_VERSION) {
    fail('INVALID_PAYLOAD', `manifest.version must be ${DELIVERY_SELECTION_VERSION}`);
  }
  exactKeys(value.source, ['root', 'repositoryIdentity', 'headOid'], 'manifest.source');
  normalizeAbsolute(value.source.root, 'manifest.source.root');
  normalizeAbsolute(value.source.repositoryIdentity, 'manifest.source.repositoryIdentity');
  if (!/^[0-9a-f]{40,64}$/.test(value.source.headOid)) {
    fail('INVALID_PAYLOAD', 'manifest.source.headOid must be a lowercase Git object id');
  }
  const entries = requireArray(value.entries, 'manifest.entries');
  if (entries.length === 0) fail('INVALID_PAYLOAD', 'manifest.entries must not be empty');
  const endpoints = new Set();
  entries.forEach((entry, index) => {
    const label = `manifest.entries[${index}]`;
    exactKeys(
      entry,
      ['path', 'renameFrom', 'selectionOrigin', 'inventory', 'sourceHead', 'selected'],
      label,
    );
    const repoPath = validateLiteralPath(entry.path, `${label}.path`);
    const renameFrom =
      entry.renameFrom === null
        ? null
        : validateLiteralPath(entry.renameFrom, `${label}.renameFrom`);
    if (renameFrom === repoPath) {
      fail('INVALID_PAYLOAD', `${label}.renameFrom must differ from path`);
    }
    if (!['staged', 'working'].includes(entry.selectionOrigin)) {
      fail('INVALID_PAYLOAD', `${label}.selectionOrigin must be staged or working`);
    }
    exactKeys(
      entry.inventory,
      ['kind', 'indexStatus', 'worktreeStatus', 'partiallyStaged'],
      `${label}.inventory`,
    );
    if (typeof entry.inventory.partiallyStaged !== 'boolean') {
      fail('INVALID_PAYLOAD', `${label}.inventory.partiallyStaged must be boolean`);
    }
    exactKeys(entry.sourceHead, ['from', 'to'], `${label}.sourceHead`);
    if (renameFrom === null) {
      if (entry.sourceHead.from !== null) {
        fail('INVALID_PAYLOAD', `${label}.sourceHead.from must be null without a rename`);
      }
    } else {
      validateTreeState(entry.sourceHead.from, `${label}.sourceHead.from`, renameFrom);
    }
    validateTreeState(entry.sourceHead.to, `${label}.sourceHead.to`, repoPath);
    requireObject(entry.selected, `${label}.selected`);
    if (entry.selected.kind === 'tombstone') {
      exactKeys(entry.selected, ['kind', 'mode'], `${label}.selected`);
      if (entry.selected.mode !== null) {
        fail('INVALID_PAYLOAD', `${label}.selected.mode must be null for a tombstone`);
      }
    } else if (entry.selected.kind === 'blob') {
      const keys = Object.keys(entry.selected);
      if (
        !['kind', 'mode', 'digest', 'oid'].every((key) =>
          key === 'oid' ? true : keys.includes(key),
        ) ||
        keys.some((key) => !['kind', 'mode', 'digest', 'oid'].includes(key))
      ) {
        fail('INVALID_PAYLOAD', `${label}.selected has invalid fields`);
      }
      if (!FILE_MODES.has(entry.selected.mode)) {
        fail('INVALID_PAYLOAD', `${label}.selected.mode is unsupported`);
      }
      if (!/^[0-9a-f]{64}$/.test(entry.selected.digest)) {
        fail('INVALID_PAYLOAD', `${label}.selected.digest must be a SHA-256 digest`);
      }
      if (entry.selected.oid !== undefined && !/^[0-9a-f]{40,64}$/.test(entry.selected.oid)) {
        fail('INVALID_PAYLOAD', `${label}.selected.oid must be a lowercase Git object id`);
      }
    } else {
      fail('INVALID_PAYLOAD', `${label}.selected.kind must be blob or tombstone`);
    }
    for (const endpoint of [repoPath, renameFrom].filter(Boolean)) {
      if (endpoints.has(endpoint)) {
        fail('INVALID_PAYLOAD', 'manifest endpoints must be non-overlapping', { path: endpoint });
      }
      endpoints.add(endpoint);
    }
  });
  return value;
}

async function refreshSelectedSnapshot(manifestEntry, sourceRoot, runner) {
  const snapshot = await selectedState(
    sourceRoot,
    manifestEntry.path,
    manifestEntry.selectionOrigin,
    runner,
  );
  return { descriptor: selectedDescriptor(snapshot), bytes: snapshot.bytes };
}

export async function verifySourceManifest(input, options = {}) {
  requireObject(input);
  const manifest = validateSelectionManifest(input.manifest);
  return await verifySourceEntries(manifest, manifest.entries, input.sourceRoot, options.runner);
}

// `verifySourceManifest` restricted to the manifest entry covering the endpoint `path` (the entry
// at it or renamed from it), beside the source's repository, root and HEAD, with the same `{exact,
// drift}` and read order (see `verifySourceEntries`). A path that is no manifest endpoint is
// INVALID_PAYLOAD. Read-only; the release re-checks the source of every residual path with it
// immediately before it takes that path's content.
export async function verifySourceEndpoint(input, options = {}) {
  requireObject(input);
  const manifest = validateSelectionManifest(input.manifest);
  const repoPath = validateLiteralPath(input.path, 'path');
  const entries = manifest.entries.filter(
    (entry) => entry.path === repoPath || entry.renameFrom === repoPath,
  );
  if (entries.length === 0) {
    fail('INVALID_PAYLOAD', 'path is not a manifest endpoint', { path: repoPath });
  }
  return await verifySourceEntries(manifest, entries, input.sourceRoot, options.runner);
}

// The `{exact, drift}` of the source's identity and of `entries` (manifest entries) at the source.
// Per entry, the rename source (which must be a tombstone) and the ignore check run first and the
// entry's own selected state is read last, so no source Git read for the entry follows the read of
// the bytes it compares: a selected file deleted or replaced during the earlier reads is drift,
// never passed on an earlier read. A staged state restaged while its blob was read (`stable` false
// in `readSelectedState`) is drift too (`selected-state` with `actual: null`, or `rename-source`),
// never a blob the index no longer names.
async function verifySourceEntries(manifest, entries, sourceRootInput, runner) {
  const sourceRoot = normalizeAbsolute(sourceRootInput ?? manifest.source.root, 'sourceRoot');
  const current = await repositoryContext(sourceRoot, runner);
  const drift = [];
  if (current.repositoryIdentity !== manifest.source.repositoryIdentity) {
    drift.push({ kind: 'repository', expected: manifest.source.repositoryIdentity });
  }
  if (current.root !== manifest.source.root) {
    drift.push({ kind: 'root', expected: manifest.source.root, actual: current.root });
  }
  if (current.headOid !== manifest.source.headOid) {
    drift.push({ kind: 'head', expected: manifest.source.headOid, actual: current.headOid });
  }
  for (const entry of entries) {
    if (entry.renameFrom !== null) {
      const prior = await readSelectedState(
        sourceRoot,
        entry.renameFrom,
        entry.selectionOrigin,
        runner,
      );
      if (!prior.stable || prior.state.mode !== null) {
        drift.push({ kind: 'rename-source', path: entry.renameFrom, expected: 'tombstone' });
      }
    }
    await checkIgnored(sourceRoot, entry.path, runner);
    const refreshed = await readSelectedState(
      sourceRoot,
      entry.path,
      entry.selectionOrigin,
      runner,
    );
    const actual = refreshed.stable ? selectedDescriptor(refreshed.state) : null;
    if (actual === null || !sameDescriptor(actual, entry.selected)) {
      drift.push({ kind: 'selected-state', path: entry.path, expected: entry.selected, actual });
    }
  }
  return { exact: drift.length === 0, drift };
}

function statesEqual(left, right) {
  return left.oid === right.oid && left.mode === right.mode;
}

async function descriptorForTree(root, state, runner) {
  if (state.oid === null) return { kind: 'tombstone', mode: null };
  return {
    kind: 'blob',
    mode: state.mode,
    digest: sha256(await blobBytes(root, state.oid, runner)),
    oid: state.oid,
  };
}

function resolveMode(source, selected, refreshed, repoPath) {
  if (selected === source) return refreshed;
  if (refreshed === source || refreshed === selected) return selected;
  fail('TRANSFER_CONFLICT', 'selected and refreshed base modes changed differently', {
    path: repoPath,
    sourceMode: source,
    selectedMode: selected,
    refreshedMode: refreshed,
  });
}

function hasNul(buffer) {
  return buffer.includes(0);
}

async function mergeTextBuffers(base, current, selected, repoPath, runner) {
  if ([base, current, selected].some(hasNul)) {
    fail('TRANSFER_CONFLICT', 'binary changes cannot be merged automatically', { path: repoPath });
  }
  const tempRoot = await mkdtemp(path.join(tmpdir(), 'effective-flow-delivery-selection-'));
  try {
    const currentPath = path.join(tempRoot, 'current');
    const basePath = path.join(tempRoot, 'base');
    const selectedPath = path.join(tempRoot, 'selected');
    await Promise.all([
      writeFile(currentPath, current),
      writeFile(basePath, base),
      writeFile(selectedPath, selected),
    ]);
    const result = await run(
      runner,
      {
        executable: 'git',
        args: ['merge-file', '-p', '--diff3', currentPath, basePath, selectedPath],
      },
      [0, 1],
    );
    if (result.status !== 0) {
      fail('TRANSFER_CONFLICT', 'text changes could not be merged without conflicts', {
        path: repoPath,
      });
    }
    return asBuffer(result.stdout);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

async function planOrdinaryEntry(entry, sourceRoot, deliveryRoot, runner) {
  const refreshed = await treeState(deliveryRoot, 'HEAD', entry.path, runner);
  const selectedSnapshot = await refreshSelectedSnapshot(entry, sourceRoot, runner);
  if (!sameDescriptor(selectedSnapshot.descriptor, entry.selected)) {
    fail('SOURCE_DRIFT', 'selected source state changed after manifest confirmation', {
      path: entry.path,
      expected: entry.selected,
      actual: selectedSnapshot.descriptor,
    });
  }
  const source = entry.sourceHead.to;
  const selected = entry.selected;
  const refreshedDescriptor = await descriptorForTree(deliveryRoot, refreshed, runner);
  if (statesEqual(source, refreshed)) {
    return {
      path: entry.path,
      renameFrom: null,
      action: selected.kind === 'tombstone' ? 'delete' : 'write',
      strategy: 'direct',
      mode: selected.mode,
      bytes: selectedSnapshot.bytes,
    };
  }
  if (sameDescriptor(selected, refreshedDescriptor)) {
    return {
      path: entry.path,
      renameFrom: null,
      action: 'unchanged',
      strategy: 'already-applied',
      mode: selected.mode,
      bytes: selectedSnapshot.bytes,
    };
  }
  if (source.oid === null) {
    fail('TRANSFER_CONFLICT', 'selected addition conflicts with a refreshed-base addition', {
      path: entry.path,
    });
  }
  if (selected.kind === 'tombstone') {
    if (refreshed.oid === null) {
      return {
        path: entry.path,
        renameFrom: null,
        action: 'unchanged',
        strategy: 'already-applied',
        mode: null,
        bytes: null,
      };
    }
    fail('TRANSFER_CONFLICT', 'selected deletion conflicts with a refreshed-base modification', {
      path: entry.path,
    });
  }
  if (refreshed.oid === null) {
    fail('TRANSFER_CONFLICT', 'selected modification conflicts with a refreshed-base deletion', {
      path: entry.path,
    });
  }
  if ([source.mode, selected.mode, refreshed.mode].includes('120000')) {
    fail(
      'TRANSFER_CONFLICT',
      'symbolic-link changes cannot be merged across refreshed-base drift',
      {
        path: entry.path,
      },
    );
  }
  const sourceBytes = await blobBytes(sourceRoot, source.oid, runner);
  const refreshedBytes = await blobBytes(deliveryRoot, refreshed.oid, runner);
  const merged = await mergeTextBuffers(
    sourceBytes,
    refreshedBytes,
    selectedSnapshot.bytes,
    entry.path,
    runner,
  );
  return {
    path: entry.path,
    renameFrom: null,
    action: 'write',
    strategy: 'three-way',
    mode: resolveMode(source.mode, selected.mode, refreshed.mode, entry.path),
    bytes: merged,
  };
}

async function planRenameEntry(entry, sourceRoot, deliveryRoot, runner) {
  const sourceFrom = entry.sourceHead.from;
  const sourceTo = entry.sourceHead.to;
  const refreshedFrom = await treeState(deliveryRoot, 'HEAD', entry.renameFrom, runner);
  const refreshedTo = await treeState(deliveryRoot, 'HEAD', entry.path, runner);
  const selectedSnapshot = await refreshSelectedSnapshot(entry, sourceRoot, runner);
  if (!sameDescriptor(selectedSnapshot.descriptor, entry.selected)) {
    fail('SOURCE_DRIFT', 'selected source rename changed after manifest confirmation', {
      path: entry.path,
      renameFrom: entry.renameFrom,
    });
  }
  if (!statesEqual(sourceFrom, refreshedFrom) || !statesEqual(sourceTo, refreshedTo)) {
    fail('TRANSFER_CONFLICT', 'rename endpoints changed on the refreshed base', {
      path: entry.path,
      renameFrom: entry.renameFrom,
    });
  }
  return {
    path: entry.path,
    renameFrom: entry.renameFrom,
    action: entry.selected.kind === 'tombstone' ? 'delete' : 'rename',
    strategy: 'direct',
    mode: entry.selected.mode,
    bytes: selectedSnapshot.bytes,
  };
}

function redactedAction(action) {
  return {
    path: action.path,
    renameFrom: action.renameFrom,
    action: action.action,
    strategy: action.strategy,
    mode: action.mode,
  };
}

async function normalizeReceipt(value, deliveryRoot) {
  exactKeys(value, ['repositoryIdentity', 'executionRoot', 'headOid'], 'deliveryReceipt');
  const receipt = {
    repositoryIdentity: await canonicalDirectory(
      value.repositoryIdentity,
      'deliveryReceipt.repositoryIdentity',
    ),
    executionRoot: await canonicalDirectory(value.executionRoot, 'deliveryReceipt.executionRoot'),
    headOid: requireString(value.headOid, 'deliveryReceipt.headOid'),
  };
  if (!/^[0-9a-f]{40,64}$/.test(receipt.headOid)) {
    fail('INVALID_PAYLOAD', 'deliveryReceipt.headOid must be a lowercase Git object id');
  }
  if (receipt.executionRoot !== deliveryRoot) {
    fail('UNSAFE_DELIVERY_CHECKOUT', 'delivery receipt does not name the requested delivery root', {
      expected: deliveryRoot,
      actual: receipt.executionRoot,
    });
  }
  return receipt;
}

async function verifyDeliveryCheckout(input, manifest, runner) {
  const deliveryRoot = await canonicalDirectory(input.deliveryRoot, 'deliveryRoot');
  const receipt = await normalizeReceipt(input.deliveryReceipt, deliveryRoot);
  const context = await repositoryContext(deliveryRoot, runner);
  if (
    context.repositoryIdentity !== receipt.repositoryIdentity ||
    context.repositoryIdentity !== manifest.source.repositoryIdentity
  ) {
    fail('UNSAFE_DELIVERY_CHECKOUT', 'delivery checkout belongs to a different repository', {
      expected: manifest.source.repositoryIdentity,
      actual: context.repositoryIdentity,
    });
  }
  if (context.headOid !== receipt.headOid) {
    fail('UNSAFE_DELIVERY_CHECKOUT', 'delivery checkout HEAD moved after receipt creation', {
      expected: receipt.headOid,
      actual: context.headOid,
    });
  }
  const inventory = await statusInventory(deliveryRoot, runner, false);
  if (inventory.entries.length !== 0) {
    fail('UNSAFE_DELIVERY_CHECKOUT', 'delivery checkout must be clean before transfer', {
      changedPaths: inventory.entries.flatMap((entry) =>
        entry.renameFrom ? [entry.renameFrom, entry.path] : [entry.path],
      ),
    });
  }
  return context;
}

async function buildTransferPlan(input, options = {}) {
  const manifest = validateSelectionManifest(input.manifest);
  const sourceRoot = normalizeAbsolute(input.sourceRoot ?? manifest.source.root, 'sourceRoot');
  const delivery = await verifyDeliveryCheckout(input, manifest, options.runner);
  const sourceVerification = await verifySourceManifest(
    { manifest, sourceRoot },
    { runner: options.runner },
  );
  if (!sourceVerification.exact) {
    fail('SOURCE_DRIFT', 'source checkout changed after manifest confirmation', {
      drift: sourceVerification.drift,
    });
  }
  const actions = [];
  for (const entry of manifest.entries) {
    actions.push(
      entry.renameFrom === null
        ? await planOrdinaryEntry(entry, sourceRoot, delivery.root, options.runner)
        : await planRenameEntry(entry, sourceRoot, delivery.root, options.runner),
    );
  }
  const topology = await validateTransferTopology(delivery.root, actions, options.runner);
  return { manifest, sourceRoot, delivery, actions, topology };
}

function pathDepth(repoPath) {
  return repoPath.split('/').length;
}

function deletionEndpoints(actions) {
  return new Set(
    actions.flatMap((action) =>
      action.action === 'unchanged'
        ? []
        : [
            ...(action.renameFrom === null ? [] : [action.renameFrom]),
            ...(action.action === 'delete' ? [action.path] : []),
          ],
    ),
  );
}

function writeActions(actions) {
  return actions.filter((action) => action.mode !== null && action.action !== 'unchanged');
}

async function treeDescendantPaths(root, repoPath, runner) {
  const result = await git(runner, root, [
    'ls-tree',
    '-r',
    '-z',
    'HEAD',
    '--',
    literalPathspec(repoPath),
  ]);
  return asText(result.stdout)
    .split('\0')
    .filter(Boolean)
    .map((record) => {
      const tab = record.indexOf('\t');
      const metadata = tab === -1 ? [] : record.slice(0, tab).split(' ');
      const candidate = tab === -1 ? '' : record.slice(tab + 1);
      if (metadata.length !== 3 || !['blob', 'commit'].includes(metadata[1])) {
        fail('COMMAND_FAILED', 'git returned an invalid recursive tree entry', {
          path: repoPath,
        });
      }
      return candidate;
    })
    .filter((candidate) => candidate.startsWith(`${repoPath}/`));
}

async function filesystemTree(root, repoPath) {
  const absolutePath = path.join(root, ...repoPath.split('/'));
  const stats = await safeLstat(absolutePath);
  if (!stats?.isDirectory()) return { leaves: [], directories: [] };
  const leaves = [];
  const directories = [repoPath];
  const visit = async (directoryPath) => {
    const entries = await readdir(path.join(root, ...directoryPath.split('/')), {
      withFileTypes: true,
    });
    for (const entry of entries) {
      const childPath = `${directoryPath}/${entry.name}`;
      if (entry.isDirectory()) {
        directories.push(childPath);
        await visit(childPath);
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        leaves.push(childPath);
      } else {
        fail('TRANSFER_CONFLICT', 'delivery directory contains an unsupported filesystem entry', {
          path: childPath,
        });
      }
    }
  };
  await visit(repoPath);
  return { leaves, directories };
}

async function validateTransferTopology(root, actions, runner) {
  const deletions = deletionEndpoints(actions);
  const directoryRemovals = new Set();
  for (const action of actions) {
    if (action.action !== 'unchanged' || action.mode !== null) continue;
    const stats = await safeLstat(path.join(root, ...action.path.split('/')));
    if (stats !== null && !stats.isDirectory()) {
      fail(
        'TRANSFER_CONFLICT',
        'already-applied tombstone is occupied by an unselected filesystem path',
        { path: action.path },
      );
    }
  }
  for (const action of writeActions(actions)) {
    await checkIgnored(root, action.path, runner);
    const parts = action.path.split('/');
    for (let index = 1; index < parts.length; index += 1) {
      const ancestor = parts.slice(0, index).join('/');
      const state = await treeState(root, 'HEAD', ancestor, runner);
      if (state.oid !== null && !deletions.has(ancestor)) {
        fail('TRANSFER_CONFLICT', 'selected write is blocked by an undeleted file ancestor', {
          path: action.path,
          ancestor,
        });
      }
    }
    const descendants = await treeDescendantPaths(root, action.path, runner);
    const undeleted = descendants.filter((candidate) => !deletions.has(candidate));
    if (undeleted.length !== 0) {
      fail('TRANSFER_CONFLICT', 'selected write would replace undeleted refreshed-base paths', {
        path: action.path,
        undeleted,
      });
    }
    const filesystem = await filesystemTree(root, action.path);
    const unselectedLeaves = filesystem.leaves.filter((candidate) => !deletions.has(candidate));
    if (unselectedLeaves.length !== 0) {
      fail('TRANSFER_CONFLICT', 'selected write would replace unselected filesystem paths', {
        path: action.path,
        unselected: unselectedLeaves,
      });
    }
    if (filesystem.directories.length !== 0 && descendants.length === 0) {
      fail('TRANSFER_CONFLICT', 'selected write would replace an unowned empty directory', {
        path: action.path,
      });
    }
    for (const directory of filesystem.directories) directoryRemovals.add(directory);
  }
  return {
    deletions: [...deletions].sort((left, right) => pathDepth(right) - pathDepth(left)),
    directoryRemovals: [...directoryRemovals].sort(
      (left, right) => pathDepth(right) - pathDepth(left),
    ),
  };
}

async function removePath(root, repoPath) {
  await rejectSymlinkParents(root, repoPath);
  const absolutePath = path.join(root, ...repoPath.split('/'));
  const stats = await safeLstat(absolutePath);
  if (stats === null || stats.isDirectory()) return;
  await rm(absolutePath, { force: true });
}

async function writeSelectedPath(root, action) {
  await rejectSymlinkParents(root, action.path);
  const absolutePath = path.join(root, ...action.path.split('/'));
  await mkdir(path.dirname(absolutePath), { recursive: true });
  await rm(absolutePath, { force: true });
  if (action.mode === '120000') {
    await symlink(action.bytes.toString('utf8'), absolutePath);
    return;
  }
  await writeFile(absolutePath, action.bytes);
  await chmod(absolutePath, action.mode === '100755' ? 0o755 : 0o644);
}

async function applyActions(root, actions, topology) {
  for (const repoPath of topology.deletions) await removePath(root, repoPath);
  for (const repoPath of topology.directoryRemovals) {
    await rmdir(path.join(root, ...repoPath.split('/')));
  }
  for (const action of writeActions(actions).sort(
    (left, right) => pathDepth(left.path) - pathDepth(right.path),
  )) {
    await writeSelectedPath(root, action);
  }
}

// The expected working-tree descriptor of every manifest endpoint, rename sources included as
// tombstones: the confirmed selection, or the planned bytes and mode of `actions` when given.
export function expectedEndpoints(manifest, actions) {
  const endpoints = new Map();
  for (let index = 0; index < manifest.entries.length; index += 1) {
    const entry = manifest.entries[index];
    const action = actions?.[index];
    const selected =
      action === undefined
        ? entry.selected
        : action.mode === null
          ? { kind: 'tombstone', mode: null }
          : { kind: 'blob', mode: action.mode, digest: sha256(action.bytes) };
    endpoints.set(entry.path, selected);
    if (entry.renameFrom !== null)
      endpoints.set(entry.renameFrom, { kind: 'tombstone', mode: null });
  }
  return endpoints;
}

// The transfer action of every manifest entry against the delivery checkout's current HEAD.
async function planActions(manifest, sourceRoot, deliveryRoot, runner) {
  return await Promise.all(
    manifest.entries.map((entry) =>
      entry.renameFrom === null
        ? planOrdinaryEntry(entry, sourceRoot, deliveryRoot, runner)
        : planRenameEntry(entry, sourceRoot, deliveryRoot, runner),
    ),
  );
}

async function actualWorkingDescriptor(root, repoPath, runner) {
  const tracked = await treeState(root, 'HEAD', repoPath, runner);
  const actual = await workingState(root, repoPath, tracked, { directoryMeansAbsent: true });
  return selectedDescriptor(actual);
}

export async function reconcileDelivery(input, options = {}) {
  requireObject(input);
  const manifest = validateSelectionManifest(input.manifest);
  const deliveryRoot = await canonicalDirectory(input.deliveryRoot, 'deliveryRoot');
  const context = await repositoryContext(deliveryRoot, options.runner);
  if (context.repositoryIdentity !== manifest.source.repositoryIdentity) {
    fail('UNSAFE_DELIVERY_CHECKOUT', 'delivery checkout belongs to a different repository');
  }
  const sourceRoot = normalizeAbsolute(input.sourceRoot ?? manifest.source.root, 'sourceRoot');
  const source = await verifySourceManifest({ manifest, sourceRoot }, { runner: options.runner });
  const actions =
    options.actions ?? (await planActions(manifest, sourceRoot, deliveryRoot, options.runner));
  const inventory = await statusInventory(deliveryRoot, options.runner, false);
  const actualPaths = new Set(
    inventory.entries.flatMap((entry) =>
      entry.renameFrom ? [entry.renameFrom, entry.path] : [entry.path],
    ),
  );
  const expected = expectedEndpoints(manifest, actions);
  const missing = [];
  const extra = [...actualPaths].filter((repoPath) => !expected.has(repoPath)).sort();
  const content = [];
  const mode = [];
  for (const [repoPath, descriptor] of expected) {
    const actual = await actualWorkingDescriptor(deliveryRoot, repoPath, options.runner);
    if (actual.kind !== descriptor.kind || actual.digest !== descriptor.digest) {
      if (!actualPaths.has(repoPath)) missing.push(repoPath);
      content.push({ path: repoPath, expected: descriptor.kind, actual: actual.kind });
    } else if (actual.mode !== descriptor.mode) {
      mode.push({ path: repoPath, expected: descriptor.mode, actual: actual.mode });
    }
  }
  return {
    exact:
      missing.length === 0 &&
      extra.length === 0 &&
      content.length === 0 &&
      mode.length === 0 &&
      source.exact,
    mismatches: { missing: missing.sort(), extra, content, mode, sourceDrift: source.drift },
  };
}

// ---------------------------------------------------------------------------------------------
// Endpoint descriptors and the residual comparison
//
// These functions only read. The runtime-state helper reuses them with `validateSelectionManifest`,
// `verifySourceManifest` and `expectedEndpoints` for its private delivery-progress ledger, and
// injects its own guarded runner through `options.runner` (see `scopedGitRunner`).

const OBJECT_ID_PATTERN = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

// The Git runner seam of the selection functions. Every Git call they make reaches
// `options.runner` as `{executable: 'git', args: ['-C', <root>, ...]}`, except `merge-file`, which
// runs on temporary files without `-C`. `scopedGitRunner` turns `gitRunner(cwd, args, {stdin})`
// into such a runner: it admits only calls into one of `roots` (a `-C`-less `merge-file` runs in
// `defaultRoot`), puts `-c <entry>` before the arguments for every entry of `config`, and answers
// any other call, or one that brings its own environment, with a spawn error that the functions
// report as COMMAND_FAILED, so a call outside the proven roots never starts.
export function scopedGitRunner(gitRunner, { roots, defaultRoot = null, config = [] }) {
  const allowed = new Set(roots);
  const prefix = config.flatMap((entry) => ['-c', entry]);
  const refuse = (message) => ({
    status: null,
    stdout: Buffer.alloc(0),
    stderr: Buffer.alloc(0),
    error: { code: 'EGITSCOPE', message },
  });
  return async (call) => {
    if (call?.executable !== 'git' || !Array.isArray(call.args) || call.env !== undefined) {
      return refuse('only a plain git call is admitted');
    }
    const options = call.stdin === undefined ? {} : { stdin: call.stdin };
    if (call.args[0] === '-C') {
      if (!allowed.has(call.args[1])) return refuse('git -C names a root outside the proven roots');
      return await gitRunner(call.args[1], [...prefix, ...call.args.slice(2)], options);
    }
    if (call.args[0] !== 'merge-file' || typeof defaultRoot !== 'string') {
      return refuse('a git call without -C is admitted only for merge-file');
    }
    return await gitRunner(defaultRoot, [...prefix, ...call.args], options);
  };
}

// The descriptor of one endpoint as the delivery working tree holds it; nothing is written. An
// absent path is `{path, kind: 'tombstone', mode: null, digest: null, oid: null}`; a file or a
// tracked symbolic link is `{path, kind: 'blob', mode, digest, oid}` with the SHA-256 of the bytes on
// disk and the blob OID Git would store for exactly these bytes at this path: `hash-object --stdin
// --path=<path>`, with the path's filters and attributes, never `-w`. A symbolic link's target text
// is hashed without filters, as Git stores it.
export async function describeWorkingEndpoint(root, repoPath, options = {}) {
  validateLiteralPath(repoPath, 'endpoint');
  const tracked = await treeState(root, 'HEAD', repoPath, options.runner);
  const state = await workingState(root, repoPath, tracked, { directoryMeansAbsent: true });
  if (state.mode === null) {
    return { path: repoPath, kind: 'tombstone', mode: null, digest: null, oid: null };
  }
  const descriptor = selectedDescriptor(state);
  const oid = await gitText(
    options.runner,
    root,
    ['hash-object', '--stdin', ...(state.mode === '120000' ? [] : [`--path=${repoPath}`])],
    { stdin: state.bytes },
  );
  if (!OBJECT_ID_PATTERN.test(oid)) {
    fail('COMMAND_FAILED', 'git hash-object returned an invalid object id', { path: repoPath });
  }
  return { path: repoPath, kind: 'blob', mode: descriptor.mode, digest: descriptor.digest, oid };
}

// The exact reconcile of `reconcileDelivery` followed by the descriptor of every manifest endpoint
// in manifest order (rename sources included), read from the delivery working tree itself. The
// descriptors exist only when the reconcile is exact and every endpoint still holds exactly the
// planned bytes and mode: `{exact: true, mismatches, endpoints}`, otherwise `{exact: false,
// mismatches, endpoints: null}`. Nothing is written.
export async function describeDeliveryEndpoints(input, options = {}) {
  requireObject(input);
  const manifest = validateSelectionManifest(input.manifest);
  const deliveryRoot = await canonicalDirectory(input.deliveryRoot, 'deliveryRoot');
  const context = await repositoryContext(deliveryRoot, options.runner);
  if (context.repositoryIdentity !== manifest.source.repositoryIdentity) {
    fail('UNSAFE_DELIVERY_CHECKOUT', 'delivery checkout belongs to a different repository');
  }
  const sourceRoot = normalizeAbsolute(input.sourceRoot ?? manifest.source.root, 'sourceRoot');
  const actions = await planActions(manifest, sourceRoot, deliveryRoot, options.runner);
  const reconciliation = await reconcileDelivery(
    { manifest, sourceRoot, deliveryRoot },
    { runner: options.runner, actions },
  );
  if (!reconciliation.exact) {
    return { exact: false, mismatches: reconciliation.mismatches, endpoints: null };
  }
  const endpoints = [];
  const content = [];
  for (const [repoPath, expected] of expectedEndpoints(manifest, actions)) {
    const actual = await describeWorkingEndpoint(deliveryRoot, repoPath, options);
    if (
      actual.kind !== expected.kind ||
      actual.mode !== expected.mode ||
      (expected.kind === 'blob' && actual.digest !== expected.digest)
    ) {
      content.push({ path: repoPath, expected: expected.kind, actual: actual.kind });
    }
    endpoints.push(actual);
  }
  const mismatches = { ...reconciliation.mismatches, content };
  return content.length === 0
    ? { exact: true, mismatches, endpoints }
    : { exact: false, mismatches, endpoints: null };
}

function requireEndpointDescriptors(value) {
  const endpoints = requireArray(value, 'endpoints');
  const seen = new Set();
  return endpoints.map((endpoint, index) => {
    const label = `endpoints[${index}]`;
    exactKeys(endpoint, ['path', 'kind', 'mode', 'digest', 'oid'], label);
    const repoPath = validateLiteralPath(endpoint.path, `${label}.path`);
    if (seen.has(repoPath)) fail('INVALID_PAYLOAD', 'endpoints contain a duplicate path');
    seen.add(repoPath);
    if (endpoint.kind === 'tombstone') {
      if (endpoint.mode !== null || endpoint.digest !== null || endpoint.oid !== null) {
        fail('INVALID_PAYLOAD', `${label} must be an empty tombstone`);
      }
    } else if (
      endpoint.kind !== 'blob' ||
      !FILE_MODES.has(endpoint.mode) ||
      !/^[0-9a-f]{64}$/.test(endpoint.digest) ||
      !OBJECT_ID_PATTERN.test(endpoint.oid)
    ) {
      fail('INVALID_PAYLOAD', `${label} must be a blob or tombstone descriptor`);
    }
    return endpoint;
  });
}

// Whether a working-tree descriptor `actual` holds `endpoint`'s kind, mode and, for a blob, bytes.
function holdsDescriptor(actual, endpoint) {
  return (
    actual.kind === endpoint.kind &&
    actual.mode === endpoint.mode &&
    (endpoint.kind !== 'blob' || actual.digest === endpoint.digest)
  );
}

function indexMatchesDescriptor(index, descriptor) {
  if (descriptor.kind === 'tombstone') return index.oid === null;
  return index.oid === descriptor.oid && index.mode === descriptor.mode;
}

// The paths among `repoPaths` whose index entry carries the skip-worktree or the assume-unchanged
// bit, as `ls-files -v` tags them (`S`, or any lowercase tag). `git status` takes such an entry's
// working tree as unchanged, whatever bytes it holds. Nothing runs for no path, since `ls-files`
// without a pathspec would list the whole index; a failed listing is COMMAND_FAILED.
async function hiddenIndexEntries(root, repoPaths, runner) {
  const hidden = new Set();
  if (repoPaths.length === 0) return hidden;
  const result = await git(runner, root, [
    'ls-files',
    '-v',
    '-z',
    '--',
    ...repoPaths.map(literalPathspec),
  ]);
  for (const record of asText(result.stdout).split('\0').filter(Boolean)) {
    if (record.length < 3 || record[1] !== ' ') {
      fail('COMMAND_FAILED', 'git returned an invalid ls-files -v entry');
    }
    const tag = record[0];
    if (tag === 'S' || tag !== tag.toUpperCase()) hidden.add(record.slice(2));
  }
  return hidden;
}

// Whether the working-tree descriptor `actual` of `repoPath` holds exactly the bytes a checkout of
// HEAD's blob `head` writes there: the blob after the path's smudge filters and eol attributes
// (`cat-file --filters --path=<path>`), compared by SHA-256 with the bytes on disk, or for a
// symbolic link the target text Git stores, unfiltered. A blob Git cannot read or filter is no
// match, so equality that cannot be established never counts as HEAD's state.
async function holdsCheckoutBytes(root, repoPath, actual, head, runner) {
  try {
    const result = await git(
      runner,
      root,
      head.mode === '120000'
        ? ['cat-file', 'blob', head.oid]
        : ['cat-file', '--filters', `--path=${repoPath}`, head.oid],
    );
    return sha256(asBuffer(result.stdout)) === actual.digest;
  } catch (error) {
    if (error instanceof DeliverySelectionError) return false;
    throw error;
  }
}

// What stands in the working tree of `root` at `repoPath`, as the literal path to list: the path
// itself when it exists (a file, a symbolic link or a directory), or the first parent that exists
// but is no directory (a file or a symbolic link in place of a parent directory), else null:
// nothing stands there. No entry is followed.
async function occupiedPath(root, repoPath) {
  const parts = repoPath.split('/');
  let current = root;
  for (let index = 0; index < parts.length; index += 1) {
    current = path.join(current, parts[index]);
    const stats = await safeLstat(current);
    if (stats === null) return null;
    if (index === parts.length - 1 || !stats.isDirectory()) {
      return parts.slice(0, index + 1).join('/');
    }
  }
  return null;
}

// The paths among `paths` at whose place the worktree `root` holds an ignored untracked file
// (`ls-files --others --ignored --exclude-standard`): the path itself, any file below a directory
// in its place, or a file or symbolic link standing in place of one of its parent directories.
// `git status` never lists such a file, so the path reads as clean, or as absent where a directory
// or a parent file stands in its place, while a discard or a `git worktree remove` deletes the
// bytes it holds. An empty directory holds none. Returns the sorted paths. A path whose place
// cannot be read is UNSUPPORTED_PATH and a failed listing COMMAND_FAILED, never a pass. Nothing is
// written.
export async function ignoredPathsAt(input, options = {}) {
  requireObject(input);
  const root = await canonicalDirectory(input.root, 'root');
  if (!Array.isArray(input.paths)) fail('INVALID_PAYLOAD', 'paths must be an array');
  for (const repoPath of input.paths) validateLiteralPath(repoPath, 'path');
  return await ignoredAt(root, input.paths, options.runner);
}

// `ignoredPathsAt` for the canonical `root` and repository paths Git itself listed.
async function ignoredAt(root, paths, runner) {
  const occupied = new Map();
  for (const repoPath of new Set(paths)) {
    try {
      const place = await occupiedPath(root, repoPath);
      if (place !== null) occupied.set(repoPath, place);
    } catch (error) {
      fail('UNSUPPORTED_PATH', 'the place of a path cannot be read from the working tree', {
        path: repoPath,
        code: error?.code ?? null,
      });
    }
  }
  if (occupied.size === 0) return [];
  const listed = await git(runner, root, [
    'ls-files',
    '-z',
    '--others',
    '--ignored',
    '--exclude-standard',
    '--',
    ...[...new Set(occupied.values())].map((place) => `:(literal)${place}`),
  ]);
  const ignored = asText(listed.stdout).split('\0').filter(Boolean);
  return [...occupied]
    .filter(([, place]) =>
      ignored.some((repoPath) => repoPath === place || repoPath.startsWith(`${place}/`)),
    )
    .map(([repoPath]) => repoPath)
    .sort();
}

// The paths of the worktree `root` whose index entry carries the skip-worktree or the
// assume-unchanged bit (`ls-files -v`: `S`, or any lowercase tag) and whose working tree holds
// bytes only it holds: a file or symbolic link that holds neither the bytes a checkout of its index
// blob writes there nor those of HEAD's blob (`holdsCheckoutBytes`). `git status` never compares
// such an entry's working tree, so a clean status proves nothing about it, while a discard or a
// `git worktree remove` deletes those bytes. Every index entry counts, not only selected ones.
// Content is compared, never the bit alone: an absent path (a sparse-checkout entry) or one that
// holds its index or HEAD bytes passes, as does a directory in its place that holds no ignored
// file (an untracked file below it is listed by `git status`); a directory in its place holding an
// ignored file, or an ignored file in place of one of its parent directories, is listed
// (`ignoredPathsAt`), since `git status` lists neither; a gitlink or an unmerged stage is left to
// `git status`. Returns the sorted paths. A listing or read that cannot be made fails
// (COMMAND_FAILED or UNSUPPORTED_PATH), never passes. Nothing is written.
export async function hiddenWorktreeChanges(input, options = {}) {
  requireObject(input);
  const root = await canonicalDirectory(input.root, 'root');
  const listed = await git(options.runner, root, ['ls-files', '-v', '-s', '-z']);
  const changed = [];
  const absent = [];
  for (const record of asText(listed.stdout).split('\0').filter(Boolean)) {
    const tab = record.indexOf('\t');
    const fields = tab === -1 ? [] : record.slice(0, tab).split(' ');
    const repoPath = tab === -1 ? '' : record.slice(tab + 1);
    if (fields.length !== 4 || fields[0].length !== 1 || repoPath === '') {
      fail('COMMAND_FAILED', 'git returned an invalid ls-files -v -s entry');
    }
    const [tag, mode, oid, stage] = fields;
    if (tag !== 'S' && tag === tag.toUpperCase()) continue;
    if (stage !== '0' || !FILE_MODES.has(mode)) continue;
    if (!OBJECT_ID_PATTERN.test(oid)) {
      fail('COMMAND_FAILED', 'git returned an invalid index object id', { path: repoPath });
    }
    const index = { path: repoPath, mode, oid };
    let state;
    try {
      state = await workingState(root, repoPath, index, { directoryMeansAbsent: true });
    } catch (error) {
      if (error instanceof DeliverySelectionError) throw error;
      fail('UNSUPPORTED_PATH', 'a hidden index entry cannot be read from the working tree', {
        path: repoPath,
        code: error?.code ?? null,
      });
    }
    if (state.mode === null) {
      absent.push(repoPath);
      continue;
    }
    const actual = selectedDescriptor(state);
    if (await holdsCheckoutBytes(root, repoPath, actual, index, options.runner)) continue;
    const head = await treeState(root, 'HEAD', repoPath, options.runner);
    if (
      head.oid !== null &&
      (await holdsCheckoutBytes(root, repoPath, actual, head, options.runner))
    ) {
      continue;
    }
    changed.push(repoPath);
  }
  changed.push(...(await ignoredAt(root, absent, options.runner)));
  return changed.sort();
}

// Compares the delivery checkout with the descriptors of `endpoints` (the uncommitted residual of a
// delivery) without writing anything. Returns sorted path lists:
//   dirty     every path whose index or working tree differs from HEAD, untracked ones included
//   extra     the dirty paths outside `endpoints`
//   content   the endpoints whose working-tree kind, mode or bytes differ from their descriptor,
//             and every endpoint whose index entry carries the skip-worktree or assume-unchanged
//             bit (`hiddenIndexEntries`): `git status` never compares its working tree, so newer
//             bytes there would pass as clean
//   staged    the endpoints whose index entry differs from HEAD
//   index     the endpoints whose index entry is neither HEAD's nor the descriptor's blob and mode
//   tracked   the dirty endpoints HEAD tracks (the rest are absent from HEAD)
//   atHead    the endpoints that are not dirty, carry neither bit, and hold HEAD's state in index
//             and working tree: for a path HEAD tracks, HEAD's mode and exactly the bytes a
//             checkout of HEAD's blob writes there (`holdsCheckoutBytes`); absent for one HEAD
//             does not track (an ignored file left at a path HEAD lacks is not at HEAD); an
//             endpoint a release already restored
// An unmerged index entry is UNSUPPORTED_PATH.
export async function inspectResidual(input, options = {}) {
  requireObject(input);
  const deliveryRoot = await canonicalDirectory(input.deliveryRoot, 'deliveryRoot');
  const endpoints = requireEndpointDescriptors(input.endpoints);
  const inventory = await statusInventory(deliveryRoot, options.runner, false);
  const hidden = await hiddenIndexEntries(
    deliveryRoot,
    endpoints.map((endpoint) => endpoint.path),
    options.runner,
  );
  const dirty = new Set(
    inventory.entries.flatMap((entry) =>
      entry.renameFrom ? [entry.renameFrom, entry.path] : [entry.path],
    ),
  );
  const named = new Set(endpoints.map((endpoint) => endpoint.path));
  const content = [];
  const staged = [];
  const index = [];
  const tracked = [];
  const atHead = [];
  for (const endpoint of endpoints) {
    const actual = await actualWorkingDescriptor(deliveryRoot, endpoint.path, options.runner);
    const isHidden = hidden.has(endpoint.path);
    if (isHidden || !holdsDescriptor(actual, endpoint)) content.push(endpoint.path);
    const head = await treeState(deliveryRoot, 'HEAD', endpoint.path, options.runner);
    const entry = await indexState(deliveryRoot, endpoint.path, options.runner);
    if (!statesEqual(entry, head)) {
      staged.push(endpoint.path);
      if (!indexMatchesDescriptor(entry, endpoint)) index.push(endpoint.path);
    }
    if (dirty.has(endpoint.path) && head.oid !== null) tracked.push(endpoint.path);
    if (
      !isHidden &&
      !dirty.has(endpoint.path) &&
      statesEqual(entry, head) &&
      (head.oid === null
        ? actual.kind === 'tombstone'
        : actual.mode === head.mode &&
          (await holdsCheckoutBytes(deliveryRoot, endpoint.path, actual, head, options.runner)))
    ) {
      atHead.push(endpoint.path);
    }
  }
  const sorted = (values) => [...values].sort();
  return {
    dirty: sorted(dirty),
    extra: sorted([...dirty].filter((repoPath) => !named.has(repoPath))),
    content: sorted(content),
    staged: sorted(staged),
    index: sorted(index),
    tracked: sorted(tracked),
    atHead: sorted(atHead),
  };
}

// The resume-mode reconcile of a delivery checkout against the persisted descriptors of its
// ledger, without writing anything and without re-planning: no committed rename or three-way entry
// is planned again, every comparison uses the descriptors `ledger init` computed. Input:
//   manifest     the bound selection manifest (`validateSelectionManifest`)
//   deliveryRoot the delivery checkout, at `commitOid`
//   commitOid    the branch tip the committed groups end in
//   committed    the endpoint descriptors of the committed groups
//   residual     the endpoint descriptors of the uncommitted groups
//   sourceRoot   optional, defaults to `manifest.source.root`
// `committed` and `residual` must together be exactly the manifest's endpoints
// (`expectedEndpoints`, rename sources included) with the manifest's kinds, else INVALID_PAYLOAD.
// Returns `{exact, mismatches, staged}` with sorted path lists:
//   head       true when the checkout's HEAD is not `commitOid`
//   committed  the committed endpoints whose entry in `commitOid`'s tree is not the descriptor's
//              blob OID and mode (or present for a tombstone): compared by blob OID, so clean and
//              smudge filters, LFS and EOL attributes keep a committed path exact
//   residual   the residual endpoints whose working tree differs from the descriptor's kind, mode
//              or byte digest, or whose index entry carries the skip-worktree or assume-unchanged
//              bit (`inspectResidual`'s `content`)
//   index      the residual endpoints whose index entry is neither HEAD's nor the descriptor's
//   extra      the dirty or untracked paths outside the residual endpoints
//   hidden     every path of the checkout, committed endpoints included, whose skip-worktree or
//              assume-unchanged entry hides bytes that neither its index nor HEAD holds
//              (`hiddenWorktreeChanges`)
//   ignored    every endpoint, committed and residual, at whose place the checkout holds an
//              ignored untracked file (`ignoredPathsAt`: the path itself, below a directory in its
//              place, or in place of a parent directory), which `git status` never lists
//   sourceDrift  the drift entries of `verifySourceManifest` (exact only without any)
// and, beside them, `staged`: the residual endpoints whose index entry differs from HEAD
// (`inspectResidual`'s `staged`). A staged entry holding its descriptor is no mismatch (a
// hook-rejected group stays staged and exact), so a caller that unstaged such a group proves the
// unstaging by an empty `staged`.
export async function reconcileResume(input, options = {}) {
  requireObject(input);
  const manifest = validateSelectionManifest(input.manifest);
  const deliveryRoot = await canonicalDirectory(input.deliveryRoot, 'deliveryRoot');
  if (typeof input.commitOid !== 'string' || !OBJECT_ID_PATTERN.test(input.commitOid)) {
    fail('INVALID_PAYLOAD', 'commitOid must be a full commit object id');
  }
  const committed = requireEndpointDescriptors(input.committed);
  const residual = requireEndpointDescriptors(input.residual);
  const expected = expectedEndpoints(manifest);
  const described = [...committed, ...residual];
  const named = new Set(described.map((endpoint) => endpoint.path));
  if (
    named.size !== described.length ||
    named.size !== expected.size ||
    described.some((endpoint) => expected.get(endpoint.path)?.kind !== endpoint.kind)
  ) {
    fail('INVALID_PAYLOAD', 'committed and residual must be exactly the manifest endpoints');
  }
  const context = await repositoryContext(deliveryRoot, options.runner);
  if (context.repositoryIdentity !== manifest.source.repositoryIdentity) {
    fail('UNSAFE_DELIVERY_CHECKOUT', 'delivery checkout belongs to a different repository');
  }
  const sourceRoot = normalizeAbsolute(input.sourceRoot ?? manifest.source.root, 'sourceRoot');
  const committedMismatches = [];
  for (const endpoint of committed) {
    const state = await treeState(deliveryRoot, input.commitOid, endpoint.path, options.runner);
    const holds =
      endpoint.kind === 'tombstone'
        ? state.oid === null
        : state.oid === endpoint.oid && state.mode === endpoint.mode;
    if (!holds) committedMismatches.push(endpoint.path);
  }
  const inspected = await inspectResidual(
    { deliveryRoot, endpoints: residual },
    { runner: options.runner },
  );
  const hidden = await hiddenWorktreeChanges({ root: deliveryRoot }, { runner: options.runner });
  const ignored = await ignoredAt(deliveryRoot, [...named], options.runner);
  const source = await verifySourceManifest({ manifest, sourceRoot }, { runner: options.runner });
  const mismatches = {
    head: context.headOid !== input.commitOid,
    committed: committedMismatches.sort(),
    residual: inspected.content,
    index: inspected.index,
    extra: inspected.extra,
    hidden,
    ignored,
    sourceDrift: source.drift,
  };
  return {
    exact:
      !mismatches.head &&
      mismatches.committed.length === 0 &&
      mismatches.residual.length === 0 &&
      mismatches.index.length === 0 &&
      mismatches.extra.length === 0 &&
      mismatches.hidden.length === 0 &&
      mismatches.ignored.length === 0 &&
      source.exact,
    mismatches,
    staged: inspected.staged,
  };
}

export async function transferSelection(input, options = {}) {
  requireObject(input);
  const plan = await buildTransferPlan(input, options);
  const preview = {
    manifestDigest: manifestDigest(plan.manifest),
    sourceHeadOid: plan.manifest.source.headOid,
    deliveryHeadOid: plan.delivery.headOid,
    entryCount: plan.manifest.entries.length,
    actions: plan.actions.map(redactedAction),
  };
  if (options.apply !== true) return { ...preview, applied: false };
  await applyActions(plan.delivery.root, plan.actions, plan.topology);
  const reconciliation = await reconcileDelivery(
    {
      manifest: plan.manifest,
      sourceRoot: plan.sourceRoot,
      deliveryRoot: plan.delivery.root,
    },
    { runner: options.runner, actions: plan.actions },
  );
  if (!reconciliation.exact) {
    fail('RECONCILIATION_FAILED', 'delivery checkout does not exactly match the manifest', {
      mismatches: reconciliation.mismatches,
      mutationMayHaveSucceeded: true,
    });
  }
  return { ...preview, applied: true, reconciliation };
}

// Non-interactive environment for the upstream fetch: a credential prompt must fail instead of
// hanging the delivery run. The SSH part is decided by `nonInteractiveFetchEnv`.
export const NON_INTERACTIVE_FETCH_ENV = Object.freeze({
  GIT_TERMINAL_PROMPT: '0',
  GCM_INTERACTIVE: 'never',
});

// Every inherited Git trace variable (any `GIT_TRACE*` name, plus `GIT_CURL_VERBOSE`) is removed
// for the fetch: trace output would echo the SSH command, any credential, or the received pack
// into the stderr that becomes `fetch.error`. Removed rather than set to `0`, because Git honours
// some of them whenever they are present; a child process omits a variable whose value is
// `undefined`.
const FETCH_TRACE_VARIABLE = /^(?:GIT_TRACE|GIT_CURL_VERBOSE$)/i;

// The fetch is the only upstream command that talks to the network; it is bounded so an
// unresponsive remote cannot hang the delivery run.
export const UPSTREAM_FETCH_TIMEOUT_MS = 60_000;

// Diagnostics copied from Git's stderr are trimmed and capped so a noisy remote cannot flood the
// machine envelope.
export const DIAGNOSTIC_MAX_LENGTH = 2000;

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

// The default `ssh` gets `BatchMode=yes`, so a host-key or passphrase prompt fails at once. A
// user-configured SSH command or program (`GIT_SSH_COMMAND`, `core.sshCommand`, `GIT_SSH`) or an
// SSH variant override (`GIT_SSH_VARIANT`, `ssh.variant`) is left completely untouched: a
// user's command cannot be rewritten safely across wrappers, shell quoting, and SSH variants, so
// it runs unchanged and only the prompt variables and the fetch timeout bound a prompt there.
//
// Trace variables are stripped from both `environment` (the one the SSH decision reads) and
// `inheritedEnvironment` (the one the runner spreads the result over), so neither can leak one.
export function nonInteractiveFetchEnv({
  environment = {},
  inheritedEnvironment = {},
  configuredSshCommand = null,
  configuredSshVariant = null,
} = {}) {
  const env = { ...NON_INTERACTIVE_FETCH_ENV };
  for (const source of [environment, inheritedEnvironment]) {
    for (const key of Object.keys(source)) {
      if (FETCH_TRACE_VARIABLE.test(key)) env[key] = undefined;
    }
  }
  const userSshSetup = [
    environment.GIT_SSH_COMMAND,
    configuredSshCommand,
    environment.GIT_SSH,
    environment.GIT_SSH_VARIANT,
    configuredSshVariant,
  ].some((value) => nonEmpty(value) !== null);
  if (!userSshSetup) env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes';
  return env;
}

const URL_PATTERN = /\b([a-z][a-z0-9+.-]*:\/\/)([^\s'"<>`]*)/gi;

// Userinfo, query, and fragment are the parts of a URL that carry credentials; the scheme, host,
// and path stay readable.
function redactUrl(scheme, rest) {
  const authorityEnd = rest.search(/[/?#]/);
  let authority = authorityEnd === -1 ? rest : rest.slice(0, authorityEnd);
  let tail = authorityEnd === -1 ? '' : rest.slice(authorityEnd);
  const at = authority.lastIndexOf('@');
  if (at !== -1) authority = `***${authority.slice(at)}`;
  const query = tail.search(/[?#]/);
  if (query !== -1) tail = `${tail.slice(0, query + 1)}***`;
  return `${scheme}${authority}${tail}`;
}

const CREDENTIAL_PATTERNS = [
  // `key=value` pairs with a credential-like key, outside a URL as well.
  [
    /\b((?:access[_-]?|auth[_-]?|private[_-]?|api[_-]?|refresh[_-]?)?(?:token|key|secret|password|passwd|pwd|signature|sig|credentials?))=[^\s&'";#]+/gi,
    '$1=***',
  ],
  // An HTTP authorization value that Git echoes with tracing enabled.
  [/\b(authorization:\s*)\S+(?:\s+[^\s'"]+)?/gi, '$1***'],
  [/\b(bearer\s+)[a-z0-9._~+/=-]+/gi, '$1***'],
  // Well-known forge token formats.
  [/\b(?:gh[pousr]_[a-z0-9]{20,}|github_pat_[a-z0-9_]{20,}|glpat-[a-z0-9_-]{20,})/gi, '***'],
];

// Credentials embedded in a remote URL, or in any obvious token form, never reach the envelope.
export function diagnosticText(value) {
  let text = asText(value).replace(URL_PATTERN, (_, scheme, rest) => redactUrl(scheme, rest));
  for (const [pattern, replacement] of CREDENTIAL_PATTERNS) {
    text = text.replace(pattern, replacement);
  }
  text = text.trim();
  return text.length > DIAGNOSTIC_MAX_LENGTH ? text.slice(0, DIAGNOSTIC_MAX_LENGTH) : text;
}

// Hooks are repository code that could write into the source checkout; the upstream step runs
// every mutating Git command with them disabled.
export const HOOKS_DISABLED = Object.freeze(['-c', 'core.hooksPath=/dev/null']);

const GITLINK_MODE = '160000';
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

function requireObjectId(value, label) {
  if (typeof value !== 'string' || !OBJECT_ID.test(value)) {
    fail('INVALID_PAYLOAD', `${label} must be a lowercase Git object id`, { field: label });
  }
  return value;
}

// An object id Git printed itself; a malformed one is a command failure, not a payload error.
function gitObjectId(value, label) {
  if (typeof value !== 'string' || !OBJECT_ID.test(value)) {
    fail('COMMAND_FAILED', `git returned an invalid ${label}`, { field: label });
  }
  return value;
}

async function currentBranch(root, runner) {
  const result = await git(runner, root, ['symbolic-ref', '-q', 'HEAD'], {
    allowedStatus: [0, 1],
  });
  if (result.status !== 0) return null;
  const ref = asText(result.stdout).trim();
  return ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : null;
}

async function gitConfigValue(root, key, runner) {
  const result = await git(runner, root, ['config', '--get', key], { allowedStatus: [0, 1] });
  if (result.status !== 0) return null;
  const value = asText(result.stdout).trim();
  return value === '' ? null : value;
}

async function resolveCommit(root, revision, runner) {
  const result = await git(runner, root, ['rev-parse', '--verify', '-q', `${revision}^{commit}`], {
    allowedStatus: [0, 1, 128],
  });
  if (result.status !== 0) return null;
  const oid = asText(result.stdout).trim();
  return OBJECT_ID.test(oid) ? oid : null;
}

async function trackingRef(root, branch, runner) {
  const result = await git(runner, root, [
    'for-each-ref',
    '--format=%(refname)%00%(upstream)%00%(upstream:short)',
    `refs/heads/${branch}`,
  ]);
  for (const line of asText(result.stdout).split('\n')) {
    const [refname, upstream, upstreamShort] = line.split('\0');
    if (refname === `refs/heads/${branch}`) {
      return upstream ? { ref: upstream, short: upstreamShort || upstream } : null;
    }
  }
  return null;
}

// A remote name or URL and a merge ref taken from Git configuration are only passed to `git fetch`
// when neither can be read as an option or as anything but one full ref name.
export async function fetchableUpstream(root, remote, mergeRef, runner) {
  if (remote.startsWith('-') || /[\0-\x1f\x7f]/.test(remote)) return false;
  if (!mergeRef.startsWith('refs/') || /[:+*^\s\0-\x1f\x7f]/.test(mergeRef)) return false;
  const result = await git(runner, root, ['check-ref-format', mergeRef], {
    allowedStatus: [0, 1],
  });
  return result.status === 0;
}

function timedOut(result) {
  return result?.timedOut === true || result?.error?.code === 'ETIMEDOUT';
}

// Returns `{ok, error}`: a failed fetch never fails the status, it is reported with a short reason.
async function fetchUpstream(root, remote, mergeRef, runner, environment) {
  if (typeof runner !== 'function') {
    fail('INVALID_PAYLOAD', 'operation requires an injected process runner');
  }
  const env = nonInteractiveFetchEnv({
    environment,
    // The shipped runner spreads the fetch env over `process.env`, even when `options.env`
    // replaced the environment the SSH decision reads.
    inheritedEnvironment: process.env,
    configuredSshCommand: await gitConfigValue(root, 'core.sshCommand', runner),
    configuredSshVariant: await gitConfigValue(root, 'ssh.variant', runner),
  });
  const result = await runner({
    executable: 'git',
    args: ['-C', root, ...HOOKS_DISABLED, 'fetch', '--no-tags', '--quiet', '--', remote, mergeRef],
    env,
    timeout: UPSTREAM_FETCH_TIMEOUT_MS,
  });
  if (timedOut(result)) return { ok: false, error: 'timeout' };
  if (result?.error) {
    return {
      ok: false,
      error: diagnosticText(result.error.code ?? 'command could not be started'),
    };
  }
  if (result?.status !== 0) {
    return {
      ok: false,
      error: diagnosticText(result?.stderr) || `exit status ${result?.status ?? 'unknown'}`,
    };
  }
  return { ok: true, error: null };
}

function parseDiffTreeRaw(value) {
  const records = asText(value).split('\0');
  if (records.at(-1) === '') records.pop();
  const changes = [];
  for (let index = 0; index < records.length; index += 2) {
    const metadata = records[index];
    const repoPath = records[index + 1];
    if (!metadata?.startsWith(':') || repoPath === undefined) {
      fail('COMMAND_FAILED', 'git returned an invalid raw diff record');
    }
    const [oldMode, newMode] = metadata.slice(1).split(' ');
    changes.push({ path: repoPath, oldMode, newMode });
  }
  return changes;
}

// Every path that differs between the two commits, without rename detection so that both
// endpoints of an upstream rename count, plus the subset that is a gitlink on either side.
async function incomingChanges(root, fromOid, toOid, runner) {
  const result = await git(runner, root, [
    'diff-tree',
    '-r',
    '-z',
    '--no-renames',
    '--no-commit-id',
    '--ignore-submodules=none',
    fromOid,
    toOid,
  ]);
  const changes = parseDiffTreeRaw(result.stdout);
  return {
    paths: [...new Set(changes.map((change) => change.path))].sort(),
    gitlinks: [
      ...new Set(
        changes
          .filter((change) => change.oldMode === GITLINK_MODE || change.newMode === GITLINK_MODE)
          .map((change) => change.path),
      ),
    ].sort(),
  };
}

function stripDirectorySlash(repoPath) {
  return repoPath.endsWith('/') ? repoPath.slice(0, -1) : repoPath;
}

// Every staged, unstaged, untracked and ignored local path, rename sources included.
function localDirtyPaths(inventory) {
  return {
    dirty: [
      ...new Set(
        inventory.entries.flatMap((entry) =>
          entry.renameFrom ? [entry.renameFrom, entry.path] : [entry.path],
        ),
      ),
    ].sort(),
    ignored: [...new Set(inventory.ignored)].sort(),
  };
}

function pathsOverlap(left, right) {
  return left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
}

// Case folding and Unicode normalization are two independent filesystem properties, and each flag
// is Git's own statement about exactly one of them: NTFS folds case while comparing normalization
// forms exactly, and a case-sensitive macOS volume decomposes path names without folding case. So
// only the transform its flag enables may run — folding the other one too makes two genuinely
// distinct paths compare equal and reports a valid fast-forward as `behind-overlap`.
export function pathFold({ ignoreCase = false, precomposeUnicode = false } = {}) {
  const normalize = precomposeUnicode ? (value) => value.normalize('NFC') : (value) => value;
  return ignoreCase ? (value) => normalize(value).toLowerCase() : normalize;
}

export function computeOverlap(
  localPaths,
  incoming,
  { ignoreCase = false, precomposeUnicode = false } = {},
) {
  const fold = pathFold({ ignoreCase, precomposeUnicode });
  const incomingFolded = incoming.paths.map(fold);
  const overlapping = new Set(incoming.gitlinks);
  for (const localPath of localPaths) {
    const candidate = fold(stripDirectorySlash(localPath));
    if (incomingFolded.some((incomingPath) => pathsOverlap(candidate, incomingPath))) {
      overlapping.add(localPath);
    }
  }
  return [...overlapping].sort();
}

async function booleanConfig(root, key, runner) {
  const result = await git(runner, root, ['config', '--bool', '--get', key], {
    allowedStatus: [0, 1],
  });
  return result.status === 0 && asText(result.stdout).trim() === 'true';
}

// `core.ignorecase` marks a checkout whose filesystem folds the case of a path name;
// `core.precomposeunicode` marks one that hands back decomposed names Git precomposes before it
// compares them. Neither implies the other, so both are read and carried separately. Exported so
// that `plan-publication`'s base-move assessment folds its comparisons exactly as `computeOverlap`
// is folded here.
export async function pathFoldingConfig(root, runner) {
  return {
    ignoreCase: await booleanConfig(root, 'core.ignorecase', runner),
    precomposeUnicode: await booleanConfig(root, 'core.precomposeunicode', runner),
  };
}

async function overlapFor(root, fromOid, toOid, runner) {
  const incoming = await incomingChanges(root, fromOid, toOid, runner);
  const inventory = await statusInventory(root, runner, true);
  const local = localDirtyPaths(inventory);
  const folding = await pathFoldingConfig(root, runner);
  const overlappingPaths = computeOverlap([...local.dirty, ...local.ignored], incoming, folding);
  return { incoming, inventory, local, overlappingPaths, folding };
}

function idleFetch() {
  return { attempted: false, ok: null, stale: null, error: null, skipped: null };
}

function emptyUpstreamStatus(state, fields = {}) {
  return {
    state,
    branch: null,
    upstream: null,
    headOid: null,
    upstreamOid: null,
    mergeBaseOid: null,
    ahead: null,
    behind: null,
    incomingPaths: [],
    overlappingPaths: [],
    fetch: idleFetch(),
    ...fields,
  };
}

export async function upstreamStatus(input, options = {}) {
  requireObject(input);
  if (input.fetch !== undefined && typeof input.fetch !== 'boolean') {
    fail('INVALID_PAYLOAD', 'fetch must be a boolean', { field: 'fetch' });
  }
  const runner = options.runner;
  const context = await repositoryContext(input.root, runner);
  const root = context.root;
  const headOid = gitObjectId(context.headOid, 'HEAD');
  const branch = await currentBranch(root, runner);
  if (branch === null) return emptyUpstreamStatus('detached', { headOid });

  const remote = await gitConfigValue(root, `branch.${branch}.remote`, runner);
  const mergeRef = await gitConfigValue(root, `branch.${branch}.merge`, runner);
  if (remote === null || mergeRef === null) {
    return emptyUpstreamStatus('no-upstream', { branch, headOid });
  }

  const fetch = idleFetch();
  let fetchHeadOid = null;
  if (input.fetch === true && remote !== '.') {
    if (await fetchableUpstream(root, remote, mergeRef, runner)) {
      fetch.attempted = true;
      const outcome = await fetchUpstream(
        root,
        remote,
        mergeRef,
        runner,
        options.env ?? process.env,
      );
      fetch.ok = outcome.ok;
      fetch.error = outcome.error;
      if (fetch.ok) fetchHeadOid = await resolveCommit(root, 'FETCH_HEAD', runner);
    } else {
      // An option-like or malformed remote or merge ref is never fetched; the status still
      // classifies against whatever tracking ref Git already resolves.
      fetch.skipped = 'invalid-config';
    }
  }

  const tracking = await trackingRef(root, branch, runner);
  const upstreamOid = tracking === null ? null : await resolveCommit(root, tracking.ref, runner);
  // Staleness is the distance between the commit the fetch brought in and the tracking ref. With
  // no tracking ref there is nothing to compare, so it stays unknown rather than reporting a
  // successful fetch as stale.
  if (fetch.ok && tracking !== null) {
    fetch.stale = fetchHeadOid === null || fetchHeadOid !== upstreamOid;
  }
  if (upstreamOid === null) {
    // Two different situations end here. `branch.<name>.remote` and `branch.<name>.merge` name an
    // upstream that Git resolves to no tracking ref at all — a URL in place of a remote name, or a
    // fetch refspec that does not map the merge ref — which leaves the upstream untracked rather
    // than gone, and does not contradict a fetch that succeeded. A tracking ref that is known but
    // no longer resolves to a commit is the upstream actually being gone.
    return emptyUpstreamStatus(tracking === null ? 'untracked-upstream' : 'upstream-gone', {
      branch,
      upstream: tracking?.short ?? null,
      headOid,
      fetch,
    });
  }

  const counts = (
    await gitText(runner, root, [
      'rev-list',
      '--left-right',
      '--count',
      `${headOid}...${upstreamOid}`,
    ])
  ).split(/\s+/);
  const ahead = Number.parseInt(counts[0], 10);
  const behind = Number.parseInt(counts[1], 10);
  if (!Number.isInteger(ahead) || !Number.isInteger(behind)) {
    fail('COMMAND_FAILED', 'git returned invalid ahead/behind counts');
  }
  const mergeBaseResult = await git(runner, root, ['merge-base', headOid, upstreamOid], {
    allowedStatus: [0, 1],
  });
  const mergeBaseOid =
    mergeBaseResult.status === 0
      ? gitObjectId(asText(mergeBaseResult.stdout).trim(), 'merge base')
      : null;

  let incomingPaths = [];
  let overlappingPaths = [];
  if (behind > 0 && mergeBaseOid !== null) {
    const overlap = await overlapFor(root, mergeBaseOid, upstreamOid, runner);
    incomingPaths = overlap.incoming.paths;
    overlappingPaths = overlap.overlappingPaths;
  }

  let state;
  if (ahead === 0 && behind === 0) state = 'up-to-date';
  else if (behind === 0) state = 'ahead';
  else if (ahead > 0 || mergeBaseOid === null) state = 'diverged';
  else state = overlappingPaths.length === 0 ? 'behind' : 'behind-overlap';

  return {
    state,
    branch,
    upstream: tracking.short,
    headOid,
    upstreamOid,
    mergeBaseOid,
    ahead,
    behind,
    incomingPaths,
    overlappingPaths,
    fetch,
  };
}

function parentDirectory(repoPath) {
  const slash = repoPath.lastIndexOf('/');
  return slash === -1 ? '' : repoPath.slice(0, slash);
}

// Every directory a fast-forward can write into: the parent of each incoming path and all of its
// ancestors, the repository root (`''`) included.
function incomingDirectories(incomingPaths, fold) {
  const directories = new Set();
  for (const incomingPath of incomingPaths) {
    let current = parentDirectory(fold(incomingPath));
    while (!directories.has(current)) {
      directories.add(current);
      if (current === '') break;
      current = parentDirectory(current);
    }
  }
  return directories;
}

// A fast-forward only writes incoming paths and creates or removes their parent directories, so
// only local entries that live directly in one of those directories can be touched by it. Every
// other dirty, untracked or ignored entry (for example a dependency tree elsewhere) is out of scope
// and never read.
export function snapshotScope(
  local,
  incomingPaths,
  { ignoreCase = false, precomposeUnicode = false } = {},
) {
  const fold = pathFold({ ignoreCase, precomposeUnicode });
  const directories = incomingDirectories(incomingPaths, fold);
  const inScope = (repoPath) => directories.has(parentDirectory(fold(repoPath)));
  return {
    dirty: local.dirty.filter(inScope),
    ignored: [...new Set(local.ignored.map(stripDirectorySlash))].filter(inScope).sort(),
  };
}

function entryType(stats) {
  if (stats.isSymbolicLink()) return 'symlink';
  if (stats.isFile()) return 'file';
  if (stats.isDirectory()) return 'directory';
  return 'other';
}

// Dirty and untracked entries are compared by content and mode. Ignored entries are compared by
// the lstat metadata of the listed entry only, without descending into an ignored directory.
async function snapshotFilesystemEntry(root, repoPath, { metadataOnly }) {
  const absolutePath = path.join(root, ...repoPath.split('/'));
  const stats = await safeLstat(absolutePath);
  if (stats === null) return 'absent';
  if (metadataOnly) {
    return `stat:${entryType(stats)}:${stats.mode}:${stats.size}:${stats.mtimeMs}:${stats.ino}`;
  }
  if (stats.isSymbolicLink()) {
    return `symlink:${sha256(Buffer.from(await readlink(absolutePath), 'utf8'))}`;
  }
  if (stats.isFile()) {
    const mode = stats.mode & 0o111 ? '100755' : '100644';
    return `file:${mode}:${sha256(await readFile(absolutePath))}`;
  }
  if (stats.isDirectory()) return 'directory';
  return `other:${stats.mode}`;
}

async function indexSnapshot(root, repoPaths, runner) {
  const wanted = new Set(repoPaths);
  const result = await git(runner, root, ['ls-files', '--stage', '-z']);
  const entries = new Map(repoPaths.map((repoPath) => [repoPath, []]));
  for (const record of asText(result.stdout).split('\0').filter(Boolean)) {
    const tab = record.indexOf('\t');
    if (tab === -1) fail('COMMAND_FAILED', 'git returned an invalid index entry');
    const repoPath = record.slice(tab + 1);
    if (wanted.has(repoPath)) entries.get(repoPath).push(record.slice(0, tab));
  }
  return new Map([...entries].map(([repoPath, stages]) => [repoPath, stages.sort().join('|')]));
}

// Index and working-tree state of every in-scope dirty and ignored path, captured before the merge
// and compared after it to prove the fast-forward left that local state untouched.
async function localStateSnapshot(root, scope, runner) {
  const worktree = new Map();
  for (const repoPath of scope.dirty) {
    await rejectSymlinkParents(root, repoPath);
    worktree.set(repoPath, await snapshotFilesystemEntry(root, repoPath, { metadataOnly: false }));
  }
  for (const repoPath of scope.ignored) {
    await rejectSymlinkParents(root, repoPath);
    worktree.set(repoPath, await snapshotFilesystemEntry(root, repoPath, { metadataOnly: true }));
  }
  const index = await indexSnapshot(root, [...scope.dirty, ...scope.ignored], runner);
  return { worktree, index };
}

function snapshotDifferences(before, after) {
  const differing = new Set();
  for (const kind of ['worktree', 'index']) {
    for (const [repoPath, state] of before[kind]) {
      if (after[kind].get(repoPath) !== state) differing.add(repoPath);
    }
    for (const repoPath of after[kind].keys()) {
      if (!before[kind].has(repoPath)) differing.add(repoPath);
    }
  }
  return [...differing].sort();
}

// Anything that fails before the merge runs cannot have changed the checkout. An unexpected
// exception (for example from the process runner) becomes a COMMAND_FAILED that says so.
function withNoMutation(error) {
  if (!(error instanceof DeliverySelectionError)) {
    return new DeliverySelectionError('COMMAND_FAILED', 'fast-forward precheck failed', {
      mutationMayHaveSucceeded: false,
      cause: error?.code ?? null,
    });
  }
  if (error.details?.mutationMayHaveSucceeded !== true) {
    error.details = { ...error.details, mutationMayHaveSucceeded: false };
  }
  return error;
}

async function fastForwardPrecheck(input, runner) {
  requireObject(input);
  const expectedBranch = requireString(input.expectedBranch, 'expectedBranch');
  const expectedHeadOid = requireObjectId(input.expectedHeadOid, 'expectedHeadOid');
  const expectedUpstreamOid = requireObjectId(input.expectedUpstreamOid, 'expectedUpstreamOid');
  const context = await repositoryContext(input.root, runner);
  const root = context.root;
  const branch = await currentBranch(root, runner);
  if (branch !== expectedBranch) {
    fail('SOURCE_DRIFT', 'source branch changed after the upstream status was read', {
      expected: expectedBranch,
      actual: branch,
    });
  }
  if (context.headOid !== expectedHeadOid) {
    fail('SOURCE_DRIFT', 'source HEAD changed after the upstream status was read', {
      expected: expectedHeadOid,
      actual: context.headOid,
    });
  }
  const upstreamOid = await resolveCommit(root, expectedUpstreamOid, runner);
  if (upstreamOid !== expectedUpstreamOid) {
    fail('SOURCE_DRIFT', 'expected upstream commit does not resolve to a commit', {
      expected: expectedUpstreamOid,
      actual: upstreamOid,
    });
  }
  const ancestor = await git(
    runner,
    root,
    ['merge-base', '--is-ancestor', context.headOid, expectedUpstreamOid],
    { allowedStatus: [0, 1] },
  );
  if (ancestor.status !== 0) {
    fail('SOURCE_DRIFT', 'source HEAD is not an ancestor of the expected upstream commit', {
      headOid: context.headOid,
      upstreamOid: expectedUpstreamOid,
    });
  }
  const overlap = await overlapFor(root, context.headOid, expectedUpstreamOid, runner);
  if (overlap.overlappingPaths.length !== 0) {
    fail('SOURCE_DRIFT', 'local paths overlap the incoming upstream change', {
      overlappingPaths: overlap.overlappingPaths,
    });
  }
  return { root, branch, headOid: context.headOid, upstreamOid: expectedUpstreamOid, overlap };
}

export async function fastForwardUpstream(input, options = {}) {
  const runner = options.runner;
  let precheck;
  let scope;
  let before;
  try {
    precheck = await fastForwardPrecheck(input, runner);
    if (options.apply === true) {
      scope = snapshotScope(
        precheck.overlap.local,
        precheck.overlap.incoming.paths,
        precheck.overlap.folding,
      );
      before = await localStateSnapshot(precheck.root, scope, runner);
    }
  } catch (error) {
    throw withNoMutation(error);
  }
  const preview = {
    branch: precheck.branch,
    fromOid: precheck.headOid,
    toOid: precheck.upstreamOid,
    incomingPaths: precheck.overlap.incoming.paths,
    hooksSkipped: true,
  };
  if (options.apply !== true) return { ...preview, applied: false };

  const { root } = precheck;
  const mergeResult = await Promise.resolve()
    .then(() =>
      runner({
        executable: 'git',
        args: [
          '-C',
          root,
          ...HOOKS_DISABLED,
          'merge',
          '--ff-only',
          '--no-overwrite-ignore',
          '--no-autostash',
          '--quiet',
          precheck.upstreamOid,
        ],
      }),
    )
    .catch((error) => ({ status: null, error }));

  let newHeadOid = null;
  let differingPaths = null;
  try {
    newHeadOid = gitObjectId(await gitText(runner, root, ['rev-parse', 'HEAD']), 'HEAD');
    const after = await localStateSnapshot(root, scope, runner);
    differingPaths = snapshotDifferences(before, after);
    const mergeSucceeded = !mergeResult?.error && mergeResult?.status === 0;
    if (!mergeSucceeded) {
      const inventoryAfter = await statusInventory(root, runner, true);
      const dirtyAfter = localDirtyPaths(inventoryAfter).dirty;
      const dirtyBefore = precheck.overlap.local.dirty;
      const untouched =
        newHeadOid === precheck.headOid &&
        differingPaths.length === 0 &&
        dirtyAfter.length === dirtyBefore.length &&
        dirtyAfter.every((repoPath, index) => repoPath === dirtyBefore[index]);
      fail('COMMAND_FAILED', 'git refused the fast-forward', {
        status: mergeResult?.status ?? null,
        code: mergeResult?.error?.code,
        stderr: diagnosticText(mergeResult?.stderr),
        mutationMayHaveSucceeded: !untouched,
        oldHeadOid: precheck.headOid,
        newHeadOid,
        differingPaths,
      });
    }
    const branchAfter = await currentBranch(root, runner);
    if (
      newHeadOid !== precheck.upstreamOid ||
      branchAfter !== precheck.branch ||
      differingPaths.length !== 0
    ) {
      fail('COMMAND_FAILED', 'fast-forward result does not match the expected source state', {
        mutationMayHaveSucceeded: true,
        oldHeadOid: precheck.headOid,
        newHeadOid,
        expectedHeadOid: precheck.upstreamOid,
        branch: branchAfter,
        differingPaths,
      });
    }
  } catch (error) {
    if (error instanceof DeliverySelectionError && 'mutationMayHaveSucceeded' in error.details) {
      throw error;
    }
    fail('COMMAND_FAILED', 'fast-forward outcome could not be verified', {
      mutationMayHaveSucceeded: true,
      oldHeadOid: precheck.headOid,
      newHeadOid,
      differingPaths,
      cause: error instanceof DeliverySelectionError ? error.code : (error?.code ?? null),
    });
  }
  return {
    ...preview,
    applied: true,
    newHeadOid,
    verifiedPathCount: before.worktree.size,
  };
}

const ORIGIN_TRACKING_PREFIX = 'refs/remotes/origin/';

const BASE_UNRESOLVED_MESSAGE = 'baseRef does not resolve to a commit under refs/remotes/origin/';

function baseUnresolved(baseRef, reason) {
  fail('BASE_UNRESOLVED', BASE_UNRESOLVED_MESSAGE, { baseRef, reason });
}

// Every object and history read of the committed range runs with `--no-replace-objects`: the
// base peel `rev-parse --verify -q <ref>^{commit}`, `rev-list`, `cat-file`, `diff-tree`,
// `merge-base`, and `ls-tree`. A `refs/replace/*` object or a `git replace --graft` changes what
// these reads report, while `git push` still sends the real objects,
// so only the real history is the range that a push publishes. The option stays after `-C <root>`,
// where `scopedGitRunner` expects the root. A `.git/info/grafts` file and a shallow boundary are
// not replace objects; they stay visible to the read and make that push fail instead.
async function historyGit(runner, root, args, options = {}) {
  return await git(runner, root, ['--no-replace-objects', ...args], options);
}

// Reads one exact ref and, for a symbolic ref, its target. `%(symref)` is the fully resolved
// target: Git follows every link of a chain and names the final non-symbolic ref, and a dangling
// symbolic ref is skipped as broken. A `for-each-ref` pattern also matches every ref below it, so
// only the row whose refname equals the ref counts.
async function exactRef(root, ref, runner) {
  const result = await git(runner, root, ['for-each-ref', '--format=%(refname)%00%(symref)', ref]);
  for (const line of asText(result.stdout).split('\n')) {
    const [refname, symref] = line.split('\0');
    if (refname === ref) return { ref: refname, symref: symref || null };
  }
  return null;
}

// Resolves `origin/<branch>` or `refs/remotes/origin/<branch>` to its full remote-tracking ref
// without fetching. A short name is only ever looked up below `refs/remotes/`, so a local branch
// or tag named like it cannot shadow the tracking ref. A symbolic ref such as `origin/HEAD`
// resolves to the final ref of its chain, which has to stay under `refs/remotes/origin/` as well;
// the second lookup only confirms that this ref exists and is not symbolic itself.
async function resolveOriginBase(root, baseRef, runner) {
  if (baseRef.startsWith('-')) baseUnresolved(baseRef, 'option-like');
  if (/[\0-\x20\x7f]/.test(baseRef)) baseUnresolved(baseRef, 'malformed');
  const candidate = baseRef.startsWith('refs/') ? baseRef : `refs/remotes/${baseRef}`;
  if (!candidate.startsWith(ORIGIN_TRACKING_PREFIX)) baseUnresolved(baseRef, 'not-origin');
  // `check-ref-format` turns away revision syntax (`~`, `^`, `:`, `@{`) and glob characters, so
  // the value can only name one ref.
  const format = await git(runner, root, ['check-ref-format', candidate], {
    allowedStatus: [0, 1],
  });
  if (format.status !== 0) baseUnresolved(baseRef, 'malformed');
  const found = await exactRef(root, candidate, runner);
  if (found === null) baseUnresolved(baseRef, 'missing');
  let fullRef = found.ref;
  if (found.symref !== null) {
    if (!found.symref.startsWith(ORIGIN_TRACKING_PREFIX)) baseUnresolved(baseRef, 'not-origin');
    const target = await exactRef(root, found.symref, runner);
    if (target === null || target.symref !== null) baseUnresolved(baseRef, 'missing');
    fullRef = target.ref;
  }
  const peeled = await historyGit(
    runner,
    root,
    ['rev-parse', '--verify', '-q', `${fullRef}^{commit}`],
    { allowedStatus: [0, 1, 128] },
  );
  const baseOid = asText(peeled.stdout).trim();
  if (peeled.status !== 0 || !OBJECT_ID.test(baseOid)) baseUnresolved(baseRef, 'not-a-commit');
  return { ref: fullRef, branch: fullRef.slice(ORIGIN_TRACKING_PREFIX.length), oid: baseOid };
}

function requireKnownOids(value) {
  requireArray(value, 'knownOids');
  // Duplicates are accepted: the list is a membership set, never a count.
  return new Set(value.map((oid, index) => requireObjectId(oid, `knownOids[${index}]`)));
}

// `<baseOid>..<headOid>`, oldest first, each commit with its full parent list.
async function rangeCommits(root, baseOid, headOid, runner) {
  const result = await historyGit(runner, root, [
    'rev-list',
    '--reverse',
    '--topo-order',
    '--parents',
    `${baseOid}..${headOid}`,
  ]);
  const output = asText(result.stdout).trim();
  if (output === '') return [];
  return output.split('\n').map((line) => {
    const [oid, ...parents] = line
      .split(' ')
      .map((value, index) => gitObjectId(value, index === 0 ? 'range commit' : 'parent'));
    return { oid, parents };
  });
}

// Git's whitespace for blank lines and trailing blanks: space, tab, line feed, carriage return.
const GIT_BLANK_LINE = /^[ \t\r]*$/;
const GIT_TRAILING_BLANKS = /[ \t\r]+$/;

function decodeCommitMessage(bytes, encoding) {
  // Git stores the message in the `encoding` header's charset and treats a missing header as
  // UTF-8. Decoding follows the WHATWG `TextDecoder` label table, not Git's iconv: it reads
  // ISO-8859-1, latin1, and US-ASCII as windows-1252, for example. A label TextDecoder does not
  // know falls back to UTF-8; a byte-order mark stays text.
  try {
    return new TextDecoder(encoding ?? 'utf-8', { ignoreBOM: true }).decode(bytes);
  } catch {
    return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
  }
}

// The subject, a display aid shaped like `git log --format=%s` but not a byte-exact copy of it:
// the message decoded by its `encoding` header, leading blank lines skipped, then every line of
// the first paragraph without its trailing blanks, joined by single spaces. The text ends at the
// first NUL, as Git reads the message as a C string. Decoding follows the WHATWG `TextDecoder`
// (see `decodeCommitMessage`), so the result can differ from `%s`: Git cuts at the first NUL
// before it decodes (a UTF-16LE message, say) and converts with iconv, and an invalid byte becomes
// U+FFFD here. Callers only display it. The header ends at the first empty line; continuation
// lines of a multi-line header such as `gpgsig` or `mergetag` start with a space, so they never
// hold an empty line or an `encoding` header of their own.
function commitSubject(content) {
  const headerEnd = content.indexOf('\n\n');
  if (headerEnd === -1) return '';
  const encoding = content
    .subarray(0, headerEnd)
    .toString('latin1')
    .split('\n')
    .find((line) => line.startsWith('encoding '))
    ?.slice('encoding '.length);
  const lines = decodeCommitMessage(content.subarray(headerEnd + 2), encoding)
    .split('\0', 1)[0]
    .split('\n');
  let index = 0;
  while (index < lines.length && GIT_BLANK_LINE.test(lines[index])) index += 1;
  const subject = [];
  for (; index < lines.length && !GIT_BLANK_LINE.test(lines[index]); index += 1) {
    subject.push(lines[index].replace(GIT_TRAILING_BLANKS, ''));
  }
  return subject.join(' ');
}

// The subject of every commit, read from the raw commit objects so that no log configuration
// such as `log.showSignature` can add output. `cat-file --batch` frames each object with its
// byte size.
async function commitSubjects(root, oids, runner) {
  const result = await historyGit(runner, root, ['cat-file', '--batch'], {
    stdin: `${oids.join('\n')}\n`,
  });
  const output = asBuffer(result.stdout);
  const subjects = new Map();
  let offset = 0;
  for (const oid of oids) {
    const headerEnd = output.indexOf(0x0a, offset);
    const header = headerEnd === -1 ? '' : output.subarray(offset, headerEnd).toString('utf8');
    const [printedOid, type, sizeText] = header.split(' ');
    const size = Number.parseInt(sizeText, 10);
    const end = headerEnd + 1 + size;
    if (printedOid !== oid || type !== 'commit' || !Number.isInteger(size) || end > output.length) {
      fail('COMMAND_FAILED', 'git returned an invalid commit object', { oid });
    }
    subjects.set(oid, commitSubject(output.subarray(headerEnd + 1, end)));
    offset = end + 1;
  }
  return subjects;
}

const DIFF_TREE_OPTIONS = ['-r', '-z', '--no-renames', '--ignore-submodules=none'];

// The paths every commit changed, from one `diff-tree --stdin` call: a `<commit> <first-parent>`
// line compares a commit, a merge included, with its first parent alone, and a lone `<commit>`
// line compares a root commit with the empty tree (`--root`). Rename detection stays off so both
// endpoints of a rename count. The output is a NUL-terminated commit id followed by the raw
// `:<metadata>` and path record pairs of that commit; a commit that changed nothing prints no id.
async function commitPaths(root, commits, runner) {
  const result = await historyGit(
    runner,
    root,
    ['diff-tree', '--stdin', '--root', ...DIFF_TREE_OPTIONS],
    {
      stdin: commits
        .map((commit) =>
          commit.parents.length === 0 ? `${commit.oid}\n` : `${commit.oid} ${commit.parents[0]}\n`,
        )
        .join(''),
    },
  );
  const changed = new Map(commits.map((commit) => [commit.oid, new Set()]));
  const records = asText(result.stdout).split('\0');
  if (records.at(-1) === '') records.pop();
  let current = null;
  for (let index = 0; index < records.length; index += 1) {
    if (records[index].startsWith(':')) {
      index += 1;
      if (current === null || index === records.length) {
        fail('COMMAND_FAILED', 'git returned an invalid raw diff record');
      }
      current.add(records[index]);
    } else {
      current = changed.get(records[index]) ?? null;
      if (current === null) fail('COMMAND_FAILED', 'git returned an unexpected commit id');
    }
  }
  return new Map([...changed].map(([oid, paths]) => [oid, [...paths].sort()]));
}

// Paths of the whole range, from the merge base of base and head like `git diff base...head`.
// Without a merge base every path of the head tree is part of the range.
async function rangePaths(root, baseOid, headOid, runner) {
  const mergeBase = await historyGit(runner, root, ['merge-base', baseOid, headOid], {
    allowedStatus: [0, 1],
  });
  if (mergeBase.status === 0) {
    const mergeBaseOid = gitObjectId(asText(mergeBase.stdout).trim(), 'merge base');
    const diff = await historyGit(runner, root, [
      'diff-tree',
      ...DIFF_TREE_OPTIONS,
      '--no-commit-id',
      mergeBaseOid,
      headOid,
    ]);
    return [...new Set(parseDiffTreeRaw(diff.stdout).map((change) => change.path))].sort();
  }
  const tree = await historyGit(runner, root, [
    'ls-tree',
    '-r',
    '-z',
    '--name-only',
    '--full-tree',
    headOid,
  ]);
  const paths = asText(tree.stdout).split('\0');
  if (paths.at(-1) === '') paths.pop();
  return [...new Set(paths)].sort();
}

// Read-only: lists the commits the attached branch holds beyond an `origin` remote-tracking base.
// It never fetches and writes no ref, configuration, index, or worktree state.
export async function committedRange(input, options = {}) {
  exactKeys(input, ['root', 'baseRef', 'baseBranch', 'knownOids'], 'input');
  const baseRefInput = requireString(input.baseRef, 'baseRef');
  const baseBranch = requireString(input.baseBranch, 'baseBranch');
  const knownOids = requireKnownOids(input.knownOids);
  const runner = options.runner;
  const context = await repositoryContext(input.root, runner);
  const root = context.root;
  const headOid = gitObjectId(context.headOid, 'HEAD');
  const branch = await currentBranch(root, runner);
  if (branch === null) {
    fail('DETACHED_HEAD', 'HEAD is not attached to a branch', { headOid });
  }
  const base = await resolveOriginBase(root, baseRefInput, runner);
  if (branch === baseBranch || branch === base.branch) {
    fail('HEAD_IS_BASE', 'the current branch is the base branch', {
      branch,
      baseBranch,
      baseRef: base.ref,
    });
  }

  const range = await rangeCommits(root, base.oid, headOid, runner);
  const subjects =
    range.length === 0
      ? new Map()
      : await commitSubjects(
          root,
          range.map((c) => c.oid),
          runner,
        );
  const paths = range.length === 0 ? new Map() : await commitPaths(root, range, runner);
  const commits = range.map((commit) => ({
    oid: commit.oid,
    parents: commit.parents,
    subject: subjects.get(commit.oid),
    paths: paths.get(commit.oid),
  }));
  return {
    branch,
    headOid,
    baseRef: base.ref,
    baseOid: base.oid,
    commits,
    paths: commits.length === 0 ? [] : await rangePaths(root, base.oid, headOid, runner),
    // A merge brings in commits whose content nobody reviewed as session work, so it is foreign
    // even when the caller knows its object id.
    foreignOids: commits
      .filter((commit) => !knownOids.has(commit.oid) || commit.parents.length > 1)
      .map((commit) => commit.oid),
  };
}

// Every reason `publication-preflight` can return, in the fixed order it reports them.
export const PUBLICATION_PREFLIGHT_REASONS = Object.freeze([
  'head-is-source-branch',
  'head-is-base',
  'host-policy-restricted',
  'helper-probe-failed',
  'pull-request-create-unsupported',
  'host-tool-not-supported-by-pr',
  'host-tool-no-explicit-head',
  'host-tool-bound-to-other-branch',
  'host-thread-launch-unavailable',
  'host-thread-read-back-unavailable',
]);

const HOST_POLICIES = Object.freeze(['unrestricted', 'restricted']);

function optionalBranchName(value, label) {
  if (value === null) return null;
  return requireString(value, label);
}

function publicationProbe(value, hostPolicy) {
  if (value === null) {
    if (hostPolicy !== 'restricted') {
      fail('INVALID_PAYLOAD', 'writer.probe may be null only with hostPolicy restricted', {
        field: 'writer.probe',
      });
    }
    return null;
  }
  requireObject(value, 'writer.probe');
  if (typeof value.ok !== 'boolean') {
    fail('INVALID_PAYLOAD', 'writer.probe.ok must be a boolean', { field: 'writer.probe.ok' });
  }
  // A failed helper call carries its stable error code; a successful one carries none.
  exactKeys(
    value,
    value.ok ? ['ok', 'pullRequestCreate'] : ['ok', 'code', 'pullRequestCreate'],
    'writer.probe',
  );
  if (![true, false, null].includes(value.pullRequestCreate)) {
    fail('INVALID_PAYLOAD', 'writer.probe.pullRequestCreate must be true, false or null', {
      field: 'writer.probe.pullRequestCreate',
    });
  }
  return {
    ok: value.ok,
    code: value.ok ? null : requireString(value.code, 'writer.probe.code'),
    pullRequestCreate: value.pullRequestCreate,
  };
}

function publicationWriter(value, hostPolicy) {
  requireObject(value, 'writer');
  if (value.kind === 'provider-helper') {
    exactKeys(value, ['kind', 'probe'], 'writer');
    return { kind: value.kind, probe: publicationProbe(value.probe, hostPolicy) };
  }
  if (value.kind === 'host-tool') {
    exactKeys(value, ['kind', 'name', 'explicitHead', 'boundBranch'], 'writer');
    if (typeof value.explicitHead !== 'boolean') {
      fail('INVALID_PAYLOAD', 'writer.explicitHead must be a boolean', {
        field: 'writer.explicitHead',
      });
    }
    return {
      kind: value.kind,
      name: requireString(value.name, 'writer.name'),
      explicitHead: value.explicitHead,
      boundBranch: optionalBranchName(value.boundBranch, 'writer.boundBranch'),
    };
  }
  if (value.kind === 'host-thread') {
    exactKeys(
      value,
      ['kind', 'writerName', 'launcherName', 'bindsExistingWorktree', 'readBackAvailable'],
      'writer',
    );
    // A publication thread is the transport a restricted host allows; elsewhere the helper is.
    if (hostPolicy !== 'restricted') {
      fail('INVALID_PAYLOAD', 'writer.kind host-thread requires hostPolicy restricted', {
        field: 'writer.kind',
      });
    }
    for (const field of ['bindsExistingWorktree', 'readBackAvailable']) {
      if (typeof value[field] !== 'boolean') {
        fail('INVALID_PAYLOAD', `writer.${field} must be a boolean`, { field: `writer.${field}` });
      }
    }
    // The names are report-only; they never change the classification.
    return {
      kind: value.kind,
      writerName: requireString(value.writerName, 'writer.writerName'),
      launcherName: requireString(value.launcherName, 'writer.launcherName'),
      bindsExistingWorktree: value.bindsExistingWorktree,
      readBackAvailable: value.readBackAvailable,
    };
  }
  fail('INVALID_PAYLOAD', 'writer.kind must be provider-helper, host-tool or host-thread', {
    field: 'writer.kind',
  });
}

// Classifies the pull-request writer the orchestrator observed. It is pure: no runner, no Git, no
// state. The provider helper that `pr` uses opens a pull request with an explicit head, so every
// host-tool writer is unsupported. A host-thread writer is admitted when it can bind a new thread
// to the delivery worktree and read the result back; `host-policy-restricted` never applies to it,
// because it is the transport the restricted host allows. Without `head` and `base` the scope is
// `writer`, and the head-dependent reasons are not evaluated.
export function publicationPreflight(input) {
  requireObject(input, 'input');
  const pair = Object.hasOwn(input, 'head') || Object.hasOwn(input, 'base');
  exactKeys(
    input,
    pair ? ['hostPolicy', 'writer', 'source', 'head', 'base'] : ['hostPolicy', 'writer', 'source'],
    'input',
  );
  if (!HOST_POLICIES.includes(input.hostPolicy)) {
    fail('INVALID_PAYLOAD', 'hostPolicy must be unrestricted or restricted', {
      field: 'hostPolicy',
    });
  }
  const hostPolicy = input.hostPolicy;
  const writer = publicationWriter(input.writer, hostPolicy);
  exactKeys(input.source, ['branch'], 'source');
  const sourceBranch = optionalBranchName(input.source.branch, 'source.branch');
  const head = pair ? requireString(input.head, 'head') : null;
  const base = pair ? requireString(input.base, 'base') : null;

  const helper = writer.kind === 'provider-helper' ? writer : null;
  const tool = writer.kind === 'host-tool' ? writer : null;
  const thread = writer.kind === 'host-thread' ? writer : null;
  const applies = {
    'head-is-source-branch': pair && sourceBranch !== null && head === sourceBranch,
    'head-is-base': pair && head === base,
    'host-policy-restricted': hostPolicy === 'restricted' && thread === null,
    'helper-probe-failed': helper?.probe?.ok === false,
    'pull-request-create-unsupported': helper?.probe?.pullRequestCreate === false,
    'host-tool-not-supported-by-pr': tool !== null,
    'host-tool-no-explicit-head': tool !== null && !tool.explicitHead,
    'host-tool-bound-to-other-branch':
      pair && tool !== null && tool.boundBranch !== null && tool.boundBranch !== head,
    'host-thread-launch-unavailable': thread !== null && !thread.bindsExistingWorktree,
    'host-thread-read-back-unavailable': thread !== null && !thread.readBackAvailable,
  };
  const reasons = PUBLICATION_PREFLIGHT_REASONS.filter((reason) => applies[reason]);
  const supported = reasons.length === 0;
  return {
    status: supported ? 'supported' : 'unsupported',
    scope: pair ? 'pair' : 'writer',
    head,
    base,
    writer: writer.kind,
    hostPolicy,
    reasons,
    // The stable helper error code behind `helper-probe-failed`, else null.
    probeCode: applies['helper-probe-failed'] ? helper.probe.code : null,
    // How `pr` publishes a supported result; null when unsupported.
    transport: supported ? (thread === null ? 'provider-helper' : 'host-thread') : null,
  };
}

export async function executeOperation(operation, input = {}, options = {}) {
  try {
    if (!DELIVERY_SELECTION_OPERATIONS.includes(operation)) {
      fail('INVALID_PAYLOAD', `unknown operation: ${operation}`, { operation });
    }
    let data;
    if (operation === 'inventory') data = await inventoryRepository(input, options);
    else if (operation === 'bind-manifest') data = await bindSelectionManifest(input, options);
    else if (operation === 'verify-source') data = await verifySourceManifest(input, options);
    else if (operation === 'transfer') data = await transferSelection(input, options);
    else if (operation === 'upstream-status') data = await upstreamStatus(input, options);
    else if (operation === 'fast-forward') data = await fastForwardUpstream(input, options);
    else if (operation === 'committed-range') data = await committedRange(input, options);
    else if (operation === 'publication-preflight') data = publicationPreflight(input);
    else data = await reconcileDelivery(input, options);
    return { ok: true, operation, data, dryRun: isDryRun(operation, options.apply) };
  } catch (error) {
    return errorEnvelope(operation, error, isDryRun(operation, options.apply));
  }
}

export function isDryRun(operation, apply) {
  return DELIVERY_SELECTION_DRY_RUN_OPERATIONS.includes(operation) && apply !== true;
}

function redactDetails(value) {
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return '[redacted bytes]';
  if (Array.isArray(value)) return value.map(redactDetails);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [
        key,
        /content|bytes|secret|token|password/i.test(key) ? '[redacted]' : redactDetails(nested),
      ]),
    );
  }
  return value;
}

export function errorEnvelope(operation, error, dryRun = false) {
  const normalized =
    error instanceof DeliverySelectionError
      ? error
      : new DeliverySelectionError(
          'COMMAND_FAILED',
          error?.message ?? 'unexpected delivery-selection failure',
        );
  return {
    ok: false,
    operation: operation ?? null,
    data: null,
    dryRun,
    error: {
      code: normalized.code,
      message: normalized.message,
      details: redactDetails(normalized.details),
      exitCode: normalized.exitCode,
    },
  };
}
