#!/usr/bin/env node

// Thin JSON CLI over plan-approval-core.mjs:
//   node plan-approval.mjs view           (stdin: { cwd, kind, artifactDir, file, hiddenMode?, remote?, trackOffer? })
//   node plan-approval.mjs offer-check    (stdin: { cwd, kind, artifactDir, file, confirmedDigest,
//                                                   offerCheckpoint, hiddenMode?, configuredBase?, advisoryTarget? })
//   node plan-approval.mjs receipt-write  (stdin: { cwd, kind, artifactDir, file, runState,
//                                                   invocation, confirmedDigest, runtimeRoot?,
//                                                   hiddenMode?, remote? })
//   node plan-approval.mjs verify         (stdin: { cwd, kind, artifactDir, file, runtimeRoot?,
//                                                   hiddenMode?, pullRequest?, remote?, commit? })
// `view` returns the approval view, its line count against the budget, the canonical digest and
// whether approval may be offered. `receipt-write` records an interactive confirmation and fails
// with `RECEIPT_WRITE_FORBIDDEN` (exit 3) unless `runState` is `interactive` and `invocation` is
// `top-level`. `verify` returns the shared decision and its informational `Intent approval:` line;
// with `commit` (refused in hidden mode) it reads the view from `<commit>:<file>`, never the working
// tree, refuses a commit absent from the repository (`COMMIT_NOT_FOUND`) and echoes `commit`.
// A `kind: concept` call always binds the local repository ID, and its `verify` refuses
// `pullRequest` (`INVALID_INPUT`): a concept is confirmed only through the local receipt.
// `kind: run-concept` is the run approval of a whole concept file and takes the keys of a concept.
// Its digest covers the raw file bytes and `verify` answers with a `Run approval:` line. It refuses
// `offer-check`, `pullRequest`, `commit`, `remote` and `hiddenMode: true` (`INVALID_INPUT`). A
// blocked `view` names what the concept lacks, with `packageProblems` for its work packages.
// For `kind: migration`, supply `recordPath`, `view` and `payload: { version: 2, candidateDigest }`
// instead of `artifactDir` and `file`. Verification uses the local receipt. Pass
// `includeReceiptSnapshot: true` to return the approved receipt as `receiptSnapshot`.
// Writes exactly one JSON envelope line to stdout and exits non-zero on failure. Input never
// travels as command-line arguments; only the operation name does.

import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createProcessRunner } from './process-runner.mjs';
import {
  PLAN_APPROVAL_OPERATIONS,
  PlanApprovalError,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
} from './plan-approval-core.mjs';
// The offer's requirement-delta precheck reaches the core by injection: the core imports only the
// pure delta parse, so it can neither apply nor verify a delta.
import { deliveredFollowUp } from './concept-delivery-core.mjs';
import { precheckDeltas } from './requirement-deltas-core.mjs';

async function readStdin(stream = process.stdin) {
  let value = '';
  stream.setEncoding('utf8');
  for await (const chunk of stream) value += chunk;
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new PlanApprovalError('INVALID_INPUT', `invalid JSON input: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new PlanApprovalError('INVALID_INPUT', 'stdin JSON must be an object');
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
      throw new PlanApprovalError(
        'INVALID_INPUT',
        'usage: plan-approval.mjs <view|offer-check|receipt-write|verify> (input as one JSON object on stdin)',
      );
    }
    // Reject an unknown operation before waiting on stdin, so `--help` cannot block on a tty.
    if (!PLAN_APPROVAL_OPERATIONS.includes(operation)) {
      throw new PlanApprovalError('INVALID_INPUT', `unknown operation: ${operation}`);
    }
    const input = io.input ?? (await readStdin(io.stdin ?? process.stdin));
    envelope = await executeOperation(operation, input, {
      runner: io.runner ?? createProcessRunner(),
      precheckDeltas,
      deliveredFollowUp,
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
