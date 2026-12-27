// Visible activation evidence. Callers supply the layout's confined paths and resolve the target
// branch policy. The activation proof reads Git objects only.
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { devNull, tmpdir } from 'node:os';
import path from 'node:path';
import { canonicalJson } from './canonical-json-core.mjs';
import { asBuffer, gitBaseEnv, runGit } from './runtime-state-guard.mjs';

export const ACTIVATION_RECORD_BASENAME = 'activation-record.md';
export const ACTIVATION_RECORD_LIMITS = Object.freeze({ bytes: 128 * 1024, entries: 1024 });

const HEADER = '# Effective Flow activation record\n\n| Field | Value |\n| --- | --- |\n';
const FIELDS = [
  'schema',
  'structureVersion',
  'route',
  'target',
  'objectFormat',
  'view',
  'withheld',
];
const ROUTES = ['pr', 'local-merge'];
const FORMATS = { sha1: 40, sha256: 64 };
const ABSENT = 'absent';
const READ_TIMEOUT_MS = 3900; // Leave the shared runner its one-second kill grace.
const MAX_GIT_OUTPUT = 2 * 1024 * 1024;
const FETCH_HINT = 'fetch, or merge the migration';
const HISTORY_HINT = 'fetch, or unshallow';
const REBUILD_HINT = 're-stamp or rebuild';
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export class ActivationRecordError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ActivationRecordError';
    this.code = 'INVALID_ACTIVATION_RECORD';
  }
}

function requireRecord(condition, message) {
  if (!condition) throw new ActivationRecordError(message);
}

function exactFields(value, keys) {
  return (
    value !== null &&
    typeof value === 'object' &&
    Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function validText(value, { multiline = false } = {}) {
  return (
    typeof value === 'string' &&
    value.length <= ACTIVATION_RECORD_LIMITS.bytes &&
    value.isWellFormed() &&
    !(multiline ? /[\x00-\x08\x0b-\x1f\x7f]/u : /[\x00-\x08\x0a-\x1f\x7f]/u).test(value)
  );
}

function digestMatches(width, value) {
  return typeof value === 'string' && value.length === width && !/[^a-f0-9]/u.test(value);
}

function isRelativePath(value) {
  return (
    validText(value) &&
    Buffer.byteLength(value) <= 1024 &&
    !/[\\:\t]/u.test(value) &&
    value
      .split('/')
      .every((part) => part && part !== '.' && part !== '..' && !/^\.git$/i.test(part))
  );
}

// Confinement is a trusted layout input: directory descendants and exact file exceptions.
function confinementPredicate(confinement) {
  const { directories, files } = confinement ?? {};
  requireRecord(
    Array.isArray(directories) &&
      Array.isArray(files) &&
      directories.every(isRelativePath) &&
      files.every(isRelativePath),
    'Invalid activation record confinement',
  );
  const exact = new Set(files);
  return (relative) =>
    isRelativePath(relative) &&
    (exact.has(relative) || directories.some((directory) => relative.startsWith(directory + '/')));
}

function recordPolicy({ recordPath, confinement } = {}) {
  const permits = confinementPredicate(confinement);
  requireRecord(
    permits(recordPath) && path.posix.basename(recordPath) === ACTIVATION_RECORD_BASENAME,
    'Activation record path is outside the configured layout or has the wrong basename',
  );
  return { recordPath, permits };
}

function overlaps(left, right) {
  return left === right || left.startsWith(right + '/') || right.startsWith(left + '/');
}

function validateFiles(files, format, { recordPath, permits }) {
  const paths = new Set();
  for (const file of files) {
    requireRecord(
      exactFields(file, ['path', 'blob']) &&
        permits(file.path) &&
        !overlaps(recordPath, file.path) &&
        !paths.has(file.path) &&
        (file.blob === ABSENT || digestMatches(FORMATS[format], file.blob)),
      'Invalid, duplicate or unconfined activation file entry',
    );
    paths.add(file.path);
  }
  for (const relative of paths) {
    for (
      let parent = path.posix.dirname(relative);
      parent !== '.';
      parent = path.posix.dirname(parent)
    ) {
      requireRecord(!paths.has(parent), 'Activation file entries overlap');
    }
  }
}

function validateDecisions(decisions) {
  const ids = new Set();
  for (const item of decisions) {
    requireRecord(
      exactFields(item, ['id', 'decision', 'detail']) &&
        validText(item.id) &&
        item.id.trim() === item.id &&
        item.id !== '' &&
        !ids.has(item.id) &&
        ['accept', 'reject', 'close', 'keep'].includes(item.decision) &&
        validText(item.detail, { multiline: true }),
      'Invalid or duplicate activation decision',
    );
    ids.add(item.id);
  }
}

function compare(left, right) {
  return left < right ? -1 : Number(left > right);
}

function normalizeCandidate(candidate, policy) {
  requireRecord(
    exactFields(candidate, [...FIELDS, 'files', 'decisions', 'details']) &&
      candidate.schema === 1 &&
      candidate.structureVersion === 2 &&
      ROUTES.includes(candidate.route) &&
      validText(candidate.target) &&
      candidate.target.trim() === candidate.target &&
      candidate.target !== '' &&
      typeof candidate.objectFormat === 'string' &&
      Object.hasOwn(FORMATS, candidate.objectFormat) &&
      validText(candidate.view, { multiline: true }) &&
      candidate.view.trim() !== '' &&
      candidate.view.split('\n').length <= 40,
    'Invalid activation record metadata or approval view',
  );
  const { files, decisions, details, withheld } = candidate;
  requireRecord(
    [files, decisions, details].every(Array.isArray) &&
      files.length > 0 &&
      files.length + decisions.length + details.length <= ACTIVATION_RECORD_LIMITS.entries,
    'Invalid activation record entry count',
  );
  requireRecord(
    withheld === null ||
      (exactFields(withheld, ['count', 'saltedDigest']) &&
        Number.isSafeInteger(withheld.count) &&
        withheld.count > 0 &&
        digestMatches(FORMATS.sha256, withheld.saltedDigest)),
    'Invalid withheld discrepancy summary',
  );
  validateFiles(files, candidate.objectFormat, policy);
  validateDecisions(decisions);
  for (const detail of details) {
    requireRecord(validText(detail, { multiline: true }), 'Invalid activation detail');
  }
  return {
    ...candidate,
    files: [...files].sort((a, b) => compare(a.path, b.path)),
    decisions: [...decisions].sort((a, b) => compare(a.id, b.id)),
  };
}

function row(key, value) {
  // Keep the canonical JSON within one Markdown code span and one table cell.
  const encoded = canonicalJson(value).replace(/[|`]/g, (char) =>
    char === '|' ? '\\u007c' : '\\u0060',
  );
  return '| ' + key + ' | `' + encoded + '` |\n';
}

function candidateTable(candidate) {
  const rows = [HEADER];
  let bytes = Buffer.byteLength(HEADER);
  const append = (key, value) => {
    const line = row(key, value);
    bytes += Buffer.byteLength(line);
    requireRecord(
      bytes <= ACTIVATION_RECORD_LIMITS.bytes,
      'Activation record exceeds the byte limit',
    );
    rows.push(line);
  };
  for (const key of FIELDS) append(key, candidate[key]);
  for (const { path, blob } of candidate.files) append('file', [path, blob]);
  for (const { id, decision, detail } of candidate.decisions)
    append('decision', [id, decision, detail]);
  for (const detail of candidate.details) append('detail', detail);
  return rows.join('');
}

function serialize(candidate, policy, confirmation) {
  const normalized = normalizeCandidate(candidate, policy);
  requireRecord(
    digestMatches(FORMATS.sha256, confirmation) ||
      (confirmation === '' && normalized.route === 'pr'),
    'Invalid activation confirmation for the delivery route',
  );
  const table = candidateTable(normalized);
  const candidateDigest = createHash('sha256').update(canonicalJson(normalized)).digest('hex');
  const text = table + row('candidateDigest', candidateDigest) + row('confirmation', confirmation);
  requireRecord(
    Buffer.byteLength(text) + FORMATS.sha256 - confirmation.length <=
      ACTIVATION_RECORD_LIMITS.bytes,
    'Activation record exceeds the byte limit',
  );
  return { text, candidateDigest };
}

// Digest the candidate itself, excluding both derived digest and confirmation. A fixed-size
// confirmation placeholder ensures a candidate can also be serialized once it has been approved.
export function activationCandidateDigest(candidate, policy) {
  return serialize(candidate, recordPolicy(policy), '0'.repeat(64)).candidateDigest;
}

export function formatActivationRecord(candidate, { confirmation = '', ...policy } = {}) {
  return serialize(candidate, recordPolicy(policy), confirmation).text;
}

function parseTable(input) {
  requireRecord(
    (typeof input === 'string' || Buffer.isBuffer(input)) &&
      Buffer.byteLength(input) <= ACTIVATION_RECORD_LIMITS.bytes,
    'Activation record exceeds the byte limit or is not text',
  );
  const text = typeof input === 'string' ? input : utf8.decode(input);
  requireRecord(text.startsWith(HEADER) && text.endsWith('\n'), 'Invalid activation record header');
  const values = {};
  const files = [];
  const decisions = [];
  const details = [];
  for (const line of text.slice(HEADER.length, -1).split('\n')) {
    const match = /^\| ([A-Za-z]+) \| `([^`|]*)` \|$/u.exec(line);
    requireRecord(match, 'Invalid activation record row');
    const [, key, encoded] = match;
    const value = JSON.parse(encoded);
    if (key === 'file') {
      requireRecord(Array.isArray(value) && value.length === 2, 'Invalid activation file row');
      files.push({ path: value[0], blob: value[1] });
    } else if (key === 'decision') {
      requireRecord(Array.isArray(value) && value.length === 3, 'Invalid activation decision row');
      decisions.push({ id: value[0], decision: value[1], detail: value[2] });
    } else if (key === 'detail') {
      details.push(value);
    } else {
      requireRecord(
        [...FIELDS, 'candidateDigest', 'confirmation'].includes(key) && !Object.hasOwn(values, key),
        'Unknown or duplicate activation record field',
      );
      values[key] = value;
    }
    requireRecord(
      files.length + decisions.length + details.length <= ACTIVATION_RECORD_LIMITS.entries,
      'Activation record exceeds the entry limit',
    );
  }
  const { candidateDigest, confirmation, ...fields } = values;
  return {
    text,
    candidate: { ...fields, files, decisions, details },
    candidateDigest,
    confirmation,
  };
}

// A single strict spelling binds the visible table and the digest to the same candidate.
// Malformed, noncanonical and mismatched records throw ActivationRecordError.
export function parseActivationRecord(input, policy) {
  try {
    const parsed = parseTable(input);
    const expected = serialize(parsed.candidate, recordPolicy(policy), parsed.confirmation);
    requireRecord(
      parsed.candidateDigest === expected.candidateDigest && parsed.text === expected.text,
      'Noncanonical activation record or mismatched candidate digest',
    );
    return {
      ...parsed.candidate,
      candidateDigest: parsed.candidateDigest,
      confirmation: parsed.confirmation,
    };
  } catch (error) {
    if (error instanceof SyntaxError || error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA') {
      throw new ActivationRecordError('Invalid activation record encoding');
    }
    throw error;
  }
}

class ProofReadError extends Error {}

// `cache` is an optional Map shared by readers with the same runner and environment. A cached
// answer never reaches the runner, so a runner's own time limit must also arrive as `deadline`.
function gitReader(cwd, { runner, env, cache, deadline: sharedDeadline = Infinity }) {
  const deadline = Math.min(performance.now() + READ_TIMEOUT_MS, sharedDeadline);
  const context = {
    env: {
      ...gitBaseEnv(env),
      GIT_NO_LAZY_FETCH: '1',
      GIT_ALLOW_PROTOCOL: '',
      GIT_NO_REPLACE_OBJECTS: '1',
      GIT_GRAFT_FILE: '',
    },
    runner: (call) => {
      let bytes = 0;
      return runner({
        ...call,
        acceptOutput: (count) => (bytes += count) <= MAX_GIT_OUTPUT,
      });
    },
  };
  // Set `immutable` only for the object format and for reads addressed by a validated full object
  // ID, never for a ref or an abbreviation, and never together with another option.
  return async (args, { missing = false, stdin, objectEnv, immutable = false } = {}) => {
    const timeoutMs = Math.floor(deadline - performance.now());
    if (timeoutMs <= 0) throw new ProofReadError('git-read-budget-exceeded');
    const key = immutable && cache ? JSON.stringify([cwd, args]) : null;
    if (key !== null && cache.has(key)) return Buffer.from(cache.get(key));
    const result = await runGit(context, cwd, ['--literal-pathspecs', ...args], {
      timeoutMs,
      stdin,
      ...(objectEnv && { env: { ...context.env, ...objectEnv }, processGroup: true }),
    });
    if (result?.status === 1 && missing && !result.error && !result.outputLimited) return null;
    if (result?.status !== 0 || result.error || result.outputLimited) {
      throw new ProofReadError('git-objects-unreadable');
    }
    const output = asBuffer(result.stdout);
    if (output.length > MAX_GIT_OUTPUT) throw new ProofReadError('git-output-too-large');
    if (key !== null) cache.set(key, Buffer.from(output));
    return output;
  };
}

async function objectFormat(git) {
  const format = (await git(['rev-parse', '--show-object-format'], { immutable: true }))
    .toString()
    .trim();
  if (!Object.hasOwn(FORMATS, format)) throw new ProofReadError('git-object-format-unreadable');
  return format;
}

async function resolveObject(git, ref, type, format) {
  const result = await git(
    ['rev-parse', '--verify', '--quiet', '--end-of-options', ref + '^{' + type + '}'],
    { missing: true },
  );
  if (result === null) return null;
  const oid = result.toString().trim();
  if (!digestMatches(FORMATS[format], oid)) throw new ProofReadError('git-object-id-unreadable');
  return oid;
}

async function treeEntries(git, tree, paths, format) {
  const entries = new Map();
  const wanted = new Set(paths);
  const raw = await git(['ls-tree', '--full-tree', '-z', tree, '--', ...paths], {
    immutable: digestMatches(FORMATS[format], tree),
  });
  // Git treats a directory pathspec as a prefix and may report extra entries. Only exact
  // names can prove a file. Git never descends into a symlink or submodule.
  for (const line of raw.toString('latin1').split('\0')) {
    if (!line) continue;
    const match = /^([0-7]{6}) (blob|tree|commit) ([a-f0-9]+)\t([\s\S]+)$/u.exec(line);
    if (!match || !digestMatches(FORMATS[format], match[3])) {
      throw new ProofReadError('git-tree-unreadable');
    }
    let relative;
    try {
      relative = utf8.decode(Buffer.from(match[4], 'latin1'));
    } catch {
      continue; // An invalid UTF-8 name cannot equal any path in the record.
    }
    if (wanted.has(relative)) entries.set(relative, { mode: match[1], oid: match[3] });
  }
  return entries;
}

function regularBlob(entry) {
  return entry && (entry.mode === '100644' || entry.mode === '100755') ? entry.oid : null;
}

function matchesFiles(record, entries) {
  return record.files.every(({ path, blob }) =>
    blob === ABSENT ? !entries.has(path) : regularBlob(entries.get(path)) === blob,
  );
}

async function readRecord(git, entry, policy) {
  const oid = regularBlob(entry); // treeEntries accepts only full object IDs.
  requireRecord(oid, 'Activation record must be a regular Git blob');
  const size = (await git(['cat-file', '-s', oid], { immutable: true })).toString().trim();
  if (!/^\d+$/u.test(size)) throw new ProofReadError('git-blob-size-unreadable');
  requireRecord(
    Number(size) <= ACTIVATION_RECORD_LIMITS.bytes,
    'Activation record exceeds the byte limit',
  );
  return parseActivationRecord(await git(['cat-file', 'blob', oid], { immutable: true }), policy);
}

function historyArgs(limit) {
  return [
    'log',
    '--first-parent',
    '--no-patch',
    '--no-show-signature',
    '--no-notes',
    '--no-decorate',
    '--format=%H %P',
    '--max-count=' + limit,
  ];
}

async function introducingCommit(git, tip, recordPath, oid, format) {
  const line = (await git([...historyArgs(1), tip, '--', recordPath])).toString().trim();
  if (!line) throw new ProofReadError('introducing-commit-missing');
  const [commit, parent] = line.split(' ');
  if (!digestMatches(FORMATS[format], commit))
    throw new ProofReadError('introducing-commit-unreadable');
  if (parent) {
    if (!digestMatches(FORMATS[format], parent))
      throw new ProofReadError('introducing-parent-unreadable');
    const before = (await treeEntries(git, parent, [recordPath], format)).get(recordPath);
    // A mode-only edit does not introduce new record content. Walk past it to find the
    // first-parent transition of the current regular blob.
    if (regularBlob(before) === oid) return introducingCommit(git, parent, recordPath, oid, format);
  } else {
    const raw = await git(['cat-file', 'commit', commit]);
    // A shallow boundary is displayed as a root, but its raw commit still names its parents.
    const firstLines = raw.toString('latin1').split('\n', 2);
    if (firstLines[1]?.startsWith('parent '))
      throw new ProofReadError('introducing-commit-shallow');
  }
  return commit;
}

function absent(reason, hint = REBUILD_HINT) {
  return { status: 'absent', reason, hint };
}

// Resolve a commit once, prove directly at its tree when possible, and use only first-parent
// history of the exact record path when recorded files have drifted or provenance is required.
export async function verifyActivationRecord(input, deps) {
  const { cwd, targetRef, recordPath, requiredRoute, requireIntroduction } = input;
  const git = gitReader(cwd, deps);
  try {
    recordPolicy(input);
    if (typeof targetRef !== 'string' || targetRef === '') {
      return { status: 'unreadable', reason: 'target-ref-missing', hint: HISTORY_HINT };
    }
    const format = await objectFormat(git);
    const tip = await resolveObject(git, targetRef, 'commit', format);
    if (tip === null)
      return { status: 'unreadable', reason: 'target-ref-missing', hint: HISTORY_HINT };
    const entry = (await treeEntries(git, tip, [recordPath], format)).get(recordPath);
    if (!entry) return absent('record-missing', FETCH_HINT);
    const record = await readRecord(git, entry, input);
    if (record.objectFormat !== format) return absent('object-format-mismatch');
    if (requiredRoute !== undefined && record.route !== requiredRoute)
      return absent('route-mismatch', FETCH_HINT);
    const paths = record.files.map((file) => file.path);
    const tipMatches = matchesFiles(record, await treeEntries(git, tip, paths, format));
    if (tipMatches && !requireIntroduction) {
      return { status: 'proved', source: 'tip', targetCommit: tip, proofCommit: tip, record };
    }
    const commit = await introducingCommit(git, tip, recordPath, entry.oid, format);
    const entries = await treeEntries(git, commit, [recordPath, ...paths], format);
    if (regularBlob(entries.get(recordPath)) !== entry.oid)
      throw new ProofReadError('introducing-record-unreadable');
    return matchesFiles(record, entries)
      ? {
          status: 'proved',
          source: tipMatches ? 'tip' : 'history',
          targetCommit: tip,
          proofCommit: tipMatches ? tip : commit,
          record,
          ...(requireIntroduction && { introduction: commit, recordBlob: entry.oid }),
        }
      : absent('recorded-blobs-mismatch');
  } catch (error) {
    if (error instanceof ActivationRecordError) return absent('invalid-record');
    if (error instanceof ProofReadError)
      return { status: 'unreadable', reason: error.message, hint: HISTORY_HINT };
    throw error;
  }
}

// A rebase merge names the final replayed commit. Bind the introducing commit inside that
// replay to the corresponding original PR commit and compare the actual tree changes.
export async function verifyRebasedActivationRange(input, deps) {
  const {
    cwd,
    objectFormat: format,
    originalHead,
    originalIntroduction,
    originalCommits,
    mergedHead,
    mergedIntroduction,
  } = input;
  const validOid = (oid) => digestMatches(FORMATS[format], oid);
  if (
    ![originalHead, originalIntroduction, mergedHead, mergedIntroduction].every(validOid) ||
    !Array.isArray(originalCommits) ||
    !originalCommits.every(validOid)
  )
    return false;
  const commits = new Set(originalCommits);
  if (!commits.has(originalIntroduction) || !commits.has(originalHead)) return false;
  const git = gitReader(cwd, deps);
  const range = async (head, count) =>
    (await git([...historyArgs(count), head, '--']))
      .toString()
      .trim()
      .split('\n')
      .map((line) => line.split(' '));
  const changes = async (head, count) =>
    git([
      'log',
      '--first-parent',
      '--no-show-signature',
      '--no-notes',
      '--no-decorate',
      '--format=%x00',
      '--raw',
      '--no-abbrev',
      '--no-renames',
      '-z',
      '--max-count=' + count,
      head,
      '--',
    ]);
  try {
    const originals = await range(originalHead, commits.size);
    const index = originals.findIndex(([oid]) => oid === originalIntroduction);
    if (index < 0) return false;
    const count = index + 1;
    const merged = await range(mergedHead, count);
    return (
      originals
        .slice(0, count)
        .every(
          ([oid, parent, ...other]) => commits.has(oid) && validOid(parent) && other.length === 0,
        ) &&
      merged.length === count &&
      merged.at(-1)[0] === mergedIntroduction &&
      merged.every(([, parent, ...other]) => validOid(parent) && other.length === 0) &&
      (await changes(originalHead, count)).equals(await changes(mergedHead, count))
    );
  } catch (error) {
    if (error instanceof ProofReadError) return false;
    throw error;
  }
}

async function firstParentChanges(git, from, to, paths, format) {
  if (from === to) return false;
  const range = from + '..' + to;
  // Count without emitting every commit, then verify the exact first-parent endpoint.
  const distance = (await git(['rev-list', '--first-parent', '--count', range, '--']))
    .toString()
    .trim();
  if (
    !/^[1-9]\d*$/u.test(distance) ||
    (await resolveObject(git, `${to}~${distance}`, 'commit', format)) !== from
  ) {
    throw new ProofReadError('first-parent-range-unavailable');
  }
  if (paths.length === 0) return false;
  return (await git([...historyArgs(1), range, '--', ...paths])).length > 0;
}

async function checkMergeObjects(git, commits, mergeTree) {
  const objectIds = [...commits, mergeTree];
  const rows = (
    await git(['cat-file', '--batch-check=%(objectname) %(objecttype)'], {
      stdin: objectIds.join('\n') + '\n',
    })
  )
    .toString()
    .trimEnd()
    .split('\n');
  if (rows.at(-1) !== mergeTree + ' tree') return false;
  if (!commits.every((oid, index) => rows[index] === oid + ' commit')) {
    throw new ProofReadError('merge-commits-unreadable');
  }
  return true;
}

async function targetBaseline(git, stagedBase, currentBase, sameTarget, format) {
  if (sameTarget || stagedBase === currentBase) return stagedBase;
  // A promotion can target a different branch from the one on which the record was staged.
  // Use the common commit at staging, so a sync after staging cannot hide intervening changes.
  const baseline = (await git(['merge-base', '--all', stagedBase, currentBase], { missing: true }))
    ?.toString()
    .trim();
  if (!digestMatches(FORMATS[format], baseline)) {
    throw new ProofReadError('merge-base-unavailable');
  }
  return baseline;
}

async function changesOnlyRecordPaths(git, from, to, recordPath, paths) {
  const raw = await git(['diff-tree', '--no-renames', '--name-only', '-r', '-z', from, to, '--']);
  const changedPaths = raw.toString('latin1').split('\0').filter(Boolean);
  const allowed = new Set(
    [recordPath, ...paths].map((name) => Buffer.from(name).toString('latin1')),
  );
  return (
    changedPaths.includes(Buffer.from(recordPath).toString('latin1')) &&
    changedPaths.every((name) => allowed.has(name))
  );
}

async function prospectiveTree(git, base, head) {
  if (
    (await git(['config', '--get-regexp', '^merge\\..*\\.driver$'], { missing: true })) !== null
  ) {
    throw new ProofReadError('custom-merge-driver');
  }
  const objects = (await git(['rev-parse', '--path-format=absolute', '--git-path', 'objects']))
    .toString()
    .trimEnd();
  const temporary = await mkdtemp(path.join(tmpdir(), 'flow-upgrade-merge-')).catch(() => {
    throw new ProofReadError('merge-object-directory-unavailable');
  });
  try {
    return await git(
      [
        '-c',
        `core.hooksPath=${devNull}`,
        '-c',
        'merge.renormalize=false',
        'merge-tree',
        '--write-tree',
        '--no-messages',
        base,
        head,
      ],
      {
        missing: true,
        objectEnv: {
          GIT_OBJECT_DIRECTORY: temporary,
          GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(objects),
        },
      },
    );
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

// Prove the staging history and target history separately and verify the actual prospective tree.
export async function verifyActivationMergeFreshness(input, deps) {
  const { cwd, stagedBase, currentBase, recordCommit, head, mergeTree, recordPath, target } = input;
  const git = gitReader(cwd, deps);
  const stale = (reason) => ({ status: 'stale', reason, hint: REBUILD_HINT });
  try {
    recordPolicy(input);
    const format = await objectFormat(git);
    requireRecord(
      [stagedBase, currentBase, recordCommit, head, mergeTree].every((oid) =>
        digestMatches(FORMATS[format], oid),
      ),
      'Merge freshness requires full object IDs',
    );
    if (!(await checkMergeObjects(git, [stagedBase, currentBase, recordCommit, head], mergeTree))) {
      return stale('merge-tree-required');
    }
    const entry = (await treeEntries(git, recordCommit, [recordPath], format)).get(recordPath);
    const record = await readRecord(git, entry, input);
    const paths = record.files.map((file) => file.path);
    if (
      record.objectFormat !== format ||
      !matchesFiles(record, await treeEntries(git, recordCommit, paths, format))
    ) {
      return stale('record-commit-mismatch');
    }
    const recordedPaths = [recordPath, ...paths];
    const recordParent = await resolveObject(git, recordCommit + '^1', 'commit', format);
    if (recordParent === null) throw new ProofReadError('record-parent-unavailable');
    if (await firstParentChanges(git, stagedBase, recordParent, recordedPaths, format))
      return stale('staging-paths-changed');
    const baseline = await targetBaseline(
      git,
      stagedBase,
      currentBase,
      target === record.target,
      format,
    );
    if (await firstParentChanges(git, baseline, currentBase, recordedPaths, format))
      return stale('base-paths-changed');
    if (await firstParentChanges(git, recordCommit, head, recordedPaths, format))
      return stale('branch-paths-changed');
    const actualTree = await prospectiveTree(git, currentBase, head);
    if (actualTree === null) return stale('merge-conflict');
    if (actualTree.toString().trim() !== mergeTree) return stale('merge-tree-mismatch');
    const merged = await treeEntries(git, mergeTree, recordedPaths, format);
    if (regularBlob(merged.get(recordPath)) !== entry.oid || !matchesFiles(record, merged))
      return stale('merge-tree-mismatch');
    if (
      input.localMerge &&
      (record.target !== target ||
        head !== recordCommit ||
        recordParent !== stagedBase ||
        (await resolveObject(git, recordCommit + '^2', 'commit', format)) !== null ||
        !(await changesOnlyRecordPaths(git, currentBase, mergeTree, recordPath, paths)))
    ) {
      return stale('local-merge-outside-record');
    }
    return { status: 'fresh', record };
  } catch (error) {
    if (error instanceof ActivationRecordError) return stale('invalid-record-or-input');
    if (error instanceof ProofReadError)
      return { status: 'unreadable', reason: error.message, hint: REBUILD_HINT };
    throw error;
  }
}
