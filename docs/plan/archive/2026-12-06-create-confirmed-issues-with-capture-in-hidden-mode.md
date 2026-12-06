# Create confirmed issues with Capture in hidden mode

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)

## Requirement

An explicit interactive Capture request in hidden mode currently stops before the
draft preview. The workflow refuses hidden mode in `src/tools/capture.md`, and
`stopped()` in `src/scripts/capture-core.mjs` independently rejects hidden
visibility. The configuration resolver correctly forces `tracker.mode` to
`local` for the general workflow.

Let the user create issues in the repository's forge through the existing
Capture preview and per-draft confirmation. The forge records the authenticated
user as the author. The published title, body and labels carry no Effective Flow
or AI-generation attribution, workflow metadata or local runtime paths.

## Outcome checkpoint

**Primary source:** User report and screenshot of the Capture refusal in a Dalo worktree. Source checked against `origin/develop` at `5d92fa8a`.
**Original outcome:** Create user-confirmed issues in hidden mode under the user's forge account without workflow or generation attribution.
**Last evaluated attempt:** No implementation attempt. Traced the workflow refusal and its helper counterpart.
**No-progress count:** 0
**Cumulative approach:** Reuse the existing forge target resolution, Capture preview and guarded apply. Validate the hidden-mode path on both supported forges.
**Continuation decision:** Use a Capture-only exception for interactive issue creation.

## Architecture decisions

- Keep the forced local tracker configuration. An explicit interactive Capture
  invocation resolves the forge of `origin` for this operation. Existing
  provider override rules still apply.
- Limit the hidden path to creating issues. Duplicate candidates inform the
  preview. Commenting on an existing candidate remains a standard-mode action.
- Reuse the existing exact-preview approval and apply ledger. The approval is
  an interactive workflow decision. The selection hash checks the approved
  content and is independent of the human decision.

## Affected files

| File                                                                          | Planned change                                                                                                           |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `src/tools/capture.md`                                                        | Allow interactive hidden Capture and show the resolved repository and account before each approval.                      |
| `src/scripts/capture-core.mjs`                                                | Carry visibility, repository and viewer in the sealed context, enforce create-only apply and validate published content. |
| `src/shared/config-migration-edge-cases.md` and `src/shared/issue-tracker.md` | Document the scoped exception to the general tracker rules where applicable.                                             |
| `test/capture-contract.test.mjs` and `test/capture-core.test.mjs`             | Cover the workflow and helper boundaries and exercise GitHub and Forgejo through mocked forge calls.                     |
| `docs/user-guide/configuration.md` and `docs/user-guide/remote-tracker.md`    | Document confirmed Capture as a hidden-mode exception.                                                                   |

## Implementation details

1. Keep the existing interactive entry check and configuration resolution.
   Pass hidden visibility explicitly into `context-read` and keep runtime files
   under the verified runtime state root. Reuse repository resolution, base
   resolution and read-only duplicate lookup. Surface the resolved repository
   and authenticated viewer in the preview. Require a verified authenticated login in
   hidden mode and stop if it is unavailable or the forge identifies it as a
   bot. Forgejo can return a login without an account type. Show that login
   for the user to verify. Use the same provider and repository for preview and
   creation. Recheck the viewer before posting so a changed account requires a
   fresh preview.
2. Offer Create, Revise and Skip per hidden draft. Create submits only the
   selected entry ID and hash after explicit confirmation. A changed draft
   gets a fresh preview and decision. Retain the separate disclosure
   confirmation for flagged drafts and the existing warning acknowledgements.
3. Derive only create entries in hidden mode and check that restriction again
   in `apply` against the sealed context before stamping the ledger. Reuse the
   existing content, label, selection, target and retry checks. Where an
   operation's outcome is unknown, keep the existing author-scoped recovery
   with no write retry. Report partial success for multi-draft runs and clean
   up runtime files through the existing exit rule.
4. Check the exact title and body before preview and again before writing.
   Reuse applicable hidden publication and Capture content checks for
   attribution, workflow names, generated markers, session references and
   runtime paths. Require a new preview if content needs revision. Verify
   both providers send the approved payload and existing permitted labels
   without adding metadata. Keep validation with Capture unless a provider
   changes the approved payload.

## Acceptance criteria

- [ ] From a hidden Dalo worktree, interactive Capture displays the forge
      repository, authenticated user and exact draft. Confirming Create for one
      draft produces one issue under the displayed account with the approved
      title, body and labels, free of workflow or generation attribution.
- [ ] Skip, missing confirmation, unattended entry, an unknown or changed
      author, and stale or foreign selections cause zero issue writes. A flagged
      draft also needs its own disclosure confirmation. Hidden Capture offers no
      comment action, and a crafted comment entry is refused before a forge write.
- [ ] Multiple drafts require individual approval. An unknown write outcome
      is never retried. Standard Capture continues to support its existing
      duplicate-comment option, and the hidden configuration still resolves
      `tracker.mode` to `local` for the repository.

## Validation plan

- Exercise GitHub and Forgejo through the existing Capture fixtures and mocked
  calls. Assert the exact operation, target and payload as well as zero
  mutations on each refusal path. Cover run cleanup and unknown-write recovery.
- Walk through the interactive scenario from the screenshot using a mock forge,
  with two drafts, one approved and one skipped, and verify only the approved
  draft reaches `issue-create`.
- Run the repository CI sequence through `t3-project`: `pnpm agent:check`,
  `pnpm test`, `node build.mjs` and `pnpm test:distribution`. Check the rendered
  Capture instructions in the distribution targets.

## Assumptions and open points

- The reuse of the authenticated account assumes the user has configured their
  personal forge credentials. The preview makes the actual account visible
  before approval.

## Plan review

**Result:** Approved

### Summary

The plan names both refusal sites, keeps remote authority specific to Capture
and defines positive and negative checks for the approval and publish steps.

### Findings

- Important, scope. A general tracker override would reach unrelated
  workflows. Place the exception in Capture and enforce create-only in the
  helper.
- Important, author identity. Existing viewer lookup tolerates failures for
  recovery. Hidden Capture needs a verified viewer for its preview and must
  refuse a changed viewer at apply.
- Important, content integrity. The final body and title must match the
  preview. Validate the content both before approval and in the helper.

## Open points

- No open points.
