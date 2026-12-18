// Fixed report slots in Phase 6 ordering. Use only a validated report projection as input.
import { neutraliseLine } from './review-report-render.mjs';

// A summary stays on one line. Escape inline Markdown and the structural prefixes shared with
// review reports so a supplied field cannot introduce a report item, link, markup or instruction.
function text(value) {
  return neutraliseLine(value).replace(/[\\`*_[\]<>~&]/g, '\\$&');
}

// Keep the evidence verbatim inside a fence it cannot close. Pick the shorter safe fence.
function relay(value) {
  const size = (pattern) =>
    Array.from(value.matchAll(pattern)).reduce(
      (max, match) => Math.max(max, match[0].length + 1),
      3,
    );
  const backticks = size(/`+/g);
  const tildes = size(/~+/g);
  const fence = tildes < backticks ? '~'.repeat(tildes) : '`'.repeat(backticks);
  return `${fence}\n${value}${value.endsWith('\n') ? '' : '\n'}${fence}`;
}

const join = (values) => values.map(text).join(', ');
const latest = (events, type) => events.findLast((event) => event.type === type);

function presenceLines(event) {
  if (!event) return [];
  const lines = event.markers.map(
    ({ prNumber, possiblyStale, ageSeconds, files }) =>
      `Other gate run for PR #${prNumber}${possiblyStale ? ` (possibly stale, age ${ageSeconds}s)` : ''}${files.length ? `; shared changed files: ${join(files)}` : ''}.`,
  );
  if (event.malformed) lines.push('Another gate run has a malformed presence marker.');
  return lines;
}

function conflictLines(event) {
  const lines = [
    `Base conflict in round ${event.round}, trigger (${event.trigger}); mergeGate.conflictResolution: ${event.mode} (source: ${text(event.source)}).`,
  ];
  for (const { path, risk, resolution } of event.paths) {
    lines.push(
      `- ${text(path)} — risk: ${text(risk)}${resolution ? `; resolution: ${text(resolution)}` : ''}`,
    );
  }
  for (const { path, check, failure } of event.adjacent) {
    lines.push(
      `Adjacent file ${text(path)}, required by ${text(check)}. Verbatim pre-change failure output:\n${relay(failure)}`,
    );
  }
  for (const [label, result] of [
    ['Independent review', event.independent],
    ['Mechanical verification', event.mechanical],
  ]) {
    if (result)
      lines.push(
        `${label}: ${text(result.verdict)}. Checks executed: ${join(result.checks) || 'none'}.`,
      );
  }
  if (event.validation) lines.push(`Effective conflict validation: ${event.validation}.`);
  if (event.unmet.length) lines.push(`Unmet conditions: ${join(event.unmet)}.`);
  lines.push(`Conflict observed: ${event.observedAt}.`);
  if (event.pushConfirmedAt) lines.push(`Push confirmed: ${event.pushConfirmedAt}.`);
  if (event.commit) lines.push(`Resulting merge commit: ${event.commit}.`);
  if (event.stop) lines.push(`Conflict resolution stopped: ${text(event.stop)}.`);
  return lines;
}

function delegationLines(event, prefix) {
  const where = `Round ${event.round}${event.dispatch === undefined ? '' : `, dispatch ${event.dispatch}`}`;
  const lines = [];
  if (event.result) lines.push(`${where}, ${prefix} iterate: ${text(event.result)}.`);
  if (event.relay) lines.push(relay(event.relay));
  for (const { item, reason } of event.refused)
    lines.push(`${where}, build refused ${text(item)}: ${text(reason)}.`);
  if (event.senderError)
    lines.push(`${where}, sender stopped before delegation: ${text(event.senderError)}.`);
  return lines;
}

function repairLines(event) {
  if (!event) return [];
  const lines = [];
  for (const { name, attempts } of event.reviewer)
    lines.push(`Reviewer repair attempts for ${text(name)}: ${attempts}.`);
  for (const { name, attempts } of event.ci)
    lines.push(`CI repair attempts for ${text(name)}: ${attempts}.`);
  for (const { round, dispatch, reasons } of event.uncertain) {
    lines.push(`Round ${round}, dispatch ${dispatch}: uncertain (${join(reasons)}).`);
  }
  if (event.scopeError)
    lines.push(`Delegation blocked by an undetermined scope read: ${text(event.scopeError)}.`);
  return lines;
}

function guardLines(event, prefix) {
  if (!event) return [];
  const lines = [];
  if (event.active) {
    lines.push(
      'Comments from another account activated the human-comment guard, blocking review-driven implementation, automatic reviewer triggers, thread replies and resolutions, and merge.',
    );
    const logins = [...new Set(event.counting.map(({ login }) => login))];
    if (logins.length) lines.push(`Counting logins: ${join(logins)}.`);
    const eligible = [
      ...new Set(
        event.counting
          .filter(({ botAccountEligible }) => botAccountEligible)
          .map(({ login }) => login),
      ),
    ];
    if (!event.identityKnown) {
      lines.push('Missing authenticated account identity kept the guard active.');
    } else if (eligible.length) {
      const invocation = eligible
        .map((login) => `add ${text(login)} to mergeGate.botAccounts`)
        .join(' and ');
      lines.push(
        `Operator only, for automated accounts: ${prefix} setup ${invocation}. Answer or resolve a person's comment instead.`,
      );
    }
  } else {
    lines.push('No comments from another account activated the human-comment guard.');
  }
  for (const { login, topLevel, threadItems } of event.botAccounts) {
    lines.push(
      `Excluded solely by mergeGate.botAccounts, ${text(login)}: ${topLevel} top-level comments, ${threadItems} review-thread items.`,
    );
  }
  for (const { reviewer, botAccount } of event.overlaps) {
    lines.push(
      `Overlap between mergeGate.bots (${text(reviewer)}) and mergeGate.botAccounts (${text(botAccount)}): a configured-reviewer match was handled as the reviewer. Only a user-typed record matching no reviewer and matching the bot account exactly was excluded.`,
    );
  }
  const surfaces = {
    'review-thread': 'unresolved review thread',
    'top-level-comment': 'top-level comment',
    'changes-requested-review': 'changes-requested review',
  };
  for (const { author, surface, id } of event.own) {
    lines.push(
      `Excluded by authenticated account identity: ${text(author)}, ${surfaces[surface]} ${text(id)}.`,
    );
  }
  return lines;
}

function waiverLines(event) {
  switch (event?.outcome) {
    case 'merged':
      return [
        `Merge performed on a waived check list (round ${event.round}, verified head ${event.head}). No check was verified because the fresh read reported no check list at all.`,
      ];
    case 'declined':
      return ['The declined no-check-list waiver blocked the merge.'];
    case 'unanswered':
      return ['The unanswered no-check-list waiver blocked the merge.'];
    case 'non-interactive':
      return [
        'The non-interactive run could not pose the no-check-list waiver. An interactive run with mergeGate.completion: merge is required.',
      ];
    case 'report-mode':
      return [
        'The check list was unreported. The no-check-list waiver was not posed because the completion mode is not merge.',
      ];
    default:
      return [];
  }
}

const UNUSED_POLICY_REASONS = {
  'base-not-listed': 'the base is not listed',
  'check-reported': 'a check was reported',
  'read-error': 'the status/check read failed',
  'policy-read-failed': 'the policy read failed',
  'no-base-ref': 'the read supplied no baseRef',
  'base-blob-missing': 'the base blob was missing',
  'base-blob-unreadable': 'the base blob was unreadable',
  'base-blob-mismatch': 'the base blob differed',
  'invalid-value': 'the configured policy value is invalid',
  'unattended-disabled': 'the non-interactive run has no mergeGate.noCiPolicy.unattended: true',
  'report-mode': 'the completion mode is not merge',
};

function policyLines(event, latestUse) {
  if (!event || event.outcome === 'clear') return [];
  if (event.outcome === 'used') {
    return [
      `Declared mergeGate.noCiPolicy used for base ${text(event.base)}. No check was verified. A check that attached after the fresh Phase-4 read, or CI this pull request introduces, looks exactly like none.`,
    ];
  }
  const code = event.code ? ` (${text(event.code)})` : '';
  if (event.outcome === 'merge-failed') {
    const evidence =
      event.mutationMayHaveSucceeded === false && event.httpStatus
        ? `refused by the forge (HTTP ${event.httpStatus})`
        : event.rereadState
          ? text(event.rereadState)
          : '';
    return [
      ...policyLines(latestUse),
      `Merge not performed under the no-CI policy${code}${evidence ? `: ${evidence}` : ''}.`,
    ];
  }
  const setting = event.githubAllChecks
    ? ' On GitHub, the policy needs mergeGate.requireAllChecks: false here.'
    : '';
  return [
    `Declared mergeGate.noCiPolicy not used: ${UNUSED_POLICY_REASONS[event.reason]}${code}.${setting}`,
  ];
}

function waitLines(event, prefix) {
  if (!event) return [];
  const kind = event.kind === 'checks' ? 'checks' : 'bots';
  return [
    `Pending ${kind} in round ${event.round}: ${join(event.pending) || 'pending names unavailable'}.`,
    ...(event.errorCode ? [`Wait stopped: ${text(event.errorCode)}.`] : []),
    `Continue with ${prefix} merge-gate ${event.pullRequest}.`,
  ];
}

export function renderMergeGateReport(events, { returnKind, invocationPrefix }) {
  if (returnKind === 'BLOCKED-USER' || returnKind === 'SUSPENDED deferred-gate') return {};
  if (returnKind === 'SUSPENDED host-pr-watch') {
    return { wait: waitLines(latest(events, 'wait'), invocationPrefix) };
  }

  const wait = latest(events, 'wait');
  const slots = {
    presence: presenceLines(latest(events, 'presence')),
    checks: [],
    conflicts: [],
    delegations: [],
    repairs: repairLines(latest(events, 'repairs')),
    guard: guardLines(latest(events, 'guard'), invocationPrefix),
    waiver: waiverLines(latest(events, 'waiver')),
    noCi: [],
    wait: wait?.disposition === 'stop' ? waitLines(wait, invocationPrefix) : [],
  };
  // Later reads of the same round replace its check outcome while retaining round order.
  const checks = new Map();
  let noCi;
  let latestUse;
  for (const event of events) {
    switch (event.type) {
      case 'checks':
        checks.set(event.round, event.outcome);
        break;
      case 'conflict':
        slots.conflicts.push(...conflictLines(event));
        break;
      case 'delegation':
        slots.delegations.push(...delegationLines(event, invocationPrefix));
        break;
      case 'no-ci':
        noCi = event;
        if (event.outcome !== 'merge-failed')
          latestUse = event.outcome === 'used' ? event : undefined;
        break;
    }
  }
  for (const [round, outcome] of checks)
    slots.checks.push(`Round ${round} checks: ${text(outcome)}.`);
  slots.noCi = policyLines(noCi, latestUse);
  return slots;
}
