#!/usr/bin/env node

import { existsSync, readFileSync } from 'node:fs';
import process from 'node:process';
import {
  createRound,
  publishRound,
  publishRounds,
  recoverPublication,
  retireScenarios,
  retryAborted,
  retryInvalid,
  roundStatus,
  sealAttempt,
  verifyFreshness,
} from './_scaffold/round-core.mjs';
import { ALL_SUITES_NAME, loadSuite } from './_scaffold/suite-loader.mjs';
import { verifyAllSuites } from './_scaffold/verify-all.mjs';
import { renderVerifyReport, verifyMode } from './_scaffold/verify-render.mjs';

const COMMAND_OPTIONS = Object.freeze({
  prepare: new Set([
    'scenario',
    'harness',
    'model',
    'reasoning-effort',
    'reported-version',
    'tool-policy',
  ]),
  status: new Set(['round']),
  seal: new Set(['round', 'scenario', 'slot', 'receipt']),
  'retry-aborted': new Set(['round', 'scenario', 'slot', 'receipt']),
  'retry-invalid': new Set(['round', 'scenario', 'slot', 'reason']),
  publish: new Set(['round', 'sources']),
  recover: new Set(),
  // Removes archived results of scenarios that left the registry; `--scenario` repeats.
  retire: new Set(['scenario']),
  // `--mode` takes a value rather than being a bare `--strict` flag: the parser below requires a
  // value for every flag, so a boolean concept would have to special-case one option and would
  // reach the CLI rejection test for no gain. Two named modes also read better in a workflow step
  // than a flag whose absence is the interesting half.
  verify: new Set(['mode']),
});
// `all verify` has its own set: `--verdict-dir` belongs to the multi-suite form only, so the
// single-suite `verify` keeps rejecting it with its ordinary per-command message.
const ALL_VERIFY_OPTIONS = new Set(['mode', 'verdict-dir']);
const ALL_OPTIONS = new Set([
  ...Object.values(COMMAND_OPTIONS).flatMap((flags) => [...flags]),
  ...ALL_VERIFY_OPTIONS,
]);

function usage() {
  return `usage: node evals/eval.mjs <tool> <command> [options]
       node evals/eval.mjs all verify [--mode report|strict] [--verdict-dir DIR]

<tool> names a suite directory under evals/ that carries a suite.config.mjs (e.g. merge-gate).
all verifies every suite against one build, printing each suite's verdict under a "== <suite> =="
header; --verdict-dir additionally writes each verdict to DIR/<suite>.txt. all supports only verify.

commands:
  prepare [--scenario NAME ...] [profile flags]
  status --round ID|MANIFEST
  seal --round ID|MANIFEST --scenario NAME --slot N --receipt FILE
  retry-aborted --round ... --scenario ... --slot N --receipt FILE
  retry-invalid --round ... --scenario ... --slot N [--reason TEXT]
  publish --round ID|MANIFEST | --sources FILE
  recover
  retire --scenario NAME [--scenario NAME ...]
  verify [--mode report|strict]

profile flags: --harness, --model, --reasoning-effort, --reported-version, --tool-policy
Omitted profile values are recorded explicitly as "unknown". A suite may pin profile values:
prepare then rejects any deviation, an omitted pinned flag included, and publish rejects a
generation whose archived profile deviates. No command launches a model.
retire deletes results/<NAME>/ of scenarios no longer in the suite's registry and rewrites the
generation marker under the publication lock; it refuses a registered or unarchived name.
verify reads the archived corpus and writes nothing: report (the default) prints the verdict and
exits 0 for freshness/coverage debt and valid recorded negative outcomes. Integrity failures,
surplus evidence, unknown states and verifier errors fail in both modes. Strict additionally
exits 1 on any scenario that is not current; package reporting never qualifies a capability.
`;
}

function options(args) {
  const parsed = { scenario: [] };
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (!token.startsWith('--')) throw new Error(`unexpected argument ${token}`);
    const key = token.slice(2);
    if (!ALL_OPTIONS.has(key)) throw new Error(`unknown option --${key}`);
    const value = args[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`${token} requires a value`);
    index += 1;
    if (key === 'scenario') parsed.scenario.push(value);
    else if (Object.hasOwn(parsed, key)) throw new Error(`${token} was provided more than once`);
    else parsed[key] = value;
  }
  return parsed;
}

function required(value, flag) {
  if (value === undefined) throw new Error(`${flag} is required`);
  return value;
}

function validateOptions(command, parsed, allowed = COMMAND_OPTIONS[command]) {
  if (!allowed) throw new Error(`unknown command ${command}\n${usage()}`);
  const provided = Object.entries(parsed)
    .filter(([key, value]) => (key === 'scenario' ? value.length > 0 : value !== undefined))
    .map(([key]) => key);
  const rejected = provided.filter((key) => !allowed.has(key));
  if (rejected.length > 0) {
    throw new Error(`${command} does not accept ${rejected.map((key) => `--${key}`).join(', ')}`);
  }
  if (command !== 'prepare' && command !== 'retire' && parsed.scenario.length > 1) {
    throw new Error(`${command} accepts --scenario only once`);
  }
}

function readReceipt(path) {
  if (!existsSync(path)) throw new Error(`no receipt at ${path}`);
  return JSON.parse(readFileSync(path, 'utf8'));
}

function profileFrom(parsed) {
  return {
    harness: parsed.harness,
    model: parsed.model,
    reasoningEffort: parsed['reasoning-effort'],
    reportedVersion: parsed['reported-version'],
    toolPolicy: parsed['tool-policy'],
  };
}

function printStatus(rows) {
  for (const row of rows) {
    process.stdout.write(
      `${row.scenario}\t${row.slot}\tattempt-${row.attempt}\t${row.status}\t${row.prompt}\n`,
    );
  }
}

// A test seam, and the only one this CLI carries. The exit-code mapping — report mode exits 0 on a
// stale verdict, strict mode exits 1, and both reject invalid evidence or a verifier error — is
// the property the release gate rests on, and the only honest way to observe it is to run this
// process against a corpus that is stale and against one that cannot be read. Neither state can be
// produced in the repository's own `results/` without leaving damaged evidence behind.
//
// It is an environment variable rather than a `--results` flag on purpose. A flag is a supported
// interface, and a supported way to point `verify` at an arbitrary directory would let a workflow
// step report some other corpus as this repository's — the gate would then be green about evidence
// nobody shipped. Nothing else about the run moves: the build is still the working tree's, and the
// verdict is still the shared rule in `build-identity.mjs`.
//
// An empty value reads as unset, and that is not tidiness. `EFFECTIVE_FLOW_EVAL_VERIFY_RESULTS_DIR:
// ${{ ... }}` with nothing behind it is the ordinary shape of an unset workflow input, and the
// empty string resolves against the process working directory rather than against `results/`: every
// scenario would report `absent`, report mode would exit 0, and the step would look like it had
// verified the corpus it never opened. Falling through to the default is the only reading that
// cannot be silently wrong.
function verifyResultsDir() {
  const configured = process.env.EFFECTIVE_FLOW_EVAL_VERIFY_RESULTS_DIR;
  return configured === undefined || configured === '' ? undefined : configured;
}

async function main() {
  const [tool, command, ...args] = process.argv.slice(2);
  if (!tool || tool === '--help' || tool === 'help') {
    process.stdout.write(usage());
    return;
  }
  if (!command || command === '--help' || command === 'help') {
    process.stdout.write(usage());
    return;
  }
  // Branched before `loadSuite`, which refuses the reserved name: `all` is no suite directory.
  if (tool === ALL_SUITES_NAME) {
    if (command !== 'verify') throw new Error(`all only supports verify\n${usage()}`);
    const parsed = options(args);
    validateOptions(command, parsed, ALL_VERIFY_OPTIONS);
    const { failed } = await verifyAllSuites({
      mode: parsed.mode,
      verdictDir: parsed['verdict-dir'],
      resultsDirEnv: process.env.EFFECTIVE_FLOW_EVAL_VERIFY_RESULTS_DIR,
      stdout: process.stdout,
      stderr: process.stderr,
    });
    if (failed) process.exitCode = 1;
    return;
  }
  const suite = await loadSuite(tool);
  const parsed = options(args);
  validateOptions(command, parsed);
  if (command === 'prepare') {
    const prepared = createRound(suite, {
      scenarios: parsed.scenario,
      profile: profileFrom(parsed),
    });
    process.stdout.write(
      `prepared round ${prepared.manifest.roundId}\nmanifest: ${prepared.manifestPath}\n`,
    );
    printStatus(roundStatus(suite, prepared.manifestPath));
    return;
  }
  if (command === 'status') {
    printStatus(roundStatus(suite, required(parsed.round, '--round')));
    return;
  }
  if (command === 'seal') {
    const receipt = sealAttempt(suite, {
      handle: required(parsed.round, '--round'),
      scenario: required(parsed.scenario[0], '--scenario'),
      slot: Number(required(parsed.slot, '--slot')),
      hostReceipt: readReceipt(required(parsed.receipt, '--receipt')),
    });
    process.stdout.write(`sealed ${receipt.scenario}/${receipt.slot} attempt-${receipt.attempt}\n`);
    return;
  }
  if (command === 'retry-aborted') {
    const result = retryAborted(suite, {
      handle: required(parsed.round, '--round'),
      scenario: required(parsed.scenario[0], '--scenario'),
      slot: Number(required(parsed.slot, '--slot')),
      assertion: readReceipt(required(parsed.receipt, '--receipt')),
    });
    process.stdout.write(`prepared replacement attempt-${result.attempt}: ${result.prompt}\n`);
    return;
  }
  if (command === 'retry-invalid') {
    const result = retryInvalid(suite, {
      handle: required(parsed.round, '--round'),
      scenario: required(parsed.scenario[0], '--scenario'),
      slot: Number(required(parsed.slot, '--slot')),
      reason: parsed.reason,
    });
    process.stdout.write(`prepared replacement attempt-${result.attempt}: ${result.prompt}\n`);
    return;
  }
  if (command === 'publish') {
    if (parsed.round && parsed.sources) throw new Error('choose either --round or --sources');
    const result = parsed.sources
      ? publishRounds(suite, { rounds: JSON.parse(readFileSync(parsed.sources, 'utf8')) })
      : publishRound(suite, { handle: required(parsed.round, '--round or --sources') });
    process.stdout.write(`published generation ${result.generation}\n`);
    process.stdout.write(`Infrastructure retries: ${result.infrastructureRetries}\n`);
    if (result.findings.length > 0) {
      for (const finding of result.findings) {
        process.stderr.write(`${finding.scenario}/${finding.slot}: ${finding.finding}\n`);
      }
      process.exitCode = 1;
    }
    return;
  }
  if (command === 'verify') {
    // Validated before the build runs (see `verifyMode`).
    const mode = verifyMode(parsed.mode);
    const report = verifyFreshness(suite, { resultsDir: verifyResultsDir() });
    const failed = renderVerifyReport(report, {
      suite: suite.name,
      mode,
      stdout: process.stdout,
      stderr: process.stderr,
    });
    if (failed) process.exitCode = 1;
    return;
  }
  if (command === 'retire') {
    const result = retireScenarios(suite, parsed.scenario);
    process.stdout.write(
      `retired ${result.retired.join(', ')}\npublished generation ${result.generation}\n`,
    );
    return;
  }
  if (command === 'recover') {
    const result = recoverPublication(suite);
    process.stdout.write(
      result.recovered ? 'recovered interrupted publication\n' : 'nothing to recover\n',
    );
    return;
  }
  throw new Error(`unknown command ${command}\n${usage()}`);
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
