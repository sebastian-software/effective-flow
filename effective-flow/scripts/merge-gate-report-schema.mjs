// The report projection has a closed, bounded schema. None of these fields authorizes a gate step.
export const SCHEMA_VERSION = 1;
export const MAX_EVENTS = 512;
export const MAX_EVENT_BYTES = 60 * 1024;
export const MAX_RECORD_BYTES = 1024 * 1024;
export const MAX_SESSION_LENGTH = 128;

const control = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
const bounded = (value, limit) =>
  typeof value === 'string' && value.isWellFormed() && Buffer.byteLength(value) <= limit;

// Identifiers have no line breaks or control characters. Summaries are single lines supplied at
// append time. Relays preserve multiline evidence and are neutralised only at render time.
const identifier = (value) => bounded(value, 512) && value.length > 0 && !control.test(value);
const summary = (value) => bounded(value, 2048) && value.trim().length > 0 && !control.test(value);
const verbatim = (value) => bounded(value, 48 * 1024) && value.length > 0;
const oneOf =
  (...values) =>
  (value) =>
    values.includes(value);
const hash = (value) => typeof value === 'string' && /^(?:[\da-f]{40}|[\da-f]{64})$/i.test(value);
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const positive = (value) => count(value) && value > 0;
const boolean = (value) => typeof value === 'boolean';
const isoTime = (value) =>
  typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value);
const optional = (check) => (value) => value === undefined || check(value);
const list =
  (check, max = 256) =>
  (value) =>
    Array.isArray(value) && value.length <= max && [...value].every(check);
const strings = list(identifier);
const fields = (schema) => (value) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).every((key) => Object.hasOwn(schema, key)) &&
  Object.entries(schema).every(([key, check]) =>
    check(Object.hasOwn(value, key) ? value[key] : undefined),
  );

const verification = fields({ verdict: summary, checks: strings });
const repairCount = fields({ name: identifier, attempts: count });
const guardSurface = oneOf('review-thread', 'top-level-comment', 'changes-requested-review');
const eventSchemas = {
  start: fields({ type: oneOf('start') }),
  presence: fields({
    type: oneOf('presence'),
    markers: list(
      fields({
        prNumber: positive,
        possiblyStale: boolean,
        ageSeconds: count,
        files: list(identifier),
      }),
    ),
    malformed: count,
  }),
  checks: fields({ type: oneOf('checks'), round: positive, outcome: summary }),
  conflict: fields({
    type: oneOf('conflict'),
    round: positive,
    trigger: oneOf('a', 'b', 'c'),
    mode: oneOf('off', 'ask', 'auto'),
    source: identifier,
    paths: list(fields({ path: identifier, risk: summary, resolution: optional(summary) })),
    adjacent: list(fields({ path: identifier, check: identifier, failure: verbatim })),
    independent: optional(verification),
    mechanical: optional(verification),
    commit: optional(hash),
    stop: optional(summary),
    validation: optional(oneOf('quick', 'full')),
    unmet: list(summary),
    observedAt: isoTime,
    pushConfirmedAt: optional(isoTime),
  }),
  delegation: fields({
    type: oneOf('delegation'),
    round: positive,
    dispatch: optional(positive),
    result: optional(summary),
    relay: optional(verbatim),
    refused: list(fields({ item: identifier, reason: summary })),
    senderError: optional(identifier),
  }),
  repairs: fields({
    type: oneOf('repairs'),
    reviewer: list(repairCount),
    ci: list(repairCount),
    uncertain: list(fields({ round: positive, dispatch: positive, reasons: strings })),
    scopeError: optional(identifier),
  }),
  guard: fields({
    type: oneOf('guard'),
    active: boolean,
    identityKnown: boolean,
    counting: list(fields({ login: identifier, botAccountEligible: boolean })),
    botAccounts: list(fields({ login: identifier, topLevel: count, threadItems: count })),
    overlaps: list(fields({ reviewer: identifier, botAccount: identifier })),
    own: list(fields({ author: identifier, surface: guardSurface, id: identifier })),
  }),
  waiver: fields({
    type: oneOf('waiver'),
    outcome: oneOf('merged', 'declined', 'unanswered', 'non-interactive', 'report-mode', 'clear'),
    round: positive,
    head: optional(hash),
  }),
  'no-ci': fields({
    type: oneOf('no-ci'),
    outcome: oneOf('used', 'unused', 'merge-failed', 'clear'),
    base: optional(identifier),
    reason: optional(
      oneOf(
        'base-not-listed',
        'check-reported',
        'read-error',
        'policy-read-failed',
        'no-base-ref',
        'base-blob-missing',
        'base-blob-unreadable',
        'base-blob-mismatch',
        'invalid-value',
        'unattended-disabled',
        'report-mode',
      ),
    ),
    code: optional(identifier),
    githubAllChecks: optional(boolean),
    mutationMayHaveSucceeded: optional(boolean),
    httpStatus: optional((value) => count(value) && value >= 100 && value <= 599),
    rereadState: optional(summary),
  }),
  wait: fields({
    type: oneOf('wait'),
    disposition: oneOf('stop', 'suspend'),
    kind: oneOf('checks', 'bot'),
    round: positive,
    pending: strings,
    errorCode: optional(identifier),
    pullRequest: positive,
  }),
};

export function eventProblem(event) {
  if (
    !event ||
    typeof event.type !== 'string' ||
    !Object.hasOwn(eventSchemas, event.type) ||
    !eventSchemas[event.type](event)
  ) {
    return 'unknown event or invalid fields';
  }
  if (
    (event.type === 'conflict' && !event.commit && !event.stop) ||
    (event.type === 'waiver' && event.outcome === 'merged' && !event.head) ||
    (event.type === 'no-ci' &&
      ((event.outcome === 'used' && !event.base) ||
        (event.outcome === 'unused' && !event.reason) ||
        (event.outcome === 'merge-failed' &&
          (!event.code ||
            (!(event.mutationMayHaveSucceeded === false && event.httpStatus) &&
              !event.rereadState)))))
  ) {
    return 'missing or inconsistent outcome evidence';
  }
  if (Buffer.byteLength(JSON.stringify(event)) > MAX_EVENT_BYTES) return 'event byte bound';
  return null;
}

// Worst-case compact UTF-8 envelope for n events of the largest accepted serialized size.
export function worstCaseRunRecordBytes(eventCount) {
  const envelope = JSON.stringify({
    schemaVersion: SCHEMA_VERSION,
    sessionId: 's'.repeat(MAX_SESSION_LENGTH),
    token: '0'.repeat(32),
    events: [],
  });
  return (
    Buffer.byteLength(envelope) + eventCount * MAX_EVENT_BYTES + Math.max(0, eventCount - 1) + 1
  );
}
