// The router SKILL.md of every target carries the repository the skill's source lives in, as
// frontmatter `metadata.source-repository`. `capture` reads that entry from the installed skill
// roots to map a skill named as a finding's owner to the repository that takes the issue, so the
// shipped value must equal the one source of truth, the root `package.json` `repository`, and a
// value that is unusable as an issue target must stop the build.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { extractFrontmatter } from '../build-lib.mjs';
import { copyRepository } from './support/repository-copy.mjs';

const ROOT_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const TARGETS = [
  ['claude', 'claude/effective-flow'],
  ['codex', 'codex/effective-flow'],
  ['portable', 'portable/effective-flow'],
];
let sandbox;
let checkout;
let distRoot;
let packageText;

function runBuild(destination) {
  return spawnSync(process.execPath, ['build.mjs'], {
    cwd: checkout,
    env: {
      ...process.env,
      EFFECTIVE_FLOW_BUILD_GIT_HASH: 'source-repository-test',
      EFFECTIVE_FLOW_BUILD_OUTPUT_ROOT: destination,
    },
    encoding: 'utf8',
  });
}

function withRepository(value, { omit = false } = {}) {
  const manifest = JSON.parse(packageText);
  if (omit) delete manifest.repository;
  else manifest.repository = value;
  writeFileSync(join(checkout, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

before(() => {
  sandbox = mkdtempSync(join(tmpdir(), 'effective-flow-source-repository-'));
  checkout = join(sandbox, 'checkout');
  copyRepository(ROOT_DIR, checkout);
  packageText = readFileSync(join(checkout, 'package.json'), 'utf8');
  const outputRoot = join(sandbox, 'output');
  const result = runBuild(outputRoot);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  distRoot = join(outputRoot, 'dist');
});

after(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

// Invariant: every shipped router skill states the repository of `package.json`, the single
// source of truth, as `metadata.source-repository`, whichever harness it is built for.
test('every target router SKILL.md carries package.json repository as metadata.source-repository', () => {
  const { repository } = JSON.parse(readFileSync(join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.match(repository, /^https:\/\/[^/]+\/[^/]+\/[^/]+$/);
  for (const [target, path] of TARGETS) {
    const frontmatter = extractFrontmatter(readFileSync(join(distRoot, path, 'SKILL.md'), 'utf8'));
    assert.ok(frontmatter, `${target}: SKILL.md frontmatter`);
    assert.match(
      frontmatter,
      /^metadata:\n {2}source-repository: "([^"\n]+)"$/m,
      `${target}: metadata block`,
    );
    assert.equal(
      frontmatter.match(/^ {2}source-repository: "([^"\n]+)"$/m)[1],
      repository,
      `${target}: source-repository`,
    );
    // The entry is a nested key of the frontmatter, never a top-level field beside `name`.
    assert.doesNotMatch(frontmatter, /^source-repository:/m, target);
  }
});

// Invariant: only the plain canonical form is shipped (an https URL of exactly host, owner and
// repository), so the value is usable verbatim as an issue target; any other value, or none, stops
// the build before it writes output.
test('the build refuses a package.json repository that is missing or not a plain repository URL', () => {
  const refused = [
    ['absent', undefined, { omit: true }],
    ['an object', { type: 'git', url: 'https://github.com/sebastian-software/effective-flow' }],
    ['an empty string', ''],
    ['a git suffix', 'https://github.com/sebastian-software/effective-flow.git'],
    ['a ssh remote', 'git@github.com:sebastian-software/effective-flow'],
    ['a git+https URL', 'git+https://github.com/sebastian-software/effective-flow.git'],
    ['a shorthand', 'sebastian-software/effective-flow'],
    ['an http URL', 'http://github.com/sebastian-software/effective-flow'],
    ['an extra path segment', 'https://github.com/sebastian-software/effective-flow/tree/develop'],
    ['no repository segment', 'https://github.com/sebastian-software'],
    ['userinfo', 'https://token@github.com/sebastian-software/effective-flow'],
    ['a query', 'https://github.com/sebastian-software/effective-flow?x=1'],
    ['a fragment', 'https://github.com/sebastian-software/effective-flow#readme'],
    ['a quote', 'https://github.com/sebastian-software/effective-flow"'],
    ['a trailing slash', 'https://github.com/sebastian-software/effective-flow/'],
    ['a bare host', 'https://localhost/sebastian-software/effective-flow'],
  ];
  try {
    for (const [name, value, options] of refused) {
      withRepository(value, options);
      const destination = join(sandbox, `refused-${name.replace(/\W+/g, '-')}`);
      const result = runBuild(destination);
      assert.notEqual(result.status, 0, `${name} must stop the build`);
      assert.match(result.stderr, /package\.json "repository" must be a plain https/, name);
    }
    // A Forgejo host and a dotted repository name are plain canonical forms as well.
    for (const value of [
      'https://code.example.test/team/tool',
      'https://github.com/Some-Owner/repo.name',
    ]) {
      withRepository(value);
      const destination = join(sandbox, `accepted-${value.length}`);
      const result = runBuild(destination);
      assert.equal(result.status, 0, `${value}: ${result.stdout}\n${result.stderr}`);
      const frontmatter = extractFrontmatter(
        readFileSync(join(destination, 'dist', 'claude', 'effective-flow', 'SKILL.md'), 'utf8'),
      );
      assert.ok(frontmatter.includes(`  source-repository: "${value}"`), value);
    }
  } finally {
    writeFileSync(join(checkout, 'package.json'), packageText);
  }
});
