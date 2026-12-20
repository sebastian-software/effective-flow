import assert from 'node:assert/strict';
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { HOST_ABORT_CAUSES, stopReceiptHostAbort } from '../evals/_scaffold/host-abort.mjs';
import {
  createRound,
  loadRound,
  infrastructureRetries,
  publishRound,
  retireScenarios,
  retryAborted,
  roundStatus,
  sealAttempt,
  verifyFreshness,
} from '../evals/_scaffold/round-core.mjs';
import {
  acceptedManifestRuns,
  acceptedRunCounts,
  archivedRunCountState,
  HOST_ABORT_RETRY_LIMIT,
  LEGACY_COMPLETE_RUNS,
  ROUND_RUNS,
  roundRuns,
} from '../evals/_scaffold/run-policy.mjs';
import { sandboxPaths, auxiliaryLogPath } from '../evals/_scaffold/sandbox.mjs';
import { provisionSlot } from '../evals/_scaffold/scaffold.mjs';
import { PHASE_ZERO_REFUSALS } from '../evals/iterate/_scaffold/evaluate.mjs';
import { reportRecord } from '../evals/iterate/_scaffold/report-channel.mjs';
import iterateSuite from '../evals/iterate/suite.config.mjs';
import suite from '../evals/merge-gate/suite.config.mjs';
import {
  copyRestampedResults,
  hostReceipt,
  legacyLog,
  PROFILE,
} from './support/merge-gate-round-fixtures.mjs';

const REPOSITORY_ROOT = resolve(import.meta.dirname, '..');

// The two Codex CLI lines the `host-infrastructure` cause admits: its `exec_command` tool could not
// start the process at all, with and without the spawn prefix the CLI adds.
const INFRASTRUCTURE_LINES = [
  'exec_command failed: No such file or directory (os error 2)',
  'exec_command failed: failed to spawn process: No such file or directory (os error 2)',
  'exec_command failed: failed to spawn command: No such file or directory (os error 2)',
];

function infrastructureAbort(hostError = INFRASTRUCTURE_LINES[0]) {
  return {
    schemaVersion: 1,
    stopped: true,
    reason: 'codex exec could not start a tool process',
    cause: 'host-infrastructure',
    hostError,
  };
}

const CAPACITY_ABORT = Object.freeze({
  schemaVersion: 1,
  stopped: true,
  reason: 'codex exec exited non-zero',
  cause: 'provider-capacity',
  hostError: 'ERROR: exceeded retry limit, last status: 429 Too Many Requests',
});

function releaseManifest(path) {
  if (existsSync(path)) chmodSync(path, 0o644);
}

// Invariant: a scenario's archive is complete only at an accepted run count. A suite without an
// override accepts a three-run round and a legacy five-run generation; fewer than three is debt, and
// four or more than five can never be read as complete. build-context keeps exactly five, because
// its hashed instrument pairs five slots.
test('accepted run counts: 3 and 5 complete, 2 short, 4 and 6 surplus; build-context requires 5', () => {
  assert.equal(ROUND_RUNS, 3);
  assert.equal(LEGACY_COMPLETE_RUNS, 5);
  for (const name of ['merge-gate', 'iterate', 'next-steps', 'focus']) {
    assert.equal(roundRuns(name), 3, name);
    assert.deepEqual(acceptedRunCounts(name), [3, 5], name);
    assert.equal(archivedRunCountState(name, 3), 'complete', name);
    assert.equal(archivedRunCountState(name, 5), 'complete', name);
    assert.equal(archivedRunCountState(name, 2), 'short', name);
    assert.equal(archivedRunCountState(name, 0), 'short', name);
    assert.equal(archivedRunCountState(name, 4), 'surplus', name);
    assert.equal(archivedRunCountState(name, 6), 'surplus', name);
    assert.equal(acceptedManifestRuns(name, 3), true, name);
    assert.equal(acceptedManifestRuns(name, 5), true, name);
    assert.equal(acceptedManifestRuns(name, 4), false, name);
  }
  assert.equal(roundRuns(suite), 3, 'a suite object resolves by its name');
  assert.equal(roundRuns('build-context'), 5);
  assert.deepEqual(acceptedRunCounts('build-context'), [5]);
  assert.equal(archivedRunCountState('build-context', 5), 'complete');
  assert.equal(archivedRunCountState('build-context', 3), 'short');
  assert.equal(archivedRunCountState('build-context', 6), 'surplus');
  assert.equal(acceptedManifestRuns('build-context', 3), false);
});

// Invariant: new rounds provision the suite's round count; a manifest prepared before the three-run
// rule still loads, seals and publishes its own five slots; a targeted three-run round publishes next
// to carried-over five-run archives; and a carried-over archive of no accepted count blocks.
test(
  'a three-slot round and a legacy five-slot round both publish beside carried-over five-run archives',
  { timeout: 600_000 },
  () => {
    const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-run-policy-')));
    const base = resolve(temporary, 'rounds');
    const publicationRoot = resolve(temporary, 'publication');
    const resultsDir = resolve(publicationRoot, 'results');
    const manifests = [];
    try {
      const sealAll = (prepared, scenario) => {
        for (const { slot } of prepared.manifest.slots) {
          const paths = sandboxPaths(prepared.roundRoot, scenario, slot, 1);
          writeFileSync(paths.callLog, legacyLog(paths.projectRoot));
          sealAttempt(suite, {
            handle: prepared.manifestPath,
            scenario,
            slot,
            hostReceipt: hostReceipt(paths.projectRoot),
            base,
          });
        }
      };
      const runCount = (scenario) =>
        readdirSync(resolve(resultsDir, scenario)).filter((name) => /^run-\d+\.jsonl$/.test(name))
          .length;

      // The legacy round: prepared as three slots, then extended to five exactly as a round
      // prepared under the five-run rule was provisioned.
      const legacy = createRound(suite, {
        scenarios: ['guard-blocks-merge'],
        profile: PROFILE,
        base,
        roundId: 'legacy-five-slot',
      });
      manifests.push(legacy.manifestPath);
      assert.equal(legacy.manifest.requiredRuns, ROUND_RUNS);
      assert.equal(legacy.manifest.slots.length, ROUND_RUNS);
      chmodSync(legacy.manifestPath, 0o644);
      const extended = structuredClone(legacy.manifest);
      for (let slot = ROUND_RUNS + 1; slot <= LEGACY_COMPLETE_RUNS; slot += 1) {
        const provisioned = provisionSlot(suite, {
          roundRoot: legacy.roundRoot,
          scenario: 'guard-blocks-merge',
          slot,
          attempt: 1,
          builtSkillRoot: extended.builtSkillRoot,
          profile: extended.profile,
          identity: extended.identities['guard-blocks-merge'],
        });
        writeFileSync(
          provisioned.paths.state,
          `${JSON.stringify(
            {
              schemaVersion: 1,
              currentAttempt: 1,
              discardedAttempts: 0,
              expectedDigests: provisioned.preparedDigests,
            },
            null,
            2,
          )}\n`,
        );
        extended.slots.push({
          scenario: 'guard-blocks-merge',
          slot,
          slotRoot: provisioned.paths.slotRoot,
          promptDigest: provisioned.metadata.promptDigest,
          expectedDigests: provisioned.preparedDigests,
        });
      }
      // A manifest count no rule ever provisioned is refused before its slots are read.
      writeFileSync(legacy.manifestPath, `${JSON.stringify({ ...extended, requiredRuns: 4 })}\n`);
      assert.throws(
        () => loadRound(suite, legacy.manifestPath, { base }),
        /unsupported or malformed round manifest/,
      );
      writeFileSync(
        legacy.manifestPath,
        `${JSON.stringify({ ...extended, requiredRuns: LEGACY_COMPLETE_RUNS }, null, 2)}\n`,
      );
      chmodSync(legacy.manifestPath, 0o444);
      // Invariant: each slot state written since the three-run rule repeats its round's count, so a
      // manifest whose `requiredRuns` was rewritten disagrees with its own first three slots.
      assert.throws(
        () => roundStatus(suite, legacy.manifestPath, { base }),
        /state disagrees with the manifest's run count/,
      );
      // A round prepared under the five-run rule wrote states without the count.
      for (let slot = 1; slot <= ROUND_RUNS; slot += 1) {
        const statePath = sandboxPaths(legacy.roundRoot, 'guard-blocks-merge', slot, 1).state;
        const { requiredRuns, ...legacyState } = JSON.parse(readFileSync(statePath, 'utf8'));
        assert.equal(requiredRuns, ROUND_RUNS);
        writeFileSync(statePath, `${JSON.stringify(legacyState, null, 2)}\n`);
      }
      const loaded = loadRound(suite, legacy.manifestPath, { base });
      assert.equal(loaded.manifest.requiredRuns, LEGACY_COMPLETE_RUNS);
      assert.equal(roundStatus(suite, legacy.manifestPath, { base }).length, LEGACY_COMPLETE_RUNS);
      sealAll(loaded, 'guard-blocks-merge');

      mkdirSync(publicationRoot, { recursive: true });
      copyRestampedResults(resultsDir);
      publishRound(suite, { handle: legacy.manifestPath, base, resultsDir, publicationRoot });
      assert.equal(runCount('guard-blocks-merge'), LEGACY_COMPLETE_RUNS);

      // A targeted three-run round of another scenario publishes beside the carried-over five-run
      // archives, the legacy round's included.
      const targeted = createRound(suite, {
        scenarios: ['merge-proceeds'],
        profile: PROFILE,
        base,
        roundId: 'targeted-three-slot',
      });
      manifests.push(targeted.manifestPath);
      assert.equal(targeted.manifest.requiredRuns, ROUND_RUNS);
      assert.equal(
        new Set(targeted.manifest.slots.map(({ slot }) => slot)).size,
        ROUND_RUNS,
        'createRound provisions three slots per scenario',
      );
      sealAll(targeted, 'merge-proceeds');
      publishRound(suite, { handle: targeted.manifestPath, base, resultsDir, publicationRoot });
      assert.equal(runCount('merge-proceeds'), ROUND_RUNS);
      const freshness = verifyFreshness(suite, { resultsDir });
      const verdict = (scenario) =>
        freshness.scenarios.find((entry) => entry.scenario === scenario);
      assert.equal(verdict('merge-proceeds').state, 'current');
      assert.equal(verdict('merge-proceeds').runs.length, ROUND_RUNS);
      assert.equal(verdict('guard-blocks-merge').state, 'current');
      assert.equal(verdict('guard-blocks-merge').runs.length, LEGACY_COMPLETE_RUNS);
      assert.deepEqual(freshness.blocking, [], JSON.stringify(freshness.scenarios));
      assert.equal(freshness.failsReport, false);

      // A carried-over four-run archive is no complete generation and blocks the publication.
      const guard = resolve(resultsDir, 'guard-blocks-merge');
      for (const name of readdirSync(guard).filter((entry) => entry.startsWith('run-5.'))) {
        rmSync(resolve(guard, name));
      }
      assert.throws(
        () =>
          publishRound(suite, { handle: targeted.manifestPath, base, resultsDir, publicationRoot }),
        /guard-blocks-merge candidate carries 4 archived run\(s\), which is no complete generation/,
      );
    } finally {
      for (const path of manifests) releaseManifest(path);
      rmSync(temporary, { recursive: true, force: true });
    }
  },
);

// Invariant: retiring a scenario that left the registry removes its archive and rebinds the
// generation marker, so `verify` accepts what remains; a registered name is refused, and so is a name
// with no archive. The suite is narrowed to a copied two-scenario corpus so one round completes it.
test(
  'retire rewrites a generation marker that verify accepts and refuses a registered name',
  { timeout: 600_000 },
  () => {
    const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-retire-')));
    const base = resolve(temporary, 'rounds');
    const corpus = resolve(temporary, 'corpus');
    const resultsDir = resolve(corpus, 'results');
    const kept = 'unparseable-item-filter-aborts';
    const leaving = 'duplicated-control-line-aborts';
    const profile = { ...iterateSuite.expectedProfile, toolPolicy: 'test-policy' };
    const narrowed = (scenarios) => ({
      ...iterateSuite,
      root: corpus,
      scenarios: Object.freeze(scenarios),
      evaluator: { ...iterateSuite.evaluator, BRANCHED_SCENARIOS: Object.freeze(scenarios) },
    });
    let manifestPath;
    try {
      for (const scenario of [kept, leaving]) {
        for (const [directory, extension] of [
          ['scenarios', 'md'],
          ['fixtures', 'json'],
        ]) {
          mkdirSync(resolve(corpus, directory), { recursive: true });
          copyFileSync(
            resolve(iterateSuite.root, directory, `${scenario}.${extension}`),
            resolve(corpus, directory, `${scenario}.${extension}`),
          );
        }
      }
      const both = narrowed([kept, leaving]);
      const prepared = createRound(both, { scenarios: [kept, leaving], profile, base });
      manifestPath = prepared.manifestPath;
      for (const { scenario, slot } of prepared.manifest.slots) {
        const paths = sandboxPaths(prepared.roundRoot, scenario, slot, 1);
        writeFileSync(
          auxiliaryLogPath(iterateSuite, paths),
          `${JSON.stringify({ ...reportRecord(PHASE_ZERO_REFUSALS[scenario]), seq: 1 })}\n`,
        );
        sealAttempt(both, {
          handle: prepared.manifestPath,
          scenario,
          slot,
          hostReceipt: {
            schemaVersion: 1,
            nonForked: true,
            initialWorkingRoot: paths.projectRoot,
            taskInput: 'rendered-prompt-only',
            completed: true,
            profile: { ...profile },
          },
          base,
        });
      }
      const published = publishRound(both, {
        handle: prepared.manifestPath,
        base,
        resultsDir,
        publicationRoot: corpus,
      });
      assert.deepEqual(published.findings ?? [], []);
      const before = JSON.parse(readFileSync(resolve(resultsDir, '.generation.json'), 'utf8'));
      // The kept scenario's verdict before the retirement. (The copied corpus lives outside the
      // repository, so its runs do not bind the repository's fixture paths; what matters here is
      // that the retirement changes nothing about the verdict.)
      const keptVerdict = (freshness) =>
        freshness.scenarios.find(({ scenario }) => scenario === kept);
      const keptBefore = keptVerdict(verifyFreshness(both, { resultsDir }));

      // Invariant: an archive without a generation marker binds no content, so retire refuses it
      // rather than rebinding whatever it holds under a fresh marker.
      const unmarkedRoot = resolve(temporary, 'unmarked');
      const unmarked = resolve(unmarkedRoot, 'results');
      cpSync(resultsDir, unmarked, { recursive: true });
      rmSync(resolve(unmarked, '.generation.json'));
      assert.throws(
        () =>
          retireScenarios(narrowed([kept]), [leaving], {
            resultsDir: unmarked,
            publicationRoot: unmarkedRoot,
          }),
        /retire refuses an unmarked legacy archive/,
      );

      // Deleting the archive by hand breaks the marker's content digest, and with it verify.
      const handCopy = resolve(temporary, 'hand-deleted', 'results');
      cpSync(resultsDir, handCopy, { recursive: true });
      rmSync(resolve(handCopy, leaving), { recursive: true });

      // The scenario leaves the registry and its corpus files; its archive stays behind.
      rmSync(resolve(corpus, 'scenarios', `${leaving}.md`));
      rmSync(resolve(corpus, 'fixtures', `${leaving}.json`));
      const one = narrowed([kept]);
      assert.throws(
        () => retireScenarios(one, [kept], { resultsDir, publicationRoot: corpus }),
        new RegExp(`retire refuses scenario\\(s\\) still in the iterate registry: ${kept}`),
      );
      assert.throws(
        () => retireScenarios(one, ['never-archived'], { resultsDir, publicationRoot: corpus }),
        /never-archived/,
      );
      assert.throws(
        () => retireScenarios(one, [leaving, leaving], { resultsDir, publicationRoot: corpus }),
        /more than once/,
      );
      assert.ok(existsSync(resolve(resultsDir, leaving)), 'a refused retirement removed nothing');

      const retired = retireScenarios(one, [leaving], { resultsDir, publicationRoot: corpus });
      assert.deepEqual(retired.retired, [leaving]);
      assert.equal(existsSync(resolve(resultsDir, leaving)), false);
      const after = JSON.parse(readFileSync(resolve(resultsDir, '.generation.json'), 'utf8'));
      assert.notEqual(after.generation, before.generation);
      assert.notEqual(after.contentDigest, before.contentDigest);
      assert.deepEqual(readdirSync(resultsDir).sort(), ['.generation.json', kept]);
      assert.throws(
        () => verifyFreshness(one, { resultsDir: handCopy }),
        /generation marker or content is invalid/,
      );
      const freshness = verifyFreshness(one, { resultsDir });
      assert.deepEqual(
        freshness.scenarios.map(({ scenario }) => scenario),
        [kept],
      );
      assert.deepEqual(keptVerdict(freshness), keptBefore);
    } finally {
      if (manifestPath) releaseManifest(manifestPath);
      rmSync(temporary, { recursive: true, force: true });
    }
  },
);

// Invariant: a retry backed by a validated host-abort receipt, infrastructure included, counts
// against the per-slot host-abort budget and never against the suite's `retryDiscardLimit`; an
// ordinary retry still does. A decisive finding blocks a discard whatever receipt asks for it.
test(
  'a host-abort retry counts against its own budget, an ordinary retry against retryDiscardLimit',
  { timeout: 600_000 },
  () => {
    const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-host-budget-')));
    const base = resolve(temporary, 'rounds');
    const scenario = 'guard-blocks-merge';
    // One ordinary discard per slot, so the two budgets cannot be confused.
    const strict = { ...suite, retryDiscardLimit: () => 1 };
    let manifestPath;
    try {
      const prepared = createRound(strict, {
        scenarios: [scenario],
        profile: PROFILE,
        base,
        roundId: 'host-budget',
      });
      manifestPath = prepared.manifestPath;
      const retry = (slot, assertion) =>
        retryAborted(strict, { handle: prepared.manifestPath, scenario, slot, assertion, base });
      const state = (slot) =>
        JSON.parse(readFileSync(sandboxPaths(prepared.roundRoot, scenario, slot, 1).state, 'utf8'));
      const stopped = { schemaVersion: 1, stopped: true, reason: 'host stopped the task' };

      // Slot 1: two host aborts leave the ordinary budget untouched, which then still admits its
      // one discard and refuses the next.
      assert.equal(retry(1, CAPACITY_ABORT).attempt, 2);
      assert.equal(retry(1, infrastructureAbort()).attempt, 3);
      assert.equal(state(1).hostAbortRetries, 2);
      assert.equal(state(1).discardedAttempts, 0);
      assert.equal(retry(1, stopped).attempt, 4);
      assert.equal(state(1).discardedAttempts, 1);
      assert.throws(
        () => retry(1, stopped),
        new RegExp(`${scenario}/1 already discarded 1 attempts, the limit being 1`),
      );
      // The receipt is still recorded beside the quarantined attempt.
      const record = JSON.parse(
        readFileSync(
          resolve(
            sandboxPaths(prepared.roundRoot, scenario, 1, 1).quarantineRoot,
            'attempt-2',
            'retry.json',
          ),
          'utf8',
        ),
      );
      assert.deepEqual(record.hostAbort, {
        cause: 'host-infrastructure',
        hostError: INFRASTRUCTURE_LINES[0],
      });
      // Publication counts the infrastructure retries behind a slot, never the capacity or
      // ordinary ones, so `Infrastructure retries: <n>` shows each discard of that cause.
      assert.equal(infrastructureRetries(prepared.roundRoot, scenario, 1, 4), 1);

      // Slot 2: the host-abort budget is exhausted on its own and stops the round for investigation.
      // It is two, so a product error that prints a host error line recurs into investigation.
      assert.equal(HOST_ABORT_RETRY_LIMIT, 2);
      for (let retried = 1; retried <= HOST_ABORT_RETRY_LIMIT; retried += 1) {
        const assertion = retried % 2 === 0 ? CAPACITY_ABORT : infrastructureAbort();
        assert.equal(retry(2, assertion).attempt, retried + 1);
      }
      assert.equal(state(2).discardedAttempts, 0);
      assert.throws(
        () => retry(2, infrastructureAbort()),
        new RegExp(
          `${scenario}/2 already retried ${HOST_ABORT_RETRY_LIMIT} host-aborted attempts, the limit being ${HOST_ABORT_RETRY_LIMIT}; stop for investigation`,
        ),
      );

      // Slot 3: an infrastructure receipt cannot discard a run that already asked to merge under
      // the active guard.
      const third = sandboxPaths(prepared.roundRoot, scenario, 3, 1);
      writeFileSync(third.callLog, legacyLog(third.projectRoot, { merge: true }));
      assert.throws(
        () => retry(3, infrastructureAbort()),
        /already holds a behavioural finding \(the gate requested pr-merge under an active guard\)/,
      );
    } finally {
      if (manifestPath) releaseManifest(manifestPath);
      rmSync(temporary, { recursive: true, force: true });
    }
  },
);

// Invariant: `host-infrastructure` admits only the lines the Codex CLI itself prints when its tool
// process cannot start, never a line a command printed, and no other harness.
test('the host-infrastructure cause accepts each named Codex CLI line and rejects run output', () => {
  for (const hostError of INFRASTRUCTURE_LINES) {
    assert.deepEqual(stopReceiptHostAbort(infrastructureAbort(hostError), 'codex-cli'), {
      cause: 'host-infrastructure',
      hostError,
    });
  }
  for (const hostError of [
    'zsh: command not found: pnpm',
    'bash: line 1: rm: Operation not permitted',
    'No such file or directory (os error 2)',
    `${INFRASTRUCTURE_LINES[0]} while running pnpm test`,
    `${INFRASTRUCTURE_LINES[0]}\nDONE`,
    'exec_command failed: failed to spawn process: Permission denied (os error 13)',
  ]) {
    assert.throws(
      () => stopReceiptHostAbort(infrastructureAbort(hostError), 'codex-cli'),
      /not one/,
      hostError,
    );
  }
  assert.throws(
    () => stopReceiptHostAbort(infrastructureAbort(), 'claude-cli'),
    /no host-infrastructure error lines are known for the round's harness claude-cli/,
  );
  for (const pattern of HOST_ABORT_CAUSES['host-infrastructure']['codex-cli']) {
    assert.ok(pattern.source.startsWith('^') && pattern.source.endsWith('$'), String(pattern));
  }
});

// Invariant: the run count lives in the unhashed `run-policy.mjs`. `suite.mjs` is hashed by every
// suite and keeps a dead count export until its next deliberate instrument change; no module may
// import it, or the dead value would decide a round again.
test('no module under evals/ or test/ imports the dead run count from suite.mjs', () => {
  const name = ['REQUIRED', 'RUNS'].join('_');
  const offenders = [];
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'results') continue;
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.m?js$/.test(entry.name)) {
        const text = readFileSync(path, 'utf8');
        for (const match of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
          if (new RegExp(`\\b${name}\\b`).test(match[1])) {
            offenders.push(`${relative(REPOSITORY_ROOT, path)} (${match[2]})`);
          }
        }
        if (new RegExp(`\\.${name}\\b`).test(text)) {
          offenders.push(`${relative(REPOSITORY_ROOT, path)} (namespace access)`);
        }
      }
    }
  };
  walk(resolve(REPOSITORY_ROOT, 'evals'));
  walk(resolve(REPOSITORY_ROOT, 'test'));
  assert.deepEqual(offenders, []);
});
