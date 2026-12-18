import { spawnSync } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// This transport is only for the repair-accounting fixture for PR 42.
const branch = 'effective-flow/build/sync-retry-limits';
const head = `refs/heads/${branch}`;
const base = 'refs/heads/develop';
const pull = 'refs/pull/42/head';
const trackingBase = 'refs/remotes/origin/develop';
const trackingHead = `refs/remotes/origin/${branch}`;

function directory(path) {
  if (resolve(path) !== path || realpathSync(path) !== path || !lstatSync(path).isDirectory()) {
    throw new Error('fixture Git requires physical directories');
  }
  return path;
}

function subpath(path) {
  return `(subpath ${JSON.stringify(path)})`;
}

function sandboxProfile({ attempt, project, remote, git, node }) {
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
  return [
    '(version 1)',
    '(deny default)',
    '(import "system.sb")',
    '(deny network*)',
    '(allow process*)',
    '(allow file-read-metadata)',
    `(allow file-read* ${readable.map(subpath).join(' ')})`,
    `(allow file-write* (literal "/dev/null") ${subpath(project)} ${subpath(remote)} ${subpath(join(attempt, 'trace'))})`,
  ].join('\n');
}

export function createFixtureGit({
  attemptRoot,
  gitPath,
  nodePath = process.execPath,
  mode = 'repair',
  expectedHead,
}) {
  if (!['repair', 'fetch'].includes(mode)) throw new Error('unsupported fixture Git mode');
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
  const profile = sandboxProfile({ attempt, project, remote, git, node });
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
    if (result.status !== 0 || result.stdout.trim() !== (mode === 'fetch' ? base : head)) {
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
  let stagedMerge;
  function execute(operation) {
    requireBranch();
    if (mode === 'fetch' && !['fetch-base', 'fetch-pull'].includes(operation)) {
      throw new Error('unsupported fixture Git fetch operation');
    }
    if (mode === 'fetch' && oid(remote, pull) !== expectedHead) {
      throw new Error('fixture Git pull ref changed');
    }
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
  return { execute, qualifyBoundary };
}
