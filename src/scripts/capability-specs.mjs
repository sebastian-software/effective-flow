#!/usr/bin/env node

// Thin JSON CLI over capability-specs-core.mjs:
//   node capability-specs.mjs check       (stdin: { cwd, tool, mode?, oid? })
//   returns per spec file its status, line count, requirement and retired IDs and diagnostics,
//   the repository-wide diagnostics, and the failure keys the documentation sync gate compares.
//   node capability-specs.mjs canonical   (stdin: { cwd, tool, mode?, oid? })
//   returns the same plus, for every requirement of the effective spec set, the
//   `capability-requirement/v1` record and SHA-256 hash, or a `withheld[]` entry for one with a
//   requirement-scoped diagnostic.
// `oid` reads the configuration row and the spec files at that commit (in hidden mode, whose spec
// files are in no commit, it changes nothing about the spec read). Writes exactly one JSON envelope
// line to stdout and exits non-zero on failure: 2 for invalid input, 1 otherwise. A diagnostic or a
// call status (`unsafe-path`, `config-error`) is a successful envelope. Input never travels as
// command-line arguments; only the operation name does. Git runs without a shell through the
// configuration resolver's runner. Nothing is written.

import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createProcessRunner } from './config-resolve-core.mjs';
import {
  CAPABILITY_SPECS_OPERATIONS,
  MAX_STDIN_BYTES,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
} from './capability-specs-core.mjs';
import { SystemStateError } from './system-state-core.mjs';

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
    if (argv.length !== 1 || !CAPABILITY_SPECS_OPERATIONS.includes(operation)) {
      throw new SystemStateError(
        'INVALID_INPUT',
        `usage: capability-specs.mjs <${CAPABILITY_SPECS_OPERATIONS.join('|')}> (input as one JSON object on stdin)`,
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
