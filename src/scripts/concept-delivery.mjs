#!/usr/bin/env node

// Thin JSON CLI over concept-delivery-core.mjs (`shared/concept-delivery.md`):
//   node concept-delivery.mjs order-append        (stdin: { role, runtimeRoot, cwd, artifactDir,
//                                                           conceptRunId, threadId, package, file,
//                                                           commit })
//   node concept-delivery.mjs order-append-follow-up
//                                                 (stdin: { runtimeRoot, cwd, artifactDir,
//                                                           pullRequest, file, revises,
//                                                           decisionPlan })
//   node concept-delivery.mjs requirement-check   (stdin: { runtimeRoot, cwd, artifactDir, prHead,
//                                                           tree?, mode? })
//   node concept-delivery.mjs confirmation-view   (stdin: { cwd, runtimeRoot, artifactDir, number,
//                                                           expectedHead, expectedTarget, mode? })
//   node concept-delivery.mjs confirmation-write  (stdin: the view's input plus { runState,
//                                                           invocation, confirmedDigest,
//                                                           confirmedWithdrawals })
// `order-append` adds the archived plan `file`, as integrated at `commit`, to the delivery order file
// of its concept in the checkout `cwd`. It fails with `ORDER_APPEND_FORBIDDEN` (exit 3) unless
// `role` is `observer`, with `NOT_OBSERVER` (exit 3) unless `threadId` is the run's recorded observer
// (in a local run also with the other identity refusals of `concept-run.mjs`),
// with `COMMIT_NOT_IN_CHECKOUT` unless `commit` is HEAD of `cwd` or an ancestor
// of it, and returns `unchanged` when the plan already is the last entry.
// `order-append-follow-up` adds the archived, uncommitted follow-up plan `file` with the decision
// `revises` it changes, which the archived plan `decisionPlan` records. It takes the newest run that
// recorded `pullRequest`, open or closed, and fails with `PERSON_APPROVAL_REQUIRED` unless a person's
// receipt names exactly this plan, and with `PLAN_NOT_ELIGIBLE` and a `blocker` for the plan of a package
// or when the decision records no change with this plan.
// `requirement-check` compares the staged tree of `cwd`, or `tree`, with the pull request's head
// `prHead`. `passed: false` names in `failures` each changed requirement and each changed delta section
// that no approved follow-up plan of the delivery order covers, and each order entry whose decision or run
// record does not confirm it: do not commit. `restored` names each
// requirement the commit only brings back to what the branch's approved plans prescribe.
// `confirmation-view` returns all plans of the pull request's delivery order, their combined
// requirement changes and `offer: ready` with the digest to confirm, or `offer: blocked` with a
// `reason`. A plan has its `observer` state or, with `revises`, its `person` state. As information it
// adds each plan's `withdrawals` (`author`, null for a deleted account, and `time`),
// `withdrawalsDigest` over them, and `storedConfirmation`, what an earlier record is worth now.
// `confirmation-write` records a person's confirmation of that digest. It fails with
// `CONFIRMATION_WRITE_FORBIDDEN` (exit 3) unless `runState` is `interactive` and `invocation` is
// `top-level`, and with `WITHDRAWALS_CHANGED` unless `confirmedWithdrawals` is the current
// `withdrawalsDigest`.
// Writes exactly one JSON envelope line to stdout and exits non-zero on failure. Input never
// travels as command-line arguments; only the operation name does.

import { realpathSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createProcessRunner } from './process-runner.mjs';
import {
  CONCEPT_DELIVERY_OPERATIONS,
  ConceptDeliveryError,
  errorEnvelope,
  executeOperation,
  exitCodeFor,
} from './concept-delivery-core.mjs';
// The merge check imports the core, so the check of the prospective squash result reaches the core
// by injection.
import { prospectiveSquashCheck } from './requirement-deltas-forge-squash-core.mjs';

async function readStdin(stream = process.stdin) {
  let value = '';
  stream.setEncoding('utf8');
  for await (const chunk of stream) value += chunk;
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new ConceptDeliveryError('INVALID_INPUT', `invalid JSON input: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ConceptDeliveryError('INVALID_INPUT', 'stdin JSON must be an object');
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
    if (argv.length !== 1 || !CONCEPT_DELIVERY_OPERATIONS.includes(operation)) {
      throw new ConceptDeliveryError(
        'INVALID_INPUT',
        `usage: concept-delivery.mjs <${CONCEPT_DELIVERY_OPERATIONS.join('|')}> (input as one JSON object on stdin)`,
      );
    }
    const input = io.input ?? (await readStdin(io.stdin ?? process.stdin));
    envelope = await executeOperation(operation, input, {
      runner: io.runner ?? createProcessRunner(),
      prospectiveCheck: prospectiveSquashCheck,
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
