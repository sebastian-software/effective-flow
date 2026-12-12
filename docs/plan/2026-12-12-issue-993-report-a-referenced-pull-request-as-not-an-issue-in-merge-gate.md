# Issue 993: Report a referenced pull request as not an issue in merge-gate observation

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)
**Issue:** #993

## Requirement

A merged pull request's body can reference another pull request by number, for example in a
`Refs #N` line. `pr-issue-references` takes such numbers from the body text and returns them as
issue items. After the merge, `merge-gate` observes each item with one `issue-state-wait` call.

- **On GitHub** that call fails for a pull request, and the gate report lists the item as
  unobservable, as if tracker access had failed. The merge itself is not affected, but the report is
  misleading.
- **On Forgejo** it is worse (found in this plan's review and verified): `issue-state-wait` reads
  through tea's renderer (`tea issues <n> --output json --fields index,title,state,body,labels,url`),
  which drops the `pull_request` field. A referenced pull request is then not rejected at all. A
  merged one normalizes as a closed issue, lands in `terminal (done)`, and the done-writes of steps 5
  and 6 target it.

Goal: on both forges such an item is reported as "pull request, not an issue" and skipped, never
counted as unobservable or done. The observation step recognizes the case by a structured signal from
the helper, never by matching message text. Every other failure keeps today's `unobservable`
handling.

Decisions (user, this run):

- The fix lives in the observation step. `normalizeIssue` attaches a details marker to its existing
  `INVALID_PAYLOAD` error, and the observation fragment maps only that marker to a new outcome.
  `pr-issue-references` stays unchanged.
- Forgejo's `issue-state-wait` read moves to a raw `tea api` issue read, so both forges deliver the
  `pull_request` field to `normalizeIssue`.
- No new behavioural eval scenario; helper tests and contract tests carry the proof, and the eval
  evidence debt stays visible per policy.

Workflow rationale: Bugfix. A known trigger produces a wrong outcome; the fix corrects that
classification and adds no capability.

Out of scope: `pr-issue-references` reads only the first reference after a `Refs` keyword. The issue
names this as related but independent. Fixing it would surface more items of this kind, which this
change then handles correctly.

## Outcome checkpoint

**Primary source:** github.com/sebastian-software/effective-flow issue #993
**Original outcome:** with one issue and one pull request referenced, the gate observes only the
issue and reports the pull request as "pull request, not an issue", on GitHub and Forgejo. "Observes
only the issue" means the pull request still gets its one `issue-state-wait` read, but no assessment,
no closure guidance and no lifecycle write. A genuine tracker failure or any other invalid payload is
still reported as unobservable. A test pins the identifying signal without matching on message text.
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** fresh baseline: one details marker in the helper, a raw Forgejo
`issue-state-wait` read, and one new observation outcome in the shared and merge-gate observation
fragments
**Continuation decision:** none

## Architecture decisions

- **Signal: a details field, not a new error code.** `normalizeIssue` keeps `INVALID_PAYLOAD` and its
  message and adds `details: { reason: 'pull-request' }`. Every caller of `normalizeIssue`
  (`issue-read`, `issue-close`, `issue-update-body`, `issue-create`, sub-issue and pull-request
  normalization) keeps its error code, so no other consumer changes behaviour. The CLI envelope
  already forwards redacted `error.details`, and `reason` is not a redacted key
  (`src/scripts/remote-tracker-core.mjs`, envelope builder near line 11828;
  `src/scripts/remote-tracker-shared-core.mjs` redaction near line 433).
- **No number in the details.** The observation step already holds the number it requested, so the
  report row names that reference; a second, provider-supplied number would only add a case where
  the two disagree.
- **The match is narrow and exact, and stated once.** The observation step treats a failed
  `issue-state-wait` call as "pull request, not an issue" only when `error.code` is `INVALID_PAYLOAD`
  **and** `error.details.reason` is exactly `pull-request`. Any other code, any other or missing
  reason, and any unparsable envelope stay `unobservable`. The rule lives in
  `merge-gate-issue-observation.md` step 2 only; other fragments name the outcome without restating
  the rule.
- **Forgejo moves to Class A for this read.** `issue-state-wait` on Forgejo uses a raw
  `tea api <issues/N endpoint> --include` read with the existing tea target arguments, like
  `issue-close` already does. `readIssueForStateWait` already handles tea-api include plans, and the
  raw Gitea/Forgejo issue JSON carries `pull_request` (`null` for an issue, an object for a pull
  request) and `number`. The fixed read timeout stays. The plan is built with the shared
  `teaApiReadPlan` builder (`src/scripts/remote-tracker-shared-core.mjs`, "one builder for every
  Forgejo `tea api` read"), which gains an optional metadata parameter to carry the timeout.
- **A dedicated capability gates the read.** `issue-state-wait` stops sharing `issueRead`, which on
  Forgejo attests only the tea renderer. A new capability `issueStateWait` is `true` on GitHub and
  equals the `teaApiTransport` probe on Forgejo, following the `issueClose` and `pullRequestRead`
  precedent. A host whose `tea api --include` probe fails then gets `UNSUPPORTED_CAPABILITY` instead
  of an unknown-flag `COMMAND_FAILED` on every observation. `issueRead` itself stays unchanged.
- **No extra provider calls.** `issue-state-wait` already reads the item and fails before its
  30-second sleep, so the new outcome costs nothing beyond today's single call.
- **Not an issue means no issue lifecycle.** A skipped item gets no assessment, no closure guidance,
  no done or cancelled transition, no marker or label write and no container update. It also does not
  select the `next-steps` row "merged but at least one linked issue is open or unobservable".
- **No report schema change.** Observation outcomes are prose rows in the chat summary;
  `merge-gate-report-schema.mjs` and `merge-gate-report-render.mjs` carry no outcome enum.

## Affected files

| File                                                             | Description                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/scripts/remote-tracker-core.mjs`                            | `normalizeIssue`: add `details: { reason: 'pull-request' }` to the pull-request rejection; refresh the `pr-issue-references` header comment to say an item may turn out to be a pull request                                                                                                                                                                 |
| `src/scripts/remote-tracker-core.mjs` (capabilities)             | Add `issueStateWait` to both provider capability sets and map `issue-state-wait` to it in `CAPABILITY_BY_OPERATION`                                                                                                                                                                                                                                          |
| `src/scripts/remote-tracker-shared-core.mjs`                     | `teaApiReadPlan`: optional metadata parameter (for `timeoutMs`)                                                                                                                                                                                                                                                                                              |
| `src/scripts/remote-tracker-forgejo-core.mjs`                    | `issue-state-wait` plan: replace the tea renderer read with a raw `tea api` issue read through `teaApiReadPlan`, marked Class A                                                                                                                                                                                                                              |
| `src/shared/remote-tracker-operations.md`                        | `pr-issue-references` entry: items are body-derived numbers and may be pull requests; `issue-state-wait` row: a pull request fails with `INVALID_PAYLOAD` and `details.reason: pull-request` on both forges, and Forgejo needs `issueStateWait`                                                                                                              |
| `src/shared/merge-gate-issue-observation.md`                     | Step 2: new outcome `not an issue (pull request)` with the exact match rule and an explicit default that every other failed call is `unobservable`; steps 3, 5, 6 and 7 and the report items: exclude it from assessment, writes and closure guidance                                                                                                        |
| `src/shared/issue-post-merge-observation.md`                     | Name the new outcome in the closed outcome list (around line 31) and in the assessment exclusion (around line 73)                                                                                                                                                                                                                                            |
| `test/remote-tracker.test.mjs`                                   | Extend the GitHub pull-request test of `issue-state-wait` and the `normalizeIssue` truthiness test to assert the details; add a Forgejo raw-API pull-request case; update the provider plan test for the new Forgejo plan; migrate the renderer-shaped `forgejoIssueResult` helper to a raw include-shaped fixture; add capability tests and a negative case |
| `test/workflow-contracts.test.mjs`                               | Update the report-row regex (around line 15391); add prose assertions for the match rule, the failure default and the per-step exclusions                                                                                                                                                                                                                    |
| `test/remote-tracker-snapshots.test.mjs`, eval scaffold fixtures | Only where they pin the old Forgejo `issue-state-wait` argv or output shape                                                                                                                                                                                                                                                                                  |

## Implementation details

### Approach

1. **Helper signal.** In `normalizeIssue`, pass `{ reason: 'pull-request' }` as the details of the
   existing pull-request failure. Keep the truthiness check, the code and the message unchanged.
2. **Forgejo read and capability.** Give `teaApiReadPlan` an optional metadata parameter and build
   the Forgejo `issue-state-wait` plan with it as a raw `tea api` issue read with `--include`,
   keeping `ISSUE_STATE_READ_TIMEOUT_MS`. Mark the case Class A in the adapter's comment. Add the
   `issueStateWait` capability (GitHub `true`, Forgejo `teaApiTransport`) and map the operation to
   it. Confirm that `readIssueForStateWait` takes the
   `teaApiSuccess` path for it and that a raw open/closed issue still normalizes to `open`/`closed`.
3. **Helper tests.** Through the CLI-shaped envelope of `issue-state-wait`, for a GitHub pull request
   (`pull_request` object) and a Forgejo raw-API pull request (`pull_request` object), assert
   `error.code === 'INVALID_PAYLOAD'`, `error.details.reason === 'pull-request'` and that no sleep
   happened. Assert a Forgejo raw-API issue with `pull_request: null` still yields an `open` or
   `terminal` outcome. Add a negative case: another invalid issue payload (for example an unsupported
   state) carries no `reason: 'pull-request'`. The assertions check the details, not the message.
   Update `issue-state-wait builds provider-specific single-issue read plans` for the new argv.
   Migrate the renderer-shaped `forgejoIssueResult` helper (around line 12433) to a raw
   include-shaped fixture (an HTTP status line on stderr; `number`, `body`, `html_url` and
   `pull_request: null` on stdout), so the Forgejo legs of the wait and unsupported-state tests keep
   their coverage. Add a capability test: the probe reports `issueStateWait` on GitHub, on Forgejo
   only with a passing `tea api` transport probe, and a failing probe yields
   `UNSUPPORTED_CAPABILITY` for `issue-state-wait`.
4. **Operations reference.** Update the two entries in `remote-tracker-operations.md` as listed
   above. Keep `test/remote-tracker-operations-reference.test.mjs` green.
5. **Observation fragment, step 2.** Extend "Record each issue as …" with the fifth outcome
   `not an issue (pull request)`. State the match rule from "Architecture decisions" here, and state
   that any other failed `issue-state-wait` call, or one whose result cannot be parsed, is
   `unobservable`. External issues are unaffected.
6. **Observation fragment, exclusions.** Add the new outcome explicitly at each site that would
   otherwise act on the item:
   - step 3 (assessment skip, around lines 92–93);
   - step 5 (done transition and marker removal, around lines 420–426);
   - step 6 (container tick, around lines 442–443);
   - step 7 (closure guidance, around line 449): derive no closure guidance for it;
   - the report items' verdict and open-points rows (around lines 510 and 550): no verdict, report
     that it was not assessed because it is a pull request.
7. **Report row.** In "Observation report items" (around line 489), add `not-an-issue` to the row's
   state list, reported as "pull request, not an issue" with the requested reference. State that it
   does not count toward the open-or-unobservable condition of the `next-steps` row.
8. **Shared outcome list.** In `issue-post-merge-observation.md`, add the new outcome to the closed
   outcome list and to the assessment exclusion, pointing to the merge-gate fragment for the match
   rule. `next-steps.md` and `merge-gate-delegated-run.md` stay unchanged, since the new outcome is
   excluded from their conditions.
9. **Budgets and build.** Rebuild with `node build.mjs`; if a touched tool's eager core grows past
   its `contextBudget`, adjust that line per `AGENTS.md`.

### Edge cases

- **One issue and one pull request referenced:** the issue is observed as before; the pull request
  is skipped with its own row. The gate makes two `issue-state-wait` calls, as today.
- **Pull request item from a lifecycle receipt** (not only the fallback): handled identically,
  because the match is on the `issue-state-wait` result, not on the item's source.
- **Forgejo issue with `pull_request: null`:** still a valid issue (truthiness check unchanged).
- **Forgejo merged pull request:** now rejected with the marker instead of being read as a closed
  issue; no done-write reaches it.
- **Other `INVALID_PAYLOAD` failures** (unsupported lifecycle state, missing number, malformed JSON)
  and **`AUTH_FAILED`, `CLI_MISSING`, `COMMAND_FAILED`, timeouts:** `unobservable`, unchanged.
- **An `INVALID_PAYLOAD` with a different `details.reason`:** `unobservable`.
- **Hidden mode / observer-only mode:** no change to which items are observed; only the outcome of a
  pull-request item changes.

## Acceptance criteria

- [ ] With one issue and one pull request referenced, the gate observes only the issue: the
      fragment's step 2 maps a pull-request `issue-state-wait` failure to `not an issue (pull
    request)`, and steps 3, 5, 6 and 7 perform no assessment, lifecycle write or closure guidance
      for it (contract tests in `test/workflow-contracts.test.mjs`).
- [ ] The pull request is reported as "pull request, not an issue", not as unobservable: the
      "Observation report items" row lists the new state, the shared outcome list in
      `issue-post-merge-observation.md` names it, and the `next-steps` open-or-unobservable row does
      not count it (contract tests).
- [ ] A genuine tracker failure or any other invalid payload is still reported as unobservable: the
      fragment says so explicitly, and a helper test shows that another `INVALID_PAYLOAD` carries no
      `reason: 'pull-request'`.
- [ ] A test covers the signal that identifies a pull request without matching on message text:
      `issue-state-wait` on a GitHub and on a Forgejo raw-API pull-request payload returns
      `INVALID_PAYLOAD` with `details.reason === 'pull-request'` before any sleep, and a Forgejo
      issue with `pull_request: null` still yields an issue outcome.
- [ ] The Forgejo `issue-state-wait` plan is a raw `tea api` issue read with `--include` and the fixed
      read timeout (provider plan test), gated on `issueStateWait`, which follows the `tea api`
      transport probe on Forgejo and is always available on GitHub (capability test).
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass at the
      full-suite point.

## Validation plan

- Targeted rounds: `pnpm test:workflow-contracts src/shared/merge-gate-issue-observation.md
src/shared/issue-post-merge-observation.md src/shared/remote-tracker-operations.md
src/scripts/remote-tracker-core.mjs src/scripts/remote-tracker-forgejo-core.mjs
src/scripts/remote-tracker-shared-core.mjs`, plus
  `node --test test/remote-tracker.test.mjs test/remote-tracker-operations-reference.test.mjs
test/remote-tracker-snapshots.test.mjs` through `t3-project`.
- Full-suite point, in CI's order: `pnpm agent:check`, `pnpm test`, `node build.mjs`,
  `pnpm test:distribution`.
- `pnpm eval merge-gate verify` (read-only): report the expected evidence debt from editing loaded
  fragments and the remote-tracker cores; no re-recording is required by this plan.

## Assumptions and open points

- Verified by reading, not run: the CLI envelope forwards `error.details` unchanged apart from
  redaction, and `reason` is not redacted, so the observation step can read `details.reason`.
- Assumption: no consumer outside the merge-gate observation relies on the pull-request
  `INVALID_PAYLOAD` having empty details; adding a field is backward compatible.
- Assumption: Forgejo's raw issue endpoint returns a pull request with a non-null `pull_request`
  object, as the adapter's existing truthiness comment and test describe; the implementing run
  confirms it against the raw-API fixture shape already used by `normalizeIssue`'s test.
- Editing the observation fragments and the remote-tracker cores stales archived merge-gate eval
  evidence. Per the pragmatic test and release policy this is visible debt, not a blocker for this
  bugfix. No new eval scenario is planned (user decision).

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    2 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    0 |
| Testability     |        0 |         0 |    2 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    0 |

### Findings

- Error cases, Important: Forgejo's `issue-state-wait` read used tea's renderer, which drops
  `pull_request`, so a pull request would normalize as a closed issue. Incorporated by user decision:
  the read moves to a raw `tea api` call, with tests on both forges.
- Error cases, Important: the exclusion step named sites only generically and missed step 7's
  closure guidance and the verdict and open-points rows. Incorporated: every site is listed, and step
  7 is part of acceptance criterion 1.
- Architecture, Important: `issue-post-merge-observation.md` states the outcome list as closed, so
  editing it was optional only on paper. Incorporated: the edit is mandatory; the match rule stays in
  one place.
- Scope, Note: "observes only the issue" still allows one read of the pull request. Incorporated:
  the outcome checkpoint defines the term.
- Architecture, Note: a provider-supplied `number` in the details duplicated the requested
  reference. Incorporated: dropped; the row uses the requested reference.
- Testability, Note: model behaviour on `details.reason` has only prose contract coverage.
  Deliberately not incorporated (user decision): no new eval scenario for this low-priority bugfix.
- Scoped re-review of the Forgejo decision:
  - Architecture, Important: `issue-state-wait` stayed gated on `issueRead`, which on Forgejo
    attests only the renderer. Incorporated: dedicated `issueStateWait` capability following the
    `tea api` transport probe.
  - Testability, Note: the renderer-shaped `forgejoIssueResult` helper would break two existing
    Forgejo test legs on the raw path. Incorporated: migrate it to a raw include-shaped fixture.
  - Architecture, Note: an inline plan would add a second Forgejo `tea api` read builder.
    Incorporated: use `teaApiReadPlan` with an optional metadata parameter.

## Open points

- No open points.
