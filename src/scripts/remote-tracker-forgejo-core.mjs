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
  issueNumber,
  jsonStdin,
  mergeMethod,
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
  teaApiReadPlan,
  wakeWaitSettings,
} from './remote-tracker-shared-core.mjs';

// Forgejo's default work-in-progress prefixes, which make a pull request a draft (see
// `pr-mark-ready` below). `pr-draft-classify` strips the same prefixes to derive a ready title.
export const WORK_IN_PROGRESS_PREFIX = /^(?:WIP:|\[WIP\])/i;

// The prefix `tea pulls create --draft` writes, and the one `pr-update-title` with `keepDraft`
// restores.
export const DRAFT_TITLE_PREFIX = 'WIP: ';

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
// `repository-paths-check`, `repository-forge-language-read`), each a bounded raw-API read (Class A)
// on the `tea api --include` transport. `executeOperation` in `remote-tracker-core.mjs` runs them in
// order; `buildForgejoCommandPlan` answers each operation with its first step as the preview.
export function buildForgejoRepositoryReadPlan(step, repository, params = {}) {
  const base = `repos/${repository.owner}/${repository.repository}`;
  const read = (endpoint) => ({
    ...teaApiReadPlan(repository, endpoint),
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
export function buildForgejoIssueLabelWritePlan(repository, number, ids, remove) {
  const endpoint = `repos/${repository.slug}/issues/${number}/labels`;
  const args = [
    'api',
    remove ? `${endpoint}/${ids[0]}` : endpoint,
    '--include',
    '--login',
    repository.login ?? repository.host,
  ];
  return remove
    ? mutationPlan('tea', [...args, '--method', 'DELETE'])
    : mutationPlan(
        'tea',
        [...args, '--method', 'POST', '--data', '@-'],
        jsonStdin({ labels: ids }),
      );
}

export function buildForgejoCommandPlan(operation, input, repository) {
  const { owner, repository: repo, slug, host } = repository;
  // Both provider CLIs address the same REST path shape, so this builder and the one in
  // `remote-tracker-github-core.mjs` shape their endpoint identically.
  const apiEndpoint = (suffix) => `repos/${owner}/${repo}/${suffix}`;
  const teaTarget = ['--login', repository.login ?? host, '--repo', slug];
  const teaJson = [...teaTarget, '--output', 'json'];
  const payload = input.payload ?? input;

  // Every Forgejo read below consumes one of **two** wire formats, and which one is not visible
  // from the read site unless it says so — that invisibility is what produced every defect this
  // adapter has had in this area, #355 included. Each case therefore states its class:
  //
  // - **Class A — raw Gitea/Forgejo API JSON**, obtained through `tea api`. The JSON **tags** of
  //   `modules/structs` are the authority for every key, and the Go **field names** are not: `Index`
  //   is `number`, `Poster` is `user`, `LineNum` is `position`, `PRBranchInfo.Name` is `label`,
  //   `HTMLURL` is `html_url`. Reading a field name instead of its tag yields `undefined`, which
  //   looks like an absent value rather than an error.
  // - **Class B — tea's own CLI renderers**, obtained through `tea … --output json`. The Go tags are
  //   **irrelevant** here: `modules/print` and `cmd/detail_json.go` re-shape every value, stringify
  //   every table cell, drop what the `--fields` list did not request, and join collections into
  //   display strings. The authority is tea's source at the pinned floor, not the forge's structs.
  //
  // A new read belongs in Class A unless there is a reason it cannot be, and it states which one.
  switch (operation) {
    // Class B: tea renderer output; the authority for its keys is tea's `modules/print`, not
    // `modules/structs`. Colors arrive without a leading `#` and `index` arrives stringified.
    // Shared by public label-list reads and the label-create pre-check.
    // `--exclude-org` scopes the pre-check to repository labels: an organization label of the same
    // name must not suppress creating the repository-scoped one, because the worst case of a
    // redundant repository label is cosmetic while the worst case of the opposite is an issue that
    // silently never gets its label.
    case 'label-list':
      return mutationPlan('tea', [
        'labels',
        'list',
        ...teaJson,
        '--exclude-org',
        '--page',
        String(input.page ?? 1),
        '--limit',
        String(input.limit ?? 100),
      ]);
    // `expectsJson: false` matches every other tea write: tea's create commands render for humans,
    // so a JSON parse of their output is a failure mode rather than a contract. Nothing is lost —
    // the outcome this operation reports comes from the pre-check list, not from this command's
    // stdout.
    case 'label-create':
      return mutationPlan(
        'tea',
        [
          'labels',
          'create',
          ...teaJson,
          '--name',
          requireString(payload.name, 'name'),
          '--color',
          payload.color ?? 'ededed',
          '--description',
          payload.description ?? '',
        ],
        undefined,
        { tolerateAlreadyExists: true, expectsJson: false },
      );
    // Class B: tea's detail renderer (`cmd/detail_json.go`). `--fields` is ignored on this path, so
    // the object arrives whole and stringified; `labels` is an array here, not the joined string the
    // list renderer produced.
    case 'issue-read':
      return mutationPlan('tea', [
        'issues',
        String(issueNumber(input)),
        ...teaJson,
        '--fields',
        'index,title,state,body,labels,url',
      ]);
    // Class A: raw Gitea/Forgejo issue JSON. tea's renderer drops `pull_request`, so a referenced
    // pull request would read as an issue; the raw object keeps it for `normalizeIssue` to reject.
    case 'issue-state-wait':
      return teaApiReadPlan(repository, apiEndpoint(`issues/${issueNumber(input)}`), {
        timeoutMs: ISSUE_STATE_READ_TIMEOUT_MS,
      });
    // Class B: tea renderer output.
    case 'issue-comments-read':
      return mutationPlan('tea', [
        'issues',
        String(issueNumber(input)),
        ...teaJson,
        '--comments',
        '--fields',
        'index,comments',
      ]);
    // Class A: raw Gitea/Forgejo API JSON, read through the `modules/structs` tags — `Index` is
    // `number`, `Poster` is `user`. `tea issues list` is deliberately not used and could not be
    // repaired in place: its renderer joins `Labels` into one whitespace-separated string, and Gitea
    // permits a space inside a label name, so that string cannot be decoded back into the set it
    // came from. The raw API states `Labels` as a real array.
    //
    // The builder answers with page 1; the reader pages to exhaustion and guards `X-Total-Count`.
    case 'issue-list':
      return teaApiReadPlan(
        repository,
        forgejoPagedEndpoint(
          forgejoIssueListEndpoint(input, repository),
          input.page ?? 1,
          input.limit ?? FORGEJO_PAGE_LIMIT,
        ),
      );
    case 'issue-create': {
      const args = [
        'issues',
        'create',
        ...teaTarget,
        '--title',
        assertPublishable(payload.title, 'payload.title'),
        '--description',
        assertPublishable(payload.body, 'payload.body'),
      ];
      if (payload.labels?.length) args.push('--labels', payload.labels.join(','));
      return mutationPlan('tea', args, undefined, { expectsJson: false });
    }
    case 'issue-sub-issues-read':
    case 'issue-sub-issue-create':
      fail('UNSUPPORTED_CAPABILITY', `installed tea adapter does not safely support ${operation}`, {
        operation,
        provider: 'forgejo',
      });
    case 'issue-update-body':
      return mutationPlan(
        'tea',
        [
          'issues',
          'edit',
          String(issueNumber(input)),
          ...teaTarget,
          '--description',
          assertPublishable(payload.body, 'payload.body'),
        ],
        undefined,
        { expectsJson: false },
      );
    // The close rides the `tea api` transport, which is what lets its capability derive from a
    // probe that already runs — but it carries `--include`, and `issue-comment-update` does not.
    // That divergence is deliberate and is the whole point of the case. `tea api` never inspects
    // `resp.StatusCode` and exits 0 on every 4xx and 5xx alike (see `teaApiReadPlan` above), so
    // without the status line a refusal arrives as an ordinary body and a close the forge rejected
    // would be reported to the operator as a completed transition. The refusals are ordinary rather
    // than exotic — a token without `write:issue`, a locked or archived issue, a rate limit, and
    // Gitea's 412 for an issue with open blocking dependencies, which is exactly the population an
    // issue assessed as complete belongs to. `pr-merge` is the precedent this follows, not
    // `issue-comment-update`: both are state mutations, and it carries the flag for this reason.
    //
    // The body travels on stdin for the reason the merge body does: the dry-run preview publishes
    // the argv, so an inline `--data '<json>'` would put the request body into that preview. It
    // carries the state alone for both operations. The caller's canonical comment records the
    // not-planned reason on Forgejo.
    case 'issue-close':
    case 'issue-close-not-planned':
      assertNoIssueCloseStateOverride(input);
      return mutationPlan(
        'tea',
        [
          'api',
          apiEndpoint(`issues/${issueNumber(input)}`),
          '--method',
          'PATCH',
          '--include',
          ...teaTarget,
          '--data',
          '@-',
        ],
        jsonStdin({ state: 'closed' }),
      );
    case 'issue-comment':
      return mutationPlan(
        'tea',
        [
          'api',
          apiEndpoint(`issues/${issueNumber(input)}/comments`),
          '--method',
          'POST',
          '--include',
          ...teaTarget,
          '--data',
          '@-',
        ],
        jsonStdin({
          body: publishedText(payload.body, 'payload.body', publishingVisibility(input, payload)),
        }),
      );
    case 'issue-comment-update':
      return mutationPlan(
        'tea',
        [
          'api',
          `repos/${owner}/${repo}/issues/${issueNumber(input)}/comments/${requireNumber(input.commentId, 'commentId')}`,
          '--method',
          'PATCH',
          ...teaTarget,
          '--data',
          '@-',
        ],
        jsonStdin({
          body: publishedText(payload.body, 'payload.body', publishingVisibility(input, payload)),
        }),
      );
    case 'issue-labels':
    case 'issue-label-add':
      return teaApiReadPlan(repository, forgejoPagedEndpoint(apiEndpoint('labels'), 1));
    case 'issue-label-remove':
      return teaApiReadPlan(repository, apiEndpoint(`issues/${issueNumber(input)}/labels`));
    // Class A: raw API JSON (`modules/structs.PullRequest`), the object `pr-list` already reads.
    // It moved off tea's detail renderer because that surface cannot state the head repository at
    // all: `head` there is `formatPRHead`'s display string, `owner:branch` for a fork with the
    // repository name dropped, so a same-named branch in a fork could not be told apart from this
    // repository's own. The raw object states `head.repo` — `null` once the fork is gone — plus the
    // bare branch name and a real `draft`, which is what `pr-list` reports for the same pull request.
    case 'pr-read':
      return teaApiReadPlan(repository, apiEndpoint(`pulls/${prNumber(input)}`));
    // Class A: raw API JSON (`modules/structs.ChangedFile`). One page of a pull request's changed
    // files, which `pr-merged-plan-evidence` pages itself against its own page bound; the forge may
    // clamp `limit`, so the core compares the listed total with the payload's `changed_files`.
    case 'pr-files-read':
      return teaApiReadPlan(
        repository,
        forgejoPagedEndpoint(
          apiEndpoint(`pulls/${prNumber(input)}/files`),
          payloadInteger(input.page, 'page'),
        ),
      );
    // Class B: tea renderer output.
    case 'pr-comments-read':
      return mutationPlan('tea', [
        'pulls',
        String(prNumber(input)),
        ...teaJson,
        '--comments',
        '--fields',
        'index,comments',
      ]);
    // Class A, and no field selection: the raw API always returns the complete object, including
    // `head`, `base` and `draft`. Two values change with the move and both are corrections. `head`
    // becomes the bare branch name — tea's `formatPRHead` prefixed `owner:` for a cross-fork head,
    // which no other provider path does and which nothing downstream parsed; `normalizeBranchRef`
    // in `remote-tracker-core.mjs` owns which of the object's two branch keys states it. And
    // `draft` becomes real: tea's list renderer never carried it, so it fell through to `false` on
    // every Forgejo pull request, and a draft one will now be reported as one.
    case 'plan-inventory-page':
    case 'pr-list':
      return teaApiReadPlan(
        repository,
        forgejoPagedEndpoint(
          forgejoPullListEndpoint(input, repository),
          input.page ?? 1,
          input.limit ?? FORGEJO_PAGE_LIMIT,
        ),
      );
    case 'pr-create':
      return mutationPlan(
        'tea',
        [
          'pulls',
          'create',
          ...teaTarget,
          '--title',
          publishedText(payload.title, 'payload.title', publishingVisibility(input, payload)),
          '--description',
          publishedText(payload.body, 'payload.body', publishingVisibility(input, payload)),
          '--head',
          publishedRef(payload.head, 'payload.head', publishingVisibility(input, payload)),
          '--base',
          requireString(payload.base, 'payload.base'),
          ...(payload.draft === true ? ['--draft'] : []),
        ],
        undefined,
        { expectsJson: false },
      );
    case 'pr-update-body':
      return mutationPlan(
        'tea',
        [
          'pulls',
          'edit',
          String(prNumber(input)),
          ...teaTarget,
          '--description',
          publishedText(payload.body, 'payload.body', publishingVisibility(input, payload)),
        ],
        undefined,
        { expectsJson: false },
      );
    // `tea pulls edit --title`, the same porcelain edit `pr-update-body` uses; the probe attests the
    // flag. On Forgejo the title **is** the draft state (see `pr-mark-ready` below), so a new title
    // without a work-in-progress prefix also takes a draft out of draft. A caller finishing a draft
    // therefore sends the final title through `pr-mark-ready` alone, so one edit does both.
    //
    // `payload.keepDraft: true` is the opposite request: retitle and stay a draft. The adapter
    // strips every default prefix from the requested title and prepends `WIP: `, the prefix
    // `tea pulls create --draft` writes, so a caller never has to know that the title is the draft
    // state. Like `pr-mark-ready`, the edit is not the verdict: `executeOperation` reads the pull
    // request back once and fails unless the forge's own `draft` is `true`.
    case 'pr-update-title': {
      if (payload.keepDraft !== undefined && typeof payload.keepDraft !== 'boolean') {
        fail('INVALID_PAYLOAD', 'payload.keepDraft must be a boolean', {
          field: 'payload.keepDraft',
        });
      }
      const title = publishedTitle(payload, input);
      return mutationPlan(
        'tea',
        [
          'pulls',
          'edit',
          String(prNumber(input)),
          ...teaTarget,
          '--title',
          payload.keepDraft === true ? draftTitle(title) : title,
        ],
        undefined,
        { expectsJson: false },
      );
    }
    // Forgejo stores no draft flag. A pull request is a draft while its title starts with one of the
    // instance's `[repository.pull-request] WORK_IN_PROGRESS_PREFIXES` (default `WIP:,[WIP]`,
    // compared case-insensitively), and the API's `draft` field is computed from that title. tea
    // states the same on the flag this adapter creates drafts with: `pulls create --draft` "prepends
    // "WIP: " to the title; Gitea treats WIP-prefixed PRs as drafts" (tea 0.16.0 `--help`), and the
    // probe requires that wording before it reports this capability.
    //
    // So marking ready is exactly one title edit, and it carries the final title rather than
    // stripping the prefix off whatever title is there: the retitle and the transition cannot
    // separate, and a failed edit leaves the pull request a draft. tea's own `pulls edit --ready`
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
        'tea',
        ['pulls', 'edit', String(prNumber(input)), ...teaTarget, '--title', title],
        undefined,
        { expectsJson: false },
      );
    }
    case 'pr-comment':
      return mutationPlan(
        'tea',
        [
          'api',
          apiEndpoint(`issues/${prNumber(input)}/comments`),
          '--method',
          'POST',
          '--include',
          ...teaTarget,
          '--data',
          '@-',
        ],
        jsonStdin({
          body: publishedText(payload.body, 'payload.body', publishingVisibility(input, payload)),
        }),
      );
    // Call 1 of the review-thread walk, and the only one this builder can answer. Neither forge
    // exposes a flat review-comment listing — Forgejo's router declares
    // `GET …/pulls/{index}/reviews` and `GET …/pulls/{index}/reviews/{id}/comments` and nothing
    // between them — so the comment reads are addressed by the review IDs call 1 returns and are
    // not knowable before it has run. `readForgejoReviewThreads` in `remote-tracker-core.mjs`
    // issues them and publishes every preview in `data.commands`, exactly as
    // `readForgejoPullRequestStatus` does.
    //
    // The `tea pulls review-comments` renderer is deliberately not used here, and could not be
    // repaired in place: `modules/print` renders `reviewer` through `formatUserName`, which returns
    // the display name whenever the account has one, so **no login is obtainable from that surface
    // at all** — and the field list carries no timestamp under any spelling. Both are read here
    // from the raw API, where `modules/structs` states them.
    case 'review-threads-read':
      return teaApiReadPlan(
        repository,
        forgejoPagedEndpoint(apiEndpoint(`pulls/${prNumber(input)}/reviews`), 1),
      );
    // Class A: raw API JSON (`modules/structs.PullReview`), and the **same** endpoint the
    // review-thread walk pages — this operation is that walk's call 1 without its per-review comment
    // fan-out, kept as an operation of its own because the review object itself is what a verdict
    // lives on and the thread walk discards everything but `id`. The preview is page 1 alone;
    // `executeOperation` in `remote-tracker-core.mjs` pages it and publishes every request in
    // `data.commands`.
    case 'pr-reviews-read':
      return teaApiReadPlan(
        repository,
        forgejoPagedEndpoint(apiEndpoint(`pulls/${prNumber(input)}/reviews`), 1),
      );
    // Class A: raw API JSON (`modules/structs.Comment`), whose `created_at` and `updated_at` are the
    // only edit evidence Forgejo states for a comment. The preview is the first comment page;
    // `executePrApprovalEvidence` in `remote-tracker-core.mjs` also pages the commits and lists
    // every request it ran.
    case 'pr-approval-evidence-read':
      return teaApiReadPlan(
        repository,
        forgejoPagedEndpoint(apiEndpoint(`issues/${prNumber(input)}/comments`), 1),
      );
    // Class A: raw API JSON (`modules/structs.User`).
    // The identity read is credential-scoped, not repository-scoped: `--login` selects the
    // credential and `tea api user` answers for exactly that one, so no `--repo` is passed at all.
    // It deliberately does not read `tea logins list`, which reports the locally configured logins —
    // a client-side setting rather than the account the forge attributes a write to. The two can
    // differ, and a caller that separates its own comments from a person's would then claim a
    // stranger's comment as its own.
    // Class A: raw repository JSON (`modules/structs.Repository`). This is part (a) of the
    // visibility read only: `executeOperation` classifies `private`, `internal` and
    // `owner.visibility` and, for a public candidate, runs the anonymous proof in
    // `remote-tracker-core.mjs` before it reports `public`.
    case 'repository-visibility-read':
      return teaApiReadPlan(repository, `repos/${owner}/${repo}`);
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
    case 'viewer-read':
      return mutationPlan('tea', ['api', 'user', '--include', '--login', repository.login ?? host]);
    // Class A: raw API JSON (`modules/structs.RepoCollaboratorPermission`), whose `permission` and
    // `role_name` tags are the same keys GitHub's endpoint states, so both providers share one
    // normalizer in `remote-tracker-core.mjs`. The login reaches a path segment, so only a Forgejo
    // username shape (alphanumerics plus single `-`, `_` or `.` separators) is admitted. A 404 is
    // mapped to `TARGET_NOT_FOUND` by `teaApiSuccess`, as `runChecked` maps GitHub's.
    case 'collaborator-permission-read': {
      const login = requireString(input.login, 'login');
      if (
        !/^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,38}[A-Za-z0-9])?$/.test(login) ||
        /[._-]{2}/.test(login)
      )
        fail('INVALID_PAYLOAD', 'login must be a valid Forgejo login');
      return teaApiReadPlan(repository, apiEndpoint(`collaborators/${login}/permission`));
    }
    // Class A: raw API JSON (`modules/structs.PullRequest`, `CombinedStatus`, `Commit`).
    // Call 1 of three, and the only one this builder can answer. The head SHA it returns is what
    // addresses calls 2 and 3, so they are not knowable before it has run;
    // `readForgejoPullRequestStatus` in `remote-tracker-core.mjs` issues them and publishes all
    // three previews in `data.commands`. The existing `tea pulls … --output json` renderer is
    // deliberately not used here: it carries no `mergeable`, no `draft` and no head SHA, so a merge
    // guard built on it would fail `STALE_WRITE` on every merge.
    // `includeCheckIdentity: true` changes none of the three reads: a Forgejo commit status supplies
    // only `typename` (`StatusContext`) and the addressed head SHA; app slug, event and workflow
    // path stay `null`, which a caller reads as no evidence. `forgejoCheckRecord` in
    // `remote-tracker-core.mjs` documents the field-by-field reasoning.
    case 'pr-status-read':
      return teaApiReadPlan(repository, apiEndpoint(`pulls/${prNumber(input)}`));
    // The merge runs through `tea api` rather than through `tea pulls merge`, because
    // `MergePullRequestOption` accepts `head_commit_id` and the porcelain subcommand exposes no way
    // to send it. That field is the atomic server-side head guard `gh --match-head-commit` provides,
    // and the merge is the most irreversible mutation in the set, so it keeps that guard. The body
    // travels on stdin via `--data @-` exactly as `issue-comment-update` does: the dry-run preview
    // publishes the argv, so an inline `--data '<json>'` would put the merge body into the preview.
    // It carries no `force_merge` (which would bypass the branch protection this adapter relies on
    // for the merge states Forgejo does not report), no `merge_when_checks_succeed` (which would
    // turn a guarded synchronous merge into a deferred one the gate never observes), and no
    // `delete_branch_after_merge`.
    case 'pr-merge': {
      const method = mergeMethod(payload);
      const subject = mergeSubject(payload, method);
      return mutationPlan(
        'tea',
        [
          'api',
          apiEndpoint(`pulls/${prNumber(input)}/merge`),
          '--method',
          'POST',
          '--include',
          ...teaTarget,
          '--data',
          '@-',
        ],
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
        // change from the changelog silently. Verify against Forgejo before "tidying" this body —
        // upstream go-gitea/gitea has since tagged every field of the same struct, and reading the
        // Gitea source instead is the way to arrive confidently at the broken spelling.
        jsonStdin({
          Do: method,
          head_commit_id: expectedHeadSha(payload),
          ...(subject === undefined ? {} : { MergeTitleField: subject }),
        }),
      );
    }
    // The two thread writes exist per instance, not per provider: Gitea's router serves
    // `POST …/pulls/{index}/comments/{id}/replies` and `POST …/pulls/comments/{id}/resolve`, while
    // Forgejo declares neither today. `tea pulls resolve` attests only the client subcommand, so the
    // evidence is the forge's own API description, which the probe reads for these two operations.
    // It serves the pair only when both routes are declared, because a forge that can reply but not
    // resolve (or the reverse) can never finish a thread, so it is treated like one that serves
    // neither. The builder refuses unless the probe it is handed serves the write, so a caller
    // without such a probe — `buildCommandPlan` alone, or a `skipProbe` run — builds no command for
    // a write the forge may not serve.
    //
    // Both ride `tea api --include` for the reason `issue-close` does: `tea api` exits 0 on every
    // status, and only the status line tells a refused write from an applied one. The reply body
    // travels on stdin so the dry-run preview never carries it.
    case 'review-thread-reply':
      requireThreadWriteRoute(input, operation, 'reviewThreadReplies');
      return mutationPlan(
        'tea',
        [
          'api',
          apiEndpoint(
            `pulls/${prNumber(input)}/comments/${requireNumber(input.commentId, 'commentId')}/replies`,
          ),
          '--method',
          'POST',
          '--include',
          ...teaTarget,
          '--data',
          '@-',
        ],
        jsonStdin({
          body: buildThreadReplyBody(
            payload,
            resolveVisibility(input.visibility ?? payload.visibility),
          ),
        }),
      );
    // The thread id is the normalized id of the thread's first comment, which is the id the route
    // takes. Only a positive integer may reach the path, so a GitHub node id or a path fragment
    // fails here before any command exists. The route takes no request body.
    case 'review-thread-resolve':
      requireThreadWriteRoute(input, operation, 'reviewThreadResolution');
      return mutationPlan('tea', [
        'api',
        apiEndpoint(`pulls/comments/${threadIdNumber(input.threadId)}/resolve`),
        '--method',
        'POST',
        '--include',
        ...teaTarget,
      ]);
    // `tea` has no native checks watch. The helper performs a bounded poll over the same raw API
    // status read as `pr-status-read`; this plan is the first PR read and is returned as the pure
    // preview because the head SHA needed for the following status/commit reads is not knowable
    // until execution.
    case 'pr-checks-wait':
      checksWaitSettings(payload);
      return teaApiReadPlan(repository, apiEndpoint(`pulls/${prNumber(input)}`));
    // The same raw-API pull read starts a wake-wait poll; the status, review and comment reads
    // follow in `remote-tracker-core.mjs`, addressed by what this read returns.
    case 'pr-wake-wait':
      wakeWaitSettings(payload);
      return teaApiReadPlan(repository, apiEndpoint(`pulls/${prNumber(input)}`));
    case 'review-create':
      fail('UNSUPPORTED_CAPABILITY', `installed tea adapter does not safely support ${operation}`, {
        operation,
        provider: 'forgejo',
      });
    default:
      fail('UNSUPPORTED_CAPABILITY', `unsupported Forgejo operation: ${operation}`, { operation });
  }
}
