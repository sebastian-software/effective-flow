#!/usr/bin/env node

import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DELIVERY_GUIDANCE_MARKER,
  collectRenderedWorkerRefs,
  extractFrontmatter,
  getField,
} from '../build-lib.mjs';
import { stageDelivery } from './stage-delivery.mjs';
import { TOOL_ALIASES } from '../src/scripts/config-resolve-core.mjs';
import {
  ACTIVATION_FILE as STRUCTURE_GATE_ACTIVATION_FILE,
  validateActivation as validateStructureGateActivation,
} from '../src/scripts/structure-gate-core.mjs';

const ROOT_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const AGENT_PREFIX = 'effective-flow-';
const RUNTIME_SCRIPT_FILES = [
  'autopilot.mjs',
  'autopilot-core.mjs',
  'autopilot-appendix-core.mjs',
  'backlog-audit.mjs',
  'backlog-audit-core.mjs',
  'delegation-envelope.mjs',
  'delegation-envelope-core.mjs',
  'build-run-core.mjs',
  'build-run.mjs',
  'capacity-wait-core.mjs',
  'capacity-wait.mjs',
  'diff-baseline.mjs',
  'diff-baseline-core.mjs',
  'effective-flow-state.mjs',
  'effective-flow-state-core.mjs',
  'effective-flow-state-memory-core.mjs',
  'effective-flow-state-harness-core.mjs',
  'effective-flow-state-commit-core.mjs',
  'effective-flow-state-review-core.mjs',
  'effective-flow-state-worktree-core.mjs',
  'effective-flow-state-ledger-core.mjs',
  'effective-flow-state-recovery-core.mjs',
  'effective-flow-state-presence-core.mjs',
  'effective-flow-state-merge-gate-core.mjs',
  'effective-flow-state-merge-gate-temp-core.mjs',
  'merge-gate-report-schema.mjs',
  'merge-gate-report-render.mjs',
  'merge-gate-ready-snapshot.mjs',
  'merge-gate-ready-snapshot-core.mjs',
  'merge-gate-handoff.mjs',
  'merge-gate-handoff-core.mjs',
  'effective-flow-state-planning-claim-core.mjs',
  'effective-flow-state-command-run-core.mjs',
  'effective-flow-state-pr-wake-core.mjs',
  'effective-flow-state-pr-watch-qualification-core.mjs',
  'dated-name-allocation.mjs',
  'claude-settings-core.mjs',
  'path-trust-core.mjs',
  'worktree-reuse-facts-core.mjs',
  'runtime-file-primitives.mjs',
  'runtime-state-guard.mjs',
  'delivery-selection.mjs',
  'delivery-selection-core.mjs',
  'effective-flow-mechanics.mjs',
  'effective-flow-mechanics-core.mjs',
  'issue-buddy.mjs',
  'issue-buddy-core.mjs',
  'issue-buddy-flat-planning.mjs',
  'issue-buddy-flat-planning-core.mjs',
  'issue-intake-core.mjs',
  'issue-plan.mjs',
  'issue-plan-core.mjs',
  'issue-state-sync.mjs',
  'issue-state-sync-core.mjs',
  'issue-state-sync-discover-core.mjs',
  'issue-state-sync-forge-core.mjs',
  'issue-state-sync-mark-core.mjs',
  'issue-state-sync-session-core.mjs',
  'model-selection.mjs',
  'model-selection-core.mjs',
  'remote-tracker.mjs',
  'review-report-render.mjs',
  'remote-tracker-core.mjs',
  'remote-tracker-shared-core.mjs',
  'remote-tracker-decomposition-core.mjs',
  'remote-tracker-forgejo-core.mjs',
  'remote-tracker-github-core.mjs',
  'remote-tracker-ledger-core.mjs',
  'repair-attempt.mjs',
  'repair-attempt-core.mjs',
  'pilot-measurement.mjs',
  'pilot-measurement-core.mjs',
  'pilot-measurement-protocol.mjs',
  'overview.mjs',
  'overview-core.mjs',
  'plan-approval.mjs',
  'plan-approval-core.mjs',
  'plan-overlap.mjs',
  'plan-overlap-core.mjs',
  'plan-lint.mjs',
  'plan-lint-core.mjs',
  'planning-check-core.mjs',
  'plan-publication.mjs',
  'plan-publication-core.mjs',
  'pr-delivery-git-core.mjs',
  'process-runner.mjs',
  'config-resolve.mjs',
  'config-resolve-core.mjs',
  'conflict-validation.mjs',
  'conflict-validation-core.mjs',
  'setup-status.mjs',
  'setup-status-core.mjs',
  'session-timing.mjs',
  'session-timing-core.mjs',
  'structure-gate.mjs',
  'structure-gate-core.mjs',
  'system-state.mjs',
  'system-state-core.mjs',
  'system-state-forms-core.mjs',
  'system-state-links-core.mjs',
  'system-state-writer-core.mjs',
  'capability-specs.mjs',
  'capability-specs-core.mjs',
  'canonical-json-core.mjs',
  'requirement-deltas.mjs',
  'requirement-deltas-core.mjs',
  'foundation.mjs',
  'foundation-core.mjs',
  'flow-upgrade.mjs',
  'flow-upgrade-core.mjs',
  'flow-upgrade-activation-core.mjs',
  'flow-upgrade-candidate-core.mjs',
  'flow-upgrade-inventory-core.mjs',
  'flow-upgrade-ledger-core.mjs',
  'flow-upgrade-record-core.mjs',
  'flow-upgrade-tracker-core.mjs',
  'concept-decisions.mjs',
  'concept-decisions-core.mjs',
  'concept-delivery.mjs',
  'concept-delivery-core.mjs',
  'concept-facts.mjs',
  'concept-facts-core.mjs',
  'concept-independence-core.mjs',
  'concept-integration.mjs',
  'concept-integration-core.mjs',
  'concept-run-approval.mjs',
  'concept-run-approval-core.mjs',
  'concept-run.mjs',
  'concept-run-core.mjs',
  'requirement-deltas-delivery-core.mjs',
  'requirement-deltas-forge-attempt-core.mjs',
  'requirement-deltas-forge-squash-core.mjs',
  'requirement-deltas-forge-squash-forgejo-core.mjs',
  'requirement-deltas-forge-squash-github-core.mjs',
  'requirement-deltas-hidden-core.mjs',
  'requirement-deltas-merge-core.mjs',
  'requirement-deltas-parse-core.mjs',
  'capture.mjs',
  'capture-core.mjs',
  'tool-name-suggest.mjs',
  'tool-name-suggest-core.mjs',
  'triage.mjs',
  'triage-core.mjs',
  'verification-evidence.mjs',
  'verification-evidence-core.mjs',
];
// Generated by the build beside the runtime scripts; read by setup-status.mjs via import.meta.url.
const SETUP_STATUS_PROJECTION_FILE = 'setup-status-owners.json';
const TRUSTED_AUTOMATION = [
  join('.github', 'workflows', 'close-develop-issues.yml'),
  join('.github', 'scripts', 'close-develop-issues.mjs'),
];
const EXPECTED_LICENSE = `MIT License

Copyright 2026 Sebastian Software GmbH

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

function fail(message) {
  throw new Error(message);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? ROOT_DIR,
    encoding: 'utf8',
    env: { ...process.env, CI: '1', NO_COLOR: '1', ...options.env },
    input: options.input,
  });
  if (result.status !== 0) {
    fail(
      `${command} ${args.join(' ')} failed (${result.status})\n${result.stdout}${result.stderr}`,
    );
  }
  return result.stdout.trim();
}

function walkFiles(root, predicate = () => true) {
  const files = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (predicate(path)) files.push(path);
    }
  };
  visit(root);
  return files.sort();
}

function sourceWorkers() {
  return readdirSync(join(ROOT_DIR, 'src', 'agents'))
    .filter((name) => name.endsWith('.md'))
    .map((name) => `${AGENT_PREFIX}${basename(name, '.md')}`)
    .sort();
}

function assertSameMembers(actual, expected, label) {
  const left = [...actual].sort();
  const right = [...expected].sort();
  if (JSON.stringify(left) !== JSON.stringify(right)) {
    fail(`${label} mismatch\nactual: ${left.join(', ')}\nexpected: ${right.join(', ')}`);
  }
}

function assertSameFile(actual, expected, label) {
  if (!readFileSync(actual).equals(readFileSync(expected))) {
    fail(`${label} differs from ${expected}`);
  }
}

function assertCanonicalLicense() {
  const license = join(ROOT_DIR, 'LICENSE');
  if (readFileSync(license, 'utf8') !== EXPECTED_LICENSE) {
    fail(`${license} is not the canonical MIT license for Sebastian Software GmbH`);
  }
}

function assertWorkerResolution(root, workerDir, workers) {
  const knownWorkers = new Set(workers);
  for (const file of walkFiles(root, (path) => path.endsWith('.md'))) {
    const content = readFileSync(file, 'utf8');
    if (content.includes('{{AGENT:')) fail(`unresolved worker placeholder in ${file}`);
    for (const ref of collectRenderedWorkerRefs(content, AGENT_PREFIX, knownWorkers)) {
      const artifact = join(workerDir, `${ref}.md`);
      if (!lstatSync(artifact).isFile()) fail(`${file} references missing worker ${artifact}`);
    }
  }

  for (const worker of workers) {
    const file = join(workerDir, `${worker}.md`);
    const content = readFileSync(file, 'utf8');
    if (!content.includes(`# ${worker}`)) {
      fail(`${file} does not declare ${worker}`);
    }
  }
}

// Lints a throwaway plan directory through the shipped copy of the helper, which proves the CLI
// resolves its core beside it inside the skill and classifies a plan and its archive duplicate.
function assertPlanLintSmoke(helper) {
  const cwd = mkdtempSync(join(tmpdir(), 'effective-flow-plan-lint-smoke-'));
  try {
    const plan =
      '# Smoke\n\n**Plan status:** Not implemented\n\n## Open points\n\n- No open points.\n';
    mkdirSync(join(cwd, 'docs', 'plan', 'archive'), { recursive: true });
    writeFileSync(join(cwd, 'docs', 'plan', 'smoke.md'), plan);
    writeFileSync(join(cwd, 'docs', 'plan', 'archive', 'smoke.md'), plan);
    const result = spawnSync(process.execPath, [helper, 'lint'], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, CI: '1', NO_COLOR: '1' },
      input: JSON.stringify({ cwd: realpathSync(cwd), planDir: 'docs/plan' }),
    });
    const envelope = parseJson(result.stdout.trim(), 'portable plan-lint');
    const [file] = envelope.data?.files ?? [];
    if (
      result.status !== 0 ||
      envelope.ok !== true ||
      envelope.operation !== 'lint' ||
      envelope.data.files.length !== 1 ||
      file.path !== 'docs/plan/smoke.md' ||
      file.status !== 'open' ||
      file.openPoints !== 0 ||
      file.duplicates.join() !== 'docs/plan/archive/smoke.md'
    ) {
      fail(`portable plan-lint failed\n${result.stdout}${result.stderr}`);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// Runs the read-only mechanics operations through the shipped copy of the helper, which proves the
// CLI resolves its core, the three imported leaf cores and the process runner beside it inside the
// skill: `name-allocate` takes a collision suffix and `plan-reference-resolve` finds a plan by slug.
function assertMechanicsSmoke(helper) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-mechanics-smoke-')));
  try {
    mkdirSync(join(cwd, 'docs', 'plan'), { recursive: true });
    writeFileSync(
      join(cwd, 'docs', 'plan', '2026-01-01-smoke-plan.md'),
      '# Smoke plan\n\n**Plan status:** Not implemented\n',
    );
    const invoke = (operation, input) => {
      const result = spawnSync(process.execPath, [helper, operation], {
        cwd,
        encoding: 'utf8',
        env: { ...process.env, CI: '1', NO_COLOR: '1' },
        input: JSON.stringify(input),
      });
      const envelope = parseJson(result.stdout.trim(), `portable mechanics ${operation}`);
      if (result.status !== 0 || envelope.ok !== true || envelope.operation !== operation) {
        fail(`portable mechanics ${operation} failed\n${result.stdout}${result.stderr}`);
      }
      return envelope.data;
    };
    const first = invoke('name-allocate', {
      cwd,
      family: 'review-report-local',
      dir: '.effective-flow/review',
    });
    mkdirSync(join(cwd, '.effective-flow', 'review'), { recursive: true });
    writeFileSync(join(cwd, '.effective-flow', 'review', first.name), '# Report\n');
    const second = invoke('name-allocate', {
      cwd,
      family: 'review-report-local',
      dir: '.effective-flow/review',
    });
    if (
      first.outcome !== 'allocated' ||
      !/^review-report-\d{4}-\d{2}-\d{2}\.md$/.test(first.name) ||
      second.name !== first.name.replace(/\.md$/, '-1.md')
    ) {
      fail(`portable mechanics name-allocate returned ${JSON.stringify({ first, second })}`);
    }
    const resolved = invoke('plan-reference-resolve', {
      cwd,
      planDir: 'docs/plan',
      reference: 'smoke-plan',
    });
    if (
      resolved.outcome !== 'resolved' ||
      resolved.path !== 'docs/plan/2026-01-01-smoke-plan.md' ||
      resolved.status !== 'open'
    ) {
      fail(`portable mechanics plan-reference-resolve returned ${JSON.stringify(resolved)}`);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// Scans a throwaway plan through the shipped copy of the helper, which proves the CLI resolves its
// core and the shared process runner beside it inside the skill and reports a clean plan as such.
function assertPlanPublicationScanSmoke(helper) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-plan-publication-smoke-')));
  try {
    mkdirSync(join(cwd, 'docs', 'plan'), { recursive: true });
    writeFileSync(
      join(cwd, 'docs', 'plan', 'smoke.md'),
      '# Smoke\n\n**Plan status:** Not implemented\n\nEdit `src/shared/smoke.md`.\n',
    );
    const result = spawnSync(process.execPath, [helper, 'scan'], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, CI: '1', NO_COLOR: '1' },
      input: JSON.stringify({ cwd, runState: 'unattended', planFile: 'docs/plan/smoke.md' }),
    });
    const envelope = parseJson(result.stdout.trim(), 'portable plan-publication scan');
    if (
      result.status !== 0 ||
      envelope.ok !== true ||
      envelope.operation !== 'scan' ||
      envelope.data.planFile !== 'docs/plan/smoke.md' ||
      envelope.data.findings.length !== 0 ||
      envelope.data.blocking.length !== 0
    ) {
      fail(`portable plan-publication scan failed\n${result.stdout}${result.stderr}`);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// Resolves a throwaway checkout's project-setup ADR through the shipped copy of the helper, which
// proves the CLI resolves its core beside it inside the skill and reads a canonical envelope.
function assertConfigResolveSmoke(helper) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-config-resolve-smoke-')));
  try {
    const init = spawnSync('git', ['init', '--quiet', cwd], { encoding: 'utf8' });
    if (init.status !== 0) fail(`portable config-resolve fixture: git init failed\n${init.stderr}`);
    mkdirSync(join(cwd, 'docs', 'adr'), { recursive: true });
    writeFileSync(
      join(cwd, 'docs', 'adr', 'effective-flow-project-setup.md'),
      '# Effective Flow project setup\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n| plan.dir | docs/plan |\n',
    );
    const result = spawnSync(process.execPath, [helper, 'resolve'], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, CI: '1', NO_COLOR: '1' },
      input: JSON.stringify({ cwd, tool: 'build' }),
    });
    const envelope = parseJson(result.stdout.trim(), 'portable config-resolve');
    if (
      result.status !== 0 ||
      envelope.ok !== true ||
      envelope.operation !== 'resolve' ||
      envelope.data.source?.step !== 2 ||
      envelope.data.runtimeStateRoot !== cwd ||
      envelope.data.values?.['plan.dir']?.value !== 'docs/plan'
    ) {
      fail(`portable config-resolve failed\n${result.stdout}${result.stderr}`);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function assertRequirementDeltasSmoke(helper) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-deltas-smoke-')));
  const git = (...args) => run('git', args, { cwd });
  const delta = (operation, input) =>
    parseJson(
      run(process.execPath, [helper, operation], {
        cwd,
        input: JSON.stringify({ cwd, tool: 'merge-gate', ...input }),
      }),
      `portable ${operation}`,
    );
  try {
    git('init', '--quiet');
    git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'commit',
      '--quiet',
      '--allow-empty',
      '-m',
      'fixture',
    );
    const head = git('rev-parse', 'HEAD');
    const checked = delta('merge-check', {
      base: head,
      candidate: head,
      artifactDir: 'docs/plan',
      route: 'forge',
    });
    if (!checked.ok || checked.data?.passed !== true || checked.data?.affected !== false)
      fail('portable bundled merge-check did not pass the unchanged delivery');
    writeFileSync(join(cwd, '.git', 'info', 'exclude'), '.effective-flow/\n');
    mkdirSync(join(cwd, '.effective-flow'));
    writeFileSync(
      join(cwd, '.effective-flow', 'project-setup.md'),
      '# Effective Flow project setup\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n| visibility | hidden |\n',
    );
    const listed = delta('pending-list', { observe: true });
    if (!listed.ok || !Array.isArray(listed.data?.records) || listed.data.records.length)
      fail('portable bundled pending-list did not read the empty hidden store');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// Runs one `lock acquire` and `lock release` cycle through the shipped state helper against a
// throwaway Git repository with `.effective-flow/` ignored, which proves the CLI resolves its core,
// the shared runtime-state guard and the process runner beside it inside the skill.
function assertStateLockSmoke(helper) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-state-smoke-')));
  try {
    const init = spawnSync('git', ['init', '--quiet', cwd], { encoding: 'utf8' });
    if (init.status !== 0) fail(`portable state-lock fixture: git init failed\n${init.stderr}`);
    writeFileSync(join(cwd, '.gitignore'), '.effective-flow/\n');
    const call = (operation, input) =>
      spawnSync(process.execPath, [helper, 'lock', operation], {
        cwd,
        encoding: 'utf8',
        env: { ...process.env, CI: '1', NO_COLOR: '1' },
        input: JSON.stringify({ cwd, lock: 'memory', ...input }),
      });
    const acquired = call('acquire', { owner: { workflow: 'distribution-smoke' }, waitSeconds: 0 });
    const acquiredEnvelope = parseJson(acquired.stdout.trim(), 'portable state lock acquire');
    const token = acquiredEnvelope.result?.owner?.token;
    if (
      acquired.status !== 0 ||
      acquiredEnvelope.ok !== true ||
      acquiredEnvelope.operation !== 'lock acquire' ||
      typeof token !== 'string' ||
      !existsSync(join(cwd, '.effective-flow', 'memory.lock', 'owner.json'))
    ) {
      fail(`portable state lock acquire failed\n${acquired.stdout}${acquired.stderr}`);
    }
    const released = call('release', { token });
    const releasedEnvelope = parseJson(released.stdout.trim(), 'portable state lock release');
    if (
      released.status !== 0 ||
      releasedEnvelope.ok !== true ||
      releasedEnvelope.result?.released !== true ||
      existsSync(join(cwd, '.effective-flow', 'memory.lock'))
    ) {
      fail(`portable state lock release failed\n${released.stdout}${released.stderr}`);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// Runs one `memory migrate-directory` and one `memory reserve` through the shipped state helper,
// which proves the lazily loaded memory core and its imports resolve inside the skill, and checks
// that a `memory` operation with an extra argv token is rejected before stdin is read.
function assertStateMemorySmoke(helper) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-memory-smoke-')));
  try {
    const init = spawnSync('git', ['init', '--quiet', cwd], { encoding: 'utf8' });
    if (init.status !== 0) fail(`portable memory fixture: git init failed\n${init.stderr}`);
    writeFileSync(join(cwd, '.gitignore'), '.effective-flow/\n');
    const call = (argv, input) =>
      spawnSync(process.execPath, [helper, ...argv], {
        cwd,
        encoding: 'utf8',
        env: { ...process.env, CI: '1', NO_COLOR: '1' },
        input: JSON.stringify({ cwd, owner: { workflow: 'distribution-smoke' }, ...input }),
      });
    const migrated = call(['memory', 'migrate-directory'], { waitSeconds: 0 });
    const migratedEnvelope = parseJson(migrated.stdout.trim(), 'portable memory migrate-directory');
    if (migrated.status !== 0 || migratedEnvelope.result?.marker?.version !== 1) {
      fail(`portable memory migrate-directory failed\n${migrated.stdout}${migrated.stderr}`);
    }
    const reserved = call(['memory', 'reserve'], { count: 2, waitSeconds: 0 });
    const reservedEnvelope = parseJson(reserved.stdout.trim(), 'portable memory reserve');
    const memory = parseJson(
      readFileSync(join(cwd, '.effective-flow', 'memory.json'), 'utf8'),
      'portable memory.json',
    );
    if (
      reserved.status !== 0 ||
      reservedEnvelope.result?.firstId !== 'R-0000001' ||
      reservedEnvelope.result?.lastId !== 'R-0000002' ||
      memory.lastFindingNumber !== 2 ||
      existsSync(join(cwd, '.effective-flow', 'memory.lock'))
    ) {
      fail(`portable memory reserve failed\n${reserved.stdout}${reserved.stderr}`);
    }
    const widened = call(['memory', 'reserve', 'extra'], { count: 1 });
    const widenedEnvelope = parseJson(widened.stdout.trim(), 'portable memory argv rejection');
    if (
      widened.status !== 2 ||
      widenedEnvelope.operation !== null ||
      widenedEnvelope.error?.code !== 'INVALID_INPUT' ||
      !/^usage: /.test(widenedEnvelope.error?.message ?? '')
    ) {
      fail(`portable memory reserve accepted an extra argv token\n${widened.stdout}`);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// Runs the shipped status helper against a throwaway non-Git directory with fetch stubbed offline,
// which proves the CLI resolves its core, the config-resolve core and the generated ownership
// projection beside it inside the skill, and that a failed release lookup fails nothing.
function assertSetupStatusSmoke(scripts) {
  const projection = parseJson(
    readFileSync(join(scripts, SETUP_STATUS_PROJECTION_FILE), 'utf8'),
    `portable ${SETUP_STATUS_PROJECTION_FILE}`,
  );
  const manifestVersion = JSON.parse(
    readFileSync(join(ROOT_DIR, '.release-please-manifest.json'), 'utf8'),
  )['.'];
  if (
    projection.schemaVersion !== 1 ||
    projection.version !== manifestVersion ||
    !Array.isArray(projection.owners) ||
    projection.owners.length === 0 ||
    projection.owners.some(
      (owner) => owner.classification !== 'delegate' || owner.tools.length === 0,
    ) ||
    !Array.isArray(projection.workflowEdges) ||
    projection.workflowEdges.some((edge) => edge.mode !== null && typeof edge.mode !== 'string') ||
    !projection.workflowEdges.some(
      (edge) => edge.from === 'merge-gate' && edge.to === 'iterate' && edge.mode === 'pr',
    )
  ) {
    fail(`portable ${SETUP_STATUS_PROJECTION_FILE} is not a valid ownership projection`);
  }
  const flatOwners = projection.owners.filter(
    ({ consumer }) => consumer === 'issue-buddy-flat-planning',
  );
  if (flatOwners.length !== 1 || !flatOwners[0].tools.includes('issue-buddy'))
    fail('portable flat planning ownership applicability differs');
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-setup-status-smoke-')));
  try {
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        'data:text/javascript,globalThis.fetch=async()=>{throw new TypeError("offline")}',
        join(scripts, 'setup-status.mjs'),
        'status',
      ],
      {
        cwd,
        encoding: 'utf8',
        env: { ...process.env, CI: '1', NO_COLOR: '1' },
        input: JSON.stringify({ cwd }),
      },
    );
    const envelope = parseJson(result.stdout.trim(), 'portable setup-status');
    if (
      result.status !== 0 ||
      envelope.ok !== true ||
      envelope.operation !== 'status' ||
      envelope.data.ignore?.state !== 'not-applicable' ||
      !Array.isArray(envelope.data.setupForms) ||
      envelope.data.configuration?.chatLanguage !== null ||
      envelope.data.domainOwners?.state !== 'ok' ||
      envelope.data.version?.installed !== manifestVersion ||
      envelope.data.version?.state !== 'could-not-check'
    ) {
      fail(`portable setup-status failed\n${result.stdout}${result.stderr}`);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// Runs one build and one validate through the shipped copy of the helper against a throwaway cwd,
// which proves the CLI resolves its core beside it inside the skill.
function assertDelegationEnvelopeRoundTrip(helper) {
  const cwd = mkdtempSync(join(tmpdir(), 'effective-flow-envelope-smoke-'));
  const call = (operation, input) => {
    const result = spawnSync(process.execPath, [helper, operation], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, CI: '1', NO_COLOR: '1' },
      input: JSON.stringify(input),
    });
    const envelope = parseJson(result.stdout.trim(), `portable delegation envelope ${operation}`);
    if (result.status !== 0 || envelope.ok !== true || envelope.operation !== operation) {
      fail(`portable delegation envelope ${operation} failed\n${result.stdout}${result.stderr}`);
    }
    return envelope.result;
  };
  try {
    const built = call('build', {
      cwd,
      pr: 1,
      round: 1,
      summaryComment: 'suppressed',
      reviewGuard: 'established',
      nextSteps: 'suppressed',
      runState: 'non-interactive',
      languageContext: {
        source: 'en',
        'documentation.user': 'en',
        'documentation.technical': 'en',
        workflow: 'en',
        forge: 'en',
        git: 'en',
      },
      threadItems: [{ durableKey: 'thread-1', threadId: 'PRRT_smoke' }],
      bodyItems: [
        {
          durableKey: 'review-1#1',
          reviewId: 'review-1',
          author: 'smoke',
          url: 'https://example.test/pr/1#review-1',
          text: 'distribution-smoke',
        },
      ],
    });
    if (built.status !== 'written') fail('portable delegation envelope build did not write');
    const validated = call('validate', { cwd, path: built.path, digest: built.digest });
    if (validated.digest !== built.digest || validated.items !== 1 || validated.threadItems !== 1) {
      fail('portable delegation envelope validate returned an unexpected result');
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// The build output and the archive hold exactly the portable skill: a native target directory, an
// agent sidecar or a native agent inventory means a removed build came back.
function assertPortableOnly(distRoot) {
  assertSameMembers(readdirSync(distRoot), ['portable'], 'distribution targets');
  assertSameMembers(
    readdirSync(join(distRoot, 'portable')),
    ['effective-flow'],
    'portable distribution',
  );
  assertSameMembers(
    readdirSync(join(distRoot, 'portable', 'effective-flow')),
    ['LICENSE', 'SKILL.md', 'scripts', 'shared', 'tools', 'workers'],
    'portable skill entries',
  );
  for (const file of walkFiles(distRoot)) {
    if (file.endsWith('.toml')) fail(`distribution contains a native agent sidecar: ${file}`);
    if (basename(file) === 'native-agent-inventory.json')
      fail(`distribution contains a native agent inventory: ${file}`);
  }
}

export function assertBuiltLayout(distRoot = join(ROOT_DIR, 'dist')) {
  assertCanonicalLicense();

  assertPortableOnly(distRoot);

  const portableRoot = join(distRoot, 'portable', 'effective-flow');
  for (const [path, phrase, count] of [
    [
      'tools/autopilot.md',
      'admit an issue source only after the flat-planning preflight in shared/issue-buddy-flat-planning.md succeeds before run-init',
      1,
    ],
    [
      'tools/issue-buddy.md',
      'Before a publishing pass on t3-delegate, require the flat-planning preflight',
      1,
    ],
    [
      'tools/issue-buddy.md',
      'follow that fragment instead of the nested plan-run handoff and probe; Issue Buddy dispatches every leaf directly',
      1,
    ],
    ['tools/cleanup.md', 'follow its guarded stale-findings prune contract', 1],
    ['tools/issue-buddy.md', "pass's fixed worker-leaf route", 1],
    ['shared/issue-buddy-autopilot.md', "run-check result's delegationRoute unchanged", 1],
    ['tools/fix.md', "investigation method's worker-leaf route", 1],
    ['tools/pr.md', 'instead of the native-only mechanism', 1],
    ['tools/fix.md', 'not a requirement for a native Explore role', 1],
    ['shared/scored-decisions.md', 'resume the same run, phase and task', 1],
    ['tools/plan-review.md', 'including unnamed leaves', 1],
    ['SKILL.md', 'for eligible worker leaves, the transport', 1],
  ]) {
    const text = readFileSync(join(portableRoot, path), 'utf8');
    if (text.split(phrase).length - 1 !== count)
      fail(`${path} lacks its portable route: ${phrase}`);
  }
  for (const [path, site] of [
    ['tools/build.md', 'build/delegated-run'],
    ['tools/issue-buddy.md', 'issue-buddy/plan-run'],
    ['tools/merge-gate.md', 'merge-gate/delegated-run'],
    [
      'shared/merge-gate-delegation-contract.md',
      'merge-gate-delegation-contract/iterate-delegation',
    ],
  ]) {
    const text = readFileSync(join(portableRoot, path), 'utf8');
    const dispatch = text
      .split(/\n\s*\n/)
      .find((paragraph) => paragraph.includes(`Model selection site: \`${site}\``));
    const handoff =
      site === 'issue-buddy/plan-run'
        ? dispatch?.split('\nStart a foreground built-in general-purpose workflow orchestrator')[1]
        : dispatch;
    if (!handoff || /delegate_task|t3-delegate|t3-delegation-transport/.test(handoff))
      fail(`${site} must dispatch a whole workflow without the T3 worker route`);
  }
  for (const file of walkFiles(join(portableRoot, 'workers'), (path) => path.endsWith('.md'))) {
    const text = readFileSync(file, 'utf8');
    if (text.includes('For portable worker leaves and analysis fan-out'))
      fail(`${file} gives a worker orchestrator-only delegation guidance`);
  }

  const workers = sourceWorkers();
  const portableWorkers = join(portableRoot, 'workers');
  assertSameMembers(
    readdirSync(portableWorkers),
    workers.map((name) => `${name}.md`),
    'portable worker contracts',
  );

  assertWorkerResolution(portableRoot, portableWorkers, workers);

  assertSameFile(join(portableRoot, 'LICENSE'), join(ROOT_DIR, 'LICENSE'), 'portable license');
  const scripts = join(portableRoot, 'scripts');
  assertSameMembers(
    readdirSync(scripts).filter((name) => name.endsWith('.mjs')),
    RUNTIME_SCRIPT_FILES,
    'portable runtime scripts',
  );
  for (const file of RUNTIME_SCRIPT_FILES) {
    const shipped = join(scripts, file);
    if (!lstatSync(shipped).isFile()) fail(`portable is missing scripts/${file}`);
    assertSameFile(
      shipped,
      join(ROOT_DIR, 'src', 'scripts', file),
      `portable runtime script ${file}`,
    );
  }
  for (const file of ['session-title.mjs', 'session-title-core.mjs']) {
    if (existsSync(join(scripts, file))) fail(`portable must not ship scripts/${file}`);
  }
  // Invariant: the router's typo helper compares against exactly the shipped catalog and alias
  // map; `tools` must equal the shipped router's `argument-hint` (built from EXPOSED_TOOLS) and
  // `aliases` the resolver's TOOL_ALIASES (kept equal to DEPRECATED_TOOL_ALIASES plus
  // TOOL_SYNONYMS by the build).
  const routerToolNames = parseJson(
    readFileSync(join(scripts, 'router-tool-names.json'), 'utf8'),
    'portable router tool names',
  );
  const router = readFileSync(join(portableRoot, 'SKILL.md'), 'utf8');
  const routerFrontmatter = extractFrontmatter(router);
  const routerHint = getField(routerFrontmatter, 'argument-hint');
  if (
    routerToolNames.schemaVersion !== 1 ||
    `[${(routerToolNames.tools ?? []).join('|')}]` !== routerHint
  ) {
    fail('portable router-tool-names.json tools diverge from the router argument-hint');
  }
  const sortedEntries = (map) => JSON.stringify(Object.entries(map ?? {}).sort());
  if (sortedEntries(routerToolNames.aliases) !== sortedEntries(TOOL_ALIASES)) {
    fail('portable router-tool-names.json aliases diverge from TOOL_ALIASES');
  }
  // Invariant: the synonym `migrate` routes straight to `maintain` and is advertised nowhere. Each
  // list must still name `maintain`, so a changed layout cannot make the absence check vacuous.
  const routerSection = (heading) =>
    router.split(`\n## ${heading}\n`)[1]?.split('\n## ')[0].split('\n') ?? [];
  if (
    !routerSection('Dispatch rule').some(
      (line) => line.includes('`effective-flow migrate`') && line.includes('`tools/maintain.md`'),
    )
  ) {
    fail('portable router dispatch section does not route migrate to tools/maintain.md');
  }
  const advertised = {
    catalog: routerSection('Tools').flatMap(
      (line) => line.match(/^- `effective-flow ([^`]+)`/)?.[1] ?? [],
    ),
    description:
      getField(routerFrontmatter, 'description')
        ?.match(/Tools: ([^.]+)\./)?.[1]
        .split(', ') ?? [],
    'argument-hint': routerHint?.replace(/^\[|\]$/g, '').split('|') ?? [],
  };
  for (const [place, names] of Object.entries(advertised)) {
    if (!names.includes('maintain')) fail(`portable router ${place} does not list maintain`);
    if (names.includes('migrate')) fail(`portable router ${place} advertises the synonym migrate`);
  }
  // Invariant: the build ships the structure gate's build-time activation in the one shape
  // `structure-gate.mjs` accepts beside itself.
  try {
    validateStructureGateActivation(
      parseJson(
        readFileSync(join(scripts, STRUCTURE_GATE_ACTIVATION_FILE), 'utf8'),
        'portable structure-gate activation',
      ),
    );
  } catch (error) {
    fail(`portable ${STRUCTURE_GATE_ACTIVATION_FILE} is invalid: ${error.message}`);
  }
  const modelContract = parseJson(
    readFileSync(join(scripts, 'model-selection-contract.json'), 'utf8'),
    'portable model selection contract',
  );
  if (modelContract.schemaVersion !== 1 || modelContract.target !== 'portable') {
    fail('portable model selection contract has the wrong identity');
  }
  const modelHelper = join(scripts, 'model-selection.mjs');
  const selected = spawnSync(process.execPath, [modelHelper, 'select'], {
    encoding: 'utf8',
    input: JSON.stringify({
      harness: 'codex',
      site: 'apply-issues/issue-analysis',
    }),
  });
  const modelSelection = parseJson(selected.stdout.trim(), 'portable model selection');
  if (selected.status !== 0 || !modelSelection.ok || modelSelection.data.tier !== 'standard') {
    fail('portable installed model selector did not resolve the standard analysis site');
  }
  // Invariant: every flat-planning site is executable through the shipped selector.
  const flatOwner = 'issue-buddy-flat-planning';
  const expectedFlatTiers = {
    context: 'standard',
    reader: 'standard',
    writer: 'standard',
    judgment: 'deep',
    analysis: 'deep',
    score: 'deep',
    'tie-rescore': 'deep',
    'weakness-check': 'deep',
  };
  const flatSites = modelContract.sites.filter(({ id }) => id.startsWith(`${flatOwner}/`));
  assertSameMembers(
    flatSites.map(({ id }) => id),
    Object.keys(expectedFlatTiers).map((id) => `${flatOwner}/${id}`),
    'portable flat sites',
  );
  if (!existsSync(join(portableRoot, 'shared', `${flatOwner}.md`)))
    fail('the flat owner is missing');
  for (const [id, tier] of Object.entries(expectedFlatTiers)) {
    const selection = spawnSync(process.execPath, [modelHelper, 'select'], {
      encoding: 'utf8',
      input: JSON.stringify({ harness: 'codex', site: `${flatOwner}/${id}` }),
    });
    const envelope = parseJson(selection.stdout.trim(), `portable flat site ${id}`);
    if (selection.status !== 0 || !envelope.ok || envelope.data.tier !== tier)
      fail(`portable flat site ${id} selection differs`);
  }
  const missingProof = spawnSync(process.execPath, [modelHelper, 'verify'], {
    encoding: 'utf8',
    input: JSON.stringify({
      selection: modelSelection.data,
      parentId: 'smoke-parent',
      childId: 'smoke-child',
    }),
  });
  const unverified = parseJson(missingProof.stdout.trim(), 'portable missing model proof');
  if (missingProof.status === 0 || unverified.error?.code !== 'UNVERIFIED') {
    fail('portable installed model verifier accepted missing execution evidence');
  }
  const helper = join(scripts, 'remote-tracker.mjs');
  const result = spawnSync(process.execPath, [helper, 'body-hash'], {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    env: { ...process.env, CI: '1', NO_COLOR: '1' },
    input: JSON.stringify({ body: 'distribution-smoke' }),
  });
  if (result.status !== 0) {
    fail(`portable remote tracker failed (${result.status})\n${result.stdout}${result.stderr}`);
  }
  const envelope = parseJson(result.stdout.trim(), 'portable remote tracker');
  if (!envelope.ok || envelope.operation !== 'body-hash' || envelope.dryRun !== false) {
    fail('portable remote tracker returned an invalid envelope');
  }
  const envelopeHelper = spawnSync(
    process.execPath,
    [join(scripts, 'delegation-envelope.mjs'), 'validate'],
    {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      env: { ...process.env, CI: '1', NO_COLOR: '1' },
      input: JSON.stringify({ cwd: ROOT_DIR }),
    },
  );
  const refusal = parseJson(envelopeHelper.stdout.trim(), 'portable delegation envelope');
  if (
    envelopeHelper.status === 0 ||
    refusal.ok !== false ||
    refusal.operation !== 'validate' ||
    refusal.error?.code !== 'INVALID_PAYLOAD'
  ) {
    fail('portable delegation envelope did not refuse an invalid payload with a JSON envelope');
  }
  assertDelegationEnvelopeRoundTrip(join(scripts, 'delegation-envelope.mjs'));
  const protocolHelper = spawnSync(
    process.execPath,
    [join(scripts, 'pilot-measurement.mjs'), 'protocol'],
    {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      env: { ...process.env, CI: '1', NO_COLOR: '1' },
      input: '{}',
    },
  );
  const protocol = parseJson(protocolHelper.stdout.trim(), 'portable pilot protocol');
  if (protocolHelper.status !== 0 || protocol.ok !== true || protocol.operation !== 'protocol') {
    fail(`portable pilot protocol failed\n${protocolHelper.stdout}${protocolHelper.stderr}`);
  }
  assertPlanLintSmoke(join(scripts, 'plan-lint.mjs'));
  assertMechanicsSmoke(join(scripts, 'effective-flow-mechanics.mjs'));
  assertPlanPublicationScanSmoke(join(scripts, 'plan-publication.mjs'));
  assertConfigResolveSmoke(join(scripts, 'config-resolve.mjs'));
  assertRequirementDeltasSmoke(join(scripts, 'requirement-deltas.mjs'));
  assertSetupStatusSmoke(scripts);
  assertStateLockSmoke(join(scripts, 'effective-flow-state.mjs'));
  assertStateMemorySmoke(join(scripts, 'effective-flow-state.mjs'));

  for (const file of walkFiles(portableRoot, (path) => path.endsWith('.md'))) {
    const content = readFileSync(file, 'utf8');
    const refs = collectRenderedWorkerRefs(content, AGENT_PREFIX, new Set(workers));
    if (refs.length > 0) {
      if (!content.includes('built-in general-purpose subagent mechanism')) {
        fail(`portable file lacks built-in delegation instructions: ${file}`);
      }
      if (/custom role named|agent_type\s*=/.test(content)) {
        fail(`portable file depends on native custom-agent discovery: ${file}`);
      }
    }
  }

  if (!/\(version ([^)]+\([^)]+\))\)\./.test(router)) fail('the router carries no version stamp');
}

function snapshotTree(root) {
  const snapshot = [];
  for (const file of walkFiles(root)) {
    const stat = lstatSync(file);
    const path = relative(root, file);
    if (stat.isSymbolicLink()) snapshot.push([path, 'link', readlinkSync(file)]);
    else {
      const digest = createHash('sha256').update(readFileSync(file)).digest('hex');
      snapshot.push([path, 'file', digest]);
    }
  }
  return snapshot;
}

export function assertDeliveryLayout(directory, portableSkill) {
  assertCanonicalLicense();

  for (const wrapper of ['claude', 'codex', 'portable']) {
    try {
      lstatSync(join(directory, wrapper));
      fail(`delivery contains forbidden native/wrapper directory: ${wrapper}`);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  const candidates = [];
  for (const file of walkFiles(directory, (path) => basename(path) === 'SKILL.md')) {
    const frontmatter = extractFrontmatter(readFileSync(file, 'utf8'));
    if (getField(frontmatter, 'name') === 'effective-flow')
      candidates.push(relative(directory, file));
  }
  assertSameMembers(candidates, [join('effective-flow', 'SKILL.md')], 'delivery skill candidates');

  assertSameFile(
    join(directory, 'LICENSE'),
    join(ROOT_DIR, 'LICENSE'),
    'delivered repository license',
  );
  assertSameFile(
    join(directory, 'effective-flow', 'LICENSE'),
    join(ROOT_DIR, 'LICENSE'),
    'delivered portable license',
  );
  assertSameFile(
    join(directory, 'renovate.json'),
    join(ROOT_DIR, 'renovate.json'),
    'delivered Renovate config',
  );

  // The status helper, its core and the generated projection it reads beside itself.
  for (const file of ['setup-status.mjs', 'setup-status-core.mjs', SETUP_STATUS_PROJECTION_FILE]) {
    const shipped = join(directory, 'effective-flow', 'scripts', file);
    if (!existsSync(shipped) || !lstatSync(shipped).isFile()) {
      fail(`delivery is missing effective-flow/scripts/${file}`);
    }
  }

  if (portableSkill) {
    const actual = snapshotTree(join(directory, 'effective-flow'));
    const expected = snapshotTree(portableSkill);
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      fail('delivered effective-flow tree differs from the portable build');
    }
  }

  for (const path of TRUSTED_AUTOMATION) {
    const actual = readFileSync(join(directory, path));
    const expected = readFileSync(join(ROOT_DIR, path));
    if (!actual.equals(expected)) fail(`delivered trusted automation differs from source: ${path}`);
  }

  // The guidance pair an agent working in a checkout of the delivery branch actually loads.
  // `deliveryGuidance` is unit-tested as a pure template, which proves what the string says and
  // nothing about whether it reaches the branch: a `deliverDocs` that stopped writing either file
  // would leave every one of those tests green. This runs against the staged tree the release
  // pushes, so it observes the delivery rather than the template.
  const claude = join(directory, 'CLAUDE.md');
  if (!existsSync(claude)) fail('delivery is missing CLAUDE.md');
  if (readFileSync(claude, 'utf8') !== '@AGENTS.md\n') {
    fail('delivered CLAUDE.md must be exactly the one-line AGENTS.md import');
  }

  const agentsPath = join(directory, 'AGENTS.md');
  if (!existsSync(agentsPath)) fail('delivery is missing AGENTS.md');
  const agents = readFileSync(agentsPath, 'utf8');
  if (!agents.includes(DELIVERY_GUIDANCE_MARKER)) {
    fail('delivered AGENTS.md must carry the delivery-guidance marker');
  }
  // The two statements the file exists to make. Without them it is a link, and an agent reading
  // it learns nothing about why it must not implement here.
  for (const [pattern, what] of [
    [/machine-managed delivery branch/, 'name itself as the machine-managed delivery branch'],
    [/overwritten by the next delivery/, 'say that edits here are overwritten'],
  ]) {
    if (!pattern.test(agents)) fail(`delivered AGENTS.md must ${what}`);
  }
  // CLAUDE.md imports this file, so any bare `@token` in it becomes a further import. The
  // generated body never needs one, which makes the strictest check also the cheapest.
  if (agents.includes('@')) {
    fail('delivered AGENTS.md must carry no @ token: it would resolve as a further import');
  }
  for (const path of [
    join('.github', 'workflows', 'ci.yml'),
    join('.github', 'workflows', 'release.yml'),
  ]) {
    try {
      lstatSync(join(directory, path));
      fail(`delivery contains source-only workflow: ${path}`);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

export function assertArchiveLayout(archive) {
  const entries = run('tar', ['-tzf', archive]).split('\n').filter(Boolean);
  for (const entry of entries) {
    const normalized = entry.replace(/^\.\//, '');
    if (normalized.startsWith('/') || normalized.split('/').includes('..')) {
      fail(`unsafe archive entry: ${entry}`);
    }
  }
  const temp = mkdtempSync(join(tmpdir(), 'effective-flow-archive-smoke-'));
  try {
    run('tar', ['-xzf', resolve(archive), '-C', temp]);
    assertBuiltLayout(temp);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function parseJson(output, label) {
  try {
    return JSON.parse(output);
  } catch {
    fail(`${label} did not emit JSON:\n${output}`);
  }
}

function runDaloSmoke(delivery) {
  // Whichever DALO the workflow resolved, not a pinned one — the point is to exercise what
  // consumers install. The version is reported rather than asserted so a failure below can be
  // attributed to a concrete release (issue #299).
  const version = run('dalo', ['--version']);
  if (!version.startsWith('dalo ')) fail(`unexpected DALO version output: ${version}`);
  console.log(`distribution-smoke: using ${version}`);
  const temp = mkdtempSync(join(tmpdir(), 'effective-flow-dalo-smoke-'));
  try {
    const repo = join(temp, 'delivery');
    cpSync(delivery, repo, { recursive: true });
    run('git', ['init', '-q'], { cwd: repo });
    run('git', ['config', 'user.name', 'Effective Flow smoke'], { cwd: repo });
    run('git', ['config', 'user.email', 'smoke@example.invalid'], { cwd: repo });
    run('git', ['add', '-A'], { cwd: repo });
    run('git', ['commit', '-qm', 'test fixture'], { cwd: repo });

    const store = join(temp, 'store');
    const home = join(temp, 'home');
    const claudeConfig = join(home, '.claude');
    mkdirSync(join(claudeConfig, 'skills'), { recursive: true });
    mkdirSync(join(home, '.agents', 'skills'), { recursive: true });
    const env = {
      HOME: home,
      CLAUDE_CONFIG_DIR: claudeConfig,
      CODEX_HOME: join(home, '.codex'),
    };

    // Mirror every command in the documented DALO quick start. The catalog URL
    // is replaced with a local Git fixture so the smoke remains deterministic;
    // command names, source/slot IDs, target IDs, and ordering stay identical.
    run('dalo', ['--store', store, '--json', 'init'], { env });
    run('dalo', ['--store', store, '--json', 'target', 'link', 'claude'], { env });
    run('dalo', ['--store', store, '--json', 'target', 'link', 'codex'], { env });
    run(
      'dalo',
      ['--store', store, '--json', 'source', 'add-catalog', 'effective-flow', `file://${repo}`],
      { env },
    );
    const inspected = parseJson(
      run('dalo', ['--store', store, '--json', 'source', 'inspect', 'effective-flow'], { env }),
      'dalo source inspect',
    );
    const candidates = inspected.candidates ?? inspected.skills ?? [];
    if (candidates.length !== 1) fail(`DALO discovered ${candidates.length} skill candidates`);
    const candidate = candidates[0];
    const slot = candidate.slot_name ?? candidate.slot ?? candidate.name;
    if (slot !== 'effective-flow' || candidate.path !== 'effective-flow') {
      fail(`unexpected DALO candidate: ${JSON.stringify(candidate)}`);
    }
    run(
      'dalo',
      ['--store', store, '--json', 'source', 'select', 'effective-flow', 'effective-flow'],
      { env },
    );
    run(
      'dalo',
      [
        '--store',
        store,
        '--json',
        'approve',
        'skill',
        'effective-flow:effective-flow',
        '--accept-risk',
        'Effective Flow intentionally manages project configuration and automation.',
      ],
      { env },
    );
    run('dalo', ['--store', store, '--json', 'sync'], { env });

    const expected = snapshotTree(join(delivery, 'effective-flow'));
    for (const [target, installed] of [
      ['claude', join(claudeConfig, 'skills', 'effective-flow')],
      ['codex', join(home, '.agents', 'skills', 'effective-flow')],
    ]) {
      const actual = snapshotTree(realpathSync(installed));
      if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        fail(`DALO ${target} install differs from portable source`);
      }
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function runSkillsCliSmoke(delivery) {
  // `latest`, while the documented install command uses `skills@^1`. Today both resolve to the
  // same release, so this still covers the documented quick start. They diverge only on a
  // Skills CLI major, and that divergence is the intended early warning: CI meets the new major
  // before any user is told to install it (issue #299).
  const version = run('pnpm', ['dlx', 'skills@latest', '--version']);
  if (!version.trim()) fail('Skills CLI reported no version');
  console.log(`distribution-smoke: using Skills CLI ${version.trim()}`);

  const expected = snapshotTree(join(delivery, 'effective-flow'));
  const fixture = mkdtempSync(join(tmpdir(), 'effective-flow-skills-sources-'));
  try {
    const repository = join(fixture, 'repository');
    cpSync(delivery, repository, { recursive: true });
    run('git', ['init', '-q'], { cwd: repository });
    run('git', ['config', 'user.name', 'Effective Flow smoke'], { cwd: repository });
    run('git', ['config', 'user.email', 'smoke@example.invalid'], { cwd: repository });
    run('git', ['add', '-A'], { cwd: repository });
    run('git', ['commit', '-qm', 'test fixture'], { cwd: repository });

    for (const [sourceKind, source] of [
      ['directory', resolve(delivery)],
      ['repository', `file://${repository}`],
    ]) {
      for (const agent of ['claude-code', 'codex']) {
        const temp = mkdtempSync(join(tmpdir(), `effective-flow-skills-${sourceKind}-${agent}-`));
        const home = join(temp, 'home');
        const claudeConfig = join(temp, 'claude');
        mkdirSync(home, { recursive: true });
        mkdirSync(claudeConfig, { recursive: true });
        mkdirSync(join(temp, 'codex'), { recursive: true });
        run(
          'pnpm',
          [
            'dlx',
            'skills@latest',
            'add',
            source,
            '--agent',
            agent,
            '--skill',
            'effective-flow',
            '--global',
            '--yes',
            '--copy',
          ],
          {
            env: {
              HOME: home,
              CLAUDE_CONFIG_DIR: claudeConfig,
              CODEX_HOME: join(temp, 'codex'),
              npm_config_cache: join(temp, 'npm-cache'),
            },
          },
        );
        const installed =
          agent === 'claude-code'
            ? join(claudeConfig, 'skills', 'effective-flow')
            : join(home, '.agents', 'skills', 'effective-flow');
        const actual = snapshotTree(installed);
        if (JSON.stringify(actual) !== JSON.stringify(expected)) {
          fail(`${sourceKind} ${agent} manager install differs from portable source`);
        }
        rmSync(temp, { recursive: true, force: true });
      }
    }
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}

function assertStageDeliveryChecksTransformedDocs(dist, temp) {
  const fixtureRoot = join(temp, 'delivery-doc-guard-source');
  mkdirSync(join(fixtureRoot, 'dist', 'portable'), { recursive: true });
  cpSync(
    join(dist, 'portable', 'effective-flow'),
    join(fixtureRoot, 'dist', 'portable', 'effective-flow'),
    { recursive: true },
  );
  cpSync(join(ROOT_DIR, 'LICENSE'), join(fixtureRoot, 'LICENSE'));
  writeFileSync(
    join(fixtureRoot, 'README.md'),
    '# Guard fixture\n\nEdit `.effective-flow/config.json` to configure the skill.\n',
  );
  mkdirSync(join(fixtureRoot, 'docs'), { recursive: true });
  cpSync(join(ROOT_DIR, 'docs', 'user-guide'), join(fixtureRoot, 'docs', 'user-guide'), {
    recursive: true,
  });
  cpSync(join(ROOT_DIR, 'renovate.json'), join(fixtureRoot, 'renovate.json'));
  for (const path of TRUSTED_AUTOMATION) {
    const target = join(fixtureRoot, path);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(ROOT_DIR, path), target);
  }

  const staged = join(temp, 'delivery-doc-guard-staged');
  let rejection;
  try {
    stageDelivery(staged, 'sebastian-software/effective-flow', 'develop', {
      root: fixtureRoot,
    });
  } catch (error) {
    rejection = error;
  }
  if (!rejection) fail('stageDelivery accepted a retired operational config reference');
  if (!rejection.message.includes('README.md:3: retired-config-outside-migration')) {
    fail(`stageDelivery config-guard diagnostic was not actionable:\n${rejection.message}`);
  }
  if (!readFileSync(join(staged, 'README.md'), 'utf8').includes('effective-flow:delivery-footer')) {
    fail('stageDelivery config guard did not evaluate the transformed documentation payload');
  }
}

// Plants each kind of native output in a copy of the build and requires the layout check of the build
// output and of the archive to refuse it.
function assertNativeOutputIsRejected(dist, temp) {
  const skill = join('portable', 'effective-flow');
  for (const [path, expected] of [
    [join('claude', 'effective-flow', 'SKILL.md'), 'distribution targets mismatch'],
    [
      join('codex', 'agents', 'effective-flow-code-validator.toml'),
      'distribution targets mismatch',
    ],
    [
      join('portable', 'agents', 'effective-flow-code-validator.md'),
      'portable distribution mismatch',
    ],
    [join(skill, 'native-agent-inventory.json'), 'portable skill entries mismatch'],
    [join(skill, 'scripts', 'native-agent-inventory.json'), 'native agent inventory'],
    [join(skill, 'workers', 'effective-flow-code-validator.toml'), 'native agent sidecar'],
  ]) {
    const planted = join(temp, 'native-output');
    cpSync(dist, planted, { recursive: true });
    mkdirSync(dirname(join(planted, path)), { recursive: true });
    writeFileSync(join(planted, path), 'native output\n');
    const archive = join(temp, 'native-output.tar.gz');
    run('tar', ['-czf', archive, '-C', planted, '.']);
    for (const [label, check] of [
      ['build output', () => assertBuiltLayout(planted)],
      ['archive', () => assertArchiveLayout(archive)],
    ]) {
      let rejection;
      try {
        check();
      } catch (error) {
        rejection = error;
      }
      if (!rejection?.message.includes(expected))
        fail(`the ${label} check did not refuse native output ${path}: ${rejection?.message}`);
    }
    rmSync(planted, { recursive: true, force: true });
    rmSync(archive);
  }
}

function offlineSmoke() {
  run(process.execPath, ['build.mjs']);
  const dist = join(ROOT_DIR, 'dist');
  assertBuiltLayout(dist);

  const temp = mkdtempSync(join(tmpdir(), 'effective-flow-distribution-smoke-'));
  try {
    const delivery = join(temp, 'delivery');
    cpSync(join(ROOT_DIR, 'docs'), join(delivery, 'old-docs'), { recursive: true });
    writeFileSync(join(delivery, 'LICENSE'), 'stale managed license\n');
    for (const path of TRUSTED_AUTOMATION) {
      const stale = join(delivery, path);
      mkdirSync(dirname(stale), { recursive: true });
      writeFileSync(stale, 'stale managed automation\n');
    }
    stageDelivery(delivery, 'sebastian-software/effective-flow', 'develop');
    assertDeliveryLayout(delivery, join(dist, 'portable', 'effective-flow'));
    const deliveredReadme = readFileSync(join(delivery, 'README.md'), 'utf8');
    if (!deliveredReadme.includes('oss.sebastian-software.com/main/app/assets/logo-software.svg')) {
      fail('delivery dropped the public Sebastian logo from the generated README');
    }
    stageDelivery(delivery, 'sebastian-software/effective-flow', 'develop');
    if (readFileSync(join(delivery, 'README.md'), 'utf8') !== deliveredReadme) {
      fail('re-delivery changed the themed README');
    }
    for (const sourceOnly of [
      'README.md.src',
      'mdtheme.yaml',
      'mise.toml',
      '.github/workflows/readme.yml',
    ]) {
      if (existsSync(join(delivery, sourceOnly)))
        fail(`delivery leaked source tooling: ${sourceOnly}`);
    }
    assertStageDeliveryChecksTransformedDocs(dist, temp);

    const archive = join(temp, 'effective-flow-test.tar.gz');
    run('tar', ['-czf', archive, '-C', dist, '.']);
    assertArchiveLayout(archive);
    assertNativeOutputIsRejected(dist, temp);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function managersSmoke(target) {
  let fixture;
  let delivery;
  let portableSkill;

  if (target) {
    delivery = resolve(target);
  } else {
    run(process.execPath, ['build.mjs']);
    fixture = mkdtempSync(join(tmpdir(), 'effective-flow-manager-delivery-'));
    delivery = join(fixture, 'delivery');
    portableSkill = join(ROOT_DIR, 'dist', 'portable', 'effective-flow');
    stageDelivery(delivery, 'sebastian-software/effective-flow', 'develop');
  }

  try {
    assertDeliveryLayout(delivery, portableSkill);
    runDaloSmoke(delivery);
    runSkillsCliSmoke(delivery);
  } finally {
    if (fixture) rmSync(fixture, { recursive: true, force: true });
  }
}

const [mode = 'offline', target] = process.argv.slice(2);
try {
  if (mode === 'offline') offlineSmoke();
  else if (mode === 'archive' && target) assertArchiveLayout(target);
  else if (mode === 'delivery' && target) assertDeliveryLayout(target);
  else if (mode === 'managers') managersSmoke(target);
  else
    fail(
      'usage: distribution-smoke.mjs [offline|archive <tar.gz>|delivery <dir>|managers [<dir>]]',
    );
  console.log(`distribution-smoke: ${mode} checks passed`);
} catch (error) {
  console.error(`distribution-smoke: ${error.message}`);
  process.exit(1);
}
