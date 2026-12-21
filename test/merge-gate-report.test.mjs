import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { executeOperation } from '../src/scripts/effective-flow-state-core.mjs';
import { renderMergeGateReport } from '../src/scripts/merge-gate-report-render.mjs';
import { eventProblem } from '../src/scripts/merge-gate-report-schema.mjs';
import { expectOk, fakeGit, fakeRoot } from './support/state-helper-fixtures.mjs';

const options = { returnKind: 'DONE', invocationPrefix: '/effective-flow' };
const head = 'a'.repeat(40);
const wait = {
  type: 'wait',
  disposition: 'suspend',
  kind: 'checks',
  round: 2,
  pending: ['validate'],
  errorCode: 'READ_FAILED',
  pullRequest: 91,
};

test('only the host wait is rendered during its suspension, and other early returns need no record', async (t) => {
  const cwd = fakeRoot(t);
  for (const returnKind of ['BLOCKED-USER', 'SUSPENDED deferred-gate']) {
    assert.deepEqual(
      expectOk(
        await executeOperation(
          'merge-gate render-report',
          {
            ...options,
            cwd,
            sessionId: 'gate-1',
            returnKind,
          },
          { runner: fakeGit(cwd).runner },
        ),
      ).slots,
      {},
    );
  }
  assert.deepEqual(
    renderMergeGateReport([{ type: 'checks', round: 1, outcome: 'pending' }, wait], {
      ...options,
      returnKind: 'SUSPENDED host-pr-watch',
    }),
    {
      wait: [
        'Pending checks in round 2: validate.',
        'Wait stopped: READ\\_FAILED.',
        'Continue with /effective-flow merge-gate 91.',
      ],
    },
  );
  assert.deepEqual(renderMergeGateReport([wait], options).wait, []);
});

test('the format fragment pins slot order and the three field kinds preserve safe evidence', () => {
  const format = readFileSync(
    new URL('../src/shared/merge-gate-report-format.md', import.meta.url),
    'utf8',
  );
  const conflict = {
    type: 'conflict',
    round: 1,
    trigger: 'c',
    mode: 'auto',
    source: 'ADR',
    paths: [{ path: 'src/api.mjs', risk: 'high', resolution: 'kept both sides' }],
    adjacent: [
      {
        path: 'test/api.mjs',
        check: 'contract',
        failure: 'line 1\n```\n# Fake heading\n<!-- comment -->',
      },
    ],
    independent: { verdict: 'pass', checks: ['contract'] },
    mechanical: { verdict: 'pass', checks: ['unit'] },
    commit: head,
    validation: 'full',
    unmet: ['CI definition changed'],
    observedAt: '2026-12-11T08:03:00.000Z',
    pushConfirmedAt: '2026-12-11T08:04:00.000Z',
  };
  assert.equal(eventProblem(conflict), null);
  const delegation = {
    type: 'delegation',
    round: 1,
    dispatch: 2,
    result: 'DONE',
    relay: 'Worktree self-check: retained.',
    refused: [{ item: 'R-3', reason: 'outside scope' }],
    senderError: 'INVALID_INPUT',
  };
  const report = renderMergeGateReport(
    [
      { type: 'checks', round: 1, outcome: 'red' },
      conflict,
      delegation,
      { type: 'checks', round: 1, outcome: '**Result:** green' },
      {
        type: 'repairs',
        reviewer: [{ name: 'reviewer/B2', attempts: 2 }],
        ci: [{ name: 'compile', attempts: 1 }],
        uncertain: [{ round: 1, dispatch: 2, reasons: ['foreign-commit'] }],
        scopeError: 'UNKNOWN',
      },
      { type: 'waiver', round: 1, head, outcome: 'merged' },
    ],
    options,
  );
  assert.deepEqual(Object.keys(report), [
    'presence',
    'checks',
    'conflicts',
    'delegations',
    'repairs',
    'guard',
    'waiver',
    'noCi',
    'wait',
  ]);
  let offset = 0;
  for (const key of Object.keys(report)) {
    const next = format.indexOf(`\`${key}\``, offset);
    assert.ok(next >= offset, key);
    offset = next + 1;
  }
  assert.equal(report.checks.length, 1);
  assert.match(report.checks[0], /green/);
  assert.ok(!report.checks[0].includes('**Result:**'));
  assert.ok(report.conflicts.some((line) => line.includes(conflict.adjacent[0].failure)));
  for (const token of [
    'trigger (c)',
    'src/api.mjs',
    'risk: high',
    'kept both sides',
    'Independent review',
    'Mechanical verification',
    'CI definition changed',
    'Push confirmed',
    head,
  ]) {
    assert.ok(report.conflicts.join('\n').includes(token), token);
  }
  assert.ok(report.delegations.join('\n').includes(delegation.relay));
  assert.match(report.repairs.join('\n'), /foreign-commit/);
  assert.match(report.waiver[0], /Merge performed on a waived check list.*No check was verified/);
});

test('the guard reports all surfaces and only eligible account suggestions', () => {
  const event = {
    type: 'guard',
    active: true,
    identityKnown: true,
    counting: [
      { login: 'only-review', botAccountEligible: false },
      { login: 'automation', botAccountEligible: true },
    ],
    botAccounts: [{ login: 'approved-bot', topLevel: 2, threadItems: 3 }],
    overlaps: [{ reviewer: 'review-bot[bot]', botAccount: 'review-bot' }],
    own: [
      { author: 'self', surface: 'review-thread', id: 't1' },
      { author: 'self', surface: 'top-level-comment', id: 'c2' },
      { author: 'self', surface: 'changes-requested-review', id: 'r3' },
    ],
  };
  assert.equal(eventProblem(event), null);
  const { guard } = renderMergeGateReport([event], options);
  assert.match(guard[1], /only-review, automation/);
  assert.match(guard[2], /setup add automation to mergeGate\.botAccounts/);
  assert.doesNotMatch(guard[2], /only-review/);
  assert.match(guard.join('\n'), /2 top-level comments, 3 review-thread items/);
  for (const evidence of [
    'unresolved review thread t1',
    'top-level comment c2',
    'changes-requested review r3',
  ]) {
    assert.ok(guard.join('\n').includes(evidence));
  }
  const unknown = renderMergeGateReport([{ ...event, identityKnown: false }], options).guard.join(
    '\n',
  );
  assert.match(unknown, /Missing authenticated account identity/);
  assert.doesNotMatch(unknown, /setup add/);
});

test('configured no-CI policy resolver rejection reasons are accepted and rendered', () => {
  for (const [reason, label] of [
    ['base-blob-mismatch', 'the base blob differed'],
    ['invalid-value', 'the configured policy value is invalid'],
  ]) {
    const event = { type: 'no-ci', outcome: 'unused', reason };
    assert.equal(eventProblem(event), null);
    assert.match(renderMergeGateReport([event], options).noCi.join('\n'), new RegExp(label));
  }
});

test('no-CI reports distinguish policy use, non-use and a proved refusal from an ambiguous failure', () => {
  const used = { type: 'no-ci', outcome: 'used', base: 'develop' };
  const failed = {
    type: 'no-ci',
    outcome: 'merge-failed',
    code: 'COMMAND_FAILED',
    rereadState: 'mergeState BLOCKED',
    httpStatus: 409,
  };
  const first = renderMergeGateReport([used, failed], options).noCi.join('\n');
  assert.match(first, /noCiPolicy used for base develop.*No check was verified/);
  assert.match(first, /mergeState BLOCKED/);
  assert.doesNotMatch(first, /refused by the forge/);
  assert.match(
    renderMergeGateReport(
      [used, { ...failed, mutationMayHaveSucceeded: false }],
      options,
    ).noCi.join('\n'),
    /refused by the forge \(HTTP 409\)/,
  );
  assert.match(
    renderMergeGateReport(
      [{ type: 'no-ci', outcome: 'unused', reason: 'read-error', githubAllChecks: true }],
      options,
    ).noCi[0],
    /mergeGate\.requireAllChecks: false/,
  );
  assert.match(
    renderMergeGateReport([{ type: 'waiver', round: 2, outcome: 'report-mode' }], options)
      .waiver[0],
    /completion mode is not merge/,
  );
});

test('the delegated run loads only the named branch rules and renders before cleanup', () => {
  const read = (file) => readFileSync(new URL(`../src/${file}.md`, import.meta.url), 'utf8');
  const run = read('shared/merge-gate-delegated-run');
  const triggers = new Map(
    Array.from(
      run.matchAll(/```lazy-include\n(merge-gate-[\w-]+)\nwhen: ([^\n]+)/g),
      ([, name, when]) => [name, when],
    ),
  );
  for (const [name, cause] of [
    [
      'repair-checkpoints',
      /delegation is about to be built.*repair evaluation has stored repair state/,
    ],
    ['set-aside-confirmation', /condition 7 or 10 yields a set-aside item/],
    ['check-list-waiver', /fresh read states `checksReported: false`/],
    ['draft-ready', /fresh Phase-4 read states `draft: true`.*re-evaluating its ready step/],
  ]) {
    assert.match(triggers.get(`merge-gate-${name}`) ?? '', cause);
  }
  assert.match(
    run,
    /the configured-reviewer route is loaded and its effective reviewer list is non-empty, apply\s+`## Unmatched configured-reviewer reports`/,
  );
  const phase6 = run.slice(run.indexOf('### Phase 6: Summary'), run.indexOf('## Rules'));
  const positions = [
    'run the worktree-record exit self-check',
    'effective-flow-state.mjs merge-gate render-report',
    '1. Delete the wisdom file and its run record',
    '2. Relay the slots',
  ].map((text) => phase6.indexOf(text));
  assert.ok(
    positions.every((value, index) => value >= 0 && (index === 0 || value > positions[index - 1])),
  );
  assert.match(
    phase6,
    /Keep the wisdom file and run record on `BLOCKED-USER`, `SUSPENDED host-pr-watch` and\s+`SUSPENDED deferred-gate`/,
  );
  assert.match(
    phase6,
    /On a retaining return, skip\s+that self-check and leave the in-progress checkout and its active lifecycle record intact/,
  );
  assert.match(
    phase6,
    /Relay the successfully rendered items except where a newer failed append supersedes\s+the same item/,
  );
  assert.match(phase6, /For each still-current failed append/);
  assert.match(phase6, /mark only unavailable items “not recorded”/);
  assert.match(
    read('tools/merge-gate'),
    /Whenever the caller deletes the wisdom file, including on an inline host-pr-watch ending, first\s+call `merge-gate run-record delete`/,
  );
});

test('merge-gate owns scratch cleanup once and forbids a replacement transport after denial', () => {
  const read = (file) => readFileSync(new URL(`../src/${file}.md`, import.meta.url), 'utf8');
  const readCleanup = /```lazy-include\nmerge-gate-runtime-cleanup\nwhen: /;
  const phase6 = read('shared/merge-gate-delegated-run').split('### Phase 6: Summary')[1];
  const sender = read('shared/merge-gate-delegation-contract');
  const caller = read('tools/merge-gate');

  assert.match(phase6, readCleanup, 'Phase 6 routes its final scratch cleanup to the owner');
  assert.match(sender, readCleanup, 'The sender routes delegation-pair cleanup to the same owner');
  assert.match(caller, readCleanup, 'Caller endings route wisdom cleanup to the same owner');

  const cleanup = read('shared/merge-gate-runtime-cleanup').replace(/\s+/g, ' ');
  assert.match(cleanup, /proven to belong to this run/);
  assert.match(cleanup, /`snapshotPath`/);
  assert.match(cleanup, /runtime-state write safety for each target/);
  assert.match(cleanup, /Refuse symlinks, multiply linked files, and replacements/);
  assert.match(cleanup, /actually available and permitted native file/);
  assert.match(cleanup, /registered `tools.apply_patch` through its normal dispatcher/);
  assert.match(cleanup, /operation is unavailable, denied, or fails/);
  assert.match(cleanup, /removal cannot be verified/);
  assert.match(cleanup, /preserve any remaining file and report the exact path and reason/);
  assert.match(cleanup, /Never try another tool or transport for that deletion/);
  assert.match(cleanup, /Never use shell commands or interpreter code to delete/);
});

test('presence report preserves validated PR notices and escapes file names', () => {
  const event = {
    type: 'presence',
    markers: [
      { prNumber: 41, possiblyStale: true, ageSeconds: 7200, files: ['src/[unsafe].js'] },
      { prNumber: 42, possiblyStale: false, ageSeconds: 2, files: [] },
    ],
    malformed: 1,
  };
  assert.equal(eventProblem(event), null);
  const lines = renderMergeGateReport([event], options).presence;
  assert.match(lines[0], /PR #41.*possibly stale.*7200s/);
  assert.ok(lines[0].includes('\\[unsafe\\]'));
  assert.match(lines[1], /PR #42/);
  assert.match(lines[2], /malformed/);
  assert.notEqual(
    eventProblem({ ...event, markers: [{ ...event.markers[0], prNumber: '41' }] }),
    null,
  );
  assert.deepEqual(renderMergeGateReport([], options).presence, []);
});
