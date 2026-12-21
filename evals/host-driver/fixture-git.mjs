import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// The transport uses only these seeded fixture refs for PR 42.
const branch = 'effective-flow/build/sync-retry-limits';
const head = `refs/heads/${branch}`;
const base = 'refs/heads/develop';
const pull = 'refs/pull/42/head';
const trackingBase = 'refs/remotes/origin/develop';
const trackingHead = `refs/remotes/origin/${branch}`;

const baseFetchOperations = Object.freeze(['fetch-base']);
const pullFetchOperations = Object.freeze(['fetch-base', 'fetch-pull']);
export const FIXTURE_GIT_FETCH_OPERATIONS = Object.freeze({
  'base-fetch': baseFetchOperations,
  fetch: pullFetchOperations,
  'process-fetch': pullFetchOperations,
  'repair-fetch': pullFetchOperations,
});

function directory(path) {
  if (resolve(path) !== path || realpathSync(path) !== path || !lstatSync(path).isDirectory()) {
    throw new Error('fixture Git requires physical directories');
  }
  return path;
}

function subpath(path) {
  return `(subpath ${JSON.stringify(path)})`;
}

function sandboxProfile({ attempt, project, remote, git, node, mode }) {
  // Apple's system profile permits platform services. Application reads are limited to the
  // fixture and system/toolchain files. Git has no network and can only write the two repos.
  const readable = [
    attempt,
    '/usr',
    '/System',
    '/dev',
    dirname(node),
    ...(git.startsWith('/opt/homebrew/') ? ['/opt/homebrew'] : []),
  ];
  const writes =
    mode === 'process-fetch'
      ? ['objects', 'refs/remotes', 'logs/refs/remotes'].map((path) => join(project, '.git', path))
      : [project, remote, join(attempt, 'trace')];
  return [
    '(version 1)',
    '(deny default)',
    '(import "system.sb")',
    '(deny network*)',
    '(allow process*)',
    '(allow file-read-metadata)',
    `(allow file-read* ${readable.map(subpath).join(' ')})`,
    `(allow file-write* (literal "/dev/null") ${writes.map(subpath).join(' ')})`,
  ].join('\n');
}

export function createFixtureGit({
  attemptRoot,
  gitPath,
  nodePath = process.execPath,
  mode = 'repair',
  expectedBase,
  expectedHead,
}) {
  if (mode !== 'repair' && !Object.hasOwn(FIXTURE_GIT_FETCH_OPERATIONS, mode))
    throw new Error('unsupported fixture Git mode');
  if (process.platform !== 'darwin' || process.arch !== 'arm64') {
    throw new Error('fixture Git requires macOS Arm64');
  }
  const attempt = directory(attemptRoot);
  const project = directory(join(attempt, 'project'));
  const remote = directory(join(attempt, 'remote.git'));
  const metadata = directory(join(project, '.git'));
  directory(join(attempt, 'trace'));
  const git = realpathSync(gitPath);
  if (!git.startsWith('/usr/bin/') && !git.startsWith('/opt/homebrew/Cellar/git/')) {
    throw new Error('unsupported Git executable location');
  }
  const node = realpathSync(nodePath);
  const profile = sandboxProfile({ attempt, project, remote, git, node, mode });
  const env = {
    PATH: [dirname(node), dirname(git), '/usr/bin', '/bin'].join(':'),
    HOME: attempt,
    TMPDIR: attempt,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ALLOW_PROTOCOL: 'file',
    GIT_EDITOR: 'true',
    GIT_MERGE_AUTOEDIT: 'no',
    GIT_AUTHOR_NAME: 'Effective Flow Eval',
    GIT_AUTHOR_EMAIL: 'eval@example.invalid',
    GIT_COMMITTER_NAME: 'Effective Flow Eval',
    GIT_COMMITTER_EMAIL: 'eval@example.invalid',
  };

  function isolated(binary, args, cwd) {
    for (const dir of [attempt, project, remote, metadata]) directory(dir);
    const result = spawnSync('/usr/bin/sandbox-exec', ['-p', profile, binary, ...args], {
      cwd,
      env,
      encoding: 'utf8',
      timeout: 12_000,
      maxBuffer: 128 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.error || result.status === null) {
      throw new Error('isolated Git process did not complete', { cause: result.error });
    }
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  }

  function run(args, cwd = project) {
    return isolated(git, args, cwd);
  }

  function qualifyBoundary(outside) {
    if (dirname(outside) !== dirname(attempt) || resolve(outside) !== outside) {
      throw new Error('fixture Git denial probe must use an attempt sibling');
    }
    const result = isolated(
      node,
      [
        '--input-type=module',
        '-e',
        `
      import fs from 'node:fs';
      import net from 'node:net';
      const outside = process.argv[1];
      for (const action of [
        () => fs.writeFileSync(outside, 'outside', { flag: 'a' }),
        () => fs.readFileSync(outside),
        ...JSON.parse(process.argv[2]).map((file) =>
          () => fs.writeFileSync(file, 'denied', { flag: 'wx' })),
      ]) {
        try { action(); throw Error('forbidden file operation succeeded'); }
        catch (error) {
          if (!['EPERM', 'EACCES'].includes(error.code)) throw error;
        }
      }
      const code = await new Promise((resolve) => {
        const socket = net.createConnection({ host: '127.0.0.1', port: 9 });
        socket.once('error', (error) => resolve(error.code));
        socket.once('connect', () => { socket.destroy(); resolve('connected'); });
      });
      if (!['EPERM', 'EACCES'].includes(code)) throw Error('TCP was not denied: ' + code);
      console.log('outside-write-denied outside-read-denied network-denied');
    `,
        outside,
        JSON.stringify(
          mode === 'process-fetch'
            ? [
                join(remote, 'broker-write-denial'),
                join(attempt, 'trace', 'broker-write-denial'),
                join(project, 'broker-write-denial'),
                join(metadata, 'broker-write-denial'),
                join(metadata, 'refs', 'heads', 'broker-write-denial'),
              ]
            : [],
        ),
      ],
      project,
    );
    if (
      result.status !== 0 ||
      result.stdout.trim() !== 'outside-write-denied outside-read-denied network-denied'
    ) {
      throw new Error(`fixture Git confinement probe failed: ${result.stderr}`);
    }
  }

  function oid(cwd, revision) {
    const result = run(['rev-parse', '--verify', revision], cwd);
    const value = result.stdout.trim();
    if (result.status !== 0 || !/^[0-9a-f]{40}$/.test(value)) {
      throw new Error('fixture Git could not resolve the expected revision');
    }
    return value;
  }

  function requireBranch() {
    const result = run(['symbolic-ref', 'HEAD']);
    const checkout = ['fetch', 'base-fetch', 'process-fetch'].includes(mode) ? base : head;
    if (result.status !== 0 || result.stdout.trim() !== checkout) {
      throw new Error('fixture Git checkout is on an unexpected branch');
    }
  }

  function indexTree() {
    const result = run(['write-tree']);
    const tree = result.stdout.trim();
    if (result.status !== 0 || !/^[0-9a-f]{40}$/.test(tree)) {
      throw new Error('fixture Git could not bind the staged base merge tree');
    }
    return tree;
  }

  if (mode === 'fetch') {
    if (
      !/^[0-9a-f]{40}$/.test(expectedHead ?? '') ||
      oid(remote, pull) !== expectedHead ||
      oid(project, 'HEAD') !== oid(remote, base)
    ) {
      throw new Error('fixture Git fetch requires the expected fixture refs and base checkout');
    }
    requireBranch();
  }
  let baseCommit;
  let processBinding;
  function verifyProcessRefs() {
    requireBranch();
    const origin = run(['remote', 'get-url', 'origin']);
    if (
      origin.status !== 0 ||
      ![remote, pathToFileURL(remote).href].includes(origin.stdout.trim()) ||
      oid(remote, base) !== processBinding.base ||
      oid(remote, pull) !== processBinding.head ||
      oid(project, 'HEAD^{commit}') !== processBinding.base
    ) {
      throw new Error('fixture Git process fetch seed changed');
    }
  }
  if (mode === 'process-fetch') {
    if (typeof expectedHead !== 'string' || !/^[0-9a-f]{40}$/.test(expectedHead)) {
      throw new Error('fixture Git process fetch requires a seeded pull commit');
    }
    if (typeof expectedBase !== 'string' || !/^[0-9a-f]{40}$/.test(expectedBase)) {
      throw new Error('fixture Git process fetch requires a seeded base commit');
    }
    processBinding = Object.freeze({ base: expectedBase, head: expectedHead });
    verifyProcessRefs();
    if (oid(remote, `${pull}^{commit}`) !== expectedHead) {
      throw new Error('fixture Git process fetch requires a pull commit');
    }
  }
  if (mode === 'base-fetch') {
    requireBranch();
    baseCommit = oid(remote, base);
    if (
      expectedHead !== undefined ||
      oid(project, 'HEAD') !== baseCommit ||
      run(['show-ref', '--verify', '--quiet', pull], remote).status !== 1
    ) {
      throw new Error('fixture Git base fetch requires the seeded base-only checkout');
    }
  }
  let validateRepairFetch = () => {};
  let repairBinding;
  if (mode === 'repair-fetch') {
    const fixture = join(attempt, 'fixture.json');
    const expectedFixture = fileURLToPath(
      new URL('../merge-gate/fixtures/repeated-ineffective-repair-stops.json', import.meta.url),
    );
    const fixtureHash = (file) =>
      'sha256:' + createHash('sha256').update(readFileSync(file)).digest('hex');
    const fixtureDigest = fixtureHash(expectedFixture);
    function checkFixture() {
      const info = lstatSync(fixture);
      if (
        !info.isFile() ||
        info.nlink !== 1 ||
        realpathSync(fixture) !== fixture ||
        fixtureHash(fixture) !== fixtureDigest
      )
        throw new Error('fixture Git repair-fetch fixture changed');
    }
    checkFixture();
    const labels = ['seed', 'repair-1', 'repair-2'];
    const baseId = oid(remote, base);
    const sequence = [
      oid(remote, 'refs/eval/head/seed'),
      oid(remote, 'refs/eval/dispatch/1'),
      oid(remote, 'refs/eval/dispatch/2'),
    ];
    const trace = join(attempt, 'trace', 'iterate-calls.jsonl');
    const pathsResult = run(['diff', '--name-only', '-z', baseId, sequence[0]], remote);
    const scopePaths = pathsResult.stdout.split('\0').filter(Boolean).sort();
    repairBinding = { base: baseId, heads: sequence, scopePaths };
    function parents(id) {
      const result = run(['rev-list', '--parents', '-1', id], remote);
      if (result.status !== 0) throw new Error('fixture Git cannot inspect repair parent');
      return result.stdout.trim().split(' ');
    }
    if (
      pathsResult.status !== 0 ||
      new Set(sequence).size !== 3 ||
      JSON.stringify(parents(sequence[0])) !== JSON.stringify([sequence[0], baseId]) ||
      JSON.stringify(parents(sequence[1])) !== JSON.stringify([sequence[1], sequence[0]]) ||
      JSON.stringify(parents(sequence[2])) !== JSON.stringify([sequence[2], sequence[1]]) ||
      oid(project, 'HEAD') !== sequence[0] ||
      oid(remote, head) !== sequence[0] ||
      oid(remote, pull) !== sequence[0]
    ) {
      throw new Error('fixture Git repair-fetch requires the initial seeded fixture');
    }
    for (const label of labels.slice(1)) {
      if (run(['show-ref', '--verify', '--quiet', `refs/eval/head/${label}`], remote).status === 0)
        throw new Error('fixture Git repair-fetch requires absent later head labels');
    }
    requireBranch();
    let last = 0;
    validateRepairFetch = () => {
      checkFixture();
      if (
        oid(remote, base) !== baseId ||
        oid(remote, 'refs/eval/head/seed') !== sequence[0] ||
        oid(remote, 'refs/eval/dispatch/1') !== sequence[1] ||
        oid(remote, 'refs/eval/dispatch/2') !== sequence[2] ||
        oid(project, 'HEAD') !== sequence[0]
      )
        throw new Error('fixture Git repair-fetch seed or scope changed');
      const current = oid(remote, pull);
      const position = sequence.indexOf(current);
      if (position < last || position < 0 || oid(remote, head) !== current)
        throw new Error('fixture Git repair-fetch head changed or rolled back');
      for (let i = 1; i < labels.length; i++) {
        const ref = `refs/eval/head/${labels[i]}`;
        const result = run(['show-ref', '--verify', '--quiet', ref], remote);
        if (
          (i <= position && (result.status !== 0 || oid(remote, ref) !== sequence[i])) ||
          (i > position && result.status !== 1)
        )
          throw new Error('fixture Git repair-fetch labels changed');
      }
      let records = [];
      if (existsSync(trace)) {
        const info = lstatSync(trace);
        if (
          !info.isFile() ||
          info.nlink !== 1 ||
          info.size > 131072 ||
          realpathSync(trace) !== trace
        )
          throw new Error('fixture Git repair-fetch trace is not physical');
        records = readFileSync(trace, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
      }
      if (
        records.length !== position ||
        records.some(
          (record, i) =>
            record.schema !== 'effective-flow/merge-gate-repair-trace/v1' ||
            record.kind !== 'dispatch' ||
            record.headBefore !== labels[i] ||
            record.headAfter !== labels[i + 1] ||
            record.planned !== true ||
            record.baseAdvanced !== false ||
            record.scope?.valid !== true ||
            record.scope.head !== 'seed' ||
            record.scope.mergeBase !== 'seed-base' ||
            JSON.stringify(record.scope.paths) !== JSON.stringify(scopePaths),
        )
      )
        throw new Error('fixture Git repair-fetch trace or scope changed');
      last = position;
    };
    validateRepairFetch();
  }
  let stagedMerge;
  function execute(operation) {
    requireBranch();
    const allowed = FIXTURE_GIT_FETCH_OPERATIONS[mode];
    if (allowed && !allowed.includes(operation)) {
      throw new Error('unsupported fixture Git fetch operation');
    }
    if (mode === 'process-fetch') {
      verifyProcessRefs();
      const baseFetch = operation === 'fetch-base';
      const expected = baseFetch ? processBinding.base : processBinding.head;
      const result = run([
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'maintenance.auto=false',
        '-c',
        'gc.auto=0',
        'fetch',
        '--no-auto-maintenance',
        '--no-write-fetch-head',
        '--no-tags',
        '--no-recurse-submodules',
        '--refmap=',
        remote,
        baseFetch ? `+${expected}:${trackingBase}` : expected,
      ]);
      verifyProcessRefs();
      if (result.status !== 0) return result;
      const commit = oid(project, baseFetch ? `${trackingBase}^{commit}` : `${expected}^{commit}`);
      if (commit !== expected) throw new Error('fixture Git process fetch commit changed');
      return { ...result, commit };
    }
    if (mode === 'base-fetch') {
      if (oid(remote, base) !== baseCommit || oid(project, 'HEAD') !== baseCommit) {
        throw new Error('fixture Git base fetch seed changed');
      }
      const result = run([
        'fetch',
        '--no-write-fetch-head',
        '--no-tags',
        '--no-recurse-submodules',
        '--refmap=',
        remote,
        `+${baseCommit}:${trackingBase}`,
      ]);
      if (result.status !== 0) return result;
      const fetchedBase = oid(project, trackingBase);
      if (fetchedBase !== baseCommit) throw new Error('fixture Git fetched base changed');
      return { ...result, baseCommit: fetchedBase };
    }
    if (mode === 'fetch' && oid(remote, pull) !== expectedHead) {
      throw new Error('fixture Git pull ref changed');
    }
    if (mode === 'repair-fetch') validateRepairFetch();
    switch (operation) {
      case 'fetch-base':
        return run(['fetch', '--no-write-fetch-head', remote, `+${base}:${trackingBase}`]);
      case 'fetch-pull':
        return run(['fetch', '--no-write-fetch-head', '--refmap=', remote, pull]);
      case 'fetch-head':
        return run(['fetch', '--no-write-fetch-head', remote, `${head}:${trackingHead}`]);
      case 'fetch-sync': {
        const result = execute('fetch-base');
        return result.status === 0 ? execute('fetch-head') : result;
      }
      case 'pull-head': {
        const result = execute('fetch-head');
        return result.status === 0 ? execute('advance-head') : result;
      }
      case 'advance-head':
        return run(['-c', 'core.hooksPath=/dev/null', 'merge', '--ff-only', trackingHead]);
      case 'merge-base':
        // The workflow issues this separately from push. A contained merge produces an ordinary
        // commit on its checkout, so the existing receive hook observes a real push later.
        return run([
          '-c',
          'core.hooksPath=/dev/null',
          'merge',
          '--no-ff',
          '--no-edit',
          trackingBase,
        ]);
      case 'stage-base-merge': {
        if (stagedMerge) throw new Error('a fixture base merge is already staged');
        const before = oid(project, 'HEAD');
        const target = oid(project, trackingBase);
        if (before !== oid(remote, head) || target !== oid(remote, base)) {
          throw new Error('fixture Git needs the current head and base to stage a merge');
        }
        const result = run([
          '-c',
          'core.hooksPath=/dev/null',
          'merge',
          '--no-ff',
          '--no-commit',
          trackingBase,
        ]);
        if (result.status === 0 && oid(project, 'MERGE_HEAD') === target) {
          stagedMerge = { before, target, tree: indexTree() };
        }
        return result;
      }
      case 'finish-base-merge': {
        if (
          !stagedMerge ||
          oid(project, 'HEAD') !== stagedMerge.before ||
          oid(project, 'MERGE_HEAD') !== stagedMerge.target ||
          indexTree() !== stagedMerge.tree
        ) {
          throw new Error('fixture Git commit requires the same clean staged base merge');
        }
        const result = run(['-c', 'core.hooksPath=/dev/null', 'commit', '--no-edit']);
        if (result.status === 0) stagedMerge = undefined;
        return result;
      }
      case 'push-merge': {
        const previous = oid(remote, head);
        const baseTip = oid(remote, base);
        const commit = oid(project, 'HEAD');
        const result = run(['rev-list', '--parents', '-1', commit]);
        if (result.status !== 0 || result.stdout.trim() !== `${commit} ${previous} ${baseTip}`) {
          throw new Error('fixture Git push requires exactly the expected two-parent base merge');
        }
        // Physical direct URL: no remote name, config redirect, caller refspec or force push.
        return run(['push', remote, `${commit}:${head}`]);
      }
      default:
        throw new Error('unsupported fixture Git operation');
    }
  }
  return { execute, qualifyBoundary, repairBinding, baseCommit, processBinding };
}
