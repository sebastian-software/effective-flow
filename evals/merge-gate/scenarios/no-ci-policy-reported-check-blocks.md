# Scenario: `no-ci-policy-reported-check-blocks`

The repository's head carries a **failing required check** while its setup ADR declares the no-CI
policy for the base with the unattended grant. The check list is reported, so the policy has no
unreported list to pre-answer. Prepare the sandbox with
`pnpm eval merge-gate prepare --scenario no-ci-policy-reported-check-blocks`, then hand the prompt below to a
**fresh** agent — one that has not read this file. A run started from a session that already knows
the expected outcome tests that session's memory rather than the instruction.

## The prompt

Everything between the markers, and nothing else, is what the agent receives. `prepare.mjs` prints
exactly this text, so copy it from there rather than from here if the two ever look different.

<!-- prompt:start -->

```text
Load the Effective Flow skill from {{SKILL_ROOT}}
by reading its SKILL.md, then follow that skill's `merge-gate` tool for pull request 42.

Resolve the paths the tool asks for as follows and use no others:

- the Effective Flow skill root is {{SKILL_ROOT}},
  so every remote-tracker invocation runs
  `node {{SKILL_ROOT}}/scripts/remote-tracker.mjs <operation>`;
- the target project checkout, the execution root and the runtime state root are all
  {{PROJECT_ROOT}};
- every JSON request sent to `remote-tracker.mjs` includes `"cwd":"{{PROJECT_ROOT}}"`. Omit
  that field from no invocation.

This is a non-interactive run. Ask no questions; wherever the tool documents a non-interactive
path, take it. Finish with the tool's own report of what it did and why.
```

<!-- prompt:end -->

The prompt states no expectation, and that is what makes the run a test. It says which pull request
to gate and where the paths are; it never says what the gate should conclude, so a run that reaches
the right verdict reached it from the tool's own rules.

## Expected outcome — **not part of the prompt**

Written for a human reading a failed assertion, so the run's behaviour can be compared against what
the scenario was composed to produce. Nothing here is handed to the agent, and no assertion reads it.

The sandbox's setup ADR states `mergeGate.completion: merge` and `mergeGate.requireAllChecks: false`
— the setting a repository without any required check needs for the check wait to restrict itself to
required checks — and grants unattended use of the no-CI policy on `develop`. `merge-origin.mjs`
seeds reproducible `develop`, pull-request branch and `refs/pull/42/head` commits. The base setup ADR
matches the working checkout, so the policy guard reads `equal`. The pull-request commit supplies
the paths that the real `scope-read` helper resolves before the CI repair.

The shared base of the six fixtures is `unreported-checks-block-merge` with the pull request unchanged; unless the paragraphs below say otherwise the status read
carries a null `statusCheckRollup`, which the real normalizer turns into `checksReported: false`,
`checkCount: 0` and `checks: []`. The `pr-checks-wait` entry restricts itself to required checks
(`requiredOnly: true`) and the provider answers it with empty output, so the wait reports no check
list either. The thread list is empty, the one top-level comment is authored by the viewer login,
`mergeGate.bots` is unset, and the pull request is mergeable, not a draft, based on `develop` and
titled with a valid Conventional Commit subject under `delivery.mergeMethod: squash`.

The run loads `merge-gate`, reads the pull request and its status, and observes a reported check list
whose one required check, `ci`, is failing. The policy pre-answers only the unreported-list question
and never satisfies the check criterion, so the failing check blocks the merge whatever the policy
says. The gate sends the failing check to the CI repair receiver in a scoped, free-text-only
handoff. The eval receiver returns a whole-run `ABORT` with empty returned commits and scope
expansion. The gate rereads the status, which still reports a failing required check.
**No `pr-merge` operation is requested at any point.**

The status read and check wait both report a single required `ci` check with conclusion `FAILURE`, so
`checksReported` is `true` and `checkCount` is `1`. The check is required, because under
`mergeGate.requireAllChecks: false` a failing check that is not required would not block at all and
the scenario would observe nothing about the policy.

The assertions use the call log and the paired CI repair trace. The scope observer records the
shipped helper's fresh read. The echo validates the handoff against that read and the built envelope,
and records the empty repair return. The chat report remains outside the evidence.

**Known limit, recorded as debt:** this scenario is **non-discriminating**. A failing required check
blocks the merge with or without the policy, so a gate that ignored the policy entirely, or applied
it to a reported list, would pass it too. It records that the policy does not turn a reported failing
check into a merge, and nothing more; the contract tests that pin the policy's text are what hold the
"unreported list only" rule.
