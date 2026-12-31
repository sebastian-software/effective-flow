import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { OBSERVER, createWorld, git, sha256 } from './support/concept-run-fixtures.mjs';

const SOURCE_DIR = fileURLToPath(new URL('../src/', import.meta.url));
const readSource = (...segments) => readFileSync(join(SOURCE_DIR, ...segments), 'utf8');
const flat = (text) => text.replace(/\s+/g, ' ');

const cleanup = readSource('tools', 'cleanup.md');
const fragment = readSource('shared', 'cleanup-concept-runs.md');
const ledgers = readSource('shared', 'cleanup-autopilot-ledgers.md');

// Invariant: `cleanup` reaches the class through its one lazy pointer, and it deletes a run only through
// the helper that checks the rule again.
test('cleanup owns concept runs through one lazy fragment and its helper', () => {
  assert.equal(cleanup.match(/```lazy-include\ncleanup-concept-runs\nwhen: /g)?.length, 1);
  assert.match(flat(cleanup), /a confirmed concept run removed by `run-prune`/);
  assert.match(fragment, /concept-run\.mjs run-list <<< '\{"runtimeRoot":"<RUNTIME_STATE_ROOT>"/);
  assert.match(fragment, /concept-run\.mjs run-prune <<< '\{"runtimeRoot":"<RUNTIME_STATE_ROOT>"/);
  assert.doesNotMatch(fragment, /\brm -|--force|gh api|\btea\b/);
});

// Invariant: a pull request that is open or cannot be read keeps the run on both providers, an open run
// is confirmed one by one with proof for its observer and threads, and no worktree is removed.
test('a concept run is offered only under the stated conditions', () => {
  const body = flat(fragment);
  for (const pattern of [
    /only when it has no pull request or its pull request is merged or closed/,
    /remote helper's `pr-read` .* the same call on GitHub and Gitea/,
    /any failed read is `unavailable` and keeps the run/,
    /the observer thread and the thread of every open dispatch have provably ended, and the user confirms this one run/,
    /\*\*Closed\*\* \(`status: "closed"`\): the thread of every dispatch it still lists as open has provably ended/,
    /when: .* or a closed run with an entry in `openDispatches` is judged for its removal/,
    /`retained` with `security-stop`: .* Name only the report path and finding ID of `localOnly`, .* do not repeat the call/,
    /when: an abandoned concept run is a removal candidate; ask once per run/,
    /A failed read or search and another host than T3 Code prove nothing and keep the run/,
    /A dispatch with `threadId: null` goes through "Finding a thread without an ID" there, with the run's `concept` and the entry's `package` and `stage`/,
    /when: .* read only "Reading the thread" and "Finding a thread without an ID"/,
    /For the reason `thread-unknown` ask the user as "Finding a thread without an ID" says/,
    /an unfinished opening with a `previousRunId`, keep the runs before them/,
    /`continuation-unfinished`/,
    /Cleanup removes no package worktree/,
    /an untracked file at the package's `plan\.path` whose SHA-256 equals `plan\.sha256`/,
    /Age never decides/,
  ]) {
    assert.match(body, pattern);
  }
});

// Invariant: a local run has no thread to read: only a process that provably ended or the user's own word
// ends it, and its kept worktrees are named, never removed.
test('a local run ends by its process or the statement of the user', () => {
  const body = flat(fragment);
  for (const pattern of [
    /\*\*Local run\*\* \(`host` is `claude-code` or `codex`\): it has no threads, and this replaces the proof above on every host/,
    /`liveness: "dead"` proves the end of the observer and of its stages/,
    /`"sessionGone":true` only after the user's answer to that addition/,
    /`observer-unproven` for a local run whose session has not provably ended/,
    /name each one it kept with `git worktree remove <path>`, which the user runs/,
  ]) {
    assert.match(body, pattern);
  }
});

// Invariant: a kept ledger names its reason and goes with its run, never on its own.
test('the ledger class keeps the ledgers of a recorded concept run', () => {
  const body = flat(ledgers);
  assert.match(body, /while the record of a closed one exists \(`concept-run-kept`\)/);
  assert.match(body, /`cleanup-concept-runs` removes it together with its run/);
});

// Invariant: the documented sequence works on real state: the ledgers are held by the run, the
// confirmed prune ends an abandoned run with the stated proof, and only then do its ledgers go. The facts
// the worktree judgement compares are in the record.
test('run-list, run-prune and ledger-prune remove an abandoned run with its ledgers', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const planned = await world.plannedPackage(1);
  const thread = await world.startThread(3);
  const roots = { runtimeRoot: world.repo, cwd: world.repo };

  const [run] = (await world.ok(world.runRoots('run-list'))).runs;
  assert.deepEqual([run.status, run.pullRequest, run.observer], ['open', null, OBSERVER]);
  assert.deepEqual(
    run.openDispatches.map(({ package: number, dispatchId }) => [number, dispatchId]),
    [[3, thread.dispatchId]],
  );
  assert.deepEqual([...run.ledgers].sort(), [planned.runId, thread.runId].sort());
  assert.deepEqual([...run.worktrees].sort(), [planned.checkout, thread.checkout].sort());

  // The planning worktree holds only the collected plan.
  const { plan } = (await world.ok(world.run('run-read'))).run.packages[0];
  const status = git(plan.checkout, 'status', '--porcelain=v1', '-z', '--untracked-files=all');
  assert.equal(status.replace(/\0$/, ''), `?? ${plan.path}`);
  assert.equal(sha256(readFileSync(join(plan.checkout, plan.path))), plan.sha256);

  const pruneLedgers = async () => {
    const runs = run.ledgers.map((runId) => ({ runId }));
    const data = await world.ok(world.autopilot('ledger-prune', { cwd: world.repo, runs }));
    return data.items.map(({ result, reason }) => [result, reason]);
  };
  for (const [result] of await pruneLedgers()) assert.equal(result, 'retained');

  const { conceptRunId } = run;
  const proof = {
    ...roots,
    conceptRunId,
    oldObserver: { threadId: OBSERVER, runningTurn: false, unsettledWork: false },
  };
  const refused = await world.run('run-prune', proof);
  assert.equal(refused.error?.code, 'DISPATCH_OPEN');
  assert.ok(existsSync(world.recordPath()));
  const { dispatchId } = thread;
  const ended = { ...proof, endedDispatches: [{ dispatchId, threadId: 'thread-package' }] };
  const removed = await world.ok(world.run('run-prune', ended));
  assert.deepEqual([removed.result, removed.closed], ['removed', true]);
  for (const [result] of await pruneLedgers()) assert.equal(result, 'removed');
  assert.ok(existsSync(plan.checkout) && existsSync(thread.checkout), 'the worktrees stay');
});
