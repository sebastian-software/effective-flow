## Autopilot hidden mode

Hidden mode (`config-migration-edge-cases`, "Hidden mode") pins the tracker to `local` and keeps
plans untracked below `<RUNTIME_STATE_ROOT>/<plan.dir>/`, where the main checkout holds the only
copy. Autopilot therefore takes only a plan source here. Hand that section's no-trace rule on with
every delegation that commits or opens a pull request, and keep no second copy of it. The decision
record stays local: the ledger `.effective-flow/autopilot/<run-id>/run.json` holds every decision
and blocker from `run-init` on and is the authoritative record. The appendix file exists only after
a `rendered` `pr-appendix` call, and a later content-changing write such as `delivery-record`
withdraws its digest. Neither reaches the
forge.

**Load on demand:** Read `shared/plan-archival.md`, when `delivery-confirm` recorded the verified pushed head and the deferred archival below starts.

### Preflight

- **Stage A** runs with `RUNTIME_STATE_ROOT` as the `cwd` of `plan-reference-resolve`, the root
  that holds the hidden `<plan.dir>`. Only `plan` continues. Every other result (`issue-reference`,
  `ambiguous`, `none`, `review-report`) is one usage stop before `run-init`: hidden mode supports
  only plan files below `<plan.dir>/` (named with its project-relative path), and the usage form
  is `effective-flow autopilot <plan-file>`. A plan file outside that directory, such as one left at the
  standard `docs/plan/`, gets the same stop, as do `--plan-pr <N>` and a pull-request URL. The
  stop creates no run, claim or ledger.
- **Step 7** checks the plan below `RUNTIME_STATE_ROOT`, and `run-init` receives its
  repository-relative `planPath` `<plan.dir>/<file>.md`.

Every later plan-reading call uses `RUNTIME_STATE_ROOT` as its root, as its call site names, so a
run started from a linked worktree still finds the plan.

### Delivery

- **Implementation.** The implementing workflow reads the plan in place under the hidden arm of
  `scored-decisions` "Plan carry-over", skips the hidden archival at handback and reports the plan
  as pending archival.
- **Appendix.** Make the `pr-appendix` call as in standard mode; `withheld` and `blocked` still end
  the run before any push. A `rendered` digest is handed to no `pr` call: autopilot never passes
  `Appendix:` or `Keep draft:`, and "Before `pr`" in `scored-decisions` drops the plan-path source
  reference.
- **Delivery base.** Its ceiling is `full` (`autopilot-delivery-conflict` step 6).
- **Delivery evidence.** At the pre-delivery gate call `pending-record` under "Hidden delivery"
  with the approved plan and then attach the final verified PR candidate with the returned key.
  A record failure stops the push. Call `pending-bind` with the resulting verified PR number
  before deferred archival. A failed bind preserves the unbound attempt for recovery.
- **Deferred archival.** Only after `delivery-confirm` recorded the verified pushed head, run the
  "Hidden arm" of `plan-archival` yourself with `RUNTIME_STATE_ROOT`, `plan.dir`, the plan's
  repository-relative path and its language: mark implemented, then the no-clobber move. A plan
  whose path is gone while its archive path holds it marked implemented is already archived; skip
  the arm. Then make the literal `autopilot.mjs delivery-record` call with
  `{cwd, runId, archivePath}`, `archivePath` the repository-relative `<plan.dir>/archive/<file>.md`
  even when the arm reports an absolute path. Any stop of the arm changes nothing further and gets
  `{cwd, runId, unarchived: true}` instead. Because `delivery-record` replaces the confirmed head,
  repeat the literal `autopilot.mjs delivery-confirm` call with the same `headOid` right after it.
  A failure of the archival, `delivery-record` or that repeated call is reported, leaves the plan
  as it stands (open, unarchived or marked) and still closes with `pull-request` and its number,
  never with the local blocker close. Without a verified push none of these steps runs, and the
  plan stays open at its path, so a rerun is a fresh run.

### Local blocker close

This close replaces "Plan source: plan-only draft pull request" of `autopilot-blockers`; a hidden
plan never reaches the forge. The worktree location conflict and the public security blocker keep
their own endings, and the appendix-only update needs an issue source, so it cannot occur here.

1. Make the literal `autopilot.mjs pr-appendix` call with `{cwd, runId}` once, for a readable local
   record. Its outcome, `blocked` included, does not change the close.
2. Create no worktree and no branch, commit and push nothing, and call neither
   `effective-flow commit` nor `effective-flow pr`.
3. Close with `outcome: "no-pull-request"`. The blockers stay in the ledger and the report.

### Report lines

- the ledger path as the authoritative decision record, the appendix file path only while the
  ledger still holds the digest of its last `rendered` call (`delivery-record` withdraws it), and
  one line saying the record was deliberately not published;
- without a pull request after the local close, the reason "blocker closed locally (hidden mode)";
- the archival state: archived after the push with its archive path, still open (no verified
  push), open and unarchived because the hidden arm stopped, or marked implemented but not moved
  (a stop after the mark, such as a collision at the move); the last two the user archives by hand
  instead of rerunning the run;
- the delivery-base mode as `full (hidden mode)` whenever the attempt ran;
- the `plan-copy-restore` result `not-applicable` (`untracked`) without a "kept" warning.
