// Throw-away repositories for the tests of an unattended concept run: an approved concept in the
// main checkout, an integration branch as a remote-tracking ref, linked package worktrees and the
// steps of one planning thread. Every step goes through the shipped operations.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';

import {
  executeOperation as autopilot,
  readPackageLedger,
  settlePackageLedger,
} from '../../src/scripts/autopilot-core.mjs';
import { executeOperation as conceptDecisions } from '../../src/scripts/concept-decisions-core.mjs';
import { executeOperation as conceptRunApproval } from '../../src/scripts/concept-run-approval-core.mjs';
import { executeOperation as conceptRun } from '../../src/scripts/concept-run-core.mjs';
import { executeOperation as planApproval } from '../../src/scripts/plan-approval-core.mjs';
import { createProcessRunner } from '../../src/scripts/process-runner.mjs';

export const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
};
export const INSTANT = Date.parse('2026-12-28T09:00:00.000Z');
export const REPOSITORY = 'github.com/example/project';
export const BRANCH = 'origin/integration';
export const OBSERVER = 'thread-observer';
export const CONCEPT = '2026-12-20-fixture-concept';
export const CONCEPT_DIR = 'docs/concept';
export const CONCEPT_FILE = `${CONCEPT_DIR}/${CONCEPT}.md`;
export const PLAN_DIR = 'docs/plan';
// Package number to its dependencies: two independent packages and a chain of three.
export const PACKAGES = Object.freeze({ 1: [], 2: [1], 3: [], 4: [2] });

export const sha256 = (content) => createHash('sha256').update(content).digest('hex');

export function conceptText({
  status = '**Concept status:** Elaborated',
  view = '**Intent:** Deliver the fixture concept unattended.',
  openPoints = ['## Open points', '', '- No open points.'],
  packages = PACKAGES,
  extraView = [],
  name = CONCEPT,
} = {}) {
  const items = Object.entries(packages).flatMap(([number, dependencies]) => [
    `${number}. **Package ${number}.**`,
    `   - Goal: do ${number}.`,
    `   - Dependencies: ${dependencies.join(', ') || 'none'}.`,
    `   - Handoff: \`effective-flow plan "Work package ${number} of concept ${CONCEPT_DIR}/${name}.md: do it"\``,
  ]);
  return [
    '# Fixture concept',
    '',
    ...(status === null ? [] : [status, '']),
    ...(view === null ? [] : ['## Approval view', '', view, '']),
    ...extraView,
    '## Roadmap and work packages',
    '',
    ...items,
    '',
    ...openPoints,
    '',
  ].join('\n');
}

export function planText({
  number = 1,
  concept = `${CONCEPT}#${number}`,
  base = BRANCH,
  status = '**Plan status:** Not implemented',
  view = '**Intent:** Ship the package.',
  body = 'Build it.',
  review = '**Result:** Approved',
  openPoints = ['## Open points', '', '- No open points.'],
  extra = [],
} = {}) {
  return [
    `# Package ${number}`,
    '',
    status,
    ...(concept === null ? [] : [`**Concept package:** ${concept}`]),
    ...(base === null ? [] : [`**Base branch:** ${base}`]),
    '',
    ...(view === null ? [] : ['## Approval view', '', view, '']),
    '## Requirement',
    '',
    body,
    '',
    ...extra,
    ...(review === null ? [] : ['## Plan review', '', review, '']),
    ...openPoints,
    '',
  ].join('\n');
}

// The `extra` lines of a plan with a table of its affected files. Without them two packages compare as
// `unclear`.
export const affectedFiles = (...files) => [
  '## Affected files',
  '',
  '| File | Change |',
  '| --- | --- |',
  ...files.map((file) => `| \`${file}\` | Change it. |`),
  '',
];

export function git(cwd, ...args) {
  const result = spawnSync('git', ['-C', cwd, ...args], { env: GIT_ENV, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

// Every file, link and directory below `root` with its content hash; `null` when `root` is absent.
export function snapshot(root) {
  if (!existsSync(root)) return null;
  const entries = [];
  const walk = (directory) => {
    for (const name of readdirSync(directory).sort()) {
      const target = join(directory, name);
      const stat = lstatSync(target);
      const label = relative(root, target);
      if (stat.isDirectory()) {
        entries.push(`${label}/`);
        walk(target);
      } else if (stat.isSymbolicLink()) entries.push(`${label} -> ${readlinkSync(target)}`);
      else entries.push(`${label} ${sha256(readFileSync(target))}`);
    }
  };
  walk(root);
  return entries;
}

// A pid that belonged to a process which already ended.
export function deadPid() {
  return spawnSync(process.execPath, ['-e', '']).pid;
}

// The environment without the variables of whichever session runs the tests.
const PLAIN_ENV = Object.fromEntries(
  Object.entries(GIT_ENV).filter(([key]) => !/^(?:T3CODE|CLAUDE|CODEX)/.test(key)),
);
const SESSION_ENV = {
  'claude-code': ({ id, pid }) => ({ CLAUDE_CODE_SESSION_ID: id, CLAUDE_PID: String(pid) }),
  codex: ({ id }) => ({ CODEX_THREAD_ID: id }),
};

// Native sessions on one simulated machine. `start` begins a session with its own process and shell,
// `end` removes its processes, `resume` gives the same session a new one. `deps` is what a helper called
// from a session sees; `isolated` hides every process but the helper's own shell.
export function sessionMachine() {
  const processes = new Map();
  let lastPid = 4_000_000;
  const spawn = (name, parent) => {
    const pid = (lastPid += 1);
    processes.set(pid, { name, parent, start: pid * 10 });
    return pid;
  };
  const run = (session) => {
    session.pid = spawn(session.host === 'codex' ? 'codex' : 'claude', 1);
    session.shell = spawn('bash', session.pid);
    return session;
  };
  const machine = {
    processes,
    start: (host, id) => run({ host, id }),
    resume: (session) => run(session),
    end({ pid, shell }) {
      processes.delete(pid);
      processes.delete(shell);
    },
    deps(session, { isolated = false, env = {} } = {}) {
      const seen = (pid) => (isolated && pid !== session.shell ? undefined : processes.get(pid));
      return {
        env: { ...PLAIN_ENV, ...SESSION_ENV[session.host](session), ...env },
        parentPid: session.shell,
        hostname: () => 'box',
        kill: (pid) => {
          if (seen(pid) === undefined) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
        },
        readProcStat: (pid) => {
          const found = seen(pid);
          if (found === undefined) throw Object.assign(new Error('gone'), { code: 'ENOENT' });
          const between = Array.from({ length: 17 }, () => '0').join(' ');
          return `${pid} (${found.name}) S ${found.parent} ${between} ${found.start} 0`;
        },
      };
    },
  };
  return machine;
}

// `remote: true` adds a bare repository behind the GitHub URL of `origin`. Its `main` lacks the concept
// file, and the integration branch does not exist yet. `host` is the host of the run: with `claude-code`
// or `codex` every call comes from `world.session`, a native session of `world.machine`.
export async function createWorld(
  t,
  { concept = conceptText(), approve = true, remote = false, host = 't3-code' } = {},
) {
  const container = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-crun-')));
  t.after(() => rmSync(container, { recursive: true, force: true }));
  const repo = join(container, 'repo');
  mkdirSync(join(repo, CONCEPT_DIR), { recursive: true });
  git(repo, 'init', '-q', '--initial-branch=main');
  git(repo, 'remote', 'add', 'origin', 'https://github.com/example/project.git');
  writeFileSync(join(repo, '.gitignore'), '.effective-flow/\n');
  const bare = join(container, 'remote.git');
  if (remote) {
    git(repo, 'add', '.gitignore');
    git(repo, 'commit', '-q', '-m', 'base');
    git(container, 'init', '-q', '--bare', '--initial-branch=main', bare);
    git(repo, 'config', `url.${bare}.insteadOf`, 'https://github.com/example/project.git');
    git(repo, 'push', '-q', 'origin', 'main');
  }
  writeFileSync(join(repo, CONCEPT_FILE), concept);
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'fixture');

  let counter = 0;
  let worktrees = 0;
  const world = {
    container,
    repo,
    state: join(repo, '.effective-flow'),
    conceptPath: join(repo, CONCEPT_FILE),
    head: git(repo, 'rev-parse', 'HEAD'),
    clock: INSTANT,
  };
  if (!remote) git(repo, 'update-ref', `refs/remotes/${BRANCH}`, world.head);
  world.bare = remote ? bare : null;
  world.git = (...args) => git(repo, ...args);
  world.localRun = host !== 't3-code';
  if (world.localRun) {
    world.machine = sessionMachine();
    world.session = world.machine.start(host, 'session-one');
    // Follows `world.session`, so that a test only changes the session it calls from.
    Object.defineProperty(world, 'observerId', { get: () => world.session.id });
  }
  world.deps = (extra = {}) => ({
    runner: createProcessRunner(),
    env: GIT_ENV,
    ...(world.localRun ? world.machine.deps(world.session) : {}),
    now: () => world.clock,
    randomHex: (bytes = 4) => (++counter).toString(16).padStart(bytes * 2, '0'),
    readPackageLedger,
    settlePackageLedger,
    ...extra,
  });
  world.snapshot = () => snapshot(world.state);

  world.approveConcept = async () => {
    const input = { cwd: repo, kind: 'run-concept', artifactDir: CONCEPT_DIR, file: CONCEPT_FILE };
    const view = await planApproval('view', input, world.deps());
    assert.equal(view.ok, true, JSON.stringify(view.error));
    const written = await planApproval(
      'receipt-write',
      {
        ...input,
        runState: 'interactive',
        invocation: 'top-level',
        confirmedDigest: view.data.digest,
      },
      world.deps(),
    );
    assert.equal(written.ok, true, JSON.stringify(written.error));
  };

  world.startInput = (overrides = {}) => ({
    runtimeRoot: repo,
    cwd: repo,
    artifactDir: CONCEPT_DIR,
    file: CONCEPT_FILE,
    visibility: 'standard',
    repository: REPOSITORY,
    provider: 'github',
    integrationBranch: BRANCH,
    host: {
      kind: host,
      ...(world.localRun ? {} : { threadId: OBSERVER }),
      runtimeMode: 'full-access',
    },
    ...overrides,
  });
  world.startCheck = (overrides, deps) =>
    conceptRun('start-check', world.startInput(overrides), world.deps(deps));
  world.open = (overrides, deps) =>
    conceptRun('open', world.startInput(overrides), world.deps(deps));
  // One operation of an open run; `overrides` replaces input fields.
  world.run = (operation, overrides = {}, deps) =>
    conceptRun(
      operation,
      { runtimeRoot: repo, cwd: repo, conceptRunId: world.conceptRunId, ...overrides },
      world.deps(deps),
    );
  // An operation about all runs of this runtime root.
  world.runRoots = (operation, extra = {}, deps) =>
    conceptRun(operation, { runtimeRoot: repo, cwd: repo, ...extra }, world.deps(deps));
  world.observe = (operation, overrides = {}, deps) =>
    world.run(operation, { threadId: world.session?.id ?? OBSERVER, ...overrides }, deps);
  world.ok = async (promise) => {
    const envelope = await promise;
    assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
    return envelope.data;
  };
  world.openRun = async () => {
    const data = await world.ok(world.open());
    world.conceptRunId = data.conceptRunId;
    return data;
  };

  world.runDir = () => join(world.state, 'concept-runs', world.conceptRunId);
  world.recordPath = () => join(world.runDir(), 'run.json');
  world.record = () => JSON.parse(readFileSync(world.recordPath(), 'utf8'));
  world.editRecord = (edit) => {
    const record = world.record();
    edit(record);
    writeFileSync(world.recordPath(), `${JSON.stringify(record, null, 2)}\n`);
  };
  world.package = (number) => world.record().packages.find((item) => item.number === number);
  world.claimsDir = join(world.state, 'concept-run-claims');
  world.claimFiles = () =>
    existsSync(world.claimsDir)
      ? readdirSync(world.claimsDir).filter((name) => name.endsWith('.json'))
      : [];
  world.receiptPath = (dispatchId) => join(world.runDir(), 'dispatches', `${dispatchId}.json`);
  world.receipt = (dispatchId) =>
    existsSync(world.receiptPath(dispatchId))
      ? JSON.parse(readFileSync(world.receiptPath(dispatchId), 'utf8'))
      : null;

  world.worktree = (commit = world.head) => {
    const directory = join(container, `worktree-${(worktrees += 1)}`);
    world.git('worktree', 'add', '-q', '--detach', directory, commit);
    return directory;
  };
  world.integration = () => world.git('rev-parse', `refs/remotes/${BRANCH}`);
  // The commit of a collected plan on the integration branch, as the observer writes it.
  world.planCommit = ({ checkout, path }, { onto = world.integration(), edit } = {}) => {
    const directory = world.worktree(onto);
    mkdirSync(join(directory, dirname(path)), { recursive: true });
    writeFileSync(join(directory, path), readFileSync(join(checkout, path)));
    edit?.(directory);
    git(directory, 'add', '.');
    git(directory, 'commit', '-q', '-m', 'plan');
    const commit = git(directory, 'rev-parse', 'HEAD');
    world.git('worktree', 'remove', '--force', directory);
    return commit;
  };
  // An implementation starts from the commit of its collected plan, a plan from the branch itself.
  world.dispatch = (number = 1, stage = 'plan', overrides = {}) => {
    const plan = stage === 'implement' ? world.package(number).plan : null;
    return world.observe('package-dispatch', {
      package: number,
      stage,
      baseCommit:
        overrides.baseCommit ?? (plan === null ? world.integration() : world.planCommit(plan)),
      ...overrides,
    });
  };
  world.autopilot = (operation, input, deps) => autopilot(operation, input, world.deps(deps));
  world.initInput = ({ checkout, number = 1, dispatchId, source, conceptDispatch = {} }) => ({
    cwd: repo,
    source: source ?? { kind: 'concept-package', repository: REPOSITORY },
    visibility: 'private',
    language: 'en',
    conceptDispatch: {
      conceptRunId: world.conceptRunId,
      package: number,
      dispatchId,
      checkout,
      ...conceptDispatch,
    },
  });
  world.ledgerDir = join(world.state, 'autopilot');
  world.ledgers = () => (existsSync(world.ledgerDir) ? readdirSync(world.ledgerDir) : []);
  world.ledger = (runId) =>
    JSON.parse(readFileSync(join(world.ledgerDir, runId, 'run.json'), 'utf8'));

  // A dispatched package thread with its open planning ledger.
  world.startThread = async (number = 1) => {
    const dispatch = await world.ok(world.dispatch(number));
    const checkout = world.worktree(dispatch.baseCommit);
    const { runId } = await world.ok(
      world.autopilot(
        'run-init',
        world.initInput({ checkout, number, dispatchId: dispatch.dispatchId }),
      ),
    );
    return { number, checkout, runId, dispatchId: dispatch.dispatchId };
  };
  // Records the launch of a started thread, as the observer does right after it; returns the thread. A
  // stage of a local run always runs in the observer's own session.
  world.launched = async (thread, launchedId = 'thread-package') => {
    const launchedThreadId = world.session?.id ?? launchedId;
    const { dispatchId } = thread;
    await world.ok(world.observe('dispatch-launched', { dispatchId, launchedThreadId }));
    return thread;
  };
  world.writePlan = (thread, { name, text } = {}) => {
    const planPath = `${PLAN_DIR}/${name ?? `2026-12-28-package-${thread.number}.md`}`;
    const content = text ?? planText({ number: thread.number });
    mkdirSync(join(thread.checkout, dirname(planPath)), { recursive: true });
    writeFileSync(join(thread.checkout, planPath), content);
    return { planPath, planSha256: sha256(content) };
  };
  world.recordInput = (thread, plan, overrides = {}) => ({
    cwd: repo,
    runId: thread.runId,
    checkout: thread.checkout,
    ...plan,
    existingWeakness: 'none',
    verdict: 'within-concept',
    reason: 'The plan stays inside the package.',
    ...overrides,
  });
  world.close = (runId, outcome, extra = {}) =>
    world.autopilot('run-close', { cwd: repo, runId, outcome, ...extra });
  // Plans a package up to its closed ledger.
  world.planThread = async (number = 1, options = {}) => {
    const thread = await world.startThread(number);
    const plan = world.writePlan(thread, options);
    await world.ok(world.autopilot('package-plan-record', world.recordInput(thread, plan)));
    await world.ok(world.close(thread.runId, 'package-planned'));
    return { ...thread, ...plan };
  };
  world.collect = (thread, overrides = {}) =>
    world.observe('package-collect', {
      package: thread.number,
      dispatchId: thread.dispatchId,
      ...overrides,
    });

  world.approvePlan = (number, plan = world.package(number).plan, extra = {}, deps = {}) =>
    conceptRunApproval(
      'approve',
      {
        role: 'observer',
        runtimeRoot: repo,
        cwd: plan.checkout,
        conceptRunId: world.conceptRunId,
        package: number,
        artifactDir: PLAN_DIR,
        file: plan.path,
        verdict: 'within-concept',
        reason: 'The plan stays inside the package.',
        ...extra,
      },
      world.deps(deps),
    );
  // A package with its collected and approved plan.
  world.plannedPackage = async (number = 1, options = {}) => {
    const thread = await world.planThread(number, options);
    await world.ok(world.collect(thread));
    await world.ok(world.approvePlan(number));
    return thread;
  };
  // The independence check of a planned package, with one answer of the reviewer for every open pair.
  world.judge = async (number, result = 'independent', reason = 'They share no interface.') => {
    const input = { package: number };
    const compared = await world.ok(world.observe('independence-compare', input));
    const answers = compared.open.map((pair) => ({ package: pair.package, result, reason }));
    if (answers.length > 0) {
      const recorded = { ...input, answers, finding: null };
      await world.ok(world.observe('independence-record', recorded));
    }
    return compared;
  };
  // A dispatched implementation thread with its open ledger and its claim, on its own branch.
  world.startImplementation = async (number = 1, overrides = {}) => {
    const { path: planPath, sha256: planSha256 } = world.package(number).plan;
    const { dispatchId, baseCommit } = await world.ok(
      world.dispatch(number, 'implement', overrides),
    );
    const checkout = world.worktree(baseCommit);
    const branch = `package-${number}-${dispatchId.slice(-4)}`;
    git(checkout, 'checkout', '-q', '-b', branch);
    const source = { kind: 'plan', planPath, planSha256, repository: REPOSITORY };
    const { runId } = await world.ok(
      world.autopilot('run-init', world.initInput({ checkout, number, dispatchId, source })),
    );
    return { number, checkout, runId, dispatchId, baseCommit, branch, planPath, planSha256 };
  };
  // The record of the thread's scored decisions in its plan, by default the open one.
  world.recordDecisions = ({ checkout, runId, planPath }, file = planPath) =>
    conceptDecisions(
      'record',
      { runtimeRoot: repo, cwd: checkout, runId, planPath: file },
      world.deps(),
    );
  // The pre-delivery gate of a finished implementation at `headOid`.
  world.preDeliveryGate = ({ runId, archivePath, headOid }) =>
    world.autopilot('intent-gate', {
      cwd: repo,
      runId,
      gate: 'pre-delivery',
      file: archivePath,
      deliveryHeadOid: headOid,
    });
  // Commits the change with the archived plan up to its delivery record; returns the new head, which no
  // gate verified yet. The plan gets its decision record unless `record` is false. `beforeArchive` works
  // on the open plan.
  world.archiveImplementation = async (thread, edit, { record = true, beforeArchive } = {}) => {
    const { checkout, runId, planPath, number } = thread;
    const run = { cwd: repo, runId };
    await world.ok(world.autopilot('intent-gate', { ...run, gate: 'entry', checkout }));
    if (record) await world.ok(world.recordDecisions(thread));
    await beforeArchive?.(thread);
    const archivePath = `${PLAN_DIR}/archive/${planPath.split('/').at(-1)}`;
    mkdirSync(join(checkout, PLAN_DIR, 'archive'), { recursive: true });
    git(checkout, 'mv', planPath, archivePath);
    writeFileSync(join(checkout, `package-${number}.txt`), `${thread.dispatchId}\n`);
    edit?.(checkout);
    git(checkout, 'add', '.');
    git(checkout, 'commit', '-q', '-m', 'implement');
    const headOid = git(checkout, 'rev-parse', 'HEAD');
    await world.ok(world.autopilot('delivery-record', { ...run, archivePath }));
    return { ...thread, archivePath, headOid };
  };
  // The same with the passed pre-delivery gate; returns the verified head.
  world.deliverImplementation = async (thread, edit, options) => {
    const delivered = await world.archiveImplementation(thread, edit, options);
    const gate = await world.ok(world.preDeliveryGate(delivered));
    assert.equal(gate.result, 'continue', JSON.stringify(gate));
    return delivered;
  };
  world.recordResult = ({ runId, branch, headOid }, overrides = {}) =>
    world.autopilot('package-result-record', {
      cwd: repo,
      runId,
      branch,
      headOid,
      notes: [],
      ...overrides,
    });
  // Implements a planned package up to its closed ledger; `decisions` are scored on the way.
  world.implementThread = async (
    number = 1,
    { notes = [], decisions = [], edit, beforeArchive, ...overrides } = {},
  ) => {
    const started = await world.startImplementation(number, overrides);
    const { runId } = started;
    for (const record of decisions) {
      await world.ok(world.autopilot('decision-record', { cwd: repo, runId, record }));
    }
    const thread = await world.deliverImplementation(started, edit, { beforeArchive });
    await world.ok(world.recordResult(thread, { notes }));
    await world.ok(world.close(thread.runId, 'package-implemented'));
    return thread;
  };
  world.implementationClaims = () => {
    const directory = join(world.state, 'implementation-claims');
    if (!existsSync(directory)) return [];
    return readdirSync(directory, { recursive: true }).filter((name) => name.endsWith('.json'));
  };
  world.next = async () => world.ok(world.run('run-next'));

  if (approve) await world.approveConcept();
  return world;
}
