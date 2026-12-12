#!/usr/bin/env node

// Thin JSON CLI over overview-core.mjs:
//   node overview.mjs collect      (stdin: { cwd, planRoot?, planDir, conceptDir, baseBranch, subject })
//   node overview.mjs next-step    (stdin: { mode, subjectKind, items })
//   node overview.mjs render-html  (stdin: the card model; identifiers, numbers, booleans, enums)
// Writes exactly one JSON envelope line to stdout and exits non-zero only when the envelope fails:
// 2 for invalid input, 3 for an unsafe path, 1 for an internal failure. Input never travels as
// command-line arguments; only the operation name does. Nothing is written: Git runs read-only
// through one runner without a shell.

import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createProcessRunner } from './process-runner.mjs';
import {
  MAX_STDIN_BYTES,
  OVERVIEW_OPERATIONS,
  OverviewError,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
} from './overview-core.mjs';

// Reads stdin as one JSON object, capped at `MAX_STDIN_BYTES` so an oversized input fails before it
// is buffered whole. Throws `INVALID_INPUT` for an oversized, unparsable or non-object payload
// (an array or `null` is no object). Reads nothing but the stream.
async function readStdin(stream = process.stdin) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > MAX_STDIN_BYTES) {
      throw new OverviewError('INVALID_INPUT', `stdin exceeds ${MAX_STDIN_BYTES} bytes`);
    }
    chunks.push(buffer);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    throw new OverviewError('INVALID_INPUT', `invalid JSON input: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new OverviewError('INVALID_INPUT', 'stdin JSON must be an object');
  }
  return parsed;
}

// Runs one operation and writes its envelope as a single JSON line to stdout; on failure it also
// writes `<code>: <message>` to stderr and sets the exit code from `exitCodeFor`. Returns the
// envelope. `argv` holds exactly the operation name; `io` is a test seam (`stdout`, `stderr`,
// `stdin`, a pre-parsed `input`, `deps`, `setExitCode`). The default `deps` inject the process
// runner and environment; the operations themselves only read.
export async function main(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const operation = argv[0];
  let envelope;
  try {
    // Reject bad usage before waiting on stdin, so `--help` cannot block on a tty.
    if (argv.length !== 1 || !OVERVIEW_OPERATIONS.includes(operation)) {
      throw new OverviewError(
        'INVALID_INPUT',
        `usage: overview.mjs <${OVERVIEW_OPERATIONS.join('|')}> (input as one JSON object on stdin)`,
      );
    }
    const input = io.input ?? (await readStdin(io.stdin ?? process.stdin));
    const deps = { runner: createProcessRunner(), env: process.env, ...(io.deps ?? {}) };
    envelope = await executeOperation(operation, input, deps);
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
