#!/usr/bin/env node
// Thin JSON CLI over session-timing-core.mjs:
//   node session-timing.mjs measure (stdin: {"session": {...}, "includeSubagents": true,
//   "admissionFile": "<absolute path>" | null}); `admissionFile` is optional.
// `retro` calls it for content-free timing evidence of one admitted Claude Code session. It reads
// stdin, `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_SESSION_ID`, the home directory, the admitted session
// files and the optional admission records file only, never its working directory; the request
// passes to the core unchanged. It writes nothing but one `{ ok, operation, data }` envelope line to stdout. Exit codes:
// 0 success, 2 rejected input, 1 every other error. Any argv beyond the operation is refused.
import { realpathSync } from 'node:fs';
import os from 'node:os';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  MAX_STDIN_BYTES,
  SESSION_TIMING_OPERATIONS,
  SessionTimingError,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
} from './session-timing-core.mjs';

async function readStdin(stream) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > MAX_STDIN_BYTES)
      throw new SessionTimingError('INVALID_INPUT', 'stdin exceeds the input size bound');
    chunks.push(buffer);
  }
  let input;
  try {
    input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new SessionTimingError('INVALID_INPUT', 'stdin must contain exactly one JSON object');
  }
  if (input === null || typeof input !== 'object' || Array.isArray(input))
    throw new SessionTimingError('INVALID_INPUT', 'stdin JSON must be an object');
  return input;
}

export async function main(argv = process.argv.slice(2), io = {}) {
  const operation = argv[0];
  let envelope;
  try {
    if (argv.length !== 1 || !SESSION_TIMING_OPERATIONS.includes(operation)) {
      throw new SessionTimingError(
        'INVALID_INPUT',
        'usage: session-timing.mjs measure (one JSON object on stdin)',
      );
    }
    const input = io.input ?? (await readStdin(io.stdin ?? process.stdin));
    envelope = await executeOperation(operation, input, {
      env: process.env,
      homedir: os.homedir(),
      ...io.deps,
    });
  } catch (error) {
    envelope = errorEnvelope(operation, error);
  }
  (io.stdout ?? process.stdout).write(`${JSON.stringify(envelope)}\n`);
  if (!envelope.ok)
    (io.stderr ?? process.stderr).write(`${envelope.error.code}: ${envelope.error.message}\n`);
  const exitCode = exitCodeFor(envelope);
  if (io.setExitCode) io.setExitCode(exitCode);
  else process.exitCode = exitCode;
  return envelope;
}

function invokedDirectly() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) await main();
