// The integration branch while several packages of a concept run are under way: the start branch of a
// planning thread, joining parallel work, a missed overlap, private findings nobody collected yet, freed
// test capacity and what the report says about it. Real repositories with a bare remote; what one package
// needs alone is in `concept-integration-core.test.mjs`.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { NAME, DELIVERY_BASE, integrationWorld } from './support/concept-integration-fixtures.mjs';
import {
  CONCEPT_FILE,
  OBSERVER,
  affectedFiles,
  conceptText,
  git,
  planText,
} from './support/concept-run-fixtures.mjs';

const PROVIDERS = ['github', 'forgejo'];
const REASON = 'They share no interface.';

// A published run whose packages do not depend on each other.
async function parallelWorld(t, { packages = { 1: [], 2: [], 3: [] }, provider = 'github' } = {}) {
  const world = await integrationWorld(t, { concept: conceptText({ packages }), start: false });
  await world.startRun({ provider });
  await world.publish();
  world.plan = (number, ...files) =>
    world.plannedPackage(number, {
      text: planText({
        number,
        extra: affectedFiles(...(files.length > 0 ? files : [`package-${number}.txt`])),
      }),
    });
  // The implementation thread of a planned package, from its plan commit.
  world.begin = async (number) => {
    const { commit } = await world.done('commit-plan', { package: number });
    return world.startImplementation(number, { baseCommit: commit });
  };
  world.finish = async (started, content) => {
    const edit = (checkout) => writeFileSync(join(checkout, 'shared.txt'), content);
    const thread = await world.deliverImplementation(started, content && edit);
    await world.ok(world.recordResult(thread));
    await world.ok(world.close(thread.runId, 'package-implemented'));
    await world.ok(world.collect(thread));
    return thread;
  };
  // Integrates, validates and pushes a finished package and records the pull request.
  world.land = async (number) => {
    const integrated = await world.done('integrate', { package: number });
    const { headOid, validationRequired } = integrated;
    if (validationRequired) await world.done('validation-record', { headOid });
    await world.done('push', { evidence: await world.evidence() });
    await world.done('mark-done', { package: number });
    await world.report();
    return integrated;
  };
  world.report = () =>
    world.ok(
      world.observe('pull-request-record', {
        pullRequest: 7,
        packages: world
          .record()
          .packages.filter(({ state }) => state === 'done')
          .map(({ number }) => number),
        reportSha256: '0'.repeat(64),
      }),
    );
  // Packages 1 and 2, compared and both being implemented.
  world.beginBoth = async () => {
    await world.plan(1);
    await world.plan(2);
    await world.judge(1);
    return [await world.begin(1), await world.begin(2)];
  };
  world.render = async (input = {}) =>
    (await world.done('report-render', { provider, ...input })).report;
  world.startBranch = (number, baseCommit, deps) =>
    world.integrate('plan-start-branch', { package: number, baseCommit }, deps);
  world.branches = () =>
    world
      .git('for-each-ref', '--format=%(refname:short)', `refs/heads/${NAME}-plan-*`)
      .split('\n')
      .filter(Boolean);
  return world;
}

const refusal = async (promise) => {
  const envelope = await promise;
  assert.equal(envelope.ok, false, JSON.stringify(envelope.data));
  return envelope.error;
};
const section = (report, number, language = 'en') =>
  report
    .split(/^### /m)
    .find((part) =>
      part.startsWith(`${language === 'de' ? 'Arbeitspaket' : 'Work package'} ${number}`),
    );

// ---------------------------------------------------------------------------------------------
// Joining parallel work

// Invariant: the second of two parallel packages lands by a merge that is pushed only after its own
// validation, on both forges alike, and the report names both sides.
for (const provider of PROVIDERS) {
  test(`two packages implemented at the same time land in one branch (${provider})`, async (t) => {
    const world = await parallelWorld(t, { provider });
    const [one, two] = await world.beginBoth();
    const first = await world.finish(one);
    assert.equal((await world.done('integrate', { package: 1 })).result, 'fast-forward');
    assert.deepEqual(world.record().integrating, { package: 1, dispatches: [two.dispatchId] });
    await world.land(1);
    assert.equal(world.record().integrating, undefined);

    const before = world.remoteHead();
    const second = await world.finish(two);
    await world.done('sync');
    const merged = await world.done('integrate', { package: 2 });
    assert.deepEqual([merged.result, merged.validationRequired], ['merged', true]);
    assert.equal(
      world.git('rev-list', '--parents', '-n', '1', merged.headOid),
      [merged.headOid, before, second.headOid].join(' '),
    );
    const evidence = await world.evidence();
    assert.equal((await world.refused('push', { evidence })).code, 'UNVALIDATED_MERGE');
    assert.equal(world.remoteHead(), before);
    await world.land(2);
    for (const { headOid } of [first, second]) {
      world.git('merge-base', '--is-ancestor', headOid, world.remoteHead());
    }

    const report = await world.render();
    assert.ok(
      section(report, 1).includes(
        `- **Implemented at the same time as:** Work package 2 (independent: ${REASON})\n`,
      ),
      report,
    );
    assert.ok(section(report, 2).includes(`Work package 1 (independent: ${REASON})\n`), report);
    assert.doesNotMatch(report, /missed overlap/);
    const german = await world.render({ language: 'de' });
    assert.ok(
      section(german, 1, 'de').includes(
        `- **Gleichzeitig umgesetzt mit:** Arbeitspaket 2 (unabhängig: ${REASON})\n`,
      ),
      german,
    );
  });
}

// Invariant: whether a missed overlap shows as a conflict or as a red validation, the remote branch stays
// as it was, and the package is implemented once more, alone, on the new state.
for (const kind of ['conflict', 'red validation']) {
  test(`a missed overlap by a ${kind} leaves the remote alone and leads to one more try`, async (t) => {
    const world = await parallelWorld(t);
    const [one, two] = await world.beginBoth();
    await world.finish(one, 'one\n');
    await world.land(1);
    await world.finish(two, kind === 'conflict' ? 'two\n' : undefined);
    const before = world.remoteHead();
    const joined = await world.done('integrate', { package: 2 });
    assert.equal(joined.result, kind === 'conflict' ? 'conflict' : 'merged');
    if (kind === 'conflict') assert.deepEqual(joined.paths, ['shared.txt']);
    await world.done('rollback');
    const returned = await world.ok(
      world.observe('package-rework', { package: 2, reason: `Failed by a ${kind}.` }),
    );
    assert.deepEqual([returned.state, returned.missedOverlap], ['planned', [1]]);
    assert.deepEqual([world.remoteHead(), world.local()], [before, before]);
    assert.equal(git(world.checkout(), 'status', '--porcelain'), '');

    await world.judge(2);
    assert.equal((await world.next()).action, 'recheck-plan');
    await world.ok(
      world.observe('recheck-record', {
        ...{ package: 2, headOid: before, result: 'valid', reason: 'It still fits.' },
        ...{ existingWeakness: 'none', finding: null },
      }),
    );
    const next = await world.next();
    assert.deepEqual([next.action, next.package], ['implement', 2]);
    await world.finish(await world.begin(2));
    assert.equal((await world.land(2)).result, 'fast-forward');
    const report = await world.render();
    assert.match(
      section(report, 2),
      /- One implementation did not pass together with the delivered work of Work package 1 \(missed/,
    );
    assert.match(section(report, 2), /\*\*Implemented at the same time as:\*\* Work package 1/);
    assert.doesNotMatch(section(report, 1), /missed overlap/);
    const german = section(await world.render({ language: 'de' }), 2, 'de');
    assert.match(
      german,
      /- Eine Umsetzung bestand nicht zusammen mit der gelieferten Arbeit von Arbeitspaket 1 /,
    );
  });
}

// ---------------------------------------------------------------------------------------------
// Outdated requirement changes

const DELTA = [
  '## Requirement deltas',
  '',
  '### remove EXP-001',
  '',
  `Base: ${'a'.repeat(64)}`,
  '',
];
const precheck = (code) => ({
  precheckDeltas: async () => ({
    passed: code === null,
    ...{ oid: 'f'.repeat(40), code, repair: null, inherited: [] },
    failures: code === null ? [] : [{ code, id: 'EXP-001', repair: 'refresh Base' }],
  }),
});

// Invariant: a requirement change that a package delivered meanwhile outdated is planned again without
// using up the one repetition, before the approval, at the plan commit and before the push alike.
test('an outdated requirement change never blocks a package, wherever it shows', async (t) => {
  const world = await parallelWorld(t);
  await world.plan(1);
  const text = planText({ number: 2, extra: [...DELTA, ...affectedFiles('package-2.txt')] });
  await world.ok(world.collect(await world.planThread(2, { text })));
  const unapproved = readFileSync(world.recordPath(), 'utf8');
  await world.judge(1);
  await world.finish(await world.begin(1));
  await world.land(1);
  const delivered = readFileSync(world.recordPath(), 'utf8');

  const refused = await refusal(world.approvePlan(2, undefined, {}, precheck('delta-base-stale')));
  assert.equal(refused.details.blocker, 'delta-base-stale');
  const rejected = await world.ok(
    world.observe('package-reject', { package: 2, kind: refused.details.blocker, reason: 'x' }),
  );
  assert.deepEqual([rejected.result, rejected.state], ['revise', 'open']);

  // Approved in time, outdated only when its plan is to be committed.
  writeFileSync(world.recordPath(), delivered);
  await world.ok(world.approvePlan(2, undefined, {}, precheck(null)));
  const answer = await world.done('commit-plan', { package: 2 }, precheck('delta-id-used'));
  assert.deepEqual([answer.result, answer.refusal], ['rework', 'delta-id-used']);
  const { state, rework, reworks } = world.package(2);
  assert.deepEqual([state, reworks], ['open', undefined]);
  assert.match(rework.reason, /delta-id-used.*package 1/);
  assert.equal(world.git('for-each-ref', `refs/heads/${NAME}-package-2-*`), '');

  // Without a delivered package the same refusal is the one ordinary repetition.
  writeFileSync(world.recordPath(), unapproved);
  await world.done('commit-plan', { package: 2 }, precheck('delta-id-used'));
  assert.deepEqual(world.package(2).reworks, { plan: 1, implement: 0 });
});

test('an outdated requirement change before the push is a missed overlap', async (t) => {
  const world = await parallelWorld(t);
  const [one, two] = await world.beginBoth();
  await world.finish(one);
  await world.land(1);
  await world.finish(two);
  const before = world.remoteHead();
  await world.done('integrate', { package: 2 });
  // What the publication check answers is not a passed evidence, so nothing is pushed.
  const evidence = { ...(await world.evidence()), passed: false };
  assert.equal((await world.refused('push', { evidence })).details.reason, 'not-passed');
  await world.done('rollback');
  const data = await world.ok(
    world.observe('package-reject', { package: 2, kind: 'delta-base-stale', reason: 'x' }),
  );
  assert.deepEqual([data.result, data.state, data.missedOverlap], ['rework', 'planned', [1]]);
  assert.equal(world.remoteHead(), before);
});

// ---------------------------------------------------------------------------------------------
// Findings nobody collected yet

test('nothing is pushed while a thread holds a finding or cannot be read', async (t) => {
  const world = await parallelWorld(t);
  const [one] = await world.beginBoth();
  const planning = await world.startThread(3);
  await world.finish(one);
  await world.done('integrate', { package: 1 });
  const evidence = await world.evidence();
  const before = world.remoteHead();

  const ledger = join(world.ledgerDir, planning.runId, 'run.json');
  const good = readFileSync(ledger, 'utf8');
  writeFileSync(ledger, '{');
  const unreadable = await world.refused('push', { evidence });
  assert.deepEqual([unreadable.code, unreadable.details.package], ['THREAD_STATE_UNREADABLE', 3]);
  writeFileSync(ledger, good);

  const localOnly = { reportPath: '.effective-flow/MARKER.md', findingId: 'S1' };
  await world.ok(
    world.autopilot('blocker-record', {
      ...{ cwd: world.repo, runId: planning.runId, kind: 'security', localOnly },
    }),
  );
  const refused = await world.refused('push', { evidence });
  assert.deepEqual([refused.code, refused.details.package], ['FINDING_UNCOLLECTED', 3]);
  assert.doesNotMatch(JSON.stringify(refused), /MARKER|security/i);
  assert.equal(world.record().pushing, undefined);
  assert.equal(world.remoteHead(), before);
  assert.equal((await world.ok(world.collect(planning))).result, 'security');
  assert.equal((await world.refused('push', { evidence })).code, 'SECURITY_STOP');
});

test('a push that already landed is recorded beside a finding nobody collected', async (t) => {
  const world = await parallelWorld(t);
  const thread = await world.startThread(1);
  await world.ok(
    world.autopilot('blocker-record', {
      ...{ cwd: world.repo, runId: thread.runId, kind: 'security' },
      localOnly: { reportPath: '.effective-flow/x.md', findingId: 'S1' },
    }),
  );
  world.editRecord((record) => {
    record.pushing = record.pushedHead;
  });
  assert.equal((await world.done('push')).result, 'current');
  assert.equal(world.record().pushing, undefined);
});

// ---------------------------------------------------------------------------------------------
// Test capacity

test('an integration without capacity is offered again after another thread ended', async (t) => {
  const world = await parallelWorld(t, { packages: { 1: [], 2: [] } });
  const [one, two] = await world.beginBoth();
  await world.finish(one);
  await world.done('integrate', { package: 1 });
  await world.done('rollback');
  const early = readFileSync(world.recordPath(), 'utf8');
  await world.ok(world.observe('package-wait', { package: 1 }));
  assert.deepEqual(world.package(1).waitingOn, [two.dispatchId]);
  assert.equal((await world.next()).action, 'wait');
  await world.finish(two);
  const next = await world.next();
  assert.deepEqual([next.action, next.package], ['integrate', 1]);

  // It ended while the validation ran, so the mark leads to a new try at once.
  const { packages } = world.record();
  world.editRecord((record) => {
    const waited = JSON.parse(early);
    record.integrating = waited.integrating;
    record.packages = [waited.packages[0], packages[1]];
  });
  await world.ok(world.observe('package-wait', { package: 1 }));
  assert.equal((await world.next()).action, 'integrate');
  // Without a further thread the next refusal waits for the user.
  for (const number of [1, 2]) {
    await world.done('integrate', { package: number });
    await world.done('rollback');
    await world.ok(world.observe('package-wait', { package: number }));
  }
  const paused = await world.next();
  assert.deepEqual([paused.action, paused.reason], ['paused', 'capacity']);
});

// ---------------------------------------------------------------------------------------------
// Start branch of a planning thread

test('a planning thread starts at its recorded commit although the branch was pushed since', async (t) => {
  const world = await parallelWorld(t);
  await world.plan(1);
  await world.finish(await world.begin(1));
  const { remoteOid } = await world.done('sync');
  const made = await world.ok(world.startBranch(2, remoteOid));
  assert.deepEqual(made, {
    ...{ conceptRunId: world.conceptRunId, package: 2, baseCommit: remoteOid, created: true },
    branch: `${NAME}-plan-2-${remoteOid.slice(0, 12)}`,
  });
  const dispatch = await world.ok(world.dispatch(2, 'plan', { baseCommit: remoteOid }));
  await world.land(1);
  assert.notEqual(world.remoteHead(), remoteOid);

  // The launch answer was lost: the same call finds the same branch.
  const again = await world.ok(world.startBranch(2, dispatch.baseCommit));
  assert.deepEqual(again, { ...made, created: false });
  assert.equal(world.git('rev-parse', again.branch), remoteOid);
  // Also when the branch itself is gone.
  world.git('branch', '-q', '-D', again.branch);
  assert.equal((await world.ok(world.startBranch(2, dispatch.baseCommit))).created, true);

  // T3 Code makes a branch of its own from it.
  const checkout = join(world.container, 'thread');
  world.git('worktree', 'add', '-q', '-b', 't3/thread', checkout, again.branch);
  const check = (directory) =>
    world.run('dispatch-check', {
      ...{ package: 2, dispatchId: dispatch.dispatchId, cwd: directory },
    });
  const checked = await world.ok(check(checkout));
  assert.equal(checked.baseCommit, remoteOid);
  const moved = world.worktree(world.remoteHead());
  assert.equal((await refusal(check(moved))).details?.reason, 'other-commit');
});

test('a start branch goes with the result of its dispatch and never takes work with it', async (t) => {
  const world = await parallelWorld(t);
  const base = world.remoteHead();
  const start = (number, commit = base) => world.ok(world.startBranch(number, commit));
  const one = await start(1);
  const thread = await world.startThread(1);
  const two = await start(2);
  assert.deepEqual(world.branches(), [one.branch, two.branch], 'an open dispatch keeps its branch');
  // Package 2 was never dispatched, so its branch is a leftover.
  const three = await start(3);
  assert.deepEqual(world.branches(), [one.branch, three.branch]);

  // `open` and `release` keep what an open dispatch needs, and no branch that is checked out or moved.
  const used = join(world.container, 'used');
  world.git('worktree', 'add', '-q', used, three.branch);
  const attached = await world.done('open');
  assert.deepEqual(attached.startBranches, { deleted: [], kept: [three.branch] });
  assert.equal(git(used, 'rev-parse', 'HEAD'), base);
  git(used, 'commit', '-q', '--allow-empty', '-m', 'work');
  world.git('worktree', 'remove', '--force', used);
  assert.deepEqual((await world.done('open')).startBranches.kept, [three.branch]);
  const conflict = await refusal(world.startBranch(3, base));
  assert.deepEqual(
    [conflict.code, conflict.details.branch],
    ['START_BRANCH_CONFLICT', three.branch],
  );
  world.git('branch', '-q', '-D', three.branch);

  const plan = world.writePlan(thread);
  await world.ok(world.autopilot('package-plan-record', world.recordInput(thread, plan)));
  await world.ok(world.close(thread.runId, 'package-planned'));
  await world.ok(world.collect(thread));
  await world.ok(world.approvePlan(1));
  assert.deepEqual(world.branches(), [one.branch]);
  const { branch } = await world.done('commit-plan', { package: 1 });
  assert.deepEqual(world.branches(), []);
  assert.equal(branch, `${NAME}-package-1-1`, 'no start branch counts as a package branch');

  const left = await start(2);
  assert.deepEqual((await world.done('release')).startBranches, {
    deleted: [left.branch],
    kept: [],
  });
  assert.deepEqual(world.branches(), []);
});

test('the next run removes the start branches of the last one', async (t) => {
  const world = await parallelWorld(t);
  const { branch } = await world.ok(world.startBranch(1, world.remoteHead()));
  await world.ok(world.observe('close'));
  const next = await world.ok(
    world.runRoots('continue', {
      ...world.startInput({ deliveryBase: DELIVERY_BASE }),
      previousRunId: world.conceptRunId,
    }),
  );
  world.conceptRunId = next.conceptRunId;
  assert.deepEqual((await world.done('open')).startBranches, { deleted: [branch], kept: [] });
});

test('a start branch is refused for another commit, another stage and after a stop', async (t) => {
  const world = await parallelWorld(t);
  const base = world.remoteHead();
  const code = async (...args) => (await refusal(world.startBranch(...args))).code;
  // The concept commit alone is on the branch, never the commit of the main checkout.
  assert.equal(await code(1, world.head), 'COMMIT_NOT_PUBLISHED');
  assert.equal(await code(1, 'b'.repeat(40)), 'COMMIT_NOT_PUBLISHED');
  assert.equal(await code(1, base.slice(0, 12)), 'INVALID_INPUT');
  assert.equal(await code(9, base), 'INVALID_INPUT');
  await world.plan(1);
  assert.equal(await code(1, base), 'PACKAGE_NOT_READY');
  await world.startThread(2);
  assert.equal(await code(2, world.git('rev-parse', `${base}^`)), 'DISPATCH_UNRESOLVED');
  const envelope = await world.integrate('plan-start-branch', {
    ...{ package: 3, baseCommit: base, threadId: `${OBSERVER}-other` },
  });
  assert.equal(envelope.error.code, 'NOT_OBSERVER');
  const { branch } = await world.ok(world.startBranch(3, base));
  await world.ok(world.observe('security-stop', { package: 2 }));
  assert.equal(await code(3, base), 'SECURITY_STOP');
  assert.deepEqual((await world.done('release')).startBranches.deleted, [branch]);
});

// ---------------------------------------------------------------------------------------------
// Report

const secret = `ghp_${'a'.repeat(36)}`;

test('a content finding in a reason costs only the reason, and a continued run keeps the line', async (t) => {
  const world = await parallelWorld(t);
  const [one, two] = await world.beginBoth();
  await world.finish(one);
  await world.land(1);
  world.editRecord(({ independence }) => {
    independence[0].reason = `They share ${secret}.`;
  });
  const rendered = await world.done('report-render', { provider: 'github' });
  assert.equal(rendered.report.includes(secret), false);
  assert.match(section(rendered.report, 1), /at the same time as:\*\* Work package 2\n/);
  assert.deepEqual(rendered.omitted, [
    { package: 1, text: 'Reason for the work beside package 2', classes: ['provider-token'] },
    { package: 2, text: 'Reason for the work beside package 1', classes: ['provider-token'] },
  ]);

  // A later comparison replaced the answer that the parallel work relied on.
  world.editRecord(({ independence }) => {
    Object.assign(independence[0], { result: 'affected', source: 'files', reason: 'Both: x.' });
    independence[0].parallelReason = REASON;
  });
  assert.ok(
    section(await world.render({ language: 'de' }), 1, 'de').includes(
      `(unabhängig: ${REASON}; nach einer späteren Prüfung nicht mehr unabhängig: beide Pakete ändern dieselben Dateien)`,
    ),
  );
  world.editRecord(({ independence }) => {
    Object.assign(independence[0], { result: 'independent', source: 'reviewer', reason: REASON });
    delete independence[0].parallelReason;
  });
  await world.finish(two);
  await world.ok(world.observe('close'));
  const next = await world.ok(
    world.runRoots('continue', {
      ...world.startInput({ deliveryBase: DELIVERY_BASE }),
      pullRequestState: 'open',
      previousRunId: world.conceptRunId,
    }),
  );
  world.conceptRunId = next.conceptRunId;
  await world.done('open');
  // Read from the run that finished package 1, not only from what the new run took over.
  world.editRecord((record) => {
    delete record.independence;
  });
  const report = await world.render();
  assert.ok(section(report, 1).includes(`Work package 2 (independent: ${REASON})`), report);
});

// Invariant: the report shows an unfinished plan as approved only when the gates accept that approval.
test('an approval from before a new plan with the same bytes is not shown', async (t) => {
  const world = await parallelWorld(t);
  const text = planText({ extra: affectedFiles('package-1.txt') });
  await world.plannedPackage(1, { text });
  const shown = async () => {
    const { report, plans } = await world.done('report-render', { provider: 'github' });
    return [/Observer approval/.test(section(report, 1)), plans];
  };
  assert.deepEqual(await shown(), [true, [1]]);
  const { sha256 } = world.package(1).plan;
  await world.ok(world.observe('package-rework', { package: 1, reason: 'Plan it again.' }));
  world.clock += 60_000;
  await world.ok(world.collect(await world.planThread(1, { text })));
  assert.equal(world.package(1).plan.sha256, sha256);
  assert.equal((await world.next()).action, 'approve');
  assert.deepEqual(await shown(), [false, []]);
  world.clock += 60_000;
  await world.ok(world.approvePlan(1));
  assert.deepEqual(await shown(), [true, [1]]);
});

// Invariant: every planned package a conflict of the delivery base leaves is named as not run.
test('a base conflict lists the packages that wait for another one', async (t) => {
  const world = await parallelWorld(t);
  await world.plan(1, 'shared.txt');
  await world.plan(2, 'shared.txt');
  await world.judge(1);
  const { queued } = await world.next();
  assert.deepEqual(queued, [{ package: 2, waitsFor: [1] }]);
  const expected = {
    en: ['### Packages that did not run', '- Work package 2: waits for package 1\n'],
    de: ['### Pakete, die nicht liefen', '- Arbeitspaket 2: wartet auf Paket 1\n'],
  };
  for (const [language, [title, line]] of Object.entries(expected)) {
    const free = await world.render({ language });
    assert.ok(!free.includes(title), 'without a conflict it still runs');
    world.editRecord((record) => {
      record.base = { conflict: 'open' };
    });
    const held = await world.render({ language });
    assert.equal(held.split(line).length, 2, held);
    assert.ok(held.indexOf(title) < held.indexOf(line));
    world.editRecord((record) => {
      delete record.base;
    });
  }
});

test('a record from before parallel work still integrates, pushes and reports', async (t) => {
  const world = await parallelWorld(t);
  await world.plan(1);
  await world.finish(await world.begin(1));
  const older = (record) => {
    delete record.independence;
    delete record.integrating;
    for (const entry of record.packages) delete entry.knownCommit;
  };
  world.editRecord(older);
  await world.land(1);
  world.editRecord(older);
  const report = await world.render();
  assert.match(section(report, 1), /finished/);
  assert.doesNotMatch(report, /at the same time/);
  assert.ok(world.git('ls-tree', '-r', '--name-only', world.remoteHead()).includes(CONCEPT_FILE));
});
