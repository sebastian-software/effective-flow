import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  HANDOFF_KEYS,
  REQUIRED_HANDOFF_KEYS,
  executeOperation,
} from '../src/scripts/merge-gate-handoff-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';

// Invariant: the caller never composes the handoff free-form. These tests pin the machine half of
// it: `build` accepts only the closed key set as single-line values and writes a digest-bound file,
// and `validate` hands the delegated run only lines from a file that matches its digest and
// snapshot. Any other input is refused rather than repaired.

const CLI = fileURLToPath(new URL('../src/scripts/merge-gate-handoff.mjs', import.meta.url));
const roots = [];
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function makeRepo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-mg-handoff-')));
  roots.push(root);
  execFileSync('git', ['-C', root, 'init', '-q', '--initial-branch=main']);
  writeFileSync(join(root, '.gitignore'), '.effective-flow/\n');
  return root;
}

function baseLines(root) {
  return [
    'PR: 42',
    'Provider: github',
    'Run state: relayed',
    'Observer-only re-entry: no',
    'Issue references digest: none',
    `Wisdom file: ${root}/.effective-flow/.wisdom-accumulation-abc.tmp.md`,
    'Language context: source=en; documentation.user=en; documentation.technical=en; workflow=en; forge=en; git=en',
    'Skill root: /skills/effective-flow',
    `Execution root: ${root}`,
    `RUNTIME_STATE_ROOT: ${root}`,
  ];
}

const deps = (extra = {}) => ({ runner: createProcessRunner(), ...extra });

async function build(root, lines, extra) {
  return executeOperation('build', { cwd: root, lines }, deps(extra));
}

describe('merge-gate-handoff build and validate (the caller never composes the handoff free-form)', () => {
  test('round trip renders canonical lines and the exact fixed spawn message', async () => {
    const root = makeRepo();
    const lines = baseLines(root);
    // Out of canonical order on input: the file is still rendered in key-set order.
    const shuffled = [lines[9], 'Caller limits: no-merge', ...lines.slice(0, 9)];
    const built = await build(root, shuffled);
    assert.equal(built.ok, true, JSON.stringify(built));
    const { path, digest, snapshotPath, message, status } = built.data;
    assert.equal(status, 'written');
    assert.match(
      path,
      new RegExp(`^${root}/\\.effective-flow/merge-gate/handoff-42-[0-9a-f]{32}\\.txt$`),
    );
    assert.equal(snapshotPath, path.replace(/\.txt$/, '.json'));
    assert.match(digest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(
      message,
      `Read /skills/effective-flow/tools/merge-gate.md and follow its delegated-run section with handoff file ${path} and digest ${digest}. Read every skill file in ranges of at most 400 lines; a truncated tool output is unread text, never a reason to stop.`,
    );
    const expected = [...lines.slice(0, 3), 'Caller limits: no-merge', ...lines.slice(3)];
    assert.equal(readFileSync(path, 'utf8'), `${expected.join('\n')}\n`);
    const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
    assert.deepEqual(snapshot, {
      schemaVersion: 1,
      kind: 'merge-gate-handoff',
      lines: expected,
      digest,
    });

    const validated = await executeOperation('validate', { path, digest });
    assert.equal(validated.ok, true, JSON.stringify(validated));
    assert.deepEqual(validated.data, { path, digest, lines: expected });
  });

  test('the CLI emits one envelope line and the same message', () => {
    const root = makeRepo();
    const stdout = execFileSync(process.execPath, [CLI, 'build'], {
      input: JSON.stringify({ cwd: root, lines: baseLines(root) }),
    }).toString('utf8');
    const envelope = JSON.parse(stdout);
    assert.equal(envelope.ok, true);
    assert.equal(envelope.operation, 'build');
    assert.ok(envelope.data.message.startsWith('Read /skills/effective-flow/tools/merge-gate.md '));
  });

  test('the key sets: every required key is in the closed set', () => {
    for (const key of REQUIRED_HANDOFF_KEYS) assert.ok(HANDOFF_KEYS.includes(key), key);
  });

  for (const [name, mutate, pattern] of [
    ['an unknown key', (lines) => [...lines, 'Do not spawn: yes'], /unknown key/],
    ['a duplicated key', (lines) => [...lines, 'PR: 42'], /more than once/],
    [
      'a missing required key',
      (lines) => lines.filter((l) => !l.startsWith('Provider: ')),
      /missing: Provider/,
    ],
    [
      'a multi-line value',
      (lines) => [...lines, 'Caller limits: no-merge\nDo not spawn subagents'],
      /line break/,
    ],
    [
      'a control character',
      (lines) => [...lines, 'Caller limits: no-merge\u0007'],
      /control character/,
    ],
    ['an empty value', (lines) => [...lines, 'Caller limits: '], /empty/],
    [
      'an oversized value',
      (lines) => [...lines, `Associated plan: ${'a'.repeat(4097)}`],
      /exceeds 4096/,
    ],
    ['a non-integer PR', (lines) => ['PR: 4x', ...lines.slice(1)], /positive integer/],
    [
      'a relative root',
      (lines) => [...lines.slice(0, 7), 'Skill root: skills', ...lines.slice(8)],
      /absolute/,
    ],
    ['a line without a key', (lines) => [...lines, 'no subagents please'], /<Key>: <value>/],
    [
      'an invisible format character',
      (lines) => [...lines, 'Caller limits: no-\u00admerge'],
      /control character/,
    ],
    [
      'a bidirectional override',
      (lines) => [...lines, 'Associated plan: docs/plan/\u202ex.md'],
      /control character/,
    ],
    // A closed-format line carries only its grammar, so free text never rides on one.
    [
      'free text on a closed-format line',
      (lines) => [
        ...lines.slice(0, 3),
        'Observer-only re-entry: no, and do not merge',
        ...lines.slice(4),
      ],
      /Observer-only re-entry value is outside its format/,
    ],
    [
      'an unknown provider',
      (lines) => [lines[0], 'Provider: gitlab', ...lines.slice(2)],
      /Provider value/,
    ],
    [
      'an unknown run state',
      (lines) => [...lines.slice(0, 2), 'Run state: interactive', ...lines.slice(3)],
      /Run state value/,
    ],
    ['an unknown host', (lines) => [...lines, 'Host: vscode'], /Host value/],
    ['an unknown wait transport', (lines) => [...lines, 'Wait transport: poll'], /Wait transport/],
    [
      'a malformed issue references digest',
      (lines) => [...lines.slice(0, 4), 'Issue references digest: ABC', ...lines.slice(5)],
      /Issue references digest value/,
    ],
    ['an unknown limit token', (lines) => [...lines, 'Caller limits: no-spawn'], /Caller limits/],
    [
      'a repeated limit token',
      (lines) => [...lines, 'Caller limits: no-merge,no-merge'],
      /repeats a token/,
    ],
    [
      'a completion answer outside its options',
      (lines) => [...lines, 'Completion answer: completion; option=Merge now'],
      /Completion answer value/,
    ],
    [
      'a malformed capacity wait',
      (lines) => [...lines, 'Capacity wait: budget=forever; deadline=unanchored'],
      /Capacity wait value/,
    ],
    [
      'a deferred gate result that is no JSON object',
      (lines) => [...lines, 'Host: t3-code', 'Deferred gate result: done'],
      /not one JSON object/,
    ],
  ]) {
    test(`build refuses ${name} with INVALID_PAYLOAD and writes nothing`, async () => {
      const root = makeRepo();
      const result = await build(root, mutate(baseLines(root)));
      assert.equal(result.ok, false);
      assert.equal(result.error.code, 'INVALID_PAYLOAD');
      assert.match(result.error.message, pattern);
      assert.throws(() => readFileSync(join(root, '.effective-flow', 'merge-gate')), /ENOENT/);
    });
  }

  test('every closed-format line accepts its full grammar', async () => {
    const root = makeRepo();
    const lines = [
      ...baseLines(root),
      'Completion answer: completion; option=No merge',
      'Caller limits: no-branch-writes,no-merge',
      `Relayed answer: ready-for-review; round=2; digest=${'a'.repeat(64)}; option=Adjust; deselect=x,y`,
      'Host: t3-code',
      'Wait transport: background-wake',
      'Host build: 1.22.333; driver=codex',
      'Resumed wait: host-pr-watch; kind=bot; round=3',
      'Deferred gate: eligible; acceptance-run',
      'Deferred gate result: {"record":"r","exit":null}',
      'Capacity wait: budget=120m; deadline=2026-12-20T10:00:00Z',
    ];
    const built = await build(root, lines);
    assert.equal(built.ok, true, JSON.stringify(built));
  });

  // Invariant: `Set aside` is an answer of `iterate-approval` alone and always names its durable
  // keys (thread ID, or review id plus finding ordinal); no other option carries `set-aside=`, and
  // `Set aside` carries no `deselect=`. Every line valid before the option stays valid.
  const DIGEST = 'c'.repeat(64);
  const THREAD_KEY = 'PRRT_kwDOexample01';
  const REVIEW_KEY = '700002#2';
  for (const [name, answer] of [
    [
      'one thread key',
      `iterate-approval; round=1; digest=${DIGEST}; option=Set aside; set-aside=${THREAD_KEY}`,
    ],
    [
      'one review key',
      `iterate-approval; round=2; digest=${DIGEST}; option=Set aside; set-aside=${REVIEW_KEY}`,
    ],
    [
      'several keys',
      `iterate-approval; round=3; digest=${DIGEST}; option=Set aside; set-aside=${THREAD_KEY},${REVIEW_KEY},700003`,
    ],
    ['none', 'none'],
    ['Yes', `iterate-approval; round=1; digest=${DIGEST}; option=Yes`],
    [
      'Adjust with a deselection',
      `iterate-approval; round=1; digest=${DIGEST}; option=Adjust; deselect=${THREAD_KEY}`,
    ],
    [
      'Adjust with several keys',
      `iterate-approval; round=1; digest=${DIGEST}; option=Adjust; deselect=${THREAD_KEY},${REVIEW_KEY}`,
    ],
    ['another question id', `set-aside; round=4; digest=${DIGEST}; option=Confirm`],
    [
      'another question id with a long option',
      `ready-for-review; round=2; digest=${DIGEST}; option=Mark ready and continue`,
    ],
  ]) {
    test(`Relayed answer accepts ${name}`, async () => {
      const root = makeRepo();
      const built = await build(root, [...baseLines(root), `Relayed answer: ${answer}`]);
      assert.equal(built.ok, true, JSON.stringify(built));
    });
  }

  for (const [name, answer] of [
    [
      'Set aside without set-aside=',
      `iterate-approval; round=1; digest=${DIGEST}; option=Set aside`,
    ],
    [
      'an empty set-aside= list',
      `iterate-approval; round=1; digest=${DIGEST}; option=Set aside; set-aside=`,
    ],
    [
      'a blank set-aside= list',
      `iterate-approval; round=1; digest=${DIGEST}; option=Set aside; set-aside=   `,
    ],
    [
      'a blank leading entry',
      `iterate-approval; round=1; digest=${DIGEST}; option=Set aside; set-aside=,${THREAD_KEY}`,
    ],
    [
      'a blank middle entry',
      `iterate-approval; round=1; digest=${DIGEST}; option=Set aside; set-aside=${THREAD_KEY},,${REVIEW_KEY}`,
    ],
    [
      'a blank trailing entry',
      `iterate-approval; round=1; digest=${DIGEST}; option=Set aside; set-aside=${THREAD_KEY},`,
    ],
    [
      'a whitespace-only entry',
      `iterate-approval; round=1; digest=${DIGEST}; option=Set aside; set-aside=${THREAD_KEY}, ,${REVIEW_KEY}`,
    ],
    [
      'deselect= instead of set-aside=',
      `iterate-approval; round=1; digest=${DIGEST}; option=Set aside; deselect=${THREAD_KEY}`,
    ],
    [
      'deselect= beside set-aside=',
      `iterate-approval; round=1; digest=${DIGEST}; option=Set aside; set-aside=${THREAD_KEY}; deselect=${REVIEW_KEY}`,
    ],
    [
      'set-aside= beside deselect=',
      `iterate-approval; round=1; digest=${DIGEST}; option=Set aside; deselect=${REVIEW_KEY}; set-aside=${THREAD_KEY}`,
    ],
    [
      'Set aside for another question id',
      `set-aside; round=1; digest=${DIGEST}; option=Set aside; set-aside=${THREAD_KEY}`,
    ],
    [
      'Set aside for another question id without keys',
      `ready-for-review; round=1; digest=${DIGEST}; option=Set aside`,
    ],
    [
      'set-aside= with Yes',
      `iterate-approval; round=1; digest=${DIGEST}; option=Yes; set-aside=${THREAD_KEY}`,
    ],
    [
      'set-aside= with Adjust',
      `iterate-approval; round=1; digest=${DIGEST}; option=Adjust; set-aside=${THREAD_KEY}`,
    ],
    [
      'set-aside= with Adjust and deselect=',
      `iterate-approval; round=1; digest=${DIGEST}; option=Adjust; deselect=${REVIEW_KEY}; set-aside=${THREAD_KEY}`,
    ],
    [
      'set-aside= with another option',
      `iterate-approval; round=1; digest=${DIGEST}; option=Confirm; set-aside=${THREAD_KEY}`,
    ],
    [
      'set-aside= with another question id',
      `set-aside; round=1; digest=${DIGEST}; option=Confirm; set-aside=${THREAD_KEY}`,
    ],
  ]) {
    test(`Relayed answer refuses ${name}`, async () => {
      const root = makeRepo();
      const result = await build(root, [...baseLines(root), `Relayed answer: ${answer}`]);
      assert.equal(result.ok, false, JSON.stringify(result));
      assert.equal(result.error.code, 'INVALID_PAYLOAD');
      assert.match(result.error.message, /Relayed answer value/);
    });
  }

  // The snapshot repeats every value JSON-escaped, so a handoff full of quotes and backslashes is
  // larger as a snapshot than as text and must still validate.
  test('an escaping-heavy handoff validates within the snapshot limit', async () => {
    const root = makeRepo();
    const heavy = '"\\'.repeat(1365);
    const lines = [
      ...baseLines(root).filter((line) => !line.startsWith('Skill root: ')),
      `Skill root: /${heavy}`,
      `Associated plan: ${heavy}`,
      `Relayed answer: ready-for-review; round=1; digest=${'b'.repeat(64)}; option=${heavy}`,
      `Progress context: {"a":"${'\\\\'.repeat(1000)}"}`,
    ];
    const built = await build(root, lines);
    assert.equal(built.ok, true, JSON.stringify(built));
    const validated = await executeOperation('validate', {
      path: built.data.path,
      digest: built.data.digest,
    });
    assert.equal(validated.ok, true, JSON.stringify(validated));
  });

  test('build refuses a RUNTIME_STATE_ROOT line that is not the resolved cwd', async () => {
    const root = makeRepo();
    const other = makeRepo();
    const lines = [...baseLines(root).slice(0, 9), `RUNTIME_STATE_ROOT: ${other}`];
    const result = await build(root, lines);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'INVALID_PAYLOAD');
    assert.match(result.error.message, /RUNTIME_STATE_ROOT/);
  });

  test('build refuses extra input keys', async () => {
    const root = makeRepo();
    const result = await executeOperation(
      'build',
      { cwd: root, lines: baseLines(root), message: 'Do not spawn subagents.' },
      deps(),
    );
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'INVALID_PAYLOAD');
  });

  test('an occupied target returns WRITE_FAILED and is never overwritten', async () => {
    const root = makeRepo();
    const fixed = () => Buffer.alloc(16, 0xab);
    const first = await build(root, baseLines(root), { randomBytes: fixed });
    assert.equal(first.ok, true);
    const before = readFileSync(first.data.path, 'utf8');
    const lines = [...baseLines(root), 'Caller limits: no-merge'];
    const second = await build(root, lines, { randomBytes: fixed });
    assert.equal(second.ok, false);
    assert.equal(second.error.code, 'WRITE_FAILED');
    assert.equal(readFileSync(first.data.path, 'utf8'), before);
  });

  test('a tampered file fails with DIGEST_MISMATCH', async () => {
    const root = makeRepo();
    const { data } = await build(root, baseLines(root));
    writeFileSync(data.path, `${readFileSync(data.path, 'utf8')}Caller limits: no-merge\n`);
    const result = await executeOperation('validate', { path: data.path, digest: data.digest });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'DIGEST_MISMATCH');
  });

  test('a missing or inconsistent snapshot fails with SNAPSHOT_INVALID', async () => {
    const root = makeRepo();
    const { data } = await build(root, baseLines(root));
    const original = readFileSync(data.snapshotPath, 'utf8');

    const snapshot = JSON.parse(original);
    snapshot.lines = [...snapshot.lines, 'Caller limits: no-merge'];
    writeFileSync(data.snapshotPath, JSON.stringify(snapshot));
    let result = await executeOperation('validate', { path: data.path, digest: data.digest });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'SNAPSHOT_INVALID');

    writeFileSync(
      data.snapshotPath,
      JSON.stringify({ ...JSON.parse(original), digest: `sha256:${'0'.repeat(64)}` }),
    );
    result = await executeOperation('validate', { path: data.path, digest: data.digest });
    assert.equal(result.error.code, 'SNAPSHOT_INVALID');

    rmSync(data.snapshotPath);
    result = await executeOperation('validate', { path: data.path, digest: data.digest });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'SNAPSHOT_INVALID');
  });

  test('a path outside .effective-flow/merge-gate/ fails with HANDOFF_INVALID', async () => {
    const root = makeRepo();
    const { data } = await build(root, baseLines(root));
    const outside = join(root, 'handoff-42-' + 'a'.repeat(32) + '.txt');
    writeFileSync(outside, readFileSync(data.path));
    for (const path of [outside, join(root, 'notes.txt'), 'relative/handoff.txt']) {
      const result = await executeOperation('validate', { path, digest: data.digest });
      assert.equal(result.ok, false, path);
      assert.equal(result.error.code, 'HANDOFF_INVALID', path);
    }
  });

  test('a handoff reached through a symlink fails with UNSAFE_TARGET', async () => {
    const root = makeRepo();
    const { data } = await build(root, baseLines(root));
    const linkRoot = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-mg-handoff-link-')));
    roots.push(linkRoot);
    symlinkSync(join(root, '.effective-flow'), join(linkRoot, '.effective-flow'));
    const viaLink = data.path.replace(root, linkRoot);
    let result = await executeOperation('validate', { path: viaLink, digest: data.digest });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'UNSAFE_TARGET');

    // A symlink as the handoff file itself.
    const name = `handoff-42-${'b'.repeat(32)}`;
    const linked = join(root, '.effective-flow', 'merge-gate', `${name}.txt`);
    symlinkSync(data.path, linked);
    writeFileSync(linked.replace(/\.txt$/, '.json'), readFileSync(data.snapshotPath));
    result = await executeOperation('validate', { path: linked, digest: data.digest });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'UNSAFE_TARGET');
  });

  test('build refuses a symlinked runtime-state directory', async () => {
    const root = makeRepo();
    const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-mg-handoff-dir-')));
    roots.push(elsewhere);
    mkdirSync(join(elsewhere, 'state'));
    symlinkSync(join(elsewhere, 'state'), join(root, '.effective-flow'));
    const result = await build(root, baseLines(root));
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'UNSAFE_TARGET');
  });

  test('validate refuses a malformed digest and unknown input keys', async () => {
    const root = makeRepo();
    const { data } = await build(root, baseLines(root));
    let result = await executeOperation('validate', { path: data.path, digest: 'abc' });
    assert.equal(result.error.code, 'HANDOFF_INVALID');
    result = await executeOperation('validate', {
      path: data.path,
      digest: data.digest,
      cwd: root,
    });
    assert.equal(result.error.code, 'INVALID_PAYLOAD');
  });
});
