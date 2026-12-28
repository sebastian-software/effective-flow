// Pure core of tool-name-suggest.mjs: the router's deterministic closeness rule for a first
// argument that is no tool name. The candidate list is the build-generated
// `router-tool-names.json` beside this file (`{ schemaVersion, tools, aliases }`, the exposed
// tools and the alias → replacement map of deprecated aliases and synonyms); a test injects its
// own list instead.
//
// The rule, in this order:
//   1. Normalize: trim and lowercase. A normalized input longer than MAX_INPUT_LENGTH is `none`.
//   2. Exact match against a tool or an alias: `exact`.
//   3. Distance match: the optimal-string-alignment distance to every tool and alias name, within
//      a threshold of 1 for inputs of up to 4 characters and 2 for longer ones. An alias resolves
//      to its replacement, candidates are deduplicated by resolved tool, and exactly one resolved
//      tool at the minimum distance is a `suggestion`; several are `ambiguous`.
//   4. Only when no name is within the threshold: an input of at least PREFIX_MIN_LENGTH
//      characters that is a prefix of exactly one exposed tool is a `suggestion`; of several,
//      `ambiguous`. Aliases are never reached by prefix.
//   5. Otherwise `none`.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const TOOL_NAME_SUGGEST_OPERATIONS = Object.freeze(['suggest']);
export const ROUTER_TOOL_NAMES_FILE = 'router-tool-names.json';
export const ROUTER_TOOL_NAMES_SCHEMA_VERSION = 1;
export const MAX_INPUT_LENGTH = 64;
export const MAX_STDIN_BYTES = 4 * 1024;
export const MAX_LIST_BYTES = 64 * 1024;
export const SHORT_INPUT_LENGTH = 4;
export const PREFIX_MIN_LENGTH = 3;
export const OUTCOMES = Object.freeze(['exact', 'suggestion', 'ambiguous', 'none']);

const LIST_PATH = fileURLToPath(new URL(`./${ROUTER_TOOL_NAMES_FILE}`, import.meta.url));
// Tool and alias names are lowercase kebab-case.
const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_NAMES = 256;

export class ToolNameSuggestError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'ToolNameSuggestError';
    this.code = code;
    this.details = details;
  }
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Damerau-Levenshtein distance in its optimal-string-alignment form: insertions, deletions,
// substitutions and transpositions of two adjacent characters, each costing 1, with no substring
// edited twice.
export function osaDistance(a, b) {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d = Array.from({ length: rows }, (_, i) => {
    const row = new Array(cols).fill(0);
    row[0] = i;
    return row;
  });
  for (let j = 0; j < cols; j += 1) d[0][j] = j;
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[rows - 1][cols - 1];
}

// The largest distance a candidate may have from a normalized input of `length` characters.
export function distanceThreshold(length) {
  return length <= SHORT_INPUT_LENGTH ? 1 : 2;
}

// Validates a candidate list and returns `{ tools, aliases }` with `aliases` as a plain map.
// Throws LIST_INVALID for any other shape, so a broken list never reads as an empty one.
export function validateToolNames(value) {
  const invalid = (message) => {
    throw new ToolNameSuggestError('LIST_INVALID', `tool-name list: ${message}`);
  };
  if (!isObject(value)) invalid('must be one JSON object');
  const { tools, aliases } = value;
  if (!Array.isArray(tools) || tools.length === 0 || tools.length > MAX_NAMES) {
    invalid('`tools` must be a non-empty array');
  }
  for (const tool of tools) {
    if (typeof tool !== 'string' || !NAME_RE.test(tool))
      invalid(`invalid tool name ${JSON.stringify(tool)}`);
  }
  if (new Set(tools).size !== tools.length) invalid('`tools` lists a name twice');
  if (!isObject(aliases) || Object.keys(aliases).length > MAX_NAMES) {
    invalid('`aliases` must be an object');
  }
  for (const [alias, replacement] of Object.entries(aliases)) {
    if (!NAME_RE.test(alias)) invalid(`invalid alias name ${JSON.stringify(alias)}`);
    if (tools.includes(alias)) invalid(`alias "${alias}" is also a tool`);
    if (typeof replacement !== 'string' || !tools.includes(replacement)) {
      invalid(`alias "${alias}" must name an exposed tool`);
    }
  }
  return { tools: [...tools], aliases: { ...aliases } };
}

// Reads the generated list beside this file, or `deps.toolNames` when injected. A missing or
// malformed list is a structured error, never an empty candidate set.
export function loadToolNames(deps = {}) {
  if (deps.toolNames !== undefined) return validateToolNames(deps.toolNames);
  const listPath = deps.listPath ?? LIST_PATH;
  let raw;
  try {
    raw = readFileSync(listPath);
  } catch (error) {
    throw new ToolNameSuggestError(
      error?.code === 'ENOENT' ? 'LIST_MISSING' : 'LIST_UNREADABLE',
      `cannot read ${ROUTER_TOOL_NAMES_FILE}: ${error?.code ?? error?.message}`,
    );
  }
  if (raw.length > MAX_LIST_BYTES) {
    throw new ToolNameSuggestError('LIST_INVALID', `${ROUTER_TOOL_NAMES_FILE} exceeds its bound`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new ToolNameSuggestError('LIST_INVALID', `${ROUTER_TOOL_NAMES_FILE} is not JSON`);
  }
  if (parsed?.schemaVersion !== ROUTER_TOOL_NAMES_SCHEMA_VERSION) {
    throw new ToolNameSuggestError(
      'LIST_INVALID',
      `${ROUTER_TOOL_NAMES_FILE} has an unsupported schemaVersion`,
    );
  }
  return validateToolNames(parsed);
}

// The outcome for one first argument against a validated `{ tools, aliases }` list:
// `{ outcome, input, tool?, matchedName?, candidates? }`. `tool` is always the canonical
// exposed name; `matchedName` is set only when an alias decided the match.
export function suggestToolName(input, list) {
  if (typeof input !== 'string') {
    throw new ToolNameSuggestError('INVALID_INPUT', '`input` must be a string');
  }
  const { tools, aliases } = list;
  const normalized = input.trim().toLowerCase();
  const none = { outcome: 'none', input: normalized };
  if (normalized === '' || normalized.length > MAX_INPUT_LENGTH) return none;

  if (tools.includes(normalized)) return { outcome: 'exact', input: normalized, tool: normalized };
  if (Object.hasOwn(aliases, normalized)) {
    return {
      outcome: 'exact',
      input: normalized,
      tool: aliases[normalized],
      matchedName: normalized,
    };
  }

  const threshold = distanceThreshold(normalized.length);
  const names = [
    ...tools.map((name) => ({ name, tool: name, alias: false })),
    ...Object.entries(aliases).map(([name, tool]) => ({ name, tool, alias: true })),
  ];
  let best = Infinity;
  let closest = [];
  for (const candidate of names) {
    const distance = osaDistance(normalized, candidate.name);
    if (distance > threshold) continue;
    if (distance < best) {
      best = distance;
      closest = [candidate];
    } else if (distance === best) {
      closest.push(candidate);
    }
  }
  if (closest.length > 0) {
    const resolved = [...new Set(closest.map(({ tool }) => tool))].sort();
    if (resolved.length > 1)
      return { outcome: 'ambiguous', input: normalized, candidates: resolved };
    const [tool] = resolved;
    // A direct tool match wins over its alias at the same distance.
    const direct = closest.some((candidate) => !candidate.alias);
    return {
      outcome: 'suggestion',
      input: normalized,
      tool,
      ...(direct ? {} : { matchedName: closest[0].name }),
    };
  }

  if (normalized.length >= PREFIX_MIN_LENGTH) {
    const prefixed = tools.filter((tool) => tool.startsWith(normalized)).sort();
    if (prefixed.length === 1)
      return { outcome: 'suggestion', input: normalized, tool: prefixed[0] };
    if (prefixed.length > 1)
      return { outcome: 'ambiguous', input: normalized, candidates: prefixed };
  }
  return none;
}

export async function executeOperation(operation, input, deps = {}) {
  try {
    if (!TOOL_NAME_SUGGEST_OPERATIONS.includes(operation)) {
      throw new ToolNameSuggestError('INVALID_INPUT', `unknown operation: ${operation}`);
    }
    if (!isObject(input)) {
      throw new ToolNameSuggestError('INVALID_INPUT', 'input must be one JSON object');
    }
    const extra = Object.keys(input).filter((key) => key !== 'input');
    if (extra.length > 0) {
      throw new ToolNameSuggestError('INVALID_INPUT', `unknown input field: ${extra[0]}`);
    }
    if (typeof input.input !== 'string') {
      throw new ToolNameSuggestError('INVALID_INPUT', '`input` must be a string');
    }
    const data = suggestToolName(input.input, loadToolNames(deps));
    return { ok: true, operation, data };
  } catch (error) {
    return errorEnvelope(operation, error);
  }
}

export function errorEnvelope(operation, error) {
  const normalized =
    error instanceof ToolNameSuggestError
      ? error
      : new ToolNameSuggestError('INTERNAL_ERROR', error?.message ?? 'unexpected failure');
  return {
    ok: false,
    operation: operation ?? null,
    error: { code: normalized.code, message: normalized.message, details: normalized.details },
  };
}

export function exitCodeFor(envelope) {
  if (envelope.ok) return 0;
  return envelope.error.code === 'INVALID_INPUT' ? 2 : 1;
}
