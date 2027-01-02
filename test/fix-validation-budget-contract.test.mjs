import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = fileURLToPath(new URL('..', import.meta.url));
const readSource = (...path) => readFileSync(join(root, 'src', ...path), 'utf8');
const prose = (text) => text.replace(/\s+/g, ' ');
const fix = readSource('tools', 'fix.md');
const gate = prose(readSource('shared', 'top-level-gate-run.md'));

function section(text, start, end) {
  const from = text.indexOf(start);
  assert.notEqual(from, -1, `missing section ${start}`);
  const to = text.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `missing section ${end}`);
  return prose(text.slice(from, to));
}

const reproduction = section(fix, '### Phase 2: Reproduction', '### Phase 3: Fix');
const implementation = section(fix, '### Phase 3: Fix', '### Phase 3.5: Documentation sync');
const verification = section(fix, '### Phase 4: Verification', '### Phase 5:');
const budget = section(fix, '**Validation budget.**', 'review-depth\nwhen: Phase 4 aggregates');
const secondRun = budget.slice(budget.indexOf('A later verification may use the second full slot'));

// Invariant: the first full suite is Phase 4 verification; there is at most one more, decided by
// the orchestrator under the rerun rule that `full-suite-limits` owns (its closed list is pinned in
// test/full-suite-limits-contract.test.mjs), while fix keeps its own slot state.
test('fix has at most two full runs and defers the second-run decision to the fragment', () => {
  assert.match(budget, /Phase 4 step 2 is the run's one full-suite point/);
  assert.match(
    budget,
    /At most one second full run is allowed, under the rerun rule of `full-suite-limits`, so the run never exceeds two full runs/,
  );
  assert.match(
    secondRun,
    /only while `secondFullUsed` is durably `false` and the rerun rule of `full-suite-limits` admits it/,
  );
  assert.match(
    secondRun,
    /its \(a\) reading the persisted verification result as the first-run record and its \(b\) the Delta since `verificationTree`/,
  );
  assert.match(verification, /```lazy-include full-suite-limits when: /);
  assert.ok(!budget.includes('`conftest.py` anywhere'), 'fix keeps no copy of the closed list');
});

// Invariant: reproduction, test writing and the post-verification incorporation pass use
// focused tests; the last is scoped to the delta since the recorded verification tree.
test('reproduction, test writers and incorporation use targeted tests', () => {
  assert.match(reproduction, /files or identities nearest the symptom/);
  assert.match(reproduction, /never.{0,80}(?:full|whole).{0,40}suite/i);
  assert.match(implementation, /test-writer.{0,300}targeted|targeted.{0,300}test-writer/i);
  assert.match(
    implementation,
    /including retries, incorporation and repairs:.*Never start or defer a whole-suite command/,
  );
  assert.match(verification, /test-writer.{0,300}targeted|targeted.{0,300}test-writer/i);
  assert.match(verification, /incorporation.{0,500}(?:targeted|delta).{0,300}`verificationTree`/i);
});

// Invariant: targeted mode explicitly excludes full runs and the full-run budget.
test('Validation: targeted is exempt from the budget and runs no full suite', () => {
  assert.match(
    budget,
    /`Validation: targeted`.*No full run or fallback to full is allowed, and none of this budget/,
  );
});

// Invariant: resume uses wisdom state and cannot manufacture a valid run or an unused slot.
test('wisdom persists the budget and missing state fails closed', () => {
  assert.match(
    budget,
    /wisdom file.*initialize `verificationTree` to `null`, `firstFullUsed`, `secondFullUsed` and `validFullRun` to `false`/,
  );
  assert.match(budget, /missing, unreadable or inconsistent record means no valid full run/);
  assert.match(budget, /unknown slot counts as used/);
  assert.match(budget, /write and read back `firstFullUsed: true` before that handoff/);
  assert.match(secondRun, /Persist `secondFullUsed` as `true` before that handoff/);
  assert.match(
    budget,
    /After a signature or host-tool timeout, retain the reason, do not repeat that command or start a second full run/,
  );
});

// Invariant: the top-level gate can validate only the tree it actually started on; a deferred
// worker result is provisional until the top-level run is accepted.
test('fix binds top-level proof to the start snapshot', () => {
  const bindings = gate.slice(gate.indexOf('### Site bindings'));
  const fixBinding = bindings.slice(
    bindings.indexOf('- **`fix`'),
    bindings.indexOf('- **`iterate`'),
  );
  assert.match(fixBinding, /`verificationTree` is the tree of the start snapshot/);
  assert.match(
    fixBinding,
    /A valid full run requires an accepted top-level run for every deferred entry/,
  );
  assert.match(fixBinding, /deferred `DONE` stays provisional/);
  assert.match(fixBinding, /Across entries and separate groups, bind at most one suite launch/);
  assert.match(
    fixBinding,
    /Match the suite to the exact command and directory retained before dispatch/,
  );
  assert.match(fixBinding, /Preserve the launch and accepted results on wake/);
});

// Invariant: only a suite proven never to have started gives its slot back; a retry keeps the
// reservation, and every other failed or unknown launch stays spent.
test('a proven non-start frees the reserved suite slot', () => {
  assert.match(
    budget,
    /A blocked write, unknown launch or result, timeout or deferred handoff never frees a slot\. Only a suite proven `not executed \(capacity\)` does: a retry[^.]{0,60} keeps the reservation, and once none follows, durably write its flag back to `false`/,
  );
  assert.match(gate, /a proven capacity refusal is no launch/);
  assert.match(
    gate,
    /Retry under the run's `Capacity wait:` line; a run without one resolves the budget once/,
  );
  assert.match(
    gate,
    /At a site without one \(`fix`, `docs`, `review`, `maintain`\) the gate counts as not run and is reported `not executed \(capacity\)`/,
  );
});
