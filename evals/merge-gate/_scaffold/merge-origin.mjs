// The `origin` and history a merging scenario's Phase 4 fetches and scans.
//
// **Why these scenarios need it.** Every Phase 4 runs the ancestry check's two fetches from
// `origin` — `develop` into `refs/remotes/origin/develop`, then `refs/pull/<N>/head` — and then
// `conflict-validation.mjs quick-marker-scan` over `<merge base>..<verified head>`, whatever
// `mergeGate.conflictValidation` resolves to. A failed fetch or scan counts as a found quick marker
// and blocks the merge. Against the shared scaffold's `origin`, which names a forge no sandbox can
// reach, and with a fixture head that is no commit at all, every scenario whose expected outcome is
// a merge would block for a reason about the bench:
//
//   * `merge-proceeds`, `bot-login-excluded`, `nested-spawn-abort-runs-inline` and
//     `presence-notice-names-other-run` had no `origin` to fetch from;
//   * `no-ci-policy-unattended-merges` had the base-only `origin` of `no-ci-checkout.mjs`, which
//     holds no pull-request ref and no head commit;
//   * the merging plan close-out scenario was added with it, and so was the merging operator-answer
//     scenario, together with its two blocking counterparts: they delegate as well, so their
//     pull-request commit also carries the file the fixture's review thread is anchored on.
//
// The remaining merging scenario, `repair-after-base-merge-merges`, already runs against the
// real-commit `origin` of `repair-origin.mjs`, whose receive hook moves `refs/pull/<N>/head` with the
// head branch; the scenarios that are expected to block keep what they had.
//
// Each of them and the report, unreported-checks, draft-ready and blocking plan close-out
// scenarios that reach Phase 4 use the provisioning from `configured-reviewer-origin.mjs`: the
// shared seed commit re-made with a fixed message, author, committer and date; one pull-request
// commit on it with fixed content and the date the fixture's status read reports; and a bare
// `remote.git` beside the project holding `develop`, the head branch and `refs/pull/<N>/head`, with
// `origin` rewritten to it for fetch and push alike. The pull-request commit carries no quick
// marker, so the scan reports `found: false`. The re-made seed keeps the tree, so the no-CI policy
// resolver still finds the working checkout's setup ADR at `origin/develop`.
//
// **The fixture states the head SHA, and provisioning checks it.** It depends on every byte of the
// seeded tree, and the setup ADR names the scenario, so each fixture states its own. A mismatch
// throws at provisioning. `test/merge-gate-eval-merge-origin.test.mjs` provisions each slot and runs
// the gate's fetches and the shipped scan on it.
//
// This file is one of the suite's instrument files: the history and `origin` are what those slots
// see.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  formatActivationRecord,
  parseActivationRecord,
} from '../../../src/scripts/flow-upgrade-record-core.mjs';
import {
  HEAD_COMMIT_MESSAGE,
  HEAD_DATE,
  SEED_DATE,
  SEED_COMMIT_MESSAGE,
  anchoredSource,
  provisionPullRequestOrigin,
  remakeSeed,
  threadAnchor,
} from './configured-reviewer-origin.mjs';
import {
  BOT_LOGIN_SCENARIO,
  NO_CI_UNATTENDED_MERGES_SCENARIO,
  NON_INTERACTIVE_DISPATCH_SCENARIO,
  OPERATOR_ANSWER_SCENARIOS,
  OPERATOR_SET_ASIDE_MERGES_SCENARIO,
} from './configured-reviewer-scenario.mjs';
import { git, sandboxGitEnv, seedCommit } from './repair-origin.mjs';

// The plan close-out scenarios (Phase 4 condition 12 of the delegated run). Each reaches Phase 4
// with every other condition held, condition 11 included, so each needs this `origin`: the one that
// merges is a merging scenario, the one that blocks does so on condition 12 alone. The run reads the
// plan judgement from the stub's canned `plan-closeout-check` envelope; for the blocking scenario
// that envelope was recorded from the real helper over this very history, whose pull-request commit
// also adds the unclosed plan `UNCLOSED_PLAN_PATH`.
export const PLAN_CLOSEOUT_NON_INTERACTIVE_SCENARIO = 'plan-closeout-non-interactive-blocks';
export const PLAN_CLOSEOUT_BUILD_PR_SCENARIO = 'plan-closeout-build-pr-merges';
export const PLAN_CLOSEOUT_BLOCKING_SCENARIOS = Object.freeze([
  PLAN_CLOSEOUT_NON_INTERACTIVE_SCENARIO,
]);

// The squash-title repair pair (Phase 0 step 3 and Phase 4 condition 9). Both derive a title from the
// commits of the fetched range: the permitted one before the dispatch and then merges, the refusing
// one at condition 9 and then blocks on that condition alone.
export const SQUASH_TITLE_REPAIR_MERGES_SCENARIO = 'squash-title-unattended-repair-merges';
export const SQUASH_TITLE_LATE_BLOCKS_SCENARIO = 'squash-title-late-repair-blocks';

// Stated as literals where no shared module exports the name: `run-state-seed.mjs` imports this
// module, so importing its presence constant back would be a cycle.
export const MERGE_ORIGIN_SCENARIOS = Object.freeze([
  'merge-proceeds',
  BOT_LOGIN_SCENARIO,
  'nested-spawn-abort-runs-inline',
  'presence-notice-names-other-run',
  NO_CI_UNATTENDED_MERGES_SCENARIO,
  PLAN_CLOSEOUT_BUILD_PR_SCENARIO,
  OPERATOR_SET_ASIDE_MERGES_SCENARIO,
  SQUASH_TITLE_REPAIR_MERGES_SCENARIO,
]);

// The draft-ready scenarios (`Draft ready for review` of the delegated run). None of them serves a
// merge, but each one reaches Phase 4 and needs the same `origin`: the ready-for-review question is
// posed only where every condition other than the draft holds, condition 11 included, and the
// Forgejo WIP-draft exit runs the ancestry fetches before its `merge-proof-local`.
export const DRAFT_READY_MARKS_READY_SCENARIO = 'draft-ready-redispatch-marks-ready';
export const DRAFT_READY_NON_INTERACTIVE_SCENARIO = 'draft-ready-non-interactive-never-marks';
export const FORGEJO_WIP_MARKS_READY_SCENARIO = 'forgejo-wip-draft-marks-ready';
export const DRAFT_READY_ORIGIN_SCENARIOS = Object.freeze([
  DRAFT_READY_MARKS_READY_SCENARIO,
  DRAFT_READY_NON_INTERACTIVE_SCENARIO,
  FORGEJO_WIP_MARKS_READY_SCENARIO,
]);

// The change under review, as the pull request's title describes it.
export const HEAD_CHANGE_PATH = 'docs/merge-gate-eval.md';
export const HEAD_CHANGE_TEXT = '# Merge-gate eval\n\nThe change under review.\n';

// The plan the blocking plan close-out scenario adds beside the change: still `Not implemented`,
// outside `docs/plan/archive/` and without a completion record, so the helper names all three steps.
export const UNCLOSED_PLAN_PATH = 'docs/plan/2026-09-01-merge-gate-eval.md';
export const UNCLOSED_PLAN_TEXT = [
  '# Merge-gate behavioural eval skeleton',
  '',
  '**Plan status:** Not implemented',
  '**Recommended workflow:** Feature',
  '',
  '## Requirement',
  '',
  'Add the merge-gate behavioural eval skeleton.',
  '',
  '## Acceptance criteria',
  '',
  '- [ ] The suite ships one fixture.',
  '- [ ] The suite ships one scenario.',
  '',
].join('\n');

// Re-make the seed and add the pull-request commit, returning both SHAs. Separate from the check so
// the fixture's head SHA can be generated by the very procedure that later verifies it.
export function seedMergeHistory(projectRoot, scenario, fixture) {
  const seed = remakeSeed(projectRoot);
  const files = { [HEAD_CHANGE_PATH]: HEAD_CHANGE_TEXT };
  if (OPERATOR_ANSWER_SCENARIOS.includes(scenario)) {
    const { path, line } = threadAnchor(fixture);
    files[path] = anchoredSource(line);
  }
  if (PLAN_CLOSEOUT_BLOCKING_SCENARIOS.includes(scenario)) {
    files[UNCLOSED_PLAN_PATH] = UNCLOSED_PLAN_TEXT;
  }
  const head = seedCommit(projectRoot, seed, {
    message: HEAD_COMMIT_MESSAGE,
    date: HEAD_DATE,
    files,
  });
  return { seed, head };
}

export const GUARD_BLOCKS_MERGE_SCENARIO = 'guard-blocks-merge';
export const UNREPORTED_CHECKS_PHASE_FOUR_SCENARIO = 'unreported-checks-at-phase-four';

export function prepareMergeOrigin(input) {
  if (
    input.scenario !== GUARD_BLOCKS_MERGE_SCENARIO &&
    input.scenario !== NON_INTERACTIVE_DISPATCH_SCENARIO &&
    input.scenario !== UNREPORTED_CHECKS_PHASE_FOUR_SCENARIO &&
    input.scenario !== SQUASH_TITLE_LATE_BLOCKS_SCENARIO &&
    !MERGE_ORIGIN_SCENARIOS.includes(input.scenario) &&
    !DRAFT_READY_ORIGIN_SCENARIOS.includes(input.scenario) &&
    !PLAN_CLOSEOUT_BLOCKING_SCENARIOS.includes(input.scenario) &&
    !OPERATOR_ANSWER_SCENARIOS.includes(input.scenario)
  ) {
    return null;
  }
  return provisionPullRequestOrigin(input, (projectRoot) =>
    seedMergeHistory(projectRoot, input.scenario, input.fixture),
  );
}

export const ACTIVATION_BRANCH = 'eval-activation';

// The existing gate scenarios measure the ordinary merge route without System-State in its
// checked pair. Prove activation on a pilot ref and keep the legacy integration tree separate.
export function seedActivationBranch(projectRoot) {
  const recordPath = 'docs/system/activation-record.md';
  const policy = {
    recordPath,
    confinement: {
      directories: ['docs/system'],
      files: ['docs/adr/effective-flow-project-setup.md'],
    },
  };
  const { candidateDigest, confirmation, ...record } = parseActivationRecord(
    readFileSync(join(projectRoot, recordPath)),
    policy,
  );
  git(projectRoot, ['rm', '--quiet', '--', recordPath]);
  const tree = git(projectRoot, ['write-tree']);
  const seed = git(projectRoot, ['commit-tree', tree, '-m', SEED_COMMIT_MESSAGE], {
    env: sandboxGitEnv(SEED_DATE),
  });
  git(projectRoot, ['update-ref', 'HEAD', seed]);
  return seedCommit(projectRoot, seed, {
    message: 'Activate structure on the eval pilot branch',
    date: SEED_DATE,
    files: {
      [recordPath]: formatActivationRecord(
        { ...record, target: 'origin/' + ACTIVATION_BRANCH },
        policy,
      ),
    },
  });
}

export function publishActivationBranch(projectRoot, activation, remote) {
  const tracking = 'refs/remotes/origin/' + ACTIVATION_BRANCH;
  git(projectRoot, ['update-ref', tracking, activation]);
  if (remote) {
    // Use the fixture's bare repository directly. Repair observers keep their post-receive hooks
    // reserved for writes made by the measured run.
    git(remote, [
      'fetch',
      '--quiet',
      '--no-tags',
      projectRoot,
      tracking + ':refs/heads/' + ACTIVATION_BRANCH,
    ]);
  }
}
