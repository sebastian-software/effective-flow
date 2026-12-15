**Label roles.** `data.trackerLabels` of the configuration result (`tracker.labels.*`) gives the label
name of each role `needsPlanning`, `planned`, `approved` and `inProgress`. A write sets exactly that
name. Every read, guard and removal matches whole names only, and also the old spelling
`effective-flow-needs-planning` or `effective-flow-issue-in-progress` of its role. `null` means a name
is invalid or used twice: stop before any guard or label write that needs a role, name the key and
point to {{SKILL:setup}}; the safe-default rule of the configuration contract does not apply.
