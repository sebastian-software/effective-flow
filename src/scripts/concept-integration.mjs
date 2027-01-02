#!/usr/bin/env node

// Thin JSON CLI over concept-integration-core.mjs, the integration branch of an unattended concept run
// and its report. Every operation takes one JSON object on stdin:
//   branch-check         { runtimeRoot, cwd, concept, branchPrefix }   (before a run exists)
// Every other operation takes { runtimeRoot, cwd, conceptRunId, threadId } and:
//   open                 {}
//   setup-record         { result: complete | skipped }
//   validation-record    { headOid }
//   sync                 { language? }
//   commit-concept       { file, language? }
//   plan-start-branch    { package, baseCommit }   (local; a planning thread starts from it)
//   commit-plan          { package, language? }
//   commit-order         { artifactDir, language? }
//   integrate            { package, language? }
//   push                 { evidence? }     (`data` of the `requirement-deltas.mjs merge-check` call)
//   mark-done            { package }
//   rollback             {}
//   commit-plans         { language? }
//   remove-plans         { language? }
//   base-check           {}
//   base-merge           { language? }
//   base-record          { result: resolved | unresolved | capacity }
//   release              {}
//   stage-checkout       { dispatchId }    (a local run only, like the next one)
//   release-stage-checkouts {}
//   report-render       { provider, language?, outsideLength? }
//   report-apply         { body, report }
// `language` (en, de) sets the commit message or the report. A conflict is a `result` with its `paths`,
// not an error, and leaves the checkout as it was. Any thread but the recorded observer fails with
// `NOT_OBSERVER` (exit 3). After a security stop everything but `mark-done`, `rollback` and `release`
// fails with `SECURITY_STOP`. `push` refuses while a thread holds a finding nobody collected
// (`FINDING_UNCOLLECTED`) or its state cannot be read (`THREAD_STATE_UNREADABLE`). `branch-check`, `report-render` and `report-apply` change nothing.
// `stage-checkout` returns { package, stage, dispatchId, baseCommit, checkout, branch, recordId, created }
// for a dispatch that is open and unused, else `DISPATCH_USED` or `DISPATCH_INVALID`; repeated, it returns
// the same checkout. It refuses `WORKTREE_PATH_EXISTS`, `BRANCH_IN_USE`, `START_BRANCH_CONFLICT`,
// `PACKAGE_BRANCH_MISSING`, `WORKTREE_MOVED` and `WORKTREE_DIRTY`. `release-stage-checkouts` returns
// { removed, kept: [{ package, stage, dispatchId, path, branch, reason }] } and refuses an open stage with
// `DISPATCH_UNRESOLVED`; ignored files keep the worktree of a plan too (`changes`). In a run on T3 Code both are `NOT_LOCAL_RUN`.
// Writes exactly one JSON envelope line to stdout and exits non-zero on failure. Input never
// travels as command-line arguments; only the operation name does.

import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createProcessRunner, terminateActiveProcessGroups } from './process-runner.mjs';
// The ledger functions and the requirement-delta precheck of `approve` reach the core by injection, as
// in `concept-run.mjs` and `concept-run-approval.mjs`.
import { readPackageLedger, settlePackageLedger } from './autopilot-core.mjs';
import {
  CONCEPT_INTEGRATION_OPERATIONS,
  ConceptIntegrationError,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
} from './concept-integration-core.mjs';
import { precheckDeltas } from './requirement-deltas-core.mjs';

// A merge-check result and a pull request body are the largest inputs.
const MAX_STDIN_BYTES = 4 * 1024 * 1024;

async function readStdin(stream = process.stdin) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > MAX_STDIN_BYTES) {
      throw new ConceptIntegrationError('INVALID_INPUT', `stdin exceeds ${MAX_STDIN_BYTES} bytes`);
    }
    chunks.push(buffer);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    throw new ConceptIntegrationError('INVALID_INPUT', `invalid JSON input: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ConceptIntegrationError('INVALID_INPUT', 'stdin JSON must be an object');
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
    if (argv.length !== 1 || !CONCEPT_INTEGRATION_OPERATIONS.includes(operation)) {
      throw new ConceptIntegrationError(
        'INVALID_INPUT',
        `usage: concept-integration.mjs <${CONCEPT_INTEGRATION_OPERATIONS.join('|')}> (input as one JSON object on stdin)`,
      );
    }
    const input = io.input ?? (await readStdin(io.stdin ?? process.stdin));
    envelope = await executeOperation(operation, input, {
      runner: io.runner ?? createProcessRunner(),
      readPackageLedger,
      settlePackageLedger,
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

if (invokedDirectly()) {
  // Fetch, push and hooks run in process groups of their own, which a signal to this CLI does not reach.
  process.on('exit', () => terminateActiveProcessGroups('SIGKILL'));
  for (const [signal, code] of [
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ]) {
    process.once(signal, () => process.exit(code));
  }
  await main();
}
