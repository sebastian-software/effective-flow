## Publication-path stop

This fragment carries `effective-flow deliver`'s publication-path check when the observed host policy
is `restricted` or `publication-preflight` returns `unsupported`: the step 1.1 writer observation,
the step 3.3 classification, and both on resume. `effective-flow pr` publishes through the provider
helper's `pr-create`, which names `head` and `base` explicitly, or, after consent on T3 Code,
through `pr-publication-thread`.

### Host-tool writer

Under a `restricted` policy, describe the PR-creation tool that the policy makes the allowed path
as `{kind: "host-tool", name, explicitHead, boundBranch}`, read from that tool's own schema and
description: `name` the tool name, `explicitHead` true only when its schema takes a head-branch
argument, and `boundBranch` the branch the tool is bound to when its description or the runtime
information names one, else `null`. Without such a tool the writer is
`{kind: "provider-helper", probe: null}`. Under a restricted policy no helper call runs and no
provider question is asked.

### Host-thread writer

Under a `restricted` policy, describe the writer instead as
`{kind: "host-thread", writerName, launcherName, bindsExistingWorktree, readBackAvailable}` only
when all of these hold:

- the host is T3 Code by the host-identity rule of `host-pr-watch`, and step 1.1 resolved this run
  as top-level (not a delegated orchestrator: no autopilot or chain child and no delegated
  child of any transport), interactive (not unattended) and not hidden;
- the allowed PR-creation tool takes no head and is thread-bound, as `pr-thread-bound-writer`
  defines it; `writerName` is its name.

`launcherName` is the thread launcher found by the unqualified name `t3_thread_launch`, or `none`;
both names are report-only. `bindsExistingWorktree` is true only when that launcher's schema offers
an `existing_worktree` workspace strategy and `t3_thread_send`, `t3_thread_wait`, `t3_thread_read`
and `t3_thread_interrupt` are available by unqualified name. `readBackAvailable` is true only when
`pull_request_list`, `pull_request_read` and `pull_request_update` are available by unqualified
name and the read's schema or description returns the head branch, base branch, draft flag, title,
body and head SHA. The two booleans never change the kind: a missing capability keeps the
host-thread writer and yields its reason. Otherwise, when the run or the tool fails an eligibility
condition above, the host-tool description applies unchanged; in a delegated, unattended or hidden
run the stop report adds one line naming which of the three kept the T3 path from being offered.

### Consent

On `supported` with `transport: "host-thread"`, unless a record was resumed, first call
`inventory {root: sourceRoot}`. A failed call (`ok: false`, a nonzero exit or an unparsable
envelope) ends the run before the question with one notice naming its error code for `ok: false`,
otherwise the exit status or "unparsable envelope". When it lists no
path, the run can only take the committed-range route: ask nothing and end with the
committed-range notice below. On resume, ask only the question. Otherwise ask once, before any
fast-forward or mutation:

Ask the user: **This host's pull-request tool cannot name the delivery branch. Publish through one new top-level T3 Code thread bound to the delivery worktree, which only creates the pull request, or stop?**
Before asking, score each option for this context: start its description with "n/10 – <short reason>; " before the original text (1–2 not recommended, 3–4 weak, 5–6 viable with trade-offs, 7–8 good fit, 9–10 clearly right; a 9–10 names its edge over the next-best option unless the two are tied; equal fit gets equal scores); keep the listed options in order, leave labels unchanged except for chat-language translation, and add neither a "(Recommended)" marker nor a translated equivalent.
- New T3 Code thread -- Launch one top-level thread that creates the pull request from the delivery branch; this run then verifies head, base and head SHA and sets the final title and body
- Stop -- End the run before any change, with the publication-path stop report

Retain the answer for step 3.3, step 6 and resume. **Stop**, no answer, or a non-interactive run
takes the early stop with the report-only reason `host-thread-not-consented`.

### Stop report

The report is local; in hidden mode it adds nothing to published text. It names the writer kind
(for a host tool also its `name`, `explicitHead` and `boundBranch`; for a host thread its
`writerName` and `launcherName`) and every reason in the returned order with the capability it
lacks:

- `head-is-source-branch`, `head-is-base`: the head would be the source or the base branch.
- `host-policy-restricted`: the host policy does not permit the provider helper's PR write.
- `helper-probe-failed`: `repository-resolve` or the probe failed with `probeCode`; give the
  helper's structured remediation.
- `pull-request-create-unsupported`: the provider CLI reports no pull-request creation.
- `host-tool-not-supported-by-pr`: `pr` has no host-tool transport.
- `host-tool-no-explicit-head`: the host tool cannot name a head branch.
- `host-tool-bound-to-other-branch`: the host tool is bound to `boundBranch`, not to the head.
- `host-thread-launch-unavailable`: no thread launcher can bind a new thread to an existing
  worktree, or `t3_thread_send`, `t3_thread_wait`, `t3_thread_read` or `t3_thread_interrupt` is
  missing.
- `host-thread-read-back-unavailable`: the host cannot list pull requests, read one back with
  head, base, draft, title, body and head SHA, or update one with `pull_request_update`.
- `host-thread-not-consented` (report-only, after every classifier reason): the user did not
  consent to the publication thread.

The **early stop** (step 1.1, writer scope) has no derived branch name yet. It names as the base
the configured `delivery.baseBranch` value verbatim, a display value and not a resolved base, and
the head conditionally: a fresh `<prefix>/deliver/<subject slug>` branch (`deliver/<subject slug>`
with an empty prefix) for a selected change, or the current branch `<name>` when commits that
already exist are published. It says that nothing was changed by this delivery and names every
retained record this run's Release question already released.

The **pair-scope stop** (step 3.3, or on resume) names the intended head and the base from the
result. It says that no delivery branch, worktree, commit, push or pull request was created, and
names a fast-forward step 1.1 applied, if any. On resume it names the record and that it moved
back to `aborted`.

The **committed-range notice** ends a run under a `restricted` policy that would publish existing
commits through the committed-range route: at the consent check above, or at the route's entry
before any helper call. It is one notice saying that the
committed-range route has no T3 publication path and that nothing was changed by this delivery
beyond a fast-forward step 1.1 applied, which it names, and it lists the alternatives below
except the publication thread.

### Alternatives

List only the supported alternatives: fix the helper per its remediation (`helper-probe-failed`,
`pull-request-create-unsupported`), run `effective-flow deliver` again from a context whose host policy
permits the provider helper's PR write, run it again top-level, interactively and not hidden on
T3 Code and consent to the publication thread (`host-thread-not-consented`, or a T3 path not
offered), or create and publish the branch outside this workflow. State that a compare URL or a
manual handoff is not a delivered pull request. Never switch, push or publish the source branch,
never bypass the host tool policy or merge to work around it, and never
use a transport this fragment does not name.
