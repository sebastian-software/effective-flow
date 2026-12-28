#!/usr/bin/env node

// Thin JSON CLI over concept-run-core.mjs, the run record of an unattended concept run:
//   node concept-run.mjs start-check | open   (stdin: { runtimeRoot, cwd, artifactDir, file,
//                                                       visibility, repository, provider,
//                                                       integrationBranch,
//                                                       host: { kind, threadId, runtimeMode } })
// Every other operation takes { runtimeRoot, cwd, conceptRunId } and:
//   package-dispatch   { threadId, package, stage, baseCommit }
//   dispatch-launched  { threadId, dispatchId, launchedThreadId }
//   dispatch-check     { package, dispatchId }
//   package-context    { package, language }
//   package-reject     { threadId, package, reason }
//   package-collect    { threadId, package, dispatchId, threadEnded? }
//   thread-wait        { dispatchId, limitMinutes }
//   run-read           {}
//   note-add           { threadId, package, note }
//   close              { threadId }
// `start-check`, `dispatch-check`, `package-context`, `thread-wait` and `run-read` only read.
// `thread-wait` runs until the dispatch's thread has ended or `limitMinutes` (1 to 110) have passed and
// then exits 0 with that `result`; start it in the background. `start-check` returns
// `result: ready` or `blocked` with every blocker; `open` fails with `START_BLOCKED` for the same
// blockers and with `CONCEPT_CLAIMED` while another thread holds the concept. A write by any thread
// but the recorded observer fails with `NOT_OBSERVER` (exit 3).
// Writes exactly one JSON envelope line to stdout and exits non-zero on failure. Input never
// travels as command-line arguments; only the operation name does.

import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createProcessRunner } from './process-runner.mjs';
// The autopilot core imports the concept run core, so its ledger reader reaches `package-collect` and
// `thread-wait` by injection.
import { readPackageLedger } from './autopilot-core.mjs';
import {
  CONCEPT_RUN_OPERATIONS,
  ConceptRunError,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
} from './concept-run-core.mjs';

const MAX_STDIN_BYTES = 64 * 1024;

async function readStdin(stream = process.stdin) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > MAX_STDIN_BYTES) {
      throw new ConceptRunError('INVALID_INPUT', `stdin exceeds ${MAX_STDIN_BYTES} bytes`);
    }
    chunks.push(buffer);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    throw new ConceptRunError('INVALID_INPUT', `invalid JSON input: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ConceptRunError('INVALID_INPUT', 'stdin JSON must be an object');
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
    if (argv.length !== 1 || !CONCEPT_RUN_OPERATIONS.includes(operation)) {
      throw new ConceptRunError(
        'INVALID_INPUT',
        `usage: concept-run.mjs <${CONCEPT_RUN_OPERATIONS.join('|')}> (input as one JSON object on stdin)`,
      );
    }
    const input = io.input ?? (await readStdin(io.stdin ?? process.stdin));
    envelope = await executeOperation(operation, input, {
      runner: io.runner ?? createProcessRunner(),
      readPackageLedger,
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
