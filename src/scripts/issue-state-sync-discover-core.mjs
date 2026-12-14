// `discover` of `issue-state-sync.mjs`: the issues a reconciliation has to visit, grouped by the
// branch their plans target. It reads only. The prose contract is `shared/issue-state-sync.md`.

import path from 'node:path';
import {
  ReadFailure,
  fetchHeads,
  gitReader,
  inventoryReport,
  planBlobAt,
  planFacts,
  validateInput as validateRepositoryInput,
} from './issue-plan-core.mjs';
import { readStatusComment } from './issue-state-sync-core.mjs';
import {
  MAX_ENTRIES,
  closedKeys,
  invalid,
  isNumber,
  readConfiguration,
  readDefaultBase,
  readInventory,
  readLogin,
  requireRoles,
  skipReason,
  trackerReader,
} from './issue-state-sync-session-core.mjs';

// The labelled issues whose comments one call reads, and the closed plan pull requests it reads for
// an external tracker. What is left is named by `cursor`.
const MAX_RECORDED_ISSUES = 100;
const MAX_CLOSED_PLAN_PULLS = 20;

// Collects each issue once per branch its plans target. `returned` leaves one out that an earlier
// call of the same discovery already returned for that branch.
function collector() {
  const groups = new Map();
  const before = new Set();
  return {
    returned: (reference, baseBranch) => before.add(JSON.stringify([reference, baseBranch])),
    add(reference, baseBranch) {
      if (before.has(JSON.stringify([reference, baseBranch]))) return;
      if (!groups.has(baseBranch)) groups.set(baseBranch, new Map());
      groups.get(baseBranch).set(JSON.stringify(reference), { reference });
    },
    // Every group is one valid `plan` or `apply` input, so a larger one is split.
    groups: () =>
      [...groups].flatMap(([baseBranch, found]) => {
        const entries = [...found.values()];
        return Array.from({ length: Math.ceil(entries.length / MAX_ENTRIES) }, (_, index) => ({
          baseBranch,
          entries: entries.slice(index * MAX_ENTRIES, (index + 1) * MAX_ENTRIES),
        }));
      }),
  };
}

// Whether a record still has something to reconcile: a label it owns or has still to write, a plan
// not yet delivered or discarded, a running marker, an announced close or a failed write. A record
// of a settled issue stays on its comment and is no reason to visit it again.
function unsettled(record) {
  return (
    Object.keys(record.owned ?? {}).length > 0 ||
    (record.pending ?? []).length > 0 ||
    (record.closing ?? null) !== null ||
    (record.failure ?? null) !== null ||
    record.plans.some((plan) => plan.state === 'open' || plan.started)
  );
}

// The issues that carry the runner's own status record, each in the group of every branch the
// record names. The record is the evidence, never a label or an issue state: a renamed or removed
// label, a failed status update or a closed issue still leaves a record to reconcile. Returns the
// last issue read when more are left, else null.
async function recordedIssues({ reader, input, cursor }, found) {
  const login = await readLogin(reader);
  const numbers = new Set(
    (await reader.read('issue-list', { state: 'all' })).map((issue) => issue.number),
  );
  const left = [...numbers]
    .sort((one, other) => one - other)
    .filter((number) => number > (cursor ?? 0));
  const read = left.slice(0, MAX_RECORDED_ISSUES);
  for (const number of read) {
    const reference = { issue: number };
    const comments = await reader.read('issue-comments-read', { number });
    const { record } = readStatusComment(comments, login, reference);
    if (record === null || !unsettled(record)) continue;
    const bases = new Set(record.plans.map((plan) => plan.base));
    for (const base of bases.size === 0 ? [input.baseBranch] : bases) found.add(reference, base);
  }
  return left.length > read.length ? read.at(-1) : null;
}

// The external issues whose plan a closed plan pull request carried, newest first: no helper reads
// an external tracker's comments. Returns the last pull request read when more are left, else null.
async function closedPlanPulls({ reader, deps, input, cursor }, addPlan) {
  const left = (await reader.read('pr-list', { state: 'closed', planMarker: true }))
    .filter((pull) => pull.sameRepository === true && typeof pull.planPrMarker === 'string')
    .filter((pull) => cursor === null || pull.number < cursor)
    .sort((one, other) => other.number - one.number);
  const read = left.slice(0, MAX_CLOSED_PLAN_PULLS);
  const blocker = 'forge-read-failed';
  const git = gitReader(deps.runner, input.cwd);
  const heads = await fetchHeads(
    git,
    read.map((pull) => pull.number),
    blocker,
  );
  for (const { number, planPrMarker } of read) {
    const planPath = `${input.planDir}/${path.posix.basename(planPrMarker)}`;
    const blob = await planBlobAt(git, heads.get(number), planPath, blocker);
    if (blob === null) continue;
    const facts = planFacts(await git(['cat-file', 'blob', blob.oid], blocker), input.defaultBase);
    if (facts !== null) addPlan(facts);
  }
  return left.length > read.length ? read.at(-1).number : null;
}

// `{ groups: [{ baseBranch, entries: [{ reference }] }], truncated, cursor, unreadable,
// ignoredPullRequests }`, each group a ready `plan` or `apply` input beside the common keys. An
// issue is visited when
// - an open plan on the target or in an open plan pull request names it, or
// - on the forge, it carries the runner's own status record, whatever its labels and state, or
// - on an external tracker, a closed plan pull request carried its plan.
// The group is the branch the plan itself targets; an issue with plans for two branches is in both.
// With `truncated` the same call plus `cursor` continues after the last issue or pull request read.
export async function discoverIssues(rawInput, deps) {
  const { cursor = null, ...repository } = closedKeys(
    rawInput,
    ['cwd', 'runtimeRoot', 'planDir', 'baseBranch', 'cursor'],
    'input',
  );
  if (cursor !== null && !isNumber(cursor)) invalid('cursor must be a returned cursor', 'cursor');
  // The shared check requires a reference; discovery has none yet.
  const checked = await validateRepositoryInput(
    { ...repository, references: [{ issue: 1 }] },
    deps.runner,
  );
  const input = { ...checked, references: [] };
  const configuration = await readConfiguration(input, deps);
  const external = configuration.mode === 'external';
  const nothing = { groups: [], truncated: false, cursor: null };
  const skipped = skipReason(configuration, external ? { externalIssue: '' } : { issue: 1 });
  if (skipped !== null) return { ...nothing, skipped };
  requireRoles(configuration);
  const reader = trackerReader(input, configuration, deps);
  const found = collector();
  const takePlan = (take) => (facts) => {
    const reference = external ? { externalIssue: facts.externalIssue } : { issue: facts.issue };
    if (Object.values(reference)[0] !== null) take(reference, facts.base ?? input.baseBranch);
  };
  const addPlan = takePlan(found.add);
  try {
    input.defaultBase = await readDefaultBase(configuration, reader);
    const inventory = await readInventory(input, [], reader, deps);
    // A continued call was preceded by one that returned every open plan.
    inventory.plans.forEach(cursor === null ? addPlan : takePlan(found.returned));
    const context = { reader, configuration, input, cursor, deps };
    const next = external
      ? await closedPlanPulls(context, addPlan)
      : await recordedIssues(context, found);
    return {
      groups: found.groups(),
      truncated: next !== null,
      cursor: next,
      ...inventoryReport(inventory),
    };
  } catch (error) {
    if (!(error instanceof ReadFailure)) throw error;
    return { ...nothing, blocker: error.blocker, detail: error.detail };
  }
}
