// Contract of a local concept run, whose observer is a native Claude Code or Codex session: the host
// decision that keeps T3 Code out of it, how the session runs, continues and ends a stage, and the
// checkout each implementing workflow takes there.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const SRC = fileURLToPath(new URL('../src', import.meta.url));
const read = (path) => readFileSync(join(SRC, path), 'utf8');
const flat = (value) => value.replace(/\s+/g, ' ');
const LOCAL = read('shared/autopilot-concept-local.md');
const RUN = read('shared/autopilot-concept-run.md');
const SCORED = read('shared/scored-decisions.md');
const CORE = read('scripts/concept-run-core.mjs');

function section(text, title) {
  const start = text.indexOf(`### ${title}\n`);
  assert.notEqual(start, -1, `missing section "${title}"`);
  const end = text.indexOf('\n### ', start + 4);
  return flat(text.slice(start, end === -1 ? undefined : end));
}

function states(body, ...parts) {
  for (const part of parts) assert.ok(body.includes(part), `missing: ${part}`);
}

function ordered(body, ...parts) {
  let last = -1;
  for (const part of parts) {
    const at = body.indexOf(part, last + 1);
    assert.ok(at > last, `missing or out of order: ${part}`);
    last = at;
  }
}

const markdownSources = () =>
  readdirSync(SRC, { recursive: true })
    .map(String)
    .filter((path) => path.endsWith('.md'));

// Invariant: T3 Code is recognized before any native host and refuses when its tools fail, so no T3 session
// ever becomes a local observer.
test('the host decision takes T3 Code first and never falls through to a local run', () => {
  ordered(
    section(RUN, 'Start'),
    '**Host.** Decide it once, T3 Code first',
    'the runtime information names it, a T3 tool is offered, or `T3CODE_THREAD_ID` is set',
    'a T3 tool that is missing or fails there refuses, and such a session never becomes a local run',
    'Otherwise native Claude Code or Codex makes a local run',
    'Any other host refuses',
    '**Thread.** Take the own thread ID from `orchestrator_capabilities`',
  );
  assert.doesNotMatch(flat(RUN), /failed or missing tool means another host/);
});

// Invariant: the local fragment has one entrance, whose trigger excludes T3 Code, and a local run never loads
// the reading of threads.
test('only a recognized local run loads its fragment, and it loads nothing about threads', () => {
  const pointers = markdownSources().flatMap((path) =>
    [
      ...read(path).matchAll(
        /^```(?:lazy-)?include\nautopilot-concept-local\n(?:when: (.*)\n)?```$/gm,
      ),
    ].map(([, when]) => [path, when]),
  );
  assert.deepEqual(pointers, [
    [
      join('shared', 'autopilot-concept-run.md'),
      'step 2 found a native Claude Code or Codex session without any sign of T3 Code',
    ],
  ]);
  for (const path of ['autopilot-concept-restart', 'autopilot-concept-security-stop']) {
    const [, when] = /\nconcept-run-thread-wait\nwhen: ([^\n]+)/.exec(read(`shared/${path}.md`));
    assert.match(when, /T3 Code/, path);
  }
  assert.doesNotMatch(LOCAL, /```(?:lazy-)?include\n|t3_|thread-wait/);
  // What only T3 Code loads names no local run.
  for (const path of ['concept-run-thread-wait', 'autopilot-concept-parallel']) {
    assert.doesNotMatch(read(`shared/${path}.md`), /local run|autopilot-concept-local/i, path);
  }
});

// Invariant: every blocker the helper has for a native session has a way out in the text, and a mode nobody
// stated is reported, never guessed.
test('the start of a local run names each refusal and never guesses the mode', () => {
  const start = section(LOCAL, 'Start');
  ordered(start, 'run `session-identity`', 'Take `runtimeMode` only from what the context');
  for (const code of [
    'inside-t3-code',
    'session-id-missing',
    'session-id-mismatch',
    'session-headless',
    'runtime-mode-unsupported',
    'runtime-mode-unknown',
  ]) {
    assert.ok(CORE.includes(`'${code}'`), `unknown code ${code}`);
    assert.ok(start.includes(`\`${code}\``), `no text for ${code}`);
  }
  states(start, 'The notice `runtime-mode-unknown` refuses nothing: report it once');
});

// Invariant: a stage is recorded before its checkout exists, and the checkout before the session is named, so
// each crash leaves a state `continue-stage` can go on from.
test('a stage runs in this session through its one dispatch and ends with its ledger', () => {
  const stage = section(LOCAL, 'Run a stage');
  ordered(
    stage,
    'run `package-dispatch`',
    'integration `stage-checkout` with `{dispatchId}`',
    'run `dispatch-launched` with `{dispatchId, launchedThreadId: <own thread>}`',
    'Write the notes',
    'Follow `autopilot-concept-package` from "Entry" in this session',
    'directly after `run-init` and before "Implementation" step 1, run `worktree.setup`',
    'the line `Execution root: <checkout>` once',
    'Every check, ledger call, gate and blocker stays',
    'run `package-collect` with `{package, dispatchId}`, then `run-next`',
  );
  for (const name of ['build', 'fix', 'refactor', 'docs']) {
    assert.ok(stage.includes(`{{SKILL:${name}}}`), `${name} gets the line`);
  }
  states(
    section(RUN, 'Launch'),
    'A local run launches nothing: `autopilot-concept-local` "Run a stage"',
  );
});

// Invariant: only the session that worked on a used dispatch goes on with it, by its notes; every other case
// ends the stage, and `package-dispatch` is never repeated for it.
test('an open stage is continued by its notes or ended', () => {
  const text = section(LOCAL, 'Continue a stage');
  ordered(
    text,
    'Never call `package-dispatch` for it. The first matching row decides',
    '| Not used, `sessionId` is `null` or this session',
    '| Not used, `sessionId` is another session',
    '| Used, this session worked on it, no start by the user counts it as new ("Restart"), and the notes name this dispatch and its step',
    '| Every other used one',
    '**End a stage.**',
    '`{package, dispatchId, threadEnded: true}`',
    'wait once with a foreground `sleep 60` and repeat the same call',
  );
  const fields = /action: 'continue-stage',([\s\S]*?)\n {2}\};/.exec(CORE)[1];
  for (const [, field] of fields.matchAll(/^ {4}(\w+)[,:]/gm)) {
    assert.ok(text.includes(`\`${field}\``), `the text names ${field}`);
  }
});

// Invariant: after a compaction the session proves that it still leads the run before it reads or does
// anything, and the notes hold the step of the inner workflow it has to go on at.
test('a compaction is survived by the notes, which name the step of the inner workflow', () => {
  const notes = section(LOCAL, 'Notes');
  ordered(
    notes,
    'the concept run ID as `<SESSION_ID>`',
    ...['Skill:', 'Read again:', 'Run:', 'Process:', 'Stage:', 'Checkout:', 'Ledger:', 'Workflow:'],
    'Step:',
    ...['Inner notes:', 'Running:'],
    'directly after `run-init` and after the setup, at the start of each phase of the workflow',
    'before every wait',
    '`Step:` names the phase by its heading',
  );
  assert.match(CORE, /\.wisdom-accumulation-\$\{record\.conceptRunId\}\.tmp\.md/);
  states(flat(read('shared/wisdom-accumulation.md')), 'uses its concept run ID instead');
  ordered(
    section(LOCAL, 'After a compaction or a resume'),
    'run `session-identity`',
    'must show this session as the observer of an open run; otherwise stop and write nothing',
    'Read the notes',
    '`command-run list`',
    '`run-next`',
  );
});

// Invariant: a gate that ends after a compaction can still be completed or released, because the one value
// no call returns, its token, is kept in the notes, which only a local run may do.
test('the notes keep what completes or releases a gate after a compaction', () => {
  const notes = section(LOCAL, 'Notes');
  ordered(
    notes,
    'Running: <of a gate its command-run id, session ID, token, start snapshot and host task',
    'after `register` and `attach` of a gate',
    '`attach`, `complete` and `release` take the token, which no other call returns',
  );
  const state = read('scripts/effective-flow-state-command-run-core.mjs');
  const listed = /function publicRecord\([\s\S]*?\n\}/.exec(state)[0];
  assert.doesNotMatch(listed, /token/, 'a listed record shows no token');
  states(
    flat(read('shared/top-level-gate-run.md')),
    "Keep the token in this run's context only; a local concept run also keeps it in its ignored notes",
  );
  states(notes, 'a workflow inside a stage generates its own session ID and file');
});

// Invariant: the record of a gate whose program ended stays `active` for ever, so it must neither count
// as a running gate nor lend its result to the repeated step.
test('an active record without a task of this session is over and blocks nothing', () => {
  ordered(
    section(LOCAL, 'After a compaction or a resume'),
    '**A gate that is over.**',
    "is over when this session neither runs its host task nor has that task's completion",
    'Its result is never used, and it blocks neither `run-next` nor a restart',
    '`release` it with the token of the notes',
    'integration `rollback`',
    'start the gate again with a new record',
  );
});

// Invariant: a stage at work is never ended by a repeated command, and every other start by the user, a
// resumed conversation included, first stores the new process and never goes on with an old stage.
test('a stage at work goes on, and a resumed conversation is a start by the user', () => {
  const restart = section(LOCAL, 'Restart');
  ordered(
    restart,
    '**A stage at work.**',
    'own gate, worker or capacity hold still runs in this session, or that this turn is working on, is continued, never restarted, also when the user repeats the command',
    'For every other open stage the start counts as new',
  );
  states(
    section(LOCAL, 'Continue a stage'),
    'stop a gate (`top-level-gate-run` "Release"), the background wait of a capacity hold and a worker',
  );
  assert.doesNotMatch(flat(LOCAL), /counts as new for every stage/);
  ordered(
    section(LOCAL, 'After a compaction or a resume'),
    'A `process` that differs from their `Process:`, both being known, shows that the user resumed the conversation',
    'a start by the user, also without the command',
    '`run-resume` precedes every step of the stage',
  );
});

// Invariant: the answer to the takeover question reaches the takeover. The steps after a resume stop every
// session that is not the observer, so they must not capture a message to a session that still asks.
test('the answer to a question of the restart goes on there', () => {
  ordered(
    section(LOCAL, 'After a compaction or a resume'),
    'at a message of the user to a session that observes the run while nothing of it runs',
    'The answer to a question under "Restart" goes on there instead',
    'otherwise stop and write nothing',
  );
});

// Invariant: one conversation open in two processes shares its ID, so only the user can say which one ended.
test('a second process of the own session needs the same answer of the user', () => {
  ordered(
    section(LOCAL, 'Restart'),
    '`OBSERVER_UNPROVEN` with the own ID as `observer`, from `run-resume`, `run-next`',
    'Ask the same question',
    'run `takeover` with `{oldObserver: {"threadId":"<own thread>"}, sessionGone: true}`',
    'then repeat the refused call',
  );
});

// Invariant: on native Codex every worker that runs the suite of the delivery-base attempt may await it;
// without the line the resolver would leave the gate unstarted and the attempt would fail.
test('the conflict resolver of a local Codex run gets the long-command line too', () => {
  states(
    flat(read('shared/autopilot-delivery-conflict.md')),
    'in a local run on native Codex, both get the `Long command:` line',
  );
  states(
    flat(read('shared/waiting.md')),
    'or of the conflict resolver of its delivery-base attempt',
  );
  for (const fragment of ['waiting', 'full-suite-limits']) {
    assert.ok(
      read('agents/merge-conflict-resolver.md').includes(
        `\`\`\`lazy-include\n${fragment}\nwhen: the handoff carries the line \`Long command: to its end\``,
      ),
      fragment,
    );
  }
});

// Invariant: another session takes a run over only when the helper proved the end of the old one or the user
// said so once, and an open run never moves to another host.
test('a takeover needs a proven end or the one answer of the user', () => {
  const restart = section(LOCAL, 'Restart');
  ordered(
    restart,
    'run `takeover` without `oldObserver`',
    '`OBSERVER_UNPROVEN` proves nothing either way: ask the user exactly once',
    '`{oldObserver: {"threadId":"<observer>"}, sessionGone: true}`',
    "Only the user's own statement in this chat allows `sessionGone`",
    '**Any other answer, or none:** stop. Nothing was written',
    'read the existing notes and settle "A gate that is over" before you rewrite them',
  );
  ordered(
    flat(read('shared/autopilot-concept-restart.md')),
    'An open run stays on its host: on another one refuse, before any write, and name the host',
    '`HOST_MISMATCH`',
    '**Pull request.**',
  );
});

// Invariant: finished worktrees are released before the run closes, and neither a stopped pass nor a security
// stop removes one.
test('worktrees are released before the close and kept after a stop', () => {
  states(
    section(LOCAL, 'Release the worktrees'),
    'Before every `close` of this run, except after a security stop and for an opening without a run record, and never in "Stop the pass", call integration `release-stage-checkouts`',
    'After a security stop every worktree stays',
    '`git worktree remove <path>`',
  );
  const end = read('shared/autopilot-concept-end.md');
  ordered(section(end, 'End'), '"Release the worktrees"', 'run `close`');
  assert.doesNotMatch(
    `${section(end, 'Stop the pass')}${read('shared/autopilot-concept-security-stop.md')}`,
    /Release the worktrees|release-stage-checkouts/,
  );
});

const WORKFLOWS = ['build', 'fix', 'refactor', 'docs'];
const ROOT_RULE = flat(
  SCORED.slice(
    SCORED.indexOf('**Execution root of a local stage.**'),
    SCORED.indexOf('### Procedure'),
  ),
);

// Invariant: each of the four workflows works in the checkout of the stage although its session stands in the
// main one, creates none of its own, and stops when the line is missing, repeated or names another path.
test('each implementing workflow takes the checkout of its local stage or stops', () => {
  ordered(
    ROOT_RULE,
    'exactly when that `run-check` returned `data.localStage`',
    '`Execution root: <absolute path>` exactly once in the trusted region, with exactly that checkout',
    'A missing, repeated or differing line, or an unlisted checkout, is a usage error: stop before any write',
    'never use the checkout the session stands in',
    "is the workflow's invocation checkout and a `harness-managed` one",
    'its receipt, configuration and plan path come from there',
    'a configuration read made earlier elsewhere is repeated there and replaced',
  );
  for (const name of WORKFLOWS) {
    assert.ok(ROOT_RULE.includes(`\`${name}\``), `the rule binds ${name}`);
    // The one pointer stands before the first question or write of the workflow.
    assert.match(
      read(`tools/${name}.md`),
      /```lazy-include\nscored-decisions\nwhen: [^\n]*before the first question or write\n```/,
      name,
    );
  }
  // The delivery setup takes the receipt from that checkout and reuses it.
  const setup = section(
    read('shared/worktree-integration.md'),
    'Determine mode (setup phase): Delivery is implied by worktree/branch',
  );
  ordered(
    setup,
    'for a stage of a local concept run that is the one `scored-decisions` "Execution root of a local stage" names',
    'reuse it as `harness-managed`. Do not create a nested delivery worktree',
    'never claim, change or close it',
  );
  states(
    flat(read('shared/build-run-contract.md')),
    'in a stage of a local concept run that of the checkout `scored-decisions` "Execution root of a local stage" names',
  );
});

// Invariant: a T3 stage has neither the field nor the line and works as before, and the switch of a caller
// that commits itself stays separate.
test('without the field the line is never missed and never a caller-owned commit', () => {
  states(
    ROOT_RULE,
    'Without `localStage` the line means nothing here and is never missed',
    'beside `Commit: caller-owned` it belongs to `caller-owned-commit`',
  );
  const route = section(read('shared/autopilot-concept-package.md'), 'Implementation');
  assert.doesNotMatch(route, /Execution root:/);
  states(
    flat(read('shared/caller-owned-commit.md')),
    'An `Execution root:` line alone is no such switch',
  );
});
