# Issue planning

## EF-PLAN-001: Issue plans are files

Planning a forge issue produces or reuses a plan file that names that issue.

### Scenario: Plan a forge issue

- WHEN `plan #42` completes planning
- THEN the resulting plan is a file with `**Issue:** #42`
