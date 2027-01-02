// Whether two work packages of a concept run affect each other, as far as their plans and changed files
// show it: the comparison behind the independence check of `concept-run-core.mjs`. Pure: it reads
// nothing and starts nothing.
//
// `compareIndependence(left, right, options)` takes per package
// - `number`, `planPath` and the plan's `text`, null when it cannot be read;
// - `tracked`: the file paths of the commit the plan was written on, null when they cannot be read;
// - `specs`: the `specIndex` of the capability specs at that commit, or null;
// - `changedPaths`: for a finished implementation the paths it changed since its plan commit, null when
//   they cannot be read, undefined while there is none;
// and `options.folding` (the Git path folding) and `options.ignored`, paths that never count beside the
// two plans themselves. It returns `{ result, source, reason, shared }`:
// - `affected`: `shared` names the common `paths`, `requirementIds` or `capabilities`;
// - `unclear`: something could not be read or compared, which `reason` names;
// - `open`: nothing is shared. Only then does a reviewer decide.
// `source` is `files` or `requirements`, null for `open`. Used only inside functions: the modules below
// reach `concept-run-core.mjs` back.

import path from 'node:path';
import { pathFold } from './delivery-selection-core.mjs';
import { footprint, intersection } from './plan-overlap-core.mjs';
import { citedMatcher, compileCitedPattern, extractCitedTokens } from './plan-publication-core.mjs';
import { archivePathFor } from './pr-delivery-git-core.mjs';
import { specIndex } from './requirement-deltas-parse-core.mjs';

// The length of a stored answer's reason, whoever gave it.
export const MAX_INDEPENDENCE_REASON = 300;

const MAX_SHARED = 20;
const WILDCARD = /[*?[{<]/;
// Stands for any file a directory gains, so that two directories are compared like a file.
const PROBE = '.effective-flow-probe';

// A list for a reason, cut so that `lead` and the list stay within the limit.
function reasonWith(lead, values) {
  let text = lead;
  let shown = 0;
  for (const value of values) {
    const next = `${text}${shown === 0 ? ' ' : ', '}\`${value}\``;
    // Room for the count of what is left out.
    if (next.length > MAX_INDEPENDENCE_REASON - 20) break;
    text = next;
    shown += 1;
  }
  const rest = values.length - shown;
  return `${text}${rest > 0 ? ` and ${rest} more` : ''}.`;
}

const directoriesOf = (files) => {
  const found = new Set();
  for (const file of files) {
    for (let end = file.lastIndexOf('/'); end > 0; end = file.lastIndexOf('/', end - 1)) {
      const directory = file.slice(0, end);
      if (found.has(directory)) break;
      found.add(directory);
    }
  }
  return found;
};

// The entries of a plan's "Affected files" table: `literals` (`{ path, directory }`), `wildcards`
// (`{ raw, segments, directory, beginning, matches }`) and the `unreadable` ones. A token of another
// form, such as `Makefile`, is readable only as a tracked path.
function tableEntries({ text, planPath }, tracked, directories, { fold, folding }) {
  const { tableFound, table } = extractCitedTokens(text, { planPath, folding, keepIgnored: true });
  const literals = [];
  const wildcards = [];
  const unreadable = [];
  for (const entry of table) {
    const raw = entry.raw.replace(/#[^/]*$/, '').replace(/:\d+(?:-\d+)?$/, '');
    const body = raw.endsWith('/') ? raw.slice(0, -1) : raw;
    if (entry.kind === 'ignored') {
      if (tracked.has(body)) literals.push({ kind: 'literal', path: body, directory: false });
      else if (directories.has(body))
        literals.push({ kind: 'literal', path: body, directory: true });
      else unreadable.push(entry.raw);
      continue;
    }
    if (entry.kind === 'unusable') {
      unreadable.push(entry.raw);
      continue;
    }
    if (WILDCARD.test(body)) {
      const matches = compileCitedPattern(body, raw.endsWith('/'), fold);
      if (matches !== null) {
        wildcards.push({
          raw: entry.raw,
          segments: body.split('/'),
          directory: raw.endsWith('/'),
          beginning: body.slice(0, body.search(WILDCARD)),
          matches,
        });
        continue;
      }
      if (entry.kind === 'pattern') {
        unreadable.push(entry.raw);
        continue;
      }
    }
    // A form the pattern matcher cannot read keeps the directory before its first wildcard.
    literals.push({
      kind: 'literal',
      path: entry.path,
      directory: entry.directory || directories.has(entry.path),
    });
  }
  return { tableFound, literals, wildcards, unreadable };
}

// What one package touches: `matches` for one path, and what the comparison of new paths needs.
function footprintOfFiles(side, options) {
  const { fold, folding } = options;
  const tracked = new Set(side.tracked);
  const directories = directoriesOf(side.tracked);
  const entries = tableEntries(side, tracked, directories, options);
  const { literals, wildcards } = entries;
  const cited = citedMatcher(
    literals,
    wildcards.map(({ matches }) => matches),
    [],
    new Set([...tracked, ...directories]),
    path.posix.dirname(side.planPath),
    folding,
    // A shared index below the plan directory counts; the two plans themselves are left out later.
    { planMarkdown: true },
  );
  const changed = new Set((side.changedPaths ?? []).map(fold));
  const rooted = (value) => value.includes('/') && directories.has(value.split('/')[0]);
  return {
    ...entries,
    matches: (file) => changed.has(fold(file)) || cited(file),
    // Directories and patterns with the text every match begins with; `rooted` when it starts at the root.
    areas: [
      ...literals
        .filter(({ directory }) => directory)
        .map((entry) => ({ raw: `${entry.path}/`, beginning: `${entry.path}/`, wildcard: null })),
      ...wildcards.map((entry) => ({
        raw: entry.raw,
        beginning: entry.beginning,
        wildcard: entry,
      })),
    ].map((area) => ({ ...area, rooted: rooted(area.beginning) })),
  };
}

const overlapping = (left, right) => left.startsWith(right) || right.startsWith(left);

// Two areas of which at least one is a pattern, beyond the files they match already: `shared` when their
// fixed beginnings meet, `disjoint` when they cannot, `unknown` when one may lie anywhere.
function compareAreas(left, right, fold) {
  const beginnings = [fold(left.beginning), fold(right.beginning)];
  if (left.rooted && right.rooted) return overlapping(...beginnings) ? 'shared' : 'disjoint';
  // Patterns that begin with their wildcard segment match the end of a path, segment by segment.
  const aligned =
    left.wildcard !== null &&
    right.wildcard !== null &&
    [left, right].every(
      ({ beginning, wildcard }) =>
        beginning !== '' &&
        !beginning.includes('/') &&
        !wildcard.directory &&
        !wildcard.segments.includes('**'),
    ) &&
    left.wildcard.segments.length === right.wildcard.segments.length;
  return aligned && !overlapping(...beginnings) ? 'disjoint' : 'unknown';
}

const unclear = (source, reason) => ({ result: 'unclear', source, reason, shared: null });

function affected(source, reason, shared) {
  return {
    result: 'affected',
    source,
    reason,
    shared: { paths: [], requirementIds: [], capabilities: [], ...shared },
  };
}

function compareFiles(left, right, { folding = {}, ignored = [] }) {
  const fold = pathFold(folding);
  const sides = [left, right];
  for (const { number, text, tracked } of sides) {
    if (text === null) return unclear('files', `The plan of package ${number} cannot be read.`);
    if (tracked === null) {
      return unclear('files', `The commit of the plan of package ${number} cannot be read.`);
    }
  }
  const [mine, theirs] = sides.map((side) => footprintOfFiles(side, { fold, folding }));
  const own = sides.flatMap(({ planPath }) => [planPath, archivePathFor(planPath)]);
  const skipped = new Set([...own, ...ignored].map(fold));
  const candidates = new Set([
    ...left.tracked,
    ...right.tracked,
    ...[mine, theirs].flatMap(({ literals }) =>
      literals.filter(({ directory }) => !directory).map((entry) => entry.path),
    ),
    ...sides.flatMap(({ changedPaths }) => changedPaths ?? []),
  ]);
  const both = (file) => mine.matches(file) && theirs.matches(file);
  const paths = [...candidates].filter((file) => !skipped.has(fold(file)) && both(file));
  const directories = [mine, theirs]
    .flatMap(({ areas }) => areas)
    .filter(({ wildcard }) => wildcard === null)
    .map(({ raw }) => raw);
  if (paths.length === 0) {
    paths.push(...new Set(directories.filter((directory) => both(`${directory}${PROBE}`))));
  }
  let unknown = null;
  if (paths.length === 0) {
    for (const area of mine.areas) {
      for (const other of theirs.areas) {
        if (area.wildcard === null && other.wildcard === null) continue;
        const relation = compareAreas(area, other, fold);
        if (relation === 'shared') paths.push(area.raw);
        else if (relation === 'unknown') unknown ??= [area.raw, other.raw];
      }
    }
  }
  if (paths.length > 0) {
    const shared = [...new Set(paths)].sort();
    return affected('files', reasonWith('Both packages change', shared), {
      paths: shared.slice(0, MAX_SHARED),
    });
  }
  for (const [side, entries] of [
    [left, mine],
    [right, theirs],
  ]) {
    const { number } = side;
    const { tableFound, literals, wildcards, unreadable } = entries;
    if (!tableFound) {
      return unclear('files', `The plan of package ${number} has no table of affected files.`);
    }
    if (unreadable.length > 0) {
      return unclear(
        'files',
        reasonWith(`The plan of package ${number} names files in an unreadable form:`, unreadable),
      );
    }
    if (literals.length + wildcards.length === 0) {
      return unclear('files', `The plan of package ${number} names no affected file.`);
    }
    if (side.changedPaths === null) {
      return unclear('files', `The changed files of package ${number} cannot be read.`);
    }
  }
  if (unknown !== null) {
    return unclear('files', reasonWith('These entries cannot be compared:', unknown));
  }
  return null;
}

function compareRequirements(left, right) {
  const footprints = [];
  let open = null;
  for (const { number, text, specs } of [left, right]) {
    if (text === null) return null;
    const { status, keys } = footprint(text, specs ?? specIndex(null), new Set());
    if (status === 'malformed') {
      return unclear(
        'requirements',
        `The requirement changes of package ${number} cannot be parsed.`,
      );
    }
    const missing = [...(keys ?? [])].filter(([, capability]) => capability === null);
    if (missing.length > 0) {
      open ??= unclear(
        'requirements',
        reasonWith(
          `The capability of these requirement changes of package ${number} is not known:`,
          missing.map(([id]) => id),
        ),
      );
    }
    footprints.push(keys ?? new Map());
  }
  const shared = intersection(...footprints);
  const { requirementIds, capabilities } = shared;
  if (requirementIds.length + capabilities.length === 0) return open;
  const reason =
    requirementIds.length > 0
      ? reasonWith('Both packages change the requirements', requirementIds)
      : reasonWith('Both packages change requirements of the capabilities', capabilities);
  return affected('requirements', reason, {
    requirementIds: requirementIds.slice(0, MAX_SHARED),
    capabilities: capabilities.slice(0, MAX_SHARED),
  });
}

export function compareIndependence(left, right, options = {}) {
  const found = [compareFiles(left, right, options), compareRequirements(left, right)].filter(
    (item) => item !== null,
  );
  // Something shared says more than something unreadable.
  return (
    found.find(({ result }) => result === 'affected') ??
    found[0] ?? { result: 'open', source: null, reason: null, shared: null }
  );
}
