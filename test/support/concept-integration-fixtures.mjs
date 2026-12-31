// The world of `concept-run-fixtures.mjs` with a bare remote and the operations of the integration branch.

import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { executeOperation } from '../../src/scripts/concept-integration-core.mjs';
import {
  BRANCH,
  CONCEPT_FILE,
  OBSERVER,
  REPOSITORY,
  affectedFiles,
  createWorld,
  git,
  planText,
} from './concept-run-fixtures.mjs';

export const NAME = BRANCH.slice('origin/'.length);
export const DELIVERY_BASE = 'origin/main';

// An open run whose integration branch is not created yet, with a person's clone of the remote.
export async function integrationWorld(t, options = {}) {
  const world = await createWorld(t, { remote: true, ...options });
  world.integrate = (operation, input = {}, deps = {}) =>
    executeOperation(
      operation,
      {
        runtimeRoot: world.repo,
        cwd: world.repo,
        conceptRunId: world.conceptRunId,
        threadId: world.session?.id ?? OBSERVER,
        ...input,
      },
      world.deps({
        precheckDeltas: async () => ({ passed: true, oid: null, failures: [], inherited: [] }),
        ...deps,
      }),
    );
  world.done = (operation, input, deps) => world.ok(world.integrate(operation, input, deps));
  world.refused = async (operation, input, deps) => {
    const envelope = await world.integrate(operation, input, deps);
    assert.equal(envelope.ok, false, JSON.stringify(envelope.data));
    return envelope.error;
  };
  world.startRun = async (overrides = {}) => {
    const data = await world.ok(world.open({ deliveryBase: DELIVERY_BASE, ...overrides }));
    world.conceptRunId = data.conceptRunId;
    return data;
  };
  world.checkout = () => world.record().integration.checkout;
  world.local = () => world.git('rev-parse', `refs/heads/${NAME}`);
  world.remoteHead = (branch = NAME) => git(world.bare, 'rev-parse', `refs/heads/${branch}`);
  // Commits of a person, pushed from a clone of their own.
  world.person = (files, { branch = NAME, flags = [], reset } = {}) => {
    const clone = join(world.container, 'person');
    if (!existsSync(clone)) git(world.container, 'clone', '-q', world.bare, clone);
    git(clone, 'fetch', '-q', 'origin');
    git(clone, 'checkout', '-q', '-B', branch, reset ?? `origin/${branch}`);
    for (const [file, content] of Object.entries(files)) writeFileSync(join(clone, file), content);
    git(clone, 'add', '.');
    git(clone, 'commit', '-q', '-m', 'work of a person');
    git(clone, 'push', '-q', ...flags, 'origin', `HEAD:refs/heads/${branch}`);
    return git(clone, 'rev-parse', 'HEAD');
  };
  // What the publication check of `requirement-deltas merge-check` answers for one candidate.
  world.evidence = async (change = {}) => {
    const { baseOid, candidate } = await world.done('base-check');
    return { base: baseOid, candidate, route: 'forge', passed: true, failures: [], ...change };
  };
  // The branch with the concept on the remote, as the start of a run leaves it.
  world.publish = async () => {
    const opened = await world.done('open');
    await world.done('setup-record', { result: 'skipped' });
    await world.done('commit-concept', { file: CONCEPT_FILE });
    await world.done('push');
    return opened;
  };
  // A package from its plan to its collected implementation.
  // `files` are the affected files its plan names; it is then judged independent of the other packages.
  world.implement = async (number, { plan = {}, files, ...options } = {}) => {
    const text = files && planText({ number, extra: affectedFiles(...files) });
    await world.plannedPackage(number, { ...(text && { text }), ...plan });
    if (files) await world.judge(number);
    const { commit } = await world.done('commit-plan', { package: number });
    const thread = await world.implementThread(number, { baseCommit: commit, ...options });
    await world.ok(world.collect(thread));
    return thread;
  };
  world.deliver = async (number, options) => {
    const thread = await world.implement(number, options);
    const { headOid, validationRequired } = await world.done('integrate', { package: number });
    if (validationRequired) await world.done('validation-record', { headOid });
    await world.done('push', { evidence: await world.evidence() });
    await world.done('mark-done', { package: number });
    return thread;
  };
  if (options.start !== false) await world.startRun();
  return world;
}

// Lets the stages of a local world run as the prompt text of a local run says: dispatched, then in the
// checkout of `stage-checkout`, launched in the observer's own session.
export function localStages(world) {
  world.stage = async (number = 1, stage = 'plan', overrides = {}) => {
    const { dispatchId, baseCommit } = await world.ok(world.dispatch(number, stage, overrides));
    const { checkout, branch } = await world.done('stage-checkout', { dispatchId });
    await world.launched({ dispatchId });
    return { number, stage, dispatchId, baseCommit, checkout, branch };
  };
  const used = async (stage, source) => {
    const { runId } = await world.ok(
      world.autopilot('run-init', world.initInput({ ...stage, source })),
    );
    return { ...stage, runId };
  };
  world.startThread = async (number = 1) => used(await world.stage(number));
  world.startImplementation = async (number = 1, overrides = {}) => {
    const { path: planPath, sha256: planSha256 } = world.package(number).plan;
    const source = { kind: 'plan', planPath, planSha256, repository: REPOSITORY };
    const started = await used(await world.stage(number, 'implement', overrides), source);
    return { ...started, planPath, planSha256 };
  };
  return world;
}
