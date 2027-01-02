# Glossary

## Workflow terms

- **Tool**: A workflow invoked as `/effective-flow <tool>`. Avoid: command, skill.
- **Leaf executor**: A worker that delegates no work and reports `DONE` or `ABORT`. Avoid: sub-orchestrator.
- **Spawn site**: A marked dispatch point in workflow source. Avoid: none.
- **Approval view**: The bounded part of a plan or concept that presents the intent for a human decision. Avoid: review result.
- **Concept package**: A numbered work package in a concept's roadmap; a plan refers to it as `<concept name>#<N>`. Avoid: planning package.
- **Requirement delta**: A proposed change to one stable requirement in a capability spec. Avoid: implementation step.
- **Concept run**: An unattended run that implements the work packages of one approved concept file. Avoid: autopilot run.
- **Run approval**: A person's approval of the exact bytes of a whole concept file for a concept run. Avoid: concept approval, intent approval.
- **Observer approval**: The approval that the session leading a concept run records under its own name for one work package's plan. Avoid: intent approval, receipt.
- **Final confirmation**: A person's one approval of all plans with requirement changes in a concept run's PR, bound to its exact head. Avoid: observer approval, receipt.
- **Observer**: The session that opened a concept run or took it over, leads it and alone writes its record. Avoid: coordinator, autopilot thread.
- **Local run**: A concept run whose observer is a native Claude Code or Codex session, which runs every package stage itself. Avoid: T3 run, headless run.
- **Concept run record**: The local file with the state of one concept run and its packages. Avoid: run record, which is `merge-gate`'s; ledger.
- **Package dispatch**: The one-time permission with which the observer hands one stage of a work package to a thread, or in a local run takes it on itself. Avoid: delegation.
- **Thread waiter**: The observer's time-limited background command that looks for the closed ledger of one launched thread. Avoid: wake, poller.
- **Independence check**: The comparison that decides whether two work packages of a concept run may be implemented at the same time. Avoid: plan overlap, which is the advisory across plans of a repository.
- **Capacity hold**: The state of a concept-run session that keeps its run open and tries again later because no test capacity was free. Avoid: blocker, retry, capacity pause.
- **Decision ID**: The name `<package>-D<n>` of one scored decision of a concept run, in the report and in the archived plan. Avoid: finding ID, site ID.
- **Security stop**: The end of unattended planning because of an externally exploitable weakness in existing code; it ends a whole concept run, or only the affected issue in Issue Buddy. Avoid: blocker, not-ready.
- **Candidate validation mode**: Whether `build`, `fix` or `refactor` validates its change with the full local suite (`full`) or leaves that suite to pull request CI (`quick`). Avoid: test mode.

## Delivery terms

- **Source branch**: The `develop` branch that integrates product source and triggers releases. Avoid: main branch.
- **Delivery branch**: The release-written `main` branch carrying the portable skill and consumer documentation. Avoid: source branch.
- **Activation target**: The ref at which the structure gate verifies a project's migration proof. Avoid: delivery base.
- **Plan archive**: The collection of completed plans that records delivery history. Avoid: open backlog.
- **Integration branch**: The one branch of a concept run that receives all finished packages and carries its draft PR. While the observer works on it, only the observer changes it; while the run is stopped or closed, `iterate` adds commits at the user's request. Avoid: source branch, package branch.
- **Package integration**: The step that brings the verified commit of one work package onto the integration branch and proves that the remote branch contains it. Avoid: merge.
- **Delivery order**: The tracked sequence in which the plans that change requirements were added to the integration branch, follow-up plans of changed decisions included. Avoid: package number, plan order.
