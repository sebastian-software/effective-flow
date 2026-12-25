// The immutable claim is the PR-scoped mutation lock. A new generation is possible only
// after a definitive refusal of the previous one. Verification never acquires that claim.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { canonicalJson } from './canonical-json-core.mjs';
import { isSafeBaseRef } from './config-resolve-core.mjs';
import { archivePathFor, originalObjectRunner } from './pr-delivery-git-core.mjs';
import { classifyForgejoMergeStatus } from './remote-tracker-forgejo-core.mjs';
import {
  assertDirectoryChain,
  commonDir,
  createNoClobber,
  ensureGuardedDirectory,
  gitBaseEnv,
  guardTarget,
  O_NOFOLLOW,
  readRuntimeInputFile,
  resolveRuntimeRoot,
} from './runtime-state-guard.mjs';

const SEGMENTS = ['.effective-flow', 'requirement-delta-forge-attempts'];
const PREFIX = '.forge-attempt-';
const NAME =
  /^([a-f0-9]{32})-([1-9][0-9]*)-([1-9][0-9]*)-(claim|response|terminal|observation|target-observation|replay)\.json$/;
const REPOSITORY = /^[a-z0-9.-]+\/[a-z0-9._-]+\/[a-z0-9._-]+$/;
const DIGEST = /^[a-f0-9]{64}$/;
export const isForgeOid = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const digest = (value) => createHash('sha256').update(value).digest('hex');
const hash = (value) => digest(value).slice(0, 32);
const plain = (value) => value && typeof value === 'object' && !Array.isArray(value);
const fields = (value, names) =>
  plain(value) &&
  Object.keys(value).length === names.length &&
  names.every((key) => Object.hasOwn(value, key));
const relative = (value) =>
  typeof value === 'string' &&
  value.isWellFormed() &&
  !/[\p{Cc}\p{Cf}\\]/u.test(value) &&
  value.split('/').every((part) => part && part !== '.' && part !== '..');
const artifactDir = (value) => value === '.' || relative(value);

function invalid() {
  throw new Error('The guarded forge squash attempt store is unreadable or inconsistent');
}

function validPlan(plan) {
  return (
    fields(plan, ['original', 'file', 'digest', 'ids']) &&
    relative(plan.original) &&
    plan.original.endsWith('.md') &&
    plan.file === archivePathFor(plan.original) &&
    typeof plan.digest === 'string' &&
    DIGEST.test(plan.digest) &&
    Array.isArray(plan.ids) &&
    plan.ids.every((id) => typeof id === 'string' && id.length > 0)
  );
}

// Schema 2 is the reachability-evidence claim of a Gitea (tracker provider `forgejo`) squash. It
// carries no plans: only a batch without delta changes qualifies there. The checked subject is
// recorded because verification compares it with the result subject.
function validClaimV2(value, repository, number, generation) {
  return (
    fields(value, [
      'schema',
      'provider',
      'method',
      'repository',
      'repositoryId',
      'pullRequestId',
      'number',
      'generation',
      'branch',
      'target',
      'head',
      'base',
      'candidate',
      'artifactDir',
      'subject',
      'plans',
      'hiddenKey',
      'hiddenAttempt',
      'targetEvidence',
    ]) &&
    value.schema === 2 &&
    value.provider === 'forgejo' &&
    value.method === 'squash' &&
    value.repository === repository &&
    positive(value.repositoryId) &&
    positive(value.pullRequestId) &&
    value.number === number &&
    value.generation === generation &&
    isSafeBaseRef(value.branch) &&
    isSafeBaseRef(value.target) &&
    [value.head, value.base, value.candidate].every(isForgeOid) &&
    artifactDir(value.artifactDir) &&
    typeof value.subject === 'string' &&
    value.subject.length > 0 &&
    !/[\r\n]/.test(value.subject) &&
    Array.isArray(value.plans) &&
    value.plans.length === 0 &&
    value.hiddenKey === null &&
    value.hiddenAttempt === null &&
    value.targetEvidence === 'reachability'
  );
}

function validClaim(value, repository, number, generation) {
  if (plain(value) && value.schema === 2)
    return validClaimV2(value, repository, number, generation);
  return (
    fields(value, [
      'schema',
      'provider',
      'method',
      'repository',
      'repositoryId',
      'number',
      'generation',
      'nodeId',
      'branch',
      'target',
      'head',
      'base',
      'candidate',
      'artifactDir',
      'plans',
      'hiddenKey',
      'hiddenAttempt',
    ]) &&
    value.schema === 1 &&
    value.provider === 'github' &&
    value.method === 'squash' &&
    value.repository === repository &&
    positive(value.repositoryId) &&
    value.number === number &&
    value.generation === generation &&
    typeof value.nodeId === 'string' &&
    value.nodeId.length > 0 &&
    isSafeBaseRef(value.branch) &&
    isSafeBaseRef(value.target) &&
    [value.head, value.base, value.candidate].every(isForgeOid) &&
    artifactDir(value.artifactDir) &&
    Array.isArray(value.plans) &&
    value.plans.every(validPlan) &&
    new Set(value.plans.map(({ original }) => original)).size === value.plans.length &&
    (value.hiddenKey === null
      ? value.hiddenAttempt === null
      : value.plans.length > 0 &&
        typeof value.hiddenKey === 'string' &&
        typeof value.hiddenAttempt === 'string' &&
        DIGEST.test(value.hiddenAttempt))
  );
}

const definitive = ['verified', 'wrong-target', 'mismatch'];

// A schema-2 verdict never names a historical target: `actualTarget` stays null, and no
// wrong-target outcome exists without that proof.
function validVerdictV2(value) {
  return (
    fields(value, [
      'status',
      'actualTarget',
      'resultOid',
      'parent',
      'reason',
      'failures',
      'changes',
    ]) &&
    ['verified', 'mismatch', 'unverified'].includes(value.status) &&
    value.actualTarget === null &&
    (value.resultOid === null || isForgeOid(value.resultOid)) &&
    (value.parent === null || isForgeOid(value.parent)) &&
    (value.reason === null || typeof value.reason === 'string') &&
    Array.isArray(value.failures) &&
    Array.isArray(value.changes) &&
    (!['verified', 'mismatch'].includes(value.status) ||
      (value.resultOid !== null && value.parent !== null))
  );
}

// A schema-2 response: an acknowledgement whose result may be unstated (`null`), or a refusal the
// shared Forgejo/Gitea merge classification states as definitive.
function validResponseV2(value) {
  if (fields(value, ['status', 'resultOid']))
    return (
      value.status === 'acknowledged' && (value.resultOid === null || isForgeOid(value.resultOid))
    );
  return (
    fields(value, ['status', 'httpStatus', 'class']) &&
    value.status === 'refused' &&
    Number.isInteger(value.httpStatus) &&
    value.httpStatus >= 100 &&
    value.httpStatus <= 599 &&
    ['refused', 'stale-head'].includes(value.class) &&
    classifyForgejoMergeStatus(value.httpStatus, true) === value.class
  );
}

function validVerdict(value, claim) {
  if (claim.schema === 2) return validVerdictV2(value);
  return (
    fields(value, [
      'status',
      'actualTarget',
      'resultOid',
      'parent',
      'reason',
      'failures',
      'changes',
    ]) &&
    (value.actualTarget === null || isSafeBaseRef(value.actualTarget)) &&
    (value.resultOid === null || isForgeOid(value.resultOid)) &&
    (value.parent === null || isForgeOid(value.parent)) &&
    (value.reason === null || typeof value.reason === 'string') &&
    Array.isArray(value.failures) &&
    Array.isArray(value.changes) &&
    (value.status !== 'wrong-target' ||
      (value.actualTarget !== null &&
        value.actualTarget !== claim.target &&
        value.resultOid !== null)) &&
    (!['verified', 'mismatch'].includes(value.status) ||
      (value.actualTarget === claim.target && value.resultOid !== null && value.parent !== null))
  );
}

function observesWrongTarget(value, claim) {
  return (
    value.status === 'unverified' &&
    value.actualTarget !== null &&
    value.actualTarget !== claim.target &&
    value.resultOid !== null
  );
}

const missing = async (target) =>
  lstat(target).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });

async function syncDirectory(guard, directory) {
  await assertDirectoryChain(guard.cwd, directory);
  const handle = await open(directory, constants.O_RDONLY | O_NOFOLLOW);
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function runtime(input, deps) {
  const guard = { runner: originalObjectRunner(deps.runner), env: gitBaseEnv(deps.env) };
  let root = input.runtimeRoot;
  if (root === undefined) {
    const listing = await guard.runner({
      executable: 'git',
      cwd: input.cwd,
      args: ['worktree', 'list', '--porcelain', '-z'],
    });
    const first = String(listing?.stdout).split('\0', 1)[0];
    if (
      listing?.status !== 0 ||
      listing.error ||
      listing.timedOut ||
      !first.startsWith('worktree ')
    )
      invalid();
    root = first.slice('worktree '.length);
  }
  const main = await resolveRuntimeRoot(guard, root);
  if ((await commonDir(guard, input.cwd)) !== main.common) invalid();
  return { guard, directory: path.join(main.cwd, ...SEGMENTS), identity: digest(main.common) };
}

export async function forgeAttemptStore(input, deps) {
  const { repository } = input;
  if (
    typeof repository !== 'string' ||
    !REPOSITORY.test(repository) ||
    (input.number !== undefined && !positive(input.number)) ||
    (input.plan !== undefined && (!relative(input.plan) || !input.plan.endsWith('.md')))
  )
    invalid();
  const { guard, directory, identity } = await runtime(input, deps);
  const repositoryKey = hash(repository);
  const filename = (number, generation, kind) =>
    `${repositoryKey}-${number}-${generation}-${kind}.json`;

  async function exists() {
    const root = path.dirname(directory);
    if (!(await assertDirectoryChain(guard.cwd, root, { allowMissing: true }))) {
      await guardTarget(guard, root);
      return false;
    }
    await guardTarget(guard, directory);
    if (!(await assertDirectoryChain(guard.cwd, directory, { allowMissing: true }))) return false;
    const info = await lstat(directory);
    if ((info.mode & 0o077) !== 0 || (process.getuid && info.uid !== process.getuid())) invalid();
    return true;
  }

  async function read(name) {
    const target = path.join(directory, name);
    const info = await missing(target);
    if (!info) return null;
    if (
      !info.isFile() ||
      (info.mode & 0o077) !== 0 ||
      (process.getuid && info.uid !== process.getuid())
    )
      invalid();
    const record = await readRuntimeInputFile(
      target,
      SEGMENTS,
      false,
      guard,
      () => new Error('The guarded forge squash record could not be read'),
      { namePattern: NAME, strict: true },
    );
    if (
      !fields(record, ['value', 'digest']) ||
      record.digest !== digest(canonicalJson([identity, name, record.value]))
    )
      invalid();
    return record.value;
  }

  async function save(number, generation, kind, value, { initialize = false } = {}) {
    if (initialize) {
      await ensureGuardedDirectory(guard, path.dirname(directory));
      await ensureGuardedDirectory(guard, directory);
      await syncDirectory(guard, guard.cwd);
      await syncDirectory(guard, path.dirname(directory));
    }
    if (!(await exists())) invalid();
    const name = filename(number, generation, kind);
    const record = { value, digest: digest(canonicalJson([identity, name, value])) };
    const result = await createNoClobber(guard, path.join(directory, name), canonicalJson(record), {
      tempPrefix: PREFIX,
      requireHardLink: true,
    });
    if (result.created) await syncDirectory(guard, directory);
    return result.created;
  }

  async function load(number, generation) {
    const get = (kind) => read(filename(number, generation, kind));
    const claim = await get('claim');
    if (!validClaim(claim, repository, number, generation)) invalid();
    const replay = await get('replay');
    const terminal = await get('terminal');
    const targetObservation = await get('target-observation');
    const observation = await get('observation');
    const response = await get('response');
    if (claim.schema === 2) {
      // A terminal verdict may follow an acknowledgement (its result read from the merged PR when
      // the answer stated none) or no response at all after an ambiguous answer, never a refusal.
      if (
        (response !== null && !validResponseV2(response)) ||
        (terminal !== null &&
          (!validVerdictV2(terminal) ||
            !['verified', 'mismatch'].includes(terminal.status) ||
            response?.status === 'refused' ||
            (response?.resultOid != null && response.resultOid !== terminal.resultOid))) ||
        (observation !== null &&
          (!validVerdictV2(observation) || observation.status !== 'unverified')) ||
        targetObservation !== null ||
        replay !== null
      )
        invalid();
      const verdict = terminal ?? observation;
      return {
        ...claim,
        response,
        replay,
        verdict,
        status: verdict?.status ?? (response?.status === 'refused' ? 'refused' : 'unresolved'),
      };
    }
    if (
      response !== null &&
      !(
        fields(response, ['status', 'resultOid']) &&
        response.status === 'acknowledged' &&
        isForgeOid(response.resultOid)
      ) &&
      !(
        fields(response, ['status', 'httpStatus']) &&
        response.status === 'refused' &&
        [403, 405, 409, 422].includes(response.httpStatus)
      )
    )
      invalid();
    if (
      terminal !== null &&
      (!validVerdict(terminal, claim) ||
        !definitive.includes(terminal.status) ||
        response?.status === 'refused' ||
        (response?.status === 'acknowledged' && response.resultOid !== terminal.resultOid) ||
        (terminal.status !== 'wrong-target' && response?.status !== 'acknowledged'))
    )
      invalid();
    if (
      observation !== null &&
      (!validVerdict(observation, claim) || observation.status !== 'unverified')
    )
      invalid();
    if (
      targetObservation !== null &&
      (!validVerdict(targetObservation, claim) || !observesWrongTarget(targetObservation, claim))
    )
      invalid();
    if (
      replay !== null &&
      (!fields(replay, ['resultOid']) ||
        claim.hiddenKey === null ||
        terminal?.status !== 'verified' ||
        replay.resultOid !== terminal.resultOid)
    )
      invalid();
    // History can prove the wrong ref after the first merged-PR read. Retain both immutable
    // records and prefer the ref evidence only when it agrees with the originally seen result.
    let verdict = terminal ?? observation ?? targetObservation;
    if (
      terminal === null &&
      targetObservation !== null &&
      observation?.reason === 'historical-merge-event-unavailable' &&
      observation.actualTarget === null &&
      observation.resultOid === targetObservation.resultOid
    )
      verdict = targetObservation;
    return {
      ...claim,
      response,
      replay,
      verdict,
      status: verdict?.status ?? (response?.status === 'refused' ? 'refused' : 'unresolved'),
    };
  }

  async function list() {
    if (!(await exists())) return [];
    const scope =
      input.number === undefined ? `${repositoryKey}-` : `${repositoryKey}-${input.number}-`;
    const generations = new Map();
    for (const name of await readdir(directory)) {
      if (!name.startsWith(scope)) continue;
      const match = NAME.exec(name);
      const number = Number(match?.[2]);
      const generation = Number(match?.[3]);
      if (!match || !positive(number) || !positive(generation)) invalid();
      const byPr = generations.get(number) ?? new Map();
      generations.set(number, byPr);
      const kinds = byPr.get(generation) ?? new Set();
      byPr.set(generation, kinds);
      kinds.add(match[4]);
    }
    const records = [];
    for (const [number, byPr] of generations) {
      let latest = null;
      for (let generation = 1; generation <= byPr.size; generation++) {
        if (!byPr.get(generation)?.has('claim') || (latest !== null && latest.status !== 'refused'))
          invalid();
        latest = await load(number, generation);
        if (
          input.plan === undefined ||
          latest.plans.some(({ original, file }) => [original, file].includes(input.plan))
        )
          records.push(latest);
      }
    }
    return records;
  }

  return {
    list,
    claim(value) {
      if (!validClaim(value, repository, input.number, value.generation)) invalid();
      return save(value.number, value.generation, 'claim', value, { initialize: true });
    },
    completeReplay: (claim, resultOid) =>
      save(claim.number, claim.generation, 'replay', { resultOid }),
    response: (claim, value) => save(claim.number, claim.generation, 'response', value),
    verdict(claim, value) {
      if (!validVerdict(value, claim)) invalid();
      let kind = 'observation';
      if (definitive.includes(value.status)) kind = 'terminal';
      else if (observesWrongTarget(value, claim)) kind = 'target-observation';
      return save(claim.number, claim.generation, kind, value);
    },
  };
}

export async function readForgeSquashAttempts(input, deps) {
  const store = await forgeAttemptStore(input, deps);
  const records = await store.list();
  // Read latest first for PR lookups. Keep older plans that a later refusal or qualification
  // did not cover, so an archive lookup by plan cannot borrow the newer generation's verdict.
  const seen = new Map();
  const result = [];
  for (const record of records.toReversed()) {
    const { number, repository } = record;
    const plansSeen = seen.get(number) ?? new Set();
    const plans = record.plans.filter(({ original }) => !plansSeen.has(original));
    plans.forEach(({ original }) => plansSeen.add(original));
    seen.set(number, plansSeen);
    if (plans.length === 0) continue;
    const status =
      record.hiddenKey !== null && record.status === 'verified' && !record.replay
        ? 'replay-pending'
        : record.status;
    result.push({ number, repository, status, plans });
  }
  return result;
}
