// The candidate is an overlay. Only the visible writer installs it.
import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { canonicalJson } from './canonical-json-core.mjs';
import { parseSpec, REQUIREMENT_ID, SPECS_SEGMENT } from './capability-specs-core.mjs';
import {
  HIDDEN_FORCED_VALUES,
  isActivationTarget,
  isSafeBaseRef,
  parseConfigurationDocument,
  TRANSITIONAL_CONFIG_PATHS,
} from './config-resolve-core.mjs';
import {
  ACTIVATION_RECORD_BASENAME,
  ACTIVATION_RECORD_LIMITS,
  activationCandidateDigest,
  formatActivationRecord,
  parseActivationRecord,
} from './flow-upgrade-record-core.mjs';
import { formatTrackerRecordDetail } from './flow-upgrade-tracker-core.mjs';
import {
  HIDDEN_ADR_DIR,
  MAX_FILE_BYTES,
  resolveFoundationLayout,
  sha256,
} from './foundation-core.mjs';
import { normalizePlanText, readIssueHeaders } from './plan-lint-core.mjs';
import { approvalDigest } from './plan-approval-core.mjs';
import {
  assertDirectoryChain,
  git,
  gitBaseEnv,
  gitText,
  O_NOFOLLOW,
  requireToplevel,
} from './runtime-state-guard.mjs';
import {
  HIDDEN_ACTIVATION_ARTIFACT_ID,
  hiddenActivationCandidateDigest,
} from './system-state-writer-core.mjs';

const ABSENT = 'absent';
const DIGEST = /^[a-f0-9]{64}$/u;
const CHECKS = ['system-state', 'capability-specs', 'plan-lint'];
const TRACKER_DETAIL_PREFIX = 'tracker-reconciliation/v1 ';

export class FlowUpgradeCandidateError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'FlowUpgradeCandidateError';
    this.code = code;
  }
}

function requireCandidate(condition, code, message) {
  if (!condition) throw new FlowUpgradeCandidateError(code, message);
}

function invalid(condition, message) {
  requireCandidate(condition, 'INVALID_CANDIDATE', message);
}

function digest(value) {
  return sha256(canonicalJson(value));
}

function isDigest(value) {
  return typeof value === 'string' && DIGEST.test(value);
}

function text(value) {
  return (
    typeof value === 'string' &&
    value.isWellFormed() &&
    value.trim() !== '' &&
    !/[\x00-\x08\x0b-\x1f\x7f]/u.test(value)
  );
}

function relative(value) {
  return (
    text(value) &&
    Buffer.byteLength(value) <= 1024 &&
    !/[\\:\p{Cc}]/u.test(value) &&
    value
      .split('/')
      .every((part) => part && part !== '.' && part !== '..' && !/^\.git$/iu.test(part))
  );
}

function within(file, directory) {
  return directory !== null && file.startsWith(directory + '/');
}

function order(a, b) {
  return a < b ? -1 : Number(a > b);
}

function gitBlob(content, objectFormat) {
  const bytes = Buffer.from(content);
  return createHash(objectFormat).update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

function validatePathSet(paths) {
  const spellings = new Map();
  const leaves = new Set(paths.map((value) => value.normalize('NFC').toLowerCase()));
  invalid(leaves.size === paths.length, 'Candidate paths are duplicate or alias one another');
  for (const file of paths) {
    let prev = null;
    for (let part = file; part !== '.'; part = path.posix.dirname(part)) {
      const key = part.normalize('NFC').toLowerCase();
      invalid(
        !spellings.has(key) || spellings.get(key) === part,
        'Candidate path spellings alias one another',
      );
      invalid(prev === null || !leaves.has(key), 'Candidate paths overlap');
      spellings.set(key, part);
      prev = part;
    }
  }
}

function layoutPolicy(layout) {
  const { dirs, hidden, setupAdr } = layout;
  const directories = [dirs.system, dirs.plan, dirs.concept];
  const adrIndex = dirs.adr ? `${dirs.adr}/index.md` : null;
  const legacy = !hidden ? TRANSITIONAL_CONFIG_PATHS : [];
  const files = [setupAdr, adrIndex, ...legacy].filter(Boolean);
  const recordPath = hidden
    ? HIDDEN_ACTIVATION_ARTIFACT_ID
    : `${dirs.system}/${ACTIVATION_RECORD_BASENAME}`;
  invalid(
    directories.every(relative) && files.every(relative) && relative(setupAdr),
    'Migration layout contains an invalid path',
  );
  return { recordPath, confinement: { directories, files } };
}

function snapshot(inventory, layout) {
  invalid(
    inventory?.schemaVersion === 1 &&
      inventory.visibility === layout.visibility &&
      inventory.roots?.checkout === layout.checkoutRoot &&
      inventory.roots?.['runtime-state'] === layout.runtimeStateRoot &&
      Array.isArray(inventory.files) &&
      Array.isArray(inventory.localPlans) &&
      Array.isArray(inventory.tracker?.issuePlans) &&
      Array.isArray(inventory.tracker?.issues) &&
      Array.isArray(inventory.decisions) &&
      inventory.configuration &&
      isDigest(inventory.inventoryDigest),
    'A matching migration inventory is required',
  );
  const { issuePlans, ...trackerState } = inventory.tracker;
  invalid(
    issuePlans.every(({ body, digest }) => typeof body === 'string' && sha256(body) === digest),
    'An issue-plan body differs from its inventory digest',
  );
  invalid(
    digest({
      visibility: inventory.visibility,
      source: inventory.configuration.source,
      files: inventory.files,
      localPlans: inventory.localPlans,
      decisions: inventory.decisions,
      ...trackerState,
      issuePlans: issuePlans.map(({ body, ...metadata }) => metadata),
    }) === inventory.inventoryDigest,
    'Inventory digest differs from its snapshot',
  );
  const sources = new Map();
  for (const entry of inventory.files) {
    const key = sourceKey(entry);
    invalid(
      !sources.has(key) && isDigest(entry.digest) && inventory.roots[entry.root],
      'Invalid or duplicate inventory file',
    );
    sources.set(key, entry);
  }
  return sources;
}

function sourceKey(source) {
  invalid(
    ['checkout', 'runtime-state'].includes(source?.root) && relative(source.path),
    'Invalid inventory source path',
  );
  return `${source.root}:${source.path}`;
}

function checkedSource(source, sources) {
  const actual = sources.get(sourceKey(source));
  invalid(actual && actual.digest === source.digest, 'Evidence must match a file in the inventory');
  return actual;
}

// Expose stable IDs so a caller can put the inventory's unresolved issue plans before a person.
export function flowUpgradeResolutionId(item) {
  return `issue-plan:${digest(item)}`;
}

function decisionSet(input, inventory, sources) {
  const { items = [], decisions = [], documentedRequirements = [] } = input;
  invalid(
    [items, decisions, documentedRequirements].every(Array.isArray),
    'Invalid migration decisions',
  );
  const proposals = new Map();
  const documented = new Set();
  const closureIssues = new Set();
  for (const item of inventory.decisions) {
    const id = flowUpgradeResolutionId(item);
    proposals.set(id, { id, kind: 'resolution', detail: canonicalJson(item), inventoryItem: item });
  }
  for (const item of items) {
    invalid(
      text(item?.id) && text(item.detail) && !proposals.has(item.id),
      'Invalid or duplicate decision item',
    );
    if (item.kind === 'requirement') {
      invalid(REQUIREMENT_ID.test(item.id), 'A requirement decision must name its requirement ID');
    } else {
      invalid(
        item.kind === 'closure' &&
          Number.isSafeInteger(item.issue) &&
          item.id === `issue:#${item.issue}` &&
          inventory.tracker.issues.some(({ number }) => number === item.issue) &&
          !closureIssues.has(item.issue),
        'A closure must name one inventoried open issue',
      );
      closureIssues.add(item.issue);
    }
    proposals.set(item.id, item);
  }
  for (const item of documentedRequirements) {
    invalid(
      typeof item?.id === 'string' &&
        REQUIREMENT_ID.test(item.id) &&
        !proposals.has(item.id) &&
        !documented.has(item.id),
      'Invalid or duplicate documented requirement',
    );
    const source = checkedSource(item.source, sources);
    invalid(
      ['documentation', 'adr', 'plan-archive'].includes(source.kind),
      'A documented requirement needs evidence of an existing commitment',
    );
    documented.add(item.id);
  }
  const answers = new Map();
  for (const item of decisions) {
    const proposal = proposals.get(item?.id);
    invalid(proposal && !answers.has(item.id), 'Unknown or duplicate migration decision');
    const choices = proposal.kind === 'closure' ? ['close', 'keep'] : ['accept', 'reject'];
    invalid(choices.includes(item.decision), 'Decision does not match the proposal type');
    answers.set(item.id, item.decision);
  }
  return { proposals, answers, documented };
}

function recordedDecisions({ proposals, answers }) {
  const decisions = [];
  const pending = [];
  for (const { id, detail } of proposals.values()) {
    const decision = answers.get(id);
    if (decision === undefined) pending.push(`Pending ${id} — ${detail}`);
    else decisions.push({ id, decision, detail });
  }
  return { decisions, pending };
}

function validateSetup(content, layout, target, baseTarget) {
  const { envelope, envelopeCount, superseded } = parseConfigurationDocument(content);
  invalid(
    envelopeCount === 1 && !superseded,
    'Candidate setup must have one active configuration table',
  );
  const rows = envelope.rows.filter(({ active }) => active);
  const values = (key) => rows.filter((entry) => entry.key?.toLowerCase() === key.toLowerCase());
  const version = values('structure.version');
  invalid(
    version.length === 1 &&
      version[0].key === 'structure.version' &&
      version[0].raw === '2' &&
      values('structure.initialization').length === 0,
    'Candidate setup must declare migration to structure.version 2',
  );
  const visibility = values('visibility');
  invalid(
    layout.hidden
      ? visibility.length === 1 && visibility[0].raw === 'hidden'
      : visibility.length === 0 || (visibility.length === 1 && visibility[0].raw === 'standard'),
    'Candidate setup changes the migration visibility',
  );
  const activation = values('structure.activationTarget');
  invalid(
    layout.hidden || sameBranch(target, baseTarget)
      ? activation.length === 0
      : activation.length === 1 &&
          activation[0].key === 'structure.activationTarget' &&
          activation[0].raw === target &&
          isActivationTarget(target),
    'Candidate setup does not match the approved activation target',
  );
}

function sameBranch(left, right) {
  return left.replace(/^origin\//u, '') === right.replace(/^origin\//u, '');
}

function plannedIssue(proposal, inventory) {
  if (proposal.issuePlan === undefined) return null;
  const { number, commentId } = proposal.issuePlan ?? {};
  const source = inventory.tracker.issuePlans.find(
    (item) =>
      item.number === number &&
      item.commentId === commentId &&
      item.digest === proposal.issuePlan.digest,
  );
  invalid(
    source &&
      proposal.content !== null &&
      !inventory.decisions.some(
        (item) =>
          item.reason === 'invalid-comment-identity' &&
          item.sources.some(
            (evidence) => evidence.number === number && evidence.commentId === commentId,
          ),
      ),
    'Issue-plan import must name a valid, admitted inventory comment',
  );
  const headers = readIssueHeaders(normalizePlanText(proposal.content));
  invalid(
    !headers.error && headers.issue === number && headers.externalIssue === null,
    'Issue-plan import changes its issue identity',
  );
  return source;
}

function legacyPath(file) {
  return TRANSITIONAL_CONFIG_PATHS.includes(file);
}

function planOrConcept(file, dirs) {
  return within(file, dirs.plan) || within(file, dirs.concept);
}

function selectFiles(input, layout, policy, sources, selection) {
  const { inventory, proposals } = input;
  invalid(
    Array.isArray(proposals) &&
      proposals.length > 0 &&
      proposals.length <= ACTIVATION_RECORD_LIMITS.entries,
    'A bounded list of write and delete proposals is required',
  );
  const root = layout.hidden ? 'runtime-state' : 'checkout';
  const { dirs } = layout;
  const { directories, files: exceptions } = policy.confinement;
  const files = [];
  const imports = new Map();
  for (const proposal of proposals) {
    const { path: file, expectedDigest, content, action, decisionId } = proposal ?? {};
    invalid(
      relative(file) &&
        file !== policy.recordPath &&
        (file.endsWith('.md') || legacyPath(file)) &&
        (exceptions.includes(file) || directories.some((directory) => within(file, directory))) &&
        !within(file, `${dirs.plan}/archive`) &&
        file !== `${dirs.plan}/archive`,
      'A proposal falls outside the migration write paths',
    );
    const prior =
      sources.get(sourceKey({ root, path: file })) ??
      (!layout.hidden && legacyPath(file) && layout.checkoutRoot === layout.runtimeStateRoot
        ? sources.get(sourceKey({ root: 'runtime-state', path: file }))
        : undefined);
    invalid(
      prior?.kind !== 'adr' || file === `${dirs.adr}/index.md`,
      'Existing ADRs must be preserved',
    );
    invalid(
      expectedDigest === (prior?.digest ?? ABSENT),
      'A proposal must match its inventory prior digest',
    );
    invalid(
      action === 'delete'
        ? content === null && prior && file !== layout.setupAdr
        : action === 'write' &&
            typeof content === 'string' &&
            content.isWellFormed() &&
            !/[\0\r]/u.test(content) &&
            Buffer.byteLength(content) <= MAX_FILE_BYTES,
      'Invalid migration write or delete proposal',
    );
    invalid(!legacyPath(file) || action === 'delete', 'A legacy configuration may only be removed');
    const isPlan = within(file, dirs.plan);
    const importSource = plannedIssue(proposal, inventory);
    invalid(!importSource || isPlan, 'Issue plans can only be imported into the plan directory');
    if (decisionId !== undefined) {
      const linked = selection.proposals.get(decisionId);
      invalid(
        linked && ['resolution', 'requirement'].includes(linked.kind),
        'Invalid file decision dependency',
      );
      invalid(
        linked.kind !== 'requirement' || within(file, `${dirs.system}/${SPECS_SEGMENT}`),
        'Requirement decisions can only select spec files',
      );
    }
    const conflicts = inventory.decisions.filter((item) =>
      item.sources.some(
        (source) =>
          (source.root === root && source.path === file) ||
          (importSource &&
            source.number === importSource.number &&
            source.commentId === importSource.commentId),
      ),
    );
    if (conflicts.length > 0) {
      if (decisionId === undefined) continue;
      invalid(
        conflicts.every((item) => flowUpgradeResolutionId(item) === decisionId),
        'An unresolved issue plan cannot be selected by an unrelated decision',
      );
    } else {
      invalid(
        selection.proposals.get(decisionId)?.kind !== 'resolution',
        'Issue resolution has no matching source',
      );
    }
    if (decisionId !== undefined && selection.answers.get(decisionId) !== 'accept') continue;
    if (importSource) {
      invalid(!imports.has(importSource.number), 'An issue may only import one plan');
      imports.set(importSource.number, {
        number: importSource.number,
        commentId: importSource.commentId,
        path: file,
      });
    }
    if (isPlan && content !== null) {
      const priorPlan = inventory.localPlans.find(
        (plan) => plan.root === root && plan.path === file,
      );
      const header = readIssueHeaders(normalizePlanText(content));
      invalid(
        !header.error &&
          (priorPlan?.issueHeaderError ||
            !priorPlan ||
            (header.issue === priorPlan.issue && header.externalIssue === priorPlan.externalIssue)),
        'A plan rewrite must preserve its inventoried issue identity',
      );
      invalid(
        priorPlan ||
          importSource ||
          !inventory.tracker.issuePlans.some(({ number }) => number === header.issue),
        'An imported issue plan needs an explicit admitted source',
      );
    }
    if (content !== null && within(file, `${dirs.system}/${SPECS_SEGMENT}`)) {
      const { requirements, diagnostics } = parseSpec(content);
      invalid(diagnostics.length === 0, 'A staged capability spec is malformed');
      for (const { id } of requirements) {
        invalid(
          selection.documented.has(id) ||
            (selection.proposals.get(id)?.kind === 'requirement' &&
              selection.answers.get(id) === 'accept'),
          'A staged spec contains a requirement without documented evidence or individual acceptance',
        );
      }
    }
    if (content !== null && planOrConcept(file, dirs)) {
      invalid(
        !/^\s*(?:\*\*)?(?:Intent approval|Absichtsfreigabe)(?:\*\*)?:/imu.test(content),
        'Converted plans and concepts must discard old intent approval',
      );
    }
    files.push({ path: file, expectedDigest, content });
  }
  validatePathSet([...proposals.map((proposal) => proposal.path), policy.recordPath]);
  return {
    files: files.sort((a, b) => order(a.path, b.path)),
    imports: [...imports.values()].sort((a, b) => a.number - b.number),
  };
}

function trackerDetail(metadata, inventory, decisions, imports) {
  const closing = decisions.filter(({ decision }) => decision === 'close');
  invalid(
    closing.every(({ id }) =>
      inventory.decisions.every(
        (item) =>
          `issue:${item.identity}` !== id ||
          decisions.some(
            (decision) =>
              decision.id === flowUpgradeResolutionId(item) && decision.decision === 'accept',
          ),
      ),
    ),
    'An issue-plan conflict must be resolved before closing its issue',
  );
  invalid(
    metadata !== undefined || (closing.length === 0 && imports.length === 0),
    'Tracker imports and closures require reviewed tracker metadata',
  );
  if (metadata === undefined) return [];
  const detail = formatTrackerRecordDetail(metadata);
  const compareImport = (a, b) => a.number - b.number;
  invalid(
    canonicalJson([...metadata.imports].sort(compareImport)) === canonicalJson(imports) &&
      metadata.comments.every((comment) =>
        inventory.tracker.issuePlans.some(
          (source) =>
            source.number === comment.number &&
            source.commentId === comment.commentId &&
            source.digest === comment.digest,
        ),
      ) &&
      metadata.comments.length === inventory.tracker.issuePlans.length &&
      metadata.labels.every(({ number, from }) =>
        inventory.tracker.issues.some(
          (issue) => issue.number === number && issue.labels.includes(from),
        ),
      ) &&
      metadata.closures.every(({ number }) =>
        decisions.some(
          ({ id, decision }) => id === `issue:#${number}` && ['close', 'keep'].includes(decision),
        ),
      ) &&
      closing.every(({ id }) =>
        metadata.closures.some(
          ({ number }) =>
            id === `issue:#${number}` && !imports.some((item) => item.number === number),
        ),
      ),
    'Tracker metadata differs from the admitted inventory or explicit decisions',
  );
  return [detail];
}

function reviewDiscrepancies(discrepancies, salt) {
  invalid(Array.isArray(discrepancies), 'Invalid discrepancy list');
  const details = [];
  const withheld = [];
  for (const item of discrepancies) {
    invalid(
      text(item?.detail) && typeof item.securityRelevant === 'boolean',
      'Invalid discrepancy',
    );
    invalid(
      item.securityRelevant || !item.detail.startsWith(TRACKER_DETAIL_PREFIX),
      'A discrepancy cannot contain tracker instructions',
    );
    (item.securityRelevant ? withheld : details).push(item.detail);
  }
  if (withheld.length === 0) return { details, summary: null, privateReview: null };
  invalid(isDigest(salt), 'Withheld discrepancies require a private random salt');
  withheld.sort(order);
  return {
    details,
    summary: { count: withheld.length, saltedDigest: digest({ salt, withheld }) },
    privateReview: { salt, discrepancies: withheld },
  };
}

function requirePrivateReviewAbsent(value, privateReview) {
  if (privateReview === null) return;
  const protectedText = [privateReview.salt, ...privateReview.discrepancies];
  function containsPrivateText(item) {
    if (typeof item === 'string') return protectedText.some((secret) => item.includes(secret));
    if (Array.isArray(item)) return item.some(containsPrivateText);
    return (
      item !== null && typeof item === 'object' && Object.values(item).some(containsPrivateText)
    );
  }
  requireCandidate(
    !containsPrivateText(value),
    'PRIVATE_DISCLOSURE',
    'A withheld discrepancy or its salt appears in the proposed public content',
  );
}

function verifyDelivery({ route, target, baseTarget }, hidden) {
  const validTarget = (value) => isActivationTarget(value) || isSafeBaseRef(value);
  invalid(
    hidden
      ? route === 'hidden' && target === null && baseTarget === null
      : ['pr', 'local-merge'].includes(route) &&
          validTarget(target) &&
          validTarget(baseTarget) &&
          (sameBranch(target, baseTarget) || isActivationTarget(target)),
    'Invalid migration route or target',
  );
}

function candidateLayout(layout, visibility) {
  if (visibility === undefined || visibility === layout.visibility) return layout;
  invalid(visibility === 'hidden', 'A visible migration needs a visible checkout configuration');
  // First setup can select hidden visibility before a hidden configuration exists on disk. Keep
  // the source inventory unchanged and resolve the destination from the owned hidden paths.
  return {
    ...layout,
    hidden: true,
    visibility: 'hidden',
    root: layout.runtimeStateRoot,
    setupAdr: '.effective-flow/project-setup.md',
    dirs: {
      system: HIDDEN_FORCED_VALUES['system.dir'],
      plan: HIDDEN_FORCED_VALUES['plan.dir'],
      concept: HIDDEN_FORCED_VALUES['concept.dir'],
      adr: HIDDEN_ADR_DIR,
    },
  };
}

async function prepareCandidate(input, deps) {
  const {
    cwd,
    inventory,
    route,
    target,
    baseTarget,
    view,
    details = [],
    discrepancies = [],
  } = input;
  const context = {
    runner: deps.runner,
    env: {
      ...gitBaseEnv(deps.env),
      GIT_NO_LAZY_FETCH: '1',
    },
  };
  invalid(typeof cwd === 'string' && path.isAbsolute(cwd), 'Candidate cwd must be absolute');
  const sourceLayout = await resolveFoundationLayout(cwd, context);
  invalid(
    !sourceLayout.configError &&
      sourceLayout.git &&
      sourceLayout.checkoutRoot === cwd &&
      (await fs.realpath(cwd)) === cwd,
    'Candidate cwd must be the canonical Git checkout root',
  );
  await requireToplevel(context, cwd, 'Migration checkout');
  const layout = candidateLayout(sourceLayout, input.visibility);
  verifyDelivery(input, layout.hidden);
  const policy = layoutPolicy(layout);
  const sources = snapshot(inventory, sourceLayout);
  const selection = decisionSet(input, inventory, sources);
  const { files, imports } = selectFiles(input, layout, policy, sources, selection);
  const setup = files.find((entry) => entry.path === layout.setupAdr);
  invalid(typeof setup?.content === 'string', 'Stage the structure.version 2 setup configuration');
  validateSetup(setup.content, layout, target, baseTarget);
  invalid(
    text(view) &&
      view.split('\n').length <= 40 &&
      Array.isArray(details) &&
      details.every((detail) => text(detail) && !detail.startsWith(TRACKER_DETAIL_PREFIX)),
    'Invalid migration approval view or detail list',
  );
  const salt = input.withheldSalt ?? randomBytes(32).toString('hex');
  const review = reviewDiscrepancies(discrepancies, salt);
  const { decisions, pending } = recordedDecisions(selection);
  const expectedRecordDigest = sources.get(`checkout:${policy.recordPath}`)?.digest ?? ABSENT;
  invalid(
    layout.hidden || input.expectedRecordDigest === expectedRecordDigest,
    'The activation record needs an explicit inventory prior digest',
  );
  const candidateDetails = [
    `Inventory snapshot: ${inventory.inventoryDigest}`,
    ...(!layout.hidden ? [`Record prior: ${expectedRecordDigest}`] : []),
    ...(!layout.hidden ? trackerDetail(input.trackerMetadata, inventory, decisions, imports) : []),
    ...details,
    ...review.details,
    ...pending,
  ];
  requirePrivateReviewAbsent(
    {
      route,
      target,
      view,
      files,
      decisions,
      details: candidateDetails,
      trackerMetadata: input.trackerMetadata,
    },
    review.privateReview,
  );
  const objectFormat = layout.hidden
    ? null
    : await gitText(context, cwd, ['rev-parse', '--show-object-format']);
  invalid(
    layout.hidden || ['sha1', 'sha256'].includes(objectFormat),
    'Unsupported Git object format',
  );
  const record = layout.hidden
    ? null
    : {
        schema: 1,
        structureVersion: 2,
        route,
        target,
        objectFormat,
        view,
        withheld: review.summary,
        files: files.map(({ path, content }) => ({
          path,
          blob: content === null ? ABSENT : gitBlob(content, objectFormat),
        })),
        decisions,
        details: candidateDetails,
      };
  // Hidden activation already binds file bytes and priors. Bind review details, decisions and
  // withheld summary through its approval view, which the hidden provider verifies from the receipt.
  const approvalView = layout.hidden
    ? `${view}\nMigration review digest: ${digest({ decisions, candidateDetails, withheld: review.summary })}`
    : view;
  invalid(approvalView.split('\n').length <= 40, 'Migration approval view exceeds 40 lines');
  const candidateDigest = record
    ? activationCandidateDigest(record, policy)
    : hiddenActivationCandidateDigest(files);
  const result = {
    candidateDigest,
    files,
    policy,
    record,
    expectedRecordDigest,
    review: { decisions, imports, details: candidateDetails, withheld: review.summary },
    privateReview: review.privateReview,
    approval: {
      kind: 'migration',
      recordPath: policy.recordPath,
      view: approvalView,
      payload: { version: 2, candidateDigest },
    },
  };
  return { result, context, layout };
}

// These are the Git attributes that can change LF UTF-8 bytes on add. Do not execute a repository
// clean filter while preparing or verifying a candidate. Text and EOL attributes preserve LF.
async function requireRawBlobs(context, root, files) {
  const contents = new Map(
    files
      .filter(({ content }) => typeof content === 'string')
      .map(({ path, content }) => [path, content]),
  );
  const response = await git(
    context,
    root,
    ['check-attr', '-z', '--stdin', 'filter', 'working-tree-encoding', 'ident'],
    { stdin: [...contents.keys()].join('\0') + '\0' },
  );
  const fields = response.stdout.toString('utf8').split('\0');
  invalid(
    fields.pop() === '' && fields.length === contents.size * 9,
    'Git did not identify the candidate file attributes',
  );
  for (let index = 0; index < fields.length; index += 3) {
    const [file, attribute, value] = fields.slice(index, index + 3);
    const content = contents.get(file);
    invalid(
      content !== undefined &&
        (value === 'unspecified' ||
          value === 'unset' ||
          (attribute === 'ident' && !content.includes('$Id:'))),
      'A Git attribute can transform the staged migration bytes',
    );
  }
}

async function validateOverlay(prepared, validateCandidateTree) {
  const { result, layout } = prepared;
  invalid(typeof validateCandidateTree === 'function', 'A candidate-tree validator is required');
  // The trusted adapter overlays writes and deletions in isolation and returns one verdict per
  // check. Content and diagnostics can be sensitive, so the error exposes only the failing check.
  let validation;
  try {
    validation = await validateCandidateTree(
      structuredClone({
        cwd: layout.checkoutRoot,
        root: layout.root,
        visibility: layout.visibility,
        files: result.files,
        checks: CHECKS,
      }),
    );
  } catch {
    requireCandidate(false, 'CANDIDATE_CHECK_FAILED', 'Could not validate the candidate tree');
  }
  for (const check of CHECKS) {
    requireCandidate(
      validation?.[check] === true,
      'CANDIDATE_CHECK_FAILED',
      `Candidate tree failed ${check}`,
    );
  }
}

export async function stageFlowUpgradeCandidate(input, deps = {}) {
  const prepared = await prepareCandidate(input, deps);
  await preflightPriors(prepared.layout, input.inventory, desiredFiles(prepared.result));
  if (prepared.result.record) {
    const { result, context, layout } = prepared;
    await requireRawBlobs(
      context,
      layout.root,
      desiredFiles(
        result,
        formatActivationRecord(result.record, { ...result.policy, confirmation: '0'.repeat(64) }),
      ),
    );
  }
  await validateOverlay(prepared, deps.validateCandidateTree);
  await preflightPriors(prepared.layout, input.inventory, desiredFiles(prepared.result));
  return prepared.result;
}

export function flowUpgradeCandidateDigest(staged) {
  const candidateDigest =
    staged.record === null
      ? hiddenActivationCandidateDigest(staged.files)
      : activationCandidateDigest(staged.record, staged.policy);
  if (staged.record !== null) {
    const expected = new Map(staged.record.files.map(({ path, blob }) => [path, blob]));
    invalid(
      staged.files.length === expected.size &&
        staged.files.every(({ path, content }) => {
          const blob = content === null ? ABSENT : gitBlob(content, staged.record.objectFormat);
          if (expected.get(path) !== blob) return false;
          expected.delete(path);
          return true;
        }),
      'Staged file bytes do not match the visible candidate',
    );
  }
  invalid(
    candidateDigest === staged.candidateDigest,
    'Staged candidate digest differs from its content',
  );
  return candidateDigest;
}

async function currentFile(root, relativePath) {
  const file = path.join(root, relativePath);
  if (!(await assertDirectoryChain(root, path.dirname(file), { allowMissing: true }))) {
    return { digest: ABSENT };
  }
  let observed;
  try {
    observed = await fs.lstat(file, { bigint: true });
  } catch (error) {
    if (error.code === 'ENOENT') return { digest: ABSENT };
    throw error;
  }
  requireCandidate(observed.isFile(), 'UNSAFE_PATH', 'A migration path is not a regular file');
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NONBLOCK | O_NOFOLLOW);
  try {
    const before = await handle.stat({ bigint: true });
    requireCandidate(
      before.isFile() && before.dev === observed.dev && before.ino === observed.ino,
      'PRIOR_MISMATCH',
      'A migration path changed during inspection',
    );
    const hash = createHash('sha256');
    for await (const chunk of handle.createReadStream({ autoClose: false })) hash.update(chunk);
    const after = await handle.stat({ bigint: true });
    requireCandidate(
      before.ctimeNs === after.ctimeNs &&
        before.mtimeNs === after.mtimeNs &&
        before.size === after.size,
      'PRIOR_MISMATCH',
      'A migration path changed during inspection',
    );
    return { digest: hash.digest('hex'), mode: Number(before.mode & 0o777n) };
  } finally {
    await handle.close();
  }
}

function desiredFiles(staged, recordText) {
  const files = staged.files.map((file) => ({
    ...file,
    digest: file.content === null ? ABSENT : sha256(file.content),
  }));
  if (staged.record !== null) {
    files.push({
      path: staged.policy.recordPath,
      content: recordText,
      digest: recordText === undefined ? undefined : sha256(recordText),
      expectedDigest: staged.expectedRecordDigest,
    });
  }
  return files;
}

async function preflightPriors(layout, inventory, files) {
  const root = layout.root;
  for (const sourceRoot of new Set(Object.values(inventory.roots))) {
    requireCandidate(
      typeof sourceRoot === 'string' && (await fs.realpath(sourceRoot)) === sourceRoot,
      'UNSAFE_PATH',
      'An inventory root is no longer canonical',
    );
  }
  const checked = new Set();
  for (const file of files) {
    const current = await currentFile(root, file.path);
    requireCandidate(
      current.digest === file.expectedDigest,
      'PRIOR_MISMATCH',
      `Inventory prior differs at ${file.path}`,
    );
    checked.add(path.join(root, file.path));
  }
  for (const file of inventory.files) {
    const sourceRoot = inventory.roots[file.root];
    if (checked.has(path.join(sourceRoot, file.path))) continue;
    const current = await currentFile(sourceRoot, file.path);
    requireCandidate(
      current.digest === file.digest,
      'PRIOR_MISMATCH',
      'A migration inventory source changed',
    );
  }
}

async function ensureParents(root, file) {
  const parts = file.split('/').slice(0, -1);
  let directory = root;
  for (const part of parts) {
    await assertDirectoryChain(root, directory);
    directory = path.join(directory, part);
    try {
      await fs.mkdir(directory);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    await assertDirectoryChain(root, directory);
  }
}

async function installFile(root, file, current, changedPaths) {
  const target = path.join(root, file.path);
  async function checkPrior() {
    const latest = await currentFile(root, file.path);
    requireCandidate(
      latest.digest === file.expectedDigest,
      'PRIOR_MISMATCH',
      `Inventory prior differs at ${file.path}`,
    );
  }
  if (file.content === null) {
    await checkPrior();
    await fs.unlink(target);
    changedPaths.push(file.path);
    return;
  }
  await ensureParents(root, file.path);
  const temporary = path.join(
    path.dirname(target),
    `.flow-upgrade-${randomBytes(16).toString('hex')}.tmp`,
  );
  const handle = await fs.open(temporary, 'wx', current.mode ?? 0o666);
  try {
    try {
      await handle.writeFile(file.content);
      if (current.mode !== undefined) await handle.chmod(current.mode);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await checkPrior();
    if (current.digest === ABSENT) await fs.link(temporary, target);
    else await fs.rename(temporary, target);
    changedPaths.push(file.path);
  } finally {
    await fs.unlink(temporary).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}

async function withVisibleWriteLock(context, root, apply) {
  const directory = await gitText(context, root, ['rev-parse', '--absolute-git-dir']);
  invalid(
    path.isAbsolute(directory) && (await fs.realpath(directory)) === directory,
    'Migration requires a canonical Git metadata directory',
  );
  const lock = path.join(directory, 'effective-flow-visible-upgrade.lock');
  try {
    await fs.mkdir(lock, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new FlowUpgradeCandidateError(
      'WRITE_BUSY',
      'A visible migration write holds the checkout lock. Retry after it completes. After interruption, verify no writer is active before clearing effective-flow-visible-upgrade.lock in the worktree Git directory.',
    );
  }
  try {
    return await apply();
  } finally {
    await fs.rmdir(lock);
  }
}

// Replay the stage input from the private snapshot, with its original withheldSalt. The trusted
// approval adapter verifies the exact repository, record identity, view and payload for the route.
// It returns a plan-approval decision envelope. For a PR awaiting forge review, a trusted
// publish-for-review authorization can install the exact draft but cannot authorize a merge.
export async function writeVisibleFlowUpgradeCandidate(input, deps = {}) {
  invalid(input.route !== 'hidden', 'Visible write requires a visible migration route');
  invalid(isDigest(input.candidateDigest), 'Write requires the reviewed candidate digest');
  const prepared = await prepareCandidate(input, deps);
  const { result, layout, context } = prepared;
  requireCandidate(
    input.candidateDigest === flowUpgradeCandidateDigest(result),
    'CANDIDATE_CHANGED',
    'The reviewed candidate digest changed',
  );
  invalid(typeof deps.verifyApproval === 'function', 'A migration approval verifier is required');
  const expectedApproval = approvalDigest(result.approval);
  const verification = await deps.verifyApproval({
    cwd: layout.checkoutRoot,
    route: input.route,
    target: input.target,
    ...result.approval,
  });
  const decision = verification?.data;
  requireCandidate(
    verification?.ok === true &&
      decision?.state === 'approved' &&
      decision.kind === 'migration' &&
      decision.artifactId === result.approval.recordPath &&
      decision.digest === expectedApproval &&
      (decision.source === 'receipt' ||
        (input.route === 'pr' &&
          ['native-review', 'approval-comment', 'publish-for-review'].includes(decision.source))),
    'APPROVAL_REQUIRED',
    'The exact migration candidate requires attributable approval',
  );
  const confirmation = decision.source === 'receipt' ? expectedApproval : '';
  const recordText = formatActivationRecord(result.record, { ...result.policy, confirmation });
  const record = parseActivationRecord(recordText, result.policy);
  const recordBlob = gitBlob(recordText, record.objectFormat);
  const files = desiredFiles(result, recordText);
  return withVisibleWriteLock(context, layout.root, async () => {
    await requireRawBlobs(context, layout.root, files);
    const before = [];
    for (const file of files) before.push(await currentFile(layout.root, file.path));
    const summary = {
      recordPath: result.policy.recordPath,
      recordBlob,
      candidateDigest: record.candidateDigest,
    };
    if (files.every((file, index) => before[index].digest === file.digest)) {
      return { status: 'no-change', changedPaths: [], ...summary };
    }
    await preflightPriors(layout, input.inventory, files);
    await validateOverlay(prepared, deps.validateCandidateTree);
    await preflightPriors(layout, input.inventory, files);
    const changedPaths = [];
    try {
      for (const [index, file] of files.entries()) {
        if (before[index].digest === file.digest) continue;
        await installFile(layout.root, file, before[index], changedPaths);
      }
      for (const file of files) {
        requireCandidate(
          (await currentFile(layout.root, file.path)).digest === file.digest,
          'WRITE_FAILED',
          `Could not verify the installed bytes at ${file.path}`,
        );
      }
    } catch (cause) {
      const error = new FlowUpgradeCandidateError(
        'WRITE_FAILED',
        'Visible migration write stopped. Inspect the worktree before retrying.',
        { cause },
      );
      error.changedPaths = changedPaths;
      throw error;
    }
    return { status: 'written', changedPaths, ...summary };
  });
}
