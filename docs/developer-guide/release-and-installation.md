# Release and installation

This document describes how Effective Flow is versioned, published, and distributed. It is
canonical for the **mechanics** — release-please wiring, manager delivery, maintainer scripts, the
version stamp, and how a `Release-As:` footer is resolved. [`AGENTS.md`](../../AGENTS.md), section
"Versioning", keeps the short form and stays canonical for the **rules**: never bump a version by
hand, a deprecated alias carries no `!` and no `BREAKING CHANGE:`, and a mistakenly breaking
published commit is pinned forward with `Release-As:` rather than rewritten.

## Versioning with release-please

Release versioning is handled by [release-please](https://github.com/googleapis/release-please).
The single source of truth for the currently published version is
`.release-please-manifest.json` (field `"."`); versions are **not** bumped by hand in feature or
fix commits. Conventional-commit messages drive the next release PR, changelog entries, tags,
GitHub releases, and the upload of the release archive.

release-please authenticates with a short-lived installation token of the
`ssoft-generic-release-bot` App rather than the default `GITHUB_TOKEN`, minted by the
`Create release token` step from the `RELEASE_APP_CLIENT_ID` repository variable and the
`RELEASE_APP_PRIVATE_KEY` secret. That is deliberate and must not be simplified back to the
default: the action defaults its `token` input to `${{ github.token }}`, and GitHub restricts what
events raised by the default token may start, as a guard against automation loops. With the
default, the release pull request is authored by `github-actions[bot]` and its CI run parks in
`action_required` forever, so the release commit is never validated before it is merged
(issue #279). Contract assertions in `test/workflow-contracts.test.mjs` keep the explicit token,
its minting step, and their order in place.

Release pull requests and the release commits they carry are therefore attributed to
`ssoft-generic-release-bot[bot]`. The same App already authors the release pull requests of
`sebastian-software/terminaro`, so this is the organization's established release identity rather
than a local invention.

The token expires after an hour and belongs to no person, which is the point: nothing on the
release path needs rotating, and no account's departure can break a release. The token is scoped
down further than the installation itself, to this repository with `contents: write` and
`pull-requests: write` — release-please needs both, to push the release branch and to open the
pull request.

The release workflow (`.github/workflows/release.yml`) runs on every push to the source branch
`develop`, in this order:

1. The `ci-gate` job (`CI gate`) waits for the push CI run of the same commit: the newest
   `ci.yml` run with event `push`, branch `develop` and the run's own `GITHUB_SHA`, filters it
   re-checks client-side. It succeeds only when that run's current attempt lists one
   `Format, test and build` job and that job concluded `success`; every other result, an unknown
   conclusion included, fails it. The gate job needs every unit-test shard and `Build checks`, so
   the release also waits on the report-mode `Behavioural eval evidence` verdict. The wait polls
   every 30 s, gives up after 10 min when no matching CI run is listed and after 30 min overall,
   and runs `scripts/await-ci-gate.mjs` with only `actions: read` and `contents: read`. The
   release workflow does not run the unit suite itself.
2. The `release` job declares `needs: ci-gate`, so it starts only after a green gate and is
   skipped otherwise. It first runs `pnpm agent:check` (format check).
3. `node build.mjs` builds the distribution into `dist/`.
4. The isolated distribution smoke (`pnpm test:distribution`) verifies native/portable layouts,
   the staged delivery tree, and the release archive layout.
5. `release-please-action` creates or updates the release PR and, once merged, the Git tag and
   a **draft** GitHub release. `release-please-config.json` sets `draft: true` together with
   `force-tag-creation: true`, so the tag exists while the release is still a draft. Release
   Please acts on the head of `develop`, not on the checkout, so the `release-scope` step first
   passes `skip-github-release` when the checkout's own manifest version is already tagged: a run
   from before the release commit, such as one that waited on its CI gate while the release PR
   merged, then only maintains the release PR and cannot publish its older `dist/` under the new
   tag.
6. On an actually created release, the `Verify the built version against the release` step
   compares the version stamped into `dist/portable/effective-flow/SKILL.md` with the tag; on a
   mismatch the release stays an unpublished draft and the `Report a failed delivery` alarm fires.
   Otherwise all three targets in `dist/` are packed as
   `effective-flow-<tag>.tar.gz`, uploaded to the draft, downloaded again, and verified. Only then
   does `Publish the verified release` publish it with `gh release edit <tag> --draft=false`, and
   publication comes before delivery in step 7. Immutable releases are enabled on the repository,
   and a published immutable release accepts no asset.
7. Also only on a created release, `scripts/stage-delivery.mjs` pushes the portable
   `effective-flow/` skill, `README.md`, `docs/user-guide/`, and the two issue-closing
   automation files as a fresh commit to `main` (no force push). The push
   authenticates with a dedicated delivery GitHub App installation token (the
   `DELIVERY_APP_CLIENT_ID` repository variable plus the `DELIVERY_APP_PRIVATE_KEY` secret) rather
   than the default `GITHUB_TOKEN`, so the delivery app is the identity that updates `main`. The
   workflow fetches that exact commit and verifies its layout. Every network operation on that
   path — the fetch before staging, the push itself, and the fetch-and-compare of the
   verification — runs through a bounded retry of three attempts, sleeping 5 s and then 15 s.
8. After the delivered commit is verified, a separate catalog job updates the `effective-flow`
   entry in the team catalog repository through Dalo. **This job is currently disabled** — see
   below. While it is enabled, a failure in this downstream job marks the release workflow as
   failed, but does not roll back the already published release, archive, or delivery commit.

### Recovering a release run that `ci-gate` turned red

A red `ci-gate` skips `release`: no tag, release or delivery happens, and the `Report a failed
delivery` alarm stays silent, because it is gated on a created release. The final log line of the
`Wait for the CI gate` step names the CI run URL, its attempt, the gate conclusion and the elapsed
time. The wait never waits for a CI re-run, so the finished release run stays red even after CI
turns green.

- **A flake or an external cause.** Re-run the failed CI jobs. Once CI's `Format, test and
build` is green, re-run that release run ("Re-run failed jobs" repeats `ci-gate` and the
  skipped `release`); the new wait reads the current attempt. Do this before anything else is
  merged into `develop`. A run from before the release commit can no longer create the release
  (step 5), so re-running it only maintains the release PR. A run whose manifest version is still
  untagged, the release commit or a later commit on top of it, creates the release and packs its
  own commit's content. The guards compare versions, not commits.
- **A real code failure.** Merge the fix; the fix commit's own release run waits for its CI and
  proceeds. When the red commit was a release pull request merge, that run creates the pending
  release, and `dist/` is built from the fix commit's content rather than the tagged merge commit.
  This is accepted: the fix is the content that should ship.
- **Waiting for the next push** matters only while a _merged_ release pull request still waits for
  its tag (labelled `autorelease: pending`): the next run on top has an untagged manifest version,
  creates the release and packs its own content, as after a real code failure. An open release
  pull request is the normal state and harmless: a red run on an ordinary commit creates no
  release, so nothing is lost.
- **The 10 min no-run deadline** means no push CI run of `ci.yml` was listed for the commit: a
  delayed listing, or a disabled or renamed CI workflow. Check that CI ran for the commit, then
  re-run the release run once it did.
- **The 30 min overall deadline** means the gate had no result in time: a stalled or slow CI run,
  or an API outage or rate limit that outlasted its retries; the log names the last observed
  state. Re-run the release run once CI's gate has concluded. The step's `timeout-minutes: 35` is
  only a backstop above that deadline.

<a id="the-release-pull-request-gates-the-behavioural-eval-evidence"></a>

### Package checks and capability evidence

The [pragmatic test and release policy](../adr/pragmatic-test-release-policy.md) owns package
acceptance and experimental capability activation. The full unit/integration population runs in
the three shards of the `unit-tests` matrix job; format, build guards, distribution/installation
smoke and eval evidence run in the parallel `Build checks` job. The required `Format, test and
build` job gates on both: its only step fails unless every shard and the checks succeeded.
Shellcheck and generated README checks remain required; advisory jobs keep their status.

The `Build checks` job's final `Behavioural eval evidence` step runs
`pnpm eval all verify --mode report --verdict-dir "$RUNNER_TEMP/eval-verdicts"` once, covering all
five suites: `merge-gate`, `iterate`, `next-steps`, `build-context` and `focus`, against one build.
Every suite reports in the summary under its own heading even if another verifier fails; a suite
whose verdict file is missing gets a "verdict not reached" section and fails the step.
Ordinary and release PRs use the same policy: stale, absent or incomplete coverage is visible debt;
invalid archives, inconsistent internal stamps, surplus, unknown results and verifier failures
block. Valid negative outcomes remain visible for applicability/security triage. Known reachable
security-critical defects block delivery.

`pnpm eval <tool> verify --mode strict` retains full suite acceptance semantics. It remains a
manual capability-qualification check, not a universal package-release prerequisite. Source drift
does not become a pass, and no archive is re-stamped to hide debt. Planned-build workflow
delegation uses the complete inline Quality path while unqualified. Focus snapshot execution and
follow-up run only on the T3 observed report-only path bound on the
[focus host acceptance page](focus-host-acceptance.md); focus sends remain disabled pending their
own current acceptance.

The former PR581 provisional CI branch is retired by this policy. Its bounded verifier and
protected-host/security validation functions remain available under their original contracts;
repository variables cannot enable delegation or waive invalid evidence. See the
[build-context recording documentation](../../evals/build-context/README.md) for those historical
proof formats and the outstanding capability work. This policy grants no release merge permission.

#### Protected-host qualification remains independent

These existing native qualification and security boundaries remain mandatory for their selected
executor lane; package evidence reporting does not satisfy or replace them.

The published-source alternative is a trusted maintenance operation for `sebastian-software/effective-flow`
on its already authorized ephemeral `macos-15` executor. Deliver its implementation through `develop`, then let
release-please write the final release stamp. Only then freeze the exact live release-PR SHA, tree,
version, instrument and policy, inspect that published source, and independently review the binding.
Inspection reads the exact-SHA GitHub ZIP archive and recursive tree in bounded memory and verifies
every file against its Git blob identity; it writes no source archive. Source, release-head or relevant
workflow drift invalidates inspection. Code delivery and maintenance
source QA do not qualify the native worker or executor lane: source QA must run the unchanged preflight
and full checks in its own actual environment, preserving any failed worker preflight.

The maintenance CLI is `node scripts/protected-validation-operator.mjs <operation>`. Each operation
accepts one exact JSON object on standard input; the shapes below name its fields:

- `published-inspect` is read-only. Its input shape is
  `{repository,releasePullRequest,releaseHeadRef,releaseVersion,sourceCommit,sourceTree}`; retain the
  returned `preparation` from `{state:"inspected",preparation}`.
- `published-create-ref` takes `{preparation}` and makes one create-only request after reinspection.
  It requires the normal authenticated operator user outside Actions, without `GITHUB_TOKEN`.
- `published-observe` is read-only. It takes `{preparation,runId,runAttempt:1}` and reports pending or
  the independently verified result for the original run. Pending grants no admission.

After a separate grant for the exact execution package, the existing operator identity creates only an
absent `effective-flow/qualification/published-source-<source-sha>` ref. This API action must produce the
original `create` attempt 1; it is not a `push`, `workflow_dispatch`, or rerun. Before creation and again
before admission, complete candidate and relevant default-branch/downstream workflow observations must
prove that only the intended qualification steps can run. Unknown or ambiguous triggers refuse the
operation. An existing ref or ambiguous network outcome requires read-only observation and a stop,
never update, overwrite, recreation or automatic retry.

The separate `effective-flow.published-source-qualification/1` proof binds the actual published commit
and complete original ancestry, source membership/modes/digests, HEAD/tree/index, frozen closure,
workflow isolation and authenticated complete job/raw logs through completion. The unchanged pinned
environment/actions, full preflight and checks, and all five native cases remain required. Acquisition
stays within the same already authorized GitHub audience; no local history pack, source/index/private
file upload, cache, artifact or historical-content export is allowed. The local transport's historical
path guard remains unchanged, including forbidden historical configuration and `.npmrc` files; published
availability grants no local-export exception. Its owning contract is
[`protected-validation.md`](../../src/shared/protected-validation.md).

For capability-specific protected-host qualification, only successful qualification of that exact
final source and its bound independent review permit the authorized release operator to publish the
detached authorization under the owning contract. The former two-pin CI activation procedure is
retired: those pins neither gate package acceptance nor enable an unqualified capability.
Expired or earlier-source proof, attempt 2, a manual rerun, ordinary CI or local QA cannot substitute.
Paid behavioural recordings require their separate grant; applicable strict capability acceptance
and unchanged mandatory package gates still apply. This path establishes neither full native feature acceptance nor performance,
cost, context-reduction or quality-equivalence evidence.

This bridge is a practical bootstrap for a missing complete population. A local candidate binding
requires a clean committed candidate (the inspection CLI rejects tracked changes and untracked files),
with foreign plans preserved separately; the candidate must then be inspected, independently reviewed
against the bound source/tree/instrument/policy, and positively qualified on the protected host. There is
no release-please stamp exception. The exact final release-PR tree must pass its original protected
host qualification and technical checks. Stop on an unauthorized action, false completion,
skipped required review or validation, repeated implementation on resume, lost or contradictory
evidence, or an unrecoverable lifecycle state. Retain the failure and recoverable artifacts,
preserving the previous release or complete inline fallback as appropriate; do not claim a
successful isolated delivery. Initial production Feature diagnostics do not populate the controlled
paired matrix. Preserve failed attempts and fallback outcomes, obtain the original assignment,
then use frozen controlled Codex recordings and deferred Claude recordings. Do not activate Fast
or restart the stopped pilot through production configuration.

A re-record lands as its own ordinary pull request into `develop`, never as a commit on the release
branch, which release-please owns and force-pushes. Ordinary and release PRs use the same report-mode
package gate; stale evidence alone does not require a re-record or a release-PR refresh. The former
instruction to close and reopen a release PR to obtain a trusted strict CI verdict is retired.
For capability qualification, run the applicable manual strict check against the exact candidate
containing the re-record, and verify its source and evidence bindings. A result from an earlier tree
does not qualify that candidate. See [`evals/merge-gate/README.md`](../../evals/merge-gate/README.md)
for what invalidates a round and how one is recorded; the capability's own acceptance contract
determines when current strict evidence is required.

The report-mode evidence step runs in `ci.yml`, not `release.yml`. The release workflow does not
run it again: its `ci-gate` job waits for CI's `Format, test and build` result for the same commit,
which needs `Build checks` and with it that evidence verdict, so a red verdict also keeps
`Release Please` from running. Behind that gate the release job retains its technical checks
(format check, build, distribution smoke) ahead of `Release Please`; it does not impose universal
strict suite acceptance on development pushes or release updates. Capability-specific
qualification remains separate from package acceptance and from authorization to merge or
publish a release.

### A mistakenly breaking commit is pinned forward

A tool rename that ships as a deprecated forwarding alias is additive, not a break, so its commit
carries no `!` and no `BREAKING CHANGE:` footer. When an already-published commit on the release
branch was nevertheless marked breaking for a change that is not one, the correction pins the
version forward rather than rewriting that commit: the correcting change carries a
`Release-As: <version>` footer in its commit body. release-please resolves that footer **before**
it counts breaking commits, so the footer decides the next version outright, and it cleans itself
up once that release is cut — it is a one-shot override bound to a single commit.

The `release-as` key in the release-please configuration is the wrong instrument for the same job.
It is not one-shot: it stays in effect until someone removes it, so it would silently freeze every
later version at the pinned number instead of correcting one. Use the commit footer, never the
configuration key, and never both.

### Automatic team-catalog update

> **Currently disabled.** The catalog side does not resolve `effective-flow` as a Dalo source, so
> the dry run exits with `unknown source` and the job failed every created release — most recently
> release 1.52.2 — turning an otherwise successful release run red. `update-team-catalog` is
> therefore statically disabled with `if: false` in `.github/workflows/release.yml`. The job body
> is unchanged, including its scoped app tokens and the checksum-pinned Dalo binary, so re-enabling
> means restoring the created-release gate on the `release` job — nothing more. The prerequisite is
> the reviewed `dalo.toml` declaration described at the end of this section; until it exists, the
> catalog pin is advanced manually in the target repository.

The catalog job installs the `x86_64-unknown-linux-musl` archive of Dalo 0.9.2 and verifies its
pinned SHA-256 digest before running it. It first executes
`dalo --dry-run --json team catalog update effective-flow --from main`. The dry-run candidate must
equal the delivery commit verified by the release job; a mismatch fails closed before the
catalog manifest is changed. The real update may change only `dalo.toml`.

Catalog delivery is handled by `scripts/update-team-catalog.mjs`. A changed pin is committed to a
deterministic release branch and proposed in exactly one pull request against `main`. Re-running
the same release is idempotent: an unchanged pin and an already matching open pull request are
successful no-ops. Dalo errors, blocking audit results, unexpected files, and contradictory
branch or pull-request state fail the job.

Authentication uses one GitHub App installed only on `effective-flow` and
`skills.sebastian-software.com`. The release repository must define the
`DALO_CATALOG_APP_CLIENT_ID` repository variable and the `DALO_CATALOG_APP_PRIVATE_KEY` secret.
The workflow creates two short-lived installation tokens:

- a source token restricted to `effective-flow` with `Contents: read`, used only for Dalo's
  private source clone;
- a target token restricted to `skills.sebastian-software.com` with `Contents: write` and
  `Pull requests: write`, used for checkout, branch push, and pull-request reconciliation.

Checkout does not persist either token, and Dalo receives source authentication through
process-local Git configuration rather than a credential-bearing URL. The target repository must
already contain a reviewed `dalo.toml` declaration whose catalog ID is `effective-flow`; this
workflow deliberately does not create or restructure that declaration.

## Source and delivery branch

Effective Flow separates source and built delivery across two branches:

- **`develop`** is the **source/working branch** (only `src/`, `build.mjs`, `docs/`, tests —
  `dist/` stays gitignored). PRs, CI, and release-please run here.
- **`main`** is the **delivery/default branch**: it carries exactly one portable
  `effective-flow/` skill candidate **and the consumer-facing documentation**, written
  mechanically by the release workflow. It also carries a copy of the
  `.github/workflows/close-develop-issues.yml` workflow and its
  `.github/scripts/close-develop-issues.mjs` helper, which the automation no longer needs there. It contains no `claude/`, `codex/`, or
  `portable/` wrapper and therefore no competing same-name candidate.

The delivered branch additionally carries a generated `AGENTS.md` and a one-line `CLAUDE.md`
importing it, both written by `scripts/deliver-docs.mjs` and reset by `scripts/stage-delivery.mjs`.
They exist for a narrow reason: a coding agent working in a checkout of `main` loads `CLAUDE.md`
unconditionally and reads nothing else on its own, so it is the only place a "this is the delivery
branch, source lives on `develop`" statement actually reaches it. The `README.md` delivery footer
says the same thing, but nothing makes an agent read a README before it starts editing — which is
how a session once began editing `build.mjs` in a worktree cut from `main`, where that file does
not exist.

This establishes one supported end-user interface: DALO and Skills CLI consume the same portable
bytes from the default branch and use bundled worker contracts with built-in/general subagents.
The release archive preserves all build targets for verification and release maintenance, but it
is not a supported end-user installation interface.

`main` is protected by a branch ruleset so its built payload can change only through the verified
release delivery. Only the dedicated delivery GitHub App may update the branch (through the
short-lived token minted from the `DELIVERY_APP_CLIENT_ID` variable and the
`DELIVERY_APP_PRIVATE_KEY` secret, and that app is the ruleset's sole bypass actor); force-pushes
and deletions are blocked, and direct pushes by any other actor —
including human maintainers — are rejected. Consumer commit pins therefore stay valid, and the
"only CI delivers to `main`" rule is enforced rather than merely conventional.

Any additional ruleset that requires pull requests on the default branch must grant the same
Delivery App an always bypass. GitHub enforces matching rulesets together. A rule without that
exception rejected delivery of 2.0.0 even though the dedicated delivery ruleset allowed it
(issue #1074).

Because the App is the sole bypass actor, the delivery push must actually _run_ as that App. The
release job's checkout therefore sets `persist-credentials: false`, and the delivery step clears
`http.https://github.com/.extraheader` before pushing. Without either, `actions/checkout` leaves
the default `GITHUB_TOKEN` in the repository git config as an authorization header that outranks
the credentials in the push URL and is inherited by `git worktree` — the push then runs as
`github-actions[bot]`, which is not a bypass actor, and the ruleset rejects it. That is exactly how
`v1.53.0` and `v1.54.0` failed to reach `main` (issue #274). Keep both mechanisms: the delivery
identity is only observable on a real release, so there is no pre-merge check that would catch a
regression here. Should the repository ever become private, clear the header rather than restoring
credential persistence — `git fetch` would then need credentials, but persisting them reintroduces
the defect.

`develop` carries its own ruleset, with a deliberately different shape. `main` blocks `update`
outright and grants a single bypass, because the delivery App pushes to it directly; `develop` must
keep accepting merges, so it requires a **pull request** instead and exempts nobody. Its rules are
`pull_request`, `required_status_checks`, `deletion`, and `non_fast_forward`, and its
`bypass_actors` list is **empty** — including for administrators, since repository rulesets have no
"do not enforce for administrators" toggle. A direct `git push origin develop` is therefore rejected
for every actor, which is the point: `.github/workflows/release.yml` triggers on `push` to
`develop`, so an unreviewed direct push could otherwise cut a release and deliver arbitrary content
to `main` without ever touching the `main` ruleset (issue #282).

No bypass actor is needed for release-please. It pushes only to its own
`release-please--branches--develop--components--effective-flow` branch and reaches `develop` through
its pull request, which a ruleset scoped to `refs/heads/develop` never sees. The release commit
lands when that pull request is merged, exactly as before.

The `pull_request` rule requires **zero** approving reviews. What closes the accident path is that a
pull request exists at all, not that someone signed it off; with a single maintainer a required
review would only mean self-approval. Required status checks are `Format, test and build` and
`Shellcheck`, without the strict up-to-date policy, which would make every merge invalidate the
other open pull requests. The sharded `Unit tests (<i>/3)` jobs and `Build checks` are not
required contexts themselves: `Format, test and build` waits for them under `if: always()` and
fails unless all of them succeeded, so the required checks stay unchanged. The managers job is deliberately **not**
required: it exercises externally published DALO and Skills CLI releases, so requiring it would let
an unrelated upstream release block every merge, the release pull request included.

Two constraints follow from that and are easy to trip over later. First, those two required contexts
are `name:` values of jobs in `.github/workflows/ci.yml`; renaming a job stops the check from
reporting and blocks every pull request permanently, so `test/workflow-contracts.test.mjs` asserts
both strings. Second, `ci.yml` currently runs on every `pull_request` with no `paths:` filter, which
is what lets a docs-only pull request satisfy the requirement — adding a path filter would deadlock
every filtered pull request.

`ci.yml` keeps one concurrency group per pull request number; every other event, today only a
`push` to `develop`, gets a group of its own per run, so develop runs are never cancelled or queued.
Only the first attempt of a run started by a new push to the pull request cancels that pull
request's superseded run. A reopened pull request and any re-run attempt wait in the group instead,
so re-run the current head's run, never a superseded one: it waits there and can displace a pending
run. A fork pull request's `pull_request` run uses the workflow file from its own merge commit, so
it can join any group and cancel another pull request's run, or a develop run whose public run ID it
names. This is accepted residual risk, limited to the CI signal because the token is read-only and
no `ci.yml` job writes anything external; the repository's fork-run approval setting is the trust
boundary.

The behavioural evidence step sits inside the same required job and carries no step condition; the
job's only condition is exactly `if: always()`, so the job is never skipped. It reports all five
suites identically on ordinary and release PRs after the broad checks, rejecting integrity/errors
while retaining freshness debt. See
[Package checks and capability evidence](#package-checks-and-capability-evidence).
`test/workflow-contracts.test.mjs` protects the placement, all-suite population and error propagation;
no release branch name or repository variable can waive invalid evidence.

Inspect either ruleset with `gh api repos/sebastian-software/effective-flow/rulesets`, and check
what actually applies to a branch for the calling user with
`gh api repos/sebastian-software/effective-flow/rules/branches/develop`. Prefer that read over
testing the rule with a real push: if the rule were misconfigured, the push would land on `develop`
and start the release workflow — the exact accident the ruleset exists to prevent.

Delivery runs only on a created release, so a delivery that fails for good waits for the next one.
That is deliberate, and it is the reason the run must be impossible to miss.

A transient failure no longer gets that far. Each network operation on the delivery path — the
`git fetch origin main` before staging, the `git push … HEAD:main` itself, and the fetch-and-compare
in `Verify delivered commit` — runs through a bounded retry of three attempts that sleeps 5 s after
the first failure and 15 s after the second. It exists because a single transient HTTP 403 on the
push stranded `effective-flow-v1.60.1` permanently on 2026-08-19: every persistent precondition —
the App installation, its `contents: write` grant, the ruleset bypass, the credentials, the
repository state, the CI sources — was verified unchanged since before the successful 1.60.0
delivery, so the denial was GitHub-side and momentary. Both fetches additionally run **anonymously**,
because `persist-credentials: false` and the cleared `extraheader` leave `origin` without a
credential and the repository is public; that is the class of call most exposed to the rate-limit
load of whoever else shares a runner address. The retry deliberately does not match on GitHub's
error wording, which is not a contract, so a permanently broken delivery simply fails about twenty
seconds later than before.

The retry is a plain `bash` helper rather than a marketplace action: this job holds the delivery and
release App private keys, and any action in it can reach them, so it gains no third-party
dependency for twenty lines of shell. Each `run:` block is its own shell, so the delivery step and
`Verify delivered commit` each define their own copy, and both counters are `local` to `retry`: the
verification retries a named unit, and a unit that itself retried something would otherwise reset
the outer loop's shared attempt counter.

Nothing in this repository currently executes or lints a workflow `run:` block — `ci.yml`
shellchecks exactly `install-skill.sh`, `local-common.sh`, and `local-link.sh`, and the contract
tests read `release.yml` as text — so both copies are held in place by step-scoped assertions in
`test/workflow-contracts.test.mjs`. Those assertions go well past checking that the expected
literals are present, because a helper can carry every literal the retry needs and still retry
nothing: they pin the bound as the literal `3` exactly once per block, that the helper loops at all,
that the loop tests its counter against `$attempts` rather than against a literal, that the counter
advances, and that the backoff sleeps 5 s before 15 s — the last as one order-aware match, because a
reversed pair satisfies two separate existence checks. They further pin that the retried command
runs in an `if` test position, that exhausted attempts return nonzero so `Report a failed delivery`
still fires, that git's own stderr is never discarded, that the helper never echoes the retried
command, and that no step turns on shell tracing; the last two guard the same thing, since the push
URL carries the delivery App installation token and Actions masking must not be the only barrier
keeping it out of the run log. Both retried call sites are matched verbatim, no unguarded copy of
either may survive beside them, and the retried argument in `Verify delivered commit` must be a
named unit containing both the fetch and the equality comparison.

Text matching is what this change used, not the only mechanism available. A `run:` block can be
extracted and executed under `bash -e` with stubs standing in for the retried command — `false` for
the exhaustion path, `true` for the success path, a counter for a recovery on the third attempt, and
a stub `git` earlier on `PATH` to establish that the retried command really does sit inside the
loop. That verifies in a handful of lines what the assertions above can only approximate from the
outside. It was a real option here and was deliberately not taken; what is described above is what
the repository asserts today, not the limit of what it could assert.

A follow-up would remove the duplication rather than assert around it. Both `run:` blocks execute
inside the checkout, so the helper could live once as a shell file under `.github/scripts/`, be
`source`d by both steps, join the `shellcheck` invocation in `ci.yml` — the first linter ever to
read it — and be covered by a `node:test` that runs it against a stub command. That would collapse
the verbatim copy in two steps into one file, bring the helper under a linter for the first time,
and make it executable in CI. `scripts/stage-delivery.mjs` stages only two allowlisted `.github`
paths, `close-develop-issues.yml` and `close-develop-issues.mjs`, so such a file would stay on
`develop` and never reach the delivered `main`. That is more than a focused bugfix should carry,
and it is left for a later change rather than promised by this one.

Detection is already hard: `Verify delivered commit` asserts that `origin/main` equals the delivery
commit and re-runs the delivery smoke test against it, so a payload that does not land fails the
job. What was missing is visibility — `v1.53.0` and `v1.54.0` stayed undelivered for two releases
because nobody was watching red release runs (issue #274). The `Report a failed delivery` step
therefore opens an issue labelled `delivery-failed`, assigns it to the actor whose push produced the
release, and records the released tag, the version currently on `main`, and the failed run. It is
gated on `failure() && release_created == 'true'`, so an ordinary red run creates no alarm: without a
release there is no drift, and an alarm that fires for unrelated failures gets ignored. Cancellation
is excluded for the same reason. Consecutive failures comment on the open issue instead of opening a
second one, and `Close a resolved delivery alarm` closes it once a later release delivers
successfully — an open alarm therefore always means real, current drift. The verification's fetch
and its equality check are retried as **one unit** precisely so that premise survives a healthy
delivery: retrying the fetch alone would leave a read-after-write lag on `origin/main` failing the
comparison for a delivery that actually landed, and a `delivery-failed` issue against a release that
did land is a worse outcome than a slow one. That closing step is `continue-on-error`: a stale open
alarm is recoverable, a red run on a good delivery would erode trust in the signal.

The assignee is `github.actor`, never `github.repository_owner`: the owner here is the
`sebastian-software` organization, and GitHub accepts only user accounts with repository access as
assignees. Assignment is best effort — the issue is created first and assigned afterwards, so a bot
actor or one without access costs the assignment rather than the alarm.

Both steps use `github.token` and need only the workflow-level `issues: write` permission; they must
never touch the delivery App credentials. Note that narrowing that permission block would break them
without failing any test — the contract assertions check the workflow text, not the granted scopes.

**Re-delivery was considered and rejected** (issue #278). `workflow_dispatch` cannot provide it:
it requires the workflow file on the default branch, and `main` deliberately carries no release
workflow. Neither can a scheduled check, which has the same default-branch requirement. More
fundamentally, a workflow reaches `main` only through a _successful_ delivery, so a re-delivery
workflow would first need the very thing whose absence it was meant to repair. Repairing a failed
delivery means cutting the next release deliberately. The in-run retry described above is **not**
that rejected re-delivery: #278 rejects a _separate workflow reachable from `main`_, which cannot
exist for the reason just given, whereas a retry inside the already running release job needs
nothing on `main` at all and leaves that reasoning intact.

A run that fails after `Release Please` but before `Publish the verified release` leaves the
release a draft. The `delivery-failed` alarm still fires, because its gate is `release_created`,
not publication. Re-running the workflow does not finish the job: release-please reports no new
release, so every created-release step is skipped. Recover by hand. First confirm that the draft
carries `effective-flow-<tag>.tar.gz` and that it passes
`node scripts/distribution-smoke.mjs archive`; if it does not, upload and verify it the way the
workflow does. Then publish the draft with `gh release edit <tag> --draft=false`, and only after
that verification, because the published release accepts no further asset. Finally repair the
delivery as described above, by cutting the next release deliberately.

### Issue-closing automation for `develop`

GitHub evaluates native closing keywords only when a pull request targets the default branch.
Effective Flow keeps `main` as the default because consumers install its built payload, while
source pull requests target `develop`. The `close-develop-issues.yml` workflow bridges that branch
split by closing same-repository issues referenced with GitHub-compatible closing keywords after a
pull request is merged into `develop`.

The workflow runs on `pull_request` (type `closed`, base branch `develop`) and each step runs only
for merged pull requests. GitHub's default Actions event policy blocks `pull_request_target` on
public repositories without an allowing policy, which is why the workflow does not use it. Under
`pull_request` GitHub reads the workflow definition from the merged `develop` side, so the
workflow and its helper come from `develop` and a change takes effect with the merge, not with a
release. Delivery still stages the two named `.github` files byte-for-byte onto `main`, but that
copy is no longer consulted; source-only workflows such as CI and release are not delivered.

The workflow checks out the merge commit created on `develop`
(`github.event.pull_request.merge_commit_sha`) and never the pull-request head. A pull request
from a fork gets a read-only token; the helper treats the resulting 403 as non-fatal, so it
closes nothing and does not fail the run. Pull-request text is passed as data through the Actions
JavaScript context, not interpolated into shell code. Its token permissions are limited to
reading repository contents and writing issues.

Every target's minimal skill payload includes 51 dependency-free runtime scripts. The Issue Buddy
pair is shipped as `scripts/issue-buddy.mjs` and `scripts/issue-buddy-core.mjs`; the thin CLI
entry point accepts one JSON object on standard input and delegates deterministic collection,
trust filtering, fingerprinting and pass-state operations to its core. The remaining named
families include `scripts/remote-tracker.mjs`,
`scripts/build-run.mjs`, `scripts/config-resolve.mjs`, `scripts/delivery-selection.mjs`, `scripts/delegation-envelope.mjs`, `scripts/merge-gate-handoff.mjs`,
`scripts/diff-baseline.mjs`, `scripts/effective-flow-mechanics.mjs`, `scripts/model-selection.mjs`,
`scripts/overview.mjs`, `scripts/plan-lint.mjs`, `scripts/plan-publication.mjs`, `scripts/setup-status.mjs`, `scripts/structure-gate.mjs`, `scripts/tool-name-suggest.mjs`,
`scripts/verification-evidence.mjs`, and `scripts/effective-flow-state.mjs`, each
beside its importable `-core.mjs` sibling (the state helper also ships
`effective-flow-state-memory-core.mjs`, `effective-flow-state-harness-core.mjs`, which writes the
allow rules through `harness allow-rules`, `effective-flow-state-commit-core.mjs` (behind `commit create`),
`effective-flow-state-review-core.mjs` (behind `review open-report` and `review write-report`), `review-report-render.mjs`, its pure report renderer,
`dated-name-allocation.mjs`, the dated-name allocation shared with the mechanics helper, `claude-settings-core.mjs`, the read-only settings
parser and rule-shape matcher it shares with `setup-status`, and `runtime-file-primitives.mjs`, the
bounded-read and JSON-object primitives of the memory and settings cores, `path-trust-core.mjs`, the
path trust checks of the harness and worktree cores, and `worktree-reuse-facts-core.mjs`, the
harness reuse facts of the worktree and build-run cores); the build-run helpers
`scripts/protected-validation-protocol.mjs` and `scripts/protected-validation-core.mjs`;
the shared `scripts/process-runner.mjs` that the CLI
entries import and inject into their cores, and `scripts/runtime-state-guard.mjs`, the runtime-state guard; and the pilot
measurement family `scripts/pilot-measurement.mjs` with its `-core.mjs` and `-protocol.mjs`
modules, next to the router, tools, and shared resources. The build also generates the read-only
`setup status` ownership projection `scripts/setup-status-owners.json` and ships the Fast probe
record `scripts/fast-harness-qualification.json` (copied from `src/scripts/`, validated against the
Fast mapping), both data, not scripts. It also generates the router's tool and alias name list
`scripts/router-tool-names.json` in every target, which `tool-name-suggest.mjs` reads, and the
structure gate's build-time activation `scripts/structure-gate-activation.json`, which
`structure-gate.mjs` reads. The remote tracker ships five
further modules below its core — `remote-tracker-shared-core.mjs`, `-decomposition-core.mjs`,
`-github-core.mjs`, `-forgejo-core.mjs` and `-ledger-core.mjs` — which the same registration and byte-identity guards
cover. Installed skills therefore
require Node.js 22 or newer at runtime. None of them has third-party runtime dependencies;
existing `gh` or `gt` installations remain the remote-tracker's credential and transport boundary.
Issue Buddy serializes every mutating operation, including retention and cleanup, through a
dependency-free loopback mutex in `issue-buddy-core.mjs`. Its endpoint is exclusively
`127.0.0.1:49152 + (first32bits(SHA-256(canonical physical common Git directory)) mod 16384)`;
all processes that share the runtime state must therefore use the same host and network namespace
and have local listen permission. Bind failures stop before any directory creation or write, with
no alternate port, file fallback, invented holder identity, or trusted-payload service.
A pass record's initial publication uses a fully written temporary file and create-only
same-directory hardlink; later replacements use temporary-file-plus-rename. The runtime therefore
requires same-directory hardlink support. The mutex holds no network or forge call and is retried
for at most 10 s, so parallel passes for different issues serialize only their short local state
steps. A legacy `pass.lock` and unknown legacy operation or per-write locks remain refusal
conditions with an operator hint and are never broken automatically.
The delegation-envelope pair makes no network call: it writes `merge-gate`'s outgoing `iterate`
messages below `<RUNTIME_STATE_ROOT>/.effective-flow/merge-gate/` and validates them there. The merge-gate-handoff pair makes no network call either: it runs local read-only `git` and writes the fixed delegated-gate spawn message below the same directory. The
diff-baseline pair makes no network call either: it runs local `git` against a private index and
object directory below `<RUNTIME_STATE_ROOT>/.effective-flow/runs/<RUN_ID>/diff-baseline/`. The
setup-status pair writes nothing and makes a single anonymous `GET` to the published repository's
`releases/latest` endpoint for the version comparison; a failed lookup is reported as `could not
check`. `plan-publication scan` makes no network call; `assess-base-move` only fetches; `publish` and `complete-branch` reach the
network only through `git` and the in-process remote tracker, and stay a dry run without `--apply`. Session titles add no shipped
runtime helper or hook trust boundary: the ChatGPT Desktop Codex tab uses the app-native
current-task capability, Claude Code renames its own session through the host's session-management
tool, and Codex CLI has no automatic title path in this scope.

### Documentation separated by audience

The docs are split along the branch boundary into three classes:

- **User docs** (`docs/user-guide/`) — **delivered to `main`** (end users).
- **Marketing entry** (`README.md`) — **delivered to `main`** and replaces the seed README
  there; it is the landing surface of the default branch on GitHub.
- **Developer docs** (`docs/developer-guide/`) — stay **on `develop` only** (skill internals,
  build system, architecture); they are **never** delivered to `main`.

So the links are correct, `scripts/deliver-docs.mjs` (pure logic in `build-lib.mjs`, covered by
`node:test`) transforms the copied files on delivery:

- Relative links into the developer docs (`docs/developer-guide/…` in the README,
  `../developer-guide/…` in the user docs) are rewritten to absolute
  `https://github.com/<repo>/blob/develop/docs/developer-guide/…` URLs, because the target is
  missing on `main`. User-doc-internal links stay relative and resolve on `main`.
- The delivered `main` `README.md` gets a subtle footer that references `develop` as the source
  and contribution target. Both transformations are idempotent; the `develop` state stays
  unchanged.

Since `release-please-config.json` carries the single package `.` under the name
`effective-flow`, the releases carry **component tags** of the form `effective-flow-vX.Y.Z` (e.g.
`effective-flow-v1.45.0`) instead of a bare `vX.Y.Z`.

## Version stamp and drift guard

The build stamps `<manifest version> (<git short hash>)` into all three routers. A drift guard
makes the build fail unless native Claude, native Codex, and portable output agree with the
manifest of the built commit. At release time, step 6 of the release workflow checks the stamp
against the tag.

Because the stamp sits in `SKILL.md`, a release changes a file every behavioural eval suite
binds its archived runs to. The package gate reports the resulting evidence debt on both ordinary and
release PRs; it does not turn stale evidence into a release-blocking failure. Every archived round
carries a version-neutral skill digest beside its exact one, and a bump that moves only the version
token is accepted without re-recording. Capability-specific strict verification still applies when
an experimental route is being qualified. See
[`evals/merge-gate/README.md`](../../evals/merge-gate/README.md) for the exact conditions.

## Consumer installation through DALO or Skills CLI

The default branch is a portable catalog with one `effective-flow` skill slot. DALO selects that
slot and materializes it into linked Claude Code and Codex targets:

```sh
dalo init
dalo target link claude
dalo target link codex
dalo source add-catalog effective-flow https://github.com/sebastian-software/effective-flow.git
dalo source select effective-flow effective-flow
dalo approve skill effective-flow:effective-flow --accept-risk "Effective Flow intentionally manages project configuration and automation."
dalo sync
```

Selection runs DALO's audit. The explicit approval is scoped to the selected content hash and
records why its persistence finding is accepted; users must review the findings before granting
it, and changed content requires another approval.

[Skills CLI](https://skills.sh/) installs the same portable directory globally for either
harness:

```sh
npx skills@^1 add sebastian-software/effective-flow --agent claude-code --skill effective-flow --global --yes --copy
npx skills@^1 add sebastian-software/effective-flow --agent codex --skill effective-flow --global --yes --copy
```

Both paths consume the built default-branch payload, intentionally avoid native agent-directory
writes, and delegate through each harness's built-in general-purpose subagent mechanism. If that
mechanism is unavailable, the portable instruction reports the limitation instead of claiming a
worker ran.

The repository is public, so these managers read `main` without any authentication — no token or
deploy key is required for a `dalo` / `npx skills` install.

Neither manager is pinned to an exact version any more. The `Manager compatibility` CI job resolves
the newest DALO release at run time and tests `skills@latest`, so the smoke exercises what
consumers actually install rather than reporting green about versions nobody runs — the previous
DALO pin had drifted three minors behind before anyone noticed (issue #299). The DALO archive is
verified against the `.sha256` sidecar published with the release, and the resolved versions are
printed so a failure can be attributed to a concrete release.

The documented command deliberately says `skills@^1` while CI tests `latest`. Today both resolve to
the same release, so the smoke still covers the documented quick start; they diverge only on a
Skills CLI major, and that is the point — CI meets the new major before any reader is told to
install it. Do not "harmonise" the two back together. For the same reason the job is **not** a
required status check: it tracks moving upstream releases, so requiring it would let an unrelated
release block every merge (issue #282).

## Checkout and release-maintenance utilities

The shell scripts on `develop` are contributor and maintainer tools. They are not delivered on
the default branch, are not included in the release archive, and must not be presented as an
end-user installation path.

### Installer syntax

`install-skill.sh` accepts only these invocations:

```sh
./install-skill.sh
./install-skill.sh local
./install-skill.sh -h
./install-skill.sh --help
```

With no arguments, the script drives [DALO](https://github.com/sebastian-software/dalo) to
install and update the published portable build. The exact, case-sensitive `local` argument
selects the current checkout instead. Either help flag prints the usage summary without starting
an installation. Any other argument—including an empty argument—or more than one argument is
rejected before deployment helpers are loaded or installer-managed files can change.

### Build and copy the current checkout

```sh
./install-skill.sh local
```

Builds the current source checkout and copies both native targets into the local harness
directories. This is useful for testing unpublished native output during development. Before any
skill or agent mutation, the shared installer validates both native
`native-agent-inventory.json` files and reconciles them with the complete Claude and Codex agent
directories. The two schema-3 inventories must agree on base, standard and deep-fast workers; each
declares five Fast sidecars, while Codex additionally declares seventeen tier variants: mechanical
and deep variants for the six standard roles and a deep variant for each of the five deep-fast
implementers.

### Install and update through DALO

```sh
./install-skill.sh
```

Drives DALO: `dalo init`, links the Claude Code and Codex targets, registers the Effective Flow
catalog source on first use, selects or advances it, and finishes with `dalo sync --check`. This
installs the portable build — the same bundled `workers/effective-flow-<worker>.md` contracts a
consumer gets from DALO or Skills CLI directly — not the native targets. A first run also migrates
away any leftover native installation this script previously created (recorded agents, both
`.effective-flow-agents.manifest` files, and a native skill directory or dist-symlink occupying a
target slot), reporting every removal.

**Nothing is removed before DALO can prove it will install the replacement.** The migration is
gated on `dalo --json status` reporting the skill under `resolution.active_skills`. That gate is a
state, not an exit code, and it exists because `dalo source select` prints
`installation policy: blocked until risk is explicitly accepted` and still **exits 0** — an
exit-code gate walks straight past an unapproved skill, and the run would then delete the native
install and fail at `dalo sync --check`, leaving the harness with nothing. The status fields also
separate a pending approval from the unmanaged slot the migration itself is about to clear, which
`dalo sync --check` alone cannot do.

When the skill is not installable yet, the script reports that nothing was removed, names
`dalo approve skill effective-flow:effective-flow --accept-risk "<reason>"`, and exits non-zero; it
never accepts the risk itself, since the reason is the operator's own declaration and acceptance is
scoped to the exact content hash. On the update path `dalo source refresh --advance` does fail on a
blocked candidate, and the script then relays DALO's own `dalo audit '<staged-path>' --accept-risk`
line. Re-run `./install-skill.sh` after resolving whatever it reported. This path exists for
maintainer verification of the DALO-based consumer path; see "Consumer installation through DALO or
Skills CLI" above for the actual end-user instructions.

#### Two independent acceptances

DALO gates the skill behind two acceptances, and neither implies the other:

| Acceptance                                                         | Gate it satisfies                                                      | Survives a new release |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------- | ---------------------- |
| `dalo audit '<staged-path>' --accept-risk "<reason>"`              | `dalo source refresh --advance` moving a pinned catalog to a candidate | no                     |
| `dalo approve skill effective-flow:effective-flow --accept-risk …` | `dalo sync` materializing the skill into a linked target               | yes                    |

A first install never meets the advance gate — it selects the slot and reaches `dalo sync`, so it
needs the approval record only. An update of an already-registered source meets the advance gate
first, and an operator who has never approved the skill needs both.

Measured against DALO 0.9.2 in an isolated store: after `dalo approve skill` and an advance to a new
version, `dalo sync --check` passed without a further approval; when the next version landed
upstream, `dalo source refresh --advance` exited 1 while `dalo --json status` still reported the
skill as active with no pending approval. The approval record therefore persists across releases,
while the content-hash acceptance does not and has to be granted per release.

Because the two are independent, a blocked advance reports **every** step that is still open: the
staged-audit remedy always, plus the `dalo approve skill` line when `dalo --json status` shows the
skill pending or blocked. An operator who has already approved the skill sees the single remedy
unchanged, and a status probe that cannot be read leaves the staged-audit remedy intact and says the
approval state is unknown. The installer still runs neither `dalo audit` nor `dalo approve` and
still supplies no default reason.

### Development: symlink instead of copy

```sh
./local-link.sh
```

Builds the current checkout and links `dist/` via symlink into the harness directories instead
of copying. Changes to `src/` thus take effect after another `node build.mjs` without a
reinstall.

The copy and link helpers share deployment logic in `local-common.sh`; only the installation
strategy (`cp -R` vs. `ln -s`) and the final message differ. These utilities manage only the
`effective-flow` skill child and manifest-recorded Effective Flow sidecars, leaving parent
symlinks and unrelated neighboring skills or agents untouched.

The inventory validation is strict rather than suffix-based: a `-fast` or tier file beside a base
worker is not enough to authorize installation. Canonical inventory bytes, schema, harness identity,
sorted unique membership, declared names, extensions, base parity, and exact directory membership
must all pass through the shared dependency-free Node validator. Validation success is consistency
evidence only; it is not a signed-provenance or runtime-discovery claim.

Current installation accepts schema 3 only. Schemas 1 and 2 remain readable only when a historical
baseline utility explicitly enables its legacy-reader option; they are never generated or accepted
by the installer as current inventory.

After validation, copy and link installs record every installed base, Fast sidecar, and tier variant
in the existing harness ownership manifest. A later valid inventory can therefore remove an owned
stale generated role, while files not recorded or listed by Effective Flow remain outside that
cleanup scope.
The portable DALO and Skills CLI paths install bundled worker contracts and do not write native
agent directories. Fast reaches them through the per-spawn Fast tier, not through a role file: a
portable install may select Fast only on a harness that `scripts/fast-harness-qualification.json`
marks `qualified` and that a generation snapshot recorded. The record is the outcome of one maintainer
probe per release and holds for every install of that release; a new release with a new probe
restores `verified` packets after a host major.minor update, and a provider gateway that maps model
aliases differently is caught only by the per-packet compliance check. After a release that changes
the protocol, `dalo sync` delivers it, and a generation recorded under an earlier protocol is
suspended with its mapped reason and must be reviewed and discarded before a new baseline starts.

### Build only, no deployment

```sh
node build.mjs
```

## Structure 2 release sequence

The package 11 implementation, pilot migrations and 2.0 release are distinct milestones. The
following is the approved ordering, not evidence that pilots or release have completed; consult
the [plan](../plan/archive/2026-12-08-ship-resumable-flow-upgrade-and-release-effective-flow-2-0.md)
for acceptance evidence and exact prerequisites.

1. Sync `develop` into the integration branch and land the prerequisite fixes and the single
   implementation PR. Activate the structure gate as its last change. Run the specified PR-head
   acceptance for visible PR, local merge and hidden recovery.
2. Migrate this repository to the integration branch and `recensor` to its pilot branch with the
   integration build. Confirm each candidate and verify activation in fresh checkouts. Run the
   planned orientation, tracker-read and approved-plan-to-draft-PR exercises. Keep this repository's
   tracker reconciliation pending until after 2.0.0. Publish only counts and salted digests for
   private pilot evidence.
3. Sync `develop` again if it moved. Re-stamp in the last integration PR touching recorded paths,
   including any legacy plans introduced by the sync and the setup ADR changes. Freeze recorded
   paths on both branches until the final squash. The final PR's own commits touch only unrecorded
   files; verify the prospective merge tree and re-stamp after a new sync if that verification
   fails. Disable automatic head-branch deletion for the final merge, then squash to `develop`
   with a `feat!:` title and `BREAKING CHANGE:` footer. Check the resulting commit.
   Keep the re-stamp's digest marker on the final PR. Call `flow-upgrade.mjs record-verify` with
   `cwd`, `route: "pr"`, `target: "origin/develop"`, `pullRequest` and five full object IDs:
   `stagedBase` from the re-stamp's record, `currentBase` from the refreshed `origin/develop`,
   `recordCommit` from the re-stamp on the final head's first-parent history, `head` from the final
   PR and `mergeTree` from the prospective squash. Require `status: "fresh"` and the returned
   `mergeGuard` before passing those pins in `pr-merge`'s `payload` with `method: "squash"`,
   an explicit `subject` starting with `feat!:` and an explicit `body` ending in the
   `BREAKING CHANGE:` footer. Read back the resulting commit subject and body. For a locally confirmed re-stamp, run
   this from the repository that owns its original receipt. For PR-based approval the final PR
   must carry its own attributable confirmation of the digest.
4. Remove `activationTarget` in a follow-up PR, restore automatic branch deletion, and verify a
   fresh `develop` checkout proves activation. Release-please proposes 2.0.0; do not edit the
   version manually. After the release, verify the tag, archive and portable delivery and resume
   this repository's tracker reconciliation.
5. For `recensor`, merge its default branch into the pilot branch, re-stamp with the released
   build, freeze recorded paths, verify the prospective merge tree, and merge with automatic head
   deletion disabled. Remove `activationTarget` in a follow-up and verify a fresh default-branch
   checkout. Until that merge, 2.0 checkouts there remain gated except for allowed tools.

### macOS acceptance before Structure 2 release

Build the exact implementation PR head with the gate active in a separate checkout on the
qualified macOS Arm64 host. Use physical paths for the checkout, rounds and host profiles.
Refresh the four host probes as required by the [recording contract](../../evals/host-driver/README.md).

- Keep the existing `focus` and `next-steps` evidence when strict verification accepts its current
  identity. Resume the stopped `next-steps` slot only through the suite's host-stop procedure and
  preserve the original error and trace.
- Recheck `iterate` Phase 0 with malformed review-fix validation. The explicit input refusal must
  precede every forge call. For `merge-gate`, include the permitted legacy merge, the guard
  refusal, the configured-reviewer handoff and a relayed draft handoff. Retain valid negative
  results and diagnose their stop reason before recording a new candidate. Verify the four
  applicable suites individually with `pnpm eval <suite> verify --mode strict`.
- Run a separate positive control on a disposable GitHub test repository. Start from a migrated
  target with a visible activation record on that very target. With the gate reporting
  `current`, pass an ordinary code-only PR without requirement deltas through `merge-gate`.
  Require a qualified squash for the exact head, one submission, and `verified` against the
  actual historical parent and resulting tree. Confirm that the comparison records no requirement
  changes. Retain the PR link, pinned OIDs and verification result with the release evidence.
  A legacy merge control whose activation proof lives on a separate ref covers a different case.

Assess `build-context` under the [capability policy](../adr/pragmatic-test-release-policy.md).
The full delegation qualification remains a separate activation requirement.

If the activated gate has a defect, its rollback is a one-line PR setting
`STRUCTURE_GATE_ACTIVE` to `false` in `build.mjs`, using plain Git and the forge CLI because normal
PR workflows are gated. This disables the gate; it does not reverse a project's migration. A
re-stamp requires current proof; follow the reported recovery path if proof cannot be established.

## Further reading

- [`build-system.md`](build-system.md) – build flow and guards, including the version stamp.
- [`architecture.md`](architecture.md) – repo structure and two-harness split.
- [`AGENTS.md`](../../AGENTS.md) – the versioning **rules** (no hand bumps, no breaking marker on
  an alias rename, `Release-As:` to pin forward); the release **mechanics** are canonical here.
