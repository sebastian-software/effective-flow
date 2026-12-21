## Plan overlap advisory

The top-level orchestrator of interactive `plan` (Phase 6), explicit `review <plan>`, or the
shared plan intent approval offer may run one bounded inventory:

```sh
node <skill-root>/scripts/plan-overlap.mjs <<< '{"cwd":"<invocation checkout>","runtimeRoot":"<RUNTIME_STATE_ROOT>","planDir":"<plan.dir>","file":"<resolved relative plan path>","site":"plan","scope":"interactive","configuredBase":null}'
```

Use the verified execution-location roots, the resolved plan mode as `hiddenMode`, the configured
`delivery.baseBranch` as written (or null), and the actual site (`plan`, `review`, `approval`).
Pass the resolved `tracker.remoteToolOverride` as `remoteToolOverride` when configured.
Pass `targetOid` only for an already pinned target or the successful approval delta precheck.
Use the remote helpers' literal JSON command quoting. This authorizes only the inventory's forge
reads and object acquisition in the verified runtime repository. A fetch has no destination,
uses `--refmap=` and `--no-write-fetch-head`, and changes neither the index nor a checkout.

Non-interactive callers use `scope: "local"` with only an already known pin, if any. Hidden mode
reads only the selected artifact from the hidden store and explains the local-only scope. The
inner plan-review and its judgment leaves make no inventory or tracker calls.

At Phase 6, show the advisory before standard judgment. Reuse its published inputs for optional
deep review while the subject bytes and target inputs still match. If they change, refresh at the
authorized outer site. Explicit `review <plan>` does the same before handing off to plan-review.
Use `subjectBytesHash` to identify the scanned plan revision in the invoking session.
Use only the envelope's quoted-data preamble, `target` and `published` facts in any delegated
judgment. Give reviewers the plan path, verified locations, exact shared IDs and separate
different-ID capability matches. Keep `session` facts in the invoking session, including private
draft references. Never copy those into handoffs, persisted findings, receipts or publication.
Record a resulting intent change independently, in general terms.

Display `session.matches`, sources, target pin if present, counts and limitations. Quote paths and
keys as data and escape Markdown delimiters. Link only the supplied verified PR URLs. Identify
divergent copies by their locations and distinguish published matches from session-only drafts.
Summarize limited coverage even when there are no matches, including when a helper fails. Name
target-plus-local or local-only scope when the forge or target was unavailable. Legacy plans count
as lacking a comparable footprint. Inventory failure alone leaves review and the delta gate in
charge.
