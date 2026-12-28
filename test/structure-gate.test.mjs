import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';

import {
  executeOperation as resolveConfig,
  resolveConfiguration,
} from '../src/scripts/config-resolve-core.mjs';
import { readActivationProof } from '../src/scripts/flow-upgrade-activation-core.mjs';
import {
  ACTIVATION_RECORD_BASENAME,
  formatActivationRecord,
} from '../src/scripts/flow-upgrade-record-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import {
  BASE_STRUCTURE_GATE_ALLOWLIST,
  CURRENT_STRUCTURE_VERSION,
  EVIDENCE_READ_TIMEOUT_MS,
  EVIDENCE_SLOTS,
  OUTCOME_CODES,
  RECOVERY_HINTS,
  SHIPPED_EVIDENCE_PROVIDERS,
  STRUCTURE_GATE_ALLOWLIST,
  STRUCTURE_GATE_ALLOWLIST_EXTENSIONS,
  STRUCTURE_OUTCOMES,
  decide,
  executeOperation,
  exitCodeFor,
  isExemptTool,
  toolsAdmittedUnder,
  validateAllowlist,
} from '../src/scripts/structure-gate-core.mjs';
import { main } from '../src/scripts/structure-gate.mjs';
import { ALLOWLISTED_BY_SCRIPT, helperRule } from '../src/scripts/claude-settings-core.mjs';
import {
  STRUCTURE_GATE_LINE_EXCEPTIONS,
  STRUCTURE_GATE_PLACEHOLDER,
  findRenderedStructureGateViolations,
  findStructureGateAllowlistViolations,
  findStructureGateWiringViolations,
  renderStructureGateLine,
  resolveStructureGatePlaceholder,
  structureGateEntries,
} from '../build-lib.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
};
const SETUP_ADR = join('docs', 'adr', 'effective-flow-project-setup.md');
const LOCAL_SETUP = join('.effective-flow', 'project-setup.md');
const ACTIVE = Object.freeze({ schemaVersion: 1, active: true });
const INACTIVE = Object.freeze({ schemaVersion: 1, active: false });
const NON_CURRENT = STRUCTURE_OUTCOMES.filter((outcome) => outcome !== 'current');

// ---------------------------------------------------------------------------------------------
// Fixtures

function git(root, ...args) {
  const result = spawnSync('git', ['-C', root, ...args], { env: GIT_ENV, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function tempDir(t) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-structure-gate-')));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function write(root, path, content) {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

function setupDocument(rows) {
  const table = rows.map(([key, value]) => `| ${key} | ${value} |`).join('\n');
  return `# Effective Flow project setup\n\n## Status\n\nActive\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n${table}\n`;
}

// A committed repository whose project-setup ADR carries `rows`, or none when `rows` is null.
function repository(t, rows = [['review.profile', 'focused']]) {
  const base = tempDir(t);
  const root = join(base, 'main');
  mkdirSync(root);
  git(root, 'init', '--quiet', '--initial-branch=main');
  write(root, 'README.md', '# Product\n');
  if (rows) write(root, SETUP_ADR, setupDocument(rows));
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'fixture');
  return { base, root };
}

// Every file below `root` outside `.git`, with its bytes, so a test can prove nothing was written.
function snapshot(root) {
  const files = {};
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else files[relative(root, path)] = readFileSync(path, 'utf8');
    }
  };
  visit(root);
  return { files, status: git(root, 'status', '--porcelain', '--ignored') };
}

// A test-only evidence provider for isolated outcome tests.
function provider(status, { slot = 'activation-record', seen = [] } = {}) {
  return {
    id: `test-${slot}-${status}`,
    slot,
    read: async (context) => {
      seen.push(context);
      if (status === 'throw') throw new Error('evidence store unreadable');
      return { status };
    },
  };
}

async function preflight(cwd, tool, deps = {}) {
  const envelope = await executeOperation(
    'preflight',
    { cwd, tool },
    { activation: ACTIVE, runner: createProcessRunner(), ...deps },
  );
  assert.equal(envelope.ok, true, JSON.stringify(envelope));
  return envelope.data;
}

// ---------------------------------------------------------------------------------------------
// The configuration path

// Invariant: `structure.version` is read through the existing configuration resolver, which owns
// its value rule (a positive integer) and reports anything else as invalid.
test('config-resolve validates structure.version as a positive integer', async (t) => {
  for (const [raw, expected] of [
    ['2', { state: 'set', version: 2 }],
    ['0', { state: 'invalid' }],
    ['two', { state: 'invalid' }],
    ['-1', { state: 'invalid' }],
    ['2.0', { state: 'invalid' }],
  ]) {
    const { root } = repository(t, [['structure.version', raw]]);
    const envelope = await resolveConfig('resolve', { cwd: root, tool: 'build' });
    assert.equal(envelope.ok, true, JSON.stringify(envelope));
    const entry = envelope.data.values['structure.version'];
    assert.equal(entry.state, expected.state, raw);
    assert.equal(entry.version, expected.version, raw);
    const invalid = envelope.data.diagnostics.some(
      (d) => d.code === 'invalid-value' && d.key === 'structure.version',
    );
    assert.equal(invalid, expected.state === 'invalid', raw);
  }
});

// ---------------------------------------------------------------------------------------------
// Resolver outcomes

// Invariant: an unmigrated (legacy) repository is `migration-required`, decided before any write.
test('a legacy-structure repository yields migration-required and writes nothing', async (t) => {
  const { root } = repository(t);
  const before = snapshot(root);
  const data = await preflight(root, 'build');
  assert.equal(data.outcome, 'migration-required');
  assert.equal(data.code, 'STRUCTURE_MIGRATION_REQUIRED');
  assert.equal(data.reason, 'structure-version-absent');
  assert.equal(data.recoveryHint, RECOVERY_HINTS['migration-required']);
  assert.equal(data.decision, 'stop');
  assert.deepEqual(snapshot(root), before);
});

test('an existing product without any Flow history yields migration-required', async (t) => {
  const { root } = repository(t, null);
  const data = await preflight(root, 'fix');
  assert.equal(data.outcome, 'migration-required');
  assert.equal(data.decision, 'stop');
});

// Invariant: a version value alone is never proof of activation.
test('a current version value without evidence yields migration-required', async (t) => {
  const { root } = repository(t, [['structure.version', String(CURRENT_STRUCTURE_VERSION)]]);
  assert.deepEqual(
    SHIPPED_EVIDENCE_PROVIDERS.map(({ id, slot }) => ({ id, slot })),
    [
      { id: 'greenfield-setup', slot: 'setup-proof' },
      { id: 'activation-record', slot: 'activation-record' },
    ],
  );
  const shipped = await preflight(root, 'build');
  assert.equal(shipped.outcome, 'migration-required');
  assert.equal(shipped.reason, 'activation-evidence-absent');
  const absent = await preflight(root, 'build', { providers: [provider('absent')] });
  assert.equal(absent.outcome, 'migration-required');
  assert.deepEqual(absent.evidence, [
    { slot: 'activation-record', provider: 'test-activation-record-absent', status: 'absent' },
  ]);
  assert.equal(absent.decision, 'stop');
});

const RECORD = 'docs/system/' + ACTIVATION_RECORD_BASENAME;
const RECORDED_FILE = 'docs/system/index.md';

function migrationRepository(t, rows = []) {
  return repository(t, [['structure.version', '2'], ...rows]);
}

function recordMigration(root, route = 'pr', edit = (value) => value, systemDir = 'docs/system') {
  const recordPath = systemDir + '/' + ACTIVATION_RECORD_BASENAME;
  const systemEntry = systemDir + '/index.md';
  write(root, systemEntry, '# Migrated structure\n');
  const blob = git(root, 'hash-object', systemEntry);
  const text = formatActivationRecord(
    {
      schema: 1,
      structureVersion: 2,
      route,
      target: 'origin/main',
      objectFormat: 'sha1',
      view: 'Confirm migration.',
      withheld: null,
      files: [{ path: systemEntry, blob }],
      decisions: [],
      details: [],
    },
    {
      recordPath,
      confinement: { directories: [systemDir], files: [] },
      ...(route === 'local-merge' ? { confirmation: 'a'.repeat(64) } : {}),
    },
  );
  write(root, recordPath, edit(text));
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'Migration');
  return text;
}

function setRemoteRef(root, branch = 'main', at = 'HEAD') {
  git(root, 'update-ref', 'refs/remotes/origin/' + branch, at);
}

test('visible proof ignores the candidate branch until the remote-tracking base has its record', async (t) => {
  const { root } = migrationRepository(t);
  setRemoteRef(root);
  recordMigration(root);
  const before = snapshot(root);
  const unmerged = await preflight(root, 'build');
  assert.equal(unmerged.outcome, 'migration-required');
  assert.match(unmerged.recoveryHint, /fetch, or merge the migration/);
  setRemoteRef(root);
  const merged = await preflight(root, 'build');
  assert.equal(merged.outcome, 'current');
  assert.equal(merged.decision, 'proceed');
  assert.deepEqual(snapshot(root), before);
});

test('visible proof asks for a re-stamp when the target record has a mismatched digest', async (t) => {
  const { root } = migrationRepository(t);
  recordMigration(root, 'pr', (record) => record.replace('origin/main', 'origin/wrong'));
  setRemoteRef(root);
  const result = await preflight(root, 'build');
  assert.equal(result.outcome, 'migration-required');
  assert.match(result.recoveryHint, /re-stamp or rebuild/);
});

test('the configured layout and local origin default determine the record path and target', async (t) => {
  const { root } = migrationRepository(t, [['system.dir', 'handbook/architecture']]);
  recordMigration(root, 'pr', undefined, 'handbook/architecture');
  setRemoteRef(root, 'develop');
  git(root, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/develop');
  assert.equal((await preflight(root, 'build')).outcome, 'current');
});

test('the local-merge route proves from the local base first, then its remote-tracking counterpart', async (t) => {
  const { root } = migrationRepository(t, [
    ['delivery.baseBranch', 'origin/main'],
    ['delivery.completion', 'merge'],
  ]);
  recordMigration(root, 'local-merge');
  setRemoteRef(root, 'main', 'HEAD^');
  const configuration = await resolveConfiguration({ cwd: root, tool: 'setup' });
  const runner = createProcessRunner();
  const calls = [];
  assert.deepEqual(
    await readActivationProof(configuration, {
      runner(call) {
        calls.push(call);
        return runner(call);
      },
    }),
    { status: 'proved' },
  );
  assert.equal(
    calls.some(({ args }) => args.some((arg) => arg.includes('refs/remotes/origin/main'))),
    false,
  );
  git(root, 'switch', '-qc', 'candidate');
  git(root, 'branch', '-f', 'main', 'HEAD^');
  setRemoteRef(root);
  assert.equal((await preflight(root, 'build')).outcome, 'current');
  setRemoteRef(root, 'main', 'HEAD^');
  const stale = await preflight(root, 'build');
  assert.equal(stale.outcome, 'migration-required');
  assert.match(stale.recoveryHint, /fast-forward the local `main`/);
});

// The reads one proof may share: the object format and reads addressed by a full object ID.
function proofCommand(call) {
  return call.args.slice(call.args.indexOf('--literal-pathspecs') + 1);
}

function isImmutableRead(command) {
  return (
    command[0] === 'cat-file' ||
    command[0] === 'ls-tree' ||
    (command[0] === 'rev-parse' && command[1] === '--show-object-format')
  );
}

async function recordedProof(root) {
  const configuration = await resolveConfiguration({ cwd: root, tool: 'setup' });
  const runner = createProcessRunner();
  const commands = [];
  const proof = await readActivationProof(configuration, {
    runner(call) {
      commands.push(proofCommand(call));
      return runner(call);
    },
  });
  return { proof, commands };
}

const LOCAL_MERGE_BASE = [
  ['delivery.baseBranch', 'origin/main'],
  ['delivery.completion', 'merge'],
];

test('one proof reads no immutable Git object twice when the local and remote base are the same commit, and still resolves both refs', async (t) => {
  const { root } = migrationRepository(t, LOCAL_MERGE_BASE);
  recordMigration(root, 'pr');
  setRemoteRef(root);
  const { proof, commands } = await recordedProof(root);
  assert.deepEqual(proof, { status: 'proved' });
  const immutable = commands.filter(isImmutableRead).map((command) => command.join(' '));
  assert.ok(immutable.length > 0);
  assert.equal(new Set(immutable).size, immutable.length);
  const refs = commands
    .filter((command) => command.includes('--end-of-options'))
    .map((command) => command.at(-1));
  assert.deepEqual(refs, ['refs/heads/main^{commit}', 'refs/remotes/origin/main^{commit}']);
});

test('local and remote base with different activation records share only the object format and each record is judged on its own', async (t) => {
  const { root } = migrationRepository(t, LOCAL_MERGE_BASE);
  git(root, 'switch', '-qc', 'remote-side');
  recordMigration(root, 'pr', (record) => record.replace('origin/main', 'origin/wrong'));
  const remoteBlob = git(root, 'rev-parse', 'HEAD:docs/system/' + ACTIVATION_RECORD_BASENAME);
  setRemoteRef(root);
  git(root, 'switch', '-q', 'main');
  recordMigration(root, 'pr');
  const localBlob = git(root, 'rev-parse', 'HEAD:docs/system/' + ACTIVATION_RECORD_BASENAME);
  assert.notEqual(localBlob, remoteBlob);
  const { proof, commands } = await recordedProof(root);
  assert.equal(proof.status, 'absent');
  assert.equal(proof.reason, 'invalid-record');
  const text = commands.map((command) => command.join(' '));
  assert.equal(text.filter((command) => command === 'rev-parse --show-object-format').length, 1);
  for (const blob of [localBlob, remoteBlob]) {
    assert.equal(text.filter((command) => command === 'cat-file blob ' + blob).length, 1);
    assert.equal(text.filter((command) => command === 'cat-file -s ' + blob).length, 1);
  }
  assert.equal(text.filter((command) => command.startsWith('ls-tree ')).length >= 2, true);
});

test('one proof stops as unreadable when its shared budget runs out before a cached read', async (t) => {
  const { root } = migrationRepository(t, LOCAL_MERGE_BASE);
  // An invalid record on the same commit: after its ref read, the remote pass needs only cached
  // answers, so no later runner call can notice the expired budget.
  recordMigration(root, 'pr', (record) => record.replace('origin/main', 'origin/wrong'));
  setRemoteRef(root);
  const configuration = await resolveConfiguration({ cwd: root, tool: 'setup' });
  const runner = createProcessRunner();
  let clock = 0;
  t.mock.method(performance, 'now', () => clock);
  // Together the steps exceed the shared 3900 ms, but neither pass exceeds its own 3900 ms.
  const steps = { 'refs/heads/main^{commit}': 2000, 'refs/remotes/origin/main^{commit}': 2500 };
  const commands = [];
  const proof = await readActivationProof(configuration, {
    async runner(call) {
      const command = proofCommand(call);
      commands.push(command);
      const result = await runner({ ...call, timeoutMs: 30_000 });
      clock += steps[command.at(-1)] ?? 0;
      return result;
    },
  });
  assert.equal(clock, 4500);
  assert.equal(commands.at(-1).at(-1), 'refs/remotes/origin/main^{commit}');
  assert.deepEqual(proof, {
    status: 'unreadable',
    reason: 'git-read-budget-exceeded',
    hint: 'fetch, or unshallow',
  });
});

test('a configured activation target takes priority and a deleted target falls back to the delivery base', async (t) => {
  const { root } = migrationRepository(t, [
    ['delivery.baseBranch', 'origin/main'],
    ['structure.activationTarget', 'origin/pilot'],
  ]);
  setRemoteRef(root);
  recordMigration(root);
  setRemoteRef(root, 'pilot');
  rmSync(join(root, RECORD));
  assert.equal((await preflight(root, 'build')).outcome, 'current');
  git(root, 'update-ref', '-d', 'refs/remotes/origin/pilot');
  const missing = await preflight(root, 'build');
  assert.equal(missing.outcome, 'evidence-unavailable');
  assert.match(missing.recoveryHint, /origin\/pilot/);
  setRemoteRef(root);
  assert.equal((await preflight(root, 'build')).outcome, 'current');
});

test('malformed activation target configuration blocks even the migration tool', async (t) => {
  const { root } = migrationRepository(t, [['structure.activationTarget', 'local/pilot']]);
  const result = await preflight(root, 'flow-upgrade');
  assert.equal(result.outcome, 'unsupported');
  assert.equal(result.decision, 'stop');
});

test('a working record with a missing target requires fetch or unshallow', async (t) => {
  const { root } = migrationRepository(t, [['delivery.baseBranch', 'origin/main']]);
  recordMigration(root);
  const result = await preflight(root, 'build');
  assert.equal(result.outcome, 'evidence-unavailable');
  assert.match(result.recoveryHint, /fetch, or unshallow/);
});

test('visible proof ignores a working record when the resolved configuration is hidden', async (t) => {
  const { root } = migrationRepository(t);
  recordMigration(root);
  setRemoteRef(root);
  write(
    root,
    LOCAL_SETUP,
    setupDocument([
      ['visibility', 'hidden'],
      ['structure.version', '2'],
    ]),
  );
  const result = await preflight(root, 'build');
  assert.equal(result.visibility, 'hidden');
  assert.equal(result.outcome, 'migration-required');
});

test('later changes require history when the current target tree differs from the record', async (t) => {
  const { base, root } = migrationRepository(t);
  recordMigration(root);
  write(root, RECORDED_FILE, 'A later edit');
  git(root, 'commit', '-qam', 'Edit after migration');
  setRemoteRef(root);
  assert.equal((await preflight(root, 'build')).outcome, 'current');
  const shallow = join(base, 'shallow');
  git(base, 'clone', '-q', '--depth=1', pathToFileURL(root).href, shallow);
  const result = await preflight(shallow, 'build');
  assert.equal(result.outcome, 'evidence-unavailable');
  assert.match(result.recoveryHint, /fetch, or unshallow/);
});

test('visible proof uses partial-clone tree IDs and never lazily fetches a missing object', async (t) => {
  const { base, root } = migrationRepository(t);
  const record = recordMigration(root);
  git(root, 'config', 'uploadpack.allowFilter', 'true');
  const partial = join(base, 'partial');
  git(
    base,
    'clone',
    '-q',
    '--no-checkout',
    '--filter=blob:none',
    pathToFileURL(root).href,
    partial,
  );
  write(partial, SETUP_ADR, readFileSync(join(root, SETUP_ADR)));
  write(partial, RECORD, record);
  const before = snapshot(partial);
  const configuration = await resolveConfiguration({ cwd: partial, tool: 'setup' });
  const runner = createProcessRunner();
  const proof = () =>
    readActivationProof(configuration, {
      runner(call) {
        assert.equal(call.env.GIT_NO_LAZY_FETCH, '1');
        assert.equal(call.env.GIT_ALLOW_PROTOCOL, '');
        assert.ok(
          ['rev-parse', 'cat-file', 'ls-tree', 'log'].includes(
            call.args[2] === '--literal-pathspecs' ? call.args[3] : call.args[2],
          ),
        );
        return runner(call);
      },
    });
  assert.equal((await proof()).status, 'unreadable');
  git(partial, 'hash-object', '-w', RECORD);
  assert.deepEqual(await proof(), { status: 'proved' });
  assert.deepEqual(snapshot(partial), before);
});

test('an old version yields migration-required; malformed, ambiguous or future metadata yields unsupported', async (t) => {
  const cases = [
    [[['structure.version', '1']], 'migration-required', 'structure-version-old'],
    [[['structure.version', 'banana']], 'unsupported', 'structure-version-malformed'],
    [
      [
        ['structure.version', '2'],
        ['structure.version', '2'],
      ],
      'unsupported',
      'structure-version-malformed',
    ],
    [
      [['structure.version', String(CURRENT_STRUCTURE_VERSION + 1)]],
      'unsupported',
      'structure-version-future',
    ],
  ];
  for (const [rows, outcome, reason] of cases) {
    const { root } = repository(t, rows);
    // A proving provider never rescues metadata that is not the current version.
    const data = await preflight(root, 'review', { providers: [provider('proved')] });
    assert.equal(data.outcome, outcome, reason);
    assert.equal(data.reason, reason);
    assert.equal(data.code, OUTCOME_CODES[outcome]);
    assert.equal(data.decision, 'stop');
    assert.deepEqual(data.evidence, [], 'no provider is asked for non-current metadata');
  }
});

test('an unreadable configuration source fails closed as unsupported', async (t) => {
  const { root } = repository(t, null);
  mkdirSync(join(root, '.effective-flow'));
  writeFileSync(join(root, '.effective-flow', 'config.json'), '{ not json');
  const data = await preflight(root, 'build');
  assert.equal(data.outcome, 'unsupported');
  assert.equal(data.reason, 'configuration-invalid');
  assert.equal(data.decision, 'stop');
});

test('unreadable activation evidence yields evidence-unavailable', async (t) => {
  const { root } = repository(t, [['structure.version', '2']]);
  for (const evidence of [
    [provider('unreadable')],
    [provider('throw')],
    [{ id: 'garbage', slot: 'setup-proof', read: async () => ({ status: 'maybe' }) }],
    // Fail closed: one unreadable provider outweighs another one's proof.
    [provider('proved', { slot: 'setup-proof' }), provider('unreadable')],
  ]) {
    const data = await preflight(root, 'build', { providers: evidence });
    assert.equal(data.outcome, 'evidence-unavailable');
    assert.equal(data.code, 'STRUCTURE_EVIDENCE_UNAVAILABLE');
    assert.equal(data.reason, 'activation-evidence-unreadable');
    assert.equal(data.decision, 'stop');
  }
});

// Invariant: each provider read is bounded; a read that never settles is unreadable, so evidence
// fails closed instead of hanging the preflight.
test('a provider read that never settles times out as evidence-unavailable', async (t) => {
  const { root } = repository(t, [['structure.version', '2']]);
  assert.ok(Number.isSafeInteger(EVIDENCE_READ_TIMEOUT_MS) && EVIDENCE_READ_TIMEOUT_MS > 0);
  const hanging = {
    id: 'test-hanging',
    slot: 'activation-record',
    read: () => new Promise(() => {}),
  };
  const data = await preflight(root, 'build', { providers: [hanging], evidenceTimeoutMs: 20 });
  assert.equal(data.outcome, 'evidence-unavailable');
  assert.equal(data.reason, 'activation-evidence-unreadable');
  assert.deepEqual(data.evidence, [
    { slot: 'activation-record', provider: 'test-hanging', status: 'unreadable' },
  ]);
  assert.equal(data.decision, 'stop');
});

test('the CLI runner bounds evidence subprocesses and preserves the sanitized environment', async (t) => {
  const { root } = repository(t, [['structure.version', '2']]);
  let timed;
  let oversized;
  let environment;
  const provider = {
    id: 'cli-runner-probe',
    slot: 'activation-record',
    async read(_input, { runner }) {
      const call = { executable: process.execPath, cwd: root, env: {} };
      timed = await runner({ ...call, args: ['-e', 'setTimeout(() => {}, 400)'], timeoutMs: 100 });
      oversized = await runner({
        ...call,
        args: ['-e', 'process.stdout.write("over budget")'],
        acceptOutput: () => false,
      });
      const probe = 'Object.hasOwn(process.env, "PATH") ? process.exit(1) : process.exit(0)';
      environment = await runner({ ...call, args: ['-e', probe] });
      return { status: 'unreadable' };
    },
  };
  const envelope = await main(['preflight'], {
    input: { cwd: root, tool: 'build' },
    stdout: { write() {} },
    deps: { activation: ACTIVE, providers: [provider] },
  });
  assert.equal(envelope.data.outcome, 'evidence-unavailable');
  assert.equal(timed?.signal, 'SIGTERM');
  assert.equal(oversized?.outputLimited, true);
  assert.equal(environment?.status, 0);
});

test('the test-only provider proves activation: current proceeds', async (t) => {
  const { root } = repository(t, [['structure.version', '2']]);
  const seen = [];
  const data = await preflight(root, 'build', { providers: [provider('proved', { seen })] });
  assert.equal(data.outcome, 'current');
  assert.equal(data.code, null);
  assert.equal(data.recoveryHint, null);
  assert.equal(data.active, true);
  assert.equal(data.decision, 'proceed');
  assert.equal(data.wouldBlock, false);
  assert.equal(seen.length, 1);
  const { values, ...roots } = seen[0];
  assert.deepEqual(roots, {
    checkoutRoot: root,
    runtimeStateRoot: root,
    visibility: 'standard',
    structureVersion: 2,
    source: { path: join(root, SETUP_ADR), step: 2 },
  });
  // The provider sees the resolved values, frozen so a read can change nothing.
  assert.equal(values['structure.version'].version, 2);
  assert.ok(Object.isFrozen(seen[0]) && Object.isFrozen(seen[0].source));
  assert.ok(Object.isFrozen(values['structure.version']));
});

// ---------------------------------------------------------------------------------------------
// The greenfield setup proof (setup-proof slot)

// Invariant: the shipped provider proves activation exactly for a valid
// `structure.initialization | greenfield` row; an unset row is absent, an invalid one unreadable.
test('the greenfield setup proof is proved, absent or unreadable by its row', async (t) => {
  const current = String(CURRENT_STRUCTURE_VERSION);
  const cases = [
    [[['structure.initialization', 'greenfield']], 'proved', 'current', 'activation-proved'],
    [[], 'absent', 'migration-required', 'activation-evidence-absent'],
    [
      [['structure.initialization', 'brownfield']],
      'unreadable',
      'evidence-unavailable',
      'activation-evidence-unreadable',
    ],
  ];
  for (const [rows, status, outcome, reason] of cases) {
    const { root } = repository(t, [['structure.version', current], ...rows]);
    const data = await preflight(root, 'build');
    assert.deepEqual(data.evidence, [
      { slot: 'setup-proof', provider: 'greenfield-setup', status },
      { slot: 'activation-record', provider: 'activation-record', status: 'absent' },
    ]);
    assert.equal(data.outcome, outcome, status);
    assert.equal(data.reason, reason, status);
    assert.equal(data.decision, outcome === 'current' ? 'proceed' : 'stop');
  }
});

// Invariant: the proof never rescues a structure version that is not current.
test('the greenfield row without the current version is not proof', async (t) => {
  for (const [rows, outcome] of [
    [[['structure.initialization', 'greenfield']], 'migration-required'],
    [
      [
        ['structure.version', '1'],
        ['structure.initialization', 'greenfield'],
      ],
      'migration-required',
    ],
  ]) {
    const { root } = repository(t, rows);
    const data = await preflight(root, 'build');
    assert.equal(data.outcome, outcome);
    assert.deepEqual(data.evidence, []);
  }
});

// Invariant: with the gate forced active, a greenfield repository is admitted to every tool and a
// repository without the proof row stops.
test('active gate: a greenfield repository proceeds, one without the row stops', async (t) => {
  const current = String(CURRENT_STRUCTURE_VERSION);
  const greenfield = repository(t, [
    ['structure.version', current],
    ['structure.initialization', 'greenfield'],
  ]);
  const plain = repository(t, [['structure.version', current]]);
  for (const tool of ['build', 'plan', 'concept']) {
    const admitted = await preflight(greenfield.root, tool, { activation: ACTIVE });
    assert.equal(admitted.outcome, 'current');
    assert.equal(admitted.decision, 'proceed');
    const stopped = await preflight(plain.root, tool, { activation: ACTIVE });
    assert.equal(stopped.outcome, 'migration-required');
    assert.equal(stopped.decision, 'stop');
  }
});

test('hidden mode: the greenfield proof in the local configuration proves activation', async (t) => {
  const { root } = repository(t, null);
  write(
    root,
    LOCAL_SETUP,
    setupDocument([
      ['visibility', 'hidden'],
      ['structure.version', String(CURRENT_STRUCTURE_VERSION)],
      ['structure.initialization', 'greenfield'],
    ]),
  );
  const data = await preflight(root, 'build');
  assert.equal(data.visibility, 'hidden');
  assert.equal(data.outcome, 'current');
});

test('each non-current outcome carries its own code and recovery hint', () => {
  const codes = NON_CURRENT.map((outcome) => OUTCOME_CODES[outcome]);
  assert.equal(new Set(codes).size, NON_CURRENT.length);
  assert.ok(codes.every((code) => typeof code === 'string' && code.startsWith('STRUCTURE_')));
  const hints = NON_CURRENT.map((outcome) => RECOVERY_HINTS[outcome]);
  assert.equal(new Set(hints).size, NON_CURRENT.length);
  assert.deepEqual(EVIDENCE_SLOTS, ['setup-proof', 'activation-record']);
});

test('a provider without a declared slot is refused', async (t) => {
  const { root } = repository(t, [['structure.version', '2']]);
  const envelope = await executeOperation(
    'preflight',
    { cwd: root, tool: 'build' },
    { activation: ACTIVE, providers: [{ id: 'rogue', slot: 'anything', read: async () => ({}) }] },
  );
  assert.equal(envelope.ok, false);
  assert.equal(envelope.error.code, 'INTERNAL_ERROR');
});

test('hidden configuration: the local file decides the outcome', async (t) => {
  const { root } = repository(t, null);
  write(root, LOCAL_SETUP, setupDocument([['visibility', 'hidden']]));
  const legacy = await preflight(root, 'build');
  assert.equal(legacy.visibility, 'hidden');
  assert.equal(legacy.outcome, 'migration-required');

  write(
    root,
    LOCAL_SETUP,
    setupDocument([
      ['visibility', 'hidden'],
      ['structure.version', '2'],
    ]),
  );
  const seen = [];
  const current = await preflight(root, 'build', { providers: [provider('proved', { seen })] });
  assert.equal(current.outcome, 'current');
  assert.equal(seen[0].visibility, 'hidden');
});

test('two linked worktrees resolve the same outcome from their own checkout', async (t) => {
  const { base, root } = repository(t, [['structure.version', '2']]);
  const first = join(base, 'first');
  const second = join(base, 'second');
  git(root, 'worktree', 'add', '--quiet', '-b', 'first', first);
  git(root, 'worktree', 'add', '--quiet', '-b', 'second', second);
  for (const linked of [first, second]) {
    const seen = [];
    const data = await preflight(linked, 'build', { providers: [provider('proved', { seen })] });
    assert.equal(data.outcome, 'current');
    assert.equal(data.checkoutRoot, realpathSync(linked));
    assert.equal(seen[0].runtimeStateRoot, root);
    const unproved = await preflight(linked, 'build');
    assert.equal(unproved.outcome, 'migration-required');
  }
});

// Invariant: local delivery configuration (`delivery.completion: merge`, a local
// `delivery.baseBranch`) has no bearing on the structure outcome.
test('local delivery configuration yields the same outcome as the standard fixture', async (t) => {
  const delivery = [
    ['delivery.completion', 'merge'],
    ['delivery.baseBranch', 'main'],
  ];
  const pick = ({ outcome, reason, code, decision }) => ({ outcome, reason, code, decision });
  const standard = await preflight(repository(t).root, 'build');
  assert.equal(standard.outcome, 'migration-required');
  const local = await preflight(
    repository(t, [['review.profile', 'focused'], ...delivery]).root,
    'build',
  );
  assert.deepEqual(pick(local), pick(standard));
  const versioned = [['structure.version', '2']];
  const standardRoot = repository(t, versioned).root;
  const localRoot = repository(t, [...versioned, ...delivery]).root;
  for (const providers of [[], [provider('proved')]]) {
    assert.deepEqual(
      pick(await preflight(localRoot, 'build', { providers })),
      pick(await preflight(standardRoot, 'build', { providers })),
    );
  }
});

// ---------------------------------------------------------------------------------------------
// Allowlist

const TOOL_SOURCES = readdirSync(join(ROOT, 'src', 'tools'))
  .filter((file) => file.endsWith('.md'))
  .map((file) => file.slice(0, -3))
  .sort();

// Invariant: the base tools run under every outcome, and flow-upgrade admits only repairable
// migration and evidence outcomes.
const ALWAYS_ADMITTED = ['setup', 'version', 'cleanup', 'focus'];
test('flow-upgrade is the only extension to the every-outcome allowlist', () => {
  assert.deepEqual(
    STRUCTURE_GATE_ALLOWLIST.map(({ tool }) => tool),
    [...ALWAYS_ADMITTED, 'flow-upgrade'],
  );
  assert.deepEqual(STRUCTURE_GATE_ALLOWLIST_EXTENSIONS, [
    { tool: 'flow-upgrade', outcomes: ['migration-required', 'evidence-unavailable'] },
  ]);
  for (const outcome of NON_CURRENT) {
    for (const tool of TOOL_SOURCES) {
      const exempt = ALWAYS_ADMITTED.includes(tool);
      const allowed = exempt || (tool === 'flow-upgrade' && outcome !== 'unsupported');
      const result = decide({ tool, outcome, active: true });
      assert.equal(result.decision, allowed ? 'proceed' : 'stop', `${tool} under ${outcome}`);
      assert.equal(result.wouldBlock, !allowed);
      assert.equal(isExemptTool(tool), exempt);
    }
  }
  for (const tool of TOOL_SOURCES) {
    assert.equal(decide({ tool, outcome: 'current', active: true }).decision, 'proceed');
  }
});

// Invariant: the migration hint and the outcome fragment name exactly the tools the allowlist
// admits, so an allowlist change cannot leave either stale.
test('the migration hint and the fragment list the allowlist tools', () => {
  const everyOutcome = STRUCTURE_GATE_ALLOWLIST.map(({ tool }) => tool).filter((tool) =>
    isExemptTool(tool),
  );
  const fragment = readFileSync(join(ROOT, 'src', 'shared', 'structure-gate.md'), 'utf8').replace(
    /\s+/g,
    ' ',
  );
  const listed = /only ((?:`[a-z-]+`(?:, | and )?)+) run under every outcome/.exec(fragment);
  assert.ok(listed, 'the fragment lists the every-outcome tools');
  assert.deepEqual(
    [...listed[1].matchAll(/`([a-z-]+)`/g)].map((match) => match[1]),
    everyOutcome,
  );
  const hint = /until then only (.+) run\.$/.exec(RECOVERY_HINTS['migration-required']);
  assert.ok(hint, RECOVERY_HINTS['migration-required']);
  assert.deepEqual(hint[1].split(/, | and /), toolsAdmittedUnder('migration-required'));
  assert.deepEqual(toolsAdmittedUnder('migration-required'), [...ALWAYS_ADMITTED, 'flow-upgrade']);
});

test('an alias is gated as the tool it forwards to', async (t) => {
  const { root } = repository(t);
  const data = await preflight(root, 'pr-review');
  assert.equal(data.requestedTool, 'pr-review');
  assert.equal(data.tool, 'merge-gate');
  assert.equal(data.decision, 'stop');
});

test('a synonym is gated as the tool it runs', async (t) => {
  const { root } = repository(t);
  const data = await preflight(root, 'migrate');
  assert.equal(data.requestedTool, 'migrate');
  assert.equal(data.tool, 'maintain');
  assert.equal(data.decision, 'stop');
  assert.deepEqual({ ...data, requestedTool: 'maintain' }, await preflight(root, 'maintain'));
});

// Invariant: later packages extend admissions only through allowlist entries of the same shape.
test('the allowlist extension point admits per outcome and refuses malformed entries', () => {
  const extended = validateAllowlist([
    ...BASE_STRUCTURE_GATE_ALLOWLIST,
    { tool: 'concept', outcomes: ['migration-required'] },
  ]);
  assert.equal(
    decide({ tool: 'concept', outcome: 'migration-required', active: true, allowlist: extended })
      .decision,
    'proceed',
  );
  assert.equal(
    decide({ tool: 'concept', outcome: 'unsupported', active: true, allowlist: extended }).decision,
    'stop',
  );
  assert.equal(isExemptTool('concept', extended), false);
  assert.throws(() =>
    validateAllowlist([
      ...BASE_STRUCTURE_GATE_ALLOWLIST,
      { tool: 'setup', outcomes: ['unsupported'] },
    ]),
  );
  assert.throws(() => validateAllowlist([{ tool: 'concept', outcomes: ['current'] }]));
  assert.throws(() => validateAllowlist([{ tool: 'concept', outcomes: [] }]));
});

// ---------------------------------------------------------------------------------------------
// Activation

// Invariant: only the build-time constant activates the gate; no input field, argv, environment
// variable or configuration key does.
test('no input field, argument, environment variable or configuration key activates the gate', async (t) => {
  const { root } = repository(t, [
    ['structureGate.active', 'true'],
    ['structure.gate', 'active'],
  ]);
  const env = {
    ...process.env,
    STRUCTURE_GATE_ACTIVE: 'true',
    EFFECTIVE_FLOW_STRUCTURE_GATE: 'active',
  };
  const data = await preflight(root, 'build', { activation: INACTIVE, env });
  assert.equal(data.active, false);
  assert.equal(data.outcome, 'migration-required');
  assert.equal(data.decision, 'proceed');

  const field = await executeOperation(
    'preflight',
    { cwd: root, tool: 'build', active: true },
    { activation: INACTIVE },
  );
  assert.equal(field.ok, false);
  assert.equal(field.error.code, 'INVALID_INPUT');

  const lines = [];
  const codes = [];
  await main(['preflight', '--active'], {
    input: { cwd: root, tool: 'build' },
    stdout: { write: (line) => lines.push(line) },
    stderr: { write: () => {} },
    setExitCode: (code) => codes.push(code),
    deps: { activation: INACTIVE },
  });
  assert.equal(JSON.parse(lines[0]).error.code, 'INVALID_INPUT');
  assert.deepEqual(codes, [2]);

  // The runtime never reads activation from the environment.
  for (const script of ['structure-gate.mjs', 'structure-gate-core.mjs']) {
    const text = readFileSync(join(ROOT, 'src', 'scripts', script), 'utf8');
    assert.doesNotMatch(text, /env\.[A-Z_]*(?:ACTIVE|GATE)/, script);
  }
  const build = readFileSync(join(ROOT, 'build.mjs'), 'utf8');
  const declarations = build.match(/\bSTRUCTURE_GATE_ACTIVE\s*=.*$/gm);
  assert.equal(declarations?.length, 1);
  assert.match(declarations[0], /^STRUCTURE_GATE_ACTIVE = (?:true|false);$/);
});

test('a missing or malformed activation projection fails closed with exit 3', async (t) => {
  const { root } = repository(t);
  const base = tempDir(t);
  const cases = [
    join(base, 'missing.json'),
    (() => {
      const path = join(base, 'extra.json');
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, active: false, override: true }));
      return path;
    })(),
    (() => {
      const path = join(base, 'string.json');
      writeFileSync(path, JSON.stringify({ schemaVersion: 1, active: 'false' }));
      return path;
    })(),
  ];
  for (const activationPath of cases) {
    const envelope = await executeOperation(
      'preflight',
      { cwd: root, tool: 'build' },
      { activationPath },
    );
    assert.equal(envelope.ok, false);
    assert.equal(envelope.error.code, 'ACTIVATION_UNVERIFIED');
    assert.equal(exitCodeFor(envelope), 3);
  }
});

// Invariant: the inactive build reports when migration is required and lets the run proceed.
test('the inactive build lets a run in an unmigrated repository proceed', async (t) => {
  const { root } = repository(t);
  const data = await preflight(root, 'build', { activation: INACTIVE });
  assert.equal(data.outcome, 'migration-required');
  assert.equal(data.wouldBlock, true);
  assert.equal(data.decision, 'proceed');

  // The checkout itself may already have migrated. The inactive gate still lets the run proceed.
  const own = await preflight(ROOT, 'build', { activation: INACTIVE });
  assert.equal(own.decision, 'proceed');
});

test('the CLI writes one envelope line and maps invalid input to exit 2', async (t) => {
  const { root } = repository(t);
  const lines = [];
  const envelope = await main(['preflight'], {
    input: { cwd: root, tool: 'build' },
    stdout: { write: (line) => lines.push(line) },
    deps: { activation: INACTIVE },
  });
  assert.equal(lines.length, 1);
  assert.deepEqual(JSON.parse(lines[0]), envelope);
  assert.equal(envelope.data.decision, 'proceed');

  const codes = [];
  const bad = await main(['preflight'], {
    input: { cwd: 'relative/path', tool: 'build' },
    stdout: { write: () => {} },
    stderr: { write: () => {} },
    setExitCode: (code) => codes.push(code),
    deps: { activation: INACTIVE },
  });
  assert.equal(bad.error.code, 'INVALID_INPUT');
  assert.deepEqual(codes, [2]);
});

// ---------------------------------------------------------------------------------------------
// Coverage guard

const ENTRY_FIXTURE = {
  exposedTools: ['apply', 'build', 'setup'],
  aliases: [{ alias: 'old-build', replacement: 'build' }],
  workflowEdges: [
    { from: 'apply', to: 'apply-plan' },
    { from: 'apply-plan', to: 'build' },
    { from: 'build', to: 'commit' },
  ],
};
const wired = (title) => `\n# ${title}\n\n${STRUCTURE_GATE_PLACEHOLDER}\n\n## Goal\n`;

test('the entry closure follows aliases and workflow edges to internal tools', () => {
  assert.deepEqual(structureGateEntries(ENTRY_FIXTURE), [
    'apply',
    'apply-plan',
    'build',
    'commit',
    'old-build',
    'setup',
  ]);
});

// Invariant: allowlist entries name guarded entries, internal ones included, and every internal
// entry an admitted tool reaches through an alias or workflow edge is admitted for at least the
// same outcomes, so an admitted run never stops in a delegated tool.
test('the allowlist guard admits internal entries and requires delegated entries to follow', () => {
  const graph = {
    exposedTools: ['concept', 'review', 'setup'],
    aliases: [{ alias: 'old-concept', replacement: 'concept' }],
    workflowEdges: [
      { from: 'concept', to: 'concept-review' },
      { from: 'review', to: 'concept-review' },
      { from: 'setup', to: 'review' },
    ],
  };
  const migration = ['migration-required'];
  const setup = { tool: 'setup', outcomes: NON_CURRENT };
  assert.deepEqual(
    findStructureGateAllowlistViolations(
      [
        setup,
        { tool: 'concept', outcomes: migration },
        { tool: 'concept-review', outcomes: migration },
      ],
      graph,
    ),
    [],
  );
  assert.deepEqual(
    findStructureGateAllowlistViolations([setup, { tool: 'concept', outcomes: migration }], graph),
    [
      {
        tool: 'concept-review',
        reason: 'reached from admitted "concept" but not admitted under migration-required',
      },
    ],
  );
  assert.deepEqual(
    findStructureGateAllowlistViolations(
      [
        { tool: 'concept', outcomes: ['migration-required', 'unsupported'] },
        { tool: 'concept-review', outcomes: migration },
        { tool: 'retired', outcomes: migration },
      ],
      graph,
    ),
    [
      { tool: 'retired', reason: 'not a guarded structure-gate entry' },
      {
        tool: 'concept-review',
        reason: 'reached from admitted "concept" but not admitted under unsupported',
      },
    ],
  );
  const build = readFileSync(join(ROOT, 'build.mjs'), 'utf8');
  assert.match(build, /findStructureGateAllowlistViolations\(STRUCTURE_GATE_ALLOWLIST,/);
});

// Invariant: the build fails when an exposed entry, or an internal entry reachable from one, lacks
// the preflight decision.
test('the wiring guard reports a deliberately unwired entry', () => {
  const entries = structureGateEntries(ENTRY_FIXTURE);
  const sources = new Map(entries.map((tool) => [tool, wired(tool)]));
  assert.deepEqual(findStructureGateWiringViolations(sources, entries), []);

  sources.set('apply-plan', '\n# Apply plan\n\n## Goal\n');
  sources.set('commit', `\n# Commit\n\n## Goal\n\n${STRUCTURE_GATE_PLACEHOLDER}\n`);
  sources.set(
    'setup',
    `\n# Setup\n\n${STRUCTURE_GATE_PLACEHOLDER}\n${STRUCTURE_GATE_PLACEHOLDER}\n`,
  );
  sources.set('old-build', `\n# Old\n\nRun ${STRUCTURE_GATE_PLACEHOLDER} first.\n`);
  sources.delete('build');
  assert.deepEqual(findStructureGateWiringViolations(sources, entries), [
    { tool: 'apply-plan', reason: 'missing the structure-gate line' },
    { tool: 'build', reason: 'no tool source' },
    { tool: 'commit', reason: 'the structure-gate line must precede the first section' },
    { tool: 'old-build', reason: 'the structure-gate placeholder must be a line of its own' },
    { tool: 'setup', reason: 'more than one structure-gate line' },
  ]);
});

// Invariant: focus is the one documented line exception: its digest-bound source and rendered file
// carry no gate line, a line there fails the guard, and the allowlist admits it under every outcome.
test('focus is the one line exception and runs under every outcome', () => {
  assert.deepEqual(STRUCTURE_GATE_LINE_EXCEPTIONS, ['focus']);
  assert.equal(isExemptTool('focus'), true);
  const focusSource = readFileSync(join(ROOT, 'src', 'tools', 'focus.md'), 'utf8');
  assert.doesNotMatch(focusSource, /\{\{STRUCTURE_GATE\}\}/);
  assert.deepEqual(
    findStructureGateWiringViolations(new Map([['focus', focusSource]]), ['focus']),
    [],
  );
  assert.deepEqual(
    findStructureGateWiringViolations(new Map([['focus', wired('Focus')]]), ['focus']),
    [{ tool: 'focus', reason: 'a line exception must carry no structure-gate line' }],
  );
  // Without the exception the same source is an unwired entry.
  assert.deepEqual(
    findStructureGateWiringViolations(new Map([['focus', focusSource]]), ['focus'], {
      exceptions: [],
    }),
    [{ tool: 'focus', reason: 'missing the structure-gate line' }],
  );
  assert.deepEqual(findRenderedStructureGateViolations(focusSource, 'focus', { exempt: true }), []);
  assert.equal(
    findRenderedStructureGateViolations(
      resolveStructureGatePlaceholder(wired('Focus'), 'focus', { exempt: true }),
      'focus',
      { exempt: true },
    ).length,
    1,
  );
  const build = readFileSync(join(ROOT, 'build.mjs'), 'utf8');
  assert.match(build, /for \(const tool of STRUCTURE_GATE_LINE_EXCEPTIONS\)/);
});

test('every tool source is a guarded entry and carries its decision line', () => {
  const build = readFileSync(join(ROOT, 'build.mjs'), 'utf8');
  assert.match(build, /findStructureGateWiringViolations\(/);
  assert.match(build, /findRenderedStructureGateViolations\(/);
  const sources = new Map(
    TOOL_SOURCES.map((tool) => [
      tool,
      readFileSync(join(ROOT, 'src', 'tools', `${tool}.md`), 'utf8'),
    ]),
  );
  assert.deepEqual(findStructureGateWiringViolations(sources, TOOL_SOURCES), []);
});

test('the rendered line names its own tool and the exempt form calls no helper', () => {
  const body = wired('Build');
  const rendered = resolveStructureGatePlaceholder(body, 'build');
  assert.match(
    rendered,
    /structure-gate\.mjs preflight <<< '\{"cwd":"<checkout>","tool":"build"\}'/,
  );
  assert.deepEqual(findRenderedStructureGateViolations(rendered, 'build'), []);
  assert.equal(findRenderedStructureGateViolations(rendered, 'fix').length, 1);
  assert.equal(findRenderedStructureGateViolations(body, 'build').length, 1);
  const exempt = renderStructureGateLine('version', { exempt: true });
  assert.doesNotMatch(exempt, /structure-gate\.mjs/);
  assert.equal(
    findRenderedStructureGateViolations(
      resolveStructureGatePlaceholder(wired('Version'), 'version', { exempt: true }),
      'version',
      { exempt: true },
    ).length,
    0,
  );
});

// Invariant: setup's Claude allowlist admits the exact rendered preflight call, so a gated run does
// not prompt; the rule names only `preflight` and the call carries no argv beyond it.
test('the rendered preflight call is the shape the setup allow rule admits', () => {
  const rule = helperRule('<skill-root>', 'preflight', 'structure-gate');
  assert.equal(rule, 'Bash(node <skill-root>/scripts/structure-gate.mjs preflight *)');
  assert.deepEqual(ALLOWLISTED_BY_SCRIPT['structure-gate'], ['preflight']);
  const call = /`(node [^`]+)`/.exec(renderStructureGateLine('build'))[1];
  const prefix = rule.slice('Bash('.length, -'*)'.length);
  assert.ok(call.startsWith(prefix), call);
  assert.match(call.slice(prefix.length), /^<<< '[^']*'$/);
});

test('the outcome fragment stops before side effects and splits interactive from unattended output', () => {
  const fragment = readFileSync(join(ROOT, 'src', 'shared', 'structure-gate.md'), 'utf8');
  assert.match(fragment, /Stop before any side effect/);
  assert.match(fragment, /Structure gate: <data\.code> \(<data\.outcome>\) – <data\.recoveryHint>/);
  assert.match(fragment, /STRUCTURE_GATE <data\.outcome> <data\.code>/);
  assert.ok(statSync(join(ROOT, 'src', 'scripts', 'structure-gate.mjs')).isFile());
});
