## Command runs in cleanup

Owned gate-run records (`.effective-flow/command-runs/<RUN_ID>.json`, each with its log under
`.effective-flow/command-runs/logs/`) are an eighth class. A `completed`, `released` or `orphaned`
record has ended. An `active` one may be an awaited gate or a leftover; age never decides, and
`possiblyStale` only flags it. Cleanup never stops or kills a process.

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
  `node <skill-root>/scripts/effective-flow-state.mjs command-run list <<< '{"cwd":"<RUNTIME_STATE_ROOT>"}'`;
  it never returns a token. An ended record is a candidate. An `active` record with
  `wisdomFile: "absent"` is a candidate for the orphan proof, with its host task `not-running` when
  the host reports that task ended, otherwise `unknown`. Every other record, and a
  `state: "invalid"` one, is kept with its reason. Note each record's `logBytes` and the
  `logBytesTotal`.
- **Dry run (Phase 4 step 7):** list candidates by run ID, workflow, state, age and log size; kept
  records with their reason, not offered. For a kept `active` record whose host task still runs,
  name the host's own stop. Where a project runner keeps a run of its own behind, such as an
  `active` `t3-project` run, name that runner's recovery command (`t3-project recover --run <id>`)
  for the operator; never run it.
- **Confirmation (Phase 5):** ask once for all listed candidates.

If there is at least one command-run record listed as a removal candidate: Ask the user: **Remove the ended or orphaned gate-run records listed in the dry run, together with their logs?**
- Remove all listed -- Prune every listed record whose state still qualifies when it is checked again; no process is stopped
- Keep all -- Remove no record or log; each stays for a later cleanup run

- **Execution (Phase 5):** send the confirmed records (at most the helper's item limit) in one call
  `node <skill-root>/scripts/effective-flow-state.mjs command-run prune <<< '{"cwd":"<RUNTIME_STATE_ROOT>","items":[{"runId":"<RUN_ID>","hostTask":"<not-running|unknown>"}]}'`,
  `hostTask` only for an `active` record. The helper re-checks each one: an ended record is
  `removed` with its log; an `active` one with the full proof becomes `orphaned`, removed by the
  next confirmed cleanup run; `possibly-suspended`, `wisdom-unreadable`, `active`, `changed`,
  `missing` and `invalid` stay. Remove a command-run record only through `command-run prune`.
