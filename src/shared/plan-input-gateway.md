# Planning gateway for non-empty arguments

Run this gateway before plan inventory, legacy migration, follow-up questions, skill discovery, or
local artifact creation:

```include
apply-source-detection
```

1. Read the project-setup ADR through the shared configuration resolver and determine the concrete
   `<plan.dir>` without changing configuration or runtime state.
2. Use the included source-detection contract and execute **Stage A only** with the resolved
   `<plan.dir>`. Preserve its precedence exactly: in particular, a bare four-digit value is a legacy
   plan reference, never an issue reference. If issue classification outside hidden mode encounters
   an invalid `tracker.mode`, name the key and stop rather than guessing the reference kind.
3. If Stage A returns `issue-reference`, ask below only for exactly one parsed forge reference
   outside hidden mode. A forge reference forces `remote` for the run regardless of configured
   tracker mode; hidden mode still cannot access the tracker. Do not inspect tracker state, check
   claims, create or migrate a plan file, or perform any other write before the answer or handoff.

```ask
when: Stage A returned exactly one forge issue reference and hidden mode is not active
header: Plan target
question: Plan on the issue itself or write a local plan file based on it?
type: scored
unscored: Abort
options:
  - label: Plan on the issue
    description: Hand off to issue planning to prepare or update the plan on the issue
  - label: Local plan file
    description: Use the issue as input for a local plan file without writing to the issue
  - label: Abort
    description: End without reading or writing tracker state or changing plan files
```

`Abort` or no answer ends the run unchanged. `Local plan file` returns the gateway-only result
`issue` with the parsed positive forge issue number to `{{SKILL:plan}}`. Otherwise —
`Plan on the issue`, hidden mode, multiple references or an external reference — delegate to
`{{SKILL:plan-issue}}` with the complete original argument unchanged and end the local
`{{SKILL:plan}}` workflow immediately. On that handoff `plan-issue` owns all fresh tracker reads;
any native-child decision uses `issue-sub-issues-read` or the external connection's proven
equivalent, never Stage A or a checklist inference.

4. For `none`, `plan`, `review-report`, or `ambiguous`, do not infer an issue. Return the complete
   argument to the existing local planning workflow. Natural-language requirement text therefore
   retains the existing local-plan behavior.

The non-returning issue-reference handoff transfers the current overview to plan-issue; same-session routing integrates directly. Eligible cross-agent context follows `shared/subagent-progress.md`, never issue text or an invented recipient; retain source association and the gateway's no-write boundary.
