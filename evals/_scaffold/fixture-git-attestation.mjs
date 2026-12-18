import { sameKeys } from './profile.mjs';

export const FIXTURE_GIT_POLICY = 'fixture-git-relay-v1';
export const FIXTURE_GIT_REPAIR_FETCH_POLICY = 'fixture-git-repair-fetch-v1';
export const FIXTURE_GIT_REPAIR_FETCH_SCENARIO = 'repeated-ineffective-repair-stops';
export const FIXTURE_GIT_FETCH_POLICY = 'fixture-git-fetch-v1';
export const FIXTURE_GIT_FETCH_SCENARIOS = Object.freeze([
  'merge-proceeds',
  'plan-closeout-plan-only-merges',
]);
export const FIXTURE_GIT_SCENARIO = 'repair-after-base-merge-merges';
export const FIXTURE_GIT_RECEIPT_KEY = 'fixtureGit';

const keys = ['qualificationDigest', 'operationAuditDigest', 'nativeOutputDigest'];
const digest = /^sha256:[0-9a-f]{64}$/;

export function fixtureGitPolicyEnabled(profile) {
  return (
    typeof profile?.toolPolicy === 'string' &&
    profile.toolPolicy
      .split(';')
      .some((token) =>
        [FIXTURE_GIT_POLICY, FIXTURE_GIT_FETCH_POLICY, FIXTURE_GIT_REPAIR_FETCH_POLICY].includes(
          token,
        ),
      )
  );
}

export function assertFixtureGitScope(suite, scenarios, profile) {
  const tokens = typeof profile?.toolPolicy === 'string' ? profile.toolPolicy.split(';') : [];
  const repair = tokens.filter((token) => token === FIXTURE_GIT_POLICY).length;
  const fetch = tokens.filter((token) => token === FIXTURE_GIT_FETCH_POLICY).length;
  const repairFetch = tokens.filter((token) => token === FIXTURE_GIT_REPAIR_FETCH_POLICY).length;
  if (repair + fetch + repairFetch === 0) return;
  if (
    repair + fetch + repairFetch !== 1 ||
    suite.name !== 'merge-gate' ||
    scenarios.length !== 1 ||
    (repair === 1
      ? scenarios[0] !== FIXTURE_GIT_SCENARIO
      : fetch === 1
        ? !FIXTURE_GIT_FETCH_SCENARIOS.includes(scenarios[0])
        : scenarios[0] !== FIXTURE_GIT_REPAIR_FETCH_SCENARIO)
  ) {
    throw new Error('fixture Git recording profile is outside its permitted scenario');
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
