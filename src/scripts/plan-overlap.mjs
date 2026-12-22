#!/usr/bin/env node

// Reads one JSON request from stdin and returns one advisory envelope.
import process from 'node:process';
import { planOverlap } from './plan-overlap-core.mjs';
import { createProcessRunner, terminateActiveProcessGroups } from './process-runner.mjs';

for (const [signal, status] of [
  ['SIGINT', 130],
  ['SIGTERM', 143],
]) {
  process.once(signal, () => {
    terminateActiveProcessGroups();
    process.exit(status);
  });
}

let input = '';
try {
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    input += chunk;
    if (Buffer.byteLength(input) > 16_384) throw new Error('Input limit');
  }
  const data = await planOverlap(JSON.parse(input), { runner: createProcessRunner() });
  process.stdout.write(`${JSON.stringify({ ok: true, operation: 'plan-overlap', data })}\n`);
} catch {
  process.stdout.write(
    `${JSON.stringify({
      ok: false,
      operation: 'plan-overlap',
      error: { code: 'PLAN_OVERLAP_UNAVAILABLE' },
    })}\n`,
  );
  process.exitCode = 1;
}
