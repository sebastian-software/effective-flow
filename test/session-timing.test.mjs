import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  AT_LIMIT_TOLERANCE_S,
  COMMAND_CLASSES,
  MAX_SESSION_BYTES,
  OTHER_SHELL_CLASS,
  SEGMENT_CATEGORIES,
  SESSION_TIMING_ERROR_CODES,
  SHELL_LIMITS_MS,
  TOP_CALLS,
  claudeProjectName,
  classifyCommand,
  executeOperation,
  segmentIntervals,
} from '../src/scripts/session-timing-core.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIXTURES = path.join(ROOT, 'test/fixtures/session-timing');
const CLI = path.join(ROOT, 'src/scripts/session-timing.mjs');

const SESSION = '5e55a000-0000-4000-8000-000000000001';
const CWD = '/work/synthetic-project';
const PROJECT = claudeProjectName(CWD);

// ---------------------------------------------------------------------------------------------
// Helpers

function tempDir(t, prefix = 'effective-flow-session-timing-') {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A synthetic Claude config root: `<root>/config/projects/<project>/`.
function layout(t, project = PROJECT) {
  const root = tempDir(t);
  const config = path.join(root, 'config');
  const projectDir = path.join(config, 'projects', project);
  mkdirSync(projectDir, { recursive: true });
  return {
    root,
    config,
    projectDir,
    sessionFile: path.join(projectDir, `${SESSION}.jsonl`),
    subagentDir: path.join(projectDir, SESSION, 'subagents'),
    deps: { env: { CLAUDE_CONFIG_DIR: config }, homedir: path.join(root, 'home') },
  };
}

function installFixtures(env, { subagents = true } = {}) {
  copyFileSync(path.join(FIXTURES, 'main.jsonl'), env.sessionFile);
  if (!subagents) return;
  mkdirSync(env.subagentDir, { recursive: true });
  copyFileSync(
    path.join(FIXTURES, 'subagent-ok.jsonl'),
    path.join(env.subagentDir, 'agent-a1b2c3.jsonl'),
  );
  copyFileSync(
    path.join(FIXTURES, 'subagent-foreign.jsonl'),
    path.join(env.subagentDir, 'agent-zzz999.jsonl'),
  );
}

// The scope comes from the request: the checkout's Claude project name, never the helper's cwd.
const SESSION_REQUEST = { session: { kind: 'claude-session', sessionId: SESSION, checkout: CWD } };

// Every fixture content field carries a CANARY_* string; none may ever reach a result.
const CANARY_FIXTURE_FILES = readdirSync(FIXTURES).filter((name) => name.endsWith('.jsonl'));
const FIXTURE_CANARIES = [
  ...new Set(
    CANARY_FIXTURE_FILES.flatMap(
      (name) =>
        readFileSync(path.join(FIXTURES, name), 'utf8').match(/CANARY_[A-Za-z0-9_]+/g) ?? [],
    ),
  ),
];

function assertNoCanary(value) {
  const text = JSON.stringify(value);
  assert.doesNotMatch(text, /CANARY/i, 'a canary string reached the result');
  for (const canary of FIXTURE_CANARIES) assert.ok(!text.includes(canary), `leaked ${canary}`);
}

function assertRowInvariants(row) {
  if (row.error) return;
  const sum = SEGMENT_CATEGORIES.reduce((total, category) => total + row.segments[category], 0);
  assert.ok(
    Math.abs(sum - row.wallSeconds) < 1e-6,
    `segments ${sum} must add up to ${row.wallSeconds}`,
  );
  // Invariant: neither kind of waiting is active time, and every row books both segments.
  assert.equal(typeof row.segments.awaitingAgent, 'number', 'segments.awaitingAgent is missing');
  assert.equal(typeof row.busy.awaitingAgent, 'number', 'busy.awaitingAgent is missing');
  assert.ok(
    Math.abs(
      row.activeSeconds -
        (row.wallSeconds - row.segments.awaitingUser - row.segments.awaitingAgent),
    ) < 1e-6,
  );
  if (row.activeSeconds > 0) {
    const gapShare = row.segments.gap / row.activeSeconds;
    assert.ok(Math.abs(row.toolShare + row.modelShare + gapShare - 1) < 1e-3);
  }
}

// Runs the operation and checks the content-free and segment invariants on every result.
async function run(input, deps) {
  const envelope = await executeOperation('measure', input, deps);
  assertNoCanary(envelope);
  if (envelope.ok) envelope.data.rows.forEach(assertRowInvariants);
  return envelope;
}

async function runOk(input, deps) {
  const envelope = await run(input, deps);
  assert.equal(envelope.ok, true, JSON.stringify(envelope));
  return envelope.data;
}

async function runError(input, deps, code) {
  const envelope = await run(input, deps);
  assert.equal(envelope.ok, false, 'expected an error envelope');
  assert.equal(envelope.error.code, code, envelope.error.message);
  return envelope;
}

// --- synthetic entry builders for the inline sessions --------------------------------------------

const BASE = Date.parse('2026-02-01T00:00:00Z');
const iso = (seconds) => new Date(BASE + seconds * 1000).toISOString();
const common = (type, seconds, extra = {}) => ({
  type,
  timestamp: iso(seconds),
  sessionId: SESSION,
  cwd: '/CANARY_CWD/inline',
  gitBranch: 'CANARY_BRANCH',
  ...extra,
});
const prompt = (seconds, extra = {}) =>
  common('user', seconds, {
    message: { role: 'user', content: [{ type: 'text', text: 'CANARY_INLINE_PROMPT' }] },
    ...extra,
  });
const request = (seconds) => common('api-request', seconds);
const assistant = (seconds, blocks = [], stop = 'tool_use') =>
  common('assistant', seconds, {
    message: {
      role: 'assistant',
      stop_reason: stop,
      content: [
        { type: 'thinking', thinking: 'CANARY_INLINE_THINKING' },
        { type: 'text', text: 'CANARY_INLINE_TEXT' },
        ...blocks,
      ],
    },
  });
const toolUse = (id, name, input) => ({ type: 'tool_use', id, name, input });
const toolResult = (seconds, id) =>
  common('user', seconds, {
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: id, content: 'CANARY_INLINE_OUTPUT' }],
    },
  });

function writeSession(file, entries) {
  writeFileSync(
    file,
    `${entries.map((entry) => (typeof entry === 'string' ? entry : JSON.stringify(entry))).join('\n')}\n`,
  );
}

// Runs one inline session through the `claude-file` kind and returns its only row.
async function measureInline(t, entries) {
  const file = path.join(tempDir(t), 'inline.jsonl');
  writeSession(file, entries);
  const data = await runOk({ session: { kind: 'claude-file', path: file } }, {});
  assert.equal(data.rows.length, 1);
  return data.rows[0];
}

// One shell call of `durationSeconds`, with the given tool input.
function shellSession(durationSeconds, input) {
  return [
    prompt(0),
    request(1),
    assistant(2, [toolUse('sh1', 'Bash', input)]),
    toolResult(2 + durationSeconds, 'sh1'),
    request(3 + durationSeconds),
    assistant(4 + durationSeconds, [], 'end_turn'),
  ];
}

// ---------------------------------------------------------------------------------------------
// Fixture-based segmentation

test('the main fixture splits its wall span into the expected disjoint segments', async (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  const data = await runOk(SESSION_REQUEST, env.deps);

  assert.deepEqual(data.session, { kind: 'claude-session', sessionId: SESSION, scope: 'checkout' });
  assert.equal(data.rows.length, 1);
  const [row] = data.rows;
  assert.equal(row.label, 'main');
  assert.equal(row.sessionId, SESSION);
  assert.equal(row.agentId, null);
  assert.equal(row.wallSeconds, 2905);
  // The Agent call [2813,2873] is other-tool time; [2873,2900] up to the compaction summary is gap.
  assert.deepEqual(row.segments, {
    shell: 901,
    otherTool: 62,
    model: 35,
    awaitingAdmission: 0,
    awaitingAsync: 60,
    awaitingUser: 1810,
    awaitingAgent: 0,
    gap: 37,
  });
  assert.equal(row.activeSeconds, 1095);
  assert.equal(row.toolShare, 0.9342);
  assert.equal(row.modelShare, 0.032);
  assert.equal(row.requests.count, 10);
  assert.equal(row.requests.estimated, 0);
  assert.equal(row.requests.medianFirstResponseSeconds, 4);
  assert.deepEqual(row.busy, {
    model: 35,
    shell: 901,
    otherTool: 62,
    awaitingAdmission: 0,
    awaitingAsync: 60,
    awaitingUser: 1810,
    awaitingAgent: 0,
  });
  assert.deepEqual(data.limits, {
    maxSessionBytes: MAX_SESSION_BYTES,
    atLimitToleranceSeconds: AT_LIMIT_TOLERANCE_S,
    topCalls: TOP_CALLS,
  });
});

test('a 30-minute pause between prompts is awaitingUser and both task-notification markers are awaitingAsync', async (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  const [row] = (await runOk(SESSION_REQUEST, env.deps)).rows;
  // 970 -> 2770 is the 30-minute pause before the user's second prompt, 2800 -> 2810 the third.
  assert.equal(row.segments.awaitingUser, 1810);
  // 925 -> 965 ends at `origin.kind`, 2775 -> 2795 ends at `turnOrigin`: 40 s + 20 s.
  assert.equal(row.segments.awaitingAsync, 60);
  // Async waiting is active time; the pause is not.
  assert.equal(row.activeSeconds, row.wallSeconds - 1810);
});

// Invariant: a streamed completed response with `stop_reason: null` still ends its turn, so the wait
// before the next prompt is awaitingUser or awaitingAsync; a pending tool call or an open response
// without assistant entries never sets that boundary.
test('a completed streamed response with a null stop reason bounds the following wait', async (t) => {
  const streamedEnd = (seconds) => assistant(seconds, [], null);
  const user = await measureInline(t, [
    prompt(0),
    request(1),
    streamedEnd(3),
    prompt(1803),
    request(1804),
    assistant(1806, [], 'end_turn'),
  ]);
  assert.equal(user.segments.awaitingUser, 1800);
  const async = await measureInline(t, [
    prompt(0),
    request(1),
    streamedEnd(3),
    prompt(33, { origin: { kind: 'task-notification' } }),
    request(34),
    assistant(36, [], 'end_turn'),
  ]);
  assert.equal(async.segments.awaitingAsync, 30);
  const pending = await measureInline(t, [
    prompt(0),
    request(1),
    assistant(3, [toolUse('p1', 'Bash', { command: 'sleep 1' })], null),
    prompt(100),
  ]);
  assert.equal(pending.segments.awaitingUser, 0);
  const open = await measureInline(t, [prompt(0), request(1), prompt(100)]);
  assert.equal(open.segments.awaitingUser, 0);
});

test('each origin marker alone books its wait: task notification awaitingAsync, coordinator or peer awaitingAgent, human or none awaitingUser', async (t) => {
  const cases = [
    ['origin.kind', { origin: { kind: 'task-notification' } }, 'awaitingAsync'],
    ['turnOrigin', { turnOrigin: 'task_notification' }, 'awaitingAsync'],
    ['origin.kind coordinator', { origin: { kind: 'coordinator' } }, 'awaitingAgent'],
    ['origin.kind peer', { origin: { kind: 'peer' } }, 'awaitingAgent'],
    ['an unrelated origin', { origin: { kind: 'human' } }, 'awaitingUser'],
    ['no marker', {}, 'awaitingUser'],
  ];
  for (const [name, extra, category] of cases) {
    const row = await measureInline(t, [
      prompt(0),
      request(1),
      assistant(3, [], 'end_turn'),
      prompt(63, extra),
      request(64),
      assistant(66, [], 'end_turn'),
    ]);
    assert.equal(row.segments[category], 60, name);
    for (const other of ['awaitingAsync', 'awaitingUser', 'awaitingAgent'])
      if (other !== category) assert.equal(row.segments[other], 0, `${name}: ${other}`);
  }
});

// Invariant: a content-free companion entry (`turnCompanion`, `isMeta`, no origin) never closes a
// wait and moves no request or anchor state; the next user entry alone classifies the wait.
const companion = (seconds) =>
  common('user', seconds, {
    isMeta: true,
    turnCompanion: true,
    message: { role: 'user', content: [{ type: 'text', text: 'CANARY_INLINE_COMPANION' }] },
  });
const ended = [prompt(0), request(1), assistant(3, [], 'end_turn')];
const resumed = [request(64), assistant(66, [], 'end_turn')];

test('a companion entry never closes a wait: the following entry decides awaitingAgent, awaitingAsync or awaitingUser', async (t) => {
  const cases = [
    ['a peer entry', { origin: { kind: 'peer' }, isMeta: true }, 'awaitingAgent'],
    ['a task notification', { origin: { kind: 'task-notification' } }, 'awaitingAsync'],
    ['a plain prompt', {}, 'awaitingUser'],
  ];
  for (const [name, extra, category] of cases) {
    const row = await measureInline(t, [...ended, companion(63), prompt(63, extra), ...resumed]);
    assert.equal(row.segments[category], 60, name);
    for (const other of ['awaitingAsync', 'awaitingUser', 'awaitingAgent'])
      if (other !== category) assert.equal(row.segments[other], 0, `${name}: ${other}`);
  }
});

test('a companion that nothing follows leaves the wait open as gap', async (t) => {
  const row = await measureInline(t, [...ended, companion(100)]);
  assert.equal(row.segments.awaitingUser, 0);
  assert.equal(row.segments.awaitingAgent, 0);
  assert.equal(row.segments.gap, 98);
  assert.equal(row.wallSeconds, 100);
});

test('a companion after a response without a terminal stop reason keeps the wait starting at the last assistant entry', async (t) => {
  const row = await measureInline(t, [
    prompt(0),
    request(1),
    assistant(3, [], null),
    companion(63),
    prompt(63, { origin: { kind: 'peer' }, isMeta: true }),
    ...resumed,
  ]);
  assert.equal(row.segments.awaitingAgent, 60);
  assert.equal(row.segments.awaitingUser, 0);
  // Gap is [0,1] (prompt to request) plus [63,64] (resume to the next request).
  assert.equal(row.segments.gap, 2);
});

test('a companion at the millisecond of its prompt books no extra time', async (t) => {
  const row = await measureInline(t, [
    prompt(0),
    companion(0),
    request(1),
    assistant(3, [], 'end_turn'),
  ]);
  assert.deepEqual(row.segments, {
    shell: 0,
    otherTool: 0,
    model: 2,
    awaitingAdmission: 0,
    awaitingAsync: 0,
    awaitingUser: 0,
    awaitingAgent: 0,
    gap: 1,
  });
});

test('a companion between a tool result and the next response leaves segments and busy time unchanged', async (t) => {
  const base = [
    prompt(0),
    request(1),
    assistant(2, [toolUse('c1', 'Bash', { command: 'sleep 1' })]),
    toolResult(12, 'c1'),
  ];
  const tail = [assistant(15, [], 'end_turn')];
  const plain = await measureInline(t, [...base, ...tail]);
  const withCompanion = await measureInline(t, [...base, companion(13), ...tail]);
  assert.deepEqual(withCompanion.segments, plain.segments);
  assert.deepEqual(withCompanion.busy, plain.busy);
  assert.equal(withCompanion.segments.awaitingAgent, 0);
});

test('a tool_use replayed inside api-request-blob is not counted', async (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  const [row] = (await runOk(SESSION_REQUEST, env.deps)).rows;
  const calls = row.toolCalls.reduce((total, group) => total + group.count, 0);
  assert.equal(calls, 5, 'three Bash calls, one Read and one Agent call, none from the blob');
  assert.deepEqual(
    row.toolCalls.map((group) => [group.tool, group.commandClass, group.count]).sort(),
    [
      ['Agent', null, 1],
      ['Bash', 'node --test', 1],
      ['Bash', 'pnpm test', 1],
      ['Bash', 'sleep/wait', 1],
      ['Read', null, 1],
    ].sort(),
  );
  assert.ok(!row.toolCalls.some((group) => group.commandClass === OTHER_SHELL_CLASS));
  assert.ok(!row.coverage.some((note) => note.code === 'unpaired-tool-use'));
});

test('a 600 s t3-project exec behind a cd prefix is class pnpm test and atLimit, as is a 300 s call with an explicit timeout', async (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  const [row] = (await runOk(SESSION_REQUEST, env.deps)).rows;
  assert.deepEqual(row.topCalls, [
    { tool: 'Bash', commandClass: 'pnpm test', seconds: 600, atLimit: true },
    { tool: 'Bash', commandClass: 'node --test', seconds: 300, atLimit: true },
    { tool: 'Agent', commandClass: null, seconds: 60, atLimit: false },
    { tool: 'Read', commandClass: null, seconds: 2, atLimit: false },
    { tool: 'Bash', commandClass: 'sleep/wait', seconds: 1, atLimit: false },
  ]);
  const group = row.toolCalls.find((entry) => entry.commandClass === 'pnpm test');
  assert.equal(group.atLimitCount, 1);
  assert.equal(group.totalSeconds, 600);
  assert.equal(group.maxSeconds, 600);
  // The first group is the largest total.
  assert.equal(row.toolCalls[0].commandClass, 'pnpm test');
});

test('the main row carries the expected coverage codes and nothing else', async (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  const [row] = (await runOk(SESSION_REQUEST, env.deps)).rows;
  assert.deepEqual(row.coverage, [
    { code: 'compaction', count: 1 },
    { code: 'background-run-not-observed', count: 1 },
    { code: 'approval-waits-possible', count: 5 },
  ]);
});

// ---------------------------------------------------------------------------------------------
// Rows: subagents, claude-file, per-row errors

test('a session without a subagents directory returns exactly one row, and claude-file returns the same row', async (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  const viaSession = await runOk(SESSION_REQUEST, env.deps);
  assert.equal(viaSession.rows.length, 1);

  const viaFile = await runOk(
    { session: { kind: 'claude-file', path: env.sessionFile } },
    env.deps,
  );
  assert.deepEqual(viaFile.session, { kind: 'claude-file' });
  assert.deepEqual(viaFile.coverage, []);
  assert.deepEqual(viaFile.rows, viaSession.rows);
});

test('claude-file reads no neighbor even when subagent files sit beside the session', async (t) => {
  const env = layout(t);
  installFixtures(env);
  const viaFile = await runOk(
    { session: { kind: 'claude-file', path: env.sessionFile } },
    env.deps,
  );
  assert.equal(viaFile.rows.length, 1);
  assert.equal(viaFile.rows[0].label, 'main');
  const standalone = path.join(tempDir(t), 'export.jsonl');
  copyFileSync(path.join(FIXTURES, 'main.jsonl'), standalone);
  const exported = await runOk({ session: { kind: 'claude-file', path: standalone } }, {});
  assert.deepEqual(exported.rows, viaFile.rows);
});

test('subagent rows follow file-name order, and one foreign agentId fails only its own row', async (t) => {
  const env = layout(t);
  installFixtures(env);
  const alone = layout(t);
  installFixtures(alone, { subagents: false });
  const mainAlone = (await runOk(SESSION_REQUEST, alone.deps)).rows[0];

  const data = await runOk(SESSION_REQUEST, env.deps);
  assert.deepEqual(
    data.rows.map((row) => row.label),
    ['main', 'subagent 1', 'subagent 2'],
  );
  assert.deepEqual(data.rows[0], mainAlone, 'the main row numbers stay unchanged');
  assert.deepEqual(data.rows[2], {
    label: 'subagent 2',
    sessionId: SESSION,
    agentId: 'zzz999',
    error: { code: 'IDENTITY_MISMATCH' },
  });

  const sub = data.rows[1];
  assert.equal(sub.agentId, 'a1b2c3');
  // The fixture ends with a 120 s idle wait [228,348] closed by a companion and a peer resume.
  assert.equal(sub.wallSeconds, 252);
  assert.deepEqual(sub.segments, {
    shell: 120,
    otherTool: 0,
    model: 10,
    awaitingAdmission: 0,
    awaitingAsync: 0,
    awaitingUser: 0,
    awaitingAgent: 120,
    gap: 2,
  });
  // No explicit timeout: the 120 s default limit applies and the call ran into it.
  assert.deepEqual(sub.topCalls, [
    { tool: 'Bash', commandClass: 'build', seconds: 120, atLimit: true },
  ]);
});

// Invariant: no human writes into a subagent file, so the idle time before an agent's resume
// is awaitingAgent, outside active time, and the peer body never reaches the result.
test('a native subagent row books the wait before a peer resume as awaitingAgent and leaks no origin body', async (t) => {
  const env = layout(t);
  installFixtures(env);
  const data = await runOk(SESSION_REQUEST, env.deps);
  const sub = data.rows[1];
  assert.equal(sub.segments.awaitingAgent, 120);
  assert.equal(sub.segments.awaitingUser, 0);
  assert.equal(sub.busy.awaitingAgent, 120);
  assert.equal(sub.busy.awaitingUser, 0);
  assert.equal(sub.activeSeconds, sub.wallSeconds - 120);
  assert.ok(!JSON.stringify(data).includes('CANARY_PEER_BODY_do_not_leak'));
});

test('every row, main and subagent, carries awaitingAgent in segments and busy', async (t) => {
  const env = layout(t);
  installFixtures(env);
  const data = await runOk(SESSION_REQUEST, env.deps);
  for (const row of data.rows.filter((entry) => !entry.error)) {
    assert.equal(typeof row.segments.awaitingAgent, 'number', row.label);
    assert.equal(typeof row.busy.awaitingAgent, 'number', row.label);
  }
  assert.equal(data.rows[0].segments.awaitingAgent, 0);
});

// Invariant: in an exported subagent file that adopts its identity from `agentId`, a resume after
// a turn end is awaitingAgent; AskUserQuestion and ExitPlanMode stay explicit waits on the human.
test('an adopted subagent row books a plain resume as awaitingAgent and user-wait tools as awaitingUser', async (t) => {
  const asSubagent = (entries) => entries.map((entry) => ({ ...entry, agentId: 'abc123' }));
  const cases = [
    ['AskUserQuestion', 'q1', { questions: 'CANARY_QUESTION' }, 603, 'awaitingUser', 600],
    ['ExitPlanMode', 'x1', { plan: 'CANARY_PLAN' }, 303, 'awaitingUser', 300],
  ];
  for (const [tool, id, input, resultAt, category, expected] of cases) {
    const row = await measureInline(
      t,
      asSubagent([
        prompt(0),
        request(1),
        assistant(3, [toolUse(id, tool, input)]),
        toolResult(resultAt, id),
        request(resultAt + 1),
        assistant(resultAt + 3, [], 'end_turn'),
      ]),
    );
    assert.equal(row.agentId, 'abc123', tool);
    assert.equal(row.segments[category], expected, tool);
    assert.equal(row.segments.awaitingAgent, 0, tool);
  }
  const resume = await measureInline(
    t,
    asSubagent([prompt(0), request(1), assistant(3, [], 'end_turn'), prompt(63), ...resumed]),
  );
  assert.equal(resume.segments.awaitingAgent, 60);
  assert.equal(resume.segments.awaitingUser, 0);
  const notified = await measureInline(
    t,
    asSubagent([...ended, prompt(63, { origin: { kind: 'task-notification' } }), ...resumed]),
  );
  assert.equal(notified.segments.awaitingAsync, 60);
  assert.equal(notified.segments.awaitingAgent, 0);
});

test('includeSubagents false returns only the main row', async (t) => {
  const env = layout(t);
  installFixtures(env);
  const data = await runOk({ ...SESSION_REQUEST, includeSubagents: false }, env.deps);
  assert.equal(data.rows.length, 1);
  assert.equal(data.rows[0].label, 'main');
});

test('a subagent file above the size cap fails only its row with TOO_LARGE', async (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  mkdirSync(env.subagentDir, { recursive: true });
  const big = path.join(env.subagentDir, 'agent-bigone.jsonl');
  writeFileSync(big, `${'x'.repeat(20_000)}\n`);
  const mainBytes = readFileSync(env.sessionFile).length;
  const data = await runOk(SESSION_REQUEST, { ...env.deps, maxSessionBytes: mainBytes + 1000 });
  assert.equal(data.rows[0].wallSeconds, 2905);
  assert.deepEqual(data.rows[1].error, { code: 'TOO_LARGE' });
});

test('a symlinked subagent file fails only its row with UNSAFE_PATH', async (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  mkdirSync(env.subagentDir, { recursive: true });
  const target = path.join(env.root, 'elsewhere.jsonl');
  copyFileSync(path.join(FIXTURES, 'subagent-ok.jsonl'), target);
  symlinkSync(target, path.join(env.subagentDir, 'agent-a1b2c3.jsonl'));
  const data = await runOk(SESSION_REQUEST, env.deps);
  assert.equal(data.rows[0].wallSeconds, 2905);
  assert.deepEqual(data.rows[1].error, { code: 'UNSAFE_PATH' });
});

test('file names that do not match the agent pattern are not subagent rows', async (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  mkdirSync(env.subagentDir, { recursive: true });
  for (const name of ['notes.jsonl', 'agent-.jsonl', 'agent-a1.txt', 'agent-x y.jsonl']) {
    writeFileSync(path.join(env.subagentDir, name), '{}\n');
  }
  const data = await runOk(SESSION_REQUEST, env.deps);
  assert.equal(data.rows.length, 1);
});

// ---------------------------------------------------------------------------------------------
// Error codes and the path and file contract

test('the documented error codes are exactly the ones the contract names', () => {
  assert.deepEqual(
    [...SESSION_TIMING_ERROR_CODES],
    [
      'INVALID_INPUT',
      'UNSAFE_PATH',
      'NOT_FOUND',
      'SCOPE_MISMATCH',
      'IDENTITY_MISMATCH',
      'TOO_LARGE',
    ],
  );
});

test('INVALID_INPUT covers every malformed request shape', async (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  const file = { kind: 'claude-file', path: env.sessionFile };
  const bad = [
    undefined,
    null,
    [],
    {},
    { session: SESSION },
    { session: { kind: 'codex-session', sessionId: SESSION } },
    { session: { kind: 'claude-session' } },
    { session: { kind: 'claude-session', sessionId: '' } },
    { session: { kind: 'claude-session', sessionId: 42 } },
    { session: { kind: 'claude-session', sessionId: '-leading-dash' } },
    { session: { kind: 'claude-session', sessionId: 'has space' } },
    { session: { kind: 'claude-session', sessionId: SESSION, path: '/x.jsonl' } },
    { session: { kind: 'claude-session', sessionId: SESSION, project: 'bad project!' } },
    { session: { kind: 'claude-session', sessionId: SESSION }, includeSubagents: 'yes' },
    { session: { kind: 'claude-session', sessionId: SESSION }, extra: true },
    { session: file, includeSubagents: true },
    { session: { ...file, sessionId: SESSION } },
    { session: { kind: 'claude-file' } },
    { session: { kind: 'claude-file', path: '' } },
    { session: { kind: 'claude-file', path: 7 } },
    { session: { kind: 'claude-file', path: `/${'a'.repeat(5000)}.jsonl` } },
    // A relative export path and a session request without any scope.
    { session: { kind: 'claude-file', path: 'relative/export.jsonl' } },
    { session: { kind: 'claude-session', sessionId: SESSION } },
    { session: { kind: 'claude-session', sessionId: SESSION, checkout: 'relative/checkout' } },
    { session: { kind: 'claude-current' } },
    { session: { kind: 'claude-current', sessionId: SESSION, checkout: CWD } },
  ];
  for (const input of bad) {
    const envelope = await executeOperation('measure', input, env.deps);
    assert.equal(envelope.ok, false, JSON.stringify(input));
    assert.equal(envelope.error.code, 'INVALID_INPUT', JSON.stringify(input));
  }
  const unknown = await executeOperation('summarize', SESSION_REQUEST, env.deps);
  assert.equal(unknown.error.code, 'INVALID_INPUT');
});

test('UNSAFE_PATH covers traversal, separators, links, non-regular files and wrong extensions', async (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  const dir = tempDir(t);
  const realFile = path.join(dir, 'real.jsonl');
  copyFileSync(path.join(FIXTURES, 'main.jsonl'), realFile);
  const linkFile = path.join(dir, 'link.jsonl');
  symlinkSync(realFile, linkFile);
  const directoryNamedJsonl = path.join(dir, 'dir.jsonl');
  mkdirSync(directoryNamedJsonl);
  const wrongExtension = path.join(dir, 'session.txt');
  copyFileSync(realFile, wrongExtension);

  const fileCases = [
    `${dir}/../real.jsonl`,
    `${dir}/a/../real.jsonl`,
    'sub/../../real.jsonl',
    linkFile,
    directoryNamedJsonl,
    wrongExtension,
    `${dir}/real\0.jsonl`,
  ];
  for (const filePath of fileCases) {
    await runError({ session: { kind: 'claude-file', path: filePath } }, env.deps, 'UNSAFE_PATH');
  }

  const sessionCases = [
    { sessionId: '..' },
    { sessionId: '.' },
    { sessionId: 'a/b' },
    { sessionId: 'a\\b' },
    { sessionId: 'a\0b' },
    { sessionId: SESSION, project: '..' },
    { sessionId: SESSION, project: '../x' },
    { sessionId: SESSION, project: 'a/b' },
  ];
  for (const session of sessionCases) {
    await runError({ session: { kind: 'claude-session', ...session } }, env.deps, 'UNSAFE_PATH');
  }
});

test('UNSAFE_PATH refuses a symlinked session file, project directory, projects directory and a non-regular session path', async (t) => {
  const outside = tempDir(t);
  const outsideFile = path.join(outside, 'real.jsonl');
  copyFileSync(path.join(FIXTURES, 'main.jsonl'), outsideFile);

  const linkedFile = layout(t);
  symlinkSync(outsideFile, linkedFile.sessionFile);
  await runError(SESSION_REQUEST, linkedFile.deps, 'UNSAFE_PATH');

  const linkedProject = layout(t);
  rmSync(linkedProject.projectDir, { recursive: true });
  mkdirSync(path.join(outside, 'project'));
  copyFileSync(outsideFile, path.join(outside, 'project', `${SESSION}.jsonl`));
  symlinkSync(path.join(outside, 'project'), linkedProject.projectDir);
  await runError(SESSION_REQUEST, linkedProject.deps, 'UNSAFE_PATH');

  const linkedProjects = layout(t);
  rmSync(path.join(linkedProjects.config, 'projects'), { recursive: true });
  mkdirSync(path.join(outside, 'projects', PROJECT), { recursive: true });
  symlinkSync(path.join(outside, 'projects'), path.join(linkedProjects.config, 'projects'));
  await runError(SESSION_REQUEST, linkedProjects.deps, 'UNSAFE_PATH');

  const directorySession = layout(t);
  mkdirSync(directorySession.sessionFile);
  await runError(SESSION_REQUEST, directorySession.deps, 'UNSAFE_PATH');

  const relativeRoot = layout(t);
  await runError(
    SESSION_REQUEST,
    { ...relativeRoot.deps, env: { CLAUDE_CONFIG_DIR: 'relative/config' } },
    'UNSAFE_PATH',
  );
});

test('a symlinked config root resolves, through CLAUDE_CONFIG_DIR and through the home default', async (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  const link = path.join(env.root, 'config-link');
  symlinkSync(env.config, link);
  const viaEnv = await runOk(SESSION_REQUEST, { ...env.deps, env: { CLAUDE_CONFIG_DIR: link } });
  assert.equal(viaEnv.rows[0].wallSeconds, 2905);

  const home = path.join(env.root, 'home');
  mkdirSync(home);
  symlinkSync(env.config, path.join(home, '.claude'));
  const viaHome = await runOk(SESSION_REQUEST, { ...env.deps, env: {}, homedir: home });
  assert.deepEqual(viaHome.rows, viaEnv.rows);
  const emptyEnv = await runOk(SESSION_REQUEST, {
    ...env.deps,
    env: { CLAUDE_CONFIG_DIR: '' },
    homedir: home,
  });
  assert.deepEqual(emptyEnv.rows, viaEnv.rows);
});

test('NOT_FOUND covers a missing session, project, projects directory, config root and export file', async (t) => {
  const env = layout(t);
  await runError(SESSION_REQUEST, env.deps, 'NOT_FOUND');
  await runError(
    { session: { kind: 'claude-session', sessionId: SESSION, project: PROJECT } },
    env.deps,
    'NOT_FOUND',
  );
  await runError(
    { session: { kind: 'claude-session', sessionId: SESSION, project: 'no-such-project' } },
    env.deps,
    'NOT_FOUND',
  );
  await runError(
    { session: { ...SESSION_REQUEST.session, checkout: '/work/another' } },
    env.deps,
    'NOT_FOUND',
  );
  rmSync(path.join(env.config, 'projects'), { recursive: true });
  await runError(SESSION_REQUEST, env.deps, 'NOT_FOUND');
  await runError(
    SESSION_REQUEST,
    { ...env.deps, env: { CLAUDE_CONFIG_DIR: path.join(env.root, 'missing') } },
    'NOT_FOUND',
  );
  await runError(
    { session: { kind: 'claude-file', path: path.join(env.root, 'missing.jsonl') } },
    env.deps,
    'NOT_FOUND',
  );
});

test('SCOPE_MISMATCH reports an admitted project that lacks a session the current project holds', async (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  mkdirSync(path.join(env.config, 'projects', 'admitted-other-project'));
  await runError(
    {
      session: {
        kind: 'claude-session',
        sessionId: SESSION,
        project: 'admitted-other-project',
        checkout: CWD,
      },
    },
    env.deps,
    'SCOPE_MISMATCH',
  );
  // The admitted project itself resolves, and it never falls back to another project.
  const admitted = layout(t, 'admitted-other-project');
  copyFileSync(path.join(FIXTURES, 'main.jsonl'), admitted.sessionFile);
  const data = await runOk(
    { session: { kind: 'claude-session', sessionId: SESSION, project: 'admitted-other-project' } },
    admitted.deps,
  );
  assert.deepEqual(data.session, {
    kind: 'claude-session',
    sessionId: SESSION,
    project: 'admitted-other-project',
    scope: 'project',
  });
});

test('IDENTITY_MISMATCH fails the request when the main file names another session or none', async (t) => {
  const env = layout(t);
  writeSession(env.sessionFile, [
    prompt(0),
    { ...request(1), sessionId: 'another-session-id' },
    assistant(3, [], 'end_turn'),
  ]);
  await runError(SESSION_REQUEST, env.deps, 'IDENTITY_MISMATCH');

  const anonymous = path.join(env.root, 'anonymous.jsonl');
  writeSession(anonymous, [
    { type: 'user', timestamp: iso(0) },
    { type: 'assistant', timestamp: iso(1) },
  ]);
  await runError(
    { session: { kind: 'claude-file', path: anonymous } },
    env.deps,
    'IDENTITY_MISMATCH',
  );

  const mixed = path.join(env.root, 'mixed.jsonl');
  writeSession(mixed, [prompt(0), { ...prompt(5), sessionId: 'second-session' }]);
  await runError({ session: { kind: 'claude-file', path: mixed } }, env.deps, 'IDENTITY_MISMATCH');
});

test('a subagent entry without an agent identity or with another one is IDENTITY_MISMATCH for its row', async (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  mkdirSync(env.subagentDir, { recursive: true });
  writeSession(path.join(env.subagentDir, 'agent-noagent.jsonl'), [
    prompt(0),
    assistant(3, [], 'end_turn'),
  ]);
  writeSession(path.join(env.subagentDir, 'agent-wrongses.jsonl'), [
    { ...prompt(0), agentId: 'wrongses', sessionId: 'someone-else' },
  ]);
  const data = await runOk(SESSION_REQUEST, env.deps);
  assert.deepEqual(
    data.rows.slice(1).map((row) => [row.agentId, row.error.code]),
    [
      ['noagent', 'IDENTITY_MISMATCH'],
      ['wrongses', 'IDENTITY_MISMATCH'],
    ],
  );
});

test('TOO_LARGE fails the request for a main file above the lowered cap, and the cap is reported', async (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  const size = readFileSync(env.sessionFile).length;
  await runError(SESSION_REQUEST, { ...env.deps, maxSessionBytes: size - 1 }, 'TOO_LARGE');
  const data = await runOk(SESSION_REQUEST, { ...env.deps, maxSessionBytes: size });
  assert.equal(data.limits.maxSessionBytes, size);
  await runError(
    { session: { kind: 'claude-file', path: env.sessionFile } },
    { ...env.deps, maxSessionBytes: 10 },
    'TOO_LARGE',
  );
});

test('error envelopes carry only the code and a fixed message, never request text', async () => {
  const envelope = await executeOperation(
    'measure',
    { session: { kind: 'claude-session', sessionId: 'CANARY_REQUEST_ID/with-slash' } },
    {},
  );
  assert.equal(envelope.ok, false);
  assert.deepEqual(Object.keys(envelope.error).sort(), ['code', 'message']);
  assert.ok(!JSON.stringify(envelope).includes('CANARY'));
});

// ---------------------------------------------------------------------------------------------
// atLimit

test('atLimit uses the 120 s default when a call names no timeout', async (t) => {
  assert.equal(SHELL_LIMITS_MS.default, 120_000);
  assert.equal(SHELL_LIMITS_MS.max, 600_000);
  const cases = [
    [120, true],
    [115, true],
    [125, true],
    [114, false],
    [126, false],
    [300, false],
    [60, false],
  ];
  for (const [duration, atLimit] of cases) {
    const row = await measureInline(t, shellSession(duration, { command: 'pnpm test' }));
    assert.equal(row.topCalls[0].seconds, duration);
    assert.equal(row.topCalls[0].atLimit, atLimit, `${duration} s`);
  }
});

test('atLimit uses an explicit numeric timeout, caps it at the 600 s maximum and ignores non-numeric values', async (t) => {
  const cases = [
    [{ command: 'pnpm test', timeout: 300_000 }, 300, true],
    [{ command: 'pnpm test', timeout: 300_000 }, 120, false],
    [{ command: 'pnpm test', timeout: 900_000 }, 600, true],
    [{ command: 'pnpm test', timeout: 900_000 }, 300, false],
    [{ command: 'pnpm test', timeout: '300000' }, 120, true],
    [{ command: 'pnpm test', timeout: -5 }, 120, true],
    [{ command: 'pnpm test', timeout: 0 }, 120, true],
  ];
  for (const [input, duration, atLimit] of cases) {
    const row = await measureInline(t, shellSession(duration, input));
    assert.equal(row.topCalls[0].atLimit, atLimit, `${JSON.stringify(input)} at ${duration} s`);
    assert.equal(row.toolCalls[0].atLimitCount, atLimit ? 1 : 0);
  }
});

test('a run_in_background shell call and a non-shell call are never atLimit', async (t) => {
  const background = await measureInline(
    t,
    shellSession(120, { command: 'pnpm test', run_in_background: true }),
  );
  assert.equal(background.topCalls[0].atLimit, false);
  assert.ok(background.coverage.some((note) => note.code === 'background-run-not-observed'));

  const read = await measureInline(t, [
    prompt(0),
    request(1),
    assistant(2, [toolUse('rd1', 'Read', { file_path: '/CANARY_PATH', timeout: 1 })]),
    toolResult(602, 'rd1'),
    request(603),
    assistant(604, [], 'end_turn'),
  ]);
  assert.equal(read.topCalls[0].atLimit, false);
  assert.equal(read.topCalls[0].commandClass, null);
});

test('topCalls keeps only the slowest TOP_CALLS single calls', async (t) => {
  const entries = [prompt(0)];
  let at = 1;
  for (let index = 0; index < TOP_CALLS + 3; index += 1) {
    entries.push(
      request(at),
      assistant(at + 1, [toolUse(`t${index}`, 'Bash', { command: 'git status' })]),
    );
    entries.push(toolResult(at + 1 + (index + 1), `t${index}`));
    at += index + 4;
  }
  const row = await measureInline(t, entries);
  assert.equal(row.topCalls.length, TOP_CALLS);
  assert.equal(row.topCalls[0].seconds, TOP_CALLS + 3);
  assert.equal(row.toolCalls[0].count, TOP_CALLS + 3);
});

// ---------------------------------------------------------------------------------------------
// Interval model edge cases

test('overlapping tool calls count once on the wall clock while busy time keeps the parallelism', async (t) => {
  const row = await measureInline(t, [
    prompt(0),
    request(1),
    assistant(2, [
      toolUse('p1', 'Bash', { command: 'sleep 30' }),
      toolUse('p2', 'Bash', { command: 'sleep 30' }),
      toolUse('p3', 'Task', { prompt: 'CANARY_SUBAGENT_PROMPT' }),
    ]),
    toolResult(32, 'p1'),
    toolResult(32, 'p2'),
    toolResult(52, 'p3'),
    request(53),
    assistant(55, [], 'end_turn'),
  ]);
  assert.equal(row.wallSeconds, 55);
  // Shell [2,32] outranks the other tool [2,52]; the Task call owns the remainder [32,52].
  assert.equal(row.segments.shell, 30);
  assert.equal(row.segments.otherTool, 20);
  assert.equal(row.busy.shell, 60);
  assert.equal(row.busy.otherTool, 50);
  assert.ok(row.busy.shell + row.busy.otherTool + row.busy.model > row.wallSeconds);
});

test('segmentIntervals attributes an instant to the highest category and sends open time to gap', () => {
  const { segments, openMs } = segmentIntervals(
    [
      { category: 'model', start: 0, end: 100 },
      { category: 'shell', start: 20, end: 60 },
      { category: 'awaitingUser', start: 50, end: 120 },
      { category: 'open', start: 90, end: 200 },
    ],
    0,
    200,
  );
  assert.deepEqual(segments, {
    shell: 40,
    otherTool: 0,
    model: 60,
    awaitingAdmission: 0,
    awaitingAsync: 0,
    awaitingUser: 20,
    awaitingAgent: 0,
    gap: 80,
  });
  assert.equal(openMs, 80);
  assert.deepEqual(segmentIntervals([], null, null).segments.gap, 0);
});

test('a request without an api-request marker is counted as estimated and starts at the previous entry', async (t) => {
  const row = await measureInline(t, [
    prompt(0),
    assistant(10, [toolUse('e1', 'Read', { file_path: '/CANARY_PATH' })]),
    toolResult(14, 'e1'),
    assistant(20, [], 'end_turn'),
  ]);
  assert.equal(row.requests.count, 2);
  assert.equal(row.requests.estimated, 2);
  assert.ok(row.coverage.some((note) => note.code === 'model-time-estimated' && note.count === 2));
  // [0,10] and [14,20] are inferred model time, [10,14] is the Read call.
  assert.equal(row.segments.model, 16);
  assert.equal(row.segments.otherTool, 4);
});

test('a session with api-request markers is not marked as estimated', async (t) => {
  const row = await measureInline(t, [prompt(0), request(1), assistant(4, [], 'end_turn')]);
  assert.equal(row.requests.estimated, 0);
  assert.ok(!row.coverage.some((note) => note.code === 'model-time-estimated'));
});

test('work still open at read time is counted as gap and noted as open-at-read-time', async (t) => {
  const row = await measureInline(t, [
    prompt(0),
    request(1),
    assistant(3, [toolUse('o1', 'Bash', { command: 'pnpm test' })]),
    assistant(10, [], 'tool_use'),
    prompt(20),
  ]);
  assert.equal(row.wallSeconds, 20);
  assert.equal(row.segments.shell, 0);
  assert.equal(row.segments.model, 9);
  assert.equal(row.segments.gap, 11);
  assert.deepEqual(
    row.coverage.find((note) => note.code === 'open-at-read-time'),
    { code: 'open-at-read-time', seconds: 10 },
  );
  assert.equal(row.toolCalls.length, 0, 'an unanswered call is no finished call');
});

test('an unanswered tool call that a later request supersedes is noted as unpaired', async (t) => {
  const row = await measureInline(t, [
    prompt(0),
    request(1),
    assistant(3, [toolUse('u1', 'Bash', { command: 'git status' })]),
    request(10),
    assistant(12, [], 'end_turn'),
  ]);
  assert.deepEqual(
    row.coverage.find((note) => note.code === 'unpaired-tool-use'),
    { code: 'unpaired-tool-use', count: 1 },
  );
});

test('malformed lines are counted and skipped, blank lines are ignored', async (t) => {
  const row = await measureInline(t, [
    prompt(0),
    '{"type":"assistant", CANARY_BROKEN',
    '',
    '[1,2,3]',
    '"CANARY_STRING"',
    '   ',
    { ...request(1), timestamp: 'not-a-date' },
    { type: 'assistant', sessionId: SESSION },
    request(2),
    assistant(5, [], 'end_turn'),
  ]);
  assert.deepEqual(
    row.coverage.find((note) => note.code === 'malformed-lines'),
    { code: 'malformed-lines', count: 5 },
  );
  assert.equal(row.wallSeconds, 5);
  assert.equal(row.segments.model, 3);
});

test('a compaction summary keeps its wait as gap, not awaitingUser, and is noted', async (t) => {
  const row = await measureInline(t, [
    prompt(0),
    request(1),
    assistant(3, [], 'end_turn'),
    prompt(100, { isCompactSummary: true }),
    request(101),
    assistant(104, [], 'end_turn'),
  ]);
  assert.equal(row.segments.awaitingUser, 0);
  assert.equal(row.segments.model, 5);
  assert.equal(row.segments.gap, 99);
  assert.deepEqual(
    row.coverage.find((note) => note.code === 'compaction'),
    { code: 'compaction', count: 1 },
  );
});

test('AskUserQuestion time is awaitingUser, outside active time and the tool share', async (t) => {
  const row = await measureInline(t, [
    prompt(0),
    request(1),
    assistant(3, [toolUse('q1', 'AskUserQuestion', { questions: 'CANARY_QUESTION' })]),
    toolResult(603, 'q1'),
    request(604),
    assistant(606, [], 'end_turn'),
  ]);
  assert.equal(row.segments.awaitingUser, 600);
  assert.equal(row.segments.otherTool, 0);
  assert.equal(row.activeSeconds, row.wallSeconds - 600);
  assert.equal(row.toolShare, 0);
  assert.equal(row.toolCalls[0].tool, 'AskUserQuestion');
  // A user wait is no slow tool call and no possible approval wait.
  assert.deepEqual(row.topCalls, []);
  assert.ok(!row.coverage.some((note) => note.code === 'approval-waits-possible'));
});

test('tool names outside the safe pattern are reported as unknown-tool', async (t) => {
  const row = await measureInline(t, [
    prompt(0),
    request(1),
    assistant(2, [toolUse('n1', 'CANARY name with spaces', {})]),
    toolResult(5, 'n1'),
    request(6),
    assistant(8, [], 'end_turn'),
  ]);
  assert.equal(row.toolCalls[0].tool, 'unknown-tool');
});

test('an empty session returns an all-zero row without errors', async (t) => {
  const row = await measureInline(t, [common('user', 0)]);
  assert.equal(row.wallSeconds, 0);
  assert.equal(row.toolShare, null);
  assert.equal(row.modelShare, null);
  assert.equal(row.requests.medianFirstResponseSeconds, null);
});

test('ExitPlanMode time is awaitingUser and stays out of topCalls', async (t) => {
  const row = await measureInline(t, [
    prompt(0),
    request(1),
    assistant(3, [toolUse('x1', 'ExitPlanMode', { plan: 'CANARY_PLAN' })]),
    toolResult(303, 'x1'),
    request(304),
    assistant(306, [], 'end_turn'),
  ]);
  assert.equal(row.segments.awaitingUser, 300);
  assert.equal(row.segments.otherTool, 0);
  assert.deepEqual(row.topCalls, []);
});

// Invariant: real Claude Code transcripts write one content block per assistant entry and start
// tools while the response streams, so a later block of the same response (same message id) can
// follow an earlier tool result. It continues that request and never drops a pending call.
test('a streamed response with interleaved tool results keeps its pending shell call', async (t) => {
  const data = await runOk(
    { session: { kind: 'claude-file', path: path.join(FIXTURES, 'streamed.jsonl') } },
    {},
  );
  const [row] = data.rows;
  assert.equal(row.wallSeconds, 150);
  assert.deepEqual(row.segments, {
    shell: 120,
    otherTool: 1,
    model: 7,
    awaitingAdmission: 0,
    awaitingAsync: 0,
    awaitingUser: 0,
    awaitingAgent: 0,
    gap: 22,
  });
  assert.deepEqual(row.requests, { count: 2, estimated: 0, medianFirstResponseSeconds: 2 });
  assert.deepEqual(row.topCalls, [
    { tool: 'Bash', commandClass: 'pnpm test', seconds: 120, atLimit: true },
    { tool: 'Read', commandClass: null, seconds: 2, atLimit: false },
    { tool: 'Read', commandClass: null, seconds: 1, atLimit: false },
  ]);
  // The `sleep 600` call is still pending at read time: open gap, not unpaired.
  assert.deepEqual(row.coverage, [
    { code: 'open-at-read-time', seconds: 20 },
    { code: 'approval-waits-possible', count: 3 },
  ]);
});

test('an assistant entry of a new message without a marker starts an inferred request but keeps pending calls', async (t) => {
  const withId = (seconds, id, blocks, stop) => {
    const entry = assistant(seconds, blocks, stop);
    entry.message.id = id;
    return entry;
  };
  const row = await measureInline(t, [
    prompt(0),
    request(1),
    withId(2, 'm1', [toolUse('k1', 'Bash', { command: 'pnpm test' })]),
    withId(3, 'm1', [toolUse('k2', 'Read', { file_path: '/CANARY_PATH' })]),
    toolResult(4, 'k2'),
    withId(6, 'm2', [toolUse('k3', 'Read', { file_path: '/CANARY_PATH' })]),
    toolResult(7, 'k3'),
    toolResult(60, 'k1'),
    request(61),
    withId(63, 'm3', [], 'end_turn'),
  ]);
  assert.equal(row.segments.shell, 58);
  // The file carries markers, so they alone count requests and the inferred start is no estimate.
  assert.equal(row.requests.count, 2);
  assert.equal(row.requests.estimated, 0);
  assert.ok(!row.coverage.some((note) => note.code === 'unpaired-tool-use'));
});

// Invariant: a host-generated `<synthetic>` assistant notice is no model request and no model time;
// only its terminal stop reason survives, as the boundary the next prompt's wait starts at.
test('a synthetic assistant notice adds no request and no model time but keeps the turn boundary', async (t) => {
  const notice = assistant(5, [], 'stop_sequence');
  notice.message.model = '<synthetic>';
  const row = await measureInline(t, [
    prompt(0),
    request(1),
    assistant(2, [], 'end_turn'),
    notice,
    prompt(105),
    request(106),
    assistant(107, [], 'end_turn'),
  ]);
  assert.equal(row.requests.count, 2);
  assert.equal(row.requests.estimated, 0);
  // Model time is [1,2] and [106,107]; the notice at 5 extends neither.
  assert.equal(row.segments.model, 2);
  assert.equal(row.segments.awaitingUser, 100);
});

// Invariant: in a marker file whose entries carry no message id, a block after a tool result keeps
// the time split but adds no request and no first-response sample.
test('entries without a message id after a tool result add no request in a marker file', async (t) => {
  const row = await measureInline(t, [
    prompt(0),
    request(1),
    assistant(3, [toolUse('j1', 'Read', { file_path: '/CANARY_PATH' })]),
    toolResult(4, 'j1'),
    assistant(10, [toolUse('j2', 'Read', { file_path: '/CANARY_PATH' })]),
    toolResult(11, 'j2'),
    request(12),
    assistant(14, [], 'end_turn'),
  ]);
  assert.equal(row.requests.count, 2);
  assert.equal(row.requests.estimated, 0);
  assert.equal(row.requests.medianFirstResponseSeconds, 2);
  assert.equal(row.segments.model, 10);
  assert.ok(!row.coverage.some((note) => note.code === 'model-time-estimated'));
});

test("without markers, a call a later request superseded is unpaired, the last request's call open", async (t) => {
  const row = await measureInline(t, [
    prompt(0),
    assistant(2, [toolUse('v1', 'Bash', { command: 'pnpm test' })]),
    prompt(10),
    assistant(12, [toolUse('v2', 'Bash', { command: 'pnpm build' })]),
    prompt(20),
  ]);
  assert.equal(row.requests.count, 2);
  assert.equal(row.requests.estimated, 2);
  assert.deepEqual(
    row.coverage.find((note) => note.code === 'unpaired-tool-use'),
    { code: 'unpaired-tool-use', count: 1 },
  );
  assert.deepEqual(
    row.coverage.find((note) => note.code === 'open-at-read-time'),
    { code: 'open-at-read-time', seconds: 8 },
  );
});

test('a failure while parsing a line stays an internal error, not a path error', async (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  // Only a stat or read failure becomes UNSAFE_PATH; a defect past the file I/O stays internal.
  const original = Date.parse;
  Date.parse = () => {
    throw new TypeError('synthetic parser defect');
  };
  let envelope;
  try {
    envelope = await executeOperation('measure', SESSION_REQUEST, env.deps);
  } finally {
    Date.parse = original;
  }
  assert.equal(envelope.ok, false);
  assert.equal(envelope.error.code, 'INTERNAL_ERROR');
});

test('claude-current reads the session ID from CLAUDE_CODE_SESSION_ID and matches claude-session', async (t) => {
  const env = layout(t);
  installFixtures(env);
  const viaSession = await runOk(SESSION_REQUEST, env.deps);
  const current = { session: { kind: 'claude-current', checkout: CWD } };
  const viaCurrent = await runOk(current, {
    ...env.deps,
    env: { ...env.deps.env, CLAUDE_CODE_SESSION_ID: SESSION },
  });
  assert.deepEqual(viaCurrent.rows, viaSession.rows);
  assert.deepEqual(viaCurrent.session, {
    kind: 'claude-current',
    sessionId: SESSION,
    scope: 'checkout',
  });
  await runError(current, env.deps, 'NOT_FOUND');
  await runError(
    current,
    { ...env.deps, env: { ...env.deps.env, CLAUDE_CODE_SESSION_ID: '../escape' } },
    'UNSAFE_PATH',
  );
});

test('the scope never comes from the working directory', async (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  // A cwd dependency is ignored: only the request's checkout or project decides the project.
  await runError(
    { session: { kind: 'claude-session', sessionId: SESSION } },
    { ...env.deps, cwd: CWD },
    'INVALID_INPUT',
  );
  const byProject = await runOk(
    { session: { kind: 'claude-session', sessionId: SESSION, project: PROJECT } },
    { ...env.deps, cwd: '/somewhere/else' },
  );
  assert.equal(byProject.rows[0].wallSeconds, 2905);
});

test('a read failure on one subagent file fails only its row with a coded error', async (t) => {
  const env = layout(t);
  installFixtures(env);
  const real = await import('node:fs/promises');
  const fs = {
    ...real,
    async open(file, flags) {
      if (!file.endsWith('agent-a1b2c3.jsonl')) return real.open(file, flags);
      const handle = await real.open(file, flags);
      return {
        stat: async () => {
          throw Object.assign(new Error('synthetic EIO'), { code: 'EIO' });
        },
        close: () => handle.close(),
      };
    },
  };
  const data = await runOk(SESSION_REQUEST, { ...env.deps, fs });
  assert.equal(data.rows[0].wallSeconds, 2905);
  assert.deepEqual(data.rows[1].error, { code: 'UNSAFE_PATH' });
  assert.deepEqual(data.rows[2].error, { code: 'IDENTITY_MISMATCH' });
});

// ---------------------------------------------------------------------------------------------
// Classifier

const CLASS_TABLE = [
  // package-manager scripts
  ['pnpm test', 'pnpm test'],
  ['pnpm run test:unit', 'pnpm test'],
  ['pnpm test:distribution', 'pnpm test'],
  ['pnpm -C /CANARY_DIR test', 'pnpm test'],
  ['pnpm --filter foo run test', 'pnpm test'],
  ['npm test', 'pnpm test'],
  ['yarn test', 'pnpm test'],
  ['bun run test', 'pnpm test'],
  ['node --test test/a.test.mjs', 'node --test'],
  ['node --test --test-name-pattern=x test/', 'node --test'],
  ['pnpm build', 'build'],
  ['pnpm run build:all', 'build'],
  ['node build.mjs', 'build'],
  ['node ./build.cjs', 'build'],
  ['tsc -p .', 'build'],
  ['make all', 'build'],
  ['cargo build --release', 'build'],
  ['pnpm install', 'install'],
  ['pnpm i', 'install'],
  ['npm ci', 'install'],
  ['pnpm add left-pad', 'install'],
  ['pnpm format', 'format/lint'],
  ['pnpm lint', 'format/lint'],
  ['pnpm agent:check', 'format/lint'],
  ['pnpm typecheck', 'format/lint'],
  ['oxfmt --check .', 'format/lint'],
  ['prettier --write .', 'format/lint'],
  ['cargo fmt', 'format/lint'],
  ['cargo clippy', 'format/lint'],
  ['git status', 'git'],
  ['/usr/bin/git log --oneline', 'git'],
  ['gh pr view 1', 'gh'],
  ['sleep 30', 'sleep/wait'],
  ['wait', 'sleep/wait'],
  ['cat README.md', 'file read/search'],
  ['rg --files', 'file read/search'],
  ['find . -name x', 'file read/search'],
  ['ls -la', 'file read/search'],
  // unknown
  ['echo hello', OTHER_SHELL_CLASS],
  ['curl https://example.invalid', OTHER_SHELL_CLASS],
  ['pnpm dev', OTHER_SHELL_CLASS],
  ['node script.mjs', OTHER_SHELL_CLASS],
  ['cargo run', OTHER_SHELL_CLASS],
  ['', OTHER_SHELL_CLASS],
  ['   ', OTHER_SHELL_CLASS],
  // wrappers
  ['cd /CANARY_DIR && pnpm test', 'pnpm test'],
  ['FOO=bar pnpm test', 'pnpm test'],
  ['FOO=bar BAZ="a b" node --test x', 'node --test'],
  ['env FOO=1 pnpm test', 'pnpm test'],
  ['env -i FOO=1 pnpm test', 'pnpm test'],
  ['env -u HOME pnpm test', 'pnpm test'],
  ['timeout 60 pnpm test', 'pnpm test'],
  ['timeout -s KILL 60 pnpm test', 'pnpm test'],
  ['timeout --kill-after 5 60 pnpm build', 'build'],
  ['time pnpm test', 'pnpm test'],
  ['nohup pnpm test', 'pnpm test'],
  ['command pnpm test', 'pnpm test'],
  ['exec pnpm test', 'pnpm test'],
  ['t3-project exec --environment e --worktree /w -- pnpm test', 'pnpm test'],
  ['t3-project run --environment e -- node build.mjs', 'build'],
  ['cd /CANARY_DIR && t3-project exec --environment e --worktree /w -- pnpm test', 'pnpm test'],
  ['t3-project inspect --compact --worktree /w', OTHER_SHELL_CLASS],
  ['t3-project exec --environment e', OTHER_SHELL_CLASS],
  ['npx oxfmt .', 'format/lint'],
  ['npx --yes prettier --check .', 'format/lint'],
  ['bunx eslint .', 'format/lint'],
  ['pnpm exec oxfmt test/a.mjs', 'format/lint'],
  ['pnpm dlx prettier .', 'format/lint'],
  ['pnpm exec node --test x', 'node --test'],
  ['bash -c "pnpm test"', 'pnpm test'],
  ["sh -c 'cd x && pnpm build'", 'build'],
  ['zsh -c "git status"', 'git'],
  ['bash -c', OTHER_SHELL_CLASS],
  // chains: the class earliest in the classifier list wins
  ['git status && pnpm test', 'pnpm test'],
  ['pnpm test && git status', 'pnpm test'],
  ['pnpm test; git status', 'pnpm test'],
  ['git status || pnpm build', 'build'],
  ['git add . & pnpm test', 'pnpm test'],
  ['cat a | grep x | git apply', 'git'],
  ['git status\npnpm test', 'pnpm test'],
  ['pnpm lint && pnpm build', 'build'],
  ['pnpm install && pnpm test', 'pnpm test'],
  ['pnpm install && node --test x', 'node --test'],
  ['echo a && echo b', OTHER_SHELL_CLASS],
  ['echo a && cat file', 'file read/search'],
  ['(cd x && pnpm test)', 'pnpm test'],
  ['{ git status; node build.mjs; }', 'build'],
  // quoting, redirection and heredocs
  ['echo "a && pnpm test"', OTHER_SHELL_CLASS],
  ["echo 'pnpm test; git status'", OTHER_SHELL_CLASS],
  ['pnpm test 2>&1 | tail -5', 'pnpm test'],
  ['pnpm test > /CANARY_DIR/out.log 2>&1', 'pnpm test'],
  ['pnpm test &> out.log', 'pnpm test'],
  ['git status 2>&1', 'git'],
  ["cat <<'EOF'\npnpm test\nEOF", 'file read/search'],
  ['cat <<EOF > notes.md\nnode build.mjs\nEOF\ngit status', 'git'],
  ['cat <<-EOF\n\tpnpm test\n\tEOF', 'file read/search'],
  ['git commit -m "$(cat <<\'EOF\'\npnpm test\nEOF\n)"', 'git'],
  // `2>&1` is one word and keeps the next one; `-lc` and `-ec` unwrap like `-c`; `-w` takes no value
  ['pnpm 2>&1 test', 'pnpm test'],
  ['git 2>&1 status && echo x', 'git'],
  ['pnpm test 2> /CANARY_DIR/err.log', 'pnpm test'],
  ['bash -lc "pnpm test"', 'pnpm test'],
  ["sh -ec 'node build.mjs'", 'build'],
  ['pnpm -w test', 'pnpm test'],
  ['pnpm -w run build', 'build'],
  // polling loops show as waiting: sleep/wait ranks above git, gh and file reads
  ['while sleep 5; do gh pr checks 1; done', 'sleep/wait'],
  ['until gh pr checks 1; do sleep 10; done', 'sleep/wait'],
  ['sleep 30 && git log', 'sleep/wait'],
  ['ls && sleep 1', 'sleep/wait'],
  ['if git diff --quiet; then echo ok; fi', 'git'],
];

test('the classifier maps every wrapper, chain, quoting and unknown form to its fixed class', () => {
  for (const [command, expected] of CLASS_TABLE) {
    assert.equal(classifyCommand(command), expected, JSON.stringify(command));
  }
});

test('the classifier returns only a fixed label and handles non-string and oversized input', () => {
  const labels = new Set([...COMMAND_CLASSES.map(([label]) => label), OTHER_SHELL_CLASS]);
  for (const [command] of CLASS_TABLE) assert.ok(labels.has(classifyCommand(command)));
  for (const value of [undefined, null, 42, {}, [], true]) {
    assert.equal(classifyCommand(value), OTHER_SHELL_CLASS);
  }
  // A command past the 64 KiB bound is cut before parsing: its tail never decides the class.
  assert.equal(classifyCommand(`${'echo x && '.repeat(10_000)}pnpm test`), OTHER_SHELL_CLASS);
  assert.deepEqual(
    COMMAND_CLASSES.map(([label]) => label),
    [
      'pnpm test',
      'node --test',
      'build',
      'install',
      'format/lint',
      'sleep/wait',
      'git',
      'gh',
      'file read/search',
    ],
  );
});

test('nested shell wrappers unwrap three levels and no deeper', () => {
  const wrap = (command) => `bash -c ${JSON.stringify(command)}`;
  assert.equal(classifyCommand(wrap('pnpm test')), 'pnpm test');
  assert.equal(classifyCommand(wrap(wrap(wrap('pnpm test')))), 'pnpm test');
  assert.equal(classifyCommand(wrap(wrap(wrap(wrap('pnpm test'))))), OTHER_SHELL_CLASS);
});

test('a chain of more than 64 commands is classified from its first 64 segments only', () => {
  const chain = `${Array.from({ length: 64 }, () => 'echo x').join(' && ')} && pnpm test`;
  assert.equal(classifyCommand(chain), OTHER_SHELL_CLASS);
  assert.equal(classifyCommand(`pnpm test && ${chain}`), 'pnpm test');
});

// ---------------------------------------------------------------------------------------------
// Content-free output

test('no canary from any fixture content field reaches a result, for every fixture and kind', async (t) => {
  assert.ok(
    FIXTURE_CANARIES.length >= 15,
    'the fixtures must carry canaries in every content field',
  );
  const env = layout(t);
  installFixtures(env);
  const results = [
    await executeOperation('measure', SESSION_REQUEST, env.deps),
    await executeOperation('measure', { ...SESSION_REQUEST, includeSubagents: false }, env.deps),
  ];
  for (const name of CANARY_FIXTURE_FILES) {
    results.push(
      await executeOperation(
        'measure',
        { session: { kind: 'claude-file', path: path.join(FIXTURES, name) } },
        {},
      ),
    );
  }
  for (const envelope of results) {
    const text = JSON.stringify(envelope);
    for (const canary of FIXTURE_CANARIES) assert.ok(!text.includes(canary), `leaked ${canary}`);
  }
  // Command text, the cwd and file paths of the fixtures never appear in the main result.
  const main = JSON.stringify(results[0]);
  for (const secret of [
    'CANARY_DIR',
    'secret-project',
    'CANARY_BRANCH',
    'CANARY_ENV',
    'test/CANARY',
  ]) {
    assert.ok(!main.includes(secret), secret);
  }
  // Each fixture file is also a valid export: one row, identity adopted from the file.
  for (const envelope of results.slice(2)) {
    assert.equal(envelope.ok, true);
    assert.equal(envelope.data.rows.length, 1);
  }
});

test('rows expose only the documented keys', async (t) => {
  const env = layout(t);
  installFixtures(env);
  const data = await runOk(SESSION_REQUEST, env.deps);
  assert.deepEqual(Object.keys(data).sort(), ['coverage', 'limits', 'rows', 'session']);
  assert.deepEqual(Object.keys(data.rows[0]).sort(), [
    'activeSeconds',
    'agentId',
    'busy',
    'coverage',
    'firstTimestamp',
    'label',
    'lastTimestamp',
    'modelShare',
    'requests',
    'segments',
    'sessionId',
    'toolCalls',
    'toolShare',
    'topCalls',
    'wallSeconds',
  ]);
  assert.deepEqual(Object.keys(data.rows[1].toolCalls[0]).sort(), [
    'admissionSeconds',
    'atLimitCount',
    'commandClass',
    'count',
    'maxSeconds',
    'tool',
    'totalSeconds',
  ]);
  assert.deepEqual(Object.keys(data.rows[1].topCalls[0]).sort(), [
    'atLimit',
    'commandClass',
    'seconds',
    'tool',
  ]);
});

// ---------------------------------------------------------------------------------------------
// Admission records
//
// The optional `admissionFile` is a host-written JSON Lines file: a header `{coveredFrom}` and one
// `{requestedAt, admittedAt, endedAt}` per run. These tests build the sessions inline (one call
// per scenario) and write the records beside them, so every rule has one named case.

const ADMISSION_FIXTURES = path.join(FIXTURES, 'admission');
const COVERED = { coveredFrom: iso(-3600) };
const record = (requested, admitted, ended) => ({
  requestedAt: iso(requested),
  admittedAt: admitted === null ? null : iso(admitted),
  endedAt: iso(ended),
});

// A claude-session layout holding `entries`, plus subagent files keyed by agent ID.
function sessionEnv(t, entries, subagents = {}) {
  const env = layout(t);
  writeSession(env.sessionFile, entries);
  if (Object.keys(subagents).length > 0) mkdirSync(env.subagentDir, { recursive: true });
  for (const [id, sub] of Object.entries(subagents)) {
    writeSession(
      path.join(env.subagentDir, `agent-${id}.jsonl`),
      sub.map((entry) => ({ ...entry, agentId: id })),
    );
  }
  return env;
}

// Writes the records file; `header: null` writes the lines without a header.
function recordsFile(t, records, { header = COVERED, name = 'records.jsonl' } = {}) {
  const file = path.join(tempDir(t), name);
  const lines = header === null ? records : [header, ...records];
  writeFileSync(
    file,
    `${lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line))).join('\n')}\n`,
  );
  return file;
}

// Measures a session with its records and returns the whole result.
async function measureWithRecords(t, entries, records, options = {}) {
  const { subagents, deps, request: extra, ...fileOptions } = options;
  const env = sessionEnv(t, entries, subagents);
  const admissionFile = recordsFile(t, records, fileOptions);
  return runOk({ ...SESSION_REQUEST, admissionFile, ...extra }, { ...env.deps, ...deps });
}

// One foreground Bash call [start, end] in a session whose wall span is wider than the call.
function foregroundCall(start, end, input = { command: 'pnpm test' }) {
  return [
    prompt(0),
    request(1),
    assistant(start, [toolUse('b1', 'Bash', input)]),
    toolResult(end, 'b1'),
    request(end + 1),
    assistant(end + 2, [], 'end_turn'),
  ];
}

// A background launch at `launchAt` whose task notification arrives at `notifyAt`; the wait from
// the turn end (launchAt + 4) to the notification is awaitingAsync. `after` entries follow it.
function backgroundRun(launchAt, notifyAt, after = []) {
  return [
    prompt(0),
    request(1),
    assistant(launchAt, [
      toolUse('bg1', 'Bash', { command: 'pnpm test', run_in_background: true }),
    ]),
    toolResult(launchAt + 2, 'bg1'),
    request(launchAt + 3),
    assistant(launchAt + 4, [], 'end_turn'),
    prompt(notifyAt, { origin: { kind: 'task-notification' } }),
    request(notifyAt + 1),
    assistant(notifyAt + 3, [], 'end_turn'),
    ...after,
  ];
}

const group = (row, commandClass) =>
  row.toolCalls.find((entry) => entry.commandClass === commandClass);

// Invariant: a matched foreground wait is carved out of the call's shell interval, so the segments
// still sum to the wall span (checked on every row by `run`), active time and the tool share do not
// change, and the call's own duration still measures the whole call.
test('a foreground call splits its admission wait out of shell and the segments still sum to the wall span', async (t) => {
  const entries = foregroundCall(10, 70);
  const env = sessionEnv(t, entries);
  const baseline = (await runOk(SESSION_REQUEST, env.deps)).rows[0];
  assert.equal(baseline.segments.shell, 60);
  assert.equal(baseline.segments.awaitingAdmission, 0);

  const admissionFile = recordsFile(t, [record(10, 40, 70)]);
  const data = await runOk({ ...SESSION_REQUEST, admissionFile }, env.deps);
  assert.deepEqual(data.coverage, []);
  const [row] = data.rows;
  assert.equal(row.segments.awaitingAdmission, 30);
  assert.equal(row.segments.shell, 30);
  assert.equal(row.segments.model, baseline.segments.model);
  assert.equal(row.segments.gap, baseline.segments.gap);
  assert.equal(row.wallSeconds, baseline.wallSeconds);
  assert.equal(row.activeSeconds, baseline.activeSeconds, 'admission wait is active time');
  assert.equal(row.toolShare, baseline.toolShare, 'the tool share counts admission wait');
  // The host timeout counts from the call start, so the call keeps measuring its whole duration.
  assert.deepEqual(row.topCalls, [
    { tool: 'Bash', commandClass: 'pnpm test', seconds: 60, atLimit: false },
  ]);
});

// Invariant: `busy.shell` counts run time only, so a second spent waiting for admission is never
// counted twice, and `busy.awaitingAdmission` carries it instead.
test('busy.shell excludes admission time and busy.awaitingAdmission carries it', async (t) => {
  const data = await measureWithRecords(t, foregroundCall(10, 70), [record(10, 40, 70)]);
  const [row] = data.rows;
  assert.equal(row.busy.shell, 30);
  assert.equal(row.busy.awaitingAdmission, 30);
  assert.equal(row.busy.shell + row.busy.awaitingAdmission, 60, 'together they are the call');
});

// Invariant: every tool-call group reports the admission wait of its matched calls, 0 without any.
test('toolCalls[].admissionSeconds sums the matched admission wait of a group and is 0 elsewhere', async (t) => {
  const entries = [
    prompt(0),
    request(1),
    assistant(10, [
      toolUse('t1', 'Bash', { command: 'pnpm test' }),
      toolUse('b1', 'Bash', { command: 'pnpm build' }),
    ]),
    toolResult(70, 't1'),
    toolResult(130, 'b1'),
    request(131),
    assistant(133, [], 'end_turn'),
  ];
  const data = await measureWithRecords(t, entries, [record(10, 40, 70)]);
  const [row] = data.rows;
  assert.equal(group(row, 'pnpm test').admissionSeconds, 30);
  assert.equal(group(row, 'build').admissionSeconds, 0);
  for (const entry of row.toolCalls) assert.equal(typeof entry.admissionSeconds, 'number');
});

// Invariant: several runs of one chained command each wait; the call books the union of their
// wait intervals, never their sum with the runs between them.
test("a chained command contributes the union of its matched runs' waits", async (t) => {
  const data = await measureWithRecords(t, foregroundCall(10, 130), [
    record(10, 30, 50),
    record(50, 80, 130),
  ]);
  const [row] = data.rows;
  assert.deepEqual(data.coverage, []);
  assert.equal(row.segments.awaitingAdmission, 50, '[10,30] and [50,80]');
  assert.equal(row.segments.shell, 70);
  assert.equal(group(row, 'pnpm test').admissionSeconds, 50);
});

// Invariant: a call's latest-ending record must end within 2 s of the call's result; otherwise the
// run is not the call's own and none of its candidate records is used.
test('a call whose latest record ends before its result rejects all its records', async (t) => {
  const early = await measureWithRecords(t, foregroundCall(10, 130), [record(20, 30, 40)]);
  assert.deepEqual(early.coverage, [{ code: 'admission-unmatched', count: 1 }]);
  assert.equal(early.rows[0].segments.awaitingAdmission, 0);
  assert.equal(early.rows[0].segments.shell, 120);

  const several = await measureWithRecords(t, foregroundCall(10, 130), [
    record(20, 30, 40),
    record(40, 50, 60),
  ]);
  assert.deepEqual(several.coverage, [{ code: 'admission-unmatched', count: 2 }]);
  assert.equal(several.rows[0].segments.awaitingAdmission, 0);

  // The 2 s slack is inclusive at its edge and absent beyond it.
  const edge = await measureWithRecords(t, foregroundCall(10, 70), [record(10, 40, 68)]);
  assert.equal(edge.rows[0].segments.awaitingAdmission, 30);
  const beyond = await measureWithRecords(t, foregroundCall(10, 70), [record(10, 40, 67.9)]);
  assert.deepEqual(beyond.coverage, [{ code: 'admission-unmatched', count: 1 }]);
  assert.equal(beyond.rows[0].segments.awaitingAdmission, 0);
});

// Invariant: the matched records form one sequential chain; a record that overlaps another matched
// record's run phase is a foreign run (another thread's) and never joins the union.
test("a foreign record overlapping the chain's run phase is unmatched", async (t) => {
  const data = await measureWithRecords(t, foregroundCall(10, 130), [
    record(10, 20, 130),
    record(50, 60, 100),
  ]);
  const [row] = data.rows;
  assert.deepEqual(data.coverage, [{ code: 'admission-unmatched', count: 1 }]);
  assert.equal(row.segments.awaitingAdmission, 10, "only the chain's own [10,20]");
  assert.equal(row.segments.shell, 110);
});

// Invariant: a record contained in the spans of several calls goes to the single call whose result
// is within 2 s of its end, and stays unmatched when none or more than one fits, in one row or
// across rows.
test('a record in two overlapping calls of one row goes to the call ending within 2 s, and is unmatched when both fit', async (t) => {
  const calls = (secondResult) => [
    prompt(0),
    request(1),
    assistant(10, [
      toolUse('p1', 'Bash', { command: 'pnpm test' }),
      toolUse('p2', 'Bash', { command: 'pnpm build' }),
    ]),
    toolResult(60, 'p1'),
    toolResult(secondResult, 'p2'),
    request(secondResult + 1),
    assistant(secondResult + 3, [], 'end_turn'),
  ];
  const single = await measureWithRecords(t, calls(90), [record(12, 20, 60)]);
  assert.deepEqual(single.coverage, []);
  assert.equal(group(single.rows[0], 'pnpm test').admissionSeconds, 8);
  assert.equal(group(single.rows[0], 'build').admissionSeconds, 0);

  const both = await measureWithRecords(t, calls(61), [record(12, 20, 60.5)]);
  assert.deepEqual(both.coverage, [{ code: 'admission-unmatched', count: 1 }]);
  assert.equal(both.rows[0].segments.awaitingAdmission, 0);
  assert.equal(group(both.rows[0], 'pnpm test').admissionSeconds, 0);
  assert.equal(group(both.rows[0], 'build').admissionSeconds, 0);
});

test('a record inside calls of two rows goes to the call whose result ends within 2 s, and stays unmatched when both fit', async (t) => {
  const subagents = (resultAt) => ({
    abc123: foregroundCall(10, resultAt, { command: 'pnpm build' }),
  });
  const single = await measureWithRecords(t, foregroundCall(10, 90), [record(12, 20, 60)], {
    subagents: subagents(60),
  });
  assert.deepEqual(single.coverage, []);
  assert.equal(single.rows[0].segments.awaitingAdmission, 0);
  assert.equal(single.rows[1].segments.awaitingAdmission, 8);
  assert.equal(single.rows[1].toolCalls[0].admissionSeconds, 8);

  const both = await measureWithRecords(t, foregroundCall(10, 61), [record(12, 20, 60.5)], {
    subagents: subagents(60),
  });
  assert.deepEqual(both.coverage, [{ code: 'admission-unmatched', count: 1 }]);
  assert.equal(both.rows[0].segments.awaitingAdmission, 0);
  assert.equal(both.rows[1].segments.awaitingAdmission, 0);
});

// Invariant: a refused run (`admittedAt: null`) waited until its end; it is matched like any run,
// the whole interval is admission wait, and the row counts the refusal.
test('a refusal record books its wait up to its end and counts admission-refused', async (t) => {
  const data = await measureWithRecords(t, foregroundCall(10, 40), [record(10, null, 40)]);
  const [row] = data.rows;
  assert.equal(row.segments.awaitingAdmission, 30);
  assert.equal(row.segments.shell, 0);
  assert.ok(row.coverage.some((note) => note.code === 'admission-refused' && note.count === 1));
  assert.deepEqual(data.coverage, []);
});

// Invariant: admission wait ranks below a running shell call and another tool call, so an instant
// where anything else is happening keeps that category and nothing is counted twice.
test('admission wait yields to a concurrent shell call and to another tool call', async (t) => {
  const withOverlap = (second) => [
    prompt(0),
    request(1),
    assistant(10, [toolUse('b1', 'Bash', { command: 'pnpm test' }), second]),
    toolResult(40, 'o1'),
    toolResult(70, 'b1'),
    request(71),
    assistant(73, [], 'end_turn'),
  ];
  const record40 = [record(10, 40, 70)];
  const tool = await measureWithRecords(
    t,
    withOverlap(toolUse('o1', 'Task', { prompt: 'CANARY_SUBAGENT_PROMPT' })),
    record40,
  );
  assert.equal(tool.rows[0].segments.otherTool, 30, 'the Task call owns [10,40]');
  assert.equal(tool.rows[0].segments.awaitingAdmission, 0);
  assert.equal(tool.rows[0].segments.shell, 30);

  const shell = await measureWithRecords(
    t,
    withOverlap(toolUse('o1', 'Bash', { command: 'sleep 30' })),
    record40,
  );
  assert.equal(shell.rows[0].segments.shell, 60, 'the second shell call runs [10,40]');
  assert.equal(shell.rows[0].segments.awaitingAdmission, 0);
  // The wait is still the matched call's own, whatever the precedence shows.
  assert.equal(group(shell.rows[0], 'pnpm test').admissionSeconds, 30);
  assert.equal(shell.rows[0].busy.awaitingAdmission, 30);
});

// Invariant: a background run's wait is cut out of `awaitingAsync` time only. A user wait, an
// agent wait, a gap and model time keep their category, so active time never grows.
test('a background launch-window match reclassifies only awaitingAsync and leaves an overlapping user wait unchanged', async (t) => {
  // awaitingAsync is [14,100]; the human answers at 600, so awaitingUser is [103,600].
  const entries = backgroundRun(10, 100, [
    prompt(600),
    request(601),
    assistant(603, [], 'end_turn'),
  ]);
  const env = sessionEnv(t, entries);
  const baseline = (await runOk(SESSION_REQUEST, env.deps)).rows[0];
  assert.equal(baseline.segments.awaitingAsync, 86);
  assert.equal(baseline.segments.awaitingUser, 497);

  // The wait [10,300] reaches into the user's wait [103,300] and the launch call [10,12].
  const admissionFile = recordsFile(t, [record(10, 300, 330)]);
  const data = await runOk({ ...SESSION_REQUEST, admissionFile }, env.deps);
  assert.deepEqual(data.coverage, []);
  const [row] = data.rows;
  assert.equal(row.segments.awaitingAdmission, 86, 'exactly the awaitingAsync time');
  assert.equal(row.segments.awaitingAsync, 0);
  assert.equal(row.segments.awaitingUser, baseline.segments.awaitingUser);
  assert.equal(row.segments.shell, baseline.segments.shell);
  assert.equal(row.segments.model, baseline.segments.model);
  assert.equal(row.segments.gap, baseline.segments.gap);
  assert.equal(row.activeSeconds, baseline.activeSeconds, 'active time never grows');
  assert.equal(row.busy.awaitingUser, baseline.busy.awaitingUser);
  assert.equal(row.busy.awaitingAdmission, 86);

  // A wait that ends inside the async wait splits it.
  const part = await measureWithRecords(t, entries, [record(10, 50, 100)]);
  assert.equal(part.rows[0].segments.awaitingAdmission, 36, '[14,50]');
  assert.equal(part.rows[0].segments.awaitingAsync, 50);
});

// Invariant: overlapping waits of two background calls are each measured against the original
// awaitingAsync span, so a later call keeps the wait an earlier call also covers, while the row
// total counts the union of the waits once.
test('two background calls with overlapping waits each report their full wait and the row counts the union', async (t) => {
  const entries = [
    prompt(0),
    request(1),
    assistant(10, [toolUse('bg1', 'Bash', { command: 'pnpm test', run_in_background: true })]),
    toolResult(12, 'bg1'),
    request(13),
    assistant(20, [toolUse('bg2', 'Bash', { command: 'pnpm build', run_in_background: true })]),
    toolResult(22, 'bg2'),
    request(23),
    assistant(24, [], 'end_turn'),
    prompt(100, { origin: { kind: 'task-notification' } }),
    request(101),
    assistant(103, [], 'end_turn'),
  ];
  const baseline = (await measureWithRecords(t, entries, [])).rows[0];
  const data = await measureWithRecords(t, entries, [record(10, 70, 100), record(20, 80, 100)]);
  assert.deepEqual(data.coverage, []);
  const [row] = data.rows;
  assert.equal(group(row, 'pnpm test').admissionSeconds, 46, '[24,70]');
  assert.equal(group(row, 'build').admissionSeconds, 56, '[24,80]');
  assert.equal(row.segments.awaitingAdmission, 56, 'the union [24,80]');
  assert.equal(row.segments.awaitingAsync, baseline.segments.awaitingAsync - 56);
});

// Invariant: the launch window is symmetric: a record up to 2 s before the call's start still
// belongs to it, one beyond that does not.
test('a background record up to 2 s before the launch still matches', async (t) => {
  const entries = backgroundRun(10, 100);
  const early = await measureWithRecords(t, entries, [record(8, 50, 100)]);
  assert.deepEqual(early.coverage, []);
  assert.equal(early.rows[0].segments.awaitingAdmission, 36);
  const late = await measureWithRecords(t, entries, [record(12, 50, 100)]);
  assert.equal(late.rows[0].segments.awaitingAdmission, 36, '2 s after the start still matches');
  const outside = await measureWithRecords(t, entries, [record(7.9, 50, 100)]);
  assert.deepEqual(outside.coverage, [{ code: 'admission-unmatched', count: 1 }]);
  assert.equal(outside.rows[0].segments.awaitingAdmission, 0);
});

// Invariant: a record that lies in the launch window of two background calls cannot be attributed
// and stays unmatched; the same record with a single launch matches.
test('two background launches in one window leave a record in that window unmatched', async (t) => {
  const twoLaunches = [
    prompt(0),
    request(1),
    assistant(10, [
      toolUse('bg1', 'Bash', { command: 'pnpm test', run_in_background: true }),
      toolUse('bg2', 'Bash', { command: 'pnpm build', run_in_background: true }),
    ]),
    toolResult(12, 'bg1'),
    toolResult(12, 'bg2'),
    request(13),
    assistant(14, [], 'end_turn'),
    prompt(100, { origin: { kind: 'task-notification' } }),
    request(101),
    assistant(103, [], 'end_turn'),
  ];
  const data = await measureWithRecords(t, twoLaunches, [record(10.5, 50, 100)]);
  assert.deepEqual(data.coverage, [{ code: 'admission-unmatched', count: 1 }]);
  assert.equal(data.rows[0].segments.awaitingAdmission, 0);
  assert.equal(data.rows[0].segments.awaitingAsync, 86);
});

// Invariant: a record fitting both a foreground call and a background launch of the same message
// goes to the foreground call when its tool result lies within 2 s of the run's end, which a
// background launch cannot satisfy; without that tie-break it stays unmatched.
test('a foreground record wins over a background launch of the same message by the tool_result tie-break', async (t) => {
  const mixed = [
    prompt(0),
    request(1),
    assistant(10, [
      toolUse('fg1', 'Bash', { command: 'pnpm build' }),
      toolUse('bg1', 'Bash', { command: 'pnpm test', run_in_background: true }),
    ]),
    toolResult(12, 'bg1'),
    toolResult(60, 'fg1'),
    request(61),
    assistant(63, [], 'end_turn'),
    prompt(200, { origin: { kind: 'task-notification' } }),
    request(201),
    assistant(203, [], 'end_turn'),
  ];
  const won = await measureWithRecords(t, mixed, [record(10, 40, 60)]);
  assert.deepEqual(won.coverage, []);
  assert.equal(group(won.rows[0], 'build').admissionSeconds, 30);
  assert.equal(group(won.rows[0], 'pnpm test').admissionSeconds, 0);

  const tied = await measureWithRecords(t, mixed, [record(10, 20, 40)]);
  assert.deepEqual(tied.coverage, [{ code: 'admission-unmatched', count: 1 }]);
  assert.equal(tied.rows[0].segments.awaitingAdmission, 0);
});

// Invariant: an absent key leaves every result as before and adds no admission code, so hosts
// without an execution environment see no noise; `null` marks only that the record command failed.
test('an omitted admissionFile adds no admission code and leaves the results unchanged, and null reports admission-not-recorded', async (t) => {
  const env = sessionEnv(t, foregroundCall(10, 70));
  const omitted = await runOk(SESSION_REQUEST, env.deps);
  assert.deepEqual(omitted.coverage, []);
  assert.doesNotMatch(JSON.stringify(omitted), /admission-/);
  assert.equal(omitted.rows[0].segments.awaitingAdmission, 0);
  assert.equal(omitted.rows[0].busy.awaitingAdmission, 0);
  assert.equal(omitted.rows[0].toolCalls[0].admissionSeconds, 0);
  assert.equal(omitted.rows[0].segments.shell, 60);

  const none = await runOk({ ...SESSION_REQUEST, admissionFile: null }, env.deps);
  assert.deepEqual(none.coverage, [{ code: 'admission-not-recorded' }]);
  assert.deepEqual(none.rows, omitted.rows, 'null changes nothing but the coverage code');
});

// Invariant: a row that starts before the header's `coveredFrom` may have lost records, so missing
// records there never read as "no wait".
test('a row starting before coveredFrom reports admission-not-covered', async (t) => {
  const entries = foregroundCall(10, 70);
  const late = await measureWithRecords(t, entries, [record(10, 40, 70)], {
    header: { coveredFrom: iso(5) },
  });
  assert.ok(late.rows[0].coverage.some((note) => note.code === 'admission-not-covered'));
  assert.equal(late.rows[0].segments.awaitingAdmission, 30, 'covered records still apply');
  const covered = await measureWithRecords(t, entries, [record(10, 40, 70)], {
    header: { coveredFrom: iso(0) },
  });
  assert.ok(!covered.rows[0].coverage.some((note) => note.code === 'admission-not-covered'));
});

// Invariant: a record outside every row's span belongs to another time or session; it is ignored
// and not even counted as unmatched.
test('a record outside every row span is ignored without a coverage count', async (t) => {
  const data = await measureWithRecords(t, foregroundCall(10, 70), [
    record(-7200, -7190, -7000),
    record(7200, 7210, 7300),
  ]);
  assert.deepEqual(data.coverage, []);
  assert.equal(data.rows[0].segments.awaitingAdmission, 0);
});

// Invariant: the records file is used whole or not at all: any unreadable, unsafe, over-cap or
// malformed content yields `admission-invalid`, never a partial use of the valid lines before it.
test('an unusable records file reports admission-invalid and is never used in part', async (t) => {
  const entries = foregroundCall(10, 70);
  const env = sessionEnv(t, entries);
  const baseline = (await runOk(SESSION_REQUEST, env.deps)).rows[0];
  const good = record(10, 40, 70);
  const cases = {
    'a file without the header line': { records: [good], header: null },
    'a header with an extra key': { records: [good], header: { coveredFrom: iso(-1), x: 1 } },
    'a header with a malformed time': { records: [good], header: { coveredFrom: 'yesterday' } },
    'an invalid JSON line after a valid record': { records: [good, '{not json'] },
    'a record with an extra key': { records: [good, { ...good, command: 'CANARY_X' }] },
    'a record with a missing key': { records: [good, { requestedAt: iso(1), endedAt: iso(2) }] },
    'a record with a malformed time': { records: [good, { ...good, endedAt: 'soon' }] },
    'a record ending before its request': { records: [good, record(50, 60, 40)] },
    'a record admitted after it ended': { records: [good, record(10, 80, 70)] },
    'a record that is not an object': { records: [good, '[1,2]'] },
    'an empty file': { records: [], header: null },
  };
  for (const [name, { records, header }] of Object.entries(cases)) {
    const admissionFile = recordsFile(t, records, header === undefined ? {} : { header });
    const data = await runOk({ ...SESSION_REQUEST, admissionFile }, env.deps);
    assert.deepEqual(data.coverage, [{ code: 'admission-invalid' }], name);
    assert.deepEqual(data.rows, [baseline], `${name}: no partial use`);
  }

  // Both caps are lowered through the dependencies; a file exactly at its cap is still valid.
  const file = recordsFile(t, [good, record(80, 85, 90)]);
  const bytes = readFileSync(file).length;
  const used = { ...SESSION_REQUEST, admissionFile: file };
  for (const deps of [{ maxAdmissionBytes: bytes - 1 }, { maxAdmissionLines: 2 }]) {
    const data = await runOk(used, { ...env.deps, ...deps });
    assert.deepEqual(data.coverage, [{ code: 'admission-invalid' }], JSON.stringify(deps));
    assert.deepEqual(data.rows, [baseline], `over the cap ${JSON.stringify(deps)}`);
  }
  const atCaps = await runOk(used, { ...env.deps, maxAdmissionBytes: bytes, maxAdmissionLines: 3 });
  assert.equal(atCaps.rows[0].segments.awaitingAdmission, 30);
});

// Invariant: whitespace-only lines are skipped like the session reader's blank lines, before the
// header and between records, yet still count against the line cap.
test('whitespace-only lines in a records file are skipped but count against the line cap', async (t) => {
  const env = sessionEnv(t, foregroundCall(10, 70));
  const lines = ['', '  \t', COVERED, ' ', record(10, 40, 70), '\r'];
  const file = recordsFile(t, lines, { header: null });
  const used = { ...SESSION_REQUEST, admissionFile: file };
  const data = await runOk(used, env.deps);
  assert.deepEqual(data.coverage, []);
  assert.equal(data.rows[0].segments.awaitingAdmission, 30);

  const atCap = await runOk(used, { ...env.deps, maxAdmissionLines: lines.length });
  assert.equal(atCap.rows[0].segments.awaitingAdmission, 30);
  const overCap = await runOk(used, { ...env.deps, maxAdmissionLines: lines.length - 1 });
  assert.deepEqual(overCap.coverage, [{ code: 'admission-invalid' }]);
});

test('an admissionFile that is a symlink, a non-regular file, a missing file or not .jsonl reports admission-invalid', async (t) => {
  const env = sessionEnv(t, foregroundCall(10, 70));
  const baseline = (await runOk(SESSION_REQUEST, env.deps)).rows[0];
  const dir = tempDir(t);
  const real = recordsFile(t, [record(10, 40, 70)]);
  const link = path.join(dir, 'link.jsonl');
  symlinkSync(real, link);
  const directory = path.join(dir, 'dir.jsonl');
  mkdirSync(directory);
  const wrongExtension = path.join(dir, 'records.txt');
  copyFileSync(real, wrongExtension);
  const files = { link, directory, wrongExtension, missing: path.join(dir, 'missing.jsonl') };
  for (const [name, admissionFile] of Object.entries(files)) {
    const data = await runOk({ ...SESSION_REQUEST, admissionFile }, env.deps);
    assert.deepEqual(data.coverage, [{ code: 'admission-invalid' }], name);
    assert.deepEqual(data.rows, [baseline], name);
  }
  // The same bytes through the real path are used.
  const used = await runOk({ ...SESSION_REQUEST, admissionFile: real }, env.deps);
  assert.equal(used.rows[0].segments.awaitingAdmission, 30);
});

// Invariant: a malformed request value is a request error with a message of its own, never a
// coverage code; invalid file content is the helper's own, softer outcome (see above).
test('a malformed admissionFile value is INVALID_INPUT with its own message', async (t) => {
  const env = sessionEnv(t, foregroundCall(10, 70));
  const dir = tempDir(t);
  const file = path.join(dir, 'r.jsonl');
  const bad = [
    5,
    true,
    '',
    [],
    {},
    'relative/records.jsonl',
    `${dir}/../r.jsonl`,
    `${dir}/r\0.jsonl`,
    `/${'a'.repeat(5000)}.jsonl`,
  ];
  for (const admissionFile of bad) {
    const envelope = await runError(
      { ...SESSION_REQUEST, admissionFile },
      env.deps,
      'INVALID_INPUT',
    );
    assert.match(envelope.error.message, /admissionFile must be null or a literal absolute path/);
  }
  // An export has no trusted checkout, so a records file cannot be scoped to it.
  for (const admissionFile of [null, file]) {
    const envelope = await runError(
      { session: { kind: 'claude-file', path: env.sessionFile }, admissionFile },
      env.deps,
      'INVALID_INPUT',
    );
    assert.match(envelope.error.message, /admissionFile applies only to a Claude session kind/);
  }
  const extra = await runError(
    { ...SESSION_REQUEST, admissionFiles: file },
    env.deps,
    'INVALID_INPUT',
  );
  assert.match(extra.error.message, /session, includeSubagents and admissionFile/);
});

// Invariant: the records file widens the result by numbers only: the key sets stay documented, and
// neither its path nor any content field of an unusable file reaches the result.
test('the key sets stay documented with a records file, and no record content or path leaks', async (t) => {
  const env = layout(t);
  installFixtures(env);
  const valid = path.join(ADMISSION_FIXTURES, 'main-records.jsonl');
  const data = await runOk({ ...SESSION_REQUEST, admissionFile: valid }, env.deps);
  assert.deepEqual(Object.keys(data).sort(), ['coverage', 'limits', 'rows', 'session']);
  assert.deepEqual(Object.keys(data.rows[0]).sort(), [
    'activeSeconds',
    'agentId',
    'busy',
    'coverage',
    'firstTimestamp',
    'label',
    'lastTimestamp',
    'modelShare',
    'requests',
    'segments',
    'sessionId',
    'toolCalls',
    'toolShare',
    'topCalls',
    'wallSeconds',
  ]);
  assert.deepEqual(Object.keys(data.rows[0].segments).sort(), [...SEGMENT_CATEGORIES].sort());
  assert.deepEqual(Object.keys(data.rows[0].busy).sort(), [
    'awaitingAdmission',
    'awaitingAgent',
    'awaitingAsync',
    'awaitingUser',
    'model',
    'otherTool',
    'shell',
  ]);
  assert.deepEqual(Object.keys(data.rows[0].toolCalls[0]).sort(), [
    'admissionSeconds',
    'atLimitCount',
    'commandClass',
    'count',
    'maxSeconds',
    'tool',
    'totalSeconds',
  ]);
  assert.ok(
    data.rows[0].coverage.every((note) =>
      ['code', 'count', 'seconds'].includes(Object.keys(note)[0]),
    ),
  );
  // The fixture's 600 s `pnpm test` waited 180 s for admission; the record 4 h earlier is ignored.
  assert.deepEqual(data.coverage, []);
  assert.equal(data.rows[0].segments.awaitingAdmission, 180);
  assert.equal(data.rows[0].segments.shell, 721);
  assert.equal(data.rows[0].busy.shell, 721);
  assert.equal(data.rows[0].busy.awaitingAdmission, 180);
  assert.equal(group(data.rows[0], 'pnpm test').admissionSeconds, 180);

  const invalid = path.join(ADMISSION_FIXTURES, 'invalid-canary.jsonl');
  const rejected = await runOk({ ...SESSION_REQUEST, admissionFile: invalid }, env.deps);
  assert.deepEqual(rejected.coverage, [{ code: 'admission-invalid' }]);
  assert.equal(rejected.rows[0].segments.awaitingAdmission, 0);
  for (const result of [data, rejected]) {
    const text = JSON.stringify(result);
    assert.doesNotMatch(text, /CANARY/i);
    assert.ok(!text.includes('admission/'), 'no records path in the result');
    assert.ok(!text.includes('records.jsonl'), 'no records file name in the result');
    assert.ok(!text.includes('/CANARY_ADMISSION_DIR'));
  }
  // The fixtures' own canaries are exactly the ones the check above looks for.
  const canaries = readFileSync(invalid, 'utf8').match(/CANARY_[A-Za-z0-9_]+/g) ?? [];
  assert.ok(canaries.length >= 2, 'the records fixture carries canaries in its content fields');
  for (const canary of canaries) assert.ok(!JSON.stringify(rejected).includes(canary));
});

// ---------------------------------------------------------------------------------------------
// CLI

function runCli(args, { input, env = {}, cwd } = {}) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    input,
    encoding: 'utf8',
    cwd,
    env: { PATH: process.env.PATH, ...env },
  });
  return result;
}

test('the CLI prints one ok envelope line for a valid request and exits 0', (t) => {
  const env = layout(t);
  installFixtures(env);
  // Without a project or checkout the request has no scope; the process cwd never supplies one.
  const unscoped = runCli(['measure'], {
    input: JSON.stringify({ session: { kind: 'claude-session', sessionId: SESSION } }),
    env: { CLAUDE_CONFIG_DIR: env.config },
    cwd: env.root,
  });
  assert.equal(unscoped.status, 2, unscoped.stderr);
  assert.match(unscoped.stderr, /^INVALID_INPUT: /);
  const result = runCli(['measure'], {
    input: JSON.stringify(SESSION_REQUEST),
    env: { CLAUDE_CONFIG_DIR: env.config },
    cwd: env.root,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.ok(result.stdout.endsWith('\n'));
  assert.equal(result.stdout.trimEnd().split('\n').length, 1);
  const envelope = JSON.parse(result.stdout);
  assert.equal(envelope.ok, true);
  assert.equal(envelope.operation, 'measure');
  assert.deepEqual(
    envelope.data.rows.map((row) => row.label),
    ['main', 'subagent 1', 'subagent 2'],
  );
  assert.equal(envelope.data.rows[2].error.code, 'IDENTITY_MISMATCH');
  assertNoCanary(envelope);
});

test('the CLI takes its scope from the checkout, whatever its working directory, and matches claude-file', (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  // Run from an unrelated directory, as from a worktree: the checkout alone decides the project.
  const viaCheckout = runCli(['measure'], {
    input: JSON.stringify(SESSION_REQUEST),
    env: { CLAUDE_CONFIG_DIR: env.config },
    cwd: env.root,
  });
  assert.equal(viaCheckout.status, 0, viaCheckout.stderr);
  const viaFile = runCli(['measure'], {
    input: JSON.stringify({ session: { kind: 'claude-file', path: env.sessionFile } }),
  });
  assert.equal(viaFile.status, 0, viaFile.stderr);
  assert.deepEqual(JSON.parse(viaFile.stdout).data.rows, JSON.parse(viaCheckout.stdout).data.rows);
});

test('the CLI measures the current conversation from CLAUDE_CODE_SESSION_ID', (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  const input = JSON.stringify({ session: { kind: 'claude-current', checkout: CWD } });
  const current = runCli(['measure'], {
    input,
    env: { CLAUDE_CONFIG_DIR: env.config, CLAUDE_CODE_SESSION_ID: SESSION },
    cwd: env.root,
  });
  assert.equal(current.status, 0, current.stderr);
  const envelope = JSON.parse(current.stdout);
  assert.deepEqual(envelope.data.session, {
    kind: 'claude-current',
    sessionId: SESSION,
    scope: 'checkout',
  });
  assert.equal(envelope.data.rows[0].wallSeconds, 2905);
  const missing = runCli(['measure'], { input, env: { CLAUDE_CONFIG_DIR: env.config } });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /^NOT_FOUND: /);
});

test('the CLI exits 2 for rejected input and 1 for every other error, with the code on stderr', (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  const base = { env: { CLAUDE_CONFIG_DIR: env.config }, cwd: env.root };
  const cases = [
    [['measure'], 'not json', 2, 'INVALID_INPUT'],
    [['measure'], '', 2, 'INVALID_INPUT'],
    [['measure'], '[]', 2, 'INVALID_INPUT'],
    [['measure'], '{"session":{"kind":"codex"}}', 2, 'INVALID_INPUT'],
    [
      ['measure'],
      `{"session":{"kind":"claude-file","path":"${env.sessionFile}"}}\n{}`,
      2,
      'INVALID_INPUT',
    ],
    [['measure', 'extra'], '{}', 2, 'INVALID_INPUT'],
    [['bogus'], '{}', 2, 'INVALID_INPUT'],
    [[], '{}', 2, 'INVALID_INPUT'],
    [['measure'], '{"session":{"kind":"claude-file","path":"/x/../y.jsonl"}}', 1, 'UNSAFE_PATH'],
    [
      ['measure'],
      `{"session":{"kind":"claude-file","path":"${env.root}/none.jsonl"}}`,
      1,
      'NOT_FOUND',
    ],
    [
      ['measure'],
      `{"session":{"kind":"claude-session","sessionId":"${SESSION}","project":"other-project"}}`,
      1,
      'NOT_FOUND',
    ],
  ];
  for (const [args, input, status, code] of cases) {
    const result = runCli(args, { ...base, input });
    assert.equal(result.status, status, `${args.join(' ')} ${input}`);
    const envelope = JSON.parse(result.stdout);
    assert.equal(envelope.ok, false);
    assert.equal(envelope.error.code, code);
    assert.equal(result.stdout.trimEnd().split('\n').length, 1);
    assert.match(result.stderr, new RegExp(`^${code}: `));
  }
});

test('the CLI is a leaf: it reads stdin only and writes nothing but the envelope', (t) => {
  const env = layout(t);
  installFixtures(env, { subagents: false });
  const before = readdirSync(env.root, { recursive: true }).sort();
  const result = runCli(['measure'], {
    input: JSON.stringify({ session: { kind: 'claude-file', path: env.sessionFile } }),
    cwd: env.root,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readdirSync(env.root, { recursive: true }).sort(), before);
  assertNoCanary(result.stdout);
});

test('the CLI exits 2 for a malformed admissionFile and splits admission wait for a valid one', (t) => {
  const env = sessionEnv(t, foregroundCall(10, 70));
  const base = { env: { CLAUDE_CONFIG_DIR: env.config }, cwd: env.root };
  const malformed = [5, '', 'relative.jsonl', '/x/../r.jsonl', []];
  for (const admissionFile of malformed) {
    const result = runCli(['measure'], {
      ...base,
      input: JSON.stringify({ ...SESSION_REQUEST, admissionFile }),
    });
    assert.equal(result.status, 2, JSON.stringify(admissionFile));
    const envelope = JSON.parse(result.stdout);
    assert.equal(envelope.ok, false);
    assert.equal(envelope.error.code, 'INVALID_INPUT');
    assert.match(result.stderr, /^INVALID_INPUT: /);
  }
  const exported = runCli(['measure'], {
    ...base,
    input: JSON.stringify({
      session: { kind: 'claude-file', path: env.sessionFile },
      admissionFile: null,
    }),
  });
  assert.equal(exported.status, 2);
  assert.equal(JSON.parse(exported.stdout).error.code, 'INVALID_INPUT');

  const admissionFile = recordsFile(t, [record(10, 40, 70)]);
  const ok = runCli(['measure'], {
    ...base,
    input: JSON.stringify({ ...SESSION_REQUEST, admissionFile }),
  });
  assert.equal(ok.status, 0, ok.stderr);
  const envelope = JSON.parse(ok.stdout);
  assert.equal(envelope.ok, true);
  assert.equal(envelope.data.rows[0].segments.awaitingAdmission, 30);
  assertNoCanary(ok.stdout);
  assert.ok(!ok.stdout.includes(admissionFile), 'the records path never reaches the result');
});
