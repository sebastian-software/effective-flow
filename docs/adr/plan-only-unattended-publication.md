# Plan-only unattended publication

**Status:** Active

## Context

Issue Buddy needs a bounded unattended path from trusted GitHub and Forgejo (Gitea included) issues to implementation plans.
The path must remain reviewable and recoverable while the first release lacks a credential-isolated
bot identity and verified branch rules. It must also preserve the existing interactive plan
publication contract and report readers.

## Decision

Stage 1 publishes only draft, plan-only pull requests. The pass does not switch branches, stage
files, merge, close issues, or write issue comments or labels, and it keeps the runtime-state guard
and the loopback TCP mutation mutex. An operator removes prior leftovers, including leftovers after
a push, before retrying.

**Superseded in part:** after a confirmed publication the pass now mirrors that plan's status on its
issue, one label and one status comment
([plans only in files](file-only-plans-issue-state-sync.md)); it writes nothing else there.

**Superseded in part:** this decision originally required the primary checkout, forbade a
worktree and serialized passes with a whole-pass lock. [Parallel issue planning](parallel-issue-planning.md)
replaces those three points with per-issue planning claims, a per-pass `issue-planning` worktree
and invocation from any checkout of the repository.

The default mode is a local dry run. `--publish` is allowed only when the repository visibility
read reports `public`; private repositories are dry-run-only, and unknown visibility stops
publication. An Issue Buddy pass started by an Automation caller with its per-run consent is
governed by `docs/adr/automation-tool-category.md` instead. A public operator-run pass may reach the operator's forge credential through the
unsandboxed model steps, so the single-file assertion and content scan are advisory in stage 1.
Credential isolation and verified bot branch rules are deferred to WP6b and WP7 before scheduled
publishing. Amendment 2026-12-11: scheduled _implementation_ of plans a person approved is admitted
before that, behind the operator's per-run scheduled-implementation lines
([automation tool category](automation-tool-category.md)); scheduled plan publication stays
deferred, and the scheduled lines never authorize it. The credential risk this accepts is recorded
there.

Publication text was originally fixed and contained only the issue number, review result, and
open-point count. That statement is superseded in part: the plan helper now derives and sanitizes
the title, commit subject and body from the plan bytes (see the build-system guide), so the text
never passes through the model orchestrator and the boundary rationale below is unchanged. It
still carries, after an unresolved base move, the helper-rendered English paragraph that starts with
"**Unresolved base move.**" and names the range, reason and overlapping paths, or a further move of
the base after the assessment. The plan helper owns content scanning, single-file inspection,
expected base/tip/blob checks, create-only branch publication, and draft pull-request confirmation.
A changed base gets one assessed re-publish on the new tip, flagged when the plan overlaps it or the
fit cannot be decided, so review reconciles it. A base that moves again during that re-publish no
longer stops it: the plan is published on the assessed tip and the flag says the further move was
not assessed (the owner's decision on PR #735, overriding issue #734's criterion that a second move
stops). A base move with a stopping reason (a rewritten base, or a plan of the same issue in the
first or further range that is there or may be) and branch tip or plan blob drift stop the pass
without spending an issue retry. Preserved plan files are reported with the operator action; the
pass never deletes an ambiguous or earlier file.

On Forgejo, `public` needs two parts. The authenticated repository read must be a public candidate
(`private` and `internal` false, owner visibility `public`), and an anonymous `curl` request through
the helper's runner must then read the same repository, after a version request has shown that the
login URL points at a forge. A 401 or 403 with a forge error body (a JSON object with a string
`message`) on that version request is a sign-in-required instance and `private`; any other failed
check is `unknown`. A refusal of the repository after a successful check is `private`; a missing
`curl`, a non-HTTPS login URL, a redirect or a network failure is `unknown`, so publication stops.
The visibility
result carries the outcome as `anonymousProof`. `curl` is an optional runtime dependency.

Issue Buddy trusts an author with write access (`write`, `maintain`, `admin` or `owner`). When the
forge refuses (HTTP 403) to state an issue author's permission to the runner, the issue is skipped
as `author-permission-unreadable` and never trusted. Comments whose author's permission is refused
are dropped, counted in the pass report as `unreadable-comments`, and an autopilot run states the
count in its draft pull request appendix. Unattended plan publication also requires the forge to
support draft creation, title updates and marking ready; a Forgejo pull request keeps its draft
state through `pr-update-title` with `keepDraft`, and a missing `draft` field is never inferred.

**Exception: worktree location conflict.** An autopilot run that records a
`worktree-location-conflict` blocker ([Harness-dictated worktree locations](harness-dictated-worktree-locations.md),
part 4) publishes no plan-only draft and no appendix, on every repository visibility. The blocker
carries no summary, `pr-appendix` withholds the appendix, and the run closes with
`plan-pull-request-unchanged` and the plan pull request's number when an issue source already has
one, otherwise with `no-pull-request`, as a public security blocker does. The machine path and the
forbidding instruction stay in the local report.

Reports keep version 1 as the default schema. Version 2 is explicit and adds repository visibility
and normalized leftover metadata. New readers accept both versions; v1 behavior remains unchanged.
Collection filters leftover metadata before judgment limits, slicing, and recovery authorization.

## Consequences

Issue Buddy is suitable for bounded, operator-run planning on public repositories. A dry run can
be used for private repositories or before publication authority is available. The resulting draft
pull request contains only the plan; implementation continues later from the pull-request branch.
Scheduled unattended publication remains out of scope until credential isolation and bot branch
rules are verified. A scheduled pass may implement an intent-approved plan pull request, one per
pass and never one it published itself, accepting that an agent step holding the runner's
credential could post an approval meanwhile.

**Exception: security stop while planning an issue.** When unattended planning meets a weakness in
existing code that outside input can reach, or whose reach is unclear, and that the issue does not
itself describe and its plan remove in the code, the issue ends without a pull request, comment,
label or status write. Only that issue fails, with a general planning code; the finding stays in a
local security report. `plan-publication publish` itself refuses a plan without a passed check, so
this does not rest on instructions alone. The check covers only code on the path of the planned
change; a weakness elsewhere would otherwise stop every issue of a repository. It counts only what somebody
without the rights of the code can cause and gains something from: the argument of a local command or a link that only a
server account can create stops nothing and is not reported. A plan for a weakness
the issue describes may be published, also in a public repository, but says no more about the attack
than the issue does; that this makes the weakness more visible is accepted, as is that other plans of
the pass are published while it is open.

## Scope boundary

This decision adds no new runtime family. `issue-buddy` owns the workflow edge, while the existing
remote-tracker, plan-lint, and plan-publication helpers own their respective interfaces. The
build's continuation path restores the plan from its pull-request branch before starting the next
implementation workflow.
