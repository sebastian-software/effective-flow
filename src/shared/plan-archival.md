## Plan archival at the delivery point

This shared building block owns the mark-and-archive contract for a plan file: which state the plan
is in, what that state's action is, where every operation runs, and what the run reports. It is
reached at the **delivery point** — immediately before a pull request is opened or the delivery
branch is merged — and, for in-place execution without delivery, immediately before the commit that
serves as that mode's delivery event.

**Every source that embeds this contract carries its own deferred pointer to it.** The pointer lives
in the tool source, not inside another fragment: `{{SKILL:build}}`, `{{SKILL:fix}}`, `{{SKILL:docs}}`
and `{{SKILL:refactor}}` are the workflows that keep a plan file, and each names this fragment in its
own deferred-include fence, with a load trigger covering both the handback delivery point and
in-place execution. `{{SKILL:apply-issues}}` names it as well: it implements published plans through
those workflows with a caller-owned commit, so it archives the plan before that commit, in the shape
in-place with delivery. `{{SKILL:iterate}}` names it for the follow-up plan of a changed decision, in
the shape in-place without delivery; there a stop also stops the item's commit
(`iterate-concept-decisions`). `{{SKILL:maintain}}` and `{{SKILL:merge-gate}}` keep no plan
file and carry no pointer. The reason is reachability, not rendering: a pointer placed inside
"Handback and completion action" would sit in the region that in-place execution without delivery is
told to skip, and that is the one mode which archives unconditionally today.

This fragment carries no runtime-state write guard, because it needs none: outside hidden mode the
private runtime directory is outside its scope entirely — it neither reads from nor writes to it.
The hidden arm below is the one exception and applies "Runtime-state write safety" (the
`runtime-state-safety` building block) to its archive directory and target. Its one destructive
act is on a **project** file: the redundant untracked plan copy in the plan's source checkout, whose
preconditions and whose relationship to the worktree-cleanup prohibition are stated under
"Main-checkout cleanup".

### Inputs

The calling workflow supplies, from its verified execution-location receipt and its resolved
configuration:

- `EXECUTION_ROOT` — the delivery checkout, as an absolute path.
- `RUNTIME_STATE_ROOT` — the main checkout, as an absolute path.
- `SOURCE_ROOT` — the plan's **source checkout**: the root of the checkout whose working tree holds
  the plan file this run was given. It is a Claude Code or Codex worktree session's checkout, not
  the main checkout, when the plan was written there. A caller may supply it; otherwise derive it
  from the plan file's absolute path as the run resolved it, with
  `git -C <physical parent> rev-parse --show-toplevel`, where `<physical parent>` is that path's
  parent directory with symlinks resolved. Require
  `git -C <SOURCE_ROOT> rev-parse --path-format=absolute --git-common-dir` to equal the same probe
  on `RUNTIME_STATE_ROOT`, so the source shares this repository's identity. A failed derivation or
  a foreign identity blocks archival and is reported. With no absolute path known, `SOURCE_ROOT`
  defaults to `RUNTIME_STATE_ROOT`. The hidden arm never uses it.
- `plan.dir` — the plan directory.
- the plan file's repository-relative path.
- the plan's complete language, for the status marker.
- the delivery shape: worktree, in-place with delivery, or in-place without delivery.
- whether hidden mode (`visibility: hidden`) is active; when it is, only the hidden arm applies.
- optionally, that a scored-mode plan carry-over happened (`scored-decisions`), a verified no-op
  included, with `reviewedPlanSha256`. The carried copy in `EXECUTION_ROOT` then holds the plan's final content.
- optionally, the delivery branch's creation OID, when the run recorded one. It refines one report
  line and decides nothing. An absent creation OID is not an error and never blocks: three of the
  delivery shapes record none, and a cosmetic detail may not decide whether a plan is archived.

### Requirement deltas

```lazy-include
requirement-deltas
when: the hidden arm reached its pre-archive capture or a standard-mode plan has a requirement-delta section
```

When a standard-mode plan carries `## Requirement deltas` (German `## Anforderungsdeltas`), read
`shared/requirement-deltas.md`, "Archival", and run its `apply` before the state action of States
A, C and D; it states the inputs and the report line. Like every archival stop in standard mode,
a delta failure never aborts the handback.

### Detection

In hidden mode, skip this section, the state tables, and the main-checkout cleanup: take the hidden
arm below. Otherwise derive the two paths from the supplied basis, and check the basis first. If the
basis already lies under `<plan.dir>/archive/`, this run has nothing to archive — take the
archived-basis arm below and derive nothing. Otherwise `<file>.md` is the basis's file name, `P` is
`<plan.dir>/<file>.md` and `A` is `<plan.dir>/archive/<file>.md`, both repository-relative. `P`,
`A`, and every path built from `<plan.dir>` reach a command only as one literal, quoted argument
each — single-quoted, with every `'` inside written as `'\''` — behind `--` where the command takes
one, and as `':(literal)<path>'` wherever Git reads a pathspec; they are never interpolated
unquoted. The helper's path rule admits whatever `plan.dir` may hold, `&`, `;`, `$`, and quotes
included, so this quoting is the only shell boundary. Deriving `A` from an archived basis would
produce a nested `<plan.dir>/archive/archive/<file>.md`, which is why the basis check precedes the
derivation rather than sitting in the table as a comparison of two paths that can never be equal.

**The index of the delivery checkout decides the action.** `EXECUTION_ROOT` is the delivery
checkout's **repository root**; `ls-files` output is relative to the directory it runs in, so a probe
rooted anywhere below it matches nothing. Both paths are probed in one call:

```
git -C <EXECUTION_ROOT> ls-files -z -- ':(literal)<P>' ':(literal)<A>'
```

Each NUL-separated entry is matched against the path it belongs to; one side is never inferred from
the other. The invocation shape is the probe contract `{{SKILL:plan}}` already applies to the reverse
archive move, and each piece guards a different failure:

- `-z` is load-bearing rather than tidy. Without it Git C-quotes any path `core.quotePath` covers, so
  a plan named `2026-01-01-über plan.md` comes back as `"…\303\274ber plan.md"` and matches neither
  path literally — a tracked file read as untracked, which selects State C for a tracked `P`, writes
  `A`, leaves `P`, and puts two copies of one plan on the base branch.
- `:(literal)` makes the arguments paths rather than patterns: `--` only separates paths from
  revisions and does not disable pathspec globbing, so a `plan.dir` carrying `*`, `?`, or `[` matches
  siblings as a glob. Git compares an exact literal pathspec before it wildmatches, so this direction
  fails as a false **positive** — the listing carries foreign paths that no more belong to `P` or `A`
  than any other file. Matching each entry against the path it belongs to already rejects them;
  `:(literal)` keeps them out of the listing in the first place, so the two defences do not depend on
  each other.

**Interpretation, stated explicitly because the obvious reading is wrong:** `ls-files` exits `0`
whether a path is tracked or not. Only the output decides.

- The path appears among the entries → tracked.
- The path is absent from the entries → not tracked.
- Any nonzero exit, or a command-launch error, **blocks archival** and is reported. It is never read
  as "not tracked". This mirrors the explicit exit-code handling the runtime-state guard writes out
  for the same command family.

**What "blocks" and "stop" mean here:** archival does not happen and the run says so. They never
abort the handback. The delivery continues — the commit step commits the run's other deliverables and
the completion action proceeds — because the implementation is finished work and stranding it
uncommitted on a delivery branch is a worse outcome than a plan that stays unarchived. The report
names the condition so the plan can be archived deliberately afterwards.

`ls-files` reports the **index**, so it cannot see an untracked file. Rows 5 and 6 therefore add one
filesystem existence check on `A` in `EXECUTION_ROOT` — without it the untracked-archive-target case
described under "Collision" would be unreachable, and State C would overwrite that file instead of
stopping. Run that check only when neither path is tracked; every other row is already decided by the
index.

**The check is not the guarantee — the placement is.** Row 5 and State C's write are two moments, and
a file created between them would be silently replaced by a plain write. Two earlier attempts at this
each closed one window and opened the next: checking before writing leaves the gap between check and
write, and creating the target exclusively before writing into it leaves a **partial** file behind
when the run dies between the two, which the next run then reads as a collision and refuses to clear.

State C therefore never writes into the target at all. It writes the complete, implemented-marked
content to a temporary file **in the same directory** as `A` — same directory so the placement below
is a same-filesystem operation — and only then places it:

- Place it with a primitive that **fails when the target exists** and that performs the placement in
  one step. `link(<temp>, <A>)` followed by `unlink(<temp>)` is that primitive: `link` fails with
  `EEXIST` atomically, and a plain `rename` is unusable here precisely because POSIX has it overwrite
  silently. A failure because the target exists **is the collision stop**, not an error to retry.
- The target therefore only ever exists complete. There is no window in which a partial `A` is
  visible to a later run, which is what the two earlier attempts could not achieve.
- On any failure, remove the temporary file. A leftover temporary is never mistaken for the archive:
  detection tests `P` and `A` by their exact paths, and the temporary carries neither.

The row-5 check is still worth running, because it reports the collision before anything is taken
over rather than after the content was already assembled. It is a courtesy, not the guarantee. The
guarantee is that the target is created complete or not at all — the same posture the cleanup takes
in the other direction, where the hash is re-verified immediately before the removal.

Evaluate in this order; the first match wins:

| #   | Condition                                                                          | Result                                                          |
| --- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| 1   | the basis lies under `<plan.dir>/archive/`, checked before `P` and `A` are derived | **Archived basis** — terminal; no probe runs.                   |
| 2   | `P` tracked **and** `A` tracked                                                    | **Collision** — stop and report both paths.                     |
| 3   | `A` tracked, `P` not                                                               | **State D — already archived.**                                 |
| 4   | `P` tracked, `A` not                                                               | **State A — tracked.**                                          |
| 5   | neither tracked, and no file exists at `A`                                         | **State C — untracked.**                                        |
| 6   | neither tracked, but a file exists at `A`                                          | **Collision** — an untracked archive target; report both paths. |

**Why the index and not a base tree.** An earlier design keyed this table on the commit the delivery
branch was created from. That produced two defects, and both are the reason the rule above must not
be "simplified" back:

- After a State A run performs its `git mv` and the commit lands, a re-entered handback still sees
  `A` absent from the base and `P` present in it, re-selects State A, and runs `git mv` on a source
  that no longer exists.
- If the resolved base is behind the commit that added `P` — routine whenever `delivery.baseBranch`
  is stale or defaulted — then neither path is in the base, the run selects State C, writes `A`, and
  leaves the tracked `P` in place: two copies of one plan on the base branch.

Keying on the index removes both and makes this step idempotent.

### States

| State                    | Meaning                                                          | Action                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A** — tracked          | `P` is a tracked file in the delivery checkout.                  | Take over the plan's final content (after a carry-over, from `EXECUTION_ROOT`), set the canonical status marker to the implemented value of the plan's own language, run `mkdir -p -- <plan.dir>/archive` in `EXECUTION_ROOT`, then `git -C <EXECUTION_ROOT> mv -- <P> <A>`, write the marked content into `A` and `git -C <EXECUTION_ROOT> add -- ':(literal)<A>'`, so the index holds what was written. The commit step of the handback commits both. Then run the main-checkout cleanup. |
| **C** — untracked        | Neither path is tracked and nothing exists at `A`.               | Run `mkdir -p -- <plan.dir>/archive` in `EXECUTION_ROOT`, then **stage the content beside the target and place it atomically** as described below, and `git -C <EXECUTION_ROOT> add -- ':(literal)<A>'`. No `git mv`: there is nothing tracked to move, and `git mv` on an untracked path exits non-zero. After a carry-over, remove the carried `P` from `EXECUTION_ROOT` only once `A` is staged, so no carried `P` is left behind. Then run the main-checkout cleanup.                   |
| **D** — already archived | `A` is tracked, by an earlier run or by this one.                | Never re-add at top level. Compare `A`'s content in `EXECUTION_ROOT` with the final, implemented-marked state and refresh it if it differs and `git -C <EXECUTION_ROOT> add -- ':(literal)<A>'` the refresh, so a re-entered handback carries the run's latest content. After a carry-over, remove a carried untracked `P` as in State C. Never fail. Then run the main-checkout cleanup.                                                                                                   |
| **Archived basis**       | The supplied basis is itself a file under `<plan.dir>/archive/`. | Terminal: report that the basis is already archived, derive no paths, run no probe, change nothing, run no cleanup.                                                                                                                                                                                                                                                                                                                                                                         |

**The mark is applied to the taken-over copy, in `EXECUTION_ROOT`, never to the original in the main
checkout.** The order is read → take over → mark. This supersedes the earlier
"Autorisierung im Haupt-Repo" arrangement, under which the status switch happened where the file was
authored: that would have the handback edit a file in the user's own checkout which it then never
commits — the same class of defect as an unrooted `git mv`. The cleanup's hash comparison depends on
this order and would never match under the old one.

State C is the ordinary case for an unpublished plan: `{{SKILL:plan}}` commits a plan only when it
publishes one, so an unpublished plan file stays untracked. State A is the ordinary case for a
published plan, whose delivery continues on the plan's own branch, where `P` is tracked. State D is
what makes this step idempotent: a retry after a partially failed handback finds `A` tracked,
refreshes it if needed, and succeeds.

`mkdir -p` is an ordered step, not a parenthetical: `git mv` and a direct write into a missing
directory both fail.

### Collision

If both `P` and `A` are tracked, the repository already carries two copies of one plan. Stop, report
both paths, and change nothing. Never resolve it by choosing one, and never use `git mv -f`: it
produces a modify-plus-delete rather than a rename and discards the destination's content silently.

An archive target that exists as an **untracked** file while `A` is not tracked is the same case:
stop and report rather than overwrite. Detection row 6 is what makes this reachable — the index probe
alone cannot see such a file, so without that row State C would write straight over it.

### Main-checkout cleanup

**This is not worktree cleanup.** The execution-location contract forbids removing, renaming or
otherwise altering `RUNTIME_STATE_ROOT`, or using the runtime root as a cleanup target; that rule
governs the withdrawal of an owned worktree and the root it must never point at. What follows removes
exactly one **untracked project file** inside `SOURCE_ROOT`, never the root, never a directory, and never
anything Git tracks. The two rules do not overlap. `SOURCE_ROOT` is the main checkout unless the plan
was written in a worktree session, and the section keeps the name of that ordinary case.

Applies to States A, C, and D. The archived-basis arm runs none of it.

The plan file was authored in its source checkout and its copy stays there after the take-over. That
redundant copy is what makes a later `git merge` or checkout refuse over an untracked working-tree
file — Git refuses even when the content is byte-identical — and what leaves a phantom open plan
in the top-level directory. Remove it, under all of these preconditions, in order:

1. The take-over is staged in `EXECUTION_ROOT`, or — in State D — `A` is confirmed tracked.
2. The path resolves inside `SOURCE_ROOT` as an absolute handle **and is untracked there**,
   probed with the same `ls-files -z -- ':(literal)…'` shape. A tracked path is never touched. On a
   checkout that has already pulled the base, `P` is tracked and no untracked copy exists — that is
   the ordinary, correct outcome and is reported as "nothing to clean up", never as a refusal.
3. The content comparison for this state passes:
   - **States A and C:** the source-checkout copy still hashes to the value captured when this step
     read it; after a carry-over, which this step read from `EXECUTION_ROOT`, to
     `reviewedPlanSha256`. A difference means someone edited the plan while the run was in flight.
   - **State D:** the source-checkout copy matches the already-archived file with the status marker
     normalized; after a carry-over it hashes to `reviewedPlanSha256` instead. A self-comparison
     would be meaningless when nothing was taken over during this run, and local unmerged edits
     would be deleted unseen.
4. The hash is re-verified immediately before removal, so a write between the comparison and the
   deletion cannot be lost silently.

On success remove the file and report its path and the verified digest. On a failed precondition keep
the file and report which precondition failed — distinctly from the "nothing to clean up" outcome.
Removing an untracked file is not a Git operation and stages nothing, so this creates no uncommitted
change on the user's branch. The cleanup is idempotent: on a re-entered handback the copy is already
gone, which precondition 2 reports as "nothing to clean up". The archived-basis arm runs no cleanup.

### Execution roots

| Operation                                                                                      | Root                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ls-files` detection, `mkdir -p`, status-marker edit, `git mv`, direct write of `A`, `git add` | `EXECUTION_ROOT`, passed explicitly with `git -C` or as an absolute path                                                                                                              |
| Reading the plan's final content for the take-over                                             | `SOURCE_ROOT` — a project-file read from the plan's source checkout, permitted here because that is where the authoring run left the file, and named explicitly rather than inherited |
| Reading the plan's final content after a carry-over, removing the carried `P`                  | `EXECUTION_ROOT`, which holds the carried copy                                                                                                                                        |
| Cleanup probe, cleanup hash, cleanup removal                                                   | `SOURCE_ROOT`, from the retained absolute handle, under the same containment, untracked-only, and hash preconditions                                                                  |

No operation relies on an inherited working directory. The status marker is written in the plan's own
complete language; this contract changes only when and where it is written, never which marker.

### In-place execution contexts

- **In-place with delivery:** a delivery branch in the main checkout. Both roots are the same path
  and the state model applies unchanged. In State C the cleanup still runs, because the take-over
  target (`A`) and the main-checkout copy (`P`) are different paths.
- **In-place without delivery:** no worktree, no branch, no completion action. The same detection and
  the same state action apply directly in the working tree, and the later commit is that mode's
  delivery event. This mode performs no other step of the handback, which is why each consuming tool
  source names it in its own pointer rather than relying on a reference from inside the handback. The
  cleanup runs here too: `P` and `A` are different paths in the same tree, so the redundant copy is
  present exactly as in every other shape.

### Hidden arm

With `visibility: hidden` the resolved `plan.dir` lies below the private runtime directory of the
main checkout and the plan was never tracked, so there is nothing to take over and the main-checkout
copy is the **only** copy. Every operation runs in `RUNTIME_STATE_ROOT`, passed explicitly, whatever
the delivery shape — worktree, in-place with delivery, and in-place without delivery alike:

After the path and collision checks and before marking or moving the plan, run `pending-record`
under "Hidden delivery" with `cwd: RUNTIME_STATE_ROOT`, the resolved `artifactDir`, the original
relative plan path as `file` and this workflow as `tool`, even when the approved plan has no
deltas. Retain the returned key with the handback. Capture failure blocks the hidden delivery.
The deferred Autopilot caller instead carries the record it created before publication.
For uncommitted in-place work, before marking the plan also attach the owned change endpoints
and verified current parent under "Hidden delivery". Run that candidate call in `EXECUTION_ROOT`
without staging. Stop the handback if its complete implementation paths cannot be verified.

1. If the basis already lies under `<plan.dir>/archive/`, take the archived-basis result and change
   nothing. Otherwise derive `P` and `A` exactly as under "Detection", as absolute paths under
   `RUNTIME_STATE_ROOT`.
2. If `P` does not exist in `RUNTIME_STATE_ROOT`, stop: report the missing path and change nothing.
3. Require `git -C <RUNTIME_STATE_ROOT> ls-files -z -- ':(literal)<P>' ':(literal)<A>'` to list
   nothing, and apply "Runtime-state write safety" to `<plan.dir>/archive` and to `A` (ignore state,
   containment, no symlinks). Any other result blocks archival and is reported: a plan that is not
   ignored, or is tracked, would leave a trace this arm exists to prevent.
4. If a file already exists at `A`, stop: report both paths and change nothing. This is the
   collision rule of this contract; never overwrite, never pick one.
5. Set the canonical status marker of `P` to the implemented value of the plan's own language by
   writing a temporary file beside `P` and renaming it over `P`. The order is mark → move, the
   hidden counterpart of read → take over → mark: a failure before the move leaves an
   implemented-marked plan at top level, which a retry archives, never an archived plan still marked
   open.
6. Run `mkdir -p -- <plan.dir>/archive`, then move `P` to `A` with a plain no-clobber move
   (`mv -n`) and verify that `A` exists and `P` is gone. A move that `-n` declined because `A`
   appeared in the meantime is the collision stop: report both paths and that `P` already carries
   the implemented marker; nothing else changed.

The hidden arm stages nothing, takes nothing into `EXECUTION_ROOT`, adds no plan state to the
handback commit, and runs **no** main-checkout cleanup: removing the only copy would lose the plan.
Its report line names the archive path in the main checkout, or the stop with both paths.
For uncommitted in-place work, also give the key and attempt ID in the local report for later
commit verification and replay.

### Report vocabulary

Exactly one archival line per run, in one of five shapes (the hidden arm reports its own line):

- archived a tracked plan (State A), with the archive path;
- archived as a new file (State C), with the archive path;
- already archived (State D), optionally naming whether the archive was already on the delivery
  branch's base or was made by this run, when a creation OID was supplied;
- the basis was itself an archived plan, so nothing changed;
- stopped because the plan is tracked at both top level and in the archive, with both paths.

A second line reports the cleanup: the removed path with its digest, "nothing to clean up", or the
precondition that prevented removal. A plan with requirement deltas adds the third line
`shared/requirement-deltas.md`, "Archival", names.
