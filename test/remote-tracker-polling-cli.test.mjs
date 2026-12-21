import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { executeOperation } from '../src/scripts/remote-tracker-core.mjs';
import { forwardTermination, main } from '../src/scripts/remote-tracker.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CLI = join(ROOT, 'src/scripts/remote-tracker.mjs');
const POSIX_ONLY =
  process.platform === 'win32'
    ? 'POSIX process-group termination is unavailable on Windows'
    : false;
const HEAD = 'a'.repeat(40);
const REPOSITORY = {
  host: 'code.example.test',
  owner: 'team',
  repository: 'flow',
  provider: 'forgejo',
  login: 'https://code.example.test',
};
const PULL = {
  number: 12,
  title: 'feat: bounded polling',
  state: 'open',
  draft: false,
  head: { sha: HEAD, ref: 'topic' },
  base: { ref: 'develop' },
};

// These executable fixtures preserve the real CLI/process boundary without using a forge or Git.
// Both hanging processes ignore TERM, so merely stopping the leader cannot satisfy cleanup.
const PROVIDER = `#!${process.execPath}
const { appendFileSync } = require('node:fs');
const { basename } = require('node:path');
const { spawn } = require('node:child_process');
const args = process.argv.slice(2);
const record = (event) => appendFileSync(process.env.FIXTURE_EVENTS, JSON.stringify(event) + '\\n');
if (args[0] === 'holder') {
  process.on('SIGTERM', () => {});
  record({ event: 'holder', pid: process.pid });
  process.send('ready');
  setInterval(() => {}, 1000);
} else if (basename(process.argv[1]) === 'git') {
  if (args[0] === 'rev-parse') console.log('true');
  else if (args[0] === 'remote') console.log('https://code.example.test/team/flow.git');
  else process.exitCode = 1;
} else if ((process.env.FIXTURE_MODE === 'probe-hang' && args[0] === '--version') ||
           (process.env.FIXTURE_MODE === 'json-hang' && args.includes('--json')) ||
           (process.env.FIXTURE_MODE === 'api-hang' && args[0] === 'api' && !args.includes('--help'))) {
  process.on('SIGTERM', () => {});
  record({ event: 'leader', pid: process.pid });
  const holder = spawn(process.execPath, [__filename, 'holder'], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  holder.once('message', () => record({ event: 'active' }));
  setInterval(() => {}, 1000);
} else if (basename(process.argv[1]) === 'gh') {
  if (args[0] === '--version') console.log('gh version 2.90.0');
  else if (args[0] !== 'auth' && !args.includes('--watch')) process.exitCode = 1;
} else if (args[0] === '--version') console.log('gt version 2.1.0 (2026-11-30)\\nhttps://gitea.com/gitea/cli/releases/tag/v2.1.0');
else if (args[0] === 'auth') console.log(JSON.stringify([{ active: true, credential_available: true, host: 'https://code.example.test', user: 'me' }]));
else if (args.includes('--help')) console.log('--include --method --input --title --body --label --add-label --remove-label --head --base --draft --json --color --description --page --limit');
else if (args[0] === 'api') {
  const endpoint = args[1];
  let body;
  if (endpoint.includes('/pulls/')) body = ${JSON.stringify(PULL)};
  else if (endpoint.includes('/status?')) body = { state: 'pending', sha: '${HEAD}', statuses: [{ context: 'unit', status: 'pending' }] };
  else if (endpoint.includes('/git/commits/')) body = { sha: '${HEAD}', commit: { committer: { date: '2026-10-19T10:00:00Z' } } };
  else { console.error('unexpected endpoint: ' + endpoint); process.exit(1); }
  process.stderr.write('HTTP/1.1 200 OK\\r\\nContent-Type: application/json\\r\\n\\r\\n');
  console.log(JSON.stringify(body));
} else { console.error('unexpected fixture command: ' + args.join(' ')); process.exitCode = 1; }
`;

// Observe the actual polling timer without replacing its callback or changing its duration.
const OBSERVE_SLEEP = `
const { appendFileSync } = require('node:fs');
const original = global.setTimeout;
global.setTimeout = function(callback, duration, ...args) {
  if (duration === 20000) appendFileSync(process.env.FIXTURE_EVENTS, JSON.stringify({ event: 'sleep' }) + '\\n');
  return original(callback, duration, ...args);
};
`;

function events(directory) {
  const file = join(directory, 'events.jsonl');
  return existsSync(file)
    ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)
    : [];
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(predicate, message, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, message);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function startCli(t, mode, timeoutMs = 30000, { provider = 'forgejo', sliceMinutes } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'effective-flow-polling-cli-'));
  for (const name of ['git', 'gt', 'gh'])
    writeFileSync(join(directory, name), PROVIDER, { mode: 0o755 });
  const preload = join(directory, 'observe-sleep.cjs');
  writeFileSync(preload, OBSERVE_SLEEP);
  const child = spawn(process.execPath, ['--require', preload, CLI, 'pr-checks-wait'], {
    cwd: directory,
    env: {
      ...process.env,
      PATH: `${directory}${delimiter}${process.env.PATH}`,
      FIXTURE_EVENTS: join(directory, 'events.jsonl'),
      FIXTURE_MODE: mode,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.setEncoding('utf8').on('data', (chunk) => {
    stderr += chunk;
  });
  const completed = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
  const stop = () => {
    // The group and direct PID fallbacks also run when the behavior under test is broken.
    for (const event of events(directory)) {
      if (!event.pid) continue;
      try {
        process.kill(-event.pid, 'SIGKILL');
      } catch {}
      try {
        process.kill(event.pid, 'SIGKILL');
      } catch {}
    }
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  };
  const watchdog = setTimeout(stop, 8000);
  t.after(async () => {
    clearTimeout(watchdog);
    stop();
    await completed;
    rmSync(directory, { recursive: true, force: true });
  });
  child.stdin.end(
    JSON.stringify({
      cwd: directory,
      provider,
      number: 12,
      timeoutMs,
      intervalSeconds: 20,
      sliceMinutes,
    }),
  );
  return { child, directory, completed };
}

function envelopeOf(result) {
  assert.equal(result.stderr, '');
  const lines = result.stdout.trim().split('\n');
  assert.equal(lines.length, 1, 'the CLI emits exactly one envelope');
  return JSON.parse(lines[0]);
}

async function assertNoProvider(directory, requireDescendant = true) {
  const pids = events(directory).filter((event) => event.pid);
  if (requireDescendant)
    assert.deepEqual(pids.map((event) => event.event).sort(), ['holder', 'leader']);
  for (const { event, pid } of pids)
    await until(() => !alive(pid), `${event} ${pid} survived CLI completion`);
}

test(
  'Forgejo CLI deadline kills a hanging probe and its TERM-resistant descendant',
  { skip: POSIX_ONLY },
  async (t) => {
    const started = Date.now();
    const fixture = startCli(t, 'probe-hang', 1500);
    const result = await fixture.completed;
    assert.ok(Date.now() - started < 7000, 'deadline plus bounded cleanup must stop the CLI');
    assert.equal(result.code, 0);
    assert.equal(result.signal, null);
    const envelope = envelopeOf(result);
    assert.equal(envelope.ok, true);
    assert.equal(envelope.data.result.timedOut, true);
    assert.equal(envelope.data.result.complete, false);
    assert.equal(envelope.data.result.forcedKill, true);
    assert.deepEqual(envelope.data.result.checks, []);
    await assertNoProvider(fixture.directory);
  },
);

test(
  'GitHub CLI slice budget kills a hanging JSON read and its TERM-resistant descendant',
  { skip: POSIX_ONLY },
  async (t) => {
    const fixture = startCli(t, 'json-hang', 1500, { provider: 'github', sliceMinutes: 1 });
    const result = await fixture.completed;
    assert.equal(result.code, 0);
    assert.equal(result.signal, null);
    const envelope = envelopeOf(result);
    assert.equal(envelope.ok, true);
    assert.equal(envelope.data.result.timedOut, true);
    assert.equal(envelope.data.result.complete, false);
    assert.equal(envelope.data.result.forcedKill, true);
    assert.equal(envelope.data.result.checksReported, false);
    await assertNoProvider(fixture.directory);
  },
);

for (const signal of ['SIGINT', 'SIGTERM']) {
  for (const phase of ['active', 'sleep']) {
    test(
      `Forgejo CLI ${signal} during ${phase} stops without success or a live provider`,
      { skip: POSIX_ONLY },
      async (t) => {
        const fixture = startCli(t, phase === 'active' ? 'api-hang' : 'pending');
        await until(
          () => events(fixture.directory).some((event) => event.event === phase),
          `CLI never reached ${phase}`,
        );
        const started = Date.now();
        assert.equal(fixture.child.kill(signal), true);
        const result = await fixture.completed;
        assert.ok(
          Date.now() - started < 3000,
          `${signal} left the provider or polling timer running`,
        );
        assert.equal(result.code, signal === 'SIGINT' ? 130 : 143);
        assert.equal(result.signal, null);
        const envelope = envelopeOf(result);
        assert.equal(envelope.ok, false);
        assert.equal(envelope.error.code, 'INTERRUPTED');
        assert.equal(envelope.data, null);
        await assertNoProvider(fixture.directory, phase === 'active');
      },
    );
  }
}

test('termination handler disposal preserves caller listeners and uses its supplied run context', () => {
  const target = new EventEmitter();
  const signals = [];
  const exits = [];
  const writes = [];
  const existing = () => {};
  target.exit = (code) => exits.push(code);
  for (const event of ['exit', 'SIGINT', 'SIGTERM']) target.on(event, existing);
  const remove = forwardTermination(target, (signal) => signals.push(signal), {
    stdout: {
      write: (value, callback) => {
        writes.push(JSON.parse(value));
        callback();
      },
    },
    run: { operation: 'pr-checks-wait', envelopeWritten: false },
  });
  target.emit('SIGTERM');
  assert.deepEqual(signals, ['SIGKILL']);
  assert.deepEqual(exits, [143]);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].operation, 'pr-checks-wait');
  assert.equal(writes[0].error.code, 'INTERRUPTED');
  remove();
  remove();
  for (const event of ['exit', 'SIGINT', 'SIGTERM'])
    assert.deepEqual(target.listeners(event), [existing]);
});

test('repeated main calls restore signal handlers after completion, provider errors and sleep errors', async () => {
  const signals = ['exit', 'SIGINT', 'SIGTERM'];
  const before = signals.map((signal) => process.listeners(signal));
  for (const mode of ['complete', 'provider-error', 'sleep-error']) {
    const output = [];
    const exitCodes = [];
    const envelope = await main(['pr-checks-wait'], {
      input: { repository: REPOSITORY, number: 12, timeoutMs: 1000 },
      skipProbe: true,
      stdout: { write: (value) => output.push(JSON.parse(value)) },
      setExitCode: (code) => exitCodes.push(code),
      runner: async (call) => {
        for (const [index, signal] of signals.entries())
          assert.equal(process.listenerCount(signal), before[index].length + 1);
        if (mode === 'provider-error') throw new Error('fixture provider failure');
        const endpoint = call.args[1];
        const body = endpoint.includes('/pulls/')
          ? PULL
          : endpoint.includes('/status?')
            ? {
                statuses: [
                  { context: 'unit', status: mode === 'complete' ? 'success' : 'pending' },
                ],
              }
            : { sha: HEAD, commit: { committer: { date: '2026-10-19T10:00:00Z' } } };
        return {
          status: 0,
          stdout: JSON.stringify(body),
          stderr: 'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n',
        };
      },
      sleeper: async () => {
        for (const [index, signal] of signals.entries())
          assert.equal(process.listenerCount(signal), before[index].length + 1);
        throw new Error('fixture sleep failure');
      },
    });
    assert.equal(envelope.ok, mode === 'complete');
    assert.deepEqual(exitCodes, mode === 'complete' ? [] : [1]);
    assert.deepEqual(output, [envelope]);
    for (const [index, signal] of signals.entries())
      assert.deepEqual(process.listeners(signal), before[index]);
  }
});

const MINUTE = 60_000;
const WALL_START = 1_800_000_000_000;
const CHECKS_WAIT_REPOSITORIES = [
  { ...REPOSITORY, provider: 'github', host: 'github.com' },
  REPOSITORY,
];

function checksWaitFixture(repository, { wall = WALL_START, complete = false } = {}) {
  let monotonic = 0;
  const calls = [];
  const runner = async (call) => {
    calls.push(call);
    if (repository.provider === 'github') {
      if (call.args.includes('--watch')) {
        if (complete) return { status: 0, stdout: '' };
        monotonic += call.timeoutMs;
        return { status: null, signal: 'SIGTERM', timedOut: true, stdout: '' };
      }
      assert.ok(call.args.includes('--json'));
      if (!complete && call.processGroup) monotonic += call.timeoutMs;
      return {
        status: complete ? 0 : 8,
        stdout: JSON.stringify([{ name: 'unit', bucket: complete ? 'pass' : 'pending' }]),
      };
    }

    const endpoint = call.args[1];
    let body;
    if (endpoint.includes('/pulls/')) body = PULL;
    else if (endpoint.includes('/status?')) {
      body = { statuses: [{ context: 'unit', status: complete ? 'success' : 'pending' }] };
    } else {
      assert.ok(endpoint.includes('/git/commits/'));
      body = { sha: HEAD, commit: { committer: { date: '2026-10-19T10:00:00Z' } } };
    }
    return {
      status: 0,
      stdout: JSON.stringify(body),
      stderr: 'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n',
    };
  };
  return {
    calls,
    runner,
    elapsed: () => monotonic,
    run: (payload, override = {}, options = {}) =>
      executeOperation(
        'pr-checks-wait',
        { repository, number: 12, payload: { intervalSeconds: 30, ...payload }, ...override },
        {
          skipProbe: true,
          runner,
          clock: () => monotonic,
          wallClock: () => wall,
          sleeper: async (delay) => {
            monotonic += delay;
          },
          ...options,
        },
      ),
  };
}

for (const repository of CHECKS_WAIT_REPOSITORIES) {
  const { provider } = repository;
  test(`${provider} check waits slice and resume against one overall deadline`, async () => {
    const first = checksWaitFixture(repository);
    const start = await first.run({ timeoutMs: 2 * MINUTE + 1000, sliceMinutes: 1 });
    assert.equal(start.ok, true);
    const { result } = start.data;
    assert.equal(first.elapsed(), MINUTE);
    assert.equal(first.calls[0].timeoutMs, provider === 'github' ? MINUTE - 5000 : MINUTE);
    assert.equal(result.complete, false);
    assert.equal(result.resume, true);
    assert.equal(result.timedOut, false);
    assert.deepEqual(result.checks, [{ name: 'unit', status: 'PENDING' }]);
    assert.equal(result.cursor.deadlineMs, WALL_START + 2 * MINUTE + 1000);

    // The delay between calls counts against the deadline. The cursor overrides a new timeout.
    const second = checksWaitFixture(repository, { wall: WALL_START + MINUTE + 2000 });
    const finish = await second.run({ sliceMinutes: 1, cursor: result.cursor, timeoutMinutes: 20 });
    assert.equal(finish.ok, true);
    assert.equal(second.elapsed(), MINUTE - 1000);
    assert.equal(second.calls[0].timeoutMs, provider === 'github' ? MINUTE - 6000 : MINUTE - 1000);
    assert.equal(finish.data.result.timedOut, true);
    assert.equal(finish.data.result.complete, false);
    assert.equal(Object.hasOwn(finish.data.result, 'resume'), false);
    assert.equal(Object.hasOwn(finish.data.result, 'cursor'), false);

    const expired = checksWaitFixture(repository, { wall: result.cursor.deadlineMs });
    const late = await expired.run({ sliceMinutes: 1, cursor: result.cursor });
    assert.equal(late.ok, true);
    assert.equal(late.data.result.timedOut, true);
    assert.deepEqual(expired.calls, []);

    const completed = checksWaitFixture(repository, {
      wall: WALL_START + MINUTE,
      complete: true,
    });
    const early = await completed.run({ sliceMinutes: 1, cursor: result.cursor });
    assert.equal(early.ok, true);
    assert.equal(early.data.result.complete, true);
    assert.equal(early.data.result.timedOut, false);
    assert.equal(Object.hasOwn(early.data.result, 'cursor'), false);
  });

  test(`${provider} short foreground slices preserve the original deadline`, async () => {
    const first = checksWaitFixture(repository);
    const started = await first.run({ sliceSeconds: 20, timeoutMs: 40_000 });
    assert.equal(started.ok, true);
    assert.equal(first.elapsed(), 20_000);
    assert.equal(started.data.result.resume, true);
    const { cursor } = started.data.result;
    assert.equal(cursor.deadlineMs, WALL_START + 40_000);

    const second = checksWaitFixture(repository, { wall: WALL_START + 21_000 });
    const finished = await second.run({ sliceSeconds: 20, cursor });
    assert.equal(finished.ok, true);
    assert.equal(second.elapsed(), 19_000);
    assert.equal(finished.data.result.timedOut, true);
    assert.equal(Object.hasOwn(finished.data.result, 'cursor'), false);

    const invalid = await second.run({ sliceSeconds: 20, sliceMinutes: 1 });
    assert.equal(invalid.ok, false);
    assert.equal(invalid.error.code, 'INVALID_PAYLOAD');
  });

  test(`${provider} unsliced waits retain the original bound and result shape`, async () => {
    const original = checksWaitFixture(repository);
    const envelope = await original.run({ timeoutMs: MINUTE + 1000 });
    assert.equal(envelope.ok, true);
    assert.equal(original.elapsed(), MINUTE + 1000);
    assert.equal(original.calls[0].timeoutMs, MINUTE + 1000);
    assert.deepEqual(envelope.data.result, {
      number: 12,
      repository: 'team/flow',
      complete: false,
      timedOut: true,
      checksReported: true,
      checkCount: 1,
      checks: [{ name: 'unit', status: 'PENDING' }],
    });
  });

  test(`${provider} caps a future cursor and samples the wall clock once per slice`, async () => {
    const first = checksWaitFixture(repository);
    const sliced = await first.run({ sliceMinutes: 1 });
    assert.equal(sliced.ok, true);
    const resumed = checksWaitFixture(repository);
    let wallReads = 0;
    const envelope = await resumed.run(
      {
        sliceMinutes: 1,
        cursor: { ...sliced.data.result.cursor, deadlineMs: Number.MAX_SAFE_INTEGER },
      },
      {},
      {
        wallClock: () => (wallReads++ === 0 ? WALL_START : WALL_START + 86_400_000),
      },
    );
    assert.equal(envelope.ok, true);
    assert.equal(envelope.data.result.resume, true);
    assert.equal(envelope.data.result.cursor.deadlineMs, WALL_START + 2_147_483_647);
    assert.equal(resumed.elapsed(), MINUTE);
    assert.equal(wallReads, 1);
  });

  test(`${provider} sliced waits preserve provider failures`, async () => {
    const fixture = checksWaitFixture(repository);
    const envelope = await fixture.run(
      { sliceMinutes: 1 },
      {},
      {
        runner: async (call) =>
          call.args.includes('--watch')
            ? { status: null, timedOut: true, stdout: '' }
            : { status: 1, stdout: '', stderr: 'fixture provider failure' },
      },
    );
    assert.equal(envelope.ok, false);
    assert.equal(envelope.error.code, 'COMMAND_FAILED');
  });

  test(`${provider} rejects malformed and mismatched cursors before a provider call`, async () => {
    const first = checksWaitFixture(repository);
    const sliced = await first.run({ sliceMinutes: 1 });
    assert.equal(sliced.ok, true);
    const { cursor } = sliced.data.result;
    const reject = checksWaitFixture(repository);
    for (const [payload, input] of [
      [{ sliceMinutes: 1, cursor }, { number: 13 }],
      [{ sliceMinutes: 1, cursor }, { repository: { ...repository, host: 'other.example.test' } }],
      [{ sliceMinutes: 1, cursor, requiredOnly: true }],
      [{ sliceMinutes: 1, cursor: { ...cursor, deadlineMs: 'invalid' } }],
      [{ sliceMinutes: 0 }],
      [{ cursor }],
    ]) {
      const envelope = await reject.run(payload, input, { skipProbe: false });
      assert.equal(envelope.ok, false);
      assert.equal(envelope.error.code, 'INVALID_PAYLOAD');
    }
    assert.deepEqual(reject.calls, []);
  });
}

test('a provider command hitting a Forgejo slice bound returns a cursor', async () => {
  const fixture = checksWaitFixture(REPOSITORY);
  const envelope = await fixture.run(
    { sliceMinutes: 1 },
    {},
    {
      skipProbe: false,
      runner: async (call) => {
        assert.deepEqual(call.args, ['--version']);
        assert.equal(call.timeoutMs, MINUTE);
        assert.equal(call.processGroup, true);
        return { status: null, timedOut: true, forcedKill: true };
      },
    },
  );
  assert.equal(envelope.ok, true);
  assert.equal(envelope.data.result.resume, true);
  assert.equal(envelope.data.result.timedOut, false);
  assert.equal(envelope.data.result.forcedKill, true);
  assert.equal(envelope.data.result.cursor.deadlineMs, WALL_START + 20 * MINUTE);
});

test('early GitHub pending exits retry within one slice and keep the original deadline', async () => {
  const fixture = checksWaitFixture(CHECKS_WAIT_REPOSITORIES[0]);
  const watchStarts = [];
  const runner = async (call) => {
    if (call.args.includes('--watch')) watchStarts.push(fixture.elapsed());
    return { status: 8, stdout: '[{"name":"unit","bucket":"pending"}]' };
  };
  const options = { runner, wallClock: () => WALL_START + fixture.elapsed() };
  const first = await fixture.run({ sliceMinutes: 1, timeoutMs: 2 * MINUTE }, {}, options);
  assert.equal(first.ok, true);
  assert.equal(first.data.result.resume, true);
  assert.equal(first.data.result.timedOut, false);
  assert.equal(fixture.elapsed(), MINUTE);
  assert.deepEqual(watchStarts, [0, 30_000]);
  const { cursor } = first.data.result;
  assert.equal(cursor.deadlineMs, WALL_START + 2 * MINUTE);
  const final = await fixture.run({ sliceMinutes: 1, cursor }, {}, options);
  assert.equal(final.ok, true);
  assert.equal(final.data.result.timedOut, true);
  assert.equal(final.data.result.resume, undefined);
  assert.equal(fixture.elapsed(), 2 * MINUTE);
  assert.deepEqual(watchStarts, [0, 30_000, MINUTE, MINUTE + 30_000]);
});

test('a signaled GitHub watch or JSON read fails even when stdout contains checks', async () => {
  for (const phase of ['--watch', '--json']) {
    const fixture = checksWaitFixture(CHECKS_WAIT_REPOSITORIES[0]);
    const envelope = await fixture.run(
      { sliceMinutes: 1 },
      {},
      {
        runner: async (call) =>
          call.args.includes(phase)
            ? { status: null, signal: 'SIGABRT', stdout: '[{"name":"unit","bucket":"pass"}]' }
            : { status: 0, stdout: '' },
      },
    );
    assert.equal(envelope.ok, false);
    assert.equal(envelope.error.code, 'COMMAND_FAILED');
    assert.equal(envelope.error.details.signal, 'SIGABRT');
    assert.equal(fixture.elapsed(), 0);
  }
});

test('GitHub cursor replay accepts repository aliases with different casing', async () => {
  const repository = CHECKS_WAIT_REPOSITORIES[0];
  const original = checksWaitFixture({ ...repository, owner: 'Team', repository: 'FLOW' });
  const first = await original.run({ sliceMinutes: 1 });
  assert.equal(first.ok, true);
  const { cursor } = first.data.result;
  assert.equal(cursor.repository, 'github:github.com/team/flow');
  const alias = checksWaitFixture(repository, { complete: true, wall: WALL_START + MINUTE });
  const replay = await alias.run({ sliceMinutes: 1, cursor });
  assert.equal(replay.ok, true);
  assert.equal(replay.data.result.complete, true);
});

test('a completed GitHub JSON read before the deadline wins over the reserved watch cutoff', async () => {
  const fixture = checksWaitFixture(CHECKS_WAIT_REPOSITORIES[0]);
  let now = 0;
  const envelope = await fixture.run(
    { sliceMinutes: 1, timeoutMs: MINUTE },
    {},
    {
      clock: () => now,
      runner: async (call) => {
        if (call.args.includes('--watch')) {
          assert.equal(call.timeoutMs, MINUTE - 5000);
          now += call.timeoutMs;
          return { status: null, timedOut: true, forcedKill: true };
        }
        assert.ok(call.args.includes('--json'));
        assert.equal(call.timeoutMs, 5000);
        now += 2000;
        return { status: 0, stdout: '[{"name":"unit","bucket":"pass"}]' };
      },
    },
  );
  assert.equal(envelope.ok, true);
  assert.equal(envelope.data.result.resume, undefined);
  assert.equal(envelope.data.result.timedOut, false);
  assert.equal(envelope.data.result.complete, true);
  assert.equal(envelope.data.result.forcedKill, true);
  assert.deepEqual(envelope.data.result.checks, [{ name: 'unit', status: 'COMPLETED' }]);
});

test('a late clean GitHub JSON read cannot complete a wait after the overall deadline', async () => {
  const fixture = checksWaitFixture(CHECKS_WAIT_REPOSITORIES[0]);
  let now = 0;
  const envelope = await fixture.run(
    { sliceMinutes: 1, timeoutMs: 1000 },
    {},
    {
      clock: () => now,
      runner: async (call) => {
        assert.equal(call.processGroup, true);
        if (call.args.includes('--watch')) {
          assert.equal(call.timeoutMs, 800);
          now += 600;
          return { status: 0, stdout: '' };
        }
        assert.ok(call.args.includes('--json'));
        assert.equal(call.timeoutMs, 400);
        now += 401;
        return { status: 0, stdout: '[{"name":"unit","bucket":"pass"}]' };
      },
    },
  );
  assert.equal(envelope.ok, true);
  assert.equal(envelope.data.result.timedOut, true);
  assert.equal(envelope.data.result.complete, false);
  assert.deepEqual(envelope.data.result.checks, [{ name: 'unit', status: 'COMPLETED' }]);
});

test('GitHub discovery, probe, watch and JSON read spend one monotonic budget', async () => {
  const fixture = checksWaitFixture(CHECKS_WAIT_REPOSITORIES[0]);
  const steps = [
    { arg: 'rev-parse', timeout: 1000, elapsed: 100, stdout: 'true' },
    { arg: 'remote', timeout: 900, elapsed: 100, stdout: 'https://github.com/team/flow.git' },
    { arg: '--version', timeout: 800, elapsed: 100, stdout: 'gh version 2.90.0' },
    { arg: 'auth', timeout: 700, elapsed: 100, stdout: '' },
    { arg: '--watch', timeout: 480, elapsed: 480, result: { status: null, timedOut: true } },
    { arg: '--json', timeout: 120, elapsed: 120, result: { status: null, timedOut: true } },
  ];
  let now = 0;
  const envelope = await fixture.run(
    { sliceMinutes: 1, timeoutMs: 1000 },
    { repository: undefined },
    {
      skipProbe: false,
      clock: () => now,
      runner: async (call) => {
        const step = steps.shift();
        assert.ok(call.args.includes(step.arg));
        assert.equal(call.timeoutMs, step.timeout);
        assert.equal(call.processGroup, true);
        now += step.elapsed;
        return step.result ?? { status: 0, stdout: step.stdout };
      },
    },
  );
  assert.equal(envelope.ok, true);
  assert.deepEqual(steps, []);
  assert.equal(now, 1000);
  assert.equal(envelope.data.result.timedOut, true);
  assert.equal(envelope.data.result.checksReported, false);
});

for (const repository of CHECKS_WAIT_REPOSITORIES) {
  const { provider } = repository;
  test(`${provider} confirms repository identity on an expired cursor replay from cwd`, async () => {
    const override = { repository: undefined, provider, cwd: process.cwd() };
    const repositoryRunner =
      (fixture, resolvingOnly = false) =>
      async (call) => {
        if (call.executable === 'git') {
          assert.equal(call.cwd, override.cwd);
          assert.equal(call.processGroup, true);
          if (resolvingOnly) assert.equal(call.timeoutMs, 5000);
          if (call.args[0] === 'rev-parse') return { status: 0, stdout: 'true' };
          assert.deepEqual(call.args, ['remote', 'get-url', 'origin']);
          return { status: 0, stdout: `https://${repository.host}/team/flow.git` };
        }
        assert.equal(resolvingOnly, false, 'no provider read after overall expiration');
        return fixture.runner(call);
      };
    const first = checksWaitFixture(repository);
    const sliced = await first.run({ sliceMinutes: 1, timeoutMs: 2 * MINUTE }, override, {
      runner: repositoryRunner(first),
    });
    assert.equal(sliced.ok, true);
    assert.equal(sliced.data.result.resume, true);
    const { cursor } = sliced.data.result;
    const expired = checksWaitFixture(repository, { wall: cursor.deadlineMs });
    const replay = await expired.run({ sliceMinutes: 1, cursor }, override, {
      runner: repositoryRunner(expired, true),
    });
    assert.equal(replay.ok, true);
    assert.equal(replay.data.result.timedOut, true);
    assert.deepEqual(expired.calls, []);
  });

  test(`${provider} sliced discovery timeout fails before repository identity is known`, async () => {
    const fixture = checksWaitFixture(repository);
    const envelope = await fixture.run(
      { sliceMinutes: 1, timeoutMs: 1000 },
      { repository: undefined, provider },
      {
        runner: async (call) => {
          assert.deepEqual(call.args, ['rev-parse', '--is-inside-work-tree']);
          assert.equal(call.timeoutMs, 1000);
          assert.equal(call.processGroup, true);
          return { status: null, timedOut: true };
        },
      },
    );
    assert.equal(envelope.ok, false);
    assert.equal(envelope.error.code, 'WAIT_DEADLINE');
    assert.equal(envelope.data, null);
  });
}
