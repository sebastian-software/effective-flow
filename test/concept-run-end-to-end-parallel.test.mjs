// Whole concept runs with several package threads open at once: what lands, and in which order.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  executeOperation as deltas,
  precheckDeltas,
} from '../src/scripts/requirement-deltas-core.mjs';
import { GIT_ENV, PLAN_DIR } from './support/concept-run-fixtures.mjs';
import {
  harness,
  drive,
  byOrder,
  states,
  logged,
  at,
  remoteFiles,
  section,
  dispatches,
  merges,
} from './support/concept-run-parallel-harness.mjs';

// ---- independent packages ---------------------------------------------------------------------

// Invariant: threads that end in any order lead to the same delivered run on both forges.
for (const [provider, order] of [
  ['github', byOrder()],
  ['forgejo', byOrder('plan 2', 'plan 1', 'plan 3', 'implement 2', 'implement 1')],
]) {
  test(`${provider}: three independent packages plan and implement at once and all land`, async (t) => {
    const world = await harness(t, { provider });
    await drive(world, { order });

    assert.deepEqual(states(world), ['done', 'done', 'done']);
    for (const stage of ['plan', 'implement']) {
      const starts = [1, 2, 3].map((number) => at(world, `start ${stage} ${number}`));
      const firstEnd = world.log.findIndex((line) => line.startsWith(`end ${stage} `));
      assert.ok(Math.max(...starts) < firstEnd, `${stage}:\n${world.log.join('\n')}`);
      assert.ok(logged(world, new RegExp(`^next wait 1 open 3$`)).length > 0);
    }
    assert.equal(logged(world, /open [4-9]/).length, 0);
    // The first lands as it is; the other two by a merge that is validated before its push.
    const integrated = logged(world, /^integrate \d$/).map((line) => line.split(' ')[1]);
    assert.equal(integrated.length, 3);
    assert.deepEqual(logged(world, /^validation-record/), [
      `validation-record ${integrated[1]}`,
      `validation-record ${integrated[2]}`,
    ]);
    for (const number of integrated.slice(1)) {
      assert.ok(at(world, `validation-record ${number}`) < at(world, `push ${number}`));
    }
    assert.equal(merges(world), '2');
    for (const number of [1, 2, 3]) {
      assert.ok(remoteFiles(world).includes(`package-${number}.txt`));
      const beside = section(world, number)
        .split('\n')
        .find((line) => line.startsWith('- **Implemented at the same time as:**'));
      for (const other of [1, 2, 3].filter((item) => item !== number)) {
        assert.ok(beside.includes(`Work package ${other} (independent: They are independent.)`));
      }
    }
    assert.equal(world.forge.pulls.length, 1);
    assert.doesNotMatch(world.forge.pulls[0].body, /missed overlap/);
  });
}

// ---- affected packages ------------------------------------------------------------------------

for (const result of ['valid', 'revise']) {
  test(`two affecting packages run one after another, the recheck says ${result}`, async (t) => {
    const world = await harness(t, {
      packages: { 1: [], 2: [] },
      files: (number) => [`package-${number}.txt`, 'shared.txt'],
    });
    await drive(world, { order: byOrder('plan 1', 'plan 2'), recheck: () => result });

    assert.deepEqual(states(world), ['done', 'done']);
    assert.ok(at(world, 'mark-done 1') < at(world, `recheck 2 ${result}`));
    assert.ok(at(world, `recheck 2 ${result}`) < at(world, 'start implement 2'));
    assert.equal(logged(world, /^start implement 1$/).length, 1);
    assert.equal(logged(world, /^start plan 2$/).length, result === 'revise' ? 2 : 1);
    assert.equal(logged(world, /^next approve 2$/).length, result === 'revise' ? 2 : 1);
    assert.equal(dispatches(world, 2, 'implement').length, 1);
    assert.equal(world.package(2).reworks, undefined);
  });
}

// ---- requirement changes and chains -----------------------------------------------------------

const ADDED = [
  ...['## Requirement deltas', '', '### add EXP-001', '', 'Capability: export', '', '```markdown'],
  ...[
    '## EXP-001: Exports are UTF-8',
    '',
    'Exports are UTF-8.',
    '',
    '### Scenario: One export',
    '',
  ],
  ...['- WHEN an export is written', '- THEN it follows this rule', '```', ''],
];

test('a requirement change that lands beside a working thread does not block it', async (t) => {
  const world = await harness(t, {
    packages: { 1: [], 2: [] },
    extra: (number) => (number === 1 ? ADDED : []),
    precheck: precheckDeltas,
    prepare: (w) =>
      w.moveBase(
        'docs/system/index.md',
        '# Fixture\n\n## Glossary\n\n## Architecture\n\n## Decisions\n',
      ),
  });
  world.beforeArchive = {
    1: async ({ checkout, planPath }) => {
      const applied = await world.ok(
        deltas(
          'apply',
          {
            ...{ cwd: checkout, tool: 'build', artifactDir: PLAN_DIR, file: planPath },
            approvalDigest: world.approved[1],
          },
          { runner: world.deps().runner, env: GIT_ENV },
        ),
      );
      assert.equal(applied.status, 'applied');
    },
  };
  await drive(world, { order: byOrder('plan 1', 'plan 2', 'implement 1') });

  assert.ok(at(world, 'start implement 2') < at(world, 'push 1'));
  assert.ok(at(world, 'push 1') < at(world, 'end implement 2'));
  assert.deepEqual(states(world), ['done', 'done']);
  assert.equal(dispatches(world, 2, 'implement').length, 1);
  assert.equal(world.package(2).reworks, undefined);
  assert.ok(
    remoteFiles(world).some((file) => file.startsWith('docs/system/') && /export/.test(file)),
  );
});

test('a chain of dependent packages runs one package at a time, as before', async (t) => {
  const world = await harness(t, { packages: { 1: [], 2: [1], 3: [2] } });
  await drive(world);

  assert.deepEqual(states(world), ['done', 'done', 'done']);
  assert.deepEqual(
    logged(world, /^next (?!wait|collect)/).map((line) => line.replace(/ open \d+$/, '')),
    [
      ...[1, 2, 3].flatMap((number) => [
        `next plan ${number}`,
        `next approve ${number}`,
        `next implement ${number}`,
        `next integrate ${number}`,
        'next pull-request',
      ]),
      'next final-check',
      'next pull-request',
      'next end',
    ],
  );
  assert.equal(logged(world, /open [2-9]/).length, 0);
  assert.equal(logged(world, /^validation-record/).length, 0);
  assert.equal(logged(world, /^push /).length, 3);
  assert.equal(merges(world), '0');
  assert.equal(world.record().independence, undefined);
  assert.doesNotMatch(world.forge.pulls[0].body, /at the same time|missed overlap/);
});
