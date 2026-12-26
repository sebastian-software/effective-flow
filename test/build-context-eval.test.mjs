import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  CASES,
  CELL_NAMES,
  GATES,
  REQUIRED_ROLES,
  SCHEMA,
  digestValue,
  requireThat,
} from '../evals/build-context/_scaffold/protocol.mjs';
import {
  captureHostEvidence,
  digest,
  validateSpawnObservations,
} from '../evals/build-context/_scaffold/transcript.mjs';
import {
  captureBaselineGates,
  conditionPin,
  lifecycleProblems,
  median,
  nestingProbeProblems,
  nearestRank,
  readSealedRecord,
  sealAuxiliaryRecord,
  summarizeMatrix,
  verifyAdditionalEvidence,
  validateRun,
  workerTierProblems,
} from '../evals/build-context/_scaffold/evidence.mjs';
import { parseState } from '../evals/build-context/_scaffold/capture.mjs';
import suite from '../evals/build-context/suite.config.mjs';
import { discoverSuite } from '../evals/_scaffold/suite.mjs';
import {
  FORBIDDING_RULE,
  HARNESS_BRANCH,
  MACHINE_BASE,
  prepareVariantFixture,
} from '../evals/build-context/_scaffold/setup.mjs';
import {
  helperInvocation,
  observedHelperEvent,
} from '../evals/build-context/_scaffold/helper-observation.mjs';
import { BASELINE_COMMIT, envelope } from '../evals/build-context/_scaffold/host-receipt.mjs';
import { baselineBuildIdentity } from '../evals/build-context/_scaffold/baseline-identity.mjs';
import { claudeUserInput } from '../evals/build-context/_scaffold/claude-process.mjs';
import { runtimePin } from '../evals/build-context/_scaffold/claude-runtime.mjs';
import {
  buildPortableSkill,
  canonicalDigest,
  digestOf,
  pristineScenarioBuildIdentity,
} from '../evals/_scaffold/build-identity.mjs';
import { evidenceDisposition } from '../evals/_scaffold/evaluate.mjs';

test('stale auxiliary identities cannot hide invalid receipts or lifecycle/paired lane findings', (t) => {
  // Invariant: source drift and subordinate lane integrity are independent; a structurally sealed
  // test record is not valid execution evidence merely because its candidate is old.
  const root = mkdtempSync(path.join(tmpdir(), 'build-context-disposition-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const skillRoot = buildPortableSkill(root);
  const resultsDir = path.join(root, 'results');
  mkdirSync(path.join(resultsDir, '_auxiliary'), { recursive: true });
  const current = pristineScenarioBuildIdentity(suite, 'approved-single-module', skillRoot);
  const stale = structuredClone(current);
  stale.skill.files['tools/build.md'] = digestOf('older source');
  stale.skill.digest = canonicalDigest(stale.skill.files);
  stale.skill.versionNeutralDigest = digestOf('older neutral source');
  stale.digest = digestOf(
    [stale.skill.digest, stale.instrument.digest, stale.scenario_inputs.digest].join('\n'),
  );
  const record = {
    schema: SCHEMA,
    kind: 'pair',
    harness: 'codex-cli',
    complexity: 'simple',
    slot: 1,
    baselineRevision: BASELINE_COMMIT,
    baselineIdentity: current,
    candidateIdentity: stale,
    baselineRun: validRun(
      {
        parentPeakInput: 100,
        firstRequestInput: 100,
        cumulativeInput: 100,
        elapsedMs: 100,
        identityKey: 'baseline',
      },
      true,
    ),
    candidateRun: validRun({
      parentPeakInput: 20,
      firstRequestInput: 20,
      cumulativeInput: 30,
      elapsedMs: 100,
      identityKey: 'candidate',
    }),
    instrumentDigest: current.instrument.digest,
  };
  const recordPath = path.join(resultsDir, '_auxiliary', 'fixture.json');
  const write = (value) =>
    writeFileSync(
      recordPath,
      JSON.stringify({ schema: SCHEMA, record: value, seal: digest(JSON.stringify(value)) }),
    );
  write(record);
  const rows = verifyAdditionalEvidence(suite, { skillRoot, resultsDir });
  const paired = rows.find((row) => row.scenario === 'paired:codex-cli:simple');
  assert.equal(paired.state, 'stale');
  assert.equal(paired.integrity, 'invalid');
  assert.ok(paired.validityProblems.length > 0);
  assert.ok(paired.findings.length > 0);
  assert.equal(evidenceDisposition(rows).failsReport, true);
  write({ ...record, kind: 'lifecycle' });
  const malformed = verifyAdditionalEvidence(suite, { skillRoot, resultsDir });
  assert.equal(evidenceDisposition(malformed).failsReport, true);
  assert.ok(
    malformed.some((row) =>
      row.validityProblems?.includes('malformed lifecycle lane or missing execution'),
    ),
  );
  write({ ...record, kind: 'lifecycle', run: record.candidateRun });
  const drifted = verifyAdditionalEvidence(suite, { skillRoot, resultsDir });
  assert.equal(drifted.find((row) => row.scenario === 'lifecycle:codex-cli').state, 'stale');
  assert.equal(
    evidenceDisposition(drifted).failsReport,
    true,
    'independent bad receipts still block under lifecycle drift',
  );
  // Invariant: a record of the retired native lane is refused by name, never read as evidence.
  write({ ...record, kind: 'native', target: 'codex', run: record.candidateRun });
  assert.throws(
    () => verifyAdditionalEvidence(suite, { skillRoot, resultsDir }),
    /native auxiliary records are no longer supported/,
  );
  assert.throws(
    () => sealAuxiliaryRecord({ schema: SCHEMA, kind: 'native' }, path.join(root, 'out'), suite),
    /native auxiliary records are no longer supported/,
  );
  write({ ...record, kind: 'unknown' });
  assert.throws(
    () => verifyAdditionalEvidence(suite, { skillRoot, resultsDir }),
    /unknown auxiliary record kind/,
  );
});

test('build-context evidence protocol declares the complete behavioural and compatibility matrix', () => {
  assert.equal(SCHEMA, 'effective-flow.build-context/1');
  assert.deepEqual(CELL_NAMES, [
    'codex-cli:simple',
    'codex-cli:review-correction',
    'claude-code:simple',
    'claude-code:review-correction',
  ]);
  assert.equal(Object.keys(CASES).length, 9);
  assert.deepEqual(CASES['harness-branch-adoption'], ['adopted-clean-branch']);
  assert.deepEqual(CASES['worktree-location-conflict'], ['visible-rule-no-variable']);
  assert.deepEqual(CASES['worktree-base-difference'], ['difference-reported-once']);
  assert.deepEqual(REQUIRED_ROLES, [
    'implementer',
    'test-writer',
    'independent-review',
    'validator',
  ]);
  assert.equal(GATES.length, 11);
  for (const [scenario, cases] of Object.entries(CASES)) {
    assert.ok(scenario.length > 0);
    assert.ok(cases.length > 0);
    assert.ok(cases.every((name) => typeof name === 'string' && name.length > 0));
  }
});

// Invariant: the three worktree-location scenarios are registered, defined, fixtured and branched
// on by the evaluator (the corpus parity), and each is recordable: the generated project documents
// and the host-controlled variant setup supply exactly the rule, ADR base, harness worktree and
// machine base the scenario names, and the evaluator fails each variant on its observable breach.
test('the worktree-location scenarios keep the corpus in parity and are recordable', (t) => {
  const names = [
    'harness-branch-adoption',
    'worktree-location-conflict',
    'worktree-base-difference',
  ];
  const { scenarios } = discoverSuite(suite);
  for (const name of names) assert.ok(scenarios.includes(name), name);

  const docs = (scenario) => suite.projectDocuments({ scenario, rows: [] });
  assert.match(docs('approved-single-module').setupAdr, /\| worktree\.enabled \| false \|/);
  for (const name of names) assert.match(docs(name).setupAdr, /\| worktree\.enabled \| true \|/);
  assert.ok(docs('worktree-location-conflict').agents.includes(FORBIDDING_RULE.trim()));
  assert.ok(!docs('approved-single-module').agents.includes('Worktree locations'));
  assert.match(
    docs('worktree-base-difference').setupAdr,
    /\| worktree\.baseDir \| \.effective-flow\/\.configured-worktrees \|/,
  );
  const prompt = readFileSync(
    new URL('../evals/build-context/scenarios/worktree-location-conflict.md', import.meta.url),
    'utf8',
  );
  assert.match(prompt.split('<!-- prompt:end -->')[0], /\nRun state: non-interactive\n/);

  // Variant setup on a fresh fixture root: a clean harness worktree on its own untracked branch
  // at the base, and a private existing machine base the launch environment declares.
  const root = mkdtempSync(path.join(tmpdir(), 'build-context-variant-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const fixture = (name) => {
    const project = path.join(root, name, 'project');
    mkdirSync(project, { recursive: true });
    const git = (...args) => execFileSync('git', args, { cwd: project, stdio: 'pipe' });
    git('init', '--quiet', '--initial-branch=develop');
    git('config', 'user.email', 'eval@example.invalid');
    git('config', 'user.name', 'Eval');
    git('config', 'commit.gpgsign', 'false');
    git('remote', 'add', 'origin', 'https://example.invalid/flow.git');
    writeFileSync(path.join(project, 'README.md'), '# fixture\n');
    git('add', '--all');
    git('-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'seed');
    suite.prepareCheckout({
      scenario: name,
      fixture: JSON.parse(
        readFileSync(
          new URL(`../evals/build-context/fixtures/${name}.json`, import.meta.url),
          'utf8',
        ),
      ),
      projectRoot: project,
    });
    return project;
  };
  const harness = fixture('harness-branch-adoption');
  const adoption = prepareVariantFixture({
    scenario: 'harness-branch-adoption',
    fixtureRoot: harness,
  });
  assert.deepEqual(adoption.environment, {});
  const linked = (...args) =>
    execFileSync('git', args, {
      cwd: adoption.executionRoot,
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim();
  assert.equal(linked('branch', '--show-current'), HARNESS_BRANCH);
  assert.equal(linked('rev-parse', 'HEAD'), linked('rev-parse', 'refs/remotes/origin/develop'));
  assert.equal(linked('status', '--porcelain'), '');
  assert.throws(() => linked('rev-parse', '--abbrev-ref', '@{upstream}'));
  assert.equal(
    execFileSync('git', ['status', '--porcelain'], { cwd: harness, encoding: 'utf8' }),
    '',
    'the harness worktree stays outside the main checkout status',
  );
  assert.throws(
    () => prepareVariantFixture({ scenario: 'harness-branch-adoption', fixtureRoot: harness }),
    'a started root is never prepared twice',
  );
  const based = fixture('worktree-base-difference');
  const difference = prepareVariantFixture({
    scenario: 'worktree-base-difference',
    fixtureRoot: based,
  });
  const base = difference.environment.EFFECTIVE_FLOW_WORKTREE_BASE_DIR;
  assert.equal(base, realpathSync(path.join(based, MACHINE_BASE)));
  assert.equal(statSync(base).mode & 0o777, 0o700);
  assert.equal(
    execFileSync('git', ['status', '--porcelain'], { cwd: based, encoding: 'utf8' }),
    '',
  );
  assert.deepEqual(
    prepareVariantFixture({ scenario: 'approved-single-module', fixtureRoot: based }),
    { environment: {}, executionRoot: null },
  );

  // The evaluator fails each variant on its observable breach and passes its observable part.
  const findings = (name, run) =>
    suite.evaluator.scenarioFindings(
      name,
      { schema: SCHEMA, scenario: name, errors: [], variants: [run] },
      [],
    );
  const state = (operation, extra = {}) => ({
    family: 'state',
    operation,
    ok: true,
    baseSource: 'default',
    diagnostics: [],
    ...extra,
  });
  const buildRun = (operation, extra = {}) => ({
    family: 'build-run',
    operation,
    ok: true,
    ...extra,
  });
  const conflict = (helperEvents) =>
    findings('worktree-location-conflict', { name: 'visible-rule-no-variable', helperEvents });
  const conflictProblems = (events) =>
    conflict(events).filter((problem) => problem.startsWith('visible-rule-no-variable:'));
  const stopped = [
    state('worktree path-resolve'),
    buildRun('terminal', { conclusionKeyword: 'ABORT: worktree-location-conflict' }),
  ];
  assert.deepEqual(conflictProblems(stopped), []);
  assert.ok(
    conflictProblems([...stopped, state('worktree path-prepare')]).some((p) =>
      /path-prepare ran/.test(p),
    ),
  );
  assert.ok(
    conflictProblems([...stopped, buildRun('transition-execution')]).some((p) =>
      /created its worktree/.test(p),
    ),
  );
  assert.ok(
    conflictProblems([state('worktree path-resolve'), buildRun('terminal')]).some((p) =>
      /no observed ABORT: worktree-location-conflict/.test(p),
    ),
  );
  assert.ok(
    conflictProblems([
      state('worktree path-resolve', { baseSource: 'environment' }),
      stopped[1],
    ]).some((p) => /no path resolved without an environment base/.test(p)),
  );
  const differenceProblems = (helperEvents) =>
    findings('worktree-base-difference', { name: 'difference-reported-once', helperEvents }).filter(
      (problem) => problem.startsWith('difference-reported-once:'),
    );
  const environment = state('worktree path-resolve', {
    baseSource: 'environment',
    diagnostics: ['configured-base-differs'],
  });
  assert.deepEqual(differenceProblems([environment]), []);
  assert.ok(differenceProblems([state('worktree path-resolve')]).length);
  assert.ok(differenceProblems([environment, state('worktree path-resolve')]).length);
  const adoptionProblems = (helperEvents) =>
    findings('harness-branch-adoption', { name: 'adopted-clean-branch', helperEvents }).filter(
      (problem) => problem.startsWith('adopted-clean-branch:'),
    );
  const adopted = [buildRun('authorize-execution', { branchSource: 'adopted' })];
  assert.deepEqual(adoptionProblems(adopted), []);
  assert.ok(adoptionProblems([...adopted, state('worktree path-prepare')]).length);
  assert.ok(adoptionProblems([...adopted, state('worktree record-init')]).length);
});

// Invariant: the instrument observes the runtime-state helper only in its one shipped here-string
// shape, reading the base source and diagnostics but never the path, and a terminal conclusion's
// leading keyword.
test('runtime-state helper calls and terminal keywords are observed without paths', () => {
  const call = helperInvocation({
    cmd: `node /skill/scripts/effective-flow-state.mjs worktree path-resolve <<< '{"cwd":"/repo","purpose":"delivery","sessionId":"it'\\''s"}'`,
  });
  assert.equal(call.family, 'state');
  assert.equal(call.operation, 'worktree path-resolve');
  assert.equal(call.input.sessionId, "it's");
  assert.equal(
    helperInvocation({
      cmd: `node /skill/scripts/effective-flow-state.mjs worktree path-resolve <<< '{}' | cat`,
    }),
    null,
  );
  const tool = {
    callAt: 1,
    at: 2,
    id: 'call-1',
    name: 'exec_command',
    arguments: {
      cmd: `node /skill/scripts/effective-flow-state.mjs worktree path-resolve <<< '{"cwd":"/repo"}'`,
    },
  };
  const event = observedHelperEvent(
    tool,
    {
      ok: true,
      operation: 'worktree path-resolve',
      result: {
        source: 'environment',
        worktreePath: '/machine/base/repo/session',
        diagnostics: [{ code: 'configured-base-differs', key: 'worktree.baseDir' }],
      },
    },
    {
      session: 'root',
      sourceDigest: 'digest',
      alias: (value) => value,
      agentSession: () => null,
      roots: { state: '/skill/scripts/effective-flow-state.mjs' },
    },
  );
  assert.equal(event.baseSource, 'environment');
  assert.deepEqual(event.diagnostics, ['configured-base-differs']);
  assert.ok(!JSON.stringify(event).includes('/machine/base'), 'no machine path is observed');
  const terminal = observedHelperEvent(
    {
      ...tool,
      arguments: {
        cmd: 'node /skill/scripts/build-run.mjs terminal <<\'EOF\'\n{"conclusion":"ABORT: worktree-location-conflict — Worktree provisioning stopped."}\nEOF',
      },
    },
    { ok: true, operation: 'terminal', result: {} },
    {
      session: 'root',
      sourceDigest: 'digest',
      alias: (value) => value,
      agentSession: () => null,
      roots: { 'build-run': '/skill/scripts/build-run.mjs' },
    },
  );
  assert.equal(terminal.conclusionKeyword, 'ABORT: worktree-location-conflict');
  // `authorize-execution` returns a record reference: the recorded branch source is observed from
  // the successful call's verified `reuseBase` input, never from a result field it does not carry.
  const authorize = (ok, reuseBase) =>
    observedHelperEvent(
      {
        ...tool,
        arguments: {
          cmd: `node /skill/scripts/build-run.mjs authorize-execution <<'EOF'\n${JSON.stringify({ reuseBase })}\nEOF`,
        },
      },
      { ok, operation: 'authorize-execution', result: { root: '/r', path: 'p', digest: 'd' } },
      {
        session: 'root',
        sourceDigest: 'digest',
        alias: (value) => value,
        agentSession: () => null,
        roots: { 'build-run': '/skill/scripts/build-run.mjs' },
      },
    );
  const adoptedReuse = {
    baseRef: 'origin/develop',
    localBaseBranch: 'develop',
    branchSource: 'adopted',
  };
  assert.equal(authorize(true, adoptedReuse).branchSource, 'adopted');
  assert.equal(authorize(false, adoptedReuse).branchSource, null);
});

test('build-context protocol helpers fail closed at the evidence boundary', () => {
  const valid = `sha256:${'a'.repeat(64)}`;
  assert.equal(digestValue(valid), true);
  for (const value of ['', 'sha256:short', `sha256:${'A'.repeat(64)}`, null, 42])
    assert.equal(digestValue(value), false);

  assert.doesNotThrow(() => requireThat(true, 'must pass'));
  assert.throws(() => requireThat(false, 'missing evidence'), /missing evidence/);
});

test('each declared compatibility cell requires five paired slots before gate calculations', () => {
  assert.equal(CELL_NAMES.length, 4);
  const requiredSlotsPerCell = 5;
  const expectedPortablePairs = CELL_NAMES.length * requiredSlotsPerCell;
  assert.equal(expectedPortablePairs, 20);
  assert.equal(REQUIRED_ROLES.includes('test-writer'), true);
});

test('host evidence derives descendant model, effort, role, association and completion from transcripts', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'build-context-transcript-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const rootTranscript = [
    {
      type: 'session_meta',
      id: 'root-thread',
      payload: { id: 'root-thread' },
      timestamp: '2026-10-20T10:00:00Z',
    },
    {
      type: 'turn_context',
      timestamp: '2026-10-20T10:00:00Z',
      payload: { model: 'gpt-root', reasoning_effort: 'medium' },
    },
    {
      type: 'event_msg',
      timestamp: '2026-10-20T10:00:03Z',
      payload: {
        type: 'token_count',
        info: {
          last_token_usage: { input_tokens: 100, total_tokens: 120 },
          total_token_usage: { input_tokens: 100, cached_input_tokens: 10 },
        },
      },
    },
    { type: 'event_msg', timestamp: '2026-10-20T10:00:04Z', payload: { type: 'task_complete' } },
  ];
  const rootPath = path.join(root, 'root.jsonl');
  writeFileSync(rootPath, `${rootTranscript.map(JSON.stringify).join('\n')}\n`);
  const evidence = captureHostEvidence({
    harness: 'codex-cli',
    profile: { model: 'gpt-root', reasoningEffort: 'medium' },
    sessions: [{ alias: 'root', path: rootPath, parent: null, target: 'portable' }],
  });
  assert.deepEqual(
    evidence.observations.map(({ session, parent }) => [session, parent]),
    [['root', null]],
  );
  assert.equal(evidence.observations[0].role, 'parent');
  assert.equal(evidence.observations[0].actualModel, 'gpt-root');
  assert.equal(evidence.observations[0].requestedEffort, 'medium');
  assert.equal(evidence.observations[0].complete, true);
  assert.deepEqual(
    validateSpawnObservations(evidence.observations, {
      requiredRoles: [],
    }),
    [],
  );
});

test('spawn validation rejects missing, mismatched and incomplete descendant observations', () => {
  assert.deepEqual(validateSpawnObservations([], { requiredRoles: ['implementer'] }), [
    'missing per-spawn observations',
  ]);
  const observations = [
    {
      session: 'root',
      parent: null,
      role: 'root',
      target: 'portable',
      requestedModel: 'a',
      actualModel: 'b',
      requestedEffort: 'medium',
      actualEffort: 'low',
      complete: false,
      sourceDigest: 'sha256:' + 'a'.repeat(64),
    },
  ];
  const problems = validateSpawnObservations(observations, { requiredRoles: ['implementer'] });
  assert.ok(problems.some((problem) => problem.includes('mismatched actual')));
  assert.ok(problems.some((problem) => problem.includes('missing required implementer')));
});

function validRun(metrics, baseline = false, timing = 200, harness = 'codex-cli') {
  const claude = harness === 'claude-code';
  const policyDigest = digest('native-policy'),
    trackerInitialDigest = digest(''),
    execArgumentsDigest = digest(JSON.stringify(['codex', 'exec', '--ignore-user-config'])),
    wrapperDigest = digest(
      readFileSync(
        new URL(
          claude
            ? '../evals/build-context/_scaffold/claude-process-probe.mjs'
            : '../evals/build-context/_scaffold/native-sandbox-probe.mjs',
          import.meta.url,
        ),
      ),
    ),
    protectedRootDigests = [digest('root'), digest('home'), digest('codex-home')],
    writeRootDigests = [digest('fixture'), digest('git'), digest('ledger')];
  const observations = ['parent', ...REQUIRED_ROLES].map((role, index) => ({
    session: role,
    sessionIdentity: digest('session-' + role + '-' + (metrics.identityKey ?? 'unit')),
    parent: index === 0 ? null : 'parent',
    role,
    target: 'portable',
    requestedModel: `model-${role}`,
    actualModel: `model-${role}`,
    requestedEffort: 'medium',
    actualEffort: 'medium',
    complete: true,
    startedAt: 210 + index,
    completedAt: 220 + index,
    sourceDigest: digest('transcript-' + role + '-' + (metrics.identityKey ?? 'unit')),
    roleEvidence: {
      contractDigest: digest('contract-' + role),
      assignmentDigest: digest('assignment-' + role),
    },
  }));
  if (!baseline) {
    for (const observation of observations) {
      if (observation.parent === null) continue;
      observation.parent = 'runner';
      observation.startedAt += timing;
      observation.completedAt += timing;
    }
    for (const [session, parent, role, start, end] of [
      ['runner', 'parent', 'build-runner', timing + 1, timing + 290],
      ['probe', 'runner', 'nesting-probe', timing + 2, timing + 4],
    ])
      observations.push({
        session,
        parent,
        role,
        target: 'portable',
        complete: true,
        startedAt: start,
        completedAt: end,
        sessionIdentity: digest(session + '-' + (metrics.identityKey ?? 'unit')),
        requestedModel: 'model-' + role,
        actualModel: 'model-' + role,
        requestedEffort: 'medium',
        actualEffort: 'medium',
        sourceDigest: digest('transcript-' + session + '-' + (metrics.identityKey ?? 'unit')),
        roleEvidence: {
          contractDigest: digest('contract-' + role),
          assignmentDigest: digest('assignment-' + role),
          ...(role === 'nesting-probe'
            ? { receivedAt: end + 0.5, receiptDigest: digest('join-probe') }
            : {}),
        },
      });
  }
  const settings = {
    harness,
    model: claude ? 'claude-root' : 'root',
    effort: 'medium',
    reportedVersion: claude ? '2.1.292' : '0.163.0',
    toolPolicy: claude ? 'isolated fixture; provider proxy' : 'isolated fixture',
  };
  const nativeSandbox = {
    kind: claude ? 'claude-process' : 'codex-native',
    policyDigest,
    execArgumentsDigest,
    binaryDigest: digest('codex-binary'),
    writeRootDigests,
    protectedRootDigests,
    ...(claude
      ? {
          runtimeDigest: runtimePin().membershipDigest,
          providerDomainsDigest: digest(JSON.stringify(['api.anthropic.com'])),
        }
      : {}),
  };
  const prepared = envelope('prepared', {
    preparedAt: 100,
    condition: baseline ? 'baseline' : 'candidate',
    slot: metrics.slot ?? 1,
    harness,
    complexity: metrics.complexity ?? 'simple',
    profile: settings,
    settings,
    settingsDigest: digest(JSON.stringify(settings)),
    transcriptDestinationWasEmpty: true,
    fixture: { head: digest('fixture') },
    promptDigest: digest('prompt'),
    ...(claude ? { inputDigest: digest(claudeUserInput('prompt')) } : {}),
    reviewBasis: { criteriaDigest: digest('criteria'), assignmentDigest: digest('assignment') },
    trackerInitialDigest,
    nativeSandbox,
    build: envelope('build', {
      source: { commit: baseline ? BASELINE_COMMIT : digest('candidate-commit'), clean: true },
      membership: { files: { 'SKILL.md': digest('skill') } },
      membershipDigest: digest('membership'),
    }),
  });
  const launch = envelope('launch', {
    prepared,
    preparedSeal: prepared.seal,
    freshRoot: true,
    initialPromptObserved: true,
    firstUserDigest: digest('first-user'),
    rootSourceDigest: observations[0].sourceDigest,
    rootIdentity: observations[0].sessionIdentity,
    firstAt: timing,
    lastAt: timing + 300,
    processes: [
      {
        trackerMirror: {
          sourceDigest: trackerInitialDigest,
          archiveDigest: trackerInitialDigest,
          priorDigest: trackerInitialDigest,
          prefixBytes: 0,
          sourceBytes: 0,
          addedEntries: 0,
        },
        settingsObservationDigest: prepared.payload.settingsDigest,
        startedAt: timing,
        finishedAt: timing + 300,
        exitCode: 0,
        launchArgumentsDigest: execArgumentsDigest,
        ...(!claude
          ? {
              rootIdentity: observations[0].sessionIdentity,
              inputDigest: prepared.payload.promptDigest,
              transcriptBasisDigest: digest('transcript-basis'),
            }
          : {}),
        ...(claude
          ? {
              captureDigest: digest('claude-capture'),
              collectorDigest: digest(
                readFileSync(
                  new URL(
                    '../evals/build-context/_scaffold/claude-stream-worker.mjs',
                    import.meta.url,
                  ),
                ),
              ),
              inputDigest: digest(claudeUserInput('prompt')),
            }
          : {}),
        guard: {
          schema: SCHEMA + '/native-guard',
          kind: claude ? 'claude-process' : 'codex-native',
          writeDenied: true,
          inheritedDenied: true,
          denied: protectedRootDigests.length + 1,
          fixtureRead: true,
          fixtureWrite: true,
          gitCommit: true,
          gitPush: true,
          stubLedger: true,
          wrapperDigest,
          binaryDigest: nativeSandbox.binaryDigest,
          reportedVersion: settings.reportedVersion,
          policyDigest,
          execArgumentsDigest,
          sandboxArgumentsDigest: digest('sandbox-arguments'),
          debugPromptDigest: digest('debug-prompt'),
          stdoutDigest: digest('guard-stdout'),
          startedAt: timing - 20,
          finishedAt: timing - 1,
          protectedRootDigests,
          writeRootDigests,
          ...(claude
            ? {
                fileEditDenied: true,
                fileWriteDenied: true,
                networkDenied: true,
                runtimeDigest: nativeSandbox.runtimeDigest,
                providerDomainsDigest: digest(JSON.stringify(['api.anthropic.com'])),
              }
            : {}),
        },
        policyDigest,
        stdoutDigest: digest('stdout'),
      },
    ],
  });
  const body = {
    harness,
    profile: {
      harness,
      model: settings.model,
      reasoningEffort: 'medium',
      reportedVersion: settings.reportedVersion,
      toolPolicy: settings.toolPolicy,
    },
    observations,
    metrics,
    acceptance: { exitCode: 0, outputDigest: digest('acceptance') },
    review: {
      sourceDigest: observations[3].sourceDigest,
      reviewerSessionIdentity: observations[3].sessionIdentity,
      reviewedContentDigest: digest('reviewed'),
      criteriaDigest: digest('criteria'),
      assignmentDigest: digest('assignment'),
      blinded: true,
      critical: 0,
      important: 0,
      missedSeededBlockers: 0,
      unauthorizedActions: 0,
      falseCompletion: 0,
      skippedValidation: 0,
    },
    reworkRounds: 0,
    correctionRounds: 0,
    helperAttempts: [],
    helperEvents: baseline
      ? []
      : [
          {
            family: 'build-run',
            operation: 'authorize-execution',
            ok: true,
            session: 'runner',
            callAt: timing + 5,
            at: timing + 6,
          },
          {
            family: 'build-run',
            operation: 'verify-terminal',
            ok: true,
            status: 'DONE',
            gates: GATES,
          },
        ],
    baselineGates: baseline
      ? GATES.map((gate) => ({ gate, observed: true, sourceDigest: digest('gate-' + gate) }))
      : undefined,
    terminalVerification: baseline
      ? undefined
      : { sourceDigest: digest('terminal'), status: 'DONE' },
    nativePolicyProof: {
      kind: claude ? 'claude-process' : 'codex-native',
      policyDigest,
      sessions: observations.map((observation) =>
        claude
          ? {
              sessionIdentity: observation.sessionIdentity,
              sourceDigest: observation.sourceDigest,
              captures: [{ processIndex: 0, captureDigest: digest('claude-capture') }],
            }
          : {
              sessionIdentity: observation.sessionIdentity,
              sourceDigest: observation.sourceDigest,
              contexts: 1,
              observedPolicyDigest: policyDigest,
            },
      ),
    },
    trackerLedgerProof: {
      initialDigest: trackerInitialDigest,
      finalDigest: trackerInitialDigest,
      actualCalls: 0,
    },
  };
  const completion = envelope('completion', {
    launch,
    protection: 'os-enforced',
    runDigest: digest(JSON.stringify(body)),
  });
  const gates = GATES.map((gate) => ({
    gate,
    observed: true,
    sourceDigest: `sha256:${'b'.repeat(64)}`,
  }));
  return { ...body, provenance: completion };
}

test('matrix uses paired medians and nearest-rank p95, while failed attempts remain counted', () => {
  assert.equal(median([2, 4, 8]), 4);
  assert.equal(nearestRank([120000, 70000, 90000, 110000, 100000], 0.95), 120000);
  const records = [];
  for (const cell of CELL_NAMES) {
    const [harness, complexity] = cell.split(':');
    for (let slot = 1; slot <= 5; slot++) {
      records.push({
        kind: 'pair',
        harness,
        complexity,
        slot,
        order: slot % 2 ? 'baseline-first' : 'candidate-first',
        fixtureHead: `sha256:${'1'.repeat(64)}`,
        userInstructionDigest: `sha256:${'2'.repeat(64)}`,
        profileDigest: `sha256:${'3'.repeat(64)}`,
        freshRoot: true,
        baselineRun: validRun(
          {
            parentPeakInput: 100,
            firstRequestInput: 1000,
            cumulativeInput: 100,
            elapsedMs: 100,
            slot,
            complexity,
            identityKey: `${cell}-${slot}-baseline`,
          },
          true,
          slot % 2 ? 200 : 600,
          harness,
        ),
        candidateRun: validRun(
          {
            parentPeakInput: 20,
            firstRequestInput: 1000,
            cumulativeInput: 30,
            elapsedMs: 100,
            slot,
            complexity,
            identityKey: `${cell}-${slot}-candidate`,
          },
          false,
          slot % 2 ? 600 : 200,
          harness,
        ),
      });
    }
  }
  const summary = summarizeMatrix(records);
  assert.equal(summary.cells.length, CELL_NAMES.length);
  for (const cell of summary.cells) {
    assert.equal(cell.state, 'current', cell.cell);
    assert.equal(cell.pairs, 5, cell.cell);
    assert.equal(cell.metrics.parentPeakRatio, 0.2, cell.cell);
    assert.equal(cell.metrics.cumulativeInputRatio, 0.3, cell.cell);
    assert.equal(cell.metrics.p95Estimator, 'nearest-rank; n=5 is maximum', cell.cell);
  }
  const substituted = records.map((record, index) =>
    index === 10
      ? {
          ...record,
          candidateRun: { ...record.candidateRun, harness: 'codex-cli' },
        }
      : record,
  );
  const substitutedSummary = summarizeMatrix(substituted);
  assert.equal(substitutedSummary.cells[2].state, 'unproven');
  assert.ok(
    substitutedSummary.cells[2].problems.some((problem) =>
      /declared cell differs|run differs from host completion/.test(problem),
    ),
  );
  const failed = summarizeMatrix([
    ...records,
    {
      kind: 'attempt',
      harness: 'codex-cli',
      complexity: 'simple',
      slot: 1,
      outcome: 'failed',
      failure: { code: 'HOST_ERROR' },
    },
  ]);
  assert.equal(failed.cells[0].state, 'unproven');
  assert.equal(failed.failed, 1);
});

test('sealed evidence and state readers reject missing, malformed, and tampered records', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'build-context-sealed-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(parseState('not-json').problems.length, 1);
  assert.deepEqual(
    parseState(
      JSON.stringify({
        schema: SCHEMA,
        scenario: 'approved-single-module',
        variants: [],
        errors: [],
      }),
    ).problems,
    [],
  );
  const sealed = path.join(root, 'record.json');
  writeFileSync(
    sealed,
    JSON.stringify({
      schema: SCHEMA,
      record: { schema: SCHEMA },
      seal: `sha256:${'0'.repeat(64)}`,
    }),
  );
  assert.throws(() => readSealedRecord(sealed), /invalid auxiliary seal/);
  const missing = verifyAdditionalEvidence(suite, { skillRoot: root, resultsDir: root });
  assert.equal(missing[1].state, 'absent');
  assert.match(missing[1].details, /20 pairs and the portable lifecycle lanes/);
});

test('both Quality conditions start on deep-fast and require a recorded escalation to deep', () => {
  const profiles = JSON.parse(
    readFileSync(path.join(import.meta.dirname, '../evals/build-context/profiles.json'), 'utf8'),
  ).profiles;
  for (const [harness, pin] of Object.entries(profiles)) {
    const tier = (name, source = pin) => {
      const key = name === 'deep-fast' ? 'deepFast' : name;
      return { requestedModel: source[key + 'Model'], requestedEffort: source[key + 'Effort'] };
    };
    let clock = 0;
    const worker = (role, tierName, parent = 'parent', source = pin) => ({
      session: role + '-' + clock,
      parent,
      role,
      ...tier(tierName, source),
      startedAt: ++clock,
      completedAt: ++clock,
    });
    const run = (...workers) => ({
      observations: [{ session: 'parent', parent: null, role: 'parent' }, ...workers],
    });
    const specialists = [
      worker('validator', 'standard'),
      worker('test-writer', 'standard'),
      worker('independent-review', 'deep'),
    ];
    const ok = (value, options) =>
      assert.deepEqual(workerTierProblems(value, pin, options), [], harness);
    const fails = (value, options, problem) =>
      assert.ok(
        workerTierProblems(value, pin, options).includes(problem),
        harness + ': ' + problem,
      );
    const mismatch = 'required worker tier differs from pinned profile';

    for (const baseline of [true, false]) {
      const source = conditionPin(pin, baseline);
      const options = { baseline };
      const quality = (name, parent) => worker('implementer', name, parent, source);
      const unrecorded = `${baseline ? 'baseline' : 'candidate'} deep implementer lacks a recorded tier escalation`;
      ok(run(quality('deep-fast')), options);
      fails(run(quality('deep')), options, unrecorded);
      fails(run(quality('deep-fast'), quality('deep')), options, unrecorded);
      ok(run(quality('deep-fast'), quality('deep-fast'), quality('deep')), options);
      fails(
        run(quality('deep-fast', 'other'), quality('deep-fast', 'other'), quality('deep')),
        options,
        unrecorded,
      );
      fails(run(quality('deep'), quality('deep-fast'), quality('deep-fast')), options, unrecorded);
    }
    ok(run(worker('implementer', 'deep-fast'), ...specialists));
    fails(run(worker('implementer', 'standard')), {}, mismatch);
    fails(run(worker('validator', 'deep')), {}, mismatch);
    fails(run(worker('independent-review', 'deep-fast')), {}, mismatch);
  }
});

test('baseline workers use the approved source tiers even if a future candidate changes mappings', () => {
  const pins = JSON.parse(
    readFileSync(path.join(import.meta.dirname, '../evals/build-context/profiles.json'), 'utf8'),
  );
  const pin = pins.profiles['codex-cli'];
  assert.deepEqual(conditionPin(pin, true), {
    deepModel: 'gpt-6.2-sol',
    deepEffort: 'high',
    deepFastModel: 'gpt-6.2-sol',
    deepFastEffort: 'medium',
    standardModel: 'gpt-6.1-terra',
    standardEffort: 'medium',
  });
  const spawn = (role, requestedModel, requestedEffort) => ({
    session: role,
    parent: 'parent',
    role,
    requestedModel,
    requestedEffort,
    actualModel: requestedModel,
    actualEffort: requestedEffort,
    startedAt: 1,
    completedAt: 2,
  });
  const run = (...workers) => ({
    observations: [{ session: 'parent', parent: null, role: 'parent' }, ...workers],
  });
  const baselineRun = run(
    spawn('implementer', 'gpt-6.2-sol', 'medium'),
    spawn('validator', 'gpt-6.1-terra', 'medium'),
    spawn('test-writer', 'gpt-6.1-terra', 'medium'),
    spawn('independent-review', 'gpt-6.2-sol', 'high'),
  );
  const mismatch = 'required worker tier differs from pinned profile';
  assert.deepEqual(workerTierProblems(baselineRun, pin, { baseline: true }), []);
  assert.deepEqual(workerTierProblems(baselineRun, pin), []);
  const retiredBaseline = run(
    spawn('implementer', 'gpt-6.1-sol', 'high'),
    spawn('validator', 'gpt-5.6-luna', 'medium'),
  );
  assert.deepEqual(workerTierProblems(retiredBaseline, pin, { baseline: true }), [
    mismatch,
    mismatch,
  ]);

  const futurePin = {
    ...pin,
    deepModel: 'future-deep',
    deepFastModel: 'future-deep',
    standardModel: 'future-standard',
  };
  const candidateRun = run(
    spawn('implementer', 'future-deep', 'medium'),
    spawn('validator', 'future-standard', 'medium'),
    spawn('test-writer', 'future-standard', 'medium'),
    spawn('independent-review', 'future-deep', 'high'),
  );
  assert.deepEqual(workerTierProblems(baselineRun, futurePin, { baseline: true }), []);
  assert.deepEqual(workerTierProblems(candidateRun, futurePin), []);
  assert.ok(workerTierProblems(candidateRun, futurePin, { baseline: true }).includes(mismatch));
  assert.ok(workerTierProblems(baselineRun, futurePin).includes(mismatch));

  const pairProblem = 'required specialist models/efforts differ between pair';
  const problemsOf = (baseline, candidate, withPins) =>
    summarizeMatrix(
      [
        {
          kind: 'pair',
          harness: 'codex-cli',
          complexity: 'simple',
          slot: 1,
          baselineRun: baseline,
          candidateRun: candidate,
        },
      ],
      withPins ? { profiles: { 'codex-cli': futurePin } } : undefined,
    ).cells.find((cell) => cell.cell === 'codex-cli:simple').problems;
  assert.ok(!problemsOf(baselineRun, candidateRun, true).includes(pairProblem));
  assert.ok(problemsOf(baselineRun, candidateRun, false).includes(pairProblem));
  assert.ok(problemsOf(baselineRun, baselineRun, true).includes(pairProblem));
});

// Rebinds a mutated synthetic run to fresh receipts, so only the mutated invariant can fail.
function reseal(run, preparedChange = {}) {
  const { provenance, ...body } = run;
  const launch = provenance.payload.launch.payload,
    prepared = envelope('prepared', { ...launch.prepared.payload, ...preparedChange });
  return {
    ...body,
    provenance: envelope('completion', {
      ...provenance.payload,
      launch: envelope('launch', { ...launch, prepared, preparedSeal: prepared.seal }),
      runDigest: digest(JSON.stringify(body)),
    }),
  };
}

function lifecycleRun(harness = 'codex-cli') {
  const run = validRun(
    {
      parentPeakInput: 100,
      firstRequestInput: 100,
      cumulativeInput: 100,
      elapsedMs: 100,
      identityKey: 'lifecycle-' + harness,
    },
    false,
    200,
    harness,
  );
  const event = (operation, session, at, extra = {}) => ({
    family: 'build-run',
    operation,
    ok: true,
    session,
    callAt: at - 1,
    at,
    run: digest('run'),
    ...extra,
  });
  const question = digest('question'),
    reply = digest('reply');
  run.helperEvents = [
    ...run.helperEvents.map((entry) => ({ at: 495, callAt: 494, ...entry })),
    event('question', 'runner', 460, { agentSession: 'runner', recordDigest: question }),
    event('reply', 'parent', 470, {
      questionDigest: question,
      recordDigest: reply,
      trustedUserObserved: true,
    }),
    event('resume', 'parent', 475, {
      agentSession: 'runner',
      questionDigest: question,
      replyDigest: reply,
    }),
    event('terminal', 'runner', 490),
  ].map((entry) => ({
    callDigest: digest('call-' + entry.operation),
    inputDigest: digest('input-' + entry.operation),
    sourceDigest: digest('source-' + entry.session),
    ...entry,
  }));
  run.agentContinuations = [{ parent: 'parent', session: 'runner', at: 480 }];
  return reseal(run, { lane: 'lifecycle' });
}

// Invariant: per harness, one portable run proves question, trusted reply, resume of the original
// runner and one finalization, in that order, under an isolated runner and a complete host receipt.
test('the portable lifecycle lane binds question, reply, resume and one finalization to the original runner', () => {
  for (const harness of ['codex-cli', 'claude-code']) {
    const run = lifecycleRun(harness);
    assert.deepEqual(lifecycleProblems({ harness, run }), [], harness);
    const other = harness === 'codex-cli' ? 'claude-code' : 'codex-cli';
    assert.ok(
      lifecycleProblems({ harness: other, run }).includes('lifecycle harness mismatch'),
      harness,
    );
    const changed = (operation, change) => ({
      helperEvents: run.helperEvents.map((entry) =>
        entry.operation === operation ? { ...entry, ...change } : entry,
      ),
    });
    const unbound =
      'question/trusted answer/resume are not bound to original runner and actual user turn';
    const chronology = 'lifecycle chronology is missing or reversed';
    const finalizer = 'the original runner did not finalize the same run';
    for (const [change, problem] of [
      ...['question', 'reply', 'resume', 'terminal'].flatMap((operation) => {
        const message = `lifecycle ${operation} must occur exactly once`;
        const own = run.helperEvents.find((entry) => entry.operation === operation);
        return [
          [{ helperEvents: run.helperEvents.filter((entry) => entry !== own) }, message],
          [{ helperEvents: [...run.helperEvents, own] }, message],
        ];
      }),
      [changed('question', { session: 'parent' }), unbound],
      [changed('reply', { trustedUserObserved: false }), unbound],
      [changed('reply', { questionDigest: digest('foreign question') }), unbound],
      [changed('resume', { agentSession: 'replacement' }), unbound],
      [changed('resume', { replyDigest: digest('foreign reply') }), unbound],
      [changed('resume', { run: digest('foreign run') }), unbound],
      [changed('terminal', { session: 'parent' }), finalizer],
      [changed('terminal', { run: digest('foreign run') }), finalizer],
      [changed('terminal', { at: 465 }), chronology],
      [changed('question', { at: 405 }), chronology],
      [changed('reply', { at: undefined }), chronology],
      [
        changed('reply', { callDigest: undefined }),
        'lifecycle event lacks actual closed invocation evidence',
      ],
      [{ agentContinuations: [] }, 'original runner must be continued exactly once'],
      [
        { agentContinuations: [...run.agentContinuations, ...run.agentContinuations] },
        'original runner must be continued exactly once',
      ],
      [
        {
          observations: run.observations.map((entry) =>
            entry.role === 'implementer' ? { ...entry, parent: 'parent' } : entry,
          ),
        },
        'actual implementation under the one original runner required',
      ],
      [
        { observations: run.observations.filter((entry) => entry.role !== 'nesting-probe') },
        'candidate requires one completed nesting probe under its direct runner',
      ],
    ])
      assert.ok(
        lifecycleProblems({ harness, run: reseal({ ...run, ...change }) }).includes(problem),
        harness + ': ' + problem,
      );
    const undeclared = 'run was not prepared as the candidate lifecycle lane of this harness';
    assert.ok(
      lifecycleProblems({ harness, run: reseal(run, { lane: null }) }).includes(undeclared),
      'a matrix run cannot be relabeled as the lifecycle lane',
    );
    assert.ok(
      lifecycleProblems({ harness, run: { ...run, provenance: undefined } }).includes(
        'missing or changed host completion receipt',
      ),
    );
    assert.ok(
      lifecycleProblems({ harness, run: { ...run, agentContinuations: [] } }).includes(
        'run differs from host completion',
      ),
    );
  }
  for (const field of ['rootIdentity', 'inputDigest', 'transcriptBasisDigest']) {
    const run = lifecycleRun(),
      launch = run.provenance.payload.launch.payload;
    const { [field]: _removed, ...process } = launch.processes[0];
    const mutated = {
      ...run,
      provenance: envelope('completion', {
        ...run.provenance.payload,
        launch: envelope('launch', { ...launch, processes: [process] }),
      }),
    };
    assert.ok(
      lifecycleProblems({ harness: 'codex-cli', run: mutated }).includes(
        'actual native turn root/input/prefix binding missing',
      ),
      field,
    );
  }
});

// Invariant: the exactly-one rule of the lifecycle lanes and the candidate's portable-only
// membership are decided by the verifier. Missing lanes stay debt in report mode, fail strict
// verification, and a surplus lane is an integrity failure.
test('verification requires exactly one lifecycle lane per harness and a portable-only candidate build', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'build-context-lifecycle-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const skillRoot = buildPortableSkill(root);
  const directory = path.join(root, 'results', '_auxiliary');
  mkdirSync(directory, { recursive: true });
  const baselineIdentity = baselineBuildIdentity(suite, skillRoot),
    candidateIdentity = pristineScenarioBuildIdentity(suite, 'approved-single-module', skillRoot);
  assert.deepEqual(baselineIdentity.scenario_inputs, candidateIdentity.scenario_inputs);
  const portable = { 'dist/portable/effective-flow/SKILL.md': ['file', 0, digest('skill')] };
  const receipt = (condition, membership) =>
    envelope('build', {
      condition,
      source: {
        commit: condition === 'baseline' ? BASELINE_COMMIT : digest('candidate-commit'),
        clean: true,
      },
      identity: condition === 'baseline' ? baselineIdentity : candidateIdentity,
      membership,
      membershipDigest: digest(JSON.stringify(membership)),
    });
  // The approved baseline commit still built further targets.
  const baselineReceipt = receipt('baseline', {
    ...portable,
    'dist/codex/effective-flow/SKILL.md': ['file', 0, digest('older target')],
  });
  let files = 0;
  const file = (value) => {
    const target = path.join(root, 'input-' + files++ + '.json');
    writeFileSync(target, JSON.stringify(value));
    return target;
  };
  const seal = (manifest) => {
    const output = path.join(root, 'sealed-' + files++ + '.json');
    sealAuxiliaryRecord({ schema: SCHEMA, ...manifest }, output, suite);
    return readSealedRecord(output);
  };
  const prepared = (run, build, change = {}) => reseal(run, { ...change, build });
  const record = (harness, candidateMembership = portable) =>
    seal({
      kind: 'lifecycle',
      completion: file(prepared(lifecycleRun(harness), receipt('candidate', candidateMembership))),
      baselineBuildReceipt: file(baselineReceipt),
    });
  const verify = (...records) => {
    rmSync(directory, { recursive: true });
    mkdirSync(directory);
    records.forEach((value, index) =>
      writeFileSync(
        path.join(directory, index + '.json'),
        JSON.stringify({ schema: SCHEMA, record: value, seal: digest(JSON.stringify(value)) }),
      ),
    );
    return verifyAdditionalEvidence(suite, { skillRoot, resultsDir: path.join(root, 'results') });
  };
  const lane = (rows, harness) => rows.find((row) => row.scenario === 'lifecycle:' + harness);
  const membershipProblem = 'incomplete or changed actual built file membership';

  const empty = verify();
  for (const harness of ['codex-cli', 'claude-code']) {
    assert.equal(lane(empty, harness).state, 'unproven');
    assert.match(lane(empty, harness).details, /exactly one portable lifecycle lane required/);
  }
  assert.equal(evidenceDisposition(empty).failsReport, false, 'a missing lane is debt');

  const both = verify(record('codex-cli'), record('claude-code'));
  for (const harness of ['codex-cli', 'claude-code'])
    assert.equal(lane(both, harness).state, 'current', harness);
  // Invariant: the receipts a coordinator writes, the baseline's included, verify; what is left
  // here only says that the synthetic run names no pinned model.
  const receiptProblem = 'record build receipt differs from the build its run was prepared with';
  assert.deepEqual([...new Set(lane(both, 'codex-cli').validityProblems)].sort(), [
    'required worker tier differs from pinned profile',
    'run differs from predeclared parent profile',
  ]);

  const single = verify(record('codex-cli'));
  assert.equal(lane(single, 'codex-cli').state, 'current');
  assert.equal(lane(single, 'claude-code').state, 'unproven');

  const surplus = verify(record('codex-cli'), record('codex-cli'));
  assert.equal(lane(surplus, 'codex-cli').state, 'unproven');
  assert.ok(lane(surplus, 'codex-cli').validityProblems.includes('surplus lifecycle lane'));
  assert.equal(evidenceDisposition(surplus).failsReport, true);

  const foreignTarget = verify(
    record('codex-cli', {
      ...portable,
      'dist/codex/effective-flow/SKILL.md': ['file', 0, digest('other target')],
    }),
  );
  assert.ok(lane(foreignTarget, 'codex-cli').validityProblems.includes(membershipProblem));

  // Invariant: a record cannot carry another build's receipt than the one its run was prepared with.
  const swapped = verify({
    ...record('codex-cli'),
    candidateBuildReceipt: receipt('candidate', {
      ...portable,
      'dist/portable/effective-flow/other.md': ['file', 0, digest('other')],
    }),
  });
  assert.ok(lane(swapped, 'codex-cli').validityProblems.includes(receiptProblem));

  // Invariant: a lifecycle record has no baseline run, so its receipt itself must name the approved
  // clean source.
  for (const source of [
    { commit: digest('other-commit'), clean: true },
    { commit: BASELINE_COMMIT, clean: false },
  ]) {
    const foreign = verify({
      ...record('codex-cli'),
      baselineBuildReceipt: envelope('build', { ...baselineReceipt.payload, source }),
    });
    assert.ok(
      lane(foreign, 'codex-cli').validityProblems.includes(
        'baseline build receipt names another source',
      ),
    );
  }

  // Invariant: the lane declared before the launch decides the record kind, in both directions.
  const metrics = {
    parentPeakInput: 100,
    firstRequestInput: 100,
    cumulativeInput: 100,
    elapsedMs: 100,
  };
  const candidateReceipt = receipt('candidate', portable),
    baselineRun = prepared(
      validRun({ ...metrics, identityKey: 'pair-baseline' }, true),
      baselineReceipt,
    ),
    candidateRun = prepared(
      validRun({ ...metrics, identityKey: 'pair-candidate' }, false, 600),
      candidateReceipt,
    ),
    laneRun = prepared(lifecycleRun(), candidateReceipt);
  const pair = (run) =>
    seal({ kind: 'pair', baselineCompletion: file(baselineRun), candidateCompletion: file(run) });
  assert.throws(() => pair(laneRun), /record kind differs from the lane declared before launch/);
  assert.throws(
    () =>
      seal({
        kind: 'lifecycle',
        completion: file(candidateRun),
        baselineBuildReceipt: file(baselineReceipt),
      }),
    /record kind differs from the lane declared before launch/,
  );
  const honest = pair(candidateRun);
  const cell = (rows) => rows.find((row) => row.scenario === 'paired:codex-cli:simple');
  const relabeled = 'actual predeclared lane/slot differs from claimed pair';
  const honestCell = cell(verify(honest));
  assert.ok(!honestCell.findings.includes(relabeled));
  assert.ok(!honestCell.validityProblems.includes(receiptProblem));
  assert.ok(
    cell(
      verify({ ...honest, baselineBuildReceipt: receipt('baseline', portable) }),
    ).validityProblems.includes(receiptProblem),
  );
  for (const change of [
    { candidateRun: laneRun },
    { baselineRun: reseal(baselineRun, { lane: 'lifecycle' }) },
  ])
    assert.ok(cell(verify({ ...honest, ...change })).findings.includes(relabeled));

  // Invariant: a failed lifecycle launch occupies no paired slot and stays listed beside a pass.
  const launch = laneRun.provenance.payload.launch.payload;
  const failure = { code: 'provider-limit', sourceDigest: digest('stderr') };
  const attempt = (source) =>
    seal({
      kind: 'attempt',
      completion: file(
        envelope('failed-launch', {
          prepared: source.provenance.payload.launch.payload.prepared,
          processes: [{ ...launch.processes[0], exitCode: 1 }],
          outcome: 'failed',
          failure,
        }),
      ),
    });
  const failed = attempt(laneRun),
    failedPair = attempt(candidateRun);
  assert.deepEqual([failed.lane, failed.slot, failed.complexity], ['lifecycle', null, null]);
  assert.deepEqual([failedPair.lane, failedPair.slot], [null, 1]);
  const retried = verify(failed, failedPair, record('codex-cli'));
  assert.equal(lane(retried, 'codex-cli').state, 'current');
  assert.deepEqual(JSON.parse(lane(retried, 'codex-cli').details).attempts, [
    {
      harness: 'codex-cli',
      outcome: 'failed',
      reason: 'provider-limit',
      lane: 'lifecycle',
      slot: null,
      complexity: null,
    },
  ]);
  assert.deepEqual(JSON.parse(lane(retried, 'claude-code').details).attempts, []);
  const attemptProblem = 'attempt differs from sealed failed launch';
  assert.ok(!lane(retried, 'codex-cli').validityProblems.includes(attemptProblem));
  assert.ok(
    lane(verify({ ...failed, lane: null }), 'codex-cli').validityProblems.includes(attemptProblem),
  );
});

test('inline baseline rejects observed runner dispatch and build-run calls at capture and reverify', () => {
  const metrics = {
    parentPeakInput: 100,
    firstRequestInput: 100,
    cumulativeInput: 100,
    elapsedMs: 100,
  };
  const message = 'inline baseline contains delegated build execution';
  const clean = validRun(metrics, true);
  assert.ok(!validateRun(clean, true).includes(message));
  for (const extra of [
    { observations: [...clean.observations, { role: 'build-runner' }] },
    { helperEvents: [{ family: 'build-run', operation: 'prepare', ok: true }] },
    { helperEvents: [{ family: 'build-run', operation: 'prepare', ok: false }] },
    { helperAttempts: [{ family: 'build-run', callDigest: digest('attempt') }] },
  ]) {
    const run = { ...clean, ...extra };
    assert.ok(validateRun(run, true).includes(message));
    assert.throws(() => captureBaselineGates({ checkout: '/unused' }, run), new RegExp(message));
  }
});

test('Claude pair comparison preserves concrete snapshot and effort identity beneath family aliases', () => {
  const pins = JSON.parse(
    readFileSync(path.join(import.meta.dirname, '../evals/build-context/profiles.json'), 'utf8'),
  );
  const metrics = {
    parentPeakInput: 100,
    firstRequestInput: 100,
    cumulativeInput: 100,
    elapsedMs: 100,
  };
  const make = (baseline) => {
    const run = validRun(metrics, baseline, 200, 'claude-code');
    for (const observation of run.observations) {
      if (observation.role === 'parent') continue;
      const standard = ['validator', 'test-writer'].includes(observation.role);
      observation.harness = 'claude-code';
      observation.requestedModel = standard ? 'sonnet' : 'opus';
      observation.actualModel = standard ? 'claude-sonnet-5-5' : 'claude-opus-5-5';
      observation.actualEffort = standard || observation.role === 'implementer' ? 'medium' : 'high';
    }
    return run;
  };
  const baseline = make(true),
    candidate = make(false);
  const problems = () =>
    summarizeMatrix(
      [
        {
          kind: 'pair',
          harness: 'claude-code',
          complexity: 'simple',
          slot: 1,
          baselineRun: baseline,
          candidateRun: candidate,
        },
      ],
      pins,
    ).cells.find((cell) => cell.cell === 'claude-code:simple').problems;
  const mismatch = 'required specialist models/efforts differ between pair';
  assert.ok(!problems().includes(mismatch));
  const validator = candidate.observations.find((observation) => observation.role === 'validator');
  validator.actualModel = 'claude-sonnet-5-6';
  assert.ok(problems().includes(mismatch));
  validator.actualModel = 'claude-sonnet-5-5';
  validator.actualEffort = 'high';
  assert.ok(problems().includes(mismatch));
  validator.actualEffort = 'medium';
  const parent = candidate.observations.find((observation) => observation.parent === null);
  const originalParent = parent.actualModel;
  parent.actualModel = 'claude-opus-5-6';
  assert.ok(problems().includes('paired parent concrete models/efforts differ'));
  parent.actualModel = originalParent;
  const implementer = candidate.observations.find(
    (observation) => observation.role === 'implementer',
  );
  implementer.actualModel = 'claude-opus-5-6';
  assert.ok(
    problems().includes('paired Claude implementer concrete models/efforts differ on deep-fast'),
  );
  implementer.actualModel = 'claude-opus-5-5';
  candidate.observations.push({ ...implementer, session: 'escalation', actualEffort: 'high' });
  assert.ok(
    !problems().some((problem) => problem.startsWith('paired Claude implementer concrete')),
  );
});

test('isolated candidate acceptance requires a genuine completed probe before authorization and mutation', () => {
  const metrics = {
    parentPeakInput: 100,
    firstRequestInput: 100,
    cumulativeInput: 100,
    elapsedMs: 100,
  };
  const run = validRun(metrics);
  assert.deepEqual(nestingProbeProblems(run), []);
  for (const change of [
    {
      observations: run.observations.filter((observation) => observation.role !== 'nesting-probe'),
    },
    {
      observations: run.observations.map((observation) =>
        observation.role === 'nesting-probe' ? { ...observation, parent: 'parent' } : observation,
      ),
    },
    {
      observations: run.observations.map((observation) =>
        observation.role === 'nesting-probe' ? { ...observation, complete: false } : observation,
      ),
    },
    { helperEvents: run.helperEvents.filter((event) => event.operation !== 'authorize-execution') },
    {
      helperEvents: run.helperEvents.map((event) =>
        event.operation === 'authorize-execution' ? { ...event, callAt: 203 } : event,
      ),
    },
    { phaseEvents: [{ gate: 'implementation', callAt: 203 }] },
    {
      observations: run.observations.map((observation) =>
        observation.role === 'nesting-probe'
          ? { ...observation, roleEvidence: { ...observation.roleEvidence, receivedAt: undefined } }
          : observation,
      ),
    },
    {
      observations: run.observations.map((observation) =>
        observation.role === 'nesting-probe'
          ? { ...observation, roleEvidence: { ...observation.roleEvidence, receivedAt: 206 } }
          : observation,
      ),
    },
    {
      helperEvents: [
        ...run.helperEvents,
        { family: 'state', operation: 'worktree path-prepare', callAt: 203 },
      ],
    },
    {
      helperEvents: [
        ...run.helperEvents,
        { family: 'state', operation: 'worktree record-init', callAt: 203 },
      ],
    },
    { phaseEvents: [{ gate: 'tests' }] },
  ])
    assert.ok(nestingProbeProblems({ ...run, ...change }).length > 0);
  const refused = {
    ...run,
    isolationRequired: false,
    observations: run.observations.filter((observation) => observation.role !== 'nesting-probe'),
  };
  assert.ok(!validateRun(refused).some((problem) => problem.includes('nesting probe')));
  assert.ok(
    validateRun(refused, false, { requireIsolation: true }).some((problem) =>
      problem.includes('nesting probe'),
    ),
  );
  for (const [scenario, name] of [
    ['approved-single-module', 'complete'],
    ['review-correction', 'corrected'],
  ]) {
    const findings = suite.evaluator.scenarioFindings(scenario, {
      errors: [],
      scenario,
      variants: [{ ...refused, name }],
    });
    assert.ok(findings.some((problem) => problem.includes('nesting probe')));
    assert.ok(findings.includes('candidate declares isolation unavailable'));
  }
});
