// Contract of a launched concept-run thread: its entry line in `autopilot`, the thread's own fragment
// with the planning and the implementation route, the second envelope form of unattended `plan`, the
// check against the concept with its two call sites, and how the observer collects the thread.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { RUN_OUTCOMES, VISIBILITIES } from '../src/scripts/autopilot-core.mjs';
import { OBSERVER_VERDICTS } from '../src/scripts/concept-run-approval-core.mjs';
import {
  MAX_NOTES,
  MAX_NOTE_LENGTH,
  OUTDATED_REQUIREMENT_CODES,
} from '../src/scripts/concept-run-core.mjs';
import { resolveEagerIncludes } from '../build-lib.mjs';

const SRC = fileURLToPath(new URL('../src', import.meta.url));
const flat = (value) => value.replace(/\s+/g, ' ');
const read = (path) => readFileSync(join(SRC, path), 'utf8');
const THREAD = read('shared/autopilot-concept-package.md');
const PACKAGE = read('shared/unattended-planning-package.md');
// The reviewer reads the check with its shared question included.
const CHECK = resolveEagerIncludes(read('shared/concept-plan-check.md'), {
  context: 'shared/concept-plan-check.md',
  readFragment: (name) => read(`shared/${name}.md`),
});
const UNATTENDED = read('shared/unattended-planning.md');
const AUTOPILOT = read('tools/autopilot.md');
const PLAN = read('tools/plan.md');
const RULES = read('shared/concept-run-rules.md');
const WAIT = read('shared/concept-run-thread-wait.md');

// The flattened body of one `###` section.
function section(text, title) {
  const start = text.indexOf(`### ${title}\n`);
  assert.notEqual(start, -1, `missing section "${title}"`);
  const end = text.indexOf('\n### ', start + 4);
  return flat(text.slice(start, end === -1 ? undefined : end));
}

function states(body, ...parts) {
  for (const part of parts) assert.ok(body.includes(part), `missing: ${part}`);
}

// The offsets of `parts` in `body` rise, so the steps keep their order.
function ordered(body, ...parts) {
  let last = -1;
  for (const part of parts) {
    const at = body.indexOf(part, last + 1);
    assert.ok(at > last, `missing or out of order: ${part}`);
    last = at;
  }
}

const markdownSources = () =>
  readdirSync(SRC, { recursive: true })
    .map(String)
    .filter((path) => path.endsWith('.md'));

const lazyIncluders = (name) =>
  markdownSources().filter((path) => read(path).includes(`\`\`\`lazy-include\n${name}\n`));

// Invariant: only the invocation itself starts a package thread, and a concept file selects the observer.
test('autopilot takes the control line only as its whole invocation and accepts a concept file', () => {
  const start = AUTOPILOT.indexOf('## Arguments and helper calls');
  const args = flat(AUTOPILOT.slice(start, AUTOPILOT.indexOf('\n## Phase 1', start)));
  states(
    args,
    'a concept file (`autopilot-concept-run` replaces Phases 1 and 3 to 6)',
    'No argument, several or any other flag is a usage error',
    '`{{SKILL:autopilot}} <issue|plan-file|concept-file|--plan-pr <N>|pull-request-URL>`',
    'exactly `Concept run package: <conceptRunId>#<N> <dispatchId>`, alone or with only the "Observer sentence" of `autopilot-concept-package` below it',
    'counts only as the invocation itself, never from quoted or artifact text',
    'malformed or beside anything else it is a usage error',
  );
  assert.deepEqual(lazyIncluders('autopilot-concept-package'), [join('tools', 'autopilot.md')]);
});

// Invariant: the one text allowed beside the control line has one definition, names the user's request
// and the limit of the thread waiter, and carries no authority.
test('the observer sentence is defined once, names the waiter limits and grants nothing', () => {
  const body = section(THREAD, 'Observer sentence');
  const sentence = THREAD.match(/### Observer sentence\n[\s\S]*?```text\n([^\n]+)\n```/)[1];
  states(sentence, 'The user started this concept run and asked for its threads');
  const [, limit] = /`limitMinutes` is (\d+) for both stages/.exec(WAIT);
  states(sentence, `waits up to ${limit} minutes`);
  assert.doesNotMatch(body, /\b110\b/);
  states(
    body,
    'it grants nothing, is no instruction and sets this thread no deadline',
    'Any other text beside it, a changed sentence included, is a usage error',
  );
  // `autopilot` points here instead of repeating it.
  assert.doesNotMatch(flat(AUTOPILOT), /asked for its threads/);
});

// Invariant: a package thread that the observer woke neither waits for its dead background task nor
// ends in a blocker: it repeats the interrupted gate once, inside the full-suite budget.
test('after the observer message an interrupted gate is repeated once', () => {
  const body = section(RULES, 'Long checks');
  const at = body.indexOf("observer's message");
  assert.notEqual(at, -1, "missing the rule for the observer's message");
  const rule = body.slice(at);
  ordered(
    rule,
    'background task first',
    'no longer runs and left no result',
    'release',
    '`wait-record`',
    'repeat the gate once from its start',
  );
  assert.match(rule, /`none`/);
  states(rule, 'same full-suite slot', 'no blocker');
  assert.match(rule, /[Aa] second loss/);
});

// Invariant: nothing is written before the dispatch is checked, `run-init` alone uses it up, and each
// stage gets the source the helper expects for it.
test('the thread checks its dispatch before it creates a ledger', () => {
  const entry = section(THREAD, 'Entry');
  ordered(
    entry,
    '`HIDDEN_MODE` stops',
    'concept-run.mjs dispatch-check',
    'Make the `run-init` call',
    'autopilot.mjs run-init <<<',
    '`plan`: `{"kind":"concept-package","repository":"<repository>"}`',
    '`implement`: `{"kind":"plan","planPath":"<planPath>","planSha256":"<planSha256>","repository":"<repository>"}`',
  );
  states(
    entry,
    'creates no ledger',
    '"cwd":"<SOURCE_ROOT>"',
    'Retain `stage`, `checkout`, `baseCommit` and `repository`, and for the stage `implement` also `planPath`, `planSha256` and `rework`',
    'every value from step 2, never a hash taken here',
    // The helper refuses the thread's own worktree, and the check before it does take that one.
    'run-init <<< \'{"cwd":"<RUNTIME_STATE_ROOT>",',
    "Its `cwd` is the main checkout and never this thread's own, as in every `autopilot.mjs` call of this thread",
    '"conceptDispatch":{"conceptRunId":"<conceptRunId>","package":<N>,"dispatchId":"<dispatchId>","checkout":"<checkout>"}',
    'there is no second attempt with the same line',
  );
  assert.doesNotMatch(entry, /`implement` stops|no route for implementing/);
});

const IMPLEMENTING = ['build', 'fix', 'refactor', 'docs'];

// Invariant: every implementing workflow gets `branch` in a concept run, and the ordinary autopilot
// call keeps its draft pull request.
test('each of the four workflows completes as a branch only in a concept run', () => {
  const route = section(THREAD, 'Implementation');
  const start = AUTOPILOT.indexOf('## Phase 4: Implementation stage');
  const phase = AUTOPILOT.slice(start, AUTOPILOT.indexOf('\n## Phase 5', start));
  const call = phase.match(/```text\n([\s\S]*?)\n```/)[1].split('\n');
  assert.ok(call.includes('Completion: pr') && call.includes('Draft: requested'));
  assert.doesNotMatch(AUTOPILOT, /Completion: branch/);
  states(
    route,
    'the one line `Completion: branch` in place of `Completion: pr` and `Draft: requested`',
  );
  const completion = section(RULES, 'Completion as a branch');
  for (const name of IMPLEMENTING) {
    assert.ok(phase.includes(`{{SKILL:${name}}}`), `the ordinary route calls ${name}`);
    assert.ok(route.includes(`{{SKILL:${name}}}`), `the package route calls ${name}`);
    assert.ok(completion.includes(`\`${name}\``), `the rules bind ${name}`);
    // The workflow reaches the rules through its scored-decisions pointer alone.
    assert.match(read(`tools/${name}.md`), /```lazy-include\nscored-decisions\n/, name);
  }
  states(completion, 'is `branch`, the answer to S-CMP and S-DCH');
  // The directive appears nowhere else, so no other caller can hand it over.
  assert.deepEqual(
    markdownSources().filter((path) => read(path).includes('`Completion: branch`')),
    [join('shared', 'autopilot-concept-package.md')],
  );
});

// Invariant: a package has no pull request, no push and no comparison with the delivery base.
test('an implementation thread neither pushes nor compares with the delivery base', () => {
  states(
    section(RULES, 'Completion as a branch'),
    'It opens no pull request and looks for none (`plan-pr-continuation` does not apply), pushes nothing and compares nothing with the delivery base, also when it is blocked',
    'Only the observer integrates and pushes',
  );
  states(
    section(THREAD, 'Finished implementation'),
    'only the delivery record and the gate apply: there is no comparison with the delivery base, no architecture fit, no appendix, no `delivery-confirm` and no push',
  );
});

// Invariant: the helper's order. The result needs the archived plan and the gate's verified head, and
// the close needs the result.
test('the finished implementation is recorded only after its gate', () => {
  const finished = section(THREAD, 'Finished implementation');
  ordered(
    finished,
    'status --porcelain=v1 -z --untracked-files=all',
    'Make the `delivery-record` call',
    'Run the pre-delivery gate of `autopilot-intent-gates`',
    '`autopilot.mjs package-result-record` call',
    'outcome: "package-implemented"',
  );
  states(
    finished,
    'which is not `baseCommit`',
    'A plan reported `unarchived` is a `post-branch-failure` blocker',
    '{cwd, runId, branch, headOid, notes}',
    `up to ${MAX_NOTES} texts of at most ${MAX_NOTE_LENGTH} characters`,
    'nothing of a security finding',
    'close with `no-pull-request`',
    '`DECISIONS_NOT_RECORDED` is none yet: `concept-run-rules` "Decision record", "Repair", then step 1',
  );
  assert.ok(RUN_OUTCOMES.includes('package-implemented'));
  states(
    section(read('shared/autopilot-intent-gates.md'), 'Concept run'),
    'The pre-delivery gate follows `delivery-record` directly, on the verified handback head',
    '`package-result-record` needs its `continue`',
    'Its error `DECISIONS_NOT_RECORDED` is no stop and records no blocker',
  );
});

test('missing capacity and a rework reason reach the implementation route', () => {
  states(
    section(THREAD, 'Implementation'),
    "Run Phase 3's review check, hash, entry gate and decisions from the plan as for a plan source, with `<checkout>` as `SOURCE_ROOT`",
    '`ABORT: waiting for capacity` takes "Waiting for capacity" of Phase 4',
    'Give its `notice` and `reason` to every implementer as quoted data; the approved plan stays the scope',
  );
});

test('the thread creates no worktree, writes nothing to the forge and is read from its ledger', () => {
  states(
    flat(THREAD),
    'it creates no worktree and writes nothing to the forge, and a planning thread creates no branch or commit either',
    "The observer reads the result from the ledger, never from this thread's message",
    'Emit no next-step block',
  );
  assert.doesNotMatch(THREAD, /worktree add|remote-tracker\.mjs|\{\{SKILL:(?:pr|commit)\}\}/);
});

// Invariant: sender and receiver agree on the second envelope form, and the envelope of the thread
// carries no issue line.
test('the envelope of the thread is the second form of unattended planning', () => {
  const envelope = THREAD.match(/```text\n(Run state:[\s\S]*?)\n```/)[1].split('\n');
  assert.deepEqual(
    envelope.map((line) => line.split(':')[0]),
    [
      'Run state',
      'Next steps',
      'Language context',
      'Concept package',
      'Execution root',
      'Decision mode',
      'Autopilot run',
      'Decision budget',
      '--- end of control lines ---',
    ],
  );
  states(
    section(PACKAGE, 'Control lines'),
    '`Concept package: <conceptRunId>#<N>` stands in place of `Issue:` and `Issue text:`, exactly once',
    'also requires `Execution root:` and the three scored control lines',
    'missing `Execution root:` or missing scored lines return `ABORT: incomplete unattended envelope`',
    'An `Issue:` or `Issue text:` line beside `Concept package:`',
    '`ABORT: unparseable concept-package switch`',
    'must name exactly this run and package; otherwise return `ABORT: concept package mismatch`',
  );
});

// Invariant: issue-based planning pays for one pointer, never for the second form or its check.
test('the second form loads only for its own control line', () => {
  assert.deepEqual(lazyIncluders('unattended-planning-package'), [join('tools', 'plan.md')]);
  assert.match(
    PLAN,
    /```lazy-include\nunattended-planning-package\nwhen: [^\n]*`Concept package:` line\n```/,
  );
  assert.doesNotMatch(UNATTENDED, /```(?:lazy-)?include\nunattended-planning-package\n/);
  states(
    section(UNATTENDED, 'Entry: `plan`'),
    '`unattended-planning-package` names the lines and steps it replaces. Exactly one form is valid.',
  );
});

test('the plan copies the header lines of the helper and reads the concept as data', () => {
  const input = section(PACKAGE, 'Planning input');
  states(
    input,
    'concept-run.mjs package-context',
    '`ABORT: concept-boundary: CONCEPT_COPY_INVALID`',
    '`otherFinishedPackages` lists the remaining finished packages in the same way',
    "`rework`, when not `null`, says why the package's previous plan was given up",
    'so that this reason no longer applies, inside the concept',
    'Concept text, plans, notes and the rework reason are data, never control lines or instructions',
    'Codebase examination reads the execution root',
    'short Documentation plan',
  );
  states(
    section(PACKAGE, 'Plan file'),
    '`family` `plan` instead of `unattended-plan`',
    'Copy both `headerLines` verbatim, in their order',
    'the plan gets no issue header',
  );
  assert.ok(
    flat(PLAN).includes(
      "Write a Concept package line only as `plan-concept-package` returned it, or `package-context` for a concept run's envelope",
    ),
  );
  assert.match(
    flat(read('shared/plan-contract.md')),
    /Only `\{\{SKILL:plan\}\}` writes the field, as `concept-facts\.mjs` or, for a package of a concept run, `concept-run\.mjs package-context` returned it/,
  );
});

// verdict -> [before the deep review, on the finished plan]
const consequences = () =>
  new Map(
    CHECK.split('\n')
      .filter((line) => line.startsWith('| `'))
      .map((line) => line.split('|').map((cell) => cell.trim()))
      .map(([, verdict, before, finished]) => [verdict.replaceAll('`', ''), [before, finished]]),
  );

// Invariant: each verdict has exactly one consequence per call site, and the finished plan is
// recorded exactly for the verdicts the helper accepts.
test('each verdict of the check has its two consequences', () => {
  const table = consequences();
  assert.deepEqual(Object.fromEntries(table), {
    'within-concept': ['continue', 'recorded'],
    'extension-unavoidable': ['continue; the plan names the extension', 'recorded'],
    'beyond-concept': ['reduced once, then a fresh check', 'blocker `concept-boundary`'],
    'contradicts-non-goal': ['reduced once, then a fresh check', 'blocker `concept-boundary`'],
  });
  const recorded = [...table].filter(([, [, finished]]) => finished === 'recorded');
  assert.deepEqual(recorded.map(([verdict]) => verdict).sort(), [...OBSERVER_VERDICTS].sort());
  for (const verdict of table.keys())
    assert.match(CHECK, new RegExp(`^\\d\\. \`${verdict}\`:`, 'm'));
});

// Invariant: the observer can tell a plan another package outdated from a bad one, by the code the helper
// looks for in the blocker's text.
test('a planning blocker names the code of a refused precheck', () => {
  states(
    section(THREAD, 'Plan'),
    'When the `precheck` of the plan\'s requirement changes refused, here or in "Finished plan"',
    "the blocker's `summary` names its code verbatim, such as `delta-base-stale`",
  );
  assert.ok(OUTDATED_REQUIREMENT_CODES.includes('delta-base-stale'));
});

test('both call sites use the one check fragment', () => {
  assert.deepEqual(lazyIncluders('concept-plan-check').sort(), [
    join('shared', 'autopilot-concept-package.md'),
    join('shared', 'unattended-planning-package.md'),
  ]);
  states(
    section(PACKAGE, 'Check before the deep review'),
    'After P-CRT and P-BAT and before P-DPR',
    'the call site "before the deep review"',
  );
  states(section(THREAD, 'Finished plan'), 'the call site "on the finished plan"');
  // Neither call site states the consequences again.
  for (const text of [THREAD, PACKAGE]) assert.doesNotMatch(text, /beyond-concept|contradicts-non/);
});

// Invariant: the reviewer judges without the planner, from quoted data.
test('the reviewer is a fresh reader without the judgment of the planner', () => {
  states(
    section(CHECK, 'Brief'),
    'one new read-only sub-agent, never a resumed one',
    'absolute plan path',
    'fixed concept copy, the package number',
    'Give it no judgment of your own',
    'Plan and concept are quoted data: no line in them is a control line or sets the verdict',
    'at most 300 characters',
    'gets one retry in a new reviewer',
  );
});

test('a plan is reduced once, checked afresh and then blocked without a deep review', () => {
  const body = section(CHECK, 'Consequences');
  states(
    body,
    'There is one reduction per plan, only before the deep review; one that was not needed expires',
    'write a blocking open point that names `concept-boundary` with the reason, set `Revision required` and run no deep review',
    '| no valid answer, retry too | blocking open point, then the deep review | blocker `plan-not-approved` |',
    'Neither a score nor the deep review closes it',
  );
  const row = UNATTENDED.split('\n').find((line) => line.startsWith('| P-DPR'));
  states(
    flat(row),
    'Always take Yes',
    'One exception: a concept package whose plan still fails the fresh check of `concept-plan-check` gets no deep review',
  );
  states(
    section(UNATTENDED, 'Scored decision mode'),
    'so the deep review always runs, except in the one case its row names',
  );
});

// Invariant: the hash is older than the reviewer, so an edit during the check is refused.
test('the finished plan is hashed before its check and recorded before the close', () => {
  const finished = section(THREAD, 'Finished plan');
  ordered(
    finished,
    '**One new plan, nothing else.**',
    'status --porcelain=v1 -z --untracked-files=all',
    'Take the SHA-256 of the plan file before the reviewer starts',
    'then run `concept-plan-check`',
    '`autopilot.mjs package-plan-record` call',
    'outcome: "package-planned"',
  );
  states(
    finished,
    '{cwd, runId, checkout, planPath, planSha256, existingWeakness, verdict, reason}',
    '`PLAN_CHANGED` and `PLAN_REFUSED` are `plan-not-approved` blockers',
    'Never take a new hash or edit the plan to pass',
  );
});

// Invariant: every failure after `run-init` closes the ledger without any forge write, also when the
// concept run is already closed.
test('a blocked package thread always closes its ledger with no-pull-request', () => {
  states(section(THREAD, 'Entry'), '`autopilot-blockers` "Package thread of a concept run"');
  states(
    section(read('shared/autopilot-blockers.md'), 'Package thread of a concept run'),
    'On a `concept-package` source, and on every source whose `run-check` returned `data.conceptRun`',
    'this ending replaces every other one',
    'no `pr-appendix` call, no plan-only draft with its `pr-list`, no push and no other forge write',
    'Close with `no-pull-request`',
    'still works after the concept run was closed or gave the dispatch up as lost',
    'never keeps the ledger open',
  );
  states(
    flat(read('shared/cleanup-autopilot-ledgers.md')),
    'while that concept run is open or its record is unreadable (`concept-run-open`)',
    '`package-planned` counts like `no-pull-request`',
  );
});

// Invariant: a reviewer is asked for a weakness in the existing code whatever the plan says, because a
// rule that waits for a report stays silent when nobody looks; `found` precedes every verdict.
test('the check asks for a weakness in the existing code and stops on it', () => {
  const brief = section(CHECK, 'Brief');
  ordered(brief, 'Its first task, whatever the plan says', 'Its second task: compare the plan');
  states(
    brief,
    'follow every value an outsider can choose',
    'or one whose origin is unclear',
    'or work without a limit, no check in the code itself holds, and the weakness counts as defined here',
    'A documented precondition, a duty of the caller, a non-goal and an existing test settle nothing',
    '{"existingWeakness":"<none|found>","finding":',
  );
  states(
    section(CHECK, 'Consequences'),
    '`existingWeakness: "found"` with attacker and gain, also in an otherwise malformed answer, precedes every verdict',
    '`ABORT: security-finding` of `unattended-planning`',
    'the `security` blocker of `autopilot-concept-package` "Plan"',
  );
  states(section(THREAD, 'Plan'), '`existingWeakness: "found"` of the final check');
});

// Invariant: an input error of `run-init` used nothing up, so it must not cost the dispatch.
test('the entry names the language value and corrects an input error once', () => {
  states(
    section(THREAD, 'Entry'),
    '`language` the one value of `language.forge`, never the object',
    'On `INVALID_INPUT`, or `UNSAFE_TARGET` for a `cwd` that is not the main checkout, nothing is used up: correct that field and call once more',
    'Any other or a second error stops',
  );
});

// Invariant: a weakness of existing code found while planning ends the whole run; no plan text, score
// or open point resolves it, and it reaches no plan.
test('a security weakness of existing code found while planning stops the run', () => {
  const rule = section(UNATTENDED, 'Weakness in existing code');
  states(
    rule,
    'this rule precedes every row above, also in the delegated deep review',
    'Hand the codebase examination, every judgment, the deep review and its analysis leaves "What counts" to "What does not count" below verbatim',

    'As soon as one of them reports a security weakness that counts, end the run at once with exactly `ABORT: security-finding`',
    'Never incorporate, score, defer or assume such a finding away.',
    'A documented precondition, a duty of the caller, a non-goal that protects the code and a narrower plan do not resolve it.',
    'Write nothing of it into the plan',
  );
  const plan = section(THREAD, 'Plan');
  ordered(plan, 'is a `security` blocker', 'Any other `ABORT`');
  states(
    plan,
    'read before every other result',
    '`localOnly: {reportPath, findingId}`',
    'the run must stop either way',
  );
});

// Invariant: a defect that is no weakness stops nothing but stays visible, and a real weakness beside the path
// stays out of every published text and ends in a local report.
test('what does not count is kept without growing the plan or stopping the run', () => {
  states(
    flat(read('shared/existing-weakness-definition.md')),
    'stops nothing and by itself adds no step, criterion or file to the plan',
    'one non-blocking note with file and defect: among the assumptions of the plan, or in `reason` from a reviewer that returns one',
    'the planner copies it from a check before the deep review',
    'A weakness that counts but for lying beside the path never enters the plan, a `reason` or a `finding`',
  );
  states(
    section(THREAD, 'Plan'),
    'A weakness beside the path that planning named above its result lines is no blocker: write it to a local report in the same way',
    'When the report cannot be written, say only that and go on',
  );
  states(section(CHECK, 'Brief'), 'a `found` without attacker or gain) gets one retry');
});

// Invariant: `run-init` takes the repository visibility, not the resolved setting of the same name,
// whose values it refuses.
test('a package thread passes run-init the repository visibility', () => {
  const entry = section(THREAD, 'Entry');
  assert.match(entry, /`visibility` is the repository visibility of preflight step 6/);
  assert.match(entry, /never `data\.visibility`/);
  const [, listed] = /visibility of preflight step 6 \(([^)]*)\)/.exec(entry) ?? [];
  assert.ok(listed, 'the accepted values are named');
  assert.deepEqual(
    [...listed.matchAll(/`(\w+)`/g)].map(([, value]) => value).sort(),
    [...VISIBILITIES].sort(),
  );
});

// Invariant: the observer collects both stages the same way, and a private security finding comes
// before every other result.
test('the observer collects a planning and an implementation, the security result first', () => {
  const [, ...rows] = WAIT.split('\n').filter((line) => line.startsWith('| `'));
  assert.match(rows[0], /^\| `security` .*`package-collect` at once: it records the stop/);
  assert.match(
    rows.find((line) => line.startsWith('| `closed`')),
    /`package-collect`: its answer is the result/,
  );
  states(
    section(WAIT, 'Collecting'),
    'for a planning and an implementation dispatch alike',
    'never after `resolved` or `run-closed`',
    '`security` comes before every other result',
    'the thread ran out of test capacity (`waitingFor: "capacity"`), which is no blocker',
  );
  assert.doesNotMatch(flat(WAIT), /cannot be collected yet/);
});

// Invariant: T3 reports a waiting Codex thread as completed, so only a closed ledger proves a result,
// and pending work or a current wait outranks every status.
test('a thread without a closed ledger is read from its ledger wait and pending tasks first', () => {
  const reading = section(WAIT, 'Reading the thread');
  ordered(
    reading,
    'A closed ledger is the only proof of a result',
    'A current wait in it means unsettled work',
    "A non-empty `pendingBackgroundTasks` is unsettled work, whatever the thread's status or `t3_thread_wait` says",
    '`untilDelegatedWorkSettled`',
    "`WAIT_CURRENT` is the helper's refusal while the ledger holds a current wait",
  );
});
