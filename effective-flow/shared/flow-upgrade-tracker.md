## Tracker reconciliation

Load this after the helper proves visible activation. The record on the verified target governs
which plans were imported and which issues were explicitly confirmed for closure. A runtime
ledger tracks verified progress. A fresh clone with an activated record can
resume from that record and current issue state even without a migration ledger. If asked to
defer tracker work, report it as pending.

Use `reconcile` with `{cwd, mode: "preview"}`, then `mode: "apply"` when authorized. Pass
the migration PR number as `pullRequest` for forge-confirmed delivery, or `defer: true`
when the person asks to defer. This operation proves the target and reads fresh tracker state.

**Load on demand:** Read `shared/issue-state-sync.md`, when mirroring an imported file plan from the proved target.

**Load on demand:** Read `shared/tracker-label-roles.md`, when mapping the legacy tracker labels.

**Load on demand:** Read `shared/remote-helper-contract.md`, when reading fresh issue state or applying a confirmed tracker change.

**Load on demand:** Read `shared/pr-merge-completion.md`, when applying an explicitly confirmed issue closure after activation.

1. Use the record's imported plan references and the target's plan files with `issue-state-sync`
   (`plan`, then `apply` as applicable) to publish their issue status. Never use a plan
   body from a tracker comment as the published state. Keep canonical issue-plan comments as
   history. Report issue-plan comments newer than the recorded inventory as “import through
   `restamp`”.
2. Map legacy labels through `TRACKER_LABEL_ROLES` and translate recognized legacy markers.
   Preserve foreign labels and comments. Preview the changes through the owning remote-tracker
   operation and check individual issues and comments against fresh state immediately before
   writes. A closure needs the record's explicit `close` decision and reviewed reason. Use
   `issue-comment` for the reason and the owning `issue-close` operation. Check that the
   confirmed decision still applies to the actual issue state. Leave newly conflicting or
   reopened issues pending for review.
3. Record each verified applied action through the remote-tracker ledger. Use an attributable,
   stable record/decision identity to recognize an existing reason comment before posting it
   again. Reread before retrying an ambiguous mutation and apply only the missing actions.
   Report applied, unchanged and pending work. Retrying never duplicates changes or closes an
   issue on an unconfirmed decision.

In hidden mode report only the read-only projection of a visible reconciliation, based on the
available inventory. Make no forge write, including issue-state-sync apply.
