import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { canonicalJson } from '../src/scripts/canonical-json-core.mjs';
import { main } from '../src/scripts/flow-upgrade.mjs';
import { approvalDigest } from '../src/scripts/plan-approval-core.mjs';

const setupPath = 'docs/adr/effective-flow-project-setup.md';
const setup = (rows = '') =>
  `# Setup\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n| delivery.baseBranch | main |\n| delivery.completion | merge |\n${rows}`;

async function fixture(t) {
  const cwd = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'flow-upgrade-cli-')));
  t.after(() => fs.rm(cwd, { force: true, recursive: true }));
  const git = (...args) =>
    execFileSync(
      'git',
      ['-C', cwd, '-c', 'user.name=Flow', '-c', 'user.email=flow@example.test', ...args],
      { encoding: 'utf8' },
    ).trim();
  async function write(relative, content) {
    const file = path.join(cwd, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content);
  }
  git('init', '--quiet', '--initial-branch=main');
  await write(setupPath, setup());
  git('add', '--', setupPath);
  git('commit', '--quiet', '-m', 'Initial setup');
  return { cwd, git, write };
}

async function cli(operation, input, deps = {}) {
  let exitCode;
  const lines = [];
  const result = await main([operation], {
    stdin: Readable.from([typeof input === 'string' ? input : JSON.stringify(input)]),
    stdout: { write: (text) => lines.push(text) },
    setExitCode: (code) => {
      exitCode = code;
    },
    deps,
  });
  assert.equal(lines.length, 1);
  assert.deepEqual(JSON.parse(lines[0]), result);
  assert.equal(exitCode, result.ok ? 0 : result.error.code === 'INVALID_INPUT' ? 2 : 1);
  return result;
}

function data(result) {
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.data;
}

function candidate(cwd, inventory) {
  const proposals = [
    [setupPath, setup('| structure.version | 2 |\n')],
    [
      'docs/system/index.md',
      '# Shop: Sells things\n\n## Glossary\n\n## Architecture\n\n## Decisions\n',
    ],
    ['docs/system/glossary.md', '# Glossary\n'],
    ['docs/system/architecture.md', '# Architecture\n\n## Components\n'],
  ].map(([file, content]) => ({
    path: file,
    content,
    action: 'write',
    expectedDigest: inventory.files.find((entry) => entry.path === file)?.digest ?? 'absent',
  }));
  return {
    cwd,
    tracker: 'none',
    inventoryDigest: inventory.inventoryDigest,
    view: 'Migrate the shop reading layer.',
    proposals,
  };
}

test('CLI proves the configured ref, stages read-only and writes only with the exact receipt', async (t) => {
  const { cwd, git } = await fixture(t);
  const scan = data(await cli('inventory', { cwd, tracker: 'none' }));
  assert.equal(scan.status, 'fresh');
  assert.equal(scan.baseCommit, git('rev-parse', 'HEAD'));
  git('switch', '--quiet', '-c', 'migration');
  const candidateInput = candidate(cwd, scan.inventory);
  const staged = data(
    await cli('stage', candidateInput, {
      validateCandidateTree: async () => ({
        'system-state': true,
        'capability-specs': true,
        'plan-lint': true,
      }),
    }),
  );
  assert.equal(git('status', '--porcelain'), '');
  const request = {
    ...candidateInput,
    candidateDigest: staged.candidateDigest,
    confirmation: 'receipt',
  };
  const validation = {
    validateCandidateTree: async () => ({
      'system-state': true,
      'capability-specs': true,
      'plan-lint': true,
    }),
  };
  assert.equal((await cli('write', request, validation)).error.code, 'APPROVAL_REQUIRED');
  const approval = async (operation, offer) => {
    assert.equal(operation, 'verify');
    assert.equal(offer.recordPath, 'docs/system/activation-record.md');
    assert.equal(offer.payload.candidateDigest, staged.candidateDigest);
    return {
      ok: true,
      data: {
        state: 'approved',
        kind: 'migration',
        source: 'receipt',
        digest: approvalDigest(offer),
        artifactId: offer.recordPath,
      },
    };
  };
  const result = data(
    await cli('write', request, {
      ...validation,
      approval,
    }),
  );
  assert.equal(result.status, 'written');
  assert.equal(data(await cli('inventory', { cwd, tracker: 'none' })).status, 'in-progress');
  git('add', '--', 'docs');
  git('commit', '--quiet', '-m', 'Activate migration');
  const head = git('rev-parse', 'HEAD');
  const pins = {
    cwd,
    stagedBase: scan.baseCommit,
    currentBase: scan.baseCommit,
    recordCommit: head,
    head,
    mergeTree: git('rev-parse', 'HEAD^{tree}'),
  };
  assert.equal(
    data(await cli('record-verify', { ...pins, stagedBase: head })).reason,
    'staged-base-mismatch',
  );
  assert.equal(data(await cli('record-verify', pins)).reason, 'confirmation-unproved');
  assert.equal(data(await cli('record-verify', pins, { approval })).status, 'fresh');
  assert.equal(data(await cli('record-verify', { cwd })).status, 'absent');
  git('switch', '--quiet', 'main');
  git('merge', '--quiet', '--ff-only', 'migration');
  const proved = data(await cli('record-verify', { cwd }));
  assert.equal(proved.status, 'proved');
  assert.equal(proved.record.candidateDigest, staged.candidateDigest);
  assert.equal(data(await cli('inventory', { cwd, tracker: 'none' })).status, 'current');
  const restamp = data(await cli('restamp', { cwd, tracker: 'none' }));
  assert.deepEqual(restamp.restampPaths, proved.record.files);
});

test('CLI rejects invalid envelopes and candidate drift before any write', async (t) => {
  const { cwd, git, write } = await fixture(t);
  assert.equal((await cli('inventory', '[{"cwd":1}]')).error.code, 'INVALID_INPUT');
  assert.equal(
    (await cli('write', { cwd, proof: { status: 'proved' } })).error.code,
    'INVALID_INPUT',
  );
  assert.equal(
    (await cli('record-verify', { cwd, targetRef: 'HEAD' })).error.code,
    'INVALID_INPUT',
  );
  const scan = data(await cli('inventory', { cwd, tracker: 'none' }));
  await write('README.md', '# New inventory input\n');
  assert.equal(
    (await cli('stage', candidate(cwd, scan.inventory))).error.code,
    'INVENTORY_CHANGED',
  );
  assert.equal(git('status', '--porcelain'), '?? README.md');
});

test('CLI validates its staged files without installing them', async (t) => {
  const { cwd, git } = await fixture(t);
  const scan = data(await cli('inventory', { cwd, tracker: 'none' }));
  const request = candidate(cwd, scan.inventory);
  const broken = structuredClone(request);
  broken.proposals.find(({ path }) => path === 'docs/system/index.md').content =
    '# Broken reading layer\n';
  assert.equal((await cli('stage', broken)).error.code, 'CANDIDATE_CHECK_FAILED');
  const staged = await cli('stage', request);
  assert.equal(staged.ok, true, JSON.stringify(staged));
  assert.equal(git('status', '--porcelain'), '');
});

test('the plan-lint gate rejects a malformed Concept package header', async (t) => {
  const { cwd, write } = await fixture(t);
  const stageWith = async (conceptPackage) => {
    await write(
      'docs/plan/2026-01-02-demo.md',
      `# Demo\n\n**Plan status:** Not implemented\n**Concept package:** ${conceptPackage}\n\n## Goal\n\nGoal.\n`,
    );
    const scan = data(await cli('inventory', { cwd, tracker: 'none' }));
    return cli('stage', candidate(cwd, scan.inventory));
  };
  const rejected = await stageWith('2026-01-01-demo');
  assert.equal(rejected.error?.code, 'CANDIDATE_CHECK_FAILED');
  assert.match(rejected.error.message, /plan-lint/u);
  data(await stageWith('2026-01-01-demo#1'));
});

test('a configured hidden checkout cannot reconcile to the forge', async (t) => {
  const { cwd, write } = await fixture(t);
  await write('.gitignore', '.effective-flow/\n');
  await write('.effective-flow/project-setup.md', setup('| visibility | hidden |\n'));
  const result = data(
    await cli(
      'reconcile',
      { cwd, mode: 'apply' },
      {
        tracker() {
          assert.fail('hidden reconciliation reached the forge');
        },
      },
    ),
  );
  assert.equal(result.status, 'hidden');
});

test('first-installation hidden staging validates in a private projection', async (t) => {
  const { cwd, git, write } = await fixture(t);
  await write('.gitignore', '.effective-flow/\n');
  const scan = data(await cli('inventory', { cwd, tracker: 'none', visibility: 'hidden' }));
  const derived = candidate(cwd, scan.inventory);
  const result = data(
    await cli('stage', {
      ...derived,
      visibility: 'hidden',
      proposals: derived.proposals.map((file) =>
        file.path === setupPath
          ? {
              ...file,
              path: '.effective-flow/project-setup.md',
              expectedDigest: 'absent',
              content: setup('| visibility | hidden |\n| structure.version | 2 |\n'),
            }
          : { ...file, path: file.path.replace(/^docs\//u, '.effective-flow/') },
      ),
    }),
  );
  assert.equal(result.record, null);
  assert.equal(result.approval.recordPath, '.effective-flow/structure/activation.json');
  assert.equal(git('status', '--porcelain'), '?? .gitignore');
  await assert.rejects(fs.stat(path.join(cwd, '.effective-flow')), { code: 'ENOENT' });
});

test('ledger records only reverified evidence and stops on inventory drift', async (t) => {
  const { cwd, write } = await fixture(t);
  await write('.gitignore', '.effective-flow/\n');
  const ledger = { cwd, runtimeRoot: cwd, runId: '1'.repeat(64) };
  const scan = data(await cli('inventory', { cwd, tracker: 'none' }));
  const checkpoint = {
    phase: 'inventory',
    evidence: { tracker: 'none', inventoryDigest: '0'.repeat(64) },
  };
  assert.equal(data(await cli('ledger-record', { ...ledger, checkpoint })).status, 'stale');
  assert.equal(data(await cli('ledger-resume', ledger)).status, 'missing');
  checkpoint.evidence.inventoryDigest = scan.inventory.inventoryDigest;
  assert.equal(data(await cli('ledger-record', { ...ledger, checkpoint })).status, 'recorded');
  assert.equal(data(await cli('ledger-resume', ledger)).next, 'candidate');
  await write('README.md', '# Changed source\n');
  assert.equal(data(await cli('ledger-resume', ledger)).status, 'stale');
});

test('a fresh CLI process revalidates a pilot-sized candidate from the ledger', async (t) => {
  const { cwd, git, write } = await fixture(t);
  await write('.gitignore', '/.effective-flow/\n');
  const scan = data(await cli('inventory', { cwd, tracker: 'none' }));
  const ledger = { cwd, runtimeRoot: cwd, runId: '1'.repeat(64) };
  const record = (phase, evidence) =>
    cli('ledger-record', { ...ledger, checkpoint: { phase, evidence } });
  assert.equal(
    data(
      await record('inventory', {
        cwd,
        tracker: 'none',
        inventoryDigest: scan.inventory.inventoryDigest,
      }),
    ).status,
    'recorded',
  );
  const request = candidate(cwd, scan.inventory);
  for (let index = 1; index <= 14; index++) {
    request.proposals.push({
      path: `docs/system/component-${index}.md`,
      content:
        `# Component ${index}\n\n` +
        'Each component records its inputs, outputs, and retry behavior.\n\n'.repeat(530),
      action: 'write',
      expectedDigest: 'absent',
    });
  }
  const staged = data(await cli('stage', request));
  const stage = { ...request, candidateDigest: staged.candidateDigest };
  const evidence = { stage };
  assert.equal(stage.proposals.length, 18);
  assert.ok(Buffer.byteLength(canonicalJson({ phase: 'candidate', evidence })) > 477_251);
  assert.equal(data(await record('candidate', evidence)).status, 'recorded');

  function runInFreshProcess(helper, operation, input) {
    const script = fileURLToPath(new URL(`../src/scripts/${helper}.mjs`, import.meta.url));
    const output = execFileSync(process.execPath, [script, operation], {
      input: JSON.stringify(input),
      encoding: 'utf8',
      maxBuffer: 2 * 1024 * 1024,
    });
    return data(JSON.parse(output));
  }
  const resume = () =>
    runInFreshProcess('flow-upgrade', 'ledger-resume', { cwd, runtimeRoot: cwd });
  const resumed = resume();
  assert.equal(resumed.status, 'verified');
  assert.equal(resumed.runId, ledger.runId);
  assert.equal(resumed.last.phase, 'candidate');
  assert.equal(resumed.next, 'confirmation');
  assert.deepEqual(resumed.stage, stage);

  runInFreshProcess('plan-approval', 'receipt-write', {
    ...staged.approval,
    cwd,
    confirmedDigest: approvalDigest(staged.approval),
    invocation: 'top-level',
    runState: 'interactive',
  });
  assert.equal(data(await record('confirmation', evidence)).status, 'recorded');
  const confirmed = resume();
  assert.equal(confirmed.status, 'verified');
  assert.equal(confirmed.last.phase, 'confirmation');
  assert.equal(confirmed.next, 'delivery');

  await write('README.md', '# Inventory changed after recording the candidate\n');
  assert.equal(resume().status, 'stale');
  assert.equal(git('status', '--porcelain'), '?? .gitignore\n?? README.md');

  const candidateFile = path.join(
    cwd,
    '.effective-flow/flow-upgrade',
    `run-${ledger.runId}-candidate.json`,
  );
  await fs.truncate(candidateFile, 16 * 1024 * 1024 + 1);
  assert.equal((await cli('ledger-resume', ledger)).error.code, 'LEDGER_INVALID');
});
