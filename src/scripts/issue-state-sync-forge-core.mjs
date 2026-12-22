// Reads and writes behind `issue-state-sync.mjs`: gathers the facts `issue-state-sync-core.mjs`
// projects, and carries out its write list through the existing remote-tracker operations.
//
// The prose contract is `shared/issue-state-sync.md`. `plan` reads and returns the writes; `apply`
// reads again and performs them. Both read every fact fresh: the target branch and the plan pull
// requests through `readPlanInventory`, approvals through `plan-approval verify` without this
// machine's receipt, and a merged delivery through `pr-merged-plan-evidence`. `discover` is
// `issue-state-sync-discover-core.mjs`, `advance` `issue-state-sync-mark-core.mjs`.
//
// One call judges the plans of one target branch, `baseBranch`. A plan targets the branch of its
// `**Base branch:**` header, else `delivery.baseBranch`, else the repository default branch. A plan
// of another branch keeps its recorded entry and, while it is open, keeps the issue open.
//
// A failed read makes the affected issue `blocked` with no write, never an assumed empty state. A
// failed write is a reported result recorded in the status comment, and never touches a plan.

import path from 'node:path';
import { carriesLabel } from './config-resolve-core.mjs';
import {
  ReadFailure,
  fetchHeads,
  gitReader,
  inventoryReport,
  linkedPlans,
  planBlobAt,
  planFacts,
  referenceMatches,
  unreadableNames,
  validateInput as validateRepositoryInput,
} from './issue-plan-core.mjs';
import { executeOperation as planApprovalOperation } from './plan-approval-core.mjs';
import { bodyHash } from './remote-tracker-core.mjs';
import { runnerAuthored, selectRunnerRecord } from './issue-intake-core.mjs';
import {
  CLOSE_UNCONFIRMED,
  RecordInvalidError,
  externalInstructions,
  issueWrites,
  projectIssueState,
  readStatusComment,
  renderStatusComment,
} from './issue-state-sync-core.mjs';
import { discoverIssues } from './issue-state-sync-discover-core.mjs';
import { advanceMark } from './issue-state-sync-mark-core.mjs';
import {
  IssueStateSyncError,
  MAX_ENTRIES,
  closedKeys,
  invalid,
  isNumber,
  isObject,
  issueNotFound,
  openPlanPath,
  STILL_CARRIED,
  readConfiguration,
  readDefaultBase,
  readInventory,
  readLogin,
  readMerge,
  readSquashAttempts,
  requireVerifiedSquash,
  requireRoles,
  skipReason,
  squashDeliveryCheck,
  trackerReader,
} from './issue-state-sync-session-core.mjs';

export { IssueStateSyncError, STILL_CARRIED };
export const ISSUE_STATE_SYNC_OPERATIONS = Object.freeze(['discover', 'plan', 'apply', 'advance']);
const EXTERNAL_PHASES = Object.freeze(['unstarted', 'started', 'terminal']);
const READABLE_STATUSES = Object.freeze(['open', 'implemented']);
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

// ---------------------------------------------------------------------------------------------
// Input

// An event names the one fact the reads cannot know: which plan a run starts or delivers, and which
// pull request was just merged. Publication, approval and discard need none.
function validateEvent(value, planDir, field) {
  if (value === undefined) return null;
  const { type } = closedKeys(value, ['type', 'plan', 'branch', 'pullRequest'], field);
  const allowed = {
    started: ['type', 'plan', 'branch', 'pullRequest'],
    delivery: ['type', 'plan', 'pullRequest'],
    merged: ['type', 'pullRequest'],
  }[type];
  if (allowed === undefined) invalid(`${field}.type must be started, delivery or merged`, field);
  closedKeys(value, allowed, field);
  const event = { type };
  if (type !== 'started' || value.pullRequest !== undefined) {
    if (!isNumber(value.pullRequest)) invalid(`${field}.pullRequest must be a number`, field);
    event.pullRequest = value.pullRequest;
  }
  if (type !== 'merged') {
    const name = typeof value.plan === 'string' ? path.posix.basename(value.plan) : '';
    const paths = [`${planDir}/${name}`, `${planDir}/archive/${name}`];
    if (!/^[^\p{Cc}]+\.md$/u.test(name) || !paths.includes(value.plan)) {
      invalid(`${field}.plan must be a Markdown file directly in planDir or its archive`, field);
    }
    event.plan = paths[0];
  }
  if (value.branch !== undefined) {
    if (
      typeof value.branch !== 'string' ||
      value.branch.length > 255 ||
      !/^[^\s\p{Cc}~^:?*[\\]+$/u.test(value.branch)
    ) {
      invalid(`${field}.branch must be a branch name`, field);
    }
    event.branch = value.branch;
  }
  return event;
}

function validateExternal(value, field) {
  const keys = ['login', 'phase', 'comments', 'capabilities'];
  closedKeys(value, keys, field);
  if (typeof value.login !== 'string' || value.login === '') {
    invalid(`${field}.login must name the account of the connection`, field);
  }
  if (!EXTERNAL_PHASES.includes(value.phase)) {
    invalid(`${field}.phase must be one of ${EXTERNAL_PHASES.join(', ')}`, field);
  }
  const capabilities = closedKeys(
    value.capabilities ?? {},
    ['commentCreate', 'commentUpdateById'],
    `${field}.capabilities`,
  );
  const comments = value.comments ?? [];
  if (
    !Array.isArray(comments) ||
    comments.some(
      (comment) =>
        !isObject(comment) ||
        !['string', 'number'].includes(typeof comment.id) ||
        typeof comment.body !== 'string' ||
        typeof comment.author?.login !== 'string',
    )
  ) {
    invalid(`${field}.comments must list { id, body, author: { login } }`, field);
  }
  return { login: value.login, phase: value.phase, comments, capabilities };
}

async function validateInput(input, runner) {
  closedKeys(input, ['cwd', 'runtimeRoot', 'planDir', 'baseBranch', 'entries'], 'input');
  const { entries } = input;
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > MAX_ENTRIES) {
    invalid(`entries must list 1 to ${MAX_ENTRIES} issues`, 'entries');
  }
  entries.forEach((entry, index) =>
    closedKeys(entry, ['reference', 'event', 'external'], `entries[${index}]`),
  );
  const { references, ...repository } = await validateRepositoryInput(
    {
      cwd: input.cwd,
      planDir: input.planDir,
      baseBranch: input.baseBranch,
      ...(input.runtimeRoot === undefined ? {} : { runtimeRoot: input.runtimeRoot }),
      references: entries.map((entry) => entry.reference),
    },
    runner,
  );
  if (new Set(references.map((reference) => JSON.stringify(reference))).size < references.length) {
    invalid('entries names an issue twice', 'entries');
  }
  return {
    ...repository,
    entries: references.map((reference, index) => ({
      reference,
      event: validateEvent(entries[index].event, repository.planDir, `entries[${index}].event`),
      external:
        entries[index].external === undefined
          ? null
          : validateExternal(entries[index].external, `entries[${index}].external`),
    })),
  };
}

// ---------------------------------------------------------------------------------------------
// Reads

// The reads all entries of one call share. `refreshFor` drops them when they were made for an
// earlier entry and returns whether a second read can now show more; `report` is what the last
// inventory could not use.
function createSession({ input, configuration, reader, deps, references }) {
  let inventory = null;
  let planPulls = null;
  let readFor = null;
  let report = { unreadable: [], ignoredPullRequests: [] };
  return {
    input,
    configuration,
    reader,
    deps,
    async inventory(entry) {
      if (inventory === null) {
        readFor = entry;
        inventory = readInventory(input, references, reader, { ...deps, revisions: true });
      }
      const current = await inventory;
      report = inventoryReport(current);
      return current;
    },
    // Every plan pull request, whatever its state.
    planPulls: () => (planPulls ??= reader.read('pr-list', { state: 'all', planMarker: true })),
    refreshFor(entry) {
      if (readFor === entry) return false;
      inventory = null;
      planPulls = null;
      return true;
    },
    report: () => report,
  };
}

async function readCarrier(reader, number, baseBranch) {
  const pull = await reader.read('pr-read', { number, omitBody: true });
  const merged = pull.state === 'merged' || typeof pull.mergedAt === 'string';
  return {
    number,
    state: merged ? 'merged' : pull.state === 'open' ? 'open' : 'closed',
    branch: typeof pull.head === 'string' ? pull.head : null,
    // Anyone can open a pull request from a fork, so one never publishes a plan here.
    own: pull.sameRepository === true,
    onTarget: pull.base === baseBranch,
  };
}

// A plan as one commit holds it, open or archived: `{ path, status, linked, base }`, null when
// absent, or `unreadable`. `base` is null when the header names no valid branch.
async function planAt(git, commit, planPath, { reference, input, blocker }) {
  const blob = await planBlobAt(git, commit, planPath, blocker);
  if (blob === null) return null;
  const facts = planFacts(await git(['cat-file', 'blob', blob.oid], blocker), input.defaultBase);
  if (facts === null || !READABLE_STATUSES.includes(facts.status)) return 'unreadable';
  return {
    path: blob.path,
    status: facts.status,
    linked: referenceMatches(facts, reference),
    base: facts.base,
  };
}

// Whether the target commit this call reads already contains a merge. An unknown commit is not
// proven, so it does not.
async function targetContains(git, commit, targetOid) {
  if (typeof commit !== 'string' || !OBJECT_ID.test(commit)) return false;
  try {
    await git(['merge-base', '--is-ancestor', commit, targetOid], 'target-read-failed');
    return true;
  } catch (error) {
    if (!(error instanceof ReadFailure)) throw error;
    return false;
  }
}

// The merged plan pull request of a plan on the target: the one whose evidence approves it.
async function mergedPlanPullRequest(session, planPath) {
  const numbers = (await session.planPulls())
    .filter(
      (pull) =>
        pull.planPrMarker === planPath &&
        pull.sameRepository === true &&
        pull.base === session.input.baseBranch &&
        (pull.state === 'merged' || typeof pull.mergedAt === 'string'),
    )
    .map((pull) => pull.number);
  return numbers.length === 0 ? null : Math.max(...numbers);
}

async function verifyApproval({ input, deps }, planPath, commit, pullRequest) {
  if (pullRequest === null) return { state: 'absent', source: null };
  const verify =
    deps.verifyApproval ??
    ((payload) =>
      planApprovalOperation('verify', payload, { runner: deps.runner, forgeOnly: true }));
  const envelope = await verify({
    cwd: input.cwd,
    kind: 'plan',
    artifactDir: input.planDir,
    file: planPath,
    runtimeRoot: input.runtimeRoot,
    commit,
    pullRequest,
  });
  if (envelope?.ok !== true) {
    return { state: 'blocked', source: null, blocker: envelope?.error?.code ?? 'INTERNAL' };
  }
  const { state, source, blocker } = envelope.data;
  return { state, source, ...(blocker === undefined ? {} : { blocker }) };
}

// The pull requests of this repository that carry or carried one plan, and whether they leave its
// state undecided: `{ carriers, undecided, behind }`. `behind` is whether a fresher target read may
// decide it.
async function planCarriers(context, planPath, { inPull, known, target }) {
  const {
    git,
    heads,
    carriers,
    event,
    input,
    reader,
    reference,
    targetOid,
    merges,
    attempts,
    check,
  } = context;
  const found = [];
  let undecided = false;
  if (inPull !== undefined) {
    // A copy without a readable status states neither an open nor a delivered plan.
    if (!READABLE_STATUSES.includes(inPull.status)) undecided = true;
    else {
      found.push({
        number: inPull.pullRequest,
        state: 'open',
        branch: inPull.headBranch,
        commit: inPull.commit,
        onTarget: inPull.baseMatches,
        plan: {
          path: inPull.archived ? planPath.replace(/([^/]+)$/, 'archive/$1') : planPath,
          status: inPull.status,
          linked: true,
          base: inPull.base,
        },
      });
    }
  }
  const named = [known?.planPullRequest, known?.delivery];
  if (event?.plan === planPath) named.push(event.pullRequest);
  for (const number of new Set(named)) {
    const carrier = carriers.get(number);
    if (carrier === undefined || !carrier.own || number === inPull?.pullRequest) continue;
    const commit = heads.get(number) ?? null;
    const blocker = 'forge-read-failed';
    const plan =
      commit === null ? null : await planAt(git, commit, planPath, { reference, input, blocker });
    if (plan === 'unreadable') undecided = true;
    found.push({ ...carrier, commit, plan: plan === 'unreadable' ? null : plan });
  }
  const published =
    target !== null || found.some(({ state, plan }) => state === 'open' && plan !== null);
  if (published) return { carriers: found, undecided: false, behind: false };
  // Neither the target nor an open pull request holds the plan. That reads as discarded, unless a
  // merge took it into another branch or onto a target commit this call has not seen.
  let behind = false;
  for (const { number, state, onTarget } of found) {
    if (state !== 'merged') continue;
    if (!onTarget) undecided = true;
    else {
      const merge =
        merges.find((entry) => entry.number === number) ??
        (await readMerge(reader, input, reference, number, attempts, check));
      if (!(await targetContains(git, merge.commit, targetOid))) behind = true;
    }
  }
  return { carriers: found, undecided: undecided || behind, behind };
}

// Everything the projection needs about one issue. Pull requests are read before the target branch,
// so a merge in between shows the plan on the target and never as discarded. The target read may be
// an earlier entry's, though; `behind` then says that it lacks a merge this issue already has.
async function gatherFacts(session, entry) {
  const { input, configuration, reader, deps } = session;
  const { reference, event, external } = entry;
  const thread =
    external === null
      ? {
          login: session.login,
          issue: await reader.read('issue-read', { number: reference.issue }),
          comments: await reader.read('issue-comments-read', { number: reference.issue }),
        }
      : { login: external.login, issue: null, comments: external.comments };
  const { record } = readStatusComment(thread.comments, thread.login, reference);
  const recorded = new Map(
    (record?.plans ?? []).map((plan) => [openPlanPath(input.planDir, plan.path), plan]),
  );
  // Another branch's merges and pull requests decide nothing here.
  const judged = [...recorded.values()].filter((plan) => plan.base === input.baseBranch);

  const numbers = new Set(event?.pullRequest === undefined ? [] : [event.pullRequest]);
  for (const plan of judged) {
    for (const number of [plan.planPullRequest, plan.delivery]) {
      if (number !== null && !record.settled.includes(number)) numbers.add(number);
    }
  }
  const carriers = new Map();
  for (const number of numbers) {
    carriers.set(number, await readCarrier(reader, number, input.baseBranch));
  }
  const inventory = await session.inventory(entry);
  const { targetOid } = inventory;
  // A claim precedes its merge request. Read attempts after pinning the target and carrier
  // states, so a concurrent merge first observed by those reads cannot bypass the verdict.
  const attempts = await readSquashAttempts(input, session.repository, deps);
  const check = squashDeliveryCheck(input, targetOid, deps);
  const checkNumber = (number) =>
    requireVerifiedSquash(
      attempts.find((attempt) => attempt.number === number),
      check,
    );
  await checkNumber(event?.pullRequest);
  for (const plan of judged) {
    await checkNumber(plan.delivery);
    await checkNumber(plan.planPullRequest);
  }
  // A plan pull request can itself merge as the delivery, with no `delivery` in the record; while
  // the target still holds its plan as open, its merge only published it and is not read.
  const openOnTarget = new Set(
    inventory.plans
      .filter((plan) => plan.location === 'target' && plan.status === 'open')
      .map((plan) => plan.path),
  );
  const deliveries = new Set(
    judged.flatMap((plan) =>
      [plan.delivery, openOnTarget.has(plan.path) ? null : plan.planPullRequest].filter(
        (number) => number !== null && !record.settled.includes(number),
      ),
    ),
  );
  if (event?.pullRequest !== undefined) deliveries.add(event.pullRequest);
  const merges = [];
  for (const number of deliveries) {
    if (carriers.get(number)?.state !== 'merged') continue;
    merges.push(await readMerge(reader, input, reference, number, attempts, check));
  }

  const linked = linkedPlans(inventory, reference);
  const git = gitReader(deps.runner, input.cwd);
  const candidates = new Set([
    ...recorded.keys(),
    ...linked.map((plan) => openPlanPath(input.planDir, plan.path)),
  ]);
  if (event?.plan !== undefined) candidates.add(event.plan);
  for (const merge of merges) merge.candidates.forEach((file) => candidates.add(file));

  const targetPlans = new Map();
  for (const attempt of attempts) {
    for (const { original: planPath } of attempt.plans) {
      if (candidates.has(planPath)) await requireVerifiedSquash(attempt, check);
      if (!targetPlans.has(planPath)) {
        targetPlans.set(
          planPath,
          await planAt(git, targetOid, planPath, {
            reference,
            input,
            blocker: 'target-read-failed',
          }),
        );
      }
      const target = targetPlans.get(planPath);
      if (target?.linked !== true) continue;
      await requireVerifiedSquash(attempt, check);
      if (target.base === input.baseBranch && target.status === 'implemented') {
        candidates.add(planPath);
        if (
          !record?.settled.includes(attempt.number) &&
          !merges.some((item) => item.number === attempt.number)
        ) {
          merges.push(await readMerge(reader, input, reference, attempt.number, attempts, check));
        }
      }
    }
  }

  const heads = await fetchHeads(
    git,
    [...carriers.values()]
      .filter((carrier) => carrier.state === 'open' && carrier.own)
      .map((carrier) => carrier.number),
    'forge-read-failed',
  );
  const context = {
    git,
    heads,
    carriers,
    event,
    input,
    reader,
    reference,
    targetOid,
    merges,
    attempts,
    check,
  };

  const plans = [];
  const openLinks = new Set(linked.map((plan) => openPlanPath(input.planDir, plan.path)));
  // A revision of a linked plan in an open pull request, marked or not, is still pending work.
  // A plan archived on the target changes under its archive path; its open path names it elsewhere.
  const archiveDirectory = `${input.planDir}/archive/`;
  for (const { path: changed } of inventory.revisions ?? []) {
    const archived =
      changed.startsWith(archiveDirectory) && !changed.slice(archiveDirectory.length).includes('/');
    const revised = archived
      ? `${input.planDir}/${changed.slice(archiveDirectory.length)}`
      : changed;
    if (candidates.has(revised)) {
      openLinks.add(revised);
    }
  }
  const undelivered = new Set();
  let behind = false;
  for (const planPath of candidates) {
    const known = recorded.get(planPath) ?? null;
    const blocker = 'target-read-failed';
    const read = targetPlans.has(planPath)
      ? targetPlans.get(planPath)
      : await planAt(git, targetOid, planPath, { reference, input, blocker });
    const target = read === 'unreadable' ? null : read;
    // A merge evidence candidate of another issue is no plan of this one.
    if (known === null && event?.plan !== planPath && target?.linked === false) continue;
    const inPull = linked.find(
      (plan) =>
        openPlanPath(input.planDir, plan.path) === planPath && plan.location === 'pull-request',
    );
    const own = await planCarriers(context, planPath, { inPull, known, target });
    const copy = target ?? own.carriers.find((carrier) => carrier.plan !== null)?.plan;
    const base = copy === undefined ? (known?.base ?? input.baseBranch) : copy.base;
    if (base !== input.baseBranch) {
      plans.push({ path: planPath, recordedPath: known?.path, elsewhere: true, base });
      if (known?.state === 'open') openLinks.add(planPath);
      continue;
    }
    if (read === null || target?.status === 'open') undelivered.add(planPath);
    behind ||= own.behind;
    const delivers = merges.find((merge) => merge.candidates.includes(planPath));
    // A run that starts on the plan's own pull request has no delivery yet; a delivery event states
    // one, also where that pull request continues as the delivery.
    const isDelivery =
      event?.plan === planPath &&
      event.pullRequest !== undefined &&
      (event.type === 'delivery' || event.pullRequest !== inPull?.pullRequest);
    const facts = {
      path: planPath,
      recordedPath: known?.path,
      unreadable: read === 'unreadable' || own.undecided,
      target,
      carriers: own.carriers.filter((carrier) => carrier.plan !== null || carrier.state !== 'open'),
      planPullRequest: inPull?.pullRequest ?? null,
      delivery: delivers?.number ?? (isDelivery ? event.pullRequest : null),
      approval: null,
    };
    if (target?.linked && target.status === 'open') {
      const planPull = await mergedPlanPullRequest(session, planPath);
      facts.planPullRequest ??= planPull;
      facts.approval = await verifyApproval(session, target.path, targetOid, planPull);
    } else if (target === null) {
      const carrier = facts.carriers.find((item) => item.state === 'open');
      if (carrier?.plan?.linked && carrier.plan.status === 'open') {
        facts.approval = carrier.onTarget
          ? await verifyApproval(session, carrier.plan.path, carrier.commit, carrier.number)
          : { state: 'blocked', source: null, blocker: 'plan-pull-request-base-mismatch' };
      }
    }
    plans.push(facts);
  }
  for (const merge of merges) {
    if (!merge.onTarget || merge.outcome !== 'evaluated') continue;
    if (!merge.candidates.some((file) => undelivered.has(file))) continue;
    if (await targetContains(git, merge.commit, targetOid)) continue;
    merge.outcome = 'target-behind';
    behind = true;
  }
  const delivered = new Set(
    plans
      .filter((plan) => plan.target?.linked && plan.target.status === 'implemented')
      .map((plan) => plan.path),
  );
  // A caller may pass the branch a pull request merged into, such as a stacked one. When every plan
  // of the issue targets another branch, that merge delivered none of them.
  const elsewhere =
    event?.type === 'merged' && plans.length > 0 && plans.every((plan) => plan.elsewhere)
      ? (plans.find((plan) => merges.some((merge) => merge.candidates.includes(plan.path))) ??
        plans[0])
      : null;
  return {
    behind,
    reference,
    elsewhere,
    baseBranch: input.baseBranch,
    language: configuration.language,
    repository: session.repository,
    login: thread.login,
    roles: configuration.roles,
    issue:
      external === null
        ? {
            closed: thread.issue.state !== 'open',
            labels: thread.issue.labels,
            reopened: thread.issue.stateReason === 'reopened',
          }
        : { closed: external.phase === 'terminal', labels: [], reopened: false },
    comments: thread.comments,
    plans,
    merges: merges.map(({ candidates: files, commit: _commit, ...merge }) => ({
      ...merge,
      carried: files.filter((file) => delivered.has(file)),
    })),
    openLinks: [...openLinks],
    // One on the target counts unless its broken header clearly names another issue.
    suspects: inventory.unreadable.flatMap((plan) => {
      const named = unreadableNames(plan, reference);
      return named === true || (named === null && plan.location === 'target')
        ? [{ path: plan.path, named: named === true }]
        : [];
    }),
    event: event?.type === 'started' ? { started: event } : null,
  };
}

// ---------------------------------------------------------------------------------------------
// Writes

// Whether a write that reported a failure took effect anyway, or null when that cannot be read: a
// timeout after the forge accepted it must not become a second comment or a wrong ownership entry.
async function tookEffect(write, projection, reader) {
  const { number } = write.input;
  try {
    if (write.step === 'closing-reason' || write.step === 'status-comment') {
      const comments = await reader.read('issue-comments-read', { number });
      const wanted = write.input.payload.body.trim();
      return comments.some(
        (comment) =>
          comment.body.replace(/\r\n?/g, '\n').trim() === wanted &&
          runnerAuthored(comment.author, projection.facts.login),
      );
    }
    const issue = await reader.read('issue-read', { number });
    if (write.step === 'close') return issue.state !== 'open';
    const [label] = write.input.payload.labels ?? [write.input.payload.label];
    return carriesLabel(issue.labels, [label]) === (write.step === 'label-add');
  } catch (error) {
    if (!(error instanceof ReadFailure)) throw error;
    return null;
  }
}

// Performs one projection's writes in their listed order and settles the record on what happened:
// - the reason comment precedes the close, and a failed one leaves the issue open;
// - the status comment states every earlier failure, and without it no label is added, because its
//   ownership could not be recorded;
// - a role whose old label could not be removed after a changed mapping gets no new one, so its claim
//   stands and the next run moves it;
// - the labels are read once more right before each add, and one that a person set in between is not
//   added;
// - one more update of the comment confirms the claims of the adds and withdraws the failed ones. It
//   is tried twice, because no later run can prove that a label it left unconfirmed is the mirror's.
// Returns `{ written, failed, notAttempted, reports }`; a report names each added label that stays
// unowned.
async function performWrites(projection, reader) {
  const written = [];
  const failed = [];
  const notAttempted = [];
  const reports = [];
  const outcome = { closeFailed: false, failedRemovals: [], failedAdds: [], failure: null };
  const { issue: number } = projection.facts.reference;
  const fail = (operation, target, code, recordedCode = code) => {
    failed.push({ operation, ...(target === null ? {} : { target }), code });
    // A failed close is what lets the next run repeat it, so nothing later replaces it here.
    if (outcome.failure?.operation === 'issue-close') return;
    outcome.failure = { operation, target, code: recordedCode.slice(0, 64) };
  };
  // With `final` false a failure is not recorded, because the caller tries once more.
  const attempt = async (write, { final = true } = {}) => {
    const envelope = await reader.write(write.operation, write.input);
    const target = write.input.payload?.label ?? write.input.payload?.labels?.[0] ?? null;
    const effect = envelope?.ok === true || (await tookEffect(write, projection, reader));
    if (effect === true) {
      written.push({ operation: write.operation, ...(target === null ? {} : { target }) });
      return true;
    }
    if (!final) return false;
    const code = envelope?.error?.code ?? 'INTERNAL';
    const unconfirmed = write.step === 'close' && effect === null;
    fail(write.operation, target, code, unconfirmed ? CLOSE_UNCONFIRMED : code);
    return false;
  };
  const skip = (write, reason) =>
    notAttempted.push({
      operation: write.operation,
      ...(write.role ? { role: write.role } : {}),
      ...(reason === undefined ? {} : { reason }),
    });
  // The issue as the forge states it now, or null after a reported failed read.
  const readIssue = async () => {
    try {
      return await reader.read('issue-read', { number });
    } catch (error) {
      if (!(error instanceof ReadFailure)) throw error;
      fail('issue-read', null, error.detail ?? 'READ_FAILED');
      return null;
    }
  };

  const writes = issueWrites(projection);
  const closing = projection.closing.close !== null;
  let closes = closing;
  if (closing) {
    // The plan step may be minutes old by now, so the state is read once more right before.
    const issue = await readIssue();
    closes = issue !== null;
    if (issue?.state === 'open') {
      for (const write of writes.filter((item) =>
        ['closing-reason', 'close'].includes(item.step),
      )) {
        if (closes) closes = await attempt(write);
        else skip(write);
      }
    }
    outcome.closeFailed = !closes;
  }
  for (const write of writes.filter((item) => item.step === 'label-remove')) {
    // The marker of a running implementation leaves only with the close.
    if (closing && !closes && write.role === 'inProgress') {
      skip(write);
      outcome.failedRemovals.push(write.role);
    } else if (!(await attempt(write))) outcome.failedRemovals.push(write.role);
  }

  const adds = [];
  for (const write of writes.filter((item) => item.step === 'label-add')) {
    if (outcome.failedRemovals.includes(write.role)) skip(write, 'label-remove-failed');
    else adds.push(write);
  }
  const status = writes.find((item) => item.step === 'status-comment');
  let current = projection.comment?.action === 'update' ? projection.comment : null;
  const writeStatus = async (body, options) => {
    const write =
      current === null
        ? {
            step: 'status-comment',
            operation: 'issue-comment',
            input: { number, payload: { body } },
          }
        : {
            step: 'status-comment',
            operation: 'issue-comment-update',
            input: {
              number,
              commentId: current.id,
              expectedBodyHash: bodyHash(current.body),
              payload: { body },
            },
          };
    return attempt(write, options);
  };
  // The comment as the forge returns it now: a created one has no known ID yet.
  const confirm = async (final) => {
    try {
      const comments = await reader.read('issue-comments-read', { number });
      current = selectRunnerRecord(comments, 'issue-state', projection.facts.login).record;
    } catch (error) {
      if (!(error instanceof ReadFailure)) throw error;
      current = null;
    }
    if (current !== null) return writeStatus(renderStatusComment(projection, outcome), { final });
    if (final)
      failed.push({ operation: 'issue-comment-update', code: 'STATUS_COMMENT_UNREADABLE' });
    return false;
  };
  if (status !== undefined) {
    const body = renderStatusComment(projection, { ...outcome, unconfirmed: true });
    if (!(await writeStatus(body))) {
      adds.forEach((write) => skip(write));
      return { written, failed, notAttempted, reports };
    }
  } else if (outcome.failure !== null && projection.ownComment !== null) {
    current = projection.ownComment;
    await writeStatus(renderStatusComment(projection, outcome));
  }
  for (const write of adds) {
    const create = writes.find((item) => item.step === 'label-create' && item.role === write.role);
    const created = await reader.write(create.operation, create.input);
    if (created?.ok !== true) {
      fail('label-create', create.input.payload.name, created?.error?.code ?? 'INTERNAL');
      outcome.failedAdds.push(write.role);
      skip(write);
      continue;
    }
    const issue = await readIssue();
    if (issue === null || carriesLabel(issue.labels, write.input.payload.labels)) {
      outcome.failedAdds.push(write.role);
      skip(write, issue === null ? undefined : 'label-already-set');
    } else if (!(await attempt(write))) outcome.failedAdds.push(write.role);
  }
  if (adds.length > 0 && projection.writable && !(await confirm(false)) && !(await confirm(true))) {
    for (const { role, input } of adds) {
      if (outcome.failedAdds.includes(role)) continue;
      reports.push({ code: 'label-unowned', role, label: input.payload.labels[0] });
    }
  }
  return { written, failed, notAttempted, reports };
}

// ---------------------------------------------------------------------------------------------
// Operations

async function syncEntry(operation, session, entry) {
  let facts = await gatherFacts(session, entry);
  let projection = facts.elsewhere === null ? projectIssueState(facts) : null;
  // The repository was read for an earlier entry: a close, and a state that read cannot decide, are
  // taken from a fresh one.
  if ((facts.behind || projection?.closing.close) && session.refreshFor(entry)) {
    facts = await gatherFacts(session, entry);
    projection = facts.elsewhere === null ? projectIssueState(facts) : null;
  }
  if (projection === null) {
    return {
      reference: entry.reference,
      outcome: 'skipped',
      reason: 'plan-targets-other-branch',
      // The issue has a plan, so its state is the mirror's alone, only not through this branch.
      planLinked: true,
      plan: facts.elsewhere.path,
      base: facts.elsewhere.base,
    };
  }
  const shown = {
    reference: entry.reference,
    plans: projection.plans.map(
      ({ path: file, base, state, approval, planPullRequest, delivery, started }) => ({
        path: file,
        base,
        state,
        approval,
        planPullRequest,
        delivery,
        started,
      }),
    ),
    close: projection.closing.close?.number ?? null,
    note: projection.closing.note,
    reports: projection.reports,
  };
  if (entry.external !== null) {
    const { instructions, reports, settled } = externalInstructions(projection, {
      ...entry.external,
      states: session.configuration.states,
    });
    return {
      ...shown,
      outcome: instructions.length === 0 ? 'unchanged' : 'instructions',
      instructions,
      reports: [...shown.reports, ...reports],
      settled,
    };
  }
  // The merges the record settles once every write succeeded: what an `unchanged` or `applied`
  // result's record holds, so a caller can tell a settled delivery from an issue that stays open.
  // `writable` false: no record of the runner's own holds the rest.
  const forge = { ...shown, settled: projection.closing.settled, writable: projection.writable };
  const writes = issueWrites(projection);
  if (writes.length === 0) return { ...forge, outcome: 'unchanged', writes };
  if (operation === 'plan') return { ...forge, outcome: 'planned', writes };
  const performed = await performWrites(projection, session.reader);
  return {
    ...forge,
    outcome: performed.failed.length === 0 ? 'applied' : 'partial',
    ...performed,
    reports: [...shown.reports, ...performed.reports],
  };
}

// `{ ok, operation, data: { results, unreadable, ignoredPullRequests } }` with one result per entry,
// in order. `outcome` is `skipped`, `unchanged`, `planned`, `applied`, `partial`, `instructions` or
// `blocked`. Only an invalid input or an unusable configuration makes the whole call fail.
export async function executeOperation(operation, rawInput = {}, deps = {}) {
  try {
    if (!ISSUE_STATE_SYNC_OPERATIONS.includes(operation)) {
      invalid(`unknown operation: ${operation}`);
    }
    if (typeof deps.runner !== 'function') invalid('issue-state-sync requires a process runner');
    if (operation === 'discover') {
      return { ok: true, operation, data: await discoverIssues(rawInput, deps) };
    }
    if (operation === 'advance') {
      return { ok: true, operation, data: await advanceMark(rawInput, deps) };
    }
    const input = await validateInput(rawInput, deps.runner);
    const configuration = await readConfiguration(input, deps);
    const skips = input.entries.map((entry) => skipReason(configuration, entry.reference));
    const active = input.entries.filter((_, index) => skips[index] === null);
    for (const entry of active) {
      if ((entry.external === null) === (configuration.mode === 'external')) {
        invalid('external must be given exactly for an external issue', 'entries');
      }
    }
    if (active.length > 0) requireRoles(configuration);
    const session = createSession({
      input,
      configuration,
      reader: trackerReader(input, configuration, deps),
      deps,
      references: active.map((entry) => entry.reference),
    });
    let blocked = null;
    if (active.length > 0) {
      try {
        session.repository = await session.reader.read('repository-resolve');
        input.defaultBase = await readDefaultBase(configuration, session.reader);
        if (configuration.mode === 'remote') session.login = await readLogin(session.reader);
      } catch (error) {
        if (!(error instanceof ReadFailure)) throw error;
        blocked = error;
      }
    }
    const results = [];
    for (const [index, entry] of input.entries.entries()) {
      const { reference } = entry;
      if (skips[index] !== null) {
        results.push({ reference, outcome: 'skipped', reason: skips[index] });
        continue;
      }
      try {
        if (blocked !== null) throw blocked;
        results.push(await syncEntry(operation, session, entry));
      } catch (error) {
        if (error instanceof RecordInvalidError) {
          results.push({ reference, outcome: 'blocked', blocker: 'record-invalid', detail: null });
          continue;
        }
        if (!(error instanceof ReadFailure)) throw error;
        if (issueNotFound(error)) {
          results.push({ reference, outcome: 'skipped', reason: 'issue-not-found' });
          continue;
        }
        const { blocker, detail } = error;
        results.push({ reference, outcome: 'blocked', blocker, detail });
      }
    }
    return { ok: true, operation, data: { results, ...session.report() } };
  } catch (error) {
    return errorEnvelope(operation, error);
  }
}

export function errorEnvelope(operation, error) {
  const code = ['INVALID_INPUT', 'CONFIGURATION_INVALID'].includes(error?.code)
    ? error.code
    : 'INTERNAL';
  return {
    ok: false,
    operation: ISSUE_STATE_SYNC_OPERATIONS.includes(operation) ? operation : null,
    error: {
      code,
      message: error?.message ?? 'unexpected issue-state-sync failure',
      ...(code !== 'INTERNAL' && Object.keys(error.details ?? {}).length > 0
        ? { details: error.details }
        : {}),
    },
  };
}

export function exitCodeFor(envelope) {
  if (envelope.ok) return 0;
  return envelope.error.code === 'INVALID_INPUT' ? 2 : 1;
}
