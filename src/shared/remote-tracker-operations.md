## Remote-tracker operation reference

One row per helper operation, in the helper's own order. The call shape, dry run and `--apply`,
`cwd` and the result envelope are the remote helper contract's; this reference names only
operations and their input keys.

Keys common to every row are not repeated in it. `cwd` applies to every operation as the helper
contract states; some operations reject a missing or relative one. The `repository` and `provider`
overrides apply only to forge operations; a local row that lists `repository` reads it as its own
input. `issue` is an accepted alias of `number` on issue operations, `pullRequest` on pull-request
and review operations. A key written `payload.<key>` is read from the `payload` object when one is
present, and then flat keys beside it are ignored. Any body-carrying key may travel in the
input-file form of `remote-tracker-input-files`.

Key cells list backticked key paths separated by `, `. `` `a` or `b` `` is an alternative group,
`` `k` (if `<capability>`) `` a key required only when the probe reports that capability,
`` `x[]` (each: …; optional …) `` the keys of every element of an array, and `—` none. In Notes,
`Forgejo: unsupported` marks a static gap, `Forgejo: needs <capability>` an operation that requires
that probe capability, and `` Forgejo: `<key>` `` a key required only on Forgejo, optionally followed
by its `<type>`. A Notes cell that begins with `structured;` marks a container key whose nested
schema stays with the owner named after it: a shared fragment, or a builder function of the
helper's `remote-tracker-core.mjs`. A lenient structured builder also reads its fields flat; the
exact-key builders `follow-up-admission-build`, `issue-lifecycle-receipt-build` and
`decomposition-records-build` read them only under the container key. For a forge operation,
Result names the fields of `data.result`, or of `data` where the cell begins with `data:`; a
mutation dry run instead returns `repository`, `command` and `capability`. For a local operation,
Result names the `data` fields.

This table is the canonical top-level key list. Nested schemas stay with the owner its Notes name,
and workflow prose names keys only for its own step.

| Operation                            | Class          | Required keys                                                                            | Optional keys                                                                                       | Result                                                                                          | Notes                                                                                |
| ------------------------------------ | -------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `repository-resolve`                 | forge read     | —                                                                                        | `remote`, `gtLogins`                                                                                | `data:` `host`, `owner`, `repository`, `slug`, `provider`                                       | —                                                                                    |
| `probe`                              | forge read     | —                                                                                        | —                                                                                                   | `data:` `repository`, `executable`, `capabilities`                                              | —                                                                                    |
| `viewer-read`                        | forge read     | —                                                                                        | —                                                                                                   | `login`, `type`                                                                                 | —                                                                                    |
| `collaborator-permission-read`       | forge read     | `login`                                                                                  | —                                                                                                   | `login`, `permission`, `roleName`                                                               | —                                                                                    |
| `repository-visibility-read`         | forge read     | —                                                                                        | —                                                                                                   | `visibility`                                                                                    | `public`, `private` or `unknown`                                                     |
| `repository-base-read`               | forge read     | `repository`                                                                             | `gtLogins`                                                                                          | `owner`, `repository`, `defaultBranch`, `headOid`, `archived`, `issuesEnabled`; `data.commands` | explicit repository; see list                                                        |
| `repository-paths-check`             | forge read     | `repository`, `oid`, `paths`                                                             | `gtLogins`                                                                                          | `oid`, `paths`, `method`; `data.commands`                                                       | explicit repository; see list                                                        |
| `repository-forge-language-read`     | forge read     | `repository`, `oid`                                                                      | `gtLogins`                                                                                          | `value`, `source`; `data.commands`                                                              | explicit repository; see list                                                        |
| `label-list`                         | forge read     | —                                                                                        | —                                                                                                   | label list; `data.steps`                                                                        | —                                                                                    |
| `label-create`                       | forge mutation | `payload.name`                                                                           | `payload.color`, `payload.description`                                                              | `name`, `created`, `label`; `data.unchanged`                                                    | creates only a missing label; color default `ededed`                                 |
| `issue-read`                         | forge read     | `number`                                                                                 | `findingProvenance`, `requireRevision`                                                              | issue record                                                                                    | —                                                                                    |
| `issue-state-wait`                   | forge read     | `number`                                                                                 | —                                                                                                   | `issue`, `outcome`, `terminal`, `timedOut`, `waitMs`                                            | fixed 30-second wait; refuses wait fields; see list                                  |
| `issue-comments-read`                | forge read     | `number`                                                                                 | `findingProvenance`                                                                                 | comment list                                                                                    | —                                                                                    |
| `issue-list`                         | forge read     | —                                                                                        | `state`, `labels`, `since`, `limit`, `maxPages`                                                     | issue list                                                                                      | `state` default `all`                                                                |
| `issue-create`                       | forge mutation | `payload.title`, `payload.body`                                                          | `payload.labels`                                                                                    | issue record                                                                                    | —                                                                                    |
| `issue-sub-issues-read`              | forge read     | `parent`                                                                                 | —                                                                                                   | issue list with `parent`                                                                        | Forgejo: unsupported                                                                 |
| `issue-sub-issue-create`             | forge mutation | `parent`, `payload.title`, `payload.body`, `payload.decompositionKey`                    | `payload.labels`                                                                                    | child issue record                                                                              | Forgejo: unsupported                                                                 |
| `issue-update-body`                  | forge mutation | `number`, `expectedBodyHash`, `payload.body`, `expectedVersion` (if `conditionalWrites`) | —                                                                                                   | issue record                                                                                    | —                                                                                    |
| `issue-close`                        | forge mutation | `number`                                                                                 | —                                                                                                   | issue record                                                                                    | refuses state and reason fields                                                      |
| `issue-close-not-planned`            | forge mutation | `number`                                                                                 | —                                                                                                   | issue record                                                                                    | refuses state and reason fields; see list                                            |
| `issue-comment`                      | forge mutation | `number`, `payload.body`                                                                 | `visibility`                                                                                        | provider response                                                                               | —                                                                                    |
| `issue-comment-update`               | forge mutation | `number`, `commentId`, `expectedBodyHash`, `payload.body`                                | `visibility`                                                                                        | comment record                                                                                  | `commentId` positive integer                                                         |
| `issue-labels`                       | forge mutation | `number`, `payload.labels` or `payload.label`                                            | —                                                                                                   | provider response                                                                               | same as `issue-label-add`                                                            |
| `issue-label-add`                    | forge mutation | `number`, `payload.labels` or `payload.label`                                            | —                                                                                                   | provider response                                                                               | —                                                                                    |
| `issue-label-remove`                 | forge mutation | `number`, `payload.label`                                                                | —                                                                                                   | provider response                                                                               | —                                                                                    |
| `sf-label-migrate`                   | forge mutation | `issues`                                                                                 | `marker`                                                                                            | `data:` `steps`, `completedSteps`, `marker`                                                     | legacy `sf-` labels                                                                  |
| `pr-read`                            | forge read     | `number`                                                                                 | `receiptContext`, `omitBody`                                                                        | pull-request record                                                                             | —                                                                                    |
| `pr-acceptance-sources`              | forge read     | `number`, `headSha`                                                                      | `planDir`, `hiddenMode`, `snapshotSessionId`, `issues`, `noCriteria`, `postMerge`, `prStatement`    | `pullRequest`, `sources`, `issues`, `plan`, `snapshot`, `diffBase`, `prStatement`               | see list                                                                             |
| `issue-acceptance-criteria`          | forge read     | `numbers`                                                                                | —                                                                                                   | `issues`, `truncated`; `data.commands`                                                          | read-only; see list                                                                  |
| `pr-acceptance-verdicts`             | forge read     | `number`, `issues`                                                                       | `headSha`                                                                                           | `pullRequest`, `reviewEvidence`, `issues`, `excludedReviews`, `truncated`                       | read-only; see list                                                                  |
| `pr-merged-plan-evidence`            | forge read     | `number`, `issues`                                                                       | `planDir`, `hiddenMode`                                                                             | `outcome`, `issues`, `rejected`, `truncated`                                                    | read-only; see list                                                                  |
| `pr-issue-references`                | forge read     | `number`                                                                                 | `planDir`, `hiddenMode`                                                                             | `trusted`, `reason`, `closingSource`, `items`, `truncated`, `ignored`, `digest`                 | read-only; see list                                                                  |
| `pr-round-snapshot`                  | forge read     | `number`, `parts`                                                                        | —                                                                                                   | `data.parts` per-part envelopes                                                                 | read-only; see list                                                                  |
| `merge-gate-entry-snapshot`          | forge read     | `number`                                                                                 | `planDir`, `hiddenMode`                                                                             | `data.probe`, `data.pullRequest`, optional `data.issueReferences`                               | read-only; see list                                                                  |
| `pr-comments-read`                   | forge read     | `number`                                                                                 | —                                                                                                   | comment list                                                                                    | —                                                                                    |
| `pr-reviews-read`                    | forge read     | `number`                                                                                 | `limit`, `maxPages`                                                                                 | review list                                                                                     | —                                                                                    |
| `pr-approval-evidence-read`          | forge read     | `number`                                                                                 | —                                                                                                   | `pullRequest`, `trusted`, `viewer`, `commits`, `reviews`, `comments`                            | read-only; see list                                                                  |
| `pr-list`                            | forge read     | —                                                                                        | `state`, `head`, `planPath`, `planMarker`, `omitBody`, `limit`, `maxPages`                          | pull-request list                                                                               | `state` default `open`; `planPath` or `planMarker: true`: valid markers, no bodies   |
| `pr-status-read`                     | forge read     | `number`                                                                                 | `includeCheckIdentity`                                                                              | `headSha`, `baseRef`, `draft`, `mergeState`, `checks`                                           | —                                                                                    |
| `pr-required-policy-read`            | forge read     | `number`, `headSha`, `baseRef`                                                           | —                                                                                                   | `availability`, `reason`, `required`, `missing`                                                 | GitHub only; Forgejo returns unavailable.                                            |
| `base-required-checks-read`          | forge read     | `baseRef`                                                                                | —                                                                                                   | `availability`, `reason`, `baseRef`, `required`                                                 | GitHub only; see list                                                                |
| `commit-checks-read`                 | forge read     | `commitSha`                                                                              | —                                                                                                   | `availability`, `reason`, `commitSha`, `checks`, `supersededCheckCount`                         | GitHub only; see list                                                                |
| `pr-checks-wait`                     | forge read     | `number`                                                                                 | `payload.timeoutMs`, `payload.timeoutMinutes`, `payload.intervalSeconds`, `payload.requiredOnly`    | `complete`, `timedOut`, `checkCount`, `checks`                                                  | default wait 20 minutes                                                              |
| `pr-wake-wait`                       | forge read     | `number`, `payload.baseline` or `payload.snapshotOnly`                                   | `payload.timeoutMinutes`, `payload.intervalSeconds`, `payload.resultPath`                           | `fingerprint`, `changed`, `timedOut`, `headSha`, `waitId`                                       | default 20 minutes, clamped to 90; interval 45 s; digests only                       |
| `pr-draft-classify`                  | forge read     | `number`, `headSha`, `baseRef`                                                           | —                                                                                                   | `class`, `draft`, `readyTitle`, `appendixTrust`                                                 | —                                                                                    |
| `pr-create`                          | forge mutation | `payload.title`, `payload.body`, `payload.head`, `payload.base`                          | `payload.draft`, `visibility`                                                                       | pull-request record                                                                             | see list                                                                             |
| `pr-update-body`                     | forge mutation | `number`, `expectedBodyHash`, `payload.body`, `expectedVersion` (if `conditionalWrites`) | `visibility`                                                                                        | pull-request record                                                                             | —                                                                                    |
| `pr-update-title`                    | forge mutation | `number`, `payload.title`                                                                | `payload.expectedTitle`, `payload.keepDraft`, `visibility`, `omitBody`                              | pull-request record                                                                             | —                                                                                    |
| `pr-mark-ready`                      | forge mutation | `number`                                                                                 | `visibility`                                                                                        | `number`, `ready`                                                                               | Forgejo: `payload.title`                                                             |
| `pr-comment`                         | forge mutation | `number`, `payload.body`                                                                 | `visibility`                                                                                        | provider response                                                                               | —                                                                                    |
| `pr-merge`                           | forge mutation | `number`, `payload.method`, `payload.expectedHeadSha`                                    | `payload.subject`, `payload.body`, `payload.expectedBaseRef`, `payload.expectedBaseSha`             | `merged`, `method`, `headSha`                                                                   | full head SHA; commit text squash only; a base SHA requires a base ref               |
| `review-create`                      | forge mutation | `number`, `payload.body`                                                                 | `payload.event`, `payload.comments[]` (each: `path`, `line`, `body`; optional `side`), `visibility` | provider response                                                                               | Forgejo: unsupported; `event` `COMMENT` only                                         |
| `review-threads-read`                | forge read     | `number`                                                                                 | —                                                                                                   | thread list                                                                                     | —                                                                                    |
| `review-thread-reply`                | forge mutation | `number`, `commentId`, `payload.body`                                                    | `visibility`                                                                                        | provider response                                                                               | `commentId` numeric database id; Forgejo: needs `reviewThreadReplies`                |
| `review-thread-resolve`              | forge mutation | `threadId`                                                                               | —                                                                                                   | provider response                                                                               | GitHub node id; Forgejo: `threadId` integer; Forgejo: needs `reviewThreadResolution` |
| `remote-parse`                       | local          | `remote`                                                                                 | `provider`, `gtLogins`                                                                              | `host`, `owner`, `repository`, `slug`, `provider`                                               | —                                                                                    |
| `reference-parse`                    | local          | `reference` or `references`                                                              | `expectedKind`, `repository`                                                                        | list of `kind`, `number`, `repository`                                                          | a bare number needs `expectedKind`                                                   |
| `signature-parse`                    | local          | `body`                                                                                   | —                                                                                                   | `value`, `normalized`, `legacy`                                                                 | no data without a signature                                                          |
| `finding-build`                      | local          | `finding`                                                                                | `language`, `trackerLabels`                                                                         | `title`, `body`, `labels`, `signature`                                                          | structured; `buildFindingPayload`                                                    |
| `finding-marker-build`               | local          | `scope`, `reference`, `viewer`, `issue`, `finding`                                       | `language`                                                                                          | `body`                                                                                          | see Finding records                                                                  |
| `finding-candidate`                  | local          | `scope`, `reference`, `viewer`, `issue`                                                  | —                                                                                                   | `candidate`, `modern`, `epic`                                                                   | see Finding records                                                                  |
| `finding-classify`                   | local          | `scope`, `reference`, `viewer`, `issue`, `comments`                                      | —                                                                                                   | `kind`, `status`, `id`, `action`, `severity`, `signature`, `rootCauseSignature`, `epic`         | see Finding records                                                                  |
| `follow-up-admission-build`          | local          | `receipt`                                                                                | —                                                                                                   | `marker`, `receipt`, `body`                                                                     | structured; `issue-tracker-forge`                                                    |
| `follow-up-admission-claim`          | local write    | `scope`, `reference`, `viewer`, `issue`, `comments`, `receipt`                           | —                                                                                                   | `claimed`, optional `reason`                                                                    | one private no-clobber claim per scope and issue                                     |
| `follow-up-admission-parse`          | local          | `body`                                                                                   | `current`                                                                                           | `found`, `receipt`, `current`, `state`                                                          | —                                                                                    |
| `follow-up-admission-supersede`      | local          | `body`, `current`                                                                        | —                                                                                                   | `marker`, `receipt`, `body`, `unchanged`                                                        | —                                                                                    |
| `epic-build`                         | local          | `epic`                                                                                   | `language`                                                                                          | `title`, `body`, `labels`, `skipped`                                                            | structured; `buildEpicPayload`                                                       |
| `clarification-comment-build`        | local          | `comment.body` or `body`                                                                 | `visibility`                                                                                        | `kind`, `marker`, `body`, `openQuestions`                                                       | refuses `hidden`; exactly the two sections; secret boundary                          |
| `decomposition-comment-build`        | local          | `comment.body` or `body`                                                                 | `visibility`                                                                                        | `kind`, `marker`, `body`                                                                        | refuses `hidden`; only one canonical section                                         |
| `decomposition-records-build`        | local          | `decomposition`                                                                          | —                                                                                                   | `context`, `records`, `section`                                                                 | structured; `issue-tracker-forge`                                                    |
| `decomposition-records-parse`        | local          | `body`                                                                                   | —                                                                                                   | `found`, `active`, `context`, `records`                                                         | —                                                                                    |
| `decomposition-key-build`            | local          | `decomposition`                                                                          | `body`                                                                                              | `marker`; with `body` also `body`, `parent`, `key`                                              | structured; `issue-tracker-forge`                                                    |
| `decomposition-key-parse`            | local          | `body`, `context`                                                                        | —                                                                                                   | `found`, `key`, `target`, `parent`                                                              | structured; `issue-tracker-forge`                                                    |
| `decomposition-container-compare`    | local          | —                                                                                        | `container`                                                                                         | `containerOnly`, `ok`, `records`, `discrepancies`                                               | structured; `issue-tracker-forge`                                                    |
| `decomposition-child-workflow-parse` | local          | `workflow`                                                                               | —                                                                                                   | `workflow`, `implementationWorkflow`                                                            | structured; `issue-tracker-forge`                                                    |
| `apply-comment-build`                | local          | `comment.body` or `body`                                                                 | `visibility`                                                                                        | `kind`, `marker`, `body`                                                                        | refuses `hidden`                                                                     |
| `pr-comment-build`                   | local          | `comment.body` or `body`                                                                 | `visibility`                                                                                        | `kind`, `marker`, `body`                                                                        | —                                                                                    |
| `pr-review-comment-build`            | local          | `comment.body` or `body`                                                                 | `visibility`                                                                                        | `kind`, `marker`, `body`                                                                        | fallback body for an unsupported `review-create`                                     |
| `finding-deduplicate`                | local          | `existingIssues`, `findings`, `scope`, `viewer`                                          | —                                                                                                   | `existingIssues`, `duplicate`, `fresh`, `unresolved`                                            | see Finding records                                                                  |
| `label-query-variants`               | local          | `labels`                                                                                 | —                                                                                                   | list of one-label queries                                                                       | —                                                                                    |
| `sf-label-migration-plan`            | local          | `issues`                                                                                 | `marker`                                                                                            | `skipped`, `steps`, `marker`, `completionMarker`                                                | —                                                                                    |
| `marker-patch`                       | local          | `body`, `patch`                                                                          | —                                                                                                   | `body`, `changed`, `matched`                                                                    | structured; `patchMarkedBlock`                                                       |
| `checklist-patch`                    | local          | `body`, `patch`                                                                          | —                                                                                                   | `body`, `changed`, `matched`                                                                    | structured; `patchChecklistEntry`                                                    |
| `task-list-tick`                     | local          | `body`, `keys`                                                                           | —                                                                                                   | `body`, `changed`, `ticked`, `alreadyTicked`, `notTask`, `remainingUnchecked`, `inputHash`      | see list                                                                             |
| `body-hash`                          | local          | `body`                                                                                   | —                                                                                                   | `hash`                                                                                          | —                                                                                    |
| `issue-lifecycle-receipt-build`      | local          | `receipt`                                                                                | `context`, `body`                                                                                   | `receipt`, `marker`; with `body` also `body`, `changed`                                         | structured; `issue-lifecycle-receipt`                                                |
| `issue-lifecycle-receipt-parse`      | local          | `body`                                                                                   | `context`                                                                                           | `found`, `version`, `receipt`                                                                   | structured; `issue-lifecycle-receipt`                                                |
| `thread-ledger-lookup`               | local          | `repository`, `pr`, `threads`                                                            | `viewer`                                                                                            | `ledger`, `degraded`, `skipped`, `pending`                                                      | `threads` from `review-threads-read`                                                 |
| `thread-ledger-record`               | local write    | `repository`, `pr`, `threads` or `comments`                                              | —                                                                                                   | `path`, `written`, `added`, `present`                                                           | owner `pr-thread-ledger`                                                             |
| `merge-proof-local`                  | local          | `headSha`, `baseRef`                                                                     | —                                                                                                   | `status`, `baseCommit`, `conflictCount`, `conflictedPaths`                                      | —                                                                                    |
| `plan-closeout-check`                | local          | `planDir`, `headSha`, `baseRef`, `textTrusted`                                           | `associatedPlan`                                                                                    | `baseCommit`, `mergeBase`, `planOnly`, `truncated`, `candidateCount`, `plans`                   | read-only; see list                                                                  |
| `pr-wake-result`                     | local          | `number`, `payload.resultPath`, `payload.baseline`                                       | —                                                                                                   | `status`, `waitId`, `resultPath`, `ok`, `result`, `error`, `reason`                             | removes the file only on `consumed`                                                  |

`issue-read` with `requireRevision: true` requires a usable `updatedAt` in the provider response.
On Forgejo it reads the issue through the raw API.

### Finding records

Pass fresh tracker results to the local helpers. On the forge, use
`scope: {target: "forge", host, repository}` with the resolved host and repository slug,
`reference` as the issue number, and `viewer` from `viewer-read`. Supply the normalized issue
and comment records from `data.result`. Set `findingProvenance: true` on explicit `issue-read`
and `issue-comments-read` calls to get raw author facts on Forgejo. On an external target, use
`scope: {target: "external", tool, connection, project}`, the exact native identifier as
`reference`, and the issue record with `identifier`, `tool`, `connection`, `project`, `title`,
`body` and `author.login` from verified connector facts. Normalize the authenticated connector
identity to `viewer.login` and its comments to stable string IDs, exact bodies and authored logins.
If the connector cannot prove these facts or preserve the exact body, stop tracker publication
or routing. Bind every read to the same resolved repository or connector and exact reference.

- **Discover.** Read the issue list without labels within the existing tracker batch bounds.
  Pass each fresh issue and the authenticated viewer to `finding-candidate`, and read comments
  for candidate issues. Run `finding-classify` on those records. For an explicit reference, run
  classification against the freshly read issue and its comments. Only the matching issue and
  authenticated author's exact, unique v1 record establishes a new finding. Missing or changed
  records remain unknown. Forge-only legacy findings and epics require the authenticated author's
  issue and a recognized historical format. A label, isolated signature, or R-ID cannot classify
  an issue.
- **Deduplicate.** Pass `existingIssues` as `{reference, issue, comments}` entries plus the same
  `scope` and `viewer`. Dedup verifies the records again, prefers normalized root-cause signatures,
  and falls back to normalized historical signatures only for legacy issues without a root-cause
  field. Stop publication when `unresolved` contains references. Report the affected issues.
- **Publish.** Use `finding-build` with the original admitted finding, resolved `language` and
  `trackerLabels`. It chooses kind and severity role labels for display. After disclosure approval,
  pass the approved exposure as `finding.security` so it is included in the canonical body. Create the exact title
  and body, then read the returned issue fresh. Pass that issue, the original finding and language
  to `finding-marker-build`. Before posting, read comments fresh. Reuse an existing verified
  identical record, or preview and publish the exact marker body once when the runner has no
  existing record. After any uncertain write, check the exact issue and comments before attempting
  another publication. Reread the issue and comments and require `finding-classify` to return
  `verified` before counting it as published. An issue without a verified record needs
  reconciliation at its existing reference.

Notes that need more than a phrase:

- Forgejo `issue-label-add` and `issue-labels` resolve names against repository labels, then inherited organization labels. `issue-label-remove` resolves the name against the issue’s attached labels and treats an absent match as unchanged. Previews show the requested labels and the first planned lookup. Only apply resolves IDs and sends the write. A failed Forgejo lookup or definitive label-write refusal on either forge reports `error.details.mutationMayHaveSucceeded: false`. A transport failure during a write can leave its result unknown.
- `issue-update-body`, `pr-update-body`, `issue-comment-update`: `expectedBodyHash` is the
  `body-hash` of the body a fresh read returned, and `expectedVersion` that read's `version`.
- `pr-list`, `pr-read`, `pr-update-title`: `omitBody: true` returns the record without `body`; `pr-read`
  then adds `bodySha256` and, for a valid plan marker, `planPrMarkerLine`.
- `issue-list`, `pr-list`, `pr-reviews-read`: `limit` and `maxPages` bound Forgejo paging only.
- `pr-status-read`: `includeCheckIdentity: true` adds per check `typename`, `providerStatus` (the
  raw check-run status, such as `QUEUED`, `IN_PROGRESS` or `WAITING`), `appSlug`, `event`,
  `workflowPath` and `headSha`, each `null` when unstated, and `workflowRunId` when stated.
- `repository-base-read`, `repository-paths-check`, `repository-forge-language-read`: `repository`
  is `{host, owner, repository}`, owner and repository matching `[A-Za-z0-9_.-]+` and neither `.`
  nor `..`; `oid` is a full 40- or 64-character hexadecimal OID. A missing repository or OID is
  `TARGET_NOT_FOUND`. The `repository-base-read` `owner` and `repository` are the forge's canonical
  names, which differ from the requested ones after a rename.
- `repository-paths-check`: `paths` holds 1 to 50 well-formed repository-relative paths of at most
  4096 characters, without empty, `.` or `..` segments, a leading `/`, control characters, `?`, `#`
  or `%`. Each gets `exists`; `method` is `tree` for one recursive tree read at `oid`, or `per-path`
  when the tree was truncated or its response exceeds the 8 MB parse bound. The per-path reads
  share a 120-second bound, each limited to what remains of it, and fail with a retryable
  `COMMAND_FAILED` once it is spent.
- `repository-forge-language-read`: `value` is `de`, `en` or `null` from the first decisive source,
  named in `source`: `adr`, a valid `language.forge` row, else a valid `language.project` row, of
  `docs/adr/effective-flow-project-setup.md` at `oid` (one envelope, not superseded, literal `de` or
  `en`); `contributing`, a de/en function-word signal of the first existing `CONTRIBUTING.md`,
  `.github/CONTRIBUTING.md` or `AGENTS.md`; `issue-titles`, the same signal over the 30 latest issue
  titles, pull requests excluded. Files over 64 KiB give no signal. No file text or title leaves
  the helper, errors included. This entry owns the precedence.
- `issue-close-not-planned`: closes with `state_reason: not_planned` on GitHub. The ordinary
  `issue-close` uses `completed`. Forgejo records the closed state, and for a not-planned close
  the caller records the reason in its canonical comment. Both operations use the `issueClose`
  transport capability. After `mutationMayHaveSucceeded: true`, re-read the issue before
  attempting another close.
- `pr-create`: a Forgejo draft (`payload.draft: true`) requires the probe capability
  `pullRequestDraftCreate`.
- `pr-update-title`: `payload.expectedTitle` is the title the caller judged, exactly as the forge
  returned it, a draft prefix included. A different current title fails with `STALE_WRITE` before
  any write; otherwise the new title is confirmed after the write. An error after the write states
  `titleEdited: true` for an applied edit that could not be confirmed, or
  `mutationMayHaveSucceeded: true` for an unknown result; read the pull request again and never
  repeat the write blindly. On Gitea `payload.keepDraft: true` keeps a draft a draft; set it when
  editing a draft with `expectedTitle`, because the title check otherwise fails for a title without
  a draft prefix.
- `pr-mark-ready`: on Forgejo `payload.title` is the final title and must not begin with a `WIP:` or
  `[WIP]` prefix.
- `pr-acceptance-sources`: with `snapshotSessionId` and a trusted source, the read also leaves a
  private runtime snapshot, named in `snapshot`. `issues` (one to three distinct forge issue numbers)
  is read in place of a receipt's issues, in hidden mode too. `noCriteria` (only with `issues`)
  quotes each trusted issue without a criteria heading in the snapshot as its neutralized body and
  flags it `bodySource`; `bodyTruncated` flags a body cut at 64 KiB or with a line cut at 1000
  characters (named in `truncated`), and `snapshot.paths` lists at most 500 changed paths
  (`pathsTruncated`). `postMerge` requires a merged pull request and adds `diffBase` (`status`
  `known`, `unknown` or `not-read`; `reason`, `mergeCommit`, `firstParent`): the diff runs from the
  merge-base of the head and the merge commit's first parent, and a merge commit equal to the head
  is `unknown` with reason `fast-forward`, named in `skipped` as `diff-base-unknown`, and reads no Git.
  `not-read` means no Git read happened, with reason `untrusted-pull-request` for an untrusted pull
  request. `prStatement` (boolean, only with `snapshotSessionId`) adds `prStatement` (`trusted`,
  `reason`, `path`, `bytes`, `truncated`), also without an acceptance source: for a trusted pull
  request `path` names a private file with its title and body as written, invisible
  characters shown as codes, at most 64 KiB; otherwise
  `trusted` is `false`, `path` is `null` and no file is written. The caller deletes it like the
  snapshot files.
- `issue-acceptance-criteria`: `numbers` is a non-empty array of distinct positive integers; only the
  first bound-many are read, and an unreadable number yields its own `unreadable` entry. A kept
  criterion carries its `key8`.
- `pr-acceptance-verdicts`: `issues` is bounded like `numbers` above; a `headSha` that differs from
  the pull request's head fails with `HEAD_MOVED`. `reviewEvidence` is `read`, `not-merged` or
  `unsupported-provider` (any provider other than GitHub); per issue it lists the qualifying
  reviews (`id`, `url`, `commitSha`, `author`, `submittedAt`) with each review's `verdicts` by
  `key8`, and every other review is named in `excludedReviews` with its `reason`.
- `task-list-tick`: `keys` is a non-empty array of distinct `key8`s, each of which must match
  exactly one criterion item (`TARGET_NOT_FOUND`, `AMBIGUOUS_TARGET`); `ticked`, `alreadyTicked` and
  `notTask` list `key8`s, and `inputHash` is the input's `body-hash`, the write's
  `expectedBodyHash`.
- `pr-merged-plan-evidence`: `issues` holds at most bound-many distinct forge issue numbers; hidden
  mode or an empty list returns before any read. The result also carries `pullRequest`, the read pull
  request, and `trust`, its source-trust result. Each observed issue lists its admitted archived
  plans with `ordinal`, `path`, `section`, `sectionLine` and `text`; every other candidate is
  `rejected` once with a closed `reason`, and a truncated listing admits nothing.
- `pr-approval-evidence-read`: the intent-approval evidence `plan-approval.mjs` decides on. Only
  comments whose whole body is an approval or withdrawal command are returned, each with its
  parsed `command`, author, provider timestamps and `edited` (`null` when the provider states no
  edit evidence); reviews carry their commit, and approval authors their current permission. The
  result also names the provider, `evidenceModel` (`provider-edit-history` on GitHub,
  `raw-timestamps` on Forgejo), the trust `reason` and `commitsComplete`.
- `issue-state-wait`: a pull request fails before the wait with `INVALID_PAYLOAD` and
  `details.reason` `pull-request` on both forges. On Forgejo it is a raw API read and requires
  the probed `issueStateWait`.
- `pr-issue-references`: the receipt-less issue association. Only a pull request that passes the
  source-trust gate yields `items`: at most five same-repository references, first sighting first,
  in receipt item shape plus `source`. A body-derived item is a number and may be a pull request. Closing references come from GitHub's native links for a
  default-branch base (`forge-link`), otherwise from the body's closing keywords without a directly
  preceding negation (`pr-body`); `closingSource` names which. `Refs`/`References` in the body add
  `refs` items (`pr-body`). A same-line list after a keyword (`#1, #2 and #3`) is read entry by
  entry on every path: after a closing keyword only the keyword-led reference closes and each further
  entry is a `refs` item, and a negated keyword negates its whole list. Outside hidden mode the
  `**Issue:**` header of a plan this pull request archived adds one (`plan-issue-header`).
  Cross-repository and negated references are `ignored` with their `reason`, a bare number is none,
  and items beyond five are named in `truncated`. `digest` hashes only the ordered items' issue,
  relationship and source; it is `null` for an untrusted pull request.
- `pr-round-snapshot`: `parts` is a non-empty ordered array of distinct operation names from
  `pr-read`, `pr-status-read`, `review-threads-read`, `pr-comments-read`, `pr-reviews-read` and
  `viewer-read`. The helper resolves and probes the repository once, then runs the named reads
  in parallel. `data.parts` maps each name to `{ok:true,data}` with the primitive's normalized
  data or `{ok:false,error:{code,message}}`. The caller decides which part failures stop its run.
  On GitHub a rejected credential fails the whole call with `AUTH_FAILED`; on Gitea it stays a part error.
- `merge-gate-entry-snapshot`: `data.probe` is the public `probe` data, and `data.pullRequest` is
  the per-part envelope for `pr-read` with `receiptContext: {}`. Only an open or merged pull
  request with an absent receipt gets a `data.issueReferences` envelope, for `pr-issue-references`
  with the supplied `planDir` and `hiddenMode`. It reuses the same repository and probe.
  Both snapshots require `pullRequestRead` and preserve each part's capability gate.
- `review-create`: each `line` is a positive integer, and `side` is `LEFT` or `RIGHT` (default
  `RIGHT`).
- `plan-closeout-check`: reads only the local refs the caller fetched: the merge-base diff of
  `headSha` (a full object name) against `origin/<baseRef>`. `planOnly` is decided from that listing
  alone, and a plan-only result has `plans: []`. Otherwise the candidates are the changed `.md`
  files directly under `<planDir>/` or `<planDir>/archive/` (a move into the archive judged at its
  head path) plus `associatedPlan`, which must be such a path; it comes first, the rest in path
  order, at most 20 (`truncated`, `candidateCount`). Each plan carries `path` (null with `ordinal`
  for an `unsafe-path`), `changeKind`, `status`, `location`, `workflow`, `completionRecord`,
  `openCriteria`, `criteriaTruncated` (200 criteria read), `postMergeCriteria` (`key8`, `text`,
  `verifier`, `truncated`), `textWithheld`, `skipped`, `skipReason` and the sorted `reasons`;
  `text` and `verifier` are null unless `textTrusted` is `true`. A Git failure fails the call
  with `COMMAND_FAILED`, `details.step` and `details.gitCode` (`SHALLOW_REPOSITORY` for a shallow
  clone).

### Sliced check waits

`pr-checks-wait` accepts a positive integer `payload.sliceMinutes` or `payload.sliceSeconds`
with an optional `payload.cursor`. Pass only one slice field. A slice can
return `resume: true` and `cursor` before the overall deadline; pass that cursor with the
original PR number, repository and required-only criterion to continue. Only an overall
deadline returns `timedOut: true`. Without a slice, use the existing single wait.

### Required policy evidence for a T3 checks wait

`pr-required-policy-read` is a bounded, read-only exception to the optional-pending no-wake stop,
not a merge precondition. Its second bounded use: a verified result is the evidence from which
the `host-pr-watch` "Qualified wake" classifies a wait as N1 or N2. `number` is the PR number, `headSha` its full 40-character SHA and
`baseRef` the exact target branch from a fresh status read. `--apply` is rejected. Its
operation-specific allow rule grants only this read.

`data.result.availability: verified` includes the bound repository, PR number, head and base plus
`required` and `missing` identity arrays (`name`, nullable numeric `appId`). Empty arrays are
verified evidence, not a read failure. `availability: unavailable` includes a concise `reason` and
never proves absence; unsupported providers, access failures, ambiguous identities, changed
snapshots and incomplete policy all take this path. A truncated check rollup retains the status
reader's `INVALID_PAYLOAD` error. `data.commands` lists the executed read plans.

The GitHub adapter reads all active branch rules, inherited rules included, in at most ten pages
of 100, and at most 100 required-check ruleset details. Each provider process has a ten-second
limit within a thirty-second read budget. Only explicit empty bypass actors with
active enforcement are supported. Classic protection requires admin enforcement and explicit
check identities. Absence requires a structured `Branch not protected` 404 plus independent
exact-ref GraphQL evidence (`branchProtectionRule: null`, authenticated `viewerPermission: ADMIN`)
and branch REST `protection.enabled: false`; a generic 404 never qualifies. The adapter repeats
policy reads and checks the exact PR head/base and repository around them. It compares the full
reported rollup, completed checks included, using exact names and app ids; unknown or ambiguous
same-name sources cannot prove absence. It never derives policy from workflow files or an empty
required-check porcelain projection. Callers refresh this evidence on each applicable resume.

### CI evidence of a base branch

`base-required-checks-read` and `commit-checks-read` are read-only, reject `--apply` and share the
request limits above. `availability` is `available` or `unavailable`; an unavailable result names
its `reason` and carries `null` instead of a list, so only an available empty list states that there
is nothing. Forgejo returns `unsupported-provider` without a forge call.

- `base-required-checks-read`: `baseRef` is a branch name without a remote prefix. `required` holds
  one `{context, app}` per context that active branch rules or classic protection require, the
  latter as the branch summary states it, which needs no admin rights. It proves only that a context
  is required and judges no bypass rights. `app` is `github-actions`, `other`, `none` for a
  requirement without an app binding, or `unresolved` when the host's id of that app could not be
  read. For a context required more than once, `other` outranks `unresolved`, then
  `github-actions`, then `none`.
- `commit-checks-read`: `commitSha` is a full SHA. `checks` has the entries of `pr-status-read` with
  `includeCheckIdentity`, without `required`, reruns collapsed the same way. More than 100 entries
  (`checks-truncated`) and a commit without any reported check (`checks-not-reported`) are
  unavailable.
