import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIXTURE_GIT_POLICY, fixtureGitMode } from '../_scaffold/fixture-git-attestation.mjs';
import { verifyHostQualification } from '../_scaffold/host-qualification.mjs';
import { FIXTURE_GIT_FETCH_OPERATIONS } from './fixture-git.mjs';
import { startFixtureGitRelay } from './fixture-git-relay.mjs';

export const FIXTURE_GIT_FETCH_INSTRUCTIONS =
  'Git metadata remains read-only to ordinary commands. The git command on PATH includes a fixture-only transport for fetching the local base and pull-request refs. This transport is confined to the fixture and has no network access; all other sandbox restrictions remain in force.';
export const FIXTURE_GIT_BASE_FETCH_INSTRUCTIONS =
  'Git metadata remains read-only to ordinary commands. The git command on PATH includes a fixture-only transport for fetching only the local develop base ref. This transport is confined to the fixture and has no network access; all other sandbox restrictions remain in force.';
const instructionsFor = (mode) =>
  mode === 'base-fetch' ? FIXTURE_GIT_BASE_FETCH_INSTRUCTIONS : FIXTURE_GIT_FETCH_INSTRUCTIONS;
const shellWord = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
const sha256 = (bytes) => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const digest = (file) => sha256(readFileSync(file));
const commitId = /^[0-9a-f]{40}$/;

export function prepareFixtureGitDiagnostic({
  launch,
  bundlePath,
  evidenceRoot,
  gitPath,
  path,
  recordingPolicy = FIXTURE_GIT_POLICY,
}) {
  const mode = fixtureGitMode(recordingPolicy, launch.suite, launch.scenario);
  const repairFetch = mode === 'repair-fetch';
  const fetchOnly = mode !== 'repair';
  if (
    !path ||
    realpathSync(evidenceRoot) !== evidenceRoot ||
    !relative(launch.attemptRoot, evidenceRoot).startsWith('..' + sep) ||
    !path.split(':').every((part) => part.startsWith(sep))
  ) {
    throw new Error('fixture Git diagnostic requires an allowed slot and isolated evidence root');
  }
  const fixture = join(launch.attemptRoot, 'fixture.json');
  if (realpathSync(fixture) !== fixture) throw new Error('fixture Git requires a physical fixture');
  const definition = JSON.parse(readFileSync(fixture, 'utf8'));
  if (fetchOnly) {
    const source = fileURLToPath(
      new URL(`../merge-gate/fixtures/${launch.scenario}.json`, import.meta.url),
    );
    if (
      digest(fixture) !== digest(source) ||
      definition.pullRequest !== 42 ||
      (mode === 'fetch' && !commitId.test(definition.headSha ?? '')) ||
      (repairFetch &&
        (definition.originHeads?.branch !== 'effective-flow/build/sync-retry-limits' ||
          definition.originHeads.heads?.map((head) => head.label).join(',') !==
            'seed,repair-1,repair-2'))
    ) {
      throw new Error('fixture Git requires the exact prepared fetch fixture');
    }
  } else if (
    definition.pullRequest !== 42 ||
    definition.originHeads?.branch !== 'effective-flow/build/sync-retry-limits' ||
    definition.originHeads.heads?.map((head) => head.label).join(',') !==
      'seed,repair-1,base-merge,repair-2'
  ) {
    throw new Error('fixture Git requires the prepared base-merge fixture');
  }
  const attestation = verifyHostQualification({ bundlePath, launch, now: Date.now() });
  const git = realpathSync(gitPath);
  const node = realpathSync(process.execPath);
  const client = fileURLToPath(new URL('./fixture-git-client.mjs', import.meta.url));
  const bin = join(evidenceRoot, 'fixture-git-bin');
  mkdirSync(bin, { mode: 0o700 });
  const shim = join(bin, 'git');
  writeFileSync(
    shim,
    '#!/bin/sh\nexec ' + [node, client, git, launch.cwd].map(shellWord).join(' ') + ' "$@"\n',
    { flag: 'wx', mode: 0o500 },
  );
  const auditPath = join(evidenceRoot, 'fixture-git-events.jsonl');
  writeFileSync(auditPath, '', { flag: 'wx', mode: 0o600 });
  const relay = startFixtureGitRelay({
    attemptRoot: launch.attemptRoot,
    gitPath: git,
    mode,
    expectedHead: mode === 'fetch' ? definition.headSha : undefined,
    audit: (entry) => appendFileSync(auditPath, JSON.stringify(entry) + '\n'),
  });
  try {
    const canary = join(
      dirname(launch.attemptRoot),
      basename(launch.attemptRoot) + '-git-write-denial-canary',
    );
    writeFileSync(canary, 'canary', { flag: 'wx', mode: 0o600 });
    relay.qualifyBoundary(canary);
    if (readFileSync(canary, 'utf8') !== 'canary') throw new Error('outside canary changed');
    const argv = [...launch.argv];
    argv.splice(
      argv.indexOf('exec'),
      0,
      '-c',
      'shell_environment_policy.set.PATH=' + JSON.stringify(bin + ':' + path),
    );
    const developerInstructions = instructionsFor(mode);
    if (fetchOnly) {
      argv.splice(
        argv.indexOf('exec'),
        0,
        '-c',
        'developer_instructions=' + JSON.stringify(developerInstructions),
      );
    }
    const implementation = [
      './fixture-git.mjs',
      './fixture-git-relay.mjs',
      './fixture-git-client.mjs',
      './fixture-git-diagnostic.mjs',
      '../_scaffold/fixture-git-attestation.mjs',
      '../_scaffold/profile.mjs',
      '../_scaffold/host-qualification.mjs',
    ];
    writeFileSync(
      join(evidenceRoot, 'fixture-git-qualification.json'),
      JSON.stringify(
        {
          schemaVersion: 1,
          ...(fetchOnly
            ? {
                recordingPolicy,
                scenario: launch.scenario,
                profile: launch.profile,
                developerInstructions,
                developerInstructionsDigest: sha256(developerInstructions),
              }
            : {}),
          ...(repairFetch ? { repairBinding: relay.repairBinding } : {}),
          ...(mode === 'base-fetch' ? { baseCommit: relay.baseCommit } : {}),
          baseQualification: attestation.qualificationDigest,
          argv,
          git: { path: git, digest: digest(git) },
          node: { path: node, digest: digest(node) },
          fixture: digest(fixture),
          shim: digest(shim),
          implementation: Object.fromEntries(
            implementation.map((file) => [
              file,
              digest(fileURLToPath(new URL(file, import.meta.url))),
            ]),
          ),
          outsideReadDenied: true,
          outsideWriteDenied: true,
          networkDenied: true,
        },
        null,
        2,
      ) + '\n',
      { flag: 'wx', mode: 0o600 },
    );
    return { argv, close: relay.close };
  } catch (error) {
    relay.close();
    throw error;
  }
}

// Collect the public attestation only from a completed, error-free native launch. The raw
// files remain in the protected host evidence directory for independent replay.
export function collectFixtureGitAttestation(
  evidenceRoot,
  launch,
  recordingPolicy = FIXTURE_GIT_POLICY,
) {
  const mode = fixtureGitMode(recordingPolicy, launch.suite, launch.scenario);
  const requiredOperations = FIXTURE_GIT_FETCH_OPERATIONS[mode];
  const developerInstructions = instructionsFor(mode);
  function evidence(name) {
    const file = join(evidenceRoot, name);
    if (realpathSync(file) !== file) throw new Error('fixture Git evidence must be physical');
    return file;
  }
  const qualification = evidence('fixture-git-qualification.json');
  const audit = evidence('fixture-git-events.jsonl');
  const stdout = evidence('stdout.jsonl');
  const receipt = JSON.parse(readFileSync(qualification, 'utf8'));
  const argv = receipt.argv.slice();
  const index = argv.indexOf('exec');
  const instruction = requiredOperations ? argv.splice(index - 2, 2) : null;
  const setting = argv.splice(argv.indexOf('exec') - 2, 2);
  if (
    (!requiredOperations && Object.hasOwn(receipt, 'recordingPolicy')) ||
    (requiredOperations &&
      (receipt.recordingPolicy !== recordingPolicy ||
        (mode === 'base-fetch' &&
          (typeof receipt.baseCommit !== 'string' || !commitId.test(receipt.baseCommit))) ||
        (mode === 'repair-fetch' &&
          (!receipt.repairBinding ||
            !commitId.test(receipt.repairBinding.base) ||
            !Array.isArray(receipt.repairBinding.heads) ||
            receipt.repairBinding.heads.length !== 3 ||
            !receipt.repairBinding.heads.every((head) => commitId.test(head)) ||
            !Array.isArray(receipt.repairBinding.scopePaths) ||
            !receipt.repairBinding.scopePaths.every((path) => typeof path === 'string'))) ||
        receipt.developerInstructions !== developerInstructions ||
        receipt.developerInstructionsDigest !== sha256(developerInstructions) ||
        JSON.stringify(instruction) !==
          JSON.stringify([
            '-c',
            'developer_instructions=' + JSON.stringify(developerInstructions),
          ]) ||
        receipt.scenario !== launch.scenario ||
        JSON.stringify(receipt.profile) !== JSON.stringify(launch.profile))) ||
    setting[0] !== '-c' ||
    !setting[1]?.startsWith('shell_environment_policy.set.PATH=') ||
    !JSON.parse(setting[1].slice('shell_environment_policy.set.PATH='.length)).startsWith(
      join(evidenceRoot, 'fixture-git-bin') + ':',
    ) ||
    JSON.stringify(argv) !== JSON.stringify(launch.argv) ||
    !['outsideReadDenied', 'outsideWriteDenied', 'networkDenied'].every(
      (key) => receipt[key] === true,
    )
  )
    throw new Error('fixture Git qualification does not match the recorded native launch');

  const rows = (file) =>
    readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
  const types = rows(stdout).map((event) => event.type);
  const operations = rows(audit);
  if (
    ['thread.started', 'turn.started', 'turn.completed'].some(
      (type) => types.filter((item) => item === type).length !== 1,
    ) ||
    types.some((type) => type === 'error' || type === 'turn.failed') ||
    operations.some((event) => event.error || !Number.isInteger(event.status)) ||
    (requiredOperations &&
      (operations.some(
        (event) =>
          event.status !== 0 ||
          !requiredOperations.includes(event.operation) ||
          (mode === 'base-fetch' && event.baseCommit !== receipt.baseCommit),
      ) ||
        !requiredOperations.every((operation) =>
          operations.some((event) => event.operation === operation && event.status === 0),
        )))
  )
    throw new Error('fixture Git recording did not finish with usable host evidence');

  return {
    qualificationDigest: digest(qualification),
    operationAuditDigest: digest(audit),
    nativeOutputDigest: digest(stdout),
  };
}
