import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { checkCapabilitySpecs } from './capability-specs-core.mjs';
import {
  HIDDEN_FORCED_VALUES,
  TRANSITIONAL_CONFIG_PATHS,
  decodeCell,
  isActivationTarget,
  isSafeBaseRef,
  resolveConfiguration,
} from './config-resolve-core.mjs';
import { inspectLocalMergeCheckout, localMergeDirect } from './delivery-selection-core.mjs';
import {
  readWorkingLocalTarget,
  readWorkingMigrationFile,
  soleBranch,
} from './flow-upgrade-activation-core.mjs';
import {
  flowUpgradeCandidateDigest,
  flowUpgradeResolutionId,
  stageFlowUpgradeCandidate,
  writeVisibleFlowUpgradeCandidate,
} from './flow-upgrade-candidate-core.mjs';
import { collectFlowUpgradeInventory } from './flow-upgrade-inventory-core.mjs';
import {
  SHA256,
  absolutePath,
  exactFields,
  migrationAssert,
  migrationDigest,
  migrationLedger,
  migrationLedgerStore,
  readMigrationCheckpoints,
} from './flow-upgrade-ledger-core.mjs';
import {
  ACTIVATION_RECORD_BASENAME,
  parseActivationRecord,
  verifyActivationMergeFreshness,
  verifyActivationRecord,
  verifyRebasedActivationRange,
} from './flow-upgrade-record-core.mjs';
import {
  previewHiddenTracker,
  readRestampClosureEvidence,
  readTrackerRecordDetail,
  reconcileUpgradeTracker,
  trackerClosureIssueDigest,
  trackerLabelMoves,
} from './flow-upgrade-tracker-core.mjs';
import { resolveFoundationLayout } from './foundation-core.mjs';
import {
  HIDDEN_ACTIVATION_ARTIFACT_ID,
  approvalDigest,
  decideForgeEvidence,
  executeOperation as approvalOperation,
} from './plan-approval-core.mjs';
import { lintPlans } from './plan-lint-core.mjs';
import {
  buildMigrationPrMarkerLine,
  executeOperation as trackerOperation,
  inspectMigrationPrMarker,
  parseRemoteLocation,
} from './remote-tracker-core.mjs';
import { assertDirectoryChain, gitBaseEnv, runGit } from './runtime-state-guard.mjs';
import {
  CURRENT_STRUCTURE_VERSION,
  classifyStructureVersion,
  readGreenfieldSetupProof,
} from './structure-gate-core.mjs';
import { checkSystemState } from './system-state-core.mjs';
import { readHiddenActivationProof, writeHiddenActivation } from './system-state-writer-core.mjs';

export { migrationAssert };

const STAGE = ['tracker', 'inventoryDigest', 'proposals', 'view'];
const REVIEW = [
  'items',
  'decisions',
  'documentedRequirements',
  'details',
  'discrepancies',
  'withheldSalt',
];
const DELIVERY = ['visibility', 'target', 'route'];
const PINS = ['stagedBase', 'currentBase', 'recordCommit', 'head', 'mergeTree'];
const BASE_DETAIL = 'Staged target commit: ';
const RESUME_DETAIL = 'Uninstalled inventory snapshot: ';
const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const isOid = (value) => typeof value === 'string' && OID.test(value);
const isDigest = (value) => typeof value === 'string' && SHA256.test(value);
const SCHEMA = {
  inventory: [['tracker'], DELIVERY],
  restamp: [['tracker'], []],
  stage: [STAGE, [...REVIEW, ...DELIVERY, 'restamp']],
  'candidate-digest': [STAGE, [...REVIEW, ...DELIVERY, 'restamp']],
  inspect: [[], [...STAGE, ...REVIEW, ...DELIVERY, 'restamp', 'candidateDigest']],
  write: [
    [...STAGE, 'candidateDigest', 'confirmation'],
    [...REVIEW, ...DELIVERY, 'restamp'],
  ],
  'ledger-resume': [['runtimeRoot'], ['runId', 'restamp']],
  'ledger-record': [['runtimeRoot', 'runId', 'checkpoint'], []],
  'record-verify': [[], [...DELIVERY, ...PINS, 'pullRequest']],
  'local-merge': [[...PINS, 'sourceBranch'], DELIVERY],
  'activation-verify': [[], []],
  'activation-resume': [[], []],
  reconcile: [['mode'], ['defer', 'pullRequest', 'trackerMetadata']],
};
export const FLOW_UPGRADE_OPERATIONS = Object.freeze(Object.keys(SCHEMA));

function validateInput(operation, input) {
  migrationAssert(Object.hasOwn(SCHEMA, operation), 'Unknown migration operation');
  const [required, optional] = SCHEMA[operation];
  migrationAssert(
    absolutePath(input?.cwd) &&
      exactFields(input, [
        'cwd',
        ...required,
        ...optional.filter((key) => Object.hasOwn(input, key)),
      ]),
    'Unexpected or missing migration input fields',
  );
  for (const key of ['candidateDigest', 'inventoryDigest', 'withheldSalt', 'runId']) {
    migrationAssert(input[key] === undefined || isDigest(input[key]), `Invalid ${key}`);
  }
  for (const key of ['restamp', 'defer']) {
    migrationAssert(input[key] === undefined || typeof input[key] === 'boolean', `Invalid ${key}`);
  }
  migrationAssert(
    input.pullRequest === undefined ||
      (Number.isSafeInteger(input.pullRequest) && input.pullRequest > 0),
    'Invalid pull request number',
  );
}

function setting(layout, key) {
  const entry = layout.config.values[key];
  migrationAssert(
    entry?.state !== 'invalid',
    `Invalid migration setting ${key}`,
    'CONFIG_UNREADABLE',
  );
  return entry?.state === 'set' ? entry.value : undefined;
}

function deliverySetting(layout, key, legacyKey) {
  const configured = setting(layout, key);
  if (configured !== undefined) return configured;
  const retired = layout.config.retired.find((row) => row.key === legacyKey);
  migrationAssert(
    retired?.state !== 'invalid',
    `Invalid migration setting ${legacyKey}`,
    'CONFIG_UNREADABLE',
  );
  return retired ? (decodeCell(retired.raw).value ?? undefined) : undefined;
}

function readDeps(deps) {
  return {
    runner: deps.runner,
    env: {
      ...gitBaseEnv(deps.env),
      GIT_NO_LAZY_FETCH: '1',
      GIT_ALLOW_PROTOCOL: '',
    },
  };
}

async function optionalGit(context, args) {
  const result = await runGit(context.git, context.cwd, args, { timeoutMs: 4000 });
  if (result.status === 1 && !result.error && !result.stderr?.toString().trim()) return null;
  migrationAssert(
    result.status === 0 && !result.error && !result.outputLimited,
    'Git evidence is unreadable. Fetch or unshallow the target before retrying.',
    'GIT_UNREADABLE',
  );
  return result.stdout.toString().trim();
}

async function migrationContext({ cwd, recordCommit }, deps) {
  migrationAssert(typeof deps.runner === 'function', 'A process runner is required');
  const git = readDeps(deps);
  const layout = await resolveFoundationLayout(cwd, git);
  migrationAssert(
    !layout.configError &&
      layout.git &&
      layout.checkoutRoot === cwd &&
      (await fs.realpath(cwd)) === cwd,
    'Migration requires a canonical Git checkout and readable configuration',
    'CONFIG_UNREADABLE',
  );
  const config = await resolveConfiguration({ cwd, tool: 'flow-upgrade' }, git);
  migrationAssert(
    config.source.path === layout.config.source.path &&
      config.visibility === layout.visibility &&
      config.runtimeStateRoot === layout.runtimeStateRoot &&
      JSON.stringify(config.values) === JSON.stringify(layout.config.values),
    'Configuration changed while resolving the migration layout',
    'CONFIG_UNREADABLE',
  );
  layout.config = config;
  const version = classifyStructureVersion(layout.config.values['structure.version']);
  migrationAssert(
    !layout.config.diagnostics.some(({ code }) => code === 'invalid-source') &&
      version.state !== 'invalid' &&
      (version.value === null || version.value <= CURRENT_STRUCTURE_VERSION),
    'Repair the unsupported structure configuration in setup',
    'CONFIG_UNREADABLE',
  );
  const context = { cwd, git, layout, runtimeRoot: layout.runtimeStateRoot };
  context.remote = await optionalGit(context, ['config', '--get', 'remote.origin.url']);
  if (layout.hidden) return context;
  const directories = [layout.dirs.system, layout.dirs.plan, layout.dirs.concept];
  migrationAssert(directories.every(Boolean), 'Invalid migration directory', 'CONFIG_UNREADABLE');
  context.policy = {
    recordPath: `${layout.dirs.system}/${ACTIVATION_RECORD_BASENAME}`,
    confinement: {
      directories,
      files: [
        layout.setupAdr,
        ...(layout.dirs.adr ? [`${layout.dirs.adr}/index.md`] : []),
        ...TRANSITIONAL_CONFIG_PATHS,
      ],
    },
  };
  const defaultRef = context.remote
    ? await optionalGit(context, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'])
    : null;
  const configured = deliverySetting(layout, 'delivery.baseBranch', 'worktree.baseBranch');
  let base =
    configured ??
    (defaultRef?.startsWith('refs/remotes/origin/')
      ? defaultRef.slice('refs/remotes/'.length)
      : null);
  if (base === null && !context.remote) {
    base = await readWorkingLocalTarget(cwd, context.policy);
    if (base === null && isOid(recordCommit)) {
      const source = await verifyActivationRecord(
        { cwd, targetRef: recordCommit, requiredRoute: 'local-merge', ...context.policy },
        git,
      );
      if (source.status === 'proved' && source.source === 'tip') base = source.record.target;
    }
    base ??= await soleBranch(cwd, git, 'refs/heads/');
  }
  migrationAssert(
    base === null || (typeof base === 'string' && isSafeBaseRef(base.replace(/^origin\//u, ''))),
    'Invalid delivery base',
    'CONFIG_UNREADABLE',
  );
  context.base = base?.replace(/^origin\//u, '') ?? null;
  context.activationTarget = setting(layout, 'structure.activationTarget');
  return context;
}

async function readRef(context, ref) {
  const oid = await optionalGit(context, [
    'rev-parse',
    '--verify',
    '--quiet',
    '--end-of-options',
    `${ref}^{commit}`,
  ]);
  migrationAssert(oid === null || OID.test(oid), 'Invalid Git object identity', 'GIT_UNREADABLE');
  return oid;
}

function delivery(context, input = {}) {
  const { layout, remote, base, activationTarget } = context;
  const visibility = input.visibility ?? layout.visibility;
  migrationAssert(
    ['standard', 'hidden'].includes(visibility) && (!layout.hidden || visibility === 'hidden'),
    'Choose the active visibility in setup before starting a migration',
  );
  if (visibility === 'hidden') {
    migrationAssert(
      (input.route === undefined || input.route === 'hidden') && input.target === undefined,
      'Hidden migration has no Git delivery target',
    );
    return { visibility, route: 'hidden', target: null, baseTarget: null };
  }
  const configured = deliverySetting(layout, 'delivery.completion', 'worktree.completion');
  migrationAssert(
    configured === undefined || configured === 'merge' || configured === 'pr',
    'Migration requires a merge delivery route',
    'DELIVERY_UNSUPPORTED',
  );
  const route = input.route ?? (configured === 'pr' ? 'pr' : 'local-merge');
  migrationAssert(
    ['pr', 'local-merge'].includes(route) &&
      (route !== 'pr' || remote) &&
      (!['merge', 'pr'].includes(configured) ||
        route === (configured === 'pr' ? 'pr' : 'local-merge')),
    'Delivery route differs from the configuration or requires origin',
  );
  const inferredLocal =
    !remote &&
    base === null &&
    route === 'local-merge' &&
    isSafeBaseRef(input.target) &&
    !input.target.startsWith('origin/');
  migrationAssert(
    base !== null || inferredLocal,
    remote
      ? 'Resolve the origin default branch or configure a delivery base'
      : 'Select the exact local target branch or configure a delivery base',
    'TARGET_UNAVAILABLE',
  );
  const baseTarget = remote ? `origin/${base}` : (base ?? input.target);
  const target = input.target ?? activationTarget ?? baseTarget;
  migrationAssert(
    target === baseTarget || (remote && isActivationTarget(target)),
    'Select the exact origin/<branch> migration target',
  );
  return { visibility, route, target, baseTarget };
}

function routeRef(route, target) {
  const branch = target.replace(/^origin\//u, '');
  return route === 'local-merge' ? `refs/heads/${branch}` : `refs/remotes/origin/${branch}`;
}

async function visibleProof(context, selected) {
  const { cwd, policy, git, remote, activationTarget } = context;
  const read = async (targetRef, requiredRoute) => ({
    ...(await verifyActivationRecord({ cwd, targetRef, requiredRoute, ...policy }, git)),
    targetRef,
  });
  async function onTarget(target) {
    const branch = target.replace(/^origin\//u, '');
    const local = await read(`refs/heads/${branch}`, 'local-merge');
    if (!remote) {
      return local.status === 'proved' && local.record.target !== branch
        ? { status: 'absent', reason: 'local-target-mismatch', targetRef: local.targetRef }
        : local;
    }
    if (local.status === 'proved') return local;
    const tracking = await read(`refs/remotes/origin/${branch}`);
    if (tracking.status === 'proved' || tracking.reason !== 'target-ref-missing') return tracking;
    return selected.route === 'local-merge' && target === selected.baseTarget ? local : tracking;
  }
  // An override selects a future delivery target. It cannot hide an existing activation.
  const canonical = activationTarget ?? selected.baseTarget;
  if (activationTarget && (await readRef(context, routeRef('pr', activationTarget))) === null) {
    const fallback = await onTarget(selected.baseTarget);
    if (fallback.status === 'proved') return fallback;
    return {
      status: 'unreadable',
      reason: 'activation-target-missing',
      hint: `Fetch ${activationTarget} or merge the migration into ${selected.baseTarget}.`,
    };
  }
  const result = await onTarget(canonical);
  return result.reason === 'record-missing' && selected.target !== canonical
    ? onTarget(selected.target)
    : result;
}

async function hasWorkingRecord(context) {
  const record = path.join(context.cwd, context.policy.recordPath);
  if (!(await assertDirectoryChain(context.cwd, path.dirname(record), { allowMissing: true })))
    return false;
  try {
    await fs.lstat(record);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function proof(context, selected) {
  return selected.visibility === 'hidden'
    ? readHiddenActivationProof(
        { runtimeStateRoot: context.runtimeRoot, visibility: 'hidden' },
        context.git,
      )
    : visibleProof(context, selected);
}

async function migrationState(context, selected, restamp) {
  const current = await proof(context, selected);
  if (restamp) {
    migrationAssert(
      current.status === 'proved',
      current.hint ?? 'Restamp requires a proved active migration',
      'RESTAMP_UNPROVED',
    );
    migrationAssert(
      selected.route !== 'hidden',
      'The hidden completion writer cannot replace its record',
      'RESTAMP_UNSUPPORTED',
    );
    migrationAssert(
      current.record.route === selected.route,
      'Restamp must use the proved delivery route',
    );
    return { status: 'restamp', proof: current };
  }
  if (current.status === 'proved') {
    return {
      status: 'current',
      proof: current,
      hint: current.targetRef && `Update this branch from ${current.targetRef}.`,
    };
  }
  const { values } = context.layout.config;
  const setup = readGreenfieldSetupProof({ values });
  if (
    setup.status === 'proved' &&
    values['structure.version']?.version === CURRENT_STRUCTURE_VERSION &&
    selected.visibility === context.layout.visibility
  ) {
    return { status: 'current', proof: { status: 'proved', source: 'setup' } };
  }
  if (selected.visibility !== 'hidden' && (await hasWorkingRecord(context))) {
    return { status: 'in-progress', proof: current, hint: 'Fetch, or merge the migration.' };
  }
  migrationAssert(
    current.status !== 'unreadable' &&
      (current.reason === undefined || current.reason === 'record-missing'),
    current.hint ??
      'Activation evidence is unavailable. Rebuild or restamp the existing migration.',
    'ACTIVATION_UNREADABLE',
  );
  return { status: 'fresh', proof: current };
}

function forge(context, deps, operation, input = {}, options = {}) {
  const tracker = deps.tracker ?? trackerOperation;
  const override = setting(context.layout, 'tracker.remoteToolOverride');
  return tracker(
    operation,
    {
      ...input,
      cwd: context.cwd,
      ...(context.remote ? { remote: context.remote } : {}),
      ...(['github', 'forgejo'].includes(override) ? { remoteToolOverride: override } : {}),
    },
    { runner: deps.runner, ...options },
  );
}

async function collect(context, tracker, deps) {
  migrationAssert(
    ['none', 'forge'].includes(tracker) &&
      (tracker !== 'forge' || context.remote || context.layout.hidden) &&
      (tracker !== 'none' ||
        context.layout.hidden ||
        setting(context.layout, 'tracker.mode') !== 'remote'),
    'The inventory tracker must match the configured forge',
  );
  const inventory = await collectFlowUpgradeInventory(
    { cwd: context.cwd, tracker },
    {
      ...context.git,
      readTracker: (operation, input) => forge(context, deps, operation, input),
    },
  );
  return inventory;
}

const commentKey = ({ number, commentId }) => `${number}/${commentId}`;

function resumeInventoryDigest(inventory, proposals, recordPath) {
  const paths = new Set(proposals.map((proposal) => proposal.path));
  const sameRoot = inventory.roots.checkout === inventory.roots['runtime-state'];
  const proposed = ({ root, path }) =>
    (root === 'checkout' && (path === recordPath || paths.has(path))) ||
    (sameRoot &&
      root === 'runtime-state' &&
      TRANSITIONAL_CONFIG_PATHS.includes(path) &&
      paths.has(path));
  const { source } = inventory.configuration;
  const { issuePlans, ...tracker } = inventory.tracker;
  return migrationDigest({
    visibility: inventory.visibility,
    proposals: proposals.map(({ path, expectedDigest }) => [path, expectedDigest]),
    source: source && !proposed(source) ? source : null,
    files: inventory.files.filter((file) => !proposed(file)),
    localPlans: inventory.localPlans.filter((plan) => !proposed(plan)),
    tracker,
    issuePlans: issuePlans.map(({ body, ...metadata }) => metadata),
  });
}

function updateRestampInventory(inventory, recorded) {
  const previous = new Map(
    (recorded?.comments ?? []).map((item) => [commentKey(item), item.digest]),
  );
  const comments = new Map(inventory.tracker.issuePlans.map((item) => [commentKey(item), item]));
  const unchanged = (source) =>
    comments.has(commentKey(source)) &&
    previous.get(commentKey(source)) === comments.get(commentKey(source)).digest;
  const imports = (recorded?.imports ?? []).filter(
    (item) =>
      unchanged(item) &&
      inventory.localPlans.some(
        (plan) =>
          plan.root === 'checkout' &&
          plan.path === item.path &&
          plan.issue === item.number &&
          !plan.issueHeaderError,
      ),
  );
  const importPaths = new Map(imports.map(({ path, number }) => [path, number]));
  const decisions = inventory.decisions.flatMap((item) => {
    const sources = item.sources.filter(
      (source) =>
        !unchanged(source) &&
        !(source.root === 'checkout' && item.identity === `#${importPaths.get(source.path)}`),
    );
    return sources.length >= (item.reason === 'duplicate-issue-plan' ? 2 : 1)
      ? [{ ...item, sources }]
      : [];
  });
  const newComments = inventory.tracker.issuePlans.filter((item) => !unchanged(item));
  for (const { number, commentId } of newComments) {
    if (
      decisions.some((item) =>
        item.sources.some((source) => commentKey(source) === `${number}/${commentId}`),
      )
    )
      continue;
    decisions.push({
      reason: previous.has(`${number}/${commentId}`) ? 'changed-issue-plan' : 'new-issue-plan',
      identity: `#${number}`,
      sources: [{ number, commentId }],
    });
  }
  const { issuePlans, ...trackerState } = inventory.tracker;
  inventory.decisions = decisions;
  inventory.inventoryDigest = migrationDigest({
    visibility: inventory.visibility,
    source: inventory.configuration.source,
    files: inventory.files,
    localPlans: inventory.localPlans,
    decisions,
    ...trackerState,
    issuePlans: issuePlans.map(({ body, ...metadata }) => metadata),
  });
  const changedThreads = new Set(newComments.map(({ number }) => number));
  const openIssues = new Set(inventory.tracker.issues.map(({ number }) => number));
  for (const item of recorded?.comments ?? []) {
    if (openIssues.has(item.number) && !unchanged(item)) changedThreads.add(item.number);
  }
  return {
    imports,
    newComments: newComments.map(({ number, commentId }) => ({ number, commentId })),
    closures: (recorded?.closures ?? []).filter(({ number }) => openIssues.has(number)),
    changedThreads: [...changedThreads],
  };
}

// A restamp proved on the configured base after its activation target was deleted delivers
// to that base: the proof, not the stale activation target, names the live target.
function restampTarget(selected, state) {
  const provedRef = state.proof?.targetRef;
  if (
    state.status !== 'restamp' ||
    !selected.target ||
    !provedRef ||
    provedRef === routeRef(selected.route, selected.target) ||
    provedRef !== routeRef(selected.route, selected.baseTarget)
  )
    return selected;
  return { ...selected, target: selected.baseTarget };
}

async function inventoryOperation(context, input, deps, restamp = false) {
  const requested = delivery(context, input);
  const state = await migrationState(context, requested, restamp);
  const selected = restampTarget(requested, state);
  if (!['fresh', 'restamp'].includes(state.status)) return { ...state, delivery: selected };
  const targetRef = selected.target && routeRef(selected.route, selected.target);
  const baseCommit = targetRef && (await readRef(context, targetRef));
  migrationAssert(
    !targetRef || baseCommit,
    'Fetch or fast-forward the configured delivery target',
    'TARGET_UNAVAILABLE',
  );
  const inventory = await collect(context, input.tracker, deps);
  const recorded = restamp ? readTrackerRecordDetail(state.proof.record.details) : null;
  migrationAssert(
    !recorded || input.tracker === 'forge',
    'Restamp must re-inventory the tracker of the proved migration',
  );
  const restampTracker = restamp ? updateRestampInventory(inventory, recorded) : null;
  if (recorded) {
    migrationAssert(
      (await trackerRepository(context, deps)) === recorded.repository,
      'Restamp tracker differs from the proved migration',
      'FORGE_UNREADABLE',
    );
    const priorDecisions = new Map(state.proof.record.decisions.map((item) => [item.id, item]));
    const checkClosure =
      restampTracker.closures.length > 0
        ? await readRestampClosureEvidence(context.cwd, recorded, {
            tracker: (operation, args, options) => forge(context, deps, operation, args, options),
          })
        : null;
    for (const closure of restampTracker.closures) {
      const { number } = closure;
      const decision = priorDecisions.get(`issue:#${number}`);
      const { issue, snapshot } = await closureSnapshot(context, inventory, number, deps);
      if (decision) closure.reason = decision.detail;
      closure.carry =
        decision?.decision === 'close' &&
        !restampTracker.changedThreads.includes(number) &&
        (await checkClosure(closure, issue));
      if (closure.carry) {
        Object.assign(closure, snapshot);
      }
    }
  }
  return {
    ...state,
    delivery: selected,
    targetRef,
    baseCommit,
    inventory: { ...inventory, decisionIds: inventory.decisions.map(flowUpgradeResolutionId) },
    ...(restampTracker ? { restampPaths: state.proof.record.files, restampTracker } : {}),
  };
}

function digestBytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

// Validate a private projection, with its own Git metadata and no checkout hooks or index writes.
// The inventory binds the bytes copied in, and candidate preflights still run around this check.
async function validateOverlay(overlay, context, inventory) {
  const directory = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'effective-flow-upgrade-')),
  );
  const write = async (relative, bytes) => {
    const target = path.join(directory, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, bytes);
  };
  try {
    const files = new Map(overlay.files.map(({ path, content }) => [path, content]));
    for (const file of inventory.files) {
      if (
        files.has(file.path) ||
        (file.root === 'runtime-state' && overlay.visibility !== 'hidden')
      )
        continue;
      const source = inventory.roots[file.root];
      const absolute = path.join(source, file.path);
      await assertDirectoryChain(source, path.dirname(absolute));
      const handle = await fs.open(
        absolute,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      const bytes = await (async () => {
        try {
          const stats = await handle.stat();
          migrationAssert(stats.isFile(), 'Invalid overlay source');
          return await handle.readFile();
        } finally {
          await handle.close();
        }
      })();
      migrationAssert(
        digestBytes(bytes) === file.digest,
        'Inventory changed during candidate validation',
        'INVENTORY_CHANGED',
      );
      await write(file.path, bytes);
    }
    for (const [file, content] of files) {
      if (content !== null) await write(file, content);
    }
    const initialized = await runGit(context.git, directory, ['init', '--quiet', '--template=']);
    migrationAssert(
      initialized.status === 0,
      'Could not initialize the private validation directory',
    );
    if (overlay.visibility === 'hidden') {
      // The projection has its own Git metadata. The hidden writer separately verifies the
      // original checkout's ignore and index policy before creating any runtime targets.
      await write('.git/info/exclude', '/.effective-flow/\n');
    }
    const validationInput = { cwd: directory, tool: 'flow-upgrade' };
    const layout = await resolveFoundationLayout(directory, context.git);
    const system = await checkSystemState(validationInput, context.git);
    const specs = await checkCapabilitySpecs(validationInput, context.git);
    const planDir =
      overlay.visibility === 'hidden' ? HIDDEN_FORCED_VALUES['plan.dir'] : layout.dirs.plan;
    const plans = lintPlans({ cwd: directory, planDir }).files;
    return {
      'system-state':
        layout.visibility === overlay.visibility &&
        system.status === 'ok' &&
        system.failures.length === 0,
      'capability-specs': specs.status === 'ok' && specs.valid,
      'plan-lint': plans.every(
        (plan) =>
          plan.status !== 'unclear' &&
          !plan.issueHeaderError &&
          !plan.baseBranchError &&
          !plan.conceptPackageError &&
          plan.placeholders.length === 0 &&
          !plan.duplicates.length &&
          (plan.requirementDeltas === undefined || plan.requirementDeltas.failures.length === 0),
      ),
    };
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

async function trackerRepository(context, deps) {
  const resolved = await forge(context, deps, 'repository-resolve');
  const { host, owner, repository } = resolved.data ?? {};
  migrationAssert(
    resolved.ok && host && owner && repository,
    'Tracker repository is unavailable',
    'FORGE_UNREADABLE',
  );
  return `${host}/${owner}/${repository}`.toLowerCase();
}

async function closureSnapshot(context, inventory, number, deps) {
  const snapshot = inventory.tracker.issues.find((issue) => issue.number === number);
  migrationAssert(snapshot, 'A closure must name an inventoried open issue');
  const envelope = await forge(context, deps, 'issue-read', { number });
  const issue = envelope.data?.result;
  migrationAssert(
    envelope.ok &&
      issue?.number === number &&
      issue.state === 'open' &&
      JSON.stringify([...new Set(issue.labels)].sort()) === JSON.stringify(snapshot.labels),
    'Issue state changed before staging its closure',
    'INVENTORY_CHANGED',
  );
  return {
    issue,
    snapshot: { number, updatedAt: issue.updatedAt, issueDigest: trackerClosureIssueDigest(issue) },
  };
}

function carryTrackerWork(input, { inventory, restampTracker }) {
  if (!restampTracker) return input;
  const items = [...(input.items ?? [])];
  const decisions = [...(input.decisions ?? [])];
  const answers = new Map(decisions.map(({ id, decision }) => [id, decision]));
  const explicitItems = new Set(items.map(({ id }) => id));
  for (const closure of restampTracker.closures) {
    const { number, carry, reason } = closure;
    const id = `issue:#${number}`;
    if (!carry || explicitItems.has(id) || answers.has(id)) continue;
    items.push({ id, kind: 'closure', issue: number, detail: reason });
    decisions.push({ id, decision: 'close' });
  }
  const carriedByPath = new Map(restampTracker.imports.map((item) => [item.path, item]));
  const newComments = new Set(restampTracker.newComments.map(commentKey));
  const replacementIssues = new Set(
    input.proposals.flatMap((proposal) =>
      proposal?.issuePlan && answers.get(proposal.decisionId) === 'accept'
        ? [proposal.issuePlan.number]
        : [],
    ),
  );
  const proposals = input.proposals.map((proposal) => {
    const item = carriedByPath.get(proposal?.path);
    if (proposal?.issuePlan) {
      migrationAssert(
        newComments.has(commentKey(proposal.issuePlan)) ||
          (item && commentKey(item) === commentKey(proposal.issuePlan)),
        'Restamp can import a new or changed comment or preserve its recorded plan binding',
      );
      return proposal;
    }
    if (!item || proposal.action !== 'write' || replacementIssues.has(item.number)) return proposal;
    const { number, commentId } = item;
    const { digest } = inventory.tracker.issuePlans.find(
      (comment) => comment.number === number && comment.commentId === commentId,
    );
    return { ...proposal, issuePlan: { number, commentId, digest } };
  });
  return { ...input, items, decisions, proposals };
}

async function trackerMetadata(context, input, inventory, deps, restampTracker) {
  if (inventory.tracker.mode === 'none') return undefined;
  const repository = await trackerRepository(context, deps);
  const answers = new Map((input.decisions ?? []).map(({ id, decision }) => [id, decision]));
  const closureIssues = (input.items ?? []).filter(
    ({ id, kind }) => kind === 'closure' && answers.get(id) === 'close',
  );
  const closures = [];
  for (const { issue: number } of closureIssues) {
    const { snapshot } = await closureSnapshot(context, inventory, number, deps);
    const prior = restampTracker?.closures.find(
      (closure) => closure.carry && closure.number === number,
    );
    migrationAssert(
      !prior ||
        (snapshot.updatedAt === prior.updatedAt && snapshot.issueDigest === prior.issueDigest),
      'Issue state changed before carrying its closure',
      'INVENTORY_CHANGED',
    );
    closures.push(snapshot);
  }
  const imports = input.proposals.flatMap((proposal) => {
    if (!proposal?.issuePlan) return [];
    const {
      issuePlan: { number, commentId },
      decisionId,
      path,
    } = proposal;
    const conflicts = inventory.decisions.some((item) =>
      item.sources.some((source) => source.number === number && source.commentId === commentId),
    );
    if (
      (conflicts && decisionId === undefined) ||
      (decisionId !== undefined && answers.get(decisionId) !== 'accept')
    )
      return [];
    return [{ number, commentId, path }];
  });
  return {
    repository,
    comments: inventory.tracker.issuePlans.map(({ number, commentId, digest }) => ({
      number,
      commentId,
      digest,
    })),
    imports,
    labels: trackerLabelMoves(inventory.tracker.issues, context.layout.config.trackerLabels),
    closures,
  };
}

async function stageInput(context, input, deps) {
  for (const field of STAGE) migrationAssert(Object.hasOwn(input, field), `Missing ${field}`);
  const result = await inventoryOperation(context, input, deps, input.restamp === true);
  migrationAssert(
    result.inventory,
    result.hint ?? 'Migration is already active',
    'MIGRATION_NOT_FRESH',
  );
  const { inventory, delivery: selected } = result;
  migrationAssert(
    inventory.inventoryDigest === input.inventoryDigest,
    'Inventory changed. Rebuild the candidate and approval.',
    'INVENTORY_CHANGED',
  );
  const expectedRecordDigest =
    inventory.files.find(
      ({ root, path }) => root === 'checkout' && path === context.policy?.recordPath,
    )?.digest ?? 'absent';
  migrationAssert(
    Array.isArray(input.proposals) &&
      [input.items, input.decisions, input.details].every(
        (value) => value === undefined || Array.isArray(value),
      ) &&
      (input.details ?? []).every(
        (detail) =>
          typeof detail === 'string' &&
          ![BASE_DETAIL, RESUME_DETAIL].some((prefix) => detail.startsWith(prefix)),
      ),
    'Invalid migration proposals or detail list',
  );
  const replay = carryTrackerWork(input, result);
  const metadata =
    selected.visibility === 'hidden'
      ? undefined
      : await trackerMetadata(context, replay, inventory, deps, result.restampTracker);
  return {
    result,
    args: {
      ...replay,
      ...selected,
      inventory,
      expectedRecordDigest,
      trackerMetadata: metadata,
      details: [
        ...(result.baseCommit ? [BASE_DETAIL + result.baseCommit] : []),
        ...(selected.visibility === 'standard'
          ? [
              RESUME_DETAIL +
                resumeInventoryDigest(inventory, replay.proposals, context.policy.recordPath),
            ]
          : []),
        ...(input.details ?? []),
      ],
    },
    deps: {
      ...context.git,
      validateCandidateTree:
        deps.validateCandidateTree ?? ((overlay) => validateOverlay(overlay, context, inventory)),
    },
  };
}

async function stage(context, input, deps) {
  const prepared = await stageInput(context, input, deps);
  const staged = await stageFlowUpgradeCandidate(prepared.args, prepared.deps);
  flowUpgradeCandidateDigest(staged);
  if (input.candidateDigest !== undefined) {
    migrationAssert(
      staged.candidateDigest === input.candidateDigest,
      'Candidate digest changed. Obtain a fresh approval.',
      'CANDIDATE_CHANGED',
    );
  }
  if (prepared.result.restampPaths) {
    const paths = new Set(staged.files.map(({ path }) => path));
    migrationAssert(
      prepared.result.restampPaths.every(
        ({ path, blob }) =>
          paths.has(path) ||
          (blob === 'absent' &&
            !prepared.result.inventory.files.some((file) => file.path === path)),
      ),
      'Restamp must include every previously installed path',
      'RESTAMP_INCOMPLETE',
    );
  }
  const marker = staged.record ? recordMarker(context, staged.candidateDigest) : null;
  return { prepared, staged: { ...staged, marker } };
}

function recordMarker(context, candidateDigest) {
  return buildMigrationPrMarkerLine({ recordPath: context.policy.recordPath, candidateDigest });
}

function readReceipt(context, offer, deps, hiddenMode = false) {
  return (deps.approval ?? approvalOperation)(
    'verify',
    {
      cwd: hiddenMode ? context.runtimeRoot : context.cwd,
      runtimeRoot: context.runtimeRoot,
      kind: 'migration',
      recordPath: offer.recordPath,
      view: offer.view,
      payload: offer.payload,
      hiddenMode,
      ...(hiddenMode ? { includeReceiptSnapshot: true } : {}),
    },
    { runner: context.git.runner },
  );
}

async function checkOffer(context, staged, hiddenMode, deps) {
  const approval = {
    ...staged.approval,
    cwd: hiddenMode ? context.runtimeRoot : context.cwd,
    hiddenMode,
    confirmedDigest: approvalDigest(staged.approval),
  };
  const result = await (deps.approval ?? approvalOperation)('offer-check', approval, {
    runner: context.git.runner,
  });
  migrationAssert(result.ok, 'Migration approval offer is no longer valid', 'OFFER_STALE');
  return result.data;
}

function recordOffer(context, record) {
  return {
    kind: 'migration',
    recordPath: context.policy.recordPath,
    view: record.view,
    payload: { version: 2, candidateDigest: record.candidateDigest },
  };
}

async function fetchApprovalObjects(context, ref, deps) {
  const result = await runGit(
    { runner: deps.runner, env: { ...gitBaseEnv(deps.env), GIT_NO_LAZY_FETCH: '1' } },
    context.cwd,
    [
      'fetch',
      '--quiet',
      '--no-tags',
      '--no-write-fetch-head',
      '--no-recurse-submodules',
      '--refmap=',
      '--no-auto-maintenance',
      '--no-write-commit-graph',
      '--',
      'origin',
      ref,
    ],
    { timeoutMs: 15000, processGroup: true },
  );
  return result.status === 0 && !result.error && !result.outputLimited;
}

async function readForgeApprovalEvidence(context, number, deps, mergedHead) {
  migrationAssert(context.remote && number, 'Forge approval requires an origin pull request');
  const envelope = await forge(
    context,
    deps,
    'pr-approval-evidence-read',
    { number },
    { strictApprovalEvidence: true },
  );
  const evidence = envelope.data?.result;
  migrationAssert(
    envelope.ok &&
      envelope.data?.complete !== false &&
      evidence?.pullRequest?.number === number &&
      (mergedHead === undefined ||
        (['closed', 'merged'].includes(evidence.pullRequest.state) &&
          evidence.commits?.includes(mergedHead))),
    'Forge approval evidence is unavailable',
    'FORGE_UNREADABLE',
  );
  return evidence;
}

async function fetchPullRequestCommit(context, number, commit, deps) {
  await fetchApprovalObjects(context, `refs/pull/${number}/head`, deps);
  if ((await readRef(context, commit)) === null) await fetchApprovalObjects(context, commit, deps);
}

async function verifyForgeApproval(
  context,
  record,
  number,
  deps,
  { fetchMissing = false, mergedHead, evidence: knownEvidence } = {},
) {
  const evidence =
    knownEvidence ?? (await readForgeApprovalEvidence(context, number, deps, mergedHead));
  const location = parseRemoteLocation(context.remote);
  const offer = recordOffer(context, record);
  let fetchedHead;
  const digests = new Map();
  async function digestAt(commit) {
    const read = () =>
      verifyActivationRecord(
        { cwd: context.cwd, targetRef: commit, ...context.policy },
        context.git,
      );
    let found = await read();
    if (fetchMissing && found.status === 'unreadable') {
      // decideForgeEvidence has already checked that this exact SHA belongs to the trusted PR.
      fetchedHead ??= fetchApprovalObjects(context, `refs/pull/${number}/head`, deps);
      await fetchedHead;
      if ((await readRef(context, commit)) === null)
        await fetchApprovalObjects(context, commit, deps);
      found = await read();
    }
    return found.status === 'proved' &&
      found.source === 'tip' &&
      found.record.candidateDigest === record.candidateDigest
      ? approvalDigest(recordOffer(context, found.record))
      : null;
  }
  return decideForgeEvidence(evidence, {
    kind: 'migration',
    repository: `${location.host}/${location.slug}`.toLowerCase(),
    artifactId: offer.recordPath,
    digest: approvalDigest(offer),
    candidateDigest: record.candidateDigest,
    migrationDigestAt: async (targetRef) => {
      if (!isOid(targetRef)) return null;
      if (!digests.has(targetRef)) digests.set(targetRef, digestAt(targetRef));
      return digests.get(targetRef);
    },
  });
}

async function write(context, input, deps) {
  migrationAssert(
    ['receipt', 'publish-for-review'].includes(input.confirmation),
    'Select the route confirmation',
  );
  const { staged, prepared } = await stage(context, input, deps);
  const { route } = prepared.args;
  if (route === 'hidden') {
    migrationAssert(
      input.confirmation === 'receipt',
      'Hidden migration requires an interactive receipt',
    );
    return writeHiddenActivation(
      {
        runtimeRoot: context.runtimeRoot,
        candidate: {
          files: staged.files,
          view: staged.approval.view,
          candidateDigest: staged.candidateDigest,
        },
      },
      { runner: context.git.runner, verifyApproval: deps.approval },
    );
  }
  migrationAssert(
    input.confirmation !== 'publish-for-review' || route === 'pr',
    'Only PR delivery can publish for forge review',
  );
  const receipt =
    input.confirmation === 'receipt' ? await readReceipt(context, staged.approval, deps) : null;
  migrationAssert(
    (await readRef(context, prepared.result.targetRef)) === prepared.result.baseCommit,
    'Delivery target moved after the candidate was reviewed.',
    'CANDIDATE_CHANGED',
  );
  const result = await writeVisibleFlowUpgradeCandidate(
    {
      ...prepared.args,
      withheldSalt: staged.privateReview?.salt,
      candidateDigest: input.candidateDigest,
    },
    {
      ...prepared.deps,
      // Publishing an exact draft is a separate workflow authorization, never merge evidence.
      verifyApproval: (offer) =>
        receipt ?? {
          ok: true,
          data: {
            state: 'approved',
            kind: 'migration',
            source: 'publish-for-review',
            digest: approvalDigest(offer),
            artifactId: offer.recordPath,
          },
        },
    },
  );
  return { ...result, marker: staged.marker };
}

async function readMigrationPullRequest(context, number, target, candidateDigest, deps) {
  if (!context.remote) return null;
  const envelope = await forge(context, deps, 'pr-read', { number, deliveryIdentity: true });
  const record = envelope.data?.result;
  const marker = inspectMigrationPrMarker(record?.body);
  const location = parseRemoteLocation(context.remote);
  return envelope.ok === true &&
    envelope.data?.complete !== false &&
    record?.number === number &&
    record.sameRepository === true &&
    record.deliveryIdentity?.baseRepository?.toLowerCase() === location.slug.toLowerCase() &&
    record.base === target.replace(/^origin\//u, '') &&
    isOid(record.deliveryIdentity.headSha) &&
    marker.status === 'valid' &&
    marker.recordPath === context.policy.recordPath &&
    marker.candidateDigest === candidateDigest
    ? record
    : null;
}

async function pullRequestMatches(
  context,
  number,
  target,
  head,
  candidateDigest,
  deps,
  currentBase,
) {
  const record = await readMigrationPullRequest(context, number, target, candidateDigest, deps);
  return (
    record !== null &&
    record.deliveryIdentity.headSha === head &&
    (currentBase === undefined
      ? record.state === 'open' || record.deliveryIdentity.merged === true
      : record.state === 'open' &&
        record.deliveryIdentity.merged === false &&
        record.deliveryIdentity.baseSha === currentBase)
  );
}

async function verifyRecord(context, input, deps, { localMerge = false } = {}) {
  const selected = delivery(context, input);
  migrationAssert(selected.route !== 'hidden', 'Use activation-verify in hidden mode');
  const pinned = PINS.some((key) => Object.hasOwn(input, key));
  if (pinned) {
    migrationAssert(
      PINS.every((key) => isOid(input[key])),
      'Supply all five pinned object IDs',
    );
    if (selected.route === 'pr' && input.pullRequest === undefined) {
      return { status: 'stale', reason: 'pull-request-required' };
    }
    const targetRef = routeRef(selected.route, selected.target);
    if ((await readRef(context, targetRef)) !== input.currentBase) {
      return { status: 'stale', reason: 'delivery-target-changed' };
    }
    const stagedRecord = await verifyActivationRecord(
      {
        cwd: context.cwd,
        targetRef: input.recordCommit,
        ...context.policy,
      },
      context.git,
    );
    if (
      stagedRecord.status !== 'proved' ||
      stagedRecord.source !== 'tip' ||
      !stagedRecord.record.details.includes(BASE_DETAIL + input.stagedBase)
    ) {
      return { status: 'stale', reason: 'staged-base-mismatch' };
    }
  }
  const result = pinned
    ? await verifyActivationMergeFreshness(
        {
          ...Object.fromEntries(PINS.map((key) => [key, input[key]])),
          cwd: context.cwd,
          target: selected.target,
          localMerge,
          ...context.policy,
        },
        context.git,
      )
    : await visibleProof(context, selected);
  if (!['proved', 'fresh'].includes(result.status)) return result;
  let approval = null;
  if (pinned && result.record.route !== selected.route) {
    return { status: 'stale', reason: 'delivery-route-changed' };
  }
  if (pinned && result.record.confirmation) {
    const offer = recordOffer(context, result.record);
    const expected = approvalDigest(offer);
    const receipt = await readReceipt(context, offer, deps);
    if (
      result.record.confirmation !== expected ||
      !receipt.ok ||
      receipt.data?.state !== 'approved' ||
      receipt.data.source !== 'receipt' ||
      receipt.data.digest !== expected ||
      receipt.data.artifactId !== offer.recordPath
    ) {
      return { status: 'stale', reason: 'confirmation-unproved' };
    }
    approval = { decision: receipt.data };
  }
  if (input.pullRequest) {
    try {
      if (!approval || !pinned) {
        approval = await verifyForgeApproval(context, result.record, input.pullRequest, deps);
      }
      if (
        pinned &&
        !(await pullRequestMatches(
          context,
          input.pullRequest,
          selected.target,
          input.head,
          result.record.candidateDigest,
          deps,
          input.currentBase,
        ))
      ) {
        return { status: 'stale', reason: 'pull-request-identity' };
      }
    } catch (error) {
      if (error.code !== 'FORGE_UNREADABLE') throw error;
      approval = { decision: { state: 'blocked', blocker: 'forge-evidence-unavailable' } };
    }
  }
  const mergeGuard =
    pinned && selected.route === 'pr' && approval?.decision?.state === 'approved'
      ? {
          expectedBaseRef: selected.target.replace(/^origin\//u, ''),
          expectedBaseSha: input.currentBase,
          expectedHeadSha: input.head,
        }
      : null;
  return {
    ...result,
    marker: recordMarker(context, result.record.candidateDigest),
    approval,
    ...(mergeGuard && { mergeGuard }),
  };
}

async function mergeLocally(context, input, deps) {
  const selected = delivery(context, input);
  migrationAssert(
    selected.route === 'local-merge',
    'Local migration merge requires the local route',
  );
  migrationAssert(
    isSafeBaseRef(input.sourceBranch),
    'Supply the exact local migration source branch',
  );
  const verified = await verifyRecord(context, input, deps, { localMerge: true });
  if (verified.status !== 'fresh') return verified;
  migrationAssert(
    verified.approval?.decision?.source === 'receipt',
    'Local migration merge requires a verified interactive receipt',
    'APPROVAL_REQUIRED',
  );
  const localBranch = selected.target.replace(/^origin\//u, '');
  const request = {
    runtimeStateRoot: context.cwd,
    localBranch,
    deliveryBranch: input.sourceBranch,
    deliveryTipOid: input.head,
    expectedOid: input.currentBase,
  };
  const runner = context.git.runner;
  async function requireTargetCheckout() {
    const checkout = await inspectLocalMergeCheckout(
      { sourceRoot: context.cwd, runtimeStateRoot: context.cwd, localBranch, checkClean: true },
      { runner },
    );
    migrationAssert(
      checkout.checkout === 'source-on-base' &&
        checkout.headOid === input.currentBase &&
        checkout.clean,
      'Run the local migration merge in the clean target checkout at the pinned base',
      'LOCAL_TARGET_CHECKOUT_REQUIRED',
    );
  }
  await requireTargetCheckout();
  const candidate = await localMergeDirect(
    { ...request, message: 'Merge the approved structure migration' },
    { runner, apply: true },
  );
  if (candidate.status !== 'candidate')
    return { status: 'stale', reason: 'local-target-integrated' };
  if (
    (await optionalGit(context, ['rev-parse', '--verify', candidate.targetOid + '^{tree}'])) !==
    input.mergeTree
  ) {
    return { status: 'stale', reason: 'merge-tree-mismatch' };
  }
  return localMergeDirect(
    { ...request, targetOid: candidate.targetOid },
    {
      runner,
      apply: true,
      onPhase: (phase) => {
        if (phase === 'beforeApplyChecks') return requireTargetCheckout();
      },
    },
  );
}

async function reconcile(context, input, deps) {
  migrationAssert(['preview', 'apply'].includes(input.mode), 'Invalid reconciliation mode');
  if (context.layout.hidden) {
    return input.trackerMetadata === undefined
      ? { status: 'hidden', imports: [], labels: [], closures: [], restamp: [] }
      : previewHiddenTracker(input.trackerMetadata);
  }
  migrationAssert(
    input.trackerMetadata === undefined,
    'Tracker reconciliation reads the proved record',
  );
  const selected = delivery(context);
  const proved = await visibleProof(context, selected);
  migrationAssert(
    proved.status === 'proved',
    'Tracker reconciliation requires a proved target record',
    'ACTIVATION_UNPROVED',
  );
  return reconcileUpgradeTracker(
    {
      cwd: context.cwd,
      runtimeRoot: context.runtimeRoot,
      targetRef: proved.targetRef,
      ...context.policy,
      planDir: context.layout.dirs.plan,
      visibility: selected.visibility,
      mode: input.mode,
      defer: input.defer ?? false,
    },
    {
      ...context.git,
      tracker: (operation, args, options) => forge(context, deps, operation, args, options),
      sync: deps.sync,
      verifyApproval: async (actual) => {
        if (
          actual.targetCommit !== proved.targetCommit ||
          actual.record.candidateDigest !== proved.record.candidateDigest
        )
          return false;
        const digest = approvalDigest(recordOffer(context, actual.record));
        const receipt = actual.record.confirmation === digest;
        if (receipt && input.pullRequest === undefined) return true;
        if (actual.record.route !== 'pr') return false;
        const origin = await findMergedMigrationPr(
          context,
          { ...actual, targetRef: proved.targetRef },
          deps,
          input.pullRequest,
        );
        if (!origin) return false;
        if (receipt) return true;
        const approval = await verifyForgeApproval(context, actual.record, origin.pr.number, deps, {
          fetchMissing: true,
          mergedHead: origin.pr.deliveryIdentity.headSha,
          evidence: origin.evidence,
        });
        return approval.decision.state === 'approved';
      },
    },
  );
}

async function verifyPublication(context, evidence, selected, deps) {
  if (
    selected.route !== 'pr' ||
    !exactFields(evidence, ['candidateDigest', 'commit', 'pullRequest']) ||
    !isDigest(evidence.candidateDigest) ||
    !isOid(evidence.commit) ||
    !Number.isSafeInteger(evidence.pullRequest) ||
    evidence.pullRequest <= 0
  )
    return false;
  const found = await verifyActivationRecord(
    { cwd: context.cwd, targetRef: evidence.commit, ...context.policy },
    context.git,
  );
  return (
    found.status === 'proved' &&
    found.source === 'tip' &&
    found.record.route === 'pr' &&
    found.record.target === selected.target &&
    found.record.candidateDigest === evidence.candidateDigest &&
    !found.record.confirmation &&
    (await pullRequestMatches(
      context,
      evidence.pullRequest,
      selected.target,
      evidence.commit,
      evidence.candidateDigest,
      deps,
    ))
  );
}

async function verifyCheckpoint(context, checkpoint, deps, checkpoints) {
  const { evidence, phase } = checkpoint;
  if (phase === 'inventory') {
    const fields = [
      'tracker',
      'inventoryDigest',
      ...['cwd', 'restamp', ...DELIVERY].filter((key) => Object.hasOwn(evidence, key)),
    ];
    if (
      !exactFields(evidence, fields) ||
      (evidence.cwd !== undefined && evidence.cwd !== context.cwd)
    )
      return false;
    if (evidence.restamp === true) {
      const state = await inventoryOperation(context, evidence, deps, true);
      return state.inventory.inventoryDigest === evidence.inventoryDigest;
    }
    return (
      (await collect(context, evidence.tracker, deps)).inventoryDigest === evidence.inventoryDigest
    );
  }
  const request = checkpoints.find((item) => item.phase === 'candidate')?.evidence.stage;
  const published = checkpoints.find((item) => item.phase === 'publication')?.evidence;
  const approved = checkpoints.find((item) => item.phase === 'confirmation')?.evidence;
  if (phase === 'publication') {
    if (request?.cwd !== context.cwd || request.candidateDigest !== evidence.candidateDigest)
      return false;
    const selected = delivery(context, request);
    return (
      Boolean(await resumeOffer(context, request, selected, deps)) &&
      (await verifyPublication(context, evidence, selected, deps))
    );
  }
  if (phase === 'candidate' || phase === 'confirmation') {
    if (
      !exactFields(evidence, [
        'stage',
        ...(Object.hasOwn(evidence, 'pullRequest') ? ['pullRequest'] : []),
      ]) ||
      evidence.stage?.cwd !== context.cwd
    )
      return false;
    validateInput('inspect', evidence.stage);
    if (!isDigest(evidence.stage.candidateDigest)) return false;
    const selected = delivery(context, evidence.stage);
    const offer = await resumeOffer(context, evidence.stage, selected, deps);
    if (!offer) return false;
    if (phase === 'candidate' || offer.hiddenProof) return true;
    if (evidence.pullRequest !== undefined) {
      if (
        !Number.isSafeInteger(evidence.pullRequest) ||
        evidence.pullRequest <= 0 ||
        selected.route !== 'pr' ||
        !offer.record ||
        (published
          ? published.pullRequest !== evidence.pullRequest ||
            !(await verifyPublication(context, published, selected, deps))
          : approved === undefined)
      )
        return false;
      const approval = await verifyForgeApproval(context, offer.record, evidence.pullRequest, deps);
      return approval.decision.state === 'approved';
    }
    if (published) return false;
    const receipt = await readReceipt(context, offer.approval, deps, selected.route === 'hidden');
    return receipt.ok && receipt.data?.state === 'approved' && receipt.data.source === 'receipt';
  }
  if (!isDigest(evidence.candidateDigest)) return false;
  const selected = delivery(context, request);
  if (phase === 'delivery' && selected.visibility !== 'hidden') {
    const fields = [
      'candidateDigest',
      'commit',
      ...(selected.route === 'pr' ? ['pullRequest'] : []),
    ];
    if (
      !exactFields(evidence, fields) ||
      !isOid(evidence.commit) ||
      (published &&
        (published.commit !== evidence.commit || published.pullRequest !== evidence.pullRequest))
    )
      return false;
    const result = await verifyActivationRecord(
      {
        cwd: context.cwd,
        targetRef: evidence.commit,
        ...context.policy,
      },
      context.git,
    );
    if (
      result.status !== 'proved' ||
      result.source !== 'tip' ||
      result.record.candidateDigest !== evidence.candidateDigest ||
      result.record.route !== selected.route
    )
      return false;
    if (selected.route === 'pr') {
      return (
        Number.isSafeInteger(evidence.pullRequest) &&
        evidence.pullRequest > 0 &&
        (await pullRequestMatches(
          context,
          evidence.pullRequest,
          selected.target,
          evidence.commit,
          evidence.candidateDigest,
          deps,
        ))
      );
    }
    const target = await visibleProof(context, selected);
    return target.status === 'proved' && target.record.candidateDigest === evidence.candidateDigest;
  }
  const result = await proof(context, selected);
  if (result.status !== 'proved' || result.record.candidateDigest !== evidence.candidateDigest)
    return false;
  if (phase === 'tracker') {
    if (!exactFields(evidence, ['candidateDigest', 'pullRequest'])) return false;
    const state = await reconcile(
      context,
      { mode: 'preview', pullRequest: evidence.pullRequest ?? undefined },
      deps,
    );
    return (
      state.status === 'hidden' ||
      (['complete', 'preview'].includes(state.status) &&
        ['imports', 'labels', 'closures'].every((key) =>
          state[key].every(({ outcome }) => outcome === 'unchanged'),
        ))
    );
  }
  return exactFields(evidence, ['candidateDigest']);
}

async function workingActivationRecord(context, candidateDigest) {
  const { cwd, policy } = context;
  const text = await readWorkingMigrationFile(cwd, policy.recordPath);
  if (!text) return null;
  const record = parseActivationRecord(text.toString('utf8'), policy);
  if (record.candidateDigest !== candidateDigest) return null;
  for (const { path, blob } of record.files) {
    const bytes = await readWorkingMigrationFile(cwd, path);
    if (bytes === null && blob === 'absent') continue;
    if (
      !bytes ||
      createHash(record.objectFormat)
        .update(`blob ${bytes.length}\0`)
        .update(bytes)
        .digest('hex') !== blob
    )
      return null;
  }
  return record;
}

const STALE_CODES = new Set([
  'ACTIVATION_UNREADABLE',
  'APPROVAL_REQUIRED',
  'CANDIDATE_CHANGED',
  'CANDIDATE_CHECK_FAILED',
  'FORGE_UNREADABLE',
  'INVENTORY_CHANGED',
  'MIGRATION_NOT_FRESH',
  'PRIOR_MISMATCH',
  'RESTAMP_UNPROVED',
]);

async function resumeOffer(context, request, selected, deps) {
  try {
    const { staged } = await stage(context, request, deps);
    return { approval: staged.approval, record: staged.record };
  } catch (error) {
    if (!STALE_CODES.has(error.code)) throw error;
    if (
      selected.route !== 'hidden' &&
      !['INVENTORY_CHANGED', 'MIGRATION_NOT_FRESH'].includes(error.code)
    )
      return null;
  }
  const installed = await proof(context, selected);
  if (selected.route === 'hidden') {
    return installed.status === 'proved' &&
      installed.record.candidateDigest === request.candidateDigest
      ? { hiddenProof: true }
      : null;
  }
  if (installed.status === 'unreadable') return null;
  // The working record proves the exact installed bytes. Its second snapshot binds inputs that
  // installation cannot change, including the forge inventory.
  const record = await workingActivationRecord(context, request.candidateDigest);
  if (
    !record ||
    record.route !== selected.route ||
    record.target !== selected.target ||
    !record.details.includes(`Inventory snapshot: ${request.inventoryDigest}`)
  )
    return null;
  const inventory = await collect(context, request.tracker, deps);
  if (
    !record.details.includes(
      RESUME_DETAIL +
        resumeInventoryDigest(inventory, request.proposals, context.policy.recordPath),
    )
  )
    return null;
  const installedPaths = new Set(record.files.map(({ path }) => path));
  const fileDigests = new Map(
    inventory.files
      .filter(
        ({ root }) =>
          root === 'checkout' || inventory.roots.checkout === inventory.roots['runtime-state'],
      )
      .map(({ path, digest }) => [path, digest]),
  );
  if (
    request.proposals.some(
      ({ path, expectedDigest }) =>
        !installedPaths.has(path) && (fileDigests.get(path) ?? 'absent') !== expectedDigest,
    )
  )
    return null;
  const metadata = readTrackerRecordDetail(record.details);
  if (metadata) {
    if ((await trackerRepository(context, deps)) !== metadata.repository) return null;
    for (const closure of metadata.closures) {
      const { snapshot: current } = await closureSnapshot(context, inventory, closure.number, deps);
      if (current.updatedAt !== closure.updatedAt || current.issueDigest !== closure.issueDigest)
        return null;
    }
  }
  return { record, approval: recordOffer(context, record) };
}

function checkpointVerifier(context, deps) {
  let prior;
  return async (checkpoint, { checkpoints }) => {
    const { phase, evidence } = checkpoint;
    const candidateDigest = evidence.stage?.candidateDigest ?? evidence.candidateDigest;
    const inventoryDigest = evidence.stage?.inventoryDigest ?? evidence.inventoryDigest;
    if (
      (prior?.candidateDigest && prior.candidateDigest !== candidateDigest) ||
      (prior?.phase === 'inventory' && prior.inventoryDigest !== inventoryDigest)
    )
      return false;
    try {
      if (!(await verifyCheckpoint(context, checkpoint, deps, checkpoints))) return false;
    } catch (error) {
      if (STALE_CODES.has(error.code)) return false;
      throw error;
    }
    prior = { phase, inventoryDigest, candidateDigest };
    return true;
  };
}

async function migrationPrs(context, target, candidateDigest, deps) {
  const result = await forge(context, deps, 'pr-list', { state: 'all' });
  migrationAssert(
    result.ok && result.data?.complete !== false && Array.isArray(result.data?.result),
    'Cannot read the migration pull request list',
    'FORGE_UNREADABLE',
  );
  const onTarget = result.data.result.filter(
    (item) => item.base === target.replace(/^origin\//u, ''),
  );
  const matches = onTarget.filter((item) => {
    const marker = inspectMigrationPrMarker(item.body);
    return (
      marker.status === 'valid' &&
      marker.recordPath === context.policy.recordPath &&
      marker.candidateDigest === candidateDigest
    );
  });
  return { onTarget, matches };
}

async function findMergedMigrationPr(context, actual, deps, number) {
  if (!context.remote) return null;
  const { record, targetRef, targetCommit } = actual;
  let numbers = [number];
  if (number === undefined) {
    const { matches } = await migrationPrs(context, record.target, record.candidateDigest, deps);
    numbers = matches
      .filter((item) => item.sameRepository === true && item.mergedAt)
      .map((item) => item.number);
  }
  if (numbers.length === 0) return null;
  const readIntroduction = (ref) =>
    verifyActivationRecord(
      { cwd: context.cwd, targetRef: ref, ...context.policy, requireIntroduction: true },
      context.git,
    );
  const active = await readIntroduction(targetCommit);
  if (active.status !== 'proved') return null;
  const transferred = targetRef !== routeRef('pr', record.target);
  let origin = null;
  for (const candidate of numbers) {
    const pr = await readMigrationPullRequest(
      context,
      candidate,
      record.target,
      record.candidateDigest,
      deps,
    );
    if (
      !pr?.mergedAt ||
      !['closed', 'merged'].includes(pr.state) ||
      pr.deliveryIdentity.merged !== true ||
      !isOid(pr.mergeCommit)
    )
      continue;

    // A transfer can give the same blob a new introduction on the default branch. The
    // original PR still has to introduce those exact bytes on its own merge history.
    let merged = active;
    if (transferred) {
      merged = await readIntroduction(pr.mergeCommit);
      if (merged.reason === 'target-ref-missing') {
        await fetchApprovalObjects(context, pr.mergeCommit, deps);
        merged = await readIntroduction(pr.mergeCommit);
      }
      if (merged.status !== 'proved' || merged.recordBlob !== active.recordBlob) continue;
    }

    let evidence;
    if (pr.mergeCommit !== merged.introduction) {
      const { headSha } = pr.deliveryIdentity;
      evidence = await readForgeApprovalEvidence(context, candidate, deps, headSha);
      if (evidence.trusted !== true || evidence.commitsComplete !== true) continue;
      let head = await readIntroduction(headSha);
      if (head.reason === 'target-ref-missing') {
        await fetchPullRequestCommit(context, candidate, headSha, deps);
        head = await readIntroduction(headSha);
      }
      if (
        head.status !== 'proved' ||
        head.recordBlob !== merged.recordBlob ||
        !(await verifyRebasedActivationRange(
          {
            cwd: context.cwd,
            objectFormat: record.objectFormat,
            originalHead: headSha,
            originalIntroduction: head.introduction,
            originalCommits: evidence.commits,
            mergedHead: pr.mergeCommit,
            mergedIntroduction: merged.introduction,
          },
          context.git,
        ))
      )
        continue;
    }
    migrationAssert(
      !origin,
      'Multiple merged PRs introduced the migration record',
      'LEDGER_CONFLICT',
    );
    origin = { pr, evidence };
  }
  return origin;
}

async function recoverPublication(context, request, deps, recordedPr) {
  const selected = delivery(context, request);
  if (selected.route !== 'pr') return null;
  const { candidateDigest } = request;
  const head = await verifyActivationRecord(
    { cwd: context.cwd, targetRef: 'HEAD', ...context.policy },
    context.git,
  );
  const localCandidate =
    head.status === 'proved' &&
    head.source === 'tip' &&
    head.record.candidateDigest === candidateDigest;
  const branch = localCandidate
    ? await optionalGit(context, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
    : null;
  let pullRequest = recordedPr;
  if (pullRequest === undefined) {
    const { onTarget, matches } = await migrationPrs(
      context,
      selected.target,
      candidateDigest,
      deps,
    );
    migrationAssert(
      matches.length < 2 &&
        (matches.length === 1 ||
          !branch ||
          !onTarget.some(
            (item) =>
              item.state === 'open' &&
              typeof item.head === 'string' &&
              (item.head === branch || item.head.endsWith(`:${branch}`)),
          )),
      'An existing pull request needs manual reconciliation before publication',
      'LEDGER_CONFLICT',
    );
    if (matches.length === 0) return null;
    pullRequest = matches[0].number;
  }
  migrationAssert(
    Number.isSafeInteger(pullRequest) && pullRequest > 0,
    'Invalid migration pull request identity',
    'LEDGER_CONFLICT',
  );
  const envelope = await forge(context, deps, 'pr-read', {
    number: pullRequest,
    deliveryIdentity: true,
  });
  const commit = envelope.data?.result?.deliveryIdentity?.headSha;
  migrationAssert(
    envelope.ok &&
      isOid(commit) &&
      (!localCandidate || head.targetCommit === commit) &&
      (await pullRequestMatches(
        context,
        pullRequest,
        selected.target,
        commit,
        candidateDigest,
        deps,
      )),
    'Existing migration pull request differs from the committed candidate',
    'LEDGER_CONFLICT',
  );
  const found = localCandidate
    ? head
    : await verifyActivationRecord(
        { cwd: context.cwd, targetRef: commit, ...context.policy },
        context.git,
      );
  migrationAssert(
    found.status === 'proved' &&
      found.source === 'tip' &&
      found.record.route === 'pr' &&
      found.record.target === selected.target &&
      found.record.candidateDigest === candidateDigest,
    'Fetch the existing migration PR branch to verify its exact candidate',
    'LEDGER_CONFLICT',
  );
  return {
    candidateDigest,
    commit,
    pullRequest,
    requiresForgeApproval: !found.record.confirmation,
  };
}

async function resumeLedger(context, input, deps) {
  const { cwd, runtimeRoot, runId, restamp } = input;
  const roots = { cwd, runtimeRoot };
  const store = await migrationLedgerStore(roots, context.git);
  const ids = runId === undefined ? await store.runIds() : [runId];
  const runs = [];
  for (const id of ids) {
    const checkpoints = await readMigrationCheckpoints(store, id);
    const stage = checkpoints.find(({ phase }) => phase === 'candidate')?.evidence.stage;
    const inventory = checkpoints[0]?.evidence;
    if (
      runId === undefined &&
      ((stage?.cwd ?? inventory?.cwd) !== cwd ||
        (restamp === true && (stage?.restamp ?? inventory?.restamp) !== true) ||
        (restamp === true && checkpoints.some(({ phase }) => phase === 'activation')))
    )
      continue;
    const result = await migrationLedger(
      'resume',
      { ...roots, runId: id },
      {
        ...context.git,
        verifyCheckpoint: checkpointVerifier(context, deps),
      },
    );
    const published = checkpoints.find(({ phase }) => phase === 'publication')?.evidence;
    const delivered = checkpoints.find(({ phase }) => phase === 'delivery')?.evidence;
    const confirmed = checkpoints.find(({ phase }) => phase === 'confirmation')?.evidence;
    runs.push({ result, id, stage, published, delivered, confirmed });
  }
  const verified = runs.filter(({ result }) => result.status === 'verified');
  const unfinished = verified.filter(
    ({ result }) => !['activation', 'tracker'].includes(result.last.phase),
  );
  const matches = unfinished.length > 0 ? unfinished : verified.length > 0 ? verified : runs;
  migrationAssert(
    matches.length < 2,
    'Multiple migration ledgers match this checkout',
    'LEDGER_CONFLICT',
  );
  if (matches.length === 0) return { status: 'missing', last: null, next: 'inventory' };
  const { result, id, stage, published, delivered, confirmed } = matches[0];
  let publication = published;
  let next = result.next;
  if (
    result.status === 'verified' &&
    (result.last.phase === 'candidate' ||
      (result.last.phase === 'confirmation' && !published && confirmed?.pullRequest))
  ) {
    const recovered = await recoverPublication(context, stage, deps, confirmed?.pullRequest);
    if (recovered) {
      const { requiresForgeApproval, ...evidence } = recovered;
      publication = evidence;
      if (requiresForgeApproval && result.last.phase === 'candidate') next = 'publication';
    }
  }
  const pullRequest = publication?.pullRequest ?? delivered?.pullRequest ?? confirmed?.pullRequest;
  return {
    ...result,
    next,
    runId: id,
    ...(stage ? { stage } : {}),
    ...(publication ? { publication } : {}),
    ...(pullRequest ? { pullRequest } : {}),
  };
}

async function dispatch(operation, input, deps) {
  validateInput(operation, input);
  const context = await migrationContext(input, deps);
  switch (operation) {
    case 'inventory':
    case 'restamp':
      return inventoryOperation(context, input, deps, operation === 'restamp');
    case 'inspect': {
      if (!STAGE.some((field) => Object.hasOwn(input, field))) {
        const selected = delivery(context, input);
        return {
          ...(await migrationState(context, selected, input.restamp === true)),
          delivery: selected,
        };
      }
      const { prepared, staged } = await stage(context, input, deps);
      return {
        ...staged,
        offer: await checkOffer(context, staged, prepared.args.route === 'hidden', deps),
      };
    }
    case 'stage':
      return (await stage(context, input, deps)).staged;
    case 'candidate-digest': {
      const { staged } = await stage(context, input, deps);
      return {
        candidateDigest: staged.candidateDigest,
        approval: staged.approval,
        privateReview: staged.privateReview,
      };
    }
    case 'write':
      return write(context, input, deps);
    case 'record-verify':
      return verifyRecord(context, input, deps);
    case 'local-merge':
      return mergeLocally(context, input, deps);
    case 'activation-verify': {
      const result = await proof(context, delivery(context));
      if (context.layout.hidden && result.status === 'proved') {
        return {
          status: 'proved',
          artifactId: HIDDEN_ACTIVATION_ARTIFACT_ID,
          candidateDigest: result.record.candidateDigest,
        };
      }
      return result;
    }
    case 'activation-resume': {
      migrationAssert(
        context.cwd === context.runtimeRoot,
        'Resume hidden activation at its runtime root',
      );
      const directory = path.join(context.runtimeRoot, '.effective-flow', 'structure');
      const present = await assertDirectoryChain(context.runtimeRoot, directory, {
        allowMissing: true,
      });
      const journal =
        present &&
        (await fs.lstat(path.join(directory, 'activation-journal.json')).catch((error) => {
          if (error.code === 'ENOENT') return null;
          throw error;
        }));
      migrationAssert(
        journal?.isFile(),
        'There is no hidden upgrade journal to resume',
        'HIDDEN_JOURNAL_ABSENT',
      );
      return writeHiddenActivation(
        { runtimeRoot: context.runtimeRoot },
        { runner: context.git.runner },
      );
    }
    case 'ledger-resume':
    case 'ledger-record':
      migrationAssert(
        input.runtimeRoot === context.runtimeRoot,
        'Runtime root differs from the checkout',
      );
      if (operation === 'ledger-resume') return resumeLedger(context, input, deps);
      return migrationLedger('record', input, {
        ...context.git,
        verifyCheckpoint: checkpointVerifier(context, deps),
      });
    case 'reconcile':
      return reconcile(context, input, deps);
  }
}

export async function executeOperation(operation, input, deps = {}) {
  return { ok: true, operation, data: await dispatch(operation, input, deps) };
}

export function errorEnvelope(operation, error) {
  const code = error?.code;
  const safe =
    typeof code === 'string' &&
    /^[A-Z][A-Z_]{3,48}$/u.test(code) &&
    !['EACCES', 'EEXIST', 'EISDIR', 'ELOOP', 'ENOENT', 'ENOTDIR', 'EPERM'].includes(code);
  return {
    ok: false,
    operation: FLOW_UPGRADE_OPERATIONS.includes(operation) ? operation : null,
    error: {
      code: safe ? code : 'INTERNAL_ERROR',
      message: safe ? error.message : 'The migration operation could not complete',
      ...(operation === 'local-merge' && error?.details?.mutationMayHaveSucceeded === true
        ? { mutationMayHaveSucceeded: true, targetOid: error.details.targetOid }
        : {}),
      ...(Array.isArray(error?.changedPaths) ? { changedPaths: error.changedPaths } : {}),
    },
  };
}

export function exitCodeFor(envelope) {
  return envelope.ok ? 0 : envelope.error.code === 'INVALID_INPUT' ? 2 : 1;
}
