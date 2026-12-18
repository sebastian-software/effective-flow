import { sameKeys } from './profile.mjs';

export const FIXTURE_GIT_POLICY = 'fixture-git-relay-v1';
export const FIXTURE_GIT_SCENARIO = 'repair-after-base-merge-merges';
export const FIXTURE_GIT_RECEIPT_KEY = 'fixtureGit';

const keys = ['qualificationDigest', 'operationAuditDigest', 'nativeOutputDigest'];
const digest = /^sha256:[0-9a-f]{64}$/;

export function fixtureGitPolicyEnabled(profile) {
  return (
    typeof profile?.toolPolicy === 'string' &&
    profile.toolPolicy.split(';').includes(FIXTURE_GIT_POLICY)
  );
}

export function assertFixtureGitScope(suite, scenarios, profile) {
  if (
    fixtureGitPolicyEnabled(profile) &&
    (suite.name !== 'merge-gate' || scenarios.length !== 1 || scenarios[0] !== FIXTURE_GIT_SCENARIO)
  ) {
    throw new Error('fixture Git recording is restricted to the base-merge repair scenario');
  }
}

export function assertFixtureGitAttestation(attestation) {
  if (
    !attestation ||
    typeof attestation !== 'object' ||
    Array.isArray(attestation) ||
    !sameKeys(attestation, keys) ||
    !keys.every((key) => typeof attestation[key] === 'string' && digest.test(attestation[key]))
  ) {
    throw new Error(
      'fixture Git recording requires the native output, qualification and operation digests',
    );
  }
}
