// Invariant: no harness enforces a worker's rights, so every worker without write rights states its
// limit in its own contract. The same check runs on the built portable workers in
// test/execution-profile-rendering.test.mjs, which owns the build.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { extractBody } from '../build-lib.mjs';
import {
  BLANKET_COMMAND_BAN,
  WORKER_CAPABILITIES,
  requiredLimitStatement,
} from './support/worker-capabilities.mjs';

const AGENTS_DIR = fileURLToPath(new URL('../src/agents', import.meta.url));
const prose = (text) => text.replace(/\s+/g, ' ');
const contract = (name) => prose(extractBody(readFileSync(join(AGENTS_DIR, `${name}.md`), 'utf8')));

test('the worker roster matches src/agents/ exactly', () => {
  const agents = readdirSync(AGENTS_DIR)
    .filter((name) => name.endsWith('.md'))
    .map((name) => name.replace(/\.md$/, ''))
    .sort();
  assert.ok(agents.length > 0, 'expected at least one agent source under src/agents/');
  assert.deepEqual(Object.keys(WORKER_CAPABILITIES).sort(), agents);
});

test('every worker without write rights states its limit in its contract text', () => {
  for (const [name, capabilities] of Object.entries(WORKER_CAPABILITIES)) {
    const statement = requiredLimitStatement(capabilities);
    if (statement === null) continue;
    const text = contract(name);
    assert.match(text, statement, `src/agents/${name}.md must state its limit`);
    assert.doesNotMatch(
      text,
      BLANKET_COMMAND_BAN,
      `src/agents/${name}.md must not ban commands that only read`,
    );
  }
});

test('no worker that edits files carries a limit of the workers without write rights', () => {
  const limits = Object.values(WORKER_CAPABILITIES).map(requiredLimitStatement).filter(Boolean);
  assert.ok(limits.length > 0, 'the roster must name workers without write rights');
  for (const [name, { editsFiles }] of Object.entries(WORKER_CAPABILITIES)) {
    if (!editsFiles) continue;
    for (const limit of limits) assert.doesNotMatch(contract(name), limit, name);
  }
});
