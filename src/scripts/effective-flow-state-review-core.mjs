// Runtime-state helper: the two `review` operations. `review open-report` is the overflow path of
// `review`'s local-mode persistence: it guards and creates `.effective-flow/review/`, allocates the `review-report-local` path,
// and reserves the report's finding IDs.
//
//   review open-report  {cwd, owner: {workflow: "review"}, count, waitSeconds?}
//
// It composes the existing parts instead of copying them: the directory guard of
// `runtime-state-guard.mjs`, the allocation of `dated-name-allocation.mjs` that `mechanics
// name-allocate` runs for the same family, with the same clock (`deps.now`) and time-zone
// (`deps.timeZone`, the process zone by default) sources, so both compute the same date, and the
// `memory reserve` transaction of `effective-flow-state-memory-core.mjs` with its outcomes
// (MIGRATION_REQUIRED, LOCK_HELD, LEGACY_MEMORY_INVALID and the others). The report directory is
// fixed here and no caller supplies it. The path is computed and guarded before anything is
// reserved, so a failed allocation or guard reserves nothing; a migration that is still required
// is reported before any directory is created. It writes no report file: the content stays with the
// caller. The result is the reserve result plus `reportPath` (absolute, already guarded),
// `reportName` and `reportDate`.
//
//   review write-report  {cwd, owner: {workflow: "review"}, language, invocationPrefix, scope,
//                         projectType, findings, skipped?, closedObservations?, notesFiltered?,
//                         validationSkipped?, waitSeconds?}
//
// The local-mode persistence of `review` as one call: it validates and sanitises the admitted
// findings (`review-report-render.mjs` owns that content contract), runs the read-only migration
// precheck and, when the `runtimeMigration.directory` marker is missing, exactly the `memory
// migrate-directory` transaction with the same root, owner and wait (a MIGRATION_NOT_NEEDED race
// counts as done; the reserve transaction re-checks the marker under its lock), guards and creates the report directory and
// allocates the path as `open-report` does, reserves exactly one ID per finding, renders the
// report and creates it through the no-clobber primitive of `runtime-state-guard.mjs`, and returns
// the chat summary. The migration lock and the reserve lock are taken one after the other, so the
// worst-case wait is twice `waitSeconds`. A path taken between the allocation and the create is
// re-allocated here, at most MAX_REPORT_REALLOCATIONS times. Every failure before the reservation
// reserves nothing (INVALID_INPUT naming the key and finding index, an outcome of the migration
// step such as LEGACY_MEMORY_INVALID or MIGRATION_INCOMPLETE, the guard refusals, the reserve
// outcomes such as LOCK_HELD); every failure after it is the outcome REPORT_WRITE_FAILED with the
// reserved range, the failing step and any guard code, and leaves no report file of this call
// (`foreignPath` names a foreign file that took the report name, which stays). The result is the
// reserve result plus `reportPath`, `reportName`, `reportDate`, `ids`, `summary` and `migration`.
// It only creates new reports: augmenting an existing one stays outside this operation.
//
// `migration` is on every result and outcome after the precheck, in one of four shapes:
// `{performed: false}` (the marker existed), `{performed: false, raced: true}` (another writer
// migrated first), `{performed: true, ...}` with the migration result (`source`, `copiedCount`,
// `keptCount`, `skipped` and the rest; also on a later outcome of the same call), and
// `{performed: false, failed: true}` on every outcome of the migration step itself, the
// precheck's LEGACY_MEMORY_INVALID included; such an outcome reserves nothing and writes no
// report. An error the migration throws takes the generic error path.
//
// `writeSecurityReport` is the same writer for the `review-report-security` name family. It is
// internal to the helpers (`issue-buddy-core.mjs`) and no operation: it takes the `write-report`
// input with any memory-lock owner and exactly one finding, and returns the open finding of an
// existing local report with the same root-cause signature instead of writing a second one.

import nodeFs from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import {
  MechanicsError,
  REVIEW_REPORT_LOCAL_FAMILY,
  REVIEW_REPORT_SECURITY_FAMILY,
  allocateReviewReport,
} from './dated-name-allocation.mjs';
import {
  OPERATION_KEYS,
  StateError,
  StateOutcome,
  fail,
  makeContext,
  requireClosedKeys,
  requireObject,
  requireOwnerInput,
  requireRootSyntax,
  requireWaitSeconds,
  resolveRoot,
} from './effective-flow-state-core.mjs';
import {
  MAX_RESERVE_COUNT,
  formatFindingId,
  migrateDirectory,
  precheckMigration,
  reserveMemory,
} from './effective-flow-state-memory-core.mjs';
import {
  LABELS,
  ReportInputError,
  fenceOpener,
  normaliseReportInput,
  renderReport,
  renderSummary,
} from './review-report-render.mjs';
import {
  RUNTIME_STATE_DIR,
  RuntimeStateError,
  assertDirectoryChain,
  createNoClobber,
  ensureGuardedDirectory,
  guardTarget,
} from './runtime-state-guard.mjs';

export const REVIEW_REPORT_DIR = `${RUNTIME_STATE_DIR}/review`;
export const REVIEW_WORKFLOW = 'review';
// How often `write-report` re-allocates a report path another writer took before its create.
export const MAX_REPORT_REALLOCATIONS = 3;
// The temporary-file family of the report create: `.write-report-<16 hex>.tmp`, which matches no
// `review-report-*` name and no `*.md` reader glob.
export const REPORT_TEMP_PREFIX = '.write-report-';
// The guard refusals a REPORT_WRITE_FAILED outcome names, so the run keeps its setup handling.
const GUARD_CODES = Object.freeze(['RUNTIME_STATE_UNSAFE', 'UNSAFE_TARGET']);

function requireReviewOwner(value) {
  const owner = requireOwnerInput('memory', value);
  if (owner.workflow !== REVIEW_WORKFLOW) {
    fail('INVALID_INPUT', `owner.workflow must be ${REVIEW_WORKFLOW}`);
  }
  return owner;
}

function requireRequest(input) {
  requireObject(input, 'input');
  requireClosedKeys(input, OPERATION_KEYS['review open-report'], 'input');
  const owner = requireReviewOwner(input.owner);
  requireWaitSeconds(input.waitSeconds);
  if (!Number.isInteger(input.count) || input.count < 1 || input.count > MAX_RESERVE_COUNT) {
    fail('INVALID_INPUT', `count must be an integer from 1 to ${MAX_RESERVE_COUNT}`);
  }
  return owner;
}

// The allocation's own refusals keep their meaning: an unsafe report directory is UNSAFE_TARGET,
// anything else an internal failure.
function allocate(cwd, deps, family) {
  try {
    return allocateReviewReport(deps.allocationFs ?? nodeFs, {
      family,
      cwdReal: cwd,
      dir: REVIEW_REPORT_DIR,
      now: new Date((deps.now ?? Date.now)()),
      timeZone: deps.timeZone,
    });
  } catch (error) {
    if (error instanceof MechanicsError) {
      throw new StateError(
        error.code === 'UNSAFE_PATH' ? 'UNSAFE_TARGET' : 'INTERNAL_ERROR',
        `cannot allocate the review report path: ${error.message}`,
      );
    }
    throw error;
  }
}

// Guards and creates `.effective-flow/review/` and allocates a guarded report path; nothing is
// reserved. Shared by `open-report` and `write-report`.
async function prepareReportPath(context, deps, family) {
  const stateDir = path.join(context.cwd, RUNTIME_STATE_DIR);
  const reviewDir = path.join(context.cwd, REVIEW_REPORT_DIR);
  await ensureGuardedDirectory(context, stateDir);
  await ensureGuardedDirectory(context, reviewDir);
  await guardTarget(context, reviewDir);
  return allocateGuarded(context, deps, family);
}

async function allocateGuarded(context, deps, family) {
  const allocation = allocate(context.cwd, deps, family);
  const reportPath = path.join(context.cwd, ...allocation.path.split('/'));
  await guardTarget(context, reportPath);
  return { ...allocation, reportPath };
}

// The input every memory transaction of this module shares: the root, the owner, and the wait.
function memoryInput(input, owner) {
  return {
    cwd: input.cwd,
    owner: { workflow: owner.workflow },
    ...(input.waitSeconds === undefined ? {} : { waitSeconds: input.waitSeconds }),
  };
}

function reserveInput(input, owner, count) {
  return { ...memoryInput(input, owner), count };
}

export async function openReport(input, deps) {
  const owner = requireRequest(input);
  const context = makeContext(deps);
  await requireRootSyntax(input.cwd);
  await resolveRoot(context, input.cwd);
  // Read-only, before any directory exists: the reserve transaction re-checks under the lock.
  const pending = await precheckMigration(context);
  if (pending instanceof StateOutcome) return pending;

  const allocation = await prepareReportPath(context, deps, REVIEW_REPORT_LOCAL_FAMILY);
  const reserved = await reserveMemory(reserveInput(input, owner, input.count), deps);
  if (reserved instanceof StateOutcome) return reserved;
  return {
    ...reserved,
    reportPath: allocation.reportPath,
    reportName: allocation.name,
    reportDate: allocation.date,
  };
}

// ---------------------------------------------------------------------------------------------
// review write-report

// Validates the whole input before any Git call: the closed keys, the owner, the wait, and the
// report content. A refused content field is INVALID_INPUT carrying `key` and, for a finding
// field, `findingIndex`.
function requireWriteRequest(input, requireOwner = requireReviewOwner) {
  requireObject(input, 'input');
  requireClosedKeys(input, OPERATION_KEYS['review write-report'], 'input');
  const owner = requireOwner(input.owner);
  requireWaitSeconds(input.waitSeconds);
  const { cwd: _cwd, owner: _owner, waitSeconds: _wait, ...content } = input;
  try {
    return { owner, report: normaliseReportInput(content, { maxFindings: MAX_RESERVE_COUNT }) };
  } catch (error) {
    if (!(error instanceof ReportInputError)) throw error;
    const failure = new StateError('INVALID_INPUT', error.message);
    failure.envelopeDetails = {
      key: error.key,
      ...(error.findingIndex === undefined ? {} : { findingIndex: error.findingIndex }),
    };
    throw failure;
  }
}

// One step after the reservation; a throw becomes REPORT_WRITE_FAILED naming `step`.
class StepFailure extends Error {
  constructor(step, cause) {
    super(cause?.message ?? String(cause), { cause });
    this.step = step;
  }
}

async function step(name, fn) {
  try {
    return await fn();
  } catch (error) {
    throw new StepFailure(name, error);
  }
}

function writeFailed(reserved, failure) {
  const cause = failure.cause;
  const code = cause instanceof RuntimeStateError ? cause.code : undefined;
  return new StateOutcome('REPORT_WRITE_FAILED', {
    first: reserved.first,
    last: reserved.last,
    firstId: reserved.firstId,
    lastId: reserved.lastId,
    count: reserved.count,
    step: failure.step,
    ...(GUARD_CODES.includes(code) ? { guardCode: code } : {}),
    ...(typeof cause?.foreignPath === 'string' ? { foreignPath: cause.foreignPath } : {}),
    message: failure.message,
  });
}

// Renders the report and its summary for the reserved IDs and creates the report, re-allocating a
// taken path. Both are rendered before the create, so nothing can fail once the file exists.
// Returns the allocation the report was created at and the summary.
async function createReport(context, deps, family, report, ids, first) {
  let allocation = first;
  for (let attempt = 0; ; attempt += 1) {
    const { content, summary } = await step('render', () => ({
      content: renderReport(report, { ids, date: allocation.date }),
      summary: renderSummary(report, { ids, reportPath: allocation.reportPath }),
    }));
    const created = await step('create', () =>
      createNoClobber(context, allocation.reportPath, content, {
        tempPrefix: REPORT_TEMP_PREFIX,
        fs: context.fs,
        now: deps.now,
      }),
    );
    if (created.created) return { allocation, summary };
    if (attempt >= MAX_REPORT_REALLOCATIONS) {
      throw new StepFailure(
        'create',
        new Error(
          `the report path was taken ${attempt + 1} times; it was re-allocated ${MAX_REPORT_REALLOCATIONS} times`,
        ),
      );
    }
    allocation = await step('allocate', () => allocateGuarded(context, deps, family));
  }
}

// The `migration` shape of an outcome of the migration step itself.
const MIGRATION_FAILED = Object.freeze({ performed: false, failed: true });

function withMigration(outcome, migration) {
  return new StateOutcome(outcome.code, { ...outcome.details, migration });
}

// The migration step of `write-report`: the read-only precheck and, when the marker is missing,
// the `memory migrate-directory` transaction itself (reused, not copied). No second precheck
// follows: it would hold no lock, and the reserve transaction re-reads the memory and re-checks
// the marker under the lock before any ID or report exists.
// Returns the `migration` shape, or an outcome that already carries it.
async function ensureMigrated(context, input, owner, deps) {
  const pending = await precheckMigration(context);
  if (pending === null) return { performed: false };
  if (pending.code !== 'MIGRATION_REQUIRED') return withMigration(pending, MIGRATION_FAILED);
  const migrated = await migrateDirectory(memoryInput(input, owner), deps);
  if (!(migrated instanceof StateOutcome)) return { performed: true, ...migrated };
  if (migrated.code !== 'MIGRATION_NOT_NEEDED') return withMigration(migrated, MIGRATION_FAILED);
  const { lockRelease } = migrated.details;
  return { performed: false, raced: true, ...(lockRelease ? { lockRelease } : {}) };
}

export async function writeReport(input, deps) {
  return persistReport(input, deps, REVIEW_REPORT_LOCAL_FAMILY, requireWriteRequest(input));
}

// A local report name the readers glob, and one line that opens a finding block.
const REPORT_NAME = /^review-report-[A-Za-z0-9._-]+\.md$/;
const FINDING_HEADING = /^### \[(R-\d{7,})\](?:[ \t]|$)/;
// The implementation (✅) or publication (🔓) note that closes a finding for `apply`. A line of
// finding text that starts with one carries a `\` before it.
const CLOSING_NOTE = /^[-*+>_\s]*(?:✅|🔓)/u;
const SIGNATURE_PREFIXES = Object.freeze(
  Object.values(LABELS).map(({ fields }) => `- **${fields.rootCauseSignature}**: `),
);

// The ID of the first finding of a report's Markdown that carries exactly `signature` and no
// closing note, or null. Lines inside a fenced code block are finding text and never count; a fence is
// read without the two spaces the renderer puts before a field's continuation lines.
export function openFindingWithSignature(markdown, signature) {
  let fence = null;
  let block = null;
  const open = () => (block?.matches && !block.closed ? block.id : null);
  for (const line of markdown.split(/\r\n|\n|\r/)) {
    const content = line.replace(/^ {2}/, '');
    if (fence) {
      const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(content)?.[1];
      if (closing && closing[0] === fence[0] && closing.length >= fence.length) fence = null;
      continue;
    }
    fence = fenceOpener(content);
    if (fence) continue;
    if (/^#{1,3}[ \t]/.test(line)) {
      if (open()) return open();
      const id = FINDING_HEADING.exec(line)?.[1];
      block = id ? { id, matches: false, closed: /✅|🔓/u.test(line) } : null;
    } else if (block) {
      if (CLOSING_NOTE.test(line)) block.closed = true;
      if (SIGNATURE_PREFIXES.some((prefix) => line.trimEnd() === `${prefix}${signature}`)) {
        block.matches = true;
      }
    }
  }
  return open();
}

// The recorded open finding with this signature, `{reportPath, reportName, ids}`, or null. A
// report that is no regular file or cannot be read is no match.
async function recordedFinding(context, signature) {
  const directory = path.join(context.cwd, REVIEW_REPORT_DIR);
  if (!(await assertDirectoryChain(context.cwd, directory, { allowMissing: true }))) return null;
  const entries = await readdir(directory, { withFileTypes: true });
  const names = entries
    .filter((entry) => entry.isFile() && REPORT_NAME.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  for (const name of names) {
    const reportPath = path.join(directory, name);
    const markdown = await readFile(reportPath, 'utf8').catch(() => '');
    const id = openFindingWithSignature(markdown, signature);
    if (id) return { reportPath, reportName: name, ids: [id] };
  }
  return null;
}

// Internal, see the header. The result is that of `write-report` plus `reused: false`, or
// `{reportPath, reportName, ids, reused: true}` when an open finding already records it.
export async function writeSecurityReport(input, deps) {
  const request = requireWriteRequest(input, (value) => requireOwnerInput('memory', value));
  if (request.report.findings.length !== 1) {
    fail('INVALID_INPUT', 'a security report takes exactly one finding');
  }
  const [{ rootCauseSignature }] = request.report.findings;
  const result = await persistReport(input, deps, REVIEW_REPORT_SECURITY_FAMILY, request, {
    recorded: (context) => recordedFinding(context, rootCauseSignature),
  });
  return result instanceof StateOutcome ? result : { reused: false, ...result };
}

// The one report writer. `recorded`, when given, may return an existing record in place of a new
// report; it runs after the directory migration, which can bring reports in, and before any ID is
// reserved.
async function persistReport(input, deps, family, { owner, report }, { recorded } = {}) {
  const context = makeContext(deps);
  await requireRootSyntax(input.cwd);
  await resolveRoot(context, input.cwd);
  const migration = await ensureMigrated(context, input, owner, deps);
  if (migration instanceof StateOutcome) return migration;
  const existing = await recorded?.(context);
  if (existing) return { ...existing, reused: true };

  const allocation = await prepareReportPath(context, deps, family);
  const reserved = await reserveMemory(reserveInput(input, owner, report.findings.length), deps);
  if (reserved instanceof StateOutcome) return withMigration(reserved, migration);

  const ids = [];
  for (let number = reserved.first; number <= reserved.last; number += 1) {
    ids.push(formatFindingId(number));
  }
  try {
    const { allocation: written, summary } = await createReport(
      context,
      deps,
      family,
      report,
      ids,
      allocation,
    );
    return {
      ...reserved,
      reportPath: written.reportPath,
      reportName: written.name,
      reportDate: written.date,
      ids,
      summary,
      migration,
    };
  } catch (error) {
    const failure = error instanceof StepFailure ? error : new StepFailure('create', error);
    return withMigration(writeFailed(reserved, failure), migration);
  }
}
