// Contract of the observer of a concept run: the start of `autopilot <concept-file>`, its loop over
// `run-next`, integration and push, the pull request, restart, security stop and end. The prompt text is
// checked against the operations, actions and codes the helpers really have.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import {
  CONCEPT_INTEGRATION_OPERATIONS,
  REPORT_DROPS,
} from '../src/scripts/concept-integration-core.mjs';
import { CONCEPT_RUN_OPERATIONS, NEXT_ACTIONS } from '../src/scripts/concept-run-core.mjs';

const SRC = fileURLToPath(new URL('../src', import.meta.url));
const read = (path) => readFileSync(join(SRC, path), 'utf8');
const flat = (value) => value.replace(/\s+/g, ' ');
const RUN = read('shared/autopilot-concept-run.md');
const INTEGRATION = read('shared/autopilot-concept-integration.md');
const RESTART = read('shared/autopilot-concept-restart.md');
const END = read('shared/autopilot-concept-end.md');
const STOP = read('shared/autopilot-concept-security-stop.md');
const WAIT = read('shared/concept-run-thread-wait.md');
const CONFLICT = read('shared/autopilot-delivery-conflict.md');
const AUTOPILOT = read('tools/autopilot.md');
const OBSERVER = [RUN, INTEGRATION, RESTART, END, STOP].join('\n');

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

const lazyIncluders = (name) =>
  readdirSync(SRC, { recursive: true })
    .map(String)
    .filter((path) => path.endsWith('.md'))
    .filter((path) => read(path).includes(`\`\`\`lazy-include\n${name}\n`))
    .sort();

// Invariant: an issue or plan run never loads the observer, and the observer loads its rare branches
// only where they are due.
test('the concept route loads behind one pointer and its rare branches behind their own', () => {
  assert.deepEqual(lazyIncluders('autopilot-concept-run'), [join('tools', 'autopilot.md')]);
  for (const name of ['integration', 'restart', 'end', 'security-stop']) {
    assert.deepEqual(lazyIncluders(`autopilot-concept-${name}`), [
      join('shared', 'autopilot-concept-run.md'),
    ]);
  }
  assert.doesNotMatch(flat(AUTOPILOT), /run-next|concept-integration/);
});

// Invariant: `run-next` can return nothing the observer has no step for, and only its answer counts.
test('every action of run-next has exactly one row and no other source decides', () => {
  const loop = section(RUN, 'Loop');
  const rows = [...RUN.matchAll(/^\| `([a-z-]+)` +\| /gm)].map(([, action]) => action);
  const actions = rows.filter((name) => NEXT_ACTIONS.includes(name));
  assert.deepEqual([...actions].sort(), [...NEXT_ACTIONS].sort());
  states(
    loop,
    'every wake, every compaction and every finished step call run `run-next`',
    'Only its answer counts: never this conversation, a message of a thread or a T3 status',
  );
});

// Invariant: the text names every operation the observer needs and none a helper lacks.
test('the observer calls every operation the helpers have for it', () => {
  const thread = ['dispatch-check', 'package-context'];
  const cleanup = ['run-prune'];
  const waiter = ['thread-wait'];
  for (const operation of [...CONCEPT_RUN_OPERATIONS, ...CONCEPT_INTEGRATION_OPERATIONS]) {
    if ([...thread, ...cleanup, ...waiter].includes(operation)) continue;
    const text = `${OBSERVER}\n${CONFLICT}`;
    assert.ok(text.includes(`\`${operation}\``), `never called: ${operation}`);
  }
  const named = [...flat(OBSERVER).matchAll(/\b(run|integration) `([a-z]+(?:-[a-z]+)*)`/g)];
  assert.ok(named.length > 20);
  for (const [, helper, operation] of named) {
    const known = helper === 'run' ? CONCEPT_RUN_OPERATIONS : CONCEPT_INTEGRATION_OPERATIONS;
    assert.ok(known.includes(operation), `${helper} has no ${operation}`);
  }
});

// Invariant: a refused start leaves no trace, and each refusal says how to go on.
test('the start checks everything before its first write', () => {
  const start = section(RUN, 'Start');
  ordered(
    start,
    'Everything up to "Open" only reads',
    'It shows who created the thread'.replace('It', 'it'),
    '`t3_project_read`',
    'without a fetch',
    'integration `branch-check`',
    '`plan-publication.mjs scan`',
    'run `start-check`',
    'run `run-list`',
    '**Open.** In this order',
    '1. run `open`',
    '2. integration `open`',
    '3. When `run-next` returns `pull-request`',
    'integration `remove-plans`',
    'integration `commit-concept`',
  );
  states(
    start,
    'An agent or an unclear answer refuses',
    '`{{SKILL:review}} <concept-file>`, which offers the approval for an unattended run',
    'in a new thread with `full-access`',
    'The notice `no-verified-merge-route` (Gitea) is reported once',
  );
});

// Invariant: a launch is recorded before it happens and found again by its dispatch, so a crash never
// starts a second thread for one dispatch; the thread gets the control line and one fixed sentence.
test('a launch follows its record and repeats under the same request ID', () => {
  ordered(
    section(RUN, 'Launch'),
    'run `package-dispatch`',
    '`t3_thread_launch`',
    '`clientRequestId: <dispatchId>`',
    'no model and no runtime mode',
    '"baseRef":"origin/<branch>","startFromOrigin":true',
    '"baseRef":"<package branch>","startFromOrigin":false',
    'and the returned `message`, whose two lines stay unchanged',
    'Add nothing else',
    'run `dispatch-launched`',
    'Start the waiter',
  );
  ordered(
    section(RUN, 'Wait'),
    'first `package-collect`',
    '"Finding a thread without an ID"',
    'No match and the reason `not-started`: repeat step 2',
    'No match and any other reason: never launch',
  );
  states(
    section(RUN, 'Wait'),
    "with the action's `message` and the same `clientRequestId`, never with a new one",
    'is collected with `threadEnded: true`, whatever ended it; add `reason` only when its last message **declines the task**',
  );
  // The sentence has one source, the package fragment, which the helper's `message` is tested against.
  assert.doesNotMatch(flat(OBSERVER), /asked for its threads|Observer sentence/);
});

// Invariant: a hook that needs the setup stops no operation that commits or merges, `commit-plan` before
// the first implementation included, and a plans-only push finds its steps.
test('a refused commit or merge is repeated after the setup, whichever operation made it', () => {
  // The rule stands with the calls, so it binds every integration operation of every step.
  const calls = flat(RUN.slice(RUN.indexOf('**Calls.**'), RUN.indexOf('### Start\n')));
  states(
    calls,
    '`COMMIT_REFUSED` or `MERGE_REFUSED` of any operation while `integration.setup` in `run-read` is `pending`',
    'run "Validate" step 1 of `autopilot-concept-integration` once and repeat the call',
  );
  assert.doesNotMatch(RUN.slice(RUN.indexOf('### Start\n')), /`COMMIT_REFUSED` with/);
  states(section(RUN, 'Implement a plan'), 'integration `commit-plan`');
  const core = read('scripts/concept-integration-core.mjs');
  for (const code of ['COMMIT_REFUSED', 'MERGE_REFUSED']) assert.ok(core.includes(`'${code}'`));
  states(section(RUN, 'Start'), '`CONTINUE_REQUIRED` names the run "Restart" continues');
  const [, when] = /\nautopilot-concept-integration\nwhen: ([^\n]+)/.exec(RUN);
  states(
    when,
    'an operation answered `COMMIT_REFUSED` or `MERGE_REFUSED` with the setup still `pending`',
    '`pull-request` with `reason: "plans-only"`',
  );
});

// Invariant: only the reviewed text is approved, and a refusal by an unreadable target blocks nothing.
test('a plan is compared, scanned and approved in this order', () => {
  ordered(
    section(RUN, 'Approve a plan'),
    'kind `plan-changed`',
    '`plan-publication.mjs scan`',
    'kind `plan-content`',
    '`concept-run-approval.mjs approve`',
    'kind `approval-refused`',
    'except `delta-target-unreadable`',
  );
});

// Invariant: nothing unvalidated or unchecked reaches the remote, and `done` follows the remote's proof.
test('a package is integrated in one order and a merge is validated before every push', () => {
  ordered(
    section(INTEGRATION, 'Integrate a package'),
    'integration `sync`',
    'integration `integrate`',
    '`plan-publication.mjs scan`',
    '"Validate"',
    '`order-append`',
    'integration `commit-order`',
    '"Push"',
    'integration `mark-done`',
  );
  ordered(
    section(INTEGRATION, 'Validate'),
    'integration `setup-record`',
    '{{AGENT:code-validator}}',
    '<!-- spawn-site:autopilot-concept-integration/validation -->',
    'integration `validation-record`',
    '`UNVALIDATED_MERGE`',
    '`rollback`, then run `package-wait`',
    'after a `sync` that belongs to no package: `rollback`, then "Stop the pass"',
  );
  // The observer owns the capacity budget, so the line it hands on has a source and a form.
  states(
    section(INTEGRATION, 'Validate'),
    'it builds the line as `capacity-refusal-retry` "One budget per run" says',
    'hands on the line the last worker returned',
  );
  assert.match(
    INTEGRATION,
    /```lazy-include\ncapacity-refusal-retry\nwhen: the `Capacity wait:` line/,
  );
  assert.match(read('shared/capacity-refusal-retry.md'), /^### One budget per run$/m);
  states(
    flat(INTEGRATION),
    'Never commit on it by hand either, except the resolved merge of the one conflict attempt',
  );
  ordered(
    section(INTEGRATION, 'Failed integration'),
    'integration `rollback` first, always',
    'run `package-rework`',
  );
});

// Invariant: each refusal of a push has its own consequence: an unreachable forge blocks no package, a
// moved target is read again, a lost pull request ends the run and a lost commit is never overwritten.
test('every refusal of a push has its consequence', () => {
  const push = section(INTEGRATION, 'Push');
  ordered(
    push,
    'integration `base-check`',
    'requirement-deltas.mjs merge-check',
    'integration `push` with `{evidence:',
  );
  const rows = INTEGRATION.split('\n').filter((line) => /^\| (Check|Push): /.test(line));
  const rowOf = (code) => flat(rows.find((line) => line.includes(code)) ?? `no row for ${code}`);
  assert.match(rowOf('`target-moved`'), /Step 2 again/);
  for (const code of ['target-unreadable', 'forge-read-failed', 'REMOTE_UNREACHABLE']) {
    assert.match(rowOf(`\`${code}\``), /`rollback`, then "Stop the pass".*stays `implemented`/);
  }
  assert.match(rowOf('`pull-request-not-open`'), /`rollback`, `release`, run `close`/);
  assert.match(rowOf('Check: every other code'), /`rollback`, then `package-reject`/);
  for (const code of ['REMOTE_MOVED', 'pull-request-head-not-contained']) {
    assert.match(rowOf(`\`${code}\``), /integration `sync`, validation .* one new attempt/);
  }
  ordered(
    push,
    'With a recorded pull request read its state first with `remote-tracker.mjs pr-read`',
    'merged or closed takes the exit of `pull-request-not-open`',
    'integration `push` without `evidence`',
  );
  states(push, 'except for the final merge of the delivery base');
  assert.match(rowOf('`REMOTE_REWRITTEN`'), /Overwrite nothing/);
  const core = read('scripts/concept-integration-core.mjs');
  for (const [code] of flat(rows.join(' ')).matchAll(/\b[A-Z]+(?:_[A-Z]+)+\b/g)) {
    assert.ok(core.includes(`'${code}'`), `unknown code ${code}`);
  }
  states(push, '`blocksRun: true`', '`rollback`, then `run-next`');
  // Two states without an exit would leave the observer guessing.
  assert.match(rowOf('`REMOTE_MOVED`'), /`sync` answers `conflict`: `rollback`, then `run-next`/);
  states(push, 'Without a package: `rollback` and "Stop the pass", naming the `paths`');
});

// Invariant: what a person approved, withdrew or changed after delivery never costs the package that is being
// integrated: the pass stops and names the follow-up plan.
test('a refused follow-up plan stops the pass and never rejects the package', () => {
  const rows = INTEGRATION.split('\n').filter((line) => /^\| (Check|Push): /.test(line));
  const at = (code) => rows.findIndex((line) => line.includes(code));
  const core = read('scripts/concept-delivery-core.mjs');
  for (const code of [
    'follow-up-approval-withdrawn',
    'follow-up-approval-required',
    'pushed-entry-changed',
  ]) {
    assert.ok(core.includes(`'${code}'`), `unknown code ${code}`);
    const row = flat(rows[at(`\`${code}\``)] ?? `no row for ${code}`);
    assert.match(row, /or any failure that names `revises`/);
    assert.match(row, /`rollback`, then "Stop the pass" with the `plan`, `revises` and `repair`/);
    assert.match(row, /whatever stands beside it/);
    assert.match(row, /stays `implemented`.*never `package-reject` it/);
    assert.ok(at(`\`${code}\``) < at('every other code'), 'the row precedes the general one');
  }
  states(
    section(INTEGRATION, 'Push'),
    'A failure with a `blocker` (`delta-publication-refused`, `delta-order-invalid`) has that as its code in this table',
  );
  states(section(END, 'Stop the pass'), 'a follow-up plan by its path and decision ID');
});

// Invariant: the observer never touches the changed decisions in the body, and its shortening names are
// those of the helper.
test('the body holds two independent blocks and the report names what it shortened', () => {
  const step = section(RUN, 'Pull request');
  states(
    step,
    'two blocks that never depend on each other',
    'the block of changed decisions, which only `{{SKILL:iterate}}` writes',
    '`report-apply` keeps that block and every other text outside the report',
    'The ID of every decision always stays',
  );
  ordered(step, ...REPORT_DROPS.map((drop) => `\`${drop}\``));
  states(section(END, 'End'), '`{{SKILL:iterate}} <PR> "<ID>: use <option>"` changes a decision');
});

// Invariant: one draft per run, also after a crash directly behind its creation, and text of a person in
// its body is never lost.
test('the pull request is looked up first, announced, written, read back and recorded', () => {
  const step = section(RUN, 'Pull request');
  ordered(
    step,
    '**Find.**',
    'head: "<branch>"',
    'never a reason to create one',
    'no longer open takes the exit of `pull-request-not-open`',
    'integration `report-render`',
    '`report-apply` answers `REPORT_TOO_LARGE`: render again',
    '`report-render` answers it: the text outside the markers leaves no room. Leave the body alone',
    '`edited`: somebody changed the report. Leave it alone',
    'run `pull-request-intent`',
    '"Explicit head" of `pr-thread-bound-writer`',
    '`draft: true`',
    '`body-hash` of the body read',
    'read the body back',
    'run `pull-request-record` at once',
    'before the next `order-append`',
    '`reportEdited: true` replaces `reportSha256`',
    'The body names no plan as its source',
  );
  // No plan left to publish leads to the end, not back into this step.
  states(
    step,
    'Its `result: "none"` leaves no plan to publish: skip this step and call `run-next`, which goes on to the end',
    '`reason: "no-plan"` needs neither',
  );
  const writer = read('shared/pr-thread-bound-writer.md');
  ordered(
    section(writer, 'Explicit head'),
    'head: "<integration branch>"',
    '`remote-tracker.mjs pr-list`',
    '`remote-tracker.mjs pr-create --apply`',
    'A failed lookup never leads to a second create call',
  );
  states(section(writer, 'Explicit head'), 'Gitea shows the draft as a `WIP: ` title prefix');
});

// Invariant: every situation a new start can find has a row, and a thread that may still work is never
// overtaken or doubled.
test('the restart table covers each run it can find', () => {
  const text = flat(RESTART);
  // The rows overlap, so their order decides: a stop first, then changed content, then the opening.
  const rows = RESTART.split('\n').filter((line) => /^\| (?!Situation|-)/.test(line));
  assert.deepEqual(
    rows.map((row) => row.split(' | ')[0].slice(2).trim()),
    [
      'Open with `securityStop: true`',
      'Open, `contentSha256` differs from the newly approved file',
      'Unfinished opening',
      'Open, this thread is the observer',
      'Open, another observer',
      'Closed',
    ],
  );
  assert.match(rows[2], /With a `previousRunId` run `continue` with it, .* without one run `open`/);
  assert.match(rows[5], /run `continue`, which decides whether anything is left/);
  states(
    text,
    '**The first matching row from the top decides**',
    "compare the run's `contentSha256` with `sha256sum` of the concept file",
    'Only `NOTHING_TO_CONTINUE` ends the start',
    'still continues when its final check was never reported',
    'After the row, steps 2 to 6 of "Open" in `autopilot-concept-run`, and only then its loop',
    'keeps its running waiter and gets a new one only when none runs',
    'Merged or closed: stop and say so',
    'has ended; a failed read proves nothing',
    'A dispatch with `threadId: null`, of an open or a closed run, first goes through "Finding a thread without an ID"',
    'one without a `threadId` as "A thread\'s end" says',
    'run `dispatch-launched` for a thread found by title, then collect these dispatches',
    'for `thread-unknown` ask the user as "Finding a thread without an ID" says',
    'belongs to a start by the user alone, never to a wake',
    'Never launch a second thread while the first may still work',
    'only its local report path and finding ID',
  );
  // A running gate loses its tree when the opening drops unpushed commits, so it comes before the table.
  ordered(text, '**Gate first.**', 'nothing of this restart until the gate is over', '| Situation');
  ordered(
    text,
    '`SECURITY_STOP_FOUND` from `continue`',
    'name it in the same way, from `details.localOnly`',
    'then repeat the same call',
  );
});

// Invariant: a launch whose answer was lost is found by the title it set, from any thread and with archived
// ones, and a search without a match never ends or repeats a dispatch that a thread has used.
test('a thread without an ID is found by its title, and a miss proves only an unused dispatch', () => {
  const title = '<concept> #<N> <stage>';
  states(section(RUN, 'Launch'), `title \`${title}\``);
  const finding = section(WAIT, 'Finding a thread without an ID');
  ordered(
    finding,
    `\`titleContains: "${title}"\``,
    'once without and once with `archived: true`, every page',
    'A failed or incomplete search proves nothing',
    '**Judge every match** by "Reading the thread"; all must have ended',
    'whose worktree is the `checkout` that `package-collect` returns',
    'whose first message holds the `<dispatchId>`',
    'run `dispatch-launched` with its ID, before any collecting',
    '`{"dispatchId":"<id>","threadId":"<thread>"}`',
    'counts as an end only while no thread used the dispatch',
    '`DISPATCH_OPEN` and the reason `thread-unknown`',
    "nothing is collected, launched, settled or removed without the user's answer in this chat",
    'end it and reply here with its ID, or reply that the thread no longer exists',
    'Neither answer is ever an argument of the command',
    'state `threadGone: true`, in an open run to `package-collect` in place of `threadEnded`',
    '`{"dispatchId":"<id>","threadGone":true}`',
    "Only the user's own statement allows it, never a search without a match or a guess",
    'When T3 reports the ID the user named as not existing, ask for that statement too',
  );
  // The rule has one source; every other text only points to it.
  const others = [OBSERVER, read('shared/cleanup-concept-runs.md')].map(flat);
  for (const other of others) {
    assert.doesNotMatch(other, /titleContains|t3_thread_list|counts? as (?:an end|ended)/);
  }
  states(section(RUN, 'Wait'), '"Finding a thread without an ID"');
  states(flat(STOP), 'one without a `threadId` first through "Finding a thread without an ID"');
});

// Invariant: the end of a thread that declined is never read as the end of the thread that holds its
// dispatch, and every way through that check ends: with the ordinary end, a found thread or a question.
test('a declining thread is checked against the holder of its dispatch before its end counts', () => {
  states(
    section(RUN, 'Wait'),
    'One exception: the thread declined and `package-collect` says `ledger-open`; then first "A recorded thread that declined"',
    'The user\'s answer in this thread counts as a new start: "Restart" with that answer',
  );
  states(
    section(WAIT, 'Reading the thread'),
    '"A recorded thread that declined" below comes before its end is stated',
  );
  ordered(
    section(WAIT, 'Finding a thread without an ID'),
    '**A recorded thread that declined.**',
    "compare that thread's worktree with the returned `checkout`, once per declining thread",
    '**The same:** it holds the dispatch itself; its end is stated the ordinary way',
    '**Another, or unreadable:**',
    '`{dispatchId, declinedThreadId: <the declining thread>}`',
    'steps 1 to 5, where it is no match',
    'never record the declining thread again',
  );
  // A wait without a named thread would never end.
  states(
    section(WAIT, 'Collecting'),
    '`thread-unknown` means that a thread nobody named used the dispatch: "Finding a thread without an ID", never the same call again and no waiter',
  );
  states(
    flat(read('shared/cleanup-concept-runs.md')),
    'after the answer in this chat, repeat the call for this run with its entry; without an answer the run stays',
  );
});

// Invariant: the stop is recorded before anything else, nothing public shows it, and the user learns only
// where the report is and whether the draft holds the affected code.
test('a security stop records first and stays private', () => {
  const text = flat(STOP);
  ordered(
    text,
    'appear in no commit, pull request, report, comment, thread message or title',
    '1. **Record.**',
    'call run `security-stop` with `{package}` at once, before anything else',
    'write the local report with `unresolved-review-report`',
    '`security-stop` again with `localOnly: {reportPath, findingId}` added',
    '`t3_thread_interrupt` with `stop: true`',
    'integration `rollback` and `release`',
    'Leave the pull request untouched',
    '<!-- spawn-site:autopilot-concept-security-stop/exposure -->',
    'run `close`',
    'No finding text, no package, no other result',
  );
  states(text, 'exactly `yes`, `no` or `unclear`');
});

// Invariant: the base gets one conflict attempt per run, gaps change nothing, and a paused or stopped run
// stays open with its branch free.
test('the end compares the base, checks "Done when" and closes', () => {
  ordered(
    section(END, 'Final check'),
    'integration `base-check`',
    'integration `base-merge`',
    '<!-- spawn-site:autopilot-concept-end/done-when -->',
    'run `final-check-record`',
    'Gaps go into the report and change nothing',
  );
  // The final merge is optional: a base that moved is compared again, and a refusal of its content only
  // costs the merge, while an unreachable target still blocks nothing.
  states(
    section(END, 'Final check'),
    '`BASE_NOT_MERGED`: that merge never reached the remote, so `rollback` and start step 1 again',
    '`base-merge` answers `conflict`: the base moved, start step 1 again',
    'a push refused for its content ("Check: every other code"): `rollback`, `base-record` with `unresolved`, then step 2 without that merge',
    'An unreachable target stays "Stop the pass"',
  );
  ordered(section(END, 'End'), 'integration `release`', 'run `close`', 'Tidy each package thread');
  states(section(END, 'End'), '`{{SKILL:merge-gate}} <PR>`');
  states(
    section(END, 'Stop the pass'),
    'The run stays open',
    'integration `rollback`, then `release`',
  );
  const observer = flat(CONFLICT.slice(CONFLICT.indexOf('## Observer of a concept run\n')));
  ordered(
    observer,
    'integration `validation-record`',
    'only after the push `base-record` with `{result: "resolved"}`',
    '`BASE_NOT_MERGED`: the merge never reached the remote, so `rollback` and start "Final check" step 1 again',
    'a push refused for its content',
    '`base-record` with `{result: "unresolved"}`',
    'Every other refusal of the push follows the table of "Push", without a `base-record`',
    '`base-record` with `{result: "capacity"}`',
  );
  states(section(END, 'End'), 'a delivery base that was not merged, with its cause');
});

// Invariant: only the observer's own checks run as background gates; an ordinary autopilot run still
// has no session a gate could belong to.
test('the gate binding admits the observer and keeps ordinary autopilot out', () => {
  const gate = flat(read('shared/top-level-gate-run.md'));
  ordered(gate, '**Autopilot delivery base:** not eligible', '**Observer of a concept run:**');
  states(gate, 'registers `workflow: "autopilot"`', 'sends no `autopilotRun`');
});

// Invariant: a working package thread never keeps a start from taking over a run whose observer ended;
// the run would have no observer at all.
test('a run whose observer ended is taken over while a package thread works', () => {
  const restart = read('shared/autopilot-concept-restart.md').replace(/\s+/g, ' ');
  for (const sentence of [
    '| The old observer itself works, or its read failed: name it. `OBSERVER_ACTIVE`',
    'refuses the takeover only by its own running turn or unsettled work',
    'take the run over at once, also while a package thread works',
    '`liveness` of `concept-claimed` and an open run or dispatch prove nothing about the observer',
  ]) {
    assert.ok(restart.includes(sentence), sentence);
  }
});
