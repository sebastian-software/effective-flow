## PR wake results in cleanup

Background pull-request wake results (`.effective-flow/pr-wake/<wait-id>.json`, digests only) are
a ninth class. The run that started a wake consumes its own file through `pr-wake-result`; a file
stays behind when that run ended or was stopped first. A file is orphaned once no wisdom file names
its wait id (`referenced: false`); a named one (`true`) belongs to a possibly suspended run, and
`unknown` means a wisdom file was unreadable. Age never decides.

**Helper call shape.** Write every call of the five JSON helpers as exactly one simple command:

```text
node <skill-root>/scripts/<helper>.mjs <argv> <<< '<json>'
```

with exactly this `<argv>` per helper: `effective-flow-state.mjs <group> <operation>` or `effective-flow-state.mjs merge-gate run-record <operation>`,
`config-resolve.mjs resolve`, `config-resolve.mjs no-ci-policy`, `config-resolve.mjs conflict-validation` or `config-resolve.mjs review-fix-validation`,
`conflict-validation.mjs <operation>`, `overview.mjs <operation>`, and `remote-tracker.mjs <operation>`, or `<operation> --apply` for a mutation.

- Resolve `<skill-root>` from the currently loaded Effective Flow skill, in the form it was
  reached (a symlinked install path included, never resolved through `realpath`), and spell it out
  literally as an absolute path. Never use a shell variable, `$PWD`, `~`, command substitution,
  `cd … &&`, an `echo … |` or `printf … |` pipe, a heredoc, a loop or function, a compound
  command joined by `;`, `&&` or `||`, a trailing `echo "exit=$?"` or any other trailing command,
  or `| grep` or any other pipe on the output. Read the exit status and the envelope from the tool
  result itself.
- Every JSON value is literal too: `cwd`, where sent, is the literal absolute path its owning
  contract names (`RUNTIME_STATE_ROOT` for `effective-flow-state.mjs`), never `$PWD`. Write a `'`
  inside the JSON as `'\''`.
- The Claude Code allow rule matches only this literal shape, so any other shape prompts for
  permission on every call. The rule binds every harness, since it is also the auditable shape.

- **Inventory (Phase 1 step 4):** call
  `node <skill-root>/scripts/effective-flow-state.mjs pr-wake list <<< '{"cwd":"<RUNTIME_STATE_ROOT>"}'`.
  A file with `removable: true` is a candidate; every other one, and each `unexpected` entry, is
  kept with its `referenced` state.
- **Dry run (Phase 4 step 7):** list candidates by wait id, size and age; kept files with their
  reason, not offered.
- **Confirmation (Phase 5):** ask once for all listed candidates.

If there is at least one orphaned pull-request wake result listed as a removal candidate: Ask the user: **Remove the orphaned pull-request wake results listed in the dry run, which no wisdom file names?**
- Remove all listed -- Remove every listed file that no wisdom file names when it is checked again
- Keep all -- Remove no file; each stays for a later cleanup run

- **Execution (Phase 5):** send the confirmed wait ids (at most 64) in one call
  `node <skill-root>/scripts/effective-flow-state.mjs pr-wake prune <<< '{"cwd":"<RUNTIME_STATE_ROOT>","waitIds":["<wait-id>"]}'`.
  The helper re-checks each file and removes it only while still no wisdom file names it
  (`removed`); `referenced`, `wisdom-unreadable`, `missing`, `not-regular` and `changed` files
  stay. Remove a wake result only through `pr-wake prune`.
