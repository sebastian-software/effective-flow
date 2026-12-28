import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { main } from '../src/scripts/tool-name-suggest.mjs';
import {
  executeOperation,
  exitCodeFor,
  loadToolNames,
  osaDistance,
  suggestToolName,
  validateToolNames,
} from '../src/scripts/tool-name-suggest-core.mjs';
import { TOOL_ALIASES } from '../src/scripts/config-resolve-core.mjs';

// The real candidate list is derived from source, never from build output: CI's unit shards run
// without `node build.mjs`. TOOL_GROUPS cannot be imported (build.mjs runs the whole build on
// load), so it is sliced from the source text, the technique of the router and session-title
// contract tests; the aliases come from TOOL_ALIASES, which a build guard keeps equal to
// DEPRECATED_TOOL_ALIASES plus TOOL_SYNONYMS. The shipped JSON itself is compared by the
// distribution smoke.
const buildSource = readFileSync(new URL('../build.mjs', import.meta.url), 'utf8');
function sourceToolNames() {
  const start = buildSource.indexOf('const TOOL_GROUPS = [');
  const end = buildSource.indexOf('\nconst EXPOSED_TOOLS', start);
  assert.ok(start >= 0 && end > start, 'build.mjs must declare TOOL_GROUPS before EXPOSED_TOOLS');
  const groups = buildSource.slice(start, end);
  const arrays = [...groups.matchAll(/\btools: \[([^\]]*)\]/g)];
  // Under-extraction has to be loud: every `tools:` entry must be a literal array the scrape read.
  assert.equal(arrays.length, groups.match(/\btools:/g).length, 'every TOOL_GROUPS entry is read');
  return {
    tools: arrays.flatMap((match) => [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1])),
    aliases: { ...TOOL_ALIASES },
  };
}
const real = validateToolNames(sourceToolNames());

const fixture = (tools, aliases = {}) => validateToolNames({ tools, aliases });
const run = (input, list) => suggestToolName(input, list);

// Invariant: the helper resolves typos of the shipped catalog deterministically.
test('real catalog: transpositions and typos resolve to the closest tool', () => {
  assert.deepEqual(run('paln', real), { outcome: 'suggestion', input: 'paln', tool: 'plan' });
  assert.deepEqual(run('reveiw', real), { outcome: 'suggestion', input: 'reveiw', tool: 'review' });
  assert.deepEqual(run('merge-gat', real), {
    outcome: 'suggestion',
    input: 'merge-gat',
    tool: 'merge-gate',
  });
  assert.deepEqual(run('merge', real), {
    outcome: 'suggestion',
    input: 'merge',
    tool: 'merge-gate',
  });
  assert.deepEqual(run('pr-reveiw', real), {
    outcome: 'suggestion',
    input: 'pr-reveiw',
    tool: 'merge-gate',
    matchedName: 'pr-review',
  });
});

test('real catalog: case-folded exact names and aliases are exact', () => {
  assert.deepEqual(run('PLAN', real), { outcome: 'exact', input: 'plan', tool: 'plan' });
  assert.deepEqual(run('PR-Review', real), {
    outcome: 'exact',
    input: 'pr-review',
    tool: 'merge-gate',
    matchedName: 'pr-review',
  });
  assert.equal(run('  Plan ', real).outcome, 'exact');
});

// Invariant: the synonym `migrate` reaches `maintain` like any alias, case-folded, and a typo of it
// only ever suggests `maintain`.
test('real catalog: the synonym migrate resolves to maintain', () => {
  for (const input of ['migrate', 'MIGRATE']) {
    assert.deepEqual(run(input, real), {
      outcome: 'exact',
      input: 'migrate',
      tool: 'maintain',
      matchedName: 'migrate',
    });
  }
  assert.deepEqual(run('migrat', real), {
    outcome: 'suggestion',
    input: 'migrat',
    tool: 'maintain',
    matchedName: 'migrate',
  });
});

test('real catalog: too-short, numeric and unrelated inputs give none', () => {
  for (const input of ['re', '937', 'xyz', '']) {
    assert.equal(run(input, real).outcome, 'none', input);
  }
});

// Accepted quirks of the closeness rule, pinned so a change to it is deliberate.
test('real catalog: accepted quirks of the distance and prefix rule stay pinned', () => {
  assert.equal(run('plan-i', real).tool, 'plan');
  assert.equal(run('plan-is', real).tool, 'plan-issue');
  assert.equal(run('p', real).tool, 'pr');
  assert.equal(run('issue', real).tool, 'issue-buddy');
  // `mitrate` is closer to the synonym `migrate` than to `iterate`.
  assert.equal(run('mitrate', real).tool, 'maintain');
});

test('osaDistance counts an adjacent transposition as one edit', () => {
  assert.equal(osaDistance('paln', 'plan'), 1);
  assert.equal(osaDistance('abc', 'abc'), 0);
  assert.equal(osaDistance('', 'abc'), 3);
  assert.equal(osaDistance('ca', 'abc'), 3);
});

test('threshold: 4 characters allow distance 1, 5 characters allow distance 2', () => {
  const list = fixture(['abcd', 'abcde']);
  // `axxd` is distance 2 from `abcd` and 3 from `abcde`: over the short threshold.
  assert.equal(run('axxd', list).outcome, 'none');
  assert.equal(run('abxd', list).outcome, 'suggestion');
  // 5 characters at distance 2 from `abcde` only.
  const long = fixture(['abcde']);
  assert.deepEqual(run('axxde', long), { outcome: 'suggestion', input: 'axxde', tool: 'abcde' });
  assert.equal(run('xxxde', long).outcome, 'none');
});

test('an equal-distance tie is ambiguous with sorted candidates', () => {
  const list = fixture(['zeta', 'beta']);
  assert.deepEqual(run('xeta', list), {
    outcome: 'ambiguous',
    input: 'xeta',
    candidates: ['beta', 'zeta'],
  });
});

test('an alias and its replacement matching together dedupe to one tool', () => {
  const list = fixture(['review'], { reviw: 'review' });
  const result = run('reviw', list);
  assert.equal(result.outcome, 'exact');
  const near = run('reviwe', fixture(['review'], { reviwx: 'review' }));
  assert.equal(near.outcome, 'suggestion');
  assert.equal(near.tool, 'review');
  assert.equal(near.matchedName, undefined, 'a direct tool match wins over its alias');
});

test('prefix matching needs three characters and covers exposed tools only', () => {
  const list = fixture(['deliver', 'plan'], { oldname: 'plan' });
  assert.equal(run('de', list).outcome, 'none');
  assert.deepEqual(run('deli', list), { outcome: 'suggestion', input: 'deli', tool: 'deliver' });
  assert.equal(run('oldn', list).outcome, 'none', 'an alias is never reached by prefix');
  const several = fixture(['buildxx', 'buildyy', 'plan']);
  assert.deepEqual(run('buil', several).candidates, ['buildxx', 'buildyy']);
});

test('an input over 64 characters is none and non-strings are INVALID_INPUT', async () => {
  assert.equal(run('a'.repeat(65), real).outcome, 'none');
  assert.throws(() => run(42, real), { code: 'INVALID_INPUT' });
  for (const input of [{ input: 42 }, { input: null }, {}, { input: 'plan', extra: 1 }, []]) {
    const envelope = await executeOperation('suggest', input, { toolNames: real });
    assert.equal(envelope.ok, false);
    assert.equal(envelope.error.code, 'INVALID_INPUT');
    assert.equal(exitCodeFor(envelope), 2);
  }
  assert.equal(
    (await executeOperation('other', {}, { toolNames: real })).error.code,
    'INVALID_INPUT',
  );
});

test('a missing or malformed list is a structured error, never an empty list', async () => {
  const missing = await executeOperation(
    'suggest',
    { input: 'plan' },
    { listPath: '/nonexistent/x.json' },
  );
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, 'LIST_MISSING');
  assert.equal(exitCodeFor(missing), 1);
  for (const toolNames of [
    null,
    [],
    { tools: [], aliases: {} },
    { tools: ['Plan'], aliases: {} },
    { tools: ['plan'] },
    { tools: ['plan'], aliases: { old: 'missing' } },
    { tools: ['plan'], aliases: { plan: 'plan' } },
    { tools: ['plan', 'plan'], aliases: {} },
  ]) {
    const envelope = await executeOperation('suggest', { input: 'plan' }, { toolNames });
    assert.equal(envelope.error?.code, 'LIST_INVALID', JSON.stringify(toolNames));
  }
  // The file-loading path reads the same shape the build writes beside the router.
  const dir = mkdtempSync(join(tmpdir(), 'tool-name-suggest-'));
  try {
    const listPath = join(dir, 'router-tool-names.json');
    writeFileSync(listPath, `${JSON.stringify({ schemaVersion: 1, ...real }, null, 2)}\n`);
    assert.deepEqual(loadToolNames({ listPath }), real);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the CLI writes one success envelope and exits zero', async () => {
  const out = [];
  const envelope = await main(['suggest'], {
    input: { input: 'Paln' },
    deps: { toolNames: real },
    stdout: { write: (text) => out.push(text) },
    stderr: { write: () => assert.fail('no stderr on success') },
    setExitCode: () => assert.fail('no exit code on success'),
  });
  assert.equal(envelope.ok, true);
  assert.equal(out.length, 1);
  assert.deepEqual(JSON.parse(out[0]), {
    ok: true,
    operation: 'suggest',
    data: { outcome: 'suggestion', input: 'paln', tool: 'plan' },
  });
});

test('the CLI refuses an unknown operation before reading stdin and exits non-zero', async () => {
  for (const argv of [['bogus'], [], ['--help'], ['suggest', 'extra']]) {
    let codes = [];
    const stdin = {
      setEncoding: () => assert.fail('stdin must not be read'),
      [Symbol.asyncIterator]: () => assert.fail('stdin must not be read'),
    };
    const out = [];
    const envelope = await main(argv, {
      stdin,
      deps: { toolNames: real },
      stdout: { write: (t) => out.push(t) },
      stderr: { write: () => {} },
      setExitCode: (code) => codes.push(code),
    });
    assert.equal(envelope.ok, false, argv.join(' '));
    assert.equal(envelope.error.code, 'INVALID_INPUT');
    assert.deepEqual(codes, [2]);
    assert.equal(out.length, 1);
  }
});

test('the CLI reports invalid stdin and a broken list as failures', async () => {
  const codes = [];
  const bad = await main(['suggest'], {
    stdin: {
      setEncoding() {},
      async *[Symbol.asyncIterator]() {
        yield 'not json';
      },
    },
    deps: { toolNames: real },
    stdout: { write: () => {} },
    stderr: { write: () => {} },
    setExitCode: (c) => codes.push(c),
  });
  assert.equal(bad.error.code, 'INVALID_INPUT');
  const broken = await main(['suggest'], {
    input: { input: 'plan' },
    deps: { toolNames: { tools: [], aliases: {} } },
    stdout: { write: () => {} },
    stderr: { write: () => {} },
    setExitCode: (c) => codes.push(c),
  });
  assert.equal(broken.error.code, 'LIST_INVALID');
  assert.deepEqual(codes, [2, 1]);
});

// Invariant: the build writes the shipped list and the router argument-hint from the same
// EXPOSED_TOOLS and the aliases from DEPRECATED_TOOL_ALIASES plus TOOL_SYNONYMS, so the
// source-derived list above is what ships; the distribution smoke fails when the built bytes drift.
test('build.mjs derives the list and the argument-hint from EXPOSED_TOOLS', () => {
  assert.match(
    buildSource,
    /const EXPOSED_TOOLS = TOOL_GROUPS\.flatMap\(\(group\) => group\.tools\);/,
  );
  assert.match(buildSource, /const argumentHint = `\[\$\{EXPOSED_TOOLS\.join\('\|'\)\}\]`;/);
  const write = buildSource.slice(buildSource.indexOf('ROUTER_TOOL_NAMES_FILE),'));
  assert.match(write.slice(0, 400), /tools: EXPOSED_TOOLS,/);
  assert.match(write.slice(0, 400), /\[\.\.\.DEPRECATED_TOOL_ALIASES, \.\.\.TOOL_SYNONYMS\]\.map/);
  for (const tool of real.tools) {
    assert.ok(existsSync(new URL(`../src/tools/${tool}.md`, import.meta.url)), tool);
  }
});

test('distribution smoke compares the shipped list with the argument-hint and TOOL_ALIASES', () => {
  const smoke = readFileSync(new URL('../scripts/distribution-smoke.mjs', import.meta.url), 'utf8');
  assert.match(smoke, /router-tool-names\.json/);
  assert.match(smoke, /tools diverge from the router argument-hint/);
  assert.match(smoke, /aliases diverge from TOOL_ALIASES/);
});
