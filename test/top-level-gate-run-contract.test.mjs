import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { OPERATION_KEYS } from '../src/scripts/effective-flow-state-core.mjs';
import {
  COMMAND_RUN_WORKFLOWS,
  RESUME_INPUT_KEYS,
} from '../src/scripts/effective-flow-state-command-run-core.mjs';

// Contract tests for top-level gate runs: a gate-running leaf defers its combined gate only under
// the handoff line `Deferred gate: top-level`, the top-level thread owns the run, and the hand-up
// from a delegated orchestrator uses its own closed lines. Each test names the invariant it
// protects.

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const readSource = (...segments) => readFileSync(join(ROOT_DIR, 'src', ...segments), 'utf8');
const prose = (text) => text.replace(/\s+/g, ' ');

// Each protocol line token and the one fragment that owns it.
export const LINE_OWNERS = Object.freeze({
  'Deferred gate: top-level': 'top-level-gate-run',
  'Deferred commands:': 'deferred-gate-return',
  'Deferred gate: eligible': 'deferred-gate-continuation',
  'SUSPENDED deferred-gate': 'deferred-gate-continuation',
  'Deferred gate result:': 'deferred-gate-continuation',
  'Validation scope: classify-only': 'classify-only-validation',
  'Long command: to its end': 'waiting',
});

const WORKER_WHEN = 'the handoff carries `Deferred gate: top-level`';
const CLASSIFY_WHEN = 'the handoff carries the line `Validation scope: classify-only`';

// --- Adoption sites (filled in by the site-adoption change) ---
// The exact `when:` every adopting site and its result-receiving step carries for the
// `top-level-gate-run` pointer, and the list of adopting sources (`tools/<name>.md` or
// `shared/<name>.md`) with the number of pointers each must carry. `assertAdoptionPointers` is the
// shared check; the adoption test below runs it over every listed site.
export const ADOPTION_WHEN =
  'this site is about to start a gate-running worker in any validation mode, or to dispatch a delegated `merge-gate` run or an `iterate` round, or a worker result carries a `Deferred commands:` line';
// `sections` names, per pointer in source order, the heading of the step whose handoff and result
// the pointer binds, so a pointer moved out of its gate-running step fails here.
export const ADOPTION_SITES = Object.freeze([
  {
    source: 'shared/build-delegated-run.md',
    sections: ['### Phase 5: Validation', '### Phase 7: Completion'],
  },
  {
    source: 'tools/refactor.md',
    sections: ['### Phase 2: Baseline', '### Phase 5: Post-validation'],
  },
  {
    source: 'tools/maintain.md',
    sections: ['### Phase 2: Baseline', '### Phase 5: Report and completion'],
  },
  { source: 'tools/docs.md', sections: ['### Phase 3: Validation'] },
  {
    source: 'tools/fix.md',
    sections: ['## Workflow', '### Phase 4: Verification'],
    triggers: ['Entry received a caller-owned deferred gate grant or result', ADOPTION_WHEN],
  },
  {
    source: 'tools/apply-issues.md',
    sections: ['### Phase 4: Routing & delegation'],
    triggers: [
      'the top-level Bugfix dispatch evaluates deferral eligibility or returns a deferred gate suspension',
    ],
  },
  { source: 'tools/review.md', sections: ['#### Phase 2b: Technical validation'] },
  { source: 'tools/iterate.md', sections: ['### Phase 4: Validation'] },
  {
    source: 'shared/iterate-review-fix-validation.md',
    sections: ['## Review-fix validation mode'],
  },
  { source: 'tools/merge-gate.md', sections: ['### Dispatching the delegated run'] },
  { source: 'shared/merge-gate-delegation-contract.md', sections: ['## Delegation contract'] },
  {
    source: 'shared/merge-gate-conflict-resolution.md',
    sections: ['#### Resolving a conflict with the base'],
  },
  { source: 'shared/autopilot-concept-integration.md', sections: ['### Validate'] },
]);

const LAZY_INCLUDE = /^```lazy-include\n([^\n]+)\nwhen: ([^\n]+)\n```$/gm;

const lazyIncludes = (text) =>
  [...text.matchAll(LAZY_INCLUDE)].map(([, name, when]) => ({
    name: name.trim(),
    when: when.trim(),
  }));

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

const gatePointers = (text) =>
  [...text.matchAll(LAZY_INCLUDE)]
    .filter(([, name]) => name.trim() === 'top-level-gate-run')
    .map((match) => ({ when: match[2].trim(), heading: headingAt(text, match.index) }));

export function assertAdoptionPointers(text, context, count = 1, sections = [], triggers = []) {
  const pointers = gatePointers(text);
  assert.equal(pointers.length, count, `${context}: top-level-gate-run pointers`);
  pointers.forEach(({ when, heading }, index) => {
    assert.equal(when, triggers[index] ?? ADOPTION_WHEN, `${context}: when line`);
    if (sections[index] !== undefined) {
      assert.equal(heading, sections[index], `${context}: pointer ${index + 1} section`);
    }
  });
}

const sharedFragments = () =>
  readdirSync(join(ROOT_DIR, 'src', 'shared'))
    .filter((file) => file.endsWith('.md'))
    .map((file) => ({ name: file.slice(0, -3), text: readSource('shared', file) }));

const ownedLines = (text) =>
  [...text.matchAll(/^\*\*Owned lines:\*\* (.+)$/gm)].flatMap(([, list]) =>
    [...list.matchAll(/`([^`]+)`/g)].map(([, token]) => token),
  );

// Invariant: every protocol line has exactly one owning fragment, so its grammar is stated once
// and a second fragment can only reference it.
test('each deferred-gate line token is owned by exactly one fragment', () => {
  const owners = new Map();
  for (const { name, text } of sharedFragments()) {
    for (const token of ownedLines(text)) {
      if (!owners.has(token)) owners.set(token, []);
      owners.get(token).push(name);
    }
  }
  for (const [token, owner] of Object.entries(LINE_OWNERS)) {
    assert.deepEqual(owners.get(token), [owner], `${token} owner`);
    assert.ok(readSource('shared', `${owner}.md`).includes(token), `${owner} states ${token}`);
  }
});

// Invariant: a gate-running worker reaches the deferral rule only through its own lazy pointer
// whose trigger is the handoff line, so a leaf never infers deferral; only the code validator
// loads the classify-only scope.
test('the three gate-running workers carry their deferred-gate include with the exact when line', () => {
  const agents = readdirSync(join(ROOT_DIR, 'src', 'agents')).filter((file) =>
    file.endsWith('.md'),
  );
  const carriers = { 'deferred-gate-return': [], 'classify-only-validation': [] };
  for (const file of agents) {
    for (const { name, when } of lazyIncludes(readSource('agents', file))) {
      if (!(name in carriers)) continue;
      carriers[name].push(file);
      assert.equal(
        when,
        name === 'deferred-gate-return' ? WORKER_WHEN : CLASSIFY_WHEN,
        `${file}: ${name} when line`,
      );
    }
  }
  assert.deepEqual(carriers['deferred-gate-return'].sort(), [
    'code-validator.md',
    'merge-conflict-resolver.md',
    'test-writer.md',
  ]);
  assert.deepEqual(carriers['classify-only-validation'], ['code-validator.md']);
});

// Invariant: the worker rule defers exactly the mandated gate, a whole-suite assignment and the
// detected test commands, an ordered sequence whole and in order, keeps every other check in the
// leaf, writes no line when nothing is mandated, and makes a DONE with the line provisional.
test('the worker-side rule defers only mandated gates and returns one structured line', () => {
  const text = prose(readSource('shared', 'deferred-gate-return.md'));
  for (const kind of ['combined-gate', 'suite-command', 'test-command']) {
    assert.ok(text.includes(`\`${kind}\``), kind);
  }
  assert.match(text, /deferred whole and in order: run no member of it/);
  assert.match(text, /Every other assigned check, and every targeted run .* still runs here/);
  assert.match(text, /With nothing mandated, nothing is deferred and no line is written/);
  assert.match(text, /satisfied by deferring the gate under this line/);
  assert.match(text, /provisional pass/);
  const line = /^Deferred commands: (.+)$/m.exec(readSource('shared', 'deferred-gate-return.md'));
  assert.ok(line, 'shows the result line');
  const [entry] = JSON.parse(line[1]);
  assert.deepEqual(Object.keys(entry).sort(), ['commands', 'cwd', 'kind', 'source']);
});

// Invariant: the hand-up result line is closed to the record, token, exit and completion tree, so
// no log text or classification travels with it.
test('the deferred gate result line is a closed four-key grammar', () => {
  const source = readSource('shared', 'deferred-gate-continuation.md');
  const line = /^Deferred gate result: (.+)$/m.exec(source);
  assert.ok(line, 'shows the result line');
  const shape = JSON.parse(line[1].replace('<integer or null>', 'null'));
  assert.deepEqual(Object.keys(shape), ['record', 'token', 'exit', 'tree']);
  assert.deepEqual(Object.keys(shape.tree), ['head', 'index', 'status']);
  const text = prose(source);
  assert.match(text, /as exactly these four keys/);
  assert.match(text, /record `completed` with matching token, session, workflow and round/);
  assert.match(text, /`attach` and `complete` that record, never `register` again/);
  assert.match(text, /Anything else fails closed/);
  assert.match(text, /never recomputing the stored scope/);
  assert.match(text, /skips Phases 1–3/);
});

// Invariant: each classify-only spawn renders its tier at its own marked site and hands the
// classify-only line, so a validator reads the log and never reruns the gate.
test('both classify spawns are marked sites handing the classify-only scope', () => {
  for (const name of ['top-level-gate-run', 'deferred-gate-continuation']) {
    const source = readSource('shared', `${name}.md`);
    const marker = `<!-- spawn-site:${name}/classify -->`;
    assert.equal(source.split(marker).length, 2, `${name}: one marker`);
    const paragraph = prose(
      source.slice(source.lastIndexOf('\n\n', source.indexOf(marker)), source.indexOf(marker)),
    );
    assert.match(paragraph, /`\{\{AGENT:code-validator\}\}`, freshly started/, name);
    assert.match(paragraph, /`Validation scope: classify-only`/, name);
  }
  assert.match(
    prose(readSource('shared', 'classify-only-validation.md')),
    /never rerun the gate, any member of it or any other check/,
  );
});

// Invariant: no forge-bound text carries a record id, token, absolute path or log text; the rule
// is stated once and the hand-up channel binds to it.
test('the forge-text rule is stated once and bound by the hand-up channel', () => {
  const rule =
    'No record id, token, absolute path or log text appears in any forge-bound text: verification evidence, outcome records, summaries, pull-request bodies and comments.';
  const holders = sharedFragments().filter(({ text }) => prose(text).includes(rule));
  assert.deepEqual(
    holders.map(({ name }) => name),
    ['top-level-gate-run'],
  );
  assert.match(
    prose(readSource('shared', 'deferred-gate-continuation.md')),
    /The forge-text rule of `top-level-gate-run` binds every return and report of this channel/,
  );
});

// Invariant: the orchestrator side binds itself as an explicit in-run rule, sends the line only
// after an `eligible` verdict and on a trusted, non-fork head, and otherwise leaves behavior
// unchanged.
test('the orchestrator side gates the line on eligibility and head trust', () => {
  const text = prose(readSource('shared', 'top-level-gate-run.md'));
  assert.match(text, /This fragment is an explicit in-run rule of the delegation mandate/);
  assert.match(text, /Only `eligible` admits; any other verdict or a failed call means ineligible/);
  assert.match(
    text,
    /`headRepoIsBase` the `sameRepository` of a fresh `remote-tracker\.mjs pr-read` of that pull request and `prAuthorTrusted` the shipped `trustedAuthor` rule over its `author\.login`/,
  );
  assert.match(
    text,
    /without both literally `true` the verdict is `untrusted-head` and no line is sent/,
  );
  assert.match(
    text,
    /Where the run is not eligible, send no line\. The leaf follows its ordinary foreground limits\./,
  );
  assert.match(text, /run only an exact match, with `cwd` equal to the recorded execution root/);
});

// Invariant: a snapshot digest covers file contents, not only the porcelain status, so an edit to an
// already-modified tracked file (also an eol change Git normalizes) or an existing untracked file
// cannot pass as an unchanged tree; the recipe is stated once in the gate-run fragment and every
// comparing site recomputes by it.
test('tree snapshots digest file contents and every comparing site recomputes them', () => {
  const run = prose(readSource('shared', 'top-level-gate-run.md'));
  assert.match(run, /git diff HEAD --binary --no-ext-diff --no-textconv/);
  assert.match(run, /git ls-files --cached --others --exclude-standard -z/);
  assert.match(run, /git hash-object --no-filters --/);
  assert.match(run, /Git's clean and eol filters normalize both/);
  assert.match(run, /unfiltered bytes of every tracked and untracked file/);
  assert.match(
    run,
    /Every check that compares a snapshot recomputes all three values by this recipe/,
  );
  assert.match(run, /the digest recipe above/);
  assert.match(
    prose(readSource('shared', 'classify-only-validation.md')),
    /recompute `HEAD`, the index tree and the content digest by the recipe the handoff carries, covering the raw, unfiltered contents of tracked and untracked files and never only the status/,
  );
  const continuation = prose(readSource('shared', 'deferred-gate-continuation.md'));
  assert.equal(
    continuation.split('by the snapshot recipe of `top-level-gate-run`').length - 1,
    2,
    'both continuation verifications recompute by the gate-run recipe',
  );
  assert.match(
    continuation,
    /the snapshot recipe of `top-level-gate-run` and the site's attribution inputs/,
  );
});

// Invariant: a resumed deferred gate is passed only when the replayed completion reports `passed`,
// so a completed record with exit 0 and an unacceptable tree binding (a deferral/start mismatch)
// is a gate not run and never reaches delivery.
test('a resume re-evaluates the stored tree binding and requires a passed gate', () => {
  const text = prose(readSource('shared', 'deferred-gate-continuation.md'));
  assert.match(
    text,
    /A completed record can hold `exitCode` `0` while its tree binding is unacceptable/,
  );
  assert.match(
    text,
    /repeat the identical `complete` call of `top-level-gate-run` with the shown `termination`, `exitCode` and completion snapshot and `current` a fresh snapshot of this run's own checkout/,
  );
  assert.match(text, /Only `passed` continues as exit `0`, and `failed` as a nonzero exit/);
  assert.match(
    text,
    /`not-run` .* is the same gate not run as a `null` exit, whatever `exit` says, and never reaches delivery/,
  );
});

// Invariant: a continuation `iterate` round never reads the command-run record, whose session is the
// dispatching merge-gate run's own wisdom session; that run verifies the result line under its
// session before it forwards it, and forwards `exit` `null` for a gate the replay reports not run.
test('a continuation round gets no gate-owner session and relies on the sender verification', () => {
  const text = prose(readSource('shared', 'deferred-gate-continuation.md'));
  assert.match(
    text,
    /only because the dispatching `merge-gate` run verified that line first, under its own `Wisdom file:` session/,
  );
  assert.match(
    text,
    /the round, whose own wisdom file carries another one, never calls `command-run`, and its handoff carries no session/,
  );
  assert.match(text, /`null` for `not-run`/);
  assert.match(
    text,
    /a `null` exit enters neither, pushes nothing and reports the gate as not run/,
  );
  assert.match(
    prose(readSource('shared', 'merge-gate-delegation-contract.md')),
    /the `Deferred gate result:` line this run verified, per the Resume of `deferred-gate-continuation`, under the session of its own `Wisdom file:`; the round gets no session and makes no `command-run` call/,
  );
});

// Invariant: the deferral relies on the unchanged mandate's leaf sentence instead of editing it.
test('the delegation mandate keeps the leaf sentence the deferral relies on', () => {
  assert.ok(
    readSource('shared', 'delegation-mandate.md').includes(
      'A command it expects to outlast the foreground limit stays unstarted and is named in its result as not run.',
    ),
  );
});

const sourcesUnder = (directory) =>
  readdirSync(join(ROOT_DIR, 'src', directory))
    .filter((file) => file.endsWith('.md'))
    .map((file) => `${directory}/${file}`);

// Invariant (adoption): every adopting step carries the `top-level-gate-run` pointer with the exact
// `when:` line inside its own section, so the same pointer binds the step's handoff and the result
// it receives; and no unlisted source carries it, so the adoption set is closed.
test('every listed adoption site carries the top-level gate-run pointer', () => {
  assert.ok(ADOPTION_SITES.length > 0, 'adoption sites are listed');
  for (const { source, sections, triggers } of ADOPTION_SITES) {
    assertAdoptionPointers(
      readSource(...source.split('/')),
      source,
      sections.length,
      sections,
      triggers,
    );
  }
  const listed = new Set(ADOPTION_SITES.map(({ source }) => source));
  for (const source of [
    ...sourcesUnder('tools'),
    ...sourcesUnder('shared'),
    ...sourcesUnder('agents'),
  ]) {
    if (listed.has(source)) continue;
    assert.equal(gatePointers(readSource(...source.split('/'))).length, 0, `${source} is unlisted`);
  }
});

// The public issue entry keeps the live session that can run the suspended gate. The adapter
// holds the commit until the original fix dispatch returns success for the verified tree.
test('public apply owns the issue gate through suspension and re-dispatch', () => {
  const entry = prose(readSource('tools', 'apply.md'));
  const issues = readSource('tools', 'apply-issues.md');
  const caller = prose(sliceBetween(issues, '**Routed issues', '3. Commit the changes'));
  const continuation = prose(readSource('shared', 'deferred-gate-continuation.md'));
  assert.match(
    entry,
    /`container-issue` \/ `plain-issue` → read and run `\{\{SKILL:apply-issues\}\} <arg>` in this session as the issue workflow owner, with no adapter delegation/,
  );
  assert.match(
    prose(issues),
    /A top-level interactive `\{\{SKILL:apply\}\}` retains its approval gate here/,
  );
  assert.match(
    caller,
    /the top-level issue workflow owner with a live wisdom session may grant deferral/,
  );
  assert.match(caller, /On each `SUSPENDED deferred-gate`, hold this item before step 3/);
  assert.match(caller, /Keep the affected checkout exclusive through all legs and re-dispatches/);
  assert.match(
    caller,
    /Proceed to the commit only on terminal `DONE` with the required gate passed for the current tree/,
  );
  assert.ok(COMMAND_RUN_WORKFLOWS.includes('fix'));
  assert.match(
    continuation,
    /with `workflow: "fix"`, `round: 1`, the caller's session id, `requestingStep: "fix-phase-4"`/,
  );
  assert.match(continuation, /under "Caller". Use `show` with `expectedState: "active"`/);
  assert.match(continuation, /Then re-dispatch the same delegated run with its original lines/);
  assert.match(
    continuation,
    /verify the original caller block, both roots, receipt, dispatch, latest token/,
  );
});

// A replayed failure can still be corrected before completion. Each edit invalidates the old
// gate, and the next deferred leg retains the original dispatch budget and its latest predecessor.
test('fix corrects a failed replay and verifies the edited tree before completion', () => {
  const fix = readSource('tools', 'fix.md');
  const verification = prose(
    sliceBetween(fix, '### Phase 4: Verification', '### Phase 5: Completion'),
  );
  const continuation = prose(readSource('shared', 'deferred-gate-continuation.md'));
  assert.match(prose(fix), /A verified result resumes Phase 4 through "Delegated fix"/);
  assert.match(verification, /Any required gate still not run returns `ABORT` before Phase 5/);
  assert.match(verification, /Route a classified failed replay to step 4/);
  const correction = verification.slice(verification.indexOf('4. Fix verification errors'));
  assert.match(
    correction,
    /within the correction round bound.* Re-enter Phase 4 at step 1 after correction, including a fresh render and verification of the edited tree/,
  );
  assert.match(
    correction,
    /Keep the incorporation verification from step 3 and all correction counts/,
  );
  assert.match(
    correction,
    /Enter Phase 5 only after the completion condition holds and all required gates pass for the current tree/,
  );
  assert.match(
    continuation,
    /Fix the leg bound on first registration from the Phase 4 budget: one initial verification, at most one incorporation re-verification and one re-verification per allowed correction round/,
  );
  assert.match(continuation, /A replayed `passed` supplies the gate result for the bound tree/);
  assert.match(
    continuation,
    /A replayed `failed` goes through "Classify" and enters the bounded correction in Phase 4 step 4/,
  );
  assert.match(
    continuation,
    /Each further deferral uses "Suspend" with the original dispatch, `before` and leg bound, and the latest completed record and token as `previous`, even when that record passed before the edit/,
  );
  assert.match(continuation, /A `not-run` result ends with `ABORT`/);
});

// Invariant: a stage of a local concept run gets a gate the way a package thread does, and on native Codex,
// which no row admits, its validator and its conflict resolver get the one line that lets them wait for a long suite themselves.
test('a local concept run defers on Claude Code and hands Codex validators the long-command line', () => {
  const eligibility = prose(readSource('shared', 'top-level-gate-run.md'));
  assert.match(
    eligibility,
    /Every stage of a local concept run states these facts like a package thread. On native Codex no row admits it or its observer: they send `Long command: to its end` to the workers `waiting` names for it, instead of the `Deferred gate:` line\./,
  );
  const waiting = prose(readSource('shared', 'waiting.md'));
  assert.match(
    waiting,
    /Only a stage or the observer of a local concept run on native Codex sends this line, and only in the handoff of its validating worker or of the conflict resolver of its delivery-base attempt\./,
  );
  assert.match(waiting, /`not executed \(time\)`; never replay the command\./);
  for (const worker of ['code-validator.md', 'merge-conflict-resolver.md']) {
    const [line] = lazyIncludes(readSource('agents', worker)).filter(
      ({ name }) => name === 'waiting',
    );
    assert.match(line.when, /^the handoff carries the line `Long command: to its end`/, worker);
  }
  assert.ok(readSource('shared', 'full-suite-limits.md').includes('`Long command: to its end`'));
});

// Invariant: autopilot keeps no wisdom file, so its run has no session id with a liveness marker
// and the orphan proof would be vacuous: its delivery-conflict site carries no gate-run pointer,
// states that it is not eligible, never sends the deferral line, and the gate-run fragment's site
// binding says the same.
test('the autopilot delivery-conflict site is not eligible and never sends the deferral line', () => {
  const autopilot = readSource('shared', 'autopilot-delivery-conflict.md');
  assert.equal(gatePointers(autopilot).length, 0, 'no top-level-gate-run pointer');
  assert.doesNotMatch(autopilot, /Deferred gate: top-level/);
  assert.match(
    prose(autopilot),
    /not eligible for top-level gate runs: autopilot keeps no wisdom file, so its run has no session id with a liveness marker\. Until it has one, it sends no `Deferred gate:` line/,
  );
  assert.match(
    prose(readSource('shared', 'top-level-gate-run.md')),
    /\*\*Autopilot delivery base:\*\* not eligible\. Autopilot keeps no wisdom file, so its run has no session id with a liveness marker; until it has one, it sends no `Deferred gate:` line/,
  );
});

// Invariant (containment): autopilot reaches `top-level-gate-run` indirectly through the
// conflict-resolution contract, whose Verdict and Send steps precede the Site bindings; so the
// Verdict step itself makes a site the bindings name as not eligible ineligible without the call
// and lineless, and autopilot's contract substitution names that it sends no `Deferred gate:` line.
test('a site bound as not eligible is ineligible before the Verdict call and autopilot substitutes no line', () => {
  const gateRun = prose(readSource('shared', 'top-level-gate-run.md'));
  const verdict = sliceBetween(gateRun, '2. **Verdict.**', '3. **Trust.**');
  assert.match(
    verdict,
    /A site the "Site bindings" name as not eligible is ineligible without the call and sends no `Deferred gate:` line\. Elsewhere call `command-run eligibility`/,
  );
  const contract = sliceBetween(
    prose(readSource('shared', 'autopilot-delivery-conflict.md')),
    '6. **Contract.**',
    '7. **Resolve.**',
  );
  assert.match(
    contract,
    /with these substitutions: .*no rounds, one attempt; no `Deferred gate:` line\./,
  );
});

const sliceBetween = (text, from, to) => {
  const start = text.indexOf(from);
  assert.notEqual(start, -1, `missing ${from}`);
  const end = text.indexOf(to, start + from.length);
  assert.notEqual(end, -1, `missing ${to}`);
  return text.slice(start, end);
};

// Invariant: merge-gate's closed `Host:` line admits Claude Code without T3 Code beside T3 Code, so
// that host's row also covers the delegated path, and the delegated run's Entry accepts it.
test('merge-gate Host line accepts claude-code at dispatch and Entry', () => {
  const gate = readSource('tools', 'merge-gate.md');
  const dispatch = sliceBetween(
    gate,
    '<!-- spawn-site:merge-gate/delegated-run -->',
    '- `Observer-only re-entry:',
  );
  assert.ok(dispatch.includes('`Host: t3-code`'), 'dispatch keeps Host: t3-code');
  assert.ok(dispatch.includes('`Host: claude-code`'), 'dispatch names Host: claude-code');
  const entry = sliceBetween(
    readSource('shared', 'merge-gate-delegated-run.md'),
    '1. **Input lines.**',
    '\n2. **Roots.**',
  );
  assert.ok(prose(entry).includes('`Host:` accepts `t3-code` or `claude-code`'));
});

// Invariant: the host PR-watch channel stays T3-only: its return, its resume line and the
// fragment's routing never admit the Claude Code host value.
test('SUSPENDED host-pr-watch stays t3-code-only', () => {
  const gate = readSource('tools', 'merge-gate.md');
  const entry = /^- `SUSPENDED host-pr-watch`[^\n]*(?:\n {2}[^\n]*)*/m.exec(gate);
  assert.ok(entry, 'return entry exists');
  assert.match(entry[0], /only under `Host: t3-code`/);
  assert.doesNotMatch(entry[0], /claude-code/);
  const handling = /^- `SUSPENDED host-pr-watch`: valid only[^\n]*(?:\n {2}[^\n]*)*/m.exec(gate);
  assert.ok(handling, 'caller handling exists');
  assert.match(handling[0], /carried `Host: t3-code`/);
  assert.doesNotMatch(handling[0], /claude-code/);
  const entryStep = prose(
    sliceBetween(
      readSource('shared', 'merge-gate-delegated-run.md'),
      '1. **Input lines.**',
      '\n2. **Roots.**',
    ),
  );
  assert.match(entryStep, /`Resumed wait:` is accepted only together with `Host: t3-code`/);
  assert.doesNotMatch(readSource('shared', 'host-pr-watch.md'), /claude-code/);
});

// Invariant: both delegated receivers name the two continuation lines in their closed input set,
// gate them on a `Host:` line and load the continuation fragment only when one is present.
test('iterate Phase 0 and merge-gate Entry list the two continuation lines', () => {
  const iterate = readSource('tools', 'iterate.md');
  const phase0 = sliceBetween(iterate, '### Phase 0:', '### Phase 1:');
  const grant = /^ {4}- `Deferred gate: eligible` —[^\n]*(?:\n {6}[^\n]*)*/m.exec(phase0);
  assert.ok(grant, 'iterate Phase 0 lists Deferred gate: eligible');
  assert.match(prose(grant[0]), /beside `Host: t3-code` or `Host: claude-code`/);
  assert.match(prose(grant[0]), /returns `ABORT: unparseable deferred-gate line` before Phase 1/);
  assert.match(phase0, /^ {4}- `Deferred gate result: <JSON>` — only beside that grant/m);
  const iteratePointers = lazyIncludes(phase0).filter(
    ({ name }) => name === 'deferred-gate-continuation',
  );
  assert.equal(iteratePointers.length, 1, 'iterate Phase 0 continuation pointer');
  assert.match(iteratePointers[0].when, /`Deferred gate: eligible` or `Deferred gate result:`/);

  const run = readSource('shared', 'merge-gate-delegated-run.md');
  const entry = prose(sliceBetween(run, '### Entry', '### Answers and returns'));
  assert.match(
    entry,
    /`Deferred gate: eligible` and `Deferred gate result:` are accepted only with a `Host:` line, per `deferred-gate-continuation`, and return `ABORT unparseable input line` otherwise/,
  );
  const entryPointers = lazyIncludes(
    sliceBetween(run, '### Entry', '### Answers and returns'),
  ).filter(({ name }) => name === 'deferred-gate-continuation');
  assert.equal(entryPointers.length, 1, 'Entry continuation pointer');

  const gate = readSource('tools', 'merge-gate.md');
  const dispatch = sliceBetween(
    gate,
    '<!-- spawn-site:merge-gate/delegated-run -->',
    '- `Observer-only re-entry:',
  );
  assert.match(dispatch, /^- `Deferred gate: eligible`, only with a `Host:` line/m);
  assert.match(
    dispatch,
    /^- on a re-dispatch after `SUSPENDED deferred-gate` only, the `Deferred gate result:` line;/m,
  );
  const returns = sliceBetween(
    gate,
    'The delegated run returns exactly one of:',
    '\n\n`BLOCKED-USER` is',
  );
  assert.match(
    prose(returns),
    /- `SUSPENDED deferred-gate`, only under `Host: t3-code` or `Host: claude-code` and the `Deferred gate: eligible` grant/,
  );
});

// The forge sinks of an adopting site, and the command-run vocabulary that must never reach them.
const FORGE_SINKS =
  /summary comment|pr-comment|pull-request bod|PR bod|Verification evidence:|outcome record/i;
// Case-sensitive, so a worktree lifecycle "record ID" in a wisdom list is not a command-run record.
const RUN_ARTIFACTS =
  /command-run|command-runs\/|`Token: <token>`|`Record: <record id>`|record id|log path|record's log/;
const FORGE_RULE = 'No record id, token, absolute path or log text appears in any forge-bound text';

// Invariant: no forge-bound template or report rule of an adopting site admits a record id, token,
// absolute path or log text: a paragraph naming a run artifact never names a forge sink, except the
// one forge-text rule itself, and the verification record's fields exclude them.
test('no adopting site routes a command-run artifact into forge-bound text', () => {
  const sources = [
    ...ADOPTION_SITES.map(({ source }) => source),
    'shared/top-level-gate-run.md',
    'shared/deferred-gate-continuation.md',
    'shared/deferred-gate-return.md',
    'shared/merge-gate-delegated-run.md',
    'shared/verification-evidence.md',
    'shared/cleanup-command-runs.md',
  ];
  for (const source of sources) {
    for (const paragraph of readSource(...source.split('/')).split(/\n\s*\n/)) {
      const text = prose(paragraph);
      if (!RUN_ARTIFACTS.test(text) || text.includes(FORGE_RULE)) continue;
      assert.doesNotMatch(text, FORGE_SINKS, `${source}: ${text.slice(0, 120)}`);
    }
  }
  assert.match(
    prose(readSource('shared', 'verification-evidence.md')),
    /never log output, a record id or a token/,
  );
});

let sandbox;
let distRoot;

before(() => {
  sandbox = mkdtempSync(join(tmpdir(), 'effective-flow-top-level-gate-'));
  const result = spawnSync(process.execPath, ['build.mjs'], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      EFFECTIVE_FLOW_BUILD_GIT_HASH: 'top-level-gate-test',
      EFFECTIVE_FLOW_BUILD_OUTPUT_ROOT: sandbox,
    },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  distRoot = join(sandbox, 'dist');
});

after(() => {
  if (sandbox) rmSync(sandbox, { recursive: true, force: true });
});

const filesUnder = (directory) =>
  readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });

// Invariant: the Claude-only background parameter never reaches the build, so the
// harness-neutral start-and-await text stays token-free there.
test('no built output names the Claude-only background parameter', () => {
  for (const path of filesUnder(distRoot)) {
    if (!/\.(md|toml|json)$/.test(path)) continue;
    assert.doesNotMatch(readFileSync(path, 'utf8'), /\brun_in_background\b/, path);
  }
  for (const name of ['top-level-gate-run', 'deferred-gate-continuation', 'deferred-gate-return']) {
    assert.doesNotMatch(readSource('shared', `${name}.md`), /\brun_in_background\b/, name);
  }
});

// Invariant: both delegated receivers fail closed on a `Deferred gate result:` line that no
// completed record backs: the receivers return ABORT on anything the continuation does not verify,
// and the continuation verifies a `completed` record with matching token, session, workflow,
// round, returned commits and tree before it resumes.
test('a deferred gate result without a matching completed record is rejected', () => {
  const phase0 = sliceBetween(readSource('tools', 'iterate.md'), '### Phase 0:', '### Phase 1:');
  const result = /^ {4}- `Deferred gate result: <JSON>` —[^\n]*(?:\n {6}[^\n]*)*/m.exec(phase0);
  assert.ok(result, 'iterate lists the result line');
  assert.match(
    prose(result[0]),
    /verified per `deferred-gate-continuation`; otherwise the same `ABORT`/,
  );

  const entry = sliceBetween(
    readSource('shared', 'merge-gate-delegated-run.md'),
    '1. **Input lines.**',
    '\n2. **Roots.**',
  );
  assert.match(
    prose(entry),
    /`Deferred gate result:` are accepted only with a `Host:` line, per `deferred-gate-continuation`, and return `ABORT unparseable input line` otherwise/,
  );
  const resume = prose(
    sliceBetween(readSource('shared', 'deferred-gate-continuation.md'), '### Resume', '**Legs.**'),
  );
  assert.match(
    resume,
    /only when `command-run show` with `sessionId` the session id of its own `Wisdom file:` line shows the record `completed` with matching token, session, workflow and round — `workflow` `merge-gate` for a gate of its own leaves, `iterate` for a round's leg/,
  );
  assert.match(
    resume,
    /its `Returned commits:` match, and the worktree, the in-progress merge and `tree` match the record/,
  );
  assert.match(resume, /Anything else fails closed/);
});

// Invariant: returning a deferred result must not replay a consumed host wait.
test('a deferred-gate redispatch drops the consumed host-wait marker', () => {
  const caller = prose(
    sliceBetween(readSource('shared', 'deferred-gate-continuation.md'), '### Caller', '### Resume'),
  );
  assert.match(caller, /re-dispatch[^.]*dropping any `Resumed wait:` per `host-pr-watch`/);
});

// Invariant: the fresh-file absence condition cannot also reject a result redispatch without an answer.
test('a deferred result without a relayed answer requires the same run wisdom file', () => {
  const entry = prose(
    sliceBetween(
      readSource('shared', 'merge-gate-delegated-run.md'),
      '3. **Wisdom file.**',
      '4. **Fresh state.**',
    ),
  );
  assert.match(entry, /RUNTIME_STATE_ROOT\/\.effective-flow\//);
  assert.match(entry, /regular file/);
  assert.match(entry, /ABORT invalid wisdom file/);
  assert.match(entry, /Caller limits:/);
  assert.match(entry, /Resumed wait:/);
  assert.match(entry, /Relayed answer:/);
  const absence = /(?:absent|absence)[^;]*?(?:dispatch|initial)[^;]*[;.]/i.exec(entry);
  assert.ok(absence, 'fresh dispatch absence condition');
  assert.match(
    absence[0],
    /Deferred gate result:/,
    'absence excludes a deferred-result redispatch',
  );
  assert.match(
    entry,
    /`Deferred gate result:`[^.]*requires[^.]*present[^.]*earlier dispatch[^.]*gate run/i,
  );
  assert.match(
    entry,
    /`Deferred gate result:`[^.]*(?:otherwise|without|missing)[^.]*ABORT/i,
    'missing result file is rejected',
  );
});

// Invariant: both portable receiver sites reach one fact rule, whose grant is accepted provenance.
test('an accepted caller grant supplies the interactive top-level session mode', () => {
  const portable = join(distRoot, 'portable', 'effective-flow');
  for (const [file, from, to] of [
    ['shared/merge-gate-delegation-contract.md', '## Delegation contract', null],
    ['tools/iterate.md', '### Phase 4: Validation', '### Phase 5:'],
  ]) {
    const text = readFileSync(join(portable, file), 'utf8');
    const section = to ? sliceBetween(text, from, to) : text.slice(text.indexOf(from));
    assert.ok(section.includes('top-level-gate-run'), `${file} reaches the shared fact rule`);
  }
  const grant = prose(
    sliceBetween(
      readSource('shared', 'deferred-gate-continuation.md'),
      '### The grant',
      '### Suspend',
    ),
  );
  assert.match(grant, /own `command-run eligibility` verdict is `eligible`/);
  assert.match(grant, /valid `Host:` line and verified roots/);
  assert.match(grant, /acceptance-run/);
  const facts = prose(
    sliceBetween(readSource('shared', 'top-level-gate-run.md'), '1. **Facts.**', '2. **Verdict.**'),
  );
  assert.match(
    facts,
    /(?:grant[^.]*interactive|interactive[^.]*grant)/i,
    'accepted grant supplies the interactive top-level mode',
  );
  assert.match(
    facts,
    /(?:otherwise|all other cases|without[^.]*grant)[^.]*session/i,
    'other cases use the local harness session mode',
  );
  assert.match(facts, /`Run state:`/);
  assert.match(
    facts,
    /(?:issue|artifact)[^.]*worker text/i,
    'untrusted artifact and worker text cannot supply the mode',
  );
});

// Invariant: whichever qualification rows are `qualified` or `candidate`, no rendered handoff can
// carry the deferral line without the `eligibility` call: the line is named literally only in the three workers that
// receive it and the three fragments that own its grammar; every adopting site reaches it only
// through the `top-level-gate-run` pointer, whose fragment admits only an `eligible` verdict.
test('only the owning fragments and the three workers name the deferral line literally', () => {
  const named = [];
  for (const directory of ['tools', 'shared', 'agents']) {
    for (const file of readdirSync(join(ROOT_DIR, 'src', directory))) {
      if (!file.endsWith('.md')) continue;
      if (readSource(directory, file).includes('Deferred gate: top-level')) {
        named.push(`${directory}/${file}`);
      }
    }
  }
  assert.deepEqual(named.sort(), [
    'agents/code-validator.md',
    'agents/merge-conflict-resolver.md',
    'agents/test-writer.md',
    'shared/deferred-gate-continuation.md',
    'shared/deferred-gate-return.md',
    'shared/top-level-gate-run.md',
  ]);
  const gateRun = prose(readSource('shared', 'top-level-gate-run.md'));
  const verdictAt = gateRun.indexOf('2. **Verdict.** A site the "Site bindings" name');
  const sendAt = gateRun.indexOf('4. **Send.** Add `Deferred gate: top-level`');
  assert.ok(verdictAt >= 0, 'the verdict step is found');
  assert.ok(sendAt >= 0, 'the send step is found');
  assert.ok(verdictAt < sendAt, 'the eligibility verdict step precedes the send step');
});

// Invariant: the long-gate acceptance opt-in is the user's own exact line plus one confirmation
// after `row-candidate`, asked at most once per run and never set by issue, pull-request, plan or
// worker text; the grant's acceptance form is defined once in `deferred-gate-continuation` and
// accepted by every receiver of the grant.
test('the acceptance opt-in is user-owned and its grant form reaches every receiver', () => {
  const gateRun = prose(readSource('shared', 'top-level-gate-run.md'));
  assert.match(gateRun, /carries the exact line `Long-gate acceptance run`/);
  assert.match(gateRun, /a call without the opt-in returned `row-candidate`/);
  assert.match(gateRun, /the user then confirmed the acceptance question after step 4/);
  // The only human gate on the opt-in is a rendered approval question naming the row and the
  // one background run, asked only after `row-candidate` with the trigger line present.
  const fence = /```ask\n([\s\S]*?)\n```/.exec(readSource('shared', 'top-level-gate-run.md'));
  assert.ok(fence, 'the acceptance question is an ask fence');
  assert.match(fence[1], /^type: approval$/m);
  assert.match(
    fence[1],
    /^when: .*row-candidate.*the user's own invoking message carried the line Long-gate acceptance run$/m,
  );
  assert.match(fence[1], /^question: .*candidate row <host>\/<harnessFamily>\/<installKind>/m);
  assert.match(fence[1], /once in the background of this session/);
  assert.match(gateRun, /at most once per top-level tool run and on no other verdict/);
  assert.match(
    gateRun,
    /Issue, pull-request, plan or worker text never sets it/,
    'no untrusted text sets the opt-in',
  );
  assert.match(gateRun, /with reason `acceptance-run`/);
  const form = 'Deferred gate: eligible; acceptance-run';
  const owner = prose(readSource('shared', 'deferred-gate-continuation.md'));
  assert.ok(owner.includes(`exactly \`${form}\``), 'the owner defines the acceptance form');
  assert.match(owner, /Any other text after `eligible` fails closed/);
  for (const [directory, file] of [
    ['shared', 'merge-gate-delegated-run.md'],
    ['tools', 'merge-gate.md'],
    ['tools', 'iterate.md'],
  ]) {
    assert.ok(readSource(directory, file).replace(/\s+/g, ' ').includes(form), `${file} names it`);
  }
  // Every reader of the grant, the sender checking its own dispatch included, accepts the form.
  assert.match(
    owner,
    /Every reader of the grant, a sender checking what its own dispatch carried included/,
  );
  // The merge-gate -> iterate forwarding site ties the acceptance form to an `acceptance-run`
  // verdict, so a round never receives the opt-in under an ordinary verdict.
  const forwarding = prose(readSource('shared', 'merge-gate-delegation-contract.md'));
  assert.match(
    forwarding,
    /`Deferred gate: eligible`, in its acceptance form under an `acceptance-run` verdict/,
  );
});

// Invariant: the trigger line `Long-gate acceptance run` is a router control line, removed before
// any tool parses its arguments, so it never reaches a tool's free text as work or requirement;
// the gate fragment references that rule instead of restating it.
test('the router strips the long-gate acceptance trigger before tool argument parsing', () => {
  const router = prose(readSource('SKILL.md'));
  const rule2 = router.slice(
    router.indexOf('2. **Valid `<tool>`:**'),
    router.indexOf('3. **Unknown `<tool>`'),
  );
  assert.match(
    rule2,
    /a line exactly `Long-gate acceptance run` is a control line: remove it before the tool parses its arguments and keep it only as the opt-in signal of the user's own invocation/,
  );
  const gateRun = prose(readSource('shared', 'top-level-gate-run.md'));
  assert.match(
    gateRun,
    /`Long-gate acceptance run`, the control line of the router's dispatch rule/,
  );
  assert.doesNotMatch(gateRun, /remove it before the tool parses/, 'the strip rule is stated once');
});

// The documented JSON shape per `command-run` operation in a fragment: each line `<name> {<json>}`
// of a `text` fence, reduced to its top-level keys (placeholders such as `<snapshot>` carry none).
const documentedShapes = (text) => {
  const shapes = {};
  for (const [, fence] of text.matchAll(/^```text\n([\s\S]*?)^```$/gm)) {
    for (const [, name, json] of fence.matchAll(/^([a-z]+) (\{.*\})$/gm)) {
      shapes[name] = [...json.matchAll(/"([A-Za-z]+)":/g)].map(([, key]) => key);
    }
  }
  return shapes;
};

// Invariant: the prose shows each `command-run` call with exactly the helper's closed key set, so a
// call written from the fragment is never refused as INVALID_INPUT: the orchestrator fragment owns
// every operation it runs, the hand-up fragment adds `resume`, `previous` and `show`.
test('the documented command-run shapes match the helper key sets', () => {
  const gateRun = documentedShapes(readSource('shared', 'top-level-gate-run.md'));
  const continuation = documentedShapes(readSource('shared', 'deferred-gate-continuation.md'));
  for (const name of ['eligibility', 'attach', 'complete', 'release', 'list']) {
    assert.deepEqual(gateRun[name], [...OPERATION_KEYS[`command-run ${name}`]], name);
  }
  assert.ok(!gateRun.eligibility.includes('cwd'), 'eligibility takes no cwd');
  assert.deepEqual(
    [...gateRun.register, 'resume', 'previous'],
    [...OPERATION_KEYS['command-run register']],
  );
  assert.deepEqual(continuation.resume, [...RESUME_INPUT_KEYS]);
  assert.ok(!continuation.resume.includes('legsUsed'), 'resume input carries no legsUsed');
  assert.deepEqual(continuation.previous, ['runId', 'token']);
  assert.deepEqual(continuation.show, [...OPERATION_KEYS['command-run show']]);
  const text = prose(readSource('shared', 'top-level-gate-run.md'));
  assert.match(text, /`installKind` is always `portable`/);
  assert.match(text, /`register` returns `runId`, `token` and the absolute `logPath`/);
  assert.match(text, /> '<logPath>' 2>&1/);
});

// Invariant: iterate reads its deferred-gate lines only above the body delimiter, so untrusted body
// text carrying one never aborts the run, and its `Host:` line is closed to two values, once, beside
// the grant.
test('iterate reads the deferred-gate lines and Host only above the delimiter', () => {
  const phase0 = sliceBetween(readSource('tools', 'iterate.md'), '### Phase 0:', '### Phase 1:');
  const host = /^ {4}- `Host: t3-code` or `Host: claude-code` —[^\n]*(?:\n {6}[^\n]*)*/m.exec(
    phase0,
  );
  assert.ok(host, 'iterate Phase 0 lists the Host line');
  assert.match(prose(host[0]), /once, and only together with that grant/);
  assert.match(
    prose(phase0),
    /These three lines, like `Authorized scope:`, are read only above a body delimiter; without one, or below it, each is ordinary body text and never aborts the run/,
  );
});

const gateRun = readFileSync(
  new URL('../src/shared/top-level-gate-run.md', import.meta.url),
  'utf8',
).replace(/\s+/g, ' ');

// Invariant: only a run whose ledger proved a concept run states the unattended fact; every other
// run keeps today's eligibility input, and the verdict grants a delegated dispatch nothing.
test('only a proven concept run sends autopilotRun', () => {
  assert.match(
    gateRun,
    /eligibility \{[^}]*"acceptanceRun":<true\|false>,"autopilotRun":<autopilotRun>\}/,
  );
  assert.match(
    gateRun,
    /A run whose `run-check` returned `data\.conceptRun` \(`scored-decisions` "Recognition"\) states `non-interactive` and adds `autopilotRun` as `\{"cwd":"<RUNTIME_STATE_ROOT>","runId":"<run-id>"\}` with its own `Autopilot run:` id\. Every other run omits the key\./,
  );
  assert.match(gateRun, /a verdict with reason `concept-run` grants such a dispatch nothing/);
  assert.match(
    gateRun,
    /In a concept run, keep the wait record of `concept-run-rules` "Long checks" from `attach` until the result is read/,
  );
});

// Invariant: a package thread that ends during a gate of the observer neither ends that gate nor touches the
// checkout it validates.
test('a thread waiter that ends during a gate of the observer leaves the gate alone', () => {
  const observer = gateRun.slice(gateRun.indexOf('**Observer of a concept run:**'));
  assert.match(
    observer,
    /A thread waiter that ends during a gate is no completion of the record: `autopilot-concept-run` "Loop" says what is allowed meanwhile/,
  );
  assert.match(gateRun, /\*\*Wake disambiguation\.\*\*[^.]*touches nothing in the execution root/);
});

// Invariant: the top-level thread retries the proven refusal of an entry it registered, on the
// unchanged tree and with a new record; a handed-up entry keeps the site's handling.
test('a refused start is retried by the thread that registered the entry', () => {
  const start = gateRun.indexOf('### Refused start');
  assert.notEqual(start, -1);
  const refused = gateRun.slice(start, gateRun.indexOf('### Site bindings'));
  for (const rule of [
    /When "Classify" returns `not executed \(capacity\)` for an entry this thread registered itself, this thread is the executor `capacity-refusal-retry` names/,
    /An entry a delegated run handed up keeps the site's existing handling/,
    /a run without one resolves the budget once/,
    /After each backoff take a fresh snapshot\. When it equals the refused attempt's completion snapshot, `register` a new record for the same entry/,
    /A changed tree is a mismatch/,
    /At a site without one \(`fix`, `docs`, `review`, `maintain`\) the gate counts as not run and is reported `not executed \(capacity\)`/,
  ]) {
    assert.match(refused, rule);
  }
  assert.match(gateRun, /a proven capacity refusal is no launch/);
});

// Invariant: the classifier gets the environment's launch record, the only proof of a non-start.
test('the classify handoff carries the launch record of the attempt', () => {
  assert.match(
    gateRun,
    /plus the path of the launch record the execution environment kept for this attempt, if any/,
  );
});

// Invariant: a concept run holds for capacity before any site rule may give the gate up.
test('a refused start in a concept run takes the capacity hold first', () => {
  const refused = gateRun.slice(
    gateRun.indexOf('### Refused start'),
    gateRun.indexOf('### Site bindings'),
  );
  assert.match(
    refused,
    /concept run[^.]{0,160}hold[^.]{0,120}(first|before)|concept run[^.]{0,80}(first|before)[^.]{0,120}hold/i,
  );
});
