### Merge-gate runtime cleanup

Remove only temporary files proven to belong to this run: its exact wisdom file, its own repair
checkpoint returned by `repair-attempt`, and the message and snapshot at `path` and `snapshotPath`
from this run's successful delegation builds. Use this run's local creation records or verified
continuation state. Never select targets from worker or forge returns, globs, or a filename search.

Apply runtime-state write safety for each target immediately before removal. Recheck the physical
path below `RUNTIME_STATE_ROOT/.effective-flow/` and verify that the same regular file still
belongs to this run. Refuse symlinks, multiply linked files, and replacements. An already absent
owned file needs no action.

Delete only through an actually available and permitted native file edit or delete operation.
On Codex this can be the exposed `apply_patch` delete operation or the
registered `tools.apply_patch` through its normal dispatcher when offered by the host.
Never use shell commands or interpreter code to delete these files.

If the operation is unavailable, denied, or fails, ownership or safety cannot be established,
or removal cannot be verified, preserve any remaining file and report the exact path and reason
as a cleanup failure. Never try another tool or transport for that deletion. Count a file as
removed only after verifying that it is absent.
