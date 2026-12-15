// What every `issue-state-sync.mjs` operation starts from: the error class, the closed-schema check,
// the project configuration, the remote-tracker reader and the branch a plan targets by default.
//
// `issue-state-sync-forge-core.mjs` (plan, apply) and `issue-state-sync-discover-core.mjs` (discover)
// import this module; it imports neither of them back.

import { resolveConfiguration as resolveProjectConfiguration } from './config-resolve-core.mjs';
import { ReadFailure, readPlanInventory } from './issue-plan-core.mjs';
import { executeOperation as trackerOperation } from './remote-tracker-core.mjs';

// The most issues one `plan` or `apply` call takes.
export const MAX_ENTRIES = 100;

export class IssueStateSyncError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'IssueStateSyncError';
    this.code = code;
    this.details = details;
  }
}

export function invalid(message, field) {
  throw new IssueStateSyncError('INVALID_INPUT', message, field === undefined ? {} : { field });
}

export const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
export const isNumber = (value) => Number.isSafeInteger(value) && value > 0;

export function closedKeys(value, allowed, field) {
  if (!isObject(value)) invalid(`${field} must be a JSON object`, field);
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) invalid(`${field} has unknown keys: ${unknown.join(', ')}`, field);
  return value;
}

// ---------------------------------------------------------------------------------------------
// Configuration

export async function readConfiguration(input, deps) {
  let data;
  try {
    data = await (deps.resolveConfiguration ?? resolveProjectConfiguration)(
      { cwd: input.cwd, tool: 'issue-state-sync' },
      { runner: deps.runner },
    );
  } catch (error) {
    throw new IssueStateSyncError(
      'CONFIGURATION_INVALID',
      `the project configuration could not be resolved: ${error?.code ?? 'unexpected failure'}`,
    );
  }
  const value = (key) => {
    const entry = data.values[key];
    return entry?.state === 'set' && typeof entry.value === 'string' ? entry.value : null;
  };
  const language = value('language.forge') ?? value('language.project');
  return {
    hidden: data.visibility === 'hidden',
    mode: value('tracker.mode') ?? 'local',
    roles: data.trackerLabels,
    language: language === 'de' ? 'de' : 'en',
    remoteToolOverride: value('tracker.remoteToolOverride'),
    deliveryBase: value('delivery.baseBranch')?.replace(/^origin\//, '') ?? null,
    states: {
      started: value('tracker.externalStartedState'),
      done: value('tracker.externalDoneState'),
    },
  };
}

// Label names are needed on the forge alone; an external issue gets no role label.
export function requireRoles({ mode, roles }) {
  if (mode !== 'remote' || roles !== null) return;
  throw new IssueStateSyncError(
    'CONFIGURATION_INVALID',
    'tracker.labels holds an invalid or duplicate label name',
  );
}

// Why an entry is never mirrored, before any tracker access; null when it is.
export function skipReason(configuration, reference) {
  if (configuration.hidden) return 'hidden-mode';
  if (configuration.mode !== 'remote' && configuration.mode !== 'external') return 'no-tracker';
  return (configuration.mode === 'external') === (reference.externalIssue !== undefined)
    ? null
    : 'reference-of-other-tracker';
}

// ---------------------------------------------------------------------------------------------
// Reads

export function trackerReader(input, configuration, deps) {
  const tracker = deps.tracker ?? trackerOperation;
  const base = {
    cwd: input.cwd,
    ...(configuration.remoteToolOverride === null
      ? {}
      : { remoteToolOverride: configuration.remoteToolOverride }),
  };
  const call = (operation, payload, options = {}) =>
    tracker(operation, { ...base, ...payload }, { runner: deps.runner, ...options });
  return {
    write: (operation, payload) => call(operation, payload, { apply: true }),
    read: async (operation, payload = {}) => {
      const envelope = await call(operation, payload);
      // Repository resolution returns the identity directly in data.
      const result = operation === 'repository-resolve' ? envelope?.data : envelope?.data?.result;
      if (envelope?.ok !== true || result === undefined) {
        throw new ReadFailure(`${operation}-failed`, envelope?.error?.code ?? null);
      }
      return result;
    },
  };
}

// Whether `error` is the definitive answer that the issue is gone: only GitHub reports a 404 or 410
// of its issue reads as `TARGET_NOT_FOUND`; any other failed read may still succeed later.
export const issueNotFound = (error) =>
  ['issue-read-failed', 'issue-comments-read-failed'].includes(error.blocker) &&
  error.detail === 'TARGET_NOT_FOUND';

// The branch a plan without a `**Base branch:**` header targets: the configured delivery base, else
// the default branch the forge states. Never the branch a caller happens to pass.
export async function readDefaultBase(configuration, reader) {
  if (configuration.deliveryBase !== null) return configuration.deliveryBase;
  const repository = await reader.read('repository-resolve');
  const { defaultBranch } = await reader.read('repository-base-read', { repository });
  if (typeof defaultBranch !== 'string' || defaultBranch === '') {
    throw new ReadFailure('repository-base-read-failed', null);
  }
  return defaultBranch;
}

export async function readLogin(reader) {
  const { login } = await reader.read('viewer-read');
  if (typeof login !== 'string' || login === '') throw new ReadFailure('viewer-read-failed', null);
  return login;
}

// The plan inventory for `references`, whose own pull-request list goes through the same reader and
// so keeps its provider override. A failed read throws.
export async function readInventory(input, references, reader, deps) {
  const tracker = async (name, payload) => {
    try {
      return { ok: true, data: { result: await reader.read(name, payload) } };
    } catch (error) {
      if (!(error instanceof ReadFailure)) throw error;
      return { ok: false, error: { code: error.detail } };
    }
  };
  const inventory = await (deps.readInventory ?? readPlanInventory)(input, references, {
    ...deps,
    tracker,
  });
  if (inventory.blocker !== undefined) throw new ReadFailure(inventory.blocker, inventory.detail);
  return inventory;
}

// Rejections of `pr-merged-plan-evidence` that concern only the plan's recorded test results or an
// issue header this module checks itself, so the merge still carries the plan.
export const STILL_CARRIED = Object.freeze([
  'no-test-results',
  'test-results-ambiguous',
  'section-oversized',
  'issue-header-missing',
  'other-issue',
]);

// What a merged pull request delivered for one issue, and the commit it left on its base.
export async function readMerge(reader, input, reference, number) {
  const evidence = await reader.read('pr-merged-plan-evidence', {
    number,
    // An external plan names no forge issue; its header is checked on the target copy.
    issues: [reference.issue ?? 1],
    planDir: input.planDir,
  });
  const archive = `${input.planDir}/archive/`;
  const paths = [
    ...evidence.issues.flatMap((issue) => issue.plans.map((plan) => plan.path)),
    ...evidence.rejected
      .filter((entry) => STILL_CARRIED.includes(entry.reason))
      .map((entry) => entry.path),
  ];
  return {
    number,
    outcome: evidence.outcome,
    onTarget: evidence.pullRequest?.base === input.baseBranch,
    commit: evidence.pullRequest?.mergeCommit ?? null,
    // The evidence was not judged because the author's permission could not be read, or because the
    // changed-file listing came back incomplete: reads that can succeed later, unlike a pull request
    // that is not the repository's own or one beyond the listing bounds, which never can.
    retry:
      (evidence.outcome === 'untrusted' &&
        evidence.trust?.reason === 'author-permission-unavailable') ||
      (evidence.outcome === 'truncated' &&
        (evidence.truncated ?? []).some(
          (entry) => entry.source === 'file-listing' && entry.bound === 'changedFiles',
        )),
    candidates: paths.map((file) => `${input.planDir}/${file.slice(archive.length)}`),
  };
}
