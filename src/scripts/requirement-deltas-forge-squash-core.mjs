// GitHub's direct squash admission and historical delivery proof. All Git mutations here
// populate the object database only. The merge request is the only forge write.
import { lstat } from 'node:fs/promises';
import { devNull } from 'node:os';
import path from 'node:path';
import { decodeCell, isSafeBaseRef, locateConfigurationAtCommit } from './config-resolve-core.mjs';
import { assertPinnedMergePair, originalObjectRunner } from './pr-delivery-git-core.mjs';
import * as deltas from './requirement-deltas-core.mjs';
import { parseRemoteLocation } from './remote-tracker-core.mjs';
import { mergeSubject } from './remote-tracker-shared-core.mjs';
import {
  classifySystemDir,
  commitReader,
  DEFAULT_SYSTEM_DIR,
  makeContext,
  resolveSystemLayout,
} from './system-state-core.mjs';
import { forgeAttemptStore, isForgeOid } from './requirement-deltas-forge-attempt-core.mjs';

export const FORGE_SQUASH_OPERATIONS = Object.freeze([
  'forge-squash-precheck',
  'forge-squash-merge',
  'forge-squash-verify',
]);

const OBSERVE_MERGED = `query($id: ID!) {
  node(id: $id) { ... on PullRequest {
    id number merged mergeCommit { oid } headRefOid headRefName
    repository { databaseId nameWithOwner }
    timelineItems(first: 2, itemTypes: [MERGED_EVENT]) {
      pageInfo { hasNextPage }
      nodes { ... on MergedEvent { mergeRefName commit { oid } } }
    }
  } }
}`;
const validNumber = (value) => Number.isSafeInteger(value) && value > 0;
const subjectPattern = /^[a-z][a-z0-9-]*(?:\([^()\r\n]+\))?!?: \S[^\r\n]*$/;
const validPath = (value) =>
  typeof value === 'string' &&
  value.isWellFormed() &&
  !/[\p{Cc}\p{Cf}\\]/u.test(value) &&
  !/^(?:[A-Za-z]:|:)/.test(value) &&
  (value === '.' || value.split('/').every((part) => part && part !== '.' && part !== '..'));

function badInput(message) {
  throw new deltas.RequirementDeltasError('INVALID_INPUT', message);
}

function validate(operation, input) {
  const verify = operation === 'forge-squash-verify';
  const fields = [
    'cwd',
    'runtimeRoot',
    'tool',
    'number',
    ...(verify ? [] : ['artifactDir', 'expectedHead', 'expectedTarget', 'mergeSubject', 'mode']),
  ];
  if (
    !input ||
    Array.isArray(input) ||
    typeof input !== 'object' ||
    Object.keys(input).some((key) => !fields.includes(key)) ||
    ![input.cwd, ...(input.runtimeRoot === undefined ? [] : [input.runtimeRoot])].every(
      (value) => typeof value === 'string' && path.isAbsolute(value) && !value.includes('\0'),
    ) ||
    input.tool !== 'merge-gate' ||
    !validNumber(input.number)
  )
    badInput(
      'Forge squash requires a merge-gate invocation with an absolute checkout and PR number',
    );
  if (
    !verify &&
    (!validPath(input.artifactDir) ||
      !isForgeOid(input.expectedHead) ||
      !isSafeBaseRef(input.expectedTarget) ||
      (input.mode !== undefined && (typeof input.mode !== 'string' || input.mode.includes('\0'))) ||
      (input.mergeSubject !== undefined &&
        (typeof input.mergeSubject !== 'string' || !subjectPattern.test(input.mergeSubject))) ||
      (operation === 'forge-squash-merge' && input.mergeSubject === undefined))
  )
    badInput(
      'Forge squash requires a plan directory, exact head and target, and a checked merge subject for submission',
    );
}

const bodyOf = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

function forgeClient(input, deps, origin) {
  const { host, slug } = origin;
  const endpoint = `repos/${slug}/pulls/${input.number}`;
  function api(args, payload) {
    return deps.runner({
      cwd: input.cwd,
      executable: 'gh',
      timeoutMs: 20_000,
      args: ['api', '--hostname', host, ...args],
      ...(payload === undefined ? {} : { stdin: JSON.stringify(payload) }),
    });
  }
  async function read() {
    const response = await api([endpoint]);
    if (response?.status !== 0 || response.error || response.timedOut) return null;
    const pr = bodyOf(String(response.stdout));
    const baseRepository = pr?.base?.repo;
    if (
      pr?.number !== input.number ||
      baseRepository?.full_name?.toLowerCase() !== slug ||
      !validNumber(baseRepository?.id) ||
      typeof pr.node_id !== 'string' ||
      pr.node_id === '' ||
      !['open', 'closed'].includes(pr.state) ||
      typeof pr.merged !== 'boolean' ||
      (pr.merged && pr.state !== 'closed')
    )
      return null;
    return {
      number: pr.number,
      nodeId: pr.node_id,
      repositoryId: baseRepository.id,
      sameRepository:
        pr.head?.repo?.id === baseRepository.id && pr.head?.repo?.full_name?.toLowerCase() === slug,
      head: pr.head?.sha,
      branch: pr.head?.ref,
      target: pr.base.ref,
      base: pr.base.sha,
      state: pr.state,
      merged: pr.merged,
      draft: pr.draft,
      mergeState: pr.mergeable_state,
      title: pr.title,
      resultOid: pr.merge_commit_sha,
    };
  }
  return {
    read,
    async merge(claim, subject) {
      const result = await api(['--include', '-X', 'PUT', `${endpoint}/merge`, '--input', '-'], {
        sha: claim.head,
        merge_method: 'squash',
        commit_title: mergeSubject({ subject }, 'squash'),
      });
      if (!result || result.error || result.timedOut || result.signal) return null;
      const raw = String(result.stdout);
      const divider = /\r?\n\r?\n/.exec(raw);
      const status = Number(/^HTTP\/\S+ (\d{3})(?: |\r?\n)/.exec(raw)?.[1]);
      if (!divider || !Number.isInteger(status)) return null;
      const body = bodyOf(raw.slice(divider.index + divider[0].length));
      if (result.status === 0 && status === 200 && body?.merged === true && isForgeOid(body.sha))
        return { status: 'acknowledged', resultOid: body.sha };
      // A transport failure, rate limit, malformed reply or server error is ambiguous. Only an
      // explicit API response for this request can reopen the PR mutation claim.
      if (
        [403, 405, 409, 422].includes(status) &&
        typeof body?.message === 'string' &&
        !/rate limit|abuse/i.test(body.message)
      )
        return { status: 'refused', httpStatus: status };
      return null;
    },
    async history(pr) {
      const response = await api(['graphql', '--input', '-'], {
        query: OBSERVE_MERGED,
        variables: { id: pr.nodeId },
      });
      if (response?.status !== 0 || response.error || response.timedOut) return null;
      const body = bodyOf(String(response.stdout));
      const node = body?.data?.node;
      const events = node?.timelineItems;
      const event = events?.nodes?.[0];
      if (
        body?.errors !== undefined ||
        node?.id !== pr.nodeId ||
        node.number !== pr.number ||
        node.repository?.nameWithOwner?.toLowerCase() !== slug ||
        node.repository?.databaseId !== pr.repositoryId ||
        node.merged !== true ||
        node.mergeCommit?.oid !== pr.resultOid ||
        events?.pageInfo?.hasNextPage !== false ||
        events?.nodes?.length !== 1 ||
        event?.commit?.oid !== pr.resultOid ||
        typeof event?.mergeRefName !== 'string'
      )
        return null;
      const target = event.mergeRefName.replace(/^refs\/heads\//, '');
      return isSafeBaseRef(target)
        ? { target, head: node.headRefOid, branch: node.headRefName }
        : null;
    },
  };
}

function gitClient(input, deps) {
  const { cwd } = input;
  const runner = originalObjectRunner(deps.runner);
  const git = (args, options = {}) => runner({ executable: 'git', cwd, args, ...options });
  const clean = (result) =>
    result?.status === 0 && !result.error && !result.timedOut && !result.signal;
  async function text(args, options) {
    const result = await git(args, options);
    if (!clean(result)) throw new Error('The original Git objects could not be read');
    return String(result.stdout).trim();
  }
  return {
    origin: () => text(['remote', 'get-url', 'origin']),
    async tip(branch) {
      const ref = `refs/heads/${branch}`;
      const line = await text(['ls-remote', '--exit-code', '--refs', 'origin', ref]);
      const [oid, name, extra] = line.split('\t');
      if (!isForgeOid(oid) || name !== ref || extra !== undefined)
        throw new Error('The exact forge target tip could not be read');
      return oid;
    },
    async require(...oids) {
      for (const oid of new Set(oids)) {
        const name = `${oid}^{commit}`;
        if (!clean(await git(['cat-file', '-e', name]))) {
          await text(
            [
              'fetch',
              '--quiet',
              '--no-tags',
              '--no-write-fetch-head',
              '--no-recurse-submodules',
              '--no-auto-maintenance',
              '--refmap=',
              'origin',
              oid,
            ],
            { timeoutMs: 60_000 },
          );
        }
      }
      await assertPinnedMergePair({ cwd, base: oids[0], candidate: oids.at(-1) }, deps);
    },
    async ancestor(base, candidate) {
      const result = await git(['merge-base', '--is-ancestor', base, candidate]);
      if (![0, 1].includes(result?.status) || result.error || result.timedOut || result.signal)
        throw new Error('Original commit ancestry could not be verified');
      return result.status === 0;
    },
    async tree(base, head) {
      await assertPinnedMergePair({ cwd, base, candidate: head }, deps);
      // A configured custom driver can execute a command during the merge. Refuse such a
      // repository instead of simulating a different GitHub result with its local drivers.
      const drivers = await git(['config', '--get-regexp', '^merge\\..*\\.driver$']);
      if (drivers?.status !== 1 || drivers.error || drivers.timedOut)
        return { status: 'blocked', reason: 'custom-merge-driver' };
      const localAttributes = await text([
        'rev-parse',
        '--path-format=absolute',
        '--git-path',
        'info/attributes',
      ]);
      const info = await lstat(localAttributes).catch((error) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (info) return { status: 'blocked', reason: 'local-merge-attributes' };
      const result = await git(
        [
          '-c',
          `core.attributesFile=${devNull}`,
          '-c',
          'merge.renormalize=false',
          '-c',
          'merge.default=text',
          'merge-tree',
          '--write-tree',
          '-z',
          '--name-only',
          '--no-messages',
          base,
          head,
        ],
        { timeoutMs: 60_000, processGroup: true },
      );
      if (
        result?.status === 1 &&
        !result.error &&
        !result.timedOut &&
        isForgeOid(String(result.stdout).split('\0', 1)[0])
      )
        return { status: 'blocked', reason: 'integration-conflict' };
      const oid = String(result?.stdout).replace(/\0$/, '');
      if (!clean(result) || !isForgeOid(oid))
        return { status: 'blocked', reason: 'integration-tree-unreadable' };
      return { status: 'clean', oid };
    },
    commit: (base, head, tree) =>
      text(['hash-object', '-t', 'commit', '-w', '--stdin'], {
        stdin: `tree ${tree}\nparent ${base}\nparent ${head}\nauthor Effective Flow <local@invalid> 0 +0000\ncommitter Effective Flow <local@invalid> 0 +0000\n\nProspective GitHub squash\n`,
      }),
    async result(oid) {
      const output = await text(['cat-file', 'commit', oid]);
      const headers = output.split('\n\n', 1)[0].split('\n');
      const tree = headers[0]?.replace(/^tree /, '');
      const parents = headers
        .filter((line) => line.startsWith('parent '))
        .map((line) => line.slice(7));
      if (!isForgeOid(tree) || !parents.every(isForgeOid))
        throw new Error('The original squash commit is unreadable');
      return { tree, parents };
    },
  };
}

async function resultReachable(git, target, resultOid) {
  const tip = await git.tip(target);
  await git.require(resultOid, tip);
  return git.ancestor(resultOid, tip);
}

export async function forgeSquashResultReachable({ cwd, target, resultOid }, { runner }) {
  if (!isSafeBaseRef(target) || !isForgeOid(resultOid)) return false;
  try {
    return await resultReachable(gitClient({ cwd }, { runner }), target, resultOid);
  } catch {
    return false;
  }
}

async function trackedSystemAbsent(cwd, commits, deps) {
  const pinned = { ...deps, runner: originalObjectRunner(deps.runner) };
  const context = makeContext(pinned);
  for (const commit of commits) {
    const config = await locateConfigurationAtCommit({ root: cwd, commit }, pinned);
    if (config.state === 'unprovable') return false;
    const rows = config.rows?.filter(({ key }) => key === 'system.dir') ?? [];
    if (rows.length > 1 || (rows.length === 1 && typeof rows[0].raw !== 'string')) return false;
    const { relative } = classifySystemDir(
      rows.length ? decodeCell(rows[0].raw).value : DEFAULT_SYSTEM_DIR,
    );
    if (!relative) return false;
    const reader = commitReader(context, cwd, commit);
    let name = '';
    for (const part of relative.split('/')) {
      name = path.posix.join(name, part);
      const entry = await reader.entry(name);
      if (entry === null) break;
      if (entry.kind !== 'tree' || name === relative) return false;
    }
  }
  return true;
}

const blocked = (reason, extra = {}) => ({ status: 'blocked', reason, ...extra });
const evidence = ({ status, target, head, base, verdict, response, generation }) => ({
  status,
  expectedTarget: target,
  expectedHead: head,
  checkedTarget: base,
  actualTarget: verdict?.actualTarget ?? null,
  resultOid: verdict?.resultOid ?? response?.resultOid ?? null,
  parent: verdict?.parent ?? null,
  reason: verdict?.reason ?? null,
  failures: verdict?.failures ?? [],
  changes: verdict?.changes ?? [],
  attempt: generation,
});

function matchOpen(pr, input) {
  return (
    pr?.sameRepository === true &&
    pr.state === 'open' &&
    pr.merged === false &&
    pr.head === input.expectedHead &&
    pr.target === input.expectedTarget &&
    isSafeBaseRef(pr.branch)
  );
}

const defaultVerdict = () => ({
  status: 'unverified',
  actualTarget: null,
  resultOid: null,
  parent: null,
  reason: null,
  failures: [],
  changes: [],
});

async function currentVerdict(claim, cwd, deps) {
  const observed = evidence(claim);
  if (
    claim.status === 'verified' &&
    !(await forgeSquashResultReachable(
      { cwd, target: claim.target, resultOid: claim.verdict.resultOid },
      deps,
    ))
  )
    return { ...observed, status: 'unverified', reason: 'result-reachability-unproven' };
  return observed;
}

async function verifyAttempt({ input, deps, store, forge, git, claim }) {
  if (!claim) return { status: 'absent' };
  if (claim.status === 'verified') return currentVerdict(claim, input.cwd, deps);
  if (['wrong-target', 'mismatch', 'refused'].includes(claim.status))
    return claim.status === 'refused'
      ? {
          ...evidence(claim),
          status: 'unresolved',
          reason: 'authoritative-refusal',
          retryAllowed: true,
        }
      : evidence(claim);
  const pr = await forge.read().catch(() => null);
  if (
    !pr ||
    pr.nodeId !== claim.nodeId ||
    pr.repositoryId !== claim.repositoryId ||
    !pr.merged ||
    !isForgeOid(pr.resultOid)
  ) {
    if (claim.response?.status !== 'acknowledged') return evidence(claim);
    return { ...evidence(claim), status: 'unverified', reason: 'merged-pr-evidence-unavailable' };
  }
  const verdict = { ...defaultVerdict(), resultOid: pr.resultOid };
  const publish = async () => {
    await store.verdict(claim, verdict);
    const latest = (await store.list()).at(-1);
    return verdict.status === 'verified' && latest.verdict?.resultOid === verdict.resultOid
      ? evidence(latest)
      : currentVerdict(latest, input.cwd, deps);
  };
  if (claim.response?.status === 'acknowledged' && claim.response.resultOid !== pr.resultOid) {
    verdict.reason = 'contradictory-merge-result';
    return publish();
  }
  const history = await forge.history(pr).catch(() => null);
  if (!history) {
    verdict.reason = 'historical-merge-event-unavailable';
    return publish();
  }
  verdict.actualTarget = history.target;
  const acknowledged =
    claim.response?.status === 'acknowledged' &&
    pr.sameRepository &&
    pr.head === claim.head &&
    pr.branch === claim.branch &&
    history.head === claim.head &&
    history.branch === claim.branch;
  if (history.target !== claim.target) {
    verdict.status = acknowledged ? 'wrong-target' : 'unverified';
    verdict.reason = acknowledged
      ? 'different-historical-target'
      : 'different-historical-target-head-or-method-unverified';
    return publish();
  }
  if (!acknowledged) {
    verdict.reason = 'head-or-method-unverified';
    return publish();
  }
  try {
    if (!(await resultReachable(git, claim.target, pr.resultOid))) {
      verdict.reason = 'result-not-reachable';
      return publish();
    }
    const result = await git.result(pr.resultOid);
    const parent = result.parents[0];
    if (result.parents.length !== 1) {
      verdict.reason = 'unexpected-result-parents';
      return publish();
    }
    await git.require(parent, claim.head);
    if (!(await git.ancestor(claim.base, parent))) {
      verdict.reason = 'historical-parent-unrelated';
      return publish();
    }
    verdict.parent = parent;
    const rebuilt = await git.tree(parent, claim.head);
    if (rebuilt.status !== 'clean' || rebuilt.oid !== result.tree) {
      verdict.reason = 'historical-tree-not-corroborated';
      return publish();
    }
    if (claim.hiddenKey !== null) {
      if (!(await trackedSystemAbsent(input.cwd, [parent, pr.resultOid], deps))) {
        verdict.reason = 'tracked-system-state-unproven';
        return publish();
      }
    } else {
      const check = await (deps.checkForgeSquashIntegration ?? deltas.checkForgeSquashIntegration)(
        {
          cwd: input.cwd,
          runtimeRoot: input.runtimeRoot,
          artifactDir: claim.artifactDir,
          base: parent,
          candidate: pr.resultOid,
          head: claim.head,
          pullRequest: claim.number,
          approvedPlans: claim.plans,
        },
        deps,
      );
      verdict.failures = check.failures ?? [];
      verdict.changes = check.changes ?? [];
      const expectedAffected = claim.plans.length > 0;
      if (check.passed !== true || check.affected !== expectedAffected) {
        const unreadable = verdict.failures.some(({ code }) => /unreadable|unproven/.test(code));
        verdict.status = unreadable || verdict.failures.length === 0 ? 'unverified' : 'mismatch';
        verdict.reason = unreadable ? 'historical-deltas-unreadable' : 'historical-deltas-differ';
        return publish();
      }
    }
    verdict.status = 'verified';
    return publish();
  } catch {
    verdict.reason = 'historical-git-evidence-unavailable';
    verdict.status = 'unverified';
    return publish();
  }
}

export async function executeForgeSquash(operation, input, deps) {
  validate(operation, input);
  const git = gitClient(input, deps);
  const origin = await git.origin();
  let location;
  try {
    location = parseRemoteLocation(origin);
  } catch {
    // A local mirror or an unrecognizable URL supplies no qualified provider identity.
    location = null;
  }
  const host = location?.host;
  const slug = location?.slug.toLowerCase();
  // GitHub.com is the first qualified provider. Enterprise hosts need their own integration proof.
  if (host !== 'github.com' || !/^[a-z0-9._-]+\/[a-z0-9._-]+$/.test(slug))
    return operation === 'forge-squash-verify'
      ? { status: 'unresolved', reason: 'unsupported-provider' }
      : blocked('unsupported-provider');
  const repository = `${host}/${slug}`;
  const store = await forgeAttemptStore({ ...input, repository }, deps);
  const forge = forgeClient(input, deps, { host, slug });
  const previous = (await store.list()).at(-1);
  const verify = () => verifyAttempt({ input, deps, store, forge, git, claim: previous });
  if (operation === 'forge-squash-verify') return verify();
  if (previous && previous.status !== 'refused') return verify();

  const mutation = operation === 'forge-squash-merge';
  if (mutation) mergeSubject({ subject: input.mergeSubject }, 'squash');
  const qualify = async (hidden = null) => {
    const pr = await forge.read();
    if (!matchOpen(pr, input) || (hidden && pr.branch !== hidden.branch))
      return blocked('pull-request-changed');

    async function checkAt(base) {
      await git.require(base, pr.head);
      const tree = await git.tree(base, pr.head);
      if (tree.status !== 'clean') return tree;
      const candidate = await git.commit(base, pr.head, tree.oid);
      if (!isForgeOid(candidate)) return blocked('integration-tree-unreadable');
      if (hidden && !(await trackedSystemAbsent(input.cwd, [base, pr.head, candidate], deps)))
        return blocked('tracked-system-state-unproven');
      const check = hidden
        ? { passed: true, affected: true, plans: [hidden.plan] }
        : await (deps.checkForgeSquashIntegration ?? deltas.checkForgeSquashIntegration)(
            {
              cwd: input.cwd,
              runtimeRoot: input.runtimeRoot,
              artifactDir: input.artifactDir,
              base,
              candidate,
              head: pr.head,
              pullRequest: pr.number,
              expectedTarget: pr.target,
            },
            deps,
          );
      const hasPlans = check.plans?.length > 0;
      if (check.passed !== true || !Array.isArray(check.plans) || check.affected !== hasPlans) {
        return blocked('prospective-deltas', check);
      }
      if (!hasPlans && check.forgeSystemState !== 'present') {
        return blocked('no-delta-squash-not-qualified', check);
      }
      return { status: 'qualified', base, candidate, plans: check.plans };
    }

    let checked = await checkAt(await git.tip(pr.target));
    if (checked.status !== 'qualified') return checked;
    if (!mutation)
      return {
        status: checked.status,
        base: checked.base,
        candidate: checked.candidate,
        expectedHead: pr.head,
        expectedTarget: pr.target,
        ...(hidden ? {} : { plans: checked.plans }),
      };

    // The last PR read rechecks retargeting and merge state. A behind head by itself does not
    // prove strict branch policy. The direct merge endpoint enforces the actual branch rules.
    // Recheck one advance internally, without repeatedly waiting for a quiet target.
    const latest = await forge.read();
    if (
      !matchOpen(latest, input) ||
      latest.branch !== pr.branch ||
      latest.nodeId !== pr.nodeId ||
      latest.repositoryId !== pr.repositoryId
    )
      return blocked('pull-request-changed');
    if (
      latest.draft !== false ||
      latest.title !== input.mergeSubject ||
      !['behind', 'clean', 'has_hooks', 'unstable'].includes(latest.mergeState)
    )
      return blocked('forge-policy', { mergeState: latest.mergeState ?? null });
    const finalBase = await git.tip(latest.target);
    if (finalBase !== checked.base) {
      checked = await checkAt(finalBase);
      if (checked.status !== 'qualified') return checked;
    }

    const claim = {
      schema: 1,
      provider: 'github',
      method: 'squash',
      repository,
      repositoryId: pr.repositoryId,
      nodeId: pr.nodeId,
      number: pr.number,
      generation: (previous?.generation ?? 0) + 1,
      branch: pr.branch,
      target: pr.target,
      head: pr.head,
      base: checked.base,
      candidate: checked.candidate,
      artifactDir: input.artifactDir,
      plans: checked.plans.map(({ original, file, digest, ids }) => ({
        original,
        file,
        digest,
        ids,
      })),
      hiddenKey: hidden?.key ?? null,
      hiddenAttempt: hidden?.attemptId ?? null,
    };
    // Persist the claim before submission. The server independently guards the head and enforces
    // branch rules, including a required update or merge queue.
    if (!(await store.claim(claim))) return { status: 'unresolved', reason: 'concurrent-attempt' };
    await hidden?.claimHidden();
    let response;
    try {
      response = await forge.merge(claim, input.mergeSubject);
    } catch {
      return { status: 'unresolved', reason: 'merge-response-unavailable' };
    }
    if (!response) return { status: 'unresolved', reason: 'merge-response-unavailable' };
    await store.response(claim, response);
    return response.status === 'refused'
      ? blocked('forge-policy', {
          httpStatus: response.httpStatus,
          mergeState: latest.mergeState,
          mutationMayHaveSucceeded: false,
        })
      : { status: 'acknowledged', resultOid: response.resultOid, attempt: claim.generation };
  };

  const resolver = deps.resolveForgeSquashLayout ?? resolveSystemLayout;
  const { layout, stop } = await resolver(makeContext(deps), {
    cwd: input.cwd,
    tool: input.tool,
    mode: input.mode,
    oid: null,
  });
  if (stop || !layout) return blocked('layout-unproven');
  if (layout.hidden !== true) return qualify();
  if (typeof deps.authorizeHiddenSquash !== 'function')
    return blocked('hidden-qualification-unavailable');
  try {
    return await deps.authorizeHiddenSquash(input, mutation, qualify);
  } catch (error) {
    if (error?.name !== 'HiddenRequirementDeltasError') throw error;
    return blocked(error.code);
  }
}
