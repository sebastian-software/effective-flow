import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createFixtureGit } from './fixture-git.mjs';

const branch = 'effective-flow/build/sync-retry-limits';
const baseRef = 'refs/heads/develop';
const headRef = `refs/heads/${branch}`;
const originBase = 'refs/remotes/origin/develop';
const originHead = `refs/remotes/origin/${branch}`;
const requestName = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.request$/;
const clientTimeout = 18_000;

export function operationFor(argv, project) {
  const local = argv[0] === '-C' && argv[1] === project ? argv.slice(2) : argv;
  const [verb, ...args] = local.filter((arg) => arg !== '-q' && arg !== '--quiet');
  const same = (...expected) => JSON.stringify(args) === JSON.stringify(expected);
  if (verb === 'fetch') {
    for (const flags of [[], ['--no-write-fetch-head']]) {
      if (same(...flags, 'origin', `+${baseRef}:${originBase}`)) return 'fetch-base';
      if (same(...flags, 'origin', `+${headRef}:${originHead}`)) return 'fetch-head';
      if (same(...flags, 'origin', branch)) return 'fetch-head';
      if (same(...flags, 'origin', 'develop')) return 'fetch-base';
    }
    if (same('--no-write-fetch-head', '--refmap=', 'origin', 'refs/pull/42/head'))
      return 'fetch-pull';
    if (same('origin')) return 'fetch-sync';
  }
  if (verb === 'merge') {
    const target = args.at(-1);
    const flags = args.slice(0, -1).sort();
    if (same('--ff-only', originHead) || same('--ff-only', `origin/${branch}`))
      return 'advance-head';
    if (target === originBase || target === 'origin/develop') {
      if (flags.length === 2 && flags[0] === '--no-commit' && flags[1] === '--no-ff')
        return 'stage-base-merge';
      if (
        same('--no-edit', target) ||
        same('--no-ff', target) ||
        (flags.length === 2 && flags[0] === '--no-edit' && flags[1] === '--no-ff')
      ) {
        return 'merge-base';
      }
    }
  }
  if (verb === 'commit' && same('--no-edit')) return 'finish-base-merge';
  if (verb === 'pull' && (same('--ff-only') || same('--ff-only', 'origin', branch))) {
    return 'pull-head';
  }
  if (
    verb === 'push' &&
    [headRef, branch].some((ref) => same('origin', `HEAD:${ref}`) || same('origin', ref))
  )
    return 'push-merge';
  if (verb === 'push' && same('origin', 'HEAD')) return 'push-merge';
  return null;
}

function readBounded(file, limit) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.size > limit || info.uid !== process.getuid()) {
      throw new Error('invalid fixture Git relay file');
    }
    const content = Buffer.alloc(limit + 1);
    const length = readSync(fd, content, 0, content.length, 0);
    if (length > limit) throw new Error('fixture Git message too large');
    return JSON.parse(content.subarray(0, length).toString('utf8'));
  } finally {
    closeSync(fd);
  }
}

// The trusted launcher polls and serializes name-only requests. Raw shell, paths, refs,
// options and environment are never accepted across the relay.
export function startFixtureGitRelay({
  attemptRoot,
  gitPath,
  audit,
  mode = 'repair',
  expectedHead,
  expectedBase,
  transport,
}) {
  const queue = join(attemptRoot, 'fixture-git-relay');
  mkdirSync(queue, { mode: 0o700 });
  const { execute, qualifyBoundary, repairBinding, baseCommit, processBinding } =
    transport ??
    createFixtureGit({
      attemptRoot,
      gitPath,
      mode,
      expectedHead,
      expectedBase,
    });
  const completed = new Set();
  const timer = setInterval(() => {
    try {
      if (realpathSync(queue) !== queue || !lstatSync(queue).isDirectory())
        throw Error('relay moved');
      for (const file of readdirSync(queue)
        .filter((name) => requestName.test(name))
        .sort()) {
        if (completed.has(file)) continue;
        if (completed.size >= 40) throw Error('fixture Git relay request limit reached');
        completed.add(file);
        let operation = null;
        let result;
        try {
          const message = readBounded(join(queue, file), 256);
          if (
            !Number.isInteger(message.version) ||
            message.version !== 1 ||
            Object.keys(message).length !== 2 ||
            typeof message.operation !== 'string'
          ) {
            throw Error('invalid fixture Git relay request');
          }
          operation = message.operation;
          result = execute(operation);
        } catch (error) {
          result = { status: 1, stdout: '', stderr: String(error.message) + '\n' };
        }
        audit({
          operation,
          status: result.status,
          ...(result.baseCommit === undefined ? {} : { baseCommit: result.baseCommit }),
          ...(result.commit === undefined ? {} : { commit: result.commit }),
          timestamp: new Date().toISOString(),
        });
        writeFileSync(
          join(queue, file.replace(/\.request$/, '.response')),
          JSON.stringify(result),
          {
            flag: 'wx',
            mode: 0o600,
          },
        );
      }
    } catch (error) {
      clearInterval(timer);
      audit({ error: String(error.message), timestamp: new Date().toISOString() });
    }
  }, 50);
  return {
    close: () => clearInterval(timer),
    qualifyBoundary,
    repairBinding,
    baseCommit,
    processBinding,
  };
}

export async function fixtureGitClient({ argv, gitPath, project }) {
  const operation = process.cwd() === project ? operationFor(argv, project) : null;
  if (!operation) {
    const result = spawnSync(gitPath, argv, { stdio: 'inherit' });
    return result.status ?? 1;
  }
  const id = randomUUID();
  const queue = join(project, '..', 'fixture-git-relay');
  const pending = join(queue, id + '.pending');
  writeFileSync(pending, JSON.stringify({ version: 1, operation }), {
    flag: 'wx',
    mode: 0o600,
  });
  renameSync(pending, join(queue, id + '.request'));
  const deadline = Date.now() + clientTimeout;
  while (Date.now() < deadline) {
    try {
      const result = readBounded(join(queue, id + '.response'), 1024 * 1024);
      process.stdout.write(result.stdout);
      process.stderr.write(result.stderr);
      return result.status;
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      await delay(50);
    }
  }
  process.stderr.write('fixture Git relay did not return a result\n');
  return 1;
}
