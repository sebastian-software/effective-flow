## Issue plan gate

An issue is implemented only from a published plan file whose header names it (`**Issue:** #<N>` or
`**External issue:** <id>`) and whose intent approval verifies (`shared/plan-approval.md`). Issue text,
labels and comments never open this gate, a legacy `<!-- effective-flow-plan-issues -->` comment included.

Gate all issues of a run with one literal, read-only helper call:

```sh
node <skill-root>/scripts/issue-plan.mjs gate <<< '{"cwd":"<RUNTIME_STATE_ROOT>","runtimeRoot":"<RUNTIME_STATE_ROOT>","planDir":"docs/plan","baseBranch":"develop","references":[{"issue":12}]}'
```

`planDir` is the configured `plan.dir`, `baseBranch` the branch name on `origin` of the configured
`delivery.baseBranch`, else `origin/HEAD`, else `origin/main`; an external reference is
`{"externalIssue":"<tool-native id>"}`. The helper looks on the target, then in the open plan pull
requests of this repository, and verifies the one linked plan. Never look a plan up, verify it or
judge its state by hand. A nonzero exit or `ok: false` gates nothing: report its code.

`data.results` holds one entry per reference. `route: true` names `plan` (`path`, `location` `target`
or `pull-request`, `commit`, `base`, in a pull request also `pullRequest`, `headBranch` and
`pullRequestBase`, the branch it targets) and the recommended `workflow`. `plan.base` is the branch to
implement from and to target: the plan's `**Base branch:**` header, else `baseBranch`. It is a branch
name on `origin` without the remote; "Base-branch resolution" takes it as
`planBaseBranch: origin/<plan.base>`. `route: false` is a skip with exactly one `reason`:

| `reason`                     | Meaning                                                                                                     |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `absent`, `stale`, `invalid` | the approval state of the linked plan                                                                       |
| `blocked`                    | the approval or a read could not be settled; `blocker` and `detail` name why, never an assumed result       |
| `no-linked-plan`             | no open plan on the target or in an open plan pull request names the issue; an implemented one never counts |
| `several-linked-plans`       | more than one does; `plans` lists them                                                                      |
| `plan-revision-pending`      | `pullRequests` change the plan that is already on the target                                                |

A skip writes nothing: no label, no comment, no state change, no approval. Report the issue with its
reason, `blocker`, the helper's `line` and its `recommend`:

- `plan`: `effective-flow plan #<N>` or the external identifier.
- `review`: `effective-flow review <plan.path>` for a plan on the target. A plan with
  `location: pull-request` has no file in a checkout: name its pull request, where a maintainer
  approves it, and `effective-flow plan #<N>`, which fetches the file for a review.
- `retarget` (`plan-base-mismatch`, `plan-pull-request-base-mismatch`): a person aligns that header
  with the plan's real branch, or its pull request with the header. Name `plan.base` and, in a pull
  request, `plan.pullRequestBase`.
- `retry` (`target-read-failed`, `forge-read-failed`, `verify-failed`): a read failed; the same
  invocation again, unchanged.
- `resolve` (`several-linked-plans`, `plan-revision-pending`, `plan-pull-request-delivered`): a person
  merges or closes the named `pullRequests`, or keeps one of the named `plans`.

Report every `data.unreadable` plan (malformed issue header) and every `data.ignoredPullRequests`
entry (a plan pull request from another repository).
