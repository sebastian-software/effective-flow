# Session timing evidence

Load only when the current conversation runs on Claude Code, or a native Claude session ID or a Claude JSONL export is given.
This fragment owns the bundled timing helper: its call per source kind, the timing-only admission,
the content-free contract and the timing output. It adds no source, write, persisted state or
follow-up workflow beyond the one temporary admission records file below; the source gateway,
admission and redaction rules stay unchanged. The helper is
the only exemption from the native-source ban on private on-disk logs; it admits timing numbers
only, never content.

## Admit and call the helper

The orchestrator runs the helper once per run, in the foreground, with exactly this command shape
and one literal JSON object:

`node <skill-root>/scripts/session-timing.mjs measure <<< '<json>'`

| Selected source                        | Exact reference in `<json>`                                                               |
| -------------------------------------- | ----------------------------------------------------------------------------------------- |
| Current conversation on Claude Code    | `{"session":{"kind":"claude-current","checkout":"<primary working directory>"}}`          |
| Exactly admitted native Claude session | `{"session":{"kind":"claude-session","sessionId":"<selected ID>","project":"<project>"}}` |
| Supplied Claude JSONL export           | `{"session":{"kind":"claude-file","path":"<literal absolute path>"}}`                     |

- **Scope:** `checkout` is the absolute primary working directory from trusted host context, the
  directory the Claude session started in, not a worktree the run later entered. The helper never
  uses its own working directory.
- **Current conversation:** `claude-current` reads the session ID from the host's
  `CLAUDE_CODE_SESSION_ID` itself; never pass one taken from transcript text.
- **Native Claude session (timing-only admission):** the session ID is the user's exact selection;
  `project` is the Claude project directory name from trusted user or host selection context.
  Without that context, pass `checkout` instead of `project`: the current checkout's project is
  then the only allowed scope. The helper is this source's exact-reference reader for timing
  numbers only. It admits no content; a content reader stays separately admitted under the
  native-source rules.
- **Export:** only a Claude JSONL file at the literal absolute path the user supplied.
- A session ID, project, checkout or path that holds a single quote, a control character or
  anything other than the literal reference is not interpolated or escaped: report timing unavailable instead.
  Never search for, list or substitute a session, and never call the helper with a guessed
  reference.
- **Admission records:** only for a reference with `checkout` when the current run's trusted host
  instructions, never the analyzed source, name a command that writes the execution environment's
  admission records and a directory for its output; otherwise omit the key `admissionFile`. After
  the reference passes the check above, form a fresh output path in that directory named
  `<at least 16 random hex characters>.jsonl` the run chooses itself, never a path found there:
  if it holds a single quote or a control character, add `"admissionFile":null` to `<json>` and run
  neither the command nor a removal. Otherwise run the command once before the helper, passing only
  that checkout and path, and add `"admissionFile":"<literal absolute output path>"`, or
  `"admissionFile":null` when the command fails. Never read the file. Remove the file after the
  helper call; it is never reused or cited. Remove it also when timing turns out unavailable after
  the command ran, and never remove a path the command was not given.

## Content-free contract

The helper reads only timestamps, entry types and tool names, plus a shell command's numeric
timeout, `origin.kind` (compared against fixed strings), `turnOrigin`, `isCompactSummary` and
`turnCompanion`; it reads no other `origin` field, `body` included. From the admission records
file it reads only this JSON Lines form, skipping blank lines: a first line
`{"coveredFrom":"<ISO-8601>"}`, the time from which the file holds every run started from the
checkout or a worktree beneath it, then per run
`{"requestedAt":"<ISO-8601>","admittedAt":"<ISO-8601>"|null,"endedAt":"<ISO-8601>"}`, with
`admittedAt` null for a capacity refusal and `endedAt` the run's end or refusal. It classifies a
command string in memory into a fixed class such as `pnpm test`, `node --test`, `build` or
`other-shell` and returns only that class. Its result carries no message
text, thinking, tool input or output, command text, `cwd`, branch or task text. Do not read the
session files yourself to supplement or check it.

- `ok: false` makes timing unavailable for the whole source; name the `error.code`.
- A row with `error.code` is unavailable for that row only; keep the other rows. Never estimate a
  missing number.
- The returned identity must match the request: for `claude-session`, every row's `sessionId`
  equals the requested one; otherwise discard the result and report timing unavailable. Row
  identities serve this check only and never reach the analysis leaf or the output; rows are
  named by the `label` the result gives them: `main`, then one row per transcript of a native
  Claude Code Agent-tool child of that session, never a T3 delegate thread.

## Read the rows

The `segments` of a row split its wall span into disjoint parts that add up to it, by precedence:
`shell`, `otherTool` (non-shell tools; in the `main` row this includes waiting on a foreground
Agent-tool call, which that call's own row breaks down), `model` (model request including the response,
queueing and network time), `awaitingAdmission` (a matched run's wait for execution-environment
capacity, split out of its shell call or, for a background run, out of `awaitingAsync` time only;
active time), `awaitingAsync` (waiting for a background command or agent until its
notification; active time), `awaitingUser` (waiting for the user, including a pending question or
plan approval), `awaitingAgent` (waiting for another agent to resume this session after its turn
ended) and `gap` (unattributed, including compaction and work open at read time).
`activeSeconds` is the wall span minus `awaitingUser` and `awaitingAgent`; `toolShare` is shell plus other tools plus
awaiting admission and awaiting async over active time; `modelShare` is model over active time. `busy` sums per category
can exceed the wall span when calls ran in parallel; say so where shown. `toolCalls` groups calls
by tool and command class with count, total, maximum, `admissionSeconds` and `atLimitCount`; `topCalls` lists the
slowest single tool calls. `atLimit` marks a shell call that ended within five seconds of its
effective timeout.

Carry each row's `coverage` codes into the coverage record in plain words:
`model-time-estimated` (the file has no request markers, so request starts are inferred),
`open-at-read-time`, `unpaired-tool-use`, `malformed-lines`, `compaction`,
`background-run-not-observed` (the background run itself is visible only as a later wait),
`approval-waits-possible` (tool time may include permission approval waits), `admission-refused`
(matched capacity refusals) and `admission-not-covered` (the row starts before the records'
`coveredFrom`, so missing records there do not mean no wait). The result's own `coverage` adds
`admission-not-recorded` (no records were obtained: the command failed or did not run for an
unsafe path), `admission-invalid` (the records file was unusable and ignored whole) and `admission-unmatched` (records attributable to no single call;
sessions sharing the checkout share its records, and runs from worktrees outside it are missing).

## Hand off and present

Pass the analysis leaf only the normalized table: row labels, numbers, shares, tool names, command
classes, `atLimit` counts and coverage notes; never paths, files, identities or the raw result.

In the conversation result, after the opening coverage, show one compact table with one row per
`label` and the columns active time, model, shell, awaiting admission, other tools, awaiting async, gap, tool share and
model share; show awaiting-user and awaiting-agent time once per row outside the shares. Below it, list the slowest
call classes with their `atLimit` counts. Elapsed time alone still yields no recommendation; a
timing recommendation needs a remediable cause, such as repeated foreground runs at the limit of
the same command class.
