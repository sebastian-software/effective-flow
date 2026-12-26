#!/usr/bin/env node

// Thin JSON CLI over concept-facts-core.mjs:
//   node concept-facts.mjs <packages|resolve>   (one JSON object on stdin)
// Both operations only read. Writes exactly one JSON envelope line to stdout and exits 2 for
// invalid input, 3 for an unsafe path, and 1 for any other failure. Input never travels as
// command-line arguments; only the operation name does.

import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  CONCEPT_FACTS_OPERATIONS,
  ConceptFactsError,
  MAX_STDIN_BYTES,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
} from './concept-facts-core.mjs';

const USAGE = `usage: concept-facts.mjs <${CONCEPT_FACTS_OPERATIONS.join('|')}> (input as one JSON object on stdin)`;

async function readStdin(stream = process.stdin) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > MAX_STDIN_BYTES) {
      throw new ConceptFactsError('INVALID_INPUT', `stdin exceeds ${MAX_STDIN_BYTES} bytes`);
    }
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    throw new ConceptFactsError('INVALID_INPUT', `invalid JSON input: ${error.message}`);
  }
}

export async function main(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const operation = argv[0];
  let envelope;
  try {
    // Reject bad usage before waiting on stdin, so `--help` cannot block on a tty.
    if (argv.length !== 1) throw new ConceptFactsError('INVALID_INPUT', USAGE);
    if (!CONCEPT_FACTS_OPERATIONS.includes(operation)) {
      throw new ConceptFactsError('INVALID_INPUT', `unknown operation: ${operation}`);
    }
    const input = io.input ?? (await readStdin(io.stdin ?? process.stdin));
    envelope = executeOperation(operation, input, io.deps);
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
