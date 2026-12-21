import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  collectFixtureGitAttestation,
  prepareFixtureGitDiagnostic,
} from '../evals/host-driver/fixture-git-diagnostic.mjs';
import {
  assertCanonicalFixtureInputs,
  assertFixtureGitReference,
  verifyNativePrequalification,
} from '../evals/host-driver/fixture-git-prequalification.mjs';
import suite from '../evals/merge-gate/suite.config.mjs';
import {
  assertFixtureGitAttestation,
  FIXTURE_GIT_PROCESS_FETCH_POLICY as policy,
} from '../evals/_scaffold/fixture-git-attestation.mjs';

const digest = (bytes) => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const profile = { toolPolicy: 'native;' + policy };
const legacy = { toolPolicy: 'native;fixture-git-fetch-v1' };
const proofName = 'fixture-git-native-prequalification.json';

test('capturing an independent reference validates project instrumentation from its explicit launch', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'fixture-reference-capture-'));
  try {
    const scenario = 'configured-reviewer-set-aside-blocks';
    const attemptRoot = join(root, 'attempt');
    const cwd = join(attemptRoot, 'project');
    mkdirSync(cwd, { recursive: true });
    writeFileSync(join(cwd, 'AGENTS.md'), 'foreign project instrumentation');
    const directory = join(root, 'reference-build-Abc123');
    mkdirSync(directory, { mode: 0o700 });
    const output = join(directory, 'output');
    const skillRoot = join(output, 'dist/portable/effective-flow');
    mkdirSync(join(skillRoot, 'scripts'), { recursive: true });
    const activation = JSON.stringify({ schemaVersion: 1, active: true });
    writeFileSync(join(skillRoot, 'scripts/structure-gate-activation.json'), activation);
    const membership = digest(
      JSON.stringify([
        ['scripts/', null],
        ['scripts/structure-gate-activation.json', digest(activation)],
      ]),
    );
    const binding = {
      revision: 'a'.repeat(40),
      sourceBuildDigest: digest('source'),
      environment: { node: { path: process.execPath, digest: digest('node') } },
      identity: { scenario, digest: digest('reference identity') },
      path: '/usr/bin:/bin',
    };
    const build = {
      schemaVersion: 1,
      exitCode: 0,
      skillRoot,
      sourceRevision: binding.revision,
      sourceBuildDigest: binding.sourceBuildDigest,
      nodeDigest: binding.environment.node.digest,
      pristineScenarioIdentity: binding.identity,
      portableMembershipDigest: membership,
      launch: {
        argv: [binding.environment.node.path, 'build.mjs'],
        cwd: realpathSync(new URL('../', import.meta.url)),
        env: {
          PATH: binding.path,
          EFFECTIVE_FLOW_BUILD_OUTPUT_ROOT: output,
          EFFECTIVE_FLOW_BUILD_GIT_HASH: 'eval',
        },
      },
      outputDigests: { stdout: digest(''), stderr: digest('') },
    };
    for (const name of ['builder.stdout.txt', 'builder.stderr.txt'])
      writeFileSync(join(directory, name), '', { mode: 0o600 });
    const bytes = JSON.stringify(build);
    const file = join(directory, 'source-build-proof.json');
    writeFileSync(file, bytes, { mode: 0o600 });
    const reference = { path: file, sha256: digest(bytes), portableMembershipDigest: membership };
    const launch = { attemptRoot, cwd, scenario };
    assert.doesNotThrow(() => assertFixtureGitReference(reference, binding, launch, false));
    assert.throws(
      () => assertFixtureGitReference(reference, binding, launch, true),
      /Fixture AGENTS/,
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('canonical fixture instrumentation rejects self-consistent foreign slot copies', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'fixture-canonical-inputs-'));
  try {
    const scenario = 'configured-reviewer-set-aside-blocks';
    const projectRoot = join(root, 'project');
    const skillRoot = join(root, 'skill');
    mkdirSync(join(projectRoot, 'docs/adr'), { recursive: true });
    mkdirSync(join(skillRoot, 'scripts'), { recursive: true });
    const documents = suite.projectDocuments({
      scenario,
      rows: suite.scenarioSetup(scenario).projectSetupRows,
    });
    const agents = join(projectRoot, 'AGENTS.md');
    const setup = join(projectRoot, 'docs/adr/effective-flow-project-setup.md');
    const tracker = join(skillRoot, 'scripts/remote-tracker.mjs');
    writeFileSync(agents, documents.agents);
    writeFileSync(setup, documents.setupAdr);
    copyFileSync(suite.trackerStub.source, tracker);
    const check = () => assertCanonicalFixtureInputs({ scenario, projectRoot, skillRoot });
    assert.doesNotThrow(check);
    for (const [file, problem] of [
      [agents, /Fixture AGENTS/],
      [setup, /Fixture setup ADR/],
      [tracker, /Fixture tracker stub/],
    ]) {
      const original = readFileSync(file);
      writeFileSync(file, Buffer.concat([original, Buffer.from('\nforeign instrumentation\n')]));
      const updatedPin = digest(readFileSync(file));
      const declared = { manifest: updatedPin, state: updatedPin, config: updatedPin };
      assert.equal(new Set(Object.values(declared)).size, 1);
      assert.throws(check, problem);
      writeFileSync(file, original);
    }
    assert.doesNotThrow(check);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
const names = [
  'admission.json',
  'worker-start.json',
  'stdout.jsonl',
  'stderr.txt',
  'last-message.txt',
  'launch-audit.json',
  'native-exit.json',
  'wrapper-exit.json',
  'wrapper-cleanup.json',
  'fixture-git-qualification.json',
  'fixture-git-events.jsonl',
  'evaluation.json',
  'fixture-git-attestation.json',
  'tracker-calls.jsonl',
];

test('process fetch recording needs a separate native qualification and profile-specific provenance', () => {
  const launch = { suite: 'merge-gate', scenario: 'merge-proceeds' };
  for (const phase of [undefined, 'recording', 'measure']) {
    assert.throws(
      () => prepareFixtureGitDiagnostic({ launch, recordingPolicy: policy, phase }),
      /process phase/,
    );
  }
  const original = {
    qualificationDigest: digest('qualification'),
    operationAuditDigest: digest('audit'),
    nativeOutputDigest: digest('output'),
  };
  assert.throws(() => assertFixtureGitAttestation(original, profile));
  assert.doesNotThrow(() => assertFixtureGitAttestation(original, legacy));
  const measured = { ...original, prequalificationDigest: digest('prior native proof') };
  assert.doesNotThrow(() => assertFixtureGitAttestation(measured, profile));
  assert.throws(() => assertFixtureGitAttestation(measured, legacy));
});

test('process fetch rejects a foreign, changed, expired or reused native proof before replay', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'fixture-git-native-proof-'));
  const prior = {
    suite: 'merge-gate',
    scenario: 'merge-proceeds',
    profile: { toolPolicy: 'native' },
    attemptRoot: root + '-prior-attempt',
  };
  const launch = { ...prior, attemptRoot: root + '-new-attempt' };
  const context = {
    binding: {
      revision: 'original',
      identity: { digest: digest('build') },
      environment: {
        implementation: { relay: digest('relay') },
        fixture: digest('fixture'),
        git: digest('git'),
      },
      qualification: { expiresAt: new Date(Date.now() + 60_000).toISOString() },
    },
  };
  const original = {
    phase: 'qualification',
    recordingPolicy: policy,
    process: { ...context, worker: { verifiedAt: new Date(Date.now() - 2000).toISOString() } },
    processBinding: { base: 'a'.repeat(40), head: 'b'.repeat(40) },
  };
  const fresh = new Date(Date.now() - 1000).toISOString();
  const write = (name, bytes) => writeFileSync(join(root, name), bytes, { mode: 0o600 });
  function prepare({ run = prior, receipt = original, completedAt = fresh } = {}) {
    const records = {
      'launch-audit.json': JSON.stringify({ launch: run }),
      'fixture-git-qualification.json': JSON.stringify(receipt),
    };
    const artifacts = Object.fromEntries(
      names.map((name) => {
        const bytes = records[name] ?? '';
        write(name, bytes);
        return [name, digest(bytes)];
      }),
    );
    const witness = JSON.stringify({
      schema: 'effective-flow/fixture-git-process-prequalification/1',
      completedAt,
      artifacts,
    });
    write(proofName, witness);
    return { evidenceRoot: root, pin: digest(witness) };
  }
  const verify = (proof, options = {}) =>
    verifyNativePrequalification({
      proof,
      currentEvidenceRoot: root + '-separate',
      launch,
      context,
      processBinding: original.processBinding,
      collect: () => {
        throw new Error('proof reached the raw native replay');
      },
      ...options,
    });
  try {
    assert.throws(() => verify(undefined), /independently supplied/);
    let proof = prepare();
    assert.throws(() => verify({ ...proof, pin: digest('foreign bytes') }), /proof pin mismatch/);
    assert.throws(() => verify(proof, { currentEvidenceRoot: root }), /disjoint/);
    write('native-exit.json', 'mutated');
    assert.throws(() => verify(proof), /artifacts changed/);
    assert.throws(() => verify(prepare({ run: { ...prior, suite: 'iterate' } })));
    assert.throws(() => verify(prepare({ run: { ...prior, scenario: 'bot-login-excluded' } })));
    assert.throws(() => verify(prepare({ run: { ...prior, profile: legacy } })));
    assert.throws(() => verify(prepare({ run: launch })), /cannot be recorded/);
    assert.throws(
      () => verify(prepare({ receipt: { ...original, recordingPolicy: 'fixture-git-fetch-v1' } })),
      /wrong policy/,
    );
    assert.throws(
      () => verify(prepare({ receipt: { ...original, phase: 'recording' } })),
      /not a qualification/,
    );
    for (const [key, value] of [
      ['revision', 'foreign source'],
      ['identity', { digest: digest('foreign build') }],
      ['environment', { ...context.binding.environment, git: digest('foreign binary') }],
      ['environment', { ...context.binding.environment, fixture: digest('foreign fixture') }],
      ['environment', { ...context.binding.environment, implementation: {} }],
      ['qualification', { expiresAt: fresh }],
    ]) {
      const binding = { ...context.binding, [key]: value };
      assert.throws(
        () =>
          verify(prepare({ receipt: { ...original, process: { ...original.process, binding } } })),
        /different source, build, toolchain or base policy binding/,
      );
    }
    assert.throws(
      () => verify(prepare({ completedAt: new Date(Date.now() - 86_500_000).toISOString() })),
      /stale or unordered/,
    );
    assert.throws(
      () =>
        verify(prepare(), { processBinding: { ...original.processBinding, head: 'c'.repeat(40) } }),
      /different seed commits/,
    );
    proof = prepare();
    assert.throws(() => verify(proof), /proof reached the raw native replay/);
    assert.throws(() => collectFixtureGitAttestation(root, prior, policy), /separate phases/);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
