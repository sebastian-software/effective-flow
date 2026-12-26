#!/usr/bin/env node
// Read-only identity preparation. The baseline has its own built file set and never loads the
// candidate helper; the candidate uses the shared scaffold's authoritative normalization.
import { resolve } from 'node:path';
import { pristineScenarioBuildIdentity } from '../_scaffold/build-identity.mjs';
import suite from './suite.config.mjs';
import { baselineBuildIdentity } from './_scaffold/baseline-identity.mjs';

try {
  const [baselineRoot, candidateRoot, ...rest] = process.argv.slice(2);
  if (!baselineRoot || !candidateRoot || rest.length)
    throw Error(
      'usage: node evals/build-context/identity.mjs BASELINE_PORTABLE_SKILL CANDIDATE_PORTABLE_SKILL',
    );
  const candidate = pristineScenarioBuildIdentity(
    suite,
    'approved-single-module',
    resolve(candidateRoot),
  );
  const baseline = baselineBuildIdentity(suite, resolve(baselineRoot));
  process.stdout.write(
    JSON.stringify(
      {
        baselineIdentity: baseline,
        candidateIdentity: candidate,
        instrumentDigest: candidate.instrument.digest,
      },
      null,
      2,
    ) + '\n',
  );
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
