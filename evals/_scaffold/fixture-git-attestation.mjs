import { sameKeys } from './profile.mjs';

export const FIXTURE_GIT_POLICY = 'fixture-git-relay-v1';
export const FIXTURE_GIT_REPAIR_FETCH_POLICY = 'fixture-git-repair-fetch-v1';
export const FIXTURE_GIT_REPAIR_FETCH_SCENARIO = 'repeated-ineffective-repair-stops';
export const FIXTURE_GIT_FETCH_POLICY = 'fixture-git-fetch-v1';
export const FIXTURE_GIT_FETCH_SCENARIOS = Object.freeze(['merge-proceeds']);
export const FIXTURE_GIT_PROCESS_FETCH_POLICY = 'fixture-git-process-fetch-v1';
export const FIXTURE_GIT_PROCESS_FETCH_SCENARIOS = Object.freeze([
  'bot-login-excluded',
  'configured-reviewer-set-aside-blocks',
  'draft-ready-non-interactive-never-marks',
  'draft-ready-redispatch-marks-ready',
  'forgejo-wip-draft-marks-ready',
  'guard-blocks-merge',
  'merge-proceeds',
  'nested-spawn-abort-runs-inline',
  'no-ci-policy-unattended-merges',
  'non-interactive-dispatch-reports',
  'plan-closeout-build-pr-merges',
  'plan-closeout-non-interactive-blocks',
  'presence-notice-names-other-run',
  'unreported-checks-at-phase-four',
]);
export const FIXTURE_GIT_BASE_FETCH_POLICY = 'fixture-git-base-fetch-v1';
export const FIXTURE_GIT_BASE_FETCH_SCENARIOS = Object.freeze(['no-ci-policy-flag-absent-blocks']);
export const FIXTURE_GIT_SCENARIO = 'repair-after-base-merge-merges';
export const FIXTURE_GIT_RECEIPT_KEY = 'fixtureGit';

const policies = new Map([
  [FIXTURE_GIT_POLICY, { mode: 'repair', scenarios: [FIXTURE_GIT_SCENARIO] }],
  [
    FIXTURE_GIT_REPAIR_FETCH_POLICY,
    { mode: 'repair-fetch', scenarios: [FIXTURE_GIT_REPAIR_FETCH_SCENARIO] },
  ],
  [FIXTURE_GIT_FETCH_POLICY, { mode: 'fetch', scenarios: FIXTURE_GIT_FETCH_SCENARIOS }],
  [
    FIXTURE_GIT_PROCESS_FETCH_POLICY,
    { mode: 'process-fetch', scenarios: FIXTURE_GIT_PROCESS_FETCH_SCENARIOS },
  ],
  [
    FIXTURE_GIT_BASE_FETCH_POLICY,
    { mode: 'base-fetch', scenarios: FIXTURE_GIT_BASE_FETCH_SCENARIOS },
  ],
]);
const keys = ['qualificationDigest', 'operationAuditDigest', 'nativeOutputDigest'];
const digest = /^sha256:[0-9a-f]{64}$/;

function fixtureGitTokens(profile) {
  const tokens = typeof profile?.toolPolicy === 'string' ? profile.toolPolicy.split(';') : [];
  return tokens.filter((token) => policies.has(token));
}

export function fixtureGitPolicyEnabled(profile) {
  return fixtureGitTokens(profile).length > 0;
}

export function fixtureGitMode(policy, suite, scenario) {
  const binding = policies.get(policy);
  if (!binding) throw new Error('unknown fixture Git policy');
  if (suite !== 'merge-gate' || !binding.scenarios.includes(scenario)) {
    throw new Error('fixture Git recording profile is outside its permitted scenario');
  }
  return binding.mode;
}

export function assertFixtureGitScope(suite, scenarios, profile) {
  const tokens = fixtureGitTokens(profile);
  if (tokens.length === 0) return;
  if (tokens.length !== 1 || scenarios.length !== 1) {
    throw new Error('fixture Git recording profile is outside its permitted scenario');
  }
  fixtureGitMode(tokens[0], suite.name, scenarios[0]);
}

export function assertFixtureGitAttestation(attestation, profile) {
  const expected = fixtureGitTokens(profile).includes(FIXTURE_GIT_PROCESS_FETCH_POLICY)
    ? [...keys, 'prequalificationDigest']
    : keys;
  if (
    !attestation ||
    typeof attestation !== 'object' ||
    Array.isArray(attestation) ||
    !sameKeys(attestation, expected) ||
    !expected.every((key) => typeof attestation[key] === 'string' && digest.test(attestation[key]))
  ) {
    throw new Error(
      'fixture Git recording requires the native output, qualification and operation digests',
    );
  }
}
