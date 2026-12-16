// System-state link resolution and the path predicates it shares with `system-state-core.mjs`
// (`src/shared/system-state.md` owns the link-safety rule this module applies).
//
// A link resolves relative to its layer file and is then contained: lexically against the allowed
// roots, and on the working tree also by `realpath`. `..` segments are allowed while the result
// stays inside an allowed root. The allowed roots are the checkout root and, in hidden mode, the
// hidden system directory and the hidden ADR directory. At a commit a checkout target's mode comes
// from its parent tree, never the filesystem. The module reads only metadata (`lstat`, `realpath`,
// `stat`), never file content, and has no CLI of its own.

import path from 'node:path';
import { extractLinkTargets } from './system-state-forms-core.mjs';

// The hidden system directory's segments below `RUNTIME_STATE_ROOT`.
export const HIDDEN_SEGMENTS = Object.freeze(['.effective-flow', 'system']);

// The hidden ADR directory's segments below `RUNTIME_STATE_ROOT`.
export const HIDDEN_ADR_SEGMENTS = Object.freeze(['.effective-flow', 'adr']);

export const DROP_REASONS = Object.freeze([
  'url',
  'absolute',
  'invalid',
  'escapes-root',
  'reserved-directory',
  'symlink-escape',
  'not-regular',
  'missing',
]);

const RESERVED_SEGMENTS = Object.freeze(['.git', '.effective-flow']);

// Whether a root-relative POSIX path lies inside `.git/` or `.effective-flow/`, or passes a `.git`
// segment anywhere.
export function reservedRelative(relative) {
  const segments = relative.split('/');
  if (RESERVED_SEGMENTS.includes(segments[0].toLowerCase())) return true;
  return segments.some((segment) => segment.toLowerCase() === '.git');
}

// The hidden root a root-relative POSIX path lies in: `system`, `adr`, or null. Segments match
// exactly and case-sensitively.
function hiddenRootOf(relative) {
  const [first, second] = relative.split('/');
  if (first === HIDDEN_SEGMENTS[0] && second === HIDDEN_SEGMENTS[1]) return 'system';
  if (first === HIDDEN_ADR_SEGMENTS[0] && second === HIDDEN_ADR_SEGMENTS[1]) return 'adr';
  return null;
}

// Whether a reserved path is still reserved for a target in a hidden root: the hidden system and
// ADR directories are exempt only from the first-segment `.effective-flow` rule, never from the
// `.git` rule at any depth.
function reservedForHidden(relative, hiddenRoot) {
  if (hiddenRoot === null) return reservedRelative(relative);
  return relative.split('/').some((segment) => segment.toLowerCase() === '.git');
}

export function toPosix(relative) {
  return relative.split(path.sep).join('/');
}

export function inside(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function dropped(target, reason) {
  return { kind: 'dropped', target, reason };
}

// The returned form of a resolved target: checkout-relative for `root: checkout`, relative to the
// hidden system directory for `root: system`, relative to the hidden ADR directory for
// `root: adr`, and `.` for the root itself.
function resolved(target, root, relative) {
  return { kind: 'link', target, path: relative === '' ? '.' : relative, root };
}

// Resolves one link target of a layer file in `directory` (absolute). `layout` carries `hidden`,
// `linkRoot` (the checkout root links are contained against), `systemAbsolute`, `adrAbsolute`
// (the hidden ADR directory, hidden mode only) and `linkReader`
// (the commit reader for checkout targets, or null on the working tree). Returns a resolved link, a
// dropped entry, or null for a pure fragment or query.
async function resolveLink(context, layout, directory, target) {
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(target) || target.startsWith('//')) {
    return dropped(target, 'url');
  }
  const bare = target.replace(/[?#].*$/, '');
  if (bare === '') return null;
  let decoded;
  try {
    decoded = decodeURIComponent(bare);
  } catch {
    return dropped(target, 'invalid');
  }
  if (decoded.includes('\0')) return dropped(target, 'invalid');
  if (decoded.startsWith('/') || decoded.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(decoded)) {
    return dropped(target, 'absolute');
  }
  const absolute = path.resolve(directory, decoded);
  if (!inside(layout.linkRoot, absolute)) return dropped(target, 'escapes-root');
  const relative = toPosix(path.relative(layout.linkRoot, absolute));
  const hiddenRoot = layout.hidden && relative !== '' ? hiddenRootOf(relative) : null;
  if (relative !== '' && reservedForHidden(relative, hiddenRoot)) {
    return dropped(target, 'reserved-directory');
  }
  const root = hiddenRoot ?? 'checkout';
  let returned = relative;
  if (hiddenRoot === 'system') returned = toPosix(path.relative(layout.systemAbsolute, absolute));
  if (hiddenRoot === 'adr') returned = toPosix(path.relative(layout.adrAbsolute, absolute));

  // A checkout target at a commit: its mode comes from its parent tree, never the filesystem.
  // Hidden system and ADR targets are in no commit and are checked on the working tree.
  if (hiddenRoot === null && layout.linkReader) {
    const found = await layout.linkReader.entry(relative);
    if (found === null) return dropped(target, 'missing');
    if (found.kind === 'other') return dropped(target, 'not-regular');
    return resolved(target, root, returned);
  }

  const { fs } = context;
  try {
    await fs.lstat(absolute);
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return dropped(target, 'missing');
    return dropped(target, 'not-regular');
  }
  let real;
  let realRoot;
  try {
    real = await fs.realpath(absolute);
    realRoot = await fs.realpath(layout.linkRoot);
  } catch {
    return dropped(target, 'missing');
  }
  if (!inside(realRoot, real)) return dropped(target, 'symlink-escape');
  const realRelative = toPosix(path.relative(realRoot, real));
  // The real path's classification decides: a reserved real path is accepted only inside the
  // hidden system directory, or inside the hidden ADR directory for an ADR target.
  const realHidden = layout.hidden && realRelative !== '' ? hiddenRootOf(realRelative) : null;
  if (
    realRelative !== '' &&
    (reservedForHidden(realRelative, realHidden) || (realHidden === 'adr' && hiddenRoot !== 'adr'))
  ) {
    return dropped(target, 'symlink-escape');
  }
  // An ADR target's real path stays inside the unresolved hidden ADR directory, so a symlinked
  // `.effective-flow/adr` never labels checkout or system content as `root: adr`.
  if (hiddenRoot === 'adr' && !inside(path.join(realRoot, ...HIDDEN_ADR_SEGMENTS), real)) {
    return dropped(target, 'symlink-escape');
  }
  // Like a commit entry, only a regular file or a directory is a target: a FIFO, socket or device
  // is dropped, whether named directly or reached through a contained symlink.
  try {
    const info = await fs.stat(real);
    if (!info.isFile() && !info.isDirectory()) return dropped(target, 'not-regular');
  } catch {
    return dropped(target, 'missing');
  }
  return resolved(target, root, returned);
}

// The resolved links and dropped targets of `lines`, a layer file's lines in the system directory.
// Two fragments of one file are one link: the first target names it.
export async function resolveLinks(context, layout, lines) {
  const links = [];
  const drops = [];
  for (const target of extractLinkTargets(lines)) {
    const result = await resolveLink(context, layout, layout.systemAbsolute, target);
    if (result === null) continue;
    if (result.kind !== 'link') drops.push({ target, reason: result.reason });
    else if (!links.some((link) => link.path === result.path && link.root === result.root)) {
      links.push({ target, path: result.path, root: result.root });
    }
  }
  return { links, dropped: drops };
}
