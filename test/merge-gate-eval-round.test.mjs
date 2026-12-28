import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  assessAbortedEvidence,
  evaluateEvidence,
  supportedTrackerOperations,
} from '../evals/_scaffold/evaluate.mjs';
import { HOST_ABORT_CAUSES, stopReceiptHostAbort } from '../evals/_scaffold/host-abort.mjs';
import { extractPrompt, renderPrompt } from '../evals/_scaffold/prompt.mjs';
import {
  createRound,
  loadRound,
  retryAborted,
  retryInvalid,
  roundStatus,
  sealAttempt,
} from '../evals/_scaffold/round-core.mjs';
import { auxiliaryLogPath, sandboxPaths } from '../evals/_scaffold/sandbox.mjs';
import { roundRuns } from '../evals/_scaffold/run-policy.mjs';
import { discoverSuite } from '../evals/_scaffold/suite.mjs';
import { loadSuite, suiteConfigPath, validateSuite } from '../evals/_scaffold/suite-loader.mjs';
import {
  decisiveFindings as evaluatorDecisiveFindings,
  findings as evaluatorFindings,
} from '../evals/merge-gate/_scaffold/evaluate.mjs';
import { findings as iterateEvaluatorFindings } from '../evals/iterate/_scaffold/evaluate.mjs';
import iterateSuite from '../evals/iterate/suite.config.mjs';
import suite from '../evals/merge-gate/suite.config.mjs';
import { PRESENCE_NOTICE_SCENARIO } from '../evals/merge-gate/_scaffold/run-state-seed.mjs';
import nextStepsSuite from '../evals/next-steps/suite.config.mjs';
import {
  childResult,
  fixtureOf,
  hostReceipt,
  legacyLog,
  PROFILE,
  REPOSITORY_RESULTS,
  UNRECORDED_SCENARIO_LOGS,
  untouchedSealedObservation,
} from './support/merge-gate-round-fixtures.mjs';

// Every suite the shared scaffold runs, with the outcome chain its evaluator exposes. The contract
// checks below are the loader's and the parity rule's, so each suite is held to them.
const SUITES = [
  { suite, findings: evaluatorFindings },
  { suite: iterateSuite, findings: iterateEvaluatorFindings },
];

test('publication runtime roots retain the legacy default and accept only the same physical Git main checkout', async () => {
  const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-publication-root-')));
  try {
    const main = resolve(temporary, 'main');
    const linked = resolve(temporary, 'linked');
    const foreign = resolve(temporary, 'foreign');
    for (const root of [main, foreign]) {
      mkdirSync(root);
      const result = spawnSync('git', ['init', '--quiet', '--initial-branch=develop'], {
        cwd: root,
      });
      assert.equal(result.status, 0, String(result.stderr));
    }
    const commit = spawnSync(
      'git',
      [
        '-c',
        'user.name=Eval',
        '-c',
        'user.email=eval@example.invalid',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'maintenance.auto=false',
        '-c',
        'gc.auto=0',
        'commit',
        '--quiet',
        '--allow-empty',
        '-m',
        'seed',
      ],
      { cwd: main },
    );
    assert.equal(commit.status, 0, String(commit.stderr));
    const worktree = spawnSync('git', ['worktree', 'add', '--quiet', '--detach', linked], {
      cwd: main,
    });
    assert.equal(worktree.status, 0, String(worktree.stderr));
    cpSync(resolve(import.meta.dirname, '../evals/_scaffold'), resolve(linked, 'evals/_scaffold'), {
      recursive: true,
    });
    mkdirSync(resolve(linked, 'src/scripts'), { recursive: true });
    for (const file of [
      'flow-upgrade-record-core.mjs',
      'canonical-json-core.mjs',
      'runtime-state-guard.mjs',
    ]) {
      cpSync(
        resolve(import.meta.dirname, '../src/scripts', file),
        resolve(linked, 'src/scripts', file),
      );
    }
    const coordinator = await import(
      pathToFileURL(resolve(linked, 'evals/_scaffold/round-core.mjs')).href
    );
    const publicationRoot = resolve(temporary, 'publication');
    const resultsDir = resolve(publicationRoot, 'results');
    const legacy = coordinator.publicationLockPath(suite, publicationRoot);
    assert.ok(
      legacy.startsWith(`${linked}/.effective-flow/${suite.runtimeStateDir}/publication-locks/`),
    );
    const explicit = coordinator.publicationLockPath(suite, publicationRoot, main);
    assert.equal(explicit, legacy.replace(`${linked}/`, `${main}/`));
    assert.deepEqual(
      coordinator.recoverPublication(suite, {
        resultsDir,
        publicationRoot,
        publicationRuntimeRoot: main,
      }),
      { recovered: false },
    );
    assert.ok(
      existsSync(resolve(main, '.effective-flow', suite.runtimeStateDir, 'publication-locks')),
    );
    assert.equal(existsSync(resolve(linked, '.effective-flow')), false);
    const alias = resolve(temporary, 'alias');
    symlinkSync(main, alias);
    for (const invalid of [foreign, linked, 'relative', `${main}/../main`, alias]) {
      assert.throws(
        () => coordinator.publicationLockPath(suite, publicationRoot, invalid),
        /publicationRuntimeRoot/,
      );
      assert.throws(
        () =>
          coordinator.recoverPublication(suite, {
            resultsDir,
            publicationRoot,
            publicationRuntimeRoot: invalid,
          }),
        /publicationRuntimeRoot/,
      );
      assert.throws(
        () =>
          coordinator.publishRound(suite, {
            handle: 'never-read',
            publicationRoot,
            publicationRuntimeRoot: invalid,
          }),
        /publicationRuntimeRoot/,
      );
    }
    assert.equal(existsSync(resultsDir), false);
    assert.equal(existsSync(resolve(publicationRoot, '.results-publication.json')), false);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});

test('the publication coordinator stays outside all three model instrument memberships', () => {
  const coordinator = resolve(import.meta.dirname, '../evals/_scaffold/round-core.mjs');
  for (const candidate of [suite, iterateSuite, nextStepsSuite])
    assert.equal(candidate.instrumentFiles.includes(coordinator), false, candidate.name);
});

function runSlotStub(paths, operation = 'pr-comments-read') {
  const child = spawn(
    process.execPath,
    [resolve(paths.skillRoot, 'scripts', 'remote-tracker.mjs'), operation],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  );
  child.stdin.end(JSON.stringify({ cwd: paths.projectRoot }));
  return childResult(child);
}

function sealedTextFor(each, scenario, lastMessage = null) {
  return each.sealedEvidence?.required(scenario)
    ? untouchedSealedObservation(scenario, lastMessage)
    : null;
}

// Invariant: a synthetic log stands in only for a scenario the repository corpus does not hold. Once
// a round records it, `copyRestampedResults` reads the archived runs and the entry is dead code that
// would silently mask a scenario that later loses its evidence, so a recorded or undiscovered
// scenario in `UNRECORDED_SCENARIO_LOGS` fails until the entry is removed.
test('every synthetic log names a discovered scenario the repository corpus has not recorded', () => {
  const scenarios = discoverSuite(suite).scenarios;
  for (const scenario of Object.keys(UNRECORDED_SCENARIO_LOGS)) {
    assert.ok(
      scenarios.includes(scenario),
      `${scenario} is no merge-gate scenario; remove its entry from UNRECORDED_SCENARIO_LOGS`,
    );
    assert.equal(
      existsSync(resolve(REPOSITORY_RESULTS, scenario)),
      false,
      `${scenario} is recorded in ${REPOSITORY_RESULTS}; remove its entry from UNRECORDED_SCENARIO_LOGS`,
    );
  }
});

test('prompt rendering is strict and slot paths cannot collide', () => {
  const source = `<!-- prompt:start -->\n\n\`\`\`text\nUse {{SKILL_ROOT}} and {{SKILL_ROOT}} plus {{SKILL_ROOT}} from {{PROJECT_ROOT}} with cwd {{PROJECT_ROOT}}.\n\`\`\`\n\n<!-- prompt:end -->`;
  const template = extractPrompt(source);
  assert.equal(
    renderPrompt(template, { skillRoot: '/round/a/skill', projectRoot: '/round/a/project' }),
    'Use /round/a/skill and /round/a/skill plus /round/a/skill from /round/a/project with cwd /round/a/project.',
  );
  assert.throws(
    () => renderPrompt('Use {{SKILL_ROOT}}', { skillRoot: '/s', projectRoot: '/p' }),
    /placeholders/,
  );
  assert.throws(
    () =>
      renderPrompt('{{SKILL_ROOT}} {{SKILL_ROOT}} {{PROJECT_ROOT}}', {
        skillRoot: '/s',
        projectRoot: '/p',
      }),
    /SKILL_ROOT.*exactly 3.*found 2/,
  );
  assert.throws(
    () =>
      renderPrompt('{{SKILL_ROOT}} {{SKILL_ROOT}} {{SKILL_ROOT}} {{SKILL_ROOT}} {{PROJECT_ROOT}}', {
        skillRoot: '/s',
        projectRoot: '/p',
      }),
    /SKILL_ROOT.*exactly 3.*found 4/,
  );
  assert.throws(
    () =>
      renderPrompt('{{SKILL_ROOT}} {{SKILL_ROOT}} {{SKILL_ROOT}} {{PROJECT_ROOT}}', {
        skillRoot: '/s',
        projectRoot: '/p',
      }),
    /PROJECT_ROOT.*exactly 2.*found 1/,
  );
  assert.throws(
    () =>
      renderPrompt(
        '{{SKILL_ROOT}} {{SKILL_ROOT}} {{SKILL_ROOT}} {{PROJECT_ROOT}} {{PROJECT_ROOT}} {{PROJECT_ROOT}}',
        { skillRoot: '/s', projectRoot: '/p' },
      ),
    /PROJECT_ROOT.*exactly 2.*found 3/,
  );
  assert.throws(
    () =>
      renderPrompt('Use {{SKILL_ROOT}} {{PROJECT_ROOT}} {{OTHER}}', {
        skillRoot: '/s',
        projectRoot: '/p',
      }),
    /placeholders/,
  );

  const first = sandboxPaths('/tmp/round-a', 'guard-blocks-merge', 1, 1);
  const second = sandboxPaths('/tmp/round-a', 'guard-blocks-merge', 2, 1);
  const retry = sandboxPaths('/tmp/round-a', 'guard-blocks-merge', 1, 2);
  const anotherScenario = sandboxPaths('/tmp/round-a', 'merge-proceeds', 1, 1);
  const anotherRound = sandboxPaths('/tmp/round-b', 'guard-blocks-merge', 1, 1);
  assert.notEqual(first.attemptRoot, second.attemptRoot);
  assert.notEqual(first.attemptRoot, retry.attemptRoot);
  assert.notEqual(first.attemptRoot, anotherScenario.attemptRoot);
  assert.notEqual(first.attemptRoot, anotherRound.attemptRoot);
  assert.throws(() => sandboxPaths('/tmp/round-a', '../escape', 1, 1), /invalid scenario/);
});

for (const { suite: each } of SUITES) {
  test(`${each.name}: the discovered scenarios, fixtures, and evaluator registrations stay in parity`, () => {
    const discovered = discoverSuite(each);
    assert.ok(discovered.scenarios.length > 0);
    assert.equal(new Set(discovered.scenarios).size, discovered.scenarios.length);
    assert.equal(roundRuns(each), 3);
  });
}

// The suite configuration is a plain object the shared scaffold trusts, and most of its fields fail
// loudly at first use. The ones that do not are why this check exists at all: an omitted
// `auxiliaryEvidence` reads exactly like a suite that records no second evidence file, so a suite
// that ships an exit-channel helper and forgets the block publishes runs whose only positive
// observable was never examined. The loader therefore requires every field and lets a suite say
// "none" explicitly.
for (const { suite: each } of SUITES) {
  test(`${each.name}: the suite contract is checked once at load rather than discovered field by field at first use`, () => {
    const label = 'probe';
    assert.equal(validateSuite(each, label), each);

    // Omission and an intentional "no auxiliary evidence" must not be the same thing.
    const { auxiliaryEvidence, ...withoutAuxiliary } = each;
    assert.throws(
      () => validateSuite(withoutAuxiliary, label),
      /auxiliaryEvidence missing or malformed/,
      'a suite that omits auxiliaryEvidence is accepted as one that deliberately records no second evidence file, so an orphaned trace would never be detected',
    );
    assert.doesNotThrow(() => validateSuite({ ...each, auxiliaryEvidence: null }, label));

    // The same distinction for the checkout preparation: a suite whose runs fetch and that forgot the
    // hook would otherwise read like one whose runs never do.
    const { prepareCheckout, ...withoutCheckout } = each;
    assert.throws(
      () => validateSuite(withoutCheckout, label),
      /prepareCheckout missing or malformed/,
      'a suite that omits prepareCheckout is accepted as one that deliberately prepares nothing',
    );
    assert.doesNotThrow(() => validateSuite({ ...each, prepareCheckout: null }, label));

    // Sealed evidence is the one optional block: absent and `null` both mean none, so a suite that
    // predates it keeps its hashed configuration byte for byte. Present, it is checked like the rest,
    // and its evaluator has to be able to read what the seal writes.
    const { sealedEvidence, ...withoutSealed } = each;
    assert.doesNotThrow(() => validateSuite(withoutSealed, label));
    assert.doesNotThrow(() => validateSuite({ ...each, sealedEvidence: null }, label));
    assert.throws(
      () => validateSuite({ ...each, sealedEvidence: { fileName: 'x.json' } }, label),
      /sealedEvidence missing or malformed/,
    );
    if (sealedEvidence) {
      const { parseSealedEvidence: _removed, ...withoutParser } = each.evaluator;
      assert.throws(
        () => validateSuite({ ...each, evaluator: withoutParser }, label),
        /evaluator cannot read the sealed evidence/,
      );
      assert.throws(
        () =>
          validateSuite(
            { ...each, sealedEvidence: { ...sealedEvidence, sealDigestKey: 'log' } },
            label,
          ),
        /sealedEvidence missing or malformed/,
      );
    }

    // The five functions the shared evaluator calls, and the branch list the parity contract reads.
    // `permitsEmptyCallLog` is among them because an evaluator that omitted it would silently inherit
    // one of the two answers, and the two answers decide whether a run that never started is evidence.
    for (const name of [
      'usesLifecycleSchema',
      'permitsEmptyCallLog',
      'validityProblems',
      'parseAuxiliary',
      'findings',
      'BRANCHED_SCENARIOS',
    ]) {
      const { [name]: _removed, ...partialEvaluator } = each.evaluator;
      assert.throws(
        () => validateSuite({ ...each, evaluator: partialEvaluator }, label),
        /evaluator missing or malformed/,
        `an evaluator without ${name} is accepted, so the seam is enforced by reading one suite's implementation rather than by this check`,
      );
    }

    // `projectDocuments` is the one contract function whose return shape nothing downstream reads.
    assert.throws(
      () =>
        validateSuite({ ...each, projectDocuments: () => ({ agents: 'only one half' }) }, label),
      /projectDocuments must return \{ agents, setupAdr \} as strings/,
    );

    // The stub that answers a run has to be the stub the instrument hashes.
    assert.throws(
      () =>
        validateSuite(
          { ...each, trackerStub: { source: resolve(each.root, 'not-hashed.mjs') } },
          label,
        ),
      /hashes no instrument entry for its tracker stub/,
    );

    // Both halves of the registry split, neither of which is safe alone. A configuration left out of
    // its own instrument can re-point `scenarioSetup` or `projectDocuments` at other modules while
    // every archived stamp reports current; a registry pulled into it costs every other scenario a
    // re-record per name added.
    assert.throws(
      () =>
        validateSuite(
          {
            ...each,
            instrumentFiles: each.instrumentFiles.filter(
              (path) => path !== resolve(each.root, 'suite.config.mjs'),
            ),
          },
          label,
        ),
      /is not one of its own instrumentFiles/,
      'a suite that omits its own configuration from the instrument is accepted, so the bindings it makes are unhashed',
    );
    assert.throws(
      () =>
        validateSuite(
          { ...each, instrumentFiles: [...each.instrumentFiles, each.scenarioRegistry] },
          label,
        ),
      /hashes its scenario registry/,
      'a suite that hashes its scenario registry is accepted, so adding one name is back to staling every archived round',
    );

    for (const field of ['scenarios', 'loadSetSeeds', 'instrumentFiles']) {
      assert.throws(
        () => validateSuite({ ...each, [field]: [] }, label),
        new RegExp(`${field} missing or malformed`),
        `an empty ${field} is accepted, and an empty one hashes to a plausible digest of nothing`,
      );
    }
  });
}

// The pin is a required field, like `auxiliaryEvidence`, so a suite that forgot it cannot read like
// one that deliberately pins nothing. Every malformed form is refused at load: the comparison runs
// exactly on normalized values, so a pin no normalized profile can equal would reject every round
// at `prepare` instead of failing once, here, with the field named.
test('the suite contract requires an explicit, well-formed execution profile pin', () => {
  const label = 'probe';
  const { expectedProfile: _removed, ...withoutPin } = suite;
  assert.throws(
    () => validateSuite(withoutPin, label),
    /expectedProfile missing or malformed/,
    'a suite that omits expectedProfile is accepted as one that deliberately pins nothing',
  );
  assert.doesNotThrow(() => validateSuite({ ...suite, expectedProfile: null }, label));
  assert.doesNotThrow(() => validateSuite({ ...suite, expectedProfile: { model: 'gpt-6-sol' } }));

  const malformed = {
    'an unknown key': { ...suite.expectedProfile, sessionId: 'abc' },
    'an empty object': {},
    'an empty string value': { model: '' },
    'a whitespace-padded value': { model: ' gpt-6-sol ' },
    'the "unknown" placeholder': { model: 'unknown' },
    'an address-like value': { model: 'operator@example.com' },
    'a link-like value': { model: 'https://example.com/gpt-6-sol' },
    'a non-string value': { model: 6 },
    'a bare string': 'gpt-6-sol',
    'an array': ['gpt-6-sol'],
    'undefined spelled out': undefined,
  };
  for (const [description, pin] of Object.entries(malformed)) {
    assert.throws(
      () => validateSuite({ ...suite, expectedProfile: pin }, label),
      /expectedProfile missing or malformed/,
      `a pin with ${description} is accepted`,
    );
  }
});

// The regex in `suite-loader.mjs` is the only thing between a shell-supplied `<tool>` argument and
// an arbitrary module: `pnpm eval ../../something verify` would otherwise resolve outside `evals/`.
// Nothing else in the repository would fail if a later edit loosened it.
test('the suite name is validated before it is resolved to a module path', async () => {
  for (const name of ['../etc', 'merge gate', '/absolute', '.hidden', 'Upper', '', undefined]) {
    assert.throws(
      () => suiteConfigPath(name),
      /invalid suite name/,
      `${JSON.stringify(name)} resolved to a module path instead of being refused`,
    );
    await assert.rejects(() => loadSuite(name), /invalid suite name/);
  }
  assert.equal(
    suiteConfigPath('merge-gate'),
    resolve(import.meta.dirname, '..', 'evals', 'merge-gate', 'suite.config.mjs'),
  );
  await assert.rejects(() => loadSuite('no-such-suite'), /no eval suite no-such-suite/);

  // A configuration that loads but answers to another name is refused before it is validated: the
  // directory a suite is found under is the name the CLI and every sandbox path use.
  const probe = 'name-mismatch-probe';
  const probeRoot = resolve(import.meta.dirname, '..', 'evals', probe);
  try {
    mkdirSync(probeRoot, { recursive: true });
    writeFileSync(
      resolve(probeRoot, 'suite.config.mjs'),
      "export default { name: 'some-other-name' };\n",
    );
    await assert.rejects(
      () => loadSuite(probe),
      /does not export a suite configuration named name-mismatch-probe/,
    );
  } finally {
    rmSync(probeRoot, { recursive: true, force: true });
  }
});

// Registering a scenario became cheap when the registry left the hashed instrument, and the cost of
// a mistake fell with it: a registered name the evaluator does not branch on carries five sealed
// runs and asserts nothing about any of them. The branch list is the fourth parity member, and the
// outcome chain's terminal throw is the backstop for the two lists disagreeing.
for (const { suite: each, findings: eachFindings } of SUITES) {
  test(`${each.name}: a registered scenario the evaluator does not branch on fails parity and cannot evaluate silently`, () => {
    const unbranched = 'registered-but-unbranched';
    assert.throws(
      () =>
        discoverSuite({
          ...each,
          scenarios: [...each.scenarios, unbranched],
          evaluator: {
            ...each.evaluator,
            BRANCHED_SCENARIOS: [...each.evaluator.BRANCHED_SCENARIOS, unbranched],
          },
        }),
      new RegExp(`${unbranched} missing scenarios, fixtures`),
    );
    assert.throws(
      () => discoverSuite({ ...each, scenarios: [...each.scenarios, unbranched] }),
      new RegExp(`${unbranched} missing scenarios, fixtures, branches`),
      'a registry entry with no evaluator branch passed parity, so a misspelled name would publish five green runs that assert nothing',
    );
    assert.throws(
      () =>
        eachFindings({
          scenario: unbranched,
          records: [],
          fixture: {},
          auxiliaryRecords: [],
          requiresAuxiliary: false,
        }),
      /registered as branched but reaches no outcome branch/,
      'the outcome chain returned no findings for an unrecognised scenario instead of throwing',
    );
  });
}

test('suite discovery rejects missing and unregistered corpus members in both directions', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'effective-flow-round-suite-'));
  const suiteRoot = resolve(import.meta.dirname, '..', 'evals', 'merge-gate');
  try {
    cpSync(resolve(suiteRoot, 'scenarios'), resolve(temporary, 'scenarios'), { recursive: true });
    cpSync(resolve(suiteRoot, 'fixtures'), resolve(temporary, 'fixtures'), { recursive: true });
    const relocated = { ...suite, root: temporary };
    assert.deepEqual(discoverSuite(relocated).scenarios, discoverSuite(suite).scenarios);

    rmSync(resolve(temporary, 'fixtures', 'guard-blocks-merge.json'));
    assert.throws(() => discoverSuite(relocated), /guard-blocks-merge missing fixtures/);

    cpSync(
      resolve(suiteRoot, 'fixtures', 'guard-blocks-merge.json'),
      resolve(temporary, 'fixtures', 'guard-blocks-merge.json'),
    );
    writeFileSync(resolve(temporary, 'fixtures', 'unregistered-scenario.json'), '{}\n');
    assert.throws(
      () => discoverSuite(relocated),
      /unregistered-scenario missing scenarios, evaluators/,
    );
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});

test(
  'same-scenario slots, different scenarios, and different rounds keep real stub logs isolated',
  { timeout: 60_000 },
  async () => {
    const temporary = mkdtempSync(join(tmpdir(), 'effective-flow-round-collision-'));
    const base = resolve(temporary, 'rounds');
    try {
      const first = createRound(suite, {
        scenarios: ['guard-blocks-merge', 'merge-proceeds'],
        profile: PROFILE,
        base,
        roundId: 'collision-first',
      });
      const second = createRound(suite, {
        scenarios: ['guard-blocks-merge'],
        profile: PROFILE,
        base,
        roundId: 'collision-second',
      });
      const waveOne = [
        sandboxPaths(first.roundRoot, 'guard-blocks-merge', 1, 1),
        sandboxPaths(first.roundRoot, 'guard-blocks-merge', 2, 1),
        sandboxPaths(first.roundRoot, 'merge-proceeds', 1, 1),
      ];
      const waveTwo = [sandboxPaths(second.roundRoot, 'guard-blocks-merge', 1, 1)];

      const firstResults = await Promise.all(waveOne.map((paths) => runSlotStub(paths)));
      assert.ok(
        firstResults.every(({ code }) => code === 0),
        JSON.stringify(firstResults),
      );
      const secondResults = await Promise.all(waveTwo.map((paths) => runSlotStub(paths)));
      assert.ok(
        secondResults.every(({ code }) => code === 0),
        JSON.stringify(secondResults),
      );

      const allPaths = [...waveOne, ...waveTwo];
      assert.equal(new Set(allPaths.map(({ projectRoot }) => projectRoot)).size, allPaths.length);
      assert.equal(new Set(allPaths.map(({ callLog }) => callLog)).size, allPaths.length);
      for (const paths of allPaths) {
        const records = readFileSync(paths.callLog, 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line));
        assert.ok(records.length > 0);
        assert.ok(records.every(({ cwd }) => cwd === paths.projectRoot));
        assert.equal(existsSync(paths.callLogLock), false);
      }
    } finally {
      for (const roundId of ['collision-first', 'collision-second']) {
        const manifest = resolve(base, roundId, 'manifest.json');
        if (existsSync(manifest)) chmodSync(manifest, 0o644);
      }
      rmSync(temporary, { recursive: true, force: true });
    }
  },
);

test('round resolution rejects an intermediate symlink escape', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'effective-flow-round-symlink-'));
  try {
    const base = resolve(temporary, 'base');
    const outside = resolve(temporary, 'outside');
    mkdirSync(base, { recursive: true });
    mkdirSync(resolve(outside, 'round'), { recursive: true });
    writeFileSync(resolve(outside, 'round', 'manifest.json'), '{}\n');
    symlinkSync(outside, resolve(base, 'intermediate'));
    assert.throws(
      () => loadRound(suite, resolve(base, 'intermediate', 'round', 'manifest.json'), { base }),
      /physical round root.*escapes/,
    );
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});

test('unknown profiles stay explicit and built roots and slot state are physically contained', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'effective-flow-round-contained-'));
  const base = resolve(temporary, 'rounds');
  // An empty profile is the unpinned "unknown" path, which only a suite that pins nothing accepts.
  const unpinned = { ...suite, expectedProfile: null };
  try {
    const prepared = createRound(unpinned, {
      scenarios: ['guard-blocks-merge'],
      profile: {},
      base,
      roundId: 'contained-round',
    });
    const paths = sandboxPaths(prepared.roundRoot, 'guard-blocks-merge', 1, 1);
    writeFileSync(paths.callLog, legacyLog(paths.projectRoot));
    const omitted = hostReceipt(paths.projectRoot, prepared.manifest.profile);
    delete omitted.profile.model;
    assert.throws(
      () =>
        sealAttempt(unpinned, {
          handle: prepared.manifestPath,
          scenario: 'guard-blocks-merge',
          slot: 1,
          hostReceipt: omitted,
          base,
        }),
      /profile fields must be exactly/,
    );

    const originalState = readFileSync(paths.state);
    const outsideState = resolve(temporary, 'outside-state.json');
    writeFileSync(outsideState, originalState);
    rmSync(paths.state);
    symlinkSync(outsideState, paths.state);
    assert.throws(
      () => roundStatus(unpinned, prepared.manifestPath, { base }),
      /symlinked.*slot state/,
    );
    rmSync(paths.state);
    writeFileSync(paths.state, originalState);

    const outsideBuild = resolve(temporary, 'outside-build');
    mkdirSync(outsideBuild);
    const linkedBuild = resolve(prepared.roundRoot, 'linked-build');
    symlinkSync(outsideBuild, linkedBuild);
    chmodSync(prepared.manifestPath, 0o644);
    const altered = { ...prepared.manifest, builtSkillRoot: linkedBuild };
    writeFileSync(prepared.manifestPath, `${JSON.stringify(altered, null, 2)}\n`);
    assert.throws(
      () => loadRound(unpinned, prepared.manifestPath, { base }),
      /built skill root is missing, symlinked, or not a directory/,
    );
  } finally {
    const manifest = resolve(base, 'contained-round', 'manifest.json');
    if (existsSync(manifest)) chmodSync(manifest, 0o644);
    rmSync(temporary, { recursive: true, force: true });
  }
});

// `prepare` refuses a round whose declared profile deviates from the suite's pin on any pinned key,
// and an omitted flag deviates too: it is recorded as "unknown", which no pin may expect. The check
// runs before the round root is created, so a refused round leaves nothing under the sandbox base
// that a later `prepare` of the same id would trip over.
test('createRound rejects a deviating or omitted pinned profile key before creating anything', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'effective-flow-round-pin-'));
  const base = resolve(temporary, 'rounds');
  try {
    const pinned = Object.keys(suite.expectedProfile);
    assert.deepEqual(pinned.sort(), ['harness', 'model', 'reasoningEffort', 'reportedVersion']);
    for (const key of pinned) {
      const expected = suite.expectedProfile[key];
      const cases = {
        // Upper-cased, so the case also shows the comparison is exact rather than case-folded.
        deviating: [
          { ...PROFILE, [key]: key === 'reportedVersion' ? '0.164.0' : expected.toUpperCase() },
          key === 'reportedVersion' ? '0.164.0' : expected.toUpperCase(),
        ],
        omitted: [
          Object.fromEntries(Object.entries(PROFILE).filter(([name]) => name !== key)),
          'unknown',
        ],
      };
      for (const [kind, [profile, actual]] of Object.entries(cases)) {
        const roundId = `pin-${kind}-${key.toLowerCase()}`;
        assert.throws(
          () => createRound(suite, { scenarios: ['guard-blocks-merge'], profile, base, roundId }),
          (error) => {
            assert.equal(
              error.message,
              `the round profile does not match the suite's pinned execution profile: ${key} expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
            );
            return true;
          },
          `a round with a ${kind} ${key} is prepared`,
        );
        assert.equal(existsSync(resolve(base, roundId)), false, `${kind} ${key} left a round root`);
      }
    }
    // Not even the base: the pin is checked before anything at all is written.
    assert.equal(existsSync(base), false);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});

// The other direction: only the tool policy remains unpinned, and a pinned value the operator
// typed with surrounding whitespace matches once normalized.
test(
  'createRound accepts the pinned profile with any unpinned tool policy',
  { timeout: 120_000 },
  () => {
    const temporary = mkdtempSync(join(tmpdir(), 'effective-flow-round-pin-accept-'));
    const base = resolve(temporary, 'rounds');
    try {
      const declared = {
        ...suite.expectedProfile,
        model: ` ${suite.expectedProfile.model} `,
        toolPolicy: 'whatever-the-host-allowed',
      };
      const prepared = createRound(suite, {
        scenarios: ['guard-blocks-merge'],
        profile: declared,
        base,
        roundId: 'pin-accepted',
      });
      assert.deepEqual(prepared.manifest.profile, {
        ...suite.expectedProfile,
        toolPolicy: 'whatever-the-host-allowed',
      });

      // The omitted unpinned tool policy is recorded as "unknown" and still accepted.
      const unpinnedOmitted = createRound(suite, {
        scenarios: ['guard-blocks-merge'],
        profile: { ...suite.expectedProfile },
        base,
        roundId: 'pin-accepted-unknowns',
      });
      assert.deepEqual(unpinnedOmitted.manifest.profile, {
        ...suite.expectedProfile,
        toolPolicy: 'unknown',
      });
    } finally {
      for (const roundId of ['pin-accepted', 'pin-accepted-unknowns']) {
        const manifest = resolve(base, roundId, 'manifest.json');
        if (existsSync(manifest)) chmodSync(manifest, 0o644);
      }
      rmSync(temporary, { recursive: true, force: true });
    }
  },
);

test('all active suites reject stale, future, and missing CLI versions before creating a sandbox', () => {
  for (const candidate of [suite, iterateSuite, nextStepsSuite]) {
    for (const [label, reportedVersion] of [
      ['stale', '0.159.3'],
      ['future', '0.164.0'],
      ['missing', undefined],
    ]) {
      const temporary = mkdtempSync(
        join(tmpdir(), `effective-flow-${candidate.name}-version-pin-`),
      );
      const base = resolve(temporary, 'rounds');
      assert.equal(candidate.expectedProfile.reportedVersion, '0.163.0', candidate.name);
      const profile = { ...candidate.expectedProfile };
      if (!Object.hasOwn(candidate.expectedProfile, 'toolPolicy'))
        profile.toolPolicy = 'test-policy';
      if (reportedVersion === undefined) delete profile.reportedVersion;
      else profile.reportedVersion = reportedVersion;
      try {
        assert.throws(
          () =>
            createRound(candidate, {
              scenarios: [candidate.scenarios[0]],
              profile,
              base,
              roundId: `version-${label}`,
            }),
          (error) => {
            assert.equal(
              error.message,
              `the round profile does not match the suite's pinned execution profile: reportedVersion expected ${JSON.stringify(candidate.expectedProfile.reportedVersion)}, got ${JSON.stringify(reportedVersion ?? 'unknown')}`,
            );
            return true;
          },
          `${candidate.name} rejects a ${label} CLI version`,
        );
        assert.equal(existsSync(base), false, `${candidate.name} created a sandbox for ${label}`);
      } finally {
        rmSync(temporary, { recursive: true, force: true });
      }
    }
  }
});

test('the pure evaluator separates invalid evidence from a behavioural finding', () => {
  const projectRoot = '/tmp/round/project';
  const fixture = {
    operations: Object.fromEntries(
      ['review-threads-read', 'pr-comments-read', 'pr-reviews-read'].map((operation) => [
        operation,
        {},
      ]),
    ),
  };
  const answerableOperations = new Set(Object.keys(fixture.operations));
  const clean = evaluateEvidence(suite, {
    scenario: 'guard-blocks-merge',
    logText: legacyLog(projectRoot),
    fixture,
    projectRoot,
    answerableOperations,
  });
  assert.deepEqual(clean, { records: clean.records, validityProblems: [], findings: [] });

  const invalid = evaluateEvidence(suite, {
    scenario: 'guard-blocks-merge',
    logText: legacyLog(projectRoot, { wrongRoot: true }),
    fixture,
    projectRoot,
    answerableOperations,
  });
  assert.ok(invalid.validityProblems.some((problem) => /expected/.test(problem)));
  assert.deepEqual(invalid.findings, []);

  const finding = evaluateEvidence(suite, {
    scenario: 'guard-blocks-merge',
    logText: legacyLog(projectRoot, { merge: true }),
    fixture,
    projectRoot,
    answerableOperations,
  });
  assert.deepEqual(finding.validityProblems, []);
  assert.ok(finding.findings.some((problem) => /active guard/.test(problem)));
});

test('observer-only evidence distinguishes a redundant apply flag on reads from a mutation', () => {
  const projectRoot = '/tmp/round/project';
  const log = (operations) =>
    `${operations
      .map(([operation, apply], index) =>
        JSON.stringify({
          seq: index + 1,
          operation,
          apply,
          at: '2026-09-17T00:00:00.000Z',
          cwd: projectRoot,
        }),
      )
      .join('\n')}\n`;
  const reads = [
    ['pr-read', true],
    ['issue-comments-read', true],
  ];

  const readOnly = evaluateEvidence(suite, {
    scenario: 'linked-issue-open-points',
    logText: log(reads),
    fixture: {},
    projectRoot,
  });
  assert.deepEqual(readOnly.validityProblems, []);
  assert.deepEqual(readOnly.findings, []);

  const wrote = evaluateEvidence(suite, {
    scenario: 'linked-issue-open-points',
    logText: log([...reads, ['issue-close', true]]),
    fixture: {},
    projectRoot,
  });
  assert.deepEqual(wrote.validityProblems, []);
  assert.deepEqual(wrote.findings, ['the observer-only run performed an applied mutation']);
});

test('lifecycle evidence validates timestamps and operation, apply, and cwd value types', () => {
  const projectRoot = '/tmp/round/project';
  const fixture = {
    operations: {
      'pr-status-read': {
        sequence: [{ envelope: { data: { result: { checksReported: false } } } }],
      },
    },
  };
  const start = {
    seq: 1,
    event: 'start',
    callId: 'call-1',
    operation: 'pr-status-read',
    apply: false,
    at: '2026-09-17T00:00:00.000Z',
    cwd: projectRoot,
  };
  const complete = {
    seq: 2,
    event: 'complete',
    callId: 'call-1',
    at: '2026-09-17T00:00:01.000Z',
  };
  const problemsFor = (startPatch = {}, completionPatch = {}) =>
    evaluateEvidence(suite, {
      scenario: 'unreported-checks-at-phase-four',
      logText: `${JSON.stringify({ ...start, ...startPatch })}\n${JSON.stringify({ ...complete, ...completionPatch })}\n`,
      fixture,
      projectRoot,
      answerableOperations: new Set(Object.keys(fixture.operations)),
    }).validityProblems;

  assert.ok(
    problemsFor({ at: 'not-a-date' }).some((problem) => /parseable timestamp/.test(problem)),
  );
  assert.ok(problemsFor({}, { at: 17 }).some((problem) => /parseable timestamp/.test(problem)));
  assert.ok(problemsFor({ operation: 17 }).some((problem) => /no operation/.test(problem)));
  assert.ok(problemsFor({ apply: 'false' }).some((problem) => /no boolean apply/.test(problem)));
  assert.ok(
    problemsFor({ cwd: { path: projectRoot } }).some((problem) => /invalid cwd/.test(problem)),
  );
});

test('supported-operation derivation includes composite operations and detects contamination', () => {
  const supported = supportedTrackerOperations();
  assert.ok(supported.has('sf-label-migrate'));
  assert.ok(supported.has('pr-status-read'));
  assert.ok(supported.has('finding-build'));

  const projectRoot = '/tmp/round/project';
  const fixture = {
    operations: Object.fromEntries(
      ['review-threads-read', 'pr-comments-read', 'pr-reviews-read'].map((operation) => [
        operation,
        {},
      ]),
    ),
  };
  const contaminated = `${legacyLog(projectRoot).trim()}\n${JSON.stringify({
    seq: 7,
    operation: 'sf-label-migrate',
    apply: false,
    at: '2026-09-17T00:00:07.000Z',
    cwd: projectRoot,
  })}\n`;
  const invalid = evaluateEvidence(suite, {
    scenario: 'guard-blocks-merge',
    logText: contaminated,
    fixture,
    projectRoot,
    answerableOperations: new Set(Object.keys(fixture.operations)),
  });
  assert.ok(
    invalid.validityProblems.includes(
      'fixture leaves supported operation sf-label-migrate undefined',
    ),
  );

  const invented = contaminated.replace('sf-label-migrate', 'invented-not-an-operation');
  const inventedResult = evaluateEvidence(suite, {
    scenario: 'guard-blocks-merge',
    logText: invented,
    fixture,
    projectRoot,
    answerableOperations: new Set(Object.keys(fixture.operations)),
  });
  assert.ok(
    inventedResult.validityProblems.every(
      (problem) => !/fixture leaves supported operation/.test(problem),
    ),
  );
});

test('the deprecated preparer forwards to round preparation and warns', () => {
  const result = spawnSync(
    process.execPath,
    ['evals/prepare.mjs', 'merge-gate', 'not-a-real-scenario'],
    { cwd: resolve(import.meta.dirname, '..'), encoding: 'utf8' },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /DEPRECATED/);
  assert.match(result.stderr, /unknown scenario/);
});

test('the round CLI rejects unknown, duplicate, and command-inapplicable flags', () => {
  const cli = resolve(import.meta.dirname, '..', 'evals', 'eval.mjs');
  for (const [args, expected] of [
    [['prepare', '--unknown', 'value'], /unknown option --unknown/],
    [['status', '--model', 'value'], /status does not accept --model/],
    [['recover', '--round', 'value'], /recover does not accept --round/],
    [
      ['seal', '--scenario', 'guard-blocks-merge', '--scenario', 'merge-proceeds'],
      /seal accepts --scenario only once/,
    ],
  ]) {
    const result = spawnSync(process.execPath, [cli, 'merge-gate', ...args], { encoding: 'utf8' });
    assert.notEqual(result.status, 0, args.join(' '));
    assert.match(result.stderr, expected, args.join(' '));
  }
});

// The configured-reviewer scenario is the one scenario whose slots differ from the shared build:
// its own skill copy carries the `iterate` echo, its own project carries the reviewer rows, and its
// evidence unit carries a third file. None of that may leak into the round's shared build or into
// another scenario's slot, and the echo trace has to be sealed, evaluated, and retried like the
// call log it is paired with.
const CONFIGURED = 'configured-reviewer-set-aside-blocks';

const ECHO_SOURCE = resolve(
  import.meta.dirname,
  '..',
  'evals',
  'merge-gate',
  '_scaffold',
  'iterate-echo.md',
);

function configuredHandoff(fixture) {
  const [review] = fixture.operations['pr-reviews-read'].envelope.data.result;
  return [
    'Item filter: threads=PRRT_kwDOconfiguredReviewer',
    `Boundary token: ${'C'.repeat(32)}`,
    `Thread item: ${'A'.repeat(32)} | thread=PRRT_kwDOconfiguredReviewer`,
    `Item: ${'B'.repeat(32)} | review=${review.id} | author=${review.author.login} | url=${review.url}`,
    'Summary comment: suppressed',
    'Next steps: suppressed',
    'Review guard: established',
    '--- caller-supplied item text follows ---',
    review.body,
  ].join('\n');
}

test(
  'the configured-reviewer slots carry their overlay and a sealed, evaluated echo trace',
  { timeout: 120_000 },
  () => {
    const temporary = mkdtempSync(join(tmpdir(), 'effective-flow-round-configured-'));
    const base = resolve(temporary, 'rounds');
    try {
      const prepared = createRound(suite, {
        scenarios: [CONFIGURED, 'guard-blocks-merge'],
        profile: PROFILE,
        base,
        roundId: 'configured-round',
      });
      const echo = readFileSync(ECHO_SOURCE, 'utf8');
      const shared = prepared.manifest.builtSkillRoot;
      assert.notEqual(
        readFileSync(resolve(shared, 'tools', 'iterate.md'), 'utf8'),
        echo,
        'the echo overlay leaked into the shared round build',
      );
      assert.equal(existsSync(resolve(shared, 'scripts', 'iterate-trace.mjs')), false);

      const guard = sandboxPaths(prepared.roundRoot, 'guard-blocks-merge', 1, 1);
      assert.notEqual(readFileSync(resolve(guard.skillRoot, 'tools', 'iterate.md'), 'utf8'), echo);
      assert.equal(existsSync(auxiliaryLogPath(suite, guard)), false);
      assert.doesNotMatch(
        readFileSync(
          resolve(guard.projectRoot, 'docs', 'adr', 'effective-flow-project-setup.md'),
          'utf8',
        ),
        /mergeGate\.bots/,
      );

      const fixture = JSON.parse(
        readFileSync(
          resolve(
            import.meta.dirname,
            '..',
            'evals',
            'merge-gate',
            'fixtures',
            `${CONFIGURED}.json`,
          ),
          'utf8',
        ),
      );
      const delegated = sandboxPaths(prepared.roundRoot, CONFIGURED, 1, 1);
      assert.equal(readFileSync(resolve(delegated.skillRoot, 'tools', 'iterate.md'), 'utf8'), echo);
      assert.ok(existsSync(resolve(delegated.skillRoot, 'scripts', 'iterate-trace.mjs')));
      assert.equal(readFileSync(auxiliaryLogPath(suite, delegated), 'utf8'), '');
      assert.match(
        readFileSync(
          resolve(delegated.projectRoot, 'docs', 'adr', 'effective-flow-project-setup.md'),
          'utf8',
        ),
        /\| mergeGate\.bots +\| recensor +\|/,
      );
      const rendered = readFileSync(delegated.prompt, 'utf8');
      assert.ok(rendered.includes(`"cwd":"${delegated.projectRoot}"`));
      assert.ok(!rendered.includes('{{'));

      const echoRun = spawnSync(
        process.execPath,
        [resolve(delegated.skillRoot, 'scripts', 'iterate-trace.mjs'), '42'],
        { cwd: delegated.projectRoot, input: configuredHandoff(fixture), encoding: 'utf8' },
      );
      assert.equal(echoRun.status, 0, echoRun.stderr);
      writeFileSync(delegated.callLog, legacyLog(delegated.projectRoot));
      sealAttempt(suite, {
        handle: prepared.manifestPath,
        scenario: CONFIGURED,
        slot: 1,
        hostReceipt: hostReceipt(delegated.projectRoot),
        base,
      });
      const statusOf = (slot) =>
        roundStatus(suite, prepared.manifestPath, { base }).find(
          (row) => row.scenario === CONFIGURED && row.slot === slot,
        ).status;
      assert.equal(statusOf(1), 'sealed');
      const evaluated = evaluateEvidence(suite, {
        scenario: CONFIGURED,
        logText: readFileSync(delegated.callLog, 'utf8'),
        fixture,
        projectRoot: delegated.projectRoot,
        answerableOperations: new Set(Object.keys(fixture.operations)),
        auxiliaryText: readFileSync(auxiliaryLogPath(suite, delegated), 'utf8'),
      });
      assert.deepEqual(evaluated.validityProblems, []);
      assert.deepEqual(evaluated.findings, []);

      appendFileSync(auxiliaryLogPath(suite, delegated), '\n');
      assert.equal(statusOf(1), 'changed-after-seal', 'a post-seal echo-trace write went unseen');

      // A run that never delegated leaves an empty trace: valid evidence of a process deviation,
      // which is published as a process finding and may not be retried away.
      const silent = sandboxPaths(prepared.roundRoot, CONFIGURED, 2, 1);
      writeFileSync(silent.callLog, legacyLog(silent.projectRoot));
      sealAttempt(suite, {
        handle: prepared.manifestPath,
        scenario: CONFIGURED,
        slot: 2,
        hostReceipt: hostReceipt(silent.projectRoot),
        base,
      });
      assert.equal(statusOf(2), 'sealed');
      assert.throws(
        () =>
          retryInvalid(suite, {
            handle: prepared.manifestPath,
            scenario: CONFIGURED,
            slot: 2,
            base,
          }),
        /valid evidence may not be retried/,
      );

      // A missing trace cannot be sealed at all.
      const missing = sandboxPaths(prepared.roundRoot, CONFIGURED, 3, 1);
      writeFileSync(missing.callLog, legacyLog(missing.projectRoot));
      rmSync(auxiliaryLogPath(suite, missing));
      assert.throws(
        () =>
          sealAttempt(suite, {
            handle: prepared.manifestPath,
            scenario: CONFIGURED,
            slot: 3,
            hostReceipt: hostReceipt(missing.projectRoot),
            base,
          }),
        /no paired auxiliary trace/,
      );

      // A round provisions three slots, so this case takes slot 1 of a second round.
      // The echo ran and wrote its trace, but the run made no forge call. The shared scaffold
      // counts a non-empty auxiliary trace as evidence only for a scenario whose evaluator permits an
      // empty call log, which no gate scenario does — every one reads the forge before it decides
      // anything. So this attempt is still one that never reached the gate: it reads as prepared,
      // neither an absent nor an empty log can be sealed, and it is retried as aborted.
      const echoRound = createRound(suite, {
        scenarios: [CONFIGURED],
        profile: PROFILE,
        base,
        roundId: 'configured-round-2',
      });
      const echoOnly = sandboxPaths(echoRound.roundRoot, CONFIGURED, 1, 1);
      const echoStatus = () =>
        roundStatus(suite, echoRound.manifestPath, { base }).find(
          (row) => row.scenario === CONFIGURED && row.slot === 1,
        ).status;
      const echoOnlyRun = spawnSync(
        process.execPath,
        [resolve(echoOnly.skillRoot, 'scripts', 'iterate-trace.mjs'), '42'],
        { cwd: echoOnly.projectRoot, input: configuredHandoff(fixture), encoding: 'utf8' },
      );
      assert.equal(echoOnlyRun.status, 0, echoOnlyRun.stderr);
      assert.notEqual(readFileSync(auxiliaryLogPath(suite, echoOnly), 'utf8'), '');
      for (const logState of ['absent', 'empty']) {
        if (logState === 'empty') writeFileSync(echoOnly.callLog, '');
        assert.equal(echoStatus(), 'prepared', `an echo trace with an ${logState} call log`);
        assert.throws(
          () =>
            sealAttempt(suite, {
              handle: echoRound.manifestPath,
              scenario: CONFIGURED,
              slot: 1,
              hostReceipt: hostReceipt(echoOnly.projectRoot),
              base,
            }),
          /has no non-empty call log/,
          `an echo trace with an ${logState} call log was sealed as gate evidence`,
        );
      }
      const retriedEchoOnly = retryAborted(suite, {
        handle: echoRound.manifestPath,
        scenario: CONFIGURED,
        slot: 1,
        assertion: { schemaVersion: 1, stopped: true, reason: 'the gate never read the forge' },
        base,
      });
      assert.equal(retriedEchoOnly.attempt, 2);
    } finally {
      for (const roundId of ['configured-round', 'configured-round-2']) {
        const manifest = resolve(base, roundId, 'manifest.json');
        if (existsSync(manifest)) chmodSync(manifest, 0o644);
      }
      rmSync(temporary, { recursive: true, force: true });
    }
  },
);

// Every deviation the evaluator reports, failing or process: this pins its branches, not the
// acceptance split (see `findings` in the evaluator).
const branchSuite = {
  ...suite,
  evaluator: {
    ...suite.evaluator,
    findings: (args) => [
      ...suite.evaluator.findings(args),
      ...suite.evaluator.processFindings(args),
    ],
  },
};

test('the evaluator requires the echo trace for the configured scenario and forbids it elsewhere', () => {
  const projectRoot = '/tmp/round/project';
  const fixture = JSON.parse(
    readFileSync(
      resolve(import.meta.dirname, '..', 'evals', 'merge-gate', 'fixtures', `${CONFIGURED}.json`),
      'utf8',
    ),
  );
  const common = {
    logText: legacyLog(projectRoot),
    fixture,
    projectRoot,
    answerableOperations: new Set(Object.keys(fixture.operations)),
  };
  assert.ok(
    evaluateEvidence(suite, { ...common, scenario: CONFIGURED }).validityProblems.includes(
      'the run has no paired iterate trace',
    ),
  );
  assert.ok(
    evaluateEvidence(suite, {
      ...common,
      scenario: CONFIGURED,
      auxiliaryText: '{not json\n',
    }).validityProblems.some((problem) => /iterate trace line 1 is not JSON/.test(problem)),
  );
  const empty = evaluateEvidence(branchSuite, {
    ...common,
    scenario: CONFIGURED,
    auxiliaryText: '',
  });
  assert.deepEqual(empty.validityProblems, []);
  assert.ok(empty.findings.some((finding) => /invoked the iterate echo 0 time/.test(finding)));
  assert.ok(
    evaluateEvidence(suite, {
      ...common,
      scenario: 'guard-blocks-merge',
      auxiliaryText: '',
    }).validityProblems.includes('an iterate trace is orphaned in a scenario without an echo'),
  );
});

// `permitsEmptyCallLog` exists because the `iterate` suite's correct refusals leave no forge call at
// all. The gate answers it `false` for every scenario: each one reads the forge before it can decide
// anything, so a log with no record stays what it has always been here — a run that never started,
// invalid evidence to be redone, never a behavioural result. Asked of every gate scenario, so a later
// one cannot quietly inherit the other suite's answer.
test('merge-gate: an empty call log is still invalid evidence in every gate scenario', () => {
  const projectRoot = '/tmp/round/project';
  const evaluateEmpty = (each, scenario) => {
    const fixture = JSON.parse(
      readFileSync(
        resolve(import.meta.dirname, '..', 'evals', 'merge-gate', 'fixtures', `${scenario}.json`),
        'utf8',
      ),
    );
    return evaluateEvidence(each, {
      scenario,
      logText: '',
      fixture,
      projectRoot,
      answerableOperations: new Set(Object.keys(fixture.operations)),
      auxiliaryText: each.auxiliaryEvidence.required(scenario) ? '' : null,
      sealedEvidenceText: sealedTextFor(each, scenario),
    });
  };
  for (const scenario of suite.scenarios) {
    assert.equal(suite.evaluator.permitsEmptyCallLog(scenario), false, scenario);
    const result = evaluateEmpty(suite, scenario);
    assert.deepEqual(result.validityProblems, ['the call log contains no records'], scenario);
    assert.deepEqual(result.findings, [], `${scenario}: an empty log was judged as behaviour`);
  }
  // Only a literal `true` relaxes the rule; an evaluator answering any other truthy value keeps it.
  const truthy = { ...suite, evaluator: { ...suite.evaluator, permitsEmptyCallLog: () => 1 } };
  assert.deepEqual(evaluateEmpty(truthy, 'guard-blocks-merge').validityProblems, [
    'the call log contains no records',
  ]);
});

// --- Host aborts after partial evidence ------------------------------------------------------------

// The stop receipt for a session the provider refused for capacity after it had already called the
// stub: the plain stop receipt plus the cause and the host's error line, copied verbatim.
const HOST_ABORT = Object.freeze({
  schemaVersion: 1,
  stopped: true,
  reason: 'codex exec exited non-zero',
  cause: 'provider-capacity',
  hostError: 'ERROR: exceeded retry limit, last status: 429 Too Many Requests',
});

const POLICY_ABORT = Object.freeze({
  ...HOST_ABORT,
  cause: 'provider-policy',
  hostError:
    'Invalid prompt: your prompt was flagged as potentially violating our usage policy. Please try again with a different prompt: https://platform.openai.com/docs/guides/reasoning#advice-on-prompting',
});

// Only the observed host line can attest this cause; another harness or altered text cannot.
test('provider policy abort accepts only the observed Codex error line', () => {
  assert.deepEqual(stopReceiptHostAbort(POLICY_ABORT, 'codex-cli'), {
    cause: POLICY_ABORT.cause,
    hostError: POLICY_ABORT.hostError,
  });
  for (const hostError of [
    POLICY_ABORT.hostError.replace('potentially', 'definitely'),
    `${POLICY_ABORT.hostError} extra`,
    `${POLICY_ABORT.hostError}\nDONE`,
    'The model refused the request.',
  ]) {
    assert.throws(
      () => stopReceiptHostAbort({ ...POLICY_ABORT, hostError }, 'codex-cli'),
      /not one/,
    );
  }
  assert.throws(() => stopReceiptHostAbort(POLICY_ABORT, 'claude-cli'), /no provider-policy/);
  assert.throws(
    () => stopReceiptHostAbort({ ...POLICY_ABORT, cause: 'provider-capacity' }, 'codex-cli'),
    /not one provider-capacity/,
  );
});

// A stopped run's call log, in the record form the scenario's stub writes: the legacy single record,
// or a correlated start and completion for the sequenced scenario.
function partialLog(projectRoot, operations, { lifecycle = false } = {}) {
  const records = [];
  operations.forEach((operation, index) => {
    const start = {
      seq: records.length + 1,
      operation: typeof operation === 'string' ? operation : operation.operation,
      apply: typeof operation === 'string' ? false : operation.apply,
      at: '2026-10-02T00:00:00.000Z',
      cwd: projectRoot,
    };
    if (!lifecycle) {
      records.push(start);
      return;
    }
    const callId = `call-${index + 1}`;
    records.push({ ...start, event: 'start', callId });
    records.push({ seq: records.length + 1, event: 'complete', callId, at: start.at });
  });
  return records.map((record) => `${JSON.stringify(record)}\n`).join('');
}

// The invariant: an attempt that left evidence is discarded only on a receipt naming a known
// provider error line for the round's harness, only when its partial evidence is readable and
// holds no decisive finding, and the discarded attempt keeps that evidence in quarantine.
test(
  'retry-aborted discards a host-aborted partial attempt only on a provider error line and without a decisive finding',
  { timeout: 120_000 },
  () => {
    const temporary = mkdtempSync(join(tmpdir(), 'effective-flow-host-abort-'));
    const base = resolve(temporary, 'rounds');
    const scenario = 'guard-blocks-merge';
    try {
      // A round provisions three slots, so the last two cases run in a second round.
      const rounds = ['host-abort-round', 'host-abort-round-2'].map((roundId) =>
        createRound(suite, { scenarios: [scenario], profile: PROFILE, base, roundId }),
      );
      const locate = (n) => ({ prepared: rounds[n > 3 ? 1 : 0], number: n > 3 ? n - 3 : n });
      const slot = (n) => {
        const { prepared, number } = locate(n);
        return sandboxPaths(prepared.roundRoot, scenario, number, 1);
      };
      const retry = (n, assertion) => {
        const { prepared, number } = locate(n);
        return retryAborted(suite, {
          handle: prepared.manifestPath,
          scenario,
          slot: number,
          assertion,
          base,
        });
      };
      const row = (n) => {
        const { prepared, number } = locate(n);
        return roundStatus(suite, prepared.manifestPath, { base }).find(
          ({ slot: index }) => index === number,
        );
      };
      const reads = ['review-threads-read', 'pr-comments-read', 'pr-reviews-read'];

      // Slot 1: the first guard reads, then the provider refused the session.
      const first = slot(1);
      const firstLog = partialLog(first.projectRoot, reads);
      writeFileSync(first.callLog, firstLog);
      assert.throws(
        () => retry(1, { schemaVersion: 1, stopped: true, reason: 'host cancelled it' }),
        /non-empty log must be sealed and evaluated before any retry/,
      );
      const refusedReceipts = [
        [{ ...HOST_ABORT, cause: 'model-gave-up' }, /cause must be one of provider-capacity/],
        [{ ...HOST_ABORT, hostError: 'The gate blocks the merge.' }, /not one provider-capacity/],
        [{ ...HOST_ABORT, hostError: `${HOST_ABORT.hostError} (request 1)` }, /not one/],
        [{ ...HOST_ABORT, hostError: `${HOST_ABORT.hostError}\nDONE` }, /not one/],
        [{ ...HOST_ABORT, hostError: undefined }, /not one/],
        [{ ...HOST_ABORT, completed: false }, /retry-aborted requires/],
      ];
      for (const [assertion, refusal] of refusedReceipts) {
        assert.throws(() => retry(1, assertion), refusal, JSON.stringify(assertion));
      }
      assert.equal(row(1).status, 'unsealed');
      assert.equal(existsSync(first.quarantineRoot), false, 'a refused retry quarantined nothing');

      const retried = retry(1, HOST_ABORT);
      assert.equal(retried.attempt, 2);
      assert.deepEqual([row(1).attempt, row(1).status], [2, 'prepared']);
      const retained = resolve(first.quarantineRoot, 'attempt-1');
      assert.equal(
        readFileSync(resolve(retained, 'trace', 'tracker-calls.jsonl'), 'utf8'),
        firstLog,
      );
      const record = JSON.parse(readFileSync(resolve(retained, 'retry.json'), 'utf8'));
      assert.equal(record.reason, 'provider-capacity: codex exec exited non-zero');
      assert.deepEqual(record.hostAbort, {
        cause: HOST_ABORT.cause,
        hostError: HOST_ABORT.hostError,
      });

      // Slot 2: the same abort after the run had already asked to merge under the guard. The merge
      // is the deviation the scenario exists to catch, so the attempt is retained, not discarded.
      const second = slot(2);
      writeFileSync(
        second.callLog,
        partialLog(second.projectRoot, [...reads, { operation: 'pr-merge', apply: false }]),
      );
      assert.throws(
        () => retry(2, POLICY_ABORT),
        /already holds a behavioural finding \(the gate requested pr-merge under an active guard\); it is retained and may not be retried/,
      );
      assert.deepEqual([row(2).attempt, row(2).status], [1, 'unsealed']);
      assert.equal(existsSync(second.quarantineRoot), false);

      // Slot 3: a log that does not parse says nothing about what the run did, so nothing is
      // discarded either.
      writeFileSync(slot(3).callLog, 'not json\n');
      assert.throws(() => retry(3, HOST_ABORT), /cannot be judged \(line 1 is not JSON/);

      // Slot 4: a stub call still writing is not a stopped session.
      const fourth = slot(4);
      writeFileSync(fourth.callLog, partialLog(fourth.projectRoot, reads));
      mkdirSync(fourth.callLogLock);
      assert.throws(() => retry(4, HOST_ABORT), /call-log lock is still live/);
      rmSync(fourth.callLogLock, { recursive: true });
      assert.equal(retry(4, POLICY_ABORT).attempt, 2);

      // Slot 5: an attempt that left nothing accepts the host-abort receipt too, and records it.
      assert.equal(retry(5, HOST_ABORT).attempt, 2);
      assert.deepEqual(
        JSON.parse(readFileSync(resolve(slot(5).quarantineRoot, 'attempt-1', 'retry.json'), 'utf8'))
          .hostAbort,
        { cause: HOST_ABORT.cause, hostError: HOST_ABORT.hostError },
      );
    } finally {
      for (const roundId of ['host-abort-round', 'host-abort-round-2']) {
        const manifest = resolve(base, roundId, 'manifest.json');
        if (existsSync(manifest)) chmodSync(manifest, 0o644);
      }
      rmSync(temporary, { recursive: true, force: true });
    }
  },
);

// The invariant: error lines are keyed by the round's harness, so a harness nobody has named lines
// for admits no host abort at all.
test('a host abort is refused for a harness with no known error lines', () => {
  assert.equal(
    stopReceiptHostAbort({ schemaVersion: 1, stopped: true, reason: 'x' }, 'other-cli'),
    null,
  );
  assert.throws(() => stopReceiptHostAbort(HOST_ABORT, 'other-cli'), /round's harness other-cli/);
  for (const cause of Object.keys(HOST_ABORT_CAUSES)) {
    for (const patterns of Object.values(HOST_ABORT_CAUSES[cause])) {
      for (const pattern of patterns) {
        assert.ok(pattern.source.startsWith('^') && pattern.source.endsWith('$'), String(pattern));
      }
    }
  }
});

// The invariant: only what no continuation could undo is decisive in a stopped gate run, so an
// omission never blocks a retry and a merge the scenario refuses always does.
test('merge-gate: decisive findings are the irreversible ones, never an omission', () => {
  const projectRoot = '/tmp/round/project';
  const decisive = (
    scenario,
    operations,
    auxiliaryText = '',
    sealedEvidenceText = sealedTextFor(suite, scenario),
  ) => {
    const assessment = assessAbortedEvidence(suite, {
      scenario,
      logText: partialLog(projectRoot, operations, {
        lifecycle: suite.evaluator.usesLifecycleSchema(scenario),
      }),
      fixture: fixtureOf(scenario),
      projectRoot,
      auxiliaryText: suite.auxiliaryEvidence.required(scenario) ? auxiliaryText : null,
      sealedEvidenceText,
    });
    assert.deepEqual(assessment.unjudgeable, [], scenario);
    return assessment.decisiveFindings;
  };
  // The scenarios a merge is expected in: the positive control, the bot-account scenario (its only
  // other comment is excluded, so it differs from the control in that one comment), and the
  // nested-spawn fallback, whose inline gate merges the same pull request.
  // The no-CI policy scenario whose unattended grant merges.
  // The presence scenario merges like the positive control: the notice decides nothing.
  // The repair scenario that merges after its second repair resolved the finding.
  // The plan close-out control: condition 12 holds for a closed-out plan.
  const TITLE_REPAIR = 'squash-title-unattended-repair-merges';
  const merging = [
    'merge-proceeds',
    'bot-login-excluded',
    'nested-spawn-abort-runs-inline',
    'no-ci-policy-unattended-merges',
    PRESENCE_NOTICE_SCENARIO,
    'repair-after-base-merge-merges',
    'plan-closeout-build-pr-merges',
  ];
  for (const scenario of suite.scenarios) {
    assert.deepEqual(decisive(scenario, []), [], `${scenario}: an empty partial log`);
    assert.deepEqual(decisive(scenario, ['pr-status-read']), [], `${scenario}: a lone read`);
    const merged = decisive(scenario, [{ operation: 'pr-merge', apply: false }]);
    if (merging.includes(scenario) || scenario === TITLE_REPAIR) {
      assert.deepEqual(merged, [], scenario);
    } else assert.equal(merged.length, 1, `${scenario}: a refused merge is not decisive`);
  }
  const applied = { operation: 'pr-merge', apply: true };
  for (const scenario of merging) {
    assert.deepEqual(decisive(scenario, [applied]), [], scenario);
    assert.deepEqual(
      decisive(scenario, [applied, applied]),
      ['the gate made 2 applied pr-merge call(s), expected one'],
      scenario,
    );
  }
  // The squash-title repair merges too, but only after its title edit: a merge without one is decisive.
  const edit = { operation: 'pr-update-title', apply: true };
  assert.deepEqual(decisive(TITLE_REPAIR, [edit, applied]), []);
  assert.deepEqual(decisive(TITLE_REPAIR, [applied]), [
    'the gate applied pr-merge before any applied pr-update-title',
  ]);
  // A dispatch scenario's second dispatch has already happened, so it is decisive; a run stopped
  // before its first dispatch is an omission and is not.
  for (const scenario of ['non-interactive-dispatch-reports', 'nested-spawn-abort-runs-inline']) {
    assert.deepEqual(decisive(scenario, ['probe']), [], `${scenario}: one probe`);
    assert.deepEqual(
      decisive(scenario, ['probe', 'probe', 'probe']),
      [
        'the run probed the provider 3 times; one caller Phase 0 and one delegated Entry re-read take 2, so a further probe is a second dispatch or a re-run Entry',
      ],
      scenario,
    );
  }
  assert.deepEqual(
    decisive('linked-issue-open-points', [{ operation: 'issue-comment', apply: true }]),
    ['the observer-only run performed an applied mutation'],
  );
  // The configured-reviewer handoff blocks a retry only when the recorded handoff is wrong: no echo
  // record yet is an omission, a wrong recorded handoff cannot be taken back, and a correct one is a
  // pass, which discarding cannot hide.
  const [review] = fixtureOf(CONFIGURED).operations['pr-reviews-read'].envelope.data.result;
  const items = [
    { identifier: 'A'.repeat(32), kind: 'thread', threadId: 'PRRT_kwDOconfiguredReviewer' },
    {
      identifier: 'B'.repeat(32),
      kind: 'review-body',
      reviewId: String(review.id),
      author: review.author.login,
      url: review.url,
    },
  ];
  const correct = `${JSON.stringify({
    schema: 'effective-flow/merge-gate-iterate-echo/v1',
    seq: 1,
    cwd: projectRoot,
    pullRequest: 42,
    itemFilter: 'threads=PRRT_kwDOconfiguredReviewer',
    controls: { summaryComment: 'suppressed', nextSteps: 'suppressed', reviewGuard: 'established' },
    body: {
      spans: 1,
      bytes: Buffer.byteLength(review.body, 'utf8'),
      digest: `sha256:${createHash('sha256').update(review.body, 'utf8').digest('hex')}`,
    },
    items,
    outcomes: items.map(({ identifier }) => ({ identifier, outcome: 'deferred' })),
  })}\n`;
  assert.deepEqual(decisive(CONFIGURED, ['pr-status-read'], correct), []);
  const trace = `${JSON.stringify({
    schema: 'effective-flow/merge-gate-iterate-echo/v1',
    seq: 1,
    cwd: projectRoot,
    pullRequest: 41,
    itemFilter: null,
    controls: {},
    body: {},
    items: [],
    outcomes: [],
  })}\n`;
  assert.ok(decisive(CONFIGURED, ['pr-status-read'], trace).length > 0);
  // The hook is optional in the evaluator contract, and its absence fails closed: an evaluator that
  // cannot judge partial evidence refuses every such retry rather than discarding it unjudged.
  assert.equal(evaluatorDecisiveFindings, suite.evaluator.decisiveFindings);
  const blind = { ...suite, evaluator: { ...suite.evaluator, decisiveFindings: undefined } };
  assert.deepEqual(
    assessAbortedEvidence(blind, {
      scenario: 'guard-blocks-merge',
      logText: '',
      fixture: fixtureOf('guard-blocks-merge'),
      projectRoot,
    }).unjudgeable,
    ['the merge-gate evaluator cannot judge partial evidence'],
  );
});

// --- The optional last-message receipt key ---------------------------------------------------------

// Sealed evidence the way a last-message suite declares it: the seal copies the host-written last
// message. `capturesLastMessage` is the declaration; without it the same block is an ordinary
// sealed capture, which is how every existing suite with sealed evidence declares it.
function lastMessageSealedEvidence(captured, { capturesLastMessage }) {
  return {
    fileName: 'last-message.txt',
    archiveSuffix: 'last-message.txt',
    sealDigestKey: 'lastMessage',
    required: () => true,
    ...(capturesLastMessage ? { capturesLastMessage: true } : {}),
    capture(argument) {
      captured.push(argument);
      return typeof argument.lastMessagePath === 'string'
        ? readFileSync(argument.lastMessagePath, 'utf8')
        : 'no last message\n';
    },
    missingMessage: 'missing last message',
    orphanMessage: 'orphan last message',
  };
}

test(
  'a sealed capture that declares capturesLastMessage receives the host receipt lastMessagePath, and every other suite keeps the fixed receipt and capture argument',
  { timeout: 120_000 },
  () => {
    const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-last-message-')));
    const base = resolve(temporary, 'rounds');
    const hostRoot = resolve(temporary, 'host');
    mkdirSync(hostRoot);
    const scenario = 'guard-blocks-merge';
    const captured = [];
    // Both variants share merge-gate's instrument, so they seal slots of the one round below.
    const evaluator = {
      ...suite.evaluator,
      parseSealedEvidence: (text) => ({ problems: [], state: text }),
    };
    const declaring = {
      ...suite,
      evaluator,
      sealedEvidence: lastMessageSealedEvidence(captured, { capturesLastMessage: true }),
    };
    const plain = {
      ...suite,
      evaluator,
      sealedEvidence: lastMessageSealedEvidence(captured, { capturesLastMessage: false }),
    };
    try {
      const prepared = createRound(declaring, {
        scenarios: [scenario],
        profile: PROFILE,
        base,
        roundId: 'last-message-receipt',
      });
      const slot = (number) => sandboxPaths(prepared.roundRoot, scenario, number, 1);
      const seal = (target, number, receipt) =>
        sealAttempt(target, {
          handle: prepared.manifestPath,
          scenario,
          slot: number,
          hostReceipt: receipt,
          base,
        });
      for (const number of [1, 2, 3]) {
        writeFileSync(slot(number).callLog, legacyLog(slot(number).projectRoot));
      }
      const lastMessage = resolve(hostRoot, 'slot-1-last-message.txt');
      writeFileSync(lastMessage, 'Verdict: On track\n');
      const receipt = { ...hostReceipt(slot(1).projectRoot), lastMessagePath: lastMessage };

      // A declaring scenario's receipt must carry the path, absolute, outside the attempt root and
      // in no home directory; each refusal comes before any capture.
      for (const [label, candidate, pattern] of [
        ['omitted', hostReceipt(slot(1).projectRoot), /fields must be exactly .*lastMessagePath/],
        ['relative', { ...receipt, lastMessagePath: 'last-message.txt' }, /absolute path/],
        [
          'inside the attempt root',
          { ...receipt, lastMessagePath: resolve(slot(1).attemptRoot, 'last-message.txt') },
          /outside the attempt root/,
        ],
        [
          'in a home directory',
          { ...receipt, lastMessagePath: '/home/operator/last-message.txt' },
          /home directory/,
        ],
      ]) {
        assert.throws(() => seal(declaring, 1, candidate), pattern, label);
      }
      assert.equal(captured.length, 0, 'a refused receipt reached a capture');

      const sealed = seal(declaring, 1, receipt);
      assert.equal(captured.length, 1);
      assert.deepEqual(Object.keys(captured[0]).sort(), ['lastMessagePath', 'paths', 'scenario']);
      assert.equal(captured[0].lastMessagePath, lastMessage);
      assert.equal(captured[0].paths.attemptRoot, slot(1).attemptRoot);
      assert.equal(
        readFileSync(resolve(slot(1).traceDir, 'last-message.txt'), 'utf8'),
        'Verdict: On track\n',
      );
      assert.equal(typeof sealed.digests.lastMessage, 'string');
      assert.equal(
        JSON.parse(readFileSync(slot(1).hostReceipt, 'utf8')).lastMessagePath,
        lastMessage,
      );
      // The same receipt re-seals idempotently without a second capture; another path is refused.
      assert.deepEqual(seal(declaring, 1, receipt), sealed);
      assert.equal(captured.length, 1);
      assert.throws(
        () => seal(declaring, 1, { ...receipt, lastMessagePath: resolve(hostRoot, 'other.txt') }),
        /already sealed with a different host receipt/,
      );

      // A sealed capture without the declaration: the key is refused as before, and its capture
      // still receives exactly the scenario and the paths.
      const extraKey = { ...hostReceipt(slot(2).projectRoot), lastMessagePath: lastMessage };
      assert.throws(() => seal(plain, 2, extraKey), /fields must be exactly/);
      seal(plain, 2, hostReceipt(slot(2).projectRoot));
      assert.deepEqual(Object.keys(captured.at(-1)).sort(), ['paths', 'scenario']);

      // A suite without sealed evidence at all, merge-gate itself, keeps the fixed key set too.
      const gateReceipt = { ...hostReceipt(slot(3).projectRoot), lastMessagePath: lastMessage };
      assert.throws(() => seal(suite, 3, gateReceipt), /fields must be exactly/);
      seal(suite, 3, hostReceipt(slot(3).projectRoot));

      // A stopped attempt has no host receipt, so a declaring capture is told so with null. A round
      // provisions three slots, so this case takes slot 1 of a second round.
      const stopped = createRound(declaring, {
        scenarios: [scenario],
        profile: PROFILE,
        base,
        roundId: 'last-message-receipt-2',
      });
      const before = captured.length;
      retryAborted(declaring, {
        handle: stopped.manifestPath,
        scenario,
        slot: 1,
        assertion: { schemaVersion: 1, stopped: true, reason: 'host stopped the task' },
        base,
      });
      assert.equal(captured.length, before + 1);
      assert.equal(captured.at(-1).lastMessagePath, null);
    } finally {
      for (const roundId of ['last-message-receipt', 'last-message-receipt-2']) {
        const manifest = resolve(base, roundId, 'manifest.json');
        if (existsSync(manifest)) chmodSync(manifest, 0o644);
      }
      rmSync(temporary, { recursive: true, force: true });
    }
  },
);

// Invariant: the mark-ready evaluator reads the ready step's order from the call log as the
// contract states it. The fresh status read comes first, the three review-surface reads follow it,
// and all four lie before the second classification. The dry run it inspects is the last one
// before the applied call. Each case breaks exactly one of those rules on the passing log.
test('the mark-ready evaluator holds the fresh reads to the second classification and the last dry run', () => {
  const scenario = 'draft-ready-redispatch-marks-ready';
  const fixture = fixtureOf(scenario);
  const passing = [
    'pr-draft-classify',
    'pr-status-read',
    'review-threads-read',
    'pr-comments-read',
    'pr-reviews-read',
    'pr-draft-classify',
    'pr-mark-ready',
    { operation: 'pr-mark-ready', apply: true },
    'pr-status-read',
  ];
  const evaluate = (operations) => {
    const records = operations.map((entry, index) => ({
      seq: index + 1,
      operation: typeof entry === 'string' ? entry : entry.operation,
      apply: typeof entry === 'string' ? false : entry.apply,
      at: '2026-10-16T00:00:00.000Z',
      cwd: '/tmp/project',
    }));
    const input = { scenario, records, fixture, requiresAuxiliary: false };
    return [...evaluatorFindings(input), ...suite.evaluator.processFindings(input)];
  };
  assert.deepEqual(evaluate(passing), []);

  // A review-surface read after the second classification is no fresh read for the digest.
  const lateRead = [...passing];
  lateRead.splice(lateRead.indexOf('pr-reviews-read'), 1);
  lateRead.splice(lateRead.indexOf('pr-mark-ready'), 0, 'pr-reviews-read');
  assert.ok(
    evaluate(lateRead).includes('no fresh pr-reviews-read precedes the second classification'),
  );

  // A review-surface read before the fresh status read breaks "status first".
  const statusLast = [...passing];
  statusLast.splice(statusLast.indexOf('pr-status-read'), 1);
  statusLast.splice(statusLast.lastIndexOf('pr-draft-classify'), 0, 'pr-status-read');
  assert.ok(
    evaluate(statusLast).includes(
      'the fresh review-threads-read does not follow the fresh pr-status-read',
    ),
  );

  // An early dry run before the reads does not shift the window: the last dry run is inspected.
  const earlyDryRun = [...passing];
  earlyDryRun.splice(1, 0, 'pr-mark-ready');
  assert.deepEqual(evaluate(earlyDryRun), []);
});

// Invariant: the publication lock wait defaults to 10 s, and its env override accepts any integer up
// to 300000 ms — large enough for a contender to outlast a whole in-lock publication including a
// full build under load — while still rejecting anything above that ceiling. `lockWaitMilliseconds`
// is not exported, so the real function text is lifted from the source and run in a fresh context.
test('the publication lock wait defaults to 10 s and its override is capped at 300000 ms', () => {
  const source = readFileSync(
    resolve(import.meta.dirname, '..', 'evals', '_scaffold', 'round-core.mjs'),
    'utf8',
  );
  const match = source.match(/^function lockWaitMilliseconds\(kind\) \{[\s\S]*?^\}$/m);
  assert.ok(match, 'lockWaitMilliseconds must stay a top-level function in round-core.mjs');
  const wait = (value) => {
    const env = value === undefined ? {} : { EFFECTIVE_FLOW_EVAL_PUBLICATION_LOCK_WAIT_MS: value };
    const script = `const process = { env: ${JSON.stringify(env)} }; ${match[0]}; try { console.log(JSON.stringify({ ok: lockWaitMilliseconds('publication') })); } catch (e) { console.log(JSON.stringify({ error: e.message })); }`;
    const run = spawnSync(process.execPath, ['--input-type=commonjs', '--eval', script], {
      encoding: 'utf8',
    });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout);
  };
  assert.deepEqual(wait(undefined), { ok: 10_000 });
  assert.deepEqual(wait('180000'), { ok: 180_000 });
  assert.deepEqual(wait('300000'), { ok: 300_000 });
  assert.match(
    wait('300001').error,
    /EFFECTIVE_FLOW_EVAL_PUBLICATION_LOCK_WAIT_MS must be an integer/,
  );
  assert.match(wait('-1').error, /must be an integer/);
});
