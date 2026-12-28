// Requirement deltas: the one owner of delta semantics (`shared/requirement-deltas.md` owns the
// section form, the operations, the failure codes and the repair paths this module applies).
//
// A plan states its normative changes in a `## Requirement deltas` section, one
// `### <operation> <ID>` block per delta against the capability specs (`shared/system-state.md`).
// Operations, each one JSON envelope:
// - `parse` (read-only, plan text only): the delta records and the structural failures.
// - `precheck` (fetches the plan's base branch, reads the spec set there): every `Base:` equals the
//   target hash, every `add` ID is unused and unretired, and the target's own structural failures
//   are reported as inherited, never as the delta's. The resolved layout decides hidden mode, which
//   reads the hidden spec set without a fetch.
// - `apply` (writes spec files in the checkout): checks the plan against its approved digest,
//   renders every delta from its record into its spec file, then verifies; a failed write or a
//   divergence restores every file and directory it created or changed. Re-applying a realized
//   delta is a no-op.
// - `verify` (read-only): compares the spec set at a base commit with the candidate and classifies
//   every hash change as covered by an approved delta, uncovered, or diverged.
// - `merge-check` (read-only): checks the pinned trees and the approval of each affected plan.
//
// Layering: the pure half (parse, payload, failure codes, preconditions) is
// `requirement-deltas-parse-core.mjs`, the only part plan-lint and plan-approval import. This
// module reads the plan through plan-lint's trusted path and recomputes the approval digest through
// plan-approval's `approvalViewFromText`; neither imports it back. The canonical record and hash
// are `capability-specs-core.mjs`'s. Every string taken from a plan or a spec file is returned only
// inside the quoted-data envelope.

import { randomBytes } from 'node:crypto';
import nodeFsSync from 'node:fs';
import nodeFs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import {
  MARKERS,
  REQUIREMENT_ID,
  SPECS_SEGMENT,
  canonicalCapabilitySpecs,
  canonicalRecord,
  normalizeInline,
  parseSpec,
  requirementHash,
} from './capability-specs-core.mjs';
import { isSafeBaseRef } from './config-resolve-core.mjs';
import { approvalViewFromText } from './plan-approval-core.mjs';
import {
  PlanLintError,
  planSectionsByMeaning,
  readBaseBranchHeader,
  readPlanFile,
  resolveFileEntry,
  resolveRoots,
} from './plan-lint-core.mjs';
import { mergeCheck } from './requirement-deltas-merge-core.mjs';
import {
  DELTA_DATA_PREAMBLE,
  DELTA_SECTION_MEANING,
  PAYLOAD_VERSION,
  capabilityOfPath,
  deltaPreconditions,
  deltaSummary,
  failure,
  headingRequirementId,
  isRealized,
  parseDeltaSections,
  specIndex,
} from './requirement-deltas-parse-core.mjs';
import {
  RUNTIME_STATE_DIR,
  assertDirectoryChain,
  ensureGuardedDirectory,
  gitBaseEnv,
  guardTarget,
} from './runtime-state-guard.mjs';
import {
  HIDDEN_SYSTEM_DIR,
  makeContext,
  readWorkingFile,
  resolveEntryLink,
  resolveSystemLayout,
} from './system-state-core.mjs';
import {
  decode,
  entryStateSection,
  fenceScan,
  headingOf,
  splitLines,
  withoutByteOrderMark,
} from './system-state-forms-core.mjs';

// The pure half, re-exported so every caller of the helper has one import.
export {
  DELTA_DATA_PREAMBLE,
  DELTA_OPERATIONS,
  DELTA_SECTION_MEANING,
  FAILURE_CODES,
  FAILURE_REPAIRS,
  PAYLOAD_VERSION,
  capabilityOfPath,
  deltaPayload,
  deltaPreconditions,
  deltaSummary,
  deltasFromPayload,
  parseDeltaSections,
  specIndex,
} from './requirement-deltas-parse-core.mjs';

export const REQUIREMENT_DELTAS_OPERATIONS = Object.freeze([
  'parse',
  'precheck',
  'apply',
  'verify',
  'merge-check',
]);

// Exit code per error code of a failed envelope: 2 for invalid input, 1 otherwise.
const ERROR_CODES = Object.freeze({ INVALID_INPUT: 2, INTERNAL_ERROR: 1 });
// The cap on the JSON object the CLI reads from stdin.
export const MAX_STDIN_BYTES = 64 * 1024;

const SHA256 = /^[0-9a-f]{64}$/;
const OBJECT_ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const FETCH_TIMEOUT_MS = 120_000;
const GIT_TIMEOUT_MS = 30_000;

// An operational failure (`INVALID_INPUT`, `PLAN_UNREADABLE`, `INTERNAL_ERROR`) that becomes the
// error envelope; a delta failure is never thrown, it is a `failures[]` entry (`FAILURE_REPAIRS`).
// Inside `apply`, an `UNSAFE_TARGET` or `APPLY_UNSAFE` throw becomes `delta-apply-failed`.
export class RequirementDeltasError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'RequirementDeltasError';
    this.code = code;
    this.details = details;
  }
}

function fail(code, message, details = {}) {
  throw new RequirementDeltasError(code, message, details);
}

// ---------------------------------------------------------------------------------------------
// Comparing two spec sets

function stateKey(entry) {
  if (entry === undefined) return 'absent';
  return entry.withheld ? `withheld:${entry.path}` : `${entry.hash}:${entry.path}`;
}

// The failure of a delta whose precondition the base side breaks: an `add` ID already live or
// retired there, or a target ID missing, withheld or hashed unlike its `Base:`. Null when the base
// already carries the delta's result or satisfies its precondition.
function baseFailure(delta, was, before) {
  if (isRealized(delta, was, before)) return null;
  const at = (subject) => `${delta.id}: ${subject}`;
  if (delta.operation === 'add') {
    if (was !== undefined) return failure('delta-base-stale', delta.id, at('live at the base'));
    if (before.retired.has(delta.id)) {
      return failure('delta-base-stale', delta.id, at('retired at the base'));
    }
    return null;
  }
  if (was === undefined) return failure('delta-base-stale', delta.id, at('not at the base'));
  if (was.withheld) return failure('delta-withheld-id', delta.id, at('withheld at the base'));
  if (was.hash !== delta.base) {
    return failure('delta-base-stale', delta.id, at('Base differs from the base commit'));
  }
  return null;
}

// Classifies every requirement change between two spec-set indexes against `deltas`: a change the
// delta of its ID produces is `covered`, one without a delta `uncovered`, one whose delta produces
// another result `diverged`; a delta the candidate does not carry yet is `unrealized`. A delta
// whose precondition the base side breaks (another `Base:`, an `add` ID already taken) is diverged
// with its stale-base code, whatever the candidate holds. A move between files is a change; a
// requirement withheld on the candidate side is never a delta's result. `verdict` is `blocked` with
// an uncovered or diverged change, otherwise `updated` with a covered change and `unchanged`
// without one; `exact` adds that every delta is realized.
export function compareSpecSets(before, after, deltas) {
  const byId = new Map(deltas.map((delta) => [delta.id, delta]));
  const ids = [...new Set([...before.live.keys(), ...after.live.keys(), ...byId.keys()])].sort();
  const changes = [];
  const unrealized = [];
  const diverged = [];
  for (const id of ids) {
    const was = before.live.get(id);
    const now = after.live.get(id);
    const changed = stateKey(was) !== stateKey(now);
    const delta = byId.get(id);
    const change = {
      id,
      path: now?.path ?? was?.path ?? null,
      before: was === undefined ? null : was.withheld ? 'withheld' : was.hash,
      after: now === undefined ? null : now.withheld ? 'withheld' : now.hash,
    };
    if (delta === undefined) {
      if (changed) changes.push({ ...change, covered: false });
      continue;
    }
    const stale = baseFailure(delta, was, before);
    if (stale !== null) {
      diverged.push(stale);
      continue;
    }
    let done = isRealized(delta, now, after);
    if (done && delta.operation !== 'add' && delta.operation !== 'remove' && was !== undefined) {
      done = was.path === now.path;
    }
    if (done) {
      if (changed) changes.push({ ...change, covered: true, operation: delta.operation });
    } else if (changed) {
      diverged.push(failure('delta-verify-diverged', id, `${id}: differs from the approved delta`));
    } else {
      unrealized.push({ id, operation: delta.operation });
    }
  }
  const uncovered = changes.filter((change) => !change.covered);
  const blocked = uncovered.length > 0 || diverged.length > 0;
  const covered = changes.length - uncovered.length;
  return {
    verdict: blocked ? 'blocked' : covered > 0 ? 'updated' : 'unchanged',
    exact: !blocked && unrealized.length === 0,
    changes,
    unrealized,
    diverged,
    failures: [
      ...uncovered.map((change) =>
        failure('delta-uncovered-change', change.id, `${change.id}: changed without a delta`),
      ),
      ...diverged,
    ],
  };
}

// ---------------------------------------------------------------------------------------------
// Git and spec-set reads

function gitEnv(deps) {
  return { ...gitBaseEnv(deps.env ?? process.env), GIT_TERMINAL_PROMPT: '0' };
}

async function git(deps, cwd, args, timeoutMs = GIT_TIMEOUT_MS) {
  const result = await deps.runner({
    executable: 'git',
    args: ['-C', cwd, ...args],
    cwd,
    env: gitEnv(deps),
    timeoutMs,
    processGroup: true,
  });
  return {
    ok: !result?.error && result?.status === 0,
    stdout: String(result?.stdout ?? '').trim(),
  };
}

// The fetched tip of the plan's `**Base branch:**` (`origin/<branch>`), or the failure code and
// reason it has none: no valid header, no `origin` remote, a failed fetch or a missing ref.
async function fetchBaseTip(deps, cwd, baseBranch) {
  if (typeof baseBranch !== 'string' || !baseBranch.startsWith('origin/')) {
    return { code: 'delta-base-branch-missing', reason: 'base-branch-missing' };
  }
  const remote = await git(deps, cwd, ['remote', 'get-url', 'origin']);
  if (!remote.ok) return { code: 'delta-origin-missing', reason: 'origin-missing' };
  const branch = baseBranch.slice('origin/'.length);
  const fetched = await git(
    deps,
    cwd,
    [
      'fetch',
      '--quiet',
      '--no-tags',
      '--no-write-fetch-head',
      '--no-recurse-submodules',
      'origin',
      `+refs/heads/${branch}:refs/remotes/origin/${branch}`,
    ],
    FETCH_TIMEOUT_MS,
  );
  if (!fetched.ok) return { code: 'delta-target-unreadable', reason: 'fetch-failed' };
  const tip = await git(deps, cwd, [
    'rev-parse',
    '--verify',
    '--quiet',
    '--end-of-options',
    `refs/remotes/origin/${branch}^{commit}`,
  ]);
  if (!tip.ok || !OBJECT_ID.test(tip.stdout)) {
    return { code: 'delta-target-unreadable', reason: 'ref-missing' };
  }
  return { oid: tip.stdout };
}

// Reads the canonical spec set and decides whether it is readable enough to judge deltas: a call
// status, an unreadable or unsafe spec file, or an unsafe spec directory is `unreadable`.
export async function readCanonical(input, deps) {
  let data;
  try {
    data = await canonicalCapabilitySpecs(input, {
      runner: deps.runner,
      env: deps.env,
      fs: deps.fs,
      strictCommitReads: deps.strictCommitReads,
    });
  } catch (error) {
    return { reason: error?.code ?? 'canonical-failed' };
  }
  if (data.status !== 'ok') return { data, reason: data.reason ?? data.status };
  const bad = data.files.find(
    (file) => file.status === 'unsafe-path' || file.status === 'unreadable',
  );
  if (bad) return { data, reason: `${bad.status}: ${bad.path}` };
  const dir = data.diagnostics.find(
    (diagnostic) => diagnostic.code === 'spec-unsafe-path' || diagnostic.code === 'spec-unreadable',
  );
  if (dir) return { data, reason: `${dir.code}: ${dir.subject}` };
  return { data, reason: null };
}

function inheritedOf(data) {
  return (data?.failures ?? []).map((entry) => ({
    path: entry.path,
    code: entry.code,
    subject: entry.subject,
  }));
}

function stopReason(stop) {
  return stop.reason ?? stop.configError?.code ?? stop.status;
}

// ---------------------------------------------------------------------------------------------
// Precheck

// Prechecks `deltas` against the fetched tip of `baseBranch`. The resolved layout of `cwd` decides
// hidden mode, which reads the hidden spec set without a fetch; no caller flag can skip the fetch.
// Never throws for a target problem: `passed` is false and `code` names the first failure.
// `deps.runner` runs Git.
export async function precheckDeltas({ deltas, cwd, tool, baseBranch, mode }, deps) {
  if (!Array.isArray(deltas) || deltas.length === 0) {
    return { passed: true, oid: null, failures: [], inherited: [] };
  }
  const blocked = (code, reason, extra = {}) => {
    const entry = failure(code, null, reason);
    return {
      passed: false,
      oid: null,
      code: entry.code,
      repair: entry.repair,
      failures: [entry],
      inherited: [],
      ...extra,
    };
  };
  const context = makeContext(deps);
  const { layout, stop } = await resolveSystemLayout(context, {
    cwd,
    tool,
    mode,
    oid: null,
    oidField: 'oid',
  });
  if (stop) return blocked('delta-target-unreadable', `system.dir: ${stopReason(stop)}`);
  let oid = null;
  if (!layout.hidden) {
    const tip = await fetchBaseTip(deps, cwd, baseBranch);
    if (tip.code) return blocked(tip.code, tip.reason);
    oid = tip.oid;
  }
  const read = await readCanonical(
    { cwd, tool, ...(mode === undefined ? {} : { mode }), ...(oid === null ? {} : { oid }) },
    deps,
  );
  if (read.reason !== null) {
    return blocked('delta-target-unreadable', read.reason, {
      oid,
      inherited: inheritedOf(read.data),
    });
  }
  const { failures } = deltaPreconditions(deltas, specIndex(read.data));
  const first = failures[0];
  return {
    passed: failures.length === 0,
    oid,
    hidden: layout.hidden,
    ...(first ? { code: first.code, repair: first.repair } : {}),
    failures,
    inherited: inheritedOf(read.data),
  };
}

// ---------------------------------------------------------------------------------------------
// Rendering into spec files

function titleOf(slug) {
  const words = slug.split('-').join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// A record rendered as a spec-file requirement block in one marker language. Requirement text
// paragraphs stay as stored (a table paragraph is its rows); every step is a bullet item. `apply`
// renders the plan's record, never the plan's fenced lines, so a `Tests:` line or a fenced example
// inside a delta block is not written. `kept` maps a slot (null: after the requirement text, else
// a scenario name) to the non-normative line groups of the file's existing block, written verbatim
// in that slot; `unplaced` collects every group whose scenario the record no longer has.
export function renderRequirement(
  record,
  language = 'en',
  { kept = new Map(), unplaced = [] } = {},
) {
  const markers = MARKERS[language] ?? MARKERS.en;
  const lines = [`## ${record.id}: ${record.name}`, ''];
  const place = (slot) => {
    for (const group of kept.get(slot) ?? []) lines.push(...group, '');
  };
  if (record.text !== '') {
    for (const paragraph of record.text.split('\n\n')) {
      if (paragraph.includes('\n')) lines.push(...paragraph.split('\n').map((row) => `|${row}|`));
      else lines.push(paragraph);
      lines.push('');
    }
  }
  place(null);
  const names = new Set();
  for (const scenario of record.scenarios) {
    lines.push(`### ${markers.scenario}: ${scenario.name}`, '');
    scenario.when.forEach((step, index) => {
      lines.push(`- ${index === 0 ? markers.when : markers.and} ${step}`);
    });
    scenario.then.forEach((step, index) => {
      lines.push(`- ${index === 0 ? markers.then : markers.and} ${step}`);
    });
    lines.push('');
    if (!names.has(scenario.name)) place(scenario.name);
    names.add(scenario.name);
  }
  for (const [slot, groups] of kept) {
    if (slot !== null && !names.has(slot)) unplaced.push(...groups);
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

const SCENARIO_TITLE = /^(?:Scenario|Szenario):(.*)$/;
const TESTS_LINE = /^Tests:/;

// The non-normative line groups of one existing requirement block (`lines` from its heading on):
// every fenced block, and every `Tests:` paragraph inside a scenario (to the next blank line or
// bullet), each keyed by the scenario it follows, null before the first scenario. They carry no
// hash, so a re-rendered block keeps them in the same slot.
function keptGroups(lines) {
  const { flags } = fenceScan(lines);
  const kept = new Map();
  const add = (slot, group) => {
    if (!kept.has(slot)) kept.set(slot, []);
    kept.get(slot).push(group);
  };
  let slot = null;
  let index = 1;
  while (index < lines.length) {
    const start = index;
    if (flags[index]) {
      while (index < lines.length && flags[index]) index += 1;
      add(slot, lines.slice(start, index));
      continue;
    }
    const heading = headingOf(lines[index]);
    if (heading?.level === 3) {
      const match = heading.title.match(SCENARIO_TITLE);
      slot = normalizeInline([match ? match[1] : heading.title]);
      index += 1;
      continue;
    }
    // As in `parseSpec`: before the first scenario a `Tests:` line is requirement text (part of the
    // record), and inside a scenario its paragraph ends at a blank line or a bullet, which is a step.
    if (slot !== null && TESTS_LINE.test(lines[index].trim())) {
      index += 1;
      while (
        index < lines.length &&
        lines[index].trim() !== '' &&
        !flags[index] &&
        !/^[-*+]\s/.test(lines[index].trim())
      ) {
        index += 1;
      }
      add(slot, lines.slice(start, index));
      continue;
    }
    index += 1;
  }
  return kept;
}

// The level-2 headings of a spec file outside fences, with their line indexes.
function levelTwo(lines) {
  const { flags } = fenceScan(lines);
  const found = [];
  lines.forEach((line, index) => {
    if (flags[index]) return;
    const heading = headingOf(line);
    if (heading?.level === 2) found.push({ index, title: heading.title });
  });
  return found;
}

function blockRange(lines, predicate) {
  const headings = levelTwo(lines);
  const position = headings.findIndex((heading) => predicate(heading.title));
  if (position === -1) return null;
  const end = position + 1 < headings.length ? headings[position + 1].index : lines.length;
  return { start: headings[position].index, end };
}

const isRetiredTitle = (title) => title === MARKERS.en.retired || title === MARKERS.de.retired;
// The heading of one requirement, its ID derived by `parseSpec`'s rule (`## BILL-001 : Name`).
const requirementTitle = (id) => (title) => headingRequirementId(title) === id;

function trimTrailingBlank(lines) {
  const copy = [...lines];
  while (copy.length > 0 && copy[copy.length - 1].trim() === '') copy.pop();
  return copy;
}

function splice(lines, start, end, inserted) {
  const before = trimTrailingBlank(lines.slice(0, start));
  const after = lines.slice(end);
  while (after.length > 0 && after[0].trim() === '') after.shift();
  const middle = inserted.length > 0 ? [...inserted, ''] : [];
  return [...before, ...(before.length > 0 ? [''] : []), ...middle, ...after];
}

// Applies one delta to the lines of its spec file. A `modify`, `rename` or `remove` whose
// requirement block the file does not hold fails; it never inserts a second copy. A kept line group
// whose scenario the new record lacks is not written and is pushed onto `unplaced`.
function editLines(lines, delta, language, relative, unplaced) {
  const range = blockRange(lines, requirementTitle(delta.id));
  if (delta.operation !== 'add' && range === null) {
    fail('APPLY_UNSAFE', `${relative}: no requirement block for ${delta.id}`);
  }
  if (delta.operation === 'remove') {
    let next = splice(lines, range.start, range.end, []);
    const retired = blockRange(next, isRetiredTitle);
    if (retired === null) {
      const title = MARKERS[language ?? 'en'].retired;
      next = [...trimTrailingBlank(next), '', `## ${title}`, '', `- ${delta.id}`];
    } else {
      const section = trimTrailingBlank(next.slice(retired.start, retired.end));
      next = [
        ...next.slice(0, retired.start),
        ...section,
        `- ${delta.id}`,
        ...(retired.end < next.length ? ['', ...next.slice(retired.end)] : []),
      ];
    }
    return trimTrailingBlank(next);
  }
  if (range !== null) {
    // A `modify` or `rename` keeps the existing block's `Tests:` paragraphs and fenced examples.
    const groups = [];
    const block = renderRequirement(delta.record, language ?? 'en', {
      kept: keptGroups(lines.slice(range.start, range.end)),
      unplaced: groups,
    });
    for (const group of groups) unplaced.push({ id: delta.id, path: relative, lines: group });
    return trimTrailingBlank(splice(lines, range.start, range.end, block));
  }
  const block = renderRequirement(delta.record, language ?? 'en');
  const retired = blockRange(lines, isRetiredTitle);
  const at = retired === null ? lines.length : retired.start;
  return trimTrailingBlank(splice(lines, at, at, block));
}

// The `## Capabilities` entry line of a new capability file in the system-state entry.
function entryWithCapability(lines, slug) {
  const target = `${SPECS_SEGMENT}/${slug}.md`;
  if (lines.some((line) => line.includes(`](${target})`))) return null;
  const entry = `- [${titleOf(slug)}](${target})`;
  const section = blockRange(lines, (title) => title === 'Capabilities');
  if (section === null) return [...trimTrailingBlank(lines), '', '## Capabilities', '', entry];
  const body = trimTrailingBlank(lines.slice(section.start, section.end));
  return [
    ...lines.slice(0, section.start),
    ...body,
    entry,
    ...(section.end < lines.length ? ['', ...lines.slice(section.end)] : []),
  ];
}

// The entry's `## State` section as `{ start, end, names }`, or null when the entry has none.
// `names` is true when its one valid pre-implementation line links the plan this apply reads: the
// link, resolved against the entry's directory `entryDir`, is the plan's own path or the same file
// name in the plan directory or its `archive/`, so an apply before and after archival both match.
// A malformed section, or one naming another plan, is never removed.
export function entryStateNamesPlan(lines, entryDir, { artifactDir, file }) {
  const section = entryStateSection(lines);
  if (section === null) return null;
  const { start, end, state } = section;
  if (state === null) return { start, end, names: false };
  const linked = resolveEntryLink(entryDir, state.target);
  if (linked === null) return { start, end, names: false };
  const planDir = path.posix.normalize(artifactDir.replaceAll('\\', '/')).replace(/\/+$/, '');
  const homes = new Set([planDir, path.posix.join(planDir, 'archive')]);
  const planPath = path.posix.normalize(file.replaceAll('\\', '/'));
  const names =
    linked === planPath ||
    (homes.has(path.posix.dirname(linked)) &&
      homes.has(path.posix.dirname(planPath)) &&
      path.posix.basename(linked) === path.posix.basename(planPath));
  return { start, end, names };
}

// ---------------------------------------------------------------------------------------------
// Guarded writes

function inside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

// Proves every existing component from the checkout down to the spec directory a real directory,
// never a symbolic link or a file, before creating any missing one; every directory it creates is
// pushed onto `created` at once, so a restore can remove it.
async function ensureSpecDir(fs, checkoutRoot, specDir, created) {
  if (!inside(checkoutRoot, specDir) || specDir === checkoutRoot) {
    fail('UNSAFE_TARGET', 'the spec directory lies outside the checkout');
  }
  let current = checkoutRoot;
  for (const part of path.relative(checkoutRoot, specDir).split(path.sep)) {
    current = path.join(current, part);
    let info = null;
    try {
      info = await fs.lstat(current);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    if (info === null) {
      await fs.mkdir(current);
      created.push(current);
      continue;
    }
    if (info.isSymbolicLink() || !info.isDirectory()) {
      fail('UNSAFE_TARGET', 'the spec directory chain holds a symbolic link or a file');
    }
  }
  if (!inside(await fs.realpath(checkoutRoot), await fs.realpath(specDir))) {
    fail('UNSAFE_TARGET', 'the spec directory escapes the checkout');
  }
}

// A sibling name for a temporary or moved-aside file, so a rename never crosses a filesystem.
function siblingName(target, suffix) {
  return path.join(
    path.dirname(target),
    `.${path.basename(target)}.${process.pid}.${randomBytes(6).toString('hex')}.${suffix}`,
  );
}

// Removes a leftover file this apply owns, never throwing: a file that cannot be removed is recorded
// in `track.strays` so a restore reports it instead of failing half way through a swap.
async function discard(fs, file, track) {
  try {
    await fs.rm(file, { force: true });
  } catch {
    track.strays.push(file);
  }
}

// Whether a moved-aside file is still the file `claimFile` proved: the same inode with the size and
// modification time it had then, and the text it held. A writer that opened the file before it moved
// and wrote after the proof changes at least one of them. Link counts and change times are left
// out, since putting the file back by link changes them.
async function unchanged(
  fs,
  aside,
  claimed,
  readText = async (file) => decode(await fs.readFile(file)),
) {
  try {
    const now = await fs.lstat(aside);
    return (
      now.ino === claimed.info.ino &&
      now.size === claimed.info.size &&
      now.mtimeMs === claimed.info.mtimeMs &&
      (await readText(aside)) === claimed.text
    );
  } catch {
    return false;
  }
}

// A moved-aside file is never deleted. A writer that opened the original before it moved can still
// write into that inode after any check this module makes, and unlinking its last name would lose
// the edit, so the inode is first hard-linked into the retention directory below the checkout's
// ignored runtime state (`makeRetainer`), where a late write is kept, and only then does the aside
// name go. The retained copy is checked once more after the link: a file that changed since
// `claimFile` proved it stays at `aside` as well, is recorded in `track.aside` and named in the
// error. A file that cannot be retained stays at `aside` the same way. A write landing after that
// last check is held by the retained copy, not lost.
async function releaseAside(fs, aside, claimed, track) {
  const keep = (reason) => {
    track.aside = aside;
    fail('APPLY_UNSAFE', `${path.basename(aside)} ${reason}; it is kept`, { aside });
  };
  if (claimed === null || track.retainer === null) keep('could not be retained');
  let retained;
  try {
    retained = await track.retainer.keep(aside);
  } catch {
    keep('could not be retained');
  }
  track.retained.push(retained);
  if (!(await unchanged(fs, retained, claimed, track.readText)))
    keep('changed after it was checked');
  await discard(fs, aside, track);
}

// Puts a moved-aside file back where it was without ever replacing what a writer put there since:
// a link fails when the target exists, and so does the exclusive copy that stands in when the
// filesystem refuses the link; no step renames over the target. A link shares the inode, so a writer
// still holding the file open keeps writing into the restored file and the aside name can go; a
// copy does not, so its aside is released only while it is provably unchanged. Otherwise the moved
// file stays at `aside`, recorded in `track.aside` and named in the error.
async function putBack(fs, aside, target, track, claimed = null) {
  let refused = null;
  let copied = false;
  try {
    await fs.link(aside, target);
  } catch (error) {
    refused = error;
    if (error?.code !== 'EEXIST') {
      try {
        await fs.copyFile(aside, target, nodeFsSync.constants.COPYFILE_EXCL);
        refused = null;
        copied = true;
      } catch (copyError) {
        refused = copyError;
      }
    }
  }
  if (refused !== null) {
    track.aside = aside;
    const reason =
      refused?.code === 'EEXIST'
        ? 'was written again'
        : `could not be put back (${refused?.code ?? 'unknown'})`;
    fail('APPLY_UNSAFE', `${path.basename(target)} ${reason}; its earlier text is kept`, { aside });
  }
  if (copied) await releaseAside(fs, aside, claimed, track);
  else await discard(fs, aside, track);
}

// The retention directory of one apply, below the ignored runtime state of the main checkout
// (`config.runtimeStateRoot`), never below a delivery worktree: handback removes that worktree, and
// a retained copy inside it would take a late concurrent edit with it. It is reached only through
// the runtime-state guard. `prepare` creates it before any spec file is touched, so a
// checkout whose runtime state is unsafe refuses the apply while nothing is written. `keep` links a
// moved-aside inode into it under a fresh name and returns that path; the link never replaces a
// file, and a filesystem that refuses it (EXDEV) makes the caller keep the aside file instead.
function makeRetainer(fs, context, retentionRoot) {
  const guard = { cwd: retentionRoot, runner: context.runner, env: context.env };
  const chain = [
    path.join(retentionRoot, RUNTIME_STATE_DIR),
    path.join(retentionRoot, RUNTIME_STATE_DIR, 'requirement-deltas'),
    path.join(retentionRoot, RUNTIME_STATE_DIR, 'requirement-deltas', 'retained'),
  ];
  const directory = chain[chain.length - 1];
  return {
    directory,
    root: retentionRoot,
    relativeOf: (absolute) => path.relative(retentionRoot, absolute).split(path.sep).join('/'),
    async prepare() {
      for (const entry of chain) await ensureGuardedDirectory(guard, entry);
    },
    async keep(aside) {
      const kept = path.join(
        directory,
        `${path.basename(aside).replace(/^\./, '')}.${randomBytes(6).toString('hex')}.retained`,
      );
      await guardTarget(guard, kept);
      await assertDirectoryChain(retentionRoot, directory);
      await fs.link(aside, kept);
      return kept;
    },
  };
}

// Takes a regular file out of its place by renaming it aside, which is atomic, and proves the moved
// file holds `expected`. A file that holds anything else was edited after it was read: it goes back
// without replacing a newer file and the call fails, so an edit is never discarded. Returns the
// claim: the aside path with the stat and text the proof saw, which `releaseAside` checks again
// before the aside is removed. Nothing is checked when `expected` is undefined.
async function claimFile(fs, target, expected, track) {
  const info = await fs.lstat(target);
  if (info.isSymbolicLink() || !info.isFile()) {
    fail('UNSAFE_TARGET', 'a spec file to replace is no regular file');
  }
  const aside = track.claimPath ?? siblingName(target, 'aside');
  await track.beforeClaim?.();
  await fs.rename(target, aside);
  let text = null;
  let moved = null;
  try {
    moved = await fs.lstat(aside);
    text = track.readText ? await track.readText(aside) : decode(await fs.readFile(aside));
  } catch (error) {
    await putBack(fs, aside, target, track);
    throw error;
  }
  const claimed = { aside, info: moved, text };
  if (moved.isSymbolicLink() || !moved.isFile()) {
    await putBack(fs, aside, target, track, claimed);
    fail('UNSAFE_TARGET', 'a spec file to replace is no regular file');
  }
  if (expected !== undefined && text !== expected) {
    await putBack(fs, aside, target, track, claimed);
    fail('APPLY_UNSAFE', `${path.basename(target)} changed since it was read`);
  }
  return claimed;
}

// The progress of one guarded write or removal, recorded before any step that can fail after the
// target was touched, so a restore never loses track of a file: `output` is the text this call
// links in, `linked` is true once it is in place, `removed` once a created file is gone, `aside` is
// the moved-aside original that could not be put back, `strays` are leftover files that could not
// be removed, `retained` are the retention-directory links of released originals and `retainer` is
// the `makeRetainer` that makes them. No step after the target changed throws.
function newTrack(retainer = null) {
  return {
    output: null,
    linked: false,
    removed: false,
    aside: null,
    strays: [],
    retained: [],
    retainer,
  };
}

// Writes one file through a temporary file beside it. A new file is linked into place and fails when
// the target appeared meanwhile. A replacement moves the target aside first, proves the moved file
// holds `expected`, the text it was planned from, and links the new file into the vacated place; a
// writer that created the target meanwhile makes the link fail and keeps its file. No step renames
// over a file and none deletes the last name of an original: `releaseAside` retains the moved-aside
// inode in the retention directory, so a writer that held the old file open across the move cannot
// lose an edit, and one seen before the release keeps the aside copy as well. `track.output` is the text the file holds as written, read from
// the private temporary file before it is linked in, so it can never hold a later edit.
async function writeGuarded(fs, target, text, { create, expected, track = newTrack() }) {
  const temporary = siblingName(target, 'tmp');
  await track.beforeWrite?.(temporary);
  await fs.writeFile(temporary, text, { flag: 'wx', mode: track.mode ?? 0o644 });
  try {
    if (track.durable) {
      const handle = await fs.open(
        temporary,
        nodeFsSync.constants.O_RDONLY | nodeFsSync.constants.O_NOFOLLOW,
      );
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
    }
    track.output = decode(await fs.readFile(temporary));
    await track.beforeWrite?.(temporary);
    if (create) {
      await fs.link(temporary, target);
      track.linked = true;
      await discard(fs, temporary, track);
      return track.output;
    }
    const claimed = await claimFile(fs, target, expected, track);
    const aside = claimed.aside;
    try {
      await fs.link(temporary, target);
    } catch (error) {
      if (error?.code === 'EEXIST') {
        await releaseAside(fs, aside, claimed, track);
        fail('APPLY_UNSAFE', `${path.basename(target)} changed since it was read`);
      }
      await putBack(fs, aside, target, track, claimed);
      throw error;
    }
    track.linked = true;
    await releaseAside(fs, aside, claimed, track);
    await discard(fs, temporary, track);
    return track.output;
  } catch (error) {
    await discard(fs, temporary, track);
    throw error;
  }
}

// Removes a file this apply created, only while it still holds `expected`: it moves aside first, so
// a file edited since is put back, never deleted, and the call fails; the removed file is retained.
async function removeGuarded(fs, target, expected, track = newTrack()) {
  const claimed = await claimFile(fs, target, expected, track);
  track.removed = true;
  await releaseAside(fs, claimed.aside, claimed, track);
}

// Hidden replay persists its claim path before calling this writer. The same conditional
// replacement and inode retention used by archival protect a concurrent editor here.
export async function writeHiddenSpecEdit(
  context,
  root,
  target,
  { before, after, claimPath, readText },
) {
  const fs = context.fs;
  const guard = { cwd: root, runner: context.runner, env: context.env };
  const retainer = makeRetainer(fs, context, root);
  if (before !== null) await retainer.prepare();
  const track = Object.assign(newTrack(retainer), {
    claimPath,
    readText,
    mode: 0o600,
    durable: true,
    async beforeWrite(temporary) {
      await guardTarget(guard, temporary);
      await assertDirectoryChain(root, path.dirname(target));
    },
    async beforeClaim() {
      await guardTarget(guard, claimPath);
      await assertDirectoryChain(root, path.dirname(target));
      try {
        await fs.lstat(claimPath);
      } catch (error) {
        if (error?.code === 'ENOENT') return;
        throw error;
      }
      fail('APPLY_UNSAFE', `${path.basename(target)} has an unresolved write claim`);
    },
  });
  await guardTarget(guard, target);
  if (after === null) await removeGuarded(fs, target, before, track);
  else await writeGuarded(fs, target, after, { create: before === null, expected: before, track });
  if (track.strays.length > 0) fail('APPLY_UNSAFE', 'a hidden write left a temporary file behind');
}

export async function recoverHiddenSpecClaim(
  context,
  root,
  target,
  claimPath,
  expected,
  readText,
  restore,
) {
  const fs = context.fs;
  const guard = { cwd: root, runner: context.runner, env: context.env };
  const retainer = makeRetainer(fs, context, root);
  await retainer.prepare();
  await guardTarget(guard, target);
  await guardTarget(guard, claimPath);
  const info = await fs.lstat(claimPath);
  const text = await readText(claimPath);
  if (!info.isFile() || text !== expected) fail('APPLY_UNSAFE', 'the hidden write claim changed');
  await assertDirectoryChain(root, path.dirname(target));
  if (restore) await fs.link(claimPath, target);
  const track = Object.assign(newTrack(retainer), { readText });
  await releaseAside(fs, claimPath, { info, text }, track);
  if (track.strays.length > 0) fail('APPLY_UNSAFE', 'a hidden write claim could not be released');
}

// ---------------------------------------------------------------------------------------------
// Plan reading (plan-lint's trusted path)

function defaultReadPlan({ cwd, artifactDir, file }) {
  let text;
  try {
    const roots = resolveRoots({ cwd, planDir: artifactDir }, nodeFsSync);
    const entry = resolveFileEntry(file, roots, nodeFsSync);
    const bytes = readPlanFile(entry, nodeFsSync, { publication: true });
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    if (error instanceof PlanLintError) {
      fail('PLAN_UNREADABLE', error.message, { reason: error.code });
    }
    if (error instanceof TypeError) fail('PLAN_UNREADABLE', 'the plan is not valid UTF-8');
    throw error;
  }
  return text;
}

export async function readPlanDeltas(input, deps) {
  const text = await (deps.readPlan ?? defaultReadPlan)({
    cwd: input.planCwd ?? input.cwd,
    artifactDir: input.artifactDir,
    file: input.file,
  });
  const { baseBranch, error: baseBranchError } = readBaseBranchHeader(text);
  return {
    ...parseDeltaSections(planSectionsByMeaning(text, DELTA_SECTION_MEANING)),
    baseBranch,
    baseBranchError,
    text,
  };
}

// The failure of a plan whose deltas the run may not use: no approved digest, or one that differs
// from the digest `plan-approval` computes for the plan as it is now. Null when they match.
function approvalFailure(parsed, approvalDigest) {
  if (approvalDigest === null) {
    return failure('delta-approval-mismatch', null, 'the run carries no approved digest');
  }
  const current = approvalViewFromText(parsed.text, { kind: 'plan' }).digest;
  if (current !== approvalDigest) {
    return failure('delta-approval-mismatch', null, 'the plan differs from its approved digest');
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Input

const PLAN_KEYS = Object.freeze(['planCwd', 'artifactDir', 'file', 'approvalDigest']);
const INPUT_KEYS = Object.freeze({
  parse: Object.freeze({ required: ['cwd', 'artifactDir', 'file'], optional: [] }),
  precheck: Object.freeze({
    required: ['cwd', 'tool', 'artifactDir', 'file'],
    optional: ['mode'],
  }),
  apply: Object.freeze({
    required: ['cwd', 'tool', 'artifactDir', 'file', 'approvalDigest'],
    optional: ['mode', 'planCwd'],
  }),
  verify: Object.freeze({
    required: ['cwd', 'tool', 'base'],
    optional: ['mode', 'candidate', ...PLAN_KEYS],
  }),
  'merge-check': Object.freeze({
    required: ['cwd', 'tool', 'base', 'candidate', 'route', 'artifactDir'],
    optional: ['mode', 'runtimeRoot', 'publication'],
  }),
});

// The question whether the candidate may be pushed to the pull request of its concept run. `{}` asks
// before that pull request exists.
function validPublication({ publication, route }) {
  return (
    route === 'forge' &&
    publication !== null &&
    typeof publication === 'object' &&
    !Array.isArray(publication) &&
    Object.keys(publication).every((key) => key === 'pullRequest') &&
    (publication.pullRequest === undefined ||
      (Number.isSafeInteger(publication.pullRequest) && publication.pullRequest > 0))
  );
}

function validateInput(operation, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    fail('INVALID_INPUT', 'input must be a JSON object');
  }
  const schema = INPUT_KEYS[operation];
  const allowed = [...schema.required, ...schema.optional];
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key))
      fail('INVALID_INPUT', `unknown input field: ${key}`, { field: key });
  }
  for (const key of schema.required) {
    if (input[key] === undefined)
      fail('INVALID_INPUT', `missing input field: ${key}`, { field: key });
  }
  for (const key of ['cwd', 'planCwd', 'runtimeRoot']) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || value.includes('\0') || !path.isAbsolute(value)) {
      fail('INVALID_INPUT', `${key} must be an absolute path string`, { field: key });
    }
  }
  for (const key of ['tool', 'mode', 'artifactDir', 'file']) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || value.trim() === '' || value.includes('\0')) {
      fail('INVALID_INPUT', `${key} must be a non-empty string`, { field: key });
    }
  }
  for (const key of ['base', 'candidate']) {
    const value = input[key];
    if (value !== undefined && (typeof value !== 'string' || !OBJECT_ID.test(value))) {
      fail('INVALID_INPUT', `${key} must be a full lowercase commit object id`, { field: key });
    }
  }
  if (operation === 'merge-check') {
    if (!['forge', 'local'].includes(input.route)) {
      fail('INVALID_INPUT', 'route must be forge or local', { field: 'route' });
    }
    const dir = input.artifactDir;
    if (
      !dir.isWellFormed() ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\\]/u.test(dir) ||
      /^(?:[A-Za-z]:|:)/.test(dir) ||
      (dir !== '.' && dir.split('/').some((part) => part === '' || part === '.' || part === '..'))
    ) {
      fail('INVALID_INPUT', 'artifactDir must be a canonical repository-relative directory', {
        field: 'artifactDir',
      });
    }
    if (input.publication !== undefined && !validPublication(input)) {
      fail('INVALID_INPUT', 'publication is {} or { pullRequest } and belongs to route forge', {
        field: 'publication',
      });
    }
  }
  const digest = input.approvalDigest;
  if (
    digest !== undefined &&
    digest !== null &&
    !(typeof digest === 'string' && SHA256.test(digest))
  ) {
    fail('INVALID_INPUT', 'approvalDigest must be a full lowercase SHA-256 digest or null', {
      field: 'approvalDigest',
    });
  }
  if (operation === 'verify') {
    const plan = ['artifactDir', 'file', 'approvalDigest'].map((key) => input[key] !== undefined);
    if (plan.some(Boolean) && !plan.every(Boolean)) {
      fail('INVALID_INPUT', 'verify takes artifactDir, file and approvalDigest together or none', {
        field: 'file',
      });
    }
  }
}

function envelopeData(operation, fields) {
  return { preamble: [...DELTA_DATA_PREAMBLE], operation, ...fields };
}

function structuralResult(parsed) {
  return {
    present: parsed.present,
    payloadVersion: parsed.present ? PAYLOAD_VERSION : 'normative-payload/v0',
    deltas: parsed.deltas.map(deltaSummary),
    failures: parsed.failures,
  };
}

// ---------------------------------------------------------------------------------------------
// Operations

async function parseOperation(input, deps) {
  const parsed = await readPlanDeltas(input, deps);
  return envelopeData('parse', {
    ...structuralResult(parsed),
    records: parsed.deltas.map((delta) => ({ id: delta.id, record: delta.record })),
  });
}

async function precheckOperation(input, deps) {
  const parsed = await readPlanDeltas(input, deps);
  const base = structuralResult(parsed);
  if (parsed.failures.length > 0) {
    const [first] = parsed.failures;
    return envelopeData('precheck', {
      ...base,
      passed: false,
      code: first.code,
      repair: first.repair,
      oid: null,
      inherited: [],
    });
  }
  const result = await precheckDeltas(
    {
      deltas: parsed.deltas,
      cwd: input.cwd,
      tool: input.tool,
      baseBranch: parsed.baseBranch,
      mode: input.mode,
    },
    deps,
  );
  return envelopeData('precheck', { ...base, ...result });
}

function blockedApply(base, failures, extra = {}) {
  const [first] = failures;
  return {
    ...base,
    status: 'blocked',
    code: first.code,
    repair: first.repair,
    failures,
    touched: [],
    ...extra,
  };
}

// Undoes the writes of one apply in reverse order: every replaced file gets its original bytes
// back, every created file and directory is removed. A file that no longer holds the text this
// apply left in it was edited since, so it is never overwritten or removed and is reported as
// left over, like a step that fails, a moved-aside original that could not be put back, and a
// temporary or aside file that could not be removed. Every original retained on the way, by the
// writes and by this undo, is returned as `retained`. A state counts as written from the moment its
// write began, so a failure half way through a swap is restored or reported, never skipped.
async function restoreWrites(fs, written, created, relativeOf, retainer) {
  const retainedOf = retainer.relativeOf;
  const leftover = [];
  const retained = [];
  const report = (relative) => {
    if (!leftover.includes(relative)) leftover.push(relative);
  };
  for (const state of [...written].reverse()) {
    const write = state.track;
    retained.push(...write.retained.map(retainedOf));
    for (const stray of write.strays) report(relativeOf(stray));
    if (write.aside !== null) {
      report(state.relative);
      continue;
    }
    if (!write.linked) continue;
    const undo = newTrack(retainer);
    try {
      if (state.create) {
        await removeGuarded(fs, state.absolute, write.output, undo);
      } else {
        await writeGuarded(fs, state.absolute, state.original, {
          create: false,
          expected: write.output,
          track: undo,
        });
      }
    } catch {
      report(state.relative);
    }
    retained.push(...undo.retained.map(retainedOf));
    for (const stray of undo.strays) report(relativeOf(stray));
    if (undo.aside !== null) report(state.relative);
  }
  for (const directory of [...created].reverse()) {
    try {
      await fs.rmdir(directory);
    } catch {
      report(relativeOf(directory));
    }
  }
  return { restored: leftover.length === 0, leftover, retained, retainedRoot: retainer.root };
}

// Whether the spec file text just read still is the text the preconditions were judged on: every
// requirement in it has the hash the snapshot recorded for it in this capability, and every
// requirement the snapshot lists for this capability is still in it. A file edited between the
// snapshot and this read fails here, so a delta is never rendered over text its `Base:` was not
// checked against.
function matchesSnapshot(text, slug, index) {
  const parsed = parseSpec(text);
  const seen = new Set();
  for (const requirement of parsed.requirements) {
    const entry = index.live.get(requirement.id);
    if (entry === undefined || entry.capability !== slug) return false;
    if (entry.hash !== null && entry.hash !== requirementHash(canonicalRecord(requirement))) {
      return false;
    }
    seen.add(requirement.id);
  }
  for (const [id, entry] of index.live) {
    if (entry.capability === slug && !seen.has(id)) return false;
  }
  return true;
}

async function applyOperation(input, deps) {
  const parsed = await readPlanDeltas(input, deps);
  const base = structuralResult(parsed);
  if (parsed.failures.length > 0) return envelopeData('apply', blockedApply(base, parsed.failures));
  if (!parsed.present) return envelopeData('apply', { ...base, status: 'none', touched: [] });
  // Hidden mode first: a hidden plan reports `pending` whatever digest the run carries.
  const context = makeContext(deps);
  const validated = {
    cwd: input.cwd,
    tool: input.tool,
    mode: input.mode,
    oid: null,
    oidField: 'oid',
  };
  const { config, layout, stop } = await resolveSystemLayout(context, validated);
  if (layout?.hidden === true) {
    const entry = failure('delta-hidden-pending', null, 'hidden mode');
    return envelopeData('apply', {
      ...base,
      status: 'pending',
      code: entry.code,
      repair: entry.repair,
      failures: [entry],
      touched: [],
    });
  }
  if (stop) {
    const entry = failure('delta-apply-failed', null, `system.dir: ${stopReason(stop)}`);
    return envelopeData('apply', blockedApply(base, [entry]));
  }
  const unapproved = approvalFailure(parsed, input.approvalDigest);
  if (unapproved !== null) return envelopeData('apply', blockedApply(base, [unapproved]));
  const specInput = {
    cwd: input.cwd,
    tool: input.tool,
    ...(input.mode ? { mode: input.mode } : {}),
  };
  const before = await readCanonical(specInput, deps);
  if (before.reason !== null) {
    return envelopeData(
      'apply',
      blockedApply(base, [failure('delta-apply-failed', null, before.reason)], {
        inherited: inheritedOf(before.data),
      }),
    );
  }
  const beforeIndex = specIndex(before.data);
  const pre = deltaPreconditions(parsed.deltas, beforeIndex, { allowRealized: true });
  if (pre.failures.length > 0) {
    return envelopeData(
      'apply',
      blockedApply(base, pre.failures, { inherited: inheritedOf(before.data) }),
    );
  }

  const fs = context.fs;
  const checkoutRoot = layout.layerRoot;
  const specDir = path.join(layout.systemAbsolute, SPECS_SEGMENT);
  const relativeOf = (absolute) => path.relative(checkoutRoot, absolute).split(path.sep).join('/');
  let prepared;
  try {
    prepared = await prepareSpecEdits(
      parsed,
      before.data,
      beforeIndex,
      pre,
      context,
      layout,
      readWorkingFile,
      input,
    );
  } catch (error) {
    if (!(error instanceof RequirementDeltasError)) throw error;
    return envelopeData(
      'apply',
      blockedApply(base, [failure('delta-apply-failed', null, error.message)]),
    );
  }
  const { changed, entryStatus, entryState, unplaced } = prepared;
  const written = [];
  const created = [];
  const retainer = makeRetainer(fs, context, config?.runtimeStateRoot ?? checkoutRoot);
  try {
    if (changed.length > 0) {
      await retainer.prepare();
      await ensureSpecDir(fs, checkoutRoot, specDir, created);
    }
    for (const state of changed) {
      const next = `${state.lines.join('\n')}\n`;
      // The state is recorded before the write starts, and `track.output` is the text this operation
      // wrote, never a read-back that could hold a later edit; a restore touches a file only while
      // it still holds exactly this.
      state.track = newTrack(retainer);
      written.push(state);
      await writeGuarded(fs, state.absolute, next, {
        create: state.create,
        expected: state.original,
        track: state.track,
      });
      // A leftover file that cannot be removed fails the apply, so the restore reports it.
      if (state.track.strays.length > 0) {
        fail('APPLY_UNSAFE', `${path.basename(state.absolute)} left a temporary file behind`);
      }
    }
  } catch (error) {
    const restore = await restoreWrites(fs, written, created, relativeOf, retainer);
    const message =
      error instanceof RequirementDeltasError ? error.message : (error?.code ?? 'write');
    return envelopeData(
      'apply',
      blockedApply(base, [failure('delta-apply-failed', null, message)], restore),
    );
  }

  // Verify: the candidate carries exactly the delta records and leaves every other hash unchanged.
  // Any other result is a defect of this rendering, never of the approved plan.
  const after = await readCanonical(specInput, deps);
  const comparison =
    after.reason === null
      ? compareSpecSets(beforeIndex, specIndex(after.data), parsed.deltas)
      : null;
  if (comparison === null || !comparison.exact) {
    const restore = await restoreWrites(fs, written, created, relativeOf, retainer);
    const failures =
      comparison === null
        ? [failure('delta-render-diverged', null, after.reason)]
        : [
            ...comparison.failures.map((entry) => entry.id),
            ...comparison.unrealized.map((entry) => entry.id),
          ].map((id) => failure('delta-render-diverged', id, `${id}: written unlike its record`));
    return envelopeData('apply', blockedApply(base, failures, restore));
  }
  return envelopeData('apply', {
    ...base,
    status: written.length > 0 ? 'applied' : 'unchanged',
    touched: written.map((state) => state.relative),
    retained: written.flatMap((state) => state.track.retained.map(retainer.relativeOf)),
    retainedRoot: retainer.root,
    realized: pre.realized,
    entry: entryStatus,
    entryState,
    changes: comparison.changes,
    unplaced,
    inherited: inheritedOf(after.data),
  });
}

// Plan every edit in memory first; nothing is written until every file was read.
export async function prepareSpecEdits(
  parsed,
  before,
  beforeIndex,
  pre,
  context,
  layout,
  readFile = readWorkingFile,
  plan = null,
) {
  const specDir = path.join(layout.systemAbsolute, SPECS_SEGMENT);
  const relativeDir = `${layout.filePrefix}${SPECS_SEGMENT}`;
  // A new capability file takes the marker language of its delta's record; an existing file keeps
  // its own, so every block in it is rendered in that language.
  const languages = new Map(before.files.map((file) => [file.path, file.language]));
  const files = new Map();
  const entryRelative = `${layout.filePrefix}index.md`;
  const loadFile = async (relative, absolute) => {
    if (files.has(relative)) return files.get(relative);
    const result = await readFile(context, layout, absolute);
    let state;
    if (result.status === 'ok') {
      if (
        relative !== entryRelative &&
        !matchesSnapshot(result.text, capabilityOfPath(relative), beforeIndex)
      ) {
        fail('APPLY_UNSAFE', `${relative} changed since its requirements were checked`);
      }
      state = {
        relative,
        absolute,
        original: result.text,
        lines: splitLines(layout.hidden ? withoutByteOrderMark(result.text) : result.text),
        create: false,
      };
    } else if (result.status === 'absent') {
      state = { relative, absolute, original: null, lines: null, create: true };
    } else {
      fail('APPLY_UNSAFE', `${relative}: ${result.status} (${result.reason ?? 'unknown'})`);
    }
    files.set(relative, state);
    return state;
  };
  const entryAdds = [];
  const reconciled = [];
  let entryStatus = null;
  let entryState = null;
  const unplaced = [];
  for (const delta of parsed.deltas) {
    if (pre.realized.includes(delta.id)) {
      // A first add interrupted after its capability file was written but before the entry was,
      // leaves the requirement realized and its link missing: queue the link again.
      if (delta.operation === 'add') {
        reconciled.push(beforeIndex.live.get(delta.id)?.capability ?? delta.capability);
      }
      continue;
    }
    const slug =
      delta.operation === 'add' ? delta.capability : beforeIndex.live.get(delta.id).capability;
    const relative = `${relativeDir}/${slug}.md`;
    const state = await loadFile(relative, path.join(specDir, `${slug}.md`));
    if (state.lines === null) {
      state.lines = [`# ${titleOf(slug)}`];
      entryAdds.push(slug);
    }
    const language = languages.get(relative) ?? parsed.languages.get(delta.id) ?? 'en';
    languages.set(relative, language);
    state.lines = editLines(state.lines, delta, language, relative, unplaced);
    state.dirty = true;
  }
  const linked = [...new Set([...entryAdds, ...reconciled])];
  const entryAbsolute = path.join(layout.systemAbsolute, 'index.md');
  const entryDir = layout.hidden ? HIDDEN_SYSTEM_DIR : layout.systemRelative;
  // With a `plan` (`{ artifactDir, file }`, relative to the layer root), the entry is also read when
  // its `## State` section names that plan: the archival or hidden replay that applies the plan's
  // deltas clears the pre-implementation state in the same entry edit. An apply with neither leaves
  // an unreadable entry unread, as before.
  let entryNeeded = linked.length > 0;
  if (!entryNeeded && plan !== null) {
    const peek = await readFile(context, layout, entryAbsolute);
    entryNeeded =
      peek.status === 'ok' &&
      entryStateNamesPlan(splitLines(peek.text), entryDir, plan)?.names === true;
  }
  if (entryNeeded) {
    const entry = await loadFile(entryRelative, entryAbsolute);
    if (entry.create) {
      files.delete(entry.relative);
      entryStatus = 'entry-absent';
    } else {
      const state = plan === null ? null : entryStateNamesPlan(entry.lines, entryDir, plan);
      if (state?.names === true) {
        entry.lines = trimTrailingBlank([
          ...entry.lines.slice(0, state.start),
          ...entry.lines.slice(state.end),
        ]);
        entry.dirty = true;
        entryState = 'cleared';
      } else if (state !== null) entryState = 'kept';
      for (const slug of linked) {
        const next = entryWithCapability(entry.lines, slug);
        if (next !== null) {
          entry.lines = next;
          entry.dirty = true;
        }
      }
      if (entryAdds.length > 0 || entry.dirty === true) entryStatus = 'updated';
    }
  }

  const changed = [...files.values()].filter(
    (state) => state.dirty === true && `${state.lines.join('\n')}\n` !== state.original,
  );
  return { changed, entryStatus, entryState, unplaced };
}

function blockedVerify(base, failures) {
  return {
    ...base,
    verdict: 'blocked',
    exact: false,
    changes: [],
    unrealized: [],
    diverged: [],
    failures,
  };
}

async function verifyOperation(input, deps) {
  let parsed = { present: false, deltas: [], languages: new Map(), failures: [] };
  if (input.file !== undefined) parsed = await readPlanDeltas(input, deps);
  const base = structuralResult(parsed);
  if (parsed.failures.length > 0) return envelopeData('verify', blockedVerify(base, base.failures));
  // Hidden mode keeps the spec set in no commit: both sides would read the same hidden files, so
  // no comparison can show a change. The resolved layout decides, and the result is pending, never
  // `unchanged`.
  const { layout } = await resolveSystemLayout(makeContext(deps), {
    cwd: input.cwd,
    tool: input.tool,
    mode: input.mode,
    oid: null,
    oidField: 'oid',
  });
  if (layout?.hidden === true) {
    const entry = failure('delta-hidden-pending', null, 'hidden mode');
    return envelopeData('verify', {
      ...base,
      verdict: 'pending',
      exact: false,
      changes: [],
      unrealized: [],
      diverged: [],
      failures: [entry],
    });
  }
  if (parsed.present) {
    const unapproved = approvalFailure(parsed, input.approvalDigest);
    if (unapproved !== null) return envelopeData('verify', blockedVerify(base, [unapproved]));
  }
  const common = { cwd: input.cwd, tool: input.tool, ...(input.mode ? { mode: input.mode } : {}) };
  const before = await readCanonical({ ...common, oid: input.base }, deps);
  const after = await readCanonical(
    input.candidate === undefined ? common : { ...common, oid: input.candidate },
    deps,
  );
  const unreadable = before.reason ?? after.reason;
  if (unreadable !== null) {
    const entry = failure('delta-target-unreadable', null, unreadable);
    return envelopeData('verify', blockedVerify(base, [entry]));
  }
  const comparison = compareSpecSets(specIndex(before.data), specIndex(after.data), parsed.deltas);
  const baseKeys = new Set((before.data.failures ?? []).map((entry) => entry.key));
  return envelopeData('verify', {
    ...base,
    ...comparison,
    introduced: inheritedOf({
      failures: (after.data.failures ?? []).filter((entry) => !baseKeys.has(entry.key)),
    }),
  });
}

const HANDLERS = Object.freeze({
  parse: parseOperation,
  precheck: precheckOperation,
  apply: applyOperation,
  verify: verifyOperation,
  'merge-check': async (input, deps) =>
    envelopeData(
      'merge-check',
      await mergeCheck(input, deps, { readCanonical, compareSpecSets, inheritedOf }),
    ),
});

// The delivery adapter establishes integration lineage. This check binds the approved PR
// archive to the pinned integration pair and compares the requirements at that pair. It never takes
// the publication question. `confirmationEvidence: false` judges a delivery order without reading a
// stored final confirmation, for the view that offers one.
export async function checkForgeSquashIntegration(input, deps) {
  const { head, pullRequest, expectedTarget, approvedPlans, confirmationEvidence, ...pair } = input;
  if (pair.publication !== undefined) {
    fail('INVALID_INPUT', 'a squash check takes no publication evidence', { field: 'publication' });
  }
  const mergeInput = { ...pair, tool: 'merge-gate', route: 'forge' };
  validateInput('merge-check', mergeInput);
  if (typeof head !== 'string' || !OBJECT_ID.test(head)) {
    fail('INVALID_INPUT', 'head must be a full lowercase commit object id', { field: 'head' });
  }
  if (!Number.isSafeInteger(pullRequest) || pullRequest < 1) {
    fail('INVALID_INPUT', 'pullRequest must be a positive integer', { field: 'pullRequest' });
  }
  if (approvedPlans === undefined && !isSafeBaseRef(expectedTarget)) {
    fail('INVALID_INPUT', 'expectedTarget must be the exact pull request base branch', {
      field: 'expectedTarget',
    });
  }
  if (approvedPlans !== undefined) {
    const files = new Set();
    const invalid =
      !Array.isArray(approvedPlans) ||
      approvedPlans.some((plan) => {
        if (
          !plan ||
          typeof plan.file !== 'string' ||
          typeof plan.original !== 'string' ||
          path.posix.dirname(plan.original) !== mergeInput.artifactDir ||
          !plan.original.endsWith('.md') ||
          plan.file !==
            path.posix.join(
              mergeInput.artifactDir,
              'archive',
              path.posix.basename(plan.original),
            ) ||
          typeof plan.digest !== 'string' ||
          !SHA256.test(plan.digest) ||
          !Array.isArray(plan.ids) ||
          plan.ids.some((id) => typeof id !== 'string' || !REQUIREMENT_ID.test(id)) ||
          files.has(plan.file)
        ) {
          return true;
        }
        files.add(plan.file);
        return false;
      });
    if (invalid) {
      fail('INVALID_INPUT', 'approvedPlans must contain distinct archived plan bindings', {
        field: 'approvedPlans',
      });
    }
  }
  return mergeCheck(
    { ...mergeInput, head, pullRequest, expectedTarget, approvedPlans, confirmationEvidence },
    { ...deps, fs: deps.fs ?? nodeFs },
    { readCanonical, compareSpecSets, inheritedOf },
  );
}

// Runs one operation and returns its envelope, never throwing. Every operation but `parse` needs
// `deps.runner` (process runner); `deps.fs` defaults to Node's `fs`.
export async function executeOperation(operation, input = {}, deps = {}) {
  try {
    if (!REQUIREMENT_DELTAS_OPERATIONS.includes(operation)) {
      fail('INVALID_INPUT', `unknown operation: ${operation}`);
    }
    validateInput(operation, input);
    if (operation !== 'parse' && typeof deps.runner !== 'function') {
      fail('INTERNAL_ERROR', 'a process runner is required');
    }
    const data = await HANDLERS[operation](input, { ...deps, fs: deps.fs ?? nodeFs });
    return { ok: true, operation, data };
  } catch (error) {
    return errorEnvelope(operation, error);
  }
}

// The failure envelope of any thrown value; an unknown error is reported as `INTERNAL_ERROR`.
export function errorEnvelope(operation, error) {
  const known = error instanceof RequirementDeltasError;
  return {
    ok: false,
    operation: REQUIREMENT_DELTAS_OPERATIONS.includes(operation) ? operation : null,
    error: {
      code: known ? error.code : 'INTERNAL_ERROR',
      message: known ? error.message : String(error?.message ?? error),
      ...(known && Object.keys(error.details).length > 0 ? { details: error.details } : {}),
    },
  };
}

// The process exit code of an envelope: 0 when `ok`, else per `ERROR_CODES` (default 1).
export function exitCodeFor(envelope) {
  if (envelope.ok) return 0;
  return ERROR_CODES[envelope.error.code] ?? 1;
}
