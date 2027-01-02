// Runtime-state helper: the `command-run` operations on the owned-run records of a deferred gate,
// the combined gate or whole-suite command a leaf returned unstarted and the top-level thread runs
// and awaits itself. One small JSON file per run at
// `<RUNTIME_STATE_ROOT>/.effective-flow/command-runs/<RUN_ID>.json`, its gate log at
// `.effective-flow/command-runs/logs/<RUN_ID>.log`:
//
//   command-run eligibility {host, harnessFamily, installKind, delegationState, callerGrant,
//                            sessionMode, forPr, prAuthorTrusted?, headRepoIsBase?,
//                            acceptanceRun?, autopilotRun?: {cwd, runId}}
//   command-run register    {cwd, sessionId, workflow, round, executionRoot, entries, deferral,
//                            resume?, previous?}
//   command-run attach      {cwd, sessionId, runId, token, hostTaskId, start}
//   command-run complete    {cwd, sessionId, runId, token, termination, exitCode, completion,
//                            current?}
//   command-run release     {cwd, sessionId, runId, token}
//   command-run show        {cwd, sessionId, runId, token, expectedState?}
//   command-run list        {cwd, sessionId?}
//   command-run prune       {cwd, items: [{runId, hostTask?}]}
//
// `eligibility` only reads: it checks that the caller's environment facts are consistent and
// looks the host x harness family x install kind row up in `long-check-host-qualification.json`
// beside this module. It proves nothing about the environment. A transport child and every
// non-interactive or headless session are `ineligible`, with one exception: a package stage of an open
// concept run, a top-level thread on T3 Code or the observing session on Claude Code, names its run in
// `autopilotRun`, and `run-check` of `autopilot-core.mjs` must return `conceptRun` for it, a run that is
// observed on the stated host (reason `concept-run`). A delegated orchestrator is eligible only with its caller's grant (`callerGrant: true`); a pull-request site (`forPr: true`) only with both
// trust facts literally `true` (`untrusted-head` otherwise). A `qualified` row admits; a
// `candidate` row admits only an opted-in acceptance run (`acceptanceRun: true`, reason
// `acceptance-run`). Only `commandRunEligibility`'s third parameter replaces the shipped table,
// for tests: no CLI argument, environment variable or path does.
//
// Ownership mirrors the presence markers: `register` creates a record no-clobber and returns its
// 32-hex `token` once; `attach`, `complete` and `release` act only on a record whose `token` and
// `sessionId` match (NOT_OWNER otherwise). Every record is at most MAX_RECORD_BYTES; `show` (the
// owner's pre-start or resume verification) and `list` only read and never
// return a token; `register` and `show` return the log path absolute, anchored at the runtime root. Nothing decides by age: `list` flags an `active` record older
// than STALE_AFTER_MS as `possiblyStale`. A record becomes `orphaned` only through `prune` with the
// full proof: it is `active`, the caller reports its host task `not-running` or `unknown`, and the
// owning session's wisdom file `.effective-flow/.wisdom-accumulation-<SESSION_ID>.tmp.md` is
// absent. `prune` removes only `completed`, `released` and `orphaned` records, each with its log,
// and keeps a `completed` leg of a multi-leg dispatch while its session's wisdom file exists; it
// never stops a process.
//
// Overlapping deferred entries of one tree binding run once: `register` merges its `entries`
// through `mergeDeferredEntries`, so an entry whose commands another entry already contains as an
// ordered subsequence joins that superset. A multi-leg dispatch carries a bounded `resume` object;
// `legsUsed` derives from the stored legs of the same session, workflow and `resume.dispatch`. A
// follow-up leg names its `previous` leg, which must be the latest of them, and a first leg while
// such legs exist, or a reused `previous`, is LEG_PREDECESSOR_MISMATCH; a leg beyond the first
// leg's `legBound` is LEG_BOUND_REACHED. Both write nothing. The three tree snapshots (deferral, start, completion)
// are compared by `evaluateTreeBinding`. `complete` caps the gate log at MAX_LOG_BYTES, keeping its
// head and tail.

import { createHash, randomBytes } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  RUNTIME_STATE_DIR,
  assertDirectoryChain,
  atomicWrite,
  createNoClobber,
  ensureGuardedDirectory,
  guardTargets,
} from './runtime-state-guard.mjs';
import {
  ACQUIRED_AT_PATTERN,
  FORBIDDEN_ROOT_CHARACTERS,
  MAX_REPORTED_ENTRIES,
  OPERATION_KEYS,
  StateOutcome,
  TOKEN_PATTERN,
  fail,
  makeContext,
  requireClosedKeys,
  requireObject,
  requireRootSyntax,
  resolveRoot,
} from './effective-flow-state-core.mjs';
import { isObject, readBoundedFile, sameFileRead } from './runtime-file-primitives.mjs';

export const COMMAND_RUN_DIRECTORY = 'command-runs';
export const COMMAND_RUN_LOG_DIRECTORY = 'logs';
export const COMMAND_RUN_SCHEMA_VERSION = 1;
export const MAX_RECORD_BYTES = 16 * 1024;
// The gate log bound: a longer log keeps its first LOG_HEAD_BYTES and last LOG_TAIL_BYTES around
// one truncation line, so the result stays at most MAX_LOG_BYTES.
export const MAX_LOG_BYTES = 1024 * 1024;
export const LOG_HEAD_BYTES = 256 * 1024;
export const LOG_TAIL_BYTES = MAX_LOG_BYTES - LOG_HEAD_BYTES - 128;
export const STALE_AFTER_MS = 4 * 60 * 60 * 1000;
export const MAX_COMMANDS = 16;
export const MAX_COMMAND_BYTES = 512;
export const MAX_ENTRIES = 8;
export const MAX_RETURNED_COMMITS = 64;
export const MAX_LEG_BOUND = 10;
export const MAX_PRUNE_ITEMS = MAX_REPORTED_ENTRIES;
export const MAX_EXECUTION_ROOT_BYTES = 1024;

export const COMMAND_RUN_WORKFLOWS = Object.freeze([
  'autopilot',
  'build',
  'docs',
  'fix',
  'iterate',
  'maintain',
  'merge-gate',
  'refactor',
  'review',
]);
export const ENTRY_KINDS = Object.freeze(['combined-gate', 'suite-command', 'test-command']);
export const COMMAND_RUN_STATES = Object.freeze(['active', 'completed', 'released', 'orphaned']);
export const TERMINATIONS = Object.freeze(['exited', 'timeout', 'unconfirmed']);
export const HOST_TASK_STATES = Object.freeze(['running', 'not-running', 'unknown']);
export const PRUNE_RESULTS = Object.freeze([
  'removed',
  'orphaned',
  'active',
  'possibly-suspended',
  'wisdom-unreadable',
  'invalid',
  'missing',
  'changed',
]);
export const RECORD_KEYS = Object.freeze([
  'schemaVersion',
  'runId',
  'token',
  'sessionId',
  'workflow',
  'round',
  'commands',
  'cwd',
  'contributors',
  'snapshots',
  'hostTaskId',
  'logPath',
  'registeredAt',
  'startedAt',
  'completedAt',
  'updatedAt',
  'termination',
  'exitCode',
  'state',
  'resume',
]);
export const SNAPSHOT_KEYS = Object.freeze(['head', 'indexTree', 'statusDigest']);
export const RESUME_INPUT_KEYS = Object.freeze([
  'dispatch',
  'before',
  'returnedCommits',
  'scopeRecordRef',
  'mergeHead',
  'head',
  'round',
  'requestingStep',
  'legBound',
]);
export const RESUME_KEYS = Object.freeze([...RESUME_INPUT_KEYS, 'legsUsed']);

// Eligibility vocabulary. A host outside KNOWN_HOST_FAMILIES is looked up like any other and, with
// no row, is `ineligible`.
export const LONG_CHECK_QUALIFICATION_FILE = 'long-check-host-qualification.json';
export const QUALIFICATION_OUTCOMES = Object.freeze([
  'qualified',
  'candidate',
  'unqualified',
  'unproven',
]);
export const AUTHORITIES = Object.freeze(['same-sandbox-profile']);
export const HARNESS_FAMILIES = Object.freeze(['claude', 'codex']);
// The portable build is the only installation kind, so the build and the lookup refuse a native row.
export const INSTALL_KINDS = Object.freeze(['portable']);
export const DELEGATION_STATES = Object.freeze([
  'top-level',
  'delegated-orchestrator',
  'transport-child',
]);
export const SESSION_MODES = Object.freeze(['interactive', 'non-interactive', 'headless']);
export const KNOWN_HOST_FAMILIES = Object.freeze({
  't3-code': Object.freeze(['claude', 'codex']),
  'claude-code': Object.freeze(['claude']),
});
export const ELIGIBILITY_REASONS = Object.freeze([
  'inconsistent-host-harness',
  'inconsistent-caller-grant',
  'transport-child',
  'session-mode',
  'no-caller-grant',
  'untrusted-head',
  'no-row',
  'row-candidate',
  'row-unproven',
  'row-unqualified',
]);
// The one reason besides `null` that accompanies an `eligible` verdict: a `candidate` row admitting
// an opted-in acceptance run. It is no refusal reason, so it stays out of ELIGIBILITY_REASONS.
export const ACCEPTANCE_RUN_REASON = 'acceptance-run';
// The reason of an admitted package stage of an open concept run. Codex as a host has no row, so a run
// there is not among them.
export const CONCEPT_RUN_REASON = 'concept-run';
const CONCEPT_RUN_HOSTS = Object.freeze(['t3-code', 'claude-code']);
export const QUALIFICATION_ROW_KEYS = Object.freeze([
  'host',
  'harnessFamily',
  'installKind',
  'outcome',
  'authority',
  'acceptance',
]);
export const ACCEPTANCE_KEYS = Object.freeze(['doc', 'anchor', 'releasedVersion']);
const MAX_QUALIFICATION_BYTES = 64 * 1024;
const QUALIFICATION_PATH = fileURLToPath(
  new URL(`./${LONG_CHECK_QUALIFICATION_FILE}`, import.meta.url),
);

const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const OBJECT_ID_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
export const COMMAND_RUN_ID_PATTERN = /^([a-z][a-z-]{0,31})-([0-9a-f]{16})$/;
const HOST_TASK_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const HOST_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const STEP_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;
const RELATIVE_REFERENCE_PATTERN = /^[A-Za-z0-9._/-]{1,256}$/;
const DOC_PATTERN = /^docs\/[A-Za-z0-9._/-]{1,240}\.md$/;
const ANCHOR_PATTERN = /^[a-z0-9][a-z0-9-]{0,127}$/;
const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)$/;
const CONTROL_PATTERN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
export const RECORD_NAME_PATTERN = /^([a-z][a-z-]{0,31}-[0-9a-f]{16})\.json$/;
// The temporaries of `createNoClobber` (`.command-run-<16 hex>.tmp`) and `atomicWrite`
// (`.<RUN_ID>.json.<16 hex>.tmp`); `list` skips them.
const NO_CLOBBER_PREFIX = '.command-run-';
const TEMPORARY_PATTERN =
  /^\.(?:command-run-[0-9a-f]{16}|[a-z][a-z-]{0,31}-[0-9a-f]{16}\.json\.[0-9a-f]{16})\.tmp$/;
const READ_FLAGS = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);

// ---------------------------------------------------------------------------------------------
// Field shapes, shared by input validation (INVALID_INPUT) and record validation (a reason)

function isPositiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function isIsoTime(value) {
  return (
    typeof value === 'string' &&
    ACQUIRED_AT_PATTERN.test(value) &&
    new Date(value).toISOString() === value
  );
}

function isWellFormed(value) {
  return typeof value.isWellFormed !== 'function' || value.isWellFormed();
}

function hasExactKeys(value, keys) {
  if (!isObject(value)) return false;
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => own.includes(key));
}

function isRelativeReference(value) {
  return (
    typeof value === 'string' &&
    RELATIVE_REFERENCE_PATTERN.test(value) &&
    !value.startsWith('/') &&
    value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
  );
}

export function isSnapshot(value) {
  return (
    hasExactKeys(value, SNAPSHOT_KEYS) &&
    typeof value.head === 'string' &&
    OBJECT_ID_PATTERN.test(value.head) &&
    typeof value.indexTree === 'string' &&
    OBJECT_ID_PATTERN.test(value.indexTree) &&
    typeof value.statusDigest === 'string' &&
    SHA256_PATTERN.test(value.statusDigest)
  );
}

function isCommand(value) {
  return (
    typeof value === 'string' &&
    value.trim() !== '' &&
    Buffer.byteLength(value, 'utf8') <= MAX_COMMAND_BYTES &&
    !CONTROL_PATTERN.test(value) &&
    isWellFormed(value)
  );
}

function isCommandList(value) {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= MAX_COMMANDS &&
    value.every(isCommand)
  );
}

// Besides the shared root rule, a quote or whitespace would break the JSON result line or the
// single-quoted `cd -- '<cwd>'` the top-level thread starts the gate with.
const EXECUTION_ROOT_EXTRA_CHARACTERS = /["\s]/u;

function isExecutionRoot(value) {
  return (
    typeof value === 'string' &&
    path.isAbsolute(value) &&
    !EXECUTION_ROOT_EXTRA_CHARACTERS.test(value) &&
    path.normalize(value) === value &&
    (value === '/' || !value.endsWith('/')) &&
    Buffer.byteLength(value, 'utf8') <= MAX_EXECUTION_ROOT_BYTES &&
    !FORBIDDEN_ROOT_CHARACTERS.test(value) &&
    isWellFormed(value)
  );
}

function isContributor(value) {
  return (
    hasExactKeys(value, ['kind', 'source']) &&
    ENTRY_KINDS.includes(value.kind) &&
    isRelativeReference(value.source)
  );
}

// The `resume` problem, or null. `withLegs` is the stored form, which carries `legsUsed`.
function resumeProblem(value, withLegs) {
  if (!hasExactKeys(value, withLegs ? RESUME_KEYS : RESUME_INPUT_KEYS)) return 'keys';
  if (!isPositiveInteger(value.dispatch)) return 'dispatch';
  if (typeof value.before !== 'string' || !OBJECT_ID_PATTERN.test(value.before)) return 'before';
  const commits = value.returnedCommits;
  if (
    !Array.isArray(commits) ||
    commits.length > MAX_RETURNED_COMMITS ||
    !commits.every((sha) => typeof sha === 'string' && OBJECT_ID_PATTERN.test(sha)) ||
    new Set(commits).size !== commits.length
  ) {
    return 'returned-commits';
  }
  if (value.scopeRecordRef !== null && !isRelativeReference(value.scopeRecordRef)) {
    return 'scope-record-ref';
  }
  if (
    value.mergeHead !== null &&
    (typeof value.mergeHead !== 'string' || !OBJECT_ID_PATTERN.test(value.mergeHead))
  ) {
    return 'merge-head';
  }
  if (typeof value.head !== 'string' || !OBJECT_ID_PATTERN.test(value.head)) return 'head';
  if (!isPositiveInteger(value.round)) return 'round';
  if (typeof value.requestingStep !== 'string' || !STEP_PATTERN.test(value.requestingStep)) {
    return 'requesting-step';
  }
  if (!isPositiveInteger(value.legBound) || value.legBound > MAX_LEG_BOUND) return 'leg-bound';
  if (withLegs && (!isPositiveInteger(value.legsUsed) || value.legsUsed > value.legBound)) {
    return 'legs-used';
  }
  return null;
}

function requireSessionId(value) {
  if (typeof value !== 'string' || !SESSION_ID_PATTERN.test(value)) {
    fail('INVALID_INPUT', `sessionId must match ${SESSION_ID_PATTERN.source}`);
  }
  return value;
}

function requireRunId(value, label = 'runId') {
  const match = typeof value === 'string' ? COMMAND_RUN_ID_PATTERN.exec(value) : null;
  if (!match || !COMMAND_RUN_WORKFLOWS.includes(match[1])) {
    fail('INVALID_INPUT', `${label} must be <workflow>-<16 hex> of a command-run workflow`);
  }
  return value;
}

function requireToken(value, label = 'token') {
  if (typeof value !== 'string' || !TOKEN_PATTERN.test(value)) {
    fail('INVALID_INPUT', `${label} must match ${TOKEN_PATTERN.source}`);
  }
  return value;
}

function requireSnapshot(value, label) {
  if (!isSnapshot(value)) {
    fail(
      'INVALID_INPUT',
      `${label} must be exactly {head, indexTree, statusDigest}: two object names and a SHA-256`,
    );
  }
  return { head: value.head, indexTree: value.indexTree, statusDigest: value.statusDigest };
}

function requireEnum(value, allowed, label) {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    fail('INVALID_INPUT', `${label} must be one of ${allowed.join(', ')}`);
  }
  return value;
}

// Validates the deferred entries a leaf returned: `{commands, cwd, kind, source}` each.
function requireEntries(value, executionRoot) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ENTRIES) {
    fail('INVALID_INPUT', `entries must hold 1 to ${MAX_ENTRIES} deferred entries`);
  }
  return value.map((entry, index) => {
    const label = `entries[${index}]`;
    requireObject(entry, label);
    requireClosedKeys(entry, ['commands', 'cwd', 'kind', 'source'], label);
    if (!isCommandList(entry.commands)) {
      fail(
        'INVALID_INPUT',
        `${label}.commands must hold 1 to ${MAX_COMMANDS} single-line commands of at most ${MAX_COMMAND_BYTES} bytes`,
      );
    }
    if (entry.cwd !== executionRoot) {
      fail('INVALID_INPUT', `${label}.cwd must equal executionRoot`);
    }
    requireEnum(entry.kind, ENTRY_KINDS, `${label}.kind`);
    if (!isRelativeReference(entry.source)) {
      fail('INVALID_INPUT', `${label}.source must be a relative instruction or CI path`);
    }
    return {
      commands: [...entry.commands],
      cwd: entry.cwd,
      kind: entry.kind,
      source: entry.source,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Pure decisions

// Whether `small` appears in `large` in the same order, not necessarily contiguous.
export function isOrderedSubsequence(small, large) {
  let at = 0;
  for (const command of large) {
    if (at < small.length && small[at] === command) at += 1;
  }
  return at === small.length;
}

// Merges the deferred entries of one tree binding: an entry whose commands an entry of the same
// `cwd` already contains as an ordered subsequence joins it, so the superset runs once and its
// result maps to every contributing entry. Returns the groups in the order of their first entry,
// each `{commands, cwd, entries: [index], contributors: [{kind, source}]}`.
export function mergeDeferredEntries(entries) {
  const order = entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => b.entry.commands.length - a.entry.commands.length || a.index - b.index);
  const groups = [];
  for (const { entry, index } of order) {
    const group = groups.find(
      (candidate) =>
        candidate.cwd === entry.cwd && isOrderedSubsequence(entry.commands, candidate.commands),
    );
    if (group) group.members.push({ index, entry });
    else
      groups.push({ commands: [...entry.commands], cwd: entry.cwd, members: [{ index, entry }] });
  }
  return groups
    .map((group) => {
      const members = group.members.sort((a, b) => a.index - b.index);
      return {
        commands: group.commands,
        cwd: group.cwd,
        entries: members.map((member) => member.index),
        contributors: members.map((member) => ({
          kind: member.entry.kind,
          source: member.entry.source,
        })),
      };
    })
    .sort((a, b) => a.entries[0] - b.entries[0]);
}

export function sameSnapshot(left, right) {
  return SNAPSHOT_KEYS.every((key) => left?.[key] === right?.[key]);
}

// The tree binding of one run: a change between deferral and start, or between completion and
// `current` (the snapshot immediately before acceptance), makes the result unacceptable; a change
// between start and completion is the gate's own output, accepted and reported as `generated`.
export function evaluateTreeBinding({ deferral, start = null, completion = null, current = null }) {
  if (start === null) return { acceptable: false, reason: 'not-started', generated: false };
  if (!sameSnapshot(deferral, start)) {
    return { acceptable: false, reason: 'changed-before-start', generated: false };
  }
  if (completion === null) return { acceptable: false, reason: 'not-completed', generated: false };
  const generated = !sameSnapshot(start, completion);
  if (current !== null && !sameSnapshot(completion, current)) {
    return { acceptable: false, reason: 'changed-after-completion', generated };
  }
  return { acceptable: true, reason: null, generated };
}

// The gate outcome a completed run supports: `passed` or `failed` only for an observed exit on an
// acceptable tree binding, `not-run` for everything else (timeout, unconfirmed termination,
// mismatch).
export function gateOutcome({ termination, exitCode, treeBinding }) {
  if (!treeBinding?.acceptable || termination !== 'exited' || !Number.isSafeInteger(exitCode)) {
    return 'not-run';
  }
  return exitCode === 0 ? 'passed' : 'failed';
}

// Whether a site may send the deferral line for a PR head: only when the PR author passes the
// shipped author-trust rule (`trustedAuthor` of `issue-intake-core.mjs`) and the head repository
// is the base repository. Anything but two literal `true` values refuses.
export function deferralTrust({ prAuthorTrusted, headRepoIsBase } = {}) {
  if (prAuthorTrusted !== true) return { deferral: 'refused', reason: 'untrusted-author' };
  if (headRepoIsBase !== true) return { deferral: 'refused', reason: 'fork-head' };
  return { deferral: 'allowed', reason: null };
}

function compareVersions(left, right) {
  const a = VERSION_PATTERN.exec(left).slice(1).map(Number);
  const b = VERSION_PATTERN.exec(right).slice(1).map(Number);
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

// Validates the long-check qualification table and returns its rows. Structural rules always
// apply; a `qualified` row needs a set `authority` and an `acceptance` entry, a `candidate` row
// a set `authority` and `acceptance: null` (it admits before any acceptance is recorded). With
// `options` (the build), a qualified row's acceptance must also resolve: `resolveAcceptance(doc, anchor)`
// returns true, and `releasedVersion` is not newer than `currentVersion`. Throws an Error naming
// the first failed rule.
export function validateLongCheckHostQualification(table, options = {}) {
  const problem = (message) => {
    throw new Error(`long-check host qualification: ${message}`);
  };
  if (!hasExactKeys(table, ['schemaVersion', 'records'])) {
    problem('the table must be exactly {schemaVersion, records}');
  }
  if (table.schemaVersion !== 1) problem('schemaVersion must be 1');
  if (!Array.isArray(table.records)) problem('records must be an array');
  const seen = new Set();
  const rows = table.records.map((row, index) => {
    const at = `records[${index}]`;
    if (!hasExactKeys(row, QUALIFICATION_ROW_KEYS)) {
      problem(`${at} must have exactly ${QUALIFICATION_ROW_KEYS.join(', ')}`);
    }
    if (typeof row.host !== 'string' || !HOST_PATTERN.test(row.host)) problem(`${at}.host`);
    if (!HARNESS_FAMILIES.includes(row.harnessFamily)) problem(`${at}.harnessFamily`);
    if (!INSTALL_KINDS.includes(row.installKind)) problem(`${at}.installKind`);
    const families = KNOWN_HOST_FAMILIES[row.host];
    if (families && !families.includes(row.harnessFamily)) {
      problem(`${at} pairs host ${row.host} with harness family ${row.harnessFamily}`);
    }
    if (!QUALIFICATION_OUTCOMES.includes(row.outcome)) problem(`${at}.outcome`);
    if (row.authority !== null && !AUTHORITIES.includes(row.authority)) {
      problem(`${at}.authority must be null or one of ${AUTHORITIES.join(', ')}`);
    }
    if (row.acceptance !== null) {
      const acceptance = row.acceptance;
      if (!hasExactKeys(acceptance, ACCEPTANCE_KEYS)) {
        problem(`${at}.acceptance must be null or exactly {doc, anchor, releasedVersion}`);
      }
      if (
        typeof acceptance.doc !== 'string' ||
        !DOC_PATTERN.test(acceptance.doc) ||
        acceptance.doc.split('/').some((segment) => segment === '..' || segment === '.')
      ) {
        problem(`${at}.acceptance.doc must be a Markdown path below docs/`);
      }
      if (typeof acceptance.anchor !== 'string' || !ANCHOR_PATTERN.test(acceptance.anchor)) {
        problem(`${at}.acceptance.anchor must be a heading anchor`);
      }
      if (
        typeof acceptance.releasedVersion !== 'string' ||
        !VERSION_PATTERN.test(acceptance.releasedVersion)
      ) {
        problem(`${at}.acceptance.releasedVersion must be x.y.z`);
      }
    }
    const key = `${row.host}\u0000${row.harnessFamily}\u0000${row.installKind}`;
    if (seen.has(key)) problem(`${at} repeats ${row.host}/${row.harnessFamily}/${row.installKind}`);
    seen.add(key);
    if (row.outcome === 'candidate') {
      if (row.authority === null) problem(`${at} is a candidate without an authority`);
      if (row.acceptance !== null) problem(`${at} is a candidate with an acceptance entry`);
    }
    if (row.outcome === 'qualified') {
      if (row.authority === null) problem(`${at} is qualified without an authority`);
      if (row.acceptance === null) problem(`${at} is qualified without an acceptance entry`);
      if (options.resolveAcceptance) {
        const { doc, anchor } = row.acceptance;
        if (!options.resolveAcceptance(doc, anchor)) {
          problem(`${at} is qualified, but ${doc}#${anchor} does not resolve`);
        }
      }
      if (options.currentVersion !== undefined) {
        if (!VERSION_PATTERN.test(options.currentVersion ?? '')) {
          problem('currentVersion must be x.y.z');
        }
        if (compareVersions(row.acceptance.releasedVersion, options.currentVersion) > 0) {
          problem(
            `${at} is qualified by release ${row.acceptance.releasedVersion}, newer than ${options.currentVersion}`,
          );
        }
      }
    }
    return Object.freeze({
      host: row.host,
      harnessFamily: row.harnessFamily,
      installKind: row.installKind,
      outcome: row.outcome,
      authority: row.authority,
    });
  });
  return Object.freeze(rows);
}

// The eligibility verdict for validated environment facts and table rows. `facts.conceptRun` is the
// proven membership in an open concept run that is observed on `facts.host`.
export function decideEligibility(facts, rows) {
  const result = (verdict, reason, row) => ({
    verdict,
    reason,
    host: facts.host,
    harnessFamily: facts.harnessFamily,
    installKind: facts.installKind,
    delegationState: facts.delegationState,
    sessionMode: facts.sessionMode,
    acceptanceRun: facts.acceptanceRun,
    row: row === null ? null : { outcome: row.outcome, authority: row.authority },
  });
  const verdict = (reason, row = null) => result('ineligible', reason, row);
  const admit = (reason, row) => result('eligible', reason, row);
  const families = KNOWN_HOST_FAMILIES[facts.host];
  if (families && !families.includes(facts.harnessFamily)) {
    return verdict('inconsistent-host-harness');
  }
  if (facts.callerGrant && facts.delegationState !== 'delegated-orchestrator') {
    return verdict('inconsistent-caller-grant');
  }
  if (facts.delegationState === 'transport-child') return verdict('transport-child');
  const conceptRun =
    facts.sessionMode === 'non-interactive' &&
    facts.conceptRun === true &&
    CONCEPT_RUN_HOSTS.includes(facts.host);
  if (facts.sessionMode !== 'interactive' && !conceptRun) return verdict('session-mode');
  if (facts.delegationState === 'delegated-orchestrator' && !facts.callerGrant) {
    return verdict('no-caller-grant');
  }
  if (facts.forPr && deferralTrust(facts).deferral !== 'allowed') return verdict('untrusted-head');
  const row = rows.find(
    (candidate) =>
      candidate.host === facts.host &&
      candidate.harnessFamily === facts.harnessFamily &&
      candidate.installKind === facts.installKind,
  );
  if (!row) return verdict('no-row');
  if (row.outcome === 'qualified') return admit(conceptRun ? CONCEPT_RUN_REASON : null, row);
  if (row.outcome === 'candidate' && facts.acceptanceRun) return admit(ACCEPTANCE_RUN_REASON, row);
  return verdict(`row-${row.outcome}`, row);
}

async function loadShippedTable(context) {
  const read = await readBoundedFile(context.fs, QUALIFICATION_PATH, MAX_QUALIFICATION_BYTES);
  if (read.state !== 'ok') {
    fail('INVALID_STATE', `${LONG_CHECK_QUALIFICATION_FILE} is not readable (${read.state})`);
  }
  try {
    return validateLongCheckHostQualification(JSON.parse(read.content.toString('utf8')));
  } catch (error) {
    fail('INVALID_STATE', error.message);
  }
}

// ---------------------------------------------------------------------------------------------
// Paths, clock and record schema

function prepare(operation, input, deps) {
  requireObject(input, 'input');
  requireClosedKeys(input, OPERATION_KEYS[operation], 'input');
  return makeContext(deps);
}

async function resolve(context, cwd) {
  await requireRootSyntax(cwd);
  await resolveRoot(context, cwd);
}

function runPaths(cwd, runId, sessionId) {
  const stateDir = path.join(cwd, RUNTIME_STATE_DIR);
  const directory = path.join(stateDir, COMMAND_RUN_DIRECTORY);
  const logs = path.join(directory, COMMAND_RUN_LOG_DIRECTORY);
  return {
    stateDir,
    directory,
    logs,
    record: runId === undefined ? null : path.join(directory, `${runId}.json`),
    log: runId === undefined ? null : path.join(logs, `${runId}.log`),
    wisdom:
      sessionId === undefined
        ? null
        : path.join(stateDir, `.wisdom-accumulation-${sessionId}.tmp.md`),
  };
}

export function logPathOf(runId) {
  return `${RUNTIME_STATE_DIR}/${COMMAND_RUN_DIRECTORY}/${COMMAND_RUN_LOG_DIRECTORY}/${runId}.log`;
}

function nowIso(deps) {
  return new Date((deps.now ?? Date.now)()).toISOString();
}

// Returns null for a valid record named `runId`, else the first failed field as the reason.
export function recordProblem(value, runId) {
  if (!hasExactKeys(value, RECORD_KEYS)) return 'keys';
  if (value.schemaVersion !== COMMAND_RUN_SCHEMA_VERSION) return 'schema-version';
  if (value.runId !== runId) return 'run-id';
  const match = COMMAND_RUN_ID_PATTERN.exec(runId);
  if (!match || match[1] !== value.workflow) return 'run-id';
  if (typeof value.token !== 'string' || !TOKEN_PATTERN.test(value.token)) return 'token';
  if (typeof value.sessionId !== 'string' || !SESSION_ID_PATTERN.test(value.sessionId)) {
    return 'session-id';
  }
  if (!COMMAND_RUN_WORKFLOWS.includes(value.workflow)) return 'workflow';
  if (value.round !== null && !isPositiveInteger(value.round)) return 'round';
  if (!isCommandList(value.commands)) return 'commands';
  if (!isExecutionRoot(value.cwd)) return 'cwd';
  if (
    !Array.isArray(value.contributors) ||
    value.contributors.length === 0 ||
    value.contributors.length > MAX_ENTRIES ||
    !value.contributors.every(isContributor)
  ) {
    return 'contributors';
  }
  const snapshots = value.snapshots;
  if (!hasExactKeys(snapshots, ['deferral', 'start', 'completion'])) return 'snapshots';
  if (!isSnapshot(snapshots.deferral)) return 'snapshots';
  if (snapshots.start !== null && !isSnapshot(snapshots.start)) return 'snapshots';
  if (snapshots.completion !== null && !isSnapshot(snapshots.completion)) return 'snapshots';
  if (
    value.hostTaskId !== null &&
    (typeof value.hostTaskId !== 'string' || !HOST_TASK_ID_PATTERN.test(value.hostTaskId))
  ) {
    return 'host-task-id';
  }
  if (value.logPath !== logPathOf(runId)) return 'log-path';
  if (!isIsoTime(value.registeredAt) || !isIsoTime(value.updatedAt)) return 'timestamps';
  if (value.startedAt !== null && !isIsoTime(value.startedAt)) return 'timestamps';
  if (value.completedAt !== null && !isIsoTime(value.completedAt)) return 'timestamps';
  if (value.termination !== null && !TERMINATIONS.includes(value.termination)) {
    return 'termination';
  }
  const exited = value.termination === 'exited';
  if (exited !== (value.exitCode !== null)) return 'exit-code';
  if (
    exited &&
    !(Number.isSafeInteger(value.exitCode) && value.exitCode >= 0 && value.exitCode <= 255)
  ) {
    return 'exit-code';
  }
  if (!COMMAND_RUN_STATES.includes(value.state)) return 'state';
  const attached = value.startedAt !== null;
  if (attached !== (value.hostTaskId !== null) || attached !== (snapshots.start !== null)) {
    return 'attachment';
  }
  const completed = value.state === 'completed';
  if (
    completed !== (value.completedAt !== null) ||
    completed !== (value.termination !== null) ||
    completed !== (snapshots.completion !== null) ||
    (completed && !attached)
  ) {
    return 'completion';
  }
  if (value.resume !== null && resumeProblem(value.resume, true) !== null) return 'resume';
  return null;
}

function serialize(record) {
  const text = `${JSON.stringify(Object.fromEntries(RECORD_KEYS.map((key) => [key, record[key]])))}\n`;
  if (Buffer.byteLength(text, 'utf8') > MAX_RECORD_BYTES) {
    fail('INVALID_INPUT', `the command-run record would exceed ${MAX_RECORD_BYTES} bytes`);
  }
  return text;
}

// Reads one record without following a symlink: `{ state: 'missing' }`, `{ state: 'valid', read,
// record }` or `{ state: 'invalid', reason, read? }`.
export async function readRecord(context, target, runId) {
  const read = await readBoundedFile(context.fs, target, MAX_RECORD_BYTES);
  if (read.state === 'missing') return { state: 'missing' };
  if (read.state !== 'ok') return { state: 'invalid', reason: read.state };
  let parsed;
  try {
    parsed = JSON.parse(read.content.toString('utf8'));
  } catch {
    return { state: 'invalid', reason: 'invalid-json', read };
  }
  const reason = recordProblem(parsed, runId);
  return reason ? { state: 'invalid', reason, read } : { state: 'valid', read, record: parsed };
}

async function unchanged(context, target, read) {
  const again = await readBoundedFile(context.fs, target, MAX_RECORD_BYTES);
  return again.state === 'ok' && sameFileRead(read, again);
}

// Loads the caller's own record and proves token and session; returns `{ loaded }` or an outcome.
async function loadOwn(context, paths, runId, sessionId, token) {
  if (!(await assertDirectoryChain(context.cwd, paths.directory, { allowMissing: true }))) {
    return new StateOutcome('COMMAND_RUN_NOT_FOUND', { runId });
  }
  const loaded = await readRecord(context, paths.record, runId);
  if (loaded.state === 'missing') return new StateOutcome('COMMAND_RUN_NOT_FOUND', { runId });
  if (loaded.state === 'invalid') {
    return new StateOutcome('COMMAND_RUN_INVALID', { runId, reason: loaded.reason });
  }
  if (loaded.record.token !== token) {
    return new StateOutcome('NOT_OWNER', { runId, reason: 'token-mismatch' });
  }
  if (loaded.record.sessionId !== sessionId) {
    return new StateOutcome('NOT_OWNER', { runId, reason: 'session-mismatch' });
  }
  return { loaded };
}

async function writeOwn(context, paths, record, read) {
  const written = await atomicWrite(context, paths.record, serialize(record), {
    beforeRename: async () => !(await unchanged(context, paths.record, read)),
  });
  return written.written
    ? null
    : new StateOutcome('NOT_OWNER', { runId: record.runId, reason: 'changed' });
}

function wrongState(record, expected) {
  return new StateOutcome('COMMAND_RUN_STATE', {
    runId: record.runId,
    state: record.state,
    attached: record.startedAt !== null,
    expected,
  });
}

// Whether the session's wisdom file exists: `present` for any entry at its name, `absent` only for
// ENOENT, `unreadable` for every other failure.
async function wisdomState(context, wisdom) {
  try {
    await context.fs.lstat(wisdom);
    return 'present';
  } catch (error) {
    return error?.code === 'ENOENT' ? 'absent' : 'unreadable';
  }
}

// The size of a log: null when it is absent, false for a non-regular entry.
async function logBytes(context, target) {
  try {
    const info = await context.fs.lstat(target);
    return info.isFile() ? info.size : false;
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    return false;
  }
}

// Caps one gate log at MAX_LOG_BYTES: a longer log is rewritten (through the guarded atomic write)
// as its head, one truncation line and its tail. It never follows a symlink.
export async function capLog(context, target) {
  let info;
  try {
    info = await context.fs.lstat(target);
  } catch (error) {
    if (error?.code === 'ENOENT') return { present: false, bytes: 0, truncated: false };
    fail('UNSAFE_TARGET', `cannot inspect ${target}: ${error?.code ?? error?.message}`);
  }
  if (!info.isFile()) fail('UNSAFE_TARGET', `${target} is not a regular file`);
  if (info.size <= MAX_LOG_BYTES) return { present: true, bytes: info.size, truncated: false };
  let handle;
  let head;
  let tail;
  let size;
  try {
    handle = await context.fs.open(target, READ_FLAGS);
    const opened = await handle.stat();
    if (!opened.isFile() || opened.ino !== info.ino || opened.dev !== info.dev) {
      fail('UNSAFE_TARGET', `${target} changed while it was opened`);
    }
    size = opened.size;
    head = Buffer.alloc(LOG_HEAD_BYTES);
    tail = Buffer.alloc(LOG_TAIL_BYTES);
    const headRead = await handle.read(head, 0, LOG_HEAD_BYTES, 0);
    const tailRead = await handle.read(tail, 0, LOG_TAIL_BYTES, size - LOG_TAIL_BYTES);
    head = head.subarray(0, headRead.bytesRead);
    tail = tail.subarray(0, tailRead.bytesRead);
  } finally {
    await handle?.close().catch(() => {});
  }
  const omitted = size - head.length - tail.length;
  const marker = Buffer.from(`\n[... ${omitted} bytes truncated ...]\n`, 'utf8');
  const content = Buffer.concat([head, marker, tail]);
  await atomicWrite(context, target, content);
  return { present: true, bytes: content.length, truncated: true, originalBytes: size };
}

// ---------------------------------------------------------------------------------------------
// Operations

// The `autopilotRun` fact, `null` when absent. Only a top-level thread without a person states it.
function requireAutopilotRun(value, facts) {
  if (value === undefined) return null;
  if (
    !hasExactKeys(value, ['cwd', 'runId']) ||
    typeof value.cwd !== 'string' ||
    !path.isAbsolute(value.cwd) ||
    typeof value.runId !== 'string'
  ) {
    fail('INVALID_INPUT', 'autopilotRun must be exactly {cwd, runId} with an absolute cwd');
  }
  if (
    facts.sessionMode !== 'non-interactive' ||
    facts.delegationState !== 'top-level' ||
    facts.callerGrant ||
    facts.acceptanceRun
  ) {
    fail(
      'INVALID_INPUT',
      'autopilotRun needs sessionMode non-interactive, delegationState top-level, callerGrant false and acceptanceRun false',
    );
  }
  return value;
}

// Whether `run-check` finds the run open and in an open concept run whose observer is on `host`; every
// failure is no proof. The imports are dynamic so that no other state helper call loads these cores.
async function conceptRunProven({ cwd, runId }, host, deps) {
  const { executeOperation } = await import('./autopilot-core.mjs');
  const { runner, env, now } = deps;
  const checked = await executeOperation('run-check', { cwd, runId }, { runner, env, now });
  if (!checked.ok || checked.data.conceptRun === undefined) return false;
  const { executeOperation: conceptRun } = await import('./concept-run-core.mjs');
  const { conceptRunId } = checked.data.conceptRun;
  const input = { runtimeRoot: cwd, cwd, conceptRunId };
  const read = await conceptRun('run-read', input, { runner, env, now });
  return read.ok && read.data.run.observer.host === host;
}

// `overlay` is the test-only replacement of the shipped table, a parsed table object. The
// dispatcher never passes it, so the shipped CLI always reads the shipped table.
export async function commandRunEligibility(input, deps = {}, overlay) {
  const context = prepare('command-run eligibility', input, deps);
  if (typeof input.host !== 'string' || !HOST_PATTERN.test(input.host)) {
    fail('INVALID_INPUT', `host must match ${HOST_PATTERN.source}`);
  }
  const facts = {
    host: input.host,
    harnessFamily: requireEnum(input.harnessFamily, HARNESS_FAMILIES, 'harnessFamily'),
    installKind: requireEnum(input.installKind, INSTALL_KINDS, 'installKind'),
    delegationState: requireEnum(input.delegationState, DELEGATION_STATES, 'delegationState'),
    callerGrant: input.callerGrant,
    sessionMode: requireEnum(input.sessionMode, SESSION_MODES, 'sessionMode'),
    forPr: input.forPr,
    prAuthorTrusted: input.prAuthorTrusted ?? null,
    headRepoIsBase: input.headRepoIsBase ?? null,
    acceptanceRun: input.acceptanceRun === undefined ? false : input.acceptanceRun,
  };
  if (typeof facts.callerGrant !== 'boolean')
    fail('INVALID_INPUT', 'callerGrant must be a boolean');
  if (typeof facts.forPr !== 'boolean') fail('INVALID_INPUT', 'forPr must be a boolean');
  if (typeof facts.acceptanceRun !== 'boolean') {
    fail('INVALID_INPUT', 'acceptanceRun must be a boolean when present');
  }
  for (const key of ['prAuthorTrusted', 'headRepoIsBase']) {
    if (facts.forPr) {
      // `null` is an unproven fact, which makes the pull-request site ineligible.
      if (!(key in input) || (input[key] !== null && typeof input[key] !== 'boolean')) {
        fail(
          'INVALID_INPUT',
          `a pull-request site (forPr: true) needs ${key}: true, false or null`,
        );
      }
    } else if (input[key] !== undefined && input[key] !== null) {
      // Outside a pull request the fact is unused: `null` or absent, never a stated value.
      fail('INVALID_INPUT', `${key} belongs only to a pull-request site (forPr: true)`);
    }
  }
  const autopilotRun = requireAutopilotRun(input.autopilotRun, facts);
  if (autopilotRun !== null) {
    facts.conceptRun = await conceptRunProven(autopilotRun, facts.host, deps);
  }
  const rows =
    overlay === undefined
      ? await loadShippedTable(context)
      : validateLongCheckHostQualification(overlay);
  return decideEligibility(facts, rows);
}

export async function commandRunRegister(input, deps = {}) {
  const context = prepare('command-run register', input, deps);
  const sessionId = requireSessionId(input.sessionId);
  const workflow = requireEnum(input.workflow, COMMAND_RUN_WORKFLOWS, 'workflow');
  if (input.round !== null && !isPositiveInteger(input.round)) {
    fail('INVALID_INPUT', 'round must be null or a positive integer');
  }
  if (!isExecutionRoot(input.executionRoot)) {
    fail(
      'INVALID_INPUT',
      'executionRoot must be a normalized absolute path without quotes, whitespace, $, backticks, backslashes or control characters',
    );
  }
  const entries = requireEntries(input.entries, input.executionRoot);
  const deferral = requireSnapshot(input.deferral, 'deferral');
  const resumeInput = input.resume ?? null;
  if (resumeInput !== null) {
    const reason = resumeProblem(resumeInput, false);
    if (reason) fail('INVALID_INPUT', `resume is invalid (${reason})`);
  }
  const previous = input.previous ?? null;
  if (previous !== null) {
    requireObject(previous, 'previous');
    requireClosedKeys(previous, ['runId', 'token'], 'previous');
    requireRunId(previous.runId, 'previous.runId');
    requireToken(previous.token, 'previous.token');
    if (resumeInput === null) fail('INVALID_INPUT', 'a follow-up leg (previous) needs resume');
  }
  const groups = mergeDeferredEntries(entries);
  if (groups.length !== 1) {
    return new StateOutcome('ENTRIES_NOT_MERGEABLE', {
      groups: groups.map((group) => group.entries),
    });
  }
  await resolve(context, input.cwd);
  let legsUsed = 1;
  if (resumeInput !== null) {
    const legs = await dispatchLegs(context, sessionId, workflow, resumeInput.dispatch);
    const latest = legs.reduce(
      (best, leg) => (best === null || leg.resume.legsUsed > best.resume.legsUsed ? leg : best),
      null,
    );
    if (previous === null && latest !== null) {
      return new StateOutcome('LEG_PREDECESSOR_MISMATCH', {
        runId: latest.runId,
        reason: 'previous-required',
      });
    }
    if (previous !== null) {
      const prior = await loadOwn(
        context,
        runPaths(context.cwd, previous.runId),
        previous.runId,
        sessionId,
        previous.token,
      );
      if (prior instanceof StateOutcome) return prior;
      const record = prior.loaded.record;
      if (record.state !== 'completed') return wrongState(record, 'completed');
      if (record.resume === null) fail('INVALID_INPUT', 'previous carries no resume');
      if (record.workflow !== workflow || record.resume.dispatch !== resumeInput.dispatch) {
        fail('INVALID_INPUT', 'previous belongs to another workflow or dispatch');
      }
      if (record.resume.legBound !== resumeInput.legBound) {
        fail('INVALID_INPUT', 'legBound is fixed by the first leg');
      }
      // Only the latest leg may be continued, so a reused `previous` cannot restart the count.
      if (latest === null || latest.runId !== record.runId) {
        return new StateOutcome('LEG_PREDECESSOR_MISMATCH', {
          runId: record.runId,
          reason: 'superseded',
        });
      }
      const used = Math.max(legs.length, record.resume.legsUsed);
      if (used + 1 > record.resume.legBound) {
        return new StateOutcome('LEG_BOUND_REACHED', {
          runId: record.runId,
          legsUsed: used,
          legBound: record.resume.legBound,
        });
      }
      legsUsed = used + 1;
    }
  }
  const suffix = (deps.randomRunSuffix ?? (() => randomBytes(8).toString('hex')))();
  const runId = requireRunId(`${workflow}-${suffix}`);
  const paths = runPaths(context.cwd, runId);
  const now = nowIso(deps);
  const token = (deps.randomToken ?? (() => randomBytes(16).toString('hex')))();
  const group = groups[0];
  const record = {
    schemaVersion: COMMAND_RUN_SCHEMA_VERSION,
    runId,
    token,
    sessionId,
    workflow,
    round: input.round,
    commands: group.commands,
    cwd: input.executionRoot,
    contributors: group.contributors,
    snapshots: { deferral, start: null, completion: null },
    hostTaskId: null,
    logPath: logPathOf(runId),
    registeredAt: now,
    startedAt: null,
    completedAt: null,
    updatedAt: now,
    termination: null,
    exitCode: null,
    state: 'active',
    resume:
      resumeInput === null
        ? null
        : Object.fromEntries(
            RESUME_KEYS.map((key) => [
              key,
              key === 'legsUsed'
                ? legsUsed
                : key === 'returnedCommits'
                  ? [...resumeInput.returnedCommits]
                  : resumeInput[key],
            ]),
          ),
  };
  const content = serialize(record);
  await ensureGuardedDirectory(context, paths.stateDir);
  await ensureGuardedDirectory(context, paths.directory);
  await ensureGuardedDirectory(context, paths.logs);
  const created = await createNoClobber(context, paths.record, content, {
    tempPrefix: NO_CLOBBER_PREFIX,
    fs: deps.fs,
    now: deps.now,
  });
  if (!created.created) return new StateOutcome('COMMAND_RUN_EXISTS', { runId });
  return {
    runId,
    token,
    logPath: path.join(context.cwd, record.logPath),
    commands: record.commands,
    contributors: record.contributors,
    entries: group.entries,
    legsUsed: record.resume === null ? null : legsUsed,
    legBound: record.resume?.legBound ?? null,
    registeredAt: now,
  };
}

// The valid stored legs of one multi-leg dispatch: the records of `sessionId` and `workflow` whose
// `resume.dispatch` is `dispatch`, in any state.
async function dispatchLegs(context, sessionId, workflow, dispatch) {
  const { directory } = runPaths(context.cwd);
  if (!(await assertDirectoryChain(context.cwd, directory, { allowMissing: true }))) return [];
  let names;
  try {
    names = await context.fs.readdir(directory);
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    fail('UNSAFE_TARGET', `cannot list ${directory}: ${error?.code ?? error?.message}`);
  }
  const legs = [];
  for (const name of names.sort()) {
    const match = RECORD_NAME_PATTERN.exec(name);
    if (!match || !match[1].startsWith(`${workflow}-`)) continue;
    const loaded = await readRecord(context, runPaths(context.cwd, match[1]).record, match[1]);
    if (loaded.state !== 'valid') continue;
    const { record } = loaded;
    if (
      record.sessionId === sessionId &&
      record.workflow === workflow &&
      record.resume?.dispatch === dispatch
    ) {
      legs.push(record);
    }
  }
  return legs;
}

function requireOwnInput(input) {
  return {
    sessionId: requireSessionId(input.sessionId),
    runId: requireRunId(input.runId),
    token: requireToken(input.token),
  };
}

export async function commandRunAttach(input, deps = {}) {
  const context = prepare('command-run attach', input, deps);
  const { sessionId, runId, token } = requireOwnInput(input);
  if (typeof input.hostTaskId !== 'string' || !HOST_TASK_ID_PATTERN.test(input.hostTaskId)) {
    fail('INVALID_INPUT', `hostTaskId must match ${HOST_TASK_ID_PATTERN.source}`);
  }
  const start = requireSnapshot(input.start, 'start');
  await resolve(context, input.cwd);
  const paths = runPaths(context.cwd, runId);
  const own = await loadOwn(context, paths, runId, sessionId, token);
  if (own instanceof StateOutcome) return own;
  const { record, read } = own.loaded;
  const result = (value, replayed) => ({
    runId,
    hostTaskId: value.hostTaskId,
    startedAt: value.startedAt,
    startMatchesDeferral: sameSnapshot(value.snapshots.deferral, value.snapshots.start),
    ...(replayed ? { replayed: true } : {}),
  });
  if (record.state !== 'active') return wrongState(record, 'active');
  if (record.startedAt !== null) {
    if (record.hostTaskId === input.hostTaskId && sameSnapshot(record.snapshots.start, start)) {
      return result(record, true);
    }
    return wrongState(record, 'unattached');
  }
  const now = nowIso(deps);
  const next = {
    ...record,
    hostTaskId: input.hostTaskId,
    startedAt: now,
    updatedAt: now,
    snapshots: { ...record.snapshots, start },
  };
  const refused = await writeOwn(context, paths, next, read);
  return refused ?? result(next, false);
}

export async function commandRunComplete(input, deps = {}) {
  const context = prepare('command-run complete', input, deps);
  const { sessionId, runId, token } = requireOwnInput(input);
  const termination = requireEnum(input.termination, TERMINATIONS, 'termination');
  const exitCode = input.exitCode;
  if (termination === 'exited') {
    if (!Number.isSafeInteger(exitCode) || exitCode < 0 || exitCode > 255) {
      fail('INVALID_INPUT', 'an exited run needs an exitCode from 0 to 255');
    }
  } else if (exitCode !== null) {
    fail('INVALID_INPUT', `a ${termination} run has exitCode null`);
  }
  const completion = requireSnapshot(input.completion, 'completion');
  const current = input.current === undefined ? null : requireSnapshot(input.current, 'current');
  await resolve(context, input.cwd);
  const paths = runPaths(context.cwd, runId);
  const own = await loadOwn(context, paths, runId, sessionId, token);
  if (own instanceof StateOutcome) return own;
  const { record, read } = own.loaded;
  const result = (value, log, replayed) => {
    const treeBinding = evaluateTreeBinding({ ...value.snapshots, current });
    return {
      runId,
      state: value.state,
      termination: value.termination,
      exitCode: value.exitCode,
      completedAt: value.completedAt,
      log,
      treeBinding,
      gate: gateOutcome({ termination: value.termination, exitCode: value.exitCode, treeBinding }),
      ...(replayed ? { replayed: true } : {}),
    };
  };
  if (record.state === 'completed') {
    if (
      record.termination === termination &&
      record.exitCode === exitCode &&
      sameSnapshot(record.snapshots.completion, completion)
    ) {
      const bytes = await logBytes(context, paths.log);
      return result(
        record,
        {
          present: typeof bytes === 'number',
          bytes: typeof bytes === 'number' ? bytes : 0,
          truncated: false,
        },
        true,
      );
    }
    return wrongState(record, 'active');
  }
  if (record.state !== 'active') return wrongState(record, 'active');
  if (record.startedAt === null) return wrongState(record, 'attached');
  await assertDirectoryChain(context.cwd, paths.logs, { allowMissing: true });
  const log = await capLog(context, paths.log);
  const now = nowIso(deps);
  const next = {
    ...record,
    state: 'completed',
    completedAt: now,
    updatedAt: now,
    termination,
    exitCode,
    snapshots: { ...record.snapshots, completion },
  };
  const refused = await writeOwn(context, paths, next, read);
  return refused ?? result(next, log, false);
}

export async function commandRunRelease(input, deps = {}) {
  const context = prepare('command-run release', input, deps);
  const { sessionId, runId, token } = requireOwnInput(input);
  await resolve(context, input.cwd);
  const paths = runPaths(context.cwd, runId);
  const own = await loadOwn(context, paths, runId, sessionId, token);
  if (own instanceof StateOutcome) {
    if (own.code === 'COMMAND_RUN_NOT_FOUND') return { runId, released: false, reason: 'missing' };
    return own;
  }
  const { record, read } = own.loaded;
  if (record.state !== 'active') {
    return {
      runId,
      released: false,
      reason: record.state === 'released' ? 'already-released' : record.state,
    };
  }
  const now = nowIso(deps);
  const next = { ...record, state: 'released', updatedAt: now };
  const refused = await writeOwn(context, paths, next, read);
  return refused ?? { runId, released: true, hostTaskId: record.hostTaskId };
}

// The owner's read of a completed record for resume, or an active record for pre-start
// verification. Return the binding and absolute log path without the token.
export async function commandRunShow(input, deps = {}) {
  const context = prepare('command-run show', input, deps);
  const { sessionId, runId, token } = requireOwnInput(input);
  const expectedState =
    input.expectedState === undefined
      ? 'completed'
      : requireEnum(input.expectedState, ['active', 'completed'], 'expectedState');
  await resolve(context, input.cwd);
  const own = await loadOwn(context, runPaths(context.cwd, runId), runId, sessionId, token);
  if (own instanceof StateOutcome) return own;
  const { record } = own.loaded;
  if (record.state !== expectedState) return wrongState(record, expectedState);
  return {
    runId,
    state: record.state,
    sessionId: record.sessionId,
    workflow: record.workflow,
    round: record.round,
    commands: record.commands,
    cwd: record.cwd,
    contributors: record.contributors,
    snapshots: record.snapshots,
    hostTaskId: record.hostTaskId,
    termination: record.termination,
    exitCode: record.exitCode,
    completedAt: record.completedAt,
    resume: record.resume,
    logPath: path.join(context.cwd, record.logPath),
  };
}

// `logPath` is absolute here as in `register` and `show`, so a listed record's log is readable
// without knowing the runtime-state root.
function publicRecord(record, now, cwd) {
  const since = Date.parse(record.updatedAt);
  return {
    runId: record.runId,
    state: record.state,
    sessionId: record.sessionId,
    workflow: record.workflow,
    round: record.round,
    commands: record.commands,
    hostTaskId: record.hostTaskId,
    logPath: path.join(cwd, record.logPath),
    registeredAt: record.registeredAt,
    startedAt: record.startedAt,
    completedAt: record.completedAt,
    termination: record.termination,
    exitCode: record.exitCode,
    legsUsed: record.resume?.legsUsed ?? null,
    legBound: record.resume?.legBound ?? null,
    ageSeconds: Math.max(0, Math.floor((now - since) / 1000)),
    possiblyStale: record.state === 'active' && now - since > STALE_AFTER_MS,
  };
}

export async function commandRunList(input, deps = {}) {
  const context = prepare('command-run list', input, deps);
  const only = input.sessionId === undefined ? undefined : requireSessionId(input.sessionId);
  await resolve(context, input.cwd);
  const paths = runPaths(context.cwd);
  const now = (deps.now ?? Date.now)();
  const result = {
    directory: `${RUNTIME_STATE_DIR}/${COMMAND_RUN_DIRECTORY}`,
    staleAfterHours: STALE_AFTER_MS / 3_600_000,
    records: [],
    unexpected: [],
    logBytesTotal: 0,
    truncated: false,
  };
  if (!(await assertDirectoryChain(context.cwd, paths.directory, { allowMissing: true }))) {
    return result;
  }
  let names;
  try {
    names = (await context.fs.readdir(paths.directory)).sort();
  } catch (error) {
    if (error?.code === 'ENOENT') return result;
    fail('UNSAFE_TARGET', `cannot list ${paths.directory}: ${error?.code ?? error?.message}`);
  }
  const logsPresent = await assertDirectoryChain(context.cwd, paths.logs, { allowMissing: true });
  for (const name of names) {
    if (name === COMMAND_RUN_LOG_DIRECTORY || TEMPORARY_PATTERN.test(name)) continue;
    const match = RECORD_NAME_PATTERN.exec(name);
    if (result.records.length + result.unexpected.length >= MAX_REPORTED_ENTRIES) {
      result.truncated = true;
      break;
    }
    if (!match) {
      // An untrusted name is never echoed, only its digest.
      result.unexpected.push({ fileNameSha256: createHash('sha256').update(name).digest('hex') });
      continue;
    }
    const runId = match[1];
    const run = runPaths(context.cwd, runId);
    const loaded = await readRecord(context, run.record, runId);
    if (loaded.state === 'missing') continue;
    if (only !== undefined && (loaded.state !== 'valid' || loaded.record.sessionId !== only)) {
      continue;
    }
    const bytes = logsPresent ? await logBytes(context, run.log) : null;
    const size = typeof bytes === 'number' ? bytes : null;
    if (size !== null) result.logBytesTotal += size;
    if (loaded.state !== 'valid') {
      result.records.push({ runId, state: 'invalid', reason: loaded.reason, logBytes: size });
      continue;
    }
    const wisdomFile = await wisdomState(
      context,
      runPaths(context.cwd, runId, loaded.record.sessionId).wisdom,
    );
    result.records.push({
      ...publicRecord(loaded.record, now, context.cwd),
      wisdomFile,
      logBytes: size,
    });
  }
  return result;
}

export async function commandRunPrune(input, deps = {}) {
  const context = prepare('command-run prune', input, deps);
  const items = input.items;
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_PRUNE_ITEMS) {
    fail('INVALID_INPUT', `items must hold 1 to ${MAX_PRUNE_ITEMS} entries`);
  }
  const normalized = items.map((item, index) => {
    const label = `items[${index}]`;
    requireObject(item, label);
    requireClosedKeys(item, ['runId', 'hostTask'], label);
    const runId = requireRunId(item.runId, `${label}.runId`);
    const hostTask =
      item.hostTask === undefined
        ? null
        : requireEnum(item.hostTask, HOST_TASK_STATES, `${label}.hostTask`);
    return { runId, hostTask };
  });
  if (new Set(normalized.map((item) => item.runId)).size !== normalized.length) {
    fail('INVALID_INPUT', 'items must name each runId once');
  }
  await resolve(context, input.cwd);
  const base = runPaths(context.cwd);
  if (!(await assertDirectoryChain(context.cwd, base.directory, { allowMissing: true }))) {
    return { items: normalized.map(({ runId }) => ({ runId, result: 'missing' })) };
  }
  const logsPresent = await assertDirectoryChain(context.cwd, base.logs, { allowMissing: true });
  await guardTargets(context, [
    ...normalized.map(({ runId }) => runPaths(context.cwd, runId).record),
    ...(logsPresent ? normalized.map(({ runId }) => runPaths(context.cwd, runId).log) : []),
  ]);
  const results = [];
  for (const item of normalized) {
    results.push({ runId: item.runId, result: await pruneOne(context, item, logsPresent, deps) });
  }
  return { items: results };
}

async function pruneOne(context, { runId, hostTask }, logsPresent, deps) {
  const paths = runPaths(context.cwd, runId);
  const loaded = await readRecord(context, paths.record, runId);
  if (loaded.state === 'missing') return 'missing';
  if (loaded.state === 'invalid') return 'invalid';
  const { record, read } = loaded;
  // A completed leg of a multi-leg dispatch still counts toward its leg bound while its session
  // may resume, so it stays as long as the session's wisdom file exists.
  if (record.state === 'active' || (record.state === 'completed' && record.resume !== null)) {
    const wisdom = await wisdomState(
      context,
      runPaths(context.cwd, runId, record.sessionId).wisdom,
    );
    if (wisdom === 'present') return 'possibly-suspended';
    if (wisdom === 'unreadable') return 'wisdom-unreadable';
  }
  if (record.state === 'active') {
    if (hostTask !== 'not-running' && hostTask !== 'unknown') return 'active';
    const now = nowIso(deps);
    const written = await atomicWrite(
      context,
      paths.record,
      serialize({ ...record, state: 'orphaned', updatedAt: now }),
      { beforeRename: async () => !(await unchanged(context, paths.record, read)) },
    );
    return written.written ? 'orphaned' : 'changed';
  }
  await assertDirectoryChain(context.cwd, paths.directory);
  if (!(await unchanged(context, paths.record, read))) return 'changed';
  await unlinkQuietly(context, paths.record);
  if (logsPresent) {
    await assertDirectoryChain(context.cwd, paths.logs);
    await unlinkQuietly(context, paths.log);
  }
  return 'removed';
}

async function unlinkQuietly(context, target) {
  try {
    await context.fs.unlink(target);
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      fail('WRITE_FAILED', `cannot remove ${target}: ${error?.code ?? error?.message}`);
    }
  }
}
