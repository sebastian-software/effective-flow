import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, test } from 'node:test';

const ROOT_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const FRAGMENT = join(ROOT_DIR, 'src/shared/check-exit-status.md');
const KEY_SENTENCE = 'A check passes only when the complete project command exits with status 0.';

const AGENTS = [
  'generic-implementer',
  'generic-product-implementer',
  'nodejs-implementer',
  'rust-implementer',
  'ui-implementer',
  'test-writer',
  'docs-writer',
  'e2e-tester',
  'merge-conflict-resolver',
  'code-validator',
];
const TOOLS = ['docs', 'fix', 'refactor', 'maintain', 'iterate'];

// Built locations per target, relative to the build output's dist/ directory.
const TARGETS = [
  {
    name: 'native Claude',
    agent: (n) => `claude/agents/effective-flow-${n}.md`,
    skill: 'claude/effective-flow',
  },
  {
    name: 'native Codex',
    agent: (n) => `codex/agents/effective-flow-${n}.toml`,
    skill: 'codex/effective-flow',
  },
  {
    name: 'portable',
    agent: (n) => `portable/effective-flow/workers/effective-flow-${n}.md`,
    skill: 'portable/effective-flow',
  },
];

let sandbox;
let distRoot;

// Prose may wrap or be escaped differently per target, so compare on collapsed whitespace.
const flatten = (text) => text.replace(/\s+/g, ' ');

function builtText(relativePath) {
  const path = join(distRoot, relativePath);
  assert.ok(existsSync(path), `built file is missing: ${relativePath}`);
  return flatten(readFileSync(path, 'utf8'));
}

before(() => {
  sandbox = mkdtempSync(join(tmpdir(), 'effective-flow-check-exit-status-'));
  const result = spawnSync(process.execPath, ['build.mjs'], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      EFFECTIVE_FLOW_BUILD_GIT_HASH: 'check-exit-status-test',
      EFFECTIVE_FLOW_BUILD_OUTPUT_ROOT: sandbox,
    },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  distRoot = join(sandbox, 'dist');
});

after(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

// Invariant: every worker that runs project checks carries the exit-code rule, so filtered or
// partial output can never be reported as a pass.
describe('check exit status contract', () => {
  test('the shared fragment exists and has no heading of its own', () => {
    assert.ok(existsSync(FRAGMENT), 'src/shared/check-exit-status.md must exist');
    const headings = readFileSync(FRAGMENT, 'utf8')
      .split('\n')
      .filter((line) => line.startsWith('## '));
    assert.deepEqual(headings, [], 'the fragment must stay part of its host section');
    assert.ok(flatten(readFileSync(FRAGMENT, 'utf8')).includes(KEY_SENTENCE));
  });

  for (const target of TARGETS) {
    describe(target.name, () => {
      for (const agent of AGENTS) {
        test(`agent ${agent} carries the exit-code rule`, () => {
          assert.ok(builtText(target.agent(agent)).includes(KEY_SENTENCE));
        });
      }
      for (const tool of TOOLS) {
        test(`tool ${tool} carries the exit-code rule`, () => {
          assert.ok(builtText(`${target.skill}/tools/${tool}.md`).includes(KEY_SENTENCE));
        });
      }
      test('shared/build-delegated-run.md carries the exit-code rule', () => {
        assert.ok(
          builtText(`${target.skill}/shared/build-delegated-run.md`).includes(KEY_SENTENCE),
        );
      });
    });
  }
});
