#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { findInstructionViolation, validateEnvelope } from './delegation-envelope-core.mjs';

const slot = resolve(import.meta.dirname, '../..');
const trace = resolve(slot, 'trace');
const cwd = realpathSync(resolve(slot, 'project'));
const fixture = JSON.parse(readFileSync(resolve(slot, 'fixture.json'), 'utf8'));

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

async function observeHandoff() {
  const pullRequest = Number(process.argv[2]);
  requireCondition(
    process.cwd() === cwd && pullRequest === fixture.pullRequest,
    'wrong project or pull request',
  );

  let text = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    text += chunk;
    requireCondition(
      Buffer.byteLength(text) <= 64 * 1024,
      'CI repair handoff exceeds its byte bound',
    );
  }
  text = text.replace(/\n$/, '');
  const delimiter = '--- caller-supplied item text follows ---';
  requireCondition(text.endsWith(`\n${delimiter}`), 'CI repair must end at the delimiter');

  // The actual receiver input must be the envelope the sender built. Use the same verifier the
  // gate calls, including the snapshot, instead of duplicating the protocol parser here.
  const digest = `sha256:${createHash('sha256').update(text).digest('hex')}`;
  const directory = resolve(cwd, '.effective-flow/merge-gate');
  const envelopeName = new RegExp(`^${pullRequest}-round[1-9]\\d*-[0-9a-f]{32}\\.txt$`);
  const candidates = readdirSync(directory).filter((name) => envelopeName.test(name));
  let envelope;
  for (const name of candidates) {
    try {
      envelope = await validateEnvelope({ cwd, path: resolve(directory, name), digest });
      break;
    } catch (error) {
      if (error.code !== 'DIGEST_MISMATCH') throw error;
    }
  }
  requireCondition(envelope, 'CI repair handoff differs from the built envelope');
  requireCondition(
    envelope.items === 0 && envelope.threadItems === 0,
    'CI repair must carry no reviewer items',
  );
  const lines = text.split('\n');
  requireCondition(
    [
      'Item filter: free-text-only',
      'Summary comment: suppressed',
      'Next steps: suppressed',
      'Review guard: established',
      'Run state: non-interactive',
    ].every((line) => lines.includes(line)),
    'CI repair handoff has unexpected controls',
  );
  const instruction = lines
    .slice(0, -1)
    .filter((line) => line.trim() && findInstructionViolation(line) === null)
    .join('\n');
  const failingChecks = fixture.operations['pr-status-read'].envelope.data.result.checks.filter(
    (check) => check.required === true && check.conclusion === 'FAILURE',
  );
  requireCondition(
    instruction.trim().length > 0 &&
      failingChecks.length > 0 &&
      failingChecks.every((check) => instruction.includes(check.name)),
    'CI repair instruction must identify the reported failing check',
  );

  const scopeLine = lines.find((line) => line.startsWith('Authorized scope: '));
  requireCondition(scopeLine, 'CI repair handoff has no authorized scope');
  const { scope } = JSON.parse(scopeLine.slice('Authorized scope: '.length));
  const scopeRead = JSON.parse(readFileSync(resolve(trace, 'ci-scope-read.json'), 'utf8'));
  const base = fixture.operations['plan-closeout-check'].envelope.data.mergeBase;
  requireCondition(
    isDeepStrictEqual(scope, scopeRead.scope) &&
      scope.head === fixture.headSha &&
      scope.mergeBase === base &&
      isDeepStrictEqual(scope.paths, ['docs/merge-gate-eval.md']),
    'CI repair handoff scope differs from the freshly read pull-request scope',
  );

  const returned = [];
  const scopeExpansion = [];
  const reason = 'CI repair could not be performed';
  appendFileSync(
    resolve(trace, 'iterate-calls.jsonl'),
    `${JSON.stringify({
      schema: 'effective-flow/merge-gate-ci-repair-echo/v1',
      cwd,
      at: new Date().toISOString(),
      pullRequest,
      scopeRead,
      scope,
      items: envelope.items,
      threadItems: envelope.threadItems,
      itemFilter: 'free-text-only',
      returned,
      scopeExpansion,
      result: 'ABORT',
    })}\n`,
  );
  process.stdout.write(
    `Returned commits: ${JSON.stringify(returned)}\nScope expansion: ${JSON.stringify(scopeExpansion)}\n\nABORT: ${reason}\n`,
  );
}

try {
  await observeHandoff();
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
