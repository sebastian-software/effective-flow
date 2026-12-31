#!/usr/bin/env node

// Thin JSON CLI over concept-run-approval-core.mjs:
//   node concept-run-approval.mjs approve       (stdin: { role, runtimeRoot, cwd, conceptRunId, package,
//                                                         artifactDir, file, verdict, reason,
//                                                         threadId? })
//   node concept-run-approval.mjs verify        (stdin: { runtimeRoot, cwd, conceptRunId, package,
//                                                         artifactDir, file, gate, commit? })
//   node concept-run-approval.mjs concept-read  (stdin: { runtimeRoot, cwd, conceptRunId })
// `approve` records the observer's approval of one plan for one package of an open concept run and
// fails with `OBSERVER_APPROVAL_FORBIDDEN` (exit 3) unless `role` is `observer`, and in a local run with
// the identity refusals of `concept-run.mjs` for every session but the observer. `verify` returns the
// decision, always `approver: observer`, and its `Observer approval:` line; `commit` belongs to
// `gate: pre-delivery` and `gate: publication`, which require it. `concept-read` returns the
// absolute path of the run's fixed concept copy, or fails with `CONCEPT_COPY_INVALID`.
// None of this is a person's approval; that is `plan-approval.mjs`.
// Writes exactly one JSON envelope line to stdout and exits non-zero on failure. Input never
// travels as command-line arguments; only the operation name does.

import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createProcessRunner } from './process-runner.mjs';
import {
  CONCEPT_RUN_APPROVAL_OPERATIONS,
  ConceptRunApprovalError,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
} from './concept-run-approval-core.mjs';
// The requirement-delta precheck of `approve` reaches the core by injection, as in
// `plan-approval.mjs`.
import { precheckDeltas } from './requirement-deltas-core.mjs';

async function readStdin(stream = process.stdin) {
  let value = '';
  stream.setEncoding('utf8');
  for await (const chunk of stream) value += chunk;
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new ConceptRunApprovalError('INVALID_INPUT', `invalid JSON input: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ConceptRunApprovalError('INVALID_INPUT', 'stdin JSON must be an object');
  }
  return parsed;
}

export async function main(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const operation = argv[0];
  let envelope;
  try {
    if (argv.length !== 1 || !operation) {
      throw new ConceptRunApprovalError(
        'INVALID_INPUT',
        'usage: concept-run-approval.mjs <approve|verify|concept-read> (input as one JSON object on stdin)',
      );
    }
    // Reject an unknown operation before waiting on stdin, so `--help` cannot block on a tty.
    if (!CONCEPT_RUN_APPROVAL_OPERATIONS.includes(operation)) {
      throw new ConceptRunApprovalError('INVALID_INPUT', `unknown operation: ${operation}`);
    }
    const input = io.input ?? (await readStdin(io.stdin ?? process.stdin));
    envelope = await executeOperation(operation, input, {
      runner: io.runner ?? createProcessRunner(),
      precheckDeltas,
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
