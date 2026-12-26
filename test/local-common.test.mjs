import {
  chmod,
  copyFile,
  lstat,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  readlink,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  COPY_MARKER,
  STAGING_DIR,
  createPortableDistribution,
} from './support/portable-distribution.mjs';

const ROOT_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const MANIFEST = '.effective-flow-agents.manifest';
const MODES = ['copy', 'link'];

function runShell(script, env) {
  return spawnSync('/bin/sh', ['-c', script], {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

function deploy(env) {
  return runShell('. "$ROOT_DIR/local-common.sh"; effective_flow_deploy_from_dist', env);
}

function isolatedEnvironment(root, mode, distRoot) {
  return {
    HOME: join(root, 'home'),
    CLAUDE_HOME: join(root, 'claude'),
    CODEX_HOME: join(root, 'codex'),
    DIST_ROOT: distRoot,
    INSTALL_MODE: mode,
    ROOT_DIR,
  };
}

function layout(env) {
  return {
    claudeSkills: join(env.CLAUDE_HOME, 'skills'),
    codexSkills: join(env.HOME, '.agents/skills'),
    claudeAgents: join(env.CLAUDE_HOME, 'agents'),
    codexAgents: join(env.CODEX_HOME, 'agents'),
  };
}

async function sandboxFor(t, name) {
  const sandbox = await realpath(await mkdtemp(join(tmpdir(), `effective-flow-${name}-`)));
  t.after(() => rm(sandbox, { recursive: true, force: true }));
  return sandbox;
}

async function pathExists(path) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function writeFiles(entries) {
  for (const [path, content] of entries) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
}

// Shadow a command so that it fails when its arguments match a shell pattern.
async function createFailingCommandShim(root, command, pattern) {
  const binDir = join(root, 'bin');
  const commandPath = join(binDir, command);
  await mkdir(binDir, { recursive: true });
  await writeFile(
    commandPath,
    `#!/bin/sh\ncase "$*" in\n  ${pattern}) exit 73 ;;\nesac\nexec /bin/${command} "$@"\n`,
  );
  await chmod(commandPath, 0o755);
  return `${binDir}:${process.env.PATH}`;
}

async function assertInstalled(skillsDir, mode, built) {
  const slot = join(skillsDir, 'effective-flow');
  if (mode === 'link') {
    assert.equal(await readlink(slot), built);
  } else {
    assert.equal((await lstat(slot)).isDirectory(), true, slot);
    assert.equal(
      await readFile(join(slot, COPY_MARKER), 'utf8'),
      `format=1\npath=${join(await realpath(skillsDir), 'effective-flow')}\n`,
    );
    assert.equal((await lstat(join(slot, COPY_MARKER))).isFile(), true);
  }
  assert.equal(await pathExists(join(slot, 'workers/effective-flow-code-validator.md')), true);
  assert.equal(await pathExists(join(skillsDir, STAGING_DIR)), false, 'no staging leftover');
  assert.equal(
    await pathExists(join(built, COPY_MARKER)),
    false,
    'the build output never contains the marker',
  );
}

test('copy and link install the portable skill for both harnesses and clean historical entries', async (t) => {
  const sandbox = await sandboxFor(t, 'local-install');
  const distRoot = join(sandbox, 'dist');
  const built = await createPortableDistribution(distRoot, ROOT_DIR);

  for (const [mode, heading] of [
    ['copy', 'Deployed effective-flow skill to:'],
    ['link', `Linked effective-flow skill to ${built} from:`],
  ]) {
    await t.test(mode, async () => {
      const env = isolatedEnvironment(join(sandbox, mode), mode, distRoot);
      const { claudeSkills, codexSkills, claudeAgents, codexAgents } = layout(env);
      const foreign = [
        join(claudeAgents, 'foreign.md'),
        join(claudeAgents, 'firmographics.md'),
        join(claudeAgents, 'firmo-foreign.md'),
        join(claudeAgents, 'sf-foreign.md'),
        join(claudeAgents, 'effective-flow-neighbor.md'),
        join(claudeAgents, 'effective-flow-code-validator-fast.md'),
        join(claudeAgents, 'effective-flow-test-writer.md/user-file'),
        join(codexAgents, 'foreign.toml'),
        join(codexAgents, 'firmographics.toml'),
        join(codexAgents, 'firmo-foreign.toml'),
        join(codexAgents, 'sf-foreign.toml'),
        join(codexAgents, 'effective-flow-neighbor.toml'),
        join(claudeSkills, 'firmo-foreign/SKILL.md'),
        join(claudeSkills, 'sf-foreign/SKILL.md'),
        join(codexSkills, 'sf-foreign/SKILL.md'),
        join(env.CODEX_HOME, 'skills/sf-foreign/SKILL.md'),
      ];
      const retired = [
        join(claudeSkills, 'firmo/SKILL.md'),
        join(claudeSkills, 'sf-build/SKILL.md'),
        join(codexSkills, 'sf-plan/SKILL.md'),
        join(env.CODEX_HOME, 'skills/sf-review/SKILL.md'),
        join(claudeAgents, 'firmo-code-validator.md'),
        join(claudeAgents, 'sf-code-validator.md'),
        join(claudeAgents, 'effective-flow-marketing-writer.md'),
        join(codexAgents, 'firmo-code-validator.toml'),
        join(codexAgents, 'sf-code-validator.toml'),
        join(codexAgents, 'effective-flow-marketing-writer.toml'),
      ];
      await writeFiles(foreign.map((path) => [path, 'keep']));
      await writeFiles(retired.map((path) => [path, 'retired']));
      const danglingSidecar = join(codexAgents, 'effective-flow-docs-writer.toml');
      await symlink(join(sandbox, 'gone.toml'), danglingSidecar);

      const result = deploy(env);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stderr, '');
      const lines = result.stdout.split('\n');
      assert.equal(lines[0], 'effective-flow 9.8.7 (abc1234)');
      assert.equal(lines[1], heading);
      assert.ok(result.stdout.includes(`Claude Code: ${claudeSkills}/effective-flow\n`));
      assert.ok(result.stdout.includes(`Codex:       ${codexSkills}/effective-flow\n`));

      await assertInstalled(claudeSkills, mode, built);
      await assertInstalled(codexSkills, mode, built);
      for (const path of foreign) {
        assert.equal(await pathExists(path), true, `foreign neighbor should survive: ${path}`);
      }
      for (const path of [...retired, danglingSidecar]) {
        assert.equal(await pathExists(path), false, `retired entry should be removed: ${path}`);
      }
      for (const agents of [claudeAgents, codexAgents]) {
        assert.equal(await pathExists(join(agents, MANIFEST)), false, 'no sidecar manifest');
      }

      const repeated = deploy(env);
      assert.equal(repeated.status, 0, repeated.stderr);
      await assertInstalled(claudeSkills, mode, built);
      await assertInstalled(codexSkills, mode, built);
    });
  }
});

test('copy and link remove exactly the sidecars a valid manifest records', async (t) => {
  const sandbox = await sandboxFor(t, 'local-manifest');
  const distRoot = join(sandbox, 'dist');
  await createPortableDistribution(distRoot, ROOT_DIR);

  for (const mode of MODES) {
    await t.test(mode, async () => {
      const env = isolatedEnvironment(join(sandbox, mode), mode, distRoot);
      const { claudeAgents, codexAgents } = layout(env);
      const recorded = [
        join(claudeAgents, 'effective-flow-alpha-fast.md'),
        join(codexAgents, 'effective-flow-beta-tier-deep.toml'),
      ];
      const preserved = [
        join(claudeAgents, 'foreign.md'),
        join(claudeAgents, 'effective-flow-neighbor-fast.md'),
        // A historical name the manifest does not record belongs to the user.
        join(claudeAgents, 'effective-flow-code-validator.md'),
        join(claudeAgents, 'effective-flow-directory.md/user-file'),
        join(env.CLAUDE_HOME, 'outside.md'),
        join(codexAgents, 'foreign.toml'),
        join(codexAgents, 'effective-flow-code-validator.toml'),
        join(env.CODEX_HOME, 'outside.toml'),
      ];
      await writeFiles([
        ...recorded.map((path) => [path, 'owned']),
        ...preserved.map((path) => [path, 'keep']),
        [
          join(claudeAgents, MANIFEST),
          'effective-flow-alpha-fast.md\neffective-flow-broken.md\n../outside.md\nforeign.md\neffective-flow-directory.md\n',
        ],
        [
          join(codexAgents, MANIFEST),
          'effective-flow-beta-tier-deep.toml\n../outside.toml\nforeign.toml',
        ],
      ]);
      const brokenLink = join(claudeAgents, 'effective-flow-broken.md');
      await symlink(join(sandbox, 'gone.md'), brokenLink);

      const result = deploy(env);
      assert.equal(result.status, 0, result.stderr);
      for (const path of [
        ...recorded,
        brokenLink,
        join(claudeAgents, MANIFEST),
        join(codexAgents, MANIFEST),
      ]) {
        assert.equal(await pathExists(path), false, `owned entry should be removed: ${path}`);
      }
      for (const path of preserved) {
        assert.equal(await pathExists(path), true, `unowned entry should survive: ${path}`);
      }
    });
  }
});

test('copy and link refuse a linked manifest without falling back to historical names', async (t) => {
  const sandbox = await sandboxFor(t, 'local-linked-manifest');
  const distRoot = join(sandbox, 'dist');
  const built = await createPortableDistribution(distRoot, ROOT_DIR);
  const elsewhere = join(sandbox, 'elsewhere.manifest');
  await writeFile(elsewhere, 'effective-flow-alpha.md\neffective-flow-code-validator.md\n');

  for (const mode of MODES) {
    for (const [name, target] of [
      ['existing target', elsewhere],
      ['dangling', join(sandbox, 'missing.manifest')],
    ]) {
      await t.test(`${mode}, ${name}`, async () => {
        const env = isolatedEnvironment(join(sandbox, mode, name), mode, distRoot);
        const { claudeSkills, claudeAgents } = layout(env);
        const agents = [
          'effective-flow-alpha.md',
          'effective-flow-code-validator.md',
          'sf-code-validator.md',
        ].map((file) => join(claudeAgents, file));
        await writeFiles(agents.map((path) => [path, 'keep']));
        const manifest = join(claudeAgents, MANIFEST);
        await symlink(target, manifest);

        const result = deploy(env);
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stderr, /Warning: .*because it is a symbolic link/);
        await assertInstalled(claudeSkills, mode, built);
        assert.equal(await readlink(manifest), target);
        for (const path of agents) assert.equal(await readFile(path, 'utf8'), 'keep');
      });
    }
  }
});

test('copy and link refuse a manifest that is not a readable regular file', async (t) => {
  const sandbox = await sandboxFor(t, 'local-irregular-manifest');
  const distRoot = join(sandbox, 'dist');
  const built = await createPortableDistribution(distRoot, ROOT_DIR);

  for (const mode of MODES) {
    await t.test(mode, async () => {
      const env = isolatedEnvironment(join(sandbox, mode), mode, distRoot);
      const { claudeSkills, claudeAgents } = layout(env);
      const agent = join(claudeAgents, 'effective-flow-code-validator.md');
      await writeFiles([[agent, 'keep']]);
      await mkdir(join(claudeAgents, MANIFEST));

      const result = deploy(env);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stderr, /Warning: .*because it is not a readable regular file/);
      await assertInstalled(claudeSkills, mode, built);
      assert.equal(await readFile(agent, 'utf8'), 'keep');
    });
  }
});

test('copy and link replace every earlier shape of the skill slot', async (t) => {
  const sandbox = await sandboxFor(t, 'local-replace');
  const distRoot = join(sandbox, 'dist');
  const built = await createPortableDistribution(distRoot, ROOT_DIR);

  for (const mode of MODES) {
    await t.test(mode, async () => {
      const env = isolatedEnvironment(join(sandbox, mode), mode, distRoot);
      const { claudeSkills, codexSkills } = layout(env);
      // A native copy, and a link into a native build that a rebuild removed.
      await writeFiles([[join(claudeSkills, 'effective-flow/native-agent-inventory.json'), '{}']]);
      await mkdir(codexSkills, { recursive: true });
      await symlink(join(distRoot, 'codex/effective-flow'), join(codexSkills, 'effective-flow'));

      assert.equal(deploy(env).status, 0);
      await assertInstalled(claudeSkills, mode, built);
      await assertInstalled(codexSkills, mode, built);
      assert.equal(
        await pathExists(join(claudeSkills, 'effective-flow/native-agent-inventory.json')),
        false,
      );

      const other = mode === 'copy' ? 'link' : 'copy';
      const switched = deploy({ ...env, INSTALL_MODE: other });
      assert.equal(switched.status, 0, switched.stderr);
      await assertInstalled(claudeSkills, other, built);
      await assertInstalled(codexSkills, other, built);
    });
  }
});

test('copy and link preserve parent skill-directory symlinks, also a shared one', async (t) => {
  const sandbox = await sandboxFor(t, 'parent-links');
  const distRoot = join(sandbox, 'dist');
  const built = await createPortableDistribution(distRoot, ROOT_DIR);

  for (const mode of MODES) {
    for (const shared of [false, true]) {
      await t.test(`${mode}, ${shared ? 'shared' : 'separate'}`, async () => {
        const root = join(sandbox, `${mode}-${shared}`);
        const env = isolatedEnvironment(root, mode, distRoot);
        const { claudeSkills, codexSkills } = layout(env);
        const externalClaude = join(root, 'external-claude');
        const externalCodex = shared ? externalClaude : join(root, 'external-codex');
        await mkdir(externalClaude, { recursive: true });
        await mkdir(externalCodex, { recursive: true });
        await mkdir(dirname(claudeSkills), { recursive: true });
        await mkdir(dirname(codexSkills), { recursive: true });
        await symlink(externalClaude, claudeSkills);
        await symlink(externalCodex, codexSkills);

        const result = deploy(env);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(await readlink(claudeSkills), externalClaude);
        assert.equal(await readlink(codexSkills), externalCodex);
        await assertInstalled(claudeSkills, mode, built);
        await assertInstalled(codexSkills, mode, built);
      });
    }
  }
});

// Seed a complete earlier installation for both harnesses and prove it unchanged.
async function seedPrevious(env) {
  const { claudeSkills, codexSkills, claudeAgents } = layout(env);
  const paths = [
    join(claudeSkills, 'effective-flow/sentinel'),
    join(codexSkills, 'effective-flow/sentinel'),
    join(claudeAgents, 'effective-flow-code-validator.md'),
  ];
  await writeFiles(paths.map((path) => [path, 'untouched']));
  return async () => {
    for (const path of paths) assert.equal(await readFile(path, 'utf8'), 'untouched', path);
    for (const skills of [claudeSkills, codexSkills]) {
      assert.deepEqual(await readdir(skills), ['effective-flow'], 'no staging leftover');
      assert.deepEqual(await readdir(join(skills, 'effective-flow')), ['sentinel']);
    }
  };
}

test('an incomplete build leaves the previous installation untouched', async (t) => {
  const sandbox = await sandboxFor(t, 'incomplete-build');
  const cases = [
    ['missing build', (skill) => rm(skill, { recursive: true }), /Portable skill not found/],
    ['missing router', (skill) => rm(join(skill, 'SKILL.md')), /does not declare effective-flow/],
    [
      'other skill name',
      (skill) => writeFile(join(skill, 'SKILL.md'), '---\nname: other\n---\n'),
      /does not declare effective-flow/,
    ],
    [
      'missing tool',
      (skill) => rm(join(skill, 'tools/build.md')),
      /incomplete, missing: .*tools\/build\.md/,
    ],
    [
      'empty worker',
      (skill) => writeFile(join(skill, 'workers/effective-flow-code-validator.md'), ''),
      /incomplete, missing: .*workers\/effective-flow-code-validator\.md/,
    ],
    [
      'missing scripts',
      (skill) => rm(join(skill, 'scripts'), { recursive: true }),
      /shared\/ or scripts\/ is empty/,
    ],
    [
      'marker in the build output',
      (skill) => writeFile(join(skill, COPY_MARKER), ''),
      /must not contain the local copy marker/,
    ],
  ];

  for (const mode of MODES) {
    for (const [name, mutate, error] of cases) {
      await t.test(`${mode}, ${name}`, async () => {
        const root = join(sandbox, mode, name);
        const distRoot = join(root, 'dist');
        await mutate(await createPortableDistribution(distRoot, ROOT_DIR));
        const env = isolatedEnvironment(root, mode, distRoot);
        const assertPrevious = await seedPrevious(env);

        const result = deploy(env);
        assert.notEqual(result.status, 0, result.stdout);
        assert.match(result.stderr, error);
        await assertPrevious();
      });
    }
  }
});

test('a failed copy, link or swap keeps the previous installation, and a rerun completes', async (t) => {
  const sandbox = await sandboxFor(t, 'failed-install');
  const distRoot = join(sandbox, 'dist');
  const built = await createPortableDistribution(distRoot, ROOT_DIR);

  for (const [name, mode, command, pattern] of [
    ['copy fails for Claude Code', 'copy', 'cp', '*/claude/skills/*'],
    ['copy fails for Codex', 'copy', 'cp', '*/.agents/skills/*'],
    ['link fails for Claude Code', 'link', 'ln', '*/claude/skills/*'],
    ['link fails for Codex', 'link', 'ln', '*/.agents/skills/*'],
    ['copy: moving the previous one aside fails', 'copy', 'mv', '*/previous'],
    ['link: moving the previous one aside fails', 'link', 'mv', '*/previous'],
    ['copy: moving the new one into place fails', 'copy', 'mv', '*/new\\ *'],
    ['link: moving the new one into place fails', 'link', 'mv', '*/new\\ *'],
    // Claude Code is swapped first, so these prove that its slot is taken back.
    ['copy: only the Codex swap fails', 'copy', 'mv', '*/.agents/skills/*/new\\ *'],
    ['link: only the Codex swap fails', 'link', 'mv', '*/.agents/skills/*/new\\ *'],
  ]) {
    await t.test(name, async () => {
      const root = join(sandbox, name.replaceAll(/[^a-z]+/gi, '-'));
      const env = isolatedEnvironment(root, mode, distRoot);
      const { claudeSkills, codexSkills } = layout(env);
      const assertPrevious = await seedPrevious(env);

      const failed = deploy({
        ...env,
        PATH: await createFailingCommandShim(root, command, pattern),
      });
      assert.notEqual(failed.status, 0, failed.stdout);
      assert.match(failed.stderr, /Could not install effective-flow into/);
      await assertPrevious();

      const rerun = deploy(env);
      assert.equal(rerun.status, 0, rerun.stderr);
      await assertInstalled(claudeSkills, mode, built);
      await assertInstalled(codexSkills, mode, built);
    });
  }
});

test('a failed Codex swap on a fresh system leaves neither harness installed', async (t) => {
  const sandbox = await sandboxFor(t, 'failed-fresh');
  const distRoot = join(sandbox, 'dist');
  await createPortableDistribution(distRoot, ROOT_DIR);

  for (const mode of MODES) {
    await t.test(mode, async () => {
      const root = join(sandbox, mode);
      const env = isolatedEnvironment(root, mode, distRoot);
      const { claudeSkills, codexSkills } = layout(env);
      const failed = deploy({
        ...env,
        PATH: await createFailingCommandShim(root, 'mv', '*/.agents/skills/*/new\\ *'),
      });
      assert.notEqual(failed.status, 0, failed.stdout);
      assert.deepEqual(await readdir(claudeSkills), []);
      assert.deepEqual(await readdir(codexSkills), []);
    });
  }
});

test('a rollback that fails names the state of each skills directory', async (t) => {
  const sandbox = await sandboxFor(t, 'failed-rollback');
  const distRoot = join(sandbox, 'dist');
  const built = await createPortableDistribution(distRoot, ROOT_DIR);

  for (const mode of MODES) {
    await t.test(mode, async () => {
      const root = join(sandbox, mode);
      const env = isolatedEnvironment(root, mode, distRoot);
      const { claudeSkills, codexSkills } = layout(env);
      await seedPrevious(env);
      const failed = deploy({
        ...env,
        PATH: await createFailingCommandShim(
          root,
          'mv',
          '*/.agents/skills/*/new\\ * | */claude/skills/effective-flow\\ */new',
        ),
      });
      assert.notEqual(failed.status, 0, failed.stdout);
      assert.ok(
        failed.stderr.includes(`${claudeSkills}/effective-flow: the new installation is in place`),
        failed.stderr,
      );
      assert.ok(
        failed.stderr.includes(`${codexSkills}/effective-flow: the previous state was kept`),
        failed.stderr,
      );
      await assertInstalled(claudeSkills, mode, built);
      assert.deepEqual(await readdir(join(codexSkills, 'effective-flow')), ['sentinel']);
      assert.deepEqual(await readdir(codexSkills), ['effective-flow']);
    });
  }
});

test('a rerun clears or restores what an interrupted installation left behind', async (t) => {
  const sandbox = await sandboxFor(t, 'interrupted-install');
  const distRoot = join(sandbox, 'dist');
  const built = await createPortableDistribution(distRoot, ROOT_DIR);

  for (const mode of MODES) {
    await t.test(`${mode}, interrupted before the swap`, async () => {
      const env = isolatedEnvironment(join(sandbox, mode, 'staged'), mode, distRoot);
      const { claudeSkills, codexSkills } = layout(env);
      await writeFiles([[join(claudeSkills, STAGING_DIR, 'new/SKILL.md'), 'partial']]);

      const result = deploy(env);
      assert.equal(result.status, 0, result.stderr);
      await assertInstalled(claudeSkills, mode, built);
      await assertInstalled(codexSkills, mode, built);
    });

    await t.test(`${mode}, interrupted inside the swap, then a failing run`, async () => {
      const root = join(sandbox, mode, 'swapping');
      const env = isolatedEnvironment(root, mode, distRoot);
      const { claudeSkills } = layout(env);
      await writeFiles([[join(claudeSkills, STAGING_DIR, 'previous/sentinel'), 'previous']]);

      const command = mode === 'copy' ? 'cp' : 'ln';
      const failed = deploy({ ...env, PATH: await createFailingCommandShim(root, command, '*') });
      assert.notEqual(failed.status, 0);
      assert.equal(
        await readFile(join(claudeSkills, 'effective-flow/sentinel'), 'utf8'),
        'previous',
      );
      assert.equal(await pathExists(join(claudeSkills, STAGING_DIR)), false);
    });

    await t.test(`${mode}, a linked staging path is removed without following it`, async () => {
      const root = join(sandbox, mode, 'linked');
      const env = isolatedEnvironment(root, mode, distRoot);
      const { claudeSkills } = layout(env);
      const foreign = join(root, 'foreign/previous/file');
      await writeFiles([[foreign, 'keep']]);
      await mkdir(claudeSkills, { recursive: true });
      await symlink(join(root, 'foreign'), join(claudeSkills, STAGING_DIR));

      const result = deploy(env);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(await readFile(foreign, 'utf8'), 'keep');
      await assertInstalled(claudeSkills, mode, built);
    });
  }
});

test('both entry scripts build the checkout and install it, and stop on a failed build', async (t) => {
  const sandbox = await sandboxFor(t, 'entry-scripts');

  for (const [mode, script, args] of [
    ['copy', 'install-skill.sh', ['local']],
    ['link', 'local-link.sh', []],
  ]) {
    await t.test(mode, async () => {
      const root = join(sandbox, mode);
      const checkout = join(root, 'checkout with space');
      await writeFiles([
        [join(checkout, 'src/tools/run.md'), '# Run\n'],
        [join(checkout, 'src/agents/code-validator.md'), '# Worker\n'],
        [join(checkout, 'build.mjs'), 'process.exit(Number(process.env.BUILD_EXIT ?? 0));\n'],
      ]);
      for (const file of [script, 'local-common.sh']) {
        await copyFile(join(ROOT_DIR, file), join(checkout, file));
      }
      const built = await createPortableDistribution(join(checkout, 'dist'), checkout);
      const { HOME, CLAUDE_HOME, CODEX_HOME } = isolatedEnvironment(root, mode, '');
      const env = { HOME, CLAUDE_HOME, CODEX_HOME };
      const { claudeSkills, codexSkills } = layout(env);
      const run = (extra = {}) =>
        spawnSync('/bin/sh', [join(checkout, script), ...args], {
          encoding: 'utf8',
          env: { ...process.env, ...env, ...extra },
        });

      const assertPrevious = await seedPrevious(env);
      assert.notEqual(run({ BUILD_EXIT: '1' }).status, 0);
      await assertPrevious();

      const result = run();
      assert.equal(result.status, 0, result.stderr);
      await assertInstalled(claudeSkills, mode, built);
      await assertInstalled(codexSkills, mode, built);
    });
  }
});

test('missing and malformed routers remain non-fatal for standalone reports', async (t) => {
  const sandbox = await sandboxFor(t, 'report-invalid');
  const malformedDist = join(sandbox, 'malformed-dist');
  await writeFiles([
    [
      join(malformedDist, 'portable/effective-flow/SKILL.md'),
      '# Effective Flow\n\nNo canonical version marker.\n',
    ],
  ]);

  for (const [name, distRoot] of [
    ['missing', join(sandbox, 'missing-dist')],
    ['malformed', malformedDist],
  ]) {
    await t.test(name, () => {
      const result = runShell(`. "$ROOT_DIR/local-common.sh"; effective_flow_report`, {
        ...isolatedEnvironment(join(sandbox, name), 'copy', distRoot),
      });

      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout.split('\n')[0], 'Deployed effective-flow skill to:');
      assert.doesNotMatch(result.stdout, /^effective-flow /m);
    });
  }
});
