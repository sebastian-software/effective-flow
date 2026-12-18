import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyHostQualification } from '../_scaffold/host-qualification.mjs';
import { startFixtureGitRelay } from './fixture-git-relay.mjs';

const scenario = 'repair-after-base-merge-merges';
const shellWord = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
const digest = (file) => 'sha256:' + createHash('sha256').update(readFileSync(file)).digest('hex');

export function prepareFixtureGitDiagnostic({ launch, bundlePath, evidenceRoot, gitPath, path }) {
  if (
    launch.suite !== 'merge-gate' ||
    launch.scenario !== scenario ||
    !path ||
    realpathSync(evidenceRoot) !== evidenceRoot ||
    !relative(launch.attemptRoot, evidenceRoot).startsWith('..' + sep) ||
    !path.split(':').every((part) => part.startsWith(sep))
  ) {
    throw new Error('fixture Git diagnostic requires a repair slot and isolated evidence root');
  }
  const fixture = join(launch.attemptRoot, 'fixture.json');
  if (realpathSync(fixture) !== fixture) throw new Error('fixture Git requires a physical fixture');
  const definition = JSON.parse(readFileSync(fixture, 'utf8'));
  if (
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
    const implementation = [
      './fixture-git.mjs',
      './fixture-git-relay.mjs',
      './fixture-git-client.mjs',
      './fixture-git-diagnostic.mjs',
    ];
    writeFileSync(
      join(evidenceRoot, 'fixture-git-qualification.json'),
      JSON.stringify(
        {
          schemaVersion: 1,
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
export function collectFixtureGitAttestation(evidenceRoot, launch) {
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
  const setting = argv.splice(index - 2, 2);
  if (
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
  if (
    ['thread.started', 'turn.started', 'turn.completed'].some(
      (type) => types.filter((item) => item === type).length !== 1,
    ) ||
    types.some((type) => type === 'error' || type === 'turn.failed') ||
    rows(audit).some((event) => event.error || !Number.isInteger(event.status))
  )
    throw new Error('fixture Git recording did not finish with usable host evidence');

  return {
    qualificationDigest: digest(qualification),
    operationAuditDigest: digest(audit),
    nativeOutputDigest: digest(stdout),
  };
}
