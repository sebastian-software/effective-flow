import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';

// Invariant: the staged-fixture order and repeat rule has exactly one owning fragment
// (src/shared/validation-case-order.md), and every validating worker can reach it through
// one lazy pointer rendered with the exact trigger. Limit: the marker-uniqueness check catches a
// verbatim copy of the rule's marker sentence in another source, not a paraphrase of it.

const ROOT_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const SRC_DIR = join(ROOT_DIR, 'src');
const FRAGMENT = 'validation-case-order';
const TRIGGER = 'you are about to stage a fixture file in the checkout or its build output';
const MARKER = 'Run every baseline and default-path case before any case that stages a fixture.';
const POINTER = `**Load on demand:** Read \`shared/${FRAGMENT}.md\`, when ${TRIGGER}.`;
const WORKERS = [
  'code-validator',
  'test-writer',
  'rust-implementer',
  'nodejs-implementer',
  'ui-implementer',
  'generic-implementer',
  'generic-product-implementer',
];
const flat = (text) => text.replace(/\s+/g, ' ');
const countOf = (text, needle) => text.split(needle).length - 1;

function listFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

let sandbox;
let distRoot;

before(() => {
  sandbox = mkdtempSync(join(tmpdir(), 'effective-flow-case-order-'));
  const outputRoot = join(sandbox, 'output');
  const result = spawnSync(process.execPath, ['build.mjs'], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      EFFECTIVE_FLOW_BUILD_GIT_HASH: 'case-order-test',
      EFFECTIVE_FLOW_BUILD_OUTPUT_ROOT: outputRoot,
    },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  distRoot = join(outputRoot, 'dist');
});

after(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

test('the owning fragment carries the marker sentence and its limits', () => {
  const text = flat(readFileSync(join(SRC_DIR, 'shared', `${FRAGMENT}.md`), 'utf8'));
  for (const phrase of [
    MARKER,
    'Never stage outside the checkout',
    'do not create a copy, clone or worktree yourself',
    'only rerun',
    'never as passed',
  ]) {
    assert.ok(text.includes(phrase), `fragment must contain ${JSON.stringify(phrase)}`);
  }
});

test('each of the seven validating sources has exactly one lazy pointer with the exact trigger', () => {
  const fence = /```lazy-include\n([^`]*?)```/g;
  for (const name of WORKERS) {
    const source = readFileSync(join(SRC_DIR, 'agents', `${name}.md`), 'utf8');
    const named = [...source.matchAll(fence)].filter(([, body]) =>
      body.split('\n').some((line) => line.trim() === FRAGMENT),
    );
    assert.equal(named.length, 1, `${name} must carry exactly one ${FRAGMENT} lazy-include`);
    assert.ok(
      named[0][1].split('\n').some((line) => line.trim() === `when: ${TRIGGER}`),
      `${name} must carry the exact trigger`,
    );
  }
});

test('no other agent, tool or shared source references the fragment', () => {
  const allowed = new Set([
    ...WORKERS.map((name) => join(SRC_DIR, 'agents', `${name}.md`)),
    join(SRC_DIR, 'shared', `${FRAGMENT}.md`),
  ]);
  const referencing = [
    ...listFiles(join(SRC_DIR, 'agents')),
    ...listFiles(join(SRC_DIR, 'tools')),
    ...listFiles(join(SRC_DIR, 'shared')),
  ]
    .filter((path) => readFileSync(path, 'utf8').includes(FRAGMENT))
    .filter((path) => !allowed.has(path));
  assert.deepEqual(referencing, []);
});

test('the marker sentence appears in no source other than the fragment', () => {
  const owner = join(SRC_DIR, 'shared', `${FRAGMENT}.md`);
  const copies = listFiles(SRC_DIR).filter(
    (path) => path !== owner && flat(readFileSync(path, 'utf8')).includes(MARKER),
  );
  assert.deepEqual(copies, []);
});

test('each of the seven built workers renders the pointer once and the skill ships the fragment', () => {
  const skill = join(distRoot, 'portable/effective-flow');
  for (const worker of WORKERS) {
    const path = join(skill, 'workers', `effective-flow-${worker}.md`);
    assert.equal(
      countOf(readFileSync(path, 'utf8'), POINTER),
      1,
      `${path} must render the pointer exactly once`,
    );
  }
  assert.ok(
    existsSync(join(skill, 'shared', `${FRAGMENT}.md`)),
    'the skill must ship the fragment',
  );
});
