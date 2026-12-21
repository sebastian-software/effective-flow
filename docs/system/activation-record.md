# Effective Flow activation record

| Field | Value |
| --- | --- |
| schema | `1` |
| structureVersion | `2` |
| route | `"pr"` |
| target | `"origin/effective-flow/2.0-integration"` |
| objectFormat | `"sha1"` |
| view | `"Migrate the Effective Flow source repository to structure version 2.\nAdd a compact reading layer and an index of the existing ADRs.\nMigrate open plans and concepts and preserve their intent and prior review history.\nDeliver through a migration PR into origin/effective-flow/2.0-integration.\nDefer tracker reconciliation until after 2.0.0. No issue closures are proposed."` |
| withheld | `null` |
| file | `["docs/adr/effective-flow-project-setup.md","03c562171305b4550bc9b78ff256843f5a78f627"]` |
| file | `["docs/concept/2026-09-21-risk-aware-model-tiering.md","44818a7644190887212950718571e679d4076351"]` |
| file | `["docs/concept/2026-09-28-scored-decision-options.md","f4ac32cafdf27fc360961076fb826ae4e37c37c8"]` |
| file | `["docs/concept/2026-09-29-issue-buddy.md","cf502cf1f46cad44c05f8bd5c1c7f925e6a4a4bc"]` |
| file | `["docs/concept/2026-10-29-runtime-state-cli.md","ebe0bfb9556e61067964f0038dfb3149029e2284"]` |
| file | `["docs/concept/2026-11-02-focus-session-check.md","e09c9b6fd0e27e99c82a837706ec11509c8fd3da"]` |
| file | `["docs/plan/2026-09-21-field-pilot-review-and-adoption-decision.md","bf50357a9b340191355fda001801ce80a0683473"]` |
| file | `["docs/plan/2026-09-21-iterate-behavioural-eval-coverage.md","acdaffb27cf49007dc69e5e252608e03dd29dd23"]` |
| file | `["docs/plan/2026-10-20-small-parent-context-orchestration.md","1603fa65ebfb8b08e8d9420b0a19f722268e3907"]` |
| file | `["docs/plan/2026-10-23-issue-587-extend-worker-progress-across-delegation-paths.md","a33a0818439546a9f3fe44193aea45872f4fddfc"]` |
| file | `["docs/plan/2026-11-27-issue-837-run-issue-buddy-phase-4-through-flat-t3-planning-leaves.md","ee4ff3a22d6348d439ce1691eafa4e3a2ad28fb2"]` |
| file | `["docs/plan/2026-11-29-issue-668-coordinate-overlapping-merge-gate-runs.md","69702bd79bb4d8d0759e1941a07cb1a2a29a8462"]` |
| file | `["docs/system/architecture.md","df3cce63fad94305c9feecd00f8ebc8d9f816b74"]` |
| file | `["docs/system/glossary.md","b30cda18515c8b1cea3844ae3c748601ba3ac32d"]` |
| file | `["docs/system/index.md","9b90e7d9a4c4feedf144c43674ccaef83ef0a1ce"]` |
| file | `["docs/system/specs/distribution.md","cc8af176bc5484f3c9a6bedc8507a485d39713fc"]` |
| file | `["docs/system/specs/issue-planning.md","ca19f8ba8c56302d7f826fac9508de15dfdfe196"]` |
| file | `["docs/system/specs/validation-capacity.md","d292787d98de28487e94dfcdd971cc2ecb24486d"]` |
| decision | `["EF-DIST-001","accept","The \u0060main\u0060 branch exposes the portable skill and consumer documentation. Evidence: docs/adr/effective-flow-project-setup.md."]` |
| decision | `["EF-PLAN-001","accept","Planning a forge issue produces or reuses a plan file that names that issue. Evidence: docs/adr/file-only-plans-issue-state-sync.md."]` |
| decision | `["EF-VAL-001","reject","An unset \u0060validation.capacityWaitBudgetMinutes\u0060 means 120 minutes. Evidence: docs/user-guide/configuration.md."]` |
| decision | `["EF-VAL-002","accept","If a check still cannot start when its capacity wait ends, the run reports \u0060waiting for capacity\u0060 and retains its branch, worktree and plan for re-entry. Evidence: docs/user-guide/configuration.md."]` |
| detail | `"Inventory snapshot: 134c2a0a9dc840d573edb60574a4ded168c4d3df9578b91651b75d86ca5e1248"` |
| detail | `"Record prior: absent"` |
| detail | `"tracker-reconciliation/v1 {\"closures\":[],\"comments\":[{\"commentId\":6374950705,\"digest\":\"758afe9baa756edaf5117882f814014f90ca4c970329dff2053ae865ab369a82\",\"number\":587},{\"commentId\":7256508803,\"digest\":\"54b04a45fb19bb6dff064c9ff839475bb65d1a5c86e2094f3fc71a6171707697\",\"number\":668},{\"commentId\":7220591466,\"digest\":\"db31a5cffbf00f984c665885e05d9693d59ffe7988d68dda1806e395638f6948\",\"number\":829}],\"imports\":[{\"commentId\":6374950705,\"number\":587,\"path\":\"docs/plan/2026-10-23-issue-587-extend-worker-progress-across-delegation-paths.md\"},{\"commentId\":7256508803,\"number\":668,\"path\":\"docs/plan/2026-11-29-issue-668-coordinate-overlapping-merge-gate-runs.md\"}],\"labels\":[{\"from\":\"effective-flow-issue-in-progress\",\"number\":587,\"to\":\"in-progress\"},{\"from\":\"effective-flow-needs-planning\",\"number\":674,\"to\":\"needs-planning\"},{\"from\":\"effective-flow-needs-planning\",\"number\":724,\"to\":\"needs-planning\"},{\"from\":\"effective-flow-needs-planning\",\"number\":726,\"to\":\"needs-planning\"}],\"repository\":\"github.com/sebastian-software/effective-flow\"}"` |
| detail | `"Staged target commit: d439538f5e0acd562f1375a4d48a78e5891510c0"` |
| detail | `"Uninstalled inventory snapshot: 14f6e914501b4992fe6c1b1a6cbfbdc22bd58cd4655c6ec2b9ef1c4abbd5e33e"` |
| detail | `"Issue #587 plan import: accepted."` |
| detail | `"Issue #668 plan import: accepted."` |
| detail | `"Issue #829 plan import: deferred."` |
| detail | `"The open #837 plan predates source implementation. Product acceptance remains outstanding."` |
| detail | `"The legacy plan for #829 predates delivery of part of the validation-capacity behaviour. Remaining scope needs review."` |
| candidateDigest | `"11f508388b41302b743c6815579c2e0279453246e45ceaf3d2da2a9062e6792d"` |
| confirmation | `"0bfdea4092a20e7d9b69e177777cd4181bf27a149f2b08072b37266a9aa8096e"` |
