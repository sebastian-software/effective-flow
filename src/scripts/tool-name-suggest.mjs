#!/usr/bin/env node
// Thin JSON CLI over tool-name-suggest-core.mjs:
//   node tool-name-suggest.mjs suggest (stdin: {"input": "<first argument>"})
// The router calls it only for a first argument that is no tool or alias name after case folding.
// It reads only: the generated `router-tool-names.json` beside it and stdin. Writes exactly one
// `{ ok, operation, data }` envelope line to stdout and exits non-zero on failure. Any argv beyond
// the operation is refused, which keeps the Claude Code allow rule's trailing `*` safe.
import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  MAX_STDIN_BYTES,
  TOOL_NAME_SUGGEST_OPERATIONS,
  ToolNameSuggestError,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
} from './tool-name-suggest-core.mjs';

async function readStdin(stream) {
  let value = '';
  let bytes = 0;
  stream.setEncoding('utf8');
  for await (const chunk of stream) {
    bytes += Buffer.byteLength(chunk, 'utf8');
    if (bytes > MAX_STDIN_BYTES) {
      throw new ToolNameSuggestError('INVALID_INPUT', 'stdin exceeds the input bound');
    }
    value += chunk;
  }
  try {
    return JSON.parse(value);
  } catch {
    throw new ToolNameSuggestError('INVALID_INPUT', 'stdin must contain one JSON object');
  }
}

export async function main(argv = process.argv.slice(2), io = {}) {
  const operation = argv[0];
  let envelope;
  try {
    // An unknown operation is refused before stdin is read, so `--help` cannot block on a tty.
    if (argv.length !== 1 || !TOOL_NAME_SUGGEST_OPERATIONS.includes(operation)) {
      throw new ToolNameSuggestError(
        'INVALID_INPUT',
        `usage: tool-name-suggest.mjs <${TOOL_NAME_SUGGEST_OPERATIONS.join('|')}> (one JSON object on stdin)`,
      );
    }
    const input = io.input ?? (await readStdin(io.stdin ?? process.stdin));
    envelope = await executeOperation(operation, input, io.deps ?? {});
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
