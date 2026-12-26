import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { extractFrontmatter, findProviderModelNames, readContextBudget } from '../build-lib.mjs';
import { builtSkillIdentity } from '../evals/_scaffold/build-identity.mjs';
import { PILOT_MEASUREMENT_QUALITY_MAPPING_IDENTITY } from '../src/scripts/pilot-measurement-protocol.mjs';
import {
  AGENT_PROFILE_MAPPINGS,
  MODEL_TIER_MAPPINGS,
  PANEL_MODEL_ALLOWLIST,
} from './support/profile-config.mjs';
import { copyRepository } from './support/repository-copy.mjs';
import {
  BLANKET_COMMAND_BAN,
  WORKER_CAPABILITIES,
  requiredLimitStatement,
} from './support/worker-capabilities.mjs';

const ROOT_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const PROVIDER_MODEL_NAMES = [
  ...new Set(
    [...Object.values(MODEL_TIER_MAPPINGS), ...Object.values(AGENT_PROFILE_MAPPINGS)].flatMap(
      ({ claude, codex }) => [claude.model, codex.model],
    ),
  ),
];
const FAST_WORKERS = [
  'effective-flow-generic-implementer-fast',
  'effective-flow-generic-product-implementer-fast',
  'effective-flow-nodejs-implementer-fast',
  'effective-flow-rust-implementer-fast',
  'effective-flow-ui-implementer-fast',
];

let sandbox;
let outputRoot;
let distRoot;

function runBuild(cwd, destination) {
  return spawnSync(process.execPath, ['build.mjs'], {
    cwd,
    env: {
      ...process.env,
      EFFECTIVE_FLOW_BUILD_GIT_HASH: 'profile-rendering-test',
      EFFECTIVE_FLOW_BUILD_OUTPUT_ROOT: destination,
    },
    encoding: 'utf8',
  });
}

function sourceAgentNames() {
  return readdirSync(join(ROOT_DIR, 'src/agents'))
    .filter((name) => name.endsWith('.md'))
    .map((name) => `effective-flow-${name.slice(0, -3)}`)
    .sort();
}

function replaceOnce(path, beforeText, afterText) {
  const source = readFileSync(path, 'utf8');
  const occurrences = source.split(beforeText).length - 1;
  assert.equal(occurrences, 1, `mutation anchor must occur once in ${path}`);
  writeFileSync(path, source.replace(beforeText, afterText));
}

// Raise the copied tool's own `contextBudget` frontmatter line (#99), by ten lines unless a probe
// needs more room.
function raiseBudget(checkout, tool, lines = 10) {
  const path = join(checkout, 'src/tools', `${tool}.md`);
  const source = readFileSync(path, 'utf8');
  const budget = readContextBudget(extractFrontmatter(source), { context: path });
  assert.ok(budget, `src/tools/${tool}.md must declare a contextBudget frontmatter line`);
  replaceOnce(
    path,
    `\ncontextBudget: ${budget}\n---\n`,
    `\ncontextBudget: ${budget + lines}\n---\n`,
  );
}

// Each mutated case removes its own checkout copy and output when it ends, pass or fail, so the
// suite's temporary-directory peak stays at a few concurrent copies instead of every case's copy
// until the after() hook.
function withCaseRoot(name, run) {
  const caseRoot = join(sandbox, name);
  try {
    return run(caseRoot);
  } finally {
    rmSync(caseRoot, { recursive: true, force: true });
  }
}

function assertMutatedBuildFails(name, mutate, expected) {
  withCaseRoot(`invalid-${name}`, (caseRoot) => {
    const checkout = join(caseRoot, 'checkout');
    const destination = join(caseRoot, 'output');
    copyRepository(ROOT_DIR, checkout);
    mutate(checkout);
    const result = runBuild(checkout, destination);
    assert.notEqual(result.status, 0, `${name}: build unexpectedly succeeded`);
    assert.match(`${result.stdout}\n${result.stderr}`, expected, name);
    assert.equal(
      existsSync(join(destination, 'dist')),
      false,
      `${name}: output swapped on failure`,
    );
  });
}

function assertMutatedBuildSucceeds(name, mutate) {
  withCaseRoot(`valid-${name}`, (caseRoot) => {
    const checkout = join(caseRoot, 'checkout');
    const destination = join(caseRoot, 'output');
    copyRepository(ROOT_DIR, checkout);
    mutate(checkout);
    const result = runBuild(checkout, destination);
    assert.equal(result.status, 0, `${name}: ${result.stdout}\n${result.stderr}`);
    assert.equal(existsSync(join(destination, 'dist')), true, `${name}: output was not swapped`);
  });
}

before(() => {
  sandbox = mkdtempSync(join(tmpdir(), 'effective-flow-profile-rendering-'));
  outputRoot = join(sandbox, 'output');
  const result = runBuild(ROOT_DIR, outputRoot);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  distRoot = join(outputRoot, 'dist');
});

after(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

// Invariant: the build renders exactly one target, and the atomic swap replaces the whole dist/, so a
// native target left there by an earlier version of the build does not survive.
test('the build output holds only the portable target, also over an earlier native output', () => {
  assert.deepEqual(readdirSync(distRoot), ['portable']);
  assert.deepEqual(readdirSync(join(distRoot, 'portable')), ['effective-flow']);

  withCaseRoot('stale-native-output', (destination) => {
    for (const path of [
      'claude/agents/effective-flow-x.md',
      'codex/agents/effective-flow-x.toml',
    ]) {
      mkdirSync(dirname(join(destination, 'dist', path)), { recursive: true });
      writeFileSync(join(destination, 'dist', path), 'stale\n');
    }
    const result = runBuild(ROOT_DIR, destination);
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.deepEqual(readdirSync(join(destination, 'dist')), ['portable']);
  });
});

// Invariant: portable output names only base workers and never a native profile; its one Fast
// representation is the build-generated Fast tier line and the portable contract's `fast` block.
test('portable output contains only base workers and no native profile representation', () => {
  const portable = join(distRoot, 'portable/effective-flow');
  const workerNames = readdirSync(join(portable, 'workers'))
    .filter((name) => name.endsWith('.md'))
    .map((name) => basename(name, '.md'))
    .sort();
  assert.deepEqual(workerNames, sourceAgentNames());

  const files = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else files.push(path);
    }
  };
  visit(portable);
  assert.deepEqual(
    files.filter(
      (path) =>
        /(?:-fast|-tier-(?:mechanical|deep))\.(?:toml|md)$/.test(path) ||
        basename(path) === 'native-agent-inventory.json',
    ),
    [],
  );
  for (const tool of ['build', 'refactor', 'fix'])
    assert.doesNotMatch(
      readFileSync(join(portable, 'tools', `${tool}.md`), 'utf8'),
      /effective-flow-[a-z-]+-fast\b|tier-(?:mechanical|deep)\b/,
      tool,
    );
  for (const path of files) {
    const content = readFileSync(path, 'utf8');
    assert.doesNotMatch(content, /\{\{AGENT_PROFILE:/, path);
    if (path === join(portable, 'scripts/model-selection-core.mjs')) {
      // Executable object properties are not native profile metadata. Their copied source must
      // remain byte-identical, and the provider-name check below still forbids hardcoded models.
      assert.equal(
        content,
        readFileSync(join(ROOT_DIR, 'src/scripts/model-selection-core.mjs'), 'utf8'),
      );
    } else {
      assert.doesNotMatch(
        content,
        /^\s*(?:model|effort|model_reasoning_effort|reasoning_effort)\s*[:=]/m,
        path,
      );
    }
    // The generated executable contract carries exactly the canonical mapping and panel allowlist,
    // without allowing provider names anywhere else in its policy or in portable prompt text.
    let providerContent = content;
    if (path === join(portable, 'scripts/model-selection-contract.json')) {
      const contract = JSON.parse(content);
      assert.deepEqual(
        Object.keys(contract).sort(),
        [
          'schemaVersion',
          'target',
          'mappings',
          'panelModels',
          'roles',
          'sites',
          'fast',
          't3Pins',
        ].sort(),
      );
      assert.equal(contract.schemaVersion, 1);
      assert.equal(contract.target, 'portable');
      assert.deepEqual(contract.mappings, MODEL_TIER_MAPPINGS);
      assert.deepEqual(contract.panelModels, PANEL_MODEL_ALLOWLIST);
      assert.deepEqual(contract.fast, {
        mappings: AGENT_PROFILE_MAPPINGS.fast,
        sites: [
          'build-delegated-run/initial-implementation',
          'fix/initial-implementation',
          'refactor/initial-implementation',
        ],
      });
      providerContent = JSON.stringify({
        ...contract,
        mappings: {},
        panelModels: {},
        fast: {},
        t3Pins: {},
      });
    }
    assert.deepEqual(
      findProviderModelNames(providerContent, {
        modelNames: PROVIDER_MODEL_NAMES,
        allowGenerated: true,
        mappings: MODEL_TIER_MAPPINGS,
        profileMappings: AGENT_PROFILE_MAPPINGS,
      }),
      [],
      path,
    );
    assert.doesNotMatch(content, /<!-- spawn-site:/, path);
    for (const worker of FAST_WORKERS) assert.doesNotMatch(content, new RegExp(worker), path);
  }
});

// `build` Phase 2, `refactor` Phase 3 and `fix` Phase 3 are the adopted Fast surfaces. Each of their five
// implementer selector lines keeps the Quality reference and appends exactly one Fast rendering: the
// base worker at the one rendered Fast tier line of that phase, without naming a gate reason to
// record. A selector line is found by its Quality
// reference, so the invariant does not depend on each tool's bucket labels.
const ADOPTED_RENDERED_PHASES = {
  build: { start: '\n### Phase 2: Implementation\n', end: '\n### Phase 3: Documentation\n' },
  refactor: { start: '\n### Phase 3: Refactoring\n', end: '\n### Phase 3.5: Documentation sync\n' },
  fix: { start: '\n### Phase 3: Fix\n', end: '\n### Phase 3.5: Documentation sync\n' },
};

test('the adopted selector lines render the exact Fast representation', () => {
  const agents = [
    'ui-implementer',
    'nodejs-implementer',
    'rust-implementer',
    'generic-product-implementer',
    'generic-implementer',
  ];
  for (const [tool, bounds] of Object.entries(ADOPTED_RENDERED_PHASES)) {
    const text = readFileSync(
      join(
        distRoot,
        `portable/effective-flow/${tool === 'build' ? 'shared/build-delegated-run.md' : `tools/${tool}.md`}`,
      ),
      'utf8',
    );
    const from = text.indexOf(bounds.start);
    const to = text.indexOf(bounds.end, from + 1);
    assert.ok(from >= 0 && to > from, `${tool}: the adopted phase must render`);
    const phase = text.slice(from, to);
    for (const agent of agents) {
      const worker = `effective-flow-${agent}`;
      // One valid code span: the worker name renders bare inside it (plan decision 7).
      const quality = `\`Use the ${worker} skill for this phase.\``;
      const lines = phase.split('\n').filter((line) => line.includes(quality));
      assert.equal(lines.length, 1, `${tool} ${agent}: one selector line`);
      assert.match(lines[0], /^ {3}- /, `${tool} ${agent}: the selector is a numbered-step item`);
      assert.ok(
        lines[0].endsWith(`Fast: \`${worker}\` at the Fast tier.`),
        `${tool} ${agent}: ${lines[0]}`,
      );
    }
    // Whole-file counts: no Fast rendering exists outside the five selector lines.
    const fastReferences = text.match(/effective-flow-[a-z-]+-fast\b/g) ?? [];
    assert.equal(fastReferences.length, 0, `${tool} Fast worker names`);
    const overrides = text.match(/reasoning_effort: "[a-z]+"/g) ?? [];
    assert.equal(overrides.length, 0, `${tool} per-spawn overrides`);
    assert.equal(
      (text.match(/ at the Fast tier\./g) ?? []).length,
      5,
      `${tool} Fast-tier references`,
    );
    assert.equal(
      (phase.match(/^ {3}Fast tier: .* \(rules: `execution-profiles`\)\.$/gm) ?? []).length,
      1,
      `${tool} Fast tier lines`,
    );
    assert.doesNotMatch(
      text,
      /select Quality with `profile-unavailable`/,
      `${tool}: no selector line may read like an instruction to record a gate reason`,
    );
  }
});

// Invariant: every installation is portable whatever host runs it, so the pilot fragments keep no
// build-target placeholder, record the one install kind, and never exclude a run from measurement
// because of the build.
test('the pilot fragments record the portable install kind and measure its runs', () => {
  const shared = join(distRoot, 'portable/effective-flow/shared');
  const workflow = readFileSync(join(shared, 'pilot-measurement-workflow.md'), 'utf8');
  const setup = readFileSync(join(shared, 'setup-execution-profiles.md'), 'utf8');
  for (const text of [workflow, setup]) assert.doesNotMatch(text, /\{\{BUILD_TARGET\}\}/);
  const flatWorkflow = workflow.replace(/\s+/g, ' ');
  assert.match(flatWorkflow, /`installKind` is always `portable`/);
  assert.doesNotMatch(flatWorkflow, /unmeasured run whatever host executes it/);
  assert.doesNotMatch(setup.replace(/\s+/g, ' '), /offers none and calls no pilot operation/);
});

// Invariant: every write-capable worker carries the history-rewrite ban in its own built contract,
// because orchestrator-side fragments do not reach a leaf worker (issue #825). The merge-conflict
// resolver keeps its own, stricter ban and does not embed the fragment.
test('the worker-git-history ban renders exactly once in every write-capable worker contract', () => {
  const GIT_HISTORY_WORKERS = Object.entries(WORKER_CAPABILITIES)
    .filter(
      ([name, { runsWritingCommands }]) =>
        runsWritingCommands && name !== 'merge-conflict-resolver',
    )
    .map(([name]) => `effective-flow-${name}`);
  const paragraph = readFileSync(join(ROOT_DIR, 'src/shared/worker-git-history.md'), 'utf8').trim();
  assert.match(paragraph, /^\*\*Git history\.\*\* /);
  const count = (text) => text.split(paragraph).length - 1;
  const contract = (worker) =>
    readFileSync(join(distRoot, 'portable/effective-flow/workers', `${worker}.md`), 'utf8');

  for (const worker of GIT_HISTORY_WORKERS) {
    assert.equal(
      count(contract(worker)),
      1,
      `${worker} must carry the worker-git-history paragraph once`,
    );
  }
  assert.equal(
    count(contract('effective-flow-merge-conflict-resolver')),
    0,
    'the merge-conflict resolver must not embed the worker-git-history paragraph',
  );
});

// Invariant: a portable worker runs without an enforced tool list or sandbox, so its built contract
// itself states that it is a leaf and, for a worker without write rights, what it must not do.
test('every built portable worker states its leaf boundary and its write limit', () => {
  for (const [name, capabilities] of Object.entries(WORKER_CAPABILITIES)) {
    const worker = `effective-flow-${name}`;
    const text = readFileSync(
      join(distRoot, 'portable/effective-flow/workers', `${worker}.md`),
      'utf8',
    ).replace(/\s+/g, ' ');
    assert.match(
      text,
      /Every named worker is a \*\*leaf executor\*\*: it starts no sub-agent, never re-delegates its assignment or a write/,
      `${worker}: leaf boundary`,
    );
    const statement = requiredLimitStatement(capabilities);
    if (statement === null) continue;
    assert.match(text, statement, `${worker}: write limit`);
    assert.doesNotMatch(text, BLANKET_COMMAND_BAN, `${worker}: reading commands stay allowed`);
  }
});

// The worker contract and review tool carry the mandate but no goal-completion include.
// Their canonical parent-only pointer keeps the contract in the derived identity; static
// reachability protects evidence invalidation and does not instruct workers to load it.
test('ordinary progress remains in worker-only and tool load sets without goal-completion', () => {
  const skillRoot = join(distRoot, 'portable', 'effective-flow');
  for (const seed of ['workers/effective-flow-generic-implementer.md', 'tools/review.md']) {
    const { files } = builtSkillIdentity(skillRoot, ['SKILL.md', seed]);
    assert.ok(
      Object.hasOwn(files, 'shared/subagent-progress.md'),
      `${seed} lost progress reachability`,
    );
  }
});

test('route policy, authorization, and eligibility errors fail before swap', () => {
  assertMutatedBuildFails(
    'duplicate-route-id',
    (checkout) =>
      replaceOnce(
        join(checkout, 'build.mjs'),
        "  Object.freeze(['documentation', 'quality-only-implementation']),",
        "  Object.freeze(['excluded-generated-vendored', 'quality-only-implementation']),",
      ),
    /Duplicate execution-profile route classification for "excluded-generated-vendored"/,
  );
  assertMutatedBuildFails(
    'unclassified-route',
    (checkout) =>
      replaceOnce(
        join(checkout, 'build.mjs'),
        "  Object.freeze(['generic-product', 'fast-capable']),\n",
        '',
      ),
    /route classification must cover every project route exactly once/,
  );
  assertMutatedBuildFails(
    'invalid-classification',
    (checkout) =>
      replaceOnce(
        join(checkout, 'build.mjs'),
        "  Object.freeze(['documentation', 'quality-only-implementation']),",
        "  Object.freeze(['documentation', 'unsupported']),",
      ),
    /Unsupported execution-profile classification for route "documentation"/,
  );
  assertMutatedBuildFails(
    'incomplete-fast-route-set',
    (checkout) => replaceOnce(join(checkout, 'build.mjs'), "  'generic-product',\n]);", ']);'),
    /Execution-profile Fast-capable routes must be exactly/,
  );
  assertMutatedBuildFails(
    'invalid-fast-mapping',
    (checkout) =>
      replaceOnce(
        join(checkout, 'build.mjs'),
        "  fast: Object.freeze({\n    claude: Object.freeze({ model: 'sonnet', effort: 'medium' }),\n    codex: Object.freeze({ model: 'gpt-6.1-terra', reasoning_effort: 'medium' }),",
        "  fast: Object.freeze({\n    claude: Object.freeze({ model: 'sonnet', effort: 'medium' }),\n    codex: Object.freeze({ model: 'gpt-6.1-terra', reasoning_effort: 'minimal' }),",
      ),
    /Unsupported Codex model\/reasoning combination for Fast profile/,
  );
  assertMutatedBuildFails(
    'duplicate-eligible-worker',
    (checkout) =>
      replaceOnce(
        join(checkout, 'build.mjs'),
        '      return match[1];',
        "      return routeId === 'generic-product' ? 'nodejs-implementer' : match[1];",
      ),
    /Fast-capable routes must resolve to unique implementation workers/,
  );
  assertMutatedBuildFails(
    'unauthorized-profile-token',
    (checkout) =>
      appendFileSync(
        join(checkout, 'src/shared/goal-completion.md'),
        '\n{{AGENT_PROFILE:nodejs-implementer:fast}}\n',
      ),
    /Fast-profile references are allowed only in the initial implementation phases of shared\/build-delegated-run\.md, tools\/refactor\.md and tools\/fix\.md/,
  );
});

// Invariant: a Fast token is legal only inside an adopted initial implementation phase and only
// after that phase's one Fast spawn-site marker, which alone renders the portable Fast tier line.
test('profile tokens are accepted only in the initial implementation sections', () => {
  const token = '{{AGENT_PROFILE:nodejs-implementer:fast}}';
  // The probe adds two fixture lines, not a measured tool change: give it room in the line budget
  // so the case tests token acceptance rather than the tool's current headroom.
  assertMutatedBuildSucceeds('build-phase-2-profile-token', (checkout) => {
    replaceOnce(
      join(checkout, 'src/shared/build-delegated-run.md'),
      '   - Fullstack: both in parallel',
      `   - ${token}\n   - Fullstack: both in parallel`,
    );
    raiseBudget(checkout, 'build');
  });
  assertMutatedBuildSucceeds('refactor-phase-3-profile-token', (checkout) => {
    replaceOnce(
      join(checkout, 'src/tools/refactor.md'),
      '   - Use every bucket selected by project routing',
      `   - ${token}\n   - Use every bucket selected by project routing`,
    );
    raiseBudget(checkout, 'refactor');
  });
  assertMutatedBuildSucceeds('fix-phase-3-profile-token', (checkout) => {
    replaceOnce(
      join(checkout, 'src/tools/fix.md'),
      '   - Never send product code to the tooling-only generic implementer.',
      `   - ${token}\n   - Never send product code to the tooling-only generic implementer.`,
    );
    raiseBudget(checkout, 'fix');
  });
  assertMutatedBuildFails(
    'build-phase-2-token-before-marker',
    (checkout) =>
      replaceOnce(
        join(checkout, 'src/shared/build-delegated-run.md'),
        '### Phase 2: Implementation\n',
        `### Phase 2: Implementation\n\n${token}\n`,
      ),
    /Fast-profile references in shared\/build-delegated-run\.md must all follow one spawn-site marker/,
  );

  assertMutatedBuildFails(
    'build-frontmatter-profile-token',
    (checkout) => {
      const path = join(checkout, 'src/tools/build.md');
      const source = readFileSync(path, 'utf8');
      const mutated = source.replace(/^(description: "[^"]+)(")$/m, `$1 ${token}$2`);
      assert.notEqual(mutated, source, 'frontmatter mutation anchor must occur');
      writeFileSync(path, mutated);
    },
    /Fast-profile references.*(?:frontmatter|initial implementation|Phase 2)/i,
  );
  assertMutatedBuildFails(
    'build-validation-profile-token',
    (checkout) =>
      replaceOnce(
        join(checkout, 'src/shared/build-delegated-run.md'),
        '### Phase 5: Validation\n',
        `### Phase 5: Validation\n\n${token}\n`,
      ),
    /Fast-profile references.*(?:initial implementation|Phase 2)/i,
  );
  assertMutatedBuildFails(
    'refactor-review-profile-token',
    (checkout) =>
      replaceOnce(
        join(checkout, 'src/tools/refactor.md'),
        '### Phase 4: Review\n',
        `### Phase 4: Review\n\n${token}\n`,
      ),
    /Fast-profile references.*(?:initial implementation|Phase 3)/i,
  );
  // `fix` authorizes only Phase 3: its failing-test step before the marker and its Phase 4
  // verification stay Fast-free.
  assertMutatedBuildFails(
    'fix-failing-test-token-before-marker',
    (checkout) =>
      replaceOnce(
        join(checkout, 'src/tools/fix.md'),
        '### Phase 3: Fix\n',
        `### Phase 3: Fix\n\n${token}\n`,
      ),
    /Fast-profile references in tools\/fix\.md must all follow one spawn-site marker inside Fix Phase 3/,
  );
  assertMutatedBuildFails(
    'fix-verification-profile-token',
    (checkout) =>
      replaceOnce(
        join(checkout, 'src/tools/fix.md'),
        '### Phase 4: Verification\n',
        `### Phase 4: Verification\n\n${token}\n`,
      ),
    /Fast-profile references in tools\/fix\.md are allowed only inside Fix Phase 3/,
  );
});

// Invariant: MODEL_TIER_MAPPINGS and each agent's `tier:` are the single sources of the spawn
// tiers, and every spawn-site marker resolves through exactly one model-tiers table row; each
// broken case fails the build before the output swap.
const PROBE_ROWS = [
  '| `version/probe` | Probe sub-agent | `standard` | `no` | `no` |',
  '| `version/mixed` | Probe implementer and validator | `role:nodejs-implementer,code-validator` | `yes` | `no` |',
];
const PROBE_TOOL_TEXT = [
  '',
  'Spawn an Explore sub-agent.',
  '<!-- spawn-site:version/probe -->',
  '',
  '1. Spawn {{AGENT:nodejs-implementer}}, then {{AGENT:code-validator}}.',
  '   <!-- spawn-site:version/mixed -->',
  '',
  '```lazy-include',
  'model-tiers',
  'when: a probe spawns',
  '```',
  '',
].join('\n');

function addProbeRows(checkout, rows = PROBE_ROWS) {
  appendFileSync(join(checkout, 'src/shared/model-tiers.md'), `${rows.join('\n')}\n`);
}

test('model-tier mapping, agent tier and spawn-site errors fail before swap', () => {
  assertMutatedBuildFails(
    'unsupported-tier-claude-model',
    (checkout) =>
      replaceOnce(
        join(checkout, 'build.mjs'),
        "claude: Object.freeze({ model: 'opus', effort: 'high' }),",
        "claude: Object.freeze({ model: 'claude-opus', effort: 'high' }),",
      ),
    /Unsupported Claude model "claude-opus" for model tier "deep"/,
  );
  assertMutatedBuildFails(
    'missing-agent-tier',
    (checkout) => replaceOnce(join(checkout, 'src/agents/rust-reviewer.md'), 'tier: deep\n', ''),
    /Missing required field "tier" for agent "rust-reviewer"/,
  );
  for (const block of ['claude', 'codex'])
    assertMutatedBuildFails(
      `leftover-agent-${block}-block`,
      (checkout) =>
        replaceOnce(
          join(checkout, 'src/agents/rust-reviewer.md'),
          'tier: deep\n',
          `tier: deep\n${block}:\n  effort: high\n`,
        ),
      new RegExp(`Agent "rust-reviewer" declares the retired frontmatter block "${block}:"`),
    );
  assertMutatedBuildFails(
    'unknown-spawn-site',
    (checkout) => appendFileSync(join(checkout, 'src/tools/version.md'), PROBE_TOOL_TEXT),
    /Unknown spawn-site "version\/probe" \(in tools\/version\.md:\d+\)/,
  );
  assertMutatedBuildFails(
    'duplicate-spawn-site-marker',
    (checkout) => {
      addProbeRows(checkout);
      appendFileSync(
        join(checkout, 'src/tools/version.md'),
        `${PROBE_TOOL_TEXT}\n<!-- spawn-site:version/probe -->\n`,
      );
    },
    /Duplicate spawn-site marker "version\/probe"/,
  );
  assertMutatedBuildFails(
    'spawn-site-row-without-marker',
    (checkout) => addProbeRows(checkout),
    /Spawn-site table row "version\/probe" has no marker/,
  );
  assertMutatedBuildFails(
    'malformed-spawn-site-row',
    (checkout) => addProbeRows(checkout, ['| `version/probe` | Probe | `fast` | `no` | `no` |']),
    /Unknown spawn-site tier "fast" for "version\/probe"/,
  );
  assertMutatedBuildFails(
    'spawn-site-marker-in-worker',
    (checkout) =>
      appendFileSync(
        join(checkout, 'src/agents/rust-reviewer.md'),
        '\n<!-- spawn-site:rust-reviewer/x -->\n',
      ),
    /Spawn-site markers belong in src\/tools or src\/shared only; found one in agents\/rust-reviewer\.md/,
  );
  assertMutatedBuildFails(
    'provider-model-name-in-prose',
    (checkout) => appendFileSync(join(checkout, 'src/tools/version.md'), '\nPrefer sonnet.\n'),
    /portable provider-model guard: .*tools\/version\.md contains sonnet/,
  );
});

// Invariant: T3_MODEL_PINS pins exactly the Claude aliases the build derives from the tier mappings
// and the panel allowlist, so a missing pin, an unused pin and a value that is no catalog ID fail
// before swap; and a pinned catalog ID is a provider name, so one placed in shipped prose fails the
// build's provider-name guard like the alias it pins, instead of leaking a model into a tool.
test('a missing, unused or invalid T3 pin and a pinned catalog ID in prose fail before swap', () => {
  assertMutatedBuildFails(
    'missing-t3-pin',
    (checkout) =>
      replaceOnce(join(checkout, 'build.mjs'), "  fable: 'claude-fable-5-2',\n});", '});'),
    /T3 model pins miss the Claude alias "fable" \(in T3_MODEL_PINS \(build\.mjs\)\)/,
  );
  assertMutatedBuildFails(
    'unused-t3-pin',
    (checkout) =>
      replaceOnce(
        join(checkout, 'build.mjs'),
        "  fable: 'claude-fable-5-2',\n});",
        "  fable: 'claude-fable-5-2',\n  gpt: 'gpt-catalog-1',\n});",
      ),
    /T3 model pin "gpt" names no Claude tier or panel alias/,
  );
  assertMutatedBuildFails(
    'invalid-t3-pin',
    (checkout) =>
      replaceOnce(join(checkout, 'build.mjs'), "opus: 'claude-opus-5-6',", "opus: 'claude opus',"),
    /T3 model pin "opus" holds an invalid catalog ID/,
  );
  assertMutatedBuildFails(
    'pinned-catalog-id-in-prose',
    (checkout) =>
      appendFileSync(join(checkout, 'src/tools/version.md'), '\nPrefer claude-sonnet-5-6.\n'),
    /portable provider-model guard: .*tools\/version\.md contains claude-sonnet-5-6/,
  );
});

// Invariant: the pilot protocol binds the Quality identity of the Fast-capable implementers to
// MODEL_TIER_MAPPINGS deep-fast, so a Fast-capable implementer on another tier, `deep` included,
// fails before swap.
test('a Fast-capable implementer that does not resolve to the deep-fast tier fails before swap', () => {
  for (const tier of ['standard', 'deep']) {
    assertMutatedBuildFails(
      `fast-capable-implementer-${tier}`,
      (checkout) =>
        replaceOnce(
          join(checkout, 'src/agents/nodejs-implementer.md'),
          'tier: deep-fast\n',
          `tier: ${tier}\n`,
        ),
      new RegExp(
        `Fast-capable implementer "nodejs-implementer" resolves to tier "${tier}"; the pilot protocol's Quality-mapping identity binds MODEL_TIER_MAPPINGS deep-fast`,
      ),
    );
  }
});

// Invariant: workers spawn nothing, so neither a marked fragment in an agent's eager includes nor a
// tier line in any rendered worker body reaches a build.
test('a spawn-site tier line in a worker fails before swap', () => {
  assertMutatedBuildFails(
    'marked-fragment-in-worker-includes',
    (checkout) => {
      appendFileSync(
        join(checkout, 'src/shared/model-tiers.md'),
        '| `skill-discovery/probe` | Probe sub-agent | `standard` | `no` | `no` |\n',
      );
      appendFileSync(
        join(checkout, 'src/shared/skill-discovery.md'),
        '\nSpawn a probe.\n<!-- spawn-site:skill-discovery/probe -->\n',
      );
    },
    /agents\/[a-z-]+\.md eagerly includes shared\/skill-discovery\.md, which carries a spawn-site marker/,
  );
  assertMutatedBuildFails(
    'hand-written-tier-line-in-worker',
    (checkout) =>
      appendFileSync(
        join(checkout, 'src/agents/rust-reviewer.md'),
        '\nTier `standard`: pass `model: sonnet` and `effort: medium` on the Agent tool (rules: `model-tiers`).\n',
      ),
    /Worker tier-line guard: agents\/rust-reviewer\.md renders a spawn-site tier line/,
  );
});

// Invariant: the copied pilot protocol's Quality-mapping identity equals the digest of
// MODEL_TIER_MAPPINGS deep-fast and deep, whichever side drifts, so no protocol generation can span a
// Quality-mapping change.
test('a pilot Quality-mapping identity that differs from the deep-fast and deep tiers fails before swap', () => {
  const expected =
    /Pilot protocol Quality-mapping identity .* differs from MODEL_TIER_MAPPINGS deep-fast and deep/;
  assertMutatedBuildFails(
    'pilot-quality-mapping-drift',
    (checkout) =>
      replaceOnce(
        join(checkout, 'src/scripts/pilot-measurement-protocol.mjs'),
        `'${PILOT_MEASUREMENT_QUALITY_MAPPING_IDENTITY}'`,
        `'sha256:${'0'.repeat(64)}'`,
      ),
    expected,
  );
  assertMutatedBuildFails(
    'deep-tier-without-pilot-identity',
    (checkout) =>
      replaceOnce(
        join(checkout, 'build.mjs'),
        "codex: Object.freeze({ model: 'gpt-6.2-sol', reasoning_effort: 'high' }),",
        "codex: Object.freeze({ model: 'gpt-6.2-sol', reasoning_effort: 'xhigh' }),",
      ),
    expected,
  );
  // Quality packets run on `deep-fast`, so its mapping is part of the identity as well.
  assertMutatedBuildFails(
    'deep-fast-tier-without-pilot-identity',
    (checkout) =>
      replaceOnce(
        join(checkout, 'build.mjs'),
        "codex: Object.freeze({ model: 'gpt-6.2-sol', reasoning_effort: 'medium' }),",
        "codex: Object.freeze({ model: 'gpt-6.2-sol', reasoning_effort: 'low' }),",
      ),
    expected,
  );
});

// Invariant: the shipped harness-qualification record describes exactly the Fast mapping the build
// ships, so a changed Fast mapping, a drifted identity, or a missing harness record fails before
// swap and a changed mapping invalidates every probe until a new one is recorded.
test('a qualification record that differs from AGENT_PROFILE_MAPPINGS.fast fails before swap', () => {
  const expected =
    /Fast harness qualification: .*\(in src\/scripts\/fast-harness-qualification\.json\)/;
  assertMutatedBuildFails(
    'qualification-fast-mapping-changed',
    (checkout) =>
      replaceOnce(
        join(checkout, 'build.mjs'),
        "claude: Object.freeze({ model: 'sonnet', effort: 'medium' }),\n    codex: Object.freeze({ model: 'gpt-6.1-terra', reasoning_effort: 'medium' }),\n  }),\n});\n// Provider-neutral",
        "claude: Object.freeze({ model: 'sonnet', effort: 'low' }),\n    codex: Object.freeze({ model: 'gpt-6.1-terra', reasoning_effort: 'medium' }),\n  }),\n});\n// Provider-neutral",
      ),
    /claude fastMappingIdentity differs from the current Fast mapping/,
  );
  assertMutatedBuildFails(
    'qualification-identity-drift',
    (checkout) =>
      replaceOnce(
        join(checkout, 'src/scripts/fast-harness-qualification.json'),
        'c44bca229590200420783d89007d5f6b8f3b0898fa48dc091f655d1cbaeb9e8f',
        '0'.repeat(64),
      ),
    expected,
  );
  assertMutatedBuildFails(
    'qualification-record-missing',
    (checkout) =>
      writeFileSync(
        join(checkout, 'src/scripts/fast-harness-qualification.json'),
        '{"schemaVersion":1,"records":[]}\n',
      ),
    /missing the portable codex record/,
  );
});

// Invariant: `{{BUILD_TARGET}}` serves only the byte-bound focus contract, so any other source that
// uses it fails before swap, while the focus contract itself renders `portable`.
test('the build-target placeholder is reserved for the focus contract', () => {
  assertMutatedBuildFails(
    'build-target-placeholder-elsewhere',
    (checkout) =>
      appendFileSync(join(checkout, 'src/tools/version.md'), '\nBuild: {{BUILD_TARGET}}.\n'),
    /\{\{BUILD_TARGET\}\} is reserved for shared\/focus-session-contract\.md; .*tools\/version\.md must describe the portable build directly/,
  );
  const source = readFileSync(join(ROOT_DIR, 'src/shared/focus-session-contract.md'), 'utf8');
  const lines = source.split('\n').filter((line) => line.includes('{{BUILD_TARGET}}'));
  assert.ok(lines.length > 0, 'the focus contract uses the placeholder');
  const built = readFileSync(
    join(distRoot, 'portable/effective-flow/shared/focus-session-contract.md'),
    'utf8',
  );
  assert.doesNotMatch(built, /\{\{BUILD_TARGET\}\}/);
  for (const line of lines)
    assert.ok(built.split('\n').includes(line.replaceAll('{{BUILD_TARGET}}', 'portable')), line);
});

// Invariant: a spawn-site marker renders as one tier line with the values of both harnesses, the
// shipped model-tiers fragment carries the generated role defaults and harness table, and the
// portable guards accept exactly that generated text.
test('spawn-site markers and the model-tiers fragment render both harnesses', (t) => {
  const caseRoot = join(sandbox, 'valid-spawn-sites');
  t.after(() => rmSync(caseRoot, { recursive: true, force: true }));
  const checkout = join(caseRoot, 'checkout');
  const destination = join(caseRoot, 'output');
  copyRepository(ROOT_DIR, checkout);
  addProbeRows(checkout);
  appendFileSync(join(checkout, 'src/tools/version.md'), PROBE_TOOL_TEXT);
  // The probe is fixture text, not a measured tool change; give it room in the line budget.
  raiseBudget(checkout, 'version', 22);
  const result = runBuild(checkout, destination);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);

  const skill = join(destination, 'dist/portable/effective-flow');
  const tool = readFileSync(join(skill, 'tools/version.md'), 'utf8');
  for (const line of [
    'Tier `standard`: Claude Code Agent tool `model: sonnet`, `effort: medium`; Codex spawn `model: gpt-6.1-terra`, `reasoning_effort: medium` (rules: `model-tiers`, no downward move).',
    '   Tier `deep-fast` for `effective-flow-nodejs-implementer`: Claude Code Agent tool `model: opus`, `effort: medium`; Codex spawn `model: gpt-6.2-sol`, `reasoning_effort: medium`. ' +
      'Tier `standard` for `effective-flow-code-validator`: Claude Code Agent tool `model: sonnet`, `effort: medium`; Codex spawn `model: gpt-6.1-terra`, `reasoning_effort: medium` (rules: `model-tiers`).',
  ])
    assert.ok(tool.split('\n').includes(line), line);
  assert.doesNotMatch(tool, /<!-- spawn-site:/, 'marker survived');

  const tiers = readFileSync(join(skill, 'shared/model-tiers.md'), 'utf8');
  assert.ok(
    tiers.includes('| Tier | Claude Code Agent tool | Codex spawn |'),
    'harness table header',
  );
  assert.doesNotMatch(tiers, /\{\{MODEL_TIER_/, 'generated parts rendered');
  assert.equal(
    (tiers.match(/^\| `[a-z0-9-]+` \| `(?:standard|deep-fast|deep)` \|$/gm) ?? []).length,
    sourceAgentNames().length,
    'one role-default row per agent',
  );
  assert.match(
    tiers,
    /`model: haiku`, `effort: low` \| `model: gpt-6-luna`, `reasoning_effort: low`/,
  );
});

// Invariant: the developer coverage matrix names every built worker, rather than freezing a count,
// and every built worker carries only the compact progress contract.
test('documented roles reconcile with the built workers', () => {
  const coverage = readFileSync(
    join(ROOT_DIR, 'docs/developer-guide/subagent-progress-coverage.md'),
    'utf8',
  );
  const table = coverage
    .split('<!-- coverage-roles:start -->')[1]
    .split('<!-- coverage-roles:end -->')[0];
  const declared = [...table.matchAll(/^\|\s*`([^`]+)`/gm)]
    .map(([, role]) => `effective-flow-${role}`)
    .sort();
  const workers = join(distRoot, 'portable/effective-flow/workers');
  const actual = readdirSync(workers)
    .map((file) => basename(file, '.md'))
    .sort();
  assert.deepEqual(actual, declared, 'coverage and built workers agree exactly');
  for (const name of actual) {
    const artifact = readFileSync(join(workers, `${name}.md`), 'utf8');
    assert.match(artifact, /PROGRESS\/1 <dispatch>: <checkpoint>/, `${name}: compact leaf context`);
    assert.doesNotMatch(
      artifact,
      /^## Sparse subagent progress$/m,
      `${name}: leaf never eagerly loads orchestration owner`,
    );
  }
});
