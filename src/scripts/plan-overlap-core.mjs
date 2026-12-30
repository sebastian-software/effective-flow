import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { canonicalCapabilitySpecs } from './capability-specs-core.mjs';
import { isSafeBaseRef } from './config-resolve-core.mjs';
import { executeOperation as mechanics } from './effective-flow-mechanics-core.mjs';
import { normativePayloadFromText } from './plan-approval-core.mjs';
import {
  classifyPlanText,
  MAX_PLAN_BYTES,
  readBaseBranchHeader,
  readPlanFile,
  resolveFileEntry,
  resolveRoots,
} from './plan-lint-core.mjs';
import { archivePathFor, planCloseoutListing, readPlanBlobs } from './pr-delivery-git-core.mjs';
import {
  isSafePlanPath,
  parseRemoteLocation,
  readPlanInventoryPage,
  resolveForeignProvider,
} from './remote-tracker-core.mjs';
import { DELTA_DATA_PREAMBLE, specIndex } from './requirement-deltas-parse-core.mjs';
import { assertDirectoryChain, gitBaseEnv, runGit } from './runtime-state-guard.mjs';

const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const FORGE_NAME = /^[a-z\d][a-z\d_.-]*$/i;
const FORGE_HOST = /^[a-z\d]+(?:[.-][a-z\d]+)*$/i;
const TREE_ENTRY = /^(\d{6}) (blob|tree|commit) ([a-f0-9]{40,64})\t([^\0]+)$/u;
const UNSAFE_DISPLAY = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\uFFFD]/u;
const LIMITS = Object.freeze({
  timeMs: 35_000,
  bytes: 8 * 1024 * 1024,
  candidates: 160,
  pages: 6,
  pageSize: 20,
  matches: 20,
});
const MAX_MATCH_KEYS = 32;
const MAX_REPORTABLE_KEY_LENGTH = 160;
const MAX_MATCH_LOCATIONS = 12;
const MAX_MATCH_OUTPUT_BYTES = 16_384;

function scanBudget(runner, now, limits, reasons) {
  const deadline = now() + limits.timeMs;
  let bytes = limits.bytes;
  let candidates = limits.candidates;
  const available = () => {
    if (now() >= deadline) {
      reasons.add('time-limit');
      return false;
    }
    return true;
  };
  const acceptOutput = (size) => {
    if (size > bytes) {
      reasons.add('byte-limit');
      return false;
    }
    bytes -= size;
    return true;
  };
  return {
    available,
    acceptOutput,
    remainingBytes: () => bytes,
    candidate() {
      if (!available()) return false;
      if (candidates === 0) {
        reasons.add('candidate-limit');
        return false;
      }
      candidates -= 1;
      return true;
    },
    async run(call) {
      if (!available() || bytes === 0) {
        if (bytes === 0) reasons.add('byte-limit');
        return { status: null, error: { code: 'INVENTORY_LIMIT' } };
      }
      let outputSeen = false;
      const result = await runner({
        ...call,
        ...(call.executable === 'git'
          ? {
              env: { ...call.env, GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1' },
            }
          : {}),
        timeoutMs: Math.min(call.timeoutMs ?? Infinity, Math.max(1, deadline - now())),
        processGroup: true,
        acceptOutput(size) {
          outputSeen = true;
          return acceptOutput(size);
        },
      });
      if (result?.timedOut && now() >= deadline) reasons.add('time-limit');
      if (result?.outputLimited) return { status: null, error: { code: 'INVENTORY_LIMIT' } };
      // Injected fixture runners can return already bounded output directly.
      if (
        !outputSeen &&
        !acceptOutput(
          Buffer.byteLength(result?.stdout ?? '') + Buffer.byteLength(result?.stderr ?? ''),
        )
      ) {
        return { status: null, error: { code: 'INVENTORY_LIMIT' } };
      }
      return result;
    },
  };
}

function directPlan(file, planDir) {
  return (
    typeof file === 'string' &&
    file.length <= 512 &&
    !UNSAFE_DISPLAY.test(file) &&
    path.posix.dirname(file) === planDir &&
    isSafePlanPath(file)
  );
}

function objectListing(text) {
  return text
    .split('\0')
    .filter(Boolean)
    .map((field) => {
      const match = TREE_ENTRY.exec(field);
      if (!match) throw new Error('Invalid tree evidence');
      return { mode: match[1], type: match[2], oid: match[3], name: match[4] };
    });
}

function regular(entry) {
  return entry?.mode === '100644' || entry?.mode === '100755';
}

function lsTree(git, commit, file) {
  return git(['--literal-pathspecs', 'ls-tree', '-z', '--full-tree', commit, '--', file]).then(
    objectListing,
  );
}

async function advertised(git, remote, ref) {
  const result = await git(['ls-remote', '--exit-code', '--refs', '--', remote, ref]);
  const [oid, name, extra] = result.trimEnd().split('\t');
  if (!OID.test(oid) || name !== ref || extra !== undefined)
    throw new Error('Missing advertised ref');
  return oid;
}

async function obtainObject(git, remote, ref, oid, { verifyRef = true } = {}) {
  if (verifyRef && (await advertised(git, remote, ref)) !== oid) throw new Error('Moved ref');
  const present = async () =>
    (await git(['rev-parse', '--verify', '--quiet', `${oid}^{commit}`])).trim() === oid;
  if (!(await present().catch(() => false))) {
    await git([
      '-c',
      'core.hooksPath=/dev/null',
      'fetch',
      '--quiet',
      '--no-tags',
      '--no-write-fetch-head',
      '--no-prune',
      '--no-prune-tags',
      '--no-write-commit-graph',
      '--no-recurse-submodules',
      '--no-auto-maintenance',
      '--refmap=',
      '--',
      remote,
      verifyRef ? ref : oid,
    ]);
  }
  if (verifyRef && (await advertised(git, remote, ref)) !== oid) throw new Error('Moved ref');
  if (!(await present())) throw new Error('Missing commit object');
}

async function pinnedBlob(context, commit, file) {
  const [{ state, text }] = await readPlanBlobs(
    {
      cwd: context.cwd,
      headSha: commit,
      mergeBase: commit,
      paths: [{ side: 'head', path: file }],
      maxBytes: Math.min(MAX_PLAN_BYTES, context.budget.remainingBytes()),
    },
    { runner: context.budget.run, strictUtf8: true },
  );
  if (state !== 'text') {
    context.reasons.add(state === 'oversized' ? 'blob-byte-limit' : 'blob-unreadable');
    return null;
  }
  return text;
}

// The changed requirements of one plan with the capability of each, null where the spec index does not
// know it. `reasons` is a set that takes what limits the answer.
export function footprint(text, index, reasons) {
  const parsed = normativePayloadFromText(text);
  if (parsed.failures.length > 0) {
    reasons.add('malformed-deltas');
    return { status: 'malformed', keys: null };
  }
  if (parsed.deltas === null) return { status: 'legacy', keys: null };
  const keys = new Map();
  for (const delta of parsed.deltas) {
    const existing = index.live.get(delta.id);
    const capability =
      delta.operation === 'add'
        ? delta.capability
        : existing?.withheld
          ? null
          : existing?.capability;
    if (!capability) reasons.add('capability-unresolved');
    keys.set(delta.id, capability ?? null);
  }
  return { status: 'compared', keys };
}

// The requirement IDs two footprints share, and the capabilities in which they change different ones.
export function intersection(subject, other) {
  const requirementIds = [...other.keys()].filter((id) => subject.has(id)).sort();
  const capabilities = new Set();
  const byCapability = new Map();
  for (const [id, capability] of subject) {
    if (!capability) continue;
    const ids = byCapability.get(capability) ?? new Set();
    ids.add(id);
    byCapability.set(capability, ids);
  }
  for (const [id, capability] of other) {
    const ids = byCapability.get(capability);
    if (ids && (ids.size > 1 || !ids.has(id))) capabilities.add(capability);
  }
  return { requirementIds, capabilities: [...capabilities].sort() };
}

function sortedMatches(candidates, limit, reasons) {
  const groups = new Map();
  for (const candidate of candidates) {
    const versions = groups.get(candidate.file) ?? new Map();
    const copies = versions.get(candidate.content) ?? [];
    copies.push(candidate);
    versions.set(candidate.content, copies);
    groups.set(candidate.file, versions);
  }
  const matches = [];
  const files = [...groups.keys()].sort();
  for (const file of files) {
    const versions = groups.get(file);
    for (const [, copies] of [...versions].sort(([left], [right]) => left.localeCompare(right))) {
      const [{ keys }] = copies;
      if (keys === null || (keys.requirementIds.length === 0 && keys.capabilities.length === 0))
        continue;
      const locations = copies
        .map(({ location }) => location)
        .sort(
          (left, right) =>
            Number(left.source === 'local-draft') - Number(right.source === 'local-draft') ||
            (left.number ?? 0) - (right.number ?? 0),
        );
      const published = locations.some((location) => location.source !== 'local-draft');
      if (locations.length > MAX_MATCH_LOCATIONS) reasons.add('match-location-limit');
      const boundedKeys = (values) => {
        const reported = values
          .filter((value) => value.length <= MAX_REPORTABLE_KEY_LENGTH)
          .slice(0, MAX_MATCH_KEYS);
        if (reported.length !== values.length) reasons.add('match-key-limit');
        return reported;
      };
      matches.push({
        published,
        match: {
          file,
          divergent: versions.size > 1,
          locations: locations.slice(0, MAX_MATCH_LOCATIONS),
          requirementIds: boundedKeys(keys.requirementIds),
          capabilities: boundedKeys(keys.capabilities),
        },
      });
    }
  }
  // A local draft never displaces a published match from the bounded session result.
  matches.sort((left, right) => Number(right.published) - Number(left.published));
  const selected = [];
  let bytes = 2;
  for (const { match } of matches) {
    const size = Buffer.byteLength(JSON.stringify(match)) + 1;
    if (selected.length === limit || bytes + size > MAX_MATCH_OUTPUT_BYTES) break;
    selected.push(match);
    bytes += size;
  }
  return { matches: selected, omitted: matches.length - selected.length };
}

async function publishedOnTarget(context, target, planDir, consider) {
  const [directory] =
    planDir === '.' ? [{ type: 'tree', oid: target }] : await lsTree(context.git, target, planDir);
  if (directory === undefined) return;
  if (directory.type !== 'tree') throw new Error('Unsafe plan directory');
  const files = objectListing(await context.git(['ls-tree', '-z', directory.oid]));
  for (const entry of files) {
    const file = planDir === '.' ? entry.name : `${planDir}/${entry.name}`;
    if (!regular(entry) || !directPlan(file, planDir)) continue;
    if (file === context.subject) continue;
    if (!context.budget.candidate()) return;
    consider(file, await pinnedBlob(context, target, file), { source: 'target' });
  }
}

async function publishedOnPullRequests(
  context,
  target,
  base,
  remote,
  repository,
  planDir,
  consider,
) {
  const { limits, reasons, budget, git } = context;
  const seen = new Set();
  let total;
  for (let page = 1; page <= limits.pages; page += 1) {
    const listing = await readPlanInventoryPage(
      repository,
      { base, page, limit: limits.pageSize },
      budget.run,
    );
    if (total !== undefined && listing.total !== undefined && listing.total !== total) {
      reasons.add('forge-pagination-changed');
    }
    total ??= listing.total;
    for (const reason of listing.reasons) reasons.add(reason);
    context.counts.forgeSkipped += listing.reasons.length;
    context.counts.forgeListed += listing.count;
    for (const row of listing.rows) {
      const { number, headSha, planPath: file } = row;
      if (file === context.subject || !directPlan(file, planDir)) continue;
      if (seen.has(number)) {
        reasons.add('forge-pagination-changed');
        continue;
      }
      seen.add(number);
      if (!budget.candidate()) return;
      try {
        await obtainObject(git, remote, `refs/pull/${number}/head`, headSha);
        const { entries } = await planCloseoutListing(
          { cwd: context.cwd, headSha, baseOid: target },
          { runner: budget.run },
        );
        if (
          !entries.some((entry) => entry.path === file && ['A', 'M'].includes(entry.status)) ||
          !entries.every(
            (entry) =>
              entry.path === file || (entry.path === archivePathFor(file) && entry.status === 'D'),
          )
        )
          continue;
        const [entry] = await lsTree(git, headSha, file);
        if (!regular(entry)) continue;
        const text = await pinnedBlob(context, headSha, file);
        if (text === null) continue;
        const fresh = await readPlanInventoryPage(repository, { base, number }, budget.run);
        if (fresh?.headSha !== headSha || fresh?.planPath !== file) {
          reasons.add('forge-candidate-changed');
          context.counts.forgeSkipped += 1;
          continue;
        }
        const segment = repository.provider === 'github' ? 'pull' : 'pulls';
        const url = `${repository.webOrigin}/${repository.slug}/${segment}/${number}`;
        consider(file, text, { source: 'pull-request', number, url, headSha });
      } catch {
        reasons.add('forge-candidate-unverified');
        context.counts.forgeSkipped += 1;
      }
    }
    if (listing.exhausted || context.counts.forgeListed === total) {
      if (
        reasons.has('forge-pagination-changed') ||
        (total !== undefined && total !== context.counts.forgeListed)
      )
        reasons.add('forge-pagination-incomplete');
      else context.forgeExhausted = true;
      return;
    }
  }
  reasons.add('forge-page-limit');
}

async function localPlans(context, cwd, planDir, consider) {
  const absolute = path.join(cwd, planDir);
  if (!(await assertDirectoryChain(cwd, absolute, { allowMissing: true }))) return;
  const roots = resolveRoots({ cwd, planDir }, fs);
  const names = [];
  for await (const entry of await fs.promises.opendir(absolute)) {
    if (!context.budget.available()) break;
    const file = planDir === '.' ? entry.name : `${planDir}/${entry.name}`;
    if (file === context.subject || !entry.isFile() || !directPlan(file, planDir)) continue;
    if (!context.budget.candidate()) break;
    names.push(file);
  }
  for (const file of names.sort()) {
    try {
      if (!context.budget.available()) return;
      const entry = resolveFileEntry(file, roots, fs);
      if (entry.real !== path.join(cwd, file)) continue;
      const size = entry.identity.size;
      if (size > MAX_PLAN_BYTES || !context.budget.acceptOutput(size + 1)) {
        context.reasons.add('blob-byte-limit');
        continue;
      }
      const bytes = readPlanFile(entry, fs, { publication: true, maxBytes: size });
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      consider(file, text, { source: 'local-draft' });
    } catch {
      context.reasons.add('local-plan-unreadable');
    }
  }
}

function contextGit(cwd, runner) {
  const env = { ...gitBaseEnv(), GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1' };
  return async (args) => {
    const result = await runGit({ runner, env }, cwd, args);
    if (result?.error || result?.status !== 0 || result.outputLimited)
      throw new Error('Git evidence unavailable');
    return String(result.stdout);
  };
}

async function verifiedRuntime(input, runner) {
  const invocation = await fs.promises.realpath(input.cwd);
  const runtime = await fs.promises.realpath(input.runtimeRoot);
  const repoFacts = async (cwd) => {
    const output = await contextGit(
      cwd,
      runner,
    )(['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir', '--git-dir']);
    const [root, common, gitDir] = output.trimEnd().split('\n');
    if (root !== cwd || !path.isAbsolute(common)) throw new Error('Invalid repository root');
    return {
      common: await fs.promises.realpath(common),
      gitDir: await fs.promises.realpath(gitDir),
    };
  };
  const [invocationFacts, runtimeFacts] = [await repoFacts(invocation), await repoFacts(runtime)];
  if (
    invocationFacts.common !== runtimeFacts.common ||
    runtimeFacts.common !== runtimeFacts.gitDir
  ) {
    throw new Error('Invalid runtime repository');
  }
  return runtime;
}

export async function planOverlap(input, deps = {}) {
  const { runner, now = Date.now, limits = LIMITS } = deps;
  if (
    !input ||
    !['interactive', 'local'].includes(input.scope) ||
    !['plan', 'review', 'approval'].includes(input.site) ||
    typeof input.cwd !== 'string' ||
    !path.isAbsolute(input.cwd) ||
    typeof input.file !== 'string' ||
    (input.targetOid != null && !OID.test(input.targetOid))
  )
    throw new Error('Invalid inventory input');
  const cwd = await fs.promises.realpath(input.cwd);
  const reasons = new Set();
  const publishedReasons = new Set();
  const budget = scanBudget(runner, now, limits, publishedReasons);
  const context = {
    cwd,
    subject: input.file,
    limits,
    budget,
    reasons: publishedReasons,
    forgeExhausted: false,
    counts: { forgeListed: 0, forgeSkipped: 0 },
  };
  const subjectRoot = input.hiddenMode === true ? input.runtimeRoot : cwd;
  const roots = resolveRoots({ cwd: subjectRoot, planDir: input.planDir }, fs);
  const planDir = roots.planDirPosix;
  if (planDir !== '.' && !isSafePlanPath(`${planDir}/candidate.md`))
    throw new Error('Unsafe plan directory');
  const artifact = resolveFileEntry(input.file, roots, fs);
  if (!budget.acceptOutput(Math.min(artifact.identity.size, MAX_PLAN_BYTES) + 1))
    throw new Error('Subject exceeds the byte limit');
  const subjectBytes = readPlanFile(artifact, fs, {
    publication: true,
    maxBytes: Math.min(artifact.identity.size, MAX_PLAN_BYTES),
  });
  const subject = new TextDecoder('utf-8', { fatal: true }).decode(subjectBytes);
  // An archived subject names the same plan if the target or a draft PR has reopened it.
  context.subject = path.posix.join(planDir, artifact.name);
  let base = null;
  let remote = null;
  let target = null;
  let runtime = null;
  let repository = null;
  let repositoryId = null;
  const sources = [];
  if (input.hiddenMode === true) {
    publishedReasons.add('hidden-mode');
  } else {
    try {
      const header = readBaseBranchHeader(subject);
      if (header.error) throw new Error('Invalid base branch header');
      const resolved = await mechanics(
        'base-branch-resolve',
        {
          cwd,
          configured: input.configuredBase ?? null,
          planBaseBranch: header.baseBranch,
        },
        { runner: budget.run },
      );
      const selection = resolved.data;
      if (!resolved.ok || !selection) throw new Error('Unresolved base');
      base = selection.branch ?? selection.localBranch ?? null;
      if (!isSafeBaseRef(base) || UNSAFE_DISPLAY.test(base)) throw new Error('Invalid base name');
      if (selection.outcome === 'fetch-required') {
        remote = selection.remote;
        if (!FORGE_NAME.test(remote)) throw new Error('Invalid remote name');
        if (input.scope === 'interactive') {
          runtime = await verifiedRuntime(input, budget.run);
          context.git = contextGit(runtime, budget.run);
          const remoteUrl = (
            await contextGit(cwd, budget.run)(['remote', 'get-url', '--', remote])
          ).trim();
          if (remoteUrl !== (await context.git(['remote', 'get-url', '--', remote])).trim())
            throw new Error('Remote mismatch');
          const ref = `refs/heads/${base}`;
          const pinned = input.targetOid ?? (await advertised(context.git, remote, ref));
          await obtainObject(context.git, remote, ref, pinned, {
            verifyRef: input.targetOid == null,
          });
          target = pinned;
          try {
            const location = parseRemoteLocation(remoteUrl);
            if (
              !FORGE_HOST.test(location.host) ||
              !location.slug
                .split('/')
                .every((part) => FORGE_NAME.test(part) && !part.endsWith('.'))
            ) {
              throw new Error('Invalid repository identity');
            }
            repositoryId = `${location.host}/${location.slug}`;
            const provider = await resolveForeignProvider({
              host: location.host,
              remoteToolOverride: input.remoteToolOverride,
              runner: budget.run,
            });
            if (provider === null) throw new Error('Forge unavailable');
            const webOrigin = /^https?:\/\//i.test(remoteUrl)
              ? new URL(remoteUrl).origin
              : `https://${location.host}`;
            repository = { ...location, ...provider, webOrigin };
          } catch {
            publishedReasons.add('forge-unavailable');
          }
        } else {
          target = input.targetOid ?? null;
          publishedReasons.add('network-not-permitted');
        }
      } else {
        publishedReasons.add('delivery-remote-unavailable');
      }
    } catch {
      publishedReasons.add('target-unavailable');
    }
  }

  context.cwd = runtime ?? cwd;
  context.git ??= contextGit(context.cwd, budget.run);
  let index = specIndex(null);
  if (target !== null) {
    try {
      const specs = await canonicalCapabilitySpecs(
        { cwd, tool: 'plan', oid: target },
        { runner: budget.run },
      );
      index = specIndex(specs);
      if (specs.status !== 'ok' || specs.valid === false)
        publishedReasons.add('spec-index-incomplete');
    } catch {
      publishedReasons.add('spec-index-unavailable');
    }
  }
  const subjectFootprint = footprint(subject, index, publishedReasons);
  if (subjectFootprint.status === 'legacy') publishedReasons.add('subject-without-deltas');
  const subjectKeys = subjectFootprint.keys ?? new Map();
  const published = [];
  const local = [];
  const counted = new Set();
  const counts = { legacy: 0, malformed: 0, compared: 0, unreadable: 0 };
  const localCounts = { ...counts };
  const collector = (candidates, stats, reasonSet) => (file, text, location) => {
    if (text === null) {
      stats.unreadable += 1;
      return;
    }
    if (classifyPlanText(text).status !== 'open') return;
    const content = createHash('sha256').update(text).digest('hex');
    const { status, keys } = footprint(text, index, reasonSet);
    const version = `${file}\0${content}`;
    if (!counted.has(version)) {
      counted.add(version);
      stats[status] += 1;
    }
    candidates.push({
      file,
      location,
      content,
      keys: keys === null ? null : intersection(subjectKeys, keys),
    });
  };
  const considerPublished = collector(published, counts, publishedReasons);
  if (target !== null) {
    sources.push('target');
    try {
      await publishedOnTarget(context, target, planDir, considerPublished);
    } catch {
      publishedReasons.add('target-inventory-unreadable');
    }
    if (repository !== null) {
      sources.push('pull-requests');
      try {
        await publishedOnPullRequests(
          context,
          target,
          base,
          remote,
          repository,
          planDir,
          considerPublished,
        );
      } catch {
        publishedReasons.add('forge-inventory-unreadable');
      }
    }
  } else if (input.hiddenMode !== true) publishedReasons.add('target-not-pinned');

  const publishedResult = sortedMatches(published, limits.matches, publishedReasons);
  if (publishedResult.omitted > 0) publishedReasons.add('match-limit');
  const publishedCoverage = [...publishedReasons].sort();
  if (input.hiddenMode !== true) {
    sources.push('local-checkout');
    try {
      await localPlans(context, cwd, planDir, collector(local, localCounts, reasons));
    } catch {
      reasons.add('local-inventory-unreadable');
    }
  }
  const sessionResult = sortedMatches([...published, ...local], limits.matches, reasons);
  if (sessionResult.omitted > 0) reasons.add('match-limit');
  return {
    preamble: [...DELTA_DATA_PREAMBLE],
    subjectBytesHash: createHash('sha256').update(subjectBytes).digest('hex'),
    target: { repository: repositoryId, remote, base, oid: target },
    published: {
      ...publishedResult,
      sources: sources.filter((source) => source !== 'local-checkout'),
      counts: { ...counts, ...context.counts },
      forgeExhausted: context.forgeExhausted,
      limitations: publishedCoverage,
    },
    session: {
      ...sessionResult,
      sources,
      localCounts,
      limitations: [...new Set([...publishedReasons, ...reasons])].sort(),
    },
  };
}
