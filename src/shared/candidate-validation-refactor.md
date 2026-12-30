## Candidate validation in refactor

This fragment holds what only `{{SKILL:refactor}}` adds to `candidate-validation`; its
`<base>`, detection and call rules apply here. Each call is exactly one such command, with `<skill-root>` and every JSON value spelled out literally: no shell variable, no pipe, no trailing command, no compound command, and every `'` inside the JSON, untrusted text included, spelled as `'\''`.

### Decision before the baseline

`{{SKILL:refactor}}` decides in Phase 2, before its baseline wave, when no diff baseline exists yet.
For condition 7, `git -C <EXECUTION_ROOT> status --porcelain --untracked-files=all` must print
nothing, and "Integrity" runs with `tree` the output of
`git -C <EXECUTION_ROOT> rev-parse 'HEAD^{tree}'` and without `objectDirectory`. Phase 5 uses the
ordinary form on its render.

### Baseline from base-branch CI

1. The evidence commit is the newest base commit the baseline contains:
   `git -C <EXECUTION_ROOT> merge-base origin/<base> HEAD`.
2. `git -C <EXECUTION_ROOT> diff --name-only --no-renames <evidence commit> HEAD` prints nothing, or
   only the run's own plan file.
3. `node <skill-root>/scripts/remote-tracker.mjs commit-checks-read <<< '{"cwd":"<RUNTIME_STATE_ROOT>","commitSha":"<evidence commit>"}'`
   returns `data.result.availability` `available`.
4. `node <skill-root>/scripts/conflict-validation.mjs ci-evidence-match <<< '{"detection":<detection>,"headSha":"<evidence commit>","checks":<data.result.checks of step 3>,"event":"push"}'`
   returns `data.evidence` `true`.

Anything else, a missing, running, failed or ambiguous run included, makes baseline and Phase 5
`full`. Never wait for CI here. Keep the evidence commit and the baseline commit (`HEAD`) with the
mode record.

### Phases 2, 5 and 6

- **Phase 2:** only the validator of site `refactor/baseline-checks` starts, with `Validation scope: candidate-quick`, the
  excluded commands and `Affected tests: none`. It runs every established check except the excluded
  commands, and its results are the local baseline. A suite that cannot be separated switches
  baseline and Phase 5 to `full`; before Phase 5 that switch reserves no slot.
- **Phase 5:** the validator gets the same lines. The test-writer gets the path
  list and `Validation scope: candidate-affected` with the excluded commands; in a later Phase 5 it
  also runs the regressing tests by identity. After a switch to `full` it runs all existing tests
  once instead.
- **Phase 6:** compare the other checks with the local baseline and the tests with the CI baseline.
  Under `quick` the excluded suite is no required check for the Phase 2 stop, for the block on an
  unrepeatable check or for the pilot record's `completionStatus`.
- **Summary:** state that no regression was found in the affected tests and
  `full suite not run locally; left to pull request CI`. Never confirm unchanged behavior without
  that limit.

### Base attribution

A test that fails in Phase 5 under a CI baseline, also after a switch to `full`, is no regression
yet. Classify it once, before anything reaches an implementer:

1. It is `new` without a baseline run when this run changed its file, or when its file or identity
   does not exist at the baseline commit.
2. Otherwise wait until the Phase 5 workers have ended, then create one `base-validation` worktree at
   the baseline commit with its lifecycle record per `worktree-lifecycle`, at the `worktreePath` of
   `worktree path-resolve` for that purpose, with `worktree-conflict-stop` before its
   `worktree path-prepare`. The test-writer of site `refactor/base-attribution` runs there with the
   line `Baseline attribution run: <identities>` naming only these tests and the current
   `Capacity wait:` line. It returns `pre-existing`, `new` or `unknown` per test.
3. On every exit path except waiting for capacity, restore the worktree to its `creationOid`, remove
   the generated paths the worker reported and withdraw it, as `worktree-lifecycle` states for
   `base-validation`.
4. A pause for capacity keeps the worktree and its `base-validation` record, and retains that record's
   identity, the pending test identities and the baseline commit in the wisdom file. On resume, verify
   the retained worktree against them and reuse it for attribution that is still needed; otherwise
   restore and withdraw it as step 3 says. Never create a second one.

`new` is a regression. `pre-existing` is an unchanged failure: no regression, reported as
unsuccessful, and mapped as `baseline-failure` only where the diff baseline's `baselineTree` is the
baseline commit's tree. `unknown` stops the workflow with a report, handled as Phase 6's required
check that could not be repeated.

```lazy-include
worktree-conflict-stop
when: the `base-validation` worktree's `worktree path-resolve` returned a `source` other than `environment` and a `worktreePath` that a loaded system, `CLAUDE.md`, `AGENTS.md` or host instruction forbids, and its `worktree path-prepare` has not run
```
