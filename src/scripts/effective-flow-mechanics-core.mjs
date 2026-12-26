// Deterministic mechanics of six procedures that used to exist only as prose:
//
// - base-branch resolution (`base-branch-resolve`, `base-branch-fetch`),
// - dated name allocation with per-family collision suffixes (`name-allocate`),
// - delivery branch naming with hidden-mode disclosure stripping (`delivery-branch-name`),
// - ADR numbering (`adr-observe`, `adr-allocate`),
// - plan-reference resolution (`plan-reference-resolve`),
// - review-scope classification of a commit, range or branch argument (`review-scope-resolve`).
//
// The owning fragments keep the judgment and the outcome handling; this module computes only what
// they make mechanical. It imports the code that owns a rule instead of copying it, and only from
// leaf modules whose own imports are `node:` built-ins: `plan-lint-core` (plan-file contract, plan
// roots, safe reader, size bound), `delivery-selection-core` (fetch hardening), `remote-tracker-shared-core`
// (disclosure patterns and the visibility enum), `runtime-state-guard` (which inherited Git variables
// redirect a call), and `dated-name-allocation` (the error class,
// the local date, the slug, the directory containment and the first-free-name search, shared with the runtime-state helper). It spawns nothing: Git runs through the injected runner, which the CLI
// takes from `process-runner.mjs`. Every operation is a computation or a read, except that
// `base-branch-fetch` updates remote-tracking refs through `git fetch`.

import nodeFs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
  MAX_PLAN_BYTES,
  PlanLintError,
  UNATTENDED_PLAN_NAME,
  baseBranchValueValid,
  classifyPlanText,
  listTopLevel,
  readPlanFile,
  refPathProblem,
  resolveFileEntry,
  resolveRoots,
} from './plan-lint-core.mjs';
import {
  DeliverySelectionError,
  HOOKS_DISABLED,
  UPSTREAM_FETCH_TIMEOUT_MS,
  diagnosticText,
  fetchableUpstream,
  nonInteractiveFetchEnv,
} from './delivery-selection-core.mjs';
import {
  PRODUCT_NAME_PATTERNS,
  RemoteTrackerError,
  VISIBILITY_VALUES,
  assertUndisclosed,
} from './remote-tracker-shared-core.mjs';
import {
  MAX_SUFFIX,
  MechanicsError,
  REVIEW_REPORT_LOCAL_FAMILY,
  containedDirectory,
  entryExists,
  firstFreeName,
  isInside,
  lexicalProblem,
  localDate,
  lstatOrNull,
  posixJoin,
  requireString,
  slugify,
} from './dated-name-allocation.mjs';
import { gitBaseEnv } from './runtime-state-guard.mjs';

export { MechanicsError, localDate, slugify };

export const MECHANICS_OPERATIONS = Object.freeze([
  'base-branch-resolve',
  'base-branch-fetch',
  'name-allocate',
  'delivery-branch-name',
  'adr-observe',
  'adr-allocate',
  'plan-reference-resolve',
  'review-scope-resolve',
]);

// The CLI reads at most this much stdin, like `setup-status.mjs`.
export const MAX_STDIN_BYTES = 64 * 1024;

// The tools that name a delivery branch: every tool embedding `worktree-integration`, plus
// `deliver`, which names `<prefix>/deliver/<slug>` itself. A test compares this list with the tool
// sources, so a new branch-producing tool fails until it is listed here.
export const BRANCH_SKILLS = Object.freeze([
  'build',
  'deliver',
  'docs',
  'fix',
  'iterate',
  'maintain',
  'refactor',
]);

// The workflows that write a `review-report-YYYY-MM-DD-<workflow>` report: every tool embedding
// `unresolved-review-report`. Guarded against the tool sources like `BRANCH_SKILLS`.
export const REPORT_WORKFLOWS = Object.freeze(['build', 'fix', 'maintain', 'refactor']);

// One row per name family: its required inputs, the suffix the first collision takes, and the
// name stem. A suffixed name is `<stem>-<N>.md`, an unsuffixed one `<stem>.md`.
const FAMILIES = Object.freeze({
  plan: { inputs: ['text'], start: 2, planRoots: true, stem: (v) => `${v.date}-${v.slug}` },
  concept: { inputs: ['text'], start: 2, stem: (v) => `${v.date}-${v.slug}` },
  'unattended-plan': {
    inputs: ['text', 'issue'],
    start: 2,
    planRoots: true,
    stem: (v) => `${v.date}-issue-${v.issue}-${v.slug}`,
  },
  'review-report-plan': {
    inputs: ['planSlug'],
    start: 1,
    stem: (v) => `review-report-${v.date}-plan-${v.planSlug}`,
  },
  'review-report-workflow': {
    inputs: ['workflow'],
    start: 1,
    stem: (v) => `review-report-${v.date}-${v.workflow}`,
  },
  'review-report-security': {
    inputs: [],
    start: 1,
    stem: (v) => `review-report-${v.date}-security`,
  },
  'review-report-local': REVIEW_REPORT_LOCAL_FAMILY,
  investigation: { inputs: ['text'], start: 1, stem: (v) => `investigation-${v.date}-${v.slug}` },
});

export const NAME_FAMILIES = Object.freeze(Object.keys(FAMILIES));

const NAME_INPUTS = ['text', 'issue', 'workflow', 'planSlug'];

// The plan-numbering slug alphabet: `a–z`, `0–9`, inner hyphens.
const SLUG = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
// A full object ID, SHA-1 or SHA-256.
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

const EXIT_CODES = Object.freeze({ INVALID_INPUT: 2, UNSAFE_PATH: 3 });

function fail(code, message, details = {}) {
  throw new MechanicsError(code, message, details);
}

// ---------------------------------------------------------------------------------------------
// Error re-coding at the core boundary

// Errors from the imported cores keep their message and take this helper's code.
export function recodeError(error) {
  if (error instanceof MechanicsError) return error;
  if (error instanceof PlanLintError) {
    if (error.code === 'INVALID_PAYLOAD' || error.code === 'INVALID_CWD') {
      return new MechanicsError('INVALID_INPUT', error.message);
    }
    if (error.code === 'UNSAFE_PATH') return new MechanicsError('UNSAFE_PATH', error.message);
    // NOT_FOUND reaches here only from root resolution (a dangling, looping or non-directory
    // planDir) or a plan file that vanished after listing; `details.sourceCode` keeps the origin.
    // A single entry that is not found is handled where it is resolved, as no candidate.
    if (error.code === 'NOT_FOUND') {
      return new MechanicsError('UNSAFE_PATH', error.message, { sourceCode: 'NOT_FOUND' });
    }
    if (error.code === 'COMMAND_FAILED') return new MechanicsError('COMMAND_FAILED', error.message);
    return new MechanicsError('INTERNAL', error.message);
  }
  if (error instanceof DeliverySelectionError || error instanceof RemoteTrackerError) {
    if (String(error.code).startsWith('INVALID_')) {
      return new MechanicsError('INVALID_INPUT', error.message);
    }
    if (error.code === 'COMMAND_FAILED') {
      return new MechanicsError('COMMAND_FAILED', error.message);
    }
    return new MechanicsError('INTERNAL', error.message);
  }
  return new MechanicsError('INTERNAL', error?.message ?? 'unexpected mechanics failure');
}

// ---------------------------------------------------------------------------------------------
// Input validation

function requireInput(input, allowed) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    fail('INVALID_INPUT', 'the input must be a JSON object');
  }
  const unknown = Object.keys(input).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    fail('INVALID_INPUT', `unknown input keys: ${unknown.join(', ')}`, { keys: unknown });
  }
  return input;
}

function requireEnum(value, field, allowed) {
  if (!allowed.includes(value)) {
    fail('INVALID_INPUT', `${field} must be one of ${allowed.join(', ')}`, { field });
  }
  return value;
}

function requireBoolean(value, field) {
  if (typeof value !== 'boolean') fail('INVALID_INPUT', `${field} must be a boolean`, { field });
  return value;
}

// `cwd` is the verified absolute root of the run; its canonical path anchors every containment.
function requireCwd(input, fs) {
  const cwd = requireString(input.cwd, 'cwd');
  if (!path.isAbsolute(cwd))
    fail('INVALID_INPUT', 'cwd must be an absolute path', { field: 'cwd' });
  let stat;
  try {
    stat = fs.statSync(cwd);
  } catch {
    stat = null;
  }
  if (!stat?.isDirectory()) {
    fail('INVALID_INPUT', 'cwd is not an existing directory', { field: 'cwd' });
  }
  return fs.realpathSync(cwd);
}

// A branch name never starts with `-`, so it can never be read as an option. This is a rule
// about branch names; the fetch guard and `--` stay in force on top of it.
function requireBranchName(value, field) {
  requireString(value, field);
  if (value.startsWith('-')) {
    fail('INVALID_INPUT', `${field} must not start with "-"`, { field });
  }
  return value;
}

// ---------------------------------------------------------------------------------------------
// Git through the injected runner

function requireRunner(runner) {
  if (typeof runner !== 'function') {
    fail('INTERNAL', 'operation requires an injected process runner');
  }
  return runner;
}

function asText(value) {
  if (value === undefined || value === null) return '';
  return Buffer.isBuffer(value) ? value.toString('utf8') : String(value);
}

// `env`, when given, is spread over the process environment by the runner; omitted, the call is
// unchanged.
async function git(runner, cwd, args, allowed = [0], env = undefined) {
  const result = await requireRunner(runner)({
    executable: 'git',
    args: ['-C', cwd, ...args],
    ...(env === undefined ? {} : { env }),
  });
  if (result?.error) {
    fail('COMMAND_FAILED', 'git could not be started', { args, code: result.error.code ?? null });
  }
  if (!allowed.includes(result?.status)) {
    fail('COMMAND_FAILED', 'git failed', {
      args,
      status: result?.status ?? null,
      stderr: diagnosticText(result?.stderr),
    });
  }
  return { status: result.status, stdout: asText(result.stdout), stderr: asText(result.stderr) };
}

async function remoteNames(runner, cwd) {
  const { stdout } = await git(runner, cwd, ['remote']);
  return stdout.split('\n').filter((line) => line !== '');
}

// Resolves a revision to a commit id, or null. Always `--verify` and `--end-of-options`, so a
// value starting with `-` is a revision that does not resolve, never an option.
async function resolveCommit(runner, cwd, revision, env = undefined) {
  const { status, stdout } = await git(
    runner,
    cwd,
    ['rev-parse', '--verify', '--quiet', '--end-of-options', `${revision}^{commit}`],
    [0, 1, 128],
    env,
  );
  const oid = stdout.trim();
  return status === 0 && OBJECT_ID.test(oid) ? oid : null;
}

async function originHeadBranch(runner, cwd) {
  const { status, stdout } = await git(
    runner,
    cwd,
    ['symbolic-ref', '-q', 'refs/remotes/origin/HEAD'],
    [0, 1, 128],
  );
  const ref = stdout.trim();
  return status === 0 && ref.startsWith('refs/remotes/origin/')
    ? ref.slice('refs/remotes/origin/'.length)
    : null;
}

async function configValue(runner, cwd, key) {
  const { status, stdout } = await git(runner, cwd, ['config', '--get', key], [0, 1]);
  const value = stdout.trim();
  return status === 0 && value !== '' ? value : null;
}

async function branchNameValid(runner, cwd, name) {
  const { status } = await git(runner, cwd, ['check-ref-format', '--branch', name], [0, 1, 128]);
  return status === 0;
}

// ---------------------------------------------------------------------------------------------
// base-branch-resolve

// The precedence is: a user's `Base branch:` argument (`argumentBaseBranch`), a plan's
// `**Base branch:**` value (`planBaseBranch`), the configured `delivery.baseBranch`, the derived
// default. Both the argument and the plan value are always `origin/<branch>`; when both are present
// and differ, the call fails `INVALID_INPUT` naming both before any `git` call. `source` names which
// of argument, plan, configuration or the derived default supplied the value.
async function baseBranchResolve(input, deps) {
  requireInput(input, ['cwd', 'configured', 'planBaseBranch', 'argumentBaseBranch']);
  const cwd = requireCwd(input, deps.fs);
  const configured = input.configured ?? null;
  if (configured !== null) requireString(configured, 'configured');
  const planBaseBranch = requireBaseBranchValue(input, 'planBaseBranch');
  const argumentBaseBranch = requireBaseBranchValue(input, 'argumentBaseBranch');
  if (
    argumentBaseBranch !== null &&
    planBaseBranch !== null &&
    argumentBaseBranch !== planBaseBranch
  ) {
    fail(
      'INVALID_INPUT',
      `argumentBaseBranch ${argumentBaseBranch} differs from planBaseBranch ${planBaseBranch}`,
      { field: 'argumentBaseBranch', argument: argumentBaseBranch, plan: planBaseBranch },
    );
  }
  const runner = deps.runner;
  const remotes = await remoteNames(runner, cwd);
  const selected = argumentBaseBranch ?? planBaseBranch ?? configured;
  const derived = selected === null;
  const source =
    argumentBaseBranch !== null
      ? 'argument'
      : planBaseBranch !== null
        ? 'plan'
        : derived
          ? 'derived'
          : 'configuration';
  return { ...(await resolveBaseValue(runner, cwd, remotes, selected, derived)), source };
}

// An optional `origin/<branch>` input: null when absent, otherwise validated with the shared
// plan-header rule.
function requireBaseBranchValue(input, field) {
  const value = input[field] ?? null;
  if (value === null) return null;
  requireString(value, field);
  if (!baseBranchValueValid(value)) {
    fail('INVALID_INPUT', `${field} must be origin/<branch>`, { field });
  }
  return value;
}

async function resolveBaseValue(runner, cwd, remotes, selected, derived) {
  let value = selected;
  if (derived) {
    const head = await originHeadBranch(runner, cwd);
    value = `origin/${head ?? 'main'}`;
  }
  const slash = value.indexOf('/');
  // Only a leading part that `git remote` lists makes a remote ref; a value without `/` never is.
  if (slash > 0 && remotes.includes(value.slice(0, slash))) {
    const branch = value.slice(slash + 1);
    if (branch === '') return { outcome: 'unresolvable', value, derived };
    return { outcome: 'fetch-required', value, derived, remote: value.slice(0, slash), branch };
  }
  const oid = await resolveCommit(runner, cwd, value);
  if (oid) return { outcome: 'resolved', value, derived, baseRef: value, localBranch: value, oid };
  if (slash > 0) {
    const candidate = value.slice(slash + 1);
    const substitutedOid = candidate === '' ? null : await resolveCommit(runner, cwd, candidate);
    if (substitutedOid) {
      return {
        outcome: 'resolved-substituted',
        value,
        derived,
        baseRef: candidate,
        localBranch: candidate,
        oid: substitutedOid,
      };
    }
  }
  return { outcome: 'unresolvable', value, derived };
}

// ---------------------------------------------------------------------------------------------
// base-branch-fetch

// A refusal escalation can fix: a sandbox network denial, or EPERM/EACCES on a write below `.git`.
// An SSH authentication failure is never one of them, because escalation cannot fix credentials.
const SSH_AUTH_FAILURE = /Permission denied \((?:publickey|password|keyboard-interactive)/i;
// Each pattern tests one local stderr line: a `remote:` line is the server's text, URLs are removed
// first, and `sandbox` must stand alone, so a host or path naming `sandbox` or `….git/` never
// matches.
const DENIAL_PATTERNS = Object.freeze([
  /(?<![\w./-])sandbox(?![\w./-])[^\n]*\b(?:denied|blocked|refused|network)\b/i,
  /\b(?:connect|socket)[^\n]*(?:Operation not permitted|\bEPERM\b)/i,
  /\.git\/[^\n]*(?:Operation not permitted|Permission denied|\bEPERM\b|\bEACCES\b)/i,
]);

function fetchRefused(stderr) {
  if (SSH_AUTH_FAILURE.test(stderr)) return false;
  const lines = stderr
    .split(/\r?\n/)
    .filter((line) => !/^remote:/i.test(line.trim()))
    .map((line) => line.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<url>'));
  return lines.some((line) => DENIAL_PATTERNS.some((pattern) => pattern.test(line)));
}

async function baseBranchFetch(input, deps) {
  requireInput(input, ['cwd', 'remote', 'branch', 'deliberateDivergence']);
  const cwd = requireCwd(input, deps.fs);
  const remote = requireString(input.remote, 'remote');
  const branch = requireBranchName(input.branch, 'branch');
  const deliberateDivergence = requireBoolean(
    input.deliberateDivergence ?? false,
    'deliberateDivergence',
  );
  const runner = deps.runner;
  if (!(await remoteNames(runner, cwd)).includes(remote)) {
    fail('INVALID_INPUT', 'remote is not a configured remote', { field: 'remote' });
  }
  const ref = `refs/heads/${branch}`;
  if (!(await fetchableUpstream(cwd, remote, ref, runner))) {
    fail('INVALID_INPUT', 'branch is not a fetchable branch name', { field: 'branch' });
  }
  const env = nonInteractiveFetchEnv({
    environment: deps.env ?? process.env,
    // The shipped runner spreads the fetch env over `process.env`.
    inheritedEnvironment: process.env,
    configuredSshCommand: await configValue(runner, cwd, 'core.sshCommand'),
    configuredSshVariant: await configValue(runner, cwd, 'ssh.variant'),
  });
  const result = await requireRunner(runner)({
    executable: 'git',
    args: ['-C', cwd, ...HOOKS_DISABLED, 'fetch', '--no-tags', '--quiet', '--', remote, ref],
    env,
    timeoutMs: UPSTREAM_FETCH_TIMEOUT_MS,
    processGroup: true,
  });
  if (
    result?.forcedKill === true ||
    result?.timedOut === true ||
    result?.error?.code === 'ETIMEDOUT'
  ) {
    return { outcome: 'fetch-failed', remote, branch, error: 'timeout' };
  }
  if (result?.error) {
    return {
      outcome: 'fetch-failed',
      remote,
      branch,
      error: diagnosticText(result.error.code ?? 'command could not be started'),
    };
  }
  if (result?.status !== 0) {
    const stderr = asText(result?.stderr);
    return {
      outcome: fetchRefused(stderr) ? 'fetch-denied' : 'fetch-failed',
      remote,
      branch,
      error: diagnosticText(stderr) || `exit status ${result?.status ?? 'unknown'}`,
    };
  }
  const fetchHeadOid = await resolveCommit(runner, cwd, 'FETCH_HEAD');
  if (fetchHeadOid === null) return { outcome: 'unresolvable', remote, branch };
  // A narrowed fetch refspec or a single-branch clone leaves the tracking ref stale or absent.
  const trackingOid = await resolveCommit(runner, cwd, `refs/remotes/${remote}/${branch}`);
  if (trackingOid !== fetchHeadOid) {
    return { outcome: 'tracking-stale', remote, branch, fetchHeadOid, trackingOid };
  }
  let divergence = null;
  if (remote === 'origin' && !deliberateDivergence) {
    const head = await originHeadBranch(runner, cwd);
    if (
      head !== null &&
      head !== branch &&
      (await resolveCommit(runner, cwd, `refs/remotes/origin/${head}`)) !== null
    ) {
      divergence = { originHead: `origin/${head}` };
    }
  }
  return {
    outcome: 'resolved',
    remote,
    branch,
    baseRef: `${remote}/${branch}`,
    localBranch: branch,
    oid: trackingOid,
    divergence,
  };
}

// ---------------------------------------------------------------------------------------------
// name-allocate

function planRoots(fs, cwd, dir) {
  const roots = resolveRoots({ cwd, planDir: dir }, fs);
  // `resolveRoots` treats a dangling or escaping archive as absent; report it instead of
  // allocating a name that could duplicate an archived plan.
  const archiveIgnored =
    roots.planDirReal !== null &&
    roots.archiveReal === null &&
    entryExists(fs, path.join(roots.planDirReal, 'archive'));
  return { roots, archiveIgnored };
}

async function nameAllocate(input, deps) {
  requireInput(input, ['cwd', 'family', 'dir', ...NAME_INPUTS]);
  const { fs } = deps;
  const cwd = requireCwd(input, fs);
  const family = FAMILIES[requireEnum(input.family, 'family', NAME_FAMILIES)];
  const foreign = NAME_INPUTS.filter(
    (key) => input[key] !== undefined && !family.inputs.includes(key),
  );
  if (foreign.length > 0) {
    fail('INVALID_INPUT', `family ${input.family} takes no ${foreign.join(', ')}`, {
      keys: foreign,
    });
  }
  const values = { date: localDate(deps.now(), deps.timeZone) };
  if (family.inputs.includes('text')) {
    values.slug = slugify(requireString(input.text, 'text', { allowEmpty: true }));
    if (values.slug === '') fail('INVALID_INPUT', 'text yields an empty slug', { field: 'text' });
  }
  if (family.inputs.includes('issue')) {
    if (!Number.isSafeInteger(input.issue) || input.issue < 1) {
      fail('INVALID_INPUT', 'issue must be a positive integer', { field: 'issue' });
    }
    values.issue = input.issue;
  }
  if (family.inputs.includes('workflow')) {
    values.workflow = requireEnum(input.workflow, 'workflow', REPORT_WORKFLOWS);
  }
  if (family.inputs.includes('planSlug')) {
    if (typeof input.planSlug !== 'string' || !SLUG.test(input.planSlug)) {
      fail('INVALID_INPUT', 'planSlug must use the slug alphabet', { field: 'planSlug' });
    }
    values.planSlug = input.planSlug;
  }
  const dir = requireString(input.dir, 'dir');

  const directories = [];
  let archiveIgnored = null;
  if (family.planRoots) {
    const resolved = planRoots(fs, cwd, dir);
    archiveIgnored = resolved.archiveIgnored;
    if (archiveIgnored) return { outcome: 'archive-unusable', archiveIgnored: true };
    if (resolved.roots.planDirReal) directories.push(resolved.roots.planDirReal);
    if (resolved.roots.archiveReal) directories.push(resolved.roots.archiveReal);
  } else {
    const { real } = containedDirectory(fs, cwd, dir, 'dir');
    if (real) directories.push(real);
  }

  const allocated = firstFreeName(fs, {
    directories,
    dir,
    stem: family.stem(values),
    start: family.start,
    check:
      input.family === 'unattended-plan'
        ? (name) => {
            if (!UNATTENDED_PLAN_NAME.test(name)) {
              fail('INTERNAL', 'the composed unattended plan name violates its pattern');
            }
          }
        : undefined,
  });
  return {
    outcome: 'allocated',
    name: allocated.name,
    path: allocated.path,
    date: values.date,
    suffix: allocated.suffix,
    ...(archiveIgnored === null ? {} : { archiveIgnored }),
  };
}

// ---------------------------------------------------------------------------------------------
// delivery-branch-name

const DISCLOSURE_STRIPPERS = PRODUCT_NAME_PATTERNS.map(
  (pattern) =>
    new RegExp(
      `[a-z0-9]*(?:${pattern.source})[a-z0-9]*`,
      pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`,
    ),
);

function discloses(text) {
  return PRODUCT_NAME_PATTERNS.some((pattern) => pattern.test(text));
}

// Removes every disclosure match with the letters or digits attached to it up to the nearest
// hyphen, collapses hyphens, and repeats until nothing matches.
function stripDisclosure(slug) {
  let result = slug;
  while (discloses(result)) {
    for (const stripper of DISCLOSURE_STRIPPERS) result = result.replace(stripper, '');
    result = result.replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  }
  return result;
}

async function deliveryBranchName(input, deps) {
  requireInput(input, ['cwd', 'branchPrefix', 'skill', 'text', 'visibility', 'excludeNames']);
  const cwd = requireCwd(input, deps.fs);
  const prefix = requireString(input.branchPrefix ?? '', 'branchPrefix', { allowEmpty: true });
  if (prefix !== '' && (prefix.startsWith('-') || refPathProblem(prefix) !== null)) {
    fail('INVALID_INPUT', 'branchPrefix is not a valid ref name', { field: 'branchPrefix' });
  }
  const skill = requireEnum(input.skill, 'skill', BRANCH_SKILLS);
  const text = requireString(input.text, 'text', { allowEmpty: true });
  const visibility = requireEnum(input.visibility, 'visibility', VISIBILITY_VALUES);
  const excludeNames = input.excludeNames ?? [];
  if (!Array.isArray(excludeNames)) {
    fail('INVALID_INPUT', 'excludeNames must be an array', { field: 'excludeNames' });
  }
  for (const [index, name] of excludeNames.entries()) {
    if (typeof name !== 'string' || name.startsWith('-') || refPathProblem(name) !== null) {
      fail('INVALID_INPUT', `excludeNames entry ${index} is not a valid branch name`, {
        field: 'excludeNames',
        index,
      });
    }
  }
  const runner = deps.runner;
  for (const [index, name] of excludeNames.entries()) {
    if (!(await branchNameValid(runner, cwd, name))) {
      fail('INVALID_INPUT', `excludeNames entry ${index} is not a valid branch name`, {
        field: 'excludeNames',
        index,
      });
    }
  }
  if (visibility === 'hidden' && discloses(prefix)) return { outcome: 'prefix-discloses' };

  const originalSlug = slugify(text);
  const stripped = visibility === 'hidden' ? stripDisclosure(originalSlug) : originalSlug;
  const slug = stripped === '' ? 'change' : stripped;
  const base = prefix === '' ? `${skill}/${slug}` : `${prefix}/${skill}/${slug}`;
  if (visibility === 'hidden') {
    try {
      assertUndisclosed(base, 'branch');
    } catch (error) {
      if (error instanceof RemoteTrackerError) return { outcome: 'prefix-discloses' };
      throw error;
    }
  }

  const remotes = await remoteNames(runner, cwd);
  const { stdout } = await git(runner, cwd, [
    'for-each-ref',
    '--format=%(refname)',
    'refs/heads',
    'refs/remotes',
  ]);
  const refs = new Set(stdout.split('\n').filter((line) => line !== ''));
  const excluded = new Set(excludeNames);
  const taken = (name) =>
    excluded.has(name) ||
    refs.has(`refs/heads/${name}`) ||
    remotes.some((remote) => refs.has(`refs/remotes/${remote}/${name}`));

  for (let suffix = null; suffix === null || suffix < MAX_SUFFIX;) {
    const branch = suffix === null ? base : `${base}-${suffix}`;
    if (!taken(branch)) {
      if (!(await branchNameValid(runner, cwd, branch))) {
        fail('INVALID_INPUT', 'the composed branch name is not a valid branch name', { branch });
      }
      return {
        outcome: 'named',
        branch,
        slug,
        originalSlug,
        sanitized: visibility === 'hidden' && stripped !== originalSlug,
        suffix,
      };
    }
    suffix = suffix === null ? 2 : suffix + 1;
  }
  fail('INTERNAL', 'no free branch name below the suffix bound');
}

// ---------------------------------------------------------------------------------------------
// ADR numbering

const ADR_EXCLUDED_NAMES = new Set(['README.md', 'index.md']);
const ADR_EXCLUDED_STEMS = new Set(['effective-flow-project-setup', 'firmo-project-setup']);
const ADR_NAME = /^(?:\d+-)?[a-z0-9][a-z0-9-]*\.md$/;

function adrDirectory(fs, cwd, adrDir) {
  return containedDirectory(fs, cwd, adrDir, 'adrDir', { reportEscape: true });
}

// Every `*.md` entry name at the top level of the directory (the allocation scan).
function adrNames(fs, directory) {
  if (!directory) return [];
  return fs
    .readdirSync(directory)
    .filter((name) => name.endsWith('.md'))
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

// The observed-evidence set: the allocation scan minus README.md, index.md and the project-setup
// stems after an optional leading numeric prefix.
function evidenceSet(names) {
  return names.filter(
    (name) =>
      !ADR_EXCLUDED_NAMES.has(name) &&
      !ADR_EXCLUDED_STEMS.has(name.slice(0, -'.md'.length).replace(/^\d+[-_]/, '')),
  );
}

function observeConvention(evidence) {
  if (evidence.length === 0) return { convention: 'none', width: null };
  const widths = new Set();
  let numbered = 0;
  let anyPrefix = false;
  for (const name of evidence) {
    if (/^\d+[-_]/.test(name)) anyPrefix = true;
    const match = name.match(/^(\d+)-/);
    if (match) {
      numbered += 1;
      widths.add(match[1].length);
    }
  }
  if (numbered === evidence.length && widths.size === 1) {
    return { convention: 'numbered', width: [...widths][0] };
  }
  if (!anyPrefix) return { convention: 'numberless', width: null };
  return { convention: 'inconclusive', width: null };
}

async function adrObserve(input, deps) {
  requireInput(input, ['cwd', 'adrDir']);
  const cwd = requireCwd(input, deps.fs);
  const directory = adrDirectory(deps.fs, cwd, input.adrDir);
  if (directory.escaped) {
    return { outcome: 'outside-repo-stop', resolvedPath: directory.resolvedPath };
  }
  const names = adrNames(deps.fs, directory.real);
  const evidence = evidenceSet(names);
  const { convention, width } = observeConvention(evidence);
  return { outcome: convention, width, files: evidence, allFiles: names };
}

function nextAdrNumber(names) {
  let highest = 0;
  for (const name of names) {
    const match = name.match(/^(\d+)[-_]/);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  if (!Number.isSafeInteger(highest + 1)) fail('INTERNAL', 'the ADR number exceeds the safe range');
  return highest + 1;
}

async function adrAllocate(input, deps) {
  requireInput(input, ['cwd', 'adrDir', 'convention', 'declaredWidth', 'text', 'previousTarget']);
  const { fs } = deps;
  const cwd = requireCwd(input, fs);
  const convention = requireEnum(input.convention, 'convention', ['numbered', 'numberless']);
  const declaredWidth = input.declaredWidth ?? null;
  if (declaredWidth !== null && !Number.isInteger(declaredWidth)) {
    fail('INVALID_INPUT', 'declaredWidth must be an integer or null', { field: 'declaredWidth' });
  }
  const slug = slugify(requireString(input.text, 'text', { allowEmpty: true }));
  if (slug === '') fail('INVALID_INPUT', 'text yields an empty slug', { field: 'text' });
  const previousTarget = input.previousTarget ?? null;
  if (previousTarget !== null) requireString(previousTarget, 'previousTarget');
  const adrDir = requireString(input.adrDir, 'adrDir');
  // Without trailing slashes, like `resolveRoots`, so the parent test compares equal forms.
  const dirPosix = posixJoin(adrDir).replace(/\/+$/, '') || '.';

  const directory = adrDirectory(fs, cwd, adrDir);
  // The lexical location of the directory; the escape check below decides where it resolves.
  const dirAbs = path.resolve(cwd, dirPosix);

  const allocate = () => {
    const names = adrNames(fs, directory.real);
    if (convention === 'numberless') {
      return { name: `${slug}.md`, number: null, width: null, widened: false };
    }
    const observed = observeConvention(evidenceSet(names));
    const width =
      declaredWidth !== null && declaredWidth >= 1 && declaredWidth <= 10
        ? declaredWidth
        : observed.convention === 'numbered'
          ? observed.width
          : 4;
    const number = nextAdrNumber(names);
    const digits = String(number);
    return {
      name: `${digits.padStart(width, '0')}-${slug}.md`,
      number,
      width,
      widened: digits.length > width,
    };
  };

  // The symlink hard stop first, then the segment and parent tests, then the repository root.
  const containment = (name, relativePath) => {
    if (!directory.escaped && directory.real && fs.existsSync(dirAbs)) {
      const stat = lstatOrNull(fs, path.join(dirAbs, name));
      if (stat?.isSymbolicLink()) return { outcome: 'symlink-stop', path: relativePath };
    }
    if (!ADR_NAME.test(name) || path.posix.dirname(relativePath) !== dirPosix) {
      return { outcome: 'unrecognized', path: relativePath };
    }
    if (directory.escaped) {
      return { outcome: 'outside-repo-stop', resolvedPath: directory.resolvedPath };
    }
    return null;
  };
  const taken = (name) =>
    directory.real !== null && entryExists(fs, path.join(directory.real, name));
  const result = (outcome, allocation, extra = {}) => ({
    outcome,
    convention,
    name: allocation.name,
    path: posixJoin(dirPosix, allocation.name),
    number: allocation.number,
    width: allocation.width,
    widened: allocation.widened,
    ...extra,
  });

  if (previousTarget === null) {
    const allocation = allocate();
    const relativePath = posixJoin(dirPosix, allocation.name);
    const stop = containment(allocation.name, relativePath);
    if (stop) return stop;
    if (taken(allocation.name)) return { outcome: 'collision-stop', paths: [relativePath] };
    return result('allocated', allocation);
  }

  const previousPosix = previousTarget.replace(/\\/g, '/');
  const previousName = path.posix.basename(previousPosix);
  const previousStop = containment(previousName, path.posix.normalize(previousPosix));
  if (previousStop) return previousStop;
  if (!taken(previousName)) {
    const match = previousName.match(/^(\d+)-/);
    const width = convention === 'numbered' && match ? match[1].length : null;
    return result('allocated', {
      name: previousName,
      number: convention === 'numbered' && match ? Number(match[1]) : null,
      width,
      widened: false,
    });
  }
  if (convention === 'numberless') {
    return { outcome: 'collision-stop', paths: [posixJoin(dirPosix, previousName)] };
  }
  const allocation = allocate();
  const relativePath = posixJoin(dirPosix, allocation.name);
  const stop = containment(allocation.name, relativePath);
  if (stop) return stop;
  if (allocation.name === previousName || taken(allocation.name)) {
    return {
      outcome: 'collision-stop',
      paths: [posixJoin(dirPosix, previousName), relativePath],
    };
  }
  return result('reallocated', allocation, { previousTarget: posixJoin(dirPosix, previousName) });
}

// ---------------------------------------------------------------------------------------------
// plan-reference-resolve

const DATE_PREFIX = /^\d{4}-\d{2}-\d{2}-/;

// The slug parts a file name answers to: after the date and an optional legacy number, or after
// the legacy number alone for an unmigrated `NNNN-slug.md`.
function slugParts(name) {
  const stem = name.slice(0, -'.md'.length);
  if (DATE_PREFIX.test(stem)) {
    const rest = stem.replace(DATE_PREFIX, '');
    const withoutNumber = rest.replace(/^\d{4}-/, '');
    return new Set([rest, withoutNumber]);
  }
  return new Set([stem.replace(/^\d{4}-/, '')]);
}

// The file-name legacy number: `YYYY-MM-DD-NNNN-…` or an unmigrated `NNNN-…`.
function fileNameNumber(name) {
  const migrated = name.match(/^\d{4}-\d{2}-\d{2}-(\d{4})-/);
  if (migrated) return migrated[1];
  const unmigrated = name.match(/^(\d{4})-(?!\d{2}-\d{2}-)/);
  return unmigrated ? unmigrated[1] : null;
}

function candidate(file) {
  return { path: file.path, location: file.location };
}

function singleEntry(reference, roots, fs) {
  try {
    return resolveFileEntry(reference, roots, fs);
  } catch (error) {
    if (error instanceof PlanLintError && error.code === 'NOT_FOUND') return null;
    throw error;
  }
}

// The head read never fetches: a partial clone answers a missing object with a failure instead of
// a lazy fetch.
const NO_LAZY_FETCH = Object.freeze({ GIT_NO_LAZY_FETCH: '1' });
const REGULAR_BLOB_MODES = new Set(['100644', '100755']);

// The text of the regular blob at exactly `relative` (relative to cwd) in commit `headSha`, or
// null when the commit is not local, the entry is missing, not a regular blob (a symlink, tree or
// gitlink is never followed) or larger than the plan-file bound. Reads objects only, through a
// literal pathspec, so no pattern character globs and no checkout, index or ref changes.
async function headPlanText(runner, cwd, headSha, relative) {
  if ((await resolveCommit(runner, cwd, headSha, NO_LAZY_FETCH)) !== headSha) return null;
  const { stdout: listing } = await git(
    runner,
    cwd,
    ['ls-tree', '-z', headSha, '--', `:(literal)${relative}`],
    [0],
    NO_LAZY_FETCH,
  );
  const entries = listing.split('\0').filter((entry) => entry !== '');
  if (entries.length !== 1) return null;
  const entry = entries[0].match(/^(\d{6}) ([a-z]+) ([0-9a-f]{40}|[0-9a-f]{64})\t([\s\S]*)$/);
  if (!entry || entry[4] !== relative || entry[2] !== 'blob' || !REGULAR_BLOB_MODES.has(entry[1])) {
    return null;
  }
  const oid = entry[3];
  const { stdout: sizeText } = await git(runner, cwd, ['cat-file', '-s', oid], [0], NO_LAZY_FETCH);
  const size = Number(sizeText.trim());
  if (!Number.isSafeInteger(size) || size > MAX_PLAN_BYTES) return null;
  return (await git(runner, cwd, ['cat-file', 'blob', oid], [0], NO_LAZY_FETCH)).stdout;
}

async function planReferenceResolve(input, deps) {
  requireInput(input, ['cwd', 'planDir', 'reference', 'headSha']);
  const { fs } = deps;
  const cwd = requireCwd(input, fs);
  requireString(input.planDir, 'planDir');
  const reference = requireString(input.reference, 'reference').trim();
  if (reference === '')
    fail('INVALID_INPUT', 'reference must not be blank', { field: 'reference' });
  const pathForm = path.isAbsolute(reference) || /[/\\]/.test(reference);
  const headSha = input.headSha === undefined ? null : input.headSha;
  if (input.headSha !== undefined && (typeof headSha !== 'string' || !OBJECT_ID.test(headSha))) {
    fail('INVALID_INPUT', 'headSha must be a full lower-case object ID', { field: 'headSha' });
  }
  if (headSha !== null && !pathForm) {
    fail('INVALID_INPUT', 'headSha applies to a path reference only', { field: 'headSha' });
  }
  const { roots, archiveIgnored } = planRoots(fs, cwd, input.planDir);

  const resolved = (file, exact) => {
    const classification = classifyPlanText(readPlanFile(file, fs));
    return {
      outcome: 'resolved',
      path: file.path,
      location: file.location,
      status: classification.status,
      statusReason: classification.statusReason,
      exact,
      archiveIgnored,
    };
  };
  const decide = (matches, exact) => {
    if (matches.length === 1) return resolved(matches[0], exact);
    if (matches.length > 1) {
      return { outcome: 'ambiguous', candidates: matches.map(candidate), archiveIgnored };
    }
    return { outcome: 'not-found', archiveIgnored };
  };

  // Path form: relative to cwd or absolute, physically inside the plan directory or its archive.
  // A path that lexically lies elsewhere (outside cwd included) is `outside-plan-dir`, an answer
  // rather than a stop; a symlink or identity failure on a path inside them stays UNSAFE_PATH.
  if (pathForm) {
    const outside = { outcome: 'outside-plan-dir', archiveIgnored };
    let relative = reference.replace(/\\/g, '/');
    if (path.isAbsolute(reference)) {
      const bases = [cwd, path.resolve(input.cwd)];
      const base = bases.find((root) => isInside(root, path.resolve(reference)));
      if (!base || path.resolve(reference) === base) return outside;
      relative = path.relative(base, path.resolve(reference)).split(path.sep).join('/');
    }
    relative = path.posix.normalize(relative);
    if (relative === '..' || relative.startsWith('../')) return outside;
    if (!relative.endsWith('.md')) relative = `${relative}.md`;
    const directory = path.posix.dirname(relative);
    if (
      directory !== path.posix.normalize(roots.planDirPosix) &&
      directory !== path.posix.join(roots.planDirPosix, 'archive')
    ) {
      return outside;
    }
    const top = directory === path.posix.normalize(roots.planDirPosix);
    // An unusable archive answers an archive path like the name form does: not found, ignored.
    const file = !top && archiveIgnored ? null : singleEntry(relative, roots, fs);
    if (file) return resolved(file, true);
    if (headSha === null) return { outcome: 'not-found', archiveIgnored };
    // Checkout `not-found` only: the same exact path at the given commit, objects only.
    const text = await headPlanText(deps.runner, cwd, headSha, relative);
    if (text === null) return { outcome: 'not-found', archiveIgnored };
    const classification = classifyPlanText(text);
    return {
      outcome: 'resolved',
      path: relative,
      location: top ? 'top' : 'archive',
      status: classification.status,
      statusReason: classification.statusReason,
      exact: true,
      archiveIgnored,
      source: 'head',
      headSha,
    };
  }

  const files = [
    ...listTopLevel(roots, fs),
    ...listTopLevel(
      {
        planDirReal: roots.archiveReal,
        planDirPosix: posixJoin(roots.planDirPosix, 'archive'),
      },
      fs,
    ).map((file) => ({ ...file, location: 'archive' })),
  ];

  // File-name form, with or without `.md`: an exact name in either directory.
  const name = reference.endsWith('.md') ? reference : `${reference}.md`;
  const byName = files.filter((file) => file.name === name);
  if (byName.length > 0 || reference.endsWith('.md')) return decide(byName, true);

  // Legacy number: the `# NNNN:` H1 first; the file-name segment only for a file without an H1.
  if (/^\d{4}$/.test(reference)) {
    const heading = new RegExp(`^${reference}:(?:\\s|$)`);
    const matches = files.filter((file) => {
      const { title } = classifyPlanText(readPlanFile(file, fs));
      if (title !== null) return heading.test(title);
      return fileNameNumber(file.name) === reference;
    });
    return decide(matches, false);
  }

  // Title slug: exact equality with a file name's slug part.
  if (!SLUG.test(reference)) return { outcome: 'not-found', archiveIgnored };
  return decide(
    files.filter((file) => slugParts(file.name).has(reference)),
    false,
  );
}

// ---------------------------------------------------------------------------------------------
// review-scope-resolve

export const REVIEW_SCOPE_KINDS = Object.freeze(['commit', 'range', 'branch']);

// Values that are another form by their spelling: a tracker reference, a URL, a legacy plan number.
const NEVER_A_REF = /^#|^[a-z][a-z0-9+.-]*:\/\/|^\d{4}$/i;
const HASH_SHAPE = /^(?:[0-9a-f]{7,40}|[0-9a-f]{64})$/i;
// A trailing `~2`, `^`, `^2`, `^!`, `^@`, `^-1`, `^{…}` or `@{…}`.
const REVISION_SUFFIX = /.(?:~\d*|\^(?:\d*|[!@]|-\d*|\{[^{}]*\}))$|@\{[^{}]*\}$/;

// The value with the content of every `{…}` masked at equal length, because `HEAD@{2 days ago}` and
// `HEAD^{/a..b}` may hold spaces and dots that say nothing about the value's form.
function maskBraces(value) {
  return value.replace(/\{[^{}]*\}/g, (group) => `{${'_'.repeat(group.length - 2)}}`);
}

// Splits `A..B` or `A...B` with exactly one run of two or three dots, or returns null. A side that
// touches the dots with a path separator makes a relative path (`../src`, `src/..`), and the bare
// dots name no ref at all, as in Git's reading of `..`.
function splitRange(value) {
  const masked = maskBraces(value);
  const runs = [...masked.matchAll(/\.{2,}/g)];
  if (runs.length !== 1 || runs[0][0].length > 3) return null;
  const notation = runs[0][0];
  const base = value.slice(0, runs[0].index);
  const head = value.slice(runs[0].index + notation.length);
  if ((base === '' && head === '') || /[/\\]$/.test(base) || /^[/\\]/.test(head)) return null;
  return { notation, base: base === '' ? 'HEAD' : base, head: head === '' ? 'HEAD' : head };
}

// The environment overlay of every call this operation makes. An inherited `GIT_DIR` or a similar
// variable would answer for another checkout than `cwd`; the runner merges the overlay over
// `process.env` and `spawn` skips an undefined value, so each such key is masked. Replace refs would
// resolve a revision through other commits than the ones it names, and nothing here fetches.
function reviewScopeEnv() {
  const kept = gitBaseEnv(process.env);
  const masked = Object.keys(process.env).filter((key) => !Object.hasOwn(kept, key));
  return {
    ...Object.fromEntries(masked.map((key) => [key, undefined])),
    ...NO_LAZY_FETCH,
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_OPTIONAL_LOCKS: '0',
  };
}

async function refExists(runner, cwd, ref) {
  const { status } = await git(runner, cwd, ['show-ref', '--verify', '--quiet', ref], [0, 1, 128]);
  return status === 0;
}

// `:/text` is a search through commit messages, not a ref, so it never selects a commit here.
async function resolveRevision(runner, cwd, revision) {
  return revision.startsWith(':') ? null : await resolveCommit(runner, cwd, revision);
}

// The longest configured remote whose `<remote>/` prefix the value carries, or null.
function remotePrefix(value, remotes) {
  return remotes
    .filter((name) => value.startsWith(`${name}/`))
    .reduce((longest, name) => (longest?.length > name.length ? longest : name), null);
}

const LOCAL_REF = /^(?:refs\/)?heads\//;
const REMOTE_REF = /^(?:refs\/)?remotes\//;

// The branch a (`refs/`)`heads/…` or (`refs/`)`remotes/…` spelling names, or null. A remote that is
// no longer configured is read as the part up to the first `/`.
function qualifiedBranch(value, remotes) {
  if (LOCAL_REF.test(value)) {
    const branch = value.replace(LOCAL_REF, '');
    return { remote: null, branch, ref: `refs/heads/${branch}` };
  }
  if (!REMOTE_REF.test(value)) return null;
  const name = value.replace(REMOTE_REF, '');
  const remote = remotePrefix(name, remotes) ?? name.split('/', 1)[0];
  return { remote, branch: name.slice(remote.length + 1), ref: `refs/remotes/${name}` };
}

// A local branch, else a remote-tracking branch: `<remote>/<branch>`, or a name that exists on
// `origin`; each also by its qualified spelling. The ref must exist by its exact name, so `main~2`
// is no branch; `HEAD` never is one.
async function findBranch(runner, cwd, value, remotes) {
  const qualified = qualifiedBranch(value, remotes);
  const remote = remotePrefix(value, remotes);
  const options = [
    ...(qualified === null ? [] : [qualified]),
    { remote: null, branch: value, ref: `refs/heads/${value}` },
    ...(remote === null
      ? []
      : [{ remote, branch: value.slice(remote.length + 1), ref: `refs/remotes/${value}` }]),
    { remote: 'origin', branch: value, ref: `refs/remotes/origin/${value}` },
  ];
  for (const option of options) {
    if (option.branch === '' || option.branch === 'HEAD') continue;
    if (!(await refExists(runner, cwd, option.ref))) continue;
    const oid = await resolveCommit(runner, cwd, option.ref);
    if (oid !== null) return { form: 'branch', ...option, oid };
  }
  return null;
}

// Every form a value without range dots matches as a ref: at most one branch and one commit. Where
// a branch matches, the commit form needs a second ref of the same name: a tag, or for a branch that
// exists only on `origin` anything Git itself resolves the bare name to.
async function refCandidates(runner, cwd, value, remotes) {
  const branch = await findBranch(runner, cwd, value, remotes);
  if (branch === null) {
    const oid = await resolveRevision(runner, cwd, value);
    return oid === null ? [] : [{ form: 'commit', ref: value, oid }];
  }
  const tag = `refs/tags/${value}`;
  const ref = (await refExists(runner, cwd, tag))
    ? tag
    : branch.ref === `refs/remotes/origin/${value}`
      ? value
      : null;
  const oid = ref === null ? null : await resolveRevision(runner, cwd, ref);
  return oid === null ? [branch] : [branch, { form: 'commit', ref, oid }];
}

// The readings of one range side as `{name, oid}`: none for an unknown side, one under the name as
// written, or one per ref under its full name when a branch and another ref share the name. Git
// would settle that silently for the tag. A branch that exists only on `origin` needs its
// `origin/` prefix here, as in Git.
async function sideReadings(runner, cwd, side, remotes) {
  const candidates = await refCandidates(runner, cwd, side, remotes);
  if (candidates.length > 1) return candidates.map(({ ref, oid }) => ({ name: ref, oid }));
  const oid = await resolveRevision(runner, cwd, side);
  return oid === null ? [] : [{ name: side, oid }];
}

// Whether the value names an existing entry of the checkout, tracked or not. A value no path can
// carry simply names none.
function namesCheckoutPath(fs, cwd, value) {
  if (path.isAbsolute(value)) return false;
  const target = path.resolve(cwd, value);
  if (target === cwd || !isInside(cwd, target)) return false;
  try {
    fs.lstatSync(target);
    return true;
  } catch {
    return false;
  }
}

// Classifies one review argument against the checkout at `cwd` and reads only. `kind` restricts the
// answer to one form; then nothing falls back to free text and a path of the same name no longer
// competes. A value that resolves to no ref but names an existing path is an area, not a mistyped
// ref. Every revision passes `resolveCommit`, and every other Git argument starts with `refs/`, so
// no value can become an option.
async function reviewScopeResolve(input, deps) {
  requireInput(input, ['cwd', 'argument', 'kind']);
  const cwd = requireCwd(input, deps.fs);
  const argument = requireString(input.argument, 'argument', { allowEmpty: true }).trim();
  const kind = input.kind ?? null;
  if (kind !== null) requireEnum(kind, 'kind', REVIEW_SCOPE_KINDS);
  const env = reviewScopeEnv();
  const runner = (call) => requireRunner(deps.runner)({ ...call, env });

  const none = { outcome: 'none', argument };
  const unresolved = (reason, details = {}) => ({
    outcome: 'unresolved',
    argument,
    reason,
    ...details,
  });
  const mismatch = (candidates = []) => unresolved('kind-mismatch', { kind, candidates });
  if (argument === '' || /\s/.test(maskBraces(argument))) return kind === null ? none : mismatch();
  if (kind === null && NEVER_A_REF.test(argument)) return none;

  const remotes = await remoteNames(runner, cwd);
  const isPath = kind === null && namesCheckoutPath(deps.fs, cwd, argument);
  const range = splitRange(argument);
  let candidates;
  let problem = null;
  if (range) {
    const bases = await sideReadings(runner, cwd, range.base, remotes);
    const heads = await sideReadings(runner, cwd, range.head, remotes);
    const missing = [
      ...(bases.length === 0 ? [range.base] : []),
      ...(heads.length === 0 ? [range.head] : []),
    ];
    candidates = bases.flatMap((base) =>
      heads.map((head) => ({
        form: 'range',
        notation: range.notation,
        base: base.name,
        head: head.name,
        baseOid: base.oid,
        headOid: head.oid,
      })),
    );
    if (missing.length > 0) problem = unresolved('range-side', { missing });
  } else {
    candidates = await refCandidates(runner, cwd, argument, remotes);
    const remote = remotePrefix(argument.replace(REMOTE_REF, ''), remotes);
    if (REVISION_SUFFIX.test(argument)) problem = unresolved('revision-suffix');
    else if (remote !== null) problem = unresolved('remote-prefix', { remote });
    else if (HASH_SHAPE.test(argument)) problem = unresolved('hash');
    else if (argument.startsWith('refs/')) problem = unresolved('full-ref');
  }

  if (kind !== null) {
    const matches = candidates.filter((entry) => entry.form === kind);
    if (matches.length === 1) return { outcome: 'resolved', argument, ...matches[0] };
    // Only a range reads two ways within one form; its kind does not answer which side is meant.
    if (matches.length > 1) return { outcome: 'ambiguous', argument, candidates: matches };
    return range && kind === 'range' ? problem : mismatch(candidates);
  }
  if (candidates.length === 0) return isPath || problem === null ? none : problem;
  if (isPath) candidates.push({ form: 'path', path: argument });
  if (candidates.length > 1) return { outcome: 'ambiguous', argument, candidates };
  return { outcome: 'resolved', argument, ...candidates[0] };
}

// ---------------------------------------------------------------------------------------------
// Envelope

const HANDLERS = Object.freeze({
  'base-branch-resolve': baseBranchResolve,
  'base-branch-fetch': baseBranchFetch,
  'name-allocate': nameAllocate,
  'delivery-branch-name': deliveryBranchName,
  'adr-observe': adrObserve,
  'adr-allocate': adrAllocate,
  'plan-reference-resolve': planReferenceResolve,
  'review-scope-resolve': reviewScopeResolve,
});

// Runs one operation and returns its envelope; never throws. `deps` carries the injected
// `runner`, `fs`, `env`, and the clock (`now`, `timeZone`) the dated names read.
export async function executeOperation(operation, input = {}, deps = {}) {
  try {
    if (!MECHANICS_OPERATIONS.includes(operation)) {
      fail('INVALID_INPUT', `unknown operation: ${operation}`);
    }
    const data = await HANDLERS[operation](input, {
      fs: deps.fs ?? nodeFs,
      runner: deps.runner,
      env: deps.env,
      now: deps.now ?? (() => new Date()),
      timeZone: deps.timeZone,
    });
    return { ok: true, operation, data };
  } catch (error) {
    return errorEnvelope(operation, error);
  }
}

export function errorEnvelope(operation, error) {
  const recoded = recodeError(error);
  return {
    ok: false,
    operation: MECHANICS_OPERATIONS.includes(operation) ? operation : null,
    error: { code: recoded.code, message: recoded.message, details: recoded.details ?? {} },
  };
}

export function exitCodeFor(envelope) {
  if (envelope.ok) return 0;
  return EXIT_CODES[envelope.error.code] ?? 1;
}
