import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  STATUS_MARKER_LINE,
  codeSpan,
  emptyRecord,
  externalInstructions,
  issueWrites,
  parseRecord,
  projectIssueState,
  renderStatusComment,
  serializeRecord,
} from '../src/scripts/issue-state-sync-core.mjs';
import { carriesApprovalSyntax } from '../src/scripts/remote-tracker-shared-core.mjs';

const PLAN = 'docs/plan/2026-12-08-sort-names.md';
const SECOND = 'docs/plan/2026-12-09-sort-again.md';
const archived = (path) => path.replace('docs/plan/', 'docs/plan/archive/');
const REFERENCE = { issue: 12 };
const ROLES = {
  needsPlanning: 'needs-planning',
  planned: 'planned',
  approved: 'approved',
  inProgress: 'in-progress',
};
const LOGIN = 'runner';

const onTarget = (overrides = {}) => ({
  path: PLAN,
  target: { path: PLAN, status: 'open', linked: true },
  carriers: [],
  planPullRequest: 9,
  delivery: null,
  approval: { state: 'absent', source: null },
  ...overrides,
});
const inPull = (overrides = {}) =>
  onTarget({
    target: null,
    carriers: [
      {
        number: 9,
        state: 'open',
        branch: 'plan/x',
        plan: { path: PLAN, status: 'open', linked: true },
      },
    ],
    ...overrides,
  });
const delivered = (overrides = {}) =>
  onTarget({
    target: { path: archived(PLAN), status: 'implemented', linked: true },
    delivery: 20,
    approval: null,
    ...overrides,
  });
const MERGE = { number: 20, outcome: 'evaluated', onTarget: true, carried: [PLAN] };

function facts(overrides = {}) {
  return {
    reference: REFERENCE,
    baseBranch: 'develop',
    language: 'en',
    repository: { provider: 'github', host: 'github.com', slug: 'acme/widgets' },
    login: LOGIN,
    roles: ROLES,
    issue: { closed: false, labels: ['bug'] },
    comments: [],
    plans: [inPull()],
    merges: [],
    openLinks: [PLAN],
    event: null,
    ...overrides,
  };
}

const comment = (body, login = LOGIN, id = 100) => ({ id, body, author: { login } });

// One write as a short line, so a whole write log reads as the transition table does.
const line = ({ operation, input }) => {
  const payload = input.payload ?? {};
  const detail = payload.label ?? payload.labels?.join() ?? payload.name ?? null;
  return detail === null ? operation : `${operation} ${detail}`;
};
const log = (projection) => issueWrites(projection).map(line);

// The forge after the projection's writes all succeeded, as the next run's facts.
function settled(input, changes = {}) {
  const projection = projectIssueState(input);
  const labels = new Set(input.issue.labels);
  const comments = [...input.comments];
  let { closed } = input.issue;
  for (const { operation, step, input: write } of issueWrites(projection)) {
    if (operation === 'issue-close') closed = true;
    if (operation === 'issue-label-add') labels.add(write.payload.labels[0]);
    if (operation === 'issue-label-remove') labels.delete(write.payload.label);
    if (operation === 'issue-comment') {
      comments.push(comment(write.payload.body, LOGIN, step === 'closing-reason' ? 500 : 100));
    }
    if (operation === 'issue-comment-update') {
      // The confirming update of a comment this list created names no ID.
      const id = write.commentId ?? 100;
      const index = comments.findIndex((entry) => entry.id === id);
      comments[index] = comment(write.payload.body, LOGIN, id);
    }
  }
  return { ...input, issue: { closed, labels: [...labels] }, comments, ...changes };
}
const recordOf = (input) =>
  parseRecord(input.comments.find((entry) => entry.id === 100).body, input.reference).record;
const statusOf = (input) => input.comments.find((entry) => entry.id === 100).body;

// Every add is followed by the update that confirms its claim.
const CREATE = [
  'issue-comment',
  'label-create planned',
  'issue-label-add planned',
  'issue-comment-update',
];

// ---------------------------------------------------------------------------------------------
// Transition table: the exact writes of each row

// Invariant: each transition writes exactly its row, and repeating it with the resulting issue
// writes nothing.
test('every transition row has its exact write log and is idempotent', () => {
  const published = settled(facts());
  const approvedPlan = inPull({ approval: { state: 'approved', source: 'pull-request' } });
  const approved = settled({ ...published, plans: [approvedPlan] });
  const started = settled({ ...approved, event: { started: { plan: PLAN, branch: 'fix/sort' } } });
  const target = onTarget({ approval: { state: 'approved', source: 'pull-request' } });
  const rows = [
    ['published', facts(), CREATE],
    [
      'approved',
      { ...published, plans: [approvedPlan] },
      [
        'issue-comment-update',
        'label-create approved',
        'issue-label-add approved',
        'issue-comment-update',
      ],
    ],
    [
      'stale',
      { ...approved, plans: [inPull({ approval: { state: 'stale', source: 'pull-request' } })] },
      ['issue-label-remove approved', 'issue-comment-update'],
    ],
    [
      'started',
      { ...approved, event: { started: { plan: PLAN, branch: 'fix/sort' } } },
      [
        'issue-comment-update',
        'label-create in-progress',
        'issue-label-add in-progress',
        'issue-comment-update',
      ],
    ],
    [
      'delivery open',
      { ...started, event: null, plans: [{ ...target, delivery: 20 }] },
      ['issue-comment-update'],
    ],
    [
      'merged',
      { ...started, event: null, plans: [delivered()], merges: [MERGE], openLinks: [] },
      ['issue-comment', 'issue-close', 'issue-label-remove in-progress', 'issue-comment-update'],
    ],
    [
      'discarded',
      {
        ...started,
        event: null,
        plans: [inPull({ carriers: [{ number: 9, state: 'closed', branch: 'x', plan: null }] })],
        openLinks: [],
      },
      [
        'issue-label-remove planned',
        'issue-label-remove approved',
        'issue-label-remove in-progress',
        'issue-comment-update',
      ],
    ],
  ];
  for (const [name, input, expected] of rows) {
    assert.deepEqual(log(projectIssueState(input)), expected, name);
    const after = settled(input);
    // The merge event and the started event stay in the input: the same call twice.
    assert.deepEqual(log(projectIssueState(after)), [], `${name} repeated`);
    assert.equal(
      after.comments.filter((entry) => entry.body.startsWith(STATUS_MARKER_LINE)).length,
      1,
      name,
    );
  }
});

// Invariant: an unpublished plan writes nothing, whichever event names it.
test('a local draft produces no write', () => {
  const draft = onTarget({ target: null, planPullRequest: null, approval: null });
  for (const event of [null, { started: { plan: PLAN, branch: 'fix/sort' } }]) {
    const projection = projectIssueState(facts({ plans: [draft], openLinks: [], event }));
    assert.deepEqual(log(projection), []);
    assert.deepEqual(projection.reports, [{ code: 'plan-not-published', path: PLAN }]);
  }
  assert.deepEqual(log(projectIssueState(facts({ plans: [], openLinks: [] }))), []);
});

// Invariant: a delivery pull request that publishes first yields one comment linking its plan path.
test('a delivery pull request that carries the plan first writes one comment linking it', () => {
  const plan = onTarget({
    target: null,
    planPullRequest: null,
    delivery: 20,
    approval: null,
    carriers: [
      {
        number: 20,
        state: 'open',
        branch: 'fix/sort',
        plan: { path: archived(PLAN), status: 'implemented', linked: true },
      },
    ],
  });
  const projection = projectIssueState(facts({ plans: [plan], openLinks: [] }));
  assert.deepEqual(log(projection), ['issue-comment']);
  const body = renderStatusComment(projection);
  assert.ok(body.includes(`https://github.com/acme/widgets/blob/fix/sort/${archived(PLAN)}`), body);
  assert.ok(body.includes('[#20](https://github.com/acme/widgets/pull/20)'));
});

// ---------------------------------------------------------------------------------------------
// Approval

// Invariant: only an approval the forge verified is mirrored. Every other decided state takes an
// owned label away; `blocked` and a receipt change nothing.
test('each approval state maps to its label change', () => {
  const base = settled(
    facts({ plans: [inPull({ approval: { state: 'approved', source: 'x' } })] }),
  );
  for (const [approval, writes] of [
    [{ state: 'approved', source: 'pull-request' }, []],
    [
      { state: 'stale', source: 'pull-request' },
      ['issue-label-remove approved', 'issue-comment-update'],
    ],
    [{ state: 'absent', source: null }, ['issue-label-remove approved', 'issue-comment-update']],
    [
      { state: 'invalid', source: 'pull-request' },
      ['issue-label-remove approved', 'issue-comment-update'],
    ],
    [{ state: 'blocked', source: null, blocker: 'forge-read-failed' }, []],
  ]) {
    const projection = projectIssueState({ ...base, plans: [inPull({ approval })] });
    assert.deepEqual(log(projection), writes, approval.state);
    assert.equal(
      projection.reports.some((entry) => entry.code === 'approval-blocked'),
      approval.state === 'blocked',
    );
  }
  const receipt = projectIssueState(
    facts({ plans: [inPull({ approval: { state: 'approved', source: 'receipt' } })] }),
  );
  assert.deepEqual(log(receipt), CREATE);
});

test('two open plans carry the approved label only when both are approved', () => {
  const plan = (path, state) => ({ ...inPull({ approval: { state, source: 'x' } }), path });
  const of = (...states) =>
    log(
      projectIssueState(
        facts({
          plans: [plan(PLAN, states[0]), plan(SECOND, states[1])],
          openLinks: [PLAN, SECOND],
        }),
      ),
    ).filter((entry) => entry === 'issue-label-add approved').length;
  assert.deepEqual(
    [of('approved', 'approved'), of('approved', 'absent'), of('approved', 'blocked')],
    [1, 0, 0],
  );
  const body = renderStatusComment(
    projectIssueState(facts({ plans: [plan(SECOND, 'absent'), plan(PLAN, 'approved')] })),
  );
  assert.ok(body.indexOf(`\`${PLAN}\``) < body.indexOf('merge not approved'), body);
  assert.equal(body.split('\n').filter((entry) => entry.startsWith('- ')).length, 2);
});

// ---------------------------------------------------------------------------------------------
// Ownership

// Invariant: a label that was on the issue before is never claimed, so neither a void nor a discard
// nor a close removes it, with default and mapped names alike.
test('a pre-existing label survives a voided approval, a discard and a close', () => {
  const roles = { ...ROLES, planned: 'Ready', approved: 'Go', inProgress: 'Doing' };
  const base = settled(
    facts({
      roles,
      issue: { closed: false, labels: ['ready', 'Go', 'Doing'] },
      plans: [inPull({ approval: { state: 'approved', source: 'x' } })],
      event: { started: { plan: PLAN } },
    }),
  );
  assert.deepEqual(recordOf(base).owned, {});
  assert.deepEqual(base.issue.labels, ['ready', 'Go', 'Doing']);
  for (const changes of [
    { plans: [inPull({ approval: { state: 'stale', source: 'x' } })] },
    { plans: [inPull({ carriers: [] })], openLinks: [], event: null },
    { plans: [delivered()], merges: [MERGE], openLinks: [], event: null },
  ]) {
    const writes = log(projectIssueState({ ...base, ...changes }));
    assert.ok(!writes.some((entry) => entry.startsWith('issue-label-remove')), writes.join());
  }
});

test('a claim is dropped once the label is gone, and a remapped role moves its owned label', () => {
  const published = settled(facts());
  assert.deepEqual(recordOf(published).owned, { planned: 'planned' });
  // Removed by a person, then discarded: nothing to remove, and no claim is left behind.
  const gone = settled({
    ...published,
    issue: { closed: false, labels: [] },
    plans: [inPull({ carriers: [] })],
    openLinks: [],
  });
  assert.deepEqual(recordOf(gone).owned, {});
  const remapped = { ...published, roles: { ...ROLES, planned: 'Ready' } };
  assert.deepEqual(log(projectIssueState(remapped)), [
    'issue-label-remove planned',
    'issue-comment-update',
    'label-create Ready',
    'issue-label-add Ready',
    'issue-comment-update',
  ]);
  assert.deepEqual(recordOf(settled(remapped)).owned, { planned: 'Ready' });
});

// Invariant: the record states only what is true after a partial failure, so the retry repeats the
// missing writes and neither loses nor invents ownership.
test('the record after a failed write claims no failed add and keeps a failed removal', () => {
  const add = projectIssueState(facts());
  const failure = { operation: 'issue-label-add', target: 'planned', code: 'COMMAND_FAILED' };
  const body = renderStatusComment(add, { failedAdds: ['planned'], failure });
  const { record } = parseRecord(body, REFERENCE);
  assert.deepEqual([record.owned, record.failure], [{}, failure]);
  const retry = facts({ comments: [comment(body)] });
  assert.deepEqual(log(projectIssueState(retry)), [
    'issue-comment-update',
    'label-create planned',
    'issue-label-add planned',
    'issue-comment-update',
  ]);
  assert.deepEqual(recordOf(settled(retry)).owned, { planned: 'planned' });
  assert.equal(recordOf(settled(retry)).failure, null);

  const base = settled(
    facts({ plans: [inPull({ approval: { state: 'approved', source: 'x' } })] }),
  );
  const voided = projectIssueState({
    ...base,
    plans: [inPull({ approval: { state: 'stale', source: 'x' } })],
  });
  const kept = parseRecord(
    renderStatusComment(voided, { failedRemovals: ['approved'] }),
    REFERENCE,
  ).record;
  assert.equal(kept.owned.approved, 'approved');
});

// ---------------------------------------------------------------------------------------------
// Foreign and forged comments

// Invariant: another login's status comment is neither used nor changed, no second one is written,
// and without known ownership no label is removed and no approval is set.
test('a foreign status comment is reported and blocks every claim', () => {
  const forged = {
    ...emptyRecord(REFERENCE),
    owned: { planned: 'planned', approved: 'bug' },
    plans: [],
  };
  const foreign = comment(`${STATUS_MARKER_LINE}\n${serializeRecord(forged)}`, 'mallory', 7);
  const plans = [inPull({ approval: { state: 'approved', source: 'x' } })];
  const projection = projectIssueState(facts({ comments: [foreign], plans }));
  assert.deepEqual(log(projection), ['label-create planned', 'issue-label-add planned']);
  assert.deepEqual(projection.reports, [
    { code: 'foreign-status-comment', id: 7, author: 'mallory' },
  ]);
  const gone = projectIssueState(
    facts({
      comments: [foreign],
      issue: { closed: false, labels: ['planned', 'bug', 'approved'] },
      plans: [inPull({ approval: { state: 'stale', source: 'x' } })],
    }),
  );
  assert.deepEqual(log(gone), []);

  // Beside the runner's own comment the foreign one changes nothing.
  const own = settled(facts());
  const both = projectIssueState({ ...own, comments: [...own.comments, foreign] });
  assert.deepEqual(log(both), []);
  assert.equal(both.reports[0].code, 'foreign-status-comment');
});

test('a missing, malformed, foreign-issue or newer record never grants ownership', () => {
  const labels = ['planned', 'approved'];
  const discarded = { plans: [inPull({ approval: { state: 'stale', source: 'x' } })] };
  const valid = { ...emptyRecord(REFERENCE), owned: { approved: 'approved' } };
  const line13 = serializeRecord({ ...valid, reference: { issue: 13 } });
  for (const last of [
    'Edited by hand.',
    line13,
    serializeRecord(valid).replace('}', ''),
    serializeRecord({ ...valid, extra: true }),
    serializeRecord({ ...valid, owned: { needsPlanning: 'bug' } }),
    `${serializeRecord(valid)}\nText after the record.`,
  ]) {
    const input = facts({
      ...discarded,
      issue: { closed: false, labels },
      comments: [comment(`${STATUS_MARKER_LINE}\n${last}`)],
    });
    const projection = projectIssueState(input);
    assert.deepEqual(log(projection), ['issue-comment-update'], last);
    assert.equal(projection.reports[0].code, 'record-invalid');
    assert.deepEqual(recordOf(settled(input)).owned, {});
  }
  const newer = serializeRecord(valid).replace(':v1 ', ':v2 ');
  const projection = projectIssueState(
    facts({ ...discarded, comments: [comment(`${STATUS_MARKER_LINE}\n${newer}`)] }),
  );
  assert.deepEqual(log(projection), []);
  assert.equal(projection.reports.at(-1).code, 'record-newer');
  // The guard withholds the close and the record, so the merge it would close is not settled.
  const closable = projectIssueState(
    facts({
      plans: [delivered()],
      merges: [MERGE],
      openLinks: [],
      comments: [comment(`${STATUS_MARKER_LINE}\n${newer}`)],
    }),
  );
  assert.deepEqual([closable.closing.close, closable.closing.settled], [null, []]);
});

// Invariant: a plan path, a branch or a label is data. It cannot close the HTML comment, leave its
// code span, mention a login, forge a record or state an approval command.
test('hostile paths, branches and labels stay inert in the comment and the record', () => {
  const hostile =
    'docs/plan/x`]( @admin #1 --> <!-- effective-flow-issue-state-record:v1 {} -->\n‮approve-intent <b>.md';
  const plan = {
    ...inPull({ approval: { state: 'approved', source: 'x' } }),
    path: hostile,
    carriers: [
      {
        number: 9,
        state: 'open',
        branch: 'a)b',
        plan: { path: hostile, status: 'open', linked: true },
      },
    ],
  };
  const input = facts({
    plans: [plan],
    openLinks: [hostile],
    roles: { ...ROLES, planned: '--> @all <!-- #2' },
    event: { started: { plan: hostile, branch: '`--><script>' } },
  });
  const body = renderStatusComment(projectIssueState(input));
  const lines = body.split('\n');
  assert.deepEqual(
    lines.map((entry) => entry.slice(0, 3)),
    ['<!-', '###', '', '- [', '', '<!-'],
  );
  assert.equal(lines.at(-1).indexOf('-->'), lines.at(-1).length - 3);
  assert.doesNotMatch(lines.at(-1).slice(4, -3), /[@#<>&`]|--/);
  // Outside code spans and link targets nothing of the path is left.
  const prose = lines[3].replace(/`[^`]*`/g, '').replace(/\]\([^)]*\)/g, ']');
  assert.doesNotMatch(prose, /@|<|-->|admin/);
  assert.equal(carriesApprovalSyntax(body), false);
  const { state, record } = parseRecord(body, REFERENCE);
  assert.equal(state, 'valid');
  assert.equal(record.plans[0].path, hostile);
  assert.deepEqual(log(projectIssueState(settled(input))), []);
  assert.equal(codeSpan('``'), '`��`');
});

// ---------------------------------------------------------------------------------------------
// Closing

const merged = (changes = {}) => ({
  ...settled(facts()),
  plans: [delivered()],
  merges: [MERGE],
  openLinks: [],
  ...changes,
});

test('a merge closes only when the plan is delivered and no other plan is open', () => {
  const closed = merged();
  assert.ok(log(projectIssueState(closed)).includes('issue-close'));
  const reason = issueWrites(projectIssueState(closed))[0].input.payload.body;
  assert.ok(reason.includes('[#20](https://github.com/acme/widgets/pull/20)'), reason);
  assert.ok(!reason.startsWith('<!--'));

  const second = {
    ...onTarget(),
    path: SECOND,
    target: { path: SECOND, status: 'open', linked: true },
  };
  const cases = [
    ['other-plan-open', merged({ plans: [delivered(), second], openLinks: [SECOND] })],
    [
      'plan-not-implemented',
      merged({
        plans: [onTarget({ delivery: 20 })],
        merges: [{ ...MERGE, carried: [] }],
        openLinks: [PLAN],
      }),
    ],
  ];
  for (const [reasonCode, input] of cases) {
    const projection = projectIssueState(input);
    assert.ok(!log(projection).includes('issue-close'), reasonCode);
    assert.deepEqual(projection.closing.note, { pullRequest: 20, reason: reasonCode });
    const after = settled(input);
    assert.match(statusOf(after), /This issue stays open after \[#20\]/);
    assert.deepEqual(log(projectIssueState(after)), [], reasonCode);
    // A later reconcile without the merge event keeps the note while a plan is open.
    if (reasonCode === 'plan-not-implemented') {
      assert.deepEqual(log(projectIssueState({ ...after, merges: [] })), []);
    }
  }
});

test('an unverified merge and one into another branch close nothing and are reported', () => {
  for (const [merge, code] of [
    [{ ...MERGE, outcome: 'untrusted', carried: [] }, 'merge-unverified'],
    [{ ...MERGE, outcome: 'truncated', carried: [] }, 'merge-unverified'],
    [{ ...MERGE, onTarget: false }, 'merge-not-on-target'],
  ]) {
    const projection = projectIssueState(merged({ merges: [merge] }));
    assert.equal(projection.closing.close, null);
    assert.equal(projection.reports[0].code, code);
  }
});

test('merging only the plan pull request closes nothing and adds no note', () => {
  const projection = projectIssueState(
    merged({
      plans: [onTarget()],
      merges: [{ number: 9, outcome: 'evaluated', onTarget: true, carried: [] }],
      openLinks: [PLAN],
    }),
  );
  assert.deepEqual([projection.closing.close, projection.closing.note], [null, null]);
});

// Invariant: a merge closes an issue once. A reopened issue stays open after it, and the next
// plan's merge closes it again although the first plan is still listed.
test('an already closed issue is a no-op, and a reopened one closes on the next plan only', () => {
  const byHand = merged({ issue: { closed: true, labels: ['planned'] } });
  assert.deepEqual(log(projectIssueState(byHand)), ['issue-comment-update']);

  const closed = settled(merged());
  assert.equal(closed.issue.closed, true);
  const reopened = { ...closed, issue: { ...closed.issue, closed: false } };
  assert.deepEqual(log(projectIssueState(reopened)), []);
  const second = {
    ...delivered({ delivery: 30, planPullRequest: 29 }),
    path: SECOND,
    target: { path: archived(SECOND), status: 'implemented', linked: true },
  };
  const next = {
    ...reopened,
    plans: [delivered(), second],
    merges: [MERGE, { ...MERGE, number: 30, carried: [SECOND] }],
  };
  const projection = projectIssueState(next);
  assert.equal(projection.closing.close.number, 30);
  assert.ok(log(projection).includes('issue-close'));
  assert.doesNotMatch(projection.reasonBody, /sort-names/);
});

test('a failed close leaves the merge unsettled, and the retry reuses the reason comment', () => {
  const projection = projectIssueState(merged());
  const failure = { operation: 'issue-close', target: null, code: 'COMMAND_FAILED' };
  const body = renderStatusComment(projection, { closeFailed: true, failure });
  const { record } = parseRecord(body, REFERENCE);
  assert.deepEqual([record.settled, record.failure], [[], failure]);
  const retry = merged({ comments: [comment(body), comment(projection.reasonBody, LOGIN, 500)] });
  assert.deepEqual(log(projectIssueState(retry)), ['issue-close', 'issue-comment-update']);
});

test('a delivery closed unmerged is no longer shown as the delivery', () => {
  const open = settled(facts({ plans: [onTarget({ delivery: 20 })] }));
  const after = settled({
    ...open,
    plans: [onTarget({ carriers: [{ number: 20, state: 'closed', branch: 'x', plan: null }] })],
  });
  assert.equal(recordOf(after).plans[0].delivery, null);
  assert.doesNotMatch(statusOf(after), /delivery pull request/);
});

const start = { started: { plan: PLAN, branch: 'fix/sort' } };

// Invariant: a run ends with its unmerged delivery, so nothing shows the plan as in progress any
// more until a new start, and then the label comes back.
test('a delivery closed unmerged ends the run, and a new start begins one', () => {
  const started = settled(facts({ plans: [onTarget()], event: start }));
  const open = settled({ ...started, event: null, plans: [onTarget({ delivery: 20 })] });
  const closed = onTarget({
    carriers: [{ number: 20, state: 'closed', branch: 'x', plan: null }],
  });
  const ended = { ...open, plans: [closed] };
  assert.deepEqual(log(projectIssueState(ended)), [
    'issue-label-remove in-progress',
    'issue-comment-update',
  ]);
  const after = settled(ended);
  const [plan] = recordOf(after).plans;
  assert.deepEqual([plan.started, plan.branch, plan.delivery], [false, null, null]);
  assert.doesNotMatch(statusOf(after), /in progress/);
  assert.deepEqual(log(projectIssueState(after)), []);
  const again = log(projectIssueState({ ...after, event: start }));
  assert.ok(again.includes('issue-label-add in-progress'), again.join());
});

// Invariant: a person who takes the owned `in-progress` label off ends the mirrored run; a label
// that was never written is still added by the retry.
test('a vanished in-progress label is a reset, one that was never written is not', () => {
  const published = settled(facts({ plans: [onTarget()] }));
  const running = settled({ ...published, event: start });
  assert.ok(running.issue.labels.includes('in-progress'));
  const removed = {
    ...running,
    event: null,
    issue: { closed: false, labels: ['bug', 'planned'] },
  };
  assert.deepEqual(log(projectIssueState(removed)), ['issue-comment-update']);
  const after = settled(removed);
  assert.equal(recordOf(after).plans[0].started, false);
  assert.equal(recordOf(after).owned.inProgress, undefined);
  assert.deepEqual(log(projectIssueState(after)), []);
  assert.ok(
    log(projectIssueState({ ...after, event: start })).includes('issue-label-add in-progress'),
  );

  const failure = { operation: 'issue-label-add', target: 'in-progress', code: 'COMMAND_FAILED' };
  const body = renderStatusComment(projectIssueState({ ...published, event: start }), {
    failedAdds: ['inProgress'],
    failure,
  });
  const retry = { ...published, comments: [comment(body)] };
  assert.ok(log(projectIssueState(retry)).includes('issue-label-add in-progress'));
});

// Invariant: a call for one branch judges only plans that target it. A plan of another branch keeps
// its entry, its line and its labels whichever call runs, is never discarded, and blocks the close.
test('a plan of another target branch is kept as recorded and keeps the issue open', () => {
  const first = settled(facts({ plans: [onTarget({ approval: { state: 'approved' } })] }));
  const other = {
    ...first,
    baseBranch: 'main',
    plans: [
      { path: PLAN, elsewhere: true, base: 'develop' },
      {
        ...delivered({ delivery: 30, planPullRequest: 29 }),
        path: SECOND,
        target: { path: archived(SECOND), status: 'implemented', linked: true },
      },
    ],
    merges: [{ ...MERGE, number: 30, carried: [SECOND] }],
    openLinks: [PLAN],
  };
  const projection = projectIssueState(other);
  assert.equal(projection.closing.close, null);
  assert.deepEqual(projection.closing.note, { pullRequest: 30, reason: 'other-plan-open' });
  assert.deepEqual(projection.removals, []);
  const after = settled(other);
  const line = statusOf(first).split('\n')[3];
  assert.equal(statusOf(after).split('\n')[3], line, 'the line keeps its own branch');
  assert.deepEqual(
    recordOf(after).plans.map((plan) => [plan.path, plan.base, plan.state]),
    [
      [PLAN, 'develop', 'open'],
      [SECOND, 'main', 'implemented'],
    ],
  );
  // The next call for the first branch changes nothing, and neither does the other one again.
  const back = {
    ...after,
    baseBranch: 'develop',
    plans: [first.plans[0], { path: SECOND, elsewhere: true, base: 'main' }],
    merges: [],
  };
  assert.deepEqual(log(projectIssueState(back)), []);
  assert.deepEqual(log(projectIssueState(after)), []);

  const unknown = projectIssueState(
    facts({ plans: [{ path: PLAN, elsewhere: true, base: 'main' }], openLinks: [PLAN] }),
  );
  assert.deepEqual(log(unknown), []);
  assert.deepEqual(unknown.reports, [
    { code: 'plan-targets-other-branch', path: PLAN, base: 'main' },
  ]);
});

// Invariant: an announced close of an issue that is open again is repeated only where the facts show
// that it never took effect; otherwise a person may have reopened it, and nothing closes it.
test('an announced close is repeated only when it provably never took effect', () => {
  const projection = projectIssueState(merged());
  const announced = comment(projection.reasonBody, LOGIN, 500);
  const forgejo = { provider: 'forgejo', host: 'git.example', slug: 'acme/widgets' };
  const run = ({ failure, reopened, repository }) => {
    const changes = repository ? { repository } : {};
    const reason = repository
      ? comment(projectIssueState(merged(changes)).reasonBody, LOGIN, 500)
      : announced;
    const own = projectIssueState({ ...settled(facts()), ...changes });
    const status = comment(renderStatusComment(own, failure ? { failure } : {}));
    return projectIssueState(
      merged({
        ...changes,
        issue: { closed: false, labels: ['bug', 'planned'], reopened },
        comments: [status, reason],
      }),
    );
  };
  const failure = { operation: 'issue-close', target: null, code: 'COMMAND_FAILED' };
  for (const [name, input, close] of [
    ['GitHub states no reopening', { reopened: false }, 20],
    ['GitHub states a reopening', { reopened: true }, null],
    ['Forgejo states nothing', { repository: forgejo }, null],
    ['a recorded failed close on Forgejo', { repository: forgejo, failure }, 20],
    ['a recorded failed close on GitHub', { reopened: true, failure }, 20],
    [
      'an unconfirmed close',
      { repository: forgejo, failure: { ...failure, code: 'CLOSE_UNCONFIRMED' } },
      null,
    ],
  ]) {
    const result = run(input);
    assert.equal(result.closing.close?.number ?? null, close, name);
    assert.equal(result.reasonBody, null, name);
    assert.equal(
      result.reports.some((entry) => entry.code === 'close-undecided'),
      close === null,
      name,
    );
  }
});

// Invariant: an issue that was ever reopened is not closed by a merge the runner never recorded as a
// delivery and never announced; that merge is left undecided and settled, and the next run, whose
// record now holds that delivery, still does not close.
test('a reopened issue is not closed again by a merge the runner never recorded', () => {
  const reopened = { closed: false, labels: ['bug', 'planned'], reopened: true };
  const prior = settled(facts({ plans: [onTarget()] }));
  const input = { ...prior, issue: reopened, plans: [delivered()], merges: [MERGE], openLinks: [] };
  const projection = projectIssueState(input);
  assert.equal(projection.closing.close, null);
  assert.equal(projection.reasonBody, null);
  assert.ok(!log(projection).includes('issue-close'));
  assert.ok(
    projection.reports.some(
      (entry) => entry.code === 'close-undecided' && entry.pullRequest === 20,
    ),
  );
  assert.ok(projection.closing.settled.includes(20));

  const next = { ...settled(input), issue: reopened };
  const again = projectIssueState(next);
  assert.equal(again.closing.close, null);
  assert.ok(!log(again).includes('issue-close'));
});

// Invariant: a merge the prior record holds as the plan's delivery is the plan's own merge, so it still
// closes an issue that was reopened in between.
test('a reopened issue is closed by a merge the record holds as the plan delivery', () => {
  const reopened = { closed: false, labels: ['bug', 'planned'], reopened: true };
  const prior = settled(facts({ plans: [onTarget({ delivery: 20 })] }));
  const projection = projectIssueState({
    ...prior,
    issue: reopened,
    plans: [delivered()],
    merges: [MERGE],
    openLinks: [],
  });
  assert.equal(projection.closing.close.number, 20);
  assert.ok(log(projection).includes('issue-close'));
});

// Invariant: this residual is deliberate. GitHub's `reopened` holds for any reopen in the issue's
// history, so an issue ever reopened is not closed by an unrecorded delivery, even one the runner
// never closed and holds no record for; the merge is settled and the new status comment persists it.
test('an ever reopened issue is not closed by a delivery without any record', () => {
  const input = facts({
    issue: { closed: false, labels: ['bug', 'planned'], reopened: true },
    comments: [],
    plans: [delivered()],
    merges: [MERGE],
    openLinks: [],
  });
  const projection = projectIssueState(input);
  assert.equal(projection.closing.close, null);
  assert.ok(!log(projection).includes('issue-close'));
  assert.ok(
    projection.reports.some(
      (entry) => entry.code === 'close-undecided' && entry.pullRequest === 20,
    ),
  );
  assert.ok(projection.closing.settled.includes(20));
  assert.deepEqual(recordOf(settled(input)).settled, [20]);
});

// Invariant: beside a foreign status comment the runner writes no comment, so nothing persists the
// settled merge: an ever reopened issue still never closes through an unrecorded delivery, and the
// undecided close is reported again on every sync.
test('beside a foreign status comment the undecided close repeats and never closes', () => {
  const record = serializeRecord(emptyRecord(REFERENCE));
  const foreign = comment(`${STATUS_MARKER_LINE}\n${record}`, 'mallory', 7);
  const reopened = { closed: false, labels: ['bug', 'planned'], reopened: true };
  const input = facts({
    issue: reopened,
    comments: [foreign],
    plans: [delivered()],
    merges: [MERGE],
    openLinks: [],
  });
  const next = { ...settled(input), issue: reopened };
  for (const run of [input, next]) {
    const projection = projectIssueState(run);
    assert.equal(projection.closing.close, null);
    assert.equal(projection.comment, null);
    assert.ok(log(projection).every((entry) => !entry.startsWith('issue-c')));
    assert.ok(
      projection.reports.some(
        (entry) => entry.code === 'close-undecided' && entry.pullRequest === 20,
      ),
    );
  }
  assert.deepEqual(next.comments, [foreign]);
});

// Invariant: a plan without one readable issue header is never silently ignored at a close: one that
// names this issue keeps it open, one that cannot be read at all is reported.
test('a plan with an unreadable issue header is reported at the close', () => {
  const suspect = { path: SECOND, named: true };
  const held = projectIssueState(merged({ suspects: [suspect] }));
  assert.equal(held.closing.close, null);
  assert.deepEqual(held.closing.note, { pullRequest: 20, reason: 'other-plan-open' });
  const closed = projectIssueState(merged({ suspects: [{ ...suspect, named: false }] }));
  assert.equal(closed.closing.close.number, 20);
  for (const { reports } of [held, closed]) {
    assert.equal(reports[0].code, 'plan-header-unreadable');
    assert.equal(reports[0].path, SECOND);
  }
});

// Invariant: the note names what really holds the issue open: an open pull request that revises the
// delivered plan itself is no other plan.
test('an open revision of the delivered plan has its own note', () => {
  const texts = {
    en: /an open pull request still changes its plan/,
    de: /ändert seinen Plan noch/,
  };
  for (const [language, text] of Object.entries(texts)) {
    const held = projectIssueState({
      ...settled(facts({ language })),
      plans: [delivered()],
      merges: [MERGE],
      openLinks: [PLAN],
    });
    assert.equal(held.closing.close, null);
    assert.deepEqual(held.closing.note, { pullRequest: 20, reason: 'plan-revision-open' });
    assert.match(renderStatusComment(held), text);
  }
  const both = projectIssueState(merged({ openLinks: [PLAN, SECOND] }));
  assert.equal(both.closing.note.reason, 'other-plan-open');
});

// Invariant: the record is checked by the rule that reads it back, so ownership is never written in a
// form the next run refuses.
test('a record the next read would refuse is never rendered', () => {
  const unclear = inPull();
  unclear.carriers[0].plan.status = 'unclear';
  assert.throws(() => projectIssueState(facts({ plans: [unclear] })), {
    name: 'RecordInvalidError',
  });
  // An external issue owns no label, so its record stays valid although its roles have no name.
  const external = settled(
    facts({
      reference: { externalIssue: 'ABC-7' },
      roles: { planned: '', approved: '', inProgress: '' },
      issue: { closed: false, labels: [] },
    }),
  );
  assert.deepEqual(recordOf(external).owned, {});
});

test('a plan whose copy cannot be read keeps its recorded state and is reported', () => {
  const published = settled(facts());
  const projection = projectIssueState({
    ...published,
    plans: [onTarget({ target: null, unreadable: true, approval: null })],
  });
  assert.equal(projection.plans[0].state, 'open');
  assert.deepEqual(projection.removals, []);
  assert.deepEqual(projection.reports, [{ code: 'plan-unreadable', path: PLAN }]);
});

// ---------------------------------------------------------------------------------------------
// External issues, language and size

test('an external issue gets only the two native states and a comment where both capabilities exist', () => {
  const states = { started: 'S1', done: 'D1' };
  const both = { commentCreate: true, commentUpdateById: true };
  const external = facts({
    reference: { externalIssue: 'ABC-7' },
    issue: { closed: false, labels: [] },
    event: { started: { plan: PLAN, branch: 'fix/x' } },
  });
  const actions = (input, options) =>
    externalInstructions(projectIssueState(input), { states, capabilities: both, ...options });
  const started = actions(external, { phase: 'unstarted' });
  assert.deepEqual(
    started.instructions.map(({ action, state }) => [action, state ?? null]),
    [
      ['set-state', 'S1'],
      ['comment-create', null],
    ],
  );
  assert.deepEqual(actions(external, { phase: 'started', capabilities: { commentCreate: true } }), {
    instructions: [],
    reports: [{ code: 'external-comment-unavailable' }],
    settled: [],
  });
  const done = actions(
    { ...external, event: null, plans: [delivered()], merges: [MERGE], openLinks: [] },
    { phase: 'started' },
  );
  // The comment announces the close, and the later instructions refer to the one it created.
  assert.deepEqual(
    done.instructions.map(({ action, state, commentId }) => [action, state ?? commentId]),
    [
      ['comment-create', undefined],
      ['set-state', 'D1'],
      ['comment-update', null],
    ],
  );
  // Without a comment nothing can announce it: the close is still requested, as the limit states.
  const silent = actions(
    { ...external, event: null, plans: [delivered()], merges: [MERGE], openLinks: [] },
    { phase: 'started', capabilities: {} },
  );
  assert.deepEqual(
    silent.instructions.map(({ action, state }) => [action, state]),
    [['set-state', 'D1']],
  );
  assert.deepEqual(silent.settled, [20]);
  const unset = actions(external, { phase: 'unstarted', states: { started: null, done: null } });
  assert.deepEqual(unset.reports, [{ code: 'external-state-unset', role: 'started' }]);
});

// Invariant: an external close is announced before it is made, so a lost last update never makes it
// twice over a person who reopened the issue; a refusal the tracker stated makes it repeatable.
test('an external close whose last comment update was lost is not repeated after a reopening', () => {
  const reference = { externalIssue: 'ABC-7' };
  const capabilities = { commentCreate: true, commentUpdateById: true };
  const started = settled(facts({ reference, issue: { closed: false, labels: [] } }));
  const delivery = { plans: [delivered()], merges: [MERGE], openLinks: [] };
  const run = (body, closed = false) => {
    const projection = projectIssueState({
      ...started,
      ...delivery,
      issue: { closed, labels: [] },
      comments: body === null ? started.comments : [comment(body)],
    });
    const { instructions } = externalInstructions(projection, {
      phase: closed ? 'terminal' : 'started',
      capabilities,
      states: { started: 'S1', done: 'D1' },
    });
    return { projection, instructions };
  };
  const states = ({ instructions }) =>
    instructions.filter((entry) => entry.action === 'set-state').map((entry) => entry.state);
  const [announced, done, last] = run(null).instructions;
  assert.deepEqual(
    [announced.action, done.state, last.action],
    ['comment-update', 'D1', 'comment-update'],
  );

  const reopened = run(announced.body);
  assert.deepEqual(reopened.instructions, []);
  assert.deepEqual(reopened.projection.reports, [{ code: 'close-undecided', pullRequest: 20 }]);

  const refused = run(done.onRefusal.body);
  assert.deepEqual(states(refused), ['D1']);
  // The announcement of the retry withdraws the refusal, so it is undecided again when it is lost.
  assert.deepEqual(run(refused.instructions[0].body).instructions, []);

  const closed = run(announced.body, true);
  assert.deepEqual(states(closed), []);
  const { record } = parseRecord(closed.instructions[0].body, reference);
  assert.deepEqual([record.settled, record.closing, record.failure], [[20], null, null]);
  assert.deepEqual(run(last.body).instructions, [], 'a recorded close stays settled');
});

// Invariant: a merge counts as settled only when its close could be requested, so a done state that is
// configured later still closes the issue, and until then a repeated call writes nothing.
test('an external merge without a configured done state stays unsettled until the state is set', () => {
  const reference = { externalIssue: 'ABC-7' };
  const started = settled(facts({ reference, issue: { closed: false, labels: [] } }));
  const run = (comments, done) =>
    externalInstructions(
      projectIssueState({
        ...started,
        plans: [delivered()],
        merges: [MERGE],
        openLinks: [],
        comments,
      }),
      {
        phase: 'started',
        capabilities: { commentCreate: true, commentUpdateById: true },
        states: { started: 'S1', done },
      },
    );
  const unset = [{ code: 'external-state-unset', role: 'done' }];
  for (const [comments, action] of [
    [started.comments, 'comment-update'],
    [[], 'comment-create'],
  ]) {
    const first = run(comments, null);
    assert.deepEqual(
      first.instructions.map((entry) => entry.action),
      [action],
    );
    assert.deepEqual(first.reports, unset);
    const { body } = first.instructions[0];
    const { record } = parseRecord(body, reference);
    assert.deepEqual([record.settled, record.closing, record.failure], [[], null, null]);
    assert.deepEqual(first.settled, []);
    assert.deepEqual(run([comment(body)], null), {
      instructions: [],
      reports: unset,
      settled: [],
    });
    const closing = run([comment(body)], 'D1');
    assert.deepEqual(
      closing.instructions.map((entry) => entry.state ?? entry.action),
      ['comment-update', 'D1', 'comment-update'],
    );
    assert.deepEqual(closing.settled, [20]);
  }
});

test('the comment keeps the language it was created in, and Forgejo links use its routes', () => {
  const repository = { provider: 'forgejo', host: 'git.example', slug: 'acme/widgets' };
  const german = settled(facts({ language: 'de', repository }));
  assert.match(statusOf(german), /### Planstatus/);
  assert.ok(
    statusOf(german).includes(`https://git.example/acme/widgets/src/branch/plan/x/${PLAN}`),
  );
  assert.ok(statusOf(german).includes('https://git.example/acme/widgets/pulls/9'));
  assert.deepEqual(log(projectIssueState({ ...german, language: 'en' })), []);
});

test('a comment that would exceed the size bound writes nothing and is reported', () => {
  const plans = Array.from({ length: 400 }, (_, index) => ({
    ...inPull(),
    path: `docs/plan/${'x'.repeat(100)}-${index}.md`,
  }));
  const projection = projectIssueState(facts({ plans }));
  assert.deepEqual(log(projection), []);
  assert.equal(projection.reports.at(-1).code, 'comment-too-large');
  // The withheld close settles nothing beyond what the record already holds.
  const record = serializeRecord({ ...emptyRecord(REFERENCE), settled: [7] });
  const closable = projectIssueState(
    facts({
      plans: [...plans, delivered()],
      merges: [MERGE],
      openLinks: [],
      comments: [comment(`${STATUS_MARKER_LINE}\n${record}`)],
    }),
  );
  assert.equal(closable.reports.at(-1).code, 'comment-too-large');
  assert.deepEqual([closable.closing.close, closable.closing.settled], [null, [7]]);
});

// ---------------------------------------------------------------------------------------------
// Edge cases of ownership, records and hostile data

// Invariant: label names are equal without letter case on every side, so a user's `Approved`,
// `PLANNED` or `In-Progress` is never added again, never claimed and therefore never removed.
test('a pre-existing label in another letter case is neither added, claimed nor removed', () => {
  const theirs = ['PLANNED', 'Approved', 'In-Progress'];
  const base = facts({
    issue: { closed: false, labels: ['bug', ...theirs] },
    plans: [inPull({ approval: { state: 'approved', source: 'x' } })],
    event: { started: { plan: PLAN } },
  });
  assert.deepEqual(log(projectIssueState(base)), ['issue-comment']);
  const own = settled(base);
  assert.deepEqual(recordOf(own).owned, {});
  for (const changes of [
    { plans: [inPull({ approval: { state: 'stale', source: 'x' } })] },
    { plans: [inPull({ carriers: [] })], openLinks: [], event: null },
    { plans: [delivered()], merges: [MERGE], openLinks: [], event: null },
  ]) {
    const writes = log(projectIssueState({ ...own, ...changes }));
    assert.ok(!writes.some((entry) => entry.startsWith('issue-label-remove')), writes.join());
  }
});

// Invariant: ownership follows the label whatever case the forge reports for it, and a role renamed
// in letter case alone moves nothing.
test('an owned label is removed by the spelling the forge reports, and a case-only rename is quiet', () => {
  const published = settled(facts());
  assert.deepEqual(recordOf(published).owned, { planned: 'planned' });
  const respelled = { ...published, issue: { closed: false, labels: ['bug', 'Planned'] } };
  assert.deepEqual(log(projectIssueState(respelled)), []);
  const discarded = projectIssueState({
    ...respelled,
    plans: [inPull({ carriers: [] })],
    openLinks: [],
  });
  assert.deepEqual(
    issueWrites(discarded)
      .filter((write) => write.operation === 'issue-label-remove')
      .map((write) => write.input.payload.label),
    ['Planned'],
  );
  const recased = projectIssueState({ ...published, roles: { ...ROLES, planned: 'PLANNED' } });
  assert.deepEqual(log(recased), []);
});

// Invariant: a record is trusted only as a whole and only from its last line. Any structural
// deviation, a repeated plan, an oversized name or a wrong type, gives the sync no ownership, so
// nothing it would remove is removed.
test('a duplicated, oversized or mistyped record never grants ownership', () => {
  const entry = {
    path: PLAN,
    base: 'develop',
    shown: { path: PLAN, pullRequest: null, branch: null },
    state: 'open',
    approval: null,
    planPullRequest: 9,
    delivery: null,
    started: false,
    branch: null,
  };
  const valid = { ...emptyRecord(REFERENCE), owned: { planned: 'planned' }, plans: [entry] };
  const withPlans = (plans) => ({ ...valid, plans });
  const variants = {
    'a plan listed twice': withPlans([entry, entry]),
    'a name beyond the bound': { ...valid, owned: { planned: 'x'.repeat(256) } },
    'an unknown language': { ...valid, language: 'fr' },
    'a role that is not mirrored': { ...valid, owned: { planned: 'planned', needsPlanning: 'x' } },
    'a text where a number belongs': withPlans([{ ...entry, planPullRequest: '9' }]),
    'a plan without its target branch': withPlans([{ ...entry, base: null }]),
    'a blocked approval': withPlans([{ ...entry, approval: 'blocked' }]),
    'a failure of the wrong shape': { ...valid, failure: { operation: 'x' } },
    'a settled merge that is no number': { ...valid, settled: ['20'] },
    'a note with an unknown reason': { ...valid, note: { pullRequest: 20, reason: 'other' } },
    'a pending role without a claim': { ...valid, pending: ['approved'] },
    'an announced close that is no number': { ...valid, closing: '20' },
  };
  for (const [name, record] of Object.entries(variants)) {
    assert.equal(parseRecord(serializeRecord(record), REFERENCE).state, 'invalid', name);
  }
  assert.equal(parseRecord(serializeRecord(valid), REFERENCE).state, 'valid');
  // Two record lines: the last one decides, in both orders.
  const good = serializeRecord(valid);
  const broken = serializeRecord(valid).replace('}', '');
  assert.equal(parseRecord(`${good}\n${broken}`, REFERENCE).state, 'invalid');
  assert.equal(parseRecord(`${broken}\n${good}`, REFERENCE).state, 'valid');
  assert.equal(parseRecord(`${good}\r\n${good}\r\n`, REFERENCE).state, 'valid');
  // An external reference never accepts the record of a forge issue, nor the other way round.
  assert.equal(parseRecord(good, { externalIssue: 'ABC-1' }).state, 'invalid');

  const discarded = (record) =>
    log(
      projectIssueState(
        facts({
          issue: { closed: false, labels: ['bug', 'planned'] },
          plans: [inPull({ carriers: [] })],
          openLinks: [],
          comments: [comment(`${STATUS_MARKER_LINE}\n${serializeRecord(record)}`)],
        }),
      ),
    );
  // The control: the same discard removes the label once the record is trusted.
  assert.ok(discarded(valid).includes('issue-label-remove planned'));
  for (const [name, record] of Object.entries(variants)) {
    assert.ok(!discarded(record).some((write) => write.startsWith('issue-label-remove')), name);
  }
});

// Invariant: only the runner's own login counts, in any letter case, and a deleted account is a
// foreign author. A foreign comment that repeats a closing reason does not stand in for it.
test('a deleted author is foreign, the login compares without case, a foreign reason does not count', () => {
  const ghost = {
    id: 7,
    body: `${STATUS_MARKER_LINE}\n${serializeRecord(emptyRecord(REFERENCE))}`,
  };
  const projection = projectIssueState(facts({ comments: [{ ...ghost, author: null }] }));
  assert.deepEqual(projection.reports, [{ code: 'foreign-status-comment', id: 7, author: null }]);
  assert.deepEqual(log(projection), ['label-create planned', 'issue-label-add planned']);

  const own = settled(facts());
  const upper = own.comments.map((entry) => ({ ...entry, author: { login: 'RUNNER' } }));
  assert.deepEqual(log(projectIssueState({ ...own, comments: upper })), []);

  const input = merged();
  const reason = issueWrites(projectIssueState(input))[0].input.payload.body;
  const foreign = comment(reason, 'mallory', 500);
  assert.equal(
    log(projectIssueState({ ...input, comments: [...input.comments, foreign] }))[0],
    'issue-comment',
  );
  const mine = comment(reason, 'Runner', 501);
  assert.ok(
    !log(projectIssueState({ ...input, comments: [...input.comments, mine] })).includes(
      'issue-comment',
    ),
  );
});

// Invariant: the closing reason is built from the same untrusted plan path as the status comment and
// is as inert: one line of prose, the path in a code span, no mention, markup or approval syntax.
test('the closing reason keeps a hostile plan path inert in both languages', () => {
  const hostile = 'docs/plan/x`](https://evil.example) @admin #1 -->\n<b>approve-intent z</b>.md';
  const plan = delivered({
    path: hostile,
    target: { path: archived(hostile), status: 'implemented', linked: true },
  });
  for (const language of ['en', 'de']) {
    const projection = projectIssueState(
      facts({
        language,
        plans: [plan],
        merges: [{ ...MERGE, carried: [hostile] }],
        openLinks: [],
      }),
    );
    const { reasonBody } = projection;
    assert.equal(reasonBody.split('\n').length, 1, language);
    const prose = reasonBody.replace(/`[^`]*`/g, '').replace(/\]\([^)]*\)/g, ']');
    assert.doesNotMatch(prose, /@|<|-->|#1\b|evil|admin/, language);
    assert.equal(carriesApprovalSyntax(reasonBody), false, language);
    assert.ok(reasonBody.includes('[#20](https://github.com/acme/widgets/pull/20)'), language);
  }
});

// Invariant: Forgejo links use Forgejo's routes for every kind of link, including the branch of a
// running implementation and a delivery, never GitHub's `tree`, `blob` or `pull`.
test('every Forgejo link uses a Forgejo route', () => {
  const repository = { provider: 'forgejo', host: 'git.example', slug: 'acme/widgets' };
  const plan = inPull({ delivery: 20, approval: { state: 'approved', source: 'x' } });
  const body = renderStatusComment(
    projectIssueState(
      facts({ repository, plans: [plan], event: { started: { plan: PLAN, branch: 'fix/sort' } } }),
    ),
  );
  const urls = [...body.matchAll(/\]\((https:[^)]+)\)/g)].map((match) => match[1]);
  assert.ok(urls.length >= 3, body);
  assert.ok(urls.includes('https://git.example/acme/widgets/src/branch/fix/sort'), urls.join());
  assert.ok(urls.includes('https://git.example/acme/widgets/pulls/20'), urls.join());
  assert.ok(
    urls.every((url) => !/\/(?:blob|tree|pull)\//.test(url)),
    urls.join(),
  );
});

// Invariant: an external issue is never written through a comment the connection cannot update by
// ID, a foreign comment is not updated, and an unset native state is reported instead of guessed.
test('external instructions need both comment capabilities and skip a foreign comment', () => {
  const states = { started: 'S1', done: 'D1' };
  const external = facts({
    reference: { externalIssue: 'ABC-7' },
    issue: { closed: false, labels: [] },
    event: { started: { plan: PLAN } },
  });
  const run = (input, capabilities, options = {}) =>
    externalInstructions(projectIssueState(input), {
      phase: 'unstarted',
      states,
      capabilities,
      ...options,
    });
  for (const capabilities of [{}, { commentCreate: true }, { commentUpdateById: true }]) {
    const result = run(external, capabilities);
    assert.deepEqual(
      result.instructions.map((entry) => entry.action),
      ['set-state'],
      JSON.stringify(capabilities),
    );
    assert.deepEqual(result.reports, [{ code: 'external-comment-unavailable' }]);
  }
  const forged = comment(
    `${STATUS_MARKER_LINE}\n${serializeRecord(emptyRecord({ externalIssue: 'ABC-7' }))}`,
    'mallory',
    'c9',
  );
  const both = { commentCreate: true, commentUpdateById: true };
  const beside = projectIssueState({ ...external, comments: [forged] });
  assert.deepEqual(
    externalInstructions(beside, { phase: 'unstarted', states, capabilities: both }).instructions,
    [{ action: 'set-state', role: 'started', state: 'S1' }],
  );
  assert.equal(beside.reports[0].code, 'foreign-status-comment');
  const done = run(
    { ...external, event: null, plans: [delivered()], merges: [MERGE], openLinks: [] },
    both,
    { phase: 'started', states: { started: 'S1', done: null } },
  );
  assert.deepEqual(done.reports, [{ code: 'external-state-unset', role: 'done' }]);
  assert.ok(done.instructions.every((entry) => entry.action !== 'set-state'));
});
