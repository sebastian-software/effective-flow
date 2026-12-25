import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import {
  MECHANICS_OPERATIONS,
  executeOperation as executeMechanics,
} from '../src/scripts/effective-flow-mechanics-core.mjs';
import {
  REMOTE_TRACKER_OPERATIONS,
  executeOperation as executeRemoteTracker,
} from '../src/scripts/remote-tracker-core.mjs';
import { MERGE_GATE_HANDOFF_OPERATIONS } from '../src/scripts/merge-gate-handoff-core.mjs';
import { FORGE_SQUASH_OPERATIONS } from '../src/scripts/requirement-deltas-forge-squash-core.mjs';

// Contract tests for the helper calls `merge-gate` shows its orchestrator: the `probe` and
// `plan-reference-resolve` calls are spelled out literally, because an orchestrator that must
// assemble them from an operation table or a payload description improvises a shape (a shell
// variable, a pipe) that the permission rules refuse. Each test names the invariant it protects.

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const MERGE_GATE = readFileSync(join(ROOT_DIR, 'src', 'tools', 'merge-gate.md'), 'utf8');

const PROBE_CALL =
  'node <skill-root>/scripts/remote-tracker.mjs probe <<< \'{"cwd":"<RUNTIME_STATE_ROOT>"}\'';
const PLAN_REFERENCE_CALL =
  'node <skill-root>/scripts/effective-flow-mechanics.mjs plan-reference-resolve <<< \'{"cwd":"<root>","planDir":"<plan.dir>","reference":"<repo-relative path>"}\'';

// Copied character for character from test/helper-call-shape-contract.test.mjs (INLINE_BAN): the
// one sentence every source showing a read-helper call carries instead of the call-shape fragment.
const INLINE_BAN =
  "Each call is exactly one such command, with `<skill-root>` and every JSON value spelled out literally: no shell variable, no pipe, no trailing command, no compound command, and every `'` inside the JSON, untrusted text included, spelled as `'\\''`.";

const OPERATIONS_BY_HELPER = {
  'remote-tracker': REMOTE_TRACKER_OPERATIONS,
  'effective-flow-mechanics': MECHANICS_OPERATIONS,
  'merge-gate-handoff': MERGE_GATE_HANDOFF_OPERATIONS,
  'requirement-deltas': FORGE_SQUASH_OPERATIONS,
};

const flat = (text) => text.replace(/\s+/g, ' ');

// Every inline code span of merge-gate.md that starts a helper call, with its source line.
function helperCalls(source = MERGE_GATE) {
  return source.split('\n').flatMap((line, index) =>
    [...line.matchAll(/`(node <skill-root>\/scripts\/([\w-]+)\.mjs[^`]*)`/g)].map((match) => ({
      line: index + 1,
      span: match[1],
      helper: match[2],
    })),
  );
}

// `node <skill-root>/scripts/<helper>.mjs <operation> <<< '<json>'` -> its parts.
function parseCall({ span, helper }) {
  const match = span.match(
    new RegExp(`^node <skill-root>/scripts/${helper}\\.mjs (\\S+) <<< '(.*)'$`),
  );
  assert.ok(match, `not a single here-string call: ${span}`);
  // The handoff build names its lines by one placeholder for the whole array, so no shown subset
  // can be copied as complete; the payload is parsed with that array empty.
  // The eligibility call names the pull-request number by an unquoted placeholder, since the
  // helper takes a JSON number; it is parsed as 0.
  const json = match[2]
    .replace('[<every applicable line below>]', '[]')
    .replace('<PR number>', '0');
  return { operation: match[1], payload: JSON.parse(json) };
}

test('merge-gate.md shows the probe call as one literal line', () => {
  // Invariant: the orchestrator copies the probe call instead of assembling it from a table.
  assert.ok(
    MERGE_GATE.split('\n').some((line) => line.includes(`\`${PROBE_CALL}\``)),
    `missing literal probe call: ${PROBE_CALL}`,
  );
});

test('merge-gate.md shows the plan-reference-resolve call as one literal line', () => {
  // Invariant: the orchestrator copies the resolve call, including all three payload keys.
  assert.ok(
    MERGE_GATE.split('\n').some((line) => line.includes(`\`${PLAN_REFERENCE_CALL}\``)),
    `missing literal plan-reference-resolve call: ${PLAN_REFERENCE_CALL}`,
  );
});

test('merge-gate.md carries the inline call-shape ban sentence', () => {
  // Invariant: a source showing helper calls states the one-command, literal-values rule once.
  assert.ok(flat(MERGE_GATE).includes(flat(INLINE_BAN)), 'missing INLINE_BAN sentence');
});

test('every shown helper call names a mapped helper and a known operation', () => {
  // Invariant: a shown call never names an operation its helper does not accept, and both
  // helpers the gate depends on are shown at all.
  const calls = helperCalls();
  assert.ok(calls.length > 0, 'merge-gate.md shows no helper call');
  const seen = new Set();
  for (const call of calls) {
    const operations = OPERATIONS_BY_HELPER[call.helper];
    assert.ok(operations, `line ${call.line}: unmapped helper ${call.helper}`);
    const { operation } = parseCall(call);
    assert.ok(
      operations.includes(operation),
      `line ${call.line}: ${call.helper} has no operation ${operation}`,
    );
    seen.add(call.helper);
  }
  for (const helper of Object.keys(OPERATIONS_BY_HELPER)) {
    assert.ok(seen.has(helper), `merge-gate.md shows no ${helper} call`);
  }
});

test('the shown plan-reference-resolve payload resolves a real plan file', async (t) => {
  // Invariant: the payload shown in the source is accepted by the real helper once its
  // placeholders are bound by key, so the shown keys cannot drift from the operation's input.
  const call = helperCalls().find(({ span }) => span.includes(' plan-reference-resolve '));
  assert.ok(call, 'no plan-reference-resolve call shown');
  const { operation, payload } = parseCall(call);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'merge-gate-helper-calls-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = 'docs/plan/2026-01-01-feature.md';
  mkdirSync(join(root, 'docs', 'plan'), { recursive: true });
  writeFileSync(join(root, file), '# Feature\n\n**Plan status:** Not implemented\n');
  assert.deepEqual(Object.keys(payload).sort(), ['cwd', 'planDir', 'reference']);
  const bound = { ...payload, cwd: root, planDir: 'docs/plan', reference: file };
  const envelope = await executeMechanics(operation, bound);
  assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
  assert.equal(envelope.data.outcome, 'resolved');
  assert.equal(envelope.data.exact, true);
});

test('the shown probe payload is exactly the cwd and runs without a forge read', async () => {
  // Invariant: the probe call needs nothing beyond `cwd`; with the repository override and
  // skipProbe it succeeds without reaching the runner.
  const call = helperCalls().find(({ span }) => span.includes(' probe '));
  assert.ok(call, 'no probe call shown');
  const { operation, payload } = parseCall(call);
  assert.deepEqual(Object.keys(payload), ['cwd']);
  let runnerCalls = 0;
  const runner = async () => {
    runnerCalls += 1;
    throw new Error('SENTINEL runner reached');
  };
  const envelope = await executeRemoteTracker(
    operation,
    {
      ...payload,
      repository: { host: 'github.com', owner: 'o', repository: 'r', provider: 'github' },
    },
    { runner, skipProbe: true, sleeper: async () => {}, clock: () => 1_700_000_000_000 },
  );
  assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
  assert.equal(runnerCalls, 0);
});

const DELEGATED_RUN = readFileSync(
  join(ROOT_DIR, 'src', 'shared', 'merge-gate-delegated-run.md'),
  'utf8',
);
const ITERATE = readFileSync(join(ROOT_DIR, 'src', 'tools', 'iterate.md'), 'utf8');

function remoteCallsBetween(source, start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first + start.length);
  assert.ok(first >= 0 && last > first, `missing section ${start}`);
  return helperCalls(source.slice(first, last))
    .filter(({ helper }) => helper === 'remote-tracker')
    .map((call) =>
      parseCall({
        ...call,
        span: call.span.replace('<PR number>', '9').replace('<hidden mode>', 'false'),
      }),
    );
}

// Invariant: the gate reads its five initial surfaces once with the round snapshot, and delegated
// entry uses one snapshot for the fresh forge evidence with the passed provider.
test('merge-gate uses one named snapshot at each batched forge read point', () => {
  assert.deepEqual(
    remoteCallsBetween(DELEGATED_RUN, '### Phase 1: Read the state', '2. Evaluate every comment'),
    [
      {
        operation: 'pr-round-snapshot',
        payload: {
          cwd: '<RUNTIME_STATE_ROOT>',
          provider: '<resolved provider>',
          number: 9,
          parts: [
            'pr-status-read',
            'review-threads-read',
            'pr-comments-read',
            'pr-reviews-read',
            'viewer-read',
          ],
        },
      },
    ],
  );
  assert.deepEqual(
    remoteCallsBetween(DELEGATED_RUN, '4. **Fresh state.**', '5. **Completion source.**'),
    [
      {
        operation: 'merge-gate-entry-snapshot',
        payload: {
          cwd: '<RUNTIME_STATE_ROOT>',
          provider: '<passed provider>',
          number: 9,
          planDir: '<plan.dir>',
          hiddenMode: false,
        },
      },
    ],
  );
});

// Invariant: iterate reads the PR, threads, status and submitted reviews as one ordered observation
// at each read point. It skips status-dependent guard evaluation when the status part fails.
test('iterate batches only its own surfaces and an unavailable status still skips the guard', () => {
  const snapshot = {
    operation: 'pr-round-snapshot',
    payload: {
      cwd: '<RUNTIME_STATE_ROOT>',
      provider: '<resolved provider>',
      number: 9,
      parts: ['pr-read', 'review-threads-read', 'pr-status-read', 'pr-reviews-read'],
    },
  };
  assert.deepEqual(remoteCallsBetween(ITERATE, '### Phase 1: Gather context', '### Phase 1.5:'), [
    snapshot,
  ]);
  assert.deepEqual(
    remoteCallsBetween(ITERATE, '5. **"Wait" is one bounded blocking wait', '### Phase 2:'),
    [snapshot],
  );
  assert.match(flat(ITERATE), /omit that part when `pr-list` already resolved the PR/);
  assert.match(
    flat(ITERATE),
    /`pr-status-read` part \(`pullRequestStatus`\) is unsupported or failed, record that status is unavailable and continue/,
  );
});

const PLAN_CLOSEOUT_CALL =
  'node <skill-root>/scripts/remote-tracker.mjs plan-closeout-check <<< \'{"cwd":"<RUNTIME_STATE_ROOT>","planDir":"<plan.dir>","headSha":"<VERIFIED_HEAD_SHA>","baseRef":"<baseRef>","textTrusted":<true|false>,"associatedPlan":"<path>"}\'';

test('the delegated run shows the plan-closeout-check call as one literal span naming a known operation', () => {
  // Invariant: condition 12's orchestrator copies the call with all five payload keys and the
  // literal boolean placeholder, and the operation it names exists in the shipped helper.
  assert.ok(
    flat(DELEGATED_RUN).includes(`\`${PLAN_CLOSEOUT_CALL}\``),
    `missing literal plan-closeout-check call: ${PLAN_CLOSEOUT_CALL}`,
  );
  assert.ok(REMOTE_TRACKER_OPERATIONS.includes('plan-closeout-check'));
});
