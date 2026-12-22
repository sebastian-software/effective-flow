#!/usr/bin/env node
// Thin JSON CLI over structure-gate-core.mjs:
//   node structure-gate.mjs preflight (stdin: {"cwd": "<checkout>", "tool": "<calling tool>"})
// Every gated tool calls it before any other step. It reads the configuration through
// config-resolve-core.mjs, the generated `structure-gate-activation.json` beside it and stdin, and
// never writes. Writes exactly one `{ ok, operation, data }` envelope line to stdout and exits
// non-zero on failure: 2 for invalid input, 3 for an unverifiable activation projection, 1
// otherwise. Any argv beyond the operation is refused, and no argv, input field or environment
// variable changes the gate's activation.
import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createProcessRunner } from './process-runner.mjs';
import {
  MAX_STDIN_BYTES,
  STRUCTURE_GATE_OPERATIONS,
  StructureGateError,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
} from './structure-gate-core.mjs';

async function readStdin(stream) {
  let value = '';
  let bytes = 0;
  stream.setEncoding('utf8');
  for await (const chunk of stream) {
    bytes += Buffer.byteLength(chunk, 'utf8');
    if (bytes > MAX_STDIN_BYTES) {
      throw new StructureGateError('INVALID_INPUT', 'stdin exceeds the input bound');
    }
    value += chunk;
  }
  try {
    return JSON.parse(value);
  } catch {
    throw new StructureGateError('INVALID_INPUT', 'stdin must contain one JSON object');
  }
}

export async function main(argv = process.argv.slice(2), io = {}) {
  const operation = argv[0];
  let envelope;
  try {
    // An unknown operation is refused before stdin is read, so `--help` cannot block on a tty.
    if (argv.length !== 1 || !STRUCTURE_GATE_OPERATIONS.includes(operation)) {
      throw new StructureGateError(
        'INVALID_INPUT',
        `usage: structure-gate.mjs <${STRUCTURE_GATE_OPERATIONS.join('|')}> (one JSON object on stdin)`,
      );
    }
    const input = io.input ?? (await readStdin(io.stdin ?? process.stdin));
    const run = createProcessRunner();
    const runner = (call) => {
      if (!call.env) return run(call);
      // The resolver supplies a complete sanitized environment. Do not let the shared runner
      // reintroduce variables deliberately omitted from it.
      const omitted = Object.keys(process.env)
        .filter((key) => !Object.hasOwn(call.env, key))
        .map((key) => [key, undefined]);
      return run({ ...call, env: { ...Object.fromEntries(omitted), ...call.env } });
    };
    const deps = { runner, env: process.env, ...(io.deps ?? {}) };
    envelope = await executeOperation(operation, input, deps);
  } catch (error) {
    envelope = errorEnvelope(operation ?? null, error);
  }
  (io.stdout ?? process.stdout).write(`${JSON.stringify(envelope)}\n`);
  if (!envelope.ok) {
    (io.stderr ?? process.stderr).write(`${envelope.error.code}: ${envelope.error.message}\n`);
    const code = exitCodeFor(envelope);
    if (io.setExitCode) io.setExitCode(code);
    else process.exitCode = code;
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
