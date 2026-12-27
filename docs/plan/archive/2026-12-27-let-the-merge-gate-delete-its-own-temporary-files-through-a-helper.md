# Let the merge gate delete its own temporary files through a helper

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #1099

## Approval view

**Intent.** A merge-gate run removes its own wisdom file, repair checkpoint, handoff packages and
round delegation files without a manual step on every supported host, Claude Code included. Files
that earlier runs left behind get their own confirmed class in `effective-flow cleanup`.

**Decisions**

- One new state-helper operation, `merge-gate delete-temporary`, becomes the only deletion path on
  all hosts. The native-operation rule, which only Codex could fulfil, goes away.
- `delete-temporary` gets a Claude Code allow rule and then runs without a prompt. Its proofs guard
  against wrong targets, not against a local process that reads the runtime directory.
- No new creation records. A handoff or delegation pair is proven by the path and digest its build
  returned; a wisdom file and its checkpoint by a run token that the wisdom file contains.
- The helper refuses symlinks, multiply linked files, files that fail their proof and files that
  change before the deletion. An absent file counts as done.
- A second operation, `merge-gate prune-temporary`, serves the cleanup class: preview without
  items, removal only for confirmed items. It never gets an allow rule.
- Cleanup offers only files at least 24 hours old, and age never makes a file removable by itself.
  A sign of a suspended run keeps its files until the pull request, whose state cleanup reads from
  the forge, is merged or closed. Then it offers them with the run's marker and record.
- A wisdom file that only a recorded run token ties to the merge gate counts as a merge-gate file.
- The wait record in the wisdom file gets a fixed state line that cleanup can read.

**Non-goals**

- Wisdom files of other workflows, the `.patch` files below `.effective-flow/merge-gate/` and the
  thread ledger.
- Changing `guardedUnlink` for its existing callers.
- Automatic removal of leftovers without confirmation.

**Risks**

- A wrong ownership proof would delete another run's state. Each proof and each refusal has a test.
- The change makes evidence of several behavioural eval suites stale.
- Existing installs prompt for each deletion until the user reruns `setup allowlist`.

## Requirement

Issue #1099 (open, labels `bug` and `important`, no comments) reports that a merge-gate run on
Claude Code leaves its temporary files behind. `src/shared/merge-gate-runtime-cleanup.md` allows
deletion only through a native file edit or delete operation and forbids shell and interpreter
code. Codex has `apply_patch`; Claude Code's file tools cannot delete. Every run therefore ends with
a cleanup failure and a list of files to delete by hand. The leftovers also block cleanup:
presence markers and report records are removable only once the wisdom file is absent.

The goal is that a finished run leaves none of its own temporary files, that files of other or
suspended runs stay, and that existing leftovers can be removed after a preview and a confirmation.

**Workflow rationale.** The trigger is a defect, but the solution adds two helper operations and a
user-visible cleanup class. That exceeds the minimal intervention `effective-flow fix` is meant
for, so `effective-flow build` fits. The delivery commit can still be a `fix(merge-gate)`.

**Verified context** (commit `783cbbf5`)

- Three sites load the fragment: Phase 6 step 1 of `src/shared/merge-gate-delegated-run.md`, the
  sender in `src/shared/merge-gate-delegation-contract.md` and the caller endings in
  `src/tools/merge-gate.md`, which `src/shared/host-pr-watch.md` also uses.
- `merge-gate-handoff.mjs build` writes a `.txt` and `.json` pair before every dispatch. No source
  removes these pairs: the fragment names only delegation builds. They would remain on Codex too.
- `build` of both helpers returns `path`, `snapshotPath` and a SHA-256 digest, and the file names
  carry 128 random bits. The gate stores the delegation response in the wisdom file; the handoff
  response stays with the caller. `validateHandoff` and `validateEnvelope` already check a pair
  against its digest.
- The wisdom file is written by the model and has no creation record. It holds the presence token
  and the run-record token. A handoff's `Wisdom file:` line names its path.
- The repair checkpoint path derives from the session ID. The file holds no token.
- `guardedUnlink` checks containment, the parent chain and the ignore state, but neither the file
  type of the target nor its link count or identity.
- `merge-gate run-record delete` and `presence release` are token-bound, allowlisted deletions and
  the precedent for the new operation. The `prune` operations are never allowlisted.
- The commit that introduced the native-operation rule (`fe2335a3`) records no reason for it.

## Outcome checkpoint

**Primary source:** Issue #1099 in `sebastian-software/effective-flow`, base `origin/develop`
**Original outcome:** Merge-gate runs remove their own temporary files on Claude Code; foreign,
suspended, linked and replaced files stay; existing leftovers are removable after confirmation
**Last evaluated attempt:** None
**No-progress count:** 0
**Cumulative approach:** Fresh baseline
**Continuation decision:** None

## Architecture decisions

- **One helper for every host.** A single transport is testable and needs no host detection. Other
  steps of the same cleanup already call the state helper, so it adds no new requirement on the host.
- **Reuse existing proofs instead of adding records.** This answers the issue's first open
  question. An unguessable path plus a matching digest identifies a pair the run built, and the
  same binding survives a suspension because the wisdom file stores the delegation response.
- **A handoff does not prove a wisdom file.** It shows only which path the caller intended. A run
  without a token is rare; it reports its wisdom file, and the cleanup class can remove it later.
- **The owning cores validate.** The new core imports `validateHandoff` and `validateEnvelope`
  rather than copying their rules. This follows the "import, do not copy" rule of the ADR
  "Mechanics helpers import owning cores". The ADR also prefers leaf modules, and
  `delegation-envelope-core.mjs` is none; the state-helper cores already import such modules, and the
  new core is loaded only for its own operations.
- **Put the stricter checks in the new core.** Adding link-count or identity checks to
  `guardedUnlink` would change capture, triage and other callers. The new core performs them and
  then calls `guardedUnlink`.
- **The own-run operation gets an allow rule.** A prompt for each deletion would bring back the manual
  step the issue reports. The proofs protect against wrong targets, not against a local process that
  reads the runtime directory; `src/shared/setup-allowlist.md` states this bound.
- **Suspension evidence decides in cleanup, not age.** This answers the issue's third open
  question. Phase 6 releases the marker and the run record before it deletes the wisdom file, and
  step 8 makes the caller endings do the same. A remaining marker or record then means that the run
  was suspended or stopped, not finished. A merged or closed pull request leaves such a run nothing to
  gate, so its group can be offered then. This follows the rule for autopilot ledgers, where the
  caller passes the state it read from the forge.

## Affected files

| File                                                                                                                                                                                                                                                                   | Description                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/effective-flow-state-merge-gate-temp-core.mjs`                                                                                                                                                                                                            | New core with both operations, the ownership proofs and the guarded removal                                                                        |
| `src/scripts/effective-flow-state-core.mjs`                                                                                                                                                                                                                            | Register both operations: operation list, classes, input keys, dispatch                                                                            |
| `src/scripts/effective-flow-state.mjs`                                                                                                                                                                                                                                 | Header and usage text, if they list operations                                                                                                     |
| `src/scripts/effective-flow-state-pr-wake-core.mjs`, `src/scripts/effective-flow-state-merge-gate-core.mjs`, `src/scripts/effective-flow-state-presence-core.mjs`, `src/scripts/effective-flow-state-command-run-core.mjs`, `src/scripts/delegation-envelope-core.mjs` | Export the existing read-only scan, record readers and name pattern; no behavioural change                                                         |
| `src/scripts/claude-settings-core.mjs`                                                                                                                                                                                                                                 | Allow rule for `delete-temporary`; `prune-temporary` in the never-allowlisted list                                                                 |
| `build.mjs`                                                                                                                                                                                                                                                            | Add the new core to `RUNTIME_SCRIPT_FILES`                                                                                                         |
| `src/shared/merge-gate-runtime-cleanup.md`                                                                                                                                                                                                                             | Name the helper as the only deletion path; add handoff packages; keep the ownership and failure rules; allow a pointer to `effective-flow cleanup` |
| `src/shared/merge-gate-delegated-run.md`                                                                                                                                                                                                                               | Phase 6 step 1: one helper call after the token releases                                                                                           |
| `src/shared/merge-gate-delegation-contract.md`                                                                                                                                                                                                                         | Sender cleanup through the helper with the stored build response                                                                                   |
| `src/tools/merge-gate.md`                                                                                                                                                                                                                                              | Caller: remove superseded handoff pairs after a re-dispatch and the remaining files on a final ending                                              |
| `src/shared/host-pr-watch.md`                                                                                                                                                                                                                                          | Align its ending wording with the caller rule; fixed state line for the wait record, updated on resume                                             |
| `src/shared/cleanup-merge-gate-temporary.md`                                                                                                                                                                                                                           | New lazily loaded class fragment: inventory, dry run, confirmation, execution                                                                      |
| `src/tools/cleanup.md`                                                                                                                                                                                                                                                 | Pointer to the fragment, closed deletion list, no-op condition, final report and description; `catalogHint` stays unchanged                        |
| `src/shared/setup-allowlist.md`                                                                                                                                                                                                                                        | Bound of the new rule, never-allowlisted list, rule count                                                                                          |
| `docs/user-guide/tools-setup.md`, `docs/developer-guide/build-system.md`, `docs/developer-guide/configuration.md`, `docs/developer-guide/architecture.md`                                                                                                              | New class, operations, generated rule count and the `setup allowlist` rerun after an upgrade                                                       |
| `test/effective-flow-state-merge-gate-temp.test.mjs`                                                                                                                                                                                                                   | New unit tests for both operations                                                                                                                 |
| `test/merge-gate-report.test.mjs`                                                                                                                                                                                                                                      | Replace the assertions that pin the native-operation rule                                                                                          |
| `test/effective-flow-state-harness.test.mjs`, `test/helper-call-shape-contract.test.mjs`, `test/workflow-contracts.test.mjs`, `test/build-lib.test.mjs`                                                                                                                | Operation classes, allow rules, cleanup wiring and script lists                                                                                    |
| `evals/merge-gate/suite.config.mjs`                                                                                                                                                                                                                                    | Seed the new core and every core it newly imports, because script imports are not derived                                                          |

## Implementation details

### Approach

1. **Add the own-run deletion.** `merge-gate delete-temporary` takes the runtime root as `cwd` and 1
   to 64 items. Unknown keys are rejected. The helper checks first whether the target is absent and
   then requires the proof. Four item kinds exist:
   - `wisdom` and `checkpoint`: a session ID and `token`, the presence or run-record token. The helper
     derives the target path itself. The token proves ownership when the session's wisdom file
     contains it.
   - `handoff` and `delegation`: the path and digest from the build response. The matching validator
     must accept the pair. The snapshot path is derived from the message path. If the snapshot is
     already absent, the canonical name and directory plus the message digest are the proof. A pair is
     `absent` only when both files are. A remaining snapshot without its message is `not-owned`.
2. **Remove each file safely.** Read the target with the bounded, symlink-refusing reader, require a
   regular file with a link count of one, establish the proof on exactly these bytes, then compare
   identity, size, digest and link count again directly before `guardedUnlink`. Confirm absence
   afterwards.
3. **Order one call so that proofs outlive their use.** Process checkpoint, delegation, wisdom,
   handoff, because only the wisdom file stores the tokens and delegation responses durably. In a
   pair, remove the snapshot before the message, because the message alone can still be proven by its
   digest.
4. **Report per item.** Results are `removed`, `absent`, `not-owned`, `not-regular`,
   `multiply-linked`, `changed` and `kept` with an error code. One refused item does not stop the
   others. Results never contain file content or a token.
5. **Rewrite the runtime cleanup fragment.** State the targets, including handoff packages, the one
   helper call, and that a denied or failed call or any result other than `removed` or `absent` is a
   cleanup failure with path and reason. Keep the ban on other shell commands, interpreter code,
   globs, filename searches and a second transport. The report may name `effective-flow cleanup` as
   the follow-up, because the class ships in the same change.
6. **Wire the delegated run.** Phase 6 step 1 keeps its order: capture the report data, delete the run
   record, release the marker, then make one call for the checkpoint, the remaining delegation pairs
   and the wisdom file. The retaining returns `BLOCKED-USER`, `SUSPENDED host-pr-watch` and
   `SUSPENDED deferred-gate`, and `ABORT: waiting for capacity`, stay untouched. A run that continues
   inline after a handoff was built includes that handoff in its call.
7. **Wire the sender.** After `iterate` has returned for good and `check-return` ran, remove the pair
   with the stored path and digest. A deferred gate keeps it, as today.
8. **Wire the caller.** Keep every handoff build response. After a re-dispatch was built
   successfully, remove the superseded pair. On a final ending, the state of the wisdom file decides,
   not the return kind:
   - It exists: read the tokens and the stored delegation responses from it, finalize an open pilot
     observation as today, delete the run record, release the marker, and pass checkpoint, delegation
     pairs, wisdom file and last handoff in one call.
   - It is absent: pass only the last handoff. The delegated run has already reported a checkpoint it
     could not remove, and cleanup offers it as an orphan.
   - It has no token, or its removal failed: report it and keep the last handoff, so that cleanup can
     attribute the file.
   - The returned report names a denied deletion: repeat no deletion and relay the failure.
   - After `ABORT invalid wisdom file`: remove only the handoff.
9. **Make the wait record readable.** `host-pr-watch` writes the literal line `Wait state: unconsumed`
   with each wait record and replaces it with `Wait state: consumed` on resume.
10. **Add the cleanup operation.** `merge-gate prune-temporary` without `items` returns a preview;
    with `items` it removes confirmed candidates whose digests still match and whose evidence still
    holds.
    - It examines only the four known name patterns and reports truncation and unexpected entries
      without echoing untrusted names. At most 64 groups or orphans are listed per call; the scan for
      references in wisdom files is never capped, and no group is split.
    - Within a group it uses the order of step 3 and keeps the handoffs if the wisdom file was not
      removed.
    - The newest modification time among the group's files, its marker and its run record counts for
      its age, which must be at least 24 hours.
    - A confirmed item has the closed shape `kind` (`session`, `pair` or `checkpoint`), `id` (the
      session ID, or the file stem for `pair`) and `files` with name and SHA-256 per file. Only a
      `pull-request-ended` group additionally carries `pullRequest` and `pullRequestState` (`merged`,
      `closed`, `open` or `unavailable`), both required together.
    - Keep reasons are named, among them `pull-request-open`, `pull-request-mismatch` and
      `forge-unavailable`. A group whose file set changed since the preview returns `changed`.
11. **Classify leftovers.** A session group holds a wisdom file, its checkpoint and the handoff and
    delegation pairs that name it or are named by it. It belongs to the merge gate only if a handoff,
    a checkpoint, a presence marker or a run record names the session, or if the wisdom file names a
    delegation pair or holds a line that labels a 32-digit hexadecimal presence or run-record token.
    Other wisdom files are counted and left alone. The blocking evidence is:
    - a marker, a run record or an `active` command-run record of the session; a `completed`
      command-run record alone does not block, because a normally finished deferred gate leaves one
      and `command-run prune` in turn waits for the wisdom file to disappear;
    - a wake result that the wisdom file names;
    - `Wait state: unconsumed`; in a file without any `Wait state:` line, the words `unconsumed` or
      `wait record`, or `host-pr-watch` or `deferred-gate` on a line with `suspended`, all
      case-insensitively;
    - a `Capacity resume:` line, which waiting runs already retain;
    - a pilot observation handle, recognized by the labels `generationId` or `observationId` or by the
      identifier of a file below `.effective-flow/pilot-observation-handles/`.

    The classes follow from it:
    - `ended`: no blocking evidence. Offered after confirmation.
    - `possibly-suspended`: blocking evidence exists. Kept.
    - `pull-request-ended`: blocking evidence other than an `active` command-run record exists, and the
      pull request is merged or closed. Offered after confirmation. The preview returns the number from
      the marker or from the `PR` line of a validated handoff that names the wisdom file. A run record
      supplies it only through the `pullRequest` of its `wait` events, never through a `presence`
      event, which names other runs' pull requests. Cleanup reads the state with `pr-read` and passes
      both values with the confirmed item, as `ledger-prune` does. An open, unreadable, missing or
      contradictory pull request keeps the group.
    - `orphaned pair`: no wisdom file names a delegation pair, or the wisdom file a handoff names is
      absent. A message without its snapshot follows the same rule. Offered after confirmation.
    - `orphaned checkpoint`: its session has no wisdom file, marker, run record or `active` command-run
      record. Offered after confirmation.
    - `unknown`: a wisdom file or record cannot be read, the session of an invalid command-run record
      cannot be determined, the validator rejects a complete pair, or a snapshot lacks its message.
      Kept.

12. **Add the cleanup class fragment** after the pattern of `src/shared/cleanup-pr-wake.md`.
    - The dry run lists each group with session ID, pull request, age, files, marker and run record. It
      says that the evidence cannot prove that a run without a marker was never suspended, since marker
      and record writes are best-effort.
    - One question per class offers removal of the listed candidates or keeping all. The question for
      `pull-request-ended` says that marker and run record go with the group and that a run still
      waiting to finish its post-merge steps loses that state.
    - Phase 5 runs this class before the marker and record classes. For a removed group it then calls
      `presence prune` and `merge-gate run-record prune` for that session, with fresh digests from the
      record preview. The later classes skip these sessions.
13. **Update the allowlist texts, guides, budgets and tests** named above. Take the budgets of
    `cleanup` and `merge-gate` from the build report. The user guide says that an upgraded install needs
    `setup allowlist` once more to delete without prompts.

### Edge cases

- A run ends before it holds a token: its wisdom file stays and is reported.
- An earlier call removed the snapshot but not the message: the digest still proves the message.
- A target outside the runtime directory, or below a symlinked parent: refused before any read of
  the target.
- A wisdom file above the shared 4 MiB read bound stays and is reported.
- A process replaces the file between the last comparison and the deletion: Node offers no atomic
  compare-and-delete, so this short window remains and is documented in the core.
- A run that has just built a pair has not recorded it yet: the 24-hour minimum keeps cleanup away.
- Without the new allow rule, Claude Code asks once per call. A denied call is a cleanup failure, and
  no other path is tried.
- Codex runs the helper under the sandbox rules that already apply to the other state operations.

## Acceptance criteria

- [ ] `merge-gate delete-temporary` removes a proven wisdom file, checkpoint, handoff pair and
      delegation pair, and returns `absent` for each when repeated.
- [ ] Unit tests show that the operation keeps a file with a wrong token, a wrong digest, a symlink, a multiply linked file, a file replaced after the first read and
      a path outside the runtime directory.
- [ ] After a call that removed only a pair's snapshot, a repeated call removes the message.
- [ ] One refused item leaves the results of the other items unaffected, and no result contains file
      content or a token.
- [ ] The contract tests show that Phase 6, the sender and the caller use the helper, that every
      retaining return keeps the files, and that no source demands a native delete operation.
- [ ] A test replays the file set of a complete run (two handoff pairs, one delegation pair,
      checkpoint, wisdom file, marker, run record) in the documented call order and finds none of
      these files afterwards. Two more replays end in the caller, one after
      `BLOCKED-USER` and one after an Entry abort that follows the registration, and find none either.
- [ ] The contract tests show that the caller keeps the last handoff while its wisdom file exists and
      repeats no denied deletion.
- [ ] `merge-gate prune-temporary` without `items` changes nothing. With `items` it removes only
      confirmed, unchanged candidates, and it keeps `possibly-suspended`, `unknown`, younger than 24
      hours and unattributed files.
- [ ] A `possibly-suspended` group is removed only when the item states that its own pull
      request is merged or closed. An open, unavailable or mismatched pull request and an `active`
      command-run record keep it. So do a merged pull request that only
      a `presence` event names and a marker younger than 24 hours beside an old wisdom file.
- [ ] A wisdom file with a labelled run token is attributed to the merge gate; one with an unlabelled
      hexadecimal string is not.
- [ ] Prune tests cover a finished run with a `completed` command-run record, an orphaned checkpoint and
      a wisdom file that cannot be removed, whose handoffs then stay. A wisdom file with an unconsumed
      wait record, a `Capacity resume:` line or a pilot handle, but without marker and run record, is
      kept while its pull request is open or unknown.
- [ ] Prune tests cover `Wait state: unconsumed`, `Wait state: consumed` and older files that describe a
      suspension without a state line.
- [ ] The cleanup dry run lists marker and run record of each group, and its question names their
      removal.
- [ ] After a wisdom file is removed, `presence prune` and `merge-gate run-record prune` accept the
      marker and record of that session.
- [ ] The allow-rule set contains `merge-gate delete-temporary` and never
      `merge-gate prune-temporary`.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.
- [ ] Post-merge (maintainer): a completed merge-gate run on Claude Code with the released skill
      and the current allow rules leaves none of its own wisdom, checkpoint, handoff and round delegation
      files.

## Validation plan

- During implementation, run the new test file, `test/merge-gate-report.test.mjs`, the harness test
  and `pnpm test:workflow-contracts` for the changed paths.
- At the candidate's full-suite point, run CI's order: `pnpm agent:check`, `pnpm test`,
  `node build.mjs`, `pnpm test:distribution`.
- Run `pnpm eval all verify` and report the evidence that became stale, by suite. New recordings follow
  the pragmatic test and release policy and are not part of this change.
- Preview the cleanup class read-only against a copy of a runtime directory that holds old
  leftovers and compare the groups with the files.

## Assumptions and open points

- Assumption: whether some Claude Code configuration offers a native delete operation no longer
  matters, because the helper is the only path.
- Assumption: an older group whose text blocks but that has no marker, `wait` event or handoff has no
  source for its pull request and stays permanently.
- Assumption: an unusually worded token line is not recognized, and its file stays.
- Assumption: wisdom files that nothing attributes to the merge gate stay out of scope, since every
  workflow uses the same name pattern. They need a separate issue if they should become removable.
- Assumption: the issue's interim rule not to suggest `effective-flow cleanup` is unnecessary, because
  the cleanup class ships in the same change.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    1 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    1 |
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         2 |    1 |
| Maintainability |        0 |         0 |    1 |

### Findings

- **Architecture, Important:** The handoff proof for wisdom file and checkpoint cost much and served
  almost no case. By user decision, only a token proves them; the mutual naming is gone.
- **Architecture, Important:** The wait marker had no text and was never cleared. Step 9 defines it.
- **Error cases, Important:** With an absent wisdom file, the caller passed a checkpoint it could not
  prove. It now passes only the last handoff.
- **Error cases, Important:** Older files of suspended runs could count as `ended`. Step 11 now
  recognizes their wording.
- **Scope, Important:** The approval view omitted the allow rule and the forge read. It names both now.
- **Scope, Important:** Existing installs prompt until the allow rules are renewed. The plan now names
  this risk, the guide text and the precondition of the post-merge criterion.
- **Testability, Important:** The eval impact covered one suite only. The validation plan now checks all
  suites, and `catalogHint` stays unchanged.
- **Architecture, Note:** A second capacity marker was redundant. The existing `Capacity resume:` line
  serves.
- **Error cases, Note:** The caller would have repeated a denied deletion. Step 8 now forbids it.
- **Scope, Note:** The confirmation did not cover marker and run record. Step 12 now lists them.
- **Maintainability, Note:** Several cores with needed readers were missing from the affected files. They
  are listed now.

### Review history (2026-12-27, effective-flow plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    0 |
| Security        |        0 |         1 |    2 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    3 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         1 |    2 |

#### Findings

- **Error cases, Important:** Caller endings were split by return kind, so an Entry abort left the
  marker, the run record and delegation pairs behind. Step 8 now decides by the state of the wisdom file.
- **Architecture, Important:** The cleanup classes ignored the wait record in the wisdom file. It now
  blocks, and a fixed marker line makes it recognizable.
- **Security, Important:** A handoff alone proved a wisdom file, which fails after a session-ID
  collision. Both files must now name each other.
- **Maintainability, Important:** The source for an open pilot observation was undefined. The handle in
  the wisdom file now blocks on its own.
- **Error cases, Note:** The wisdom file was removed before the delegation pairs it proves. The order
  changed.
- **Error cases, Note:** Incomplete pairs were undefined. Steps 1 and 10 now define them.
- **Security, Note:** The allow-rule rationale overstated the proof. The decision now states its bound.
- **Maintainability, Note:** The shape of confirmed prune items was undefined. Step 9 now fixes it.

A second judgment followed the two user decisions on crashed runs and inline runs:

- **Error cases, Important:** The source of a group's pull-request number could have picked another run's
  pull request from a `presence` event. Step 10 now names the permitted sources.
- **Architecture, Important:** The closed item shape excluded the pull-request state that step 10
  requires. Step 9 now includes it for that class only.
- **Error cases, Note:** Pilot handles and older capacity bindings had no matching rule. They have one now.
- **Maintainability, Note:** After a re-dispatch, the wisdom file could name only a deleted handoff. Every
  dispatch now records its own.
- **Testability, Note:** Two criteria contradicted each other for a wait record with a closed pull request.
  Both are now precise.
- **Security, Note:** The age of a group ignored its marker and run record. Both now count.

## Open points

- No open points.

## Build completion

Completed on 2026-12-27 with `effective-flow build` on the plan's own pull request.

- **Requirement:** a merge-gate run removes its own temporary files on every host, and cleanup offers
  the leftovers of earlier runs.
- **Architecture decisions:** as planned. `merge-gate delete-temporary` and `merge-gate prune-temporary`
  live in `src/scripts/effective-flow-state-merge-gate-temp-core.mjs`. The first is allowlisted for Claude
  Code, the second never is. The generated set now holds 131 allow rules.
- **Affected files:** the planned scripts, prompt sources, guides and tests. The change also touches files
  with pinned lists that name the new core and fragment: `scripts/distribution-smoke.mjs`,
  `evals/merge-gate/suite.config.mjs` and existing contract tests. `docs/user-guide/tools-deliver.md`
  states when cleanup removes a marker and changed with it.

**Deviations from the plan:**

- **Two calls on the caller's final ending (step 8).** The first call removes the checkpoint, the
  delegation pairs and the wisdom file. The last handoff follows in a second call, only once the wisdom
  file is gone. The plan's single call contradicted its own rule to keep the handoff while the wisdom
  file exists. The user chose this order.
- **Denied deletions.** The caller skips only the targets whose deletion was denied, continues with the
  rest and reports every file it leaves. The plan's wording ended the whole cleanup.
- **Order before a removal.** The helper runs its Git guard and the directory check first, then compares
  the file with what it read, then unlinks. `guardedUnlink`, which the plan names, runs Git calls between
  comparison and unlink, so a file rewritten meanwhile could have been deleted.
- **Whole-entry recheck.** Before its first removal, `prune-temporary` compares every file of the entry and
  its marker and run record again, and returns `changed` with nothing deleted on a difference.

**Known limits:**

- A short window remains between the last comparison and the unlink.
- An entry whose own file list exceeds the 64 KiB input limit cannot be pruned.
- Handoff validation is bound to the checkout path. In a moved or copied runtime directory, handoff pairs
  read as `unknown` and stay.

**Test results:**

- The full suite ran once: 9583 tests, 9569 passed, 13 skipped, one failed. A cleanup sentence had lost its
  pinned closing clause. The sentence was corrected, and the changes since then were verified targeted
  with 98 passing tests.
- `pnpm agent:check`, `node build.mjs` and `pnpm test:distribution` exited 0 on the final candidate.
- `pnpm eval all verify` reports no integrity blocker. Evidence is stale for `merge-gate` (19 scenarios),
  `iterate` (8), `next-steps` (21) and `focus` (15). This change made no recordings.
- The cleanup preview ran against a copy of a real runtime directory with old leftovers. It attributed all
  handoff pairs to their runs, offered only ended runs and orphaned pairs older than 24 hours, and changed
  no file.

**Pending post-merge criterion (maintainer):** a completed merge-gate run on Claude Code with the released
skill and the current allow rules leaves none of its own wisdom, checkpoint, handoff and round delegation
files.

## Review findings

**Date:** 2026-12-27
**Reviewer:** `nodejs-reviewer`

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    10 |
| Open / Not implemented |     0 |

The first pass found one Important finding and seven Notes. The re-check confirmed all eight corrections
and added two Notes: one corrected in the cleanup text, one resolved by the deviations recorded above.
