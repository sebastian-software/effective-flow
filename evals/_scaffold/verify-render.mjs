// The per-suite verdict of `verify`, rendered to supplied sinks. One function serves both
// `pnpm eval <suite> verify` and `pnpm eval all verify`, so a suite's verdict text cannot drift
// between the two paths. This module runs nothing on import: `eval.mjs` runs `main()` when it is
// imported, so neither `verify-all.mjs` nor a test could take the renderer from there.
//
// Golden output captured from the CLI before this module existed lives in
// `test/fixtures/eval-verify-render/`; the rendering must stay byte-identical to it.

import { LEGACY_COMPLETE_RUNS } from './run-policy.mjs';

// Validated before the build runs, so a typo costs a message rather than a build, and rejected
// rather than falling back to `report`: a workflow step that meant `strict` and mistyped it would
// otherwise pass silently, which is the one failure this gate cannot have.
export function verifyMode(value) {
  const mode = value ?? 'report';
  if (mode !== 'report' && mode !== 'strict') {
    throw new Error(`--mode accepts report or strict, not ${mode}`);
  }
  return mode;
}

// The per-run verdicts as one counted summary rather than one line per run. Thirty lines saying
// `waived (version-stamp)` is the ordinary state of the corpus for most of a release cycle, and a
// report whose ordinary output is thirty uniform lines is one nobody reads the day it says
// something else. A waiver still has to be visible — it is a difference that was accepted, not an
// absence of one — so it is counted by name instead of dropped.
function runSummary(runs) {
  const counts = new Map();
  for (const run of runs) {
    const key = run.waiver === undefined ? run.state : `${run.state}: ${run.waiver}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([key, count]) => `${count} ${key}`).join(', ');
}

function printFreshness(report, stdout) {
  // Which corpus produced this verdict, named before the verdict itself. A CI log otherwise says
  // six scenarios are current without ever saying what was read, and the one failure the results seam
  // in `eval.mjs` makes possible — a verdict about some other directory — is exactly the one an operator cannot
  // spot from the scenario lines alone.
  stdout.write(`corpus: ${report.resultsDir}\n`);
  for (const { scenario, state, current, runs, drift, details } of report.scenarios) {
    const summary = runs.length === 0 ? 'no archived runs' : runSummary(runs);
    // `requiredRuns` is what a new round provisions. A complete legacy five-run generation is no
    // `5/3`: it is shown against its own count, which `run-policy.mjs` still accepts.
    const required =
      runs.length === LEGACY_COMPLETE_RUNS && state !== 'surplus'
        ? LEGACY_COMPLETE_RUNS
        : report.requiredRuns;
    stdout.write(`${scenario}\t${state}\t${runs.length}/${required} run(s)\t${summary}\n`);
    if (current) stdout.write(`  candidate basis: ${current}\n`);
    if (details) stdout.write(`  ${details}\n`);
    for (const run of runs) {
      stdout.write(
        `  run-${run.slot}: freshness=${run.freshness ?? run.state}, integrity=${run.integrity ?? 'unspecified'}\n`,
      );
      for (const problem of run.validityProblems ?? []) stdout.write(`    invalid: ${problem}\n`);
      if (run.fixtureEvaluation) stdout.write(`    ${run.fixtureEvaluation}\n`);
      for (const finding of run.findings ?? []) stdout.write(`    recorded negative: ${finding}\n`);
    }
    // Named individually, because these are the runs somebody has to act on: which slots went
    // stale is what decides whether a scenario is re-recorded or the whole round is.
    //
    // A stale run also prints the pair of digests it disagrees on. The named files below say what
    // moved; the digests say which two builds are being compared, which is what an operator needs
    // to look one of them up in a round manifest or in another scenario's stamp and decide whether
    // the whole corpus drifted or only this run did.
    for (const run of runs) {
      const freshness = run.freshness ?? run.state;
      if (freshness !== 'stale' && freshness !== 'missing-stamp') continue;
      stdout.write(`  run-${run.slot}: ${freshness}\n`);
      if (freshness !== 'stale') continue;
      stdout.write(`    archived: ${run.archived}\n    current:  ${run.current}\n`);
    }
    // The moved files, for the first stale run of the scenario. This is the bisect list an operator
    // needs: a digest mismatch says the archived round observed something else, and only these
    // lines say what, which is the difference between re-recording a round on purpose and
    // re-recording it because a number changed and nobody could see why.
    if (drift.length === 0) continue;
    stdout.write('  changed since the round was recorded:\n');
    for (const line of drift) stdout.write(`${line}\n`);
  }
  stdout.write(`evidence debt: ${report.debt.join('; ') || 'none'}\n`);
  stdout.write(`integrity blockers: ${report.blocking.join('; ') || 'none'}\n`);
  for (const finding of report.findings)
    stdout.write(`recorded negative (applicability requires triage): ${finding}\n`);
  if (['build-context', 'focus'].includes(report.suite))
    stdout.write(
      `disabled capability: ${report.suite === 'build-context' ? 'automatic planned-build delegation (inline Quality available)' : 'sends (snapshot and follow-up paths are bound by the host acceptance record)'}; activation requires current applicable acceptance\n`,
    );
}

// Renders one suite's `verifyFreshness` report and answers whether that suite fails the run in the
// given mode. Writing the exit code is the caller's business: the single-suite CLI sets it once,
// the multi-suite run aggregates it over every suite.
export function renderVerifyReport(report, { suite, mode, stdout, stderr }) {
  printFreshness({ ...report, suite }, stdout);
  let failed = false;
  // Freshness debt and valid negative outcomes remain visible. Integrity failures are blocking
  // even when a verdict exists; thrown verifier errors take the same nonzero process boundary.
  if (report.failsReport) {
    stderr.write(`Invalid evidence: ${report.blocking.join('; ')}\n`);
    failed = true;
  }
  if (mode === 'strict' && report.failsStrict) {
    const failing = report.scenarios.filter(({ state }) => state !== 'current');
    stderr.write(
      `${failing.map(({ scenario, state }) => `${scenario} is ${state}`).join('; ')}\n` +
        'Full suite acceptance is unproven: resolve debt, invalidity and recorded negatives before activation ' +
        `(see evals/${suite}/README.md).\n`,
    );
    failed = true;
  }
  return failed;
}

// A verifier that threw produced no verdict; its message is what the CLI's top-level handler
// prints for the single-suite form, so the multi-suite run prints the same text for that suite.
export function renderVerifyError(error, { stderr }) {
  stderr.write(`${error.message}\n`);
}
