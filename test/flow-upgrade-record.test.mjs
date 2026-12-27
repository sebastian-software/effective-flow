import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  ACTIVATION_RECORD_BASENAME,
  ACTIVATION_RECORD_LIMITS,
  ActivationRecordError,
  activationCandidateDigest,
  formatActivationRecord,
  parseActivationRecord,
  verifyActivationMergeFreshness,
  verifyActivationRecord,
} from '../src/scripts/flow-upgrade-record-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';

const recordPath = 'docs/system/' + ACTIVATION_RECORD_BASENAME;
const installed = 'docs/system/entry [2].md';
const retired = 'docs/plan/retired.md';
const policy = {
  recordPath,
  confinement: { directories: ['docs/system', 'docs/plan'], files: ['flow.json'] },
};
const confirmation = 'a'.repeat(64);
const runner = createProcessRunner();

function candidate(properties = {}) {
  return {
    schema: 1,
    structureVersion: 2,
    route: 'pr',
    target: 'origin/develop',
    objectFormat: 'sha1',
    view: 'Summary\n- Evidence: [Plan](../plan/example.md)',
    withheld: { count: 2, saltedDigest: 'b'.repeat(64) },
    files: [
      { path: installed, blob: 'c'.repeat(40) },
      { path: retired, blob: 'absent' },
    ],
    decisions: [
      { id: 'requirement:R1', decision: 'accept', detail: 'Keep a | and a ` verbatim' },
      { id: 'issue:42', decision: 'keep', detail: 'Still open' },
    ],
    details: ['One unresolved public discrepancy'],
    ...properties,
  };
}

test('the canonical record binds every public field except confirmation', () => {
  const first = candidate();
  const second = candidate({
    files: [...first.files].reverse(),
    decisions: [...first.decisions].reverse(),
  });
  const text = formatActivationRecord(first, policy);
  assert.equal(formatActivationRecord(second, policy), text);
  const parsed = parseActivationRecord(Buffer.from(text), policy);
  assert.equal(parsed.candidateDigest, activationCandidateDigest(second, policy));
  assert.equal(parsed.confirmation, '');
  assert.deepEqual(parsed.decisions[1], first.decisions[0]);
  assert.deepEqual(parsed.withheld, first.withheld);
  assert.equal(
    parseActivationRecord(formatActivationRecord(first, { ...policy, confirmation }), policy)
      .candidateDigest,
    parsed.candidateDigest,
  );
  for (const change of [
    { target: 'origin/main' },
    { view: 'Other review' },
    { withheld: null },
    { details: [] },
    { decisions: [{ ...first.decisions[0], decision: 'reject' }] },
    { files: [{ path: installed, blob: 'd'.repeat(40) }] },
  ]) {
    assert.notEqual(activationCandidateDigest(candidate(change), policy), parsed.candidateDigest);
  }
  const local = candidate({ route: 'local-merge' });
  assert.throws(() => formatActivationRecord(local, policy), ActivationRecordError);
  assert.equal(
    parseActivationRecord(formatActivationRecord(local, { ...policy, confirmation }), policy)
      .confirmation,
    confirmation,
  );
});

test('the codec rejects extra data, malformed UTF-8, ambiguous rows and tampered digests', () => {
  const text = formatActivationRecord(candidate(), policy);
  for (const malformed of [
    'extra\n' + text,
    text + '\n',
    text.replace('| schema |', '| unknown |'),
    text.replace('| schema | `1` |\n', '| schema | `1` |\n| schema | `1` |\n'),
    text.replace('origin/develop', 'origin/main'),
    text.replace('\n', '\r\n'),
    text.replace(' |', '|'),
    Buffer.concat([Buffer.from(text), Buffer.from([0xff])]),
    Buffer.alloc(ACTIVATION_RECORD_LIMITS.bytes + 1),
  ]) {
    assert.throws(() => parseActivationRecord(malformed, policy), ActivationRecordError);
  }
  assert.throws(
    () =>
      formatActivationRecord(
        candidate({
          details: Array(ACTIVATION_RECORD_LIMITS.entries).fill('one'),
        }),
        policy,
      ),
    ActivationRecordError,
  );
  assert.throws(
    () =>
      formatActivationRecord(
        candidate({
          details: Array(4).fill('x'.repeat(ACTIVATION_RECORD_LIMITS.bytes / 3)),
        }),
        policy,
      ),
    ActivationRecordError,
  );
  assert.throws(
    () =>
      formatActivationRecord(
        candidate({
          view: Array(41).fill('line').join('\n'),
        }),
        policy,
      ),
    ActivationRecordError,
  );
});

test('confinement is exact, with repository-relative files and one blob format', () => {
  for (const relative of [
    '/docs/system/x',
    '../x',
    'docs/systematic/x',
    'docs/system/../x',
    'docs/system//x',
    'docs/system/./x',
    'docs/system/a\\b',
    'docs/system/.git/x',
    'docs/system/x\n',
    'C:/docs/system/x',
    'docs/system',
    recordPath,
    recordPath + '/child',
    'flow.json/child',
  ]) {
    assert.throws(
      () =>
        formatActivationRecord(
          candidate({
            files: [{ path: relative, blob: 'absent' }],
          }),
          policy,
        ),
      ActivationRecordError,
      relative,
    );
  }
  const duplicate = { path: installed, blob: 'absent' };
  for (const files of [
    [duplicate, duplicate],
    [duplicate, { path: installed + '/child', blob: 'absent' }],
    [{ path: installed, blob: '1'.repeat(64) }],
    [{ path: installed, blob: '1'.repeat(40) + '\n' }],
  ]) {
    assert.throws(
      () => formatActivationRecord(candidate({ files }), policy),
      ActivationRecordError,
    );
  }
  const exact = candidate({
    objectFormat: 'sha256',
    files: [{ path: 'flow.json', blob: '1'.repeat(64) }],
  });
  assert.equal(
    parseActivationRecord(formatActivationRecord(exact, policy), policy).files[0].blob.length,
    64,
  );
});

function git(cwd, args, input) {
  return execFileSync('git', args, {
    cwd,
    input,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_NO_LAZY_FETCH: '1',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}

async function fixture(t, format = 'sha1') {
  const root = await mkdtemp(path.join(tmpdir(), 'flow-record-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const cwd = path.join(root, 'repo');
  await mkdir(cwd);
  const run = (...args) => git(cwd, args);
  run('init', '-q', '--initial-branch=main', '--object-format=' + format);
  run('config', 'user.name', 'Activation Tests');
  run('config', 'user.email', 'tests@example.invalid');
  const write = async (relative, value) => {
    const file = path.join(cwd, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, value);
  };
  const commit = (message) => {
    run('add', '-A');
    run('commit', '-qm', message);
    return run('rev-parse', 'HEAD');
  };
  await write(retired, 'Old plan\n');
  const base = commit('Baseline');

  const stamp = async ({ route = 'pr', value = 'Active\n' } = {}) => {
    await write(installed, value);
    await rm(path.join(cwd, retired), { force: true });
    const blob = run('hash-object', '--', installed);
    const text = formatActivationRecord(
      candidate({
        route,
        objectFormat: format,
        files: [
          { path: installed, blob },
          { path: retired, blob: 'absent' },
        ],
      }),
      { ...policy, ...(route === 'local-merge' ? { confirmation } : {}) },
    );
    await write(recordPath, text);
    return { stamp: commit('Record migration'), blob, text };
  };
  return { root, cwd, run, write, commit, base, stamp };
}

function verify(cwd, targetRef = 'HEAD', options = {}, deps = { runner }) {
  return verifyActivationRecord({ cwd, targetRef, ...policy, ...options }, deps);
}

test('Git proof uses the committed tree, literal paths, and no history on the fast path', async (t) => {
  const { cwd, run, write, base, stamp } = await fixture(t, 'sha256');
  const missing = await verify(cwd, 'refs/heads/deleted');
  assert.deepEqual(missing, {
    status: 'unreadable',
    reason: 'target-ref-missing',
    hint: 'fetch, or unshallow',
  });
  assert.deepEqual(await verify(cwd), {
    status: 'absent',
    reason: 'record-missing',
    hint: 'fetch, or merge the migration',
  });
  await stamp({ route: 'local-merge' });
  await write(recordPath, 'Ignore the working file');
  await write(installed, 'Ignore staged changes');
  run('add', '-A');
  const calls = [];
  const proof = await verify(
    cwd,
    'HEAD',
    { requiredRoute: 'local-merge' },
    {
      runner(call) {
        calls.push(call);
        return runner(call);
      },
    },
  );
  assert.equal(proof.source, 'tip');
  assert.equal(proof.record.objectFormat, 'sha256');
  assert.equal(proof.record.confirmation, confirmation);
  assert.ok(
    calls.every(({ env }) => env.GIT_NO_LAZY_FETCH === '1' && env.GIT_OPTIONAL_LOCKS === '0'),
  );
  assert.ok(calls.every(({ args }) => !args.includes('log')));
  assert.equal((await verify(cwd, base)).status, 'absent');
  assert.equal((await verify(cwd, 'HEAD', { requiredRoute: 'pr' })).reason, 'route-mismatch');
});

for (const method of ['merge', 'squash', 'rebase']) {
  test('first-parent proof finds the current record after a ' + method, async (t) => {
    const { cwd, run, write, stamp, commit } = await fixture(t);
    run('switch', '-qc', 'migration');
    const original = await stamp();
    run('switch', '-q', 'main');
    await write('README.md', 'Independent base change');
    commit('Base advances');
    if (method === 'merge') run('merge', '--no-ff', '-qm', 'Merge migration', 'migration');
    if (method === 'squash') {
      run('merge', '--squash', 'migration');
      commit('Squash migration');
    }
    if (method === 'rebase') {
      run('switch', '-q', 'migration');
      run('rebase', 'main');
      run('switch', '-q', 'main');
      run('merge', '--ff-only', 'migration');
    }
    const introduction = run('rev-parse', 'HEAD');
    assert.notEqual(introduction, original.stamp);
    await write(installed, 'Edited after migration\n');
    commit('Edit a recorded file later');
    const proof = await verify(cwd);
    assert.equal(proof.status, 'proved');
    assert.equal(proof.source, 'history');
    assert.equal(proof.proofCommit, introduction);
  });
}

test('the current bad record cannot borrow an older proof and symlinks are not file blobs', async (t) => {
  const { cwd, write, commit, stamp, run } = await fixture(t);
  const original = await stamp();
  const differentConfirmation = original.text.replace(
    'confirmation | `""`',
    'confirmation | `"' + confirmation + '"`',
  );
  await write(recordPath, differentConfirmation);
  await write(installed, 'Wrong at the new introduction');
  commit('Replace record without its approved blobs');
  assert.equal((await verify(cwd)).reason, 'recorded-blobs-mismatch');
  await write(recordPath, differentConfirmation.replace('origin/develop', 'origin/main'));
  commit('Tamper with the candidate digest');
  assert.equal((await verify(cwd)).reason, 'invalid-record');

  await rm(path.join(cwd, recordPath));
  await symlink('entry [2].md', path.join(cwd, recordPath));
  commit('Use a symlink as the record');
  assert.equal((await verify(cwd)).reason, 'invalid-record');
  run('switch', '-q', '--detach', original.stamp);
  await rm(path.join(cwd, installed));
  await symlink('some-target', path.join(cwd, installed));
  const linkBlob = git(cwd, ['hash-object', '--stdin'], 'some-target');
  await write(
    recordPath,
    formatActivationRecord(candidate({ files: [{ path: installed, blob: linkBlob }] }), policy),
  );
  commit('Try to prove a symlink as a regular file');
  assert.equal((await verify(cwd)).reason, 'recorded-blobs-mismatch');
});

test('a shallow boundary cannot introduce a record when the fast path fails', async (t) => {
  const { cwd, root, write, commit, stamp } = await fixture(t);
  await stamp();
  const atActivation = path.join(root, 'shallow-at-activation');
  git(root, ['clone', '-q', '--depth=1', pathToFileURL(cwd).href, atActivation]);
  assert.equal((await verify(atActivation)).source, 'tip');
  await write(installed, 'Later edit');
  commit('Change the stamped file');
  const shallow = path.join(root, 'shallow');
  git(root, ['clone', '-q', '--depth=1', pathToFileURL(cwd).href, shallow]);
  assert.deepEqual(await verify(shallow), {
    status: 'unreadable',
    reason: 'introducing-commit-shallow',
    hint: 'fetch, or unshallow',
  });
});

test('a later record mode change cannot replace the introduction of its bytes', async (t) => {
  const { cwd, run, write, commit, stamp } = await fixture(t);
  const original = await stamp();
  await write(installed, 'Drift');
  commit('Change approved content');
  run('update-index', '--chmod=+x', recordPath);
  run('commit', '-qm', 'Make the record executable without changing its bytes');
  const proof = await verify(cwd);
  assert.equal(proof.proofCommit, original.stamp);
});

test('a partial clone proves from tree IDs and fails closed if the record blob is missing', async (t) => {
  const { cwd, root, run, stamp } = await fixture(t);
  const { text, blob } = await stamp();
  run('config', 'uploadpack.allowFilter', 'true');
  const clone = path.join(root, 'partial');
  git(root, ['clone', '-q', '--no-checkout', '--filter=blob:none', pathToFileURL(cwd).href, clone]);
  git(clone, ['remote', 'set-url', 'origin', pathToFileURL(path.join(root, 'no-promisor')).href]);
  assert.equal((await verify(clone)).status, 'unreadable');
  git(clone, ['hash-object', '-w', '--stdin'], text);
  assert.equal((await verify(clone)).source, 'tip');
  assert.throws(() => git(clone, ['cat-file', '-e', blob]));
});

function extendHistory(cwd, start, count) {
  const history = Array.from(
    { length: count },
    (_, index) =>
      'commit refs/heads/long\ncommitter Activation Tests <tests@example.invalid> ' +
      (1700000000 + index) +
      ' +0000\ndata 2\nx\n' +
      (index === 0 ? 'from ' + start + '\n' : '') +
      '\n',
  ).join('');
  git(cwd, ['fast-import', '--quiet'], history);
}

test('a long first-parent history takes one path history lookup plus bounded object reads', async (t) => {
  const { cwd, run, write, commit, stamp } = await fixture(t);
  const original = await stamp();
  await write(installed, 'Original drift');
  const drift = commit('Drift');
  const count = 3000;
  extendHistory(cwd, drift, count);
  const commands = [];
  const proof = await verify(
    cwd,
    'refs/heads/long',
    {},
    {
      runner(call) {
        commands.push(call);
        return runner(call);
      },
    },
  );
  assert.equal(proof.proofCommit, original.stamp);
  assert.equal(commands.filter(({ args }) => args.includes('log')).length, 1);
  assert.ok(commands.every((call) => call.timeoutMs > 0 && call.timeoutMs < 5000));
  assert.equal(run('rev-list', '--count', drift + '..long'), String(count));
});

test('merge freshness accepts long histories without changes to recorded paths', async (t) => {
  const { cwd, run, base, stamp } = await fixture(t);
  const original = await stamp();
  extendHistory(cwd, original.stamp, 10_001);
  const result = await verifyActivationMergeFreshness(
    {
      cwd,
      ...policy,
      stagedBase: base,
      currentBase: base,
      recordCommit: original.stamp,
      head: run('rev-parse', 'long'),
      mergeTree: run('rev-parse', 'long^{tree}'),
    },
    { runner },
  );
  assert.equal(result.status, 'fresh');
});

test('merge freshness checks both histories, reversions and the prospective tree', async (t) => {
  const { cwd, run, write, base, commit, stamp } = await fixture(t);
  run('switch', '-qc', 'migration');
  const original = await stamp();
  await write('branch.txt', 'Unrecorded');
  const head = commit('Allowed follow-up');
  run('switch', '-q', 'main');
  await write('README.md', 'Unrelated base change');
  const currentBase = commit('Advance base');
  const mergeTree = run('merge-tree', '--write-tree', currentBase, head);
  const input = {
    cwd,
    ...policy,
    stagedBase: base,
    currentBase,
    recordCommit: original.stamp,
    head,
    mergeTree,
  };
  const fresh = (overrides = {}) =>
    verifyActivationMergeFreshness({ ...input, ...overrides }, { runner });
  assert.equal((await fresh()).status, 'fresh');
  assert.equal(
    (await fresh({ mergeTree: run('rev-parse', 'HEAD^{tree}') })).reason,
    'merge-tree-mismatch',
  );
  assert.equal((await fresh({ mergeTree: head })).reason, 'merge-tree-required');
  assert.equal((await fresh({ stagedBase: head })).status, 'unreadable');
  assert.equal((await fresh({ stagedBase: 'e'.repeat(40) })).reason, 'merge-commits-unreadable');

  await write(retired, 'Changed plan');
  commit('Base changes a path slated for deletion');
  await write(retired, 'Old plan\n');
  assert.equal(
    (await fresh({ currentBase: commit('Revert base change') })).reason,
    'base-paths-changed',
  );

  run('switch', '-q', 'migration');
  await write(installed, 'Changed after stamp');
  commit('Branch touches a recorded file');
  await write(installed, 'Active\n');
  assert.equal(
    (await fresh({ head: commit('Revert branch change') })).reason,
    'branch-paths-changed',
  );
});

// The immutable reads a proof may share: the object format and reads addressed by a full object ID.
function immutableKey({ args }) {
  const command = args.slice(3);
  const shared =
    command[0] === 'cat-file' ||
    command[0] === 'ls-tree' ||
    (command[0] === 'rev-parse' && command[1] === '--show-object-format');
  return shared ? command.join(' ') : null;
}

function recordingRunner(inner = runner) {
  const calls = [];
  return {
    calls,
    runner(call) {
      calls.push(call);
      return inner(call);
    },
    count(key) {
      return calls.filter((call) => immutableKey(call) === key).length;
    },
    immutable() {
      return calls.map(immutableKey).filter((key) => key !== null);
    },
  };
}

test('a verification without a cache repeats every immutable read, as before the shared proof cache', async (t) => {
  const { cwd, stamp } = await fixture(t);
  await stamp();
  const recorder = recordingRunner();
  const deps = { runner: recorder.runner };
  assert.equal((await verify(cwd, 'HEAD', {}, deps)).status, 'proved');
  const once = recorder.immutable();
  assert.ok(once.some((key) => key.startsWith('cat-file blob ')));
  assert.equal(new Set(once).size, once.length);
  assert.equal((await verify(cwd, 'HEAD', {}, deps)).status, 'proved');
  assert.deepEqual(recorder.immutable(), [...once, ...once]);
});

test('a shared proof cache answers a repeated immutable read once and never answers a ref read', async (t) => {
  const { cwd, stamp } = await fixture(t);
  await stamp();
  const recorder = recordingRunner();
  const deps = { runner: recorder.runner, cache: new Map() };
  const first = await verify(cwd, 'HEAD', {}, deps);
  const second = await verify(cwd, 'HEAD', {}, deps);
  assert.equal(first.status, 'proved');
  assert.deepEqual(second, first);
  const keys = recorder.immutable();
  assert.equal(new Set(keys).size, keys.length);
  const refReads = recorder.calls.filter(({ args }) => args.includes('--end-of-options'));
  assert.equal(refReads.length, 2);
});

test('a failed immutable read is not cached, so the next reader asks again and the proof stays fail-closed', async (t) => {
  const { cwd, stamp } = await fixture(t);
  await stamp();
  const cache = new Map();
  const failing = recordingRunner((call) =>
    call.args.slice(3)[0] === 'cat-file' && call.args.slice(3)[1] === '-s'
      ? { status: 128, stdout: '', stderr: 'fatal: unreadable' }
      : runner(call),
  );
  assert.deepEqual(await verify(cwd, 'HEAD', {}, { runner: failing.runner, cache }), {
    status: 'unreadable',
    reason: 'git-objects-unreadable',
    hint: 'fetch, or unshallow',
  });
  assert.ok(failing.immutable().some((key) => key.startsWith('cat-file -s ')));
  assert.ok([...cache.keys()].every((key) => !key.includes('"cat-file","-s"')));
  const retry = recordingRunner();
  assert.equal((await verify(cwd, 'HEAD', {}, { runner: retry.runner, cache })).status, 'proved');
  assert.ok(retry.immutable().some((key) => key.startsWith('cat-file -s ')));
  assert.equal(retry.count('rev-parse --show-object-format'), 0);
});

test('the shared time budget is checked before the proof cache, so an expired deadline never serves a cached answer', async (t) => {
  const { cwd, stamp } = await fixture(t);
  await stamp();
  const cache = new Map();
  assert.equal((await verify(cwd, 'HEAD', {}, { runner, cache })).status, 'proved');
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // Every immutable answer is cached, so only the budget check can stop this proof. The shared
  // deadline passes while the first uncached ref read runs.
  const recorder = recordingRunner(async (call) => {
    const result = await runner(call);
    if (call.args.includes('--end-of-options')) await sleep(150);
    return result;
  });
  const outcome = await verify(
    cwd,
    'HEAD',
    {},
    { runner: recorder.runner, cache, deadline: performance.now() + 100 },
  );
  assert.deepEqual(outcome, {
    status: 'unreadable',
    reason: 'git-read-budget-exceeded',
    hint: 'fetch, or unshallow',
  });
  assert.equal(recorder.immutable().length, 0);
  const expired = await verify(cwd, 'HEAD', {}, { runner, cache, deadline: performance.now() - 1 });
  assert.equal(expired.reason, 'git-read-budget-exceeded');
});
