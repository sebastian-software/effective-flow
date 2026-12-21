// The plan an issue is implemented from: the core behind `issue-plan.mjs`.
//
// The prose contract is `shared/issue-plan-gate.md`. Two read-only operations take a list of issue
// references and answer each of them from one shared read of the repository and the forge:
// - `lookup`: which published open plan names the issue in its header, first on the configured
//   target branch, then in the open plan pull requests. Outcomes: LOOKUP_OUTCOMES.
// - `gate`: the lookup plus `plan-approval verify` on a linked plan. Only `approved` routes; every
//   other state or outcome is a skip that names its reason (GATE_SKIP_REASONS).
// A read that fails is never an assumed empty result: it makes the outcome `blocked` with the
// failed read as `blocker`. Nothing here writes to the forge, and Git only fetches: the
// remote-tracking refs of the target and of a branch a plan names, and, without any ref,
// pull-request head objects.
//
// The target of one plan is its own `**Base branch:**` header, else the configured branch; every
// returned plan states it as `base`, and that branch is what a caller implements from and targets.
//
// `lookupOutcome` and `gateDecision` are pure, so both decisions are testable without a forge;
// `readPlanInventory` and the Git readers are shared with `issue-state-sync-forge-core.mjs`.

import path from 'node:path';
import {
  MAX_PLAN_BYTES,
  classifyPlanText,
  externalIssueValueValid,
  planForgeFields,
} from './plan-lint-core.mjs';
import { executeOperation as planApprovalOperation } from './plan-approval-core.mjs';
import { executeOperation as trackerOperation } from './remote-tracker-core.mjs';
import { archivePathFor } from './pr-delivery-git-core.mjs';
import { asBuffer, gitBaseEnv, runGit } from './runtime-state-guard.mjs';

export const ISSUE_PLAN_OPERATIONS = Object.freeze(['lookup', 'gate']);
export const LOOKUP_OUTCOMES = Object.freeze([
  'linked',
  'no-linked-plan',
  'several-linked-plans',
  'plan-revision-pending',
  'blocked',
]);
export const GATE_SKIP_REASONS = Object.freeze([
  'absent',
  'stale',
  'invalid',
  'blocked',
  'no-linked-plan',
  'several-linked-plans',
  'plan-revision-pending',
]);
// What clears a skip that neither a review nor a plan run clears, by its blocker, else its reason:
// - `retarget`: the plan sits on, or its pull request targets, another branch than the plan names;
// - `retry`: a read failed, so a fresh run can succeed unchanged;
// - `resolve`: a person merges or closes the named pull requests, or keeps one of the named plans.
const OTHER_REMEDIES = Object.freeze({
  'plan-base-mismatch': 'retarget',
  'plan-pull-request-base-mismatch': 'retarget',
  'target-read-failed': 'retry',
  'forge-read-failed': 'retry',
  'verify-failed': 'retry',
  'plan-pull-request-delivered': 'resolve',
  'plan-revision-pending': 'resolve',
  'several-linked-plans': 'resolve',
});
const VERIFY_SKIP_STATES = Object.freeze(['absent', 'stale', 'invalid', 'blocked']);
const WORKFLOW_TOOLS = Object.freeze({
  Feature: 'build',
  Bugfix: 'fix',
  Refactoring: 'refactor',
  Documentation: 'docs',
});
const MAX_REFERENCES = 200;
const GIT_TIMEOUT_MS = 30_000;
const FETCH_TIMEOUT_MS = 120_000;
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export class IssuePlanError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'IssuePlanError';
    this.code = code;
    this.details = details;
  }
}

// A repository or forge read that failed; `readPlanInventory` turns it into the `blocked` outcome.
export class ReadFailure extends Error {
  constructor(blocker, detail = null) {
    super(blocker);
    this.blocker = blocker;
    this.detail = detail;
  }
}

function invalid(message, field) {
  throw new IssuePlanError('INVALID_INPUT', message, field === undefined ? {} : { field });
}

// ---------------------------------------------------------------------------------------------
// Pure decisions

// Whether a plan's header facts name the referenced issue.
export const referenceMatches = (facts, reference) =>
  reference.issue !== undefined
    ? facts.issue === reference.issue
    : facts.externalIssue === reference.externalIssue;

// Every published plan whose header names the issue, whatever its status: the issue-state
// projection reads these, the gate only the open ones among them.
export function linkedPlans(inventory, reference) {
  return inventory.plans.filter((plan) => referenceMatches(plan, reference));
}

// The lookup outcome of one reference, from an inventory `readPlanInventory` returned:
// `{ outcome, plan?, plans?, pullRequests?, blocker?, detail? }`. An archived or implemented plan
// is no candidate. A plan on the target and the same path in an open pull request are one plan
// under revision, not two.
export function lookupOutcome(inventory, reference) {
  if (inventory.blocker !== undefined) {
    return {
      outcome: 'blocked',
      blocker: inventory.blocker,
      ...(inventory.detail ? { detail: inventory.detail } : {}),
    };
  }
  const linked = linkedPlans(inventory, reference);
  const open = linked.filter((plan) => plan.status === 'open' && !plan.archived);
  const paths = new Set(open.map((plan) => plan.path));
  if (paths.size > 1) return { outcome: 'several-linked-plans', plans: open };
  if (paths.size === 0) {
    // Without one readable status a linked plan is neither open nor delivered, and never "no plan".
    const unclear = linked.filter((plan) => !['open', 'implemented'].includes(plan.status));
    if (unclear.length > 0) {
      const pullRequests = unclear.flatMap((plan) => plan.pullRequest ?? []);
      return {
        outcome: 'blocked',
        blocker: 'plan-status-unclear',
        plan: unclear[0],
        ...(pullRequests.length > 0 ? { pullRequests } : {}),
      };
    }
    // A plan pull request that already carries the implemented plan is a delivery under way.
    const delivered = linked.filter((plan) => plan.location === 'pull-request');
    if (delivered.length === 0) {
      // Linked plans that are not open are named, never candidates.
      return { outcome: 'no-linked-plan', ...(linked.length > 0 ? { plans: linked } : {}) };
    }
    return {
      outcome: 'blocked',
      blocker: 'plan-pull-request-delivered',
      pullRequests: delivered.map((plan) => plan.pullRequest),
    };
  }
  const [planPath] = paths;
  if (inventory.targetPaths.includes(planPath)) {
    const pullRequests = [
      ...new Set([
        ...open.filter((plan) => plan.location === 'pull-request').map((plan) => plan.pullRequest),
        ...inventory.revisions
          .filter((revision) => revision.path === planPath)
          .map((revision) => revision.pullRequest),
      ]),
    ].sort((a, b) => a - b);
    const plan = open.find((entry) => entry.location === 'target') ?? open[0];
    return pullRequests.length > 0
      ? { outcome: 'plan-revision-pending', plan, pullRequests }
      : { outcome: 'linked', plan };
  }
  if (open.length > 1) return { outcome: 'several-linked-plans', plans: open };
  return { outcome: 'linked', plan: open[0] };
}

// The gate decision of one reference from its lookup result and, for a linked plan, the
// `plan-approval verify` envelope: `{ route: true, plan, workflow, line }` or
// `{ route: false, reason, recommend, ... }`. `recommend` names what can clear the skip: one of
// OTHER_REMEDIES, else the tool `review` once one plan is known and the tool `plan` otherwise.
export function gateDecision(lookup, envelope) {
  if (lookup.outcome !== 'linked') {
    const { outcome, ...rest } = lookup;
    const known = lookup.plan === undefined ? 'plan' : 'review';
    return {
      route: false,
      reason: outcome,
      recommend: OTHER_REMEDIES[lookup.blocker ?? outcome] ?? known,
      ...rest,
    };
  }
  const { plan } = lookup;
  const skip = (reason, extra) => ({
    route: false,
    reason,
    recommend: OTHER_REMEDIES[extra.blocker] ?? 'review',
    plan,
    ...extra,
  });
  if (plan.base === null) return skip('blocked', { blocker: 'plan-base-invalid' });
  if (plan.baseMatches === false) {
    return skip('blocked', { blocker: 'plan-pull-request-base-mismatch' });
  }
  if (envelope?.ok !== true) {
    return skip('blocked', {
      blocker: 'verify-failed',
      detail: typeof envelope?.error?.code === 'string' ? envelope.error.code : 'INTERNAL',
    });
  }
  const decision = envelope.data;
  // The decision must be about exactly the committed plan bytes this lookup read.
  if (
    decision.kind !== 'plan' ||
    decision.artifactId !== path.posix.basename(plan.path, '.md') ||
    decision.commit !== plan.commit
  ) {
    return skip('blocked', { blocker: 'decision-binding-mismatch' });
  }
  const shown = {
    line: decision.line,
    ...(decision.blocker === undefined ? {} : { blocker: decision.blocker }),
  };
  if (decision.state !== 'approved') {
    return VERIFY_SKIP_STATES.includes(decision.state)
      ? skip(decision.state, shown)
      : skip('blocked', { blocker: 'verify-failed' });
  }
  if (plan.workflow === null) return skip('blocked', { blocker: 'workflow-unroutable' });
  return { route: true, plan, workflow: plan.workflow, line: decision.line };
}

// ---------------------------------------------------------------------------------------------
// Reads

export function gitReader(runner, cwd) {
  const context = { runner, env: gitBaseEnv() };
  return async (args, blocker, options = { timeoutMs: GIT_TIMEOUT_MS }) => {
    const result = await runGit(context, cwd, args, options);
    if (result?.error || result?.status !== 0) throw new ReadFailure(blocker, `git ${args[0]}`);
    return asBuffer(result.stdout);
  };
}

function planText(bytes) {
  if (bytes.length > MAX_PLAN_BYTES) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

// What a plan's header says, or null without one readable issue header. `base` is the branch of its
// `**Base branch:**` header on `origin`, else `defaultBase`, and null when that header is malformed.
export function planFacts(bytes, defaultBase) {
  const text = planText(bytes);
  if (text === null) return null;
  const facts = classifyPlanText(text);
  if (facts.issueHeaderError !== null) return null;
  return {
    status: facts.status,
    issue: facts.issue,
    externalIssue: facts.externalIssue,
    workflow: WORKFLOW_TOOLS[planForgeFields(text).workflow] ?? null,
    base:
      facts.baseBranchError === null
        ? (facts.baseBranch?.replace(/^origin\//, '') ?? defaultBase)
        : null,
  };
}

// The malformed issue header lines of a plan `planFacts` cannot read, or null when its text itself
// is unreadable. They decide nothing but whether the plan may name an issue.
function issueHeaderLines(bytes) {
  const lines = planText(bytes)?.split(/\r\n|\n|\r/);
  if (lines === undefined) return null;
  const end = lines.findIndex((line) => /^#{2,6}\s/.test(line));
  return lines
    .slice(0, end === -1 ? undefined : end)
    .filter((line) => /^\*\*(?:External issue|Issue):\*\*/.test(line))
    .join('\n');
}

// Whether an entry of `inventory.unreadable` names the issue: true, false, or null when its text
// cannot be read at all.
export function unreadableNames({ header }, reference) {
  if (header === null) return null;
  if (reference.externalIssue !== undefined) return header.includes(reference.externalIssue);
  return (header.match(/\d+/g) ?? []).some((digits) => Number(digits) === reference.issue);
}

// The inventory's findings as a caller reports them, without the untrusted header text.
export const inventoryReport = ({ unreadable, ignoredPullRequests }) => ({
  unreadable: unreadable.map(({ header: _header, ...entry }) => entry),
  ignoredPullRequests,
});

// The regular Markdown files directly in one directory of a commit, as `{ path, oid }`.
export async function planBlobs(git, commit, directory, blocker) {
  const listing = (await git(['ls-tree', '-z', commit, '--', `${directory}/`], blocker)).toString(
    'utf8',
  );
  return listing.split('\0').flatMap((entry) => {
    const match = entry.match(/^100(?:644|755) blob ([0-9a-f]+)\t(.+)$/s);
    return match && match[2].endsWith('.md') ? [{ path: match[2], oid: match[1] }] : [];
  });
}

// The branch a plan without a `**Base branch:**` header targets.
const defaultBaseOf = (input) => input.defaultBase ?? input.baseBranch;

// Fetches one branch of `origin` into its remote-tracking ref and returns the commit it names. The
// ref follows a rewritten branch too, as git's default refspec does.
async function fetchBranch(git, branch) {
  const blocker = 'target-read-failed';
  const ref = `refs/remotes/origin/${branch}`;
  await git(['fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:${ref}`], blocker, {
    timeoutMs: FETCH_TIMEOUT_MS,
    processGroup: true,
  });
  return (await git(['rev-parse', '--verify', `${ref}^{commit}`], blocker)).toString('utf8').trim();
}

async function readTarget(git, input, inventory, provedLocalTargetOid) {
  const blocker = 'target-read-failed';
  const commit = provedLocalTargetOid ?? (await fetchBranch(git, input.baseBranch));
  inventory.targetOid = commit;
  for (const blob of await planBlobs(git, commit, input.planDir, blocker)) {
    inventory.targetPaths.push(blob.path);
    const bytes = await git(['cat-file', 'blob', blob.oid], blocker);
    const facts = planFacts(bytes, defaultBaseOf(input));
    if (facts === null) {
      const header = issueHeaderLines(bytes);
      inventory.unreadable.push({ location: 'target', path: blob.path, header });
      continue;
    }
    inventory.plans.push({
      location: 'target',
      path: blob.path,
      archived: false,
      commit,
      ...facts,
    });
  }
}

// The blob a commit holds for a plan, at its open path or else in the archive, or null.
export async function planBlobAt(git, commit, planPath, blocker) {
  for (const file of [planPath, archivePathFor(planPath)]) {
    const blobs = await planBlobs(git, commit, path.posix.dirname(file), blocker);
    const blob = blobs.find((entry) => entry.path === file);
    if (blob !== undefined) return blob;
  }
  return null;
}

// Fetches the heads of the named pull requests as objects only and returns their OIDs. Their refs
// come from `ls-remote` first, so every later read names one exact commit.
export async function fetchHeads(git, numbers, blocker) {
  const heads = new Map();
  if (numbers.length === 0) return heads;
  const refs = numbers.map((number) => `refs/pull/${number}/head`);
  const listing = (
    await git(['ls-remote', 'origin', ...refs], blocker, {
      timeoutMs: FETCH_TIMEOUT_MS,
      processGroup: true,
    })
  ).toString('utf8');
  for (const line of listing.split('\n')) {
    const match = line.match(/^([0-9a-f]+)\trefs\/pull\/(\d+)\/head$/);
    if (match && OBJECT_ID.test(match[1])) heads.set(Number(match[2]), match[1]);
  }
  if (numbers.some((number) => !heads.has(number))) throw new ReadFailure(blocker, 'git ls-remote');
  await git(
    [
      'fetch',
      '--quiet',
      '--no-tags',
      '--no-write-fetch-head',
      '--no-recurse-submodules',
      'origin',
      ...refs,
    ],
    blocker,
    { timeoutMs: FETCH_TIMEOUT_MS, processGroup: true },
  );
  return heads;
}

async function readPullRequests(git, input, references, inventory, deps) {
  const blocker = 'forge-read-failed';
  const envelope = await deps.tracker(
    'pr-list',
    { cwd: input.cwd, state: 'open', omitBody: true },
    { runner: deps.runner },
  );
  const listed = envelope?.ok === true ? envelope.data?.result : undefined;
  if (!Array.isArray(listed)) throw new ReadFailure(blocker, envelope?.error?.code ?? null);
  if (listed.some((pull) => !Number.isSafeInteger(pull.number) || pull.number < 1)) {
    throw new ReadFailure(blocker, 'pr-list');
  }
  // A foreign head never links a plan and never holds one back: anyone can open such a pull
  // request. A listing that does not state the fact counts as foreign, as plan discovery does.
  const own = listed.filter((pull) => pull.sameRepository === true);
  const marked = own.filter((pull) => typeof pull.planPrMarker === 'string');
  inventory.ignoredPullRequests = listed
    .filter((pull) => pull.sameRepository !== true && typeof pull.planPrMarker === 'string')
    .map((pull) => pull.number);
  // A revision of a linked plan can arrive in any pull request, so those heads are read as soon as
  // a requested issue has a linked plan, an implemented one included: a reconciliation that closes
  // the issue must see a revision still pending in a pull request without a plan marker.
  // A plan archived on the target is no inventory plan, so a caller that closes issues asks for the
  // revisions of every reference with `deps.revisions`.
  const revisable =
    deps.revisions === true ||
    references.some((reference) => linkedPlans(inventory, reference).length > 0);
  const heads = await fetchHeads(
    git,
    (revisable ? own : marked).map((pull) => pull.number),
    blocker,
  );
  for (const pull of marked) {
    const commit = heads.get(pull.number);
    const found = await planBlobAt(git, commit, pull.planPrMarker, blocker);
    const bytes = found && (await git(['cat-file', 'blob', found.oid], blocker));
    const facts = bytes && planFacts(bytes, defaultBaseOf(input));
    if (!facts) {
      inventory.unreadable.push({
        location: 'pull-request',
        path: pull.planPrMarker,
        pullRequest: pull.number,
        header: bytes && issueHeaderLines(bytes),
      });
      continue;
    }
    inventory.plans.push({
      location: 'pull-request',
      path: pull.planPrMarker,
      archived: found.path !== pull.planPrMarker,
      commit,
      pullRequest: pull.number,
      headBranch: pull.head,
      pullRequestBase: pull.base,
      baseMatches: pull.base === facts.base,
      ...facts,
    });
  }
  if (!revisable) return;
  // Every own pull request whose head was fetched, for a plan that targets another branch.
  inventory.ownHeads = own.map(({ number, base }) => ({ number, base, head: heads.get(number) }));
  await readRevisions(git, input, inventory, input.baseBranch, inventory.targetOid);
}

// Adds the plan-directory paths the open pull requests into `base` change.
async function readRevisions(git, { planDir }, inventory, base, baseOid) {
  const blocker = 'forge-read-failed';
  for (const { number, head } of inventory.ownHeads.filter((pull) => pull.base === base)) {
    const mergeBase = (await git(['merge-base', baseOid, head], blocker)).toString('utf8').trim();
    const pathspec = `:(literal)${planDir}/`;
    const changed = (
      await git(
        ['diff', '--name-only', '-z', '--no-renames', mergeBase, head, '--', pathspec],
        blocker,
      )
    ).toString('utf8');
    for (const file of changed.split('\0').filter(Boolean)) {
      inventory.revisions.push({ path: file, pullRequest: number });
    }
  }
}

// Holds a linked plan that targets another branch than the configured one against that branch: a
// plan the configured target holds routes only when its own target holds the same bytes and no open
// pull request there changes it, and one in a pull request only when its own target does not hold
// that path yet. Returns the lookup, corrected where that fails.
async function checkOwnBase(git, input, inventory, lookup) {
  const { plan } = lookup;
  if (lookup.outcome !== 'linked' || plan.base === null || plan.baseMatches === false) {
    return lookup;
  }
  if (plan.base === input.baseBranch) return lookup;
  try {
    const commit = await fetchBranch(git, plan.base);
    const blobAt = async (oid) =>
      (await planBlobs(git, oid, path.posix.dirname(plan.path), 'target-read-failed')).find(
        (blob) => blob.path === plan.path,
      )?.oid;
    const held = await blobAt(commit);
    let pullRequests = [];
    if (plan.location === 'pull-request') {
      if (held !== undefined) pullRequests = [plan.pullRequest];
    } else {
      if (held === undefined || held !== (await blobAt(plan.commit))) {
        return { outcome: 'blocked', blocker: 'plan-base-mismatch', plan };
      }
      const there = { ownHeads: inventory.ownHeads, revisions: [] };
      await readRevisions(git, input, there, plan.base, commit);
      pullRequests = there.revisions
        .filter((revision) => revision.path === plan.path)
        .map((revision) => revision.pullRequest);
    }
    return pullRequests.length > 0
      ? { outcome: 'plan-revision-pending', plan, pullRequests }
      : lookup;
  } catch (error) {
    if (!(error instanceof ReadFailure)) throw error;
    return { outcome: 'blocked', blocker: error.blocker, detail: error.detail, plan };
  }
}

// The published plans the references can link to:
// - `plans`: every readable top-level plan on the target and every plan of an open same-repository
//   plan pull request: `{ location, path, archived, commit, status, issue, externalIssue,
//   workflow, base }`, plus `pullRequest`, `headBranch`, `pullRequestBase`, the branch the pull
//   request targets, and `baseMatches`, whether that is the plan's `base`, for
//   `location: 'pull-request'`. `path` is the open path also for a
//   plan its pull request already archived (`archived: true`). `base` is the plan's own target; a
//   plan without the header gets `input.defaultBase`, else the given branch.
// - `targetOid`, `targetPaths`: the fetched target commit and every top-level plan path on it.
// - `revisions`: `{ path, pullRequest }` per plan-directory path an open pull request into the
//   target changes; read only when a reference has an open plan on the target.
// - `unreadable`: plans without one readable issue header, which link to nothing, each with its raw
//   header lines for `unreadableNames`; `ignoredPullRequests`: foreign plan pull requests.
// - `blocker`, `detail`: set when a read failed; every lookup on the inventory is then `blocked`.
export async function readPlanInventory(input, references, deps) {
  const inventory = {
    targetOid: null,
    targetPaths: [],
    plans: [],
    ownHeads: [],
    revisions: [],
    unreadable: [],
    ignoredPullRequests: [],
  };
  const git = gitReader(deps.runner, input.cwd);
  try {
    await readTarget(git, input, inventory, deps.provedLocalTargetOid);
    await readPullRequests(git, input, references, inventory, {
      tracker: trackerOperation,
      ...deps,
    });
  } catch (error) {
    if (!(error instanceof ReadFailure)) throw error;
    inventory.blocker = error.blocker;
    inventory.detail = error.detail;
  }
  return inventory;
}

// ---------------------------------------------------------------------------------------------
// Operations

function requireRelativeDirectory(value) {
  if (
    typeof value !== 'string' ||
    value === '' ||
    path.posix.isAbsolute(value) ||
    /[\p{Cc}\\]/u.test(value) ||
    value.startsWith(':') ||
    value.split('/').some((part) => part === '' || part === '.' || part === '..')
  ) {
    invalid('planDir must be a plain repository-relative directory', 'planDir');
  }
  return value;
}

function requireReference(value, index) {
  const field = `references[${index}]`;
  const keys =
    value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : [];
  if (keys.length !== 1) invalid(`${field} must hold exactly issue or externalIssue`, field);
  if (keys[0] === 'issue' && Number.isSafeInteger(value.issue) && value.issue > 0) {
    return { issue: value.issue };
  }
  if (keys[0] === 'externalIssue' && externalIssueValueValid(value.externalIssue)) {
    return { externalIssue: value.externalIssue };
  }
  return invalid(`${field} names no valid issue`, field);
}

export async function validateInput(input, runner) {
  const keys = ['cwd', 'planDir', 'baseBranch', 'references'];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    invalid('input must be a JSON object');
  }
  const unknown = Object.keys(input).filter((key) => ![...keys, 'runtimeRoot'].includes(key));
  if (unknown.length > 0) invalid(`unknown input keys: ${unknown.join(', ')}`);
  const missing = keys.filter((key) => input[key] === undefined);
  if (missing.length > 0) invalid(`missing input keys: ${missing.join(', ')}`);
  for (const key of ['cwd', 'runtimeRoot']) {
    if (
      input[key] !== undefined &&
      (typeof input[key] !== 'string' || !path.isAbsolute(input[key]))
    )
      invalid(`${key} must be an absolute path`, key);
  }
  if (
    !Array.isArray(input.references) ||
    input.references.length === 0 ||
    input.references.length > MAX_REFERENCES
  ) {
    invalid(`references must list 1 to ${MAX_REFERENCES} issues`, 'references');
  }
  const baseBranch =
    typeof input.baseBranch === 'string'
      ? input.baseBranch.replace(/^refs\/heads\//, '').replace(/^origin\//, '')
      : '';
  const checked =
    baseBranch !== '' && !baseBranch.startsWith('-')
      ? await runGit({ runner, env: gitBaseEnv() }, input.cwd, [
          'check-ref-format',
          `refs/heads/${baseBranch}`,
        ])
      : null;
  if (checked === null || checked.error || checked.status !== 0 || /[*:^~?[\\\s]/.test(baseBranch))
    invalid('baseBranch must be a branch name on origin', 'baseBranch');
  return {
    cwd: input.cwd,
    planDir: requireRelativeDirectory(input.planDir),
    baseBranch,
    runtimeRoot: input.runtimeRoot ?? input.cwd,
    references: input.references.map(requireReference),
  };
}

// `plan-approval verify` with the inputs of autopilot's entry gate: the plan bytes at the commit the
// lookup read, and the pull request only for a plan that is still in one.
function verifyInput(input, plan) {
  return {
    cwd: input.cwd,
    kind: 'plan',
    artifactDir: input.planDir,
    file: plan.path,
    runtimeRoot: input.runtimeRoot,
    commit: plan.commit,
    ...(plan.pullRequest === undefined ? {} : { pullRequest: plan.pullRequest }),
  };
}

export async function executeOperation(operation, rawInput = {}, deps = {}) {
  try {
    if (!ISSUE_PLAN_OPERATIONS.includes(operation)) invalid(`unknown operation: ${operation}`);
    if (typeof deps.runner !== 'function') invalid('issue-plan requires a process runner');
    const input = await validateInput(rawInput, deps.runner);
    const inventory = await readPlanInventory(input, input.references, deps);
    const verify =
      deps.verifyApproval ??
      ((payload) => planApprovalOperation('verify', payload, { runner: deps.runner }));
    const results = [];
    const git = gitReader(deps.runner, input.cwd);
    for (const reference of input.references) {
      const found = lookupOutcome(inventory, reference);
      const lookup = await checkOwnBase(git, input, inventory, found);
      if (operation === 'lookup') {
        results.push({ reference, ...lookup });
        continue;
      }
      const verifiable =
        lookup.outcome === 'linked' &&
        lookup.plan.base !== null &&
        lookup.plan.baseMatches !== false;
      const envelope = verifiable ? await verify(verifyInput(input, lookup.plan)) : undefined;
      results.push({ reference, ...gateDecision(lookup, envelope) });
    }
    return {
      ok: true,
      operation,
      data: { targetOid: inventory.targetOid, results, ...inventoryReport(inventory) },
    };
  } catch (error) {
    return errorEnvelope(operation, error);
  }
}

export function errorEnvelope(operation, error) {
  const known = error instanceof IssuePlanError;
  return {
    ok: false,
    operation: ISSUE_PLAN_OPERATIONS.includes(operation) ? operation : null,
    error: {
      code: known ? error.code : 'INTERNAL',
      message: error?.message ?? 'unexpected issue-plan failure',
      ...(known && Object.keys(error.details).length > 0 ? { details: error.details } : {}),
    },
  };
}

export function exitCodeFor(envelope) {
  if (envelope.ok) return 0;
  return envelope.error.code === 'INVALID_INPUT' ? 2 : 1;
}
