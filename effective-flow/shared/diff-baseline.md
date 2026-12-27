## Portable worker delegation

Names matching `effective-flow-<worker>` in this instruction identify bundled worker contracts, not installed custom-agent roles. Only the workflow/tool orchestrator starts workers or analysis fan-out. When a worker is selected, read only its matching `workers/effective-flow-<worker>.md` file, then delegate through the host harness's built-in general-purpose subagent mechanism when permitted and available or the eligible T3 transport in shared/t3-delegation-transport.md, subject to the delegation mandate and any route already fixed by the caller. Use zero inherited turns when supported, otherwise the smallest supported history. Use that contract as the worker instructions and add a compact, self-contained handoff containing the objective, relevant artifact paths, anchors, scoped paths and ownership, execution and runtime-state roots when writes are allowed, resolved language, authority and write limits, and completion protocol. The worker is a leaf executor: it starts no child and returns missing essential context to the orchestrator. Do not request a custom role by the contract name. If neither route is available, stop with a clear explanation; a single spawn the host refuses at run time is a declined delegation and follows the site's existing handling. Never claim that an undiscoverable worker ran.

## Diff baseline

The diff baseline snapshots the working tree before this run's first implementation write, so
every step that acts on "the files this run changed" uses one computed delta instead of an
estimate. It is distinct from `effective-flow refactor`'s Phase 2 behavior baseline of check results.

**Load on demand:** Read `shared/runtime-state-safety.md`, when a diff-baseline capture, render, or discard below `.effective-flow/runs/` is imminent.

**Load on demand:** Read `shared/effective-flow-dir-migration.md`, when a diff-baseline capture, render, or discard below `.effective-flow/runs/` is imminent.

Use the shipped helper as `node <skill-root>/scripts/diff-baseline.mjs <operation>` with the
operation `capture`, `render`, or `discard`. Send exactly one JSON object on standard input and
accept only its single JSON envelope on standard output; an envelope with `ok: false` or a
non-zero exit stops the step and is reported with its error code. The helper owns run-directory
allocation, the ignore and symlink guards, the private snapshot index and object store, and atomic
file replacement. Never reproduce those writes by hand. Its fourth operation, `compare`, belongs to
`effective-flow review` and is defined in `review-scope`.

### Capture

Capture exactly once, after the execution-location receipt is verified and any owned setup ran,
and before the first implementation write; the owning tool names the step. Every delivery mode
captures the same way: run-created or reused worktree, in-place with or without delivery, and
detached. Input:

```json
{
  "cwd": "<verified RUNTIME_STATE_ROOT>",
  "executionRoot": "<verified EXECUTION_ROOT>",
  "sessionId": "<SESSION_ID>",
  "repositoryIdentity": "<verified repository identity>"
}
```

The helper allocates `<RUNTIME_STATE_ROOT>/.effective-flow/runs/<RUN_ID>/diff-baseline/`
exclusively (a same-second collision gets a `-2`, `-3`, … suffix) and refuses before any write
when `.effective-flow/` is tracked, not ignored, or reached through a symlink; an unreadable
untracked file fails the capture closed, naming its path. Retain the returned `runId`, `dir`,
`baselineHead`, and `baselineTree` for the rest of the run and use only these values afterwards,
never a reconstructed path.

### Render

Render whenever a step needs the run's changed files: the owning tool names each point, and every
correction, incorporation, or current-scope correction pass is followed by a fresh render before
the next consumer. Input: `cwd`, `executionRoot`, `dir`, and `baselineTree` as retained, plus
`scope` when "Path scope" below applies. The helper atomically replaces `diff.patch` and
`paths.json` in `dir` and returns `diffPath`, `pathsPath`, `currentTree`, and `entries`
(`status`, `path`, and `oldPath` for a rename). Every render records its `currentTree` in `dir`.

**Delta render.** Where the owning tool asks for the change since an earlier render, pass
`sinceTree` with that render's `currentTree`, directly after a cumulative render with no write in
between. The helper accepts only a tree an earlier render of the same `dir` recorded, otherwise
`INVALID_INPUT`. It applies `scope` exactly as the cumulative render does, writes `delta.patch` and
`delta-paths.json` in `dir`, and returns `deltaDiffPath`, `deltaPathsPath`, `currentTree`, and
`deltaEntries`; it never touches `diff.patch` or `paths.json`. An equal tree yields an empty delta.

The latest cumulative render's `entries` are the run's **path list**. A path unchanged since capture never
appears, even when it was already edited or untracked before the run; ignored files, including
everything below `.effective-flow/`, never appear. An empty list means no file changed, not an
error. A failed render, for example a missing snapshot object or an `executionRoot` or
`baselineTree` that does not match the capture's recorded `baseline.json`, stops that step
fail-closed; never capture again to recover, because that would silently lose the baseline.

### Path scope

When a delegation handoff supplies an owned or affected file set — `effective-flow iterate` and
`tools/apply-review.md` run several items in one checkout — pass that set as `scope`, plus every
path whose later expansion the caller approved, so a sibling's edits never enter this run's change.
Scope entries are literal paths, never globs. A handed-off set that is empty is passed as
`scope: []` and renders no change; omit `scope` only when no set was handed off at all.

### Consumers

- **Documentation sync:** the path list is the run's actually changed file set.
- **Validation:** hand `effective-flow-code-validator` the path list as its assigned scopes and state in
  the assignment that the list selects the routing buckets and is reported as the change under
  validation, while each selected bucket's checks still run at repository-native breadth, never
  narrowed to the listed files. Under `Validation: targeted` (`caller-owned-commit`) the list is
  the validator's targeted scope instead. `effective-flow build` hands a targeted scope of its own
  after its Phase 5 full run: in correction rounds and in Phase 7, the Delta (or, after an
  environment signature or host-tool timeout, the cumulative list) selects only the affected
  tests, while the non-test checks keep repository-native breadth.
- **Review:** route reviewers from the path list and hand each reviewer the absolute `diffPath` plus
  only its routed bucket's slice of the path list. Baseline and tree OIDs stay with the orchestrator.
- **Formatter:** format the list's non-deleted paths plus the plan file, once.

A rename counts as its destination. A deleted (`D`) entry, and an entry with `pathBase64` (a
non-UTF-8 path whose `path` text is lossy), reach reviewers through the diff but are never handed
to documentation sync or the formatter as a file to edit.

### Lifecycle

After success, call `discard` with `{ "cwd": "<RUNTIME_STATE_ROOT>", "dir": "<dir>" }` at the
point the owning tool names. It removes the run's `diff-baseline/` directory with its private
object store, delta files and recorded trees, and its `runs/<RUN_ID>/` parent only when that is left empty; snapshot content a Git
LFS clean filter copied into the repository's shared LFS store stays there, an accepted side
effect. An aborted or escalated run keeps the directory; `effective-flow cleanup` lists it as a stale
diff baseline and deletes it only after confirmation. The diff can carry working-tree secrets: never quote it into a tracker item,
pull request, commit, or report.
