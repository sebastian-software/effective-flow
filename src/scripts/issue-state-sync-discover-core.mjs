// `discover` of `issue-state-sync.mjs`: the issues a reconciliation has to visit, grouped by the
// branch their plans target. It reads only, the stored delivery mark of
// `issue-state-sync-mark-core.mjs` included. The prose contract is `shared/issue-state-sync.md`.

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
  OBJECT_ID,
  UTC_SECOND,
  isAncestor,
  isReference,
  readMark,
  repositoryKey,
  referenceOf,
  uniqueReferences,
  unsettledEntry,
  utcSecond,
} from './issue-state-sync-mark-core.mjs';
import {
  MAX_ENTRIES,
  closedKeys,
  invalid,
  isNumber,
  isObject,
  issueNotFound,
  openPlanPath,
  readConfiguration,
  readDefaultBase,
  readInventory,
  readLogin,
  readMerge,
  readSquashAttempts,
  requireRoles,
  skipReason,
  squashDeliveryCheck,
  trackerReader,
} from './issue-state-sync-session-core.mjs';

// The listed issues whose comments one call reads, and the closed plan pull requests it reads for
// an external tracker. What is left is named by `cursor`.
const MAX_RECORDED_ISSUES = 100;
const MAX_CLOSED_PLAN_PULLS = 20;
// The archived plans of target commits one call reads. What is left is named by `deliveryCursor`.
export const MAX_DELIVERY_ENTRIES = 20;

// ---------------------------------------------------------------------------------------------
// Cursors

// Both cursors carry what the whole discovery is pinned to: the target commit, the stored mark the
// delivery scan starts after (null for a full scan), the time the first issue page started, the
// time the issue scan lists changes since, and whether a failed read without an issue reference
// keeps that time for the next run. `at` is the position of one scan.
const CURSOR_KEYS = ['v', 'kind', 'target', 'from', 'startedAt', 'since', 'keep', 'at'];
const COMMON_KEYS = ['target', 'from', 'startedAt', 'since', 'keep'];

const encodeCursor = (kind, common, at) =>
  Buffer.from(JSON.stringify({ v: 1, kind, ...common, at })).toString('base64url');

function decodeCursor(field, value, kind) {
  if (value === null) return null;
  const refuse = () => invalid(`${field} must be a cursor a previous call returned`, field);
  if (typeof value !== 'string' || value.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(value)) refuse();
  let data;
  try {
    data = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch {
    refuse();
  }
  const valid =
    isObject(data) &&
    Object.keys(data).sort().join() === [...CURSOR_KEYS].sort().join() &&
    data.v === 1 &&
    data.kind === kind &&
    typeof data.target === 'string' &&
    OBJECT_ID.test(data.target) &&
    (data.from === null || (typeof data.from === 'string' && OBJECT_ID.test(data.from))) &&
    typeof data.startedAt === 'string' &&
    UTC_SECOND.test(data.startedAt) &&
    (data.since === null || (typeof data.since === 'string' && UTC_SECOND.test(data.since))) &&
    typeof data.keep === 'boolean' &&
    (kind === 'deliveries' ? Number.isSafeInteger(data.at) && data.at > 0 : isNumber(data.at));
  if (!valid) refuse();
  return data;
}

const commonOf = (data) => Object.fromEntries(COMMON_KEYS.map((key) => [key, data[key]]));

// ---------------------------------------------------------------------------------------------
// Collecting

// Collects each issue once per branch its plans target. `returned` leaves one out that an earlier
// call of the same discovery already returned for that branch, unless it carries an event.
function collector() {
  const groups = new Map();
  const before = new Set();
  return {
    returned: (reference, baseBranch) => before.add(JSON.stringify([reference, baseBranch])),
    // `event` names the merged delivery pull request that carried the plan, for an issue no record
    // or marked plan pull request may lead to; an issue returned earlier still needs that event.
    add(reference, baseBranch, event) {
      if (event === undefined && before.has(JSON.stringify([reference, baseBranch]))) return;
      if (!groups.has(baseBranch)) groups.set(baseBranch, new Map());
      const key = JSON.stringify(reference);
      const known = groups.get(baseBranch).get(key);
      if (event === undefined && known !== undefined) return;
      if (known?.event !== undefined && known.event.pullRequest > event.pullRequest) return;
      groups.get(baseBranch).set(key, event === undefined ? { reference } : { reference, event });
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

// What one page could not read, never a blocker of the others: `failures`, the commits held back
// (`hold`), the unsettled entries and the issues definitively gone.
function ledger() {
  const failures = [];
  const hold = new Set();
  const unsettled = [];
  const gone = new Set();
  const record = (kind, blocker, detail, fields) =>
    failures.push({ kind, ...fields, blocker, detail: detail ?? `${kind} read failed` });
  return {
    failures,
    hold,
    unsettled,
    gone,
    // A failed read before any issue reference is known holds its commit back.
    fail(kind, error, { number, commit } = {}) {
      record(kind, error.blocker, error.detail, {
        ...(number === undefined ? {} : { number }),
        ...(commit === undefined ? {} : { commit }),
      });
      if (commit !== undefined) hold.add(commit);
    },
    // A failed read of a known issue holds nothing: `entries` stay unsettled and are revisited, unless
    // the issue is definitively gone, which keeps nothing of it.
    failIssue(error, reference, entries) {
      const missing = issueNotFound(error);
      record('issue', missing ? 'issue-not-found' : error.blocker, error.detail, { reference });
      if (missing) gone.add(JSON.stringify(reference));
      else unsettled.push(...entries);
    },
  };
}

// A ReadFailure of `read` is recorded through `onFailure` and returns `undefined`.
async function attempt(read, onFailure) {
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof ReadFailure)) throw error;
    onFailure(error);
    return undefined;
  }
}

// ---------------------------------------------------------------------------------------------
// Judging a record

const deliverySettled = (record, plan) =>
  plan.state === 'discarded' ||
  (plan.state === 'implemented' &&
    (plan.delivery === null || (record.settled ?? []).includes(plan.delivery)));

// Whether a record still has something to reconcile: a label it owns or has still to write, a plan
// not yet delivered or discarded, a running marker, an announced close or a failed write. A plan
// whose delivery is not settled counts although nothing else is owned: a delivery pull request
// without a plan marker leaves no label or marker behind. On a closed issue an owned label counts
// only where the closed projection would still remove it, so a closed issue whose every plan is
// delivered and settled, or discarded, is settled and is not visited, nor read, again.
function unsettled(record, closed) {
  if (record === null) return false;
  const running =
    (record.pending ?? []).length > 0 ||
    (record.closing ?? null) !== null ||
    (record.failure ?? null) !== null;
  if (closed) {
    if (running || !record.plans.every((plan) => deliverySettled(record, plan))) return true;
    if (record.plans.length === 0) return false;
    const delivered = record.plans.some((plan) => plan.state === 'implemented');
    return Object.keys(record.owned ?? {}).some((role) => role === 'inProgress' || !delivered);
  }
  return (
    Object.keys(record.owned ?? {}).length > 0 ||
    running ||
    record.plans.some(
      (plan) =>
        plan.state === 'open' ||
        plan.started ||
        (plan.state === 'implemented' &&
          plan.delivery !== null &&
          !(record.settled ?? []).includes(plan.delivery)),
    )
  );
}

// ---------------------------------------------------------------------------------------------
// Issue scan

// The issues that carry the runner's own unsettled status record, each in the group of every branch
// the record names. The record is the evidence, never a label: a renamed or removed label, a failed
// status update or a closed issue still leaves a record to reconcile. Reads the issues the forge
// lists as changed since the last scan (all of them on a full scan) and the stored unsettled ones,
// ascending. A stored delivery comes back as its `merged` event, whatever the record says, until the
// record settles it or the closed issue is settled; a failed read keeps the stored entries as they
// are. Returns the last issue read when more are left, else null.
async function recordedIssues(page, at) {
  const { reader, common, stored, found, book, attempts, input } = page;
  const listed = new Map(
    (
      await reader.read('issue-list', {
        state: 'all',
        ...(common.since === null ? {} : { since: common.since }),
      })
    ).map((issue) => [issue.number, issue]),
  );
  const numbers = new Set([
    ...listed.keys(),
    ...stored.map(referenceOf).flatMap(({ issue }) => (issue === undefined ? [] : [issue])),
  ]);
  const left = [...numbers].sort((one, other) => one - other).filter((number) => number > at);
  const read = left.slice(0, MAX_RECORDED_ISSUES);
  for (const number of read) {
    const reference = { issue: number };
    const own = stored.filter((entry) => referenceOf(entry).issue === number);
    const failed = (error) => book.failIssue(error, reference, own.length > 0 ? own : [reference]);
    const state =
      listed.get(number)?.state ??
      (await attempt(async () => (await reader.read('issue-read', { number })).state, failed));
    if (state === undefined) continue;
    const comments = await attempt(() => page.comments(number), failed);
    if (comments === undefined) continue;
    const { record } = readStatusComment(comments, await page.login(), reference);
    for (const entry of own) {
      if (isReference(entry)) continue;
      const { pullRequest, commit } = entry.event;
      const guarded = attempts.find((attempt) => attempt.number === pullRequest);
      if (guarded === undefined && commit === undefined) continue;
      const blocked = (await page.check(guarded)) !== null;
      if (!blocked && record?.settled.includes(pullRequest)) continue;
      if (
        guarded === undefined &&
        commit !== undefined &&
        state !== 'open' &&
        record !== null &&
        !unsettled(record, true)
      ) {
        continue;
      }
      page.revisit(entry, guarded?.target, blocked);
    }
    const storedReference = own.some(isReference);
    const pendingSquash = (record?.plans ?? []).some((plan) =>
      attempts.some(
        (attempt) =>
          (attempt.status !== 'verified' ||
            (storedReference && !record.settled.includes(attempt.number))) &&
          (attempt.number === plan.delivery ||
            attempt.number === plan.planPullRequest ||
            attempt.plans.some(
              ({ original }) => original === openPlanPath(input.planDir, plan.path),
            )),
      ),
    );
    if (!unsettled(record, state !== 'open') && !pendingSquash) {
      // A blocked archive may have supplied only a bare reference before it could be mirrored.
      if (
        record === null &&
        storedReference &&
        attempts.some(({ status }) => status === 'verified')
      ) {
        found.add(reference, input.baseBranch);
      }
      continue;
    }
    book.unsettled.push(reference);
    const bases = new Set((record?.plans ?? []).map((plan) => plan.base));
    for (const base of bases.size === 0 ? [input.baseBranch] : bases) found.add(reference, base);
  }
  return left.length > read.length ? read.at(-1) : null;
}

// The external issues whose plan a closed plan pull request carried, newest first: no helper reads
// an external tracker's comments. An incremental scan reads only those closed since the last scan,
// where the listing states when. Returns the last pull request read when more are left, else null.
async function closedPlanPulls(page, at, addPlan) {
  const { reader, deps, input, common, book } = page;
  const since = common.since === null ? null : Date.parse(common.since);
  const left = (await reader.read('pr-list', { state: 'closed', planMarker: true }))
    .filter((pull) => pull.sameRepository === true && typeof pull.planPrMarker === 'string')
    .filter((pull) => {
      const closedAt = Date.parse(pull.mergedAt ?? pull.closedAt ?? '');
      return since === null || !Number.isFinite(closedAt) || closedAt >= since;
    })
    .filter((pull) => at === null || pull.number < at)
    .sort((one, other) => other.number - one.number);
  const read = left.slice(0, MAX_CLOSED_PLAN_PULLS);
  const blocker = 'forge-read-failed';
  const git = gitReader(deps.runner, input.cwd);
  // One fetch for the page; only when it fails is each head fetched alone, so one gone head is one
  // failure.
  const heads =
    (await attempt(
      () =>
        fetchHeads(
          git,
          read.map((pull) => pull.number),
          blocker,
        ),
      () => {},
    )) ?? new Map();
  for (const { number, planPrMarker } of read) {
    const facts = await attempt(
      async () => {
        const head = heads.get(number) ?? (await fetchHeads(git, [number], blocker)).get(number);
        const planPath = `${input.planDir}/${path.posix.basename(planPrMarker)}`;
        const blob = await planBlobAt(git, head, planPath, blocker);
        if (blob === null) return null;
        return planFacts(await git(['cat-file', 'blob', blob.oid], blocker), input.defaultBase);
      },
      (error) => {
        book.fail('plan', error, { number });
        // No reference to keep unsettled: the next run lists changes from the last scan's time.
        page.keep = true;
      },
    );
    if (facts) addPlan(facts);
  }
  return left.length > read.length ? read.at(-1).number : null;
}

// ---------------------------------------------------------------------------------------------
// Delivery scan

// The pull request a target commit's subject names: GitHub's merge commit starts with `Merge pull
// request #N`, Forgejo's reads `Merge pull request '<title>' (#N) from <branch> into <base>`, a
// squash merge ends with `(#N)`. Null when it names none.
function mergedPullRequest(subject) {
  const match =
    subject.match(/^Merge pull request #(\d+)\b/) ??
    subject.match(/^Merge pull request '.*' \(#(\d+)\) from \S+ into \S+$/) ??
    subject.match(/\(#(\d+)\)\s*$/);
  const number = Number(match?.[1]);
  return isNumber(number) ? number : null;
}

// Every plan a first-parent commit of `from..target` (the whole history without `from`) adds
// directly in `<planDir>/archive/`, oldest first, as `{ commit, subject, archived }`. `--no-renames`
// keeps an archive move an add; `-m` with `--first-parent` shows a merge commit's own diff.
async function archivedEntries(git, { planDir }, { from, target }) {
  const archive = `${planDir}/archive`;
  const listing = await git(
    [
      'log',
      '--first-parent',
      '-m',
      '--no-renames',
      '--diff-filter=A',
      '--name-only',
      '-z',
      '--reverse',
      '--format=%x1e%H%x00%s',
      from === null ? target : `${from}..${target}`,
      '--',
      `:(literal)${archive}/`,
    ],
    'target-read-failed',
  );
  // `\x1e<commit>\0<subject>\0\n<path>\0<path>\0…`; no subject or path holds a NUL.
  return listing
    .toString('utf8')
    .replace(/^\x1e/, '')
    .split('\0\x1e')
    .flatMap((record) => {
      const [commit, subject, ...names] = record.split('\0');
      if (!OBJECT_ID.test(commit ?? '') || subject === undefined) return [];
      return names
        .map((name) => name.replace(/^\n/, ''))
        .filter((name) => path.posix.dirname(name) === archive && name.endsWith('.md'))
        .map((archived) => ({ commit, subject, archived }));
    });
}

// The first-parent commits of the scanned range, oldest first, as a position by commit.
async function firstParentOrder(git, { from, target }) {
  const listing = await git(
    ['rev-list', '--first-parent', '--reverse', from === null ? target : `${from}..${target}`],
    'target-read-failed',
  );
  return new Map(
    listing
      .toString('utf8')
      .split('\n')
      .filter((oid) => OBJECT_ID.test(oid))
      .map((oid, index) => [oid, index]),
  );
}

// The merged pull request whose merge left `commit` or a later first-parent commit on the target
// as its tip, and that tip: the nearest one at or after `commit`. A squash or merge commit is its
// own tip; a rebase merge leaves the pull request's commits on the first-parent line and the
// reported merge commit is the last, so an archive added by an earlier one reaches it by walking
// forward. Null when no listed merge ends the range. The list is read once per page.
async function mergeTipFor(page, commit) {
  const { reader, input, git, common } = page;
  page.tips ??= new Map(
    (await reader.read('pr-list', { state: 'closed', omitBody: true }))
      .filter(
        (pull) =>
          pull.sameRepository === true &&
          pull.base === input.baseBranch &&
          typeof pull.mergeCommit === 'string',
      )
      .map((pull) => [pull.mergeCommit, pull.number]),
  );
  page.order ??= await firstParentOrder(git, common);
  const position = page.order.get(commit);
  if (position === undefined) return null;
  for (const [oid, at] of page.order) {
    if (at >= position && page.tips.has(oid)) return { number: page.tips.get(oid), commit: oid };
  }
  return null;
}

// The issues whose archived plan a merge on the target delivered, marked plan pull request or not:
// a direct `fix`, `refactor` or `docs` run publishes its archived plan in the delivery itself, a
// plan pull request can become the delivery, and a failed status write leaves no record. The pull
// request is the one the commit subject names when its trusted evidence states this very merge
// commit on the target and carries the plan; otherwise, as for a rebase merge or a squash subject
// that names none, the merged pull request that ends the commit's first-parent range, under the
// same evidence. Evidence that cannot be read yet, a forge read that failed or a missing author
// permission, holds the commit; any other is skipped. On the forge a delivery the issue's record
// already settled is skipped; an external tracker's deliveries are left behind by the mark alone.
// Each entry names the pull request as a `merged` event, and `page.commits` its merge commit.
// Returns the next position when entries are left, else null.
async function deliveryMerges(page, at, external) {
  const { input, common, found, book, git } = page;
  const entries = await archivedEntries(git, input, common);
  const reads = new Map();
  const failed = new Set();
  // One evidence read per pull request. A held read holds every commit that needs it.
  const evidence = async (number, commit) => {
    if (!reads.has(number)) {
      // A number the forge knows no pull request for, as an issue number, never reads otherwise:
      // skipped like a subject naming none, never held.
      let held = false;
      const merge = await attempt(
        () => page.merge(number),
        (error) => {
          held = error.detail !== 'TARGET_NOT_FOUND';
          if (held) book.fail('pull-request', error, { number, commit });
        },
      );
      if (merge?.retry === true) {
        held = true;
        book.fail(
          'pull-request',
          { blocker: 'forge-read-failed', detail: 'the merge evidence could not be read in full' },
          { number, commit },
        );
      }
      reads.set(number, { merge: merge ?? null, held });
    }
    const read = reads.get(number);
    if (read.held) {
      failed.add(commit);
      book.hold.add(commit);
    }
    return read.held ? null : read.merge;
  };
  const delivers = (merge, planFile, tip) =>
    merge !== null &&
    merge.outcome === 'evaluated' &&
    merge.onTarget &&
    merge.commit === tip &&
    merge.candidates.includes(planFile);
  for (const { commit, subject, archived } of entries.slice(at, at + MAX_DELIVERY_ENTRIES)) {
    if (failed.has(commit)) continue;
    const planFile = `${input.planDir}/${path.posix.basename(archived)}`;
    const guarded = page.attempts.filter(({ plans }) =>
      plans.some(({ original }) => original === planFile),
    );
    const statuses = await Promise.all(guarded.map(page.check));
    if (statuses.some((status) => status !== null)) {
      // The first page already scans guarded plans. A later page may observe a new claim.
      if (at > 0) {
        for (const [index, status] of statuses.entries()) {
          if (status !== null) {
            await rememberBlockedSquash(page, external, planFile, guarded[index]);
          }
        }
      }
      continue;
    }
    const named = mergedPullRequest(subject);
    let number = named;
    let merge = named === null ? null : await evidence(named, commit);
    if (failed.has(commit)) continue;
    let tip = commit;
    if (!delivers(merge, planFile, tip)) {
      number = null;
      const ended = await attempt(
        () => mergeTipFor(page, commit),
        (error) => book.fail('pull-request', error, { commit }),
      );
      if (ended === undefined) failed.add(commit);
      if (ended === undefined || ended === null) continue;
      ({ number, commit: tip } = ended);
      merge = await evidence(number, commit);
      if (failed.has(commit) || !delivers(merge, planFile, tip)) continue;
    }
    const facts = await attempt(
      async () => {
        const blob = await planBlobAt(git, common.target, archived, 'target-read-failed');
        if (blob === null) return null;
        const bytes = await git(['cat-file', 'blob', blob.oid], 'target-read-failed');
        return planFacts(bytes, input.defaultBase);
      },
      (error) => book.fail('plan', error, { number, commit }),
    );
    const issue = external ? facts?.externalIssue : facts?.issue;
    if (facts?.status !== 'implemented' || issue === null || issue === undefined) continue;
    const reference = external ? { externalIssue: issue } : { issue };
    if (!external) {
      const entry = unsettledEntry(reference, { pullRequest: number, commit: tip });
      const comments = await attempt(
        () => page.comments(issue),
        (error) => book.failIssue(error, reference, [entry]),
      );
      if (comments === undefined) continue;
      const { record } = readStatusComment(comments, await page.login(), reference);
      if (record?.settled.includes(number)) continue;
    }
    page.commits.set(number, tip);
    found.add(reference, facts.base ?? input.baseBranch, { type: 'merged', pullRequest: number });
  }
  return at + MAX_DELIVERY_ENTRIES < entries.length ? at + MAX_DELIVERY_ENTRIES : null;
}

// A blocked archive may predate the scan mark, and its Git history may never name the guarded
// pull request on this branch. Recover the issue directly from the attempt's plan identity.
async function rememberBlockedSquash(page, external, original, attempt) {
  const { input, git, common, book, found, check } = page;
  const blocker = 'target-read-failed';
  const blob = await planBlobAt(git, common.target, original, blocker);
  if (blob === null) return;
  const bytes = await git(['cat-file', 'blob', blob.oid], blocker);
  const facts = planFacts(bytes, input.defaultBase);
  const issue = external ? facts?.externalIssue : facts?.issue;
  if (issue === null || issue === undefined) return;
  const reference = external ? { externalIssue: issue } : { issue };
  if (book.gone.has(JSON.stringify(reference))) return;
  const status = await check(attempt);
  if (status === null) return;
  const pullRequest = attempt.number;
  book.failIssue({ blocker: 'squash-delivery-blocked', detail: status }, reference, [
    unsettledEntry(reference, { pullRequest }),
  ]);
  found.add(reference, facts.base ?? input.baseBranch, { type: 'merged', pullRequest });
}

async function blockedSquashPlans(page, external) {
  for (const attempt of page.attempts) {
    for (const { original } of attempt.plans) {
      await rememberBlockedSquash(page, external, original, attempt);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Discovery

// `{ groups: [{ baseBranch, entries: [{ reference, event? }] }], truncated, cursor, deliveryCursor,
// scan, deliveries, failures, failed, hold, unsettled, advance, unreadable, ignoredPullRequests }`,
// each group a ready `plan` or `apply` input beside the common keys. An issue is visited when
// - an open plan on the target or in an open plan pull request names it, or
// - on the forge, it carries the runner's own unsettled status record, whatever its labels, or
// - on an external tracker, a closed plan pull request carried its plan, or it is stored unsettled,
// - a merge on the target after the stored mark delivered its archived plan; its entry then carries
//   the `merged` event and `deliveries` names it as `{ reference, pullRequest, commit }`, as for a
//   stored unsettled delivery, which `unsettled` reports again as `{ reference, event }`.
// The group is the branch the plan itself targets; an issue with plans for two branches is in both.
// With `truncated` the same call plus each non-null `cursor` and `deliveryCursor` continues; a
// continuation runs only the scans whose cursor it carries. The final page returns `advance`.
export async function discoverIssues(rawInput, deps) {
  const {
    cursor: rawCursor = null,
    deliveryCursor: rawDeliveryCursor = null,
    ...repository
  } = closedKeys(
    rawInput,
    ['cwd', 'runtimeRoot', 'planDir', 'baseBranch', 'cursor', 'deliveryCursor'],
    'input',
  );
  const cursor = decodeCursor('cursor', rawCursor, 'issues');
  const deliveryCursor = decodeCursor('deliveryCursor', rawDeliveryCursor, 'deliveries');
  if (
    cursor !== null &&
    deliveryCursor !== null &&
    JSON.stringify(commonOf(cursor)) !== JSON.stringify(commonOf(deliveryCursor))
  ) {
    invalid('cursor and deliveryCursor belong to different discoveries', 'deliveryCursor');
  }
  const continued = cursor !== null || deliveryCursor !== null;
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
    const repository = await reader.read('repository-resolve');
    const identity = {
      repository: repositoryKey(repository),
      baseBranch: input.baseBranch,
      planDir: input.planDir,
    };
    const inventory = await readInventory(input, [], reader, deps);
    const attempts = await readSquashAttempts(input, repository, deps);
    const check = squashDeliveryCheck(input, inventory.targetOid, deps);
    // A continued call was preceded by one that returned every open plan.
    inventory.plans.forEach(continued ? takePlan(found.returned) : addPlan);
    const git = gitReader(deps.runner, input.cwd);
    const stored = await readMark(identity, input.runtimeRoot, deps);
    let common = commonOf(cursor ?? deliveryCursor ?? {});
    if (!continued) {
      const target = inventory.targetOid;
      // A mark the target no longer contains, as after a rewrite, is no mark.
      const from =
        stored !== null && (await isAncestor(git, stored.mark, target)) ? stored.mark : null;
      common = {
        target,
        from,
        startedAt: utcSecond(),
        since: from === null ? null : stored.scannedAt,
        keep: false,
      };
    }
    let login = null;
    const comments = new Map();
    const book = ledger();
    const page = {
      reader,
      deps,
      input,
      git,
      common,
      found,
      book,
      attempts,
      check,
      keep: false,
      stored: stored?.unsettled ?? [],
      // The merge commit of each delivery pull request an entry names.
      commits: new Map(),
      // A stored delivery visited again: returned with its event and reported unsettled, so
      // `advance` stores it again unless its result settles it.
      revisit(entry, baseBranch = input.baseBranch, blocked = false) {
        const { pullRequest, commit } = entry.event;
        found.add(entry.reference, baseBranch, { type: 'merged', pullRequest });
        if (!blocked && commit !== undefined) page.commits.set(pullRequest, commit);
        book.unsettled.push(entry);
      },
      login: async () => (login ??= await readLogin(reader)),
      // A successful read serves the rest of the page; a failed one is tried again where needed.
      comments: async (number) => {
        if (!comments.has(number)) {
          comments.set(number, await reader.read('issue-comments-read', { number }));
        }
        return comments.get(number);
      },
      merge: (number) => readMerge(reader, input, { issue: 1 }, number, attempts, check),
    };
    let next = null;
    if (!continued || cursor !== null) {
      if (external) {
        // The stored entries are visited again with the first page; no read can settle a stored
        // delivery here, so each stays until its result does.
        if (!continued) {
          for (const entry of page.stored) {
            if (isReference(entry)) {
              found.add(entry, input.baseBranch);
              continue;
            }
            const guarded = attempts.find((attempt) => attempt.number === entry.event.pullRequest);
            if (entry.event.commit !== undefined || guarded !== undefined) {
              page.revisit(entry, guarded?.target, (await check(guarded)) !== null);
            }
          }
        }
        next = await closedPlanPulls(page, cursor?.at ?? null, addPlan);
      } else {
        next = await recordedIssues(page, cursor?.at ?? 0);
      }
    }
    if (!continued) await blockedSquashPlans(page, external);
    const deliveryNext =
      !continued || deliveryCursor !== null
        ? await deliveryMerges(page, deliveryCursor?.at ?? 0, external)
        : null;
    common = { ...common, keep: common.keep || page.keep };
    const groups = found.groups();
    const deliveries = groups.flatMap((group) =>
      group.entries
        .filter((entry) => page.commits.has(entry.event?.pullRequest))
        .map(({ reference, event }) => ({
          reference,
          pullRequest: event.pullRequest,
          commit: page.commits.get(event.pullRequest),
        })),
    );
    const done = next === null && deliveryNext === null;
    return {
      groups,
      truncated: !done,
      cursor: next === null ? null : encodeCursor('issues', common, next),
      deliveryCursor:
        deliveryNext === null ? null : encodeCursor('deliveries', common, deliveryNext),
      scan: common.from === null ? 'full' : 'incremental',
      deliveries,
      failures: book.failures,
      failed: book.failures.length,
      hold: [...book.hold],
      // A gone issue keeps no entry, whichever read found it.
      unsettled: uniqueReferences(book.unsettled).filter(
        (entry) => !book.gone.has(JSON.stringify(referenceOf(entry))),
      ),
      advance: done
        ? {
            through: common.target,
            from: common.from,
            scannedAt: common.keep ? common.since : common.startedAt,
          }
        : null,
      ...inventoryReport(inventory),
    };
  } catch (error) {
    if (!(error instanceof ReadFailure)) throw error;
    return { ...nothing, deliveryCursor: null, blocker: error.blocker, detail: error.detail };
  }
}
