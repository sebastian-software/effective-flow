import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  approvalDigest,
  executeOperation as executeApproval,
  localApprovalRepositoryId,
  SERIALIZATION_VERSION,
} from '../src/scripts/plan-approval-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import { executeOperation as executeGate } from '../src/scripts/structure-gate-core.mjs';
import {
  HIDDEN_ACTIVATION_ARTIFACT_ID,
  hiddenActivationCandidateDigest,
  readHiddenActivationProof,
  writeHiddenActivation,
} from '../src/scripts/system-state-writer-core.mjs';

const runner = createProcessRunner();
const setup = '.effective-flow/project-setup.md';
const plan = '.effective-flow/plan/open.md';
const adr = '.effective-flow/adr/obsolete.md';
const entry = '.effective-flow/system/index.md';
const journal = '.effective-flow/structure/activation-journal.json';
const lock = '.effective-flow/structure/activation.lock';
const view = 'Migrate the hidden reading layer and retain the open plan.';
const visibility = 'hidden';
const oldSetup =
  '# Setup\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n| visibility | hidden |\n';
const newSetup = `${oldSetup}| structure.version | 2 |\n`;

function digest(content) {
  return createHash('sha256').update(content).digest('hex');
}

async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'flow-hidden-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const runtimeRoot = await realpath(dir);
  const local = (name) => path.join(runtimeRoot, name);
  const read = (name) => readFile(local(name), 'utf8');
  const put = async (name, data) => {
    await mkdir(path.dirname(local(name)), { recursive: true });
    await writeFile(local(name), data);
  };
  execFileSync('git', ['init', '-q', runtimeRoot]);
  await put('.gitignore', '.effective-flow/\n');
  await put(setup, oldSetup);
  await put(plan, 'legacy plan');
  await put(adr, 'obsolete ADR');
  const files = [
    { path: setup, expectedDigest: digest(oldSetup), content: newSetup },
    { path: plan, expectedDigest: digest('legacy plan'), content: 'migrated plan' },
    { path: adr, expectedDigest: digest('obsolete ADR'), content: null },
    { path: entry, expectedDigest: 'absent', content: 'reading layer' },
  ];
  const candidateDigest = hiddenActivationCandidateDigest(files);
  const candidate = { candidateDigest, view, files };
  const approval = approvalDigest({
    kind: 'migration',
    view,
    payload: { version: 2, candidateDigest },
  });
  const receiptSnapshot = {
    kind: 'migration',
    repository: localApprovalRepositoryId(await realpath(local('.git'))),
    artifactId: HIDDEN_ACTIVATION_ARTIFACT_ID,
    serializationVersion: SERIALIZATION_VERSION,
    digest: approval,
    time: '2026-12-16T22:00:00.000Z',
    source: 'interactive',
  };
  // Synthesize the exact return value of the approval helper at its runtime boundary.
  const approvalResult = {
    ok: true,
    data: { state: 'approved', source: 'receipt', digest: approval, receiptSnapshot },
  };
  const verifyApproval = async (operation, input) => {
    assert.equal(operation, 'verify');
    assert.deepEqual(input, {
      kind: 'migration',
      recordPath: HIDDEN_ACTIVATION_ARTIFACT_ID,
      cwd: runtimeRoot,
      hiddenMode: true,
      view,
      payload: { version: 2, candidateDigest },
      includeReceiptSnapshot: true,
    });
    return approvalResult;
  };
  return {
    runtimeRoot,
    candidate,
    approvalResult,
    local,
    read,
    put,
    install: (deps = {}) =>
      writeHiddenActivation({ runtimeRoot, candidate }, { runner, verifyApproval, ...deps }),
    proof: (mode = visibility) =>
      readHiddenActivationProof({ runtimeStateRoot: runtimeRoot, visibility: mode }, { runner }),
  };
}

test('installs only with exact approval and proves from the immutable snapshot after later edits', async (t) => {
  const { candidate, runtimeRoot, approvalResult, install, proof, read, put } = await fixture(t);
  assert.equal(
    hiddenActivationCandidateDigest(candidate.files.toReversed()),
    candidate.candidateDigest,
  );
  assert.notEqual(
    hiddenActivationCandidateDigest(
      candidate.files.map((file) =>
        file.path === plan ? { ...file, expectedDigest: 'absent' } : file,
      ),
    ),
    candidate.candidateDigest,
  );
  assert.deepEqual(await proof(), { status: 'absent' });
  await assert.rejects(install({ verifyApproval: async () => ({ ok: false }) }), {
    code: 'HIDDEN_APPROVAL_REQUIRED',
  });
  await assert.rejects(
    install({
      verifyApproval: async () => ({
        ...approvalResult,
        data: {
          ...approvalResult.data,
          receiptSnapshot: { ...approvalResult.data.receiptSnapshot, kind: 'plan' },
        },
      }),
    }),
    { code: 'HIDDEN_CANDIDATE_INVALID' },
  );
  assert.deepEqual(await proof(), { status: 'absent' });
  assert.equal(await read(setup), oldSetup);
  await assert.rejects(read(journal), { code: 'ENOENT' });
  const installed = await install();
  assert.equal(installed.status, 'activated');
  assert.equal(await read(setup), newSetup);
  assert.equal(await read(plan), 'migrated plan');
  assert.equal(await read(entry), 'reading layer');
  await assert.rejects(read(adr), { code: 'ENOENT' });
  await assert.rejects(read(journal), { code: 'ENOENT' });
  await assert.rejects(read(lock), { code: 'ENOENT' });
  assert.equal(installed.record.installed.find((file) => file.path === adr).digest, 'absent');
  assert.deepEqual(await proof(), { status: 'proved', record: installed.record });
  await put(plan, 'edited later');
  await rm(path.join(runtimeRoot, entry));
  assert.deepEqual(await proof(), { status: 'proved', record: installed.record });
  assert.deepEqual(await proof('standard'), { status: 'absent' });
  assert.equal((await install()).status, 'already-activated');
  assert.equal(await read(plan), 'edited later');
});

test('real local approval and hidden installation open the gate using the receipt snapshot', async (t) => {
  const { runtimeRoot, candidate, local, put } = await fixture(t);
  const approvalInput = {
    cwd: runtimeRoot,
    kind: 'migration',
    hiddenMode: true,
    recordPath: HIDDEN_ACTIVATION_ARTIFACT_ID,
    view: candidate.view,
    payload: { version: 2, candidateDigest: candidate.candidateDigest },
  };
  const activationReads = [];
  const gate = async () => {
    const result = await executeGate(
      'preflight',
      { cwd: runtimeRoot, tool: 'build' },
      {
        activation: { schemaVersion: 1, active: true },
        runner(call) {
          if (call.args.includes('ls-files')) activationReads.push(call);
          return runner(call);
        },
      },
    );
    assert.equal(result.ok, true, JSON.stringify(result));
    return result.data;
  };
  const install = () => writeHiddenActivation({ runtimeRoot, candidate }, { runner });
  assert.equal((await gate()).decision, 'stop');
  await assert.rejects(install(), { code: 'HIDDEN_APPROVAL_REQUIRED' });
  const offer = await executeApproval('view', approvalInput, { runner });
  assert.equal(offer.ok, true, JSON.stringify(offer));
  const receipt = await executeApproval(
    'receipt-write',
    {
      ...approvalInput,
      runState: 'interactive',
      invocation: 'top-level',
      confirmedDigest: offer.data.digest,
    },
    { runner },
  );
  assert.equal(receipt.ok, true, JSON.stringify(receipt));
  assert.equal((await gate()).outcome, 'migration-required');
  assert.equal((await install()).status, 'activated');
  await put(plan, 'independent edit after migration');
  await rm(local(receipt.data.receipt));
  const result = await gate();
  assert.ok(activationReads.length > 0);
  assert.ok(
    activationReads.every(({ timeoutMs, processGroup }) => timeoutMs > 0 && processGroup === true),
  );
  assert.equal(result.outcome, 'current');
  assert.equal(result.decision, 'proceed');
  assert.deepEqual(result.evidence, [
    { slot: 'setup-proof', provider: 'greenfield-setup', status: 'absent' },
    { slot: 'activation-record', provider: 'activation-record', status: 'proved' },
  ]);
  assert.equal(JSON.stringify(result).includes(candidate.view), false);
  await put(HIDDEN_ACTIVATION_ARTIFACT_ID, '{"schema":');
  assert.equal((await gate()).outcome, 'evidence-unavailable');
});

test('rejects drift, paths outside the hidden layout, tracked state and symlink destinations', async (t) => {
  const { candidate, runtimeRoot, local, install, proof, read, put } = await fixture(t);
  for (const name of [
    'docs/system/index.md',
    '.effective-flow/config.json',
    '.effective-flow/system/../structure/activation.json',
    '.effective-flow/structure/activation.json',
    '.effective-flow/system/.git/config',
  ]) {
    const files = [...candidate.files, { path: name, expectedDigest: 'absent', content: 'x' }];
    assert.throws(() => hiddenActivationCandidateDigest(files), {
      code: 'HIDDEN_CANDIDATE_INVALID',
    });
  }
  assert.throws(
    () =>
      hiddenActivationCandidateDigest(
        candidate.files.map((file) =>
          file.path === setup
            ? { ...file, content: `${newSetup}| structure.initialization | greenfield |\n` }
            : file,
        ),
      ),
    { code: 'HIDDEN_CANDIDATE_INVALID' },
  );
  await put(plan, 'independent edit');
  await assert.rejects(install(), { code: 'HIDDEN_PRIOR_MISMATCH' });
  assert.equal(await read(setup), oldSetup);
  assert.equal(await read(adr), 'obsolete ADR');
  await assert.rejects(read(journal), { code: 'ENOENT' });
  await put(plan, 'legacy plan');
  await mkdir(local('other'));
  await symlink(local('other'), path.dirname(local(entry)));
  await assert.rejects(install(), { code: 'UNSAFE_TARGET' });
  await assert.rejects(read('other/index.md'), { code: 'ENOENT' });
  await rm(path.dirname(local(entry)));
  execFileSync('git', ['-C', runtimeRoot, 'add', '-f', plan]);
  await assert.rejects(install(), { code: 'RUNTIME_STATE_UNSAFE' });
  assert.deepEqual(await proof(), { status: 'absent' });
});

for (const crashAfterSetup of [false, true]) {
  test(`replays safely after a process exits ${crashAfterSetup ? 'before publication' : 'during installation'}`, async (t) => {
    const { candidate, runtimeRoot, approvalResult, local, proof, read, put } = await fixture(t);
    const script = `
      import { existsSync, readFileSync } from 'node:fs';
      import { createProcessRunner } from ${JSON.stringify(new URL('../src/scripts/process-runner.mjs', import.meta.url).href)};
      import { writeHiddenActivation } from ${JSON.stringify(new URL('../src/scripts/system-state-writer-core.mjs', import.meta.url).href)};
      const run = createProcessRunner();
      await writeHiddenActivation(JSON.parse(process.argv[1]), {
        verifyApproval: async () => JSON.parse(process.argv[2]),
        runner: async (operation) => {
          if (${
            crashAfterSetup
              ? `readFileSync(${JSON.stringify(local(setup))}, 'utf8').includes('structure.version')`
              : `!existsSync(${JSON.stringify(local(adr))})`
          }) process.exit(91);
          return run(operation);
        },
      });
    `;
    const child = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        script,
        JSON.stringify({ runtimeRoot, candidate }),
        JSON.stringify(approvalResult),
      ],
      { encoding: 'utf8', timeout: 15_000 },
    );
    assert.equal(child.status, 91, child.stderr || child.error?.message);
    assert.deepEqual(await proof(), { status: 'absent' });
    assert.equal(await read(setup), crashAfterSetup ? newSetup : oldSetup);
    await assert.rejects(read(adr), { code: 'ENOENT' });
    const resume = () =>
      writeHiddenActivation(
        { runtimeRoot },
        {
          runner,
          verifyApproval: () => assert.fail('Replay uses the approval snapshot in the journal'),
        },
      );
    await assert.rejects(resume(), { code: 'HIDDEN_LOCKED' });
    // The test owns the only writer and has observed its exit before clearing the lock.
    await rm(local(lock));
    const priorPlan = await read(plan);
    await put(plan, 'edit made while interrupted');
    await assert.rejects(resume(), { code: 'HIDDEN_PRIOR_MISMATCH' });
    assert.equal(await read(plan), 'edit made while interrupted');
    assert.deepEqual(await proof(), { status: 'absent' });
    await put(plan, priorPlan);
    assert.equal((await resume()).status, 'activated');
    assert.equal((await resume()).status, 'already-activated');
    assert.equal(await read(plan), 'migrated plan');
    assert.equal(await read(setup), newSetup);
    assert.equal((await proof()).status, 'proved');
  });
}

test('rejects malformed, misbound and symlinked activation records', async (t) => {
  const { install, proof, local, put } = await fixture(t);
  const { record } = await install();
  const mutations = [
    { schema: 2 },
    { extra: true },
    { receiptSnapshot: { ...record.receiptSnapshot, kind: 'concept' } },
    { receiptSnapshot: { ...record.receiptSnapshot, artifactId: 'other.md' } },
    { receiptSnapshot: { ...record.receiptSnapshot, repository: 'local:other' } },
    { receiptSnapshot: { ...record.receiptSnapshot, digest: '0'.repeat(64) } },
    { receiptSnapshot: { ...record.receiptSnapshot, time: 'yesterday' } },
    { candidateDigest: '0'.repeat(64) },
    { approvalDigest: '0'.repeat(64) },
    { view: 'Altered wording' },
    { installed: [...record.installed, record.installed[0]] },
    { installed: [{ path: setup, digest: 'invalid' }] },
    { installed: [...record.installed, { path: 'docs/secret.md', digest: 'absent' }] },
  ];
  for (const mutation of mutations) {
    await put(HIDDEN_ACTIVATION_ARTIFACT_ID, JSON.stringify({ ...record, ...mutation }));
    assert.equal((await proof()).status, 'unreadable', Object.keys(mutation).join(', '));
  }
  await put(HIDDEN_ACTIVATION_ARTIFACT_ID, '{"schema":');
  assert.equal((await proof()).status, 'unreadable');
  await put('elsewhere.json', JSON.stringify(record));
  await rm(local(HIDDEN_ACTIVATION_ARTIFACT_ID));
  await symlink(local('elsewhere.json'), local(HIDDEN_ACTIVATION_ARTIFACT_ID));
  assert.equal((await proof()).status, 'unreadable');
});
