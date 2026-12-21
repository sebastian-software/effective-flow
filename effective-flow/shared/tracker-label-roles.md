**Label roles.** `data.trackerLabels` resolves every `tracker.labels.*` role to one name. Writes use
that name. Routing reads only human readiness (`needsPlanning`, `ready`) and `wontfix`; use
`roleLabelNames` for their exact case-insensitive names and accepted aliases. Display labels are
compared only for reconciliation, and removed only with ownership proof. A null mapping means a
name is invalid or shared: stop before the affected guard or write, name its key and point to
effective-flow setup.
