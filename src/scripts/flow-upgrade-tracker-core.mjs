import { createHash } from 'node:crypto';
import { canonicalJson } from './canonical-json-core.mjs';
import { carriesLabel, TRACKER_LABEL_ROLES } from './config-resolve-core.mjs';
import {
  FlowUpgradeRuntimeError,
  SHA256,
  absolutePath,
  exactFields,
  migrationAssert,
  migrationDigest,
  migrationLedgerStore,
} from './flow-upgrade-ledger-core.mjs';
import { verifyActivationRecord } from './flow-upgrade-record-core.mjs';
import { carriesCommentMarker, forgeLogin, trustedAuthor } from './issue-intake-core.mjs';
import { readPlanInventory } from './issue-plan-core.mjs';
import { executeOperation as syncIssue } from './issue-state-sync-forge-core.mjs';
import { executeOperation as remoteTracker, bodyHash } from './remote-tracker-core.mjs';
import { ledgerRepository } from './remote-tracker-ledger-core.mjs';
import {
  assertPublishable,
  COMMIT_OID_PATTERN,
  isWritePermission,
} from './remote-tracker-shared-core.mjs';
import { gitBaseEnv, gitText, requireToplevel } from './runtime-state-guard.mjs';

const DETAIL_PREFIX = 'tracker-reconciliation/v1 ';
const MODES = ['preview', 'apply'];
const VISIBILITIES = ['standard', 'hidden'];
const MIRROR_WRITES = new Set([
  'label-create',
  'issue-label-add',
  'issue-label-remove',
  'issue-comment',
  'issue-comment-update',
]);
const PREFIXED_ROLES = new Map([
  ['fix', 'findingFix'],
  ['build', 'findingBuild'],
  ['docs', 'findingDocs'],
  ['refactor', 'findingRefactor'],
]);
for (const [role, { legacy }] of Object.entries(TRACKER_LABEL_ROLES)) {
  if (legacy?.startsWith('effective-flow-')) {
    PREFIXED_ROLES.set(legacy.slice('effective-flow-'.length), role);
  }
}
const LABEL_ALIASES = new Map([
  ['wontfix', 'wontfix'],
  ['kritisch', 'severityCritical'],
  ['wichtig', 'severityImportant'],
  ['hinweis', 'severityNote'],
]);
for (const [name, role] of PREFIXED_ROLES) {
  for (const prefix of ['effective-flow-', 'firmo-', 'sf-']) {
    LABEL_ALIASES.set(prefix + name, role);
  }
}

const text = (value) => typeof value === 'string' && value !== '' && value.isWellFormed();
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const sha256 = (value) => typeof value === 'string' && SHA256.test(value);
const stamp = (value) =>
  typeof value === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/u.test(value) &&
  Number.isFinite(Date.parse(value));
const relative = (value) =>
  text(value) &&
  !/[\\:\p{Cc}]/u.test(value) &&
  value
    .split('/')
    .every((part) => part !== '' && part !== '.' && part !== '..' && !/^\.git$/iu.test(part));
const labelName = (value) =>
  text(value) && value.trim() === value && value.length <= 50 && !/\p{Cc}/u.test(value);
const repositoryKey = (value) =>
  typeof value === 'string' &&
  /^(?:[a-z0-9][a-z0-9.-]*(?::[0-9]+)?)\/[a-z0-9_.-]+\/[a-z0-9_.-]+$/u.test(value);
const digestBody = (body) => createHash('sha256').update(body).digest('hex');
const commentKey = ({ number, commentId }) => `${number}/${commentId}`;

function unique(items, key) {
  return new Set(items.map(key)).size === items.length;
}

// Convert only named aliases from the captured issue inventory using resolved role overrides.
// Historical disposition markers have no label role and authorize no state change.
export function trackerLabelMoves(issues, roles) {
  migrationAssert(
    Array.isArray(issues) &&
      issues.every(
        (item) =>
          positive(item?.number) && Array.isArray(item.labels) && item.labels.every(labelName),
      ) &&
      unique(issues, (item) => item.number) &&
      roles !== null &&
      typeof roles === 'object' &&
      !Array.isArray(roles),
    'Invalid tracker label inventory or roles',
  );
  const moves = [];
  for (const { number, labels } of issues) {
    const seen = new Set();
    for (const from of labels) {
      const folded = from.toLowerCase();
      const role = LABEL_ALIASES.get(folded);
      if (role === undefined) continue;
      const to = Object.hasOwn(roles, role) ? roles[role] : TRACKER_LABEL_ROLES[role].fallback;
      if (to === null) continue;
      migrationAssert(labelName(to), 'Invalid resolved tracker label');
      if (to.toLowerCase() !== folded && !seen.has(folded)) {
        moves.push({ number, from, to });
        seen.add(folded);
      }
    }
  }
  return moves;
}

function validateMetadata(metadata) {
  migrationAssert(
    exactFields(metadata, ['repository', 'comments', 'imports', 'labels', 'closures']) &&
      repositoryKey(metadata.repository) &&
      ['comments', 'imports', 'labels', 'closures'].every((key) => Array.isArray(metadata[key])) &&
      canonicallyBounded(metadata),
    'Invalid tracker reconciliation metadata',
  );
  const { comments, imports, labels, closures } = metadata;
  migrationAssert(
    comments.every(
      (item) =>
        exactFields(item, ['number', 'commentId', 'digest']) &&
        positive(item.number) &&
        positive(item.commentId) &&
        sha256(item.digest),
    ) && unique(comments, commentKey),
    'Invalid or duplicate tracker inventory comment',
  );
  const knownComments = new Set(comments.map(commentKey));
  migrationAssert(
    imports.every(
      (item) =>
        exactFields(item, ['number', 'commentId', 'path']) &&
        positive(item.number) &&
        positive(item.commentId) &&
        knownComments.has(commentKey(item)) &&
        relative(item.path) &&
        item.path.endsWith('.md'),
    ) &&
      unique(imports, (item) => item.path) &&
      unique(imports, (item) => item.number),
    'Invalid or duplicate tracker import',
  );
  migrationAssert(
    labels.every(
      (item) =>
        exactFields(item, ['number', 'from', 'to']) &&
        positive(item.number) &&
        labelName(item.from) &&
        LABEL_ALIASES.has(item.from.toLowerCase()) &&
        labelName(item.to),
    ) && unique(labels, (item) => `${item.number}/${item.from.toLowerCase()}`),
    'Invalid or duplicate migration label',
  );
  const removedLabels = new Set(labels.map((item) => `${item.number}/${item.from.toLowerCase()}`));
  migrationAssert(
    labels.every((item) => !removedLabels.has(`${item.number}/${item.to.toLowerCase()}`)),
    'A migration label destination is also scheduled for removal',
  );
  migrationAssert(
    closures.every(
      (item) =>
        exactFields(item, ['number', 'issueDigest', 'updatedAt']) &&
        positive(item.number) &&
        sha256(item.issueDigest) &&
        stamp(item.updatedAt),
    ) && unique(closures, (item) => item.number),
    'Invalid or duplicate tracker closure snapshot',
  );
  return metadata;
}

function canonicallyBounded(metadata) {
  return Buffer.byteLength(canonicalJson(metadata)) <= 100 * 1024;
}

// This detail lives in the canonical activation candidate and therefore in its approval digest.
// Inventory identifiers and digests travel with it; legacy comment bodies remain on the forge.
export function formatTrackerRecordDetail(metadata) {
  return DETAIL_PREFIX + canonicalJson(validateMetadata(metadata));
}

export function trackerClosureIssueDigest(issue) {
  migrationAssert(
    positive(issue?.number) &&
      text(issue.title) &&
      typeof issue.body === 'string' &&
      stamp(issue.createdAt),
    'Issue identity or closure snapshot is incomplete',
  );
  return migrationDigest([issue.number, issue.createdAt, issue.title, issue.body]);
}

export function readTrackerRecordDetail(details) {
  const entries = details.filter((detail) => detail.startsWith(DETAIL_PREFIX));
  if (entries.length === 0) return null;
  migrationAssert(entries.length === 1, 'Multiple tracker reconciliation details');
  let metadata;
  try {
    metadata = JSON.parse(entries[0].slice(DETAIL_PREFIX.length));
  } catch {
    throw new FlowUpgradeRuntimeError('INVALID_INPUT', 'Invalid tracker reconciliation detail');
  }
  migrationAssert(
    entries[0] === formatTrackerRecordDetail(metadata),
    'Noncanonical tracker reconciliation detail',
  );
  return metadata;
}

function confirmedActions(record, metadata, planDir) {
  const decisions = new Map(record.decisions.map((item) => [item.id, item]));
  const imports = new Map();
  for (const item of metadata.imports) {
    migrationAssert(
      item.path.startsWith(planDir + '/') &&
        !item.path.slice(planDir.length + 1).includes('/') &&
        record.files.some((file) => file.path === item.path && COMMIT_OID_PATTERN.test(file.blob)),
      'An imported plan must be a recorded open-plan file',
    );
    imports.set(item.number, item);
  }
  const closures = new Map();
  const closureSnapshots = new Map(metadata.closures.map((item) => [item.number, item]));
  for (const decision of record.decisions) {
    if (decision.decision !== 'close') continue;
    const match = /^issue:#([1-9]\d*)$/u.exec(decision.id);
    const number = Number(match?.[1]);
    migrationAssert(
      positive(number) &&
        closureSnapshots.has(number) &&
        !imports.has(number) &&
        text(decision.detail.trim()) &&
        Buffer.byteLength(decision.detail) <= 4000,
      'A close decision requires a unique issue snapshot and a reviewed reason',
    );
    assertPublishable(decision.detail, 'closure reason');
    closures.set(number, {
      ...closureSnapshots.get(number),
      reason: decision.detail,
    });
  }
  for (const { number } of metadata.closures) {
    migrationAssert(
      ['close', 'keep'].includes(decisions.get(`issue:#${number}`)?.decision),
      'Each closure snapshot requires an explicit close or keep decision',
    );
  }
  return { imports, closures };
}

function validateInput(input, deps) {
  migrationAssert(
    exactFields(input, [
      'cwd',
      'runtimeRoot',
      'targetRef',
      'recordPath',
      'confinement',
      'planDir',
      'visibility',
      'mode',
      'defer',
    ]) &&
      absolutePath(input.cwd) &&
      absolutePath(input.runtimeRoot) &&
      VISIBILITIES.includes(input.visibility) &&
      MODES.includes(input.mode) &&
      typeof input.defer === 'boolean' &&
      relative(input.planDir) &&
      relative(input.recordPath) &&
      text(input.targetRef) &&
      /^refs\/(?:heads\/|remotes\/origin\/)/u.test(input.targetRef) &&
      typeof deps.runner === 'function' &&
      (deps.tracker === undefined || typeof deps.tracker === 'function') &&
      (deps.sync === undefined || typeof deps.sync === 'function') &&
      (input.visibility === 'hidden' || typeof deps.verifyApproval === 'function'),
    'Invalid tracker reconciliation arguments or missing proof verifier',
  );
}

function trackerSession(input, deps, proof, metadata, store) {
  const tracker = deps.tracker ?? remoteTracker;
  const base = { cwd: input.cwd };
  let repository;
  let login;
  const permissionCache = new Map();
  const invoke = (operation, args, apply) =>
    tracker(
      operation,
      { ...args, ...base, ...(repository === undefined ? {} : { repository }) },
      { runner: deps.runner, apply },
    );
  async function read(operation, args = {}, { allowDenied = false } = {}) {
    const envelope = await invoke(operation, args, false);
    if (
      allowDenied &&
      envelope?.ok === false &&
      [403, 404].includes(envelope.error?.details?.status)
    )
      return null;
    const result = operation === 'repository-resolve' ? envelope?.data : envelope?.data?.result;
    migrationAssert(
      envelope?.ok === true &&
        envelope.operation === operation &&
        envelope.dryRun === false &&
        envelope.data?.complete !== false &&
        result !== undefined,
      `Incomplete tracker read: ${operation}`,
      'TRACKER_READ_FAILED',
    );
    return result;
  }
  async function permissionOf(value) {
    const author = forgeLogin(value);
    if (author === null) return false;
    if (!permissionCache.has(author)) {
      const result = await read(
        'collaborator-permission-read',
        { login: author },
        { allowDenied: true },
      );
      permissionCache.set(author, isWritePermission(result?.permission));
    }
    return permissionCache.get(author);
  }
  async function issue(number) {
    const result = await read('issue-read', { number });
    migrationAssert(
      result?.number === number &&
        ['open', 'closed'].includes(result.state) &&
        Array.isArray(result.labels) &&
        result.labels.every(labelName),
      'Tracker returned an invalid issue',
      'TRACKER_READ_FAILED',
    );
    return result;
  }
  async function comments(number) {
    const result = await read('issue-comments-read', { number, findingProvenance: true });
    migrationAssert(
      Array.isArray(result) &&
        result.every((item) => positive(item?.id) && typeof item.body === 'string') &&
        unique(result, (item) => item.id),
      'Tracker returned an invalid comment list',
      'TRACKER_READ_FAILED',
    );
    return result;
  }
  async function targetStillProved() {
    const tip = await gitText({ runner: deps.runner, env: gitBaseEnv(deps.env) }, input.cwd, [
      'rev-parse',
      '--verify',
      '--end-of-options',
      input.targetRef + '^{commit}',
    ]);
    migrationAssert(
      tip === proof.targetCommit,
      'Activation target moved during reconciliation',
      'STALE_PROOF',
    );
  }
  async function connect() {
    const identity = await read('repository-resolve');
    migrationAssert(
      ledgerRepository(identity) === metadata.repository &&
        identity.slug?.toLowerCase() === metadata.repository.split('/').slice(1).join('/') &&
        ['github', 'forgejo'].includes(identity.provider),
      'Tracker repository differs from the activation record',
    );
    repository = identity;
    login = forgeLogin((await read('viewer-read'))?.login);
    migrationAssert(
      login !== null,
      'Tracker runner identity is unavailable',
      'TRACKER_READ_FAILED',
    );
    if (store !== null)
      migrationAssert(
        await permissionOf(login),
        'Tracker runner write permission is unproved',
        'TRACKER_PERMISSION_REQUIRED',
      );
  }
  async function change(operation, args, state) {
    const receipt = {
      version: 1,
      repository: metadata.repository,
      candidateDigest: proof.record.candidateDigest,
      operation,
      action: migrationDigest(args),
    };
    const key = migrationDigest(receipt);
    const attemptName = `action-${key}-attempt.json`;
    const receiptName = `action-${key}.json`;
    async function unchanged() {
      if (store !== null && (await store.read(attemptName)) !== null) {
        await store.record(receiptName, receipt);
      }
      return 'unchanged';
    }
    const before = await state();
    if (before === 'done') return unchanged();
    migrationAssert(before === 'ready', `Fresh state blocks ${operation}`, 'TRACKER_CONFLICT');
    if (store === null) return 'planned';
    const preview = await invoke(operation, args, false);
    migrationAssert(
      preview?.ok === true && preview.operation === operation && preview.dryRun === true,
      `Tracker refused to preview ${operation}`,
      'TRACKER_WRITE_FAILED',
    );
    await targetStillProved();
    await store.record(attemptName, receipt);
    const refreshed = await state();
    if (refreshed === 'done') return unchanged();
    migrationAssert(refreshed === 'ready', `Fresh state blocks ${operation}`, 'TRACKER_CONFLICT');
    let result;
    try {
      result = await invoke(operation, args, true);
    } catch {
      // The response can be lost after a committed provider write. Read the actual effect below.
    }
    migrationAssert(
      (await state()) === 'done',
      `Could not verify ${operation} (${result?.ok === true ? 'acknowledged' : 'unacknowledged'})`,
      'TRACKER_WRITE_UNCONFIRMED',
    );
    await store.record(receiptName, receipt);
    return 'applied';
  }
  return {
    read,
    issue,
    comments,
    permissionOf,
    targetStillProved,
    connect,
    change,
    targetCommit: proof.targetCommit,
    get login() {
      return login;
    },
  };
}

async function findRestampComments(session, number, inventory, comments) {
  const restamp = [];
  for (const comment of comments) {
    if (
      !carriesCommentMarker(comment.body, 'planning') ||
      inventory.get(`${number}/${comment.id}`) === digestBody(comment.body)
    ) {
      continue;
    }
    const login = forgeLogin(comment.author?.login);
    const write = login === session.login || (await session.permissionOf(login));
    if (trustedAuthor({ login, write }, session.login)) {
      restamp.push({ number, commentId: comment.id, action: 'restamp' });
    }
  }
  return restamp;
}

function closureReason(repository, { number, reason, issueDigest }) {
  const normalized = reason.trim().replace(/\r\n?/gu, '\n');
  const marker = `<!-- effective-flow-upgrade-close ${migrationDigest([
    repository,
    number,
    issueDigest,
    normalized,
  ])} -->`;
  return { marker, body: `${marker}\n${normalized}` };
}

async function reasonState(session, closure, { marker, body }) {
  const thread = await session.comments(closure.number);
  const matched = thread.filter((comment) => comment.body.split(/\r?\n/u, 1)[0] === marker);
  if (matched.length > 1) return 'conflict';
  if (matched.length === 0) return null;
  const [existing] = matched;
  if (
    existing.body.replace(/\r\n/gu, '\n') !== body ||
    !stamp(existing.createdAt) ||
    Date.parse(existing.createdAt) < Date.parse(closure.updatedAt) ||
    !(await session.permissionOf(existing.author?.login))
  )
    return 'conflict';
  return existing;
}

function closureStillApplies(issue, closure, existing) {
  return (
    issue.state === 'open' &&
    issue.stateReason !== 'reopened' &&
    existing !== 'conflict' &&
    stamp(issue.updatedAt) &&
    Date.parse(issue.updatedAt) <= Date.parse(existing?.createdAt ?? closure.updatedAt) &&
    trackerClosureIssueDigest(issue) === closure.issueDigest
  );
}

export async function readRestampClosureEvidence(cwd, metadata, deps) {
  const session = trackerSession({ cwd }, deps, {}, metadata, null);
  await session.connect();
  return async (closure, issue) =>
    closureStillApplies(
      issue,
      closure,
      await reasonState(session, closure, closureReason(metadata.repository, closure)),
    );
}

async function reconcileClosure(session, metadata, closure, inventory) {
  const { number } = closure;
  const reason = closureReason(metadata.repository, closure);
  async function state(step) {
    const existing = await reasonState(session, closure, reason);
    const issue = await session.issue(number);
    if (step === 'close' && issue.state === 'closed') return 'done';
    if (step === 'reason' && existing !== null && existing !== 'conflict') return 'done';
    if (
      !closureStillApplies(issue, closure, existing) ||
      (await findRestampComments(session, number, inventory, await session.comments(number)))
        .length > 0
    ) {
      return 'conflict';
    }
    return step === 'close' && existing === null ? 'conflict' : 'ready';
  }
  if ((await session.issue(number)).state === 'closed') return { number, outcome: 'unchanged' };
  const announced = await session.change(
    'issue-comment',
    { number, payload: { body: reason.body } },
    () => state('reason'),
  );
  if (announced === 'planned') return { number, outcome: 'planned' };
  const outcome = await session.change('issue-close', { number }, () => state('close'));
  return { number, outcome };
}

async function labelExists(session, name) {
  const labels = await session.read('label-list');
  migrationAssert(
    Array.isArray(labels) && labels.every((item) => labelName(item?.name)),
    'Tracker returned an invalid label list',
    'TRACKER_READ_FAILED',
  );
  return carriesLabel(
    labels.map((label) => label.name),
    [name],
  );
}

async function reconcileLabel(session, { number, from, to }) {
  const current = async () => {
    const { labels } = await session.issue(number);
    return { from: carriesLabel(labels, [from]), to: carriesLabel(labels, [to]) };
  };
  if (!(await current()).from) return { number, from, to, outcome: 'unchanged' };
  const created = await session.change('label-create', { payload: { name: to } }, async () =>
    (await labelExists(session, to)) ? 'done' : (await current()).from ? 'ready' : 'conflict',
  );
  const added = await session.change(
    'issue-label-add',
    { number, payload: { labels: [to] } },
    async () => {
      const labels = await current();
      return labels.to ? 'done' : labels.from ? 'ready' : 'conflict';
    },
  );
  if (added === 'planned' || created === 'planned') return { number, from, to, outcome: 'planned' };
  const removed = await session.change(
    'issue-label-remove',
    { number, payload: { label: from } },
    async () => {
      const labels = await current();
      return !labels.from ? 'done' : labels.to ? 'ready' : 'conflict';
    },
  );
  return {
    number,
    from,
    to,
    outcome: [added, removed, created].includes('applied') ? 'applied' : 'unchanged',
  };
}

async function mirrorWriteState(session, number, operation, args) {
  const { payload } = args;
  if (operation === 'label-create')
    return (await labelExists(session, payload.name)) ? 'done' : 'ready';
  const issue = await session.issue(number);
  if (operation === 'issue-label-add' || operation === 'issue-label-remove') {
    const addition = operation === 'issue-label-add';
    const name = addition ? payload.labels[0] : payload.label;
    if (carriesLabel(issue.labels, [name]) === addition) return 'done';
    return addition && issue.state !== 'open' ? 'conflict' : 'ready';
  }
  const comments = await session.comments(number);
  const own = comments.filter(
    (item) =>
      forgeLogin(item.author?.login) === session.login &&
      carriesCommentMarker(item.body, 'issue-state'),
  );
  const status = own.at(-1);
  if (operation === 'issue-comment') {
    if (status?.body === payload.body) return 'done';
    return issue.state === 'open' &&
      !comments.some((item) => carriesCommentMarker(item.body, 'issue-state'))
      ? 'ready'
      : 'conflict';
  }
  if (status?.id !== args.commentId) return 'conflict';
  if (status.body === payload.body) return 'done';
  return bodyHash(status.body) === args.expectedBodyHash ? 'ready' : 'conflict';
}

async function reconcileImport(input, deps, session, imported, file, preview) {
  const { number } = imported;
  const gitContext = { runner: deps.runner, env: gitBaseEnv(deps.env) };
  await session.targetStillProved();
  const blob = await gitText(gitContext, input.cwd, [
    'rev-parse',
    '--verify',
    '--end-of-options',
    `${input.targetRef}:${imported.path}`,
  ]);
  migrationAssert(
    blob === file.blob,
    'The recorded import differs from its target plan',
    'TRACKER_CONFLICT',
  );
  const baseBranch = input.targetRef
    .split('/')
    .slice(input.targetRef.startsWith('refs/heads/') ? 2 : 3)
    .join('/');
  const sync = deps.sync ?? syncIssue;
  const syncInput = {
    cwd: input.cwd,
    runtimeRoot: input.runtimeRoot,
    planDir: input.planDir,
    baseBranch,
    entries: [{ reference: { issue: number } }],
  };
  const run = async (operation) => {
    const envelope = await sync(operation, syncInput, {
      runner: deps.runner,
      readInventory: async (request, references, inventoryDeps) => {
        await session.targetStillProved();
        const inventory = await readPlanInventory(request, references, {
          ...inventoryDeps,
          ...(input.targetRef.startsWith('refs/heads/')
            ? { provedLocalTargetOid: session.targetCommit }
            : {}),
        });
        if (inventory.blocker !== undefined || inventory.targetOid === session.targetCommit) {
          return inventory;
        }
        return { blocker: 'migration-target-moved', detail: null };
      },
      tracker: async (name, args, options) => {
        const { cwd: _cwd, remoteToolOverride: _override, repository: _repository, ...data } = args;
        if (options?.apply !== true) {
          const result =
            name === 'issue-comments-read'
              ? await session.comments(data.number)
              : await session.read(name, data);
          return {
            ok: true,
            operation: name,
            data: name === 'repository-resolve' ? result : { result },
          };
        }
        migrationAssert(
          operation === 'apply' &&
            !preview &&
            MIRROR_WRITES.has(name) &&
            (name === 'label-create' ? args.number === undefined : args.number === number) &&
            (!name.startsWith('issue-comment') ||
              carriesCommentMarker(args.payload?.body, 'issue-state')) &&
            (name !== 'issue-label-add' || args.payload?.labels?.length === 1),
          'Issue state synchronization attempted a write outside its imported plan',
          'TRACKER_CONFLICT',
        );
        await session.change(name, data, () => mirrorWriteState(session, number, name, data));
        return { ok: true, operation: name };
      },
    });
    const results = envelope?.data?.results;
    const result = results?.[0];
    migrationAssert(
      envelope?.ok === true &&
        envelope.operation === operation &&
        results.length === 1 &&
        result.reference?.issue === number &&
        result.close === null &&
        result.writable === true &&
        result.plans?.some((plan) => plan.path === imported.path) &&
        ['unchanged', operation === 'plan' ? 'planned' : 'applied'].includes(result.outcome),
      'Issue state synchronization could not mirror the recorded import',
      'TRACKER_CONFLICT',
    );
    return result.outcome;
  };
  const planned = await run('plan');
  return {
    number,
    path: imported.path,
    outcome: preview || planned === 'unchanged' ? planned : await run('apply'),
  };
}

async function reportAction(results, item, operation) {
  try {
    results.push(await operation());
  } catch (error) {
    if (
      !(error instanceof FlowUpgradeRuntimeError) ||
      ![
        'TRACKER_CONFLICT',
        'TRACKER_READ_FAILED',
        'TRACKER_WRITE_FAILED',
        'TRACKER_WRITE_UNCONFIRMED',
      ].includes(error.code)
    )
      throw error;
    results.push({ ...item, outcome: 'pending', reason: error.code });
  }
}

// Hidden mode may present locally prepared inventory as information, without accessing a tracker.
export function previewHiddenTracker(metadata) {
  const { imports, labels, closures } = validateMetadata(metadata);
  return { status: 'hidden', imports, labels, closures, restamp: [] };
}

// The injected approval verifier owns the attributable receipt/PR-marker verification. It must
// return literal true for the candidate and commits in the structural proof. No raw tracker
// mutation arguments enter this API. A runtime ledger is optional only for read-only projection.
export async function reconcileUpgradeTracker(input, deps = {}) {
  validateInput(input, deps);
  if (input.visibility === 'hidden') {
    return { status: 'hidden', imports: [], labels: [], closures: [], restamp: [] };
  }
  const context = { runner: deps.runner, env: gitBaseEnv(deps.env) };
  await requireToplevel(context, input.cwd, 'checkout');
  await gitText(context, input.cwd, ['check-ref-format', input.targetRef]);
  const proof = await verifyActivationRecord(
    {
      ...input,
      ...(input.targetRef.startsWith('refs/heads/') ? { requiredRoute: 'local-merge' } : {}),
    },
    deps,
  );
  migrationAssert(
    proof.status === 'proved' &&
      (await deps.verifyApproval(structuredClone(proof), {
        cwd: input.cwd,
        targetRef: input.targetRef,
      })) === true,
    'Activation and attributable migration approval must be proved on the selected target',
    'ACTIVATION_UNPROVED',
  );
  const metadata = readTrackerRecordDetail(proof.record.details);
  const results = { imports: [], labels: [], closures: [], restamp: [] };
  if (metadata === null) {
    migrationAssert(
      !proof.record.decisions.some((item) => item.decision === 'close'),
      'Confirmed closures require tracker reconciliation metadata',
    );
    return { status: 'complete', ...results };
  }
  const { imports, closures } = confirmedActions(proof.record, metadata, input.planDir);
  if (input.defer) return { status: 'pending', reason: 'deferred', ...results };
  const preview = input.mode === 'preview';
  const store = preview ? null : await migrationLedgerStore(input, deps);
  const session = trackerSession(input, deps, proof, metadata, store);
  await session.connect();
  const issues = await session.read('issue-list', { state: 'open' });
  migrationAssert(
    Array.isArray(issues) &&
      issues.every((item) => positive(item?.number) && item.state === 'open') &&
      unique(issues, (item) => item.number),
    'Tracker returned an invalid open issue list',
    'TRACKER_READ_FAILED',
  );
  const inventory = new Map(metadata.comments.map((item) => [commentKey(item), item.digest]));
  const conflicts = new Set();
  for (const number of issues.map((item) => item.number).sort((a, b) => a - b)) {
    try {
      const restamp = await findRestampComments(
        session,
        number,
        inventory,
        await session.comments(number),
      );
      results.restamp.push(...restamp);
      if (restamp.length > 0) conflicts.add(number);
    } catch (error) {
      if (!(error instanceof FlowUpgradeRuntimeError) || error.code !== 'TRACKER_READ_FAILED')
        throw error;
      conflicts.add(number);
      results.restamp.push({ number, action: 'reread', reason: error.code });
    }
  }
  // Keep the issue snapshot attributable to the reviewed closure, before label or mirror writes
  // can advance its modification time. A newer plan blocks an automatic closure.
  for (const closure of closures.values()) {
    const { number } = closure;
    if (conflicts.has(number))
      results.closures.push({ number, outcome: 'pending', reason: 'restamp' });
    else
      await reportAction(results.closures, { number }, () =>
        reconcileClosure(session, metadata, closure, inventory),
      );
  }
  for (const label of metadata.labels) {
    await reportAction(results.labels, label, () => reconcileLabel(session, label));
  }
  for (const imported of imports.values()) {
    const { number, path } = imported;
    if (conflicts.has(number))
      results.imports.push({ number, path, outcome: 'pending', reason: 'restamp' });
    else
      await reportAction(results.imports, { number, path }, () =>
        reconcileImport(
          input,
          deps,
          session,
          imported,
          proof.record.files.find((file) => file.path === path),
          preview,
        ),
      );
  }
  const pending =
    results.restamp.length > 0 ||
    ['imports', 'labels', 'closures'].some((key) =>
      results[key].some(({ outcome }) => outcome === 'pending'),
    );
  return { status: pending ? 'pending' : preview ? 'preview' : 'complete', ...results };
}
