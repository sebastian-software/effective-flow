#!/usr/bin/env node

import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  FLOW_UPGRADE_OPERATIONS,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
  migrationAssert,
} from './flow-upgrade-core.mjs';
import { createProcessRunner } from './process-runner.mjs';

const MAX_STDIN_BYTES = 16 * 1024 * 1024;

async function readInput(stream) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    migrationAssert(bytes <= MAX_STDIN_BYTES, 'Migration input exceeds the byte limit');
    chunks.push(buffer);
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    migrationAssert(false, 'Expected one UTF-8 JSON object on stdin');
  }
}

export async function main(argv = process.argv.slice(2), io = {}) {
  const operation = argv[0];
  let envelope;
  try {
    migrationAssert(
      argv.length === 1 && FLOW_UPGRADE_OPERATIONS.includes(operation),
      `Usage: flow-upgrade.mjs <${FLOW_UPGRADE_OPERATIONS.join('|')}> (JSON on stdin)`,
    );
    envelope = await executeOperation(operation, await readInput(io.stdin ?? process.stdin), {
      ...io.deps,
      runner: io.runner ?? createProcessRunner(),
    });
  } catch (error) {
    envelope = errorEnvelope(operation, error);
  }
  const stdout = io.stdout ?? process.stdout;
  stdout.write(JSON.stringify(envelope) + '\n');
  const code = exitCodeFor(envelope);
  if (io.setExitCode) io.setExitCode(code);
  else process.exitCode = code;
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
