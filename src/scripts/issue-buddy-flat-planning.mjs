#!/usr/bin/env node
// One JSON input, one constant-safe output. write-findings is a worker-only operation, which also
// records a weakness in existing code before it stores the result;
// the authority holder calls open/next/bind/accept/close/prune and never reads the checkpoint.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createProcessRunner } from './process-runner.mjs';
import { MAX_INPUT_BYTES } from './runtime-state-guard.mjs';
import {
  executeOperation,
  errorEnvelope,
  FlatPlanningError,
} from './issue-buddy-flat-planning-core.mjs';

export async function main(argv = process.argv.slice(2), io = {}) {
  let result;
  try {
    if (argv.length !== 1) throw new FlatPlanningError('INVALID_INPUT');
    let input = io.input;
    if (input === undefined) {
      const chunks = [];
      let length = 0;
      for await (const chunk of io.stdin ?? process.stdin) {
        const bytes = Buffer.from(chunk);
        length += bytes.length;
        if (length > MAX_INPUT_BYTES) throw new FlatPlanningError('INVALID_INPUT');
        chunks.push(bytes);
      }
      try {
        input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        throw new FlatPlanningError('INVALID_INPUT');
      }
    }
    result = await executeOperation(argv[0], input, {
      ...io.options,
      runner: io.runner ?? createProcessRunner(),
    });
  } catch (error) {
    result = errorEnvelope(argv[0] ?? null, error);
  }
  (io.stdout ?? process.stdout).write(`${JSON.stringify(result)}\n`);
  if (!result.ok) {
    (io.stderr ?? process.stderr).write(`${result.error.code}\n`);
    if (io.setExitCode) io.setExitCode(1);
    else process.exitCode = 1;
  }
  return result;
}
function direct() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}
if (direct()) await main();
