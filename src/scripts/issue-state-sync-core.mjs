// The projection behind `issue-state-sync.mjs`: what one issue should show about its linked plans,
// and the ordered writes that get it there.
//
// The prose contract is `shared/issue-state-sync.md`. This module is pure: it performs no read and
// no write, takes the facts `issue-state-sync-forge-core.mjs` gathered and returns a projection.
// The plan file, Git and the forge stay authoritative; nothing here feeds back into them.
//
// `projectIssueState` decides, `renderStatusComment` writes the comment body for a given write
// outcome, so an executor that met a failed write renders the record that is actually true.
//
// Everything a plan path, branch or comment supplies is untrusted data. Paths and branches are
// rendered inside code spans with control, bidirectional and backtick characters replaced, links are
// built here from encoded parts, and the record is JSON in which every character that could end the
// HTML comment or start markup is escaped.

import { runnerAuthored, selectRunnerRecord } from './issue-intake-core.mjs';
import { commentMarker, encodeRepositoryPath } from './remote-tracker-shared-core.mjs';

export const RECORD_VERSION = 1;
export const STATUS_MARKER_LINE = `<!-- ${commentMarker('issue-state')} -->`;
export const MAX_COMMENT_BYTES = 60_000;
// `needsPlanning` belongs to `plan-issue`; the mirror neither sets nor removes it.
export const MIRRORED_ROLES = Object.freeze(['planned', 'approved', 'inProgress']);
export const PLAN_STATES = Object.freeze(['open', 'implemented', 'discarded', 'unlinked']);
const LABEL_STYLE = Object.freeze({
  planned: { color: '1d76db', description: 'Effective Flow: a plan is published' },
  approved: { color: '0e8a16', description: 'Effective Flow: the merge of the plan is approved' },
  inProgress: { color: 'fbca04', description: 'Effective Flow: implementation has started' },
});
const APPROVAL_STATES = Object.freeze(['approved', 'stale', 'absent', 'invalid', 'blocked']);
const NOTE_REASONS = Object.freeze([
  'plan-not-implemented',
  'other-plan-open',
  'plan-revision-open',
]);
// The recorded failure code of a close whose effect could not be read back, and of an external one
// the tracker refused.
export const CLOSE_UNCONFIRMED = 'CLOSE_UNCONFIRMED';
const CLOSE_REFUSED = 'STATE_REFUSED';

// A projection whose record would not survive its next read. Nothing is written for that issue.
export class RecordInvalidError extends Error {
  constructor() {
    super('the computed issue-state record is invalid');
    this.name = 'RecordInvalidError';
  }
}
const RECORD_LINE = /^<!-- effective-flow-issue-state-record:v(\d{1,6}) (\{.*\}) -->$/;

// ---------------------------------------------------------------------------------------------
// The sync record

// `owned` names the labels the mirror claims, `pending` the roles among them whose add is not
// confirmed yet, and `closing` the merge whose close of an external issue was announced.
export function emptyRecord(reference, language = 'en') {
  return {
    reference,
    language,
    owned: {},
    pending: [],
    plans: [],
    settled: [],
    closing: null,
    note: null,
    failure: null,
  };
}

// One JSON line inside an HTML comment. Everything outside a plain safe set is `\uXXXX`-escaped, so
// no value can close the comment, open a tag, mention a login or reference an issue. A run of
// hyphens is escaped too, because `--` is not allowed inside an HTML comment.
export function serializeRecord(record) {
  const json = JSON.stringify(record).replace(
    /[^ !"$%'()*+,./0-9:;=?A-Z[\\\]^_a-z{|}-]|-(?=[->])/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  return `<!-- effective-flow-issue-state-record:v${RECORD_VERSION} ${json} -->`;
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNumber = (value) => Number.isSafeInteger(value) && value > 0;
const isText = (value, max = 1024) =>
  typeof value === 'string' && value !== '' && value.length <= max;
const orNull = (check) => (value) => value === null || check(value);
const hasOnly = (value, shape) =>
  isObject(value) &&
  Object.keys(value).length === Object.keys(shape).length &&
  Object.entries(shape).every(([key, check]) => Object.hasOwn(value, key) && check(value[key]));

const sameReference = (left, right) =>
  isObject(left) &&
  Object.keys(left).length === 1 &&
  (right.issue !== undefined
    ? left.issue === right.issue
    : left.externalIssue === right.externalIssue);

// `base` is the branch the plan targets and `shown` where its line links to, so a call for another
// branch, which cannot judge this plan, keeps its entry and its line unchanged.
const PLAN_SHAPE = {
  path: (value) => isText(value),
  base: (value) => isText(value, 255),
  shown: orNull((value) =>
    hasOnly(value, {
      path: (entry) => isText(entry),
      pullRequest: orNull(isNumber),
      branch: orNull((entry) => isText(entry)),
    }),
  ),
  state: (value) => PLAN_STATES.includes(value),
  approval: orNull((value) => APPROVAL_STATES.includes(value) && value !== 'blocked'),
  planPullRequest: orNull(isNumber),
  delivery: orNull(isNumber),
  started: (value) => typeof value === 'boolean',
  branch: orNull((value) => isText(value, 255)),
};

function recordValid(record, reference) {
  return hasOnly(record, {
    reference: (value) => sameReference(value, reference),
    language: (value) => value === 'en' || value === 'de',
    owned: (value) =>
      isObject(value) &&
      Object.entries(value).every(
        ([role, name]) => MIRRORED_ROLES.includes(role) && isText(name, 255),
      ),
    pending: (value) =>
      Array.isArray(value) &&
      value.every((role) => isObject(record.owned) && Object.hasOwn(record.owned, role)) &&
      new Set(value).size === value.length,
    plans: (value) =>
      Array.isArray(value) &&
      value.every((plan) => hasOnly(plan, PLAN_SHAPE)) &&
      new Set(value.map((plan) => plan.path)).size === value.length,
    settled: (value) => Array.isArray(value) && value.every(isNumber),
    closing: orNull(isNumber),
    note: orNull((value) =>
      hasOnly(value, { pullRequest: isNumber, reason: (entry) => NOTE_REASONS.includes(entry) }),
    ),
    failure: orNull((value) =>
      hasOnly(value, {
        operation: (entry) => isText(entry, 64),
        target: orNull((entry) => isText(entry, 255)),
        code: (entry) => isText(entry, 64),
      }),
    ),
  });
}

const normalizedBody = (body) => body.replace(/\r\n?/g, '\n').trim();

// The record a comment body carries: `{ state: 'valid', record }`, `missing`, `invalid` or `newer`.
// Only the last line counts, so quoted text above it is never a record.
export function parseRecord(body, reference) {
  const last = normalizedBody(body).split('\n').at(-1);
  const match = last.match(RECORD_LINE);
  if (!match) {
    return { state: last.includes('effective-flow-issue-state-record:') ? 'invalid' : 'missing' };
  }
  if (Number(match[1]) > RECORD_VERSION) return { state: 'newer' };
  if (Number(match[1]) !== RECORD_VERSION) return { state: 'invalid' };
  try {
    const record = JSON.parse(match[2]);
    return recordValid(record, reference) ? { state: 'valid', record } : { state: 'invalid' };
  } catch {
    return { state: 'invalid' };
  }
}

// The status comment of an issue as this runner may use it: `{ comment, record, recordState,
// foreign }`. `comment` is the runner's own newest one or null; `record` is null unless valid.
export function readStatusComment(comments, login, reference) {
  const { record: comment, foreign } = selectRunnerRecord(comments, 'issue-state', login);
  const parsed = comment === null ? { state: 'missing' } : parseRecord(comment.body, reference);
  return {
    comment,
    record: parsed.record ?? null,
    recordState: comment === null ? 'none' : parsed.state,
    foreign: foreign.map((entry) => ({ id: entry.id, author: entry.author?.login ?? null })),
  };
}

// ---------------------------------------------------------------------------------------------
// Plans

// One plan's mirrored entry from its facts and its recorded entry, or null when the plan was never
// published: a local draft produces no write. `recorded.started` is already false after a reset.
function mirroredPlan(facts, recorded, { event, baseBranch }) {
  // Another branch's plan is never judged here: its recorded entry is the best knowledge there is.
  if (facts.elsewhere) {
    if (recorded === null) return null;
    const unverified = recorded.state === 'open' && recorded.approval === null;
    return { ...recorded, base: facts.base ?? recorded.base, unverified, elsewhere: true };
  }
  // A copy that could not be read states nothing, so the recorded entry stays as it is.
  if (facts.unreadable) return recorded && { ...recorded, unverified: true };
  const open = facts.carriers.filter(
    (carrier) => carrier.state === 'open' && carrier.plan !== null,
  );
  // The target copy wins; otherwise an open pull request that carries the plan publishes it.
  const source = facts.target ?? open[0]?.plan ?? null;
  const starting = event?.started?.plan === facts.path ? event.started : null;
  // A delivery that was closed unmerged delivers nothing any more, and its run has ended with it.
  const delivery = facts.delivery ?? recorded?.delivery ?? null;
  const abandoned = facts.carriers.some(
    (carrier) => carrier.number === delivery && carrier.state === 'closed',
  );
  const running = starting !== null || (!abandoned && (recorded?.started ?? false));
  const base = {
    path: facts.path,
    base: baseBranch,
    planPullRequest: facts.planPullRequest ?? recorded?.planPullRequest ?? null,
    delivery: abandoned ? null : delivery,
    started: running,
    branch: running ? (starting?.branch ?? recorded?.branch ?? null) : null,
  };
  if (source === null || !source.linked) {
    if (recorded === null) return null;
    const state = source === null ? 'discarded' : 'unlinked';
    return { ...base, state, approval: null, started: false, branch: null, shown: null };
  }
  // A local receipt is never mirrored, so every machine computes the same state.
  const approval = facts.approval?.source === 'receipt' ? null : (facts.approval?.state ?? null);
  return {
    ...base,
    state: source.status,
    // A `blocked` verification states nothing, so the recorded approval stays.
    approval:
      source.status !== 'open'
        ? null
        : approval === null || approval === 'blocked'
          ? (recorded?.approval ?? null)
          : approval,
    unverified: source.status === 'open' && (approval === null || approval === 'blocked'),
    shown:
      facts.target !== null
        ? { path: facts.target.path, pullRequest: null, branch: null }
        : { path: source.path, pullRequest: open[0].number, branch: open[0].branch },
  };
}

// `present`, `absent` or `keep` per mirrored role. `keep` is the answer wherever the facts do not
// establish a change: a delivered plan's labels stay until the issue is closed or cleaned up.
function expectedLabels(plans, { closed, settled }) {
  const live = plans.filter((plan) => plan.state === 'open');
  const delivered = plans.some((plan) => plan.state === 'implemented');
  const settledDown = delivered ? 'keep' : 'absent';
  let approved = settledDown;
  if (live.length > 0) {
    const known = live.filter((plan) => !plan.unverified);
    if (known.some((plan) => plan.approval !== 'approved')) approved = 'absent';
    else approved = known.length === live.length ? 'present' : 'keep';
  }
  // A started plan whose delivery is not settled yet still holds the label; any other owned one ends.
  let inProgress = 'absent';
  if (live.some((plan) => plan.started)) inProgress = 'present';
  else if (
    plans.some(
      (plan) => plan.state === 'implemented' && plan.started && !settled.includes(plan.delivery),
    )
  ) {
    inProgress = 'keep';
  }
  if (plans.length === 0) return { planned: 'keep', approved: 'keep', inProgress: 'keep' };
  const expected = { planned: live.length > 0 ? 'present' : settledDown, approved, inProgress };
  if (!closed) return expected;
  return {
    planned: expected.planned === 'absent' ? 'absent' : 'keep',
    approved: expected.approved === 'absent' ? 'absent' : 'keep',
    inProgress: 'absent',
  };
}

// ---------------------------------------------------------------------------------------------
// Closing

// Whether a reason comment of this runner already announces the close through this merge. Its lead and
// link decide, so a renamed plan or another comment language is no second announcement.
function closeAnnounced(facts, merge) {
  const link = createLinks(facts.repository).pull(merge.number);
  return facts.comments.some(
    (comment) =>
      runnerAuthored(comment.author, facts.login) &&
      Object.values(TEXT).some(({ closedLead }) =>
        normalizedBody(comment.body).startsWith(`${closedLead} ${link} `),
      ),
  );
}

// Whether an announced close of an issue that is open now never took effect, so that repeating it is
// a retry and not a second close over a person who reopened the issue: the record states the failed
// close, or GitHub, which marks a reopened issue, states no reopening. Forgejo and an external tracker
// state nothing.
function closeNeverTookEffect(facts, record) {
  if (record.failure?.operation === 'issue-close' && record.failure.code !== CLOSE_UNCONFIRMED) {
    return true;
  }
  return (
    facts.reference.externalIssue === undefined &&
    facts.repository.provider === 'github' &&
    facts.issue.reopened !== true
  );
}

// Whether a confirmed merge closes the issue: `{ close: <merge>|null, note, settled, reports }`.
function closingDecision(facts, plans, record) {
  const reports = [];
  let note = null;
  let close = null;
  const settled = [...record.settled];
  for (const merge of facts.merges) {
    if (settled.includes(merge.number)) continue;
    if (merge.outcome !== 'evaluated') {
      reports.push({
        code: 'merge-unverified',
        pullRequest: merge.number,
        detail: merge.outcome,
        ...(merge.retry === true ? { retryable: true } : {}),
      });
      continue;
    }
    if (!merge.onTarget) {
      reports.push({ code: 'merge-not-on-target', pullRequest: merge.number });
      continue;
    }
    if (merge.carried.length === 0) {
      // The merge of a plan pull request publishes the plan; it is no delivery and needs no note.
      const publishes = plans.some(
        (plan) => plan.planPullRequest === merge.number && plan.delivery !== merge.number,
      );
      if (!publishes && plans.some((plan) => plan.state === 'open' && !plan.elsewhere)) {
        note = { pullRequest: merge.number, reason: 'plan-not-implemented' };
      }
      continue;
    }
    const implemented = merge.carried.every(
      (path) => plans.find((plan) => plan.path === path)?.state === 'implemented',
    );
    if (!implemented) {
      note = { pullRequest: merge.number, reason: 'plan-not-implemented' };
      continue;
    }
    // A plan without one readable issue header links to nothing; here it may be the open one.
    const suspects = facts.suspects ?? [];
    for (const { path, named } of suspects) {
      reports.push({ code: 'plan-header-unreadable', path, named });
    }
    const open = [
      ...facts.openLinks,
      ...suspects.filter((suspect) => suspect.named).map((suspect) => suspect.path),
    ];
    if (open.length > 0) {
      // A pull request that revises the delivered plan itself is no other plan.
      const revision = open.every((path) => merge.carried.includes(path));
      note = {
        pullRequest: merge.number,
        reason: revision ? 'plan-revision-open' : 'other-plan-open',
      };
    } else if (
      !facts.issue.closed &&
      (record.closing === merge.number || closeAnnounced(facts, merge)) &&
      !closeNeverTookEffect(facts, record)
    ) {
      reports.push({ code: 'close-undecided', pullRequest: merge.number });
    } else if (
      !facts.issue.closed &&
      facts.issue.reopened === true &&
      record.closing !== merge.number &&
      !closeAnnounced(facts, merge) &&
      !record.plans.some((plan) => plan.delivery === merge.number)
    ) {
      // GitHub's `reopened` holds for any reopen in the issue's history, not only one after this
      // merge, so this deliberately also withholds a first close whenever the prior record never held
      // the merge as a delivery (no record, a delivery recorded elsewhere): a person decides. Settled,
      // so the next sync does not reverse that; beside a foreign status comment nothing persists it.
      reports.push({ code: 'close-undecided', pullRequest: merge.number });
      settled.push(merge.number);
    } else {
      settled.push(merge.number);
      close = merge;
    }
  }
  // An already closed issue needs no transition; the merge still counts as settled.
  if (close !== null) {
    // This close also answers an older one whose effect stayed unknown.
    if (record.closing !== null && !settled.includes(record.closing)) settled.push(record.closing);
    return { close: facts.issue.closed ? null : close, note: null, settled, reports };
  }
  // A note about another branch's merge was not judged here. It stays, so the calls for two branches
  // never replace each other's note in turn.
  const unjudged =
    record.note !== null &&
    plans.some((plan) => plan.elsewhere && plan.delivery === record.note.pullRequest);
  if (unjudged || (note === null && plans.some((plan) => plan.state === 'open'))) {
    note = record.note;
  }
  return { close: null, note: facts.issue.closed ? null : note, settled, reports };
}

// ---------------------------------------------------------------------------------------------
// Rendering

const TEXT = Object.freeze({
  en: {
    heading: 'Plan status',
    open: 'published',
    implemented: 'implemented',
    review: 'implemented, delivery not merged yet',
    discarded: 'discarded',
    unlinked: 'no longer linked to this issue',
    approved: 'merge approved',
    stale: 'approval void, the plan changed after it',
    absent: 'merge not approved',
    invalid: 'merge not approved',
    planPullRequest: 'plan pull request',
    delivery: 'delivery pull request',
    branch: 'in progress on',
    started: 'in progress',
    notes: {
      'plan-not-implemented': (link) =>
        `This issue stays open after ${link}: its plan is not implemented on the target branch.`,
      'other-plan-open': (link) =>
        `This issue stays open after ${link}: another linked plan is still open.`,
      'plan-revision-open': (link) =>
        `This issue stays open after ${link}: an open pull request still changes its plan.`,
    },
    closedLead: 'Closed as implemented:',
    closed: (link, plans) => `${link} merged the delivery of ${plans}.`,
  },
  de: {
    heading: 'Planstatus',
    open: 'veröffentlicht',
    implemented: 'umgesetzt',
    review: 'umgesetzt, Auslieferung noch nicht gemergt',
    discarded: 'verworfen',
    unlinked: 'nicht mehr mit diesem Issue verknüpft',
    approved: 'Merge freigegeben',
    stale: 'Freigabe hinfällig, der Plan wurde danach geändert',
    absent: 'Merge nicht freigegeben',
    invalid: 'Merge nicht freigegeben',
    planPullRequest: 'Plan-Pull-Request',
    delivery: 'Auslieferungs-Pull-Request',
    branch: 'in Arbeit auf',
    started: 'in Arbeit',
    notes: {
      'plan-not-implemented': (link) =>
        `Dieses Issue bleibt nach ${link} offen: Sein Plan ist auf dem Zielbranch nicht umgesetzt.`,
      'other-plan-open': (link) =>
        `Dieses Issue bleibt nach ${link} offen: Ein weiterer verknüpfter Plan ist noch offen.`,
      'plan-revision-open': (link) =>
        `Dieses Issue bleibt nach ${link} offen: Ein offener Pull Request ändert seinen Plan noch.`,
    },
    closedLead: 'Als umgesetzt geschlossen:',
    closed: (link, plans) => `${link} hat ${plans} ausgeliefert.`,
  },
});

// Untrusted text as one inline code span. A code span keeps markup, mentions and references inert;
// the replaced characters are the ones that could end it, break the line or reorder the display.
export function codeSpan(value) {
  const text = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}`]/gu, '�').trim();
  return `\`${text === '' ? '�' : text}\``;
}

// Percent-encoded beyond `encodeURIComponent`, whose leftovers `(` and `)` would end a link target.
const urlPath = (value) =>
  encodeRepositoryPath(value.toWellFormed()).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

function createLinks({ provider, host, slug }) {
  const base = `https://${host}/${urlPath(slug)}`;
  const forgejo = provider === 'forgejo';
  return {
    file: (branch, path) =>
      `${base}/${forgejo ? 'src/branch' : 'blob'}/${urlPath(branch)}/${urlPath(path)}`,
    branch: (branch) => `${base}/${forgejo ? 'src/branch' : 'tree'}/${urlPath(branch)}`,
    pull: (number) => `[#${number}](${base}/${forgejo ? 'pulls' : 'pull'}/${number})`,
  };
}

function planLine(plan, text, links) {
  const { shown } = plan;
  const name = codeSpan(shown?.path ?? plan.path);
  const title =
    shown === null ? name : `[${name}](${links.file(shown.branch ?? plan.base, shown.path)})`;
  const parts = [
    plan.state === 'implemented' && shown?.pullRequest != null ? text.review : text[plan.state],
  ];
  if (plan.state === 'open' && plan.approval !== null) parts.push(text[plan.approval]);
  if (plan.state === 'open' && plan.started) {
    parts.push(
      plan.branch === null
        ? text.started
        : `${text.branch} [${codeSpan(plan.branch)}](${links.branch(plan.branch)})`,
    );
  }
  if (plan.planPullRequest !== null && plan.planPullRequest !== plan.delivery) {
    parts.push(`${text.planPullRequest} ${links.pull(plan.planPullRequest)}`);
  }
  if (plan.delivery !== null) parts.push(`${text.delivery} ${links.pull(plan.delivery)}`);
  return `- ${title}: ${parts.join('; ')}`;
}

const recordedPlan = (plan) =>
  Object.fromEntries(Object.keys(PLAN_SHAPE).map((key) => [key, plan[key]]));

// The status comment for one write outcome. `outcome` names the writes that failed, so the record
// only ever claims what is true: `closeFailed`, `failedRemovals` and `failedAdds` (role lists) and
// `failure`, the last failed write or null. With `unconfirmed` the labels still to add are claimed as
// pending; with `closePending` the close of an external issue is announced but not made.
export function renderStatusComment(projection, outcome = {}) {
  const { facts, plans, record, closing } = projection;
  const {
    unconfirmed = false,
    closePending = false,
    closeFailed = closePending,
    failedRemovals = [],
    failedAdds = [],
    failure = null,
  } = outcome;
  const text = TEXT[record.language];
  const links = createLinks(facts.repository);
  const owned = { ...projection.owned };
  for (const removal of projection.removals) {
    if (failedRemovals.includes(removal.role)) owned[removal.role] = removal.label;
  }
  for (const role of failedAdds) delete owned[role];
  const pending = projection.adds
    .map((add) => add.role)
    .filter((role) => unconfirmed && owned[role] !== undefined && !failedRemovals.includes(role));
  const unclosed = !facts.issue.closed && (closing.close === null || closeFailed);
  // A failed close is what lets a later run repeat it, so it stays until the issue is closed, and
  // only a new attempt replaces it.
  const keepsFailure =
    unclosed &&
    !closePending &&
    record.failure?.operation === 'issue-close' &&
    failure?.operation !== 'issue-close';
  const undecided = unclosed && !closing.settled.includes(record.closing) ? record.closing : null;
  const next = {
    reference: facts.reference,
    language: record.language,
    owned: Object.fromEntries(
      MIRRORED_ROLES.filter((role) => owned[role] !== undefined).map((role) => [role, owned[role]]),
    ),
    pending,
    plans: plans.map(recordedPlan),
    settled: closeFailed
      ? closing.settled.filter((number) => number !== closing.close?.number)
      : closing.settled,
    closing: closePending ? closing.close.number : undecided,
    note: closing.note,
    failure: keepsFailure ? record.failure : failure,
  };
  // A record the next read would refuse costs the ownership it states, so it is never written.
  if (!recordValid(next, facts.reference)) throw new RecordInvalidError();
  return [
    STATUS_MARKER_LINE,
    `### ${text.heading}`,
    '',
    ...plans.map((plan) => planLine(plan, text, links)),
    '',
    ...(next.note === null
      ? []
      : [text.notes[next.note.reason](links.pull(next.note.pullRequest)), '']),
    serializeRecord(next),
  ].join('\n');
}

function closingComment(facts, plans, merge, language) {
  const names = plans
    .filter((plan) => merge.carried.includes(plan.path))
    .map((plan) => {
      const path = plan.shown?.path ?? plan.path;
      return `[${codeSpan(path)}](${createLinks(facts.repository).file(facts.baseBranch, path)})`;
    });
  const link = createLinks(facts.repository).pull(merge.number);
  const { closedLead, closed } = TEXT[language];
  return `${closedLead} ${closed(link, names.join(', '))}`;
}

// ---------------------------------------------------------------------------------------------
// The projection

const carried = (labels, name) =>
  labels.find((label) => label.toLowerCase() === name.toLowerCase()) ?? null;

// What the record claims for a role, or undefined. A pending claim is none: the add was announced, but
// the run ended before it could state the result. A label that is missing then is added again. One that
// is there may be the mirror's own or a person's, which nothing on the issue tells apart, so it counts
// as theirs: the mirror rather leaves a label of its own behind than removes one it did not set.
const confirmedClaim = (record, role) =>
  record.pending.includes(role) ? undefined : record.owned[role];

// The label difference: which roles to add, which owned labels to remove, and the ownership the
// record states once both succeeded. A label that was there before is never claimed.
function labelDifference(facts, record, expected, { claims }) {
  const owned = {};
  const adds = [];
  const removals = [];
  for (const role of MIRRORED_ROLES) {
    const name = facts.roles[role];
    const recorded = confirmedClaim(record, role);
    const present = recorded === undefined ? null : carried(facts.issue.labels, recorded);
    const renamed = present !== null && recorded.toLowerCase() !== name.toLowerCase();
    // A claim on a label that is gone is dropped: whoever sets it again owns it.
    if (present !== null) owned[role] = recorded;
    if (
      present !== null &&
      (expected[role] === 'absent' || (expected[role] === 'present' && renamed))
    ) {
      removals.push({ role, label: present });
      delete owned[role];
    }
    if (expected[role] === 'present' && carried(facts.issue.labels, name) === null) {
      // Without a usable record an approval could never be voided again, so it is not set at all.
      if (!claims && role === 'approved') continue;
      adds.push({ role, label: name });
      if (claims) owned[role] = name;
    }
  }
  return { owned, adds, removals };
}

const sameBody = (left, right) => normalizedBody(left) === normalizedBody(right);

// `facts`:
// - `reference`, `baseBranch`, `language`, `repository: { provider, host, slug }`, `login`
// - `roles`: the four resolved label names (`data.trackerLabels` of `config-resolve`)
// - `issue: { closed, labels, reopened }` and `comments` as `issue-comments-read` returns them;
//   `reopened` is whether the forge states that the open issue was reopened
// - `plans`: per candidate path `{ path, target, carriers, planPullRequest, delivery, approval }`;
//   `target` and each carrier's `plan` are `{ path, status, linked }` or null; a carrier is
//   `{ number, state, branch, plan }`. `unreadable: true` marks a path whose copy is not decidable,
//   `{ path, elsewhere: true, base }` a plan that targets `base` instead of `baseBranch`, null when
//   its header names no valid branch
// - `merges`: per merged pull request `{ number, outcome, onTarget, carried }`
// - `openLinks`: the linked plans that are not archived on the target, sit in an open plan PR or are
//   recorded as open for another branch
// - `suspects`: plans without one readable issue header as `{ path, named }`; `named` is whether the
//   broken header names this issue
// - `event`: `{ started: { plan, branch? } }` or null
//
// Returns `{ facts, plans, record, owned, adds, removals, closing, reasonBody, comment, reports,
// writable }`. `comment` is `null`, `{ action: 'create' }` or `{ action: 'update', id, body }`.
export function projectIssueState(facts) {
  const status = readStatusComment(facts.comments, facts.login, facts.reference);
  const reports = status.foreign.map((entry) => ({ code: 'foreign-status-comment', ...entry }));
  // Without its own comment the runner owns nothing beside a foreign one, and writes no second one.
  const foreignOnly = status.comment === null && status.foreign.length > 0;
  if (status.recordState === 'missing' || status.recordState === 'invalid') {
    reports.push({ code: 'record-invalid', id: status.comment.id });
  }
  const record = status.record ?? emptyRecord(facts.reference, facts.language);
  // An owned `inProgress` label that is gone was taken off by a person, and only a new `started` event
  // sets it again. That takes a confirmed claim under the current name: after a changed role mapping
  // the mirror itself takes the old label off, and that run may have ended before it could say so.
  const claimed = confirmedClaim(record, 'inProgress');
  const reset =
    !facts.issue.closed &&
    claimed !== undefined &&
    claimed.toLowerCase() === facts.roles.inProgress.toLowerCase() &&
    carried(facts.issue.labels, claimed) === null;
  for (const role of record.pending) {
    const label = carried(facts.issue.labels, record.owned[role]);
    if (label !== null) reports.push({ code: 'label-ownership-unknown', role, label });
  }
  const context = { event: facts.event, baseBranch: facts.baseBranch };
  const plans = [];
  for (const entry of facts.plans) {
    let recorded = record.plans.find((plan) => plan.path === entry.path) ?? null;
    if (reset && recorded?.state === 'open')
      recorded = { ...recorded, started: false, branch: null };
    const plan = mirroredPlan(entry, recorded, context);
    if (entry.elsewhere && plan === null) {
      reports.push({ code: 'plan-targets-other-branch', path: entry.path, base: entry.base });
    } else if (entry.unreadable) reports.push({ code: 'plan-unreadable', path: entry.path });
    else if (plan === null) reports.push({ code: 'plan-not-published', path: entry.path });
    if (plan !== null) plans.push(plan);
    if (entry.approval?.state === 'blocked') {
      reports.push({
        code: 'approval-blocked',
        path: entry.path,
        detail: entry.approval.blocker ?? null,
      });
    }
  }
  plans.sort((left, right) => (left.path < right.path ? -1 : 1));
  const closing = closingDecision(facts, plans, record);
  reports.push(...closing.reports);
  const projection = {
    facts,
    plans,
    record,
    closing,
    reports,
    ownComment: status.recordState === 'newer' ? null : status.comment,
  };
  // Both guards below withhold the close and the record write, so they settle nothing the record does
  // not already hold.
  if (status.recordState === 'newer') {
    reports.push({ code: 'record-newer', id: status.comment.id });
    return {
      ...projection,
      closing: { ...closing, close: null, settled: [...record.settled] },
      owned: {},
      adds: [],
      removals: [],
      reasonBody: null,
      comment: null,
      writable: false,
    };
  }
  const closed = facts.issue.closed || closing.close !== null;
  // An external issue carries no role label, so there is none to own.
  const labels =
    facts.reference.externalIssue !== undefined
      ? { owned: {}, adds: [], removals: [] }
      : labelDifference(
          facts,
          record,
          expectedLabels(plans, { closed, settled: closing.settled }),
          { claims: !foreignOnly },
        );
  Object.assign(projection, labels, { writable: !foreignOnly });
  projection.reasonBody =
    closing.close === null || closeAnnounced(facts, closing.close)
      ? null
      : closingComment(facts, plans, closing.close, record.language);
  projection.comment = null;
  if (!foreignOnly && plans.length > 0) {
    if (status.comment === null) {
      // A closed issue gets no first status comment; there is nothing left to mirror.
      if (!facts.issue.closed) projection.comment = { action: 'create' };
    } else if (
      projection.adds.length > 0 ||
      !sameBody(status.comment.body, renderStatusComment(projection))
    ) {
      projection.comment = { action: 'update', id: status.comment.id, body: status.comment.body };
    }
  }
  if (Buffer.byteLength(renderStatusComment(projection)) > MAX_COMMENT_BYTES) {
    reports.push({ code: 'comment-too-large' });
    return {
      ...projection,
      closing: { ...closing, close: null, settled: [...record.settled] },
      adds: [],
      removals: [],
      reasonBody: null,
      comment: null,
      writable: false,
    };
  }
  return projection;
}

// The ordered write list of a forge projection, as remote-tracker operations and their payloads.
// The order keeps the record true whatever fails: the close and every removal come before the status
// comment, which then states what they left; every add comes after it, so a label is claimed as
// pending before it exists, and one last update confirms the claims or withdraws those that failed.
export function issueWrites(projection) {
  const { issue: number } = projection.facts.reference;
  const writes = [];
  if (projection.reasonBody !== null) {
    writes.push({
      step: 'closing-reason',
      operation: 'issue-comment',
      input: { number, payload: { body: projection.reasonBody } },
    });
  }
  if (projection.closing.close !== null) {
    writes.push({ step: 'close', operation: 'issue-close', input: { number } });
  }
  for (const { role, label } of projection.removals) {
    writes.push({
      step: 'label-remove',
      role,
      operation: 'issue-label-remove',
      input: { number, payload: { label } },
    });
  }
  if (projection.comment !== null) {
    const payload = { body: renderStatusComment(projection, { unconfirmed: true }) };
    writes.push(
      projection.comment.action === 'create'
        ? { step: 'status-comment', operation: 'issue-comment', input: { number, payload } }
        : {
            step: 'status-comment',
            operation: 'issue-comment-update',
            input: { number, commentId: projection.comment.id, payload },
          },
    );
  }
  for (const { role, label } of projection.adds) {
    // Creating is idempotent and reads first; Forgejo adds only a label that exists.
    writes.push({
      step: 'label-create',
      role,
      operation: 'label-create',
      input: { payload: { name: label, ...LABEL_STYLE[role] } },
    });
    writes.push({
      step: 'label-add',
      role,
      operation: 'issue-label-add',
      input: { number, payload: { labels: [label] } },
    });
  }
  if (projection.comment !== null && projection.adds.length > 0) {
    writes.push({
      step: 'status-confirm',
      operation: 'issue-comment-update',
      // `commentId` null is the comment the list itself creates.
      input: {
        number,
        commentId: projection.comment.id ?? null,
        payload: { body: renderStatusComment(projection) },
      },
    });
  }
  return writes;
}

// The instructions for an external issue, which the calling agent carries out in order over the one
// established connection, stopping at the first failure. Only the two configured native states are
// ever set; `planned` and `approved` exist in the status comment alone.
//
// An external issue gets no reason comment, so its status comment announces the close first. When the
// last update is lost and a person reopens the issue, that close is undecided instead of made again;
// `onRefusal` records that the tracker refused it, which makes it repeatable. Without a status comment
// of its own the runner can record nothing: such an issue, reopened after the close, is closed again
// whenever the same merge is synced again.
//
// Without a configured done state nothing closes the issue, so its merge is not recorded as settled
// and closes it once the state is set.
//
// Returns `{ instructions, reports, settled }`; `settled` lists the merges the record holds as settled
// once every instruction is carried out.
export function externalInstructions(projection, { phase, capabilities, states }) {
  const instructions = [];
  const reports = [];
  const { comment } = projection;
  const comments = capabilities.commentCreate === true && capabilities.commentUpdateById === true;
  const transition = (role, state, rest = {}) => {
    if (typeof state === 'string') instructions.push({ action: 'set-state', role, state, ...rest });
    else reports.push({ code: 'external-state-unset', role });
  };
  // `commentId` null is the comment an earlier instruction of the list creates.
  const update = (body) => ({ action: 'comment-update', commentId: comment.id ?? null, body });
  const first = (body) =>
    comment.action === 'create' ? { action: 'comment-create', body } : update(body);
  const closes = projection.closing.close !== null;
  const closable = typeof states.done === 'string';
  const announces = closes && comments && comment !== null && closable;
  if (announces) {
    const failure = { operation: 'issue-close', target: null, code: CLOSE_REFUSED };
    instructions.push(first(renderStatusComment(projection, { closePending: true })));
    transition('done', states.done, {
      onRefusal: update(renderStatusComment(projection, { closePending: true, failure })),
    });
  } else if (closes) transition('done', states.done);
  else if (
    phase === 'unstarted' &&
    projection.plans.some((plan) => plan.state === 'open' && plan.started)
  ) {
    transition('started', states.started);
  }
  const closeFailed = closes && !closable;
  if (!comments) reports.push({ code: 'external-comment-unavailable' });
  else if (comment !== null) {
    const body = renderStatusComment(projection, { closeFailed });
    if (announces) instructions.push(update(body));
    // The projection expected the close to settle, so without it the comment may be up to date.
    else if (comment.action === 'create' || !sameBody(comment.body, body)) {
      instructions.push(first(body));
    }
  }
  const settled = closeFailed
    ? projection.closing.settled.filter((number) => number !== projection.closing.close.number)
    : [...projection.closing.settled];
  return { instructions, reports, settled };
}
