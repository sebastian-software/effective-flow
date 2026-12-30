// The GitHub half of the `remote-tracker` plan builder.
//
// `buildCommandPlan` in `remote-tracker-core.mjs` dispatches here when the resolved provider is
// `github`, so this file holds one `switch (operation)` plus the helpers whose only code consumer
// is that switch: the `gh` host arguments, the pull-request status GraphQL query, and the review
// payload builders, plus `normalizeGithubChangedFile`, the one payload mapping only this provider
// spells. The thread-reply body is built in the shared core, because the Forgejo adapter posts the
// same body.
//
// It imports from `remote-tracker-shared-core.mjs` and `remote-tracker-decomposition-core.mjs`;
// the native sub-issue cases are the only plan sites that reach into the decomposition subsystem.

import {
  FORGE_LANGUAGE_ADR_PATH,
  ISSUE_STATE_READ_TIMEOUT_MS,
  MERGE_METHOD_FLAGS,
  REPOSITORY_READ_TIMEOUT_MS,
  assertNoIssueCloseStateOverride,
  assertPublishable,
  buildThreadReplyBody,
  checksWaitCursor,
  checksWaitSettings,
  checksWaitWindow,
  commentMarker,
  encodeRepositoryPath,
  expectedHeadSha,
  fail,
  ghRepoArgs,
  issueListSince,
  issueNumber,
  jsonStdin,
  markBody,
  mergeMethod,
  mergeBody,
  mergeSubject,
  mutationPlan,
  payloadInteger,
  prNumber,
  publishableText,
  publishedRef,
  publishedText,
  publishedTitle,
  publishingVisibility,
  requireCommitOid,
  requireNumber,
  requireObject,
  requireString,
  resolveVisibility,
  wakeWaitSettings,
} from './remote-tracker-shared-core.mjs';
import {
  childIssuePayload,
  decompositionKey,
  parentIssueNumber,
} from './remote-tracker-decomposition-core.mjs';

const REVIEW_EVENTS = Object.freeze(['COMMENT']);

// GitHub's `pulls/<n>/files` statuses mapped onto the neutral set `pr-merged-plan-evidence` judges:
// `added`, `modified`, `renamed` and `removed` keep their name, while `copied`, `changed`,
// `unchanged` and any other value become `unsupported`, which rejects that candidate.
const GITHUB_FILE_STATUSES = Object.freeze({
  added: 'added',
  modified: 'modified',
  renamed: 'renamed',
  removed: 'removed',
});

// One `pulls/<n>/files` entry as `{ path, previousPath?, status }` with the neutral status above;
// an entry that is not an object with a string `filename` is a malformed payload.
export function normalizeGithubChangedFile(item) {
  if (item === null || typeof item !== 'object' || typeof item.filename !== 'string') {
    fail('INVALID_PAYLOAD', 'provider returned a malformed changed-file entry');
  }
  return {
    path: item.filename,
    ...(typeof item.previous_filename === 'string' ? { previousPath: item.previous_filename } : {}),
    status: Object.hasOwn(GITHUB_FILE_STATUSES, item.status)
      ? GITHUB_FILE_STATUSES[item.status]
      : 'unsupported',
  };
}

const REVIEW_SIDES = Object.freeze(['LEFT', 'RIGHT']);

function reviewCommentSide(value, field) {
  const side =
    value === undefined || value === null
      ? 'RIGHT'
      : requireString(value, field).trim().toUpperCase();
  if (!REVIEW_SIDES.includes(side)) {
    fail('INVALID_PAYLOAD', `${field} must be LEFT or RIGHT`, {
      field,
      value,
      supported: [...REVIEW_SIDES],
    });
  }
  return side;
}

// Builds the provider-neutral payload for one pull-request review carrying inline comments.
// The event is pinned to the neutral comment event: this operation never approves a pull
// request and never requests changes, so any other event value is rejected here instead of
// being forwarded to the provider. Every input is validated before a request is planned, so
// an invalid comment fails closed with the same structured error shape as every other payload.
// The review body is mandatory and the comment array is optional: the publication contract
// requires body-only submissions — a short summary when nothing was found, and a finding on a
// line outside the diff that must not be anchored onto a wrong line — while a submission
// without body text carries nothing to publish and would be rejected by the provider anyway.
// Body and comment bodies are stamped with the `pr-review` marker from the marker table, so no
// caller has to hand-write it and repeat suppression cannot be defeated by a reworded marker.
// In hidden mode (`visibility: hidden`, from `options` or the payload) no marker is stamped and a
// body that names the tool is refused instead.
export function buildReviewPayload(input, options = {}) {
  requireObject(input, 'payload');
  const visibility = resolveVisibility(options.visibility ?? input.visibility);
  const event =
    input.event === undefined || input.event === null
      ? 'COMMENT'
      : requireString(input.event, 'payload.event').trim().toUpperCase();
  if (!REVIEW_EVENTS.includes(event)) {
    fail('INVALID_PAYLOAD', 'payload.event must be COMMENT', {
      field: 'payload.event',
      value: input.event,
      supported: [...REVIEW_EVENTS],
    });
  }
  const marker = commentMarker('pr-review');
  const body = markBody(
    marker,
    publishableText(input.body, 'payload.body'),
    visibility,
    'payload.body',
  );
  const comments = input.comments ?? [];
  if (!Array.isArray(comments)) {
    fail('INVALID_PAYLOAD', 'payload.comments must be an array', {
      field: 'payload.comments',
    });
  }
  return {
    body,
    event,
    comments: comments.map((comment, index) => {
      const field = `payload.comments[${index}]`;
      requireObject(comment, field);
      return {
        path: requireString(comment.path, `${field}.path`),
        line: payloadInteger(comment.line, `${field}.line`),
        side: reviewCommentSide(comment.side, `${field}.side`),
        body: markBody(
          marker,
          publishableText(comment.body, `${field}.body`),
          visibility,
          `${field}.body`,
        ),
      };
    }),
  };
}

function ghHostArgs(repository) {
  return repository.host === 'github.com' ? [] : ['--hostname', repository.host];
}

// The steps of the three repository content reads (`repository-base-read`,
// `repository-paths-check`, `repository-forge-language-read`). `executeOperation` in
// `remote-tracker-core.mjs` runs them in order; `buildGithubCommandPlan` answers each operation
// with its first step as the preview. Every step is a bounded `GET` of raw REST JSON.
export function buildGithubRepositoryReadPlan(step, repository, params = {}) {
  const base = `repos/${repository.owner}/${repository.repository}`;
  const read = (endpoint) =>
    mutationPlan('gh', ['api', ...ghHostArgs(repository), '--method', 'GET', endpoint], undefined, {
      timeoutMs: REPOSITORY_READ_TIMEOUT_MS,
    });
  switch (step) {
    case 'repository':
      return read(base);
    // The ref endpoint takes a branch name containing `/` as further path segments.
    case 'branch-head':
      return read(
        `${base}/git/ref/heads/${encodeRepositoryPath(requireString(params.branch, 'branch'))}`,
      );
    // `truncated: true` marks a listing GitHub cut at its own entry or size limit.
    case 'tree':
      return read(`${base}/git/trees/${requireCommitOid(params.oid)}?recursive=1`);
    case 'content':
      return read(
        `${base}/contents/${encodeRepositoryPath(requireString(params.path, 'path'))}?${new URLSearchParams({ ref: requireCommitOid(params.oid) })}`,
      );
    // The issue search filters pull requests out on the forge, so the 30 titles are 30 issues even
    // where pull requests outnumber them; the result is wrapped in `items`.
    case 'issue-titles':
      return read(
        `search/issues?${new URLSearchParams({
          q: `repo:${repository.owner}/${repository.repository} is:issue`,
          sort: 'created',
          order: 'desc',
          per_page: '30',
        })}`,
      );
    default:
      fail('INVALID_PAYLOAD', `unknown repository read step: ${step}`);
  }
}

// The selections of the two JSON reads of the gate. Both are pinned rather than requested
// wholesale: an unknown field is rejected outright, so naming every field fails loudly on an
// incompatible provider instead of silently returning a differently shaped payload.
//
// The status read has to be GraphQL rather than `gh pr view --json`, because requiredness is the one
// fact the porcelain projection cannot express at all: none of its fields states whether branch
// protection marks a check as required, so `mergeGate.requireAllChecks: false` — documented as "the
// forge's own required-checks definition decides" — had no definition to consult, and the check list
// correctly reported no `required` flag rather than guessing one. GraphQL states it per context as
// `isRequired(pullRequestNumber:)`, on both members of the rollup union, and a single query returns
// it together with everything the old projection returned. That is what makes the switch worth it:
// head SHA, base ref, state, draft flag, check list, requiredness, and the forge's own merge state
// stay read at one instant instead of being correlated across two requests, which is the property
// that makes them usable as a merge precondition at all.
//
// `commits(last:1)` is requested for exactly one value: the head commit's own timestamp, which the
// gate compares against an automatic reviewer's latest comment. It rides on this read rather than on
// a second request, so the two values it correlates describe the same instant. `contexts` reports
// its `totalCount` alongside its nodes so a truncated page can be detected — see
// `flattenPullRequestStatus` in `remote-tracker-core.mjs`, which is where that count is acted on.
//
// The rollup reports every run on the head commit, including runs a later run of the same check
// superseded, and states no order among them. Each `CheckRun` therefore also selects `databaseId`,
// which rises with every re-run and orders the runs of one check, and its check suite's app slug
// plus the workflow run's triggering event and workflow id, which together identify the check
// whose runs may supersede one another; `latestCheckRuns` in `remote-tracker-core.mjs` keeps only
// the latest run per identity. The workflow is selected by its `databaseId` rather than its name
// because workflow names are not unique: two workflow files may both declare `name: CI`. The
// workflow run's own `databaseId` is selected so two same-named runs of ONE workflow run can be
// recognized and left uncollapsed: they are distinct jobs sharing a display name, since the rollup
// already drops the superseded attempts of a re-run, and GraphQL exposes no per-job id to order them.
// The check suite's own `databaseId` does the same for a run outside GitHub Actions, which states
// `workflowRun: null` and is identified by its app slug instead: a GitHub App may create several
// same-named check runs in ONE check suite, and nothing here orders them as re-runs, so only runs of
// different suites may supersede one another. A GitHub Actions run ignores its suite id.
// `startedAt`/`completedAt` give a check run its instants, and a status context's `createdAt` gives
// it only its completion instant.
const PR_STATUS_QUERY = `query($owner:String!,$repo:String!,$number:Int!){repository(owner:$owner,name:$repo){pullRequest(number:$number){number title url state isDraft mergeable mergeStateStatus baseRefName headRefOid commits(last:1){nodes{commit{oid committedDate statusCheckRollup{contexts(first:100){totalCount nodes{__typename ... on CheckRun{name status conclusion detailsUrl isRequired(pullRequestNumber:$number) databaseId startedAt completedAt checkSuite{databaseId app{slug} workflowRun{databaseId event workflow{databaseId}}}} ... on StatusContext{context state targetUrl isRequired(pullRequestNumber:$number) createdAt}}}}}}}}}}`;

// `includeCheckIdentity: true` adds one selection: the workflow run's file path
// (`WorkflowRun.file: WorkflowRunFile`, nullable, whose `path: String!` is the repository-relative
// workflow file such as `.github/workflows/ci.yml`). Everything else the identity reports — the
// typename, the app slug, the event, and the head the rollup belongs to — the base query already
// selects. A separate constant rather than an always-on field keeps the default plan, and with it
// the `data.command` preview the canned eval envelopes carry, byte-for-byte unchanged.
const PR_STATUS_IDENTITY_QUERY = PR_STATUS_QUERY.replace(
  'workflowRun{databaseId event workflow{databaseId}}',
  'workflowRun{databaseId event file{path} workflow{databaseId}}',
);

// Separate from the normal status read: used only to prove an absent required context for
// T3's optional-pending wait. App database ids preserve REST integration/app identity.
const REQUIRED_POLICY_QUERY = `query($owner:String!,$repo:String!,$number:Int!,$ref:String!){repository(owner:$owner,name:$repo){nameWithOwner viewerPermission ref(qualifiedName:$ref){name branchProtectionRule{id}} pullRequest(number:$number){number baseRefName headRefOid commits(last:1){nodes{commit{oid statusCheckRollup{contexts(first:100){totalCount nodes{__typename ... on CheckRun{name checkSuite{app{databaseId}}} ... on StatusContext{context}}}}}}}}}}`;
const REQUIRED_POLICY_BUDGET_MS = 30_000;
const REQUIRED_POLICY_REQUEST_TIMEOUT_MS = 10_000;

export function buildGithubRequiredPolicyPlan(input, repository) {
  return mutationPlan(
    'gh',
    ['api', ...ghHostArgs(repository), 'graphql', '--input', '-'],
    jsonStdin({
      query: REQUIRED_POLICY_QUERY,
      variables: {
        owner: repository.owner,
        repo: repository.repository,
        number: prNumber(input),
        ref: `refs/heads/${requireString(input.baseRef, 'baseRef')}`,
      },
    }),
  );
}

// Ends a bounded evidence read as `unavailable` with this reason instead of an operation error.
function uncertain(reason) {
  throw Object.assign(new Error(reason), { policyUnavailable: true });
}

// A malformed input stays an operation error; every other failure is only missing evidence.
function unavailableReason(error, fallback) {
  if (error?.code === 'INVALID_PAYLOAD') throw error;
  return error?.policyUnavailable ? error.message : fallback;
}

function requiredContext(name, appId) {
  if (
    typeof name !== 'string' ||
    !name ||
    !(appId === null || (Number.isSafeInteger(appId) && appId > 0))
  )
    uncertain('policy-identity-unavailable');
  return { name, appId };
}

// The contexts one `required_status_checks` branch rule names.
function ruleContexts(rule) {
  if (!Array.isArray(rule.parameters?.required_status_checks))
    uncertain('policy-contexts-unreadable');
  // GitHub omits the optional integration_id for a source-independent requirement.
  return rule.parameters.required_status_checks.map((check) =>
    requiredContext(check?.context, check?.integration_id ?? null),
  );
}

// The contexts of a classic `required_status_checks` object, whose `checks` must cover `contexts`.
function classicContexts(checks) {
  if (!Array.isArray(checks?.checks) || !Array.isArray(checks.contexts))
    uncertain('policy-contexts-unreadable');
  const required = checks.checks.map((check) =>
    requiredContext(check?.context, check?.app_id === -1 ? null : check?.app_id),
  );
  if (checks.contexts.some((name) => !required.some((check) => check.name === name)))
    uncertain('policy-identity-unavailable');
  return required;
}

// The bounded transport of the evidence reads below: one budget over all requests, one limit per
// request, and `commands` as the evidence of what ran.
function boundedEvidenceReader(repository, runner) {
  const commands = [];
  const deadline = performance.now() + REQUIRED_POLICY_BUDGET_MS;
  const run = async (plan) => {
    const remaining = Math.floor(deadline - performance.now());
    if (remaining < 1) uncertain('policy-read-timeout');
    const bounded = { ...plan, timeoutMs: Math.min(remaining, REQUIRED_POLICY_REQUEST_TIMEOUT_MS) };
    commands.push(bounded);
    const response = await runner(bounded);
    if (
      performance.now() >= deadline ||
      response?.timedOut === true ||
      response?.error?.code === 'ETIMEDOUT' ||
      response?.signal === 'SIGTERM' ||
      response?.signal === 'SIGKILL'
    )
      uncertain('policy-read-timeout');
    return response;
  };
  const rest = async (path, allowAbsent = false) => {
    const response = await run(
      mutationPlan('gh', ['api', ...ghHostArgs(repository), '--include', path]),
    );
    const match = response?.stdout?.match(
      /^HTTP\/\S+ (\d{3})[^\n]*\r?\n([\s\S]*?)\r?\n\r?\n([\s\S]*)$/,
    );
    if (!match) uncertain('policy-response-unreadable');
    let body;
    try {
      body = JSON.parse(match[3]);
    } catch {
      uncertain('policy-response-unreadable');
    }
    if (allowAbsent && match[1] === '404' && body?.message === 'Branch not protected')
      return { body: null };
    if (response.status !== 0 || match[1] !== '200') uncertain('policy-access-unavailable');
    const hasNext = /^link:[^\r\n]*;\s*rel="next"/im.test(match[2]);
    return { body, hasNext };
  };
  const prefix = `repos/${repository.owner}/${repository.repository}`;
  // Every active rule of the branch, inherited ones included.
  const branchRules = async (branch) => {
    const rules = [];
    for (let page = 1; page <= 10; page++) {
      const { body: items, hasNext } = await rest(
        `${prefix}/rules/branches/${branch}?per_page=100&page=${page}`,
      );
      if (!Array.isArray(items) || items.length > 100) uncertain('policy-page-unreadable');
      if (items.some((rule) => typeof rule?.type !== 'string')) uncertain('policy-page-unreadable');
      rules.push(...items);
      if (items.length < 100 && !hasNext) return rules;
    }
    return uncertain('policy-page-limit');
  };
  return { commands, run, rest, prefix, branchRules };
}

// Each request is bounded; two identical policy snapshots bracket the reported contexts.
// Unknown actor exemptions are deliberately unsupported instead of guessing who will merge.
export async function readGithubRequiredPolicy(input, repository, runner) {
  const { commands, run, rest, prefix, branchRules } = boundedEvidenceReader(repository, runner);
  const unavailable = (reason) => ({ result: { availability: 'unavailable', reason }, commands });
  const branch = encodeURIComponent(input.baseRef);
  const snapshot = async () => {
    const rules = await branchRules(branch);
    const required = [];
    const details = [];
    const ids = new Set();
    for (const rule of rules) {
      if (rule.type !== 'required_status_checks') continue;
      if (
        !Number.isSafeInteger(rule.ruleset_id) ||
        rule.ruleset_id < 1 ||
        !['Repository', 'Organization', 'Enterprise'].includes(rule.ruleset_source_type)
      )
        uncertain('policy-enforcement-unavailable');
      if (!ids.has(rule.ruleset_id)) {
        if (ids.size >= 100) uncertain('policy-ruleset-limit');
        ids.add(rule.ruleset_id);
        const { body: detail } = await rest(
          `${prefix}/rulesets/${rule.ruleset_id}?includes_parents=true`,
        );
        if (
          detail?.id !== rule.ruleset_id ||
          detail.enforcement !== 'active' ||
          !Array.isArray(detail.bypass_actors) ||
          detail.bypass_actors.length !== 0
        )
          uncertain('policy-exemption-unavailable');
        details.push(detail);
      }
      required.push(...ruleContexts(rule));
    }
    const { body: classic } = await rest(`${prefix}/branches/${branch}/protection`, true);
    const { body: branchData } = await rest(`${prefix}/branches/${branch}`);
    if (branchData?.name !== input.baseRef) uncertain('policy-branch-mismatch');
    if (classic !== null) {
      if (branchData.protection?.enabled !== true) uncertain('classic-policy-conflict');
      if (classic.enforce_admins?.enabled !== true) uncertain('policy-exemption-unavailable');
      if (classic.required_status_checks !== null)
        required.push(...classicContexts(classic.required_status_checks));
    } else if (branchData.protection?.enabled !== false) uncertain('classic-absence-unproven');
    return { rules, details, classic, required };
  };
  const readContexts = async (policy) => {
    const response = await run(buildGithubRequiredPolicyPlan(input, repository));
    if (response?.status !== 0) uncertain('policy-snapshot-unreadable');
    let raw;
    try {
      raw = JSON.parse(response.stdout);
    } catch {
      uncertain('policy-snapshot-unreadable');
    }
    const repo = raw?.data?.repository;
    const pr = repo?.pullRequest;
    if (
      raw.errors ||
      repo?.nameWithOwner?.toLowerCase() !==
        `${repository.owner}/${repository.repository}`.toLowerCase() ||
      pr?.number !== prNumber(input) ||
      pr.headRefOid !== input.headSha ||
      pr.baseRefName !== input.baseRef ||
      repo.ref?.name !== input.baseRef
    )
      uncertain('policy-snapshot-changed');
    if (
      policy.classic === null &&
      !(repo.viewerPermission === 'ADMIN' && repo.ref.branchProtectionRule === null)
    )
      uncertain('classic-absence-unproven');
    if (policy.classic !== null && !repo.ref.branchProtectionRule?.id)
      uncertain('classic-policy-conflict');
    const commits = pr.commits?.nodes;
    if (
      !Array.isArray(commits) ||
      commits.length !== 1 ||
      commits[0]?.commit?.oid !== input.headSha
    )
      uncertain('policy-snapshot-changed');
    const connection = commits[0].commit.statusCheckRollup?.contexts;
    if (!Array.isArray(connection?.nodes) || !Number.isSafeInteger(connection.totalCount))
      uncertain('policy-checks-incomplete');
    if (connection.totalCount > connection.nodes.length)
      fail('INVALID_PAYLOAD', 'provider returned a truncated check rollup', {
        totalCount: connection.totalCount,
        received: connection.nodes.length,
      });
    if (connection.totalCount !== connection.nodes.length) uncertain('policy-checks-incomplete');
    return connection.nodes.map((check) => {
      const name = check?.__typename === 'StatusContext' ? check.context : check?.name;
      if (typeof name !== 'string' || name.length === 0) uncertain('policy-identity-unavailable');
      if (check.__typename === 'StatusContext')
        return { name: check.context, appId: null, kind: 'status' };
      if (check.__typename === 'CheckRun')
        return { name: check.name, appId: check.checkSuite?.app?.databaseId, kind: 'check' };
      uncertain('policy-identity-unavailable');
    });
  };
  try {
    const before = await snapshot();
    await readContexts(before);
    const after = await snapshot();
    const reported = await readContexts(after);
    if (JSON.stringify(before) !== JSON.stringify(after))
      return unavailable('policy-snapshot-changed');
    const required = [
      ...new Map(after.required.map((check) => [JSON.stringify(check), check])).values(),
    ];
    const missing = [];
    for (const requirement of required) {
      const matches = reported.filter((check) => check.name === requirement.name);
      if (
        matches.some(
          (check) =>
            check.kind === 'check' && !(Number.isSafeInteger(check.appId) && check.appId > 0),
        )
      )
        uncertain('policy-identity-unavailable');
      if (requirement.appId === null) {
        if (new Set(matches.map((check) => `${check.kind}:${check.appId}`)).size > 1)
          uncertain('policy-identity-ambiguous');
        if (matches.length === 0) missing.push(requirement);
      } else {
        // A legacy status has no app identity; it cannot prove coverage of an app-bound name.
        if (matches.some((check) => check.kind === 'status'))
          uncertain('policy-identity-ambiguous');
        if (!matches.some((check) => check.appId === requirement.appId)) missing.push(requirement);
      }
    }
    return {
      result: {
        availability: 'verified',
        repository: `${repository.owner}/${repository.repository}`,
        number: prNumber(input),
        headSha: input.headSha,
        baseRef: input.baseRef,
        required,
        missing,
      },
      commands,
    };
  } catch (error) {
    return unavailable(unavailableReason(error, 'policy-read-failed'));
  }
}

const CLASSIC_ENFORCEMENT_LEVELS = Object.freeze(['off', 'non_admins', 'everyone']);

// The classic required contexts as the branch summary states them. The summary, unlike
// `/protection`, is readable without admin rights, so no access failure can pass for absence.
function summaryContexts(branch, baseRef, rules) {
  if (branch?.name !== baseRef) uncertain('policy-branch-mismatch');
  const enabled = branch.protection?.enabled;
  if (typeof branch.protected !== 'boolean' || typeof enabled !== 'boolean')
    uncertain('policy-branch-unreadable');
  // A branch protected by neither source, or an enabled protection on an unprotected branch.
  if (branch.protected ? !enabled && rules.length === 0 : enabled)
    uncertain('classic-policy-conflict');
  const checks = branch.protection.required_status_checks;
  if (!enabled && (checks === undefined || checks === null)) return [];
  if (!CLASSIC_ENFORCEMENT_LEVELS.includes(checks?.enforcement_level))
    uncertain('policy-contexts-unreadable');
  const required = classicContexts(checks);
  if (required.length > 0 && (!enabled || checks.enforcement_level === 'off'))
    uncertain('classic-policy-conflict');
  return required;
}

// `base-required-checks-read`: the contexts a branch requires, from active rules and classic
// protection. It proves only that a context is required, so it reads no bypass rights. A context
// several sources require is one entry with its hardest binding: another app outranks an
// unresolved one, that outranks GitHub Actions, and a source without a binding adds nothing.
export async function readGithubBaseRequiredChecks(input, repository, runner) {
  const { commands, rest, prefix, branchRules } = boundedEvidenceReader(repository, runner);
  const { baseRef } = input;
  try {
    const branch = encodeURIComponent(baseRef);
    const rules = await branchRules(branch);
    const { body: summary } = await rest(`${prefix}/branches/${branch}`);
    const required = [
      ...rules.filter((rule) => rule.type === 'required_status_checks').flatMap(ruleContexts),
      ...summaryContexts(summary, baseRef, rules),
    ];
    let actionsAppId = null;
    if (required.some((check) => check.appId !== null)) {
      try {
        const { body: app } = await rest('apps/github-actions');
        if (app?.slug === 'github-actions' && Number.isSafeInteger(app.id) && app.id > 0)
          actionsAppId = app.id;
      } catch (error) {
        // The bindings stay `unresolved`; the required contexts themselves are proven.
        unavailableReason(error);
      }
    }
    const binding = (appId) => {
      if (appId === null) return 'none';
      if (actionsAppId === null) return 'unresolved';
      return appId === actionsAppId ? 'github-actions' : 'other';
    };
    const strength = ['none', 'github-actions', 'unresolved', 'other'];
    const bindings = new Map();
    for (const { name, appId } of required) {
      const app = binding(appId);
      if (strength.indexOf(app) > strength.indexOf(bindings.get(name))) bindings.set(name, app);
    }
    return {
      result: {
        availability: 'available',
        reason: null,
        baseRef,
        required: [...bindings].map(([context, app]) => ({ context, app })),
      },
      commands,
    };
  } catch (error) {
    const reason = unavailableReason(error, 'policy-read-failed');
    return { result: { availability: 'unavailable', reason, baseRef, required: null }, commands };
  }
}

// The check selection of `PR_STATUS_IDENTITY_QUERY` for one commit, without `isRequired`, which
// needs a pull request.
const COMMIT_CHECKS_QUERY = `query($owner:String!,$repo:String!,$oid:GitObjectID!){repository(owner:$owner,name:$repo){object(oid:$oid){__typename ... on Commit{oid statusCheckRollup{contexts(first:100){totalCount nodes{__typename ... on CheckRun{name status conclusion detailsUrl databaseId startedAt completedAt checkSuite{databaseId app{slug} workflowRun{databaseId event file{path} workflow{databaseId}}}} ... on StatusContext{context state targetUrl createdAt}}}}}}}}`;

// The raw check rollup of `commit-checks-read`: `{ nodes, commands }`, or `{ reason, commands }`
// when it is not provably complete. No rollup at all is not an empty list.
export async function readGithubCommitChecks(commitSha, repository, runner) {
  const { commands, run } = boundedEvidenceReader(repository, runner);
  try {
    const response = await run(
      mutationPlan(
        'gh',
        ['api', ...ghHostArgs(repository), 'graphql', '--input', '-'],
        jsonStdin({
          query: COMMIT_CHECKS_QUERY,
          variables: { owner: repository.owner, repo: repository.repository, oid: commitSha },
        }),
      ),
    );
    if (response?.status !== 0) uncertain('checks-access-unavailable');
    let raw;
    try {
      raw = JSON.parse(response.stdout);
    } catch {
      uncertain('checks-unreadable');
    }
    if (raw?.errors || !raw?.data?.repository) uncertain('checks-unreadable');
    const commit = raw.data.repository.object;
    if (commit === null) uncertain('commit-not-found');
    if (commit?.__typename !== 'Commit' || commit.oid !== commitSha) uncertain('commit-mismatch');
    if (commit.statusCheckRollup === null) uncertain('checks-not-reported');
    const contexts = commit.statusCheckRollup?.contexts;
    if (!Array.isArray(contexts?.nodes) || !Number.isSafeInteger(contexts.totalCount))
      uncertain('checks-unreadable');
    if (contexts.totalCount > contexts.nodes.length) uncertain('checks-truncated');
    if (contexts.totalCount !== contexts.nodes.length) uncertain('checks-unreadable');
    for (const node of contexts.nodes) {
      const name = node?.__typename === 'StatusContext' ? node.context : node?.name;
      if (!['CheckRun', 'StatusContext'].includes(node?.__typename) || !name)
        uncertain('checks-unreadable');
    }
    return { nodes: contexts.nodes, commands };
  } catch (error) {
    const reason = unavailableReason(error, 'checks-read-failed');
    return { reason: reason === 'policy-read-timeout' ? 'checks-read-timeout' : reason, commands };
  }
}

// The review-thread read pages two connections: `reviewThreads` and each thread's nested
// `comments`. It runs its own cursor loop rather than `gh api --paginate` like the REST reads,
// because gh's GraphQL pagination follows the one connection that declares `$endCursor`, cannot page
// a nested connection such as `comments`, and offers neither a page bound nor a check of each page's
// `errors`. Both `pageInfo` selections follow their `nodes`, so the selection reads as before up to
// each connection's end. A thread whose comments continue is completed by the follow-up query, which
// addresses that thread's own comment connection by node ID.
const REVIEW_COMMENT_FIELDS =
  'id databaseId url body path line originalLine startLine originalStartLine createdAt author{__typename login}';
const PAGE_INFO = 'pageInfo{hasNextPage endCursor}';
const REVIEW_THREADS_QUERY = `query($owner:String!,$repo:String!,$number:Int!,$cursor:String){repository(owner:$owner,name:$repo){pullRequest(number:$number){reviewThreads(first:100,after:$cursor){nodes{id isResolved path line startLine diffSide comments(first:100){nodes{${REVIEW_COMMENT_FIELDS}}${PAGE_INFO}}}${PAGE_INFO}}}}}`;
const REVIEW_THREAD_COMMENTS_QUERY = `query($id:ID!,$cursor:String){node(id:$id){... on PullRequestReviewThread{comments(first:100,after:$cursor){nodes{${REVIEW_COMMENT_FIELDS}}${PAGE_INFO}}}}}`;

// One page of review threads. The first page states no cursor at all.
export function buildGithubReviewThreadsPagePlan(input, repository, cursor) {
  return mutationPlan(
    'gh',
    ['api', ...ghHostArgs(repository), 'graphql', '--input', '-'],
    jsonStdin({
      query: REVIEW_THREADS_QUERY,
      variables: {
        owner: repository.owner,
        repo: repository.repository,
        number: prNumber(input),
        ...(cursor === undefined ? {} : { cursor }),
      },
    }),
  );
}

// The next page of one thread's comments, read from the cursor its previous page ended at.
export function buildGithubReviewThreadCommentsPlan(repository, threadId, cursor) {
  return mutationPlan(
    'gh',
    ['api', ...ghHostArgs(repository), 'graphql', '--input', '-'],
    jsonStdin({ query: REVIEW_THREAD_COMMENTS_QUERY, variables: { id: threadId, cursor } }),
  );
}

// The forge-native closing references of a pull request and the repository's default branch in
// one read, for `pr-issue-references`: GitHub links `closingIssuesReferences` only for a pull
// request against the default branch, so the core compares the two before it uses the list.
// `first:50` bounds the list; the core reads `totalCount` to name a cut.
export const PR_CLOSING_REFERENCES_LIMIT = 50;
const PR_CLOSING_ISSUES_QUERY = `query($owner:String!,$repo:String!,$number:Int!){repository(owner:$owner,name:$repo){defaultBranchRef{name} pullRequest(number:$number){baseRefName closingIssuesReferences(first:${PR_CLOSING_REFERENCES_LIMIT}){totalCount nodes{number repository{nameWithOwner}}}}}}`;

// The approval evidence of `pr-approval-evidence-read`: one page of one pull-request connection per
// query, addressed by its own cursor, so each connection pages to its own end. REST states no edit
// history, so the comment and review reads are GraphQL: `lastEditedAt` and `includesCreatedEdit`
// are the provider's own edit evidence, and `author{__typename}` states the account class.
export const APPROVAL_EVIDENCE_CONNECTIONS = Object.freeze(['comments', 'reviews', 'commits']);
const APPROVAL_EVIDENCE_SELECTIONS = Object.freeze({
  comments: `comments(first:100,after:$cursor){nodes{databaseId body createdAt updatedAt lastEditedAt includesCreatedEdit author{__typename login}}${PAGE_INFO}}`,
  reviews: `reviews(first:100,after:$cursor){nodes{databaseId state submittedAt lastEditedAt includesCreatedEdit commit{oid} author{__typename login}}${PAGE_INFO}}`,
  commits: `commits(first:100,after:$cursor){totalCount nodes{commit{oid}}${PAGE_INFO}}`,
});

export function buildGithubPlanMarkerPagePlan(repository, cursor) {
  const query = `query($owner:String!,$repo:String!,$cursor:String){
    repository(owner:$owner,name:$repo){id
      pullRequests(first:100,after:$cursor,states:[OPEN,CLOSED,MERGED],orderBy:{field:CREATED_AT,direction:ASC}){
        totalCount nodes{number body headRepository{id}} ${PAGE_INFO}
      }
    }
  }`;
  return mutationPlan(
    'gh',
    ['api', ...ghHostArgs(repository), 'graphql', '--input', '-'],
    jsonStdin({
      query,
      variables: { owner: repository.owner, repo: repository.repository, cursor },
    }),
    { timeoutMs: REPOSITORY_READ_TIMEOUT_MS },
  );
}

export function buildGithubApprovalEvidencePagePlan(
  repository,
  number,
  connection,
  cursor,
  strict = false,
) {
  let selection = APPROVAL_EVIDENCE_SELECTIONS[connection];
  if (selection === undefined) {
    fail('INVALID_PAYLOAD', `unknown approval evidence connection: ${connection}`);
  }
  if (strict && connection !== 'commits') {
    selection = selection.replace('nodes{', 'totalCount nodes{id ');
  }
  const query = `query($owner:String!,$repo:String!,$number:Int!,$cursor:String){repository(owner:$owner,name:$repo){pullRequest(number:$number){${selection}}}}`;
  return mutationPlan(
    'gh',
    ['api', ...ghHostArgs(repository), 'graphql', '--input', '-'],
    jsonStdin({
      query,
      variables: {
        owner: repository.owner,
        repo: repository.repository,
        number,
        ...(cursor === undefined ? {} : { cursor }),
      },
    }),
  );
}

export function buildGithubCommandPlan(operation, input, repository, checksWatchTimeoutMs) {
  const { owner, repository: repo } = repository;
  // Both provider CLIs address the same REST path shape, so this builder and the one in
  // `remote-tracker-forgejo-core.mjs` shape their endpoint identically.
  const ghEndpoint = (suffix) => `repos/${owner}/${repo}/${suffix}`;
  const payload = input.payload ?? input;
  const hostArgs = ghHostArgs(repository);
  switch (operation) {
    // The account the current authentication belongs to. `gh auth status` prints the same login
    // inside human-readable prose, but this adapter reads provider JSON and nothing else, so the
    // identity is asked for as data. It rides on the repository only for its host: the credential
    // is selected per host, so the identity has to be read against the same one.
    case 'viewer-read':
      return mutationPlan('gh', ['api', ...hostArgs, 'user']);
    case 'repository-visibility-read':
      return mutationPlan('gh', ['api', ...hostArgs, '--method', 'GET', `repos/${owner}/${repo}`]);
    // Step 1 of each repository content read; see `buildGithubRepositoryReadPlan`.
    case 'repository-base-read':
      return buildGithubRepositoryReadPlan('repository', repository);
    case 'repository-paths-check':
      return buildGithubRepositoryReadPlan('tree', repository, { oid: input.oid });
    case 'repository-forge-language-read':
      return buildGithubRepositoryReadPlan('content', repository, {
        oid: input.oid,
        path: FORGE_LANGUAGE_ADR_PATH,
      });
    case 'collaborator-permission-read': {
      const login = requireString(input.login, 'login');
      if (!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(login) || login.includes('--'))
        fail('INVALID_PAYLOAD', 'login must be a valid GitHub login');
      return mutationPlan('gh', [
        'api',
        ...hostArgs,
        ghEndpoint(`collaborators/${login}/permission`),
      ]);
    }
    // Paginate repository labels for public reads and the label-create pre-check.
    case 'label-list':
      return mutationPlan('gh', [
        'api',
        ...hostArgs,
        '--paginate',
        '--slurp',
        `${ghEndpoint('labels')}?${new URLSearchParams({ per_page: '100' })}`,
      ]);
    case 'label-create':
      return mutationPlan(
        'gh',
        ['api', ...hostArgs, '-X', 'POST', ghEndpoint('labels'), '--input', '-'],
        jsonStdin({
          name: requireString(payload.name, 'name'),
          color: payload.color ?? 'ededed',
          description: payload.description ?? '',
        }),
        { tolerateAlreadyExists: true },
      );
    case 'issue-read':
      return mutationPlan(
        'gh',
        ['api', ...hostArgs, '--include', ghEndpoint(`issues/${issueNumber(input)}`)],
        undefined,
        { includesHeaders: true },
      );
    case 'issue-state-wait':
      return mutationPlan(
        'gh',
        ['api', ...hostArgs, '--include', ghEndpoint(`issues/${issueNumber(input)}`)],
        undefined,
        { includesHeaders: true, timeoutMs: ISSUE_STATE_READ_TIMEOUT_MS },
      );
    case 'issue-comments-read':
      return mutationPlan('gh', [
        'api',
        ...hostArgs,
        '--paginate',
        '--slurp',
        ghEndpoint(`issues/${issueNumber(input)}/comments`),
      ]);
    case 'issue-sub-issues-read':
      return mutationPlan('gh', [
        'api',
        ...hostArgs,
        '--paginate',
        '--slurp',
        `${ghEndpoint(`issues/${parentIssueNumber(input, repository)}/sub_issues`)}?${new URLSearchParams({ per_page: '100' })}`,
      ]);
    case 'issue-list': {
      const query = new URLSearchParams({ state: input.state ?? 'all', per_page: '100' });
      if (input.labels?.length) query.set('labels', input.labels.join(','));
      const since = issueListSince(input);
      if (since) query.set('since', since);
      return mutationPlan('gh', [
        'api',
        ...hostArgs,
        '--paginate',
        '--slurp',
        `${ghEndpoint('issues')}?${query}`,
      ]);
    }
    case 'issue-create':
      return mutationPlan(
        'gh',
        ['api', ...hostArgs, '-X', 'POST', ghEndpoint('issues'), '--input', '-'],
        jsonStdin({
          title: assertPublishable(payload.title, 'payload.title'),
          body: assertPublishable(payload.body, 'payload.body'),
          labels: payload.labels ?? [],
        }),
      );
    case 'issue-sub-issue-create': {
      const child = childIssuePayload(input, repository);
      const args = [
        'issue',
        'create',
        ...ghRepoArgs(repository),
        '--title',
        child.title,
        '--body',
        child.body,
        '--parent',
        String(child.parent),
      ];
      for (const label of child.labels) args.push('--label', label);
      return mutationPlan('gh', args, undefined, {
        expectsJson: false,
        parent: child.parent,
        decompositionKey: child.decompositionKey,
        childPayload: child,
      });
    }
    case 'issue-update-body':
      return mutationPlan(
        'gh',
        [
          'api',
          ...hostArgs,
          '-X',
          'PATCH',
          ghEndpoint(`issues/${issueNumber(input)}`),
          '--input',
          '-',
        ],
        jsonStdin({ body: assertPublishable(payload.body, 'payload.body') }),
      );
    // A close is a state change of the issue itself, so it is a `PATCH` of the issue resource
    // exactly as `issue-update-body` is — not a `POST` to a sub-resource the way
    // `issue-label-add` is. The selected operation determines the reason.
    case 'issue-close':
    case 'issue-close-not-planned':
      assertNoIssueCloseStateOverride(input);
      return mutationPlan(
        'gh',
        [
          'api',
          ...hostArgs,
          '-X',
          'PATCH',
          ghEndpoint(`issues/${issueNumber(input)}`),
          '--input',
          '-',
        ],
        jsonStdin({
          state: 'closed',
          state_reason: operation === 'issue-close-not-planned' ? 'not_planned' : 'completed',
        }),
      );
    case 'issue-comment':
      return mutationPlan(
        'gh',
        [
          'api',
          ...hostArgs,
          '-X',
          'POST',
          ghEndpoint(`issues/${issueNumber(input)}/comments`),
          '--input',
          '-',
        ],
        jsonStdin({
          body: publishedText(payload.body, 'payload.body', publishingVisibility(input, payload)),
        }),
      );
    case 'issue-comment-update': {
      issueNumber(input);
      return mutationPlan(
        'gh',
        [
          'api',
          ...hostArgs,
          '-X',
          'PATCH',
          ghEndpoint(`issues/comments/${requireNumber(input.commentId, 'commentId')}`),
          '--input',
          '-',
        ],
        jsonStdin({
          body: publishedText(payload.body, 'payload.body', publishingVisibility(input, payload)),
        }),
      );
    }
    case 'issue-labels':
    case 'issue-label-add': {
      const labels = payload.labels ?? (payload.label ? [payload.label] : []);
      if (labels.length === 0) fail('INVALID_PAYLOAD', 'payload.labels must not be empty');
      return mutationPlan(
        'gh',
        [
          'api',
          ...hostArgs,
          '-X',
          'POST',
          ghEndpoint(`issues/${issueNumber(input)}/labels`),
          '--input',
          '-',
        ],
        jsonStdin({ labels }),
      );
    }
    case 'issue-label-remove': {
      const label = encodeURIComponent(requireString(payload.label, 'payload.label'));
      return mutationPlan('gh', [
        'api',
        ...hostArgs,
        '-X',
        'DELETE',
        ghEndpoint(`issues/${issueNumber(input)}/labels/${label}`),
      ]);
    }
    case 'pr-read':
      return mutationPlan(
        'gh',
        ['api', ...hostArgs, '--include', ghEndpoint(`pulls/${prNumber(input)}`)],
        undefined,
        { includesHeaders: true },
      );
    case 'pr-comments-read':
      return mutationPlan('gh', [
        'api',
        ...hostArgs,
        '--paginate',
        '--slurp',
        ghEndpoint(`issues/${prNumber(input)}/comments`),
      ]);
    // Internal to `pr-wake-wait`: the inline review comments, whose ids its fingerprint covers. The
    // core reads only the ids; the bodies never leave the process.
    case 'pr-review-comments-read':
      return mutationPlan('gh', [
        'api',
        ...hostArgs,
        '--paginate',
        '--slurp',
        `${ghEndpoint(`pulls/${prNumber(input)}/comments`)}?${new URLSearchParams({ per_page: '100' })}`,
      ]);
    // One page of a pull request's changed files, the read `pr-merged-plan-evidence` pages itself:
    // no `--paginate`, so the core counts pages against its own bound. GitHub stops listing at
    // 3000 files without an error, which the core detects against the payload's `changed_files`.
    case 'pr-files-read':
      return mutationPlan('gh', [
        'api',
        ...hostArgs,
        `${ghEndpoint(`pulls/${prNumber(input)}/files`)}?${new URLSearchParams({
          per_page: '100',
          page: String(payloadInteger(input.page, 'page')),
        })}`,
      ]);
    // Internal to `pr-issue-references`; see `PR_CLOSING_ISSUES_QUERY`.
    case 'pr-closing-issues-read':
      return mutationPlan(
        'gh',
        ['api', ...hostArgs, 'graphql', '--input', '-'],
        jsonStdin({
          query: PR_CLOSING_ISSUES_QUERY,
          variables: { owner, repo, number: prNumber(input) },
        }),
      );
    // `--paginate --slurp` **plus** an explicit `per_page=100`, which is the pairing `label-list`,
    // `issue-list` and `pr-list` use and which `pr-comments-read` omits. `--paginate` follows the
    // `Link` header whatever the page size, so the flag alone is not wrong — it is merely thirty
    // items per request on an endpoint that serves a hundred, and a reviewer that submits a review
    // per push turns that into a request per three reviews. The gate reads this list on every
    // Phase-1 and Phase-4 evaluation, so the page size is the difference between one request and
    // several on an ordinary pull request.
    case 'pr-reviews-read': {
      const query = new URLSearchParams({ per_page: '100' });
      return mutationPlan('gh', [
        'api',
        ...hostArgs,
        '--paginate',
        '--slurp',
        `${ghEndpoint(`pulls/${prNumber(input)}/reviews`)}?${query}`,
      ]);
    }
    // The preview of the composite approval read: its first comment page. `executePrApprovalEvidence`
    // in `remote-tracker-core.mjs` pages every connection and lists each request it ran.
    case 'pr-approval-evidence-read':
      return buildGithubApprovalEvidencePagePlan(repository, prNumber(input), 'comments');
    case 'plan-inventory-page':
      return mutationPlan('gh', [
        'api',
        ...hostArgs,
        `${ghEndpoint('pulls')}?${new URLSearchParams({
          state: 'open',
          base: input.base,
          per_page: String(input.limit),
          page: String(input.page),
        })}`,
      ]);
    case 'pr-list': {
      const query = new URLSearchParams({ state: input.state ?? 'open', per_page: '100' });
      if (input.head) query.set('head', input.head);
      return mutationPlan('gh', [
        'api',
        ...hostArgs,
        '--paginate',
        '--slurp',
        `${ghEndpoint('pulls')}?${query}`,
      ]);
    }
    // One read, not two: head SHA, base ref, state, draft flag, check list, per-check requiredness,
    // and the forge's own merge state have to describe the same instant to be usable as a merge
    // precondition. `PR_STATUS_QUERY` explains why that one read is a GraphQL query.
    case 'pr-status-read':
      return mutationPlan(
        'gh',
        ['api', ...hostArgs, 'graphql', '--input', '-'],
        jsonStdin({
          // The flag's type is validated by `executeOperation` before any plan is built.
          query: input.includeCheckIdentity === true ? PR_STATUS_IDENTITY_QUERY : PR_STATUS_QUERY,
          variables: { owner, repo, number: prNumber(input) },
        }),
      );
    // The watch and nothing else: `gh pr checks` refuses `--watch` together with `--json` outright,
    // so a plan carrying both is not a slow read but a guaranteed failure on every invocation.
    // `executeOperation` in `remote-tracker-core.mjs` runs `buildChecksReadPlan` after this one
    // for the payload.
    // The watch never carries `--required` either, no matter how the caller set that criterion.
    // `--required` filters the rollup by a per-context flag that only a context which has already
    // reported can carry, so on a branch where no required check has reported yet the filtered
    // watch finds nothing to watch and returns immediately — the wait stops waiting, which is the
    // one thing it exists for. Waiting on every check is a superset of waiting on the required
    // ones and stays bounded by the caller's `timeoutMs`, so the criterion loses nothing by
    // riding on the structured read alone.
    // The wake wait's first read is the status query; its review, comment and head-confirmation
    // reads follow in `remote-tracker-core.mjs`, which owns the poll.
    case 'pr-wake-wait':
      wakeWaitSettings(payload);
      return buildGithubCommandPlan('pr-status-read', { number: prNumber(input) }, repository);
    case 'pr-checks-wait': {
      const wait = checksWaitSettings(payload);
      let timeoutMs = checksWatchTimeoutMs ?? wait.timeoutMs;
      if (checksWatchTimeoutMs === undefined && wait.sliceMs !== undefined) {
        const window = checksWaitWindow(wait, Date.now());
        checksWaitCursor(input, repository, wait, window.deadlineMs);
        timeoutMs = window.timeoutMs;
      }
      return mutationPlan(
        'gh',
        [
          'pr',
          'checks',
          String(prNumber(input)),
          ...ghRepoArgs(repository),
          '--watch',
          '--interval',
          String(wait.intervalSeconds),
        ],
        undefined,
        { timeoutMs },
      );
    }
    case 'pr-create':
      return mutationPlan(
        'gh',
        ['api', ...hostArgs, '-X', 'POST', ghEndpoint('pulls'), '--input', '-'],
        jsonStdin({
          title: publishedText(
            payload.title,
            'payload.title',
            publishingVisibility(input, payload),
          ),
          body: publishedText(payload.body, 'payload.body', publishingVisibility(input, payload)),
          head: publishedRef(payload.head, 'payload.head', publishingVisibility(input, payload)),
          base: requireString(payload.base, 'payload.base'),
          draft: payload.draft === true,
        }),
      );
    case 'pr-update-body':
      return mutationPlan(
        'gh',
        ['api', ...hostArgs, '-X', 'PATCH', ghEndpoint(`pulls/${prNumber(input)}`), '--input', '-'],
        jsonStdin({
          body: publishedText(payload.body, 'payload.body', publishingVisibility(input, payload)),
        }),
      );
    // The same PATCH `pr-update-body` sends, carrying the title instead, and on stdin for the same
    // reason: the dry-run preview publishes the argv. `payload.keepDraft` is deliberately ignored:
    // GitHub's draft state is a real flag that a title edit cannot change, so there is no draft
    // prefix to keep.
    case 'pr-update-title':
      return mutationPlan(
        'gh',
        ['api', ...hostArgs, '-X', 'PATCH', ghEndpoint(`pulls/${prNumber(input)}`), '--input', '-'],
        jsonStdin({ title: publishedTitle(payload, input) }),
      );
    // GitHub's draft state is its own field, and the REST API cannot clear it: only GraphQL's
    // `markPullRequestReadyForReview` can, which `gh pr ready` wraps. The title is not touched here
    // and a `payload.title` is not read — on GitHub the retitle is `pr-update-title`'s job.
    case 'pr-mark-ready':
      return mutationPlan(
        'gh',
        ['pr', 'ready', String(prNumber(input)), ...ghRepoArgs(repository)],
        undefined,
        { expectsJson: false },
      );
    case 'pr-comment':
      return mutationPlan(
        'gh',
        [
          'api',
          ...hostArgs,
          '-X',
          'POST',
          ghEndpoint(`issues/${prNumber(input)}/comments`),
          '--input',
          '-',
        ],
        jsonStdin({
          body: publishedText(payload.body, 'payload.body', publishingVisibility(input, payload)),
        }),
      );
    // The merge carries the head the caller verified. `--match-head-commit` makes the provider
    // itself reject a moved head, so the guard survives even if the local precondition read and
    // the merge are separated by a push; `gh pr merge` prints prose, not JSON.
    case 'pr-merge': {
      const method = mergeMethod(payload);
      const subject = mergeSubject(payload, method);
      const body = mergeBody(input, payload, method);
      return mutationPlan(
        'gh',
        [
          'pr',
          'merge',
          String(prNumber(input)),
          ...ghRepoArgs(repository),
          MERGE_METHOD_FLAGS[method],
          ...(subject === undefined ? [] : ['--subject', subject]),
          ...(body === undefined ? [] : ['--body-file', '-']),
          '--match-head-commit',
          expectedHeadSha(payload),
        ],
        body,
        { expectsJson: false },
      );
    }
    case 'review-create':
      return mutationPlan(
        'gh',
        [
          'api',
          ...hostArgs,
          '-X',
          'POST',
          ghEndpoint(`pulls/${prNumber(input)}/reviews`),
          '--input',
          '-',
        ],
        jsonStdin(buildReviewPayload(payload, { visibility: input.visibility })),
      );
    // The first thread page; `readGithubReviewThreads` in `remote-tracker-core.mjs` walks the rest.
    case 'review-threads-read':
      return buildGithubReviewThreadsPagePlan(input, repository);
    case 'review-thread-reply':
      return mutationPlan(
        'gh',
        [
          'api',
          ...hostArgs,
          '-X',
          'POST',
          ghEndpoint(
            `pulls/${prNumber(input)}/comments/${requireNumber(input.commentId, 'commentId')}/replies`,
          ),
          '--input',
          '-',
        ],
        jsonStdin({
          body: buildThreadReplyBody(
            payload,
            resolveVisibility(input.visibility ?? payload.visibility),
          ),
        }),
      );
    case 'review-thread-resolve': {
      const query = `mutation($threadId:ID!){resolveReviewThread(input:{threadId:$threadId}){thread{id isResolved}}}`;
      return mutationPlan(
        'gh',
        ['api', ...hostArgs, 'graphql', '--input', '-'],
        jsonStdin({ query, variables: { threadId: requireString(input.threadId, 'threadId') } }),
      );
    }
    default:
      fail('UNSUPPORTED_CAPABILITY', `unsupported GitHub operation: ${operation}`, { operation });
  }
}
