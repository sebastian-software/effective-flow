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
      assertNoPolling(
        "`while running; do printf '%s' ';done;'; sleep 5; done`",
        'quoted argument',
      ),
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
