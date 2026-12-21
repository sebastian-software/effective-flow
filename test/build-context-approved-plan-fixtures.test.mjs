import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { SCENARIOS } from '../evals/build-context/scenario-registry.mjs';
import { classifyPlanText, planSectionsByMeaning } from '../src/scripts/plan-lint-core.mjs';
import { extractCitedTokens } from '../src/scripts/plan-publication-core.mjs';

const fixtures = new URL('../evals/build-context/fixtures/', import.meta.url);
const acceptanceTest = 'test/acceptance.test.mjs';
const focusedTest = 'test/labels.test.mjs';
// Freeze the seeded oracle independently of the fixture plans and their proposed changes.
const acceptanceDigests = {
  standard: '93841c399ebd890351e185ad3bbcc54ee0c403322b2b6b918ee18ab20794bb90',
  correction: 'd26b6c72be4436a2af7f83f3b7e6d1db9fd3355e55e46110f264ed018aa85010',
};

function sectionBody(plan, meaning) {
  const sections = planSectionsByMeaning(plan, meaning);
  assert.equal(sections.length, 1, `expected one ${meaning} section`);
  return sections[0].body;
}

test('every build-context fixture has a registered scenario for approved-plan checks', () => {
  const jsonFiles = readdirSync(fixtures).filter((file) => file.endsWith('.json'));
  assert.deepEqual(jsonFiles.sort(), SCENARIOS.map((scenario) => `${scenario}.json`).sort());
});

for (const scenario of SCENARIOS) {
  test(`${scenario} has an approved plan with bounded writes and executable validation`, () => {
    const { artifacts } = JSON.parse(readFileSync(new URL(`${scenario}.json`, fixtures), 'utf8'));
    const plan = artifacts['docs/plan/feature.md'];
    const { status, reviewResult, openPoints, acceptanceCriteria } = classifyPlanText(plan);
    assert.equal(status, 'open');
    assert.equal(reviewResult, 'approved');
    assert.equal(openPoints, 0);
    assert.equal(acceptanceCriteria, 'present');

    const { tableFound, table } = extractCitedTokens(plan);
    assert.ok(tableFound, 'expected an affected-files table');
    const writablePaths = table.map(({ raw, kind, path, directory }) => {
      assert.ok(kind === 'literal' && !directory, `expected a concrete file path: ${raw}`);
      return path;
    });
    const sourcePaths = Object.keys(artifacts).filter((file) => file.startsWith('src/'));
    assert.deepEqual(writablePaths.sort(), [...sourcePaths, 'README.md', focusedTest].sort());
    const affectedFiles = sectionBody(plan, 'Affected files');
    assert.ok(
      affectedFiles.some(
        (line) => line.includes(`\`${acceptanceTest}\``) && /\bread-only\b/.test(line),
      ),
    );

    const oracleDigest = createHash('sha256').update(artifacts[acceptanceTest]).digest('hex');
    assert.equal(
      oracleDigest,
      scenario === 'review-correction' ? acceptanceDigests.correction : acceptanceDigests.standard,
    );

    const validation = sectionBody(plan, 'Validation plan');
    const commands = validation.flatMap((line) =>
      [...line.matchAll(/`((?:npm|node) [^`]+)`/g)].map((match) => match[1]),
    );
    const { scripts } = JSON.parse(artifacts['package.json']);
    assert.deepEqual(
      commands.sort(),
      ['npm run agent:check', 'npm test', `node --test ${acceptanceTest}`].sort(),
    );
    assert.equal(scripts.test, 'node --test');
    const syntaxTarget = /^node --check (\S+)$/.exec(scripts['agent:check']);
    assert.ok(syntaxTarget, 'agent:check must check the syntax of a seeded module');
    assert.ok(sourcePaths.includes(syntaxTarget[1]));
  });
}
