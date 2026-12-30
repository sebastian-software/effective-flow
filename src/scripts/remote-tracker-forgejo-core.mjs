// The Forgejo half of the `remote-tracker` plan builder.
//
// `buildCommandPlan` in `remote-tracker-core.mjs` dispatches here for every provider that is not
// `github`, so this file holds one `switch (operation)` and the one payload mapping only this
// provider spells (`normalizeForgejoChangedFile`). Keeping it apart from
// the GitHub adapter is the point: the two forges disagree on wire formats, pagination and merge
// payloads, and a change to one of them should be reviewable without reading the other.
//
// It imports from `remote-tracker-shared-core.mjs` only; the Forgejo cases need nothing from the
// decomposition module.

import {
  FORGEJO_PAGE_LIMIT,
  FORGE_LANGUAGE_ADR_PATH,
  ISSUE_STATE_READ_TIMEOUT_MS,
  REPOSITORY_READ_TIMEOUT_MS,
  assertNoIssueCloseStateOverride,
  assertPublishable,
  buildThreadReplyBody,
  checksWaitSettings,
  encodeRepositoryPath,
  expectedHeadSha,
  fail,
  forgejoIssueListEndpoint,
  forgejoPagedEndpoint,
  forgejoPullListEndpoint,
  gtApiReadPlan,
  gtHostArgs,
  issueNumber,
  jsonStdin,
  mergeMethod,
  mergeBody,
  mergeSubject,
  mutationPlan,
  payloadInteger,
  prNumber,
  publishedRef,
  publishedText,
  publishedTitle,
  publishingVisibility,
  requireCommitOid,
  requireNumber,
  requireString,
  resolveVisibility,
  wakeWaitSettings,
} from './remote-tracker-shared-core.mjs';

// The fields a label read and a label create state.
const GT_LABEL_FIELDS = 'id,name,color,description';

// Forgejo's default work-in-progress prefixes, which make a pull request a draft (see
// `pr-mark-ready` below). `pr-draft-classify` strips the same prefixes to derive a ready title.
export const WORK_IN_PROGRESS_PREFIX = /^(?:WIP:|\[WIP\])/i;

// The prefix `gt pr create --draft` writes, and the one `pr-update-title` with `keepDraft` restores.
export const DRAFT_TITLE_PREFIX = 'WIP: ';

// The authenticated server version read, `GET /api/v1/version` through the selected login. It is
// the precondition read of the qualified forge squash route; `parseForgeServerVersion` judges it.
export function buildForgejoVersionReadPlan(repository) {
  return gtApiReadPlan(repository, 'version', { timeoutMs: REPOSITORY_READ_TIMEOUT_MS });
}

// The first Gitea API surface that honours `head_commit_id` in the merge body.
const HEAD_GUARD_MINIMUM = [1, 16];

// Strict, unlike the diagnostic `forgeFlavor`: only a plain `MAJOR.MINOR.PATCH` is Gitea. At 1.16
// or later it proves the head guard (`status: 'gitea'`), below it `head-guard-unproven`. Every
// other string — a Forgejo `<semver>+gitea-<semver>`, a development build, a prerelease, a
// non-string — is `provider-unsupported`.
export function parseForgeServerVersion(value) {
  const match =
    typeof value === 'string' ? /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value) : null;
  if (!match) return { status: 'provider-unsupported' };
  const [major, minor] = [Number(match[1]), Number(match[2])];
  const guarded =
    major > HEAD_GUARD_MINIMUM[0] ||
    (major === HEAD_GUARD_MINIMUM[0] && minor >= HEAD_GUARD_MINIMUM[1]);
  return { status: guarded ? 'gitea' : 'head-guard-unproven', flavor: 'gitea', version: value };
}

// The one classification of a Forgejo/Gitea `pr-merge` answer, shared by the executor's `pr-merge`
// branch and the qualified squash adapter. 409 is a moved head (`stale-head`). A 5xx is the one
// rejection the server did not choose and may have applied (`outcome-unstated`). Every other
// status outside 2xx is a deliberate refusal, and so is a 2xx carrying a body: an accepted merge
// answers 200 with an **empty** body. `bodyPresent` is consulted only for a 2xx, so a caller may
// pass a lazy reading that never runs for the other statuses.
export function classifyForgejoMergeStatus(status, bodyPresent) {
  if (status === 409) return 'stale-head';
  if (status < 200 || status >= 300) return status >= 500 ? 'outcome-unstated' : 'refused';
  return (typeof bodyPresent === 'function' ? bodyPresent() : bodyPresent) ? 'refused' : 'accepted';
}

// The title as a draft title: every stacked default prefix and the whitespace after it removed,
// then exactly one `WIP: ` prepended. A title that is nothing but prefixes is refused, because the
// edit would leave an empty title behind the prefix.
function draftTitle(title) {
  let rest = title.trimStart();
  for (let match; (match = rest.match(WORK_IN_PROGRESS_PREFIX)) !== null;) {
    rest = rest.slice(match[0].length).trimStart();
  }
  if (rest.trim() === '') {
    fail('INVALID_PAYLOAD', 'payload.title must not be empty', { field: 'payload.title' });
  }
  return `${DRAFT_TITLE_PREFIX}${rest}`;
}

// Gitea's `ChangedFile.status` (`services/convert` `ToChangedFile`) mapped onto the neutral set
// `pr-merged-plan-evidence` judges: `added` and `renamed` keep their name, `changed` is `modified`
// and `deleted` is `removed`; `copied`, `unchanged` and any other value become `unsupported`,
// which rejects that candidate.
const FORGEJO_FILE_STATUSES = Object.freeze({
  added: 'added',
  changed: 'modified',
  renamed: 'renamed',
  deleted: 'removed',
});

// One `ChangedFile` entry as `{ path, previousPath?, status }` with the neutral status above; an
// empty `previous_filename` is no rename source, and an entry that is not an object with a string
// `filename` is a malformed payload.
export function normalizeForgejoChangedFile(item) {
  if (item === null || typeof item !== 'object' || typeof item.filename !== 'string') {
    fail('INVALID_PAYLOAD', 'provider returned a malformed changed-file entry');
  }
  return {
    path: item.filename,
    ...(typeof item.previous_filename === 'string' && item.previous_filename !== ''
      ? { previousPath: item.previous_filename }
      : {}),
    status: Object.hasOwn(FORGEJO_FILE_STATUSES, item.status)
      ? FORGEJO_FILE_STATUSES[item.status]
      : 'unsupported',
  };
}

// A thread write is built only on the evidence of a probe that read the forge's API description
// and found the operation's route declared (see `review-thread-reply` below).
function requireThreadWriteRoute(input, operation, capability) {
  if (input.probe?.capabilities?.[capability] !== true) {
    fail(
      'UNSUPPORTED_CAPABILITY',
      `the forge does not serve the review-thread write pair (both POST routes required) for ${operation}`,
      {
        operation,
        capability,
        provider: 'forgejo',
      },
    );
  }
}

// A string or a number, and a positive integer either way; anything else is a malformed thread id
// rather than a reference, so it fails as `INVALID_PAYLOAD`.
function threadIdNumber(value) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    fail('INVALID_PAYLOAD', 'threadId must be a positive integer', { field: 'threadId', value });
  }
  return payloadInteger(value, 'threadId');
}

// The steps of the three repository content reads (`repository-base-read`,
// `repository-paths-check`, `repository-forge-language-read`), each a bounded raw-API read
// on the `gt api --include` transport. `executeOperation` in `remote-tracker-core.mjs` runs them in
// order; `buildForgejoCommandPlan` answers each operation with its first step as the preview.
export function buildForgejoRepositoryReadPlan(step, repository, params = {}) {
  const base = `repos/${repository.owner}/${repository.repository}`;
  const read = (endpoint) => ({
    ...gtApiReadPlan(repository, endpoint),
    timeoutMs: REPOSITORY_READ_TIMEOUT_MS,
  });
  switch (step) {
    case 'repository':
      return read(base);
    // The branch route takes a name containing `/` as further path segments.
    case 'branch-head':
      return read(
        `${base}/branches/${encodeRepositoryPath(requireString(params.branch, 'branch'))}`,
      );
    // Forgejo pages a recursive tree and states `truncated: true` while entries remain beyond the
    // page, which is the per-path fallback's trigger; no second page is read.
    case 'tree':
      return read(
        `${base}/git/trees/${requireCommitOid(params.oid)}?${new URLSearchParams({ recursive: 'true', page: '1', per_page: '1000' })}`,
      );
    case 'content':
      return read(
        `${base}/contents/${encodeRepositoryPath(requireString(params.path, 'path'))}?${new URLSearchParams({ ref: requireCommitOid(params.oid) })}`,
      );
    case 'issue-titles':
      return read(
        `${base}/issues?${new URLSearchParams({ state: 'all', type: 'issues', limit: '30', page: '1' })}`,
      );
    default:
      fail('INVALID_PAYLOAD', `unknown repository read step: ${step}`);
  }
}

// Only IDs resolved from a fresh forge read enter the write plan. POST adds to the current
// label set and DELETE targets one member, so neither rewrites unrelated labels.
export function buildForgejoCommandPlan(operation, input, repository) {
  const { owner, repository: repo, slug } = repository;
  // Both provider CLIs address the same REST path shape, so this builder and the one in
  // `remote-tracker-github-core.mjs` shape their endpoint identically.
  const apiEndpoint = (suffix) => `repos/${owner}/${repo}/${suffix}`;
  // The repository a porcelain command acts on. `gt api` takes the host alone, because its endpoint
  // names the repository.
  const gtTarget = [...gtHostArgs(repository), '--repo', slug];
  // One raw API write. The body travels on stdin, because the dry-run preview publishes the argv.
  // `--include` is what lets the stated HTTP status decide the outcome, as `gtApiReadPlan` explains.
  const gtApiWritePlan = (endpoint, method, body) =>
    mutationPlan(
      'gt',
      [
        'api',
        endpoint,
        '--method',
        method,
        '--include',
        ...gtHostArgs(repository),
        ...(body === undefined ? [] : ['--input', '-']),
      ],
      body === undefined ? undefined : jsonStdin(body),
    );
  const payload = input.payload ?? input;

  // Every read below except `label-list` consumes raw Gitea/Forgejo API JSON through `gt api`. The
  // JSON **tags** of `modules/structs` are the authority for every key, and the Go **field names**
  // are not: `Index` is `number`, `Poster` is `user`, `LineNum` is `position`, `PRBranchInfo.Name` is
  // `label`, `HTMLURL` is `html_url`. Reading a field name instead of its tag yields `undefined`,
  // which looks like an absent value rather than an error. A new read belongs here too: the `--json`
  // renderers of gt's porcelain commands reshape the object, for example `gt issue view` states
  // `comments` as a count.
  switch (operation) {
    // gt's own `--json` fields, typed; a failed read exits nonzero. It lists repository labels only,
    // which is what the `label-create` pre-check needs: an organization label of the same name must
    // not suppress creating the repository-scoped one.
    case 'label-list':
      return mutationPlan('gt', [
        'label',
        'list',
        ...gtTarget,
        '--json',
        GT_LABEL_FIELDS,
        '--page',
        String(input.page ?? 1),
        '--limit',
        String(input.limit ?? 100),
      ]);
    // Never `--force`, which would overwrite an existing label. The name follows `--` as the last
    // argument, so one that starts with a dash is not read as a flag.
    case 'label-create':
      return mutationPlan(
        'gt',
        [
          'label',
          'create',
          ...gtTarget,
          '--color',
          payload.color ?? 'ededed',
          '--description',
          payload.description ?? '',
          '--json',
          GT_LABEL_FIELDS,
          '--',
          requireString(payload.name, 'name'),
        ],
        undefined,
        { tolerateAlreadyExists: true },
      );
    // The raw object keeps `pull_request`, by which `normalizeIssue` rejects a pull request behind
    // the number.
    case 'issue-read':
      return gtApiReadPlan(repository, apiEndpoint(`issues/${issueNumber(input)}`));
    case 'issue-state-wait':
      return gtApiReadPlan(repository, apiEndpoint(`issues/${issueNumber(input)}`), {
        timeoutMs: ISSUE_STATE_READ_TIMEOUT_MS,
      });
    // One unpaginated request; the reader guards it with `X-Total-Count`.
    case 'issue-comments-read':
      return gtApiReadPlan(repository, apiEndpoint(`issues/${issueNumber(input)}/comments`));
    // The builder answers with page 1; the reader pages to exhaustion and guards `X-Total-Count`.
    case 'issue-list':
      return gtApiReadPlan(
        repository,
        forgejoPagedEndpoint(
          forgejoIssueListEndpoint(input, repository),
          input.page ?? 1,
          input.limit ?? FORGEJO_PAGE_LIMIT,
        ),
      );
    // The labels are ids, which `executeForgejoIssueCreate` resolves; without them the plan is the
    // dry-run preview, which names the labels.
    case 'issue-create': {
      const labels = input.labelIds ?? payload.labels ?? [];
      return gtApiWritePlan(apiEndpoint('issues'), 'POST', {
        title: assertPublishable(payload.title, 'payload.title'),
        body: assertPublishable(payload.body, 'payload.body'),
        ...(labels.length > 0 ? { labels } : {}),
      });
    }
    case 'issue-sub-issues-read':
    case 'issue-sub-issue-create':
      fail('UNSUPPORTED_CAPABILITY', `installed gt adapter does not safely support ${operation}`, {
        operation,
        provider: 'forgejo',
      });
    case 'issue-update-body':
      return mutationPlan(
        'gt',
        [
          'issue',
          'edit',
          String(issueNumber(input)),
          ...gtTarget,
          '--body',
          assertPublishable(payload.body, 'payload.body'),
        ],
        undefined,
        { expectsJson: false },
      );
    // The body carries the state alone — Forgejo states no state reason on an issue, so GitHub's
    // `completed` has nothing here to map onto. A refusal is an ordinary answer rather than an exotic
    // one: a token without `write:issue`, a locked or archived issue, a rate limit, and Gitea's 412
    // for an issue with open blocking dependencies.
    case 'issue-close':
    case 'issue-close-not-planned':
      assertNoIssueCloseStateOverride(input);
      return gtApiWritePlan(apiEndpoint(`issues/${issueNumber(input)}`), 'PATCH', {
        state: 'closed',
      });
    case 'issue-comment':
      return gtApiWritePlan(apiEndpoint(`issues/${issueNumber(input)}/comments`), 'POST', {
        body: publishedText(payload.body, 'payload.body', publishingVisibility(input, payload)),
      });
    case 'issue-comment-update':
      return gtApiWritePlan(
        apiEndpoint(
          `issues/${issueNumber(input)}/comments/${requireNumber(input.commentId, 'commentId')}`,
        ),
        'PATCH',
        {
          body: publishedText(payload.body, 'payload.body', publishingVisibility(input, payload)),
        },
      );
    // The label edits address one label each and never go through `gt issue edit`, which reads the
    // issue and writes its complete label list back, so a label changed in between would be lost.
    // Both requests take label ids, which `executeForgejoLabelEdit` resolves; without them the plan
    // is the dry-run preview, which names the added labels and a literal `{id}` for a removed one.
    case 'issue-labels':
    case 'issue-label-add': {
      const labels = payload.labels ?? (payload.label ? [payload.label] : []);
      if (labels.length === 0) fail('INVALID_PAYLOAD', 'payload.labels must not be empty');
      return gtApiWritePlan(apiEndpoint(`issues/${issueNumber(input)}/labels`), 'POST', {
        labels: input.labelIds ?? labels.map((label) => requireString(label, 'payload label')),
      });
    }
    case 'issue-label-remove':
      requireString(payload.label, 'payload.label');
      return gtApiWritePlan(
        apiEndpoint(`issues/${issueNumber(input)}/labels/${input.labelId ?? '{id}'}`),
        'DELETE',
      );
    // `modules/structs.PullRequest`, the object `pr-list` reads too. It states `head.repo` — `null`
    // once the fork is gone — so a same-named branch in a fork is told apart from this repository's
    // own, plus the bare branch name and a real `draft`.
    case 'pr-read':
      return gtApiReadPlan(repository, apiEndpoint(`pulls/${prNumber(input)}`));
    // `modules/structs.ChangedFile`. One page of a pull request's changed
    // files, which `pr-merged-plan-evidence` pages itself against its own page bound; the forge may
    // clamp `limit`, so the core compares the listed total with the payload's `changed_files`.
    case 'pr-files-read':
      return gtApiReadPlan(
        repository,
        forgejoPagedEndpoint(
          apiEndpoint(`pulls/${prNumber(input)}/files`),
          payloadInteger(input.page, 'page'),
        ),
      );
    // A pull request's conversation comments live on its issue. One unpaginated request; the reader
    // guards it with `X-Total-Count`.
    case 'pr-comments-read':
      return gtApiReadPlan(repository, apiEndpoint(`issues/${prNumber(input)}/comments`));
    // `normalizeBranchRef` in `remote-tracker-core.mjs` owns which of the object's two branch keys
    // states the head branch.
    case 'plan-inventory-page':
    case 'pr-list':
      return gtApiReadPlan(
        repository,
        forgejoPagedEndpoint(
          forgejoPullListEndpoint(input, repository),
          input.page ?? 1,
          input.limit ?? FORGEJO_PAGE_LIMIT,
        ),
      );
    // `expectsJson: false` for the reason `issue-create` states.
    case 'pr-create':
      return mutationPlan(
        'gt',
        [
          'pr',
          'create',
          ...gtTarget,
          '--title',
          publishedText(payload.title, 'payload.title', publishingVisibility(input, payload)),
          '--body',
          publishedText(payload.body, 'payload.body', publishingVisibility(input, payload)),
          '--head',
          publishedRef(payload.head, 'payload.head', publishingVisibility(input, payload)),
          '--base',
          requireString(payload.base, 'payload.base'),
          ...(payload.draft === true ? ['--draft'] : []),
          '--json',
          'number,url',
        ],
        undefined,
        { expectsJson: false },
      );
    case 'pr-update-body':
      return mutationPlan(
        'gt',
        [
          'pr',
          'edit',
          String(prNumber(input)),
          ...gtTarget,
          '--body',
          publishedText(payload.body, 'payload.body', publishingVisibility(input, payload)),
        ],
        undefined,
        { expectsJson: false },
      );
    // `gt pr edit --title`, the same porcelain edit `pr-update-body` uses; the probe attests the
    // flag. The forge derives the draft state from the title (see `pr-mark-ready` below), but gt keeps
    // it on a title edit: on a draft it puts `WIP: ` back in front of a title without a prefix. So
    // this operation never ends a draft; a caller finishing one sends the final title through
    // `pr-mark-ready` alone, so one edit does both.
    //
    // `payload.keepDraft: true` states that intent: retitle and stay a draft. The adapter
    // strips every default prefix from the requested title and prepends `WIP: `, the prefix
    // `gt pr create --draft` writes, so the sent title is the stored one and a caller never has to
    // know that the title is the draft state. Like `pr-mark-ready`, the edit is not the verdict:
    // `executeOperation` reads the pull request back once and fails unless the forge's own `draft`
    // is `true`. The title stays the last argument: `executeExpectedTitleUpdate` reads it there.
    case 'pr-update-title': {
      if (payload.keepDraft !== undefined && typeof payload.keepDraft !== 'boolean') {
        fail('INVALID_PAYLOAD', 'payload.keepDraft must be a boolean', {
          field: 'payload.keepDraft',
        });
      }
      const title = publishedTitle(payload, input);
      return mutationPlan(
        'gt',
        [
          'pr',
          'edit',
          String(prNumber(input)),
          ...gtTarget,
          '--title',
          payload.keepDraft === true ? draftTitle(title) : title,
        ],
        undefined,
        { expectsJson: false },
      );
    }
    // Forgejo stores no draft flag. A pull request is a draft while its title starts with one of the
    // instance's `[repository.pull-request] WORK_IN_PROGRESS_PREFIXES` (default `WIP:,[WIP]`,
    // compared case-insensitively), and the API's `draft` field is computed from that title. gt
    // states the same in `gt pr ready --help` ("Gitea treats a pull request as a draft while its
    // title starts with "WIP:" or "[WIP]""), and the probe requires that wording before it reports
    // this capability.
    //
    // A `gt pr edit --title` alone keeps that state: gt restores `WIP: ` on a draft unless `--ready`
    // is given. So marking ready is exactly one edit with `--title` and `--ready`, and it carries
    // the final title rather than stripping the prefix off whatever title is there: the retitle and
    // the transition cannot separate, and a failed edit leaves the pull request a draft. The probe
    // requires the `--ready` flag too. gt's own `gt pr ready`
    // is not used, because it strips the prefix and keeps the draft-time title. A final title that
    // itself starts with a default prefix would leave the pull request a draft, so it is refused up
    // front. A prefix only an operator configured cannot be known here, which is why the edit is
    // not the verdict: `executeOperation` reads the pull request back once and reports `ready`
    // from the forge's own `draft`, failing with a structured error while it is still a draft.
    case 'pr-mark-ready': {
      const title = publishedTitle(payload, input);
      if (WORK_IN_PROGRESS_PREFIX.test(title.trimStart())) {
        fail('INVALID_PAYLOAD', 'payload.title must not carry a work-in-progress prefix', {
          field: 'payload.title',
        });
      }
      return mutationPlan(
        'gt',
        ['pr', 'edit', String(prNumber(input)), ...gtTarget, '--title', title, '--ready'],
        undefined,
        { expectsJson: false },
      );
    }
    case 'pr-comment':
      return gtApiWritePlan(apiEndpoint(`issues/${prNumber(input)}/comments`), 'POST', {
        body: publishedText(payload.body, 'payload.body', publishingVisibility(input, payload)),
      });
    // Call 1 of the review-thread walk, and the only one this builder can answer. Neither forge
    // exposes a flat review-comment listing — Forgejo's router declares
    // `GET …/pulls/{index}/reviews` and `GET …/pulls/{index}/reviews/{id}/comments` and nothing
    // between them — so the comment reads are addressed by the review IDs call 1 returns and are
    // not knowable before it has run. `readForgejoReviewThreads` in `remote-tracker-core.mjs`
    // issues them and publishes every preview in `data.commands`, exactly as
    // `readForgejoPullRequestStatus` does.
    case 'review-threads-read':
      return gtApiReadPlan(
        repository,
        forgejoPagedEndpoint(apiEndpoint(`pulls/${prNumber(input)}/reviews`), 1),
      );
    // `modules/structs.PullReview`, and the **same** endpoint the
    // review-thread walk pages — this operation is that walk's call 1 without its per-review comment
    // fan-out, kept as an operation of its own because the review object itself is what a verdict
    // lives on and the thread walk discards everything but `id`. The preview is page 1 alone;
    // `executeOperation` in `remote-tracker-core.mjs` pages it and publishes every request in
    // `data.commands`.
    case 'pr-reviews-read':
      return gtApiReadPlan(
        repository,
        forgejoPagedEndpoint(apiEndpoint(`pulls/${prNumber(input)}/reviews`), 1),
      );
    // Class A: raw API JSON (`modules/structs.Comment`), whose `created_at` and `updated_at` are the
    // only edit evidence Forgejo states for a comment. The preview is the first comment page;
    // `executePrApprovalEvidence` in `remote-tracker-core.mjs` also pages the commits and lists
    // every request it ran.
    case 'pr-approval-evidence-read':
      return gtApiReadPlan(
        repository,
        forgejoPagedEndpoint(apiEndpoint(`issues/${prNumber(input)}/comments`), 1),
      );
    // Raw repository JSON (`modules/structs.Repository`). This is part (a) of the
    // visibility read only: `executeOperation` classifies `private`, `internal` and
    // `owner.visibility` and, for a public candidate, runs the anonymous proof in
    // `remote-tracker-core.mjs` before it reports `public`.
    case 'repository-visibility-read':
      return gtApiReadPlan(repository, `repos/${owner}/${repo}`);
    // Step 1 of each repository content read; see `buildForgejoRepositoryReadPlan`.
    case 'repository-base-read':
      return buildForgejoRepositoryReadPlan('repository', repository);
    case 'repository-paths-check':
      return buildForgejoRepositoryReadPlan('tree', repository, { oid: input.oid });
    case 'repository-forge-language-read':
      return buildForgejoRepositoryReadPlan('content', repository, {
        oid: input.oid,
        path: FORGE_LANGUAGE_ADR_PATH,
      });
    // `modules/structs.User`. The identity read is credential-scoped, not repository-scoped: `--host`
    // selects the active account and `gt api user` answers for exactly that one. It deliberately
    // does not read `gt auth status`, which reports the locally configured accounts — a client-side
    // setting rather than the account the forge attributes a write to. The two can differ, and a
    // caller that separates its own comments from a person's would then claim a stranger's comment
    // as its own.
    case 'viewer-read':
      return gtApiReadPlan(repository, 'user');
    // `modules/structs.RepoCollaboratorPermission`, whose `permission` and
    // `role_name` tags are the same keys GitHub's endpoint states, so both providers share one
    // normalizer in `remote-tracker-core.mjs`. The login reaches a path segment, so only a Forgejo
    // username shape (alphanumerics plus single `-`, `_` or `.` separators) is admitted. A 404 is
    // mapped to `TARGET_NOT_FOUND` by `gtApiSuccess`, as `runChecked` maps GitHub's.
    case 'collaborator-permission-read': {
      const login = requireString(input.login, 'login');
      if (
        !/^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,38}[A-Za-z0-9])?$/.test(login) ||
        /[._-]{2}/.test(login)
      )
        fail('INVALID_PAYLOAD', 'login must be a valid Forgejo login');
      return gtApiReadPlan(repository, apiEndpoint(`collaborators/${login}/permission`));
    }
    // `modules/structs.PullRequest`, `CombinedStatus`, `Commit`.
    // Call 1 of three, and the only one this builder can answer. The head SHA it returns is what
    // addresses calls 2 and 3, so they are not knowable before it has run;
    // `readForgejoPullRequestStatus` in `remote-tracker-core.mjs` issues them and publishes all
    // three previews in `data.commands`.
    // `includeCheckIdentity: true` changes none of the three reads: a Forgejo commit status supplies
    // only `typename` (`StatusContext`) and the addressed head SHA; app slug, event and workflow
    // path stay `null`, which a caller reads as no evidence. `forgejoCheckRecord` in
    // `remote-tracker-core.mjs` documents the field-by-field reasoning.
    case 'pr-status-read':
      return gtApiReadPlan(repository, apiEndpoint(`pulls/${prNumber(input)}`));
    // The merge runs through `gt api` rather than through `gt pr merge`, because only the stated HTTP
    // status tells a moved head (409) and a refusal (403, 405) from an outcome nobody stated, and
    // because the body spelling below is this adapter's own. `head_commit_id` is the atomic
    // server-side head guard `gh --match-head-commit` provides.
    // It carries no `force_merge` (which would bypass the branch protection this adapter relies on
    // for the merge states Forgejo does not report), no `merge_when_checks_succeed` (which would
    // turn a guarded synchronous merge into a deferred one the gate never observes), and no
    // `delete_branch_after_merge`.
    case 'pr-merge': {
      const method = mergeMethod(payload);
      const subject = mergeSubject(payload, method);
      const body = mergeBody(input, payload, method);
      return gtApiWritePlan(
        apiEndpoint(`pulls/${prNumber(input)}/merge`),
        'POST',
        // The mixed spelling of this body is not an inconsistency but the wire format itself.
        // Forgejo's `MergePullRequestForm` (`services/forms/repo_form.go`, branch `forgejo`) tags
        // only some of its fields: `HeadCommitID` carries `json:"head_commit_id,omitempty"`, while
        // `Do`, `MergeTitleField`, `MergeMessageField` and `MergeCommitID` carry **no** json tag at
        // all, so their wire key is the Go field name. Go's `encoding/json` — and the jsoniter
        // config Forgejo runs in standard-library-compatible mode — matches an incoming key to a
        // field name case-insensitively but performs **no** snake_case conversion, so a
        // helpfully-normalized `merge_title_field` would never bind and the subject would be
        // dropped without a word on every squash merge. That is exactly the failure pinning the
        // subject exists to prevent: a squash subject that is not a Conventional Commit drops the
        // change from the changelog silently. Verify against the forge before "tidying" this body.
        // Released Gitea (up to `release/v1.25`) leaves the same fields untagged; Gitea `main` tags
        // them but keeps a custom `UnmarshalJSON` that still accepts `Do`, `MergeTitleField`,
        // `MergeMessageField` and `MergeCommitID`, so this one spelling binds on both. Reading only
        // the tagged struct on Gitea `main` is the way to arrive confidently at a broken spelling.
        {
          Do: method,
          head_commit_id: expectedHeadSha(payload),
          ...(subject === undefined ? {} : { MergeTitleField: subject }),
          ...(body === undefined ? {} : { MergeMessageField: body }),
        },
      );
    }
    // The two thread writes exist per instance, not per provider: Gitea's router serves
    // `POST …/pulls/{index}/comments/{id}/replies` and `POST …/pulls/comments/{id}/resolve`, while
    // Forgejo declares neither today. A gt subcommand attests only the client, so the
    // evidence is the forge's own API description, which the probe reads for these two operations.
    // It serves the pair only when both routes are declared, because a forge that can reply but not
    // resolve (or the reverse) can never finish a thread, so it is treated like one that serves
    // neither. The builder refuses unless the probe it is handed serves the write, so a caller
    // without such a probe — `buildCommandPlan` alone, or a `skipProbe` run — builds no command for
    // a write the forge may not serve.
    case 'review-thread-reply':
      requireThreadWriteRoute(input, operation, 'reviewThreadReplies');
      return gtApiWritePlan(
        apiEndpoint(
          `pulls/${prNumber(input)}/comments/${requireNumber(input.commentId, 'commentId')}/replies`,
        ),
        'POST',
        {
          body: buildThreadReplyBody(
            payload,
            resolveVisibility(input.visibility ?? payload.visibility),
          ),
        },
      );
    // The thread id is the normalized id of the thread's first comment, which is the id the route
    // takes. Only a positive integer may reach the path, so a GitHub node id or a path fragment
    // fails here before any command exists. The route takes no request body.
    case 'review-thread-resolve':
      requireThreadWriteRoute(input, operation, 'reviewThreadResolution');
      return gtApiWritePlan(
        apiEndpoint(`pulls/comments/${threadIdNumber(input.threadId)}/resolve`),
        'POST',
      );
    // The helper performs a bounded poll over the same raw API
    // status read as `pr-status-read`; this plan is the first PR read and is returned as the pure
    // preview because the head SHA needed for the following status/commit reads is not knowable
    // until execution.
    case 'pr-checks-wait':
      checksWaitSettings(payload);
      return gtApiReadPlan(repository, apiEndpoint(`pulls/${prNumber(input)}`));
    // The same raw-API pull read starts a wake-wait poll; the status, review and comment reads
    // follow in `remote-tracker-core.mjs`, addressed by what this read returns.
    case 'pr-wake-wait':
      wakeWaitSettings(payload);
      return gtApiReadPlan(repository, apiEndpoint(`pulls/${prNumber(input)}`));
    case 'review-create':
      fail('UNSUPPORTED_CAPABILITY', `installed gt adapter does not safely support ${operation}`, {
        operation,
        provider: 'forgejo',
      });
    default:
      fail('UNSUPPORTED_CAPABILITY', `unsupported Forgejo operation: ${operation}`, { operation });
  }
}
