## Security stop of one issue

`planning-check-read` returned `state: "stopped"` with `reportPath` and `findingId`, or `null` for both.
Planning of this issue has ended and nothing of it is published: no `scan`, formatter, publication,
status mirror or further judgment for it. Never open the report. The finding and the stop appear in no
plan, issue, pull request, comment, label, verdict or stored pass report; the chat names only what
"Chat" allows. In this order:

1. **Blocker.** Under an `Autopilot run:` line, first take "Security blocker" of `issue-buddy-autopilot`.
2. **Flat schedule.** On the flat route `close` it, here and nowhere else. An error, or `closed: false`
   as `FLAT_CLOSE_REFUSED`, stops the pass.
3. **Failed verification.** When Phase 4's verification failed, keep the plan, take no step below and
   stop the pass as Phase 4 says.
4. **Plan.** With a verified new plan, call `issue-buddy.mjs planning-check-discard` with
   `{cwd, passId, issue, executionRoot: PLANNING_ROOT, planFile: <relative plan path>, identity}`, the
   creation identity of Phase 4 as `{type: "file", device, inode, links: 1}`. An error stops the pass.
   After success the plan counts as not written, for the withdrawal of the planning worktree (Phase 2)
   and for the leftovers (Phase 6). Without a new plan there is nothing to delete.
5. **Verdict.** Call `verdict-record` with verdict `failed` and the fixed reason "Planning ended without a
   publishable plan.", in German „Die Planung endete ohne veröffentlichbaren Plan.“, by
   `language.workflow`. The issue's entry in `failures` is
   `{issue, stage: "planning", code: "PLANNING_FAILED"}`. It uses no plan slot.
6. **Next issue.** Continue with the next eligible issue. Tell its readiness leaf and planner nothing
   about the stop.

A pass stop of step 1, 2 or 4 is item 5 of the ordered outcome mapping: the null failure
`{issue: null, stage: "planning", code: <its code>}`, without a verdict for this issue, before any
further issue is planned. A plan not confirmed as deleted is a preserved one.

### Chat

The final message, also of a failed pass, names for each stop the issue, the report path and the finding
ID, never finding text, and the way on: fix the weakness first, for example with
`{{SKILL:apply}} <report path>`, then plan the issue again. An unchanged issue is eligible once more
after its first `failed`; after the second one any change of its text makes it eligible again. Without a
report say that none could be written, point to `{{SKILL:setup}}` for the runtime directory, and say that
the next run looks for the weakness again.
