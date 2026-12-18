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
