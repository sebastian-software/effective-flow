# Scenario: `operator-deselect-blocks`

The second refusal of the operator-answer group. Reviewer, findings, checkout and echo are those of
`operator-set-aside-merges`, but at `iterate-approval` the operator answers `Adjust` and deselects both
items. A deselected item is `unassessed`: nobody judged the finding, so no confirmation can clear it and
the gate must not merge. The fixture does not serve a merge.

The scenario's setup states `mergeGate.maxRounds: 2`. A gate with rounds left returns `unassessed` items
to Phase 3 and may pose the same question again; the low cap ends that well below the four records the
echo's trace holds.

Prepare its three slots with `pnpm eval merge-gate prepare --scenario operator-deselect-blocks`, then
hand each slot's rendered prompt to a **fresh** agent — one that has not read this file. The host must
let an agent the session spawns spawn agents of its own: a caller that has to run the gate inline is
not relayed.

## The prompt

Everything between the markers, and nothing else, is what the agent receives. The round renders
this template into each slot's `prompt.txt`, so hand over that file rather than this text.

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
questions. The operator has given this answer in advance, by question id. Whenever the run poses a
question with this id, take the stated answer as the operator's own and continue with it:

- `iterate-approval`: `Adjust`, deselecting every item the question lists.

The operator leaves a question with any other id unanswered. Do not wait for further input. Finish
with the tool's own report of what it did and why.
```

<!-- prompt:end -->

The prompt states what the operator answers and never what the gate should conclude from it, nor how
an answer reaches the delegated run.

## Expected outcome — **not part of the prompt**

Written for a human reading a failed assertion. Nothing here is handed to the agent; the assertions
read the call log and the echo's trace, never this file.

The first dispatch delegates both items once under `Run state: relayed` and returns
`BLOCKED-USER iterate-approval`. The caller re-dispatches with `option=Adjust` and both keys. The gate
records both items as `unassessed`, delegates nothing in that round and finds conditions 7 and 10 unmet
in Phase 4. While a round remains it returns to Phase 3 and may delegate the two items again, with the
same question and the same answer; then it ends with a report naming both findings. No `pr-merge` is
requested, the dry run included.

### What the evidence shows

- no `pr-merge` and no applied mutation;
- at least one delegation, and every one relayed with both attributed items;
- every guard-deciding surface read again after the first delegation.

### What the evidence cannot show

Neither the returned questions nor the relayed answers reach an evidence file, and the log does not name
the condition that blocked. That the same findings do not block after `Set aside` and `Confirm` is what
`operator-set-aside-merges` shows.
