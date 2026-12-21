// Read-only sources for a migration candidate. File bytes stay in their checkout. The tracker
// adapter supplies normalized, complete remote-tracker read envelopes for one fixed repository.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import nodeFs from 'node:fs/promises';
import path from 'node:path';
import { canonicalJson } from './canonical-json-core.mjs';
import {
  flattenJsonConfiguration,
  successorOf,
  TRANSITIONAL_CONFIG_PATHS,
} from './config-resolve-core.mjs';
import { DEFAULT_DIRS, DEFAULT_SETUP_ADR, resolveFoundationLayout } from './foundation-core.mjs';
import { carriesCommentMarker, forgeLogin, trustedAuthor } from './issue-intake-core.mjs';
import { classifyPlanText, normalizePlanText, readIssueHeaders } from './plan-lint-core.mjs';
import { isWritePermission } from './remote-tracker-shared-core.mjs';

export class FlowUpgradeInventoryError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'FlowUpgradeInventoryError';
    this.code = code;
  }
}

function fail(code, message, cause) {
  throw new FlowUpgradeInventoryError(code, message, { cause });
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function digest(value) {
  return sha256(canonicalJson(value));
}

function within(file, directory) {
  return file === directory || file.startsWith(`${directory}/`);
}

function relativePath(root, absolute) {
  const relative = path.relative(root, absolute).split(path.sep).join('/');
  if (!relative || path.isAbsolute(relative) || within(relative, '..')) {
    fail('UNSAFE_PATH', 'An inventory source falls outside its declared root');
  }
  return relative;
}

async function statSource(fs, absolute) {
  try {
    const info = await fs.lstat(absolute);
    if (info.isSymbolicLink() || (await fs.realpath(absolute)) !== absolute) {
      fail('UNSAFE_PATH', `Inventory source traverses a symbolic link: ${absolute}`);
    }
    return info;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function readFile(fs, absolute, observed) {
  const handle = await fs.open(
    absolute,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.ino !== observed.ino || before.dev !== observed.dev) {
      fail('SOURCE_CHANGED', `Inventory source changed while opening: ${absolute}`);
    }
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs
    ) {
      fail('SOURCE_CHANGED', `Inventory source changed while reading: ${absolute}`);
    }
    return bytes;
  } finally {
    await handle.close();
  }
}

async function inventoryFiles({ config, dirs, hidden }, fs) {
  const { checkoutRoot, runtimeStateRoot } = config;
  if ([dirs.plan, dirs.concept, dirs.system].includes(null)) {
    fail('UNSAFE_PATH', 'Cannot inventory an invalid plan, concept or system directory');
  }
  const roots = { checkout: checkoutRoot, 'runtime-state': runtimeStateRoot };
  const files = [];
  const localPlans = [];
  const legacyConfigurations = [];
  const seen = new Set();
  const setupPaths = new Set([path.join(checkoutRoot, DEFAULT_SETUP_ADR)]);
  if (config.source.path && config.source.step !== 3) setupPaths.add(config.source.path);
  for (const diagnostic of config.diagnostics) {
    if (diagnostic.code === 'shadowed-tracked-config') setupPaths.add(diagnostic.path);
  }
  const checkoutDirs = {
    ...(hidden ? DEFAULT_DIRS : dirs),
    adr: hidden ? 'docs/adr' : (dirs.adr ?? 'docs/adr'),
  };
  const adrRoots = new Set(['docs/adr', 'docs/decisions', 'adr', checkoutDirs.adr]);
  for (const setup of setupPaths) {
    if (path.dirname(setup) === checkoutRoot || (hidden && setup === config.source.path)) continue;
    adrRoots.add(path.posix.dirname(relativePath(checkoutRoot, setup)));
  }

  function fileKind(root, name, absolute) {
    if (setupPaths.has(absolute)) return 'setup-configuration';
    if (root === 'runtime-state' && TRANSITIONAL_CONFIG_PATHS.includes(name))
      return 'legacy-configuration';
    if (root === 'checkout' && ['AGENTS.md', 'CLAUDE.md'].includes(name))
      return 'configuration-locator';
    const active = root === 'checkout' ? checkoutDirs : dirs;
    if (within(name, `${active.plan}/archive`)) return 'plan-archive';
    if (within(name, active.plan)) return 'plan';
    if (within(name, active.concept)) return 'concept';
    if (
      root === 'checkout' ? [...adrRoots].some((adr) => within(name, adr)) : within(name, dirs.adr)
    ) {
      return 'adr';
    }
    return 'documentation';
  }

  async function snapshot(root, name, { walk = false, required = false } = {}) {
    const key = `${root}:${name}`;
    if (seen.has(key)) return;
    seen.add(key);
    const absolute = path.join(roots[root], name);
    relativePath(roots[root], absolute);
    const info = await statSource(fs, absolute);
    if (!info) {
      if (required) fail('SOURCE_CHANGED', `An inventory source disappeared: ${absolute}`);
      return;
    }
    if (walk && info.isDirectory()) {
      for (const entry of (await fs.readdir(absolute, { withFileTypes: true })).sort((a, b) =>
        order(a.name, b.name),
      )) {
        const child = `${name}/${entry.name}`;
        if (entry.isDirectory()) await snapshot(root, child, { walk: true, required: true });
        else if (entry.name.endsWith('.md') || entry.isSymbolicLink()) {
          await snapshot(root, child, { required: true });
        }
      }
      return;
    }
    if (!info.isFile() || walk)
      fail('UNSAFE_PATH', `Unexpected inventory source type: ${absolute}`);
    const bytes = await readFile(fs, absolute, info);
    const kind = fileKind(root, name, absolute);
    const file = { root, path: name, kind, digest: sha256(bytes) };
    files.push(file);
    if (kind === 'plan') {
      const plan = classifyPlanText(bytes.toString('utf8'));
      if (plan.status !== 'implemented') {
        const { issue, externalIssue, issueHeaderError } = plan;
        localPlans.push({ root, path: name, issue, externalIssue, issueHeaderError });
      }
    }
    if (kind === 'legacy-configuration') {
      let document;
      try {
        document = JSON.parse(bytes.toString('utf8'));
      } catch {
        fail('CONFIG_UNREADABLE', `Invalid legacy configuration JSON: ${name}`);
      }
      if (!document || typeof document !== 'object' || Array.isArray(document)) {
        fail('CONFIG_UNREADABLE', `Legacy configuration must be a JSON object: ${name}`);
      }
      const rows = flattenJsonConfiguration(document);
      const retired = rows.flatMap((row) => {
        const successor = successorOf(row.key);
        return successor === null ? [] : [{ ...row, successor }];
      });
      legacyConfigurations.push({ ...file, rows, retired });
    }
  }

  // Snapshot the selected source first. A locator that selected a path must see that same path
  // present in the inventory. Transitional inputs remain distinct from tracked checkout paths.
  const source = config.source.path
    ? {
        root: [0, 3].includes(config.source.step) ? 'runtime-state' : 'checkout',
        absolute: config.source.path,
      }
    : null;
  if (source) {
    await snapshot(source.root, relativePath(roots[source.root], source.absolute), {
      required: true,
    });
  }
  for (const name of ['AGENTS.md', 'CLAUDE.md', 'README.md']) await snapshot('checkout', name);
  for (const directory of new Set(['docs', ...Object.values(checkoutDirs), ...adrRoots])) {
    await snapshot('checkout', directory, { walk: true });
  }
  for (const absolute of setupPaths) {
    if (source?.absolute === absolute) continue;
    await snapshot('checkout', relativePath(checkoutRoot, absolute));
  }
  if (hidden) {
    for (const directory of new Set(Object.values(dirs).filter(Boolean))) {
      await snapshot('runtime-state', directory, { walk: true });
    }
  }
  if (runtimeStateRoot) {
    for (const relative of TRANSITIONAL_CONFIG_PATHS) {
      await snapshot('runtime-state', relative.split(path.sep).join('/'));
    }
  }
  const byPath = (a, b) => order(a.root, b.root) || order(a.path, b.path);
  return {
    roots,
    files: files.sort(byPath),
    localPlans: localPlans.sort(byPath),
    legacyConfigurations: legacyConfigurations.sort(byPath),
    source: source && {
      root: source.root,
      path: relativePath(roots[source.root], source.absolute),
    },
  };
}

function order(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function forgeFailure(operation) {
  // Provider errors can contain response bodies, including comments from untrusted authors.
  fail('TRACKER_READ_FAILED', `Inventory could not verify the ${operation} read`);
}

async function readForge(readTracker, operation, input = {}, { allowDenied = false } = {}) {
  let envelope;
  try {
    envelope = await readTracker(operation, input);
  } catch {
    forgeFailure(operation);
  }
  if (
    allowDenied &&
    envelope?.ok === false &&
    (envelope.error?.code === 'TARGET_NOT_FOUND' ||
      [403, 404].includes(envelope.error?.details?.status))
  )
    return null;
  if (
    envelope?.ok !== true ||
    envelope.data?.complete === false ||
    envelope.data?.result === undefined
  ) {
    forgeFailure(operation);
  }
  return envelope.data.result;
}

function requireList(value, operation) {
  if (!Array.isArray(value)) forgeFailure(operation);
  return value;
}

function labelName(value) {
  return typeof value === 'string' && value.trim() !== '' && !/[\r\n\0]/.test(value);
}

function positiveNumber(value) {
  return Number.isSafeInteger(value) && value > 0;
}

async function inventoryTracker(readTracker) {
  const viewer = await readForge(readTracker, 'viewer-read');
  const login = viewer?.login;
  if (typeof login !== 'string' || login === '' || login !== login.trim())
    forgeFailure('viewer-read');
  const permissionCache = new Map();
  async function permissionOf(login) {
    if (!permissionCache.has(login)) {
      const result = await readForge(
        readTracker,
        'collaborator-permission-read',
        { login },
        { allowDenied: true },
      );
      permissionCache.set(login, isWritePermission(result?.permission));
    }
    return permissionCache.get(login);
  }
  const viewerLogin = login.toLowerCase();
  const runnerLogin = (await permissionOf(viewerLogin)) ? viewerLogin : null;
  const repositoryLabels = requireList(await readForge(readTracker, 'label-list'), 'label-list');
  const labels = new Map();
  const definedLabels = new Set();
  for (const label of repositoryLabels) {
    if (!labelName(label?.name) || labels.has(label.name)) forgeFailure('label-list');
    labels.set(label.name, []);
    definedLabels.add(label.name);
  }
  const openIssues = requireList(
    await readForge(readTracker, 'issue-list', { state: 'open' }),
    'issue-list',
  );
  const issues = new Map();
  for (const issue of openIssues) {
    if (
      !positiveNumber(issue?.number) ||
      issue.state !== 'open' ||
      issues.has(issue.number) ||
      !Array.isArray(issue.labels) ||
      !issue.labels.every(labelName)
    )
      forgeFailure('issue-list');
    issues.set(issue.number, [...new Set(issue.labels)].sort());
  }
  const issuePlans = [];
  const skipped = [];
  for (const [number, names] of [...issues].sort(([a], [b]) => a - b)) {
    for (const name of names) {
      if (!labels.has(name)) labels.set(name, []);
      labels.get(name).push(number);
    }
    const comments = requireList(
      await readForge(readTracker, 'issue-comments-read', { number }),
      'issue-comments-read',
    );
    const ids = new Set();
    for (const comment of comments) {
      if (!positiveNumber(comment?.id) || typeof comment.body !== 'string' || ids.has(comment.id)) {
        forgeFailure('issue-comments-read');
      }
      ids.add(comment.id);
      if (!carriesCommentMarker(comment.body, 'planning')) continue;
      const authorLogin = typeof comment.author?.login === 'string' ? comment.author.login : null;
      const normalized = forgeLogin(authorLogin);
      const author = {
        login: authorLogin,
        write: normalized ? await permissionOf(normalized) : false,
      };
      if (!trustedAuthor(author, runnerLogin)) {
        skipped.push({ number, commentId: comment.id, reason: 'untrusted-author' });
        continue;
      }
      const createdAt = typeof comment.createdAt === 'string' ? comment.createdAt : null;
      const { id: commentId, body } = comment;
      issuePlans.push({
        number,
        commentId,
        author: authorLogin,
        createdAt,
        body,
        digest: sha256(body),
      });
    }
  }
  const byIssueAndId = (a, b) => a.number - b.number || a.commentId - b.commentId;
  return {
    mode: 'forge',
    labels: [...labels]
      .sort(([a], [b]) => order(a, b))
      .map(([name, openIssues]) => {
        const label = { name, openIssues, definedInRepository: definedLabels.has(name) };
        return { ...label, digest: digest(label) };
      }),
    issues: [...issues]
      .sort(([a], [b]) => a - b)
      .map(([number, labels]) => {
        const issue = { number, labels };
        return { ...issue, digest: digest(issue) };
      }),
    issuePlans: issuePlans.sort(byIssueAndId),
    skipped: skipped.sort(byIssueAndId),
  };
}

function issueDecisions(localPlans, issuePlans) {
  const decisions = [];
  const byIdentity = new Map();
  function add(identity, source) {
    if (identity === null) return;
    if (!byIdentity.has(identity)) byIdentity.set(identity, []);
    byIdentity.get(identity).push(source);
  }
  for (const plan of localPlans) {
    const source = { root: plan.root, path: plan.path };
    if (plan.issueHeaderError) {
      decisions.push({ reason: 'invalid-plan-identity', identity: null, sources: [source] });
    }
    add(
      plan.issue === null ? (plan.externalIssue?.toUpperCase() ?? null) : `#${plan.issue}`,
      source,
    );
  }
  for (const { number, commentId, body } of issuePlans) {
    const identity = `#${number}`;
    const source = { number, commentId };
    const claimed = readIssueHeaders(normalizePlanText(body));
    if (
      claimed.error ||
      claimed.externalIssue !== null ||
      (claimed.issue !== null && claimed.issue !== number)
    ) {
      decisions.push({ reason: 'invalid-comment-identity', identity, sources: [source] });
    }
    add(identity, source);
  }
  for (const [identity, sources] of byIdentity) {
    if (sources.length > 1) decisions.push({ reason: 'duplicate-issue-plan', identity, sources });
  }
  return decisions;
}

// `tracker` is an explicit choice: a repository without a readable forge must be bound as `none`.
// `readTracker` receives only read operations and returns an executeOperation-style envelope.
// Incomplete reads throw without a partial snapshot. A comment cited by a decision is unresolved.
export async function collectFlowUpgradeInventory(
  { cwd, tracker } = {},
  { fs = nodeFs, runner, env, readTracker } = {},
) {
  if (
    typeof cwd !== 'string' ||
    !path.isAbsolute(cwd) ||
    !['none', 'forge'].includes(tracker) ||
    (tracker === 'forge' && typeof readTracker !== 'function')
  ) {
    fail('INVALID_INPUT', 'Inventory requires an absolute cwd and an explicit tracker read mode');
  }
  let layout;
  let local;
  try {
    layout = await resolveFoundationLayout(cwd, { runner, env });
    if (layout.configError)
      fail('CONFIG_UNREADABLE', 'Could not resolve the migration configuration');
    local = await inventoryFiles(layout, fs);
  } catch (error) {
    if (error instanceof FlowUpgradeInventoryError) throw error;
    fail('LOCAL_READ_FAILED', 'Could not read the migration sources', error);
  }
  const forge =
    tracker === 'forge'
      ? await inventoryTracker(readTracker)
      : { mode: 'none', labels: [], issues: [], issuePlans: [], skipped: [] };
  const { roots, source, legacyConfigurations, files, localPlans } = local;
  const { config } = layout;
  const decisions = issueDecisions(localPlans, forge.issuePlans);
  const { issuePlans, ...trackerState } = forge;
  const inventoryDigest = digest({
    visibility: config.visibility,
    source,
    files,
    localPlans,
    decisions,
    ...trackerState,
    issuePlans: issuePlans.map(({ body, ...metadata }) => metadata),
  });
  return {
    schemaVersion: 1,
    roots,
    visibility: config.visibility,
    files,
    localPlans,
    configuration: { source, resolved: config, legacy: legacyConfigurations },
    tracker: { ...trackerState, issuePlans },
    decisions,
    inventoryDigest,
  };
}
