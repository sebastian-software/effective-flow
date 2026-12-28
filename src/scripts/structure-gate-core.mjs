// Repository-structure migration gate: the read-only evidence seam that decides whether a tool may
// run in a checkout. `preflight` resolves the configuration through `config-resolve-core.mjs`,
// classifies the `structure.version` entry, asks the declared evidence providers for activation
// evidence, and returns exactly one outcome:
//
//   current               the current structure is active and its activation is proved
//   migration-required    no, an old, or an unproved current structure (a version value alone is
//                         never proof of activation)
//   unsupported           malformed, unreadable or future structure metadata
//   evidence-unavailable  activation evidence exists as a seam but cannot be read
//
// Each non-current outcome carries a distinct code and recovery hint. The decision is `stop` for a
// non-current outcome unless the allowlist admits the tool, and only while the gate is active.
// Activation is the build-time constant `STRUCTURE_GATE_ACTIVE` in `build.mjs`, projected into the
// generated `structure-gate-activation.json` beside this file; no configuration key, environment
// variable or input field changes it. While the gate is inactive the outcome is still computed and
// reported (`wouldBlock`), and every decision is `proceed`.
//
// Repository files are data: the gate never writes, never fetches and executes nothing from the
// checkout. A provider reads only and reports `proved`, `absent` or `unreadable`; anything else, a
// throw or a read past its time bound included, counts as unreadable, so evidence fails closed.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ConfigResolveError,
  STRUCTURE_ACTIVATION_TARGET_KEY,
  STRUCTURE_INITIALIZATION_KEY,
  STRUCTURE_VERSION_KEY,
  TOOL_ALIASES,
  resolveConfiguration,
} from './config-resolve-core.mjs';
import { readActivationProof } from './flow-upgrade-activation-core.mjs';

export const STRUCTURE_GATE_OPERATIONS = Object.freeze(['preflight']);
export const MAX_STDIN_BYTES = 64 * 1024;
const TOOL_NAME = /^[a-z][a-z0-9-]{0,63}$/;

// The structure version this release expects. A repository without the key is on the legacy
// (1.x) structure.
export const CURRENT_STRUCTURE_VERSION = 2;
export { STRUCTURE_VERSION_KEY };

export const STRUCTURE_OUTCOMES = Object.freeze([
  'current',
  'migration-required',
  'unsupported',
  'evidence-unavailable',
]);
const NON_CURRENT_OUTCOMES = Object.freeze(STRUCTURE_OUTCOMES.filter((o) => o !== 'current'));

// One distinct machine-readable code per non-current outcome; `current` blocks nothing.
export const OUTCOME_CODES = Object.freeze({
  current: null,
  'migration-required': 'STRUCTURE_MIGRATION_REQUIRED',
  unsupported: 'STRUCTURE_UNSUPPORTED',
  'evidence-unavailable': 'STRUCTURE_EVIDENCE_UNAVAILABLE',
});

// The closed set of `reason` values, one more precise cause per outcome.
export const OUTCOME_REASONS = Object.freeze({
  'activation-proved': 'current',
  'structure-version-absent': 'migration-required',
  'structure-version-old': 'migration-required',
  'activation-evidence-absent': 'migration-required',
  'structure-version-malformed': 'unsupported',
  'structure-version-future': 'unsupported',
  'configuration-invalid': 'unsupported',
  'configuration-unreadable': 'unsupported',
  'activation-evidence-unreadable': 'evidence-unavailable',
});

// ---------------------------------------------------------------------------------------------
// Evidence provider seam

// The declared provider slots cover the greenfield setup proof and the migration activation
// record. A provider is `{ id, slot, read(context) }`; `read` resolves to
// `{ status: 'proved' | 'absent' | 'unreadable', hint? }` and must not write. The context is
// frozen and carries the resolved configuration `values` (deeply frozen) beside the roots.
export const EVIDENCE_SLOTS = Object.freeze(['setup-proof', 'activation-record']);
export const EVIDENCE_STATUSES = Object.freeze(['proved', 'absent', 'unreadable']);
export { STRUCTURE_INITIALIZATION_KEY };

// The greenfield setup proof: setup writes `structure.initialization | greenfield` beside the current
// `structure.version` only after it classified a first installation as eligible and the person chose
// a new project. The row is cooperative evidence like a receipt, not a security boundary. An unset
// row is `absent`; a row the resolver reports invalid is `unreadable`, so a damaged proof fails
// closed instead of reading as a legacy repository.
export function readGreenfieldSetupProof(context) {
  const entry = context?.values?.[STRUCTURE_INITIALIZATION_KEY];
  if (!entry || entry.state === 'unset') return { status: 'absent' };
  if (entry.state === 'set' && entry.value === 'greenfield') return { status: 'proved' };
  return { status: 'unreadable' };
}

export const GREENFIELD_SETUP_PROVIDER = Object.freeze({
  id: 'greenfield-setup',
  slot: 'setup-proof',
  read: async (context) => readGreenfieldSetupProof(context),
});
export const ACTIVATION_RECORD_PROVIDER = Object.freeze({
  id: 'activation-record',
  slot: 'activation-record',
  read: readActivationProof,
});
export const SHIPPED_EVIDENCE_PROVIDERS = Object.freeze([
  GREENFIELD_SETUP_PROVIDER,
  ACTIVATION_RECORD_PROVIDER,
]);

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

// ---------------------------------------------------------------------------------------------
// Allowlist

// The tools that run under every outcome. An entry is `{ tool, outcomes }`: the tool proceeds
// under each listed non-current outcome. Later packages extend the gate only through
// `STRUCTURE_GATE_ALLOWLIST_EXTENSIONS` below (the migration entry, and the setup-proof admissions
// of concept, its review and foundation), never by a bypass in a tool source. `focus` is a
// read-only chat tool whose source is digest-bound to its acceptance record, so it runs under every
// outcome and is the build's one tool entry without a decision line
// (`STRUCTURE_GATE_LINE_EXCEPTIONS` in `build-lib.mjs`).
export const BASE_STRUCTURE_GATE_ALLOWLIST = Object.freeze(
  ['setup', 'version', 'cleanup', 'focus'].map((tool) =>
    Object.freeze({ tool, outcomes: NON_CURRENT_OUTCOMES }),
  ),
);
export const STRUCTURE_GATE_ALLOWLIST_EXTENSIONS = Object.freeze([
  Object.freeze({
    tool: 'flow-upgrade',
    outcomes: Object.freeze(['migration-required', 'evidence-unavailable']),
  }),
]);

export function validateAllowlist(entries) {
  const seen = new Set();
  for (const entry of entries) {
    if (!entry || typeof entry.tool !== 'string' || !TOOL_NAME.test(entry.tool)) {
      throw new Error(`structure-gate allowlist entry has no valid tool: ${JSON.stringify(entry)}`);
    }
    if (seen.has(entry.tool)) {
      throw new Error(`structure-gate allowlist names "${entry.tool}" more than once`);
    }
    seen.add(entry.tool);
    if (
      !Array.isArray(entry.outcomes) ||
      entry.outcomes.length === 0 ||
      entry.outcomes.some((outcome) => !NON_CURRENT_OUTCOMES.includes(outcome))
    ) {
      throw new Error(
        `structure-gate allowlist entry "${entry.tool}" must list non-current outcomes only`,
      );
    }
  }
  return Object.freeze([...entries]);
}

export const STRUCTURE_GATE_ALLOWLIST = validateAllowlist([
  ...BASE_STRUCTURE_GATE_ALLOWLIST,
  ...STRUCTURE_GATE_ALLOWLIST_EXTENSIONS,
]);

// The non-current outcomes under which the allowlist admits a tool.
export function admittedOutcomes(tool, allowlist = STRUCTURE_GATE_ALLOWLIST) {
  return allowlist.find((entry) => entry.tool === tool)?.outcomes ?? [];
}

// A tool every outcome admits needs no preflight call; the build renders it as exempt.
export function isExemptTool(tool, allowlist = STRUCTURE_GATE_ALLOWLIST) {
  const outcomes = admittedOutcomes(tool, allowlist);
  return NON_CURRENT_OUTCOMES.every((outcome) => outcomes.includes(outcome));
}

// The tools the allowlist admits under one non-current outcome, in allowlist order.
export function toolsAdmittedUnder(outcome, allowlist = STRUCTURE_GATE_ALLOWLIST) {
  return allowlist.filter((entry) => entry.outcomes.includes(outcome)).map(({ tool }) => tool);
}

function listInProse(items) {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

// The migration hint names the tools that still run, derived from the allowlist so an extension
// cannot leave it stale.
export const RECOVERY_HINTS = Object.freeze({
  current: null,
  'migration-required': `Migrate this repository to the current Effective Flow structure; until then only ${listInProse(toolsAdmittedUnder('migration-required'))} run.`,
  unsupported:
    'Repair the malformed or unreadable structure metadata in the Effective Flow configuration, or update Effective Flow when the repository declares a newer structure version.',
  'evidence-unavailable': 'Make the activation evidence readable again and rerun flow-upgrade.',
});

// ---------------------------------------------------------------------------------------------
// Errors and activation

export class StructureGateError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'StructureGateError';
    this.code = code;
    this.details = details;
  }
}

const EXIT_CODES = Object.freeze({ INVALID_INPUT: 2, ACTIVATION_UNVERIFIED: 3, INTERNAL_ERROR: 1 });

export const ACTIVATION_FILE = 'structure-gate-activation.json';
export const ACTIVATION_SCHEMA_VERSION = 1;
const ACTIVATION_PATH = fileURLToPath(new URL(`./${ACTIVATION_FILE}`, import.meta.url));
const MAX_ACTIVATION_BYTES = 1024;

// Validates the generated activation projection: exactly `{ schemaVersion: 1, active: <boolean> }`.
export function validateActivation(value) {
  const keys =
    value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : [];
  if (
    keys.length !== 2 ||
    value.schemaVersion !== ACTIVATION_SCHEMA_VERSION ||
    typeof value.active !== 'boolean'
  ) {
    throw new StructureGateError(
      'ACTIVATION_UNVERIFIED',
      `${ACTIVATION_FILE} must be exactly { "schemaVersion": 1, "active": <boolean> }`,
    );
  }
  return value.active;
}

// Reads the activation the build projected beside this file. `deps.activation` and
// `deps.activationPath` exist for tests only; the CLI passes neither.
export function loadActivation(deps = {}) {
  if (deps.activation !== undefined) return validateActivation(deps.activation);
  let raw;
  try {
    raw = readFileSync(deps.activationPath ?? ACTIVATION_PATH);
  } catch (error) {
    throw new StructureGateError(
      'ACTIVATION_UNVERIFIED',
      `cannot read ${ACTIVATION_FILE}: ${error?.code ?? error?.message}`,
    );
  }
  if (raw.length > MAX_ACTIVATION_BYTES) {
    throw new StructureGateError('ACTIVATION_UNVERIFIED', `${ACTIVATION_FILE} exceeds its bound`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new StructureGateError('ACTIVATION_UNVERIFIED', `${ACTIVATION_FILE} is not JSON`);
  }
  return validateActivation(parsed);
}

// ---------------------------------------------------------------------------------------------
// Input

const INPUT_KEYS = Object.freeze(['cwd', 'tool']);

function validateInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new StructureGateError('INVALID_INPUT', 'input must be one JSON object');
  }
  // A closed field set: no input field, such as `active`, can reach the decision.
  for (const key of Object.keys(input)) {
    if (!INPUT_KEYS.includes(key)) {
      throw new StructureGateError('INVALID_INPUT', `unknown input field: ${key}`, { key });
    }
  }
  if (typeof input.cwd !== 'string' || input.cwd === '' || input.cwd.includes('\0')) {
    throw new StructureGateError('INVALID_INPUT', 'cwd must be a non-empty absolute path', {
      field: 'cwd',
    });
  }
  if (typeof input.tool !== 'string' || !TOOL_NAME.test(input.tool)) {
    throw new StructureGateError('INVALID_INPUT', 'tool must name the calling tool', {
      field: 'tool',
    });
  }
  // A deprecated alias or synonym is gated exactly as the tool it runs.
  const tool = Object.hasOwn(TOOL_ALIASES, input.tool) ? TOOL_ALIASES[input.tool] : input.tool;
  return { cwd: input.cwd, requestedTool: input.tool, tool };
}

// ---------------------------------------------------------------------------------------------
// Resolution

function outcomeOf(reason, extra = {}) {
  const outcome = OUTCOME_REASONS[reason];
  return {
    outcome,
    code: OUTCOME_CODES[outcome],
    recoveryHint: RECOVERY_HINTS[outcome],
    reason,
    ...extra,
  };
}

// Classifies the resolved `structure.version` entry.
export function classifyStructureVersion(entry) {
  if (!entry || entry.state === 'unset') return { state: 'absent', value: null };
  if (entry.state !== 'set' || !Number.isSafeInteger(entry.version)) {
    return { state: 'invalid', value: null };
  }
  return { state: 'set', value: entry.version };
}

function validateProviders(providers) {
  if (!Array.isArray(providers)) {
    throw new StructureGateError('INTERNAL_ERROR', 'evidence providers must be a list');
  }
  const ids = new Set();
  for (const provider of providers) {
    if (
      !provider ||
      typeof provider.id !== 'string' ||
      provider.id === '' ||
      !EVIDENCE_SLOTS.includes(provider.slot) ||
      typeof provider.read !== 'function'
    ) {
      throw new StructureGateError(
        'INTERNAL_ERROR',
        'an evidence provider must declare an id, a declared slot and a read function',
      );
    }
    if (ids.has(provider.id)) {
      throw new StructureGateError('INTERNAL_ERROR', `duplicate evidence provider ${provider.id}`);
    }
    ids.add(provider.id);
  }
  return providers;
}

// The bound on one provider read; a read that outlasts it is unreadable.
export const EVIDENCE_READ_TIMEOUT_MS = 5000;
const READ_TIMED_OUT = Symbol('evidence read timed out');

async function readEvidence(provider, context, timeoutMs, dependencies) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, timeoutMs, READ_TIMED_OUT);
  });
  let result;
  try {
    result = await Promise.race([
      Promise.resolve().then(() => provider.read(context, dependencies)),
      timeout,
    ]);
  } catch {
    return { status: 'unreadable' };
  } finally {
    clearTimeout(timer);
  }
  if (result === READ_TIMED_OUT || !EVIDENCE_STATUSES.includes(result?.status)) {
    return { status: 'unreadable' };
  }
  const { status, hint } = result;
  return { status, ...(typeof hint === 'string' && hint ? { hint } : {}) };
}

function evidenceOutcome(reason, base, status) {
  const result = outcomeOf(reason, base);
  const hint = base.evidence.find((evidence) => evidence.status === status && evidence.hint)?.hint;
  if (hint) result.recoveryHint += ' ' + hint;
  return result;
}

// The outcome for one already resolved configuration. `values` is `data.values` of
// `config-resolve`; `diagnostics` its `data.diagnostics`.
export async function resolveStructureOutcome({
  checkoutRoot = null,
  runtimeStateRoot = null,
  visibility = 'standard',
  values = {},
  source = null,
  diagnostics = [],
  providers = SHIPPED_EVIDENCE_PROVIDERS,
  evidenceTimeoutMs = EVIDENCE_READ_TIMEOUT_MS,
  runner,
  env,
} = {}) {
  validateProviders(providers);
  const structureVersion = classifyStructureVersion(values[STRUCTURE_VERSION_KEY]);
  const base = {
    structureVersion: { ...structureVersion, current: CURRENT_STRUCTURE_VERSION },
    evidence: [],
  };
  if (
    diagnostics.some((diagnostic) => diagnostic?.code === 'invalid-source') ||
    (visibility !== 'hidden' && values[STRUCTURE_ACTIVATION_TARGET_KEY]?.state === 'invalid')
  ) {
    return outcomeOf('configuration-invalid', base);
  }
  if (structureVersion.state === 'absent') return outcomeOf('structure-version-absent', base);
  if (structureVersion.state === 'invalid') return outcomeOf('structure-version-malformed', base);
  if (structureVersion.value < CURRENT_STRUCTURE_VERSION) {
    return outcomeOf('structure-version-old', base);
  }
  if (structureVersion.value > CURRENT_STRUCTURE_VERSION) {
    return outcomeOf('structure-version-future', base);
  }
  // The current version is declared: only a provider's evidence proves activation.
  const context = Object.freeze({
    checkoutRoot,
    runtimeStateRoot,
    visibility,
    structureVersion: structureVersion.value,
    source: source && deepFreeze({ path: source.path, step: source.step }),
    values: deepFreeze(structuredClone(values)),
  });
  for (const provider of providers) {
    base.evidence.push({
      slot: provider.slot,
      provider: provider.id,
      ...(await readEvidence(provider, context, evidenceTimeoutMs, { runner, env })),
    });
  }
  if (base.evidence.some(({ status }) => status === 'unreadable')) {
    return evidenceOutcome('activation-evidence-unreadable', base, 'unreadable');
  }
  if (base.evidence.some(({ status }) => status === 'proved')) {
    return outcomeOf('activation-proved', base);
  }
  return evidenceOutcome('activation-evidence-absent', base, 'absent');
}

// The decision for one tool and outcome. Inactive, every tool proceeds; `wouldBlock` still says
// what the active gate would decide.
export function decide({ tool, outcome, active, allowlist = STRUCTURE_GATE_ALLOWLIST }) {
  if (!STRUCTURE_OUTCOMES.includes(outcome)) {
    throw new StructureGateError('INTERNAL_ERROR', `unknown structure outcome ${outcome}`);
  }
  if (typeof active !== 'boolean') {
    throw new StructureGateError('INTERNAL_ERROR', 'activation must be a boolean');
  }
  const admitted = outcome === 'current' || admittedOutcomes(tool, allowlist).includes(outcome);
  return {
    admitted,
    wouldBlock: !admitted,
    decision: admitted || !active ? 'proceed' : 'stop',
  };
}

// The whole `preflight` run. Configuration failures other than invalid input are structure
// metadata the gate cannot read, so they yield `unsupported` instead of an error.
export async function preflight(input, deps = {}) {
  const { cwd, requestedTool, tool } = validateInput(input);
  const active = loadActivation(deps);
  let resolution;
  let configuration = null;
  try {
    // Resolved as the retired-row-exempt reader `setup`: the gate acts on no retired row, and no
    // mode-bound tool (`iterate`, `apply-review`) has to supply a mode here.
    configuration = await resolveConfiguration({ cwd, tool: 'setup' }, deps);
  } catch (error) {
    if (error instanceof ConfigResolveError && error.code === 'INVALID_INPUT') {
      throw new StructureGateError('INVALID_INPUT', error.message, error.details);
    }
    resolution = outcomeOf('configuration-unreadable', {
      structureVersion: { state: 'absent', value: null, current: CURRENT_STRUCTURE_VERSION },
      evidence: [],
      detail: error instanceof ConfigResolveError ? error.code : 'INTERNAL_ERROR',
    });
  }
  if (configuration) {
    resolution = await resolveStructureOutcome({
      checkoutRoot: configuration.checkoutRoot,
      runtimeStateRoot: configuration.runtimeStateRoot,
      visibility: configuration.visibility,
      values: configuration.values,
      source: configuration.source,
      diagnostics: configuration.diagnostics,
      providers: deps.providers ?? SHIPPED_EVIDENCE_PROVIDERS,
      runner: deps.runner,
      env: deps.env,
      // Tests only; the CLI passes none.
      evidenceTimeoutMs: deps.evidenceTimeoutMs ?? EVIDENCE_READ_TIMEOUT_MS,
    });
  }
  return {
    tool,
    requestedTool,
    active,
    ...resolution,
    ...decide({ tool, outcome: resolution.outcome, active, allowlist: deps.allowlist }),
    checkoutRoot: configuration?.checkoutRoot ?? null,
    visibility: configuration?.visibility ?? null,
  };
}

// ---------------------------------------------------------------------------------------------
// Envelopes

export async function executeOperation(operation, input, deps = {}) {
  try {
    if (!STRUCTURE_GATE_OPERATIONS.includes(operation)) {
      throw new StructureGateError('INVALID_INPUT', `unknown operation: ${operation}`);
    }
    return { ok: true, operation, data: await preflight(input, deps) };
  } catch (error) {
    return errorEnvelope(operation, error);
  }
}

export function errorEnvelope(operation, error) {
  const normalized =
    error instanceof StructureGateError
      ? error
      : new StructureGateError(
          'INTERNAL_ERROR',
          error?.message ?? 'unexpected structure-gate failure',
        );
  return {
    ok: false,
    operation: operation ?? null,
    error: { code: normalized.code, message: normalized.message, details: normalized.details },
  };
}

export function exitCodeFor(envelope) {
  if (envelope.ok) return 0;
  return EXIT_CODES[envelope.error.code] ?? 1;
}
