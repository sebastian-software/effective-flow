# Let the release workflow wait for the green CI gate instead of rerunning the unit suite

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

Every push to `develop` starts `.github/workflows/ci.yml` and `.github/workflows/release.yml` for the same commit.

- **CI** runs the unit suite sharded and is green after about 6.5 min. Its required gate job `Format, test and build` concludes `success` only when all three shards and `Build checks` succeeded.
- **Release** runs the identical suite a second time in its job `release` ("Release Please"). It uses `pnpm test`, unsharded at default concurrency. Over the last 14 develop runs this step took 572–1029 s.

The release job therefore spends 10–17 min re-proving a result CI already establishes for the same SHA. Diagnosis: `.effective-flow/investigation/investigation-2026-11-28-release-workflow-still-runs-the-full-unit-suite-unsharded.md`, option 1b.

**Goal:** the release job no longer runs the unit suite. Instead, a new job `ci-gate` waits for the CI run of the same commit, and `release` runs only after `ci-gate` succeeded (`needs: ci-gate`). `ci-gate` succeeds only when that CI run's `Format, test and build` job concluded `success`. Everything else fails closed, and `release`, `Release Please` included, does not run.

**User decisions:**

- The wait and decision logic lives in a repository script with unit tests: a thin CLI over a testable core. It is not inline shell.
- The gate covers only `Format, test and build`. `Shellcheck` is not added; the release job never checked it.
- The wait runs in its own job `ci-gate` with only `actions: read` and `contents: read`, not inside the write-privileged `release` job (least privilege).
- A red gate fails the wait at once. It does not wait for a possible CI re-run; recovery is a re-run of the release run, or the next push.

**Out of scope:**

- Any change to `ci.yml`. Editing it would change the build-context `policyDigest` (`evals/build-context/_scaffold/provisional-release.mjs:31-36`) and the required-check contracts.
- Changes to branch protection or the required checks.
- A `workflow_run` trigger. It runs from the default branch `main`, which carries no release workflow.
- Sharding the release job (option 2).

**Supersedes in part:** the scope decision of `docs/plan/2026-11-25-speed-up-the-unit-test-suite-without-removing-tests.md` ("`release.yml` stays unchanged", lines 28, 59, 204, 287). That decision kept the release independent of load flakes in CI by giving it its own unsharded run. After this change the release depends on exactly one suite run: the push CI run whose `Format, test and build` result is the required check's result for the same commit. A CI flake therefore turns the release red. A CI re-run alone does not turn it green again; that takes a re-run of the release run or the next push to `develop` (see "Edge cases" and "Open points").

**Policy fit:** `docs/adr/pragmatic-test-release-policy.md:48-53` keeps the full unit suite mandatory, with no protection bypass. The suite stays complete inside the required `Format, test and build` job, and the release now gates on exactly that result instead of producing a second one.

**Workflow rationale:** Feature. The release workflow's gating behaviour changes: it waits for an external result instead of producing its own, and the change adds a new script with its own tests.

## Outcome checkpoint

**Primary source:** user request in this repository (effective-flow, `develop`), based on the investigation report above.

**Original outcome:**

- The release workflow run's time from its start to the `Release Please` step drops from about 10–17 min to roughly the CI duration plus about 1–2 min. This is a goal, not a completion gate.
- `release`, and with it `Release Please`, starts only when `ci-gate` succeeded, which requires the `Format, test and build` result for the run's own `GITHUB_SHA` to be `success`. This is stronger than the release job's own unit-test step was. `Format, test and build` also needs `Build checks` (`ci.yml:114`, `:127-142`), so the release now also blocks on the report-mode `Behavioural eval evidence` verdict (`ci.yml:90-110`). That is consistent with `docs/adr/pragmatic-test-release-policy.md:68`. release-please itself acts on `develop` HEAD through the API, as it does today.

**Last evaluated attempt:** none.

**No-progress count:** 0

**Cumulative approach:** replace the release job's own unit-test step with a fail-closed `ci-gate` job, needed by `release`, that waits on CI's gate job for the same SHA.

**Continuation decision:** none.

## Architecture decisions

- **CI is identified by workflow file, event, branch and SHA, not by check name.**
  - The script lists runs via the Actions REST API for the workflow file `ci.yml`, filtered by `head_sha = GITHUB_SHA`, `event = push` and `branch = develop`.
  - The filters are re-checked client-side, because GitHub silently ignores an unknown or misspelled query parameter (`headsha=` returned 1894 unrelated runs). `decide()` drops every run whose `head_sha`, `event`, `head_branch` or `path` (`.github/workflows/ci.yml`) does not match, and every job whose `run_id` is not the selected run's, before choosing.
  - Check runs named `Format, test and build` from another app or workflow can therefore never satisfy the gate.
  - If several matching runs exist (for example after re-pushing the same SHA), the newest by `created_at`, then by `id`, decides.
- **The decision reads the jobs of the run's current attempt explicitly.**
  - The script reads `run_attempt` from the selected run and lists that attempt's jobs: `GET /repos/{repository}/actions/runs/{id}/attempts/{run_attempt}/jobs`. From that list it takes the jobs named exactly `Format, test and build` and uses only the one whose `run_attempt` equals the run's `run_attempt`. Two or more such entries are a `failure` (ambiguous). An entry of the same name from an earlier attempt is never chosen while the current attempt has its own.
  - **No gate job listed yet is the normal state while CI runs.** GitHub creates the gate's job record only once its `needs` finish. A "Re-run failed jobs" attempt lists every job of the run, including the ones it did not re-run, copied with the new `run_attempt` and their old result. This was observed on run 46127644308, attempt 2: 7 jobs, all with `run_attempt: 2`. So a gate that a partial re-run did not repeat still appears in the current attempt. A completed run whose current attempt lists no gate job is therefore a `failure` ("gate job not found"), and no earlier attempt is ever read.
  - `filter=latest` is deliberately not used. It selects jobs by `completed_at`, so while a "Re-run failed jobs" attempt is starting, it can still return the previous attempt's failed gate job.
  - The decision rests on the gate job alone, never on the whole run's status. `Manager compatibility` (`ci.yml:154-215`) is advisory, tracks moving upstream releases and has no `timeout-minutes`. Waiting for the whole run would let it stall the release.
- **The decision is a pure function in the core.** Given the run list and the attempt's job list, it returns exactly one of three states:
  - `pending`, with a reason:
    - no matching run yet;
    - the current attempt lists no gate job yet and the run is not completed;
    - gate job not completed.
  - `success`: only for a completed gate job of the current attempt with conclusion `success`.
  - `failure`, with a reason:
    - the current attempt of a completed run lists no gate job;
    - the current attempt lists more than one gate job;
    - or it names the gate conclusion: `failure`, `cancelled`, `skipped`, `timed_out`, `action_required`, `neutral`, `stale`, or anything unknown.
  - An unknown conclusion is a `failure`, never a `pending`.
- **Bounded waiting with two deadlines.**
  - Polling interval: 30 s.
  - Overall deadline: 30 min. Basis: over the last 30 develop push CI runs, the whole run took 4.3–15.1 min (median 6.3 min, measured to the run's last update, so an upper bound for the gate). 30 min is about twice the slowest observed run.
  - Shorter "no CI run found" deadline: 10 min. This covers a delayed run listing or a disabled or renamed CI workflow, without spending the full 30 min.
  - `workflow_dispatch` of `release.yml` is no case here. GitHub only dispatches workflows whose file exists on the default branch `main`, and `main` carries no `release.yml`. The trigger stays, because `validateWorkflowIsolation` pins the `on:` block (`src/scripts/protected-validation-protocol.mjs:877`).
  - On a deadline, the step exits non-zero and names the last observed state.
  - The step also carries `timeout-minutes: 35` as a hard backstop.
- **Transient API errors are retried within the deadline.** These count as `pending` for that poll:
  - a network error;
  - a per-request timeout: each request carries `AbortSignal.timeout(15 s)`, so a hung request cannot bypass the deadline;
  - HTTP 5xx and 429;
  - a 403 that is a rate limit, recognized by `x-ratelimit-remaining: 0` or a `retry-after` header.

  Before the next poll, the loop waits at least `retry-after`, or until `x-ratelimit-reset`, but never past the deadline.

  These fail immediately as configuration errors:
  - 401, 404, and any other 403: a missing permission or a renamed `ci.yml`;
  - malformed JSON;
  - a job list whose `total_count` exceeds the number of jobs returned (CI has 7 jobs, `per_page=100`).

- **I/O is injected, with no new dependency.**
  - The CLI uses Node 24's global `fetch` against `GITHUB_API_URL` (always set in Actions), with the repository from `GITHUB_REPOSITORY`, the SHA from `GITHUB_SHA` and the token from `GITHUB_TOKEN`.
  - The core receives the fetch function, a clock and a sleep function, so tests run without network or real waiting.
- **A separate least-privilege job `ci-gate`** (name `CI gate`), placed before `release` in `release.yml`:
  - Job-level `permissions`: exactly `actions: read` and `contents: read`. A job-level block replaces the workflow-level write scopes (`:8-11`) for this job only. The workflow-level block itself stays unchanged.
  - Steps:
    - checkout with the existing SHA pin and `persist-credentials: false` (this keeps the checkout/`persist-credentials` count of `test/workflow-contracts.test.mjs:4351-4354` equal);
    - `actions/setup-node` with the existing SHA pin and `node-version: 24`, without `cache: pnpm`, since no install is needed (the script is dependency-free);
    - the step `Wait for the CI gate` (`node scripts/await-ci-gate.mjs`, `timeout-minutes: 35`).
  - Job `timeout-minutes: 40`.
  - No `if:` and no `continue-on-error` on the job or its steps.
  - The step passes `GITHUB_TOKEN: ${{ github.token }}` under `env:`. It never uses a `with: token:` input; the test at `:4289` bans `token: ${{ github.token }}` file-wide.
  - `release` gains `needs: ci-gate` and keeps having no job-level `if:`. When `ci-gate` fails, `release` is skipped and the workflow run is red. With no release created, the delivery alarm (gated on `release_created`) correctly stays silent.
  - The `on:` block and the top-level keys stay byte-identical (`validateWorkflowIsolation`, `src/scripts/protected-validation-protocol.mjs:870-930`); only a job is added under `jobs:`.
- **The output is a single log line per state change.** The final line names the run URL, the attempt, the gate conclusion and the elapsed time, so a red release run explains itself.
- **The remaining release checks stay.** `Format check`, `Build distribution` and `Distribution and installation smoke tests` still run in the release job. They check the artifact that is actually delivered and take under 30 s.
- **Order.** The `release` job loses its `Unit tests` step (`release.yml:44-45`) and starts only after `ci-gate`. Its remaining steps (setup, format check, build, smoke, Release Please …) then run in about 1 min. Nothing runs in parallel with CI. This is deliberate: a red gate stops the release before any further work, and the added minute is small against the 10–17 min saved.

## Affected files

| File                                                                          | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/await-ci-gate-core.mjs` (new)                                        | Pure decision function over run and job lists; polling loop with injected fetch, clock and sleep; both deadlines; error classification; formatting of the status lines. Repository tooling only, never shipped.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `scripts/await-ci-gate.mjs` (new)                                             | Thin CLI: reads `GITHUB_API_URL`, `GITHUB_REPOSITORY`, `GITHUB_SHA` and `GITHUB_TOKEN`; wires `fetch`, `Date.now` and `setTimeout`; maps the result to exit code 0 (success) or 1 (failure, deadline, configuration error); fails with a usage message when a variable is missing.                                                                                                                                                                                                                                                                                                                                            |
| `test/await-ci-gate-core.test.mjs` (new)                                      | Unit tests of the core; see the validation plan.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `.github/workflows/release.yml`                                               | Add job `ci-gate` before `release` as in "Architecture decisions". Remove the `Unit tests` step (`:44-45`) from `release` and add `needs: ci-gate`. Reword the comment at `:305-306` ("failing unit tests" becomes "a red CI gate"). The workflow-level permissions (`:8-11`) and the `on:` block stay unchanged.                                                                                                                                                                                                                                                                                                             |
| `test/workflow-contracts.test.mjs`                                            | New contract test with job slices and a step slice (see Approach step 4). Existing release tests stay unchanged and must stay green.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `docs/developer-guide/release-and-installation.md`                            | Rewrite the release step list (`:40-64`) in the workflow's actual order: the `ci-gate` job waits for `Format, test and build` of the same commit; then `release` runs the format check, build, distribution smoke, Release Please, and so on. Today it wrongly lists Release Please before the smoke test. Reword `:179-182` accordingly. Make `:179-182` say that the release now waits on CI's gate, including its eval-evidence verdict, through `ci-gate`. Add a short paragraph on recovering a release run turned red by `ci-gate`, covering a red gate, a CI re-run turned green, and both deadlines (see edge cases). |
| `docs/plan/2026-11-25-speed-up-the-unit-test-suite-without-removing-tests.md` | Append a dated note "Superseded in part by `docs/plan/2026-11-28-let-the-release-workflow-wait-for-the-green-ci-gate-instead-of-rerunning-the.md`" next to its `release.yml` statements (`:28`, `:59`, `:204`, `:287`). Keep the original lines, because #752 was accepted against them.                                                                                                                                                                                                                                                                                                                                      |
| `scripts/shard-weights.json`                                                  | Optional: add a measured weight for the new test file. Without one it gets the 5 s default; the file runs in milliseconds, so balance is unaffected.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

## Implementation details

### Approach

1. **Core (`scripts/await-ci-gate-core.mjs`).**
   - Export a `decide(runs, jobs)` function implementing the three states of "Architecture decisions".
   - Export an `awaitGate({ fetch, now, sleep, repository, sha, apiUrl, token, intervalMs, deadlineMs, missingRunDeadlineMs, log })` loop. Per poll:
     1. List the runs (`GET /repos/{repository}/actions/workflows/ci.yml/runs?head_sha=…&event=push&branch=develop&per_page=20`).
     2. Select the newest run.
     3. List the jobs of its current attempt (`GET /repos/{repository}/actions/runs/{id}/attempts/{run_attempt}/jobs?per_page=100`).
     4. Decide.
   - Return `{ ok, state, reason, runUrl, attempt, elapsedMs }`.
   - Send the token as a bearer credential in the authorization header, plus `Accept: application/vnd.github+json` and `X-GitHub-Api-Version: 2022-11-28`.
   - Give every request `AbortSignal.timeout(15 s)`.
   - The token never appears in a log line or an error message.
   - No pagination: a job list with `total_count` above the returned count fails closed.
2. **CLI (`scripts/await-ci-gate.mjs`).** Header comment in the style of `scripts/shard-tests.mjs:1-5`: what it does, repository tooling only, logic lives in the core. Validate the four environment variables (`GITHUB_API_URL`, `GITHUB_REPOSITORY`, `GITHUB_SHA`, `GITHUB_TOKEN`); there are no defaults, and a missing one exits 1 with a usage line and makes no API call.
3. **`release.yml`.**
   - Add `ci-gate`, remove `Unit tests` from `release`, and add `needs: ci-gate`, as in Affected files.
   - Update the comment at `:305-306`.
   - Reuse the exact SHA pins and `# v…` comments of the existing checkout and setup-node steps, so the pin test (`:12799`) holds. Set `persist-credentials: false` on the new checkout (`:4351-4354`).
   - Keep the job and step names `Release Please` literal (`:4059`, `:4277`).
4. **Contract test (`test/workflow-contracts.test.mjs`).**
   - Slices:
     - job- and workflow-level assertions use `parseWorkflowYaml(release)` (`src/scripts/conflict-validation-core.mjs`), as the CI gate test already does (`test/workflow-contracts.test.mjs:12558`, `:12572-12647`). It parses the current `release.yml`, so `needs`, the exact `permissions` maps and missing `if` or `continue-on-error` keys are asserted structurally;
     - text scans only for the file-wide unit-suite ban.
   - Invariant comment: "the release must never reach Release Please without CI's gate for the same SHA". It asserts:
   - Job `ci-gate` exists, with job-level `permissions` of exactly `actions: read` and `contents: read`, and with `timeout-minutes`.
   - Its step `Wait for the CI gate` runs exactly `node scripts/await-ci-gate.mjs`, carries `timeout-minutes:`, and passes `GITHUB_TOKEN: ${{ github.token }}` under `env:`.
   - Neither the job nor any of its steps has `if:` or `continue-on-error`.
   - Job `release` declares `needs: ci-gate` and has no job-level `if:`.
   - `release.yml` runs no unit suite. Scanning the whole file, including block-scalar `run: |` bodies, every `pnpm (run )?test\S*` occurrence is exactly `test:distribution`, and `node --test` and `shard-tests` do not occur.
   - The workflow-level permissions are unchanged: `contents: write`, `issues: write` and `pull-requests: write`, with no `actions:` scope.
   - The literal `'Format, test and build'` in `scripts/await-ci-gate-core.mjs` equals the job name the existing test at `:12530` pins in `ci.yml`, so a rename of the CI gate breaks a test instead of silently stalling the release for 30 min.
5. **Docs.** Update `release-and-installation.md` as listed. Amend the 2026-11-25 plan as listed.
6. **Local checks**, in CI's order (AGENTS.md): `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
7. **Live verification after merge** on the next develop push. Record from the release run:
   - the log line of the wait step (run URL, attempt, conclusion);
   - the `ci-gate` duration and the time to `Release Please`;
   - for comparison, the CI run's `Format, test and build` completion time.
   - Put the numbers in the PR or a follow-up comment.

### Component structure

Not relevant: no UI.

### State management

Not relevant beyond the polling loop described above; no persistent state.

### API integration

GitHub REST API v3, two read-only endpoints (workflow runs by workflow file, and the jobs of one run attempt via `GET /actions/runs/{id}/attempts/{n}/jobs`; `filter=latest` is deliberately not used), authenticated with the `ci-gate` job's `GITHUB_TOKEN` (`actions: read`, `contents: read`). No new dependency.

### Styling approach

Not relevant.

### Accessibility

Not relevant.

### Edge cases

- **CI not yet listed right after the push:** `pending` until the 10 min "no run" deadline. Then fail, naming the SHA and the filter.
- **CI red:** `ci-gate` fails and `release` is skipped, so `Release Please` does not run. No tag, release or delivery happens, and the `Report a failed delivery` alarm stays silent, because it is gated on `release_created`.
- **CI red, then green after "Re-run failed jobs":** the already finished release run stays red. Recovery, documented in `release-and-installation.md`, has two paths:
  - **Standard:** re-run that release run ("Re-run failed jobs" re-runs `ci-gate` and the skipped `release`); the new wait sees the current green attempt. Do this before anything else is merged into `develop`, and only for the newest develop release run. `release` builds `dist/` from its own `GITHUB_SHA`, while release-please acts on `develop` HEAD. Re-running an older run after HEAD has moved, or letting a later push create the release, can pack and deliver a different commit's content under the new tag, and nothing compares the archive with the tag.
  - **Only when no release PR is pending:** wait for the next push to `develop`. A red run on an ordinary commit creates no release, so nothing is lost.
- **CI is re-run while the release is still waiting:** `run_attempt` is re-read on every poll, and only the current attempt's gate job counts.
- **Release PR merge:** the merge commit is a push to `develop`, so CI runs on it, and the release waits for that run before `Release Please` creates the tag. The release becomes about 6–8 min faster than today, not slower.
- **Several push runs for the same SHA:** the newest decides.
- **Partial CI re-run that does not re-run the gate:** the current attempt lists the copied gate job with its old result, and that result decides.
- **Gate job missing from a completed run** (for example, renamed in `ci.yml`): `failure` with "gate job not found". The contract test guards against a rename.
- **API rate limit or outage:** retried within the 30 min deadline, then a failure naming the last error.
- **`[skip ci]` in the commit message:** GitHub skips both push workflows. Nothing changes.

## Acceptance criteria

- [ ] `release.yml` contains no unit-test run. It has a job `ci-gate` with permissions `actions: read` and `contents: read` only, whose step `Wait for the CI gate` runs `node scripts/await-ci-gate.mjs` with `timeout-minutes` and no `if:` or `continue-on-error`. The job `release` declares `needs: ci-gate`.
- [ ] `decide()` returns `success` only for a completed `Format, test and build` job with conclusion `success` of the current attempt in the newest run that passes the client-side `head_sha`, `event`, `head_branch` and `path` checks.
  - Every other completed conclusion, including an unknown one, returns `failure`.
  - So does a completed run whose current attempt lists no gate job, and so do two current-attempt gate entries.
  - A run for another SHA, event, branch or workflow path is ignored even if the API returns it.
  - An earlier attempt's gate job is ignored while the current attempt lists one.
  - A completed gate job decides by its own conclusion, even while other jobs of the run (such as `Manager compatibility`) are still running.
  - Every other incomplete state returns `pending`.

  The unit tests cover each case.

- [ ] `awaitGate()` behaves as follows:
  - it returns success as soon as `decide()` says so;
  - it fails after the 10 min no-run deadline and after the 30 min overall deadline;
  - it fails immediately on 401, 404, a non-rate-limit 403, malformed JSON, and a truncated job list;
  - it retries on network errors, request timeouts, 5xx, 429 and a rate-limit 403, honouring `retry-after` and `x-ratelimit-reset` up to the deadline.

  The unit tests prove each case with a fake clock, fake sleep and fake fetch. No real time passes, and no test asserts wall-clock duration.

- [ ] No log line or error message of the script contains the token. A unit test with a sentinel token asserts this.
- [ ] The CLI started with a missing variable exits 1 with its usage line and makes no API call. A test spawns `scripts/await-ci-gate.mjs` with an empty environment; no network is used.
- [ ] The new contract test in `test/workflow-contracts.test.mjs` passes, and every existing release and workflow test passes unchanged.
- [ ] `ci.yml` is byte-identical to `origin/develop` before the change.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass locally.
- [ ] The documentation matches the change:
  - `release-and-installation.md`: the step list is in the actual order, `:179-182` is reworded, `:179-182` names the eval-evidence dependency through `ci-gate`, and the recovery paragraph covers a red gate, a CI re-run turned green, both deadlines, and the rule to re-run only the newest release run before further merges.
  - The `release.yml:305-306` comment is reworded.
  - The 2026-11-25 plan carries the dated "Superseded in part" note.
- [ ] The first release run after the merge shows the `ci-gate` success line with the CI run URL. The `Release Please` step of `release` starts no later than 3 min after CI's `Format, test and build` completed, with the queue time of `ci-gate` and of `release` recorded separately. A miss caused only by runner queueing is recorded and does not fail acceptance. The median runtime goal is not part of acceptance.

## Validation plan

- Unit tests `test/await-ci-gate-core.test.mjs` cover:
  - all `decide()` states, including:
    - an earlier-attempt gate job next to a still-running current attempt;
    - a completed green gate while `Manager compatibility` still runs, which is `success`;
    - a completed partial re-run whose current attempt lists the copied green gate, which is `success`;
    - a completed run whose current attempt lists no gate, which is `failure`;
    - a green run for another SHA in the API response, which is `pending` and ends in the no-run deadline, never `success`;
    - an earlier failed gate entry listed next to the current attempt's queued gate entry, which is `pending`;
    - two current-attempt gate entries, which is `failure`;
  - the selection of the newest run, and of the current attempt via the `attempts/{run_attempt}/jobs` request URL;
  - the exact request URLs and headers;
  - both deadlines;
  - error classification (rate-limit 403 against permission 403, request timeout, truncated job list) and token redaction;
  - the CLI's fail-fast exit on a missing variable.
- Contract test in `test/workflow-contracts.test.mjs`, as in Approach step 4.
- Local full sequence: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- After the merge, observe and record the next release run on `develop` (Approach step 7).

## Assumptions and open points

- **API filter (verified in the gap analysis):**
  - The `head_sha`, `event=push` and `branch=develop` filters return exactly one run per SHA (runs 46199669677 and 46196893254).
  - `filter=latest` would pick jobs by `completed_at`, which is why the plan uses the attempt endpoint.
  - A partial re-run attempt lists every job of the run with the new `run_attempt` (run 46127644308, attempt 2, checked in the deep review), and the gate's record appears only after its `needs` finish. If GitHub changes this, the release goes red and recovers like any other red gate, which keeps the rule fail-closed.
- **Runner time (assumption):** the waiting runner idles about 6–7 min per develop push. That is cheaper than the 10–17 min of the removed suite run.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    0 |
| Testability     |        0 |         0 |    2 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    0 |

### Findings

Deep interactive plan review (2026-11-29, plan-review). All findings were directly incorporable; none needed a new decision.

- **Error cases, Important:** the carried-over-gate rule needed earlier attempts that the planned fetch never reads. The API also shows the rule is unnecessary: a partial re-run attempt lists every job with the new `run_attempt`. The rule and its `Manager compatibility` limitation were removed. A completed run whose current attempt lists no gate is now a `failure`.
- **Security, Important:** the run selection trusted the server-side query filters, and GitHub silently ignores a misspelled parameter. `decide()` now re-checks `head_sha`, `event`, `head_branch`, `path` and each job's `run_id` client-side, with a unit case for a foreign green run.
- **Error cases, Important:** the documented "next push" recovery could deliver a later commit's content under the new tag. The recovery now re-runs only the newest release run before further merges, and allows "next push" only when no release PR is pending.
- **Scope, Note:** the gate is stronger than the old unit-test step, because it also requires the eval-evidence verdict through `Build checks`. The outcome and the docs rewrite now say so.
- **Testability, Notes:**
  - the contract test now uses `parseWorkflowYaml` for job- and workflow-level assertions;
  - the CLI's fail-fast exit on a missing variable now has a test and an acceptance item.

### Review history (2026-11-28, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    4 |
| Testability     |        0 |         1 |    2 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    3 |

#### Findings

All findings are incorporated. Two judgments ran in this pass: the internal review, and a full re-review after the batch answers (separate `ci-gate` job, immediate red on a failed gate) changed the security-relevant job design.

- **Architecture, Important:** the API section still named `filter=latest`, which the decisions reject. It now names the attempt-scoped jobs endpoint.
- **Error cases, Important:** an acceptance criterion made a completed gate wait for the whole run, `Manager compatibility` included. A completed gate now decides on its own conclusion, with a unit case.
- **Error cases, Important:** there was no rule for several same-named gate entries in one attempt's job list. Only the entry whose `run_attempt` matches the run counts; two matching entries are a `failure`. Unit cases added.
- **Testability, Important:** the contract test was described as step-scoped although most of its assertions are job- or workflow-level. It now names job slices, a step slice and the top-level permissions block, and anchors the job-level `if:` check.
- **Error cases, Notes:**
  - a partial CI re-run that did not re-run the gate now has the carried-over-gate rule, with its `Manager compatibility` limitation recorded;
  - the recovery paragraph now covers both deadlines;
  - the 30 min deadline now cites its measured basis.
- **Testability, Notes:**
  - the unit-suite ban now also catches `test:shard` and block-scalar `run:` bodies;
  - the live criterion separates runner queue time from design faults and excludes the median goal from acceptance.
- **Scope, Note:** an acceptance item now covers the docs, the comment and the amendment to the earlier plan.
- **Maintainability, Notes:**
  - `GITHUB_API_URL` no longer claims a default that its validation made unreachable;
  - leftover in-job wording in Outcome, Cumulative approach and Edge cases now describes the `ci-gate` job;
  - the `success` definition now includes the carried-over gate.

## Open points

- No open points.

## Build completion

**Date:** 2026-11-29
**Workflow:** effective-flow build (via effective-flow apply), continued on the plan pull request's branch

### Requirement

Implemented as planned: the release workflow no longer runs the unit suite. A new least-privilege job `ci-gate` waits for the same commit's CI job `Format, test and build`, and `release` runs only after `ci-gate` succeeded.

### Architecture decisions

As planned, with these refinements:

- `decide(runs, jobs, sha)` takes the SHA as a third argument for the client-side `head_sha` re-check.
- The CLI also validates formats: the SHA must be 40 lowercase hex characters, the repository `owner/name`, and the API URL http or https. A malformed value fails like a missing one, with no API call.
- An API outage before any successful poll, or after a "no run" poll, is bounded only by the 30 min deadline. Only a successful "no run" poll advances the 10 min no-run deadline.
- A 403 whose JSON `message` matches `/rate limit/i` is treated as a secondary rate limit: it is retried with a wait of at least 60 s, capped at the deadline. Every other 403 still fails at once.
- A configuration-error line includes GitHub's `message`, cut to 200 characters with the token redacted.

### Affected files

- `.github/workflows/release.yml`: new job `ci-gate`; the `Unit tests` step is removed from `release`, which gained `needs: ci-gate`; one comment reworded.
- `scripts/await-ci-gate-core.mjs`, `scripts/await-ci-gate.mjs`: new.
- `test/await-ci-gate-core.test.mjs`: new, including the CLI fail-fast test.
- `test/workflow-contracts.test.mjs`: new contract test "the release waits for the CI gate of the same commit instead of running the unit suite".
- `docs/developer-guide/release-and-installation.md`: step list in actual order, evidence paragraph, recovery section.
- `docs/plan/2026-11-25-speed-up-the-unit-test-suite-without-removing-tests.md`: dated "superseded in part" notes.
- `.github/workflows/ci.yml` and `scripts/shard-weights.json` are unchanged.

### Implementation details

One implementation packet, run at the Quality profile (pilot baseline; excluded from Fast because the change touches workflow permissions). Then a documentation sync gate, a test-coverage pass that added six edge-case tests, and one review-incorporation pass for five review findings.

### Test results

- Full run at the Phase 5 tree, through `t3-project` in the delivery worktree: `pnpm agent:check` passed; `pnpm test` ran 7357 tests (7272 pass, 0 fail, 85 skipped, 912 s); `node build.mjs` and `pnpm test:distribution` passed.
- After the review incorporation, a targeted final validation: `pnpm agent:check` passed; 950 tests across `test/await-ci-gate-core.test.mjs`, `test/workflow-contracts.test.mjs`, `test/conflict-validation.test.mjs`, `test/protected-validation-operator.test.mjs` and `test/shard-tests.test.mjs` passed; `node build.mjs` and `pnpm test:distribution` passed. `ci.yml` is byte-identical to `origin/develop`.
- Not yet observed: the first release run after the merge (acceptance criterion "live release run").

### Review result

Two reviewers: the Node.js reviewer and a generic product reviewer for the CI path. Neither found anything Critical or Important.

- Five notes were incorporated: an outage after a "no run" poll, a header-less secondary rate-limit 403, a test for a `run_attempt` change between polls, and two corrections to the recovery documentation.
- Four notes were deliberately not incorporated:
  - **The `develop` HEAD race.** release-please acts on `develop` HEAD, not on the gated SHA. The race is pre-existing, the plan accepts it, and the window is now smaller.
  - **A stale comment on the action pins** in `release.yml`. It is pre-existing and outside this plan.
  - **A header-less 429 waits only 30 s, not 60 s.** It is bounded and fails closed.
  - **The plan's 403 classification text** is superseded by this section.

## Review findings

**Date:** 2026-11-29
**Reviewer:** effective-flow-nodejs-reviewer, effective-flow-generic-product-reviewer (CI path)

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     5 |
| Open / Not implemented |     0 |
