import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import path from 'node:path';
import {
  isActivationTarget,
  isSafeBaseRef,
  STRUCTURE_ACTIVATION_TARGET_KEY,
  TRANSITIONAL_CONFIG_PATHS,
} from './config-resolve-core.mjs';
import {
  ACTIVATION_RECORD_BASENAME,
  parseActivationRecord,
  verifyActivationRecord,
} from './flow-upgrade-record-core.mjs';
import { DEFAULT_DIRS, DEFAULT_SETUP_ADR } from './foundation-core.mjs';
import { assertDirectoryChain, gitBaseEnv, gitText, runGit } from './runtime-state-guard.mjs';
import { classifySystemDir } from './system-state-core.mjs';
import { readHiddenActivationProof } from './system-state-writer-core.mjs';

const ORIGIN = 'refs/remotes/origin/';
const READ_BUDGET_MS = 3900; // Leave the Git runner its kill grace within the gate's five seconds.
const HISTORY_HINT = 'fetch, or unshallow';

function configured(values, key, fallback) {
  const entry = values[key];
  if (!entry || entry.state === 'unset') return fallback;
  return entry.state === 'set' ? entry.value : null;
}

function visiblePolicy({ checkoutRoot, values, source }) {
  const dirs = Object.fromEntries(
    Object.entries(DEFAULT_DIRS).map(([name, fallback]) => [
      name,
      classifySystemDir(configured(values, name + '.dir', fallback)).relative,
    ]),
  );
  if (Object.values(dirs).includes(null)) return null;
  const setupAdr =
    source?.path && (source.step === 1 || source.step === 2)
      ? path.relative(checkoutRoot, source.path).split(path.sep).join('/')
      : DEFAULT_SETUP_ADR;
  const adr = path.posix.dirname(setupAdr);
  const within = (inner, outer) => inner === outer || inner.startsWith(outer + '/');
  const files = [
    setupAdr,
    ...TRANSITIONAL_CONFIG_PATHS.map((file) => file.split(path.sep).join('/')),
  ];
  // Match the candidate's dedicated ADR directory rule.
  if (
    adr !== '.' &&
    !Object.values(dirs).some((dir) => within(dir, adr)) &&
    ![dirs.plan, dirs.system].some((dir) => within(adr, dir))
  ) {
    files.push(adr + '/index.md');
  }
  return {
    recordPath: dirs.system + '/' + ACTIVATION_RECORD_BASENAME,
    confinement: { directories: Object.values(dirs), files },
  };
}

async function hasWorkingRecord(cwd, recordPath) {
  const target = path.join(cwd, recordPath);
  if (!(await assertDirectoryChain(cwd, path.dirname(target), { allowMissing: true }))) {
    return false;
  }
  try {
    await lstat(target);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

export async function readWorkingMigrationFile(cwd, relative) {
  const absolute = path.join(cwd, relative);
  if (!(await assertDirectoryChain(cwd, path.dirname(absolute), { allowMissing: true }))) {
    return null;
  }
  let handle;
  try {
    handle = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024) return false;
    return await handle.readFile();
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  } finally {
    await handle?.close();
  }
}

export async function readWorkingLocalTarget(cwd, policy) {
  const text = await readWorkingMigrationFile(cwd, policy.recordPath);
  if (!text) return null;
  const record = parseActivationRecord(text.toString('utf8'), policy);
  return record.route === 'local-merge' &&
    isSafeBaseRef(record.target) &&
    !record.target.startsWith('origin/')
    ? record.target
    : null;
}

function gitDependencies(runner, sourceEnv) {
  const deadline = performance.now() + READ_BUDGET_MS;
  return {
    deadline,
    env: {
      ...gitBaseEnv(sourceEnv),
      GIT_NO_LAZY_FETCH: '1',
      GIT_ALLOW_PROTOCOL: '',
      GIT_NO_REPLACE_OBJECTS: '1',
      GIT_GRAFT_FILE: '',
    },
    runner: (call) => {
      const remaining = Math.floor(deadline - performance.now());
      if (remaining <= 0) return { status: null, error: new Error('Git read budget exceeded') };
      // Git can start a filesystem monitor that keeps its pipes open after Git exits.
      return runner({
        ...call,
        timeoutMs: Math.min(call.timeoutMs ?? remaining, remaining),
        processGroup: true,
      });
    },
  };
}

async function readRef(git, cwd, ref, options = []) {
  const result = await runGit(git, cwd, [
    'rev-parse',
    ...options,
    '--verify',
    '--quiet',
    '--end-of-options',
    ref,
  ]);
  if (
    result.status === 1 &&
    !result.error &&
    !result.outputLimited &&
    !String(result.stderr ?? '').trim()
  ) {
    return null;
  }
  if (result.status !== 0 || result.error || result.outputLimited) {
    throw new Error('Activation ref could not be read');
  }
  return String(result.stdout).trim();
}

export async function soleBranch(cwd, git, namespace) {
  const refs = await gitText(git, cwd, [
    'for-each-ref',
    '--count=3',
    '--format=%(refname)',
    namespace,
  ]);
  const branches = refs
    .split('\n')
    .filter((ref) => ref.startsWith(namespace))
    .map((ref) => ref.slice(namespace.length))
    .filter((branch) => branch !== 'HEAD');
  return branches.length === 1 && isSafeBaseRef(branches[0]) ? branches[0] : null;
}

async function baseBranch(cwd, values, git, policy) {
  const base = configured(values, 'delivery.baseBranch');
  if (base === undefined) {
    const ref = await readRef(git, cwd, ORIGIN + 'HEAD', ['--symbolic-full-name']);
    if (ref?.startsWith(ORIGIN) && isSafeBaseRef(ref.slice(ORIGIN.length))) {
      return { branch: ref.slice(ORIGIN.length) };
    }
    const tracking = await soleBranch(cwd, git, ORIGIN);
    return tracking
      ? { branch: tracking }
      : {
          branch: await readWorkingLocalTarget(cwd, policy),
          localOnly: true,
        };
  }
  return { branch: typeof base === 'string' ? base.replace(/^origin\//u, '') : null };
}

async function readBranchProof(cwd, branch, policy, git, { localDelivery, localOnly }) {
  const local = await verifyActivationRecord(
    { cwd, targetRef: 'refs/heads/' + branch, requiredRoute: 'local-merge', ...policy },
    git,
  );
  if (localOnly) {
    return local.status === 'proved' && local.record.target !== branch
      ? { status: 'absent', reason: 'local-target-mismatch', hint: 'fetch, or merge the migration' }
      : local;
  }
  if (local.status === 'proved') return local;
  const remote = await verifyActivationRecord({ cwd, targetRef: ORIGIN + branch, ...policy }, git);
  if (remote.status === 'proved') return remote;
  if (remote.status === 'unreadable' && remote.reason !== 'target-ref-missing') return remote;
  if (local.status === 'unreadable' && local.reason !== 'target-ref-missing') return local;
  if (remote.status === 'absent' && remote.reason !== 'record-missing') return remote;
  if (localDelivery && local.reason !== 'target-ref-missing') {
    return local.reason === 'invalid-record' || local.reason === 'recorded-blobs-mismatch'
      ? local
      : {
          status: 'absent',
          reason: 'local-record-missing',
          hint: 'fast-forward the local `' + branch + '`',
        };
  }
  return remote;
}

function summarize({ status, reason, hint }) {
  return { status, ...(reason ? { reason } : {}), ...(hint ? { hint } : {}) };
}

// Takes the trusted result of resolveConfiguration. Both the gate and the upgrade CLI can
// consume the same status, and neither receives record contents or private approval data.
export async function readActivationProof(configuration, { runner, env } = {}) {
  const { checkoutRoot: cwd, visibility, values = {} } = configuration;
  if (visibility === 'hidden') {
    const { status, detail } = await readHiddenActivationProof(
      configuration,
      gitDependencies(runner, env),
    );
    return { status, ...(detail ? { hint: detail } : {}) };
  }
  try {
    const target = configured(values, STRUCTURE_ACTIVATION_TARGET_KEY);
    if (target !== undefined && !isActivationTarget(target)) {
      return { status: 'unreadable', reason: 'invalid-activation-target' };
    }
    if (!cwd) return { status: 'absent' };
    const policy = visiblePolicy({ ...configuration, values });
    if (!policy) return { status: 'unreadable', reason: 'invalid-activation-layout' };
    if (!target && !(await hasWorkingRecord(cwd, policy.recordPath))) return { status: 'absent' };
    const git = { ...gitDependencies(runner, env), cache: new Map() };
    const localDelivery = configured(values, 'delivery.completion') === 'merge';
    const targetBranch = target?.slice('origin/'.length);
    const targetDeleted = targetBranch && (await readRef(git, cwd, ORIGIN + targetBranch)) === null;
    const { branch, localOnly } =
      targetBranch && !targetDeleted
        ? { branch: targetBranch }
        : await baseBranch(cwd, values, git, policy);
    if (!isSafeBaseRef(branch)) return { status: 'unreadable', reason: 'invalid-delivery-base' };
    const proof = await readBranchProof(cwd, branch, policy, git, { localDelivery, localOnly });
    if (targetDeleted && proof.status !== 'proved') {
      return {
        status: 'unreadable',
        reason: 'activation-target-missing',
        hint:
          'Activation target `' +
          target +
          '` is missing. Fetch, or merge the migration into `' +
          branch +
          '`.',
      };
    }
    return summarize(proof);
  } catch {
    return { status: 'unreadable', reason: 'activation-evidence-unreadable', hint: HISTORY_HINT };
  }
}
