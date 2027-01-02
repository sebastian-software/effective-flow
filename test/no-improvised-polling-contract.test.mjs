import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const sourceRoot = fileURLToPath(new URL('../src/', import.meta.url));
const waitOwner = 'shared/waiting.md';
const waitAnchor = /^## Prescribed wait mechanisms\s*$/m;
const waitTable = /^\|\s*Wait kind\s*\|\s*Caller position\s*\|\s*Host\s*\|\s*Mechanism\s*\|\s*$/m;
const retiredTable = /^\|\s*Row\s*\|\s*Await\s*\|\s*$/m;
const shellLiteral = /\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"/g;
// A loop ends at a shell command boundary. A word like "done" in grep's arguments
// must not stop the search for the loop body.
const beforeLoopEnd = String.raw`(?:(?![;\n][\t ]*done(?=[\t ]*(?:[;&|)\n#]|$)))[\s\S])*?`;
const shellLoop = new RegExp(
  String.raw`\b(?:until|while)\b${beforeLoopEnd}(?:[;\n]\s*do\b${beforeLoopEnd}\bsleep\b|\bsleep\b${beforeLoopEnd}[;\n]\s*do\b)`,
);

function codeSamples(markdown) {
  const blocks = [];
  const prose = [];
  let fence = null;
  for (const line of markdown.split('\n')) {
    const marker = /^[\t ]*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1].startsWith(fence.marker) && marker[2].trim() === '') {
        blocks.push(fence.lines.join('\n'));
        fence = null;
      } else {
        fence.lines.push(line);
      }
    } else if (marker) {
      fence = { marker: marker[1], lines: [] };
      prose.push('');
    } else {
      prose.push(line);
    }
  }
  if (fence) blocks.push(fence.lines.join('\n'));
  const inline = [...prose.join('\n').matchAll(/(?<!`)(`+)(?!`)([\s\S]*?)(?<!`)\1(?!`)/g)];
  return [...blocks, ...inline.map(([, , code]) => code)];
}

function assertNoPolling(markdown, path) {
  for (const code of codeSamples(markdown)) {
    // Replace literals with a word so their separators cannot become shell syntax.
    const syntax = code.replace(shellLiteral, 'x');
    assert.doesNotMatch(syntax, shellLoop, `${path}: code prescribes an improvised sleep loop`);
  }
}

// Code examples in shipped prompts never teach the sleep loops that blocked delegated runs.
test('shipped Markdown code samples prescribe no improvised sleep loops', () => {
  for (const path of readdirSync(sourceRoot, { recursive: true })) {
    if (!path.endsWith('.md')) continue;
    assertNoPolling(readFileSync(join(sourceRoot, path), 'utf8'), path);
  }
});

test('the guard rejects injected code loops and ignores discussion of those loops in prose', () => {
  assert.throws(() => assertNoPolling('`until test -s out; do sleep 10; done`', 'inline'), {
    message: /inline: code prescribes an improvised sleep loop/,
  });
  assert.throws(
    () =>
      assertNoPolling(
        '    ~~~sh\n    while running; do\n      sleep 5\n    done\n    ~~~',
        'fence',
      ),
    {
      message: /fence: code prescribes an improvised sleep loop/,
    },
  );
  assert.throws(() => assertNoPolling('`while sleep 5; do`', 'condition'), {
    message: /condition: code prescribes an improvised sleep loop/,
  });
  assert.throws(() => assertNoPolling('`until grep -q done out; do sleep 5; done`', 'argument'), {
    message: /argument: code prescribes an improvised sleep loop/,
  });
  assert.throws(
    () =>
      assertNoPolling("`while running; do printf '%s' ';done;'; sleep 5; done`", 'quoted argument'),
    { message: /quoted argument: code prescribes an improvised sleep loop/ },
  );
  assert.doesNotThrow(() =>
    assertNoPolling("`printf '%s' 'while running; do sleep 5; done'`", 'quoted text'),
  );
  assert.doesNotThrow(() => assertNoPolling('Discuss until ready; do sleep 10; done.', 'prose'));
  assert.doesNotThrow(() => assertNoPolling('`sleep 540`', 'single wait'));
  assert.doesNotThrow(() =>
    assertNoPolling('`while running; do check; done; sleep 5`', 'after loop'),
  );
});

// The wait kind, caller position and host table has one owner. The old await table stays retired.
test('only waiting.md owns the wait table and its heading', () => {
  for (const path of readdirSync(sourceRoot, { recursive: true })) {
    if (!path.endsWith('.md')) continue;
    const source = readFileSync(join(sourceRoot, path), 'utf8');
    assert.doesNotMatch(source, retiredTable, `${path}: retired await table`);
    for (const anchor of [waitAnchor, waitTable]) {
      const count = [...source.matchAll(new RegExp(anchor, 'gm'))].length;
      assert.equal(count, Number(path === waitOwner), `${path}: duplicate or missing ${anchor}`);
    }
  }
});

const flatSource = (path) => readFileSync(join(sourceRoot, path), 'utf8').replace(/\s+/g, ' ');
const waiting = flatSource(waitOwner);
const threadWait = flatSource('shared/concept-run-thread-wait.md');
const concept = flatSource('shared/concept-run-rules.md');

// Invariant: the two new waits of a concept run have their own rows of the wait table, so neither
// becomes an improvised loop, and the waiter's use is loaded from the table.
test('the wait table owns the launched thread and the capacity hold', () => {
  assert.match(
    waiting,
    /\| Launched package thread \| Top-level observer of a concept run \| T3 Code \| Start the thread waiter of `concept-run-thread-wait` in the long-command form of this host\./,
  );
  assert.match(
    waiting,
    /\| Capacity hold \| Top-level thread of a concept run \| T3 Code or native Claude Code \| One background wait per hold of `concept-run-rules` "Long checks", in the long-command form of this host\./,
  );
  assert.match(waiting, /```lazy-include concept-run-thread-wait when: /);
});

// Invariant: a background command without a stated timeout above its duration is ended after 30
// minutes, so the waiter and the hold each name one above their own.
test('the waiter and the hold name a background timeout above their duration', () => {
  assert.match(
    waiting,
    /State a background timeout above the command's own duration with every background command/,
  );
  assert.match(threadWait, /"limitMinutes":60\}/);
  assert.match(
    threadWait,
    /`limitMinutes` is 60 for both stages\b.{0,120}?background timeout\b[^.]{0,60}?\b65 minutes/,
  );
  assert.doesNotMatch(threadWait, /\b(110|115)\b/);
  const hold = /start one background `sleep (\d+)` .*?background timeout of (\d+) minutes/.exec(
    concept,
  );
  assert.ok(hold, 'hold duration and timeout');
  assert.ok(Number(hold[2]) * 60 > Number(hold[1]));
});

// Invariant: the observer declares a thread ended only when it proved all three, since T3's status
// alone reads `completed` for a waiting Codex thread.
test('threadEnded is allowed only under the three conditions', () => {
  assert.match(
    threadWait,
    /Pass `threadEnded: true` to `package-collect` only when all three hold: no turn runs, no work is unsettled, and the ledger has no current wait\. When the host cannot say whether work is unsettled, wait one more limit first\./,
  );
  assert.equal(threadWait.match(/threadEnded: true/g).length, 1, 'no second route to it');
  assert.match(threadWait, /T3's status alone proves nothing/);
});

// Invariant: the fragment names every result the helper can end with, and stops and tidies safely.
test('the thread waiter reads every result and stops only its own task', () => {
  for (const result of ['run-closed', 'resolved', 'closed', 'invalid', 'not-started', 'limit']) {
    assert.match(threadWait, new RegExp(`\\| \`${result}\` \\|`), result);
  }
  // A current wait alone no longer earns a new waiter: the thread may have been ended from outside.
  const [limitRow] = /\| `limit` \|[^|]*\|[^|]*\|/.exec(threadWait);
  assert.match(limitRow, /`overdue: false`/);
  assert.match(limitRow, /ended from outside/);
  assert.match(limitRow, /new waiter/);
  assert.match(
    threadWait,
    /Stop a waiter that is no longer needed by its own task handle, never by a label/,
  );
  assert.match(
    threadWait,
    /Tidy a thread only when its ledger is closed and its last turn has ended/,
  );
});

// Invariant: only a thread that was demonstrably settled or archived during its wait, with nothing left
// running, is continued, so no running check is doubled, and no wait gets a second message.
test('a wait ended from outside is recognised narrowly and continued with one message', () => {
  for (const meaning of [
    /[Aa]t every `limit`/,
    /restarted/,
    /ledger is open/,
    /current wait/,
    /settled or archived after the wait began/,
    /no turn runs/,
    /`pendingBackgroundTasks` is empty/,
    /exception to\b.{0,40}"Reading the thread"/,
    /`t3_thread_send`/,
    /fixed (text|message)/,
    /never (gets )?a second message/,
    /thread's own messages/,
    /cannot be read\b.{0,60}\b(sends|send) nothing/,
    /`unarchive`.{0,40}\bfirst\b/,
    /new waiter[^.]{0,40}in every case/,
  ]) {
    assert.match(threadWait, meaning);
  }
  // The observer's ban on messages keeps this one exception and no other.
  const ban = /Never argue with a thread or send it a message.{0,250}/.exec(
    flatSource('shared/autopilot-concept-run.md'),
  );
  assert.ok(ban, 'the ban on messages');
  assert.match(ban[0], /\b(except|exception)\b/);
  assert.match(ban[0], /ended from outside/);
});

// Invariant: a resolved or closed run has nothing left to collect, and `package-collect` would refuse.
test('the thread waiter collects nothing after resolved or run-closed', () => {
  assert.match(
    threadWait,
    /(except|unless|not|never|no)\b[^.|]{0,120}`(resolved|run-closed)`[^.|]{0,40}`(resolved|run-closed)`|`(resolved|run-closed)`[^.]{0,80}`(resolved|run-closed)`[^.]{0,120}(no|not|never)\b[^.]{0,60}`package-collect`/i,
  );
});

// Invariant: a failed waiter call is repeated once, so a broken input never becomes a restart loop.
test('a failed thread-wait starts one new waiter and then no further one', () => {
  assert.match(
    threadWait,
    /nonzero exit[^.]{0,120}\b(one|a single) new waiter[^.]{0,80}(if|when) (that|it|this)[^.]{0,40}fails[^.]{0,120}(no further|no other|no more|go to "Reading the thread"|start none)/i,
  );
});

// Invariant: Codex under T3 Code has no background tool and takes no timeout, and must still start a
// long command, or an observer there never starts its waiter.
test('Codex under T3 Code starts a background command without a timeout', () => {
  assert.match(
    waiting,
    /\| Long command \| Top level \| T3 Code, Codex driver \| [^|]*"Codex under T3 Code"/,
  );
  const start = waiting.indexOf('**Codex under T3 Code.**');
  assert.notEqual(start, -1);
  const codex = waiting.slice(start, waiting.indexOf('State a background timeout', start));
  for (const meaning of [
    /`exec_command` call with a short `yield_time_ms`/,
    /session is the background command/,
    /no separate tool and no `t3_background_wait`/,
    /no time limit/,
    /never leaves the command unstarted/,
    /only the top-level "Long command" row.*in every leaf or delegated orchestrator, continuing the same session after its yield is the same foreground call/,
  ]) {
    assert.match(codex, meaning);
  }
});

// Invariant: T3 wakes a Codex thread only for a command that outlives its turn, so an earlier end is
// noticed in that turn with its real exit code, in every wait of this form, and by one check, no loop.
test('Codex under T3 Code checks once whether the command ended before the turn', () => {
  const start = waiting.indexOf('**Exit check on Codex.**');
  assert.notEqual(start, -1);
  const check = waiting.slice(start, waiting.indexOf('State a background timeout', start));
  for (const meaning of [
    /wakes the thread only for a command that ends after the turn that started it/,
    /\(a gate, a thread waiter, a capacity hold, a pull-request wake\)/,
    /As the last tool calls of the turn make one `write_stdin` call with empty `chars` for each session/,
    /An exit code[^.]*means finished: go on in this turn with that code/,
    /end the turn at once with one short sentence, without a further check/,
    /An unknown session proves no result/,
    /when a later turn starts for any reason, first check each session whose result was never read/,
    /ends between its check and the end of the turn still wakes nobody/,
  ]) {
    assert.match(check, meaning);
  }
  assert.doesNotMatch(waiting, /without polling the session/);
  assert.match(
    flatSource('shared/top-level-gate-run.md'),
    /make it after `attach` and the wait record\. A command that ended before the turn did goes to "Result" with its real exit code/,
  );
  // A gate that ended in the remaining gap leaves an active record; no other wake may keep it suspended.
  assert.match(
    flatSource('shared/top-level-gate-run.md'),
    /leave the workflow suspended\. On Codex under T3 Code this holds only after the later-turn check of `waiting` "Exit check on Codex"[^.]*an exit code there is the task completion/,
  );
  assert.match(
    flatSource('shared/autopilot-concept-restart.md'),
    /for a gate after the check of `top-level-gate-run` "Wake disambiguation"/,
  );
});

// Invariant: an observer never closes a Codex thread as lost while its suite still runs.
test('a pending background task is unsettled work and a Codex wait proves no absence', () => {
  assert.match(
    threadWait,
    /non-empty `pendingBackgroundTasks`[^.]{0,40}unsettled work/,
    'pending tasks count',
  );
  assert.match(
    threadWait,
    /`untilDelegatedWorkSettled`[^.]{0,120}never that a Codex thread has none/,
    'the wait proves no absence',
  );
});
