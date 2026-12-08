// Capture owns deterministic publication checks, private duplicate comparison and hash-bound
// writes. Third-party prose never leaves this module. Hashes detect tampering, not authorship.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as trackerCore from './remote-tracker-core.mjs';
import { executeOperation as trackerOperation } from './remote-tracker-core.mjs';
import { assertUndisclosed, resolveVisibility } from './remote-tracker-shared-core.mjs';
import { scanEntries } from './plan-publication-core.mjs';
import {
  MAX_INPUT_BYTES,
  RuntimeStateError,
  atomicWrite,
  createNoClobber,
  ensureGuardedDirectory,
  gitBaseEnv,
  guardedUnlink,
  readRuntimeInputFile,
  resolveRuntimeRoot,
} from './runtime-state-guard.mjs';

export { MAX_INPUT_BYTES };
export const CAPTURE_OPERATIONS = Object.freeze([
  'target-probe',
  'context-read',
  'build',
  'apply',
  'run-remove',
]);
export const MAX_FOREIGN_TARGETS = 3;
export const MAX_FOREIGN_PATHS = 50;
export const STALE_RUNTIME_MS = 24 * 60 * 60 * 1000;
export const RECOVERY_CLOCK_SKEW_MS = 2 * 60 * 1000;
const SEGMENTS = ['.effective-flow', 'capture', 'inputs'];
const RUN = '\\d{4}-\\d{2}-\\d{2}-[a-f0-9]{8}';
const RUN_PATTERN = new RegExp(`^${RUN}$`);
const OUTPUT = new RegExp(
  `^(context|writeset|state|lock|apply)-(${RUN})(?:-([a-z0-9-]{1,64}))?\\.json$`,
);
const INPUT = new RegExp(`^input-(${RUN})-[a-z]+-[1-9]\\d{0,3}\\.json$`);
const EXCLUSIVE_TEMP = new RegExp(`^\\.capture-(?:lock-)?(${RUN})-[a-f0-9]{16}\\.tmp$`);
const INTERNAL_LABEL = /^(?:effective-flow|firmo|sf)-/i;
const STOPWORDS = new Set(
  (
    'the and for with from this that into when then are was were has have had does not can should would could will issue bug feature ' +
    'der die das den dem des ein eine einer einen einem eines und oder mit von für fuer bei auf aus ist sind war wird werden nicht auch als zum zur im in an zu'
  ).split(' '),
);
export const SESSION_LINK_PATTERNS = Object.freeze([
  /https?:\/\/(?:www\.)?claude\.ai\/code(?:\/|\b)/i,
  /https?:\/\/(?:www\.)?(?:chatgpt\.com|chat\.openai\.com)\/(?:c|share)\//i,
]);
const SECTIONS = {
  en: [
    'Problem',
    'Current state (verified references)',
    'Proposal',
    'Acceptance criteria',
    'Open questions',
  ],
  de: [
    'Problem',
    'Aktueller Stand (geprüfte Referenzen)',
    'Vorschlag',
    'Akzeptanzkriterien',
    'Offene Fragen',
  ],
};
export class CaptureError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'CaptureError';
    this.code = code;
    this.details = details;
  }
}
const fail = (code, message, details) => {
  throw new CaptureError(code, message, details);
};
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (object(value))
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])]),
    );
  return value;
}
export const contentHash = (value) =>
  createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex');
function seal(value) {
  const { hash: _old, ...data } = value;
  return { ...data, hash: contentHash(data) };
}
function unseal(value) {
  if (!object(value)) fail('TAMPERED_INPUT', 'missing persisted object');
  const { hash, ...data } = value;
  if (hash !== contentHash(data)) fail('TAMPERED_INPUT', 'persisted hash does not match');
  return value;
}
const now = (deps) => new Date(deps.now ? deps.now() : Date.now());
function text(value, field, max = 65536) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0'))
    fail('INVALID_PAYLOAD', `invalid ${field}`);
  return value;
}
function runId(value) {
  if (!RUN_PATTERN.test(value)) fail('INVALID_PAYLOAD', 'invalid runId');
  return value;
}
function draftId(value) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(value))
    fail('INVALID_PAYLOAD', 'invalid draft id');
  return value;
}
function stopped(input) {
  if (input.target?.visibility === 'hidden') return 'hidden-mode';
  if (input.target?.kind !== 'forge')
    return (
      { local: 'local-mode', external: 'external-unsupported', unset: 'unset-mode' }[
        input.target?.kind
      ] ?? 'unset-mode'
    );
  return null;
}
function runtimeContext(deps) {
  return { runner: deps.runner, env: gitBaseEnv(deps.env) };
}
async function location(root, deps, create = false) {
  const ctx = runtimeContext(deps);
  await resolveRuntimeRoot(ctx, root);
  let directory = ctx.cwd;
  for (const segment of SEGMENTS) {
    directory = path.join(directory, segment);
    if (create) await ensureGuardedDirectory(ctx, directory);
    else {
      const info = fs.lstatSync(directory, { throwIfNoEntry: false });
      if (!info) return { ctx, directory: null };
      if (info.isSymbolicLink() || !info.isDirectory())
        fail('UNSAFE_RUNTIME_STATE', 'capture directory is not a real directory');
    }
  }
  return { ctx, directory };
}
async function persist(ctx, file, value, exclusive = false) {
  const sealed = seal({ ...value, inputFile: file });
  const bytes = `${JSON.stringify(sealed)}\n`;
  if (Buffer.byteLength(bytes) > MAX_INPUT_BYTES)
    fail('BOUNDS_EXCEEDED', 'capture state exceeds the input bound');
  if (exclusive) {
    const result = await createNoClobber(ctx, file, bytes, {
      tempPrefix: `.capture-${runId(value.runId)}-`,
    });
    if (!result.created) fail('ALREADY_APPLIED', 'capture state already exists');
  } else await atomicWrite(ctx, file, bytes);
  return sealed;
}
async function read(file, deps, kind) {
  const match = typeof file === 'string' && OUTPUT.exec(path.basename(file));
  if (!match || match[1] !== kind) fail('INVALID_PAYLOAD', `expected ${kind} file reference`);
  const result = await readRuntimeInputFile(
    file,
    SEGMENTS,
    false,
    runtimeContext(deps),
    (type, message) =>
      new CaptureError(
        type === 'guard' || type === 'directory' ? 'UNSAFE_RUNTIME_STATE' : 'INVALID_PAYLOAD',
        message,
      ),
    { namePattern: OUTPUT, strict: true },
  );
  unseal(result);
  if (
    result.inputFile !== file ||
    path.join(result.runtimeStateRoot, ...SEGMENTS, path.basename(file)) !== file ||
    result.runId !== match[2]
  )
    fail('TAMPERED_INPUT', 'capture reference belongs to another run or root');
  return result;
}
function fileAt(directory, kind, id, suffix = '') {
  return path.join(directory, `${kind}-${runId(id)}${suffix ? `-${suffix}` : ''}.json`);
}
async function withLock(root, id, deps, callback) {
  const { ctx, directory } = await location(root, deps, true);
  const file = fileAt(directory, 'lock', id);
  const result = await createNoClobber(ctx, file, JSON.stringify({ pid: process.pid }), {
    tempPrefix: `.capture-lock-${id}-`,
  });
  if (!result.created) fail('CAPTURE_LOCKED', 'another operation holds this capture run');
  try {
    return await callback(ctx, directory);
  } finally {
    await guardedUnlink(ctx, file);
  }
}
async function remote(operation, context, payload, deps, apply = false) {
  const envelope = await (deps.trackerOperation ?? trackerOperation)(
    operation,
    {
      cwd: context.cwd,
      ...(context.repository ? { repository: context.repository } : {}),
      ...(context.teaLogins ? { teaLogins: context.teaLogins } : {}),
      // A foreign target carries its own locally derived provider; the origin override never applies.
      ...(!context.foreign && context.target?.provider
        ? { provider: context.target.provider }
        : {}),
      ...payload,
    },
    { runner: deps.runner, apply },
  );
  if (!envelope.ok) fail(envelope.error?.code ?? 'FORGE_FAILED', `${operation} failed`);
  return envelope.data;
}
const resultOf = (data) => (object(data) && Object.hasOwn(data, 'result') ? data.result : data);
const OWNER_PART = /^[A-Za-z0-9_.-]{1,100}$/;
const HOST_PART = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::\d{1,5})?$/;
// Only host, owner and repository are taken from a proposal; a supplied provider is never used.
function foreignRepository(value) {
  if (!object(value)) fail('INVALID_PAYLOAD', 'target.repository must be an object');
  const host = typeof value.host === 'string' ? value.host.trim().toLowerCase() : '';
  const owner = value.owner;
  const name = typeof value.repository === 'string' ? value.repository.replace(/\.git$/i, '') : '';
  if (!HOST_PART.test(host)) fail('INVALID_PAYLOAD', 'invalid target repository host');
  for (const part of [owner, name])
    if (typeof part !== 'string' || !OWNER_PART.test(part) || part === '.' || part === '..')
      fail('INVALID_PAYLOAD', 'invalid target repository owner or name');
  return { host, owner, repository: name };
}
export const repositoryKey = (repository) =>
  `${String(repository.host).toLowerCase()}/${String(repository.owner).toLowerCase()}/${String(
    repository.repository,
  )
    .replace(/\.git$/i, '')
    .toLowerCase()}`;
const VISIBILITIES = ['public', 'private', 'unknown'];
async function visibilityOf(context, deps) {
  try {
    const value = resultOf(
      await remote('repository-visibility-read', context, {}, deps),
    )?.visibility;
    return VISIBILITIES.includes(value) ? value : 'unknown';
  } catch {
    return 'unknown';
  }
}
const LANGUAGE_SOURCES = ['adr', 'contributing', 'issue-titles'];
// Resolves the target metadata shared by `target-probe` and a foreign `context-read`. The provider
// comes from local data only; an unknown host returns a skip reason without any network call.
async function inspectForeign(origin, requested, visibility, deps, baseSha) {
  if (repositoryKey(requested) === repositoryKey(origin.repository))
    return { skip: 'current-target' };
  const resolve = deps.resolveForeignProvider ?? trackerCore.resolveForeignProvider;
  if (typeof resolve !== 'function')
    fail('UNSUPPORTED_CAPABILITY', 'foreign provider resolution is unavailable');
  const resolved = await resolve({ host: requested.host, runner: deps.runner });
  if (!resolved || !['github', 'forgejo'].includes(resolved.provider))
    return { skip: 'unsupported-host' };
  const repository = {
    ...requested,
    provider: resolved.provider,
    ...(resolved.provider === 'forgejo' && typeof resolved.login === 'string'
      ? { login: resolved.login }
      : {}),
  };
  const context = {
    cwd: origin.cwd,
    visibility,
    foreign: true,
    repository,
    ...(Array.isArray(resolved.teaLogins) ? { teaLogins: resolved.teaLogins } : {}),
  };
  const base = resultOf(await remote('repository-base-read', context, {}, deps));
  if (!object(base) || !/^[a-f0-9]{40,64}$/.test(base.headOid ?? ''))
    fail('INVALID_PAYLOAD', 'incomplete repository base');
  // The forge-stated names are canonical: a renamed origin's old slug still counts as the current
  // target, and the stored and returned repository uses the canonical names.
  const canonical = foreignRepository({
    host: requested.host,
    owner: base.owner,
    repository: base.repository,
  });
  const originCanonical = await canonicalOrigin(origin, deps);
  if (
    repositoryKey(canonical) === repositoryKey({ host: origin.repository.host, ...originCanonical })
  )
    return { skip: 'current-target' };
  repository.owner = canonical.owner;
  repository.repository = canonical.repository;
  if (base.archived !== false) return { skip: 'archived' };
  if (base.issuesEnabled !== true) return { skip: 'issues-disabled' };
  const oid = baseSha ?? base.headOid;
  const language = resultOf(await remote('repository-forge-language-read', context, { oid }, deps));
  const value = ['de', 'en'].includes(language?.value) ? language.value : null;
  const viewer = await readViewer(context, deps);
  return {
    context,
    baseSha: oid,
    defaultBranch: typeof base.defaultBranch === 'string' ? base.defaultBranch : null,
    forgeLanguage: {
      value: value ?? 'en',
      source: value && LANGUAGE_SOURCES.includes(language.source) ? language.source : 'default',
    },
    originVisibility: await visibilityOf(origin, deps),
    targetVisibility: await visibilityOf(context, deps),
    viewer,
    originCanonical: { owner: originCanonical.owner, repository: originCanonical.repository },
    notices: originCanonical.verified ? [] : ['origin-canonical-unverified'],
  };
}
// The origin's canonical identity comes from the same forge read. When that read fails, its remote
// slug is the fallback and the caller reports `origin-canonical-unverified`.
async function canonicalOrigin(origin, deps) {
  try {
    const base = resultOf(await remote('repository-base-read', origin, {}, deps));
    const { owner, repository } = foreignRepository({
      host: origin.repository.host,
      owner: base?.owner,
      repository: base?.repository,
    });
    return { owner, repository, verified: true };
  } catch {
    return {
      owner: origin.repository.owner,
      repository: String(origin.repository.repository).replace(/\.git$/i, ''),
      verified: false,
    };
  }
}
const publicRepository = ({ host, owner, repository, provider }) => ({
  host,
  owner,
  repository,
  provider,
});
export function titleTokens(title) {
  return [
    ...new Set(
      String(title)
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .split(/\s+/)
        .filter((token) => token.length >= 3 && !STOPWORDS.has(token)),
    ),
  ].sort();
}
// Only repository-relative paths below the root count. Hub files like README.md do not.
export function repositoryPaths(value) {
  return [
    ...new Set(
      (String(value).match(/(?<![\w/:.~-])(?:\.?[\w-]+\/)+[\w.\/-]+/gu) ?? [])
        .map((token) => token.replace(/[.,:;]+$/, ''))
        .filter(
          (token) =>
            !token.startsWith('/') &&
            !token.includes('..') &&
            !token.endsWith('/') &&
            !token.startsWith('http'),
        ),
    ),
  ].sort();
}
export function duplicateCandidates(draft, issues, verified) {
  const tokens = new Set(titleTokens(draft.title));
  const paths = new Set(verified.flatMap(repositoryPaths));
  const draftPaths = repositoryPaths(`${draft.title}\n${draft.body}`).filter((value) =>
    paths.has(value),
  );
  return issues
    .flatMap((issue) => {
      const shared = issue.tokens.filter((token) => tokens.has(token)).length;
      const union = new Set([...tokens, ...issue.tokens]).size;
      const score = union ? shared / union : 0;
      const pathMatch = draftPaths.some((value) => issue.paths.includes(value));
      return (score >= 0.5 && shared >= 2) || (score >= 0.25 && pathMatch)
        ? [{ number: issue.number, state: issue.state, url: issue.url, score }]
        : [];
    })
    .sort((a, b) => b.score - a.score || b.number - a.number)
    .slice(0, 3);
}
function sections(body, language) {
  const names = SECTIONS[language];
  if (!names) fail('INVALID_PAYLOAD', 'language must be en or de');
  const result = new Map();
  let current = null;
  let fenced = false;
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const heading = !fenced && /^## (.+)$/.exec(line);
    if (heading) {
      const name = heading[1];
      if (!names.includes(name) || result.has(name))
        fail('DRAFT_REJECTED', 'unknown or repeated draft section');
      const previous = [...result.keys()].at(-1);
      if (previous && names.indexOf(previous) >= names.indexOf(name))
        fail('DRAFT_REJECTED', 'draft sections are out of order');
      current = name;
      result.set(current, []);
    } else if (current) result.get(current).push(line);
    else if (line.trim()) fail('DRAFT_REJECTED', 'body must start with a section');
  }
  for (const index of [0, 2])
    if (!result.get(names[index])?.join('\n').trim())
      fail('DRAFT_REJECTED', `missing required section: ${names[index]}`);
  for (const [name, lines] of result)
    if (!lines.join('\n').trim()) fail('DRAFT_REJECTED', `omit empty section: ${name}`);
  return result;
}
function pathReference(token) {
  // Sections and line references are checked verbatim by the leaf; only the file part goes to Git.
  const bare = token
    .split('#')[0]
    .replace(/:\d+(?:-\d+)?$/, '')
    .replace(/\/$/, '');
  return (bare.includes('/') || /\.[a-z0-9]+$/i.test(bare)) &&
    !bare.startsWith('/') &&
    !bare.includes('://')
    ? bare
    : null;
}
function checkCaptureText(value, field, context) {
  if (SESSION_LINK_PATTERNS.some((pattern) => pattern.test(value)))
    fail('DRAFT_REJECTED', 'hosted agent session link');
  if (value.includes('<!--')) fail('DRAFT_REJECTED', 'HTML comments are forbidden');
  const hidden = context?.visibility === 'hidden';
  // The tool-name check protects the current hidden target only; a foreign target is checked for
  // the origin's identity instead.
  if (hidden && !context.foreign) {
    try {
      assertUndisclosed(value, field);
    } catch (error) {
      fail('DRAFT_REJECTED', error.message, error.details);
    }
  }
  if (
    (hidden || context?.foreign) &&
    [context.cwd, context.runtimeStateRoot].some((root) => root && value.includes(root))
  )
    fail(
      'DRAFT_REJECTED',
      context.foreign
        ? 'local checkout or runtime path is forbidden for a foreign target'
        : 'local checkout or runtime path is forbidden in hidden mode',
      { field },
    );
  if (context?.foreign) checkForeignText(value, field, context);
}
// The origin is protected when it is private, of unknown visibility, or the run is hidden.
const originProtected = (context) =>
  context.visibility === 'hidden' || context.originVisibility !== 'public';
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function originSlugPattern(origin) {
  // Covers owner/repo, host/owner/repo, https://host/owner/repo and git@host:owner/repo, each with
  // or without `.git`: every form contains the slug after `/`, `:` or a non-name character.
  return new RegExp(
    `(?<![A-Za-z0-9_.-])${escapeRegExp(origin.owner)}/${escapeRegExp(
      String(origin.repository).replace(/\.git$/i, ''),
    )}(?:\\.git)?(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])`,
    'i',
  );
}
// Both the remote slug and the canonical name identify the origin; a renamed origin has two.
const originIdentities = (context) =>
  [context.origin, context.originCanonical].filter(
    (identity) => object(identity) && identity.owner && identity.repository,
  );
// Unqualified tracker references autolink to unrelated items in the target repository. Code spans
// and fenced blocks do not autolink, so they are not checked.
const SHORT_REFERENCE = /(?<![A-Za-z0-9_/.-])(?:#\d+|GH-\d+|!\d+)(?![A-Za-z0-9_])/i;
// Fail closed: only a well-formed fence or a closed, unescaped span on one line is skipped; anything
// uncertain stays in the checked text.
function withoutSpans(line) {
  let result = '';
  let index = 0;
  while (index < line.length) {
    const char = line[index];
    if (char === '\\') {
      result += line.slice(index, index + 2);
      index += 2;
      continue;
    }
    if (char !== '`') {
      result += char;
      index += 1;
      continue;
    }
    const run = /^`+/.exec(line.slice(index))[0];
    const close = new RegExp(`(?<!\`)${run}(?!\`)`).exec(line.slice(index + run.length));
    if (!close) {
      result += run;
      index += run.length;
      continue;
    }
    index += run.length + close.index + run.length;
  }
  return result;
}
function withoutCode(value) {
  const lines = value.split(/\r\n|\r|\n/);
  const result = [];
  let fence = null;
  let openedAt = -1;
  let html = false;
  for (const [index, line] of lines.entries()) {
    // Inside an HTML block nothing is code: it runs from a line starting with `<` to a blank line.
    if (html) {
      if (!line.trim()) html = false;
      result.push(line);
      continue;
    }
    if (fence) {
      const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (closing && closing[1][0] === fence[0] && closing[1].length >= fence.length) fence = null;
      result.push('');
      continue;
    }
    const opening = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (opening && !(opening[1][0] === '`' && opening[2].includes('`'))) {
      fence = opening[1];
      openedAt = index;
      result.push('');
      continue;
    }
    if (/^ {0,3}</.test(line)) {
      html = true;
      result.push(line);
      continue;
    }
    // Inline HTML or an autolink can swallow a backtick, so such a line keeps every span.
    result.push(/<[A-Za-z/!?]/.test(line) ? line : withoutSpans(line));
  }
  // An unclosed fence is uncertain: its lines are checked.
  if (fence)
    for (let index = openedAt; index < lines.length; index += 1) result[index] = lines[index];
  return result.join('\n');
}
function checkForeignText(value, field, context) {
  if (SHORT_REFERENCE.test(withoutCode(value)))
    fail('DRAFT_REJECTED', 'unqualified tracker reference is forbidden for a foreign target', {
      field,
    });
  if (
    originProtected(context) &&
    originIdentities(context).some((identity) => originSlugPattern(identity).test(value))
  )
    fail('DRAFT_REJECTED', 'originating repository identity is forbidden for this target', {
      field,
    });
}
// Lower-confidence `origin-name`: bare origin owner or repository names need one acknowledgement.
function originNameFindings(entries, context) {
  if (!context?.foreign || !originProtected(context)) return [];
  // A name the target itself carries is no disclosure of the origin.
  const own = new Set(
    [context.repository?.owner, context.repository?.repository].map((name) =>
      String(name).toLowerCase(),
    ),
  );
  const names = [
    ...new Set(
      originIdentities(context)
        .flatMap((identity) => [identity.owner, String(identity.repository).replace(/\.git$/i, '')])
        .filter((name) => typeof name === 'string' && name && !own.has(name.toLowerCase())),
    ),
  ];
  if (!names.length) return [];
  const pattern = new RegExp(
    `(?<![A-Za-z0-9_])(?:${names.map(escapeRegExp).join('|')})(?![A-Za-z0-9_])`,
    'i',
  );
  return entries.flatMap(({ field, text: value }) =>
    value.split(/\r?\n/).flatMap((line, index) =>
      pattern.test(line)
        ? [
            {
              id: `origin-name:${field}:${index + 1}`,
              class: 'origin-name',
              confidence: 'lower',
              field,
              line: index + 1,
            },
          ]
        : [],
    ),
  );
}
// A bare name is a root-level file only when it is a well-known extensionless one; any other bare
// word is indistinguishable from a symbol. A trailing slash names a directory at any depth.
const ROOT_FILE_NAMES = new Set([
  'LICENSE',
  'LICENCE',
  'NOTICE',
  'COPYING',
  'CODEOWNERS',
  'Makefile',
  'Dockerfile',
  'Justfile',
  'Procfile',
  'Gemfile',
  'Rakefile',
]);
function foreignPathReference(token) {
  if (token.includes('#') || /:\d+(?:-\d+)?$/.test(token)) return null;
  const directory = token.endsWith('/');
  const bare = directory ? token.slice(0, -1) : token;
  if (!bare || bare.startsWith('/') || bare.includes('://') || bare.endsWith('/')) return null;
  return directory || bare.includes('/') || /\.[a-z0-9]+$/i.test(bare) || ROOT_FILE_NAMES.has(bare)
    ? bare
    : null;
}
// A foreign Current state holds path tokens only: sections, symbols and line ranges cannot be
// verified without reading target content.
function foreignPaths(draft, language, verified) {
  for (const token of verified)
    if (foreignPathReference(token) === null)
      fail('DRAFT_REJECTED', 'a foreign target accepts verified path tokens only', {
        reference: token,
      });
  const current = sections(draft.body, language).get(SECTIONS[language][1])?.join('\n') ?? '';
  const paths = new Set();
  for (const match of current.matchAll(/`([^`\n]+)`/g)) {
    const token = match[1];
    if (!verified.includes(token))
      fail('DRAFT_REJECTED', 'unverified reference in Current state', { reference: token });
    if (/:\d+(?:-\d+)?$/.test(token))
      fail('DRAFT_REJECTED', 'line ranges cannot be verified in a foreign repository', {
        reference: token,
      });
    const file = foreignPathReference(token);
    if (!file)
      fail('DRAFT_REJECTED', 'sections and symbols cannot be verified in a foreign repository', {
        reference: token,
      });
    if (file.startsWith('-') || file.split('/').some((part) => part === '..' || part === '.'))
      fail('DRAFT_REJECTED', 'unsafe repository reference');
    paths.add(file);
  }
  if (paths.size > MAX_FOREIGN_PATHS)
    fail('BOUNDS_EXCEEDED', `at most ${MAX_FOREIGN_PATHS} references per foreign draft`);
  return [...paths].sort();
}
async function checkForeignPaths(paths, context, deps) {
  if (!paths.length) return [];
  const data = resultOf(
    await remote('repository-paths-check', context, { oid: context.baseSha, paths }, deps),
  );
  const listed = Array.isArray(data?.paths) ? data.paths : null;
  if (data?.oid !== context.baseSha || !listed)
    fail('INVALID_PAYLOAD', 'incomplete repository path check');
  const checks = paths.map((file) => {
    const found = listed.find((item) => item?.path === file);
    if (!found || typeof found.exists !== 'boolean')
      fail('INVALID_PAYLOAD', 'incomplete repository path check');
    return { path: file, exists: found.exists };
  });
  return checks;
}
function allowedLabel(label, context) {
  if (typeof label !== 'string' || INTERNAL_LABEL.test(label)) return false;
  // The hidden label filter protects the current target only.
  if (context.visibility !== 'hidden' || context.foreign) return true;
  if (!label.trim() || /[\r\n\0]/.test(label)) return false;
  if (context.repository.provider === 'forgejo' && label.includes(',')) return false;
  try {
    checkCaptureText(label, 'label', context);
  } catch (error) {
    if (error.code === 'DRAFT_REJECTED') return false;
    throw error;
  }
  return !scanEntries([{ field: 'title', text: label }], 'interactive').findings.length;
}
// The content checks that need no repository read: scanner, capture text rules and, for a foreign
// target, the origin, short-reference and path blocks.
function checkDraftText(draft, context) {
  text(draft.title, 'title', 256);
  text(draft.body, 'body');
  if (/[\r\n]/.test(draft.title)) fail('DRAFT_REJECTED', 'title must be one line');
  const scan = scanEntries(
    [
      { field: 'title', text: draft.title },
      { field: 'body', text: draft.body },
    ],
    'interactive',
  );
  if (scan.blocking.length)
    fail('DRAFT_REJECTED', 'publication scanner blocked the draft', { findings: scan.findings });
  checkCaptureText(draft.title, 'title', context);
  checkCaptureText(draft.body, 'body', context);
  return scan;
}
export async function checkDraft(
  draft,
  { language, verified, baseSha, cwd, context, pathChecks, textScan },
  deps,
) {
  const scan = textScan ?? checkDraftText(draft, context);
  if (!/^[a-f0-9]{40,64}$/.test(baseSha))
    fail('INVALID_PAYLOAD', 'baseSha must be an immutable Git oid');
  if (!Array.isArray(verified) || verified.some((value) => typeof value !== 'string'))
    fail('INVALID_PAYLOAD', 'verified must be a token array');
  if (context?.foreign) {
    // The sealed per-path result from `build` replaces `git cat-file`; apply makes no network check.
    if (!Array.isArray(pathChecks)) fail('TAMPERED_INPUT', 'missing foreign path check');
    const paths = foreignPaths(draft, language, verified);
    if (contentHash(paths) !== contentHash(pathChecks.map((item) => item?.path).sort()))
      fail('TAMPERED_INPUT', 'foreign path check does not match the draft');
    for (const item of pathChecks)
      if (item.exists !== true)
        fail('DRAFT_REJECTED', 'reference does not exist at base', { reference: item.path });
    return [
      ...scan.findings.filter((finding) => finding.confidence === 'lower'),
      ...originNameFindings(
        [
          { field: 'title', text: draft.title },
          { field: 'body', text: draft.body },
        ],
        context,
      ),
    ];
  }
  const current = sections(draft.body, language).get(SECTIONS[language][1])?.join('\n') ?? '';
  for (const match of current.matchAll(/`([^`\n]+)`/g)) {
    const token = match[1];
    if (!verified.includes(token))
      fail('DRAFT_REJECTED', 'unverified reference in Current state', { reference: token });
    const file = pathReference(token);
    if (file) {
      if (file.startsWith('-') || file.split('/').some((part) => part === '..' || part === '.'))
        fail('DRAFT_REJECTED', 'unsafe repository reference');
      const result = await deps.runner({
        executable: 'git',
        args: ['--no-replace-objects', '-C', cwd, 'cat-file', '-e', `${baseSha}:${file}`],
        env: gitBaseEnv(deps.env),
        timeoutMs: 10000,
      });
      if (result.status !== 0)
        fail('DRAFT_REJECTED', 'reference does not exist at base', { reference: token });
    }
  }
  return scan.findings.filter((finding) => finding.confidence === 'lower');
}
async function readViewer(context, deps) {
  const hidden = context.visibility === 'hidden';
  let viewer;
  try {
    viewer = (await remote('viewer-read', context, {}, deps)).result;
  } catch (error) {
    if (hidden) throw error;
    // Unknown writes cannot be recovered without identity.
    return null;
  }
  if (!hidden) return viewer?.login ?? null;
  const login = typeof viewer?.login === 'string' ? viewer.login.trim() : '';
  const isBot = typeof viewer?.type === 'string' && viewer.type.trim().toLowerCase() === 'bot';
  if (!login || isBot)
    fail('VIEWER_UNVERIFIED', 'hidden Capture requires an authenticated non-bot forge login');
  return login;
}
// Label and duplicate inventory of one target. Third-party prose is reduced to tokens and paths.
async function inventory(context, start, deps) {
  const notices = [];
  let labels = [];
  try {
    const listed = (await remote('label-list', context, {}, deps)).result;
    if (!Array.isArray(listed)) fail('INVALID_PAYLOAD', 'incomplete label list');
    labels = [
      ...new Set(listed.map((label) => label.name).filter((name) => allowedLabel(name, context))),
    ].sort();
  } catch {
    notices.push('labels-unavailable');
  }
  const since = new Date(start.getTime() - 90 * STALE_RUNTIME_MS)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z');
  const open = (await remote('issue-list', context, { state: 'open' }, deps)).result;
  const closed = (await remote('issue-list', context, { state: 'closed', since }, deps)).result;
  if (!Array.isArray(open) || !Array.isArray(closed))
    fail('INVALID_PAYLOAD', 'incomplete duplicate inventory');
  const issues = [
    ...new Map(
      [...open, ...closed].map((issue) => [
        issue.number,
        {
          number: issue.number,
          state: issue.state,
          url: issue.url,
          author: issue.author?.login ?? null,
          createdAt: issue.createdAt ?? null,
          tokens: titleTokens(issue.title),
          paths: repositoryPaths(`${issue.title}\n${issue.body}`),
        },
      ]),
    ).values(),
  ];
  return { labels, notices, issues };
}
async function contextRead(input, deps) {
  const reason = stopped(input);
  if (reason) return { stopped: true, reason };
  text(input.cwd, 'cwd');
  if (input.runId !== undefined || input.target?.repository !== undefined)
    return foreignContextRead(input, deps);
  const visibility = resolveVisibility(input.visibility);
  const { ctx, directory } = await location(input.runtimeStateRoot, deps, true);
  const start = now(deps);
  const id = `${start.toISOString().slice(0, 10)}-${(deps.randomBytes ?? randomBytes)(4).toString('hex')}`;
  // Mint a removable run before any forge call. Failures return its id for the caller's exit rule.
  const contextFile = fileAt(directory, 'context', id);
  const shell = {
    runId: id,
    runtimeStateRoot: ctx.cwd,
    cwd: input.cwd,
    target: input.target,
    visibility,
    startedAt: start.toISOString(),
  };
  await persist(ctx, contextFile, shell, true);
  try {
    return await withLock(ctx.cwd, id, deps, async (lockCtx, dir) => {
      const repository = await remote('repository-resolve', shell, {}, deps);
      if (!repository || !['github', 'forgejo'].includes(repository.provider))
        fail('UNSUPPORTED_CAPABILITY', 'capture supports GitHub and Forgejo only');
      const context = { ...shell, repository };
      const hidden = visibility === 'hidden';
      const verifiedViewer = hidden ? await readViewer(context, deps) : null;
      const { labels, notices, issues } = await inventory(context, start, deps);
      const viewer = verifiedViewer ?? (await readViewer(context, deps));
      await persist(lockCtx, contextFile, { ...context, labels, issues, viewer });
      await persist(lockCtx, fileAt(dir, 'state', id), { ...shell, drafts: {} }, true);
      return { runId: id, contextFile, labels, notices, ...(hidden && { repository, viewer }) };
    });
  } catch (error) {
    error.details = { runId: id, ...error.details };
    throw error;
  }
}
// Read-only: resolves and checks a proposed foreign repository before the target question. It
// writes no run file, so a declined proposal leaves nothing behind and uses no slot of the cap.
async function targetProbe(input, deps) {
  const reason = stopped(input);
  if (reason) return { stopped: true, reason };
  text(input.cwd, 'cwd');
  const visibility = resolveVisibility(input.visibility);
  const requested = foreignRepository(input.target?.repository);
  const originShell = {
    cwd: input.cwd,
    target: {
      kind: 'forge',
      ...(input.target?.provider ? { provider: input.target.provider } : {}),
    },
  };
  const repository = await remote('repository-resolve', originShell, {}, deps);
  if (!repository || !['github', 'forgejo'].includes(repository.provider))
    fail('UNSUPPORTED_CAPABILITY', 'capture supports GitHub and Forgejo only');
  const probe = await inspectForeign({ ...originShell, repository }, requested, visibility, deps);
  if (probe.skip) return { offered: false, reason: probe.skip, repository: requested };
  return {
    offered: true,
    notices: probe.notices,
    repository: publicRepository(probe.context.repository),
    viewer: probe.viewer,
    baseSha: probe.baseSha,
    defaultBranch: probe.defaultBranch,
    forgeLanguage: probe.forgeLanguage,
    originVisibility: probe.originVisibility,
    targetVisibility: probe.targetVisibility,
  };
}
const FOREIGN_CONTEXT = (id) => new RegExp(`^context-${id}-t([1-9]\\d*)\\.json$`);
// A confirmed foreign target gets its own context file in the existing run. The core decides reuse:
// a known normalized repository returns its context and allocates no slot of the cap.
async function foreignContextRead(input, deps) {
  const id = runId(input.runId);
  const requested = foreignRepository(input.target?.repository);
  if (input.baseSha !== undefined && !/^[a-f0-9]{40,64}$/.test(input.baseSha))
    fail('INVALID_PAYLOAD', 'baseSha must be an immutable Git oid');
  if (input.language !== undefined && !['de', 'en'].includes(input.language))
    fail('INVALID_PAYLOAD', 'language must be en or de');
  const { directory } = await location(input.runtimeStateRoot, deps, true);
  const primary = await read(fileAt(directory, 'context', id), deps, 'context');
  if (primary.foreign || !primary.repository || primary.cwd !== input.cwd)
    fail('TAMPERED_INPUT', 'foreign context must extend this run from its checkout');
  if (input.visibility !== undefined && resolveVisibility(input.visibility) !== primary.visibility)
    fail('INVALID_PAYLOAD', 'visibility differs from the run');
  return withLock(primary.runtimeStateRoot, id, deps, async (lockCtx, dir) => {
    const known = [];
    for (const name of fs.readdirSync(dir).sort()) {
      const slot = FOREIGN_CONTEXT(id).exec(name);
      if (!slot) continue;
      const file = path.join(dir, name);
      known.push({ slot: Number(slot[1]), file, context: await read(file, deps, 'context') });
    }
    // Base and language are fixed per repository for the run; a reuse cannot change them.
    const reuse = (entry) => {
      if (input.baseSha !== undefined && input.baseSha !== entry.context.baseSha)
        fail('INVALID_PAYLOAD', 'baseSha differs from the confirmed target context', {
          field: 'baseSha',
        });
      if (input.language !== undefined && input.language !== entry.context.forgeLanguage?.value)
        fail('INVALID_PAYLOAD', 'language differs from the confirmed target context', {
          field: 'language',
        });
      return reply(entry, true);
    };
    const reply = (entry, reused) => ({
      runId: id,
      contextFile: entry.file,
      reused,
      labels: entry.context.labels,
      notices: entry.context.notices ?? [],
      repository: publicRepository(entry.context.repository),
      viewer: entry.context.viewer,
      baseSha: entry.context.baseSha,
      forgeLanguage: entry.context.forgeLanguage,
      originVisibility: entry.context.originVisibility,
      targetVisibility: entry.context.targetVisibility,
    });
    const match = (key) => known.find((entry) => repositoryKey(entry.context.repository) === key);
    const existing = match(repositoryKey(requested));
    if (existing) return reuse(existing);
    const origin = { cwd: primary.cwd, target: primary.target, repository: primary.repository };
    const start = now(deps);
    const probe = await inspectForeign(origin, requested, primary.visibility, deps, input.baseSha);
    // A requested old slug may resolve to a repository this run already holds.
    const renamed = !probe.skip && match(repositoryKey(probe.context.repository));
    if (renamed) return reuse(renamed);
    if (known.length >= MAX_FOREIGN_TARGETS)
      fail('BOUNDS_EXCEEDED', `at most ${MAX_FOREIGN_TARGETS} foreign targets per run`);
    if (probe.skip)
      fail(
        probe.skip === 'current-target' ? 'INVALID_PAYLOAD' : 'UNSUPPORTED_CAPABILITY',
        `foreign target unavailable: ${probe.skip}`,
        { reason: probe.skip },
      );
    const { labels, notices, issues } = await inventory(probe.context, start, deps);
    const slot = Math.max(0, ...known.map((entry) => entry.slot)) + 1;
    const file = fileAt(dir, 'context', id, `t${slot}`);
    const { teaLogins: _local, ...context } = probe.context;
    const persisted = await persist(
      lockCtx,
      file,
      {
        ...context,
        runId: id,
        runtimeStateRoot: primary.runtimeStateRoot,
        startedAt: start.toISOString(),
        origin: primary.repository,
        originCanonical: probe.originCanonical,
        originVisibility: probe.originVisibility,
        targetVisibility: probe.targetVisibility,
        baseSha: probe.baseSha,
        forgeLanguage:
          input.language !== undefined
            ? { value: input.language, source: 'user' }
            : probe.forgeLanguage,
        labels,
        notices: [...probe.notices, ...notices],
        issues,
        viewer: probe.viewer,
      },
      true,
    );
    return reply({ file, context: persisted }, false);
  });
}
function deriveEntries(data, visibility) {
  const { draft, candidates, contextHash, baseSha, verified, warnings, revision, pathChecks } =
    data;
  const common = {
    draftId: draft.id,
    title: draft.title,
    body: draft.body,
    labels: draft.labels,
    classification: draft.classification,
    contextHash,
    baseSha,
    verified,
    warnings,
    revision,
    // Only a foreign entry carries the sealed per-path result, so current-target entries keep shape.
    ...(pathChecks ? { pathChecks } : {}),
  };
  return [
    { ...common, id: `${draft.id}:${revision}:create`, action: 'create', target: null },
    ...(visibility === 'hidden' ? [] : candidates).map((candidate) => ({
      ...common,
      id: `${draft.id}:${revision}:comment:${candidate.number}`,
      action: 'comment',
      target: candidate.number,
    })),
  ].map((entry) => seal(entry));
}
async function build(input, deps) {
  const context = await read(input.contextFile, deps, 'context');
  return withLock(context.runtimeStateRoot, context.runId, deps, async (ctx, directory) => {
    const stateFile = fileAt(directory, 'state', context.runId);
    const state = await read(stateFile, deps, 'state');
    const raw = input.draft;
    if (!object(raw)) fail('INVALID_PAYLOAD', 'draft must be an object');
    const id = draftId(raw.id);
    const previous = Object.hasOwn(state.drafts, id) ? state.drafts[id] : undefined;
    if (!previous && Object.keys(state.drafts).length >= 10)
      fail('BOUNDS_EXCEEDED', 'at most ten drafts per run');
    if (previous?.revision >= 1) fail('DRAFT_REJECTED', 'only one revision is allowed');
    if (fs.existsSync(fileAt(directory, 'apply', context.runId, id)))
      fail('ALREADY_APPLIED', 'this draft already has an apply stamp');
    const classification = raw.classification === 'clean' ? 'clean' : 'flagged';
    if (previous?.classification === 'flagged' && classification !== 'flagged')
      fail('DRAFT_REJECTED', 'revision cannot downgrade security classification');
    // A revision stays on the context of its first build, even across a fork with an equal base.
    if (
      previous &&
      (previous.contextFile !== context.inputFile || previous.contextHash !== context.hash)
    )
      fail('DRAFT_REJECTED', 'revision must use the same target context');
    const foreign = context.foreign === true;
    if (foreign && input.baseSha !== undefined && input.baseSha !== context.baseSha)
      fail('INVALID_PAYLOAD', 'baseSha differs from the foreign target context');
    if (foreign && input.language !== undefined && input.language !== context.forgeLanguage.value)
      fail('INVALID_PAYLOAD', 'language differs from the foreign target context');
    const baseSha = foreign ? context.baseSha : input.baseSha;
    const language = foreign ? context.forgeLanguage.value : input.language;
    if (previous && baseSha !== previous.baseSha)
      fail('DRAFT_REJECTED', 'revision must use the same base SHA');
    const proposed = Array.isArray(raw.labels) ? raw.labels : [];
    const labels = [
      ...new Set(
        proposed.filter((label) => context.labels.includes(label) && allowedLabel(label, context)),
      ),
    ];
    const removedLabels = proposed.filter((label) => !labels.includes(label));
    const draft = { id, title: raw.title, body: raw.body, labels, classification };
    const verified = input.verified;
    let pathChecks;
    let textScan;
    if (foreign) {
      if (!Array.isArray(verified) || verified.some((value) => typeof value !== 'string'))
        fail('INVALID_PAYLOAD', 'verified must be a token array');
      // A draft the content checks reject never costs a repository read.
      textScan = checkDraftText(draft, context);
      pathChecks = await checkForeignPaths(foreignPaths(draft, language, verified), context, deps);
    }
    const warnings = await checkDraft(
      draft,
      { language, verified, baseSha, cwd: context.cwd, context, pathChecks, textScan },
      deps,
    );
    const candidates = duplicateCandidates(draft, context.issues, verified);
    const revision = previous ? 1 : 0;
    const data = {
      runId: context.runId,
      runtimeStateRoot: context.runtimeStateRoot,
      cwd: context.cwd,
      contextFile: context.inputFile,
      contextHash: context.hash,
      labelSet: context.labels,
      language,
      baseSha,
      verified,
      draft,
      candidates,
      warnings,
      revision,
      ...(foreign ? { foreign, pathChecks } : {}),
    };
    const entries = deriveEntries(data, context.visibility);
    const file = fileAt(directory, 'writeset', context.runId, `${id}-${revision}`);
    const set = await persist(ctx, file, { ...data, entries }, true);
    await persist(ctx, stateFile, {
      ...state,
      drafts: {
        ...state.drafts,
        [id]: {
          revision,
          classification,
          baseSha,
          contextFile: context.inputFile,
          contextHash: context.hash,
          writeSetHash: set.hash,
        },
      },
    });
    // Foreign previews name the sealed destination, viewer and both visibilities.
    const destination = foreign
      ? {
          ...publicRepository(context.repository),
          viewer: context.viewer,
          originVisibility: context.originVisibility,
          targetVisibility: context.targetVisibility,
          forgeLanguage: context.forgeLanguage,
        }
      : null;
    return {
      writeSetFile: file,
      removedLabels,
      previews: entries.map((entry) => ({
        ...entry,
        candidates,
        ...(destination ? { destination } : {}),
      })),
    };
  });
}
async function recoverCreate(context, entry, deps) {
  if (!context.viewer) return { status: 'unknown', reason: 'viewer-unavailable' };
  let listed;
  try {
    listed = (await remote('issue-list', context, { state: 'open' }, deps)).result;
  } catch {
    return { status: 'unknown', reason: 'recovery-read-failed' };
  }
  if (!Array.isArray(listed)) return { status: 'unknown', reason: 'recovery-read-failed' };
  const earliest = Date.parse(context.startedAt) - RECOVERY_CLOCK_SKEW_MS;
  const matches = listed.filter(
    (issue) =>
      issue.title === entry.title &&
      issue.author?.login?.toLowerCase() === context.viewer.toLowerCase() &&
      Date.parse(issue.createdAt) >= earliest,
  );
  if (matches.length > 1) return { status: 'unknown', reason: 'ambiguous' };
  if (matches.length !== 1) return { status: 'unknown', reason: 'no-match' };
  return { status: 'recovered', number: matches[0].number };
}
async function apply(input, deps) {
  const set = await read(input.writeSetFile, deps, 'writeset');
  return withLock(set.runtimeStateRoot, set.runId, deps, async (ctx, directory) => {
    const context = await read(set.contextFile, deps, 'context');
    if (
      context.hash !== set.contextHash ||
      context.runId !== set.runId ||
      context.cwd !== set.cwd ||
      contentHash(context.labels) !== contentHash(set.labelSet)
    )
      fail('TAMPERED_INPUT', 'write set context changed');
    const state = await read(fileAt(directory, 'state', set.runId), deps, 'state');
    const recorded = state.drafts[set.draft.id];
    if (recorded?.writeSetHash !== set.hash)
      fail('SUPERSEDED_DRAFT', 'write set belongs to a superseded draft');
    if (
      recorded.contextFile !== set.contextFile ||
      recorded.contextHash !== set.contextHash ||
      Boolean(context.foreign) !== Boolean(set.foreign) ||
      (context.foreign &&
        (set.baseSha !== context.baseSha || set.language !== context.forgeLanguage?.value))
    )
      fail('TAMPERED_INPUT', 'write set context changed');
    if (!Array.isArray(input.selected) || input.selected.length !== 1)
      fail('INVALID_PAYLOAD', 'select exactly one entry per draft');
    const selection = input.selected[0];
    const entry = set.entries.find((item) => item.id === selection.id);
    if (!entry || entry.hash !== selection.hash)
      fail('TAMPERED_INPUT', 'selection hash is stale or foreign');
    unseal(entry);
    const hidden = context.visibility === 'hidden';
    if (hidden && entry.action !== 'create')
      fail('INVALID_PAYLOAD', 'hidden Capture only creates issues');
    if (!['create', 'comment'].includes(entry.action))
      fail('INVALID_PAYLOAD', 'invalid capture action');
    if (
      !['clean', 'flagged'].includes(entry.classification) ||
      entry.classification !== set.draft.classification
    )
      fail('DRAFT_REJECTED', 'invalid or inconsistent security classification');
    if (
      entry.labels.some((label) => !context.labels.includes(label) || !allowedLabel(label, context))
    )
      fail('DRAFT_REJECTED', 'foreign or internal label');
    if (
      entry.action === 'comment' &&
      !set.candidates.some((candidate) => candidate.number === entry.target)
    )
      fail('DRAFT_REJECTED', 'foreign comment target');
    const warnings = await checkDraft(
      set.draft,
      {
        language: set.language,
        verified: set.verified,
        baseSha: set.baseSha,
        cwd: set.cwd,
        context,
        pathChecks: set.pathChecks,
      },
      deps,
    );
    const candidates = duplicateCandidates(set.draft, context.issues, set.verified);
    if (
      contentHash(candidates) !== contentHash(set.candidates) ||
      contentHash(warnings) !== contentHash(set.warnings)
    )
      fail('TAMPERED_INPUT', 'draft check or candidates changed');
    const expected = deriveEntries(set, context.visibility).find(
      (item) => item.id === selection.id,
    );
    if (contentHash(expected) !== contentHash(entry))
      fail('TAMPERED_INPUT', 'entry is not derived from the checked draft');
    if (entry.classification === 'flagged' && selection.disclosure !== 'confirmed')
      fail('DISCLOSURE_REQUIRED', 'flagged draft requires disclosure confirmation');
    if (entry.classification === 'clean' && Object.hasOwn(selection, 'disclosure'))
      fail('INVALID_PAYLOAD', 'clean draft must not carry disclosure');
    const acknowledgements = selection.acknowledged ?? [];
    if (
      !Array.isArray(acknowledgements) ||
      warnings.some((warning) => !acknowledgements.includes(warning.id)) ||
      acknowledgements.some((id) => !warnings.some((warning) => warning.id === id))
    )
      fail(
        'ACKNOWLEDGEMENT_REQUIRED',
        'acknowledge every lower-confidence finding for this entry hash',
      );
    const ledgerFile = fileAt(directory, 'apply', set.runId, set.draft.id);
    if (hidden) {
      if (fs.existsSync(ledgerFile))
        fail('ALREADY_APPLIED', 'this draft already has an apply stamp');
      const viewer = await readViewer(context, deps);
      if (viewer.toLowerCase() !== context.viewer?.toLowerCase())
        fail('VIEWER_CHANGED', 'authenticated forge login changed; start a fresh Capture preview');
    }
    const ledger = {
      runId: set.runId,
      runtimeStateRoot: set.runtimeStateRoot,
      draftId: set.draft.id,
      entryHash: entry.hash,
      status: 'pending',
    };
    // Exclusive creation is the once-only boundary, including process loss before settlement.
    await persist(ctx, ledgerFile, ledger, true);
    let number = entry.target;
    let status = 'written';
    let reason;
    try {
      if (entry.action === 'create') {
        const created = await remote(
          'issue-create',
          context,
          { payload: { title: entry.title, body: entry.body, labels: entry.labels } },
          deps,
          true,
        );
        number = created.result?.number;
        if (!Number.isSafeInteger(number) || number < 1)
          fail('UNKNOWN_OUTCOME', 'create returned no issue number');
      } else
        await remote(
          'issue-comment',
          context,
          { number, payload: { body: entry.body } },
          deps,
          true,
        );
    } catch {
      const recovery =
        entry.action === 'create'
          ? await recoverCreate(context, entry, deps)
          : { status: 'unknown', reason: 'comment-outcome-unknown' };
      ({ status, number, reason } = recovery);
    }
    await persist(ctx, ledgerFile, {
      ...ledger,
      status: status === 'unknown' ? 'unknown' : 'written',
      ...(number ? { number } : {}),
    });
    if (status === 'unknown') return { status, reason };
    if (entry.action === 'comment') {
      // Never read an existing thread's prose, including its title, back into the model context.
      const candidate = set.candidates.find((item) => item.number === number);
      return { status, action: 'comment', result: { number, url: candidate.url } };
    }
    try {
      const issue = (await remote('issue-read', context, { number }, deps)).result;
      return {
        status,
        action: entry.action,
        result: { number, title: issue.title, url: issue.url, labels: issue.labels },
        requestedLabels: entry.labels,
        labelsDiffer:
          entry.action === 'create' &&
          contentHash([...(issue.labels ?? [])].sort()) !== contentHash([...entry.labels].sort()),
      };
    } catch {
      return {
        status,
        action: entry.action,
        number,
        url: `https://${context.repository.host}/${context.repository.owner}/${context.repository.repository}/issues/${number}`,
        postReadFailed: true,
      };
    }
  });
}
function runtimeFiles(directory, id) {
  return fs.readdirSync(directory).flatMap((name) => {
    // atomicWrite temporaries retain their target's run id and belong to the same cleanup.
    const targetName = name.replace(/^\.(.+\.json)\.[a-f0-9]{16}\.tmp$/, '$1');
    const output = OUTPUT.exec(targetName);
    const input = INPUT.exec(targetName);
    const fileRun = output?.[2] ?? input?.[1] ?? EXCLUSIVE_TEMP.exec(name)?.[1];
    if (!fileRun || (id && fileRun !== id)) return [];
    const file = path.join(directory, name);
    const info = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!info) return [];
    if (!info.isFile() || info.isSymbolicLink())
      fail('UNSAFE_RUNTIME_STATE', 'capture state is not a regular file');
    return [{ file, info, runId: fileRun, lock: output?.[1] === 'lock' }];
  });
}
async function runRemove(input, deps) {
  const { ctx, directory } = await location(input.runtimeStateRoot, deps);
  if (!directory) return { removed: [] };
  if (input.runId !== undefined) runId(input.runId);
  const ids = [...new Set(runtimeFiles(directory, input.runId).map((file) => file.runId))];
  const removed = [];
  for (const id of ids) {
    const files = runtimeFiles(directory, id);
    if (
      !input.runId &&
      files.some(({ info }) => now(deps).getTime() - info.mtimeMs < STALE_RUNTIME_MS)
    )
      continue;
    const locked = files.find((entry) => entry.lock);
    if (locked) {
      // A stale crashed helper must not retain drafts forever. A live pid, unreadable or malformed
      // lock stays untouched; pid reuse may preserve stale data but can never delete an active run.
      const lock = await readRuntimeInputFile(
        locked.file,
        SEGMENTS,
        false,
        ctx,
        (_kind, message) => new CaptureError('UNSAFE_RUNTIME_STATE', message),
        { namePattern: OUTPUT, strict: true },
      );
      let alive = true;
      if (Number.isSafeInteger(lock.pid) && lock.pid > 0) {
        try {
          process.kill(lock.pid, 0);
        } catch (error) {
          if (error.code === 'ESRCH') alive = false;
        }
      }
      if (alive) {
        if (input.runId) fail('CAPTURE_LOCKED', 'cannot remove a running capture operation');
        continue;
      }
      await guardedUnlink(ctx, locked.file);
    }
    try {
      await withLock(input.runtimeStateRoot, id, deps, async (lockCtx) => {
        const current = runtimeFiles(directory, id).filter((entry) => !entry.lock);
        // Recheck after taking the lock: another build may have refreshed this run meanwhile.
        if (
          !input.runId &&
          current.some(({ info }) => now(deps).getTime() - info.mtimeMs < STALE_RUNTIME_MS)
        )
          return;
        for (const { file } of current) {
          await guardedUnlink(lockCtx, file);
          removed.push(file);
        }
      });
    } catch (error) {
      if (!input.runId && error.code === 'CAPTURE_LOCKED') continue;
      throw error;
    }
  }
  return { removed };
}
const HANDLERS = {
  'target-probe': targetProbe,
  'context-read': contextRead,
  build,
  apply,
  'run-remove': runRemove,
};
export async function executeOperation(operation, input = {}, deps = {}) {
  try {
    if (!CAPTURE_OPERATIONS.includes(operation) || !object(input))
      fail('INVALID_PAYLOAD', 'unknown operation or invalid input');
    if (Object.keys(input).length === 1 && Object.hasOwn(input, 'inputFile')) {
      input = await readRuntimeInputFile(
        input.inputFile,
        SEGMENTS,
        true,
        runtimeContext(deps),
        (kind, message) => new CaptureError('INVALID_PAYLOAD', message),
        { namePattern: INPUT, strict: true },
      );
    }
    const data = await HANDLERS[operation](input, deps);
    return { ok: true, operation, data };
  } catch (error) {
    return errorEnvelope(operation, error);
  }
}
export function errorEnvelope(operation, error) {
  const code =
    error instanceof RuntimeStateError ? 'UNSAFE_RUNTIME_STATE' : (error.code ?? 'INTERNAL_ERROR');
  return {
    ok: false,
    operation: operation ?? null,
    error: { code, message: error.message ?? 'capture failed', details: error.details ?? {} },
  };
}
export function exitCodeFor(envelope) {
  return envelope.ok
    ? 0
    : ['INVALID_PAYLOAD', 'DRAFT_REJECTED', 'TAMPERED_INPUT'].includes(envelope.error.code)
      ? 2
      : 1;
}
