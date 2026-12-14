## Partial-diff recovery

This part of the lifecycle contract covers a `deliver` delivery that stopped after a committed
group: its `partial-diff` record, kept `aborted` or `failed` with the worktree, branch and residual
groups, is either resumed by adoption or released for cleanup. Both rest on the delivery ledger, a
private progress record of that delivery, and on the removal conditions above.

### Delivery ledger

Location, one per record and addressed only by its record ID:

`<RUNTIME_STATE_ROOT>/.effective-flow/worktree-runs/ledgers/<RECORD_ID>.ledger`

Its subdirectory and suffix keep it out of every scan for `*.json` records and `*.lock` locks. Only
the helper operations below touch it, through the runtime-state guard; no operation takes ledger
content as input. Schema version 1 is compact JSON with exactly these keys at every level, plus
the optional top-level keys named below:

- `schemaVersion` `1`; `recordId`, `creationOid`, `worktreePath` and `branch` from the record;
  `receiptDigest`, the SHA-256 of the record's receipt;
- `base` `{branch, oid}`, the resolved delivery base, `oid` equal to `creationOid`; `visibility`
  `standard` or `hidden`; `language` `{git, forge}`, each `de` or `en`;
- `manifest`, the bound selection manifest;
- `groups` `[{index, endpoints: [{path, kind, mode, digest, oid}]}]`, the ordered group plan: an
  exact, non-overlapping partition of the manifest endpoints with both endpoints of a rename in one
  group. Each descriptor is computed by the helper from the delivery worktree: `kind` `blob` with its
  `mode`, the SHA-256 `digest` of the bytes applied there and the `oid` Git stores for them at that
  path (`hash-object --path`, without `-w`), or `kind` `tombstone` with the other three `null`;
- `commits` `[{group, oid}]`, one entry per committed group in group order. It is the only part
  that changes after `ledger init`;
- optional `completion`, `pr` or `local-merge`: `deliver`'s completion path, written only when
  `ledger init` received it; a ledger without it counts as `pr`, and readers return the effective
  value. An installed helper that predates the key refuses a ledger carrying it, so resume and the
  ledger release are unavailable there and fail closed.
- optional `baseArgument`, an `origin/<branch>` value, and `baseRef`, the resolved base ref equal
  to it: `deliver`'s Base branch argument and what it resolved to, written together and only when
  `ledger init` received both. Readers return both only when the ledger records them and omit
  both otherwise; an older helper refuses a ledger carrying them and fails closed as for
  `completion`.

The ledger holds no file content, credential or session token. Its bound is 256 KiB
(`LEDGER_MAX_BYTES`), checked once by `ledger init` against the worst case (every group committed,
64-hex OIDs), so no later append can outgrow it.

**Trust assumption.** `ledger init` binds the manifest, group plan, base, visibility, languages,
completion and base argument pair its caller supplies. The manifest is accepted only when the
helper's own reconcile of it against the delivery worktree and the source is exact; the visibility
is the caller's assertion. Descriptors and digests are never caller input.

**Lifecycle.** `deliver` initializes the ledger once, after its exact reconcile and before its first
group is staged, and appends after each verified group commit; a resume adoption appends at most one
proven tip. `worktree remove` and `cleanup apply` delete it under the same lock or claim immediately
before its record. `worktree inspect` lists a ledger without a record in `orphanLedgers` and never
deletes it; an unsafe `ledgers` entry is reported as `ledgerDirectory` `{reason: "unsafe", path}`,
and removal then refuses with `UNSAFE_TARGET`.

### Resume adoption and release

Each proof below is reported by its identifier in `proofs` of `NOT_ELIGIBLE`.

- **Resume adoption** (`adoption: "partial-diff-resume"`, `to` `active`): `condition-1` (status
  `aborted` or `failed`), `purpose` (`partial-diff`), `workflow` (`deliver`), `branch`,
  `condition-2` … `condition-6`, `condition-9`, `visibility` (a ledger written `standard` refuses a
  current `hidden`), `ledger` (valid and bound to the record), `history` (the commits since
  `creationOid` are the ledger's, plus at most one recovered tip whose parent, changed paths, blobs
  and modes match the next group), `committed-count` (at least one, after recovery), `index` (clean,
  or staging exactly the next group by path, blob and mode; refused beside a recovered tip),
  `residual` (no other dirty or untracked path, each residual endpoint holding its descriptor's
  kind, mode and bytes; no index entry, committed and recovered endpoints included, carrying a
  skip-worktree or assume-unchanged bit over bytes neither its index nor `HEAD` holds, compared by
  content; and no ignored untracked file at an endpoint of any group: the endpoint itself, a file
  below a directory in its place, or a file in place of a parent directory) and `source` (`verifySourceManifest` exact: source `HEAD` and every selected
  entry unchanged). For a `local-merge` ledger only, `source` also accepts a source checkout on the
  ledger's `base.branch` whose `HEAD` equals `refs/heads/<base.branch>` and strictly descends from
  the manifest's source `HEAD`, when the source was on `base.branch` at creation (the manifest's
  source `HEAD` equals `base.oid`), that is the only drift and no commit in between touches a
  manifest path, rename sources included. A refused advance adds `details.sourceAdvance`
  `{reason, overlappingPaths}`, `reason` being `not-on-base-at-creation` (a moved `HEAD` is the only
  drift, but the source was not on the base at creation), `not-on-branch`, `ref-mismatch`,
  `not-descendant` or `overlap`. The release's `source` stays exact.
- **Release** (`release: "partial-diff"`, `to` `cleanup-ready`, `reason` `null`): `purpose`,
  `condition-1`, `condition-2` … `condition-6`, `condition-9`, then one route: `gone` (unregistered
  and its path absent; a half-gone worktree is `half-gone` with its `shape`), `clean` (nothing to
  restore), or `ledger` (`residual`: the dirt is exactly the residual descriptors; `index`;
  `source`). A dirty worktree without a valid ledger is `residual` with `route: "no-ledger"` and its
  exact dirty paths, plus `hidden` beside it when that check fails. Before the `clean`, `ledger` and
  no-ledger routes (not `gone`) come three more proofs, in this order; a failing `quarantine` or
  `ignored` is reported alone, without evaluating the later ones:
  - `quarantine`: an entry `.effective-flow-release-*` stands directly below the worktree root,
    read from the file system, so an ignored one counts. A failed restore keeps it, and it holds
    the only copy of the bytes it took.
  - `ignored`: an ignored untracked file stands at a ledger endpoint as under `residual` above,
    committed deletions included; also when the endpoints cannot be established. When they were
    established, it names `details.release.ignoredPaths` and `ignoredPathCount`.
  - `hidden`: a skip-worktree or assume-unchanged entry hides bytes neither its index nor `HEAD`
    holds, of any path; also when the entries cannot be established. It names `hiddenPaths` and
    `hiddenPathCount`.

  On the `ledger` route a clean residual endpoint passes `residual` only if it holds its descriptor
  or is byte-exactly at `HEAD` (`HEAD`'s index entry and mode plus the bytes a checkout of `HEAD`
  writes); a hidden endpoint never counts as at `HEAD`, and a dirty one must hold its descriptor.
  A source root equal to the delivery worktree is unproven and reported as `source`.

Both replace the session-ownership check by their proofs, run under the record lock and rewrite only
`status`, `reason`, `updatedAt` and `sessionId` (the new owner); `creationOid`, `receipt` and the
ledger's immutable part never change. A refusal writes nothing; a failed prerequisite lists the
proofs it left open in `unevaluated`, and a record of another repository is `repository`. The resume
appends a recovered tip to the ledger first, then writes the record; an entry whose record write
then fails is the ledger's own commit on the next resume, which recovers nothing.

Both write the worktree's index only while holding its `index.lock`, Git's own lock, so every
other Git command that would change that index fails meanwhile; a lock another process holds
refuses with `WRITE_FAILED` and nothing changed. Every index read and write goes to one private
snapshot taken under the lock, which replaces the index at the end. A resume that found the next
group staged (`hookStaged`) unstages exactly that group this way, only while the snapshot still
stages exactly that group: an entry staged since the proof, beside it or at a parent of a staged
deletion, refuses with `WRITE_FAILED` and the index unchanged. The working tree keeps the group's
bytes.

The ledger route re-checks the source, then proves the snapshot once: it may differ from `HEAD`
only at dirty residual paths, each holding its descriptor's entry, so a newer staged entry anywhere,
at a parent of a residual path or below it included, stops the release before anything is
discarded. Per path it then re-checks the selected source entry with the source `HEAD` (the
entry's selected bytes read after every other source Git read for it, a rename source included, and
a staged entry accepted only while its index entry stays the same across its blob read), moves the
path's file into a private quarantine directory in the worktree and proves it there against its
descriptor, so what is proven is what left the worktree; a changed file is put back and stops the
release. The proven bytes go to the object database, and every discarded file is kept as one tree
at `refs/effective-flow/released/<RECORD_ID>/<tree>` before the quarantine is cleared, so a source
changed after its check never costs the only copy; the ref stays until the user deletes it. A path
`HEAD` tracks then gets `HEAD`'s entry and file through `checkout-index` without `--force`, which
never replaces what stands at the path; a residual file `HEAD` does not hold loses its entry and
file. The worktree is then proven clean. A restore that stops part-way keeps what it took, writes
the index of what it did and names the paths already restored, and a retry releases the rest. A
tracked path whose restore would delete a file outside the residual, such as an ignored file in a
directory that replaced it or a file standing at one of its parents, stops the release with
`UNSAFE_TARGET` before that path is discarded, on every retry too: the check runs before the first
discard and again right before the path's file is taken, and such a directory goes only through
`rmdir`, so a file added below it meanwhile is never deleted. The branch and its commits stay. A
released record whose worktree is fully gone stays removable (removal condition exception above).

Every Git call these operations make inside the recorded worktree or the selection's source root
follows the proof that its common directory is this repository's, with `core.fsmonitor=false`.

### Operations

```text
node <skill-root>/scripts/effective-flow-state.mjs ledger init <<< '{"cwd":"<RUNTIME_STATE_ROOT>","executionRoot":"<EXECUTION_ROOT>","recordId":"<RECORD_ID>","sessionId":"<SESSION_ID>","manifest":<bound manifest>,"groups":[["<endpoint>",…],…],"base":{"branch":"<BASE_BRANCH>","oid":"<CREATION_OID>"},"visibility":"<standard|hidden>","language":{"git":"<de|en>","forge":"<de|en>"},"completion":"<pr|local-merge>","baseArgument":"<origin/BRANCH>","baseRef":"<BASE_REF>"}'
node <skill-root>/scripts/effective-flow-state.mjs ledger append <<< '{"cwd":"<RUNTIME_STATE_ROOT>","executionRoot":"<EXECUTION_ROOT>","recordId":"<RECORD_ID>","sessionId":"<SESSION_ID>","commitOid":"<COMMIT_OID>"}'
node <skill-root>/scripts/effective-flow-state.mjs ledger reconcile <<< '{"cwd":"<RUNTIME_STATE_ROOT>","executionRoot":"<EXECUTION_ROOT>","recordId":"<RECORD_ID>","sessionId":"<SESSION_ID>"}'
node <skill-root>/scripts/effective-flow-state.mjs worktree resume-check <<< '{"cwd":"<RUNTIME_STATE_ROOT>","executionRoot":"<EXECUTION_ROOT>","recordId":"<RECORD_ID>","visibility":"<standard|hidden>"}'
node <skill-root>/scripts/effective-flow-state.mjs worktree transition <<< '{"cwd":"<RUNTIME_STATE_ROOT>","executionRoot":"<EXECUTION_ROOT>","recordId":"<RECORD_ID>","from":"<aborted|failed>","to":"active","reason":null,"sessionId":"<SESSION_ID>","branch":"<BRANCH>","workflow":"deliver","adoption":"partial-diff-resume","visibility":"<standard|hidden>"}'
node <skill-root>/scripts/effective-flow-state.mjs worktree transition <<< '{"cwd":"<RUNTIME_STATE_ROOT>","executionRoot":"<EXECUTION_ROOT>","recordId":"<RECORD_ID>","from":"<aborted|failed>","to":"cleanup-ready","reason":null,"sessionId":"<SESSION_ID>","release":"partial-diff"}'
```

`adoption` (`plan-pr-continuation`, the default, or `partial-diff-resume`) is valid only with
`to: "active"`; the resume requires `branch`, `workflow` and `visibility` and forbids
`fetchedHeadOid`. `visibility` is valid only for the resume, `release` only from `aborted` or
`failed` to `cleanup-ready`. Every `visibility` input is `standard` or `hidden`: the resolver's
`data.visibility`, passed verbatim.

- **`ledger init`**, by the session owning the `active` record, writes once, no-clobber, under the
  record lock. Beyond the record's proofs it refuses `creation-tip` (the branch moved),
  `base`, `source-root` and `reconcile` (with `mismatches`); a `completion` outside `pr` and
  `local-merge` is `INVALID_INPUT`, and so is `baseArgument` or `baseRef` without the other, an
  invalid one, or a `baseRef` other than `baseArgument` and `origin/<base.branch>`; both are
  optional and omitted without a Base branch argument. It returns `written: true` with `bytes`,
  `maxBytes` and the effective `completion`, or above the bound `written: false`,
  `reason: "size-bound"` with the worst case as `bytes` and `limitBytes`, writing nothing; standard
  input above the bound up to 1 MiB gets that result too, larger is `INPUT_TOO_LARGE`. A second
  init is `LEDGER_EXISTS`.
- **`ledger append`** adds the next group's commit under the lock when `ledger`, `complete` (a
  group is still open), `tip` (it is the branch tip), `parent` (the previous ledger commit or
  `creationOid`), `paths` (exactly that group's endpoints) and `blobs` (each descriptor's blob and
  mode) hold. Repeating the recorded tip is `appended: false`.
- **`ledger reconcile`** is the read-only resume reconcile of the owning session's `active` record:
  committed endpoints against the tip's tree by blob and mode, residual endpoints against the
  worktree by bytes and the index (`residual` also covers a skip-worktree or assume-unchanged
  endpoint), no other dirty path, no hidden entry (`hidden`) and no ignored file at an endpoint,
  committed ones included (`ignored`), and the resume's `source` check; nothing is re-planned. A tip the
  ledger lacks is `history`, and a source not proven this repository's or equal to the delivery
  worktree is refused as `source-root`. It returns `exact`, `mismatches` (`head`, `committed`,
  `residual`, `index`, `extra`, `hidden` and `ignored` as `{paths, count}`, `sourceDrift` a count), `staged` `{paths, count}` (residual
  endpoints staged away from `HEAD`, no mismatch by itself), `next`, `remaining`, `tip`,
  `sourceHeadOid` (the source `HEAD` read) and `sourceAdvanced` (an accepted `local-merge` advance).
- **`worktree resume-check`** evaluates every resume and release proof, tip recovery included, and
  writes nothing; it observes the record lock without taking it. It returns `resumable`,
  `resumeProofs`, `unevaluated`, `releasable`, `releaseRoute`, `releaseProofs`, `releasePaths` and
  `releasePathCount` (for an eligible `ledger` route the bounded dirty residual paths a release
  discards and their count, otherwise `[]` and 0), `hasLedger`, `completion` (the ledger's
  effective value, or `null` without one), `baseArgument` and `baseRef` (present only when
  the ledger records them), `source` (`{root}` of the ledger's manifest, or `null`),
  `committed`, `remaining`, `next`, `recoveredTip`, `hookStaged`, `lock` and the bounded refusal
  `details`.
- **Resume adoption** returns `resume` with `recovered`, `committed`, `next`, `remaining`,
  `remainingGroups`, `tip`, `hookStaged`, `hookStagedEntries`, `base`, `language`, `visibility`,
  `completion`, `baseArgument` and `baseRef` (present only when the ledger records them),
  `sourceRoot`, `sourceHeadOid`, `sourceAdvanced`, `groups` and `selection`:
  `sourceHeadOid` is the source `HEAD` the `source` proof accepted, and `sourceAdvanced` is true
  only for an accepted `local-merge` advance; `groups`, every group with its `paths` and
  commit `oid` (`null` while open), is canonical, `committed` and `remainingGroups` are views of
  it, and `selection` lists each manifest entry's `path`, `selectionOrigin` and `renameFrom`. With
  `hookStaged`, `hookStagedEntries` lists each path of `remainingGroups[0]` with the index `mode`
  and blob `oid` the resume proved staged and then unstaged (both `null` for a staged deletion);
  otherwise it is empty. No file content or digest.
- **Release** returns `release` `{route, restored}`.
- **`worktree remove` with `"integratedInto":"<LOCAL_BRANCH>"`** is `deliver`'s only removal after
  its local merge updated the base, and the only override of the `retain` policy. The value must be
  a valid branch name (`git check-ref-format --branch`) other than the record's branch, on a call of
  exactly one `partial-diff` record without `integrationRoot` or `publishedPlans`; anything else is
  `INVALID_INPUT` with nothing changed. Under the record lock and before any write, while the
  ledger still exists, the helper requires a valid ledger whose `base.branch` is `<LOCAL_BRANCH>`,
  `refs/heads/<LOCAL_BRANCH>` a real branch, and
  `merge-base --is-ancestor <tip> refs/heads/<LOCAL_BRANCH>`. The removal then runs as usual; with
  the tip and ancestry proven again, the branch is compare-and-deleted at that tip, never by
  `git branch -d` or `-D`; the same ref transaction verifies that `refs/heads/<LOCAL_BRANCH>`
  still holds the commit the ancestry was proven against, so a base that moved meanwhile keeps the
  branch (`ref-moved`). A failed proof or refused deletion does not stop the removal: the
  worktree, the record and its ledger are removed as usual and only the branch is kept, as the
  removed item `BRANCH_RETAINED` with `branch.reason` (such as `ledger`, `base-mismatch`,
  `not-ancestor` or `ref-moved`) and `branch.integratedInto`, never retried, the merge intact.

`INTERRUPTED` after the resume's recovered-tip append and before its record write carries
`written: false`, `ledgerAppended: true` and `appendedOid`: the record is unchanged and the next
resume finds that entry recorded. After the record write it carries `written: true` and the
`resume`; a release that had restored paths completes its record write and carries `written: true`
and the `release`.
