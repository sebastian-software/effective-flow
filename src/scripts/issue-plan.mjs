#!/usr/bin/env node

// Thin JSON CLI over issue-plan-core.mjs:
//   node issue-plan.mjs lookup  (stdin: { cwd, planDir, baseBranch, references, runtimeRoot? })
//   node issue-plan.mjs gate    (stdin: the same)
// `references` lists `{ issue: <N> }` or `{ externalIssue: "<id>" }` entries. `lookup` finds the
// published open plan whose header names each issue; `gate` also verifies its intent approval and
// returns `route: true` or the named skip reason. Both only read. Writes exactly one JSON envelope
// line to stdout and exits non-zero on failure.

import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createProcessRunner } from './process-runner.mjs';
import {
  ISSUE_PLAN_OPERATIONS,
  IssuePlanError,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
} from './issue-plan-core.mjs';

async function readStdin(stream = process.stdin) {
  let value = '';
  stream.setEncoding('utf8');
  for await (const chunk of stream) value += chunk;
  try {
    return JSON.parse(value);
  } catch (error) {
    throw new IssuePlanError('INVALID_INPUT', `invalid JSON input: ${error.message}`);
  }
}

export async function main(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const operation = argv[0];
  let envelope;
  try {
    // Rejected before waiting on stdin, so `--help` cannot block on a tty.
    if (argv.length !== 1 || !ISSUE_PLAN_OPERATIONS.includes(operation)) {
      throw new IssuePlanError(
        'INVALID_INPUT',
        'usage: issue-plan.mjs <lookup|gate> (input as one JSON object on stdin)',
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
