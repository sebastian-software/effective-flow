// Leaf primitives shared by the `remote-tracker` modules.
//
// This module is the bottom of the tracker's import layering: it imports nothing from the package,
// and `remote-tracker-decomposition-core.mjs`, `remote-tracker-github-core.mjs`,
// `remote-tracker-forgejo-core.mjs` and `remote-tracker-core.mjs` all import from it. A symbol
// belongs here when its code consumers span more than one of those modules; a symbol whose only
// consumer is one provider adapter belongs to that adapter instead, which is what keeps this file
// from growing into a second core.

import path from 'node:path';

// The `collaborator-permission-read` levels that count as write access, Forgejo's `owner`
// included. `issue-intake-core.mjs` and `autopilot-appendix-core.mjs` both decide with
// `isWritePermission`. A frozen array rather than an exported Set, whose `add` would let any
// importer widen what counts as write access for every other one.
export const COLLABORATOR_WRITE_PERMISSIONS = Object.freeze([
  'write',
  'admin',
  'owner',
  'maintain',
]);

// Whether a normalized (lowercase) `collaborator-permission-read` level is write access. Anything
// that is not one of those exact strings, null and undefined included, is not.
export function isWritePermission(level) {
  return typeof level === 'string' && COLLABORATOR_WRITE_PERMISSIONS.includes(level);
}

export class RemoteTrackerError extends Error {
  constructor(code, message, details = {}, retryable = false) {
    super(message);
    this.name = 'RemoteTrackerError';
    this.code = code;
    this.details = details;
    this.retryable = retryable;
  }
}

export function fail(code, message, details = {}, retryable = false) {
  throw new RemoteTrackerError(code, message, details, retryable);
}

export function assertPublishable(text, field) {
  const value = requireString(text, field, { allowEmpty: true });
  if (/Generated with (?:Claude Code|Codex)|claude\.ai\/code|Co-Authored-By:/i.test(value)) {
    fail('INVALID_PAYLOAD', `${field} contains prohibited generation attribution`, { field });
  }
  if (carriesApprovalSyntax(value)) {
    fail('INVALID_PAYLOAD', `${field} carries intent approval or withdrawal syntax`, {
      field,
      reason: 'approval-syntax',
    });
  }
  return value;
}

// The human intent-approval syntax (`shared/plan-approval.md`). A person confirms a published plan
// on its pull request with a comment whose whole body is one line,
// `approve-intent <digest> <commit>`, and withdraws it with `withdraw-intent <digest>`. Only that
// exact single-line body is evidence (`parseApprovalCommand`), while the outbound check
// (`carriesApprovalSyntax`) is strictly broader: it refuses text that parses as a command as a
// whole or on any line, and any line that starts with either keyword in any case after any run of
// Unicode whitespace, zero-width characters or quote markers, so no text Effective Flow writes to a
// forge can ever be read back as a person's approval.
export const APPROVAL_COMMAND_KEYWORDS = Object.freeze(['approve-intent', 'withdraw-intent']);
const APPROVAL_SYNTAX_LINE =
  /^[\s>\u00AD\u180E\u200B-\u200F\u2060-\u2064\uFEFF]*(?:approve|withdraw)-intent(?![\p{L}\p{N}_-])/iu;
const ANY_LINE_BREAK = /\r\n?|[\n\v\f\u0085\u2028\u2029]/;
const APPROVE_COMMAND = /^approve-intent ([0-9a-f]{64}) ((?:[0-9a-f]{40}|[0-9a-f]{64}))$/;
const WITHDRAW_COMMAND = /^withdraw-intent ([0-9a-f]{64})$/;

export function carriesApprovalSyntax(text) {
  if (typeof text !== 'string') return false;
  if (parseApprovalCommand(text) !== null) return true;
  return text
    .split(ANY_LINE_BREAK)
    .some((line) => parseApprovalCommand(line) !== null || APPROVAL_SYNTAX_LINE.test(line));
}

// The approval command a comment body states, or null. The body must be exactly one command line
// after line-ending normalization and trimming of surrounding whitespace; anything else, a second
// line, a quote prefix, upper-case hex or a short digest included, is no command.
export function parseApprovalCommand(body) {
  if (typeof body !== 'string') return null;
  const text = body.replace(/\r\n?/g, '\n').trim();
  if (text.includes('\n')) return null;
  const approve = text.match(APPROVE_COMMAND);
  if (approve) return { action: 'approve', digest: approve[1], commit: approve[2] };
  const withdraw = text.match(WITHDRAW_COMMAND);
  if (withdraw) return { action: 'withdraw', digest: withdraw[1] };
  return null;
}

export function requireObject(value, label = 'input') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('INVALID_PAYLOAD', `${label} must be a JSON object`);
  }
  return value;
}

export function requireString(value, label, { allowEmpty = false } = {}) {
  if (typeof value !== 'string' || (!allowEmpty && value.trim() === '')) {
    fail('INVALID_PAYLOAD', `${label} must be ${allowEmpty ? 'a' : 'a non-empty'} string`, {
      field: label,
    });
  }
  return value;
}

export function requireNumber(value, label) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(number) || number <= 0) {
    fail('INVALID_REFERENCE', `${label} must be a positive integer`, { field: label });
  }
  return number;
}

export const ISSUE_STATE_READ_TIMEOUT_MS = 30_000;

export function exactObjectKeys(value, expected, label) {
  requireObject(value, label);
  const keys = Object.keys(value);
  if (keys.length !== expected.length || keys.some((key) => !expected.includes(key))) {
    fail('INVALID_PAYLOAD', `${label} must contain exactly ${expected.join(', ')}`, {
      field: label,
      keys,
    });
  }
}

export function lifecycleSafeString(value, label, { nullable = false } = {}) {
  if (nullable && value === null) return null;
  const text = requireString(value, label).trim();
  if (text.length > 512) {
    fail('INVALID_PAYLOAD', `${label} is too long`, { field: label, maximum: 512 });
  }
  if (/\p{Cc}|<!--|-->/u.test(text)) {
    fail('INVALID_PAYLOAD', `${label} contains unsafe comment or control characters`, {
      field: label,
    });
  }
  return text;
}

export function lifecycleRepository(value) {
  const repository = lifecycleSafeString(value, 'receipt.repository');
  if (!/^[^\s/@]+(?:\/[^\s/@]+)+$/u.test(repository)) {
    fail('INVALID_PAYLOAD', 'receipt.repository must be an owner/repository slug', {
      field: 'receipt.repository',
    });
  }
  return repository;
}

export function lifecycleRepositoryBinding(context = {}) {
  const configured = context.expectedRepository ?? context.repository;
  if (configured === undefined) return undefined;
  if (typeof configured === 'string') return { slug: lifecycleRepository(configured) };
  requireObject(configured, 'receipt repository context');
  const owner = lifecycleSafeString(configured.owner, 'receipt repository context.owner');
  const name = lifecycleSafeString(
    configured.repository ?? configured.name,
    'receipt repository context.repository',
  );
  return {
    slug: lifecycleRepository(configured.slug ?? `${owner}/${name}`),
    host: normalizeHost(configured.host),
  };
}

export function normalizeForgeLifecycleReference(value, label, repository) {
  const reference = lifecycleSafeString(value, label);
  const shorthand = reference.match(/^#?([1-9]\d*)$/);
  if (shorthand) return `#${shorthand[1]}`;
  let parsed;
  try {
    parsed = new URL(reference);
  } catch {
    fail('INVALID_REFERENCE', `${label} must be a forge issue number or issue URL`, {
      field: label,
    });
  }
  if (
    !['http:', 'https:'].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    redact(reference) !== reference
  ) {
    fail('INVALID_REFERENCE', `${label} must be a plain credential-free HTTP(S) issue URL`, {
      field: label,
    });
  }
  if (repository?.host === undefined) {
    fail('INVALID_PAYLOAD', `${label} requires the resolved forge repository host`, {
      field: label,
    });
  }
  let parsedReference;
  try {
    parsedReference = parseReference(reference, { expectedKind: 'issue' });
  } catch (error) {
    if (error instanceof RemoteTrackerError) {
      fail(error.code, error.message, redact(error.details), error.retryable);
    }
    throw error;
  }
  if (
    parsedReference.repository.slug !== repository.slug ||
    normalizeHost(parsedReference.repository.host) !== repository.host
  ) {
    fail('REFERENCE_REPOSITORY_MISMATCH', `${label} belongs to another repository`, {
      expected: `${repository.host}/${repository.slug}`,
      actual: redact(`${parsedReference.repository.host}/${parsedReference.repository.slug}`),
    });
  }
  return `#${parsedReference.number}`;
}

function externalLifecycleUrlHasCredentialMaterial(reference, parsed) {
  if (parsed.username || parsed.password) return true;
  const credentialName =
    /auth(?:orization)?|cookie|credential|pass(?:word)?|secret|session|token|api[_-]?key/i;
  for (const name of parsed.searchParams.keys()) {
    if (credentialName.test(name)) return true;
  }
  const rawFragment = parsed.hash.replace(/^#/, '');
  let fragment = rawFragment;
  try {
    fragment = decodeURIComponent(rawFragment);
  } catch {
    // A malformed escape is not credential evidence by itself; the raw fragment is still screened.
  }
  if (credentialName.test(fragment)) return true;
  return redact(reference) !== reference;
}

export function normalizeExternalLifecycleReference(value, label) {
  const reference = lifecycleSafeString(value, label);
  if (/^#?\d+$/.test(reference)) {
    fail('INVALID_REFERENCE', `${label} must not be an ambiguous bare number`, { field: label });
  }
  if (/^https?:\/\//i.test(reference)) {
    let parsed;
    try {
      parsed = new URL(reference);
    } catch {
      fail('INVALID_REFERENCE', `${label} is not a valid external issue URL`, { field: label });
    }
    if (
      !['http:', 'https:'].includes(parsed.protocol) ||
      externalLifecycleUrlHasCredentialMaterial(reference, parsed)
    ) {
      fail('INVALID_REFERENCE', `${label} must be a credential-free HTTP(S) issue URL`, {
        field: label,
      });
    }
    return reference;
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(reference) || /[\s?&=#@]/u.test(reference)) {
    fail('INVALID_REFERENCE', `${label} must be one tool-native identifier or HTTP(S) URL`, {
      field: label,
    });
  }
  return reference;
}

export function normalizeHost(host) {
  return requireString(host, 'host').trim().toLowerCase().replace(/\.$/, '');
}

function sameRepository(left, right) {
  return (
    normalizeHost(left.host) === normalizeHost(right.host) &&
    left.owner.toLowerCase() === right.owner.toLowerCase() &&
    left.repository.toLowerCase() === right.repository.toLowerCase()
  );
}

export function parseReference(reference, options = {}) {
  const expectedKind = options.expectedKind;
  if (expectedKind && !['issue', 'pull-request'].includes(expectedKind)) {
    fail('INVALID_PAYLOAD', 'expectedKind must be issue or pull-request');
  }

  if (
    typeof reference === 'number' ||
    (typeof reference === 'string' && /^#?\d+$/.test(reference.trim()))
  ) {
    if (!expectedKind) {
      fail('INVALID_REFERENCE', 'a bare reference requires expectedKind', { reference });
    }
    const number = requireNumber(String(reference).replace(/^#/, ''), 'reference');
    return { kind: expectedKind, number, repository: options.repository };
  }

  requireString(reference, 'reference');
  let url;
  try {
    url = new URL(reference);
  } catch {
    fail('INVALID_REFERENCE', 'reference must be a number, #number, or issue/pull-request URL', {
      reference,
    });
  }
  const match = url.pathname.match(/^\/(.+)\/([^/]+)\/(issues|pull|pulls)\/(\d+)\/?$/);
  if (!match)
    fail('INVALID_REFERENCE', 'URL is not an issue or pull-request reference', { reference });
  const kind = match[3] === 'issues' ? 'issue' : 'pull-request';
  if (expectedKind && expectedKind !== kind) {
    fail('INVALID_REFERENCE', `expected ${expectedKind} reference but received ${kind}`, {
      reference,
    });
  }
  const repository = {
    host: normalizeHost(url.hostname),
    owner: decodeURIComponent(match[1]),
    repository: decodeURIComponent(match[2]).replace(/\.git$/i, ''),
  };
  repository.slug = `${repository.owner}/${repository.repository}`;
  if (options.repository && !sameRepository(repository, options.repository)) {
    fail('REFERENCE_REPOSITORY_MISMATCH', 'reference belongs to another repository', {
      expected: options.repository.slug,
      actual: repository.slug,
      host: repository.host,
    });
  }
  return { kind, number: Number(match[4]), repository };
}

// `planning` is the legacy planning-comment marker: no operation writes it any more, and it stays
// for the legacy readers and their fixtures.
const COMMENT_MARKERS = Object.freeze({
  planning: 'effective-flow-plan-issues',
  clarification: 'effective-flow-clarification',
  decomposition: 'effective-flow-decomposition',
  'issue-state': 'effective-flow-issue-state',
  apply: 'effective-flow-apply-issues',
  pr: 'effective-flow-iterate',
  'pr-review': 'effective-flow-pr-review',
});

export function commentMarker(kind) {
  if (!Object.hasOwn(COMMENT_MARKERS, kind)) {
    fail(
      'INVALID_PAYLOAD',
      `comment kind must be one of ${Object.keys(COMMENT_MARKERS).join(', ')}`,
      { kind },
    );
  }
  return COMMENT_MARKERS[kind];
}

// Stamps the marker of one kind onto a body as its leading line. Idempotent on purpose: a body
// that already opens with its marker is returned unchanged instead of collecting a second one.
//
// The check is anchored to the start rather than searching the whole body, and that is a
// correctness requirement, not a style choice. A quote-reply body literally contains an earlier
// marker behind a `>` prefix; a containment check would read that as already stamped and publish
// the reply unmarked. Readers likewise only honour a marker that opens a body, because a marker
// anywhere else is quoted text any person can reproduce by pressing quote.
export function stampMarker(marker, content) {
  const text = content.trim();
  return text.startsWith(`<!-- ${marker} -->`) ? text : `<!-- ${marker} -->\n${text}`;
}

// The two values of the `visibility` configuration key. `standard` is the default and the only
// value under which a marker is stamped; `hidden` is the mode in which nothing on the forge may
// identify the tool. An absent value is `standard`, so every caller that predates hidden mode keeps
// its byte-for-byte output.
export const VISIBILITY_VALUES = Object.freeze(['standard', 'hidden']);

export function resolveVisibility(value, field = 'visibility') {
  if (value === undefined || value === null) return 'standard';
  const visibility = typeof value === 'string' ? value.trim().toLowerCase() : value;
  if (!VISIBILITY_VALUES.includes(visibility)) {
    fail('INVALID_PAYLOAD', `${field} must be one of ${VISIBILITY_VALUES.join(', ')}`, {
      field,
      value,
      supported: [...VISIBILITY_VALUES],
    });
  }
  return visibility;
}

// Product naming a hidden-mode body must not carry. The slug forms (`effective-flow`,
// `effective_flow`, `effectiveflow`) are matched case-insensitively because they are identifiers
// and every marker contains one; the spaced form is matched only as the product's title-cased name,
// because "an effective flow of data" is ordinary English a review reply may legitimately contain.
export const PRODUCT_NAME_PATTERNS = Object.freeze([
  /effective[-_.]?flow/i,
  /\bEffective\s+Flow\b/,
]);

export function assertUndisclosed(text, field) {
  if (PRODUCT_NAME_PATTERNS.some((pattern) => pattern.test(text))) {
    fail('INVALID_PAYLOAD', `${field} names the tool, which hidden mode forbids`, {
      field,
      reason: 'hidden-mode-disclosure',
    });
  }
  return text;
}

// The one place that decides whether a published body carries its marker. Standard mode stamps it
// exactly as `stampMarker` always has. Hidden mode stamps nothing and instead refuses a body that
// names the tool — a hand-written marker included, since every marker contains the product slug —
// so a caller cannot reintroduce through the body what the mode just left out.
export function markBody(marker, content, visibility, field) {
  if (resolveVisibility(visibility) === 'standard') return stampMarker(marker, content);
  return assertUndisclosed(content.trim(), field);
}

// The publishing operations' counterpart of `markBody`: text a mutation posts verbatim (a comment,
// a pull-request title or body, a head branch name). Standard mode returns exactly what
// `assertPublishable` / `requireString` always returned, so its output stays byte-identical; hidden
// mode additionally refuses text that names the tool. The visibility comes from the operation input
// or its payload, the same two places `review-thread-reply` reads it from.
export function publishingVisibility(input, payload) {
  return resolveVisibility(input.visibility ?? payload?.visibility);
}

export function publishedText(value, field, visibility) {
  const text = assertPublishable(value, field);
  return visibility === 'hidden' ? assertUndisclosed(text, field) : text;
}

export function publishedRef(value, field, visibility) {
  const text = requireString(value, field);
  return visibility === 'hidden' ? assertUndisclosed(text, field) : text;
}

// A pull-request title a mutation sets: published text under the caller's visibility, and never
// empty, because an empty title is a refusal on both forges rather than a value either can store.
export function publishedTitle(payload, input) {
  const title = publishedText(payload.title, 'payload.title', publishingVisibility(input, payload));
  if (title.trim() === '') {
    fail('INVALID_PAYLOAD', 'payload.title must not be empty', { field: 'payload.title' });
  }
  return title;
}

export function publishableText(value, field) {
  const text = assertPublishable(value, field);
  if (text.trim() === '') fail('INVALID_PAYLOAD', `${field} must not be empty`, { field });
  return text;
}

// A thread reply is an `iterate` write, so it carries the same marker as that direction's summary
// comment. It is stamped here rather than left to the caller because the marker contract states
// that these markers are never written by hand: the merge gate's guard matches them as exact
// strings, and a caller that forgot the stamp — or reworded it — produced a reply the guard later
// read as a human's, blocking the merge on this tool's own output. Both adapters build the reply
// through this one function, so the body is the same on every forge that serves the write.
//
// Hidden mode (`visibility: hidden`) is the one exception: the reply is published without a marker,
// and `iterate` records the answered thread in its local processed-thread ledger instead.
export function buildThreadReplyBody(payload, visibility) {
  const marker = commentMarker('pr');
  return markBody(
    marker,
    publishableText(payload.body, 'payload.body'),
    visibility,
    'payload.body',
  );
}

// Deliberately not `requireNumber`: that helper guards issue and PR references and therefore
// reports a bad value as INVALID_REFERENCE, while a comment line, a wait bound, or a poll interval
// is payload data whose rejection must stay INVALID_PAYLOAD like every other field of a builder.
export function payloadInteger(value, field) {
  const number =
    typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  if (!Number.isSafeInteger(number) || number <= 0) {
    fail('INVALID_PAYLOAD', `${field} must be a positive integer`, { field, value });
  }
  return number;
}

export function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        /token|secret|password|authorization|cookie/i.test(key) ? '[REDACTED]' : redact(item),
      ]),
    );
  }
  if (typeof value !== 'string') return value;
  // Two guards keep the URL-credential pattern linear, because it runs over whatever an issue or
  // pull-request body carried into a command plan — text this repository does not control. Both
  // guard against the same failure: a quantifier handing its match back one character at a time.
  //
  // The lookbehind is the load-bearing one. `[a-z\d+.-]*` is anchored to the start of a run of
  // those characters, so a 128 000-character run offers the engine one start position instead of
  // 128 000. Without it, every position starts a doomed scan that gives the run back character by
  // character, which is O(n) per position and quadratic over the string. It costs no coverage: a
  // scheme cannot begin midway through such a run anyway, so every start it rejects could only
  // have produced a match another start already covers.
  //
  // The second is the absent `(?::[^\s/@]*)?` after the userinfo. That group used to let its `*`
  // re-consume to the end at every backtrack step of the `+` over the same character class. It was
  // redundant — `[^\s/@]+` already accepts the colon between user and password — so dropping it
  // removed the overlap without narrowing anything.
  //
  // Do not bound the scheme instead. A bound is the obvious fix and it is worse on both counts: it
  // still does its bounded amount of work at every position, and it silently stops redacting a
  // scheme longer than the bound whose tail holds no letter to restart from, while `parseRemote` in
  // `remote-tracker-core.mjs` (see its scheme guard) keeps accepting that same string as a URL. The
  // grammar here is deliberately identical to that guard's.
  return value
    .replace(/(?<![a-z\d+.-])([a-z][a-z\d+.-]*:\/\/)[^\s/@]+@/gi, '$1[REDACTED]@')
    .replace(/\b(?:gh[opusr]_|github_pat_|gitea_)[A-Za-z0-9_=-]+\b/g, '[REDACTED]')
    .replace(/(Authorization\s*:\s*(?:Bearer|token|Basic)\s+)\S+/gi, '$1[REDACTED]')
    .replace(/([?&](?:access_|refresh_)?token=)[^&\s]+/gi, '$1[REDACTED]');
}

// `gh api` selects the host with `--hostname`, but the porcelain commands the pull-request gate
// needs (`pr view`, `pr checks`, `pr merge`) take the repository as `[HOST/]OWNER/REPO` instead.
// They are used deliberately: watching checks and merging with a head-commit guard have no `gh api`
// equivalent, and a merge state read through the same porcelain stays consistent with them.
export function ghRepoArgs(repository) {
  const slug = `${repository.owner}/${repository.repository}`;
  return ['--repo', repository.host === 'github.com' ? slug : `${repository.host}/${slug}`];
}

export const MERGE_METHOD_FLAGS = Object.freeze({
  squash: '--squash',
  merge: '--merge',
  rebase: '--rebase',
});

const DEFAULT_CHECKS_WAIT_MINUTES = 20;

const DEFAULT_CHECKS_INTERVAL_SECONDS = 10;

// Node clamps a `setTimeout` delay above this ceiling to 1 ms. An over-large bound would therefore
// not relax the wait but invert it into an instant, fake timeout — repeated once per gate round —
// so it is rejected rather than accepted and silently reinterpreted.
const MAX_TIMEOUT_MS = 2_147_483_647;

// `gh pr checks --watch` blocks until the checks finish and has no timeout flag of its own, so the
// caller's bound travels with the plan as `timeoutMs` and the process runner enforces it. Without
// that bound a stuck check would hold a run open indefinitely. `--required` is passed only when the
// caller asks for the required-checks-only criterion; the default watches every check.
// Forgejo polling shares these settings.
export function checksWaitSettings(payload) {
  const { sliceMinutes, sliceSeconds } = payload;
  if (sliceMinutes !== undefined && sliceSeconds !== undefined) {
    fail('INVALID_PAYLOAD', 'payload.sliceMinutes and payload.sliceSeconds are mutually exclusive');
  }
  const sliceField = sliceSeconds === undefined ? 'sliceMinutes' : 'sliceSeconds';
  const sliceUnitMs = sliceSeconds === undefined ? 60_000 : 1000;
  const slice = payload[sliceField];
  const sliceMs =
    slice === undefined ? undefined : payloadInteger(slice, `payload.${sliceField}`) * sliceUnitMs;
  const cursor =
    payload.cursor === undefined ? undefined : requireObject(payload.cursor, 'payload.cursor');
  if (cursor !== undefined) {
    if (sliceMs === undefined) {
      fail('INVALID_PAYLOAD', 'payload.cursor requires a check wait slice');
    }
    if (
      !Number.isSafeInteger(cursor.deadlineMs) ||
      cursor.deadlineMs <= 0 ||
      !Number.isSafeInteger(cursor.number) ||
      cursor.number <= 0 ||
      typeof cursor.repository !== 'string' ||
      cursor.repository === '' ||
      typeof cursor.requiredOnly !== 'boolean'
    ) {
      fail('INVALID_PAYLOAD', 'payload.cursor has invalid deadline or binding fields', {
        field: 'payload.cursor',
      });
    }
  }
  const timeoutMs =
    cursor !== undefined
      ? undefined
      : payload.timeoutMs === undefined
        ? payloadInteger(
            payload.timeoutMinutes ?? payload.waitMinutes ?? DEFAULT_CHECKS_WAIT_MINUTES,
            'payload.timeoutMinutes',
          ) * 60_000
        : payloadInteger(payload.timeoutMs, 'payload.timeoutMs');
  if (timeoutMs > MAX_TIMEOUT_MS) {
    fail('INVALID_PAYLOAD', 'payload.timeoutMs exceeds the supported timer ceiling', {
      field: 'payload.timeoutMs',
      value: timeoutMs,
      maximum: MAX_TIMEOUT_MS,
    });
  }
  const intervalSeconds = payloadInteger(
    payload.intervalSeconds ?? DEFAULT_CHECKS_INTERVAL_SECONDS,
    'payload.intervalSeconds',
  );
  if (intervalSeconds > Math.floor(MAX_TIMEOUT_MS / 1000)) {
    fail('INVALID_PAYLOAD', 'payload.intervalSeconds exceeds the supported timer ceiling', {
      field: 'payload.intervalSeconds',
      value: intervalSeconds,
      maximum: Math.floor(MAX_TIMEOUT_MS / 1000),
    });
  }
  return {
    timeoutMs,
    intervalSeconds,
    requiredOnly: payload.requiredOnly === true,
    sliceMs,
    cursor,
  };
}

// The wall clock only converts the persisted deadline to a duration at entry. Monitoring
// that duration on the monotonic clock keeps wall-clock adjustments out of a running slice.
export function checksWaitWindow(settings, wallNow) {
  const deadlineMs = Math.min(
    settings.cursor?.deadlineMs ?? wallNow + settings.timeoutMs,
    wallNow + MAX_TIMEOUT_MS,
  );
  const remainingMs = Math.max(0, deadlineMs - wallNow);
  return { deadlineMs, remainingMs, timeoutMs: Math.min(settings.sliceMs, remainingMs) };
}

export function checksWaitCursor(input, repository, settings, deadlineMs) {
  const slug = repository.provider === 'github' ? repository.slug.toLowerCase() : repository.slug;
  const { cursor } = settings;
  const cursorRepository =
    repository.provider === 'github' && cursor?.repository.startsWith('github:')
      ? cursor.repository.toLowerCase()
      : cursor?.repository;
  const binding = {
    number: prNumber(input),
    repository: `${repository.provider}:${repository.host}/${slug}`,
    requiredOnly: settings.requiredOnly,
  };
  if (
    cursor !== undefined &&
    (cursor.number !== binding.number ||
      cursorRepository !== binding.repository ||
      cursor.requiredOnly !== binding.requiredOnly)
  ) {
    fail('INVALID_PAYLOAD', 'payload.cursor does not match the pull request or wait criterion', {
      field: 'payload.cursor',
    });
  }
  return { ...binding, deadlineMs };
}

// `pr-wake-wait` runs as a host background command, and the helper cannot know the host's own
// background maximum, so it owns one fixed ceiling below the documented 2-hour host bound: a longer
// request is clamped, never rejected. Each poll makes several paginated reads, hence the longer
// default interval than `pr-checks-wait`.
export const WAKE_WAIT_MAX_MINUTES = 90;
export const WAKE_WAIT_DEFAULT_MINUTES = DEFAULT_CHECKS_WAIT_MINUTES;
export const WAKE_WAIT_DEFAULT_INTERVAL_SECONDS = 45;
export const WAKE_RESULT_DIR = 'pr-wake';
const WAKE_FINGERPRINT = /^[a-f0-9]{64}$/;
// The result file name `<wait-id>.json`; `effective-flow-state-pr-wake-core.mjs` lists and prunes
// the directory by the same pattern.
export const WAKE_RESULT_NAME = /^([a-z0-9][a-z0-9-]{0,78})\.json$/;

export function isWakeFingerprint(value) {
  return typeof value === 'string' && WAKE_FINGERPRINT.test(value);
}

// The result file of a background wake: exactly `<runtime root>/.effective-flow/pr-wake/<id>.json`
// as a normalized absolute path. Only the shape is checked here; `remote-tracker-core.mjs` proves
// the runtime root and writes, reads and removes it through the runtime-state guard.
export function wakeResultPath(value) {
  const field = 'payload.resultPath';
  requireString(value, field);
  const name = path.basename(value);
  const directory = path.dirname(value);
  const stateDirectory = path.dirname(directory);
  const match = WAKE_RESULT_NAME.exec(name);
  if (
    !path.isAbsolute(value) ||
    path.normalize(value) !== value ||
    match === null ||
    path.basename(directory) !== WAKE_RESULT_DIR ||
    path.basename(stateDirectory) !== '.effective-flow' ||
    path.dirname(stateDirectory) === stateDirectory
  ) {
    fail(
      'INVALID_PAYLOAD',
      `${field} must name <runtime root>/.effective-flow/${WAKE_RESULT_DIR}/<wait-id>.json`,
      { field },
    );
  }
  return { resultPath: value, runtimeRoot: path.dirname(stateDirectory), waitId: match[1] };
}

// The settings of one `pr-wake-wait` call. Exactly one mode: `snapshotOnly: true` returns the
// current fingerprint, otherwise `baseline` is a fingerprint returned earlier and the call waits
// until a fresh one differs. The minimum interval is the positive-integer floor `checksWaitSettings`
// enforces.
export function wakeWaitSettings(payload = {}) {
  requireObject(payload, 'payload');
  if (payload.snapshotOnly !== undefined && typeof payload.snapshotOnly !== 'boolean') {
    fail('INVALID_PAYLOAD', 'payload.snapshotOnly must be a boolean', {
      field: 'payload.snapshotOnly',
    });
  }
  const snapshotOnly = payload.snapshotOnly === true;
  if (payload.baseline !== undefined) {
    if (typeof payload.baseline !== 'string' || !WAKE_FINGERPRINT.test(payload.baseline)) {
      fail('INVALID_PAYLOAD', 'payload.baseline must be a fingerprint pr-wake-wait returned', {
        field: 'payload.baseline',
      });
    }
    if (snapshotOnly) {
      fail('INVALID_PAYLOAD', 'payload.baseline and payload.snapshotOnly exclude each other', {
        field: 'payload.baseline',
      });
    }
  } else if (!snapshotOnly) {
    fail('INVALID_PAYLOAD', 'pr-wake-wait requires payload.baseline or payload.snapshotOnly', {
      field: 'payload.baseline',
    });
  }
  const requestedMinutes = payloadInteger(
    payload.timeoutMinutes ?? WAKE_WAIT_DEFAULT_MINUTES,
    'payload.timeoutMinutes',
  );
  const timeoutMinutes = Math.min(requestedMinutes, WAKE_WAIT_MAX_MINUTES);
  const intervalSeconds = payloadInteger(
    payload.intervalSeconds ?? WAKE_WAIT_DEFAULT_INTERVAL_SECONDS,
    'payload.intervalSeconds',
  );
  if (intervalSeconds > WAKE_WAIT_MAX_MINUTES * 60) {
    fail('INVALID_PAYLOAD', 'payload.intervalSeconds exceeds the wake-wait ceiling', {
      field: 'payload.intervalSeconds',
      value: intervalSeconds,
      maximum: WAKE_WAIT_MAX_MINUTES * 60,
    });
  }
  return {
    snapshotOnly,
    ...(payload.baseline === undefined ? {} : { baseline: payload.baseline }),
    timeoutMinutes,
    timeoutMs: timeoutMinutes * 60_000,
    clamped: requestedMinutes > timeoutMinutes,
    intervalSeconds,
    ...(payload.resultPath === undefined ? {} : wakeResultPath(payload.resultPath)),
  };
}

export function mergeMethod(payload) {
  const method = requireString(payload.method ?? payload.mergeMethod, 'payload.method')
    .trim()
    .toLowerCase();
  if (!Object.hasOwn(MERGE_METHOD_FLAGS, method)) {
    fail('INVALID_PAYLOAD', 'payload.method must be squash, merge, or rebase', {
      field: 'payload.method',
      value: method,
      supported: Object.keys(MERGE_METHOD_FLAGS),
    });
  }
  return method;
}

// A repository configured with `squash_merge_commit_title: COMMIT_OR_PR_TITLE` lets GitHub take the
// single commit's subject instead of the pull-request title, so the subject the gate verified and
// the subject that actually gets published can differ — and a squash subject that is not a
// Conventional Commit drops the change from the changelog without a word. Pinning it closes that
// gap. Only a squash carries one here: a rebase creates no commit of its own and a merge commit's
// subject is not the release signal, so a subject supplied for either is a caller mistake rather
// than something to swallow.
export function mergeSubject(payload, method) {
  if (payload.subject === undefined || payload.subject === null) return undefined;
  if (method !== 'squash') {
    fail('INVALID_PAYLOAD', 'payload.subject applies only to a squash merge', {
      field: 'payload.subject',
      method,
    });
  }
  return publishableText(payload.subject, 'payload.subject');
}

export function mergeBody(input, payload, method) {
  if (payload.body === undefined || payload.body === null) return undefined;
  const field = 'payload.body';
  if (method !== 'squash') {
    fail('INVALID_PAYLOAD', `${field} applies only to a squash merge`, { field, method });
  }
  const body = publishedText(payload.body, field, publishingVisibility(input, payload));
  if (body.trim() === '' || body.includes('\0')) {
    fail('INVALID_PAYLOAD', `${field} must contain commit text without NUL`, { field });
  }
  return body;
}

// The expected head SHA is the merge guard, so it is validated as a full object name rather than as
// free text: an abbreviated or malformed value can never equal the head the forge reports, and
// rejecting it here keeps that caller error an INVALID_PAYLOAD instead of a late, confusing
// mismatch. Both SHA-1 and SHA-256 object names are accepted.
export function expectedHeadSha(payload) {
  const value = requireString(
    payload.expectedHeadSha ?? payload.headSha,
    'payload.expectedHeadSha',
  ).trim();
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(value)) {
    fail('INVALID_PAYLOAD', 'payload.expectedHeadSha must be a full commit SHA', {
      field: 'payload.expectedHeadSha',
    });
  }
  return value.toLowerCase();
}

export function jsonStdin(payload) {
  return `${JSON.stringify(payload)}\n`;
}

export function issueNumber(input) {
  return requireNumber(input.number ?? input.issue, 'issue number');
}

// `issue-close` takes an issue number and nothing else: the state, and on GitHub its reason, are
// literals of the plan builders. A caller-supplied value is refused rather than dropped. `state`
// is the field that makes this a guard rather than a nicety — it is the wire key on both providers
// and the one a caller reaches for first, so accepting `state: 'open'` and sending `closed` would
// not drop a nuance but silently invert the transition into its opposite. A caller-supplied reason
// is refused for its own reason: this operation only ever transitions an issue that was assessed as
// completed, and Forgejo states no state reason at all, so the field would carry one legal value on
// one provider and none on the other.
//
// Both levels are inspected. The builders read `input.payload ?? input`, so a field set beside a
// `payload` object would otherwise never be looked at — harmless for the plan that is built, but
// this guard is the operation's stated contract and a contract that silently skips half its input
// is not one.
const ISSUE_CLOSE_REJECTED_FIELDS = Object.freeze([
  'state',
  'reason',
  'stateReason',
  'state_reason',
]);

export function assertNoIssueCloseStateOverride(input) {
  const sources =
    input.payload === undefined
      ? [[input, 'payload']]
      : [
          [input.payload, 'payload'],
          [input, 'input'],
        ];
  for (const [source, label] of sources) {
    if (source === null || typeof source !== 'object') continue;
    for (const field of ISSUE_CLOSE_REJECTED_FIELDS) {
      if (source[field] !== undefined) {
        fail('INVALID_PAYLOAD', 'issue-close takes an issue number and no state or reason field', {
          field: `${label}.${field}`,
        });
      }
    }
  }
}

export function prNumber(input) {
  return requireNumber(input.number ?? input.pullRequest, 'pull-request number');
}

export function mutationPlan(executable, args, stdin, metadata = {}) {
  return { executable, args, ...(stdin === undefined ? {} : { stdin }), ...metadata };
}

// The flags that select the instance of a `gt api` call: `--host` takes the instance URL, which is
// what a matched login is named after. A bare host name means `https`.
export function gtHostArgs(repository) {
  return ['--host', repository.login ?? repository.host];
}

// One builder for every Forgejo `gt api` read. `--include` is not a convenience here: gt exits 1 on
// every status outside 2xx and prints the response body either way, so only the status line the flag
// writes to stderr tells a 404 from a 502 or from a connection that never answered. Without it a
// refused combined-status read could not be told from a lost one, and neither may read as "this
// repository has no CI". The same header block yields `X-Total-Count`, which is the only sound
// truncation guard this endpoint offers.
//
// The flag is a transport attestation and nothing more. `head_commit_id` is a request-body field
// and cannot be probed at all, so a server older than the Gitea 1.16 API surface would ignore it
// silently and leave the merge race unguarded — see `mergeHeadGuard` in `remote-tracker-core.mjs`,
// which closes no race of its own. `metadata` (for example `{ timeoutMs }`) is spread onto the plan.
export function gtApiReadPlan(repository, endpoint, metadata = {}) {
  return mutationPlan(
    'gt',
    ['api', endpoint, '--include', ...gtHostArgs(repository)],
    undefined,
    metadata,
  );
}

// Forgejo clamps `limit` to `MAX_RESPONSE_ITEMS` (default 50, operator-configurable) and pages at
// 30 when it is omitted, so this value is a request rather than a guarantee. Every raw-API list read
// below therefore pages until the forge stops answering and checks `X-Total-Count` instead of
// comparing what came back against what was asked for.
export const FORGEJO_PAGE_LIMIT = 100;

export function forgejoPagedEndpoint(endpoint, page, limit = FORGEJO_PAGE_LIMIT) {
  const query = new URLSearchParams({ limit: String(limit), page: String(page) });
  return `${endpoint}${endpoint.includes('?') ? '&' : '?'}${query}`;
}

// The two Forgejo list endpoints, built once and shared by the plan builder — which answers with
// page 1 as the preview — and by the reader that pages them. Keeping one builder is what makes the
// preview and the executed request provably the same request.
//
// `type=issues` is mandatory rather than decorative. `ListIssues` defaults `type` to
// `optional.None`, which returns issues **and** pull requests together, and an unrecognized value
// falls through to that same default with no error path — so a port that dropped or misspelled it
// would return a plausible superset that nothing downstream could tell apart. The client-side
// `pull_request` filter is the second line of defence, not the first.
// `since` (both providers: issues updated at or after this UTC instant) bounds a listing at the
// forge; a value outside the plain second-precision form is refused rather than passed through.
export function issueListSince(input) {
  if (input.since === undefined) return null;
  if (
    typeof input.since !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(input.since) ||
    !Number.isFinite(Date.parse(input.since))
  )
    fail('INVALID_PAYLOAD', 'since must be a UTC timestamp YYYY-MM-DDTHH:MM:SSZ');
  return input.since;
}

export function forgejoIssueListEndpoint(input, repository) {
  const query = new URLSearchParams({ state: input.state ?? 'all', type: 'issues' });
  const since = issueListSince(input);
  if (since) query.set('since', since);
  // One single-label query per variant. `/issues?labels=`
  // resolves label **names** and means **AND** — `count(*) = len(includedLabelIDs)` — so a
  // multi-label value would intersect rather than union. `labelQueryVariants` in
  // `remote-tracker-core.mjs` exists to express OR across label *spellings* (`effective-flow-fix` ∪
  // `firmo-fix`), which no endpoint offers by name, and it already emits one single-label query per
  // variant. Nothing about this endpoint obsoletes it, and collapsing its variants into one
  // `labels=` value would silently intersect them.
  if (input.labels?.length) query.set('labels', input.labels.join(','));
  return `repos/${repository.owner}/${repository.repository}/issues?${query}`;
}

// No label filter, and none may be added here. `/pulls?labels=` takes numeric label **IDs** as
// repeated parameters and means OR; a label *name* fails `StringsToInt64s` and the forge answers
// HTTP 500 rather than an empty result. Filtering pull requests by label would need a name-to-ID
// resolution step first.
export function forgejoPullListEndpoint(input, repository) {
  const query = new URLSearchParams({ state: input.state ?? 'open' });
  return `repos/${repository.owner}/${repository.repository}/pulls?${query}`;
}

// ---- Remote repository content reads ------------------------------------------------------------
//
// `repository-base-read`, `repository-paths-check` and `repository-forge-language-read` address a
// repository the caller names explicitly, at a commit it names by OID. Both provider adapters build
// their URLs from the two helpers below, so a path reaches either forge only percent-encoded per
// segment and an OID only as a full hexadecimal object name.

// The per-read bound of every repository content request: one bounded JSON read, not a wait.
export const REPOSITORY_READ_TIMEOUT_MS = 60_000;

// A full SHA-1 or SHA-256 object name in lowercase.
export const COMMIT_OID_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

// A full SHA-1 or SHA-256 object name, normalized to lowercase.
export function requireCommitOid(value, field = 'oid') {
  const oid = requireString(value, field).trim().toLowerCase();
  if (!COMMIT_OID_PATTERN.test(oid)) {
    fail('INVALID_PAYLOAD', `${field} must be a full 40- or 64-character hexadecimal OID`, {
      field,
    });
  }
  return oid;
}

// A repository-relative path as URL path segments. The callers validate the path first; encoding
// each segment keeps `/` as the only separator that reaches the forge.
export function encodeRepositoryPath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

// The one project-setup ADR location `repository-forge-language-read` reads remotely; the local
// resolver's marker and directory search is deliberately not mirrored.
export const FORGE_LANGUAGE_ADR_PATH = 'docs/adr/effective-flow-project-setup.md';
