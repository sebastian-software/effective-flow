// The observer of a concept run with several open package threads, over real repositories with a bare
// remote, stub threads and a simulated forge. It takes every step from `run-next`.

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { OBSERVER, affectedFiles, conceptText, git, planText } from './concept-run-fixtures.mjs';
import {
  finalCheck,
  integratePass,
  pullRequestPass,
  simulatedForge,
} from './concept-run-forge.mjs';
import { integrationWorld } from './concept-integration-fixtures.mjs';

const THREE = { 1: [], 2: [], 3: [] };

// ---- the harness ------------------------------------------------------------------------------

// `files(number)` are the affected files of a plan, `writes` what an implementation writes beside its
// own file, `extra(number)` further lines of a plan.
export async function harness(
  t,
  {
    packages = THREE,
    provider = 'github',
    files = (number) => [`package-${number}.txt`],
    extra = () => [],
    writes = {},
    prepare,
    precheck,
    host,
  } = {},
) {
  const concept = conceptText({ packages });
  const world = await integrationWorld(t, { concept, start: false, ...(host && { host }) });
  Object.assign(world, { files, extra, writes, precheck });
  // The observer of a local run is always `world.session`.
  if (!world.localRun) world.observerId = OBSERVER;
  world.forge = simulatedForge(provider);
  world.provider = provider;
  world.threads = new Map();
  world.log = [];
  const { integrate, observe } = world;
  world.integrate = (operation, input = {}, deps = {}) =>
    integrate(
      operation,
      { threadId: world.observerId, ...input },
      { ...(precheck && { precheckDeltas: precheck }), ...deps },
    );
  world.observe = (operation, input = {}, deps) =>
    observe(operation, { threadId: world.observerId, ...input }, deps);
  world.moveBase = (file, content) => {
    const directory = world.worktree('origin/main');
    const target = join(directory, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
    git(directory, 'add', '.');
    git(directory, 'commit', '-q', '-m', 'work of a person');
    git(directory, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
  };
  prepare?.(world);
  await world.startRun({ provider });
  await world.publish();
  return world;
}

async function startPlanThread(world, number) {
  const { remoteOid } = await world.done('sync');
  // A local run has the checkout of its stage instead of a thread that starts from a branch.
  if (world.localRun) return { ...(await world.startThread(number)), stage: 'plan' };
  const branch = { package: number, baseCommit: remoteOid };
  await world.done('plan-start-branch', branch);
  if (world.twice) {
    assert.equal((await world.done('plan-start-branch', branch)).created, false);
  }
  const thread = await world.startThread(number);
  return { ...thread, stage: 'plan' };
}

async function startImplementationThread(world, number) {
  const { commit } = await world.done('commit-plan', { package: number });
  const started = await world.startImplementation(number, { baseCommit: commit });
  return { ...started, stage: 'implement' };
}

async function start(world, next) {
  const number = next.package;
  const thread = await (next.action === 'plan' ? startPlanThread : startImplementationThread)(
    world,
    number,
  );
  await world.launched(thread, `thread-${thread.stage}-${number}`);
  world.threads.set(thread.dispatchId, thread);
  world.log.push(`start ${thread.stage} ${number}`);
}

// The stub thread does its work and closes its ledger.
async function finishThread(world, thread, { beforeArchive } = {}) {
  const { number, stage } = thread;
  if (stage === 'plan') {
    const attempt = dispatches(world, number, 'plan').length;
    const lines = [...world.extra(number), ...affectedFiles(...world.files(number))];
    const plan = world.writePlan(thread, {
      // A second plan of a package is another text, so the earlier approval does not cover it.
      text: planText({ number, extra: lines, body: `Build it, plan ${attempt}.` }),
    });
    await world.ok(world.autopilot('package-plan-record', world.recordInput(thread, plan)));
    await world.ok(world.close(thread.runId, 'package-planned'));
  } else {
    const content = world.writes[number];
    const delivered = await world.deliverImplementation(
      thread,
      content && ((checkout) => writeFileSync(join(checkout, 'shared.txt'), content)),
      { beforeArchive: beforeArchive ?? world.beforeArchive?.[number] },
    );
    await world.ok(world.recordResult(delivered));
    await world.ok(world.close(thread.runId, 'package-implemented'));
  }
  world.log.push(`end ${stage} ${number}`);
}

// A repeated write after a lost answer leaves the record as it is.
async function write(world, call) {
  const data = await call();
  if (world.twice) {
    const record = world.record();
    await call();
    assert.deepEqual(world.record(), record);
    await world.ok(world.observe('run-resume'));
  }
  return data;
}

export const recheckInput = (world, number, result, extra = {}) => ({
  ...{ package: number, headOid: world.integration(), result, reason: `It is ${result}.` },
  ...{ existingWeakness: 'none', finding: null, ...extra },
});

async function integrateStep(world, next, { red }) {
  const number = next.package;
  const open = () =>
    world
      .record()
      .packages.flatMap(({ dispatches }) => dispatches.filter((d) => d.result === null));
  if (world.twice) {
    await world.done('sync');
    await world.done('integrate', { package: number });
  }
  const before = world.remoteHead();
  const stored = world.record().integrating;
  let failed;
  const pass = integratePass(world, next, async (integrated) => {
    if (world.twice) assert.deepEqual(world.record().integrating, stored);
    if (integrated.result === 'delivered') return false;
    assert.deepEqual(
      world.record().integrating.dispatches,
      open().map(({ dispatchId }) => dispatchId),
    );
    if (integrated.result !== 'conflict' && !red?.(number)) return false;
    failed = integrated.result === 'conflict' ? 'conflict' : 'red validation';
    return true;
  });
  for await (const step of pass) world.log.push(`${step} ${number}`);
  if (failed === undefined) return;
  await world.done('rollback');
  assert.equal(world.remoteHead(), before, `${failed} of ${number} leaves the remote`);
  const rework = { package: number, reason: `Package ${number} failed by a ${failed}.` };
  const returned = await write(world, () => world.ok(world.observe('package-rework', rework)));
  world.log.push(`${failed} ${number} missed ${returned.missedOverlap.join()}`);
}

// The first of `keys` that is open; otherwise the highest planning thread, then the highest one, so
// that every plan is written before an implementation ends.
export const byOrder =
  (...keys) =>
  (open) =>
    keys.map((key) => open.find((item) => `${item.stage} ${item.package}` === key)).find(Boolean) ??
    open.findLast((item) => item.stage === 'plan') ??
    open.at(-1);

// Runs `run-next` until `end`, or until `until` accepts its answer, which is returned unperformed.
// `order` picks the thread that ends next; threads end only while the observer waits.
export async function drive(world, options = {}) {
  const { order = byOrder(), until, judge, recheck, red } = options;
  for (let step = 0; step < 120; step += 1) {
    const next = await world.next();
    if (until?.(next)) return next;
    const number = next.package;
    world.log.push(
      `next ${next.action}${number === undefined ? '' : ` ${number}`}${
        next.openDispatches === undefined ? '' : ` open ${next.openDispatches.length}`
      }`,
    );
    if (next.action === 'end') return next;
    if (next.action === 'plan' || next.action === 'implement') await start(world, next);
    else if (next.action === 'wait') {
      const chosen = order(next.openDispatches);
      await finishThread(world, world.threads.get(chosen.dispatchId));
    } else if (next.action === 'continue-stage') {
      await finishThread(world, world.threads.get(next.dispatchId));
    } else if (next.action === 'collect') {
      await world.ok(world.collect(world.threads.get(next.dispatchId)));
    } else if (next.action === 'approve') {
      const deps = world.precheck ? { precheckDeltas: world.precheck } : {};
      const approved = await world.ok(world.approvePlan(number, undefined, {}, deps));
      world.approved = { ...world.approved, [number]: approved.viewDigest };
    } else if (next.action === 'check-independence') {
      const result = judge?.(next) ?? 'independent';
      const compared = await world.ok(world.observe('independence-compare', { package: number }));
      const answers = compared.open.map((pair) => ({
        ...{ package: pair.package, result, reason: `They are ${result}.` },
      }));
      if (answers.length > 0) {
        const input = { package: number, answers, finding: null };
        await write(world, () => world.ok(world.observe('independence-record', input)));
      }
    } else if (next.action === 'recheck-plan') {
      const result = recheck?.(next) ?? 'valid';
      const input = recheckInput(world, number, result);
      const data = await write(world, () => world.ok(world.observe('recheck-record', input)));
      world.log.push(`recheck ${number} ${data.result}`);
    } else if (next.action === 'integrate') await integrateStep(world, next, { red });
    else if (next.action === 'pull-request') {
      for await (const step of pullRequestPass(world)) assert.ok(step);
    } else {
      assert.equal(next.action, 'final-check');
      await finalCheck(world);
    }
  }
  return assert.fail(`the run never ends: ${world.log.join('\n')}`);
}

export const states = (world) => world.record().packages.map(({ state }) => state);
export const logged = (world, pattern) => world.log.filter((line) => pattern.test(line));
export const at = (world, line) => {
  const index = world.log.indexOf(line);
  assert.notEqual(index, -1, `${line} is missing in:\n${world.log.join('\n')}`);
  return index;
};
export const remoteFiles = (world) =>
  git(world.bare, 'ls-tree', '-r', '--name-only', world.remoteHead()).split('\n');
export const section = (world, number) =>
  world.forge.pulls[0].body
    .split(/^### /m)
    .find((part) => part.startsWith(`Work package ${number}`));
export const dispatches = (world, number, stage) =>
  world.package(number).dispatches.filter((item) => item.stage === stage);
export const merges = (world) =>
  git(world.bare, 'rev-list', '--merges', '--count', world.remoteHead());
export const refusedCode = async (promise) => {
  const envelope = await promise;
  assert.equal(envelope.ok, false, JSON.stringify(envelope.data));
  return envelope.error.code;
};
