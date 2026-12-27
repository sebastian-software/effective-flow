// Unit tests of `merge-gate delete-temporary` and `merge-gate prune-temporary`: a merge-gate run
// removes only temporary files it can prove to be its own, and cleanup removes only confirmed,
// unchanged leftovers whose evidence says that no run still needs them.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { lstat, readdir as readdirAsync, unlink as unlinkAsync } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { test } from 'node:test';

import { buildEnvelope } from '../src/scripts/delegation-envelope-core.mjs';
import {
  OPERATION_KEYS,
  STATE_OPERATION_CLASSES,
  executeOperation,
} from '../src/scripts/effective-flow-state-core.mjs';
import { buildHandoff } from '../src/scripts/merge-gate-handoff-core.mjs';
import { expectError, expectOk, fakeGit, fakeRoot } from './support/state-helper-fixtures.mjs';

const NOW = Date.parse('2026-12-27T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const OLD = NOW - 48 * HOUR;
const TOKEN = 'a1'.repeat(16);
const OTHER_TOKEN = 'b2'.repeat(16);
const DIGEST = `sha256:${'0'.repeat(64)}`;

const stateDir = (root) => join(root, '.effective-flow');
const wisdomPath = (root, id) => join(stateDir(root), `.wisdom-accumulation-${id}.tmp.md`);
const checkpointPath = (root, id) => join(stateDir(root), `.repair-checkpoint-${id}.tmp.json`);
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

function run(root, operation, input, deps = {}) {
  return executeOperation(
    operation,
    { cwd: root, ...input },
    { runner: fakeGit(root).runner, env: {}, now: () => NOW, ...deps },
  );
}

const remove = async (root, items, deps) =>
  expectOk(await run(root, 'merge-gate delete-temporary', { items }, deps)).items;
const preview = async (root) => expectOk(await run(root, 'merge-gate prune-temporary', {}));
const prune = async (root, items) =>
  expectOk(await run(root, 'merge-gate prune-temporary', { items })).items;

function write(file, text) {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, text);
}

// Ages every file below the runtime directory.
function age(root, time = OLD) {
  for (const entry of readdirSync(stateDir(root), { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) {
      utimesSync(join(entry.parentPath, entry.name), time / 1000, time / 1000);
    }
  }
}

const handoff = (root, sessionId, pr = 42) =>
  buildHandoff(
    {
      cwd: root,
      lines: [
        `PR: ${pr}`,
        'Provider: github',
        'Run state: relayed',
        'Observer-only re-entry: no',
        'Issue references digest: none',
        `Wisdom file: ${wisdomPath(root, sessionId)}`,
        'Language context: source=en; documentation.user=en; documentation.technical=en; workflow=en; forge=en; git=en',
        'Skill root: /skills/effective-flow',
        `Execution root: ${root}`,
        `RUNTIME_STATE_ROOT: ${root}`,
      ],
    },
    { runner: fakeGit(root).runner, env: {} },
  );

const delegation = (root, pr = 42) =>
  buildEnvelope({
    cwd: root,
    pr,
    round: 1,
    summaryComment: 'suppressed',
    reviewGuard: 'established',
    nextSteps: 'suppressed',
    runState: 'gated',
    languageContext: {
      source: 'en',
      'documentation.user': 'en',
      'documentation.technical': 'en',
      workflow: 'en',
      forge: 'en',
      git: 'en',
    },
    threadItems: [{ durableKey: 'thread-1', threadId: 'T1' }],
    bodyItems: [],
  });

const pairItem = (kind, { path, digest }) => ({ kind, path, digest });
const confirm = ({ kind, id, files }, extra = {}) => ({ kind, id, files, ...extra });
const results = (items) => items.map((item) => item.result);

// Invariant: only the proven own-run deletion is allowlisted; the cleanup removal never is.
test('the temporary-file operations are classified and closed', () => {
  assert.equal(STATE_OPERATION_CLASSES['merge-gate delete-temporary'], 'allowlisted');
  assert.equal(STATE_OPERATION_CLASSES['merge-gate prune-temporary'], 'not-allowlisted');
  assert.deepEqual([...OPERATION_KEYS['merge-gate delete-temporary']], ['cwd', 'items']);
  assert.deepEqual([...OPERATION_KEYS['merge-gate prune-temporary']], ['cwd', 'items']);
});

// Invariant: a call removes every proven file whatever the item order, and a repeat finds nothing.
test('delete-temporary removes a run’s own files and reports them absent afterwards', async (t) => {
  const root = fakeRoot(t);
  const sent = await delegation(root);
  const passed = await handoff(root, 'S1');
  write(wisdomPath(root, 'S1'), `- presence token: ${TOKEN}\n`);
  write(checkpointPath(root, 'S1'), '{}\n');
  const items = [
    { kind: 'wisdom', sessionId: 'S1', token: TOKEN },
    pairItem('handoff', passed),
    { kind: 'checkpoint', sessionId: 'S1', token: TOKEN },
    pairItem('delegation', sent),
  ];
  const first = await remove(root, items);
  assert.deepEqual(first[0], { kind: 'wisdom', sessionId: 'S1', result: 'removed' });
  assert.deepEqual(first[1], { kind: 'handoff', path: passed.path, result: 'removed' });
  assert.deepEqual(results(first), Array(4).fill('removed'));
  assert.deepEqual(results(await remove(root, items)), Array(4).fill('absent'));
  assert.deepEqual(readdirSync(join(stateDir(root), 'merge-gate')), []);
  assert.doesNotMatch(JSON.stringify(first), new RegExp(TOKEN));
});

// Invariant: a file without its proof stays, and one refused item does not affect the others.
test('delete-temporary keeps unproven, linked and foreign files', async (t) => {
  const root = fakeRoot(t);
  const wrongDigest = await handoff(root, 'S1');
  const linked = await handoff(root, 'S1');
  const rejected = await delegation(root);
  const good = await handoff(root, 'S1');
  linkSync(linked.path, join(root, 'second-link'));
  writeFileSync(rejected.snapshotPath, '{}\n');
  write(wisdomPath(root, 'S1'), `- presence token: ${TOKEN}\n- ${OTHER_TOKEN}ff\n`);
  write(checkpointPath(root, 'S1'), '{}\n');
  write(join(root, 'target.md'), `presence token: ${TOKEN}\n`);
  symlinkSync(join(root, 'target.md'), wisdomPath(root, 'S2'));
  write(join(root, basename(good.path)), 'x');
  const items = await remove(root, [
    { kind: 'wisdom', sessionId: 'S1', token: OTHER_TOKEN },
    { kind: 'checkpoint', sessionId: 'S1', token: OTHER_TOKEN },
    { kind: 'wisdom', sessionId: 'S2', token: TOKEN },
    { ...pairItem('handoff', wrongDigest), digest: DIGEST },
    pairItem('handoff', linked),
    pairItem('delegation', rejected),
    { kind: 'handoff', path: join(root, basename(good.path)), digest: good.digest },
    pairItem('handoff', good),
  ]);
  assert.deepEqual(results(items), [
    'not-owned',
    'not-owned',
    'not-regular',
    'not-owned',
    'multiply-linked',
    'not-owned',
    'kept',
    'removed',
  ]);
  assert.equal(items[6].code, 'UNSAFE_TARGET');
  for (const file of [
    wisdomPath(root, 'S1'),
    checkpointPath(root, 'S1'),
    join(root, 'target.md'),
    wrongDigest.path,
    wrongDigest.snapshotPath,
    linked.path,
    linked.snapshotPath,
    rejected.path,
    join(root, basename(good.path)),
  ]) {
    assert.equal(existsSync(file), true, file);
  }
});

// Invariant: the message alone is still proven by its digest, a snapshot alone is not.
test('delete-temporary finishes a pair whose snapshot is already gone', async (t) => {
  const root = fakeRoot(t);
  const half = await handoff(root, 'S1');
  const headless = await delegation(root);
  unlinkSync(half.snapshotPath);
  unlinkSync(headless.path);
  assert.deepEqual(
    results(await remove(root, [pairItem('handoff', half), pairItem('delegation', headless)])),
    ['removed', 'not-owned'],
  );
  assert.equal(existsSync(headless.snapshotPath), true);
});

// Invariant: a file replaced between the proof and the removal is never removed, even with the
// same bytes.
test('delete-temporary keeps a file replaced after the first read', async (t) => {
  const root = fakeRoot(t);
  const target = wisdomPath(root, 'S1');
  write(target, `run-record token: ${TOKEN}\n`);
  let reads = 0;
  const fs = {
    lstat: async (file, options) => {
      if (file === target) {
        reads += 1;
        // Each observation inspects the file twice; the third inspection is the final comparison.
        if (reads === 3) {
          writeFileSync(`${target}.new`, readFileSync(target));
          renameSync(`${target}.new`, target);
        }
      }
      return lstat(file, options);
    },
  };
  const items = await remove(root, [{ kind: 'wisdom', sessionId: 'S1', token: TOKEN }], { fs });
  assert.deepEqual(results(items), ['changed']);
  assert.equal(existsSync(target), true);
});

// Invariant: a symlinked directory is refused before anything below it is read or removed.
test('delete-temporary refuses a symlinked merge-gate directory', async (t) => {
  const root = fakeRoot(t);
  const built = await handoff(root, 'S1');
  const directory = join(stateDir(root), 'merge-gate');
  renameSync(directory, join(root, 'moved'));
  symlinkSync(join(root, 'moved'), directory);
  const [item] = await remove(root, [pairItem('handoff', built)]);
  assert.deepEqual([item.result, item.code], ['kept', 'UNSAFE_TARGET']);
  assert.equal(existsSync(built.path), true);
});

test('both operations reject malformed input', async (t) => {
  const root = fakeRoot(t);
  const file = { name: 'x', sha256: '0'.repeat(64) };
  for (const items of [
    [],
    [{ kind: 'other', sessionId: 'S1', token: TOKEN }],
    [{ kind: 'wisdom', sessionId: '../S1', token: TOKEN }],
    [{ kind: 'wisdom', sessionId: 'S1', token: 'x' }],
    [{ kind: 'handoff', path: 'relative.txt', digest: DIGEST }],
    [{ kind: 'handoff', path: '/a.txt', digest: DIGEST, extra: 1 }],
  ]) {
    expectError(await run(root, 'merge-gate delete-temporary', { items }), 'INVALID_INPUT');
  }
  for (const items of [
    [],
    [{ kind: 'session', id: 'S1', files: [] }],
    [{ kind: 'pair', id: 'S1', files: [file] }],
    [{ kind: 'session', id: 'S1', files: [file], pullRequest: 42 }],
    [{ kind: 'checkpoint', id: 'S1', files: [file], pullRequest: 42, pullRequestState: 'merged' }],
  ]) {
    expectError(await run(root, 'merge-gate prune-temporary', { items }), 'INVALID_INPUT');
  }
});

// Invariant: the preview changes nothing and offers a finished run's files; the confirmed removal
// takes the whole group.
test('prune-temporary previews and removes an ended group', async (t) => {
  const root = fakeRoot(t);
  const passed = await handoff(root, 'S1');
  const sent = await delegation(root);
  write(wisdomPath(root, 'S1'), `delegation ${sent.path} ${sent.digest}\nWait state: consumed\n`);
  write(checkpointPath(root, 'S1'), '{}\n');
  write(wisdomPath(root, 'other'), `an unlabelled ${TOKEN}\n`);
  write(join(stateDir(root), 'merge-gate', 'not ours'), 'x');
  write(join(stateDir(root), 'merge-gate', 'kept.patch'), 'x');
  age(root);
  const listed = await preview(root);
  assert.equal(listed.groups.length, 1);
  const [group] = listed.groups;
  assert.deepEqual(
    [group.id, group.class, group.reasons, group.pullRequest, group.removable, group.files.length],
    ['S1', 'ended', [], 42, true, 6],
  );
  assert.equal(group.ageSeconds, 48 * 3600);
  assert.equal(listed.unattributedWisdomFiles, 1);
  assert.equal(listed.unexpected.length, 1);
  assert.deepEqual([listed.orphans, listed.truncated], [[], false]);
  assert.equal(existsSync(passed.path), true);

  const stale = confirm(group);
  stale.files = stale.files.map((file) => ({ ...file, sha256: '0'.repeat(64) }));
  assert.deepEqual(results(await prune(root, [stale])), ['changed']);
  assert.deepEqual(await prune(root, [confirm(group)]), [
    { kind: 'session', id: 'S1', result: 'removed' },
  ]);
  assert.deepEqual(results(await prune(root, [confirm(group)])), ['missing']);
  assert.equal(existsSync(wisdomPath(root, 'other')), true);
  assert.deepEqual(readdirSync(join(stateDir(root), 'merge-gate')).sort(), [
    'kept.patch',
    'not ours',
  ]);
});

// Invariant: evidence of a suspended run keeps its files until its own pull request has ended, and
// the marker's own age counts.
test('prune-temporary keeps a suspended group until its pull request ended', async (t) => {
  const root = fakeRoot(t);
  write(wisdomPath(root, 'S1'), 'gate run\n');
  const registered = expectOk(
    await run(root, 'presence register', {
      sessionId: 'S1',
      prNumber: 42,
      head: '1'.repeat(40),
      base: 'develop',
    }),
  );
  assert.match(registered.token, /^[0-9a-f]{32}$/);
  age(root);
  const [group] = (await preview(root)).groups;
  assert.deepEqual(
    [group.class, group.reasons, group.pullRequest, group.marker, group.removable],
    ['possibly-suspended', ['presence-marker'], 42, true, false],
  );
  const attempt = async (extra) => (await prune(root, [confirm(group, extra)]))[0];
  assert.deepEqual((await attempt()).reasons, ['presence-marker']);
  for (const [pullRequest, pullRequestState, reason] of [
    [42, 'open', 'pull-request-open'],
    [42, 'unavailable', 'forge-unavailable'],
    [43, 'merged', 'pull-request-mismatch'],
  ]) {
    const kept = await attempt({ pullRequest, pullRequestState });
    assert.equal(kept.result, 'kept');
    assert.ok(kept.reasons.includes(reason), JSON.stringify(kept));
  }
  const marker = join(stateDir(root), 'merge-gate-presence', 'S1.json');
  utimesSync(marker, NOW / 1000, NOW / 1000);
  assert.deepEqual((await attempt({ pullRequest: 42, pullRequestState: 'merged' })).reasons, [
    'too-young',
  ]);
  age(root);
  assert.equal((await attempt({ pullRequest: 42, pullRequestState: 'merged' })).result, 'removed');
  assert.equal(existsSync(marker), true);
  assert.deepEqual(
    results(expectOk(await run(root, 'presence prune', { sessionIds: ['S1'] })).items),
    ['removed'],
  );
});

// Invariant: a run record supplies its pull request through `wait` events only; a `presence` event
// names other runs' pull requests.
test('prune-temporary takes a pull request from wait events, never from presence events', async (t) => {
  const root = fakeRoot(t);
  const append = async (sessionId, event) => {
    const start = expectOk(
      await run(root, 'merge-gate run-record append', {
        sessionId,
        schemaVersion: 1,
        event: { type: 'start' },
      }),
    );
    const input = { sessionId, schemaVersion: 1, token: start.token, event };
    expectOk(await run(root, 'merge-gate run-record append', input));
  };
  write(wisdomPath(root, 'waiting'), 'x\n');
  write(wisdomPath(root, 'watching'), 'x\n');
  await append('waiting', {
    type: 'wait',
    disposition: 'suspend',
    kind: 'checks',
    round: 1,
    pending: ['ci'],
    pullRequest: 7,
  });
  await append('watching', {
    type: 'presence',
    markers: [{ prNumber: 8, possiblyStale: false, ageSeconds: 1, files: [] }],
    malformed: 0,
  });
  age(root);
  const groups = Object.fromEntries((await preview(root)).groups.map((group) => [group.id, group]));
  assert.equal(groups.waiting.pullRequest, 7);
  assert.equal(groups.waiting.runRecord, true);
  assert.equal(groups.watching.pullRequest, null);
  assert.deepEqual(groups.watching.reasons, ['run-record', 'pull-request-unknown']);
  const [item] = await prune(root, [
    confirm(groups.watching, { pullRequest: 8, pullRequestState: 'merged' }),
  ]);
  assert.equal(item.result, 'kept');
  assert.ok(item.reasons.includes('pull-request-unknown'));
});

// Invariant: each textual sign of a suspended run blocks on its own, and a consumed wait record
// overrides the older wording it may still contain.
test('prune-temporary reads the suspension evidence of the wisdom text', async (t) => {
  const label = `- run-record token: ${TOKEN}\n`;
  const cases = [
    ['Wait state: unconsumed', ['wait-unconsumed']],
    ['Wait state: consumed\nthe unconsumed wait record of host-pr-watch', []],
    ['the prose names Wait state: consumed for a wait record', ['legacy-wait-wording']],
    ['Wait record: checks, round 1', ['legacy-wait-wording']],
    ['run Suspended under host-pr-watch', ['legacy-wait-wording']],
    ['host-pr-watch was never used', []],
    ['Capacity resume: {"cwd":"/x"}', ['capacity-resume']],
    ['observationId=abc', ['pilot-observation-handle']],
  ];
  for (const [text, reasons] of cases) {
    const root = fakeRoot(t);
    write(wisdomPath(root, 'S1'), `${label}${text}\n`);
    age(root);
    const [group] = (await preview(root)).groups;
    assert.deepEqual(
      group.reasons,
      reasons.length > 0 ? [...reasons, 'pull-request-unknown'] : [],
      text,
    );
  }
});

// Invariant: orphans need the absence of whatever could still claim them, an unreadable wisdom file
// included, and the 24-hour minimum.
test('prune-temporary classifies orphaned pairs and checkpoints', async (t) => {
  const root = fakeRoot(t);
  const passed = await handoff(root, 'gone');
  const sent = await delegation(root);
  const headless = await delegation(root);
  unlinkSync(headless.path);
  write(checkpointPath(root, 'S9'), '{}\n');
  age(root, NOW - 23 * HOUR);
  const young = (await preview(root)).orphans;
  assert.equal(young.length, 4);
  assert.ok(young.every((entry) => !entry.removable && entry.reasons.includes('too-young')));
  age(root);
  const byId = (list) => Object.fromEntries(list.map((entry) => [entry.id, entry]));
  const stem = ({ path }) => basename(path, '.txt');
  let orphans = byId((await preview(root)).orphans);
  assert.equal(orphans[stem(passed)].class, 'orphaned-pair');
  assert.equal(orphans[stem(sent)].class, 'orphaned-pair');
  assert.equal(orphans.S9.class, 'orphaned-checkpoint');
  assert.deepEqual(orphans[stem(headless)].reasons, ['snapshot-without-message']);

  // 4 MiB is the shared read bound of a wisdom file.
  write(wisdomPath(root, 'huge'), 'x'.repeat(4 * 1024 * 1024 + 1));
  age(root);
  orphans = byId((await preview(root)).orphans);
  assert.deepEqual(orphans[stem(sent)].reasons, ['wisdom-unreadable']);
  unlinkSync(wisdomPath(root, 'huge'));

  const confirmed = [passed, sent].map((pair) => confirm(orphans[stem(pair)]));
  confirmed.push(confirm(orphans.S9), confirm(orphans[stem(headless)]));
  assert.deepEqual(results(await prune(root, confirmed)), [
    'removed',
    'removed',
    'removed',
    'kept',
  ]);
  assert.equal(existsSync(headless.snapshotPath), true);
});

// Invariant: the handoffs that attribute a wisdom file stay while the wisdom file stays.
test('prune-temporary keeps the handoffs of a wisdom file it could not remove', async (t) => {
  const root = fakeRoot(t);
  const passed = await handoff(root, 'S1');
  write(wisdomPath(root, 'S1'), 'gate run\n');
  write(checkpointPath(root, 'S1'), '{}\n');
  age(root);
  const [group] = (await preview(root)).groups;
  const wisdomDigest = sha256(wisdomPath(root, 'S1'));
  const { runner } = fakeGit(root, {
    'check-ignore': (args) =>
      args.some((arg) => arg.includes('.wisdom-accumulation-'))
        ? { status: 0, stdout: '.effective-flow/config.json\n', stderr: '' }
        : undefined,
  });
  const envelope = await run(
    root,
    'merge-gate prune-temporary',
    { items: [confirm(group)] },
    { runner },
  );
  const [item] = expectOk(envelope).items;
  assert.equal(item.result, 'partial');
  const failed = item.files.find((file) => file.name.startsWith('.wisdom'));
  assert.deepEqual([failed.result, failed.code], ['kept', 'RUNTIME_STATE_UNSAFE']);
  assert.equal(existsSync(checkpointPath(root, 'S1')), false);
  assert.equal(existsSync(passed.path), true);
  assert.equal(existsSync(passed.snapshotPath), true);
  assert.equal(sha256(wisdomPath(root, 'S1')), wisdomDigest);
});

// Invariant: an active command run always keeps its session, whatever the pull request; a completed
// one does not block, and an invalid record that hides its session blocks every session.
test('prune-temporary weighs the command-run records of a session', async (t) => {
  const root = fakeRoot(t);
  await handoff(root, 'S1');
  write(wisdomPath(root, 'S1'), 'gate run\n');
  const tree = { head: 'a'.repeat(40), indexTree: 'b'.repeat(40), statusDigest: '1'.repeat(64) };
  const command = async (operation, input) =>
    expectOk(await run(root, `command-run ${operation}`, { sessionId: 'S1', ...input }));
  const { runId, token } = await command('register', {
    workflow: 'merge-gate',
    round: null,
    executionRoot: root,
    entries: [{ commands: ['pnpm test'], cwd: root, kind: 'suite-command', source: 'AGENTS.md' }],
    deferral: tree,
  });
  age(root);
  const [active] = (await preview(root)).groups;
  assert.deepEqual(active.reasons, ['command-run-active']);
  const merged = confirm(active, { pullRequest: 42, pullRequestState: 'merged' });
  assert.deepEqual((await prune(root, [merged]))[0].reasons, ['command-run-active']);

  await command('attach', { runId, token, hostTaskId: 'task-1', start: tree });
  await command('complete', { runId, token, termination: 'exited', exitCode: 0, completion: tree });
  assert.equal((await preview(root)).groups[0].class, 'ended');

  const hidden = join(stateDir(root), 'command-runs', `build-${'0'.repeat(16)}.json`);
  write(hidden, '{}\n');
  const [unknown] = (await preview(root)).groups;
  assert.deepEqual([unknown.class, unknown.reasons], ['unknown', ['command-run-unattributable']]);
  unlinkSync(hidden);
  assert.deepEqual(results(await prune(root, [confirm(active)])), ['removed']);
});

// Invariant: a pair two wisdom files name goes with neither run.
test('prune-temporary leaves a pair that two wisdom files name', async (t) => {
  const root = fakeRoot(t);
  const sent = await delegation(root);
  write(wisdomPath(root, 'S1'), `delegation ${sent.path}\n`);
  write(wisdomPath(root, 'S2'), `delegation ${sent.path}\n`);
  age(root);
  const listed = await preview(root);
  assert.deepEqual(
    listed.groups.map((group) => group.files.length),
    [1, 1],
  );
  assert.deepEqual(listed.orphans[0].reasons, ['pair-shared']);
  assert.deepEqual(results(await prune(root, [confirm(listed.groups[0])])), ['removed']);
  assert.equal(existsSync(sent.path), true);
  assert.equal((await preview(root)).groups[0].files.length, 3);
});

// ---------------------------------------------------------------------------------------------
// delete-temporary: the remaining refusals, the order and the secrecy of results

const notIgnored = (matches) => ({
  'check-ignore': (args) =>
    args.some(matches)
      ? { status: 0, stdout: '.effective-flow/config.json\n', stderr: '' }
      : undefined,
});

const relativeFiles = (root) =>
  existsSync(stateDir(root))
    ? readdirSync(stateDir(root), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name).slice(stateDir(root).length + 1))
        .sort()
    : [];

// Invariant: a call that could remove only a pair's snapshot leaves the message, which its digest
// still proves, so a repeated call finishes the pair.
test('delete-temporary removes the message in a repeated call after only the snapshot went', async (t) => {
  const root = fakeRoot(t);
  const built = await handoff(root, 'S1');
  const fs = {
    unlink: async (file) => {
      if (file === built.path) throw Object.assign(new Error('denied'), { code: 'EACCES' });
      return unlinkAsync(file);
    },
  };
  const [first] = await remove(root, [pairItem('handoff', built)], { fs });
  assert.deepEqual([first.result, first.code], ['kept', 'WRITE_FAILED']);
  assert.equal(existsSync(built.snapshotPath), false);
  assert.equal(existsSync(built.path), true);
  assert.deepEqual(results(await remove(root, [pairItem('handoff', built)])), ['removed']);
  assert.equal(existsSync(built.path), false);
  assert.deepEqual(results(await remove(root, [pairItem('handoff', built)])), ['absent']);
});

// Invariant: a target the guard refuses is kept before anything of its pair is removed.
test('delete-temporary keeps both halves of a pair whose message the guard refuses', async (t) => {
  const root = fakeRoot(t);
  const built = await handoff(root, 'S1');
  const { runner } = fakeGit(
    root,
    notIgnored((arg) => arg.includes('handoff-') && arg.endsWith('.txt')),
  );
  const [item] = await remove(root, [pairItem('handoff', built)], { runner });
  assert.deepEqual([item.result, item.code], ['kept', 'RUNTIME_STATE_UNSAFE']);
  assert.equal(existsSync(built.snapshotPath), true);
  assert.equal(existsSync(built.path), true);
});

// Invariant: the last comparison directly precedes the removal. A run that rewrites its file while
// the guard asks Git is never robbed of it, with the same bytes or not.
const swap = (file) => {
  writeFileSync(`${file}.swap`, readFileSync(file));
  renameSync(`${file}.swap`, file);
};
const rewriteOnce = (root, rewrite) => {
  let armed = true;
  return fakeGit(root, {
    'check-ignore': () => {
      if (armed) {
        armed = false;
        rewrite();
      }
      return undefined;
    },
  }).runner;
};

test('delete-temporary keeps a wisdom file rewritten during the guard call', async (t) => {
  const root = fakeRoot(t);
  write(wisdomPath(root, 'S1'), `presence token: ${TOKEN}\n`);
  const runner = rewriteOnce(root, () => swap(wisdomPath(root, 'S1')));
  const items = await remove(root, [{ kind: 'wisdom', sessionId: 'S1', token: TOKEN }], {
    runner,
  });
  assert.deepEqual(results(items), ['changed']);
  assert.equal(existsSync(wisdomPath(root, 'S1')), true);
});

test('delete-temporary keeps both halves of a pair rewritten during the guard call', async (t) => {
  for (const half of ['path', 'snapshotPath']) {
    const root = fakeRoot(t);
    const built = await handoff(root, 'S1');
    const runner = rewriteOnce(root, () => swap(built[half]));
    const items = await remove(root, [pairItem('handoff', built)], { runner });
    assert.deepEqual(results(items), ['changed'], half);
    assert.equal(existsSync(built.path), true, half);
    assert.equal(existsSync(built.snapshotPath), true, half);
  }
});

// Invariant: a pair file replaced after the proof is never removed, with the same bytes or not, and
// the other half of the pair stays.
test('delete-temporary keeps a pair whose snapshot was replaced after the first read', async (t) => {
  const root = fakeRoot(t);
  const built = await handoff(root, 'S1');
  let reads = 0;
  const fs = {
    lstat: async (file, options) => {
      if (file === built.snapshotPath && (reads += 1) === 3) {
        writeFileSync(`${file}.new`, readFileSync(file));
        renameSync(`${file}.new`, file);
      }
      return lstat(file, options);
    },
  };
  const items = await remove(root, [pairItem('handoff', built)], { fs });
  assert.deepEqual(results(items), ['changed']);
  assert.equal(existsSync(built.snapshotPath), true);
  assert.equal(existsSync(built.path), true);
});

// Invariant: a file that is not a plain single-link regular file is refused whatever proof it
// carries, and the file it links to stays untouched.
test('delete-temporary refuses multiply linked and symlinked files of every kind', async (t) => {
  const root = fakeRoot(t);
  const keep = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : null);
  const own = `presence token: ${TOKEN}\n`;
  // Wisdom file with a second name.
  write(wisdomPath(root, 'S1'), own);
  linkSync(wisdomPath(root, 'S1'), join(root, 'wisdom-twin'));
  // Checkpoint with a second name, and a symlinked checkpoint, each beside a proving wisdom file.
  write(wisdomPath(root, 'S2'), own);
  write(checkpointPath(root, 'S2'), '{}\n');
  linkSync(checkpointPath(root, 'S2'), join(root, 'checkpoint-twin'));
  write(wisdomPath(root, 'S3'), own);
  write(join(root, 'checkpoint-target'), '{}\n');
  symlinkSync(join(root, 'checkpoint-target'), checkpointPath(root, 'S3'));
  // A delegation message, a handoff snapshot and a handoff message with a second name or a symlink.
  const sent = await delegation(root);
  linkSync(sent.path, join(root, 'message-twin'));
  const linkedSnapshot = await handoff(root, 'S1');
  linkSync(linkedSnapshot.snapshotPath, join(root, 'snapshot-twin'));
  const symlinkedSnapshot = await handoff(root, 'S1');
  renameSync(symlinkedSnapshot.snapshotPath, join(root, 'snapshot-copy'));
  symlinkSync(join(root, 'snapshot-copy'), symlinkedSnapshot.snapshotPath);
  const symlinkedMessage = await handoff(root, 'S1');
  renameSync(symlinkedMessage.path, join(root, 'message-copy'));
  symlinkSync(join(root, 'message-copy'), symlinkedMessage.path);

  const items = await remove(root, [
    { kind: 'wisdom', sessionId: 'S1', token: TOKEN },
    { kind: 'checkpoint', sessionId: 'S2', token: TOKEN },
    { kind: 'checkpoint', sessionId: 'S3', token: TOKEN },
    pairItem('delegation', sent),
    pairItem('handoff', linkedSnapshot),
    pairItem('handoff', symlinkedSnapshot),
    pairItem('handoff', symlinkedMessage),
  ]);
  assert.deepEqual(results(items), [
    'multiply-linked',
    'multiply-linked',
    'not-regular',
    'multiply-linked',
    'multiply-linked',
    'not-regular',
    'not-regular',
  ]);
  for (const file of [
    wisdomPath(root, 'S1'),
    checkpointPath(root, 'S2'),
    checkpointPath(root, 'S3'),
    sent.path,
    sent.snapshotPath,
    linkedSnapshot.path,
    linkedSnapshot.snapshotPath,
    symlinkedSnapshot.path,
    symlinkedSnapshot.snapshotPath,
    symlinkedMessage.path,
    symlinkedMessage.snapshotPath,
  ]) {
    assert.equal(existsSync(file), true, file);
  }
  assert.equal(keep(join(root, 'wisdom-twin')), own);
  assert.equal(keep(join(root, 'checkpoint-target')), '{}\n');
  assert.equal(existsSync(join(root, 'snapshot-copy')), true);
  assert.equal(existsSync(join(root, 'message-copy')), true);
});

// Invariant: a path outside the merge-gate directory is refused by its name, before anything is
// read, wherever it points, and a symlinked parent of the state directory is refused too.
test('delete-temporary refuses targets outside the runtime directory and below a symlinked parent', async (t) => {
  const root = fakeRoot(t);
  const elsewhere = fakeRoot(t, 'effective-flow-state-elsewhere-');
  const foreign = await handoff(elsewhere, 'S1');
  const own = await handoff(root, 'S1');
  const dotted = `${join(stateDir(root), 'merge-gate')}/../merge-gate/${basename(own.path)}`;
  const items = await remove(root, [
    pairItem('handoff', foreign),
    { kind: 'handoff', path: dotted, digest: own.digest },
    { kind: 'handoff', path: join(stateDir(root), basename(own.path)), digest: own.digest },
  ]);
  assert.deepEqual(
    items.map((item) => [item.result, item.code]),
    Array(3).fill(['kept', 'UNSAFE_TARGET']),
  );
  assert.equal(existsSync(foreign.path), true);
  assert.equal(existsSync(own.path), true);

  const linked = fakeRoot(t, 'effective-flow-state-linked-');
  mkdirSync(join(linked, 'real-state'));
  write(join(linked, 'real-state', `.wisdom-accumulation-S1.tmp.md`), `presence token: ${TOKEN}\n`);
  symlinkSync(join(linked, 'real-state'), stateDir(linked));
  const [item] = await remove(linked, [{ kind: 'wisdom', sessionId: 'S1', token: TOKEN }]);
  assert.equal(item.result, 'kept');
  assert.equal(typeof item.code, 'string');
  assert.equal(existsSync(join(linked, 'real-state', '.wisdom-accumulation-S1.tmp.md')), true);
});

// Invariant: one refused item changes nothing about the results or the removals of the others.
test('delete-temporary treats every item on its own', async (t) => {
  const fixture = async () => {
    const root = fakeRoot(t);
    const sent = await delegation(root);
    const passed = await handoff(root, 'S1');
    write(wisdomPath(root, 'S1'), `presence token: ${TOKEN}\n`);
    write(checkpointPath(root, 'S1'), '{}\n');
    const items = [
      { kind: 'checkpoint', sessionId: 'S1', token: TOKEN },
      pairItem('delegation', sent),
      { kind: 'wisdom', sessionId: 'S1', token: TOKEN },
      pairItem('handoff', passed),
    ];
    return { root, items };
  };
  const alone = await fixture();
  const baseline = results(await remove(alone.root, alone.items));
  assert.deepEqual(baseline, Array(4).fill('removed'));
  for (const refused of [
    { kind: 'wisdom', sessionId: 'S9', token: OTHER_TOKEN },
    { kind: 'handoff', path: join(alone.root, 'x.txt'), digest: DIGEST },
    { kind: 'delegation', path: join(stateDir(alone.root), 'merge-gate', 'x.txt'), digest: DIGEST },
  ]) {
    for (const position of [0, 2, 4]) {
      const together = await fixture();
      const items = [...together.items];
      items.splice(position, 0, refused);
      const outcome = await remove(together.root, items);
      const refusedResult = outcome.splice(position, 1)[0].result;
      assert.notEqual(refusedResult, 'removed');
      assert.deepEqual(results(outcome), baseline, `${refused.kind} at ${position}`);
      assert.deepEqual(relativeFiles(together.root), []);
    }
  }
});

// Invariant: one call removes what proves the rest last: checkpoint, delegation, wisdom file, then
// handoff, and a pair's snapshot before its message, whatever the order of the items.
test('delete-temporary removes in the order that lets proofs outlive their use', async (t) => {
  const root = fakeRoot(t);
  const sent = await delegation(root);
  const passed = await handoff(root, 'S1');
  write(wisdomPath(root, 'S1'), `presence token: ${TOKEN}\n`);
  write(checkpointPath(root, 'S1'), '{}\n');
  const removed = [];
  const targets = new Set([
    checkpointPath(root, 'S1'),
    wisdomPath(root, 'S1'),
    sent.path,
    sent.snapshotPath,
    passed.path,
    passed.snapshotPath,
  ]);
  const fs = {
    // The confirmation of an absence is the only inspection without options.
    lstat: async (file, options) => {
      try {
        return await lstat(file, options);
      } catch (error) {
        if (options === undefined && targets.has(file)) removed.push(file);
        throw error;
      }
    },
  };
  const items = await remove(
    root,
    [
      pairItem('handoff', passed),
      { kind: 'wisdom', sessionId: 'S1', token: TOKEN },
      pairItem('delegation', sent),
      { kind: 'checkpoint', sessionId: 'S1', token: TOKEN },
    ],
    { fs },
  );
  assert.deepEqual(results(items), Array(4).fill('removed'));
  assert.deepEqual(removed, [
    checkpointPath(root, 'S1'),
    sent.snapshotPath,
    sent.path,
    wisdomPath(root, 'S1'),
    passed.snapshotPath,
    passed.path,
  ]);
});

// Invariant: neither operation returns file content, a token, or a name it did not validate.
test('no result of either operation contains file content, a token or an unvalidated name', async (t) => {
  const root = fakeRoot(t);
  const secret = 'SECRET-CONTENT-OF-THE-WISDOM-FILE';
  const hostile = 'SECRET-HOSTILE-FILE-NAME';
  const passed = await handoff(root, 'S1');
  write(wisdomPath(root, 'S1'), `${secret}\n- presence token: ${TOKEN}\n- ${OTHER_TOKEN}ff\n`);
  write(checkpointPath(root, 'S1'), `${secret}\n`);
  write(join(stateDir(root), 'merge-gate', hostile), secret);
  age(root);
  const listed = await preview(root);
  const [group] = listed.groups;
  const attempts = [
    JSON.stringify(listed),
    JSON.stringify(
      await remove(root, [
        { kind: 'wisdom', sessionId: 'S1', token: OTHER_TOKEN },
        { kind: 'checkpoint', sessionId: 'S1', token: OTHER_TOKEN },
        { kind: 'handoff', path: join(root, 'x.txt'), digest: DIGEST },
      ]),
    ),
    JSON.stringify(
      await prune(root, [
        { ...confirm(group), files: [{ ...group.files[0], sha256: '0'.repeat(64) }] },
      ]),
    ),
    JSON.stringify(
      await run(root, 'merge-gate delete-temporary', {
        items: [{ kind: 'wisdom', sessionId: '../x', token: TOKEN }],
      }),
    ),
    JSON.stringify(
      await remove(root, [
        { kind: 'checkpoint', sessionId: 'S1', token: TOKEN },
        { kind: 'wisdom', sessionId: 'S1', token: TOKEN },
        pairItem('handoff', passed),
      ]),
    ),
  ];
  for (const text of attempts) {
    for (const forbidden of [secret, hostile, TOKEN, OTHER_TOKEN]) {
      assert.equal(text.includes(forbidden), false, forbidden);
    }
  }
  assert.equal(listed.unexpected.length, 1);
});

test('both operations take at most 64 items', async (t) => {
  const root = fakeRoot(t);
  const wisdomItem = (index) => ({ kind: 'wisdom', sessionId: `S${index}`, token: TOKEN });
  const file = { name: 'x', sha256: '0'.repeat(64) };
  const session = (index) => ({ kind: 'session', id: `S${index}`, files: [file] });
  const many = (count, make) => Array.from({ length: count }, (_, index) => make(index));
  assert.equal((await remove(root, many(64, wisdomItem))).length, 64);
  expectError(
    await run(root, 'merge-gate delete-temporary', { items: many(65, wisdomItem) }),
    'INVALID_INPUT',
  );
  assert.equal((await prune(root, many(64, session))).length, 64);
  expectError(
    await run(root, 'merge-gate prune-temporary', { items: many(65, session) }),
    'INVALID_INPUT',
  );
});

// ---------------------------------------------------------------------------------------------
// Replays of whole runs in the documented call order

// A run that registered, built two handoffs and one delegation, and wrote a checkpoint. The wisdom
// file holds both tokens and the stored delegation response, as the model writes it.
async function startRun(root, sessionId, { checkpoint = true, delegated = true } = {}) {
  write(wisdomPath(root, sessionId), 'gate run\n');
  const presenceToken = expectOk(
    await run(root, 'presence register', {
      sessionId,
      prNumber: 42,
      head: '1'.repeat(40),
      base: 'develop',
    }),
  ).token;
  const recordToken = expectOk(
    await run(root, 'merge-gate run-record append', {
      sessionId,
      schemaVersion: 1,
      event: { type: 'start' },
    }),
  ).token;
  const sent = delegated ? await delegation(root) : null;
  write(
    wisdomPath(root, sessionId),
    [
      `- presence token: ${presenceToken}`,
      `- run-record token: ${recordToken}`,
      ...(sent ? [`- delegation response: ${sent.path} ${sent.digest}`] : []),
      '',
    ].join('\n'),
  );
  if (checkpoint) write(checkpointPath(root, sessionId), '{}\n');
  return {
    sessionId,
    presenceToken,
    recordToken,
    sent,
    handoffs: [await handoff(root, sessionId)],
  };
}

// The caller builds a re-dispatch and removes the superseded handoff.
async function redispatch(root, state) {
  const next = await handoff(root, state.sessionId);
  const [superseded] = state.handoffs.splice(0, 1, next);
  assert.deepEqual(results(await remove(root, [pairItem('handoff', superseded)])), ['removed']);
}

// Phase 6 step 1 of the delegated run: the run record, the marker, then one call.
async function phase6(root, { sessionId, presenceToken, recordToken, sent }) {
  expectOk(await run(root, 'merge-gate run-record delete', { sessionId, token: recordToken }));
  expectOk(await run(root, 'presence release', { sessionId, token: presenceToken }));
  return remove(root, [
    { kind: 'checkpoint', sessionId, token: presenceToken },
    ...(sent ? [pairItem('delegation', sent)] : []),
    { kind: 'wisdom', sessionId, token: presenceToken },
  ]);
}

// The caller's final ending: the state of the wisdom file decides, and the last handoff goes in a
// second call, only once the wisdom file is gone.
async function callerEnding(root, { sessionId, handoffs }, { invalidWisdom = false } = {}) {
  const last = pairItem('handoff', handoffs.at(-1));
  const wisdom = wisdomPath(root, sessionId);
  if (invalidWisdom || !existsSync(wisdom)) return { calls: [await remove(root, [last])] };
  const text = readFileSync(wisdom, 'utf8');
  const token = (label) => new RegExp(`${label} token: ([0-9a-f]{32})`).exec(text)?.[1];
  const presenceToken = token('presence');
  const recordToken = token('run-record');
  if (presenceToken === undefined && recordToken === undefined) return { calls: [], kept: true };
  if (recordToken) {
    expectOk(await run(root, 'merge-gate run-record delete', { sessionId, token: recordToken }));
  }
  if (presenceToken) {
    expectOk(await run(root, 'presence release', { sessionId, token: presenceToken }));
  }
  const proof = presenceToken ?? recordToken;
  const stored = [...text.matchAll(/delegation response: (\S+) (sha256:[0-9a-f]{64})/g)];
  const first = await remove(root, [
    { kind: 'checkpoint', sessionId, token: proof },
    ...stored.map(([, path, digest]) => pairItem('delegation', { path, digest })),
    { kind: 'wisdom', sessionId, token: proof },
  ]);
  const wisdomResult = first.find((item) => item.kind === 'wisdom').result;
  const calls = [first];
  if (wisdomResult === 'removed' || wisdomResult === 'absent')
    calls.push(await remove(root, [last]));
  return { calls };
}

// Invariant: a run that finished leaves none of its files: Phase 6 removes the checkpoint, the
// delegation pair and the wisdom file after the token releases, and the caller the handoffs.
test('replay: a complete run leaves no temporary file', async (t) => {
  const root = fakeRoot(t);
  const state = await startRun(root, 'S1');
  // Wisdom file, checkpoint, marker, run record, one delegation pair, one handoff pair.
  assert.equal(relativeFiles(root).length, 8);
  // The re-dispatch holds two handoff pairs until the superseded one is removed.
  state.handoffs.push(await handoff(root, 'S1'));
  assert.equal(relativeFiles(root).length, 10);
  assert.deepEqual(results(await remove(root, [pairItem('handoff', state.handoffs.shift())])), [
    'removed',
  ]);
  assert.equal(relativeFiles(root).length, 8);

  const done = await phase6(root, state);
  assert.deepEqual(results(done), Array(3).fill('removed'));
  assert.deepEqual(
    relativeFiles(root),
    [
      ...['json', 'txt'].map(
        (extension) => `merge-gate/${basename(state.handoffs[0].path, '.txt')}.${extension}`,
      ),
    ].sort(),
  );
  const ending = await callerEnding(root, state);
  assert.deepEqual(ending.calls.map(results), [['removed']]);
  assert.deepEqual(relativeFiles(root), []);
});

// Invariant: a run the caller ends after `BLOCKED-USER` kept everything in Phase 6; the caller's
// ending removes the whole file set, and the last handoff only after the wisdom file.
test('replay: the caller ends a run after BLOCKED-USER and nothing remains', async (t) => {
  const root = fakeRoot(t);
  const state = await startRun(root, 'S1');
  await redispatch(root, state);
  const before = relativeFiles(root);
  assert.equal(before.length, 8);
  const ending = await callerEnding(root, state);
  assert.deepEqual(ending.calls.map(results), [Array(3).fill('removed'), ['removed']]);
  assert.deepEqual(relativeFiles(root), []);
});

// Invariant: an Entry abort after the registration leaves a marker and a run record; the caller
// removes them with the wisdom file and the last handoff, whatever the return kind.
test('replay: the caller ends a run after an Entry abort that followed the registration', async (t) => {
  const root = fakeRoot(t);
  const state = await startRun(root, 'S1', { checkpoint: false, delegated: false });
  assert.deepEqual(
    relativeFiles(root).filter((file) => !file.startsWith('merge-gate/')),
    [
      '.wisdom-accumulation-S1.tmp.md',
      'merge-gate-presence/S1.json',
      ...relativeFiles(root).filter((file) => file.startsWith('merge-gate-run-records/')),
    ].sort(),
  );
  const ending = await callerEnding(root, state);
  // No checkpoint exists, and an absent file counts as done.
  assert.deepEqual(ending.calls.map(results), [['absent', 'removed'], ['removed']]);
  assert.deepEqual(relativeFiles(root), []);
});

// Invariant: an invalid wisdom file proves nothing, so only the handoff goes.
test('replay: after an invalid wisdom file the caller removes only the handoff', async (t) => {
  const root = fakeRoot(t);
  const state = await startRun(root, 'S1');
  const ending = await callerEnding(root, state, { invalidWisdom: true });
  assert.deepEqual(ending.calls.map(results), [['removed']]);
  assert.equal(existsSync(wisdomPath(root, 'S1')), true);
  assert.equal(existsSync(checkpointPath(root, 'S1')), true);
  assert.equal(existsSync(join(stateDir(root), 'merge-gate-presence', 'S1.json')), true);
  assert.equal(existsSync(state.sent.path), true);
});

// Invariant: with the wisdom file already gone, the caller passes only the last handoff; the
// checkpoint the delegated run could not remove stays for cleanup, which offers it as an orphan.
test('replay: an absent wisdom file leaves its checkpoint to cleanup', async (t) => {
  const root = fakeRoot(t);
  const state = await startRun(root, 'S1');
  // The delegated run released both tokens and removed all but the checkpoint it could not remove.
  const { sessionId, presenceToken, recordToken, sent } = state;
  expectOk(await run(root, 'merge-gate run-record delete', { sessionId, token: recordToken }));
  expectOk(await run(root, 'presence release', { sessionId, token: presenceToken }));
  await remove(root, [
    pairItem('delegation', sent),
    { kind: 'wisdom', sessionId, token: presenceToken },
  ]);
  const ending = await callerEnding(root, state);
  assert.deepEqual(ending.calls.map(results), [['removed']]);
  assert.deepEqual(relativeFiles(root), ['.repair-checkpoint-S1.tmp.json']);
  age(root);
  const { orphans } = await preview(root);
  assert.ok(orphans.some((entry) => entry.id === 'S1' && entry.class === 'orphaned-checkpoint'));
});

// Invariant: while the wisdom file stays, its last handoff stays: it is what attributes the file to
// the merge gate. Removing it in the same step makes the file unattributable.
test('replay: the caller keeps the last handoff while it keeps the wisdom file', async (t) => {
  const root = fakeRoot(t);
  const state = await startRun(root, 'S1');
  write(wisdomPath(root, 'S1'), 'a run that never wrote a token\n');
  unlinkSync(join(stateDir(root), 'merge-gate-presence', 'S1.json'));
  for (const file of relativeFiles(root).filter((name) =>
    name.startsWith('merge-gate-run-records/'),
  )) {
    unlinkSync(join(stateDir(root), file));
  }
  unlinkSync(checkpointPath(root, 'S1'));
  unlinkSync(state.sent.path);
  unlinkSync(state.sent.snapshotPath);
  const ending = await callerEnding(root, state);
  assert.deepEqual([ending.calls, ending.kept], [[], true]);
  age(root);
  const listed = await preview(root);
  assert.deepEqual(
    listed.groups.map((group) => group.id),
    ['S1'],
  );
  assert.equal(listed.unattributedWisdomFiles, 0);

  await remove(root, [pairItem('handoff', state.handoffs.at(-1))]);
  const after = await preview(root);
  assert.deepEqual([after.groups, after.unattributedWisdomFiles], [[], 1]);
});

// ---------------------------------------------------------------------------------------------
// prune-temporary: the remaining evidence, the cap and the removal rules

const snapshotOf = (root) =>
  Object.fromEntries(
    relativeFiles(root).map((file) => {
      const target = join(stateDir(root), file);
      return [file, `${statSync(target).mtimeMs}:${sha256(target)}`];
    }),
  );

const attemptOf = async (root, group, extra) => (await prune(root, [confirm(group, extra)]))[0];

// Invariant: the preview is read-only, and a confirmation removes exactly the confirmed candidates
// that are unchanged, old enough, attributed and not suspended.
test('prune-temporary changes nothing in the preview and removes only the confirmed candidates', async (t) => {
  const root = fakeRoot(t);
  const sent = await delegation(root);
  write(wisdomPath(root, 'ended'), `- presence token: ${TOKEN}\ndelegation ${sent.path}\n`);
  write(checkpointPath(root, 'ended'), '{}\n');
  write(wisdomPath(root, 'also-ended'), `- run-record token: ${OTHER_TOKEN}\n`);
  write(wisdomPath(root, 'young'), `- presence token: ${TOKEN}\n`);
  write(wisdomPath(root, 'broken'), `- presence token: ${TOKEN}\n`);
  write(join(stateDir(root), 'merge-gate-presence', 'broken.json'), '{}\n');
  write(wisdomPath(root, 'stranger'), 'a note of another workflow\n');
  write(join(stateDir(root), 'merge-gate', 'a-stray-file'), 'x');
  age(root);
  const recent = (file) => utimesSync(file, (NOW - HOUR) / 1000, (NOW - HOUR) / 1000);
  recent(wisdomPath(root, 'young'));

  const before = snapshotOf(root);
  const listed = await preview(root);
  assert.deepEqual(snapshotOf(root), before);
  const byId = Object.fromEntries(listed.groups.map((group) => [group.id, group]));
  assert.deepEqual(
    Object.fromEntries(Object.entries(byId).map(([id, group]) => [id, group.class])),
    { ended: 'ended', 'also-ended': 'ended', young: 'ended', broken: 'unknown' },
  );
  assert.equal(listed.unattributedWisdomFiles, 1);

  const stranger = {
    kind: 'session',
    id: 'stranger',
    files: [
      {
        name: basename(wisdomPath(root, 'stranger')),
        sha256: sha256(wisdomPath(root, 'stranger')),
      },
    ],
  };
  const ownedPair = {
    kind: 'pair',
    id: basename(sent.path, '.txt'),
    files: byId.ended.files.slice(1, 3),
  };
  const outcome = await prune(root, [
    confirm(byId.young),
    confirm(byId.broken),
    stranger,
    ownedPair,
    confirm(byId.ended),
  ]);
  assert.deepEqual(
    outcome.map((item) => [item.result, item.reasons?.[0]]),
    [
      ['kept', 'too-young'],
      ['kept', 'presence-marker-invalid'],
      ['kept', 'unattributed'],
      ['kept', 'not-orphaned'],
      ['removed', undefined],
    ],
  );
  assert.deepEqual(
    relativeFiles(root).filter((file) => !file.startsWith('merge-gate-presence/')),
    [
      '.wisdom-accumulation-also-ended.tmp.md',
      '.wisdom-accumulation-broken.tmp.md',
      '.wisdom-accumulation-stranger.tmp.md',
      '.wisdom-accumulation-young.tmp.md',
      'merge-gate/a-stray-file',
    ],
  );
});

// Invariant: a group whose file set or file changed since the preview is not removed.
test('prune-temporary returns changed for a file set that moved since the preview', async (t) => {
  const root = fakeRoot(t);
  write(wisdomPath(root, 'S1'), `- presence token: ${TOKEN}\n`);
  write(checkpointPath(root, 'S1'), '{}\n');
  age(root);
  const [group] = (await preview(root)).groups;
  writeFileSync(checkpointPath(root, 'S1'), '{"later":true}\n');
  utimesSync(checkpointPath(root, 'S1'), OLD / 1000, OLD / 1000);
  assert.equal((await attemptOf(root, group)).result, 'changed');

  const [again] = (await preview(root)).groups;
  const late = await handoff(root, 'S1');
  age(root);
  assert.equal((await attemptOf(root, again)).result, 'changed');

  const [third] = (await preview(root)).groups;
  unlinkSync(checkpointPath(root, 'S1'));
  assert.equal((await attemptOf(root, third)).result, 'changed');
  assert.equal(existsSync(wisdomPath(root, 'S1')), true);
  assert.equal(existsSync(late.path), true);
});

// Invariant: a sign of a suspended run keeps the group until its own pull request is merged or
// closed, whichever sign it is, and a pull request taken from a validated handoff counts.
test('prune-temporary lets a pull request end every textual sign of a suspension', async (t) => {
  const signs = [
    ['wait-unconsumed', 'Wait state: unconsumed'],
    ['capacity-resume', 'Capacity resume: {"cwd":"/x"}'],
    ['pilot-observation-handle', 'observationId=abc'],
    ['pilot-observation-handle', 'generationId=abc'],
    ['legacy-wait-wording', 'host-pr-watch suspended this run'],
    ['wake-result', 'result wake-abc123 recorded'],
    ['pilot-observation-handle', 'handle obs-4711 recorded'],
  ];
  for (const [reason, text] of signs) {
    const root = fakeRoot(t);
    write(wisdomPath(root, 'S1'), `${text}\n`);
    write(join(stateDir(root), 'pr-wake', 'wake-abc123.json'), '{}\n');
    write(join(stateDir(root), 'pilot-observation-handles', 'gen-1', 'obs-4711.json'), '{}\n');
    const passed = await handoff(root, 'S1', 42);
    age(root);
    const [group] = (await preview(root)).groups;
    assert.deepEqual(
      [group.class, group.reasons, group.pullRequest, group.removable],
      ['possibly-suspended', [reason], 42, false],
      text,
    );
    assert.deepEqual((await attemptOf(root, group)).reasons, [reason]);
    for (const [state, because] of [
      ['open', 'pull-request-open'],
      ['unavailable', 'forge-unavailable'],
    ]) {
      const kept = await attemptOf(root, group, { pullRequest: 42, pullRequestState: state });
      assert.deepEqual(
        [kept.result, kept.reasons.includes(because), kept.reasons.includes(reason)],
        ['kept', true, true],
      );
    }
    assert.equal(existsSync(passed.path), true);
    const state = reason === 'wait-unconsumed' ? 'closed' : 'merged';
    assert.equal(
      (await attemptOf(root, group, { pullRequest: 42, pullRequestState: state })).result,
      'removed',
    );
    assert.deepEqual(
      relativeFiles(root).filter((file) => file.startsWith('merge-gate/')),
      [],
    );
    assert.equal(existsSync(wisdomPath(root, 'S1')), false);
  }
});

// Invariant: without a pull request of its own, a suspended group stays whatever a forge says.
test('prune-temporary keeps a suspended group with no pull request of its own', async (t) => {
  const root = fakeRoot(t);
  write(wisdomPath(root, 'S1'), `- presence token: ${TOKEN}\nWait state: unconsumed\n`);
  age(root);
  const [group] = (await preview(root)).groups;
  assert.deepEqual(
    [group.pullRequest, group.reasons],
    [null, ['wait-unconsumed', 'pull-request-unknown']],
  );
  const kept = await attemptOf(root, group, { pullRequest: 42, pullRequestState: 'merged' });
  assert.equal(kept.result, 'kept');
  assert.ok(kept.reasons.includes('pull-request-unknown'));
  assert.equal(existsSync(wisdomPath(root, 'S1')), true);
});

// Invariant: a result of a run that wake results name is a sign only while that result exists.
test('prune-temporary reads a wake result only while it exists', async (t) => {
  const root = fakeRoot(t);
  write(wisdomPath(root, 'S1'), `- presence token: ${TOKEN}\nresult wake-abc123\n`);
  age(root);
  assert.deepEqual((await preview(root)).groups[0].reasons, []);
  write(join(stateDir(root), 'pr-wake', 'wake-abc123.json'), '{}\n');
  age(root);
  assert.deepEqual((await preview(root)).groups[0].reasons, [
    'wake-result',
    'pull-request-unknown',
  ]);
});

// Invariant: only a labelled run token attributes a wisdom file; a bare hexadecimal string never does.
test('prune-temporary attributes a wisdom file by a labelled token only', async (t) => {
  const root = fakeRoot(t);
  write(wisdomPath(root, 'presence'), `- presence token: ${TOKEN}\n`);
  write(wisdomPath(root, 'record'), `Run-record token = ${OTHER_TOKEN}\n`);
  write(wisdomPath(root, 'bare'), `a hash ${TOKEN}\n`);
  write(wisdomPath(root, 'label-only'), 'presence token: none yet\n');
  write(wisdomPath(root, 'short'), `presence token: ${TOKEN.slice(1)}\n`);
  write(wisdomPath(root, 'prefixed'), `compresence token: ${TOKEN}\n`);
  age(root);
  const listed = await preview(root);
  assert.deepEqual(listed.groups.map((group) => group.id).sort(), ['presence', 'record']);
  assert.equal(listed.unattributedWisdomFiles, 4);
  const bare = {
    kind: 'session',
    id: 'bare',
    files: [{ name: basename(wisdomPath(root, 'bare')), sha256: sha256(wisdomPath(root, 'bare')) }],
  };
  assert.deepEqual((await prune(root, [bare]))[0].reasons, ['unattributed']);
  assert.equal(existsSync(wisdomPath(root, 'bare')), true);
});

// Invariant: a record that cannot be validated keeps its session, and so does an invalid
// command-run record that names it.
test('prune-temporary keeps a group whose marker, run record or command-run record is invalid', async (t) => {
  const cases = [
    ['presence-marker-invalid', join('merge-gate-presence', 'S1.json')],
    ['run-record-invalid', join('merge-gate-run-records', 'S1.json')],
    [
      'command-run-invalid',
      join('command-runs', `build-${'1'.repeat(16)}.json`),
      '{"sessionId":"S1"}\n',
    ],
  ];
  for (const [reason, file, content = '{}\n'] of cases) {
    const root = fakeRoot(t);
    write(wisdomPath(root, 'S1'), `- presence token: ${TOKEN}\n`);
    write(join(stateDir(root), file), content);
    age(root);
    const [group] = (await preview(root)).groups;
    assert.deepEqual([group.class, group.removable], ['unknown', false]);
    assert.ok(group.reasons.includes(reason), `${reason}: ${group.reasons}`);
    const kept = await attemptOf(root, group, { pullRequest: 42, pullRequestState: 'merged' });
    assert.equal(kept.result, 'kept');
    assert.ok(kept.reasons.includes(reason));
    assert.equal(existsSync(wisdomPath(root, 'S1')), true);
    assert.equal(existsSync(join(stateDir(root), file)), true);
  }
});

// Invariant: a young run record keeps a group like a young marker does, however old the wisdom file.
test('prune-temporary counts the age of the run record', async (t) => {
  const root = fakeRoot(t);
  write(wisdomPath(root, 'S1'), 'gate run\n');
  const { token } = expectOk(
    await run(root, 'merge-gate run-record append', {
      sessionId: 'S1',
      schemaVersion: 1,
      event: { type: 'start' },
    }),
  );
  expectOk(
    await run(root, 'merge-gate run-record append', {
      sessionId: 'S1',
      schemaVersion: 1,
      token,
      event: {
        type: 'wait',
        disposition: 'suspend',
        kind: 'checks',
        round: 1,
        pending: ['ci'],
        pullRequest: 42,
      },
    }),
  );
  age(root);
  const record = join(stateDir(root), 'merge-gate-run-records', 'S1.json');
  utimesSync(record, NOW / 1000, NOW / 1000);
  const [group] = (await preview(root)).groups;
  assert.deepEqual([group.runRecord, group.ageSeconds], [true, 0]);
  const kept = await attemptOf(root, group, { pullRequest: 42, pullRequestState: 'merged' });
  assert.deepEqual([kept.result, kept.reasons], ['kept', ['too-young']]);
});

// Invariant: the preview lists at most 64 entries, never half a group; the scan that attributes
// files to wisdom files is not capped, and neither is the count of unattributed ones.
test('prune-temporary caps the preview without splitting a group or capping the scan', async (t) => {
  const root = fakeRoot(t);
  const names = Array.from({ length: 66 }, (_, index) => `g${String(index).padStart(2, '0')}`);
  for (const id of names) {
    write(wisdomPath(root, id), `- presence token: ${TOKEN}\n`);
    write(checkpointPath(root, id), '{}\n');
    await handoff(root, id);
  }
  // Sorts behind the 64 listed groups, and alone names this delegation pair.
  const sent = await delegation(root);
  write(wisdomPath(root, 'zz-last'), `- presence token: ${TOKEN}\ndelegation ${sent.path}\n`);
  for (let index = 0; index < 70; index += 1) write(wisdomPath(root, `note${index}`), 'x\n');
  age(root);
  const listed = await preview(root);
  assert.equal(listed.groups.length + listed.orphans.length, 64);
  assert.equal(listed.truncated, true);
  assert.deepEqual(listed.orphans, []);
  assert.ok(
    listed.groups.every((group) => group.files.length === 4),
    'whole groups only',
  );
  assert.equal(listed.unattributedWisdomFiles, 70);
  assert.equal(existsSync(sent.path), true);
});

// Invariant: once a group is removed with its wisdom file, its marker and run record, which wait
// for that file to disappear, are accepted by their own prune operations.
test('presence prune and run-record prune accept the leftovers of a removed group', async (t) => {
  const root = fakeRoot(t);
  write(wisdomPath(root, 'S1'), 'gate run\n');
  expectOk(
    await run(root, 'presence register', {
      sessionId: 'S1',
      prNumber: 42,
      head: '1'.repeat(40),
      base: 'develop',
    }),
  );
  expectOk(
    await run(root, 'merge-gate run-record append', {
      sessionId: 'S1',
      schemaVersion: 1,
      event: { type: 'start' },
    }),
  );
  age(root);
  const [group] = (await preview(root)).groups;
  assert.deepEqual([group.marker, group.runRecord, group.pullRequest], [true, true, 42]);
  assert.deepEqual(
    results(expectOk(await run(root, 'merge-gate run-record prune', {})).items),
    [],
    'a record whose wisdom file exists is not offered',
  );
  assert.equal(
    (await attemptOf(root, group, { pullRequest: 42, pullRequestState: 'merged' })).result,
    'removed',
  );
  const offered = expectOk(await run(root, 'merge-gate run-record prune', {})).items;
  assert.deepEqual(
    offered.map((item) => item.sessionId),
    ['S1'],
  );
  assert.deepEqual(
    results(expectOk(await run(root, 'presence prune', { sessionIds: ['S1'] })).items),
    ['removed'],
  );
  assert.deepEqual(
    results(expectOk(await run(root, 'merge-gate run-record prune', { items: offered })).items),
    ['removed'],
  );
  assert.deepEqual(relativeFiles(root), []);
});

// ---------------------------------------------------------------------------------------------
// prune-temporary: changes during the guard, unreadable handle directories, the keep reasons

const filesAndDigests = (root) => {
  const entries = relativeFiles(root).map((file) => [file, sha256(join(stateDir(root), file))]);
  return JSON.stringify(entries);
};

// Invariant: a group whose files, marker or run record change while the guard asks Git is judged
// changed, and nothing of it is removed.
test('prune-temporary returns changed for a group that changes during the guard call', async (t) => {
  const appendTo = (file) => writeFileSync(file, `${readFileSync(file, 'utf8')}more\n`);
  const cases = [
    ['wisdom file appended', (root) => () => appendTo(wisdomPath(root, 'S1'))],
    ['checkpoint swapped', (root) => () => swap(checkpointPath(root, 'S1'))],
    [
      'marker created',
      (root) => () => write(join(stateDir(root), 'merge-gate-presence', 'S1.json'), '{}\n'),
    ],
  ];
  for (const [label, rewrite] of cases) {
    const root = fakeRoot(t);
    write(wisdomPath(root, 'S1'), `- presence token: ${TOKEN}\n`);
    write(checkpointPath(root, 'S1'), '{}\n');
    age(root);
    const [group] = (await preview(root)).groups;
    assert.equal(group.class, 'ended', label);
    const runner = rewriteOnce(root, rewrite(root));
    const envelope = await run(
      root,
      'merge-gate prune-temporary',
      { items: [confirm(group)] },
      { runner },
    );
    assert.deepEqual(
      expectOk(envelope).items,
      [{ kind: 'session', id: 'S1', result: 'changed' }],
      label,
    );
    assert.equal(existsSync(wisdomPath(root, 'S1')), true, label);
    assert.equal(existsSync(checkpointPath(root, 'S1')), true, label);
  }
});

test('prune-temporary returns changed for an ended pull request whose marker or record changes', async (t) => {
  for (const changed of ['marker', 'run record']) {
    const root = fakeRoot(t);
    write(wisdomPath(root, 'S1'), 'gate run\n');
    expectOk(
      await run(root, 'presence register', {
        sessionId: 'S1',
        prNumber: 42,
        head: '1'.repeat(40),
        base: 'develop',
      }),
    );
    expectOk(
      await run(root, 'merge-gate run-record append', {
        sessionId: 'S1',
        schemaVersion: 1,
        event: { type: 'start' },
      }),
    );
    age(root);
    const [group] = (await preview(root)).groups;
    assert.equal(group.class, 'possibly-suspended');
    const file = join(
      stateDir(root),
      changed === 'marker' ? 'merge-gate-presence' : 'merge-gate-run-records',
      'S1.json',
    );
    const runner = rewriteOnce(root, () => swap(file));
    const envelope = await run(
      root,
      'merge-gate prune-temporary',
      { items: [confirm(group, { pullRequest: 42, pullRequestState: 'merged' })] },
      { runner },
    );
    assert.deepEqual(
      expectOk(envelope).items,
      [{ kind: 'session', id: 'S1', result: 'changed' }],
      changed,
    );
    for (const kept of [file, wisdomPath(root, 'S1')])
      assert.equal(existsSync(kept), true, changed);
  }
});

// Invariant: a pilot handle directory the scan cannot read keeps every group, since any wisdom
// file may name a handle in it; a symlink counts as unreadable, a plain file as no handles.
test('prune-temporary keeps a group while a pilot handle directory cannot be read', async (t) => {
  const handles = 'pilot-observation-handles';
  const denied = (method, target) => ({
    [method]: async (file, ...rest) => {
      if (file === target) throw Object.assign(new Error('denied'), { code: 'EACCES' });
      return (method === 'lstat' ? lstat : readdirAsync)(file, ...rest);
    },
  });
  const cases = [
    ['lstat of the root', (root) => denied('lstat', join(stateDir(root), handles)), 'unknown'],
    ['readdir of the root', (root) => denied('readdir', join(stateDir(root), handles)), 'unknown'],
    [
      'lstat of a generation',
      (root) => denied('lstat', join(stateDir(root), handles, 'gen-1')),
      'unknown',
    ],
    [
      'readdir of a generation',
      (root) => denied('readdir', join(stateDir(root), handles, 'gen-1')),
      'unknown',
    ],
    [
      'symlinked root',
      (root) => {
        rmSync(join(stateDir(root), handles), { recursive: true });
        mkdirSync(join(root, 'elsewhere', 'gen-1'), { recursive: true });
        symlinkSync(join(root, 'elsewhere'), join(stateDir(root), handles));
      },
      'unknown',
    ],
    [
      'symlinked generation',
      (root) => {
        rmSync(join(stateDir(root), handles, 'gen-1'), { recursive: true });
        mkdirSync(join(root, 'elsewhere'));
        symlinkSync(join(root, 'elsewhere'), join(stateDir(root), handles, 'gen-1'));
      },
      'unknown',
    ],
    [
      'plain file as root',
      (root) => {
        rmSync(join(stateDir(root), handles), { recursive: true });
        write(join(stateDir(root), handles), 'x\n');
      },
      'ended',
    ],
    [
      'plain file as generation',
      (root) => {
        rmSync(join(stateDir(root), handles, 'gen-1'), { recursive: true });
        write(join(stateDir(root), handles, 'gen-1'), 'x\n');
      },
      'ended',
    ],
  ];
  for (const [label, arrange, expected] of cases) {
    const root = fakeRoot(t);
    write(wisdomPath(root, 'S1'), `- presence token: ${TOKEN}\n`);
    write(join(stateDir(root), handles, 'gen-1', 'obs-4711.json'), '{}\n');
    age(root);
    const outcome = arrange(root);
    const deps = outcome && !outcome.then && typeof outcome === 'object' ? { fs: outcome } : {};
    const listed = expectOk(await run(root, 'merge-gate prune-temporary', {}, deps));
    const [group] = listed.groups;
    assert.equal(group.class, expected, label);
    assert.deepEqual(
      group.reasons,
      expected === 'unknown' ? ['pilot-observation-handle'] : [],
      label,
    );
    if (expected === 'unknown') {
      const confirmed = await run(
        root,
        'merge-gate prune-temporary',
        { items: [confirm(group)] },
        deps,
      );
      assert.deepEqual(expectOk(confirmed).items[0].reasons, ['pilot-observation-handle'], label);
      assert.equal(existsSync(wisdomPath(root, 'S1')), true, label);
    }
  }
});

// Invariant: every keep reason survives a confirmation: a group or orphan that is unknown,
// contradictory or unreadable loses no file to a prune that passes it as confirmed.
test('prune-temporary keeps the files behind each reason that makes an entry unremovable', async (t) => {
  const hardlink = (file) => linkSync(file, `${file}.twin`);
  const cases = [
    [
      'pull-request-contradictory',
      'S1',
      async (root) => {
        write(wisdomPath(root, 'S1'), 'gate run\n');
        expectOk(
          await run(root, 'presence register', {
            sessionId: 'S1',
            prNumber: 42,
            head: '1'.repeat(40),
            base: 'develop',
          }),
        );
        const { token } = expectOk(
          await run(root, 'merge-gate run-record append', {
            sessionId: 'S1',
            schemaVersion: 1,
            event: { type: 'start' },
          }),
        );
        expectOk(
          await run(root, 'merge-gate run-record append', {
            sessionId: 'S1',
            schemaVersion: 1,
            token,
            event: {
              type: 'wait',
              disposition: 'suspend',
              kind: 'checks',
              round: 1,
              pending: ['ci'],
              pullRequest: 43,
            },
          }),
        );
      },
      { pullRequest: 42, pullRequestState: 'merged' },
    ],
    [
      'wisdom-path-foreign',
      null,
      async (root) => {
        const foreign = buildHandoff(
          {
            cwd: root,
            lines: [
              'PR: 42',
              'Provider: github',
              'Run state: relayed',
              'Observer-only re-entry: no',
              'Issue references digest: none',
              `Wisdom file: ${join('/other-root', '.effective-flow', '.wisdom-accumulation-S1.tmp.md')}`,
              'Language context: source=en; documentation.user=en; documentation.technical=en; workflow=en; forge=en; git=en',
              'Skill root: /skills/effective-flow',
              `Execution root: ${root}`,
              `RUNTIME_STATE_ROOT: ${root}`,
            ],
          },
          { runner: fakeGit(root).runner, env: {} },
        );
        await foreign;
      },
    ],
    [
      'named-by-wisdom-file',
      null,
      async (root) => {
        const passed = await handoff(root, 'S2');
        write(wisdomPath(root, 'S1'), `named ${basename(passed.path, '.txt')}\n`);
      },
    ],
    [
      'wisdom-multiply-linked',
      'S1',
      async (root) => {
        write(wisdomPath(root, 'S1'), `- presence token: ${TOKEN}\n`);
        hardlink(wisdomPath(root, 'S1'));
      },
    ],
    [
      'pair-invalid',
      'S1',
      async (root) => {
        const passed = await handoff(root, 'S1');
        write(
          wisdomPath(root, 'S1'),
          `- presence token: ${TOKEN}\nnamed ${basename(passed.path, '.txt')}\n`,
        );
        writeFileSync(passed.snapshotPath, '{"broken":true}\n');
      },
    ],
    [
      'pair-unreadable',
      'S1',
      async (root) => {
        const passed = await handoff(root, 'S1');
        write(
          wisdomPath(root, 'S1'),
          `- presence token: ${TOKEN}\nnamed ${basename(passed.path, '.txt')}\n`,
        );
        hardlink(passed.snapshotPath);
      },
    ],
    [
      'checkpoint-unreadable',
      'S1',
      async (root) => {
        write(wisdomPath(root, 'S1'), `- presence token: ${TOKEN}\n`);
        write(checkpointPath(root, 'S1'), '{}\n');
        hardlink(checkpointPath(root, 'S1'));
      },
    ],
  ];
  for (const [reason, groupId, arrange, extra] of cases) {
    const root = fakeRoot(t);
    await arrange(root);
    age(root);
    const listed = await preview(root);
    const entries = [...listed.groups, ...listed.orphans];
    const entry = groupId ? entries.find((candidate) => candidate.id === groupId) : entries[0];
    assert.ok(entry, reason);
    assert.ok(entry.reasons.includes(reason), `${reason}: ${entry.reasons}`);
    assert.equal(entry.removable, false, reason);
    const before = filesAndDigests(root);
    const [item] = await prune(root, [confirm(entry, entry.kind === 'session' ? extra : {})]);
    assert.equal(item.result, 'kept', reason);
    assert.ok(item.reasons.includes(reason), `${reason}: ${item.reasons}`);
    assert.equal(filesAndDigests(root), before, reason);
  }
});

// Invariant: more than 64 kept entries never hide the one that can be removed now, nor the one that
// waits for a pull request.
test('prune-temporary lists a removable entry behind more than 64 kept ones', async (t) => {
  const root = fakeRoot(t);
  for (let index = 0; index < 70; index += 1) {
    write(
      wisdomPath(root, `a${String(index).padStart(2, '0')}`),
      `- presence token: ${TOKEN}\nWait state: unconsumed\n`,
    );
  }
  write(wisdomPath(root, 'b-waiting'), `- presence token: ${TOKEN}\nWait state: unconsumed\n`);
  await handoff(root, 'b-waiting', 42);
  write(wisdomPath(root, 'zz-ended'), `- presence token: ${TOKEN}\n`);
  age(root);
  const listed = await preview(root);
  assert.equal(listed.truncated, true);
  assert.equal(listed.groups.length, 64);
  const byId = Object.fromEntries(listed.groups.map((group) => [group.id, group]));
  assert.equal(byId['zz-ended'].removable, true);
  assert.equal(byId['b-waiting'].pullRequest, 42);
  assert.equal(byId['b-waiting'].class, 'possibly-suspended');
  assert.deepEqual(await prune(root, [confirm(byId['zz-ended'])]), [
    { kind: 'session', id: 'zz-ended', result: 'removed' },
  ]);
});
