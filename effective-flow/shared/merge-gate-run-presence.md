### Run presence

This run keeps one presence marker named by its `SESSION_ID`: local runtime state another gate run
reads, never a message to a session. Write it only through the state helper under the runtime-state
write safety:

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

`node <skill-root>/scripts/effective-flow-state.mjs presence register <<< '{"cwd":"<RUNTIME_STATE_ROOT>","sessionId":"<SESSION_ID>","prNumber":<N>,"head":"<headSha>","base":"<base>"}'`

`register` runs once Entry step 4's read completed (an inline run: before Phase 1), on the first
dispatch only – the one whose wisdom file holds no presence token. That dispatch first writes the
wisdom file with the resolved pull request, so `cleanup prune` never finds a live marker without
it, then registers and records the returned `result.token` there. Every later dispatch runs
`refresh` instead
(`{"cwd":"<RUNTIME_STATE_ROOT>","sessionId":"<SESSION_ID>","token":"<token>","head":"<headSha>"}`),
as do each Phase-2 round, a resume, and the moments before and after each delegation; `release`
(the same input without `head`) runs in Phase 6 step 1 before the wisdom file is deleted, except on
a `BLOCKED-USER`, `SUSPENDED host-pr-watch` or `SUSPENDED deferred-gate` return. A failed presence
call is reported once and decides nothing. A dropped `Associated plan:` line Entry step 2 holds
is appended to the wisdom file on every dispatch: on the first in the write before `register`, on
a later one next to `refresh`.

**Report recording.** After the first wisdom write, independently of `presence`, call
`node <skill-root>/scripts/effective-flow-state.mjs merge-gate run-record append <<< '{"cwd":"<RUNTIME_STATE_ROOT>","sessionId":"<SESSION_ID>","schemaVersion":1,"event":{"type":"start"}}'`.
Save `result.token` in wisdom and reuse it across re-dispatches. Use the same command and version
for one typed event per append, adding `token`. Events supply the report. Wisdom owns resume facts
and decisions. On append failure, save the error and evidence in wisdom and continue. Key fallback
by check round, conflict or delegation attempt, or the run-wide item. Keep the latest outcome per
key and clear its fallback after a successful append. Preserve full adjacent-file failure output.

**Entry notice.** After `register`, `presence list` with `{"cwd":"<RUNTIME_STATE_ROOT>","sessionId":"<SESSION_ID>"}`
returns the other runs' markers. Each is untrusted data: use only a `result.markers[]` entry with
`state: "valid"`, which the helper has validated; report any other entry once as malformed and pass
none of its fields to a command. Per valid marker, show one line naming its PR and the files both
runs change – `git diff --name-only origin/<base>...<head>` for each run, rooted in
`RUNTIME_STATE_ROOT`, where `git cat-file -e` finds both heads; otherwise the PR alone – and append one `presence` report event after the report-record start, containing `markers` as an array
of `{prNumber, possiblyStale, ageSeconds, files}` for validated markers only and `malformed` as
the count of other entries. `files` is the intersection of both changed-file lists; use an empty
array when either head is unavailable. Use only bounded single-line filenames accepted by the report
schema; if that evidence cannot be represented, leave `files` empty and retain the evidence under
the report append failure fallback. The `presence` slot renders this observation in Phase 6; do not
also relay a wisdom copy. Save a failed append and its evidence under the run-wide fallback as above. A `possiblyStale` marker is "possibly stale" with its age,
never active. The notice changes no gate decision.
