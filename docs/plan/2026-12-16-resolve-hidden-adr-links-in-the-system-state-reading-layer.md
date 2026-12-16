# Resolve hidden ADR links in the system-state reading layer

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)
**Base branch:** origin/effective-flow/2.0-integration
**Issue:** #1048

## Requirement

In hidden mode the system entry lives at `.effective-flow/system/index.md` below
`RUNTIME_STATE_ROOT`, and `foundation` (package 10, draft PR #1044) writes the project's ADRs to
`.effective-flow/adr/` and links them from that entry. The reading layer drops every link into
`.effective-flow/` except into the hidden system directory, so `system-state read` and `check`
report those ADR links as `dropped-link` with reason `reserved-directory`. The hidden-mode
acceptance run of package 10 saw three such drops on build `1.92.0 (474de585)`. Nothing fails, but
a hidden project's ADRs are invisible to everything that reads the system state through the helper.

Goal (issue option 1): in hidden mode, the reading layer resolves entry links into the hidden ADR
directory `.effective-flow/adr/` the same way it resolves links into the hidden system directory,
with the same containment and symbolic-link guards. Every other `.effective-flow/` directory and
`.git/` stay dropped, and standard mode is unchanged.

The workflow is Bugfix: the layer exists, its contract (`src/shared/system-state.md`) says the
entry carries ADRs as one-line summaries, and in hidden mode it silently drops exactly those links.
The fix is a minimal widening of one allowlist plus a regression test.

## Outcome checkpoint

**Primary source:** `sebastian-software/effective-flow` issue #1048, against
`origin/effective-flow/2.0-integration` at `39e734c3`.
**Original outcome:** a hidden project's foundation ADRs are reachable through
`system-state read`; no other reserved directory becomes readable, and standard mode keeps its
current link rule.
**Last evaluated attempt:** none.
**No-progress count:** 0
**Cumulative approach:** widen the hidden-mode link allowlist in `system-state-links-core.mjs` from
the system directory to the system and ADR directories, with a dedicated `adr` link root.
**Continuation decision:** none.

## Architecture decisions

- **Option 1 of the issue.** The reading layer, not `foundation`, changes. Dropping the links in
  `foundation` (option 2) loses the navigation the entry exists for; moving hidden ADRs into the
  system directory (option 3) changes the location that `foundation` and its tool prose agree on
  and mixes ADRs into a directory with its own form rules.
- **The reading layer owns the hidden ADR location constant.** `system-state-links-core.mjs`
  exports `HIDDEN_ADR_SEGMENTS` (`.effective-flow`, `adr`) next to `HIDDEN_SEGMENTS`. The
  integration branch has no `foundation-core.mjs` yet, so this change cannot import its
  `HIDDEN_ADR_DIR`; #1044 can import the new constant instead of its own literal once both are on
  the integration branch. The dependency then points from the writer to the reader, as
  `capability-specs-core.mjs` already does with `HIDDEN_SEGMENTS`.
- **A dedicated link root `adr`.** A resolved hidden ADR link returns `root: 'adr'` with a path
  relative to the hidden ADR directory, mirroring `root: 'system'`. Returning `root: 'checkout'`
  with a `.effective-flow/adr/…` path is rejected: callers treat `checkout` paths as anchors a
  worker may open, and the handoff contract forbids `.effective-flow/` anchors. A new root value
  keeps that rule mechanical.
- **Hidden mode only.** In standard mode `.effective-flow/adr/` stays a reserved directory: a
  standard project's ADRs are tracked at its declared location, and the runtime directory is never
  layer content there.
- **The envelope names the hidden ADR directory.** In hidden mode the `read` and `check` envelopes
  carry a new top-level field `adrDir`: the absolute path of `.effective-flow/adr` below the
  verified `RUNTIME_STATE_ROOT` (the main worktree), `null` in standard mode and on a stopped call.
  The orchestrator joins a returned `root: adr` path onto it instead of resolving the runtime root
  itself, so the read works from any linked worktree. A guarded ADR-text read in the helper was
  rejected as new scope; prose-only guidance was rejected as untestable.
- **Working tree only, like the system directory.** Hidden ADRs are in no commit, so a hidden ADR
  target is checked on the working tree even when the call has an `oid`, exactly as a hidden system
  target is today; the commit reader stays for checkout targets.
- **The hidden plan directory stays dropped.** The entry's `## State` link to the first plan under
  `.effective-flow/plan/` is transient (the replay removes it) and plan files are not layer
  content; widening the allowlist to it is out of scope.

## Affected files

| File                                      | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/system-state-links-core.mjs` | Export `HIDDEN_ADR_SEGMENTS`; classify a hidden-mode target as system, ADR or checkout; exempt the hidden ADR directory from the reserved rule in the lexical check and in the `realpath` recheck; return `root: 'adr'` relative to the hidden ADR directory; skip the commit reader for it; update the header comment that names the allowed roots                                                                                                                                                                                                                    |
| `src/scripts/system-state-core.mjs`       | Add the hidden ADR directory's absolute path to the hidden layout (next to `systemAbsolute`), so the links module can relativize against it; add the top-level `adrDir` field to the common envelope fields (`baseData`), set from the hidden layout and `null` otherwise, including on stopped calls                                                                                                                                                                                                                                                                  |
| `test/system-state-core.test.mjs`         | Extend the hidden-entry link test with resolved hidden ADR links and the remaining drops; add the symbolic-link, standard-mode and `oid` cases listed under Validation plan                                                                                                                                                                                                                                                                                                                                                                                            |
| `test/system-state-contract.test.mjs`     | Extend the hidden-handoff assertions (around lines 129–138) with a named invariant for the hidden ADR read and the published-text rule for hidden ADRs; the two existing asserted sentences stay verbatim                                                                                                                                                                                                                                                                                                                                                              |
| `src/shared/system-state.md`              | Dropped-links rule (line ~89): name the hidden ADR directory as the second hidden exception; returned-paths paragraph (line ~77): add `root: adr` paths relative to the envelope's `adrDir`, and the `adrDir` field itself; ADR sentence of the layer description (line ~20): add that in hidden mode the reading layer accepts entry links into `.effective-flow/adr/` (it establishes no ADR location); hidden handoff (lines ~102–106): one added sentence for the hidden ADR read (step 9) and one for published text, leaving the two existing sentences verbatim |
| `docs/developer-guide/build-system.md`    | System-state paragraph (near "hidden `root: system` paths"): add hidden `root: adr` paths relative to the hidden ADR directory, named by the envelope's `adrDir`                                                                                                                                                                                                                                                                                                                                                                                                       |

## Implementation details

### Approach

1. In `system-state-links-core.mjs`, add and export `HIDDEN_ADR_SEGMENTS = ['.effective-flow',
'adr']` and a predicate for "first two segments equal these", matching the existing
   `isHiddenSystemRelative` (exact, case-sensitive segment match, like the system check).
2. In `resolveLink`, replace the single `systemTarget` flag with a hidden-target classification
   that is only active when `layout.hidden` and the relative path is not empty: `system`, `adr`, or
   none. A `system` or `adr` target is exempt only from the first-segment `.effective-flow` rule of
   `reservedRelative`; the rule that rejects a `.git` segment at any depth keeps applying to it, so
   `.effective-flow/adr/x/.git/config` is dropped as `reserved-directory`. This also tightens the
   existing system exemption, which today skips the `.git` rule too.
3. Return form: `root: 'system'` relative to `layout.systemAbsolute` (unchanged), `root: 'adr'`
   relative to the new `layout.adrAbsolute`, `root: 'checkout'` relative to `linkRoot`
   (unchanged). A link to the hidden ADR directory itself returns path `.`.
4. The commit-reader branch runs for checkout targets only; system and ADR targets both take the
   working-tree path.
5. In the `realpath` recheck, a real path inside `.effective-flow/` stays a `symlink-escape` unless,
   in hidden mode, it lies inside the hidden system directory or the hidden ADR directory (with the
   same any-depth `.git` rule as step 2). The real path's classification, not the lexical one,
   decides — so a lexical ADR link whose real target is in `.effective-flow/plan/` is dropped, and
   the returned root follows the lexical classification as today. In addition, an `adr`-classified
   target's real path must lie inside `<real RUNTIME_STATE_ROOT>/.effective-flow/adr`, compared
   without resolving that directory; otherwise it is a `symlink-escape`. This rejects a symlinked
   `.effective-flow/adr` directory (for example one pointing to `docs/adr/` or to
   `.effective-flow/system/`), which the hidden system directory's `assertDirectoryChain` guard
   does not cover, so `root: 'adr'` never labels checkout or system content. Symmetrically, a
   `system`-classified target whose real path lies inside the hidden ADR directory is a
   `symlink-escape`, so `root: 'system'` never labels ADR content; a system target's real path in
   the checkout stays accepted as today. A real path inside the hidden ADR directory is accepted
   only for an `adr`-classified target: a `checkout`-classified target (for example a checkout file
   that is a symbolic link to `.effective-flow/adr/0001-x.md`) whose real path lies there stays a
   `symlink-escape`, as it is today, so hidden ADR content never surfaces under a checkout path.
6. In `system-state-core.mjs` `resolveLayout`, set `adrAbsolute` to
   `RUNTIME_STATE_ROOT/.effective-flow/adr` in the hidden layout only; the standard layout carries
   `null`. `baseData` adds `adrDir` from it (absolute, whether or not the directory exists), and
   the stopped-call envelopes carry `adrDir: null`.
7. De-duplication in `resolveLinks` already keys on `path` and `root`, so a system and an ADR link
   with the same relative path stay distinct; no change.
8. Update the prose in `src/shared/system-state.md` and the guide paragraph in
   `docs/developer-guide/build-system.md` as listed under Affected files. The quoted-data preamble
   already covers `links[].target` and `links[].path`; it needs no change.
9. Hidden ADR text: the helper returns no ADR content (it reads only metadata for link targets).
   The `system-state.md` hidden handoff states the real mechanism in one added sentence: the
   orchestrator reads `<adrDir>/<path>` for a returned `root: adr` file path (never the directory
   link `.`) with its own file read, `adrDir` taken from the same envelope, right after the `read`
   call resolved it, and passes only the ADR text behind the decision lines the question
   touches to workers inline as quoted data, never as an `.effective-flow/` anchor.
   The "Published text" rule extends to hidden ADRs: commits, branch names, pull-request and tracker
   text cite a hidden ADR without its `.effective-flow/` path.

### Edge cases

- `../adr/0001-x.md` from the hidden entry, file present → resolved, `root: 'adr'`, path
  `0001-x.md`.
- `../adr/missing.md` → dropped, `missing`.
- `../adr/` (the directory) → resolved, `root: 'adr'`, path `.`.
- `../adr/../plan/draft.md` → normalizes to `.effective-flow/plan/draft.md` → dropped,
  `reserved-directory`.
- A hidden ADR file that is a symbolic link to `.effective-flow/review/…` or to a file outside
  `RUNTIME_STATE_ROOT` → dropped, `symlink-escape`.
- A hidden system file that is a symbolic link into `.effective-flow/adr/` → dropped,
  `symlink-escape`.
- A checkout file that is a symbolic link into `.effective-flow/adr/` → dropped, `symlink-escape`
  (unchanged).
- A hidden ADR file that is a FIFO or other non-regular entry → dropped, `not-regular`.
- `.effective-flow/ADR/…` or another case variant → not the hidden ADR directory → dropped,
  `reserved-directory` (same exact-match rule as the system directory).
- Standard mode, a link from `docs/system/index.md` into `../../.effective-flow/adr/x.md` →
  dropped, `reserved-directory`, unchanged.
- Hidden mode with `oid`: an ADR target is checked on the working tree, never looked up in the
  commit, so a present untracked hidden ADR resolves.
- `check` keys for previously dropped hidden ADR links disappear. In hidden mode head and base
  `check` run the same code and check hidden targets on the working tree, so the keys disappear on
  both sides of a base comparison. A failure key is `[role, 'dropped-link', target]` without the
  reason, so a link that moves from `reserved-directory` to `missing` or `symlink-escape` keeps its
  key and never appears as new.
- `.effective-flow/adr/x/.git/config` or `.effective-flow/system/x/.git/config` → dropped,
  `reserved-directory`.
- `.effective-flow/adr` itself is a symbolic link (to `docs/adr/`, to `.effective-flow/system/` or
  elsewhere) → every link through it is dropped, `symlink-escape`.

## Acceptance criteria

- [ ] In hidden mode, an entry link into `.effective-flow/adr/` whose target is a regular file or
      directory inside that directory (also after `realpath`) is returned in `links[]` with
      `root: 'adr'` and a path relative to `.effective-flow/adr/`, and is absent from `dropped[]`
      and from `check` `failures[]`.
- [ ] In hidden mode, links into `.git/`, `.effective-flow/plan/` and every other `.effective-flow/`
      directory except `system/` and `adr/` (and any path with a `.git` segment) are still dropped
      with `reserved-directory`, and a link classified into `.effective-flow/adr/` whose real path
      lies outside the unresolved hidden ADR directory, including through a symlinked
      `.effective-flow/adr`, is dropped with `symlink-escape`; a checkout-classified link whose
      real path lies in `.effective-flow/adr/` is dropped with `symlink-escape`.
- [ ] In hidden mode, a hidden system file that is a symbolic link into `.effective-flow/adr/` is
      dropped with `symlink-escape`, and a link to `.effective-flow/system/x/.git/config` is dropped
      with `reserved-directory` (a deliberate tightening of today's system exemption).
- [ ] In standard mode, a link into `.effective-flow/adr/` is dropped with `reserved-directory`, and
      every existing standard-mode link assertion in `test/system-state-core.test.mjs` passes
      unchanged.
- [ ] A hidden-mode `read` or `check` envelope, also when called from a linked worktree, carries
      `adrDir` equal to the absolute `<main worktree>/.effective-flow/adr`; a standard-mode
      envelope and an `unsafe-path` or `config-error` envelope carry `adrDir: null`.
- [ ] `HIDDEN_ADR_SEGMENTS` is exported from `src/scripts/system-state-links-core.mjs`, and
      `src/shared/system-state.md` names the hidden ADR directory as an allowed hidden link root
      with `root: adr`.
- [ ] The CI order passes: `pnpm agent:check`, `pnpm test`, `node build.mjs`,
      `pnpm test:distribution`.

## Validation plan

- Extend `a hidden entry drops links into .git/, other .effective-flow/ directories and the outside`
  in `test/system-state-core.test.mjs`: write `.effective-flow/adr/0001-x.md`, link it from the
  entry, and assert it in `links[]` as `['0001-x.md', 'adr']` while `../plan/draft.md` and
  `../../.git/config` stay in `dropped[]`; rename the test title and its invariant comment so it
  names the two allowed hidden roots.
- New test: a hidden ADR file that is a symbolic link into `.effective-flow/plan/`, one that points
  outside `RUNTIME_STATE_ROOT`, and a link through a symlinked `.effective-flow/adr` directory are
  all dropped as `symlink-escape`, and so is a hidden system file that is a symbolic link into
  `.effective-flow/adr/`, and a checkout file that is a symbolic link into `.effective-flow/adr/`;
  links to `.effective-flow/adr/x/.git/config` and
  `.effective-flow/system/x/.git/config` are dropped as `reserved-directory`.
- New test: a standard-mode entry link into `.effective-flow/adr/` stays `reserved-directory`, and
  the envelope carries `adrDir: null`.
- New test: a hidden `read` from a linked worktree returns `adrDir` pointing into the main worktree,
  and `<adrDir>/<path>` of a resolved ADR link names the written file; a stopped call carries
  `adrDir: null`.
- New test: a hidden `read` with `oid` resolves a present, untracked hidden ADR link, and a hidden
  `check` reports no `dropped-link` failure for it.
- Targeted rounds: `node --test test/system-state-core.test.mjs test/system-state-contract.test.mjs`; `pnpm test:workflow-contracts`
  only if the selector maps `src/scripts/system-state-links-core.mjs` (status 3 means no mapped
  tests, not a failure).
- Full-suite point: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- `pnpm eval build-context verify` (read-only) to make the build-context evidence debt visible.

## Assumptions and open points

- `foundation` (#1044) keeps `.effective-flow/adr` as its hidden ADR directory and links ADRs from
  the hidden entry with relative paths such as `../adr/<file>.md`. Verified on the #1044 head
  `474de585` (`HIDDEN_ADR_DIR`), not on the integration base, where `foundation` does not exist yet.
- This fix lands on the integration branch independently of #1044. #1044 also edits
  `src/shared/system-state.md`, `system-state-core.mjs`, `test/system-state-core.test.mjs` and
  `build-system.md` in non-overlapping hunks, so whichever merges second rebases. Switching
  `foundation-core.mjs` from its own `HIDDEN_ADR_DIR` literal to `HIDDEN_ADR_SEGMENTS` keeps the two
  values from drifting; it is follow-up work on #1044, not part of this plan. Re-entry: when this
  fix is delivered, the delivering run notes the follow-up on #1044.
- The helper gets no ADR-content read. The orchestrator reads a resolved hidden ADR with its own
  file read after the `read` call; a symlink swapped between the two calls is the same accepted
  window that standard-mode ADR reads by path already have. A guarded ADR-text read in the helper
  would be new scope.
- Consumers take the hidden handoff from `system-state.md`, so `src/tools/review.md` needs no edit.
  After this fix, review Phase 2a receives hidden ADR text inline for the decision lines it touches,
  and that text can move a finding to "Skipped findings" exactly as a standard-mode ADR can; this is
  intended, since foundation writes hidden ADRs from an approved concept. Only the ADR stream's own
  search of `.effective-flow/adr/` beyond the entry's links stays follow-up work outside this
  scope.
- `evals/build-context/suite.config.mjs` seeds every file under `src/scripts/` and `src/tools/`
  (and reaches `src/shared/system-state.md` through lazy includes), so this change creates
  build-context evidence debt, handled under the pragmatic test and release policy.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    1 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- Security, Important: the `realpath` recheck accepted a real path in `.effective-flow/adr/` for
  every lexical class, so a checkout symlink into the hidden ADR directory would newly resolve as
  `root: checkout`. Incorporated: only `adr`-classified targets may have a real path there (Approach
  step 5, edge case, criterion, test).
- Error cases, Important: the step 9 ADR read needs `RUNTIME_STATE_ROOT`, which the `read`
  envelope did not return and not every consumer resolves; from a linked worktree the read would
  find nothing. Decided: the envelope carries `adrDir` in hidden mode (architecture decision,
  Approach steps 6 and 9, criterion, test).
- Architecture, Note: the `review` assumption understated that hidden ADR text reaches review's
  ADR stream through the handoff and can suppress findings. Incorporated: assumption restated.

### Review history (2026-12-16, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    2 |
| Security        |        0 |         0 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         1 |    1 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    0 |

#### Findings

- Testability, Important: the published-text and inline-handoff sentences of `system-state.md` are
  asserted verbatim in `test/system-state-contract.test.mjs`, which the plan did not list and the
  targeted rounds did not run. Incorporated: the test file is in Affected files and the targeted
  rounds, and the existing sentences stay verbatim with additions as separate sentences.
- Security, Note: the new real-path guard was one-sided; a hidden system symlink into
  `.effective-flow/adr/` would resolve as `root: 'system'`. Incorporated: symmetric
  `symlink-escape` rule in Approach step 5, with an edge case, criterion and test.
- Testability, Note: step 2 tightens the existing system exemption for `.git` segments, but only
  the ADR variant was tested. Incorporated: system-directory `.git` case in the criteria and tests.
- Architecture, Note: the hidden ADR read named no path form, no directory exclusion and no bound
  on inline text. Incorporated in Approach step 9.
- Architecture, Note: `review`'s ADR stream does not search `.effective-flow/adr/`. Recorded under
  Assumptions as out-of-scope follow-up; consumers rely on the hidden handoff.
- Scope, Note: `system-state.md` should not declare a hidden ADR location that only #1044
  establishes. Incorporated: worded as the directory the reading layer accepts links into.
- The Phase 4 gap analysis (eval evidence debt, the real ADR-text read mechanism, the any-depth
  `.git` rule, the symlinked ADR directory, base-comparison key reasoning, published text, #1044
  rebase and follow-up) was incorporated before this review.

## Open points

- No open points.
