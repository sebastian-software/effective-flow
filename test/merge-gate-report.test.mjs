import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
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
    /On every final ending,\s+`DONE` and an inline host-pr-watch ending included.*then call `merge-gate run-record delete` and `presence release`.*Then pass the checkpoint, the\s+delegation pairs and the wisdom file in one Merge-gate runtime cleanup call/s,
  );
});

// Invariant: the state helper is the only deletion path for the gate's own temporary files on every
// host, and a refused or denied deletion is reported instead of tried another way.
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
  assert.match(cleanup, /only deletion path for this run's temporary files, on every host/);
  assert.match(
    cleanup,
    /effective-flow-state\.mjs merge-gate delete-temporary <<< '\{"cwd":"<RUNTIME_STATE_ROOT>","items":/,
  );
  assert.match(cleanup, /proven to belong to this run/);
  assert.match(cleanup, /never from worker or forge returns, globs or a filename search/);
  assert.match(cleanup, /done only with `result` `removed` or `absent`/);
  assert.match(cleanup, /a denied or failed call, is a cleanup failure/);
  assert.match(cleanup, /preserve the file, report its exact path and the reason/);
  assert.match(cleanup, /never try another tool or transport for that deletion/);
  assert.match(cleanup, /Never delete these files with another shell command or interpreter code/);
  assert.doesNotMatch(cleanup, /native|apply_patch/);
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

// ---------------------------------------------------------------------------------------------
// The prose that wires the state helper's `merge-gate delete-temporary` into the gate's endings.

const flatSource = (file) =>
  readFileSync(new URL(`../src/${file}.md`, import.meta.url), 'utf8').replace(/\s+/g, ' ');
const rawSource = (file) => readFileSync(new URL(`../src/${file}.md`, import.meta.url), 'utf8');
function between(text, from, to) {
  const start = text.indexOf(from);
  assert.notEqual(start, -1, `missing: ${from}`);
  const end = text.indexOf(to, start + from.length);
  assert.notEqual(end, -1, `missing: ${to}`);
  return text.slice(start, end);
}
// Each term occurs and the occurrences are in this order.
function assertOrder(text, terms) {
  const positions = terms.map((term) => text.indexOf(term));
  assert.ok(
    positions.every((value, index) => value >= 0 && (index === 0 || value > positions[index - 1])),
    `order of: ${terms.join(' < ')} (${positions})`,
  );
}
const backticked = (text) => [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1]);

// Invariant: Phase 6 releases the tokens first and then removes the checkpoint, the delegation
// pairs and the wisdom file with one call to the helper, a continued inline run's handoff included.
test('Phase 6 removes its temporary files through one helper call after the token releases', () => {
  const raw = rawSource('shared/merge-gate-delegated-run');
  assert.match(
    raw,
    /```lazy-include\nmerge-gate-runtime-cleanup\nwhen: Phase 6 step 1 is about to remove this run's temporary files on a final exit\n```/,
  );
  const run = flatSource('shared/merge-gate-delegated-run');
  const step = between(run, '1. Delete the wisdom file and its run record', '2. Relay the slots');
  assertOrder(step, [
    'Capture the count of consumed exceptional relayed answers',
    '`merge-gate run-record delete`',
    '`release` the presence marker with its own token',
    'Then make one call per Merge-gate runtime cleanup',
    "this session's repair checkpoint",
    'every delegation pair this run built that is still present',
    "a sender stop's unsent one included",
    'and the wisdom file',
    'A run that continued inline after a handoff was built then removes that handoff too',
  ]);
  assert.match(step, /except on the three retaining returns above/);
});

// Invariant: every retaining return keeps the files its run still needs, in the delegated run, the
// sender and the cleanup contract alike, and the two lists name the same returns.
test('each retaining return keeps the temporary files its run still needs', () => {
  const run = flatSource('shared/merge-gate-delegated-run');
  const retained = between(run, 'Keep the wisdom file and run record on', 'emit no report');
  const cleanup = flatSource('shared/merge-gate-runtime-cleanup');
  const sentence = between(cleanup, 'keep every file', 'make no final cleanup call on them');
  const before = cleanup.slice(0, cleanup.indexOf(sentence));
  const returns = backticked(before.slice(before.lastIndexOf('`BLOCKED-USER`') - 1));
  assert.deepEqual(returns, [
    'BLOCKED-USER',
    'SUSPENDED host-pr-watch',
    'SUSPENDED deferred-gate',
    'ABORT: waiting for capacity',
  ]);
  assert.deepEqual(backticked(retained).slice(0, 3), returns.slice(0, 3));
  assert.match(cleanup, /keep every file the run still needs: make no final cleanup call on them/);
  const phase6 = run.slice(run.indexOf('### Phase 6: Summary'));
  assert.match(
    phase6,
    /Delete the wisdom file and its run record, except on the three retaining returns above/,
  );
  assert.match(
    phase6,
    /On a retaining return, skip that self-check and leave the in-progress checkout and its active lifecycle record intact/,
  );
  assert.match(
    flatSource('shared/merge-gate-delegation-contract'),
    /A round's `DONE` with `Deferred commands:` has not returned for good: keep the message file/,
  );
});

// Invariant: the sender removes its delegation pair through the helper, and only after the return
// is final and checked.
test('the sender removes its delegation pair through the helper once the return is final', () => {
  const contract = rawSource('shared/merge-gate-delegation-contract');
  assert.match(
    contract,
    /```lazy-include\nmerge-gate-runtime-cleanup\nwhen: the sender is about to remove its delegation message and snapshot\n```/,
  );
  const text = flatSource('shared/merge-gate-delegation-contract');
  const step = between(text, 'Delete the message file and its snapshot', 'Deferred gate legs');
  assertOrder(step, [
    'through Merge-gate runtime cleanup',
    'has returned for good',
    '`check-return` has run on that return',
    "or in the run's final cleanup after a sender stop",
    'as one `delegation` item with the `path` and `digest` of the retained `build` response',
  ]);
  assert.match(
    flatSource('shared/merge-gate-runtime-cleanup'),
    /\{"kind":"delegation","path":"<path>","digest":"<digest>"\}/,
  );
});

// Invariant: the caller decides by the state of the wisdom file, releases the tokens first, keeps
// the last handoff while the wisdom file exists, and repeats no denied deletion.
test('the caller keeps the last handoff while its wisdom file exists and repeats no denied deletion', () => {
  const gate = flatSource('tools/merge-gate');
  const caller = between(gate, '**Caller cleanup.**', 'A non-interactive caller dispatches');
  assert.match(
    caller,
    /Retain `data\.path` and `data\.digest` of every handoff `build`\. Once a re-dispatch is built, remove the superseded handoff through Merge-gate runtime cleanup/,
  );
  assert.match(caller, /the state of the wisdom file decides, not the return kind/);
  // Denied targets are skipped, never repeated; everything else continues and the rest is reported.
  assertOrder(caller, [
    'means the first matching case',
    'skip every target whose deletion the returned report names as denied',
    'continue with the rest',
    'and report every file left behind',
    'After `ABORT invalid wisdom file`, or with the file absent: remove only the last handoff',
    'The file holds a presence or run-record token',
    'The file holds no token: pass only its stored delegation pairs',
    'and report the wisdom file and the checkpoint as kept',
    'keep the last handoff while the wisdom file remains',
    'by which `{{SKILL:cleanup}}` can attribute the file',
  ]);
  const token = between(
    caller,
    'The file holds a presence or run-record token',
    'The file holds no token',
  );
  assertOrder(token, [
    '`merge-gate run-record delete` and `presence release`',
    'each only if its token is held',
    'Then pass the checkpoint, the delegation pairs and the wisdom file in one Merge-gate runtime cleanup call',
    'and, once the wisdom file is gone, the last handoff in a second one',
  ]);
  // The first call carries no handoff: that is what keeps the file attributable if it fails.
  assert.doesNotMatch(between(token, 'Then pass the checkpoint', 'and, once'), /handoff/);
  assert.match(gate, /and repeats no deletion that report names as denied/);
  assert.match(
    gate,
    /Every caller ending, here or under `host-pr-watch`, that deletes a wisdom file still holding a pilot observation handle first finalizes it/,
  );
  assert.ok(gate.indexOf('first finalizes it') < gate.indexOf('**Caller cleanup.**'));
  assert.match(
    rawSource('tools/merge-gate'),
    /```lazy-include\nmerge-gate-runtime-cleanup\nwhen: the caller is about to remove a superseded handoff, or reaches a final ending here or under host-pr-watch\n```/,
  );

  const cleanup = flatSource('shared/merge-gate-runtime-cleanup');
  assert.match(
    cleanup,
    /send the last handoff in a call of its own once the wisdom file is `removed` or `absent`/,
  );
  assert.match(cleanup, /Repeat no denied deletion later in the run/);
});

// Invariant: `host-pr-watch` ends through the caller rule and writes the wait record's state line
// that the helper's cleanup class reads.
test('host-pr-watch uses the caller cleanup and writes the wait state line cleanup reads', () => {
  const watch = flatSource('shared/host-pr-watch');
  assert.match(watch, /delete the wisdom file per the merge-gate "Caller cleanup"/);
  assert.match(watch, /on its own line, the literal `Wait state: unconsumed`/);
  assert.match(watch, /replacing its state line with `Wait state: consumed`/);
});

// Invariant: no source asks for a native delete or edit operation to remove a temporary file; the
// helper is the one path. The detector is proven on the wording this change removed.
test('no source demands a native file delete operation', () => {
  const offends = (sentence) =>
    /\b(?:delet\w*|remov\w*|unlink\w*)\b/i.test(sentence) &&
    (/\bnative\s+(?:file\s+)?(?:edit|delet\w*|remov\w*)\b/i.test(sentence) ||
      /\bapply_patch\b/.test(sentence));
  assert.equal(
    offends(
      "Delete each file only through the harness's actually available and permitted native file edit or delete operation.",
    ),
    true,
  );
  assert.equal(
    offends(
      'Codex deletes it through the registered `tools.apply_patch` through its normal dispatcher.',
    ),
    true,
  );
  assert.equal(offends('Remove the file through `merge-gate delete-temporary`.'), false);
  const found = [];
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = new URL(`${entry.name}${entry.isDirectory() ? '/' : ''}`, directory);
      if (entry.isDirectory()) walk(file);
      else if (/\.(?:md|mjs)$/.test(entry.name)) {
        for (const sentence of readFileSync(file, 'utf8').split(/(?<=[.!?])\s+|\n\s*\n/)) {
          if (offends(sentence)) found.push(`${file.pathname}: ${sentence.slice(0, 80)}`);
        }
      }
    }
  };
  walk(new URL('../src/', import.meta.url));
  assert.deepEqual(found, []);
});

// Invariant: the cleanup class lists each group's marker and run record in the dry run, its
// question names their removal, and the class runs before the marker and record classes.
test('the cleanup class lists and names the marker and run record it removes', () => {
  const fragment = flatSource('shared/cleanup-merge-gate-temporary');
  const dry = between(fragment, '**Dry run (Phase 4 step 7):**', '**Confirmation (Phase 5):**');
  assert.match(
    dry,
    /list each group with its session ID, class, pull request, age, files, marker and run record/,
  );
  assert.match(dry, /cannot prove that a run without a marker was never suspended/);
  const raw = rawSource('shared/cleanup-merge-gate-temporary');
  const question = between(raw, 'header: Ended PRs', 'options:').replace(/\s+/g, ' ');
  assert.match(
    question,
    /together with each run's presence marker and run record\? A run still waiting to finish its post-merge steps loses that state/,
  );
  const execution = between(fragment, '**Execution (Phase 5):**', 'Remove another run');
  assertOrder(execution, [
    'run this class before the presence markers and report records',
    'effective-flow-state.mjs merge-gate prune-temporary <<<',
    '`presence prune`',
    '`merge-gate run-record prune`',
    'The later marker and report-record classes skip these sessions',
  ]);
  assert.match(
    execution,
    /Only a `pull-request-ended` item also carries `"pullRequest":<number>` and `"pullRequestState":"<merged\|closed>"`, always both/,
  );

  const cleanup = flatSource('tools/cleanup');
  assert.match(
    rawSource('tools/cleanup'),
    /```lazy-include\ncleanup-merge-gate-temporary\nwhen: Phase 1 step 4 finds the directory/,
  );
  assert.match(
    cleanup,
    /confirmed merge-gate temporary files removed by `merge-gate prune-temporary` and a confirmed orphaned pilot gate observation/,
  );
  assert.match(
    cleanup,
    /trusted-text, triage-report, wake-result, merge-gate temporary-file, pilot-reservation/,
  );
  assert.match(
    cleanup,
    /merge-gate temporary files at least 24 hours old whose run ended or whose pull request is merged or closed/,
  );
});
