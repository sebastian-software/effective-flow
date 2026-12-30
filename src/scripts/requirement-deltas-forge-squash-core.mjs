// The qualified forge squash route: provider-neutral admission, the guarded attempt claim, and
// verification of the merged result. Provider specifics live in one adapter per tracker provider:
// GitHub (`-github-core.mjs`, historical target proof) and Gitea (`-forgejo-core.mjs`, reachability
// evidence, no-delta batches only). All Git mutations here populate the object database only. The
// merge request is the only forge write.
import { lstat } from 'node:fs/promises';
import { devNull } from 'node:os';
import path from 'node:path';
import { decodeCell, isSafeBaseRef, locateConfigurationAtCommit } from './config-resolve-core.mjs';
import { assertPinnedMergePair, originalObjectRunner } from './pr-delivery-git-core.mjs';
import * as deltas from './requirement-deltas-core.mjs';
import { affectedHeadPlans } from './requirement-deltas-merge-core.mjs';
import { parseRemoteLocation, resolveOriginRepository } from './remote-tracker-core.mjs';
import { mergeSubject } from './remote-tracker-shared-core.mjs';
import {
  classifySystemDir,
  commitReader,
  DEFAULT_SYSTEM_DIR,
  makeContext,
  resolveSystemLayout,
} from './system-state-core.mjs';
import { forgeAttemptStore, isForgeOid } from './requirement-deltas-forge-attempt-core.mjs';
import { githubForgeAdapter } from './requirement-deltas-forge-squash-github-core.mjs';
import { giteaForgeAdapter } from './requirement-deltas-forge-squash-forgejo-core.mjs';

export const FORGE_SQUASH_OPERATIONS = Object.freeze([
  'forge-squash-precheck',
  'forge-squash-merge',
  'forge-squash-verify',
  'forge-squash-eligibility',
]);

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
  const eligibility = operation === 'forge-squash-eligibility';
  const verify = operation === 'forge-squash-verify' || eligibility;
  const fields = [
    'cwd',
    ...(eligibility ? [] : ['runtimeRoot']),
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
    objectFormat: () => text(['rev-parse', '--show-object-format']),
    // The branch `refs/remotes/origin/HEAD` points at, or null when it is unset or unreadable.
    async originHead() {
      const result = await git(['symbolic-ref', '-q', 'refs/remotes/origin/HEAD']);
      const ref = clean(result) ? String(result.stdout).trim() : '';
      return ref.startsWith('refs/remotes/origin/') ? ref.slice(20) || null : null;
    },
    // `accept` widens the object-name check only for the read-only eligibility probe, which must
    // read a SHA-256 tip to tell `not-needed` from `object-format-unsupported`.
    async tip(branch, accept = isForgeOid) {
      const ref = `refs/heads/${branch}`;
      const line = await text(['ls-remote', '--exit-code', '--refs', 'origin', ref]);
      const [oid, name, extra] = line.split('\t');
      if (!accept(oid) || name !== ref || extra !== undefined)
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
      const divider = output.indexOf('\n\n');
      const subject = divider === -1 ? null : output.slice(divider + 2).split('\n', 1)[0];
      return { tree, parents, subject };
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
// Schema-2 evidence names its target-evidence kind; a schema-1 verdict implies `historical`.
const evidence = ({ schema, status, target, head, base, verdict, response, generation }) => ({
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
  ...(schema === 2 ? { targetEvidence: 'reachability' } : {}),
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

// Schema-2 verification without a historical target event. `verified` needs every proof below:
// the same merged PR on the claimed target and branch, a single-parent result reachable from the
// fresh claimed target tip, a tree rebuilt from that parent plus the claimed head, the checked
// subject, and no requirement delta from parent to result. A moved reread head alone is no
// mismatch: a push after a correct merge moves it, and the rebuild proves which head was merged.
async function verifyReachability({ input, deps, store, forge, git, claim }) {
  const pr = await forge.read().catch(() => null);
  if (
    !pr ||
    pr.identity !== claim.pullRequestId ||
    pr.repositoryId !== claim.repositoryId ||
    pr.number !== claim.number ||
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
  if (claim.response?.resultOid != null && claim.response.resultOid !== pr.resultOid) {
    verdict.reason = 'contradictory-merge-result';
    return publish();
  }
  if (!pr.sameRepository || pr.target !== claim.target || pr.branch !== claim.branch) {
    verdict.reason = 'merged-pr-target-or-branch-differs';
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
      verdict.reason = 'result-parent-unrelated';
      return publish();
    }
    verdict.parent = parent;
    const rebuilt = await git.tree(parent, claim.head);
    if (rebuilt.status !== 'clean' || rebuilt.oid !== result.tree) {
      verdict.reason = 'result-tree-not-corroborated';
      return publish();
    }
    if (result.subject !== claim.subject) {
      verdict.status = 'mismatch';
      verdict.reason = 'result-subject-differs';
      verdict.failures = [
        { code: 'result-subject-differs', expected: claim.subject, actual: result.subject },
      ];
      return publish();
    }
    const check = await (deps.checkForgeSquashIntegration ?? deltas.checkForgeSquashIntegration)(
      {
        cwd: input.cwd,
        runtimeRoot: input.runtimeRoot,
        artifactDir: claim.artifactDir,
        base: parent,
        candidate: pr.resultOid,
        head: claim.head,
        pullRequest: claim.number,
        approvedPlans: [],
      },
      deps,
    );
    verdict.failures = check.failures ?? [];
    verdict.changes = check.changes ?? [];
    if (check.passed !== true || check.affected !== false) {
      const unreadable = verdict.failures.some(({ code }) => /unreadable|unproven/.test(code));
      verdict.status = unreadable || verdict.failures.length === 0 ? 'unverified' : 'mismatch';
      verdict.reason = unreadable ? 'result-deltas-unreadable' : 'result-deltas-differ';
      return publish();
    }
    verdict.status = 'verified';
    return publish();
  } catch {
    verdict.reason = 'result-git-evidence-unavailable';
    verdict.status = 'unverified';
    return publish();
  }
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
  if (claim.schema === 2) return verifyReachability({ input, deps, store, forge, git, claim });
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
      if (
        check.passed !== true ||
        check.authority !== undefined ||
        check.affected !== expectedAffected
      ) {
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

// The adapter of the origin, chosen from the tracker's own provider resolution, or the reason none
// qualifies. GitHub qualifies only on `github.com` (an Enterprise host needs its own integration
// proof); the tracker provider `forgejo` selects the Gitea adapter, whose server version is judged
// separately. The store key is the origin `host/slug`, so an origin it cannot represent, such as a
// forge served under a sub-path, is `origin-unsupported`.
async function selectForge(input, deps, origin) {
  let location;
  try {
    location = parseRemoteLocation(origin);
  } catch {
    // A local mirror or an unrecognizable URL supplies no qualified provider identity.
    return { reason: 'origin-unsupported' };
  }
  const host = location.host;
  const slug = location.slug.toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(host) || !/^[a-z0-9._-]+\/[a-z0-9._-]+$/.test(slug))
    return { reason: 'origin-unsupported' };
  let repository;
  try {
    repository = await resolveOriginRepository(origin, deps.runner);
  } catch {
    return { reason: 'provider-unsupported' };
  }
  const forgeOrigin = { host, slug, repository };
  if (repository.provider === 'github' && host === 'github.com')
    return { repository: `${host}/${slug}`, forge: githubForgeAdapter(input, deps, forgeOrigin) };
  if (repository.provider === 'forgejo')
    return { repository: `${host}/${slug}`, forge: giteaForgeAdapter(input, deps, forgeOrigin) };
  return { reason: 'provider-unsupported' };
}

// The configured merge method; an unset key is the documented default `squash`. A resolver that
// supplies no configuration (an injected layout proof) leaves the default in force.
function configuredMergeMethod(config) {
  const entry = config?.values?.['delivery.mergeMethod'];
  if (entry === undefined) return 'squash';
  return entry.state === 'set' ? entry.value : null;
}

function unproven(reason, message) {
  throw new deltas.RequirementDeltasError('ELIGIBILITY_UNPROVEN', message, { reason });
}

const isSha256Oid = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

// Whether the head provably brings an archived delta plan the target tip lacks. Only that positive
// proof counts: an unusable head or plan directory and every error, the fetch included, is `false`.
async function bringsDeltaPlans({ cwd, tip, head, config }, deps, git) {
  const entry = config?.values?.['plan.dir'];
  const artifactDir = entry === undefined || entry.state === 'unset' ? 'docs/plan' : entry.value;
  // The adapter returns the head unvalidated, and it becomes a `git fetch` argument.
  if (!isForgeOid(head) || !validPath(artifactDir)) return false;
  try {
    await git.require(tip, head);
    return (await affectedHeadPlans({ cwd, target: tip, head, artifactDir }, deps)).length > 0;
  } catch {
    return false;
  }
}

// Read-only Phase 0 eligibility of the qualified forge squash route. It claims nothing and writes
// no attempt or state file; condition 13 and `forge-squash-precheck` stay authoritative.
// Outside hidden mode, an adapter without historical target proof (schema 2) first answers
// `unsupported` for a head that brings affected delta plans, whatever the System-State, merge
// method or server version; an inconclusive check changes nothing. GitHub's head is never read.
// `not-needed`: no tracked System-State at the freshly read target tip, for every provider and
// merge method. `qualified`: squash on GitHub or on Gitea 1.16 or later. Otherwise `unsupported`
// with its reason. A failed version read, target read or System-State proof is a failed call,
// from which the caller draws no early verdict.
async function eligibility(input, deps, git) {
  const unsupported = (reason) => ({ status: 'unsupported', reason });
  const resolver = deps.resolveForgeSquashLayout ?? resolveSystemLayout;
  const context = makeContext(deps);
  const { config, layout, stop } = await resolver(context, {
    cwd: input.cwd,
    tool: input.tool,
    oid: null,
  });
  if (stop || !layout) unproven('layout-unproven', 'The System-State layout could not be resolved');
  const selected = await selectForge(input, deps, await git.origin());
  // The PR's own target where the adapter reads it, otherwise the configured delivery base, and
  // with none configured the origin's default branch.
  let target;
  let pr = null;
  if (selected.forge) {
    pr = await selected.forge.read().catch(() => null);
    target = pr?.target;
  } else {
    const base = config?.values?.['delivery.baseBranch'];
    if (base?.state === 'set') target = String(base.value).replace(/^origin\//, '');
    else if (base === undefined || base.state === 'unset') target = await git.originHead();
  }
  if (!isSafeBaseRef(target)) unproven('target-unresolved', 'The merge target could not be read');
  const format = await git.objectFormat();
  if (!['sha1', 'sha256'].includes(format))
    unproven('object-format-unreadable', 'The repository object format could not be read');
  let state;
  let tip;
  try {
    tip = await git.tip(target, format === 'sha256' ? isSha256Oid : isForgeOid);
    await git.require(tip);
    if (layout.hidden === true) {
      state = (await trackedSystemAbsent(input.cwd, [tip], deps)) ? 'absent' : 'unproven';
    } else {
      const atTip = await resolver(context, {
        cwd: input.cwd,
        tool: input.tool,
        oid: tip,
        oidField: 'oid',
      });
      state =
        atTip.stop === null &&
        atTip.layout?.commit === tip &&
        atTip.layout.hidden !== true &&
        typeof atTip.layout.present === 'boolean'
          ? atTip.layout.present
            ? 'present'
            : 'absent'
          : 'unproven';
    }
  } catch {
    unproven('target-unreadable', 'The freshly fetched target tip could not be read');
  }
  if (state === 'unproven')
    unproven('system-state-unproven', 'System-State at the target tip is unproven');
  if (
    selected.forge?.schema === 2 &&
    layout.hidden !== true &&
    format === 'sha1' &&
    (await bringsDeltaPlans({ cwd: input.cwd, tip, head: pr?.head, config }, deps, git))
  )
    return unsupported('affected-deltas-unqualified-provider');
  if (state === 'absent') return { status: 'not-needed' };
  if (format === 'sha256') return unsupported('object-format-unsupported');
  if (selected.reason) return unsupported(selected.reason);
  if (configuredMergeMethod(config) !== 'squash') return unsupported('merge-method-unsupported');
  const { forge } = selected;
  if (forge.schema !== 2) return { status: 'qualified', provider: forge.provider };
  const version = await forge.version();
  if (version.status === 'version-unreadable')
    unproven('version-unreadable', 'The forge server version could not be read');
  if (version.status !== 'gitea') return unsupported(version.status);
  return {
    status: 'qualified',
    provider: forge.provider,
    flavor: 'gitea',
    version: version.version,
  };
}

// The one builder and check of the prospective squash result of `pr` on `base`. It writes only
// unreferenced Git objects. Returns `checked` with the shared checker's result, or `blocked`.
async function prospectiveResult({ input, deps, git, pr, base, hidden, confirmationEvidence }) {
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
          ...(confirmationEvidence === undefined ? {} : { confirmationEvidence }),
        },
        deps,
      );
  return { status: 'checked', base, candidate, check };
}

// Read-only check of the prospective result for `concept-delivery.mjs confirmation-view`: the input
// of `forge-squash-precheck`, judged without a stored confirmation. `unsupported` names why no
// verified route would merge this pull request; no attempt is read or claimed.
export async function prospectiveSquashCheck(input, deps) {
  validate('forge-squash-precheck', input);
  const git = gitClient(input, deps);
  const unsupported = (reason) => ({ status: 'unsupported', reason });
  const selected = await selectForge(input, deps, await git.origin());
  if (selected.reason) return unsupported(selected.reason);
  if (selected.forge.schema !== 1) return unsupported('affected-deltas-unqualified-provider');
  const resolver = deps.resolveForgeSquashLayout ?? resolveSystemLayout;
  const { config, layout, stop } = await resolver(makeContext(deps), {
    cwd: input.cwd,
    tool: input.tool,
    mode: input.mode,
    oid: null,
  });
  if (stop || !layout) return blocked('layout-unproven');
  if (layout.hidden === true) return unsupported('hidden-mode');
  if (configuredMergeMethod(config) !== 'squash') return unsupported('merge-method-unsupported');
  const pr = await selected.forge.read();
  if (!matchOpen(pr, input)) return blocked('pull-request-changed');
  const base = await git.tip(pr.target);
  return prospectiveResult({
    input,
    deps,
    git,
    pr,
    base,
    hidden: null,
    confirmationEvidence: false,
  });
}

export async function executeForgeSquash(operation, input, deps) {
  validate(operation, input);
  const git = gitClient(input, deps);
  if (operation === 'forge-squash-eligibility') return eligibility(input, deps, git);
  const origin = await git.origin();
  const selected = await selectForge(input, deps, origin);
  if (selected.reason)
    return operation === 'forge-squash-verify'
      ? { status: 'unresolved', reason: selected.reason }
      : blocked(selected.reason);
  const { repository, forge } = selected;
  const store = await forgeAttemptStore({ ...input, repository }, deps);
  const previous = (await store.list()).at(-1);
  // Verification dispatches on the stored provider. An origin that now resolves to another tracker
  // provider cannot reread the original attempt, so it stays unresolved rather than misread.
  if (previous && previous.provider !== forge.provider)
    return operation === 'forge-squash-verify'
      ? { status: 'unresolved', reason: 'provider-mismatch' }
      : blocked('provider-mismatch');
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
      const prospective = await prospectiveResult({ input, deps, git, pr, base, hidden });
      if (prospective.status !== 'checked') return prospective;
      const { candidate, check } = prospective;
      const hasPlans = check.plans?.length > 0;
      // Only GitHub's merge event supplies the historical target proof approved deltas need. The
      // shared checker's receipt evidence accepts only GitHub, so an affected plan on another
      // provider fails that check; it is answered here, before an approval repair that cannot
      // qualify the pull request is suggested.
      if (hasPlans && forge.schema !== 1) return blocked('affected-deltas-unqualified-provider');
      // Publication evidence answers whether a push is allowed, never whether a merge is.
      if (
        check.passed !== true ||
        check.authority !== undefined ||
        !Array.isArray(check.plans) ||
        check.affected !== hasPlans
      ) {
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

    // The last PR read rechecks retargeting and merge state through the adapter's policy
    // predicate. Recheck one advance internally, without repeatedly waiting for a quiet target.
    const unchanged = (read) =>
      matchOpen(read, input) &&
      read.branch === pr.branch &&
      read.identity === pr.identity &&
      read.repositoryId === pr.repositoryId;
    const read = await forge.read();
    if (!unchanged(read)) return blocked('pull-request-changed');
    const admitted = await forge.admit(read, input.mergeSubject);
    if (admitted.changed || (admitted.pr && !unchanged(admitted.pr)))
      return blocked('pull-request-changed');
    if (admitted.blocked) return blocked('forge-policy', admitted.blocked);
    const latest = admitted.pr;
    const finalBase = await git.tip(latest.target);
    if (finalBase !== checked.base) {
      checked = await checkAt(finalBase);
      if (checked.status !== 'qualified') return checked;
    }

    const shared = {
      method: 'squash',
      repository,
      repositoryId: pr.repositoryId,
      number: pr.number,
      generation: (previous?.generation ?? 0) + 1,
      branch: pr.branch,
      target: pr.target,
      head: pr.head,
      base: checked.base,
      candidate: checked.candidate,
      artifactDir: input.artifactDir,
    };
    // GitHub keeps the schema-1 record exactly; a Gitea claim is schema 2, without plans.
    const claim =
      forge.schema === 2
        ? {
            schema: 2,
            provider: forge.provider,
            ...shared,
            pullRequestId: pr.pullRequestId,
            subject: input.mergeSubject,
            plans: [],
            hiddenKey: null,
            hiddenAttempt: null,
            targetEvidence: 'reachability',
          }
        : {
            schema: 1,
            provider: 'github',
            ...shared,
            nodeId: pr.nodeId,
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
          ...(response.class === undefined ? {} : { class: response.class }),
          ...forge.refusalContext(latest),
          mutationMayHaveSucceeded: false,
        })
      : { status: 'acknowledged', resultOid: response.resultOid, attempt: claim.generation };
  };

  const resolver = deps.resolveForgeSquashLayout ?? resolveSystemLayout;
  const { config, layout, stop } = await resolver(makeContext(deps), {
    cwd: input.cwd,
    tool: input.tool,
    mode: input.mode,
    oid: null,
  });
  if (stop || !layout) return blocked('layout-unproven');
  if (configuredMergeMethod(config) !== 'squash') return blocked('merge-method-unsupported');
  if (forge.schema === 2) {
    // The head guard is a precondition: a failed version read fails closed.
    const version = await forge.version();
    if (version.status !== 'gitea') return blocked(version.status);
    // Hidden squash reconciliation stays GitHub-only; pending deltas hand back first.
    if (layout.hidden === true) return blocked('hidden-deltas-unqualified-provider');
  }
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
