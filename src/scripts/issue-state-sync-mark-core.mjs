// The delivery mark of `issue-state-sync.mjs`, one per repository, target branch and plan directory:
// the target commit a reconciliation was advanced past, the time its last issue scan started and the
// issues and deliveries it left unsettled. Private runtime state in
// `<runtimeRoot>/.effective-flow/issue-state-sync/<key>.json`, never tracked configuration.
// `discover` only reads it; `advance`, after cleanup applied what discovery found, is its one writer.
//
// A missing, unreadable, oversized, malformed or other-version file is no mark: the next discovery
// scans everything again, which costs reads but never skips a delivery.

import { createHash } from 'node:crypto';
import nodeFs from 'node:fs';
import path from 'node:path';
import {
  ReadFailure,
  gitReader,
  validateInput as validateRepositoryInput,
} from './issue-plan-core.mjs';
import { externalIssueValueValid } from './plan-lint-core.mjs';
import {
  RUNTIME_STATE_DIR,
  RuntimeStateError,
  assertDirectoryChain,
  atomicWrite,
  ensureGuardedDirectory,
  gitBaseEnv,
  resolveRuntimeRoot,
} from './runtime-state-guard.mjs';
import {
  closedKeys,
  invalid,
  isNumber,
  isObject,
  readConfiguration,
  readSquashAttempts,
  skipReason,
  squashDeliveryCheck,
  trackerReader,
} from './issue-state-sync-session-core.mjs';

const SEGMENTS = [RUNTIME_STATE_DIR, 'issue-state-sync'];
const STATE_KEYS = [
  'version',
  'repository',
  'baseBranch',
  'planDir',
  'mark',
  'scannedAt',
  'unsettled',
];
const MAX_STATE_BYTES = 4 * 1024 * 1024;
const MAX_HOLD = 10_000;
export const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
export const UTC_SECOND = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;

export const utcSecond = (date = new Date()) => date.toISOString().replace(/\.\d{3}Z$/, 'Z');

export const isReference = (value) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length === 1 &&
  (isNumber(value.issue) || externalIssueValueValid(value.externalIssue));

// An unsettled entry: a bare reference, an issue whose record is unsettled, or `{ reference, event }`
// for a delivery not yet settled on that issue. A guarded attempt may have only a PR number
// until its result is known and reachable.
export const isUnsettledEntry = (value) =>
  isReference(value) ||
  (isObject(value) &&
    Object.keys(value).sort().join() === 'event,reference' &&
    isReference(value.reference) &&
    isObject(value.event) &&
    isNumber(value.event.pullRequest) &&
    (Object.keys(value.event).join() === 'pullRequest' ||
      (Object.keys(value.event).sort().join() === 'commit,pullRequest' &&
        typeof value.event.commit === 'string' &&
        OBJECT_ID.test(value.event.commit))));

// The same entry in its one key order, so equal entries serialize equally.
export const unsettledEntry = (reference, event) =>
  event === undefined
    ? reference
    : {
        reference,
        event: {
          pullRequest: event.pullRequest,
          ...(event.commit === undefined ? {} : { commit: event.commit }),
        },
      };

export const referenceOf = (entry) => (isReference(entry) ? entry : entry.reference);

// Each reference or entry once, in the order first given.
export const uniqueReferences = (references) => [
  ...new Map(references.map((reference) => [JSON.stringify(reference), reference])).values(),
];

// The identity a mark belongs to: the repository the forge names for `cwd`, as `<host>/<slug>`.
export function repositoryKey({ host, slug }) {
  if (typeof host !== 'string' || typeof slug !== 'string' || host === '' || slug === '') {
    throw new ReadFailure('repository-resolve-failed', null);
  }
  return `${host}/${slug}`;
}

const stateName = ({ repository, baseBranch, planDir }) =>
  `${createHash('sha256')
    .update(JSON.stringify([repository, baseBranch, planDir]))
    .digest('hex')
    .slice(0, 32)}.json`;

// The stored state of `identity`, or null for no usable mark.
export async function readMark(identity, runtimeRoot, deps) {
  try {
    const context = { runner: deps.runner, env: gitBaseEnv() };
    const { cwd } = await resolveRuntimeRoot(context, runtimeRoot);
    const directory = path.join(cwd, ...SEGMENTS);
    if (!(await assertDirectoryChain(cwd, directory, { allowMissing: true }))) return null;
    const file = path.join(directory, stateName(identity));
    const info = nodeFs.lstatSync(file);
    if (!info.isFile() || info.size > MAX_STATE_BYTES) return null;
    const state = JSON.parse(nodeFs.readFileSync(file, 'utf8'));
    const valid =
      state !== null &&
      typeof state === 'object' &&
      !Array.isArray(state) &&
      Object.keys(state).sort().join() === [...STATE_KEYS].sort().join() &&
      state.version === 1 &&
      state.repository === identity.repository &&
      state.baseBranch === identity.baseBranch &&
      state.planDir === identity.planDir &&
      typeof state.mark === 'string' &&
      OBJECT_ID.test(state.mark) &&
      (state.scannedAt === null ||
        (typeof state.scannedAt === 'string' && UTC_SECOND.test(state.scannedAt))) &&
      Array.isArray(state.unsettled) &&
      state.unsettled.every(isUnsettledEntry);
    return valid ? state : null;
  } catch {
    return null;
  }
}

async function writeMark(identity, runtimeRoot, deps, { mark, scannedAt, unsettled }) {
  const context = { runner: deps.runner, env: gitBaseEnv() };
  const { cwd } = await resolveRuntimeRoot(context, runtimeRoot);
  let directory = cwd;
  for (const segment of SEGMENTS) {
    directory = path.join(directory, segment);
    await ensureGuardedDirectory(context, directory);
  }
  const content = { version: 1, ...identity, mark, scannedAt, unsettled };
  await atomicWrite(
    context,
    path.join(directory, stateName(identity)),
    `${JSON.stringify(content)}\n`,
  );
}

// Whether `commit` is `descendant` or one of its ancestors; a failed or impossible read is no.
export async function isAncestor(git, commit, descendant) {
  try {
    await git(['merge-base', '--is-ancestor', commit, descendant], 'target-read-failed');
    return true;
  } catch (error) {
    if (!(error instanceof ReadFailure)) throw error;
    return false;
  }
}

const OUTCOMES = [
  'skipped',
  'unchanged',
  'planned',
  'applied',
  'partial',
  'instructions',
  'blocked',
];
const isDelivery = (value) =>
  isObject(value) &&
  Object.keys(value).length === 3 &&
  isReference(value.reference) &&
  isNumber(value.pullRequest) &&
  typeof value.commit === 'string' &&
  OBJECT_ID.test(value.commit);
const isResult = (value) =>
  isObject(value) &&
  isReference(value.reference) &&
  OUTCOMES.includes(value.outcome) &&
  (value.settled === undefined ||
    (Array.isArray(value.settled) && value.settled.every(Number.isSafeInteger))) &&
  (value.confirmed === undefined || typeof value.confirmed === 'boolean') &&
  (value.writable === undefined || typeof value.writable === 'boolean');

// The unsettled entries `advance` stores. The issue of each is known, so none holds the mark; the
// next discovery revisits each until it settles. A delivery, from `deliveries` or an evented entry
// discovery reported, stays stored with its event while its results did not carry it out: none (as
// when its group's call or its read failed), or a `blocked`, `partial` or `planned` one, or an
// external `instructions` one not confirmed. A skip is permanent, and a delivery in a result's
// `settled` is done. One carried out but not settled, as behind another open plan or with the
// external done state unset, keeps its event when no readable record of the runner's own holds it:
// on an external tracker, or beside a `writable: false` result, whose status comment a guard or
// another login's comment kept from being written. Otherwise the record holds it, so only its issue
// is stored. An attempt with no known commit keeps its PR number until that delivery settles.
// A bare reference the discovery reported stays unless its issue is gone or an evented entry of it
// is stored; discovery reports it again only while its record is unsettled.
export function storedEntries(results, deliveries, unsettled, external, attempts = []) {
  const key = (reference) => JSON.stringify(reference);
  const ownOf = (reference) => results.filter((result) => key(result.reference) === key(reference));
  const notCarried = (result) =>
    ['blocked', 'partial', 'planned'].includes(result.outcome) ||
    (external && result.outcome === 'instructions' && result.confirmed !== true);
  // A result whose evidence for the delivery could not be read, so its empty projection is no
  // verdict: the merge evidence lacked the author's permission, or a plan was unreadable.
  const unjudged = (result, event) =>
    Array.isArray(result.reports) &&
    result.reports.some(
      (report) =>
        report?.code === 'plan-unreadable' ||
        (report?.code === 'merge-unverified' &&
          report.retryable === true &&
          report.pullRequest === event.pullRequest),
    );
  const evented = [];
  const handled = [];
  const candidates = uniqueReferences([
    ...deliveries.map((delivery) => unsettledEntry(delivery.reference, delivery)),
    ...unsettled
      .filter((entry) => !isReference(entry))
      .map((entry) => unsettledEntry(entry.reference, entry.event)),
  ]);
  for (const entry of candidates) {
    const own = ownOf(entry.reference);
    const attemptOnly = entry.event.commit === undefined;
    const settles = (result) => (result.settled ?? []).includes(entry.event.pullRequest);
    const open = own.some((result) => unjudged(result, entry.event)) && !own.some(settles);
    const blocked = attempts.some(
      (attempt) => attempt.number === entry.event.pullRequest && attempt.status !== 'verified',
    );
    if (own.some((result) => result.reason === 'issue-not-found')) continue;
    if (blocked || own.length === 0 || own.some(notCarried) || open) {
      evented.push(entry);
    } else if (
      own.some((result) => settles(result) || (!attemptOnly && result.outcome === 'skipped'))
    ) {
      continue;
    } else if (attemptOnly || external || own.some((result) => result.writable === false)) {
      evented.push(entry);
    } else {
      handled.push(entry.reference);
    }
  }
  const covered = new Set(evented.map((entry) => key(entry.reference)));
  const reported = [
    ...unsettled.filter(isReference),
    // A result whose delivery no entry names, not carried out.
    ...results.filter(notCarried).map((result) => result.reference),
  ].filter((reference) => !ownOf(reference).some((result) => result.reason === 'issue-not-found'));
  return uniqueReferences([
    ...evented,
    ...[...handled, ...reported].filter((reference) => !covered.has(key(reference))),
  ]);
}

function validateAdvance(rawInput) {
  const { through, from, scannedAt, hold, unsettled, deliveries, results, ...repository } =
    closedKeys(
      rawInput,
      [
        'cwd',
        'runtimeRoot',
        'planDir',
        'baseBranch',
        'through',
        'from',
        'scannedAt',
        'hold',
        'unsettled',
        'deliveries',
        'results',
      ],
      'input',
    );
  if (typeof through !== 'string' || !OBJECT_ID.test(through)) {
    invalid('through must be the commit a final discovery page returned', 'through');
  }
  // Required once the call is not skipped; see `advanceMark`.
  if (from !== undefined && from !== null && (typeof from !== 'string' || !OBJECT_ID.test(from))) {
    invalid('from must be the mark a final discovery page returned, or null', 'from');
  }
  if (scannedAt !== null && (typeof scannedAt !== 'string' || !UTC_SECOND.test(scannedAt))) {
    invalid('scannedAt must be a UTC time YYYY-MM-DDTHH:MM:SSZ or null', 'scannedAt');
  }
  if (
    !Array.isArray(hold) ||
    hold.length > MAX_HOLD ||
    hold.some((oid) => typeof oid !== 'string' || !OBJECT_ID.test(oid))
  ) {
    invalid('hold must list commit ids', 'hold');
  }
  if (!Array.isArray(unsettled) || !unsettled.every(isUnsettledEntry)) {
    invalid('unsettled must list the unsettled entries the discovery pages returned', 'unsettled');
  }
  if (!Array.isArray(deliveries) || deliveries.length > MAX_HOLD || !deliveries.every(isDelivery)) {
    invalid('deliveries must list the deliveries the discovery pages returned', 'deliveries');
  }
  if (!Array.isArray(results) || results.length > MAX_HOLD || !results.every(isResult)) {
    invalid('results must list per-entry results with a reference and an outcome', 'results');
  }
  return { through, from, scannedAt, hold, unsettled, deliveries, results, repository };
}

// `advance`: a compare-and-swap on `from`, the usable mark the discovery started from (null for
// none). Unless the stored usable mark still equals it, it writes nothing and returns blocker
// `mark-changed`, so a stale or concurrent discovery never moves the mark. Otherwise it stores
// `through` as the new mark, or, with held commits, the first parent of the oldest held commit on
// the first-parent history of `from..through`, so the next discovery returns that commit again.
// Held commits are the caller's `hold`; the stored entries are `storedEntries`.
// `{ mark, scannedAt, unsettled }` with the count of stored entries; `skipped` in hidden mode or
// without a tracker, before any read; `blocker` when a read or the write failed, with the stored
// state unchanged.
export async function advanceMark(rawInput, deps) {
  const input = validateAdvance(rawInput);
  const { through, from, scannedAt, deliveries, results, repository } = input;
  const checked = await validateRepositoryInput(
    { ...repository, references: [{ issue: 1 }] },
    deps.runner,
  );
  const configuration = await readConfiguration(checked, deps);
  const external = configuration.mode === 'external';
  const skipped = skipReason(configuration, external ? { externalIssue: '' } : { issue: 1 });
  if (skipped !== null) return { skipped };
  if (from === undefined) invalid('from must be the mark a final discovery page returned', 'from');
  const hold = [...new Set(input.hold)];
  const git = gitReader(deps.runner, checked.cwd);
  const text = async (args) => (await git(args, 'target-read-failed')).toString('utf8').trim();
  let identity;
  let target;
  let attempts;
  try {
    const reader = trackerReader(checked, configuration, deps);
    const repository = await reader.read('repository-resolve');
    attempts = await readSquashAttempts(checked, repository, deps);
    identity = {
      repository: repositoryKey(repository),
      baseBranch: checked.baseBranch,
      planDir: checked.planDir,
    };
    // The remote-tracking ref discovery fetched; `through` was pinned from it.
    target = await text([
      'rev-parse',
      '--verify',
      `refs/remotes/origin/${checked.baseBranch}^{commit}`,
    ]);
  } catch (error) {
    if (!(error instanceof ReadFailure)) throw error;
    return { blocker: error.blocker, detail: error.detail };
  }
  if (!(await isAncestor(git, through, target))) {
    invalid('through must be the target branch or one of its ancestors', 'through');
  }
  const stored = await readMark(identity, checked.runtimeRoot, deps);
  const old = stored !== null && (await isAncestor(git, stored.mark, target)) ? stored.mark : null;
  if (old !== from) return { blocker: 'mark-changed', detail: null };
  if (old !== null && !(await isAncestor(git, old, through))) {
    invalid('through lies before the stored mark', 'through');
  }
  let mark = through;
  if (hold.length > 0) {
    const range = await text([
      'rev-list',
      '--first-parent',
      '--reverse',
      old === null ? through : `${old}..${through}`,
    ]);
    const order = range === '' ? [] : range.split('\n');
    const positions = hold.map((oid) => order.indexOf(oid));
    if (positions.includes(-1)) invalid('hold names a commit outside the advanced range', 'hold');
    const oldest = Math.min(...positions);
    if (oldest > 0) mark = order[oldest - 1];
    else {
      try {
        mark = await text(['rev-parse', '--verify', `${order[0]}^1^{commit}`]);
      } catch (error) {
        if (!(error instanceof ReadFailure)) throw error;
        // The oldest held commit is a root commit: no mark stands before it.
        mark = null;
      }
    }
  }
  const pending = new Set([
    ...deliveries.map(({ pullRequest }) => pullRequest),
    ...input.unsettled.filter((entry) => !isReference(entry)).map(({ event }) => event.pullRequest),
  ]);
  const check = squashDeliveryCheck(checked, target, deps);
  const checkedAttempts = await Promise.all(
    attempts
      .filter(({ number }) => pending.has(number))
      .map(async (attempt) => ({
        number: attempt.number,
        status: (await check(attempt)) ?? 'verified',
      })),
  );
  const references = storedEntries(results, deliveries, input.unsettled, external, checkedAttempts);
  const size = Buffer.byteLength(JSON.stringify({ identity, mark, scannedAt, references }));
  if (size > MAX_STATE_BYTES - 1024) invalid('unsettled lists too many entries', 'unsettled');
  if (mark !== null) {
    try {
      await writeMark(identity, checked.runtimeRoot, deps, {
        mark,
        scannedAt,
        unsettled: references,
      });
    } catch (error) {
      if (!(error instanceof RuntimeStateError)) throw error;
      return { blocker: 'state-write-failed', detail: error.code };
    }
  }
  return { mark, scannedAt, unsettled: references.length };
}
