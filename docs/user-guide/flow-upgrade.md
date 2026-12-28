# Upgrade an existing project to structure 2

`/effective-flow flow-upgrade` guides an existing project through a forward-only migration to
Effective Flow's version 2 structure. It inventories the project, proposes a reading layer and
capability specs, converts open plans and concepts, and delivers a reviewed candidate. Existing
ADRs and archived plans remain intact. Empty specs are valid: observed behavior or a draft plan
alone does not become a requirement.

Every repository that already holds code needs this step once, on first use of Effective Flow 2.0
too; until then, most tools stop. A genuinely new project is prepared with `setup` alone (see
[Prepare your repository](getting-started.md#prepare-your-repository)).

## Before you start

Use Effective Flow 2.0 or newer in the project checkout, with a readable Git repository. On first
use, start with `/effective-flow setup`, which hands its settings over to this tool. Commit the
`.gitignore` change from `setup` before you confirm the migration; a local merge also needs the
target branch checked out and clean. For a remote delivery, fetch access and the configured forge
permissions are needed to inventory and deliver there. Be available to review individual decisions and the final
candidate: an unattended run stops before an unapproved action. Resolve invalid configuration
with `/effective-flow setup` first. The structure gate admits this tool for migration-required or
unavailable-evidence states, but does not bypass unsupported configuration.

Invoke:

```text
/effective-flow flow-upgrade
```

The tool first checks activation on the resolved target, independently of your working tree. If
that target already proves the migration, update an older branch from it instead of migrating a
second time. If only your working tree has the record, fetch or merge the existing migration.
Unreadable evidence may require a fetch or unshallow; follow the reported recovery hint. A valid
new-project setup proof also ends the migration.

## Review and confirm

The inventory identifies files, tracker inputs and proposed changes. The tool shows their evidence,
requirements, discrepancies, imports, closures and exact files, including deletions. It asks for
each proposed requirement, issue closure and duplicate issue-plan resolution separately. Only an
explicit acceptance adds a new requirement or import; only an explicit closure decision can close
an issue. Unanswered items are skipped or kept open, and an old label alone never closes an issue.
Only already normative spec requirements carry forward without a new requirement decision.

Security-relevant discrepancy details stay in the private review and guarded runtime state, not in
tracked files or PR text; the public record contains only a count and salted digest. Use the private
reporting route indicated by the tool. Review the final candidate and its route and target before
confirming. If inventory or candidate changes, the tool rebuilds it and asks again.

## Delivery and activation

- **Visible PR:** confirm locally before the commit, or give attributable approval on the published
  migration PR after the individual decisions. Activation requires a verified record on the merged
  target; an open or closed unmerged PR does not activate. Configured checks and review rules apply.
- **Visible local merge:** confirm interactively; the candidate is merged into the local branch
  mapped from the configured base and its record is verified there.
- **Hidden:** confirm interactively. Changes are journaled under a lock and a private completion
  record is written last. This activates only that hidden installation; a second hidden clone needs
  its own proof. Hidden mode makes no forge writes, including tracker updates.

For visible delivery, the tracked migration record binds decisions and staged file contents. The
proof is checked on the configured base, or on `structure.activationTarget` when a non-default
remote-tracking target was confirmed. If that target ref is deleted, the gate checks the configured
base instead; if it cannot prove the record there, it reports unavailable evidence. The proof is
cooperative evidence, not a security boundary.

After visible activation, tracker reconciliation uses the confirmed decisions and fresh issue
state. It may remain pending and can resume later, even in a fresh clone without the local ledger.
Newer issue-plan comments are reported for import through `restamp`. Conflicts or reopened issues
remain pending for review.

## Resume and recover

Rerun `/effective-flow flow-upgrade` after an interruption. The tool re-verifies the last recorded
phase before proceeding. A PR published for approval is recovered by its candidate digest and
exact head, so the existing PR can receive approval after a restart. If a write's outcome is
uncertain, the tool checks the durable result before retrying. A changed input invalidates the
candidate and approval. In visible mode, use the branch or worktree to recover a partial write.
In hidden mode, the helper replays or rolls back its journal before further mutation.
Do not remove the journal or completion record to force progress.

When a visible migration proof passes and recorded files need a new approved migration snapshot,
run:

```text
/effective-flow flow-upgrade restamp
```

Restamp re-inventories issue-plan comments and labels and converts legacy plans introduced by a sync.
It carries applicable imports and deferred closures into the new review. New or changed comments
and changed closure snapshots need individual decisions. The new digest requires confirmation.
If proof is unavailable or fails, follow the reported recovery instructions.
There is no downgrade or opt-out migration. A maintainer can disable a defective production gate
through the release rollback procedure; that does not undo migrated project files.
