#!/usr/bin/env node

// Thin JSON CLI over concept-run-core.mjs, the run record of an unattended concept run:
//   node concept-run.mjs start-check | open | continue
//                                          (stdin: { runtimeRoot, cwd, artifactDir, file,
//                                                    visibility, repository, provider,
//                                                    integrationBranch, deliveryBase?,
//                                                    host: { kind, threadId, runtimeMode } })
//   continue also takes { previousRunId, pullRequestState?, endedDispatches? }
//   run-list takes { runtimeRoot, cwd, concept? }
// Every other operation takes { runtimeRoot, cwd, conceptRunId } and:
//   takeover             { threadId, oldObserver: { threadId, runningTurn, unsettledWork } }
//   run-next             {}
//   run-resume           { threadId }
//   package-dispatch     { threadId, package, stage, baseCommit }
//   dispatch-launched    { threadId, dispatchId, launchedThreadId | declinedThreadId }
//   dispatch-check       { package, dispatchId }
//   package-context      { package, language }
//   package-reject       { threadId, package, reason, kind? }
//   package-rework       { threadId, package, reason }
//   package-wait         { threadId, package }
//   package-collect      { threadId, package, dispatchId, threadEnded?, threadGone?, reason? }
//   security-stop        { threadId, package?, localOnly?: { reportPath, findingId } }
//   pull-request-intent  { threadId, reportSha256 }
//   pull-request-record  { threadId, pullRequest, packages, plans?, reportSha256 | reportEdited }
//   final-check-record   { threadId, headOid, gaps }
//   thread-wait          { dispatchId, limitMinutes }
//   run-read             {}
//   run-prune            { pullRequest?, pullRequestState?, oldObserver?, endedDispatches? }
//   close                { threadId }
// An `endedDispatches` entry is a dispatch ID, { dispatchId, threadId } or { dispatchId, threadGone: true }.
// A dispatch recorded without a thread that a thread used and whose ledger is open needs one of the
// objects; its ID alone is `DISPATCH_OPEN` with the reason `thread-unknown`, and `package-collect` with
// `threadEnded` answers `pending` with that reason. `threadGone: true` is the user's statement that the
// thread no longer exists; a dispatch with a recorded thread refuses it. `declinedThreadId` takes a
// recorded thread out again that declined because another one holds the dispatch.
// `package-context` returns beside the packages the `changedDecisions` of a person, the `followUpPlans`
// that carry changed requirements and the `unreadablePlans` that may hold more of them.
// `start-check`, `run-next`, `dispatch-check`, `package-context`, `thread-wait`, `run-read` and
// `run-list` only read.
// `thread-wait` runs until the dispatch's thread has ended or `limitMinutes` (1 to 110) have passed and
// then exits 0 with that `result`; start it in the background. `start-check` returns
// `result: ready` or `blocked` with every blocker; `open` fails with `START_BLOCKED` for the same
// blockers, with `CONCEPT_CLAIMED` while another thread holds the concept and with `CONTINUE_REQUIRED`
// while an earlier run has to be continued instead. A write by any thread
// but the recorded observer fails with `NOT_OBSERVER` (exit 3).
// Writes exactly one JSON envelope line to stdout and exits non-zero on failure. Input never
// travels as command-line arguments; only the operation name does.

import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createProcessRunner } from './process-runner.mjs';
// The autopilot core imports the concept run core, so its ledger functions reach that core by injection.
import { readPackageLedger, settlePackageLedger } from './autopilot-core.mjs';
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
      settlePackageLedger,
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
