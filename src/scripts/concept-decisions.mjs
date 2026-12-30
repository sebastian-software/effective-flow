#!/usr/bin/env node

// Thin JSON CLI over concept-decisions-core.mjs, the scored decisions of an unattended concept run under
// their IDs. Every operation takes one JSON object on stdin:
//   record          { runtimeRoot, cwd, runId, planPath }
//   find            { cwd, base, head, artifactDir, id, concept? }
//   change          { cwd, planPath, id, choice, reason, followUpPlan?, check? }
//   changes-render  { cwd, base, head, artifactDir, concept?, language? }
//   changes-apply   { body, full, short }          (`full` and `short` as changes-render returned them)
//   pull-request-check { runtimeRoot, cwd, repository, pullRequest, base, head, artifactDir }
//   commit-intent   { runtimeRoot, cwd, repository, pullRequest, branch, paths? }
//   commits-check   { runtimeRoot, cwd, repository, pullRequest, branch, prHead, localHead }
//   commits-settle  { runtimeRoot, cwd, repository, pullRequest, branch, prHead, localHead }
//   files-begin     { runtimeRoot, cwd, owner, item, paths }
//   files-wrote     { runtimeRoot, cwd, owner, item, paths, sha256? }   (`sha256` for exactly one path)
//   files-clean     { runtimeRoot, cwd, owner, item }
// `runtimeRoot` is the main checkout, `cwd` the checkout the operation reads or writes. `planPath` and
// `artifactDir` are relative to it, commits are full IDs that were fetched before. `record` and `change`
// write that one plan file; `commit-intent`, `commits-*` and `files-*` write private runtime state, and
// `files-clean` also takes back the noted files in the checkout; every other operation
// changes nothing. `change` with `check: true` validates without writing.
// Writes exactly one JSON envelope line to stdout and exits non-zero on failure: 2 for rejected input, 1
// otherwise. Input never travels as command-line arguments; only the operation name does.

import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createProcessRunner, terminateActiveProcessGroups } from './process-runner.mjs';
import {
  CONCEPT_DECISIONS_OPERATIONS,
  ConceptDecisionsError,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
} from './concept-decisions-core.mjs';

// A pull request body with both forms of the block is the largest input.
const MAX_STDIN_BYTES = 4 * 1024 * 1024;

async function readStdin(stream = process.stdin) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > MAX_STDIN_BYTES) {
      throw new ConceptDecisionsError('INVALID_INPUT', `stdin exceeds ${MAX_STDIN_BYTES} bytes`);
    }
    chunks.push(buffer);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    throw new ConceptDecisionsError('INVALID_INPUT', `invalid JSON input: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ConceptDecisionsError('INVALID_INPUT', 'stdin JSON must be an object');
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
    if (argv.length !== 1 || !CONCEPT_DECISIONS_OPERATIONS.includes(operation)) {
      throw new ConceptDecisionsError(
        'INVALID_INPUT',
        `usage: concept-decisions.mjs <${CONCEPT_DECISIONS_OPERATIONS.join('|')}> (input as one JSON object on stdin)`,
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

if (invokedDirectly()) {
  process.on('exit', () => terminateActiveProcessGroups('SIGKILL'));
  for (const [signal, code] of [
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ]) {
    process.once(signal, () => process.exit(code));
  }
  await main();
}
