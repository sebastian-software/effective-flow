import { fixtureGitClient } from './fixture-git-relay.mjs';

const [gitPath, project, ...argv] = process.argv.slice(2);
process.exitCode = await fixtureGitClient({ argv, gitPath, project });
