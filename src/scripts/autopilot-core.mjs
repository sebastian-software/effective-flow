// Deterministic decision core of the Automation tool `autopilot`: the core behind `autopilot.mjs`.
//
// Model judgment stays outside. A fresh scoring leaf returns 1–10 option scores; this module
// validates and classifies them, persists the run ledger and renders the pull-request appendix.
// The contract that calls it is `shared/scored-decisions.md`; the category rules are
// `docs/adr/automation-tool-category.md`.
//
// Operations (one JSON object in, one `{ ok, operation, data | error }` envelope out):
// - `decision-classify` (pure): validation, classification, tie rule, floor and budget.
// - `decision-extract` (pure, reads only): the "Decided by score" machine block of a plan file.
// - `run-init`, `decision-record`, `blocker-record`, `fit-record`, `base-move-record`,
//   `base-move-carry`, `delivery-base-record`, `plan-reviewed`, `delivery-record`,
//   `delivery-confirm`, `run-close`: the run ledger
//   `<cwd>/.effective-flow/autopilot/<run-id>/run.json`, written only through the
//   `runtime-state-guard.mjs` primitives; `cwd` must be the primary checkout (RUNTIME_STATE_ROOT).
//   `plan-reviewed` hashes the reviewed plan itself; `delivery-record` stores the archive path (or
//   an unarchived delivery) and `delivery-confirm` the verified pushed head, which after a
//   resolved delivery base must contain its merge commit (MERGE_NOT_DELIVERED). `base-move-record`
//   keeps at most one base move of an issue source's plan publication: a fitting one, or an
//   unresolved one published with its flag (never a reason in `BASE_MOVE_STOPPING_REASONS`).
//   `base-move-carry` fills the same slot on a plan pull request source with the unresolved move
//   its verified `pr-draft-classify` appendix states, short ids and the source pull request kept.
//   `delivery-base-record` keeps at most one result of the pre-delivery base step on either
//   source (`none`, `resolved`, `unresolved`, `unchecked`) and verifies a named checkout with Git:
//   it is on the recorded `branch`, a resolved conflict is exactly one merge commit
//   `[headOid, baseOid]` at the branch tip, an unresolved one left the branch at `headOid` with no
//   merge in progress.
// - `delivery-base-check` (reads only, fetches nothing): whether the fetched `origin/<baseRef>`
//   moved past the head's merge base, with `localMergeProof` for a moved base.
// - Planning claim: `run-init` on an issue source first takes the issue's shared planning claim
//   (`effective-flow-state-planning-claim-core.mjs`, workflow `autopilot`, holder the minted run id)
//   and only then creates the run directory and ledger; a held claim is ISSUE_CLAIMED with the
//   holder and a legacy Issue Buddy `pass.lock` is LEGACY_PASS_LOCK, both before anything is
//   written. The claim token is stored only in the internal ledger field `planningClaim`, which no
//   operation output and no appendix ever carries. `run-close` writes the closed ledger first and
//   only then releases the claim, for every outcome, reporting the release as `planningClaim`. A
//   plan source takes no claim. `run-close` also reports the recorded `fit`, `baseMove` and
//   `deliveryBase` (without timestamps, `null` when none was recorded).
// - `consent-check` (reads only): an open ledger whose recorded source is the given issue and whose
//   recorded visibility is `private`.
// - `run-check` (reads only): an open ledger for the run id, or RUN_NOT_OPEN.
// - `pr-appendix`: renders, sanitizes and scans the appendix, writes it beside the ledger and
//   records its SHA-256 in the ledger; it is `withheld` under a public security blocker and under
//   any `worktree-location-conflict` blocker, which `run-close` also limits to `no-pull-request`
//   or, on an issue source, `plan-pull-request-unchanged`. A `blocked` or `withheld` result and
//   every later `decision-record`, `blocker-record`, `fit-record`, `base-move-record`,
//   `base-move-carry`, `delivery-base-record`, `plan-reviewed` and `delivery-record` withdraw that
//   digest, so only a
//   render of the current ledger can be merged. `delivery-confirm` changes nothing the appendix
//   renders and keeps it. A recorded base move and a recorded delivery base each render as their
//   own appendix section.
// - `plan-copy-restore`: the one project-file write. It replaces the run's own review edit of a
//   tracked plan in the invocation checkout (`sourceRoot`) with `HEAD`'s working-tree bytes, and
//   only when every precondition holds; otherwise it reports `kept` or `not-applicable`. It never
//   overwrites the plan path (a no-clobber install, no `git restore`, so the index stays
//   unchanged) and never deletes the reviewed copy: that copy is hard-linked into the run ledger
//   directory through the runtime-state guard and reported as `retainedCopy`. A failed retain or
//   install puts the reviewed copy back without clobbering and reports `putBack`. The ledger
//   directory must be on the plan checkout's filesystem; otherwise (EXDEV) it reports
//   `retain-failed` and copies nothing. `retain-failed` also carries `retainedCopy` when the
//   moved-aside name cannot be removed after the link.
// - `appendix-merge` (reads only): replaces the one appendix block of a pull-request body or
//   appends it, for `pr`'s `Appendix:` input; it reads the run's appendix only when its SHA-256 is
//   the one `pr-appendix` recorded, and never while a security blocker stands on a repository whose
//   recorded visibility is not `private` or a `worktree-location-conflict` blocker stands at all.
// - `ledger-list` (reads only) and `ledger-prune`: `cleanup`'s inventory and removal of run
//   ledgers. A ledger is removable only when its run is closed and it produced no pull request or
//   its pull request is merged or closed, as the caller's `pr-read` stated; an unavailable forge
//   retains it. A retained plan copy (`plan-copy-<16 hex>.md`) is never deleted here: no check
//   can exclude a save through an open descriptor or an atomic replacement between the check and
//   the unlink, so any run holding one is retained as `retained-plan-copy` with the copies' paths.
//
// - Approved-plan implementation (work package 2). Sources: `issue`, `plan` (with an optional
//   `repository`) and `plan-pr` `{repository, pullRequest, headBranch, creationOid, planPath}`,
//   whose `run-init` reads the plan at the creation OID (COMMIT_NOT_FOUND unless fetched), stores
//   its `planSha256` and, when the head branch is `plan/issue-<N>` and the plan's `**Issue:** #<N>`
//   header agrees, `issue`. `run-init` on a `plan-pr` source, or a `plan` source with
//   `repository`, takes the plan's implementation claim (`implementation-claims/`, held claim:
//   IMPLEMENTATION_CLAIMED with the holder, before any write); `implementation-claim-acquire` is
//   the ledger-bound acquire of the plan-on-base issue path. `run-close` releases it for every
//   outcome. `intent-gate` (`entry`, `pre-delivery`) runs `plan-approval verify` itself and turns
//   its decision into a continue or a gate stop (GATE_STOP_KINDS), which withholds the appendix and limits
//   `run-close` to `plan-pull-request-unchanged` (plan-pr) or `no-pull-request`. `run-check`
//   returns the recorded `intentApproval`. `awaiting-approval-record` and the
//   `plan-awaiting-approval` outcome close a direct issue run whose plan awaits approval.
//   `run-close` of a `plan-pr` source writes the per-repository attempt record that
//   `attempt-order` reads for scheduled discovery.
//
// - Concept run (`shared/concept-run-rules.md`). A ledger may name its concept run in `conceptRun`
//   `{conceptRunId, package}`; `run-init` accepts no such input. `readLedger` refuses a malformed
//   one, an issue or plan pull request source and hidden mode (LEDGER_INVALID). `intent-gate` then
//   verifies the observer approval (`concept-run-approval verify`) instead of the person's and
//   records `observerApproval`, never `intentApproval`; `run-check` returns both concept fields; and
//   the ledger always counts as gated: without a forge repository, a held implementation claim and
//   an observer approval nothing is rendered or delivered. `concept-boundary` blockers and the
//   CONCEPT_RUN_SITES exist only there. A ledger without `conceptRun` takes none of these branches.
//   `run-init` sets the field itself from `conceptDispatch`, the observer's one-time dispatch
//   (`concept-run-core.mjs`), after implementation claim and dispatch receipt. `run-check` is
//   RUN_NOT_OPEN once the concept run is not open or its dispatch was closed as lost. For a stage of a
//   local run, and only for one, it adds `localStage: {checkout}`.
// - Source `concept-package`: the planning run of one work package. `package-plan-record` checks the
//   finished plan and stores its hash and the reviewer's verdict; the run closes with
//   `package-planned` or `no-pull-request` and never touches the forge. `readPackageLedger` is what
//   the observer's `package-collect` and `thread-wait` read of it.
// - Implementation thread of a concept run: `package-result-record` stores branch, verified head and
//   knowledge notes after the pre-delivery gate, and `package-implemented` closes the run without a
//   push. The gate, before it fixes the head, and the result are DECISIONS_NOT_RECORDED unless the
//   archived plan at that head records exactly the ledger's decisions with an ID
//   (`concept-decisions-core.mjs`). For that record a decision of a
//   concept run keeps `options`, every scored option with its score, and always its strongest
//   alternative; the ledger of any other run has neither. `settlePackageLedger` is the observer's one write to a package ledger: it closes the open
//   ledger of a thread that provably ended as `package-lost` and releases its implementation claim.
// - `wait-record`: what a thread of a concept run waits for and until when, in the ledger field `wait`
//   `{kind, since, until}`, which `none` and `run-close` remove. `heldSince` is the start of the run's
//   first capacity hold and is never reset; a hold after more than MAX_HOLD_MS is HOLD_LIMIT.
//   `run-close` takes `waitingFor: capacity` with `no-pull-request` in a concept run.
// - Decision mark. `needsUserDecision` (one sentence) in a decision of any run keeps its strongest
//   alternative and lists it first in the appendix; it permits nothing. A local-only record refuses
//   it.
//
// Classification: lead > 3 is `silent`, lead 1–3 `documented` with every alternative within 3
// points, lead 0 a `tie`. Tie re-scores rank only the tied options, must be pairwise distinct, and
// the highest wins as `documented`. A winning score ≤ 2 (either round), a stop option as winner and
// an exhausted budget are blockers. Escape options are never scored and never chosen.
//
// Local-only content (a decision about a local-only finding, a security blocker) is stored only as
// review-report path plus finding ID and never reaches the appendix. No `-core.mjs` module imports
// `process-runner.mjs`; the CLI injects the runner the guard uses for its git checks.

import { createHash, randomBytes } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { link, lstat, open, readdir, realpath, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import {
  APPENDIX_BEGIN,
  APPENDIX_BLOCKER_HEADINGS,
  APPENDIX_END,
  MAX_APPENDIX_BYTES,
} from './autopilot-appendix-core.mjs';
import {
  MAX_REASON_LENGTH,
  OBSERVER_VERDICTS,
  canonicalTime,
  conceptRunReferenceValid,
  executeOperation as observerApprovalOperation,
  observerApprovalLine,
  planBlocker,
} from './concept-run-approval-core.mjs';
// `concept-decisions-core.mjs` imports this module back; both use the other only inside functions.
import {
  BOOKKEEPING_SITES,
  decisionRecordMismatch,
  planTextOf,
} from './concept-decisions-core.mjs';
import {
  ConceptRunError,
  DISPATCH_ID,
  MAX_NOTES,
  MAX_NOTE_LENGTH,
  acceptingConceptRun,
  checkDispatchFor,
  conceptRunRetainsLedger,
  consumeDispatch,
  isLocalRun,
} from './concept-run-core.mjs';
import {
  BASE_MOVE_REASONS,
  BASE_MOVE_VERDICTS,
  MAX_BASE_MOVE_PATHS,
  baseMoveRepublishes,
  hasClosingKeyword,
  parsePlanBranch,
  scanEntries,
} from './plan-publication-core.mjs';
import {
  approvalViewFromText,
  executeOperation as planApprovalOperation,
  intentApprovalLine,
} from './plan-approval-core.mjs';
import {
  MAX_CONFLICTED_PATHS,
  MERGE_PROOF_UNAVAILABLE_REASONS,
  PrDeliveryGitError,
  archivePathFor,
  localMergeProof,
  parseRangeInput,
} from './pr-delivery-git-core.mjs';
import {
  O_NOFOLLOW,
  RUNTIME_STATE_DIR,
  RuntimeStateError,
  asBuffer,
  assertDirectoryChain,
  atomicWrite,
  createNoClobber,
  ensureGuardedDirectory,
  errorDetail,
  gitBaseEnv,
  guardTarget,
  guardedMkdir,
  guardedRmdir,
  guardedUnlink,
  resolveDirectory,
  resolveRuntimeRoot,
  runGit,
} from './runtime-state-guard.mjs';
import {
  LEDGER_GRACE_MS,
  LOCAL_REPOSITORY_ID_PATTERN,
  implementationClaimAcquire,
  implementationClaimRelease,
  planningClaimAcquire,
  planningClaimRelease,
  readImplementationClaimRecord,
} from './effective-flow-state-planning-claim-core.mjs';
import { readBaseBranchHeader, readIssueHeader } from './plan-lint-core.mjs';
import { StateOutcome } from './effective-flow-state-core.mjs';
import { isSafeBaseRef } from './config-resolve-core.mjs';

export const AUTOPILOT_OPERATIONS = Object.freeze([
  'run-init',
  'decision-classify',
  'decision-extract',
  'decision-record',
  'blocker-record',
  'fit-record',
  'base-move-record',
  'base-move-carry',
  'comments-dropped-record',
  'delivery-base-check',
  'delivery-base-record',
  'plan-reviewed',
  'package-plan-record',
  'package-result-record',
  'delivery-record',
  'delivery-confirm',
  'consent-check',
  'run-check',
  'pr-appendix',
  'appendix-merge',
  'plan-copy-restore',
  'run-close',
  'ledger-list',
  'ledger-prune',
  'implementation-claim-acquire',
  'intent-gate',
  'awaiting-approval-record',
  'attempt-order',
  'attempt-record',
  'wait-record',
]);

export const SCORE_MIN = 1;
export const SCORE_MAX = 10;
// "More than 3 points" read strictly on integers: a lead of 4 or more is silent.
export const SILENT_MIN_LEAD = 4;
// Alternatives within this many points of the winner are documented.
export const CLOSE_WINDOW = 3;
// A winning score at or below the floor is a blocker.
export const SCORE_FLOOR = 2;
export const DECISION_CAP = 20;
export const AUTOPILOT_DIR = `${RUNTIME_STATE_DIR}/autopilot`;
export const LEDGER_FILE = 'run.json';
export const APPENDIX_FILE = 'appendix.md';
export const LEDGER_SCHEMA_VERSION = 1;
export const MAX_STDIN_BYTES = 1024 * 1024;
const MAX_LEDGER_BYTES = 1024 * 1024;
const MAX_PLAN_BYTES = 512 * 1024;
const MAX_BODY_BYTES = 256 * 1024;

export const RUN_ID = /^ap-\d{8}T\d{6}Z-[0-9a-f]{8}$/;
// The question-site ids of `shared/scored-decisions.md`.
export const SITE_ID = /^S-[A-Z]{2,5}$/;
// The sites only a concept run decides at, always with `needsUserDecision`: an unnamed new required
// dependency (S-CRD), and a question that asks for the user's agreement and has no row or code with
// an outside effect and no site of its own (S-CRC).
export const CONCEPT_RUN_SITES = Object.freeze(['S-CRD', 'S-CRC']);
const REPOSITORY = /^[a-z0-9.-]+\/[a-z0-9_.-]+\/[a-z0-9_.-]+$/;
const FINDING_ID = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/;
const SHA256 = /^[0-9a-f]{64}$/;
// A Git object id: SHA-1 or SHA-256 repositories.
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export const VISIBILITIES = Object.freeze(['public', 'private', 'unknown']);
export const LANGUAGES = Object.freeze(['en', 'de']);
export const CLASSIFICATIONS = Object.freeze(['silent', 'documented']);
export const BLOCKER_KINDS = Object.freeze([
  'validation-red',
  'floor',
  'duplicate-rescore',
  'scoring-failure',
  'unknown-question',
  'stop-option',
  'clarity-gate',
  'decision-cap',
  'plan-not-approved',
  'security',
  'appendix-scan',
  'post-branch-failure',
  // A worktree path that an instruction in the run's loaded context forbids, with no machine-level
  // base declared (`shared/worktree-conflict-stop.md`). It carries no summary, withholds the
  // appendix and closes without publishing.
  'worktree-location-conflict',
  // A `blocker` row of the question-site table; it always carries that row's `site`.
  'site-blocker',
  // The gate stops of an approved-plan implementation (`intent-gate`, `implementation-claim-
  // acquire`): intent approval not `approved` (with the verify `approvalState` and, when the
  // helper named one, `approvalBlocker`), a plan pull request head that moved past the recorded
  // creation OID, a view digest that changed after the entry gate, and a plan another run on this
  // machine holds the implementation claim of. Each writes nothing to the forge: see GATE_STOP_KINDS.
  'intent-not-approved',
  'moved-head',
  'material-change',
  'implementation-claimed',
  // A package of a concept run that cannot be done within the approved concept or its effect limits
  // (`shared/concept-run-rules.md`). It needs no site and is refused without `conceptRun`.
  'concept-boundary',
]);
export const CONCEPT_BOUNDARY = 'concept-boundary';
// The blocker kinds that end a run without any forge write: no appendix is rendered or merged, and
// `run-close` accepts only `plan-pull-request-unchanged` on a plan pull request source (its own
// number) or `no-pull-request` on any other source.
export const GATE_STOP_KINDS = Object.freeze([
  'intent-not-approved',
  'moved-head',
  'material-change',
  'implementation-claimed',
  'concept-boundary',
]);
// The `plan-approval.mjs verify` states and the ones that stop a gate.
export const APPROVAL_STATES = Object.freeze(['approved', 'absent', 'stale', 'invalid', 'blocked']);
export const APPROVAL_SOURCES = Object.freeze(['receipt', 'native-review', 'approval-comment']);
export const INTENT_GATES = Object.freeze(['entry', 'pre-delivery']);
// The source kinds a ledger records: an issue, a plan file, a verified plan pull request, or a work
// package of a concept run to plan.
export const SOURCE_KINDS = Object.freeze(['issue', 'plan', 'plan-pr', 'concept-package']);
// The per-repository attempt record of plan pull request runs, outside the run directories.
export const ATTEMPTS_DIR = `${RUNTIME_STATE_DIR}/autopilot-attempts`;
// `material-change` is the gate stop a rerun of the same head would repeat, `delivered` the pushed
// head of a delivered run, `preflight-stop` a plan pull request preflight or `run-init` that ended
// before any run or a failed scheduled-walk step, and `not-plan-only` a scheduled-walk entry whose
// draft classification was not `plan-only` (both through `attempt-record`).
export const ATTEMPT_RESULTS = Object.freeze([
  'delivered',
  'gate-stop',
  'material-change',
  'non-gate-blocker',
  'not-plan-only',
  'preflight-stop',
  'closed',
]);
// The results whose head `attempt-order` skips until it moves; every other result only moves the
// head back by its attempt time.
export const ATTEMPT_SKIP_RESULTS = Object.freeze([
  'non-gate-blocker',
  'material-change',
  'delivered',
]);
// The results `attempt-record` writes; it never replaces a skip result of the same head.
export const ATTEMPT_RECORD_RESULTS = Object.freeze(['preflight-stop', 'not-plan-only']);
export const MAX_ATTEMPTS = 256;
export const MAX_ATTEMPT_CANDIDATES = 256;
// The attempt record's exclusive lock: tries and delay before a write reports `LOCKED`, and the
// age past which a lock left by an interrupted write is removed (a write holds it for a few guarded
// git calls, so the waiter allows about two seconds; no caller is latency-sensitive).
export const ATTEMPTS_LOCK_TRIES = 20;
export const ATTEMPTS_LOCK_RETRY_MS = 100;
export const ATTEMPTS_LOCK_STALE_MS = 10 * 60 * 1000;
// The blocker kinds that always name the question site they arose at.
export const SITE_REQUIRED_KINDS = Object.freeze(['site-blocker']);
// The blocker kind whose ledger entry is `{kind, recordedAt}` and nothing else: no summary, no
// site, no local-only reference. Its computed path and the forbidding instruction stay in the
// local report, so nothing of it can reach an appendix or a forge.
export const WORKTREE_LOCATION_CONFLICT = 'worktree-location-conflict';
// The outcomes a run holding a worktree-location-conflict blocker closes with: nothing published,
// or on an issue source the plan pull request it left as it was.
export const WORKTREE_LOCATION_CONFLICT_OUTCOMES = Object.freeze([
  'plan-pull-request-unchanged',
  'no-pull-request',
]);
// The pull-request states `cleanup` passes to `ledger-prune`: `pr-read`'s `state` (`open`,
// `closed`, `merged`), or `unavailable` when the forge could not be read.
export const PULL_REQUEST_STATES = Object.freeze(['open', 'closed', 'merged', 'unavailable']);
// At most this many runs per `ledger-prune` call.
export const MAX_PRUNE_RUNS = 64;
export const RUN_OUTCOMES = Object.freeze([
  'pull-request',
  'plan-only-pull-request',
  'appendix-update',
  // A plan pull request whose appendix a blocker left unchanged: on an issue source a public
  // security blocker, a worktree location conflict, a blocked appendix or a failed appendix-only
  // update; on a plan source a rerun whose update of the verified draft failed. Its appendix
  // stayed as it was, and the ledger records that pull request so `cleanup` keeps it while the
  // pull request is open.
  'plan-pull-request-unchanged',
  'no-pull-request',
  // An issue source whose plan pull request awaits intent approval: the run made its appendix-only
  // update with the `awaiting-approval-record` note and implements nothing; the report names the
  // re-entry `autopilot --plan-pr <N>`.
  'plan-awaiting-approval',
  // A concept-package source whose plan `package-plan-record` recorded, without a pull request. That
  // source closes only with this outcome or `no-pull-request`.
  'package-planned',
  // The implementation of a concept run's package whose branch and head `package-result-record`
  // recorded. A plan source with a dispatch closes only with this outcome or `no-pull-request`.
  'package-implemented',
  // Written by `settlePackageLedger` for a thread that ended without closing its ledger; `run-close`
  // refuses it.
  'package-lost',
]);
// What a thread of a concept run waits for, `none` ending a wait. A recorded wait ends WAIT_RESERVE_MS
// after its stated length, so a thread that is just waking does not look ended.
const STORED_WAIT_KINDS = Object.freeze(['gate', 'capacity']);
export const WAIT_KINDS = Object.freeze([...STORED_WAIT_KINDS, 'none']);
export const MAX_WAIT_MINUTES = 120;
export const WAIT_RESERVE_MS = 10 * 60 * 1000;
// The time after the first capacity hold of a run in which a further one may start.
export const MAX_HOLD_MS = 12 * 60 * 60 * 1000;
// Why a concept run's thread closed without a pull request when no blocker stopped it.
export const WAITING_FOR = Object.freeze(['capacity']);
const PACKAGE_OUTCOMES = Object.freeze(['package-planned', 'no-pull-request']);
const IMPLEMENTATION_OUTCOMES = Object.freeze(['package-implemented', 'no-pull-request']);
// The outcomes that name no pull request.
const LOCAL_OUTCOMES = Object.freeze([
  'package-planned',
  'package-implemented',
  'package-lost',
  'no-pull-request',
]);

export const LIMITS = Object.freeze({
  question: 300,
  label: 120,
  reason: 300,
  summary: 500,
  options: 12,
  sources: 20,
  path: 512,
});

// The machine block a planning sub-run writes under the plan's assumptions section.
export const MACHINE_BLOCK_BEGIN = '<!-- effective-flow-scored-decisions:begin v1 -->';
export const MACHINE_BLOCK_END = '<!-- effective-flow-scored-decisions:end -->';
const ASSUMPTION_HEADINGS = Object.freeze([
  '## Assumptions and open points',
  '## Annahmen und offene Punkte',
]);

// The appendix markers live in `autopilot-appendix-core.mjs`, which the reading side shares; they
// stay exported here for existing importers.
export { APPENDIX_BEGIN, APPENDIX_END };

export class AutopilotError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'AutopilotError';
    this.code = code;
    this.details = details;
  }
}

function fail(code, message, details) {
  throw new AutopilotError(code, message, details);
}

function invalid(message) {
  fail('INVALID_INPUT', message);
}

// ---------------------------------------------------------------------------------------------
// Input validation

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function closed(value, required, optional, label) {
  if (!isObject(value)) invalid(`${label} must be a JSON object`);
  for (const key of required) {
    if (!Object.hasOwn(value, key)) invalid(`${label}.${key} is required`);
  }
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) {
      invalid(`${label}.${key} is not allowed`);
    }
  }
  return value;
}

function text(value, label, max) {
  if (typeof value !== 'string' || value.trim() === '')
    invalid(`${label} must be a non-empty string`);
  if (value.length > max) invalid(`${label} exceeds ${max} characters`);
  return value;
}

function oneOf(value, values, label) {
  if (!values.includes(value)) invalid(`${label} must be one of ${values.join(', ')}`);
  return value;
}

function positiveInteger(value, label) {
  if (!Number.isSafeInteger(value) || value < 1) invalid(`${label} must be a positive integer`);
  return value;
}

function labelList(value, label, { allowEmpty = true } = {}) {
  if (!Array.isArray(value)) invalid(`${label} must be an array of option labels`);
  if (!allowEmpty && value.length === 0) invalid(`${label} must not be empty`);
  if (value.length > LIMITS.options) invalid(`${label} exceeds ${LIMITS.options} options`);
  const seen = new Set();
  for (const [index, entry] of value.entries()) {
    text(entry, `${label}[${index}]`, LIMITS.label);
    if (seen.has(entry)) invalid(`${label} repeats "${entry}"`);
    seen.add(entry);
  }
  return value;
}

// Characters a path may not carry: C0/C1 controls, line and paragraph separators, and the
// backtick that would close the appendix's inline code span.
const UNSAFE_PATH_CHARACTER = /[\u0000-\u001f\u007f-\u009f\u2028\u2029`]/;

// A repository-relative POSIX path: never absolute, never with a `..` segment, never with a
// control character or a backtick.
function relativePath(value, label) {
  text(value, label, LIMITS.path);
  if (UNSAFE_PATH_CHARACTER.test(value))
    invalid(`${label} carries a control character or backtick`);
  if (
    path.posix.isAbsolute(value) ||
    /^[A-Za-z]:/.test(value) ||
    value.includes('\\') ||
    value.split('/').some((part) => part === '..' || part === '.' || part === '')
  ) {
    invalid(`${label} must be a repository-relative path`);
  }
  return value;
}

function requireRunId(value) {
  if (typeof value !== 'string' || !RUN_ID.test(value)) invalid('runId is not an autopilot run id');
  return value;
}

function localOnlyReference(value, label) {
  closed(value, ['reportPath', 'findingId'], [], label);
  text(value.reportPath, `${label}.reportPath`, LIMITS.path);
  if (typeof value.findingId !== 'string' || !FINDING_ID.test(value.findingId)) {
    invalid(`${label}.findingId is not a finding ID`);
  }
  return { reportPath: value.reportPath, findingId: value.findingId };
}

// ---------------------------------------------------------------------------------------------
// Classification

function scoreList(value, label, expected) {
  if (!Array.isArray(value)) invalid(`${label} must be an array`);
  const byLabel = new Map();
  for (const [index, entry] of value.entries()) {
    const where = `${label}[${index}]`;
    closed(entry, ['label', 'score', 'reason'], [], where);
    text(entry.label, `${where}.label`, LIMITS.label);
    if (!Number.isInteger(entry.score) || entry.score < SCORE_MIN || entry.score > SCORE_MAX) {
      fail('INVALID_SCORE', `${where}.score must be an integer from ${SCORE_MIN} to ${SCORE_MAX}`, {
        label: entry.label,
      });
    }
    text(entry.reason, `${where}.reason`, LIMITS.reason);
    if (byLabel.has(entry.label)) {
      fail('INVALID_SCORE', `${label} scores "${entry.label}" twice`, { label: entry.label });
    }
    byLabel.set(entry.label, { label: entry.label, score: entry.score, reason: entry.reason });
  }
  for (const entry of byLabel.keys()) {
    if (!expected.includes(entry)) {
      fail('INVALID_SCORE', `${label} scores "${entry}", which is not a scorable option here`, {
        label: entry,
      });
    }
  }
  for (const entry of expected) {
    if (!byLabel.has(entry)) {
      fail('INVALID_SCORE', `${label} has no score for "${entry}"`, { label: entry });
    }
  }
  return expected.map((entry) => byLabel.get(entry));
}

function byScore(left, right) {
  return right.score - left.score;
}

function blocker(reason, budgetRemaining, extra = {}) {
  return { outcome: 'blocker', blocker: reason, budgetRemaining, ...extra };
}

// The question record a scoring round classifies. `options` lists every option in its order,
// `escape` the never-scored escape options ("Decide later", "Abort"), `stop` the options whose
// choice is itself a stop. `needsUserDecision` is the mark: one sentence that says why the user must
// still decide. `budgetRemaining` is the run's remaining scored-decision budget.
const DECISION_KEYS = ['site', 'question', 'options', 'scores'];
const DECISION_OPTIONAL = ['escape', 'stop', 'tieScores', 'needsUserDecision'];

function normalizeDecision(input, label) {
  closed(input, DECISION_KEYS, DECISION_OPTIONAL, label);
  if (typeof input.site !== 'string' || !SITE_ID.test(input.site)) {
    invalid(`${label}.site is not a question-site id`);
  }
  text(input.question, `${label}.question`, LIMITS.question);
  if (input.needsUserDecision !== undefined) {
    text(input.needsUserDecision, `${label}.needsUserDecision`, LIMITS.reason);
  }
  const options = labelList(input.options, `${label}.options`, { allowEmpty: false });
  const escape = labelList(input.escape ?? [], `${label}.escape`);
  const stop = labelList(input.stop ?? [], `${label}.stop`);
  for (const entry of [...escape, ...stop]) {
    if (!options.includes(entry)) invalid(`${label} names "${entry}", which is not an option`);
  }
  if (stop.some((entry) => escape.includes(entry))) {
    invalid(`${label} lists an option as both escape and stop`);
  }
  const scorable = options.filter((entry) => !escape.includes(entry));
  if (scorable.length === 0) invalid(`${label} has no scorable option`);
  for (const entry of Array.isArray(input.scores) ? input.scores : []) {
    if (isObject(entry) && escape.includes(entry.label)) {
      fail('ESCAPE_SCORED', `${label} scores the escape option "${entry.label}"`, {
        label: entry.label,
      });
    }
  }
  return {
    site: input.site,
    question: input.question,
    options,
    escape,
    stop,
    scorable,
    scores: input.scores,
    tieScores: input.tieScores,
    needsUserDecision: input.needsUserDecision,
  };
}

function requireBudget(value) {
  if (!Number.isInteger(value) || value < 0 || value > DECISION_CAP) {
    invalid(`budgetRemaining must be an integer from 0 to ${DECISION_CAP}`);
  }
  return value;
}

// Classifies one question's scores. Returns `{ outcome: 'decided', classification, winner,
// alternatives, tieResolved, budgetRemaining }`, `{ outcome: 'tie', tied, budgetRemaining }` when a
// re-score is owed, or `{ outcome: 'blocker', blocker, budgetRemaining }`. A malformed score set is
// an error (INVALID_SCORE, ESCAPE_SCORED, DUPLICATE_RESCORE), which the procedure retries once.
// `keepOptions`, for a concept run, adds `options` (`{ label, score, rescore? }`, the winner first, then
// the strongest alternatives) and keeps the strongest alternative of a clear decision.
export function classifyDecision(input, budgetRemaining, { keepOptions = false } = {}) {
  const decision = normalizeDecision(input, 'decision');
  requireBudget(budgetRemaining);
  if (budgetRemaining === 0) return blocker('decision-cap', 0);
  const first = scoreList(decision.scores, 'scores', decision.scorable).sort(byScore);
  const top = first[0].score;
  if (top <= SCORE_FLOOR) return blocker('floor', budgetRemaining, { scores: first });
  const tied = first.filter((entry) => entry.score === top);

  let winner;
  let alternatives;
  let tieResolved = false;
  let rescores = null;
  if (tied.length > 1) {
    if (decision.tieScores === undefined) {
      return {
        outcome: 'tie',
        tied: tied.map((entry) => entry.label),
        scores: first,
        budgetRemaining,
      };
    }
    const tiedLabels = tied.map((entry) => entry.label);
    rescores = scoreList(decision.tieScores, 'tieScores', tiedLabels).sort(byScore);
    const distinct = new Set(rescores.map((entry) => entry.score));
    if (distinct.size !== rescores.length) {
      fail('DUPLICATE_RESCORE', 'tie re-scores must be pairwise distinct', {
        scores: rescores.map(({ label, score }) => ({ label, score })),
      });
    }
    if (rescores[0].score <= SCORE_FLOOR) {
      return blocker('floor', budgetRemaining, { scores: first, tieScores: rescores });
    }
    const rescoreOf = new Map(rescores.map((entry) => [entry.label, entry]));
    winner = { ...first.find((entry) => entry.label === rescores[0].label) };
    winner.rescore = rescores[0].score;
    winner.rescoreReason = rescores[0].reason;
    alternatives = first
      .filter((entry) => entry.label !== winner.label && entry.score >= top - CLOSE_WINDOW)
      .map((entry) => {
        const rescore = rescoreOf.get(entry.label);
        return rescore
          ? { ...entry, rescore: rescore.score, rescoreReason: rescore.reason }
          : { ...entry };
      })
      .sort(
        (left, right) => right.score - left.score || (right.rescore ?? 0) - (left.rescore ?? 0),
      );
    tieResolved = true;
  } else {
    if (decision.tieScores !== undefined) {
      invalid('tieScores are only allowed when the first round ties');
    }
    winner = { ...first[0] };
    alternatives = first
      .slice(1)
      .filter((entry) => entry.score >= top - CLOSE_WINDOW)
      .map((entry) => ({ ...entry }));
  }
  if (decision.stop.includes(winner.label)) {
    return blocker('stop-option', budgetRemaining, { winner });
  }
  const lead = first.length === 1 ? null : top - (first[1]?.score ?? 0);
  const classification =
    !tieResolved && (lead === null || lead >= SILENT_MIN_LEAD) ? 'silent' : 'documented';
  const marked = decision.needsUserDecision !== undefined;
  // A marked decision, and every one of a concept run, keeps its strongest alternative even when its
  // lead was clear.
  const silentAlternatives =
    marked || keepOptions ? first.slice(1, 2).map((entry) => ({ ...entry })) : [];
  const rescored = new Map((rescores ?? []).map(({ label, score }) => [label, score]));
  const options = [winner, ...first.filter(({ label }) => label !== winner.label)]
    .map(({ label, score }) => ({
      label,
      score,
      ...(rescored.has(label) ? { rescore: rescored.get(label) } : {}),
    }))
    .sort((left, right) => right.score - left.score || (right.rescore ?? 0) - (left.rescore ?? 0));
  return {
    outcome: 'decided',
    classification,
    tieResolved,
    lead: tieResolved ? 0 : lead,
    winner,
    alternatives: classification === 'silent' ? silentAlternatives : alternatives,
    ...(keepOptions ? { options } : {}),
    ...(marked ? { needsUserDecision: decision.needsUserDecision } : {}),
    budgetRemaining: budgetRemaining - 1,
  };
}

function classifyOperation(input) {
  closed(input, ['decision', 'budgetRemaining'], [], 'input');
  return classifyDecision(input.decision, input.budgetRemaining);
}

// ---------------------------------------------------------------------------------------------
// Machine block extraction

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function readBoundedRegular(target, max, label) {
  let handle;
  try {
    handle = await open(target, fsConstants.O_RDONLY | O_NOFOLLOW);
  } catch (error) {
    if (error?.code === 'ENOENT') fail('NOT_FOUND', `${label} does not exist`);
    fail('UNSAFE_TARGET', `cannot open ${label}: ${error?.code ?? error?.message}`);
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) fail('UNSAFE_TARGET', `${label} is not a regular file`);
    if (info.size > max) fail('INPUT_TOO_LARGE', `${label} exceeds ${max} bytes`);
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

function blockInvalid(message, details) {
  fail('MACHINE_BLOCK_INVALID', message, details);
}

// The indices of prose lines (outside every fence and not a fence line), and whether a fence is
// still open at the end of the text.
function outsideFences(lines) {
  const result = [];
  let fence = null;
  for (const [index, line] of lines.entries()) {
    const match = line.match(/^[ \t]*(`{3,}|~{3,})/);
    if (match) {
      if (fence === null) fence = match[1];
      else if (
        match[1][0] === fence[0] &&
        match[1].length >= fence.length &&
        line.trim() === match[1]
      ) {
        fence = null;
        continue;
      }
    }
    if (fence === null && !match) result.push(index);
  }
  return { prose: new Set(result), openAtEnd: fence !== null };
}

// Parses the one marker-delimited "Decided by score" block of a plan text. No marker at all is
// `absent`; anything else that is not exactly one well-formed block inside the assumptions
// section, holding one JSON array of valid decision records, is MACHINE_BLOCK_INVALID. A fence
// left open at the end of the text that hides marker-shaped lines is MACHINE_BLOCK_INVALID too,
// so an unterminated fence cannot swallow the block and turn it into `absent`. `keepOptions` is that of
// `classifyDecision`.
export function extractDecisions(planText, { keepOptions = false } = {}) {
  const lines = planText.replace(/\r\n/g, '\n').split('\n');
  const { prose, openAtEnd } = outsideFences(lines);
  const begins = [];
  const ends = [];
  let fencedMarkers = 0;
  for (const [index, line] of lines.entries()) {
    if (line.includes('effective-flow-scored-decisions:') && !prose.has(index)) {
      fencedMarkers += 1;
      continue;
    }
    if (line.trim() === MACHINE_BLOCK_BEGIN) begins.push(index);
    else if (line.trim() === MACHINE_BLOCK_END) ends.push(index);
    else if (line.includes('effective-flow-scored-decisions:')) {
      blockInvalid(`line ${index + 1} carries a malformed machine-block marker`);
    }
  }
  if (openAtEnd && fencedMarkers > 0) {
    blockInvalid(
      'a code fence is still open at the end of the plan and hides machine-block markers',
    );
  }
  if (begins.length === 0 && ends.length === 0) return { status: 'absent', records: [] };
  if (begins.length !== 1 || ends.length !== 1 || ends[0] < begins[0]) {
    blockInvalid('the plan must hold exactly one begin and one end marker, in that order');
  }
  const heading = lines.findLastIndex(
    (line, index) => index < begins[0] && prose.has(index) && /^## /.test(line),
  );
  const nextHeading = lines.findIndex(
    (line, index) => index > begins[0] && prose.has(index) && /^## /.test(line),
  );
  if (heading === -1 || !ASSUMPTION_HEADINGS.includes(lines[heading].trim())) {
    blockInvalid('the machine block must sit in the assumptions and open points section');
  }
  if (nextHeading !== -1 && nextHeading < ends[0]) {
    blockInvalid('the machine block must end inside the assumptions and open points section');
  }
  const inner = lines
    .slice(begins[0] + 1, ends[0])
    .join('\n')
    .trim();
  const fenced = inner.match(/^```json\n([\s\S]*)\n```$/);
  if (!fenced) blockInvalid('the machine block must hold exactly one ```json fence');
  let parsed;
  try {
    parsed = JSON.parse(fenced[1]);
  } catch {
    blockInvalid('the machine block is not valid JSON');
  }
  if (!Array.isArray(parsed)) blockInvalid('the machine block must hold a JSON array');
  if (parsed.length > DECISION_CAP) {
    blockInvalid(`the machine block holds more than ${DECISION_CAP} decisions`);
  }
  const records = parsed.map((entry, index) => {
    try {
      const { budgetRemaining: _unused, ...result } = classifyDecision(entry, DECISION_CAP, {
        keepOptions,
      });
      if (result.outcome === 'tie') {
        fail('TIE_UNRESOLVED', `record ${index} ties and carries no tie re-scores`);
      }
      // Only applied decisions belong in the block; a blocker is an open point, never a record.
      if (result.outcome === 'blocker') {
        fail('NOT_APPLIED', `record ${index} classifies as blocker ${result.blocker}`);
      }
      return { record: entry, result };
    } catch (error) {
      if (error instanceof AutopilotError) {
        blockInvalid(`record ${index} is invalid: ${error.message}`, { index, code: error.code });
      }
      throw error;
    }
  });
  return { status: 'valid', records };
}

async function extractOperation(input) {
  closed(input, [], ['planPath', 'text'], 'input');
  if ((input.planPath === undefined) === (input.text === undefined)) {
    invalid('exactly one of planPath and text is required');
  }
  let bytes;
  if (input.planPath !== undefined) {
    text(input.planPath, 'planPath', LIMITS.path);
    if (!path.isAbsolute(input.planPath)) invalid('planPath must be absolute');
    bytes = await readBoundedRegular(input.planPath, MAX_PLAN_BYTES, 'planPath');
  } else {
    if (typeof input.text !== 'string') invalid('text must be a string');
    bytes = Buffer.from(input.text, 'utf8');
    if (bytes.length > MAX_PLAN_BYTES)
      fail('INPUT_TOO_LARGE', `text exceeds ${MAX_PLAN_BYTES} bytes`);
  }
  let planText;
  try {
    planText = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    fail('INVALID_CONTENT', 'the plan is not valid UTF-8');
  }
  return { sha256: sha256(bytes), ...extractDecisions(planText) };
}

// ---------------------------------------------------------------------------------------------
// Ledger

function context(deps) {
  return { runner: deps.runner, env: gitBaseEnv(deps.env ?? process.env) };
}

function requireRunner(deps) {
  if (typeof deps.runner !== 'function') fail('INTERNAL', 'no process runner injected');
}

async function rootContext(input, deps) {
  requireRunner(deps);
  if (typeof input.cwd !== 'string' || !path.isAbsolute(input.cwd)) {
    invalid('cwd must be an absolute path');
  }
  const ctx = context(deps);
  await resolveRuntimeRoot(ctx, input.cwd);
  return ctx;
}

function runDirectory(ctx, runId) {
  return path.join(ctx.cwd, AUTOPILOT_DIR, runId);
}

function timestamp(deps) {
  return new Date((deps.now ?? Date.now)()).toISOString();
}

function mintRunId(deps) {
  const iso = timestamp(deps);
  const compact = `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`;
  const suffix = (deps.randomHex ?? (() => randomBytes(4).toString('hex')))();
  return `ap-${compact}-${suffix}`;
}

async function readLedger(ctx, runId) {
  const directory = runDirectory(ctx, runId);
  const present = await assertDirectoryChain(ctx.cwd, directory, { allowMissing: true });
  if (!present) return null;
  const target = path.join(directory, LEDGER_FILE);
  let bytes;
  try {
    bytes = await readBoundedRegular(target, MAX_LEDGER_BYTES, 'the run ledger');
  } catch (error) {
    if (error instanceof AutopilotError && error.code === 'NOT_FOUND') return null;
    throw error;
  }
  let ledger;
  try {
    ledger = JSON.parse(bytes.toString('utf8'));
  } catch {
    fail('LEDGER_INVALID', 'the run ledger is not valid JSON');
  }
  if (
    !isObject(ledger) ||
    ledger.schemaVersion !== LEDGER_SCHEMA_VERSION ||
    ledger.runId !== runId ||
    (Object.hasOwn(ledger, 'delegationRoute') &&
      !['native', 't3-delegate'].includes(ledger.delegationRoute)) ||
    !Array.isArray(ledger.decisions) ||
    !Array.isArray(ledger.blockers)
  ) {
    fail('LEDGER_INVALID', 'the run ledger does not match its schema');
  }
  const concept =
    ledger.source?.kind === 'concept-package' ||
    ['conceptRun', 'conceptDispatch'].some((key) => Object.hasOwn(ledger, key));
  if (concept && !conceptRunLedgerValid(ledger)) {
    fail('LEDGER_INVALID', 'the run ledger names a concept run it cannot belong to');
  }
  if (!waitFieldsValid(ledger)) {
    fail('LEDGER_INVALID', 'the run ledger holds a malformed wait');
  }
  return ledger;
}

// The optional wait fields of a ledger, which only a concept run has.
function waitFieldsValid({ conceptRun, outcome, wait, heldSince, waitingFor }) {
  if ([wait, heldSince, waitingFor].every((value) => value === undefined)) return true;
  return (
    conceptRun !== undefined &&
    (wait === undefined ||
      (isObject(wait) &&
        STORED_WAIT_KINDS.includes(wait.kind) &&
        canonicalTime(wait.since) &&
        canonicalTime(wait.until))) &&
    (heldSince === undefined || canonicalTime(heldSince)) &&
    (waitingFor === undefined ||
      (WAITING_FOR.includes(waitingFor) && outcome === 'no-pull-request'))
  );
}

// Whether a ledger with `conceptRun` names it well and can belong to one: never an issue or plan
// pull request source and never hidden mode, whose repository identity is no forge repository. A
// missing repository is no schema error; such a run is only never delivered (`conceptRunHeld`). A
// concept-package source always has its dispatch.
function conceptRunLedgerValid({ conceptRun, conceptDispatch, source }) {
  return (
    conceptRunReferenceValid(conceptRun) &&
    isObject(source) &&
    !['issue', 'plan-pr'].includes(source.kind) &&
    (source.repository === undefined ||
      (typeof source.repository === 'string' && REPOSITORY.test(source.repository))) &&
    (conceptDispatch === undefined
      ? source.kind !== 'concept-package'
      : isObject(conceptDispatch) &&
        Object.keys(conceptDispatch).length === 2 &&
        typeof conceptDispatch.dispatchId === 'string' &&
        DISPATCH_ID.test(conceptDispatch.dispatchId) &&
        typeof conceptDispatch.checkout === 'string' &&
        path.isAbsolute(conceptDispatch.checkout))
  );
}

async function openLedger(ctx, runId) {
  const ledger = await readLedger(ctx, runId);
  if (ledger === null) fail('RUN_NOT_FOUND', `no ledger for run ${runId}`);
  if (ledger.status !== 'open') fail('RUN_CLOSED', `run ${runId} is closed`);
  return ledger;
}

async function writeLedger(ctx, ledger) {
  const target = path.join(runDirectory(ctx, ledger.runId), LEDGER_FILE);
  await atomicWrite(ctx, target, `${JSON.stringify(ledger, null, 2)}\n`);
}

function usedBudget(ledger) {
  return ledger.decisions.length;
}

function requireSource(value) {
  if (!isObject(value)) invalid('source must be a JSON object');
  if (value.kind === 'issue') {
    closed(value, ['kind', 'issue', 'repository'], [], 'source');
    positiveInteger(value.issue, 'source.issue');
    if (typeof value.repository !== 'string' || !REPOSITORY.test(value.repository)) {
      invalid('source.repository must be <host>/<owner>/<name> in lower case');
    }
    return { kind: 'issue', issue: value.issue, repository: value.repository };
  }
  if (value.kind === 'plan') {
    closed(value, ['kind', 'planPath', 'planSha256'], ['repository'], 'source');
    relativePath(value.planPath, 'source.planPath');
    if (!value.planPath.endsWith('.md')) invalid('source.planPath must name a Markdown plan');
    if (typeof value.planSha256 !== 'string' || !SHA256.test(value.planSha256)) {
      invalid('source.planSha256 must be a lowercase SHA-256 hex digest');
    }
    // With `repository` (the forge identity, or the hidden-mode local repository root ID) the run
    // takes the plan's implementation claim; without it, as before, none.
    if (
      value.repository !== undefined &&
      (typeof value.repository !== 'string' ||
        !(REPOSITORY.test(value.repository) || LOCAL_REPOSITORY_ID_PATTERN.test(value.repository)))
    ) {
      invalid('source.repository must be <host>/<owner>/<name> in lower case or local:<32 hex>');
    }
    return {
      kind: 'plan',
      planPath: value.planPath,
      planSha256: value.planSha256,
      ...(value.repository === undefined ? {} : { repository: value.repository }),
    };
  }
  if (value.kind === 'plan-pr') {
    closed(
      value,
      ['kind', 'repository', 'pullRequest', 'headBranch', 'creationOid', 'planPath'],
      [],
      'source',
    );
    if (typeof value.repository !== 'string' || !REPOSITORY.test(value.repository)) {
      invalid('source.repository must be <host>/<owner>/<name> in lower case');
    }
    positiveInteger(value.pullRequest, 'source.pullRequest');
    if (!isSafeBaseRef(value.headBranch)) invalid('source.headBranch must be a safe branch name');
    objectId(value.creationOid, 'source.creationOid');
    relativePath(value.planPath, 'source.planPath');
    if (!value.planPath.endsWith('.md')) invalid('source.planPath must name a Markdown plan');
    return {
      kind: 'plan-pr',
      repository: value.repository,
      pullRequest: value.pullRequest,
      headBranch: value.headBranch,
      creationOid: value.creationOid,
      planPath: value.planPath,
    };
  }
  if (value.kind === 'concept-package') {
    closed(value, ['kind', 'repository'], [], 'source');
    if (typeof value.repository !== 'string' || !REPOSITORY.test(value.repository)) {
      invalid('source.repository must be <host>/<owner>/<name> in lower case');
    }
    return { kind: 'concept-package', repository: value.repository };
  }
  invalid('source.kind must be issue, plan, plan-pr or concept-package');
}

// The `conceptDispatch` of a `run-init`, or null. A concept-package source always needs one; of the
// other sources only a plan of a forge repository takes one.
function requireConceptDispatch(value, source) {
  if (value === undefined) {
    if (source.kind === 'concept-package')
      invalid('a concept-package source needs conceptDispatch');
    return null;
  }
  if (!['concept-package', 'plan'].includes(source.kind)) {
    invalid('conceptDispatch belongs to a concept-package or plan source');
  }
  if (source.repository === undefined || !REPOSITORY.test(source.repository)) {
    invalid('conceptDispatch needs a source with a forge repository');
  }
  closed(value, ['conceptRunId', 'package', 'dispatchId', 'checkout'], [], 'conceptDispatch');
  const { conceptRunId, package: number, dispatchId, checkout } = value;
  if (!conceptRunReferenceValid({ conceptRunId, package: number })) {
    invalid('conceptDispatch names no concept run and package');
  }
  if (typeof dispatchId !== 'string' || !DISPATCH_ID.test(dispatchId)) {
    invalid('conceptDispatch.dispatchId is not a dispatch ID');
  }
  requireAbsoluteSourceRoot(checkout, 'conceptDispatch.checkout');
  return { conceptRunId, package: number, dispatchId, checkout };
}

const conceptRunDeps = ({ runner, now }) => ({ runner, now });

// The record of the concept run a ledger names, or RUN_NOT_OPEN when that run is closed, missing or
// unreadable, or closed the ledger's dispatch as lost.
async function requireConceptRun(ctx, { runId, conceptRun, conceptDispatch }, deps) {
  let record = null;
  try {
    record = await acceptingConceptRun(
      { runtimeRoot: ctx.cwd, conceptRun, conceptDispatch },
      conceptRunDeps(deps),
    );
  } catch (error) {
    if (!(error instanceof ConceptRunError || error instanceof RuntimeStateError)) throw error;
  }
  if (record === null) fail('RUN_NOT_OPEN', `the concept run of run ${runId} no longer accepts it`);
  return record;
}

// The source kinds whose ledger carries a plan path: a plan file or a plan pull request.
function planBearing(source) {
  return source?.kind === 'plan' || source?.kind === 'plan-pr';
}

// The implementation-claim target of a repository identity: the forge identity
// `<host>/<owner>/<name>` or the hidden-mode local repository root ID.
function implementationTargetOf(repository) {
  if (LOCAL_REPOSITORY_ID_PATTERN.test(repository)) return { kind: 'local', id: repository };
  const [host, owner, name] = repository.split('/');
  return { kind: 'forge', host, owner, repository: name };
}

// A plan pull request source at `run-init`: the plan as committed at the creation OID, which must
// be present in the repository (the preflight fetched the head). Returns `{planSha256, issue}`:
// `issue` is the issue number only when the head branch is a plan branch
// `<branchPrefix>/plan/issue-<N>` (`plan/issue-<N>` for an empty prefix, `parsePlanBranch`) and the
// plan's own `**Issue:** #<N>` header (plan-lint's `readIssueHeader`) names the same N, else null.
async function planPullRequestFacts(ctx, source) {
  const present = await runGit(ctx, ctx.cwd, ['cat-file', '-e', `${source.creationOid}^{commit}`]);
  if (present?.error) fail('GIT_FAILED', 'git cat-file failed');
  if (present?.status !== 0) {
    fail('COMMIT_NOT_FOUND', 'source.creationOid is not present in the repository; fetch the head');
  }
  const blob = await runGit(ctx, ctx.cwd, [
    'cat-file',
    'blob',
    `${source.creationOid}:${source.planPath}`,
  ]);
  if (blob?.error) fail('GIT_FAILED', 'git cat-file failed');
  if (blob?.status !== 0) fail('NOT_FOUND', 'source.planPath is not a file at source.creationOid');
  const bytes = asBuffer(blob.stdout);
  if (bytes.length > MAX_PLAN_BYTES) fail('INPUT_TOO_LARGE', 'the plan exceeds its bound');
  const branch = parsePlanBranch(source.headBranch);
  let issue = null;
  if (branch !== null) {
    const header = readIssueHeader(bytes.toString('utf8'));
    if (header.error === null && header.issue === branch.issue) issue = header.issue;
  }
  return { planSha256: sha256(bytes), issue };
}

// ---------------------------------------------------------------------------------------------
// Planning claim of an issue source

// The planning-claim target of an issue source: its `<host>/<owner>/<name>` repository as the
// forge identity `repository-resolve` returns, so the claim key equals the one Issue Buddy and
// `plan-issue` derive for the same issue.
function claimTarget(source) {
  const [host, owner, repository] = source.repository.split('/');
  return { kind: 'forge', host, owner, repository };
}

// The holder a CLAIMED outcome names, never its token: workflow, run or pass id, age, stale flag
// and liveness, or the invalid record's reason.
function claimHolder(details) {
  if (details.state !== 'valid') return { state: 'invalid', reason: details.reason };
  const holder = { workflow: details.workflow };
  for (const key of ['runId', 'passId']) {
    if (details[key] !== undefined) holder[key] = details[key];
  }
  return {
    ...holder,
    acquiredAt: details.acquiredAt,
    ageMs: details.ageMs,
    stale: details.stale,
    liveness: details.liveness,
  };
}

// Takes the claim of an issue source for `runId`. Returns the internal ledger field
// `{claimId, targetKey, issueKey, acquiredAt}`; a held claim fails ISSUE_CLAIMED, a legacy pass
// lock LEGACY_PASS_LOCK, both before any write of this run.
async function acquireRunClaim(ctx, source, runId, deps) {
  const acquired = await planningClaimAcquire(
    {
      cwd: ctx.cwd,
      target: claimTarget(source),
      issue: source.issue,
      workflow: 'autopilot',
      runId,
    },
    deps,
  );
  if (acquired instanceof StateOutcome) {
    if (acquired.code === 'LEGACY_PASS_LOCK') {
      fail(
        'LEGACY_PASS_LOCK',
        `a legacy Issue Buddy pass lock exists at ${acquired.details.path}; inspect and remove it before planning`,
        { path: acquired.details.path },
      );
    }
    fail('ISSUE_CLAIMED', `issue #${source.issue} is already claimed for planning`, {
      issue: source.issue,
      repository: source.repository,
      holder: claimHolder(acquired.details),
    });
  }
  return {
    claimId: acquired.claimId,
    targetKey: acquired.targetKey,
    issueKey: acquired.issueKey,
    acquiredAt: acquired.acquiredAt,
  };
}

// Releases the claim a ledger holds, token from its internal field. Returns `null` for a ledger
// without one (a plan source or a ledger written before claims), else the reported release:
// `{targetKey, issueKey, released: true}`, `{..., released: false, reason: 'missing'}` (already
// released or pruned), `{..., released: false, reason: 'not-owner', detail}` (the record is no
// longer this run's) or `{..., released: false, reason: 'release-failed', code, message}`. A
// failure never keeps the ledger open: `cleanup` prunes the claim of a closed ledger.
async function releaseRunClaim(ctx, ledger, deps) {
  const claim = ledger.planningClaim;
  if (!isObject(claim) || ledger.source?.kind !== 'issue') return null;
  const names = { targetKey: claim.targetKey, issueKey: claim.issueKey };
  try {
    const result = await planningClaimRelease(
      {
        cwd: ctx.cwd,
        target: claimTarget(ledger.source),
        issue: ledger.source.issue,
        claimId: claim.claimId,
      },
      deps,
    );
    if (result instanceof StateOutcome) {
      return { ...names, released: false, reason: 'not-owner', detail: result.details.reason };
    }
    return result.released
      ? { ...names, released: true }
      : { ...names, released: false, reason: 'missing' };
  } catch (error) {
    if (!(error instanceof RuntimeStateError || error instanceof AutopilotError)) throw error;
    return {
      ...names,
      released: false,
      reason: 'release-failed',
      code: error.code,
      message: error.message,
    };
  }
}

// ---------------------------------------------------------------------------------------------
// Implementation claim of a plan

// The holder an IMPLEMENTATION_CLAIMED failure or an `implementation-claimed` stop names, never
// its token.
function implementationHolder(details) {
  if (details.state !== 'valid') return { state: 'invalid', reason: details.reason };
  return {
    workflow: details.workflow,
    runId: details.runId,
    pullRequest: details.pullRequest,
    acquiredAt: details.acquiredAt,
    ageMs: details.ageMs,
    liveness: details.liveness,
    holderLedger: details.holderLedger,
  };
}

// Takes the implementation claim of `planPath` in `repository` for `runId`. Returns the internal
// ledger field `{claimId, targetKey, planKey, acquiredAt, repository, planPath}`, or `{held}` with
// the holder when another record exists, whatever its liveness.
async function takeImplementationClaim(ctx, { repository, planPath, pullRequest }, runId, deps) {
  const acquired = await implementationClaimAcquire(
    {
      cwd: ctx.cwd,
      target: implementationTargetOf(repository),
      planPath,
      runId,
      ...(pullRequest === undefined ? {} : { pullRequest }),
    },
    deps,
  );
  if (acquired instanceof StateOutcome) return { held: implementationHolder(acquired.details) };
  return {
    claim: {
      claimId: acquired.claimId,
      targetKey: acquired.targetKey,
      planKey: acquired.planKey,
      acquiredAt: acquired.acquiredAt,
      repository,
      planPath,
    },
  };
}

// Releases the implementation claim a ledger holds, like `releaseRunClaim`: `null` without one,
// else `{targetKey, planKey, released: true}` or `{..., released: false, reason}`.
async function releaseImplementationClaim(ctx, ledger, deps) {
  const claim = ledger.implementationClaim;
  if (!isObject(claim)) return null;
  const names = { targetKey: claim.targetKey, planKey: claim.planKey };
  try {
    const result = await implementationClaimRelease(
      {
        cwd: ctx.cwd,
        target: implementationTargetOf(claim.repository),
        planPath: claim.planPath,
        claimId: claim.claimId,
      },
      deps,
    );
    if (result instanceof StateOutcome) {
      return { ...names, released: false, reason: 'not-owner', detail: result.details.reason };
    }
    return result.released
      ? { ...names, released: true }
      : { ...names, released: false, reason: 'missing' };
  } catch (error) {
    if (!(error instanceof RuntimeStateError || error instanceof AutopilotError)) throw error;
    return {
      ...names,
      released: false,
      reason: 'release-failed',
      code: error.code,
      message: error.message,
    };
  }
}

// The checked, still unused dispatch behind a `run-init`, with the `conceptRun` its ledger gets: stage
// `plan` for a concept-package source, stage `implement` with the collected plan for a plan source.
async function dispatchedRun(ctx, conceptDispatch, source, deps) {
  const { conceptRunId, package: number, dispatchId, checkout } = conceptDispatch;
  const checked = await checkDispatchFor(
    {
      runtimeRoot: ctx.cwd,
      cwd: checkout,
      conceptRunId,
      package: number,
      dispatchId,
      repository: source.repository,
      ...(source.kind === 'plan' ? { stage: 'implement', plan: source } : { stage: 'plan' }),
    },
    conceptRunDeps(deps),
  );
  return { ...checked, conceptRun: { conceptRunId, package: number } };
}

async function runInitOperation(input, deps) {
  closed(
    input,
    ['cwd', 'source', 'visibility', 'language'],
    ['delegationRoute', 'conceptDispatch'],
    'input',
  );
  const { delegationRoute = 'native' } = input;
  oneOf(delegationRoute, ['native', 't3-delegate'], 'delegationRoute');
  const source = requireSource(input.source);
  const conceptDispatch = requireConceptDispatch(input.conceptDispatch, source);
  oneOf(input.visibility, VISIBILITIES, 'visibility');
  oneOf(input.language, LANGUAGES, 'language');
  const ctx = await rootContext(input, deps);
  const runId = mintRunId(deps);
  // A plan pull request is read at its creation OID before anything is claimed or written.
  const facts = source.kind === 'plan-pr' ? await planPullRequestFacts(ctx, source) : null;
  if (facts !== null) {
    source.planSha256 = facts.planSha256;
    if (facts.issue !== null) source.issue = facts.issue;
  }
  const dispatched =
    conceptDispatch === null ? null : await dispatchedRun(ctx, conceptDispatch, source, deps);
  // Claim, then ledger: a held claim creates no run directory and no ledger.
  const planningClaim =
    source.kind === 'issue' ? await acquireRunClaim(ctx, source, runId, deps) : null;
  let implementationClaim = null;
  if (planBearing(source) && typeof source.repository === 'string') {
    const taken = await takeImplementationClaim(
      ctx,
      {
        repository: source.repository,
        planPath: source.planPath,
        ...(source.kind === 'plan-pr' ? { pullRequest: source.pullRequest } : {}),
      },
      runId,
      deps,
    );
    if (taken.held !== undefined) {
      fail('IMPLEMENTATION_CLAIMED', `plan ${source.planPath} is already being implemented`, {
        planPath: source.planPath,
        repository: source.repository,
        holder: taken.held,
      });
    }
    implementationClaim = taken.claim;
  }
  try {
    // The receipt after the claim, so a held claim leaves the dispatch unused, and before the ledger,
    // so a used dispatch never gets a second one.
    if (dispatched !== null) await consumeDispatch(dispatched, runId, conceptRunDeps(deps));
    await ensureGuardedDirectory(ctx, path.join(ctx.cwd, RUNTIME_STATE_DIR));
    await ensureGuardedDirectory(ctx, path.join(ctx.cwd, AUTOPILOT_DIR));
    const directory = runDirectory(ctx, runId);
    if (!(await guardedMkdir(ctx, directory))) fail('RUN_EXISTS', `run ${runId} already exists`);
    const ledger = {
      schemaVersion: LEDGER_SCHEMA_VERSION,
      runId,
      status: 'open',
      startedAt: timestamp(deps),
      source,
      visibility: input.visibility,
      language: input.language,
      delegationRoute,
      budget: DECISION_CAP,
      decisions: [],
      blockers: [],
      fit: null,
      ...(planningClaim === null ? {} : { planningClaim }),
      ...(implementationClaim === null ? {} : { implementationClaim }),
      ...(dispatched === null
        ? {}
        : {
            conceptRun: dispatched.conceptRun,
            conceptDispatch: {
              dispatchId: conceptDispatch.dispatchId,
              checkout: dispatched.checkout,
            },
          }),
    };
    const created = await createNoClobber(
      ctx,
      path.join(directory, LEDGER_FILE),
      `${JSON.stringify(ledger, null, 2)}\n`,
      { tempPrefix: '.autopilot-' },
    );
    if (!created.created) fail('RUN_EXISTS', `run ${runId} already exists`);
    return {
      runId,
      ledgerDirectory: directory,
      budget: DECISION_CAP,
      ...(facts === null ? {} : { planSha256: facts.planSha256, issue: facts.issue }),
      ...(implementationClaim === null
        ? {}
        : {
            implementationClaim: {
              targetKey: implementationClaim.targetKey,
              planKey: implementationClaim.planKey,
            },
          }),
      ...(dispatched === null ? {} : { conceptRun: dispatched.conceptRun }),
    };
  } catch (error) {
    const attach = (name, value) => {
      if (error !== null && typeof error === 'object' && Object.isExtensible(error)) {
        Object.defineProperty(error, name, { value, configurable: true });
      }
    };
    // No ledger holds a claim, so nothing could release it later: give it back now. A release that
    // fails as well never hides the original error: it is attached (non-enumerable, so no envelope
    // changes) as `implementationClaimRelease`, a reported release that did not release, or as
    // `claimReleaseError`, and the original is rethrown; `cleanup` can still prune the left claim
    // once its ledger proves absent.
    if (implementationClaim !== null) {
      try {
        const released = await releaseImplementationClaim(ctx, { implementationClaim }, deps);
        if (released?.released !== true) attach('implementationClaimRelease', released);
      } catch (releaseError) {
        attach('implementationClaimRelease', releaseError);
      }
    }
    if (planningClaim !== null) {
      try {
        await releaseRunClaim(ctx, { source, planningClaim }, deps);
      } catch (releaseError) {
        attach('claimReleaseError', releaseError);
      }
    }
    throw error;
  }
}

// The fixed summary of a decision-cap blocker hit by a local-only decision: its question stays
// local, so the ledger keeps this neutral text and the appendix renders the neutral blocker copy.
const LOCAL_ONLY_CAP_SUMMARY = 'The scored-decision budget of this run was exhausted.';

function blockerEntry(kind, details, deps) {
  return { kind, ...details, recordedAt: timestamp(deps) };
}

// Every ledger change after a render makes that render stale: `appendix-merge` then refuses it
// until `pr-appendix` renders the current ledger again.
function withdrawAppendix(ledger) {
  delete ledger.appendixSha256;
}

// A concept-run site stands for a decision the user still has to take, so it is recorded only with
// the mark; a local-only record, which refuses the mark, never carries such a site.
function requireConceptRunSiteMark(record) {
  if (CONCEPT_RUN_SITES.includes(record.site) && record.needsUserDecision === undefined) {
    invalid(`record.needsUserDecision is required at ${record.site}`);
  }
}

async function decisionRecordOperation(input, deps) {
  closed(input, ['cwd', 'runId', 'record'], [], 'input');
  requireRunId(input.runId);
  const record = input.record;
  if (isObject(record) && Object.hasOwn(record, 'localOnly')) {
    closed(record, ['site', 'localOnly', 'classification'], [], 'record');
    if (typeof record.site !== 'string' || !SITE_ID.test(record.site)) {
      invalid('record.site is not a question-site id');
    }
    const reference = localOnlyReference(record.localOnly, 'record.localOnly');
    oneOf(record.classification, CLASSIFICATIONS, 'record.classification');
    requireConceptRunSiteMark(record);
    const ctx = await rootContext(input, deps);
    const ledger = await openLedger(ctx, input.runId);
    if (usedBudget(ledger) >= ledger.budget) {
      ledger.blockers.push(
        blockerEntry(
          'decision-cap',
          { site: record.site, summary: LOCAL_ONLY_CAP_SUMMARY, localOnly: reference },
          deps,
        ),
      );
      withdrawAppendix(ledger);
      await writeLedger(ctx, ledger);
      return { recorded: false, outcome: 'blocker', blocker: 'decision-cap', budgetRemaining: 0 };
    }
    ledger.decisions.push({
      site: record.site,
      localOnly: reference,
      classification: record.classification,
      recordedAt: timestamp(deps),
    });
    withdrawAppendix(ledger);
    await writeLedger(ctx, ledger);
    return {
      recorded: true,
      outcome: 'decided',
      localOnly: true,
      budgetRemaining: ledger.budget - usedBudget(ledger),
    };
  }
  normalizeDecision(record, 'record');
  requireConceptRunSiteMark(record);
  const ctx = await rootContext(input, deps);
  const ledger = await openLedger(ctx, input.runId);
  if (CONCEPT_RUN_SITES.includes(record.site) && ledger.conceptRun === undefined) {
    fail('INVALID_STATE', `${record.site} is decided only in a concept run`);
  }
  const result = classifyDecision(record, ledger.budget - usedBudget(ledger), {
    keepOptions: ledger.conceptRun !== undefined,
  });
  if (result.outcome === 'tie') {
    fail('TIE_UNRESOLVED', 'the record ties and carries no tie re-scores', { tied: result.tied });
  }
  if (result.outcome === 'blocker') {
    ledger.blockers.push(
      blockerEntry(result.blocker, { site: record.site, summary: record.question }, deps),
    );
    withdrawAppendix(ledger);
    await writeLedger(ctx, ledger);
    return { recorded: false, ...result };
  }
  ledger.decisions.push({
    site: record.site,
    question: record.question,
    classification: result.classification,
    tieResolved: result.tieResolved,
    winner: result.winner,
    alternatives: result.alternatives,
    ...(result.options === undefined ? {} : { options: result.options }),
    ...(result.needsUserDecision === undefined
      ? {}
      : { needsUserDecision: result.needsUserDecision }),
    recordedAt: timestamp(deps),
  });
  // The recorded result proved a plan without this decision.
  if (!BOOKKEEPING_SITES.includes(record.site)) delete ledger.packageResult;
  withdrawAppendix(ledger);
  await writeLedger(ctx, ledger);
  return { recorded: true, ...result };
}

async function blockerRecordOperation(input, deps) {
  if (isObject(input) && input.kind === 'security') {
    closed(input, ['cwd', 'runId', 'kind', 'localOnly'], ['site'], 'input');
  } else if (isObject(input) && input.kind === WORKTREE_LOCATION_CONFLICT) {
    closed(input, ['cwd', 'runId', 'kind'], [], 'input');
  } else {
    closed(input, ['cwd', 'runId', 'kind', 'summary'], ['site'], 'input');
  }
  requireRunId(input.runId);
  oneOf(input.kind, BLOCKER_KINDS, 'kind');
  if (input.site !== undefined && (typeof input.site !== 'string' || !SITE_ID.test(input.site))) {
    invalid('site is not a question-site id');
  }
  if (input.site === undefined && SITE_REQUIRED_KINDS.includes(input.kind)) {
    invalid(`site is required for a ${input.kind} blocker`);
  }
  const details = input.site === undefined ? {} : { site: input.site };
  if (input.kind === 'security')
    details.localOnly = localOnlyReference(input.localOnly, 'localOnly');
  else if (input.kind !== WORKTREE_LOCATION_CONFLICT)
    details.summary = text(input.summary, 'summary', LIMITS.summary);
  const ctx = await rootContext(input, deps);
  const ledger = await openLedger(ctx, input.runId);
  if (input.kind === CONCEPT_BOUNDARY && ledger.conceptRun === undefined) {
    fail('INVALID_STATE', `a ${CONCEPT_BOUNDARY} blocker belongs to a concept run`);
  }
  ledger.blockers.push(blockerEntry(input.kind, details, deps));
  withdrawAppendix(ledger);
  await writeLedger(ctx, ledger);
  return { recorded: true, blockers: ledger.blockers.length };
}

function fitSources(value, emptyHint) {
  if (!Array.isArray(value) || value.length === 0) {
    invalid(`sources must list at least one repository source; ${emptyHint}`);
  }
  if (value.length > LIMITS.sources) invalid(`sources exceeds ${LIMITS.sources} entries`);
  value.forEach((entry, index) => relativePath(entry, `sources[${index}]`));
  return [...new Set(value)];
}

// Three forms: a score with reason and sources; `notAssessed` when no architecture or roadmap
// source exists; `unavailable` when scoring could not produce a score. The `unavailable` fallback
// takes no source list, so it can never exceed the source limit or turn into a blocker.
async function fitRecordOperation(input, deps) {
  if (isObject(input) && input.notAssessed === true) {
    closed(input, ['cwd', 'runId', 'notAssessed'], [], 'input');
  } else if (isObject(input) && input.unavailable === true) {
    closed(input, ['cwd', 'runId', 'unavailable'], [], 'input');
  } else {
    closed(input, ['cwd', 'runId', 'score', 'reason', 'sources'], [], 'input');
    if (!Number.isInteger(input.score) || input.score < SCORE_MIN || input.score > SCORE_MAX) {
      fail('INVALID_SCORE', `score must be an integer from ${SCORE_MIN} to ${SCORE_MAX}`);
    }
    text(input.reason, 'reason', LIMITS.reason);
    fitSources(input.sources, 'use notAssessed without any');
  }
  requireRunId(input.runId);
  const ctx = await rootContext(input, deps);
  const ledger = await openLedger(ctx, input.runId);
  if (input.notAssessed) ledger.fit = { assessed: false, recordedAt: timestamp(deps) };
  else if (input.unavailable) {
    ledger.fit = { assessed: false, unavailable: true, recordedAt: timestamp(deps) };
  } else {
    ledger.fit = {
      assessed: true,
      score: input.score,
      reason: input.reason,
      sources: [...new Set(input.sources)],
      recordedAt: timestamp(deps),
    };
  }
  withdrawAppendix(ledger);
  await writeLedger(ctx, ledger);
  const { recordedAt: _recordedAt, ...fit } = ledger.fit;
  return { recorded: true, fit };
}

function nonNegativeInteger(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) invalid(`${label} must be a non-negative integer`);
  return value;
}

function objectId(value, label) {
  if (typeof value !== 'string' || !OBJECT_ID.test(value)) {
    invalid(`${label} must be a full lowercase Git object id`);
  }
  return value;
}

const BASE_MOVE_FIELDS = Object.freeze([
  'fromBaseOid',
  'toBaseOid',
  'verdict',
  'reason',
  'commitCount',
  'changedPathCount',
  'citedPathCount',
  'citedPaths',
  'overlappingPaths',
]);

// After a confirmed plan pull request on an issue source: the base move Issue Buddy's
// `assess-base-move` reported, from the pass report's `baseMoves` entry. Only a re-publishing move
// sits beside a confirmed PR, so a stopping reason is INVALID_INPUT; a `fits` move has `reason:
// null` and no overlapping path. A run keeps at most one: an identical repeat returns `recorded:
// true` without a write, a different one is INVALID_STATE. `citedPaths` holds at most
// `LIMITS.sources` of the `citedPathCount` cited paths, `overlappingPaths` the assessment's bound.
async function baseMoveRecordOperation(input, deps) {
  closed(input, ['cwd', 'runId', ...BASE_MOVE_FIELDS], [], 'input');
  requireRunId(input.runId);
  objectId(input.fromBaseOid, 'fromBaseOid');
  objectId(input.toBaseOid, 'toBaseOid');
  if (!BASE_MOVE_VERDICTS.includes(input.verdict)) {
    invalid(`verdict must be one of ${BASE_MOVE_VERDICTS.join(', ')}`);
  }
  if (!BASE_MOVE_REASONS[input.verdict].includes(input.reason)) {
    invalid(`reason does not belong to the ${input.verdict} verdict`);
  }
  if (!baseMoveRepublishes(input.reason)) {
    invalid(`reason ${input.reason} stops the publication, so no pull request carries the move`);
  }
  nonNegativeInteger(input.commitCount, 'commitCount');
  nonNegativeInteger(input.changedPathCount, 'changedPathCount');
  nonNegativeInteger(input.citedPathCount, 'citedPathCount');
  if (!Array.isArray(input.citedPaths)) invalid('citedPaths must be an array');
  if (input.citedPaths.length > LIMITS.sources) {
    invalid(`citedPaths exceeds ${LIMITS.sources} entries`);
  }
  input.citedPaths.forEach((entry, index) => relativePath(entry, `citedPaths[${index}]`));
  if (input.citedPaths.length > input.citedPathCount) {
    invalid('citedPaths lists more paths than citedPathCount');
  }
  if (!Array.isArray(input.overlappingPaths)) invalid('overlappingPaths must be an array');
  if (input.overlappingPaths.length > MAX_BASE_MOVE_PATHS) {
    invalid(`overlappingPaths exceeds ${MAX_BASE_MOVE_PATHS} entries`);
  }
  input.overlappingPaths.forEach((entry, index) =>
    relativePath(entry, `overlappingPaths[${index}]`),
  );
  if (input.verdict === 'fits' && input.overlappingPaths.length > 0) {
    invalid('a fitting base move lists no overlapping path');
  }
  const record = Object.fromEntries(BASE_MOVE_FIELDS.map((key) => [key, input[key]]));
  const ctx = await rootContext(input, deps);
  const ledger = await openLedger(ctx, input.runId);
  // A plan pull request source carries the base move its plan publication recorded.
  if (!['issue', 'plan-pr'].includes(ledger.source?.kind)) {
    invalid('base-move-record requires an issue or plan pull request source');
  }
  const stored = storedBaseMove(ledger);
  if (stored !== null) {
    if (!isDeepStrictEqual(stored, record)) {
      fail('INVALID_STATE', 'this run already recorded a different base move');
    }
    return { recorded: true, baseMove: stored };
  }
  ledger.baseMove = { ...record, recordedAt: timestamp(deps) };
  withdrawAppendix(ledger);
  await writeLedger(ctx, ledger);
  return { recorded: true, baseMove: record };
}

// After a confirmed plan pull request on an issue source: the count of the issue's comments Issue
// Buddy dropped because the forge refused to state their author's permission (the pass report's
// `unreadable-comments` count). The appendix states it, so a maintainer's comment the plan never
// saw is visible to the reviewer. A run keeps at most one: an identical repeat returns
// `recorded: true` without a write, a different count is INVALID_STATE.
async function commentsDroppedRecordOperation(input, deps) {
  closed(input, ['cwd', 'runId', 'count'], [], 'input');
  requireRunId(input.runId);
  if (!Number.isSafeInteger(input.count) || input.count < 1) {
    invalid('count must be a positive integer');
  }
  const ctx = await rootContext(input, deps);
  const ledger = await openLedger(ctx, input.runId);
  // A plan pull request source carries the count of its verified appendix through
  // `base-move-carry`, never a caller's count.
  if (ledger.source?.kind !== 'issue') {
    invalid('comments-dropped-record requires an issue source');
  }
  const stored = storedCommentsDropped(ledger);
  if (stored !== null) {
    if (stored.count !== input.count) {
      fail('INVALID_STATE', 'this run already recorded a different dropped-comment count');
    }
    return { recorded: true, commentsDropped: stored };
  }
  ledger.commentsDropped = { count: input.count, recordedAt: timestamp(deps) };
  withdrawAppendix(ledger);
  await writeLedger(ctx, ledger);
  return { recorded: true, commentsDropped: { count: input.count } };
}

// The recorded dropped-comment count without its timestamp, or `null` when none was recorded.
function storedCommentsDropped(ledger) {
  if (!isObject(ledger.commentsDropped)) return null;
  return { count: ledger.commentsDropped.count };
}

// The keys of a `remote-tracker.mjs pr-draft-classify` result, the one input `base-move-carry`
// reads: the caller hands over that result as returned, never a statement of its own.
const CLASSIFICATION_REQUIRED = Object.freeze([
  'number',
  'class',
  'planPath',
  'appendixTrust',
  'appendix',
]);
const CLASSIFICATION_OPTIONAL = Object.freeze([
  'archivePath',
  'markerError',
  'draft',
  'readyTitle',
  'appendixPresent',
  'appendixDigest',
  'appendixTrustReason',
  'appendixTruncated',
  'blockers',
]);
const SHORT_OBJECT_ID = /^[0-9a-f]{7}$/;
const MARKDOWN_HEADING = /^#{1,6}(?:[ \t]|$)/;

// Reads the unresolved base move out of the base-move section a plan pull request's verified,
// neutralized appendix carries, as `renderAppendix` wrote it in either language: an optional
// carried-from line naming this same pull request, the range line, the unresolved line and an
// optional overlapping-paths line, nothing else. Each line must equal its re-rendered copy, so only
// the rendered form passes and a template change fails closed. Returns `{ move }` with the parsed
// fields, `{ skipped: 'absent' }` without a section or `{ skipped: 'fits' }` for a fitting move.
function parseCarriedBaseMove(appendix, pullRequest) {
  const lines = appendix.split('\n');
  const headings = [];
  for (const [index, line] of lines.entries()) {
    const language = LANGUAGES.find((key) => line.trim() === COPY[key].baseMove);
    if (language !== undefined) headings.push({ index, language });
  }
  if (headings.length === 0) return { skipped: 'absent' };
  if (headings.length > 1) invalid('the appendix carries more than one base-move section');
  const [{ index, language }] = headings;
  const copy = COPY[language];
  const section = [];
  for (const line of lines.slice(index + 1)) {
    if (MARKDOWN_HEADING.test(line.trim())) break;
    if (line.trim() !== '') section.push(line);
  }
  const malformed = () => invalid('the appendix base-move section is not in its rendered form');
  // A move this run's own pull request already carried, rendered back onto it by a rerun update.
  const carried = /#(\d{1,9})\.$/.exec(section[0] ?? '');
  if (carried !== null && section[0] === copy.baseMoveCarried(Number(carried[1]))) {
    if (Number(carried[1]) !== pullRequest) malformed();
    section.shift();
  }
  const range = /^[^`]*`([0-9a-f]{7})`[^`]*`([0-9a-f]{7})`\D*(\d{1,9})\D+(\d{1,9})\D*$/.exec(
    section[0] ?? '',
  );
  if (range === null) malformed();
  const [, fromBaseShortOid, toBaseShortOid] = range;
  const commitCount = Number(range[3]);
  const changedPathCount = Number(range[4]);
  if (
    section[0] !==
    copy.baseMoveRange(fromBaseShortOid, toBaseShortOid, commitCount, changedPathCount)
  ) {
    malformed();
  }
  // A fitting move's line opens with its cited-path sentence: one path, or the count it names first.
  const citedCount = Number(/\d{1,9}/.exec(section[1] ?? '')?.[0] ?? 1);
  if (
    section[1] !== undefined &&
    [1, citedCount].some((count) => section[1].startsWith(copy.baseMoveCited(count)))
  ) {
    return { skipped: 'fits' };
  }
  const reason = /\(`([a-z-]{1,40})`\)/.exec(section[1] ?? '')?.[1];
  const verdict = BASE_MOVE_VERDICTS.find(
    (candidate) => candidate !== 'fits' && BASE_MOVE_REASONS[candidate].includes(reason),
  );
  if (verdict === undefined || section[1] !== copy.baseMoveUnresolved(reason)) malformed();
  if (!baseMoveRepublishes(reason)) malformed();
  const overlappingPaths = [];
  if (section.length > 2) {
    const prefix = `${copy.baseMoveOverlapping}: `;
    if (section.length > 3 || !section[2].startsWith(prefix)) malformed();
    overlappingPaths.push(
      ...[...section[2].slice(prefix.length).matchAll(/`([^`]+)`/g)].map((match) => match[1]),
    );
    const rerendered = overlappingPaths.map((entry) => `\`${entry}\``).join(', ');
    if (overlappingPaths.length === 0 || section[2] !== `${prefix}${rerendered}`) malformed();
    if (overlappingPaths.length > MAX_BASE_MOVE_PATHS) {
      invalid(`overlappingPaths exceeds ${MAX_BASE_MOVE_PATHS} entries`);
    }
    overlappingPaths.forEach((entry, position) =>
      relativePath(entry, `overlappingPaths[${position}]`),
    );
  }
  return {
    move: {
      carriedFrom: pullRequest,
      verdict,
      reason,
      fromBaseShortOid,
      toBaseShortOid,
      commitCount,
      changedPathCount,
      overlappingPaths,
    },
  };
}

// The dropped-comment count of a verified appendix's dropped-comments section, in either language,
// or null without one. The count line must equal its re-rendered copy.
function parseCarriedCommentsDropped(appendix) {
  const lines = appendix.split('\n');
  const found = [];
  for (const [index, line] of lines.entries()) {
    const language = LANGUAGES.find((key) => line.trim() === COPY[key].commentsDropped);
    if (language !== undefined) found.push({ index, language });
  }
  if (found.length === 0) return null;
  if (found.length > 1) invalid('the appendix carries more than one dropped-comments section');
  const [{ index, language }] = found;
  const line = lines.slice(index + 1).find((entry) => entry.trim() !== '') ?? '';
  const count = Number(/\d{1,9}/.exec(line)?.[0] ?? Number.NaN);
  if (
    !Number.isSafeInteger(count) ||
    count < 1 ||
    line !== COPY[language].commentsDroppedCount(count)
  ) {
    invalid('the appendix dropped-comments section is not in its rendered form');
  }
  return count;
}

// After `run-init` on a plan pull request source: the unresolved base move and the dropped-comment
// count its plan publication recorded, carried from the verified, neutralized appendix
// `pr-draft-classify` returned for this same pull request and plan (`classification`, that result
// as returned). The neutralized text holds no full object id, so the base-move record keeps the
// shown short ids and names the pull request it came from; `pr-appendix` renders both. A missing
// appendix or section and a fitting move carry no base move (`carried: false` with `reason` `absent` or
// `fits`); a truncated appendix without a base-move section is `reason: 'truncated'` and records
// nothing, since the cut may have dropped it. A carried count is returned as `commentsDropped`. The
// ledger keeps one of each: an identical repeat returns without a write, any other recorded value
// is INVALID_STATE.
async function baseMoveCarryOperation(input, deps) {
  closed(input, ['cwd', 'runId', 'classification'], [], 'input');
  requireRunId(input.runId);
  const classification = closed(
    input.classification,
    CLASSIFICATION_REQUIRED,
    CLASSIFICATION_OPTIONAL,
    'classification',
  );
  positiveInteger(classification.number, 'classification.number');
  if (classification.class !== 'plan-only') {
    invalid('classification.class must be plan-only');
  }
  if (classification.appendixTrust !== 'verified') {
    invalid('an unverified appendix carries nothing');
  }
  // A plan published without an autopilot run has no appendix; the classifier still vouches for the
  // pull request and states `appendixPresent: false` with a `null` appendix.
  const noAppendix = classification.appendixPresent === false && classification.appendix === null;
  if (!noAppendix && typeof classification.appendix !== 'string') {
    invalid('classification.appendix must be the verified appendix text');
  }
  if (!noAppendix && Buffer.byteLength(classification.appendix, 'utf8') > MAX_APPENDIX_BYTES) {
    invalid(`classification.appendix exceeds ${MAX_APPENDIX_BYTES} bytes`);
  }
  const ctx = await rootContext(input, deps);
  const ledger = await openLedger(ctx, input.runId);
  const { source } = ledger;
  if (source?.kind !== 'plan-pr') invalid('base-move-carry requires a plan pull request source');
  if (classification.number !== source.pullRequest) {
    invalid('classification.number is not the recorded plan pull request');
  }
  if (classification.planPath !== source.planPath) {
    invalid('classification.planPath is not the recorded plan path');
  }
  if (noAppendix) return { carried: false, reason: 'absent' };
  const parsed = parseCarriedBaseMove(classification.appendix, source.pullRequest);
  if (parsed.skipped === 'absent' && classification.appendixTruncated === true) {
    return { carried: false, reason: 'truncated' };
  }
  const dropped = parseCarriedCommentsDropped(classification.appendix);
  const storedDropped = storedCommentsDropped(ledger);
  if (dropped !== null && storedDropped !== null && storedDropped.count !== dropped) {
    fail('INVALID_STATE', 'this run already recorded a different dropped-comment count');
  }
  const stored = storedBaseMove(ledger);
  if (parsed.move !== undefined && stored !== null && !isDeepStrictEqual(stored, parsed.move)) {
    fail('INVALID_STATE', 'this run already recorded a different base move');
  }
  let changed = false;
  if (dropped !== null && storedDropped === null) {
    ledger.commentsDropped = { count: dropped, recordedAt: timestamp(deps) };
    changed = true;
  }
  if (parsed.move !== undefined && stored === null) {
    ledger.baseMove = { ...parsed.move, recordedAt: timestamp(deps) };
    changed = true;
  }
  if (changed) {
    withdrawAppendix(ledger);
    await writeLedger(ctx, ledger);
  }
  return {
    ...(parsed.move === undefined
      ? { carried: false, reason: parsed.skipped }
      : { carried: true, baseMove: parsed.move }),
    ...(dropped === null ? {} : { commentsDropped: { count: dropped } }),
  };
}

// The recorded base move without its timestamp, or `null` when none was recorded.
function storedBaseMove(ledger) {
  if (!isObject(ledger.baseMove)) return null;
  const { recordedAt: _recordedAt, ...baseMove } = ledger.baseMove;
  return baseMove;
}

// ---------------------------------------------------------------------------------------------
// Delivery base: autopilot's one pre-delivery check of the base and its single conflict attempt

// The results a delivery-base record states: no conflict, a conflict resolved by one merge commit,
// a conflict left unresolved with the branch unchanged, or a merge that could not be checked.
export const DELIVERY_BASE_RESULTS = Object.freeze(['none', 'resolved', 'unresolved', 'unchecked']);
// Why a conflict stayed unresolved: `mergeGate.conflictResolution` is `off` (or unreadable), no
// clean checkout was available, the attempt's checkout location is forbidden
// (`worktree-location-conflict`, which at this step records no blocker), or the one attempt failed
// at its resolver, verification, review or merge.
export const DELIVERY_BASE_UNRESOLVED_REASONS = Object.freeze([
  'conflict-resolution-off',
  'checkout-unavailable',
  'worktree-location-conflict',
  'resolver-abort',
  'verification-failed',
  'review-failed',
  'merge-failed',
]);
// The unresolved reasons of an attempt that never had a checkout.
const NO_CHECKOUT_REASONS = Object.freeze(['checkout-unavailable', 'worktree-location-conflict']);
export const DELIVERY_CONFLICT_RESOLUTION_MODES = Object.freeze(['off', 'ask', 'auto']);
export const DELIVERY_VALIDATION_MODES = Object.freeze(['full', 'quick']);
const DELIVERY_BASE_FIELDS = Object.freeze([
  'mergeBaseOid',
  'baseOid',
  'commitCount',
  'result',
  'reason',
  'conflictResolution',
  'validationMode',
  'conflictCount',
  'conflictedPaths',
  'headOid',
  'mergeOid',
  'checkout',
  'branch',
]);

// A Git read for the delivery-base operations: GIT_FAILED instead of GitReadFailure.
async function deliveryGit(ctx, root, args, options) {
  try {
    return await readGit(ctx, root, args, options);
  } catch (error) {
    if (error instanceof GitReadFailure) fail('GIT_FAILED', error.message);
    throw error;
  }
}

// The commit `rev` names in `root`, or `null` when it names none.
async function deliveryCommit(ctx, root, rev) {
  const result = await deliveryGit(
    ctx,
    root,
    ['--no-replace-objects', 'rev-parse', '--verify', '-q', `${rev}^{commit}`],
    { allowed: [0, 1] },
  );
  const oid = result.stdout.toString('utf8').trim().toLowerCase();
  if (result.status === 1) return null;
  if (!OBJECT_ID.test(oid)) fail('GIT_FAILED', 'git rev-parse printed no commit');
  return oid;
}

// Reads only, fetches nothing: whether `origin/<baseRef>` (fetched by the caller) moved past the
// head's merge base, and for a moved base the local merge proof of `pr-delivery-git-core.mjs`.
// Input `{cwd, runId, headOid, baseRef}` with an open run; `baseRef` is the base branch name.
// Returns `{moved, mergeBaseOid, baseOid, commitCount, proof, reason, conflictCount,
// conflictedPaths}`: an unmoved base (`origin/<baseRef>` an ancestor of the head) has
// `commitCount: 0` and null proof fields; a moved one carries the proof's `status` as `proof`
// (`clean`, `conflict` or `unavailable`) with its `reason`, `conflictCount` and `conflictedPaths`.
// A missing base ref or head, no merge base, or a failed Git read is GIT_FAILED.
async function deliveryBaseCheckOperation(input, deps) {
  closed(input, ['cwd', 'runId', 'headOid', 'baseRef'], [], 'input');
  requireRunId(input.runId);
  objectId(input.headOid, 'headOid');
  try {
    parseRangeInput({ cwd: input.cwd, headSha: input.headOid, baseRef: input.baseRef });
  } catch (error) {
    if (error instanceof PrDeliveryGitError) invalid(error.message);
    throw error;
  }
  const ctx = await rootContext(input, deps);
  await openLedger(ctx, input.runId);
  const root = ctx.cwd;
  const baseOid = await deliveryCommit(ctx, root, `refs/remotes/origin/${input.baseRef}`);
  if (baseOid === null) fail('GIT_FAILED', `origin/${input.baseRef} names no commit`);
  if ((await deliveryCommit(ctx, root, input.headOid)) !== input.headOid) {
    fail('GIT_FAILED', 'headOid names no commit in the repository');
  }
  const base = await deliveryGit(
    ctx,
    root,
    ['--no-replace-objects', 'merge-base', baseOid, input.headOid],
    { allowed: [0, 1] },
  );
  const mergeBaseOid = base.stdout.toString('utf8').trim().toLowerCase();
  if (base.status === 1) fail('GIT_FAILED', 'the head shares no history with the base');
  if (!OBJECT_ID.test(mergeBaseOid)) fail('GIT_FAILED', 'git merge-base printed no commit');
  const unproven = { proof: null, reason: null, conflictCount: null, conflictedPaths: null };
  if (mergeBaseOid === baseOid) {
    return { moved: false, mergeBaseOid, baseOid, commitCount: 0, ...unproven };
  }
  const count = await deliveryGit(ctx, root, [
    '--no-replace-objects',
    'rev-list',
    '--count',
    `${mergeBaseOid}..${baseOid}`,
  ]);
  const commitCount = Number(count.stdout.toString('utf8').trim());
  if (!Number.isSafeInteger(commitCount) || commitCount < 1) {
    fail('GIT_FAILED', 'git rev-list printed no commit count');
  }
  const proof = await localMergeProof(
    { cwd: root, headSha: input.headOid, baseRef: input.baseRef },
    { runner: deps.runner, env: deps.env, tmpdir: deps.tmpdir },
  );
  if (proof.baseCommit !== null && proof.baseCommit !== baseOid) {
    fail('GIT_FAILED', `origin/${input.baseRef} moved during the check`);
  }
  return {
    moved: true,
    mergeBaseOid,
    baseOid,
    commitCount,
    proof: proof.status,
    reason: proof.reason,
    conflictCount: proof.conflictCount,
    conflictedPaths: proof.conflictedPaths,
  };
}

function nullField(value, label) {
  if (value !== null) invalid(`${label} must be null for this result`);
}

function conflictedPathList(value, conflictCount) {
  if (!Array.isArray(value)) invalid('conflictedPaths must be an array');
  if (value.length > MAX_CONFLICTED_PATHS) {
    invalid(`conflictedPaths exceeds ${MAX_CONFLICTED_PATHS} entries`);
  }
  value.forEach((entry, index) => relativePath(entry, `conflictedPaths[${index}]`));
  if (new Set(value).size !== value.length) invalid('conflictedPaths repeats a path');
  if (value.length > conflictCount) invalid('conflictedPaths lists more paths than conflictCount');
}

// The closed record schema, per result. Every field is present; a field the result does not use is
// null. `none`: a clean proof (`conflictCount: 0`, `conflictedPaths: []`). `unchecked`: an
// unavailable proof, `reason` one of MERGE_PROOF_UNAVAILABLE_REASONS. `resolved`: `ask` or `auto`,
// a validation mode, `mergeOid` and `checkout`. `unresolved`: a reason of
// DELIVERY_BASE_UNRESOLVED_REASONS; `conflict-resolution-off` pairs with `off` and no checkout,
// `checkout-unavailable` and `worktree-location-conflict` name no checkout either, every other
// reason names the checkout of the attempt.
// `branch`, the delivery branch, is set exactly when `checkout` is.
function validateDeliveryBase(input) {
  objectId(input.mergeBaseOid, 'mergeBaseOid');
  objectId(input.baseOid, 'baseOid');
  objectId(input.headOid, 'headOid');
  if (input.mergeBaseOid === input.baseOid) invalid('a delivery-base record needs a moved base');
  positiveInteger(input.commitCount, 'commitCount');
  oneOf(input.result, DELIVERY_BASE_RESULTS, 'result');
  if (input.result === 'none' || input.result === 'unchecked') {
    for (const key of ['conflictResolution', 'validationMode', 'mergeOid', 'checkout', 'branch']) {
      nullField(input[key], key);
    }
    if (input.result === 'none') {
      nullField(input.reason, 'reason');
      if (input.conflictCount !== 0) invalid('conflictCount must be 0 for result none');
      if (!Array.isArray(input.conflictedPaths) || input.conflictedPaths.length !== 0) {
        invalid('conflictedPaths must be [] for result none');
      }
    } else {
      oneOf(input.reason, MERGE_PROOF_UNAVAILABLE_REASONS, 'reason');
      nullField(input.conflictCount, 'conflictCount');
      nullField(input.conflictedPaths, 'conflictedPaths');
    }
    return;
  }
  positiveInteger(input.conflictCount, 'conflictCount');
  conflictedPathList(input.conflictedPaths, input.conflictCount);
  oneOf(input.conflictResolution, DELIVERY_CONFLICT_RESOLUTION_MODES, 'conflictResolution');
  if (input.validationMode !== null) {
    oneOf(input.validationMode, DELIVERY_VALIDATION_MODES, 'validationMode');
  }
  if (input.result === 'resolved') {
    nullField(input.reason, 'reason');
    if (input.conflictResolution === 'off') invalid('conflictResolution off resolves nothing');
    if (input.validationMode === null) invalid('a resolved conflict names its validationMode');
    objectId(input.mergeOid, 'mergeOid');
    requireAbsoluteSourceRoot(input.checkout, 'checkout');
    deliveryBranch(input.branch);
    return;
  }
  oneOf(input.reason, DELIVERY_BASE_UNRESOLVED_REASONS, 'reason');
  nullField(input.mergeOid, 'mergeOid');
  const off = input.reason === 'conflict-resolution-off';
  if (off !== (input.conflictResolution === 'off')) {
    invalid('reason conflict-resolution-off pairs exactly with conflictResolution off');
  }
  if (off || NO_CHECKOUT_REASONS.includes(input.reason)) {
    nullField(input.checkout, 'checkout');
    nullField(input.branch, 'branch');
    if (off) nullField(input.validationMode, 'validationMode');
    return;
  }
  requireAbsoluteSourceRoot(input.checkout, 'checkout');
  deliveryBranch(input.branch);
}

// The delivery branch a record with a checkout names: a safe local branch name (`feature/x`, never
// `refs/heads/feature/x`), so `refs/heads/<branch>` is the one ref the checkout must be on.
function deliveryBranch(value) {
  if (!isSafeBaseRef(value)) invalid('branch must be a safe local branch name');
}

function invariantFailed(invariant, message) {
  fail('INVARIANT_FAILED', message, { invariant });
}

// The Git invariants of a record that names a checkout: the checkout is on `refs/heads/<branch>`,
// no merge is in progress there, no tracked or untracked change survives the commit or abort, and
// the branch tip is `mergeOid` with exactly the parents
// `[headOid, baseOid]` (`resolved`) or still `headOid` (`unresolved`).
async function verifyDeliveryCheckout(ctx, record) {
  let root;
  try {
    root = await requireSourceRoot(ctx, record.checkout, 'checkout');
  } catch (error) {
    if (error instanceof GitReadFailure) fail('GIT_FAILED', error.message);
    throw error;
  }
  const branch = await deliveryGit(ctx, root, ['symbolic-ref', '-q', 'HEAD'], {
    allowed: [0, 1],
  });
  if (branch.status !== 0) invariantFailed('detached-head', 'the checkout is not on a branch');
  if (branch.stdout.toString('utf8').trim() !== `refs/heads/${record.branch}`) {
    invariantFailed('wrong-branch', `the checkout is not on branch ${record.branch}`);
  }
  const merging = await deliveryGit(ctx, root, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], {
    allowed: [0, 1],
  });
  if (merging.status === 0) {
    invariantFailed('merge-in-progress', 'the checkout still has a merge in progress');
  }
  const status = await deliveryGit(ctx, root, [
    'status',
    '--porcelain',
    '-z',
    '--untracked-files=all',
  ]);
  if (status.stdout.length > 0) {
    invariantFailed('dirty-checkout', 'the checkout has uncommitted or untracked changes');
  }
  const tip = await deliveryCommit(ctx, root, 'HEAD');
  if (record.result === 'unresolved') {
    if (tip !== record.headOid) {
      invariantFailed('branch-tip', 'the checkout branch no longer points at headOid');
    }
    return;
  }
  if (tip !== record.mergeOid) {
    invariantFailed('branch-tip', 'the checkout branch tip is not mergeOid');
  }
  const parents = await deliveryGit(ctx, root, [
    '--no-replace-objects',
    'rev-list',
    '--parents',
    '-n',
    '1',
    record.mergeOid,
  ]);
  const listed = parents.stdout.toString('utf8').trim().toLowerCase().split(/\s+/);
  if (!isDeepStrictEqual(listed, [record.mergeOid, record.headOid, record.baseOid])) {
    invariantFailed(
      'merge-parents',
      'mergeOid is not one merge commit with exactly the parents headOid and baseOid',
    );
  }
}

// After `delivery-base-check` reported a moved base, on either source: the result of the step. A
// run keeps at most one record; an identical repeat returns `recorded: true` without a write, a
// different one is INVALID_STATE. A record naming a checkout is verified with Git first; a failed
// invariant is INVARIANT_FAILED with `details.invariant`. A write withdraws the appendix digest.
async function deliveryBaseRecordOperation(input, deps) {
  closed(input, ['cwd', 'runId', ...DELIVERY_BASE_FIELDS], [], 'input');
  requireRunId(input.runId);
  validateDeliveryBase(input);
  const record = Object.fromEntries(DELIVERY_BASE_FIELDS.map((key) => [key, input[key]]));
  const ctx = await rootContext(input, deps);
  const ledger = await openLedger(ctx, input.runId);
  const stored = storedDeliveryBase(ledger);
  if (stored !== null) {
    if (!isDeepStrictEqual(stored, record)) {
      fail('INVALID_STATE', 'this run already recorded a different delivery base');
    }
    return { recorded: true, deliveryBase: stored };
  }
  if (record.checkout !== null) await verifyDeliveryCheckout(ctx, record);
  ledger.deliveryBase = { ...record, recordedAt: timestamp(deps) };
  withdrawAppendix(ledger);
  await writeLedger(ctx, ledger);
  return { recorded: true, deliveryBase: record };
}

// The resolved merge commit `mergeOid` is `headOid` or one of its ancestors in the primary
// checkout's repository; a head the repository does not hold proves nothing and is refused too.
async function requireMergeDelivered(ctx, mergeOid, headOid) {
  const root = ctx.cwd;
  if ((await deliveryCommit(ctx, root, headOid)) !== headOid) {
    fail('MERGE_NOT_DELIVERED', 'the pushed head names no commit in the repository');
  }
  const ancestor = await deliveryGit(
    ctx,
    root,
    ['--no-replace-objects', 'merge-base', '--is-ancestor', mergeOid, headOid],
    { allowed: [0, 1] },
  );
  if (ancestor.status !== 0) {
    fail('MERGE_NOT_DELIVERED', 'the pushed head does not contain the resolved merge commit');
  }
}

// The recorded delivery base without its timestamp, or `null` when none was recorded.
function storedDeliveryBase(ledger) {
  if (!isObject(ledger.deliveryBase)) return null;
  const { recordedAt: _recordedAt, ...deliveryBase } = ledger.deliveryBase;
  return deliveryBase;
}

// The plan file below `root` at a repository-relative path, read with the bounded no-follow
// regular-file read after proving that every parent component is a real directory. Returns
// `{ state: 'file', bytes, sha256 }`, `{ state: 'missing' }` or `{ state: 'unsafe', code }`.
async function readPlanFile(root, relative) {
  const target = path.join(root, ...relative.split('/'));
  try {
    if (!(await assertDirectoryChain(root, path.dirname(target), { allowMissing: true }))) {
      return { state: 'missing' };
    }
    const bytes = await readBoundedRegular(target, MAX_PLAN_BYTES, 'the plan');
    return { state: 'file', bytes, sha256: sha256(bytes) };
  } catch (error) {
    if (error instanceof AutopilotError && error.code === 'NOT_FOUND') return { state: 'missing' };
    if (error instanceof AutopilotError || error instanceof RuntimeStateError) {
      return { state: 'unsafe', code: error.code };
    }
    throw error;
  }
}

function requirePlanSource(ledger, operation) {
  if (!planBearing(ledger.source)) invalid(`${operation} requires a plan source`);
  return ledger.source;
}

// After plan review: the helper hashes the reviewed plan at `source.planPath` below the invocation
// checkout `sourceRoot` itself (which differs from `cwd` in a harness worktree session) and stores
// the digest as `source.reviewedPlanSha256` with that checkout's physical toplevel as
// `source.sourceRoot`, so no model-computed hash enters the ledger and the carry-over and the
// restore act on the reviewed copy. A later call replaces both, but only before any delivery
// record: afterwards the delivered head carries the reviewed text, and a new digest would let the
// restore discard an edit made after delivery (INVALID_STATE).
// `mode: 'hash-only'` records the digest of a plan that the read-only review check found approved
// without any edit (the autopilot plan-file, plan-on-base and plan pull request paths): it stores
// `source.reviewMode: 'hash-only'`, so `plan-copy-restore` reports `not-applicable` with
// `no-reviewed-copy`, and reports `matchesSource` (whether the digest equals `source.planSha256`).
// A plan pull request source accepts only this mode.
async function planReviewedOperation(input, deps) {
  closed(input, ['cwd', 'runId', 'sourceRoot'], ['mode'], 'input');
  requireRunId(input.runId);
  if (input.mode !== undefined) oneOf(input.mode, ['hash-only'], 'mode');
  const hashOnly = input.mode === 'hash-only';
  const ctx = await rootContext(input, deps);
  const ledger = await openLedger(ctx, input.runId);
  const source = requirePlanSource(ledger, 'plan-reviewed');
  if (source.kind === 'plan-pr' && !hashOnly) {
    invalid('a plan pull request source records its review only with mode hash-only');
  }
  if (ledger.delivery !== undefined) {
    fail('INVALID_STATE', 'plan-reviewed is not allowed once a delivery is recorded');
  }
  let root;
  try {
    root = await requireSourceRoot(ctx, input.sourceRoot);
  } catch (error) {
    if (error instanceof GitReadFailure) fail('GIT_FAILED', error.message);
    throw error;
  }
  const plan = await readPlanFile(root, source.planPath);
  if (plan.state === 'missing') fail('NOT_FOUND', 'the reviewed plan does not exist');
  if (plan.state === 'unsafe') {
    fail(plan.code, 'the reviewed plan is not a bounded regular file below sourceRoot');
  }
  source.reviewedPlanSha256 = plan.sha256;
  source.sourceRoot = root;
  if (hashOnly) source.reviewMode = 'hash-only';
  else delete source.reviewMode;
  // A hash-only review of a plan that changed since preflight never reaches a gate: the helper
  // records the `plan-not-approved` blocker itself, once: a repeated call finds it standing.
  const matchesSource = plan.sha256 === source.planSha256;
  const changedSummary = 'The plan changed after the run started; it was not implemented.';
  const standing = ledger.blockers.some(
    (entry) => entry.kind === 'plan-not-approved' && entry.summary === changedSummary,
  );
  if (hashOnly && !matchesSource && !standing) {
    ledger.blockers.push(blockerEntry('plan-not-approved', { summary: changedSummary }, deps));
  }
  withdrawAppendix(ledger);
  await writeLedger(ctx, ledger);
  return {
    recorded: true,
    reviewedPlanSha256: plan.sha256,
    sourceRoot: root,
    ...(hashOnly
      ? {
          mode: 'hash-only',
          matchesSource,
          ...(matchesSource ? {} : { blocker: 'plan-not-approved' }),
        }
      : {}),
  };
}

// The finished plan of a concept-package source, after the final check against the concept. The helper
// reads the plan itself: it must still have the hash taken before that check (PLAN_CHANGED), lie in the
// checkout `run-init` proved, name the run's concept package and integration branch, and pass the
// observer's own plan checks. `existingWeakness` is the reviewer's answer about the code the plan builds
// on: required, so that a planning run cannot end without having asked. Malformed requirement deltas
// fail there through the approval view; well-formed ones are recorded without the precheck, which the
// observer's `approve` runs. A scored decision block that `decision-extract` could not read at
// implementation is refused here as `decision-block-invalid`, while the plan can still be replaced.
async function packagePlanRecordOperation(input, deps) {
  closed(
    input,
    ['cwd', 'runId', 'checkout', 'planPath', 'planSha256', 'existingWeakness', 'verdict', 'reason'],
    [],
    'input',
  );
  requireRunId(input.runId);
  requireAbsoluteSourceRoot(input.checkout, 'checkout');
  relativePath(input.planPath, 'planPath');
  if (!input.planPath.endsWith('.md')) invalid('planPath must name a Markdown plan');
  if (typeof input.planSha256 !== 'string' || !SHA256.test(input.planSha256)) {
    invalid('planSha256 must be a lowercase SHA-256 hex digest');
  }
  if (input.existingWeakness !== 'none') {
    invalid('existingWeakness must be none; a found weakness is a security blocker, never a plan');
  }
  oneOf(input.verdict, OBSERVER_VERDICTS, 'verdict');
  text(input.reason, 'reason', MAX_REASON_LENGTH);
  const ctx = await rootContext(input, deps);
  const ledger = await openLedger(ctx, input.runId);
  if (ledger.source.kind !== 'concept-package') {
    invalid('package-plan-record requires a concept-package source');
  }
  const run = await requireConceptRun(ctx, ledger, deps);
  const { checkout } = ledger.conceptDispatch;
  if ((await canonical(input.checkout, 'checkout')) !== checkout) {
    fail('CHECKOUT_INVALID', 'checkout is not the one this run started with', { checkout });
  }
  const plan = await readPlanFile(checkout, input.planPath);
  if (plan.state === 'missing') fail('NOT_FOUND', 'the plan does not exist in the checkout');
  if (plan.state === 'unsafe') fail(plan.code, 'the plan is not a bounded regular file');
  if (plan.sha256 !== input.planSha256) {
    fail('PLAN_CHANGED', 'the plan changed after its hash was taken');
  }
  let content;
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(plan.bytes);
  } catch {
    fail('INVALID_CONTENT', 'the plan is not valid UTF-8');
  }
  const blocked =
    planBlocker(content, approvalViewFromText(content, { kind: 'plan' }), {
      concept: run.concept.artifactId,
      packageNumber: ledger.conceptRun.package,
    }) ??
    (readBaseBranchHeader(content).baseBranch === run.integrationBranch
      ? null
      : 'base-branch-mismatch');
  if (blocked !== null) {
    fail('PLAN_REFUSED', 'the plan cannot be recorded for this package', { blocker: blocked });
  }
  try {
    extractDecisions(content);
  } catch (error) {
    if (error?.code !== 'MACHINE_BLOCK_INVALID') throw error;
    fail('PLAN_REFUSED', 'the scored decisions of the plan cannot be read', {
      blocker: 'decision-block-invalid',
      reason: error.message,
    });
  }
  const recorded = {
    path: input.planPath,
    sha256: plan.sha256,
    verdict: input.verdict,
    reason: input.reason,
  };
  ledger.packagePlan = { ...recorded, recordedAt: timestamp(deps) };
  withdrawAppendix(ledger);
  await writeLedger(ctx, ledger);
  return { recorded: true, plan: recorded };
}

function packageResultValid(result) {
  return (
    isObject(result) &&
    isSafeBaseRef(result.branch) &&
    typeof result.headOid === 'string' &&
    OBJECT_ID.test(result.headOid) &&
    Array.isArray(result.notes) &&
    result.notes.length <= MAX_NOTES &&
    result.notes.every(
      (note) => typeof note === 'string' && note.trim() !== '' && note.length <= MAX_NOTE_LENGTH,
    )
  );
}

// The archived plan at `headOid` is the lasting record of the run's decisions, so the pre-delivery gate
// fixes no head and `package-result-record` takes no result until it holds exactly those with an ID.
async function requireRecordedDecisions(ctx, ledger, headOid, operation) {
  const archivePath = ledger.delivery?.archivePath;
  if (typeof archivePath !== 'string') {
    fail('INVALID_STATE', `${operation} needs the archived plan of delivery-record`);
  }
  let planText = null;
  try {
    const entry = await treeEntry(ctx, ctx.cwd, headOid, archivePath);
    if (entry?.type === 'blob' && ['100644', '100755'].includes(entry.mode)) {
      const size = await readGit(ctx, ctx.cwd, ['cat-file', '-s', entry.oid]);
      if (Number(size.stdout.toString('utf8').trim()) <= MAX_PLAN_BYTES) {
        const { stdout } = await readGit(ctx, ctx.cwd, ['cat-file', 'blob', entry.oid]);
        planText = planTextOf(stdout);
      }
    }
  } catch (error) {
    if (error instanceof GitReadFailure) fail('GIT_FAILED', error.message);
    throw error;
  }
  const mismatch = decisionRecordMismatch(planText, ledger.decisions, {
    package: ledger.conceptRun.package,
  });
  if (mismatch !== null) {
    fail(
      'DECISIONS_NOT_RECORDED',
      'the archived plan does not record exactly the scored decisions of this run',
      { archivePath, ...mismatch },
    );
  }
}

// What the implementation thread of a concept run finished: its branch, the head the pre-delivery gate
// verified and its knowledge notes. The plan must be archived by then and record the run's decisions. A
// repeated call replaces it, and a later decision with an ID removes it.
async function packageResultRecordOperation(input, deps) {
  closed(input, ['cwd', 'runId', 'branch', 'headOid', 'notes'], [], 'input');
  requireRunId(input.runId);
  objectId(input.headOid, 'headOid');
  if (!isSafeBaseRef(input.branch)) invalid('branch must be a branch name');
  const { branch, headOid, notes } = input;
  if (!packageResultValid({ branch, headOid, notes })) {
    invalid(`notes must hold at most ${MAX_NOTES} texts of at most ${MAX_NOTE_LENGTH} characters`);
  }
  const ctx = await rootContext(input, deps);
  const ledger = await openLedger(ctx, input.runId);
  if (ledger.conceptRun === undefined || ledger.source.kind !== 'plan') {
    fail('INVALID_STATE', 'a package result belongs to an implementation run of a concept run');
  }
  await requireConceptRun(ctx, ledger, deps);
  requirePreDeliveryContinue(ledger, 'package-result-record');
  if (ledger.blockers.length > 0) {
    fail('INVALID_STATE', 'a package with a blocker has no result');
  }
  if (ledger.intentGate.deliveryHeadOid !== headOid) {
    fail('HEAD_NOT_VERIFIED', 'headOid is not the head the pre-delivery gate verified', {
      verifiedHeadOid: ledger.intentGate.deliveryHeadOid,
      headOid,
    });
  }
  await requireRecordedDecisions(ctx, ledger, headOid, 'package-result-record');
  ledger.packageResult = { branch, headOid, notes, recordedAt: timestamp(deps) };
  await writeLedger(ctx, ledger);
  return { recorded: true, branch, headOid, notes: notes.length };
}

// The first security blocker of a ledger as `{ localOnly }`, or null: it stops the whole concept run,
// whatever blocker followed it.
function ledgerSecurityStop({ blockers }) {
  const entry = blockers.find(({ kind }) => kind === 'security');
  return entry === undefined ? null : { localOnly: entry.localOnly ?? null };
}

// The blocker the observer records: a security blocker first, otherwise the last one.
function packageBlocker(ledger) {
  const shown =
    ledger.blockers.find(({ kind }) => kind === 'security') ?? ledger.blockers.at(-1) ?? null;
  if (shown === null) return null;
  const run = ledger.source?.kind === 'concept-package' ? 'planning' : 'implementation';
  return { kind: shown.kind, summary: shown.summary ?? `The ${run} run stopped: ${shown.kind}.` };
}

// What the observer of a concept run reads of a package thread's ledger, for `concept-run-core.mjs`:
// `state` `missing`, `invalid`, `open` or `closed`, the run and dispatch it names, its outcome, the
// recorded plan with its checkout, the recorded result, the decisions that are not local-only, one
// blocker, the wait fields and, whatever the state of a readable ledger, `securityStop` with the
// local-only reference. `sourcePlanPath` is the plan an implementation run started from. Absent values
// are `null`. Notes and decisions are data of another thread.
export async function readPackageLedger({ cwd, runId }, deps) {
  const ctx = await rootContext({ cwd }, deps);
  let ledger;
  try {
    ledger = await readLedger(ctx, runId);
  } catch (error) {
    if (!(error instanceof AutopilotError || error instanceof RuntimeStateError)) throw error;
    return { state: 'invalid' };
  }
  if (ledger === null) return { state: 'missing' };
  const securityStop = ledgerSecurityStop(ledger);
  if (
    !['open', 'closed'].includes(ledger.status) ||
    (ledger.status === 'closed' && !closedLedgerConsistent(ledger))
  ) {
    return { state: 'invalid', ...(securityStop === null ? {} : { securityStop }) };
  }
  const { path: planPath, sha256: planSha256, verdict, reason } = ledger.packagePlan ?? {};
  const { branch, headOid, notes } = ledger.packageResult ?? {};
  return {
    state: ledger.status,
    wait: ledger.wait ?? null,
    heldSince: ledger.heldSince ?? null,
    waitingFor: ledger.waitingFor ?? null,
    conceptRun: ledger.conceptRun,
    conceptDispatch: ledger.conceptDispatch,
    outcome: ledger.outcome ?? null,
    plan: isObject(ledger.packagePlan)
      ? {
          checkout: ledger.conceptDispatch?.checkout,
          path: planPath,
          sha256: planSha256,
          verdict,
          reason,
        }
      : null,
    result: packageResultValid(ledger.packageResult) ? { branch, headOid, notes } : null,
    sourcePlanPath: ledger.source?.planPath ?? null,
    decisions: ledger.decisions.filter((entry) => !entry.localOnly),
    blocker: packageBlocker(ledger),
    securityStop,
  };
}

// Ends what a package thread left behind once the observer has proof that it ended: closes its open
// ledger as `package-lost`, then releases its implementation claim. The ledger is the one of `runId`
// (the dispatch receipt) or, without a readable receipt, the one the plan's claim names; it counts only
// when it names this dispatch. A claim without any ledger is a thread that died in `run-init`: it is
// released when it is that of `runId`, or was taken since `since` and is older than the grace period
// (`recent` before that). Every other claim stays. Repeating the call finishes the same change.
// Returns `{ ledger, claim, securityStop }`; `claim` is `none`, `released`, `other-run`, `recent` or
// `failed` with `code`.
export async function settlePackageLedger(
  { cwd, conceptRunId, package: number, dispatchId, runId, repository, planPath, since },
  deps,
) {
  const ctx = await rootContext({ cwd }, deps);
  const stored =
    planPath === undefined
      ? null
      : await readImplementationClaimRecord(
          { cwd: ctx.cwd, target: implementationTargetOf(repository), planPath },
          deps,
        );
  const claim = stored?.claim ?? null;
  const ledgerId = runId ?? claim?.runId;
  let ledger = null;
  let state = 'missing';
  if (ledgerId !== undefined) {
    try {
      ledger = await readLedger(ctx, ledgerId);
      if (ledger !== null) state = ledger.status;
    } catch (error) {
      if (!(error instanceof AutopilotError || error instanceof RuntimeStateError)) throw error;
      state = 'invalid';
    }
  }
  const own =
    ledger !== null &&
    ledger.conceptRun?.conceptRunId === conceptRunId &&
    ledger.conceptRun.package === number &&
    ledger.conceptDispatch?.dispatchId === dispatchId;
  const settled = (result, extra = {}) => ({
    ledger: own ? ledger.status : state,
    claim: result,
    securityStop: own ? ledgerSecurityStop(ledger) : null,
    ...extra,
  });
  if (own && ledger.status === 'open') {
    ledger.status = 'closed';
    ledger.closedAt = timestamp(deps);
    ledger.outcome = 'package-lost';
    delete ledger.wait;
    withdrawAppendix(ledger);
    await writeLedger(ctx, ledger);
  }
  if (claim === null) return settled(stored?.state === 'invalid' ? 'other-run' : 'none');
  if (claim.runId !== ledgerId) return settled('other-run');
  if (runId === undefined && !own) {
    const acquired = Date.parse(claim.acquiredAt);
    if (state !== 'missing' || acquired < Date.parse(since)) return settled('other-run');
    if (Date.parse(timestamp(deps)) - acquired <= LEDGER_GRACE_MS) return settled('recent');
  }
  const released = await releaseImplementationClaim(
    ctx,
    { implementationClaim: { ...claim, repository, planPath } },
    deps,
  );
  if (released.released || released.reason === 'missing') return settled('released');
  if (released.reason === 'not-owner') return settled('other-run');
  return settled('failed', { code: released.code });
}

// The archive-path rule lives in `pr-delivery-git-core.mjs`, which the plan-only evidence shares;
// it stays exported here for existing importers.
export { archivePathFor };

// After the handback commit and before `pr-appendix`: the delivered plan state, either the
// archive path or an unarchived delivery. In hidden mode it runs instead after `delivery-confirm`,
// once the deferred archival ran, and a repeated `delivery-confirm` follows it. A new record
// replaces an earlier one, including its confirmed head, because it describes a new delivery.
async function deliveryRecordOperation(input, deps) {
  if (isObject(input) && Object.hasOwn(input, 'unarchived')) {
    closed(input, ['cwd', 'runId', 'unarchived'], [], 'input');
    if (input.unarchived !== true) invalid('unarchived must be true');
  } else {
    closed(input, ['cwd', 'runId', 'archivePath'], [], 'input');
    relativePath(input.archivePath, 'archivePath');
  }
  requireRunId(input.runId);
  const ctx = await rootContext(input, deps);
  const ledger = await openLedger(ctx, input.runId);
  const source = requirePlanSource(ledger, 'delivery-record');
  if (input.archivePath !== undefined && input.archivePath !== archivePathFor(source.planPath)) {
    invalid(`archivePath must be ${archivePathFor(source.planPath)}`);
  }
  ledger.delivery =
    input.archivePath === undefined
      ? { unarchived: true, recordedAt: timestamp(deps) }
      : { archivePath: input.archivePath, recordedAt: timestamp(deps) };
  withdrawAppendix(ledger);
  await writeLedger(ctx, ledger);
  const { recordedAt: _recordedAt, ...delivery } = ledger.delivery;
  return { recorded: true, delivery };
}

// After `pr` returned a verified pushed head: records that head. It changes nothing the appendix
// renders, so it keeps a rendered appendix mergeable. After a `resolved` delivery base the pushed
// head must be the recorded merge commit or a descendant of it, else MERGE_NOT_DELIVERED and nothing
// is written: a push that dropped the merge commit never counts as delivered.
async function confirmDeliveryOperation(input, deps) {
  closed(input, ['cwd', 'runId', 'headOid'], [], 'input');
  requireRunId(input.runId);
  if (typeof input.headOid !== 'string' || !OBJECT_ID.test(input.headOid)) {
    invalid('headOid must be a full lowercase Git object id');
  }
  const ctx = await rootContext(input, deps);
  const ledger = await openLedger(ctx, input.runId);
  // A gated run delivers only after its pre-delivery gate continued, and `pr` is bound to the head
  // that gate verified: any other pushed head never counts.
  requirePreDeliveryContinue(ledger, 'delivery-confirm');
  const verified = ledger.intentGate?.deliveryHeadOid;
  if (typeof verified === 'string' && verified !== input.headOid) {
    fail('HEAD_NOT_VERIFIED', 'the pushed head is not the head the pre-delivery gate verified', {
      verifiedHeadOid: verified,
      headOid: input.headOid,
    });
  }
  if (isObject(ledger.deliveryBase) && ledger.deliveryBase.result === 'resolved') {
    await requireMergeDelivered(ctx, ledger.deliveryBase.mergeOid, input.headOid);
  }
  ledger.delivery = {
    ...(isObject(ledger.delivery) ? ledger.delivery : {}),
    headOid: input.headOid,
    confirmedAt: timestamp(deps),
  };
  await writeLedger(ctx, ledger);
  return { recorded: true, headOid: input.headOid };
}

async function consentCheckOperation(input, deps) {
  closed(input, ['cwd', 'runId', 'issue', 'repository'], [], 'input');
  requireRunId(input.runId);
  positiveInteger(input.issue, 'issue');
  if (typeof input.repository !== 'string' || !REPOSITORY.test(input.repository)) {
    invalid('repository must be <host>/<owner>/<name> in lower case');
  }
  const ctx = await rootContext(input, deps);
  const ledger = await readLedger(ctx, input.runId);
  if (ledger === null) return { consent: 'refused', reason: 'no-ledger' };
  if (ledger.status !== 'open') return { consent: 'refused', reason: 'run-closed' };
  const { source } = ledger;
  if (
    source?.kind !== 'issue' ||
    source.issue !== input.issue ||
    source.repository !== input.repository
  ) {
    return { consent: 'refused', reason: 'wrong-source' };
  }
  // The consent line is a private-publication consent: a ledger that recorded any other
  // visibility never grants it.
  if (ledger.visibility !== 'private') return { consent: 'refused', reason: 'wrong-visibility' };
  return { consent: 'granted', runId: ledger.runId };
}

// Reads only: an open ledger for the run id. A malformed run id, a missing ledger, a closed run and a
// concept run that no longer accepts the ledger are all RUN_NOT_OPEN, so a downstream tool handed an
// `Autopilot run:` line can fail closed.
async function runCheckOperation(input, deps) {
  closed(input, ['cwd', 'runId'], [], 'input');
  const { ledger, concept } = await acceptedLedger(input, deps);
  const { checkout } = ledger.conceptDispatch ?? {};
  return {
    runId: ledger.runId,
    status: 'open',
    source: ledger.source,
    delegationRoute: ledger.delegationRoute ?? 'native',
    // The entry gate's approved view digest that `build` compares before each implementing phase,
    // `null` until (or without) an entry gate.
    intentApproval: storedIntentApproval(ledger),
    // Only a run of a concept run names it, with the observer approval its entry gate recorded; its
    // `intentApproval` stays `null`.
    ...(ledger.conceptRun === undefined
      ? {}
      : { conceptRun: ledger.conceptRun, observerApproval: storedObserverApproval(ledger) }),
    // Only the stage of a local run names the checkout `run-init` proved: its session stands in another
    // one, so the workflow must take this one.
    ...(isLocalRun(concept) && checkout !== undefined ? { localStage: { checkout } } : {}),
  };
}

// The open ledger behind `run-check` and `wait-record`, with its context and the record of its concept
// run, null without one.
async function acceptedLedger(input, deps) {
  if (typeof input.runId !== 'string' || !RUN_ID.test(input.runId)) {
    fail('RUN_NOT_OPEN', 'runId is not an autopilot run id');
  }
  const ctx = await rootContext(input, deps);
  const ledger = await readLedger(ctx, input.runId);
  if (ledger === null) fail('RUN_NOT_OPEN', `no ledger for run ${input.runId}`);
  if (ledger.status !== 'open') fail('RUN_NOT_OPEN', `run ${input.runId} is closed`);
  const concept =
    ledger.conceptRun === undefined ? null : await requireConceptRun(ctx, ledger, deps);
  return { ctx, ledger, concept };
}

// What the thread of a concept run waits for. Nothing the appendix renders changes, so its digest stays.
async function waitRecordOperation(input, deps) {
  closed(input, ['cwd', 'runId', 'kind'], ['minutes'], 'input');
  const { kind, minutes } = input;
  oneOf(kind, WAIT_KINDS, 'kind');
  if (kind === 'none') {
    if (minutes !== undefined) invalid('minutes is not allowed for kind none');
  } else if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > MAX_WAIT_MINUTES) {
    invalid(`minutes must be a whole number from 1 to ${MAX_WAIT_MINUTES}`);
  }
  const { ctx, ledger } = await acceptedLedger(input, deps);
  if (ledger.conceptRun === undefined) {
    fail('INVALID_STATE', 'a wait is recorded only in a concept run');
  }
  if (kind === 'none') delete ledger.wait;
  else {
    const since = timestamp(deps);
    const start = Date.parse(since);
    if (kind === 'capacity') {
      if (ledger.heldSince !== undefined && start - Date.parse(ledger.heldSince) > MAX_HOLD_MS) {
        fail('HOLD_LIMIT', 'the capacity holds of this run have reached their total time', {
          heldSince: ledger.heldSince,
        });
      }
      ledger.heldSince ??= since;
    }
    const until = new Date(start + minutes * 60 * 1000 + WAIT_RESERVE_MS).toISOString();
    ledger.wait = { kind, since, until };
  }
  await writeLedger(ctx, ledger);
  return { recorded: true, wait: ledger.wait ?? null, heldSince: ledger.heldSince ?? null };
}

// The recorded entry-gate decision without its timestamp: `{digest, source, sourceDetail?,
// creationOid?}`, or `null`.
function storedIntentApproval(ledger) {
  if (!isObject(ledger.intentApproval)) return null;
  const { recordedAt: _recordedAt, ...approval } = ledger.intentApproval;
  return approval;
}

// The observer approval the entry gate of a concept run recorded, without its timestamp:
// `{approver: 'observer', conceptRunId, package, digest}`, or `null`.
function storedObserverApproval(ledger) {
  if (!isObject(ledger.observerApproval)) return null;
  const { recordedAt: _recordedAt, ...approval } = ledger.observerApproval;
  return approval;
}

// Whether a ledger of a concept run holds what every delivery and appendix of it needs: a forge
// repository, the implementation claim and an observer approval of exactly this package.
function conceptRunHeld(ledger) {
  const approval = ledger.observerApproval;
  return (
    typeof ledger.source.repository === 'string' &&
    isObject(ledger.implementationClaim) &&
    isObject(approval) &&
    approval.conceptRunId === ledger.conceptRun.conceptRunId &&
    approval.package === ledger.conceptRun.package
  );
}

function counts(ledger) {
  const recorded = ledger.decisions.filter((entry) => !entry.localOnly);
  // A marked decision is counted once, on its own: the user still has to take it.
  const marked = recorded.filter((entry) => entry.needsUserDecision !== undefined);
  const visible = recorded.filter((entry) => entry.needsUserDecision === undefined);
  return {
    ...(marked.length === 0 ? {} : { needsUserDecision: marked.length }),
    silent: visible.filter((entry) => entry.classification === 'silent').length,
    documented: visible.filter(
      (entry) => entry.classification === 'documented' && !entry.tieResolved,
    ).length,
    tieResolved: visible.filter((entry) => entry.tieResolved).length,
    localOnly: ledger.decisions.length - recorded.length,
    decisions: ledger.decisions.length,
    blockers: ledger.blockers.length,
    budgetRemaining: ledger.budget - usedBudget(ledger),
  };
}

async function runCloseOperation(input, deps) {
  closed(input, ['cwd', 'runId', 'outcome'], ['pullRequest', 'headOid', 'waitingFor'], 'input');
  requireRunId(input.runId);
  oneOf(input.outcome, RUN_OUTCOMES, 'outcome');
  if (input.outcome === 'package-lost') {
    invalid('package-lost is written only when the observer gives an ended thread up');
  }
  const withPr = !LOCAL_OUTCOMES.includes(input.outcome);
  if (withPr) positiveInteger(input.pullRequest, 'pullRequest');
  else if (input.pullRequest !== undefined)
    invalid('pullRequest is not allowed without a pull request');
  if (input.waitingFor !== undefined) {
    oneOf(input.waitingFor, WAITING_FOR, 'waitingFor');
    if (input.outcome !== 'no-pull-request') {
      invalid('waitingFor is allowed only with no-pull-request');
    }
  }
  if (input.headOid !== undefined) objectId(input.headOid, 'headOid');
  const ctx = await rootContext(input, deps);
  const ledger = await openLedger(ctx, input.runId);
  const { source } = ledger;
  if (input.waitingFor !== undefined && ledger.conceptRun === undefined) {
    invalid('waitingFor is allowed only in a concept run');
  }
  if (input.headOid !== undefined && source.kind !== 'plan-pr') {
    invalid('headOid is allowed only for a plan pull request source');
  }
  if (source.kind === 'plan-pr') {
    if (withPr && input.pullRequest !== source.pullRequest) {
      invalid('a plan pull request source closes only with its own pull request');
    }
    if (input.outcome === 'plan-only-pull-request') {
      invalid('a plan pull request source publishes no further plan-only pull request');
    }
    // The appendix-only update of a non-gate blocker happens only while the freshly fetched head
    // is still the recorded creation OID; otherwise the run closes with the pull request unchanged.
    if (input.outcome === 'appendix-update') {
      if (input.headOid === undefined) invalid('appendix-update on a plan-pr source needs headOid');
      if (input.headOid !== source.creationOid) {
        fail('HEAD_MOVED', 'the plan pull request head moved past the recorded creation OID', {
          creationOid: source.creationOid,
          headOid: input.headOid,
        });
      }
    }
  } else if (input.outcome === 'appendix-update' && source.kind !== 'issue') {
    invalid('appendix-update requires an issue or plan pull request source');
  }
  if (input.outcome === 'plan-awaiting-approval') {
    if (source.kind !== 'issue') invalid('plan-awaiting-approval requires an issue source');
    if (ledger.awaitingApproval?.pullRequest !== input.pullRequest) {
      invalid('plan-awaiting-approval needs awaiting-approval-record for the same pull request');
    }
  }
  if (source.kind === 'concept-package' && !PACKAGE_OUTCOMES.includes(input.outcome)) {
    invalid(`a concept-package source closes only with ${PACKAGE_OUTCOMES.join(' or ')}`);
  }
  if (input.outcome === 'package-planned') {
    if (source.kind !== 'concept-package') {
      invalid('package-planned requires a concept-package source');
    }
    if (!isObject(ledger.packagePlan) || ledger.blockers.length > 0) {
      invalid('package-planned needs a recorded plan and allows no blocker');
    }
    await requireConceptRun(ctx, ledger, deps);
  }
  const packageRun = source.kind === 'plan' && ledger.conceptDispatch !== undefined;
  if (packageRun && !IMPLEMENTATION_OUTCOMES.includes(input.outcome)) {
    invalid(`a dispatched package closes only with ${IMPLEMENTATION_OUTCOMES.join(' or ')}`);
  }
  if (input.outcome === 'package-implemented') {
    if (!packageRun) invalid('package-implemented requires a dispatched implementation');
    if (!packageResultValid(ledger.packageResult) || ledger.blockers.length > 0) {
      invalid('package-implemented needs a recorded result and allows no blocker');
    }
    requirePreDeliveryContinue(ledger, 'package-implemented');
    await requireConceptRun(ctx, ledger, deps);
  }
  // A gate stop writes nothing to the forge: the run closes with the plan pull request it left
  // unchanged (a plan pull request source) or without a pull request (any other source).
  const stop = gateStop(ledger);
  if (stop !== undefined) {
    const allowed = source.kind === 'plan-pr' ? 'plan-pull-request-unchanged' : 'no-pull-request';
    if (input.outcome !== allowed) invalid(`a ${stop.kind} stop closes only with ${allowed}`);
  }
  // A worktree location conflict publishes nothing: the run closes without a pull request, or on
  // an issue source with the plan pull request it left unchanged, like a public security blocker.
  if (worktreeLocationConflict(ledger)) {
    if (!WORKTREE_LOCATION_CONFLICT_OUTCOMES.includes(input.outcome)) {
      invalid(
        `a worktree-location-conflict blocker closes only with ${WORKTREE_LOCATION_CONFLICT_OUTCOMES.join(' or ')}`,
      );
    }
    if (input.outcome === 'plan-pull-request-unchanged' && source.kind === 'plan') {
      invalid(
        'a worktree-location-conflict blocker keeps a plan pull request only on an issue or plan pull request source',
      );
    }
  }
  // A delivered implementation of a gated run needs the pre-delivery gate's continue.
  if (input.outcome === 'pull-request') requirePreDeliveryContinue(ledger, 'pull-request');
  // The closed ledger is written first and the claim released only afterwards, whatever the
  // outcome and whatever blockers stand: a failed ledger write leaves the run open with its claim,
  // and a repeated `run-close` closes and releases both. A failed release after the write is
  // reported and leaves a closed ledger whose claim `cleanup` prunes (`run-ledger-closed`).
  ledger.status = 'closed';
  ledger.closedAt = timestamp(deps);
  ledger.outcome = input.outcome;
  if (withPr) ledger.pullRequest = input.pullRequest;
  if (input.waitingFor !== undefined) ledger.waitingFor = input.waitingFor;
  delete ledger.wait;
  await writeLedger(ctx, ledger);
  const planningClaim = await releaseRunClaim(ctx, ledger, deps);
  const implementationClaim = await releaseImplementationClaim(ctx, ledger, deps);
  const attempt = source.kind === 'plan-pr' ? await recordAttempt(ctx, ledger, deps) : null;
  return {
    runId: ledger.runId,
    outcome: ledger.outcome,
    ...(ledger.waitingFor === undefined ? {} : { waitingFor: ledger.waitingFor }),
    delegationRoute: ledger.delegationRoute ?? 'native',
    counts: counts(ledger),
    fit: storedFit(ledger),
    baseMove: storedBaseMove(ledger),
    deliveryBase: storedDeliveryBase(ledger),
    ...(storedCommentsDropped(ledger) === null
      ? {}
      : { commentsDropped: storedCommentsDropped(ledger) }),
    ...(planningClaim === null ? {} : { planningClaim }),
    ...(implementationClaim === null ? {} : { implementationClaim }),
    ...(stop === undefined ? {} : { gateStop: stop.kind }),
    ...(attempt === null ? {} : { attempt }),
  };
}

// The recorded architecture fit without its timestamp, or `null` when none was recorded:
// `{assessed: true, score, reason, sources}`, `{assessed: false}` or
// `{assessed: false, unavailable: true}`.
function storedFit(ledger) {
  if (!isObject(ledger.fit)) return null;
  const { recordedAt: _recordedAt, ...fit } = ledger.fit;
  return fit;
}

// ---------------------------------------------------------------------------------------------
// Ledger cleanup: `cleanup`'s inventory and removal

// Whether a closed ledger's outcome and pull request agree: LOCAL_OUTCOMES carry no pull request,
// every other outcome exactly one positive pull-request number. A concept-package source has only
// `package-planned`, with a recorded plan and no blocker, `package-lost` and `no-pull-request`. Only a
// dispatched ledger is `package-lost`, and only a dispatched implementation with a recorded result and
// no blocker `package-implemented`.
function closedLedgerConsistent(ledger) {
  if (!RUN_OUTCOMES.includes(ledger.outcome)) return false;
  const packageSource = ledger.source?.kind === 'concept-package';
  if (ledger.outcome === 'package-planned') {
    return (
      packageSource &&
      isObject(ledger.packagePlan) &&
      ledger.blockers.length === 0 &&
      !Object.hasOwn(ledger, 'pullRequest')
    );
  }
  if (ledger.outcome === 'package-implemented') {
    return (
      ledger.source?.kind === 'plan' &&
      isObject(ledger.conceptDispatch) &&
      packageResultValid(ledger.packageResult) &&
      ledger.blockers.length === 0 &&
      !Object.hasOwn(ledger, 'pullRequest')
    );
  }
  if (ledger.outcome === 'package-lost') {
    return isObject(ledger.conceptDispatch) && !Object.hasOwn(ledger, 'pullRequest');
  }
  if (ledger.outcome === 'no-pull-request') return !Object.hasOwn(ledger, 'pullRequest');
  if (packageSource) return false;
  return Number.isSafeInteger(ledger.pullRequest) && ledger.pullRequest > 0;
}

// Whether `cleanup` may remove a ledger, from the ledger and the pull-request state the caller
// read with `pr-read` (`undefined` when it read none). Returns `{ removable, reason }`: an open run
// and an open pull request are retained, and so is a pull request whose state is unavailable or
// was not supplied; a closed run with one of LOCAL_OUTCOMES, or with a merged or closed pull request,
// is removable. A closed ledger whose outcome and pull request disagree is retained as
// `ledger-invalid`, and one whose concept run still has its record with that run's reason
// (`conceptRunHold`, see `conceptRunRetainsLedger`).
export function ledgerRemoval(ledger, pullRequestState, { conceptRunHold = null } = {}) {
  if (ledger.status !== 'closed') return { removable: false, reason: 'run-open' };
  if (!closedLedgerConsistent(ledger)) return { removable: false, reason: 'ledger-invalid' };
  if (conceptRunHold !== null) return { removable: false, reason: conceptRunHold };
  if (LOCAL_OUTCOMES.includes(ledger.outcome)) return { removable: true, reason: ledger.outcome };
  if (pullRequestState === 'merged') return { removable: true, reason: 'pull-request-merged' };
  if (pullRequestState === 'closed') return { removable: true, reason: 'pull-request-closed' };
  if (pullRequestState === 'open') return { removable: false, reason: 'pull-request-open' };
  if (pullRequestState === 'unavailable') return { removable: false, reason: 'forge-unavailable' };
  return { removable: false, reason: 'pull-request-state-missing' };
}

// `ledgerRemoval` with the state of the ledger's concept run, read only for a closed ledger.
async function readLedgerRemoval(ctx, ledger, pullRequestState, deps) {
  const conceptRunHold =
    ledger.status === 'closed' && ledger.conceptRun !== undefined
      ? await conceptRunRetainsLedger(
          { runtimeRoot: ctx.cwd, conceptRun: ledger.conceptRun },
          conceptRunDeps(deps),
        )
      : null;
  return ledgerRemoval(ledger, pullRequestState, { conceptRunHold });
}

// The run directories below `.effective-flow/autopilot/`, or `null` when that directory is absent.
async function runDirectoryNames(ctx) {
  const root = path.join(ctx.cwd, AUTOPILOT_DIR);
  if (!(await assertDirectoryChain(ctx.cwd, root, { allowMissing: true }))) return null;
  return (await readdir(root, { withFileTypes: true }))
    .map((entry) => ({ name: entry.name, directory: entry.isDirectory() }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

async function ledgerListOperation(input, deps) {
  closed(input, ['cwd'], [], 'input');
  const ctx = await rootContext(input, deps);
  const names = await runDirectoryNames(ctx);
  const runs = [];
  const ignored = [];
  for (const { name, directory } of names ?? []) {
    if (!directory || !RUN_ID.test(name)) {
      ignored.push(name);
      continue;
    }
    let ledger;
    try {
      ledger = await readLedger(ctx, name);
    } catch (error) {
      if (!(error instanceof AutopilotError || error instanceof RuntimeStateError)) throw error;
      runs.push({ runId: name, state: 'invalid', reason: error.code });
      continue;
    }
    if (ledger === null) {
      runs.push({ runId: name, state: 'invalid', reason: 'NOT_FOUND' });
      continue;
    }
    const pullRequest = Number.isSafeInteger(ledger.pullRequest) ? ledger.pullRequest : null;
    const removal = await readLedgerRemoval(ctx, ledger, undefined, deps);
    const pending = removal.removable || removal.reason === 'pull-request-state-missing';
    // A retained plan copy keeps the run whatever its pull request's state is.
    const copies = pending ? await planCopies(runDirectory(ctx, name)) : [];
    runs.push({
      runId: name,
      state: 'valid',
      status: ledger.status,
      outcome: ledger.outcome ?? null,
      pullRequest,
      source: ledger.source,
      // `needs-pull-request-state`: closed with a pull request, so `pr-read` decides.
      removal:
        copies.length > 0
          ? 'retained-plan-copy'
          : removal.reason === 'pull-request-state-missing'
            ? 'needs-pull-request-state'
            : removal.removable
              ? 'removable'
              : removal.reason,
      ...(copies.length > 0 ? { planCopies: copies } : {}),
    });
  }
  return { directory: names === null ? 'absent' : 'present', runs, ignored };
}

const PLAN_COPY = /^plan-copy-[0-9a-f]{16}\.md$/;

// The plan copies `plan-copy-restore` retained in a run directory (absolute paths). Each may hold
// a late save, and none is ever deleted by the prune.
async function planCopies(directory, names) {
  return (names ?? (await readdir(directory)))
    .filter((name) => PLAN_COPY.test(name))
    .map((name) => path.join(directory, name));
}

// Removes one run directory: an appendix beside the ledger, the ledger, then the empty directory.
// Any other entry, and every retained plan copy, keeps the directory and its ledger.
// `pullRequest` is the number the caller read with `ledger-list` and passed to `pr-read`; it must
// be the ledger's own, so a state read for another pull request never removes this ledger.
async function pruneRun(ctx, runId, pullRequestState, pullRequest, deps) {
  const directory = runDirectory(ctx, runId);
  if (!(await assertDirectoryChain(ctx.cwd, directory, { allowMissing: true }))) {
    return { runId, result: 'missing' };
  }
  let ledger;
  try {
    ledger = await readLedger(ctx, runId);
  } catch (error) {
    if (!(error instanceof AutopilotError || error instanceof RuntimeStateError)) throw error;
    return { runId, result: 'retained', reason: 'ledger-invalid' };
  }
  if (ledger === null) return { runId, result: 'retained', reason: 'ledger-invalid' };
  if (
    ledger.status === 'closed' &&
    closedLedgerConsistent(ledger) &&
    (ledger.pullRequest ?? null) !== (pullRequest ?? null)
  ) {
    return { runId, result: 'retained', reason: 'pull-request-mismatch' };
  }
  const removal = await readLedgerRemoval(ctx, ledger, pullRequestState, deps);
  if (!removal.removable) return { runId, result: 'retained', reason: removal.reason };
  const entries = await readdir(directory);
  const known = new Set([LEDGER_FILE, APPENDIX_FILE]);
  if (entries.some((name) => !known.has(name) && !PLAN_COPY.test(name))) {
    return { runId, result: 'retained', reason: 'unexpected-entry' };
  }
  for (const name of entries.filter((entry) => known.has(entry))) {
    const target = path.join(directory, name);
    const info = await lstat(target);
    if (!info.isFile()) return { runId, result: 'retained', reason: 'unexpected-entry' };
  }
  const copies = await planCopies(directory, entries);
  if (copies.length > 0) {
    return { runId, result: 'retained', reason: 'retained-plan-copy', planCopies: copies };
  }
  // The appendix first, so an interrupted removal still leaves a readable ledger.
  for (const name of [APPENDIX_FILE, LEDGER_FILE].filter((entry) => entries.includes(entry))) {
    await assertDirectoryChain(ctx.cwd, directory);
    await guardedUnlink(ctx, path.join(directory, name));
  }
  await guardedRmdir(ctx, directory);
  return { runId, result: 'removed', reason: removal.reason };
}

async function ledgerPruneOperation(input, deps) {
  closed(input, ['cwd', 'runs'], [], 'input');
  if (!Array.isArray(input.runs) || input.runs.length === 0 || input.runs.length > MAX_PRUNE_RUNS) {
    invalid(`runs must hold 1 to ${MAX_PRUNE_RUNS} entries`);
  }
  const seen = new Set();
  for (const [index, entry] of input.runs.entries()) {
    closed(entry, ['runId'], ['pullRequestState', 'pullRequest'], `runs[${index}]`);
    requireRunId(entry.runId);
    if (entry.pullRequestState !== undefined) {
      oneOf(entry.pullRequestState, PULL_REQUEST_STATES, `runs[${index}].pullRequestState`);
    }
    if (entry.pullRequest !== undefined) {
      positiveInteger(entry.pullRequest, `runs[${index}].pullRequest`);
    }
    if (seen.has(entry.runId)) invalid('runs must name each run once');
    seen.add(entry.runId);
  }
  const ctx = await rootContext(input, deps);
  const items = [];
  for (const entry of input.runs) {
    const { runId, pullRequestState, pullRequest } = entry;
    items.push(await pruneRun(ctx, runId, pullRequestState, pullRequest, deps));
  }
  return { items };
}

// ---------------------------------------------------------------------------------------------
// Appendix: sanitization, rendering, scan

const CLOSING_KEYWORD_STRIP =
  /\b(close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b\s*(?::\s*)?(?=#\d|[\w.-]{1,100}\/[\w.-]{1,100}#\d|https?:\/\/)/gi;
// An `@` before an alphanumeric is a mention unless a word character precedes it (`a@b.example`).
const MENTION = /(^|[^A-Za-z0-9_])@(?=[A-Za-z0-9])/g;
const RESIDUAL_MENTION = /(?:^|[^A-Za-z0-9_])@[A-Za-z0-9]/;
const FOOTER_LINE = /^\s*(?:Release-As|BREAKING[ -]CHANGE)\s*:/i;
const FOOTER_TOKEN = /\b(Release-As|BREAKING[ -]CHANGE)\s*:/gi;

// Whether a rendered line still carries a mention the field sanitizer left behind (`@@name`
// becomes `@name` after one pass). The appendix scan blocks on it rather than repairing it.
export function hasResidualMention(line) {
  return RESIDUAL_MENTION.test(line);
}

// The body check's strip rules for one free-text field: footer lines dropped, the rest joined into
// one line, closing keywords and `@`-mentions removed, footer tokens and `<!--` neutralized. Each
// applied rule is reported by name, never with the stripped value. `collapse` reduces the whitespace of
// the joined line; its default spares nothing, code spans included.
export function sanitizeField(value, collapse = (line) => line.replace(/\s+/g, ' ').trim()) {
  const applied = new Set();
  const kept = value.split(/\r?\n/).filter((line) => {
    if (FOOTER_LINE.test(line)) {
      applied.add('footer-line');
      return false;
    }
    return true;
  });
  let result = collapse(kept.join(' '));
  const strip = (pattern, replacement, rule) => {
    const next = result.replace(pattern, replacement);
    if (next !== result) applied.add(rule);
    result = next;
  };
  strip(CLOSING_KEYWORD_STRIP, '', 'closing-keyword');
  strip(MENTION, '$1', 'mention');
  strip(FOOTER_TOKEN, '$1', 'footer-token');
  strip(/<!--/g, '&lt;!--', 'comment-opener');
  result = result.trim();
  if (result === '') {
    result = '—';
    applied.add('empty');
  }
  return { text: result, applied: [...applied] };
}

const COPY = Object.freeze({
  en: Object.freeze({
    title: '## Autopilot record',
    source: '**Source:**',
    issue: (number) => `Refs #${number}`,
    planPr: (number) => `continues plan pull request #${number}`,
    plan: (planPath) => `plan \`${planPath}\``,
    needsUser: '### Needs your decision',
    needsUserReason: 'Reason',
    noAlternative: 'no alternative',
    close: '### Close decisions',
    none: 'None.',
    chosen: 'chosen',
    alternative: 'Alternative',
    tie: 'tie re-scored',
    automatic: '### Automatic decisions',
    automaticCount: (count) =>
      `${count} decision${count === 1 ? ' was' : 's were'} taken automatically with a clear lead.`,
    blockers: APPENDIX_BLOCKER_HEADINGS.en,
    neutralBlocker:
      'Implementation stopped at a blocker that needs maintainer attention; the details are kept locally.',
    fit: '### Architecture fit',
    fitSources: 'Sources',
    notAssessed: 'Architecture fit: not assessed — no architecture or roadmap sources found',
    unavailable: 'Architecture fit: not assessed — scoring unavailable',
    baseMove: '### Base move',
    baseMoveRange: (from, to, commits, changed) =>
      `The base moved from \`${from}\` to \`${to}\` during planning: ${commits} ${commits === 1 ? 'commit' : 'commits'}, ${changed} changed ${changed === 1 ? 'path' : 'paths'}. The plan was published on the new base.`,
    baseMoveCited: (cited) =>
      `No changed path overlaps the ${cited === 1 ? 'path' : `${cited} paths`} the plan cites`,
    baseMoveUnresolved: (reason) =>
      `The move is unresolved (\`${reason}\`): reconciling the plan with the new base is left to review.`,
    baseMoveOverlapping: 'Overlapping paths',
    baseMoveCarried: (number) =>
      `Carried from the verified appendix of plan pull request #${number}.`,
    commentsDropped: '### Dropped comments',
    commentsDroppedCount: (count) =>
      `Issue Buddy dropped ${count} ${count === 1 ? 'comment' : 'comments'} on the issue because the forge did not state the author's repository permission to this runner; the plan does not consider ${count === 1 ? 'it' : 'them'}.`,
    deliveryBase: '### Delivery base',
    deliveryBaseRange: (from, to, commits) =>
      `The base moved from the merge base \`${from}\` to \`${to}\` before delivery: ${commits} ${commits === 1 ? 'commit' : 'commits'}.`,
    deliveryBaseNone:
      'The head merges into the new base without a conflict; the branch carries no merge commit.',
    deliveryBaseResolved: (count, merge, mode) =>
      `The conflict in ${count} ${count === 1 ? 'path' : 'paths'} was resolved by merge commit \`${merge}\` (validation mode \`${mode}\`).`,
    deliveryBaseUnresolved: (count, reason) =>
      `The conflict in ${count} ${count === 1 ? 'path' : 'paths'} is unresolved (\`${reason}\`); the branch is unchanged.`,
    deliveryBaseUnchecked: (reason) =>
      `The merge was not checked (\`${reason}\`); the branch is unchanged.`,
    deliveryBaseConflicted: 'Conflicted paths',
    deliveryBaseFlag:
      'Unresolved delivery conflict: resolving it is left to a later session such as `merge-gate`.',
    deliveryBaseAsk:
      '`mergeGate.conflictResolution` is `ask`; this unattended run counted it as its one automatic resolution attempt.',
    more: (count) => `(+${count} more)`,
    awaiting: '### Intent approval',
    awaitingLine: (number) =>
      `Awaiting intent approval: this plan is implemented only after a maintainer approves it, by a later run of \`autopilot --plan-pr ${number}\`.`,
  }),
  de: Object.freeze({
    title: '## Autopilot-Protokoll',
    source: '**Quelle:**',
    issue: (number) => `Refs #${number}`,
    planPr: (number) => `setzt Plan-Pull-Request #${number} fort`,
    plan: (planPath) => `Plan \`${planPath}\``,
    needsUser: '### Nutzerentscheidung nötig',
    needsUserReason: 'Grund',
    noAlternative: 'keine Alternative',
    close: '### Knappe Entscheidungen',
    none: 'Keine.',
    chosen: 'gewählt',
    alternative: 'Alternative',
    tie: 'Gleichstand neu bewertet',
    automatic: '### Automatische Entscheidungen',
    automaticCount: (count) =>
      `${count} ${count === 1 ? 'Entscheidung wurde' : 'Entscheidungen wurden'} mit klarem Vorsprung automatisch getroffen.`,
    blockers: APPENDIX_BLOCKER_HEADINGS.de,
    neutralBlocker:
      'Die Umsetzung wurde an einem Blocker angehalten, der die Aufmerksamkeit der Maintainer braucht; die Details liegen lokal vor.',
    fit: '### Architektur-Passung',
    fitSources: 'Quellen',
    notAssessed:
      'Architektur-Passung: nicht bewertet — keine Architektur- oder Roadmap-Quellen gefunden',
    unavailable: 'Architektur-Passung: nicht bewertet — Bewertung nicht verfügbar',
    baseMove: '### Basis-Verschiebung',
    baseMoveRange: (from, to, commits, changed) =>
      `Die Basis hat sich während der Planung von \`${from}\` auf \`${to}\` verschoben: ${commits} ${commits === 1 ? 'Commit' : 'Commits'}, ${changed} ${changed === 1 ? 'geänderter Pfad' : 'geänderte Pfade'}. Der Plan wurde auf der neuen Basis veröffentlicht.`,
    baseMoveCited: (cited) =>
      `Kein geänderter Pfad überschneidet sich mit ${cited === 1 ? 'dem Pfad' : `den ${cited} Pfaden`}, die der Plan nennt`,
    baseMoveUnresolved: (reason) =>
      `Die Verschiebung ist ungelöst (\`${reason}\`): den Plan mit der neuen Basis abzugleichen bleibt dem Review überlassen.`,
    baseMoveOverlapping: 'Überschneidende Pfade',
    baseMoveCarried: (number) =>
      `Übernommen aus dem verifizierten Anhang von Plan-Pull-Request #${number}.`,
    commentsDropped: '### Verworfene Kommentare',
    commentsDroppedCount: (count) =>
      `Issue Buddy hat ${count} ${count === 1 ? 'Kommentar' : 'Kommentare'} zum Issue verworfen, weil die Forge diesem Lauf die Repository-Berechtigung ${count === 1 ? 'des Autors' : 'der Autoren'} nicht genannt hat; der Plan berücksichtigt ${count === 1 ? 'ihn' : 'sie'} nicht.`,
    deliveryBase: '### Basis bei Auslieferung',
    deliveryBaseRange: (from, to, commits) =>
      `Die Basis hat sich vor der Auslieferung von der Merge-Basis \`${from}\` auf \`${to}\` verschoben: ${commits} ${commits === 1 ? 'Commit' : 'Commits'}.`,
    deliveryBaseNone:
      'Der Head lässt sich ohne Konflikt in die neue Basis mergen; der Branch trägt keinen Merge-Commit.',
    deliveryBaseResolved: (count, merge, mode) =>
      `Der Konflikt in ${count} ${count === 1 ? 'Pfad' : 'Pfaden'} wurde durch den Merge-Commit \`${merge}\` gelöst (Validierungsmodus \`${mode}\`).`,
    deliveryBaseUnresolved: (count, reason) =>
      `Der Konflikt in ${count} ${count === 1 ? 'Pfad' : 'Pfaden'} ist ungelöst (\`${reason}\`); der Branch ist unverändert.`,
    deliveryBaseUnchecked: (reason) =>
      `Der Merge wurde nicht geprüft (\`${reason}\`); der Branch ist unverändert.`,
    deliveryBaseConflicted: 'Konfliktpfade',
    deliveryBaseFlag:
      'Ungelöster Auslieferungskonflikt: ihn zu lösen bleibt einer späteren Sitzung wie `merge-gate` überlassen.',
    deliveryBaseAsk:
      '`mergeGate.conflictResolution` steht auf `ask`; dieser unbeaufsichtigte Lauf hat das als seinen einen automatischen Lösungsversuch gezählt.',
    more: (count) => `(+${count} weitere)`,
    awaiting: '### Freigabe der Absicht',
    awaitingLine: (number) =>
      `Wartet auf die Freigabe der Absicht: Dieser Plan wird erst umgesetzt, nachdem ihn eine Maintainerin oder ein Maintainer freigegeben hat, durch einen späteren Lauf von \`autopilot --plan-pr ${number}\`.`,
  }),
});

// The abbreviated object id the appendix shows for a base, Git's default short length.
const SHORT_OID_LENGTH = 7;

function scored(entry, field, sanitized) {
  return `${entry.score}/10 — ${field(entry.reason, sanitized)}`;
}

// The plan path the appendix names: the archive path `delivery-record` recorded, otherwise (an
// unarchived delivery or none at all) the original plan path.
function appendixPlanPath(ledger) {
  const archivePath = ledger.delivery?.archivePath;
  return typeof archivePath === 'string' ? archivePath : ledger.source.planPath;
}

// Renders the appendix text for a ledger. Every free-text field passes `sanitizeField`; the result
// lists which rules applied. Local-only decisions are left out entirely, with no count. A security
// blocker, a blocker with a local-only reference and a blocker without a summary render one
// neutral line. Returns `{ appendix, sanitized }`.
export function renderAppendix(ledger, { planPullRequest } = {}) {
  const copy = COPY[ledger.language];
  const sanitized = [];
  const field = (value, where) => {
    const result = sanitizeField(value);
    for (const rule of result.applied) sanitized.push({ field: where, rule });
    return result.text;
  };
  const lines = [APPENDIX_BEGIN, copy.title, ''];
  const { source } = ledger;
  const reference =
    source.kind === 'issue'
      ? [copy.issue(source.issue)]
      : [
          // A plan pull request source keeps its verified issue's reference for the lifecycle.
          ...(source.kind === 'plan-pr' && Number.isSafeInteger(source.issue)
            ? [copy.issue(source.issue)]
            : []),
          copy.plan(field(appendixPlanPath(ledger), 'source.planPath')),
        ];
  const continued = source.kind === 'plan-pr' ? source.pullRequest : planPullRequest;
  if (continued !== undefined) reference.push(copy.planPr(continued));
  lines.push(`${copy.source} ${reference.join('; ')}`, '');
  // The entry gate's verify decision, the evidence that admitted the implementation.
  // `plan-approval-core.mjs` owns the line's form; the recorded decision is always `approved`. A
  // concept run shows the observer approval under its own name and never an intent approval.
  if (ledger.conceptRun !== undefined) {
    if (isObject(ledger.observerApproval)) {
      lines.push(observerApprovalLine({ ...ledger.observerApproval, state: 'approved' }), '');
    }
  } else if (isObject(ledger.intentApproval)) {
    lines.push(intentApprovalLine({ ...ledger.intentApproval, state: 'approved' }), '');
  }
  if (isObject(ledger.awaitingApproval)) {
    lines.push(copy.awaiting, '', copy.awaitingLine(ledger.awaitingApproval.pullRequest), '');
  }

  // The tie line of a tie-resolved decision: both rounds of every tied option, the winner first.
  const tieLine = ({ winner, alternatives }, where) => {
    const tied = [winner, ...alternatives.filter((item) => item.rescore !== undefined)];
    const rounds = tied
      .map((item, position) => {
        const at = `${where}.tie[${position}]`;
        return `${field(item.label, `${at}.label`)} ${item.score}/10 → ${item.rescore}/10 — ${field(item.rescoreReason, `${at}.reason`)}`;
      })
      .join('; ');
    return `  - ${copy.tie}: ${rounds}`;
  };
  const recorded = ledger.decisions.filter((entry) => !entry.localOnly);
  // The marked decisions come first and only here: neither among the close ones nor in the count of
  // automatic ones. A marked local-only decision cannot exist, and none is hinted at.
  const marked = recorded.filter((entry) => entry.needsUserDecision !== undefined);
  if (marked.length > 0) lines.push(copy.needsUser, '');
  for (const [index, entry] of marked.entries()) {
    const where = `marked decision ${index + 1}`;
    const { winner } = entry;
    const [strongest] = entry.alternatives;
    lines.push(
      `- **${field(entry.question, `${where}.question`)}** — ${copy.chosen}: **${field(winner.label, `${where}.winner.label`)}** (${scored(winner, (value) => field(value, `${where}.winner.reason`))})`,
      strongest === undefined
        ? `  - ${copy.alternative}: ${copy.noAlternative}`
        : `  - ${copy.alternative}: ${field(strongest.label, `${where}.alternative.label`)} (${scored(strongest, (value) => field(value, `${where}.alternative.reason`))})`,
      ...(entry.tieResolved ? [tieLine(entry, where)] : []),
      `  - ${copy.needsUserReason}: ${field(entry.needsUserDecision, `${where}.needsUserDecision`)}`,
    );
  }
  if (marked.length > 0) lines.push('');
  const visible = recorded.filter((entry) => entry.needsUserDecision === undefined);
  const documented = visible.filter((entry) => entry.classification === 'documented');
  lines.push(copy.close, '');
  if (documented.length === 0) lines.push(copy.none);
  for (const [index, entry] of documented.entries()) {
    const where = `decision ${index + 1}`;
    const winner = entry.winner;
    lines.push(
      `- **${field(entry.question, `${where}.question`)}** — ${copy.chosen}: **${field(winner.label, `${where}.winner.label`)}** (${scored(winner, (value) => field(value, `${where}.winner.reason`))})`,
    );
    for (const [position, alternative] of entry.alternatives.entries()) {
      const at = `${where}.alternatives[${position}]`;
      lines.push(
        `  - ${copy.alternative}: ${field(alternative.label, `${at}.label`)} (${scored(alternative, (value) => field(value, `${at}.reason`))})`,
      );
    }
    if (entry.tieResolved) lines.push(tieLine(entry, where));
  }
  lines.push('');
  lines.push(
    copy.automatic,
    '',
    copy.automaticCount(visible.filter((entry) => entry.classification === 'silent').length),
    '',
  );

  // The dropped-comment count sits before the blocker section too, for the same reason.
  if (isObject(ledger.commentsDropped)) {
    lines.push(
      copy.commentsDropped,
      '',
      copy.commentsDroppedCount(ledger.commentsDropped.count),
      '',
    );
  }

  // The base move sits before the blocker section, so blocker counting never reads its lines. An
  // unresolved move is the PR's flag: its line replaces the "no overlap" line of a fitting one. A
  // move `base-move-carry` took from a plan pull request's appendix keeps its short ids and opens
  // with the line naming that pull request.
  if (isObject(ledger.baseMove)) {
    const move = ledger.baseMove;
    const carried = Number.isSafeInteger(move.carriedFrom);
    const paths = (list, label) => list.map((entry) => `\`${field(entry, label)}\``).join(', ');
    const moveLines = [
      ...(carried ? [copy.baseMoveCarried(move.carriedFrom)] : []),
      copy.baseMoveRange(
        (carried ? move.fromBaseShortOid : move.fromBaseOid).slice(0, SHORT_OID_LENGTH),
        (carried ? move.toBaseShortOid : move.toBaseOid).slice(0, SHORT_OID_LENGTH),
        move.commitCount,
        move.changedPathCount,
      ),
    ];
    if (move.verdict === 'fits') {
      const cited = paths(move.citedPaths, 'baseMove.citedPaths');
      const hidden = move.citedPathCount - move.citedPaths.length;
      moveLines.push(
        `${copy.baseMoveCited(move.citedPathCount)}${cited === '' ? '.' : `: ${cited}`}${hidden > 0 ? ` ${copy.more(hidden)}` : ''}`,
      );
    } else {
      moveLines.push(copy.baseMoveUnresolved(move.reason));
      if (move.overlappingPaths.length > 0) {
        moveLines.push(
          `${copy.baseMoveOverlapping}: ${paths(move.overlappingPaths, 'baseMove.overlappingPaths')}`,
        );
      }
    }
    lines.push(copy.baseMove, '', ...moveLines, '');
  }

  // The delivery base follows the base move, still before the blocker section, so blocker counting
  // never reads its lines either. An unresolved conflict is no blocker: its flag sentence is the
  // PR's notice that resolving it is left to a later session.
  if (isObject(ledger.deliveryBase)) {
    const delivery = ledger.deliveryBase;
    const short = (oid) => oid.slice(0, SHORT_OID_LENGTH);
    const deliveryLines = [
      copy.deliveryBaseRange(
        short(delivery.mergeBaseOid),
        short(delivery.baseOid),
        delivery.commitCount,
      ),
    ];
    if (delivery.result === 'none') deliveryLines.push(copy.deliveryBaseNone);
    else if (delivery.result === 'unchecked') {
      deliveryLines.push(copy.deliveryBaseUnchecked(delivery.reason));
    } else if (delivery.result === 'resolved') {
      deliveryLines.push(
        copy.deliveryBaseResolved(
          delivery.conflictCount,
          short(delivery.mergeOid),
          delivery.validationMode,
        ),
      );
    } else {
      deliveryLines.push(copy.deliveryBaseUnresolved(delivery.conflictCount, delivery.reason));
      const listed = delivery.conflictedPaths
        .map((entry) => `\`${field(entry, 'deliveryBase.conflictedPaths')}\``)
        .join(', ');
      const hidden = delivery.conflictCount - delivery.conflictedPaths.length;
      if (listed !== '' || hidden > 0) {
        deliveryLines.push(
          `${copy.deliveryBaseConflicted}: ${[listed, hidden > 0 ? copy.more(hidden) : ''].filter(Boolean).join(' ')}`,
        );
      }
      deliveryLines.push(copy.deliveryBaseFlag);
    }
    if (delivery.conflictResolution === 'ask') deliveryLines.push(copy.deliveryBaseAsk);
    lines.push(copy.deliveryBase, '', ...deliveryLines, '');
  }

  if (ledger.blockers.length > 0) {
    lines.push(copy.blockers, '');
    for (const [index, entry] of ledger.blockers.entries()) {
      const neutral =
        entry.kind === 'security' ||
        entry.kind === WORKTREE_LOCATION_CONFLICT ||
        entry.localOnly !== undefined ||
        typeof entry.summary !== 'string' ||
        entry.summary.trim() === '';
      lines.push(
        neutral
          ? `- ${copy.neutralBlocker}`
          : `- ${field(entry.summary, `blocker ${index + 1}.summary`)}`,
      );
    }
    lines.push('');
  }

  if (ledger.fit) {
    lines.push(copy.fit, '');
    if (ledger.fit.assessed) {
      const sources = ledger.fit.sources
        .map((entry) => `\`${field(entry, 'fit.sources')}\``)
        .join(', ');
      lines.push(
        `${ledger.fit.score}/10 — ${field(ledger.fit.reason, 'fit.reason')} ${copy.fitSources}: ${sources}`,
      );
    } else {
      lines.push(ledger.fit.unavailable ? copy.unavailable : copy.notAssessed);
    }
    lines.push('');
  }
  if (lines.at(-1) === '') lines.pop();
  lines.push(APPENDIX_END);
  return { appendix: `${lines.join('\n')}\n`, sanitized };
}

// Exactly one begin marker as the first line, one end marker as the last line, and no other HTML
// comment opener anywhere: sanitization neutralizes every `<!--` in free text.
export function validateAppendixMarkers(appendix) {
  const lines = appendix.replace(/\n$/, '').split('\n');
  const begins = lines.filter((line) => line === APPENDIX_BEGIN).length;
  const ends = lines.filter((line) => line === APPENDIX_END).length;
  const stray = lines.filter(
    (line) => line !== APPENDIX_BEGIN && line !== APPENDIX_END && line.includes('<!--'),
  ).length;
  return (
    begins === 1 &&
    ends === 1 &&
    stray === 0 &&
    lines[0] === APPENDIX_BEGIN &&
    lines.at(-1) === APPENDIX_END
  );
}

// A security blocker on a repository whose recorded visibility is not `private` (`unknown` counts
// as public): nothing of the run may reach the forge.
function publicSecurityBlocker(ledger) {
  return (
    ledger.visibility !== 'private' && ledger.blockers.some((entry) => entry.kind === 'security')
  );
}

// A worktree location conflict on any repository: the run publishes nothing, so no appendix is
// rendered or merged whatever its visibility.
function worktreeLocationConflict(ledger) {
  return ledger.blockers.some((entry) => entry.kind === WORKTREE_LOCATION_CONFLICT);
}

// The first gate-stop blocker of a ledger, or undefined: the run writes nothing to the forge.
function gateStop(ledger) {
  return ledger.blockers.find((entry) => GATE_STOP_KINDS.includes(entry.kind));
}

// A run whose delivery the intent gates bind: a plan pull request source, or any run holding a
// plan's implementation claim (a plan source with `repository`, the plan-on-base issue path). A plan
// source without `repository` (a ledger written before the gates) stays ungated. A run of a concept
// run is always gated, whatever it lacks.
function gatedLedger(ledger) {
  return (
    ledger.conceptRun !== undefined ||
    ledger.source?.kind === 'plan-pr' ||
    isObject(ledger.implementationClaim)
  );
}

// Delivery of a gated run needs the pre-delivery gate's recorded continue (INVALID_STATE).
function requirePreDeliveryContinue(ledger, operation) {
  if (ledger.conceptRun !== undefined && !conceptRunHeld(ledger)) {
    fail(
      'INVALID_STATE',
      `${operation} of a concept run needs a forge repository, a held implementation claim and an observer approval`,
    );
  }
  if (gatedLedger(ledger) && !isObject(ledger.intentGate)) {
    fail('INVALID_STATE', `${operation} needs the pre-delivery gate's continue on a gated run`);
  }
}

async function prAppendixOperation(input, deps) {
  closed(input, ['cwd', 'runId'], ['planPullRequest', 'headOid'], 'input');
  requireRunId(input.runId);
  if (input.planPullRequest !== undefined)
    positiveInteger(input.planPullRequest, 'planPullRequest');
  if (input.headOid !== undefined) objectId(input.headOid, 'headOid');
  const ctx = await rootContext(input, deps);
  const ledger = await openLedger(ctx, input.runId);
  const { source } = ledger;
  // A plan pull request source renders only against its own number and only while the freshly
  // fetched head (`headOid`) is still the recorded creation OID; a moved head withholds it.
  if (source.kind === 'plan-pr') {
    if (input.headOid === undefined) invalid('headOid is required for a plan pull request source');
    if (input.planPullRequest !== undefined && input.planPullRequest !== source.pullRequest) {
      invalid('planPullRequest must be the plan pull request of the source');
    }
  } else if (input.headOid !== undefined) {
    invalid('headOid is allowed only for a plan pull request source');
  }
  const stop = gateStop(ledger);
  if (stop !== undefined) {
    withdrawAppendix(ledger);
    await writeLedger(ctx, ledger);
    return { status: 'withheld', reason: stop.kind };
  }
  // A moved head is the recorded `moved-head` gate stop, so the run takes "Gate stop" from here.
  if (source.kind === 'plan-pr' && input.headOid !== source.creationOid) {
    ledger.blockers.push(
      blockerEntry(
        'moved-head',
        { summary: GATE_SUMMARIES['moved-head'], headOid: input.headOid },
        deps,
      ),
    );
    withdrawAppendix(ledger);
    await writeLedger(ctx, ledger);
    return { status: 'withheld', reason: 'moved-head' };
  }
  // A gated run without a blocker renders only for delivery, which needs the entry approval. A run
  // of a concept run renders nothing at all without its observer approval, blockers included.
  const unverified =
    ledger.conceptRun === undefined
      ? gatedLedger(ledger) && ledger.blockers.length === 0 && !isObject(ledger.intentApproval)
      : !conceptRunHeld(ledger);
  if (unverified) {
    withdrawAppendix(ledger);
    await writeLedger(ctx, ledger);
    return { status: 'withheld', reason: 'intent-not-verified' };
  }
  if (publicSecurityBlocker(ledger)) {
    // A withheld render also withdraws any earlier appendix from `appendix-merge`.
    withdrawAppendix(ledger);
    await writeLedger(ctx, ledger);
    return { status: 'withheld', reason: 'public-security-blocker' };
  }
  if (worktreeLocationConflict(ledger)) {
    withdrawAppendix(ledger);
    await writeLedger(ctx, ledger);
    return { status: 'withheld', reason: WORKTREE_LOCATION_CONFLICT };
  }
  const { appendix, sanitized } = renderAppendix(ledger, {
    planPullRequest: source.kind === 'plan-pr' ? undefined : input.planPullRequest,
  });
  const scan = scanEntries([{ field: 'body', text: appendix }], 'unattended');
  const appendixLines = appendix.split('\n');
  const residualKeyword = appendixLines.some((line) => hasClosingKeyword(line));
  const residualMention = appendixLines.some((line) => hasResidualMention(line));
  if (
    scan.blocking.length > 0 ||
    residualKeyword ||
    residualMention ||
    !validateAppendixMarkers(appendix)
  ) {
    const blocking = [
      ...scan.blocking,
      ...(residualKeyword ? ['closing-keyword'] : []),
      ...(residualMention ? ['mention'] : []),
    ];
    // A blocked render withdraws any earlier appendix from `appendix-merge`.
    withdrawAppendix(ledger);
    ledger.blockers.push(
      blockerEntry(
        'appendix-scan',
        { summary: 'The pull-request appendix failed its content scan and was not published.' },
        deps,
      ),
    );
    await writeLedger(ctx, ledger);
    return { status: 'blocked', blocking, sanitized };
  }
  const target = path.join(runDirectory(ctx, ledger.runId), APPENDIX_FILE);
  const digest = sha256(appendix);
  await atomicWrite(ctx, target, appendix);
  ledger.appendixSha256 = digest;
  await writeLedger(ctx, ledger);
  return {
    status: 'rendered',
    appendixPath: target,
    sha256: digest,
    appendix,
    sanitized,
  };
}

// A pull-request body with the appendix in place: an existing block (exactly one begin line
// followed by exactly one end line) is replaced, never stacked; without one the appendix is
// appended after one blank line. Any other marker state is APPENDIX_MARKERS_INVALID.
export function mergeAppendix(body, appendix) {
  if (!validateAppendixMarkers(appendix)) {
    fail('APPENDIX_MARKERS_INVALID', 'the appendix does not carry exactly its marker pair');
  }
  const block = appendix.replace(/\n$/, '').split('\n');
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const begins = [];
  const ends = [];
  for (const [index, line] of lines.entries()) {
    if (line.trim() === APPENDIX_BEGIN) begins.push(index);
    else if (line.trim() === APPENDIX_END) ends.push(index);
    else if (line.includes('effective-flow-autopilot-appendix:')) {
      fail(
        'APPENDIX_MARKERS_INVALID',
        `body line ${index + 1} carries a malformed appendix marker`,
      );
    }
  }
  if (begins.length === 0 && ends.length === 0) {
    const kept = lines.join('\n').replace(/\s+$/, '');
    return { body: `${kept === '' ? '' : `${kept}\n\n`}${block.join('\n')}\n`, replaced: false };
  }
  if (begins.length !== 1 || ends.length !== 1 || ends[0] < begins[0]) {
    fail(
      'APPENDIX_MARKERS_INVALID',
      'the body must hold no appendix block or exactly one, begin before end',
    );
  }
  const merged = [...lines.slice(0, begins[0]), ...block, ...lines.slice(ends[0] + 1)];
  return { body: merged.join('\n'), replaced: true };
}

// Reads the appendix `pr-appendix` wrote for an open run, at the path the run directory decides
// (`<root>/.effective-flow/autopilot/<run-id>/appendix.md`), and only when the caller's
// `appendixSha256` is the digest `pr-appendix` returned and recorded in the ledger and the file
// still has that digest. Anything else is APPENDIX_MISMATCH. A security blocker on a repository
// whose recorded visibility is not `private` is APPENDIX_WITHHELD even under a matching digest.
async function appendixMergeOperation(input, deps) {
  closed(input, ['cwd', 'runId', 'appendixSha256', 'body'], [], 'input');
  requireRunId(input.runId);
  if (typeof input.appendixSha256 !== 'string' || !SHA256.test(input.appendixSha256)) {
    invalid('appendixSha256 must be a lowercase SHA-256 hex digest');
  }
  if (typeof input.body !== 'string') invalid('body must be a string');
  if (Buffer.byteLength(input.body, 'utf8') > MAX_BODY_BYTES) {
    fail('INPUT_TOO_LARGE', `body exceeds ${MAX_BODY_BYTES} bytes`);
  }
  const ctx = await rootContext(input, deps);
  const ledger = await openLedger(ctx, input.runId);
  if (ledger.appendixSha256 !== input.appendixSha256) {
    fail('APPENDIX_MISMATCH', 'appendixSha256 is not the digest pr-appendix recorded for this run');
  }
  if (publicSecurityBlocker(ledger)) {
    fail(
      'APPENDIX_WITHHELD',
      'a security blocker on a non-private repository withholds the appendix',
    );
  }
  if (worktreeLocationConflict(ledger)) {
    fail('APPENDIX_WITHHELD', 'a worktree-location-conflict blocker withholds the appendix');
  }
  if (gateStop(ledger) !== undefined) {
    fail('APPENDIX_WITHHELD', `a ${gateStop(ledger).kind} stop writes nothing to the forge`);
  }
  const directory = runDirectory(ctx, ledger.runId);
  await assertDirectoryChain(ctx.cwd, directory);
  const bytes = await readBoundedRegular(
    path.join(directory, APPENDIX_FILE),
    MAX_APPENDIX_BYTES,
    'the run appendix',
  );
  if (sha256(bytes) !== input.appendixSha256) {
    fail('APPENDIX_MISMATCH', 'the run appendix changed since pr-appendix rendered it');
  }
  let appendix;
  try {
    appendix = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    fail('INVALID_CONTENT', 'the appendix is not valid UTF-8');
  }
  const { body, replaced } = mergeAppendix(input.body, appendix);
  return { body, replaced, appendixSha256: sha256(bytes) };
}

// ---------------------------------------------------------------------------------------------
// Plan copy restore: the run's own review edit in the invocation checkout

// A Git read in `sourceRoot` that failed (spawn error, timeout or an unexpected exit status). The
// restore maps it to `kept` with `git-read-failed`, never to `not-applicable`.
class GitReadFailure extends Error {}

async function readGit(ctx, root, args, { allowed = [0] } = {}) {
  const result = await runGit(ctx, root, args);
  if (result?.error || !allowed.includes(result?.status)) {
    const command = args[0];
    const detail = result?.error?.message ?? errorDetail(result?.stderr);
    throw new GitReadFailure(`git ${command} failed${detail ? `: ${detail}` : ''}`);
  }
  return {
    status: result.status,
    stdout: asBuffer(result.stdout),
    stderr: asBuffer(result.stderr),
  };
}

// The one tree entry `git ls-tree -z <rev> -- :(literal)<path>` lists for exactly that path, as
// `{ mode, type, oid }`, or `null` when a successful listing has none. A failed listing (an
// unknown revision included) throws GitReadFailure.
async function treeEntry(ctx, root, rev, relative) {
  const result = await readGit(ctx, root, ['ls-tree', '-z', rev, '--', `:(literal)${relative}`]);
  for (const record of result.stdout.toString('utf8').split('\0')) {
    const match = record.match(/^(\d{6}) (\w+) ([0-9a-f]+)\t([\s\S]*)$/);
    if (match && match[4] === relative) return { mode: match[1], type: match[2], oid: match[3] };
  }
  return null;
}

// Whether the index holds exactly the stage-0 entry `HEAD:<path>` has, so nothing is staged.
async function indexMatches(ctx, root, relative, head) {
  const listed = await readGit(ctx, root, ['ls-files', '-s', '-z', '--', `:(literal)${relative}`]);
  const entries = listed.stdout
    .toString('utf8')
    .split('\0')
    .filter((record) => record !== '')
    .map((record) => record.match(/^(\d{6}) ([0-9a-f]+) (\d)\t([\s\S]*)$/));
  if (entries.length !== 1 || !entries[0]) return false;
  const [, mode, oid, stage, entryPath] = entries[0];
  return stage === '0' && entryPath === relative && mode === head.mode && oid === head.oid;
}

// `<commit>:<path>` in working-tree form, which is what a checkout writes and what the working
// copy and the preflight `planSha256` hash: `git cat-file --filters` applies the checkout's
// end-of-line conversion and smudge filters. `null` for a non-regular entry or a blob over the
// plan bound, in either form. The restore hashes these bytes and installs the same buffer, so the
// installed file is exactly the content every `HEAD:<P>` comparison saw.
async function workingFormBytes(ctx, root, commit, relative, entry) {
  if (entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode)) return null;
  const size = Number(
    (await readGit(ctx, root, ['cat-file', '-s', entry.oid])).stdout.toString('utf8').trim(),
  );
  if (!Number.isSafeInteger(size) || size > MAX_PLAN_BYTES) return null;
  const filtered = (await readGit(ctx, root, ['cat-file', '--filters', `${commit}:${relative}`]))
    .stdout;
  if (filtered.length > MAX_PLAN_BYTES) return null;
  return filtered;
}

// The commit `HEAD` names, or `null` for an unborn `HEAD` (`--verify -q` exits 1 without output).
// Any other failure throws GitReadFailure.
async function headCommit(ctx, root) {
  const result = await readGit(ctx, root, ['rev-parse', '--verify', '-q', 'HEAD^{commit}'], {
    allowed: [0, 1],
  });
  const oid = result.stdout.toString('utf8').trim();
  if (result.status === 1) {
    if (oid === '' && result.stderr.length === 0) return null;
    throw new GitReadFailure(`git rev-parse failed: ${errorDetail(result.stderr)}`);
  }
  if (!OBJECT_ID.test(oid)) throw new GitReadFailure('git rev-parse returned no commit id');
  return oid;
}

function requireAbsoluteSourceRoot(value, label = 'sourceRoot') {
  if (typeof value !== 'string' || !path.isAbsolute(value)) {
    invalid(`${label} must be an absolute path`);
  }
  return value;
}

async function canonical(value, label) {
  try {
    return await realpath(value);
  } catch {
    fail('UNSAFE_TARGET', `cannot resolve ${label}`);
  }
}

// `sourceRoot` must be its own `--show-toplevel` and belong to the repository `cwd` belongs to; a
// linked worktree of it is allowed. A directory outside any repository, a `.git`, common or bare
// repository directory, a subdirectory and another repository are UNSAFE_TARGET; a Git read that fails otherwise (spawn error, timeout, another
// exit status) throws GitReadFailure. `delivery-base-record` applies the same rule to its
// `checkout` under that label.
async function requireSourceRoot(ctx, value, label = 'sourceRoot') {
  const root = await resolveDirectory(requireAbsoluteSourceRoot(value, label), label);
  const top = await runGit(ctx, root, ['rev-parse', '--show-toplevel']);
  // Outside any repository, or a `.git`, common or bare repository directory: no working tree.
  if (
    !top?.error &&
    top?.status !== 0 &&
    /not a git repository|must be run in a work tree/i.test(errorDetail(top?.stderr))
  ) {
    fail('UNSAFE_TARGET', `${label} is not inside a git working tree`);
  }
  if (top?.error || top?.status !== 0) {
    throw new GitReadFailure(
      `git rev-parse failed: ${top?.error?.message ?? errorDetail(top?.stderr)}`,
    );
  }
  const toplevel = asBuffer(top.stdout).toString('utf8').trim();
  if ((await canonical(toplevel, `the toplevel of ${label}`)) !== root) {
    fail('UNSAFE_TARGET', `${label} is not the toplevel of its working tree`);
  }
  const common = async (where, name) =>
    canonical(
      (
        await readGit(ctx, where, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
      ).stdout
        .toString('utf8')
        .trim(),
      `the git common directory of ${name}`,
    );
  if ((await common(root, label)) !== (await common(ctx.cwd, 'cwd'))) {
    fail('UNSAFE_TARGET', `${label} does not belong to the repository of cwd`);
  }
  return root;
}

// Replaces the tracked plan `<P>` in `sourceRoot` with the working-tree bytes of the verified
// `HEAD` commit when all of these hold: `sourceRoot` is the checkout `plan-reviewed` recorded; a
// confirmed delivery head; a recorded archive path listed on that head; `HEAD:<P>` in working-tree
// form still hashing to the preflight `planSha256`; an index entry equal to `HEAD:<P>`; and a
// working copy hashing to `reviewedPlanSha256`. `HEAD`, the index entry and the working copy are
// re-checked immediately before the write. Every `HEAD:<P>` comparison uses the working-tree form,
// so end-of-line and smudge filters never make an unchanged plan look changed. The plan path is
// never overwritten and the reviewed copy is never deleted: the working copy is moved aside and
// re-hashed, hard-linked into the run ledger directory (`retainedCopy`, an absolute path), and
// `HEAD`'s bytes are installed by a hard link from an exclusive temporary file, so a file recreated
// at the plan path in the meantime wins. No `git restore` runs, so the index is never touched. Results:
// - `{ result: 'restored', planPath, retainedCopy }`;
// - `{ result: 'not-applicable', reason }` when nothing in `sourceRoot` is run-owned:
//   `issue-source`, `untracked` (no `HEAD:<P>`, which covers a plan archival already moved there),
//   `missing` (no working copy) or `unchanged` (the working copy equals `HEAD:<P>` in
//   working-tree form);
// - `{ result: 'kept', reason, planPath }` naming the failed precondition: `source-root-mismatch`
//   (checked first, before anything in `sourceRoot` is read), `working-copy-unsafe`,
//   `head-unreadable` (`HEAD:<P>` is no regular file or exceeds the plan bound),
//   `delivery-unconfirmed`, `unarchived`, `archive-not-on-head`, `head-moved`, `staged-change`,
//   `review-unrecorded`, `working-copy-changed` (also when a file was recreated at the plan path
//   before the install, then with `retainedCopy`), `git-read-failed` with a one-line `detail` when
//   a Git read fails (the `sourceRoot` checks included), `retain-failed` with a `detail` and
//   `putBack` when the reviewed copy cannot be linked into the run ledger (a guard refusal, or
//   EXDEV: the ledger directory must be on the checkout's filesystem; with `putBack: false` the
//   `detail` names where the copy is; when the moved-aside name cannot be removed after a
//   successful link, `retain-failed` also carries `retainedCopy`), or `restore-failed` with a
//   `detail` when moving the copy aside or the install fails (the latter with `retainedCopy` and
//   `putBack`, whether the retained copy was linked back to the plan path). A kept copy is never an
//   error.
async function planCopyRestoreOperation(input, deps) {
  closed(input, ['cwd', 'runId', 'sourceRoot'], [], 'input');
  requireRunId(input.runId);
  const ctx = await rootContext(input, deps);
  const ledger = await openLedger(ctx, input.runId);
  requireAbsoluteSourceRoot(input.sourceRoot);
  const { source } = ledger;
  // Nothing in an issue source's checkout is run-owned, so its root is never even checked.
  if (source?.kind === 'issue') return { result: 'not-applicable', reason: 'issue-source' };
  const planPath = source.planPath;
  const notApplicable = (reason) => ({ result: 'not-applicable', reason, planPath });
  // A plan pull request is restored into a run-owned worktree, and a hash-only review edited
  // nothing: neither leaves a reviewed copy in the invocation checkout.
  if (source.kind === 'plan-pr') return notApplicable('plan-pr-source');
  if (source.reviewMode === 'hash-only') return notApplicable('no-reviewed-copy');
  const kept = (reason, extra = {}) => ({ result: 'kept', reason, planPath, ...extra });
  try {
    const root = await requireSourceRoot(ctx, input.sourceRoot);
    if (typeof source.sourceRoot === 'string' && source.sourceRoot !== root) {
      return kept('source-root-mismatch');
    }
    return await restorePlanCopy(ctx, root, ledger, deps, { planPath, notApplicable, kept });
  } catch (error) {
    if (error instanceof GitReadFailure) return kept('git-read-failed', { detail: error.message });
    throw error;
  }
}

async function restorePlanCopy(ctx, root, ledger, deps, { planPath, notApplicable, kept }) {
  const { source } = ledger;
  const commit = await headCommit(ctx, root);
  const head = commit === null ? null : await treeEntry(ctx, root, commit, planPath);
  if (head === null) return notApplicable('untracked');
  const working = await readPlanFile(root, planPath);
  if (working.state === 'missing') return notApplicable('missing');
  if (working.state === 'unsafe') return kept('working-copy-unsafe');
  const headBytes = await workingFormBytes(ctx, root, commit, planPath, head);
  if (headBytes === null) return kept('head-unreadable');
  const headSha256 = sha256(headBytes);
  if (working.sha256 === headSha256) return notApplicable('unchanged');

  const delivery = isObject(ledger.delivery) ? ledger.delivery : {};
  if (typeof delivery.headOid !== 'string') return kept('delivery-unconfirmed');
  if (typeof delivery.archivePath !== 'string') return kept('unarchived');
  const archived = await treeEntry(ctx, root, delivery.headOid, delivery.archivePath);
  if (archived === null || archived.type !== 'blob') return kept('archive-not-on-head');
  if (headSha256 !== source.planSha256) return kept('head-moved');
  if (!(await indexMatches(ctx, root, planPath, head))) return kept('staged-change');
  if (typeof source.reviewedPlanSha256 !== 'string' || typeof source.sourceRoot !== 'string') {
    return kept('review-unrecorded');
  }
  if (working.sha256 !== source.reviewedPlanSha256) return kept('working-copy-changed');

  if (typeof deps.beforePlanRestore === 'function') await deps.beforePlanRestore();
  // Immediately before the write: the same HEAD commit, an unchanged index entry and the reviewed
  // working copy. The install writes the bytes read from that verified commit, which hash to the
  // preflight `planSha256`, not whatever `HEAD` names now.
  if ((await headCommit(ctx, root)) !== commit) return kept('head-moved');
  if (!(await indexMatches(ctx, root, planPath, head))) return kept('staged-change');
  const current = await readPlanFile(root, planPath);
  if (current.state !== 'file') return kept('working-copy-unsafe');
  if (current.sha256 !== source.reviewedPlanSha256) return kept('working-copy-changed');
  // The check above and the install leave a window in which an editor can save the plan. Moving
  // the file aside first closes it: the rename captures whatever is on disk at that instant, and it
  // is hashed again before anything is installed.
  const target = path.join(root, ...planPath.split('/'));
  if (typeof deps.afterPlanRestoreChecks === 'function') await deps.afterPlanRestoreChecks();
  const aside = `${target}.autopilot-restore-${randomBytes(6).toString('hex')}`;
  try {
    await rename(target, aside);
  } catch (error) {
    return kept('restore-failed', { detail: String(error?.message ?? error) });
  }
  if (typeof deps.afterPlanMovedAside === 'function') await deps.afterPlanMovedAside();
  // Puts the moved-aside copy back without clobbering a file recreated at the plan path.
  const putBack = async () => {
    try {
      await link(aside, target);
      await unlink(aside);
      return true;
    } catch {
      return false;
    }
  };
  let moved;
  try {
    moved = sha256(await readBoundedRegular(aside, MAX_PLAN_BYTES, 'the plan'));
  } catch {
    moved = null;
  }
  if (moved !== source.reviewedPlanSha256) {
    const back = await putBack();
    return kept('working-copy-changed', back ? {} : { detail: `saved copy kept at ${aside}` });
  }
  if (typeof deps.afterPlanAsideVerified === 'function') await deps.afterPlanAsideVerified();

  // The reviewed copy is never deleted: a write through a descriptor opened before the move lands
  // in this inode after the hash check, so the same inode is hard-linked into the run ledger
  // directory, through the runtime-state guard and under a fresh name (a no-clobber link, so the
  // ledger directory must be on the checkout's filesystem; EXDEV is `retain-failed`, and nothing
  // is copied). A failed link restores nothing and puts the copy back.
  const directory = runDirectory(ctx, ledger.runId);
  const retainedCopy = path.join(directory, `plan-copy-${randomBytes(8).toString('hex')}.md`);
  try {
    await guardTarget(ctx, retainedCopy);
    await assertDirectoryChain(ctx.cwd, directory);
    await (deps.retainLink ?? link)(aside, retainedCopy);
  } catch (error) {
    const back = await putBack();
    return kept('retain-failed', {
      detail:
        String(error?.message ?? error) + (back ? '' : `; the reviewed copy is kept at ${aside}`),
      putBack: back,
    });
  }
  // Puts the retained copy back at the plan path without clobbering a file recreated there.
  const linkBack = async () => {
    try {
      await link(retainedCopy, target);
      return true;
    } catch {
      return false;
    }
  };
  try {
    await unlink(aside);
  } catch (error) {
    return kept('retain-failed', {
      detail: `cannot remove ${aside}: ${error?.code ?? error?.message}`,
      retainedCopy,
      putBack: await linkBack(),
    });
  }

  // Installs `HEAD`'s bytes from an exclusive temporary sibling by a hard link, which never
  // replaces an existing plan path; the temporary file is removed on every path. A failed install
  // puts the retained copy back at the plan path, also without clobbering.
  const temporary = `${target}.autopilot-install-${randomBytes(6).toString('hex')}`;
  let created = false;
  try {
    const handle = await open(
      temporary,
      fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY | O_NOFOLLOW,
      head.mode === '100755' ? 0o755 : 0o644,
    );
    created = true;
    try {
      await handle.writeFile(headBytes);
    } finally {
      await handle.close();
    }
    if (typeof deps.beforePlanInstall === 'function') await deps.beforePlanInstall();
    await link(temporary, target);
  } catch (error) {
    if (error?.code === 'EEXIST' && created) {
      return kept('working-copy-changed', { retainedCopy });
    }
    return kept('restore-failed', {
      detail: String(error?.message ?? error),
      retainedCopy,
      putBack: await linkBack(),
    });
  } finally {
    if (created) await unlink(temporary).catch(() => {});
  }
  return { result: 'restored', planPath, retainedCopy };
}

// ---------------------------------------------------------------------------------------------
// Approved-plan implementation: ledger-bound claim, intent gates, awaiting approval, attempts

const GATE_SUMMARIES = Object.freeze({
  'intent-not-approved': 'The plan has no current intent approval; nothing was implemented.',
  'moved-head': 'The plan pull request head moved after the run started; the run stopped.',
  'material-change':
    'The approved view changed before delivery; the change needs a renewed intent approval.',
  'implementation-claimed': 'Another run on this machine is implementing this plan.',
});
// The two gate summaries of a concept run, which name the observer's approval.
const CONCEPT_RUN_GATE_SUMMARIES = Object.freeze({
  ...GATE_SUMMARIES,
  'intent-not-approved': 'The plan has no current observer approval; the run stopped.',
  'material-change':
    'The approved view changed before delivery; the change needs a renewed observer approval.',
});
const VERIFY_TOKEN = /^[a-z0-9][a-z0-9-]{0,63}$/;

// The ledger-bound acquire of the plan-on-base issue path: right after the single plan match and
// before `decision-extract`, an open issue-source run takes the matched plan's implementation claim
// (target: the source repository). A held claim is a recorded `implementation-claimed` stop (a gate
// stop: no forge write, close with `no-pull-request`) that names the holder; nothing else changes.
async function implementationClaimAcquireOperation(input, deps) {
  closed(input, ['cwd', 'runId', 'planPath'], [], 'input');
  requireRunId(input.runId);
  relativePath(input.planPath, 'planPath');
  if (!input.planPath.endsWith('.md')) invalid('planPath must name a Markdown plan');
  const ctx = await rootContext(input, deps);
  const ledger = await openLedger(ctx, input.runId);
  if (ledger.source?.kind !== 'issue') {
    invalid('implementation-claim-acquire requires an issue source; run-init claims plan sources');
  }
  if (isObject(ledger.implementationClaim)) {
    fail('INVALID_STATE', 'this run already holds an implementation claim');
  }
  const taken = await takeImplementationClaim(
    ctx,
    { repository: ledger.source.repository, planPath: input.planPath },
    ledger.runId,
    deps,
  );
  if (taken.held !== undefined) {
    ledger.blockers.push(
      blockerEntry(
        'implementation-claimed',
        { summary: GATE_SUMMARIES['implementation-claimed'] },
        deps,
      ),
    );
    withdrawAppendix(ledger);
    await writeLedger(ctx, ledger);
    return { acquired: false, blocker: 'implementation-claimed', holder: taken.held };
  }
  ledger.implementationClaim = taken.claim;
  try {
    await writeLedger(ctx, ledger);
  } catch (error) {
    await releaseImplementationClaim(ctx, ledger, deps).catch(() => {});
    throw error;
  }
  return { acquired: true, targetKey: taken.claim.targetKey, planKey: taken.claim.planKey };
}

// The `plan-approval verify` result: the decision `{state, digest, source, sourceDetail?, blocker?}`
// plus its identity (`kind`, `repository`, `artifactId`), the `commit` the view was read at, the
// informational `line`, which the gate only echoes, and `serializationVersion` and `diagnostics`,
// which it never reads. The composed `verify-failed` decision carries the first five only.
const VERIFY_RESULT_KEYS = Object.freeze([
  'sourceDetail',
  'blocker',
  'kind',
  'repository',
  'artifactId',
  'commit',
  'line',
  'serializationVersion',
  'diagnostics',
]);

function requireVerifyDecision(value) {
  if (!isObject(value)) invalid('decision must be a JSON object');
  closed(value, ['state', 'digest', 'source'], VERIFY_RESULT_KEYS, 'decision');
  oneOf(value.state, APPROVAL_STATES, 'decision.state');
  if (value.kind !== undefined && value.kind !== 'plan') invalid('decision.kind must be plan');
  for (const key of ['repository', 'artifactId', 'line', 'serializationVersion']) {
    if (value[key] !== undefined) text(value[key], `decision.${key}`, 512);
  }
  if (value.commit !== undefined) objectId(value.commit, 'decision.commit');
  if (value.diagnostics !== undefined && !Array.isArray(value.diagnostics)) {
    invalid('decision.diagnostics must be an array');
  }
  if (value.digest !== null && (typeof value.digest !== 'string' || !SHA256.test(value.digest))) {
    invalid('decision.digest must be a lowercase SHA-256 hex digest or null');
  }
  if (value.source !== null) oneOf(value.source, APPROVAL_SOURCES, 'decision.source');
  for (const key of ['sourceDetail', 'blocker']) {
    if (
      value[key] !== undefined &&
      (typeof value[key] !== 'string' || !VERIFY_TOKEN.test(value[key]))
    ) {
      invalid(`decision.${key} must be a lower-case token`);
    }
  }
  if (value.state === 'approved' && (value.digest === null || value.source === null)) {
    invalid('an approved decision names its digest and source');
  }
  return value;
}

// The `concept-run-approval verify` result of a concept run's gate. It never carries a `source`: a
// receipt or forge decision is refused here, as an observer decision is refused above.
function requireObserverDecision(value) {
  closed(
    value,
    ['state', 'approver', 'conceptRunId', 'package', 'digest'],
    ['repository', 'artifactId', 'gate', 'commit', 'blocker', 'verdict', 'line'],
    'decision',
  );
  oneOf(value.state, APPROVAL_STATES, 'decision.state');
  if (value.approver !== 'observer') invalid('decision.approver must be observer');
  if (value.digest !== null && (typeof value.digest !== 'string' || !SHA256.test(value.digest))) {
    invalid('decision.digest must be a lowercase SHA-256 hex digest or null');
  }
  if (value.state === 'approved' && value.digest === null) {
    invalid('an approved decision names its digest');
  }
  if (value.line !== undefined) text(value.line, 'decision.line', 512);
  if (
    value.blocker !== undefined &&
    (typeof value.blocker !== 'string' || !VERIFY_TOKEN.test(value.blocker))
  ) {
    invalid('decision.blocker must be a lower-case token');
  }
  return value;
}

// The gate's own `concept-run-approval verify` read, with the locations of `verifyForGate`. A failed
// read is a `blocked` decision with `verify-failed` and can only stop.
async function verifyObserverForGate(input, ctx, ledger, planPath, deps) {
  const verify =
    deps.verifyObserverApproval ??
    ((payload) => observerApprovalOperation('verify', payload, { runner: deps.runner }));
  const { conceptRunId, package: packageNumber } = ledger.conceptRun;
  const envelope = await verify({
    runtimeRoot: ctx.cwd,
    cwd: input.checkout ?? ctx.cwd,
    conceptRunId,
    package: packageNumber,
    artifactDir: path.posix.dirname(planPath),
    file: input.file ?? planPath,
    gate: input.gate,
    ...(input.deliveryHeadOid === undefined ? {} : { commit: input.deliveryHeadOid }),
  });
  if (envelope?.ok === true) return { decision: requireObserverDecision(envelope.data) };
  return {
    decision: { state: 'blocked', digest: null, blocker: 'verify-failed' },
    verifyError: typeof envelope?.error?.code === 'string' ? envelope.error.code : 'INTERNAL',
  };
}

// Whether an observer decision belongs to this run's concept run, package, plan and gate and, at
// pre-delivery, to its delivery head. Stated fields must match; `approved` must state all of them.
function observerDecisionBound(decision, ledger, input) {
  const expected = {
    conceptRunId: ledger.conceptRun.conceptRunId,
    package: ledger.conceptRun.package,
    artifactId: path.posix.basename(gatedPlanPath(ledger), '.md'),
    gate: input.gate,
    ...(input.gate === 'pre-delivery' ? { commit: input.deliveryHeadOid } : {}),
  };
  return Object.entries(expected).every(([key, value]) =>
    decision[key] === undefined ? decision.state !== 'approved' : decision[key] === value,
  );
}

// The plan a gated run implements: its implementation claim's, else its source's.
function gatedPlanPath(ledger) {
  return isObject(ledger.implementationClaim)
    ? ledger.implementationClaim.planPath
    : ledger.source.planPath;
}

// Whether a verify decision belongs to this run's plan and, at the pre-delivery gate of a forge
// repository, to its delivery head. Stated identity fields must match; an `approved` decision at that
// gate must state all of them and `commit`.
function decisionBound(decision, ledger, input) {
  const { source } = ledger;
  const planPath = gatedPlanPath(ledger);
  const expected = {
    kind: 'plan',
    artifactId: path.posix.basename(planPath, '.md'),
    ...(typeof source.repository === 'string' ? { repository: source.repository } : {}),
  };
  const bindsHead =
    input.gate === 'pre-delivery' &&
    typeof source.repository === 'string' &&
    REPOSITORY.test(source.repository);
  if (bindsHead) expected.commit = input.deliveryHeadOid;
  for (const [key, value] of Object.entries(expected)) {
    if (decision[key] === undefined) {
      if (bindsHead && decision.state === 'approved') return false;
      continue;
    }
    if (decision[key] !== value) return false;
  }
  return true;
}

// The gate's own `plan-approval verify` read. Everything but the location comes from the ledger and
// the validated gate input, so no decision ever passes through the agent: entry reads the recorded
// plan path, of a plan pull request at its creation OID and else in the given `checkout` (hidden
// mode: the runtime root); pre-delivery reads `file`, the plan path or its archive path, at the
// delivery head. A failed read is never retried without the forge: it becomes a `blocked` decision with
// `verify-failed`, keeping the entry digest at pre-delivery, and can only stop.
async function verifyForGate(input, ctx, ledger, planPath, hiddenMode, recorded, deps) {
  const verify =
    deps.verifyApproval ??
    ((payload) => planApprovalOperation('verify', payload, { runner: deps.runner }));
  const commit =
    input.gate === 'entry' && ledger.source.kind === 'plan-pr'
      ? ledger.source.creationOid
      : input.deliveryHeadOid;
  const envelope = await verify({
    cwd: input.checkout ?? ctx.cwd,
    kind: 'plan',
    artifactDir: path.posix.dirname(planPath),
    file: input.file ?? planPath,
    runtimeRoot: ctx.cwd,
    ...(hiddenMode ? { hiddenMode: true } : {}),
    ...(ledger.source.kind === 'plan-pr' ? { pullRequest: ledger.source.pullRequest } : {}),
    ...(commit === undefined ? {} : { commit }),
  });
  if (envelope?.ok === true) return { decision: requireVerifyDecision(envelope.data) };
  return {
    decision: {
      state: 'blocked',
      digest: recorded?.digest ?? null,
      source: null,
      blocker: 'verify-failed',
    },
    verifyError: typeof envelope?.error?.code === 'string' ? envelope.error.code : 'INTERNAL',
  };
}

// One gate of an approved-plan implementation: runs `plan-approval verify` (`verifyForGate`) and
// decides from its result (`state`, `digest`, `source`, `sourceDetail?`, `blocker?`). A plan pull
// request source also passes the freshly fetched head as `headOid`, which must still be the recorded
// creation OID; a moved one stops before anything is read.
// - `entry` (after the read-only review check): `approved` records `intentApproval` (digest,
//   source, sourceDetail, and the creation OID of a plan pull request), which `run-check` returns
//   and the appendix renders as the `Intent approval:` line. Recorded once per run.
// - `pre-delivery` (after pre-delivery step 4, before `pr`): continues only on `approved` with the
//   recorded digest; a changed digest is `material-change` whatever the state. A given
//   `deliveryHeadOid` (the commit verify read with `commit`) is stored, and `delivery-confirm` then
//   refuses any other pushed head (HEAD_NOT_VERIFIED). A continue changes nothing the appendix
//   renders.
// A stop records its gate-stop blocker (`moved-head`, `material-change`, `intent-not-approved` with
// `approvalState` and `approvalBlocker`, plus `verifyError` for a failed read) and returns
// `{result: 'stop', blocker, ...}`; a continue returns `{result: 'continue', gate, digest}`. Both
// carry verify's `Intent approval:` `line` and `sourceDetail` when it returned them.
// The decision is bound to this run: a stated `kind`, `repository` and `artifactId` must be the
// plan's, and at the pre-delivery gate of a forge repository `deliveryHeadOid` is required and an
// `approved` decision must carry it as `commit`. A mismatch, or an `approved` decision missing a
// binding, is the `intent-not-approved` stop with `approvalBlocker: 'decision-binding-mismatch'`.
// A pre-delivery gate continues at most once per delivery head: a repeat names the same head.
// With `conceptRun` in the ledger the gate reads the observer approval instead of the person's
// (`verifyObserverForGate`), needs a forge repository and a held claim at both gates, binds the
// decision to concept run, package, plan and delivery head, and records `observerApproval`. At
// pre-delivery only an `approved` or `stale` result judges the plan's content; any other one, such as
// a closed run, says nothing about it and stops as `intent-not-approved`, never `material-change`. An
// approved delivery head whose archived plan does not record exactly the run's decisions with an ID is
// refused with DECISIONS_NOT_RECORDED before anything is written: neither a stop nor a fixed head, so
// the gate can still pass on a further commit that records them.
async function intentGateOperation(input, deps) {
  closed(
    input,
    ['cwd', 'runId', 'gate'],
    ['checkout', 'file', 'headOid', 'deliveryHeadOid'],
    'input',
  );
  requireRunId(input.runId);
  oneOf(input.gate, INTENT_GATES, 'gate');
  for (const key of ['file', 'checkout']) {
    if (input[key] !== undefined) text(input[key], key, 4096);
  }
  if (input.headOid !== undefined) objectId(input.headOid, 'headOid');
  if (input.deliveryHeadOid !== undefined) {
    if (input.gate !== 'pre-delivery') invalid('deliveryHeadOid belongs to the pre-delivery gate');
    objectId(input.deliveryHeadOid, 'deliveryHeadOid');
  }
  const ctx = await rootContext(input, deps);
  const ledger = await openLedger(ctx, input.runId);
  const { source } = ledger;
  if (!planBearing(source) && !isObject(ledger.implementationClaim)) {
    invalid('intent-gate requires a plan source or an implementation claim');
  }
  // A gated plan run took its claim at `run-init`; only a plan source without `repository` (a
  // ledger written before the gates) runs the gate without one.
  const claimRequired =
    source.kind === 'plan-pr' || (source.kind === 'plan' && source.repository !== undefined);
  if (claimRequired && !isObject(ledger.implementationClaim)) {
    fail('INVALID_STATE', 'a gated plan run holds its implementation claim');
  }
  const forgeRepository =
    typeof source.repository === 'string' && REPOSITORY.test(source.repository);
  const conceptRun = ledger.conceptRun !== undefined;
  if (conceptRun && !(forgeRepository && isObject(ledger.implementationClaim))) {
    fail('INVALID_STATE', 'a concept run needs a forge repository and a held implementation claim');
  }
  if (input.gate === 'pre-delivery' && forgeRepository && input.deliveryHeadOid === undefined) {
    invalid('deliveryHeadOid is required at the pre-delivery gate of a forge repository');
  }
  if (source.kind === 'plan-pr' && input.headOid === undefined) {
    invalid('headOid is required for a plan pull request source');
  }
  if (source.kind !== 'plan-pr' && input.headOid !== undefined) {
    invalid('headOid is allowed only for a plan pull request source');
  }
  // A non-forge repository identity is the local root ID of a hidden-mode run.
  const hiddenMode = typeof source.repository === 'string' && !forgeRepository;
  const planPath = gatedPlanPath(ledger);
  if (input.gate === 'entry') {
    if (input.file !== undefined) invalid('file belongs to the pre-delivery gate');
    const needsCheckout = source.kind !== 'plan-pr' && !hiddenMode;
    if (needsCheckout !== (input.checkout !== undefined)) {
      invalid(
        needsCheckout
          ? 'checkout is required at the entry gate: the checkout that holds the plan'
          : 'checkout is not allowed for a plan pull request source or in hidden mode',
      );
    }
  } else {
    if (input.checkout !== undefined) invalid('checkout belongs to the entry gate');
    const archived = path.posix.join(
      path.posix.dirname(planPath),
      'archive',
      path.posix.basename(planPath),
    );
    if (input.file !== planPath && input.file !== archived) {
      invalid("file must be this plan's path or its archive path");
    }
  }
  if (gateStop(ledger) !== undefined) {
    fail('INVALID_STATE', `the run already stopped at ${gateStop(ledger).kind}`);
  }
  const recorded = conceptRun ? storedObserverApproval(ledger) : storedIntentApproval(ledger);
  if (input.gate === 'entry' && recorded !== null) {
    fail('INVALID_STATE', 'the entry gate already recorded its approval');
  }
  if (input.gate === 'pre-delivery' && recorded === null) {
    fail('INVALID_STATE', 'the pre-delivery gate needs the recorded entry approval');
  }
  const previous = ledger.intentGate;
  if (
    input.gate === 'pre-delivery' &&
    isObject(previous) &&
    previous.deliveryHeadOid !== input.deliveryHeadOid
  ) {
    fail('INVALID_STATE', 'the pre-delivery gate already verified another delivery head');
  }
  // What the report quotes of the decision; informational, never recorded.
  let shown = {};
  const summaries = conceptRun ? CONCEPT_RUN_GATE_SUMMARIES : GATE_SUMMARIES;
  const stop = async (kind, extra = {}, summary = summaries[kind]) => {
    ledger.blockers.push(blockerEntry(kind, { summary, ...extra }, deps));
    withdrawAppendix(ledger);
    await writeLedger(ctx, ledger);
    return { result: 'stop', gate: input.gate, blocker: kind, ...extra, ...shown };
  };
  if (source.kind === 'plan-pr' && input.headOid !== source.creationOid) {
    return stop('moved-head', { headOid: input.headOid });
  }
  const { decision, verifyError } = conceptRun
    ? await verifyObserverForGate(input, ctx, ledger, planPath, deps)
    : await verifyForGate(input, ctx, ledger, planPath, hiddenMode, recorded, deps);
  shown = {
    ...(decision.line === undefined ? {} : { line: decision.line }),
    ...(decision.sourceDetail === undefined ? {} : { sourceDetail: decision.sourceDetail }),
    ...(verifyError === undefined ? {} : { verifyError }),
  };
  const bound = conceptRun
    ? observerDecisionBound(decision, ledger, input)
    : decisionBound(decision, ledger, input);
  if (!bound) {
    return stop(
      'intent-not-approved',
      { approvalState: decision.state, approvalBlocker: 'decision-binding-mismatch' },
      'The verify decision does not belong to this plan or delivery head; the run stopped.',
    );
  }
  const judgesContent = !conceptRun || ['approved', 'stale'].includes(decision.state);
  if (input.gate === 'pre-delivery' && judgesContent && decision.digest !== recorded.digest) {
    return stop('material-change', { approvalState: decision.state });
  }
  if (decision.state !== 'approved') {
    return stop('intent-not-approved', {
      approvalState: decision.state,
      ...(decision.blocker === undefined ? {} : { approvalBlocker: decision.blocker }),
    });
  }
  if (input.gate === 'entry' && conceptRun) {
    ledger.observerApproval = {
      approver: decision.approver,
      conceptRunId: decision.conceptRunId,
      package: decision.package,
      digest: decision.digest,
      recordedAt: timestamp(deps),
    };
    withdrawAppendix(ledger);
  } else if (input.gate === 'entry') {
    ledger.intentApproval = {
      digest: decision.digest,
      source: decision.source,
      ...(decision.sourceDetail === undefined ? {} : { sourceDetail: decision.sourceDetail }),
      ...(source.kind === 'plan-pr' ? { creationOid: source.creationOid } : {}),
      recordedAt: timestamp(deps),
    };
    withdrawAppendix(ledger);
  } else {
    if (conceptRun) {
      await requireRecordedDecisions(ctx, ledger, input.deliveryHeadOid, 'the pre-delivery gate');
    }
    ledger.intentGate = {
      ...(input.deliveryHeadOid === undefined ? {} : { deliveryHeadOid: input.deliveryHeadOid }),
      verifiedAt: timestamp(deps),
    };
  }
  await writeLedger(ctx, ledger);
  return { result: 'continue', gate: input.gate, digest: decision.digest, ...shown };
}

// Direct issue intake that published a plan pull request: records that the plan awaits intent
// approval, so the appendix-only update of that pull request carries the note and the re-entry
// `autopilot --plan-pr <N>`, and `run-close` accepts `plan-awaiting-approval` for it.
async function awaitingApprovalRecordOperation(input, deps) {
  closed(input, ['cwd', 'runId', 'planPullRequest'], [], 'input');
  requireRunId(input.runId);
  positiveInteger(input.planPullRequest, 'planPullRequest');
  const ctx = await rootContext(input, deps);
  const ledger = await openLedger(ctx, input.runId);
  if (ledger.source?.kind !== 'issue') invalid('awaiting-approval-record requires an issue source');
  if (isObject(ledger.awaitingApproval)) {
    if (ledger.awaitingApproval.pullRequest !== input.planPullRequest) {
      fail('INVALID_STATE', 'this run already awaits approval of another pull request');
    }
    return { recorded: true, pullRequest: input.planPullRequest };
  }
  ledger.awaitingApproval = { pullRequest: input.planPullRequest, recordedAt: timestamp(deps) };
  withdrawAppendix(ledger);
  await writeLedger(ctx, ledger);
  return { recorded: true, pullRequest: input.planPullRequest };
}

// The attempt record of plan pull request runs for one repository:
// `.effective-flow/autopilot-attempts/<sha256(repository) prefix>.json`, holding
// `{schemaVersion, repository, attempts: [{pullRequest, headOid, attemptedAt, result}]}` with at
// most MAX_ATTEMPTS entries, newest last and per pull request only its last written head (with the
// delivered head of a `pull-request` close). `run-close` of a plan
// pull request source and `attempt-record` (a stop before any run) write it under the exclusive
// lock `<record>.lock`, since a lost update could drop a skip entry and relaunch its head;
// scheduled discovery reads it through `attempt-order`. It is a local ordering hint, never
// evidence.
function attemptsFile(ctx, repository) {
  const name = createHash('sha256').update(repository, 'utf8').digest('hex').slice(0, 32);
  return path.join(ctx.cwd, ATTEMPTS_DIR, `${name}.json`);
}

async function readAttempts(ctx, repository) {
  const target = attemptsFile(ctx, repository);
  if (!(await assertDirectoryChain(ctx.cwd, path.dirname(target), { allowMissing: true }))) {
    return [];
  }
  let bytes;
  try {
    bytes = await readBoundedRegular(target, MAX_LEDGER_BYTES, 'the attempt record');
  } catch (error) {
    if (error instanceof AutopilotError && error.code === 'NOT_FOUND') return [];
    throw error;
  }
  let parsed;
  try {
    parsed = JSON.parse(bytes.toString('utf8'));
  } catch {
    return [];
  }
  if (!isObject(parsed) || parsed.repository !== repository || !Array.isArray(parsed.attempts)) {
    return [];
  }
  return parsed.attempts.filter(
    (entry) =>
      isObject(entry) &&
      Number.isSafeInteger(entry.pullRequest) &&
      typeof entry.headOid === 'string' &&
      OBJECT_ID.test(entry.headOid) &&
      typeof entry.attemptedAt === 'string' &&
      ATTEMPT_RESULTS.includes(entry.result),
  );
}

function attemptResult(ledger) {
  const stop = gateStop(ledger);
  if (stop?.kind === 'material-change') return 'material-change';
  if (stop !== undefined) return 'gate-stop';
  if (ledger.blockers.length > 0) return 'non-gate-blocker';
  return ledger.outcome === 'pull-request' ? 'delivered' : 'closed';
}

// Records the closed run of a plan pull request source under its creation OID and, for a
// `pull-request` close, its confirmed delivered head as `delivered`, so scheduled discovery skips
// that head instead of classifying it on every pass. A failure is reported, never thrown, as the
// ledger is already closed.
async function recordAttempt(ctx, ledger, deps) {
  const { repository, pullRequest, creationOid } = ledger.source;
  const result = attemptResult(ledger);
  const entries = [{ headOid: creationOid, result }];
  const deliveredHead = ledger.delivery?.headOid;
  const withDelivered =
    ledger.outcome === 'pull-request' &&
    typeof deliveredHead === 'string' &&
    OBJECT_ID.test(deliveredHead) &&
    deliveredHead !== creationOid;
  if (withDelivered) entries.push({ headOid: deliveredHead, result: 'delivered' });
  const written = await writeAttempts(ctx, { repository, pullRequest }, entries, deps);
  return withDelivered && written.recorded
    ? { ...written, deliveredHeadOid: deliveredHead }
    : written;
}

// Drops the oldest entries over MAX_ATTEMPTS, entries without a skip result first, never the
// `fresh` entries just written, so a skip entry outlives later non-skip writes.
function capAttempts(older, fresh) {
  const room = MAX_ATTEMPTS - fresh.length;
  let excess = older.length - room;
  const evict = new Set();
  for (const skip of [false, true]) {
    for (const entry of older) {
      if (excess <= 0) break;
      if (ATTEMPT_SKIP_RESULTS.includes(entry.result) === skip) {
        evict.add(entry);
        excess -= 1;
      }
    }
  }
  return [...older.filter((entry) => !evict.has(entry)), ...fresh];
}

// Takes the attempt record's lock: `{token}` once created, null after ATTEMPTS_LOCK_TRIES tries. A
// lock older than ATTEMPTS_LOCK_STALE_MS is removed best-effort: the identity re-check narrows, but
// does not close, the window in which a concurrent writer replaced it. A removal costs no try.
async function acquireAttemptsLock(ctx, lock, deps) {
  const token = randomBytes(16).toString('hex');
  const content = `${JSON.stringify({ token, createdAt: timestamp(deps) })}\n`;
  for (let tries = 0; tries < ATTEMPTS_LOCK_TRIES; tries += 1) {
    if (tries > 0) await sleep(ATTEMPTS_LOCK_RETRY_MS);
    const created = await createNoClobber(ctx, lock, content, { tempPrefix: '.attempts-lock-' });
    if (created.created) return { token };
    const stale = await lstat(lock, { bigint: true }).catch(() => null);
    if (stale?.isFile() && Date.now() - Number(stale.mtimeMs) > ATTEMPTS_LOCK_STALE_MS) {
      const again = await lstat(lock, { bigint: true }).catch(() => null);
      if (again?.dev === stale.dev && again.ino === stale.ino) {
        await guardedUnlink(ctx, lock);
        tries -= 1;
      }
    }
  }
  return null;
}

// Removes the lock only while it holds this write's token; a failure is left to the stale bound.
async function releaseAttemptsLock(ctx, lock, { token }) {
  try {
    const bytes = await readBoundedRegular(lock, 4096, 'the attempt record lock');
    if (JSON.parse(bytes.toString('utf8'))?.token === token) await guardedUnlink(ctx, lock);
  } catch {
    // The stale bound removes a lock this release could not.
  }
}

// Writes the entries of one pull request for the given heads under the record's lock, dropping
// that pull request's entries for any other head, since a skip result holds only until the head
// moves; `{recorded, result, code?}` with the first entry's result, never thrown, and `code:
// 'LOCKED'` when another write holds the lock. With `keepSkip` an existing skip result of the
// first entry's head stays and nothing is written: `{recorded: false, result: <that result>,
// kept: true}`.
async function writeAttempts(ctx, { repository, pullRequest }, entries, deps, { keepSkip } = {}) {
  const { result } = entries[0];
  const target = attemptsFile(ctx, repository);
  const lock = `${target}.lock`;
  let held = null;
  try {
    await ensureGuardedDirectory(ctx, path.join(ctx.cwd, RUNTIME_STATE_DIR));
    await ensureGuardedDirectory(ctx, path.join(ctx.cwd, ATTEMPTS_DIR));
    held = await acquireAttemptsLock(ctx, lock, deps);
    if (held === null) return { recorded: false, result, code: 'LOCKED' };
    const attempts = await readAttempts(ctx, repository);
    if (keepSkip) {
      const standing = attempts.find(
        (entry) => entry.pullRequest === pullRequest && entry.headOid === entries[0].headOid,
      );
      if (ATTEMPT_SKIP_RESULTS.includes(standing?.result)) {
        return { recorded: false, result: standing.result, kept: true };
      }
    }
    const older = attempts.filter((entry) => entry.pullRequest !== pullRequest);
    const attemptedAt = timestamp(deps);
    const fresh = entries.map((entry) => ({
      pullRequest,
      headOid: entry.headOid,
      attemptedAt,
      result: entry.result,
    }));
    const record = { schemaVersion: 1, repository, attempts: capAttempts(older, fresh) };
    await atomicWrite(ctx, target, `${JSON.stringify(record, null, 2)}\n`);
    return { recorded: true, result };
  } catch (error) {
    if (!(error instanceof RuntimeStateError || error instanceof AutopilotError)) throw error;
    return { recorded: false, result, code: error.code };
  } finally {
    if (held !== null) await releaseAttemptsLock(ctx, lock, held);
  }
}

// Reads only. Orders scheduled-discovery candidates `[{pullRequest, headOid, planPath?}]` least
// recently attempted first: a pull request and head never attempted on this runner first (by
// number), then by the last attempt's time, so a recorded preflight stop, gate stop or
// `not-plan-only` walk entry only moves a head back. A head whose last run here closed with a
// non-gate blocker or a material change, or that a run here delivered, is skipped
// (`non-gate-blocker-on-head`, `material-change-on-head`, `delivered-on-head`) until it moves. With
// `planPath` (the item's plan marker) a plan whose implementation claim exists here, valid or not,
// is skipped as `implementation-claimed` or `implementation-claim-invalid`; `cleanup` prunes it.
async function attemptOrderOperation(input, deps) {
  closed(input, ['cwd', 'repository', 'candidates'], [], 'input');
  if (typeof input.repository !== 'string' || !REPOSITORY.test(input.repository)) {
    invalid('repository must be <host>/<owner>/<name> in lower case');
  }
  if (!Array.isArray(input.candidates) || input.candidates.length > MAX_ATTEMPT_CANDIDATES) {
    invalid(`candidates must hold at most ${MAX_ATTEMPT_CANDIDATES} entries`);
  }
  const seen = new Set();
  for (const [index, entry] of input.candidates.entries()) {
    closed(entry, ['pullRequest', 'headOid'], ['planPath'], `candidates[${index}]`);
    positiveInteger(entry.pullRequest, `candidates[${index}].pullRequest`);
    objectId(entry.headOid, `candidates[${index}].headOid`);
    if (entry.planPath !== undefined) {
      relativePath(entry.planPath, `candidates[${index}].planPath`);
      if (!entry.planPath.endsWith('.md')) invalid('planPath must name a Markdown plan');
    }
    if (seen.has(entry.pullRequest)) invalid('candidates must name each pull request once');
    seen.add(entry.pullRequest);
  }
  const ctx = await rootContext(input, deps);
  const attempts = await readAttempts(ctx, input.repository);
  const last = (candidate) =>
    attempts.find(
      (entry) => entry.pullRequest === candidate.pullRequest && entry.headOid === candidate.headOid,
    ) ?? null;
  const ordered = [];
  const skipped = [];
  for (const candidate of input.candidates) {
    const attempt = last(candidate);
    if (ATTEMPT_SKIP_RESULTS.includes(attempt?.result)) {
      skipped.push({ ...candidate, reason: `${attempt.result}-on-head` });
      continue;
    }
    if (candidate.planPath !== undefined) {
      const claim = await readImplementationClaimRecord(
        {
          cwd: ctx.cwd,
          target: implementationTargetOf(input.repository),
          planPath: candidate.planPath,
        },
        deps,
      );
      if (claim.state !== 'missing') {
        skipped.push({
          ...candidate,
          reason:
            claim.state === 'valid' ? 'implementation-claimed' : 'implementation-claim-invalid',
        });
        continue;
      }
    }
    ordered.push({
      pullRequest: candidate.pullRequest,
      headOid: candidate.headOid,
      lastAttemptAt: attempt?.attemptedAt ?? null,
      lastResult: attempt?.result ?? null,
    });
  }
  ordered.sort((left, right) => {
    if (left.lastAttemptAt === null || right.lastAttemptAt === null) {
      if (left.lastAttemptAt !== right.lastAttemptAt) return left.lastAttemptAt === null ? -1 : 1;
      return left.pullRequest - right.pullRequest;
    }
    if (left.lastAttemptAt !== right.lastAttemptAt) {
      return left.lastAttemptAt < right.lastAttemptAt ? -1 : 1;
    }
    return left.pullRequest - right.pullRequest;
  });
  return { ordered, skipped };
}

// A plan pull request preflight or `run-init` that stopped before any run, or a scheduled-walk
// entry that was not selected: records the pull request and head as `result` (`preflight-stop` by
// default, `not-plan-only` for a walked classification other than `plan-only`), so `attempt-order`
// moves that head behind every other candidate instead of choosing or classifying it on each pass.
// A standing skip result of the same head is kept (`kept: true`), so this never lifts it. Writes
// only the attempt record; a failure is reported as `{recorded: false, code}`, never thrown, so it
// never changes the stop.
async function attemptRecordOperation(input, deps) {
  closed(input, ['cwd', 'repository', 'pullRequest', 'headOid'], ['result'], 'input');
  if (typeof input.repository !== 'string' || !REPOSITORY.test(input.repository)) {
    invalid('repository must be <host>/<owner>/<name> in lower case');
  }
  positiveInteger(input.pullRequest, 'pullRequest');
  objectId(input.headOid, 'headOid');
  if (input.result !== undefined) oneOf(input.result, ATTEMPT_RECORD_RESULTS, 'result');
  const ctx = await rootContext(input, deps);
  return writeAttempts(
    ctx,
    { repository: input.repository, pullRequest: input.pullRequest },
    [{ headOid: input.headOid, result: input.result ?? 'preflight-stop' }],
    deps,
    { keepSkip: true },
  );
}

// ---------------------------------------------------------------------------------------------
// Dispatch and envelopes

const HANDLERS = Object.freeze({
  'run-init': runInitOperation,
  'decision-classify': classifyOperation,
  'decision-extract': extractOperation,
  'decision-record': decisionRecordOperation,
  'blocker-record': blockerRecordOperation,
  'fit-record': fitRecordOperation,
  'base-move-record': baseMoveRecordOperation,
  'base-move-carry': baseMoveCarryOperation,
  'comments-dropped-record': commentsDroppedRecordOperation,
  'delivery-base-check': deliveryBaseCheckOperation,
  'delivery-base-record': deliveryBaseRecordOperation,
  'plan-reviewed': planReviewedOperation,
  'package-plan-record': packagePlanRecordOperation,
  'package-result-record': packageResultRecordOperation,
  'delivery-record': deliveryRecordOperation,
  'delivery-confirm': confirmDeliveryOperation,
  'consent-check': consentCheckOperation,
  'run-check': runCheckOperation,
  'pr-appendix': prAppendixOperation,
  'appendix-merge': appendixMergeOperation,
  'plan-copy-restore': planCopyRestoreOperation,
  'run-close': runCloseOperation,
  'ledger-list': ledgerListOperation,
  'ledger-prune': ledgerPruneOperation,
  'implementation-claim-acquire': implementationClaimAcquireOperation,
  'intent-gate': intentGateOperation,
  'awaiting-approval-record': awaitingApprovalRecordOperation,
  'attempt-order': attemptOrderOperation,
  'attempt-record': attemptRecordOperation,
  'wait-record': waitRecordOperation,
});

export async function executeOperation(operation, input = {}, deps = {}) {
  try {
    if (!AUTOPILOT_OPERATIONS.includes(operation)) invalid(`unknown operation: ${operation}`);
    const data = await HANDLERS[operation](input, deps);
    return { ok: true, operation, data };
  } catch (error) {
    return errorEnvelope(operation, error);
  }
}

export function errorEnvelope(operation, error) {
  if (
    error instanceof AutopilotError ||
    error instanceof ConceptRunError ||
    error instanceof RuntimeStateError
  ) {
    return {
      ok: false,
      operation: operation ?? null,
      error: {
        code: error.code,
        message: error.message,
        ...(error.details && Object.keys(error.details).length > 0
          ? { details: error.details }
          : {}),
      },
    };
  }
  return {
    ok: false,
    operation: operation ?? null,
    error: { code: 'INTERNAL', message: error?.message ?? String(error) },
  };
}

// Exit code 2 for a caller error (including a run that is not open), 1 for everything else.
export function exitCodeFor(envelope) {
  if (envelope.ok) return 0;
  return [
    'INVALID_INPUT',
    'INVALID_SCORE',
    'ESCAPE_SCORED',
    'DUPLICATE_RESCORE',
    'RUN_NOT_OPEN',
  ].includes(envelope.error.code)
    ? 2
    : 1;
}
