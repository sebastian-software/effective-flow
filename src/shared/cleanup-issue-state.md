## Issue state in cleanup

The issue mirror of published plans is an eighth class: labels, status comments and the close that a
failed write, an approval change, a merge without its gate run or a discarded plan left out of date.
Cleanup is its reconciler and the only writer of a discard. It never edits a plan.

```lazy-include
issue-state-sync
when: the Phase 1 issue-state inventory is about to run
```

- **Inventory (Phase 1 step 4):** call
  `node <skill-root>/scripts/issue-state-sync.mjs discover <<< '{"cwd":"<RUNTIME_STATE_ROOT>","runtimeRoot":"<RUNTIME_STATE_ROOT>","planDir":"<plan.dir>","baseBranch":"<target branch>"}'`.
  It lists, read-only, every issue with a linked open plan, the runner's own unsettled status record
  or a plan delivered by a merge on the target after the stored mark as `groups`, each a ready
  `baseBranch` and `entries` (a delivery entry carries its `merged` event, `deliveries` its commit).
  `skipped` (hidden mode, no tracker) ends this class silently; a `blocker` leaves it unchecked, never
  empty, and is reported. With `truncated`, repeat the call with each returned non-null `"cursor"` and
  `"deliveryCursor"` until it is `false`; where a later call fails, report that the issues after that
  cursor stay unchecked, and advance nothing. Report every page's `failures`; they stay for the next
  run, an issue-tied one as a stored entry revisited each run, an `issue-not-found` one (deleted on
  GitHub) never. An issue with plans for several target branches is in several groups. Report `unreadable` and
  `ignoredPullRequests`. A blocked guarded forge squash with approved deltas keeps the affected issue available for
  reconciliation across cursor advancement even if its plan already appears implemented. An
  unreadable attempt store blocks discovery and advancement. Linked worktrees with the same
  verified runtime root share the store. Then run `plan` once per group, on an external target with each entry's
  `external` object.
- **Dry run (Phase 4 step 7):** per issue its plan states and the writes of `plan` by operation and
  label, or its external instructions: a close with its pull request, and a discarded plan, named as
  such. Issues without writes are only counted; every `blocked` result and `reports` entry is listed.
- **Confirmation (Phase 5):** ask once for all listed issues. A non-interactive run asks nothing: it
  lists the same dry run and then applies it, because these writes repeat what the published plans
  and merges already state. Nothing else in cleanup runs unconfirmed.

```ask
when: the dry run lists at least one issue-state write and the run is interactive
header: Issue state
question: Bring the issues listed in the dry run in line with their published plans?
options:
  - label: Apply all listed
    description: Update the owned labels and status comments, and close the issues listed as delivered
  - label: Keep all
    description: Write to no issue; each difference stays for a later run
```

- **Execution (Phase 5):** run `apply` per group with exactly the listed entries. It reads every fact
  again, so it can write less than listed. A matching guarded squash must be verified before an
  archive can change issue state, including on an issue-only entry.
- **Advance (Phase 5, after `apply`, never after "Keep all"):** a final page that succeeded while the
  dry run lists no issue-state write counts as applied. Call `advance` with the same `cwd`,
  `runtimeRoot`, `planDir` and `baseBranch`, the final page's `advance` values (`through`, `from`,
  `scannedAt`), every page's `hold`, `unsettled` and `deliveries`, and as `results` each discovered
  entry's last result: its `apply` result where `apply` ran for it, else its `plan` result; on an
  external tracker add `confirmed: true` to each `instructions` result confirmed carried out.
  Report a `blocker` (`mark-changed`: another run moved the mark); the next run then scans from the
  stored mark again.
- **Report (Phase 6):** issues written with what changed, issues closed, plans mirrored as discarded,
  and every failed, blocked, kept or skipped one with its reason.
