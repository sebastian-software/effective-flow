# Name content staleness in the system-state verdict and allow the two-step orientation read

**Plan status:** Not implemented
**Source:** /effective-flow plan
**Recommended workflow:** Bugfix (`/effective-flow fix`)
**Base branch:** origin/docs/package-6-plan-review

## Approval view

**Intent:** close two wording gaps that the work package 6 acceptance runs on PR #1025 found in
the system-state contracts, as corrections inside that open pull request.

1. **Content staleness in the sync verdict.** The system-state verdict decides only from `check`
   failure keys, so a strict reading gives `no impact` for an entry the change makes inaccurate.
   The verdict will say that `check` keys judge form, budget and links only. When the trigger
   applies, a surface the change leaves wrong or incomplete needs an update even with equal key
   sets. Incomplete means a new domain term or module boundary is missing. The update is written
   and `updated` in standard mode and `blocked` in hidden mode. A statement already wrong or missing
   at the base, which the change neither makes wrong nor edits, is a follow-up.
2. **Two-step orientation read.** The reading contract says "read the layer once … with one
   composite call", but a consumer knows its sections only after reading the entry. The one
   orientation read will be one call, or two: the entry first, then one `read` naming only the
   entry's sections, with the same `cwd`, `tool` and `oid` (or no `oid`, as in the first call).

**Non-goals:**

- No helper change; `check` gets no staleness detection.
- No new consumer: `fix` does not become a layer reader.
- No edit to the archived package 6 plan, to the consumers' orientation sentences, or to the user guide.

**Decisions:**

- Both edits land in lazy fragments, so no `contextBudget` moves.
- The verdict bullet points to the contract's existing owner-judgment sentence rather than restating it.
- The new sentences are pinned and five outdated test titles or comments are corrected in `test/system-state-contract.test.mjs`.
- Delivery: a pull request into the PR #1025 branch.

**Risks:** a too-broad sentence could make every surface `updated` whenever the trigger applies. The wording ties the
update to content the change makes wrong or leaves missing, and "without a trigger, `no impact`"
stays.

## Requirement

The work package 6 acceptance runs recorded two contract-wording follow-ups. They are in the
PR #1025 comments "Package acceptance runs" and "Follow-up acceptance runs: layer update needed".

- **Run 6b (hidden-mode `fix` with a stale glossary entry):**
  - `check` returned the same failure keys at the base and at the head, because an outdated
    statement breaks no form or link rule.
  - The `blocked` verdict came from the orchestrator reading the entry.
  - Read strictly, the Verdict bullet in `src/shared/documentation-sync-contract.md` gives
    `no impact`: it says "judge only the delta" and then defines the delta by `check` keys.
  - Only two rules lead to `blocked`: the general sentence "Whether an enumerated surface is
    genuinely stale is the owner's judgment, not a keyword match." and the hidden-mode writer rule.
  - Run 6a, in standard mode, reached `updated` the same way.
- **Run 1 (`plan` with layer):**
  - The orchestrator needed two `read` calls: the entry first, then the four sections the entry
    named.
  - `src/shared/system-state.md` says "Read the layer once, at the consuming workflow's
    orientation step, with one composite call".
  - Its later-step clause ("A later step of the same run that needs further sections makes one
    further `read`") does not cover the orientation step itself.

The user decided two scope points:

- Both follow-ups go into one plan, delivered onto PR #1025.
- A new domain term or module boundary that the glossary or the architecture overview lacks
  counts as stale content.

**Why Bugfix:** shipped prompt text under `src/` is the product. In both cases its literal reading
produces a wrong verdict, or a contract breach in a correct run. The fix is a minimal wording
correction with pinning regression tests and adds no feature.

## Outcome checkpoint

**Primary source:** sebastian-software/effective-flow, PR #1025 (work package 6, system-state reading layer), acceptance comments of 2026-12-14
**Original outcome:** the system-state contracts describe the behavior the acceptance runs showed to be correct, with no change to helpers, consumers or budgets
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** two sentence-level edits in lazy fragments plus test pins and five corrected test descriptions
**Continuation decision:** none

## Architecture decisions

- **Content judgment is named in the Verdict bullet, not in `check`.**
  - `check` stays a mechanical form, budget and link checker.
  - Detecting stale or missing prose would need semantic comparison. The helper is not meant for
    that: `system-state` owns layout and forms only.
- **State the contract once.**
  - The general rule "Whether an enumerated surface is genuinely stale is the owner's judgment"
    already exists in `src/shared/documentation-sync-contract.md`.
  - The Verdict bullet adds only what is new: what the keys judge, that equal key sets do not prove
    a surface current, what counts as stale for the system state, and that base-era content is a
    follow-up.
  - It then refers back to that sentence and to the Writer bullet.
  - Nothing is copied into `system-state.md`, which already says "The documentation sync contract
    owns the verdicts built on it".
- **The orientation-read rule lives in `system-state.md` "Reading"**, the single owner of read
  order.
  - The section keeps "Read the layer once, at the consuming workflow's orientation step" and
    defines that one read as one call, or two in the entry-first case. The consumers keep "read the
    system state once per `system-state`", which stays anchored to that sentence.
  - Their sentences and the pins of those sentences stay unchanged.

## Affected files

| File                                        | Description                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/documentation-sync-contract.md` | "System-state surfaces", **Verdict** bullet: add the content-judgment clause described in Approach step 1; Trigger and Writer bullets unchanged                                                                                                                                                                                                                                        |
| `src/shared/system-state.md`                | "Reading": keep "Read the layer once, at the consuming workflow's orientation step" and replace its "with one composite call" ending by the rule of Approach step 2; read order and later-step clause unchanged                                                                                                                                                                        |
| `test/system-state-contract.test.mjs`       | pin both new sentences; correct the five test descriptions: the title "…and read it once" and its comment "it names the one `read` call at that step"; the comment "so no consumer reads the layer twice" above "each consumer reads the layer at its orientation step"; the comment "blocks only the change's own keys" and the title "…delta-only verdicts" of the sync-verdict test |

`docs/developer-guide/build-system.md` was checked and needs no change. Its "System-state." bullet
says consumers read "at orientation", and its sentence "`read` is one composite call" describes the
helper operation, which stays true.

## Implementation details

### Approach

1. **Verdict bullet.** In `src/shared/documentation-sync-contract.md`, "System-state surfaces",
   extend the **Verdict** bullet at its end, after the `config-unprovable` sentence that closes with
   "the surface verdict otherwise follows the judgment above", so that pointer keeps its meaning.
   In substance, the new text says:
   - The `check` keys judge form, budget and links only. Equal base and head key sets do not show a
     surface is current.
   - When the trigger applies, the owner's staleness judgment from the enumeration applies to each
     enumerated surface's content. A surface needs an update when the change makes a statement in it wrong, or when the
     change introduces a domain term or module boundary the surface lacks.
   - The **Writer** bullet decides what that means per mode: written and `updated` in standard mode;
     `blocked` in hidden mode, naming the file and the needed change.
   - A statement already wrong or missing at the base, which the change neither makes wrong nor
     edits, is reported as a follow-up beside the verdict, like inherited debt. A statement the
     change edits and leaves wrong is the change's own.

   Keep "Without a trigger each enumerated surface is `no impact`" unchanged. The new text avoids
   the terms "audience", "reading order" and "runnable example", which the ownership guard in
   `test/build-lib.test.mjs` forbids in this file.

2. **Reading section.** In `src/shared/system-state.md`, "Reading", keep "Read the layer once, at
   the consuming workflow's orientation step" and replace its ending "with one composite call":
   that one read is one composite call, or two calls when the needed sections follow only from the
   entry:
   - first a `read` without `sections`;
   - then one `read` naming only the sections the entry points to, with the same `cwd`, `tool` and
     `oid` as the first call (or no `oid` when the first call had none), ignoring the entry fields it
     returns again.

   Keep the read order and the later-step clause.

3. **Tests.** In `test/system-state-contract.test.mjs`, add assertions, each naming its invariant:
   - The Verdict bullet carries the content-judgment clause: keys judge form, budget and links only;
     a wrong or missing statement introduced by the change needs an update; base-era content is a
     follow-up.
   - The reading section carries the exact two-step sentence, including the same `cwd`, `tool` and
     `oid` (or none, as in the first call).
   - The old ending "orientation step, with one composite call" is absent.

   Also correct the the title "…and read it once" and its comment "it names the one `read` call at that step"; the comment "so no consumer reads the layer twice" above "each consumer reads the layer at its orientation step"; the comment "blocks only the change's own keys" and the title "…delta-only verdicts" of the sync-verdict test, so they describe the invariants: the layer is read only at the orientation step,
   with at most the two-step read, and the sync verdict combines the key delta with the content
   judgment.

4. **Formatting.** Format the touched Markdown and test files with the repository formatter.

### Edge cases

- **Untriggered change:** stays `no impact`.
- **Base-era stale statement the change neither makes wrong nor edits:** a follow-up, never
  `blocked` or a required update, even when the change edits the same file elsewhere. This matches
  "judge only the delta".
- **Base-era stale statement the change rewrites and leaves wrong:** the change's own; it needs an
  update.
- **New term or boundary introduced by the change and missing from the layer:** the surface needs
  an update. Standard mode adds the entry, and hidden mode ends `blocked` naming the missing entry.
- **Hidden mode:** the gate writes nothing. A stale surface ends `blocked` with the file and the
  needed change, as run 6b showed.
- **`issue` source in `plan`:** the second orientation read carries the same base `oid`, so it never
  reads the working tree.
- **Consumer that knows its sections up front:** one call remains the norm. The second call is
  allowed, not required.

## Acceptance criteria

- [ ] `src/shared/documentation-sync-contract.md` "System-state surfaces" states four things:
  - `check` keys judge form, budget and links only;
  - when the trigger applies, a surface needs an update when the change makes a statement wrong or introduces a
    domain term or module boundary the surface lacks, even with equal base and head key sets;
  - a statement already wrong or missing at the base that the change neither makes wrong nor
    edits is a follow-up, and the clause sits at the end of the Verdict bullet;
  - the general owner-judgment sentence is referenced, not restated.

  The Trigger and Writer bullets are unchanged in substance.

- [ ] `src/shared/system-state.md` "Reading" allows the two-step orientation read: the entry first,
      then one call naming only the entry's sections with the same `cwd`, `tool` and `oid` (or none, as in
      the first call). "Read the layer once, at the consuming workflow's orientation step" stays, the
      ending "with one composite call" is gone, and the read order and the later-step clause are kept.
- [ ] `test/system-state-contract.test.mjs` passes and contains:
  - pins of both new sentences;
  - an absence assertion for the old ending;
  - the five test descriptions: the title "…and read it once" and its comment "it names the one `read` call at that step"; the comment "so no consumer reads the layer twice" above "each consumer reads the layer at its orientation step"; the comment "blocks only the change's own keys" and the title "…delta-only verdicts" of the sync-verdict test, corrected, with each assertion naming its invariant.
- [ ] No `contextBudget` line changes, and `node build.mjs` reports no budget failure.
- [ ] Nothing changes in these places: `src/scripts/system-state*.mjs`, the consumer tools'
      orientation sentences, the archived package 6 plan, `docs/developer-guide/build-system.md` and
      `docs/user-guide/`.
- [ ] CI order passes at the full-suite point: `pnpm agent:check`, `pnpm test`, `node build.mjs`,
      `pnpm test:distribution`. Any failure is shown to be unrelated to this change.

## Validation plan

- **Targeted test:** `node --test test/system-state-contract.test.mjs` through t3-project. The new
  assertions fail before the wording edits and pass after them.
- **Ownership guard:** `node --test --test-name-pattern "central-skill adapters retain" test/build-lib.test.mjs`
  stays green with the new Verdict text.
- **Workflow-contract selector:**
  `pnpm test:workflow-contracts src/shared/documentation-sync-contract.md src/shared/system-state.md`.
  Status 3 with the marker line means no mapped coverage, not a failure.
- **Build:** `node build.mjs` reports no budget failure, and its
  `Always-loaded core (lines/budget)` report matches the base.
- **Eval evidence:** `pnpm eval <tool> verify` for the five suites, read-only. Expected: visible
  freshness debt in at least `build-context`, whose load set follows lazy pointers from `build` to
  both fragments. It is reported as debt that decides no activation
  (`docs/adr/pragmatic-test-release-policy.md`), not as a regression.
- **Full suite:** in CI order at the final point. The known root-container foreign-owner failure
  from the acceptance runs is classified, not repaired.

## Assumptions and open points

- **Delivery:** decided by the user. The pull request goes into the PR #1025 branch
  (`docs/package-6-plan-review`) and merges before #1025.
- **User guide:** `docs/user-guide/tools-understand.md` says the gate "judges the three files like
  any other documentation surface". That stays true, so the guide needs no change.
- **Out of scope:** the run-mechanics notes from the acceptance comments (worktree base from an
  environment variable, leaves spawned without an effort setting). They are run-driving
  observations, not contract gaps.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    1 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    2 |
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    2 |

### Findings

- **Testability, Important (incorporated):** the ownership-guard check used a test-name pattern that does not select the test holding the forbidden-term assertion; the validation plan now runs "central-skill adapters retain".
- **Maintainability, Note (incorporated):** the sync-verdict test's comment ("blocks only the change's own keys") and title ("…delta-only verdicts") also become outdated; both join the test corrections.
- **Maintainability, Note (incorporated):** the approval view, approach and acceptance criteria counted the test corrections differently; all three now list the same five items.
- **Architecture, Note (incorporated):** dropping "once" would have left the consumers' "once per `system-state`" without an anchor; the sentence now keeps "Read the layer once, at the consuming workflow's orientation step" and defines that read as one or two calls.
- **Error cases, Note (incorporated):** "triggered surface" was undefined and the insertion point could detach the `config-unprovable` back-pointer; the text now says "when the trigger applies" and the clause goes at the end of the Verdict bullet.
- **Error cases, Note (incorporated):** "untouched by the change" was ambiguous between file and statement; the rule now reads "a statement already wrong or missing at the base, which the change neither makes wrong nor edits", with both edge cases spelled out.

### Review history (2026-12-14, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    1 |
| Testability     |        0 |         1 |    1 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    1 |

#### Findings

- **Testability, Important (incorporated):** the validation plan expected no eval evidence debt, but the eval load set follows lazy pointers transitively, so `build-context` reaches both fragments. The validation plan now expects that debt and reports it as non-activating.
- **Maintainability, Note (incorporated):** a third outdated test comment ("it names the one `read` call at that step") was missing from the test corrections; it is now listed.
- **Error cases, Note (incorporated):** "the same `oid`" was unclear for a first call without `oid`; the wording now says "or none, as in the first call".
- **Testability, Note (incorporated):** the ownership guard in `test/build-lib.test.mjs` forbids some terms in the sync contract; Approach step 1 names them and the validation plan runs that guard.

## Open points

- No open points.
