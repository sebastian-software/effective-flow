import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { MANIFEST_FILES } from '../src/scripts/conflict-validation-core.mjs';

// Contract tests for `src/shared/full-suite-limits.md` (issue #979): one fragment owns the
// full-suite point, the rerun rule with its closed list, the timeout bound for background and
// top-level launches, the `not executed (time)` label and the admission and run-time evidence. Every
// site that may start a full suite references it, no such site prescribes a shorter timeout, and
// neither the bound's number nor the closed list has a second copy. Each test names the invariant
// it protects.

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const SRC_DIR = join(ROOT_DIR, 'src');
const readSource = (path) => readFileSync(join(SRC_DIR, path), 'utf8');
const prose = (text) => text.replace(/\s+/g, ' ');

const FRAGMENT = 'shared/full-suite-limits.md';
const fragmentRaw = readSource(FRAGMENT);
const fragment = prose(fragmentRaw);
const BOUND_SECONDS = 4500;

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
const sourceFiles = walk(SRC_DIR).map((path) => relative(SRC_DIR, path));
const markdownSources = sourceFiles.filter((path) => path.endsWith('.md'));

const LAZY_INCLUDE = /^```lazy-include\n([^\n]+)\nwhen: [^\n]+\n```$/gm;
const EAGER_INCLUDE = /^```include\n([^\n]+)\n```$/gm;

// The heading in force at `offset`, skipping fenced blocks.
const headingAt = (text, offset) => {
  let heading = null;
  let fenced = false;
  let position = 0;
  for (const line of text.split('\n')) {
    if (position >= offset) break;
    if (line.startsWith('```')) fenced = !fenced;
    else if (!fenced && /^#{1,6} /.test(line)) heading = line;
    position += line.length + 1;
  }
  return heading;
};

const pointerHeadings = (text, name) =>
  [...text.matchAll(LAZY_INCLUDE)]
    .filter(([, included]) => included.trim() === name)
    .map((match) => headingAt(text, match.index));

const eagerIncludes = (text) => [...text.matchAll(EAGER_INCLUDE)].map(([, name]) => name.trim());

// Sources that may start a gate: every source lazily including `top-level-gate-run`.
const gateSites = markdownSources.filter((path) =>
  pointerHeadings(readSource(path), 'top-level-gate-run').some(() => true),
);

// Designated full validations (full-suite points) that a workflow source owns, by step heading.
const FULL_SUITE_POINTS = Object.freeze([
  { source: 'shared/build-delegated-run.md', heading: '### Phase 5: Validation' },
  { source: 'shared/build-delegated-run.md', heading: '### Phase 7: Completion' },
  { source: 'tools/fix.md', heading: '### Phase 4: Verification' },
  { source: 'tools/apply-review.md', heading: '### Phase 7: Final validation' },
  { source: 'tools/refactor.md', heading: '### Phase 5: Post-validation' },
  { source: 'tools/iterate.md', heading: '### Phase 4: Validation' },
  { source: 'tools/maintain.md', heading: '### Phase 5: Report and completion' },
  { source: 'tools/docs.md', heading: '### Phase 3: Validation' },
  { source: 'tools/review.md', heading: '#### Phase 2b: Technical validation' },
  {
    source: 'shared/merge-gate-conflict-resolution.md',
    heading: '#### Resolving a conflict with the base',
  },
  { source: 'shared/top-level-gate-run.md', heading: '### Start and await' },
]);

// Workers that execute a suite carry the fragment eagerly; the top-level gate loads it through its
// own pointer, so a gate site never loads it twice.
const EAGER_CARRIERS = Object.freeze(['agents/code-validator.md', 'agents/test-writer.md']);

// Gate-site fragments that only read the fragment's labels; their loading host carries the pointer.
const READER_FRAGMENTS = Object.freeze(['shared/iterate-review-fix-validation.md']);

// Invariant: the fragment states the generic full-suite point, the orchestrator-only rerun rule,
// the bound and its scope, the label with its exclusions and the two evidence values, once.
test('the fragment owns the point, rerun rule, bound, label and evidence', () => {
  for (const needle of [
    "A workflow's full-suite point is its one designated full validation of the complete candidate",
    'Every other round is not final: it validates targeted and never starts, defers or queues for the full suite.',
    'records each path it reports unsupported as `not covered (targeted)`',
    'Neither falls back to a whole-suite command.',
    "A dependency workflow's per-group run over a closed-list manifest or lockfile change is that group's full-suite point and uses no rerun slot.",
    '**Rerun rule (orchestrator only).** A candidate gets at most one second full run.',
    'never a validator',
    'Each workflow keeps its own slot record, reservation and resume mechanics.',
    "uses the host's maximum background timeout, never below 4500 s",
    'A leaf without a qualified top-level wait keeps its ordinary foreground limits',
    'a focused selection may use a shorter limit',
    'Size the admission-wait limits to fit, never the timeout',
    'an environment-reported termination reason `deadline`, a timeout of your own host tool, a harness interruption before a confirmed result',
    'a confirmed project exit code, 124 included, is a test result',
    'an expired admission wait is a capacity refusal',
    'it neither passes nor fails a check, goes to no implementer and changes no rule',
    'an environment deadline is the `wall-clock` signature, every other case a host-tool timeout (`host-timeout` in a build-run receipt)',
    'Never rerun it with the same limit, extend a timeout or replay a command whose start is unproven',
    '`admission wait <duration>; run time <duration>`',
    '`run time <call duration>; admission wait unknown`',
    'Forge-bound text carries durations only',
  ]) {
    assert.ok(fragment.includes(needle), `fragment: missing ${JSON.stringify(needle)}`);
  }
  assert.match(
    fragment,
    /`effective-delivery` owns command discovery, safe execution and terminal result states/,
  );
});

// Invariant: admission wait is reported for every execution-environment run, not only full suites:
// the environment's own record is preferred over the caller-computed rule, a run other than a full
// suite may add `admission wait <duration>` and never an estimate, and the neutral wording names no
// runner-specific field or command.
test('the evidence rule prefers the environment record and allows an optional admission figure for other runs', () => {
  assert.ok(
    fragment.includes('including the admission wait of every execution-environment run'),
    'the scope sentence covers every run',
  );
  const evidence = fragment.slice(fragment.indexOf('**Evidence.**'));
  for (const needle of [
    "the admission wait taken from the execution environment's own record of the run where it provides one",
    'else measured from the caller-recorded call start to the run start the execution environment reports',
    'Without either, record `run time <call duration>; admission wait unknown`, never an estimate.',
    'Any other execution-environment run may add `admission wait <duration>` from the same sources, else nothing.',
    'Forge-bound text carries durations only',
  ]) {
    assert.ok(evidence.includes(needle), `evidence: missing ${JSON.stringify(needle)}`);
  }
  assert.ok(
    evidence.indexOf("execution environment's own record") <
      evidence.indexOf('caller-recorded call start'),
    'the record is preferred before the caller-computed fallback',
  );
  assert.doesNotMatch(evidence, /t3-project|admissionFile|requestedAt/);
});

// Invariant: condition (b) is a closed list whose manifest names are exactly the root files of
// `MANIFEST_FILES` in conflict-validation-core.mjs plus the workspace manifest, and that list has
// no second copy anywhere under `src/`.
test('the closed rerun list matches MANIFEST_FILES and lives only in the fragment', () => {
  const closed = fragment.slice(fragment.indexOf('(b) a path changed since'));
  assert.match(
    closed,
    /^\(b\) a path changed since the first full run's tree is on this closed list, and on nothing else:/,
  );
  for (const needle of [
    '`.github/workflows/`, `.forgejo/workflows/`, `.gitea/workflows/`',
    '`action.yml` or `action.yaml` anywhere',
    '`pnpm-workspace.yaml`',
    '`pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `Cargo.lock`, `poetry.lock`, `uv.lock`',
    '`conftest.py` anywhere',
    '`*.config.{js,mjs,cjs,ts}`, `tsconfig*.json`, `build.mjs`',
  ]) {
    assert.ok(closed.includes(needle), `closed list: missing ${needle}`);
  }
  const start = 'root files of `MANIFEST_FILES` in `conflict-validation-core.mjs` (';
  const listed = closed.slice(
    closed.indexOf(start) + start.length,
    closed.indexOf(')', closed.indexOf(start)),
  );
  const names = [...listed.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
  assert.deepEqual([...names].sort(), [...MANIFEST_FILES].sort());
  for (const path of markdownSources.filter((file) => file !== FRAGMENT)) {
    const text = prose(readSource(path));
    assert.ok(!text.includes('`conftest.py` anywhere'), `${path} restates the closed list`);
    assert.ok(
      !text.includes('`*.config.{js,mjs,cjs,ts}`, `tsconfig*.json`'),
      `${path} restates the closed list`,
    );
  }
});

// Invariant: the bound's number is stated once; every other source names the fragment instead.
test('the bound number appears under src only in the fragment', () => {
  for (const path of sourceFiles.filter((file) => file !== FRAGMENT)) {
    assert.ok(!/\b4500\b/.test(readSource(path)), `${path} repeats the full-suite bound`);
  }
});

// Invariant: every source that may start a gate loads the fragment through a lazy pointer or an
// eager include (only reader fragments may merely name it), each designated full validation reaches
// it through its own lazy pointer at that step, so the bound, the rerun rule and the label are
// loaded where a full suite starts, and the top-level gate never carries it eagerly.
test('every gate site loads the fragment and each full-suite point points to it', () => {
  for (const path of gateSites) {
    const text = readSource(path);
    const loaded =
      pointerHeadings(text, 'full-suite-limits').length > 0 ||
      eagerIncludes(text).includes('full-suite-limits');
    const named = READER_FRAGMENTS.includes(path) && text.includes('`full-suite-limits`');
    assert.ok(loaded || named, `${path}: gate site does not load full-suite-limits`);
  }
  assert.ok(
    !eagerIncludes(readSource('shared/top-level-gate-run.md')).includes('full-suite-limits'),
    'top-level-gate-run: eager include duplicates the gate sites pointers',
  );
  for (const { source, heading } of FULL_SUITE_POINTS) {
    assert.ok(
      pointerHeadings(readSource(source), 'full-suite-limits').includes(heading),
      `${source}: no full-suite-limits pointer in ${heading}`,
    );
  }
  for (const path of EAGER_CARRIERS) {
    assert.ok(
      eagerIncludes(readSource(path)).includes('full-suite-limits'),
      `${path}: eager include`,
    );
  }
});

// Invariant: no workflow or gate site prescribes a timeout below the bound in a paragraph that names
// the full suite; leaf workers keep their foreground limits and are not scanned.
test('no gate or full-suite site prescribes a full-suite timeout below the bound', () => {
  const sites = new Set([
    ...gateSites,
    ...FULL_SUITE_POINTS.map(({ source }) => source),
    'shared/top-level-gate-run.md',
  ]);
  const namesSuite = /full[- ]suite|whole-suite|project-wide (?:quality )?gate|all existing tests/i;
  const durations = [
    [/timeout:\s*(\d[\d_]*)/g, 1 / 1000],
    [/(\d[\d,_]*)\s*ms\b/g, 1 / 1000],
    [/(\d[\d,_]*)\s*s\b/g, 1],
    [/(\d[\d,_]*)\s*seconds?\b/g, 1],
    [/(\d[\d,_]*)\s*minutes?\b/g, 60],
  ];
  for (const path of sites) {
    for (const paragraph of readSource(path).split(/\n\s*\n/)) {
      if (!namesSuite.test(paragraph)) continue;
      for (const [pattern, factor] of durations) {
        for (const [, value] of paragraph.matchAll(pattern)) {
          const seconds = Number(value.replace(/[,_]/g, '')) * factor;
          assert.ok(
            seconds >= BOUND_SECONDS,
            `${path}: prescribes ${value} (${seconds} s) beside a full suite`,
          );
        }
      }
    }
  }
});

// Invariant: every round other than the designated full validation validates targeted, and a
// second full run follows only the fragment's rerun rule, in each workflow.
test('workflows keep one full-suite point and defer reruns to the fragment', () => {
  const expectations = [
    [
      'tools/fix.md',
      'At most one second full run is allowed, under the rerun rule of `full-suite-limits`',
    ],
    ['tools/fix.md', 'Incorporation and Phase 4 correction re-checks run targeted'],
    [
      'shared/build-delegated-run.md',
      'only in Phase 7 under the rerun rule of `full-suite-limits`',
    ],
    [
      'shared/build-delegated-run.md',
      'classify `full`, and only while the second-full slot is unused and the rerun rule of `full-suite-limits` admits it',
    ],
    [
      'tools/apply-review.md',
      'later repairs re-check targeted over their paths, with a second full run only under the rerun rule of `full-suite-limits`',
    ],
    [
      'tools/refactor.md',
      "the candidate's full-suite point; a later Phase 5 of the regression loop runs the regressing tests by identity",
    ],
    ['tools/refactor.md', 'for the non-test checks only: the test-writer owns the tests'],
    [
      'tools/iterate.md',
      "under `full` it is targeted over the correction's paths and the failed checks by identity",
    ],
    [
      'tools/maintain.md',
      'A group whose change touches a manifest or lockfile of the closed list in `full-suite-limits` keeps its per-group baseline comparison with the repository-native suite',
    ],
    [
      'tools/maintain.md',
      "any other group validates targeted. Phase 5 step 1 is the complete candidate's full-suite point.",
    ],
    [
      'tools/docs.md',
      "Step 4's first run is the full-suite point; re-validation after a fix runs targeted over its paths",
    ],
    [
      'tools/review.md',
      "Step 1 is the review's only full-suite point: review fixes nothing, so no later round runs the suite.",
    ],
    [
      'tools/apply-issues.md',
      "A deferred full suite started here is the routed fix run's full-suite point; its other rounds run targeted.",
    ],
  ];
  for (const [path, needle] of expectations) {
    assert.ok(
      prose(readSource(path)).includes(needle),
      `${path}: missing ${JSON.stringify(needle)}`,
    );
  }
});

// Invariant: under an effective `quick` candidate (issue #1132) the full-suite point starts no
// local suite and keeps the first slot free, which alone never opens the second-run rule; the
// switch to `full` uses that first slot and no workflow gets a second copy of the sentence.
test('a quick candidate leaves the first full-suite slot unused until a switch to full', () => {
  assert.ok(
    fragment.includes(
      'Under an effective `quick` of `candidate-validation` the point starts no local suite: the first slot stays unused until a switch to `full`, and that is not condition (a) below.',
    ),
  );
  assert.ok(
    prose(readSource('shared/candidate-validation.md')).includes(
      'The first full-suite slot is still unused: an unused slot under `quick` is not condition (a) of the rerun rule, and condition (b) needs an earlier full run.',
    ),
  );
});

// Invariant: each workflow that may grant the second full run names where its first-run tree and
// second-slot flag are kept, so the rerun rule's record exists at every such site.
test('second-run sites name where the first-run tree and the slot flag are kept', () => {
  for (const path of [
    'tools/iterate.md',
    'tools/apply-review.md',
    'tools/refactor.md',
    'tools/docs.md',
    'tools/fix.md',
    'shared/build-delegated-run.md',
  ]) {
    const text = prose(readSource(path));
    assert.ok(text.includes('`secondFullUsed`'), `${path}: no second-slot flag`);
    assert.ok(text.includes('wisdom file'), `${path}: no wisdom-file record`);
  }
});

// Invariant: every reader that branches on `not executed (capacity)` also reads the time label and
// keeps the cause's existing handling; build-run receipts map it onto their closed prerequisite ids.
test('readers of the capacity label also read not executed (time)', () => {
  for (const path of [
    'agents/code-validator.md',
    'agents/merge-conflict-resolver.md',
    'shared/build-delegated-run.md',
    'shared/iterate-review-fix-validation.md',
    'shared/merge-gate-conflict-resolution.md',
    'shared/autopilot-delivery-conflict.md',
    'shared/environment-signature-classes.md',
    'shared/verification-evidence.md',
    'shared/validation-environment-continuation.md',
    'shared/top-level-gate-run.md',
    'tools/iterate.md',
    'tools/refactor.md',
  ]) {
    assert.ok(readSource(path).includes('not executed (time)'), `${path}: no time label`);
  }
  assert.match(
    prose(readSource('shared/build-delegated-run.md')),
    /A suite `not executed \(time\)` under `full-suite-limits` takes `wall-clock` for an environment deadline and `host-timeout` otherwise\./,
  );
  assert.match(
    prose(readSource('shared/build-run-contract.md')),
    /with `wall-clock`, `no-space`, `version-control`, `process-termination` or `host-timeout`/,
  );
});

// Invariant: a concept run has no pull request per package, so CI evidence replaces no suite there.
test('in a concept run CI evidence replaces no suite', () => {
  assert.match(
    readFileSync(new URL('../src/shared/full-suite-limits.md', import.meta.url), 'utf8').replace(
      /\s+/g,
      ' ',
    ),
    /In a concept run CI evidence replaces no suite, here or under the bound: `concept-run-rules` "Long checks" decides/,
  );
});

// Invariant: a host that cannot state a timeout because it sets no limit still starts the suite.
test('a host without a background time limit meets the timeout bound', () => {
  const fragment = readFileSync(
    new URL('../src/shared/full-suite-limits.md', import.meta.url),
    'utf8',
  ).replace(/\s+/g, ' ');
  assert.match(fragment, /without a time limit on background commands meets the bound/);
});
