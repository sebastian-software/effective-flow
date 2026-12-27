## Merge-gate temporary files in cleanup

Wisdom files, repair checkpoints, handoff packages and round delegations that earlier merge-gate
runs left behind are a tenth class. A run deletes its own files at its end; the helper groups the
rest by session and decides what a group is. Age never makes a file removable, but everything
younger than 24 hours is kept.

| Class                 | Meaning                                                                       | Offered |
| --------------------- | ----------------------------------------------------------------------------- | ------- |
| `ended`               | No sign of a suspended run                                                    | yes     |
| `possibly-suspended`  | A marker, a run record or the wisdom text points to a suspended run           | no      |
| `pull-request-ended`  | `possibly-suspended`, and the forge reports its pull request merged or closed | yes     |
| `orphaned-pair`       | No wisdom file names the pair, or the one it names is absent                  | yes     |
| `orphaned-checkpoint` | Its session has no wisdom file, marker or run record                          | yes     |
| `unknown`             | A file or record could not be read or validated                               | no      |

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
  `node <skill-root>/scripts/effective-flow-state.mjs merge-gate prune-temporary <<< '{"cwd":"<RUNTIME_STATE_ROOT>"}'`,
  which changes nothing. An entry of `groups` or `orphans` with `removable: true` is a candidate.
  For each `possibly-suspended` group with a `pullRequest` number, read that pull request with the
  remote helper's `pr-read` (`{cwd: <RUNTIME_STATE_ROOT>, number}`) and keep its
  `data.result.state`: `merged` or `closed` makes the group a `pull-request-ended` candidate unless
  its `reasons` name `too-young` or `command-run-active`, `open` keeps it. A missing CLI, failed
  authentication, an unreachable forge or any failed read keeps it with the reason
  `forge-unavailable`. Every other entry is kept with its `reasons`.
- **Dry run (Phase 4 step 7):** list each group with its session ID, class, pull request, age,
  files, marker and run record, and each orphan with its ID, class, age and files; list kept entries
  with their reasons, not offered. Give the counts of `unattributedWisdomFiles`, which cleanup
  leaves alone, and of `unexpected` entries, and report `truncated`: a later run lists the rest.
  State that the evidence cannot prove that a run without a marker was never suspended, because
  marker and run-record writes are best-effort.
- **Confirmation (Phase 5):** ask once per offered class, never for several classes at once.

If the class `ended`, `orphaned-pair` or `orphaned-checkpoint` has at least one candidate; ask once per class: Ask the user: **Remove the merge-gate temporary files listed in the dry run as <ended runs, orphaned handoff or delegation pairs, or orphaned repair checkpoints>?**
- Remove all listed -- Remove every listed file of this class that is unchanged and still qualifies when it is checked again
- Keep all -- Remove none; each stays for a later cleanup run

If at least one group is a `pull-request-ended` candidate: Ask the user: **Remove the temporary files of the listed merge-gate runs whose pull request is merged or closed, together with each run's presence marker and run record? A run still waiting to finish its post-merge steps loses that state.**
- Remove all listed -- Remove every listed group that is unchanged and still qualifies, then its marker and run record
- Keep all -- Remove none; each stays for a later cleanup run

- **Execution (Phase 5):** run this class before the presence markers and report records. Send the
  confirmed entries (at most 64) in one call
  `node <skill-root>/scripts/effective-flow-state.mjs merge-gate prune-temporary <<< '{"cwd":"<RUNTIME_STATE_ROOT>","items":[{"kind":"<session|pair|checkpoint>","id":"<id>","files":[{"name":"<name>","sha256":"<sha256>"}]}]}'`,
  with `kind`, `id` and `files` exactly as previewed. Only a `pull-request-ended` item also carries
  `"pullRequest":<number>` and `"pullRequestState":"<merged|closed>"`, always both, with the state
  `pr-read` returned. On `INPUT_TOO_LARGE` (over 64 KiB of input) nothing was removed: split the
  confirmed entries across several calls, never one entry's `files`. The helper checks
  each entry again: `removed` deleted all its files, `partial` only some, and `kept`, `changed` and
  `missing` none. `kept` carries `reasons` or, like `partial`, `files` with each file's `result` and,
  for a refused or failed removal, its `code`; report them.
- **Marker and run record:** for each group reported `removed` that had one, call `presence prune`
  with its session ID, then call `merge-gate run-record prune` without `items` for a fresh preview
  and pass back only that session's item. The later marker and report-record classes skip these
  sessions.

Remove another run's merge-gate temporary file only through `merge-gate prune-temporary`.
