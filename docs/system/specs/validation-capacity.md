# Validation capacity

## EF-VAL-002: Preserve work on capacity exhaustion

If a check still cannot start when its capacity wait ends, the run reports `waiting for capacity` and retains its branch, worktree and plan for re-entry.

### Scenario: Wait window ends

- WHEN a confirmed capacity refusal persists through the end of the run's wait window
- THEN the run reports `waiting for capacity` and retains the branch, worktree and plan for re-entry
