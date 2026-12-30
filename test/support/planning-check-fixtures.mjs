// A passed planning check for the publication suites. The entry is written literally into the pass
// record, so a suite that is about publication needs neither a planning worktree nor a check run.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const FIXTURE_PASS = 'fixture-pass';
const RECORDED_AT = '2026-10-19T12:00:00.000Z';

export function gitBlobOid(bytes) {
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

export function passRecordPath(runtimeRoot, passId = FIXTURE_PASS) {
  return path.join(runtimeRoot, '.effective-flow', 'issue-buddy', 'passes', `${passId}.json`);
}

// Stores `entry` for `issue` in the record of `passId`, which is created when it does not exist.
export function seedPlanningCheck(runtimeRoot, passId, issue, entry) {
  const target = passRecordPath(runtimeRoot, passId);
  mkdirSync(path.dirname(target), { recursive: true });
  const pass = existsSync(target)
    ? JSON.parse(readFileSync(target, 'utf8'))
    : { passId, collection: { status: 'collected', result: { eligible: [] } } };
  const { eligible } = pass.collection.result;
  if (!eligible.some((candidate) => candidate.issue === issue)) eligible.push({ issue });
  pass.planningChecks = { ...pass.planningChecks, [issue]: entry };
  writeFileSync(target, JSON.stringify(pass));
}

// The proof fields of a `publish` input whose plan passed the check unformatted; a caller that
// binds no `expectedBlobOid` gets the one of the bytes on disk.
export function passedPlanningCheck(runtimeRoot, input, { passId = FIXTURE_PASS } = {}) {
  const issue = Number(input.issue);
  const planFile = path.posix.normalize(input.planFile);
  const file = path.join(input.cwd, planFile);
  const checkedBlobOid =
    input.expectedBlobOid ??
    (existsSync(file) ? gitBlobOid(readFileSync(file)) : gitBlobOid(Buffer.alloc(0)));
  seedPlanningCheck(runtimeRoot, passId, issue, {
    outcome: 'none',
    planFile,
    blobOid: checkedBlobOid,
    recordedAt: RECORDED_AT,
  });
  return {
    runtimeRoot,
    passId,
    checkedBlobOid,
    expectedBlobOid: checkedBlobOid,
    formatted: false,
  };
}
