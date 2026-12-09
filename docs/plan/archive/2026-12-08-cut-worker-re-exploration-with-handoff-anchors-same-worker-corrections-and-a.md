# Cut worker re-exploration with handoff anchors, same-worker corrections and a tool-based edit path

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

An analysis of the subagent transcripts from one real `fix` run (session `de29d18a-…`, thread
"Merge Gate Waits on Custom Git Hosts") found that its three writing implementer workers used 64,
88 and 92 tool calls. Readers, the doc writer and the validator stayed between 13 and 23 calls. The
three causes:

1. **Re-exploration.** Each implementer began with 30–40 read-only calls (`grep`, `sed -n`
   ranges). These calls rediscovered code that the orchestrator's codebase-examination subagent
   and the orchestrator itself had already located. The handoff carried the objective, the roots
   and the scoped paths, but no locations.
2. **Fresh correction workers.** Packet B left two gaps, and the validator then failed one
   contract test. A new, fresh "incorporation pass" worker was started. It re-read the work of
   packets A and B (92 calls, 18 minutes) instead of continuing the workers that wrote the affected
   paths.
3. **Shell edits.** The workers read with `sed -n` and changed files through
   `python3 - <<EOF … s.replace(old, new)` heredocs instead of Read plus Edit. A `sed -n` read does
   not satisfy Claude Code's read-before-edit rule. The shell route hides diffs from the host UI,
   bypasses the harness's stale-file check and skips edit hooks. A likely contributor is guidance
   in the subagent's context that, in bypass-permissions mode, explicitly allows `cat`/`sed -n`
   reads and "sed, heredocs, or short scripts" for edits. One worker also wrote a scratch file
   outside its permitted roots.

The goal is to cut repeated worker work without weakening the leaf-executor contract,
Quality-only corrections, the bounded correction rounds, the tier rules, the pilot measurement,
the model-selection checks or the release policy for new execution paths:

- **A. Handoff anchors.** The worker handoff carries the anchors the orchestrator already holds.
- **B. Same-worker corrections.** A correction continues the Quality worker that owns the affected
  paths, with its context intact, where that is safe. Otherwise a fresh Quality spawn follows, as
  today. B ships **dormant** and is switched on by a separate change after its host acceptance.
- **C. Tool-based edit path.** Writing workers read ranges with the harness's file-read tool and
  change files with its edit and write tools. A declared scripted bulk change is the only
  exception.

Classification: **Feature**. The change alters shipped orchestration behavior (handoff content,
correction dispatch and worker editing). It is neither a fix of a broken contract nor a
behavior-preserving restructuring.

## Outcome checkpoint

**Primary source:** user request in this session after a transcript analysis of the `fix` run in
thread "Merge Gate Waits on Custom Git Hosts". The implementers used 64, 88 and 92 tool calls and
made 30–40 reads before their first write; a fresh 92-call incorporation worker followed; the
workers edited through the shell.
**Original outcome:**

- A writing worker receives the anchors its orchestrator holds.
- Same-worker correction is specified, tested and shipped dormant, ready for activation after
  host acceptance.
- Writing workers edit through the harness's edit and write tools, with a declared scripted bulk
  change as the only exception.
- The leaf contract, Quality-only corrections, correction-round bounds, tier rules, pilot metrics,
  model-selection checks and the release policy stay intact.

**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:**

- one handoff clause in the delegation mandate and the router, plus per-site anchor sources;
- one dormant lazy `same-worker-correction` fragment loaded at the correction rules of `fix`,
  `refactor` and `build-delegated-run`, with aligned sentences in execution profiles, model
  selection, subagent progress and pilot measurement;
- one new eager write-worker fragment.

**Continuation decision:** none

## Architecture decisions

### A. Handoff anchors

- **Anchors are a handoff field** (user decision: mandate plus spawn sites). The field list in
  `delegation-mandate.md` gains one clause, and the router copy in `src/SKILL.md` gains the same
  clause. One shared test assertion checks both, so they cannot drift.
- **Form.** An anchor is a repository-relative path plus a symbol, heading or test title, with a
  line number as a hint. It may carry a staleness label saying where it was found (for example
  "found in the user's checkout before the worktree existed"). The label is information only, never
  a location.
- **Who checks** (user decision: the worker).
  - The worker resolves each anchor path against its own execution root and checks the anchor with
    its first read of that file. When the anchor no longer matches, it searches on its own.
  - It drops an anchor path that is absolute, contains `..` or resolves through a symlink out of
    the execution root. Its result names a dropped anchor and any anchor it could not resolve.
  - The orchestrator does not recheck anchors, so the parent context gains no lookup per anchor.
- **Scope.** Anchors are starting points, not scope limits. The scoped paths and ownership still
  define the scope. The orchestrator forwards only anchors it already holds and runs no
  exploration just to produce them. The writing spawn sites name only their anchor source.

### B. Same-worker correction (dormant)

- **Name and home.** The mechanism is called **same-worker correction**. It is distinct from:
  - the Fast→Quality retained-state continuation,
  - `scope-growth-continuation`,
  - outcome continuation,
  - the build-run same-agent continuation,
  - a keyword-recovery resume.

  The fragment says so in one sentence. It lives in a new lazy fragment `same-worker-correction`,
  loaded only at the Quality-only correction rules of `fix`, `refactor` and
  `build-delegated-run`. These three have the execution-profile selection and the diff baseline the
  conditions need. `maintain` is left out (see "Assumptions and open points"). `completion-protocol.md` stays
  unchanged: it is eager in 19 tools and the build runner, most of which run no writing correction.
  The fragment is harness-neutral, and a send-message continuation is only an example.

- **Dormant until host acceptance** (user decision, following
  `docs/adr/pragmatic-test-release-policy.md:103-104` and the build-runner precedent in
  `src/tools/build.md:145`).
  - The fragment opens with a current-route line: fresh Quality spawn only; same-worker correction
    stays dormant until its host acceptance passes, and no worker is continued.
  - The fragment, its tests, the aligned sentences and the ADR merge now.
  - A separate reviewed change replaces that line after a recorded host acceptance. The reference
    tree is the post-phase render each site already takes, so activation adds no capture point; it
    only confirms that the writing spawn sites keep each worker's handle from the spawn result.
- **Owner.** Each correction item has exactly one owner: the last worker that wrote the item's
  paths in this run, meaning the worker whose handoff ownership covers those paths and whose
  returned changed-path list, or the phase delta attributed to it, names them. If no single worker
  matches, or the evidence is ambiguous, the item has no owner and goes to the fresh spawn.
- **Conditions.** The orchestrator continues an owner only when every condition holds; otherwise,
  or when evidence is missing, it fails closed to a fresh Quality spawn.

  | Condition                                                                                                                                                                                                                                                                                                            | Evidence                                                                                                                                                                                                                                                                                            |
  | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | The host offers a permitted way to address a finished worker with its context.                                                                                                                                                                                                                                       | The continuation tool is present and permitted, and the worker's address or handle was kept from its spawn result.                                                                                                                                                                                  |
  | The orchestrator can wait for the continued worker (user decision). A top-level orchestrator may wait for its completion notification like any background child. A delegated orchestrator (none runs today; the `build` runner is dormant) needs a blocking form and must not end its turn while a child is pending. | Orchestrator level plus the host mechanism's form.                                                                                                                                                                                                                                                  |
  | The worker was dispatched natively. A T3 delegation-transport child starts fresh and cannot be continued.                                                                                                                                                                                                            | The retained dispatch route.                                                                                                                                                                                                                                                                        |
  | The worker returned `DONE`.                                                                                                                                                                                                                                                                                          | The terminal result.                                                                                                                                                                                                                                                                                |
  | The worker ran as Quality, never Fast.                                                                                                                                                                                                                                                                               | The retained profile selection.                                                                                                                                                                                                                                                                     |
  | The worker's tier selection meets the correction's tier floor, and no tier move is needed.                                                                                                                                                                                                                           | `model-tiers` rules with the retained selection.                                                                                                                                                                                                                                                    |
  | The worker's owned paths contain no changes the run cannot attribute.                                                                                                                                                                                                                                                | The diff-baseline render the site already takes after the worker's phase (its retained `currentTree`), and one unscoped delta since that tree, taken at a single quiet point before any continuation of the pass. Every delta entry in the owner's paths must map to a named later step of the run. |
  | The host reported no context exhaustion for the worker.                                                                                                                                                                                                                                                              | A host signal, or an `ABORT` that cites context.                                                                                                                                                                                                                                                    |

- **Message.** Before sending, the orchestrator revalidates the execution receipt
  (`worktree-integration`). The continuation message carries:
  - the correction items with their anchors,
  - the current failing evidence,
  - the owned paths changed since the worker's last turn,
  - the site's mandatory correction-handoff additions verbatim (for example `refactor`'s Phase 2
    baseline evidence and "change only structure").
- **Ordering.** All owner deltas come from that one unscoped delta render; no scoped render is
  written to the run's `dir`, so later consumers keep the full path list and the delta render
  directly follows its cumulative render. Owner continuations may run in parallel only on disjoint
  owned paths. The fresh
  spawn for unowned or cross-owner items starts only after every continuation of that pass has
  returned, and after a fresh diff-baseline render.
- **Failures.**
  - A continuation the host refuses or cannot deliver (worker not addressable, handle expired,
    tool error) goes at once to a fresh Quality spawn. It counts no extra round and starts no
    retry escalation.
  - A delivered continuation whose worker returns without a keyword follows the existing
    resume-once and retry escalation of `completion-protocol`.
- **Out of scope.** Corrections started by other workflows (`iterate`, `merge-gate`,
  `apply-review`) run in another orchestrator, where the original worker cannot be addressed. They
  stay fresh Quality spawns.
- **Bookkeeping** (user decision: a round is a pass).
  - One correction round is one logical correction pass, however many dispatches it uses
    (continuations plus at most one fresh spawn). It counts once toward the bound of "Goal-driven
    completion control" and once in `qualityCorrectionRounds`.
  - The pilot definition changes from "dispatched Quality correction spawns" to "dispatched
    Quality correction passes". While B is dormant, a pass is one spawn, as today, so records stay
    comparable.
  - For model selection, a same-worker correction is the same attempt: no `retry: true`, the
    selection is kept, and its continued turns must be covered by the terminal result check ("an
    earlier check does not cover a resume").
  - For progress, it is a new dispatch with its own allowance of one checkpoint. It is not a
    keyword-recovery resume.
- **Execution-profile rules: one sentence, no new table row.** `execution-profiles.md` keeps
  "every newly spawned … correction … is Quality-only". It gains one sentence: a correction
  continued in the owning Quality worker is Quality and no new attempt, and a Fast worker is never
  continued. The frozen rule table and `EXECUTION_PROFILE_EXPECTED.rules` in `build-lib.mjs` stay
  unchanged.
- **The leaf contract is untouched.** Continuation is an orchestrator action. Workers still start
  nothing, and progress still never authorizes a resume.

### C. Edit path

- **A new eager write-worker fragment `worker-edit-path`** (user decision: Edit preferred, bulk
  allowed). It is included by every worker whose `claude.tools` contains `Edit` or `Write`, among
  them `merge-conflict-resolver` and `code-documenter`, and by no other agent or tool
  (`code-validator` and the reviewers are excluded).
- **Insertion point.** The include sits directly after the `delegation-mandate` include, and
  after `worker-git-history` where a worker has it. In `merge-conflict-resolver`, which has no
  `worker-git-history` include, it therefore sits between `delegation-mandate` and
  `skill-discovery`. Its rendered neighbours differ there, so the native baseline proof declares a
  resolver-specific delta beside the general one.
- **The rule.**
  - Read with the harness's file-read tool where the harness offers one. Read only the needed range
    of a large file, for example Claude Code `Read` with `offset`/`limit`.
  - Change and create files with the harness's edit and write tools, for example Claude Code
    `Edit`/`Write` or Codex `apply_patch`, never through shell redirection.
  - This applies even when host or tool-server guidance permits shell or script edits.
  - **Exception:** a scripted mechanical change across many files is allowed only when each
    replacement is asserted as unique or counted, the script changes only files inside the
    execution root, and the result names the script's purpose and the touched files.
  - Formatter, build or code-generator output is project-command output, not an edit.
  - Deleting, renaming and staging through version control (`git rm`, `git mv`, `git add`) inside
    the execution root is a file operation, not an edit.
- **Temporary files.** The one exception to the handoff's write limits for the worker's own direct
  writes is a newly created private directory in the host's temporary directory (for example
  `mktemp -d`). It is removed before `DONE` or `ABORT`. Any other direct write outside the
  execution and runtime-state roots is the violation from the incident. Writes by project commands
  the worker runs (test temporary directories, caches, runner artifacts) fall under the handoff's
  command authority, not under this rule.

### Ownership

All changes are Effective Flow orchestration. No centrally owned playbook is copied, and
`skill-ownership.json` stays unchanged.

## Affected files

| File                                                                         | Description                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/delegation-mandate.md`                                           | Anchor clause in the handoff field list of the leaf-executor bullet.                                                                                                                                                                                                                                                                                                      |
| `src/SKILL.md`                                                               | The same anchor clause in the router's handoff field list (line 51).                                                                                                                                                                                                                                                                                                      |
| `src/tools/fix.md`                                                           | Phase 3 step 3: name the root-cause locations as the anchor source. Rules section: lazy-include pointer to `same-worker-correction` at the Quality-only correction rule.                                                                                                                                                                                                  |
| `src/tools/refactor.md`                                                      | Name the analysis or baseline locations as the anchor source in the implementer handoff (about lines 310–315). Add the pointer at the correction rule. Reword "each Phase 3 pass of this loop is a new correction" (about line 422) so that it does not imply a fresh spawn.                                                                                              |
| `src/shared/build-delegated-run.md`                                          | Name the plan's Affected files plus the examination findings as the anchor source in the initial-implementation handoff (about lines 195–198). Add the pointer at the Quality-only correction rule (about line 548).                                                                                                                                                      |
| `src/tools/docs.md`                                                          | Add the plan's code and doc contexts as the anchor source to the handoff list (about line 280).                                                                                                                                                                                                                                                                           |
| `src/tools/maintain.md`                                                      | Add the anchor source to `maintain/api-adaptation`: the breaking-change sites the skill reported, if any. No correction pointer (see "Assumptions and open points").                                                                                                                                                                                                      |
| `src/shared/same-worker-correction.md` (new, lazy, dormant)                  | Current-route line plus the B rules above: name and distinctions, owner, condition table with evidence, message, ordering, failures, out-of-scope, bookkeeping.                                                                                                                                                                                                           |
| `src/shared/execution-profiles.md`                                           | One sentence beside "Every newly spawned retry …". The table stays unchanged.                                                                                                                                                                                                                                                                                             |
| `src/shared/model-selection.md`                                              | One sentence in step 2: same-worker correction is the same attempt (no `retry: true`, selection kept, continued turns inside the checked coverage).                                                                                                                                                                                                                       |
| `src/shared/subagent-progress.md`                                            | One sentence: same-worker correction is not a keyword-recovery resume and opens a new dispatch association with one checkpoint allowance.                                                                                                                                                                                                                                 |
| `src/shared/pilot-measurement-workflow.md`                                   | Redefine `qualityCorrectionRounds` (line 257) as dispatched Quality correction passes. Align the sentence near lines 188–189.                                                                                                                                                                                                                                             |
| `src/shared/goal-completion.md`                                              | One clause at the correction-round bound: a round is one logical correction pass, however many dispatches it uses.                                                                                                                                                                                                                                                        |
| `src/shared/worker-edit-path.md` (new, eager)                                | The edit-path rule, the bulk exception and the temporary-directory exception, about six lines.                                                                                                                                                                                                                                                                            |
| `src/agents/*.md` (workers with `Edit` or `Write`)                           | Eager `worker-edit-path` include at the fixed insertion point.                                                                                                                                                                                                                                                                                                            |
| `scripts/compare-native-agent-baseline.mjs`                                  | Three new declared body deltas in `EXPECTED_NATIVE_DELTAS`: the mandate anchor clause, the `worker-edit-path` paragraph after `worker-git-history`, and the resolver-specific `worker-edit-path` paragraph between the mandate and `skill-discovery`.                                                                                                                     |
| `test/execution-profile-rendering.test.mjs`                                  | Update the pinned baseline-proof stdout lines (about lines 534–560).                                                                                                                                                                                                                                                                                                      |
| `test/delegation-mandate-contract.test.mjs`                                  | Pin the anchor clause, including the execution-root resolution and the dropped-path rule, in the shared handoff assertion covering both the mandate and `SKILL.md`.                                                                                                                                                                                                       |
| `test/worker-edit-path-contract.test.mjs` (new)                              | Roster: every agent with `Edit` or `Write` includes the fragment eagerly, at the fixed position, and nothing else does. Also pins the bulk-exception conditions, the "even when … guidance permits" sentence, the version-control file-operation sentence and the private-temporary-directory exception.                                                                  |
| `test/same-worker-correction-contract.test.mjs` (new)                        | Pins the dormant current-route line and that exactly `fix`, `refactor` and `build-delegated-run` load the fragment. Also pins the condition table rows (Fast never continued, T3 transport excluded, the waiting rule, tier floor, attribution evidence), the owner definition, the ordering, both failure branches, the out-of-scope rule and the bookkeeping sentences. |
| `test/workflow-contracts.test.mjs` and other tests pinning touched sentences | Update the pins on the touched correction rules, spawn sites, the execution-profile sentence, the goal-completion clause and the pilot definition.                                                                                                                                                                                                                        |
| `src/tools/*.md` frontmatter `contextBudget`                                 | Adjust only where the `node build.mjs` report flags a touched tool.                                                                                                                                                                                                                                                                                                       |
| `docs/adr/same-worker-correction.md` (new)                                   | ADR with Status "Dormant until host acceptance". It records the decision, the limits (Fast, T3 transport, delegated orchestrators without a blocking form, tier moves, unowned items, cross-workflow corrections), the pass-based round counting and the activation procedure.                                                                                            |
| `docs/developer-guide/model-tiering-pilot-protocol.md`                       | Mirror the pass-based `qualityCorrectionRounds` definition.                                                                                                                                                                                                                                                                                                               |
| `docs/developer-guide/build-system.md`                                       | Mention `worker-edit-path` beside `worker-git-history` and the new baseline-proof deltas, if that guide lists them ("Baseline proof").                                                                                                                                                                                                                                    |

## Implementation details

### Approach

1. **Probe in a scratch repository first.** These are short probes in a scratch repository, not
   product tests, and their results go in the PR description. They decide only which examples the prose
   names; runtime evidence decides behavior.
   - Does a Claude Code `Read` with `offset`/`limit` satisfy `Edit`'s read-before-edit rule?
   - How does Claude Code continue a finished general-purpose subagent, and in which form does the
     result arrive (notification or blocking)?
   - Does a finished Codex native agent accept further input?
   - Where does the shell-edit guidance in a subagent's context come from (host or an MCP server's
     instructions)?
2. **Anchors (A).** Add the anchor clause to `delegation-mandate.md` and `src/SKILL.md`, keeping
   the bullet order (the test pins the await rule before the handoff rule). Add the shared pin and
   one anchor-source phrase per writing spawn site.
3. **Same-worker correction (B).** Write `same-worker-correction.md` with the dormant current-route
   line first, then the rules in the order of "B. Same-worker correction". Wire the lazy-include
   with a `when:` line at the Quality-only correction rule of `fix`, `refactor` and
   `build-delegated-run`.
4. **Aligned sentences (B).** Add the clarifications to `execution-profiles.md`,
   `model-selection.md`, `subagent-progress.md`, `goal-completion.md` and
   `pilot-measurement-workflow.md`, and reword the `refactor` sentence.
5. **Edit path (C).** Write `worker-edit-path.md` and include it at the fixed insertion point in
   every agent with `Edit` or `Write`. Add the roster contract test.
6. **Baseline proof.** Declare the three new worker-body deltas in
   `scripts/compare-native-agent-baseline.mjs` and update the pinned stdout in
   `test/execution-profile-rendering.test.mjs`.
7. **Docs and guards.** Write the ADR, mirror the pilot definition in the protocol guide, and
   update `build-system.md`. Run `node build.mjs` and adjust any `contextBudget` it flags (built
   count plus up to ten lines).

### Edge cases

- **Parallel packets edit the same file:** line hints drift. Anchors lead with a symbol or heading,
  and the line number is only a hint. An item touching two owners' paths has no single owner and
  goes to the fresh spawn.
- **Anchor no longer matches, or no longer exists:** the worker locates the symbol or heading on
  its own and treats the anchor as a hint only. A symbol that no longer exists is named in its
  result. A stale anchor never widens or narrows the scope.
- **Anchor found outside the execution root** (the `fix` investigation runs in the user's checkout
  before the worktree exists): the repository-relative path is resolved against the execution
  root. An absolute, `..` or symlink-escaping path is dropped and named.
- **Worker ran as Fast, or was dispatched through the T3 transport:** it is never continued; a
  fresh Quality spawn follows.
- **Several owners pending in a top-level orchestrator:** it waits for all of their notifications
  before the fresh cross-owner spawn starts, as for any background children.
- **Delegated orchestrator with only an asynchronous continuation:** it does not qualify and uses a
  fresh foreground Quality spawn.
- **Correction needs a tier move, or the worker ran below the role default:** fresh Quality spawn
  at the required tier.
- **Owned paths changed since the worker's last turn:** each change must map to a named later step
  (documentation sync, formatter). Otherwise the condition fails closed to a fresh spawn.
- **Host refuses the continuation:** immediate fresh spawn, with no extra round and no retry
  escalation.
- **Correction bound reached:** a pass counts once whatever its dispatches. The existing escalation
  to the user applies.
- **Dormant period:** the fragment loads at the correction rules but its current-route line routes
  every correction to a fresh Quality spawn, exactly as today.
- **Bulk change across many files:** allowed only under the declared conditions. An undeclared
  script edit is a contract violation that review and validation may report.
- **Codex or a portable host without a file-read tool:** the read rule applies only where such a
  tool exists. The edit rule maps to the harness's edit mechanism.

## Acceptance criteria

- [ ] `delegation-mandate.md` and `src/SKILL.md` name anchors in their handoff field lists, and
      the shared assertion in `test/delegation-mandate-contract.test.mjs` pins the clause for both
      files. The clause states:
  - a repository-relative path resolved against the worker's execution root, with absolute, `..`
    and escaping paths dropped and named;
  - a symbol, heading or test title, with a line hint;
  - an optional staleness label that is never a location;
  - checked by the worker on its first read;
  - starting points, not scope.
- [ ] The writing spawn sites in `fix`, `refactor`, `build-delegated-run`, `docs` and `maintain`
      each name their anchor source in exactly one phrase. A contract test pins each phrase.
- [ ] `src/shared/same-worker-correction.md` exists, opens with the dormant current-route line, is
      loaded lazily only by `fix`, `refactor` and `build-delegated-run`, and contains every rule of
      "B. Same-worker correction". `test/same-worker-correction-contract.test.mjs` enforces this.
- [ ] `src/shared/completion-protocol.md` is byte-identical to `develop`.
- [ ] `execution-profiles.md` carries the same-worker sentence. Its rule table and
      `EXECUTION_PROFILE_EXPECTED.rules` are unchanged.
- [ ] Each aligned file carries its clarification:
  - `model-selection.md`, `subagent-progress.md` and `goal-completion.md` carry theirs;
  - `pilot-measurement-workflow.md` defines `qualityCorrectionRounds` as dispatched Quality
    correction passes;
  - `docs/developer-guide/model-tiering-pilot-protocol.md` mirrors that definition.
- [ ] `src/shared/worker-edit-path.md` is included eagerly, at the fixed insertion point, by exactly
      the agents whose `claude.tools` contains `Edit` or `Write`, and by nothing else.
      `test/worker-edit-path-contract.test.mjs` enforces this, the bulk exception, the
      version-control file-operation sentence and the private-temporary-directory exception.
- [ ] The native baseline proof declares exactly the three new body deltas, and
      `test/execution-profile-rendering.test.mjs` passes with the updated pinned stdout.
- [ ] `docs/adr/same-worker-correction.md` exists. It has Status "Dormant until host acceptance",
      Context, Decision, Consequences and the activation procedure.
- [ ] The CI order passes: `pnpm agent:check`, `pnpm test`, `node build.mjs` (including the
      `contextBudget` and execution-profile guards), `pnpm test:distribution`.
- [ ] `pnpm eval <suite> verify` reports no integrity error for every suite whose load set
      changed. The PR reports the resulting freshness debt per the pragmatic test and release
      policy.
- [ ] Post-merge (maintainer): one real `build` or `fix` run on T3 Code with the Claude driver
      passes when its subagent transcripts show both of these. The record names the host version
      and, for observation only, the reads before the first write per implementer against the
      baseline of 30–40.
  - the implementer handoff carries anchors;
  - no file was changed through a shell or script rewrite other than a declared bulk change.
- [ ] Post-merge (maintainer): activating same-worker correction is a separate change, made only
      after a recorded host acceptance on T3 Code with the Claude driver. That acceptance must
      contain at least one correction that qualifies and was continued, and it names the host
      version. A run without a qualifying correction is recorded as "not exercised", not as
      passed.

## Validation plan

- Step 1 probes, recorded in the PR description.
- Contract tests:
  - `delegation-mandate-contract` (updated),
  - `worker-edit-path-contract` and `same-worker-correction-contract` (new),
  - the `workflow-contracts` pins for the touched correction rules, spawn sites and aligned
    sentences.
- Baseline proof: `scripts/compare-native-agent-baseline.mjs` with its three new declared deltas,
  through `test/execution-profile-rendering.test.mjs`.
- Build guards: `node build.mjs` (include resolution, lazy-include wiring, `contextBudget`, the
  frozen execution-profile table, portable rendering of the new include).
- Distribution: `pnpm test:distribution`, so both new fragments ship in all three targets.
- Eval integrity: `pnpm eval <suite> verify` (read-only) for each suite whose load set changed.
  `SKILL.md` and the mandate likely touch all five. Re-recording is optional per the policy.
- Post-merge transcript checks as in the acceptance criteria, evaluated the way this session's
  analysis was: calls per subagent, reads before the first write, Edit compared with script
  writes, and continuation compared with fresh spawn per correction.

## Assumptions and open points

- **Assumption (step 1 probe):** a Claude Code `Read` with `offset`/`limit` satisfies `Edit`'s
  read-before-edit rule. If it does not, the fragment requires one range read with `Read` before
  the first `Edit`. The bulk exception stays the fallback for very large files.
- **Assumption (step 1 probe):** Claude Code can continue a finished subagent, and its result
  arrives as a notification a top-level orchestrator can wait for. Starting evidence: Claude Code's
  `Agent` tool description documents continuing a spawned agent with its context intact through
  `SendMessage` and the agent's ID. If not, the condition table
  fails closed, and activation does not happen until a host qualifies.
- **Assumption (step 1 probe):** a finished Codex native agent accepts further input until it is
  closed. If not, Codex always takes the fresh-spawn branch.
- **Assumption:** the shell-edit guidance in the subagent's context contributed to the shell
  edits. Starting evidence: in bypass-permissions mode Claude Code adds a host reminder that
  suggests `cat`, `sed`, heredocs and short scripts for reads and small edits. The step 1 probe
  confirms whether subagents receive it, and the post-merge check shows whether the
  fragment's "even when … guidance permits" sentence is enough.
- **Assumption:** continuing a worker with a large context is cheaper than re-exploration, because
  the transcript is cached and the analyzed fresh pass needed 92 calls. The activation acceptance
  observes this.
- **Deliberately not included:** removing count literals from prose (for example "It writes 97
  allow rules"). They guard against drift, and the expected gain is small.
- **Deliberately not included:** a behavioral eval scenario for same-worker correction. No suite
  simulates multi-turn worker continuation. The activation acceptance covers it.
- **Deliberately not included (user decision):** same-worker correction in `maintain`. `maintain`
  has neither an execution-profile selection nor a diff baseline, and its group step changes the
  manifest and lockfile before the adaptation worker runs, so every continuation there would fail
  closed. Adaptation follow-ups stay fresh spawns. Including it later needs its own evidence
  definition: a profile-less worker counting as Quality, and attribution against the group's
  pre-state with the version-jump paths counted as the run's own steps.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         9 |    2 |
| Security        |        0 |         2 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         9 |    5 |
| Testability     |        0 |         6 |    5 |
| Scope           |        0 |         1 |    2 |
| Maintainability |        0 |         1 |    6 |

### Findings

Four passes:

1. a full gap-and-review judgment;
2. a scoped re-check after the batch answer on anchor checking;
3. a deep interactive review with three user decisions;
4. a deep interactive review after the user decided to keep `maintain` out.

All findings are incorporated except one, which the user decided against (`maintain` stays out of same-worker correction).

- Pass 1 and 2, Important, all incorporated except the last:
  - Error cases: continuation inside a delegated orchestrator must be waited for. Incorporated as
    the waiting condition.
  - Maintainability: the rules would have loaded through the eager `completion-protocol`.
    Incorporated as a lazy fragment; `completion-protocol` stays unchanged.
  - Testability: `qualityCorrectionRounds` counted spawns only. Incorporated as pass-based
    counting.
  - Error cases: continuations could escape the round bound. Incorporated: a pass counts once.
  - Architecture: keeping the selection conflicts with tier floors and moves. Incorporated as the
    tier condition.
  - Scope: `src/SKILL.md` repeats the handoff list. Incorporated: both copies change under one
    assertion.
  - Testability: a new execution-profile row would fail the frozen build guard. Incorporated: one
    sentence, no row.
  - Architecture: edit-path roster and harness fit. Incorporated as the `Edit`/`Write` roster and
    the read-tool condition.
  - Architecture: shell edits undiagnosed. Incorporated as a named likely cause, the "even when …
    guidance permits" sentence and a probe.
  - Error cases: a continued worker's progress would be discarded. Incorporated: it is a new
    dispatch for progress.
  - Architecture: owner routing lacked evidence. Incorporated as the evidence column.
  - Security: anchors from the user's checkout could lead outside the execution root. Incorporated
    as repository-relative resolution against the execution root.
  - Architecture: in `maintain`, continuation could never fire. Not incorporated; the user
    decided to keep `maintain` out (see "Assumptions and open points").
- Pass 3, Important, decisions:
  - Architecture: B would switch on a new execution path before host acceptance. Decision: ship
    dormant, activate after recorded acceptance.
  - Architecture: requiring a blocking wait would disable B on Claude Code. Decision: a top-level
    orchestrator may wait for the notification; delegated orchestrators need a blocking form.
  - Testability: per-owner dispatch would multiply rounds and skew the pilot metric. Decision: a
    round is a logical pass.
- Pass 3, Important, incorporated directly:
  - Testability: the native baseline proof would fail on the new worker-body content. Added the
    declared deltas and the pinned stdout.
  - Error cases: parallel continuations could collide with the cross-owner spawn. Added ordering.
  - Error cases: the attribution evidence had no reference point. Added the scoped render at
    return and a delta before continuation.
  - Error cases: owner routing was ambiguous after a fresh correction worker. Added "last writer"
    ownership and aligned the profile sentence.
  - Error cases: host refusal was mixed with worker failure. Added the address-retention evidence
    and an immediate fresh spawn on refusal.
  - Architecture: the continuation message lacked site additions and receipt revalidation. Added
    both.
  - Security: the temporary-file rule allowed writes outside the roots. Restricted to a private
    temporary directory removed before the result.
  - Testability: the post-merge criterion could pass vacuously. Now requires at least one
    qualifying correction, otherwise "not exercised".
- Notes, all incorporated:
  - pass 1 and 2:
    - the orchestrator does not recheck anchors;
    - `maintain`'s anchor source is the reported breaking-change sites;
    - the message lists the paths changed since the worker's last turn;
    - eval verification covers every suite whose load set changed;
    - the criteria pass or fail, with the reads count for observation only;
    - temporary files stay out of the execution root;
    - the `refactor` sentence is reworded;
    - cross-workflow corrections stay fresh;
    - "resume" and "new dispatch" are reconciled;
    - a bulk script changes only files in the root;
    - the count of tools including the fragment is corrected;
    - unresolvable anchors are named in the result;
  - pass 3:
    - a distinct term, "same-worker correction";
    - corrected probe numbering, now scratch-repository probes;
    - the origin of the shell-edit guidance is recorded;
    - escaping anchor paths are dropped.
- Pass 4, Important, incorporated directly:
  - Testability: one delta could not insert `worker-edit-path` in `merge-conflict-resolver`, whose
    neighbours differ. Fixed the insertion point and declared a third, resolver-specific delta.
  - Architecture: the attribution evidence needed a capture before the lazy fragment loads. The
    reference tree is now the existing post-phase render; activation only confirms handle
    retention.
  - Error cases: per-owner scoped renders would overwrite the run's path list and break the delta
    rule. Replaced by one unscoped delta at a single quiet point.
  - Error cases: the edit-path rule left no room for `git rm`, `git mv` and `git add`. Added the
    version-control file-operation sentence and its pin.
- Pass 4, Notes, all incorporated:
  - the temporary-file rule covers only the worker's own direct writes;
  - owner identification names its evidence;
  - the flattened acceptance criteria are rewritten as nested lists;
  - the summary table is recomputed (one Note had been missed);
  - the step 1 probes record their starting evidence.

## Open points

- No open points.

## Build completion

**Date:** 2026-12-08

### Requirement

Implemented as planned: parts A (handoff anchors), B (same-worker correction, shipped dormant) and
C (worker edit path), with the documentation the plan names. Approach step 1 (scratch-repository
probes) was not run in this build; the shipped prose uses the plan's examples, and the probes stay
open for the post-merge checks below.

### Architecture decisions

- As planned, with these refinements from the code review:
  - the edit rule binds only files inside the execution root, so scratch material and fixture
    repositories a worker creates stay outside it;
  - the private temporary directory lives inside the harness's session scratchpad where the
    harness names one, otherwise in the host's temporary directory, and the worker removes only
    the directory it created;
  - the continuation message of the dormant same-worker correction also carries the new progress
    dispatch for an eligible progress shape;
  - the portable worker-delegation text in `build-lib.mjs` (`PORTABLE_WORKER_DELEGATION`) gains
    the anchors field too, so all three copies of the handoff field list are pinned.
- The `build-delegated-run` anchor source is "the locations the codebase examination already
  found", because `build` has no separately named examination phase.

### Affected files

- Anchors: `src/shared/delegation-mandate.md`, `src/SKILL.md`, `build-lib.mjs`, anchor-source
  phrases in `src/tools/{fix,refactor,docs,maintain}.md` and `src/shared/build-delegated-run.md`.
- Same-worker correction: new `src/shared/same-worker-correction.md` (lazy, dormant), pointers in
  `fix`, `refactor` and `build-delegated-run`; aligned sentences in
  `src/shared/{execution-profiles,model-selection,subagent-progress,goal-completion,pilot-measurement-workflow}.md`.
- Edit path: new `src/shared/worker-edit-path.md`, included eagerly by the 11 agents with `Edit`
  or `Write`.
- Baseline proof: three new deltas in `scripts/compare-native-agent-baseline.mjs`
  (`delegation-mandate-handoff-anchors`, `worker-edit-path`,
  `merge-conflict-resolver-worker-edit-path`).
- Tests: new `test/same-worker-correction-contract.test.mjs` and
  `test/worker-edit-path-contract.test.mjs`; updated pins in `test/delegation-mandate-contract`,
  `test/build-lib`, `test/execution-profile-rendering`, `test/execution-profile-workflow-contract`
  and `test/compare-native-agent-baseline` tests; `test/fixtures/focus-digests.sha256`.
- Documentation: new `docs/adr/same-worker-correction.md`; `docs/developer-guide/build-system.md`,
  `docs/developer-guide/model-tiering-pilot-protocol.md`, and a documented nonbehavioral
  difference in `docs/developer-guide/focus-host-acceptance.md` (the anchor clause changes the
  built portable `focus.md`; removing exactly that text restores the recorded digest).

### Implementation details

No `contextBudget` change was needed. The documentation sync recorded `no impact` for the other
developer guides, `docs/user-guide/`, `README.md` and `AGENTS.md`: no user-visible command, flag or
configuration changed.

### Test results

- Full suite on the implemented tree, before the review corrections: `pnpm agent:check`,
  `node build.mjs`, `pnpm test:distribution` and the unit suite (run in eight shards, because the
  three CI shards exceed the local foreground limit) passed with no failure; `pnpm eval <suite>
verify` reported no integrity blocker for any suite, only the expected freshness debt.
- The review corrections were verified targeted: `pnpm agent:check`, `node build.mjs`,
  `pnpm test:distribution` and the 16 test files affected by the corrections (1589 tests) passed.

### Pending post-merge criteria

- Post-merge (maintainer): one real `build` or `fix` run on T3 Code with the Claude driver passes
  when its subagent transcripts show both that the implementer handoff carries anchors and that no
  file was changed through a shell or script rewrite other than a declared bulk change. The record
  names the host version and, for observation only, the reads before the first write per
  implementer against the baseline of 30–40. — passed 2026-12-09, see the
  [host acceptance record](../../adr/same-worker-correction.md#host-acceptance-record)
- Post-merge (maintainer): activating same-worker correction is a separate change, made only after
  a recorded host acceptance on T3 Code with the Claude driver. That acceptance must contain at
  least one correction that qualifies and was continued, and it names the host version. A run
  without a qualifying correction is recorded as "not exercised", not as passed. — passed
  2026-12-09 (run 4; runs 1–3 not exercised), activated for T3 Code with the Claude driver, see the
  [host acceptance record](../../adr/same-worker-correction.md#host-acceptance-record)

### Review result

One routed reviewer (`effective-flow-nodejs-reviewer`, all severities), one incorporation pass,
then a scoped re-check plus a full pass on the floor-hit paths. All findings were fixed; no review
report was written.

## Review findings

**Date:** 2026-12-08
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     7 |
| Open / Not implemented |     0 |
