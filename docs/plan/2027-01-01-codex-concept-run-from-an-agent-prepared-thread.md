# Codex concept run from an agent-prepared thread

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/concept-autopilot-integration
**Issue:** #1144

## Approval view

**Intent.** On T3 Code with Codex, an agent may prepare the thread of a concept run, and a person starts
the run by typing the command there. A probe first shows whether Codex then launches the package
threads. The start check is changed to match what the probe shows.

**Decisions**

- The check looks at who sent the message that opened the current turn, not only at who opened the thread.
  That message must come from a person and itself ask for this run. An agent, a wake or an unclear sender
  is refused before anything is written.
- This sender check is added whatever the probe shows, because today an agent can send the command into a
  thread that a person opened.
- Two ways to prepare a thread are probed, three times each: with a harmless first message, and empty.
  A way counts as working only when all three attempts launch without a further request.
- Only ways that work are allowed. If neither works, only threads opened by a person are allowed.
- The check runs once, at the start. The stored run is the record of it; no new field, no helper change.
- The probe uses a separate build of the changed text. The installed skill is not replaced. The normal
  command is therefore tried once per allowed way after the merge, when the new build is installed.
- The guides say which settings to check in a prepared thread: project, model, reasoning effort,
  runtime mode.
- The concept is corrected too, so a person has to approve it again.

**Non-goals**

- Starting Codex from its own command line.
- Package threads that refuse their task because it came from an agent.
- Any change for Claude, where an agent can still start a run.
- Any change to the run record or the helpers.

**Risks**

- Work for the maintainer: approve eight small concepts, type the command six times, open one control thread
  and send one message there, confirm the cleanup of each run. If a way is not allowed in the end, up to
  three more typed commands follow.
- Three attempts per way are few, and a later Codex version can behave differently.
- The open plans in #1138 and #1139 touch the same files. The probe waits for the acceptance runs of #1138.

## Requirement

Issue #1144: a Codex concept run is refused when an agent opened its thread, even if a person types the
start command in it. This blocks a convenient path: an agent prepares a thread with the right project,
branch and settings, and the person only starts it. The rule rests on one observation, in which a Codex
observer launched by an agent declined to launch threads until the person asked it directly, and then
launched nine. It is unknown whether the thread's origin or the missing request from a person caused that.

Scope agreed in the issue: T3 Code with provider Codex only. Both ways of preparing a thread are probed,
and the sender is checked once at the start. One later decision of the maintainer replaces a point of the
issue comment: the check changes even if the empty thread already passes today's check.

Workflow: Feature, because the observable start behavior changes and is specified by text, test and guide.

## Outcome checkpoint

**Primary source:** #1144 in `sebastian-software/effective-flow`, target branch `effective-flow/concept-autopilot-integration`
**Original outcome:** It is known whether a person's start message in an agent-prepared Codex thread is enough, and the start check, guides and concept match the result; on Codex, an agent alone can never start a run.
**Last evaluated attempt:** None
**No-progress count:** 0
**Cumulative approach:** None; fresh baseline
**Continuation decision:** None

## Architecture decisions

- **Judge the turn, not only the thread.** T3 Code marks each message with its sender. In a thread read on
  2027-01-01 (Claude, launched by an agent), the agent's message had `createdBy: agent`, `creationSource: mcp`
  and a `senderThreadId`; typed messages had `createdBy: user`, `creationSource: web` and no
  `senderThreadId`; each carried the `runId` of its turn. A turn started by a wake opened with a
  `notification` item. The Codex values are confirmed by the probe, not assumed.
- **The opening item decides.** The check reads the own thread with `view: "activity"`, newest first, and pages
  back until it has seen an item of another run or the start of the thread. Only then is the item with the
  lowest position whose `runId` equals the thread's `activeRunId` the opening. The default view hides the
  notification of a wake, and a single page can begin in the middle of the turn; in both cases a message typed
  later would look like the opening. A person is exactly `type: user_message`, `createdBy: user`,
  `creationSource: web`, no `senderThreadId` and no `messageId` starting with `async-answer:`, because the text
  of an answered question can come from an agent. Every other combination, a missing `activeRunId` included, is
  unclear. Text in a message never proves its sender.
- **The opening message must ask for this run.** Otherwise an agent could send the command into a turn that a
  person opened with another message, or a person's "ok" could trigger a command an agent wrote earlier.
- **Once, before the first write.** The check stays in Start step 2. Only an invocation of the
  command is checked, also when it continues an existing run. Wakes and compactions do not repeat it, and the
  user's answer about a lost thread, which the fragment calls a new start, goes straight to "Restart".
- **No helper enforcement.** `concept-run.mjs` cannot read T3 Code threads; a field stating the sender would
  only repeat the observer's own claim. The maintainer decided that the opened run is enough.
- **Probe with a separate build.** Today's text refuses the first way, so the probe needs the changed text.
  The maintainer's message names the built skill by its absolute path. Package threads use the installed
  skill, so both need identical `scripts/`. #1139 and fixes from #1138 change helpers; the candidate is
  therefore built from the commit of the installed build plus only the Start change, and the text is then
  carried over to the current base. The path form can make Codex
  more willing than the plain command; one run per allowed way after the merge closes that gap.

## Affected files

| File                                                                    | Description                                                                                                                                                                                                 |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/autopilot-concept-run.md`                                   | Start step 2: sender check on Codex; the thread's refusal row split in two (wrong sender; thread not allowed, sender unclear or wrong project)                                                              |
| `test/concept-run-observer-contract.test.mjs`                           | Test "the start checks everything before its first write": new wording, paging back to the opening, refusal of agent, wake, `async-answer:` and unclear sender, no check for the answer about a lost thread |
| `docs/user-guide/tools-automation.md`                                   | "Before you start": allowed threads on Codex, settings to check in a prepared thread                                                                                                                        |
| `docs/user-guide/troubleshooting.md`                                    | Refusal row for the thread                                                                                                                                                                                  |
| `docs/concept/2026-12-27-unattended-concept-delivery-with-autopilot.md` | Approval view "Limits", the verified launch facts, step 1 "Check the concept" and the scope of work package 6                                                                                               |
| `docs/developer-guide/t3-unattended-run-acceptance.md`                  | New dated section with the probe; U1 answer, its fallback row and its limit point to it                                                                                                                     |
| `docs/developer-guide/t3-acceptance-runs.md`                            | Common setup of the concept runs: who may open the Codex observer thread                                                                                                                                    |

## Implementation details

### Approach

1. **Check the prerequisites.** The acceptance runs of #1138 are finished. If #1139 has merged, start from its
   text; otherwise keep the change small, and whichever lands second is rebased. If the integration branch has
   been merged, use `origin/develop` as the base and read the named files again.
2. **Write the candidate check** in Start step 2, in its most permissive form (row 1 of the table below), with
   both refusal rows and the test. A wrong sender is told to type the command themselves when the thread is idle.
   A thread that is not allowed, an unclear sender or a wrong project is told to open a thread in this
   repository's T3 project and run the command there. Run the targeted test. For the probe, apply the same Start text to the commit
   of the installed build in a separate worktree and build it there. Do not install or link it.
3. **Prepare the probe.** Use the disposable GitHub repository of the earlier acceptance runs. Write eight
   concept files with one small package each, six for the attempts and two spare, because a repeated concept
   would be continued instead of started. Commit and push them to its base branch first, then the maintainer
   approves each for an unattended run. Compare the `scripts/` directories of candidate and installed skill byte
   for byte, now and again before the first attempt; if they differ, stop and ask.
4. **Ask the maintainer before launching anything.** Name the number of threads and runs. Their confirmation
   is the request for the new threads. Follow `t3-acceptance-runs.md` for announcement, title and links.
5. **Prepare six Codex threads** through T3 Code with the right project, the commit with the concept files, model, effort and
   `full-access`: three with a first message that only says the thread is prepared and nothing is to be done,
   three without any message. Record the thread's own `createdBy` and `creationSource`, model, runtime mode,
   versions and the effort requested at launch, because the thread read does not return the effort.
   Check in each that the concept file has the approved SHA-256.
6. **Run three controls first,** with one of the concepts; a refusal writes nothing, so the concept stays
   unused. An agent sends the command:
   - into a separate agent-prepared thread;
   - into an idle thread the maintainer opened; record that thread's own `createdBy` and `creationSource`;
   - into a running turn of that thread, which the maintainer opened with a message that starts a command of
     several minutes. Send with `mode: "steer"` and record that it carries the `runId` of that turn.

   A control counts only if the observer loaded the candidate and answers with the refusal of step 2. If Codex
   declined by itself, repeat it. No run record, branch or pull request may exist. If a control is not refused,
   stop the probe and correct the check.

7. **The maintainer types the command** in each of the six idle threads: read the named candidate build and run
   `autopilot <concept-file>`. Record the loaded build, the opening item of the typed turn and of one woken
   turn, the launch of the plan thread in the typed turn and the launch of the implementation thread in a later,
   woken turn.
   - **Failed:** Codex declines or asks before a launch, or the sender check refuses the typed command.
   - **Invalid:** another build was loaded, another check refused, or the package never reached implementation.
     Repeat it in a new thread prepared the same way with a spare concept.
   - A package thread that refuses its task does not count against the observer.
8. **Stop and clean up** once the implementation launch is recorded, only what the probe created, in this order:
   stop the observer with its waiter, then the package threads; close a pull request if one exists; run
   `effective-flow cleanup`; remove the integration worktrees with `git worktree remove` after checking them; let
   T3 Code remove the package worktrees; delete the local and remote branches.
9. **Set the final check** from the result:

   | Result                           | Codex threads the check accepts                                                            |
   | -------------------------------- | ------------------------------------------------------------------------------------------ |
   | Both ways work                   | Row 1: any thread whose current turn a person opened with the command                      |
   | Only the empty thread works      | Row 1, and the first `user_message` of the thread is from a person                         |
   | Only the first message way works | Row 1, except a thread with `createdBy: agent` whose first `user_message` is from a person |
   | Neither works                    | Row 1, and the thread object has `createdBy: user`                                         |

   If the text changes against the candidate, adapt the test, rebuild the candidate and repeat the controls.
   Add one typed command per way that is now refused, and one that must launch: in a working way, or in a
   thread the maintainer opened if neither works.

10. **Update guides, concept and evidence** to the same rule. Record the probe like the existing sections:
    binding table, attempts, deviations, answer, limits; no thread IDs and no local paths.

### Edge cases

- **The opening item is not on the first page of the thread read:** read further back; if it is still not
  found, the sender is unclear and the start is refused.
- **The person types while the agent's turn is still running:** the turn was opened by the agent, so the
  start is refused. The message says to send the command again when the thread is idle.
- **Codex reports other fields or none for a typed message, or a wake looks like a typed message:** stop the
  probe and return to the maintainer, because the planned check cannot work.
- **The command arrives later in a person's turn:** refused, because the opening message did not ask for it.
- **An answered question opens the turn:** the sender is unclear, so the start is refused.
- **Mixed results within one way:** the way counts as failed; the numbers are recorded.
- **Claude:** step 2 stays as it is, with no sender check.

## Acceptance criteria

- [ ] `t3-unattended-run-acceptance.md` records three attempts per way with provider, model, effort, runtime mode, versions, loaded build, the opening items of a typed and a woken turn, and the result of the launch in the typed turn and in a woken turn.
- [ ] The same section records all three controls as refused, by step 2 of the candidate, with no run record, branch or pull request, and the sender fields of a thread the maintainer opened. If the final check is not row 1, it also records the extra typed commands of step 9 with the expected results.
- [ ] Start step 2 accepts on Codex exactly the threads of the matching result row and refuses an agent, a wake, an unclear sender and a command that the opening message did not contain before the first write; `test/concept-run-observer-contract.test.mjs` asserts this.
- [ ] The refusal rows, both user guides, the acceptance guide and the concept state the same rule. No current rule in `src/`, the guides or the concept still gives the old one; dated observations and archived plans stay unchanged.
- [ ] The user guide names project, model, reasoning effort and runtime mode as settings to check in a prepared thread.
- [ ] No file under `src/scripts/` changes, and the installed skill was not replaced for the probe.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.
- [ ] Post-merge (maintainer): the changed concept is approved again with `effective-flow review <concept-file>`.
- [ ] Post-merge (maintainer): with the new build installed, the plain command typed in one prepared thread per allowed way launches its package threads without a further request.

## Validation plan

- Targeted rounds: `pnpm test:workflow-contracts src/shared/autopilot-concept-run.md`; it selects the observer contract test.
- Search the tree for the old wording ("opened yourself", "no person opened", "not opened by a person", "user opened", "user had
  opened", "must have opened", "start the observer directly") and check each hit.
- Manual probe and controls as in steps 3 to 9, with the maintainer.
- Full point once, in CI's order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- `pnpm eval all verify`: no new evidence debt compared with the base branch.

## Assumptions and open points

- Code facts were read at `31a73f80` of the integration branch.
- The sender fields were observed in a Claude thread only. Step 7 confirms them for Codex.
- The evidence section states that the probe named the candidate by path and was built from the commit of the installed build.
- Package threads inherit model, effort and runtime mode from the observer thread; that is why the guide names these settings.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         1 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    2 |
| Testability     |        0 |         3 |    0 |
| Scope           |        0 |         1 |    1 |
| Maintainability |        0 |         0 |    0 |

### Findings

All findings are incorporated.

- Architecture, Important: the rows of the result table built on each other and contradicted one another. Each row now states its full rule.
- Security, Important: one page of the thread read can hide the real opening of a turn. The check now pages back to the turn's start.
- Testability, Important: a control could pass because Codex declined by itself. Only the refusal of step 2 counts, and the third control steers into a running turn.
- Testability, Important: a narrowed final check was never tried with a typed command. Step 9 adds these attempts.
- Testability, Important: uncommitted concept files do not reach the prepared threads. They are pushed first and compared by SHA-256.
- Scope, Important: identical helpers would fail once #1139 merges. The candidate is built from the commit of the installed build.
- Error cases, Important: unrelated failures counted against a way. Failed and invalid attempts are now separate.
- Security, Note: an answered question looks like a person's message. It is treated as unclear.
- Error cases, Note: the cleanup order left branches checked out. The order is corrected.
- Error cases, Note: the answer about a lost thread would have been refused. Only an invocation of the command is checked.
- Scope, Note: the approval view understated the maintainer's work. It now lists all of it.

## Open points

- No open points.
