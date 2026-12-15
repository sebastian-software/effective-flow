#!/usr/bin/env node

// Thin JSON CLI over foundation-core.mjs:
//   node foundation.mjs classify  (stdin: { cwd })
//   classifies a first installation as eligible, established or ambiguous (read-only).
//   node foundation.mjs inspect   (stdin: { cwd, concept, files?: [{ path, digest | content }] })
//   returns the concept's admission, each intended file's state against its SHA-256 digest and
//   the first plans already written for the concept (read-only).
//   node foundation.mjs write     (stdin: { cwd, concept, files: [{ path, content }] })
//   re-runs the inspection and writes every absent file, all or nothing.
// Writes exactly one JSON envelope line to stdout and exits non-zero on failure: 2 for invalid
// input, 1 otherwise. Input never travels as command-line arguments; only the operation name does.

import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createProcessRunner } from './process-runner.mjs';
import {
  FOUNDATION_OPERATIONS,
  FoundationError,
  MAX_STDIN_BYTES,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
} from './foundation-core.mjs';

// Reads stdin as one JSON object, at most `MAX_STDIN_BYTES`; anything else is `INVALID_INPUT`.
async function readStdin(stream = process.stdin) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > MAX_STDIN_BYTES) {
      throw new FoundationError('INVALID_INPUT', `stdin exceeds ${MAX_STDIN_BYTES} bytes`);
    }
    chunks.push(buffer);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    throw new FoundationError('INVALID_INPUT', `invalid JSON input: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new FoundationError('INVALID_INPUT', 'stdin JSON must be an object');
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
    if (argv.length !== 1 || !FOUNDATION_OPERATIONS.includes(operation)) {
      throw new FoundationError(
        'INVALID_INPUT',
        `usage: foundation.mjs <${FOUNDATION_OPERATIONS.join('|')}> (input as one JSON object on stdin)`,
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
