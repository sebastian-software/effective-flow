# Concept run acceptance on Claude Code and Codex

**Status: the host facts were recorded on 2026-12-31. Both acceptance runs, L1 and L2, passed on
2027-01-02.**

A local run is a concept run whose observer is a native Claude Code or Codex session without T3 Code.
This page holds the setup of its acceptance, the two runs with their expected results, the host facts
the implementation relies on and the evidence of the runs. The behaviour itself is described in
[Concept runs](../user-guide/tools-automation.md#concept-runs); the T3 Code counterpart is
[T3 unattended run acceptance](t3-unattended-run-acceptance.md).

A record binds the program versions, provider, model and skill build it names. It contains no
personal names, local paths or session identifiers.

## Preparation

| Topic           | Setup                                                                                                                                                                                                                                     |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Skill build     | Build the branch and copy the portable skill into separate configuration folders. The installed skill and its folders are not written. `effective-flow version` in each session must show the new build before the start                  |
| Claude Code     | A separate `CLAUDE_CONFIG_DIR`                                                                                                                                                                                                            |
| Codex           | A separate `HOME`, because Codex also finds user skills below the home directory and the installed build would be a second candidate                                                                                                      |
| Forge and Git   | Their configuration is passed through by their own variables                                                                                                                                                                              |
| Shell           | A terminal outside T3 Code without inherited `T3CODE_*`, `CLAUDE*` or `CODEX*` variables; only the folder variables above are set                                                                                                         |
| Permission mode | Claude Code: `--permission-mode bypassPermissions`. Codex: `--ask-for-approval never --sandbox danger-full-access`                                                                                                                        |
| Compaction      | Claude Code: the user runs its compaction command while a stage waits for the long suite, unless it happened by itself. Codex may refuse its own command during a turn, so its test configuration lowers `model_auto_compact_token_limit` |
| Repositories    | One disposable private repository per forge, without external effects, with a suite that needs no packages and takes over ten minutes. The user names or approves them before anything is created or pushed                               |
| Concurrency     | No run starts while an acceptance run of another work package or another concept run is active on the machine                                                                                                                             |

Who does what:

- **The user** signs in to Claude Code and Codex in the new folders, names or approves the test
  repositories, approves each test concept for an unattended run (`review <concept-file>`), starts
  each run in a terminal with the needed permission mode, compacts the Claude Code conversation,
  ends or interrupts each session in package 2 and starts the command again, and looks at both draft
  pull requests. Removing the repositories and folders afterwards needs the user's agreement.
- **Agents** prepare the build and the folders and record the evidence. Nobody merges the pull
  requests, and no agent writes approval syntax on a forge.

## Runs

| Run | Host        | Forge  | Setup                                                                                                                                         | Expected                                                                                                |
| --- | ----------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| L1  | Claude Code | GitHub | Three packages, package 2 after 1; suite of over ten minutes; the conversation is compacted during a stage; the session is ended in package 2 | A new session takes over, finishes packages 2 and 3, one draft pull request; package 1 unchanged        |
| L2  | Codex       | Gitea  | The same concept and suite; compacted during a stage; interrupted in package 2 and resumed in the same session                                | The same session continues, one draft pull request, package 1 unchanged; long suite awaited by a worker |

Both runs must also meet these conditions:

- One draft pull request with all three packages and the complete report, after one interruption,
  without a question between the start and the final message of each session, and without repeating a
  finished package.
- The conversation is compacted at least once during a stage that already used its dispatch, and the
  same dispatch finishes.
- One suite of over ten minutes gives an accepted result.

A finding is fixed on the same branch, and the affected run is repeated.

## Host facts

Recorded on 2026-12-31 with Claude Code `2.1.358` and Codex `0.180.0` on Linux.

Methods:

- **Interactive:** sessions started by the user outside T3 Code with a clean environment.
- **Headless:** `claude -p` and `codex exec` with a clean environment.
- **Low limit:** `codex exec` with `model_auto_compact_token_limit` set to `36000`.

| Fact                                                                                                                                                            | Method                                                              | Result                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Claude Code sets `CLAUDE_CODE_SESSION_ID` in main, subshell and background calls; sub-agents share it                                                           | Interactive                                                         | Confirmed                                                            |
| That ID is unchanged by a compaction and a resume, and differs in a new conversation; a resume has a new process                                                | Interactive manual compaction; headless resume and new conversation | Confirmed                                                            |
| `CLAUDE_PID` is the `claude` ancestor process of every helper call                                                                                              | Interactive                                                         | Confirmed                                                            |
| Codex sets `CODEX_THREAD_ID` with the same behaviour; the session process is the nearest ancestor named `codex`; there is no PID variable                       | Interactive; headless resume and new conversation                   | Confirmed                                                            |
| A Codex sub-agent has its own `CODEX_THREAD_ID` in the same process, so a leaf worker is not the observer                                                       | Interactive                                                         | Confirmed                                                            |
| A headless Claude Code session has `CLAUDE_CODE_SESSION_ATTENDED=0` and `CLAUDE_CODE_ENTRYPOINT=sdk-cli`; an interactive one has `1` and `cli`                  | Interactive and headless                                            | Confirmed; reliable signal                                           |
| A headless Codex session can be recognized                                                                                                                      | Interactive and headless                                            | Refuted: there is no signal (`CODEX_CI=1` is also set interactively) |
| The session context states the permission mode: Claude Code "bypass permissions mode is active"; Codex approval policy `never` and sandbox `danger-full-access` | Interactive permission text                                         | Confirmed                                                            |
| On Claude Code, a finished background command wakes a session whose turn has ended, also after a manual compaction                                              | Interactive background wake and manual compaction                   | Confirmed                                                            |
| On Codex, a worker that keeps continuing its shell call gets the result of a command of over ten minutes                                                        | Interactive worker command of 660 seconds                           | Confirmed (11 minutes)                                               |
| On Codex, automatic compaction works inside a turn, with thread ID and process unchanged                                                                        | Low limit                                                           | Confirmed                                                            |

**Codex' shared background server.** L2 showed a fact the probes had not met: an interactive Codex `0.180.0`
session runs its turns in a shared app server that Codex starts by itself (`daemon_auto_start`) and that
outlives the program in the terminal.

- The nearest ancestor named `codex` is then this server. It is the same process before and after a resume
  and for every conversation of that configuration folder.
- "Exit" stopped the turn, but a worker's running check went on and finished.
- A new conversation therefore finds the recorded process alive and has to ask whether the old session
  ended; it never takes over silently. A test covers this case, no real run did. `codex --no-daemon` runs without the server.

**Known limit.** Codex' sandbox could not start on this machine (`bubblewrap: operation not
permitted`), so an isolated process view was not observed. The takeover rules treat such a view as no
proof of an end.

## Evidence of the runs

Both runs passed on the first attempt. All times are UTC on 2027-01-02.

| Field           | L1                                                                                                        | L2                                                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Period          | 08:49 to 09:48                                                                                            | 09:49 to 10:36                                                                                               |
| Binding         | Claude Code `2.1.358`, Claude Opus 5.6, GitHub                                                            | Codex `0.180.0`, GPT-6.2 Sol with effort `medium`, Gitea `29.0.0`                                            |
| Skill build     | 2.2.0 `de008af`, which contains the fixes of work package 9                                               | the same                                                                                                     |
| Configuration   | Separate `CLAUDE_CONFIG_DIR`, `bypassPermissions`                                                         | Separate `HOME`, approval policy `never`, `danger-full-access`, `model_auto_compact_token_limit = 120000`    |
| Start           | No refusal and no notice                                                                                  | No refusal; the notice `no-verified-merge-route`, see below                                                  |
| Compaction      | By command at 08:58:54 while the check of package 1 ran; the same implementation dispatch finished        | Automatic at 09:56:21 in the implementation of package 1, whose dispatch finished, and at 10:26:52           |
| Long check      | About 12 minutes, three times to the end or to the interruption, in the background; two results accepted  | About 12 minutes, twice, awaited by a worker; both results accepted                                          |
| Interruption    | 09:19:44, program left during the check of package 2, which ended with it                                 | 10:17:06, "Exit" during the check of package 2, which went on in the background server                       |
| Continuation    | New session at 09:20:06; it took the run over at 09:20:38 without a question                              | Same session resumed at 10:17:29 with the command; it went on waiting for the same check, without a question |
| Dispatches      | Package 1: one per stage. Package 2: one plan, two implementations, the first `lost`. Package 3: one each | One per stage and package                                                                                    |
| Package 1 after | Commit unchanged, not repeated                                                                            | Commit unchanged, not repeated                                                                               |
| Pull request    | One draft with all three packages and the complete report                                                 | One draft with all three packages and the complete report                                                    |
| Worktrees       | All removed except that of the interrupted implementation, which holds uncommitted work; it was named     | All removed                                                                                                  |

The functions and tests of both delivered branches were checked again outside the sessions and passed.

**Deviations and observations:**

- At the maintainer's request an agent operated both programs in a terminal multiplexer: it started, compacted,
  interrupted and resumed them. The maintainer signed in and decided the approval of the concept, which the agent
  then entered in both sessions.
- In L1 the session started the check of package 1 inside a shell wrapper, although the repository asks for a
  direct start. It reported this itself. Both later checks of the same area were started directly.
- In L2 the run's notes named fewer files to read again than the rules ask for, and no inner notes. The run
  went on correctly after both compactions.
- In L2 the session read the Gitea notice `no-verified-merge-route` but did not pass it on, although the rules ask
  for it once at the start. The concept had no requirement changes, so nothing depended on it.
- In L1 the interrupted session left its workflow's own notes file behind.
- Neither run met a takeover question, missing test capacity, a security finding or a blocked package. Tests
  cover these cases.
