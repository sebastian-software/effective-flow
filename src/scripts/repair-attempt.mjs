#!/usr/bin/env node

// Thin JSON CLI over repair-attempt-core.mjs:
//   node repair-attempt.mjs
//     <scope-read|scope-check|attribute|post-check|record|evaluate|scope-bind|scope-release>
//   (one JSON object on stdin)
// Writes exactly one `{ ok, operation, data }` envelope line to stdout and exits non-zero on
// failure. Input never travels as command-line arguments; only the operation name does. The
// ref-only git reads run through the shared process runner without a shell; this entry never
// fetches, so the base ref is as fresh as the gate's own ancestry-check fetch left it. The scope
// record of `scope-bind` and `scope-release` is written and removed only below the verified
// `stateRoot`, through the runtime-state guard.

import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { PRESENCE_SESSION_ID_PATTERN } from './effective-flow-state-presence-core.mjs';
import { createProcessRunner } from './process-runner.mjs';
import {
  RUNTIME_STATE_DIR,
  atomicWrite,
  gitBaseEnv,
  resolveRuntimeRoot,
} from './runtime-state-guard.mjs';
import {
  MAX_STDIN_BYTES,
  REPAIR_ATTEMPT_OPERATIONS,
  RepairAttemptError,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
} from './repair-attempt-core.mjs';

// `record` and `evaluate` can publish the state and counts together before returning success.
const USAGE = `usage: repair-attempt.mjs <${REPAIR_ATTEMPT_OPERATIONS.join('|')}> (input as one JSON object on stdin)`;

async function readStdin(stream = process.stdin) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > MAX_STDIN_BYTES) {
      throw new RepairAttemptError('INVALID_INPUT', `stdin exceeds ${MAX_STDIN_BYTES} bytes`);
    }
    chunks.push(buffer);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    throw new RepairAttemptError('INVALID_INPUT', `invalid JSON input: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RepairAttemptError('INVALID_INPUT', 'stdin JSON must be an object');
  }
  return parsed;
}

export async function main(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const operation = argv[0];
  let envelope;
  try {
    // Reject an unknown operation before waiting on stdin, so `--help` cannot block on a tty.
    if (argv.length !== 1 || !REPAIR_ATTEMPT_OPERATIONS.includes(operation)) {
      throw new RepairAttemptError('INVALID_INPUT', USAGE);
    }
    const input = io.input ?? (await readStdin(io.stdin ?? process.stdin));
    const runner = io.runner ?? createProcessRunner();
    const { checkpointSessionId } = input;
    if (
      checkpointSessionId !== undefined &&
      (!['record', 'evaluate'].includes(operation) ||
        typeof checkpointSessionId !== 'string' ||
        !PRESENCE_SESSION_ID_PATTERN.test(checkpointSessionId))
    ) {
      throw new RepairAttemptError(
        'INVALID_INPUT',
        'checkpointSessionId must be a gate session ID for record or evaluate',
      );
    }
    envelope = await executeOperation(operation, input, { runner });
    if (envelope.ok && checkpointSessionId !== undefined) {
      const context = { runner, env: gitBaseEnv(process.env), cwd: null };
      const { cwd } = await resolveRuntimeRoot(context, input.cwd);
      const checkpointPath = join(
        cwd,
        RUNTIME_STATE_DIR,
        `.repair-checkpoint-${checkpointSessionId}.tmp.json`,
      );
      const { state, counts } = envelope.data;
      await atomicWrite(context, checkpointPath, `${JSON.stringify({ state, counts })}\n`);
      envelope.data.checkpointPath = checkpointPath;
    }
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
