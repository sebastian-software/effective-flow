// Content-free timing attribution for one Claude Code session: where its wall time went between
// model requests, shell commands, other tool calls and waits. The helper reads exactly one
// admitted session file, plus that session's own subagent files, and returns numbers, tool names
// and fixed command classes only. Message text, thinking, tool inputs and outputs, `cwd`, branch
// and task text never leave this module; a Bash command string is classified in memory and
// discarded. An optional admission records file, written by the execution environment's host
// command, contributes only three timestamps per run plus its header's coverage start; they split
// capacity waiting out of shell and background-wait time. It writes nothing and starts no process.
import { constants } from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

export const SESSION_TIMING_OPERATIONS = Object.freeze(['measure']);
export const MAX_STDIN_BYTES = 64 * 1024;
export const MAX_SESSION_BYTES = 64 * 1024 * 1024;
// A shell call that ends within this many seconds of its effective limit ran into that limit.
export const AT_LIMIT_TOLERANCE_S = 5;
export const TOP_CALLS = 10;
// Claude Code Bash limits: the default when a call names no `timeout`, and the largest allowed.
export const SHELL_LIMITS_MS = Object.freeze({ default: 120_000, max: 600_000 });
export const MAX_SUBAGENT_FILES = 256;
// The admission records file: its caps, independent of the stdin bound, and the slack that absorbs
// timestamp precision and process-start latency when a record is matched to a Bash call.
export const MAX_ADMISSION_BYTES = 8 * 1024 * 1024;
export const MAX_ADMISSION_LINES = 50_000;
export const ADMISSION_SLACK_S = 2;
export const SESSION_TIMING_ERROR_CODES = Object.freeze([
  'INVALID_INPUT',
  'UNSAFE_PATH',
  'NOT_FOUND',
  'SCOPE_MISMATCH',
  'IDENTITY_MISMATCH',
  'TOO_LARGE',
]);
// The segment categories in precedence order: an instant covered by several intervals counts
// once, for the highest category. `gap` is whatever no interval covers.
export const SEGMENT_CATEGORIES = Object.freeze([
  'shell',
  'otherTool',
  'model',
  'awaitingAdmission',
  'awaitingAsync',
  'awaitingUser',
  'awaitingAgent',
  'gap',
]);
const SHELL_TOOLS = new Set(['Bash']);
// Tools whose whole call is a wait for the user's answer; their time is `awaitingUser`, so a
// pending question never inflates the tool share.
const USER_WAIT_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode']);
// A Claude Code session or agent identifier: one path segment, never `.` or `..`.
const CLAUDE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
// A Claude Code project directory name: the working directory with every non-alphanumeric
// character replaced by `-`. One segment, never `.` or `..`.
const CLAUDE_PROJECT_RE = /^[A-Za-z0-9-]{1,255}$/;
const SUBAGENT_FILE_RE = /^agent-([A-Za-z0-9][A-Za-z0-9_-]{0,127})\.jsonl$/;
const TOOL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const SYNTHETIC_MODEL = '<synthetic>';
const TERMINAL_STOP_REASONS = new Set(['end_turn', 'stop_sequence', 'max_tokens', 'refusal']);
const READ_CHUNK_BYTES = 256 * 1024;
const MAX_COMMAND_CHARS = 64 * 1024;
const MAX_COMMAND_SEGMENTS = 64;
const MAX_UNWRAP_DEPTH = 3;
const SESSION_KEYS = Object.freeze({
  'claude-current': ['kind', 'project', 'checkout'],
  'claude-session': ['kind', 'sessionId', 'project', 'checkout'],
  'claude-file': ['kind', 'path'],
});
const MAX_PATH_CHARS = 4096;

export class SessionTimingError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'SessionTimingError';
    this.code = code;
  }
}

function fail(code, message) {
  throw new SessionTimingError(code, message);
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function onlyKeys(value, allowed) {
  return object(value) && Object.keys(value).every((key) => allowed.includes(key));
}

// A path segment value that would leave its directory is a path error, not a shape error.
function segmentValue(value, pattern, field) {
  if (typeof value !== 'string' || value.length === 0)
    fail('INVALID_INPUT', `${field} must be a non-empty string`);
  if (value === '.' || value === '..' || /[\\/]/.test(value) || value.includes('\0'))
    fail('UNSAFE_PATH', `${field} must name exactly one path segment`);
  if (!pattern.test(value)) fail('INVALID_INPUT', `${field} has an unsupported form`);
  return value;
}

// A literal absolute path: bounded, no NUL byte, no `..` segment.
function literalPath(value, field) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_PATH_CHARS)
    fail('INVALID_INPUT', `${field} must be a bounded non-empty string`);
  if (value.includes('\0')) fail('UNSAFE_PATH', `${field} contains a NUL byte`);
  if (value.split(/[\\/]/).includes('..'))
    fail('UNSAFE_PATH', `${field} must not traverse to a parent directory`);
  if (!path.isAbsolute(value)) fail('INVALID_INPUT', `${field} must be an absolute path`);
  return value;
}

// `admissionFile`: absent (undefined), `null` when no records were obtained, or a literal absolute
// path. Every malformed value is a request error, never a path error, with its own message.
function admissionFileValue(input) {
  if (!Object.hasOwn(input, 'admissionFile')) return undefined;
  const value = input.admissionFile;
  if (value === null) return null;
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > MAX_PATH_CHARS ||
    value.includes('\0') ||
    value.split(/[\\/]/).includes('..') ||
    !path.isAbsolute(value)
  )
    fail('INVALID_INPUT', 'admissionFile must be null or a literal absolute path');
  return value;
}

export function validateRequest(input) {
  if (!onlyKeys(input, ['session', 'includeSubagents', 'admissionFile']))
    fail('INVALID_INPUT', 'The request supports only session, includeSubagents and admissionFile');
  const session = input.session;
  if (!object(session) || !Object.hasOwn(SESSION_KEYS, session.kind))
    fail('INVALID_INPUT', 'session.kind must be claude-current, claude-session or claude-file');
  if (!onlyKeys(session, SESSION_KEYS[session.kind]))
    fail('INVALID_INPUT', 'session holds a field its kind does not support');
  const admissionFile = admissionFileValue(input);
  if (session.kind === 'claude-file') {
    if (Object.hasOwn(input, 'includeSubagents'))
      fail('INVALID_INPUT', 'includeSubagents applies only to a Claude session kind');
    // An export has no trusted checkout, so no records file can be scoped to it.
    if (admissionFile !== undefined)
      fail('INVALID_INPUT', 'admissionFile applies only to a Claude session kind');
    const file = literalPath(session.path, 'session.path');
    if (path.extname(file) !== '.jsonl')
      fail('UNSAFE_PATH', 'session.path must name a .jsonl file');
    return { kind: 'claude-file', path: file };
  }
  if (Object.hasOwn(input, 'includeSubagents') && typeof input.includeSubagents !== 'boolean')
    fail('INVALID_INPUT', 'includeSubagents must be a boolean');
  const sessionId =
    session.kind === 'claude-session'
      ? segmentValue(session.sessionId, CLAUDE_ID_RE, 'session.sessionId')
      : null;
  const project = Object.hasOwn(session, 'project')
    ? segmentValue(session.project, CLAUDE_PROJECT_RE, 'session.project')
    : null;
  const checkout = Object.hasOwn(session, 'checkout')
    ? literalPath(session.checkout, 'session.checkout')
    : null;
  // The scope comes from the request only, never from the helper's working directory.
  if (project === null && checkout === null)
    fail('INVALID_INPUT', 'A Claude session request needs project or checkout as its scope');
  return {
    kind: session.kind,
    sessionId,
    project,
    checkout,
    includeSubagents: input.includeSubagents ?? true,
    admissionFile,
  };
}

// ---------------------------------------------------------------------------------------------
// Command classifier. Only the returned class label ever leaves this module.

const PACKAGE_MANAGERS = new Set(['pnpm', 'npm', 'yarn', 'bun']);
const PACKAGE_MANAGER_VALUE_OPTIONS = new Set(['-C', '--dir', '--prefix', '-F', '--filter']);
const FILE_READ_COMMANDS = new Set([
  'cat',
  'head',
  'tail',
  'sed',
  'awk',
  'grep',
  'egrep',
  'rg',
  'find',
  'fd',
  'ls',
  'wc',
  'jq',
  'tree',
  'stat',
  'diff',
  'less',
  'file',
  'du',
]);
const FORMAT_LINT_COMMANDS = new Set([
  'oxfmt',
  'oxlint',
  'prettier',
  'eslint',
  'biome',
  'rustfmt',
  'black',
  'ruff',
]);

function commandName(token) {
  return typeof token === 'string' ? token.split('/').pop() : '';
}

// The script a package-manager call runs: `pnpm test`, `pnpm run test:x`, `npm -C dir run build`.
function packageScript(tokens) {
  if (!PACKAGE_MANAGERS.has(commandName(tokens[0]))) return null;
  let index = 1;
  while (index < tokens.length && tokens[index].startsWith('-')) {
    index += PACKAGE_MANAGER_VALUE_OPTIONS.has(tokens[index]) ? 2 : 1;
  }
  if (tokens[index] === 'run' || tokens[index] === 'run-script') index += 1;
  while (index < tokens.length && tokens[index].startsWith('-')) index += 1;
  return tokens[index] ?? null;
}

function scriptMatches(tokens, pattern) {
  const script = packageScript(tokens);
  return script !== null && pattern.test(script);
}

// Ordered: in a chain, the class listed first wins, so `git status && pnpm test` is `pnpm test`.
export const COMMAND_CLASSES = Object.freeze([
  ['pnpm test', (t) => scriptMatches(t, /^test(?::|$)/)],
  ['node --test', (t) => commandName(t[0]) === 'node' && t.includes('--test')],
  [
    'build',
    (t) =>
      scriptMatches(t, /^build(?::|$)/) ||
      (commandName(t[0]) === 'node' && /^build\.(?:m|c)?js$/.test(commandName(t[1]))) ||
      ['tsc', 'make'].includes(commandName(t[0])) ||
      (commandName(t[0]) === 'cargo' && t[1] === 'build'),
  ],
  [
    'install',
    (t) =>
      PACKAGE_MANAGERS.has(commandName(t[0])) &&
      ['install', 'i', 'ci', 'add'].includes(packageScript(t)),
  ],
  [
    'format/lint',
    (t) =>
      FORMAT_LINT_COMMANDS.has(commandName(t[0])) ||
      scriptMatches(t, /^(?:format|lint|agent:check|check|typecheck)(?::|$)/) ||
      (commandName(t[0]) === 'cargo' && ['fmt', 'clippy'].includes(t[1])),
  ],
  // Above git, gh and file reads, so a polling loop shows as waiting.
  ['sleep/wait', (t) => ['sleep', 'wait'].includes(commandName(t[0]))],
  ['git', (t) => commandName(t[0]) === 'git'],
  ['gh', (t) => commandName(t[0]) === 'gh'],
  ['file read/search', (t) => FILE_READ_COMMANDS.has(commandName(t[0]))],
]);
export const OTHER_SHELL_CLASS = 'other-shell';

// Heredoc bodies are data, not commands: drop every line up to the delimiter.
function stripHeredocs(command) {
  const lines = command.split('\n');
  const kept = [];
  for (let index = 0; index < lines.length; index += 1) {
    kept.push(lines[index]);
    const match = lines[index].match(/<<(-?)\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\2/);
    if (!match) continue;
    const delimiter = match[3];
    index += 1;
    while (index < lines.length && (match[1] ? lines[index].trim() : lines[index]) !== delimiter) {
      index += 1;
    }
  }
  return kept.join('\n');
}

// A small shell tokenizer: quotes and escapes join words, unquoted `&&`, `||`, `;`, `|`, `&` and
// newlines separate commands, redirections (`2>&1`, `>file`) stay words and are dropped later.
function splitCommand(command) {
  const segments = [];
  let words = [];
  let word = '';
  let inWord = false;
  let quote = null;
  const endWord = () => {
    if (inWord) words.push(word);
    word = '';
    inWord = false;
  };
  const endSegment = () => {
    endWord();
    if (words.length > 0) segments.push(words);
    words = [];
  };
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (quote) {
      if (char === quote) quote = null;
      else if (char === '\\' && quote === '"' && index + 1 < command.length) {
        index += 1;
        word += command[index];
      } else word += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      inWord = true;
    } else if (char === '\\' && index + 1 < command.length) {
      index += 1;
      if (command[index] !== '\n') {
        word += command[index];
        inWord = true;
      }
    } else if (char === '&' && (word.endsWith('>') || command[index + 1] === '>')) {
      word += char;
      inWord = true;
    } else if (char === '&' || char === '|' || char === ';' || char === '\n') {
      if ((char === '&' || char === '|') && command[index + 1] === char) index += 1;
      endSegment();
    } else if (/\s/.test(char) || char === '(' || char === ')' || char === '{' || char === '}') {
      endWord();
    } else {
      word += char;
      inWord = true;
    }
    if (segments.length >= MAX_COMMAND_SEGMENTS) return segments;
  }
  endSegment();
  return segments;
}

function dropRedirections(tokens) {
  const kept = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    // A bare operator such as `>` or `2>` owns the next word; `2>&1` or `>file` is one word.
    if (/^(?:\d*|&)(?:>>?|<<?)&?$/.test(token)) {
      index += 1;
      continue;
    }
    if (/^(?:\d*|&)(?:>>?|<)/.test(token)) continue;
    kept.push(token);
  }
  return kept;
}

const SHELL_KEYWORDS = new Set(['while', 'until', 'if', 'elif', 'then', 'else', 'do', '!']);

// Strips known wrappers and returns the inner command's words, or a nested command string for
// `bash -c` / `sh -c`.
function unwrap(input) {
  let tokens = input;
  for (;;) {
    const name = commandName(tokens[0]);
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0] ?? '')) {
      tokens = tokens.slice(1);
    } else if (name === 'env') {
      let index = 1;
      while (index < tokens.length) {
        if (tokens[index] === '-u') index += 2;
        else if (tokens[index].startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[index]))
          index += 1;
        else break;
      }
      tokens = tokens.slice(index);
    } else if (name === 'timeout') {
      let index = 1;
      while (index < tokens.length && tokens[index].startsWith('-')) {
        index += ['-s', '-k', '--signal', '--kill-after'].includes(tokens[index]) ? 2 : 1;
      }
      tokens = tokens.slice(index + 1);
    } else if (SHELL_KEYWORDS.has(tokens[0] ?? '')) {
      // A loop or condition keyword leads its body: `while sleep 5; do gh pr checks; done`.
      tokens = tokens.slice(1);
    } else if (['time', 'nohup', 'command', 'exec'].includes(name)) {
      tokens = tokens.slice(1);
    } else if (name === 't3-project') {
      const separator = tokens.indexOf('--');
      if (separator === -1 || !tokens.slice(1, separator).some((t) => ['exec', 'run'].includes(t)))
        return { tokens: [] };
      tokens = tokens.slice(separator + 1);
    } else if (name === 'npx' || name === 'bunx') {
      let index = 1;
      while (index < tokens.length && tokens[index].startsWith('-')) index += 1;
      tokens = tokens.slice(index);
    } else if (PACKAGE_MANAGERS.has(name) && ['exec', 'dlx'].includes(packageScript(tokens))) {
      let index = tokens.indexOf(packageScript(tokens)) + 1;
      while (index < tokens.length && tokens[index].startsWith('-')) index += 1;
      tokens = tokens.slice(index);
    } else if (
      ['bash', 'sh', 'zsh'].includes(name) &&
      tokens.slice(1).some((token) => /^-[A-Za-z]*c[A-Za-z]*$/.test(token))
    ) {
      // `-c`, `-lc` or `-ec`: the next word is the nested command.
      const flag = tokens.findIndex(
        (token, index) => index > 0 && /^-[A-Za-z]*c[A-Za-z]*$/.test(token),
      );
      const nested = tokens[flag + 1];
      return typeof nested === 'string' ? { nested } : { tokens: [] };
    } else {
      return { tokens };
    }
  }
}

function classifySegments(command, depth) {
  let best = COMMAND_CLASSES.length;
  for (const segment of splitCommand(stripHeredocs(command))) {
    const unwrapped = unwrap(dropRedirections(segment));
    let index;
    if (unwrapped.nested !== undefined) {
      index = depth < MAX_UNWRAP_DEPTH ? classifySegments(unwrapped.nested, depth + 1) : best;
    } else {
      index = COMMAND_CLASSES.findIndex(([, matches]) => matches(unwrapped.tokens));
      if (index === -1) index = COMMAND_CLASSES.length;
    }
    best = Math.min(best, index);
  }
  return best;
}

// Classifies one shell command string into a fixed class label. The string itself is discarded.
export function classifyCommand(command) {
  if (typeof command !== 'string' || command.length === 0) return OTHER_SHELL_CLASS;
  const index = classifySegments(command.slice(0, MAX_COMMAND_CHARS), 0);
  return index < COMMAND_CLASSES.length ? COMMAND_CLASSES[index][0] : OTHER_SHELL_CLASS;
}

// ---------------------------------------------------------------------------------------------
// Path resolution and the file contract.

function fsDeps(deps) {
  return deps.fs ?? fsPromises;
}

async function lstatOrNull(fs, target) {
  try {
    return await fs.lstat(target);
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    throw new SessionTimingError('UNSAFE_PATH', 'A session path cannot be inspected', {
      cause: error,
    });
  }
}

// A component below the trusted root: absent (null), or a real directory or file, never a link.
async function plainEntry(fs, target, kind) {
  const stat = await lstatOrNull(fs, target);
  if (stat === null) return false;
  if (stat.isSymbolicLink()) fail('UNSAFE_PATH', 'A session path component is a symbolic link');
  if (kind === 'directory' ? !stat.isDirectory() : !stat.isFile())
    fail('UNSAFE_PATH', `A session path component is not a regular ${kind}`);
  return true;
}

function contained(root, target) {
  const relative = path.relative(root, target);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

// The Claude Code config root, resolved once with realpath and then trusted.
async function claudeConfigRoot(deps) {
  const env = deps.env ?? process.env;
  const configured = env.CLAUDE_CONFIG_DIR;
  let root;
  if (configured === undefined || configured === '') {
    root = path.join(deps.homedir ?? os.homedir(), '.claude');
  } else {
    if (typeof configured !== 'string' || !path.isAbsolute(configured))
      fail('UNSAFE_PATH', 'CLAUDE_CONFIG_DIR is not an absolute path');
    root = configured;
  }
  try {
    return await fsDeps(deps).realpath(root);
  } catch {
    fail('NOT_FOUND', 'The Claude Code config root is unavailable');
  }
}

export function claudeProjectName(cwd) {
  return cwd.replace(/[^A-Za-z0-9]/g, '-');
}

// Resolves `<projects>/<project>/<sessionId>.jsonl`. The project is the caller's admitted
// `project`, else the Claude project name of the caller's `checkout`; the helper's own working
// directory never decides the scope.
async function resolveClaudeSession(request, sessionId, deps) {
  const fs = fsDeps(deps);
  const root = await claudeConfigRoot(deps);
  const projects = path.join(root, 'projects');
  if (!(await plainEntry(fs, projects, 'directory')))
    fail('NOT_FOUND', 'The Claude Code projects directory is unavailable');
  const checkoutProject = request.checkout === null ? null : claudeProjectName(request.checkout);
  const project = request.project ?? checkoutProject;
  if (!CLAUDE_PROJECT_RE.test(project))
    fail('INVALID_INPUT', 'The checkout has no Claude Code project name');
  const projectDir = path.join(projects, project);
  const file = path.join(projectDir, `${sessionId}.jsonl`);
  if (!contained(projects, projectDir) || path.dirname(file) !== projectDir)
    fail('UNSAFE_PATH', 'The session path leaves the projects directory');
  const found =
    (await plainEntry(fs, projectDir, 'directory')) && (await plainEntry(fs, file, 'file'));
  if (!found) {
    // One further exact path, never a search: an admitted project that does not hold a session
    // which the caller's checkout project does hold is a scope mismatch.
    if (
      request.project !== null &&
      checkoutProject !== null &&
      project !== checkoutProject &&
      CLAUDE_PROJECT_RE.test(checkoutProject)
    ) {
      const other = path.join(projects, checkoutProject, `${sessionId}.jsonl`);
      if (await lstatOrNull(fs, other))
        fail('SCOPE_MISMATCH', 'The session lies outside the admitted project scope');
    }
    fail('NOT_FOUND', 'The session file does not exist in the admitted project');
  }
  return { file, projectDir };
}

// The admitted session's own `<session>/subagents/agent-<agentId>.jsonl` files in name order.
// This lists names bound to the admitted identity; it is no session search.
async function listSubagentFiles(projectDir, sessionId, deps) {
  const fs = fsDeps(deps);
  const sessionDir = path.join(projectDir, sessionId);
  if (!(await plainEntry(fs, sessionDir, 'directory'))) return { files: [], truncated: false };
  const directory = path.join(sessionDir, 'subagents');
  if (!(await plainEntry(fs, directory, 'directory'))) return { files: [], truncated: false };
  let names;
  try {
    names = await fs.readdir(directory);
  } catch (error) {
    throw new SessionTimingError('UNSAFE_PATH', 'The subagent directory cannot be listed', {
      cause: error,
    });
  }
  const files = names
    .map((name) => [name, SUBAGENT_FILE_RE.exec(name)])
    .filter(([, match]) => match)
    .map(([name, match]) => ({ file: path.join(directory, name), agentId: match[1] }))
    .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  return {
    files: files.slice(0, MAX_SUBAGENT_FILES),
    truncated: files.length > MAX_SUBAGENT_FILES,
  };
}

// Streams one regular `.jsonl` file line by line, opened with O_NOFOLLOW, up to `limit` bytes.
// Only the bytes present at open time are read, so a growing live session stays consistent.
async function readLines(filename, limit, deps, onLine) {
  const fs = fsDeps(deps);
  if (path.extname(filename) !== '.jsonl') fail('UNSAFE_PATH', 'A session file must be .jsonl');
  if (typeof constants.O_NOFOLLOW !== 'number') fail('UNSAFE_PATH', 'No safe file adapter');
  let handle;
  try {
    handle = await fs.open(
      filename,
      constants.O_RDONLY | constants.O_NOFOLLOW | (constants.O_NONBLOCK ?? 0),
    );
  } catch (error) {
    if (error?.code === 'ENOENT') fail('NOT_FOUND', 'The session file does not exist');
    throw new SessionTimingError('UNSAFE_PATH', 'The session file cannot be opened safely', {
      cause: error,
    });
  }
  try {
    await streamLines(handle, limit, onLine);
  } finally {
    await handle.close();
  }
}

// A stat or read failure becomes a coded error, so a bad subagent file fails only its row; an
// unexpected failure while parsing a line stays an internal error.
async function fileIo(operation) {
  try {
    return await operation();
  } catch (error) {
    throw new SessionTimingError('UNSAFE_PATH', 'The session file cannot be read safely', {
      cause: error,
    });
  }
}

async function streamLines(handle, limit, onLine) {
  const stat = await fileIo(() => handle.stat());
  if (!stat.isFile()) fail('UNSAFE_PATH', 'The session file is not a regular file');
  if (stat.size > limit) fail('TOO_LARGE', 'The session file exceeds the size bound');
  const decoder = new TextDecoder('utf-8');
  const buffer = Buffer.alloc(Math.max(1, Math.min(READ_CHUNK_BYTES, stat.size)));
  let remaining = stat.size;
  let pieces = [];
  while (remaining > 0) {
    const { bytesRead } = await fileIo(() =>
      handle.read(buffer, 0, Math.min(buffer.length, remaining), null),
    );
    if (bytesRead === 0) break;
    remaining -= bytesRead;
    const text = decoder.decode(buffer.subarray(0, bytesRead), { stream: true });
    let start = 0;
    for (let newline = text.indexOf('\n'); newline !== -1; newline = text.indexOf('\n', start)) {
      pieces.push(text.slice(start, newline));
      onLine(pieces.join(''));
      pieces = [];
      start = newline + 1;
    }
    if (start < text.length) pieces.push(text.slice(start));
  }
  pieces.push(decoder.decode());
  const last = pieces.join('');
  if (last.length > 0) onLine(last);
}

// ---------------------------------------------------------------------------------------------
// Content-free reading and interval segmentation.

function timestampMs(value) {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function contentBlocks(entry) {
  const content = object(entry.message) ? entry.message.content : undefined;
  return Array.isArray(content) ? content.filter(object) : [];
}

// A user entry that a host task notification produced: a finished background command or agent.
function isTaskNotification(entry) {
  return (
    (object(entry.origin) && entry.origin.kind === 'task-notification') ||
    entry.turnOrigin === 'task_notification'
  );
}

// A user entry another agent wrote to resume this session; reads no other `origin` key. The wait
// before it is `awaitingAgent`, not `awaitingUser`: no human was being waited for.
function isAgentResume(entry) {
  return (
    object(entry.origin) && (entry.origin.kind === 'coordinator' || entry.origin.kind === 'peer')
  );
}

function toolName(value) {
  return typeof value === 'string' && TOOL_NAME_RE.test(value) ? value : 'unknown-tool';
}

function effectiveLimitMs(timeout) {
  if (typeof timeout === 'number' && Number.isFinite(timeout) && timeout > 0)
    return Math.min(timeout, SHELL_LIMITS_MS.max);
  return SHELL_LIMITS_MS.default;
}

// Builds the interval record of one file. `identity.agentId` is null for a main session; a
// `claude-file` request passes `adoptIdentity` and takes the identity from the file itself.
function createTimeline(identity, adoptIdentity) {
  const state = {
    sessionId: identity.sessionId,
    agentId: identity.agentId,
    first: null,
    last: null,
    intervals: [],
    request: null,
    requests: { markers: 0, inferred: 0, firstResponse: [] },
    pending: new Map(),
    calls: [],
    turnEndedAt: null,
    anchor: null,
    openStarts: [],
    notes: {
      malformedLines: 0,
      unpairedToolUse: 0,
      compaction: 0,
      backgroundRuns: 0,
      admissionRefused: 0,
      admissionNotCovered: false,
    },
  };

  const checkIdentity = (entry) => {
    if (typeof entry.sessionId === 'string') {
      if (state.sessionId === null && adoptIdentity) state.sessionId = entry.sessionId;
      if (entry.sessionId !== state.sessionId)
        fail('IDENTITY_MISMATCH', 'A session entry names another session');
    }
    if (identity.agentId !== null || adoptIdentity) {
      if (typeof entry.agentId === 'string') {
        if (state.agentId === null && adoptIdentity) state.agentId = entry.agentId;
        if (entry.agentId !== state.agentId)
          fail('IDENTITY_MISMATCH', 'A subagent entry names another agent');
      } else if (identity.agentId !== null && typeof entry.sessionId === 'string') {
        fail('IDENTITY_MISMATCH', 'A subagent entry carries no agent identity');
      }
    }
  };

  const seen = (ms) => {
    state.first = state.first === null ? ms : Math.min(state.first, ms);
    state.last = state.last === null ? ms : Math.max(state.last, ms);
  };

  const push = (category, start, end) => {
    if (!(end > start)) return null;
    const interval = { category, start, end };
    state.intervals.push(interval);
    return interval;
  };

  // A request's model time runs from its start to its last assistant entry; one that never got
  // an assistant entry ends at the entry that closed it, or stays open at read time.
  const finalizeRequest = (at) => {
    const request = state.request;
    if (!request) return;
    const end = request.lastAssistant ?? request.closedAt ?? at;
    if (end === null) state.openStarts.push(request.start);
    else push('model', request.start, end);
    if (request.firstAssistant !== null) {
      state.requests.firstResponse.push({
        ms: request.firstAssistant - request.start,
        inferred: request.inferred,
      });
    }
    state.request = null;
  };

  const startRequest = (start, inferred) => {
    state.request = {
      start,
      inferred,
      firstAssistant: null,
      lastAssistant: null,
      closedAt: null,
      messageId: null,
    };
    if (inferred) state.requests.inferred += 1;
    else state.requests.markers += 1;
  };

  const onMarker = (ms) => {
    finalizeRequest(ms);
    state.turnEndedAt = null;
    // A tool call still unanswered when the next request starts was never paired.
    state.notes.unpairedToolUse += state.pending.size;
    state.pending.clear();
    startRequest(ms, false);
  };

  const onAssistant = (entry, ms) => {
    const message = object(entry.message) ? entry.message : {};
    // Claude Code records host-generated notices as `<synthetic>`; they are no model request.
    // Only a terminal stop reason is kept, as the turn boundary the next prompt's wait starts at.
    if (message.model === SYNTHETIC_MODEL) {
      if (TERMINAL_STOP_REASONS.has(message.stop_reason)) state.turnEndedAt = ms;
      return;
    }
    // The opaque message id only ties the entries of one streamed response together; it is
    // compared here and never returned.
    const messageId = typeof message.id === 'string' ? message.id : null;
    const request = state.request;
    // Claude Code writes one content block per entry and starts tools while the response still
    // streams, so a later block of the same response may follow an earlier tool result.
    const continues =
      request !== null &&
      ((messageId !== null && messageId === request.messageId) || request.closedAt === null);
    if (!continues) {
      finalizeRequest(ms);
      // Without a marker the request start is inferred from the previous user or tool-result
      // entry; pending tool calls stay pending.
      startRequest(state.anchor ?? ms, true);
    }
    const current = state.request;
    state.turnEndedAt = null;
    if (current.firstAssistant === null) current.firstAssistant = ms;
    current.lastAssistant = ms;
    if (messageId !== null) current.messageId = messageId;
    for (const block of contentBlocks(entry)) {
      if (block.type !== 'tool_use' || typeof block.id !== 'string') continue;
      if (state.pending.has(block.id)) continue;
      const name = toolName(block.name);
      const input = object(block.input) ? block.input : {};
      const shell = SHELL_TOOLS.has(name);
      // The command string is classified here and dropped; only the label is kept.
      state.pending.set(block.id, {
        tool: name,
        shell,
        userWait: USER_WAIT_TOOLS.has(name),
        start: ms,
        commandClass: shell ? classifyCommand(input.command) : null,
        limitMs: shell ? effectiveLimitMs(input.timeout) : null,
        background: shell && input.run_in_background === true,
      });
    }
    if (TERMINAL_STOP_REASONS.has(message.stop_reason)) state.turnEndedAt = ms;
  };

  const onUser = (entry, ms) => {
    // A content-free companion entry changes no timing state (no turn boundary, no wait booked,
    // no anchor move); the next user entry decides how the wait is attributed.
    if (
      entry.turnCompanion === true &&
      !contentBlocks(entry).some((block) => block.type === 'tool_result')
    )
      return;
    // A streamed response may never carry a terminal stop reason. A response that ends with no
    // tool call pending and is followed by a prompt or notification (no tool result) is complete;
    // its last entry is the turn boundary. A pending call or a response without entries is not.
    const completedResponseEnd =
      state.request &&
      state.request.lastAssistant !== null &&
      (state.request.closedAt === null || state.request.lastAssistant > state.request.closedAt) &&
      state.pending.size === 0
        ? state.request.lastAssistant
        : null;
    if (state.request && state.request.closedAt === null) state.request.closedAt = ms;
    let toolResults = 0;
    for (const block of contentBlocks(entry)) {
      if (block.type !== 'tool_result') continue;
      toolResults += 1;
      const call =
        typeof block.tool_use_id === 'string' ? state.pending.get(block.tool_use_id) : undefined;
      if (!call) continue;
      state.pending.delete(block.tool_use_id);
      const category = call.shell ? 'shell' : call.userWait ? 'awaitingUser' : 'otherTool';
      const interval = push(category, call.start, ms);
      const durationMs = Math.max(0, ms - call.start);
      if (call.background) state.notes.backgroundRuns += 1;
      state.calls.push({
        tool: call.tool,
        commandClass: call.commandClass,
        userWait: call.userWait,
        // Kept for admission matching only; never returned.
        shell: call.shell,
        background: call.background,
        start: call.start,
        end: ms,
        interval,
        admissionMs: 0,
        durationMs,
        // Within the tolerance on either side of the effective limit, never far past it.
        atLimit:
          call.shell &&
          !call.background &&
          Math.abs(durationMs - call.limitMs) <= AT_LIMIT_TOLERANCE_S * 1000,
      });
    }
    if (toolResults === 0 && state.turnEndedAt === null) state.turnEndedAt = completedResponseEnd;
    if (toolResults === 0 && state.turnEndedAt !== null) {
      if (entry.isCompactSummary === true) {
        // Time across a compaction stays an unattributed gap.
      } else if (isTaskNotification(entry)) push('awaitingAsync', state.turnEndedAt, ms);
      // No human writes into a subagent file, so every resume there is another agent's.
      else if (isAgentResume(entry) || state.agentId !== null)
        push('awaitingAgent', state.turnEndedAt, ms);
      else push('awaitingUser', state.turnEndedAt, ms);
      state.turnEndedAt = null;
    }
    if (entry.isCompactSummary === true) state.notes.compaction += 1;
    state.anchor = ms;
  };

  const onLine = (line) => {
    if (line.trim() === '') return;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      state.notes.malformedLines += 1;
      return;
    }
    if (!object(entry)) {
      state.notes.malformedLines += 1;
      return;
    }
    checkIdentity(entry);
    // Only these three entry types feed the event stream; `api-request-blob` replays earlier
    // content blocks and is ignored with every other type.
    if (!['user', 'assistant', 'api-request'].includes(entry.type)) return;
    const ms = timestampMs(entry.timestamp);
    if (ms === null) {
      state.notes.malformedLines += 1;
      return;
    }
    seen(ms);
    if (entry.type === 'api-request') onMarker(ms);
    else if (entry.type === 'assistant') onAssistant(entry, ms);
    else onUser(entry, ms);
  };

  const finish = () => {
    const lastRequestStart = state.request?.start ?? null;
    finalizeRequest(null);
    for (const call of state.pending.values()) {
      // Without markers, a call that a later request already superseded was never answered.
      if (
        state.requests.markers === 0 &&
        lastRequestStart !== null &&
        call.start < lastRequestStart
      )
        state.notes.unpairedToolUse += 1;
      else state.openStarts.push(call.start);
    }
    state.pending.clear();
    for (const start of state.openStarts) push('open', start, state.last);
    return state;
  };

  return { onLine, finish, state };
}

// `asyncAdmission` is a background run's admission wait, cut out of `awaitingAsync` time only: it
// takes that category's place and is reported as `awaitingAdmission`.
const PRECEDENCE = [
  'shell',
  'otherTool',
  'model',
  'awaitingAdmission',
  'asyncAdmission',
  'awaitingAsync',
  'awaitingUser',
  'awaitingAgent',
  'open',
];
const REPORTED_CATEGORY = Object.freeze({ asyncAdmission: 'awaitingAdmission' });

// Splits the wall span into disjoint segments by precedence; open intervals count as gap.
export function segmentIntervals(intervals, first, last) {
  const segments = Object.fromEntries(SEGMENT_CATEGORIES.map((category) => [category, 0]));
  let openMs = 0;
  if (first === null || last === null || last <= first) return { segments, openMs };
  const points = [];
  for (const { category, start, end } of intervals) {
    const s = Math.max(start, first);
    const e = Math.min(end, last);
    if (e <= s) continue;
    points.push([s, category, 1], [e, category, -1]);
  }
  points.sort((a, b) => a[0] - b[0]);
  const active = Object.fromEntries(PRECEDENCE.map((category) => [category, 0]));
  let previous = first;
  const attribute = (until) => {
    if (until <= previous) return;
    const top = PRECEDENCE.find((category) => active[category] > 0);
    const span = until - previous;
    if (top === undefined) segments.gap += span;
    else if (top === 'open') {
      segments.gap += span;
      openMs += span;
    } else segments[REPORTED_CATEGORY[top] ?? top] += span;
    previous = until;
  };
  for (let index = 0; index < points.length;) {
    const at = points[index][0];
    attribute(at);
    while (index < points.length && points[index][0] === at) {
      active[points[index][1]] += points[index][2];
      index += 1;
    }
  }
  attribute(last);
  return { segments, openMs };
}

const seconds = (ms) => ms / 1000;

function ratio(part, whole) {
  return whole > 0 ? Math.round((part / whole) * 10_000) / 10_000 : null;
}

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function summarize(label, state) {
  const { segments, openMs } = segmentIntervals(state.intervals, state.first, state.last);
  const wallMs = state.first === null ? 0 : state.last - state.first;
  const activeMs = wallMs - segments.awaitingUser - segments.awaitingAgent;
  const busy = Object.fromEntries(
    [
      'model',
      'shell',
      'otherTool',
      'awaitingAdmission',
      'awaitingAsync',
      'awaitingUser',
      'awaitingAgent',
    ].map((category) => [category, 0]),
  );
  // A foreground call's shell interval holds its run time only once admission is split out, so
  // no second counts twice.
  for (const interval of state.intervals) {
    const category = REPORTED_CATEGORY[interval.category] ?? interval.category;
    if (Object.hasOwn(busy, category)) busy[category] += interval.end - interval.start;
  }
  const groups = new Map();
  for (const call of state.calls) {
    const key = `${call.tool}\u0000${call.commandClass ?? ''}`;
    const group = groups.get(key) ?? {
      tool: call.tool,
      commandClass: call.commandClass,
      count: 0,
      totalMs: 0,
      maxMs: 0,
      admissionMs: 0,
      atLimitCount: 0,
    };
    group.count += 1;
    group.totalMs += call.durationMs;
    group.admissionMs += call.admissionMs;
    group.maxMs = Math.max(group.maxMs, call.durationMs);
    if (call.atLimit) group.atLimitCount += 1;
    groups.set(key, group);
  }
  const coverage = [];
  const note = (code, count, extra = {}) => {
    if (count > 0) coverage.push({ code, count, ...extra });
  };
  // In a file with request markers, the markers alone count requests: an entry without a message
  // id after a tool result opens an inferred request for the time split, but no extra request.
  // Inferred request starts are an estimate only in a file that carries no request marker.
  const markerFile = state.requests.markers > 0;
  const estimated = markerFile ? 0 : state.requests.inferred;
  const firstResponses = state.requests.firstResponse
    .filter((response) => !markerFile || !response.inferred)
    .map((response) => response.ms);
  // A user-wait call is no tool work: it is neither a slow call nor a possible approval wait.
  const toolCalls = state.calls.filter((call) => !call.userWait);
  note('unpaired-tool-use', state.notes.unpairedToolUse);
  if (openMs > 0) coverage.push({ code: 'open-at-read-time', seconds: seconds(openMs) });
  note('malformed-lines', state.notes.malformedLines);
  note('compaction', state.notes.compaction);
  note('model-time-estimated', estimated);
  note('background-run-not-observed', state.notes.backgroundRuns);
  note('approval-waits-possible', toolCalls.length);
  note('admission-refused', state.notes.admissionRefused);
  if (state.notes.admissionNotCovered) coverage.push({ code: 'admission-not-covered' });
  return {
    label,
    sessionId: state.sessionId,
    agentId: state.agentId,
    firstTimestamp: state.first === null ? null : new Date(state.first).toISOString(),
    lastTimestamp: state.last === null ? null : new Date(state.last).toISOString(),
    wallSeconds: seconds(wallMs),
    activeSeconds: seconds(activeMs),
    segments: Object.fromEntries(
      Object.entries(segments).map(([category, ms]) => [category, seconds(ms)]),
    ),
    busy: Object.fromEntries(Object.entries(busy).map(([category, ms]) => [category, seconds(ms)])),
    toolShare: ratio(
      segments.shell + segments.otherTool + segments.awaitingAdmission + segments.awaitingAsync,
      activeMs,
    ),
    modelShare: ratio(segments.model, activeMs),
    requests: {
      count: markerFile ? state.requests.markers : state.requests.inferred,
      estimated,
      medianFirstResponseSeconds:
        firstResponses.length === 0 ? null : seconds(median(firstResponses)),
    },
    toolCalls: [...groups.values()]
      .sort((a, b) => b.totalMs - a.totalMs || (a.tool < b.tool ? -1 : 1))
      .map(({ totalMs, maxMs, admissionMs, ...group }) => ({
        ...group,
        totalSeconds: seconds(totalMs),
        maxSeconds: seconds(maxMs),
        admissionSeconds: seconds(admissionMs),
      })),
    topCalls: toolCalls
      .sort((a, b) => b.durationMs - a.durationMs)
      .slice(0, TOP_CALLS)
      .map((call) => ({
        tool: call.tool,
        commandClass: call.commandClass,
        seconds: seconds(call.durationMs),
        atLimit: call.atLimit,
      })),
    coverage,
  };
}

// ---------------------------------------------------------------------------------------------
// Admission records: an optional JSON Lines file whose first line is `{"coveredFrom": <ISO>}` and
// whose every later line is `{"requestedAt", "admittedAt", "endedAt"}` (`admittedAt` null for a
// capacity refusal). Only these timestamps are read; the file is used whole or not at all.

const ISO_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const ADMISSION_RECORD_KEYS = Object.freeze(['admittedAt', 'endedAt', 'requestedAt']);

function isoMs(value) {
  return typeof value === 'string' && ISO_TIMESTAMP_RE.test(value) ? timestampMs(value) : null;
}

// One parsed line, or null when it breaks the record form.
function admissionLine(line, header) {
  let value;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (!object(value)) return null;
  const keys = Object.keys(value).sort();
  if (header)
    return keys.length === 1 && keys[0] === 'coveredFrom' ? isoMs(value.coveredFrom) : null;
  if (keys.join() !== ADMISSION_RECORD_KEYS.join()) return null;
  const requested = isoMs(value.requestedAt);
  const ended = isoMs(value.endedAt);
  const admitted = value.admittedAt === null ? null : isoMs(value.admittedAt);
  if (requested === null || ended === null || requested > ended) return null;
  if (value.admittedAt !== null && (admitted === null || admitted < requested || admitted > ended))
    return null;
  return { requested, admitted, ended };
}

// Reads the records file: `not-recorded` for null, `invalid` for any unreadable, unsafe, over-cap
// or malformed file, else the header's coverage start and every record. Whitespace-only lines are
// skipped like the session reader's blank lines, but still count against the line cap.
async function readAdmission(file, deps) {
  if (file === null) return { status: 'not-recorded' };
  const maxLines = deps.maxAdmissionLines ?? MAX_ADMISSION_LINES;
  let lines = 0;
  let valid = true;
  let coveredFrom = null;
  const records = [];
  try {
    const stat = await lstatOrNull(fsDeps(deps), file);
    if (stat === null || stat.isSymbolicLink() || !stat.isFile()) return { status: 'invalid' };
    await readLines(file, deps.maxAdmissionBytes ?? MAX_ADMISSION_BYTES, deps, (line) => {
      lines += 1;
      if (!valid) return;
      if (lines > maxLines) {
        valid = false;
        return;
      }
      if (line.trim() === '') return;
      const header = coveredFrom === null;
      const parsed = admissionLine(line, header);
      if (parsed === null) valid = false;
      else if (header) coveredFrom = parsed;
      else records.push(parsed);
    });
  } catch (error) {
    if (error instanceof SessionTimingError) return { status: 'invalid' };
    throw error;
  }
  if (!valid || coveredFrom === null) return { status: 'invalid' };
  return { status: 'valid', coveredFrom, records };
}

// Sorted, merged union of [start, end] pairs, clipped to [from, to].
function unionWithin(pairs, from, to) {
  const clipped = pairs
    .map(([start, end]) => [Math.max(start, from), Math.min(end, to)])
    .filter(([start, end]) => end > start)
    .sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [start, end] of clipped) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

// Splits one interval by a sorted, merged union: the covered parts and the remaining parts.
function splitInterval(start, end, union) {
  const covered = unionWithin(union, start, end);
  const rest = [];
  let cursor = start;
  for (const [from, to] of covered) {
    if (from > cursor) rest.push([cursor, from]);
    cursor = to;
  }
  if (end > cursor) rest.push([cursor, end]);
  return { covered, rest };
}

const spanMs = (pairs) => pairs.reduce((total, [start, end]) => total + end - start, 0);
const waitOf = (record) => [record.requested, record.admitted ?? record.ended];

// A foreground call's wait is carved out of its own shell interval.
function applyForeground(state, call, chain) {
  const union = unionWithin(chain.map(waitOf), call.start, call.end);
  if (union.length === 0 || call.interval === null) return;
  const { covered, rest } = splitInterval(call.interval.start, call.interval.end, union);
  call.interval.end = call.interval.start;
  for (const [start, end] of rest) state.intervals.push({ category: 'shell', start, end });
  for (const [start, end] of covered)
    state.intervals.push({ category: 'awaitingAdmission', start, end });
  call.admissionMs += spanMs(covered);
}

// A state's background runs reclassify only time the row already books as `awaitingAsync`. Each
// call's own wait is measured against the original async spans, so overlapping calls each report
// their full wait; the union of all their waits is then reclassified once for the row totals.
function applyBackground(state, entries) {
  const original = state.intervals
    .filter((item) => item.category === 'awaitingAsync')
    .map(({ start, end }) => ({ start, end }));
  for (const { call, records } of entries) {
    const own = unionWithin(records.map(waitOf), -Infinity, Infinity);
    for (const { start, end } of original)
      call.admissionMs += spanMs(splitInterval(start, end, own).covered);
  }
  const union = unionWithin(
    entries.flatMap(({ records }) => records.map(waitOf)),
    -Infinity,
    Infinity,
  );
  for (const interval of state.intervals.filter((item) => item.category === 'awaitingAsync')) {
    const { covered, rest } = splitInterval(interval.start, interval.end, union);
    if (covered.length === 0) continue;
    interval.end = interval.start;
    for (const [start, end] of rest)
      state.intervals.push({ category: 'awaitingAsync', start, end });
    for (const [start, end] of covered)
      state.intervals.push({ category: 'asyncAdmission', start, end });
  }
}

// Matches every record to at most one Bash call across the measured rows and splits the matched
// waits out. Returns the request-level coverage entries.
function attributeAdmission(states, admission) {
  if (admission.status === 'not-recorded') return [{ code: 'admission-not-recorded' }];
  if (admission.status === 'invalid') return [{ code: 'admission-invalid' }];
  const slack = ADMISSION_SLACK_S * 1000;
  const foreground = [];
  const background = [];
  for (const state of states) {
    if (state.first !== null && state.first < admission.coveredFrom)
      state.notes.admissionNotCovered = true;
    for (const call of state.calls) {
      if (call.shell)
        (call.background ? background : foreground).push({ state, call, records: [] });
    }
  }
  let unmatched = 0;
  for (const record of admission.records) {
    // A record outside every row's span belongs to another session or time and is ignored.
    const inSpan = states.some(
      (state) =>
        state.first !== null &&
        record.requested <= state.last + slack &&
        record.ended >= state.first - slack,
    );
    if (!inSpan) continue;
    const spans = foreground.filter(
      ({ call }) => record.requested >= call.start - slack && record.ended <= call.end + slack,
    );
    const launches = background.filter(
      ({ call }) => Math.abs(record.requested - call.start) <= slack,
    );
    // Among several candidates, a foreground call whose result lies within the slack of the run's
    // end wins; a background launch returns at once and cannot meet that test.
    const near = spans.filter(({ call }) => Math.abs(call.end - record.ended) <= slack);
    let target = null;
    if (spans.length === 1 && launches.length === 0) target = spans[0];
    else if (near.length === 1) target = near[0];
    else if (spans.length === 0 && launches.length === 1) target = launches[0];
    if (target) target.records.push(record);
    else unmatched += 1;
  }
  for (const { state, call, records } of foreground) {
    if (records.length === 0) continue;
    // The call's latest run must end at its result; otherwise none of its records is its own.
    const ordered = [...records].sort((a, b) => b.ended - a.ended);
    if (ordered[0].ended < call.end - slack) {
      unmatched += records.length;
      continue;
    }
    // One sequential chain, kept from the latest-ending record backwards.
    const chain = [];
    for (const record of ordered) {
      if (chain.length === 0 || record.ended <= chain.at(-1).requested + slack) chain.push(record);
      else unmatched += 1;
    }
    state.notes.admissionRefused += chain.filter((record) => record.admitted === null).length;
    applyForeground(state, call, chain);
  }
  const byState = new Map();
  for (const { state, call, records } of background) {
    if (records.length === 0) continue;
    state.notes.admissionRefused += records.filter((record) => record.admitted === null).length;
    byState.set(state, [...(byState.get(state) ?? []), { call, records }]);
  }
  for (const [state, entries] of byState) applyBackground(state, entries);
  return unmatched > 0 ? [{ code: 'admission-unmatched', count: unmatched }] : [];
}

async function measureFile(file, identity, deps, adoptIdentity = false) {
  const timeline = createTimeline(identity, adoptIdentity);
  await readLines(file, deps.maxSessionBytes ?? MAX_SESSION_BYTES, deps, timeline.onLine);
  const state = timeline.finish();
  if (state.sessionId === null) fail('IDENTITY_MISMATCH', 'The file names no session identity');
  return state;
}

async function measureClaudeFile(request, deps) {
  const filename = request.path;
  // Only the final component is checked for a literal path.
  const stat = await lstatOrNull(fsDeps(deps), filename);
  if (stat === null) fail('NOT_FOUND', 'The session file does not exist');
  if (stat.isSymbolicLink()) fail('UNSAFE_PATH', 'The session file is a symbolic link');
  if (!stat.isFile()) fail('UNSAFE_PATH', 'The session file is not a regular file');
  const state = await measureFile(filename, { sessionId: null, agentId: null }, deps, true);
  return { session: { kind: 'claude-file' }, rows: [summarize('main', state)], coverage: [] };
}

// The current conversation's session ID comes from the host environment only.
function currentSessionId(deps) {
  const value = (deps.env ?? process.env).CLAUDE_CODE_SESSION_ID;
  if (value === undefined || value === '')
    fail('NOT_FOUND', 'No current Claude Code session identity is available');
  return segmentValue(value, CLAUDE_ID_RE, 'CLAUDE_CODE_SESSION_ID');
}

async function measureClaudeSession(request, deps) {
  const sessionId = request.kind === 'claude-current' ? currentSessionId(deps) : request.sessionId;
  const { file, projectDir } = await resolveClaudeSession(request, sessionId, deps);
  const main = await measureFile(file, { sessionId, agentId: null }, deps);
  // Each entry is a measured state or a finished error row; rows are summarized only after the
  // admission records, which span rows, are attributed.
  const measured = [{ label: 'main', state: main }];
  const coverage = [];
  if (request.includeSubagents) {
    const { files, truncated } = await listSubagentFiles(projectDir, sessionId, deps);
    if (truncated) coverage.push({ code: 'subagents-truncated', count: MAX_SUBAGENT_FILES });
    for (const [index, { file: subagentFile, agentId }] of files.entries()) {
      const label = `subagent ${index + 1}`;
      try {
        if (!(await plainEntry(fsDeps(deps), subagentFile, 'file')))
          fail('NOT_FOUND', 'The subagent file disappeared');
        const state = await measureFile(subagentFile, { sessionId, agentId }, deps);
        measured.push({ label, state });
      } catch (error) {
        if (!(error instanceof SessionTimingError)) throw error;
        // One bad subagent file never fails the request; no partial number is guessed.
        measured.push({ row: { label, sessionId, agentId, error: { code: error.code } } });
      }
    }
  }
  // Without the key no admission code appears; the file is read only after the transcripts.
  if (request.admissionFile !== undefined) {
    const admission = await readAdmission(request.admissionFile, deps);
    const states = measured.filter((entry) => entry.state).map((entry) => entry.state);
    coverage.push(...attributeAdmission(states, admission));
  }
  const rows = measured.map((entry) => entry.row ?? summarize(entry.label, entry.state));
  return {
    // Only a caller-supplied project is echoed; a checkout scope stays a label.
    session:
      request.project === null
        ? { kind: request.kind, sessionId, scope: 'checkout' }
        : { kind: request.kind, sessionId, project: request.project, scope: 'project' },
    rows,
    coverage,
  };
}

export async function measure(input, deps = {}) {
  const request = validateRequest(input);
  const data =
    request.kind === 'claude-file'
      ? await measureClaudeFile(request, deps)
      : await measureClaudeSession(request, deps);
  return {
    ...data,
    limits: {
      maxSessionBytes: deps.maxSessionBytes ?? MAX_SESSION_BYTES,
      atLimitToleranceSeconds: AT_LIMIT_TOLERANCE_S,
      topCalls: TOP_CALLS,
    },
  };
}

export async function executeOperation(operation, input = {}, deps = {}) {
  try {
    if (!SESSION_TIMING_OPERATIONS.includes(operation))
      fail('INVALID_INPUT', 'Unknown session-timing operation');
    return { ok: true, operation, data: await measure(input, deps) };
  } catch (error) {
    return errorEnvelope(operation, error);
  }
}

export function errorEnvelope(operation, error) {
  const normalized =
    error instanceof SessionTimingError
      ? error
      : new SessionTimingError('INTERNAL_ERROR', 'Unexpected session-timing failure', {
          cause: error,
        });
  return {
    ok: false,
    operation: operation ?? null,
    error: { code: normalized.code, message: normalized.message },
  };
}

export function exitCodeFor(envelope) {
  if (envelope.ok) return 0;
  return envelope.error.code === 'INVALID_INPUT' ? 2 : 1;
}
