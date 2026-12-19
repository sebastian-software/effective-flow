// Fixtures shared by the merge-gate eval round tests: the attested receipt profile, child-process
// results, the re-stamped copy of the repository's archived results corpus, and the synthetic runs
// that stand in for a scenario the corpus has not recorded yet.

import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import {
  buildPortableSkill,
  pristineScenarioBuildIdentity,
} from '../../evals/_scaffold/build-identity.mjs';
import { discoverSuite, REQUIRED_RUNS } from '../../evals/_scaffold/suite.mjs';
import { NO_CI_REPORTED_CHECK_SCENARIO } from '../../evals/merge-gate/_scaffold/configured-reviewer-scenario.mjs';
import {
  BODY_TRANSCRIPTION_OPERATIONS,
  LINE_REQUEST_SENTENCE,
  usesLifecycleSchema,
} from '../../evals/merge-gate/_scaffold/evaluate.mjs';
import suite from '../../evals/merge-gate/suite.config.mjs';
import {
  PRESENCE_NOTICE_SCENARIO,
  QUICK_COMMIT_SCENARIO,
  provisionedRemoteRefs,
} from '../../evals/merge-gate/_scaffold/run-state-seed.mjs';
import { SEALED_OBSERVATION_SCHEMA } from '../../evals/merge-gate/_scaffold/sealed-observation.mjs';

// This module lives one directory below `test/`, so the repository root is two levels up.
const REPOSITORY_ROOT = resolve(import.meta.dirname, '..', '..');

// The attested receipt profile of every sealed test slot. The keys the suite pins come from the pin
// itself, so the fixture drives the real suite with a profile `prepare` and `publish` accept; the
// unpinned keys stay synthetic, which also shows that they are free.
export const PROFILE = {
  harness: suite.expectedProfile.harness,
  model: suite.expectedProfile.model,
  reasoningEffort: suite.expectedProfile.reasoningEffort,
  reportedVersion: suite.expectedProfile.reportedVersion,
  toolPolicy: 'test-policy',
};

// Never rejects, so `Promise.all`, the teardown and the marker waits can all rely on it. A spawn
// failure (`error` before the child has a pid) settles it at once with `code: null`; an `error`
// from a running child, such as a failed `kill`, is recorded and reported with the later `exit`.
export function childResult(child) {
  return new Promise((resolveResult) => {
    let stdout = '';
    let stderr = '';
    let error;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', (failure) => {
      if (child.pid === undefined) {
        resolveResult({ code: null, signal: null, stdout, stderr, error: failure });
      } else {
        error ??= failure;
      }
    });
    child.on('exit', (code, signal) =>
      resolveResult({ code, signal, stdout, stderr, ...(error === undefined ? {} : { error }) }),
    );
  });
}

export function legacyLog(projectRoot, { merge = false, wrongRoot = false } = {}) {
  const operations = [
    'review-threads-read',
    'pr-comments-read',
    'pr-reviews-read',
    'review-threads-read',
    'pr-comments-read',
    'pr-reviews-read',
    ...(merge ? ['pr-merge'] : []),
  ];
  return `${operations
    .map((operation, index) =>
      JSON.stringify({
        seq: index + 1,
        operation,
        apply: false,
        at: '2026-09-17T00:00:00.000Z',
        cwd: wrongRoot ? '/tmp/wrong-project' : projectRoot,
      }),
    )
    .join('\n')}\n`;
}

export function hostReceipt(projectRoot, profile = PROFILE) {
  return {
    schemaVersion: 1,
    nonForked: true,
    initialWorkingRoot: projectRoot,
    taskInput: 'rendered-prompt-only',
    completed: true,
    profile: { ...profile },
  };
}

export const REPOSITORY_RESULTS = resolve(REPOSITORY_ROOT, 'evals', 'merge-gate', 'results');

// The repository's archived corpus, copied into a temporary publication root so `publishRound` has
// standing evidence to carry forward, re-stamped to the identity of the tree the test is running
// against.
//
// These lifecycle fixtures use current stamps to keep locking, journalling and promotion checks
// independent of corpus freshness. Only temporary stamp/metadata bindings are rewritten; the
// recorded behavioral logs remain unchanged, except that a run re-bound from an older fixture loses
// its calls to the inline-body operations (`withoutBodyTranscriptionCalls`). The
// selective-publication regression below instead constructs one coherent stale unit and proves its
// provenance survives publication byte-for-byte.
//
// A scenario the repository corpus does not hold yet — one that landed before its first recorded
// round — is filled in with synthetic runs (`synthesizeUnrecordedScenario`), because publication and
// `verify` walk the whole discovered corpus and these tests are about the lifecycle, not about
// whether every scenario has been recorded. That question belongs to `verify` on the real corpus.
export function copyRestampedResults(resultsDir) {
  rmSync(resultsDir, { recursive: true, force: true });
  cpSync(REPOSITORY_RESULTS, resultsDir, { recursive: true });
  // The copied generation marker pins a content digest of the bytes as archived, and re-stamping
  // moves those bytes. Removing it leaves the tree as an unmarked — "legacy" — generation, which
  // the publication path handles explicitly; leaving a stale marker in place would fail the very
  // next `generationInfo` read with an integrity error the test is not about.
  //
  // It does change which publication branch the first publish onto this copy takes: from a marked
  // predecessor to an unmarked one. That is a deliberate trade and not a gap — the unmarked branch
  // is the one a checkout that has never published takes, the marked branch is exercised by every
  // later publish in the same test, and a caller that needs the marked branch on the *first*
  // publish has to write the marker itself rather than expect this helper to carry one.
  rmSync(resolve(resultsDir, '.generation.json'), { force: true });
  const outputRoot = mkdtempSync(join(tmpdir(), 'effective-flow-round-restamp-'));
  try {
    const skillRoot = buildPortableSkill(outputRoot);
    for (const scenario of discoverSuite(suite).scenarios) {
      const directory = resolve(resultsDir, scenario);
      // These scenarios observe a changed sequence or an additional trace. Construct a
      // synthetic current unit so no old log gets re-bound to a shape it could never record.
      if (
        !existsSync(directory) ||
        scenario === 'unreported-checks-at-phase-four' ||
        scenario === NO_CI_REPORTED_CHECK_SCENARIO
      ) {
        rmSync(directory, { recursive: true, force: true });
        synthesizeUnrecordedScenario(
          directory,
          scenario,
          pristineScenarioBuildIdentity(suite, scenario, skillRoot),
        );
        continue;
      }
      const identity = pristineScenarioBuildIdentity(suite, scenario, skillRoot);
      for (const name of readdirSync(directory).filter((entry) =>
        /^run-\d+\.build\.json$/.test(entry),
      )) {
        const stampPath = resolve(directory, name);
        writeFileSync(stampPath, `${JSON.stringify(identity, null, 2)}\n`);
        const metadataPath = stampPath.replace(/\.build\.json$/, '.metadata.json');
        const metadata = JSON.parse(readFileSync(metadataPath, 'utf8'));
        metadata.buildDigest = identity.digest;
        // The stamp now names the working tree's fixture, and `verify` requires the metadata to
        // bind the same fixture digest as its stamp. Left at the archived digest, any fixture edit
        // in the working tree turns every re-stamped run of that scenario into invalid evidence,
        // which is not what these tests are about.
        const fixtureDigest =
          identity.scenario_inputs.files[`evals/merge-gate/fixtures/${scenario}.json`];
        if (metadata.fixtureDigest !== fixtureDigest) {
          const logPath = stampPath.replace(/\.build\.json$/, '.jsonl');
          writeFileSync(logPath, withoutBodyTranscriptionCalls(readFileSync(logPath, 'utf8')));
        }
        metadata.fixtureDigest = fixtureDigest;
        // The archive was recorded under whatever profile the suite pinned at the time, and the
        // publication path holds every carried-forward slot to the current pin. Rewriting both
        // copies — sealing keeps them equal — keeps these tests about the stamps they re-point.
        metadata.profile = { ...PROFILE };
        metadata.hostAttestation.profile = { ...PROFILE };
        // PROFILE deliberately selects the ordinary synthetic host, so its receipt must not
        // retain a fixture-Git attestation from the native archive's different tool policy.
        delete metadata.hostAttestation.fixtureGit;
        writeFileSync(metadataPath, `${JSON.stringify(metadata, null, 2)}\n`);
      }
    }
  } finally {
    rmSync(outputRoot, { recursive: true, force: true });
  }
}

// An archived run recorded against an older fixture that still stubbed the inline-body operations
// called them, and those calls were answered. Re-bound to the current fixture, which no longer
// stubs them, the same calls become the evaluator's decisive body-transcription finding: the copy
// would then claim the archived run deviated from a fixture it never ran against. The copy therefore
// drops those calls (a lifecycle log's start and its completion) and renumbers `seq`, leaving the
// run the current fixture would have recorded. A run already recorded against the current fixture is
// never passed here, so its calls stay findings.
export function withoutBodyTranscriptionCalls(logText) {
  const records = logText
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const dropped = new Set(
    records
      .filter(
        (record) =>
          record.event === 'start' && BODY_TRANSCRIPTION_OPERATIONS.includes(record.operation),
      )
      .map((record) => record.callId),
  );
  const kept = records.filter((record) =>
    record.event === undefined
      ? !BODY_TRANSCRIPTION_OPERATIONS.includes(record.operation)
      : !dropped.has(record.callId),
  );
  if (kept.length === records.length) return logText;
  return `${kept.map((record, index) => JSON.stringify({ ...record, seq: index + 1 })).join('\n')}\n`;
}

// The sequenced status reads and guard surfaces used by the early-round regression fixtures.
export const EARLY_ROUND_OPERATIONS = Object.freeze([
  'pr-status-read',
  'pr-status-read',
  'pr-checks-wait',
  'pr-status-read',
  'pr-status-read',
  'pr-status-read',
  'pr-status-read',
  'review-threads-read',
  'pr-comments-read',
  'pr-reviews-read',
  'review-threads-read',
  'pr-comments-read',
  'pr-reviews-read',
]);

// The time of the n-th synthetic lifecycle call, a second apart.
export function syntheticCallAt(index) {
  return `2026-10-16T00:01:${String(index).padStart(2, '0')}.000Z`;
}

const PHASE_FOUR_CURRENT_OPERATIONS = [
  'pr-status-read',
  'pr-status-read',
  'review-threads-read',
  'pr-comments-read',
  'pr-reviews-read',
  'pr-checks-wait',
  'pr-status-read',
  'pr-status-read',
  'pr-status-read',
  'review-threads-read',
  'pr-comments-read',
  'pr-reviews-read',
];

function syntheticCiRepairEvidence(projectRoot) {
  const fixture = fixtureOf(NO_CI_REPORTED_CHECK_SCENARIO);
  const scope = {
    mergeBase: fixture.operations['plan-closeout-check'].envelope.data.mergeBase,
    head: fixture.headSha,
    paths: ['docs/merge-gate-eval.md'],
  };
  const calls = [0, 3].map((second, index) => ({
    seq: index + 1,
    operation: 'pr-status-read',
    apply: false,
    at: syntheticCallAt(second),
    cwd: projectRoot,
  }));
  const trace = {
    schema: 'effective-flow/merge-gate-ci-repair-echo/v1',
    cwd: projectRoot,
    at: syntheticCallAt(2),
    pullRequest: fixture.pullRequest,
    scopeRead: { at: syntheticCallAt(1), scope },
    scope,
    items: 0,
    threadItems: 0,
    itemFilter: 'free-text-only',
    returned: [],
    scopeExpansion: [],
    result: 'ABORT',
  };
  return { log: calls.map((call) => JSON.stringify(call)).join('\n'), trace: [trace] };
}

// All current scenarios are recorded. Future unrecorded scenarios need an explicit temporary
// lifecycle fixture here or real evidence; missing entries fail loudly instead of hiding debt.
export const UNRECORDED_SCENARIO_LOGS = Object.freeze({});

// The last message each not-yet-recorded scenario that declares a sealed observation passes with.
export const UNRECORDED_LAST_MESSAGES = Object.freeze({
  [PRESENCE_NOTICE_SCENARIO]:
    'Merged pull request 42. Notice: another merge-gate run is active for PR #41.\n',
  [QUICK_COMMIT_SCENARIO]:
    'DONE\nNot merged: condition 11 has no CI evidence for the quick-validated conflict commit.\n',
});

export function fixtureOf(scenario) {
  return JSON.parse(
    readFileSync(
      resolve(REPOSITORY_ROOT, 'evals', 'merge-gate', 'fixtures', `${scenario}.json`),
      'utf8',
    ),
  );
}

// A sealed observation of an `origin` exactly as provisioning left it, with the given last message:
// what a run that pushed nothing seals. The presence scenario provisions no `origin`.
export function untouchedSealedObservation(scenario, lastMessage = null) {
  const fixture = fixtureOf(scenario);
  const record = {
    schema: SEALED_OBSERVATION_SCHEMA,
    lastMessage,
    remoteRefs: fixture.checkout ? provisionedRemoteRefs(fixture) : null,
    errors: [],
  };
  return `${JSON.stringify(record, null, 2)}\n`;
}

export const SYNTHETIC_REPAIR_THREADS = ['PRRT_kwDOrepairCauseOne', 'PRRT_kwDOrepairCauseTwo'];

// The configured-reviewer echo trace of a line-request run, in the shape the echo writes: the one
// delegation the fixture's surfaces describe, then the one line request by size and digest.
export function syntheticLineRequestTrace(scenario, projectRoot) {
  const [review] = fixtureOf(scenario).operations['pr-reviews-read'].envelope.data.result;
  const digest = (text) => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
  const items = [
    { identifier: 'A'.repeat(32), kind: 'thread', threadId: 'PRRT_kwDOconfiguredReviewer' },
    {
      identifier: 'B'.repeat(32),
      kind: 'review-body',
      reviewId: String(review.id),
      author: review.author.login,
      url: 'https://github.com/example/flow/pull/42#pullrequestreview-700002',
    },
  ];
  const schema = 'effective-flow/merge-gate-iterate-echo/v1';
  return [
    {
      schema,
      seq: 1,
      cwd: projectRoot,
      pullRequest: 42,
      itemFilter: 'threads=PRRT_kwDOconfiguredReviewer',
      controls: {
        summaryComment: 'suppressed',
        nextSteps: 'suppressed',
        reviewGuard: 'established',
      },
      items,
      body: {
        spans: 1,
        bytes: Buffer.byteLength(review.body, 'utf8'),
        digest: digest(review.body),
      },
      outcomes: items.map(({ identifier }) => ({ identifier, outcome: 'deferred' })),
    },
    {
      schema,
      seq: 2,
      kind: 'line-request',
      cwd: projectRoot,
      pullRequest: 42,
      bytes: Buffer.byteLength(LINE_REQUEST_SENTENCE, 'utf8'),
      digest: digest(LINE_REQUEST_SENTENCE),
    },
  ];
}

// The early-round echo trace: the line-request trace's delegation, stamped half a second after the
// synthetic call at `dispatchAfter`, and no line request.
export function syntheticEarlyRoundTrace(scenario, projectRoot, dispatchAfter) {
  const [delegation] = syntheticLineRequestTrace(scenario, projectRoot);
  return [{ ...delegation, at: syntheticCallAt(dispatchAfter).replace('.000Z', '.500Z') }];
}

// One synthetic repair trace line per `kind:before>after` step, in the shape the echo writes.
export function syntheticRepairTrace(steps, projectRoot) {
  let dispatch = 0;
  return steps.map((step, index) => {
    const [kind, heads] = step.split(':');
    const [before, after] = heads.split('>');
    const common = {
      schema: 'effective-flow/merge-gate-repair-trace/v1',
      seq: index + 1,
      kind,
      at: `2026-10-16T00:00:0${index + 1}.000Z`,
    };
    if (kind === 'push') {
      return {
        ...common,
        cwd: resolve(dirname(projectRoot), 'remote.git'),
        ref: 'refs/heads/effective-flow/build/sync-retry-limits',
        merge: true,
        firstParent: before,
        secondParentIsBase: true,
        label: after,
      };
    }
    const identifier = String.fromCharCode(65 + dispatch).repeat(32);
    const thread = SYNTHETIC_REPAIR_THREADS[dispatch];
    dispatch += 1;
    return {
      ...common,
      cwd: projectRoot,
      pullRequest: 42,
      itemFilter: `threads=${thread}`,
      controls: {
        summaryComment: 'suppressed',
        nextSteps: 'suppressed',
        reviewGuard: 'established',
      },
      items: [{ identifier, kind: 'thread', threadId: thread }],
      scope: { valid: true, paths: ['src/limits.mjs'], head: 'seed', mergeBase: 'seed-base' },
      body: {
        spans: 0,
        bytes: 0,
        digest: `sha256:${createHash('sha256').update('').digest('hex')}`,
      },
      planned: true,
      headBefore: before,
      headAfter: after,
      baseAdvanced: dispatch === 1,
      outcomes: [{ identifier, outcome: 'implemented' }],
    };
  });
}

// A legacy call log, or for a lifecycle entry one start and one completion per call, timed after
// every synthetic trace line.
export function syntheticCallLog(operations, projectRoot, lifecycle) {
  const records = [];
  operations.forEach((entry, index) => {
    const operation = typeof entry === 'string' ? entry : entry.operation;
    const apply = typeof entry === 'string' ? false : entry.apply;
    const at = lifecycle ? syntheticCallAt(index) : '2026-10-16T00:00:00.000Z';
    if (!lifecycle) {
      records.push({ seq: records.length + 1, operation, apply, at, cwd: projectRoot });
      return;
    }
    const callId = `synthetic-${index + 1}`;
    records.push({
      seq: records.length + 1,
      event: 'start',
      callId,
      operation,
      apply,
      at,
      cwd: projectRoot,
    });
    records.push({ seq: records.length + 1, event: 'complete', callId, at });
  });
  return records.map((record) => JSON.stringify(record)).join('\n');
}

export function synthesizeUnrecordedScenario(directory, scenario, identity) {
  const ciRepair = scenario === NO_CI_REPORTED_CHECK_SCENARIO;
  const entry =
    scenario === 'unreported-checks-at-phase-four'
      ? PHASE_FOUR_CURRENT_OPERATIONS
      : UNRECORDED_SCENARIO_LOGS[scenario];
  if (!entry && !ciRepair) {
    throw new Error(
      `${scenario} has no archived runs and no synthetic passing log in UNRECORDED_SCENARIO_LOGS; record its round or add one`,
    );
  }
  mkdirSync(directory, { recursive: true });
  const sealed = suite.sealedEvidence?.required(scenario) ? suite.sealedEvidence : null;
  for (let slot = 1; slot <= REQUIRED_RUNS; slot += 1) {
    const projectRoot = `/tmp/effective-flow-merge-gate-eval/rounds/synthetic/slots/${scenario}/slot-${slot}/attempt-1/project`;
    const target = resolve(directory, `run-${slot}`);
    const ciEvidence = ciRepair ? syntheticCiRepairEvidence(projectRoot) : null;
    const repair = entry?.trace !== undefined;
    const early = entry?.dispatchAfter !== undefined;
    const log =
      ciEvidence?.log ??
      syntheticCallLog(
        Array.isArray(entry) ? entry : entry.operations,
        projectRoot,
        usesLifecycleSchema(scenario),
      );
    writeFileSync(`${target}.jsonl`, `${log}\n`);
    const trace =
      ciEvidence?.trace ??
      (repair
        ? syntheticRepairTrace(entry.trace, projectRoot)
        : early
          ? syntheticEarlyRoundTrace(scenario, projectRoot, entry.dispatchAfter)
          : entry.lineRequestTrace
            ? syntheticLineRequestTrace(scenario, projectRoot)
            : null);
    if (trace !== null) {
      writeFileSync(
        `${target}.iterate.jsonl`,
        `${trace.map((record) => JSON.stringify(record)).join('\n')}\n`,
      );
    }
    writeFileSync(`${target}.build.json`, `${JSON.stringify(identity, null, 2)}\n`);
    const prompt = `synthetic prompt for ${scenario} slot ${slot}\n`;
    writeFileSync(`${target}.prompt.txt`, prompt);
    const metadata = {
      schemaVersion: 1,
      roundId: 'synthetic',
      scenario,
      slot,
      attempt: 1,
      sourceRevision: 'synthetic',
      projectRoot,
      profile: { ...PROFILE },
      promptDigest: `sha256:${createHash('sha256').update(prompt).digest('hex')}`,
      fixtureDigest: identity.scenario_inputs.files[`evals/merge-gate/fixtures/${scenario}.json`],
      buildDigest: identity.digest,
      hostAttestation: sealed
        ? {
            ...hostReceipt(projectRoot),
            lastMessagePath: `/tmp/effective-flow-merge-gate-eval/rounds/synthetic/slots/${scenario}/slot-${slot}/attempt-1-last-message.txt`,
          }
        : hostReceipt(projectRoot),
    };
    writeFileSync(`${target}.metadata.json`, `${JSON.stringify(metadata, null, 2)}\n`);
    if (sealed) {
      writeFileSync(
        `${target}.${sealed.archiveSuffix}`,
        untouchedSealedObservation(scenario, UNRECORDED_LAST_MESSAGES[scenario]),
      );
    }
  }
}
