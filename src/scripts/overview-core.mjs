// Read-only overview: the deterministic half of `overview`. Three operations, each answering with
// one `{ ok, operation, data }` envelope (precedent: `setup-status-core.mjs`):
//
//   collect      { cwd, planRoot?, planDir, conceptDir, baseBranch, subject }
//                (`baseBranch`: a safe branch name, also `origin/<branch>` or `refs/heads/<branch>`)
//   next-step    { mode, subjectKind, items }
//   render-html  { cwd, planDir, conceptDir, language, surface, mode, subject, stage, progress,
//                  counts, activity, blockers, next, sources }
//
// `collect` resolves the subject and gathers local facts: the checkout, the registered worktrees
// joined with the Effective Flow worktree records, the plans and concepts, the coordination
// markers, and the branches and worktrees associated with the subject. Plan references resolve
// through the imported mechanics core (`plan-reference-resolve`), plan files through the plan-lint
// core, markers, ledgers and concept runs through the read-only operations of their owning cores.
// The one next step of an open concept run is `run-next`'s answer, never derived here. A missing
// optional source is an explicit empty fact; only malformed input fails the envelope.
//
// `selectNextStep` (operation `next-step`) owns the stage enum and the priority table; no prose copy
// of the table exists. `renderCardHtml` (operation `render-html`) renders the identifier-and-enum
// card model to self-contained HTML. Both accept only identifiers (plan or concept path, PR or
// issue number, thread ID), numbers, booleans and closed enums: any other field or value is
// INVALID_INPUT. Plan and concept titles are re-read here from files confined to `<plan.dir>` and
// `<concept.dir>`; forge and session titles never reach this module.
//
// Nothing here writes. Every Git call goes through `readOnlyRunner`, which adds
// `--no-optional-locks` and `-c core.fsmonitor=false` and sets `GIT_OPTIONAL_LOCKS=0`, so neither a
// `status` nor a reused reader can rewrite the index or run an fsmonitor hook. The core spawns
// nothing itself: the CLI injects the process runner.

import nodeFs from 'node:fs';
import path from 'node:path';
import {
  conceptFacts,
  conceptFile,
  conceptRootOrNull,
  confinedConcept,
  listConceptFiles,
  readConceptText,
  relativeInside,
} from './concept-facts-core.mjs';
import { isSafeBaseRef } from './config-resolve-core.mjs';
import { executeOperation as mechanicsOperation } from './effective-flow-mechanics-core.mjs';
import {
  MAX_PLAN_BYTES,
  classifyPlanText,
  listTopLevel,
  planSectionsByMeaning,
  readIssueHeader,
  readPlanFile,
  resolveFileEntry,
  resolveRoots,
} from './plan-lint-core.mjs';
import { executeOperation as stateOperation } from './effective-flow-state-core.mjs';
import {
  RECORDS_DIR,
  parseWorktreeList,
  recordProblem,
} from './effective-flow-state-worktree-core.mjs';
import { REVIEW_REPORT_DIR } from './effective-flow-state-review-core.mjs';
import { executeOperation as autopilotOperation, readPackageLedger } from './autopilot-core.mjs';
import { NEXT_ACTIONS, executeOperation as conceptRunOperation } from './concept-run-core.mjs';
import { RUNTIME_STATE_DIR } from './runtime-state-guard.mjs';
import { isObject, readBoundedFile } from './runtime-file-primitives.mjs';

export {
  CONCEPT_STATUS,
  MAX_CONCEPT_BYTES,
  conceptFacts,
  relativeInside,
} from './concept-facts-core.mjs';

export const OVERVIEW_OPERATIONS = Object.freeze(['collect', 'next-step', 'render-html']);
export const MAX_STDIN_BYTES = 256 * 1024;

// List caps; every capped list reports its full count beside it.
export const MAX_PLAN_ITEMS = 20;
export const MAX_CLAIMED_PRS = 50;
export const MAX_CONCEPT_ITEMS = 10;
export const MAX_WORKTREE_ITEMS = 20;
export const MAX_INSPECTED_WORKTREES = 5;
export const MAX_GOAL_CANDIDATES = 10;
// Project mode: the open pull requests the orchestrator lists (`overview.md`, block 2).
export const MAX_PROJECT_PRS = 10;
// The project seed (every listed plan, the checkout item and the open concept runs) leaves room for one
// item per listed pull request, so the orchestrator never has to drop a seed item.
export const MAX_CONCEPT_RUN_ITEMS = 5;
export const MAX_NEXT_STEP_ITEMS = MAX_PLAN_ITEMS + 1 + MAX_CONCEPT_RUN_ITEMS + MAX_PROJECT_PRS;
// A plan slug shorter than this never associates a branch by itself.
export const MIN_SLUG_CHARS = 8;
export const MAX_SESSIONS_PER_ITEM = 30;
export const MAX_ACTIVITY_ROWS = 6;
export const MAX_BLOCKERS = 6;
export const MAX_RECORD_BYTES = 64 * 1024;
export const MAX_REFERENCE_CHARS = 512;
// Row 1: an associated session counts as active when its last activity is at most this old.
export const ACTIVE_SESSION_MINUTES = 30;
export const PROGRESS_CELLS = 10;

const EXIT_CODES = Object.freeze({ INVALID_INPUT: 2, UNSAFE_PATH: 3 });

// The only error type that keeps its own `code` in an envelope (`INVALID_INPUT`, `UNSAFE_PATH`);
// any other thrown value becomes `INTERNAL_ERROR` in `errorEnvelope`. `details` is plain data.
export class OverviewError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'OverviewError';
    this.code = code;
    this.details = details;
  }
}

function fail(code, message, details = {}) {
  throw new OverviewError(code, message, details);
}

// ---------------------------------------------------------------------------------------------
// Closed enums

export const STAGES = Object.freeze([
  'idea',
  'concept',
  'planned-unreviewed',
  'planned-blocked',
  'planned-ready',
  'in-progress',
  'in-review',
  'implemented',
  'status-unclear',
]);
export const SUBJECT_KINDS = Object.freeze(['none', 'plan', 'concept', 'ref', 'goal']);
export const HOST_THREAD_STATUSES = Object.freeze([
  'idle',
  'preparing',
  'queued',
  'starting',
  'running',
  'waiting',
  'completed',
  'interrupted',
  'failed',
  'cancelled',
  'rolled_back',
]);
// `branch`, `pr` and `title` (an exact title token) are verified keys; `title-words` is inferred.
export const ASSOCIATION_VIA = Object.freeze(['branch', 'pr', 'title', 'title-words', 'none']);
export const VERIFIED_VIA = Object.freeze(['branch', 'pr', 'title']);
export const SESSION_PHASES = Object.freeze([
  'planning',
  'implementing',
  'reviewing',
  'delivering',
  'waiting',
  'idle',
  'unknown',
]);
export const SESSION_ACTIVITY = Object.freeze(['active', 'idle', 'stale']);
// `unread`: no status read was made (the default); `unknown`: a read was attempted and failed.
export const CHECK_STATES = Object.freeze([
  'passing',
  'failing',
  'pending',
  'none',
  'unknown',
  'unread',
]);
export const REVIEW_STATES = Object.freeze([
  'approved',
  'changes-requested',
  'review-required',
  'none',
  'unknown',
  'unread',
]);
export const MERGEABLE_STATES = Object.freeze(['mergeable', 'conflicting', 'unknown']);
export const STEP_TOOLS = Object.freeze([
  'iterate',
  'merge-gate',
  'deliver',
  'pr',
  'plan',
  'review',
  'apply',
  'concept',
  'overview',
  'backlog-audit',
  'capture',
  'autopilot',
]);
export const FACT_CODES = Object.freeze([
  'session-active',
  'plan-claimed',
  'checks-failing',
  'changes-requested',
  'pr-conflicting',
  'pr-draft',
  'pr-green',
  'pr-checks-pending',
  'pr-no-checks',
  'pr-status-unknown',
  'local-changes',
  'branch-without-pr',
  'plan-blocked',
  'plan-status-unclear',
  'plan-unreviewed',
  'plan-ready',
  'concept-unplanned-package',
  'concept-run-open',
  'concept-run-paused',
  'concept-run-unfinished',
  'goal-unassociated',
  'goal-candidates',
  'project-idle',
]);
// The steps of an open concept run the card may name. A security stop is not among them: it never
// reaches `next-step` or the HTML card, whose output can be shared.
export const CONCEPT_RUN_STEPS = Object.freeze(
  NEXT_ACTIONS.filter((action) => action !== 'finish-security-stop'),
);
export const BLOCKER_CODES = Object.freeze([
  'checks-failing',
  'changes-requested',
  'conflicting',
  'draft',
  'open-points',
  'revision-required',
  'status-unclear',
  'session-blocked',
]);
export const LANGUAGES = Object.freeze(['en', 'de']);
// The router's invocation syntax per client surface.
export const SURFACES = Object.freeze({
  slash: '/effective-flow',
  dollar: '$effective-flow',
  plain: 'effective-flow',
});
export const SOURCE_STATES = Object.freeze({
  forge: ['ok', 'hidden', 'unavailable', 'skipped'],
  sessions: ['ok', 'metadata-only', 'unavailable-host', 'identity-unknown', 'skipped'],
});

// ---------------------------------------------------------------------------------------------
// Identifier patterns

// A repository-relative Markdown path without `..` segments. Letters and digits of any script,
// combining marks, spaces, apostrophes and `._-+,()@~=#%[]&` are allowed in every segment, so configured
// directory names such as `docs/Pläne` or `docs/plans+concepts` and file names such as
// `über-änderung.md` or `docs/plan/cache warmup.md` stay valid, the names the plan resolver lists.
// A bare file name holds no space, so prose such as `Please delete this plan.md` never passes as a
// path. Control characters, double quotes, backslashes, `$`, `;`, `|`, `<`, `>` and backticks never do.
// `invocation` quotes what needs it, an apostrophe as `'\''`.
const SEGMENT_CHARS = String.raw`[\p{L}\p{M}\p{N}._ +,()@~=#%[\]&'-]`;
const NAME_CHARS = String.raw`[\p{L}\p{M}\p{N}._+,()@~=#%[\]&'-]`;
const MD_PATH = new RegExp(
  String.raw`^(?![/\\ ])(?!.*(?:^|\/)\.\.(?:\/|$))(?=.{1,240}$)(?:${NAME_CHARS}+\.md|(?:${SEGMENT_CHARS}+\/)+${SEGMENT_CHARS}+\.md)$`,
  'u',
);
// A repository-relative directory of the same characters, without `..` segments.
const REL_DIR = new RegExp(
  String.raw`^(?![/\\ ])(?!.*(?:^|\/)\.\.(?:\/|$))(?:${SEGMENT_CHARS}|\/){1,200}$`,
  'u',
);
export const THREAD_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MAX_NUMBER = 1_000_000_000;
const MAX_MINUTES = 10_000_000;

// ---------------------------------------------------------------------------------------------
// Closed schema validation for `next-step` and `render-html`

const S = Object.freeze({
  enumOf: (values) => ({ type: 'enum', values }),
  bool: { type: 'boolean' },
  int: (min, max) => ({ type: 'int', min, max }),
  match: (pattern, label) => ({ type: 'match', pattern, label }),
  object: (fields, defaults = {}) => ({ type: 'object', fields, defaults }),
  array: (item, max) => ({ type: 'array', item, max }),
  nullable: (schema) => ({ ...schema, nullable: true }),
});

// Validates `value` against `schema` and returns a normalized copy with defaults filled in.
// Unknown keys, strings outside an enum or identifier pattern, and every other free text fail.
export function checkSchema(schema, value, at = 'input') {
  if (value === null && schema.nullable) return null;
  const reject = (message) => fail('INVALID_INPUT', `${at} ${message}`, { field: at });
  switch (schema.type) {
    case 'enum':
      if (!schema.values.includes(value)) reject(`must be one of ${schema.values.join(', ')}`);
      return value;
    case 'boolean':
      if (typeof value !== 'boolean') reject('must be a boolean');
      return value;
    case 'int':
      if (!Number.isSafeInteger(value) || value < schema.min || value > schema.max) {
        reject(`must be an integer from ${schema.min} to ${schema.max}`);
      }
      return value;
    case 'match':
      if (typeof value !== 'string' || !schema.pattern.test(value)) {
        reject(`must be ${schema.label}`);
      }
      return value;
    case 'array': {
      if (!Array.isArray(value)) reject('must be an array');
      if (value.length > schema.max) reject(`must hold at most ${schema.max} entries`);
      return value.map((entry, index) => checkSchema(schema.item, entry, `${at}[${index}]`));
    }
    case 'object': {
      if (!isObject(value)) reject('must be an object');
      const unknown = Object.keys(value).filter((key) => !Object.hasOwn(schema.fields, key));
      if (unknown.length > 0) {
        fail('INVALID_INPUT', `${at} has unknown fields: ${unknown.join(', ')}`, {
          field: at,
          keys: unknown,
        });
      }
      const out = {};
      for (const [key, child] of Object.entries(schema.fields)) {
        if (!Object.hasOwn(value, key) || value[key] === undefined) {
          if (Object.hasOwn(schema.defaults, key)) {
            out[key] = structuredClone(schema.defaults[key]);
            continue;
          }
          fail('INVALID_INPUT', `${at}.${key} is required`, { field: `${at}.${key}` });
        }
        out[key] = checkSchema(child, value[key], `${at}.${key}`);
      }
      return out;
    }
    default:
      throw new Error(`unknown schema type ${schema.type}`);
  }
}

const NUMBER = S.int(1, MAX_NUMBER);
const PLAN_PATH = S.match(MD_PATH, 'a repository-relative Markdown path');
const THREAD_ID = S.match(THREAD_ID_PATTERN, 'a host thread ID');

const SESSION_SCHEMA = S.object(
  {
    threadId: THREAD_ID,
    status: S.enumOf(HOST_THREAD_STATUSES),
    minutesSinceActivity: S.nullable(S.int(0, MAX_MINUTES)),
    via: S.enumOf(ASSOCIATION_VIA),
    digest: S.nullable(
      S.object(
        {
          phase: S.enumOf(SESSION_PHASES),
          activity: S.enumOf(SESSION_ACTIVITY),
          blocked: S.bool,
          partial: S.bool,
        },
        { partial: false },
      ),
    ),
  },
  { minutesSinceActivity: null, digest: null },
);

const PR_SCHEMA = S.object(
  {
    number: NUMBER,
    state: S.enumOf(['open', 'merged', 'closed']),
    draft: S.bool,
    checks: S.enumOf(CHECK_STATES),
    review: S.enumOf(REVIEW_STATES),
    mergeable: S.enumOf(MERGEABLE_STATES),
  },
  { draft: false, checks: 'unread', review: 'unread', mergeable: 'unknown' },
);

const ITEM_SCHEMA = S.object(
  {
    association: S.enumOf(['subject', 'inferred', 'project']),
    plan: S.nullable(
      S.object(
        {
          path: PLAN_PATH,
          status: S.enumOf(['open', 'implemented', 'unclear']),
          location: S.enumOf(['top', 'archive']),
          reviewResult: S.enumOf(['approved', 'revision-required', 'none']),
          openPoints: S.nullable(S.int(0, MAX_NUMBER)),
        },
        { location: 'top', reviewResult: 'none', openPoints: null },
      ),
    ),
    concept: S.nullable(
      S.object(
        {
          path: PLAN_PATH,
          workPackages: S.int(0, 1000),
          unplannedPackage: S.nullable(S.int(0, 1000)),
        },
        { workPackages: 0, unplannedPackage: null },
      ),
    ),
    // The newest concept run of this item's concept. `unfinished`: a work package is not `done`;
    // `action`: the next step of an open run, null when it only waits for a new start. `local`: a native
    // Claude Code or Codex session leads it, so `observer` names no thread to watch, and only that
    // session knows the `action`.
    conceptRun: S.nullable(
      S.object(
        {
          status: S.enumOf(['open', 'closed']),
          unfinished: S.bool,
          action: S.nullable(S.enumOf(CONCEPT_RUN_STEPS)),
          observer: S.nullable(THREAD_ID),
          pr: S.nullable(NUMBER),
          local: S.bool,
        },
        { action: null, observer: null, pr: null, local: false },
      ),
    ),
    issue: S.nullable(S.object({ number: NUMBER, state: S.enumOf(['open', 'closed']) })),
    pr: S.nullable(PR_SCHEMA),
    // `productLevel`: the goal names a user-facing outcome rather than a code change, so row 9
    // puts `concept` before `plan`.
    goal: S.nullable(
      S.object(
        { verified: S.bool, candidates: S.int(0, 1000), productLevel: S.bool },
        { candidates: 0, productLevel: false },
      ),
    ),
    // `changes`: uncommitted or unpushed work in the checkout or an associated worktree;
    // `checkout`: the associated branch is the current checkout's branch; `checkoutChanges`: the
    // changes lie in that current checkout.
    local: S.object(
      { branch: S.bool, changes: S.bool, checkout: S.bool, checkoutChanges: S.bool },
      { branch: false, changes: false, checkout: false, checkoutChanges: false },
    ),
    sessions: S.array(SESSION_SCHEMA, MAX_SESSIONS_PER_ITEM),
    // A running autopilot run holds the implementation claim of this item's plan.
    claimed: S.bool,
  },
  {
    association: 'subject',
    plan: null,
    concept: null,
    conceptRun: null,
    issue: null,
    pr: null,
    goal: null,
    local: { branch: false, changes: false, checkout: false, checkoutChanges: false },
    sessions: [],
    claimed: false,
  },
);

export const NEXT_STEP_SCHEMA = S.object(
  {
    mode: S.enumOf(['project', 'subject']),
    subjectKind: S.enumOf(SUBJECT_KINDS),
    items: S.array(ITEM_SCHEMA, MAX_NEXT_STEP_ITEMS),
    // The plan pull requests running autopilot runs implement. Their plan often exists only on the
    // pull request's branch, so an item the orchestrator adds is matched by its number.
    claimedPrs: S.array(NUMBER, MAX_CLAIMED_PRS),
  },
  { items: [], claimedPrs: [] },
);

const STEP_SCHEMA = S.object(
  {
    row: S.int(1, 10),
    action: S.enumOf(['run-tool', 'watch-session']),
    tool: S.nullable(S.enumOf(STEP_TOOLS)),
    args: S.object(
      {
        pr: S.nullable(NUMBER),
        path: S.nullable(PLAN_PATH),
        threadId: S.nullable(THREAD_ID),
        workPackage: S.nullable(S.int(0, 1000)),
        goal: S.bool,
      },
      { pr: null, path: null, threadId: null, workPackage: null, goal: false },
    ),
    fact: S.object(
      {
        code: S.enumOf(FACT_CODES),
        via: S.nullable(S.enumOf(VERIFIED_VIA)),
        minutes: S.nullable(S.int(0, MAX_MINUTES)),
        count: S.nullable(S.int(0, MAX_NUMBER)),
      },
      { via: null, minutes: null, count: null },
    ),
    inferred: S.bool,
    itemIndex: S.int(0, MAX_NEXT_STEP_ITEMS),
  },
  { inferred: false, itemIndex: 0 },
);

const ACTIVITY_SCHEMA = S.object(
  {
    kind: S.enumOf(['pr', 'session', 'plan', 'concept-run']),
    number: S.nullable(NUMBER),
    threadId: S.nullable(THREAD_ID),
    path: S.nullable(PLAN_PATH),
    status: S.nullable(S.enumOf([...HOST_THREAD_STATUSES, 'open', 'merged', 'closed'])),
    checks: S.nullable(S.enumOf(CHECK_STATES)),
    review: S.nullable(S.enumOf(REVIEW_STATES)),
    draft: S.bool,
    minutesSinceActivity: S.nullable(S.int(0, MAX_MINUTES)),
    via: S.nullable(S.enumOf(ASSOCIATION_VIA)),
    phase: S.nullable(S.enumOf(SESSION_PHASES)),
    activity: S.nullable(S.enumOf(SESSION_ACTIVITY)),
    blocked: S.bool,
    partial: S.bool,
    // Only for a concept run, whose age is `minutesSinceActivity`.
    packages: S.nullable(
      S.object(
        {
          done: S.int(0, 1000),
          // The packages whose thread is under way now.
          running: S.int(0, 1000),
          blocked: S.int(0, 1000),
          paused: S.int(0, 1000),
          total: S.int(0, 1000),
        },
        { running: 0 },
      ),
    ),
    runStep: S.nullable(S.enumOf(CONCEPT_RUN_STEPS)),
  },
  {
    number: null,
    threadId: null,
    path: null,
    status: null,
    checks: null,
    review: null,
    draft: false,
    minutesSinceActivity: null,
    via: null,
    phase: null,
    activity: null,
    blocked: false,
    partial: false,
    packages: null,
    runStep: null,
  },
);

export const CARD_SCHEMA = S.object(
  {
    cwd: S.match(/^\/[^\0\n\r]{0,4095}$/, 'an absolute directory'),
    planDir: S.match(REL_DIR, 'a repository-relative directory'),
    conceptDir: S.match(REL_DIR, 'a repository-relative directory'),
    language: S.enumOf(LANGUAGES),
    surface: S.enumOf(Object.keys(SURFACES)),
    mode: S.enumOf(['project', 'subject']),
    subject: S.object(
      {
        kind: S.enumOf(SUBJECT_KINDS),
        path: S.nullable(PLAN_PATH),
        refKind: S.nullable(S.enumOf(['issue', 'pr'])),
        number: S.nullable(NUMBER),
        inferred: S.bool,
      },
      { path: null, refKind: null, number: null, inferred: false },
    ),
    stage: S.nullable(S.enumOf(STAGES)),
    progress: S.nullable(
      S.object({
        done: S.int(0, MAX_NUMBER),
        total: S.int(0, MAX_NUMBER),
        unit: S.enumOf(['criteria', 'packages']),
      }),
    ),
    counts: S.nullable(
      S.object(
        {
          openPlans: S.int(0, MAX_NUMBER),
          openPrs: S.int(0, MAX_NUMBER),
          worktrees: S.int(0, MAX_NUMBER),
          sessions: S.int(0, MAX_NUMBER),
        },
        { openPlans: 0, openPrs: 0, worktrees: 0, sessions: 0 },
      ),
    ),
    activity: S.array(ACTIVITY_SCHEMA, MAX_ACTIVITY_ROWS),
    blockers: S.array(
      S.object(
        {
          code: S.enumOf(BLOCKER_CODES),
          number: S.nullable(NUMBER),
          path: S.nullable(PLAN_PATH),
          threadId: S.nullable(THREAD_ID),
        },
        { number: null, path: null, threadId: null },
      ),
      MAX_BLOCKERS,
    ),
    next: S.object(
      { primary: S.nullable(STEP_SCHEMA), alternative: S.nullable(STEP_SCHEMA) },
      { primary: null, alternative: null },
    ),
    sources: S.object(
      {
        forge: S.enumOf(SOURCE_STATES.forge),
        sessions: S.enumOf(SOURCE_STATES.sessions),
      },
      { forge: 'skipped', sessions: 'skipped' },
    ),
  },
  { stage: null, progress: null, counts: null, activity: [], blockers: [] },
);

// Validates the `render-html` card model against `CARD_SCHEMA` and returns a normalized copy with
// defaults filled in (`sources`, and `stage`, `progress`, `counts`, `activity`, `blockers`). The
// schema is closed: an unknown key, a string outside an enum or identifier pattern, or any other
// free text throws `INVALID_INPUT` naming the offending field. Pure; reads nothing.
export function validateCardModel(model) {
  return checkSchema(CARD_SCHEMA, model, 'model');
}

// ---------------------------------------------------------------------------------------------
// Small pure helpers

// A 10-cell bar: `▰` per completed tenth, rounded down, `▱` for the rest.
export function progressCells(done, total, cells = PROGRESS_CELLS) {
  if (!Number.isSafeInteger(total) || total <= 0) return '▱'.repeat(cells);
  const clamped = Math.min(Math.max(done, 0), total);
  const filled = Math.floor((clamped / total) * cells);
  return '▰'.repeat(filled) + '▱'.repeat(cells - filled);
}

// Compact relative time for minutes: `now`, `12m`, `3h`, `5d`.
export function relativeMinutes(minutes) {
  if (minutes === null || minutes === undefined) return null;
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 60 * 48) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / (60 * 24))}d`;
}

// Escapes the five HTML-significant characters. Every dynamic value in the card, identifiers and
// file-derived titles included, passes through this before it is interpolated into markup.
export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ---------------------------------------------------------------------------------------------
// Read-only Git

// Wraps the injected runner so every Git call takes no optional lock and runs no fsmonitor hook.
// `--no-optional-locks` and `GIT_OPTIONAL_LOCKS=0` keep `git status` from refreshing and rewriting
// the index; `core.fsmonitor=false` keeps a configured fsmonitor hook from running; and
// `GIT_TERMINAL_PROMPT=0` makes a credential prompt fail instead of block. Non-Git calls pass
// through unchanged.
export function readOnlyRunner(runner) {
  if (typeof runner !== 'function') fail('INTERNAL_ERROR', 'no process runner was injected');
  return (call) => {
    if (call?.executable !== 'git') return runner(call);
    return runner({
      ...call,
      args: ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...(call.args ?? [])],
      env: { ...(call.env ?? {}), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
    });
  };
}

function asText(value) {
  return Buffer.isBuffer(value) ? value.toString('utf8') : String(value ?? '');
}

// One Git call in `cwd`; `{ ok, status, stdout }`, never throws for a Git failure.
async function git(runner, cwd, args, { buffer = false } = {}) {
  const result = await runner({
    executable: 'git',
    args: ['-C', cwd, ...args],
    ...(buffer ? { stdoutBuffer: true } : {}),
  });
  if (!result || result.error) return { ok: false, status: null, stdout: '' };
  return {
    ok: result.status === 0,
    status: result.status,
    stdout: buffer ? result.stdout : asText(result.stdout),
  };
}

function countPair(text) {
  const match = /^(\d+)\s+(\d+)\s*$/.exec(text);
  return match ? { ahead: Number(match[1]), behind: Number(match[2]) } : null;
}

// Staged, unstaged and untracked counts from `status --porcelain=v2 -z`.
export function parseStatusCounts(text) {
  const fields = text.split('\0');
  const counts = { staged: 0, unstaged: 0, untracked: 0 };
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index];
    if (field === '') continue;
    const kind = field[0];
    if (kind === '?') counts.untracked += 1;
    else if (kind === 'u') counts.unstaged += 1;
    else if (kind === '1' || kind === '2') {
      const xy = field.slice(2, 4);
      if (xy[0] !== '.') counts.staged += 1;
      if (xy[1] !== '.') counts.unstaged += 1;
      // A rename or copy entry carries its original path as the next field.
      if (kind === '2') index += 1;
    }
  }
  return counts;
}

async function workingState(runner, cwd, baseRef) {
  const status = await git(runner, cwd, [
    'status',
    '--porcelain=v2',
    '-z',
    '--untracked-files=normal',
    '--ignore-submodules=all',
  ]);
  const counts = status.ok ? parseStatusCounts(status.stdout) : null;
  let base = null;
  if (baseRef) {
    const range = await git(runner, cwd, [
      'rev-list',
      '--left-right',
      '--count',
      `HEAD...${baseRef}`,
    ]);
    base = range.ok ? countPair(range.stdout) : null;
  }
  let upstream = null;
  const upstreamRef = await git(runner, cwd, [
    'rev-parse',
    '--abbrev-ref',
    '--symbolic-full-name',
    '@{upstream}',
  ]);
  if (upstreamRef.ok) {
    const range = await git(runner, cwd, [
      'rev-list',
      '--left-right',
      '--count',
      'HEAD...@{upstream}',
    ]);
    const pair = range.ok ? countPair(range.stdout) : null;
    upstream = { tracked: true, ...(pair ?? { ahead: null, behind: null }) };
  } else {
    upstream = { tracked: false, ahead: null, behind: null };
  }
  const dirty = counts ? counts.staged + counts.unstaged + counts.untracked > 0 : false;
  const unpushed = upstream.tracked ? (upstream.ahead ?? 0) > 0 : (base?.ahead ?? 0) > 0;
  return { counts, base, upstream, dirty, unpushed };
}

// ---------------------------------------------------------------------------------------------
// Input validation for `collect`

function requireAbsoluteDirectory(value, field, fs) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) {
    fail('INVALID_INPUT', `${field} must be an absolute path`, { field });
  }
  let stat = null;
  try {
    stat = fs.statSync(value);
  } catch {
    stat = null;
  }
  if (!stat?.isDirectory())
    fail('INVALID_INPUT', `${field} is not an existing directory`, { field });
  return fs.realpathSync(value);
}

const NOT_TOP = 'cwd must be the top level of a Git work tree';

// `collect`: `cwd` (already resolved) must be exactly the top level Git reports for it.
async function requireWorkTreeTop(runner, cwd, fs) {
  const top = await git(runner, cwd, ['rev-parse', '--show-toplevel']);
  let real = null;
  try {
    real = top.ok ? fs.realpathSync(top.stdout.trim()) : null;
  } catch {
    real = null;
  }
  if (real !== cwd) fail('INVALID_INPUT', NOT_TOP, { field: 'cwd' });
}

// `render-html` runs no Git: `cwd` must be an existing directory holding a `.git` entry (a
// directory in the main checkout, a file in a linked worktree).
function requireWorkTreeEntry(cwd, fs) {
  try {
    const entry = fs.lstatSync(path.join(cwd, '.git'));
    if (fs.statSync(cwd).isDirectory() && (entry.isDirectory() || entry.isFile())) return;
  } catch {
    // Missing directory or entry.
  }
  fail('INVALID_INPUT', NOT_TOP, { field: 'cwd' });
}

function requireRelativeDir(value, field) {
  if (typeof value !== 'string' || !REL_DIR.test(value)) {
    fail('INVALID_INPUT', `${field} must be a repository-relative directory without ".."`, {
      field,
    });
  }
  return value.replace(/\/+$/, '');
}

const COLLECT_KEYS = ['cwd', 'planRoot', 'planDir', 'conceptDir', 'baseBranch', 'subject'];
const SUBJECT_FIELDS = Object.freeze({
  none: [],
  auto: ['reference'],
  plan: ['reference'],
  concept: ['reference'],
  ref: ['refKind', 'number'],
  goal: ['text'],
});

function requireSubject(value) {
  if (!isObject(value)) fail('INVALID_INPUT', 'subject must be an object', { field: 'subject' });
  // Own keys only: `constructor` or `__proto__` never pass as a subject kind.
  const fields =
    typeof value.kind === 'string' && Object.hasOwn(SUBJECT_FIELDS, value.kind)
      ? SUBJECT_FIELDS[value.kind]
      : null;
  if (!fields) {
    fail('INVALID_INPUT', `subject.kind must be one of ${Object.keys(SUBJECT_FIELDS).join(', ')}`, {
      field: 'subject.kind',
    });
  }
  const unknown = Object.keys(value).filter((key) => key !== 'kind' && !fields.includes(key));
  if (unknown.length > 0) {
    fail('INVALID_INPUT', `subject has unknown fields: ${unknown.join(', ')}`, { keys: unknown });
  }
  for (const key of ['reference', 'text']) {
    if (!fields.includes(key)) continue;
    const text = value[key];
    if (typeof text !== 'string' || text.trim() === '' || text.length > MAX_REFERENCE_CHARS) {
      fail(
        'INVALID_INPUT',
        `subject.${key} must be a non-blank string of at most ${MAX_REFERENCE_CHARS} characters`,
        {
          field: `subject.${key}`,
        },
      );
    }
  }
  if (value.kind === 'ref') {
    if (!['issue', 'pr'].includes(value.refKind)) {
      fail('INVALID_INPUT', 'subject.refKind must be issue or pr', { field: 'subject.refKind' });
    }
    if (!Number.isSafeInteger(value.number) || value.number < 1 || value.number > MAX_NUMBER) {
      fail('INVALID_INPUT', 'subject.number must be a positive integer', {
        field: 'subject.number',
      });
    }
  }
  return value;
}

// ---------------------------------------------------------------------------------------------
// Plans

function planSlug(name) {
  return name
    .replace(/\.md$/, '')
    .replace(/^\d{4}-\d{2}-\d{2}-/, '')
    .replace(/^\d{4}-/, '');
}

// Checked and total checkbox items of the acceptance-criteria section.
export function acceptanceProgress(text) {
  let checked = 0;
  let total = 0;
  for (const section of planSectionsByMeaning(text, 'Acceptance criteria')) {
    for (const line of section.body) {
      const match = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]/.exec(line);
      if (!match) continue;
      total += 1;
      if (match[1] !== ' ') checked += 1;
    }
  }
  return { checked, total };
}

function planFacts(file, text) {
  const classification = classifyPlanText(text);
  const issue = readIssueHeader(text);
  return {
    path: file.path,
    location: file.location,
    title: classification.title,
    status: classification.status,
    statusReason: classification.statusReason,
    language: classification.language,
    openPoints: classification.openPoints,
    reviewResult: classification.reviewResult ?? 'none',
    acceptance: acceptanceProgress(text),
    workflow: classification.workflow,
    issue: issue.issue,
    slug: planSlug(path.posix.basename(file.path)),
  };
}

function planRootsOrNull(planRoot, planDir, fs) {
  try {
    return resolveRoots({ cwd: planRoot, planDir }, fs);
  } catch {
    return null;
  }
}

function listPlanFiles(roots, fs, { archive = false } = {}) {
  if (!roots) return [];
  const top = listTopLevel(roots, fs);
  if (!archive || !roots.archiveReal) return top;
  const archived = listTopLevel(
    {
      planDirReal: roots.archiveReal,
      planDirPosix: path.posix.join(roots.planDirPosix, 'archive'),
    },
    fs,
  ).map((file) => ({ ...file, location: 'archive' }));
  return [...top, ...archived];
}

function readPlanText(file, fs) {
  try {
    if (file.identity.size > MAX_PLAN_BYTES) return null;
    return readPlanFile(file, fs);
  } catch {
    return null;
  }
}

async function resolvePlanReference(reference, planRoot, planDir, deps) {
  const envelope = await mechanicsOperation(
    'plan-reference-resolve',
    { cwd: planRoot, planDir, reference },
    { runner: deps.runner, fs: deps.fs },
  );
  if (!envelope.ok) return { outcome: 'not-found', error: envelope.error.code };
  return envelope.data;
}

// ---------------------------------------------------------------------------------------------
// Concepts (their files and parse live in `concept-facts-core.mjs`)

// Words that make a sentence a dependency or follow-up mention rather than a statement of what the
// plan itself covers: "Work package 4 keeps only ...", "after work package 2", "depends on ...".
const PACKAGE_DEPENDENCY_WORDS = new RegExp(
  String.raw`\b(?:keeps?|kept|later|earlier|after|before|follow(?:s|ed|-up|ups)?|depend(?:s|ing|ent|encies)?|prerequisites?|builds? on|blocked|blocks?|remaining|requires?|until|unless|without|not|never|defers?|deferred|separate|gates?|nach|vor|später|abhängig|voraussetzung|ohne|nicht)\b`,
  'i',
);
// Words that exclude or postpone a package: an ownership declaration is rejected by them in its
// description too, unlike by the softer dependency words above.
const PACKAGE_EXCLUSION_WORDS =
  /\bout of scope\b|\b(?:excluded?|excludes|excluding|exclusions?|omit(?:s|ted)?|defers?|deferred|postponed)\b|\bnot (?:part|in scope|covered|included)\b|\b(?:außerhalb|ausgeschlossen|ausgenommen)\b/i;
const isDependent = (text) =>
  PACKAGE_DEPENDENCY_WORDS.test(text) || PACKAGE_EXCLUSION_WORDS.test(text);
// Verbs that state the plan's own coverage of a work package.
const PACKAGE_COVERAGE_WORDS =
  /\b(?:implements?|delivers?|covers?|realizes?|realises?|addresses|executes|scope[sd]?|setzt|liefert|deckt|behandelt|realisiert|umsetzt)\b/i;
// A mention names one package or an enumerated list: `3`, `3 and 4`, `3, 4 and 6`, `3-5`, `3 to 5`.
const PACKAGE_NUMBER_LIST =
  '\\d+(?:(?:\\s*,\\s*(?:(?:and|und)\\s+)?|\\s+(?:and|und|&)\\s+|\\s*[-–]\\s*|\\s+(?:to|bis)\\s+)\\d+)*';
const PACKAGE_MENTION = new RegExp(
  `(?:(?:work packages?|Arbeitspakete?)\\s+|\\bWPs?\\s*)(${PACKAGE_NUMBER_LIST})(?!\\d)`,
  'gi',
);
// The plan states what it is: "This is work package 0 of ...", "This plan is work package 2 of ...".
const PACKAGE_SELF_STATEMENT =
  /\b(?:(?:this|the|our)\s+(?:(?:plan|change|pr|pull request)\s+)?is|(?:dies|dieser plan|dieser plan\s+hier)\s+ist)(?:\s+the\s+implementation\s+of)?\s*$/i;
// "All three work packages", "every work package": the plan covers each package of the concept. A
// count must equal the concept's own package count.
const PACKAGE_ALL = new RegExp(
  '\\b(?:all|every|each|alle)\\s+(?:(\\d+|two|three|four|five|six|seven|eight|nine|ten|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn)\\s+)?(?:work packages?|Arbeitspakete?)\\b',
  'gi',
);
const PACKAGE_COUNT_WORDS = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  zwei: 2,
  drei: 3,
  vier: 4,
  fünf: 5,
  sechs: 6,
  sieben: 7,
  acht: 8,
  neun: 9,
  zehn: 10,
};
// Marks the concept's own path in a sentence, so the words after it can be told apart from the
// words that state a dependency.
const CONCEPT_MARK = '\u0001';
// An ownership declaration: "Work package 1 (title) of <concept>: what the plan records ...". The
// description after the colon or dash, or after a verb that states what the plan does ("Work package
// 5 of <concept> makes ..."), is the plan's own wording and states no dependency.
const PACKAGE_DECLARATION = new RegExp(
  `^\\s*(?:of|von|aus)\\s+[\\[\`(]*${CONCEPT_MARK}[\\]\`)]*(?:\\([^()]*\\))?\\s*(?::|[–—]|\\s-\\s|$|(?:makes?|adds?|introduces?|creates?|builds?|provides?|records?|defines?|writes?|extends?|ships?|wires?|gives?|turns?|macht|führt|ergänzt|erstellt|definiert)\\b)`,
  'i',
);
// A source label that opens the line: "- **Source concept:** `docs/concept/x.md`, work package 5".
const PACKAGE_SOURCE_LABEL =
  /^[\s\->*_|#]*(?:primary source|source concept|source|quellkonzept|quelle)\b[\s*_:`,()–—-]*$/i;
// Clause breaks that end one statement before a different one starts in the same sentence.
const PACKAGE_CLAUSE_BREAK =
  /;|,\s+(?:but|while|whereas|though|which)\b|,\s+and(?!\s*\d)\b|\s(?:but|while|whereas)\s/i;

// The package numbers one mention names: a list is every number it holds, a range every number
// between its ends (at most 50 of them).
function mentionedPackages(list) {
  const numbers = [];
  const tokens = list.match(/\d+|\s(?:to|bis)\s|[-–]/gi) ?? [];
  let previous = null;
  let range = false;
  for (const token of tokens) {
    if (/^\d+$/.test(token)) {
      const value = Number(token);
      const from = range && previous !== null && value >= previous ? previous : value;
      for (let n = from; n <= value && n - from < 50; n += 1) numbers.push(n);
      previous = value;
      range = false;
    } else range = true;
  }
  return numbers;
}

// The removal of groups and quoted titles that hold no package mention, so wording inside a title
// such as `(..., stage 1 follow-up)` is not read as a statement about the plan.
function withoutAsides(text) {
  const keep = (match) =>
    /(?:(?:work packages?|Arbeitspakete?)\s+|\bWPs?\s*)\d/i.test(match) ? match : ' ';
  let result = text.replace(/"[^"]*"|“[^”]*”/g, keep);
  for (let pass = 0; pass < 3; pass += 1) result = result.replace(/\([^()]*\)/g, keep);
  return result;
}

// The work-package numbers of `conceptName` that some plan (top level or archive) names. Only an
// explicit relationship counts: a sentence that names the concept file and a work package, and
// states the plan's coverage of it (a coverage verb or "this is" ahead of the mention, the mention
// opening the sentence, or a source label opening the line). Dependency and follow-up wording
// rejects only its own clause: it never discards a coverage statement beside it. Matching ignores
// case.
function plannedPackages(conceptName, planFiles, fs, packageNumbers = []) {
  const planned = new Set();
  const conceptPath = new RegExp(`(?:[^\\s"'()<>\\[\\]]*/)?${escapeRegExp(conceptName)}`, 'g');
  for (const file of planFiles) {
    const text = readPlanText(file, fs);
    if (text === null || !text.includes(conceptName)) continue;
    for (const paragraph of text.split(/\r?\n\s*\r?\n/)) {
      if (!paragraph.includes(conceptName)) continue;
      let previous = '';
      for (const sentence of paragraph.split(/(?<=[.!?:;])\s+(?=[A-ZÄÖÜ"(`])/)) {
        const label = previous;
        previous = sentence;
        if (!sentence.includes(conceptName)) continue;
        // A sentence under an exclusion label ("Out of scope: ...") states no coverage.
        if (/:\s*$/.test(label) && isDependent(label)) continue;
        // The concept's own file name, with its directory, carries no dependency wording.
        const wording = withoutAsides(sentence.replace(conceptPath, CONCEPT_MARK));
        for (const clause of wording.split(PACKAGE_CLAUSE_BREAK)) {
          const dependent = isDependent(clause);
          for (const match of clause.matchAll(PACKAGE_MENTION)) {
            const before = clause.slice(0, match.index).replaceAll(CONCEPT_MARK, ' ').trim();
            const after = clause.slice(match.index + match[0].length);
            const declared = PACKAGE_DECLARATION.test(after);
            const covers =
              before === '' ||
              PACKAGE_COVERAGE_WORDS.test(before) ||
              PACKAGE_SELF_STATEMENT.test(before) ||
              PACKAGE_SOURCE_LABEL.test(before);
            // A declaration is judged by what precedes it; any other mention by its whole clause.
            if (
              covers &&
              !(declared ? isDependent(before) || PACKAGE_EXCLUSION_WORDS.test(after) : dependent)
            ) {
              for (const number of mentionedPackages(match[1])) planned.add(number);
            }
          }
          if (dependent) continue;
          for (const match of clause.matchAll(PACKAGE_ALL)) {
            const before = clause.slice(0, match.index).replaceAll(CONCEPT_MARK, ' ').trim();
            const count = match[1]
              ? (PACKAGE_COUNT_WORDS[match[1].toLowerCase()] ?? Number(match[1]))
              : null;
            if (
              PACKAGE_COVERAGE_WORDS.test(before) &&
              (count === null || count === packageNumbers.length)
            ) {
              for (const number of packageNumbers) planned.add(number);
            }
          }
        }
      }
    }
  }
  return planned;
}

function resolveConceptReference(reference, root, fs) {
  if (!root) return { outcome: 'not-found' };
  const trimmed = reference.trim();
  // A bare four-digit value is never a concept reference: it stays a legacy plan reference.
  if (/^\d{4}$/.test(trimmed)) return { outcome: 'not-found' };
  const files = listConceptFiles(root, fs);
  if (/[/\\]/.test(trimmed)) {
    const normalized = path.posix.normalize(trimmed.replace(/\\/g, '/'));
    const withExt = normalized.endsWith('.md') ? normalized : `${normalized}.md`;
    if (path.posix.dirname(withExt) !== path.posix.normalize(root.posix)) {
      return { outcome: 'outside-concept-dir' };
    }
    const file = conceptFile(root, path.posix.basename(withExt), fs);
    if (!file) return { outcome: 'not-found' };
    return { outcome: 'resolved', file };
  }
  const name = trimmed.endsWith('.md') ? trimmed : `${trimmed}.md`;
  const byName = files.filter((file) => file.name === name);
  if (byName.length === 1) return { outcome: 'resolved', file: byName[0] };
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(trimmed)) return { outcome: 'not-found' };
  const bySlug = files.filter((file) => planSlug(file.name) === trimmed);
  if (bySlug.length === 1) return { outcome: 'resolved', file: bySlug[0] };
  if (bySlug.length > 1) return { outcome: 'ambiguous', candidates: bySlug.map((f) => f.path) };
  return { outcome: 'not-found' };
}

// ---------------------------------------------------------------------------------------------
// Goal matching

const STOP_WORDS = new Set(
  (
    'the and for with from into that this then than are was were will have has had not but ' +
    'you your our all any can should would could about over under after before when what ' +
    'der die das und oder mit von für ein eine einen einem einer nicht auch als bei aus ' +
    'auf ist sind wird werden zum zur den dem des wie was wenn dass'
  ).split(' '),
);

// The significant words of a title or goal: lower-case letters and digits, at least three long,
// without stop words.
export function significantWords(text) {
  const words = String(text)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 3 && !STOP_WORDS.has(word));
  return [...new Set(words)];
}

// A title-word match is inferred only: it never verifies an association.
export function titleWordScore(goalWords, title) {
  if (!title || goalWords.length === 0) return 0;
  const titleWords = new Set(significantWords(title));
  const shared = goalWords.filter((word) => titleWords.has(word)).length;
  const threshold = goalWords.length === 1 ? 1 : 2;
  return shared >= threshold ? shared : 0;
}

// ---------------------------------------------------------------------------------------------
// Associations

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Whether a branch name carries the plan slug or the issue number. A slug of at least
// `MIN_SLUG_CHARS` counts only between segment boundaries (start, end, `/`, `-` or `_`), so
// `cache-warmup` never matches `precache-warmups`; a last path segment of at least 16 characters
// that is a word-aligned prefix of the slug counts as a truncated slug. A number counts only as
// `issue-<N>`/`issues-<N>` or at the start of a path segment (`fix/123-…`), never inside a date.
export function branchAssociated(branch, { slug = null, issue = null } = {}) {
  if (typeof branch !== 'string' || branch === '') return false;
  const lower = branch.toLowerCase();
  if (typeof slug === 'string' && slug.length >= MIN_SLUG_CHARS) {
    const bounded = new RegExp(`(?:^|[/_-])${escapeRegExp(slug)}(?=$|[/_-])`);
    if (bounded.test(lower)) return true;
    const last = lower.split('/').at(-1);
    const aligned = slug.length === last.length || slug[last.length] === '-' || last.endsWith('-');
    if (last.length >= 16 && slug.startsWith(last) && aligned) return true;
  }
  if (Number.isSafeInteger(issue)) {
    const pattern = new RegExp(`(?:issues?[-/_]${issue}(?![0-9]))|(?:(?:^|/)${issue}(?:-|$))`);
    if (pattern.test(lower)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Runtime state readers (read-only)

async function readRecords(runtimeRoot, fs) {
  const directory = path.join(runtimeRoot, RUNTIME_STATE_DIR, RECORDS_DIR);
  let names;
  try {
    names = fs
      .readdirSync(directory)
      .filter((name) => name.endsWith('.json') && !name.startsWith('.'));
  } catch {
    return { state: 'missing', records: [], invalid: 0 };
  }
  const records = [];
  let invalid = 0;
  for (const name of names.sort()) {
    const read = await readBoundedFile(fs.promises, path.join(directory, name), MAX_RECORD_BYTES);
    if (read.state !== 'ok') {
      invalid += 1;
      continue;
    }
    let value;
    try {
      value = JSON.parse(read.content.toString('utf8'));
    } catch {
      invalid += 1;
      continue;
    }
    if (recordProblem(value, name.slice(0, -5)) !== null) {
      invalid += 1;
      continue;
    }
    records.push({
      worktreePath: value.worktreePath,
      branch: value.branch,
      workflow: value.workflow,
      purpose: value.purpose,
      status: value.status,
    });
  }
  return { state: 'ok', records, invalid };
}

// The state helper answers an expected state as `outcome` and a failure as `error`; the autopilot
// helper only as `error`.
const failureCode = (envelope) => envelope.outcome?.code ?? envelope.error?.code ?? 'UNKNOWN';

async function listedState(runtimeRoot, deps) {
  const stateDeps = { runner: deps.runner, env: deps.env, ...(deps.stateDeps ?? {}) };
  const presence = await stateOperation('presence list', { cwd: runtimeRoot }, stateDeps);
  const claims = await stateOperation('planning-claim list', { cwd: runtimeRoot }, stateDeps);
  const implementations = await stateOperation(
    'planning-claim list',
    { cwd: runtimeRoot, family: 'implementation' },
    stateDeps,
  );
  const ledgers = await autopilotOperation('ledger-list', { cwd: runtimeRoot }, stateDeps);
  return {
    presence: presence.ok
      ? {
          state: 'ok',
          truncated: presence.result.truncated,
          markers: presence.result.markers.map((marker) =>
            marker.state === 'valid'
              ? {
                  state: marker.possiblyStale ? 'stale' : 'active',
                  pr: marker.prNumber,
                  ageMinutes: Math.floor(marker.ageSeconds / 60),
                }
              : { state: 'invalid', pr: null, ageMinutes: null },
          ),
        }
      : { state: 'error', code: failureCode(presence), markers: [] },
    planningClaims: claims.ok
      ? {
          state: 'ok',
          truncated: claims.result.truncated,
          claims: claims.result.claims.map((claim) =>
            claim.state === 'valid'
              ? {
                  state: claim.stale ? 'stale' : 'active',
                  workflow: claim.workflow,
                  issue: /^[1-9]\d{0,9}$/.test(String(claim.issue)) ? Number(claim.issue) : null,
                  liveness: claim.liveness,
                }
              : { state: 'invalid', workflow: null, issue: null, liveness: null },
          ),
        }
      : { state: 'error', code: failureCode(claims), claims: [] },
    // The plans autopilot runs implement. `stale` is the owning core's `confirmStale`: the holder is
    // proven gone, so the claim no longer speaks for a running implementation.
    implementationClaims: implementations.ok
      ? {
          state: 'ok',
          truncated: implementations.result.truncated,
          claims: implementations.result.claims.map((claim) =>
            claim.state === 'valid'
              ? {
                  state: claim.confirmStale ? 'stale' : 'active',
                  plan: claim.planPath,
                  pr: claim.pullRequest,
                  runId: claim.runId,
                  liveness: claim.liveness,
                }
              : { state: 'invalid', plan: null, pr: null, runId: null, liveness: null },
          ),
        }
      : { state: 'error', code: failureCode(implementations), claims: [] },
    autopilot: ledgers.ok
      ? {
          state: 'ok',
          runs: ledgers.data.runs.map((run) => ({
            runId: run.runId,
            state: run.state,
            status: run.status ?? null,
            pr: run.pullRequest ?? null,
          })),
        }
      : { state: 'error', code: failureCode(ledgers), runs: [] },
  };
}

// The concept runs of this repository with their packages and, for an open run, its next step. A
// security stop is only a flag: neither its package nor its local report reference is returned. A run led
// by a native session also has its `host` and, while it is open, the `liveness` of that session.
async function listedConceptRuns(runtimeRoot, conceptFiles, deps, now) {
  const { runner, env } = deps;
  const runDeps = { runner, env, readPackageLedger, now: () => now, ...(deps.stateDeps ?? {}) };
  const roots = { runtimeRoot, cwd: runtimeRoot };
  const listed = await conceptRunOperation('run-list', roots, runDeps);
  if (!listed.ok) return { state: 'error', code: failureCode(listed), runs: [] };
  const runs = [];
  for (const run of listed.data.runs) {
    const { conceptRunId, state, concept = null } = run;
    const facts = {
      runId: conceptRunId,
      state,
      // An opening that broke off holds its concept like an open run.
      status: run.status ?? (state === 'unfinished' ? 'open' : null),
      concept,
      path: conceptFiles.find(({ name }) => name === `${concept}.md`)?.path ?? null,
      observer: run.observer ?? null,
      ageMinutes:
        run.startedAt === undefined
          ? null
          : Math.max(0, Math.floor((now - Date.parse(run.startedAt)) / 60_000)),
      pr: run.pullRequest ?? null,
      continuedBy: run.continuedBy ?? null,
      securityStop: run.securityStop ?? false,
      packages: run.packages ?? [],
      // From the open dispatches, so it holds beside every `next`; several packages can run at once.
      running:
        run.status === 'open'
          ? (run.openDispatches ?? []).map(({ package: number, stage }) => ({
              package: number,
              stage,
            }))
          : [],
      skipped: [],
      queued: [],
      next: null,
    };
    // Of a local run only its own session learns the step, so `next` stays null for every other one. Its
    // claim forgets a process that is not the caller's, a write this read-only call must not cause: it
    // asks only when the recorded process is the one it runs in.
    const local = run.host !== undefined;
    if (local) Object.assign(facts, { host: run.host, liveness: run.liveness ?? null });
    if (state === 'valid' && run.status === 'open' && (!local || run.ownProcess === true)) {
      const step = await conceptRunOperation('run-next', { ...roots, conceptRunId }, runDeps);
      if (step.ok) {
        const { action, package: number = null, reason = null, skipped, queued } = step.data;
        const stopped = action === 'finish-security-stop';
        facts.next = { action, package: stopped ? null : number, reason: stopped ? null : reason };
        facts.skipped = skipped;
        facts.queued = queued;
      }
    }
    runs.push(facts);
  }
  return { state: 'ok', runs };
}

// The newest `review-report-*.md` name below the verified review directory, or null.
function newestReviewReport(runtimeRoot, fs) {
  const directory = path.join(runtimeRoot, REVIEW_REPORT_DIR);
  try {
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory()) return { state: 'invalid', name: null };
    const names = fs
      .readdirSync(directory)
      .filter((name) => /^review-report-\d{4}-\d{2}-\d{2}-[A-Za-z0-9._-]+\.md$/.test(name))
      .sort();
    return { state: 'ok', name: names.at(-1) ?? null };
  } catch {
    return { state: 'missing', name: null };
  }
}

// ---------------------------------------------------------------------------------------------
// collect

async function fetchAgeMinutes(runner, cwd, fs, now) {
  const times = [];
  for (const flag of ['--git-common-dir', '--git-dir']) {
    const dir = await git(runner, cwd, ['rev-parse', '--path-format=absolute', flag]);
    if (!dir.ok) continue;
    try {
      times.push(fs.statSync(path.join(dir.stdout.trim(), 'FETCH_HEAD')).mtimeMs);
    } catch {
      // No fetch recorded in this directory.
    }
  }
  if (times.length === 0) return null;
  return Math.max(0, Math.floor((now - Math.max(...times)) / 60_000));
}

async function checkoutFacts(runner, cwd, baseRef, fs, now) {
  const inside = await git(runner, cwd, ['rev-parse', '--is-inside-work-tree']);
  // Defensive only: `collect` already required `cwd` to be the work-tree top level, so this fires
  // just when the repository vanishes between that check and this call.
  if (!inside.ok || inside.stdout.trim() !== 'true') {
    return { available: false, reason: 'not-a-repository' };
  }
  const top = await git(runner, cwd, ['rev-parse', '--show-toplevel']);
  const symbolic = await git(runner, cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  const branch = symbolic.ok ? symbolic.stdout.trim() : null;
  const baseExists = baseRef
    ? (await git(runner, cwd, ['rev-parse', '--verify', '--quiet', `${baseRef}^{commit}`])).ok
    : false;
  const state = await workingState(runner, cwd, baseExists ? baseRef : null);
  const stash = await git(runner, cwd, ['stash', 'list']);
  return {
    available: true,
    root: top.ok ? top.stdout.trim() : cwd,
    branch,
    detached: branch === null,
    staged: state.counts?.staged ?? null,
    unstaged: state.counts?.unstaged ?? null,
    untracked: state.counts?.untracked ?? null,
    stash: stash.ok ? stash.stdout.split('\n').filter((line) => line !== '').length : null,
    base: {
      ref: baseRef,
      available: baseExists,
      ahead: state.base?.ahead ?? null,
      behind: state.base?.behind ?? null,
      fetchAgeMinutes: await fetchAgeMinutes(runner, cwd, fs, now),
    },
    upstream: state.upstream,
    dirty: state.dirty,
    unpushed: state.unpushed,
  };
}

function displayPath(runtimeRoot, target) {
  const inside = runtimeRoot ? relativeInside(runtimeRoot, target) : null;
  return inside === null
    ? { path: path.basename(target), external: true }
    : { path: inside, external: false };
}

function stripHeads(branch) {
  return typeof branch === 'string' ? branch.replace(/^refs\/heads\//, '') : null;
}

// Accepts `<branch>`, `origin/<branch>` and `refs/heads/<branch>`; null for a non-string.
function normalizeBaseBranch(value) {
  return typeof value === 'string'
    ? value.replace(/^refs\/heads\//, '').replace(/^origin\//, '')
    : null;
}

// Operation `collect`: resolves the subject and gathers every local fact the overview needs.
//
// Input: `{ cwd, planRoot?, planDir, conceptDir, baseBranch, subject }`; `cwd` is the top level of a
// Git work tree, `planRoot` an existing absolute directory, `planDir` and `conceptDir` repository-relative, `baseBranch` a safe
// branch name (also `origin/<branch>` or `refs/heads/<branch>`), `subject` one of the shapes in
// `SUBJECT_FIELDS`. Any other key, or a malformed value, throws `INVALID_INPUT`. `deps`: `runner`
// (required, the injected process runner), `fs`, `now`.
//
// Returns the `data` of the envelope: `mode` (`project` | `subject`), `subject`, `checkout`,
// `worktrees`, `plans`, `concepts`, `markers`, `associations` and `nextStepSeed` (the `next-step`
// input with every local fact filled in). A missing optional source is an explicit empty fact,
// never an error; every capped list reports its full count beside it.
//
// Read-only: files are only read, and Git runs solely through `readOnlyRunner`.
export async function collectOverview(input, deps = {}) {
  const fs = deps.fs ?? nodeFs;
  const now = (deps.now ?? Date.now)();
  // Every Git call below goes through the wrapped runner; never use `deps.runner` directly.
  const runner = readOnlyRunner(deps.runner);
  const inner = { ...deps, runner, fs };
  // Closed input: reject non-objects and unknown keys before any path or Git access.
  if (!isObject(input)) fail('INVALID_INPUT', 'the input must be a JSON object');
  const unknown = Object.keys(input).filter((key) => !COLLECT_KEYS.includes(key));
  if (unknown.length > 0)
    fail('INVALID_INPUT', `unknown input keys: ${unknown.join(', ')}`, { keys: unknown });
  const cwd = requireAbsoluteDirectory(input.cwd, 'cwd', fs);
  const planRoot =
    input.planRoot === undefined ? cwd : requireAbsoluteDirectory(input.planRoot, 'planRoot', fs);
  const planDir = requireRelativeDir(input.planDir, 'planDir');
  const conceptDir = requireRelativeDir(input.conceptDir, 'conceptDir');
  const baseBranch = normalizeBaseBranch(input.baseBranch);
  if (!isSafeBaseRef(baseBranch)) {
    fail('INVALID_INPUT', 'baseBranch must be a safe branch name', { field: 'baseBranch' });
  }
  const baseRef = `refs/remotes/origin/${baseBranch}`;
  const subjectInput = requireSubject(input.subject);
  await requireWorkTreeTop(runner, cwd, fs);

  // Checkout and repository.
  const checkout = await checkoutFacts(runner, cwd, baseRef, fs, now);
  let runtimeRoot = null;
  let worktreeEntries = [];
  let branches = [];
  if (checkout.available) {
    const list = await git(runner, cwd, ['worktree', 'list', '--porcelain', '-z'], {
      buffer: true,
    });
    if (list.ok) {
      worktreeEntries = parseWorktreeList(list.stdout).filter((entry) => !entry.bare);
      const main = worktreeEntries[0];
      if (main) {
        try {
          runtimeRoot = fs.realpathSync(main.path);
        } catch {
          runtimeRoot = null;
        }
      }
    }
    const refs = await git(runner, cwd, [
      'for-each-ref',
      '--format=%(refname:short)',
      'refs/heads',
    ]);
    if (refs.ok) branches = refs.stdout.split('\n').filter((line) => line !== '');
  }

  // Plans and concepts.
  const planRoots = planRootsOrNull(planRoot, planDir, fs);
  const topPlans = listPlanFiles(planRoots, fs);
  const plansSummary = {
    // A missing plan directory is unavailable, like a missing concept directory.
    available: Boolean(planRoots?.planDirReal),
    total: topPlans.length,
    open: 0,
    implemented: 0,
    unclear: 0,
    items: [],
    truncated: 0,
  };
  const openPlans = [];
  for (const file of topPlans) {
    const text = readPlanText(file, fs);
    if (text === null) {
      plansSummary.unclear += 1;
      continue;
    }
    const facts = planFacts(file, text);
    if (facts.status === 'open') {
      plansSummary.open += 1;
      openPlans.push(facts);
    } else if (facts.status === 'implemented') plansSummary.implemented += 1;
    else plansSummary.unclear += 1;
  }
  plansSummary.items = openPlans.slice(0, MAX_PLAN_ITEMS).map((plan) => ({
    path: plan.path,
    title: plan.title,
    workflow: plan.workflow,
    reviewResult: plan.reviewResult,
    openPoints: plan.openPoints,
  }));
  plansSummary.truncated = Math.max(0, openPlans.length - MAX_PLAN_ITEMS);

  const conceptRoot = conceptRootOrNull(planRoot, conceptDir, fs);
  const conceptFiles = listConceptFiles(conceptRoot, fs);
  const concepts = [];
  for (const file of conceptFiles) {
    const text = readConceptText(file, fs);
    if (text === null) continue;
    const facts = conceptFacts(text);
    concepts.push({
      path: file.path,
      name: file.name,
      title: facts.title,
      status: facts.status,
      workPackages: facts.packages.length,
    });
  }
  const conceptsSummary = {
    available: conceptRoot !== null,
    total: concepts.length,
    items: concepts.slice(0, MAX_CONCEPT_ITEMS).map(({ name, ...rest }) => rest),
    truncated: Math.max(0, concepts.length - MAX_CONCEPT_ITEMS),
  };

  // Subject resolution.
  const subject = {
    kind: subjectInput.kind === 'auto' ? 'goal' : subjectInput.kind,
    resolution: 'none',
  };
  let association = { slug: null, issue: null };
  const reference = subjectInput.reference;
  let goalText = subjectInput.kind === 'goal' ? subjectInput.text : null;
  if (['auto', 'plan'].includes(subjectInput.kind)) {
    const resolved = await resolvePlanReference(reference, planRoot, planDir, inner);
    if (resolved.outcome === 'resolved' && planRoots) {
      let file = null;
      try {
        file = resolveFileEntry(resolved.path, planRoots, fs);
      } catch {
        file = null;
      }
      const text = file ? readPlanText(file, fs) : null;
      if (text !== null) {
        subject.kind = 'plan';
        subject.resolution = 'resolved';
        subject.plan = planFacts(file, text);
        association = { slug: subject.plan.slug, issue: subject.plan.issue };
      }
    } else if (resolved.outcome === 'ambiguous') {
      subject.kind = 'plan';
      subject.resolution = 'ambiguous';
      subject.candidates = resolved.candidates.map((candidate) => candidate.path);
    } else if (subjectInput.kind === 'plan') {
      subject.resolution = 'not-found';
    }
  }
  if (subject.resolution === 'none' && ['auto', 'concept'].includes(subjectInput.kind)) {
    const resolved = resolveConceptReference(reference, conceptRoot, fs);
    if (resolved.outcome === 'resolved') {
      const text = readConceptText(resolved.file, fs);
      if (text !== null) {
        const facts = conceptFacts(text);
        const planned = plannedPackages(
          resolved.file.name,
          listPlanFiles(planRoots, fs, { archive: true }),
          fs,
          facts.packages.map((pkg) => pkg.number),
        );
        const unplanned = facts.packages.find((pkg) => !planned.has(pkg.number));
        subject.kind = 'concept';
        subject.resolution = 'resolved';
        subject.concept = {
          path: resolved.file.path,
          title: facts.title,
          status: facts.status,
          workPackages: facts.packages.length,
          plannedPackages: facts.packages.filter((pkg) => planned.has(pkg.number)).length,
          unplannedPackage: unplanned ? unplanned.number : null,
        };
        association = { slug: planSlug(resolved.file.name), issue: null };
      }
    } else if (resolved.outcome === 'ambiguous') {
      subject.kind = 'concept';
      subject.resolution = 'ambiguous';
      subject.candidates = resolved.candidates;
    } else if (subjectInput.kind === 'concept') {
      subject.resolution = 'not-found';
    }
  }
  // A direct goal behaves like an `auto` argument that matched no plan or concept.
  if (subjectInput.kind === 'auto' && subject.resolution === 'none') {
    subject.resolution = 'unresolved';
    goalText = reference;
  }
  if (subjectInput.kind === 'goal') subject.resolution = 'unresolved';
  if (subjectInput.kind === 'ref') {
    subject.resolution = 'resolved';
    subject.ref = { refKind: subjectInput.refKind, number: subjectInput.number };
    association = { slug: null, issue: subjectInput.number };
    // A plan whose `**Issue:**` header names the issue is linked to it.
    if (subjectInput.refKind === 'issue') {
      subject.ref.linkedPlans = openPlans
        .filter((plan) => plan.issue === subjectInput.number)
        .map((plan) => plan.path);
    }
  }
  if (goalText !== null) {
    const words = significantWords(goalText);
    const plans = openPlans
      .map((plan) => ({
        path: plan.path,
        title: plan.title,
        score: titleWordScore(words, plan.title),
      }))
      .filter((entry) => entry.score > 0);
    const conceptMatches = concepts
      .map((concept) => ({
        path: concept.path,
        title: concept.title,
        score: titleWordScore(words, concept.title),
      }))
      .filter((entry) => entry.score > 0);
    const ranked = [
      ...plans.map((p) => ({ ...p, kind: 'plan' })),
      ...conceptMatches.map((c) => ({ ...c, kind: 'concept' })),
    ].sort((left, right) => right.score - left.score || left.path.localeCompare(right.path));
    subject.goal = {
      words,
      candidates: ranked
        .slice(0, MAX_GOAL_CANDIDATES)
        .map((entry) => ({ ...entry, association: 'likely' })),
      truncated: Math.max(0, ranked.length - MAX_GOAL_CANDIDATES),
    };
  }

  // Worktrees and records.
  const records = runtimeRoot
    ? await readRecords(runtimeRoot, fs)
    : { state: 'missing', records: [], invalid: 0 };
  const realOf = (value) => {
    try {
      return fs.realpathSync(value);
    } catch {
      return value;
    }
  };
  const checkoutReal = checkout.available ? realOf(checkout.root) : null;
  const worktrees = worktreeEntries.map((entry, index) => {
    const real = realOf(entry.path);
    const record =
      records.records.find((candidate) => realOf(candidate.worktreePath) === real) ?? null;
    const branch = stripHeads(entry.branch);
    return {
      ...displayPath(runtimeRoot, real),
      real,
      main: index === 0,
      current: real === checkoutReal,
      branch,
      detached: entry.detached,
      prunable: entry.prunable,
      record: record
        ? { workflow: record.workflow, purpose: record.purpose, status: record.status }
        : null,
      associated: subject.resolution === 'resolved' && branchAssociated(branch, association),
    };
  });

  // Dirty and ahead/behind for at most five linked worktrees: associated ones in subject mode,
  // otherwise those with an active Effective Flow record first.
  const linked = worktrees.filter((tree) => !tree.current && !tree.prunable);
  const inspectOrder =
    subjectInput.kind === 'none'
      ? [
          ...linked.filter((tree) => tree.record?.status === 'active'),
          ...linked.filter((tree) => tree.record?.status !== 'active'),
        ]
      : linked.filter((tree) => tree.associated);
  for (const tree of inspectOrder.slice(0, MAX_INSPECTED_WORKTREES)) {
    const state = await workingState(runner, tree.real, checkout.base?.available ? baseRef : null);
    tree.state = {
      staged: state.counts?.staged ?? null,
      unstaged: state.counts?.unstaged ?? null,
      untracked: state.counts?.untracked ?? null,
      ahead: state.base?.ahead ?? null,
      behind: state.base?.behind ?? null,
      upstreamAhead: state.upstream.ahead,
      dirty: state.dirty,
      unpushed: state.unpushed,
    };
  }
  const worktreesSummary = {
    available: checkout.available,
    total: worktrees.length,
    truncated: Math.max(0, worktrees.length - MAX_WORKTREE_ITEMS),
    items: worktrees.slice(0, MAX_WORKTREE_ITEMS).map(({ real, ...rest }) => rest),
    records: { state: records.state, invalid: records.invalid },
  };

  // Coordination markers.
  const markers = runtimeRoot
    ? {
        ...(await listedState(runtimeRoot, inner)),
        conceptRuns: await listedConceptRuns(runtimeRoot, conceptFiles, inner, now),
        reviewReport: newestReviewReport(runtimeRoot, fs),
      }
    : {
        presence: { state: 'missing', markers: [] },
        planningClaims: { state: 'missing', claims: [] },
        implementationClaims: { state: 'missing', claims: [] },
        autopilot: { state: 'missing', runs: [] },
        conceptRuns: { state: 'missing', runs: [] },
        reviewReport: { state: 'missing', name: null },
      };

  // Subject associations.
  const associatedBranches =
    subject.resolution === 'resolved'
      ? branches.filter((branch) => branchAssociated(branch, association))
      : [];
  const associations = {
    branches: associatedBranches.slice(0, MAX_WORKTREE_ITEMS),
    worktrees: worktreesSummary.items.filter((tree) => tree.associated).map((tree) => tree.path),
    checkout:
      checkout.available &&
      subject.resolution === 'resolved' &&
      branchAssociated(checkout.branch, association),
  };

  const data = {
    mode: subjectInput.kind === 'none' ? 'project' : 'subject',
    subject,
    checkout: (() => {
      if (!checkout.available) return checkout;
      const { root, ...rest } = checkout;
      return rest;
    })(),
    worktrees: worktreesSummary,
    plans: plansSummary,
    concepts: conceptsSummary,
    markers,
    associations,
  };
  data.nextStepSeed = nextStepSeed(data, {
    openPlans,
    branches,
    worktrees,
    baseBranch,
  });
  return data;
}

// The `next-step` input with every local fact filled in; the orchestrator adds `pr`, `issue`,
// `sessions` and the goal verification from the forge and session reads.
function nextStepSeed(data, { openPlans, branches, worktrees, baseBranch }) {
  const { subject, checkout } = data;
  const linkedChanges = (key) =>
    worktrees.some(
      (tree) =>
        !tree.current &&
        tree.state &&
        (tree.state.dirty || tree.state.unpushed) &&
        branchAssociated(tree.branch, key),
    );
  const checkoutChanges = Boolean(checkout.available && (checkout.dirty || checkout.unpushed));
  const local = (key) => {
    const checkoutHere = checkout.available && branchAssociated(checkout.branch, key);
    return {
      branch:
        branches.some((branch) => branchAssociated(branch, key)) ||
        worktrees.some((tree) => branchAssociated(tree.branch, key)),
      changes: (checkoutHere && checkoutChanges) || linkedChanges(key),
      checkout: Boolean(checkoutHere),
      checkoutChanges: Boolean(checkoutHere && checkoutChanges),
    };
  };
  const activeClaims = data.markers.implementationClaims.claims.filter(
    (claim) => claim.state === 'active',
  );
  const claimedPlans = new Set(activeClaims.map((claim) => claim.plan));
  const claimedPrs = [...new Set(activeClaims.flatMap((claim) => claim.pr ?? []))].slice(
    0,
    MAX_CLAIMED_PRS,
  );
  const planItem = (plan, associationKind) => ({
    association: associationKind,
    plan: {
      path: plan.path,
      status: plan.status,
      location: plan.location,
      reviewResult: plan.reviewResult,
      openPoints: plan.openPoints,
    },
    claimed: claimedPlans.has(plan.path),
    local: local({ slug: plan.slug, issue: plan.issue }),
    sessions: [],
  });
  // The run each concept stands at: its open one, else the newest that no other run continues.
  const { runs } = data.markers.conceptRuns;
  const currentRun = (matches) => {
    const candidates = runs.filter(
      (run) => run.state !== 'invalid' && run.path !== null && run.continuedBy === null,
    );
    const found = candidates.filter(matches);
    return found.findLast(({ status }) => status === 'open') ?? found.at(-1) ?? null;
  };
  const runFacts = (run) =>
    run === null
      ? null
      : {
          status: run.status,
          unfinished: run.packages.some(({ state }) => state !== 'done'),
          action: CONCEPT_RUN_STEPS.includes(run.next?.action) ? run.next.action : null,
          observer: THREAD_ID_PATTERN.test(run.observer ?? '') ? run.observer : null,
          pr: run.pr,
          ...(run.host === undefined ? {} : { local: true }),
        };
  const runItem = (run, associationKind) => ({
    association: associationKind,
    concept: { path: run.path, workPackages: run.packages.length },
    conceptRun: runFacts(run),
    local: local({ slug: planSlug(path.posix.basename(run.path)), issue: null }),
    sessions: [],
  });
  const base = { mode: data.mode, subjectKind: subject.kind, claimedPrs };
  if (data.mode === 'project') {
    const items = openPlans.slice(0, MAX_PLAN_ITEMS).map((plan) => planItem(plan, 'project'));
    const onBase = checkout.available && checkout.branch === baseBranch;
    const checkoutPlanned = openPlans.some((plan) =>
      branchAssociated(checkout.branch, { slug: plan.slug, issue: plan.issue }),
    );
    if (checkoutChanges && !onBase && !checkoutPlanned) {
      items.push({
        association: 'project',
        local: { branch: true, changes: true, checkout: true, checkoutChanges: true },
        sessions: [],
      });
    }
    const openRuns = runs.filter(({ status, path: file }) => status === 'open' && file !== null);
    items.push(...openRuns.slice(0, MAX_CONCEPT_RUN_ITEMS).map((run) => runItem(run, 'project')));
    return { ...base, items };
  }
  if (subject.resolution !== 'resolved' && subject.resolution !== 'unresolved') {
    return { ...base, items: [] };
  }
  if (subject.kind === 'plan') return { ...base, items: [planItem(subject.plan, 'subject')] };
  if (subject.kind === 'concept') {
    return {
      ...base,
      items: [
        {
          association: 'subject',
          concept: {
            path: subject.concept.path,
            workPackages: subject.concept.workPackages,
            unplannedPackage: subject.concept.unplannedPackage,
          },
          conceptRun: runFacts(currentRun((run) => run.path === subject.concept.path)),
          local: local({ slug: planSlug(path.posix.basename(subject.concept.path)), issue: null }),
          sessions: [],
        },
      ],
    };
  }
  if (subject.kind === 'ref') {
    // The pull request of a concept run follows that run.
    const { refKind, number } = subject.ref;
    const run = refKind === 'pr' ? currentRun(({ pr }) => pr === number) : null;
    if (run !== null) return { ...base, items: [runItem(run, 'subject')] };
    // An issue with exactly one linked open plan carries that plan, as the plan's own overview does.
    const linked = subject.ref?.linkedPlans ?? [];
    const linkedPlan =
      linked.length === 1 ? openPlans.find((entry) => entry.path === linked[0]) : undefined;
    if (linkedPlan) return { ...base, items: [planItem(linkedPlan, 'subject')] };
    return {
      ...base,
      items: [
        {
          association: 'subject',
          local: local({ slug: null, issue: subject.ref.number }),
          sessions: [],
        },
      ],
    };
  }
  // Goal: a single local candidate becomes an inferred basis; several only count as candidates.
  const candidates = subject.goal?.candidates ?? [];
  if (candidates.length === 1 && candidates[0].kind === 'plan') {
    const plan = openPlans.find((entry) => entry.path === candidates[0].path);
    if (plan) {
      return {
        ...base,
        items: [{ ...planItem(plan, 'inferred'), goal: { verified: false, candidates: 1 } }],
      };
    }
  }
  return {
    ...base,
    items: [
      {
        association: 'subject',
        goal: { verified: false, candidates: candidates.length },
        sessions: [],
      },
    ],
  };
}

// ---------------------------------------------------------------------------------------------
// Stage and next-step selection

const STAGE_RANK = Object.freeze({
  idea: 0,
  concept: 1,
  'status-unclear': 2,
  'planned-unreviewed': 2,
  'planned-blocked': 2,
  'planned-ready': 2,
  'in-progress': 3,
  'in-review': 4,
  implemented: 5,
});

function planStage(plan) {
  if (plan.location === 'archive' || plan.status === 'implemented') return 'implemented';
  if (plan.status === 'unclear') return 'status-unclear';
  if (plan.reviewResult === 'revision-required' || (plan.openPoints ?? 0) > 0)
    return 'planned-blocked';
  if (plan.reviewResult === 'approved') return 'planned-ready';
  return 'planned-unreviewed';
}

// The stage of one item: the most advanced lifecycle fact wins. Precedence is `STAGE_RANK` (idea <
// concept < plan stages < in-progress < in-review < implemented), so a merged PR or a closed issue
// outranks an open PR, which outranks a branch, which outranks the plan's own stage. Plan stages
// share one rank because a plan has exactly one of them. Pure; returns one `STAGES` value.
export function deriveStage(item) {
  const candidates = ['idea'];
  if (item.concept) candidates.push('concept');
  if (item.plan) candidates.push(planStage(item.plan));
  if (item.issue?.state === 'closed') candidates.push('implemented');
  if (item.local?.branch || item.claimed || item.conceptRun) candidates.push('in-progress');
  if (item.pr?.state === 'open') candidates.push('in-review');
  if (item.pr?.state === 'merged') candidates.push('implemented');
  return candidates.reduce((best, stage) => (STAGE_RANK[stage] > STAGE_RANK[best] ? stage : best));
}

function step(row, item, itemIndex, { action = 'run-tool', tool = null, args = {}, fact }) {
  return {
    row,
    action,
    tool,
    args: { pr: null, path: null, threadId: null, workPackage: null, goal: false, ...args },
    fact: { via: null, minutes: null, count: null, ...fact },
    inferred: item?.association === 'inferred',
    itemIndex,
  };
}

// Row 3: the tool that moves a draft PR's plan on, by the plan's own stage; an implemented plan
// has none, so its draft goes to merge-gate.
const DRAFT_PLAN_TOOL = Object.freeze({
  'planned-ready': 'apply',
  'planned-unreviewed': 'review',
  'planned-blocked': 'plan',
  'status-unclear': 'plan',
});

function activeSession(item) {
  const sessions = item.sessions
    .filter(
      (session) =>
        (VERIFIED_VIA.includes(session.via) ||
          (session.threadId === item.conceptRun?.observer && !item.conceptRun.local)) &&
        ['running', 'waiting'].includes(session.status) &&
        session.minutesSinceActivity !== null &&
        session.minutesSinceActivity <= ACTIVE_SESSION_MINUTES &&
        session.digest?.activity !== 'stale',
    )
    .sort((left, right) => left.minutesSinceActivity - right.minutesSinceActivity);
  return sessions[0] ?? null;
}

// A concept run continues only while its pull request is not merged or closed.
const continuesRun = ({ conceptRun, pr }) =>
  conceptRun?.status === 'closed' &&
  conceptRun.unfinished &&
  !['merged', 'closed'].includes(pr?.state);

const startRun = (row, item, index, code) =>
  step(row, item, index, {
    tool: 'autopilot',
    args: { path: item.concept.path },
    fact: { code },
  });

// Work that a running autopilot or concept run holds: only row 1 speaks for it.
const heldByRun = (item) => item.claimed || item.conceptRun?.status === 'open';

// The priority table, evaluated top-down; each row returns its steps for one item (usually one,
// row 9 two). The first row with a step decides; the alternative is the next distinct match.
// Each row is `(item, itemIndex, stage) => step[]`; the numbered comment beside it states its
// trigger and is the only description of that row.
const ROWS = Object.freeze([
  // 1. An associated session (verified key) is running or waiting and was active within the window;
  //    metadata alone fires it. Continue or watch that thread instead of parallel work. Without such
  //    a session, a plan whose implementation claim a running autopilot run holds only gets looked at
  //    again later, and `selectNextStep` offers no other row for it. An open concept run holds its
  //    concept the same way: its observer thread leads, a new start is the alternative, and a run that
  //    waits for that start names only it. A local run has no thread to watch, so the start, which asks
  //    about a session that still works, is its only step.
  (item, index) => {
    const session = activeSession(item);
    if (!session && item.concept && item.conceptRun?.status === 'open') {
      const { action, observer, local } = item.conceptRun;
      if (local) {
        const paused = action === 'paused' ? 'concept-run-paused' : 'concept-run-open';
        return [startRun(1, item, index, paused)];
      }
      if (observer === null || [null, 'paused'].includes(action)) {
        return [startRun(1, item, index, 'concept-run-paused')];
      }
      const code = 'concept-run-open';
      return [
        step(1, item, index, {
          action: 'watch-session',
          args: { threadId: observer },
          fact: { code },
        }),
        startRun(1, item, index, code),
      ];
    }
    if (!session) {
      if (!item.claimed) return [];
      return [
        step(1, item, index, {
          tool: 'overview',
          args: item.plan ? { path: item.plan.path } : { pr: item.pr?.number ?? null },
          fact: { code: 'plan-claimed' },
        }),
      ];
    }
    return [
      step(1, item, index, {
        action: 'watch-session',
        args: { threadId: session.threadId },
        fact: {
          code: 'session-active',
          via: VERIFIED_VIA.includes(session.via) ? session.via : null,
          minutes: session.minutesSinceActivity,
        },
      }),
    ];
  },
  // 2. The PR has failing checks or requested changes: iterate works through them.
  (item, index) => {
    const pr = item.pr;
    if (pr?.state !== 'open') return [];
    const code =
      pr.checks === 'failing'
        ? 'checks-failing'
        : pr.review === 'changes-requested'
          ? 'changes-requested'
          : null;
    if (!code) return [];
    return [step(2, item, index, { tool: 'iterate', args: { pr: pr.number }, fact: { code } })];
  },
  // 3. The PR is open without a row-2 fact and its status was read (`unread` fires no row). A draft
  //    of a plan that is not implemented follows the plan's own stage (`DRAFT_PLAN_TOOL`: ready →
  //    apply, unreviewed → review, blocked or unclear → plan). The draft of a concept run with
  //    unfinished packages first continues that run, which a merge would end. Every other PR, a draft or a
  //    merge conflict included, goes to merge-gate, which owns the draft-ready path and the guarded
  //    base-into-head merge, re-reads checks and reviews itself and waits for pending checks. The
  //    fact names what is known: draft, conflict, green, pending, no checks, or a failed read.
  (item, index) => {
    const pr = item.pr;
    if (pr?.state !== 'open') return [];
    if (pr.checks === 'failing' || pr.review === 'changes-requested') return [];
    if (pr.checks === 'unread' || pr.review === 'unread') return [];
    const planTool = pr.draft && item.plan ? DRAFT_PLAN_TOOL[planStage(item.plan)] : undefined;
    if (planTool) {
      return [
        step(3, item, index, {
          tool: planTool,
          args: { path: item.plan.path },
          fact: { code: 'pr-draft' },
        }),
      ];
    }
    const code = pr.draft
      ? 'pr-draft'
      : pr.mergeable === 'conflicting'
        ? 'pr-conflicting'
        : pr.checks === 'unknown' || pr.review === 'unknown'
          ? 'pr-status-unknown'
          : { passing: 'pr-green', pending: 'pr-checks-pending', none: 'pr-no-checks' }[pr.checks];
    const gate = step(3, item, index, {
      tool: 'merge-gate',
      args: { pr: pr.number },
      fact: { code },
    });
    return pr.draft && continuesRun(item)
      ? [startRun(3, item, index, 'concept-run-unfinished'), gate]
      : [gate];
  },
  // 4. No PR, and local work in the current checkout, where both tools run: its uncommitted or
  //    unpushed changes on an associated branch go to `deliver`; failing that, with nothing left to
  //    commit anywhere, an associated in-progress branch checked out here goes to `pr`. Changes or a
  //    branch only in another worktree get no step from this row.
  (item, index, stage) => {
    if (item.pr) return [];
    if (item.local.checkoutChanges) {
      return [step(4, item, index, { tool: 'deliver', fact: { code: 'local-changes' } })];
    }
    if (
      item.local.branch &&
      item.local.checkout &&
      !item.local.changes &&
      stage === 'in-progress'
    ) {
      return [step(4, item, index, { tool: 'pr', fact: { code: 'branch-without-pr' } })];
    }
    return [];
  },
  // 5. The plan is blocked, or its status is unclear and needs repair.
  (item, index, stage) => {
    if (!item.plan) return [];
    if (stage === 'planned-blocked') {
      return [
        step(5, item, index, {
          tool: 'plan',
          args: { path: item.plan.path },
          fact: { code: 'plan-blocked', count: item.plan.openPoints },
        }),
      ];
    }
    if (stage === 'status-unclear') {
      return [
        step(5, item, index, {
          tool: 'plan',
          args: { path: item.plan.path },
          fact: { code: 'plan-status-unclear' },
        }),
      ];
    }
    return [];
  },
  // 6. The plan has no review result.
  (item, index, stage) =>
    item.plan && stage === 'planned-unreviewed'
      ? [
          step(6, item, index, {
            tool: 'review',
            args: { path: item.plan.path },
            fact: { code: 'plan-unreviewed' },
          }),
        ]
      : [],
  // 7. The plan is approved, unblocked, and has no branch and no PR yet.
  (item, index, stage) =>
    item.plan && stage === 'planned-ready' && !item.local.branch && !item.pr
      ? [
          step(7, item, index, {
            tool: 'apply',
            args: { path: item.plan.path },
            fact: { code: 'plan-ready' },
          }),
        ]
      : [],
  // 8. The concept has a work package without a plan: its own handoff line. After a closed concept run
  //    whose PR is not merged or closed, the plans of its packages lie on the integration branch: the
  //    run goes on while a package is unfinished, else its unread PR goes to merge-gate.
  (item, index) => {
    if (!item.concept || item.plan) return [];
    if (continuesRun(item)) return [startRun(8, item, index, 'concept-run-unfinished')];
    const runPr = item.conceptRun?.pr ?? null;
    if (runPr !== null && !['merged', 'closed'].includes(item.pr?.state)) {
      if (item.pr) return [];
      const fact = { code: 'pr-status-unknown' };
      return [step(8, item, index, { tool: 'merge-gate', args: { pr: runPr }, fact })];
    }
    if (item.concept.unplannedPackage === null) return [];
    return [
      step(8, item, index, {
        tool: 'plan',
        args: { path: item.concept.path, workPackage: item.concept.unplannedPackage },
        fact: { code: 'concept-unplanned-package' },
      }),
    ];
  },
  // 9. A goal without a verified association: plan it, or conceive it first when `productLevel` is
  //    set. Several candidates first ask which one is meant, with the leading tool as alternative.
  (item, index) => {
    if (!item.goal || item.goal.verified || item.plan || item.concept) return [];
    const plan = step(9, item, index, {
      tool: 'plan',
      args: { goal: true },
      fact: { code: 'goal-unassociated' },
    });
    const concept = step(9, item, index, {
      tool: 'concept',
      args: { goal: true },
      fact: { code: 'goal-unassociated' },
    });
    const ordered = item.goal.productLevel ? [concept, plan] : [plan, concept];
    if (item.goal.candidates > 1) {
      return [
        step(9, item, index, {
          tool: 'overview',
          fact: { code: 'goal-candidates', count: item.goal.candidates },
        }),
        ordered[0],
      ];
    }
    return ordered;
  },
]);

function sameStep(left, right) {
  return (
    left.action === right.action &&
    left.tool === right.tool &&
    JSON.stringify(left.args) === JSON.stringify(right.args)
  );
}

// Operation `next-step`: evaluates the priority table (`ROWS`, plus the project-idle row 10 below)
// over the validated facts. Pure: no file, Git or network access.
//
// Input: `{ mode, subjectKind, items }`, checked against `NEXT_STEP_SCHEMA` (closed: identifiers,
// numbers, booleans and enums only); subject mode holds at most one item. Any violation throws
// `INVALID_INPUT`.
//
// Returns the `data` of the envelope: `stage` (subject mode only, else null), `stages` (one per
// item), `primary` and `alternative` (a step or null). Rows are scanned in order and the scan stops
// once two distinct steps (different action, tool and args) have matched.
export function selectNextStep(input) {
  // Input-schema rejection happens here, before any row sees the facts.
  const checked = checkSchema(NEXT_STEP_SCHEMA, input, 'input');
  // An inferred plan holds only while it is the sole candidate: the orchestrator raises
  // `goal.candidates` after the forge and session reads, and a count above one withdraws the
  // inference so row 9 asks which candidate is meant instead of applying a guess. Every fact the
  // inferred plan brought along (its branch, checkout and change state, issue, pull request and
  // sessions) is withdrawn with it, so none of them can pick `deliver` or `pr` for an ambiguous goal.
  const facts = {
    ...checked,
    items: checked.items.map((item) =>
      item.association === 'inferred' && item.goal && item.goal.candidates > 1
        ? {
            ...item,
            association: 'subject',
            plan: null,
            concept: null,
            conceptRun: null,
            issue: null,
            pr: null,
            local: { branch: false, changes: false, checkout: false, checkoutChanges: false },
            sessions: [],
            claimed: false,
          }
        : {
            ...item,
            claimed:
              item.claimed ||
              (item.pr?.state === 'open' && checked.claimedPrs.includes(item.pr.number)),
          },
    ),
  };
  if (facts.mode === 'subject' && facts.items.length > 1) {
    fail('INVALID_INPUT', 'input.items holds at most one item in subject mode', {
      field: 'input.items',
    });
  }
  const stages = facts.items.map(deriveStage);
  const matches = [];
  for (const row of ROWS) {
    facts.items.forEach((item, index) => {
      if (row !== ROWS[0] && heldByRun(item)) return;
      for (const candidate of row(item, index, stages[index])) {
        if (!matches.some((existing) => sameStep(existing, candidate))) matches.push(candidate);
      }
    });
    if (matches.length >= 2) break;
  }
  // 10. Project mode with nothing open.
  const nothingOpen = stages.every((stage) => stage === 'implemented');
  if (facts.mode === 'project' && nothingOpen && matches.length < 2) {
    matches.push(step(10, null, 0, { tool: 'backlog-audit', fact: { code: 'project-idle' } }));
    matches.push(step(10, null, 0, { tool: 'capture', fact: { code: 'project-idle' } }));
  }
  return {
    stage:
      facts.mode === 'subject'
        ? (stages[0] ?? (facts.subjectKind === 'goal' ? 'idea' : null))
        : null,
    stages,
    primary: matches[0] ?? null,
    alternative: matches[1] ?? null,
  };
}

// ---------------------------------------------------------------------------------------------
// HTML rendering

const LABELS = Object.freeze({
  en: {
    project: 'Project overview',
    goal: 'Goal',
    issue: 'Issue',
    pr: 'Pull request',
    plan: 'Plan',
    concept: 'Concept',
    inferred: 'inferred',
    progress: 'Progress',
    activity: 'Activity',
    blockers: 'Blockers',
    nextStep: 'Next step',
    alternative: 'Alternative',
    because: 'Because',
    noActivity: 'No running activity found.',
    noBlockers: 'No blockers.',
    noStep: 'No applicable next step.',
    criteria: 'acceptance criteria',
    packages: 'work packages planned',
    openPlans: 'open plans',
    openPrs: 'open PRs',
    worktrees: 'worktrees',
    sessions: 'sessions',
    sources: 'Sources',
    forge: 'forge',
    sessionSource: 'sessions',
    stage: 'Stage',
    watch: 'Continue or watch thread',
    goalPlaceholder: '…',
    session: 'Session',
    partial: 'partial',
    conceptRun: 'Concept run',
    packagesDone: 'packages done',
    running: 'running',
    paused: 'paused',
    started: 'started {time} ago',
    next: 'next',
    blocked: 'blocked',
    draft: 'draft',
    checks: 'checks',
    review: 'review',
    via: 'via',
    ago: '{time} ago',
    now: 'now',
    pathPlaceholder: '<path>',
  },
  de: {
    project: 'Projektübersicht',
    goal: 'Ziel',
    issue: 'Issue',
    pr: 'Pull-Request',
    plan: 'Plan',
    concept: 'Konzept',
    inferred: 'abgeleitet',
    progress: 'Fortschritt',
    activity: 'Aktivität',
    blockers: 'Blocker',
    nextStep: 'Nächster Schritt',
    alternative: 'Alternative',
    because: 'Weil',
    noActivity: 'Keine laufende Aktivität gefunden.',
    noBlockers: 'Keine Blocker.',
    noStep: 'Kein passender nächster Schritt.',
    criteria: 'Akzeptanzkriterien',
    packages: 'Arbeitspakete geplant',
    openPlans: 'offene Pläne',
    openPrs: 'offene PRs',
    worktrees: 'Worktrees',
    sessions: 'Sitzungen',
    sources: 'Quellen',
    forge: 'Forge',
    sessionSource: 'Sitzungen',
    stage: 'Phase',
    watch: 'Thread fortsetzen oder beobachten',
    goalPlaceholder: '…',
    session: 'Sitzung',
    partial: 'teilweise',
    conceptRun: 'Konzeptlauf',
    packagesDone: 'Pakete fertig',
    running: 'laufen',
    paused: 'pausiert',
    started: 'gestartet vor {time}',
    next: 'als Nächstes',
    blocked: 'blockiert',
    draft: 'Entwurf',
    checks: 'Checks',
    review: 'Review',
    via: 'über',
    ago: 'vor {time}',
    now: 'gerade eben',
    pathPlaceholder: '<Pfad>',
  },
});

// Display terms for the enum values the card shows (host thread and PR statuses, review states,
// session phases, association keys, source states, steps of a concept run); English shows each value as
// is unless it is named here.
const TERMS = Object.freeze({
  en: {
    collect: 'collect a thread',
    'check-independence': 'check independence',
    'recheck-plan': 'check a waiting plan again',
    'continue-stage': 'continue the open stage',
  },
  de: {
    idle: 'inaktiv',
    preparing: 'in Vorbereitung',
    queued: 'eingereiht',
    starting: 'startet',
    running: 'läuft',
    waiting: 'wartet',
    completed: 'abgeschlossen',
    interrupted: 'unterbrochen',
    failed: 'fehlgeschlagen',
    cancelled: 'abgebrochen',
    rolled_back: 'zurückgerollt',
    open: 'offen',
    merged: 'gemergt',
    closed: 'geschlossen',
    approved: 'freigegeben',
    'changes-requested': 'Änderungen verlangt',
    'review-required': 'Review ausstehend',
    none: 'keins',
    planning: 'Planung',
    implementing: 'Umsetzung',
    reviewing: 'Review',
    delivering: 'Auslieferung',
    unknown: 'unbekannt',
    unread: 'nicht gelesen',
    branch: 'Branch',
    pr: 'Pull-Request',
    title: 'Titel',
    'title-words': 'Titelwörter',
    ok: 'ok',
    hidden: 'verborgen',
    unavailable: 'nicht erreichbar',
    skipped: 'übersprungen',
    'metadata-only': 'nur Metadaten',
    'unavailable-host': 'auf diesem Host nicht verfügbar',
    'identity-unknown': 'eigener Thread unbekannt',
    wait: 'warten',
    'pull-request': 'Pull-Request',
    collect: 'Thread einsammeln',
    integrate: 'integrieren',
    'check-independence': 'Unabhängigkeit prüfen',
    'recheck-plan': 'wartenden Plan erneut prüfen',
    approve: 'freigeben',
    implement: 'umsetzen',
    plan: 'planen',
    'final-check': 'Abschlussprüfung',
    paused: 'pausiert',
    'continue-stage': 'offenen Schritt fortsetzen',
    end: 'beenden',
  },
});

const term = (language, value) => TERMS[language][value] ?? value;

const STAGE_LABELS = Object.freeze({
  en: {
    idea: 'Idea',
    concept: 'Concept',
    'planned-unreviewed': 'Planned, unreviewed',
    'planned-blocked': 'Planned, blocked',
    'planned-ready': 'Planned, ready',
    'in-progress': 'In progress',
    'in-review': 'In review',
    implemented: 'Implemented',
    'status-unclear': 'Status unclear',
  },
  de: {
    idea: 'Idee',
    concept: 'Konzept',
    'planned-unreviewed': 'Geplant, ungeprüft',
    'planned-blocked': 'Geplant, blockiert',
    'planned-ready': 'Geplant, bereit',
    'in-progress': 'In Arbeit',
    'in-review': 'Im Review',
    implemented: 'Umgesetzt',
    'status-unclear': 'Status unklar',
  },
});

const STAGE_SURFACE = Object.freeze({
  idea: 'muted',
  concept: 'info',
  'planned-unreviewed': 'warning',
  'planned-blocked': 'destructive',
  'planned-ready': 'info',
  'in-progress': 'info',
  'in-review': 'info',
  implemented: 'success',
  'status-unclear': 'warning',
});

const FACT_TEXT = Object.freeze({
  en: {
    'session-active': (f) =>
      `${
        relativeMinutes(f.minutes) === 'now'
          ? 'an associated session is active right now'
          : `an associated session was active ${relativeMinutes(f.minutes) ?? ''} ago`
      }${f.via === 'title' ? ' (via title)' : ''}`,
    'plan-claimed': () => 'an autopilot run is implementing this plan right now',
    'checks-failing': () => 'checks are failing',
    'changes-requested': () => 'a reviewer requested changes',
    'pr-conflicting': () => 'the pull request has a merge conflict',
    'pr-draft': () => 'the pull request is still a draft',
    'pr-green': () => 'checks pass and no changes are requested',
    'pr-checks-pending': () => 'checks are still running and no changes are requested',
    'pr-no-checks': () => 'no checks are configured and no changes are requested',
    'pr-status-unknown': () => 'checks or reviews could not be read; merge-gate reads them again',
    'local-changes': () => 'uncommitted or unpushed changes and no pull request',
    'branch-without-pr': () => 'a branch exists with nothing left to commit, but no pull request',
    'plan-blocked': (f) =>
      f.count
        ? `${f.count} open points or a revision is required`
        : 'the plan review requires a revision',
    'plan-status-unclear': () => 'the plan status line is missing or invalid',
    'plan-unreviewed': () => 'the plan has no review result',
    'plan-ready': () => 'the plan is approved and has no branch or pull request',
    'concept-unplanned-package': () => 'a work package has no plan yet',
    'concept-run-open': () => 'a concept run of this concept is open',
    'concept-run-paused': () => 'the concept run is open and waits for a new start',
    'concept-run-unfinished': () => 'the last concept run left work packages unfinished',
    'goal-unassociated': () => 'no plan, concept, issue or session verifiably belongs to this goal',
    'goal-candidates': (f) => `${f.count} candidates match the goal`,
    'project-idle': () => 'nothing is open',
  },
  de: {
    'session-active': (f) =>
      `${
        relativeMinutes(f.minutes) === 'now'
          ? 'eine zugehörige Sitzung ist gerade aktiv'
          : `eine zugehörige Sitzung war vor ${relativeMinutes(f.minutes) ?? ''} aktiv`
      }${f.via === 'title' ? ' (über den Titel)' : ''}`,
    'plan-claimed': () => 'ein Autopilot-Lauf setzt diesen Plan gerade um',
    'checks-failing': () => 'Checks schlagen fehl',
    'changes-requested': () => 'ein Review verlangt Änderungen',
    'pr-conflicting': () => 'der Pull-Request hat einen Merge-Konflikt',
    'pr-draft': () => 'der Pull-Request ist noch ein Entwurf',
    'pr-green': () => 'Checks sind grün und keine Änderungen verlangt',
    'pr-checks-pending': () => 'Checks laufen noch und keine Änderungen sind verlangt',
    'pr-no-checks': () => 'keine Checks eingerichtet und keine Änderungen verlangt',
    'pr-status-unknown': () =>
      'Checks oder Reviews waren nicht lesbar; merge-gate liest sie erneut',
    'local-changes': () => 'nicht committete oder nicht gepushte Änderungen und kein Pull-Request',
    'branch-without-pr': () =>
      'ein Branch ohne offene Änderungen existiert, aber kein Pull-Request',
    'plan-blocked': (f) =>
      f.count
        ? `${f.count} offene Punkte oder Überarbeitung nötig`
        : 'das Plan-Review verlangt eine Überarbeitung',
    'plan-status-unclear': () => 'die Statuszeile des Plans fehlt oder ist ungültig',
    'plan-unreviewed': () => 'der Plan hat kein Review-Ergebnis',
    'plan-ready': () => 'der Plan ist freigegeben und hat weder Branch noch Pull-Request',
    'concept-unplanned-package': () => 'ein Arbeitspaket hat noch keinen Plan',
    'concept-run-open': () => 'ein Konzeptlauf dieses Konzepts ist offen',
    'concept-run-paused': () => 'der Konzeptlauf ist offen und wartet auf einen neuen Start',
    'concept-run-unfinished': () => 'der letzte Konzeptlauf ließ Arbeitspakete unfertig',
    'goal-unassociated': () =>
      'kein Plan, Konzept, Issue und keine Sitzung gehört nachweislich zu diesem Ziel',
    'goal-candidates': (f) => `${f.count} Kandidaten passen zum Ziel`,
    'project-idle': () => 'nichts ist offen',
  },
});

const BLOCKER_TEXT = Object.freeze({
  en: {
    'checks-failing': '✗ checks failing',
    'changes-requested': '✗ changes requested',
    conflicting: '! merge conflict',
    draft: '! draft',
    'open-points': '! open points',
    'revision-required': '✗ revision required',
    'status-unclear': '! status unclear',
    'session-blocked': '! session blocked',
  },
  de: {
    'checks-failing': '✗ Checks schlagen fehl',
    'changes-requested': '✗ Änderungen verlangt',
    conflicting: '! Merge-Konflikt',
    draft: '! Entwurf',
    'open-points': '! offene Punkte',
    'revision-required': '✗ Überarbeitung nötig',
    'status-unclear': '! Status unklar',
    'session-blocked': '! Sitzung blockiert',
  },
});

const CHECK_SYMBOL = Object.freeze({
  passing: '✓',
  failing: '✗',
  pending: '◐',
  none: '·',
  unknown: '·',
  unread: '·',
});

// The title of a plan or concept re-read from its confined file; null when unreadable.
function confinedTitle(model, kind, relativePath, fs) {
  if (kind === 'plan') {
    const roots = planRootsOrNull(model.cwd, model.planDir, fs);
    if (!roots) return null;
    try {
      const file = resolveFileEntry(relativePath, roots, fs);
      const text = readPlanText(file, fs);
      return text === null ? null : classifyPlanText(text).title;
    } catch {
      return null;
    }
  }
  const file = confinedConcept(model.cwd, model.conceptDir, relativePath, fs);
  const text = file ? readConceptText(file, fs) : null;
  return text === null ? null : conceptFacts(text).title;
}

function conceptHandoff(model, conceptPath, workPackage, fs) {
  const file = confinedConcept(model.cwd, model.conceptDir, conceptPath, fs);
  const text = file ? readConceptText(file, fs) : null;
  if (text === null) return null;
  return conceptFacts(text).packages.find((pkg) => pkg.number === workPackage)?.handoff ?? null;
}

// One shell argument: kept as is when it holds only safe characters, else single-quoted with every
// `'` written as `'\''` (the shared quoting rule).
function shellArgument(value) {
  return /^[A-Za-z0-9._/-]+$/.test(value) ? value : `'${value.replace(/'/g, "'\\''")}'`;
}

function invocation(model, stepValue, labels, fs) {
  if (stepValue.action === 'watch-session') return `${labels.watch} ${stepValue.args.threadId}`;
  const prefix = SURFACES[model.surface];
  const { args } = stepValue;
  if (args.workPackage !== null && args.path) {
    const handoff = conceptHandoff(model, args.path, args.workPackage, fs);
    if (handoff) {
      // The handoff line carries its own `effective-flow` prefix; keep the client surface's form.
      return handoff.replace(/^(?:[/$])?effective-flow\b/, prefix);
    }
  }
  const parts = [prefix, stepValue.tool];
  if (args.pr !== null) parts.push(stepValue.tool === 'overview' ? `#${args.pr}` : String(args.pr));
  else if (args.path !== null) parts.push(shellArgument(args.path));
  else if (args.goal) parts.push(`"${labels.goalPlaceholder}"`);
  // Row 9 with several candidates: the rerun names the chosen candidate's path.
  else if (stepValue.tool === 'overview') parts.push(labels.pathPlaceholder);
  return parts.join(' ');
}

function factText(language, fact) {
  return FACT_TEXT[language][fact.code](fact);
}

function activityText(row, labels, language) {
  const t = (value) => term(language, value);
  if (row.kind === 'pr') {
    const parts = [`#${row.number ?? '?'}`];
    if (row.status) parts.push(t(row.status));
    if (row.checks) parts.push(`${labels.checks} ${CHECK_SYMBOL[row.checks]}`);
    if (row.review && !['unknown', 'unread'].includes(row.review))
      parts.push(`${labels.review} ${t(row.review)}`);
    if (row.draft) parts.push(labels.draft);
    return parts.join(' · ');
  }
  if (row.kind === 'session') {
    const state =
      row.status === 'running' || row.status === 'waiting'
        ? '●'
        : row.status === 'idle'
          ? '○'
          : '◐';
    const parts = [`${state} ${labels.session} ${row.threadId ?? '?'}`];
    if (row.status) parts.push(t(row.status));
    if (row.minutesSinceActivity !== null) {
      const time = relativeMinutes(row.minutesSinceActivity);
      parts.push(time === 'now' ? labels.now : labels.ago.replace('{time}', time));
    }
    if (row.phase) parts.push(t(row.phase));
    if (row.via && row.via !== 'none') parts.push(`${labels.via} ${t(row.via)}`);
    if (row.blocked) parts.push(labels.blocked);
    if (row.partial) parts.push(labels.partial);
    return parts.join(' · ');
  }
  if (row.kind === 'concept-run') {
    const parts = [`${labels.conceptRun} ${row.path ?? '?'}`];
    if (row.status) parts.push(t(row.status));
    if (row.packages) {
      const { done, running, blocked, paused, total } = row.packages;
      parts.push(`${done}/${total} ${labels.packagesDone}`);
      if (running > 0) parts.push(`${running} ${labels.running}`);
      if (blocked > 0) parts.push(`${blocked} ${labels.blocked}`);
      if (paused > 0) parts.push(`${paused} ${labels.paused}`);
    }
    if (row.runStep) parts.push(`${labels.next}: ${t(row.runStep)}`);
    if (row.number !== null) parts.push(`#${row.number}`);
    if (row.minutesSinceActivity !== null) {
      const time = relativeMinutes(row.minutesSinceActivity);
      parts.push(time === 'now' ? labels.now : labels.started.replace('{time}', time));
    }
    return parts.join(' · ');
  }
  return `${labels.plan} ${row.path ?? '?'}`;
}

const CARD_STYLE = [
  '.efo{font-family:inherit;color:var(--foreground);display:flex;flex-direction:column;gap:12px}',
  '.efo-box{background:var(--card);color:var(--card-foreground);border:1px solid var(--border);border-radius:var(--radius);padding:16px}',
  '.efo-box h2,.efo-box h3{margin:0 0 8px;font-size:1em;font-weight:600}',
  '.efo-box ul{margin:0;padding-left:1.2em}',
  '.efo-box p{margin:4px 0 0}',
  '.efo-muted{color:var(--muted-foreground)}',
  '.efo-badge{display:inline-block;border-radius:var(--radius);padding:2px 8px;font-size:.85em;border:1px solid var(--border)}',
  '.efo-success{background:color-mix(in srgb,var(--success) 18%,transparent);border-color:var(--success)}',
  '.efo-warning{background:color-mix(in srgb,var(--warning) 18%,transparent);border-color:var(--warning)}',
  '.efo-info{background:color-mix(in srgb,var(--info) 18%,transparent);border-color:var(--info)}',
  '.efo-destructive{background:color-mix(in srgb,var(--destructive) 18%,transparent);border-color:var(--destructive)}',
  '.efo-muted-badge{background:var(--muted);color:var(--muted-foreground)}',
  '.efo-bar{height:8px;border-radius:var(--radius);background:var(--muted);overflow:hidden;margin-top:6px}',
  '.efo-bar>span{display:block;height:100%;background:var(--chart-1)}',
  '.efo code{font-family:var(--font-mono,monospace)}',
].join('');

// Operation `render-html`: renders the card model to one self-contained HTML fragment.
//
// Input: the card model of `CARD_SCHEMA` (identifiers, numbers, booleans and closed enums only;
// anything else throws `INVALID_INPUT` via `validateCardModel`); `cwd` must hold a `.git` entry.
// `deps.fs` is optional.
//
// Returns the `data` of the envelope: `{ html }`. The only text that is not enum-derived is a plan
// or concept title, re-read here from a file confined to `planDir` / `conceptDir`; forge and
// session titles never reach this function. Every dynamic value is escaped with `escapeHtml`. The
// markup is built from theme variables only, so it carries no script and no external resource.
// Read-only: files are only read.
export function renderCardHtml(input, deps = {}) {
  const fs = deps.fs ?? nodeFs;
  const model = validateCardModel(input);
  requireWorkTreeEntry(model.cwd, fs);
  const labels = LABELS[model.language];
  const stageLabels = STAGE_LABELS[model.language];
  const e = escapeHtml;
  const sections = [];

  // Header with subject, stage chip and reference.
  let heading;
  let reference = null;
  const { subject } = model;
  if (model.mode === 'project') heading = labels.project;
  else if (subject.kind === 'plan' || subject.kind === 'concept') {
    const title = subject.path ? confinedTitle(model, subject.kind, subject.path, fs) : null;
    heading = title ?? labels[subject.kind];
    reference = subject.path;
  } else if (subject.kind === 'ref') {
    heading = `${labels[subject.refKind ?? 'issue']} #${subject.number ?? '?'}`;
  } else heading = labels.goal;
  if (subject.inferred) heading = `${heading} (${labels.inferred})`;
  const stageBadge = model.stage
    ? `<span class="efo-badge efo-${STAGE_SURFACE[model.stage] === 'muted' ? 'muted-badge' : STAGE_SURFACE[model.stage]}" aria-label="${e(`${labels.stage}: ${stageLabels[model.stage]}`)}">${e(stageLabels[model.stage])}</span>`
    : '';
  const countsLine = model.counts
    ? `<p class="efo-muted">${e(
        [
          `${model.counts.openPlans} ${labels.openPlans}`,
          `${model.counts.openPrs} ${labels.openPrs}`,
          `${model.counts.worktrees} ${labels.worktrees}`,
          `${model.counts.sessions} ${labels.sessions}`,
        ].join(' · '),
      )}</p>`
    : '';
  sections.push(
    `<section class="efo-box"><h2>${e(heading)} ${stageBadge}</h2>${reference ? `<p class="efo-muted"><code>${e(reference)}</code></p>` : ''}${countsLine}</section>`,
  );

  // Progress.
  if (model.progress && model.progress.total > 0) {
    const { done, total, unit } = model.progress;
    const percent = Math.round((Math.min(done, total) / total) * 100);
    const text = `${progressCells(done, total)} ${done}/${total} ${labels[unit]}`;
    sections.push(
      `<section class="efo-box"><h3>${e(labels.progress)}</h3><p>${e(text)}</p><div class="efo-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${Math.min(done, total)}" aria-label="${e(`${labels.progress}: ${done}/${total}`)}"><span style="width:${percent}%"></span></div></section>`,
    );
  }

  // Activity.
  const activity = model.activity.length
    ? `<ul>${model.activity.map((row) => `<li>${e(activityText(row, labels, model.language))}</li>`).join('')}</ul>`
    : `<p class="efo-muted">${e(labels.noActivity)}</p>`;
  sections.push(`<section class="efo-box"><h3>${e(labels.activity)}</h3>${activity}</section>`);

  // Blockers.
  const blockers = model.blockers.length
    ? `<ul>${model.blockers
        .map((blocker) => {
          const ref =
            blocker.number !== null
              ? ` #${blocker.number}`
              : blocker.path
                ? ` ${blocker.path}`
                : blocker.threadId
                  ? ` ${blocker.threadId}`
                  : '';
          return `<li>${e(`${BLOCKER_TEXT[model.language][blocker.code]}${ref}`)}</li>`;
        })
        .join('')}</ul>`
    : `<p class="efo-muted">${e(labels.noBlockers)}</p>`;
  sections.push(`<section class="efo-box"><h3>${e(labels.blockers)}</h3>${blockers}</section>`);

  // Next step with its evidence line and the alternative.
  const { primary, alternative } = model.next;
  let next;
  if (primary) {
    next = `<p><code>${e(invocation(model, primary, labels, fs))}</code></p><p class="efo-muted">${e(`${labels.because}: ${factText(model.language, primary.fact)}${primary.inferred ? ` (${labels.inferred})` : ''}`)}</p>`;
    if (alternative) {
      next += `<p class="efo-muted">${e(`${labels.alternative}: `)}<code>${e(invocation(model, alternative, labels, fs))}</code></p>`;
    }
  } else next = `<p class="efo-muted">${e(labels.noStep)}</p>`;
  sections.push(`<section class="efo-box"><h3>${e(labels.nextStep)}</h3>${next}</section>`);

  const sourceTerms = {
    forge: term(model.language, model.sources.forge),
    sessions: term(model.language, model.sources.sessions),
  };
  const footer = `<p class="efo-muted">${e(`${labels.sources}: ${labels.forge} ${sourceTerms.forge} · ${labels.sessionSource} ${sourceTerms.sessions}`)}</p>`;
  const html = `<div class="efo"><style>${CARD_STYLE}</style>${sections.join('')}${footer}</div>`;
  return { html };
}

// ---------------------------------------------------------------------------------------------
// Envelope

const HANDLERS = Object.freeze({
  collect: (input, deps) => collectOverview(input, deps),
  'next-step': async (input) => selectNextStep(input),
  'render-html': async (input, deps) => renderCardHtml(input, deps),
});

// Runs one operation of `OVERVIEW_OPERATIONS` and returns its envelope; never throws.
// Success: `{ ok: true, operation, data }`. Failure: `{ ok: false, operation, error: { code,
// message, details } }`, with `operation` null for an unknown name. `deps` is passed through
// (`runner`, `fs`, `now`). Only `collect` touches the file system and Git, and only to read.
export async function executeOperation(operation, input = {}, deps = {}) {
  try {
    if (!OVERVIEW_OPERATIONS.includes(operation)) {
      fail('INVALID_INPUT', `unknown operation: ${operation}`);
    }
    const data = await HANDLERS[operation](input, deps);
    return { ok: true, operation, data };
  } catch (error) {
    return errorEnvelope(operation, error);
  }
}

// The failure envelope for a thrown value: an `OverviewError` keeps its code and details, anything
// else becomes `INTERNAL_ERROR` with empty details.
export function errorEnvelope(operation, error) {
  const known = error instanceof OverviewError;
  return {
    ok: false,
    operation: OVERVIEW_OPERATIONS.includes(operation) ? operation : null,
    error: {
      code: known ? error.code : 'INTERNAL_ERROR',
      message: error?.message ?? 'unexpected overview failure',
      details: known ? error.details : {},
    },
  };
}

// Process exit code for an envelope: 0 on success, 2 for `INVALID_INPUT`, 3 for `UNSAFE_PATH`,
// 1 for every other failure.
export function exitCodeFor(envelope) {
  if (envelope.ok) return 0;
  return EXIT_CODES[envelope.error.code] ?? 1;
}
