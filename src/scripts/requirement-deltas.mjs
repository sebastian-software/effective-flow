#!/usr/bin/env node

// Thin JSON CLI over requirement-deltas-core.mjs (`shared/requirement-deltas.md`):
//   node requirement-deltas.mjs parse     (stdin: { cwd, artifactDir, file })
//   returns the plan's delta records, their payload version and the structural failures.
//   node requirement-deltas.mjs precheck  (stdin: { cwd, tool, artifactDir, file, mode? })
//   fetches the plan's base branch and checks every delta against the spec set at its tip (the
//   resolved layout decides hidden mode, which reads the hidden spec set without a fetch).
//   node requirement-deltas.mjs apply     (stdin: { cwd, tool, artifactDir, file, approvalDigest,
//                                                   planCwd?, mode? })
//   refuses a plan whose digest is not `approvalDigest` (null: none), renders the deltas into the
//   spec files of `cwd` and verifies them; `planCwd` is the checkout holding the plan when it is
//   not `cwd`.
//   node requirement-deltas.mjs verify    (stdin: { cwd, tool, base, candidate?, artifactDir?, file?,
//                                                   approvalDigest?, planCwd?, mode? })
//   compares the spec set at `base` with `candidate` (default: the working tree) against the plan's
//   deltas (its three plan fields together), or against none without a plan.
//   node requirement-deltas.mjs merge-check
//     (stdin: { cwd, tool, base, candidate, route, artifactDir, mode?, runtimeRoot? })
//   checks approved requirement deltas at two pinned commits for the chosen delivery route.
//   Forge results report forgeSystemState: absent, present or unproven for merge routing.
// Writes exactly one JSON envelope line to stdout and exits non-zero on failure: 2 for invalid
// input, 1 otherwise. A delta failure is a successful envelope with `status` or `verdict` blocked.
// Input never travels as command-line arguments; only the operation name does.

import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createProcessRunner } from './process-runner.mjs';
import {
  MAX_STDIN_BYTES,
  REQUIREMENT_DELTAS_OPERATIONS,
  RequirementDeltasError,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
} from './requirement-deltas-core.mjs';

// Reads stdin as one JSON object, at most `MAX_STDIN_BYTES`; anything else is `INVALID_INPUT`.
async function readStdin(stream = process.stdin) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > MAX_STDIN_BYTES) {
      throw new RequirementDeltasError('INVALID_INPUT', `stdin exceeds ${MAX_STDIN_BYTES} bytes`);
    }
    chunks.push(buffer);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    throw new RequirementDeltasError('INVALID_INPUT', `invalid JSON input: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RequirementDeltasError('INVALID_INPUT', 'stdin JSON must be an object');
  }
  return parsed;
}

// Runs the CLI: `io` injects `stdin`, `stdout`, `stderr`, a parsed `input`, `runner`, `deps` and
// `setExitCode` for tests. Returns the envelope it wrote.
export async function main(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const operation = argv[0];
  let envelope;
  try {
    // Reject bad usage before waiting on stdin, so `--help` cannot block on a tty.
    if (argv.length !== 1 || !REQUIREMENT_DELTAS_OPERATIONS.includes(operation)) {
      throw new RequirementDeltasError(
        'INVALID_INPUT',
        `usage: requirement-deltas.mjs <${REQUIREMENT_DELTAS_OPERATIONS.join('|')}> (input as one JSON object on stdin)`,
      );
    }
    const input = io.input ?? (await readStdin(io.stdin ?? process.stdin));
    envelope = await executeOperation(operation, input, {
      runner: io.runner ?? createProcessRunner(),
      env: process.env,
      ...io.deps,
    });
  } catch (error) {
    envelope = errorEnvelope(operation, error);
  }
  stdout.write(`${JSON.stringify(envelope)}\n`);
  if (!envelope.ok) {
    stderr.write(`${envelope.error.code}: ${envelope.error.message}\n`);
    const exitCode = exitCodeFor(envelope);
    if (io.setExitCode) io.setExitCode(exitCode);
    else process.exitCode = exitCode;
  }
  return envelope;
}

// Runs only as the invoked script, so a test can import `main` and drive it with injected io.
function invokedDirectly() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) await main();
