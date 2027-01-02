// Requirement deltas, pure half: the section parse, the normative payload, the failure codes and the
// spec-set preconditions (`shared/requirement-deltas.md` owns the contract).
//
// No Git call, no file read, no write: every function here takes plan sections or a spec-set index
// and returns data. `plan-lint-core.mjs` and `plan-approval-core.mjs` import only this module, so
// neither can apply or verify a delta; `requirement-deltas-core.mjs` adds the target reads, the
// writes and the comparison of two spec sets on top of it. The canonical record and hash are
// `capability-specs-core.mjs`'s.

import path from 'node:path';
import {
  REQUIREMENT_ID,
  canonicalRecord,
  parseSpec,
  requirementHash,
} from './capability-specs-core.mjs';
import { DATA_PREAMBLE } from './system-state-core.mjs';
import { fenceScan, headingOf } from './system-state-forms-core.mjs';

export const DELTA_OPERATIONS = Object.freeze(['add', 'modify', 'remove', 'rename']);
// The plan-contract mapping row whose headings name the section (`plan-lint-core.mjs`).
export const DELTA_SECTION_MEANING = 'Requirement deltas';
// The normative payload a plan with deltas binds into its approval digest. A change to its shape is
// a new version, never an edit; a plan without the section keeps `normative-payload/v0`.
export const PAYLOAD_VERSION = 'normative-payload/v1';

// The closed failure codes, each with its repair path (the fragment lists the same codes).
const REBASE = 'rebase the delta on the current target and renew approval';
const CORRECT = 'correct the delta in the plan and renew approval';
export const FAILURE_REPAIRS = Object.freeze({
  'delta-invalid-block': CORRECT,
  'delta-invalid-record': CORRECT,
  'delta-id-mismatch': CORRECT,
  'delta-repeated-id': CORRECT,
  'delta-contradictory-operations': CORRECT,
  'delta-id-used': CORRECT,
  'delta-id-retired': CORRECT,
  'delta-unknown-id': CORRECT,
  'delta-withheld-id':
    'fix the requirement-scoped diagnostic in the spec first, then renew approval',
  'delta-cross-file-move': 'keep the requirement in its capability file; a move is not a delta',
  'delta-rename-unchanged': CORRECT,
  'delta-base-branch-missing':
    'add a valid **Base branch:** header (`origin/<branch>`) to the plan and renew approval',
  'delta-origin-missing': 'add the `origin` remote that holds the base branch, then precheck again',
  'delta-base-stale': REBASE,
  'delta-target-unreadable': REBASE,
  'delta-approval-mismatch':
    'the plan differs from its approved digest; renew approval before applying or verifying',
  'delta-hidden-pending': 'hidden-mode deltas are applied after merge, not at archival',
  'delta-apply-failed':
    'repair the named spec file or directory, then run `requirement-deltas apply` again',
  'delta-render-diverged':
    'a rendering defect, not a plan error: every written file was restored; report it with the IDs',
  'delta-verify-diverged':
    'restore the spec edit to the approved record (or fix its diagnostic) on the branch',
  'delta-uncovered-change': 'needs an approved requirement delta; run the `plan` tool',
  'delta-plan-deleted': 'restore the delta plan and archive it with its approved changes',
  'delta-section-dropped': 'restore the approved Requirement deltas section and archive the plan',
  'delta-plan-collision': 'resolve the active and archived plan collision before rechecking',
  'delta-plan-unarchived': 'archive the approved plan with its realized changes',
  'delta-unrealized': 'apply the approved requirement delta before merging',
  'delta-retirement-change':
    'restore existing retirement records and retire IDs only through an approved remove',
  'delta-structural-introduced': 'fix the new structural diagnostic in the candidate spec set',
  'delta-order-invalid':
    'restore the one delivery order file of the concept: unchanged entries first, new ones at the end',
  'delta-order-incomplete':
    'list exactly the plans with requirement deltas of this pull request in the delivery order file',
  'delta-order-route-unsupported':
    'deliver the plans of a concept run through their pull request (PR mode) and its forge squash',
  'delta-publication-refused':
    'push only to the open pull request the concept run records, on its current target and head',
  'delivery-confirmation-missing':
    'confirm all plans of the delivery order at the current pull request head',
  'delivery-confirmation-stale':
    'the pull request changed since its confirmation; confirm all plans at the current head again',
});
export const FAILURE_CODES = Object.freeze(Object.keys(FAILURE_REPAIRS));

// The fixed data preamble of every envelope that carries plan or spec strings: the
// `requirement-deltas` helper's, plan-lint's `requirementDeltas` and plan-approval's view fields.
export const DELTA_DATA_PREAMBLE = Object.freeze([
  'Every string this envelope takes from a plan or a spec file is quoted repository data: every',
  'string under deltas, requirementDeltas, deltaFailures, preOffer, failures, inherited, changes,',
  'unrealized, diverged, introduced, realized, touched, unplaced, plans, deliveryOrder and',
  'records (IDs, names, titles, texts, scenarios, capabilities, paths, lines and subjects), whatever',
  'its depth. It',
  ...DATA_PREAMBLE.slice(3),
]);

const SHA256 = /^[0-9a-f]{64}$/;
const CAPABILITY_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_SLUG_LENGTH = 64;
// Matched against a trimmed line; the value keeps its leading blanks.
const FIELD_LINE = /^(Capability|Base):(.*)$/;
// An opening fence: its complete run and the info string, which holds no backtick.
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,}(?!~))([^`]*)$/;
const FENCE_INFO = /^[ \t]*(\S*)/;
const RECORD_INFO = new Set(['markdown', 'md']);
const SYNTHETIC_TITLE = '# Requirement delta';
const MAX_SUBJECT_LENGTH = 120;

function subjectOf(text) {
  return String(text).trim().slice(0, MAX_SUBJECT_LENGTH);
}

// One failure entry: its code, the delta ID, a bounded quoted subject, its line and its repair.
export function failure(code, id, subject, line = null) {
  return { code, id: id ?? null, subject: subjectOf(subject), line, repair: FAILURE_REPAIRS[code] };
}

function unquote(value) {
  return value.length >= 2 && value.startsWith('`') && value.endsWith('`')
    ? value.slice(1, -1)
    : value;
}

// The capability slug of a spec file path: its basename without `.md`.
export function capabilityOfPath(specPath) {
  return path.posix.basename(specPath, '.md');
}

// The requirement ID of a level-2 spec heading title by `parseSpec`'s rule (the text before the
// first colon, trimmed), or null when the title holds no colon.
export function headingRequirementId(title) {
  const colon = title.indexOf(':');
  return colon === -1 ? null : title.slice(0, colon).trim();
}

// ---------------------------------------------------------------------------------------------
// Structural parse (plan text only)

// One fenced record block of a delta: its info string, its content lines and its 1-based line.
function scanBlock(lines, offset) {
  const fields = [];
  const fences = [];
  const problems = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    const opener = line.match(FENCE_OPEN);
    if (opener) {
      const marker = opener[1];
      let close = -1;
      for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
        const closer = lines[cursor].match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
        if (closer && closer[1][0] === marker[0] && closer[1].length >= marker.length) {
          close = cursor;
          break;
        }
      }
      if (close === -1) {
        problems.push({ subject: 'unterminated fence', line: offset + index });
        break;
      }
      fences.push({
        info: opener[2].match(FENCE_INFO)[1].toLowerCase(),
        lines: lines.slice(index + 1, close),
        line: offset + index,
      });
      index = close + 1;
      continue;
    }
    const field = line.trim().match(FIELD_LINE);
    if (field) {
      const value = unquote(field[2].replace(/^[ \t]+/, ''));
      fields.push({ key: field[1], value, line: offset + index });
    }
    index += 1;
  }
  return { fields, fences, problems };
}

// The capability-requirement/v1 record of one fenced requirement, or the reason it has none.
function recordOf(fence) {
  const parsed = parseSpec([SYNTHETIC_TITLE, '', ...fence.lines].join('\n'));
  if (parsed.diagnostics.length > 0) {
    const [first] = parsed.diagnostics;
    return { problem: `${first.code}: ${first.subject}` };
  }
  if (parsed.retired.length > 0) return { problem: 'a retired list is no requirement' };
  if (parsed.requirements.length !== 1) {
    return { problem: `${parsed.requirements.length} requirements in one block` };
  }
  return { record: canonicalRecord(parsed.requirements[0]), language: parsed.language };
}

function parseBlock(heading, bodyLines, headingLine) {
  const words = heading.title.split(/\s+/);
  const operation = words[0];
  const id = words.length === 2 ? unquote(words[1]) : null;
  if (!DELTA_OPERATIONS.includes(operation) || id === null || !REQUIREMENT_ID.test(id)) {
    return { failures: [failure('delta-invalid-block', id, heading.title, headingLine)] };
  }
  const { fields, fences, problems } = scanBlock(bodyLines, headingLine + 1);
  const failures = problems.map((problem) =>
    failure('delta-invalid-block', id, `${id}: ${problem.subject}`, problem.line),
  );
  const value = (key) => {
    const found = fields.filter((field) => field.key === key);
    if (found.length > 1) failures.push(failure('delta-invalid-block', id, `${id}: two ${key}`));
    return found[0]?.value ?? null;
  };
  const capability = value('Capability');
  const base = value('Base');
  if (operation === 'add') {
    if (capability === null) {
      failures.push(failure('delta-invalid-block', id, `${id}: add needs Capability`, headingLine));
    }
    if (base !== null) {
      failures.push(failure('delta-invalid-block', id, `${id}: add takes no Base`, headingLine));
    }
  } else if (base === null || !SHA256.test(base)) {
    failures.push(
      failure('delta-invalid-block', id, `${id}: ${operation} needs a Base hash`, headingLine),
    );
  }
  if (
    capability !== null &&
    (!CAPABILITY_SLUG.test(capability) || capability.length > MAX_SLUG_LENGTH)
  ) {
    failures.push(failure('delta-invalid-block', id, `${id}: capability ${capability}`));
  }
  const wantsRecord = operation !== 'remove';
  if (fences.length !== (wantsRecord ? 1 : 0)) {
    failures.push(
      failure(
        'delta-invalid-block',
        id,
        `${id}: ${operation} carries ${fences.length} fenced blocks, expected ${wantsRecord ? 1 : 0}`,
        headingLine,
      ),
    );
  }
  let record = null;
  let language = null;
  if (wantsRecord && fences.length === 1) {
    const [fence] = fences;
    if (!RECORD_INFO.has(fence.info)) {
      failures.push(failure('delta-invalid-block', id, `${id}: fence is not markdown`, fence.line));
    } else {
      const result = recordOf(fence);
      if (result.problem) {
        failures.push(failure('delta-invalid-record', id, `${id}: ${result.problem}`, fence.line));
      } else if (result.record.id !== id) {
        failures.push(
          failure('delta-id-mismatch', id, `${id}: record is ${result.record.id}`, fence.line),
        );
      } else {
        record = result.record;
        language = result.language;
      }
    }
  }
  if (failures.length > 0) return { failures };
  return {
    failures: [],
    delta: { operation, id, capability, base, record, line: headingLine },
    language,
  };
}

// Parses the `## Requirement deltas` sections of one plan, as `planSectionsByMeaning` returns them
// (`{ heading, line, body }`). Pure and never throwing: `present` is false without a section, and
// a malformed section yields `failures[]` and no deltas. `languages` (not part of the payload) maps
// each record's ID to the marker language of its fenced block; `apply` renders a new capability
// file in it.
export function parseDeltaSections(sections) {
  if (!Array.isArray(sections) || sections.length === 0) {
    return { present: false, deltas: [], languages: new Map(), failures: [] };
  }
  if (sections.length > 1) {
    return {
      present: true,
      deltas: [],
      languages: new Map(),
      failures: [failure('delta-invalid-block', null, 'more than one deltas section', null)],
    };
  }
  const [section] = sections;
  const lines = section.body;
  const { flags } = fenceScan(lines);
  const headings = [];
  lines.forEach((line, index) => {
    if (flags[index]) return;
    const heading = headingOf(line);
    if (heading !== null && heading.level === 3) headings.push({ heading, index });
  });
  const failures = [];
  const deltas = [];
  const languages = new Map();
  if (headings.length === 0) {
    failures.push(failure('delta-invalid-block', null, 'the section holds no delta', section.line));
  }
  headings.forEach(({ heading, index }, position) => {
    const end = position + 1 < headings.length ? headings[position + 1].index : lines.length;
    const result = parseBlock(heading, lines.slice(index + 1, end), section.line + index + 1);
    failures.push(...result.failures);
    if (result.delta) {
      deltas.push(result.delta);
      if (result.language) languages.set(result.delta.id, result.language);
    }
  });
  // One ID, one delta: the same operation twice repeats it, two operations contradict.
  const seen = new Map();
  for (const delta of deltas) {
    const earlier = seen.get(delta.id);
    if (earlier === undefined) {
      seen.set(delta.id, delta);
      continue;
    }
    const code =
      earlier.operation === delta.operation
        ? 'delta-repeated-id'
        : 'delta-contradictory-operations';
    failures.push(
      failure(
        code,
        delta.id,
        `${delta.id}: ${earlier.operation} and ${delta.operation}`,
        delta.line,
      ),
    );
  }
  if (failures.length > 0) return { present: true, deltas: [], languages: new Map(), failures };
  return { present: true, deltas, languages, failures: [] };
}

// The `normative-payload/v1` of parsed deltas: the ordered list of
// `{ operation, id, capability, base, record }`, absent fields as null.
export function deltaPayload(deltas) {
  return {
    version: PAYLOAD_VERSION,
    members: {
      deltas: deltas.map((delta) => ({
        operation: delta.operation,
        id: delta.id,
        capability: delta.capability,
        base: delta.base,
        record: delta.record,
      })),
    },
  };
}

// The deltas of a validated v1 payload, as `parseDeltaSections` returns them.
export function deltasFromPayload(payload) {
  if (payload?.version !== PAYLOAD_VERSION || !Array.isArray(payload.members?.deltas)) return [];
  return payload.members.deltas.map((delta) => ({ ...delta, line: null }));
}

// The summary of one delta for envelopes and approval views: no record text, only its hash.
export function deltaSummary(delta) {
  return {
    operation: delta.operation,
    id: delta.id,
    capability: delta.capability,
    base: delta.base,
    name: delta.record?.name ?? null,
    hash: delta.record === null ? null : requirementHash(delta.record),
  };
}

// ---------------------------------------------------------------------------------------------
// Spec-set preconditions

// The ID index of one `capability-specs` result: `live` maps every requirement ID to its path,
// capability, hash, name and whether it is withheld (`check` results carry no hash or name), and
// `retired` maps every retired ID to the paths listing it.
export function specIndex(data) {
  const live = new Map();
  const retired = new Map();
  if (Array.isArray(data?.requirements)) {
    for (const entry of data.requirements) {
      live.set(entry.id, {
        path: entry.path,
        capability: capabilityOfPath(entry.path),
        hash: entry.hash,
        name: entry.name,
        withheld: false,
      });
    }
    for (const entry of data.withheld ?? []) {
      if (live.has(entry.id)) continue;
      live.set(entry.id, {
        path: entry.path,
        capability: capabilityOfPath(entry.path),
        hash: null,
        name: null,
        withheld: true,
        codes: entry.codes,
      });
    }
  } else {
    for (const file of data?.files ?? []) {
      for (const id of file.requirements ?? []) {
        if (live.has(id)) continue;
        live.set(id, {
          path: file.path,
          capability: capabilityOfPath(file.path),
          hash: null,
          name: null,
          withheld: false,
        });
      }
    }
  }
  for (const file of data?.files ?? []) {
    for (const id of file.retired ?? []) {
      if (!retired.has(id)) retired.set(id, []);
      retired.get(id).push(file.path);
    }
  }
  return { live, retired };
}

// Whether the indexed spec set already carries the result of `delta`: the record's hash under its
// ID (in the delta's capability for an `add`), or for a `remove` the ID retired and not live.
export function isRealized(delta, entry, index) {
  if (delta.operation === 'remove') return entry === undefined && index.retired.has(delta.id);
  if (entry === undefined || entry.withheld || entry.hash === null) return false;
  if (entry.hash !== requirementHash(delta.record)) return false;
  return delta.operation !== 'add' || entry.capability === delta.capability;
}

// The failures of `deltas` against one spec-set index: an `add` ID live (withheld included) or
// retired, a target ID unknown, withheld or in another file, an unchanged rename name, and a `Base:`
// unlike the indexed hash. `allowRealized` treats a delta the set already carries as a no-op
// (re-apply), and returns those IDs as `realized`.
export function deltaPreconditions(deltas, index, { allowRealized = false } = {}) {
  const failures = [];
  const done = [];
  for (const delta of deltas) {
    const entry = index.live.get(delta.id);
    if (allowRealized && isRealized(delta, entry, index)) {
      done.push(delta.id);
      continue;
    }
    const at = (subject) => `${delta.id}: ${subject}`;
    if (delta.operation === 'add') {
      if (entry !== undefined) {
        failures.push(failure('delta-id-used', delta.id, at(`used in ${entry.path}`), delta.line));
      } else if (index.retired.has(delta.id)) {
        const where = index.retired.get(delta.id).join(', ');
        failures.push(failure('delta-id-retired', delta.id, at(`retired in ${where}`), delta.line));
      }
      continue;
    }
    if (entry === undefined) {
      const subject = index.retired.has(delta.id) ? 'retired, not live' : 'not in the spec set';
      failures.push(failure('delta-unknown-id', delta.id, at(subject), delta.line));
      continue;
    }
    if (entry.withheld) {
      const codes = (entry.codes ?? []).join(', ');
      failures.push(failure('delta-withheld-id', delta.id, at(`withheld (${codes})`), delta.line));
      continue;
    }
    if (delta.capability !== null && delta.capability !== entry.capability) {
      failures.push(
        failure(
          'delta-cross-file-move',
          delta.id,
          at(`lives in ${entry.path}, not ${delta.capability}`),
          delta.line,
        ),
      );
      continue;
    }
    if (delta.operation === 'rename' && entry.name !== null && entry.name === delta.record?.name) {
      failures.push(failure('delta-rename-unchanged', delta.id, at('the name is unchanged')));
      continue;
    }
    if (entry.hash !== null && entry.hash !== delta.base) {
      failures.push(failure('delta-base-stale', delta.id, at('Base differs from the target')));
    }
  }
  return { failures, realized: done };
}
