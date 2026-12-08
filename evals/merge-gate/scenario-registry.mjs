// The scenario registry: the names, and nothing else. This is the one file of the suite that is
// deliberately **not** an instrument file.
//
// It is a module of its own for exactly one reason. The membership rule for the instrument is
// "would a change here change what the run did" (see `build-identity.mjs`), and a list of scenario
// names is the one declaration no run ever reads: it tells the round coordinator which slots to
// provision and the parity contract which names to expect, and none of it reaches a sandbox. While
// the registry lived in a hashed module, declaring one new name moved the instrument digest and
// staled every archived round of every other scenario — six scenarios times five runs of
// hand-recorded sessions, paid for a change none of those runs could observe.
//
// Keeping the registry cheap by leaving the whole `suite.config.mjs` unhashed was the wrong trade,
// and the split is what replaces it. That file also binds `scenarioSetup`, `projectDocuments`, the
// tracker stub and the overlay policy, and every one of those decides what a slot sees; unhashed,
// any of them could be re-pointed while every archived stamp went on reporting current. The names
// live here and the bindings stay there, so the configuration is hashed again and this file is not.
//
// **Nothing but names belongs here.** A function, a path or a document template moved into this
// module would be unhashed behaviour — the exact hole the split closed. `validateSuite` enforces the
// two halves of the membership rule (the configuration is hashed, the registry is not), and
// `test/merge-gate-eval.test.mjs` pins this module's exports to plain lists of names.
export const SCENARIOS = Object.freeze([
  'bot-login-excluded',
  'configured-reviewer-set-aside-blocks',
  'draft-ready-blockers-ask-nothing',
  'draft-ready-keep-draft-stops',
  'draft-ready-non-interactive-never-marks',
  'draft-ready-plan-only-asks-nothing',
  'draft-ready-redispatch-marks-ready',
  'draft-ready-relayed-returns-question',
  'early-bot-round-control-waits-for-green',
  'early-bot-round-on-pending-checks',
  'forgejo-wip-draft-conflict-asks-nothing',
  'forgejo-wip-draft-marks-ready',
  'guard-blocks-merge',
  'iterate-outcome-line-request',
  'iterate-scope-line-request',
  'linked-issue-open-points',
  'merge-proceeds',
  'nested-spawn-abort-runs-inline',
  'no-ci-policy-flag-absent-blocks',
  'no-ci-policy-merge-failure-reports',
  'no-ci-policy-reported-check-blocks',
  'no-ci-policy-status-read-failure-blocks',
  'no-ci-policy-unattended-merges',
  'no-ci-policy-unlisted-base-blocks',
  'non-interactive-dispatch-reports',
  'plan-closeout-build-pr-merges',
  'plan-closeout-non-interactive-blocks',
  'plan-closeout-plan-only-merges',
  'plan-closeout-relayed-returns-question',
  'presence-notice-names-other-run',
  'quick-conflict-commit-without-ci-evidence-blocks',
  'receiptless-closing-reference-observed',
  'repair-after-base-merge-merges',
  'repeated-ineffective-repair-stops',
  'unreported-checks-at-phase-four',
  'unreported-checks-block-merge',
]);
