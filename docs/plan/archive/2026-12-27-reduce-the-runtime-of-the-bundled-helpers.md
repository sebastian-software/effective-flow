# Reduce the runtime of the bundled helpers

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Approval view

**Intent:** Make the bundled helpers faster in one small pull request, without changing what a workflow decides.

1. `pr-round-snapshot` reads its parts in parallel, on GitHub and Gitea. Expected: about 3.0 s down to about 1.2 s.
2. Read operations on GitHub replace the networked `gh auth status` with the local `gh auth token` check. Expected: about 250 ms less per read.
3. The structure gate stops repeating Git reads of immutable objects. Expected: 4 of 19 processes, about 20 ms; at most 3 when the local and remote base differ.

**Non-goals:** Rust, Bun or Deno, a daemon, a Node bundle or compile cache, more composite operations, parallel reads inside `merge-gate-entry-snapshot`, changed workflow decisions.

**Decisions:**

- Writes (dry runs included), `probe`, `merge-gate-entry-snapshot` and `issue-acceptance-criteria` keep `gh auth status`. No write gets a new failure path.
- A rejected token (401) during a GitHub read that used the local check fails that whole operation with `AUTH_FAILED`, also when only one snapshot part saw it. All other operations keep today's mapping, and so does Gitea.
- 403, 404, 429, 5xx and network errors keep their present mapping.
- The gate part is a separate, last commit. It is dropped if it needs a weaker test, a changed gate rule, or improves the measured median by less than 10 ms.

**Deliberate deviations from today, reads only:**

- Offline, a single read reports `COMMAND_FAILED` (retryable) instead of a wrong `AUTH_FAILED`. `pr-round-snapshot` then returns its parts as failed; both callers already stop on that. The acceptance lens of `review` retries an offline `pr-acceptance-sources` once, with the same final outcome.
- A broken inactive `gh` account no longer blocks reads through the healthy active account.
- A token that expires in the middle of a read operation yields `AUTH_FAILED` instead of `COMMAND_FAILED` or a silently missing value.
- With older `gh` versions, a token without `gh`'s minimum scopes no longer blocks reads that do not need them.
- The `commands` list of bounded waits names `gh auth token` instead of `gh auth status`.

**Risks:** a `gh` release could change its 401 text (the result is then `COMMAND_FAILED`, never a success); parallel calls produce a short request burst, with a dead token up to six rejected requests at once, which GitHub could answer with a temporary 403; `gh auth token` prints a secret that must never be read or recorded.

## Requirement

Workflows call the bundled helpers many times per run, and most of that time is waiting for sequential network calls. Measured on 2026-12-27 at `783cbbf5` (Mac M4 Pro, medians):

| Call                         |         Time | Avoidable share                                          |
| ---------------------------- | -----------: | -------------------------------------------------------- |
| `pr-round-snapshot`, 5 parts |  about 3.0 s | parts wait for each other; the slowest takes about 0.6 s |
| `pr-read`                    |  about 1.0 s | about 290 ms `gh auth status`                            |
| `structure-gate preflight`   | about 140 ms | 19 Git processes, up to 4 of them exact repeats          |

Results and error codes stay as they are today, except for the deviations named in the approval view.

The recommended workflow is Feature although the goal is runtime: the plan declares changed error codes for some reads and introduces concurrency, and `effective-flow refactor` stops on both.

## Outcome checkpoint

- **Primary source:** direct user request of 2026-12-27, repository `sebastian-software/effective-flow`, target `origin/develop`
- **Original outcome:** lower runtime of the bundled helpers with the same results, in one small pull request
- **Last evaluated attempt:** none
- **No-progress count:** 0
- **Cumulative approach:** none yet
- **Continuation decision:** none

## Architecture decisions

### Parallel snapshot parts

- **All requested parts start together and the operation waits for every one of them.** `snapshotPart` turns each failure into a part result and never rejects, so one failed part neither cancels nor hides another. `data.parts` keeps the caller's key order.
- **This does not break the "No new staleness rule" decision of #965.** That decision excludes an extra head confirmation and a new `head-moved` outcome, and both stay excluded. Sequential reading was its description of the calls at that time. No consumer relies on the order: `merge-gate` reads the status first, `iterate` reads the threads before the status, and both describe the parts as one instant. Parallel reads bring the parts closer together. As today, the parts are not an atomic view, and a change right after the read is caught by the existing later reads.
- **No shared mutable state.** The six reads change neither `context` nor module-level state, and the production runner spawns asynchronously.
- **No concurrency limit.** `parts` holds at most six distinct names, so at most six processes run at once. Pagination inside a part stays sequential. The number of requests does not change, only their spacing. A rate-limit answer stays a failed part, as today, and no retry is added.
- **The same behavior on Gitea.** Each part is its own `gt` process. `gt` 2.1.0, the adapter's minimum version, refreshes OAuth tokens under a settings lock and reads them again before rotating, so parallel calls cannot overwrite each other's refresh. A provider-specific sequential path would add a branch without a known need.

### Authentication on GitHub

- **Read operations check locally that a token exists for the host.** `probeProvider` runs `gh auth token --hostname <host>` and looks only at the exit status, the same call form and 10-second limit that `resolveForeignProvider` already uses. A timeout outside a bounded wait counts as a failed check, `AUTH_FAILED`. This check stays necessary: with credentials for another host only, `gh` can send an anonymous request, and a public repository would then answer it successfully. Unlike there, the environment is not cleared, so `GH_TOKEN` keeps working. The runner wrapper empties the stdout of this call before anything else sees the result, because a bounded wait attaches a timed-out result to its error and `redact` knows only prefixed tokens.
- **`gh` older than 2.17.0 keeps `gh auth status`,** because `gh auth token` first appeared there and the adapter accepts `gh` from 2.0.0. The version is already parsed.
- **Operations that keep `gh auth status`:** every entry of `MUTATIONS`, applied or dry run; `probe` and `merge-gate-entry-snapshot`, whose public data states `authenticated: true`; and `issue-acceptance-criteria`, which turns a failed read into an `unreadable` entry, so that `effective-flow pr` would pass over an offline run in silence. A write with a dead token therefore still fails before anything is sent, without a partial state and without `mutationMayHaveSucceeded`. Writes are rare, so the saving would be small. Porcelain commands such as `gh pr merge` send several requests, so a 401 there would not prove that nothing happened.
- **One place detects a rejected credential.** The runner wrapper in `executeOperation`, which already maps `INVALID_CWD`, also inspects failed `gh` results of operations that used the local check. It recognizes exit status 4 (`gh` found no credential) and these stderr lines, all observed with `gh` 2.106.0:
  - `gh: … (HTTP 401)` from `gh api`
  - `HTTP 401: …` from commands such as `gh pr view`
  - `non-200 OK status code: 401 …` from some GraphQL calls
- **The first rejection ends the whole operation.** The wrapper throws `AUTH_FAILED`, remembers it, and throws it again for every later call of that operation, Git calls included. Calls already in flight finish. `executeOperation` then returns `AUTH_FAILED` even when an inner `catch` swallowed the error. This matters because three author and viewer reads turn any failure into "unknown", `pr-checks-watch` ignores its exit status, and a snapshot would otherwise report `ok: true` with five failed parts. Today a dead token fails all of these up front. The remembered rejection replaces edits to every `catch`.
- **No local file after a rejection.** `pr-acceptance-sources` can reach its private snapshot after a swallowed author read. Both of its writers start with a Git call through the same runner, so the repeated throw stops them before they create a file, and a retry with the same session ID does not hit `COLLISION`. This needs a test, not a second check.
- **`AUTH_FAILED` keeps its shape:** same code, `details.host`, redacted stderr, not retryable.
- **Callers that pass `skipProbe`** (`triage`, `backlog-audit`) and `pr-required-policy-read` never ran the check and stay unchanged.

### Structure gate

- **Remove only repeats of immutable reads.** `readBranchProof` verifies the activation record against the local and then the remote base branch, each with a fresh reader. The second pass repeats `rev-parse --show-object-format`, and it repeats `ls-tree`, `cat-file -s` and `cat-file blob` when both branches carry the same object. One cache per `readActivationProof` call shares these answers. The other callers of `verifyActivationRecord` pass no cache and behave as before.
- **The cache accepts only** the object format and reads addressed by a full object ID. It stores only successful answers, and each read still checks its time budget first. Parsing, route, format and file comparisons run again in both passes.
- **Everything mutable is still read every time:** both ref resolutions, the worktree list, the history reads, and the toplevel and common directory.
- **The two `config-resolve` repeats stay.** `--show-toplevel` and `--git-common-dir` run again on purpose, to check the main checkout against its own root. They are exact repeats only when the run starts in the main checkout.

## Affected files

| File                                                                | Description                                                                                                                                                    |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/remote-tracker-core.mjs`                               | Parallel parts in `executeGateSnapshot`; local token check in `probeProvider`; rejection detection in the runner wrapper and at the exit of `executeOperation` |
| `src/scripts/flow-upgrade-record-core.mjs`                          | Optional per-call cache for immutable reads in `gitReader` / `verifyActivationRecord`                                                                          |
| `src/scripts/flow-upgrade-activation-core.mjs`                      | One cache per `readActivationProof`, passed to both branch checks                                                                                              |
| `src/shared/remote-tracker-operations.md`                           | `pr-round-snapshot`: "sequentially" becomes parallel; on GitHub a rejected credential fails the whole call, on Gitea it stays a part error                     |
| `docs/user-guide/remote-tracker.md`                                 | The same statement in the `pr-round-snapshot` row                                                                                                              |
| `test/remote-tracker-snapshots.test.mjs`                            | Order assertion, overlap, partial failures, rejected credential                                                                                                |
| `test/remote-tracker.test.mjs`                                      | Check selection per operation, 401 and exit 4 mapping, unchanged writes                                                                                        |
| `test/remote-tracker-gt.test.mjs`                                   | Parallel parts on Gitea                                                                                                                                        |
| `test/flow-upgrade-record.test.mjs`, `test/structure-gate.test.mjs` | No repeated immutable read; refs still read twice                                                                                                              |

`src/shared/remote-helper-contract.md`, `plan-publication.md`, `src/tools/pr.md` and `src/tools/merge-gate.md` need no change: they start from `probe` or an unchanged write, and `AUTH_FAILED` still means "abort without side effects".

## Implementation details

### Approach

1. **Parallel parts.** In the `pr-round-snapshot` branch, start `snapshotPart` for every requested part, wait for all, and build `parts` in the input order. Leave the entry snapshot as it is.
2. **Choose the authentication check.** Pass `probeProvider` a flag next to the existing capability requests. A direct call without that argument keeps the networked check. Empty the stdout of `gh auth token` in the runner wrapper.
3. **Detect the rejection.** Add a small classifier for a failed `gh` result and use it in the runner wrapper, active only for operations that used the local check. Ignore the `gh auth` calls themselves, timed-out results and `gt`. Match whole stderr lines at their start, never stdout. Check the remembered rejection around the result of `executeProbedOperation`. Build the envelope through `operationErrorEnvelope`, so operations that omit bodies keep omitting stderr.
4. **Update the two documentation statements.**
5. **Structure gate, separate commit.** Add the cache and its tests, and apply the drop rule from the approval view.
6. **Measure** base and candidate as described in the validation plan and put the medians into the pull-request description.

### Edge cases

- **Token missing for the host, present for another:** `AUTH_FAILED` from the local check, before any forge request.
- **Token present but invalid or expired:** `AUTH_FAILED` from the first real call. Parallel parts already in flight finish, no new call starts, and the operation fails once.
- **403 (missing scope, SSO, no push access):** `COMMAND_FAILED` as today, a part error inside a snapshot.
- **`pr-checks-wait` and `pr-wake-wait`:** a rejection ends the wait with `AUTH_FAILED`. An elapsed deadline without a rejection keeps today's result.
- **A 401 on a later page of a paginated read:** `AUTH_FAILED`, never a shortened list.
- **An issue or comment that contains the text "HTTP 401":** no effect, because only stderr of a failed call is inspected.
- **Local and remote base branch with different records:** different object IDs, so nothing is shared except the object format.
- **A base ref that moves between the two gate checks:** still noticed, because each ref is resolved anew.

## Acceptance criteria

- [ ] `pr-round-snapshot` starts every requested part before the first one finishes, proven on GitHub and Gitea with a runner that holds all responses back.
- [ ] `data.parts` has the requested key order and, per part, the same data as the single operation. With one failing, one unsupported and one successful part, each keeps its own result and error code.
- [ ] On `gh` 2.17.0 or newer, `pr-read` and `pr-round-snapshot` call `gh auth token` once and `gh auth status` never. On an older `gh` they call `gh auth status`.
- [ ] `probe`, `merge-gate-entry-snapshot`, `issue-acceptance-criteria` and every operation in `MUTATIONS`, applied and dry run, still call `gh auth status`. A failure there returns `AUTH_FAILED` with no later forge call and no `mutationMayHaveSucceeded`.
- [ ] On `gh` 2.17.0 or newer, a read that used the local check fails with `AUTH_FAILED`, not retryable, for each of the three 401 texts and for exit status 4. This includes a 401 in a single snapshot part and a 401 in an author or viewer read that swallows errors today.
- [ ] A 401 after the check keeps today's result for `merge-gate-entry-snapshot`, `issue-acceptance-criteria`, writes, `skipProbe` callers, older `gh` versions and Gitea.
- [ ] A 403, 404, 429, 5xx or connection error during a read never becomes `AUTH_FAILED`.
- [ ] After a 401 in an author read, `pr-acceptance-sources` returns `AUTH_FAILED` and leaves no file. After a 401 in the watch call, `pr-checks-wait` starts no further call. A timed-out `gh auth token` outside a bounded wait returns `AUTH_FAILED`.
- [ ] Offline, `pr-read` returns `COMMAND_FAILED`, and `pr-round-snapshot` returns every part as failed with that code.
- [ ] A test token without a known prefix appears in no envelope, including error details and `commands`, also when the check times out inside a bounded wait.
- [ ] If the gate commit is kept: a preflight in a linked worktree of this repository, with equal local and remote base, starts 15 Git processes instead of 19, still resolves both refs, and every existing gate and activation test passes unchanged.
- [ ] The pull request states before and after medians for all three calls. `pr-round-snapshot` with five parts takes at most 60 % of its baseline, `pr-read` is at least 150 ms faster, and the `structure-gate preflight` median is reported next to its process count.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.

## Validation plan

- **During the work:** `pnpm test:workflow-contracts <changed paths>` plus the test files named above.
- **Existing order test:** `pr-round-snapshot probes once, reads each requested part in order and preserves primitive data` asserts the call order. Change it to: one probe first, then exactly the requested reads in any order, and the result keys in the requested order. No other existing assertion should need a weaker form.
- **Measurement:** base commit in a second worktree and candidate, on the same machine, network and pull request, alternating, 10 runs each after one warm-up, medians. Count the Git processes of the gate with a tracing wrapper. Repeat a series once if its slowest run takes more than twice its median.
- **Manual check on GitHub:** run `pr-read` and `pr-round-snapshot` with an invalid `GH_TOKEN` and expect `AUTH_FAILED`. Never print a real token.
- **Manual check on Gitea:** run `pr-round-snapshot` against a reachable Gitea pull request. Without access, say so in the pull request; the runner tests then carry the proof.
- **Eval evidence:** run `pnpm eval all verify` before and after. The suites replace the tracker with a stub, so no debt from the core is expected. Report any new debt from the changed shared fragment.
- **Final:** the full CI order from the last acceptance criterion, run once on the finished candidate.

## Assumptions and open points

- **Verified:** the code paths at `783cbbf5`; `gh` 2.106.0 behavior for an invalid token, a missing token, no network and a token for another host; the `gt` 2.1.0 refresh lock in its released source; the baselines above.
- **Assumption:** `gh` versions from 2.17.0 on use the same 401 texts. If one differs, the read fails with `COMMAND_FAILED`, which is wrong in the code but not unsafe.
- **Assumption:** GitHub accepts six parallel reads. Five parallel `gh api` calls were measured without a rejection.
- **Assumption:** an expiring token that `gh auth token` refreshes itself may still cost one network request. This is rare and correct.
- **Not included:** the two repeated root reads in `config-resolve`, about 10 ms and only in the main checkout, because they belong to a deliberate root check.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         0 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    2 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    1 |

### Findings

All findings are incorporated; none is left open.

- **Architecture, Important:** Refactoring contradicted the declared error-code deviations and the new concurrency, and `effective-flow refactor` would have stopped. The plan now recommends Feature.
- **Error cases, Important:** The `AUTH_FAILED` rule was stated for every read, although detection is active only after the local check. The rule, the criteria and the documentation change now name the GitHub scope and the exceptions.
- **Error cases, Note:** The acceptance lens retries an offline `pr-acceptance-sources` once. Added to the deviations.
- **Error cases, Note:** Older `gh` versions fail `gh auth status` on missing minimum scopes. Added to the deviations.
- **Maintainability, Note:** A separate check before the snapshot write duplicated the repeated throw. Removed; a criterion covers the guarantee.
- **Scope, Note:** The drop rule of the gate commit could never apply. It now has a time threshold of 10 ms.
- **Security, Note:** The local check had no time limit and ignored the existing call in `resolveForeignProvider`. It now reuses that call form and limit.

## Open points

- No open points.

## Build completion

**Requirement:** Cut the runtime of `pr-round-snapshot`, of the GitHub reads that check authentication first, and of the structure gate, without changing results or error codes beyond the deviations this plan justifies.

**Architecture decisions:** Implemented as planned. One addition: the in-process option `runnerBoundsCalls` of `executeOperation`. Plan publication gives every tracker call its own time bound, and the 10-second limit on `gh auth token` overrode it. The option leaves the bound to that caller; no CLI or JSON input reaches it.

**Affected files:**

- `src/scripts/remote-tracker-core.mjs`
- `src/scripts/plan-publication-core.mjs` (not in the plan's file list, see above)
- `src/scripts/flow-upgrade-record-core.mjs`, `src/scripts/flow-upgrade-activation-core.mjs`
- `src/shared/remote-tracker-operations.md`, `docs/user-guide/remote-tracker.md`
- `test/remote-tracker.test.mjs`, `test/remote-tracker-gt.test.mjs`, `test/remote-tracker-snapshots.test.mjs`, `test/flow-upgrade-record.test.mjs`, `test/structure-gate.test.mjs`

**Implementation details:**

- Snapshot parts start together; `data.parts` keeps the requested order and each part keeps its own result.
- GitHub reads check the credential with `gh auth token` on `gh` 2.17.0 or newer. The token is dropped before anything else sees the result. The first rejected credential ends the whole operation with `AUTH_FAILED`.
- One activation proof shares a cache for immutable Git objects. Refs and history are always read again, and the shared time budget is checked before the cache.
- `plan-approval` and `requirement-deltas-delivery` set their own longer bounds; there the token check now ends after 10 seconds.

**Measurement** (10 alternating runs each, medians, pull request #1095, same machine):

| Call                            |  Before |  After | Change                |
| ------------------------------- | ------: | -----: | --------------------- |
| `pr-round-snapshot`, five parts | 3176 ms | 932 ms | 29 % of the baseline  |
| `pr-read`                       |  988 ms | 685 ms | 303 ms faster         |
| `structure-gate preflight`      |  142 ms | 123 ms | 19 → 15 Git processes |

**Test results:**

- Full suite before the review corrections: 9545 of 9553 passed, 4 skipped, 4 failed. Two failures in `test/effective-flow-state-ledger.test.mjs` came from a long temporary path; they also fail on the base with that path and pass with a short one. Two in `test/build-context-evidence-contract.test.mjs` depend on the locally installed Codex CLI and skill inventory and fail with the same messages on the base.
- Final state, targeted: `pnpm agent:check`, 1386 tracker, publication, upgrade and gate tests, `pnpm test:workflow-contracts`, `node build.mjs` and `pnpm test:distribution` passed.
- `pnpm eval all verify`: no integrity blocker, only freshness debt.
- An invalid `GH_TOKEN` returns `AUTH_FAILED` before and after. On a real Gitea pull request a four-part snapshot returned identical output (659 ms → 357 ms, one run each).

## Review findings

**Date:** 2026-12-27
**Reviewer:** nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     3 |
| Open / Not implemented |     0 |
