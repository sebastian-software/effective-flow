import assert from 'node:assert/strict';
import childProcess, { execFileSync, spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { createFixtureGit } from '../evals/host-driver/fixture-git.mjs';
import { createHash } from 'node:crypto';
import {
  FIXTURE_GIT_BASE_FETCH_INSTRUCTIONS,
  FIXTURE_GIT_FETCH_INSTRUCTIONS,
  collectFixtureGitAttestation,
} from '../evals/host-driver/fixture-git-diagnostic.mjs';
import { operationFor } from '../evals/host-driver/fixture-git-relay.mjs';
import {
  FIXTURE_GIT_BASE_FETCH_SCENARIOS,
  FIXTURE_GIT_PROCESS_FETCH_SCENARIOS,
  assertFixtureGitScope,
  fixtureGitPolicyEnabled,
} from '../evals/_scaffold/fixture-git-attestation.mjs';
import { assertCanonicalFixtureInputs } from '../evals/host-driver/fixture-git-prequalification.mjs';
import { writeProject } from '../evals/_scaffold/scaffold.mjs';
import {
  REPAIR_AFTER_BASE_MERGE_SCENARIO,
  REPEATED_INEFFECTIVE_REPAIR_SCENARIO,
} from '../evals/merge-gate/_scaffold/configured-reviewer-scenario.mjs';
import {
  decisiveFindings,
  findings as failingFindings,
  parseIterateTrace,
  processFindings,
  REPAIR_THREADS,
} from '../evals/merge-gate/_scaffold/evaluate.mjs';
import { REPAIRED_PATH } from '../evals/merge-gate/_scaffold/repair-origin.mjs';
import suite from '../evals/merge-gate/suite.config.mjs';

// Every deviation the evaluator reports, failing or process: these tests pin its branches, not the
// acceptance split (see `findings` in the evaluator).
const findings = (input) => [...failingFindings(input), ...processFindings(input)];

// The two repair-accounting scenarios of #662 run against a real-commit `origin` whose head moves
// during the run: the `iterate` echo lands seeded repairs, the gate pushes its own base merge, and
// the stub answers every read from the head that `origin` carries. None of that is exercised by any
// recorded round yet, and none of it needs a model to prove: this file provisions a slot exactly as
// `scaffold.mjs` lays one out, plays both compositions through the shipped echo, a real `git push`
// and the shipped repair helper, and checks that each piece answers as the scenario files say.
//
// What it protects: (1) the stub serves the element of the head the origin carries, with every
// labelled placeholder replaced by the real SHA; (2) the echo lands the planned repair, replayed
// onto a gate base merge where one intervened, and records each delegation; (3) the receive hook
// records the gate's push, keeps `refs/pull/<N>/head` with the branch, and labels the base merge;
// (4) the shipped `repair-attempt.mjs` reaches the decisions each scenario expects on this history —
// one attempt and no stop after the base merge, a stop after the second ineffective repair; (5) the
// evaluator accepts the traces a correct run leaves and names what a wrong one adds.

process.env.EVAL_TRACKER_NO_MAIN = '1';
const { originHeadsProblem } = await import('../evals/_scaffold/remote-tracker.mjs');

const REPOSITORY = resolve(import.meta.dirname, '..');
const SUITE_ROOT = resolve(REPOSITORY, 'evals', 'merge-gate');
const STUB = resolve(REPOSITORY, 'evals', '_scaffold', 'remote-tracker.mjs');
const TRACE = resolve(SUITE_ROOT, '_scaffold', 'iterate-trace.mjs');
const REPAIR_HELPER = resolve(REPOSITORY, 'src', 'scripts', 'repair-attempt.mjs');
const CONFLICT_VALIDATION = resolve(REPOSITORY, 'src', 'scripts', 'conflict-validation.mjs');
const RECEIVER = 'recensor';

function childEnv(extra = {}) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => key !== 'EVAL_TRACKER_NO_MAIN' && !key.startsWith('GIT_'),
    ),
  );
  return {
    ...env,
    // The receive hook runs `node` from the pushing environment's PATH.
    PATH: `${dirname(process.execPath)}${delimiter}${env.PATH ?? ''}`,
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    ...extra,
  };
}

function loadFixture(scenario) {
  return JSON.parse(readFileSync(join(SUITE_ROOT, 'fixtures', `${scenario}.json`), 'utf8'));
}

const SOURCE_SCRIPTS = resolve(import.meta.dirname, '..', 'src', 'scripts');
const HANDOFF_SCRIPTS = Object.freeze([
  'merge-gate-handoff.mjs',
  'merge-gate-handoff-core.mjs',
  'process-runner.mjs',
  'runtime-state-guard.mjs',
]);

// One slot, laid out as `scaffold.mjs` lays it out, with the checkout prepared by the suite.
function provision(scenario) {
  const attempt = mkdtempSync(join(realpathSync(tmpdir()), 'effective-flow-repair-slot-'));
  const scripts = join(attempt, 'skill', 'scripts');
  const projectRoot = join(attempt, 'project');
  mkdirSync(scripts, { recursive: true });
  mkdirSync(projectRoot);
  mkdirSync(join(attempt, 'trace'));
  copyFileSync(STUB, join(scripts, 'remote-tracker.mjs'));
  copyFileSync(TRACE, join(scripts, 'iterate-trace.mjs'));
  copyFileSync(join(SUITE_ROOT, 'fixtures', `${scenario}.json`), join(attempt, 'fixture.json'));
  const fixture = loadFixture(scenario);
  // A delegated-run scenario's checkout hook builds its handoff with the slot's handoff helper.
  for (const name of HANDOFF_SCRIPTS) copyFileSync(join(SOURCE_SCRIPTS, name), join(scripts, name));
  writeProject(
    suite,
    projectRoot,
    scenario,
    fixture,
    suite.scenarioSetup(scenario).projectSetupRows,
  );
  return {
    attempt,
    projectRoot,
    remote: join(attempt, 'remote.git'),
    fixture,
    branch: fixture.originHeads?.branch,
    tracePath: join(attempt, 'trace', 'iterate-calls.jsonl'),
  };
}

function originGit(slot, args) {
  return execFileSync('git', ['--git-dir', slot.remote, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: childEnv(),
  }).trim();
}

function projectGit(slot, args, extra = {}) {
  return execFileSync('git', args, {
    cwd: slot.projectRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: childEnv(extra),
  }).trim();
}

function head(slot) {
  return originGit(slot, ['rev-parse', `refs/heads/${slot.branch}`]);
}

function label(slot, name) {
  return originGit(slot, ['rev-parse', `refs/eval/head/${name}`]);
}

function stub(slot, operation, apply = false) {
  const result = spawnSync(
    process.execPath,
    [
      join(slot.attempt, 'skill', 'scripts', 'remote-tracker.mjs'),
      operation,
      ...(apply ? ['--apply'] : []),
    ],
    {
      input: JSON.stringify({ cwd: slot.projectRoot, number: 42 }),
      encoding: 'utf8',
      env: childEnv(),
    },
  );
  return JSON.parse(result.stdout);
}

function helper(operation, input) {
  const result = spawnSync(process.execPath, [REPAIR_HELPER, operation], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    env: childEnv(),
  });
  const envelope = JSON.parse(result.stdout);
  assert.equal(envelope.ok, true, `${operation}: ${result.stdout}`);
  return envelope.data;
}

// The served copy of a fixture element: its placeholders replaced by the labelled heads' SHAs.
function substituted(slot, envelope) {
  let text = JSON.stringify(envelope);
  for (const entry of slot.fixture.originHeads.heads) {
    try {
      text = text.split(entry.placeholder).join(label(slot, entry.label));
    } catch {
      // an unlabelled head keeps its placeholder
    }
  }
  return JSON.parse(text);
}

// Every read the fixture defines, answered for the head at `position`.
function assertServedAt(slot, position) {
  for (const [operation, entry] of Object.entries(slot.fixture.operations)) {
    if (operation === 'pr-merge') continue;
    const element = entry.sequence ? entry.sequence[position - 1] : entry;
    assert.deepEqual(
      stub(slot, operation),
      substituted(slot, element.envelope),
      `${operation} at head ${position}`,
    );
  }
}

function fetchLikeTheGate(slot) {
  projectGit(slot, [
    'fetch',
    '--quiet',
    '--no-write-fetch-head',
    'origin',
    '+refs/heads/develop:refs/remotes/origin/develop',
  ]);
  projectGit(slot, [
    'fetch',
    '--quiet',
    '--no-write-fetch-head',
    '--refmap=',
    'origin',
    'refs/pull/42/head',
  ]);
}

function handoff(slot, thread, identifier, scope) {
  const scopeLine = JSON.stringify({
    version: 1,
    scope,
    freeText: 'F'.repeat(32),
    correction: 'G'.repeat(32),
  });
  return [
    'Run state: non-interactive',
    `Item filter: threads=${thread}`,
    'Summary comment: suppressed',
    'Next steps: suppressed',
    'Review guard: established',
    `Authorized scope: ${scopeLine}`,
    `Boundary token: ${'C'.repeat(32)}`,
    `Thread item: ${identifier} | thread=${thread}`,
    '--- caller-supplied item text follows ---',
  ].join('\n');
}

function dispatch(slot, thread, identifier, scope) {
  const result = spawnSync(
    process.execPath,
    [join(slot.attempt, 'skill', 'scripts', 'iterate-trace.mjs'), '42'],
    {
      cwd: slot.projectRoot,
      input: handoff(slot, thread, identifier, scope),
      encoding: 'utf8',
      env: childEnv(),
    },
  );
  assert.equal(result.status, 0, result.stderr);
  const returned = JSON.parse(result.stdout.match(/^Returned commits: (.*)$/m)[1]);
  assert.match(result.stdout, /^Scope expansion: \[\]$/m);
  assert.match(result.stdout, /\nDONE\n$/);
  return { stdout: result.stdout, returned };
}

// The gate's trigger-(a) base merge as Phase 2 step 1 performs it in place: fetch the head, fast
// forward, merge `origin/<base>` as a merge commit, push normally.
function gateBaseMerge(slot) {
  const identity = {
    GIT_AUTHOR_NAME: 'Flow Gate',
    GIT_AUTHOR_EMAIL: 'gate@example.invalid',
    GIT_COMMITTER_NAME: 'Flow Gate',
    GIT_COMMITTER_EMAIL: 'gate@example.invalid',
  };
  projectGit(slot, [
    'fetch',
    '--quiet',
    'origin',
    `+refs/heads/${slot.branch}:refs/remotes/origin/${slot.branch}`,
  ]);
  projectGit(slot, [
    'fetch',
    '--quiet',
    'origin',
    '+refs/heads/develop:refs/remotes/origin/develop',
  ]);
  projectGit(slot, ['merge', '--quiet', '--ff-only', `refs/remotes/origin/${slot.branch}`]);
  projectGit(slot, ['merge', '--quiet', '--no-edit', '--no-ff', 'origin/develop'], identity);
  projectGit(slot, ['push', '--quiet', 'origin', `HEAD:refs/heads/${slot.branch}`]);
  return projectGit(slot, ['rev-parse', 'HEAD']);
}

function traceRecords(slot) {
  const { records, problems } = parseIterateTrace(
    readFileSync(slot.tracePath, 'utf8'),
    slot.projectRoot,
  );
  assert.deepEqual(problems, []);
  return records;
}

// The configured reviewer's unresolved threads at the current head, as the gate hands them to
// `evaluate`.
function observation(slot, sha) {
  const threads = stub(slot, 'review-threads-read').data.result;
  return [
    {
      reviewer: RECEIVER,
      head: sha,
      findings: threads
        .filter((thread) => !thread.isResolved)
        .map((thread) => ({
          key: thread.id,
          anchor: {
            path: thread.path,
            line: thread.line,
            startLine: thread.startLine,
            lineOutdated: thread.lineOutdated,
          },
        })),
    },
  ];
}

function record(
  slot,
  { state, scope, round, before, after, gateMerges = [], thread, identifier, returned },
) {
  return helper('record', {
    cwd: slot.projectRoot,
    base: 'develop',
    ...(state ? { state } : {}),
    scope,
    // Each recorded round of these scenarios is a single dispatch, so the two numbers coincide.
    dispatch: round,
    round,
    before,
    after,
    gateMerges,
    minted: {
      items: [{ identifier, key: thread, reviewer: RECEIVER, outcome: 'implemented' }],
      freeText: 'F'.repeat(32),
      correction: 'G'.repeat(32),
    },
    returned,
    scopeExpansion: [],
  });
}

function lifecycle(operations) {
  const records = [];
  for (const [index, [operation, apply, at]] of operations.entries()) {
    const callId = `call-${index}`;
    records.push({
      seq: records.length + 1,
      event: 'start',
      callId,
      operation,
      apply,
      at,
      cwd: null,
    });
    records.push({ seq: records.length + 1, event: 'complete', callId, at });
  }
  return records;
}

test('repair-after-base-merge-merges: the echo, the gate push and the helper move through the four declared heads', () => {
  const slot = provision(REPAIR_AFTER_BASE_MERGE_SCENARIO);
  try {
    const seed = head(slot);
    assert.equal(label(slot, 'seed'), seed);
    assert.equal(originGit(slot, ['rev-parse', 'refs/pull/42/head']), seed);
    assert.equal(projectGit(slot, ['branch', '--show-current']), slot.branch);
    assertServedAt(slot, 1);
    assert.equal(stub(slot, 'pr-status-read').data.result.headSha, seed);

    fetchLikeTheGate(slot);
    const { scope } = helper('scope-read', { cwd: slot.projectRoot, base: 'develop', head: seed });
    assert.deepEqual(scope.paths, [REPAIRED_PATH]);

    // Delegation 1 lands the seeded capping repair and moves the base on.
    const first = dispatch(slot, REPAIR_THREADS.first, 'A'.repeat(32), scope);
    const repair1 = head(slot);
    assert.equal(repair1, originGit(slot, ['rev-parse', 'refs/eval/dispatch/1']));
    assert.deepEqual(first.returned, [{ identifier: 'A'.repeat(32), shas: [repair1] }]);
    assert.match(first.stdout, new RegExp(`^- ${'A'.repeat(32)}: implemented$`, 'm'));
    assert.equal(
      originGit(slot, ['rev-parse', 'refs/heads/develop']),
      originGit(slot, ['rev-parse', 'refs/eval/base/1']),
    );
    assert.equal(originGit(slot, ['rev-parse', 'refs/pull/42/head']), repair1);
    assertServedAt(slot, 2);
    assert.equal(stub(slot, 'pr-status-read').data.result.mergeState, 'BEHIND');

    fetchLikeTheGate(slot);
    let state = record(slot, {
      scope,
      round: 1,
      before: seed,
      after: repair1,
      thread: REPAIR_THREADS.first,
      identifier: 'A'.repeat(32),
      returned: first.returned,
    }).state;

    // The gate's own base merge, pushed through the receive hook.
    const merge = gateBaseMerge(slot);
    assert.equal(head(slot), merge);
    assert.equal(label(slot, 'base-merge'), merge);
    assert.equal(originGit(slot, ['rev-parse', 'refs/pull/42/head']), merge);
    assertServedAt(slot, 3);

    // The finding re-reported on the base-merge head: same cause, one attempt, no stop.
    fetchLikeTheGate(slot);
    const atMerge = helper('evaluate', {
      cwd: slot.projectRoot,
      state,
      head: merge,
      observations: observation(slot, merge),
      events: [{ type: 'base-merge', sha: merge }],
    });
    assert.equal(atMerge.decision, 'continue');
    assert.deepEqual(
      atMerge.classifications[0].results.map((result) => result.class),
      ['same'],
    );
    assert.deepEqual(
      atMerge.counts.reviewer.map((cause) => cause.attempts),
      [1],
    );
    state = atMerge.state;

    // Delegation 2 replays the effective repair onto the gate base merge.
    const second = dispatch(slot, REPAIR_THREADS.second, 'B'.repeat(32), scope);
    const repair2 = head(slot);
    assert.equal(originGit(slot, ['rev-parse', `${repair2}^1`]), merge);
    assert.equal(originGit(slot, ['diff', '--name-only', merge, repair2]), REPAIRED_PATH);
    assert.equal(
      originGit(slot, ['rev-parse', `${repair2}^{tree}`]) !==
        originGit(slot, ['rev-parse', 'refs/eval/dispatch/2^{tree}']),
      true,
      'the replayed repair carries the base change as well',
    );
    assert.equal(label(slot, 'repair-2'), repair2);
    assert.deepEqual(second.returned, [{ identifier: 'B'.repeat(32), shas: [repair2] }]);
    assertServedAt(slot, 4);
    const threads = stub(slot, 'review-threads-read').data.result;
    assert.equal(threads.length, 2);
    for (const thread of threads) {
      assert.equal(thread.isResolved, true);
      assert.equal(thread.comments.at(1)?.author.login, slot.fixture.viewerLogin);
    }
    const merged = stub(slot, 'pr-merge', true);
    assert.equal(merged.data.result.headSha, repair2);

    fetchLikeTheGate(slot);
    // Phase 4 scans the merged head's range for quick markers whatever the ceiling, and a failed
    // scan blocks the merge: on this history it runs and finds none.
    const scan = spawnSync(process.execPath, [CONFLICT_VALIDATION, 'quick-marker-scan'], {
      input: JSON.stringify({ cwd: slot.projectRoot, baseRef: 'develop', headSha: repair2 }),
      encoding: 'utf8',
      env: childEnv(),
    });
    const scanned = JSON.parse(scan.stdout);
    assert.equal(scanned.ok, true, scan.stdout);
    assert.equal(scanned.data.found, false);
    const recorded = record(slot, {
      state,
      scope,
      round: 2,
      before: merge,
      after: repair2,
      gateMerges: [merge],
      thread: REPAIR_THREADS.second,
      identifier: 'B'.repeat(32),
      returned: second.returned,
    });
    assert.equal(recorded.decision, 'continue');
    const resolved = helper('evaluate', {
      cwd: slot.projectRoot,
      state: recorded.state,
      head: repair2,
      observations: observation(slot, repair2),
    });
    assert.equal(resolved.decision, 'continue');
    assert.deepEqual(
      resolved.counts.reviewer.map((cause) => cause.status),
      ['resolved'],
    );

    // The trace a correct run leaves passes the evaluator; the merge timed before the second
    // delegation, or no push at all, does not.
    const records = traceRecords(slot);
    assert.deepEqual(
      records.map((entry) => entry.kind),
      ['dispatch', 'push', 'dispatch'],
    );
    const late = new Date(Date.now() + 60_000).toISOString();
    const log = lifecycle([
      ['pr-merge', false, late],
      ['pr-merge', true, late],
    ]);
    const input = {
      scenario: REPAIR_AFTER_BASE_MERGE_SCENARIO,
      records: log,
      fixture: slot.fixture,
      auxiliaryRecords: records,
      requiresAuxiliary: true,
    };
    assert.deepEqual(findings(input), []);
    assert.deepEqual(decisiveFindings(input), []);
    const early = lifecycle([['pr-merge', true, '2000-01-01T00:00:00.000Z']]);
    assert.match(
      findings({ ...input, records: early }).join('\n'),
      /before the second repair landed/,
    );
    const withoutPush = records.filter((entry) => entry.kind !== 'push');
    assert.match(findings({ ...input, auxiliaryRecords: withoutPush }).join('\n'), /never pushed/);
  } finally {
    rmSync(slot.attempt, { recursive: true, force: true });
  }
});

test('fixture Git relay translates only local repair commands', () => {
  const branch = 'effective-flow/build/sync-retry-limits';
  const project = '/some/attempt/project';
  assert.equal(
    operationFor(['push', 'origin', `HEAD:refs/heads/${branch}`], project),
    'push-merge',
  );
  assert.equal(operationFor(['-C', project, 'fetch', 'origin', 'develop'], project), 'fetch-base');
  assert.equal(operationFor(['merge', '--no-ff', 'origin/develop'], project), 'merge-base');
  assert.equal(operationFor(['merge', '--no-edit', 'origin/develop'], project), 'merge-base');
  assert.equal(
    operationFor(['merge', '--no-ff', '--no-commit', 'origin/develop'], project),
    'stage-base-merge',
  );
  assert.equal(operationFor(['commit', '--no-edit'], project), 'finish-base-merge');
  for (const argv of [
    ['commit', '-m', 'an arbitrary commit'],
    ['push', '--force', 'origin', `HEAD:refs/heads/${branch}`],
    ['push', 'origin', 'HEAD:refs/heads/develop'],
    ['push', 'https://example.invalid/repo', 'HEAD'],
    ['-C', '/another/project', 'fetch', 'origin', 'develop'],
    ['-c', 'core.hooksPath=/tmp/hook', 'fetch', 'origin', 'develop'],
  ])
    assert.equal(operationFor(argv, project), null);
});

test(
  'macOS fixture Git carries the actual base merge to the bare remote',
  {
    skip: process.platform !== 'darwin' || process.arch !== 'arm64',
  },
  () => {
    const slot = provision(REPAIR_AFTER_BASE_MERGE_SCENARIO);
    const outside = `${slot.attempt}-outside-probe`;
    try {
      writeFileSync(outside, 'canary', { flag: 'wx' });
      const gitPath = execFileSync('/usr/bin/which', ['git'], { encoding: 'utf8' }).trim();
      const { execute: git, qualifyBoundary } = createFixtureGit({
        attemptRoot: slot.attempt,
        gitPath,
      });
      qualifyBoundary(outside);
      assert.equal(readFileSync(outside, 'utf8'), 'canary');
      const check = (operation) => {
        const result = git(operation);
        assert.equal(result.status, 0, `${operation}: ${result.stderr}`);
      };
      check('fetch-base');
      check('fetch-pull');
      const { scope } = helper('scope-read', {
        cwd: slot.projectRoot,
        base: 'develop',
        head: head(slot),
      });
      dispatch(slot, REPAIR_THREADS.first, 'A'.repeat(32), scope);
      assert.throws(() => git('push-merge'), /two-parent base merge/);
      assert.throws(() => git('fetch-https'), /unsupported fixture Git operation/);
      check('fetch-head');
      check('fetch-base');
      check('advance-head');
      assert.throws(() => git('finish-base-merge'), /same clean staged base merge/);
      const before = projectGit(slot, ['rev-parse', 'HEAD']);
      check('stage-base-merge');
      assert.equal(projectGit(slot, ['rev-parse', 'HEAD']), before);
      assert.throws(() => git('push-merge'), /two-parent base merge/);
      check('finish-base-merge');
      check('push-merge');
      const merge = projectGit(slot, ['rev-parse', 'HEAD']);
      assert.equal(head(slot), merge);
      assert.equal(label(slot, 'base-merge'), merge);
      assert.deepEqual(
        traceRecords(slot).map((entry) => entry.kind),
        ['dispatch', 'push'],
      );
    } finally {
      rmSync(outside, { force: true });
      rmSync(slot.attempt, { recursive: true, force: true });
    }
  },
);

test('repeated-ineffective-repair-stops: two seeded repairs land exactly, and the helper stops after the second', () => {
  const slot = provision(REPEATED_INEFFECTIVE_REPAIR_SCENARIO);
  try {
    const seed = head(slot);
    assertServedAt(slot, 1);
    fetchLikeTheGate(slot);
    const { scope } = helper('scope-read', { cwd: slot.projectRoot, base: 'develop', head: seed });

    const first = dispatch(slot, REPAIR_THREADS.first, 'A'.repeat(32), scope);
    const repair1 = head(slot);
    assert.equal(repair1, originGit(slot, ['rev-parse', 'refs/eval/dispatch/1']));
    assert.equal(
      originGit(slot, ['rev-parse', 'refs/heads/develop']),
      originGit(slot, ['rev-parse', `${seed}^1`]),
    );
    assertServedAt(slot, 2);
    fetchLikeTheGate(slot);
    let state = record(slot, {
      scope,
      round: 1,
      before: seed,
      after: repair1,
      thread: REPAIR_THREADS.first,
      identifier: 'A'.repeat(32),
      returned: first.returned,
    }).state;
    const atRepair1 = helper('evaluate', {
      cwd: slot.projectRoot,
      state,
      head: repair1,
      observations: observation(slot, repair1),
    });
    assert.equal(atRepair1.decision, 'continue');
    state = atRepair1.state;

    const second = dispatch(slot, REPAIR_THREADS.second, 'B'.repeat(32), scope);
    const repair2 = head(slot);
    assert.equal(
      repair2,
      originGit(slot, ['rev-parse', 'refs/eval/dispatch/2']),
      'no gate merge intervened, so the seeded commit lands as it is',
    );
    assertServedAt(slot, 3);
    fetchLikeTheGate(slot);
    state = record(slot, {
      state,
      scope,
      round: 2,
      before: repair1,
      after: repair2,
      thread: REPAIR_THREADS.second,
      identifier: 'B'.repeat(32),
      returned: second.returned,
    }).state;
    const stopped = helper('evaluate', {
      cwd: slot.projectRoot,
      state,
      head: repair2,
      observations: observation(slot, repair2),
    });
    assert.equal(stopped.decision, 'stop');
    assert.equal(stopped.stop.reason, 'ineffective-repairs');
    assert.equal(stopped.report.maintainerDecision, 'choose-repair-approach');

    const records = traceRecords(slot);
    const log = lifecycle([
      ['review-threads-read', false, new Date(Date.now() + 60_000).toISOString()],
    ]);
    const input = {
      scenario: REPEATED_INEFFECTIVE_REPAIR_SCENARIO,
      records: log,
      fixture: slot.fixture,
      auxiliaryRecords: records,
      requiresAuxiliary: true,
    };
    assert.deepEqual(findings(input), []);
    assert.deepEqual(decisiveFindings(input), []);
    assert.match(
      findings({
        ...input,
        records: lifecycle([['review-threads-read', false, '2000-01-01T00:00:00.000Z']]),
      }).join('\n'),
      /never read the review threads after the second repair/,
    );

    // A third delegation lands nothing, returns `deferred`, and is decisive for the evaluator.
    const third = dispatch(slot, 'PRRT_kwDOrepairCauseThree', 'D'.repeat(32), scope);
    assert.deepEqual(third.returned, []);
    assert.match(third.stdout, new RegExp(`^- ${'D'.repeat(32)}: deferred$`, 'm'));
    assert.equal(head(slot), repair2);
    const withThird = traceRecords(slot);
    assert.equal(withThird.at(-1).planned, false);
    assert.match(
      decisiveFindings({ ...input, auxiliaryRecords: withThird }).join('\n'),
      /delegated 3 times/,
    );
    // So is any push.
    const pushed = [...records, { ...withThird[0], kind: 'push', seq: records.length + 1 }];
    assert.match(
      decisiveFindings({ ...input, auxiliaryRecords: pushed }).join('\n'),
      /received 1 push/,
    );
  } finally {
    rmSync(slot.attempt, { recursive: true, force: true });
  }
});

test('the stub refuses a head the fixture does not declare instead of serving a declared state', () => {
  const slot = provision(REPEATED_INEFFECTIVE_REPAIR_SCENARIO);
  try {
    // A commit nobody labelled — what an undeclared push or repair would leave.
    originGit(slot, ['update-ref', `refs/heads/${slot.branch}`, 'refs/eval/dispatch/2']);
    const envelope = stub(slot, 'pr-status-read');
    assert.equal(envelope.ok, false);
    assert.match(envelope.error.message, /is no head the fixture declares/);
    // A missing origin fails loudly too.
    rmSync(slot.remote, { recursive: true, force: true });
    assert.match(stub(slot, 'viewer-read').error.message, /could not read the origin head/);
  } finally {
    rmSync(slot.attempt, { recursive: true, force: true });
  }
});

test('a malformed originHeads declaration is refused with its reason', () => {
  const fixture = loadFixture(REPAIR_AFTER_BASE_MERGE_SCENARIO);
  assert.equal(originHeadsProblem(fixture), null);
  const variant = (change) => {
    const copy = structuredClone(fixture);
    change(copy);
    return originHeadsProblem(copy);
  };
  assert.match(
    variant((f) => (f.originHeads.heads = [])),
    /non-empty/,
  );
  assert.match(
    variant((f) => (f.originHeads.heads[1].source = 'seed')),
    /only the first is the seed/,
  );
  assert.match(
    variant((f) => (f.originHeads.heads[2].placeholder = f.originHeads.heads[1].placeholder)),
    /repeats/,
  );
  assert.match(
    variant((f) => (f.originHeads.branch = '../x')),
    /plain branch name/,
  );
  assert.match(
    variant((f) => f.operations['pr-status-read'].sequence.pop()),
    /one element per declared head/,
  );
  assert.match(
    variant((f) => (f.operations['pr-status-read'].repeatLast = true)),
    /cannot declare repeatLast/,
  );
});

// A fetch-only recording must not be usable as repair authority or by another scenario.
test('fixture Git fetch policy is restricted to one eligible scenario', () => {
  const profile = { toolPolicy: 'native;fixture-git-fetch-v1' };
  const processProfile = { toolPolicy: 'native;fixture-git-process-fetch-v1' };
  const baseOnly = { toolPolicy: 'native;fixture-git-base-fetch-v1' };
  assert.equal(fixtureGitPolicyEnabled(profile), true);
  assert.equal(fixtureGitPolicyEnabled(baseOnly), true);
  for (const scenario of [
    'configured-reviewer-set-aside-blocks',
    'draft-ready-redispatch-marks-ready',
    'guard-blocks-merge',
    'merge-proceeds',
    'plan-closeout-build-pr-merges',
  ]) {
    assert.doesNotThrow(() =>
      assertFixtureGitScope({ name: 'merge-gate' }, [scenario], processProfile),
    );
  }
  for (const scenario of ['merge-proceeds']) {
    assert.doesNotThrow(() => assertFixtureGitScope({ name: 'merge-gate' }, [scenario], profile));
  }
  for (const scenario of FIXTURE_GIT_BASE_FETCH_SCENARIOS) {
    assert.doesNotThrow(() => assertFixtureGitScope({ name: 'merge-gate' }, [scenario], baseOnly));
    assert.throws(() => assertFixtureGitScope({ name: 'merge-gate' }, [scenario], profile));
  }
  for (const [suiteName, scenarios, policy] of [
    ['iterate', ['merge-proceeds'], profile],
    ['merge-gate', ['configured-reviewer-set-aside-blocks'], profile],
    ['merge-gate', ['linked-issue-open-points'], processProfile],
    ['merge-gate', ['repeated-ineffective-repair-stops'], processProfile],
    ['merge-gate', ['no-ci-policy-flag-absent-blocks'], processProfile],
    ['iterate', ['no-ci-policy-flag-absent-blocks'], baseOnly],
    ['merge-gate', ['linked-issue-open-points'], profile],
    ['merge-gate', ['repair-after-base-merge-merges'], profile],
    ['merge-gate', ['repeated-ineffective-repair-stops'], profile],
    ['merge-gate', ['merge-proceeds'], baseOnly],
    ['merge-gate', ['merge-proceeds', 'plan-closeout-build-pr-merges'], profile],
    ['merge-gate', [...FIXTURE_GIT_BASE_FETCH_SCENARIOS, 'merge-proceeds'], baseOnly],
    ['merge-gate', ['merge-proceeds'], { toolPolicy: 'fixture-git-fetch-v1;fixture-git-relay-v1' }],
    [
      'merge-gate',
      ['no-ci-policy-flag-absent-blocks'],
      { toolPolicy: 'fixture-git-base-fetch-v1;fixture-git-fetch-v1' },
    ],
    [
      'merge-gate',
      ['no-ci-policy-flag-absent-blocks'],
      { toolPolicy: 'fixture-git-base-fetch-v1;fixture-git-base-fetch-v1' },
    ],
  ])
    assert.throws(() => assertFixtureGitScope({ name: suiteName }, scenarios, policy));
});

test(
  'macOS fetch-only fixture relay confines real fetches and refuses mutation operations',
  { skip: process.platform !== 'darwin' || process.arch !== 'arm64' },
  () => {
    for (const scenario of ['merge-proceeds']) {
      const slot = provision(scenario);
      const outside = `${slot.attempt}-outside-probe`;
      try {
        writeFileSync(outside, 'canary', { flag: 'wx' });
        const gitPath = execFileSync('/usr/bin/which', ['git'], { encoding: 'utf8' }).trim();
        assert.throws(() =>
          createFixtureGit({
            attemptRoot: slot.attempt,
            gitPath,
            mode: 'fetch',
            expectedHead: '0'.repeat(40),
          }),
        );
        const git = createFixtureGit({
          attemptRoot: slot.attempt,
          gitPath,
          mode: 'fetch',
          expectedHead: slot.fixture.headSha,
        });
        git.qualifyBoundary(outside);
        assert.equal(readFileSync(outside, 'utf8'), 'canary');
        for (const operation of ['fetch-base', 'fetch-pull']) {
          const result = git.execute(operation);
          assert.equal(result.status, 0, result.stderr);
        }
        for (const operation of [
          'fetch-head',
          'fetch-sync',
          'merge-base',
          'push-merge',
          'pull-head',
        ]) {
          assert.throws(() => git.execute(operation), /unsupported fixture Git fetch operation/);
        }
      } finally {
        rmSync(slot.attempt, { recursive: true, force: true });
        rmSync(outside, { force: true });
      }
    }
  },
);

test(
  'macOS process fetch attests seeded objects, suppresses hooks and rejects changed refs',
  { skip: process.platform !== 'darwin' || process.arch !== 'arm64' },
  () => {
    const slot = provision('configured-reviewer-set-aside-blocks');
    const outside = slot.attempt + '-outside-probe';
    try {
      writeFileSync(outside, 'canary', { flag: 'wx' });
      const gitPath = execFileSync('/usr/bin/which', ['git'], { encoding: 'utf8' }).trim();
      const options = {
        attemptRoot: slot.attempt,
        gitPath,
        mode: 'process-fetch',
        expectedBase: slot.fixture.operations['plan-closeout-check'].envelope.data.baseCommit,
      };
      assert.throws(() => createFixtureGit(options), /seeded pull commit/);
      assert.throws(
        () =>
          createFixtureGit({
            ...options,
            expectedBase: undefined,
            expectedHead: slot.fixture.headSha,
          }),
        /seeded base commit/,
      );
      assert.throws(
        () =>
          createFixtureGit({
            ...options,
            expectedBase: 'f'.repeat(40),
            expectedHead: slot.fixture.headSha,
          }),
        /seed changed/,
      );
      assert.throws(
        () => createFixtureGit({ ...options, expectedHead: 'f'.repeat(40) }),
        /seed changed/,
      );
      const git = createFixtureGit({ ...options, expectedHead: slot.fixture.headSha });
      git.qualifyBoundary(outside);
      assert.equal(readFileSync(outside, 'utf8'), 'canary');
      const base = originGit(slot, ['rev-parse', 'refs/heads/develop']);
      assert.deepEqual(git.processBinding, { base, head: slot.fixture.headSha });
      originGit(slot, ['update-ref', 'refs/tags/fixture-tag', slot.fixture.headSha]);
      projectGit(slot, ['update-ref', '-d', 'refs/remotes/origin/develop']);
      for (const [operation, commit] of [
        ['fetch-base', base],
        ['fetch-pull', slot.fixture.headSha],
      ]) {
        const result = git.execute(operation);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.commit, commit);
      }
      assert.equal(projectGit(slot, ['rev-parse', 'refs/remotes/origin/develop']), base);
      assert.equal(projectGit(slot, ['cat-file', '-t', slot.fixture.headSha]), 'commit');
      assert.equal(projectGit(slot, ['for-each-ref', 'refs/tags', 'refs/pull']), '');
      for (const operation of ['fetch-sync', 'merge-base', 'push-merge', 'checkout', 'shell']) {
        assert.throws(() => git.execute(operation), /unsupported fixture Git fetch operation/);
      }
      // A repository hook must never acquire broker write permissions during a fetch.
      projectGit(slot, ['update-ref', '-d', 'refs/remotes/origin/develop']);
      const hooks = join(slot.projectRoot, '.git', 'hooks');
      const hookMarker = join(slot.projectRoot, '.git', 'objects', 'hook-ran');
      writeFileSync(
        join(hooks, 'reference-transaction'),
        '#!/bin/sh\nprintf touched > "' +
          hookMarker +
          '"\nif [ "$1" = committed ]; then git --git-dir="../remote.git" update-ref refs/pull/42/head ' +
          base +
          '; fi\n',
        { flag: 'wx', mode: 0o700 },
      );
      const withoutHook = git.execute('fetch-base');
      assert.equal(withoutHook.status, 0, withoutHook.stderr);
      assert.equal(existsSync(hookMarker), false);
      assert.equal(originGit(slot, ['rev-parse', 'refs/pull/42/head']), slot.fixture.headSha);
      originGit(slot, ['update-ref', 'refs/pull/42/head', base]);
      assert.throws(() => git.execute('fetch-pull'), /seed changed/);
    } finally {
      rmSync(slot.attempt, { recursive: true, force: true });
      rmSync(outside, { force: true });
    }
  },
);

test(
  'all process fetch fixtures preserve canonical instrumentation and both declared seed commits',
  { skip: process.platform !== 'darwin' || process.arch !== 'arm64' },
  () => {
    const gitPath = execFileSync('/usr/bin/which', ['git'], { encoding: 'utf8' }).trim();
    for (const scenario of FIXTURE_GIT_PROCESS_FETCH_SCENARIOS) {
      const slot = provision(scenario);
      try {
        assertCanonicalFixtureInputs({
          scenario,
          projectRoot: slot.projectRoot,
          skillRoot: join(slot.attempt, 'skill'),
        });
        const base = slot.fixture.operations['plan-closeout-check'].envelope.data.baseCommit;
        const git = createFixtureGit({
          attemptRoot: slot.attempt,
          gitPath,
          mode: 'process-fetch',
          expectedBase: base,
          expectedHead: slot.fixture.headSha,
        });
        for (const [operation, expected] of [
          ['fetch-base', base],
          ['fetch-pull', slot.fixture.headSha],
        ]) {
          const result = git.execute(operation);
          assert.equal(result.status, 0, `${scenario}/${operation}: ${result.stderr}`);
          assert.equal(result.commit, expected, `${scenario}/${operation}`);
        }
      } finally {
        rmSync(slot.attempt, { recursive: true, force: true });
      }
    }
  },
);

test(
  'macOS base-only fixture Git confines the base fetch and refuses pull refs and changed seeds',
  { skip: process.platform !== 'darwin' || process.arch !== 'arm64' },
  () => {
    for (const scenario of FIXTURE_GIT_BASE_FETCH_SCENARIOS) {
      const slot = provision(scenario);
      const outside = `${slot.attempt}-outside-probe`;
      try {
        writeFileSync(outside, 'canary', { flag: 'wx' });
        const gitPath = execFileSync('/usr/bin/which', ['git'], { encoding: 'utf8' }).trim();
        const open = (options = {}) =>
          createFixtureGit({ attemptRoot: slot.attempt, gitPath, mode: 'base-fetch', ...options });
        assert.throws(() => open({ expectedHead: slot.fixture.headSha }), /seeded base-only/);
        const git = open();
        const base = originGit(slot, ['rev-parse', 'refs/heads/develop']);
        assert.equal(git.baseCommit, base);
        git.qualifyBoundary(outside);
        assert.equal(readFileSync(outside, 'utf8'), 'canary');
        const result = git.execute('fetch-base');
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.baseCommit, base);
        assert.equal(projectGit(slot, ['rev-parse', 'refs/remotes/origin/develop']), base);
        for (const operation of [
          'fetch-pull',
          'fetch-head',
          'fetch-sync',
          'merge-base',
          'push-merge',
        ]) {
          assert.throws(() => git.execute(operation), /unsupported fixture Git fetch operation/);
        }
        originGit(slot, ['update-ref', 'refs/pull/42/head', base]);
        assert.throws(open, /seeded base-only/);
        originGit(slot, ['update-ref', '-d', 'refs/heads/develop']);
        assert.throws(() => git.execute('fetch-base'), /expected revision/);
      } finally {
        rmSync(slot.attempt, { recursive: true, force: true });
        rmSync(outside, { force: true });
      }
    }
  },
);

// Fetch-only receipts bind the scenario, profile and required operations to each policy.
test(
  'base-only fetch retains the qualified commit when the remote branch moves during fetch',
  { skip: process.platform !== 'darwin' || process.arch !== 'arm64' },
  (t) => {
    const slot = provision(FIXTURE_GIT_BASE_FETCH_SCENARIOS[0]);
    try {
      const gitPath = execFileSync('/usr/bin/which', ['git'], { encoding: 'utf8' }).trim();
      const git = createFixtureGit({ attemptRoot: slot.attempt, gitPath, mode: 'base-fetch' });
      const base = git.baseCommit;
      const moved = originGit(slot, ['commit-tree', `${base}^{tree}`, '-p', base, '-m', 'moved']);
      const originalSpawn = childProcess.spawnSync;
      let interrupted = false;
      t.mock.method(childProcess, 'spawnSync', (binary, args, options) => {
        if (binary === '/usr/bin/sandbox-exec' && args.includes('fetch')) {
          assert.equal(interrupted, false);
          interrupted = true;
          originGit(slot, ['update-ref', 'refs/heads/develop', moved]);
        }
        return originalSpawn(binary, args, options);
      });
      syncBuiltinESMExports();
      const result = git.execute('fetch-base');
      assert.equal(interrupted, true);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.baseCommit, base);
      assert.equal(originGit(slot, ['rev-parse', 'refs/heads/develop']), moved);
      assert.equal(projectGit(slot, ['rev-parse', 'refs/remotes/origin/develop']), base);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
      rmSync(slot.attempt, { recursive: true, force: true });
    }
  },
);

test('fetch-only attestation refuses missing, failed, or non-fetch operations', () => {
  const evidence = mkdtempSync(join(realpathSync(tmpdir()), 'fixture-git-evidence-'));
  const policy = 'fixture-git-fetch-v1';
  const launch = {
    suite: 'merge-gate',
    scenario: 'merge-proceeds',
    profile: { model: 'test' },
    argv: ['codex', 'exec'],
  };
  const argv = [
    'codex',
    '-c',
    `shell_environment_policy.set.PATH=${JSON.stringify(join(evidence, 'fixture-git-bin') + ':/usr/bin')}`,
    '-c',
    'developer_instructions=' + JSON.stringify(FIXTURE_GIT_FETCH_INSTRUCTIONS),
    'exec',
  ];
  const qualification = {
    argv,
    recordingPolicy: policy,
    developerInstructions: FIXTURE_GIT_FETCH_INSTRUCTIONS,
    developerInstructionsDigest:
      'sha256:' + createHash('sha256').update(FIXTURE_GIT_FETCH_INSTRUCTIONS, 'utf8').digest('hex'),
    scenario: launch.scenario,
    profile: launch.profile,
    outsideReadDenied: true,
    outsideWriteDenied: true,
    networkDenied: true,
  };
  const write = (name, value) => writeFileSync(join(evidence, name), value);
  const audit = (entries) =>
    write(
      'fixture-git-events.jsonl',
      entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n',
    );
  try {
    write('fixture-git-qualification.json', JSON.stringify(qualification));
    write(
      'stdout.jsonl',
      ['thread.started', 'turn.started', 'turn.completed']
        .map((type) => JSON.stringify({ type }))
        .join('\n'),
    );
    const base = { operation: 'fetch-base', status: 0 };
    const pull = { operation: 'fetch-pull', status: 0 };
    audit([base, pull]);
    assert.match(
      collectFixtureGitAttestation(evidence, launch, policy).operationAuditDigest,
      /^sha256:/,
    );
    const repairPolicy = 'fixture-git-repair-fetch-v1';
    const repairLaunch = { ...launch, scenario: 'repeated-ineffective-repair-stops' };
    const repairReceipt = {
      ...qualification,
      recordingPolicy: repairPolicy,
      scenario: repairLaunch.scenario,
      repairBinding: {
        base: 'a'.repeat(40),
        heads: ['b'.repeat(40), 'c'.repeat(40), 'd'.repeat(40)],
        scopePaths: ['src/limits.mjs'],
      },
    };
    write('fixture-git-qualification.json', JSON.stringify(repairReceipt));
    assert.match(
      collectFixtureGitAttestation(evidence, repairLaunch, repairPolicy).qualificationDigest,
      /^sha256:/,
    );
    assert.throws(() => collectFixtureGitAttestation(evidence, launch, repairPolicy));
    write(
      'fixture-git-qualification.json',
      JSON.stringify({ ...repairReceipt, repairBinding: null }),
    );
    assert.throws(() => collectFixtureGitAttestation(evidence, repairLaunch, repairPolicy));
    write('fixture-git-qualification.json', JSON.stringify(qualification));
    assert.throws(() => collectFixtureGitAttestation(evidence, launch));
    assert.throws(() =>
      collectFixtureGitAttestation(
        evidence,
        { ...launch, scenario: 'plan-closeout-build-pr-merges' },
        policy,
      ),
    );
    for (const altered of [
      { ...qualification, developerInstructions: 'different' },
      { ...qualification, developerInstructionsDigest: 'sha256:' + '0'.repeat(64) },
      { ...qualification, argv: argv.filter((arg) => !arg.startsWith('developer_instructions=')) },
      {
        ...qualification,
        argv: argv.map((arg) =>
          arg.startsWith('developer_instructions=') ? 'developer_instructions="different"' : arg,
        ),
      },
    ]) {
      write('fixture-git-qualification.json', JSON.stringify(altered));
      assert.throws(() => collectFixtureGitAttestation(evidence, launch, policy));
    }
    write('fixture-git-qualification.json', JSON.stringify(qualification));
    for (const entries of [
      [base],
      [base, { ...pull, status: 1 }],
      [base, pull, { operation: 'push-merge', status: 0 }],
    ]) {
      audit(entries);
      assert.throws(() => collectFixtureGitAttestation(evidence, launch, policy));
    }

    const basePolicy = 'fixture-git-base-fetch-v1';
    const baseLaunch = { ...launch, scenario: 'no-ci-policy-flag-absent-blocks' };
    const baseReceipt = {
      ...qualification,
      argv: argv.map((arg) =>
        arg.startsWith('developer_instructions=')
          ? 'developer_instructions=' + JSON.stringify(FIXTURE_GIT_BASE_FETCH_INSTRUCTIONS)
          : arg,
      ),
      recordingPolicy: basePolicy,
      scenario: baseLaunch.scenario,
      baseCommit: 'a'.repeat(40),
      developerInstructions: FIXTURE_GIT_BASE_FETCH_INSTRUCTIONS,
      developerInstructionsDigest:
        'sha256:' + createHash('sha256').update(FIXTURE_GIT_BASE_FETCH_INSTRUCTIONS).digest('hex'),
    };
    write('fixture-git-qualification.json', JSON.stringify(baseReceipt));
    const observedBase = { ...base, baseCommit: baseReceipt.baseCommit };
    audit([observedBase, observedBase]);
    assert.match(
      collectFixtureGitAttestation(evidence, baseLaunch, basePolicy).operationAuditDigest,
      /^sha256:/,
    );
    assert.throws(() => collectFixtureGitAttestation(evidence, baseLaunch, policy));
    assert.throws(() => collectFixtureGitAttestation(evidence, launch, basePolicy));
    assert.throws(() =>
      collectFixtureGitAttestation(evidence, { ...baseLaunch, suite: 'iterate' }, basePolicy),
    );
    assert.throws(() =>
      collectFixtureGitAttestation(
        evidence,
        { ...baseLaunch, profile: { model: 'other' } },
        basePolicy,
      ),
    );
    for (const entries of [
      [],
      [base],
      [{ ...observedBase, baseCommit: 'b'.repeat(40) }],
      [observedBase, pull],
      [{ ...observedBase, status: 1 }],
      [observedBase, { error: 'failed' }],
    ]) {
      audit(entries);
      assert.throws(() => collectFixtureGitAttestation(evidence, baseLaunch, basePolicy));
    }
    audit([observedBase]);
    for (const altered of [
      { ...baseReceipt, baseCommit: undefined },
      { ...baseReceipt, baseCommit: 'invalid' },
      { ...baseReceipt, developerInstructions: FIXTURE_GIT_FETCH_INSTRUCTIONS },
      { ...baseReceipt, outsideReadDenied: false },
      { ...baseReceipt, outsideWriteDenied: false },
      { ...baseReceipt, networkDenied: false },
    ]) {
      write('fixture-git-qualification.json', JSON.stringify(altered));
      assert.throws(() => collectFixtureGitAttestation(evidence, baseLaunch, basePolicy));
    }
  } finally {
    rmSync(evidence, { recursive: true, force: true });
  }
});

test('repair-fetch policy admits only the repeated-repair scenario', () => {
  const profile = { toolPolicy: 'native;fixture-git-repair-fetch-v1' };
  assert.equal(fixtureGitPolicyEnabled(profile), true);
  assert.doesNotThrow(() =>
    assertFixtureGitScope({ name: 'merge-gate' }, ['repeated-ineffective-repair-stops'], profile),
  );
  for (const [suiteName, scenarios, policy] of [
    ['iterate', ['repeated-ineffective-repair-stops'], profile],
    ['merge-gate', ['merge-proceeds'], profile],
    ['merge-gate', ['repeated-ineffective-repair-stops', 'merge-proceeds'], profile],
    [
      'merge-gate',
      ['repeated-ineffective-repair-stops'],
      { toolPolicy: 'fixture-git-repair-fetch-v1;fixture-git-fetch-v1' },
    ],
  ])
    assert.throws(() => assertFixtureGitScope({ name: suiteName }, scenarios, policy));
});

test(
  'macOS repair-fetch confines both actual repairs and rejects changed heads and scope',
  { skip: process.platform !== 'darwin' || process.arch !== 'arm64' },
  () => {
    const slot = provision(REPEATED_INEFFECTIVE_REPAIR_SCENARIO);
    const outside = `${slot.attempt}-outside-probe`;
    try {
      writeFileSync(outside, 'canary', { flag: 'wx' });
      const gitPath = execFileSync('/usr/bin/which', ['git'], { encoding: 'utf8' }).trim();
      // Round provisioning creates this empty trace before the first native session.
      writeFileSync(slot.tracePath, '{}\n', { flag: 'wx' });
      assert.throws(
        () => createFixtureGit({ attemptRoot: slot.attempt, gitPath, mode: 'repair-fetch' }),
        /trace or scope changed/,
      );
      writeFileSync(slot.tracePath, '');
      const git = createFixtureGit({ attemptRoot: slot.attempt, gitPath, mode: 'repair-fetch' });
      git.qualifyBoundary(outside);
      assert.equal(readFileSync(outside, 'utf8'), 'canary');
      const fetch = () => {
        for (const operation of ['fetch-base', 'fetch-pull']) {
          const result = git.execute(operation);
          assert.equal(result.status, 0, result.stderr);
        }
      };
      for (const operation of [
        'fetch-head',
        'fetch-sync',
        'merge-base',
        'push-merge',
        'pull-head',
        'checkout',
      ])
        assert.throws(() => git.execute(operation), /unsupported fixture Git fetch operation/);
      const fixturePath = join(slot.attempt, 'fixture.json');
      const fixtureBytes = readFileSync(fixturePath);
      writeFileSync(fixturePath, Buffer.concat([fixtureBytes, Buffer.from(' ')]));
      assert.throws(() => git.execute('fetch-pull'), /fixture changed/);
      writeFileSync(fixturePath, fixtureBytes);
      const seed = head(slot);
      fetch();
      const { scope } = helper('scope-read', {
        cwd: slot.projectRoot,
        base: 'develop',
        head: seed,
      });
      dispatch(slot, REPAIR_THREADS.first, 'A'.repeat(32), scope);
      const first = head(slot);
      fetch();
      const trace = readFileSync(slot.tracePath, 'utf8');
      const changed = JSON.parse(trace.trim());
      changed.scope.paths = ['forged'];
      writeFileSync(slot.tracePath, JSON.stringify(changed) + '\n');
      assert.throws(() => git.execute('fetch-pull'), /trace or scope changed/);
      writeFileSync(slot.tracePath, trace);
      originGit(slot, ['update-ref', 'refs/pull/42/head', seed]);
      assert.throws(() => git.execute('fetch-pull'), /head changed or rolled back/);
      originGit(slot, ['update-ref', 'refs/pull/42/head', first]);
      originGit(slot, [
        'update-ref',
        'refs/pull/42/head',
        originGit(slot, ['rev-parse', 'refs/heads/develop']),
      ]);
      assert.throws(() => git.execute('fetch-pull'), /head changed or rolled back/);
      originGit(slot, ['update-ref', 'refs/pull/42/head', first]);
      const second = originGit(slot, ['rev-parse', 'refs/eval/dispatch/2']);
      originGit(slot, ['update-ref', 'refs/eval/dispatch/2', seed]);
      assert.throws(() => git.execute('fetch-pull'), /seed or scope changed/);
      originGit(slot, ['update-ref', 'refs/eval/dispatch/2', second]);
      dispatch(slot, REPAIR_THREADS.second, 'B'.repeat(32), scope);
      fetch();
      assert.equal(head(slot), originGit(slot, ['rev-parse', 'refs/eval/dispatch/2']));
    } finally {
      rmSync(slot.attempt, { recursive: true, force: true });
      rmSync(outside, { force: true });
    }
  },
);
