import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const COPY_MARKER = '.effective-flow-local-copy';
export const STAGING_DIR = '.effective-flow.staging';

const ROUTER = `---
name: effective-flow
description: "Effective Flow — software engineering workflows as tools."
---

# Effective Flow

Effective Flow (version 9.8.7 (abc1234)).
`;

// A stand-in for the portable build of the checkout at `sourceRoot`: every tool and
// worker source has its built counterpart, as the installers' completeness check requires.
export async function createPortableDistribution(distRoot, sourceRoot) {
  const skill = join(distRoot, 'portable/effective-flow');
  await Promise.all(
    ['tools', 'shared', 'scripts', 'workers'].map((directory) =>
      mkdir(join(skill, directory), { recursive: true }),
    ),
  );
  const [tools, agents] = await Promise.all(
    ['tools', 'agents'].map(async (directory) =>
      (await readdir(join(sourceRoot, 'src', directory))).filter((name) => name.endsWith('.md')),
    ),
  );
  await Promise.all([
    writeFile(join(skill, 'SKILL.md'), ROUTER),
    writeFile(join(skill, 'shared/rules.md'), '# Rules\n'),
    writeFile(join(skill, 'scripts/helper.mjs'), 'export {};\n'),
    ...tools.map((name) => writeFile(join(skill, 'tools', name), `# ${name}\n`)),
    ...agents.map((name) =>
      writeFile(join(skill, 'workers', `effective-flow-${name}`), `# ${name}\n`),
    ),
  ]);
  return skill;
}
