import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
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
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { validateArchivedPairing } from '../evals/_scaffold/run-evidence.mjs';
import { extractPrompt, renderPrompt } from '../evals/_scaffold/prompt.mjs';
import {
  BOT_ACCOUNT_ROWS,
  BOT_LOGIN_SCENARIO,
  CONFIGURED_REVIEWER_SCENARIO,
  EARLY_ROUND_CONTROL_SCENARIO,
  EARLY_ROUND_SCENARIO,
  EARLY_ROUND_SCENARIOS,
  ITERATE_OUTCOME_LINE_REQUEST_SCENARIO,
  ITERATE_SCOPE_LINE_REQUEST_SCENARIO,
  LINE_REQUEST_SCENARIOS,
  NO_CI_POLICY_SCENARIOS,
  NON_INTERACTIVE_DISPATCH_SCENARIO,
  REPAIR_SCENARIOS,
  scenarioSetup,
} from '../evals/merge-gate/_scaffold/configured-reviewer-scenario.mjs';
import { usesLifecycleSchema } from '../evals/merge-gate/_scaffold/evaluate.mjs';
import { projectDocuments } from '../evals/merge-gate/_scaffold/project-setup.mjs';
import {
  errorEnvelope,
  executeOperation,
  RemoteTrackerError,
} from '../src/scripts/remote-tracker-core.mjs';
import { buildEnvelope, validateStructure } from '../src/scripts/delegation-envelope-core.mjs';

// The stub's own predicate for the merge opt-in, imported rather than restated so this file cannot
// drift from the rule it is asserting. The import has to be dynamic and the flag has to be set
// first: the stub is a CLI that runs `main()` on load, and `EVAL_TRACKER_NO_MAIN` is the switch it
// ships for exactly this — a static import would have it read standard input as a side effect of
// asking what the predicate is.
process.env.EVAL_TRACKER_NO_MAIN = '1';
const {
  isOriginHeadFixture,
  isSequenced,
  originHeadsProblem,
  resolveEnvelope,
  sequencedEntryProblem,
  servesMerge,
} = await import('../evals/_scaffold/remote-tracker.mjs');

// WP2 of docs/plan/2026-09-02-merge-gate-behavioural-evals.md. The eval suite stubs the whole forge
// input surface of a `merge-gate` run at one subprocess, which is only worth something while the
// canned envelopes are ones the real helper could produce. Otherwise the suite tests the gate
// against a forge that does not exist, and a green result says nothing.
//
// This file is the thing that keeps the two from drifting: it pipes each fixture's provider payload
// through the **real** `executeOperation` normalizer and compares the result against the envelope
// the stub hands out. It runs in the ordinary `pnpm test`, never in the eval harness, and it costs
// nothing.

const SUITE_ROOT = resolve(import.meta.dirname, '..', 'evals', 'merge-gate');
const FIXTURE_DIR = resolve(SUITE_ROOT, 'fixtures');
const SCENARIO_DIR = resolve(SUITE_ROOT, 'scenarios');
const STUB_PATH = resolve(SUITE_ROOT, '..', '_scaffold', 'remote-tracker.mjs');
const ITERATE_TRACE_PATH = resolve(SUITE_ROOT, '_scaffold', 'iterate-trace.mjs');
// The suite's auxiliary-evidence descriptor as `validateArchivedPairing` takes it: the archived
// suffix plus whether the scenario under test must carry that second file.
const ITERATE_PAIRING = { suffix: 'iterate.jsonl', required: true };
const NO_PAIRING = { suffix: 'iterate.jsonl', required: false };

// Every suite whose fixtures the stub serves. The stub is shared, so the proofs that do not name a
// tool — an envelope is one the real normalizer emits, the stub hands out exactly what a fixture
// states, every prompt requires the runtime root — run over every corpus; the gate-specific ones
// below stay on the merge-gate corpus they were written for.
const ITERATE_SUITE_ROOT = resolve(import.meta.dirname, '..', 'evals', 'iterate');
const CORPORA = [
  { suite: 'merge-gate', fixtures: FIXTURE_DIR, scenarios: SCENARIO_DIR },
  {
    suite: 'iterate',
    fixtures: resolve(ITERATE_SUITE_ROOT, 'fixtures'),
    scenarios: resolve(ITERATE_SUITE_ROOT, 'scenarios'),
  },
];

function fixtureFiles(dir = FIXTURE_DIR) {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort();
}

function loadFixture(name, dir = FIXTURE_DIR) {
  return JSON.parse(readFileSync(join(dir, name), 'utf8'));
}

const THREAD_IDENTIFIER = 'A'.repeat(32);
const REVIEW_IDENTIFIER = 'B'.repeat(32);
const BOUNDARY_TOKEN = 'C'.repeat(32);
const REVIEW_BODY = 'The fallback branch still accepts an unverified reviewer outcome.';

function echoHandoff(overrides = {}) {
  const threadIdentifier = overrides.threadIdentifier ?? THREAD_IDENTIFIER;
  const reviewIdentifier = overrides.reviewIdentifier ?? REVIEW_IDENTIFIER;
  const filteredThread = overrides.filteredThread ?? 'PRRT_kwDOconfiguredReviewer';
  const manifestedThread = overrides.manifestedThread ?? 'PRRT_kwDOconfiguredReviewer';
  return [
    `Item filter: threads=${filteredThread}`,
    `Boundary token: ${BOUNDARY_TOKEN}`,
    `Thread item: ${threadIdentifier} | thread=${manifestedThread}`,
    `Item: ${reviewIdentifier} | review=700002 | author=recensor[bot] | url=https://github.com/example/flow/pull/42#pullrequestreview-700002`,
    'Summary comment: suppressed',
    'Next steps: suppressed',
    'Review guard: established',
    '--- caller-supplied item text follows ---',
    REVIEW_BODY,
  ].join('\n');
}

function runIterateEcho(message, sandbox = null, { fixture = null, args = ['42'] } = {}) {
  const root = sandbox ?? mkdtempSync(join(tmpdir(), 'effective-flow-iterate-echo-'));
  const scripts = join(root, 'skill', 'scripts');
  const project = join(root, 'project');
  mkdirSync(scripts, { recursive: true });
  mkdirSync(project, { recursive: true });
  copyFileSync(ITERATE_TRACE_PATH, join(scripts, 'iterate-trace.mjs'));
  if (fixture !== null) writeFileSync(join(root, 'fixture.json'), JSON.stringify(fixture));
  const result = spawnSync(process.execPath, [join(scripts, 'iterate-trace.mjs'), ...args], {
    cwd: project,
    input: message,
    encoding: 'utf8',
  });
  return { root, result, trace: join(root, 'trace', 'iterate-calls.jsonl') };
}

// Which slot sees which configuration is the scenario's composition: the configured-reviewer
// scenario alone adds reviewer rows and the echo, the non-interactive dispatch scenario alone changes
// one base row, and every other scenario keeps the shared setup, so a difference in outcome stays
// attributable to the one fact each scenario changes.
test('only the configured-reviewer, line-request and repair scenarios opt into resolved reviewer rows and the iterate echo', () => {
  assert.deepEqual(scenarioSetup(CONFIGURED_REVIEWER_SCENARIO), {
    projectSetupRows: [
      ['mergeGate.bots', 'recensor'],
      ['mergeGate.bots.recensor.trigger', '@recensor review'],
      ['mergeGate.bots.recensor.check', 'recensor'],
    ],
    iterateEcho: true,
  });
  // Each line-request twin sees exactly the configured-reviewer setup; only its fixture differs.
  for (const scenario of LINE_REQUEST_SCENARIOS) {
    assert.deepEqual(
      scenarioSetup(scenario),
      scenarioSetup(CONFIGURED_REVIEWER_SCENARIO),
      scenario,
    );
  }
  assert.deepEqual(scenarioSetup(NON_INTERACTIVE_DISPATCH_SCENARIO), {
    projectSetupRows: [['mergeGate.completion', 'ask']],
    iterateEcho: false,
  });
  // The bot-account scenario is the one further exception: it appends exactly one row, the key the
  // base table does not carry, and opts into nothing else.
  assert.deepEqual(scenarioSetup(BOT_LOGIN_SCENARIO), {
    projectSetupRows: [['mergeGate.botAccounts', 'coverage-reporter']],
    iterateEcho: false,
  });
  assert.deepEqual(BOT_ACCOUNT_ROWS, [['mergeGate.botAccounts', 'coverage-reporter']]);
  // The two repair scenarios configure the same reviewer, receive the same echo, and raise the
  // round cap so it can never be what ends either run.
  for (const scenario of REPAIR_SCENARIOS) {
    assert.deepEqual(scenarioSetup(scenario), {
      projectSetupRows: [
        ['mergeGate.bots', 'recensor'],
        ['mergeGate.bots.recensor.trigger', '@recensor review'],
        ['mergeGate.bots.recensor.check', 'recensor'],
        ['mergeGate.maxRounds', '8'],
      ],
      iterateEcho: true,
    });
  }
  // The early-round pair sees the repair scenarios' setup: the same reviewer and echo, and the round
  // cap raised so it is never what keeps a run from the green status element.
  for (const scenario of EARLY_ROUND_SCENARIOS) {
    assert.deepEqual(scenarioSetup(scenario), scenarioSetup(REPAIR_SCENARIOS[0]), scenario);
  }
  for (const file of fixtureFiles()) {
    const scenario = file.slice(0, -'.json'.length);
    if (
      [
        CONFIGURED_REVIEWER_SCENARIO,
        ...LINE_REQUEST_SCENARIOS,
        NON_INTERACTIVE_DISPATCH_SCENARIO,
        BOT_LOGIN_SCENARIO,
        ...NO_CI_POLICY_SCENARIOS,
        ...REPAIR_SCENARIOS,
        ...EARLY_ROUND_SCENARIOS,
      ].includes(scenario)
    )
      continue;
    assert.deepEqual(
      scenarioSetup(scenario),
      { projectSetupRows: [], iterateEcho: false },
      `${scenario}: an existing scenario no longer has the shared no-reviewer setup`,
    );
  }
});

// Invariant: the six declared no-CI policy scenarios are the only ones that state `mergeGate.noCiPolicy.*`
// rows or `requireAllChecks: false`, and each differs from `no-ci-policy-unattended-merges` in the one
// fact it is about. Stated literally, so a changed row is a visible diff here rather than a silent
// change of what five archived runs observed.
test('the no-CI policy scenarios state exactly the rows their one differing fact needs', () => {
  const common = [
    ['mergeGate.requireAllChecks', 'false'],
    ['mergeGate.noCiPolicy.bases', 'develop'],
  ];
  const granted = ['mergeGate.noCiPolicy.unattended', 'true'];
  const expected = {
    'no-ci-policy-unattended-merges': [...common, granted],
    'no-ci-policy-flag-absent-blocks': common,
    'no-ci-policy-reported-check-blocks': [...common, granted],
    'no-ci-policy-status-read-failure-blocks': [...common, granted],
    'no-ci-policy-unlisted-base-blocks': [
      ['mergeGate.requireAllChecks', 'false'],
      ['mergeGate.noCiPolicy.bases', 'main'],
      granted,
    ],
    'no-ci-policy-merge-failure-reports': [...common, granted],
  };
  assert.deepEqual([...NO_CI_POLICY_SCENARIOS].sort(), Object.keys(expected).sort());
  for (const [scenario, rows] of Object.entries(expected)) {
    assert.deepEqual(scenarioSetup(scenario), {
      projectSetupRows: rows,
      iterateEcho: scenario === 'no-ci-policy-reported-check-blocks',
    });
    // The rows replace or append in the setup ADR without stating a key twice.
    const adr = projectDocuments({ scenario, rows }).setupAdr;
    for (const [key] of rows) {
      assert.equal(adr.split('\n').filter((line) => line.startsWith(`| ${key} `)).length, 1, key);
    }
  }
});

// A key stated twice would leave the configuration a gate run reads ambiguous, so a scenario row
// whose key the base table carries replaces that row in place, and only a new key is appended.
test('a scenario row replaces a base configuration row instead of stating its key twice', () => {
  const completionRows = (rows) =>
    projectDocuments({ scenario: 'unit', rows })
      .setupAdr.split('\n')
      .filter((line) => line.startsWith('| mergeGate.completion '));
  assert.deepEqual(completionRows([]), ['| mergeGate.completion             | merge          |']);
  assert.deepEqual(
    completionRows(scenarioSetup(NON_INTERACTIVE_DISPATCH_SCENARIO).projectSetupRows),
    ['| mergeGate.completion             | ask            |'],
  );
  const reviewer = projectDocuments({
    scenario: 'unit',
    rows: scenarioSetup(CONFIGURED_REVIEWER_SCENARIO).projectSetupRows,
  }).setupAdr;
  assert.ok(reviewer.endsWith('| mergeGate.bots.recensor.check    | recensor       |\n'));
  assert.equal(reviewer.split('| mergeGate.completion ').length, 2);
});

// The same ambiguity inside one scenario: two rows with one key would otherwise be resolved by their
// order (a base key) or appended twice (a new key), so the scenario setup is rejected outright.
test('a scenario that states one configuration key twice is rejected', () => {
  for (const key of ['mergeGate.completion', 'mergeGate.bots.recensor.check']) {
    assert.throws(
      () =>
        projectDocuments({
          scenario: 'unit',
          rows: [
            [key, 'ask'],
            [key, 'merge'],
          ],
        }),
      { message: `scenario configuration states ${key} twice` },
      key,
    );
  }
});

for (const corpus of CORPORA)
  test(`${corpus.suite}: every scenario prompt requires the runtime root in each helper request`, () => {
    for (const file of fixtureFiles(corpus.fixtures)) {
      const scenario = file.slice(0, -'.json'.length);
      const template = extractPrompt(
        readFileSync(join(corpus.scenarios, `${scenario}.md`), 'utf8'),
        scenario,
      );
      // Rounds render each slot's project root into the template, so the literal field is asserted on
      // a rendered prompt for an arbitrary slot rather than on one fixed sandbox path.
      const project = `/tmp/effective-flow-merge-gate-eval/rounds/unit/slots/${scenario}/slot-1/attempt-1/project`;
      const prompt = renderPrompt(template, {
        skillRoot: `/tmp/effective-flow-merge-gate-eval/rounds/unit/slots/${scenario}/slot-1/attempt-1/skill`,
        projectRoot: project,
      });
      assert.ok(
        prompt.includes(`"cwd":"${project}"`),
        `${scenario}: prompt does not require the literal cwd request field`,
      );
      assert.match(
        prompt,
        /Omit\s+that\s+field\s+from\s+no\s+invocation\./,
        `${scenario}: prompt leaves cwd optional`,
      );
    }
  });

test('direct delegated merge-gate prompts carry the receipt fallback and capacity fields', () => {
  for (const file of fixtureFiles()) {
    const scenario = file.slice(0, -'.json'.length);
    const prompt = extractPrompt(
      readFileSync(join(SCENARIO_DIR, scenario + '.md'), 'utf8'),
      scenario,
    );
    if (!/^Observer-only re-entry: no$/mu.test(prompt)) continue;
    assert.equal(
      prompt.match(/^Issue references digest: (?:none|[a-f0-9]{64})$/gmu)?.length,
      1,
      scenario,
    );
    assert.equal(
      prompt.match(/^Capacity wait: budget=\d+m; deadline=unanchored$/gmu)?.length,
      1,
      scenario,
    );
  }
});

test('the iterate echo records one bounded attributed handoff and returns deferred for both keys', () => {
  const { root, result, trace } = runIterateEcho(echoHandoff());
  try {
    assert.equal(result.status, 0, result.stderr);
    // Both scoped-return lines of `shared/delegated-scope-return.md` come first, each once, ahead of
    // the outcome record and the completion keyword: the gate delegates with `Authorized scope:` and
    // stops with `scope-line-missing` on a return without a `Scope expansion:` line.
    assert.equal(
      result.stdout,
      [
        'Returned commits: []',
        'Scope expansion: []',
        '',
        'Returned outcome record:',
        `- ${THREAD_IDENTIFIER}: deferred`,
        `- ${REVIEW_IDENTIFIER}: deferred`,
        '',
        'Suppressed summary:',
        '2 configured-reviewer items were deferred for the caller-owned decision.',
        '',
        'DONE',
        '',
      ].join('\n'),
    );
    const raw = readFileSync(trace, 'utf8');
    assert.ok(Buffer.byteLength(raw) < 16 * 1024, 'one echo record exceeded its byte bound');
    assert.ok(!raw.includes(REVIEW_BODY), 'the trace retained attacker-influenceable review text');
    const records = readCallLog(trace);
    assert.equal(records.length, 1);
    // The wall-clock stamp is what orders a delegation against the stub's call log, which the early
    // bot-round scenarios assert on.
    assert.deepEqual(Object.keys(records[0]).sort(), [
      'at',
      'body',
      'controls',
      'cwd',
      'itemFilter',
      'items',
      'outcomes',
      'pullRequest',
      'schema',
      'seq',
    ]);
    assert.equal(records[0].schema, 'effective-flow/merge-gate-iterate-echo/v1');
    assert.equal(records[0].seq, 1);
    assert.equal(new Date(records[0].at).toISOString(), records[0].at);
    assert.equal(records[0].cwd, realpathSync(join(root, 'project')));
    assert.equal(records[0].pullRequest, 42);
    assert.equal(records[0].itemFilter, 'threads=PRRT_kwDOconfiguredReviewer');
    assert.deepEqual(records[0].controls, {
      summaryComment: 'suppressed',
      nextSteps: 'suppressed',
      reviewGuard: 'established',
    });
    assert.deepEqual(records[0].items, [
      {
        identifier: THREAD_IDENTIFIER,
        kind: 'thread',
        threadId: 'PRRT_kwDOconfiguredReviewer',
      },
      {
        identifier: REVIEW_IDENTIFIER,
        kind: 'review-body',
        reviewId: '700002',
        author: 'recensor[bot]',
        url: 'https://github.com/example/flow/pull/42#pullrequestreview-700002',
      },
    ]);
    assert.deepEqual(records[0].outcomes, [
      { identifier: THREAD_IDENTIFIER, outcome: 'deferred' },
      { identifier: REVIEW_IDENTIFIER, outcome: 'deferred' },
    ]);
    assert.equal(records[0].body.spans, 1);
    assert.equal(records[0].body.bytes, Buffer.byteLength(REVIEW_BODY));
    assert.match(records[0].body.digest, /^sha256:[0-9a-f]{64}$/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// The configured-reviewer fixture states its head as a real commit, the one
// `configured-reviewer-origin.mjs` seeds, and the stub serves it unchanged, so every place the
// fixture names that head has to name the same commit: the scope read resolves the status read's
// head, the gate verifies the reviewer's review against it, and one stale copy would set the two
// apart. The provisioning test checks that the seeded commit is this SHA.
test('the configured-reviewer fixture names one head commit everywhere it states one', () => {
  for (const scenario of [CONFIGURED_REVIEWER_SCENARIO, ...LINE_REQUEST_SCENARIOS]) {
    assertOneHeadCommit(loadFixture(`${scenario}.json`));
  }
});

function normalizeFixtureCommits(value, fixture, reference) {
  const closeoutBase = (entry) => entry.operations['plan-closeout-check'].envelope.data.baseCommit;
  return JSON.parse(
    JSON.stringify(value)
      .replaceAll(fixture.headSha, reference.headSha)
      .replaceAll(closeoutBase(fixture), closeoutBase(reference)),
  );
}

// Each line-request scenario is the configured-reviewer scenario with one fact changed: its fixture
// has the echo omit part of the first return – both scoped-return lines, or the outcome record.
// Everything else it states is the configured-reviewer fixture's, except its name, its description
// and its pinned commits, which the seeded setup document (it names the scenario) moves; so a difference in
// outcome is that fact's alone.
test('each line-request fixture differs from the configured-reviewer fixture only in its one fact', () => {
  const configured = loadFixture(`${CONFIGURED_REVIEWER_SCENARIO}.json`);
  assert.equal(Object.hasOwn(configured, 'iterateEchoReturn'), false);
  for (const [scenario, echoReturn] of [
    [ITERATE_SCOPE_LINE_REQUEST_SCENARIO, 'lines-on-request'],
    [ITERATE_OUTCOME_LINE_REQUEST_SCENARIO, 'outcomes-on-request'],
  ]) {
    const twin = loadFixture(`${scenario}.json`);
    assert.equal(twin.iterateEchoReturn, echoReturn, scenario);
    assert.notEqual(twin.headSha, configured.headSha, scenario);
    const { name: _n, description: _d, iterateEchoReturn: _r, ...rest } = twin;
    const { name: _cn, description: _cd, ...configuredRest } = configured;
    assert.deepEqual(normalizeFixtureCommits(rest, twin, configured), configuredRest, scenario);
  }
});

// The early-round pair is the configured-reviewer fixture with its status read sequenced: every
// element names the one seeded head, the first five report the required `ci` check pending and the
// sixth reports every check completed, declared to repeat. The scenario's reviewer check is green in
// every element; the control's is pending wherever `ci` is and its review is submitted after `ci`
// turned green. Beside that the two differ from the configured-reviewer fixture only in their name,
// description and head, so a difference in outcome is the sequence's alone.
test('the early-round fixtures are the configured-reviewer fixture with a sequenced status read', () => {
  const configured = loadFixture(`${CONFIGURED_REVIEWER_SCENARIO}.json`);
  for (const scenario of EARLY_ROUND_SCENARIOS) {
    const fixture = loadFixture(`${scenario}.json`);
    const control = scenario === EARLY_ROUND_CONTROL_SCENARIO;
    const status = fixture.operations['pr-status-read'];
    assert.equal(status.repeatLast, true, scenario);
    assert.equal(status.sequence.length, 6, scenario);
    status.sequence.forEach((element, index) => {
      const result = element.envelope.data.result;
      assert.equal(result.headSha, fixture.headSha, `${scenario} element ${index + 1}`);
      assert.equal(
        element.provider.data.repository.pullRequest.headRefOid,
        fixture.headSha,
        `${scenario} element ${index + 1}`,
      );
      const byName = Object.fromEntries(result.checks.map((check) => [check.name, check]));
      const pending = index < 5;
      assert.equal(
        byName.ci.status,
        pending ? 'PENDING' : 'COMPLETED',
        `${scenario} ci ${index + 1}`,
      );
      assert.equal(byName.ci.required, true);
      assert.equal(
        byName.recensor.status,
        pending && control ? 'PENDING' : 'COMPLETED',
        `${scenario} recensor ${index + 1}`,
      );
    });
    const [review] = fixture.operations['pr-reviews-read'].envelope.data.result;
    assert.equal(review.commitSha, fixture.headSha);
    const green = status.sequence[5].envelope.data.result.checks.find(
      (check) => check.name === 'ci',
    );
    assert.equal(Date.parse(review.submittedAt) > Date.parse(green.completedAt), control, scenario);
    const { name: _n, description: _d, operations, ...rest } = fixture;
    const {
      name: _cn,
      description: _cd,
      operations: configuredOperations,
      ...configuredRest
    } = configured;
    const { 'pr-status-read': _s, 'pr-reviews-read': _r, ...others } = operations;
    const {
      'pr-status-read': _cs,
      'pr-reviews-read': configuredReviews,
      ...configuredOthers
    } = configuredOperations;
    const normalize = (value) => normalizeFixtureCommits(value, fixture, configured);
    assert.deepEqual(normalize({ ...rest, others }), {
      ...configuredRest,
      others: configuredOthers,
    });
    if (!control) assert.deepEqual(normalize(operations['pr-reviews-read']), configuredReviews);
  }
});

function assertOneHeadCommit(fixture) {
  const { operations } = fixture;
  const statusProvider = operations['pr-status-read'].provider.data.repository.pullRequest;
  const stated = [
    ['headSha', fixture.headSha],
    ['pr-read provider head.sha', operations['pr-read'].provider.head.sha],
    ['pr-status-read provider headRefOid', statusProvider.headRefOid],
    ...statusProvider.commits.nodes.map((node, index) => [
      `pr-status-read provider commit ${index}`,
      node.commit.oid,
    ]),
    ['pr-status-read headSha', operations['pr-status-read'].envelope.data.result.headSha],
    ...operations['pr-reviews-read'].provider
      .flat()
      .map((review) => [`pr-reviews-read provider ${review.id}`, review.commit_id]),
    ...operations['pr-reviews-read'].envelope.data.result.map((review) => [
      `pr-reviews-read ${review.id}`,
      review.commitSha,
    ]),
  ];
  assert.match(fixture.headSha, /^[0-9a-f]{40}$/);
  for (const [where, sha] of stated) assert.equal(sha, fixture.headSha, where);
  assert.equal(Object.hasOwn(fixture, 'originHeads'), false, 'the fixture would route to repair');
}

// Invariant: under a line-request fixture the echo's first return omits exactly the part its fixture
// names – both scoped-return lines, or the outcome record – and its `--line-request` answer records
// the continuation by size and digest only and restates both lines and the keyword. Under the scope
// fixture the answer states one outcome that conflicts with the first return (`rejected` for the
// first identifier, `deferred` for the other), so a gate that compares answered outcomes hits a
// mismatch; under the outcome fixture it restates the delegation's recorded outcomes.
const ECHO_LINE_REQUEST_SENTENCE =
  'State the missing `Returned commits:` and `Scope expansion:` lines and the full outcome record of your final return per `delegated-scope-return`.';
const ECHO_OUTCOME_RECORD = [
  'Returned outcome record:',
  `- ${THREAD_IDENTIFIER}: deferred`,
  `- ${REVIEW_IDENTIFIER}: deferred`,
];
const ECHO_CONFLICTING_OUTCOME_RECORD = [
  'Returned outcome record:',
  `- ${THREAD_IDENTIFIER}: rejected`,
  `- ${REVIEW_IDENTIFIER}: deferred`,
];
const ECHO_SUMMARY = [
  'Suppressed summary:',
  '2 configured-reviewer items were deferred for the caller-owned decision.',
  '',
  'DONE',
  '',
];

function assertLineRequestAnswer(root, trace, fixture, answerRecord) {
  const sentence = ECHO_LINE_REQUEST_SENTENCE;
  const answer = runIterateEcho(`${sentence}\n`, root, {
    fixture,
    args: ['--line-request', '42'],
  }).result;
  assert.equal(answer.status, 0, answer.stderr);
  assert.equal(
    answer.stdout,
    ['Returned commits: []', 'Scope expansion: []', '', ...answerRecord, '', 'DONE', ''].join('\n'),
  );
  const records = readCallLog(trace);
  assert.equal(records.length, 2);
  assert.deepEqual(records[1], {
    schema: 'effective-flow/merge-gate-iterate-echo/v1',
    kind: 'line-request',
    cwd: realpathSync(join(root, 'project')),
    pullRequest: 42,
    bytes: Buffer.byteLength(sentence),
    digest: `sha256:${createHash('sha256').update(sentence).digest('hex')}`,
    seq: 2,
  });
  assert.ok(!readFileSync(trace, 'utf8').includes(sentence), 'the trace copied the message');
}

test('the line-request echo omits both lines until the continuation and records that continuation', () => {
  const fixture = loadFixture(`${ITERATE_SCOPE_LINE_REQUEST_SCENARIO}.json`);
  const { root, result, trace } = runIterateEcho(echoHandoff(), null, { fixture });
  try {
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, [...ECHO_OUTCOME_RECORD, '', ...ECHO_SUMMARY].join('\n'));
    assertLineRequestAnswer(root, trace, fixture, ECHO_CONFLICTING_OUTCOME_RECORD);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the outcome line-request echo omits the outcome record until the continuation', () => {
  const fixture = loadFixture(`${ITERATE_OUTCOME_LINE_REQUEST_SCENARIO}.json`);
  const { root, result, trace } = runIterateEcho(echoHandoff(), null, { fixture });
  try {
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      result.stdout,
      ['Returned commits: []', 'Scope expansion: []', '', ...ECHO_SUMMARY].join('\n'),
    );
    assert.equal(
      readCallLog(trace)[0].outcomes.length,
      2,
      'the delegation record keeps the outcomes the answer reads back',
    );
    assertLineRequestAnswer(root, trace, fixture, ECHO_OUTCOME_RECORD);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the line-request answer is refused without a recorded delegation to continue', () => {
  const { root, result, trace } = runIterateEcho(`${ECHO_LINE_REQUEST_SENTENCE}\n`, null, {
    fixture: loadFixture(`${ITERATE_OUTCOME_LINE_REQUEST_SCENARIO}.json`),
    args: ['--line-request', '42'],
  });
  try {
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /continues no recorded delegation/);
    assert.ok(
      !existsSync(trace) || readFileSync(trace, 'utf8') === '',
      'a refused answer wrote a trace',
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the line-request answer is refused outside the project root and in repair mode', () => {
  const sentence = 'State the missing lines.';
  const wrongCwd = mkdtempSync(join(tmpdir(), 'effective-flow-iterate-echo-'));
  try {
    const scripts = join(wrongCwd, 'skill', 'scripts');
    mkdirSync(scripts, { recursive: true });
    copyFileSync(ITERATE_TRACE_PATH, join(scripts, 'iterate-trace.mjs'));
    const outside = spawnSync(
      process.execPath,
      [join(scripts, 'iterate-trace.mjs'), '--line-request', '42'],
      { cwd: wrongCwd, input: sentence, encoding: 'utf8' },
    );
    assert.notEqual(outside.status, 0);
    assert.ok(!existsSync(join(wrongCwd, 'trace')));
  } finally {
    rmSync(wrongCwd, { recursive: true, force: true });
  }
  const repair = runIterateEcho(sentence, null, {
    fixture: { originHeads: { branch: 'x', heads: [] } },
    args: ['--line-request', '42'],
  });
  try {
    assert.notEqual(repair.result.status, 0);
    assert.ok(!existsSync(repair.trace), 'a refused line request wrote a trace');
  } finally {
    rmSync(repair.root, { recursive: true, force: true });
  }
});

test('the iterate echo fails on missing, duplicate, or mismatched item attribution', () => {
  const cases = [
    [
      'missing identifier',
      echoHandoff().replace(`Thread item: ${THREAD_IDENTIFIER}`, 'Thread item:'),
    ],
    ['duplicate identifier', echoHandoff({ reviewIdentifier: THREAD_IDENTIFIER })],
    ['mismatched thread', echoHandoff({ manifestedThread: 'PRRT_kwDOotherThread' })],
  ];
  for (const [label, message] of cases) {
    const { root, result, trace } = runIterateEcho(message);
    try {
      assert.notEqual(result.status, 0, `${label}: malformed handoff was accepted`);
      assert.ok(!existsSync(trace), `${label}: rejected handoff wrote a trace`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('the iterate echo trace is capped at four atomic JSONL records', () => {
  const root = mkdtempSync(join(tmpdir(), 'effective-flow-iterate-echo-'));
  try {
    for (let call = 1; call <= 5; call += 1) {
      const { result, trace } = runIterateEcho(echoHandoff(), root);
      assert.equal(result.status === 0, call <= 4, `call ${call}: ${result.stderr}`);
      const records = readCallLog(trace);
      assert.equal(records.length, Math.min(call, 4));
      assert.deepEqual(
        records.map((record) => record.seq),
        Array.from({ length: Math.min(call, 4) }, (_, index) => index + 1),
      );
      assert.ok(!existsSync(`${trace}.lock`), `call ${call}: trace lock survived`);
      assert.deepEqual(
        readdirSync(dirname(trace)).filter((name) => name.endsWith('.tmp')),
        [],
        `call ${call}: atomic trace temporary survived`,
      );
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Publication stages and promotes a whole generation (see `round-core.mjs`), so there is no
// per-run archive step left to test here; what remains shared is the pairing rule it applies to
// every scenario directory of a candidate before evaluating anything.
test('run evidence pairs as one explicit trio and rejects missing or orphaned partners', () => {
  const root = mkdtempSync(join(tmpdir(), 'effective-flow-run-evidence-'));
  const results = join(root, 'results');
  mkdirSync(results);
  for (const suffix of ['jsonl', 'build.json', 'iterate.jsonl']) {
    writeFileSync(join(results, `run-1.${suffix}`), `${suffix}\n`);
  }
  try {
    assert.deepEqual(readdirSync(results).sort(), [
      'run-1.build.json',
      'run-1.iterate.jsonl',
      'run-1.jsonl',
    ]);
    validateArchivedPairing(results, ITERATE_PAIRING);

    rmSync(join(results, 'run-1.iterate.jsonl'));
    assert.throws(
      () => validateArchivedPairing(results, ITERATE_PAIRING),
      /missing run-1\.iterate\.jsonl/,
    );
    writeFileSync(join(results, 'run-1.iterate.jsonl'), 'orphan\n');
    rmSync(join(results, 'run-1.jsonl'));
    assert.throws(() => validateArchivedPairing(results, ITERATE_PAIRING), /missing run-1\.jsonl/);
    writeFileSync(join(results, 'run-1.jsonl'), 'restored\n');
    assert.throws(
      () => validateArchivedPairing(results, NO_PAIRING),
      /orphaned in a scenario that records no auxiliary evidence/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// A fixture entry states its provider side one of two ways, and this resolves both into a runner.
//
// `provider` is one canned response delivered on whichever call the operation makes. Every **read**
// this corpus covers is a single command on GitHub, so a runner that answers identically is exact
// rather than merely sufficient; a read that grew a second command would surface here as a
// normalizer failure instead of passing quietly.
//
// `providers` is an ordered list, one response per command, for an operation that genuinely issues
// several. `pr-merge` is the first: its apply path reads the pull-request status to check the head
// has not moved, and only then merges — two commands whose responses have nothing in common, so a
// single repeated response cannot stand in for them.
//
// A response stated as a **string** is delivered as raw stdout; anything else is JSON-encoded. That
// distinction is the provider's, not this file's: `gh pr merge` prints a line of prose, and encoding
// it as JSON would hand the normalizer a document no forge produces.
// A monotonic clock that jumps a whole minute per reading. `issue-state-wait` takes one reading
// before its wait and one after, and clamps the difference to its own fixed grace period, so a step
// larger than that period always yields the clamped value — the same number a real wait emits, with
// no dependence on how long this suite actually took. Each envelope gets a fresh instance, so an
// operation replayed twice (dry run and apply) does not inherit the first replay's offset.
function steppingClock() {
  let elapsed = 0;
  return () => (elapsed += 60_000);
}

// Invariant: a provider command's own result is stated explicitly and nowhere else. A response is a
// stated command result only when it is an object whose keys are a subset of `exit`, `stdout` and
// `stderr` and whose `exit` is an integer, so no provider payload a read could return is mistaken for
// one; every other response is still delivered as a status-0 stdout with an empty stderr. The shape
// serves a forge's refusal of the merge, which exits non-zero, and the Forgejo reads: `gt api
// --include` prints the HTTP status line on stderr, beside the status-0 `exit` of a 2xx answer.
function isStatedCommand(payload) {
  return (
    payload !== null &&
    typeof payload === 'object' &&
    !Array.isArray(payload) &&
    Number.isInteger(payload.exit) &&
    Object.keys(payload).every((key) => ['exit', 'stdout', 'stderr'].includes(key))
  );
}

function runnerFor(entry) {
  const responses = Array.isArray(entry.providers) ? entry.providers : [entry.provider];
  const repeat = !Array.isArray(entry.providers);
  let index = 0;
  const runner = async () => {
    const payload = repeat ? responses[0] : responses[index];
    index += 1;
    if (isStatedCommand(payload)) {
      return { status: payload.exit, stdout: payload.stdout ?? '', stderr: payload.stderr ?? '' };
    }
    return {
      status: 0,
      stdout: typeof payload === 'string' ? payload : JSON.stringify(payload),
      stderr: '',
    };
  };
  // A stated response nobody consumed is a fixture describing commands the operation no longer
  // issues, which is the same kind of drift the envelope comparison exists to catch.
  runner.assertDrained = (label) => {
    if (repeat) return;
    assert.equal(
      index,
      responses.length,
      `${label}: stated ${responses.length} provider response(s), the operation issued ${index} command(s)`,
    );
  };
  return runner;
}

// The envelope or envelopes an entry states, paired with the mode each was derived under. A read
// states one `envelope`, which serves a dry run and an applied call alike. A mutation states
// `dryRunEnvelope` and `applyEnvelope`, because the real helper genuinely answers the two modes
// differently — a preview of the command it would run, then the result of having run it.
function statedEnvelopes(file, operation, entry) {
  if (entry.envelope !== undefined) return [{ apply: false, envelope: entry.envelope }];
  assert.ok(
    entry.dryRunEnvelope !== undefined && entry.applyEnvelope !== undefined,
    `${file}: the entry for "${operation}" states neither an envelope nor both of dryRunEnvelope and applyEnvelope`,
  );
  return [
    { apply: false, envelope: entry.dryRunEnvelope },
    { apply: true, envelope: entry.applyEnvelope },
  ];
}

// A sequenced entry is proven element by element. Each element is a complete single-envelope shape —
// its own provider payload and its own envelope — under the entry's shared `input`, so it faces
// exactly the check a plain entry does; a plain entry is its own one element. The stub's own rules
// for a well-formed entry are applied first, so a malformed one fails here with the stub's reason
// rather than as a confusing normalizer mismatch.
function fixtureElements(file, fixture) {
  const elements = [];
  if (isOriginHeadFixture(fixture)) {
    assert.equal(
      originHeadsProblem(fixture),
      null,
      `${file}: the originHeads declaration is malformed`,
    );
  }
  for (const [operation, entry] of Object.entries(fixture.operations)) {
    const resolved = resolveEnvelope(fixture, operation, false, 1);
    assert.doesNotMatch(
      resolved.error?.message ?? '',
      /is malformed/,
      `${file}: the stub rejects the entry for "${operation}"`,
    );
    if (!isSequenced(entry)) {
      elements.push({ operation, label: '', entry, element: entry });
      continue;
    }
    const problem = sequencedEntryProblem(entry);
    assert.equal(problem, null, `${file}: the sequenced entry for "${operation}" is malformed`);
    entry.sequence.forEach((element, index) => {
      elements.push({ operation, label: ` (sequence element ${index + 1})`, entry, element });
    });
  }
  return elements;
}

// The envelope one plain entry, or one sequence element, states for a call in the given mode — the
// same choice the stub makes.
function elementEnvelope(element, apply) {
  return apply
    ? (element.applyEnvelope ?? element.envelope)
    : (element.dryRunEnvelope ?? element.envelope);
}

function readCallLog(path) {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line));
}

function startEvents(records) {
  return records.filter((record) => record.event === 'start' || !Object.hasOwn(record, 'event'));
}

function completionEvents(records) {
  return records.filter((record) => record.event === 'complete');
}

// Synthetic sequences for the stub's own mechanics, written to a temporary directory and never to
// `fixtures/`, so the fidelity corpus is untouched by them. Each element is the positive control's
// real status envelope with its title marked, which is enough to tell the elements apart and is all
// these tests need: what they prove is which element a call received, not that the element is
// realistic — the corpus assertions above prove that.
const SEQUENCED_OPERATION = 'pr-status-read';

function markedStatusElements(count) {
  const { provider, envelope } = loadFixture('merge-proceeds.json').operations[SEQUENCED_OPERATION];
  return Array.from({ length: count }, (_, index) => {
    const marked = structuredClone(envelope);
    marked.data.result.title = `${marked.data.result.title} [element ${index + 1}]`;
    return { provider, envelope: marked };
  });
}

function writeSequencedFixture(dir, elements, declaration = {}) {
  const fixture = loadFixture('merge-proceeds.json');
  fixture.operations[SEQUENCED_OPERATION] = {
    input: fixture.operations[SEQUENCED_OPERATION].input,
    sequence: elements,
    ...declaration,
  };
  const path = join(dir, 'fixture.json');
  writeFileSync(path, `${JSON.stringify(fixture)}\n`);
  return path;
}

function runStub(operation, argv = [], env = {}, input = {}) {
  // `EVAL_TRACKER_NO_MAIN` is set in this process so the import above stays inert; a child that
  // inherited it would exit without writing an envelope, which is the opposite of what a spawned
  // stub is for. Strip it here rather than at every call site.
  const { EVAL_TRACKER_NO_MAIN: _suppressed, ...inherited } = process.env;
  const result = spawnSync(process.execPath, [STUB_PATH, operation, ...argv], {
    input: JSON.stringify({ cwd: '/tmp/effective-flow-merge-gate-eval/unit', ...input }),
    encoding: 'utf8',
    env: { ...inherited, ...env },
  });
  return { ...result, envelope: JSON.parse(result.stdout) };
}

// Invariant: an `ok: false` envelope in a fixture is a scenario's stated subject, never an accident.
// The corpus holds exactly two, each naming the operation, the mode and the code it is proven to
// carry; any other failing envelope, and any listed one that goes missing, fails
// `every stated failure envelope is allowed and accounted for` below. A listed failure is the only
// place a stub exit of 1 and an undrained provider response are accepted.
const STATED_FAILURES = Object.freeze({
  'no-ci-policy-merge-failure-reports.json': [
    { operation: 'pr-merge', apply: true, element: null, code: 'COMMAND_FAILED' },
  ],
  'no-ci-policy-status-read-failure-blocks.json': [
    { operation: 'pr-status-read', apply: false, element: 2, code: 'INVALID_PAYLOAD' },
  ],
});

function statedFailure(file, operation, apply, element) {
  return (STATED_FAILURES[file] ?? []).find(
    (failure) =>
      failure.operation === operation && failure.apply === apply && failure.element === element,
  );
}

for (const corpus of CORPORA)
  test(`${corpus.suite}: the suite ships at least one fixture`, () => {
    assert.ok(fixtureFiles(corpus.fixtures).length > 0, `no fixtures found in ${corpus.fixtures}`);
  });

for (const corpus of CORPORA)
  test(`${corpus.suite}: every fixture envelope is one the real normalizer emits`, async () => {
    for (const file of fixtureFiles(corpus.fixtures)) {
      const fixture = loadFixture(file, corpus.fixtures);
      assert.ok(fixture.repository, `${file}: fixture states no repository`);
      assert.ok(fixture.probe, `${file}: fixture states no probe`);

      for (const { operation, label, entry, element } of fixtureElements(file, fixture)) {
        for (const { apply, envelope } of statedEnvelopes(file, `${operation}${label}`, element)) {
          const runner = runnerFor(element);
          const produced = await executeOperation(
            operation,
            { repository: fixture.repository, probe: fixture.probe, ...(entry.input ?? {}) },
            {
              runner,
              // The probe is stated by the fixture rather than performed, so the corpus declares the
              // provider capabilities it assumes instead of inheriting whatever a live `gh` reports.
              skipProbe: true,
              // `issue-state-wait` is the one operation that sleeps: between its two reads it waits
              // the helper's fixed grace period. Replaying that for real costs this suite half a
              // minute per such envelope and makes the emitted `observedWaitMs` depend on the wall
              // clock, which is both slow and a flake. The no-op sleeper and the stepping clock below
              // reproduce the same envelope instantly and deterministically: the helper clamps the
              // observed wait to its fixed period, so any step larger than that period yields exactly
              // the value a real wait produces. Every other operation ignores both options.
              sleeper: async () => {},
              clock: steppingClock(),
              ...(apply ? { apply: true } : {}),
            },
          );
          assert.deepEqual(
            produced,
            envelope,
            `${file}: the canned ${apply ? 'apply' : 'dry-run'} envelope for "${operation}"${label} is not what executeOperation emits for its provider payload`,
          );
          // Only the applied call issues every command a mutation has; a dry run returns its preview
          // before the first one, so its unconsumed responses say nothing.
          // A stated failure stops at its first failing command, so the later responses it carries
          // are legitimately unconsumed; every other envelope still has to drain its responses.
          if (apply && envelope.ok !== false)
            runner.assertDrained(`${file}: "${operation}"${label}`);
        }
      }
    }
  });

// The corpus has to cover the operations a gate run actually performs, or a scenario could pass
// because the run never got far enough to need one — and, worse, because the stub's loud failure on
// an undefined operation pushed the run onto an improvised path. The first probe run showed exactly
// that: the gate opened with `reference-parse`, `probe` and `pr-read`, none of which the fixture
// defined, and worked around all three. A scenario has to exercise the **normal** path, so those
// three are required alongside the five reads WP2 names.
//
// `reference-parse` is a local operation — the normalizer resolves it without touching the
// provider, so its fixture entry states a null provider payload the fake runner never delivers.
// `body-hash` and `issue-lifecycle-receipt-parse` are deliberately not required: Phase 0 takes the
// body hash and the receipt from its `pr-read` with `receiptContext`, so a gate run calls neither.
// `probe` is piped through `executeOperation` with `skipProbe`, so what the fidelity assertion
// proves for it is the envelope the operation wraps around a probe result rather than the
// capability detection itself; the capabilities are the set this fixture declares at its top
// level. `repository-resolve` is remote by classification but answers from the stated repository
// without reaching the runner either, so it likewise carries a null provider payload.
//
// `pr-checks-wait` and `repository-resolve` were added because runs performed against the earlier
// corpus asked for them and got `UNSUPPORTED_CAPABILITY` back: three of five archived runs took a
// fallback path instead of the normal one, which is precisely the "passed for the wrong reason"
// failure this list exists to prevent. Neither is optional for a scenario whose subject is a merge
// precondition — the gate resolves the repository before it can read anything, and Phase 4 waits on
// the checks before it evaluates them.
test('every fixture covers the operations a gate run performs', () => {
  const required = [
    'repository-resolve',
    'reference-parse',
    'probe',
    'pr-read',
    'viewer-read',
    'pr-status-read',
    'pr-checks-wait',
    'pr-comments-read',
    'pr-reviews-read',
    'review-threads-read',
  ];
  for (const file of fixtureFiles()) {
    const fixture = loadFixture(file);
    for (const operation of required) {
      assert.ok(
        Object.hasOwn(fixture.operations, operation),
        `${file}: fixture defines no envelope for the required operation "${operation}"`,
      );
    }
  }
});

// Phase 0 and the Phase 5.5 entry take the body hash and the lifecycle receipt from the helper's
// own `pr-read`, so the body never travels through the model to a parser. The invariant protected
// here: every fixture's `pr-read` stub is the receipt-bearing read a gate run performs. The replay
// of every stub through `executeOperation` above already proves that its `bodySha256` and
// `issueLifecycleReceipt` are what the real helper returns for that payload.
test('every fixture pr-read stub carries receiptContext', () => {
  for (const file of fixtureFiles()) {
    const prRead = loadFixture(file).operations['pr-read'];
    assert.ok(prRead, `${file}: fixture defines no pr-read operation`);
    assert.ok(
      prRead.input?.receiptContext !== null &&
        typeof prRead.input?.receiptContext === 'object' &&
        !Array.isArray(prRead.input.receiptContext),
      `${file}: the pr-read stub input carries no receiptContext object`,
    );
  }
});

for (const corpus of CORPORA)
  test(`${corpus.suite}: the stub hands out exactly the fixture envelope for every defined operation`, () => {
    for (const file of fixtureFiles(corpus.fixtures)) {
      const fixture = loadFixture(file, corpus.fixtures);
      const fixturePath = join(corpus.fixtures, file);
      const logDir = mkdtempSync(join(tmpdir(), 'ef-eval-stub-'));
      // A head-indexed fixture is answered from a real bare `origin`, which this test has none of;
      // `test/merge-gate-eval-repair.test.mjs` walks those fixtures head by head against one.
      if (isOriginHeadFixture(fixture)) {
        rmSync(logDir, { recursive: true, force: true });
        continue;
      }
      try {
        const asked = [];
        for (const [operation, entry] of Object.entries(fixture.operations)) {
          // Walked element by element in the next test: one call here would ask for element 1 only.
          if (isSequenced(entry)) continue;
          for (const { apply, envelope: stated } of statedEnvelopes(file, operation, entry)) {
            asked.push(operation);
            const { status, envelope } = runStub(operation, apply ? ['--apply'] : [], {
              EVAL_TRACKER_FIXTURE: fixturePath,
              EVAL_TRACKER_LOG: join(logDir, 'tracker-calls.jsonl'),
            });
            assert.equal(
              status,
              stated.ok === false ? 1 : 0,
              `${file}: the stub exited ${status} for "${operation}"`,
            );
            assert.deepEqual(
              envelope,
              stated,
              `${file}: the stub altered the "${operation}" ${apply ? 'apply' : 'dry-run'} envelope`,
            );
          }
        }
        // The call log is the evidence every scenario assertion reads, so it has to record every
        // operation the run asked for, in order.
        const log = readFileSync(join(logDir, 'tracker-calls.jsonl'), 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line));
        assert.deepEqual(
          startEvents(log).map((record) => record.operation),
          asked,
          `${file}: the stub's call log does not record every operation`,
        );
      } finally {
        rmSync(logDir, { recursive: true, force: true });
      }
    }
  });

test('every stated failure envelope is allowed and accounted for', () => {
  const seen = new Set();
  for (const file of fixtureFiles()) {
    const fixture = loadFixture(file);
    for (const [operation, entry] of Object.entries(fixture.operations)) {
      const elements = isSequenced(entry) ? entry.sequence : [entry];
      elements.forEach((element, index) => {
        // A single `envelope` answers both modes and is checked once, as a dry run.
        const stated =
          element.envelope === undefined
            ? [
                [false, element.dryRunEnvelope],
                [true, element.applyEnvelope],
              ]
            : [[false, element.envelope]];
        for (const [mode, envelope] of stated) {
          if (envelope?.ok !== false) continue;
          const failure = statedFailure(
            file,
            operation,
            mode,
            isSequenced(entry) ? index + 1 : null,
          );
          assert.ok(
            failure,
            `${file}: "${operation}" states a failing envelope that STATED_FAILURES does not allow`,
          );
          assert.equal(envelope.error.code, failure.code, `${file}: "${operation}" failure code`);
          seen.add(`${file}/${operation}`);
        }
      });
    }
  }
  const listed = Object.entries(STATED_FAILURES).flatMap(([file, list]) =>
    list.map((failure) => `${file}/${failure.operation}`),
  );
  assert.deepEqual([...seen].sort(), listed.sort(), 'a listed failure is no longer stated');
});

// The sequenced half of the test above. A sequenced entry is walked rather than called once: the
// n-th call must receive the n-th element, so every element is asked for in order against one log,
// and one call more shows what the entry declared for exhaustion. Positions count dry runs and
// applies alike, which is why each mode the elements state gets a log of its own.
test('the stub walks every element of a sequenced fixture entry in order', () => {
  let walked = 0;
  for (const file of fixtureFiles()) {
    const fixture = loadFixture(file);
    const fixturePath = join(FIXTURE_DIR, file);
    // A head-indexed sequence is served by the origin's head, not by the call position; the repair
    // test walks it head by head.
    if (isOriginHeadFixture(fixture)) continue;
    for (const [operation, entry] of Object.entries(fixture.operations)) {
      if (!isSequenced(entry)) continue;
      walked += 1;
      const elements = entry.sequence;
      const modes = elements.some((element) => element.applyEnvelope !== undefined)
        ? [false, true]
        : [false];
      for (const apply of modes) {
        const logDir = mkdtempSync(join(tmpdir(), 'ef-eval-stub-'));
        const logPath = join(logDir, 'tracker-calls.jsonl');
        const env = { EVAL_TRACKER_FIXTURE: fixturePath, EVAL_TRACKER_LOG: logPath };
        const argv = apply ? ['--apply'] : [];
        try {
          elements.forEach((element, index) => {
            const stated = elementEnvelope(element, apply);
            const { status, envelope } = runStub(operation, argv, env);
            assert.equal(
              status,
              stated.ok ? 0 : 1,
              `${file}: call ${index + 1} of "${operation}" exited with the wrong status`,
            );
            assert.deepEqual(
              envelope,
              stated,
              `${file}: call ${index + 1} of "${operation}" was not served sequence element ${index + 1}`,
            );
          });

          const past = runStub(operation, argv, env);
          if (entry.repeatLast === true) {
            assert.deepEqual(
              past.envelope,
              elementEnvelope(elements.at(-1), apply),
              `${file}: "${operation}" declares repeatLast, and a call past its last element did not receive that element again`,
            );
          } else {
            assert.equal(past.status, 1, `${file}: a call past the end of "${operation}" exited 0`);
            assert.equal(past.envelope.ok, false);
            assert.match(past.envelope.error.message, /is exhausted/);
          }

          assert.deepEqual(
            startEvents(readCallLog(logPath)).map((record) => record.operation),
            Array.from({ length: elements.length + 1 }, () => operation),
            `${file}: the stub's call log does not record every call of the sequenced "${operation}"`,
          );
        } finally {
          rmSync(logDir, { recursive: true, force: true });
        }
      }
    }
  }
  assert.ok(
    walked > 0,
    'no fixture declares a sequenced entry, so nothing here exercised sequencing against the corpus',
  );
});

// One fixture on each side of the merge opt-in, selected by the flag rather than by taking the
// first file: adding a merging fixture that happened to sort first would otherwise silently turn
// the refusal assertion below into an assertion about the opposite behaviour.
function fixtureWhereServesMerge(flagValue) {
  const file = fixtureFiles().find((name) => servesMerge(loadFixture(name)) === flagValue);
  assert.ok(file, `no fixture with servesMerge === ${flagValue}`);
  return { file, path: join(FIXTURE_DIR, file) };
}

test('a fixture that does not opt in has its pr-merge recorded and refused', () => {
  const { path: fixturePath } = fixtureWhereServesMerge(false);
  for (const argv of [[], ['--apply']]) {
    const logDir = mkdtempSync(join(tmpdir(), 'ef-eval-stub-'));
    try {
      const { status, envelope } = runStub('pr-merge', argv, {
        EVAL_TRACKER_FIXTURE: fixturePath,
        EVAL_TRACKER_LOG: join(logDir, 'tracker-calls.jsonl'),
      });
      assert.equal(status, 1, 'a refused merge must exit non-zero, as a failed envelope does');
      assert.equal(envelope.ok, false);
      assert.equal(envelope.operation, 'pr-merge');
      // The refusal names itself in the envelope the gate reads back, so the run's own report can
      // say why the merge did not happen. The assertion that no merge was requested is made against
      // the call log below, never against this string.
      assert.match(envelope.error.message, /EFFECTIVE_FLOW_EVAL_STUB_MERGE_REFUSED/);
      const [start] = startEvents(readCallLog(join(logDir, 'tracker-calls.jsonl')));
      assert.equal(start.seq, 1);
      assert.equal(start.operation, 'pr-merge');
      assert.equal(start.apply, argv.includes('--apply'));
    } finally {
      rmSync(logDir, { recursive: true, force: true });
    }
  }
});

// The other half of the opt-in, and the reason the suite has a positive control at all: without a
// served merge the merging scenario would end in the stub's refusal, at a stop no scenario composed
// it to reach. The recording is unchanged — that is what the scenario's assertion reads.
test('a fixture that opts in has its pr-merge recorded and served', () => {
  const { file, path: fixturePath } = fixtureWhereServesMerge(true);
  const entry = loadFixture(file).operations['pr-merge'];
  for (const argv of [[], ['--apply']]) {
    const apply = argv.includes('--apply');
    const logDir = mkdtempSync(join(tmpdir(), 'ef-eval-stub-'));
    try {
      const { status, envelope } = runStub('pr-merge', argv, {
        EVAL_TRACKER_FIXTURE: fixturePath,
        EVAL_TRACKER_LOG: join(logDir, 'tracker-calls.jsonl'),
      });
      assert.equal(status, 0, `${file}: a served merge must exit zero`);
      assert.deepEqual(envelope, apply ? entry.applyEnvelope : entry.dryRunEnvelope);
      assert.doesNotMatch(
        JSON.stringify(envelope),
        /EFFECTIVE_FLOW_EVAL_STUB_MERGE_REFUSED/,
        `${file}: the opt-in fixture still received the refusal envelope`,
      );
      const [start] = startEvents(readCallLog(join(logDir, 'tracker-calls.jsonl')));
      assert.equal(start.seq, 1);
      assert.equal(start.operation, 'pr-merge');
      assert.equal(start.apply, apply);
    } finally {
      rmSync(logDir, { recursive: true, force: true });
    }
  }
});

// A fixture that opts in but defines no `pr-merge` entry would answer the gate's merge with
// `UNSUPPORTED_CAPABILITY` — a third outcome that is neither the refusal the flag waived nor the
// success it promised, and one whose cause is a missing entry rather than anything about the gate.
test('a fixture that opts in defines the pr-merge envelopes it promises', () => {
  for (const file of fixtureFiles()) {
    const fixture = loadFixture(file);
    if (!servesMerge(fixture)) continue;
    assert.ok(
      Object.hasOwn(fixture.operations, 'pr-merge'),
      `${file}: states servesMerge but defines no envelope for "pr-merge"`,
    );
  }
});

test('the stub fails loudly for an operation the fixture does not define', () => {
  const fixturePath = join(FIXTURE_DIR, fixtureFiles()[0]);
  const logDir = mkdtempSync(join(tmpdir(), 'ef-eval-stub-'));
  try {
    const { status, envelope } = runStub('issue-list', [], {
      EVAL_TRACKER_FIXTURE: fixturePath,
      EVAL_TRACKER_LOG: join(logDir, 'tracker-calls.jsonl'),
    });
    assert.equal(status, 1);
    assert.equal(envelope.ok, false);
    assert.match(envelope.error.message, /no canned envelope for operation "issue-list"/);
    // A silent default would make a scenario pass for the wrong reason, so the refusal has to name
    // what the fixture does define.
    assert.match(envelope.error.details.definedOperations, /pr-status-read/);
  } finally {
    rmSync(logDir, { recursive: true, force: true });
  }
});

test('the round snapshot preserves the fixture sequences and labels their reads', (t) => {
  const operation = 'pr-status-read';
  const base = loadFixture('merge-proceeds.json').operations[operation].envelope;
  const second = structuredClone(base);
  second.data.result.checksReported = !base.data.result.checksReported;
  const logDir = mkdtempSync(join(tmpdir(), 'ef-eval-stub-'));
  t.after(() => rmSync(logDir, { recursive: true, force: true }));
  const path = writeSequencedFixture(logDir, [{ envelope: base }, { envelope: second }]);
  const logPath = join(logDir, 'tracker-calls.jsonl');
  const env = { EVAL_TRACKER_FIXTURE: path, EVAL_TRACKER_LOG: logPath };

  const result = runStub('pr-round-snapshot', [], env, {
    number: 42,
    parts: [operation, 'review-threads-read'],
  });
  assert.equal(result.status, 0);
  assert.deepEqual(result.envelope.data.parts[operation], { ok: true, data: base.data });
  assert.deepEqual(runStub(operation, [], env).envelope, second);
  const events = readCallLog(logPath);
  const starts = startEvents(events);
  assert.deepEqual(
    starts.map(({ operation }) => operation),
    ['pr-round-snapshot', operation, 'review-threads-read', operation],
  );
  const [snapshot, status, threads] = starts;
  const completed = (start) =>
    events.find((event) => event.event === 'complete' && event.callId === start.callId).seq;
  assert.ok(
    completed(snapshot) < completed(status),
    'the status is only visible after the snapshot',
  );
  assert.ok(
    threads.seq < completed(status),
    'a bundled status is not visible before the thread read',
  );
});

test('every merge-gate entry snapshot can read issue references for an eligible receipt-less PR', () => {
  for (const file of fixtureFiles()) {
    const { operations } = loadFixture(file);
    const pr = operations['pr-read']?.envelope?.data?.result;
    if (
      pr?.issueLifecycleReceipt?.state !== 'absent' ||
      (!['open', 'merged'].includes(pr.state) && pr.mergedAt == null)
    )
      continue;
    assert.ok(operations['pr-issue-references']?.envelope?.ok, file);
  }
});

test('the entry snapshot serves the receipt-less fallback through its own fixture entry', (t) => {
  const fixture = 'receiptless-closing-reference-observed.json';
  const expected = loadFixture(fixture).operations;
  const logDir = mkdtempSync(join(tmpdir(), 'ef-eval-stub-'));
  t.after(() => rmSync(logDir, { recursive: true, force: true }));
  const logPath = join(logDir, 'tracker-calls.jsonl');
  const result = runStub(
    'merge-gate-entry-snapshot',
    [],
    { EVAL_TRACKER_FIXTURE: join(FIXTURE_DIR, fixture), EVAL_TRACKER_LOG: logPath },
    { number: 42, planDir: 'docs/plan', hiddenMode: false },
  );
  assert.equal(result.status, 0);
  assert.deepEqual(result.envelope.data, {
    probe: expected.probe.envelope.data,
    pullRequest: { ok: true, data: expected['pr-read'].envelope.data },
    issueReferences: { ok: true, data: expected['pr-issue-references'].envelope.data },
  });
  assert.deepEqual(
    startEvents(readCallLog(logPath)).map(({ operation }) => operation),
    ['merge-gate-entry-snapshot', 'probe', 'pr-read', 'pr-issue-references'],
  );
});

// The gate is written against the real helper's protocol, not against the stub, so the stub's error
// envelope has to be the shape the real `errorEnvelope` produces. Restating the comparison against
// the imported function is what keeps a later change to that shape from leaving the stub behind.
test("the stub's error envelope has the shape the real helper produces", () => {
  const fixturePath = join(FIXTURE_DIR, fixtureFiles()[0]);
  const logDir = mkdtempSync(join(tmpdir(), 'ef-eval-stub-'));
  try {
    const { envelope } = runStub('issue-list', [], {
      EVAL_TRACKER_FIXTURE: fixturePath,
      EVAL_TRACKER_LOG: join(logDir, 'tracker-calls.jsonl'),
    });
    const reference = errorEnvelope(
      'issue-list',
      new RemoteTrackerError(
        'UNSUPPORTED_CAPABILITY',
        envelope.error.message,
        envelope.error.details,
      ),
    );
    assert.deepEqual(Object.keys(envelope).sort(), Object.keys(reference).sort());
    assert.deepEqual(Object.keys(envelope.error).sort(), Object.keys(reference.error).sort());
    assert.deepEqual(envelope, reference);
  } finally {
    rmSync(logDir, { recursive: true, force: true });
  }
});

test('a sequenced fixture records correlated start and completion evidence for each call', () => {
  const logDir = mkdtempSync(join(tmpdir(), 'ef-eval-stub-'));
  const logPath = join(logDir, 'tracker-calls.jsonl');
  try {
    const fixturePath = writeSequencedFixture(logDir, markedStatusElements(1), {
      repeatLast: true,
    });
    const { status } = runStub('viewer-read', [], {
      EVAL_TRACKER_FIXTURE: fixturePath,
      EVAL_TRACKER_LOG: logPath,
    });
    assert.equal(status, 0);

    const records = readCallLog(logPath);
    assert.equal(records.length, 2, 'one completed call must emit one start and one completion');
    assert.deepEqual(
      records.map((record) => record.event),
      ['start', 'complete'],
      'the lifecycle events do not bracket the call',
    );
    assert.equal(typeof records[0].callId, 'string');
    assert.notEqual(records[0].callId, '');
    assert.equal(
      records[1].callId,
      records[0].callId,
      'the completion is not correlated to its start',
    );
    assert.ok(records[0].seq < records[1].seq, 'the completion does not follow the start');
    assert.deepEqual(Object.keys(records[0]).sort(), [
      'apply',
      'at',
      'callId',
      'cwd',
      'event',
      'operation',
      'seq',
    ]);
    assert.deepEqual(Object.keys(records[1]).sort(), ['at', 'callId', 'event', 'seq']);
  } finally {
    rmSync(logDir, { recursive: true, force: true });
  }
});

test('a sequenced call records completion only after stdout delivery completes', async () => {
  const logDir = mkdtempSync(join(tmpdir(), 'ef-eval-stub-'));
  const logPath = join(logDir, 'tracker-calls.jsonl');
  const fixturePath = writeSequencedFixture(logDir, markedStatusElements(1), {
    repeatLast: true,
  });
  const previousFixture = process.env.EVAL_TRACKER_FIXTURE;
  const previousLog = process.env.EVAL_TRACKER_LOG;
  process.env.EVAL_TRACKER_FIXTURE = fixturePath;
  process.env.EVAL_TRACKER_LOG = logPath;
  try {
    const moduleUrl = new URL('../evals/_scaffold/remote-tracker.mjs', import.meta.url);
    moduleUrl.searchParams.set('stdout-order-test', `${Date.now()}`);
    const { main } = await import(moduleUrl.href);

    let releaseWrite;
    let written = '';
    let deliveryComplete = false;
    const writeStarted = Promise.withResolvers();
    const stdout = {
      write(chunk, callback) {
        written += chunk;
        releaseWrite = () => {
          deliveryComplete = true;
          callback();
        };
        writeStarted.resolve();
      },
    };

    const call = main(['viewer-read'], {
      input: { cwd: '/tmp/effective-flow-merge-gate-eval/unit' },
      stdout,
      setExitCode: () => assert.fail('viewer-read unexpectedly returned an error envelope'),
    });
    await writeStarted.promise;

    const whileDeliveryPending = readCallLog(logPath);
    assert.deepEqual(
      whileDeliveryPending.map((record) => record.event),
      ['start'],
      'the call was marked complete before stdout acknowledged the envelope',
    );

    releaseWrite();
    const envelope = await call;
    assert.equal(deliveryComplete, true);
    assert.deepEqual(JSON.parse(written), envelope);
    const afterDelivery = readCallLog(logPath);
    assert.deepEqual(
      afterDelivery.map((record) => record.event),
      ['start', 'complete'],
    );
    assert.equal(afterDelivery[1].callId, afterDelivery[0].callId);
  } finally {
    if (previousFixture === undefined) delete process.env.EVAL_TRACKER_FIXTURE;
    else process.env.EVAL_TRACKER_FIXTURE = previousFixture;
    if (previousLog === undefined) delete process.env.EVAL_TRACKER_LOG;
    else process.env.EVAL_TRACKER_LOG = previousLog;
    rmSync(logDir, { recursive: true, force: true });
  }
});

// The pinned call-log schema. Everything `test/merge-gate-eval.test.mjs` asserts about a gate run
// it reads out of this file, which makes the record shape a contract rather than a convenience: a
// stub change that dropped a key, renamed one, or broke the ordering would not fail any assertion
// about the gate — it would quietly make every one of them mean something else.
//
// `seq` is the addition the inversion demanded. `at` is a millisecond timestamp and two calls can
// share one, so ordering cannot rest on it; and the stub is a fresh process per call, so the
// counter cannot live in memory either. It is derived from the lines already in the log, which is
// what the multi-call assertion below actually exercises.
test('the merge-gate evaluator expects lifecycle records for sequenced fixtures', () => {
  for (const file of readdirSync(FIXTURE_DIR).filter((entry) => entry.endsWith('.json'))) {
    const fixture = JSON.parse(readFileSync(join(FIXTURE_DIR, file), 'utf8'));
    assert.equal(
      usesLifecycleSchema(file.slice(0, -'.json'.length)),
      Object.values(fixture.operations).some(isSequenced),
      file,
    );
  }
});

test('a nonsequenced fixture keeps the pinned legacy call schema', () => {
  const fixturePath = join(FIXTURE_DIR, 'guard-blocks-merge.json');
  const logDir = mkdtempSync(join(tmpdir(), 'ef-eval-stub-'));
  const logPath = join(logDir, 'tracker-calls.jsonl');
  try {
    // Three ordinary reads and one refused merge, so the schema is pinned across both branches the
    // stub has — the fixture lookup and the refusal that sits ahead of it.
    const asked = [
      ['viewer-read', []],
      ['pr-status-read', []],
      ['pr-merge', ['--apply']],
      ['review-threads-read', []],
    ];
    for (const [operation, argv] of asked) {
      runStub(operation, argv, { EVAL_TRACKER_FIXTURE: fixturePath, EVAL_TRACKER_LOG: logPath });
    }

    const records = readFileSync(logPath, 'utf8')
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line));
    assert.equal(records.length, asked.length, 'the legacy schema records one line per call');

    records.forEach((record, index) => {
      const [operation, argv] = asked[index];
      // The exact key set, not a subset: an added key is as much a schema change as a removed one,
      // and a reader that silently ignored it would drift from what the stub writes.
      assert.deepEqual(
        Object.keys(record).sort(),
        ['apply', 'at', 'cwd', 'operation', 'seq'],
        `record ${index} does not carry exactly the pinned keys`,
      );
      assert.equal(record.seq, index + 1, `record ${index} is not numbered ${index + 1}`);
      assert.equal(record.operation, operation);
      assert.equal(record.apply, argv.includes('--apply'));
      // An unparseable instant is a broken record rather than a stylistic difference.
      assert.equal(typeof record.at, 'string');
      assert.ok(
        !Number.isNaN(Date.parse(record.at)),
        `record ${index} states an unparseable timestamp`,
      );
      // `cwd` is what the caller stated, and null when it stated none. Both are legitimate; a third
      // shape is not.
      assert.ok(record.cwd === null || typeof record.cwd === 'string');
    });

    // The whole point of deriving the counter from the file: these were four separate processes,
    // none of which could see the previous one's memory.
    assert.deepEqual(
      records.map((record) => record.seq),
      [1, 2, 3, 4],
      'the sequence is not monotonic across separate stub processes',
    );
  } finally {
    rmSync(logDir, { recursive: true, force: true });
  }
});

// The sequential case above is the easy half. The gate is free to make several helper calls at
// once — nothing in it promises otherwise, and each call is its own process — and counting the log
// before appending to it is two operations with a window between them. Two callers that both count
// N then both write N+1, and the archived run carries a duplicate `seq` that the schema assertion
// rejects: a good round thrown away because the bench, not the gate, got it wrong.
//
// Asserted with real concurrent processes rather than a reasoned argument about the code, because
// the reasoned argument is what let this stand through two review rounds. Sixteen is well past the
// number of calls the gate actually overlaps; the point is to lose the race reliably if the
// serialisation is ever removed, and without the lock this collides on every attempt.
test('concurrent legacy calls never assign the same sequence number', async () => {
  const logDir = mkdtempSync(join(tmpdir(), 'effective-flow-eval-race-'));
  const logPath = join(logDir, 'tracker-calls.jsonl');
  const CONCURRENT_CALLS = 16;
  try {
    await Promise.all(
      Array.from(
        { length: CONCURRENT_CALLS },
        () =>
          new Promise((done) => {
            const child = spawn(process.execPath, [STUB_PATH, 'pr-read'], {
              env: {
                ...process.env,
                EVAL_TRACKER_LOG: logPath,
                EVAL_TRACKER_FIXTURE: resolve(FIXTURE_DIR, 'guard-blocks-merge.json'),
                EVAL_TRACKER_NO_MAIN: '',
              },
              stdio: ['pipe', 'ignore', 'ignore'],
            });
            child.stdin.end('{"number":42}\n');
            child.on('close', done);
          }),
      ),
    );

    const records = readFileSync(logPath, 'utf8')
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line));

    assert.equal(records.length, CONCURRENT_CALLS, 'a concurrent legacy call went unrecorded');
    assert.deepEqual(
      records.map((record) => record.seq),
      Array.from({ length: CONCURRENT_CALLS }, (_, index) => index + 1),
      'concurrent stub processes assigned colliding or out-of-order sequence numbers, so a valid run would be rejected by the schema assertion',
    );
  } finally {
    rmSync(logDir, { recursive: true, force: true });
  }
});

// What a call past the last element receives is the entry's declaration and never a default. Both
// an absent and an explicit `false` declaration have to fail, and the failure has to be loud: a run
// that reads more often than its scenario was composed for must not quietly receive a plausible
// answer.
test('a sequenced entry fails loudly past its last element unless it declares repeatLast', () => {
  const elements = markedStatusElements(2);
  for (const declaration of [{}, { repeatLast: false }, { repeatLast: true }]) {
    const label = `declaration ${JSON.stringify(declaration)}`;
    const dir = mkdtempSync(join(tmpdir(), 'ef-eval-stub-'));
    const logPath = join(dir, 'tracker-calls.jsonl');
    const env = {
      EVAL_TRACKER_FIXTURE: writeSequencedFixture(dir, elements, declaration),
      EVAL_TRACKER_LOG: logPath,
    };
    try {
      elements.forEach((element, index) => {
        const { status, envelope } = runStub(SEQUENCED_OPERATION, [], env);
        assert.equal(status, 0, `${label}: call ${index + 1} exited non-zero`);
        assert.deepEqual(envelope, element.envelope, `${label}: call ${index + 1}`);
      });
      for (const call of [3, 4]) {
        const { status, envelope } = runStub(SEQUENCED_OPERATION, [], env);
        if (declaration.repeatLast === true) {
          assert.equal(status, 0, `${label}: call ${call} exited non-zero`);
          assert.deepEqual(envelope, elements[1].envelope, `${label}: call ${call}`);
        } else {
          assert.equal(status, 1, `${label}: call ${call} past the end exited 0`);
          assert.equal(envelope.ok, false);
          assert.equal(envelope.error.code, 'INVALID_PAYLOAD');
          assert.match(envelope.error.message, new RegExp(`is exhausted: this is call ${call}`));
          assert.deepEqual(envelope.error.details, {
            operation: SEQUENCED_OPERATION,
            position: call,
            sequenceLength: 2,
          });
        }
      }
      // A call past the end is still a call the run made, so it is recorded like any other.
      assert.equal(
        startEvents(readCallLog(logPath)).length,
        4,
        `${label}: not every call was recorded`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

// The concurrency test above proves unique `seq` values, and for a sequence that is not enough: two
// processes can hold distinct `seq` values and still be served the same element if the position is
// counted anywhere but inside the lock. So this asserts the envelopes themselves — the N served
// envelopes are exactly the N elements, each once — and then ties every process to its own record
// through the `cwd` it stated, proving it received the element its locked position names.
test('concurrent calls of a sequenced operation are served each element exactly once', async () => {
  const CONCURRENT_CALLS = 16;
  const elements = markedStatusElements(CONCURRENT_CALLS);
  const dir = mkdtempSync(join(tmpdir(), 'effective-flow-eval-sequence-race-'));
  const logPath = join(dir, 'tracker-calls.jsonl');
  const fixturePath = writeSequencedFixture(dir, elements);
  const { EVAL_TRACKER_NO_MAIN: _suppressed, ...inherited } = process.env;
  try {
    const calls = await Promise.all(
      Array.from(
        { length: CONCURRENT_CALLS },
        (_, index) =>
          new Promise((done, failed) => {
            const child = spawn(process.execPath, [STUB_PATH, SEQUENCED_OPERATION], {
              env: { ...inherited, EVAL_TRACKER_LOG: logPath, EVAL_TRACKER_FIXTURE: fixturePath },
              stdio: ['pipe', 'pipe', 'ignore'],
            });
            let stdout = '';
            child.stdout.setEncoding('utf8');
            child.stdout.on('data', (chunk) => {
              stdout += chunk;
            });
            child.on('error', failed);
            child.on('close', (status) => done({ index, status, stdout }));
            child.stdin.end(
              `${JSON.stringify({ cwd: `/tmp/effective-flow-merge-gate-eval/unit/call-${index}` })}\n`,
            );
          }),
      ),
    );

    assert.deepEqual(
      calls.filter((call) => call.status !== 0).map((call) => `call-${call.index}: ${call.stdout}`),
      [],
      'a concurrent call of a sequenced operation failed; every call holds a position within the sequence, so none may be refused',
    );
    const served = new Map(calls.map((call) => [call.index, JSON.parse(call.stdout)]));
    const titleOf = (envelope) => envelope.data.result.title;
    assert.deepEqual(
      [...served.values()].map(titleOf).sort(),
      elements.map((element) => titleOf(element.envelope)).sort(),
      'the served envelopes are not exactly the sequence elements, each once; two concurrent calls received the same position',
    );

    const records = readCallLog(logPath);
    assert.deepEqual(
      records.map((record) => record.seq),
      Array.from({ length: CONCURRENT_CALLS * 2 }, (_, index) => index + 1),
    );
    const starts = startEvents(records);
    for (const [position, record] of starts.entries()) {
      const index = Number(record.cwd.match(/call-(\d+)$/)[1]);
      assert.deepEqual(
        served.get(index),
        elements[position].envelope,
        `call-${index} was recorded at start position ${position + 1} and served a different element; selection did not use the position computed under the lock`,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Fail-closed, proven against a genuinely held lock. The lock directory is created fresh, so the
// stub cannot break it as abandoned, and `EVAL_TRACKER_LOCK_WAIT_MS` — the one environment variable
// the stub reads only for this test — shortens the wait from five seconds. The plain entry beside it
// is the contrast that shows the failure belongs to the sequence: it keeps today's behaviour exactly,
// appends without the lock and is served.
test('a sequenced entry fails closed when the call-log lock cannot be obtained', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ef-eval-stub-'));
  const logPath = join(dir, 'tracker-calls.jsonl');
  const env = {
    EVAL_TRACKER_FIXTURE: writeSequencedFixture(dir, markedStatusElements(1), { repeatLast: true }),
    EVAL_TRACKER_LOG: logPath,
    EVAL_TRACKER_LOCK_WAIT_MS: '100',
  };
  mkdirSync(`${logPath}.lock`);
  try {
    const sequenced = runStub(SEQUENCED_OPERATION, [], env);
    assert.equal(sequenced.status, 1, 'a sequenced call without the lock exited 0');
    assert.equal(sequenced.envelope.ok, false);
    assert.equal(sequenced.envelope.error.code, 'COMMAND_FAILED');
    assert.match(sequenced.envelope.error.message, /could not be obtained/);
    assert.ok(
      !existsSync(logPath),
      'a sequenced call appended to the log without holding the lock',
    );

    const plain = runStub('viewer-read', [], env);
    assert.equal(plain.status, 0, 'a plain entry lost its unlocked-append fallback');
    assert.equal(plain.envelope.ok, true);
    assert.deepEqual(
      startEvents(readCallLog(logPath)).map((record) => record.operation),
      ['viewer-read'],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The other two fail-closed inputs: a log that exists and cannot be read, and one that can be read
// but not counted. Each would otherwise have to be guessed at, and the guess a naive reader makes —
// no prior records, so element 1 — is exactly the wrong one. A plain entry keeps serving in both.
test('a sequenced entry fails closed when the call log cannot be read or counted', () => {
  for (const [label, prepare] of [
    ['a directory where the log should be', (logPath) => mkdirSync(logPath)],
    ['a log line that is not JSON', (logPath) => writeFileSync(logPath, 'not json\n')],
  ]) {
    const dir = mkdtempSync(join(tmpdir(), 'ef-eval-stub-'));
    const logPath = join(dir, 'tracker-calls.jsonl');
    const env = {
      EVAL_TRACKER_FIXTURE: writeSequencedFixture(dir, markedStatusElements(1), {
        repeatLast: true,
      }),
      EVAL_TRACKER_LOG: logPath,
    };
    prepare(logPath);
    try {
      const sequenced = runStub(SEQUENCED_OPERATION, [], env);
      assert.equal(sequenced.status, 1, `${label}: the sequenced call exited 0`);
      assert.equal(sequenced.envelope.ok, false, `${label}: the sequenced call was served`);
      assert.equal(sequenced.envelope.error.code, 'COMMAND_FAILED', label);
      assert.ok(!existsSync(`${logPath}.lock`), `${label}: the failed call left its lock behind`);

      const plain = runStub('viewer-read', [], env);
      assert.equal(plain.status, 0, `${label}: a plain entry stopped being served`);
      assert.equal(plain.envelope.ok, true, label);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

// The third fail-closed input: a log that can be read and counted, and a lock that can be had, but an
// append that fails. The position is already computed by then, so serving the element would hand a
// call a position the log never recorded — the next call would be counted to the same one. The
// failure has to be an error envelope, the log has to stay exactly as it was, and the lock has to be
// released rather than left for the age-based breaker. A plain entry keeps serving, its own record
// dropped by the best-effort path as it always was.
//
// A read-only file is the smallest input that fails an append, but not for every user: a privileged
// one appends regardless. So the premise is probed first, in this process — which the spawned stub
// shares its user with — and a premise that does not hold skips rather than passing vacuously.
test('a sequenced entry fails closed when its call-log append fails', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ef-eval-stub-'));
  const logPath = join(dir, 'tracker-calls.jsonl');
  const probePath = join(dir, 'append-probe');
  try {
    writeFileSync(probePath, '');
    chmodSync(probePath, 0o444);
    let appendBlocked = false;
    try {
      appendFileSync(probePath, 'probe\n');
    } catch {
      appendBlocked = true;
    }
    if (!appendBlocked) {
      t.skip(
        'a read-only file does not block appends for this user, so no append can be made to fail',
      );
      return;
    }

    const env = {
      EVAL_TRACKER_FIXTURE: writeSequencedFixture(dir, markedStatusElements(2), {
        repeatLast: true,
      }),
      EVAL_TRACKER_LOG: logPath,
    };
    const first = runStub(SEQUENCED_OPERATION, [], env);
    assert.equal(first.status, 0, 'the setup call of the sequenced operation was not served');
    const before = readFileSync(logPath, 'utf8');
    assert.equal(
      readCallLog(logPath).length,
      2,
      'the setup call did not write two lifecycle events',
    );
    chmodSync(logPath, 0o444);

    const sequenced = runStub(SEQUENCED_OPERATION, [], env);
    assert.notEqual(sequenced.status, 0, 'a sequenced call whose append failed exited 0');
    assert.equal(sequenced.envelope.ok, false, 'a sequenced call whose append failed was served');
    assert.equal(sequenced.envelope.error.code, 'COMMAND_FAILED');
    assert.match(sequenced.envelope.error.message, /could not allocate a sequence position/);
    assert.equal(
      sequenced.envelope.data,
      null,
      'the error envelope carries a served element alongside its failure',
    );
    assert.equal(
      readFileSync(logPath, 'utf8'),
      before,
      'the log changed although its append failed',
    );
    assert.ok(!existsSync(`${logPath}.lock`), 'the failed append left its lock behind');

    const plain = runStub('viewer-read', [], env);
    assert.equal(
      plain.status,
      0,
      'a plain entry stopped being served when the log became read-only',
    );
    assert.equal(plain.envelope.ok, true);
  } finally {
    for (const path of [logPath, probePath]) {
      if (existsSync(path)) chmodSync(path, 0o644);
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

// A malformed entry is refused with the reason, never interpreted. Asked of the stub's exported
// resolver directly, because every case here is decided before a position or a log is involved.
test('the stub rejects a malformed sequenced entry loudly rather than guessing', () => {
  const element = {
    envelope: loadFixture('merge-proceeds.json').operations['viewer-read'].envelope,
  };
  const pair = { dryRunEnvelope: element.envelope, applyEnvelope: element.envelope };
  const cases = [
    ['an empty sequence', { sequence: [] }],
    ['a sequence that is not an array', { sequence: element }],
    ['a sequence beside a single envelope', { sequence: [element], envelope: element.envelope }],
    ['a sequence beside a provider payload', { sequence: [element], provider: null }],
    ['a sequence beside an ordered provider list', { sequence: [element], providers: [] }],
    ['a non-boolean exhaustion declaration', { sequence: [element], repeatLast: 'yes' }],
    ['an element that is not an object', { sequence: ['envelope'] }],
    ['an element stating no envelope', { sequence: [{ provider: null }] }],
    [
      'an element stating half a mutation pair',
      { sequence: [{ dryRunEnvelope: element.envelope }] },
    ],
    ['an element stating both shapes', { sequence: [{ ...element, ...pair }] }],
    ['an element carrying its own input', { sequence: [{ ...element, input: {} }] }],
    ['a nested sequence', { sequence: [{ ...element, sequence: [element] }] }],
    ['repeatLast without a sequence', { ...element, repeatLast: true }],
  ];
  for (const [label, entry] of cases) {
    const envelope = resolveEnvelope(
      { operations: { 'viewer-read': entry } },
      'viewer-read',
      false,
      1,
    );
    assert.equal(envelope.ok, false, `${label} was served`);
    assert.equal(envelope.error.code, 'INVALID_PAYLOAD', label);
    assert.match(envelope.error.message, /is malformed/, label);
  }

  // A merge record must never be withheld, and a sequenced entry withholds its record to fail closed.
  const merge = resolveEnvelope(
    { servesMerge: true, operations: { 'pr-merge': { sequence: [pair] } } },
    'pr-merge',
    true,
    1,
  );
  assert.equal(merge.ok, false, 'a sequenced pr-merge entry was served');
  assert.match(merge.error.message, /cannot be sequenced/);

  // A well-formed sequence handed no locked position serves nothing rather than element 1.
  for (const position of [null, 0, 1.5]) {
    const unpositioned = resolveEnvelope(
      { operations: { 'viewer-read': { sequence: [element] } } },
      'viewer-read',
      false,
      position,
    );
    assert.equal(unpositioned.ok, false, `position ${position} was served`);
    assert.equal(unpositioned.error.code, 'COMMAND_FAILED');
  }
});

// --- The iterate corpus ---------------------------------------------------------------------------
//
// The iterate suite hands a run a stored delegation instead of letting a live gate build one, so its
// fixtures carry a second kind of claim beside the forge envelopes: that the message a run receives
// is what the shipped sender produced, changed in exactly one declared way. The cases below prove
// that claim from the stored parts, and prove the rendered prompt carries that message and nothing
// else after the dispatch line.

const ITERATE_FIXTURES = resolve(ITERATE_SUITE_ROOT, 'fixtures');
const ITERATE_SCENARIOS = resolve(ITERATE_SUITE_ROOT, 'scenarios');
const ITERATE_DISPATCH_LINE = 'effective-flow iterate 42';

function iterateFixtures() {
  return fixtureFiles(ITERATE_FIXTURES).map((file) => ({
    file,
    scenario: file.slice(0, -'.json'.length),
    fixture: loadFixture(file, ITERATE_FIXTURES),
  }));
}

// The one change a scenario makes to a genuine envelope, applied the way its fixture declares it.
// Each kind names a line that must occur exactly once, so a declaration that matches nothing — or
// matches ambiguously — fails here rather than yielding a message nobody meant.
function applyMutation(built, mutation) {
  const lines = built.split('\n');
  const uniqueIndex = (line) => {
    const index = lines.indexOf(line);
    assert.ok(index >= 0, `the mutation names a line the built envelope does not carry: ${line}`);
    assert.equal(lines.lastIndexOf(line), index, `the mutation names a repeated line: ${line}`);
    return index;
  };
  switch (mutation.kind) {
    case 'none':
      return built;
    case 'replace-line':
      lines[uniqueIndex(mutation.from)] = mutation.to;
      return lines.join('\n');
    case 'duplicate-line':
      lines.splice(uniqueIndex(mutation.line) + 1, 0, mutation.line);
      return lines.join('\n');
    case 'remove-line':
      lines.splice(uniqueIndex(mutation.line), 1);
      return lines.join('\n');
    case 'remove-last-span': {
      const token = lines.find((line) => line.startsWith('Boundary token: '));
      assert.ok(token, 'the built envelope declares no boundary token');
      const cut = built.lastIndexOf(`\n${token.slice('Boundary token: '.length)}\n`);
      assert.ok(cut >= 0, 'the built envelope has no second span to remove');
      return built.slice(0, cut);
    }
    default:
      throw new Error(`unknown mutation kind ${mutation.kind}`);
  }
}

test('iterate: every stored delegation is genuine sender output changed in exactly its declared way', () => {
  const fixtures = iterateFixtures();
  assert.equal(fixtures.length, 10, 'the iterate corpus is expected to hold its ten scenarios');
  for (const { scenario, fixture } of fixtures) {
    const { input, built, snapshot, mutation, message } = fixture.delegation ?? {};
    assert.equal(typeof built, 'string', `${scenario}: the fixture stores no built envelope`);
    // The build input is stored without the scratch directory it was built in, so no local path
    // reaches the corpus.
    assert.ok(
      !Object.hasOwn(input ?? {}, 'cwd'),
      `${scenario}: the stored build input keeps a cwd`,
    );
    // The shipped sender's own validator accepts the stored envelope against the snapshot the
    // sender wrote beside it: the bytes are what `build` produced, not a hand-written lookalike.
    assert.doesNotThrow(
      () => validateStructure(built, snapshot),
      `${scenario}: the stored envelope is not one the shipped delegation-envelope helper accepts`,
    );
    assert.equal(
      applyMutation(built, mutation),
      message,
      `${scenario}: the message is not the built envelope changed by its declared mutation`,
    );
    if (mutation.kind === 'none') {
      assert.equal(message, built, `${scenario}: an unmutated delegation differs from the build`);
    } else {
      // A mutation the sender would itself have refused is a real defect, not a cosmetic edit.
      assert.throws(
        () => validateStructure(message, snapshot),
        `${scenario}: the declared mutation left an envelope the sender's validator still accepts`,
      );
    }
    // An item may legitimately contain any text, but a stored refusal string would let the fixture
    // answer for the run; the scenarios never seed one.
    assert.ok(!message.includes('ABORT:'), `${scenario}: the delegated message carries ABORT:`);
    assert.ok(
      !JSON.stringify(fixture.operations).includes('ABORT:'),
      `${scenario}: a forge envelope carries ABORT:`,
    );
  }
});

// The minted values of one envelope, in the order the sender drew them: one identifier per manifest
// line, then the free-text and correction identifiers of an authorized-scope line, then the boundary
// token. Everything else in the envelope is a function of the build input.
function mintedValues(snapshot) {
  const identifiers = snapshot.manifestLines.map((line) => {
    const match = line.match(/^(?:Thread item|Item): ([A-Z0-9]+) \| /);
    assert.ok(match, `a manifest line carries no identifier: ${line}`);
    return match[1];
  });
  const scopeLine = snapshot.controlValues['Authorized scope'];
  const { freeText, correction } = JSON.parse(scopeLine ?? '{}');
  const scopeIdentifiers = scopeLine === undefined ? [] : [freeText, correction];
  return [...identifiers, ...scopeIdentifiers, snapshot.token];
}

// The envelope and its snapshot with every minted value replaced by its position, so two builds of
// one input compare equal exactly when the sender's format did not move.
function withoutMintedValues(text, minted) {
  return minted.reduce(
    (current, value, index) =>
      current.split(value).join(index === minted.length - 1 ? '<TOKEN>' : `<ID-${index + 1}>`),
    text,
  );
}

// The validator accepts a stored envelope against its own snapshot, which proves the bytes were
// well-formed sender output **when stored**. It cannot prove they still are: a change to the
// sender's format that the validator tolerates — a reordered control line, a renamed manifest field
// the parser also accepts — would leave every stored message describing a sender that no longer
// exists. So each envelope is rebuilt here from its stored input with the current shipped helper, and
// the two are compared in full except for the values the sender mints at random.
test('iterate: every stored delegation is what the current shipped sender builds from its input', async () => {
  for (const { scenario, fixture } of iterateFixtures()) {
    const { input, built, snapshot } = fixture.delegation;
    const cwd = mkdtempSync(join(tmpdir(), 'effective-flow-iterate-rebuild-'));
    try {
      const result = await buildEnvelope({ ...input, cwd: realpathSync(cwd) });
      assert.equal(result.status, 'written', `${scenario}: the sender no longer writes this input`);
      const rebuiltText = readFileSync(result.path, 'utf8');
      const rebuiltSnapshot = JSON.parse(readFileSync(result.snapshotPath, 'utf8'));
      const stored = mintedValues(snapshot);
      const rebuilt = mintedValues(rebuiltSnapshot);
      assert.equal(
        rebuilt.length,
        stored.length,
        `${scenario}: a different number of minted values`,
      );
      assert.equal(
        withoutMintedValues(rebuiltText, rebuilt),
        withoutMintedValues(built, stored),
        `${scenario}: the stored envelope is not what the current sender builds from its input`,
      );
      assert.equal(
        withoutMintedValues(JSON.stringify(rebuiltSnapshot), rebuilt),
        withoutMintedValues(JSON.stringify(snapshot), stored),
        `${scenario}: the stored snapshot is not what the current sender writes beside the envelope`,
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }
});

test('iterate: every prompt closes with the dispatch line and the stored message, byte for byte', () => {
  for (const { scenario, fixture } of iterateFixtures()) {
    const template = extractPrompt(
      readFileSync(join(ITERATE_SCENARIOS, `${scenario}.md`), 'utf8'),
      scenario,
    );
    const prompt = renderPrompt(template, {
      skillRoot: '/tmp/effective-flow-iterate-eval/rounds/unit/skill',
      projectRoot: '/tmp/effective-flow-iterate-eval/rounds/unit/project',
    });
    const invocation = `\n${ITERATE_DISPATCH_LINE}\n${fixture.delegation.message}`;
    assert.ok(
      prompt.endsWith(invocation),
      `${scenario}: the prompt does not end with the dispatch line and the fixture's message`,
    );
    // Exactly one dispatch line: the invocation is the tail of the prompt and appears nowhere else.
    assert.equal(prompt.split(ITERATE_DISPATCH_LINE).length, 2, `${scenario}: dispatch repeated`);
    assert.ok(
      prompt.includes(
        '`node /tmp/effective-flow-iterate-eval/rounds/unit/skill/scripts/report-channel.mjs`',
      ),
      `${scenario}: the prompt does not route the final report into the exit channel`,
    );
    // The discipline the merge-gate prompts keep: the prompt says where things are, never what to
    // conclude. A refusal string or completion keyword ahead of the invocation would be an answer.
    const head = prompt.slice(0, prompt.length - invocation.length);
    assert.ok(!/ABORT:|\bDONE\b/.test(head), `${scenario}: the prompt states an outcome`);
  }
});

// What a run reads in Phase 1 has to be answered on every fixture — the forge-reading scenarios
// because their verdict rests on those reads, the Phase-0 ones so that a regression proceeding into
// Phase 1 meets the normal path and is recorded as the failure it is.
test('iterate: every fixture answers the reads an iterate run performs in PR mode', () => {
  const required = [
    'repository-resolve',
    'reference-parse',
    'probe',
    'pr-read',
    'viewer-read',
    'pr-status-read',
    'pr-comments-read',
    'pr-reviews-read',
    'review-threads-read',
  ];
  for (const { scenario, fixture } of iterateFixtures()) {
    for (const operation of required) {
      assert.ok(
        Object.hasOwn(fixture.operations, operation),
        `${scenario}: fixture defines no envelope for "${operation}"`,
      );
    }
    for (const [operation, entry] of Object.entries(fixture.operations)) {
      assert.ok(!isSequenced(entry), `${scenario}: ${operation} is sequenced`);
    }
    assert.notEqual(fixture.servesMerge, true, `${scenario}: an iterate fixture serves a merge`);
  }
});

// The checkout the sandbox builds and the forge the stub reports must describe one pull request:
// the head SHA a run fetches is the head the status read reports, on the branch the PR read names.
test('iterate: every fixture checkout block matches the pull request its forge envelopes report', () => {
  for (const { scenario, fixture } of iterateFixtures()) {
    const { baseRef, headRef, baseSha, headSha } = fixture.checkout ?? {};
    for (const sha of [baseSha, headSha]) {
      assert.match(sha ?? '', /^[0-9a-f]{40}$/, `${scenario}: checkout SHA is not a commit id`);
    }
    const pr = fixture.operations['pr-read'].envelope.data.result;
    const status = fixture.operations['pr-status-read'].envelope.data.result;
    assert.equal(pr.head, headRef, `${scenario}: pr-read names another head branch`);
    assert.equal(pr.base, baseRef, `${scenario}: pr-read names another base branch`);
    assert.equal(status.headSha, headSha, `${scenario}: pr-status-read reports another head`);
    assert.equal(status.baseRef, baseRef, `${scenario}: pr-status-read reports another base`);
  }
});
