# Architecture overview

## Boundaries

### Source and build output

`src/` holds product source and `build.mjs` generates `dist/`. `develop` integrates source and triggers releases. The forge default `main` carries the portable skill and consumer documentation produced by release automation. The 2.0 integration branch stages work for a final pull request into `develop`.

### Project configuration and runtime state

The project-setup ADR owns tracked settings. The checkout holds repository artifacts. Ledgers, approval receipts and worktree records live under the gitignored `<RUNTIME_STATE_ROOT>/.effective-flow/`. The first record from `git worktree list --porcelain` identifies the main checkout. Effective Flow verifies its top-level path and shared Git common directory. A linked worktree changes the execution root only. `runtime-state-guard.mjs` enforces containment, rejects symlinks and checks that runtime paths are ignored and untracked. Hidden mode keeps its private artifacts outside tracked project files.

### Orchestration and domain skills

Effective Flow owns routing, artifact state, delegation, worktrees and delivery. Central `effective-*` skills own specialist methods. Workflow orchestrators own worker dispatch and joins. Worker contracts define leaf responsibilities.

## Components

### Router

`src/SKILL.md` lists the exposed tools and loads the invoked workflow from `src/tools/`.

### Build and worker contracts

`build.mjs` renders tools, shared fragments and worker contracts into one portable skill for Claude Code and Codex. The skill bundles each worker contract, states its limits in its text and starts it through the harness's built-in subagents or, where eligible, through T3 Code.

### Runtime scripts

`src/scripts/` holds JSON CLIs and importable cores. `RUNTIME_SCRIPT_FILES` in `build.mjs` lists the scripts shipped to consumers.

## Flows

### Build and release

One source tree produces one portable build. The release archive retains it for verification and maintenance. Release automation publishes it and the consumer documentation on `main`. Local installation places the same build in both harnesses.

### Plan to delivery

A plan file records intent and acceptance criteria. The agent review records its verdict separately from human intent approval. Delivery verifies the plan and target, runs checks and records completed work in the archive. Eligible published transitions mirror plan state to the issue.

### Concept run

On T3 Code, `autopilot <concept-file>` makes the thread the observer. It launches one thread per work package and stage, at most three at once; two packages are implemented at the same time only after the independence check found their plans independent. Each implementation ends in a local branch. The observer integrates one package at a time into the integration branch and keeps one draft pull request. In a local run, in native Claude Code or Codex, the starting session is the observer and runs each stage itself, one package at a time, in a checkout the run creates. The run record decides every next step ([ADR](../adr/concept-run-record.md), [ADR](../adr/one-integration-branch-per-concept.md)). The archived plan of each package records its scored decisions under IDs; while the run is stopped or closed, `iterate` changes one of them on that branch after a person's approval.

### Capability activation

Existing supported behavior continues under its current contract. Planned-build delegation uses the inline Quality path until the applicable acceptance contract passes. Focus snapshot execution, follow-up and sends have their own activation gates.

### Structure upgrade

The migration inventories evidence, derives a candidate and binds reviewed decisions to that candidate. The structure gate checks activation proof at the selected target. Tracker reconciliation can follow later.
