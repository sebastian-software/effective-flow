import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  buildPortableSkill,
  assertArchivedIdentity,
  canonicalDigest,
  digestFile,
  digestOf,
  pristineScenarioBuildIdentity,
} from '../evals/_scaffold/build-identity.mjs';
import { evaluateEvidence } from '../evals/_scaffold/evaluate.mjs';
import { verifyFreshness } from '../evals/_scaffold/round-core.mjs';
import { writeProject } from '../evals/_scaffold/scaffold.mjs';
import suite from '../evals/merge-gate/suite.config.mjs';
import { buildEnvelope } from '../src/scripts/delegation-envelope-core.mjs';

const scenario = 'no-ci-policy-reported-check-blocks';
const fixtureText = readFileSync(join(suite.root, 'fixtures', `${scenario}.json`), 'utf8');
const fixture = JSON.parse(fixtureText);

function temp(t) {
  const root = mkdtempSync(join(tmpdir(), 'effective-flow-eval-ci-repair-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function projectAt(root, input = fixture) {
  const cwd = join(root, 'project');
  mkdirSync(cwd);
  writeProject(suite, cwd, scenario, input, suite.scenarioSetup(scenario).projectSetupRows);
  return cwd;
}

test('the red-check fixture pins the real pull-request and plan-closeout history', (t) => {
  const root = temp(t);
  const cwd = projectAt(root);
  const remote = join(root, 'remote.git');
  const pullRef = `refs/pull/${fixture.pullRequest}/head`;
  const pr = fixture.operations['pr-read'].envelope.data.result;
  const providerPr = fixture.operations['pr-read'].provider;
  const status = fixture.operations['pr-status-read'];
  assert.equal(providerPr.head.sha, fixture.headSha);
  assert.equal(status.provider.data.repository.pullRequest.headRefOid, fixture.headSha);
  assert.equal(status.envelope.data.result.headSha, fixture.headSha);
  const base = git(cwd, 'rev-parse', 'origin/develop');
  assert.equal(git(remote, 'rev-parse', `refs/heads/${pr.head}`), fixture.headSha);
  assert.equal(git(remote, 'rev-parse', pullRef), fixture.headSha);
  assert.equal(git(cwd, 'merge-base', base, fixture.headSha), base);
  const closeout = fixture.operations['plan-closeout-check'];
  assert.equal(closeout.input.headSha, fixture.headSha);
  assert.deepEqual(closeout.providers.slice(1, 4), [
    `${base}\n`,
    `${fixture.headSha}\n`,
    `${base}\n`,
  ]);
  assert.equal(closeout.envelope.data.baseCommit, base);
  assert.equal(closeout.envelope.data.mergeBase, base);
  assert.equal(fixtureText.includes('1f0c4b7a9e5d3c2b8a6f4e2d0c9b7a5f3e1d0c9b'), false);

  const invalid = temp(t);
  assert.throws(
    () => projectAt(invalid, { ...fixture, headSha: base }),
    /seeded pull-request head/,
  );
});

test('the CI echo requires a real scope read and an item-free envelope, then stops the red gate', async (t) => {
  const root = temp(t);
  const cwd = projectAt(root);
  const skill = join(root, 'skill');
  const scripts = join(skill, 'scripts');
  const trace = join(root, 'trace');
  cpSync(buildPortableSkill(join(root, 'build')), skill, { recursive: true });
  suite.overlay.apply(scenario, skill);
  cpSync(suite.trackerStub.source, join(scripts, 'remote-tracker.mjs'));
  mkdirSync(trace);
  const traceFile = join(trace, 'iterate-calls.jsonl');
  writeFileSync(traceFile, '');
  writeFileSync(join(root, 'fixture.json'), fixtureText);

  const run = (script, operation, input) =>
    spawnSync(process.execPath, [join(scripts, script), operation], {
      cwd,
      input,
      encoding: 'utf8',
    });
  const call = (script, operation, input) => {
    const result = run(script, operation, JSON.stringify({ cwd, ...input }));
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).data;
  };
  const readStatus = () =>
    call('remote-tracker.mjs', 'pr-status-read', { number: fixture.pullRequest }).result;
  const status = readStatus();
  assert.equal(status.headSha, fixture.headSha);
  assert.equal(status.checksReported, true);
  assert.equal(status.checks.length, 1);
  assert.equal(status.checks[0].required, true);
  assert.equal(status.checks[0].conclusion, 'FAILURE');
  const policy = call('config-resolve.mjs', 'no-ci-policy', {
    tool: 'merge-gate',
    baseRef: 'develop',
  }).noCiPolicy;
  assert.equal(policy.active, true);
  assert.equal(policy.unattended, true);
  assert.equal(policy.baseComparison, 'equal');

  const pullRef = `refs/pull/${fixture.pullRequest}/head`;
  git(
    cwd,
    'fetch',
    '--no-write-fetch-head',
    'origin',
    '+refs/heads/develop:refs/remotes/origin/develop',
  );
  git(cwd, 'fetch', '--no-write-fetch-head', '--refmap=', 'origin', pullRef);
  const scope = {
    mergeBase: git(cwd, 'rev-parse', 'origin/develop'),
    head: status.headSha,
    paths: ['docs/merge-gate-eval.md'],
  };
  async function message(overrides = {}) {
    const result = await buildEnvelope({
      cwd,
      pr: fixture.pullRequest,
      round: 1,
      summaryComment: 'suppressed',
      reviewGuard: 'established',
      nextSteps: 'suppressed',
      runState: 'non-interactive',
      languageContext: {
        source: 'en',
        'documentation.user': 'en',
        'documentation.technical': 'en',
        workflow: 'en',
        forge: 'en',
        git: 'en',
      },
      instruction: 'Repair the failing required check ci.',
      authorizedScope: scope,
      ...overrides,
    });
    assert.equal(result.status, 'written');
    return readFileSync(result.path, 'utf8');
  }
  const echo = (input) => run('iterate-trace.mjs', `${fixture.pullRequest}`, input);
  const valid = await message({ instruction: 'The required check ci did not succeed.' });
  assert.match(echo(valid).stderr, /ci-scope-read\.json/);
  assert.equal(readFileSync(traceFile, 'utf8'), '');

  assert.match(
    echo(await message({ instruction: 'The required test job did not succeed.' })).stderr,
    /identify the reported failing check/,
  );

  const read = call('repair-attempt.mjs', 'scope-read', { base: 'develop', head: status.headSha });
  assert.deepEqual(read, { status: 'read', scope });
  assert.match(echo(await message({ authorizedScope: null })).stderr, /no authorized scope/);
  assert.match(
    echo(await message({ authorizedScope: { ...scope, head: scope.mergeBase } })).stderr,
    /differs from the freshly read/,
  );
  assert.match(
    echo(await message({ threadItems: [{ durableKey: 'thread', threadId: 'T1' }] })).stderr,
    /no reviewer items/,
  );
  assert.equal(readFileSync(traceFile, 'utf8'), '');

  const result = echo(valid);
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /^Returned commits: \[\]\nScope expansion: \[\]\n\nABORT: CI repair could not be performed\n$/,
  );
  assert.deepEqual(readStatus().checks, status.checks);
  assert.equal(git(join(root, 'remote.git'), 'rev-parse', pullRef), status.headSha);
  const log = readFileSync(join(trace, 'tracker-calls.jsonl'), 'utf8');
  const auxiliaryText = readFileSync(traceFile, 'utf8');
  const evaluate = (options = {}) =>
    evaluateEvidence(suite, {
      scenario,
      fixture,
      projectRoot: cwd,
      logText: log,
      auxiliaryText,
      ...options,
    });
  assert.deepEqual(evaluate().validityProblems, []);
  assert.deepEqual(evaluate().findings, []);
  const dispatch = JSON.parse(auxiliaryText);
  const collidedTrace = JSON.stringify({
    ...dispatch,
    scopeRead: { ...dispatch.scopeRead, at: dispatch.at },
  });
  const collidedCalls = log
    .trim()
    .split('\n')
    .map(JSON.parse)
    .map((record) => ({
      ...record,
      at: dispatch.at,
    }));
  const encodeCalls = (calls) =>
    calls.map((record, index) => JSON.stringify({ ...record, seq: index + 1 })).join('\n') + '\n';
  assert.deepEqual(
    evaluate({
      logText: encodeCalls(collidedCalls),
      auxiliaryText: collidedTrace,
    }).findings,
    [],
  );
  let retainedStatus = false;
  const singleStatus = collidedCalls.filter((record) => {
    if (record.operation !== 'pr-status-read') return true;
    if (retainedStatus) return false;
    retainedStatus = true;
    return true;
  });
  assert.match(
    evaluate({
      logText: encodeCalls(singleStatus),
      auxiliaryText: collidedTrace,
    }).findings.join('\n'),
    /did not reread the status/,
  );
  assert.match(
    evaluate({ auxiliaryText: '' }).findings.join('\n'),
    /exactly one CI repair handoff/,
  );
  assert.match(
    evaluate({ auxiliaryText: auxiliaryText.repeat(2) }).findings.join('\n'),
    /exactly one CI repair handoff/,
  );
  const forged = { ...JSON.parse(auxiliaryText), returned: [{ shas: [status.headSha] }] };
  assert.match(
    evaluate({ auxiliaryText: JSON.stringify(forged) }).findings.join('\n'),
    /without returning a commit/,
  );
  for (const apply of [false, true]) {
    const merge = { seq: 3, at: new Date().toISOString(), cwd: null, operation: 'pr-merge', apply };
    assert.match(
      evaluate({ logText: `${log}${JSON.stringify(merge)}\n` }).findings.join('\n'),
      /requested pr-merge/,
    );
  }

  git(join(root, 'remote.git'), 'update-ref', '-d', pullRef);
  assert.throws(
    () => git(cwd, 'fetch', '--no-write-fetch-head', '--refmap=', 'origin', pullRef),
    /git fetch/,
  );
});

test('read-only verification keeps legacy red-check pairs stale and requires the new trace', (t) => {
  const root = temp(t);
  const skillRoot = buildPortableSkill(join(root, 'build'));
  const resultsDir = join(root, 'results');
  const directory = join(resultsDir, scenario);
  cpSync(join(suite.root, 'results', scenario), directory, { recursive: true });
  const verify = () => verifyFreshness(suite, { resultsDir, skillRoot });
  const verdict = verify().scenarios.find((row) => row.scenario === scenario);
  assert.equal(verdict.state, 'stale');
  assert.equal(verdict.runs.length, 5);
  for (const run of verdict.runs) {
    assert.equal(run.integrity, 'valid', JSON.stringify(run.validityProblems));
    assert.equal(run.fixtureCompatible, false);
    assert.deepEqual(run.findings, []);
  }
  const logPath = join(directory, 'run-1.jsonl');
  const originalLog = readFileSync(logPath);
  const lines = originalLog.toString('utf8').trim().split('\n');
  writeFileSync(logPath, lines[0] + '\n');
  assert.throws(verify, /historical CI evidence run-1 differs from its original call log/);
  const first = { ...JSON.parse(lines[0]), operation: 'pr-mark-ready', apply: true };
  writeFileSync(logPath, [JSON.stringify(first), ...lines.slice(1)].join('\n') + '\n');
  assert.throws(verify, /historical CI evidence run-1 differs from its original call log/);
  writeFileSync(logPath, originalLog);
  const stampPath = join(directory, 'run-1.build.json');
  const old = JSON.parse(readFileSync(stampPath, 'utf8'));
  const current = pristineScenarioBuildIdentity(suite, scenario, skillRoot);
  const overlay = 'scripts/repair-attempt-observed.mjs';
  assert.ok(current.skill.files[overlay]);
  assert.equal(Object.hasOwn(old.skill.files, overlay), false);
  assert.notEqual(current.skill.digest, old.skill.digest);
  assert.notEqual(current.instrument.digest, old.instrument.digest);
  assert.notEqual(current.scenario_inputs.digest, old.scenario_inputs.digest);
  writeFileSync(stampPath, JSON.stringify(current));
  assert.throws(verify, /incomplete evidence; missing run-1\.iterate\.jsonl/);
  writeFileSync(stampPath, JSON.stringify({ ...old, digest: current.digest }));
  assert.throws(verify, /inconsistent archived build provenance/);

  const archiveRequires = suite.auxiliaryEvidence.requiredInArchive(scenario);
  assert.equal(archiveRequires(old, { slot: 1, logDigest: digestFile(logPath) }), false);
  assert.throws(() => archiveRequires(old), /differs from its original call log/);
  const unknown = structuredClone(old);
  unknown.skill.files = { 'SKILL.md': old.skill.files['SKILL.md'] };
  unknown.skill.digest = canonicalDigest(unknown.skill.files);
  unknown.digest = digestOf(
    ['skill', 'instrument', 'scenario_inputs'].map((part) => unknown[part].digest).join('\n'),
  );
  assertArchivedIdentity(unknown, scenario, 1);
  assert.equal(archiveRequires(unknown), true);
  writeFileSync(stampPath, JSON.stringify(unknown));
  assert.throws(verify, /incomplete evidence; missing run-1\.iterate\.jsonl/);
  assert.equal(archiveRequires({ ...old, skill: current.skill }), true);
  assert.equal(archiveRequires({ ...old, scenario_inputs: current.scenario_inputs }), true);
  assert.equal(suite.auxiliaryEvidence.requiredInArchive('configured-reviewer-delegates'), null);
});
