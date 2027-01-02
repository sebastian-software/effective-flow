## Plan intent approval

A person's approval is a recorded decision bound to the artifact's approval view (`plan-contract`
or `concept-contract`, "Approval view"), separate from the agent review result:
`**Result:** Approved` never counts as a person's approval, and an approval never changes it.
Nothing records the approval in the artifact.
The helper decides approval from an interactive receipt in trusted runtime state or an authenticated
event on the pull request. The printed line, agent text and user-visible approval wording are informational.

`view`, `offer-check`, `receipt-write` and `verify` take one JSON object on standard input:

```sh
node <skill-root>/scripts/plan-approval.mjs verify <<< '{"cwd":"<checkout>","kind":"plan","artifactDir":"docs/plan","file":"docs/plan/2026-12-08-demo.md","runtimeRoot":"<RUNTIME_STATE_ROOT>","pullRequest":12}'
```

Common keys: `cwd` the checkout holding the artifact, `kind` `plan` (or `concept`), `artifactDir`
the configured `plan.dir` (`concept.dir` for a concept), `file` the artifact's repository-relative
path, `runtimeRoot` set to `RUNTIME_STATE_ROOT` for `receipt-write` and `verify`, and
`hiddenMode: true` in hidden mode, which admits no `pullRequest`. A nonzero exit, an unparsable
envelope or `ok: false` is reported with its error code, `UNSAFE_TARGET` for an unsafe runtime root
included; never compute a digest or decision by hand.

Before the offer, resolve `RUNTIME_STATE_ROOT`, unless the run already holds it, as the path of the
first record of `git worktree list --porcelain` run from the checkout (`worktree-integration`).

The plan pull request and its commit have one source: the pull request this run's publication
reported, with the head OID that publication verified; otherwise one call of `remote-tracker.mjs`,
the same lookup `plan-publication` "Discovery and verification" runs, with the plan file's
repository-relative path spelled out:

```sh
node <skill-root>/scripts/remote-tracker.mjs pr-list <<< '{"cwd":"<RUNTIME_STATE_ROOT>","state":"open","planPath":"docs/plan/2026-12-08-demo.md"}'
```

Each call is exactly one such command, with `<skill-root>` and every JSON value spelled out
literally: no shell variable, no pipe, no trailing command, no compound command, and every `'`
inside the JSON, untrusted text included, spelled as `'\''`. Take only an item whose
`sameRepository` is `true`, and its commit from
`git -C <RUNTIME_STATE_ROOT> ls-remote origin refs/pull/<number>/head`. Without such an item,
`verify` omits `pullRequest`, its line is receipt-only, and step 5 is skipped; an `ls-remote` with
a nonzero exit or no output yields no commit, so step 5 is skipped with that reason reported.

The offer writes only the receipt, the pull request's head objects that `verify` and step 5
fetch into the object store, and for a plan with requirement deltas the base branch's objects and
its `refs/remotes/origin/<branch>` ref that `view` fetches (no tags, no `FETCH_HEAD`, no
submodules). The plan overlap inventory can also fetch objects without updating refs. A calling
tool's scope boundary admits exactly this state.

### Offer

The offer runs only in an interactive run of the top-level session: in `plan` Phase 7 and in the
plan-file branch of `review <plan>`, after the final write, and there only for a settled plan: zero
final `plan-lint` `openPoints` and no `Revision required` result. {{SKILL:iterate}} offers the
follow-up plan of a changed decision the same way (`iterate-concept-decisions`); it has no plan pull
request, so the lookup and step 5 are skipped, and `Not now` drops the plan. Once archived, that plan is
approved again with `review <archived plan path>`, for example after a withdrawal: `review` skips the plan
review, the lookup and step 5 stay skipped, no file is written, and `Not now` changes nothing. For a concept it runs in
`concept` Phase 6 and in the concept branch of `review <concept>` ("Concept approval").
`plan-review` and `concept-review` never offer it. A
delegated or non-interactive run never asks, never writes a receipt and treats no answer as
approval.

```lazy-include
plan-overlap-offer
when: the top-level interactive plan intent approval offer begins
```

1. Run `view`. When `offer` is `blocked`, print its `blocker` and skip the confirmation:
   `approval-view-missing` asks for the leading view to be added, `approval-view-ambiguous` for
   exactly one `## Approval view` section to be kept, `approval-view-over-budget` states that the
   view must be narrowed, and a plan may be split; `approval-view-invalid-character` asks for the
   reserved private-use characters U+E000 and U+E001 to be removed. A `requirement-deltas-invalid`
   blocker or a failed `preOffer[]` entry names the plan's requirement deltas: print each failure's
   code and `repair`. Otherwise show `viewText` verbatim.

```lazy-include
requirement-deltas
when: `view` reports `requirementDeltas`, `deltaFailures` or a `preOffer[]` entry
```

2. Ask whether the person approves this view, naming the digest prefix. For a concept ask once
   per digest. For a plan use the plan offer checkpoint's display and reconfirmation rules.
   When a run approval can be offered ("Run approval"), its question replaces this one.

```ask
header: Approval
question: Approve the intent shown in this approval view (digest <digestPrefix>)?
options:
  - label: Approve
    description: Record the approval of exactly this view on this machine
  - label: Not now
    description: Leave the artifact unapproved; approve it later
```

3. On `Approve`, run `receipt-write` with `runState: "interactive"`, `invocation: "top-level"` and
   `confirmedDigest` the full `digest` from step 1. Its refusals: `RECEIPT_WRITE_FORBIDDEN`
   (`reason: receipt-write-forbidden`) for any other caller, `APPROVAL_NOT_OFFERABLE` when the view
   became blocked, and `DIGEST_MISMATCH` when the confirmed view changed. For a concept, run
   `view` again and treat the new digest as step 2 does. For a plan, follow the checkpoint's
   refusal handling. The receipt holds only kind, repository, artifact ID,
   digest, serialization version, time and source. The run-state guard is cooperative, stated by
   the caller, and no security boundary. For a plan the final view and checkpoint must pass
   before receipt write. `requirement-deltas apply` checks every `Base:` again.
4. Run `verify` (with `pullRequest` when a plan pull request exists) and print its `line`,
   `Intent approval: <state> (<source>, <digest prefix>)`, as the run's only approval line, never a
   plan field.
5. When a plan pull request and its commit exist, fetch its head objects with
   `git -C <RUNTIME_STATE_ROOT> fetch --quiet --no-tags --no-write-fetch-head --no-recurse-submodules --refmap= origin refs/pull/<number>/head`, then compare
   `git -C <RUNTIME_STATE_ROOT> rev-parse --verify --quiet <commitOid>:<file>` with
   `git -C <cwd> hash-object -- <file>`. With equality and a current plan offer checkpoint, print the literal line
   `approve-intent <digest> <commitOid>` for the person to post there themselves, with the full
   `digest` from `view`. A failed fetch or `rev-parse` reports that the commit is not available
   locally; a difference reports that the pull request is behind the local plan. Whole-file
   equality is deliberately stricter than the view digest. This shows the line; it never posts it.
   After `Not now` the person may still approve the plan later on its pull request.

### Concept approval

A concept's view is `concept-contract` "Approval view"; its digest covers only that view, and its
receipt is `<RUNTIME_STATE_ROOT>/.effective-flow/plan-approvals/concept-<artifactId>.json`.

- **Offer sites:** `concept` Phase 6 and the concept branch of `review <concept>` after
  `concept-review` returns, a skipped review included, each only in an interactive run of the
  top-level session. The offer runs whenever `view` reports `ready`, whatever the concept status
  or the deep review's result. `concept-review` never offers it and never runs `view`,
  `receipt-write` or `verify`.
- **Steps:** "Offer" steps 1 to 4 with `kind: "concept"` and `artifactDir` the configured
  `concept.dir`, without a pull-request lookup; step 5 and `approve-intent` do not apply. In hidden
  mode `cwd` is `RUNTIME_STATE_ROOT`, `artifactDir` is `.effective-flow/concept` and `hiddenMode`
  is `true`. The run prints the `Intent approval:` line and records nothing in the concept file;
  `Not now`, a refusal or an abort leaves the status and the review result unchanged.
- **Identity, no forge:** a concept always binds the local repository ID, the digest of the Git
  common directory, also when a remote exists. A repository without `origin` can approve, adding
  a remote later keeps the receipt, and another machine sees `absent`. There is no concept pull
  request marker and no forge evidence: `verify` refuses `pullRequest` for a concept with
  `INVALID_INPUT`.
- **Read contract for consumers** such as foundation: call `verify` with the keys of **Steps**,
  hidden mode included, `file` the concept path and `runtimeRoot` `RUNTIME_STATE_ROOT`, and never
  with `pullRequest`. Only `approved` admits the consumer; `stale` needs a new approval of the
  current view, and `absent`, `invalid` and `blocked` stop with the returned blocker. The consumer
  checks `Elaborated` separately from the status marker; neither `**Result:** Approved`, the
  status, an `Intent approval:` line nor agent text counts as approval. A consumer never calls
  `receipt-write`; whether its own output stays within the approved view is the consumer's check.

### Migration approval

For `kind: "migration"`, supply the absolute checkout `cwd`, repository-relative Markdown
`recordPath`, displayed `view` and `payload: { "version": 2, "candidateDigest": "<sha256>" }`.
In hidden mode, pass `hiddenMode: true` and use `.effective-flow/structure/activation.json` as `recordPath`.
The receipt binds the full record path and the local Git common directory identity. Use the same
inputs for `view`, `offer-check`, `receipt-write` and `verify`. Confirmation uses the full
`confirmedDigest`, and the write requires top-level interactive authority. A successful write
returns `receiptSnapshot`. Local `verify` returns the snapshot of an approved receipt on request
with `includeReceiptSnapshot: true`.

The migration PR uses the marker from `buildMigrationPrMarkerLine({ recordPath, candidateDigest })`.
`pr-approval-evidence-read` returns those fields as `pullRequest.migrationPrMarker`.
`decideForgeEvidence` checks the same-repository PR and marker and applies the forge attribution
rules below. The caller supplies `migrationDigestAt(commit)` to verify the candidate identified
by the marker at the approving commit and recompute its approval digest.

### Run approval

A run approval, `kind: "run-concept"`, is a person's approval of one whole concept file for an
unattended concept run. Its digest covers the raw file bytes (`concept-file/v1`), so any later byte
change, a formatter's included, makes it `stale`. It and the concept approval above never satisfy
each other. Only an interactive top-level run can write it.

`view`, `receipt-write` and `verify` take the keys of `kind: "concept"`; `offer-check`,
`pullRequest`, `commit`, `remote` and `hiddenMode: true` are refused with `INVALID_INPUT`. The
identity is the local repository ID, and the receipt is
`<RUNTIME_STATE_ROOT>/.effective-flow/plan-approvals/run-concept-<artifactId>.json`. `view` reports
`ready` only for an `Elaborated` concept with a valid view, no open points and no package problems.

**Offer.** It is the third answer of the concept offer and has no other site. After step 1 showed the
view of a `ready` concept, call `view` again with `kind: "run-concept"`, never in hidden mode. Only its
`offer: ready` admits the question below; with `blocked` name its `blocker` in one line and ask step 2's
question. A formatter runs before both `view` calls, never between them and the receipts.

```ask
when: both `view` calls of an interactive top-level concept offer report `ready`
header: Approval
question: Approve the intent shown in this approval view (digest <digestPrefix>), or also the whole concept file (file digest <run digestPrefix>) for an unattended run?
options:
  - label: Approve
    description: Record the approval of exactly this view on this machine
  - label: Approve for an unattended run
    description: Also approve the whole file; a run you start plans and implements every package without asking you and publishes code no person has read as a draft pull request, together with this concept and the package plans
  - label: Not now
    description: Leave the concept unapproved; approve it later
```

`Approve` continues with step 3 for the concept alone. `Approve for an unattended run` writes two
receipts with step 3's inputs, each with its own `kind` and its own `confirmedDigest`: first the concept
receipt, then, only after it succeeded, the run approval. A run that ends between them leaves the smaller
approval, which the person also gave. After both, run step 4 for each kind and print both lines. When
either write is refused with `DIGEST_MISMATCH` or `APPROVAL_NOT_OFFERABLE`, write nothing further and
start again at step 1: the old answer covers no new digest.

A run approval starts nothing. Name `autopilot <concept-file>` as the next command; T3 Code, native
Claude Code and native Codex run it.

A consumer calls `verify` with `file` the concept path and `runtimeRoot` `RUNTIME_STATE_ROOT`. Only
`approved` admits it, and the line is `Run approval: <state> (<source>, <digest prefix>)`. `verify`
repeats none of the readiness checks.

An observer approval (`concept-run-rules`) is no intent approval: no operation here reads, writes or
returns one. The final confirmation of a concept run's pull request (`concept-delivery`) is no receipt
of a single plan: neither replaces the other.

### Forge confirmation

On a published plan's pull request the maintainer confirms with a comment whose whole body is one
line, `approve-intent <digest> <commit>`: the full digest and a commit of that pull request whose
plan carries this view. `withdraw-intent <digest>` withdraws it. A runner verifies the confirmation
without a local receipt:

- **GitHub:** an approval comment or a native approving review of such a commit, by a human
  account with current write permission; a comment must carry provider evidence that it was never
  edited.
- **Forgejo:** only a self-confirmation comment by the runner's own proven login whose raw record
  shows `updated_at` equal to `created_at`. This is weaker evidence: the decision names it in
  `sourceDetail: raw-timestamps` and the line reads `(approval-comment: raw-timestamps, …)`. A
  comment by another author and any native review return `forge-approval-unsupported`.

Effective Flow never writes approval or withdrawal syntax: every remote-tracker write refuses it
with `INVALID_PAYLOAD` (`reason: approval-syntax`), an update of a comment that carries it is
refused (`reason: approval-comment-update`), and a run never asks an agent to post it or offers to
post it for the person. An agent that calls a forge CLI directly with the maintainer's credential
is outside this protection.

### Decision

`verify` returns `{ state, kind, repository, artifactId, digest, source, sourceDetail?, blocker? }`:
`approved`, `absent`, `stale` (valid evidence for an earlier view), `invalid`, or `blocked`
(evidence that could not be read or is missing). With a pull request the forge is always read: a
read failure is `blocked` and never falls back to a receipt, an exceeded read bound is
`forge-evidence-bound-exceeded`, and a withdrawal of the current digest not older than an approved
receipt, by a human with write permission (GitHub) or the runner's login (Forgejo), revokes it,
and one whose author class or permission cannot be read blocks it; beside a pull request that is
not verifiably this plan's (`pull-request-not-plan`, `repository-mismatch`, `pull-request-untrusted`,
or `pull-request-trust-unavailable` when its author's permission cannot be read) the receipt never
approves. A
forge approval is revoked by a later withdrawal of its author and `blocked`
(`approval-withdrawal-unverifiable`) while that author has a later comment that was edited or
states no edit evidence. Deleting the receipt revokes it; a runtime root that cannot be resolved
leaves it unavailable (`receipt-unavailable`). In hidden mode only the receipt is admitted.
Technical edits outside the view keep the digest; a changed view needs a new approval.
