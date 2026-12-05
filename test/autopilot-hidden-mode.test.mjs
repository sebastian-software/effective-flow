// Prose contract of autopilot's hidden mode: `tools/autopilot.md` loads `shared/autopilot-hidden-mode.md`
// and the fragment keeps the decision record local, takes a plan source only, never opens the plan-only
// draft path, and archives the plan only after the verified push. The helper behaviour the fragment
// relies on is covered in `autopilot-core.test.mjs`.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
const flat = (value) => value.replace(/\s+/g, ' ');
const TOOL = flat(read('tools/autopilot.md'));
const HIDDEN = flat(read('shared/autopilot-hidden-mode.md'));
const BLOCKERS = flat(read('shared/autopilot-blockers.md'));

function section(text, start, end) {
  const from = text.indexOf(start);
  assert.notEqual(from, -1, `anchor missing: ${start}`);
  const to = end === undefined ? text.length : text.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `anchor missing: ${end}`);
  return text.slice(from, to);
}

// `a`, then `b` within `gap` characters of flattened prose.
const near = (a, b, gap) => new RegExp(`${a}[^]{0,${gap}}?${b}`);

// Invariant: the fragment is reachable only for a hidden run, from the tool's preflight, so a
// standard run never pays for it, and the preflight no longer stops on hidden mode.
test('autopilot loads the hidden-mode fragment lazily for a hidden run only', () => {
  assert.match(
    read('tools/autopilot.md'),
    /```lazy-include\nautopilot-hidden-mode\nwhen: preflight step 1 retained `HIDDEN_MODE` as true\n```/,
  );
  assert.match(TOOL, /`HIDDEN_MODE`, true exactly when `data\.visibility` is `hidden`/);
  assert.doesNotMatch(TOOL, /hidden mode is not supported by autopilot yet/);
});

// Invariant: the decision record stays local, so the hidden branch never hands `pr` an
// `Appendix:` digest or a `Keep draft:` line.
test('hidden mode never emits Appendix or Keep draft to pr', () => {
  const delivery = section(HIDDEN, '### Delivery', '### Local blocker close');
  assert.match(delivery, near('autopilot never passes', '`Appendix:` or `Keep draft:`', 10));
  assert.match(delivery, /handed to no `pr` call/);
  assert.match(HIDDEN, /neither reaches the forge/i);
  assert.match(HIDDEN, /decision record stays local/);
  // The tool's own hand-off keeps the digest out of the `pr` call in hidden mode.
  assert.match(TOOL, near('\\{\\{SKILL:pr\\}\\}` call', 'in hidden mode without that digest', 120));
  // No hidden-mode sentence instructs passing either line.
  for (const sentence of HIDDEN.split(/(?<=\.)\s/)) {
    if (
      /\b(pass|passes|hand|hands|emit|emits)\b/.test(sentence) &&
      /Appendix:|Keep draft:/.test(sentence)
    ) {
      assert.match(sentence, /never|no `pr` call|neither/i, sentence);
    }
  }
});

// Invariant: a hidden plan lives only below `RUNTIME_STATE_ROOT`, so every Stage A result that is
// not a plan stops with one usage error before `run-init` creates a run, claim or ledger.
test('every non-plan Stage A result stops before run-init in hidden mode', () => {
  const preflight = section(HIDDEN, '### Preflight', '### Delivery');
  assert.match(preflight, /Only `plan` continues/);
  for (const result of ['issue-reference', 'ambiguous', 'none', 'review-report']) {
    assert.ok(preflight.includes(`\`${result}\``), `${result} is named as a stop`);
  }
  assert.match(preflight, near('usage stop', 'before `run-init`', 10));
  assert.match(preflight, /no run, claim or ledger/);
  assert.match(preflight, near('outside that directory', 'same stop', 80));
  // The tool defers to the fragment before Stage A runs.
  const steps = section(TOOL, '1. **Configuration and roots.**', '3. **Stage A.**');
  assert.match(steps, near('`HIDDEN_MODE`', 'load `autopilot-hidden-mode`', 20));
  assert.match(steps, /only a plan source passes/);
});

// Invariant: hidden plans exist only below `RUNTIME_STATE_ROOT`, so each plan-reading call site of
// the tool names that root for hidden mode; a site falling back to `SOURCE_ROOT` or the delivery
// worktree would miss the plan from a linked worktree.
test('hidden mode reads the plan below RUNTIME_STATE_ROOT at every plan-reading call site', () => {
  for (const call of [
    '`autopilot.mjs plan-reviewed` call',
    '`autopilot.mjs decision-extract` call',
    'publication-metadata` call',
    '`autopilot.mjs plan-copy-restore` call',
  ]) {
    assert.match(TOOL, near(call, 'RUNTIME_STATE_ROOT>?` in hidden mode', 300), call);
  }
});

// Invariant: a hidden plan never reaches the forge, so no blocker takes the plan-only draft path:
// the run closes locally with `no-pull-request`, creating no worktree, branch, commit or push.
test('hidden mode never takes the plan-only draft path and closes locally', () => {
  const close = section(HIDDEN, '### Local blocker close', '### Report lines');
  assert.match(close, near('replaces', '"Plan source: plan-only draft pull request"', 10));
  assert.match(close, /no worktree and no branch, commit and push nothing/);
  assert.match(close, /neither `\{\{SKILL:commit\}\}` nor `\{\{SKILL:pr\}\}`/);
  assert.match(close, /`outcome: "no-pull-request"`/);
  assert.doesNotMatch(close, /plan-only-pull-request|plan-pull-request-unchanged/);
  // The shared blockers fragment sends a hidden run to the local close instead.
  assert.match(BLOCKERS, near('In hidden mode this path never runs', '"Local blocker close"', 20));
  assert.match(TOOL, /blocker closed locally \(hidden mode\)/);
});

// Invariant: the hidden plan is archived only once `delivery-confirm` recorded the verified pushed
// head; `delivery-record` replaces the confirmed head, so the re-confirm follows it with the same
// `headOid`; a failed post-push step still closes with the pull request, and without a verified
// push none of these steps runs and the plan stays open at its path.
test('hidden archival runs only after delivery-confirm, then delivery-record and a re-confirm', () => {
  const archival = section(HIDDEN, '- **Deferred archival.**', '### Local blocker close');
  const confirm = archival.indexOf('after `delivery-confirm`');
  const record = archival.indexOf('`autopilot.mjs delivery-record` call');
  const reconfirm = archival.indexOf('`autopilot.mjs delivery-confirm` call');
  assert.ok(
    confirm !== -1 && record > confirm && reconfirm > record,
    'order: delivery-confirm, delivery-record, delivery-confirm',
  );
  assert.match(archival, /same `headOid`/);
  assert.match(archival, /`\{cwd, runId, unarchived: true\}`/);
  assert.match(archival, near('already archived', 'skip the arm', 10));
  assert.match(
    archival,
    near('still closes with `pull-request`', 'never with the local blocker close', 40),
  );
  assert.match(archival, near('Without a verified push', 'stays open at its path', 60));
  assert.match(
    HIDDEN,
    /```lazy-include plan-archival when: `delivery-confirm` recorded the verified pushed head/,
  );
  // The tool defers the delivery record and starts archival only after a successful confirm.
  assert.match(TOOL, /In hidden mode it waits for the deferred archival/);
  assert.match(
    TOOL,
    near('only a successful `delivery-confirm` starts', 'leaves the plan open at its path', 80),
  );
});
