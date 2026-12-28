// Invariant: same-worker correction is active only on the host with a recorded acceptance (T3 Code
// with the Claude driver); every other host keeps every correction a fresh Quality spawn. Its
// rules load lazily only at the Quality-only correction rules of the three workflows that hold the
// execution-profile selection and diff baseline the conditions need, every condition fails closed
// to a fresh Quality spawn, a test-only item goes back to its test writer and a documentation-only
// item to the documentation worker that wrote it, each at that role's tier, and the aligned
// sentences keep the round bound, the pilot metric, the model-selection checks and the progress
// allowance consistent with pass-based counting.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { collectIncludeNames } from '../build-lib.mjs';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const SOURCE_DIR = join(ROOT_DIR, 'src');
const FRAGMENT_NAME = 'same-worker-correction';

const readSource = (...segments) => readFileSync(join(SOURCE_DIR, ...segments), 'utf8');
const flat = (text) => text.replace(/\s+/g, ' ');
const fragment = readSource('shared', `${FRAGMENT_NAME}.md`);
const flatFragment = flat(fragment);

const CONSUMERS = Object.freeze({
  'tools/fix.md':
    "every implementation pass after a packet's initial Phase 3 attempt – Phase 4 incorporation and correction, retry – is Quality-only through the routed Quality implementer",
  'tools/refactor.md':
    "every implementation pass after a packet's initial Phase 3 attempt – Phase 4 incorporation, Phase 6 regression correction, retry – is Quality-only through the routed Quality implementer",
  'shared/build-delegated-run.md':
    'Every correction after the initial implementation phase – requirements, validator, review, final-validator, conflict-resolution, retry, and bounded completion corrections – is Quality-only through the routed Quality implementer',
});

function sourceFiles() {
  const files = ['SKILL.md'];
  for (const directory of ['tools', 'shared', 'agents']) {
    for (const name of readdirSync(join(SOURCE_DIR, directory))) {
      if (name.endsWith('.md')) files.push(`${directory}/${name}`);
    }
  }
  return files;
}

test('the fragment opens with the current-route line that activates only T3 Code with the Claude driver', () => {
  assert.ok(
    fragment.startsWith('**Current route: active on T3 Code with the Claude driver only.**'),
    'the first paragraph must name the one accepted host',
  );
  const firstParagraph = flat(fragment.slice(0, fragment.indexOf('\n\n')));
  assert.match(
    firstParagraph,
    /On every other host no worker is continued, and every correction goes to a fresh Quality spawn\./,
    'every host without a recorded acceptance must stay on the fresh-spawn route',
  );
});

test('a test-only item owned by the test writer returns to the test writer at its role tier', () => {
  assert.match(
    flatFragment,
    /An item whose correction touches only test paths and whose owner is the test writer is continued in the test writer, not routed to the implementer; its tier floor is the test writer role's own tier\./,
  );
  assert.match(
    flatFragment,
    /Any item that also needs product paths, or has another owner, keeps the routed Quality implementer and its floor\./,
  );
});

// Invariant: a documentation-only item never reaches the implementer while its documentation worker
// owns it. The rule must name itself as the exception to the test-only paragraph, whose "another
// owner" clause would otherwise claim the same item for the implementer.
test('a documentation-only item owned by its documentation worker returns to that worker at its role tier', () => {
  const start = fragment.indexOf('**Documentation-only items.**');
  assert.notEqual(start, -1, 'the documentation-only rule is missing');
  assert.ok(
    fragment.indexOf('**Test-only items.**') < start && start < fragment.indexOf('**Conditions.**'),
    'the rule stands between the test-only rule and the conditions that still apply to it',
  );
  const rule = flat(fragment.slice(start, fragment.indexOf('\n\n', start)));
  assert.match(rule, /exception to "another owner"/);
  assert.match(rule, /correction touches only documentation/);
  for (const role of ['docs-writer', 'marketing-writer', 'code-documenter']) {
    assert.ok(rule.includes(`\`${role}\``), `the rule must name ${role}`);
  }
  assert.match(rule, /is continued in that worker, with that role's own tier as its floor\./);
  assert.match(rule, /also needs product logic keeps the routed Quality implementer\./);
});

test('exactly fix, refactor and build-delegated-run load the fragment, lazily, at their correction rule', () => {
  const loaders = [];
  for (const file of sourceFiles()) {
    const body = readSource(file);
    const { eager, lazy } = collectIncludeNames(body);
    assert.ok(!eager.has(FRAGMENT_NAME), `src/${file} must not include ${FRAGMENT_NAME} eagerly`);
    if (lazy.has(FRAGMENT_NAME)) loaders.push(file);
  }
  assert.deepEqual(loaders.sort(), Object.keys(CONSUMERS).sort());
  for (const [file, rule] of Object.entries(CONSUMERS)) {
    const body = readSource(file);
    const ruleAt = body.indexOf(rule);
    assert.notEqual(ruleAt, -1, `src/${file} must keep its Quality-only correction rule`);
    assert.match(
      body.slice(ruleAt + rule.length),
      /^\n\n```lazy-include\nsame-worker-correction\nwhen: a Quality correction pass is about to be dispatched\n```\n/,
      `src/${file} must point at ${FRAGMENT_NAME} directly after its Quality-only correction rule`,
    );
  }
});

test('the eager completion protocol does not carry the same-worker rules', () => {
  assert.ok(!readSource('shared', 'completion-protocol.md').includes(FRAGMENT_NAME));
});

test('the fragment names the mechanism apart from every other continuation', () => {
  assert.match(
    flatFragment,
    /It is distinct from the Fast→Quality retained-state continuation, `scope-growth-continuation`, outcome continuation, the build-run same-agent continuation and a keyword-recovery resume\./,
  );
  assert.match(
    flatFragment,
    /The fragment is harness-neutral; the host mechanism is, for example, a send-message continuation\./,
  );
});

test('the owner is the single last writer, and an unowned item goes to the fresh spawn', () => {
  for (const clause of [
    "Each correction item has exactly one owner: the last worker that wrote the item's paths in this run",
    'the worker whose handoff ownership covers those paths and whose returned changed-path list, or the phase delta attributed to it, names them',
    'If no single worker matches, or the evidence is ambiguous, the item has no owner and goes to the fresh spawn.',
  ]) {
    assert.ok(flatFragment.includes(clause), `owner definition is missing: ${clause}`);
  }
});

test('every continuation condition has its evidence and fails closed to a fresh Quality spawn', () => {
  assert.match(
    flatFragment,
    /Continue an owner only when every condition holds; otherwise, or when its evidence is missing, fail closed to a fresh Quality spawn\./,
  );
  const rows = fragment
    .split('\n')
    .filter(
      (line) => line.startsWith('| ') && !line.startsWith('| Condition') && !/^\| -/.test(line),
    )
    .map((line) =>
      line
        .slice(2, -2)
        .split(' | ')
        .map((cell) => cell.trim()),
    );
  assert.equal(rows.length, 8, 'the condition table keeps eight rows');
  const row = (condition) => {
    const match = rows.find(([cell]) => cell.includes(condition));
    assert.ok(match, `condition row is missing: ${condition}`);
    return match[1];
  };
  assert.match(
    row('a permitted way to address a finished worker'),
    /address or handle was kept from its spawn result/,
  );
  // The continuation site uses the single wait table to choose the host and caller-position form.
  const waiting = rows.find(([cell]) => cell.includes('child-result form'));
  assert.match(waiting?.[0] ?? '', /child-result form in `shared\/waiting\.md`/);
  assert.match(waiting?.[1] ?? '', /Orchestrator level plus the host mechanism's form/);
  assert.match(
    rows.find(([cell]) => cell.includes('dispatched natively'))?.[0] ?? '',
    /A T3 delegation-transport child starts fresh and cannot be continued\./,
  );
  assert.equal(row('returned `DONE`'), 'The terminal result.');
  assert.ok(rows.some(([cell]) => cell === 'The worker ran as Quality, never Fast.'));
  assert.match(row("meets the correction's tier floor"), /`model-tiers` rules/);
  assert.ok(
    rows.some(([cell]) => cell.includes('and no tier move is needed')),
    'a tier move fails the tier condition',
  );
  const attribution = row('no changes the run cannot attribute');
  for (const clause of [
    "The diff-baseline render the site already takes after the worker's phase (its retained `currentTree`)",
    'one unscoped delta since that tree, taken at a single quiet point before any continuation of the pass',
    "Every delta entry in the owner's paths must map to a named later step of the run.",
  ]) {
    assert.ok(attribution.includes(clause), `attribution evidence is missing: ${clause}`);
  }
  assert.match(row('no context exhaustion'), /an `ABORT` that cites context/);
});

test('the continuation message, ordering, failures and scope are fixed', () => {
  for (const clause of [
    // Message
    'Before sending, revalidate the execution receipt (`worktree-integration`).',
    "the correction items with their anchors, the current failing evidence, the owned paths changed since the worker's last turn, the site's mandatory correction-handoff additions verbatim",
    // A continuation opens a new progress dispatch association, so the message must carry it.
    'and, for an eligible progress shape, the new dispatch.',
    // Ordering
    "no scoped render is written to the run's `dir`",
    'Owner continuations run in parallel only on disjoint owned paths.',
    'The fresh spawn for unowned or cross-owner items starts only after every continuation of that pass has returned, and after a fresh diff-baseline render.',
    // Failures
    'A continuation the host refuses or cannot deliver (worker not addressable, handle expired, tool error) goes at once to a fresh Quality spawn; it counts no extra round and starts no retry escalation.',
    'A delivered continuation whose worker returns without a keyword follows the existing resume-once and retry escalation of `completion-protocol`.',
    // Out of scope
    'Corrections started by other workflows (`iterate`, `merge-gate`, `apply-review`) run in another orchestrator, where the original worker cannot be addressed; they stay fresh Quality spawns.',
  ]) {
    assert.ok(flatFragment.includes(clause), `fragment is missing: ${clause}`);
  }
});

test('a round is one pass, and the aligned sentences agree with it', () => {
  for (const clause of [
    'One correction round is one logical correction pass, however many dispatches it uses (continuations plus at most one fresh spawn); it counts once toward the bound of "Goal-driven completion control" and once in `qualityCorrectionRounds`.',
    'For model selection, a same-worker correction is the same attempt: no `retry: true`, the selection is kept, and the terminal result check covers its continued turns.',
    'For progress, it is a new dispatch with its own allowance of one checkpoint, not a keyword-recovery resume.',
    'Continuation is an orchestrator action; the worker stays a leaf executor, and progress never authorizes a resume.',
  ]) {
    assert.ok(flatFragment.includes(clause), `bookkeeping is missing: ${clause}`);
  }
  assert.match(
    flat(readSource('shared', 'execution-profiles.md')),
    /Every newly spawned retry, correction, validation repair, review incorporation, conflict resolution, or scope-growth continuation is Quality-only\. A correction continued in the owning Quality worker \(`same-worker-correction`\) is Quality and no new attempt; a Fast worker is never continued\./,
  );
  assert.match(
    flat(readSource('shared', 'model-selection.md')),
    /A same-worker correction is the same attempt: no `retry: true`, the selection is kept, and the terminal result check covers its continued turns\./,
  );
  assert.match(
    flat(readSource('shared', 'subagent-progress.md')),
    /A same-worker correction is no keyword-recovery resume: it opens a new dispatch association with its own allowance of one checkpoint\./,
  );
  assert.match(
    flat(readSource('shared', 'goal-completion.md')),
    /Bound the internal correction rounds \(guideline: three\); a round is one logical correction pass, however many dispatches it uses\./,
  );
  const pilot = flat(readSource('shared', 'pilot-measurement-workflow.md'));
  assert.match(
    pilot,
    /`qualityCorrectionRounds` counts dispatched Quality correction passes after the initial phase; a pass counts once however many dispatches it uses, and where `same-worker-correction` continues no worker, a pass is one spawn\./,
  );
  assert.doesNotMatch(pilot, /dispatched Quality correction spawns/);
  assert.match(
    flat(readSource('tools', 'refactor.md')),
    /each Phase 3 pass of this loop is one correction pass through the routed Quality implementer/,
  );
});
