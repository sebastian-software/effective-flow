// Invariant: every worker that can change files through the harness's edit or write tools reads and
// edits through those tools instead of shell rewrites, which hide diffs from the host, bypass its
// stale-file check and skip edit hooks. The rule reaches a leaf only through its own built contract,
// so every worker whose `claude.tools` has `Edit` or `Write` carries the eager `worker-edit-path`
// include at one fixed position, and no other agent, tool or shared fragment does.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { collectIncludeNames, extractFrontmatter, getNestedArray } from '../build-lib.mjs';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const SOURCE_DIR = join(ROOT_DIR, 'src');
const AGENTS_DIR = join(SOURCE_DIR, 'agents');
const FRAGMENT_NAME = 'worker-edit-path';

// Exact size of the Edit/Write roster: the five implementers, the test, docs, e2e and marketing
// writers, the code documenter and the merge-conflict resolver. Update it deliberately when an
// agent gains or loses `Edit` or `Write`.
const EDIT_WRITE_COUNT = 11;

const fragment = readFileSync(join(SOURCE_DIR, 'shared', `${FRAGMENT_NAME}.md`), 'utf8');
const flat = (text) => text.replace(/\s+/g, ' ');

function readAgents() {
  const files = readdirSync(AGENTS_DIR).filter((name) => name.endsWith('.md'));
  assert.ok(files.length > 0, 'expected at least one agent source under src/agents/');
  return files.map((file) => {
    const name = file.replace(/\.md$/, '');
    const body = readFileSync(join(AGENTS_DIR, file), 'utf8');
    const frontmatter = extractFrontmatter(body);
    const context = `src/agents/${file}`;
    assert.notEqual(frontmatter, '', `${context} must have a YAML frontmatter block`);
    const rawTools = getNestedArray(frontmatter, 'claude', 'tools', { context });
    assert.notEqual(rawTools, '', `${context} must declare a claude.tools array`);
    const tools = rawTools.split(',').map((tool) => tool.replace(/\(.*$/, '').trim());
    // Eager includes in source order, so the position check sees the real neighbours.
    const order = [...body.matchAll(/```include\n([^\n]+)\n```/g)].map(([, include]) =>
      include.trim(),
    );
    return { name, body, editing: tools.includes('Edit') || tools.includes('Write'), order };
  });
}

const agents = readAgents();
const editing = agents.filter((agent) => agent.editing);

test('the Edit/Write worker roster has the exact expected size', () => {
  assert.equal(
    editing.length,
    EDIT_WRITE_COUNT,
    `agents whose claude.tools has Edit or Write are ${editing.map((agent) => agent.name).join(', ')}; ` +
      'if this change is intended, update EDIT_WRITE_COUNT deliberately',
  );
});

test('every Edit/Write worker includes worker-edit-path eagerly at the fixed position', () => {
  for (const agent of editing) {
    const { eager, lazy } = collectIncludeNames(agent.body);
    assert.ok(eager.has(FRAGMENT_NAME), `${agent.name} must include ${FRAGMENT_NAME} eagerly`);
    assert.ok(!lazy.has(FRAGMENT_NAME), `${agent.name} must not defer ${FRAGMENT_NAME}`);
    assert.equal(
      agent.order.filter((include) => include === FRAGMENT_NAME).length,
      1,
      `${agent.name} includes ${FRAGMENT_NAME} once`,
    );
    // Directly after `worker-git-history` where the worker has it, otherwise directly after the
    // delegation mandate (the merge-conflict resolver, before `skill-discovery`).
    const anchor = agent.order.includes('worker-git-history')
      ? 'worker-git-history'
      : 'delegation-mandate';
    const index = agent.order.indexOf(FRAGMENT_NAME);
    assert.equal(
      agent.order[index - 1],
      anchor,
      `${agent.name}: ${FRAGMENT_NAME} must directly follow ${anchor}`,
    );
  }
  const resolver = editing.find((agent) => agent.name === 'merge-conflict-resolver');
  assert.ok(resolver, 'the merge-conflict resolver is an Edit/Write worker');
  const at = resolver.order.indexOf(FRAGMENT_NAME);
  assert.deepEqual(resolver.order.slice(at - 1, at + 2), [
    'delegation-mandate',
    FRAGMENT_NAME,
    'skill-discovery',
  ]);
});

test('no agent without Edit or Write, no tool and no shared fragment includes worker-edit-path', () => {
  for (const agent of agents.filter((candidate) => !candidate.editing)) {
    assert.ok(!agent.body.includes(FRAGMENT_NAME), `${agent.name} must not reference the fragment`);
  }
  for (const directory of ['tools', 'shared']) {
    for (const file of readdirSync(join(SOURCE_DIR, directory)).filter((name) =>
      name.endsWith('.md'),
    )) {
      const body = readFileSync(join(SOURCE_DIR, directory, file), 'utf8');
      const { eager, lazy } = collectIncludeNames(body);
      assert.ok(
        !eager.has(FRAGMENT_NAME) && !lazy.has(FRAGMENT_NAME),
        `src/${directory}/${file} must not include ${FRAGMENT_NAME}`,
      );
    }
  }
  assert.ok(!readFileSync(join(SOURCE_DIR, 'SKILL.md'), 'utf8').includes(FRAGMENT_NAME));
});

test('the worker-edit-path fragment keeps the edit rule and each of its bounded exceptions', () => {
  const text = flat(fragment);
  for (const [label, pattern] of [
    [
      'range reads through the file-read tool',
      /Where the harness offers a file-read tool, read with it, and read only the needed range of a large file/,
    ],
    [
      'edits through the edit and write tools, never the shell',
      /Change and create files inside the execution root with the harness's edit and write tools .*never through shell redirection, `sed -i` or a script\./,
    ],
    [
      'host or tool-server guidance does not lift the rule',
      /This applies even when host or tool-server guidance permits shell or script edits\./,
    ],
    [
      'bulk exception: asserted replacements',
      /scripted mechanical change across many files: each replacement is asserted as unique or counted/,
    ],
    [
      'bulk exception: execution root only',
      /the script changes only files inside the execution root/,
    ],
    [
      'bulk exception: declared in the result',
      /your result names the script's purpose and the touched files/,
    ],
    [
      'project-command output is no edit',
      /Formatter, build or code-generator output is project-command output, not an edit\./,
    ],
    [
      'version-control file operations are no edit',
      /Deleting, renaming and staging through version control \(`git rm`, `git mv`, `git add`\) inside the execution root is a file operation, not an edit\./,
    ],
    [
      'private temporary directory exception',
      /a newly created private directory, removed before `DONE` or `ABORT`\./,
    ],
    [
      'private directory location: session scratchpad, else host temporary directory',
      /Where the harness names a session scratchpad, create it inside that scratchpad, otherwise in the host's temporary directory \(for example `mktemp -d`\); remove only the private directory you created, never the shared scratchpad\./,
    ],
    [
      'any other direct write outside the roots violates the limits',
      /Any other direct write outside the execution and runtime-state roots violates those limits\./,
    ],
    [
      'project-command writes fall under command authority',
      /Writes by project commands you run .* fall under the handoff's command authority, not under this rule\./,
    ],
  ]) {
    assert.match(text, pattern, `fragment must keep: ${label}`);
  }
});
