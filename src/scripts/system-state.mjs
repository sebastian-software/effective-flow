#!/usr/bin/env node

// Thin JSON CLI over system-state-core.mjs:
//   node system-state.mjs read    (stdin: { cwd, tool, mode?, sections?, oid? })
//   `sections` names up to 16 `{ file: glossary|architecture, heading }` excerpts; `oid` reads the
//   configuration row, the layer files and the checkout link targets at that commit (in hidden
//   mode only the link targets).
//   node system-state.mjs check   (stdin: { cwd, tool, mode?, baseOid? })
//   returns the per-file statuses and the failure keys the documentation sync gate compares.
// Writes exactly one JSON envelope line to stdout and exits non-zero on failure: 2 for invalid
// input, 1 otherwise. A layer status (`absent`, `unsafe-path`, `config-error`, …) is a successful
// envelope. Input never travels as command-line arguments; only the operation name does. Git runs
// without a shell through the configuration resolver's runner, which passes each call's `env`
// exactly, so no inherited `GIT_*` variable reaches the resolver's or the helper's git calls.
// Nothing is written.

import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createProcessRunner } from './config-resolve-core.mjs';
import {
  MAX_STDIN_BYTES,
  SYSTEM_STATE_OPERATIONS,
  SystemStateError,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
} from './system-state-core.mjs';

async function readStdin(stream = process.stdin) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > MAX_STDIN_BYTES) {
      throw new SystemStateError('INVALID_INPUT', `stdin exceeds ${MAX_STDIN_BYTES} bytes`);
    }
    chunks.push(buffer);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    throw new SystemStateError('INVALID_INPUT', `invalid JSON input: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SystemStateError('INVALID_INPUT', 'stdin JSON must be an object');
  }
  return parsed;
}

export async function main(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const operation = argv[0];
  let envelope;
  try {
    // Reject bad usage before waiting on stdin, so `--help` cannot block on a tty.
    if (argv.length !== 1 || !SYSTEM_STATE_OPERATIONS.includes(operation)) {
      throw new SystemStateError(
        'INVALID_INPUT',
        `usage: system-state.mjs <${SYSTEM_STATE_OPERATIONS.join('|')}> (input as one JSON object on stdin)`,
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
