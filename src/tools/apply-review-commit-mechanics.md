---
description: "Internal sub-file of apply-review: git commit mutex, worktree isolation and cherry-pick conflict assessment. Loaded by tools/apply-review.md only when a committing strategy was chosen."
contextBudget: 719
---

# Effective Flow Apply Review – Commit mechanics

{{STRUCTURE_GATE}}

This internal sub-file is loaded by `tools/apply-review.md` as soon as the commit strategy `Individually` or `Individually with worktrees` is fixed in Phase 2. With `No commits` it is not needed.

```include
chat-language
```

```lazy-include
runtime-state-safety
when: the commit lock or a component worktree below `.effective-flow/` is about to be mutated
```

```lazy-include
effective-flow-dir-migration
when: the commit lock or a component worktree below `.effective-flow/` is about to be mutated
```

```include
execution-location
```

```include
worktree-lifecycle
```

#### Git commit mutex for "Individually"

If the commit strategy **Individually** was chosen, a global commit mutex applies to all delegation sub-agents. The mutex protects the entire critical git section, not just the final `git commit`.

Goal: parallel sub-agents may edit files at the same time, but must never perform staging or commit at the same time. This ensures a finding commit contains only changes of that finding.

Mutex convention:

- Lock: the helper's `apply-review-commit` lock at the retained absolute
  `<RUNTIME_STATE_ROOT>/.effective-flow/apply-review-commit.lock` handle. Every concurrent
  delegation for the repository uses this one main-checkout lock, even when its `EXECUTION_ROOT`
  is linked or native. Each step is one call through the absolute helper path handed over by
  `apply-review`, with `cwd` set to `RUNTIME_STATE_ROOT`, in the runtime-state helper call shape above; the helper
  applies the runtime-state guard itself:

  ```text
  node <skill-root>/scripts/effective-flow-state.mjs lock acquire <<< '{"cwd":"<RUNTIME_STATE_ROOT>","lock":"apply-review-commit","owner":{"workflow":"apply-review","runId":"<runId>","purpose":"finding","findingId":"<finding ID>","component":"<component>"}}'
  ```

  A finding commit passes `purpose: "finding"` with its finding ID and component; the Phase 7
  final-validation commit passes `purpose: "final-validation"`. Retain `result.owner.token`.
  Exit 4 is an outcome handled below; any other nonzero exit or `error` envelope ends the finding
  with `ABORT` without touching the index.

```include
commit-lock-contract
```

- Release on every commit success, commit abort, and error path with `lock release`
  (`{cwd, lock, token}`). `NOT_HELD` or `NOT_OWNER` is reported as lost ownership, changes
  nothing, and fails the finding closed.

Critical section under the lock:

1. Run `git status --porcelain`.
2. If staged changes are already present that do not clearly belong to this finding: **do not commit**, inform the user and end with `ABORT` for this finding. Foreign staged changes must not be taken over or cleaned up.
3. Stage exclusively the files known from the pre-analysis and the actual implementation of this finding. Do not use blanket commands like `git add .`, `git add -A` or `git commit -a`.
4. Check `git diff --cached --name-only`. The list may only contain files of this finding.
5. Check `git diff --cached` whether the staged diff belongs content-wise to the current finding.
6. Run the commit with the message fixed in Phase 2.
   Its human-readable description uses the `language.git` value resolved by the orchestrator;
   the Conventional Commit type and other machine tokens remain stable English/ASCII.
7. Determine the commit hash directly afterwards with `git rev-parse HEAD` and log the `finding ID -> commit hash` mapping in the wisdom file.
8. Run `git status --porcelain` directly afterwards and log in the wisdom file whether uncommitted changes of other parallel findings still lie in the working tree. These residual changes are allowed as long as they are not staged and not part of the current commit.

If a check in the critical section fails, the sub-agent must unstage its own staged changes as far as clearly possible, release the lock and report `ABORT: [reason]`.

#### Git worktree isolation for "Individually with worktrees"

If the commit strategy **Individually with worktrees** was chosen, a worktree isolation per delegation component applies instead of the git commit mutex.

Preconditions:

- The original working tree must be clean before creating the worktrees (`git status --porcelain` empty), apart from ignored Effective Flow files under `.effective-flow/`.
- `git worktree` must be available.
- Read the Effective Flow configuration (project-setup ADR), if present. If it is missing or contains no worktree values, use the defaults.
- Issue and verify the original integration root's own execution-location receipt before
  creating any component worktree. That receipt retains the verified main checkout as
  `RUNTIME_STATE_ROOT`, even if the original integration root is itself linked or native.
  Revalidate both roots before every integration or runtime-state write.

Worktree paths:

1. `WORKTREE_PATH` is the `worktreePath` of `worktree path-resolve` (`worktree-lifecycle`
   "Helper operations") with `cwd` the verified `RUNTIME_STATE_ROOT`, purpose `apply-review`, the
   `SESSION_ID` and `group` `GROUP_NAME`: `<base>/<repo>/SESSION_ID/GROUP_NAME` below
   `applyReview.worktree.baseDir` or the machine-level base that wins over it. Never compose it.
2. `GROUP_NAME` must be deterministic, short and filesystem-safe and identify the component from Phase 4.2, e.g. `component-1`, `component-2` or a slugified component description. Not an action-bound name, since a component can contain findings of multiple actions.

The default deliberately lies inside the project root. This keeps worktree creation, file changes and setup commands within the usual workspace sandbox. An external base needs write and execute rights for it in the environment; a denied creation is `WORKTREE_SANDBOX_DENIED`.

```lazy-include
worktree-conflict-stop
when: a component's `worktree path-resolve` returned a `source` other than `environment` and a `worktreePath` that a loaded system, `CLAUDE.md`, `AGENTS.md` or host instruction forbids, and its `worktree path-prepare` has not run
```

Branch convention:

- Per component: `apply-review/<SESSION_ID>/<GROUP_NAME>`
- Create the missing parents with `worktree path-prepare` on the same input once
  `worktree-conflict-stop` let the run continue; a refusal stops before any worktree exists. When `WORKTREE_PATH` is below `.effective-flow/`, guard it from
  `RUNTIME_STATE_ROOT` with “Runtime-state write safety” immediately before the worktree
  operation. Create the worktree with:
  `git worktree add <WORKTREE_PATH> -b <BRANCH_NAME> HEAD`
- Immediately issue and verify a separate `effective-flow-created` execution-location receipt
  for the component path, branch, repository, component owner and `apply-review` purpose. Keep
  the original integration root under its own receipt and the main checkout under the unchanged
  runtime-state handle. Immediately after the receipt succeeds, and before setup or delegation,
  write the component's lifecycle record (purpose `apply-review`, branch policy
  `delete-after-integration`) with `worktree record-init` and retain its record ID with the
  component receipt. If the receipt or the record fails, retain the new worktree and branch for
  reconciliation and do not delegate.

Setup detection in the worktree:

- `applyReview.worktree.setup: "auto"` or a missing value:
  - `pnpm-lock.yaml` → `pnpm install --frozen-lockfile --prefer-offline`
  - `package-lock.json` → `npm ci`
  - `yarn.lock` → `yarn install --frozen-lockfile`
  - `Cargo.toml` → `cargo fetch --locked`
  - `go.mod` → `go mod download`
  - `uv.lock` → `uv sync --frozen`
  - `poetry.lock` → `poetry install --sync`
  - no known file → no setup
- `applyReview.worktree.setup: "none"`: run no setup.
- `applyReview.worktree.setup` as a string: run this explicit setup command in the worktree.

Git hooks are not used for this setup. The setup is an explicit `apply-review` step so that it stays visible, reproducible and limited to the temporary worktree.

Before running the worktree setup, briefly show which setup mode is active and which command is planned. With `setup: "none"` no install/fetch command is run; if a sub-agent later fails due to missing dependencies, name the setup profile in the summary as a possible cause.
Record the component receipt's final setup status as `complete` or `skipped` before delegation.

Delegation in the worktree:

- Pass the delegation sub-agent the component receipt and its canonical absolute execution
  root together with the unchanged canonical `RUNTIME_STATE_ROOT`. Require its fail-closed
  preflight before the first write and explicitly rooted file, shell, validation, staging and
  commit operations throughout. Reports, backlinks, memory, cache, migrations, and wisdom use
  only retained absolute handles below the runtime root.
- Pass it the commit strategy `Individually with worktrees`.
- Within the verified component root, sub-agents commit after each finding individually,
  without an internal finding ID in the commit message.
- Log in the wisdom file per finding: execution-location receipt, commit hash and commit message.

The component lifecycle remains `active` after a successful delegation because its commits are
not yet proven integrated. Call `worktree transition` to `failed` when the component
implementation, commit, integration, or validation fails, or to `aborted` when the workflow
deliberately stops that component before integration. Retain the worktree and branch in
both states. An unexpected interruption leaves `active`; never infer an outcome from age.

Integration back into the original branch:

1. Wait for all worktree component final statuses.
2. Process the successful components in the **deterministic component order from Phase 4.2, step 5** (by report position of their first finding). Determine per component the new commits on its branch since `HEAD` of the original branch, in component order.
3. Revalidate the original integration receipt, then integrate the commits back into that
   verified root sequentially with `git -C <ORIGINAL_ROOT> cherry-pick <commit>`.
4. On a cherry-pick conflict: first run the cherry-pick conflict assessment. Resolve low-risk conflicts directly; ask the user only on high-risk or unclear conflicts.
5. After every successful component is integrated and validated, withdraw all of their
   `effective-flow-created` worktrees with one call (Bash timeout 120000 ms; in Codex, request sandbox escalation up front):

   ```text
   node <skill-root>/scripts/effective-flow-state.mjs worktree remove <<< '{"cwd":"<RUNTIME_STATE_ROOT>","executionRoot":"<ORIGINAL_ROOT>","sessionId":"<SESSION_ID>","recordIds":["<RECORD_ID>"],"integrationRoot":"<ORIGINAL_ROOT>"}'
   ```

   The call moves each `active` record through `cleanup-ready` and removes its worktree without
   force. `integrationRoot` lets the helper delete a branch `git branch -d <BRANCH_NAME>` refuses
   after the cherry-picks once its exact patch-id proof against `ORIGINAL_ROOT` passes. That in-run
   proof is the only forced component-branch deletion; prose never runs `git branch -D` or `git worktree prune`.
   Handle each item by the lifecycle outcome table, with its denial fallback; name every
   `BRANCH_RETAINED` branch with its unproven commits in the summary.

6. On a failed component, call `worktree transition` `active` → `failed`, keep the worktree and
   branch, name both paths and the record in the summary, and obtain a user decision only for
   manual reconciliation. On a controlled cancellation, use `aborted` instead. Neither status is
   eligible for automatic cleanup.

Cherry-pick conflict assessment:

1. Capture the conflict state:
   - `git status --porcelain`
   - affected conflict files
   - current commit, worktree branch and finding assignment from the wisdom file
   - conflict markers and affected sections per file
2. Assess the risk per file and for the entire conflict.

A conflict counts as **low-risk** only if all conditions are met:

- The conflict is small, locally contained and unambiguously understandable.
- The affected changes are additive or mechanically combinable.
- There are no contradictory functional statements.
- No code paths with non-obvious runtime logic are affected.
- The resolution requires no new architecture or product decision.

Typical low-risk cases:

- identical changes on both sides
- additive Markdown or documentation sections that can both be preserved
- independent entries in lists, tables or changelogs
- trivial ordering conflicts without semantic meaning
- formatting or comment conflicts without effect on behavior

A conflict counts as **high-risk** as soon as at least one condition applies:

- Production code, tests with behavior assertions, public APIs, schemas, migrations, lockfiles or build/runtime configurations are affected.
- Both sides change the same logic, the same control flow, the same data structure or the same error message with a different meaning.
- The resolution could remove, hide or recombine behavior.
- The conflict area is large, distributed or not safely assessable without full context.
- An automatic resolution would make assumptions about product behavior, architecture or priority between findings.

When in doubt, treat the conflict as high-risk.

Automatic resolution of low-risk conflicts:

1. Edit exclusively the conflict-affected files.
2. Preserve both sides if they are independent and additive.
3. Remove conflict markers completely.
4. Stage only the resolved conflict files with explicit paths.
5. Run `git cherry-pick --continue`.
6. Log in the wisdom file: commit, worktree branch, affected files, risk level, resolution strategy and rationale.

User query on high-risk or unclear conflicts:

Stop the integration and give the user a compact conflict assessment:

- commit and worktree branch
- affected files
- conflict type per file
- suspected cause
- risk level with rationale
- proposed options:
  - resolve manually
  - specify a concrete resolution strategy
  - skip the commit
  - abort the workflow

Do not perform any automatic conflict resolution as long as the user has given no direction.
