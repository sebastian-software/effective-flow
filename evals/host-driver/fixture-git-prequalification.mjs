import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import {
  portableSkillRoot,
  pristineScenarioBuildIdentity,
  scenarioBuildIdentity,
} from '../_scaffold/build-identity.mjs';
import { evaluateEvidence } from '../_scaffold/evaluate.mjs';
import {
  assertFixtureGitScope,
  FIXTURE_GIT_PROCESS_FETCH_POLICY as policy,
} from '../_scaffold/fixture-git-attestation.mjs';
import { CACHE_PATHS, RECEIPT, RECORD } from '../_scaffold/host-profile-storage.mjs';
import { sameKeys } from '../_scaffold/profile.mjs';
import { promptTemplate, renderPrompt } from '../_scaffold/prompt.mjs';
import { TRACKER_STUB_SKILL_PATH } from '../_scaffold/scaffold.mjs';
import suite from '../merge-gate/suite.config.mjs';

const root = realpathSync(resolve(import.meta.dirname, '..', '..'));
const proofName = 'fixture-git-native-prequalification.json';
const proofSchema = 'effective-flow/fixture-git-process-prequalification/1';
const digestPattern = /^sha256:[0-9a-f]{64}$/;
const oid = /^[0-9a-f]{40}$/;
const fixedArtifacts = [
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
const digest = (bytes) => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const json = (bytes) => JSON.parse(bytes.toString('utf8'));
const within = (outer, inner) =>
  relative(outer, inner) === '' ||
  (!relative(outer, inner).startsWith('..' + sep) && relative(outer, inner) !== '..');
const disjoint = (left, right) => !within(left, right) && !within(right, left);
const positivePid = (value) => Number.isSafeInteger(value) && value > 1;

function physical(path, { directory = false, privateFile = false } = {}) {
  const stat = lstatSync(path);
  assert.equal(realpathSync(path), path, 'fixture Git proof requires a physical path');
  assert.ok(
    directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1,
    'fixture Git proof path type',
  );
  assert.equal(stat.uid, process.getuid(), 'fixture Git proof path ownership');
  if (privateFile) assert.equal(stat.mode & 0o077, 0, 'fixture Git proof path is not private');
  return path;
}

const read = (file) => readFileSync(physical(file));
const trusted = (directory) => (name) =>
  readFileSync(physical(join(directory, name), { privateFile: true }));

export function assertCanonicalFixtureInputs({ scenario, projectRoot, skillRoot }) {
  const { agents, setupAdr } = suite.projectDocuments({
    scenario,
    rows: suite.scenarioSetup(scenario).projectSetupRows,
  });
  assert.deepEqual(
    read(join(projectRoot, 'AGENTS.md')),
    Buffer.from(agents),
    'Fixture AGENTS differs from the canonical scenario documents',
  );
  assert.deepEqual(
    read(join(projectRoot, 'docs/adr/effective-flow-project-setup.md')),
    Buffer.from(setupAdr),
    'Fixture setup ADR differs from the canonical scenario documents',
  );
  assert.deepEqual(
    read(join(skillRoot, TRACKER_STUB_SKILL_PATH)),
    read(suite.trackerStub.source),
    'Fixture tracker stub differs from the canonical source',
  );
}
const write = (directory, name, bytes) =>
  writeFileSync(join(directory, name), bytes, { flag: 'wx', mode: 0o600 });
const jsonBytes = (value) => JSON.stringify(value, null, 2) + '\n';

function ownEvidence(evidenceRoot, attemptRoot) {
  physical(evidenceRoot, { directory: true, privateFile: true });
  assert.ok(disjoint(attemptRoot, evidenceRoot), 'fixture Git proof must be outside the attempt');
  assert.ok(disjoint(root, evidenceRoot), 'fixture Git proof must be outside the source checkout');
}

function activated(skillRoot) {
  assert.deepEqual(
    json(read(join(skillRoot, 'scripts', 'structure-gate-activation.json'))),
    {
      schemaVersion: 1,
      active: true,
    },
    'fixture Git process fetch requires a Gate ON build',
  );
}

function committedSource(git) {
  const run = (...args) =>
    execFileSync(git, ['--no-optional-locks', ...args], {
      cwd: root,
      env: { PATH: '/usr/bin:/bin', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
      timeout: 5000,
    });
  assert.equal(run('rev-parse', '--show-toplevel').toString().trim(), root);
  assert.equal(
    run(
      'status',
      '--porcelain=v1',
      '-z',
      '--untracked-files=all',
      '--ignore-submodules=none',
    ).toString(),
    ' M build.mjs\0',
    'fixture Git process fetch requires the committed source with only the Gate ON edit',
  );
  const revision = run('rev-parse', 'HEAD').toString().trim();
  assert.match(revision, oid);
  const original = run('show', 'HEAD:build.mjs').toString();
  const marker = 'const STRUCTURE_GATE_ACTIVE = false;';
  assert.equal(original.split(marker).length, 2);
  const build = read(join(root, 'build.mjs'));
  assert.equal(build.toString(), original.replace(marker, 'const STRUCTURE_GATE_ACTIVE = true;'));
  return { revision, sourceBuildDigest: digest(build) };
}

export function processQualificationContext({
  launch,
  evidenceRoot,
  attestation,
  environment,
  path,
}) {
  ownEvidence(evidenceRoot, launch.attemptRoot);
  const { attemptRoot, cwd, scenario, stdinPath } = launch;
  assert.equal(
    basename(attemptRoot),
    'attempt-1',
    'process fetch requires a fresh original attempt',
  );
  assert.equal(launch.lastMessagePath, join(evidenceRoot, 'last-message.txt'));
  for (const name of [
    'fixture-git-relay',
    'host-receipt.json',
    'seal.json',
    'trace/tracker-calls.jsonl',
    'trace/sealed-observation.json',
  ]) {
    assert.ok(!existsSync(join(attemptRoot, name)), 'process fetch requires unused attempt inputs');
  }
  const auxiliary = join(attemptRoot, 'trace', 'iterate-calls.jsonl');
  if (suite.auxiliaryEvidence.required(scenario)) assert.equal(read(auxiliary).length, 0);
  else assert.ok(!existsSync(auxiliary));
  const metadata = json(read(join(attemptRoot, 'run-metadata.json')));
  const skillRoot = join(attemptRoot, 'skill');
  assertCanonicalFixtureInputs({ scenario, projectRoot: cwd, skillRoot });
  assertFixtureGitScope(suite, [scenario], metadata.profile);
  const { toolPolicy, ...profile } = launch.profile;
  assert.deepEqual(metadata.profile, { ...profile, toolPolicy: toolPolicy + ';' + policy });
  assert.equal(metadata.attempt, 1);
  assert.equal(metadata.scenario, scenario);
  assert.equal(metadata.projectRoot, cwd);
  assert.equal(metadata.skillRoot, skillRoot);
  assert.equal(metadata.fixtureDigest, environment.fixture);
  assert.equal(stdinPath, join(attemptRoot, 'prompt.txt'));
  const prompt = read(stdinPath);
  assert.equal(metadata.promptDigest, digest(prompt));
  assert.equal(
    prompt.toString(),
    renderPrompt(promptTemplate(join(suite.root, 'scenarios', scenario + '.md')), {
      skillRoot,
      projectRoot: cwd,
    }),
  );
  activated(skillRoot);
  const identity = scenarioBuildIdentity(suite, scenario, skillRoot);
  assert.deepEqual(identity, json(read(join(attemptRoot, 'trace', 'build-identity.json'))));
  const childPgid = Number(
    execFileSync('/bin/ps', ['-o', 'pgid=', '-p', String(process.pid)])
      .toString()
      .trim(),
  );
  const profileRoot = dirname(launch.home);
  ownEvidence(profileRoot, attemptRoot);
  assert.equal(launch.home, join(profileRoot, 'home'));
  assert.equal(launch.codexHome, join(profileRoot, 'codex-home'));
  const record = json(trusted(profileRoot)(RECORD));
  assert.equal(record.phase, 'armed');
  assert.ok(positivePid(record.ownerPid) && positivePid(childPgid));
  assert.equal(
    childPgid,
    process.ppid,
    'fixture Git process fetch must be started by the detached wrapper worker',
  );
  assert.equal(record.childPgid, childPgid);
  const { verifiedAt, ...qualification } = attestation;
  return {
    binding: {
      ...committedSource(environment.git.path),
      identity,
      environment,
      qualification,
      path,
    },
    worker: {
      ownerPid: record.ownerPid,
      childPgid,
      verifiedAt,
      promptDigest: digest(prompt),
      slot: metadata.slot,
    },
  };
}

export function assertProcessQualificationEvidence({ receipt, evidenceRoot, phase, launch }) {
  ownEvidence(evidenceRoot, launch.attemptRoot);
  assert.equal(receipt.phase, phase, 'fixture Git qualification and recording are separate phases');
  assert.deepEqual(Object.keys(receipt.processBinding ?? {}).sort(), ['base', 'head']);
  assert.ok(
    Object.values(receipt.processBinding).every(
      (commit) => typeof commit === 'string' && oid.test(commit),
    ),
  );
  if (phase === 'recording') assert.match(receipt.prequalificationDigest ?? '', digestPattern);
  else assert.ok(!Object.hasOwn(receipt, 'prequalificationDigest'));
  const { binding } = receipt.process;
  assert.deepEqual(binding.environment, {
    git: receipt.git,
    node: receipt.node,
    fixture: receipt.fixture,
    implementation: receipt.implementation,
  });
  assert.equal(binding.qualification.qualificationDigest, receipt.baseQualification);
  const fixture = read(join(suite.root, 'fixtures', launch.scenario + '.json'));
  assert.equal(digest(fixture), receipt.fixture);
  assert.equal(json(fixture).headSha, receipt.processBinding.head);
  for (const name of ['fixture-git-qualification.json', 'fixture-git-events.jsonl', 'stdout.jsonl'])
    trusted(evidenceRoot)(name);
}

function artifactNames(scenario) {
  return [
    ...fixedArtifacts,
    ...(suite.auxiliaryEvidence.required(scenario) ? ['iterate-calls.jsonl'] : []),
    ...(suite.sealedEvidence.required(scenario) ? ['sealed-observation.json'] : []),
  ];
}

function membership(path, prefix = '') {
  physical(path, { directory: true });
  return readdirSync(path)
    .sort()
    .flatMap((name) => {
      const file = join(path, name);
      const key = prefix + name;
      return lstatSync(file).isDirectory()
        ? [[key + '/', null], ...membership(file, key + '/')]
        : [[key, digest(read(file))]];
    });
}

export function assertFixtureGitReference(reference, binding, launch, capture) {
  const { attemptRoot } = launch;
  assert.ok(sameKeys(reference, ['path', 'sha256', 'portableMembershipDigest']));
  const directory = dirname(reference.path);
  assert.match(basename(directory), /^reference-build-[A-Za-z0-9]+$/);
  ownEvidence(directory, attemptRoot);
  assert.equal(reference.path, join(directory, 'source-build-proof.json'));
  const input = trusted(directory);
  const bytes = input('source-build-proof.json');
  assert.equal(digest(bytes), reference.sha256);
  const build = json(bytes);
  const output = join(directory, 'output');
  const skillRoot = portableSkillRoot(output);
  activated(skillRoot);
  assert.equal(build.exitCode, 0);
  assert.equal(build.schemaVersion, 1);
  assert.equal(build.skillRoot, skillRoot);
  assert.equal(build.sourceRevision, binding.revision);
  assert.equal(build.sourceBuildDigest, binding.sourceBuildDigest);
  assert.equal(build.nodeDigest, binding.environment.node.digest);
  assert.deepEqual(build.pristineScenarioIdentity, binding.identity);
  if (capture) {
    assertCanonicalFixtureInputs({
      scenario: launch.scenario,
      projectRoot: launch.cwd,
      skillRoot: join(launch.attemptRoot, 'skill'),
    });
    assert.deepEqual(
      pristineScenarioBuildIdentity(suite, binding.identity.scenario, skillRoot),
      binding.identity,
    );
  }
  assert.deepEqual(build.launch, {
    argv: [binding.environment.node.path, 'build.mjs'],
    cwd: root,
    env: {
      PATH: binding.path,
      EFFECTIVE_FLOW_BUILD_OUTPUT_ROOT: output,
      EFFECTIVE_FLOW_BUILD_GIT_HASH: 'eval',
    },
  });
  assert.deepEqual(build.outputDigests, {
    stdout: digest(input('builder.stdout.txt')),
    stderr: digest(input('builder.stderr.txt')),
  });
  assert.equal(build.portableMembershipDigest, reference.portableMembershipDigest);
  assert.equal(build.portableMembershipDigest, digest(JSON.stringify(membership(skillRoot))));
}

function verifyNative(input) {
  assert.equal(input('stderr.txt').length, 0, 'fixture Git native diagnostics are not empty');
  const events = input('stdout.jsonl').toString().trimEnd().split('\n').map(JSON.parse);
  const marks = ['thread.started', 'turn.started', 'turn.completed'];
  const types = events.map((event) => event.type);
  assert.deepEqual(
    types.filter((type) => marks.includes(type)),
    marks,
  );
  assert.equal(types.at(-1), 'turn.completed');
  for (const event of events) {
    assert.equal(typeof event.type, 'string');
    assert.ok(
      !['error', 'turn.failed', 'refusal'].includes(event.type) &&
        !event.error &&
        !event.item?.error &&
        !['error', 'refusal'].includes(event.item?.type) &&
        !event.item?.content?.some?.((part) => part?.type === 'refusal'),
    );
  }
  const start = types.indexOf('turn.started');
  const messages = events.flatMap((event, index) => {
    if (event.type !== 'item.completed' || event.item?.type !== 'agent_message') return [];
    assert.ok(index > start);
    return [event.item.text];
  });
  const last = messages.at(-1);
  assert.ok(
    typeof last === 'string' &&
      last.trim() &&
      !/^\s*(?:(?:sorry[,\s]+)?I (?:can(?:not|'t)|won't|am unable to) (?:assist|help|comply)\b)/i.test(
        last,
      ),
  );
  assert.deepEqual(input('last-message.txt'), Buffer.from(last));
  const cleanExit = (exit) =>
    exit.code === 0 && exit.signal === null && exit.interrupted === null && positivePid(exit.pid);
  const wrapper = json(input('wrapper-exit.json'));
  const cleanup = json(input('wrapper-cleanup.json'));
  assert.ok(cleanExit(json(input('native-exit.json'))));
  assert.ok(cleanExit(wrapper) && wrapper.wrapperClosed === true && wrapper.wrapperError === null);
  assert.ok(
    cleanup.status === 'confirmed' &&
      cleanup.phase === 'armed' &&
      cleanup.groupState === 'gone' &&
      positivePid(cleanup.childPgid),
  );
  const worker = json(input('worker-start.json'));
  assert.equal(worker.ownerPid, wrapper.pid);
  assert.equal(worker.childPgid, cleanup.childPgid);
  assert.notEqual(worker.ownerPid, worker.childPgid);
  physical(cleanup.profilePath, { directory: true, privateFile: true });
  const profile = trusted(cleanup.profilePath);
  const record = json(profile(RECORD));
  assert.equal(record.ownerPid, worker.ownerPid);
  assert.equal(record.childPgid, worker.childPgid);
  assert.equal(record.phase, 'armed');
  const cleanupBytes = profile(RECEIPT);
  const cleaned = json(cleanupBytes);
  assert.equal(cleanup.digest, digest(cleanupBytes));
  assert.equal(cleanup.path, join(cleanup.profilePath, RECEIPT));
  assert.equal(cleaned.profileId, record.id);
  assert.equal(cleaned.schema, 1);
  assert.ok(Number.isFinite(Date.parse(cleaned.cleanedAt)));
  assert.deepEqual(
    cleaned.caches,
    CACHE_PATHS.map((parts) => ({ path: parts.join('/'), status: 'removed' })),
  );
  return { worker, cleanup, cleanedAt: Date.parse(cleaned.cleanedAt) };
}

function replayEvaluation(input, launch, identity) {
  const scenario = launch.scenario;
  const fixture = json(read(join(suite.root, 'fixtures', scenario + '.json')));
  const sealed = suite.sealedEvidence.required(scenario) ? input('sealed-observation.json') : null;
  if (sealed) assert.deepEqual(Buffer.from(json(sealed).lastMessage), input('last-message.txt'));
  return evaluateEvidence(suite, {
    scenario,
    logText: input('tracker-calls.jsonl').toString(),
    fixture,
    projectRoot: launch.cwd,
    buildIdentity: identity,
    expectedBuildIdentity: identity,
    answerableOperations: new Set(Object.keys(fixture.operations ?? {})),
    auxiliaryText: suite.auxiliaryEvidence.required(scenario)
      ? input('iterate-calls.jsonl').toString()
      : null,
    sealedEvidenceText: sealed?.toString() ?? null,
  });
}

function replay({ evidenceRoot, launch, collect, capture = false, completedAt = Date.now() }) {
  ownEvidence(evidenceRoot, launch.attemptRoot);
  const input = trusted(evidenceRoot);
  const attestation = collect(evidenceRoot, launch, policy);
  assert.deepEqual(json(input('fixture-git-attestation.json')), attestation);
  const { worker, cleanup, cleanedAt } = verifyNative(input);
  const receipt = json(input('fixture-git-qualification.json'));
  const { binding, worker: observed } = receipt.process;
  const admission = json(input('admission.json'));
  const audit = json(input('launch-audit.json'));
  for (const [key, value] of Object.entries(admission)) assert.deepEqual(audit[key], value);
  assert.equal(admission.schemaVersion, 1);
  assert.equal(admission.recordingPolicy, policy);
  assert.equal(admission.scenario, launch.scenario);
  assert.equal(admission.revision, binding.revision);
  assert.equal(admission.buildDigest, binding.identity.digest);
  assert.equal(admission.promptDigest, observed.promptDigest);
  assert.equal(admission.slot, observed.slot);
  assert.equal(admission.configDigest, worker.configDigest);
  assert.equal(audit.owner, worker.ownerPid);
  assert.equal(observed.ownerPid, worker.ownerPid);
  assert.equal(observed.childPgid, worker.childPgid);
  assert.equal(dirname(launch.home), cleanup.profilePath);
  assert.equal(launch.codexHome, join(cleanup.profilePath, 'codex-home'));
  assert.deepEqual(audit.launch, launch);
  assert.deepEqual(audit.actualArgv, receipt.argv);
  assert.equal(audit.transportQualificationDigest, attestation.qualificationDigest);
  const { verifiedAt, ...baseQualification } = audit.attestation;
  assert.deepEqual(baseQualification, binding.qualification);
  assert.ok(Date.parse(verifiedAt) <= Date.parse(observed.verifiedAt));
  assert.ok(Date.parse(observed.verifiedAt) <= cleanedAt && cleanedAt <= completedAt);
  assertFixtureGitReference(admission.referenceBuild, binding, launch, capture);
  if (capture) {
    const source = committedSource(binding.environment.git.path);
    assert.equal(source.revision, binding.revision);
    assert.equal(source.sourceBuildDigest, binding.sourceBuildDigest);
    assert.equal(digest(read(launch.stdinPath)), observed.promptDigest);
    assert.equal(
      digest(read(join(launch.attemptRoot, 'fixture.json'))),
      binding.environment.fixture,
    );
    assert.deepEqual(
      scenarioBuildIdentity(suite, launch.scenario, join(launch.attemptRoot, 'skill')),
      binding.identity,
    );
    for (const name of [
      'host-receipt.json',
      'seal.json',
      'trace/sealed-observation.json',
      'trace/tracker-calls.jsonl.lock',
    ]) {
      assert.ok(
        !existsSync(join(launch.attemptRoot, name)),
        'fixture Git qualification attempt was already recorded',
      );
    }
    write(
      evidenceRoot,
      'tracker-calls.jsonl',
      read(join(launch.attemptRoot, 'trace', 'tracker-calls.jsonl')),
    );
    if (suite.auxiliaryEvidence.required(launch.scenario)) {
      write(
        evidenceRoot,
        'iterate-calls.jsonl',
        read(join(launch.attemptRoot, 'trace', 'iterate-calls.jsonl')),
      );
    }
    if (suite.sealedEvidence.required(launch.scenario)) {
      const sealed = suite.sealedEvidence.capture({
        scenario: launch.scenario,
        paths: { attemptRoot: launch.attemptRoot },
        lastMessagePath: launch.lastMessagePath,
      });
      write(evidenceRoot, 'sealed-observation.json', sealed);
    }
  }
  const evaluation = replayEvaluation(input, launch, binding.identity);
  if (capture && !existsSync(join(evidenceRoot, 'evaluation.json')))
    write(evidenceRoot, 'evaluation.json', jsonBytes(evaluation));
  assert.deepEqual(json(input('evaluation.json')), evaluation);
  assert.deepEqual(evaluation.validityProblems, []);
  assert.deepEqual(evaluation.findings, []);
  return receipt;
}

function artifactPins(input, scenario) {
  return Object.fromEntries(artifactNames(scenario).map((name) => [name, digest(input(name))]));
}

export function writeNativePrequalification({ evidenceRoot, launch, collect }) {
  replay({ evidenceRoot, launch, collect, capture: true });
  const proof = jsonBytes({
    schema: proofSchema,
    artifacts: artifactPins(trusted(evidenceRoot), launch.scenario),
    completedAt: new Date().toISOString(),
  });
  write(evidenceRoot, proofName, proof);
  return { path: join(evidenceRoot, proofName), digest: digest(proof) };
}

export function verifyNativePrequalification({
  proof,
  currentEvidenceRoot,
  launch,
  context,
  processBinding,
  collect,
}) {
  assert.ok(
    sameKeys(proof ?? {}, ['evidenceRoot', 'pin']) &&
      typeof proof.pin === 'string' &&
      digestPattern.test(proof.pin),
    'fixture Git recording requires an independently supplied native proof pin',
  );
  const { evidenceRoot, pin } = proof;
  ownEvidence(evidenceRoot, launch.attemptRoot);
  assert.ok(disjoint(evidenceRoot, currentEvidenceRoot));
  const input = trusted(evidenceRoot);
  const bytes = input(proofName);
  assert.equal(digest(bytes), pin, 'fixture Git native proof pin mismatch');
  const witness = json(bytes);
  assert.ok(
    sameKeys(witness, ['schema', 'artifacts', 'completedAt']) && witness.schema === proofSchema,
  );
  const actual = artifactPins(input, launch.scenario);
  assert.deepEqual(witness.artifacts, actual, 'fixture Git native proof artifacts changed');
  const prior = json(input('launch-audit.json')).launch;
  assert.equal(prior.scenario, launch.scenario);
  assert.equal(prior.suite, launch.suite);
  assert.deepEqual(prior.profile, launch.profile);
  assert.ok(
    disjoint(launch.attemptRoot, prior.attemptRoot),
    'fixture Git qualification attempt cannot be recorded',
  );
  const receipt = json(input('fixture-git-qualification.json'));
  assert.equal(receipt.recordingPolicy, policy, 'fixture Git prior proof has the wrong policy');
  assert.equal(receipt.phase, 'qualification', 'fixture Git prior proof is not a qualification');
  assert.deepEqual(
    receipt.process.binding,
    context.binding,
    'fixture Git prior qualification has different source, build, toolchain or base policy binding',
  );
  assert.deepEqual(
    receipt.processBinding,
    processBinding,
    'fixture Git prior qualification has different seed commits',
  );
  const completed = Date.parse(witness.completedAt);
  const verified = Date.parse(receipt.process.worker.verifiedAt);
  const now = Date.now();
  assert.ok(
    verified <= completed &&
      completed <= now &&
      now < Date.parse(context.binding.qualification.expiresAt) &&
      now - completed < 86_400_000,
    'fixture Git native prequalification is stale or unordered',
  );
  replay({ evidenceRoot, launch: prior, collect, completedAt: completed });
}
