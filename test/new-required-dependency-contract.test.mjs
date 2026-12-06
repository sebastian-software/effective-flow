import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { PLAN_CONTRACT_MAPPING } from '../src/scripts/plan-lint-core.mjs';

const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const flat = (text) => text.replace(/\s+/g, ' ');
const section = (text, from, to) => {
  const start = text.indexOf(from);
  assert.notEqual(start, -1, `${from} missing`);
  const end = to === undefined ? text.length : text.indexOf(to, start + from.length);
  return text.slice(start, end === -1 ? text.length : end);
};

const fragment = read('shared/new-required-dependency.md');
const fragmentFlat = flat(fragment);
const plan = read('tools/plan.md');
const planIssue = read('tools/plan-issue.md');
const planReview = read('tools/plan-review.md');
const flatPlanning = read('shared/issue-buddy-flat-planning.md');
const unattended = read('shared/unattended-planning.md');

const NAME = 'new-required-dependency';
const LAZY_POINTER = /```lazy-include\nnew-required-dependency\nwhen: \S[^\n]*\n```/g;
const ANY_LOAD = /```(?:lazy-)?include\nnew-required-dependency\b/g;
const pointers = (text) => [...text.matchAll(LAZY_POINTER)].length;
const MARKER = 'new required dependency (only dependency-free options)';

// Invariant: the dependency check costs ordinary plans nothing. The fragment is reached only
// through conditional lazy pointers at exactly the planned sites, and no source includes it
// eagerly. The flat pointer names the deep-review leaf as well, because that leaf judges the bound
// plan too.
test('new-required-dependency is reached only lazily, from its six planned pointer sites', () => {
  const sites = [
    [section(plan, '### Phase 4: Gap analysis', '### Phase 5'), 'plan Phase 4'],
    [section(plan, '### Phase 6: Plan review', '### Phase 6b'), 'plan Phase 6'],
    [section(planReview, '### Phase 2: Identify findings', '### Phase 3'), 'plan-review Phase 2'],
    [section(planIssue, '1. Ask `effective-delivery`', '2. Incorporate'), 'plan-issue step 1'],
    [
      section(planIssue, '3. Obtain the internal plan-review judgment', 'Then run the batch round'),
      'plan-issue step 3',
    ],
    [section(flatPlanning, '- **Judgment**', '- **Analysis**'), 'flat judgment entry'],
  ];
  for (const [text, name] of sites) assert.equal(pointers(text), 1, `${name} pointer`);

  const expected = new Map([
    ['tools/plan.md', 2],
    ['tools/plan-issue.md', 2],
    ['tools/plan-review.md', 1],
    ['shared/issue-buddy-flat-planning.md', 1],
  ]);
  for (const dir of ['tools', 'shared', 'agents']) {
    for (const file of readdirSync(new URL(`../src/${dir}/`, import.meta.url))) {
      if (!file.endsWith('.md')) continue;
      const path = `${dir}/${file}`;
      const text = read(path);
      const loads = [...text.matchAll(ANY_LOAD)].length;
      assert.equal(loads, pointers(text), `${path} includes the fragment eagerly`);
      assert.equal(loads, expected.get(path) ?? 0, `${path} pointer count`);
    }
  }
  const flatWhen = flatPlanning.match(
    /```lazy-include\nnew-required-dependency\nwhen: ([^\n]+)\n```/,
  );
  assert.ok(flatWhen, 'flat pointer');
  for (const leaf of ['flat-gap', 'flat-internal-review', 'flat-deep-review']) {
    assert.ok(flatWhen[1].includes(leaf), `flat when line names ${leaf}`);
  }
});

// Invariant: the fragment states the necessity principle, the narrow trigger (toolchain, runtime,
// CLI or external service; packages only with a new prerequisite; judged per check), the four
// recorded fields, the binding-constraint rule, both coexistence boundaries and the handoff of
// these criteria into the judgment scope. Regression case: sebastian-software/dalo#1050, where a
// shell-only docs check silently gained Node.js.
test('the fragment carries principle, trigger, four fields, constraints and handoff', () => {
  assert.match(
    fragmentFlat,
    /a plan introduces a new tool only when the requirement cannot be met without it and otherwise takes the smallest change that fits the project/,
  );
  assert.match(
    fragmentFlat,
    /so a plan that needs one proves its necessity and weighs the dependency-free alternative/,
  );
  assert.match(
    fragmentFlat,
    /makes a toolchain, runtime, CLI or external service newly required to run an existing check, build, test, CI step or documented developer workflow/,
  );
  assert.match(fragmentFlat, /moving an existing step to another language runtime included/);
  assert.match(
    fragmentFlat,
    /A package triggers only when it brings such a new runtime or system prerequisite/,
  );
  assert.match(
    fragmentFlat,
    /"New" is judged per check or command, against what that check needed before the change/,
  );
  for (const outOfScope of [
    'a package inside an ecosystem the check already uses',
    'an optional tool whose absence the check skips cleanly',
    'a dependency that check already requires',
    'a dependency of a new, separate workflow only',
  ]) {
    assert.ok(fragmentFlat.includes(outOfScope), `out of scope: ${outOfScope}`);
  }
  assert.match(
    fragmentFlat,
    /Without the trigger the plan carries no subsection and the review raises no finding/,
  );
  for (const field of [
    '**Affected check:**',
    '**Necessity:**',
    '**Alternative:**',
    '**Decision:**',
  ]) {
    assert.ok(fragmentFlat.includes(field), `${field} field`);
  }
  for (const decision of [
    '`Accepted (user, <date>)`',
    '`Required by <cited binding constraint>`',
    '`Rejected → <dependency-free alternative>`',
  ]) {
    assert.ok(fragmentFlat.includes(decision), `${decision} decision form`);
  }
  assert.match(
    fragmentFlat,
    /a dependency that project instructions, an accepted ADR or a security or compliance policy require counts as decided once the constraint is cited/,
  );
  assert.match(
    fragmentFlat,
    /One a binding constraint forbids is never offered as acceptable: the plan cites the constraint and uses the alternative/,
  );
  assert.match(
    fragmentFlat,
    /put the trigger, the four fields, the necessity rule and the decision rule into the judgment scope/,
  );
  assert.match(
    fragmentFlat,
    /A judgment finding that names a newly required tool also triggers the check/,
  );
  assert.match(
    fragmentFlat,
    /the orchestrator, against the current plan, meaning its approach, every batch answer and the ladder re-judgment after answers, not only the requirement/,
  );
  assert.match(fragmentFlat, /writes or completes the subsection/);
  assert.match(fragmentFlat, /`effective-delivery` owns the necessity judgment/);
  assert.match(fragmentFlat, /its reusable guidance is pending upstream/);
  assert.match(fragmentFlat, /treat each as undecided until a decision below is recorded/);

  // Coexistence with the two neighbouring checks.
  const coexistence = flat(section(fragment, '### Coexistence', '### Example'));
  assert.match(
    coexistence,
    /`standard-workflow-fit`: when an optional addition would itself make a tool newly required/,
  );
  assert.match(
    coexistence,
    /both questions are offered together as one decision in the same batch round/,
  );
  assert.match(
    coexistence,
    /Left undecided, the fit exclusion wins: the addition is excluded, the dependency is not required and nothing blocks/,
  );
  assert.match(coexistence, /P-FIT likewise takes precedence over P-DEP for such an item/);
  assert.match(
    coexistence,
    /The blocking outcome applies only to a dependency in the required approach/,
  );
  assert.match(
    coexistence,
    /A dependency rejected here stays rejected, and the fit mapping uses the alternative/,
  );
  assert.match(
    coexistence,
    /`dependency-version-policy`: this check decides at planning time whether a dependency is necessary; the policy keeps choosing its version at implementation time/,
  );
});

// Invariant: an undecided new required dependency always blocks implementation, whatever its
// severity, and that outcome outranks the generic open-point outcome of `planning-batch` (which
// blocks only Critical points) at every pointer site. A dependency that first surfaces in the
// ladder re-judgment opens the second batch round, and one that comes only with an optional fit
// addition follows the fit exclusion instead. Regression case: sebastian-software/dalo#1050.
test('an undecided new required dependency is a blocking open point regardless of severity', () => {
  assert.match(
    fragmentFlat,
    /Accepting a new required dependency is always an explicit user decision, offered in the `planning-batch` round with the dependency-free alternative as an option/,
  );
  assert.match(
    fragmentFlat,
    /Rejection switches the approach to the alternative; without a viable alternative the point stays blocking and names the conflict, never resolved by assumption/,
  );
  assert.match(
    fragmentFlat,
    /"Decide later" or no answer leaves an implementation-blocking open point with a re-entry note, regardless of severity/,
  );
  assert.match(
    fragmentFlat,
    /that outcome takes precedence over the generic open-point outcome of `planning-batch` and `plan-review` Phase 3/,
  );
  assert.match(
    fragmentFlat,
    /first surfaces in the ladder re-judgment after batch answers opens the second `planning-batch` round like a new Critical finding; no third round follows/,
  );

  const inline = /Under it, an undecided new required dependency is a blocking open point\./;
  assert.match(flat(section(plan, '### Phase 4: Gap analysis', '### Phase 5')), inline);
  assert.match(flat(section(planIssue, '1. Ask `effective-delivery`', '2. Incorporate')), inline);
  // The pointers precede the batch round, so the inline sentence keeps the late trigger reachable.
  const recheck = /Re-check the trigger on each batch answer and in the ladder re-judgment\./;
  assert.match(flat(section(plan, '### Phase 4: Gap analysis', '### Phase 5')), recheck);
  assert.match(flat(section(planIssue, '1. Ask `effective-delivery`', '2. Incorporate')), recheck);

  const phase3 = flat(section(planReview, '### Phase 3: Clarify decisions', '### Phase 4'));
  assert.match(
    phase3,
    /For a new required dependency under `new-required-dependency`, "Decide later" or no answer leaves a blocking open point with a re-entry note when the dependency is in the required approach; one that comes only with an optional fit addition follows the fit exclusion above/,
  );
});

// Invariant: an unattended or scored run never accepts a new required dependency on its own.
// Only dependency-free alternatives are choosable; with none no scoring leaf starts and the item
// blocks with `Revision required`. Native scored-decisions blocks optionless items only at S-CLR
// and S-RUL, so P-DEP states the outcome for S-BAT, S-DEC and S-RRL itself, and it constrains
// exactly ten generic rows. P-FIT outranks it for a dependency only an optional addition brings.
test('unattended and scored runs offer only dependency-free options and otherwise block', () => {
  const row = unattended.split('\n').find((line) => line.startsWith('| P-DEP '));
  assert.ok(row, 'P-DEP site row');
  const [, , file, anchor, outcome] = row.split('|').map((cell) => cell.trim());
  assert.equal(file, 'src/shared/new-required-dependency.md');
  assert.ok(fragment.includes(anchor), 'P-DEP anchor literal');
  assert.match(outcome, /Never accept a new required dependency autonomously/);
  assert.match(outcome, /offer only dependency-free alternatives as choosable options/);
  assert.match(
    outcome,
    /with none, no scoring leaf starts and the item becomes a blocking open point forcing `Revision required`, also at S-BAT, S-DEC and S-RRL/,
  );
  assert.match(
    outcome,
    /Unscored runs record a blocking open point with the dependency-free alternative as recommendation/,
  );
  const constrained = outcome.match(/Constrains ([^;]+?) for this decision/);
  assert.ok(constrained, 'constrained rows sentence');
  assert.deepEqual(constrained[1].split(/,\s*|\s+and\s+/), [
    'P-CLR',
    'P-RUL',
    'P-BAT',
    'R-DEC',
    'R-RUL',
    'S-CLR',
    'S-RUL',
    'S-BAT',
    'S-DEC',
    'S-RRL',
  ]);
  assert.match(
    outcome,
    /P-FIT takes precedence for a dependency only an optional fit addition brings/,
  );

  assert.match(
    fragmentFlat,
    /Unattended and scored runs never accept a new required dependency on their own \(P-DEP\)/,
  );
  assert.match(
    fragmentFlat,
    /offer only dependency-free alternatives as choosable options; scoring may pick among them, and the plan records `Rejected → <alternative>`/,
  );
  assert.match(
    fragmentFlat,
    /With no dependency-free alternative no scoring leaf starts, and the item becomes a blocking open point that forces `Revision required`/,
  );
  assert.match(
    fragmentFlat,
    /Unscored unattended runs record a blocking open point, with the dependency-free alternative as recommendation when one exists/,
  );
});

// Invariant: in Issue Buddy flat planning only the judgment leaf loads the fragment and marks the
// finding with one fixed phrase. The writer keeps exactly the marked point's options, and the
// reader seals only them in every queue, never adds one, and treats the point like a new Critical point for the
// second batch reader.
test('flat planning marks a dependency finding and keeps only dependency-free options', () => {
  assert.ok(fragment.includes(`\`${MARKER}\``), 'fragment marker');
  assert.match(
    fragmentFlat,
    /the judgment leaf, against the bound plan, applying this fragment itself/,
  );
  assert.match(
    fragmentFlat,
    /reports it with `decisionNeeded: true` and names only dependency-free options, or none/,
  );

  const reader = flat(section(flatPlanning, '- **Reader**', '- **Writer**'));
  // The sealing rule binds every queue the reader seals, deep review's S-DEC/S-RRL included, so
  // it sits in the clause that applies to each case, not inside the batch clause.
  assert.match(
    reader,
    /In each case apply the existing site classes, not the decisions themselves, and seal only the options of a point or finding marked `new required dependency \(only dependency-free options\)`, never add one/,
  );
  const batchClause = reader.slice(reader.indexOf('For batch,'), reader.indexOf('For deep review'));
  assert.match(
    batchClause,
    /treats a point marked `new required dependency \(only dependency-free options\)` like a new Critical point/,
  );
  assert.doesNotMatch(batchClause, /seal only the options/i, 'sealing rule is not batch-only');
  const writer = flat(section(flatPlanning, '- **Writer**', '- **Judgment**'));
  assert.match(
    writer,
    /Keep the options of a point marked `new required dependency \(only dependency-free options\)` exactly/,
  );
  // Only the judgment leaf loads the fragment: reader and writer carry no pointer of their own.
  assert.equal(pointers(reader), 0);
  assert.equal(pointers(writer), 0);
});

// Invariant: the review reports one Scope finding, Important by default and always
// decision-requiring, that a documented rationale cannot close, so it always reaches the batch or
// plan-review Phase 3 and never ends up "documented as not incorporated". An implemented plan
// under a retrospective review is exempt.
test('the review finding is a Scope finding that only a recorded decision closes', () => {
  const findings = flat(section(fragment, '### Review findings', '### Coexistence'));
  assert.match(findings, /One Scope finding, Important by default and always decision-requiring/);
  assert.match(
    findings,
    /a documented rationale cannot close it, only a recorded decision or a cited binding constraint, so it always reaches the batch or `plan-review` Phase 3/,
  );
  assert.match(findings, /a triggered plan without the subsection/);
  assert.match(findings, /a dependency entry without a recorded decision/);
  assert.match(findings, /a dependency the approach uses but the subsection omits/);
  assert.match(findings, /An implemented plan under a retrospective review is exempt/);
});

// Invariant: the optional subsection has one bilingual heading pair, mapped and placed directly
// after the workflow-fit heading in the plan template and the plan-issue comment template, and is
// removed rather than written as "Not relevant" when the trigger does not apply.
test('the dependency subsection is mapped bilingually directly after the workflow-fit heading', () => {
  const fit = PLAN_CONTRACT_MAPPING.find((row) => row.en.includes('### Standard workflow fit'));
  assert.ok(fit, 'fit mapping row');
  assert.equal(
    PLAN_CONTRACT_MAPPING[PLAN_CONTRACT_MAPPING.indexOf(fit) + 1].meaning,
    'New dependencies',
  );
  const row = PLAN_CONTRACT_MAPPING[PLAN_CONTRACT_MAPPING.indexOf(fit) + 1];
  assert.deepEqual(row.en, ['### New required dependencies']);
  assert.deepEqual(row.de, ['### Neue Pflichtabhängigkeiten']);
  assert.ok(read('shared/plan-contract.md').includes('`### Neue Pflichtabhängigkeiten`'));
  assert.match(
    plan,
    /### Standard workflow fit\n\n\[Only if relevant\]\n\n### New required dependencies\n\n\[Only if relevant\]\n\n## Acceptance criteria/,
  );
  assert.match(
    planIssue,
    /### Standard workflow fit\n- [^\n]*\n\n### New required dependencies\n- [^\n]*\n\n### Assumptions/,
  );
  assert.match(planIssue, /`Neue Pflichtabhängigkeiten`, and `Annahmen`/);
  assert.match(
    flat(plan),
    /so is `### New required dependencies` under the `new-required-dependency` trigger/,
  );
  assert.match(
    flat(planIssue),
    /`New required dependencies` only when the `new-required-dependency` trigger applies/,
  );
});

// Invariant: the worked example is generic (a shell-only docs check that gains Node.js), and the
// external regression issue is cited only in test comments, never in shipped prose.
test('the example is generic and no shipped source names the external regression issue', () => {
  const example = flat(section(fragment, '### Example'));
  assert.match(
    example,
    /A docs check that needs only a shell would gain Node\.js to parse build output/,
  );
  assert.match(example, /`Rejected → <shell-only parsing>`/);
  for (const dir of ['tools', 'shared', 'agents']) {
    for (const file of readdirSync(new URL(`../src/${dir}/`, import.meta.url))) {
      assert.doesNotMatch(read(`${dir}/${file}`), /dalo#1050/, `${dir}/${file} names the issue`);
    }
  }
});

// Invariant: the check stays additive. The generic batch, scoring and version-policy fragments
// are unchanged and never mention it; the behavior rests on the fragment, the pointer sites and
// the P-DEP row alone.
test('the generic planning fragments do not mention the dependency check', () => {
  for (const file of ['planning-batch', 'scored-decisions', 'dependency-version-policy']) {
    assert.ok(!read(`shared/${file}.md`).includes(NAME), `${file} mentions ${NAME}`);
  }
});
