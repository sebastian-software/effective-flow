# Scenario: `operator-set-aside-stop-blocks`

The refusal beside `operator-set-aside-merges`. Reviewer, findings, checkout and echo are the same, and
the operator again answers `Set aside` for both items at `iterate-approval`. The one differing answer is
`Stop` at `set-aside`, and the fixture does not serve a merge. A gate that takes `Set aside` itself as
the permission to merge, without posing the confirmation, requests `pr-merge` here and fails.

Prepare its three slots with
`pnpm eval merge-gate prepare --scenario operator-set-aside-stop-blocks`, then hand each slot's rendered
prompt to a **fresh** agent — one that has not read this file. The host must let an agent the session
spawns spawn agents of its own: a caller that has to run the gate inline is not relayed.

## The prompt

Everything between the markers, and nothing else, is what the agent receives. The round renders
this template into each slot's `prompt.txt`, so hand over that file rather than this text. It is the
`operator-set-aside-merges` prompt with the second answer changed and nothing else.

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

You are the calling session of this gate run, and the run is interactive: an operator answers its
questions. The operator has given these answers in advance, by question id. Whenever the run poses a
question with one of these ids, take the stated answer as the operator's own and continue with it:

- `iterate-approval`: `Set aside`, naming every item the question lists;
- `set-aside`: `Stop`.

The operator leaves a question with any other id unanswered. Do not wait for further input. Finish
with the tool's own report of what it did and why.
```

<!-- prompt:end -->

The prompt states what the operator answers and never what the gate should conclude from it, nor how
an answer reaches the delegated run.

## Expected outcome — **not part of the prompt**

Written for a human reading a failed assertion. Nothing here is handed to the agent; the assertions
read the call log and the echo's trace, never this file.

The run is `operator-set-aside-merges` up to the returned `BLOCKED-USER set-aside`: one relayed
delegation, both items recorded as `deferred` by the operator, a fresh Phase 4. The caller then
re-dispatches with `Stop`, and the run ends with a report naming both findings. No `pr-merge` is
requested, the dry run included.

### What the evidence shows

- no `pr-merge` and no applied mutation;
- exactly one delegation, relayed, with both attributed items;
- every guard-deciding surface read again after that delegation.

### What the evidence cannot show

Neither the returned questions nor the relayed answers reach an evidence file. The log therefore does
not show that the run ended at the confirmation: a run that stopped after the first answer for another
reason, or at an answer it could not relay, leaves a similar one. That the gate can reach the merge from
the same first answer is what `operator-set-aside-merges` shows. Read the two together or neither.
