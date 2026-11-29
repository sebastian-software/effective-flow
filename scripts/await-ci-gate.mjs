#!/usr/bin/env node

// Waits for CI's required gate job `Format, test and build` of the release run's own commit and
// exits 0 only when it concluded `success`. Run by the `ci-gate` job of `release.yml`. Repository
// tooling only; never shipped. Logic lives in `await-ci-gate-core.mjs`; this entry wires the
// environment, `fetch`, the clock and the timer.

import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import {
  GateUsageError,
  USAGE,
  awaitGate,
  readEnvironment,
  redact,
} from './await-ci-gate-core.mjs';

let token = '';
try {
  const environment = readEnvironment(process.env);
  token = environment.token;
  const result = await awaitGate({
    ...environment,
    fetch: globalThis.fetch,
    now: Date.now,
    sleep: (ms) => delay(ms),
    log: (line) => process.stdout.write(`${line}\n`),
  });
  process.exitCode = result.ok ? 0 : 1;
} catch (error) {
  process.stderr.write(`await-ci-gate: ${redact(error?.message ?? error, token)}\n`);
  if (error instanceof GateUsageError) process.stderr.write(`${USAGE}\n`);
  process.exitCode = 1;
}
