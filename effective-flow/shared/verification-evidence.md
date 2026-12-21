## Portable worker delegation

Names matching `effective-flow-<worker>` in this instruction identify bundled worker contracts, not installed custom-agent roles. Only the workflow/tool orchestrator starts workers or analysis fan-out. When a worker is selected, read only its matching `workers/effective-flow-<worker>.md` file, then delegate through the host harness's built-in general-purpose subagent mechanism when permitted and available or the eligible T3 transport in shared/t3-delegation-transport.md, subject to the delegation mandate and any route already fixed by the caller. Use zero inherited turns when supported, otherwise the smallest supported history. Use that contract as the worker instructions and add a compact, self-contained handoff containing the objective, relevant artifact paths, anchors, scoped paths and ownership, execution and runtime-state roots when writes are allowed, resolved language, authority and write limits, and completion protocol. The worker is a leaf executor: it starts no child and returns missing essential context to the orchestrator. Do not request a custom role by the contract name. If neither route is available, stop with a clear explanation; a single spawn the host refuses at run time is a declined delegation and follows the site's existing handling. Never claim that an undiscoverable worker ran.

## Verification evidence

A verification record carries the checks a producer observed in this run to `effective-flow pr`, bound
by a content digest to the content it verified, so content changed after verification never makes
an earlier result look current. Use the shipped helper as
`node <skill-root>/scripts/verification-evidence.mjs <operation> <<< '<json>'` with the operation
`evidence-build`, `evidence-parse`, or `evidence-render`; the payload's `cwd` names the repository,
so no `cd` precedes it. Each call is exactly one such command, with `<skill-root>` and every JSON value spelled out literally: no shell variable, no pipe, no trailing command, no compound command, and every `'` inside the JSON, untrusted text included, spelled as `'\''`. Accept only its single JSON envelope. An envelope with
`ok: false`, a nonzero exit, or `data.status: "rejected"` is a gap reported with its error code or
`data.reason`: it never blocks a commit or a pull request, and no partial record is ever passed on
or published.

### Handoff line

For a planless hidden delivery, the verification phase also compares the candidate's behavior
against the verified target and the local capability specs. Set the private
`verification: no-normative-change` judgment only when the verified delta leaves all applicable
normative behavior intact. Carry its checked tree and base OIDs into handback. Reverify if either
changes. These private judgments never enter the verification record or the PR.

A producer passes exactly one line in its `effective-flow pr` call: `Verification evidence: <record>`
with `data.record` of `evidence-build` verbatim, or `Verification evidence: none` when it built no
record. A handback caller that is no producer (`docs`, `maintain`, `iterate`, and `merge-gate`
through `iterate`) passes no such line. Never edit, re-encode, or persist a record.

### Producer mapping

A producer maps only checks it observed in this run, each with required `check` (what ran, such as
`pnpm test`), `outcome` and `provenance` from the bullets below, `scope` (what it covered), optional
`limitation` omitted, never left empty, `comparison` only with `baseline-failure`, `source` only as
below, no other key:

- a check this run executed and whose outcome it observed: `passed` or `failed`, provenance
  `executed`;
- a check deliberately not run or not runnable here: `skipped` or `unavailable`, provenance
  `not-run`, with the reason as `limitation`; a full suite `not executed (time)` under
  `full-suite-limits` is `unavailable`, with `not executed (time)` and its prerequisite id
  (`wall-clock` or `host-timeout`) as `limitation`;
- a failure proven unchanged by a comparison this run executed against the diff-baseline
  `baselineTree` (refactor's Phase 2 baseline): `baseline-failure`, provenance `baseline-compared`,
  with `comparison` `{"base": "<diff-baseline baselineTree>", "unchanged": true}`; without such a
  comparison the failure is `failed`.

Its only source is the per-command outcomes that this run's `effective-flow-code-validator` and
`effective-flow-test-writer` reported (for deliver, its own step 4.3 commands), and a gate the top-level
thread ran and awaited itself under `top-level-gate-run`, mapped with `source` `orchestrator`: an
observed run `passed` or `failed`, provenance `executed`; a gate not run `skipped`, provenance
`not-run`; qualitative reviewer output and review findings are never mapped. A plan, a command named only in prose, CI that has
not run, and a zero exit of an evidence-reporting tool without an observed outcome are never
`executed`. A full suite's `scope` may end with its `admission wait <duration>; run time <duration>`
values from `full-suite-limits`, any other check's with its `admission wait <duration>`, never an estimate. Keep text fields to short single-line command and scope names, never log output, a
record id or a token. The
helper rejects, never redacts, a field carrying among others an absolute, home-relative or `file:`
path, a URL with credentials, a mention, an issue-closing keyword, HTML, a backtick, `|`, a secret-
or log-shaped value or an invisible character, and in hidden mode a workflow name or plan path.

### Worktree producers

Before the diff baseline is discarded, call `evidence-build` with `cwd` the `RUNTIME_STATE_ROOT`;
`tree` the `currentTree` of the last diff-baseline render preceding the last passing validator run;
`objectDirectory` `<diff-baseline dir>/objects`; `planDir` the resolved `plan.dir`; `planPaths` the
run's plan file and its archive path under `plan.dir` (`[]` without a plan file and always in
hidden mode); `visibility`; `producer`; and `checks`. The snapshot per producer:

- `fix`: the Phase 4 render, `reviewTree`;
- `refactor`: the Phase 5 render;
- `build`: the Phase 7 step 1 render. A repair during that final validation needs a fresh render
  before the validator passes again; without one, build no record. A `limited` final validation is
  that run: map each targeted run as check the runner command the validator reported for it,
  marked as targeted (such as `node --test (targeted)`, `pytest (targeted)` or
  `cargo test (targeted)`), never a fixed command, with its files summarized in `scope`, and the
  full suite as `unavailable`, provenance `not-run`, with the prerequisite id and reason class as
  `limitation`. In every targeted Phase 7, each targeted check run is mapped the same way, marked
  `(targeted)`. After a signature or host-tool timeout, in the second full run too, the `limited`
  mapping above applies. Otherwise the full suite maps from the retained budget state. When the
  step 1 render's `currentTree` equals the `phase5Tree` of a valid Phase 5 full run with
  `zeroFailures`, it is `passed`, provenance `executed`, scope `full suite on the verified tree`,
  with no `limitation`; a valid run with attributed failures keeps the `failed` mapping below. A
  used second full run maps as `passed` or `failed` from its result only when it was valid and ran
  on the step 1 render's `currentTree`. In every other case the full suite is `skipped`, provenance
  `not-run` for the step 1 render's tree. Set `limitation` from Phase 5:
  - valid full run with `zeroFailures` on an earlier tree:
    `full suite passed with 0 failures on an earlier tree; changes since verified targeted`;
  - valid full run with failures on an earlier tree:
    `full suite ran before later corrections; changes since verified targeted`;
  - no valid full run: `no valid full-suite run; changes verified targeted`.

  A failure annotated `pre-existing` or `expected` maps as `failed` with a `limitation` naming the attribution, such as
  `pre-existing on base` or `approved expected failure`; it is `baseline-failure` only when its
  comparison ran against the exact `baselineTree`. No private snapshot tree id, such as
  `phase5Tree` or `baselineTree`, enters a text field or any other forge-visible text.

Carry the resulting line to the handback's `effective-flow pr` call.

### Deliver

Deliver's checks are its own step 4.3 validation; a resumed delivery's evidence is its own fresh
step 4.3 result, never an earlier run's. Its proof chain is step 4.4 `reconcile` (on a partial-diff
resume, `ledger reconcile` with `exact: true` and `staged.count` 0), an empty residual after the
last group (step 5.4), and the clean delivery worktree of step 6. With every link proven, step 6
calls `evidence-build` with `cwd` the `RUNTIME_STATE_ROOT`, `tree` the tree OID of the final head
(`git -C <RUNTIME_STATE_ROOT> rev-parse <final head OID>^{tree}`), no `objectDirectory`, `planDir`
the `plan.dir` step 1.2 read, `planPaths: []`, `visibility` `hidden` or `standard` as step 1.2
recorded, `producer` `deliver`, and `checks` its step 4.3 results mapped as above; a missing link
passes `Verification evidence: none`.

### In pr

**Trust rule.** `pr` accepts a record only on a returning caller's committed handoff that passed its
step 2 (exact head branch, verified head OID, commit-only evidence); a single untyped base value, as
deliver passes, does not disqualify it. A direct invocation ignores any supplied record, whether
pasted, read from persisted state, or passed by a direct caller, and reports the gap. `pr` starts
no validation.

**Render.** Call `evidence-render` with `cwd` the execution root, `record`, `head` the step 3 head
OID, `planDir`, `visibility`, and `language` the resolved `language.forge` (`en` or `de`). The helper
takes heading, labels, and notice from its fixed label table and passes the free-text fields through
as written; never translate or edit its `markdown`.

- **New pull request and plan draft finish:** render in step 9 before any body is sent, before
  step 10 or before the hash-guarded `pr-update-body` dry run. Insert the result as its own block
  after the last derived-body strip/check pass, including one after an inline fallback or
  correction, and before the restored release footers and the machine and lifecycle lines, which
  stay last and byte-identical. A supplied description stays unchanged, the block following it.
- **Outcomes:** `current` inserts `data.markdown` ("Verified on `<short head>`"); `stale` inserts
  its one notice line and no results; `rejected` or a failed call inserts nothing and is reported as
  the gap with its reason. Hidden-mode violations reject the record, never the pull request.
- **Reused open pull request:** its title and body stay untouched; render for the step 12 report
  only.
