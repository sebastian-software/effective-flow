import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { builtSkillIdentity, instrumentIdentity } from '../../_scaffold/build-identity.mjs';
import { digest } from './transcript.mjs';
const SCENARIO = 'approved-single-module';
const walk = (root, prefix = '') =>
  readdirSync(root, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(resolve(root, e.name), prefix + e.name + '/') : [prefix + e.name],
  );
// The archived identity shape for the older baseline build. Its load set comes from the built tree
// itself, because the candidate's seeds name files the baseline commit never had.
export function baselineBuildIdentity(suite, portableRoot) {
  const seeds = walk(portableRoot)
    .filter((p) => p.endsWith('.md') || p.startsWith('scripts/'))
    .filter((p) => !p.startsWith('scripts/remote-tracker'));
  const skill = builtSkillIdentity(portableRoot, seeds),
    instrument = instrumentIdentity(suite),
    // The same two files, keys and digest as the candidate's `scenarioBuildIdentity`.
    scenario_inputs = instrumentIdentity({
      instrumentFiles: [
        resolve(suite.root, 'fixtures', SCENARIO + '.json'),
        resolve(suite.root, 'scenarios', SCENARIO + '.md'),
      ],
    });
  return {
    scenario: SCENARIO,
    digest: digest([skill.digest, instrument.digest, scenario_inputs.digest].join('\n')),
    skill,
    instrument,
    scenario_inputs,
  };
}
