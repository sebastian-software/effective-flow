#!/usr/bin/env node

// Thin JSON CLI over issue-state-sync-forge-core.mjs:
//   node issue-state-sync.mjs plan   (stdin: { cwd, runtimeRoot?, planDir, baseBranch, entries })
//   node issue-state-sync.mjs apply  (stdin: the same)
//   node issue-state-sync.mjs discover  (stdin: the same without `entries`, plus `cursor?` and
//                                        `deliveryCursor?`)
//   node issue-state-sync.mjs advance   (stdin: { cwd, runtimeRoot?, planDir, baseBranch, through,
//                                        from, scannedAt, hold, unsettled, deliveries, results })
// `entries` lists `{ reference, event?, external? }`, with `reference` as `{ issue: <N> }` or
// `{ externalIssue: "<id>" }`. `plan` only reads and returns the ordered writes that mirror the
// plans' published state on each issue; `apply` reads again and performs them; `discover`
// lists the issues a reconciliation visits; `advance` stores the delivery mark after an applied
// reconciliation, in runtime state only. The contract is
// `shared/issue-state-sync.md`. Writes exactly one JSON envelope line to stdout and exits non-zero
// on an invalid call or configuration; a failed forge read or write is a result, not a failure.

import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createProcessRunner } from './process-runner.mjs';
import {
  ISSUE_STATE_SYNC_OPERATIONS,
  IssueStateSyncError,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
} from './issue-state-sync-forge-core.mjs';

async function readStdin(stream = process.stdin) {
  let value = '';
  stream.setEncoding('utf8');
  for await (const chunk of stream) value += chunk;
  try {
    return JSON.parse(value);
  } catch (error) {
    throw new IssueStateSyncError('INVALID_INPUT', `invalid JSON input: ${error.message}`);
  }
}

export async function main(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const operation = argv[0];
  let envelope;
  try {
    // Rejected before waiting on stdin, so `--help` cannot block on a tty.
    if (argv.length !== 1 || !ISSUE_STATE_SYNC_OPERATIONS.includes(operation)) {
      throw new IssueStateSyncError(
        'INVALID_INPUT',
        'usage: issue-state-sync.mjs <discover|plan|apply|advance> (input as one JSON object on stdin)',
      );
    }
    const input = io.input ?? (await readStdin(io.stdin ?? process.stdin));
    envelope = await executeOperation(operation, input, {
      runner: io.runner ?? createProcessRunner(),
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
