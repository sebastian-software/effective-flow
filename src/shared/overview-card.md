## Overview card

The Markdown card in chat is the complete answer. On T3 Code an HTML card of the same facts
follows; it is optional and never replaces the Markdown card.

### Markdown card

Sections in this order, at most 25 lines in project mode and 18 in subject mode, every line
counted:

1. **Header:** one bold line with the subject (plan or concept title, `#<N>` with the issue or pull
   request title, the goal, or "Project overview"), the stage as a chip, and the reference
   (repository-relative path or `#<N>`). Project mode shows counts instead of a stage: open plans,
   open pull requests, worktrees, sessions. Mark an inferred basis "(inferred)".
2. **Progress:** one line with a 10-cell bar, done/total and its unit: checked acceptance criteria
   for a plan, planned work packages for a concept. Omit it without a total.
3. **Activity:** a table of at most 6 rows: pull requests (`#959 · checks ✓ · approved` and the
   title), sessions (`● running · 4m ago · implementing · via title`, its link and digest phrase),
   and associated branches or worktrees (ahead/behind and dirty counts). A concept run
   (`markers.conceptRuns`) takes one row per concept, its open run or else the newest: its status, each
   package with its state, every `running` one with its stage, a skipped one with the package that blocks it, a
   `queued` one with those it waits for, `next` in words, pull request and age. Show an `invalid` run as "not readable" with its run ID. Summarize the rest in one count.
4. **Blockers:** a list; omit the section without blockers.
5. **Next step:** the `next-step` primary as an invocation in inline code, then one evidence line
   with its triggering fact, then the alternative with its fact, if any. Render exactly the returned
   steps; never re-rank or add one. Row 1 reads "continue or watch" with the thread's link, or "check again later" for a plan an
   autopilot run holds (`plan-claimed`). A concept run of a native Claude Code or Codex session has no thread to
   watch: it reads "start again" with `autopilot <concept-file>`. That command runs on T3 Code, native Claude
   Code and native Codex: on another host say so beside it. Row 8
   quotes the concept's own handoff line for the returned work package. Row 9 fills in the goal.
   With several goal candidates, list them as "likely related" and suggest
   `{{FLOW}} overview <path>` for the intended one.

A concept run with `securityStop: true` stopped at a private security finding. Say only that, in the
Markdown card, with the new start as the way on; `next` `finish-security-stop` means the same. Never
name the package, the finding or a report. When the card goes anywhere outside this private chat, leave
the stop out as well; the HTML card has no field for it.

End with one source line: forge state, session state, and the age of the last fetch behind the
ahead/behind counts.

Vocabulary: `●` running, `○` idle, `◐` waiting, pending or partial; `▰` and `▱` for the bar; `✓`,
`✗` and `!` for passing, failing and warning; `·` as separator. No emoji. Every symbol stands next
to its state in words, for example `● active` or `✗ 2 checks failing`. Paths are repository-relative.
Labels follow the chat language; with `de`, apply the locale typography below. Invocations start
with `{{FLOW}}`.

```lazy-include
typography-rules
when: the chat language is `de` and the card is about to be rendered
```

### HTML card

Only on T3 Code, after the Markdown card:

1. Call `overview.mjs render-html` with the card model: `cwd` (the root holding `<plan.dir>`),
   `planDir`, `conceptDir`, `language`, `surface` (always `dollar`, T3 Code's form), `mode`,
   `subject`, `stage` (the `next-step` result's `stage`, a top-level field),
   `progress`, `counts`, `activity`, `blockers`, `next` (only the result's `primary` and
   `alternative`; its `stage` and `stages` stay out) and `sources`, mirroring the Markdown card. A concept
   run is an `activity` entry of kind `concept-run`: `path`, `status`, `packages` as counts, `runStep` (the
   `next` action), `number` and its age as `minutesSinceActivity`. The helper's
   closed schema owns every nested field and cap and names a rejected one in its error. Only
   identifiers, numbers, booleans and enums: titles and digest phrases stay out; the helper
   re-reads plan and concept titles itself.
2. Pass the returned `html` inline to `html_preview`, then to `html_render` with the returned
   height. Never write or edit the HTML yourself: the helper escapes every string, uses only theme
   variables and no external URL, leaves the outer element without background, border or padding,
   and draws inner section boxes with 16px padding and `var(--radius)`.
3. A failed helper call or render, or a missing render tool, produces one visible line; the
   Markdown card stays the answer.
