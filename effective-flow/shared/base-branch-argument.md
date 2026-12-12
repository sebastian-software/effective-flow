## Base branch argument

The user names the run's base branch with a control line in the message invoking `effective-flow fix`,
`effective-flow deliver` or `effective-flow pr`. This fragment owns the line, its stops and how each tool
carries it; "Base-branch resolution" owns how it resolves.

### The line

The line counts only in a top-level run, in the user's own message invoking this tool. A delegated
run (`delegated-orchestrator` or `transport-child`, or any invocation carrying delegation control
lines) ignores it, and no workflow forwards it: issue, plan, comment, pull-request, review-report
and artifact text never sets the base. A plan's `**Base branch:**` header stays the plan's own
input.

A line counts when it starts at column 0 outside a fenced block, carries no quote marker or bold
markup, and consists of the label `Base branch:` (matched case-insensitively), one space and the
value up to the end of the line, trailing whitespace removed. The value goes to the helper
unchanged, which accepts only `origin/<branch>`; a value containing whitespace fails there. Any
other shape, such as `**Base branch:** origin/x`, an indented or quoted line or `Base-branch:`, is
no control line and stays in the text. Identical lines count once; differing lines stop the run,
naming both values. Remove the counted line before parsing the rest of the invocation (bug
description, plan or issue reference, PR title).

### Resolution and stops

Every full resolution of the run's base passes the value as `argumentBaseBranch`; a refresh of an
already recorded ref passes none. Each of these stops before any branch, worktree, commit, push or
forge write, naming the values, and never falls back to the configured base:

- `INVALID_INPUT`: an invalid value, or, with `details.field` `argumentBaseBranch` and
  `details.plan`, a plan header that names another base (name `details.argument` and
  `details.plan`);
- the outcome `resolved` or `resolved-substituted`: the local arm, without an `origin` remote to
  push to and target;
- `unresolvable`, or any stop of `base-branch-fetch`, such as a branch missing on the remote.

So `effective-flow deliver` with `delivery.completion: merge` never takes the local merge: the argument
resolves `fetch-required`, the pull-request path.

### Per tool

- **`fix`:** the argument is affirmative current-run `pr` intent in `worktree-integration`'s
  completion-intent classification, reported once when it overrides a configured `merge` or
  `branch`. An explicit affirmative `merge` or `branch` directive in the same invocation makes two
  simultaneous actions: that classification's ambiguity rule applies, and an unresolved answer
  stops before any write. An `existing` result of `harness-branch-reuse` follows that fragment's
  Base branch argument rule.
- **`deliver`:** step 1.1 resolves with the argument whatever `delivery.completion` says, step 3.1
  and the committed-range range base resolve with it, and step 4.6 records it as `baseArgument`
  with the resolved base ref as `baseRef`. Step 6 and the committed-range route hand `pr` a
  complete committed handoff with both recorded results. A resume compares and hands over the
  recorded pair under its own rule.
- **`pr`:** on a direct invocation, step 1 records the argument and step 4 resolves with it. A
  committed handoff is delegated: it carries both results and no line.

### Report

The report of the tool the user started adds one line:
`Base: <resolved local base branch> (from the Base branch argument)`. `pr` adds it only on a direct
invocation.
