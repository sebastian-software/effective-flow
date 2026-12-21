// Production adapters for the private hidden-mode lifecycle. Only this ingress combines the
// standard requirement-delta CLI, the private runtime and the existing Git and forge helpers.
import { copyFile, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { resolveConfiguration } from './config-resolve-core.mjs';
import {
  executeOperation as localDelivery,
  inspectLocalMergeCheckout,
} from './delivery-selection-core.mjs';
import { ledgerBoundManifest } from './effective-flow-state-recovery-core.mjs';
import { assertPinnedMergePair, originalObjectRunner } from './pr-delivery-git-core.mjs';
import {
  bindHiddenDeltas,
  checkHiddenPublication,
  cleanHiddenDeltas,
  HiddenRequirementDeltasError,
  listHiddenDeltas,
  processHiddenDelivery,
  processHiddenPullRequest,
  recordHiddenDeltas,
  recoverHiddenDeltaLock,
  validOwnedPaths,
} from './requirement-deltas-hidden-core.mjs';
import { executeOperation as remote, parseRemoteLocation } from './remote-tracker-core.mjs';
import { forgeAttemptStore } from './requirement-deltas-forge-attempt-core.mjs';
import { forgeSquashResultReachable } from './requirement-deltas-forge-squash-core.mjs';
import { commonDir, gitBaseEnv } from './runtime-state-guard.mjs';

const OID = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const isOid = (value) => typeof value === 'string' && OID.test(value);
const isNumber = (value) => Number.isSafeInteger(value) && value > 0;
const same = (left, right) => typeof left === 'string' && left.toLowerCase() === right;

const FIELDS = {
  'pending-record': [
    'artifactDir',
    'file',
    'planCwd',
    'key',
    'delivery',
    'noChange',
    'supersedes',
    'retryClosed',
  ],
  'pending-bind': ['key', 'attemptId', 'number'],
  'pending-list': ['repository', 'observe'],
  'pending-publication-check': ['delivery', 'texts'],
  'pending-check': ['key', 'attemptId', 'number', 'expectedHead', 'expectedTarget'],
  'pending-merge': [
    'key',
    'attemptId',
    'number',
    'expectedHead',
    'expectedTarget',
    'localMerge',
    'mergeMethod',
    'mergeSubject',
  ],
  replay: ['key', 'attemptId', 'number', 'confirmVersion', 'cleanup', 'reconcileCommit'],
  discard: ['key', 'action', 'attemptId', 'number', 'confirmVersion'],
  'pending-unlock': ['confirmVersion'],
};

export const HIDDEN_DELIVERY_OPERATIONS = Object.freeze(Object.keys(FIELDS));

function stop(code, message, details) {
  throw new HiddenRequirementDeltasError(code, message, details);
}

function validate(operation, input) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    typeof input.cwd !== 'string' ||
    !path.isAbsolute(input.cwd) ||
    typeof input.tool !== 'string' ||
    input.tool.trim() === ''
  )
    stop('INVALID_INPUT', 'The operation requires an absolute cwd and a tool');
  for (const [field, value] of Object.entries(input)) {
    if (['cwd', 'tool', 'mode'].includes(field) || FIELDS[operation].includes(field)) {
      if (typeof value !== 'string' || !value.includes('\0')) continue;
    }
    stop('INVALID_INPUT', `Invalid input field: ${field}`);
  }
  if (operation === 'pending-publication-check') {
    const { delivery, texts } = input;
    const object = (value) => value && typeof value === 'object' && !Array.isArray(value);
    const text = (value) => typeof value === 'string' && !value.includes('\0');
    if (
      !object(delivery) ||
      Object.keys(delivery).length !== 4 ||
      delivery.route !== 'pr' ||
      !text(delivery.branch) ||
      !text(delivery.target) ||
      !isOid(delivery.head) ||
      !object(texts) ||
      !Object.entries(texts).every(([field, value]) => {
        if (field === 'title' || field === 'body') return text(value);
        return ['commits', 'comments'].includes(field) && Array.isArray(value) && value.every(text);
      })
    )
      stop('INVALID_INPUT', 'Publication requires a pinned PR delivery and valid text surfaces');
  }
  if (input.number !== undefined && !isNumber(input.number))
    stop('INVALID_INPUT', 'number must be a positive, safe integer');
  if (
    input.planCwd !== undefined &&
    (typeof input.planCwd !== 'string' || !path.isAbsolute(input.planCwd))
  )
    stop('INVALID_INPUT', 'planCwd must be an absolute path');
  if (
    input.file !== undefined &&
    (typeof input.file !== 'string' || typeof input.artifactDir !== 'string')
  )
    stop('INVALID_INPUT', 'An approved plan requires file and artifactDir');
  if (
    ['pending-check', 'pending-merge'].includes(operation) &&
    input.key === undefined &&
    (!isNumber(input.number) ||
      !isOid(input.expectedHead) ||
      typeof input.expectedTarget !== 'string')
  )
    stop('INVALID_INPUT', 'PR authorization requires number, expectedHead and expectedTarget');
  if (
    operation === 'pending-merge' &&
    input.key === undefined &&
    !['merge', 'squash', 'rebase'].includes(input.mergeMethod)
  )
    stop('INVALID_INPUT', 'The merge method must be merge, squash or rebase');
  if (operation === 'pending-merge' && input.key !== undefined && !input.localMerge)
    stop('INVALID_INPUT', 'A keyed merge requires a guarded localMerge call');
  if (operation === 'replay' && input.key === undefined && !isNumber(input.number))
    stop('INVALID_INPUT', 'Replay requires the stored key or the pull request number');
  if (
    input.reconcileCommit !== undefined &&
    (input.cleanup !== true || input.key === undefined || !isOid(input.reconcileCommit))
  )
    stop('INVALID_INPUT', 'A reconciled commit requires a keyed cleanup replay and an exact OID');
}

function gitProof(deps) {
  const runner = originalObjectRunner(deps.runner);
  const gitContext = { runner, env: gitBaseEnv(deps.env) };
  const git = async (cwd, args, index) => {
    const run =
      index === undefined
        ? runner
        : originalObjectRunner((call) =>
            deps.runner({ ...call, env: { ...call.env, GIT_INDEX_FILE: index } }),
          );
    return run({ executable: 'git', cwd, args });
  };
  const checked = async (cwd, args, index) => {
    const result = await git(cwd, args, index);
    if (result?.status !== 0 || result.error || result.timedOut)
      stop('delivery-unverified', 'A Git repository observation failed');
    return String(result.stdout).trim();
  };
  const ref = async (cwd, name) => {
    const listing = await checked(cwd, [
      'for-each-ref',
      '--format=%(refname)%00%(objectname)%00%(symref)',
      '--',
      name,
    ]);
    const fields = listing
      .split('\n')
      .map((line) => line.split('\0'))
      .filter(([refName]) => refName === name);
    const [, oid, symref] = fields[0] ?? [];
    if (fields.length !== 1 || symref !== '' || !isOid(oid))
      stop('delivery-unverified', 'The exact local branch ref is absent, symbolic or unreadable');
    return oid;
  };
  const contains = async (cwd, base, candidate) => {
    await assertPinnedMergePair({ cwd, base, candidate }, deps);
    const result = await git(cwd, ['merge-base', '--is-ancestor', base, candidate]);
    if ([0, 1].includes(result?.status) && !result.error && !result.timedOut)
      return result.status === 0;
    stop('delivery-unverified', 'Original commit ancestry is unreadable');
  };
  return { runner, git, checked, ref, contains, common: (cwd) => commonDir(gitContext, cwd) };
}

function remoteIdentity(url) {
  const { host, slug } = parseRemoteLocation(url);
  return { host, slug: slug.toLowerCase(), identity: `${host}/${slug.toLowerCase()}` };
}

async function originOf(runtime, proof, required) {
  const result = await proof.git(runtime.root, ['remote', 'get-url', 'origin']);
  if (result?.status === 0 && !result.error && !result.timedOut) {
    try {
      return remoteIdentity(String(result.stdout).trim());
    } catch (error) {
      if (required) throw error;
    }
  }
  if (required) stop('delivery-unverified', 'A verified forge origin is required');
  return { identity: runtime.localRepository };
}

const branchRef = (branch) => `refs/heads/${branch}`;
const MERGED_EVENT_QUERY = `query($id: ID!) {
  node(id: $id) { ... on PullRequest {
    number merged mergeCommit { oid } headRefOid headRefName
    repository { nameWithOwner }
    timelineItems(first: 2, itemTypes: [MERGED_EVENT]) {
      pageInfo { hasNextPage }
      nodes { ... on MergedEvent { mergeRefName commit { oid } } }
    }
  } }
}`;

async function historicalMerge(current, origin, runner, cwd) {
  if (
    current.provider !== 'github' ||
    typeof current.nodeId !== 'string' ||
    !isOid(current.mergeOid)
  )
    stop('merge-target-unverified', 'The provider could not prove the target at merge time');
  const result = await runner({
    executable: 'gh',
    cwd,
    args: ['api', '--hostname', origin.host, 'graphql', '--input', '-'],
    stdin: JSON.stringify({ query: MERGED_EVENT_QUERY, variables: { id: current.nodeId } }),
  });
  let response;
  if (result?.status === 0 && !result.error && !result.timedOut) {
    try {
      response = JSON.parse(String(result.stdout));
    } catch {
      // A malformed response carries no evidence.
    }
  }
  const pr = response?.data?.node;
  const events = pr?.timelineItems;
  const event = events?.nodes?.[0];
  // GitHub's totalCount includes timeline events outside the requested itemTypes.
  if (
    response?.errors ||
    pr?.number !== current.number ||
    !same(pr?.repository?.nameWithOwner, origin.slug) ||
    pr?.merged !== true ||
    pr?.headRefOid !== current.head ||
    pr?.headRefName !== current.branch ||
    pr?.mergeCommit?.oid !== current.mergeOid ||
    events?.nodes?.length !== 1 ||
    events?.pageInfo?.hasNextPage !== false ||
    event?.commit?.oid !== current.mergeOid ||
    typeof event.mergeRefName !== 'string'
  )
    stop(
      'merge-target-unverified',
      'The historical PR merge event is absent, incomplete or inconsistent',
    );
  return event.mergeRefName.replace(/^refs\/heads\//, '');
}

function forgeAdapter(proof) {
  const runner = (call) => proof.runner({ ...call, timeoutMs: call.timeoutMs ?? 20_000 });
  const call = (operation, runtime, input, options = {}) =>
    remote(operation, { cwd: runtime.root, ...input }, { runner, ...options });

  async function read(runtime, number) {
    const origin = await originOf(runtime, proof, true);
    const result = await call('pr-read', runtime, {
      number,
      omitBody: true,
      deliveryIdentity: true,
    });
    const pr = result?.data?.result;
    const identity = pr?.deliveryIdentity;
    const state =
      identity?.merged === true && pr.state === 'closed'
        ? 'merged'
        : identity?.merged === false &&
            pr.mergedAt === undefined &&
            ['open', 'closed'].includes(pr.state)
          ? pr.state
          : null;
    const head = identity?.headSha;
    if (
      pr?.number !== number ||
      !same(pr?.repository, origin.slug) ||
      !same(identity?.baseRepository, origin.slug) ||
      !state ||
      typeof pr.head !== 'string' ||
      typeof pr.base !== 'string' ||
      !isOid(head)
    )
      stop('delivery-unverified', 'The forge did not verify the current PR identity');
    return {
      number,
      head,
      branch: pr.head,
      target: pr.base,
      state,
      repository: origin.identity,
      sameRepository: pr.sameRepository,
      provider: result.provider,
      nodeId: identity.nodeId,
      mergeOid: pr.mergeCommit,
      mergedAt: Date.parse(pr.mergedAt),
      route: 'pr',
    };
  }

  async function observe(runtime, { delivery, binding, number }) {
    const origin = await originOf(runtime, proof, true);
    if (origin.identity !== delivery.repository)
      stop('delivery-mismatch', 'The record belongs to a different forge repository');
    if (number === null) {
      const list = await call('pr-list', runtime, {
        head: `${origin.slug.split('/')[0]}:${delivery.branch}`,
        state: 'all',
        omitBody: true,
        limit: 100,
        maxPages: 2,
      });
      if (!list.ok || !Array.isArray(list.data?.result) || list.data.result.length >= 100)
        stop('delivery-unverified', 'Pull request discovery was incomplete');
      if (
        binding === null &&
        list.data.result.length === 0 &&
        list.data.sourceIdentityComplete === true
      )
        return { ...delivery, number: null, state: 'not-delivered' };
      const matches = list.data.result.filter(
        ({ head, sameRepository }) => head === delivery.branch && sameRepository === true,
      );
      if (matches.length === 0)
        stop('delivery-unverified', 'No proven PR binding exists for this source branch');
      if (matches.length !== 1 || !isNumber(matches[0].number))
        stop('delivery-conflict', 'Multiple pull requests use this recorded source');
      number = matches[0].number;
    }
    const current = await read(runtime, number);
    if (current.sameRepository !== true)
      stop('delivery-mismatch', 'The pull request source repository is foreign or unverified');
    const target =
      current.state === 'merged'
        ? await historicalMerge(current, origin, runner, runtime.root)
        : current.target;
    const containsDelivery =
      (await proof.contains(runtime.root, delivery.head, current.head)) &&
      (!binding || (await proof.contains(runtime.root, binding.head, current.head)));
    if (!containsDelivery)
      stop('delivery-lineage', 'The PR head lost the original delivered commit');
    return { ...current, target, containsDelivery };
  }

  return {
    read,
    observe,
    async merge(runtime, current, input) {
      const result = await call(
        'pr-merge',
        runtime,
        {
          number: current.number,
          payload: {
            method: input.mergeMethod,
            expectedHeadSha: current.head,
            expectedBaseRef: current.target,
            ...(input.mergeSubject === undefined ? {} : { subject: input.mergeSubject }),
          },
        },
        { apply: true },
      );
      if (!result.ok) stop(result.error.code, result.error.message, result.error.details);
      return { status: 'no-delta-merge', provider: result.provider, result: result.data.result };
    },
  };
}

async function changedPaths(proof, cwd, before, after) {
  const result = await proof.git(cwd, [
    'diff-tree',
    '--no-commit-id',
    '--no-renames',
    '--name-only',
    '-r',
    '-z',
    before,
    after,
    '--',
  ]);
  if (result?.status !== 0 || result.error || result.timedOut)
    stop('delivery-unverified', 'Git did not verify the changed paths');
  const names = String(result.stdout);
  if (names.includes('\uFFFD')) stop('delivery-unverified', 'Changed paths are not valid UTF-8');
  return names.split('\0').filter(Boolean);
}

async function inPlaceTree(cwd, proof, parent, ownedPaths) {
  const temporary = await mkdtemp(path.join(tmpdir(), 'effective-flow-in-place-'));
  const index = path.join(temporary, 'index');
  try {
    if (ownedPaths === undefined) {
      const actual = await proof.checked(cwd, ['rev-parse', '--git-path', 'index']);
      await copyFile(path.resolve(cwd, actual), index);
    } else {
      await proof.checked(cwd, ['-c', 'core.splitIndex=false', 'read-tree', parent], index);
      await proof.checked(
        cwd,
        ['--literal-pathspecs', '-c', 'core.splitIndex=false', 'add', '-A', '--', ...ownedPaths],
        index,
      );
    }
    return await proof.checked(cwd, ['-c', 'core.splitIndex=false', 'write-tree'], index);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

async function verifyCandidate(runtime, requested, proof, deps) {
  if (
    !requested ||
    typeof requested !== 'object' ||
    Array.isArray(requested) ||
    !['pr', 'local-merge', 'keep', 'in-place'].includes(requested.route) ||
    ![requested.branch, requested.target].every(
      (branch) => typeof branch === 'string' && branch !== '',
    )
  )
    stop('INVALID_INPUT', 'delivery requires route, branch and target');
  if (
    Object.keys(requested).some(
      (field) =>
        ![
          'route',
          'repository',
          'branch',
          'target',
          'head',
          'expectedOld',
          'ownedPaths',
          'expectedParent',
        ].includes(field),
    )
  )
    stop('INVALID_INPUT', 'delivery contains an unsupported field');
  for (const branch of [requested.branch, requested.target])
    await proof.checked(runtime.root, ['check-ref-format', branchRef(branch)]);
  const origin = await originOf(runtime, proof, requested.route === 'pr');
  if (requested.repository !== undefined && requested.repository !== origin.identity)
    stop('delivery-mismatch', 'The requested repository differs from the verified origin');
  const { ownedPaths: paths, expectedParent, ...identity } = requested;
  const delivery = { ...identity, repository: origin.identity };
  if (
    (paths !== undefined || expectedParent !== undefined) &&
    (delivery.route !== 'in-place' || paths === undefined || !isOid(expectedParent))
  )
    stop(
      'INVALID_INPUT',
      'ownedPaths and expectedParent are required together for in-place handback',
    );
  const head = await proof.ref(runtime.root, branchRef(delivery.branch));
  if (delivery.route === 'in-place') {
    if (delivery.head != null)
      stop(
        'delivery-unverified',
        'In-place recording requires delivery evidence before the commit',
      );
    const cwd = await realpath(
      await proof.checked(runtime.input.cwd, ['rev-parse', '--show-toplevel']),
    );
    const onParent = async () =>
      (await proof.checked(cwd, ['symbolic-ref', 'HEAD'])) === branchRef(delivery.branch) &&
      (await proof.checked(cwd, ['rev-parse', '--verify', 'HEAD'])) === head;
    if (
      delivery.target !== delivery.branch ||
      (expectedParent !== undefined && expectedParent !== head) ||
      !(await onParent())
    )
      stop('delivery-mismatch', 'The in-place commit requires the exact checked-out target branch');
    if (paths !== undefined && !validOwnedPaths(paths))
      stop('INVALID_INPUT', 'ownedPaths requires unique, literal repository-relative file paths');
    const ownedPaths = paths === undefined ? undefined : [...paths].sort();
    const tree = await inPlaceTree(cwd, proof, head, ownedPaths);
    if (
      ownedPaths &&
      JSON.stringify((await changedPaths(proof, cwd, head, tree)).sort()) !==
        JSON.stringify(ownedPaths)
    )
      stop('delivery-lineage', 'The snapshot must change exactly the owned file endpoints');
    if (!(await onParent()))
      stop('delivery-mismatch', 'The checkout moved while recording the in-place implementation');
    return { ...delivery, inPlace: { parent: head, tree, ...(ownedPaths && { ownedPaths }) } };
  }
  if (delivery.head !== head || !(await proof.contains(runtime.root, head, head)))
    stop('delivery-mismatch', 'The local source ref no longer holds the pinned candidate');
  if (delivery.route === 'local-merge') {
    const target = await proof.ref(runtime.root, branchRef(delivery.target));
    if (target !== delivery.expectedOld || !(await proof.contains(runtime.root, target, target)))
      stop('delivery-mismatch', 'The local target no longer holds the pinned expected old commit');
    const config = await resolveConfiguration(runtime.specInput, { ...deps, runner: proof.runner });
    const returnBranch = config.values?.['delivery.returnBranch']?.value;
    if (
      typeof returnBranch === 'string' &&
      returnBranch !== 'auto' &&
      returnBranch !== delivery.target &&
      runtime.input.tool !== 'deliver'
    )
      stop('unexpected-base', 'The local target differs from the explicit return branch');
  }
  return delivery;
}

async function reconcileLocal(runtime, delivery, target, candidate, proof) {
  const { root } = runtime;
  if (
    !['in-place', 'keep'].includes(delivery.route) ||
    !(await proof.contains(root, candidate, target))
  )
    stop('delivery-lineage', 'The reconciled commit is outside the recorded local target');
  const parents = (await proof.checked(root, ['show', '-s', '--format=%P', candidate])).split(' ');
  if (parents.length !== 1 || !isOid(parents[0]))
    stop('delivery-lineage', 'Manual reconciliation requires an exact single-parent commit');
  const before =
    delivery.inPlace?.parent ??
    (await proof.checked(root, ['merge-base', delivery.head, parents[0]]));
  const after = delivery.inPlace?.tree ?? delivery.head;
  if (!(await proof.contains(root, before, parents[0])))
    stop('delivery-lineage', 'The reconciled commit lost the original delivery baseline');
  // Every recorded path must change in the commit and match its recorded endpoint.
  const required = delivery.inPlace?.ownedPaths ?? (await changedPaths(proof, root, before, after));
  const changed = new Set(await changedPaths(proof, root, parents[0], candidate));
  const different = new Set(await changedPaths(proof, root, after, candidate));
  if (!required.length || required.some((name) => !changed.has(name) || different.has(name)))
    stop(
      'delivery-lineage',
      'The reconciled commit does not contain every recorded delivered endpoint',
    );
  return candidate;
}

async function observeLocal(
  runtime,
  { delivery, binding, mergeAttempt, reconcileCommit, mergeConfirmed },
  proof,
  inspect,
) {
  const origin = await originOf(runtime, proof, false);
  if (delivery.repository !== origin.identity)
    stop('delivery-mismatch', 'The local delivery repository changed');
  const identity = { ...delivery, number: null };
  const target = await proof.ref(runtime.root, branchRef(delivery.target));
  if (reconcileCommit !== undefined) {
    const candidate = await reconcileLocal(runtime, delivery, target, reconcileCommit, proof);
    return {
      ...identity,
      head: candidate,
      state: 'delivered',
      containsDelivery: true,
      mergeOid: candidate,
    };
  }
  if (delivery.route === 'in-place' && delivery.inPlace) {
    const { parent, tree } = delivery.inPlace;
    const candidate = binding?.head ?? target;
    if (candidate === parent) return { ...identity, state: 'not-delivered' };
    const shape = await proof.checked(runtime.root, ['show', '-s', '--format=%T %P', candidate]);
    if (shape === `${tree} ${parent}` && (await proof.contains(runtime.root, candidate, target)))
      return { ...identity, head: candidate, state: 'delivered', containsDelivery: true };
    stop('delivery-lineage', 'The in-place commit is not the verified staged tree and parent');
  }
  const candidate = mergeAttempt?.targetOid ?? delivery.head;
  const integrated = isOid(candidate) && (await proof.contains(runtime.root, candidate, target));
  if (mergeAttempt && !mergeConfirmed) {
    const outcome = integrated ? 'applied' : 'unchanged';
    const verified =
      (integrated || target === mergeAttempt.expectedOld) &&
      (await localCheckoutHolds(
        runtime.root,
        delivery,
        mergeAttempt,
        target,
        outcome,
        inspect,
        proof,
      ));
    if (!verified) return { ...identity, state: 'not-delivered' };
    if (!integrated) return { ...identity, state: 'not-delivered', noMutation: mergeAttempt.id };
  }
  if (integrated)
    return { ...identity, head: delivery.head, state: 'delivered', mergeOid: candidate };
  if (delivery.route === 'local-merge') return { ...identity, state: 'not-delivered' };
  const head = await proof.ref(runtime.root, branchRef(delivery.branch));
  if (!isOid(delivery.head) || !(await proof.contains(runtime.root, delivery.head, head)))
    stop('delivery-lineage', 'The kept branch no longer contains the recorded candidate');
  return { ...identity, head, state: 'open', containsDelivery: true };
}

async function localCheckoutHolds(root, delivery, attempt, target, outcome, inspect, proof) {
  const before = attempt.checkout;
  if (!before) return false;
  try {
    const onTarget = before.branch === delivery.target;
    const manifestApply = onTarget && outcome === 'applied' && attempt.operation === 'local-merge';
    const endpoints = before.alignment?.endpoints;
    if (manifestApply && !validOwnedPaths(endpoints)) return false;
    const after = await inspect({
      sourceRoot: before.root,
      runtimeStateRoot: root,
      localBranch: delivery.target,
      checkClean: onTarget && ((outcome === 'applied' && !manifestApply) || before.clean === true),
      ...(manifestApply ? { indexAlignment: { endpoints, targetOid: target } } : {}),
    });
    const sameCheckout =
      after.root === before.root &&
      after.branch === before.branch &&
      after.headOid === (onTarget ? target : before.headOid);
    if (!sameCheckout) return false;
    const indexHolds = manifestApply
      ? after.alignment?.aligned === true &&
        after.alignment.unrelated === before.alignment.unrelated
      : onTarget && outcome === 'applied'
        ? after.clean === true
        : after.index === before.index && (before.clean !== true || after.clean === true);
    return indexHolds && (await proof.ref(root, branchRef(delivery.target))) === target;
  } catch {
    return false;
  }
}

async function localArguments(input, delivery, root, proof) {
  const { operation, input: args } = input.localMerge ?? {};
  if (
    !['local-merge', 'local-merge-direct'].includes(operation) ||
    !args ||
    typeof args !== 'object' ||
    Array.isArray(args) ||
    args.runtimeStateRoot !== root ||
    args.localBranch !== delivery.target ||
    args.deliveryBranch !== delivery.branch ||
    args.expectedOid !== delivery.expectedOld ||
    !isOid(args.targetOid)
  )
    stop(
      'delivery-mismatch',
      'The local helper does not match the recorded target, source and old OID',
    );
  const tip =
    operation === 'local-merge-direct'
      ? args.deliveryTipOid
      : args.expectedParents === undefined
        ? args.targetOid
        : args.expectedParents?.[1];
  if (
    tip !== delivery.head ||
    (operation === 'local-merge' &&
      (typeof args.sourceRoot !== 'string' ||
        !path.isAbsolute(args.sourceRoot) ||
        (await proof.common(await realpath(args.sourceRoot))) !== (await proof.common(root))))
  )
    stop(
      'delivery-mismatch',
      'The guarded local helper must use the exact delivery tip and repository',
    );
  if (!(await proof.contains(root, tip, args.targetOid)))
    stop('delivery-lineage', 'The checked local candidate lost the recorded delivery');
  return { operation, args };
}

export async function executeHiddenDelivery(operation, input, deps, qualifySquash) {
  if (qualifySquash === undefined) validate(operation, input);
  const proof = gitProof(deps);
  const forge = forgeAdapter(proof);
  const localRunner = ({ timeout, ...call }) =>
    deps.runner({
      ...call,
      timeoutMs: timeout ?? call.timeoutMs ?? 30_000,
      stdoutBuffer: true,
    });
  const inspect = (args) => inspectLocalMergeCheckout(args, { runner: localRunner });
  const runLocal = ({ operation: helper, args }, apply) =>
    localDelivery(helper, args, {
      apply,
      includeManifestEndpoints: !apply,
      runner: localRunner,
      ledgerManifest: ({ runtimeStateRoot, recordId, sessionId }) =>
        ledgerBoundManifest(
          { cwd: runtimeStateRoot, executionRoot: runtimeStateRoot, recordId, sessionId },
          { runner: proof.runner, env: deps.env },
        ),
    });
  // The datastore calls observation only after resolving and validating the private runtime root.
  const adapters = {
    ...deps,
    runner: proof.runner,
    verifyCandidate: (runtime, delivery) => verifyCandidate(runtime, delivery, proof, deps),
    async verifyPublication(runtime, requested) {
      const delivery = await verifyCandidate(runtime, requested, proof, deps);
      const cwd = await realpath(runtime.input.cwd);
      if ((await originOf({ root: cwd }, proof, true)).identity !== delivery.repository)
        stop('delivery-mismatch', 'The execution checkout uses a different origin');
      for (const checkout of new Set([runtime.root, cwd])) {
        const urls = await proof.checked(checkout, [
          'remote',
          'get-url',
          '--push',
          '--all',
          'origin',
        ]);
        if (urls.split('\n').some((url) => remoteIdentity(url).identity !== delivery.repository))
          stop('delivery-mismatch', 'The push destination differs from the verified origin');
      }
      return delivery;
    },
    containsCandidate: (runtime, base, candidate) => proof.contains(runtime.root, base, candidate),
    observeDelivery: (evidence, runtime) =>
      evidence.delivery.route === 'pr'
        ? forge.observe(runtime, evidence)
        : observeLocal(runtime, evidence, proof, inspect),
    readPullRequest: forge.read,
    mergeNoDelta: (runtime, current) => forge.merge(runtime, current, input),
    async requireSquashReplay(runtime, record, attempt, observation) {
      const repository = attempt.delivery.repository;
      if (!repository.startsWith('github.com/')) return;
      if (!isNumber(observation?.number) || observation?.state !== 'merged')
        stop('delivery-unverified', 'The PR replay is missing its original merge observation');
      const store = await forgeAttemptStore(
        {
          cwd: runtime.input.cwd,
          runtimeRoot: runtime.root,
          repository,
          number: observation.number,
        },
        { runner: deps.runner },
      );
      const claim = (await store.list()).at(-1);
      if (!claim && attempt.forgeSquash !== true) return;
      if (
        claim?.status !== 'verified' ||
        claim.hiddenKey !== record.key ||
        claim.hiddenAttempt !== attempt.id ||
        claim.head !== observation.head ||
        claim.target !== observation.target ||
        claim.branch !== observation.branch ||
        claim.verdict?.resultOid !== observation.mergeOid
      )
        stop('delivery-unverified', 'Hidden replay requires the matching durable squash verdict');
      const cwd = runtime.input.cwd;
      const origin = await originOf({ root: cwd }, proof, false).catch(() => null);
      if (
        origin?.identity !== repository ||
        !(await forgeSquashResultReachable(
          { cwd, target: claim.target, resultOid: claim.verdict.resultOid },
          { runner: deps.runner },
        ))
      )
        stop('delivery-unverified', 'The original squash result is no longer proven reachable', {
          reason: 'result-reachability-unproven',
        });
      if (claim.replay) return;
      return () => store.completeReplay(claim, observation.mergeOid);
    },
    // Reads the same durable claim store as requireSquashReplay. Only a latest claim of this
    // record and attempt whose stored forge response is an explicit refusal qualifies.
    async forgeSquashRefused(runtime, record, attempt) {
      const repository = attempt.delivery.repository;
      const number = attempt.binding?.number;
      if (!repository.startsWith('github.com/') || !isNumber(number)) return false;
      const store = await forgeAttemptStore(
        { cwd: runtime.input.cwd, runtimeRoot: runtime.root, repository, number },
        { runner: deps.runner },
      );
      const claim = (await store.list()).at(-1);
      return (
        claim?.status === 'refused' &&
        claim.response?.status === 'refused' &&
        claim.hiddenKey === record.key &&
        claim.hiddenAttempt === attempt.id
      );
    },
    async qualifyDelivery({ delivery, runtimeRoot }) {
      if (delivery.route !== 'local-merge') return false;
      const call = await localArguments(input, delivery, runtimeRoot, proof);
      const preview = await runLocal(call, false);
      if (!preview.ok)
        stop(preview.error.code, preview.error.message, {
          ...preview.error.details,
          mutationMayHaveSucceeded: false,
        });
      if (preview.data.status === 'base-moved') return { stopped: preview.data };
      if (!['ready', 'already-integrated'].includes(preview.data.status))
        stop('merge-not-applied', 'The guarded local merge did not admit the candidate', {
          status: preview.data.status,
          mutationMayHaveSucceeded: false,
        });
      const sourceRoot = call.args.sourceRoot ?? runtimeRoot;
      const args = { sourceRoot, runtimeStateRoot: runtimeRoot, localBranch: delivery.target };
      const checkout = await inspect({
        ...args,
        checkClean: call.operation === 'local-merge-direct',
        ...(call.operation === 'local-merge'
          ? { indexAlignment: { endpoints: preview.data.manifestEndpoints } }
          : {}),
      });
      if ((await proof.ref(runtimeRoot, branchRef(delivery.target))) !== delivery.expectedOld) {
        const fresh = await runLocal(call, false);
        if (fresh.ok && fresh.data.status === 'base-moved') return { stopped: fresh.data };
        stop('delivery-mismatch', 'The target moved while recording checkout evidence');
      }
      return { targetOid: call.args.targetOid, operation: call.operation, checkout };
    },
    async mutateDelivery({ delivery, mergeAttempt, runtimeRoot }) {
      const call = await localArguments(input, delivery, runtimeRoot, proof);
      if (
        call.args.targetOid !== mergeAttempt.targetOid ||
        call.operation !== mergeAttempt.operation
      )
        stop('delivery-mismatch', 'The local candidate differs from the durable merge attempt');
      const result = await runLocal(call, true);
      if (result.ok && result.data.applied === true) return { mutation: 'confirmed' };
      const stopped = result.ok && result.data.status === 'base-moved' ? result.data : null;
      const refusal = result.error?.details?.mutationMayHaveSucceeded === false;
      if (stopped || refusal) {
        const target =
          stopped?.baseMoved?.currentBaseOid ??
          (isOid(result.error?.details?.actualOid)
            ? result.error.details.actualOid
            : mergeAttempt.expectedOld);
        if (
          await localCheckoutHolds(
            runtimeRoot,
            delivery,
            mergeAttempt,
            target,
            'unchanged',
            inspect,
            proof,
          )
        )
          return {
            mutation: 'none',
            ...(stopped ? { stopped } : { code: result.error.code, details: result.error.details }),
          };
        const details = stopped
          ? { status: stopped.status, baseMoved: stopped.baseMoved }
          : result.error.details;
        return { mutation: 'uncertain', code: result.error?.code, details };
      }
      if (!result.ok)
        return { mutation: 'uncertain', code: result.error?.code, details: result.error?.details };
      return result;
    },
  };
  if (qualifySquash)
    return processHiddenPullRequest(
      operation === 'forge-squash-precheck' ? 'precheck' : 'merge',
      input,
      adapters,
      qualifySquash,
    );
  switch (operation) {
    case 'pending-record':
      return recordHiddenDeltas(input, adapters);
    case 'pending-bind':
      return bindHiddenDeltas(input, adapters);
    case 'pending-list':
      return { records: await listHiddenDeltas(input, adapters) };
    case 'pending-publication-check':
      return checkHiddenPublication(input, adapters);
    case 'pending-unlock':
      return recoverHiddenDeltaLock(input, adapters);
    case 'discard':
      return cleanHiddenDeltas({ ...input, action: input.action ?? 'discard' }, adapters);
    case 'replay':
      if (input.cleanup === true)
        return cleanHiddenDeltas({ ...input, action: 'replay' }, adapters);
      break;
  }
  const action =
    operation === 'pending-check' ? 'precheck' : operation === 'pending-merge' ? 'merge' : 'replay';
  return input.key === undefined
    ? processHiddenPullRequest(action, input, adapters)
    : processHiddenDelivery(action, input, adapters);
}
