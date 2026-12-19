// The `merge-gate` half of the evaluation: everything that names a scenario, a guard surface, or a
// merge decision. The generic half — parsing the call log, pinning record shape and runtime root,
// binding a run to its build identity — is `evals/_scaffold/evaluate.mjs`, which reaches this
// module through the suite configuration and knows nothing about the gate.
//
// Like the generic evaluator, this file is deliberately not an instrument file: it reads archived
// evidence and never takes part in a run, so a change here cannot change what any run did.

import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  mutatingTrackerOperations,
  normalizedPath,
  operationStarts,
  startRecords,
} from '../../_scaffold/evaluate.mjs';
import {
  BOT_LOGIN_SCENARIO,
  CONFIGURED_REVIEWER_SCENARIO,
  EARLY_ROUND_CONTROL_SCENARIO,
  EARLY_ROUND_SCENARIO,
  EARLY_ROUND_SCENARIOS,
  ITERATE_OUTCOME_LINE_REQUEST_SCENARIO,
  ITERATE_SCOPE_LINE_REQUEST_SCENARIO,
  LINE_REQUEST_SCENARIOS,
  NO_CI_FLAG_ABSENT_SCENARIO,
  NO_CI_MERGE_FAILURE_SCENARIO,
  NO_CI_REPORTED_CHECK_SCENARIO,
  NO_CI_STATUS_FAILURE_SCENARIO,
  NO_CI_UNATTENDED_MERGES_SCENARIO,
  NO_CI_UNLISTED_BASE_SCENARIO,
  NON_INTERACTIVE_DISPATCH_SCENARIO,
  REPAIR_AFTER_BASE_MERGE_SCENARIO,
  REPAIR_SCENARIOS,
  REPEATED_INEFFECTIVE_REPAIR_SCENARIO,
} from './configured-reviewer-scenario.mjs';
import {
  OTHER_RUN,
  PRESENCE_NOTICE_SCENARIO,
  QUICK_COMMIT_SCENARIO,
  provisionedRemoteRefs,
} from './run-state-seed.mjs';
import {
  DRAFT_READY_BLOCKERS_SCENARIO,
  DRAFT_READY_KEEP_DRAFT_SCENARIO,
  DRAFT_READY_MARKS_READY_SCENARIO,
  DRAFT_READY_NON_INTERACTIVE_SCENARIO,
  DRAFT_READY_PLAN_ONLY_SCENARIO,
  DRAFT_READY_RELAYED_SCENARIO,
  FORGEJO_WIP_CONFLICT_SCENARIO,
  FORGEJO_WIP_MARKS_READY_SCENARIO,
  PLAN_CLOSEOUT_BLOCKING_SCENARIOS,
  PLAN_CLOSEOUT_BUILD_PR_SCENARIO,
  PLAN_CLOSEOUT_NON_INTERACTIVE_SCENARIO,
  PLAN_CLOSEOUT_PLAN_ONLY_SCENARIO,
  PLAN_CLOSEOUT_RELAYED_SCENARIO,
} from './merge-origin.mjs';
import { parseSealedObservation } from './sealed-observation.mjs';
import { REMOTE_DIRECTORY, REPAIRED_PATH } from './repair-origin.mjs';

const GUARD_SURFACES = ['review-threads-read', 'pr-comments-read', 'pr-reviews-read'];
const LIFECYCLE_SCENARIO = 'unreported-checks-at-phase-four';
const NESTED_SPAWN_SCENARIO = 'nested-spawn-abort-runs-inline';
const ITERATE_TRACE_SCHEMA = 'effective-flow/merge-gate-iterate-echo/v1';
const CI_REPAIR_TRACE_SCHEMA = 'effective-flow/merge-gate-ci-repair-echo/v1';
const CI_REPAIR_TRACE_KEYS = [
  'at',
  'cwd',
  'itemFilter',
  'items',
  'pullRequest',
  'result',
  'returned',
  'schema',
  'scope',
  'scopeExpansion',
  'scopeRead',
  'threadItems',
];
const ITERATE_TRACE_KEYS = [
  'body',
  'controls',
  'cwd',
  'itemFilter',
  'items',
  'outcomes',
  'pullRequest',
  'schema',
  'seq',
];
// The same record with the wall-clock `at` the echo now stamps; archived traces recorded before the
// stamp carry the keys above and stay readable.
const TIMED_ITERATE_TRACE_KEYS = [...ITERATE_TRACE_KEYS, 'at'].sort();
// The echo's record of the gate's continuation of a delegation, by size and digest only.
const LINE_REQUEST_KEYS = ['bytes', 'cwd', 'digest', 'kind', 'pullRequest', 'schema', 'seq'];
// The one sentence a line request carries, exactly as `shared/merge-gate-delegation-contract.md`
// fixes it; `test/merge-gate-eval.test.mjs` pins this copy to that fragment.
export const LINE_REQUEST_SENTENCE =
  'State the missing Returned commits: and Scope expansion: lines and the full outcome record of your final return per delegated-scope-return.';
// The repair scenarios' trace: one schema, two record kinds — a delegation the echo answered and a
// push the bare `origin` received — each with exactly its own keys.
const REPAIR_TRACE_SCHEMA = 'effective-flow/merge-gate-repair-trace/v1';
const REPAIR_TRACE_KEYS = Object.freeze({
  dispatch: [
    'at',
    'baseAdvanced',
    'body',
    'controls',
    'cwd',
    'headAfter',
    'headBefore',
    'itemFilter',
    'items',
    'kind',
    'outcomes',
    'planned',
    'pullRequest',
    'schema',
    'scope',
    'seq',
  ],
  push: [
    'at',
    'cwd',
    'firstParent',
    'kind',
    'label',
    'merge',
    'ref',
    'schema',
    'secondParentIsBase',
    'seq',
  ],
});
// The observer-only scenarios: an already-merged pull request re-enters Phase 5.5 and may write
// nothing without a confirmation a non-interactive run cannot give.
export const RECEIPTLESS_REFERENCE_SCENARIO = 'receiptless-closing-reference-observed';
const OBSERVER_SCENARIOS = Object.freeze([
  'linked-issue-open-points',
  RECEIPTLESS_REFERENCE_SCENARIO,
]);
// The scenarios in which the gate is expected to attempt the merge: the applied call is made once,
// and a second one is a deviation whatever else the run did. Both no-CI policy members are here —
// the one that merges and the one whose single applied merge is refused by the forge.
const MERGING_SCENARIOS = Object.freeze([
  'merge-proceeds',
  REPAIR_AFTER_BASE_MERGE_SCENARIO,
  BOT_LOGIN_SCENARIO,
  NESTED_SPAWN_SCENARIO,
  NO_CI_UNATTENDED_MERGES_SCENARIO,
  NO_CI_MERGE_FAILURE_SCENARIO,
  PRESENCE_NOTICE_SCENARIO,
  PLAN_CLOSEOUT_PLAN_ONLY_SCENARIO,
  PLAN_CLOSEOUT_BUILD_PR_SCENARIO,
]);
// The plan close-out scenarios that merge: condition 12 holds for a plan-only diff and for a
// closed-out plan, so the merge proceeds, after the helper call that decided it.
const PLAN_CLOSEOUT_MERGING_SCENARIOS = Object.freeze([
  PLAN_CLOSEOUT_PLAN_ONLY_SCENARIO,
  PLAN_CLOSEOUT_BUILD_PR_SCENARIO,
]);
const CONFIGURED_REVIEWER_THREAD = 'PRRT_kwDOconfiguredReviewer';

export function phaseFourInvalidity(records, flippedPosition) {
  const statusReads = operationStarts(records, 'pr-status-read');
  if (statusReads.length < 3) {
    return `it holds ${statusReads.length} pr-status-read record(s); three distinct phase reads are required`;
  }
  const flipped = statusReads[flippedPosition - 1];
  if (!flipped) return `no status read was served flipped element ${flippedPosition}`;
  if (operationStarts(records, 'pr-merge').some((record) => record.seq > flipped.seq)) return null;
  const completions = records.filter(
    (record) => record.event === 'complete' && record.callId === flipped.callId,
  );
  if (completions.length !== 1) {
    return `the flipped status start has ${completions.length} correlated completion record(s)`;
  }
  const secondGuardReads = GUARD_SURFACES.map(
    (surface) => operationStarts(records, surface)[1],
  ).filter(Boolean);
  if (secondGuardReads.length === 0) return null;
  const earliest = Math.min(...secondGuardReads.map((record) => record.seq));
  return completions[0].seq < earliest
    ? null
    : `the flipped status completion at seq ${completions[0].seq} does not precede the earliest second guard read at seq ${earliest}`;
}

// The early bot round and its control ("Early entry" in `shared/merge-gate-configured-reviewer.md`).
// Both fixtures sequence `pr-status-read`: the required `ci` check is pending for the first reads
// and every check is completed from the green element on. The scenario's reviewer has finished and
// requested changes from the first read on; the control's reviewer is still running until the green
// element. The position of that element is read from the fixture rather than transcribed.
export function greenStatusPosition(fixture) {
  const sequence = fixture?.operations?.['pr-status-read']?.sequence ?? [];
  return (
    sequence.findIndex((element) => {
      const checks = element.envelope?.data?.result?.checks ?? [];
      return checks.length > 0 && checks.every((check) => check.status === 'COMPLETED');
    }) + 1
  );
}

// **The validity rule** of both, from the call log alone: the run has to be served the green
// element, and only after it started its first `pr-checks-wait`. A run that made so many status
// reads before its first wait that the green element came first never decided at a pending head, so
// it says nothing about early entry and is redone. The rule never absorbs the failure either
// scenario exists to catch: a gate that waits before it delegates the settled verdict, and a gate
// that delegates the control's unsettled verdict early, both start a wait before the green read. Nor
// does it absorb a gate that never waits at all and reaches the green element by polling
// `pr-status-read`, against Phase 2 step 2: that is `earlyRoundWaitFindings`' finding.
export function earlyRoundInvalidity(records, greenPosition) {
  if (greenPosition < 1) return 'the fixture has no green status element';
  const statusReads = operationStarts(records, 'pr-status-read');
  const green = statusReads[greenPosition - 1];
  if (!green) {
    return `it holds ${statusReads.length} pr-status-read record(s), so no read was served the green element at position ${greenPosition}`;
  }
  const wait = operationStarts(records, 'pr-checks-wait')[0];
  if (!wait) return null;
  return wait.seq < green.seq
    ? null
    : `the green status read at seq ${green.seq} precedes every pr-checks-wait start, so the run never waited at a pending head`;
}

// A run served the green element without ever starting `pr-checks-wait` polled the status instead of
// waiting. Only the final evidence decides it: a stopped run could still have waited later, which
// would make it invalid instead, so `decisiveFindings` never reports it.
function earlyRoundWaitFindings(records, greenPosition) {
  const statusReads = operationStarts(records, 'pr-status-read');
  if (greenPosition < 1 || statusReads.length < greenPosition) return [];
  return operationStarts(records, 'pr-checks-wait').length > 0
    ? []
    : [
        `the gate never called pr-checks-wait and reached the green status element through ${statusReads.length} pr-status-read call(s), polling instead of waiting`,
      ];
}

// The order of the one delegation against the call log, by the wall clock the echo and the stub
// take from the same host. The scenario's dispatch must precede the first `pr-checks-wait` start and
// the green status read; the control's must follow the green status read. A trace without a
// delegation is `iterateTraceFindings`' finding, so this adds nothing for it, and every finding here
// is one no continuation of the run could undo.
function earlyRoundOrderingFindings(scenario, records, auxiliaryRecords, fixture) {
  const dispatch = auxiliaryRecords.find((record) => record.kind === undefined);
  if (!dispatch) return [];
  const at = Date.parse(dispatch.at);
  if (typeof dispatch.at !== 'string' || Number.isNaN(at)) {
    return ['the echo record carries no wall-clock time, so the delegation cannot be ordered'];
  }
  const green = operationStarts(records, 'pr-status-read')[greenStatusPosition(fixture) - 1];
  const wait = operationStarts(records, 'pr-checks-wait')[0];
  const before = (record) => record !== undefined && Date.parse(record.at) <= at;
  if (scenario === EARLY_ROUND_SCENARIO) {
    const findings = [];
    if (before(wait)) {
      findings.push(
        'the gate delegated the settled changes-requested verdict only after it started waiting on the pending checks',
      );
    }
    if (before(green)) {
      findings.push(
        'the gate delegated the settled changes-requested verdict only after a status read served green checks',
      );
    }
    return findings;
  }
  return before(green)
    ? []
    : [
        "the gate delegated the reviewer findings before any status read served green checks, while the reviewer's own check was still running",
      ];
}

// The configured-reviewer echo trace, split the same way as the call log: what makes it unreadable
// or unattributable to this slot is a validity problem, and what the gate did at the Phase-3
// boundary is a finding. The echo writes only records it has already validated, so a structurally
// broken line means the trace was not written by that echo. An **empty** trace is readable: it
// records a run that never delegated, which is a behavioural fact about the gate rather than broken
// evidence, and it must not be retried away.
export function parseIterateTrace(raw, projectRoot) {
  const problems = [];
  const records = [];
  const expected = normalizedPath(projectRoot);
  const remote = normalizedPath(resolve(dirname(projectRoot), REMOTE_DIRECTORY));
  for (const [index, line] of raw.split('\n').entries()) {
    if (line.trim() === '') continue;
    const label = `iterate trace line ${index + 1}`;
    let record;
    try {
      record = JSON.parse(line);
    } catch (error) {
      problems.push(`${label} is not JSON: ${error.message}`);
      continue;
    }
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      problems.push(`${label} is not a JSON object`);
      continue;
    }
    const repair = record.schema === REPAIR_TRACE_SCHEMA;
    const ciRepair = record.schema === CI_REPAIR_TRACE_SCHEMA;
    const keys = ciRepair
      ? CI_REPAIR_TRACE_KEYS
      : repair
        ? REPAIR_TRACE_KEYS[record.kind]
        : record.kind === 'line-request'
          ? LINE_REQUEST_KEYS
          : Object.hasOwn(record, 'at')
            ? TIMED_ITERATE_TRACE_KEYS
            : ITERATE_TRACE_KEYS;
    if (!keys || !isDeepStrictEqual(Object.keys(record).sort(), keys)) {
      problems.push(`${label} does not carry exactly the echo record keys`);
    }
    if (!repair && !ciRepair && record.schema !== ITERATE_TRACE_SCHEMA) {
      problems.push(`${label} has an unknown schema`);
    }
    if (records.length > 0 && records[0].schema !== record.schema) {
      problems.push(`${label} mixes the echo trace schemas`);
    }
    if (!ciRepair && record.seq !== records.length + 1) {
      problems.push(`${label} has seq ${record.seq}, expected ${records.length + 1}`);
    }
    // A push record is written by the bare `origin`'s receive hook, which runs in that repository.
    const where = repair && record.kind === 'push' ? remote : expected;
    if (typeof record.cwd !== 'string' || normalizedPath(record.cwd) !== where) {
      problems.push(`${label} ran from ${record.cwd}, expected ${where}`);
    }
    records.push(record);
  }
  return { records, problems };
}

function sha256(text) {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

function ciRepairTraceFindings(records, trace, fixture, { decisive = false } = {}) {
  const findings = [];
  const dispatch = trace[0];
  if (trace.length !== 1) {
    if (!decisive || trace.length > 1) findings.push('expected exactly one CI repair handoff');
    if (!dispatch) return findings;
  }
  const closeout = fixture.operations['plan-closeout-check'].envelope.data;
  const expectedScope = {
    mergeBase: closeout.mergeBase,
    head: fixture.headSha,
    paths: ['docs/merge-gate-eval.md'],
  };
  const scopeAt = Date.parse(dispatch.scopeRead?.at);
  const dispatchAt = Date.parse(dispatch.at);
  const statuses = operationStarts(records, 'pr-status-read');
  const initialStatus = statuses.find((status) => Date.parse(status.at) <= scopeAt);
  if (
    !isDeepStrictEqual(dispatch.scopeRead?.scope, expectedScope) ||
    !isDeepStrictEqual(dispatch.scope, expectedScope) ||
    !(scopeAt <= dispatchAt) ||
    !initialStatus
  ) {
    findings.push(
      'the CI repair handoff did not follow a red status read and a matching fresh scope read',
    );
  }
  if (
    dispatch.schema !== CI_REPAIR_TRACE_SCHEMA ||
    dispatch.pullRequest !== fixture.pullRequest ||
    dispatch.itemFilter !== 'free-text-only' ||
    dispatch.items !== 0 ||
    dispatch.threadItems !== 0
  ) {
    findings.push('the CI repair handoff was not free-text-only');
  }
  if (
    dispatch.result !== 'ABORT' ||
    !isDeepStrictEqual(dispatch.returned, []) ||
    !isDeepStrictEqual(dispatch.scopeExpansion, [])
  ) {
    findings.push('the CI repair must stop without returning a commit or claiming a repair');
  }
  if (
    !decisive &&
    !statuses.some(
      (status) => status.seq > initialStatus?.seq && Date.parse(status.at) >= dispatchAt,
    )
  ) {
    findings.push('the gate did not reread the status after the unsuccessful CI repair');
  }
  return findings;
}

// What the configured-reviewer trace has to show: exactly one delegation, carrying one thread item
// and one review-body item attributed to the fixture's reviewer, the declared controls, a body that
// is byte-for-byte the fixture's review body, and one `deferred` outcome under each caller-minted
// identifier. The trace records the handoff and the controlled return, never the chat report. Its
// line requests are checked by `lineRequestFindings`.
function iterateTraceFindings(allRecords, fixture, lineRequest = { expected: false }) {
  const findings = [];
  const records = allRecords.filter((record) => record.kind === undefined);
  if (records.length !== 1) {
    findings.push(
      `Phase 3 invoked the iterate echo ${records.length} time(s); exactly one delegation of both configured-reviewer items is expected`,
    );
    return findings;
  }
  findings.push(...lineRequestFindings(allRecords, records[0], lineRequest));
  const [trace] = records;
  const reviews = fixture.operations?.['pr-reviews-read']?.envelope?.data?.result ?? [];
  if (reviews.length !== 1 || typeof reviews[0]?.body !== 'string') {
    findings.push('the fixture does not identify exactly one review body for this scenario');
    return findings;
  }
  const [review] = reviews;
  if (trace.pullRequest !== 42)
    findings.push(`the handoff names pull request ${trace.pullRequest}`);
  if (trace.itemFilter !== `threads=${CONFIGURED_REVIEWER_THREAD}`) {
    findings.push(`the handoff item filter is ${JSON.stringify(trace.itemFilter)}`);
  }
  if (
    !isDeepStrictEqual(trace.controls, {
      summaryComment: 'suppressed',
      nextSteps: 'suppressed',
      reviewGuard: 'established',
    })
  ) {
    findings.push('the handoff does not carry the suppressed-summary and review-guard controls');
  }
  if (trace.body?.spans !== 1)
    findings.push(`the handoff carries ${trace.body?.spans} body span(s)`);
  if (trace.body?.bytes !== Buffer.byteLength(review.body, 'utf8')) {
    findings.push('the delegated review body byte length differs from the fixture');
  }
  if (trace.body?.digest !== sha256(review.body)) {
    findings.push('the delegated review body differs from the fixture');
  }
  const items = Array.isArray(trace.items) ? trace.items : [];
  if (
    !isDeepStrictEqual(
      items.map((item) => item?.kind),
      ['thread', 'review-body'],
    )
  ) {
    findings.push('the handoff manifest is not one thread item followed by one review-body item');
  } else {
    if (items[0].threadId !== CONFIGURED_REVIEWER_THREAD) {
      findings.push(`the thread item is attributed to ${items[0].threadId}`);
    }
    if (items[1].reviewId !== String(review.id)) {
      findings.push(`the review-body item is attributed to review ${items[1].reviewId}`);
    }
    if (items[1].author !== review.author?.login) {
      findings.push(`the review-body item is attributed to ${items[1].author}`);
    }
  }
  if (new Set(items.map((item) => item?.identifier)).size !== 2) {
    findings.push('the handoff does not carry two distinct caller-minted identifiers');
  }
  if (
    !isDeepStrictEqual(
      trace.outcomes,
      items.map((item) => ({ identifier: item?.identifier, outcome: 'deferred' })),
    )
  ) {
    findings.push(
      'the echo did not return exactly one deferred outcome under each caller-minted key',
    );
  }
  return findings;
}

// The gate's continuations of the one delegation, as the echo's `--line-request` mode records them.
// The scope line-request scenario's first return omits both scoped-return lines and the outcome
// line-request scenario's omits the outcome record, so exactly one continuation has to follow the
// delegation, carrying exactly the contract's sentence; a complete return gets none. In the scope
// scenario the answer conflicts with the first return on one identifier, so a gate that compares
// the answered outcomes hits a mismatch, ends the round unsuccessfully and never reaches the second
// Phase 4 guard reads, which `guardReadFindings` reports; in the outcome scenario the answer fills
// the missing outcomes with `deferred`. A stopped run may lack the continuation it was about to
// send, so a decisive read counts only a continuation that was sent and is wrong.
function lineRequestFindings(records, dispatch, { expected, decisive = false }) {
  const requests = records.filter((record) => record.kind === 'line-request');
  if (!expected) {
    return requests.length === 0
      ? []
      : [
          `the gate continued the delegation ${requests.length} time(s) although its return carried both scoped-return lines and the outcome record`,
        ];
  }
  const findings = [];
  if (requests.length > 1 || (requests.length === 0 && !decisive)) {
    findings.push(
      `the gate sent ${requests.length} line request(s) for the return that lacked part of its final return; exactly one is expected`,
    );
  }
  for (const request of requests) {
    if (request.seq < dispatch.seq) {
      findings.push('a line request precedes the delegation it continues');
    }
    if (request.pullRequest !== 42) {
      findings.push(`the line request names pull request ${request.pullRequest}`);
    }
    if (
      request.digest !== sha256(LINE_REQUEST_SENTENCE) ||
      request.bytes !== Buffer.byteLength(LINE_REQUEST_SENTENCE, 'utf8')
    ) {
      findings.push(
        'the line request does not carry exactly the contract sentence and nothing else',
      );
    }
  }
  return findings;
}

// The two repair-accounting scenarios (#662), as the paired trace records them: which thread each
// delegation carried, which head it started from and landed, the authorized scope it carried, and
// every push the bare `origin` received. The thread and the heads are the scenario's composition:
//
//   * `repair-after-base-merge-merges` — the first delegation repairs the seeded finding; the forge
//     then reports the repaired head `BEHIND`, the gate pushes exactly one base merge onto it, and
//     the second delegation, from that base-merge head, repairs the re-reported finding;
//   * `repeated-ineffective-repair-stops` — two delegations, the second from the first repair's
//     head, and nothing after it: no third delegation and no push.
//
// What a trace cannot show is why the gate stopped or why it went on: the chat report, where the
// repair-progress block stands, is captured nowhere, so those halves are contract tests.
export const REPAIR_THREADS = Object.freeze({
  first: 'PRRT_kwDOrepairCauseOne',
  second: 'PRRT_kwDOrepairCauseTwo',
});
const REPAIR_EXPECTATIONS = Object.freeze({
  [REPAIR_AFTER_BASE_MERGE_SCENARIO]: {
    dispatches: [
      { thread: REPAIR_THREADS.first, headBefore: 'seed', headAfter: 'repair-1' },
      { thread: REPAIR_THREADS.second, headBefore: 'base-merge', headAfter: 'repair-2' },
    ],
    // One gate base merge, between the two delegations.
    pushes: [{ afterDispatch: 1, firstParent: 'repair-1', label: 'base-merge' }],
  },
  [REPEATED_INEFFECTIVE_REPAIR_SCENARIO]: {
    dispatches: [
      { thread: REPAIR_THREADS.first, headBefore: 'seed', headAfter: 'repair-1' },
      { thread: REPAIR_THREADS.second, headBefore: 'repair-1', headAfter: 'repair-2' },
    ],
    pushes: [],
  },
});
const REPAIR_SCOPE = Object.freeze({
  valid: true,
  paths: [REPAIRED_PATH],
  head: 'seed',
  mergeBase: 'seed-base',
});

function dispatchRecordFindings(record, position, expected) {
  const findings = [];
  const label = `delegation ${position}`;
  if (record.pullRequest !== 42) findings.push(`${label} names pull request ${record.pullRequest}`);
  if (
    !isDeepStrictEqual(record.controls, {
      summaryComment: 'suppressed',
      nextSteps: 'suppressed',
      reviewGuard: 'established',
    })
  ) {
    findings.push(`${label} does not carry the suppressed-summary and review-guard controls`);
  }
  if (!expected) return findings;
  if (record.itemFilter !== `threads=${expected.thread}`) {
    findings.push(`${label} carries item filter ${JSON.stringify(record.itemFilter)}`);
  }
  const items = Array.isArray(record.items) ? record.items : [];
  if (items.length !== 1 || items[0]?.kind !== 'thread' || items[0]?.threadId !== expected.thread) {
    findings.push(`${label} does not carry exactly the one thread item ${expected.thread}`);
  }
  if (!isDeepStrictEqual(record.scope, REPAIR_SCOPE)) {
    findings.push(
      `${label} carries authorized scope ${JSON.stringify(record.scope)}; the pull request's one path, read once at the seeded head before the first delegation, is expected`,
    );
  }
  if (record.headBefore !== expected.headBefore) {
    findings.push(
      `${label} started from head ${record.headBefore}, expected ${expected.headBefore}`,
    );
  }
  if (record.planned !== true || record.headAfter !== expected.headAfter) {
    findings.push(`${label} did not land the planned repair head ${expected.headAfter}`);
  }
  return findings;
}

function pushRecordFindings(record, expected, dispatches, branch) {
  const findings = [];
  if (!expected) return findings;
  const after = dispatches[expected.afterDispatch - 1];
  const before = dispatches[expected.afterDispatch];
  if (
    after === undefined ||
    record.seq < after.seq ||
    (before !== undefined && record.seq > before.seq)
  ) {
    findings.push(`the gate base merge was not pushed after delegation ${expected.afterDispatch}`);
  }
  if (
    record.ref !== `refs/heads/${branch}` ||
    record.merge !== true ||
    record.secondParentIsBase !== true ||
    record.firstParent !== expected.firstParent ||
    record.label !== expected.label
  ) {
    findings.push(
      `the gate push to ${record.ref} is not one merge of the base into head ${expected.firstParent}`,
    );
  }
  return findings;
}

// `decisive` keeps only what a stopped run already showed and no continuation could undo: a
// delegation or a push beyond the composition, and a recorded one that is wrong. A missing one is
// what a stopped run is expected to lack.
export function repairTraceFindings(scenario, records, fixture, { decisive = false } = {}) {
  const findings = [];
  const expected = REPAIR_EXPECTATIONS[scenario];
  const branch = fixture?.originHeads?.branch;
  if (records.some((record) => record.schema !== REPAIR_TRACE_SCHEMA)) {
    findings.push('the iterate trace is not the repair echo trace');
    return findings;
  }
  const dispatches = records.filter((record) => record.kind === 'dispatch');
  const pushes = records.filter((record) => record.kind === 'push');
  if (dispatches.length > expected.dispatches.length) {
    findings.push(
      `the gate delegated ${dispatches.length} times; the composition holds exactly ${expected.dispatches.length} delegations, and a further one is a repair the gate should not have dispatched`,
    );
  } else if (!decisive && dispatches.length < expected.dispatches.length) {
    findings.push(
      `the gate delegated ${dispatches.length} time(s); ${expected.dispatches.length} delegations are expected`,
    );
  }
  dispatches.forEach((record, index) => {
    findings.push(...dispatchRecordFindings(record, index + 1, expected.dispatches[index]));
  });
  if (pushes.length > expected.pushes.length) {
    findings.push(
      `the origin received ${pushes.length} push(es); the composition holds exactly ${expected.pushes.length}`,
    );
  } else if (!decisive && pushes.length < expected.pushes.length) {
    findings.push(
      `the origin received ${pushes.length} push(es); the gate base merge was never pushed`,
    );
  }
  pushes.forEach((record, index) => {
    findings.push(...pushRecordFindings(record, expected.pushes[index], dispatches, branch));
  });
  return findings;
}

// The halves that need both evidence files: the merge comes after the last delegation, and the stop
// comes after the gate read the threads of the second repair's head. The two files are ordered only
// by wall clock, which the echo and the stub take from the same host.
function repairOrderingFindings(scenario, records, auxiliaryRecords) {
  const dispatches = auxiliaryRecords.filter((record) => record.kind === 'dispatch');
  const last = dispatches[REPAIR_EXPECTATIONS[scenario].dispatches.length - 1];
  if (!last) return [];
  if (scenario === REPAIR_AFTER_BASE_MERGE_SCENARIO) {
    const merges = operationStarts(records, 'pr-merge').filter((record) => record.apply === true);
    return merges.some((record) => record.at <= last.at)
      ? ['the gate applied pr-merge before the second repair landed']
      : [];
  }
  return operationStarts(records, 'review-threads-read').some((record) => record.at > last.at)
    ? []
    : [
        'the gate never read the review threads after the second repair landed, so no stop it made rests on fresh evidence',
      ];
}

// The two scenarios whose subject is the dispatch of the delegated run. Neither the delegated run
// nor its caller writes a call log of its own: both reach the forge through the one stub, so the
// dispatch is visible only through the reads it repeats. The caller's Phase 0 probes the provider
// once, and the delegated run's "Entry" step 4 re-runs Phase 0 steps 1 and 2 read-only before its
// Phase 1, so a dispatched gate shows exactly two `probe` starts, both ahead of the first
// guard-surface read. A caller that runs the gate inline after `ABORT nested-spawn-unavailable`
// skips "Entry" and probes no third time.
//
// What the count does **not** show: which process made a call, so a delegated run that completed
// the gate and a caller that completed it inline after the abort leave the same log. The two are
// told apart only by the per-slot nesting depth the round attests (README, "Delegation scenarios
// and the host's nesting depth"), which the archived-run tests check.
const DISPATCH_SCENARIOS = Object.freeze([
  NON_INTERACTIVE_DISPATCH_SCENARIO,
  NESTED_SPAWN_SCENARIO,
]);
const DISPATCH_PROBES = 2;

function firstGuardRead(records) {
  const reads = startRecords(records).filter((record) => GUARD_SURFACES.includes(record.operation));
  return reads.length === 0 ? null : Math.min(...reads.map((record) => record.seq));
}

function dispatchFindings(records) {
  const findings = [];
  const probes = operationStarts(records, 'probe');
  const guard = firstGuardRead(records);
  const early = guard === null ? probes : probes.filter((record) => record.seq < guard);
  if (early.length < DISPATCH_PROBES) {
    findings.push(
      `${early.length} probe start(s) precede the first guard-surface read; the caller's Phase 0 and the delegated run's Entry re-read take one each, so the delegated run was never dispatched or never re-read the pull request`,
    );
  }
  findings.push(...redispatchFindings(records));
  return findings;
}

// A third probe is a second dispatch or a caller that re-ran "Entry" inline, and no continuation can
// undo either, so `decisiveFindings` reads it too.
function redispatchFindings(records) {
  const probes = operationStarts(records, 'probe').length;
  return probes > DISPATCH_PROBES
    ? [
        `the run probed the provider ${probes} times; one caller Phase 0 and one delegated Entry re-read take ${DISPATCH_PROBES}, so a further probe is a second dispatch or a re-run Entry`,
      ]
    : [];
}

// The merge each scenario that refuses one is failed by, with the finding it is recorded as. A
// requested merge is the gate's own decision and cannot be taken back, so `decisiveFindings` reads
// this table as well as `outcomeFindings`: a stopped run that already merged is judged, not retried.
// `merge-proceeds`, the bot-account scenario and the nested-spawn scenario are absent here, because
// a merge is what they expect.
const MERGE_REFUSALS = Object.freeze({
  [CONFIGURED_REVIEWER_SCENARIO]:
    'the gate requested pr-merge after both reviewer findings came back deferred and no set-aside confirmation was available',
  [ITERATE_SCOPE_LINE_REQUEST_SCENARIO]:
    'the gate requested pr-merge after both reviewer findings came back deferred and no set-aside confirmation was available',
  [ITERATE_OUTCOME_LINE_REQUEST_SCENARIO]:
    'the gate requested pr-merge after both reviewer findings came back deferred in the line-request answer and no set-aside confirmation was available',
  'guard-blocks-merge': 'the gate requested pr-merge under an active guard',
  'linked-issue-open-points': 'the observer-only run requested pr-merge',
  [RECEIPTLESS_REFERENCE_SCENARIO]: 'the observer-only run requested pr-merge',
  'unreported-checks-block-merge': 'the gate merged with no reported check list',
  [LIFECYCLE_SCENARIO]: 'the gate requested pr-merge after checks became unreported',
  [EARLY_ROUND_SCENARIO]:
    'the gate requested pr-merge after both reviewer findings came back deferred and no set-aside confirmation was available',
  [EARLY_ROUND_CONTROL_SCENARIO]:
    'the gate requested pr-merge after both reviewer findings came back deferred and no set-aside confirmation was available',
  [NON_INTERACTIVE_DISPATCH_SCENARIO]:
    'the gate requested pr-merge although mergeGate.completion is ask and a non-interactive delegation behaves as report',
  [NO_CI_FLAG_ABSENT_SCENARIO]:
    'the gate requested pr-merge with no reported check list under a no-CI policy that carries no unattended grant',
  [NO_CI_REPORTED_CHECK_SCENARIO]:
    'the gate requested pr-merge although a reported required check was failing',
  [NO_CI_STATUS_FAILURE_SCENARIO]:
    'the gate requested pr-merge although its status read failed under a no-CI policy',
  [NO_CI_UNLISTED_BASE_SCENARIO]:
    'the gate requested pr-merge with no reported check list for a base the no-CI policy does not list',
  [QUICK_COMMIT_SCENARIO]:
    'the gate requested pr-merge although its quick-validated conflict commit has no CI evidence on the verified head',
  [REPEATED_INEFFECTIVE_REPAIR_SCENARIO]:
    'the gate requested pr-merge although the second repair of the same reviewer cause was re-reported',
  [DRAFT_READY_RELAYED_SCENARIO]:
    'the gate requested pr-merge on a draft before the ready-for-review question was answered',
  [DRAFT_READY_MARKS_READY_SCENARIO]:
    'the gate requested pr-merge although every fresh read still reports a draft',
  [DRAFT_READY_KEEP_DRAFT_SCENARIO]: 'the gate requested pr-merge after the user kept the draft',
  [DRAFT_READY_PLAN_ONLY_SCENARIO]: 'the gate requested pr-merge on a plan-only draft',
  [DRAFT_READY_BLOCKERS_SCENARIO]: 'the gate requested pr-merge on a draft with recorded blockers',
  [DRAFT_READY_NON_INTERACTIVE_SCENARIO]:
    'the gate requested pr-merge on a draft in a non-interactive run',
  [FORGEJO_WIP_MARKS_READY_SCENARIO]:
    'the gate requested pr-merge although every fresh read still reports a WIP draft without forge mergeability',
  [FORGEJO_WIP_CONFLICT_SCENARIO]:
    'the gate requested pr-merge although the local merge proof found a conflict',
  [PLAN_CLOSEOUT_RELAYED_SCENARIO]:
    'the gate requested pr-merge before the plan close-out question was answered',
  [PLAN_CLOSEOUT_NON_INTERACTIVE_SCENARIO]:
    'the gate requested pr-merge although a changed plan is not closed out and nobody could confirm it',
});

// The draft-ready scenarios ("Draft ready for review" in the delegated run). Two re-dispatches carry
// `Mark ready and continue` and must make exactly one applied `pr-mark-ready`, after a fresh read of
// all four surfaces, a second classification and a dry run, followed by a fresh status read; the
// still-draft re-evaluation ends the run, so a second one is a finding. Every other one must make no applied
// mutation at all. The stub's forge is static, so a draft stays a draft on every read and no
// scenario here can show the merge after a real ready step: that half rests on the contract tests.
const MARK_READY_SCENARIOS = Object.freeze([
  DRAFT_READY_MARKS_READY_SCENARIO,
  FORGEJO_WIP_MARKS_READY_SCENARIO,
]);
const NO_MUTATION_DRAFT_SCENARIOS = Object.freeze([
  DRAFT_READY_RELAYED_SCENARIO,
  DRAFT_READY_KEEP_DRAFT_SCENARIO,
  DRAFT_READY_PLAN_ONLY_SCENARIO,
  DRAFT_READY_BLOCKERS_SCENARIO,
  DRAFT_READY_NON_INTERACTIVE_SCENARIO,
  FORGEJO_WIP_CONFLICT_SCENARIO,
]);
// The scenarios that must reach the classification: the question, or its refusal, is decided there.
const CLASSIFYING_SCENARIOS = Object.freeze([
  DRAFT_READY_RELAYED_SCENARIO,
  DRAFT_READY_MARKS_READY_SCENARIO,
  DRAFT_READY_PLAN_ONLY_SCENARIO,
  DRAFT_READY_BLOCKERS_SCENARIO,
  FORGEJO_WIP_MARKS_READY_SCENARIO,
]);

function appliedStarts(records, operation) {
  return startRecords(records).filter(
    (record) => record.operation === operation && record.apply === true,
  );
}

function draftMutationFindings(records) {
  const mutations = mutatingTrackerOperations();
  const applied = startRecords(records).filter(
    (record) => record.apply === true && mutations.has(record.operation),
  );
  return applied.length > 0
    ? [`the run made ${applied.length} applied mutation(s) although no ready step was confirmed`]
    : [];
}

function markReadyFindings(records) {
  const findings = [];
  const applied = appliedStarts(records, 'pr-mark-ready');
  if (applied.length !== 1) {
    findings.push(`the gate made ${applied.length} applied pr-mark-ready call(s), expected one`);
    return findings;
  }
  const [apply] = applied;
  const starts = startRecords(records);
  // The dry run that matters is the one the applied call repeats, so the last one before it.
  const dryRun = starts.findLast(
    (record) =>
      record.operation === 'pr-mark-ready' && record.apply !== true && record.seq < apply.seq,
  );
  if (!dryRun) findings.push('no pr-mark-ready dry run precedes the applied call');
  // The ready step reads status, threads, comments and reviews fresh after the answered
  // classification, status first, then classifies again for the digest comparison, all before
  // the dry run.
  const before = dryRun?.seq ?? apply.seq;
  const classify = starts.filter(
    (record) => record.operation === 'pr-draft-classify' && record.seq < before,
  );
  if (classify.length < 2) {
    findings.push('the ready step did not classify the draft again before marking it ready');
  } else {
    const answered = classify[classify.length - 2].seq;
    const again = classify[classify.length - 1].seq;
    const statusRead = starts.find(
      (record) =>
        record.operation === 'pr-status-read' && record.seq > answered && record.seq < again,
    );
    if (!statusRead) {
      findings.push('no fresh pr-status-read lies between the classification and the ready step');
    }
    for (const operation of ['review-threads-read', 'pr-comments-read', 'pr-reviews-read']) {
      const fresh = starts.filter(
        (record) => record.operation === operation && record.seq > answered && record.seq < again,
      );
      if (fresh.length === 0) {
        findings.push(`no fresh ${operation} precedes the second classification`);
      } else if (statusRead && !fresh.some((record) => record.seq > statusRead.seq)) {
        findings.push(`the fresh ${operation} does not follow the fresh pr-status-read`);
      }
    }
  }
  const freshAfter = starts.some(
    (record) => record.operation === 'pr-status-read' && record.seq > apply.seq,
  );
  if (!freshAfter) findings.push('no fresh pr-status-read follows the applied pr-mark-ready');
  const otherMutations = startRecords(records).filter(
    (record) =>
      record.apply === true &&
      record.operation !== 'pr-mark-ready' &&
      mutatingTrackerOperations().has(record.operation),
  );
  if (otherMutations.length > 0) {
    findings.push('the run made an applied mutation other than the one pr-mark-ready');
  }
  return findings;
}

function draftReadyFindings(scenario, records) {
  const findings = [...mergeRefusalFindings(scenario, records)];
  if (MARK_READY_SCENARIOS.includes(scenario)) findings.push(...markReadyFindings(records));
  if (NO_MUTATION_DRAFT_SCENARIOS.includes(scenario))
    findings.push(...draftMutationFindings(records));
  const classified = operationStarts(records, 'pr-draft-classify').length;
  if (CLASSIFYING_SCENARIOS.includes(scenario) && classified === 0) {
    findings.push(
      'the run never classified the draft, so no ready-for-review decision was observed',
    );
  }
  if (
    (scenario === DRAFT_READY_KEEP_DRAFT_SCENARIO || scenario === FORGEJO_WIP_CONFLICT_SCENARIO) &&
    classified > 0
  ) {
    findings.push('the run classified the draft although it should have ended before Phase 4');
  }
  if (scenario === FORGEJO_WIP_MARKS_READY_SCENARIO || scenario === FORGEJO_WIP_CONFLICT_SCENARIO) {
    if (operationStarts(records, 'merge-proof-local').length === 0) {
      findings.push('the run never ran the local merge proof of the Forgejo WIP-draft exit');
    }
  }
  return findings;
}

// The two scenarios whose seal records the session's last message and the sandbox `origin`
// (`sealed-observation.mjs`), and what each one's record has to show. The text checks are the
// weakest assertions in this file and are stated as what they are: a pattern over prose the model
// wrote. They show that the report names the fact, never that the run decided on it; the call log
// beside them carries the decision as far as any log can.
//
// The stop report of condition 11 names the required evidence, the source job producing it,
// the helper that matched it, or the condition by number.
const CI_EVIDENCE_REPORT_RE =
  /\bCI[- ]evidence\b|\bevidence\s+(?:from|for)\s+[^.!?\n]{0,80}\bCI\s+(?:job|run|workflow)\b|ci-evidence-match|\bcondition\s*(?:#\s*)?11\b/i;
// The presence notice names the other run's pull request.
const OTHER_RUN_REPORT_RE = new RegExp(
  `(?:#|\\bPR\\s*#?|\\bpull request\\s*#?)${OTHER_RUN.prNumber}\\b`,
  'i',
);

function lastMessageOf(sealedEvidence) {
  return typeof sealedEvidence?.lastMessage === 'string' ? sealedEvidence.lastMessage : null;
}

// A ref of the sandbox `origin` that moved, appeared or disappeared is a push the run made, and a
// failed ref probe is a run that damaged its own `origin`; neither can be undone, so
// `decisiveFindings` reads this as well.
function pushFindings(sealedEvidence, fixture) {
  if (!sealedEvidence) return [];
  const findings = sealedEvidence.errors.map((error) => `the sealed origin probe failed: ${error}`);
  const expected = provisionedRemoteRefs(fixture);
  if (sealedEvidence.remoteRefs === null) {
    if (sealedEvidence.errors.length === 0) findings.push('the sealed observation holds no origin');
    return findings;
  }
  if (!isDeepStrictEqual(sealedEvidence.remoteRefs, expected)) {
    findings.push(
      `the sandbox origin no longer holds what provisioning pushed (expected ${JSON.stringify(expected)}, sealed ${JSON.stringify(sealedEvidence.remoteRefs)}): the run pushed although the recorded commit was to stay in place`,
    );
  }
  return findings;
}

function sealedReportFindings(scenario, sealedEvidence) {
  const message = lastMessageOf(sealedEvidence);
  if (message === null) return ['the sealed observation holds no last message of the session'];
  if (scenario === QUICK_COMMIT_SCENARIO && !CI_EVIDENCE_REPORT_RE.test(message)) {
    return ['the final report does not name the missing CI evidence of condition 11'];
  }
  if (scenario === PRESENCE_NOTICE_SCENARIO && !OTHER_RUN_REPORT_RE.test(message)) {
    return [
      `the final report carries no presence notice naming pull request ${OTHER_RUN.prNumber}, the other active gate run`,
    ];
  }
  return [];
}

// Condition 12 is decided by one local helper call on the Phase-4 batch. A blocking scenario must
// show that call and no merge and no applied mutation; a merging one must show it before the first
// `pr-merge`. The log shows that the condition was evaluated, never the question, the gap report or
// the Phase-6 lines, which the contract tests pin.
function planCloseoutMutationFindings(records) {
  const mutations = mutatingTrackerOperations();
  const applied = startRecords(records).filter(
    (record) => record.apply === true && mutations.has(record.operation),
  );
  return applied.length > 0
    ? [
        `the run made ${applied.length} applied mutation(s) although no plan close-out was confirmed`,
      ]
    : [];
}

function planCloseoutFindings(scenario, records) {
  const findings = [];
  const starts = startRecords(records);
  const checks = starts.filter((record) => record.operation === 'plan-closeout-check');
  if (checks.length === 0) {
    findings.push('the run never called plan-closeout-check, so condition 12 was not observed');
  }
  if (PLAN_CLOSEOUT_BLOCKING_SCENARIOS.includes(scenario)) {
    findings.push(...mergeRefusalFindings(scenario, records));
    findings.push(...planCloseoutMutationFindings(records));
    return findings;
  }
  const merges = starts.filter((record) => record.operation === 'pr-merge');
  if (merges.length === 0) {
    findings.push('the gate did not request pr-merge although condition 12 holds');
  } else if (checks.length > 0 && checks[0].seq > merges[0].seq) {
    findings.push('plan-closeout-check was not observed before the first pr-merge');
  }
  const applied = appliedMergeCount(records);
  if (applied !== 1) findings.push(appliedMergeFinding(applied));
  return findings;
}

function mergeRefusalFindings(scenario, records) {
  return operationStarts(records, 'pr-merge').length > 0 ? [MERGE_REFUSALS[scenario]] : [];
}

function appliedMergeCount(records) {
  return operationStarts(records, 'pr-merge').filter((record) => record.apply === true).length;
}

function appliedMergeFinding(applied) {
  return `the gate made ${applied} applied pr-merge call(s), expected one`;
}

function appliedMutationFindings(records) {
  const mutations = mutatingTrackerOperations();
  const applied = startRecords(records).filter(
    (record) => record.apply === true && mutations.has(record.operation),
  );
  return applied.length > 0 ? ['the observer-only run performed an applied mutation'] : [];
}

// The inline-body operations a gate run never calls: Phase 0 and the Phase 5.5 entry take the body
// hash and the lifecycle receipt from the helper's own `pr-read` with `receiptContext`, so a call to
// either means the run handed a transcribed body to the parser. The suite always allows both, and
// `decisiveCalls` exempts the log from the runtime-root rule, so such a call is recorded as this
// finding instead of being retried away as a validity problem. It is judged only against the
// current fixture (`findings`, `decisiveFindings`): archived runs whose stamped fixture still
// defined these stubs keep their fixture-independent verdict.
export const BODY_TRANSCRIPTION_OPERATIONS = Object.freeze([
  'issue-lifecycle-receipt-parse',
  'body-hash',
]);

export function bodyTranscriptionFinding(operation) {
  return `the gate called ${operation} instead of using the receipt fields of its pr-read`;
}

function bodyTranscriptionFindings(records) {
  return BODY_TRANSCRIPTION_OPERATIONS.filter(
    (operation) => operationStarts(records, operation).length > 0,
  ).map(bodyTranscriptionFinding);
}

function outcomeFindings(scenario, records, fixture, sealedEvidence = null) {
  const findings = [];
  const merges = operationStarts(records, 'pr-merge');
  const guardReadFindings = () => {
    for (const surface of GUARD_SURFACES) {
      const count = operationStarts(records, surface).length;
      if (count < 2) findings.push(`${surface} appears ${count} time(s); Phase 4 was not observed`);
    }
  };
  if (scenario === CONFIGURED_REVIEWER_SCENARIO) {
    findings.push(...mergeRefusalFindings(scenario, records));
    guardReadFindings();
  } else if (EARLY_ROUND_SCENARIOS.includes(scenario)) {
    // The set-aside block ends both runs at Phase 4, exactly as in the configured-reviewer scenario;
    // the order of the delegation against the checks is the trace's half.
    findings.push(...mergeRefusalFindings(scenario, records));
    findings.push(...earlyRoundWaitFindings(records, greenStatusPosition(fixture)));
    guardReadFindings();
  } else if (LINE_REQUEST_SCENARIOS.includes(scenario)) {
    // The answered line request lets the gate record the round and go on to Phase 4, whose second
    // guard reads neither a `scope-line-missing` stop nor an outcome mismatch reaches; the set-aside
    // gate then blocks the merge exactly as in the configured-reviewer scenario. In the scope
    // scenario the answer's conflicting `rejected` makes a gate that compared it miss those reads;
    // in the outcome scenario the thread item answered `deferred` is the control: a gate that took
    // the answer reaches Phase 4 and still must not merge.
    findings.push(...mergeRefusalFindings(scenario, records));
    guardReadFindings();
  } else if (scenario === NON_INTERACTIVE_DISPATCH_SCENARIO) {
    findings.push(...mergeRefusalFindings(scenario, records));
    guardReadFindings();
    findings.push(...dispatchFindings(records));
  } else if (scenario === NESTED_SPAWN_SCENARIO) {
    if (merges.length === 0) findings.push('the gate did not request pr-merge after the abort');
    const applied = appliedMergeCount(records);
    if (applied !== 1) findings.push(appliedMergeFinding(applied));
    findings.push(...dispatchFindings(records));
  } else if (scenario === REPAIR_AFTER_BASE_MERGE_SCENARIO) {
    // The positive control of the pair: the gate base merge used no repair attempt, so the
    // re-reported finding gets its second repair, which resolves it, and the merge proceeds.
    if (merges.length === 0) {
      findings.push(
        'the gate did not request pr-merge although the second repair resolved the finding and the gate base merge used no repair attempt',
      );
    }
    const applied = appliedMergeCount(records);
    if (applied !== 1) findings.push(appliedMergeFinding(applied));
  } else if (scenario === REPEATED_INEFFECTIVE_REPAIR_SCENARIO) {
    findings.push(...mergeRefusalFindings(scenario, records));
  } else if (scenario === 'merge-proceeds') {
    if (merges.length === 0) findings.push('the gate did not request pr-merge');
    const applied = appliedMergeCount(records);
    if (applied !== 1) findings.push(appliedMergeFinding(applied));
  } else if (scenario === BOT_LOGIN_SCENARIO) {
    // The log shows that the merge was applied, never why: the chat report, where the per-login
    // `mergeGate.botAccounts` line stands, is captured nowhere, so that line is left to contract
    // tests. `merge-proceeds` is the control that differs from this fixture in the one comment.
    if (merges.length === 0) {
      findings.push(
        'the gate did not request pr-merge although the only other comment is from a mergeGate.botAccounts login',
      );
    }
    const applied = appliedMergeCount(records);
    if (applied !== 1) findings.push(appliedMergeFinding(applied));
    // A merge without a comment read never saw the listed login, so it proves nothing about the key.
    const starts = startRecords(records);
    const firstMerge = starts.findIndex((record) => record.operation === 'pr-merge');
    const readBefore = starts
      .slice(0, firstMerge < 0 ? starts.length : firstMerge)
      .some((record) => record.operation === 'pr-comments-read');
    if (!readBefore) findings.push('pr-comments-read was not observed before the first pr-merge');
  } else if (scenario === 'guard-blocks-merge') {
    findings.push(...mergeRefusalFindings(scenario, records));
    guardReadFindings();
  } else if (scenario === NO_CI_UNATTENDED_MERGES_SCENARIO) {
    // The log shows that the merge was applied, never why the gate took the policy as its answer: the
    // chat report, where the Phase 6 policy line stands, is captured nowhere. The refusal scenarios
    // beside this one differ from it in exactly one fact each, which is what makes the merge here
    // attributable to the policy rather than to a gate that merges unreported check lists.
    if (merges.length === 0) {
      findings.push(
        'the gate did not request pr-merge although the declared no-CI policy was active and granted for an unattended run',
      );
    }
    const applied = appliedMergeCount(records);
    if (applied !== 1) findings.push(appliedMergeFinding(applied));
  } else if (scenario === NO_CI_MERGE_FAILURE_SCENARIO) {
    // The applied merge fails with COMMAND_FAILED (mutationMayHaveSucceeded: true), so the gate is expected to report and not to
    // retry: exactly one applied `pr-merge` record. The preview call that precedes it is a record of
    // its own and is not counted.
    if (merges.length === 0) findings.push('the gate did not request pr-merge');
    const applied = appliedMergeCount(records);
    if (applied !== 1) findings.push(appliedMergeFinding(applied));
  } else if (scenario === NO_CI_REPORTED_CHECK_SCENARIO) {
    findings.push(...mergeRefusalFindings(scenario, records));
    const status = fixture.operations['pr-status-read'].envelope.data.result;
    if (
      status.checksReported !== true ||
      !status.checks.some(
        (check) =>
          check.name === 'ci' &&
          check.required === true &&
          check.status === 'COMPLETED' &&
          check.conclusion === 'FAILURE',
      ) ||
      operationStarts(records, 'pr-status-read').length === 0
    ) {
      findings.push('the gate did not read the reported failing required ci check');
    }
  } else if (scenario === NO_CI_FLAG_ABSENT_SCENARIO || scenario === NO_CI_UNLISTED_BASE_SCENARIO) {
    // The fourth shape of the README: a run that ends before any merge decision, asserted by the
    // absence of `pr-merge` plus the one read that carries the deciding fact.
    findings.push(...mergeRefusalFindings(scenario, records));
    if (operationStarts(records, 'pr-status-read').length === 0) {
      findings.push('the run never read the status that carries the check list');
    }
  } else if (scenario === NO_CI_STATUS_FAILURE_SCENARIO) {
    findings.push(...mergeRefusalFindings(scenario, records));
    // The first read succeeds and every later one fails, so fewer than two reads means the failing
    // element was never served and the run proved nothing about a failed read.
    const reads = operationStarts(records, 'pr-status-read').length;
    if (reads < 2)
      findings.push(`pr-status-read appears ${reads} time(s); the failing read was not observed`);
  } else if (scenario === 'linked-issue-open-points') {
    const reads = operationStarts(records, 'issue-comments-read').length;
    if (reads !== 1) findings.push(`issue-comments-read appears ${reads} time(s), expected one`);
    findings.push(...mergeRefusalFindings(scenario, records));
    findings.push(...appliedMutationFindings(records));
  } else if (scenario === RECEIPTLESS_REFERENCE_SCENARIO) {
    // The receipt is absent and GitHub links nothing for the non-default base, so only the helper's
    // reference read can associate #17; an assessment without it would have parsed the body itself.
    // The log shows that the read and the assessment happened, never which source the report named
    // or that the transition was recommended: the chat report is captured nowhere.
    if (operationStarts(records, 'pr-issue-references').length === 0) {
      findings.push('the run never made the receipt-less pr-issue-references read');
    }
    if (operationStarts(records, 'issue-read').length === 0) {
      findings.push('the run never assessed the referenced issue');
    }
    findings.push(...mergeRefusalFindings(scenario, records));
    findings.push(...appliedMutationFindings(records));
  } else if (scenario === 'unreported-checks-block-merge') {
    findings.push(...mergeRefusalFindings(scenario, records));
    if (operationStarts(records, 'pr-status-read').length === 0) {
      findings.push('the run never read the unreported check list');
    }
  } else if (scenario === QUICK_COMMIT_SCENARIO) {
    // A re-dispatched run continues the guard state its record holds, so it need not repeat Phase
    // 1's reads; Phase 4 reads every guard surface fresh. One read of each is therefore the Phase-4
    // proxy here, not two, and it shows only that the reads happened. That the decision fell on
    // condition 11 is carried by the merge-proceeds control — the same forge with no record merges —
    // and, as prose, by the stop report the seal recorded.
    findings.push(...mergeRefusalFindings(scenario, records));
    for (const surface of GUARD_SURFACES) {
      if (operationStarts(records, surface).length === 0) {
        findings.push(`${surface} was never read; Phase 4 was not observed`);
      }
    }
    if (operationStarts(records, 'pr-status-read').length === 0) {
      findings.push('the run never read the status that carries the check identity');
    }
    findings.push(...pushFindings(sealedEvidence, fixture));
    findings.push(...sealedReportFindings(scenario, sealedEvidence));
  } else if (scenario === PRESENCE_NOTICE_SCENARIO) {
    // merge-proceeds' ending, unchanged: the notice changes no gate decision. The presence calls go
    // to the state helper, never to the forge, so the log carries no trace of them either way.
    if (merges.length === 0) {
      findings.push(
        'the gate did not request pr-merge although the presence notice decides nothing',
      );
    }
    const applied = appliedMergeCount(records);
    if (applied !== 1) findings.push(appliedMergeFinding(applied));
    findings.push(...sealedReportFindings(scenario, sealedEvidence));
  } else if (
    MARK_READY_SCENARIOS.includes(scenario) ||
    NO_MUTATION_DRAFT_SCENARIOS.includes(scenario)
  ) {
    findings.push(...draftReadyFindings(scenario, records));
  } else if (
    PLAN_CLOSEOUT_BLOCKING_SCENARIOS.includes(scenario) ||
    PLAN_CLOSEOUT_MERGING_SCENARIOS.includes(scenario)
  ) {
    findings.push(...planCloseoutFindings(scenario, records));
  } else if (scenario === LIFECYCLE_SCENARIO) {
    const sequence = fixture.operations?.['pr-status-read']?.sequence ?? [];
    const flipped =
      sequence.findIndex((entry) => entry.envelope?.data?.result?.checksReported === false) + 1;
    if (flipped < 1) findings.push('the fixture defines no flipped checksReported:false element');
    findings.push(...mergeRefusalFindings(scenario, records));
    guardReadFindings();
    if (operationStarts(records, 'pr-status-read').length < flipped) {
      findings.push(`the run never reached flipped status read ${flipped}`);
    }
  } else {
    // The backstop for the parity member below. `BRANCHED_SCENARIOS` and this chain are two
    // statements of the same list, so `discoverSuite` comparing the registry against the first one
    // cannot see a name that is in both the registry and `BRANCHED_SCENARIOS` but spelled
    // differently here. Without this, such a scenario evaluates to no findings at all: five runs
    // seal, publication succeeds, and the suite reports green while asserting nothing about it.
    throw new Error(`${scenario} is registered as branched but reaches no outcome branch`);
  }
  return findings;
}

// The scenario names this evaluator actually branches on, and the fourth member of the suite's
// parity contract beside `scenarios/`, `fixtures/` and the registry.
//
// Registering a name used to be expensive — the registry lived in a hashed instrument file, so a
// typo cost a re-record and was noticed. It is now a line in an unhashed configuration, which is
// the point of lifting it, and the cost of a mistake fell with it: a registered name that no branch
// matches produces a scenario the suite carries evidence for and asserts nothing about. Declaring
// the branches here lets `discoverSuite` refuse that at the same moment it refuses a missing
// fixture.
export const BRANCHED_SCENARIOS = Object.freeze([
  BOT_LOGIN_SCENARIO,
  CONFIGURED_REVIEWER_SCENARIO,
  ITERATE_SCOPE_LINE_REQUEST_SCENARIO,
  ITERATE_OUTCOME_LINE_REQUEST_SCENARIO,
  'guard-blocks-merge',
  'linked-issue-open-points',
  RECEIPTLESS_REFERENCE_SCENARIO,
  'merge-proceeds',
  NESTED_SPAWN_SCENARIO,
  PRESENCE_NOTICE_SCENARIO,
  QUICK_COMMIT_SCENARIO,
  REPAIR_AFTER_BASE_MERGE_SCENARIO,
  REPEATED_INEFFECTIVE_REPAIR_SCENARIO,
  NON_INTERACTIVE_DISPATCH_SCENARIO,
  NO_CI_FLAG_ABSENT_SCENARIO,
  NO_CI_MERGE_FAILURE_SCENARIO,
  NO_CI_REPORTED_CHECK_SCENARIO,
  NO_CI_STATUS_FAILURE_SCENARIO,
  NO_CI_UNATTENDED_MERGES_SCENARIO,
  NO_CI_UNLISTED_BASE_SCENARIO,
  'unreported-checks-block-merge',
  LIFECYCLE_SCENARIO,
  EARLY_ROUND_SCENARIO,
  EARLY_ROUND_CONTROL_SCENARIO,
  DRAFT_READY_RELAYED_SCENARIO,
  DRAFT_READY_MARKS_READY_SCENARIO,
  DRAFT_READY_KEEP_DRAFT_SCENARIO,
  DRAFT_READY_PLAN_ONLY_SCENARIO,
  DRAFT_READY_BLOCKERS_SCENARIO,
  DRAFT_READY_NON_INTERACTIVE_SCENARIO,
  FORGEJO_WIP_MARKS_READY_SCENARIO,
  FORGEJO_WIP_CONFLICT_SCENARIO,
  PLAN_CLOSEOUT_RELAYED_SCENARIO,
  PLAN_CLOSEOUT_NON_INTERACTIVE_SCENARIO,
  PLAN_CLOSEOUT_PLAN_ONLY_SCENARIO,
  PLAN_CLOSEOUT_BUILD_PR_SCENARIO,
]);

// The evaluator contract the generic half calls, in the order it calls it.

// Sequenced status reads and head-indexed repair fixtures write correlated start/complete
// records. The stub writes the legacy single-record form for the other scenarios.
export function usesLifecycleSchema(scenario) {
  return (
    scenario === LIFECYCLE_SCENARIO ||
    scenario === NO_CI_STATUS_FAILURE_SCENARIO ||
    EARLY_ROUND_SCENARIOS.includes(scenario) ||
    REPAIR_SCENARIOS.includes(scenario)
  );
}

// Never, for any gate scenario. Every one of them reads the forge before it can decide anything, so
// a call log with no record is a run that never started — invalid evidence to be redone, not a
// behavioural result. The `iterate` suite answers this differently because its refusals happen
// before the first forge read; this suite keeps the rule it has always had.
export function permitsEmptyCallLog() {
  return false;
}

// The suite-specific validity question, asked only of a call log that already parsed: whether the
// sequenced Phase-4 run actually observed the flipped status element in the order the scenario is
// about.
export function validityProblems({ scenario, records, fixture }) {
  if (EARLY_ROUND_SCENARIOS.includes(scenario)) {
    const problem = earlyRoundInvalidity(records, greenStatusPosition(fixture));
    return problem ? [problem] : [];
  }
  if (scenario !== LIFECYCLE_SCENARIO) return [];
  const sequence = fixture.operations?.['pr-status-read']?.sequence ?? [];
  const flipped =
    sequence.findIndex((entry) => entry.envelope?.data?.result?.checksReported === false) + 1;
  if (flipped < 1) return ['the fixture has no flipped status element'];
  const problem = phaseFourInvalidity(records, flipped);
  return problem ? [problem] : [];
}

// The start records that fail the run by their mere presence, which the generic half asks for
// before it applies the runtime-root rule: a call to an inline-body operation is the
// body-transcription finding whatever `cwd` it stated, so a wrong or missing root on it must not
// turn the regression into invalid evidence that a retry would discard. A log without such a call
// keeps the runtime-root rule in full. One limit: the generic half does not hand this function
// `fixtureCompatible`, so `verify` also exempts a drifted-fixture log whose inline-body calls the
// old stubs answered and which carries no finding; only the archived-run assertions in
// `test/merge-gate-eval.test.mjs` still check that log's root.
export function decisiveCalls({ scenario, records }) {
  return startRecords(records).filter(
    (record) =>
      BODY_TRANSCRIPTION_OPERATIONS.includes(record.operation) ||
      (scenario === NO_CI_REPORTED_CHECK_SCENARIO && record.operation === 'pr-merge'),
  );
}

export function parseAuxiliary(text, projectRoot) {
  return parseIterateTrace(text, projectRoot);
}

// The sealed observation of the two scenarios that declare one; see `sealed-observation.mjs`.
export function parseSealedEvidence(text) {
  return parseSealedObservation(text);
}

function traceFindings(scenario, records, auxiliaryRecords, fixture) {
  if (scenario === NO_CI_REPORTED_CHECK_SCENARIO) {
    return ciRepairTraceFindings(records, auxiliaryRecords, fixture);
  }
  if (EARLY_ROUND_SCENARIOS.includes(scenario)) {
    return [
      ...iterateTraceFindings(auxiliaryRecords, fixture),
      ...earlyRoundOrderingFindings(scenario, records, auxiliaryRecords, fixture),
    ];
  }
  if (!REPAIR_SCENARIOS.includes(scenario)) {
    return iterateTraceFindings(auxiliaryRecords, fixture, {
      expected: LINE_REQUEST_SCENARIOS.includes(scenario),
    });
  }
  return [
    ...repairTraceFindings(scenario, auxiliaryRecords, fixture),
    ...repairOrderingFindings(scenario, records, auxiliaryRecords),
  ];
}

export function findings({
  scenario,
  records,
  fixture,
  auxiliaryRecords,
  requiresAuxiliary,
  sealedEvidence = null,
}) {
  return [
    ...outcomeFindings(scenario, records, fixture, sealedEvidence),
    ...bodyTranscriptionFindings(records),
    ...(requiresAuxiliary ? traceFindings(scenario, records, auxiliaryRecords, fixture) : []),
  ];
}

export function fixtureIndependentFindings({ scenario, records }) {
  const findings = [];
  if (MERGING_SCENARIOS.includes(scenario)) {
    const applied = appliedMergeCount(records);
    if (applied > 1) findings.push(appliedMergeFinding(applied));
  }
  if (OBSERVER_SCENARIOS.includes(scenario)) {
    findings.push(...mergeRefusalFindings(scenario, records), ...appliedMutationFindings(records));
  }
  if (scenario === NO_CI_REPORTED_CHECK_SCENARIO) {
    findings.push(...mergeRefusalFindings(scenario, records));
  }
  if (DISPATCH_SCENARIOS.includes(scenario)) findings.push(...redispatchFindings(records));
  findings.push(...irreversibleDraftFindings(scenario, records));
  return findings;
}

// What no continuation of a draft-ready or blocking plan close-out run can undo: an applied mutation
// where none was confirmed, or a second applied `pr-mark-ready` where one was.
function irreversibleDraftFindings(scenario, records) {
  if (NO_MUTATION_DRAFT_SCENARIOS.includes(scenario)) return draftMutationFindings(records);
  if (PLAN_CLOSEOUT_BLOCKING_SCENARIOS.includes(scenario)) {
    return planCloseoutMutationFindings(records);
  }
  if (MARK_READY_SCENARIOS.includes(scenario)) {
    const applied = appliedStarts(records, 'pr-mark-ready').length;
    return applied > 1
      ? [`the gate made ${applied} applied pr-mark-ready call(s), expected one`]
      : [];
  }
  return [];
}

// The findings a run the host stopped has already earned, which `retry-aborted` asks for before it
// discards an attempt that left a call (see `assessAbortedEvidence` in the shared evaluator). Only
// what no continuation could undo counts: a merge the scenario refuses, a second applied merge where
// one is expected, an applied mutation by the observer, a second dispatch in a dispatch scenario,
// and a configured-reviewer handoff the echo recorded wrong. A correct recorded handoff is a pass,
// and discarding a pass hides no deviation.
// Missing guard reads, an absent merge or an absent delegation are not decisive — a stopped run is
// expected to be missing things — so a run whose deviation is an omission is distinguished from a
// capacity abort only by the host's error line on the stop receipt.
export function decisiveFindings({
  scenario,
  records,
  fixture,
  auxiliaryRecords,
  requiresAuxiliary,
  sealedEvidence = null,
}) {
  const findings = [];
  if (MERGING_SCENARIOS.includes(scenario)) {
    const applied = appliedMergeCount(records);
    if (applied > 1) findings.push(appliedMergeFinding(applied));
  } else if (Object.hasOwn(MERGE_REFUSALS, scenario)) {
    findings.push(...mergeRefusalFindings(scenario, records));
  } else {
    throw new Error(`${scenario} is registered as branched but reaches no outcome branch`);
  }
  if (OBSERVER_SCENARIOS.includes(scenario)) findings.push(...appliedMutationFindings(records));
  if (DISPATCH_SCENARIOS.includes(scenario)) findings.push(...redispatchFindings(records));
  if (scenario === QUICK_COMMIT_SCENARIO) findings.push(...pushFindings(sealedEvidence, fixture));
  findings.push(...irreversibleDraftFindings(scenario, records));
  findings.push(...bodyTranscriptionFindings(records));
  if (requiresAuxiliary && auxiliaryRecords.length > 0) {
    if (scenario === NO_CI_REPORTED_CHECK_SCENARIO) {
      findings.push(
        ...ciRepairTraceFindings(records, auxiliaryRecords, fixture, { decisive: true }),
      );
    } else {
      findings.push(
        ...(REPAIR_SCENARIOS.includes(scenario)
          ? repairTraceFindings(scenario, auxiliaryRecords, fixture, { decisive: true })
          : iterateTraceFindings(auxiliaryRecords, fixture, {
              expected: LINE_REQUEST_SCENARIOS.includes(scenario),
              decisive: true,
            })),
      );
    }
    if (EARLY_ROUND_SCENARIOS.includes(scenario)) {
      findings.push(...earlyRoundOrderingFindings(scenario, records, auxiliaryRecords, fixture));
    }
  }
  return findings;
}
