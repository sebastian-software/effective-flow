// Whole concept runs with several package threads open at once: missed overlaps, with every write
// on the way repeated.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { OUTDATED_REQUIREMENT_CODES } from '../src/scripts/concept-run-core.mjs';
import {
  harness,
  drive,
  byOrder,
  states,
  at,
  section,
  dispatches,
} from './support/concept-run-parallel-harness.mjs';

// ---- missed overlaps --------------------------------------------------------------------------

// Invariant: two packages marked alone and a lower planned one they affect never stall the run, and
// every write on the way can be repeated after a crash.
test('a conflict and a red validation return two packages, which run alone before a lower one', async (t) => {
  const world = await harness(t, {
    packages: { 1: [4], 2: [], 3: [], 4: [] },
    writes: { 2: 'two\n', 4: 'four\n' },
  });
  world.twice = true;
  let red = true;
  await drive(world, {
    order: byOrder(
      'plan 4',
      'plan 3',
      'plan 2',
      'implement 4',
      'plan 1',
      'implement 2',
      'implement 3',
    ),
    judge: (next) =>
      next.package === 1 || next.pairs.some((pair) => pair.package === 1)
        ? 'affected'
        : 'independent',
    red: (number) => {
      if (number !== 3 || !red) return false;
      red = false;
      return true;
    },
  });

  assert.deepEqual(states(world), ['done', 'done', 'done', 'done']);
  const overlap = at(world, 'conflict 2 missed 4');
  const second = at(world, 'red validation 3 missed 4');
  assert.ok(overlap < second);
  const again = world.log.lastIndexOf('start implement 2');
  assert.ok(second < again, 'nothing starts beside the running one before both are back');
  // Each of the three is then implemented with no other thread open, the marked ones first.
  const rest = world.log.slice(again).filter((line) => /^(start|end) /.test(line));
  assert.deepEqual(rest, [
    ...['start implement 2', 'end implement 2'],
    ...['start implement 3', 'end implement 3'],
    ...['start implement 1', 'end implement 1'],
  ]);
  for (const number of [2, 3]) {
    assert.equal(dispatches(world, number, 'implement').length, 2);
    assert.match(section(world, number), /delivered work of Work package 4 \(missed overlap\)/);
  }
  assert.doesNotMatch(section(world, 1), /missed overlap/);
});

// Invariant: each of the four requirement codes is a missed overlap after a delivery, returns the
// package once and blocks it at the second failure.
for (const code of OUTDATED_REQUIREMENT_CODES) {
  test(`a missed overlap by ${code} runs the package once more, alone, then blocks it`, async (t) => {
    const world = await harness(t, { packages: { 1: [], 2: [] } });
    const toIntegrate = (next) => next.action === 'integrate' && next.package === 2;
    const fail = async () => {
      const before = world.remoteHead();
      await world.done('integrate', { package: 2 });
      await world.done('rollback');
      const input = { package: 2, kind: code, reason: 'The publication check refused it.' };
      const data = await world.ok(world.observe('package-reject', input));
      const record = world.record();
      await world.ok(world.observe('package-reject', input));
      assert.deepEqual(world.record(), record, 'returned once');
      assert.equal(world.remoteHead(), before);
      return data;
    };
    await drive(world, { until: toIntegrate, order: byOrder('implement 1') });
    const first = await fail();
    assert.deepEqual([first.result, first.state, first.missedOverlap], ['rework', 'planned', [1]]);
    assert.equal(world.package(2).alone, true);
    await drive(world, { until: toIntegrate });
    assert.equal(world.log.filter((line) => line === 'start implement 2').length, 2);
    const last = await fail();
    assert.equal(last.state, 'blocked');
    await drive(world);
    assert.deepEqual(states(world), ['done', 'blocked']);
  });
}
