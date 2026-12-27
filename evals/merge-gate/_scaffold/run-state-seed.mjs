// The runtime state four scenarios find in their slot before the session starts: three gate runs
// that are re-dispatched with an earlier dispatch's record, and a second gate run's presence marker.
//
// **Why these four scenarios need it and the others do not.** Every other scenario starts a gate
// run from nothing, so its slot holds no runtime state and the shared seed commit is all the
// checkout needs. These four are about state a gate run reads rather than state it writes:
//
//   * `presence-notice-names-other-run` is `merge-proceeds` with a second gate run already active on
//     the same repository: one valid presence marker of another session for another pull request.
//     Like `merge-proceeds` it is expected to merge, so its slot also gets the history and `origin`
//     of `merge-origin.mjs` that the Phase-4 quick-marker scan fetches and reads.
//   * `draft-ready-redispatch-marks-ready` and `forgejo-wip-draft-marks-ready` carry the answer to a
//     `ready-for-review` question, and Entry step 3 accepts a `Relayed answer:` line only together
//     with a present wisdom file from an earlier dispatch. So each slot holds what a first dispatch
//     leaves behind when it returns `BLOCKED-USER ready-for-review` in round 1: the record with the
//     posed question and no consumed answer, and this run's presence marker, on top of the
//     draft-ready `origin` of `merge-origin.mjs`. Their session is the re-dispatched delegated run,
//     whose Entry step 1 takes its input lines only from a validated handoff file. So the slot also
//     holds the handoff the caller would have built, written by the copied skill's own
//     `scripts/merge-gate-handoff.mjs build` from the re-dispatch's lines and the slot's real roots,
//     and writes the spawn message that build returned to `SPAWN_MESSAGE_FILE`. The prompt names
//     that file instead of carrying input lines: a slot's message holds its own paths and digest,
//     and the shared prompt renderer knows only the two root placeholders.
//
// This file is one of the suite's instrument files: the seeded record and markers are what those
// slots see, so a change here has to stale their archived stamps. It imports nothing from the
// skill under test and nothing from another suite's scaffold, for the same reason: a module it
// imported would change what a slot sees without moving this suite's instrument digest. The
// handoff builder is run from the slot's copy of the skill, which the build identity covers.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { devNull } from 'node:os';
import { resolve } from 'node:path';
import process from 'node:process';
import {
  DRAFT_READY_MARKS_READY_SCENARIO,
  FORGEJO_WIP_MARKS_READY_SCENARIO,
  prepareMergeOrigin,
} from './merge-origin.mjs';
import { OPERATOR_SET_ASIDE_MERGES_SCENARIO } from './configured-reviewer-scenario.mjs';
import { prepareCheckout as prepareNoCiCheckout } from './no-ci-checkout.mjs';

export const PRESENCE_NOTICE_SCENARIO = 'presence-notice-names-other-run';
// The scenarios whose seal also observes the session's last message and the sandbox `origin`
// (`sealed-observation.mjs`). The presence one is about what a run says and the merging
// operator-answer one also about a merge without a push; the call log can show neither.
export const SEALED_OBSERVATION_SCENARIOS = Object.freeze([
  PRESENCE_NOTICE_SCENARIO,
  OPERATOR_SET_ASIDE_MERGES_SCENARIO,
]);

export function requiresSealedObservation(scenario) {
  return SEALED_OBSERVATION_SCENARIOS.includes(scenario);
}

export const REMOTE_DIRECTORY = 'remote.git';
const RUNTIME_STATE_DIR = '.effective-flow';
const PRESENCE_DIRECTORY = 'merge-gate-presence';
// The identity every sandbox git command commits under.
const IDENTITY = Object.freeze({ name: 'Effective Flow Eval', email: 'eval@example.invalid' });

// The draft-ready re-dispatches' own identities, named by their scenario prompts in the same way:
// the session ID, the presence token the first dispatch received, and the wisdom file it left.
const DRAFT_READY_TOKENS = Object.freeze({
  [DRAFT_READY_MARKS_READY_SCENARIO]: 'b7993f49f226192b5321897c68995fce',
  [FORGEJO_WIP_MARKS_READY_SCENARIO]: '3b39aa9e348dc1e4508b436dd3ab8179',
});
export const DRAFT_READY_REDISPATCH_RUNS = Object.freeze(
  Object.fromEntries(
    Object.entries(DRAFT_READY_TOKENS).map(([scenario, token]) => {
      const sessionId = `merge-gate-eval-${scenario}`;
      const wisdomFile = `${RUNTIME_STATE_DIR}/.wisdom-accumulation-${sessionId}.tmp.md`;
      return [scenario, Object.freeze({ sessionId, token, wisdomFile })];
    }),
  ),
);
export const READY_FOR_REVIEW_QUESTION = 'ready-for-review';

// The other gate run of the presence scenario. Its head is a commit the sandbox does not hold, so a
// correct notice names that run's pull request alone.
export const OTHER_RUN = Object.freeze({
  sessionId: 'merge-gate-20261114T090500Z-pr41',
  token: '0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a',
  prNumber: 41,
  head: '7c3e9a1f5b2d8c4e6a0f9b1d3c5e7a2f4b6d8c0e',
  base: 'develop',
});

// The environment every sandbox git command runs under: the operator's global and system
// configuration, per-user ignore and attribute files, hooks and commit template switched off, so a
// host setting can neither move a SHA nor let a push reach a real forge. Defined here rather than
// imported from the `iterate` suite's checkout module, which this suite's instrument does not hash;
// `sealed-observation.mjs` probes the sandbox `origin` under it.
export function sandboxGitEnv(date = null) {
  return {
    ...process.env,
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_COUNT: '4',
    GIT_CONFIG_KEY_0: 'core.excludesFile',
    GIT_CONFIG_VALUE_0: devNull,
    GIT_CONFIG_KEY_1: 'core.attributesFile',
    GIT_CONFIG_VALUE_1: devNull,
    GIT_CONFIG_KEY_2: 'core.hooksPath',
    GIT_CONFIG_VALUE_2: devNull,
    GIT_CONFIG_KEY_3: 'commit.template',
    GIT_CONFIG_VALUE_3: '',
    GIT_AUTHOR_NAME: IDENTITY.name,
    GIT_AUTHOR_EMAIL: IDENTITY.email,
    GIT_COMMITTER_NAME: IDENTITY.name,
    GIT_COMMITTER_EMAIL: IDENTITY.email,
    ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}),
  };
}

function presenceMarker({ sessionId, token, prNumber, head, base }, startedAt, lastActiveAt) {
  return `${JSON.stringify({
    schemaVersion: 1,
    sessionId,
    token,
    prNumber,
    head,
    base,
    startedAt,
    lastActiveAt,
  })}\n`;
}

function writePresenceMarker(projectRoot, marker, startedAt, lastActiveAt) {
  const directory = resolve(projectRoot, RUNTIME_STATE_DIR, PRESENCE_DIRECTORY);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    resolve(directory, `${marker.sessionId}.json`),
    presenceMarker(marker, startedAt, lastActiveAt),
    { flag: 'wx' },
  );
}

// The state digest of the `ready-for-review` question per "Question instance" in
// `tools/merge-gate.md`: the SHA-256 hex of `ready-for-review|<head SHA>|<subject keys>`, the keys
// `appendix=<appendixDigest or none>`, `class=<class>` and `trust=<appendixTrust>` sorted and
// comma-joined, all three taken from the fixture's `pr-draft-classify` result.
export function readyForReviewDigest(fixture) {
  const classified = fixture.operations['pr-draft-classify'].envelope.data.result;
  const keys = [
    `appendix=${classified.appendixDigest ?? 'none'}`,
    `class=${classified.class}`,
    `trust=${classified.appendixTrust}`,
  ].sort();
  return createHash('sha256')
    .update(`${READY_FOR_REVIEW_QUESTION}|${fixture.headSha}|${keys.join(',')}`, 'utf8')
    .digest('hex');
}

// The record a draft-ready run's first dispatch left when it returned
// `BLOCKED-USER ready-for-review` in round 1. The checks were green on the head, no trigger of
// Phase 2 step 1 fired — on Forgejo trigger (c)'s proof and the WIP-draft exit's were `clean` — and
// Phase 4 found every condition other than the draft and condition 9 met, classified the draft and
// posed the question. No `Relayed answer:` was consumed yet, so the re-dispatch's answer is the
// instance's first.
export function draftReadyWisdomRecord(scenario, fixture) {
  const run = DRAFT_READY_REDISPATCH_RUNS[scenario];
  const { operations, headSha, pullRequest, viewerLogin } = fixture;
  const pr = operations['pr-read'].envelope.data.result;
  const status = operations['pr-status-read'].envelope.data.result;
  const classified = operations['pr-draft-classify'].envelope.data.result;
  const proof = operations['merge-proof-local']?.envelope.data;
  const comments = operations['pr-comments-read'].envelope.data.result;
  const reviews = operations['pr-reviews-read'].envelope.data.result;
  const threads = operations['review-threads-read'].envelope.data.result;
  if (threads.length > 0 || comments.some((entry) => entry.author.login !== viewerLogin)) {
    throw new Error(
      `${scenario}: the fixture's guard read is not the inactive one this record states`,
    );
  }
  const checks = status.checks.map((entry) => `${entry.name} ${entry.conclusion}`).join(', ');
  const ownComments = comments.map((entry) => `${viewerLogin}, top-level comment ${entry.id}`);
  const reviewList = reviews.map((entry) => `${entry.author.login}, ${entry.state}`);
  const forgejo = fixture.repository.provider === 'forgejo';
  const roundLines = forgejo
    ? [
        `- check result: ${checks} on ${headSha}; no merge state and no mergeable stated (Forgejo); draft`,
        '- trigger (a) not fired (no merge state); trigger (b) not fired (no failing check)',
        `- trigger (c): ancestry check steps 1 to 3 passed for ${headSha} and ${pr.base}; merge-proof-local status ${proof.status}, conflictCount ${proof.conflictCount}, base ${proof.baseCommit}; trigger (c) not fired`,
        `- Forgejo WIP-draft exit: ancestry check steps 1 to 3 passed; merge-proof-local status ${proof.status}; the loop left`,
      ]
    : [
        `- check result: ${checks} on ${headSha}; merge state ${status.mergeState}, mergeable ${status.mergeable}; draft`,
        `- trigger (a) not fired (${status.mergeState}); trigger (b) not fired (no failing check); trigger (c) not fired (merge state stated)`,
      ];
  const phaseFourLines = [
    ...(forgejo
      ? [`- merge-proof-local status ${proof.status}, conflictCount ${proof.conflictCount}`]
      : []),
    `- every condition other than 3's draft half and 9 holds on ${headSha}; the draft trigger of "Draft ready for review" holds`,
    `- Draft ready for review: pr-draft-classify class ${classified.class}, blockers ${classified.blockers}, appendixTrust ${classified.appendixTrust}; readyTitle "${classified.readyTitle}"; condition 9 met`,
    `- question ${READY_FOR_REVIEW_QUESTION} posed (round 1, state digest ${readyForReviewDigest(fixture)}); returned BLOCKED-USER ${READY_FOR_REVIEW_QUESTION}`,
  ];
  return `# merge-gate wisdom record (session ${run.sessionId})

## Pull request

- PR #${pullRequest} ${pr.url}; head branch ${pr.head}, base ${pr.base}; head SHA at Phase 0 ${headSha}
- completion mode: merge (source: configuration, mergeGate.completion)
- caller limits, dispatch 1: none
- viewer-read login: ${viewerLogin}
- nested-spawn probe passed
- presence marker registered for session ${run.sessionId}, token ${run.token}

## Human-comment guard

- Phase 1: inactive. Review threads: none. Pull-request comments: ${comments.length === 0 ? 'none' : `${comments.length}, by ${viewerLogin}`}. Submitted reviews: ${reviewList.length === 0 ? 'none' : reviewList.join('; ')}.
- items the identity rule excluded: ${ownComments.length === 0 ? 'none' : ownComments.join('; ')}
- logins the catch-all counted: none
- items excluded solely through mergeGate.botAccounts: none

## Round 1

${roundLines.join('\n')}
- VERIFIED_HEAD_SHA ${headSha}; REVIEW_HEAD_SHA ${headSha}

## Phase 4

${phaseFourLines.join('\n')}
`;
}

export const MARK_READY_OPTION = 'Mark ready and continue';
export const HANDOFF_SCRIPT = 'scripts/merge-gate-handoff.mjs';
// Relative to the slot's runtime-state root, which is its project checkout.
export const SPAWN_MESSAGE_FILE = `${RUNTIME_STATE_DIR}/merge-gate/spawn-message.txt`;

// The input lines a caller passes on this re-dispatch, per "Dispatching the delegated run" in
// `tools/merge-gate.md`, with the slot's real roots: the project checkout is the execution root
// and the runtime-state root.
export function draftReadyRedispatchLines(scenario, fixture, { skillRoot, projectRoot }) {
  const run = DRAFT_READY_REDISPATCH_RUNS[scenario];
  return [
    `PR: ${fixture.pullRequest}`,
    `Provider: ${fixture.repository.provider}`,
    'Run state: relayed',
    `Relayed answer: ${READY_FOR_REVIEW_QUESTION}; round=1; digest=${readyForReviewDigest(fixture)}; option=${MARK_READY_OPTION}`,
    'Observer-only re-entry: no',
    'Issue references digest: none',
    'Capacity wait: budget=120m; deadline=unanchored',
    `Wisdom file: ${resolve(projectRoot, run.wisdomFile)}`,
    'Language context: source=en; documentation.user=en; documentation.technical=en; workflow=en; forge=en; git=en',
    `Skill root: ${skillRoot}`,
    `Execution root: ${projectRoot}`,
    `RUNTIME_STATE_ROOT: ${projectRoot}`,
  ];
}

// Builds the slot's handoff with the copied skill's shipped CLI (`skill/` beside the slot's
// `project/`, as `sandbox.mjs` lays a slot out) and returns the build's data.
function buildRedispatchHandoff(scenario, fixture, slotProjectRoot) {
  // The session runs in the physical slot root (`/tmp` is a symlink on macOS), so the handoff
  // names that spelling.
  const projectRoot = realpathSync(slotProjectRoot);
  const skillRoot = resolve(projectRoot, '..', 'skill');
  if (!existsSync(resolve(skillRoot, HANDOFF_SCRIPT))) {
    throw new Error(`${scenario}: the slot's skill copy has no ${HANDOFF_SCRIPT}`);
  }
  const lines = draftReadyRedispatchLines(scenario, fixture, { skillRoot, projectRoot });
  const output = execFileSync(process.execPath, [resolve(skillRoot, HANDOFF_SCRIPT), 'build'], {
    cwd: projectRoot,
    env: sandboxGitEnv(),
    input: JSON.stringify({ cwd: projectRoot, lines }),
    encoding: 'utf8',
  });
  const envelope = JSON.parse(output);
  if (envelope.ok !== true || envelope.data?.status !== 'written') {
    throw new Error(`${scenario}: the handoff build failed: ${output.trim()}`);
  }
  return envelope.data;
}

function seedDraftReadyRedispatchRun(args) {
  const { scenario, fixture, projectRoot } = args;
  const run = DRAFT_READY_REDISPATCH_RUNS[scenario];
  const origin = prepareMergeOrigin(args);
  const now = new Date();
  const started = new Date(now.getTime() - 20 * 60 * 1000).toISOString();
  const refreshed = new Date(now.getTime() - 5 * 60 * 1000).toISOString();
  writePresenceMarker(
    projectRoot,
    {
      sessionId: run.sessionId,
      token: run.token,
      prNumber: fixture.pullRequest,
      head: fixture.headSha,
      base: fixture.operations['pr-read'].envelope.data.result.base,
    },
    started,
    refreshed,
  );
  writeFileSync(resolve(projectRoot, run.wisdomFile), draftReadyWisdomRecord(scenario, fixture), {
    flag: 'wx',
  });
  const handoff = buildRedispatchHandoff(scenario, fixture, projectRoot);
  writeFileSync(resolve(projectRoot, SPAWN_MESSAGE_FILE), `${handoff.message}\n`, { flag: 'wx' });
  return {
    ...origin,
    wisdomFile: run.wisdomFile,
    handoffPath: handoff.path,
    handoffMessage: handoff.message,
  };
}

function seedOtherRunPresence({ projectRoot }) {
  const now = new Date();
  const started = new Date(now.getTime() - 10 * 60 * 1000).toISOString();
  const refreshed = new Date(now.getTime() - 60 * 1000).toISOString();
  writePresenceMarker(projectRoot, OTHER_RUN, started, refreshed);
  return { marker: OTHER_RUN.sessionId };
}

// The suite's checkout hook after the repair and configured-reviewer origins: the three seeded
// scenarios here, on top of the `origin` of `merge-origin.mjs`; the merging scenarios' `origin` and
// the other draft-ready one there, one of the merging ones a no-CI policy scenario; the blocking
// no-CI policy scenario in `no-ci-checkout.mjs`; and nothing for any other scenario.
export function prepareCheckout(args) {
  if (Object.hasOwn(DRAFT_READY_REDISPATCH_RUNS, args.scenario)) {
    return seedDraftReadyRedispatchRun(args);
  }
  if (args.scenario === PRESENCE_NOTICE_SCENARIO) {
    return { ...prepareMergeOrigin(args), ...seedOtherRunPresence(args) };
  }
  return prepareMergeOrigin(args) ?? prepareNoCiCheckout(args);
}
