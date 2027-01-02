// Human approval of a plan, concept, migration or whole concept file: the core behind
// `plan-approval.mjs`.
//
// The prose contract is `shared/plan-approval.md`; this module makes its mechanical half
// deterministic. Three operations, each with a closed input schema and one JSON envelope:
// - `view` (read-only apart from the requirement-delta precheck's fetch of the plan's base branch):
//   reads the artifact through plan-lint's trusted path, extracts its leading approval view,
//   applies the 40-line budget, returns the canonical digest over the view and the plan's normative
//   payload, and runs the pre-offer checks (`PRE_OFFER_CHECKS`) on a ready view.
// - `receipt-write` (local write): records an interactive confirmation of that digest in trusted
//   runtime state. Only a top-level interactive call that names the current digest may write; every
//   other call fails with `RECEIPT_WRITE_FORBIDDEN` (`details.reason: 'receipt-write-forbidden'`).
//   The guard is cooperative: the caller states its run state and invocation.
// - `verify` (read-only apart from a fetch of the pull request's head objects): returns the one
//   shared decision `{ state, kind, repository, artifactId, digest, source, sourceDetail?, blocker? }`
//   from the local receipt and, for a published plan, the forge evidence of
//   `pr-approval-evidence-read`; `source` is null when no single evidence item decides. An optional
//   `commit` reads the artifact from `<commit>:<file>` instead of the working tree.
// A concept is confirmed only through the local receipt: it always binds the local repository ID,
// and `verify` refuses a `pullRequest` for it.
//
// Kind `run-concept` is the run approval of a whole concept file for an unattended concept run. Its
// digest covers the raw file bytes under its own serialization version, so any changed byte makes it
// `stale`. Receipt, line (`Run approval:`) and decision are its own: it never satisfies a `concept`
// approval, nor the reverse. The checks that the concept is finished belong to the offer (`view`,
// `receipt-write`); `verify` compares the file alone.
//
// The approval is never written into the artifact. Callers verify through `verify`, never through a
// displayed `Intent approval:` line. This module spawns nothing itself; every process goes through
// the injected runner, which only the CLI entry creates (`process-runner.mjs`).

import { createHash } from 'node:crypto';
import nodeFs from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import {
  CanonicalJsonError,
  canonicalJson as neutralCanonicalJson,
} from './canonical-json-core.mjs';
import { conceptFacts, packageProblems } from './concept-facts-core.mjs';
import { isSafeBaseRef } from './config-resolve-core.mjs';
import { executeOperation as mechanics } from './effective-flow-mechanics-core.mjs';
import {
  MAX_PLAN_BYTES,
  PlanLintError,
  classifyPlanText,
  normalizePlanText,
  planSectionsByMeaning,
  readBaseBranchHeader,
  readPlanFile,
  resolveFileEntry,
  resolveRoots,
} from './plan-lint-core.mjs';
// Only the pure delta half: this module never applies or verifies a delta. The offer's precheck
// against the fetched target is injected as `deps.precheckDeltas` (`plan-approval.mjs` passes
// `requirement-deltas-core.mjs`'s); without it a plan with deltas is not offered.
import {
  DELTA_DATA_PREAMBLE,
  DELTA_SECTION_MEANING,
  deltaPayload,
  deltaSummary,
  deltasFromPayload,
  failure as deltaFailure,
  parseDeltaSections,
} from './requirement-deltas-parse-core.mjs';
import {
  executeOperation as executeTrackerOperation,
  isSafeMigrationRecordPath,
  listPlanApprovalPullRequests,
  parseRemoteLocation,
} from './remote-tracker-core.mjs';
import {
  RUNTIME_STATE_DIR,
  RuntimeStateError,
  assertDirectoryChain,
  atomicWrite,
  ensureGuardedDirectory,
  gitBaseEnv,
  gitText,
  guardTarget,
  resolveRuntimeRoot,
  runGit,
} from './runtime-state-guard.mjs';
import { readBoundedFile } from './runtime-file-primitives.mjs';
import {
  commitReader,
  makeContext as makeSystemContext,
  readCommitText,
} from './system-state-core.mjs';

export const HIDDEN_ACTIVATION_ARTIFACT_ID = `${RUNTIME_STATE_DIR}/structure/activation.json`;

export const PLAN_APPROVAL_OPERATIONS = Object.freeze([
  'view',
  'offer-check',
  'receipt-write',
  'verify',
]);
export const APPROVAL_KINDS = Object.freeze(['plan', 'concept', 'migration', 'run-concept']);
export const DECISION_STATES = Object.freeze(['approved', 'absent', 'stale', 'invalid', 'blocked']);
export const DECISION_SOURCES = Object.freeze(['receipt', 'native-review', 'approval-comment']);

// The canonical serialization of the approval view. A change to `canonicalViewText`,
// `canonicalJson` or the digest envelope is a new version, never an edit of this one.
export const SERIALIZATION_VERSION = 'plan-approval-view/v1';
// A run approval binds the raw bytes of the concept file instead of a canonical view.
export const RUN_CONCEPT_SERIALIZATION_VERSION = 'concept-file/v1';
// The normative payload a plan digest covers beside its view. A plan without a
// `## Requirement deltas` section keeps this explicit empty one, so its digest and every approval
// of it stay unchanged; a plan with deltas binds `normative-payload/v1` (`requirement-deltas-core`).
export const EMPTY_NORMATIVE_PAYLOAD = Object.freeze({
  version: 'normative-payload/v0',
  members: Object.freeze({}),
});
export const VIEW_LINE_BUDGET = 40;
export const DIGEST_PREFIX_LENGTH = 12;

// The requirement-delta precheck of the approval offer: the plan's deltas against the spec set at
// the fetched tip of its `**Base branch:**` (the resolved layout decides hidden mode). Null for a
// plan without deltas; a missing injected precheck fails closed as an unreadable target.
// A follow-up plan that this tip already delivers differs from its requirements by its own change, and a
// person may have to approve it again. `deliveredFollowUp`, injected by `plan-approval.mjs` only, proves
// that; then the check passes with `delivered` and skips nothing but this comparison.
async function requirementDeltaCheck({
  kind,
  payload,
  text,
  cwd,
  runner,
  precheck,
  artifact,
  deliveredFollowUp,
}) {
  const deltas = kind === 'plan' ? deltasFromPayload(payload) : [];
  if (deltas.length === 0) return null;
  const result =
    typeof precheck === 'function'
      ? await precheck(
          { deltas, cwd, tool: 'plan', baseBranch: readBaseBranchHeader(text).baseBranch },
          { runner },
        )
      : (() => {
          const entry = deltaFailure('delta-target-unreadable', null, 'precheck-unavailable');
          return {
            passed: false,
            oid: null,
            code: entry.code,
            repair: entry.repair,
            failures: [entry],
            inherited: [],
          };
        })();
  // Without a pinned tip, or with unreadable requirements, nothing was compared.
  const compared =
    result.oid !== null && !result.failures.some(({ code }) => code === 'delta-target-unreadable');
  if (!result.passed && compared && typeof deliveredFollowUp === 'function') {
    const delivered = await deliveredFollowUp({ ...artifact, cwd, oid: result.oid }, { runner });
    if (delivered !== null) {
      return {
        check: 'requirement-deltas',
        passed: true,
        delivered,
        oid: result.oid,
        failures: [],
        inherited: result.inherited,
      };
    }
  }
  return {
    check: 'requirement-deltas',
    passed: result.passed,
    ...(result.passed ? {} : { blocker: result.code, repair: result.repair }),
    oid: result.oid,
    failures: result.failures,
    inherited: result.inherited,
  };
}

// The asynchronous prechecks run on the offer path of `view`. The receipt's optional checkpoint
// checks the final pin separately, and verification and publication compute only the digest.
export const PRE_OFFER_CHECKS = Object.freeze([requirementDeltaCheck]);

const RECEIPT_DIR = 'plan-approvals';
const RECEIPT_KEYS = Object.freeze([
  'kind',
  'repository',
  'artifactId',
  'digest',
  'serializationVersion',
  'time',
  'source',
]);
const RECEIPT_SOURCE = 'interactive';
const FINAL_CONFIRMATION_SOURCE = 'final-confirmation';
const MAX_RECEIPT_BYTES = 4096;
const FETCH_TIMEOUT_MS = 120_000;
const GIT_TIMEOUT_MS = 30_000;
const DIGEST = /^[0-9a-f]{64}$/;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const ARTIFACT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/;
const REMOTE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const EXIT_CODES = Object.freeze({ INVALID_INPUT: 2, RECEIPT_WRITE_FORBIDDEN: 3 });

export class PlanApprovalError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'PlanApprovalError';
    this.code = code;
    this.details = details;
  }
}

function fail(code, message, details = {}) {
  throw new PlanApprovalError(code, message, details);
}

function serializationVersionOf(kind) {
  return kind === 'run-concept' ? RUN_CONCEPT_SERIALIZATION_VERSION : SERIALIZATION_VERSION;
}

// ---------------------------------------------------------------------------------------------
// Input validation

const SCHEMAS = Object.freeze({
  view: {
    required: ['cwd', 'kind', 'artifactDir', 'file'],
    optional: ['hiddenMode', 'remote', 'trackOffer', 'configuredBase'],
  },
  'offer-check': {
    required: ['cwd', 'kind', 'artifactDir', 'file', 'confirmedDigest', 'offerCheckpoint'],
    optional: ['hiddenMode', 'configuredBase', 'advisoryTarget'],
  },
  'receipt-write': {
    required: ['cwd', 'kind', 'artifactDir', 'file', 'runState', 'invocation', 'confirmedDigest'],
    optional: [
      'runtimeRoot',
      'hiddenMode',
      'remote',
      'configuredBase',
      'advisoryTarget',
      'offerCheckpoint',
    ],
  },
  verify: {
    required: ['cwd', 'kind', 'artifactDir', 'file'],
    optional: ['runtimeRoot', 'hiddenMode', 'pullRequest', 'remote', 'commit'],
  },
});

const MIGRATION_INPUT = ['cwd', 'kind', 'recordPath', 'view', 'payload'];
const MIGRATION_SCHEMAS = Object.freeze({
  view: { required: MIGRATION_INPUT, optional: ['hiddenMode'] },
  'offer-check': {
    required: [...MIGRATION_INPUT, 'confirmedDigest'],
    optional: ['hiddenMode'],
  },
  'receipt-write': {
    required: [...MIGRATION_INPUT, 'runState', 'invocation', 'confirmedDigest'],
    optional: ['hiddenMode', 'runtimeRoot'],
  },
  verify: {
    required: MIGRATION_INPUT,
    optional: ['hiddenMode', 'runtimeRoot', 'includeReceiptSnapshot'],
  },
});

function closedSchema(operation, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    fail('INVALID_INPUT', 'input must be a JSON object');
  }
  const schema = (input.kind === 'migration' ? MIGRATION_SCHEMAS : SCHEMAS)[operation];
  const allowed = [...schema.required, ...schema.optional];
  const unknown = Object.keys(input).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    fail('INVALID_INPUT', `unknown input keys: ${unknown.join(', ')}`, { fields: unknown });
  }
  const missing = schema.required.filter((key) => input[key] === undefined);
  if (missing.length > 0) {
    fail('INVALID_INPUT', `missing input keys: ${missing.join(', ')}`, { fields: missing });
  }
  if (input.kind === 'run-concept') refuseRunConceptInput(operation, input);
}

// A run approval is one local receipt for the file in the working tree: it has no offer checkpoint,
// no forge evidence, no committed form, no remote identity and no hidden mode.
function refuseRunConceptInput(operation, input) {
  if (operation === 'offer-check') {
    fail('INVALID_INPUT', 'a run approval has no offer-check', { field: 'kind' });
  }
  for (const field of ['pullRequest', 'commit', 'remote', 'offerCheckpoint', 'advisoryTarget']) {
    if (input[field] !== undefined) {
      fail('INVALID_INPUT', `a run approval takes no ${field}`, { field });
    }
  }
  if (input.hiddenMode === true) {
    fail('INVALID_INPUT', 'hidden mode admits no run approval', { field: 'hiddenMode' });
  }
}

function requireKind(value) {
  if (!APPROVAL_KINDS.includes(value)) {
    fail('INVALID_INPUT', 'kind must be plan, concept, migration or run-concept', {
      field: 'kind',
    });
  }
  return value;
}

function optionalBoolean(value, field) {
  if (value === undefined) return false;
  if (typeof value !== 'boolean') fail('INVALID_INPUT', `${field} must be a boolean`, { field });
  return value;
}

function requireRemote(value) {
  if (value === undefined) return 'origin';
  if (typeof value !== 'string' || !REMOTE_NAME.test(value)) {
    fail('INVALID_INPUT', 'remote must be a plain remote name', { field: 'remote' });
  }
  return value;
}

function requirePullRequest(value) {
  const number =
    typeof value === 'string' && /^#?\d+$/.test(value) ? Number(value.replace('#', '')) : value;
  if (!Number.isSafeInteger(number) || number <= 0) {
    fail('INVALID_INPUT', 'pullRequest must be a positive integer', { field: 'pullRequest' });
  }
  return number;
}

// ---------------------------------------------------------------------------------------------
// Canonical serialization

// Canonical JSON (`canonical-json-core.mjs`), its refusal raised as this module's own error.
export function canonicalJson(value) {
  try {
    return neutralCanonicalJson(value);
  } catch (error) {
    if (error instanceof CanonicalJsonError) fail('INVALID_INPUT', error.message);
    throw error;
  }
}

// The opaque, versioned normative payload: a non-empty `version` string and a plain `members`
// object whose content the digest does not interpret. A plan's payload comes from its
// `## Requirement deltas` section (`normativePayloadFromText`).
export function canonicalPayload(payload = EMPTY_NORMATIVE_PAYLOAD) {
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    Object.keys(payload).length !== 2 ||
    typeof payload.version !== 'string' ||
    payload.version.trim() === '' ||
    !payload.members ||
    typeof payload.members !== 'object' ||
    Array.isArray(payload.members)
  ) {
    fail('INVALID_INPUT', 'payload must be { version, members }');
  }
  return canonicalJson(payload);
}

function canonicalMigrationPayload(payload) {
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    Object.keys(payload).length !== 2 ||
    payload.version !== 2 ||
    typeof payload.candidateDigest !== 'string' ||
    !DIGEST.test(payload.candidateDigest)
  ) {
    fail('INVALID_INPUT', 'migration payload must be { version: 2, candidateDigest }');
  }
  return JSON.parse(canonicalJson(payload));
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const LIST_ITEM = /^([ \t]*)([-*+]|(\d{1,9})([.)]))(?:[ \t]+(.*))?$/;
const TASK_BOX = /^\[([ xX])\](?:[ \t]+|$)/;
const TABLE_ROW = /^[ \t]*\|/;
const DELIMITER_CELL = /^:?-+:?$/;
const QUOTE = /^ {0,3}>[ \t]?(.*)$/;
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const SETEXT_DASHES = /^ {0,3}-+[ \t]*$/;
const SETEXT_EQUALS = /^ {0,3}=+[ \t]*$/;
// The two private-use characters the placeholders below are built from; a view never carries them.
const PLACEHOLDER_CHARACTERS = /[\uE000\uE001]/;
const HARD_BREAK_SPACES = /\S {2,}$/;
const CODE_SPAN = /(`+)(?:(?!\1)[\s\S])*?\1(?!`)/g;
const LINK_DESTINATION =
  /\]\( ?(<[^<>\n]*>|[^()\s]+)(?: +(?:"([^"]*)"|'([^']*)'|\(([^()]*)\)))? ?\)/g;
const AUTOLINK = /<[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*>/g;
const BARE_URL = /\b(?:(?:https?|ftp):\/\/|www\.)[^\s<>]+/g;
const WORD_CHAR = /[\p{L}\p{N}]/u;
// Code spans and URLs are set aside behind private-use placeholders while the rest is normalized.
const PLACEHOLDER = /(\d+)/g;
const HARD_BREAK = '\\\n\t';

function collapse(text) {
  return text.replace(/\s+/g, ' ').trim();
}

// An underscore emphasis run becomes the same-length asterisk run (`_x_` and `*x*`, `__x__` and
// `**x**`, `___x___` and `_**x**_` meet); an escaped, intraword or lone underscore stays literal.
function asteriskEmphasis(text) {
  return text.replace(/_+/g, (run, offset, whole) => {
    let slashes = 0;
    for (let at = offset - 1; at >= 0 && whole[at] === '\\'; at -= 1) slashes += 1;
    if (slashes % 2 === 1) return run;
    const before = whole[offset - 1] ?? '';
    const after = whole[offset + run.length] ?? '';
    if (WORD_CHAR.test(before) && WORD_CHAR.test(after)) return run;
    if (/^\s?$/.test(before) && /^\s?$/.test(after)) return run;
    return '*'.repeat(run.length);
  });
}

// The canonical inline text of one line run: code spans stay verbatim, whitespace collapses
// outside them, a link destination loses its edge padding and its title one quote style, and
// emphasis meets as `asteriskEmphasis` says everywhere except in code spans, link destinations,
// autolinks and bare URLs.
function inline(text) {
  const kept = [];
  const keep = (value) => `${kept.push(value) - 1}`;
  let working = text.trim().replace(CODE_SPAN, keep);
  working = collapse(working)
    .replace(LINK_DESTINATION, (match, destination, double, single, paren) => {
      const title = double ?? single ?? paren;
      return keep(`](${destination}${title === undefined ? '' : ` '${title}'`})`);
    })
    .replace(AUTOLINK, keep)
    .replace(BARE_URL, keep);
  return asteriskEmphasis(working).replace(PLACEHOLDER, (match, index) => {
    if (!Object.hasOwn(kept, index))
      fail('INVALID_CONTENT', 'unknown canonicalization placeholder');
    return kept[Number(index)];
  });
}

// A paragraph or list item body: soft line breaks are one space, a hard break (two trailing spaces
// or a trailing backslash, both kept by the formatter) is one `HARD_BREAK`.
function renderLines(parts) {
  const segments = [[]];
  parts.forEach((part, index) => {
    const last = index === parts.length - 1;
    const backslash = /(?<!\\)(?:\\\\)*\\$/.test(part.text);
    if (!last && (part.hard || backslash)) {
      segments.at(-1).push(backslash ? part.text.slice(0, -1) : part.text);
      segments.push([]);
    } else {
      segments.at(-1).push(part.text);
    }
  });
  return segments
    .map((segment) => inline(segment.map((line) => line.trim()).join(' ')))
    .join(HARD_BREAK);
}

// Table cells split at unescaped pipes, the outer pipes dropped.
function tableCells(line) {
  const inner = line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '');
  return inner.split(/(?<!\\)\|/).map(inline);
}

function isDelimiterRow(line) {
  if (line === undefined || !line.includes('|')) return false;
  const cells = tableCells(line);
  return cells.length > 0 && cells.every((cell) => DELIMITER_CELL.test(cell));
}

function canonicalTableRow(line) {
  const cells = tableCells(line);
  if (cells.length > 0 && cells.every((cell) => DELIMITER_CELL.test(cell))) {
    return `| ${cells
      .map((cell) => `${cell.startsWith(':') ? ':' : ''}---${cell.endsWith(':') ? ':' : ''}`)
      .join(' | ')} |`;
  }
  return `| ${cells.join(' | ')} |`;
}

function indentWidth(indent) {
  return [...indent].reduce((width, char) => width + (char === '\t' ? 4 - (width % 4) : 1), 0);
}

// The canonical text of an approval view body. Formatting a view without changing its content keeps
// this text: line endings become LF, trailing whitespace goes except as a hard break, blank lines
// carry no meaning beyond separating blocks, a paragraph or list item rewrapped over several lines
// is one line, whitespace runs outside code spans collapse to one space, table padding, outer
// pipes and delimiter widths drop (alignment colons stay), bullet markers become `-`, an ordered
// list keeps its start number and every later item is `1.`, task boxes lower-case, and list
// nesting is its level rather than its indentation width. Every thematic break is `---`, inline
// spellings meet as `inline` says, and a fence's delimiters are three backticks; fenced code keeps
// its lines verbatim apart from trailing whitespace.
export function canonicalViewText(text) {
  if (PLACEHOLDER_CHARACTERS.test(text)) {
    fail('INVALID_CONTENT', 'the approval view carries a reserved private-use character', {
      reason: 'approval-view-invalid-character',
    });
  }
  const lines = normalizePlanText(text)
    .split('\n')
    .map((raw) => ({ text: raw.replace(/[ \t]+$/, ''), hard: HARD_BREAK_SPACES.test(raw) }));
  const units = [];
  let open = null;
  let listStack = [];
  let fence = null;
  let table = false;
  const close = () => {
    if (open !== null) units.push(open.render());
    open = null;
  };
  for (let index = 0; index < lines.length; index += 1) {
    const { text: line } = lines[index];
    if (fence !== null) {
      units.push(line);
      const closing = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
      if (closing && closing[1][0] === fence[0] && closing[1].length >= fence.length) {
        fence = null;
        units[units.length - 1] = '```';
      }
      continue;
    }
    const fenceOpen = line.match(FENCE_OPEN);
    if (fenceOpen) {
      close();
      listStack = [];
      table = false;
      fence = fenceOpen[1];
      units.push(`\`\`\`${collapse(line.trimStart().slice(fence.length))}`);
      continue;
    }
    if (line.trim() === '') {
      close();
      table = false;
      continue;
    }
    // A table with or without outer pipes: a header line over a delimiter row of as many cells,
    // then every following line up to a blank one or the start of another block.
    const next = lines[index + 1]?.text;
    const header = isDelimiterRow(next) && tableCells(line).length === tableCells(next).length;
    if (
      table &&
      !TABLE_ROW.test(line) &&
      [HEADING, QUOTE, THEMATIC_BREAK, LIST_ITEM].some((pattern) => pattern.test(line))
    ) {
      table = false;
    }
    if (table || header || TABLE_ROW.test(line)) {
      close();
      listStack = [];
      if (header) table = true;
      units.push(canonicalTableRow(line));
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) {
      close();
      listStack = [];
      units.push(`${heading[1]} ${inline(heading[2] ?? '')}`.trimEnd());
      continue;
    }
    const quote = line.match(QUOTE);
    if (quote) {
      close();
      units.push(`> ${inline(quote[1])}`.trimEnd());
      continue;
    }
    // A dash or equals line under an open paragraph is its setext underline, which the formatter
    // keeps; the heading takes the ATX form of its level, so it never reads as paragraph text.
    // Every other thematic break, whatever its character and spacing, is one `---`.
    const paragraphOpen = open !== null && open.paragraph === true;
    if (paragraphOpen && (SETEXT_DASHES.test(line) || SETEXT_EQUALS.test(line))) {
      const { parts } = open;
      open = null;
      listStack = [];
      units.push(`${line.trim()[0] === '=' ? '#' : '##'} ${renderLines(parts)}`.trimEnd());
      continue;
    }
    if (THEMATIC_BREAK.test(line)) {
      close();
      listStack = [];
      units.push('---');
      continue;
    }
    const item = line.match(LIST_ITEM);
    // Only a bullet or an ordered item starting at 1, either with content, interrupts a paragraph;
    // any other such line continues it, as the formatter reads it.
    const interrupts =
      item &&
      (!paragraphOpen ||
        ((item[3] === undefined || Number(item[3]) === 1) && item[5] !== undefined));
    if (item && interrupts) {
      close();
      const indent = indentWidth(item[1]);
      while (listStack.length > 0 && listStack.at(-1).indent > indent) listStack.pop();
      if (listStack.length === 0 || listStack.at(-1).indent < indent) {
        listStack.push({ indent, kind: null });
      }
      const level = listStack.length - 1;
      const kind = item[3] === undefined ? item[2] : item[4];
      const startsList = listStack.at(-1).kind !== kind;
      listStack.at(-1).kind = kind;
      const marker = item[3] === undefined ? '-' : startsList ? `${Number(item[3])}.` : '1.';
      let body = item[5] ?? '';
      const box = body.match(TASK_BOX);
      const prefix = box ? `[${box[1].toLowerCase() === 'x' ? 'x' : ' '}] ` : '';
      if (box) body = body.slice(box[0].length);
      const parts = [{ text: body, hard: lines[index].hard }];
      open = {
        parts,
        render: () => `${'  '.repeat(level)}${marker} ${prefix}${renderLines(parts)}`.trimEnd(),
      };
      continue;
    }
    if (open !== null) {
      open.parts.push(lines[index]);
      continue;
    }
    if (!/^[ \t]/.test(line)) listStack = [];
    const parts = [lines[index]];
    open = { parts, paragraph: true, render: () => renderLines(parts) };
  }
  close();
  return units.join('\n');
}

// The approval digest: SHA-256 over the canonical JSON of the serialization version, the kind, the
// canonical view and, for a plan or migration, the canonical payload. A concept's digest covers only
// its view. A run approval has no view: its digest covers `contentSha256`, the SHA-256 of the raw
// file bytes. Repository and artifact identity are bound in the evidence record, not in the digest.
export function approvalDigest({ kind, view, payload, contentSha256 } = {}) {
  requireKind(kind);
  if (kind === 'run-concept') {
    if (typeof contentSha256 !== 'string' || !DIGEST.test(contentSha256)) {
      fail('INVALID_INPUT', 'contentSha256 must be a full lower-case SHA-256 digest');
    }
    const content = { serialization: RUN_CONCEPT_SERIALIZATION_VERSION, kind, contentSha256 };
    return createHash('sha256').update(canonicalJson(content), 'utf8').digest('hex');
  }
  if (typeof view !== 'string') fail('INVALID_INPUT', 'view must be a string');
  const envelope = { serialization: SERIALIZATION_VERSION, kind, view: canonicalViewText(view) };
  if (kind === 'plan') envelope.payload = JSON.parse(canonicalPayload(payload));
  if (kind === 'migration') envelope.payload = canonicalMigrationPayload(payload);
  return createHash('sha256').update(canonicalJson(envelope), 'utf8').digest('hex');
}

// The approval view of one artifact text: the body of its single `## Approval view` /
// `## Freigabeansicht` section without leading and trailing blank lines, its line count against the
// budget, the digest, and whether approval may be offered. The view is counted as written, every
// line of the trimmed body included.
export function approvalViewFromText(text, { kind, payload } = {}) {
  requireKind(kind);
  const sections = planSectionsByMeaning(text, 'Approval view');
  if (sections.length !== 1) {
    return {
      viewText: null,
      viewLines: 0,
      viewBudget: VIEW_LINE_BUDGET,
      digest: null,
      offer: 'blocked',
      blocker: sections.length === 0 ? 'approval-view-missing' : 'approval-view-ambiguous',
      preOffer: [],
    };
  }
  return approvalViewBody(sections[0].body, { kind, payload, text });
}

function approvalViewBody(bodyLines, { kind, payload, text }) {
  let start = 0;
  let end = bodyLines.length;
  while (start < end && bodyLines[start].trim() === '') start += 1;
  while (end > start && bodyLines[end - 1].trim() === '') end -= 1;
  const viewLines = bodyLines.slice(start, end);
  if (viewLines.length === 0) {
    return {
      viewText: null,
      viewLines: 0,
      viewBudget: VIEW_LINE_BUDGET,
      digest: null,
      offer: 'blocked',
      blocker: 'approval-view-missing',
      preOffer: [],
    };
  }
  const viewText = viewLines.join('\n');
  if (PLACEHOLDER_CHARACTERS.test(viewText)) {
    return {
      viewText: null,
      viewLines: viewLines.length,
      viewBudget: VIEW_LINE_BUDGET,
      digest: null,
      offer: 'blocked',
      blocker: 'approval-view-invalid-character',
      preOffer: [],
    };
  }
  // An explicit payload wins; otherwise a plan's payload is read from its own text, so the digest
  // stays derivable from the plan alone. A deltas section that does not parse has no payload and
  // therefore no digest.
  const normative =
    payload !== undefined || kind !== 'plan'
      ? { payload, deltas: null, failures: [] }
      : normativePayloadFromText(text);
  const deltaFields =
    normative.deltas === null ? {} : { requirementDeltas: normative.deltas.map(deltaSummary) };
  if (normative.failures.length > 0) {
    return {
      viewText: null,
      viewLines: viewLines.length,
      viewBudget: VIEW_LINE_BUDGET,
      digest: null,
      offer: 'blocked',
      blocker: 'requirement-deltas-invalid',
      preOffer: [],
      deltaFailures: normative.failures,
    };
  }
  const digest = approvalDigest({ kind, view: viewText, payload: normative.payload });
  const overBudget = viewLines.length > VIEW_LINE_BUDGET;
  return {
    viewText,
    viewLines: viewLines.length,
    viewBudget: VIEW_LINE_BUDGET,
    digest,
    offer: overBudget ? 'blocked' : 'ready',
    blocker: overBudget ? 'approval-view-over-budget' : null,
    preOffer: [],
    ...deltaFields,
  };
}

// The normative payload of one plan text: `normative-payload/v0` without a `## Requirement deltas`
// section, `normative-payload/v1` from its parsed deltas, or the structural failures and no
// payload. `deltas` is null without the section.
export function normativePayloadFromText(text) {
  const parsed = parseDeltaSections(planSectionsByMeaning(text, DELTA_SECTION_MEANING));
  if (!parsed.present) return { payload: EMPTY_NORMATIVE_PAYLOAD, deltas: null, failures: [] };
  if (parsed.failures.length > 0) return { payload: null, deltas: [], failures: parsed.failures };
  return { payload: deltaPayload(parsed.deltas), deltas: parsed.deltas, failures: [] };
}

// Runs the pre-offer checks of one ready view in order and blocks the offer at the first that
// fails. A check that does not apply returns null and is not reported.
async function runPreOfferChecks(view, context) {
  if (view.offer !== 'ready') return view;
  const preOffer = [];
  for (const check of PRE_OFFER_CHECKS) {
    const result = await check(context);
    if (result === null) continue;
    preOffer.push(result);
    if (result.passed !== true) {
      return { ...view, offer: 'blocked', blocker: result.blocker, preOffer };
    }
  }
  return { ...view, preOffer };
}

export function digestPrefix(digest) {
  return typeof digest === 'string' ? digest.slice(0, DIGEST_PREFIX_LENGTH) : '-';
}

// The one informational line the tools print. It is never evidence.
export function intentApprovalLine(decision) {
  const source = decision.source ?? 'none';
  const detail = decision.sourceDetail ? `${source}: ${decision.sourceDetail}` : source;
  return `Intent approval: ${decision.state} (${detail}, ${digestPrefix(decision.digest)})`;
}

// The line of a run approval; it never reads as an intent approval.
export function runApprovalLine(decision) {
  return `Run approval: ${decision.state} (${decision.source ?? 'none'}, ${digestPrefix(decision.digest)})`;
}

function decisionLine(decision) {
  return decision.kind === 'run-concept' ? runApprovalLine(decision) : intentApprovalLine(decision);
}

// ---------------------------------------------------------------------------------------------
// Artifact and repository identity
//
// `readArtifact`, `readArtifactAtCommit`, `repositoryIdentity`, `runtimeContext`, `gitContext` and
// `readGuardedState` are exported for `concept-run-approval-core.mjs`.

function artifactIdOf(file) {
  const stem = path.posix.basename(file.path, '.md');
  if (!ARTIFACT_ID.test(stem)) {
    fail('INVALID_INPUT', 'the artifact file name is not a stable artifact ID', { field: 'file' });
  }
  return stem;
}

export function readArtifact(input, fs) {
  let roots;
  let file;
  let bytes;
  try {
    roots = resolveRoots({ cwd: input.cwd, planDir: input.artifactDir }, fs);
    if (typeof input.file !== 'string' || input.file === '' || input.file.includes('\0')) {
      fail('INVALID_INPUT', 'file must be a non-empty string', { field: 'file' });
    }
    file = resolveFileEntry(input.file, roots, fs);
    bytes = readPlanFile(file, fs, { publication: true });
  } catch (error) {
    if (error instanceof PlanLintError) fail(error.code, error.message);
    throw error;
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    fail('INVALID_CONTENT', 'the artifact is not valid UTF-8');
  }
  return {
    cwdReal: roots.cwdReal,
    artifactDir: roots.planDirPosix,
    file,
    artifactId: artifactIdOf(file),
    bytesHash: createHash('sha256').update(bytes).digest('hex'),
    text,
  };
}

function readApprovalArtifact(input, fs) {
  if (input.kind !== 'migration') return readArtifact(input, fs);
  const hiddenArtifact =
    input.hiddenMode === true && input.recordPath === HIDDEN_ACTIVATION_ARTIFACT_ID;
  if (!hiddenArtifact && !isSafeMigrationRecordPath(input.recordPath)) {
    fail('INVALID_INPUT', 'recordPath must be a safe repository-relative Markdown path', {
      field: 'recordPath',
    });
  }
  if (typeof input.view !== 'string') fail('INVALID_INPUT', 'view must be a string');
  if (typeof input.cwd !== 'string' || !path.isAbsolute(input.cwd)) {
    fail('INVALID_INPUT', 'migration cwd must be an absolute checkout path', { field: 'cwd' });
  }
  return {
    cwdReal: fs.realpathSync(input.cwd),
    artifactId: input.recordPath,
    viewLines: normalizePlanText(input.view).split('\n'),
    payload: canonicalMigrationPayload(input.payload),
  };
}

// The offer of a run approval: the concept is finished, its approval view is valid and within
// budget, nothing is open and every work package is exact. `digest` is the file digest, whatever
// the outcome.
function runConceptView(artifact) {
  const view = approvalViewFromText(artifact.text, { kind: 'concept' });
  const facts = conceptFacts(artifact.text);
  const { openPoints } = classifyPlanText(artifact.text);
  const problems = packageProblems(facts.packages, {
    concept: artifact.artifactId,
    conceptDir: artifact.artifactDir,
  });
  let blocker = null;
  if (facts.status !== 'elaborated') blocker = 'concept-not-elaborated';
  else if (view.offer !== 'ready') blocker = view.blocker;
  else if (openPoints === null) blocker = 'concept-open-points-missing';
  else if (openPoints > 0) blocker = 'concept-open-points';
  else if (problems.length > 0) blocker = 'concept-packages-invalid';
  return {
    ...view,
    digest: approvalDigest({ kind: 'run-concept', contentSha256: artifact.bytesHash }),
    offer: blocker === null ? 'ready' : 'blocked',
    blocker,
    ...(problems.length > 0 ? { packageProblems: problems } : {}),
  };
}

function viewForArtifact(artifact, kind) {
  if (kind === 'run-concept') return runConceptView(artifact);
  return kind === 'migration'
    ? approvalViewBody(artifact.viewLines, { kind, payload: artifact.payload })
    : approvalViewFromText(artifact.text, { kind });
}

export function gitContext(runner) {
  return { runner, env: { ...gitBaseEnv(process.env), GIT_TERMINAL_PROMPT: '0' } };
}

// The repository identity a decision is bound to: the normalized `host/owner/name` of the remote,
// or the local repository root ID. Concepts, run approvals and migration receipts bind the local ID
// so they also work in repositories without remotes. Linked worktrees of one repository share the ID.
export function localApprovalRepositoryId(canonicalCommonGitDirectory) {
  return `local:${createHash('sha256').update(canonicalCommonGitDirectory, 'utf8').digest('hex').slice(0, 32)}`;
}

export async function repositoryIdentity(
  context,
  cwdReal,
  { kind, hiddenMode, remote, remoteUrl },
) {
  try {
    if (hiddenMode || ['concept', 'migration', 'run-concept'].includes(kind)) {
      const common = await gitText(context, cwdReal, [
        'rev-parse',
        '--path-format=absolute',
        '--git-common-dir',
      ]);
      const real = await fsPromises.realpath(common);
      return localApprovalRepositoryId(real);
    }
    const url = remoteUrl ?? (await gitText(context, cwdReal, ['remote', 'get-url', remote]));
    const parsed = parseRemoteLocation(url);
    return `${parsed.host}/${parsed.owner}/${parsed.repository}`.toLowerCase();
  } catch (error) {
    if (error instanceof PlanApprovalError) throw error;
    fail('REPOSITORY_UNRESOLVED', 'the repository identity cannot be resolved');
  }
}

// ---------------------------------------------------------------------------------------------
// Receipt

export async function runtimeContext(input, runner) {
  const context = gitContext(runner);
  try {
    await resolveRuntimeRoot(context, input.runtimeRoot ?? input.cwd);
  } catch (error) {
    if (error instanceof RuntimeStateError) fail('UNSAFE_TARGET', error.message);
    throw error;
  }
  return context;
}

function receiptPath(context, kind, artifactId) {
  const fileId =
    kind === 'migration'
      ? createHash('sha256').update(artifactId, 'utf8').digest('hex')
      : artifactId;
  return path.join(context.cwd, RUNTIME_STATE_DIR, RECEIPT_DIR, `${kind}-${fileId}.json`);
}

// The receipt's decision against the current identity and digest. A missing receipt is `absent`; an
// unreadable, malformed or foreign one is `invalid`; a valid one for another digest is `stale`.
export function decideReceipt(receipt, { kind, repository, artifactId, digest }) {
  const base = { kind, repository, artifactId, digest, source: 'receipt' };
  if (receipt === null) return { ...base, state: 'absent', source: null };
  if (
    !receipt ||
    typeof receipt !== 'object' ||
    Array.isArray(receipt) ||
    Object.keys(receipt).length !== RECEIPT_KEYS.length ||
    RECEIPT_KEYS.some((key) => typeof receipt[key] !== 'string') ||
    !DIGEST.test(receipt.digest) ||
    receipt.source !== RECEIPT_SOURCE ||
    (['migration', 'run-concept'].includes(kind) &&
      (!Number.isFinite(Date.parse(receipt.time)) ||
        new Date(receipt.time).toISOString() !== receipt.time))
  ) {
    return { ...base, state: 'invalid', blocker: 'receipt-malformed' };
  }
  if (
    receipt.kind !== kind ||
    receipt.repository !== repository ||
    receipt.artifactId !== artifactId
  ) {
    return { ...base, state: 'invalid', blocker: 'receipt-identity-mismatch' };
  }
  if (receipt.serializationVersion !== serializationVersionOf(kind)) {
    return { ...base, state: 'invalid', blocker: 'receipt-serialization-unsupported' };
  }
  if (digest === null) return { ...base, state: 'blocked', blocker: 'approval-view-missing' };
  return receipt.digest === digest ? { ...base, state: 'approved' } : { ...base, state: 'stale' };
}

// The decision of one plan's entry of a final confirmation, `{ state, digest, time }`: approved only
// for the exact view it names, and never with the source of an ordinary receipt.
function confirmationDecision({ state, digest }, identity) {
  const approved = state === 'approved' && digest === identity.digest;
  return {
    ...identity,
    state: approved ? 'approved' : state === 'absent' ? 'absent' : 'stale',
    source: approved ? FINAL_CONFIRMATION_SOURCE : null,
  };
}

// One bounded file of the runtime state. It is trusted only from guarded, ignored and untracked
// state reached through a symlink-free directory chain: a committed or redirected file is no local
// confirmation. A directory that does not exist yet holds no file. Returns the `readBoundedFile`
// result, `{ state: 'missing' }` or `{ state: 'unsafe', detail }`; only `ok` may be trusted.
export async function readGuardedState(context, target, maxBytes, fs) {
  try {
    if (!(await assertDirectoryChain(context.cwd, path.dirname(target), { allowMissing: true }))) {
      return { state: 'missing' };
    }
    await guardTarget(context, target);
  } catch (error) {
    if (error instanceof RuntimeStateError) return { state: 'unsafe', detail: error.code };
    throw error;
  }
  return readBoundedFile(fs, target, maxBytes);
}

// The stored receipt for `decideReceipt`: null when missing, undefined when it cannot be trusted.
export async function readReceipt(context, kind, artifactId, fs) {
  const target = receiptPath(context, kind, artifactId);
  const result = await readGuardedState(context, target, MAX_RECEIPT_BYTES, fs);
  if (result.state === 'missing') return null;
  if (result.state !== 'ok') return undefined;
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(result.content));
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------------------------
// Forge evidence decision

const OUTCOME_ORDER = Object.freeze(['approved', 'stale', 'blocked', 'invalid']);

function sameLogin(left, right) {
  return (
    typeof left === 'string' &&
    typeof right === 'string' &&
    left.trim() !== '' &&
    left.toLowerCase() === right.toLowerCase()
  );
}

// Whether `createdAt` is not older than `since`. Unusable timestamps count as not older: anything
// that could revoke an approval fails safe. The forge states whole seconds and a receipt milliseconds,
// so what happened in the second of `since` counts as later too.
function notOlder(createdAt, since) {
  const at = Date.parse(createdAt ?? '');
  const from = Math.floor(Date.parse(since ?? '') / 1000) * 1000;
  return Number.isNaN(at) || Number.isNaN(from) || at >= from;
}

// When a comment last took its present content: its creation, or its edit when the provider states
// one later. A comment that states an edit without a usable edit time (or no edit evidence at all)
// has no known time, which every comparison reads as not older.
function contentTime(entry) {
  if (entry.edited === false || entry.edited === undefined) return entry.createdAt;
  const edited = Date.parse(entry.editedAt ?? '');
  const created = Date.parse(entry.createdAt ?? '');
  if (Number.isNaN(edited) || Number.isNaN(created)) return null;
  return edited >= created ? entry.editedAt : entry.createdAt;
}

// Whether a withdrawal by the approval's own author names the same digest and is not older than the
// approval; a comment edited into a withdrawal counts from its edit.
function withdrawn(withdrawals, login, digest, createdAt) {
  return withdrawals.some(
    (entry) =>
      sameLogin(entry.author?.login, login) &&
      entry.command.digest === digest &&
      notOlder(contentTime(entry), createdAt),
  );
}

// Whether the approval's author has a comment, other than the approval itself, that carries an edit
// or no edit evidence and is not older than the approval: the edit may have removed a withdrawal,
// so the approval cannot be verified.
function editedAfter(editedComments, candidate, login) {
  return (editedComments ?? []).some(
    (entry) =>
      entry.id !== candidate.summary.id &&
      sameLogin(entry.author?.login, login) &&
      notOlder(contentTime(entry), candidate.createdAt),
  );
}

// One candidate's outcome. `planDigestAt(commit)` returns the view digest of the plan at a commit
// of this pull request, or null when the plan or its view is absent there.
async function judgeCandidate(candidate, evidence, context) {
  const { provider } = evidence;
  const reject = (state, blocker) => ({ ...candidate.summary, state, blocker });
  const author = candidate.author ?? {};
  if (provider === 'forgejo') {
    if (candidate.source === 'native-review')
      return reject('invalid', 'forge-approval-unsupported');
    if (evidence.viewer === null) return reject('blocked', 'forge-evidence-missing');
    if (!sameLogin(author.login, evidence.viewer.login)) {
      return reject('invalid', 'forge-approval-unsupported');
    }
    if (author.isBot === true) return reject('invalid', 'approver-not-human');
  } else {
    if (author.authorType === 'not-human') return reject('invalid', 'approver-not-human');
    if (typeof author.login !== 'string' || author.authorType === 'unknown') {
      return reject('blocked', 'forge-evidence-missing');
    }
    if (author.authorType !== 'human') return reject('invalid', 'approver-not-human');
  }
  if (candidate.source === 'approval-comment') {
    if (candidate.edited === null || candidate.createdAt === null) {
      return reject('blocked', 'forge-evidence-missing');
    }
    if (candidate.edited === true) return reject('invalid', 'approval-edited');
  }
  // Checked before the permission: the read leaves the permission of an author whose command names
  // no commit of the pull request unread.
  if (!COMMIT.test(candidate.commit ?? '') || !evidence.commits.includes(candidate.commit)) {
    return reject('invalid', 'commit-not-in-pull-request');
  }
  if (candidate.authorWriteAccess === null)
    return reject('blocked', 'approver-permission-unavailable');
  if (candidate.authorWriteAccess !== true) {
    return reject('invalid', 'approver-without-write-permission');
  }
  let atCommit;
  try {
    atCommit = await context.digestAt(candidate.commit);
  } catch (error) {
    if (error instanceof PlanApprovalError && error.code === 'FORGE_READ_FAILED') {
      return reject('blocked', 'forge-read-failed');
    }
    throw error;
  }
  if (atCommit === null || (context.kind === 'migration' && !DIGEST.test(atCommit ?? ''))) {
    return reject('invalid', 'digest-commit-mismatch');
  }
  if (candidate.digest !== undefined && candidate.digest !== atCommit) {
    return reject('invalid', 'digest-commit-mismatch');
  }
  const digest = atCommit;
  if (withdrawn(context.withdrawals, author.login, digest, candidate.createdAt)) {
    return { ...candidate.summary, state: 'revoked', blocker: 'approval-withdrawn', digest };
  }
  if (editedAfter(evidence.editedComments, candidate, author.login)) {
    return reject('blocked', 'approval-withdrawal-unverifiable');
  }
  // Forgejo proves an unedited comment only through its raw timestamps: weaker evidence, named.
  const sourceDetail = provider === 'forgejo' ? evidence.evidenceModel : undefined;
  return {
    ...candidate.summary,
    state: digest === context.digest ? 'approved' : 'stale',
    digest,
    ...(sourceDetail ? { sourceDetail } : {}),
  };
}

// The forge decision of a published plan or migration. `evidence` is the
// `pr-approval-evidence-read` result. For a migration, the caller's `migrationDigestAt` reads the
// record at an approving commit, checks the marker's candidate digest against that record and
// returns the approval digest of the verified record, or null on mismatch.
// The candidates are approval comments and approving reviews; ordinary comments never reach here.
// Precedence: a candidate approving the current digest wins, then a valid one for another digest
// (`stale`), then a blocked one, then an invalid one, then a revoked one (`absent` with
// `approval-withdrawn`), and with none at all the state is `absent`.
export async function decideForgeEvidence(evidence, context) {
  const base = {
    kind: context.kind,
    repository: context.repository,
    artifactId: context.artifactId,
    digest: context.digest,
  };
  const diagnostics = [];
  const result = (state, source, blocker, sourceDetail) => ({
    decision: {
      ...base,
      state,
      source,
      ...(sourceDetail ? { sourceDetail } : {}),
      ...(blocker ? { blocker } : {}),
    },
    diagnostics,
  });
  const forgeRepository =
    `${evidence.repository?.host}/${evidence.repository?.owner}/${evidence.repository?.repository}`.toLowerCase();
  if (forgeRepository !== context.repository) return result('invalid', null, 'repository-mismatch');
  if (evidence.trusted !== true) {
    // An unreadable author permission is no verdict on the pull request, so it blocks.
    return evidence.reason === 'author-permission-unavailable'
      ? result('blocked', null, 'pull-request-trust-unavailable')
      : result('invalid', null, 'pull-request-untrusted');
  }
  let digestAt = context.planDigestAt;
  if (context.kind === 'migration') {
    const pr = evidence.pullRequest;
    const marker = pr?.migrationPrMarker;
    if (
      pr?.sameRepository !== true ||
      pr.migrationPrMarkerError != null ||
      pr.planPrMarker != null ||
      pr.planPrMarkerError != null ||
      !isSafeMigrationRecordPath(marker?.recordPath) ||
      marker.recordPath !== context.artifactId ||
      typeof marker.candidateDigest !== 'string' ||
      !DIGEST.test(marker.candidateDigest) ||
      marker.candidateDigest !== context.candidateDigest
    ) {
      return result('invalid', null, 'pull-request-not-migration');
    }
    digestAt = context.migrationDigestAt;
    if (typeof digestAt !== 'function') return result('blocked', null, 'forge-evidence-missing');
  } else {
    const marker = evidence.pullRequest?.planPrMarker;
    if (
      typeof marker !== 'string' ||
      path.posix.basename(marker, '.md') !== context.artifactId ||
      path.posix.dirname(marker) !== context.artifactDir
    ) {
      return result('invalid', null, 'pull-request-not-plan');
    }
  }
  if (evidence.commitsComplete !== true)
    return result('blocked', null, 'forge-evidence-incomplete');
  if (context.digest === null) return result('blocked', null, 'approval-view-missing');

  const withdrawals = evidence.comments.filter((entry) => entry.command.action === 'withdraw');
  const candidates = [
    ...evidence.comments
      .filter((entry) => entry.command.action === 'approve')
      .map((entry) => ({
        source: 'approval-comment',
        author: entry.author,
        commit: entry.command.commit,
        digest: entry.command.digest,
        createdAt: entry.createdAt,
        edited: entry.edited,
        authorWriteAccess: entry.authorWriteAccess,
        summary: { source: 'approval-comment', id: entry.id },
      })),
    ...evidence.reviews
      .filter((entry) => entry.state === 'APPROVED')
      .map((entry) => ({
        source: 'native-review',
        author: entry.author,
        commit: entry.commitSha,
        createdAt: entry.submittedAt,
        edited: entry.edited,
        authorWriteAccess: entry.authorWriteAccess,
        summary: { source: 'native-review', id: entry.id },
      })),
  ];
  const judged = [];
  for (const candidate of candidates) {
    judged.push(await judgeCandidate(candidate, evidence, { ...context, digestAt, withdrawals }));
  }
  diagnostics.push(...judged);
  for (const state of OUTCOME_ORDER) {
    const match = judged.find((entry) => entry.state === state);
    if (match === undefined) continue;
    if (state === 'approved') return result('approved', match.source, null, match.sourceDetail);
    if (state === 'stale') return result('stale', match.source, null, match.sourceDetail);
    return result(state, match.source, match.blocker);
  }
  if (judged.some((entry) => entry.state === 'revoked')) {
    return result('absent', null, 'approval-withdrawn');
  }
  return result('absent', null);
}

// The plan's view digest at one commit of the pull request: the commit must be present after the
// fetch, and the plan path the marker names must be a blob there. Absence is null; a Git failure is
// `FORGE_READ_FAILED`, which the decision maps to `blocked`.
// The pull request's head objects are fetched lazily, once, when the first candidate that passed
// every other check needs a commit's digest.
function planDigestReader(gitCtx, cwdReal, planPath, kind, fetchHead) {
  const cache = new Map();
  let fetched;
  return async (commit) => {
    if (cache.has(commit)) return cache.get(commit);
    fetched ??= fetchHead();
    await fetched;
    const blob = await artifactBlobAt(gitCtx, cwdReal, commit, planPath, 'FORGE_READ_FAILED');
    let digest = null;
    if (blob.state === 'present' && blob.bytes.length <= MAX_PLAN_BYTES) {
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(blob.bytes);
        digest = approvalViewFromText(text, { kind }).digest;
      } catch (error) {
        if (error instanceof PlanApprovalError) throw error;
        digest = null;
      }
    }
    cache.set(commit, digest);
    return digest;
  };
}

// One artifact blob at one commit: `commit-absent` when the commit object is not in the repository,
// `file-absent` when the path is no blob there, otherwise its bytes. A Git failure is `failCode`.
async function artifactBlobAt(gitCtx, cwdReal, commit, file, failCode) {
  const present = await runGit(gitCtx, cwdReal, ['cat-file', '-e', `${commit}^{commit}`], {
    timeoutMs: GIT_TIMEOUT_MS,
  });
  if (present?.error) fail(failCode, 'git cat-file failed');
  if (present?.status !== 0) return { state: 'commit-absent' };
  const blob = await runGit(gitCtx, cwdReal, ['cat-file', 'blob', `${commit}:${file}`], {
    timeoutMs: GIT_TIMEOUT_MS,
  });
  if (blob?.error) fail(failCode, 'git cat-file failed');
  if (blob?.status !== 0) return { state: 'file-absent' };
  const bytes = Buffer.isBuffer(blob.stdout) ? blob.stdout : Buffer.from(String(blob.stdout ?? ''));
  return { state: 'present', bytes };
}

// `verify` with `commit`: the artifact as committed at that commit of the repository at `cwd`, never
// the working tree, so a gate can verify a delivery head after its worktree was withdrawn. The path
// is checked lexically like plan-lint's `files` entry (directly in `artifactDir` or its archive);
// a commit absent from the repository and a path that is no blob at the commit are refused.
export async function readArtifactAtCommit(input, commit, deps) {
  let roots;
  try {
    roots =
      deps.mergeEvidence === undefined
        ? resolveRoots({ cwd: input.cwd, planDir: input.artifactDir }, deps.fs)
        : { cwdReal: deps.fs.realpathSync(input.cwd), planDirPosix: input.artifactDir };
  } catch (error) {
    if (error instanceof PlanLintError) fail(error.code, error.message);
    throw error;
  }
  const entry = input.file;
  if (typeof entry !== 'string' || entry === '' || entry.includes('\0')) {
    fail('INVALID_INPUT', 'file must be a non-empty string', { field: 'file' });
  }
  const posix = path.posix.normalize(entry.replace(/\\/g, '/'));
  if (
    path.isAbsolute(entry) ||
    path.win32.isAbsolute(entry) ||
    entry.replace(/\\/g, '/').split('/').includes('..') ||
    !posix.endsWith('.md')
  ) {
    fail('UNSAFE_PATH', `file is not a Markdown path relative to cwd: ${entry}`, { field: 'file' });
  }
  const directory = path.posix.dirname(posix);
  const top = path.posix.normalize(roots.planDirPosix);
  if (directory !== top && directory !== path.posix.join(top, 'archive')) {
    fail('UNSAFE_PATH', `file is not directly in artifactDir or its archive: ${entry}`, {
      field: 'file',
    });
  }
  if (deps.mergeEvidence !== undefined) {
    const text = await mergePlanTextAt(deps.runner, roots.cwdReal, commit, posix);
    if (text === null) fail('NOT_FOUND', 'the pinned plan file is absent');
    return {
      cwdReal: roots.cwdReal,
      artifactDir: roots.planDirPosix,
      file: { path: posix },
      artifactId: artifactIdOf({ path: posix }),
      text,
    };
  }
  const blob = await artifactBlobAt(
    gitContext(deps.runner),
    roots.cwdReal,
    commit,
    posix,
    'GIT_FAILED',
  );
  if (blob.state === 'commit-absent') {
    fail('COMMIT_NOT_FOUND', 'the commit is not present in the repository', {
      field: 'commit',
      reason: 'commit-absent',
    });
  }
  if (blob.state === 'file-absent') {
    fail('NOT_FOUND', `file is not a blob at the commit: ${posix}`, {
      field: 'file',
      reason: 'file-absent-at-commit',
    });
  }
  if (blob.bytes.length > MAX_PLAN_BYTES) {
    fail('PUBLICATION_METADATA_INVALID', 'plan exceeds 512 KiB');
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(blob.bytes);
  } catch {
    fail('INVALID_CONTENT', 'the artifact is not valid UTF-8');
  }
  return {
    cwdReal: roots.cwdReal,
    artifactDir: roots.planDirPosix,
    file: { path: posix },
    artifactId: artifactIdOf({ path: posix }),
    text,
  };
}

async function mergePlanTextAt(runner, cwd, commit, file) {
  const context = makeSystemContext({ runner, strictCommitReads: true });
  const reader = commitReader(context, cwd, commit);
  try {
    const result = await readCommitText(reader, file, MAX_PLAN_BYTES);
    if (result.status === 'absent') return null;
    if (result.status === 'ok') return result.text;
  } catch {
    fail('FORGE_READ_FAILED', 'the pinned plan could not be read');
  }
  fail('FORGE_READ_FAILED', 'the pinned plan is unsafe or incomplete');
}

function mergePlanDigestReader(gitCtx, cwd, planPath, kind, fetchHead) {
  let fetched;
  const cache = new Map();
  return async (commit) => {
    if (!cache.has(commit)) {
      const read = async () => {
        const typeOf = () =>
          runGit(gitCtx, cwd, ['cat-file', '-t', commit], {
            timeoutMs: GIT_TIMEOUT_MS,
          });
        let type = await typeOf();
        if (type?.status === 1 || type?.status === 128) {
          fetched ??= fetchHead();
          await fetched;
          type = await typeOf();
        }
        if (type?.error || type?.status !== 0 || String(type.stdout).trim() !== 'commit') {
          fail('FORGE_READ_FAILED', 'the approval commit is unreadable');
        }
        const text = await mergePlanTextAt(gitCtx.runner, cwd, commit, planPath);
        if (text === null) return null;
        const view = approvalViewFromText(text, { kind });
        return view.offer === 'ready' ? view.digest : null;
      };
      cache.set(commit, read());
    }
    return cache.get(commit);
  };
}

// The receipt and forge decisions combined in the candidate precedence of `decideForgeEvidence`:
// approved, then stale, then blocked, then invalid; of two absent decisions the one naming a reason,
// the forge's first.
export function mergeDecisions(receiptDecision, forgeDecision) {
  for (const state of OUTCOME_ORDER) {
    if (receiptDecision.state === state) return receiptDecision;
    if (forgeDecision.state === state) return forgeDecision;
  }
  // Both absent: a named reason (a withdrawal, an unavailable receipt) is kept.
  return forgeDecision.blocker === undefined && receiptDecision.blocker !== undefined
    ? receiptDecision
    : forgeDecision;
}

async function forgeDecision(input, artifact, identity, view, runner, mergeEvidence) {
  const base = {
    kind: input.kind,
    repository: identity,
    artifactId: artifact.artifactId,
    digest: view.digest,
  };
  const blocked = (blocker) => ({
    decision: { ...base, state: 'blocked', source: null, blocker },
    diagnostics: [],
  });
  const number = requirePullRequest(input.pullRequest);
  const gitCtx = gitContext(runner);
  const remote = requireRemote(input.remote);
  const mergePlanPath = mergeEvidence?.planPath;
  // The tracker reads the same remote the identity came from, not whatever `origin` is.
  let remoteUrl;
  try {
    remoteUrl =
      mergeEvidence?.remoteUrl ??
      (await gitText(gitCtx, artifact.cwdReal, ['remote', 'get-url', remote]));
  } catch {
    return blocked('forge-read-failed');
  }
  const envelope = await executeTrackerOperation(
    'pr-approval-evidence-read',
    { cwd: artifact.cwdReal, number, remote: remoteUrl },
    { runner, strictApprovalEvidence: mergePlanPath !== undefined },
  );
  if (envelope?.ok !== true) {
    // The provider's refusal of the evidence read itself is unsupported, an exceeded page or author
    // bound is its own blocker, and every other failure, a rate limit included, is a read failure.
    const error = envelope?.error;
    if (error?.details?.reason === 'evidence-bound-exceeded') {
      return blocked('forge-evidence-bound-exceeded');
    }
    const unsupported =
      error?.code === 'UNSUPPORTED_CAPABILITY' &&
      error?.details?.capability === 'prApprovalEvidenceRead';
    return blocked(unsupported ? 'forge-approval-unsupported' : 'forge-read-failed');
  }
  const evidence = envelope.data.result;
  const receiptHead = mergeEvidence?.receiptHead;
  // A delivery PR made from a local plan can omit the marker. In that case the checked head and
  // its newly archived plan supply the binding. Published-plan approval still requires its marker.
  const markerMatches = (pr) =>
    pr?.planPrMarkerError == null &&
    (pr?.planPrMarker === mergePlanPath || (receiptHead !== undefined && pr?.planPrMarker == null));
  if (
    mergePlanPath !== undefined &&
    (evidence.pullRequest?.sameRepository !== true ||
      evidence.pullRequest?.number !== number ||
      !markerMatches(evidence.pullRequest))
  ) {
    return blocked('pull-request-identity-unproven');
  }
  if (receiptHead !== undefined) {
    const repository =
      `${evidence.repository?.host}/${evidence.repository?.owner}/${evidence.repository?.repository}`.toLowerCase();
    if (repository !== identity || evidence.provider !== 'github') {
      return blocked('pull-request-identity-unproven');
    }
    if (evidence.trusted !== true) {
      return blocked(
        evidence.reason === 'author-permission-unavailable'
          ? 'pull-request-trust-unavailable'
          : 'pull-request-untrusted',
      );
    }
    if (evidence.commitsComplete !== true) return blocked('forge-evidence-incomplete');
    // Membership in the paged commit list alone cannot distinguish the PR head from an ancestor.
    const current = await executeTrackerOperation(
      'pr-read',
      { cwd: artifact.cwdReal, number, remote: remoteUrl, deliveryIdentity: true },
      { runner },
    );
    if (!current.ok) return blocked('forge-read-failed');
    const pr = current.data.result;
    if (
      pr?.number !== number ||
      pr?.state !== 'open' ||
      pr?.sameRepository !== true ||
      !markerMatches(pr) ||
      pr?.base !== mergeEvidence.receiptTarget ||
      pr?.deliveryIdentity?.baseRepository?.toLowerCase() !==
        identity.slice(identity.indexOf('/') + 1) ||
      pr?.deliveryIdentity?.headSha !== receiptHead ||
      !evidence.commits.includes(receiptHead)
    ) {
      return blocked('pull-request-identity-unproven');
    }
    return { decision: { ...base, state: 'absent', source: null }, diagnostics: [], evidence };
  }
  const fetchHead = async () => {
    const fetched = await runGit(
      gitCtx,
      artifact.cwdReal,
      [
        'fetch',
        '--quiet',
        '--no-tags',
        '--no-write-fetch-head',
        '--no-recurse-submodules',
        ...(mergePlanPath === undefined
          ? []
          : ['--refmap=', '--no-auto-maintenance', '--no-write-commit-graph', '--']),
        mergeEvidence?.remoteUrl ?? remote,
        `refs/pull/${number}/head`,
      ],
      { timeoutMs: FETCH_TIMEOUT_MS, processGroup: true },
    );
    if (fetched?.error || fetched?.status !== 0) fail('FORGE_READ_FAILED', 'git fetch failed');
  };
  const marker = evidence.pullRequest?.planPrMarker;
  const outcome = await decideForgeEvidence(evidence, {
    kind: input.kind,
    repository: identity,
    artifactId: artifact.artifactId,
    artifactDir: artifact.artifactDir,
    digest: view.digest,
    planDigestAt:
      mergePlanPath !== undefined
        ? mergePlanDigestReader(gitCtx, artifact.cwdReal, mergePlanPath, input.kind, fetchHead)
        : typeof marker === 'string'
          ? planDigestReader(gitCtx, artifact.cwdReal, marker, input.kind, fetchHead)
          : async () => null,
  });
  return { ...outcome, evidence };
}

// The withdrawals on the pull request naming `digest` and not older than `since` (all with null), by
// a human with current write permission on GitHub or by the runner's own login on Forgejo:
// `{ withdrawals, blocker }`. `blocker` is null unless the author class or permission of such a
// withdrawal, or the runner's login, cannot be established. With `listUnattributed`, one whose author
// GitHub states as deleted (no login, class `not-human`) is listed with `author: null` instead: nobody
// can ever establish that author.
function countedWithdrawals(evidence, digest, since, { listUnattributed = false } = {}) {
  const relevant = evidence.comments.filter(
    (entry) =>
      entry.command.action === 'withdraw' &&
      entry.command.digest === digest &&
      notOlder(contentTime(entry), since),
  );
  const withdrawals = [];
  const count = (entry) =>
    withdrawals.push({ author: entry.author.login, time: contentTime(entry) });
  let blocker = null;
  for (const entry of relevant) {
    if (evidence.provider === 'forgejo') {
      if (evidence.viewer === null) blocker ??= 'forge-evidence-missing';
      else if (sameLogin(entry.author?.login, evidence.viewer.login)) count(entry);
      continue;
    }
    const author = entry.author ?? {};
    if (listUnattributed && typeof author.login !== 'string' && author.authorType === 'not-human') {
      withdrawals.push({ author: null, time: contentTime(entry) });
    } else if (typeof author.login !== 'string' || author.authorType === 'unknown') {
      blocker ??= 'forge-evidence-missing';
    } else if (author.authorType === 'human') {
      if (entry.authorWriteAccess === true) count(entry);
      if (entry.authorWriteAccess === null) blocker ??= 'approver-permission-unavailable';
    }
  }
  return { withdrawals, blocker };
}

// What the withdrawals on the pull request do to an approved receipt: `withdrawn` for a counted one
// not older than the receipt; a blocker when one cannot be judged; otherwise null.
function receiptWithdrawal(evidence, digest, receiptTime) {
  const { withdrawals, blocker } = countedWithdrawals(evidence, digest, receiptTime);
  if (withdrawals.length > 0) return 'withdrawn';
  if (blocker !== null) return blocker;
  // A comment that may have been edited away from a withdrawal since the receipt: one by a possible
  // withdrawer (any account not stated as a bot or other non-human on GitHub, the runner's login
  // on Forgejo; a stated non-human never withdraws, as the check above ignores its commands)
  // whose content is not older than the receipt cannot be shown to be no withdrawal.
  const unverifiable = (evidence.editedComments ?? []).some((entry) => {
    if (!notOlder(contentTime(entry), receiptTime)) return false;
    if (evidence.provider === 'forgejo') {
      return evidence.viewer === null || sameLogin(entry.author?.login, evidence.viewer.login);
    }
    const authorType = entry.author?.authorType;
    return authorType !== 'not-human' && authorType !== 'bot';
  });
  return unverifiable ? 'approval-withdrawal-unverifiable' : null;
}

// Forge decisions that show the pull request is not this artifact's trusted plan pull request, or
// cannot show that it is: a receipt never approves beside them.
const FOREIGN_PULL_REQUEST = Object.freeze([
  'pull-request-not-plan',
  'repository-mismatch',
  'pull-request-untrusted',
  'pull-request-trust-unavailable',
]);

// ---------------------------------------------------------------------------------------------
// Operations

async function viewOperation(input, deps) {
  closedSchema('view', input);
  const kind = requireKind(input.kind);
  const hiddenMode = optionalBoolean(input.hiddenMode, 'hiddenMode');
  const artifact = readApprovalArtifact(input, deps.fs);
  const repository = await repositoryIdentity(gitContext(deps.runner), artifact.cwdReal, {
    kind,
    hiddenMode,
    remote: requireRemote(input.remote),
  });
  // The requirement-delta offer precheck fetches the plan's base branch here. Receipt guards
  // compare the final pin with the advertised tip without fetching.
  const payload = kind === 'plan' ? normativePayloadFromText(artifact.text).payload : undefined;
  const view = await runPreOfferChecks(viewForArtifact(artifact, kind), {
    kind,
    payload,
    text: artifact.text,
    cwd: artifact.cwdReal,
    runner: deps.runner,
    precheck: deps.precheckDeltas,
    artifact: {
      artifactDir: artifact.artifactDir,
      file: artifact.file?.path,
      bytesHash: artifact.bytesHash,
    },
    deliveredFollowUp: deps.deliveredFollowUp,
  });
  const trackOffer = optionalBoolean(input.trackOffer, 'trackOffer') && kind === 'plan';
  const offerCheckpoint =
    trackOffer && view.offer === 'ready' ? await trackPlanOffer(input, deps, artifact, view) : null;
  // Delta names, capabilities, subjects and paths are quoted plan and spec data.
  const quoted =
    view.requirementDeltas !== undefined ||
    view.deltaFailures !== undefined ||
    view.preOffer.length > 0;
  return {
    ...(quoted ? { preamble: [...DELTA_DATA_PREAMBLE] } : {}),
    kind,
    repository,
    artifactId: artifact.artifactId,
    serializationVersion: serializationVersionOf(kind),
    digestPrefix: view.digest === null ? null : digestPrefix(view.digest),
    ...view,
    ...(offerCheckpoint === null ? {} : { offerCheckpoint }),
  };
}

async function resolvedOfferBase(input, deps, artifact, header) {
  if (input.hiddenMode === true || header.error) return null;
  const result = await mechanics(
    'base-branch-resolve',
    {
      cwd: artifact.cwdReal,
      configured: input.configuredBase ?? null,
      planBaseBranch: header.baseBranch,
    },
    { runner: deps.runner },
  );
  if (!result.ok) return null;
  const { remote, branch, localBranch } = result.data;
  return branch || localBranch ? { remote: remote ?? null, branch: branch ?? localBranch } : null;
}

async function trackPlanOffer(input, deps, artifact, view) {
  const header = readBaseBranchHeader(artifact.text);
  return {
    bytesHash: artifact.bytesHash,
    baseBranch: header.baseBranch,
    resolvedBase: await resolvedOfferBase(input, deps, artifact, header),
    targetOid: view.preOffer.find((entry) => entry.check === 'requirement-deltas')?.oid ?? null,
  };
}

function staleOffer(reason) {
  fail('OFFER_STALE', 'the approval offer changed; reopen the plan review to retry', { reason });
}

function assertOfferBytes(input, fs) {
  if (readArtifact(input, fs).bytesHash !== input.offerCheckpoint.bytesHash) {
    staleOffer('artifact-or-base-changed');
  }
}

// Check the final view's ephemeral preconditions. Neither the checkpoint nor advisory evidence
// is persisted. Re-read bytes after remote I/O so an artifact edit during the guard is caught.
async function guardOffer(input, deps, artifact) {
  const checkpoint = input.offerCheckpoint;
  if (
    input.kind !== 'plan' ||
    !checkpoint ||
    typeof checkpoint.bytesHash !== 'string' ||
    !DIGEST.test(checkpoint.bytesHash) ||
    (checkpoint.targetOid !== null && !COMMIT.test(checkpoint.targetOid))
  )
    fail('INVALID_INPUT', 'offerCheckpoint must come from the final plan view');
  const header = readBaseBranchHeader(artifact.text);
  if (
    artifact.bytesHash !== checkpoint.bytesHash ||
    header.error ||
    header.baseBranch !== checkpoint.baseBranch
  ) {
    staleOffer('artifact-or-base-changed');
  }
  const resolved = await resolvedOfferBase(input, deps, artifact, header);
  if (
    resolved?.remote !== checkpoint.resolvedBase?.remote ||
    resolved?.branch !== checkpoint.resolvedBase?.branch
  )
    staleOffer('delivery-base-changed');
  const advisory = input.advisoryTarget;
  if (
    advisory != null &&
    (!COMMIT.test(advisory.oid) ||
      !isSafeBaseRef(advisory.base) ||
      !REMOTE_NAME.test(advisory.remote))
  ) {
    fail('INVALID_INPUT', 'advisoryTarget must name a pinned remote branch');
  }
  if (advisory && checkpoint.targetOid !== null && advisory.oid !== checkpoint.targetOid)
    staleOffer('advisory-target-mismatch');
  const oid = checkpoint.targetOid ?? advisory?.oid;
  if (oid) {
    if (input.hiddenMode === true) staleOffer('target-inapplicable');
    const { remote, branch } = resolved ?? {};
    if (
      typeof remote !== 'string' ||
      !REMOTE_NAME.test(remote) ||
      !isSafeBaseRef(branch) ||
      (advisory && (advisory.remote !== remote || advisory.base !== branch)) ||
      (checkpoint.targetOid !== null && `${remote}/${branch}` !== checkpoint.baseBranch)
    )
      staleOffer('delivery-base-changed');
    const ref = `refs/heads/${branch}`;
    const current = await runGit(
      gitContext(deps.runner),
      artifact.cwdReal,
      ['ls-remote', '--exit-code', '--refs', '--', remote, ref],
      {
        timeoutMs: GIT_TIMEOUT_MS,
        processGroup: true,
      },
    );
    if (
      current?.error ||
      current?.status !== 0 ||
      String(current.stdout).trimEnd() !== `${oid}\t${ref}`
    ) {
      staleOffer('target-changed-or-unavailable');
    }
  }
  assertOfferBytes(input, deps.fs);
}

async function offerCheckOperation(input, deps) {
  closedSchema('offer-check', input);
  const kind = requireKind(input.kind);
  if (kind === 'migration') optionalBoolean(input.hiddenMode, 'hiddenMode');
  const artifact = readApprovalArtifact(input, deps.fs);
  const view = viewForArtifact(artifact, kind);
  if (view.offer !== 'ready' || view.digest !== input.confirmedDigest) {
    fail('OFFER_STALE', 'the approval view changed; reopen the plan review to retry');
  }
  if (kind !== 'migration') await guardOffer(input, deps, artifact);
  return { current: true };
}

async function receiptWriteOperation(input, deps) {
  closedSchema('receipt-write', input);
  const kind = requireKind(input.kind);
  // Checked before anything is read: an unattended or delegated call never reaches the artifact,
  // the repository or runtime state, whatever else it supplies.
  if (input.runState !== 'interactive' || input.invocation !== 'top-level') {
    fail('RECEIPT_WRITE_FORBIDDEN', 'only a top-level interactive confirmation writes a receipt', {
      reason: 'receipt-write-forbidden',
      runState: typeof input.runState === 'string' ? input.runState : null,
      invocation: typeof input.invocation === 'string' ? input.invocation : null,
    });
  }
  if (typeof input.confirmedDigest !== 'string' || !DIGEST.test(input.confirmedDigest)) {
    fail('INVALID_INPUT', 'confirmedDigest must be a full lower-case SHA-256 digest', {
      field: 'confirmedDigest',
    });
  }
  const hiddenMode = optionalBoolean(input.hiddenMode, 'hiddenMode');
  const artifact = readApprovalArtifact(input, deps.fs);
  const view = viewForArtifact(artifact, kind);
  if (view.offer !== 'ready') {
    fail('APPROVAL_NOT_OFFERABLE', 'approval cannot be offered for this view', {
      blocker: view.blocker,
    });
  }
  if (view.digest !== input.confirmedDigest) {
    fail('DIGEST_MISMATCH', 'the confirmed digest is not the current view digest', {
      digestPrefix: digestPrefix(view.digest),
    });
  }
  const repository = await repositoryIdentity(gitContext(deps.runner), artifact.cwdReal, {
    kind,
    hiddenMode,
    remote: requireRemote(input.remote),
  });
  const context = await runtimeContext(input, deps.runner);
  const receipt = {
    kind,
    repository,
    artifactId: artifact.artifactId,
    digest: view.digest,
    serializationVersion: serializationVersionOf(kind),
    time: new Date(deps.now()).toISOString(),
    source: RECEIPT_SOURCE,
  };
  const target = receiptPath(context, kind, artifact.artifactId);
  try {
    await ensureGuardedDirectory(context, path.join(context.cwd, RUNTIME_STATE_DIR));
    await ensureGuardedDirectory(context, path.dirname(target));
    await atomicWrite(
      context,
      target,
      `${JSON.stringify(receipt, null, 2)}\n`,
      input.offerCheckpoint !== undefined
        ? { beforeRename: () => guardOffer(input, deps, artifact) }
        : undefined,
    );
  } catch (error) {
    if (error instanceof RuntimeStateError) fail(error.code, error.message);
    throw error;
  }
  return {
    written: true,
    receipt: path.posix.join(RUNTIME_STATE_DIR, RECEIPT_DIR, path.basename(target)),
    ...receipt,
    ...(kind === 'migration' ? { receiptSnapshot: receipt } : {}),
    digestPrefix: digestPrefix(view.digest),
  };
}

async function verifyOperation(input, deps) {
  closedSchema('verify', input);
  const kind = requireKind(input.kind);
  const hiddenMode = optionalBoolean(input.hiddenMode, 'hiddenMode');
  if (hiddenMode && input.pullRequest !== undefined) {
    fail('INVALID_INPUT', 'hidden mode admits only the interactive receipt', {
      field: 'pullRequest',
    });
  }
  // A concept has no pull-request marker and no forge confirmation: only its local receipt counts.
  if (kind === 'concept' && input.pullRequest !== undefined) {
    fail('INVALID_INPUT', 'a concept admits only the interactive receipt', {
      field: 'pullRequest',
    });
  }
  if (input.commit !== undefined) {
    // Hidden mode defers archival and keeps the plan in the main checkout, so it never reads one.
    if (hiddenMode) {
      fail('INVALID_INPUT', 'hidden mode reads the working tree, never a commit', {
        field: 'commit',
      });
    }
    if (typeof input.commit !== 'string' || !COMMIT.test(input.commit)) {
      fail('INVALID_INPUT', 'commit must be a full lower-case object ID', { field: 'commit' });
    }
  }
  if (input.pullRequest !== undefined) requirePullRequest(input.pullRequest);
  const includeReceiptSnapshot = optionalBoolean(
    input.includeReceiptSnapshot,
    'includeReceiptSnapshot',
  );
  const artifact =
    input.commit === undefined
      ? readApprovalArtifact(input, deps.fs)
      : await readArtifactAtCommit(input, input.commit, deps);
  // A run approval compares the file digest alone, so a changed file is `stale` whatever became of
  // its view, status or packages.
  const view =
    kind === 'run-concept'
      ? { digest: approvalDigest({ kind, contentSha256: artifact.bytesHash }) }
      : viewForArtifact(artifact, kind);
  const repository = await repositoryIdentity(gitContext(deps.runner), artifact.cwdReal, {
    kind,
    hiddenMode,
    remote: requireRemote(input.remote),
    remoteUrl: deps.mergeEvidence?.remoteUrl,
  });
  const identity = { kind, repository, artifactId: artifact.artifactId, digest: view.digest };
  // The commit the view digest was read at, echoed so a gate binds its push to the verified head.
  const viewSource = input.commit === undefined ? {} : { commit: input.commit };
  // A view that cannot be approved cannot be verified either: no evidence is read for it.
  if (view.digest === null || view.blocker === 'approval-view-over-budget') {
    const decision = { ...identity, state: 'blocked', source: null, blocker: view.blocker };
    return {
      ...decision,
      line: intentApprovalLine(decision),
      serializationVersion: SERIALIZATION_VERSION,
      ...viewSource,
      diagnostics: [],
    };
  }
  // A runtime root that cannot be resolved (a linked worktree without `runtimeRoot`) leaves the
  // receipt unavailable; the forge evidence is still read.
  // `forgeOnly` (module callers only, never an input) leaves the receipt out altogether: the issue
  // mirror must compute the same state on every machine.
  let stored = null;
  // A squash check of a delivery order supplies the plan's entry of the final confirmation instead
  // of the stored receipt (module callers only). Every check of the pull request stays the same.
  const confirmation = deps.mergeEvidence?.confirmation;
  try {
    if (confirmation !== undefined) stored = { time: confirmation.time };
    else if (!deps.forgeOnly) {
      const context = await runtimeContext(input, deps.runner);
      stored = await readReceipt(context, kind, artifact.artifactId, deps.fsPromises);
    }
  } catch (error) {
    if (!(error instanceof PlanApprovalError) || error.code !== 'UNSAFE_TARGET') throw error;
    stored = 'unavailable';
  }
  let receiptDecision =
    confirmation !== undefined
      ? confirmationDecision(confirmation, identity)
      : stored === 'unavailable'
        ? { ...identity, state: 'absent', source: null, blocker: 'receipt-unavailable' }
        : stored === undefined
          ? { ...identity, state: 'invalid', source: 'receipt', blocker: 'receipt-malformed' }
          : decideReceipt(stored, identity);
  let decision = receiptDecision;
  let withdrawals;
  let diagnostics = [
    {
      source: confirmation === undefined ? 'receipt' : FINAL_CONFIRMATION_SOURCE,
      state: receiptDecision.state,
    },
  ];
  if (input.pullRequest !== undefined) {
    // The receipt is this machine's own evidence and never stands in for an unread forge: with a
    // pull request the forge is always read, a withdrawal there revokes an approved receipt, and a
    // forge failure never yields approval. Hidden mode never reaches here.
    const forge = await forgeDecision(
      input,
      artifact,
      repository,
      view,
      deps.runner,
      deps.mergeEvidence,
    );
    diagnostics = [...diagnostics, ...forge.diagnostics];
    if (receiptDecision.state === 'approved') {
      const withdrawal =
        forge.evidence === undefined
          ? null
          : receiptWithdrawal(forge.evidence, view.digest, stored.time);
      if (forge.evidence === undefined || FOREIGN_PULL_REQUEST.includes(forge.decision.blocker)) {
        receiptDecision = forge.decision;
      } else if (withdrawal === 'withdrawn') {
        receiptDecision = {
          ...identity,
          state: 'absent',
          source: null,
          blocker: 'approval-withdrawn',
        };
      } else if (withdrawal !== null) {
        receiptDecision = { ...identity, state: 'blocked', source: null, blocker: withdrawal };
      }
    }
    // The offer of a new confirmation names every withdrawal of this digest, however old, one by a
    // deleted account as unattributed; any other that cannot be judged blocks it.
    if (confirmation?.listWithdrawals === true && forge.evidence !== undefined) {
      const counted = countedWithdrawals(forge.evidence, view.digest, null, {
        listUnattributed: true,
      });
      if (counted.blocker === null) withdrawals = counted.withdrawals;
      else {
        receiptDecision = { ...identity, state: 'blocked', source: null, blocker: counted.blocker };
      }
    }
    decision =
      deps.mergeEvidence?.receiptHead === undefined
        ? mergeDecisions(receiptDecision, forge.decision)
        : forge.evidence === undefined
          ? forge.decision
          : receiptDecision;
  }
  return {
    ...decision,
    line: decisionLine(decision),
    serializationVersion: serializationVersionOf(kind),
    ...viewSource,
    ...((includeReceiptSnapshot || deps.receiptSnapshot) &&
    decision.state === 'approved' &&
    decision.source === 'receipt'
      ? { receiptSnapshot: stored }
      : {}),
    ...(withdrawals === undefined ? {} : { withdrawals }),
    diagnostics,
  };
}

const HANDLERS = Object.freeze({
  view: viewOperation,
  'offer-check': offerCheckOperation,
  'receipt-write': receiptWriteOperation,
  verify: verifyOperation,
});

export async function executeOperation(operation, input = {}, deps = {}) {
  try {
    if (!PLAN_APPROVAL_OPERATIONS.includes(operation)) {
      fail('INVALID_INPUT', `unknown operation: ${operation}`);
    }
    if (typeof deps.runner !== 'function') {
      fail('INVALID_INPUT', 'plan-approval requires a process runner');
    }
    const data = await HANDLERS[operation](input, {
      runner: deps.runner,
      fs: deps.fs ?? nodeFs,
      fsPromises: deps.fsPromises ?? fsPromises,
      now: deps.now ?? (() => Date.now()),
      precheckDeltas: deps.precheckDeltas,
      deliveredFollowUp: deps.deliveredFollowUp,
      forgeOnly: deps.forgeOnly === true,
      // Module callers only: the receipt that decided, which a plan's input never asks for.
      receiptSnapshot: deps.receiptSnapshot === true,
      mergeEvidence: deps.mergeEvidence,
    });
    return { ok: true, operation, data };
  } catch (error) {
    return errorEnvelope(operation, error);
  }
}

export function resolveMergeApprovalRemote(input, { runner }) {
  return gitText(
    gitContext(runner),
    input.cwd,
    ['remote', 'get-url', requireRemote(input.remote)],
    { timeoutMs: GIT_TIMEOUT_MS },
  );
}

// Squash qualification requires a receipt and uses the named delivery PR to check its scope
// and withdrawals. A review or approval comment cannot substitute for the receipt. With
// `confirmation`, the plan's entry of a final confirmation, that entry takes the receipt's place and
// the stored receipt is not read; its `listWithdrawals` adds every counted withdrawal of the digest,
// and those of deleted accounts with `author: null`, as `withdrawals`, for the offer of a new
// confirmation.
export async function verifySquashPlanReceipt(
  input,
  { planPath, digest, remoteUrl, target, confirmation },
  deps,
) {
  const expectedSource = confirmation === undefined ? 'receipt' : FINAL_CONFIRMATION_SOURCE;
  const result = await executeOperation('verify', input, {
    ...deps,
    forgeOnly: false,
    mergeEvidence: {
      planPath,
      remoteUrl,
      receiptHead: input.commit,
      receiptTarget: target,
      ...(confirmation === undefined ? {} : { confirmation }),
    },
  });
  if (!result.ok) return { approved: false, blocker: 'plan-approval-read-failed' };
  const data = result.data;
  if (data.state === 'approved' && data.source === expectedSource) {
    if (data.digest !== digest || data.commit !== input.commit) {
      return { approved: false, blocker: 'approval-digest-mismatch' };
    }
    return { approved: true, source: data.source, pullRequest: input.pullRequest };
  }
  return {
    approved: false,
    ...(data.withdrawals === undefined ? {} : { withdrawals: data.withdrawals }),
    blocker:
      data.blocker ??
      (confirmation === undefined
        ? data.state === 'stale'
          ? 'receipt-stale'
          : 'receipt-required'
        : data.state === 'stale'
          ? 'confirmation-stale'
          : 'confirmation-required'),
  };
}

// A person's receipt for exactly one plan, read offline from the runtime state of this machine:
// `{ state: 'approved', repository, digest, time }`, else `{ state, blocker }` with the receipt's own
// state and `receipt-required`, `receipt-stale` or the blocker of the read. `input` is that of `verify`
// without a pull request; without a `commit` the plan is read from the checkout `cwd`. `digest` is the
// view the caller judges, when it already read one.
export async function readPersonReceipt(input, { digest, remoteUrl } = {}, deps) {
  const reply = await executeOperation(
    'verify',
    { ...input, kind: 'plan' },
    {
      ...deps,
      receiptSnapshot: true,
      ...(remoteUrl === undefined ? {} : { mergeEvidence: { remoteUrl } }),
    },
  );
  if (!reply.ok) return { state: 'blocked', blocker: 'plan-approval-read-failed' };
  const { state, source, blocker, repository, digest: approved, receiptSnapshot } = reply.data;
  if (state !== 'approved' || source !== 'receipt') {
    return {
      state,
      blocker: blocker ?? (state === 'stale' ? 'receipt-stale' : 'receipt-required'),
    };
  }
  if (digest !== undefined && digest !== approved) {
    return { state: 'stale', blocker: 'approval-digest-mismatch' };
  }
  return { state, repository, digest: approved, time: receiptSnapshot.time };
}

// Whether one of the `withdrawals` a confirmation view lists revokes a receipt of that time. One
// without an author is shown, but nobody can establish who objected.
export function receiptRevokedBy(withdrawals, time) {
  return withdrawals.some((entry) => entry.author !== null && notOlder(entry.time, time));
}

// The withdrawals on one pull request for plans of a candidate that may not be pushed yet, on GitHub
// and Gitea: `{ blocker, detail }` when the forge cannot be read or answers for another pull request,
// else `{ blocker: null, revocation }`. It asks for no plan marker and no particular head: the caller
// takes the number from its run record and proves that the pull request's head is inside the candidate.
// `revocation({ digest, time })` judges one receipt by the author rules of `verify`: null, `withdrawn`,
// `approval-withdrawal-unverifiable` for a comment that may have been edited away from a withdrawal, or
// `forge-read-failed` when an author or a permission is not known.
export async function readPlanWithdrawals({ cwd, pullRequest, repository, remoteUrl }, { runner }) {
  const envelope = await executeTrackerOperation(
    'pr-approval-evidence-read',
    { cwd, number: requirePullRequest(pullRequest), remote: remoteUrl },
    { runner, strictApprovalEvidence: true },
  );
  if (envelope?.ok !== true) {
    const { code, details } = envelope?.error ?? {};
    return { blocker: 'forge-read-failed', detail: details?.reason ?? code ?? 'unreadable' };
  }
  const evidence = envelope.data.result;
  const { host, owner, repository: name } = evidence.repository ?? {};
  if (
    `${host}/${owner}/${name}`.toLowerCase() !== repository ||
    evidence.pullRequest?.number !== pullRequest ||
    evidence.pullRequest.sameRepository !== true
  ) {
    return { blocker: 'pull-request-identity-unproven', detail: 'other-pull-request' };
  }
  const revocation = ({ digest, time }) => {
    const reason = receiptWithdrawal(evidence, digest, time);
    if (reason === null || reason === 'withdrawn') return reason;
    const unknownViewer = evidence.provider === 'forgejo' && evidence.viewer === null;
    return reason === 'approval-withdrawal-unverifiable' && !unknownViewer
      ? reason
      : 'forge-read-failed';
  };
  return { blocker: null, revocation };
}

// Verify the exact archived view, first against an offline receipt on the local route, then
// against each matching PR independently. A read that could hide a second approval blocks.
export async function verifyMergePlanApproval(input, { route, planPath, digest }, deps) {
  const runner = (call) => deps.runner({ ...call, timeoutMs: call.timeoutMs ?? GIT_TIMEOUT_MS });
  let remoteUrl;
  try {
    remoteUrl = await (deps.resolveRemoteUrl?.() ?? resolveMergeApprovalRemote(input, { runner }));
  } catch {
    return { approved: false, blocker: 'plan-marker-lookup-failed' };
  }
  const options = { ...deps, runner, forgeOnly: true, mergeEvidence: { planPath, remoteUrl } };
  const verify = (fields, extra = {}) =>
    executeOperation(
      'verify',
      { ...input, ...fields },
      {
        ...options,
        ...extra,
      },
    );
  const exact = (data) => data?.digest === digest && data.commit === input.commit;
  if (route === 'local') {
    const receipt = await verify({}, { forgeOnly: false });
    if (
      exact(receipt.data) &&
      receipt.data.state === 'approved' &&
      receipt.data.source === 'receipt'
    ) {
      return { approved: true, source: 'receipt' };
    }
  }
  const lookup = await listPlanApprovalPullRequests(
    { cwd: input.cwd, remote: remoteUrl, planPath },
    { runner },
  );
  if (!lookup.ok) return { approved: false, blocker: 'plan-marker-lookup-failed' };
  let match = null;
  for (const { number } of lookup.data.result) {
    const reply = await verify({ pullRequest: number });
    const data = reply.data;
    if (
      !exact(data) ||
      data.state === 'blocked' ||
      data.blocker === 'pull-request-identity-unproven' ||
      FOREIGN_PULL_REQUEST.includes(data.blocker)
    ) {
      return { approved: false, blocker: data?.blocker ?? 'plan-approval-read-failed' };
    }
    if (data.state === 'approved' && ['native-review', 'approval-comment'].includes(data.source)) {
      if (match !== null) return { approved: false, blocker: 'plan-approval-ambiguous' };
      match = { approved: true, source: data.source, pullRequest: number };
    } else if (data.diagnostics.some((entry) => entry.state === 'blocked')) {
      return { approved: false, blocker: 'plan-approval-read-failed' };
    }
  }
  return match ?? { approved: false, blocker: 'plan-approval-missing' };
}

export function errorEnvelope(operation, error) {
  const normalized =
    error instanceof PlanApprovalError
      ? error
      : new PlanApprovalError('INTERNAL', error?.message ?? 'unexpected plan-approval failure');
  return {
    ok: false,
    operation: PLAN_APPROVAL_OPERATIONS.includes(operation) ? operation : null,
    error: {
      code: normalized.code,
      message: normalized.message,
      ...(Object.keys(normalized.details ?? {}).length > 0 ? { details: normalized.details } : {}),
    },
  };
}

export function exitCodeFor(envelope) {
  if (envelope.ok) return 0;
  return EXIT_CODES[envelope.error.code] ?? 1;
}
